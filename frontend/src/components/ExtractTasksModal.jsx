import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  Calendar,
  CheckSquare,
  ListTodo,
  Loader2,
  Quote,
  Sparkles,
  User,
  X,
} from 'lucide-react'

const REQUEST_TIMEOUT_MS = 25000
const MAX_BULK_TASKS = 25

function matchAssigneeId(assigneeHint, members) {
  if (!assigneeHint || !Array.isArray(members) || members.length === 0) return ''
  const target = assigneeHint.trim().toLowerCase()
  if (!target) return ''
  const exact = members.find((m) => m.name?.trim().toLowerCase() === target)
  if (exact) return exact.id
  const partial = members.find(
    (m) =>
      m.name?.trim().toLowerCase().includes(target) ||
      target.includes(m.name?.trim().toLowerCase() || ''),
  )
  return partial ? partial.id : ''
}

function normalizeExtractedTasks(rawTasks, members) {
  if (!Array.isArray(rawTasks)) return []
  return rawTasks.map((t, idx) => ({
    localId: `${Date.now()}-${idx}`,
    selected: true,
    title: String(t.title || '').slice(0, 80),
    description: String(t.description || ''),
    priority: ['low', 'medium', 'high'].includes(t.priority) ? t.priority : 'medium',
    status: 'todo',
    assignee_id: matchAssigneeId(t.assignee_hint, members),
    assignee_hint: t.assignee_hint || null,
    due_date_hint: t.due_date_hint || null,
    source_quote: t.source_quote || '',
  }))
}

function ExtractTasksDialog({ workspace, members, initialTarget, onClose, onTasksCreated }) {
  const sourceType = initialTarget?.source_type || 'text'
  const sourceId = initialTarget?.source_id || null
  const sourceLabel =
    initialTarget?.source_label || (sourceType === 'text' ? 'Meeting Notes' : 'Workspace Source')

  const shouldAutoExtract =
    sourceType !== 'text' || Boolean((initialTarget?.content || '').trim())

  const [notesText, setNotesText] = useState(initialTarget?.content || '')
  const [items, setItems] = useState([])
  const [extracting, setExtracting] = useState(shouldAutoExtract)
  const [hasExtracted, setHasExtracted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const abortRef = useRef(null)
  const textareaRef = useRef(null)
  const membersRef = useRef(members)

  useEffect(() => {
    membersRef.current = members
  }, [members])

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      abortRef.current?.abort()
    }
  }, [onClose])

  const executeExtraction = async (contentValue) => {
    if (!workspace?.id) {
      setError('No active workspace selected.')
      setExtracting(false)
      return
    }

    if (sourceType === 'text' && !String(contentValue || '').trim()) {
      setError('Paste some meeting notes or action items to extract tasks.')
      return
    }

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    let timedOut = false
    const timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, REQUEST_TIMEOUT_MS)

    setExtracting(true)
    setError('')

    try {
      const res = await axios.post(
        `/api/workspaces/${workspace.id}/ai/extract-tasks`,
        {
          source_type: sourceType,
          source_id: sourceId,
          content: sourceType === 'text' ? String(contentValue || '').trim() : contentValue ?? null,
        },
        { signal: controller.signal },
      )
      setItems(normalizeExtractedTasks(res.data?.tasks, membersRef.current))
      setHasExtracted(true)
    } catch (err) {
      if (timedOut) {
        setError('Request timed out — check the backend terminal for errors.')
      } else if (
        axios.isCancel(err) ||
        err.name === 'CanceledError' ||
        err.name === 'AbortError'
      ) {
        return
      } else {
        setError(err.response?.data?.detail || err.message || 'Failed to extract tasks.')
      }
    } finally {
      clearTimeout(timeoutId)
      if (abortRef.current === controller) {
        abortRef.current = null
      }
      setExtracting(false)
    }
  }

  // Auto-run extraction when opened for a channel, doc, or pre-filled text
  useEffect(() => {
    if (!shouldAutoExtract) {
      textareaRef.current?.focus()
      return
    }
    if (!workspace?.id) return

    const controller = new AbortController()
    abortRef.current = controller

    let active = true
    let timedOut = false
    const timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, REQUEST_TIMEOUT_MS)

    const initialContent = initialTarget?.content ?? null
    axios
      .post(
        `/api/workspaces/${workspace.id}/ai/extract-tasks`,
        {
          source_type: sourceType,
          source_id: sourceId,
          content:
            sourceType === 'text'
              ? String(initialContent || '').trim()
              : initialContent,
        },
        { signal: controller.signal },
      )
      .then((res) => {
        if (!active) return
        setItems(normalizeExtractedTasks(res.data?.tasks, membersRef.current))
        setHasExtracted(true)
      })
      .catch((err) => {
        if (!active) return
        if (timedOut) {
          setError('Request timed out — check the backend terminal for errors.')
        } else if (
          axios.isCancel(err) ||
          err.name === 'CanceledError' ||
          err.name === 'AbortError'
        ) {
          return
        } else {
          setError(err.response?.data?.detail || err.message || 'Failed to extract tasks.')
        }
      })
      .finally(() => {
        clearTimeout(timeoutId)
        if (abortRef.current === controller) {
          abortRef.current = null
        }
        if (active) {
          setExtracting(false)
        }
      })

    return () => {
      active = false
      clearTimeout(timeoutId)
      controller.abort()
    }
  }, [shouldAutoExtract, workspace?.id, sourceType, sourceId, initialTarget?.content])

  const selectedItems = items.filter((item) => item.selected)
  const selectedCount = selectedItems.length
  const overLimit = selectedCount > MAX_BULK_TASKS
  const allSelected = items.length > 0 && selectedCount === items.length

  const toggleSelectAll = () => {
    const nextVal = !allSelected
    setItems((prev) => prev.map((item) => ({ ...item, selected: nextVal })))
  }

  const updateItem = (localId, patch) => {
    setItems((prev) =>
      prev.map((item) => (item.localId === localId ? { ...item, ...patch } : item)),
    )
  }

  const removeItem = (localId) => {
    setItems((prev) => prev.filter((item) => item.localId !== localId))
  }

  const handleBulkSave = async () => {
    if (!workspace?.id || selectedCount === 0 || overLimit || saving) return

    const invalidTitle = selectedItems.some((item) => !item.title.trim())
    if (invalidTitle) {
      setError('Every selected task must have a non-empty title.')
      return
    }

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    let timedOut = false
    const timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, REQUEST_TIMEOUT_MS)

    setSaving(true)
    setError('')

    const payloadTasks = selectedItems.map((item) => {
      let desc = (item.description || '').trim()
      if (item.due_date_hint) {
        const hint = item.due_date_hint.trim()
        if (hint && !desc.toLowerCase().includes(hint.toLowerCase())) {
          desc = desc ? `${desc}\n\nDue: ${hint}` : `Due: ${hint}`
        }
      }
      return {
        title: item.title.trim(),
        description: desc,
        priority: item.priority || 'medium',
        status: item.status || 'todo',
        assignee_id: item.assignee_id || null,
      }
    })

    try {
      const res = await axios.post(
        `/api/workspaces/${workspace.id}/tasks/bulk`,
        { tasks: payloadTasks },
        { signal: controller.signal },
      )
      const created = Array.isArray(res.data?.created) ? res.data.created : []
      const count = Number(res.data?.count ?? created.length)
      onTasksCreated?.(count, created)
      onClose()
    } catch (err) {
      if (timedOut) {
        setError('Request timed out — check the backend terminal for errors.')
      } else if (
        axios.isCancel(err) ||
        err.name === 'CanceledError' ||
        err.name === 'AbortError'
      ) {
        return
      } else {
        setError(err.response?.data?.detail || err.message || 'Failed to save tasks to board.')
      }
    } finally {
      clearTimeout(timeoutId)
      if (abortRef.current === controller) {
        abortRef.current = null
      }
      setSaving(false)
    }
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-6 backdrop-blur-xs dark:bg-black/75"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Extract Tasks"
        className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E8E3D9] bg-[#FDFCF9] shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E8E3D9] px-5 py-4 dark:border-zinc-800/90">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200 dark:bg-indigo-600/20 dark:text-indigo-400 dark:ring-0">
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-[#171719] dark:text-zinc-100">
                Extract Tasks from {sourceLabel}
              </h2>
              <p className="truncate text-xs text-[#57534E] dark:text-zinc-400">
                Review, edit, and add AI-detected action items directly to your Kanban board.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {error && (
            <div className="mb-4 flex items-start justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <span className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </span>
              <button
                type="button"
                onClick={() => setError('')}
                aria-label="Dismiss error"
                className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Text paste mode before extraction (or when editing notes) */}
          {sourceType === 'text' && !hasExtracted && !extracting && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                executeExtraction(notesText)
              }}
              className="space-y-3"
            >
              <label
                htmlFor="extract-notes-input"
                className="block text-xs font-medium text-[#27272A] dark:text-zinc-300"
              >
                Meeting notes or action text
              </label>
              <textarea
                id="extract-notes-input"
                ref={textareaRef}
                rows={7}
                value={notesText}
                onChange={(e) => setNotesText(e.target.value)}
                placeholder="Paste meeting notes, sprint retro points, or Slack threads here..."
                className="w-full resize-y rounded-xl border border-[#D8D1C5] bg-[#FFFFFF] p-3.5 text-sm text-[#171719] placeholder-[#8A8378] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/30 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500 dark:focus:border-indigo-500/70"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={!notesText.trim() || extracting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-4 py-2 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Extract Tasks
                </button>
              </div>
            </form>
          )}

          {/* Loading state */}
          {extracting && (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-600 dark:text-indigo-400" />
              <p className="mt-3 text-sm font-medium text-[#171719] dark:text-zinc-200">
                Analyzing {sourceLabel} for action items...
              </p>
              <p className="mt-1 text-xs text-[#6B665C] dark:text-zinc-500">
                Detecting tasks, priorities, assignees, and due dates.
              </p>
            </div>
          )}

          {/* Empty state */}
          {!extracting && hasExtracted && items.length === 0 && (
            <div className="rounded-xl border border-dashed border-[#D8D1C5] bg-[#FAF8F5] px-6 py-12 text-center dark:border-zinc-800 dark:bg-zinc-950/40">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#EDE8DF] text-[#57534E] dark:bg-zinc-800 dark:text-zinc-400">
                <ListTodo className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-medium text-[#171719] dark:text-zinc-200">
                No concrete action items found in this source.
              </p>
              {sourceType === 'text' && (
                <button
                  type="button"
                  onClick={() => {
                    setHasExtracted(false)
                    setError('')
                  }}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#27272A] hover:bg-[#FAF8F5] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                >
                  Edit Notes
                </button>
              )}
            </div>
          )}

          {/* Preview List */}
          {!extracting && items.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={toggleSelectAll}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-[#D8D1C5] hover:bg-[#FAF8F5] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
                  >
                    <CheckSquare className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                    {allSelected ? 'Clear' : 'Select all'}
                  </button>
                  <span className="text-xs text-[#57534E] dark:text-zinc-400">
                    <span className="font-semibold text-[#171719] dark:text-zinc-200">
                      {selectedCount}
                    </span>{' '}
                    of {items.length} selected
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {overLimit && (
                    <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                      Max {MAX_BULK_TASKS} tasks per save
                    </span>
                  )}
                  {sourceType === 'text' && (
                    <button
                      type="button"
                      onClick={() => {
                        setHasExtracted(false)
                        setItems([])
                        setError('')
                      }}
                      className="text-xs text-[#57534E] underline-offset-2 hover:text-[#171719] hover:underline dark:text-zinc-400 dark:hover:text-zinc-200"
                    >
                      Edit Notes
                    </button>
                  )}
                </div>
              </div>

              {items.map((item) => (
                <div
                  key={item.localId}
                  className={`rounded-xl border p-3.5 transition ${
                    item.selected
                      ? 'border-[#E8E3D9] bg-[#FFFFFF] shadow-2xs dark:border-zinc-700/80 dark:bg-zinc-950/80'
                      : 'border-[#E8E3D9] bg-[#F2EFE9]/60 opacity-65 dark:border-zinc-800/60 dark:bg-zinc-950/30 dark:opacity-60'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={item.selected}
                      onChange={(e) => updateItem(item.localId, { selected: e.target.checked })}
                      aria-label={`Select task ${item.title}`}
                      className="mt-2 h-4 w-4 shrink-0 cursor-pointer rounded border-[#D8D1C5] bg-[#FFFFFF] accent-indigo-600 dark:border-zinc-700 dark:bg-zinc-900"
                    />

                    <div className="min-w-0 flex-1 space-y-2.5">
                      <div className="flex items-start gap-2">
                        <input
                          type="text"
                          value={item.title}
                          maxLength={200}
                          onChange={(e) => updateItem(item.localId, { title: e.target.value })}
                          placeholder="Task title"
                          aria-label="Task title"
                          className="min-w-0 flex-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1.5 text-sm font-medium text-[#171719] placeholder-[#8A8378] outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-100 dark:placeholder-zinc-500 dark:focus:border-indigo-500/70"
                        />
                        <button
                          type="button"
                          onClick={() => removeItem(item.localId)}
                          title="Remove task"
                          aria-label={`Remove ${item.title || 'task'}`}
                          className="shrink-0 rounded-lg p-1.5 text-[#8A8378] transition hover:bg-red-50 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-red-500/10 dark:hover:text-red-400"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      </div>

                      <textarea
                        rows={2}
                        value={item.description}
                        onChange={(e) => updateItem(item.localId, { description: e.target.value })}
                        placeholder="Optional description..."
                        aria-label="Task description"
                        className="w-full resize-none rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1.5 text-xs text-[#27272A] placeholder-[#8A8378] outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300 dark:placeholder-zinc-500 dark:focus:border-indigo-500/70"
                      />

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label="Priority"
                          value={item.priority}
                          onChange={(e) => updateItem(item.localId, { priority: e.target.value })}
                          className="rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-1 text-xs text-[#27272A] outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                        >
                          <option value="low">Low priority</option>
                          <option value="medium">Medium priority</option>
                          <option value="high">High priority</option>
                        </select>

                        <select
                          aria-label="Status"
                          value={item.status}
                          onChange={(e) => updateItem(item.localId, { status: e.target.value })}
                          className="rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-1 text-xs text-[#27272A] outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                        >
                          <option value="todo">To Do</option>
                          <option value="in_progress">In Progress</option>
                          <option value="done">Done</option>
                        </select>

                        {Array.isArray(members) && members.length > 0 && (
                          <select
                            aria-label="Assignee"
                            value={item.assignee_id}
                            onChange={(e) =>
                              updateItem(item.localId, { assignee_id: e.target.value })
                            }
                            className="rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-1 text-xs text-[#27272A] outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                          >
                            <option value="">Unassigned</option>
                            {members.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        )}

                        {item.assignee_hint && !item.assignee_id && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-0.5 text-[11px] text-[#27272A] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
                            <User className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
                            Assignee hint: {item.assignee_hint}
                          </span>
                        )}

                        {item.due_date_hint && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-0.5 text-[11px] text-[#27272A] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
                            <Calendar className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                            {item.due_date_hint}
                          </span>
                        )}
                      </div>

                      {item.source_quote && (
                        <div className="flex items-start gap-1.5 rounded-lg bg-[#F2EFE9] px-2.5 py-1.5 text-[11px] text-[#57534E] dark:bg-zinc-900/50 dark:text-zinc-500">
                          <Quote className="mt-0.5 h-3 w-3 shrink-0 text-[#8A8378] dark:text-zinc-600" />
                          <span className="italic">&ldquo;{item.source_quote}&rdquo;</span>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 border-t border-[#E8E3D9] bg-[#F7F5F0] px-5 py-3 dark:border-zinc-800/90 dark:bg-zinc-950/60">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3.5 py-1.5 text-xs font-medium text-[#27272A] transition hover:bg-[#EDE8DF] dark:border-zinc-800 dark:bg-transparent dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Cancel
          </button>

          <button
            type="button"
            onClick={handleBulkSave}
            disabled={extracting || saving || selectedCount === 0 || overLimit}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-4 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
          >
            {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {`Add ${selectedCount} ${selectedCount === 1 ? 'Task' : 'Tasks'} to Board`}
          </button>
        </div>
      </div>
    </div>
  )
}

export default function ExtractTasksModal({
  open,
  workspace,
  members = [],
  initialTarget,
  onClose,
  onTasksCreated,
}) {
  if (!open || !workspace) return null
  const dialogKey = `${workspace.id}-${initialTarget?.source_type || 'text'}-${initialTarget?.source_id || 'none'}`
  return (
    <ExtractTasksDialog
      key={dialogKey}
      workspace={workspace}
      members={members}
      initialTarget={initialTarget}
      onClose={onClose}
      onTasksCreated={onTasksCreated}
    />
  )
}
