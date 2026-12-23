import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import '@blocknote/core/fonts/inter.css'
import '@blocknote/mantine/style.css'
import { useCreateBlockNote } from '@blocknote/react'
import { BlockNoteView } from '@blocknote/mantine'
import {
  AlertCircle,
  ArrowDownToLine,
  Check,
  Copy,
  FileText,
  ListTodo,
  Loader2,
  Menu,
  Replace,
  SendHorizontal,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react'
import { connectSocket } from '../lib/socket'
import { useTheme } from '../context/ThemeContext'
import SafeMarkdown from './SafeMarkdown'

const TITLE_SYNC_DELAY_MS = 300
const BLOCKS_SYNC_DELAY_MS = 400
const AUTOSAVE_DELAY_MS = 1500

const DOC_AI_ACTIONS = [
  { id: 'summarize', label: 'Summarize' },
  { id: 'improve', label: 'Improve' },
  { id: 'expand', label: 'Expand' },
  { id: 'continue', label: 'Continue' },
]

function getInitials(name) {
  const parts = String(name || 'U')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return 'U'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function BlockNoteEditorCanvas({
  docId,
  workspaceId,
  docTitle,
  initialBlocks,
  onSaveStatusChange,
  onDocUpdated,
  onExtractTasks,
}) {
  const { isDark } = useTheme()
  const initialContent =
    Array.isArray(initialBlocks) && initialBlocks.length > 0 ? initialBlocks : undefined

  const editor = useCreateBlockNote({ initialContent })
  const blocksSyncTimerRef = useRef(null)
  const blocksSaveTimerRef = useRef(null)
  const isRemoteUpdateRef = useRef(false)
  const mountedRef = useRef(true)
  const pendingSelectionRef = useRef({ text: '', blockIds: [] })

  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [aiResult, setAiResult] = useState(null) // { action, text, selectionBlockIds, hadSelection }
  const [customOpen, setCustomOpen] = useState(false)
  const [customPrompt, setCustomPrompt] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (blocksSyncTimerRef.current) {
        clearTimeout(blocksSyncTimerRef.current)
        blocksSyncTimerRef.current = null
      }
      if (blocksSaveTimerRef.current) {
        clearTimeout(blocksSaveTimerRef.current)
        blocksSaveTimerRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    const socket = connectSocket()

    const handleRemoteBlocksUpdated = (data) => {
      if (!data || data.doc_id !== docId || !Array.isArray(data.blocks)) return

      if (blocksSyncTimerRef.current) {
        clearTimeout(blocksSyncTimerRef.current)
        blocksSyncTimerRef.current = null
      }

      if (data.blocks.length === 0) return

      isRemoteUpdateRef.current = true
      try {
        editor.replaceBlocks(editor.document, data.blocks)
      } finally {
        isRemoteUpdateRef.current = false
      }
    }

    socket.on('doc_blocks_updated', handleRemoteBlocksUpdated)
    return () => {
      socket.off('doc_blocks_updated', handleRemoteBlocksUpdated)
    }
  }, [docId, editor])

  const handleChange = () => {
    if (isRemoteUpdateRef.current) return

    if (blocksSyncTimerRef.current) {
      clearTimeout(blocksSyncTimerRef.current)
    }

    blocksSyncTimerRef.current = setTimeout(() => {
      blocksSyncTimerRef.current = null
      const socket = connectSocket()
      socket.emit('doc_blocks_change', {
        doc_id: docId,
        blocks: editor.document,
      })
    }, BLOCKS_SYNC_DELAY_MS)

    onSaveStatusChange('saving')

    if (blocksSaveTimerRef.current) {
      clearTimeout(blocksSaveTimerRef.current)
    }

    blocksSaveTimerRef.current = setTimeout(async () => {
      blocksSaveTimerRef.current = null
      try {
        const res = await axios.patch(`/api/docs/${docId}`, {
          blocks: editor.document,
        })
        if (!mountedRef.current) return
        onSaveStatusChange('saved')
        onDocUpdated?.(res.data)
      } catch {
        if (!mountedRef.current) return
        onSaveStatusChange('error')
      }
    }, AUTOSAVE_DELAY_MS)
  }

  const snapshotCurrentSelection = () => {
    const selectedText = editor.getSelectedText()?.trim() || ''
    const selectionBlocks = selectedText ? editor.getSelection()?.blocks || [] : []
    const blockIds = selectionBlocks.map((b) => b.id).filter(Boolean)
    pendingSelectionRef.current = { text: selectedText, blockIds }
    return pendingSelectionRef.current
  }

  const runDocAssist = async (action, instructionText = '') => {
    if (!workspaceId || aiLoading) return

    const liveSelectedText = editor.getSelectedText()?.trim() || ''
    const liveBlocks = liveSelectedText ? editor.getSelection()?.blocks || [] : []
    const liveBlockIds = liveBlocks.map((b) => b.id).filter(Boolean)

    const selectedText =
      liveSelectedText || (action === 'custom' ? pendingSelectionRef.current.text : '')
    const selectionBlockIds =
      liveBlockIds.length > 0
        ? liveBlockIds
        : action === 'custom'
          ? pendingSelectionRef.current.blockIds
          : []

    const fullContent = editor.blocksToMarkdownLossy(editor.document)?.trim() || ''

    if (action === 'custom' && !instructionText.trim()) {
      setAiError('Enter an instruction for the custom AI prompt.')
      return
    }
    if (action !== 'custom' && !selectedText && !fullContent) {
      setAiError('Add some document content or highlight text before running AI assist.')
      return
    }

    setAiLoading(true)
    setAiError('')
    setCopied(false)

    try {
      const res = await axios.post(`/api/workspaces/${workspaceId}/ai/doc-assist`, {
        action,
        content: fullContent,
        selection: selectedText || null,
        instruction: instructionText.trim() || null,
        doc_title: docTitle || null,
      })
      if (!mountedRef.current) return
      setAiResult({
        action: res.data?.action || action,
        text: res.data?.result || '',
        selectionBlockIds,
        hadSelection: Boolean(selectedText),
      })
      if (action === 'custom') {
        setCustomPrompt('')
        setCustomOpen(false)
      }
    } catch (err) {
      if (!mountedRef.current) return
      setAiError(err.response?.data?.detail || 'AI assistant failed to generate a response.')
    } finally {
      if (mountedRef.current) {
        setAiLoading(false)
      }
    }
  }

  const parseMarkdownOrParagraph = (markdownText) => {
    const parsed = editor.tryParseMarkdownToBlocks(markdownText)
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed
    }
    return [
      {
        type: 'paragraph',
        content: [{ type: 'text', text: markdownText, styles: {} }],
      },
    ]
  }

  const handleReplace = () => {
    if (!aiResult?.text) return
    const nextBlocks = parseMarkdownOrParagraph(aiResult.text)

    if (aiResult.hadSelection && aiResult.selectionBlockIds.length > 0) {
      const targetBlocks = aiResult.selectionBlockIds
        .map((id) => editor.getBlock(id))
        .filter(Boolean)
      if (targetBlocks.length > 0) {
        editor.replaceBlocks(targetBlocks, nextBlocks)
        setAiResult(null)
        return
      }
    }

    editor.replaceBlocks(editor.document, nextBlocks)
    setAiResult(null)
  }

  const handleInsertBelow = () => {
    if (!aiResult?.text) return
    const nextBlocks = parseMarkdownOrParagraph(aiResult.text)

    let anchorBlock = null
    if (aiResult.hadSelection && aiResult.selectionBlockIds.length > 0) {
      const existing = aiResult.selectionBlockIds
        .map((id) => editor.getBlock(id))
        .filter(Boolean)
      if (existing.length > 0) {
        anchorBlock = existing[existing.length - 1]
      }
    }

    if (!anchorBlock && editor.document.length > 0) {
      anchorBlock = editor.document[editor.document.length - 1]
    }

    if (anchorBlock) {
      editor.insertBlocks(nextBlocks, anchorBlock, 'after')
    } else {
      editor.replaceBlocks(editor.document, nextBlocks)
    }
    setAiResult(null)
  }

  const handleCopyResult = async () => {
    if (!aiResult?.text) return
    try {
      await navigator.clipboard.writeText(aiResult.text)
      setCopied(true)
      setTimeout(() => {
        if (mountedRef.current) setCopied(false)
      }, 1500)
    } catch {
      // Clipboard API unavailable
    }
  }

  return (
    <div className="mt-4">
      {/* AI Doc Assistant Toolbar */}
      <div className="mx-3 rounded-xl border border-[#E8E3D9] bg-[#FDFCF9] p-1.5 shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/55 md:mx-[54px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
            <Sparkles className="h-3.5 w-3.5" />
            AI Assist
          </span>

          <div
            role="group"
            aria-label="Quick AI doc actions"
            className="inline-flex flex-wrap items-center rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] p-0.5 dark:border-white/[0.08] dark:bg-zinc-950/75"
          >
            {DOC_AI_ACTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                disabled={aiLoading}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => runDocAssist(item.id)}
                className="rounded-md px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:bg-[#EDE8DF] hover:text-[#171719] disabled:cursor-not-allowed disabled:opacity-50 dark:text-zinc-300 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={aiLoading}
            onMouseDown={(e) => {
              e.preventDefault()
              snapshotCurrentSelection()
            }}
            onClick={() => {
              snapshotCurrentSelection()
              setCustomOpen((prev) => !prev)
            }}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition disabled:opacity-50 ${
              customOpen
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-500/50 dark:bg-indigo-500/15 dark:text-indigo-200'
                : 'border-[#E8E3D9] bg-[#FAF8F5] text-[#27272A] hover:border-indigo-300 hover:bg-[#FFFFFF] hover:text-[#171719] dark:border-white/[0.08] dark:bg-zinc-950/75 dark:text-zinc-300 dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            <Wand2 className="h-3 w-3" />
            Custom Prompt
          </button>

          {onExtractTasks && (
            <button
              type="button"
              disabled={aiLoading || !workspaceId}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                const fullContent = editor.blocksToMarkdownLossy(editor.document)?.trim() || ''
                onExtractTasks({
                  source_type: 'doc',
                  source_id: docId,
                  content: fullContent,
                  source_label: docTitle || 'Untitled Doc',
                })
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-indigo-300 hover:bg-[#FFFFFF] hover:text-[#171719] disabled:cursor-not-allowed disabled:opacity-50 dark:border-white/[0.08] dark:bg-zinc-950/75 dark:text-zinc-300 dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
            >
              <ListTodo className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
              Extract Tasks
            </button>
          )}

          {aiLoading && (
            <span className="ml-auto inline-flex items-center gap-1.5 px-2 text-xs text-indigo-600 dark:text-indigo-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Generating...
            </span>
          )}
        </div>

        {customOpen && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              runDocAssist('custom', customPrompt)
            }}
            className="mt-2 flex items-center gap-2 border-t border-[#E8E3D9] pt-2 dark:border-zinc-800/80"
          >
            <input
              type="text"
              autoFocus
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder="Ask AI to edit or write..."
              aria-label="Custom AI prompt"
              className="min-w-0 flex-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-3 py-1.5 text-xs text-[#171719] placeholder-[#9B958B] outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500 dark:focus:border-indigo-500/70"
            />
            <button
              type="submit"
              disabled={aiLoading || !customPrompt.trim()}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#171719] px-3 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
            >
              <SendHorizontal className="h-3 w-3" />
              Run
            </button>
          </form>
        )}

        {aiError && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {aiError}
            </span>
            <button
              type="button"
              onClick={() => setAiError('')}
              aria-label="Dismiss AI error"
              className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>

      {/* AI Result Preview Card */}
      {aiResult && (
        <section
          aria-label="AI Assistant Output"
          className="mx-3 mt-3 rounded-xl border border-indigo-200 bg-[#FFFFFF] p-4 shadow-lg dark:border-indigo-500/30 dark:bg-zinc-900/90 md:mx-[54px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E8E3D9] pb-2.5 dark:border-zinc-800">
            <div className="flex items-center gap-2">
              <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              <span className="text-xs font-semibold text-[#171719] dark:text-zinc-100">
                AI Suggestion
              </span>
              <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300">
                {aiResult.action}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleReplace}
                className="inline-flex items-center gap-1 rounded-lg bg-[#171719] px-2.5 py-1 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
              >
                <Replace className="h-3 w-3" />
                {aiResult.hadSelection ? 'Replace Selection' : 'Replace'}
              </button>
              <button
                type="button"
                onClick={handleInsertBelow}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-[#D5CEC0] hover:bg-[#EDE8DF] dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-zinc-600 dark:hover:bg-zinc-800"
              >
                <ArrowDownToLine className="h-3 w-3" />
                Insert Below
              </button>
              <button
                type="button"
                onClick={handleCopyResult}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800"
              >
                {copied ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setAiResult(null)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] px-2 py-1 text-xs font-medium text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X className="h-3 w-3" />
                Discard
              </button>
            </div>
          </div>

          <div className="mt-3 max-h-64 overflow-y-auto">
            <SafeMarkdown content={aiResult.text} />
          </div>
        </section>
      )}

      {/* BlockNote Rich Block Editor */}
      <div className="teamx-blocknote mt-4">
        <BlockNoteView editor={editor} theme={isDark ? 'dark' : 'light'} onChange={handleChange} />
      </div>
    </div>
  )
}

export default function DocEditor({
  docId,
  workspaceId,
  workspaceName,
  onDocUpdated,
  onOpenSidebar,
  onExtractTasks,
}) {
  const [prevDocId, setPrevDocId] = useState(docId)
  const [doc, setDoc] = useState(null)
  const [title, setTitle] = useState('')
  const [activeViewers, setActiveViewers] = useState([])
  const [loading, setLoading] = useState(Boolean(docId))
  const [saveStatus, setSaveStatus] = useState(null) // null | 'saving' | 'saved' | 'error'
  const [error, setError] = useState('')

  const savedTitleRef = useRef('')
  const docRef = useRef(null)
  const titleSyncTimerRef = useRef(null)
  const onDocUpdatedRef = useRef(onDocUpdated)

  useEffect(() => {
    docRef.current = doc
  }, [doc])

  useEffect(() => {
    onDocUpdatedRef.current = onDocUpdated
  }, [onDocUpdated])

  if (docId !== prevDocId) {
    setPrevDocId(docId)
    setDoc(null)
    setTitle('')
    setActiveViewers([])
    setLoading(Boolean(docId))
    setSaveStatus(null)
    setError('')
  }

  // Fetch full document content
  useEffect(() => {
    if (!docId) return

    let active = true

    axios
      .get(`/api/docs/${docId}`)
      .then((res) => {
        if (!active) return
        const fetched = res.data
        const nextTitle = fetched.title || 'Untitled Doc'
        setDoc(fetched)
        setTitle(nextTitle)
        savedTitleRef.current = nextTitle
      })
      .catch((err) => {
        if (!active) return
        setError(err.response?.data?.detail || 'Failed to load document.')
      })
      .finally(() => {
        if (!active) return
        setLoading(false)
      })

    return () => {
      active = false
    }
  }, [docId])

  // Join Socket.IO doc room, track active presence, and sync live title updates
  useEffect(() => {
    if (!docId) return

    const socket = connectSocket()

    const joinDocRoom = () => {
      socket.emit('join_doc', { doc_id: docId })
    }

    const handlePresenceUpdate = (data) => {
      if (!data || data.doc_id !== docId) return
      setActiveViewers(Array.isArray(data.users) ? data.users : [])
    }

    const handleRemoteTitleUpdated = (data) => {
      if (!data || data.doc_id !== docId || typeof data.title !== 'string') return

      if (titleSyncTimerRef.current) {
        clearTimeout(titleSyncTimerRef.current)
        titleSyncTimerRef.current = null
      }

      setTitle(data.title)
      savedTitleRef.current = data.title
      setDoc((prev) => (prev ? { ...prev, title: data.title } : prev))

      if (docRef.current) {
        onDocUpdatedRef.current?.({ ...docRef.current, title: data.title })
      }
    }

    joinDocRoom()
    socket.on('connect', joinDocRoom)
    socket.on('doc_presence_update', handlePresenceUpdate)
    socket.on('doc_title_updated', handleRemoteTitleUpdated)

    return () => {
      if (titleSyncTimerRef.current) {
        clearTimeout(titleSyncTimerRef.current)
        titleSyncTimerRef.current = null
      }
      socket.off('connect', joinDocRoom)
      socket.off('doc_presence_update', handlePresenceUpdate)
      socket.off('doc_title_updated', handleRemoteTitleUpdated)
      socket.emit('leave_doc', { doc_id: docId })
    }
  }, [docId])

  const handleTitleChange = (e) => {
    const nextTitle = e.target.value
    setTitle(nextTitle)
    if (saveStatus === 'saved' || saveStatus === 'error') {
      setSaveStatus(null)
    }

    if (!docId) return
    if (titleSyncTimerRef.current) {
      clearTimeout(titleSyncTimerRef.current)
    }
    titleSyncTimerRef.current = setTimeout(() => {
      titleSyncTimerRef.current = null
      const socket = connectSocket()
      socket.emit('doc_title_change', {
        doc_id: docId,
        title: nextTitle,
      })
    }, TITLE_SYNC_DELAY_MS)
  }

  const saveTitle = async () => {
    if (!docId || !doc) return
    const trimmed = title.trim()

    if (!trimmed) {
      setTitle(savedTitleRef.current || 'Untitled Doc')
      return
    }

    if (trimmed === savedTitleRef.current) {
      setTitle(trimmed)
      return
    }

    setSaveStatus('saving')
    setError('')

    try {
      const res = await axios.patch(`/api/docs/${docId}`, { title: trimmed })
      const updated = res.data
      savedTitleRef.current = updated.title
      setDoc((prev) =>
        prev ? { ...prev, title: updated.title, updated_at: updated.updated_at } : updated,
      )
      setTitle(updated.title)
      setSaveStatus('saved')
      onDocUpdated?.(updated)
    } catch (err) {
      setSaveStatus('error')
      setError(err.response?.data?.detail || 'Failed to save document title.')
    }
  }

  const handleTitleKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      e.currentTarget.blur()
    }
  }

  const visibleViewers = activeViewers.slice(0, 4)
  const overflowCount = Math.max(0, activeViewers.length - visibleViewers.length)
  const resolvedWorkspaceId = workspaceId || doc?.workspace_id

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
            <FileText className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <span className="truncate text-sm font-semibold text-[#171719] dark:text-zinc-100">
              {title.trim() || doc?.title || 'Document'}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {/* Active Presence Badges */}
          {activeViewers.length > 0 && (
            <div className="flex items-center gap-1.5" aria-label="Active viewers">
              {visibleViewers.map((viewer) => (
                <span
                  key={viewer.user_id}
                  title={viewer.user_name}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-0.5 text-[11px] font-medium text-[#27272A] dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-200"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                  <span className="sm:hidden">{getInitials(viewer.user_name)}</span>
                  <span className="hidden max-w-[90px] truncate sm:inline">
                    {viewer.user_name}
                  </span>
                </span>
              ))}
              {overflowCount > 0 && (
                <span className="rounded-full border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-0.5 text-[11px] text-[#6B665C] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                  +{overflowCount}
                </span>
              )}
            </div>
          )}

          {/* Save Status Badge */}
          {saveStatus === 'saving' && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-0.5 text-xs text-[#6B665C] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
              <Loader2 className="h-3 w-3 animate-spin text-indigo-600 dark:text-indigo-400" />
              Saving...
            </span>
          )}
          {saveStatus === 'saved' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs text-emerald-700 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-400">
              <Check className="h-3 w-3" />
              Saved
            </span>
          )}
          {saveStatus === 'error' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-0.5 text-xs text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-300">
              <AlertCircle className="h-3 w-3" />
              Save failed
            </span>
          )}

          {workspaceName && (
            <span className="hidden text-xs text-[#6B665C] dark:text-zinc-500 lg:inline">
              {workspaceName}
            </span>
          )}
        </div>
      </header>

      {/* Body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-7 md:px-8">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-[#6B665C] dark:text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading document...
          </div>
        ) : error && !doc ? (
          <div className="flex h-full items-center justify-center">
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          </div>
        ) : doc ? (
          <div className="mx-auto max-w-3xl">
            {error && (
              <div className="mx-3 mb-4 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300 md:mx-[54px]">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="px-3 md:px-[54px]">
              <input
                type="text"
                value={title}
                onChange={handleTitleChange}
                onBlur={saveTitle}
                onKeyDown={handleTitleKeyDown}
                placeholder="Untitled Doc"
                aria-label="Document title"
                className="w-full border-b border-[#E8E3D9] bg-transparent pb-3 text-2xl font-bold tracking-tight text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-white/[0.06] dark:text-zinc-100 dark:placeholder-zinc-600 dark:focus:border-indigo-500/60 sm:text-3xl"
              />
            </div>

            <BlockNoteEditorCanvas
              key={doc._id}
              docId={doc._id}
              workspaceId={resolvedWorkspaceId}
              docTitle={title.trim() || doc.title}
              initialBlocks={doc.blocks}
              onSaveStatusChange={setSaveStatus}
              onDocUpdated={onDocUpdated}
              onExtractTasks={onExtractTasks}
            />
          </div>
        ) : null}
      </div>
    </div>
  )
}
