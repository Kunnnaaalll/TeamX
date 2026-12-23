import { useEffect, useState } from 'react'
import axios from 'axios'
import { AlertCircle, Hash, Loader2, Lock, X } from 'lucide-react'

function ModalBackdrop({ onClose, title, subtitle, children }) {
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 backdrop-blur-xs dark:bg-black/70">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-[#E8E3D9] bg-[#FDFCF9] p-6 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#171719] dark:text-zinc-100">{title}</h2>
            {subtitle && (
              <p className="mt-1 text-xs text-[#6B665C] dark:text-zinc-400">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

function CreateWorkspaceDialog({ onClose, onCreated }) {
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    setError('')
    setSubmitting(true)

    try {
      const res = await axios.post('/api/workspaces', { name: name.trim() })
      onCreated(res.data)
      onClose()
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to create workspace.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ModalBackdrop
      onClose={onClose}
      title="New Workspace"
      subtitle="Workspaces organize your channels and team members. A #general channel is created automatically."
    >
      {error && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div>
          <label
            htmlFor="workspace-name"
            className="block text-xs font-medium text-[#27272A] dark:text-zinc-300"
          >
            Workspace name
          </label>
          <input
            id="workspace-name"
            type="text"
            required
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Acme Engineering"
            className="mt-1.5 w-full rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#171719] placeholder-[#8A8378] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#27272A] transition hover:bg-[#EDE8DF] dark:border-zinc-800 dark:bg-transparent dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !name.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-4 py-2 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Create Workspace
          </button>
        </div>
      </form>
    </ModalBackdrop>
  )
}

export function CreateWorkspaceModal({ open, onClose, onCreated }) {
  if (!open) return null
  return <CreateWorkspaceDialog onClose={onClose} onCreated={onCreated} />
}

function CreateChannelDialog({ workspaceId, workspaceName, onClose, onCreated }) {
  const [name, setName] = useState('')
  const [type, setType] = useState('public')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!name.trim() || !workspaceId) return
    setError('')
    setSubmitting(true)

    try {
      const res = await axios.post(`/api/workspaces/${workspaceId}/channels`, {
        name: name.trim(),
        type,
      })
      onCreated(res.data)
      onClose()
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to create channel.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <ModalBackdrop
      onClose={onClose}
      title="Create Channel"
      subtitle={workspaceName ? `Add a channel to ${workspaceName}` : 'Add a channel to this workspace'}
    >
      {error && (
        <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <div>
          <label
            htmlFor="channel-name"
            className="block text-xs font-medium text-[#27272A] dark:text-zinc-300"
          >
            Channel name
          </label>
          <div className="relative mt-1.5">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[#8A8378] dark:text-zinc-500">
              {type === 'private' ? <Lock className="h-3.5 w-3.5" /> : <Hash className="h-3.5 w-3.5" />}
            </span>
            <input
              id="channel-name"
              type="text"
              required
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. product-updates"
              className="w-full rounded-lg border border-[#D8D1C5] bg-[#FFFFFF] py-2 pr-3.5 pl-8 text-sm text-[#171719] placeholder-[#8A8378] outline-none transition focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100 dark:placeholder-zinc-500"
            />
          </div>
        </div>

        <div>
          <span className="block text-xs font-medium text-[#27272A] dark:text-zinc-300">
            Visibility
          </span>
          <div className="mt-1.5 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setType('public')}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                type === 'public'
                  ? 'border-indigo-400 bg-indigo-50 text-[#171719] dark:border-indigo-500 dark:bg-indigo-500/10 dark:text-zinc-100'
                  : 'border-[#E8E3D9] bg-[#FFFFFF] text-[#57534E] hover:border-[#D8D1C5] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-700'
              }`}
            >
              <Hash className="h-3.5 w-3.5 shrink-0" />
              <div>
                <div className="font-medium">Public</div>
                <div className="text-[11px] text-[#8A8378] dark:text-zinc-500">
                  Anyone in workspace
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setType('private')}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                type === 'private'
                  ? 'border-indigo-400 bg-indigo-50 text-[#171719] dark:border-indigo-500 dark:bg-indigo-500/10 dark:text-zinc-100'
                  : 'border-[#E8E3D9] bg-[#FFFFFF] text-[#57534E] hover:border-[#D8D1C5] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400 dark:hover:border-zinc-700'
              }`}
            >
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <div>
                <div className="font-medium">Private</div>
                <div className="text-[11px] text-[#8A8378] dark:text-zinc-500">Invite only</div>
              </div>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#E8E3D9] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#27272A] transition hover:bg-[#EDE8DF] dark:border-zinc-800 dark:bg-transparent dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !name.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-4 py-2 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Create Channel
          </button>
        </div>
      </form>
    </ModalBackdrop>
  )
}

export function CreateChannelModal({ open, workspaceId, workspaceName, onClose, onCreated }) {
  if (!open) return null
  return (
    <CreateChannelDialog
      workspaceId={workspaceId}
      workspaceName={workspaceName}
      onClose={onClose}
      onCreated={onCreated}
    />
  )
}
