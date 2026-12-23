import axios from 'axios'

export const ALLOWED_EXTENSIONS = ['.pdf', '.txt', '.md', '.csv', '.json']
export const ALLOWED_ACCEPT_ATTR = '.pdf,.txt,.md,.csv,.json'
export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024 // 10 MB

export const INDEX_STATUS_META = {
  indexed: {
    label: 'Indexed',
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300',
  },
  no_text: {
    label: 'No text',
    badgeClass:
      'border-[#E8E3D9] bg-[#F7F5F0] text-[#6B665C] dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-400',
  },
  failed: {
    label: 'Index failed',
    badgeClass:
      'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300',
  },
  pending: {
    label: 'Pending',
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  },
}

export function getFileId(file) {
  return String(file?.id || file?._id || file?.file_id || '')
}

export function getFileExtension(filename) {
  const name = String(filename || '').trim().toLowerCase()
  const idx = name.lastIndexOf('.')
  return idx >= 0 ? name.slice(idx) : ''
}

export function getFileBadgeLabel(filename, contentType = '') {
  const ext = getFileExtension(filename).replace('.', '').toUpperCase()
  if (ext) return ext
  if (contentType === 'application/pdf') return 'PDF'
  return 'FILE'
}

export function isPdfFile(file) {
  return (
    file?.content_type === 'application/pdf' ||
    getFileExtension(file?.filename) === '.pdf'
  )
}

export function formatFileSize(bytes) {
  const size = Number(bytes || 0)
  if (!Number.isFinite(size) || size <= 0) return '0 B'
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${Math.round(size / 102.4) / 10} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

export function validateUploadFile(file) {
  if (!file) {
    return { valid: false, error: 'Please select a file.' }
  }
  const ext = getFileExtension(file.name)
  if (!ALLOWED_EXTENSIONS.includes(ext)) {
    return {
      valid: false,
      error: `Unsupported file type '${ext || 'unknown'}'. Allowed: PDF, TXT, MD, CSV, JSON.`,
    }
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: `File "${file.name}" exceeds the 10 MB upload limit (${formatFileSize(file.size)}).`,
    }
  }
  return { valid: true, error: '' }
}

export async function fetchFileBlob(workspaceId, fileId, { inline = false } = {}) {
  const res = await axios.get(`/api/workspaces/${workspaceId}/files/${fileId}/download`, {
    params: { inline },
    responseType: 'blob',
  })
  return res.data
}

export async function downloadFile(workspaceId, file) {
  const fileId = getFileId(file)
  if (!workspaceId || !fileId) return

  const blob = await fetchFileBlob(workspaceId, fileId, { inline: false })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = file?.filename || 'download'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 1500)
}
