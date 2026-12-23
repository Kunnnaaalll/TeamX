import axios from 'axios'

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024
export const BANNER_MAX_BYTES = 3 * 1024 * 1024
export const ALLOWED_PROFILE_IMAGE_ACCEPT = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp'

const ALLOWED_IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i

export const BANNER_THEME_OPTIONS = [
  {
    id: 'obsidian-indigo',
    label: 'Obsidian Indigo',
    gradientClass: 'from-indigo-950/90 via-zinc-900 to-zinc-950',
    swatchClass: 'from-indigo-600 to-zinc-900',
  },
  {
    id: 'midnight-emerald',
    label: 'Midnight Emerald',
    gradientClass: 'from-emerald-950/85 via-zinc-900 to-zinc-950',
    swatchClass: 'from-emerald-600 to-zinc-900',
  },
  {
    id: 'carbon-violet',
    label: 'Carbon Violet',
    gradientClass: 'from-violet-950/85 via-zinc-900 to-zinc-950',
    swatchClass: 'from-violet-600 to-zinc-900',
  },
  {
    id: 'slate-amber',
    label: 'Slate Amber',
    gradientClass: 'from-amber-950/75 via-zinc-900 to-zinc-950',
    swatchClass: 'from-amber-500 to-zinc-900',
  },
  {
    id: 'deep-ocean',
    label: 'Deep Ocean',
    gradientClass: 'from-sky-950/85 via-zinc-900 to-zinc-950',
    swatchClass: 'from-sky-600 to-zinc-900',
  },
  {
    id: 'graphite-mono',
    label: 'Graphite Mono',
    gradientClass: 'from-zinc-800/90 via-zinc-900 to-zinc-950',
    swatchClass: 'from-zinc-600 to-zinc-950',
  },
]

export const BANNER_THEME_BY_ID = Object.fromEntries(
  BANNER_THEME_OPTIONS.map((t) => [t.id, t]),
)

const AVATAR_COLOR_CLASSES = {
  indigo: 'bg-indigo-600/90 text-white ring-indigo-400/30',
  violet: 'bg-violet-600/90 text-white ring-violet-400/30',
  emerald: 'bg-emerald-600/90 text-white ring-emerald-400/30',
  sky: 'bg-sky-600/90 text-white ring-sky-400/30',
  amber: 'bg-amber-600/90 text-white ring-amber-400/30',
  rose: 'bg-rose-600/90 text-white ring-rose-400/30',
}

const AVATAR_COLOR_KEYS = Object.keys(AVATAR_COLOR_CLASSES)

export function getUserId(user) {
  if (!user || typeof user !== 'object') return ''
  const raw = user.user_id || user.id || user._id || ''
  return raw ? String(raw) : ''
}

export function getUserInitials(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return 'U'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export function getAvatarAccentClass(user) {
  const explicit = user?.avatar_color
  if (explicit && AVATAR_COLOR_CLASSES[explicit]) {
    return AVATAR_COLOR_CLASSES[explicit]
  }
  const uid = getUserId(user) || String(user?.name || '')
  let hash = 0
  for (let i = 0; i < uid.length; i += 1) {
    hash = (hash * 31 + uid.charCodeAt(i)) >>> 0
  }
  const token = AVATAR_COLOR_KEYS[hash % AVATAR_COLOR_KEYS.length]
  return AVATAR_COLOR_CLASSES[token]
}

export function getBannerGradientClass(themeId) {
  return (BANNER_THEME_BY_ID[themeId] || BANNER_THEME_OPTIONS[0]).gradientClass
}

export function isSafeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  try {
    const parsed = new URL(rawUrl.trim())
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.host)
  } catch {
    return false
  }
}

export function validateProfileImage(file, maxBytes, label = 'Image') {
  if (!file) return 'Please choose an image file.'
  const name = file.name || ''
  if (!ALLOWED_IMAGE_EXT_RE.test(name)) {
    return 'Unsupported image format. Please choose a .jpg, .jpeg, .png, or .webp image.'
  }
  if (file.type && (file.type === 'image/svg+xml' || file.type === 'image/gif')) {
    return 'SVG and GIF images are not allowed. Use JPG, PNG, or WebP.'
  }
  if (file.size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024))
    return `${label} exceeds the ${mb} MB size limit.`
  }
  return ''
}

// Cache object URLs and deduplicate concurrent image requests per user+version
const objectUrlCache = new Map()
const inFlightRequests = new Map()

export function clearProfileMediaCache(userId, kind = null) {
  if (!userId) return
  const uid = String(userId)
  for (const [key, url] of objectUrlCache.entries()) {
    const prefix = kind ? `${kind}:${uid}:` : null
    if (
      (prefix && key.startsWith(prefix)) ||
      (!kind && (key.startsWith(`avatar:${uid}:`) || key.startsWith(`banner:${uid}:`)))
    ) {
      if (url && typeof URL !== 'undefined') {
        URL.revokeObjectURL(url)
      }
      objectUrlCache.delete(key)
    }
  }
}

export async function fetchProfileMediaUrl(userId, kind, versionToken = '') {
  if (!userId || (kind !== 'avatar' && kind !== 'banner')) {
    return null
  }
  const uid = String(userId)
  const ver = versionToken ? String(versionToken) : ''
  const cacheKey = `${kind}:${uid}:${ver}`

  if (objectUrlCache.has(cacheKey)) {
    return objectUrlCache.get(cacheKey)
  }

  if (inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey)
  }

  const endpoint = ver
    ? `/api/users/${encodeURIComponent(uid)}/${kind}?v=${encodeURIComponent(ver)}`
    : `/api/users/${encodeURIComponent(uid)}/${kind}`

  const promise = axios
    .get(endpoint, { responseType: 'blob' })
    .then((res) => {
      if (!res?.data || res.data.size === 0) return null
      const url = URL.createObjectURL(res.data)
      objectUrlCache.set(cacheKey, url)
      return url
    })
    .catch(() => null)
    .finally(() => {
      inFlightRequests.delete(cacheKey)
    })

  inFlightRequests.set(cacheKey, promise)
  return promise
}
