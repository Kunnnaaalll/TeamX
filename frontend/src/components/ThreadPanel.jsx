import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import { AlertCircle, Loader2, Lock, MessageSquare, RotateCw, SendHorizontal, X } from 'lucide-react'
import { applyOptimisticReaction, getMessageId } from '../lib/messageUtils'
import useMentionAutocomplete from '../hooks/useMentionAutocomplete'
import { connectSocket } from '../lib/socket'
import MentionAutocomplete from './MentionAutocomplete'
import MessageItem from './MessageItem'

function ThreadPanelContent({
  workspaceId,
  channel,
  parentMessage,
  workspaceMembers = [],
  onlineUserIds = [],
  currentUserId,
  highlightMessageId = null,
  onHighlightConsumed,
  pendingReactionKeys = {},
  reactionError = '',
  onDismissReactionError,
  onToggleReaction,
  onParentSummaryUpdated,
  onSelectMember,
  onClose,
}) {
  const parentId = getMessageId(parentMessage)
  const channelId = channel?.id

  const [fetchedParent, setFetchedParent] = useState(null)
  const [replies, setReplies] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [retryCount, setRetryCount] = useState(0)
  const [activeHighlightId, setActiveHighlightId] = useState(null)

  const [draft, setDraft] = useState('')
  const [cursorPos, setCursorPos] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')

  const repliesEndRef = useRef(null)
  const scrollContainerRef = useRef(null)
  const textareaRef = useRef(null)
  const initialLoadRef = useRef(true)

  const mention = useMentionAutocomplete({
    value: draft,
    cursorPos,
    members: workspaceMembers,
    onlineUserIds,
    currentUserId,
    channel,
    allowTeamX: false,
  })

  // Fetch thread parent & replies on open or retry
  useEffect(() => {
    if (!workspaceId || !channelId || !parentId) return

    let active = true
    initialLoadRef.current = true

    axios
      .get(
        `/api/workspaces/${workspaceId}/channels/${channelId}/messages/${parentId}/replies`,
      )
      .then((res) => {
        if (!active) return
        setFetchedParent(res.data?.parent || null)
        setReplies(Array.isArray(res.data?.replies) ? res.data.replies : [])
        setError('')
      })
      .catch((err) => {
        if (!active) return
        setError(err.response?.data?.detail || 'Failed to load thread replies.')
      })
      .finally(() => {
        if (!active) return
        setLoading(false)
      })

    return () => {
      active = false
    }
  }, [workspaceId, channelId, parentId, retryCount])

  // Real-time Socket.IO sync for replies and reply reactions in the open thread
  useEffect(() => {
    if (!channelId || !parentId) return

    const socket = connectSocket()

    const handleReplyCreated = (payload) => {
      if (!payload || payload.channel_id !== channelId) return
      if (String(payload.parent_message_id || '') !== parentId) return
      const incoming = payload.reply
      if (!incoming) return
      const incomingId = getMessageId(incoming)
      setReplies((prev) => {
        if (prev.some((r) => getMessageId(r) === incomingId)) return prev
        return [...prev, incoming]
      })
    }

    const handleReactionUpdated = (payload) => {
      if (!payload || payload.channel_id !== channelId) return
      if (String(payload.parent_message_id || '') !== parentId) return
      const targetId = String(payload.message_id || '')
      if (!targetId) return
      const nextReactions = Array.isArray(payload.reactions) ? payload.reactions : []
      setReplies((prev) =>
        prev.map((r) => (getMessageId(r) === targetId ? { ...r, reactions: nextReactions } : r)),
      )
    }

    socket.on('message:reply_created', handleReplyCreated)
    socket.on('message:reaction_updated', handleReactionUpdated)
    return () => {
      socket.off('message:reply_created', handleReplyCreated)
      socket.off('message:reaction_updated', handleReactionUpdated)
    }
  }, [channelId, parentId])

  // Auto-scroll to latest reply on load and when new replies arrive (unless highlighting a target)
  useEffect(() => {
    if (loading || highlightMessageId) return
    const behavior = initialLoadRef.current ? 'auto' : 'smooth'
    initialLoadRef.current = false
    repliesEndRef.current?.scrollIntoView({ behavior })
  }, [replies.length, loading, highlightMessageId])

  // Deep-link scroll + temporary highlight inside ThreadPanel
  useEffect(() => {
    if (loading || !highlightMessageId) return
    const targetId = String(highlightMessageId)
    const timer = setTimeout(() => {
      const el = scrollContainerRef.current?.querySelector(
        `[data-message-id="${CSS.escape(targetId)}"]`,
      )
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' })
        setActiveHighlightId(targetId)
      }
      onHighlightConsumed?.()
    }, 60)
    return () => clearTimeout(timer)
  }, [loading, highlightMessageId, replies.length, onHighlightConsumed])

  useEffect(() => {
    if (!activeHighlightId) return
    const timer = setTimeout(() => setActiveHighlightId(null), 2600)
    return () => clearTimeout(timer)
  }, [activeHighlightId])

  // Close on Esc when no higher modal or popover is open
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key !== 'Escape') return
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const handleRetry = () => {
    setError('')
    setLoading(true)
    setRetryCount((c) => c + 1)
  }

  const handleThreadToggleReaction = async (messageId, emoji) => {
    if (!onToggleReaction) return
    if (messageId === parentId) {
      await onToggleReaction(messageId, emoji)
      return
    }

    const previousReplies = replies
    setReplies((prev) =>
      prev.map((r) =>
        getMessageId(r) === messageId
          ? {
              ...r,
              reactions: applyOptimisticReaction(r.reactions, currentUserId, emoji),
            }
          : r,
      ),
    )

    try {
      const updated = await onToggleReaction(messageId, emoji)
      if (updated && Array.isArray(updated.reactions)) {
        setReplies((prev) =>
          prev.map((r) =>
            getMessageId(r) === messageId ? { ...r, reactions: updated.reactions } : r,
          ),
        )
      }
    } catch {
      setReplies(previousReplies)
    }
  }

  const submitReply = async () => {
    const trimmed = draft.trim()
    if (!trimmed || submitting || !workspaceId || !channelId || !parentId) return

    setSubmitting(true)
    setSubmitError('')

    try {
      const res = await axios.post(
        `/api/workspaces/${workspaceId}/channels/${channelId}/messages/${parentId}/replies`,
        { content: trimmed },
      )
      const createdReply = res.data?.reply
      if (createdReply) {
        const createdId = getMessageId(createdReply)
        setReplies((prev) => {
          if (prev.some((r) => getMessageId(r) === createdId)) return prev
          return [...prev, createdReply]
        })
      }
      if (res.data?.parent_summary) {
        onParentSummaryUpdated?.(parentId, res.data.parent_summary)
      }
      setDraft('')
    } catch (err) {
      setSubmitError(err.response?.data?.detail || 'Failed to post reply.')
    } finally {
      setSubmitting(false)
    }
  }

  const applyMentionInsertion = ({ nextValue, nextCursor }) => {
    setDraft(nextValue)
    setCursorPos(nextCursor)
    requestAnimationFrame(() => {
      if (textareaRef.current) {
        textareaRef.current.focus()
        textareaRef.current.setSelectionRange(nextCursor, nextCursor)
      }
    })
  }

  const handleKeyDown = (e) => {
    if (mention.handleMentionKeyDown(e, applyMentionInsertion)) {
      return
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submitReply()
    }
  }

  const displayParent = fetchedParent
    ? {
        ...fetchedParent,
        ...parentMessage,
        reactions: parentMessage?.reactions ?? fetchedParent.reactions,
        reply_count: parentMessage?.reply_count ?? fetchedParent.reply_count,
        last_reply_at: parentMessage?.last_reply_at ?? fetchedParent.last_reply_at,
        reply_participant_ids:
          parentMessage?.reply_participant_ids ?? fetchedParent.reply_participant_ids,
      }
    : parentMessage

  const replyTotal = Math.max(Number(displayParent?.reply_count || 0), replies.length)

  return (
    <aside
      aria-label="Thread replies"
      className="fixed inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-[#E8E3D9] bg-[#FDFCF9] shadow-2xl dark:border-zinc-800/80 dark:bg-zinc-950 lg:static lg:z-auto lg:w-[400px] lg:max-w-none lg:shrink-0 lg:shadow-none xl:w-[420px]"
    >
      {/* Header */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[#E8E3D9] px-4 dark:border-zinc-800/80">
        <div className="flex min-w-0 items-center gap-2">
          <MessageSquare className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
          <h2 className="text-sm font-semibold text-[#171719] dark:text-zinc-100">Thread</h2>
          <span className="inline-flex min-w-0 items-center gap-1 truncate text-xs text-[#6B665C] dark:text-zinc-400">
            {channel?.type === 'private' ? (
              <Lock className="h-3 w-3 shrink-0" />
            ) : (
              <span>#</span>
            )}
            <span className="truncate">{channel?.name}</span>
          </span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close thread"
          className="rounded-lg p-1.5 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Parent + Replies */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-3 py-3">
        {reactionError && (
          <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-red-900/60 bg-red-950/40 px-3 py-2 text-xs text-red-300">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {reactionError}
            </span>
            {onDismissReactionError && (
              <button
                type="button"
                onClick={onDismissReactionError}
                aria-label="Dismiss reaction error"
                className="rounded p-0.5 hover:bg-red-900/40"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        )}

        {displayParent && (
          <div className="pb-2">
            <MessageItem
              message={displayParent}
              currentUserId={currentUserId}
              workspaceMembers={workspaceMembers}
              allowReply={false}
              isHighlighted={activeHighlightId === getMessageId(displayParent)}
              pendingReactionKeys={pendingReactionKeys}
              onToggleReaction={handleThreadToggleReaction}
              onSelectMember={onSelectMember}
              compact
            />
          </div>
        )}

        {/* Divider */}
        <div className="my-2 flex items-center gap-3 px-2">
          <span className="text-[11px] font-medium text-[#6B665C] dark:text-zinc-500">
            {replyTotal === 1 ? '1 reply' : `${replyTotal} replies`}
          </span>
          <div className="h-px flex-1 bg-[#E8E3D9] dark:bg-zinc-800/80" />
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading replies...
          </div>
        ) : error ? (
          <div className="mx-2 rounded-xl border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={handleRetry}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-red-800/60 bg-red-950/50 px-2.5 py-1 text-[11px] font-medium text-red-200 transition hover:bg-red-900/50"
            >
              <RotateCw className="h-3 w-3" />
              Retry
            </button>
          </div>
        ) : replies.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-zinc-500">
            No replies yet. Start the thread below.
          </p>
        ) : (
          <div className="space-y-2">
            {replies.map((reply) => {
              const replyId = getMessageId(reply)
              return (
                <MessageItem
                  key={replyId}
                  message={reply}
                  currentUserId={currentUserId}
                  workspaceMembers={workspaceMembers}
                  allowReply={false}
                  isHighlighted={activeHighlightId === replyId}
                  pendingReactionKeys={pendingReactionKeys}
                  onToggleReaction={handleThreadToggleReaction}
                  onSelectMember={onSelectMember}
                  compact
                />
              )
            })}
            <div ref={repliesEndRef} />
          </div>
        )}
      </div>

      {/* Bottom Reply Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submitReply()
        }}
        className="shrink-0 border-t border-[#E8E3D9] bg-[#FDFCF9] p-3 dark:border-zinc-800/80 dark:bg-zinc-950"
      >
        {submitError && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {submitError}
            </span>
            <button
              type="button"
              onClick={() => setSubmitError('')}
              aria-label="Dismiss reply error"
              className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
            >
              <X className="h-3 w-3" />
            </button>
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

        <div className="flex items-end gap-2 rounded-xl border border-[#E8E3D9] bg-white px-3 py-2 shadow-2xs focus-within:border-indigo-500/60 focus-within:ring-1 focus-within:ring-indigo-500/30 dark:border-zinc-800 dark:bg-zinc-900/70 dark:shadow-none">
          <textarea
            ref={textareaRef}
            rows={1}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setCursorPos(e.target.selectionStart ?? e.target.value.length)
              mention.resetDismiss()
            }}
            onClick={(e) => setCursorPos(e.target.selectionStart ?? draft.length)}
            onKeyUp={(e) => setCursorPos(e.target.selectionStart ?? draft.length)}
            onKeyDown={handleKeyDown}
            placeholder="Reply in thread... (type @ to mention)"
            aria-label="Reply in thread"
            className="max-h-28 min-h-[22px] flex-1 resize-none bg-transparent text-sm text-[#171719] placeholder:text-[#8C857A] focus:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />
          <button
            type="submit"
            disabled={!draft.trim() || submitting}
            aria-label="Send reply"
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#171719] px-2.5 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#232327] disabled:cursor-not-allowed disabled:opacity-40 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
          >
            {submitting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <SendHorizontal className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </form>
    </aside>
  )
}

export default function ThreadPanel({
  open,
  workspaceId,
  channel,
  parentMessage,
  workspaceMembers = [],
  onlineUserIds = [],
  currentUserId,
  highlightMessageId = null,
  onHighlightConsumed,
  pendingReactionKeys = {},
  reactionError = '',
  onDismissReactionError,
  onToggleReaction,
  onParentSummaryUpdated,
  onSelectMember,
  onClose,
}) {
  if (!open || !parentMessage || !channel?.id || !workspaceId) return null

  return (
    <ThreadPanelContent
      key={`${workspaceId}:${channel.id}:${getMessageId(parentMessage)}`}
      workspaceId={workspaceId}
      channel={channel}
      parentMessage={parentMessage}
      workspaceMembers={workspaceMembers}
      onlineUserIds={onlineUserIds}
      currentUserId={currentUserId}
      highlightMessageId={highlightMessageId}
      onHighlightConsumed={onHighlightConsumed}
      pendingReactionKeys={pendingReactionKeys}
      reactionError={reactionError}
      onDismissReactionError={onDismissReactionError}
      onToggleReaction={onToggleReaction}
      onParentSummaryUpdated={onParentSummaryUpdated}
      onSelectMember={onSelectMember}
      onClose={onClose}
    />
  )
}
