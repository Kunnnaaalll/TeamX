import { useEffect, useState } from 'react'
import axios from 'axios'
import {
  AlertCircle,
  Check,
  Copy,
  Link2,
  Loader2,
  LogOut,
  Plus,
  Shield,
  Trash2,
  UserMinus,
  Users,
  X,
} from 'lucide-react'
import UserAvatar from './UserAvatar'

const ROLE_BADGE_CLASSES = {
  owner:
    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  admin:
    'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300',
  member:
    'border-[#E8E3D9] bg-[#FAF8F5] text-[#27272A] dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300',
}

function formatDate(isoString) {
  if (!isoString) return '—'
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
}

function getInviteStatus(invite) {
  if (invite.revoked) {
    return {
      label: 'Revoked',
      badgeClass:
        'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300',
    }
  }
  if (invite.is_expired) {
    return {
      label: 'Expired',
      badgeClass:
        'border-[#E8E3D9] bg-[#F2EFE9] text-[#6B665C] dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-400',
    }
  }
  if (invite.max_uses !== null && invite.max_uses !== undefined && invite.uses_count >= invite.max_uses) {
    return {
      label: 'Full',
      badgeClass:
        'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
    }
  }
  return {
    label: 'Active',
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300',
  }
}

function WorkspaceMembersDialog({
  workspace,
  initialMembers,
  onlineUserIds = [],
  initialTab = 'members',
  currentUser,
  onClose,
  onMembersChanged,
  onLeftWorkspace,
  onSelectMember,
}) {
  const onlineSet = new Set((onlineUserIds || []).map((id) => String(id)))
  const currentRole = workspace?.current_user_role || workspace?.role || 'member'
  const isOwner = currentRole === 'owner'
  const isAdminOrOwner = currentRole === 'owner' || currentRole === 'admin'

  const [activeTab, setActiveTab] = useState(
    initialTab === 'invites' && isAdminOrOwner ? 'invites' : 'members',
  )
  const [members, setMembers] = useState(Array.isArray(initialMembers) ? initialMembers : [])
  const [loadingMembers, setLoadingMembers] = useState(Boolean(workspace?.id))
  const [invites, setInvites] = useState([])
  const [loadingInvites, setLoadingInvites] = useState(Boolean(workspace?.id && isAdminOrOwner))

  const [error, setError] = useState('')
  const [confirmAction, setConfirmAction] = useState(null) // { type: 'remove' | 'leave', memberId, name }
  const [busyMemberId, setBusyMemberId] = useState(null)

  // Invite creation state
  const [inviteRole, setInviteRole] = useState('member')
  const [expiresInHours, setExpiresInHours] = useState('168')
  const [maxUses, setMaxUses] = useState('')
  const [creatingInvite, setCreatingInvite] = useState(false)
  const [copiedInviteId, setCopiedInviteId] = useState(null)
  const [revokingInviteId, setRevokingInviteId] = useState(null)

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

  const workspaceId = workspace?.id

  useEffect(() => {
    if (!workspaceId) return
    let active = true

    axios
      .get(`/api/workspaces/${workspaceId}/members`)
      .then((res) => {
        if (!active) return
        setMembers(Array.isArray(res.data) ? res.data : [])
      })
      .catch((err) => {
        if (!active) return
        setError(err.response?.data?.detail || 'Failed to load workspace members.')
      })
      .finally(() => {
        if (!active) return
        setLoadingMembers(false)
      })

    if (isAdminOrOwner) {
      axios
        .get(`/api/workspaces/${workspaceId}/invites`)
        .then((res) => {
          if (!active) return
          setInvites(Array.isArray(res.data) ? res.data : [])
        })
        .catch((err) => {
          if (!active) return
          setError(err.response?.data?.detail || 'Failed to load workspace invites.')
        })
        .finally(() => {
          if (!active) return
          setLoadingInvites(false)
        })
    }

    return () => {
      active = false
    }
  }, [workspaceId, isAdminOrOwner])

  const handleRoleChange = async (memberId, nextRole) => {
    if (!workspace?.id) return
    setError('')
    setBusyMemberId(memberId)

    try {
      const res = await axios.patch(`/api/workspaces/${workspace.id}/members/${memberId}/role`, {
        role: nextRole,
      })
      setMembers((prev) =>
        prev.map((m) => (m.user_id === memberId ? res.data : m)),
      )
      onMembersChanged?.()
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to update member role.')
    } finally {
      setBusyMemberId(null)
    }
  }

  const handleConfirmMemberAction = async () => {
    if (!confirmAction || !workspace?.id) return
    const { type, memberId } = confirmAction
    setError('')
    setBusyMemberId(memberId)

    try {
      await axios.delete(`/api/workspaces/${workspace.id}/members/${memberId}`)
      setConfirmAction(null)
      if (type === 'leave') {
        onLeftWorkspace?.(workspace.id)
        onClose()
        return
      }
      setMembers((prev) => prev.filter((m) => m.user_id !== memberId))
      onMembersChanged?.()
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to remove member.')
    } finally {
      setBusyMemberId(null)
    }
  }

  const handleCreateInvite = async (e) => {
    e.preventDefault()
    if (!workspace?.id || creatingInvite) return
    setError('')
    setCreatingInvite(true)

    const parsedMaxUses = maxUses.trim() ? Number(maxUses.trim()) : null
    if (parsedMaxUses !== null && (!Number.isInteger(parsedMaxUses) || parsedMaxUses < 1)) {
      setError('Max uses must be a whole number of at least 1.')
      setCreatingInvite(false)
      return
    }

    try {
      const res = await axios.post(`/api/workspaces/${workspace.id}/invites`, {
        role: isOwner ? inviteRole : 'member',
        expires_in_hours: expiresInHours === '' ? null : Number(expiresInHours),
        max_uses: parsedMaxUses,
      })
      setInvites((prev) => [res.data, ...prev])
      setMaxUses('')
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to create invite link.')
    } finally {
      setCreatingInvite(false)
    }
  }

  const handleCopyInvite = async (invite) => {
    const url = `${window.location.origin}/invite/${invite.token}`
    try {
      await navigator.clipboard.writeText(url)
      setCopiedInviteId(invite.id)
      setTimeout(() => {
        setCopiedInviteId((curr) => (curr === invite.id ? null : curr))
      }, 1500)
    } catch {
      setError('Unable to copy to clipboard. Copy the link manually.')
    }
  }

  const handleRevokeInvite = async (inviteId) => {
    if (!workspace?.id || revokingInviteId) return
    setError('')
    setRevokingInviteId(inviteId)

    try {
      await axios.delete(`/api/workspaces/${workspace.id}/invites/${inviteId}`)
      setInvites((prev) =>
        prev.map((inv) =>
          inv.id === inviteId ? { ...inv, revoked: true, is_active: false } : inv,
        ),
      )
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to revoke invite.')
    } finally {
      setRevokingInviteId(null)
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
        aria-label="Workspace Members and Invites"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#E8E3D9] bg-[#FDFCF9] shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E8E3D9] px-5 py-4 dark:border-zinc-800/90">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200 dark:bg-indigo-600/20 dark:text-indigo-400 dark:ring-0">
              <Users className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-semibold text-[#171719] dark:text-zinc-100">
                  {workspace?.name} — Team
                </h2>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                    ROLE_BADGE_CLASSES[currentRole] || ROLE_BADGE_CLASSES.member
                  }`}
                >
                  {currentRole}
                </span>
              </div>
              <p className="text-xs text-[#6B665C] dark:text-zinc-400">
                Manage workspace members, roles, and invite links.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-2 border-b border-[#E8E3D9] px-5 py-2.5 dark:border-zinc-800/80">
          <button
            type="button"
            onClick={() => setActiveTab('members')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              activeTab === 'members'
                ? 'bg-[#EDE8DF] text-[#171719] ring-1 ring-inset ring-[#D8D1C5] dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/30'
                : 'text-[#57534E] hover:bg-[#F2EFE9] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-200'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Members ({members.length})
            {onlineUserIds.length > 0 && (
              <span className="ml-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                {members.filter((m) => onlineSet.has(String(m.user_id))).length} online
              </span>
            )}
          </button>

          {isAdminOrOwner && (
            <button
              type="button"
              onClick={() => setActiveTab('invites')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === 'invites'
                  ? 'bg-[#EDE8DF] text-[#171719] ring-1 ring-inset ring-[#D8D1C5] dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/30'
                  : 'text-[#57534E] hover:bg-[#F2EFE9] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800/60 dark:hover:text-zinc-200'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              Invites ({invites.filter((i) => i.is_active).length})
            </button>
          )}
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {error && (
            <div className="mb-4 flex items-start justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <span className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{error}</span>
              </span>
              <button
                type="button"
                onClick={() => setError('')}
                aria-label="Dismiss error"
                className="rounded p-0.5 hover:bg-red-100 dark:hover:bg-red-900/40"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {activeTab === 'members' ? (
            loadingMembers && members.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#6B665C] dark:text-zinc-500">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading members...
              </div>
            ) : (
              <div className="space-y-2.5">
                {members.map((member) => {
                  const isSelf = member.user_id === currentUser?.id
                  const isOnline = onlineSet.has(String(member.user_id))
                  const isBusy = busyMemberId === member.user_id
                  const canEditRole = isOwner && member.role !== 'owner' && !isSelf
                  const canRemove =
                    !isSelf &&
                    ((isOwner && member.role !== 'owner') ||
                      (currentRole === 'admin' && member.role === 'member'))
                  const canLeave = isSelf && member.role !== 'owner'
                  const isConfirming = confirmAction?.memberId === member.user_id

                  return (
                    <div
                      key={member.user_id}
                      className="rounded-xl border border-[#E8E3D9] bg-[#FFFFFF] p-3.5 shadow-2xs dark:border-zinc-800/90 dark:bg-zinc-950/60"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex min-w-0 items-center gap-3">
                          <button
                            type="button"
                            onClick={() => onSelectMember?.(member.user_id)}
                            title={`View ${member.name}'s profile`}
                            className="flex min-w-0 items-center gap-3 rounded-lg text-left transition hover:opacity-90"
                          >
                            <UserAvatar
                              user={member}
                              size="sm"
                              showStatusDot
                              isOnline={isOnline}
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-sm font-medium text-[#171719] hover:text-indigo-600 dark:text-zinc-100 dark:hover:text-indigo-300">
                                  {member.name}
                                </span>
                                {isSelf && (
                                  <span className="rounded bg-[#EDE8DF] px-1.5 py-0.5 text-[10px] text-[#57534E] dark:bg-zinc-800 dark:text-zinc-400">
                                    You
                                  </span>
                                )}
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                                    ROLE_BADGE_CLASSES[member.role] || ROLE_BADGE_CLASSES.member
                                  }`}
                                >
                                  {member.role}
                                </span>
                              </div>
                              <div className="truncate text-xs text-[#6B665C] dark:text-zinc-500">
                                {member.headline ? `${member.headline} · ` : ''}
                                {member.email} · Joined {formatDate(member.joined_at)}
                              </div>
                            </div>
                          </button>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {canEditRole && (
                            <select
                              aria-label={`Role for ${member.name}`}
                              value={member.role}
                              disabled={isBusy}
                              onChange={(e) => handleRoleChange(member.user_id, e.target.value)}
                              className="rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs text-[#171719] outline-none focus:border-indigo-500 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                            >
                              <option value="admin">admin</option>
                              <option value="member">member</option>
                            </select>
                          )}

                          {canRemove && !isConfirming && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                setConfirmAction({
                                  type: 'remove',
                                  memberId: member.user_id,
                                  name: member.name,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-red-500/40 dark:hover:bg-red-500/10 dark:hover:text-red-300"
                            >
                              <UserMinus className="h-3.5 w-3.5" />
                              Remove
                            </button>
                          )}

                          {canLeave && !isConfirming && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                setConfirmAction({
                                  type: 'leave',
                                  memberId: member.user_id,
                                  name: member.name,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-red-500/40 dark:hover:bg-red-500/10 dark:hover:text-red-300"
                            >
                              <LogOut className="h-3.5 w-3.5" />
                              Leave Workspace
                            </button>
                          )}
                        </div>
                      </div>

                      {isConfirming && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs dark:border-red-900/50 dark:bg-red-950/30">
                          <span className="text-red-700 dark:text-red-200">
                            {confirmAction.type === 'leave'
                              ? 'Leave this workspace? You will lose access to its private channels.'
                              : `Remove ${confirmAction.name} from this workspace?`}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmAction(null)}
                              className="rounded-md border border-[#E8E3D9] bg-[#FFFFFF] px-2.5 py-1 text-[#27272A] hover:bg-[#FAF8F5] dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={handleConfirmMemberAction}
                              className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1 font-medium text-white hover:bg-red-500 disabled:opacity-60"
                            >
                              {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                              {confirmAction.type === 'leave' ? 'Confirm Leave' : 'Confirm Remove'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          ) : (
            <div className="space-y-5">
              {/* Create Invite Form */}
              <form
                onSubmit={handleCreateInvite}
                className="rounded-xl border border-[#E8E3D9] bg-[#FFFFFF] p-4 shadow-2xs dark:border-zinc-800/90 dark:bg-zinc-950/60"
              >
                <div className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-[#171719] dark:text-zinc-200">
                  <Shield className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                  Create Invite Link
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="invite-role" className="block text-[11px] font-medium text-[#57534E] dark:text-zinc-400">
                      Role
                    </label>
                    <select
                      id="invite-role"
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1.5 text-xs text-[#171719] outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
                    >
                      <option value="member">Member</option>
                      {isOwner && <option value="admin">Admin</option>}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="invite-expiry" className="block text-[11px] font-medium text-[#57534E] dark:text-zinc-400">
                      Expires In
                    </label>
                    <select
                      id="invite-expiry"
                      value={expiresInHours}
                      onChange={(e) => setExpiresInHours(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1.5 text-xs text-[#171719] outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
                    >
                      <option value="24">24 hours</option>
                      <option value="168">7 days</option>
                      <option value="720">30 days</option>
                      <option value="">Never</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="invite-max-uses" className="block text-[11px] font-medium text-[#57534E] dark:text-zinc-400">
                      Max Uses (optional)
                    </label>
                    <input
                      id="invite-max-uses"
                      type="number"
                      min={1}
                      value={maxUses}
                      onChange={(e) => setMaxUses(e.target.value)}
                      placeholder="Unlimited"
                      className="mt-1 w-full rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1.5 text-xs text-[#171719] placeholder-[#9B958B] outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder-zinc-500"
                    />
                  </div>
                </div>

                <div className="mt-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={creatingInvite}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#171719] px-3.5 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
                  >
                    {creatingInvite ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Create Invite Link
                  </button>
                </div>
              </form>

              {/* Active & Past Invites */}
              <div className="space-y-2.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-500">
                  Invite Links
                </div>

                {loadingInvites ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#6B665C] dark:text-zinc-500">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Loading invites...
                  </div>
                ) : invites.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#D8D1C5] p-6 text-center text-xs text-[#6B665C] dark:border-zinc-800 dark:text-zinc-500">
                    No invite links created yet.
                  </div>
                ) : (
                  invites.map((invite) => {
                    const statusInfo = getInviteStatus(invite)
                    const shareUrl = `${window.location.origin}/invite/${invite.token}`

                    return (
                      <div
                        key={invite.id}
                        className="rounded-xl border border-[#E8E3D9] bg-[#FFFFFF] p-3.5 shadow-2xs dark:border-zinc-800/90 dark:bg-zinc-950/60"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                                ROLE_BADGE_CLASSES[invite.role] || ROLE_BADGE_CLASSES.member
                              }`}
                            >
                              {invite.role}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusInfo.badgeClass}`}
                            >
                              {statusInfo.label}
                            </span>
                            <span className="text-xs text-[#57534E] dark:text-zinc-400">
                              Uses: {invite.uses_count} / {invite.max_uses ?? 'unlimited'}
                            </span>
                            <span className="text-xs text-[#8A8378] dark:text-zinc-500">
                              · {invite.expires_at ? `Expires ${formatDate(invite.expires_at)}` : 'Never expires'}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyInvite(invite)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#27272A] transition hover:border-[#D8D1C5] hover:bg-[#EDE8DF] dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:border-zinc-700 dark:hover:bg-zinc-800"
                            >
                              {copiedInviteId === invite.id ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                                  Copied!
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  Copy Link
                                </>
                              )}
                            </button>

                            {invite.is_active && (
                              <button
                                type="button"
                                disabled={revokingInviteId === invite.id}
                                onClick={() => handleRevokeInvite(invite.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-xs font-medium text-[#57534E] transition hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-red-500/40 dark:hover:bg-red-500/10 dark:hover:text-red-300"
                              >
                                {revokingInviteId === invite.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Trash2 className="h-3 w-3" />
                                )}
                                Revoke
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="mt-2 truncate rounded-lg border border-[#E8E3D9] bg-[#F7F5F0] px-2.5 py-1.5 font-mono text-[11px] text-[#57534E] dark:border-zinc-800/80 dark:bg-zinc-900/70 dark:text-zinc-400">
                          {shareUrl}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default function WorkspaceMembersModal({
  open,
  workspace,
  members = [],
  onlineUserIds = [],
  initialTab = 'members',
  currentUser,
  onClose,
  onMembersChanged,
  onLeftWorkspace,
  onSelectMember,
}) {
  if (!open || !workspace) return null
  return (
    <WorkspaceMembersDialog
      key={`${workspace.id}-${initialTab}`}
      workspace={workspace}
      initialMembers={members}
      onlineUserIds={onlineUserIds}
      initialTab={initialTab}
      currentUser={currentUser}
      onClose={onClose}
      onMembersChanged={onMembersChanged}
      onLeftWorkspace={onLeftWorkspace}
      onSelectMember={onSelectMember}
    />
  )
}
