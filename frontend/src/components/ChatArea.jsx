import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  ListTodo,
  Loader2,
  Lock,
  Menu,
  MessageSquare,
  Paperclip,
  SendHorizontal,
  Sparkles,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import useMentionAutocomplete from '../hooks/useMentionAutocomplete'
import { ALLOWED_ACCEPT_ATTR, formatFileSize, validateUploadFile } from '../lib/files'
import {
  applyOptimisticReaction,
  computeMessageReadReceipts,
  formatDateDividerLabel,
  getMessageDayKey,
  getMessageId,
  isReadCursorAheadOrEqual,
  shouldGroupMessages,
} from '../lib/messageUtils'
import { connectSocket } from '../lib/socket'
import MentionAutocomplete from './MentionAutocomplete'
import MessageItem from './MessageItem'

const PrivateChannelMembersModal = lazy(() => import('./PrivateChannelMembersModal'))
const ThreadPanel = lazy(() => import('./ThreadPanel'))

const EMPTY_CURSORS = {}

export default function ChatArea({
  channel,
  workspaceId,
  workspaceName,
  workspaceMembers = [],
  onlineUserIds = [],
  currentUserRole = 'member',
  deepLinkTarget = null,
  onClearDeepLinkTarget,
  onActiveThreadChange,
  onChannelMembersUpdated,
  onPreviewFile,
  onSelectMember,
  onOpenSidebar,
  onExtractTasks,
}) {
  const resolvedWorkspaceId = workspaceId || channel?.workspace_id

  const { user } = useAuth()
  const [prevChannelId, setPrevChannelId] = useState(channel?.id)
  const [prevWorkspaceId, setPrevWorkspaceId] = useState(resolvedWorkspaceId)
  const [prevDeepLinkKey, setPrevDeepLinkKey] = useState(null)
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(Boolean(channel?.id))
  const [error, setError] = useState(null)
  const [draft, setDraft] = useState('')
  const [cursorPos, setCursorPos] = useState(0)
  const [copilotLoading, setCopilotLoading] = useState(false)
  const [copilotError, setCopilotError] = useState('')
  const [membersModalOpen, setMembersModalOpen] = useState(false)
  const [activeThreadParentId, setActiveThreadParentId] = useState(null)
  const [highlightedMessageId, setHighlightedMessageId] = useState(null)
  const [pendingReactionKeys, setPendingReactionKeys] = useState({})
  const [reactionError, setReactionError] = useState('')
  const [pendingAttachment, setPendingAttachment] = useState(null)
  const [uploadingFile, setUploadingFile] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [isDraggingFile, setIsDraggingFile] = useState(false)
  const [readStatesByChannel, setReadStatesByChannel] = useState({ channelId: null, cursors: {} })
  const [typingUsersState, setTypingUsersState] = useState({ channelId: channel?.id, users: {} })

  const feedContainerRef = useRef(null)
  const messagesEndRef = useRef(null)
  const inputRef = useRef(null)
  const fileInputRef = useRef(null)
  const dragCounterRef = useRef(0)
  const initialLoadRef = useRef(true)
  const activeChannelIdRef = useRef(channel?.id)
  const typingExpiryTimersRef = useRef({})
  const typingStopTimerRef = useRef(null)
  const lastTypingStartAtRef = useRef(0)
  const isCurrentlyTypingRef = useRef(false)
  const inFlightReactionsRef = useRef(new Set())
  const markReadTimerRef = useRef(null)
  const lastSubmittedReadIdRef = useRef(null)
  const readStatesRef = useRef({})
  const latestMessageRef = useRef(null)
  const loadingRef = useRef(loading)

  const mention = useMentionAutocomplete({
    value: draft,
    cursorPos,
    members: workspaceMembers,
    onlineUserIds,
    currentUserId: user?.id,
    channel,
    allowTeamX: true,
  })

  useEffect(() => {
    activeChannelIdRef.current = channel?.id
  }, [channel?.id])

  useEffect(() => {
    onActiveThreadChange?.(activeThreadParentId)
  }, [activeThreadParentId, onActiveThreadChange])

  if (channel?.id !== prevChannelId) {
    setPrevChannelId(channel?.id)
    setMessages([])
    setError(null)
    setLoading(Boolean(channel?.id))
    setCopilotLoading(false)
    setCopilotError('')
    setMembersModalOpen(false)
    setActiveThreadParentId(null)
    setHighlightedMessageId(null)
    setReactionError('')
    setPendingAttachment(null)
    setUploadError('')
    setUploadingFile(false)
    setIsDraggingFile(false)
    setTypingUsersState({ channelId: channel?.id, users: {} })
  }

  if (resolvedWorkspaceId !== prevWorkspaceId) {
    setPrevWorkspaceId(resolvedWorkspaceId)
    setActiveThreadParentId(null)
    setHighlightedMessageId(null)
    setReactionError('')
    setPendingAttachment(null)
    setUploadError('')
    setUploadingFile(false)
    setIsDraggingFile(false)
  }

  if (
    deepLinkTarget &&
    deepLinkTarget.key !== prevDeepLinkKey &&
    deepLinkTarget.channelId === channel?.id &&
    deepLinkTarget.parentMessageId
  ) {
    setPrevDeepLinkKey(deepLinkTarget.key)
    setActiveThreadParentId(String(deepLinkTarget.parentMessageId))
  }

  const appendUniqueMessage = (message) => {
    if (!message || message.channel_id !== activeChannelIdRef.current) return
    if (message.parent_message_id) return
    const incomingId = getMessageId(message)
    setMessages((prev) => {
      if (prev.some((m) => getMessageId(m) === incomingId)) return prev
      return [...prev, message]
    })
  }

  // Fetch message history when the active channel changes
  useEffect(() => {
    if (!channel?.id) return

    let active = true
    initialLoadRef.current = true

    axios
      .get(`/api/channels/${channel.id}/messages`)
      .then((res) => {
        if (!active) return
        const fetched = Array.isArray(res.data) ? res.data : []
        setMessages((prev) => {
          if (prev.length === 0) return fetched
          const seen = new Set(fetched.map((m) => m._id))
          const extra = prev.filter((m) => m.channel_id === channel.id && !seen.has(m._id))
          return [...fetched, ...extra]
        })
      })
      .catch((err) => {
        if (!active) return
        setError(err.response?.data?.detail || 'Failed to load messages')
      })
      .finally(() => {
        if (!active) return
        setLoading(false)
      })

    return () => {
      active = false
    }
  }, [channel?.id])

  const channelId = channel?.id
  const userId = user?.id
  const readStates =
    readStatesByChannel.channelId === channelId ? readStatesByChannel.cursors : EMPTY_CURSORS

  useEffect(() => {
    readStatesRef.current = readStates
  }, [readStates])

  useEffect(() => {
    latestMessageRef.current = messages.length > 0 ? messages[messages.length - 1] : null
  }, [messages])

  useEffect(() => {
    loadingRef.current = loading
  }, [loading])

  const fetchChannelReadStates = useCallback((wsId, chId) => {
    if (!wsId || !chId) return
    axios
      .get(`/api/workspaces/${wsId}/channels/${chId}/read-states`)
      .then((res) => {
        if (activeChannelIdRef.current !== chId) return
        const rows = Array.isArray(res.data?.read_states) ? res.data.read_states : []
        setReadStatesByChannel((prev) => {
          const base = prev.channelId === chId ? { ...prev.cursors } : {}
          rows.forEach((row) => {
            const uid = String(row?.user_id || '')
            if (!uid) return
            if (!base[uid] || isReadCursorAheadOrEqual(row, base[uid])) {
              base[uid] = row
            }
          })
          return { channelId: chId, cursors: base }
        })
      })
      .catch(() => {
        // Ignore transient read-state load errors
      })
  }, [])

  // Fetch read states whenever active channel or workspace changes
  useEffect(() => {
    if (!resolvedWorkspaceId || !channel?.id) return
    lastSubmittedReadIdRef.current = null
    fetchChannelReadStates(resolvedWorkspaceId, channel.id)
  }, [resolvedWorkspaceId, channel?.id, fetchChannelReadStates])

  // Join Socket.IO channel room and listen for real-time messages, typing & read updates
  useEffect(() => {
    if (!channel?.id) return

    const socket = connectSocket()
    const channelId = channel.id
    const currentUserId = String(user?.id || '')
    let hasConnectedOnce = socket.connected

    const joinRoom = () => {
      socket.emit('join_channel', { channel_id: channelId })
      if (hasConnectedOnce && resolvedWorkspaceId) {
        fetchChannelReadStates(resolvedWorkspaceId, channelId)
      }
      hasConnectedOnce = true
    }

    const clearRemoteTyper = (typerId) => {
      if (!typerId) return
      const existingTimer = typingExpiryTimersRef.current[typerId]
      if (existingTimer) {
        clearTimeout(existingTimer)
        delete typingExpiryTimersRef.current[typerId]
      }
      setTypingUsersState((prev) => {
        if (prev.channelId !== channelId || !(typerId in prev.users)) return prev
        const nextUsers = { ...prev.users }
        delete nextUsers[typerId]
        return { channelId, users: nextUsers }
      })
    }

    const handleNewMessage = (message) => {
      if (!message || message.channel_id !== channelId) return
      if (message.sender_id) {
        clearRemoteTyper(String(message.sender_id))
      }
      if (message.parent_message_id) return
      const incomingId = getMessageId(message)
      setMessages((prev) => {
        if (prev.some((m) => getMessageId(m) === incomingId)) return prev
        return [...prev, message]
      })
    }

    const handleReplyCreated = (payload) => {
      if (!payload || payload.channel_id !== channelId) return
      const parentId = String(payload.parent_message_id || '')
      if (!parentId) return

      setMessages((prev) =>
        prev.map((m) =>
          getMessageId(m) === parentId
            ? {
                ...m,
                reply_count:
                  typeof payload.reply_count === 'number'
                    ? payload.reply_count
                    : Number(m.reply_count || 0) + 1,
                last_reply_at: payload.last_reply_at ?? m.last_reply_at,
                reply_participant_ids: Array.isArray(payload.reply_participant_ids)
                  ? payload.reply_participant_ids
                  : m.reply_participant_ids || [],
              }
            : m,
        ),
      )
    }

    const handleReactionUpdated = (payload) => {
      if (!payload || payload.channel_id !== channelId) return
      if (payload.parent_message_id) return
      const targetId = String(payload.message_id || '')
      if (!targetId) return

      const nextReactions = Array.isArray(payload.reactions) ? payload.reactions : []
      setMessages((prev) =>
        prev.map((m) => (getMessageId(m) === targetId ? { ...m, reactions: nextReactions } : m)),
      )
    }

    const handleChannelReadUpdated = (payload) => {
      if (!payload || payload.channel_id !== channelId || !payload.user_id) return
      const uid = String(payload.user_id)
      setReadStatesByChannel((prev) => {
        const existingCursors = prev.channelId === channelId ? prev.cursors : {}
        const currentCursor = existingCursors[uid]
        if (currentCursor && !isReadCursorAheadOrEqual(payload, currentCursor)) {
          return prev
        }
        return {
          channelId,
          cursors: {
            ...existingCursors,
            [uid]: {
              user_id: uid,
              last_read_message_id: String(payload.last_read_message_id || ''),
              last_read_message_created_at: payload.last_read_message_created_at || null,
              updated_at: payload.updated_at || null,
            },
          },
        }
      })
    }

    const handleFileDeleted = (payload) => {
      if (!payload || String(payload.workspace_id || '') !== String(resolvedWorkspaceId || '')) return
      const deletedId = String(payload.file_id || '')
      if (!deletedId) return
      setMessages((prev) =>
        prev.map((m) => {
          if (!Array.isArray(m.attachments) || m.attachments.length === 0) return m
          const hasMatch = m.attachments.some((att) => String(att?.file_id) === deletedId)
          if (!hasMatch) return m
          return {
            ...m,
            attachments: m.attachments.map((att) =>
              String(att?.file_id) === deletedId ? { ...att, deleted: true } : att,
            ),
          }
        }),
      )
    }

    const handleTypingUpdate = (payload) => {
      if (!payload || payload.channel_id !== channelId) return
      const typerId = payload.user_id ? String(payload.user_id) : ''
      if (!typerId || typerId === currentUserId) return

      if (payload.is_typing) {
        const typerName = payload.user_name || 'Someone'
        const existingTimer = typingExpiryTimersRef.current[typerId]
        if (existingTimer) {
          clearTimeout(existingTimer)
        }

        setTypingUsersState((prev) => ({
          channelId,
          users: {
            ...(prev.channelId === channelId ? prev.users : {}),
            [typerId]: typerName,
          },
        }))

        typingExpiryTimersRef.current[typerId] = setTimeout(() => {
          delete typingExpiryTimersRef.current[typerId]
          setTypingUsersState((prev) => {
            if (prev.channelId !== channelId || !(typerId in prev.users)) return prev
            const nextUsers = { ...prev.users }
            delete nextUsers[typerId]
            return { channelId, users: nextUsers }
          })
        }, 5000)
      } else {
        clearRemoteTyper(typerId)
      }
    }

    joinRoom()
    socket.on('connect', joinRoom)
    socket.on('new_message', handleNewMessage)
    socket.on('message:new', handleNewMessage)
    socket.on('message:reply_created', handleReplyCreated)
    socket.on('message:reaction_updated', handleReactionUpdated)
    socket.on('channel:read_updated', handleChannelReadUpdated)
    socket.on('file:deleted', handleFileDeleted)
    socket.on('typing:update', handleTypingUpdate)

    return () => {
      dragCounterRef.current = 0
      if (typingStopTimerRef.current) {
        clearTimeout(typingStopTimerRef.current)
        typingStopTimerRef.current = null
      }
      if (markReadTimerRef.current) {
        clearTimeout(markReadTimerRef.current)
        markReadTimerRef.current = null
      }
      if (isCurrentlyTypingRef.current) {
        isCurrentlyTypingRef.current = false
        lastTypingStartAtRef.current = 0
        socket.emit('typing:stop', {
          workspace_id: resolvedWorkspaceId,
          channel_id: channelId,
        })
      }
      Object.values(typingExpiryTimersRef.current).forEach((timerId) => clearTimeout(timerId))
      typingExpiryTimersRef.current = {}

      socket.off('connect', joinRoom)
      socket.off('new_message', handleNewMessage)
      socket.off('message:new', handleNewMessage)
      socket.off('message:reply_created', handleReplyCreated)
      socket.off('message:reaction_updated', handleReactionUpdated)
      socket.off('channel:read_updated', handleChannelReadUpdated)
      socket.off('file:deleted', handleFileDeleted)
      socket.off('typing:update', handleTypingUpdate)
      socket.emit('leave_channel', { channel_id: channelId })
    }
  }, [channel?.id, resolvedWorkspaceId, user?.id, fetchChannelReadStates])

  const scheduleMarkRead = useCallback(() => {
    if (!resolvedWorkspaceId || !channelId || !userId) return
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
    if (loadingRef.current) return

    const latestMsg = latestMessageRef.current
    if (!latestMsg) return
    const latestMsgId = getMessageId(latestMsg)
    if (!latestMsgId) return

    const el = feedContainerRef.current
    if (!el) return
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    if (distanceFromBottom > 120) return

    const currentUid = String(userId)
    const existingCursor = readStatesRef.current[currentUid]
    if (
      existingCursor &&
      isReadCursorAheadOrEqual(existingCursor, {
        last_read_message_id: latestMsgId,
        last_read_message_created_at: latestMsg.created_at,
      })
    ) {
      return
    }
    if (lastSubmittedReadIdRef.current === latestMsgId) return

    if (markReadTimerRef.current) {
      clearTimeout(markReadTimerRef.current)
    }

    const targetWsId = resolvedWorkspaceId
    const targetChannelId = channelId
    markReadTimerRef.current = setTimeout(() => {
      markReadTimerRef.current = null
      if (activeChannelIdRef.current !== targetChannelId) return
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return

      lastSubmittedReadIdRef.current = latestMsgId
      axios
        .post(`/api/workspaces/${targetWsId}/channels/${targetChannelId}/read`, {
          message_id: latestMsgId,
        })
        .then((res) => {
          if (activeChannelIdRef.current !== targetChannelId || !res.data?.user_id) return
          const uid = String(res.data.user_id)
          setReadStatesByChannel((prev) => {
            const existingCursors = prev.channelId === targetChannelId ? prev.cursors : {}
            if (existingCursors[uid] && !isReadCursorAheadOrEqual(res.data, existingCursors[uid])) {
              return prev
            }
            return {
              channelId: targetChannelId,
              cursors: { ...existingCursors, [uid]: res.data },
            }
          })
        })
        .catch(() => {
          if (lastSubmittedReadIdRef.current === latestMsgId) {
            lastSubmittedReadIdRef.current = null
          }
        })
    }, 450)
  }, [resolvedWorkspaceId, channelId, userId])

  // Re-check read marking on messages load/update, window focus, and tab visibility
  useEffect(() => {
    if (loading || messages.length === 0) return
    const timer = setTimeout(() => {
      scheduleMarkRead()
    }, 80)
    return () => clearTimeout(timer)
  }, [loading, messages.length, scheduleMarkRead])

  useEffect(() => {
    const handleVisibilityOrFocus = () => {
      scheduleMarkRead()
    }
    document.addEventListener('visibilitychange', handleVisibilityOrFocus)
    window.addEventListener('focus', handleVisibilityOrFocus)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
      window.removeEventListener('focus', handleVisibilityOrFocus)
    }
  }, [scheduleMarkRead])

  // Auto-dismiss reaction error banner
  useEffect(() => {
    if (!reactionError) return
    const timer = setTimeout(() => setReactionError(''), 5000)
    return () => clearTimeout(timer)
  }, [reactionError])

  // Auto-scroll to newest message (skipped when navigating to a deep-linked message)
  useEffect(() => {
    if (loading || (deepLinkTarget && deepLinkTarget.channelId === channel?.id)) return
    const behavior = initialLoadRef.current ? 'auto' : 'smooth'
    initialLoadRef.current = false
    messagesEndRef.current?.scrollIntoView({ behavior })
  }, [messages, loading, deepLinkTarget, channel?.id])

  // Handle deep-link navigation to a main-feed channel message
  useEffect(() => {
    if (loading || !deepLinkTarget || deepLinkTarget.channelId !== channel?.id) return
    if (deepLinkTarget.parentMessageId) return

    if (deepLinkTarget.messageId) {
      const targetId = String(deepLinkTarget.messageId)
      const timer = setTimeout(() => {
        const el = feedContainerRef.current?.querySelector(
          `[data-message-id="${CSS.escape(targetId)}"]`,
        )
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' })
          setHighlightedMessageId(targetId)
        }
        onClearDeepLinkTarget?.()
      }, 60)
      return () => clearTimeout(timer)
    }

    onClearDeepLinkTarget?.()
  }, [loading, deepLinkTarget, channel?.id, messages.length, onClearDeepLinkTarget])

  useEffect(() => {
    if (!highlightedMessageId) return
    const timer = setTimeout(() => setHighlightedMessageId(null), 2600)
    return () => clearTimeout(timer)
  }, [highlightedMessageId])

  const handleParentSummaryUpdated = (parentId, summary) => {
    if (!parentId || !summary) return
    setMessages((prev) =>
      prev.map((m) =>
        getMessageId(m) === parentId
          ? {
              ...m,
              reply_count:
                typeof summary.reply_count === 'number'
                  ? summary.reply_count
                  : Number(m.reply_count || 0),
              last_reply_at: summary.last_reply_at ?? m.last_reply_at,
              reply_participant_ids: Array.isArray(summary.reply_participant_ids)
                ? summary.reply_participant_ids
                : m.reply_participant_ids || [],
            }
          : m,
      ),
    )
  }

  const handleToggleReaction = async (messageId, emoji) => {
    if (!resolvedWorkspaceId || !channel?.id || !messageId || !emoji) return null
    const lockKey = `${messageId}:${emoji}`
    if (inFlightReactionsRef.current.has(lockKey)) return null

    inFlightReactionsRef.current.add(lockKey)
    setPendingReactionKeys((prev) => ({ ...prev, [lockKey]: true }))
    setReactionError('')

    const isTopLevelMessage = messages.some((m) => getMessageId(m) === messageId)
    let previousMessages = null
    if (isTopLevelMessage) {
      previousMessages = messages
      setMessages((prev) =>
        prev.map((m) =>
          getMessageId(m) === messageId
            ? {
                ...m,
                reactions: applyOptimisticReaction(m.reactions, user?.id, emoji),
              }
            : m,
        ),
      )
    }

    try {
      const res = await axios.post(
        `/api/workspaces/${resolvedWorkspaceId}/channels/${channel.id}/messages/${messageId}/reactions`,
        { emoji },
      )
      const serverReactions = Array.isArray(res.data?.reactions) ? res.data.reactions : []
      if (isTopLevelMessage && !res.data?.parent_message_id) {
        setMessages((prev) =>
          prev.map((m) =>
            getMessageId(m) === messageId ? { ...m, reactions: serverReactions } : m,
          ),
        )
      }
      return res.data
    } catch (err) {
      if (previousMessages) {
        setMessages(previousMessages)
      }
      setReactionError(err.response?.data?.detail || 'Failed to update reaction.')
      throw err
    } finally {
      inFlightReactionsRef.current.delete(lockKey)
      setPendingReactionKeys((prev) => {
        const next = { ...prev }
        delete next[lockKey]
        return next
      })
    }
  }

  const emitTypingStop = (targetChannelId = channel?.id, targetWorkspaceId = resolvedWorkspaceId) => {
    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current)
      typingStopTimerRef.current = null
    }
    if (!isCurrentlyTypingRef.current || !targetChannelId) return
    isCurrentlyTypingRef.current = false
    lastTypingStartAtRef.current = 0
    connectSocket().emit('typing:stop', {
      workspace_id: targetWorkspaceId,
      channel_id: targetChannelId,
    })
  }

  const handleDraftChange = (nextValue) => {
    setDraft(nextValue)
    if (!channel?.id) return

    const trimmed = nextValue.trim()
    const isSlashCommand = nextValue.trimStart().startsWith('/')
    if (!trimmed || isSlashCommand) {
      emitTypingStop(channel.id, resolvedWorkspaceId)
      return
    }

    const now = Date.now()
    if (!isCurrentlyTypingRef.current || now - lastTypingStartAtRef.current >= 2000) {
      isCurrentlyTypingRef.current = true
      lastTypingStartAtRef.current = now
      connectSocket().emit('typing:start', {
        workspace_id: resolvedWorkspaceId,
        channel_id: channel.id,
      })
    }

    if (typingStopTimerRef.current) {
      clearTimeout(typingStopTimerRef.current)
    }
    const targetChannelId = channel.id
    const targetWorkspaceId = resolvedWorkspaceId
    typingStopTimerRef.current = setTimeout(() => {
      emitTypingStop(targetChannelId, targetWorkspaceId)
    }, 3000)
  }

  const runCopilot = async (command, promptText = null) => {
    if (!resolvedWorkspaceId || !channel?.id || copilotLoading) return
    const targetChannelId = channel.id

    setCopilotLoading(true)
    setCopilotError('')

    try {
      const res = await axios.post(
        `/api/workspaces/${resolvedWorkspaceId}/channels/${targetChannelId}/copilot`,
        {
          command,
          prompt: promptText,
        },
      )
      if (activeChannelIdRef.current !== targetChannelId) return
      appendUniqueMessage(res.data)
    } catch (err) {
      if (activeChannelIdRef.current !== targetChannelId) return
      setCopilotError(err.response?.data?.detail || 'TeamX AI could not process that request.')
    } finally {
      if (activeChannelIdRef.current === targetChannelId) {
        setCopilotLoading(false)
      }
    }
  }

  const handleSelectAttachment = (file) => {
    if (!file) return
    const check = validateUploadFile(file)
    if (!check.valid) {
      setUploadError(check.error)
      return
    }
    setUploadError('')
    setPendingAttachment(file)
    inputRef.current?.focus()
  }

  const sendCurrentMessage = async () => {
    const trimmed = draft.trim()
    if ((!trimmed && !pendingAttachment) || !channel?.id || uploadingFile) return

    emitTypingStop(channel.id, resolvedWorkspaceId)

    if (pendingAttachment && resolvedWorkspaceId) {
      setUploadingFile(true)
      setUploadError('')
      try {
        const formData = new FormData()
        formData.append('file', pendingAttachment)
        formData.append('channel_id', channel.id)
        formData.append('post_message', 'true')
        formData.append('caption', trimmed)

        const res = await axios.post(
          `/api/workspaces/${resolvedWorkspaceId}/files`,
          formData,
        )
        if (res.data?.message) {
          appendUniqueMessage(res.data.message)
        }
        setPendingAttachment(null)
        setDraft('')
        setTimeout(scheduleMarkRead, 150)
      } catch (err) {
        setUploadError(err.response?.data?.detail || 'Failed to upload file.')
      } finally {
        setUploadingFile(false)
      }
      return
    }

    // /summarize runs copilot without emitting a plain user chat message
    if (/^\/summarize(?:\s|$)/i.test(trimmed)) {
      setDraft('')
      runCopilot('summarize')
      return
    }

    // /tasks opens the ExtractTasksModal for this channel without emitting a plain user message
    if (/^\/tasks(?:\s|$)/i.test(trimmed)) {
      setDraft('')
      onExtractTasks?.({
        source_type: 'channel',
        source_id: channel.id,
        source_label: `#${channel.name}`,
      })
      return
    }

    // @TeamX <question> sends the user's message normally AND triggers copilot ask
    const teamxMatch = /^@teamx\b[:,]?\s*([\s\S]*)$/i.exec(trimmed)
    const socket = connectSocket()
    socket.emit('send_message', {
      channel_id: channel.id,
      content: trimmed,
    })
    setDraft('')
    setTimeout(scheduleMarkRead, 150)

    if (teamxMatch) {
      const question = teamxMatch[1]?.trim() || ''
      if (question) {
        runCopilot('ask', question)
      }
    }
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    sendCurrentMessage()
  }

  const applyMentionInsertion = ({ nextValue, nextCursor }) => {
    handleDraftChange(nextValue)
    setCursorPos(nextCursor)
    requestAnimationFrame(() => {
      if (inputRef.current) {
        inputRef.current.focus()
        inputRef.current.setSelectionRange(nextCursor, nextCursor)
      }
    })
  }

  const handleKeyDown = (e) => {
    if (mention.handleMentionKeyDown(e, applyMentionInsertion)) {
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      sendCurrentMessage()
    }
  }

  const trimmedStart = draft.trimStart()
  const showSlashHint =
    trimmedStart.startsWith('/') &&
    !/^\/(?:summarize|tasks)\s+\S/i.test(trimmedStart)
  const showMentionHint =
    /^@(?:t(?:e(?:a(?:m(?:x)?)?)?)?)?$/i.test(trimmedStart) ||
    /^@teamx\s*$/i.test(trimmedStart)

  const typingNames =
    typingUsersState.channelId === channel?.id ? Object.values(typingUsersState.users) : []
  let typingText = ''
  if (typingNames.length === 1) {
    typingText = `${typingNames[0]} is typing...`
  } else if (typingNames.length === 2) {
    typingText = `${typingNames[0]} and ${typingNames[1]} are typing...`
  } else if (typingNames.length >= 3) {
    const othersCount = typingNames.length - 2
    typingText = `${typingNames[0]}, ${typingNames[1]} and ${othersCount} ${
      othersCount === 1 ? 'other' : 'others'
    } are typing...`
  }

  const activeThreadParent = activeThreadParentId
    ? messages.find((m) => getMessageId(m) === activeThreadParentId) ||
      (deepLinkTarget &&
      deepLinkTarget.channelId === channel?.id &&
      String(deepLinkTarget.parentMessageId || '') === activeThreadParentId
        ? { _id: activeThreadParentId }
        : null)
    : null

  return (
    <div className="flex min-h-0 flex-1 bg-[#F7F5F0] dark:bg-zinc-950">
      <div
        onDragEnter={(e) => {
          e.preventDefault()
          if (!e.dataTransfer?.types?.includes('Files')) return
          dragCounterRef.current += 1
          setIsDraggingFile(true)
        }}
        onDragOver={(e) => {
          e.preventDefault()
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
        }}
        onDragLeave={(e) => {
          e.preventDefault()
          dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
          if (dragCounterRef.current === 0) setIsDraggingFile(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          dragCounterRef.current = 0
          setIsDraggingFile(false)
          const dropped = e.dataTransfer?.files?.[0]
          if (dropped) handleSelectAttachment(dropped)
        }}
        className="relative flex min-w-0 flex-1 flex-col bg-[#F7F5F0] dark:bg-zinc-950"
      >
        {isDraggingFile && (
          <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center bg-[#F7F5F0]/90 p-6 backdrop-blur-xs dark:bg-zinc-950/85">
            <div className="flex flex-col items-center rounded-2xl border-2 border-dashed border-indigo-500/70 bg-white px-8 py-6 text-center shadow-2xl dark:bg-indigo-950/30">
              <Upload className="h-8 w-8 text-indigo-600 dark:text-indigo-400" />
              <p className="mt-3 text-sm font-semibold text-[#171719] dark:text-zinc-100">
                Drop PDF or notes to share in #{channel.name}
              </p>
              <p className="mt-1 text-xs text-[#6B665C] dark:text-zinc-400">
                PDF, TXT, MD, CSV, or JSON up to 10 MB
              </p>
            </div>
          </div>
        )}
        {/* Channel Header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#E8E3D9] bg-[#FDFCF9]/85 px-4 backdrop-blur-xs dark:border-white/[0.08] dark:bg-zinc-950 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          {onOpenSidebar && (
            <button
              type="button"
              onClick={onOpenSidebar}
              aria-label="Open sidebar"
              className="rounded-lg p-1.5 text-[#6B665C] hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100 md:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
          )}

          <div className="flex min-w-0 items-center gap-2">
            {channel.type === 'private' ? (
              <Lock className="h-4 w-4 shrink-0 text-[#6B665C] dark:text-zinc-400" />
            ) : (
              <span className="text-base font-medium text-[#6B665C] dark:text-zinc-400">#</span>
            )}
            <h1 className="truncate text-sm font-semibold text-[#171719] dark:text-zinc-100">{channel.name}</h1>
            <span className="rounded-full border border-[#E8E3D9] bg-white px-2 py-0.5 text-[11px] text-[#6B665C] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              {channel.type}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {channel.type === 'private' && (
            <button
              type="button"
              onClick={() => setMembersModalOpen(true)}
              disabled={!resolvedWorkspaceId}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E3D9] bg-white px-2.5 py-1 text-xs font-medium text-[#27272A] shadow-2xs transition hover:border-[#D5CEC0] hover:bg-[#FAF8F5] disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-200 dark:shadow-none dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900 dark:hover:text-indigo-300"
            >
              <Users className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              Members
              <span className="rounded bg-[#EDE8DF] px-1.5 py-0.2 text-[10px] text-[#4A463F] dark:bg-zinc-800 dark:text-zinc-400">
                {Array.isArray(channel.members) ? channel.members.length : 0}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => runCopilot('summarize')}
            disabled={copilotLoading || !resolvedWorkspaceId}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E3D9] bg-white px-2.5 py-1 text-xs font-medium text-[#27272A] shadow-2xs transition hover:border-[#D5CEC0] hover:bg-[#FAF8F5] disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-200 dark:shadow-none dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900 dark:hover:text-indigo-300"
          >
            {copilotLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600 dark:text-indigo-400" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            )}
            Summarize
          </button>

          {onExtractTasks && (
            <button
              type="button"
              onClick={() =>
                onExtractTasks({
                  source_type: 'channel',
                  source_id: channel.id,
                  source_label: `#${channel.name}`,
                })
              }
              disabled={!resolvedWorkspaceId}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E3D9] bg-white px-2.5 py-1 text-xs font-medium text-[#27272A] shadow-2xs transition hover:border-[#D5CEC0] hover:bg-[#FAF8F5] disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-200 dark:shadow-none dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900 dark:hover:text-indigo-300"
            >
              <ListTodo className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              <span className="hidden sm:inline">Extract Tasks</span>
            </button>
          )}

          {workspaceName && (
            <span className="hidden text-xs text-[#6B665C] dark:text-zinc-500 md:inline">{workspaceName}</span>
          )}
        </div>
      </header>

      {/* Reaction Error Banner */}
      {reactionError && !activeThreadParent && (
        <div className="flex items-center justify-between gap-2 border-b border-red-900/50 bg-red-950/30 px-4 py-2 text-xs text-red-300 md:px-6">
          <span className="flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {reactionError}
          </span>
          <button
            type="button"
            onClick={() => setReactionError('')}
            aria-label="Dismiss reaction error"
            className="rounded p-0.5 hover:bg-red-900/40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Scrollable Message Feed */}
      <div
        ref={feedContainerRef}
        onScroll={scheduleMarkRead}
        className="flex-1 overflow-y-auto px-4 py-4 md:px-6"
      >
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading messages...
          </div>
        ) : error ? (
          <div className="flex h-full items-center justify-center">
            <div className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">
              {error}
            </div>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-white text-[#171719] ring-1 ring-[#E8E3D9] shadow-2xs dark:bg-zinc-900 dark:text-zinc-400 dark:ring-zinc-800">
              <MessageSquare className="h-5 w-5" />
            </div>
            <p className="mt-3 text-sm font-medium text-[#171719] dark:text-zinc-200">
              Welcome to #{channel.name}
            </p>
            <p className="mt-1 text-xs text-[#6B665C] dark:text-zinc-500">
              Send a message, type <code className="font-semibold text-[#171719] dark:text-zinc-300">@TeamX</code> to ask AI, or{' '}
              <code className="font-semibold text-[#171719] dark:text-zinc-300">/summarize</code>.
            </p>
          </div>
        ) : (
          <div className="space-y-0.5">
            {(() => {
              const { seenByMessageId, latestSeenHereByMessageId } = computeMessageReadReceipts(
                messages,
                readStates,
                user?.id,
                workspaceMembers,
              )
              return messages.map((msg, idx) => {
                const msgId = getMessageId(msg)
                const prevMsg = idx > 0 ? messages[idx - 1] : null
                const currDayKey = getMessageDayKey(msg.created_at)
                const prevDayKey = prevMsg ? getMessageDayKey(prevMsg.created_at) : ''
                const showDateDivider = Boolean(currDayKey) && (idx === 0 || currDayKey !== prevDayKey)
                const dateLabel = showDateDivider ? formatDateDividerLabel(msg.created_at) : ''
                const isGrouped =
                  !showDateDivider && prevMsg ? shouldGroupMessages(prevMsg, msg) : false

                return (
                  <div
                    key={msgId}
                    className={
                      !showDateDivider && !isGrouped && idx > 0 ? 'pt-2' : ''
                    }
                  >
                    {showDateDivider && dateLabel && (
                      <div
                        role="separator"
                        aria-label={dateLabel}
                        className="my-3 flex items-center gap-3 first:mt-1"
                      >
                        <div className="h-px flex-1 bg-[#E8E3D9] dark:bg-white/[0.06]" />
                        <span className="rounded-full border border-[#E8E3D9] bg-white px-3 py-0.5 text-[11px] font-medium text-[#6B665C] shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/90 dark:text-zinc-400 dark:shadow-none">
                          {dateLabel}
                        </span>
                        <div className="h-px flex-1 bg-[#E8E3D9] dark:bg-white/[0.06]" />
                      </div>
                    )}
                    <MessageItem
                      message={msg}
                      workspaceId={resolvedWorkspaceId}
                      currentUserId={user?.id}
                      workspaceMembers={workspaceMembers}
                      allowReply
                      grouped={isGrouped}
                      isThreadActive={Boolean(activeThreadParentId && msgId === activeThreadParentId)}
                      isHighlighted={highlightedMessageId === msgId}
                      seenBy={seenByMessageId[msgId] || []}
                      latestSeenBy={latestSeenHereByMessageId[msgId] || []}
                      pendingReactionKeys={pendingReactionKeys}
                      onToggleReaction={handleToggleReaction}
                      onOpenThread={(targetMsg) => setActiveThreadParentId(getMessageId(targetMsg))}
                      onPreviewFile={onPreviewFile}
                      onSelectMember={onSelectMember}
                    />
                  </div>
                )
              })
            })()}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Fixed Bottom Input Bar */}
      <form
        onSubmit={handleSubmit}
        className="shrink-0 border-t border-[#E8E3D9] bg-[#FDFCF9] px-4 py-3 dark:border-white/[0.08] dark:bg-zinc-950 md:px-6"
      >
        {/* Copilot Status / Errors / Command Hints */}
        {(copilotLoading || copilotError || showSlashHint || showMentionHint) && (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {copilotLoading && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 text-xs text-indigo-700 dark:text-indigo-300">
                <Loader2 className="h-3 w-3 animate-spin" />
                TeamX AI is thinking...
              </span>
            )}

            {copilotError && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                {copilotError}
                <button
                  type="button"
                  onClick={() => setCopilotError('')}
                  aria-label="Dismiss error"
                  className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            )}

            {showSlashHint && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setDraft('/summarize')
                    inputRef.current?.focus()
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E3D9] bg-white px-2.5 py-1 text-xs text-[#27272A] transition hover:border-indigo-500/40 hover:text-indigo-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:text-indigo-300"
                >
                  <Sparkles className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
                  <code className="font-semibold text-indigo-600 dark:text-indigo-300">/summarize</code>
                  <span className="text-[#6B665C] dark:text-zinc-500">Summarize recent messages</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDraft('/tasks')
                    inputRef.current?.focus()
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E3D9] bg-white px-2.5 py-1 text-xs text-[#27272A] transition hover:border-indigo-500/40 hover:text-indigo-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:text-indigo-300"
                >
                  <ListTodo className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
                  <code className="font-semibold text-indigo-600 dark:text-indigo-300">/tasks</code>
                  <span className="text-[#6B665C] dark:text-zinc-500">Extract tasks to board</span>
                </button>
              </>
            )}

            {!mention.isOpen && showMentionHint && (
              <button
                type="button"
                onClick={() => {
                  setDraft('@TeamX ')
                  inputRef.current?.focus()
                }}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E3D9] bg-white px-2.5 py-1 text-xs text-[#27272A] transition hover:border-indigo-500/40 hover:text-indigo-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:text-indigo-300"
              >
                <Sparkles className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
                <code className="font-semibold text-indigo-600 dark:text-indigo-300">@TeamX</code>
                <span className="text-[#6B665C] dark:text-zinc-500">Ask AI about channel &amp; workspace</span>
              </button>
            )}
          </div>
        )}

        <MentionAutocomplete
          open={mention.isOpen}
          suggestions={mention.suggestions}
          activeIndex={mention.activeIndex}
          onHoverIndex={mention.setActiveIndex}
          onSelect={(item) => {
            const res = mention.applySuggestion(item)
            if (res) applyMentionInsertion(res)
          }}
        />

        {uploadError && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-1.5 text-xs text-red-300">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {uploadError}
            </span>
            <button
              type="button"
              onClick={() => setUploadError('')}
              aria-label="Dismiss upload error"
              className="rounded p-0.5 hover:bg-red-900/40"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {pendingAttachment && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs dark:border-indigo-500/35 dark:bg-indigo-950/25">
            <div className="flex min-w-0 items-center gap-2">
              <Paperclip className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <span className="truncate font-medium text-[#171719] dark:text-zinc-100">
                {pendingAttachment.name}
              </span>
              <span className="shrink-0 text-[11px] text-[#57534E] dark:text-zinc-400">
                ({formatFileSize(pendingAttachment.size)})
              </span>
            </div>
            <button
              type="button"
              disabled={uploadingFile}
              onClick={() => setPendingAttachment(null)}
              aria-label="Remove attachment"
              className="rounded p-1 text-[#57534E] transition hover:bg-indigo-100 hover:text-[#171719] disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {typingText && (
          <div
            aria-live="polite"
            className="mb-1.5 flex items-center gap-2 px-1 text-xs text-zinc-400"
          >
            <span className="inline-flex items-center gap-0.5" aria-hidden="true">
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:0ms]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:150ms]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-indigo-400 [animation-delay:300ms]" />
            </span>
            <span className="truncate">{typingText}</span>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept={ALLOWED_ACCEPT_ATTR}
          onChange={(e) => {
            const picked = e.target.files?.[0]
            e.target.value = ''
            if (picked) handleSelectAttachment(picked)
          }}
          className="hidden"
        />

        <div className="flex items-end gap-2 rounded-xl border border-[#E8E3D9] bg-white px-3 py-2 shadow-2xs focus-within:border-indigo-500/60 focus-within:ring-1 focus-within:ring-indigo-500/30 dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <button
            type="button"
            disabled={uploadingFile || !resolvedWorkspaceId}
            onClick={() => fileInputRef.current?.click()}
            title="Attach PDF, TXT, MD, CSV, or JSON"
            aria-label="Attach file"
            className="mb-0.5 rounded-lg p-1 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <Paperclip className="h-4 w-4" />
          </button>

          <textarea
            ref={inputRef}
            rows={1}
            value={draft}
            onChange={(e) => {
              handleDraftChange(e.target.value)
              setCursorPos(e.target.selectionStart ?? e.target.value.length)
              mention.resetDismiss()
            }}
            onClick={(e) => setCursorPos(e.target.selectionStart ?? draft.length)}
            onKeyUp={(e) => setCursorPos(e.target.selectionStart ?? draft.length)}
            onKeyDown={handleKeyDown}
            placeholder={
              pendingAttachment
                ? 'Add an optional caption for this file...'
                : `Message #${channel.name} (type @ to mention, or /summarize)`
            }
            aria-label={`Message #${channel.name}`}
            className="max-h-32 min-h-[24px] flex-1 resize-none bg-transparent text-sm text-[#171719] placeholder:text-[#8C857A] focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          <button
            type="submit"
            disabled={uploadingFile || (!draft.trim() && !pendingAttachment)}
            aria-label="Send message"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#171719] px-3 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#232327] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
          >
            {uploadingFile ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <SendHorizontal className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">
              {uploadingFile ? 'Uploading...' : 'Send'}
            </span>
          </button>
        </div>
      </form>
      </div>

      {Boolean(activeThreadParent) && (
        <Suspense fallback={null}>
          <ThreadPanel
            open={Boolean(activeThreadParent)}
            workspaceId={resolvedWorkspaceId}
            channel={channel}
            parentMessage={activeThreadParent}
            workspaceMembers={workspaceMembers}
            onlineUserIds={onlineUserIds}
            currentUserId={user?.id}
            highlightMessageId={
              deepLinkTarget &&
              deepLinkTarget.channelId === channel?.id &&
              String(deepLinkTarget.parentMessageId || '') === activeThreadParentId
                ? deepLinkTarget.messageId
                : null
            }
            onHighlightConsumed={onClearDeepLinkTarget}
            pendingReactionKeys={pendingReactionKeys}
            reactionError={reactionError}
            onDismissReactionError={() => setReactionError('')}
            onToggleReaction={handleToggleReaction}
            onParentSummaryUpdated={handleParentSummaryUpdated}
            onSelectMember={onSelectMember}
            onClose={() => setActiveThreadParentId(null)}
          />
        </Suspense>
      )}

      {membersModalOpen && (
        <Suspense fallback={null}>
          <PrivateChannelMembersModal
            open={membersModalOpen}
            workspaceId={resolvedWorkspaceId}
            channel={channel}
            workspaceMembers={workspaceMembers}
            onlineUserIds={onlineUserIds}
            currentUserId={user?.id}
            currentUserRole={currentUserRole}
            onClose={() => setMembersModalOpen(false)}
            onChannelMembersUpdated={onChannelMembersUpdated}
          />
        </Suspense>
      )}
    </div>
  )
}
