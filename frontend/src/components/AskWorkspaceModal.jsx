import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  FileText,
  Kanban,
  Loader2,
  MessageSquare,
  Paperclip,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react'

const SOURCE_TYPE_META = {
  message: {
    label: 'Message',
    icon: MessageSquare,
    badgeClass:
      'border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300',
  },
  doc: {
    label: 'Doc',
    icon: FileText,
    badgeClass:
      'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-300',
  },
  task: {
    label: 'Task',
    icon: Kanban,
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300',
  },
  file: {
    label: 'File / PDF',
    icon: Paperclip,
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  },
}

function AnswerWithCitations({ answer, sources, onCitationClick }) {
  const validIndices = new Set(sources.map((s) => s.index))
  const parts = String(answer || '').split(/(\[\d+\])/g)

  return (
    <div className="whitespace-pre-wrap text-sm leading-relaxed text-[#171719] dark:text-zinc-200">
      {parts.map((part, idx) => {
        const match = /^\[(\d+)\]$/.exec(part)
        if (match) {
          const citationIndex = Number(match[1])
          if (validIndices.has(citationIndex)) {
            return (
              <button
                key={`${part}-${idx}`}
                type="button"
                onClick={() => onCitationClick(citationIndex)}
                title={`Jump to source [${citationIndex}]`}
                className="mx-0.5 inline-flex items-center rounded border border-indigo-300 bg-indigo-50 px-1.5 py-0 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-500/20 dark:text-indigo-300 dark:hover:bg-indigo-500/30"
              >
                {part}
              </button>
            )
          }
        }
        return <span key={idx}>{part}</span>
      })}
    </div>
  )
}

function AskWorkspaceDialog({ workspace, channels = [], onClose, onNavigateSource }) {
  const [query, setQuery] = useState('')
  const [mode, setMode] = useState('ask') // 'ask' | 'search'
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [answer, setAnswer] = useState(null)
  const [sources, setSources] = useState([])
  const [hasSearched, setHasSearched] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(null)

  const [syncing, setSyncing] = useState(false)
  const [syncNotice, setSyncNotice] = useState('')
  const [syncError, setSyncError] = useState('')

  const inputRef = useRef(null)
  const sourceCardRefs = useRef({})
  const abortControllerRef = useRef(null)

  useEffect(() => {
    inputRef.current?.focus()
    return () => {
      abortControllerRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const runQuery = async (overrideMode = mode) => {
    const trimmed = query.trim()
    if (!workspace?.id || !trimmed || loading) return

    abortControllerRef.current?.abort()
    const controller = new AbortController()
    abortControllerRef.current = controller

    let timedOut = false
    const timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 20000)

    setLoading(true)
    setError('')
    setHighlightedIndex(null)
    setHasSearched(true)

    try {
      const res = await axios.post(
        `/api/workspaces/${workspace.id}/memory/ask`,
        {
          query: trimmed,
          mode: overrideMode,
        },
        { signal: controller.signal },
      )
      setAnswer(res.data?.answer ?? null)
      setSources(Array.isArray(res.data?.sources) ? res.data.sources : [])
    } catch (err) {
      if (timedOut) {
        setError('Request timed out — check the backend terminal for errors.')
        setAnswer(null)
        setSources([])
      } else if (axios.isCancel(err) || err.name === 'CanceledError' || err.name === 'AbortError') {
        return
      } else {
        setError(err.response?.data?.detail || err.message || 'Failed to query workspace memory.')
        setAnswer(null)
        setSources([])
      }
    } finally {
      clearTimeout(timeoutId)
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
      }
      setLoading(false)
    }
  }

  const handleSubmit = (e) => {
    e.preventDefault()
    runQuery(mode)
  }

  const handleModeChange = (nextMode) => {
    if (nextMode === mode) return
    setMode(nextMode)
    if (query.trim() && hasSearched) {
      runQuery(nextMode)
    }
  }

  const handleCitationClick = (citationIndex) => {
    setHighlightedIndex(citationIndex)
    const node = sourceCardRefs.current[citationIndex]
    node?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  const handleSyncMemory = async () => {
    if (!workspace?.id || syncing) return
    setSyncing(true)
    setSyncNotice('')
    setSyncError('')

    try {
      const res = await axios.post(`/api/workspaces/${workspace.id}/memory/reindex`)
      const count = Number(res.data?.reindexed ?? 0)
      setSyncNotice(count === 1 ? 'Synced 1 item' : `Synced ${count} items`)
    } catch (err) {
      setSyncError(err.response?.data?.detail || 'Failed to sync memory.')
    } finally {
      setSyncing(false)
    }
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-12 pb-6 backdrop-blur-xs dark:bg-black/75 sm:pt-20"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ask Workspace"
        className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E8E3D9] bg-[#FDFCF9] shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        {/* Top Search & Mode Header */}
        <form onSubmit={handleSubmit} className="border-b border-[#E8E3D9] p-4 dark:border-zinc-800/90">
          <div className="flex items-center gap-2.5 rounded-xl border border-[#D8D1C5] bg-[#FFFFFF] px-3 py-2 focus-within:border-indigo-500 focus-within:ring-1 focus-within:ring-indigo-500/30 dark:border-zinc-800 dark:bg-zinc-950 dark:focus-within:border-indigo-500/70">
            {mode === 'ask' ? (
              <Sparkles className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            ) : (
              <Search className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            )}
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Ask a question or search your workspace..."
              aria-label="Ask a question or search your workspace"
              className="min-w-0 flex-1 bg-transparent text-sm text-[#171719] placeholder-[#8A8378] focus:outline-none dark:text-zinc-100 dark:placeholder-zinc-500"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('')
                  inputRef.current?.focus()
                }}
                aria-label="Clear query"
                className="rounded p-1 text-[#8A8378] hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="submit"
              disabled={loading || !query.trim()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#171719] px-3 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
            >
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {mode === 'ask' ? 'Ask' : 'Search'}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-[#E8E3D9] bg-[#F2EFE9] p-0.5 dark:border-zinc-800 dark:bg-zinc-950/80">
              <button
                type="button"
                onClick={() => handleModeChange('ask')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  mode === 'ask'
                    ? 'bg-[#FFFFFF] text-indigo-700 shadow-2xs ring-1 ring-[#E8E3D9] dark:bg-indigo-600/20 dark:text-indigo-300 dark:shadow-none dark:ring-inset dark:ring-indigo-500/30'
                    : 'text-[#57534E] hover:text-[#171719] dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                <Sparkles className="h-3 w-3" />
                Ask AI
              </button>
              <button
                type="button"
                onClick={() => handleModeChange('search')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  mode === 'search'
                    ? 'bg-[#FFFFFF] text-indigo-700 shadow-2xs ring-1 ring-[#E8E3D9] dark:bg-indigo-600/20 dark:text-indigo-300 dark:shadow-none dark:ring-inset dark:ring-indigo-500/30'
                    : 'text-[#57534E] hover:text-[#171719] dark:text-zinc-400 dark:hover:text-zinc-200'
                }`}
              >
                <Search className="h-3 w-3" />
                Semantic Search
              </button>
            </div>

            {workspace?.name && (
              <span className="text-[11px] text-[#6B665C] dark:text-zinc-500">
                Workspace:{' '}
                <span className="font-medium text-[#171719] dark:text-zinc-300">
                  {workspace.name}
                </span>
              </span>
            )}
          </div>
        </form>

        {/* Results Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-indigo-600 dark:text-indigo-400" />
              <p className="mt-3 text-sm text-[#57534E] dark:text-zinc-300">
                {mode === 'ask'
                  ? 'Searching workspace memory & generating answer...'
                  : 'Searching workspace memory...'}
              </p>
            </div>
          ) : error ? (
            <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          ) : !hasSearched ? (
            <div className="py-10 text-center">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200 dark:bg-indigo-600/15 dark:text-indigo-400 dark:ring-0">
                <Sparkles className="h-5 w-5" />
              </div>
              <p className="mt-3 text-sm font-medium text-[#171719] dark:text-zinc-200">
                Ask anything across Chat, Docs, and Tasks
              </p>
              <p className="mt-1 text-xs text-[#6B665C] dark:text-zinc-500">
                Respects channel permissions and cites the exact workspace sources.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {mode === 'ask' && answer && (
                <section
                  aria-label="AI Answer"
                  className="rounded-xl border border-indigo-200 bg-[#FFFFFF] p-4 shadow-2xs dark:border-indigo-500/25 dark:bg-zinc-950/80"
                >
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
                    <Sparkles className="h-3.5 w-3.5" />
                    Grounded Answer
                  </div>
                  <AnswerWithCitations
                    answer={answer}
                    sources={sources}
                    onCitationClick={handleCitationClick}
                  />
                </section>
              )}

              {sources.length > 0 ? (
                <section aria-label="Sources" className="space-y-2">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-500">
                      Sources ({sources.length})
                    </span>
                    <span className="text-[11px] text-[#8A8378] dark:text-zinc-500">
                      Click a source to jump to it
                    </span>
                  </div>

                  {sources.map((src) => {
                    const meta = SOURCE_TYPE_META[src.source_type] || SOURCE_TYPE_META.doc
                    const Icon = meta.icon
                    const isHighlighted = highlightedIndex === src.index
                    const matchPercent = Math.round((src.score || 0) * 100)
                    const isFileSource = src.source_type === 'file'
                    const fileTitle = isFileSource
                      ? src.metadata?.filename || src.title || 'Untitled file'
                      : src.title || 'Untitled'
                    const fileChannel =
                      isFileSource && src.metadata?.channel_id
                        ? channels.find((ch) => String(ch.id) === String(src.metadata.channel_id))
                        : null

                    return (
                      <button
                        key={`${src.source_type}-${src.source_id}-${src.index}`}
                        ref={(el) => {
                          if (el) sourceCardRefs.current[src.index] = el
                        }}
                        type="button"
                        onClick={() => onNavigateSource(src)}
                        className={`group w-full rounded-xl border p-3.5 text-left transition ${
                          isHighlighted
                            ? 'border-indigo-400 bg-indigo-50 ring-2 ring-indigo-500/25 dark:border-indigo-500/70 dark:bg-indigo-500/10 dark:ring-indigo-500/30'
                            : 'border-[#E8E3D9] bg-[#FFFFFF] hover:border-[#D8D1C5] hover:bg-[#FAF8F5] dark:border-zinc-800 dark:bg-zinc-950/60 dark:hover:border-zinc-700 dark:hover:bg-zinc-950'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="inline-flex shrink-0 items-center rounded border border-[#E8E3D9] bg-[#F2EFE9] px-1.5 py-0.5 text-[11px] font-semibold text-[#27272A] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                              [{src.index}]
                            </span>
                            <span
                              className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
                            >
                              <Icon className="h-3 w-3" />
                              {meta.label}
                            </span>
                            <span className="truncate text-sm font-medium text-[#171719] dark:text-zinc-100">
                              {fileTitle}
                            </span>
                            {isFileSource && src.metadata?.page && (
                              <span className="shrink-0 rounded border border-[#E8E3D9] bg-[#F2EFE9] px-1.5 py-0.5 text-[10px] font-medium text-[#27272A] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                                Page {src.metadata.page}
                              </span>
                            )}
                            {isFileSource && (
                              <span className="shrink-0 rounded border border-[#E8E3D9] bg-[#FAF8F5] px-1.5 py-0.5 text-[10px] text-[#6B665C] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                                {src.metadata?.channel_id
                                  ? `#${fileChannel?.name || 'channel'}`
                                  : 'Workspace file'}
                              </span>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="rounded-full border border-[#E8E3D9] bg-[#F2EFE9] px-2 py-0.5 text-[11px] font-medium text-[#57534E] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                              {matchPercent}% match
                            </span>
                            <ArrowUpRight className="h-3.5 w-3.5 text-[#8A8378] transition group-hover:text-indigo-600 dark:text-zinc-500 dark:group-hover:text-indigo-400" />
                          </div>
                        </div>

                        {src.snippet && (
                          <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-[#57534E] dark:text-zinc-400">
                            {src.snippet}
                          </p>
                        )}
                      </button>
                    )
                  })}
                </section>
              ) : (
                mode === 'search' && (
                  <div className="rounded-xl border border-dashed border-[#D8D1C5] p-8 text-center text-xs text-[#6B665C] dark:border-zinc-800 dark:text-zinc-500">
                    No matching workspace memory found. Try syncing memory below or rephrasing your
                    search.
                  </div>
                )
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E8E3D9] bg-[#F7F5F0] px-4 py-2.5 dark:border-zinc-800/90 dark:bg-zinc-950/60">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleSyncMemory}
              disabled={syncing || !workspace?.id}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-[#D8D1C5] hover:bg-[#FAF8F5] disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
            >
              <RefreshCw
                className={`h-3 w-3 ${syncing ? 'animate-spin text-indigo-600 dark:text-indigo-400' : ''}`}
              />
              {syncing ? 'Syncing...' : 'Sync Memory'}
            </button>

            {syncNotice && (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {syncNotice}
              </span>
            )}
            {syncError && <span className="text-xs text-red-700 dark:text-red-300">{syncError}</span>}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-[#6B665C] dark:text-zinc-500">
            <span>
              <kbd className="rounded border border-[#D8D1C5] bg-[#FFFFFF] px-1.5 py-0.5 text-[10px] text-[#27272A] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                Enter
              </kbd>{' '}
              submit
            </span>
            <span>·</span>
            <span>
              <kbd className="rounded border border-[#D8D1C5] bg-[#FFFFFF] px-1.5 py-0.5 text-[10px] text-[#27272A] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                Esc
              </kbd>{' '}
              close
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function AskWorkspaceModal({
  open,
  workspace,
  channels = [],
  onClose,
  onNavigateSource,
}) {
  if (!open || !workspace) return null
  return (
    <AskWorkspaceDialog
      key={workspace.id}
      workspace={workspace}
      channels={channels}
      onClose={onClose}
      onNavigateSource={onNavigateSource}
    />
  )
}
