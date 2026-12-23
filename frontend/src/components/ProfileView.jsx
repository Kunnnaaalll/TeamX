import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Camera,
  CheckCircle2,
  ExternalLink,
  FileText,
  FolderGit2,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  ListTodo,
  Loader2,
  Mail,
  MapPin,
  Menu,
  MessageSquare,
  Pencil,
  Plus,
  RotateCw,
  Trash2,
} from 'lucide-react'
import {
  ALLOWED_PROFILE_IMAGE_ACCEPT,
  AVATAR_MAX_BYTES,
  BANNER_MAX_BYTES,
  clearProfileMediaCache,
  fetchProfileMediaUrl,
  getBannerGradientClass,
  getUserId,
  validateProfileImage,
} from '../lib/profileMedia'
import ProjectCardsList from './ProjectCardsList'
import UserAvatar from './UserAvatar'

const EditProfileModal = lazy(() => import('./EditProfileModal'))

function formatDate(isoString) {
  if (!isoString) return '—'
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

export default function ProfileView({
  workspace,
  user,
  onOpenSidebar,
  onBackToHome,
  onProfileUpdated,
}) {
  const [profile, setProfile] = useState(null)
  const [activity, setActivity] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [refreshTick, setRefreshTick] = useState(0)
  const [editOpen, setEditOpen] = useState(false)
  const [editFocusSection, setEditFocusSection] = useState(null)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [uploadingBanner, setUploadingBanner] = useState(false)
  const [bannerState, setBannerState] = useState({ key: '', url: null })

  const avatarInputRef = useRef(null)
  const bannerInputRef = useRef(null)

  const workspaceId = workspace?.id
  const userId = getUserId(profile || user)

  useEffect(() => {
    const controller = new AbortController()
    let active = true

    axios
      .get('/api/profile/me', { signal: controller.signal })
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
        setError(err.response?.data?.detail || 'Failed to load your profile.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [refreshTick])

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
        setActivity(res.data?.activity || null)
      })
      .catch(() => {
        if (!active) return
        setActivity(null)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [workspaceId, userId, refreshTick])

  const activeProfile = profile || user
  const bannerKey =
    activeProfile?.has_banner && userId
      ? `${userId}:${activeProfile.banner_updated_at || ''}`
      : ''

  useEffect(() => {
    if (!bannerKey || !userId) return
    let active = true
    fetchProfileMediaUrl(userId, 'banner', activeProfile?.banner_updated_at || '')
      .then((url) => {
        if (!active) return
        if (url) setBannerState({ key: bannerKey, url })
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [bannerKey, userId, activeProfile?.banner_updated_at])

  const handleProfileSynced = (nextProfile) => {
    if (!nextProfile) return
    setProfile(nextProfile)
    onProfileUpdated?.(nextProfile)
  }

  const handleAvatarSelected = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    const validationErr = validateProfileImage(file, AVATAR_MAX_BYTES, 'Avatar')
    if (validationErr) {
      setActionError(validationErr)
      return
    }

    setActionError('')
    setUploadingAvatar(true)
    const formData = new FormData()
    formData.append('file', file)
    try {
      const res = await axios.post('/api/profile/me/avatar', formData)
      clearProfileMediaCache(userId, 'avatar')
      handleProfileSynced(res.data)
    } catch (err) {
      setActionError(err.response?.data?.detail || 'Failed to upload avatar.')
    } finally {
      setUploadingAvatar(false)
    }
  }

  const handleRemoveAvatar = async () => {
    setActionError('')
    setUploadingAvatar(true)
    try {
      const res = await axios.delete('/api/profile/me/avatar')
      clearProfileMediaCache(userId, 'avatar')
      handleProfileSynced(res.data)
    } catch (err) {
      setActionError(err.response?.data?.detail || 'Failed to remove avatar.')
    } finally {
      setUploadingAvatar(false)
    }
  }

  const handleBannerSelected = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return

    const validationErr = validateProfileImage(file, BANNER_MAX_BYTES, 'Banner')
    if (validationErr) {
      setActionError(validationErr)
      return
    }

    setActionError('')
    setUploadingBanner(true)
    const formData = new FormData()
    formData.append('file', file)
    try {
      const res = await axios.post('/api/profile/me/banner', formData)
      clearProfileMediaCache(userId, 'banner')
      handleProfileSynced(res.data)
    } catch (err) {
      setActionError(err.response?.data?.detail || 'Failed to upload cover banner.')
    } finally {
      setUploadingBanner(false)
    }
  }

  const handleRemoveBanner = async () => {
    setActionError('')
    setUploadingBanner(true)
    try {
      const res = await axios.delete('/api/profile/me/banner')
      clearProfileMediaCache(userId, 'banner')
      handleProfileSynced(res.data)
    } catch (err) {
      setActionError(err.response?.data?.detail || 'Failed to remove cover banner.')
    } finally {
      setUploadingBanner(false)
    }
  }

  const bannerUrl = bannerKey && bannerState.key === bannerKey ? bannerState.url : null
  const socialEntries = [
    { key: 'github', label: 'GitHub', url: activeProfile?.social_links?.github },
    { key: 'linkedin', label: 'LinkedIn', url: activeProfile?.social_links?.linkedin },
    { key: 'portfolio', label: 'Portfolio', url: activeProfile?.social_links?.portfolio },
  ].filter((item) => Boolean(item.url))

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
          {onBackToHome && (
            <button
              type="button"
              onClick={onBackToHome}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-[#D5CEC0] hover:bg-[#FAF8F5] dark:border-white/[0.08] dark:bg-zinc-900/70 dark:text-zinc-300 dark:hover:border-white/[0.16] dark:hover:text-zinc-100"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Back</span>
            </button>
          )}
          <h1 className="truncate text-sm font-semibold text-[#171719] dark:text-zinc-100">
            My Profile
          </h1>
        </div>

        <button
          type="button"
          disabled={loading || !activeProfile}
          onClick={() => {
            setEditFocusSection(null)
            setEditOpen(true)
          }}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-3.5 py-1.5 text-xs font-medium text-[#F7F5F0] shadow-xs transition hover:bg-[#27272A] disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
        >
          <Pencil className="h-3.5 w-3.5" />
          Edit Profile
        </button>
      </header>

      {/* Main Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">
        <div className="mx-auto max-w-4xl space-y-5">
          {error && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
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
          )}

          {actionError && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {actionError}
              </span>
              <button
                type="button"
                onClick={() => setActionError('')}
                className="rounded px-1.5 py-0.5 text-[11px] hover:bg-red-100 dark:hover:bg-red-900/40"
              >
                Dismiss
              </button>
            </div>
          )}

          {loading ? (
            <div className="overflow-hidden rounded-2xl border border-[#E8E3D9] bg-[#FFFFFF] shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/50">
              <div className="h-36 animate-pulse bg-[#EDE8DF] dark:bg-zinc-900" />
              <div className="space-y-3 p-6">
                <div className="h-5 w-44 animate-pulse rounded bg-[#EDE8DF] dark:bg-zinc-800" />
                <div className="h-3.5 w-64 animate-pulse rounded bg-[#F2EFE9] dark:bg-zinc-800/80" />
                <div className="h-16 w-full animate-pulse rounded-xl bg-[#F7F5F0] dark:bg-zinc-800/50" />
              </div>
            </div>
          ) : activeProfile ? (
            <>
              {/* Hero Card */}
              <section className="overflow-hidden rounded-2xl border border-[#E8E3D9] bg-[#FFFFFF] shadow-xs dark:border-white/[0.08] dark:bg-zinc-900/55 dark:shadow-xl">
                <div
                  className={`relative h-36 bg-gradient-to-r ${getBannerGradientClass(
                    activeProfile.banner_theme,
                  )} sm:h-44`}
                >
                  {bannerUrl && (
                    <img
                      src={bannerUrl}
                      alt="Profile cover banner"
                      className="h-full w-full object-cover opacity-90"
                    />
                  )}

                  <div className="absolute right-3 bottom-3 flex items-center gap-2">
                    <input
                      ref={bannerInputRef}
                      type="file"
                      accept={ALLOWED_PROFILE_IMAGE_ACCEPT}
                      onChange={handleBannerSelected}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={uploadingBanner}
                      onClick={() => bannerInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-[#171719]/80 px-2.5 py-1.5 text-xs font-medium text-[#F7F5F0] backdrop-blur-xs transition hover:bg-[#171719] disabled:opacity-50 dark:border-white/15 dark:bg-zinc-950/80 dark:text-zinc-100 dark:hover:bg-zinc-900"
                    >
                      {uploadingBanner ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ImageIcon className="h-3.5 w-3.5 text-indigo-400" />
                      )}
                      {activeProfile.has_banner ? 'Change Cover' : 'Upload Cover'}
                    </button>
                    {activeProfile.has_banner && (
                      <button
                        type="button"
                        disabled={uploadingBanner}
                        onClick={handleRemoveBanner}
                        title="Remove cover banner"
                        aria-label="Remove cover banner"
                        className="inline-flex items-center rounded-lg border border-red-400/40 bg-[#171719]/80 p-1.5 text-red-200 backdrop-blur-xs transition hover:bg-red-950/80 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="px-6 pb-6">
                  <div className="-mt-10 flex flex-wrap items-end justify-between gap-4">
                    <div className="flex items-end gap-4">
                      <div className="relative rounded-full ring-4 ring-[#FFFFFF] dark:ring-zinc-900">
                        <UserAvatar user={activeProfile} size="xl" showStatusDot isOnline />
                        <input
                          ref={avatarInputRef}
                          type="file"
                          accept={ALLOWED_PROFILE_IMAGE_ACCEPT}
                          onChange={handleAvatarSelected}
                          className="hidden"
                        />
                        <button
                          type="button"
                          disabled={uploadingAvatar}
                          onClick={() => avatarInputRef.current?.click()}
                          title="Upload profile photo"
                          aria-label="Upload profile photo"
                          className="absolute -right-1 -bottom-1 flex h-7 w-7 items-center justify-center rounded-full border border-[#E8E3D9] bg-[#FFFFFF] text-[#27272A] shadow-md transition hover:border-indigo-400 hover:bg-indigo-600 hover:text-white disabled:opacity-50 dark:border-white/15 dark:bg-zinc-900 dark:text-zinc-200"
                        >
                          {uploadingAvatar ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Camera className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2">
                      {activeProfile.has_avatar && (
                        <button
                          type="button"
                          disabled={uploadingAvatar}
                          onClick={handleRemoveAvatar}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100 disabled:opacity-50 dark:border-white/[0.08] dark:bg-zinc-950/80 dark:text-red-300 dark:hover:border-red-500/30 dark:hover:bg-red-950/30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove Photo
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditFocusSection(null)
                          setEditOpen(true)
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-3 py-1.5 text-xs font-medium text-[#27272A] transition hover:border-indigo-300 hover:bg-[#FFFFFF] hover:text-indigo-700 dark:border-white/[0.08] dark:bg-zinc-950/80 dark:text-zinc-200 dark:hover:border-indigo-500/40 dark:hover:text-indigo-200"
                      >
                        <Pencil className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                        Edit Details
                      </button>
                    </div>
                  </div>

                  <div className="mt-4">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-xl font-bold tracking-tight text-[#171719] dark:text-zinc-100">
                        {activeProfile.name}
                      </h2>
                      {(activeProfile.status_emoji || activeProfile.status_text) && (
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs text-indigo-700 dark:border-indigo-500/25 dark:bg-indigo-500/10 dark:text-indigo-200">
                          {activeProfile.status_emoji && <span>{activeProfile.status_emoji}</span>}
                          {activeProfile.status_text && <span>{activeProfile.status_text}</span>}
                        </span>
                      )}
                    </div>

                    {activeProfile.headline ? (
                      <p className="mt-1 text-sm text-[#57534E] dark:text-zinc-300">
                        {activeProfile.headline}
                      </p>
                    ) : (
                      <p className="mt-1 text-xs italic text-[#8A8378] dark:text-zinc-500">
                        Add a headline and bio so teammates know what you focus on.
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[#6B665C] dark:text-zinc-400">
                      {activeProfile.email && (
                        <span className="inline-flex items-center gap-1.5">
                          <Mail className="h-3.5 w-3.5 text-[#8A8378] dark:text-zinc-500" />
                          {activeProfile.email}
                        </span>
                      )}
                      {activeProfile.location && (
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="h-3.5 w-3.5 text-[#8A8378] dark:text-zinc-500" />
                          {activeProfile.location}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5 text-[#8A8378] dark:text-zinc-500" />
                        Joined TeamX {formatDate(activeProfile.account_created_at || activeProfile.created_at)}
                      </span>
                      {typeof activeProfile.workspaces_count === 'number' && (
                        <span className="inline-flex items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5 text-[#8A8378] dark:text-zinc-500" />
                          {activeProfile.workspaces_count}{' '}
                          {activeProfile.workspaces_count === 1 ? 'workspace' : 'workspaces'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </section>

              {/* Details Grid */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <section className="rounded-2xl border border-[#E8E3D9] bg-[#FFFFFF] p-5 shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/45 lg:col-span-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-400">
                    About
                  </h3>
                  {activeProfile.bio ? (
                    <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-[#27272A] dark:text-zinc-300">
                      {activeProfile.bio}
                    </p>
                  ) : (
                    <p className="mt-2.5 text-xs text-[#8A8378] dark:text-zinc-500">
                      No bio added yet. Click Edit Profile to tell your team about your work.
                    </p>
                  )}

                  {Array.isArray(activeProfile.skills) && activeProfile.skills.length > 0 && (
                    <div className="mt-5">
                      <h4 className="text-xs font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-400">
                        Skills &amp; Focus
                      </h4>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {activeProfile.skills.map((skill) => (
                          <span
                            key={skill}
                            className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs text-indigo-700 dark:border-indigo-500/25 dark:bg-indigo-500/10 dark:text-indigo-200"
                          >
                            {skill}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </section>

                <section className="rounded-2xl border border-[#E8E3D9] bg-[#FFFFFF] p-5 shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/45">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-400">
                    Links
                  </h3>
                  {socialEntries.length > 0 ? (
                    <div className="mt-3 space-y-2">
                      {socialEntries.map((item) => (
                        <a
                          key={item.key}
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] px-3 py-2 text-xs font-medium text-indigo-600 transition hover:border-indigo-300 hover:text-indigo-700 dark:border-white/[0.08] dark:bg-zinc-950/70 dark:text-indigo-300 dark:hover:border-indigo-500/40 dark:hover:text-indigo-200"
                        >
                          <span className="truncate">{item.label}</span>
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2.5 text-xs text-[#8A8378] dark:text-zinc-500">
                      No social links added yet.
                    </p>
                  )}
                </section>
              </div>

              {/* Projects Showcase */}
              <section className="rounded-2xl border border-[#E8E3D9] bg-[#FFFFFF] p-5 shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/45">
                <div className="mb-3.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FolderGit2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-400">
                      Projects
                    </h3>
                    {Array.isArray(activeProfile.projects) && activeProfile.projects.length > 0 && (
                      <span className="rounded-full border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-0.5 text-[10px] font-medium tabular-nums text-[#6B665C] dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-400">
                        {activeProfile.projects.length}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditFocusSection('projects')
                      setEditOpen(true)
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-indigo-300 hover:bg-[#FFFFFF] hover:text-indigo-700 dark:border-white/[0.08] dark:bg-zinc-950/80 dark:text-zinc-200 dark:hover:border-indigo-500/40 dark:hover:text-indigo-200"
                  >
                    <Plus className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                    Add project
                  </button>
                </div>

                <ProjectCardsList
                  projects={activeProfile.projects}
                  emptyMessage="Showcase what you're building by adding a project."
                />
              </section>

              {/* Active Workspace Activity */}
              {workspace && activity && (
                <section className="rounded-2xl border border-[#E8E3D9] bg-[#FFFFFF] p-5 shadow-2xs dark:border-white/[0.08] dark:bg-zinc-900/45">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-400">
                      Activity in {workspace.name}
                    </h3>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div className="rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-3 dark:border-white/[0.06] dark:bg-zinc-950/60">
                      <ListTodo className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                      <div className="mt-1.5 text-lg font-semibold tabular-nums text-[#171719] dark:text-zinc-100">
                        {activity.tasks_assigned_count ?? 0}
                      </div>
                      <div className="text-[11px] text-[#6B665C] dark:text-zinc-500">Tasks Assigned</div>
                    </div>
                    <div className="rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-3 dark:border-white/[0.06] dark:bg-zinc-950/60">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                      <div className="mt-1.5 text-lg font-semibold tabular-nums text-[#171719] dark:text-zinc-100">
                        {activity.tasks_completed_count ?? 0}
                      </div>
                      <div className="text-[11px] text-[#6B665C] dark:text-zinc-500">Tasks Done</div>
                    </div>
                    <div className="rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-3 dark:border-white/[0.06] dark:bg-zinc-950/60">
                      <FileText className="h-4 w-4 text-violet-600 dark:text-violet-400" />
                      <div className="mt-1.5 text-lg font-semibold tabular-nums text-[#171719] dark:text-zinc-100">
                        {activity.docs_count ?? 0}
                      </div>
                      <div className="text-[11px] text-[#6B665C] dark:text-zinc-500">Docs Created</div>
                    </div>
                    <div className="rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-3 dark:border-white/[0.06] dark:bg-zinc-950/60">
                      <FolderOpen className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                      <div className="mt-1.5 text-lg font-semibold tabular-nums text-[#171719] dark:text-zinc-100">
                        {activity.files_uploaded_count ?? 0}
                      </div>
                      <div className="text-[11px] text-[#6B665C] dark:text-zinc-500">Files Uploaded</div>
                    </div>
                    <div className="col-span-2 rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-3 dark:border-white/[0.06] dark:bg-zinc-950/60 sm:col-span-1">
                      <MessageSquare className="h-4 w-4 text-amber-600 dark:text-amber-400" />
                      <div className="mt-1.5 text-lg font-semibold tabular-nums text-[#171719] dark:text-zinc-100">
                        {activity.messages_sent_count ?? 0}
                      </div>
                      <div className="text-[11px] text-[#6B665C] dark:text-zinc-500">Messages Sent</div>
                    </div>
                  </div>
                </section>
              )}
            </>
          ) : null}
        </div>
      </div>

      {editOpen && (
        <Suspense fallback={null}>
          <EditProfileModal
            open={editOpen}
            profile={activeProfile}
            initialFocusSection={editFocusSection}
            onClose={() => {
              setEditOpen(false)
              setEditFocusSection(null)
            }}
            onProfileUpdated={handleProfileSynced}
          />
        </Suspense>
      )}
    </div>
  )
}
