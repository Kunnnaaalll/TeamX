import { useCallback, useEffect, useRef, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  ArrowRight,
  AtSign,
  Bell,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  FileText,
  FolderOpen,
  Hash,
  Lock,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  RefreshCw,
  RotateCw,
  Sparkles,
  Sun,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { useTheme } from '../context/ThemeContext'
import { formatFileSize, getFileBadgeLabel, getFileId, INDEX_STATUS_META } from '../lib/files'
import { formatRelativeTime } from '../lib/messageUtils'
import { connectSocket } from '../lib/socket'
import {
  formatDueDate,
  isDueDateOverdue,
  DARK_PRIORITY_BADGES,
  DARK_STATUS_BADGES,
} from '../lib/taskUtils'
import UserAvatar from './UserAvatar'

const NOTIFICATION_ICONS = {
  mention: AtSign,
  thread_reply: MessageSquare,
  task_assigned: CheckSquare,
  member_joined: UserPlus,
}

function getTimeGreeting() {
  const hour = new Date().getHours()
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

function HomeSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="h-28 rounded-2xl border border-[#E8E3D9] bg-white p-4 shadow-2xs dark:border-zinc-800/80 dark:bg-zinc-900/50 dark:shadow-none"
          >
            <div className="h-3 w-24 rounded bg-[#EDE8DF] dark:bg-zinc-800" />
            <div className="mt-3 h-6 w-14 rounded bg-[#EDE8DF] dark:bg-zinc-800" />
            <div className="mt-2.5 h-2.5 w-28 rounded bg-[#F3EFE7] dark:bg-zinc-800/80" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          <div className="h-72 rounded-2xl border border-[#2B2B30] bg-[#171719] p-5">
            <div className="h-4 w-36 rounded bg-[#2B2B30]" />
            <div className="mt-4 space-y-3">
              {[0, 1, 2, 3].map((r) => (
                <div key={r} className="h-12 rounded-xl bg-[#202024]" />
              ))}
            </div>
          </div>
        </div>
        <div className="space-y-4 lg:col-span-5">
          <div className="h-44 rounded-2xl border border-[#E8E3D9] bg-white p-5 dark:border-zinc-800/80 dark:bg-zinc-900/50" />
          <div className="h-44 rounded-2xl border border-[#E8E3D9] bg-white p-5 dark:border-zinc-800/80 dark:bg-zinc-900/50" />
        </div>
      </div>
    </div>
  )
}

export default function HomeView({
  workspace,
  user,
  members = [],
  channels = [],
  onlineUserIds = [],
  presenceSynced = false,
  notifications = [],
  unreadNotificationCount = 0,
  notificationsSynced = false,
  currentUserRole = 'member',
  shortcutLabel = 'Ctrl+K',
  onOpenSidebar,
  onOpenAskAI,
  onNewTask,
  onNewDoc,
  onGoToTasks,
  onGoToFiles,
  onOpenDoc,
  onOpenMembers,
  onSelectMember,
  onSelectNotification,
  onPreviewFile,
}) {
  const { isDark, toggleTheme } = useTheme()
  const workspaceId = workspace?.id
  const firstName = user?.name?.trim()?.split(/\s+/)[0] || 'there'
  const isAdminOrOwner = currentUserRole === 'owner' || currentUserRole === 'admin'

  const [prevWorkspaceId, setPrevWorkspaceId] = useState(workspaceId)
  const [dashboard, setDashboard] = useState(null)
  const [loading, setLoading] = useState(Boolean(workspaceId))
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [completingIds, setCompletingIds] = useState({})
  const [taskActionError, setTaskActionError] = useState('')
  const [{ greeting, todayLabel }] = useState(() => ({
    greeting: getTimeGreeting(),
    todayLabel: new Date().toLocaleDateString([], {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    }),
  }))

  const requestCounterRef = useRef(0)
  const abortControllerRef = useRef(null)
  const alertsSectionRef = useRef(null)

  if (workspaceId !== prevWorkspaceId) {
    setPrevWorkspaceId(workspaceId)
    setDashboard(null)
    setError('')
    setLoading(Boolean(workspaceId))
  }

  const loadDashboard = useCallback(
    async ({ silent = false } = {}) => {
      if (!workspaceId) return

      abortControllerRef.current?.abort()
      const controller = new AbortController()
      abortControllerRef.current = controller
      const reqId = ++requestCounterRef.current

      if (silent) {
        setRefreshing(true)
      } else {
        setLoading(true)
      }
      setError('')

      try {
        const res = await axios.get(`/api/workspaces/${workspaceId}/dashboard`, {
          signal: controller.signal,
        })
        if (requestCounterRef.current !== reqId) return
        setDashboard(res.data || null)
      } catch (err) {
        if (axios.isCancel(err) || err.name === 'CanceledError' || err.name === 'AbortError') {
          return
        }
        if (requestCounterRef.current !== reqId) return
        setError(err.response?.data?.detail || 'Failed to load workspace dashboard.')
      } finally {
        if (requestCounterRef.current === reqId) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [workspaceId],
  )

  useEffect(() => {
    if (!workspaceId) return

    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller
    const reqId = ++requestCounterRef.current

    axios
      .get(`/api/workspaces/${workspaceId}/dashboard`, {
        signal: controller.signal,
      })
      .then((res) => {
        if (requestCounterRef.current !== reqId) return
        setDashboard(res.data || null)
        setError('')
      })
      .catch((err) => {
        if (axios.isCancel(err) || err.name === 'CanceledError' || err.name === 'AbortError') {
          return
        }
        if (requestCounterRef.current !== reqId) return
        setError(err.response?.data?.detail || 'Failed to load workspace dashboard.')
      })
      .finally(() => {
        if (requestCounterRef.current === reqId) {
          setLoading(false)
          setRefreshing(false)
        }
      })

    return () => {
      controller.abort()
    }
  }, [workspaceId])

  // Sync file deletions in place inside Recent Files
  useEffect(() => {
    if (!workspaceId) return
    const socket = connectSocket()
    const handleFileDeleted = (payload) => {
      if (!payload || String(payload.workspace_id) !== String(workspaceId)) return
      const deletedId = String(payload.file_id || '')
      if (!deletedId) return
      setDashboard((prev) => {
        if (!prev) return prev
        const prevFiles = Array.isArray(prev.recent_files) ? prev.recent_files : []
        const existed = prevFiles.some((f) => getFileId(f) === deletedId)
        if (!existed) return prev
        return {
          ...prev,
          recent_files: prevFiles.filter((f) => getFileId(f) !== deletedId),
          stats: {
            ...prev.stats,
            accessible_files_count: Math.max(0, Number(prev.stats?.accessible_files_count || 1) - 1),
          },
        }
      })
    }

    socket.on('file:deleted', handleFileDeleted)
    return () => {
      socket.off('file:deleted', handleFileDeleted)
    }
  }, [workspaceId])

  useEffect(() => {
    if (!taskActionError) return
    const timer = setTimeout(() => setTaskActionError(''), 5000)
    return () => clearTimeout(timer)
  }, [taskActionError])

  const handleQuickCompleteTask = async (e, task) => {
    e.stopPropagation()
    const taskId = String(task?._id || task?.id || '')
    if (!taskId || completingIds[taskId] || !dashboard) return

    const previousDashboard = dashboard
    const wasOverdue = isDueDateOverdue(task.due_date)
    const wasInProgress = String(task.status || '').toLowerCase() === 'in_progress'
    const wasTodo = String(task.status || 'todo').toLowerCase() === 'todo'

    setCompletingIds((prev) => ({ ...prev, [taskId]: true }))
    setTaskActionError('')

    const prevStats = dashboard.stats || {}
    const totalTasks = Number(prevStats.total_tasks || 0)
    const nextCompleted = Number(prevStats.completed_tasks || 0) + 1
    const nextRate = totalTasks > 0 ? Math.round((nextCompleted / totalTasks) * 100) : 0

    setDashboard({
      ...dashboard,
      stats: {
        ...prevStats,
        completed_tasks: nextCompleted,
        in_progress_tasks: Math.max(0, Number(prevStats.in_progress_tasks || 0) - (wasInProgress ? 1 : 0)),
        todo_tasks: Math.max(0, Number(prevStats.todo_tasks || 0) - (wasTodo ? 1 : 0)),
        completion_rate: nextRate,
        my_open_tasks_count: Math.max(0, Number(prevStats.my_open_tasks_count || 1) - 1),
        my_overdue_tasks_count: Math.max(
          0,
          Number(prevStats.my_overdue_tasks_count || 0) - (wasOverdue ? 1 : 0),
        ),
      },
      my_tasks: (dashboard.my_tasks || []).filter((t) => String(t._id) !== taskId),
      recent_completed_tasks: [
        {
          id: taskId,
          title: task.title,
          assignee_id: task.assignee_id || user?.id || null,
          assignee_name: task.assignee_name || user?.name || null,
          updated_at: new Date().toISOString(),
        },
        ...(dashboard.recent_completed_tasks || []),
      ].slice(0, 3),
    })

    try {
      await axios.patch(`/api/tasks/${taskId}`, { status: 'done' })
    } catch (err) {
      setDashboard(previousDashboard)
      setTaskActionError(err.response?.data?.detail || 'Failed to complete task.')
    } finally {
      setCompletingIds((prev) => {
        const next = { ...prev }
        delete next[taskId]
        return next
      })
    }
  }

  const stats = dashboard?.stats || {}
  const effectiveOnlineIds = presenceSynced
    ? onlineUserIds
    : stats.online_user_ids || onlineUserIds
  const onlineSet = new Set((effectiveOnlineIds || []).map((id) => String(id)))

  const effectiveUnreadCount = notificationsSynced
    ? unreadNotificationCount
    : Number(stats.unread_notifications_count || 0)
  const effectiveUnreadNotifications = notificationsSynced
    ? notifications.filter((n) => !n.read).slice(0, 5)
    : dashboard?.unread_notifications || []

  const myTasks = dashboard?.my_tasks || []
  const recentCompleted = dashboard?.recent_completed_tasks || []
  const recentDocs = dashboard?.recent_docs || []
  const recentFiles = dashboard?.recent_files || []

  const channelMap = new Map((channels || []).map((ch) => [String(ch.id), ch]))
  const memberNameMap = new Map(
    (members || []).map((m) => [String(m.user_id || m.id || ''), m.name || 'Member']),
  )
  const sortedMembers = [...(members || [])].sort((a, b) => {
    const aOn = onlineSet.has(String(a.user_id || a.id)) ? 0 : 1
    const bOn = onlineSet.has(String(b.user_id || b.id)) ? 0 : 1
    if (aOn !== bOn) return aOn - bOn
    return (a.name || '').localeCompare(b.name || '')
  })

  const onlineMembersStack = sortedMembers
    .filter((m) => onlineSet.has(String(m.user_id || m.id || '')))
    .slice(0, 4)
  const avatarStack =
    onlineMembersStack.length > 0 ? onlineMembersStack : sortedMembers.slice(0, 4)

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F7F5F0] dark:bg-zinc-950">
      {/* Header & Quick Actions Bar */}
      <header className="shrink-0 border-b border-[#E8E3D9] bg-[#FDFCF9]/85 px-4 py-4 backdrop-blur-xs dark:border-zinc-800/80 dark:bg-zinc-950 md:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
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
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold tracking-tight text-[#171719] dark:text-zinc-100">
                {greeting}, {firstName}
              </h1>
              <p className="mt-0.5 text-xs text-[#6B665C] dark:text-zinc-400">
                <span className="font-medium text-[#27272A] dark:text-zinc-300">
                  {workspace?.name}
                </span>{' '}
                · {todayLabel}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenAskAI}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E8E3D9] bg-white px-3 py-1.5 text-xs font-medium text-[#27272A] shadow-2xs transition hover:border-[#D5CEC0] hover:bg-[#FAF8F5] dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-200 dark:shadow-none dark:hover:border-indigo-500/40 dark:hover:text-indigo-300"
            >
              <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              Ask Workspace
              <kbd className="hidden rounded border border-[#E8E3D9] bg-[#F7F5F0] px-1 py-0.2 text-[10px] text-[#6B665C] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 sm:inline">
                {shortcutLabel}
              </kbd>
            </button>

            <button
              type="button"
              onClick={onNewDoc}
              className="inline-flex items-center gap-1 rounded-xl border border-[#E8E3D9] bg-white px-3 py-1.5 text-xs font-medium text-[#27272A] shadow-2xs transition hover:border-[#D5CEC0] hover:bg-[#FAF8F5] dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-200 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <FileText className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              New Doc
            </button>

            <button
              type="button"
              onClick={() => onGoToFiles?.()}
              className="inline-flex items-center gap-1 rounded-xl border border-[#E8E3D9] bg-white px-3 py-1.5 text-xs font-medium text-[#27272A] shadow-2xs transition hover:border-[#D5CEC0] hover:bg-[#FAF8F5] dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-200 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <Upload className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              Upload File
            </button>

            <button
              type="button"
              onClick={() => onOpenMembers?.(isAdminOrOwner ? 'invites' : 'members')}
              className="inline-flex items-center gap-1 rounded-xl border border-[#E8E3D9] bg-white px-3 py-1.5 text-xs font-medium text-[#27272A] shadow-2xs transition hover:border-[#D5CEC0] hover:bg-[#FAF8F5] dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-200 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <UserPlus className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              Invite
            </button>

            <button
              type="button"
              onClick={onNewTask}
              className="inline-flex items-center gap-1 rounded-xl bg-[#171719] px-3 py-1.5 text-xs font-medium text-[#F7F5F0] shadow-xs transition hover:bg-[#232327] dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
            >
              <Plus className="h-3.5 w-3.5" />
              New Task
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              title={isDark ? 'Switch to Cream Light theme' : 'Switch to Obsidian Dark theme'}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="rounded-xl border border-[#E8E3D9] bg-white p-1.5 text-[#6B665C] shadow-2xs transition hover:border-[#D5CEC0] hover:text-[#171719] dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-400 dark:shadow-none dark:hover:border-zinc-700 dark:hover:text-zinc-100"
            >
              {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>

            <button
              type="button"
              disabled={refreshing || loading}
              onClick={() => loadDashboard({ silent: true })}
              title="Refresh dashboard"
              aria-label="Refresh dashboard"
              className="rounded-xl border border-[#E8E3D9] bg-white p-1.5 text-[#6B665C] shadow-2xs transition hover:border-[#D5CEC0] hover:text-[#171719] disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-400 dark:shadow-none dark:hover:border-zinc-700 dark:hover:text-zinc-100"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${
                  refreshing ? 'animate-spin text-indigo-600 dark:text-indigo-400' : ''
                }`}
              />
            </button>
          </div>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        {taskActionError && (
          <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <span className="flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {taskActionError}
            </span>
            <button
              type="button"
              onClick={() => setTaskActionError('')}
              aria-label="Dismiss error"
              className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {loading && !dashboard ? (
          <HomeSkeleton />
        ) : error && !dashboard ? (
          <div className="mx-auto max-w-md rounded-2xl border border-red-300 bg-red-50 p-5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => loadDashboard({ silent: false })}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100 dark:border-red-800/60 dark:bg-red-950/50 dark:text-red-200 dark:hover:bg-red-900/50"
            >
              <RotateCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        ) : (
          <div className="mx-auto max-w-7xl space-y-5">
            {error && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                <span>{error}</span>
                <button
                  type="button"
                  onClick={() => loadDashboard({ silent: true })}
                  className="font-medium underline hover:text-red-900 dark:hover:text-red-200"
                >
                  Retry
                </button>
              </div>
            )}

            {/* 4-Card KPI Strip */}
            <section
              aria-label="Workspace KPIs"
              className="grid grid-cols-2 gap-3.5 lg:grid-cols-4"
            >
              {/* 1. Workspace Progress */}
              <div className="rounded-2xl border border-[#E8E3D9] bg-white p-4.5 shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/50 dark:shadow-none">
                <div className="flex items-center justify-between text-xs font-medium text-[#6B665C] dark:text-zinc-400">
                  <span>Workspace Progress</span>
                  <span className="font-semibold text-indigo-600 tabular-nums dark:text-indigo-300">
                    {stats.completion_rate || 0}%
                  </span>
                </div>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#EDE8DF] dark:bg-zinc-800">
                  <div
                    className="h-full rounded-full bg-[#6366F1] transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, stats.completion_rate || 0))}%` }}
                  />
                </div>
                <div className="mt-3 flex items-center justify-between text-[11px] text-[#6B665C] dark:text-zinc-500">
                  <span className="tabular-nums">
                    {stats.completed_tasks || 0}/{stats.total_tasks || 0} done
                  </span>
                  <span className="tabular-nums">
                    {stats.todo_tasks || 0} todo · {stats.in_progress_tasks || 0} active
                  </span>
                </div>
              </div>

              {/* 2. My Open Tasks */}
              <button
                type="button"
                onClick={() => onGoToTasks?.()}
                className="rounded-2xl border border-[#E8E3D9] bg-white p-4.5 text-left shadow-2xs transition hover:border-[#D5CEC0] dark:border-white/[0.08] dark:bg-zinc-900/50 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-900/80"
              >
                <div className="flex items-center justify-between text-xs font-medium text-[#6B665C] dark:text-zinc-400">
                  <span>My Open Tasks</span>
                  <CheckSquare className="h-3.5 w-3.5 text-[#171719] dark:text-indigo-400" />
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl font-semibold tracking-tight text-[#171719] tabular-nums dark:text-zinc-100">
                    {stats.my_open_tasks_count || 0}
                  </span>
                  {Number(stats.my_overdue_tasks_count || 0) > 0 && (
                    <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-600 dark:text-rose-300">
                      {stats.my_overdue_tasks_count} overdue
                    </span>
                  )}
                </div>
                <div className="mt-1.5 text-[11px] text-[#6B665C] dark:text-zinc-500">
                  Assigned to you
                </div>
              </button>

              {/* 3. Unread Alerts */}
              <button
                type="button"
                onClick={() =>
                  alertsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
                className="rounded-2xl border border-[#E8E3D9] bg-white p-4.5 text-left shadow-2xs transition hover:border-[#D5CEC0] dark:border-white/[0.08] dark:bg-zinc-900/50 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-900/80"
              >
                <div className="flex items-center justify-between text-xs font-medium text-[#6B665C] dark:text-zinc-400">
                  <span>Unread Alerts</span>
                  <Bell className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                </div>
                <div className="mt-2 text-2xl font-semibold tracking-tight text-[#171719] tabular-nums dark:text-zinc-100">
                  {effectiveUnreadCount}
                </div>
                <div className="mt-1.5 text-[11px] text-[#6B665C] dark:text-zinc-500">
                  {effectiveUnreadCount === 0 ? 'All caught up' : 'Mentions & updates'}
                </div>
              </button>

              {/* 4. Team Online */}
              <button
                type="button"
                onClick={() => onOpenMembers?.('members')}
                className="rounded-2xl border border-[#E8E3D9] bg-white p-4.5 text-left shadow-2xs transition hover:border-[#D5CEC0] dark:border-white/[0.08] dark:bg-zinc-900/50 dark:shadow-none dark:hover:border-zinc-700 dark:hover:bg-zinc-900/80"
              >
                <div className="flex items-center justify-between text-xs font-medium text-[#6B665C] dark:text-zinc-400">
                  <span>Team Online</span>
                  <span className="relative flex h-2 w-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
                    <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <div className="flex items-baseline gap-1">
                    <span className="text-2xl font-semibold tracking-tight text-[#171719] tabular-nums dark:text-zinc-100">
                      {effectiveOnlineIds.length}
                    </span>
                    <span className="text-xs text-[#6B665C] tabular-nums dark:text-zinc-500">
                      / {stats.members_count || members.length || 0}
                    </span>
                  </div>
                  {avatarStack.length > 0 && (
                    <div className="flex -space-x-1.5">
                      {avatarStack.map((m) => (
                        <div
                          key={String(m.user_id || m.id)}
                          className="rounded-md ring-2 ring-white dark:ring-zinc-900"
                        >
                          <UserAvatar user={m} size="xs" />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="mt-1.5 text-[11px] text-[#6B665C] dark:text-zinc-500">
                  {stats.accessible_channels_count || channels.length || 0} accessible channels
                </div>
              </button>
            </section>

            {/* Balanced 2-Column Editorial Bento Grid */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              {/* Left Column (~58%) */}
              <div className="space-y-5 lg:col-span-7">
                {/* Matte-Black Hero Card: My Assigned Tasks */}
                <section
                  aria-label="My Assigned Tasks"
                  className="rounded-2xl border border-[#2B2B30] bg-[#171719] p-5 text-[#F7F5F0] shadow-md"
                >
                  <div className="mb-3.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckSquare className="h-4 w-4 text-indigo-400" />
                      <h2 className="text-sm font-semibold text-[#F7F5F0]">My Assigned Tasks</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => onGoToTasks?.()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#EAE4D8] transition hover:text-white"
                    >
                      View all on Board
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>

                  {myTasks.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-[#2B2B30] bg-[#202024] px-4 py-8 text-center">
                      <p className="text-xs text-zinc-400">
                        No open tasks assigned to you right now.
                      </p>
                      <button
                        type="button"
                        onClick={() => onGoToTasks?.()}
                        className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[#EAE4D8] px-3 py-1.5 text-xs font-semibold text-[#171719] transition hover:bg-[#DDD5C7]"
                      >
                        Go to Tasks
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-2 rounded-xl border border-[#2B2B30] bg-[#202024] p-2.5">
                      {myTasks.map((task) => {
                        const taskId = String(task._id)
                        const overdue = isDueDateOverdue(task.due_date)
                        const statusMeta = DARK_STATUS_BADGES[task.status] || DARK_STATUS_BADGES.todo
                        const prioClass = DARK_PRIORITY_BADGES[task.priority] || DARK_PRIORITY_BADGES.medium
                        const isBusy = Boolean(completingIds[taskId])

                        return (
                          <div
                            key={taskId}
                            onClick={() => onGoToTasks?.(taskId)}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                onGoToTasks?.(taskId)
                              }
                            }}
                            className="group flex items-start gap-3 rounded-xl border border-[#2B2B30] bg-[#171719]/90 px-3.5 py-2.5 transition hover:border-zinc-600 hover:bg-[#171719]"
                          >
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={(e) => handleQuickCompleteTask(e, task)}
                              title="Mark as completed"
                              aria-label={`Mark "${task.title}" completed`}
                              className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border border-zinc-600 bg-[#202024] text-transparent transition hover:border-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300 disabled:opacity-50"
                            >
                              <Check className="h-3 w-3" />
                            </button>

                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium text-[#F7F5F0] group-hover:text-white">
                                {task.title}
                              </div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`rounded-md border px-1.5 py-0.2 text-[10px] font-medium ${statusMeta.badgeClass}`}
                                >
                                  {statusMeta.label}
                                </span>
                                {task.priority && (
                                  <span
                                    className={`rounded-md border px-1.5 py-0.2 text-[10px] font-medium uppercase tracking-wider ${prioClass}`}
                                  >
                                    {task.priority}
                                  </span>
                                )}
                                {task.due_date && (
                                  <span
                                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.2 text-[10px] font-medium ${
                                      overdue
                                        ? 'border-rose-500/35 bg-rose-500/15 text-rose-300'
                                        : 'border-[#2B2B30] bg-[#202024] text-zinc-400'
                                    }`}
                                  >
                                    <Calendar className="h-2.5 w-2.5" />
                                    {formatDueDate(task.due_date)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>

                {/* Matte-Black Hero Card: Recently Completed */}
                {recentCompleted.length > 0 && (
                  <section
                    aria-label="Recently Completed"
                    className="rounded-2xl border border-[#2B2B30] bg-[#171719] p-4.5 text-[#F7F5F0] shadow-md"
                  >
                    <div className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[#EAE4D8]/80">
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      Recently Completed
                    </div>
                    <div className="divide-y divide-[#2B2B30] rounded-xl border border-[#2B2B30] bg-[#202024] px-3">
                      {recentCompleted.map((item) => {
                        const assigneeName =
                          item.assignee_name ||
                          (item.assignee_id ? memberNameMap.get(String(item.assignee_id)) : null) ||
                          ''
                        const initial = assigneeName.trim().charAt(0).toUpperCase() || ''

                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 py-2.5 text-xs"
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              {initial ? (
                                <span
                                  title={assigneeName}
                                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-[10px] font-semibold text-emerald-300"
                                >
                                  {initial}
                                </span>
                              ) : (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400/90" />
                              )}
                              <span className="truncate text-[#F7F5F0]">{item.title}</span>
                            </div>
                            {item.updated_at && (
                              <span className="shrink-0 text-[11px] text-zinc-400">
                                {formatRelativeTime(item.updated_at)}
                              </span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </section>
                )}

                {/* Warm Cream Card: Recent Docs (balanced on left column) */}
                <section
                  aria-label="Recent Docs"
                  className="rounded-2xl border border-[#E8E3D9] bg-white p-4.5 shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/45 dark:shadow-none"
                >
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                      <h2 className="text-sm font-semibold text-[#171719] dark:text-zinc-100">
                        Recent Docs
                      </h2>
                    </div>
                    <span className="text-[11px] text-[#6B665C] tabular-nums dark:text-zinc-500">
                      {stats.docs_count || 0} total
                    </span>
                  </div>

                  {recentDocs.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-[#DFD8CA] px-3 py-6 text-center text-xs text-[#6B665C] dark:border-zinc-800 dark:text-zinc-500">
                      No docs yet. Create your first doc to collaborate with AI.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {recentDocs.map((doc) => (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => onOpenDoc?.(doc.id)}
                          className="flex w-full items-start gap-2.5 rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-2.5 text-left transition hover:border-[#D5CEC0] hover:bg-[#F3EFE7] dark:border-zinc-800/80 dark:bg-zinc-950/60 dark:hover:border-zinc-700 dark:hover:bg-zinc-950"
                        >
                          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-violet-600 dark:text-violet-400" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-xs font-medium text-[#171719] dark:text-zinc-100">
                                {doc.title || 'Untitled Doc'}
                              </span>
                              {(doc.updated_at || doc.created_at) && (
                                <span className="shrink-0 text-[10px] text-[#6B665C] dark:text-zinc-500">
                                  {formatRelativeTime(doc.updated_at || doc.created_at)}
                                </span>
                              )}
                            </div>
                            {doc.snippet && (
                              <p className="mt-0.5 line-clamp-1 text-[11px] text-[#6B665C] dark:text-zinc-400">
                                {doc.snippet}
                              </p>
                            )}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </section>
              </div>

              {/* Right Column (~42%) */}
              <div className="space-y-5 lg:col-span-5">
                {/* Unread Mentions & Alerts */}
                <section
                  ref={alertsSectionRef}
                  aria-label="Unread Mentions and Alerts"
                  className="rounded-2xl border border-[#E8E3D9] bg-white p-4.5 shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/45 dark:shadow-none"
                >
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Bell className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                      <h2 className="text-sm font-semibold text-[#171719] dark:text-zinc-100">
                        Unread Mentions &amp; Alerts
                      </h2>
                    </div>
                    {effectiveUnreadCount > 0 && (
                      <span className="rounded-full bg-[#171719] px-2 py-0.5 text-[11px] font-semibold text-[#F7F5F0] tabular-nums dark:bg-indigo-600/20 dark:text-indigo-300">
                        {effectiveUnreadCount}
                      </span>
                    )}
                  </div>

                  {effectiveUnreadNotifications.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-[#DFD8CA] px-3 py-6 text-center text-xs text-[#6B665C] dark:border-zinc-800 dark:text-zinc-500">
                      You&apos;re all caught up.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {effectiveUnreadNotifications.map((notif) => {
                        const Icon = NOTIFICATION_ICONS[notif.type] || Bell
                        return (
                          <button
                            key={notif.id}
                            type="button"
                            onClick={() => onSelectNotification?.(notif)}
                            className="flex w-full items-start gap-2.5 rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-2.5 text-left transition hover:border-indigo-400/50 hover:bg-[#F3EFE7] dark:border-zinc-800/80 dark:bg-zinc-950/60 dark:hover:border-indigo-500/40 dark:hover:bg-zinc-950"
                          >
                            <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-indigo-500/10 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                              <Icon className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-xs font-medium text-[#171719] dark:text-zinc-100">
                                {notif.title}
                              </div>
                              {notif.body && (
                                <p className="mt-0.5 line-clamp-1 text-[11px] text-[#6B665C] dark:text-zinc-400">
                                  {notif.body}
                                </p>
                              )}
                              <div className="mt-1 flex items-center gap-1.5 text-[10px] text-[#8C857A] dark:text-zinc-500">
                                <span>{notif.actor_name}</span>
                                <span>·</span>
                                <span>{formatRelativeTime(notif.created_at)}</span>
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </section>

                {/* Team Online Strip */}
                <section
                  aria-label="Team Online"
                  className="rounded-2xl border border-[#E8E3D9] bg-white p-4.5 shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/45 dark:shadow-none"
                >
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <h2 className="text-sm font-semibold text-[#171719] dark:text-zinc-100">Team</h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenMembers?.('members')}
                      className="text-xs font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                    >
                      Manage
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {sortedMembers.map((member) => {
                      const uid = String(member.user_id || member.id || '')
                      const isOnline = onlineSet.has(uid)
                      return (
                        <button
                          key={uid}
                          type="button"
                          onClick={() =>
                            onSelectMember ? onSelectMember(uid) : onOpenMembers?.('members')
                          }
                          title={`${member.name} · ${isOnline ? 'Online' : 'Offline'}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E3D9] bg-[#FAF8F5] py-1 pr-2.5 pl-1 text-xs font-medium text-[#171719] transition hover:border-indigo-400/60 hover:bg-[#EDE8DF] dark:border-zinc-800 dark:bg-zinc-950/70 dark:text-zinc-200 dark:hover:border-indigo-500/40"
                        >
                          <UserAvatar
                            user={member}
                            size="xs"
                            showStatusDot
                            isOnline={isOnline}
                          />
                          <span className="max-w-[110px] truncate">{member.name}</span>
                        </button>
                      )
                    })}
                  </div>
                </section>

                {/* Recent Files */}
                <section
                  aria-label="Recent Files"
                  className="rounded-2xl border border-[#E8E3D9] bg-white p-4.5 shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/45 dark:shadow-none"
                >
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FolderOpen className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <h2 className="text-sm font-semibold text-[#171719] dark:text-zinc-100">
                        Recent Files
                      </h2>
                    </div>
                    <button
                      type="button"
                      onClick={() => onGoToFiles?.()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                    >
                      View all files
                      <ArrowRight className="h-3 w-3" />
                    </button>
                  </div>

                  {recentFiles.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-[#DFD8CA] px-3 py-6 text-center text-xs text-[#6B665C] dark:border-zinc-800 dark:text-zinc-500">
                      No files uploaded yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {recentFiles.map((file) => {
                        const fileId = getFileId(file)
                        const badgeText = getFileBadgeLabel(file.filename, file.content_type)
                        const isPdf = badgeText === 'PDF'
                        const statusMeta =
                          INDEX_STATUS_META[file.index_status] || INDEX_STATUS_META.pending
                        const ch = file.channel_id
                          ? channelMap.get(String(file.channel_id))
                          : null

                        return (
                          <button
                            key={fileId}
                            type="button"
                            onClick={() => onPreviewFile?.(file)}
                            className="flex w-full items-center justify-between gap-2.5 rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-2.5 text-left transition hover:border-[#D5CEC0] hover:bg-[#F3EFE7] dark:border-zinc-800/80 dark:bg-zinc-950/60 dark:hover:border-zinc-700 dark:hover:bg-zinc-950"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              <span
                                className={`inline-flex shrink-0 items-center rounded-md border px-1.5 py-0.5 text-[10px] font-bold tracking-wider ${
                                  isPdf
                                    ? 'border-rose-300/70 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300'
                                    : 'border-indigo-300/70 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300'
                                }`}
                              >
                                {badgeText}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-xs font-medium text-[#171719] dark:text-zinc-100">
                                  {file.filename}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[#6B665C] dark:text-zinc-500">
                                  {file.channel_id ? (
                                    <span className="inline-flex items-center gap-0.5 text-[#4A463F] dark:text-zinc-400">
                                      {ch?.type === 'private' ? (
                                        <Lock className="h-2.5 w-2.5" />
                                      ) : (
                                        <Hash className="h-2.5 w-2.5" />
                                      )}
                                      {ch?.name || 'channel'}
                                    </span>
                                  ) : (
                                    <span>Workspace</span>
                                  )}
                                  <span>· {formatFileSize(file.size_bytes)}</span>
                                </div>
                              </div>
                            </div>

                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-medium ${statusMeta.badgeClass}`}
                            >
                              {statusMeta.label}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
