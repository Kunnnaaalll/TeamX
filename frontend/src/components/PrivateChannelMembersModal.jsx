import { useEffect, useState } from 'react'
import axios from 'axios'
import { AlertCircle, Loader2, Lock, LogOut, Plus, UserMinus, Users, X } from 'lucide-react'

const ROLE_BADGE_CLASSES = {
  owner:
    'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300',
  admin:
    'border-indigo-200 bg-indigo-50 text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/10 dark:text-indigo-300',
  member:
    'border-[#E8E3D9] bg-[#FAF8F5] text-[#27272A] dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-300',
}

function PrivateChannelMembersDialog({
  workspaceId,
  channel,
  workspaceMembers,
  onlineUserIds = [],
  currentUserId,
  currentUserRole,
  onClose,
  onChannelMembersUpdated,
}) {
  const onlineSet = new Set((onlineUserIds || []).map((id) => String(id)))
  const [selectedUserId, setSelectedUserId] = useState('')
  const [adding, setAdding] = useState(false)
  const [removingId, setRemovingId] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const memberIds = Array.isArray(channel?.members) ? channel.members : []
  const workspaceMemberMap = new Map(
    (workspaceMembers || []).map((m) => [m.user_id || m.id, m]),
  )

  const channelMembers = memberIds.map((id) => {
    const found = workspaceMemberMap.get(id)
    return {
      user_id: id,
      name: found?.name || 'Workspace Member',
      email: found?.email || '',
      role: found?.role || 'member',
    }
  })

  const availableMembers = (workspaceMembers || []).filter((m) => {
    const uid = m.user_id || m.id
    return uid && !memberIds.includes(uid)
  })

  const effectiveSelectedUserId = availableMembers.some(
    (m) => (m.user_id || m.id) === selectedUserId,
  )
    ? selectedUserId
    : availableMembers[0]?.user_id || availableMembers[0]?.id || ''

  const canManage =
    currentUserRole === 'owner' ||
    currentUserRole === 'admin' ||
    channel?.created_by === currentUserId

  const handleAddMember = async (e) => {
    e.preventDefault()
    if (!workspaceId || !channel?.id || !effectiveSelectedUserId || adding) return
    setAdding(true)
    setError('')
    try {
      const res = await axios.post(
        `/api/workspaces/${workspaceId}/channels/${channel.id}/members`,
        { user_id: effectiveSelectedUserId },
      )
      const nextMembers = Array.isArray(res.data?.members)
        ? res.data.members
        : [...memberIds, effectiveSelectedUserId]
      onChannelMembersUpdated?.(channel.id, nextMembers)
      setSelectedUserId('')
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to add member to private channel.')
    } finally {
      setAdding(false)
    }
  }

  const handleRemoveMember = async (memberId) => {
    if (!workspaceId || !channel?.id || removingId) return
    setRemovingId(memberId)
    setError('')
    try {
      const res = await axios.delete(
        `/api/workspaces/${workspaceId}/channels/${channel.id}/members/${memberId}`,
      )
      const nextMembers = Array.isArray(res.data?.members)
        ? res.data.members
        : memberIds.filter((id) => id !== memberId)
      onChannelMembersUpdated?.(channel.id, nextMembers)
      if (memberId === currentUserId) {
        onClose()
      }
    } catch (err) {
      setError(err.response?.data?.detail || 'Failed to remove member from channel.')
    } finally {
      setRemovingId(null)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-6 backdrop-blur-xs dark:bg-black/75">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="private-channel-members-title"
        className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[#E8E3D9] bg-[#FDFCF9] shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[#E8E3D9] px-5 py-4 dark:border-zinc-800">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
              <h2
                id="private-channel-members-title"
                className="truncate text-sm font-semibold text-[#171719] dark:text-zinc-100"
              >
                #{channel?.name} Members
              </h2>
              <span className="rounded-full border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-0.5 text-[11px] text-[#57534E] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
                {channelMembers.length}
              </span>
            </div>
            <p className="mt-1 text-xs text-[#6B665C] dark:text-zinc-400">
              Manage who can view and send messages in this private channel.
            </p>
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

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {canManage && (
            <form
              onSubmit={handleAddMember}
              className="rounded-xl border border-[#E8E3D9] bg-[#FFFFFF] p-3 shadow-2xs dark:border-zinc-800 dark:bg-zinc-950/60"
            >
              <label
                htmlFor="add-channel-member"
                className="block text-xs font-medium text-[#27272A] dark:text-zinc-300"
              >
                Add workspace teammate
              </label>
              {availableMembers.length === 0 ? (
                <p className="mt-1.5 text-xs text-[#6B665C] dark:text-zinc-500">
                  All workspace members are already in this channel.
                </p>
              ) : (
                <div className="mt-2 flex items-center gap-2">
                  <select
                    id="add-channel-member"
                    value={effectiveSelectedUserId}
                    onChange={(e) => setSelectedUserId(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-3 py-1.5 text-xs text-[#171719] outline-none transition focus:border-indigo-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    {availableMembers.map((m) => {
                      const uid = m.user_id || m.id
                      return (
                        <option key={uid} value={uid}>
                          {m.name} ({m.role || 'member'})
                        </option>
                      )
                    })}
                  </select>
                  <button
                    type="submit"
                    disabled={adding || !effectiveSelectedUserId}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#171719] px-3 py-1.5 text-xs font-medium text-[#F7F5F0] transition hover:bg-[#27272A] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-indigo-600 dark:text-white dark:hover:bg-indigo-500"
                  >
                    {adding ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Add
                  </button>
                </div>
              )}
            </form>
          )}

          {/* Current members list */}
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-500">
              <Users className="h-3 w-3" />
              Channel Members
            </div>

            {channelMembers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#D8D1C5] px-4 py-6 text-center text-xs text-[#6B665C] dark:border-zinc-800 dark:text-zinc-500">
                No members found in this channel.
              </div>
            ) : (
              <div className="divide-y divide-[#E8E3D9] rounded-xl border border-[#E8E3D9] bg-[#FFFFFF] dark:divide-zinc-800/80 dark:border-zinc-800 dark:bg-zinc-950/50">
                {channelMembers.map((member) => {
                  const isSelf = member.user_id === currentUserId
                  const isOnline = onlineSet.has(String(member.user_id))
                  const canRemoveThisMember =
                    (canManage && !isSelf && member.role !== 'owner') ||
                    (isSelf && currentUserRole !== 'owner')
                  const badgeClass =
                    ROLE_BADGE_CLASSES[member.role] || ROLE_BADGE_CLASSES.member

                  return (
                    <div
                      key={member.user_id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            title={isOnline ? 'Online' : 'Offline'}
                            aria-label={isOnline ? 'Online' : 'Offline'}
                            className={`h-2 w-2 shrink-0 rounded-full ${
                              isOnline ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-[#8A8378] dark:bg-zinc-600'
                            }`}
                          />
                          <span className="truncate text-xs font-medium text-[#171719] dark:text-zinc-100">
                            {member.name}
                          </span>
                          {isSelf && (
                            <span className="rounded bg-[#EDE8DF] px-1.5 py-0.5 text-[10px] text-[#57534E] dark:bg-zinc-800 dark:text-zinc-400">
                              You
                            </span>
                          )}
                          <span
                            className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium capitalize ${badgeClass}`}
                          >
                            {member.role}
                          </span>
                        </div>
                        {member.email && (
                          <div className="truncate text-[11px] text-[#6B665C] dark:text-zinc-500">
                            {member.email}
                          </div>
                        )}
                      </div>

                      {canRemoveThisMember && (
                        <button
                          type="button"
                          disabled={removingId === member.user_id}
                          onClick={() => handleRemoveMember(member.user_id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-2.5 py-1 text-[11px] font-medium text-[#27272A] transition hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-red-500/40 dark:hover:bg-red-950/40 dark:hover:text-red-300"
                        >
                          {removingId === member.user_id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : isSelf ? (
                            <LogOut className="h-3 w-3" />
                          ) : (
                            <UserMinus className="h-3 w-3" />
                          )}
                          {isSelf ? 'Leave' : 'Remove'}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export default function PrivateChannelMembersModal({
  open,
  workspaceId,
  channel,
  workspaceMembers = [],
  onlineUserIds = [],
  currentUserId,
  currentUserRole = 'member',
  onClose,
  onChannelMembersUpdated,
}) {
  if (!open || !channel) return null

  return (
    <PrivateChannelMembersDialog
      key={`${workspaceId}-${channel.id}`}
      workspaceId={workspaceId}
      channel={channel}
      workspaceMembers={workspaceMembers}
      onlineUserIds={onlineUserIds}
      currentUserId={currentUserId}
      currentUserRole={currentUserRole}
      onClose={onClose}
      onChannelMembersUpdated={onChannelMembersUpdated}
    />
  )
}
