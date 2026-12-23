import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  FolderOpen,
  Hash,
  Home,
  Kanban,
  Layers,
  Loader2,
  Lock,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useTheme } from '../context/ThemeContext'
import { clearProfileMediaCache } from '../lib/profileMedia'
import { connectSocket } from '../lib/socket'
import HomeView from '../components/HomeView'
import NotificationsDropdown from '../components/NotificationsDropdown'
import UserAvatar from '../components/UserAvatar'
import { CreateChannelModal, CreateWorkspaceModal } from '../components/WorkspaceModals'

const AskWorkspaceModal = lazy(() => import('../components/AskWorkspaceModal'))
const ChatArea = lazy(() => import('../components/ChatArea'))
const DocEditor = lazy(() => import('../components/DocEditor'))
const ExtractTasksModal = lazy(() => import('../components/ExtractTasksModal'))
const FilePreviewModal = lazy(() => import('../components/FilePreviewModal'))
const FilesView = lazy(() => import('../components/FilesView'))
const MemberProfileModal = lazy(() => import('../components/MemberProfileModal'))
const ProfileView = lazy(() => import('../components/ProfileView'))
const TaskBoard = lazy(() => import('../components/TaskBoard'))
const WorkspaceMembersModal = lazy(() => import('../components/WorkspaceMembersModal'))

function ViewLoadingFallback() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-[var(--bg-canvas)] text-[var(--text-muted)]">
      <div className="flex items-center gap-2 text-xs">
        <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" />
        <span>Loading view...</span>
      </div>
    </div>
  )
}

const ACTIVE_WS_STORAGE_KEY = 'teamx_active_workspace'

export default function ShellLayout() {
  const { user, logout, updateUser } = useAuth()
  const { isDark, toggleTheme } = useTheme()

  const [workspaces, setWorkspaces] = useState([])
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(() =>
    localStorage.getItem(ACTIVE_WS_STORAGE_KEY),
  )
  const [prevWorkspaceId, setPrevWorkspaceId] = useState(selectedWorkspaceId)
  const [channels, setChannels] = useState([])
  const [selectedChannelId, setSelectedChannelId] = useState(null)
  const [docs, setDocs] = useState([])
  const [selectedDocId, setSelectedDocId] = useState(null)
  const [activeView, setActiveView] = useState('home')
  const [openNewTaskModal, setOpenNewTaskModal] = useState(false)

  const [loadingWorkspaces, setLoadingWorkspaces] = useState(true)
  const [loadingChannels, setLoadingChannels] = useState(() =>
    Boolean(localStorage.getItem(ACTIVE_WS_STORAGE_KEY)),
  )
  const [loadingDocs, setLoadingDocs] = useState(() =>
    Boolean(localStorage.getItem(ACTIVE_WS_STORAGE_KEY)),
  )
  const [creatingDoc, setCreatingDoc] = useState(false)
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false)
  const [channelModalOpen, setChannelModalOpen] = useState(false)
  const [membersModalOpen, setMembersModalOpen] = useState(false)
  const [membersModalInitialTab, setMembersModalInitialTab] = useState('members')
  const [selectedMemberProfileId, setSelectedMemberProfileId] = useState(null)
  const [askModalOpen, setAskModalOpen] = useState(false)
  const [extractTarget, setExtractTarget] = useState(null)
  const [members, setMembers] = useState([])
  const [onlineUserState, setOnlineUserState] = useState({ workspaceId: null, ids: [] })
  const [notificationsState, setNotificationsState] = useState({
    workspaceId: null,
    items: [],
    unreadCount: 0,
    loading: false,
    error: '',
  })
  const [notificationsRefreshKey, setNotificationsRefreshKey] = useState(0)
  const [markingAllRead, setMarkingAllRead] = useState(false)
  const [notificationToast, setNotificationToast] = useState(null)
  const [channelNotice, setChannelNotice] = useState('')
  const [pendingChatTarget, setPendingChatTarget] = useState(null)
  const [highlightedTaskId, setHighlightedTaskId] = useState(null)
  const [highlightedFileId, setHighlightedFileId] = useState(null)
  const [previewFile, setPreviewFile] = useState(null)
  const [activeThreadParentId, setActiveThreadParentId] = useState(null)
  const [tasksRefreshKey, setTasksRefreshKey] = useState(0)
  const [taskToast, setTaskToast] = useState(null)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const [channelsCollapsed, setChannelsCollapsed] = useState(false)
  const [docsCollapsed, setDocsCollapsed] = useState(false)

  const dropdownRef = useRef(null)
  const activeViewRef = useRef(activeView)
  const selectedChannelIdRef = useRef(selectedChannelId)
  const activeThreadParentIdRef = useRef(activeThreadParentId)
  const currentUserIdRef = useRef(user?.id)

  if (selectedWorkspaceId !== prevWorkspaceId) {
    setPrevWorkspaceId(selectedWorkspaceId)
    setChannels([])
    setSelectedChannelId(null)
    setDocs([])
    setSelectedDocId(null)
    setMembers([])
    setSelectedMemberProfileId(null)
    setPreviewFile(null)
    setLoadingChannels(Boolean(selectedWorkspaceId))
    setLoadingDocs(Boolean(selectedWorkspaceId))
  }

  useEffect(() => {
    activeViewRef.current = activeView
    selectedChannelIdRef.current = selectedChannelId
    activeThreadParentIdRef.current = activeThreadParentId
    currentUserIdRef.current = user?.id
  }, [activeView, selectedChannelId, activeThreadParentId, user?.id])

  const activeWorkspace = workspaces.find((ws) => ws.id === selectedWorkspaceId) || null
  const onlineUserIds =
    onlineUserState.workspaceId === selectedWorkspaceId ? onlineUserState.ids : []
  const isNotifCurrent = notificationsState.workspaceId === selectedWorkspaceId
  const notifications = isNotifCurrent ? notificationsState.items : []
  const unreadNotificationCount = isNotifCurrent ? notificationsState.unreadCount : 0
  const loadingNotifications = isNotifCurrent
    ? notificationsState.loading
    : Boolean(selectedWorkspaceId)
  const notificationsError = isNotifCurrent ? notificationsState.error : ''
  const currentUserRole =
    activeWorkspace?.current_user_role ||
    activeWorkspace?.role ||
    members.find((m) => m.user_id === user?.id)?.role ||
    'member'

  const workspaceMembers =
    members.length > 0
      ? members
          .map((m) => ({
            id: m.user_id,
            name: m.name,
          }))
          .filter((m) => Boolean(m.id && m.name))
      : (activeWorkspace?.members || [])
          .map((m) => ({
            id: m.user_id,
            name: m.name || m.user_name || (m.user_id === user?.id ? user.name : null),
          }))
          .filter((m) => Boolean(m.id && m.name))
  const visibleChannels = selectedWorkspaceId ? channels : []
  const activeChannel = visibleChannels.find((ch) => ch.id === selectedChannelId) || null
  const visibleDocs = selectedWorkspaceId ? docs : []
  const activeDoc = visibleDocs.find((d) => d._id === selectedDocId) || null
  const isMac =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)
  const shortcutLabel = isMac ? '⌘K' : 'Ctrl+K'

  // Auto-dismiss task creation toast
  useEffect(() => {
    if (!taskToast) return
    const timer = setTimeout(() => {
      setTaskToast(null)
    }, 8000)
    return () => clearTimeout(timer)
  }, [taskToast])

  // Auto-dismiss live notification toast (~5s)
  useEffect(() => {
    if (!notificationToast) return
    const timer = setTimeout(() => {
      setNotificationToast(null)
    }, 5000)
    return () => clearTimeout(timer)
  }, [notificationToast])

  // Auto-dismiss gentle channel notice
  useEffect(() => {
    if (!channelNotice) return
    const timer = setTimeout(() => {
      setChannelNotice('')
    }, 5000)
    return () => clearTimeout(timer)
  }, [channelNotice])

  // Global Ctrl+K / Cmd+K shortcut for Ask Workspace command palette
  useEffect(() => {
    if (!selectedWorkspaceId) return

    const handleGlobalKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setAskModalOpen((prev) => !prev)
      }
    }

    window.addEventListener('keydown', handleGlobalKeyDown)
    return () => window.removeEventListener('keydown', handleGlobalKeyDown)
  }, [selectedWorkspaceId])

  // Close workspace dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const refreshWorkspaces = useCallback(async () => {
    try {
      const res = await axios.get('/api/workspaces')
      const list = res.data || []
      setWorkspaces(list)
      setSelectedWorkspaceId((prevId) => {
        if (list.length === 0) {
          localStorage.removeItem(ACTIVE_WS_STORAGE_KEY)
          return null
        }
        const stillExists = list.some((ws) => ws.id === prevId)
        if (stillExists) return prevId
        const fallback = list[0]
        localStorage.setItem(ACTIVE_WS_STORAGE_KEY, fallback.id)
        return fallback.id
      })
    } catch {
      // Keep current state on transient failure
    }
  }, [])

  const refreshChannels = useCallback(async (wsId) => {
    if (!wsId) return
    try {
      const res = await axios.get(`/api/workspaces/${wsId}/channels`)
      const list = res.data || []
      setChannels(list)
      setSelectedChannelId((prevChannelId) => {
        if (prevChannelId && list.some((ch) => ch.id === prevChannelId)) {
          return prevChannelId
        }
        const general = list.find((ch) => ch.name === 'general') || list[0] || null
        return general ? general.id : null
      })
    } catch {
      // Keep existing channels on transient error
    }
  }, [])

  const refreshMembers = useCallback(
    async (wsId) => {
      if (!wsId) return
      try {
        const res = await axios.get(`/api/workspaces/${wsId}/members`)
        setMembers(Array.isArray(res.data) ? res.data : [])
      } catch (err) {
        if (err.response?.status === 403) {
          setMembers([])
          refreshWorkspaces()
        }
      }
    },
    [refreshWorkspaces],
  )

  const fetchNotifications = useCallback(async (wsId) => {
    if (!wsId) return
    setNotificationsState((prev) => ({
      workspaceId: wsId,
      items: prev.workspaceId === wsId ? prev.items : [],
      unreadCount: prev.workspaceId === wsId ? prev.unreadCount : 0,
      loading: true,
      error: '',
    }))
    try {
      const res = await axios.get(`/api/workspaces/${wsId}/notifications?limit=30`)
      const items = Array.isArray(res.data?.notifications) ? res.data.notifications : []
      const unreadCount = Number(res.data?.unread_count || 0)
      setNotificationsState({
        workspaceId: wsId,
        items,
        unreadCount,
        loading: false,
        error: '',
      })
    } catch (err) {
      setNotificationsState((prev) => ({
        workspaceId: wsId,
        items: prev.workspaceId === wsId ? prev.items : [],
        unreadCount: prev.workspaceId === wsId ? prev.unreadCount : 0,
        loading: false,
        error: err.response?.data?.detail || 'Failed to load notifications.',
      }))
    }
  }, [])

  // Load workspaces for the authenticated user
  useEffect(() => {
    let active = true

    axios
      .get('/api/workspaces')
      .then((res) => {
        if (!active) return
        const list = res.data || []
        setWorkspaces(list)
        if (list.length > 0) {
          const storedId = localStorage.getItem(ACTIVE_WS_STORAGE_KEY)
          const valid = list.find((ws) => ws.id === storedId) || list[0]
          setSelectedWorkspaceId(valid.id)
          localStorage.setItem(ACTIVE_WS_STORAGE_KEY, valid.id)
        } else {
          setSelectedWorkspaceId(null)
          setLoadingChannels(false)
          setLoadingDocs(false)
          localStorage.removeItem(ACTIVE_WS_STORAGE_KEY)
        }
      })
      .catch(() => {
        if (!active) return
        setWorkspaces([])
      })
      .finally(() => {
        if (!active) return
        setLoadingWorkspaces(false)
      })

    return () => {
      active = false
    }
  }, [])

  // Load channels whenever active workspace changes
  useEffect(() => {
    if (!selectedWorkspaceId) return

    let active = true

    axios
      .get(`/api/workspaces/${selectedWorkspaceId}/channels`)
      .then((res) => {
        if (!active) return
        const list = res.data || []
        setChannels(list)
        const general = list.find((ch) => ch.name === 'general') || list[0] || null
        setSelectedChannelId(general ? general.id : null)
      })
      .catch(() => {
        if (!active) return
        setChannels([])
        setSelectedChannelId(null)
      })
      .finally(() => {
        if (!active) return
        setLoadingChannels(false)
      })

    return () => {
      active = false
    }
  }, [selectedWorkspaceId])

  // Load docs whenever active workspace changes
  useEffect(() => {
    if (!selectedWorkspaceId) return

    let active = true

    axios
      .get(`/api/workspaces/${selectedWorkspaceId}/docs`)
      .then((res) => {
        if (!active) return
        const list = res.data || []
        setDocs(list)
        setSelectedDocId(list[0]?._id || null)
      })
      .catch(() => {
        if (!active) return
        setDocs([])
        setSelectedDocId(null)
      })
      .finally(() => {
        if (!active) return
        setLoadingDocs(false)
      })

    return () => {
      active = false
    }
  }, [selectedWorkspaceId])

  // Load members whenever active workspace changes
  useEffect(() => {
    if (!selectedWorkspaceId) return

    let active = true

    axios
      .get(`/api/workspaces/${selectedWorkspaceId}/members`)
      .then((res) => {
        if (!active) return
        setMembers(Array.isArray(res.data) ? res.data : [])
      })
      .catch(() => {
        if (!active) return
        setMembers([])
      })

    return () => {
      active = false
    }
  }, [selectedWorkspaceId])

  // Load notifications whenever active workspace changes or retries
  useEffect(() => {
    if (!selectedWorkspaceId) return
    let active = true

    axios
      .get(`/api/workspaces/${selectedWorkspaceId}/notifications?limit=30`)
      .then((res) => {
        if (!active) return
        const items = Array.isArray(res.data?.notifications) ? res.data.notifications : []
        const unreadCount = Number(res.data?.unread_count || 0)
        setNotificationsState({
          workspaceId: selectedWorkspaceId,
          items,
          unreadCount,
          loading: false,
          error: '',
        })
      })
      .catch((err) => {
        if (!active) return
        setNotificationsState((prev) => ({
          workspaceId: selectedWorkspaceId,
          items: prev.workspaceId === selectedWorkspaceId ? prev.items : [],
          unreadCount: prev.workspaceId === selectedWorkspaceId ? prev.unreadCount : 0,
          loading: false,
          error: err.response?.data?.detail || 'Failed to load notifications.',
        }))
      })

    return () => {
      active = false
    }
  }, [selectedWorkspaceId, notificationsRefreshKey])

  // Subscribe to workspace-level real-time membership, presence & notification updates
  useEffect(() => {
    if (!selectedWorkspaceId) return

    const socket = connectSocket()
    let hasConnectedOnce = socket.connected

    const joinWorkspaceRoom = () => {
      socket.emit('join_workspace', { workspace_id: selectedWorkspaceId })
      socket.emit('presence:get', { workspace_id: selectedWorkspaceId })
      if (hasConnectedOnce) {
        fetchNotifications(selectedWorkspaceId)
      }
      hasConnectedOnce = true
    }

    if (socket.connected) {
      socket.emit('join_workspace', { workspace_id: selectedWorkspaceId })
      socket.emit('presence:get', { workspace_id: selectedWorkspaceId })
    }

    const handleMemberUpdated = (payload) => {
      if (payload?.workspace_id && payload.workspace_id !== selectedWorkspaceId) return
      refreshMembers(selectedWorkspaceId)
      refreshWorkspaces()
      refreshChannels(selectedWorkspaceId)
    }

    const handleChannelUpdated = (payload) => {
      if (payload?.workspace_id && payload.workspace_id !== selectedWorkspaceId) return
      refreshChannels(selectedWorkspaceId)
    }

    const handlePresenceUpdate = (payload) => {
      if (!payload || String(payload.workspace_id) !== String(selectedWorkspaceId)) return
      const normalized = Array.isArray(payload.online_user_ids)
        ? payload.online_user_ids.map((id) => String(id))
        : []
      setOnlineUserState({ workspaceId: selectedWorkspaceId, ids: normalized })
    }

    const handleNotificationNew = (payload) => {
      if (!payload || String(payload.workspace_id) !== String(selectedWorkspaceId)) return
      const incoming = payload.notification
      if (!incoming) return
      const incomingId = String(incoming.id || incoming._id || '')

      setNotificationsState((prev) => {
        const prevItems = prev.workspaceId === selectedWorkspaceId ? prev.items : []
        const alreadyPresent = prevItems.some((item) => String(item.id) === incomingId)
        const nextItems = alreadyPresent ? prevItems : [incoming, ...prevItems].slice(0, 50)
        const nextUnread =
          typeof payload.unread_count === 'number'
            ? payload.unread_count
            : (prev.workspaceId === selectedWorkspaceId ? prev.unreadCount : 0) +
              (alreadyPresent ? 0 : 1)
        return {
          workspaceId: selectedWorkspaceId,
          items: nextItems,
          unreadCount: nextUnread,
          loading: false,
          error: '',
        }
      })

      const link = incoming.link_target || {}
      const isTabFocused =
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        document.hasFocus()
      const viewingSameChannel =
        link.view === 'chat' &&
        activeViewRef.current === 'chat' &&
        String(selectedChannelIdRef.current || '') === String(link.channel_id || '')
      const viewingSameThread = link.parent_message_id
        ? String(activeThreadParentIdRef.current || '') === String(link.parent_message_id)
        : true

      if (!(isTabFocused && viewingSameChannel && viewingSameThread)) {
        setNotificationToast(incoming)
      }
    }

    const handleNotificationRead = (payload) => {
      if (!payload || String(payload.workspace_id) !== String(selectedWorkspaceId)) return
      const targetId = String(payload.id || '')
      setNotificationsState((prev) => {
        if (prev.workspaceId !== selectedWorkspaceId) return prev
        const nextItems = prev.items.map((item) =>
          String(item.id) === targetId ? { ...item, read: true } : item,
        )
        return {
          ...prev,
          items: nextItems,
          unreadCount:
            typeof payload.unread_count === 'number'
              ? payload.unread_count
              : nextItems.filter((item) => !item.read).length,
        }
      })
    }

    const handleNotificationReadAll = (payload) => {
      if (!payload || String(payload.workspace_id) !== String(selectedWorkspaceId)) return
      setNotificationsState((prev) => {
        if (prev.workspaceId !== selectedWorkspaceId) return prev
        return {
          ...prev,
          items: prev.items.map((item) => ({ ...item, read: true })),
          unreadCount: 0,
        }
      })
    }

    const handleUserProfileUpdated = (payload) => {
      if (!payload?.user_id) return
      const targetId = String(payload.user_id)
      clearProfileMediaCache(targetId)

      if (currentUserIdRef.current && targetId === String(currentUserIdRef.current)) {
        updateUser({
          name: payload.name,
          headline: payload.headline,
          status_text: payload.status_text,
          status_emoji: payload.status_emoji,
          has_avatar: payload.has_avatar,
          avatar_updated_at: payload.avatar_updated_at,
          has_banner: payload.has_banner,
          banner_updated_at: payload.banner_updated_at,
          banner_theme: payload.banner_theme,
          avatar_color: payload.avatar_color,
        })
      }

      setMembers((prev) =>
        prev.map((m) =>
          String(m.user_id) === targetId
            ? {
                ...m,
                name: payload.name || m.name,
                headline: payload.headline,
                status_text: payload.status_text,
                status_emoji: payload.status_emoji,
                has_avatar: payload.has_avatar,
                avatar_updated_at: payload.avatar_updated_at,
                has_banner: payload.has_banner,
                banner_updated_at: payload.banner_updated_at,
                banner_theme: payload.banner_theme,
                avatar_color: payload.avatar_color,
              }
            : m,
        ),
      )
    }

    socket.on('connect', joinWorkspaceRoom)
    socket.on('workspace:member_updated', handleMemberUpdated)
    socket.on('workspace:channel_updated', handleChannelUpdated)
    socket.on('presence:update', handlePresenceUpdate)
    socket.on('notification:new', handleNotificationNew)
    socket.on('notification:read', handleNotificationRead)
    socket.on('notification:read_all', handleNotificationReadAll)
    socket.on('user:profile_updated', handleUserProfileUpdated)

    return () => {
      socket.off('connect', joinWorkspaceRoom)
      socket.off('workspace:member_updated', handleMemberUpdated)
      socket.off('workspace:channel_updated', handleChannelUpdated)
      socket.off('presence:update', handlePresenceUpdate)
      socket.off('notification:new', handleNotificationNew)
      socket.off('notification:read', handleNotificationRead)
      socket.off('notification:read_all', handleNotificationReadAll)
      socket.off('user:profile_updated', handleUserProfileUpdated)
      socket.emit('leave_workspace', { workspace_id: selectedWorkspaceId })
    }
  }, [
    selectedWorkspaceId,
    refreshMembers,
    refreshWorkspaces,
    refreshChannels,
    fetchNotifications,
    updateUser,
  ])

  const handleSelectWorkspace = (workspace) => {
    if (workspace.id !== selectedWorkspaceId) {
      setLoadingChannels(true)
      setLoadingDocs(true)
      setMembers([])
      setPreviewFile(null)
      setOpenNewTaskModal(false)
      setActiveView('home')
      setSelectedWorkspaceId(workspace.id)
      localStorage.setItem(ACTIVE_WS_STORAGE_KEY, workspace.id)
    }
    setDropdownOpen(false)
  }

  const handleWorkspaceCreated = (workspace) => {
    setWorkspaces((prev) => [...prev, workspace])
    setLoadingChannels(true)
    setLoadingDocs(true)
    setMembers([])
    setPreviewFile(null)
    setOpenNewTaskModal(false)
    setActiveView('home')
    setSelectedWorkspaceId(workspace.id)
    localStorage.setItem(ACTIVE_WS_STORAGE_KEY, workspace.id)
    setDropdownOpen(false)
  }

  const handleMembersChanged = (updatedMembers) => {
    if (Array.isArray(updatedMembers)) {
      setMembers(updatedMembers)
    } else if (selectedWorkspaceId) {
      refreshMembers(selectedWorkspaceId)
    }
    refreshWorkspaces()
    if (selectedWorkspaceId) {
      refreshChannels(selectedWorkspaceId)
    }
  }

  const handleLeftWorkspace = (leftWorkspaceId) => {
    setMembersModalOpen(false)
    setMembers([])
    setPreviewFile(null)
    setOpenNewTaskModal(false)
    setActiveView('home')
    const remaining = workspaces.filter((ws) => ws.id !== leftWorkspaceId)
    setWorkspaces(remaining)
    const nextWs = remaining[0] || null
    if (nextWs) {
      setLoadingChannels(true)
      setLoadingDocs(true)
      setSelectedWorkspaceId(nextWs.id)
      localStorage.setItem(ACTIVE_WS_STORAGE_KEY, nextWs.id)
    } else {
      setSelectedWorkspaceId(null)
      localStorage.removeItem(ACTIVE_WS_STORAGE_KEY)
    }
  }

  const handleChannelMembersUpdated = (channelId, updatedMemberIds) => {
    setChannels((prev) =>
      prev.map((ch) => (ch.id === channelId ? { ...ch, members: updatedMemberIds } : ch)),
    )
    if (selectedWorkspaceId) {
      refreshChannels(selectedWorkspaceId)
    }
  }

  const handleMarkNotificationRead = async (notif) => {
    if (!selectedWorkspaceId || !notif?.id || notif.read) return
    const targetId = String(notif.id)

    setNotificationsState((prev) => {
      if (prev.workspaceId !== selectedWorkspaceId) return prev
      const nextItems = prev.items.map((item) =>
        String(item.id) === targetId ? { ...item, read: true } : item,
      )
      return {
        ...prev,
        items: nextItems,
        unreadCount: Math.max(0, prev.unreadCount - 1),
      }
    })

    try {
      const res = await axios.patch(
        `/api/workspaces/${selectedWorkspaceId}/notifications/${targetId}/read`,
      )
      if (typeof res.data?.unread_count === 'number') {
        setNotificationsState((prev) =>
          prev.workspaceId === selectedWorkspaceId
            ? { ...prev, unreadCount: res.data.unread_count }
            : prev,
        )
      }
    } catch {
      fetchNotifications(selectedWorkspaceId)
    }
  }

  const handleMarkAllNotificationsRead = async () => {
    if (!selectedWorkspaceId || unreadNotificationCount === 0 || markingAllRead) return
    setMarkingAllRead(true)
    try {
      await axios.post(`/api/workspaces/${selectedWorkspaceId}/notifications/read-all`)
      setNotificationsState((prev) =>
        prev.workspaceId === selectedWorkspaceId
          ? {
              ...prev,
              items: prev.items.map((item) => ({ ...item, read: true })),
              unreadCount: 0,
            }
          : prev,
      )
    } catch (err) {
      setNotificationsState((prev) => ({
        ...prev,
        error: err.response?.data?.detail || 'Failed to mark notifications as read.',
      }))
    } finally {
      setMarkingAllRead(false)
    }
  }

  const handleSelectNotification = (notif) => {
    if (!notif) return
    setNotificationToast(null)
    if (!notif.read) {
      handleMarkNotificationRead(notif)
    }

    const link = notif.link_target || {}
    if (link.view === 'chat') {
      const targetChannelId = link.channel_id ? String(link.channel_id) : ''
      const channelExists = channels.some((ch) => String(ch.id) === targetChannelId)
      setActiveView('chat')
      setMobileSidebarOpen(false)

      if (!targetChannelId || !channelExists) {
        setChannelNotice('That channel is no longer accessible.')
        return
      }

      setSelectedChannelId(targetChannelId)
      setPendingChatTarget({
        channelId: targetChannelId,
        messageId: link.message_id ? String(link.message_id) : null,
        parentMessageId: link.parent_message_id ? String(link.parent_message_id) : null,
        key: Date.now(),
      })
    } else if (link.view === 'tasks') {
      setActiveView('tasks')
      setMobileSidebarOpen(false)
      if (link.task_id) {
        setHighlightedTaskId(String(link.task_id))
      }
    } else if (link.view === 'members') {
      setMembersModalInitialTab('members')
      setMembersModalOpen(true)
      setMobileSidebarOpen(false)
    }
  }

  const handleChannelCreated = (channel) => {
    setChannels((prev) => [...prev, channel])
    setSelectedChannelId(channel.id)
    setActiveView('chat')
    setMobileSidebarOpen(false)
  }

  const handleSelectChannel = (channel) => {
    setSelectedChannelId(channel.id)
    setActiveView('chat')
    setMobileSidebarOpen(false)
  }

  const handleCreateDoc = async () => {
    if (!activeWorkspace || creatingDoc) return
    setCreatingDoc(true)
    try {
      const res = await axios.post(`/api/workspaces/${activeWorkspace.id}/docs`, {})
      const created = res.data
      setDocs((prev) => [created, ...prev])
      setSelectedDocId(created._id)
      setActiveView('docs')
      setMobileSidebarOpen(false)
    } catch {
      // Ignore transient error; user can retry
    } finally {
      setCreatingDoc(false)
    }
  }

  const handleSelectDoc = (doc) => {
    setSelectedDocId(doc._id)
    setActiveView('docs')
    setMobileSidebarOpen(false)
  }

  const handleDocUpdated = (updatedDoc) => {
    setDocs((prev) => {
      const remaining = prev.filter((d) => d._id !== updatedDoc._id)
      return [updatedDoc, ...remaining]
    })
  }

  const handleDeleteDoc = async (e, docId) => {
    e.stopPropagation()
    const previousDocs = docs
    const remaining = docs.filter((d) => d._id !== docId)
    setDocs(remaining)
    if (selectedDocId === docId) {
      setSelectedDocId(remaining[0]?._id || null)
    }

    try {
      await axios.delete(`/api/docs/${docId}`)
    } catch {
      setDocs(previousDocs)
      if (selectedDocId === docId) {
        setSelectedDocId(docId)
      }
    }
  }

  const handleNavigateMemorySource = (source) => {
    if (!source) return
    if (source.source_type === 'message') {
      const channelId = source.metadata?.channel_id
      if (channelId && channels.some((ch) => ch.id === channelId)) {
        setSelectedChannelId(channelId)
      }
      setActiveView('chat')
    } else if (source.source_type === 'doc') {
      if (source.source_id) {
        setSelectedDocId(source.source_id)
      }
      setActiveView('docs')
    } else if (source.source_type === 'task') {
      setActiveView('tasks')
    } else if (source.source_type === 'file') {
      const fileId = source.metadata?.file_id || source.source_id
      if (fileId) {
        setPreviewFile({
          id: String(fileId),
          filename: source.metadata?.filename || source.title || 'File',
          channel_id: source.metadata?.channel_id || null,
        })
      } else {
        setActiveView('files')
      }
    }
    setAskModalOpen(false)
    setMobileSidebarOpen(false)
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between overflow-hidden bg-[#FDFCF9] dark:bg-[#0c0c10]">
      {/* Top: Workspace Switcher */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="relative border-b border-[#E8E3D9] p-2.5 dark:border-white/[0.08]" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setDropdownOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#E8E3D9] bg-white px-2.5 py-2 text-left shadow-2xs transition hover:border-[#D5CEC0] dark:border-white/[0.08] dark:bg-zinc-950/80 dark:shadow-none dark:hover:border-white/[0.15] dark:hover:bg-zinc-900"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#EDE8DF] text-[#171719] dark:bg-indigo-600/20 dark:text-indigo-400">
                <Layers className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-[#171719] dark:text-zinc-100">
                  {loadingWorkspaces
                    ? 'Loading...'
                    : activeWorkspace
                      ? activeWorkspace.name
                      : 'No Workspace'}
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-[#6B665C] dark:text-zinc-500">
                  <span>TeamX OS</span>
                  {activeWorkspace && (
                    <>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400/90">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                        {onlineUserIds.length} online
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-[#6B665C] transition dark:text-zinc-400 ${
                dropdownOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {dropdownOpen && (
            <div className="absolute right-3 left-3 z-30 mt-2 rounded-xl border border-[#E8E3D9] bg-white p-1.5 shadow-xl dark:border-zinc-800 dark:bg-zinc-900">
              <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-500">
                Workspaces
              </div>
              <div className="max-h-52 space-y-0.5 overflow-y-auto">
                {workspaces.length === 0 ? (
                  <div className="px-2.5 py-2 text-xs text-[#6B665C] dark:text-zinc-500">No workspaces yet</div>
                ) : (
                  workspaces.map((ws) => (
                    <button
                      key={ws.id}
                      type="button"
                      onClick={() => handleSelectWorkspace(ws)}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs transition ${
                        ws.id === selectedWorkspaceId
                          ? 'bg-[#EDE8DF] font-medium text-[#171719] dark:bg-zinc-800 dark:text-zinc-100'
                          : 'text-[#4A463F] hover:bg-[#F7F5F0] dark:text-zinc-300 dark:hover:bg-zinc-800/60'
                      }`}
                    >
                      <span className="truncate">{ws.name}</span>
                      {ws.id === selectedWorkspaceId && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                      )}
                    </button>
                  ))
                )}
              </div>

              <div className="mt-1.5 border-t border-[#E8E3D9] pt-1.5 dark:border-white/[0.08]">
                <button
                  type="button"
                  onClick={() => {
                    setDropdownOpen(false)
                    setMobileSidebarOpen(false)
                    setWorkspaceModalOpen(true)
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-indigo-600 transition hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/10"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Workspace
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Ask AI Trigger + Notifications + Members + View Switcher */}
        {activeWorkspace && (
          <div className="space-y-1.5 border-b border-[#E8E3D9] px-2.5 py-2.5 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={() => {
                setAskModalOpen(true)
                setMobileSidebarOpen(false)
              }}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#171719] bg-[#171719] px-3 py-2 text-xs text-[#F7F5F0] shadow-xs transition hover:bg-[#232327] dark:border-white/[0.1] dark:bg-zinc-900 dark:text-zinc-100 dark:hover:border-indigo-500/40 dark:hover:bg-zinc-800"
            >
              <span className="flex min-w-0 items-center gap-2 font-medium">
                <Sparkles className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                <span className="truncate">Ask AI</span>
              </span>
              <kbd className="shrink-0 rounded border border-white/15 bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-[#EAE4D8] dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-400">
                {shortcutLabel}
              </kbd>
            </button>

            <NotificationsDropdown
              workspaceId={activeWorkspace.id}
              notifications={notifications}
              unreadCount={unreadNotificationCount}
              loading={loadingNotifications}
              error={notificationsError}
              markingAllRead={markingAllRead}
              onRetry={() => setNotificationsRefreshKey((k) => k + 1)}
              onMarkAllRead={handleMarkAllNotificationsRead}
              onSelectNotification={handleSelectNotification}
            />

            <button
              type="button"
              onClick={() => {
                setMembersModalInitialTab('members')
                setMembersModalOpen(true)
                setMobileSidebarOpen(false)
              }}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-[#E8E3D9] bg-white px-2.5 py-1.5 text-xs text-[#27272A] transition hover:border-[#D5CEC0] hover:bg-[#FAF8F5] dark:border-white/[0.08] dark:bg-zinc-950/80 dark:text-zinc-300 dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
            >
              <span className="flex min-w-0 items-center gap-2 font-medium">
                <Users className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                <span className="truncate">Members / Invite</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-500/25 dark:text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                  {onlineUserIds.length}
                </span>
                <span className="rounded border border-[#E8E3D9] bg-[#F7F5F0] px-1.5 py-0.5 text-[10px] font-medium capitalize text-[#57524A] dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-400">
                  {currentUserRole}
                </span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveView('home')
                setMobileSidebarOpen(false)
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                activeView === 'home'
                  ? 'border-[#DFD8CA] bg-[#EDE8DF] text-[#171719] shadow-2xs dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-200'
                  : 'border-[#E8E3D9] bg-white text-[#4A463F] hover:border-[#D5CEC0] hover:bg-[#FAF8F5] hover:text-[#171719] dark:border-white/[0.08] dark:bg-zinc-950/80 dark:text-zinc-300 dark:hover:border-white/[0.15] dark:hover:bg-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2">
                <Home className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                <span className="truncate">Home</span>
              </span>
              {unreadNotificationCount > 0 && (
                <span
                  aria-label={`${unreadNotificationCount} unread notifications`}
                  className="h-2 w-2 shrink-0 rounded-full bg-indigo-500 dark:bg-indigo-400"
                />
              )}
            </button>

            <div className="grid grid-cols-4 gap-1 rounded-xl border border-[#E8E3D9] bg-[#F4F0E8] p-1 dark:border-white/[0.08] dark:bg-zinc-950/80">
              <button
                type="button"
                onClick={() => {
                  setActiveView('chat')
                  setMobileSidebarOpen(false)
                }}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium transition ${
                  activeView === 'chat'
                    ? 'bg-white text-[#171719] shadow-2xs ring-1 ring-inset ring-[#E8E3D9] dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/30'
                    : 'text-[#6B665C] hover:bg-white/60 hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Chat
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveView('tasks')
                  setMobileSidebarOpen(false)
                }}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium transition ${
                  activeView === 'tasks'
                    ? 'bg-white text-[#171719] shadow-2xs ring-1 ring-inset ring-[#E8E3D9] dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/30'
                    : 'text-[#6B665C] hover:bg-white/60 hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <Kanban className="h-3.5 w-3.5" />
                Tasks
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveView('docs')
                  setMobileSidebarOpen(false)
                }}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium transition ${
                  activeView === 'docs'
                    ? 'bg-white text-[#171719] shadow-2xs ring-1 ring-inset ring-[#E8E3D9] dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/30'
                    : 'text-[#6B665C] hover:bg-white/60 hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                Docs
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveView('files')
                  setMobileSidebarOpen(false)
                }}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-medium transition ${
                  activeView === 'files'
                    ? 'bg-white text-[#171719] shadow-2xs ring-1 ring-inset ring-[#E8E3D9] dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/30'
                    : 'text-[#6B665C] hover:bg-white/60 hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Files
              </button>
            </div>
          </div>
        )}

        {/* Middle: Channels List or Docs List */}
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {!activeWorkspace ? (
            <>
              <div className="mb-2 flex items-center justify-between px-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-500">
                  Channels
                </span>
              </div>
              <div className="rounded-lg border border-dashed border-[#DFD8CA] p-3 text-center dark:border-zinc-800">
                <p className="text-xs text-[#6B665C] dark:text-zinc-400">Create a workspace to start adding channels.</p>
                <button
                  type="button"
                  onClick={() => setWorkspaceModalOpen(true)}
                  className="mt-2.5 inline-flex items-center gap-1 rounded-md bg-[#171719] px-2.5 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#232327] dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Workspace
                </button>
              </div>
            </>
          ) : activeView === 'docs' ? (
            <>
              <div className="mb-1.5 flex items-center justify-between px-1">
                <button
                  type="button"
                  onClick={() => setDocsCollapsed((prev) => !prev)}
                  aria-expanded={!docsCollapsed}
                  className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] transition hover:text-[#171719] dark:text-zinc-500 dark:hover:text-zinc-300"
                >
                  <ChevronRight
                    className={`h-3 w-3 transition-transform ${docsCollapsed ? '' : 'rotate-90'}`}
                  />
                  Docs
                </button>
                <button
                  type="button"
                  onClick={handleCreateDoc}
                  disabled={creatingDoc}
                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[#57524A] transition hover:bg-[#EDE8DF] hover:text-[#171719] disabled:opacity-50 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                >
                  {creatingDoc ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Plus className="h-3 w-3" />
                  )}
                  New Doc
                </button>
              </div>

              {!docsCollapsed &&
                (loadingDocs ? (
                  <div className="flex items-center gap-2 px-2 py-2 text-xs text-[#6B665C] dark:text-zinc-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading docs...
                  </div>
                ) : visibleDocs.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#DFD8CA] p-3 text-center dark:border-white/[0.08]">
                    <p className="text-xs text-[#6B665C] dark:text-zinc-400">No documents yet.</p>
                    <button
                      type="button"
                      onClick={handleCreateDoc}
                      disabled={creatingDoc}
                      className="mt-2.5 inline-flex items-center gap-1 rounded-md bg-[#171719] px-2.5 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#232327] disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      New Doc
                    </button>
                  </div>
                ) : (
                  <nav aria-label="Documents" className="space-y-0.5">
                    {visibleDocs.map((doc) => {
                      const isActive = doc._id === selectedDocId
                      return (
                        <div
                          key={doc._id}
                          className={`group flex items-center justify-between gap-1 rounded-lg px-2 py-1.5 text-[13px] transition ${
                            isActive
                              ? 'bg-[#EDE8DF] font-medium text-[#171719] ring-1 ring-inset ring-[#DFD8CA] dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-500/30'
                              : 'text-[#57524A] hover:bg-[#F3EFE7] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-white/[0.04] dark:hover:text-zinc-200'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectDoc(doc)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <FileText className="h-3.5 w-3.5 shrink-0 opacity-80" />
                            <span className="truncate">{doc.title || 'Untitled Doc'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleDeleteDoc(e, doc._id)}
                            title="Delete document"
                            aria-label={`Delete ${doc.title || 'Untitled Doc'}`}
                            className="shrink-0 rounded p-1 text-[#8C857A] opacity-0 transition group-hover:opacity-100 hover:bg-red-500/10 hover:text-red-500 focus-visible:opacity-100 dark:text-zinc-500 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )
                    })}
                  </nav>
                ))}
            </>
          ) : (
            <>
              <div className="mb-1.5 flex items-center justify-between px-1">
                <button
                  type="button"
                  onClick={() => setChannelsCollapsed((prev) => !prev)}
                  aria-expanded={!channelsCollapsed}
                  className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] transition hover:text-[#171719] dark:text-zinc-500 dark:hover:text-zinc-300"
                >
                  <ChevronRight
                    className={`h-3 w-3 transition-transform ${channelsCollapsed ? '' : 'rotate-90'}`}
                  />
                  Channels
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setChannelModalOpen(true)
                    setMobileSidebarOpen(false)
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[#E8E3D9] bg-white px-2 py-0.5 text-[11px] font-medium text-[#4A463F] transition hover:border-[#D5CEC0] hover:text-[#171719] dark:border-transparent dark:bg-transparent dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                >
                  <Plus className="h-3 w-3" />
                  Add Channel
                </button>
              </div>

              {!channelsCollapsed &&
                (loadingChannels ? (
                  <div className="flex items-center gap-2 px-2 py-2 text-xs text-[#6B665C] dark:text-zinc-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Loading channels...
                  </div>
                ) : (
                  <nav aria-label="Channels" className="space-y-0.5">
                    {visibleChannels.map((ch) => {
                      const isActive = activeView === 'chat' && ch.id === selectedChannelId
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => handleSelectChannel(ch)}
                          className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition ${
                            isActive
                              ? 'bg-[#EDE8DF] font-medium text-[#171719] ring-1 ring-inset ring-[#DFD8CA] dark:bg-indigo-500/15 dark:text-indigo-200 dark:ring-indigo-500/30'
                              : 'text-[#57524A] hover:bg-[#F3EFE7] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-white/[0.04] dark:hover:text-zinc-200'
                          }`}
                        >
                          {ch.type === 'private' ? (
                            <Lock className="h-3.5 w-3.5 shrink-0 opacity-80" />
                          ) : (
                            <Hash className="h-3.5 w-3.5 shrink-0 opacity-80" />
                          )}
                          <span className="truncate">{ch.name}</span>
                        </button>
                      )
                    })}
                  </nav>
                ))}
            </>
          )}
        </div>
      </div>

      {/* Bottom: User Profile + Theme Toggle + Logout */}
      <div className="border-t border-[#E8E3D9] p-2.5 dark:border-white/[0.08]">
        <div
          className={`flex items-center justify-between gap-1.5 rounded-xl border px-2 py-1.5 transition ${
            activeView === 'profile'
              ? 'border-[#DFD8CA] bg-[#EDE8DF] dark:border-indigo-500/40 dark:bg-indigo-500/10'
              : 'border-[#E8E3D9] bg-white dark:border-white/[0.06] dark:bg-zinc-950/70'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setActiveView('profile')
              setMobileSidebarOpen(false)
            }}
            title="Open your profile"
            aria-label="Open your profile"
            className="flex min-w-0 flex-1 items-center gap-2 rounded-md text-left transition hover:opacity-90"
          >
            <UserAvatar user={user} size="sm" showStatusDot isOnline />
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-[#171719] dark:text-zinc-100">
                {user?.name || 'User'}
              </div>
              <div className="truncate text-[11px] text-[#6B665C] dark:text-zinc-500">
                {user?.status_emoji || user?.status_text
                  ? `${user?.status_emoji ? `${user.status_emoji} ` : ''}${user?.status_text || ''}`
                  : user?.headline || user?.email}
              </div>
            </div>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            title={isDark ? 'Switch to Warm Cream light mode' : 'Switch to dark mode'}
            aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="shrink-0 rounded-lg p-1.5 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={logout}
            title="Log out"
            aria-label="Log out"
            className="shrink-0 rounded-lg p-1.5 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  )

  return (
    <div className="flex h-screen overflow-hidden bg-[#F7F5F0] text-[#171719] dark:bg-zinc-950 dark:text-zinc-100">
      {/* Desktop Left Sidebar */}
      <aside
        aria-label="Sidebar"
        className="hidden w-64 shrink-0 border-r border-[#E8E3D9] dark:border-white/[0.08] md:block"
      >
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs dark:bg-black/75"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <aside className="relative z-50 flex w-64 max-w-[82vw] flex-col border-r border-[#E8E3D9] bg-[#FDFCF9] shadow-2xl dark:border-white/[0.08] dark:bg-[#0c0c10]">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(false)}
              aria-label="Close sidebar"
              className="absolute top-3 right-3 z-50 rounded-md p-1 text-[#6B665C] hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Right Main Content Area */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[#F7F5F0] dark:bg-zinc-950">
        {channelNotice && (
          <div
            role="status"
            className="flex items-center justify-between gap-2 border-b border-amber-500/20 bg-amber-500/10 px-4 py-2 text-xs text-amber-200 md:px-6"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0 text-amber-300" />
              {channelNotice}
            </span>
            <button
              type="button"
              onClick={() => setChannelNotice('')}
              aria-label="Dismiss notice"
              className="rounded p-0.5 hover:bg-amber-500/20"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {activeView === 'profile' ? (
          <Suspense fallback={<ViewLoadingFallback />}>
            <ProfileView
              workspace={activeWorkspace}
              user={user}
              onOpenSidebar={() => setMobileSidebarOpen(true)}
              onBackToHome={() => setActiveView('home')}
              onProfileUpdated={(updatedProfile) => {
                updateUser(updatedProfile)
                if (selectedWorkspaceId) {
                  refreshMembers(selectedWorkspaceId)
                }
              }}
            />
          </Suspense>
        ) : activeWorkspace && activeView === 'home' ? (
          <HomeView
            key={activeWorkspace.id}
            workspace={activeWorkspace}
            user={user}
            members={members}
            channels={visibleChannels}
            onlineUserIds={onlineUserIds}
            presenceSynced={onlineUserState.workspaceId === selectedWorkspaceId}
            notifications={notifications}
            unreadNotificationCount={unreadNotificationCount}
            notificationsSynced={isNotifCurrent}
            currentUserRole={currentUserRole}
            shortcutLabel={shortcutLabel}
            onOpenSidebar={() => setMobileSidebarOpen(true)}
            onOpenAskAI={() => setAskModalOpen(true)}
            onNewTask={() => {
              setOpenNewTaskModal(true)
              setActiveView('tasks')
            }}
            onNewDoc={handleCreateDoc}
            onGoToTasks={(taskId) => {
              if (taskId) setHighlightedTaskId(String(taskId))
              setActiveView('tasks')
            }}
            onGoToFiles={() => setActiveView('files')}
            onOpenDoc={(docId) => {
              if (docId) setSelectedDocId(String(docId))
              setActiveView('docs')
            }}
            onOpenMembers={(tab) => {
              setMembersModalInitialTab(tab || 'members')
              setMembersModalOpen(true)
            }}
            onSelectMember={(uid) => setSelectedMemberProfileId(String(uid))}
            onSelectNotification={handleSelectNotification}
            onPreviewFile={(file) => setPreviewFile(file)}
          />
        ) : activeWorkspace && activeView === 'tasks' ? (
          <Suspense fallback={<ViewLoadingFallback />}>
            <TaskBoard
              key={activeWorkspace.id}
              workspace={activeWorkspace}
              members={workspaceMembers}
              highlightedTaskId={highlightedTaskId}
              onHighlightConsumed={() => setHighlightedTaskId(null)}
              openCreateModal={openNewTaskModal}
              onCreateModalConsumed={() => setOpenNewTaskModal(false)}
              refreshKey={tasksRefreshKey}
              onExtractFromNotes={() =>
                setExtractTarget({
                  source_type: 'text',
                  source_label: 'Meeting Notes',
                })
              }
              onOpenSidebar={() => setMobileSidebarOpen(true)}
            />
          </Suspense>
        ) : activeWorkspace && activeView === 'files' ? (
          <Suspense fallback={<ViewLoadingFallback />}>
            <FilesView
              key={activeWorkspace.id}
              workspace={activeWorkspace}
              channels={visibleChannels}
              currentUser={user}
              currentUserRole={currentUserRole}
              highlightedFileId={highlightedFileId}
              onHighlightConsumed={() => setHighlightedFileId(null)}
              onPreviewFile={(file) => setPreviewFile(file)}
              onOpenSidebar={() => setMobileSidebarOpen(true)}
            />
          </Suspense>
        ) : activeWorkspace && activeView === 'docs' && (activeDoc || selectedDocId) ? (
          <Suspense fallback={<ViewLoadingFallback />}>
            <DocEditor
              key={activeDoc?._id || selectedDocId}
              docId={activeDoc?._id || selectedDocId}
              workspaceId={activeWorkspace.id}
              workspaceName={activeWorkspace.name}
              onDocUpdated={handleDocUpdated}
              onExtractTasks={(target) => setExtractTarget(target)}
              onOpenSidebar={() => setMobileSidebarOpen(true)}
            />
          </Suspense>
        ) : activeWorkspace && activeView !== 'docs' && activeChannel ? (
          <Suspense fallback={<ViewLoadingFallback />}>
            <ChatArea
              channel={activeChannel}
              workspaceId={activeWorkspace.id}
              workspaceName={activeWorkspace.name}
              workspaceMembers={members}
              onlineUserIds={onlineUserIds}
              currentUserRole={currentUserRole}
              deepLinkTarget={pendingChatTarget}
              onClearDeepLinkTarget={() => setPendingChatTarget(null)}
              onActiveThreadChange={setActiveThreadParentId}
              onChannelMembersUpdated={handleChannelMembersUpdated}
              onPreviewFile={(file) => setPreviewFile(file)}
              onSelectMember={(uid) => {
                const targetId = String(uid || '').trim()
                if (!targetId) return
                if (user?.id && targetId === String(user.id)) {
                  setActiveView('profile')
                  setMobileSidebarOpen(false)
                } else {
                  setSelectedMemberProfileId(targetId)
                }
              }}
              onExtractTasks={(target) => setExtractTarget(target)}
              onOpenSidebar={() => setMobileSidebarOpen(true)}
            />
          </Suspense>
        ) : (
          <>
            <header className="flex h-14 shrink-0 items-center justify-between border-b border-[#E8E3D9] bg-[#FDFCF9]/80 px-4 backdrop-blur-xs dark:border-zinc-800/80 dark:bg-zinc-950 md:px-6">
              <div className="flex min-w-0 items-center gap-3">
                <button
                  type="button"
                  onClick={() => setMobileSidebarOpen(true)}
                  aria-label="Open sidebar"
                  className="rounded-lg p-1.5 text-[#6B665C] hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100 md:hidden"
                >
                  <Menu className="h-5 w-5" />
                </button>

                <h1 className="text-sm font-semibold text-[#171719] dark:text-zinc-100">
                  {activeWorkspace
                    ? activeView === 'docs'
                      ? 'Docs'
                      : activeWorkspace.name
                    : 'TeamX Workspace'}
                </h1>
              </div>

              {activeWorkspace && (
                <span className="hidden text-xs text-[#6B665C] dark:text-zinc-500 sm:inline">
                  {activeWorkspace.name}
                </span>
              )}
            </header>

            <div className="flex flex-1 items-center justify-center p-6">
              {!activeWorkspace ? (
                <div className="w-full max-w-md rounded-2xl border border-[#E8E3D9] bg-white p-6 text-center shadow-2xs dark:border-zinc-800/80 dark:bg-zinc-900/40 dark:shadow-none">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#EDE8DF] text-[#171719] dark:bg-indigo-600/15 dark:text-indigo-400">
                    <Layers className="h-5 w-5" />
                  </div>
                  <h2 className="mt-4 text-base font-semibold text-[#171719] dark:text-zinc-100">
                    Create your first workspace
                  </h2>
                  <p className="mt-1.5 text-sm text-[#6B665C] dark:text-zinc-400">
                    Workspaces hold your team channels and collaborators. You&apos;ll start with a{' '}
                    <code className="rounded bg-[#EDE8DF] px-1.5 py-0.5 text-xs text-[#171719] dark:bg-zinc-800 dark:text-zinc-200">
                      #general
                    </code>{' '}
                    channel automatically.
                  </p>
                  <button
                    type="button"
                    onClick={() => setWorkspaceModalOpen(true)}
                    className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-[#171719] px-4 py-2 text-sm font-medium text-[#F7F5F0] transition hover:bg-[#232327] dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
                  >
                    <Plus className="h-4 w-4" />
                    New Workspace
                  </button>
                </div>
              ) : activeView === 'docs' ? (
                <div className="w-full max-w-md rounded-2xl border border-[#E8E3D9] bg-white p-6 text-center shadow-2xs dark:border-zinc-800/80 dark:bg-zinc-900/40 dark:shadow-none">
                  <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-[#EDE8DF] text-[#171719] dark:bg-indigo-600/15 dark:text-indigo-400">
                    <FileText className="h-5 w-5" />
                  </div>
                  <h2 className="mt-4 text-base font-semibold text-[#171719] dark:text-zinc-100">
                    No document selected
                  </h2>
                  <p className="mt-1.5 text-sm text-[#6B665C] dark:text-zinc-400">
                    Create a new document or choose one from the sidebar to start writing.
                  </p>
                  <button
                    type="button"
                    onClick={handleCreateDoc}
                    disabled={creatingDoc}
                    className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-[#171719] px-4 py-2 text-sm font-medium text-[#F7F5F0] transition hover:bg-[#232327] disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
                  >
                    {creatingDoc ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Plus className="h-4 w-4" />
                    )}
                    New Doc
                  </button>
                </div>
              ) : (
                <div className="text-sm text-[#6B665C] dark:text-zinc-500">Select a channel from the sidebar.</div>
              )}
            </div>
          </>
        )}
      </main>

      <CreateWorkspaceModal
        open={workspaceModalOpen}
        onClose={() => setWorkspaceModalOpen(false)}
        onCreated={handleWorkspaceCreated}
      />

      <CreateChannelModal
        open={channelModalOpen}
        workspaceId={activeWorkspace?.id}
        workspaceName={activeWorkspace?.name}
        onClose={() => setChannelModalOpen(false)}
        onCreated={handleChannelCreated}
      />

      {membersModalOpen && (
        <Suspense fallback={null}>
          <WorkspaceMembersModal
            open={membersModalOpen}
            workspace={activeWorkspace}
            members={members}
            onlineUserIds={onlineUserIds}
            initialTab={membersModalInitialTab}
            currentUser={user}
            onClose={() => setMembersModalOpen(false)}
            onMembersChanged={handleMembersChanged}
            onLeftWorkspace={handleLeftWorkspace}
            onSelectMember={(uid) => {
              setMembersModalOpen(false)
              setSelectedMemberProfileId(String(uid))
            }}
          />
        </Suspense>
      )}

      {Boolean(selectedMemberProfileId) && (
        <Suspense fallback={null}>
          <MemberProfileModal
            open={Boolean(selectedMemberProfileId)}
            workspaceId={activeWorkspace?.id}
            userId={selectedMemberProfileId}
            currentUserId={user?.id}
            onlineUserIds={onlineUserIds}
            onClose={() => setSelectedMemberProfileId(null)}
            onEditMyProfile={() => setActiveView('profile')}
          />
        </Suspense>
      )}

      {askModalOpen && (
        <Suspense fallback={null}>
          <AskWorkspaceModal
            open={askModalOpen}
            workspace={activeWorkspace}
            channels={visibleChannels}
            onClose={() => setAskModalOpen(false)}
            onNavigateSource={handleNavigateMemorySource}
          />
        </Suspense>
      )}

      {Boolean(previewFile) && (
        <Suspense fallback={null}>
          <FilePreviewModal
            open={Boolean(previewFile)}
            workspaceId={activeWorkspace?.id}
            file={previewFile}
            onClose={() => setPreviewFile(null)}
          />
        </Suspense>
      )}

      {Boolean(extractTarget) && (
        <Suspense fallback={null}>
          <ExtractTasksModal
            open={Boolean(extractTarget)}
            workspace={activeWorkspace}
            members={workspaceMembers}
            initialTarget={extractTarget}
            onClose={() => setExtractTarget(null)}
            onTasksCreated={(count) => {
              setTasksRefreshKey((k) => k + 1)
              setTaskToast({ count })
            }}
          />
        </Suspense>
      )}

      {notificationToast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed right-5 z-40 flex w-[min(22rem,calc(100vw-2.5rem))] items-start gap-2.5 rounded-xl border border-[#DFD8CA] bg-white px-3.5 py-3 text-xs text-[#171719] shadow-2xl transition dark:border-indigo-500/35 dark:bg-zinc-900 dark:text-zinc-100 ${
            taskToast ? 'bottom-20' : 'bottom-5'
          }`}
        >
          <button
            type="button"
            onClick={() => handleSelectNotification(notificationToast)}
            className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
          >
            <Bell className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-[#171719] dark:text-zinc-100">
                {notificationToast.title}
              </div>
              {notificationToast.body && (
                <div className="mt-0.5 line-clamp-2 text-[#6B665C] dark:text-zinc-400">
                  {notificationToast.body}
                </div>
              )}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setNotificationToast(null)}
            aria-label="Dismiss notification toast"
            className="shrink-0 rounded p-1 text-[#6B665C] hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {taskToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed right-5 bottom-5 z-40 flex items-center gap-3 rounded-xl border border-[#DFD8CA] bg-white px-4 py-3 text-xs text-[#171719] shadow-2xl dark:border-emerald-500/30 dark:bg-zinc-900 dark:text-zinc-100"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>
            Added <span className="font-semibold">{taskToast.count}</span>{' '}
            {taskToast.count === 1 ? 'task' : 'tasks'} to board
          </span>
          {activeView !== 'tasks' && (
            <button
              type="button"
              onClick={() => {
                setActiveView('tasks')
                setTaskToast(null)
              }}
              className="rounded-lg bg-[#171719] px-2.5 py-1 text-[11px] font-medium text-[#F7F5F0] transition hover:bg-[#232327] dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
            >
              View Board
            </button>
          )}
          <button
            type="button"
            onClick={() => setTaskToast(null)}
            aria-label="Dismiss notification"
            className="rounded p-1 text-[#6B665C] hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  )
}
