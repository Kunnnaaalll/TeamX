import { useEffect, useState } from 'react'
import {
  fetchProfileMediaUrl,
  getAvatarAccentClass,
  getUserId,
  getUserInitials,
} from '../lib/profileMedia'

const SIZE_CLASSES = {
  xs: { box: 'h-6 w-6 rounded-md text-[10px]', dot: 'h-2 w-2 border' },
  sm: { box: 'h-8 w-8 rounded-lg text-xs', dot: 'h-2.5 w-2.5 border-2' },
  md: { box: 'h-9 w-9 rounded-lg text-xs', dot: 'h-2.5 w-2.5 border-2' },
  lg: { box: 'h-14 w-14 rounded-2xl text-lg', dot: 'h-3.5 w-3.5 border-2' },
  xl: { box: 'h-20 w-20 rounded-2xl text-2xl', dot: 'h-4 w-4 border-2' },
}

export default function UserAvatar({
  user,
  size = 'sm',
  showStatusDot = false,
  isOnline = false,
  onClick,
  title,
  ariaLabel,
  className = '',
}) {
  const uid = getUserId(user)
  const hasAvatar = Boolean(user?.has_avatar && uid)
  const versionToken = user?.avatar_updated_at || ''
  const mediaKey = hasAvatar ? `${uid}:${versionToken}` : ''

  const [resolvedMedia, setResolvedMedia] = useState({ key: '', url: null })
  const [failedKeys, setFailedKeys] = useState({})

  useEffect(() => {
    if (!mediaKey || !hasAvatar || failedKeys[mediaKey]) return

    let active = true
    fetchProfileMediaUrl(uid, 'avatar', versionToken)
      .then((url) => {
        if (!active) return
        if (url) {
          setResolvedMedia({ key: mediaKey, url })
        } else {
          setFailedKeys((prev) => ({ ...prev, [mediaKey]: true }))
        }
      })
      .catch(() => {
        if (!active) return
        setFailedKeys((prev) => ({ ...prev, [mediaKey]: true }))
      })

    return () => {
      active = false
    }
  }, [mediaKey, hasAvatar, uid, versionToken, failedKeys])

  const imageUrl =
    mediaKey && !failedKeys[mediaKey] && resolvedMedia.key === mediaKey
      ? resolvedMedia.url
      : null

  const sizeConfig = SIZE_CLASSES[size] || SIZE_CLASSES.sm
  const initials = getUserInitials(user?.name)
  const accentClass = getAvatarAccentClass(user)

  const content = (
    <>
      {imageUrl ? (
        <img
          src={imageUrl}
          alt={user?.name || 'User avatar'}
          onError={() => setFailedKeys((prev) => ({ ...prev, [mediaKey]: true }))}
          className={`${sizeConfig.box} object-cover ring-1 ring-[#E8E3D9] dark:ring-white/15`}
        />
      ) : (
        <div
          aria-hidden="true"
          className={`${sizeConfig.box} ${accentClass} flex items-center justify-center font-semibold ring-1`}
        >
          {initials}
        </div>
      )}

      {showStatusDot && (
        <span
          aria-label={isOnline ? 'Online' : 'Offline'}
          className={`absolute -right-0.5 -bottom-0.5 rounded-full border-[#FFFFFF] dark:border-zinc-950 ${sizeConfig.dot} ${
            isOnline ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-[#8A8378] dark:bg-zinc-600'
          }`}
        />
      )}
    </>
  )

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={title}
        aria-label={ariaLabel}
        className={`relative inline-flex shrink-0 cursor-pointer pointer-events-auto select-none rounded-lg transition hover:opacity-85 ${className}`}
      >
        {content}
      </button>
    )
  }

  return (
    <div className={`relative inline-flex shrink-0 select-none ${className}`}>
      {content}
    </div>
  )
}
