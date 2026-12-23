import { Sparkles } from 'lucide-react'

export default function MentionAutocomplete({
  open,
  suggestions = [],
  activeIndex = 0,
  onSelect,
  onHoverIndex,
}) {
  if (!open || suggestions.length === 0) return null

  return (
    <div
      role="listbox"
      aria-label="Mention suggestions"
      className="mb-2 max-h-56 overflow-y-auto rounded-xl border border-[#E8E3D9] bg-white p-1 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
    >
      {suggestions.map((item, idx) => {
        const isActive = idx === activeIndex
        const initial = item.name?.trim()?.charAt(0)?.toUpperCase() || 'U'

        return (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={isActive}
            onMouseDown={(e) => {
              e.preventDefault()
              onSelect?.(item)
            }}
            onMouseEnter={() => onHoverIndex?.(idx)}
            className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs transition ${
              isActive
                ? 'bg-[#EDE8DF] text-[#171719] ring-1 ring-inset ring-[#DFD8CA] dark:bg-indigo-600/20 dark:text-zinc-100 dark:ring-indigo-500/40'
                : 'text-[#4A463F] hover:bg-[#FAF8F5] dark:text-zinc-300 dark:hover:bg-zinc-800/70'
            }`}
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {item.isAi ? (
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#171719] text-indigo-400 ring-1 ring-[#2B2B30] dark:bg-indigo-600/25 dark:text-indigo-300 dark:ring-indigo-500/40">
                  <Sparkles className="h-3.5 w-3.5" />
                </div>
              ) : (
                <div className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EDE8DF] text-[11px] font-semibold text-[#171719] dark:bg-zinc-800 dark:text-zinc-200">
                  {initial}
                  <span
                    className={`absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full ring-2 ring-white dark:ring-zinc-900 ${
                      item.isOnline ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-zinc-400 dark:bg-zinc-600'
                    }`}
                  />
                </div>
              )}

              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate font-medium text-[#171719] dark:text-zinc-100">@{item.name}</span>
                  {item.isAi ? (
                    <span className="rounded bg-indigo-50 px-1.5 py-0.2 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                      AI
                    </span>
                  ) : (
                    item.role && (
                      <span className="rounded bg-[#EDE8DF] px-1.5 py-0.2 text-[10px] capitalize text-[#6B665C] dark:bg-zinc-800 dark:text-zinc-400">
                        {item.role}
                      </span>
                    )
                  )}
                </div>
                {item.email && (
                  <div className="truncate text-[11px] text-[#6B665C] dark:text-zinc-500">{item.email}</div>
                )}
              </div>
            </div>

            <span className="shrink-0 text-[10px] text-[#8C857A] dark:text-zinc-500">Enter / Tab</span>
          </button>
        )
      })}
    </div>
  )
}
