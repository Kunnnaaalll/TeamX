import { useEffect, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ExternalLink,
  FileText,
  FolderOpen,
  ListTodo,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  RotateCw,
  X,
} from 'lucide-react'
import {
  fetchProfileMediaUrl,
  getBannerGradientClass,
  getUserId,
} from '../lib/profileMedia'
import ProjectCardsList from './ProjectCardsList'
import UserAvatar from './UserAvatar'

const ROLE_BADGE_CLASSES = {
  owner:
    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  admin:
    'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300',
  member:
    'border-[#E8E3D9] bg-[#FAF8F5] text-[#27272A] dark:border-white/10 dark:bg-zinc-800/80 dark:text-zinc-300',
}

function formatDate(isoString) {
  if (!isoString) return '—'
  const d = new Date(isoString)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

function MemberProfileDialog({
  workspaceId,
  userId,
  currentUserId,
  onlineUserIds = [],
  onClose,
  onEditMyProfile,
}) {
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(Boolean(workspaceId && userId))
  const [error, setError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [bannerState, setBannerState] = useState({ key: '', url: null })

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

  useEffect(() => {
    if (!workspaceId || !userId) return

    const controller = new AbortController()
    let active = true

    axios
      .get(`/api/workspaces/${workspaceId}/members/${userId}/profile`, {
        signal: controller.signal,
      })
      .then((res) => {
        if (!active) return
        setProfile(res.data || null)
        setError('')
      })
      .catch((err) => {
        if (axios.isCancel(err) || err.name === 'CanceledError' || err.name === 'AbortError') {
          return
        }
        if (!active) return
        setError(err.response?.data?.detail || 'Failed to load member profile.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [workspaceId, userId, refreshTick])

  const targetId = getUserId(profile) || String(userId || '')
  const bannerKey = profile?.has_banner && targetId ? `${targetId}:${profile.banner_updated_at || ''}` : ''

  useEffect(() => {
    if (!bannerKey || !targetId) return
    let active = true
    fetchProfileMediaUrl(targetId, 'banner', profile?.banner_updated_at || '')
      .then((url) => {
        if (!active) return
        if (url) setBannerState({ key: bannerKey, url })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [bannerKey, targetId, profile?.banner_updated_at])

  const bannerUrl = bannerKey && bannerState.key === bannerKey ? bannerState.url : null
  const isOnline = Boolean(
    profile?.is_online ||
      (onlineUserIds || []).some((id) => String(id) === String(userId)),
  )
  const isSelf = Boolean(currentUserId && String(currentUserId) === String(userId))

  const socialEntries = [
    { key: 'github', label: 'GitHub', url: profile?.social_links?.github },
    { key: 'linkedin', label: 'LinkedIn', url: profile?.social_links?.linkedin },
    { key: 'portfolio', label: 'Portfolio', url: profile?.social_links?.portfolio },
  ].filter((item) => Boolean(item.url))

  const activity = profile?.activity || {}

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 px-4 py-6 backdrop-blur-xs"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Member Profile"
        className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#E8E3D9] bg-[#FDFCF9] shadow-2xl dark:border-white/[0.08] dark:bg-zinc-900"
      >
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 p-12 text-sm text-[#6B665C] dark:text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-600 dark:text-indigo-400" />
            <span>Loading member profile...</span>
          </div>
        ) : error ? (
          <div className="p-6">
            <div className="flex items-center justify-between border-b border-[#E8E3D9] pb-3 dark:border-white/[0.08]">
              <h2 className="text-sm font-semibold text-[#171719] dark:text-zinc-100">
                Member Profile
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close member profile"
                className="rounded-lg p-1 text-[#6B665C] hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {error}
              </span>
              <button
                type="button"
                onClick={() => {
                  setLoading(true)
                  setError('')
                  setRefreshTick((t) => t + 1)
                }}
                className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-[#FFFFFF] px-2.5 py-1 font-medium text-red-700 hover:bg-red-100 dark:border-red-500/30 dark:bg-red-950/60 dark:text-red-200 dark:hover:bg-red-900/60"
              >
                <RotateCw className="h-3 w-3" />
                Retry
              </button>
            </div>
          </div>
        ) : profile ? (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {/* Banner */}
            <div
              className={`relative h-28 bg-gradient-to-r ${getBannerGradientClass(
                profile.banner_theme,
              )}`}
            >
              {bannerUrl && (
                <img
                  src={bannerUrl}
                  alt="Cover banner"
                  className="h-full w-full object-cover opacity-90"
                />
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close member profile"
                className="absolute top-3 right-3 rounded-lg border border-white/15 bg-black/55 p-1.5 text-zinc-200 backdrop-blur-xs transition hover:bg-black/75 hover:text-white dark:border-white/10 dark:bg-zinc-950/75 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="px-6 pb-6">
              <div className="-mt-8 flex items-end justify-between gap-3">
                <UserAvatar user={profile} size="lg" showStatusDot isOnline={isOnline} />
                {isSelf && onEditMyProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose()
                      onEditMyProfile()
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#27272A] shadow-2xs transition hover:border-indigo-300 hover:text-indigo-700 dark:border-white/[0.08] dark:bg-zinc-950/90 dark:text-zinc-200 dark:hover:border-indigo-500/40 dark:hover:text-indigo-200"
                  >
                    <Pencil className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                    Edit My Profile
                  </button>
                )}
              </div>

              <div className="mt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg font-semibold text-[#171719] dark:text-zinc-100">
                    {profile.name}
                  </h2>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize ${
                      ROLE_BADGE_CLASSES[profile.workspace_role] || ROLE_BADGE_CLASSES.member
                    }`}
                  >
                    {profile.workspace_role || 'member'}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      isOnline
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                        : 'border-[#E8E3D9] bg-[#FAF8F5] text-[#6B665C] dark:border-white/[0.08] dark:bg-zinc-800/70 dark:text-zinc-400'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isOnline ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-[#9B958B] dark:bg-zinc-500'
                      }`}
                    />
                    {isOnline ? 'Online' : 'Offline'}
                  </span>
                </div>

                {profile.headline && (
                  <p className="mt-0.5 text-sm text-[#52525B] dark:text-zinc-300">
                    {profile.headline}
                  </p>
                )}

                {(profile.status_emoji || profile.status_text) && (
                  <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs text-indigo-700 dark:border-indigo-500/25 dark:bg-indigo-500/10 dark:text-indigo-200">
                    {profile.status_emoji && <span>{profile.status_emoji}</span>}
                    {profile.status_text && <span>{profile.status_text}</span>}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#6B665C] dark:text-zinc-400">
                  {profile.email && (
                    <span className="inline-flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 text-[#857F74] dark:text-zinc-500" />
                      {profile.email}
                    </span>
                  )}
                  {profile.location && (
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 text-[#857F74] dark:text-zinc-500" />
                      {profile.location}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-[#857F74] dark:text-zinc-500" />
                    Joined workspace {formatDate(profile.workspace_joined_at)}
                  </span>
                </div>
              </div>

              {profile.bio && (
                <div className="mt-4 rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-3.5 text-xs leading-relaxed text-[#27272A] dark:border-white/[0.06] dark:bg-zinc-950/60 dark:text-zinc-300">
                  {profile.bio}
                </div>
              )}

              {Array.isArray(profile.skills) && profile.skills.length > 0 && (
                <div className="mt-4">
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-500">
                    Skills
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {profile.skills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-full border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-0.5 text-xs text-[#27272A] dark:border-white/[0.08] dark:bg-zinc-950/80 dark:text-zinc-300"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {socialEntries.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {socialEntries.map((link) => (
                    <a
                      key={link.key}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-indigo-600 transition hover:border-indigo-300 hover:text-indigo-700 dark:border-white/[0.08] dark:bg-zinc-950/70 dark:text-indigo-300 dark:hover:border-indigo-500/40 dark:hover:text-indigo-200"
                    >
                      <span>{link.label}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ))}
                </div>
              )}

              {/* Projects */}
              <div className="mt-5 border-t border-[#E8E3D9] pt-4 dark:border-white/[0.08]">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-500">
                    Projects
                  </span>
                  {Array.isArray(profile.projects) && profile.projects.length > 0 && (
                    <span className="text-[11px] tabular-nums text-[#6B665C] dark:text-zinc-500">
                      {profile.projects.length}
                    </span>
                  )}
                </div>
                <ProjectCardsList
                  projects={profile.projects}
                  emptyMessage="No projects added yet."
                  compact
                />
              </div>

              {/* Workspace Activity Summary */}
              <div className="mt-5 border-t border-[#E8E3D9] pt-4 dark:border-white/[0.08]">
                <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-500">
                  Workspace Activity
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                  <div className="rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-2.5 text-center dark:border-white/[0.06] dark:bg-zinc-950/60">
                    <ListTodo className="mx-auto h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                    <div className="mt-1 text-base font-semibold tabular-nums text-[#171719] dark:text-zinc-100">
                      {activity.tasks_assigned_count ?? 0}
                    </div>
                    <div className="text-[10px] text-[#6B665C] dark:text-zinc-500">Assigned</div>
                  </div>
                  <div className="rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-2.5 text-center dark:border-white/[0.06] dark:bg-zinc-950/60">
                    <CheckCircle2 className="mx-auto h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    <div className="mt-1 text-base font-semibold tabular-nums text-[#171719] dark:text-zinc-100">
                      {activity.tasks_completed_count ?? 0}
                    </div>
                    <div className="text-[10px] text-[#6B665C] dark:text-zinc-500">Completed</div>
                  </div>
                  <div className="rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-2.5 text-center dark:border-white/[0.06] dark:bg-zinc-950/60">
                    <FileText className="mx-auto h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
                    <div className="mt-1 text-base font-semibold tabular-nums text-[#171719] dark:text-zinc-100">
                      {activity.docs_count ?? 0}
                    </div>
                    <div className="text-[10px] text-[#6B665C] dark:text-zinc-500">Docs</div>
                  </div>
                  <div className="rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-2.5 text-center dark:border-white/[0.06] dark:bg-zinc-950/60">
                    <FolderOpen className="mx-auto h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
                    <div className="mt-1 text-base font-semibold tabular-nums text-[#171719] dark:text-zinc-100">
                      {activity.files_uploaded_count ?? 0}
                    </div>
                    <div className="text-[10px] text-[#6B665C] dark:text-zinc-500">Files</div>
                  </div>
                  <div className="col-span-2 rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-2.5 text-center dark:border-white/[0.06] dark:bg-zinc-950/60 sm:col-span-1">
                    <MessageSquare className="mx-auto h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    <div className="mt-1 text-base font-semibold tabular-nums text-[#171719] dark:text-zinc-100">
                      {activity.messages_sent_count ?? 0}
                    </div>
                    <div className="text-[10px] text-[#6B665C] dark:text-zinc-500">Messages</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  )
}

export default function MemberProfileModal({
  open,
  workspaceId,
  userId,
  currentUserId,
  onlineUserIds = [],
  onClose,
  onEditMyProfile,
}) {
  if (!open || !workspaceId || !userId) return null
  return (
    <MemberProfileDialog
      key={`${workspaceId}:${userId}`}
      workspaceId={workspaceId}
      userId={userId}
      currentUserId={currentUserId}
      onlineUserIds={onlineUserIds}
      onClose={onClose}
      onEditMyProfile={onEditMyProfile}
    />
  )
}
