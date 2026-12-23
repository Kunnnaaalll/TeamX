import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Kanban,
  Loader2,
  Menu,
  Plus,
  Search,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import {
  TASK_COLUMNS as COLUMNS,
  formatDueDate,
  isDueDateOverdue,
  PRIORITY_BADGES,
} from '../lib/taskUtils'
import UserAvatar from './UserAvatar'

const PRIORITY_FILTER_OPTIONS = [
  { id: 'all', label: 'All' },
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low' },
]

function NewTaskModal({ workspaceId, members = [], onClose, onCreated }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState('todo')
  const [assigneeName, setAssigneeName] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!title.trim() || !workspaceId) return
    setError('')
    setSubmitting(true)

    try {
      const res = await axios.post(`/api/workspaces/${workspaceId}/tasks`, {
        title: title.trim(),
        description: description.trim() || null,
        status,
        assignee_name: assigneeName.trim() || null,
        due_date: dueDate || null,
      })
      onCreated(res.data)
      onClose()
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to create task.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 backdrop-blur-xs dark:bg-black/70">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-task-modal-title"
        className="w-full max-w-md rounded-2xl border border-[#E8E3D9] bg-[#FDFCF9] p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="new-task-modal-title" className="text-base font-semibold text-[#171719] dark:text-zinc-100">
              New Task
            </h2>
            <p className="mt-1 text-xs text-[#6B665C] dark:text-zinc-400">
              Add a task to your workspace board.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="task-title" className="block text-xs font-medium text-[#27272A] dark:text-zinc-300">
              Title
            </label>
            <input
              id="task-title"
              type="text"
              required
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Finalize onboarding flow"
              className="mt-1.5 w-full rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#171719] placeholder-[#8A8378] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500"
            />
          </div>

          <div>
            <label htmlFor="task-description" className="block text-xs font-medium text-[#27272A] dark:text-zinc-300">
              Description
            </label>
            <textarea
              id="task-description"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional details or acceptance criteria..."
              className="mt-1.5 w-full resize-none rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#171719] placeholder-[#8A8378] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="task-status" className="block text-xs font-medium text-[#27272A] dark:text-zinc-300">
                Status
              </label>
              <select
                id="task-status"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] px-3 py-2 text-sm text-[#171719] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
              >
                {COLUMNS.map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="task-due-date" className="block text-xs font-medium text-[#27272A] dark:text-zinc-300">
                Due Date
              </label>
              <input
                id="task-due-date"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] px-3 py-2 text-sm text-[#171719] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>
          </div>

          <div>
            <label htmlFor="task-assignee" className="block text-xs font-medium text-[#27272A] dark:text-zinc-300">
              Assignee
            </label>
            {members.length > 0 ? (
              <select
                id="task-assignee"
                value={assigneeName}
                onChange={(e) => setAssigneeName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] px-3 py-2 text-sm text-[#171719] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
              >
                <option value="">Unassigned</option>
                {members.map((member) => (
                  <option key={member.id || member.user_id || member.name} value={member.name}>
                    {member.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="task-assignee"
                type="text"
                value={assigneeName}
                onChange={(e) => setAssigneeName(e.target.value)}
                placeholder="e.g. Alex"
                className="mt-1.5 w-full rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#171719] placeholder-[#8A8378] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500"
              />
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#27272A] transition hover:bg-[#EDE8DF] dark:border-zinc-800 dark:bg-transparent dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !title.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-4 py-2 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Create Task
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function TaskBoard({
  workspace,
  members = [],
  highlightedTaskId = null,
  onHighlightConsumed,
  openCreateModal = false,
  onCreateModalConsumed,
  onOpenSidebar,
  onExtractFromNotes,
  refreshKey = 0,
}) {
  const { user } = useAuth()
  const [prevWorkspaceId, setPrevWorkspaceId] = useState(workspace?.id)
  const [prevOpenCreateModal, setPrevOpenCreateModal] = useState(Boolean(openCreateModal))
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(Boolean(workspace?.id))
  const [error, setError] = useState('')
  const [modalOpen, setModalOpen] = useState(() => Boolean(openCreateModal))
  const [draggedTaskId, setDraggedTaskId] = useState(null)
  const [dragOverColumn, setDragOverColumn] = useState(null)
  const [activeHighlightTaskId, setActiveHighlightTaskId] = useState(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [assigneeFilter, setAssigneeFilter] = useState('all')
  const [priorityFilter, setPriorityFilter] = useState('all')
  const boardRef = useRef(null)

  if (workspace?.id !== prevWorkspaceId) {
    setPrevWorkspaceId(workspace?.id)
    setTasks([])
    setError('')
    setLoading(Boolean(workspace?.id))
    setSearchQuery('')
    setAssigneeFilter('all')
    setPriorityFilter('all')
  }

  if (Boolean(openCreateModal) !== prevOpenCreateModal) {
    setPrevOpenCreateModal(Boolean(openCreateModal))
    if (openCreateModal) {
      setModalOpen(true)
    }
  }

  useEffect(() => {
    if (!workspace?.id) return

    let active = true

    axios
      .get(`/api/workspaces/${workspace.id}/tasks`)
      .then((res) => {
        if (!active) return
        setTasks(Array.isArray(res.data) ? res.data : [])
      })
      .catch((err) => {
        if (!active) return
        setError(err.response?.data?.detail || 'Failed to load tasks.')
      })
      .finally(() => {
        if (!active) return
        setLoading(false)
      })

    return () => {
      active = false
    }
  }, [workspace?.id, refreshKey])

  useEffect(() => {
    if (loading || !highlightedTaskId) return
    const targetId = String(highlightedTaskId)
    const timer = setTimeout(() => {
      const card = boardRef.current?.querySelector(
        `[data-task-id="${CSS.escape(targetId)}"]`,
      )
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
        setActiveHighlightTaskId(targetId)
      }
      onHighlightConsumed?.()
    }, 60)
    return () => clearTimeout(timer)
  }, [loading, highlightedTaskId, tasks.length, onHighlightConsumed])

  useEffect(() => {
    if (!activeHighlightTaskId) return
    const timer = setTimeout(() => setActiveHighlightTaskId(null), 2600)
    return () => clearTimeout(timer)
  }, [activeHighlightTaskId])

  const handleTaskCreated = (newTask) => {
    setTasks((prev) => [newTask, ...prev])
  }

  const handleStatusChange = async (taskId, nextStatus) => {
    const target = tasks.find((t) => t._id === taskId)
    if (!target || target.status === nextStatus) return

    const previousTasks = tasks
    setError('')
    setTasks((prev) =>
      prev.map((t) => (t._id === taskId ? { ...t, status: nextStatus } : t)),
    )

    try {
      const res = await axios.patch(`/api/tasks/${taskId}`, { status: nextStatus })
      setTasks((prev) => prev.map((t) => (t._id === taskId ? res.data : t)))
    } catch (err) {
      setTasks(previousTasks)
      setError(err.response?.data?.detail || 'Failed to update task status.')
    }
  }

  const handleAssigneeChange = async (taskId, nextAssigneeName) => {
    const normalized = nextAssigneeName || null
    const target = tasks.find((t) => t._id === taskId)
    if (!target || (target.assignee_name || null) === normalized) return

    const previousTasks = tasks
    setError('')
    setTasks((prev) =>
      prev.map((t) => (t._id === taskId ? { ...t, assignee_name: normalized } : t)),
    )

    try {
      const res = await axios.patch(`/api/tasks/${taskId}`, { assignee_name: normalized })
      setTasks((prev) => prev.map((t) => (t._id === taskId ? res.data : t)))
    } catch (err) {
      setTasks(previousTasks)
      setError(err.response?.data?.detail || 'Failed to update task assignee.')
    }
  }

  const handleDeleteTask = async (taskId) => {
    const previousTasks = tasks
    setError('')
    setTasks((prev) => prev.filter((t) => t._id !== taskId))

    try {
      await axios.delete(`/api/tasks/${taskId}`)
    } catch (err) {
      setTasks(previousTasks)
      setError(err.response?.data?.detail || 'Failed to delete task.')
    }
  }

  const handleDragStart = (e, taskId) => {
    setDraggedTaskId(taskId)
    e.dataTransfer.setData('text/plain', taskId)
    e.dataTransfer.effectAllowed = 'move'
  }

  const handleDragEnd = () => {
    setDraggedTaskId(null)
    setDragOverColumn(null)
  }

  const handleDropOnColumn = (e, columnId) => {
    e.preventDefault()
    const droppedId = e.dataTransfer.getData('text/plain') || draggedTaskId
    setDragOverColumn(null)
    setDraggedTaskId(null)
    if (droppedId) {
      handleStatusChange(droppedId, columnId)
    }
  }

  const normalizedSearch = searchQuery.trim().toLowerCase()
  const myNameLower = (user?.name || '').trim().toLowerCase()
  const myIdStr = user?.id ? String(user.id) : ''
  const hasActiveFilters =
    Boolean(normalizedSearch) || assigneeFilter !== 'all' || priorityFilter !== 'all'

  const filteredTasks = tasks.filter((task) => {
    if (normalizedSearch) {
      const titleMatch = (task.title || '').toLowerCase().includes(normalizedSearch)
      const descMatch = (task.description || '').toLowerCase().includes(normalizedSearch)
      if (!titleMatch && !descMatch) return false
    }

    if (assigneeFilter === 'me') {
      const assigneeLower = (task.assignee_name || '').trim().toLowerCase()
      const assigneeIdStr = task.assignee_id ? String(task.assignee_id) : ''
      const matchesMe =
        (myIdStr && assigneeIdStr && assigneeIdStr === myIdStr) ||
        (myNameLower && assigneeLower && assigneeLower === myNameLower)
      if (!matchesMe) return false
    } else if (assigneeFilter === 'unassigned') {
      if (task.assignee_name || task.assignee_id) return false
    } else if (assigneeFilter !== 'all') {
      if ((task.assignee_name || '').trim().toLowerCase() !== assigneeFilter.toLowerCase()) {
        return false
      }
    }

    if (priorityFilter !== 'all') {
      const taskPriority = (task.priority || 'medium').toLowerCase()
      if (taskPriority !== priorityFilter) return false
    }

    return true
  })

  const sortedMembers = [...(members || [])].sort((a, b) =>
    (a.name || '').localeCompare(b.name || ''),
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F7F5F0] dark:bg-zinc-950">
      {/* Header */}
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
            <Kanban className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <h1 className="truncate text-sm font-semibold text-[#171719] dark:text-zinc-100">
              Task Board
            </h1>
            {workspace?.name && (
              <span className="hidden rounded-full border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-0.5 text-[11px] text-[#57534E] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 sm:inline">
                {workspace.name}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {onExtractFromNotes && (
            <button
              type="button"
              onClick={onExtractFromNotes}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#27272A] shadow-2xs transition hover:border-indigo-300 hover:bg-[#FAF8F5] hover:text-indigo-700 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-200 dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900 dark:hover:text-indigo-300"
            >
              <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              <span className="hidden sm:inline">Extract from Notes</span>
              <span className="sm:hidden">Extract</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#171719] px-3.5 py-1.5 text-xs font-medium text-[#F7F5F0] shadow-xs transition hover:bg-[#27272A] dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
          >
            <Plus className="h-3.5 w-3.5" />
            New Task
          </button>
        </div>
      </header>

      {/* Compact Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[#E8E3D9] bg-[#FDFCF9]/65 px-4 py-2.5 dark:border-white/[0.06] dark:bg-zinc-950/80 md:px-6">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {/* Search Input */}
          <div className="relative min-w-[180px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#8A8378] dark:text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter tasks..."
              aria-label="Filter tasks by title or description"
              className="w-full rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] py-1.5 pr-7 pl-8 text-xs text-[#171719] placeholder-[#8A8378] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-100 dark:placeholder-zinc-500 dark:focus:border-indigo-500/70 dark:focus:bg-zinc-900"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear task search"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-[#8A8378] hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          {/* Assignee Filter */}
          <select
            aria-label="Filter by assignee"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
            className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#27272A] outline-none transition hover:border-[#D8D1C5] focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-200 dark:hover:border-white/[0.15] dark:focus:border-indigo-500/70"
          >
            <option value="all">All assignees</option>
            <option value="me">Assigned to me</option>
            <option value="unassigned">Unassigned</option>
            {sortedMembers.map((member) => (
              <option key={member.id || member.user_id || member.name} value={member.name}>
                {member.name}
              </option>
            ))}
          </select>

          {/* Priority Filter Pills */}
          <div
            role="group"
            aria-label="Filter by priority"
            className="inline-flex items-center rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] p-0.5 dark:border-white/[0.08] dark:bg-zinc-900/70"
          >
            {PRIORITY_FILTER_OPTIONS.map((opt) => {
              const isSelected = priorityFilter === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPriorityFilter(opt.id)}
                  aria-pressed={isSelected}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
                    isSelected
                      ? 'bg-[#171719] text-[#F7F5F0] dark:bg-indigo-500/20 dark:text-indigo-200 dark:ring-1 dark:ring-inset dark:ring-indigo-500/30'
                      : 'text-[#57534E] hover:text-[#171719] dark:text-zinc-400 dark:hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        {hasActiveFilters && (
          <div className="flex shrink-0 items-center gap-2 text-xs">
            <span className="tabular-nums text-[#57534E] dark:text-zinc-400">
              Showing {filteredTasks.length} of {tasks.length}
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('')
                setAssigneeFilter('all')
                setPriorityFilter('all')
              }}
              className="inline-flex items-center gap-1 rounded-md border border-[#E8E3D9] bg-[#FFFFFF] px-2 py-1 text-[11px] font-medium text-[#27272A] transition hover:border-[#D8D1C5] hover:text-[#171719] dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-white/[0.16] dark:hover:text-zinc-100"
            >
              <X className="h-3 w-3" />
              Clear filters
            </button>
          </div>
        )}
      </div>

      {/* Error Banner */}
      {error && (
        <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 md:mx-6">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError('')}
            aria-label="Dismiss error"
            className="rounded p-0.5 text-red-600 hover:bg-red-100 dark:text-red-300/80 dark:hover:bg-red-900/40 dark:hover:text-red-200"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Kanban Board */}
      <div ref={boardRef} className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-[#6B665C] dark:text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading tasks...
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {COLUMNS.map((col, colIndex) => {
              const columnTasks = filteredTasks.filter((t) => t.status === col.id)
              const isDragTarget = dragOverColumn === col.id
              const prevCol = colIndex > 0 ? COLUMNS[colIndex - 1] : null
              const nextCol = colIndex < COLUMNS.length - 1 ? COLUMNS[colIndex + 1] : null

              return (
                <section
                  key={col.id}
                  aria-label={col.label}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (dragOverColumn !== col.id) setDragOverColumn(col.id)
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget)) {
                      setDragOverColumn((prev) => (prev === col.id ? null : prev))
                    }
                  }}
                  onDrop={(e) => handleDropOnColumn(e, col.id)}
                  className={`flex min-h-[260px] flex-col rounded-2xl border p-3 transition ${
                    isDragTarget
                      ? 'border-indigo-400 bg-indigo-50/70 ring-1 ring-indigo-300 dark:border-indigo-500/60 dark:bg-indigo-500/5 dark:ring-indigo-500/30'
                      : 'border-[#E8E3D9] bg-[#F2EFE9]/80 dark:border-white/[0.07] dark:bg-zinc-900/35'
                  }`}
                >
                  {/* Column Header */}
                  <div className="mb-3 flex items-center justify-between border-b border-[#E8E3D9] px-1 pb-2.5 dark:border-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${col.dotClass}`} />
                      <h2 className="text-xs font-semibold uppercase tracking-wider text-[#27272A] dark:text-zinc-200">
                        {col.label}
                      </h2>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium tabular-nums ${col.badgeClass}`}
                    >
                      {columnTasks.length}
                    </span>
                  </div>

                  {/* Cards */}
                  {columnTasks.length === 0 ? (
                    <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[#D8D1C5] p-6 text-center text-xs text-[#8A8378] dark:border-white/[0.08] dark:text-zinc-500">
                      {hasActiveFilters
                        ? `No matching tasks in ${col.label}`
                        : `No tasks in ${col.label}`}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {columnTasks.map((task) => {
                        const overdue =
                          task.status !== 'done' && isDueDateOverdue(task.due_date)
                        const matchedMember = task.assignee_name
                          ? members.find((m) => m.name === task.assignee_name) || null
                          : null

                        return (
                        <article
                          key={task._id}
                          data-task-id={task._id}
                          draggable
                          onDragStart={(e) => handleDragStart(e, task._id)}
                          onDragEnd={handleDragEnd}
                          className={`group rounded-xl border p-3.5 shadow-2xs transition ${
                            activeHighlightTaskId === String(task._id)
                              ? 'border-indigo-400 bg-indigo-50 ring-2 ring-indigo-500/40 dark:bg-indigo-950/35 dark:ring-indigo-500/50'
                              : 'border-[#E8E3D9] bg-[#FFFFFF] hover:-translate-y-0.5 hover:border-[#D8D1C5] dark:border-white/[0.08] dark:bg-zinc-900/80 dark:hover:border-white/[0.16] dark:hover:bg-zinc-900'
                          } ${
                            draggedTaskId === task._id ? 'opacity-50' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="text-sm font-medium leading-snug text-[#171719] dark:text-zinc-100">
                              {task.title}
                            </h3>
                            <button
                              type="button"
                              onClick={() => handleDeleteTask(task._id)}
                              title="Delete task"
                              aria-label={`Delete ${task.title}`}
                              className="shrink-0 rounded-md p-1 text-[#8A8378] transition hover:bg-red-50 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-red-500/10 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          {task.description && (
                            <p className="mt-1.5 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed text-[#57534E] dark:text-zinc-400">
                              {task.description}
                            </p>
                          )}

                          {(task.priority || task.assignee_name || task.due_date || members.length > 0) && (
                            <div className="mt-3 flex flex-wrap items-center gap-1.5">
                              {task.priority && PRIORITY_BADGES[task.priority] && (
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider ${PRIORITY_BADGES[task.priority]}`}
                                >
                                  {task.priority}
                                </span>
                              )}
                              {members.length > 0 ? (
                                <label className="inline-flex items-center gap-1.5 rounded-md border border-[#E8E3D9] bg-[#FAF8F5] px-1.5 py-0.5 text-[11px] text-[#27272A] transition hover:border-[#D8D1C5] dark:border-white/[0.08] dark:bg-zinc-950/70 dark:text-zinc-300 dark:hover:border-white/[0.16]">
                                  {task.assignee_name ? (
                                    <UserAvatar
                                      user={matchedMember || { name: task.assignee_name }}
                                      size="xs"
                                      className="scale-75 -ml-1"
                                    />
                                  ) : (
                                    <User className="h-3 w-3 shrink-0 text-[#8A8378] dark:text-zinc-500" />
                                  )}
                                  <select
                                    aria-label={`Assignee for ${task.title}`}
                                    value={task.assignee_name || ''}
                                    onChange={(e) =>
                                      handleAssigneeChange(task._id, e.target.value)
                                    }
                                    className="max-w-[115px] truncate bg-transparent text-[11px] text-[#27272A] outline-none dark:text-zinc-300"
                                  >
                                    <option value="">Unassigned</option>
                                    {task.assignee_name &&
                                      !members.some((m) => m.name === task.assignee_name) && (
                                        <option value={task.assignee_name}>
                                          {task.assignee_name}
                                        </option>
                                      )}
                                    {members.map((member) => (
                                      <option
                                        key={member.id || member.user_id || member.name}
                                        value={member.name}
                                      >
                                        {member.name}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              ) : (
                                task.assignee_name && (
                                  <span className="inline-flex items-center gap-1.5 rounded-md border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-0.5 text-[11px] text-[#27272A] dark:border-white/[0.08] dark:bg-zinc-950/70 dark:text-zinc-300">
                                    <UserAvatar
                                      user={{ name: task.assignee_name }}
                                      size="xs"
                                      className="scale-75 -ml-1"
                                    />
                                    {task.assignee_name}
                                  </span>
                                )
                              )}
                              {task.due_date && (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                    overdue
                                      ? 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/35 dark:bg-rose-500/15 dark:text-rose-300'
                                      : 'border-[#E8E3D9] bg-[#FAF8F5] text-[#57534E] dark:border-white/[0.08] dark:bg-zinc-950/70 dark:text-zinc-400'
                                  }`}
                                >
                                  <Calendar
                                    className={`h-3 w-3 ${overdue ? 'text-rose-600 dark:text-rose-400' : 'text-[#8A8378] dark:text-zinc-500'}`}
                                  />
                                  {overdue ? `Overdue · ${formatDueDate(task.due_date)}` : formatDueDate(task.due_date)}
                                </span>
                              )}
                            </div>
                          )}

                          {/* Quick Status Switcher */}
                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#E8E3D9] pt-2.5 dark:border-white/[0.06]">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={!prevCol}
                                onClick={() => prevCol && handleStatusChange(task._id, prevCol.id)}
                                title={prevCol ? `Move to ${prevCol.label}` : undefined}
                                aria-label={
                                  prevCol ? `Move ${task.title} to ${prevCol.label}` : 'Move left'
                                }
                                className="rounded-md border border-[#E8E3D9] bg-[#FAF8F5] p-1 text-[#57534E] transition hover:border-[#D8D1C5] hover:text-[#171719] disabled:cursor-not-allowed disabled:opacity-30 dark:border-white/[0.08] dark:bg-zinc-950/70 dark:text-zinc-400 dark:hover:border-white/[0.16] dark:hover:text-zinc-200"
                              >
                                <ChevronLeft className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={!nextCol}
                                onClick={() => nextCol && handleStatusChange(task._id, nextCol.id)}
                                title={nextCol ? `Move to ${nextCol.label}` : undefined}
                                aria-label={
                                  nextCol ? `Move ${task.title} to ${nextCol.label}` : 'Move right'
                                }
                                className="rounded-md border border-[#E8E3D9] bg-[#FAF8F5] p-1 text-[#57534E] transition hover:border-[#D8D1C5] hover:text-[#171719] disabled:cursor-not-allowed disabled:opacity-30 dark:border-white/[0.08] dark:bg-zinc-950/70 dark:text-zinc-400 dark:hover:border-white/[0.16] dark:hover:text-zinc-200"
                              >
                                <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            </div>

                            <select
                              aria-label={`Status for ${task.title}`}
                              value={task.status}
                              onChange={(e) => handleStatusChange(task._id, e.target.value)}
                              className="rounded-md border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-1 text-[11px] font-medium text-[#27272A] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950/80 dark:text-zinc-300"
                            >
                              {COLUMNS.map((opt) => (
                                <option key={opt.id} value={opt.id}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        </article>
                      )})}
                    </div>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </div>

      {modalOpen && (
        <NewTaskModal
          workspaceId={workspace?.id}
          members={members}
          onClose={() => {
            setModalOpen(false)
            onCreateModalConsumed?.()
          }}
          onCreated={handleTaskCreated}
        />
      )}
    </div>
  )
}
