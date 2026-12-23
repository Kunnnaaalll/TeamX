import { useEffect, useRef, useState } from 'react'
import { Download, Eye, FileText, MessageSquare, Plus, SmilePlus, Sparkles } from 'lucide-react'
import {
  downloadFile,
  formatFileSize,
  getFileBadgeLabel,
  INDEX_STATUS_META,
} from '../lib/files'
import {
  formatCompactTime,
  formatMessageTimestamp,
  formatRelativeTime,
  getMessageId,
} from '../lib/messageUtils'
import MentionText from './MentionText'
import SafeMarkdown from './SafeMarkdown'
import UserAvatar from './UserAvatar'

const QUICK_EMOJIS = ['👍', '❤️', '😂', '👀']
const CURATED_EMOJIS = ['👍', '👎', '❤️', '😂', '🎉', '🔥', '🚀', '👀', '✅', '🙏', '💯', '🤔']

function extractNormalizedId(rawRef) {
  if (rawRef == null) return ''
  if (typeof rawRef === 'string' || typeof rawRef === 'number') {
    const val = String(rawRef).trim()
    if (!val || val === 'None' || val === 'null' || val === 'undefined') return ''
    return val
  }
  if (typeof rawRef === 'object') {
    const nested = rawRef.$oid || rawRef.user_id || rawRef.id || rawRef._id || ''
    return nested ? String(nested).trim() : ''
  }
  return ''
}

function buildMemberObjectLookup(workspaceMembers) {
  const map = new Map()
  ;(workspaceMembers || []).forEach((member) => {
    const uid = extractNormalizedId(member?.user_id || member?.id || member?._id)
    if (uid) {
      map.set(uid, member)
    }
  })
  return map
}

export default function MessageItem({
  message,
  workspaceId,
  currentUserId,
  workspaceMembers = [],
  allowReply = false,
  isThreadActive = false,
  isHighlighted = false,
  seenBy = [],
  latestSeenBy = [],
  pendingReactionKeys = {},
  onToggleReaction,
  onOpenThread,
  onPreviewFile,
  onSelectMember,
  compact = false,
  grouped = false,
}) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const [seenPopoverOpen, setSeenPopoverOpen] = useState(false)
  const pickerContainerRef = useRef(null)
  const reactionPlusRef = useRef(null)
  const seenPopoverRef = useRef(null)

  const messageId = getMessageId(message)
  const currentUid = extractNormalizedId(currentUserId)
  const memberObjMap = buildMemberObjectLookup(workspaceMembers)
  const memberMap = new Map(
    Array.from(memberObjMap.entries()).map(([uid, m]) => [uid, m?.name || 'Member']),
  )

  let senderUid = extractNormalizedId(
    message?.sender_id ??
      message?.user_id ??
      message?.author_id ??
      message?.sender?.user_id ??
      message?.sender?.id ??
      message?.sender?._id,
  )
  const isAi = Boolean(message?.is_ai) || senderUid.toLowerCase() === 'teamx-ai'

  if (!senderUid && !isAi && message?.sender_name) {
    const targetName = String(message.sender_name).trim().toLowerCase()
    const matched = (workspaceMembers || []).filter(
      (m) => String(m?.name || '').trim().toLowerCase() === targetName,
    )
    if (matched.length === 1) {
      senderUid = extractNormalizedId(matched[0]?.user_id || matched[0]?.id || matched[0]?._id)
    }
  }

  const canOpenSenderProfile = Boolean(!isAi && senderUid && onSelectMember)
  const fullDateTitle = message?.created_at ? new Date(message.created_at).toLocaleString() : ''

  const matchedMember = senderUid ? memberObjMap.get(senderUid) : null
  const senderProfile = matchedMember
    ? { ...matchedMember, id: extractNormalizedId(matchedMember.user_id || matchedMember.id) || senderUid }
    : {
        id: senderUid,
        name: message?.sender_name || 'User',
      }

  const handleOpenSenderProfile = (e) => {
    if (!canOpenSenderProfile) return
    e.stopPropagation()
    onSelectMember(senderUid)
  }
  const reactions = Array.isArray(message?.reactions) ? message.reactions : []
  const replyCount = Number(message?.reply_count || 0)
  const participantIds = Array.isArray(message?.reply_participant_ids)
    ? message.reply_participant_ids
    : []

  useEffect(() => {
    if (!pickerOpen) return

    const handleMouseDown = (e) => {
      if (reactionPlusRef.current && reactionPlusRef.current.contains(e.target)) {
        return
      }
      if (pickerContainerRef.current && !pickerContainerRef.current.contains(e.target)) {
        setPickerOpen(false)
      }
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setPickerOpen(false)
      }
    }

    document.addEventListener('mousedown', handleMouseDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [pickerOpen])

  useEffect(() => {
    if (!seenPopoverOpen) return

    const handleMouseDown = (e) => {
      if (seenPopoverRef.current && seenPopoverRef.current.contains(e.target)) return
      if (pickerContainerRef.current && pickerContainerRef.current.contains(e.target)) return
      setSeenPopoverOpen(false)
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        setSeenPopoverOpen(false)
      }
    }

    document.addEventListener('mousedown', handleMouseDown)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handleMouseDown)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [seenPopoverOpen])

  const triggerReaction = (emoji) => {
    if (!messageId || !onToggleReaction) return
    setPickerOpen(false)
    onToggleReaction(messageId, emoji)
  }

  const resolveUserNames = (userIds) =>
    (userIds || []).map((uid) => {
      const uidStr = String(uid)
      if (uidStr === currentUid) return memberMap.get(uidStr) || 'You'
      return memberMap.get(uidStr) || 'Team member'
    })

  const hoverActions = (
    <div
      ref={pickerContainerRef}
      className={`absolute -top-2.5 right-2 z-20 flex items-center gap-0.5 rounded-lg border border-[#E8E3D9] bg-white p-0.5 shadow-lg transition-opacity dark:border-white/[0.08] dark:bg-zinc-900/95 dark:shadow-xl dark:backdrop-blur-xs ${
        pickerOpen || seenPopoverOpen
          ? 'opacity-100'
          : 'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100'
      }`}
    >
      {QUICK_EMOJIS.map((emoji) => {
        const isPending = Boolean(pendingReactionKeys[`${messageId}:${emoji}`])
        return (
          <button
            key={emoji}
            type="button"
            disabled={isPending}
            onClick={() => triggerReaction(emoji)}
            title={`React with ${emoji}`}
            aria-label={`React with ${emoji}`}
            className="flex h-6 w-6 items-center justify-center rounded-md text-xs transition hover:bg-[#EDE8DF] disabled:opacity-50 dark:hover:bg-zinc-800"
          >
            {emoji}
          </button>
        )
      })}

      <button
        type="button"
        onClick={() => setPickerOpen((prev) => !prev)}
        title="Add reaction"
        aria-label="Add reaction"
        aria-expanded={pickerOpen}
        className="flex h-6 w-6 items-center justify-center rounded-md text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
      >
        <SmilePlus className="h-3.5 w-3.5" />
      </button>

      {allowReply && seenBy.length > 0 && (
        <button
          type="button"
          onClick={() => {
            setPickerOpen(false)
            setSeenPopoverOpen((prev) => !prev)
          }}
          title={`Seen by ${seenBy.map((v) => v.name).join(', ')}`}
          aria-label={`Seen by ${seenBy.length}`}
          aria-expanded={seenPopoverOpen}
          className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-[#6B665C] transition hover:bg-[#EDE8DF] hover:text-[#171719] dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        >
          <Eye className="h-3.5 w-3.5" />
          <span className="tabular-nums">{seenBy.length}</span>
        </button>
      )}

      {allowReply && onOpenThread && (
        <button
          type="button"
          onClick={() => onOpenThread(message)}
          title="Reply in thread"
          aria-label="Reply in thread"
          className="flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-[#4A463F] transition hover:bg-[#EDE8DF] hover:text-indigo-600 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-indigo-300"
        >
          <MessageSquare className="h-3.5 w-3.5" />
        </button>
      )}

      {pickerOpen && (
        <div
          role="menu"
          aria-label="Emoji picker"
          className="absolute top-8 right-0 z-30 grid w-44 grid-cols-4 gap-1 rounded-xl border border-[#E8E3D9] bg-white p-2 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
        >
          {CURATED_EMOJIS.map((emoji) => {
            const isPending = Boolean(pendingReactionKeys[`${messageId}:${emoji}`])
            return (
              <button
                key={emoji}
                type="button"
                disabled={isPending}
                onClick={() => triggerReaction(emoji)}
                className="flex h-8 w-full items-center justify-center rounded-lg text-base transition hover:bg-[#EDE8DF] disabled:opacity-50 dark:hover:bg-zinc-800"
              >
                {emoji}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )

  const reactionPills = reactions.length > 0 && (
    <div className="mt-2 flex flex-wrap items-center gap-1.5">
      {reactions.map((entry) => {
        const userIds = Array.isArray(entry.user_ids) ? entry.user_ids.map(String) : []
        const hasReacted = Boolean(currentUid && userIds.includes(currentUid))
        const isPending = Boolean(pendingReactionKeys[`${messageId}:${entry.emoji}`])
        const namesTooltip = resolveUserNames(userIds).join(', ')

        return (
          <button
            key={entry.emoji}
            type="button"
            disabled={isPending}
            onClick={() => triggerReaction(entry.emoji)}
            title={namesTooltip || undefined}
            aria-pressed={hasReacted}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition disabled:opacity-60 ${
              hasReacted
                ? 'border-indigo-400 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-500/50 dark:bg-indigo-500/15 dark:text-indigo-200 dark:hover:bg-indigo-500/25'
                : 'border-[#E8E3D9] bg-white text-[#27272A] hover:border-[#D5CEC0] hover:bg-[#FAF8F5] dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-800'
            }`}
          >
            <span>{entry.emoji}</span>
            <span className="text-[11px] font-medium tabular-nums">{userIds.length}</span>
          </button>
        )
      })}

      <button
        ref={reactionPlusRef}
        type="button"
        onClick={() => setPickerOpen((prev) => !prev)}
        title="Add another reaction"
        aria-label="Add another reaction"
        className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[#E8E3D9] bg-white text-[#6B665C] transition hover:border-[#D5CEC0] hover:bg-[#FAF8F5] hover:text-[#171719] dark:border-zinc-800 dark:bg-zinc-900/80 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
      >
        <Plus className="h-3 w-3" />
      </button>
    </div>
  )

  const threadSummaryBar = allowReply && replyCount > 0 && onOpenThread && (
    <button
      type="button"
      onClick={() => onOpenThread(message)}
      className="group/thread mt-2 inline-flex max-w-full items-center gap-2 rounded-lg border border-[#E8E3D9] bg-white px-2.5 py-1 text-left text-xs shadow-2xs transition hover:border-indigo-400/60 hover:bg-[#FAF8F5] dark:border-zinc-800/80 dark:bg-zinc-900/60 dark:shadow-none dark:hover:border-indigo-500/40 dark:hover:bg-zinc-900"
    >
      {participantIds.length > 0 && (
        <span className="flex -space-x-1.5">
          {participantIds.slice(0, 3).map((uid) => {
            const uidStr = String(uid)
            const name =
              memberMap.get(uidStr) ||
              (uidStr === String(message?.sender_id) ? message?.sender_name : null) ||
              'Member'
            const pInitial = name.trim().charAt(0).toUpperCase() || 'M'
            return (
              <span
                key={uidStr}
                title={name}
                className="inline-flex h-5 w-5 items-center justify-center rounded-full border border-white bg-indigo-100 text-[10px] font-semibold text-indigo-700 dark:border-zinc-950 dark:bg-indigo-600/30 dark:text-indigo-200"
              >
                {pInitial}
              </span>
            )
          })}
        </span>
      )}
      <span className="font-medium text-indigo-600 dark:text-indigo-300">
        {replyCount === 1 ? '1 reply' : `${replyCount} replies`}
      </span>
      {message?.last_reply_at && (
        <span className="text-[11px] text-[#6B665C] dark:text-zinc-500">
          · {formatRelativeTime(message.last_reply_at)}
        </span>
      )}
      <span className="hidden text-[11px] text-[#6B665C] group-hover/thread:inline group-hover/thread:text-[#171719] dark:text-zinc-500 dark:group-hover/thread:text-zinc-300">
        View thread
      </span>
    </button>
  )

  const seenBySummaryText = (() => {
    if (latestSeenBy.length === 0) return ''
    if (latestSeenBy.length === 1) return `Seen by ${latestSeenBy[0].name}`
    if (latestSeenBy.length === 2) {
      return `Seen by ${latestSeenBy[0].name} and ${latestSeenBy[1].name}`
    }
    const othersCount = latestSeenBy.length - 2
    return `Seen by ${latestSeenBy[0].name}, ${latestSeenBy[1].name} and ${othersCount} ${
      othersCount === 1 ? 'other' : 'others'
    }`
  })()

  const seenPopoverElement = seenPopoverOpen && seenBy.length > 0 && (
    <div
      ref={seenPopoverRef}
      role="dialog"
      aria-label="Seen by viewers"
      className="mt-1.5 w-64 rounded-xl border border-[#E8E3D9] bg-white p-2.5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900"
    >
      <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#6B665C] dark:text-zinc-400">
        <span>Seen by ({seenBy.length})</span>
      </div>
      <div className="max-h-44 space-y-1.5 overflow-y-auto">
        {seenBy.map((viewer) => (
          <div
            key={viewer.user_id}
            className="flex items-center justify-between gap-2 text-xs text-[#171719] dark:text-zinc-200"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-600/25 dark:text-indigo-200">
                {viewer.initial}
              </span>
              <span className="truncate">{viewer.name}</span>
            </div>
            {viewer.updated_at && (
              <span className="shrink-0 text-[11px] text-[#6B665C] dark:text-zinc-500">
                seen {formatRelativeTime(viewer.updated_at)}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  )

  const seenByInlineLine = allowReply && (latestSeenBy.length > 0 || seenPopoverOpen) && (
    <div className="mt-1.5">
      {latestSeenBy.length > 0 && (
        <button
          type="button"
          onClick={() => setSeenPopoverOpen((prev) => !prev)}
          title={seenBy.map((v) => v.name).join(', ')}
          className="inline-flex items-center gap-1.5 rounded-md py-0.5 text-[11px] text-[#6B665C] transition hover:text-[#171719] dark:text-zinc-500 dark:hover:text-zinc-300"
        >
          <span className="flex -space-x-1">
            {latestSeenBy.slice(0, 3).map((viewer) => (
              <span
                key={viewer.user_id}
                className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-[#F7F5F0] bg-[#EDE8DF] text-[9px] font-semibold text-[#4A463F] dark:border-zinc-950 dark:bg-zinc-800 dark:text-zinc-300"
              >
                {viewer.initial}
              </span>
            ))}
          </span>
          <span>{seenBySummaryText}</span>
        </button>
      )}
      {seenPopoverElement}
    </div>
  )

  const attachments = Array.isArray(message?.attachments) ? message.attachments : []

  const attachmentsList = attachments.length > 0 && (
    <div className="mt-2 flex flex-col gap-1.5">
      {attachments.map((att, idx) => {
        const attId = String(att?.file_id || att?.id || idx)
        if (att?.deleted) {
          return (
            <div
              key={attId}
              className="inline-flex max-w-sm items-center gap-2 rounded-lg border border-[#E8E3D9] bg-[#FAF8F5] px-3 py-1.5 text-xs italic text-[#6B665C] dark:border-zinc-800/80 dark:bg-zinc-900/50 dark:text-zinc-500"
            >
              <FileText className="h-3.5 w-3.5 shrink-0" />
              <span>File was removed</span>
            </div>
          )
        }

        const badgeText = getFileBadgeLabel(att?.filename, att?.content_type)
        const idxMeta = INDEX_STATUS_META[att?.index_status] || null

        return (
          <div
            key={attId}
            className="flex max-w-md flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#E8E3D9] bg-white px-3 py-2 shadow-2xs dark:border-zinc-800 dark:bg-zinc-900/80 dark:shadow-none"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="inline-flex shrink-0 items-center rounded-md border border-indigo-300/70 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-bold tracking-wider text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                {badgeText}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-medium text-[#171719] dark:text-zinc-100">
                  {att?.filename || 'Attachment'}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-[#6B665C] dark:text-zinc-500">
                  <span>{formatFileSize(att?.size_bytes)}</span>
                  {att?.page_count ? <span>· {att.page_count} pages</span> : null}
                  {idxMeta && (
                    <span
                      className={`rounded-full border px-1.5 py-0.2 text-[9px] font-medium ${idxMeta.badgeClass}`}
                    >
                      {idxMeta.label}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {onPreviewFile && (
                <button
                  type="button"
                  onClick={() =>
                    onPreviewFile({
                      id: att.file_id,
                      filename: att.filename,
                      content_type: att.content_type,
                      size_bytes: att.size_bytes,
                      page_count: att.page_count,
                      index_status: att.index_status,
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-1 text-[11px] font-medium text-[#171719] transition hover:border-indigo-400 hover:text-indigo-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:border-indigo-500/40 dark:hover:text-indigo-300"
                >
                  <Eye className="h-3 w-3" />
                  Preview
                </button>
              )}
              {workspaceId && att?.file_id && (
                <button
                  type="button"
                  onClick={() => downloadFile(workspaceId, att).catch(() => {})}
                  title="Download file"
                  aria-label={`Download ${att?.filename || 'file'}`}
                  className="inline-flex items-center gap-1 rounded-md border border-[#E8E3D9] bg-[#FAF8F5] px-2 py-1 text-[11px] font-medium text-[#4A463F] transition hover:border-[#D5CEC0] hover:text-[#171719] dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:text-white"
                >
                  <Download className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )

  const compactTime = formatCompactTime(message?.created_at)

  if (isAi) {
    return (
      <div
        data-message-id={messageId}
        className={`group relative flex items-start gap-3 rounded-xl border transition ${
          grouped ? 'px-3.5 py-2' : 'p-3.5'
        } ${
          isHighlighted
            ? 'border-indigo-400 bg-indigo-50/80 ring-2 ring-indigo-500/40 dark:bg-indigo-950/45 dark:ring-indigo-500/50'
            : isThreadActive
              ? 'border-indigo-400/70 bg-indigo-50/60 dark:border-indigo-500/50 dark:bg-indigo-950/35'
              : 'border-[#DFD8CA] bg-white shadow-2xs hover:border-[#D0C8B8] dark:border-indigo-500/25 dark:bg-indigo-950/20 dark:shadow-none dark:hover:border-indigo-500/35'
        }`}
      >
        {hoverActions}
        {grouped ? (
          <div className="w-8 shrink-0 pt-0.5 text-right">
            <span
              title={fullDateTitle}
              className="text-[10px] font-medium tabular-nums text-[#6B665C] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 dark:text-zinc-500"
            >
              {compactTime}
            </span>
          </div>
        ) : (
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#171719] text-indigo-400 ring-1 ring-[#2B2B30] dark:bg-indigo-600/25 dark:text-indigo-300 dark:ring-indigo-500/40">
            <Sparkles className="h-4 w-4" />
          </div>
        )}
        <div className="min-w-0 flex-1 pr-6">
          {!grouped && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-[#171719] dark:text-indigo-200">
                {message.sender_name || 'TeamX AI'}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-indigo-400/40 bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                <Sparkles className="h-2.5 w-2.5" />
                TeamX AI
              </span>
              <span title={fullDateTitle} className="text-[11px] tabular-nums text-[#6B665C] dark:text-zinc-500">
                {formatMessageTimestamp(message.created_at)}
              </span>
            </div>
          )}
          <div className={grouped ? '' : 'mt-1.5'}>
            <SafeMarkdown
              content={message?.content || ''}
              workspaceMembers={workspaceMembers}
              currentUserId={currentUid}
            />
          </div>
          {attachmentsList}
          {reactionPills}
          {threadSummaryBar}
          {seenByInlineLine}
        </div>
      </div>
    )
  }

  return (
    <div
      data-message-id={messageId}
      className={`group relative flex items-start gap-3 rounded-xl transition ${
        grouped
          ? 'px-2.5 py-0.5'
          : compact
            ? 'px-2 py-1.5'
            : 'px-2.5 py-1.5'
      } ${
        isHighlighted
          ? 'bg-indigo-500/10 ring-2 ring-inset ring-indigo-500/50 dark:bg-indigo-500/15 dark:ring-indigo-500/60'
          : isThreadActive
            ? 'bg-indigo-500/8 ring-1 ring-inset ring-indigo-500/25 dark:bg-indigo-500/10'
            : 'hover:bg-[#EFECE4]/70 dark:hover:bg-white/[0.03]'
      }`}
    >
      {hoverActions}
      {grouped ? (
        <div className="w-8 shrink-0 pt-0.5 text-right">
          <span
            title={fullDateTitle}
            className="text-[10px] font-medium tabular-nums text-[#6B665C] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 dark:text-zinc-500"
          >
            {compactTime}
          </span>
        </div>
      ) : canOpenSenderProfile ? (
        <UserAvatar
          user={senderProfile}
          size="sm"
          onClick={handleOpenSenderProfile}
          title={`View ${message.sender_name || 'member'}'s profile`}
          ariaLabel={`View ${message.sender_name || 'member'}'s profile`}
          className="relative z-10 mt-0.5"
        />
      ) : (
        <div className="mt-0.5 shrink-0">
          <UserAvatar user={senderProfile} size="sm" />
        </div>
      )}
      <div className="min-w-0 flex-1 pr-6">
        {!grouped && (
          <div className="flex items-baseline gap-2">
            {canOpenSenderProfile ? (
              <button
                type="button"
                onClick={handleOpenSenderProfile}
                className="relative z-10 cursor-pointer pointer-events-auto text-left text-sm font-semibold text-[#171719] decoration-indigo-500/40 underline-offset-2 transition hover:text-indigo-600 hover:underline dark:text-zinc-100 dark:hover:text-indigo-300"
              >
                {message.sender_name}
              </button>
            ) : (
              <span className="text-sm font-semibold text-[#171719] dark:text-zinc-100">{message.sender_name}</span>
            )}
            <span title={fullDateTitle} className="text-[11px] tabular-nums text-[#6B665C] dark:text-zinc-500">
              {formatMessageTimestamp(message.created_at)}
            </span>
          </div>
        )}
        <p
          className={`${grouped ? '' : 'mt-0.5'} whitespace-pre-wrap break-words text-sm leading-relaxed text-[#27272A] dark:text-zinc-300`}
        >
          <MentionText
            text={message?.content || ''}
            workspaceMembers={workspaceMembers}
            currentUserId={currentUid}
          />
        </p>
        {attachmentsList}
        {reactionPills}
        {threadSummaryBar}
        {seenByInlineLine}
      </div>
    </div>
  )
}
