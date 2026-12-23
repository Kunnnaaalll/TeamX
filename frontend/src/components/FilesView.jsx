import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  Download,
  Eye,
  FileCode,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Hash,
  Loader2,
  Lock,
  Menu,
  RefreshCw,
  RotateCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  ALLOWED_ACCEPT_ATTR,
  downloadFile,
  formatFileSize,
  getFileExtension,
  getFileId,
  INDEX_STATUS_META,
  validateUploadFile,
} from '../lib/files'
import { formatRelativeTime } from '../lib/messageUtils'
import { connectSocket } from '../lib/socket'

function pickFileIcon(filename) {
  const ext = getFileExtension(filename)
  if (ext === '.csv') return FileSpreadsheet
  if (ext === '.json') return FileCode
  return FileText
}

export default function FilesView({
  workspace,
  channels = [],
  currentUser,
  currentUserRole = 'member',
  highlightedFileId = null,
  onHighlightConsumed,
  onPreviewFile,
  onOpenSidebar,
}) {
  const workspaceId = workspace?.id
  const isAdminOrOwner = currentUserRole === 'owner' || currentUserRole === 'admin'

  const [files, setFiles] = useState([])
  const [loading, setLoading] = useState(Boolean(workspaceId))
  const [error, setError] = useState('')
  const [retryKey, setRetryKey] = useState(0)

  const [searchInput, setSearchInput] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [scopeFilter, setScopeFilter] = useState('all') // 'all' | 'workspace' | <channel_id>

  const [uploading, setUploading] = useState(false)
  const [actionError, setActionError] = useState('')
  const [reindexingId, setReindexingId] = useState(null)
  const [downloadingId, setDownloadingId] = useState(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)
  const [deletingId, setDeletingId] = useState(null)
  const [activeHighlightId, setActiveHighlightId] = useState(null)

  const fileInputRef = useRef(null)
  const listContainerRef = useRef(null)

  // Debounce filename search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim())
    }, 280)
    return () => clearTimeout(timer)
  }, [searchInput])

  // Fetch accessible workspace files
  useEffect(() => {
    if (!workspaceId) return
    let active = true

    const params = {}
    if (scopeFilter !== 'all' && scopeFilter !== 'workspace') {
      params.channel_id = scopeFilter
    }
    if (debouncedSearch) {
      params.search = debouncedSearch
    }

    axios
      .get(`/api/workspaces/${workspaceId}/files`, { params })
      .then((res) => {
        if (!active) return
        setFiles(Array.isArray(res.data?.files) ? res.data.files : [])
        setError('')
      })
      .catch((err) => {
        if (!active) return
        setError(err.response?.data?.detail || 'Failed to load workspace files.')
      })
      .finally(() => {
        if (!active) return
        setLoading(false)
      })

    return () => {
      active = false
    }
  }, [workspaceId, scopeFilter, debouncedSearch, retryKey])

  // Real-time Socket.IO sync for file uploads & deletes
  useEffect(() => {
    if (!workspaceId) return

    const socket = connectSocket()
    const accessibleChannelSet = new Set((channels || []).map((ch) => String(ch.id)))

    const handleFileUploaded = (payload) => {
      if (!payload || String(payload.workspace_id) !== String(workspaceId)) return
      const incoming = payload.file
      if (!incoming) return
      const incomingId = getFileId(incoming)

      const fileChannelId = incoming.channel_id ? String(incoming.channel_id) : null
      if (fileChannelId && !accessibleChannelSet.has(fileChannelId)) return

      if (scopeFilter === 'workspace' && fileChannelId) return
      if (scopeFilter !== 'all' && scopeFilter !== 'workspace' && fileChannelId !== scopeFilter) {
        return
      }
      if (
        debouncedSearch &&
        !(incoming.filename || '').toLowerCase().includes(debouncedSearch.toLowerCase())
      ) {
        return
      }

      setFiles((prev) => {
        if (prev.some((f) => getFileId(f) === incomingId)) return prev
        return [incoming, ...prev]
      })
    }

    const handleFileDeleted = (payload) => {
      if (!payload || String(payload.workspace_id) !== String(workspaceId)) return
      const deletedId = String(payload.file_id || '')
      if (!deletedId) return
      setFiles((prev) => prev.filter((f) => getFileId(f) !== deletedId))
    }

    socket.on('file:uploaded', handleFileUploaded)
    socket.on('file:deleted', handleFileDeleted)
    return () => {
      socket.off('file:uploaded', handleFileUploaded)
      socket.off('file:deleted', handleFileDeleted)
    }
  }, [workspaceId, channels, scopeFilter, debouncedSearch])

  // Highlight jumped-to file if requested
  useEffect(() => {
    if (loading || !highlightedFileId) return
    const targetId = String(highlightedFileId)
    const timer = setTimeout(() => {
      const card = listContainerRef.current?.querySelector(
        `[data-file-id="${CSS.escape(targetId)}"]`,
      )
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' })
        setActiveHighlightId(targetId)
      }
      onHighlightConsumed?.()
    }, 60)
    return () => clearTimeout(timer)
  }, [loading, highlightedFileId, files.length, onHighlightConsumed])

  useEffect(() => {
    if (!activeHighlightId) return
    const timer = setTimeout(() => setActiveHighlightId(null), 2600)
    return () => clearTimeout(timer)
  }, [activeHighlightId])

  const handleUploadSelected = async (e) => {
    const picked = e.target.files?.[0]
    e.target.value = ''
    if (!picked || !workspaceId || uploading) return

    const validation = validateUploadFile(picked)
    if (!validation.valid) {
      setActionError(validation.error)
      return
    }

    setUploading(true)
    setActionError('')

    try {
      const formData = new FormData()
      formData.append('file', picked)
      if (scopeFilter !== 'all' && scopeFilter !== 'workspace') {
        formData.append('channel_id', scopeFilter)
      }

      const res = await axios.post(`/api/workspaces/${workspaceId}/files`, formData)
      const createdFile = res.data?.file
      if (createdFile) {
        const createdId = getFileId(createdFile)
        setFiles((prev) => {
          if (prev.some((f) => getFileId(f) === createdId)) return prev
          return [createdFile, ...prev]
        })
      }
    } catch (err) {
      setActionError(err.response?.data?.detail || 'Failed to upload file.')
    } finally {
      setUploading(false)
    }
  }

  const handleDownload = async (file) => {
    const fileId = getFileId(file)
    if (!workspaceId || !fileId || downloadingId) return
    setDownloadingId(fileId)
    setActionError('')
    try {
      await downloadFile(workspaceId, file)
    } catch (err) {
      setActionError(err.response?.data?.detail || 'Failed to download file.')
    } finally {
      setDownloadingId(null)
    }
  }

  const handleReindex = async (file) => {
    const fileId = getFileId(file)
    if (!workspaceId || !fileId || reindexingId) return
    setReindexingId(fileId)
    setActionError('')
    try {
      const res = await axios.post(`/api/workspaces/${workspaceId}/files/${fileId}/reindex`)
      if (res.data) {
        setFiles((prev) => prev.map((f) => (getFileId(f) === fileId ? res.data : f)))
      }
    } catch (err) {
      setActionError(err.response?.data?.detail || 'Failed to reindex file.')
    } finally {
      setReindexingId(null)
    }
  }

  const handleDelete = async (file) => {
    const fileId = getFileId(file)
    if (!workspaceId || !fileId || deletingId) return
    setDeletingId(fileId)
    setActionError('')
    try {
      await axios.delete(`/api/workspaces/${workspaceId}/files/${fileId}`)
      setFiles((prev) => prev.filter((f) => getFileId(f) !== fileId))
      setConfirmDeleteId(null)
    } catch (err) {
      setActionError(err.response?.data?.detail || 'Failed to delete file.')
    } finally {
      setDeletingId(null)
    }
  }

  const channelMap = new Map((channels || []).map((ch) => [String(ch.id), ch]))
  const displayedFiles =
    scopeFilter === 'workspace' ? files.filter((f) => !f.channel_id) : files

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[#F7F5F0] dark:bg-zinc-950">
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E8E3D9] bg-[#FDFCF9]/85 px-4 py-3 backdrop-blur-xs dark:border-zinc-800/80 dark:bg-zinc-950 md:px-6">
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
          <div className="flex items-center gap-2">
            <FolderOpen className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <h1 className="text-sm font-semibold text-[#171719] dark:text-zinc-100">Files</h1>
            <span className="rounded-full border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-0.5 text-[11px] tabular-nums text-[#6B665C] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              {displayedFiles.length}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#857F74] dark:text-zinc-500" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search files..."
              aria-label="Search files"
              className="w-44 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] py-1.5 pr-7 pl-8 text-xs text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-100 dark:placeholder-zinc-500 sm:w-52"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear file search"
                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-[#857F74] hover:text-[#171719] dark:text-zinc-500 dark:hover:text-zinc-200"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <select
            aria-label="Filter files by scope"
            value={scopeFilter}
            onChange={(e) => {
              setLoading(true)
              setScopeFilter(e.target.value)
            }}
            className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#27272A] outline-none transition focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-200"
          >
            <option value="all">All accessible</option>
            <option value="workspace">Workspace-level</option>
            {channels.map((ch) => (
              <option key={ch.id} value={ch.id}>
                {ch.type === 'private' ? `🔒 #${ch.name}` : `#${ch.name}`}
              </option>
            ))}
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept={ALLOWED_ACCEPT_ATTR}
            onChange={handleUploadSelected}
            className="hidden"
          />
          <button
            type="button"
            disabled={uploading || !workspaceId}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-3.5 py-1.5 text-xs font-medium text-[#F7F5F0] shadow-xs transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
          >
            {uploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            {uploading ? 'Uploading...' : 'Upload File'}
          </button>
        </div>
      </header>

      {actionError && (
        <div className="flex items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/35 dark:text-red-300 md:px-6">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {actionError}
          </span>
          <button
            type="button"
            onClick={() => setActionError('')}
            aria-label="Dismiss error"
            className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Body */}
      <div ref={listContainerRef} className="min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-[#6B665C] dark:text-zinc-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading workspace files...
          </div>
        ) : error ? (
          <div className="mx-auto max-w-md rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setError('')
                setLoading(true)
                setRetryKey((k) => k + 1)
              }}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100 dark:border-red-800/60 dark:bg-red-950/50 dark:text-red-200 dark:hover:bg-red-900/50"
            >
              <RotateCw className="h-3.5 w-3.5" />
              Retry
            </button>
          </div>
        ) : displayedFiles.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E8E3D9] bg-[#FFFFFF] text-[#6B665C] shadow-2xs dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
              <FolderOpen className="h-5 w-5" />
            </div>
            <p className="mt-3 max-w-sm text-sm font-medium text-[#171719] dark:text-zinc-200">
              {debouncedSearch
                ? `No files match "${debouncedSearch}".`
                : 'No files uploaded yet. Upload a PDF or notes file to search it with Ctrl+K.'}
            </p>
            {!debouncedSearch && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-3.5 py-2 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload File
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-2.5">
            {displayedFiles.map((file) => {
              const fileId = getFileId(file)
              const Icon = pickFileIcon(file.filename)
              const ch = file.channel_id ? channelMap.get(String(file.channel_id)) : null
              const statusMeta = INDEX_STATUS_META[file.index_status] || INDEX_STATUS_META.pending
              const canManage =
                isAdminOrOwner || String(file.uploaded_by) === String(currentUser?.id || '')
              const isConfirmingDelete = confirmDeleteId === fileId

              return (
                <div
                  key={fileId}
                  data-file-id={fileId}
                  className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 shadow-2xs transition ${
                    activeHighlightId === fileId
                      ? 'border-indigo-400 bg-indigo-50 ring-2 ring-indigo-500/40 dark:bg-indigo-950/35 dark:ring-indigo-500/50'
                      : 'border-[#E8E3D9] bg-[#FFFFFF] hover:border-[#D5CEC0] dark:border-zinc-800/90 dark:bg-zinc-900/60 dark:hover:border-zinc-700'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200 dark:bg-indigo-600/15 dark:text-indigo-300 dark:ring-indigo-500/25">
                      <Icon className="h-4 w-4" />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onPreviewFile?.(file)}
                          className="truncate text-left text-sm font-medium text-[#171719] transition hover:text-indigo-600 dark:text-zinc-100 dark:hover:text-indigo-300"
                        >
                          {file.filename}
                        </button>

                        {file.channel_id ? (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#E8E3D9] bg-[#FAF8F5] px-1.5 py-0.5 text-[10px] font-medium text-[#27272A] dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-300">
                            {ch?.type === 'private' ? (
                              <Lock className="h-2.5 w-2.5 text-[#857F74] dark:text-zinc-400" />
                            ) : (
                              <Hash className="h-2.5 w-2.5 text-[#857F74] dark:text-zinc-400" />
                            )}
                            {ch?.name || 'Channel'}
                          </span>
                        ) : (
                          <span className="rounded-md border border-[#E8E3D9] bg-[#FAF8F5] px-1.5 py-0.5 text-[10px] font-medium text-[#6B665C] dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-400">
                            Workspace
                          </span>
                        )}

                        <span
                          title={file.index_error || undefined}
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusMeta.badgeClass}`}
                        >
                          {file.index_status === 'indexed'
                            ? `Indexed · ${file.chunk_count || 0} ${
                                file.chunk_count === 1 ? 'chunk' : 'chunks'
                              }`
                            : statusMeta.label}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#6B665C] dark:text-zinc-500">
                        <span>{formatFileSize(file.size_bytes)}</span>
                        {file.page_count ? <span>· {file.page_count} pages</span> : null}
                        <span>· Uploaded by {file.uploader_name}</span>
                        {file.created_at && <span>· {formatRelativeTime(file.created_at)}</span>}
                      </div>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onPreviewFile?.(file)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-indigo-300 hover:bg-[#FFFFFF] hover:text-indigo-700 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-200 dark:hover:border-indigo-500/40 dark:hover:text-indigo-300"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Preview
                    </button>

                    <button
                      type="button"
                      disabled={downloadingId === fileId}
                      onClick={() => handleDownload(file)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-[#D5CEC0] hover:bg-[#FFFFFF] hover:text-[#171719] disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-200 dark:hover:border-zinc-700 dark:hover:text-white"
                    >
                      {downloadingId === fileId ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Download
                    </button>

                    {canManage && (
                      <button
                        type="button"
                        disabled={reindexingId === fileId}
                        onClick={() => handleReindex(file)}
                        title="Re-extract text and rebuild RAG chunks"
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#6B665C] transition hover:border-indigo-300 hover:bg-[#FFFFFF] hover:text-indigo-700 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-300 dark:hover:border-indigo-500/40 dark:hover:text-indigo-300"
                      >
                        {reindexingId === fileId ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        Reindex
                      </button>
                    )}

                    {canManage && !isConfirmingDelete && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(fileId)}
                        aria-label={`Delete ${file.filename}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-1 text-xs font-medium text-[#6B665C] transition hover:border-red-300 hover:bg-red-50 hover:text-red-600 dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-400 dark:hover:border-red-500/40 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {canManage && isConfirmingDelete && (
                      <div className="flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-0.5 dark:border-red-900/60 dark:bg-red-950/40">
                        <button
                          type="button"
                          disabled={deletingId === fileId}
                          onClick={() => handleDelete(file)}
                          className="text-[11px] font-semibold text-red-700 hover:text-red-800 disabled:opacity-50 dark:text-red-300 dark:hover:text-red-200"
                        >
                          {deletingId === fileId ? 'Deleting...' : 'Confirm'}
                        </button>
                        <span className="text-red-300 dark:text-zinc-600">/</span>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-[11px] text-[#6B665C] hover:text-[#171719] dark:text-zinc-400 dark:hover:text-zinc-200"
                        >
                          Cancel
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
