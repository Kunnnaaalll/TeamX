import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  AtSign,
  Bell,
  CheckCheck,
  CheckSquare,
  Loader2,
  MessageSquare,
  RotateCw,
  UserPlus,
} from 'lucide-react'
import { formatRelativeTime } from '../lib/messageUtils'

const TYPE_META = {
  mention: {
    icon: AtSign,
    badgeClass:
      'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30',
  },
  thread_reply: {
    icon: MessageSquare,
    badgeClass:
      'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
  },
  task_assigned: {
    icon: CheckSquare,
    badgeClass:
      'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
  },
  member_joined: {
    icon: UserPlus,
    badgeClass:
      'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  },
}

export default function NotificationsDropdown({
  workspaceId,
  notifications = [],
  unreadCount = 0,
  loading = false,
  error = '',
  markingAllRead = false,
  onRetry,
  onMarkAllRead,
  onSelectNotification,
}) {
  const [open, setOpen] = useState(false)
  const [filterTab, setFilterTab] = useState('all')
  const [prevWorkspaceId, setPrevWorkspaceId] = useState(workspaceId)
  const [popoverPos, setPopoverPos] = useState({ top: 96, left: 16 })

  const buttonRef = useRef(null)
  const popoverRef = useRef(null)

  if (workspaceId !== prevWorkspaceId) {
    setPrevWorkspaceId(workspaceId)
    setOpen(false)
    setFilterTab('all')
  }

  useEffect(() => {
    if (!open) return

    const handleMouseDown = (e) => {
      if (buttonRef.current && buttonRef.current.contains(e.target)) return
      if (popoverRef.current && popoverRef.current.contains(e.target)) return
      setOpen(false)
    }

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setOpen(false)
      }
    }

    document.addEventListener('mousedown', handleMouseDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const handleToggleOpen = () => {
    if (!open && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect()
      const maxLeft = Math.max(12, window.innerWidth - 396)
      setPopoverPos({
        top: Math.min(rect.bottom + 8, Math.max(16, window.innerHeight - 420)),
        left: Math.min(Math.max(12, rect.left), maxLeft),
      })
    }
    setOpen((prev) => !prev)
  }

  const badgeLabel = unreadCount > 99 ? '99+' : String(unreadCount)
  const visibleNotifications =
    filterTab === 'unread' ? notifications.filter((n) => !n.read) : notifications

  return (
    <div className="relative">
      <button
        ref={buttonRef}
        type="button"
        onClick={handleToggleOpen}
        aria-label="Notifications"
        aria-expanded={open}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-xs transition ${
          open
            ? 'border-[#DFD8CA] bg-[#EDE8DF] text-[#171719] dark:border-indigo-500/50 dark:bg-zinc-900 dark:text-zinc-100'
            : 'border-[#E8E3D9] bg-white text-[#27272A] hover:border-[#D5CEC0] hover:bg-[#FAF8F5] dark:border-white/[0.08] dark:bg-zinc-950/70 dark:text-zinc-300 dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900 dark:hover:text-zinc-100'
        }`}
      >
        <span className="flex items-center gap-2 font-medium">
          <Bell className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
          Notifications
        </span>
        {unreadCount > 0 && (
          <span className="rounded-full bg-[#171719] px-1.5 py-0.5 text-[10px] font-semibold leading-none text-[#F7F5F0] tabular-nums dark:bg-indigo-600 dark:text-white">
            {badgeLabel}
          </span>
        )}
      </button>

      {open && (
        <div
          ref={popoverRef}
          role="dialog"
          aria-label="Notifications Center"
          style={{ top: `${popoverPos.top}px`, left: `${popoverPos.left}px` }}
          className="fixed z-50 flex max-h-[min(78vh,520px)] w-[min(24rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-[#E8E3D9] bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 border-b border-[#E8E3D9] px-4 py-3 dark:border-zinc-800/90">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-sm font-semibold text-[#171719] dark:text-zinc-100">Notifications</h2>
            </div>

            <button
              type="button"
              onClick={onMarkAllRead}
              disabled={unreadCount === 0 || markingAllRead}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-[11px] font-medium text-[#4A463F] transition hover:border-[#D5CEC0] hover:text-[#171719] disabled:cursor-not-allowed disabled:opacity-40 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-300 dark:hover:border-indigo-500/40 dark:hover:text-indigo-300"
            >
              {markingAllRead ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <CheckCheck className="h-3 w-3" />
              )}
              Mark all read
            </button>
          </div>

          {/* Filter Tabs */}
          <div className="flex items-center gap-1.5 border-b border-[#E8E3D9] px-4 py-2 dark:border-zinc-800/80">
            <button
              type="button"
              onClick={() => setFilterTab('all')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                filterTab === 'all'
                  ? 'bg-[#EDE8DF] text-[#171719] ring-1 ring-inset ring-[#DFD8CA] dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/30'
                  : 'text-[#6B665C] hover:bg-[#F7F5F0] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setFilterTab('unread')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                filterTab === 'unread'
                  ? 'bg-[#EDE8DF] text-[#171719] ring-1 ring-inset ring-[#DFD8CA] dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/30'
                  : 'text-[#6B665C] hover:bg-[#F7F5F0] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800/70 dark:hover:text-zinc-200'
              }`}
            >
              Unread
              {unreadCount > 0 && (
                <span className="rounded-full bg-[#E8E3D9] px-1.5 py-0.2 text-[10px] text-[#171719] tabular-nums dark:bg-zinc-800 dark:text-zinc-300">
                  {badgeLabel}
                </span>
              )}
            </button>
          </div>

          {/* Body */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {loading && notifications.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-10 text-xs text-[#6B665C] dark:text-zinc-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading notifications...
              </div>
            ) : error ? (
              <div className="m-3 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
                {onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 transition hover:bg-red-100 dark:border-red-800/60 dark:bg-red-950/50 dark:text-red-200 dark:hover:bg-red-900/50"
                  >
                    <RotateCw className="h-3 w-3" />
                    Retry
                  </button>
                )}
              </div>
            ) : visibleNotifications.length === 0 ? (
              <div className="px-4 py-10 text-center text-xs text-[#6B665C] dark:text-zinc-500">
                {filterTab === 'unread' ? 'No unread notifications.' : "You're all caught up."}
              </div>
            ) : (
              <div className="divide-y divide-[#E8E3D9] dark:divide-zinc-800/70">
                {visibleNotifications.map((notif) => {
                  const meta = TYPE_META[notif.type] || TYPE_META.mention
                  const Icon = meta.icon
                  return (
                    <button
                      key={notif.id}
                      type="button"
                      onClick={() => {
                        setOpen(false)
                        onSelectNotification?.(notif)
                      }}
                      className={`flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-[#FAF8F5] dark:hover:bg-zinc-800/60 ${
                        !notif.read ? 'bg-indigo-50/70 dark:bg-indigo-500/8' : ''
                      }`}
                    >
                      <div
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${meta.badgeClass}`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-xs font-medium leading-snug text-[#171719] dark:text-zinc-100">
                            {notif.title}
                          </span>
                          {!notif.read && (
                            <span
                              aria-label="Unread"
                              className="mt-1 h-2 w-2 shrink-0 rounded-full bg-indigo-500 dark:bg-indigo-400"
                            />
                          )}
                        </div>

                        {notif.body && (
                          <p className="mt-0.5 line-clamp-2 text-xs text-[#6B665C] dark:text-zinc-400">
                            {notif.body}
                          </p>
                        )}

                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#8C857A] dark:text-zinc-500">
                          <span className="truncate">{notif.actor_name}</span>
                          <span>·</span>
                          <span className="shrink-0">
                            {formatRelativeTime(notif.created_at)}
                          </span>
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
