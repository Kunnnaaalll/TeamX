import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Download,
  ExternalLink,
  FileCode,
  FileSpreadsheet,
  FileText,
  Loader2,
  RotateCw,
  X,
} from 'lucide-react'
import {
  downloadFile,
  fetchFileBlob,
  formatFileSize,
  getFileExtension,
  getFileId,
  INDEX_STATUS_META,
  isPdfFile,
} from '../lib/files'

function FileTypeIcon({ filename, className = 'h-4 w-4' }) {
  const ext = getFileExtension(filename)
  if (ext === '.csv') return <FileSpreadsheet className={className} />
  if (ext === '.json') return <FileCode className={className} />
  return <FileText className={className} />
}

function FilePreviewDialog({ workspaceId, file, onClose }) {
  const fileId = getFileId(file)
  const pdfMode = isPdfFile(file)
  const filename = file?.filename || 'File'

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pdfUrl, setPdfUrl] = useState('')
  const [textContent, setTextContent] = useState('')
  const [retryKey, setRetryKey] = useState(0)
  const [downloading, setDownloading] = useState(false)
  const [downloadError, setDownloadError] = useState('')

  const objectUrlRef = useRef('')

  useEffect(() => {
    if (!workspaceId || !fileId) return

    let active = true

    fetchFileBlob(workspaceId, fileId, { inline: true })
      .then(async (blob) => {
        if (!active) return
        if (pdfMode) {
          if (objectUrlRef.current) {
            URL.revokeObjectURL(objectUrlRef.current)
          }
          const typedBlob =
            blob.type === 'application/pdf'
              ? blob
              : new Blob([blob], { type: 'application/pdf' })
          const nextUrl = URL.createObjectURL(typedBlob)
          objectUrlRef.current = nextUrl
          setPdfUrl(nextUrl)
          setTextContent('')
        } else {
          const text = await blob.text()
          if (!active) return
          setTextContent(text)
          setPdfUrl('')
        }
        setError('')
      })
      .catch((err) => {
        if (!active) return
        setError(err.response?.data?.detail || 'Failed to load file preview.')
      })
      .finally(() => {
        if (!active) return
        setLoading(false)
      })

    return () => {
      active = false
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current)
        objectUrlRef.current = ''
      }
    }
  }, [workspaceId, fileId, pdfMode, retryKey])

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  const handleDownload = async () => {
    if (downloading) return
    setDownloading(true)
    setDownloadError('')
    try {
      await downloadFile(workspaceId, file)
    } catch (err) {
      setDownloadError(err.response?.data?.detail || 'Download failed.')
    } finally {
      setDownloading(false)
    }
  }

  const handleRetry = () => {
    setError('')
    setLoading(true)
    setRetryKey((k) => k + 1)
  }

  const statusMeta = INDEX_STATUS_META[file?.index_status] || null

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 backdrop-blur-xs dark:bg-black/80 md:p-6"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Preview ${filename}`}
        className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-[#E8E3D9] bg-[#FDFCF9] shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E8E3D9] px-4 py-3 dark:border-zinc-800/90 md:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200 dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-0">
              <FileTypeIcon filename={filename} className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-sm font-semibold text-[#171719] dark:text-zinc-100">
                  {filename}
                </h2>
                {statusMeta && (
                  <span
                    title={file?.index_error || undefined}
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusMeta.badgeClass}`}
                  >
                    {statusMeta.label}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#6B665C] dark:text-zinc-500">
                {file?.size_bytes !== undefined && (
                  <span>{formatFileSize(file.size_bytes)}</span>
                )}
                {file?.page_count ? <span>· {file.page_count} pages</span> : null}
                {file?.uploader_name && <span>· Uploaded by {file.uploader_name}</span>}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {pdfMode && pdfUrl && (
              <a
                href={pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#27272A] transition hover:border-[#D5CEC0] hover:text-[#171719] dark:border-zinc-800 dark:bg-zinc-950/80 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Open in new tab</span>
              </a>
            )}

            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-3 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
            >
              {downloading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              Download
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="rounded-lg p-1.5 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {downloadError && (
          <div className="flex items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
            <span>{downloadError}</span>
            <button
              type="button"
              onClick={() => setDownloadError('')}
              className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* Preview Body */}
        <div className="min-h-0 flex-1 overflow-auto bg-[#F7F5F0] p-3 dark:bg-zinc-950 md:p-4">
          {loading ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-[#6B665C] dark:text-zinc-400">
              <Loader2 className="h-5 w-5 animate-spin text-indigo-600 dark:text-indigo-400" />
              <span>Loading file preview...</span>
            </div>
          ) : error ? (
            <div className="flex h-full items-center justify-center p-4">
              <div className="max-w-md rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                <div className="flex items-start gap-2">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
                <button
                  type="button"
                  onClick={handleRetry}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100 dark:border-red-800/60 dark:bg-red-950/50 dark:text-red-200 dark:hover:bg-red-900/50"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Retry
                </button>
              </div>
            </div>
          ) : pdfMode ? (
            <div className="flex h-full flex-col gap-2">
              <iframe
                src={pdfUrl}
                title={filename}
                className="min-h-[400px] w-full flex-1 rounded-xl border border-[#E8E3D9] bg-white dark:border-zinc-800"
              />
              <p className="text-center text-[11px] text-[#6B665C] dark:text-zinc-500">
                If your browser blocks inline PDF rendering, use{' '}
                <a
                  href={pdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-indigo-600 underline hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
                >
                  Open in new tab
                </a>{' '}
                or Download above.
              </p>
            </div>
          ) : (
            <pre className="min-h-full overflow-x-auto rounded-xl border border-[#E8E3D9] bg-[#FFFFFF] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-[#171719] dark:border-zinc-800 dark:bg-zinc-900/70 dark:text-zinc-200">
              {textContent || '(Empty file)'}
            </pre>
          )}
        </div>
      </div>
    </div>
  )
}

export default function FilePreviewModal({ open, workspaceId, file, onClose }) {
  if (!open || !file || !workspaceId) return null

  return (
    <FilePreviewDialog
      key={`${workspaceId}-${getFileId(file)}`}
      workspaceId={workspaceId}
      file={file}
      onClose={onClose}
    />
  )
}
