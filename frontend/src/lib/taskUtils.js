export const PRIORITY_BADGES = {
  high: 'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300',
  medium:
    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  low: 'border-[#E8E3D9] bg-[#F7F5F0] text-[#52525B] dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-400',
}

export const DARK_PRIORITY_BADGES = {
  high: 'border-red-500/30 bg-red-500/15 text-red-300',
  medium: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
  low: 'border-zinc-700 bg-zinc-800/80 text-zinc-400',
}

export const STATUS_BADGES = {
  todo: {
    label: 'To Do',
    badgeClass:
      'border-[#E8E3D9] bg-[#F7F5F0] text-[#52525B] dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300',
  },
  in_progress: {
    label: 'In Progress',
    badgeClass:
      'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300',
  },
  done: {
    label: 'Done',
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
}

export const DARK_STATUS_BADGES = {
  todo: {
    label: 'To Do',
    badgeClass: 'border-zinc-700 bg-zinc-800/80 text-zinc-300',
  },
  in_progress: {
    label: 'In Progress',
    badgeClass: 'border-indigo-500/30 bg-indigo-500/15 text-indigo-300',
  },
  done: {
    label: 'Done',
    badgeClass: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
  },
}

export const TASK_COLUMNS = [
  {
    id: 'todo',
    label: 'To Do',
    dotClass: 'bg-[#857F74] dark:bg-zinc-400',
    badgeClass: 'bg-[#EDE8DF] text-[#27272A] dark:bg-zinc-800 dark:text-zinc-300',
  },
  {
    id: 'in_progress',
    label: 'In Progress',
    dotClass: 'bg-indigo-500 dark:bg-indigo-400',
    badgeClass: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300',
  },
  {
    id: 'done',
    label: 'Done',
    dotClass: 'bg-emerald-500 dark:bg-emerald-400',
    badgeClass: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  },
]

export function formatDueDate(dueDate) {
  if (!dueDate) return ''
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueDate)
  const date = dateOnlyMatch
    ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
    : new Date(dueDate)
  if (Number.isNaN(date.getTime())) return dueDate
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

export function isDueDateOverdue(dueDate) {
  if (!dueDate) return false
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dueDate).trim())
  let targetTime = null
  if (dateOnlyMatch) {
    targetTime = Date.UTC(
      Number(dateOnlyMatch[1]),
      Number(dateOnlyMatch[2]) - 1,
      Number(dateOnlyMatch[3]),
    )
  } else {
    const parsed = new Date(dueDate)
    if (Number.isNaN(parsed.getTime())) return false
    targetTime = Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())
  }
  const now = new Date()
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return targetTime < todayUtc
}
