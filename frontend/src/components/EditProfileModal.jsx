import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  Camera,
  Check,
  FolderGit2,
  Globe,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import {
  ALLOWED_PROFILE_IMAGE_ACCEPT,
  AVATAR_MAX_BYTES,
  BANNER_MAX_BYTES,
  BANNER_THEME_OPTIONS,
  clearProfileMediaCache,
  getBannerGradientClass,
  getUserId,
  isSafeHttpUrl,
  validateProfileImage,
} from '../lib/profileMedia'
import UserAvatar from './UserAvatar'

const EMPTY_PROJECT_DRAFT = {
  id: '',
  title: '',
  role: '',
  status: 'active',
  description: '',
  tech_stack: [],
  link: '',
}

const STATUS_PRESETS = [
  { emoji: '💻', text: 'Heads down' },
  { emoji: '🎯', text: 'In deep focus' },
  { emoji: '☕', text: 'Taking a break' },
  { emoji: '📅', text: 'In meetings' },
  { emoji: '🚀', text: 'Shipping' },
]

function EditProfileDialog({
  profile,
  initialFocusSection = null,
  onClose,
  onProfileUpdated,
}) {
  const uid = getUserId(profile)
  const [name, setName] = useState(profile?.name || '')
  const [headline, setHeadline] = useState(profile?.headline || '')
  const [statusEmoji, setStatusEmoji] = useState(profile?.status_emoji || '')
  const [statusText, setStatusText] = useState(profile?.status_text || '')
  const [location, setLocation] = useState(profile?.location || '')
  const [bio, setBio] = useState(profile?.bio || '')
  const [skills, setSkills] = useState(Array.isArray(profile?.skills) ? profile.skills : [])
  const [skillInput, setSkillInput] = useState('')
  const [github, setGithub] = useState(profile?.social_links?.github || '')
  const [linkedin, setLinkedin] = useState(profile?.social_links?.linkedin || '')
  const [portfolio, setPortfolio] = useState(profile?.social_links?.portfolio || '')
  const [bannerTheme, setBannerTheme] = useState(profile?.banner_theme || 'obsidian-indigo')

  const [projects, setProjects] = useState(
    Array.isArray(profile?.projects) ? profile.projects : [],
  )
  const [projectFormOpen, setProjectFormOpen] = useState(
    () => initialFocusSection === 'projects',
  )
  const [editingProjectIndex, setEditingProjectIndex] = useState(-1)
  const [projectDraft, setProjectDraft] = useState(EMPTY_PROJECT_DRAFT)
  const [projectTechInput, setProjectTechInput] = useState('')

  const [saving, setSaving] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const [uploadingBanner, setUploadingBanner] = useState(false)
  const [error, setError] = useState('')

  const avatarInputRef = useRef(null)
  const bannerInputRef = useRef(null)
  const projectsSectionRef = useRef(null)

  useEffect(() => {
    if (initialFocusSection === 'projects' && projectsSectionRef.current) {
      const timer = setTimeout(() => {
        projectsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 60)
      return () => clearTimeout(timer)
    }
    return undefined
  }, [initialFocusSection])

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

  const handleAddSkill = () => {
    const cleaned = skillInput.trim().replace(/\s+/g, ' ').slice(0, 30)
    if (!cleaned) return
    if (skills.length >= 12) {
      setError('You can add up to 12 skills.')
      return
    }
    if (skills.some((s) => s.toLowerCase() === cleaned.toLowerCase())) {
      setSkillInput('')
      return
    }
    setError('')
    setSkills((prev) => [...prev, cleaned])
    setSkillInput('')
  }

  const handleAvatarSelected = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const validationErr = validateProfileImage(file, AVATAR_MAX_BYTES, 'Avatar')
    if (validationErr) {
      setError(validationErr)
      return
    }

    setError('')
    setUploadingAvatar(true)
    const formData = new FormData()
    formData.append('file', file)
    try {
      const res = await axios.post('/api/profile/me/avatar', formData)
      clearProfileMediaCache(uid, 'avatar')
      onProfileUpdated?.(res.data)
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to upload avatar.')
    } finally {
      setUploadingAvatar(false)
    }
  }

  const handleRemoveAvatar = async () => {
    setError('')
    setUploadingAvatar(true)
    try {
      const res = await axios.delete('/api/profile/me/avatar')
      clearProfileMediaCache(uid, 'avatar')
      onProfileUpdated?.(res.data)
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to remove avatar.')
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
      setError(validationErr)
      return
    }

    setError('')
    setUploadingBanner(true)
    const formData = new FormData()
    formData.append('file', file)
    try {
      const res = await axios.post('/api/profile/me/banner', formData)
      clearProfileMediaCache(uid, 'banner')
      onProfileUpdated?.(res.data)
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to upload cover banner.')
    } finally {
      setUploadingBanner(false)
    }
  }

  const handleRemoveBanner = async () => {
    setError('')
    setUploadingBanner(true)
    try {
      const res = await axios.delete('/api/profile/me/banner')
      clearProfileMediaCache(uid, 'banner')
      onProfileUpdated?.(res.data)
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to remove cover banner.')
    } finally {
      setUploadingBanner(false)
    }
  }

  const openAddProject = () => {
    if (projects.length >= 12) {
      setError('You can add up to 12 projects.')
      return
    }
    setError('')
    setEditingProjectIndex(-1)
    setProjectDraft(EMPTY_PROJECT_DRAFT)
    setProjectTechInput('')
    setProjectFormOpen(true)
  }

  const openEditProject = (index) => {
    const item = projects[index]
    if (!item) return
    setError('')
    setEditingProjectIndex(index)
    setProjectDraft({
      id: item.id || '',
      title: item.title || '',
      role: item.role || '',
      status: item.status || 'active',
      description: item.description || '',
      tech_stack: Array.isArray(item.tech_stack) ? item.tech_stack : [],
      link: item.link || '',
    })
    setProjectTechInput('')
    setProjectFormOpen(true)
  }

  const handleAddProjectTech = () => {
    const cleaned = projectTechInput.trim().replace(/\s+/g, ' ').slice(0, 24)
    if (!cleaned) return
    const currentStack = projectDraft.tech_stack || []
    if (currentStack.length >= 8) {
      setError('A project can include up to 8 tech stack tags.')
      return
    }
    if (currentStack.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      setProjectTechInput('')
      return
    }
    setError('')
    setProjectDraft((prev) => ({
      ...prev,
      tech_stack: [...(prev.tech_stack || []), cleaned],
    }))
    setProjectTechInput('')
  }

  const buildValidatedDraftProject = () => {
    const trimmedTitle = projectDraft.title.trim()
    if (!trimmedTitle) {
      return { error: 'Project title cannot be empty.' }
    }
    const trimmedLink = projectDraft.link.trim()
    if (trimmedLink && !isSafeHttpUrl(trimmedLink)) {
      return { error: 'Project link must be a valid http:// or https:// URL.' }
    }
    return {
      item: {
        id: projectDraft.id || `proj-${Date.now().toString(36)}`,
        title: trimmedTitle.slice(0, 80),
        role: projectDraft.role.trim().slice(0, 60) || null,
        status: projectDraft.status || 'active',
        description: projectDraft.description.trim().slice(0, 300) || null,
        tech_stack: Array.isArray(projectDraft.tech_stack) ? projectDraft.tech_stack : [],
        link: trimmedLink || null,
      },
    }
  }

  const handleSaveProjectDraft = () => {
    const { item, error: draftErr } = buildValidatedDraftProject()
    if (draftErr) {
      setError(draftErr)
      return
    }
    setError('')
    setProjects((prev) => {
      if (editingProjectIndex >= 0 && editingProjectIndex < prev.length) {
        return prev.map((existing, idx) => (idx === editingProjectIndex ? item : existing))
      }
      return [...prev, item]
    })
    setProjectFormOpen(false)
    setEditingProjectIndex(-1)
    setProjectDraft(EMPTY_PROJECT_DRAFT)
    setProjectTechInput('')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving) return

    const trimmedName = name.trim()
    if (!trimmedName) {
      setError('Display name cannot be empty.')
      return
    }

    let finalProjects = projects
    if (projectFormOpen && (projectDraft.title.trim() || projectDraft.description.trim() || projectDraft.link.trim())) {
      const { item, error: draftErr } = buildValidatedDraftProject()
      if (draftErr) {
        setError(draftErr)
        return
      }
      if (editingProjectIndex >= 0 && editingProjectIndex < projects.length) {
        finalProjects = projects.map((existing, idx) =>
          idx === editingProjectIndex ? item : existing,
        )
      } else {
        finalProjects = [...projects, item]
      }
    }

    if (finalProjects.length > 12) {
      setError('You can add up to 12 projects.')
      return
    }

    setError('')
    setSaving(true)
    try {
      const res = await axios.patch('/api/profile/me', {
        name: trimmedName,
        headline: headline.trim() || null,
        status_emoji: statusEmoji.trim() || null,
        status_text: statusText.trim() || null,
        location: location.trim() || null,
        bio: bio.trim() || null,
        skills,
        projects: finalProjects,
        social_links: {
          github: github.trim() || null,
          linkedin: linkedin.trim() || null,
          portfolio: portfolio.trim() || null,
        },
        banner_theme: bannerTheme,
      })
      onProfileUpdated?.(res.data)
      onClose()
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to save profile changes.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-6 backdrop-blur-xs dark:bg-black/75"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Edit Profile"
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E8E3D9] bg-[#FDFCF9] shadow-2xl dark:border-white/[0.08] dark:bg-zinc-900"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-[#E8E3D9] px-5 py-4 dark:border-white/[0.08]">
          <h2 className="text-sm font-semibold text-[#171719] dark:text-zinc-100">Edit Profile</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit profile modal"
            className="rounded-lg p-1 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Avatar & Cover Banner Controls */}
          <div className="rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] p-4 dark:border-white/[0.08] dark:bg-zinc-950/60">
            <div
              className={`relative h-20 overflow-hidden rounded-lg border border-[#E8E3D9] bg-gradient-to-r ${getBannerGradientClass(
                bannerTheme,
              )} dark:border-white/[0.08]`}
            >
              <div className="flex h-full items-center justify-end gap-2 px-3">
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-[#171719]/80 px-2.5 py-1.5 text-[11px] font-medium text-[#F7F5F0] backdrop-blur-xs transition hover:bg-[#171719] disabled:opacity-50 dark:border-white/15 dark:bg-zinc-950/80 dark:text-zinc-100 dark:hover:bg-zinc-900"
                >
                  {uploadingBanner ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ImageIcon className="h-3.5 w-3.5 text-indigo-400" />
                  )}
                  {profile?.has_banner ? 'Change Banner' : 'Upload Banner'}
                </button>
                {profile?.has_banner && (
                  <button
                    type="button"
                    disabled={uploadingBanner}
                    onClick={handleRemoveBanner}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-400/40 bg-[#171719]/80 px-2 py-1.5 text-[11px] font-medium text-red-200 transition hover:bg-red-950/80 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <UserAvatar user={profile} size="lg" />
                <div>
                  <div className="text-xs font-medium text-[#171719] dark:text-zinc-200">
                    Profile Photo (DP)
                  </div>
                  <div className="text-[11px] text-[#6B665C] dark:text-zinc-500">
                    JPG, PNG, or WebP up to 2 MB (Banners up to 3 MB)
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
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
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#27272A] transition hover:border-indigo-300 hover:text-indigo-700 disabled:opacity-50 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-500/40 dark:hover:text-indigo-200"
                >
                  {uploadingAvatar ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Camera className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  )}
                  {profile?.has_avatar ? 'Change Photo' : 'Upload Photo'}
                </button>
                {profile?.has_avatar && (
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={handleRemoveAvatar}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-100 disabled:opacity-50 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-red-300 dark:hover:border-red-500/30 dark:hover:bg-red-950/30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Basic Info */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#27272A] dark:text-zinc-300">
                Display Name *
              </label>
              <input
                type="text"
                required
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-2 text-sm text-[#171719] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#27272A] dark:text-zinc-300">
                Headline
              </label>
              <input
                type="text"
                maxLength={100}
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder="e.g. Full-Stack Developer"
                className="w-full rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-2 text-sm text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-600"
              />
            </div>
          </div>

          {/* Status */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-[#27272A] dark:text-zinc-300">
                Status
              </label>
              {(statusEmoji || statusText) && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusEmoji('')
                    setStatusText('')
                  }}
                  className="text-[11px] text-[#6B665C] hover:text-[#171719] dark:text-zinc-400 dark:hover:text-zinc-200"
                >
                  Clear status
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={8}
                value={statusEmoji}
                onChange={(e) => setStatusEmoji(e.target.value)}
                placeholder="😀"
                aria-label="Status emoji"
                className="w-16 shrink-0 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-2.5 py-2 text-center text-sm text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-600"
              />
              <input
                type="text"
                maxLength={80}
                value={statusText}
                onChange={(e) => setStatusText(e.target.value)}
                placeholder="What are you working on?"
                aria-label="Status text"
                className="min-w-0 flex-1 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-2 text-sm text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-600"
              />
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {STATUS_PRESETS.map((preset) => (
                <button
                  key={preset.text}
                  type="button"
                  onClick={() => {
                    setStatusEmoji(preset.emoji)
                    setStatusText(preset.text)
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-0.5 text-[11px] text-[#27272A] transition hover:border-indigo-300 hover:bg-[#FFFFFF] hover:text-[#171719] dark:border-white/[0.08] dark:bg-zinc-950/70 dark:text-zinc-300 dark:hover:border-indigo-500/40 dark:hover:text-zinc-100"
                >
                  <span>{preset.emoji}</span>
                  <span>{preset.text}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Location & Banner Theme */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-[#27272A] dark:text-zinc-300">
                <MapPin className="h-3.5 w-3.5 text-[#8A8378] dark:text-zinc-400" />
                Location / Timezone
              </label>
              <input
                type="text"
                maxLength={80}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Bengaluru, IST"
                className="w-full rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-2 text-sm text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-600"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#27272A] dark:text-zinc-300">
                Fallback Banner Theme
              </label>
              <div className="grid grid-cols-6 gap-1.5 pt-1">
                {BANNER_THEME_OPTIONS.map((theme) => {
                  const selected = bannerTheme === theme.id
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      title={theme.label}
                      aria-label={theme.label}
                      aria-pressed={selected}
                      onClick={() => setBannerTheme(theme.id)}
                      className={`relative h-8 rounded-lg border bg-gradient-to-br ${theme.swatchClass} transition ${
                        selected
                          ? 'border-indigo-500 ring-2 ring-indigo-500/40 dark:border-indigo-400'
                          : 'border-[#E8E3D9] hover:border-[#8A8378] dark:border-white/10 dark:hover:border-white/30'
                      }`}
                    >
                      {selected && (
                        <Check className="mx-auto h-3.5 w-3.5 text-white drop-shadow" />
                      )}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          {/* Bio */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-[#27272A] dark:text-zinc-300">
                About / Bio
              </label>
              <span className="text-[11px] tabular-nums text-[#8A8378] dark:text-zinc-500">
                {bio.length}/600
              </span>
            </div>
            <textarea
              rows={3}
              maxLength={600}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Share what you focus on, areas of ownership, or working preferences..."
              className="w-full resize-none rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-2 text-sm text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-600"
            />
          </div>

          {/* Skills */}
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-[#27272A] dark:text-zinc-300">
                Skills &amp; Focus Areas
              </label>
              <span className="text-[11px] tabular-nums text-[#8A8378] dark:text-zinc-500">
                {skills.length}/12
              </span>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                maxLength={30}
                value={skillInput}
                onChange={(e) => setSkillInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleAddSkill()
                  }
                }}
                placeholder="Add skill (e.g. React, FastAPI) and press Enter"
                className="min-w-0 flex-1 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-600"
              />
              <button
                type="button"
                disabled={!skillInput.trim() || skills.length >= 12}
                onClick={handleAddSkill}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-3 py-1.5 text-xs font-medium text-[#27272A] transition hover:border-indigo-300 hover:bg-[#FFFFFF] disabled:opacity-40 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-indigo-500/40"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
            {skills.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {skills.map((skill) => (
                  <span
                    key={skill}
                    className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-xs text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-200"
                  >
                    {skill}
                    <button
                      type="button"
                      onClick={() => setSkills((prev) => prev.filter((s) => s !== skill))}
                      aria-label={`Remove skill ${skill}`}
                      className="rounded-full p-0.5 text-indigo-600 hover:bg-indigo-100 hover:text-indigo-900 dark:text-indigo-300 dark:hover:bg-indigo-500/20 dark:hover:text-white"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Social Links */}
          <div className="space-y-2.5">
            <label className="flex items-center gap-1.5 text-xs font-medium text-[#27272A] dark:text-zinc-300">
              <Globe className="h-3.5 w-3.5 text-[#8A8378] dark:text-zinc-400" />
              Social Links (http:// or https://)
            </label>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <input
                type="url"
                value={github}
                onChange={(e) => setGithub(e.target.value)}
                placeholder="https://github.com/username"
                aria-label="GitHub URL"
                className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-600"
              />
              <input
                type="url"
                value={linkedin}
                onChange={(e) => setLinkedin(e.target.value)}
                placeholder="https://linkedin.com/in/..."
                aria-label="LinkedIn URL"
                className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-600"
              />
              <input
                type="url"
                value={portfolio}
                onChange={(e) => setPortfolio(e.target.value)}
                placeholder="https://your-site.dev"
                aria-label="Portfolio URL"
                className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#171719] placeholder-[#9B958B] outline-none transition focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-600"
              />
            </div>
          </div>

          {/* Projects Editor */}
          <div
            ref={projectsSectionRef}
            id="profile-projects-section"
            className="space-y-3 border-t border-[#E8E3D9] pt-4 dark:border-white/[0.08]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderGit2 className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                <span className="text-xs font-medium text-[#171719] dark:text-zinc-200">
                  Projects ({projects.length}/12)
                </span>
              </div>
              {!projectFormOpen && (
                <button
                  type="button"
                  disabled={projects.length >= 12}
                  onClick={openAddProject}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-indigo-300 hover:bg-[#FFFFFF] hover:text-indigo-700 disabled:opacity-40 dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-indigo-500/40 dark:hover:text-indigo-200"
                >
                  <Plus className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  Add Project
                </button>
              )}
            </div>

            {projects.length > 0 && (
              <div className="space-y-2">
                {projects.map((proj, idx) => (
                  <div
                    key={proj.id || idx}
                    className="flex items-start justify-between gap-3 rounded-xl border border-[#E8E3D9] bg-[#FAF8F5] px-3.5 py-2.5 dark:border-white/[0.08] dark:bg-zinc-950/60"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-[#171719] dark:text-zinc-100">
                          {proj.title}
                        </span>
                        {proj.role && (
                          <span className="rounded bg-[#FFFFFF] px-1.5 py-0.5 text-[10px] text-[#57534E] ring-1 ring-[#E8E3D9] dark:bg-zinc-900 dark:text-zinc-400 dark:ring-0">
                            {proj.role}
                          </span>
                        )}
                        <span className="rounded-full border border-[#E8E3D9] bg-[#FFFFFF] px-2 py-0.2 text-[10px] capitalize text-[#27272A] dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-300">
                          {proj.status || 'active'}
                        </span>
                      </div>
                      {proj.description && (
                        <p className="mt-1 line-clamp-1 text-[11px] text-[#6B665C] dark:text-zinc-400">
                          {proj.description}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditProject(idx)}
                        aria-label={`Edit project ${proj.title}`}
                        className="rounded-md p-1 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setProjects((prev) => prev.filter((_, i) => i !== idx))
                          if (editingProjectIndex === idx) {
                            setProjectFormOpen(false)
                            setEditingProjectIndex(-1)
                          }
                        }}
                        aria-label={`Remove project ${proj.title}`}
                        className="rounded-md p-1 text-[#8A8378] transition hover:bg-red-50 hover:text-red-600 dark:text-zinc-500 dark:hover:bg-red-500/10 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {projectFormOpen && (
              <div className="space-y-3 rounded-xl border border-indigo-200 bg-[#FAF8F5] p-3.5 dark:border-indigo-500/30 dark:bg-zinc-950/80">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-indigo-700 dark:text-indigo-200">
                    {editingProjectIndex >= 0 ? 'Edit Project' : 'New Project'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setProjectFormOpen(false)
                      setEditingProjectIndex(-1)
                      setProjectDraft(EMPTY_PROJECT_DRAFT)
                    }}
                    className="text-[11px] text-[#6B665C] hover:text-[#171719] dark:text-zinc-400 dark:hover:text-zinc-200"
                  >
                    Cancel
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <input
                    type="text"
                    maxLength={80}
                    value={projectDraft.title}
                    onChange={(e) =>
                      setProjectDraft((prev) => ({ ...prev, title: e.target.value }))
                    }
                    placeholder="Project title *"
                    aria-label="Project title"
                    className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#171719] placeholder-[#9B958B] outline-none focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder-zinc-600 sm:col-span-2"
                  />
                  <select
                    value={projectDraft.status}
                    onChange={(e) =>
                      setProjectDraft((prev) => ({ ...prev, status: e.target.value }))
                    }
                    aria-label="Project status"
                    className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#171719] outline-none focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    <option value="active">Active</option>
                    <option value="completed">Completed</option>
                    <option value="paused">Paused</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    maxLength={60}
                    value={projectDraft.role}
                    onChange={(e) =>
                      setProjectDraft((prev) => ({ ...prev, role: e.target.value }))
                    }
                    placeholder="Your role (e.g. Lead Maintainer)"
                    aria-label="Project role"
                    className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#171719] placeholder-[#9B958B] outline-none focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder-zinc-600"
                  />
                  <input
                    type="url"
                    maxLength={300}
                    value={projectDraft.link}
                    onChange={(e) =>
                      setProjectDraft((prev) => ({ ...prev, link: e.target.value }))
                    }
                    placeholder="Project link (https://...)"
                    aria-label="Project link"
                    className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#171719] placeholder-[#9B958B] outline-none focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder-zinc-600"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px] text-[#8A8378] dark:text-zinc-500">
                    <span>Description</span>
                    <span className="tabular-nums">{projectDraft.description.length}/300</span>
                  </div>
                  <textarea
                    rows={2}
                    maxLength={300}
                    value={projectDraft.description}
                    onChange={(e) =>
                      setProjectDraft((prev) => ({ ...prev, description: e.target.value }))
                    }
                    placeholder="Brief overview of what this project does and your impact..."
                    aria-label="Project description"
                    className="w-full resize-none rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#171719] placeholder-[#9B958B] outline-none focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder-zinc-600"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px] text-[#8A8378] dark:text-zinc-500">
                    <span>Tech stack (up to 8)</span>
                    <span className="tabular-nums">{projectDraft.tech_stack.length}/8</span>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      maxLength={24}
                      value={projectTechInput}
                      onChange={(e) => setProjectTechInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleAddProjectTech()
                        }
                      }}
                      placeholder="e.g. FastAPI, React, MongoDB"
                      aria-label="Project tech stack input"
                      className="min-w-0 flex-1 rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3 py-1 text-xs text-[#171719] placeholder-[#9B958B] outline-none focus:border-indigo-500 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder-zinc-600"
                    />
                    <button
                      type="button"
                      disabled={
                        !projectTechInput.trim() || projectDraft.tech_stack.length >= 8
                      }
                      onClick={handleAddProjectTech}
                      className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#27272A] hover:border-indigo-300 disabled:opacity-40 dark:border-white/[0.08] dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-indigo-500/40"
                    >
                      Add
                    </button>
                  </div>
                  {projectDraft.tech_stack.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {projectDraft.tech_stack.map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] text-indigo-700 dark:border-indigo-500/25 dark:bg-indigo-500/10 dark:text-indigo-200"
                        >
                          {tag}
                          <button
                            type="button"
                            onClick={() =>
                              setProjectDraft((prev) => ({
                                ...prev,
                                tech_stack: prev.tech_stack.filter((t) => t !== tag),
                              }))
                            }
                            aria-label={`Remove tech ${tag}`}
                            className="rounded-full p-0.5 text-indigo-600 hover:bg-indigo-100 hover:text-indigo-900 dark:text-indigo-300 dark:hover:bg-indigo-500/20 dark:hover:text-white"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSaveProjectDraft}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-3 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {editingProjectIndex >= 0 ? 'Update Project' : 'Add to List'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-[#E8E3D9] pt-4 dark:border-white/[0.08]">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#27272A] transition hover:bg-[#EDE8DF] dark:border-white/[0.08] dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-4 py-2 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Save Changes
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

export default function EditProfileModal({
  open,
  profile,
  initialFocusSection = null,
  onClose,
  onProfileUpdated,
}) {
  if (!open || !profile) return null
  return (
    <EditProfileDialog
      key={`${getUserId(profile) || 'self'}-${initialFocusSection || 'default'}`}
      profile={profile}
      initialFocusSection={initialFocusSection}
      onClose={onClose}
      onProfileUpdated={onProfileUpdated}
    />
  )
}
