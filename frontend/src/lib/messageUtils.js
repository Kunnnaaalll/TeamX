export function getMessageId(msg) {
  return String(msg?._id || msg?.id || '')
}

export function applyOptimisticReaction(reactions, userId, emoji) {
  const uid = String(userId || '')
  if (!uid) return reactions
  const list = Array.isArray(reactions) ? reactions : []
  const next = []
  let matched = false

  for (const item of list) {
    if (item.emoji === emoji) {
      matched = true
      const userIds = Array.isArray(item.user_ids) ? item.user_ids.map(String) : []
      if (userIds.includes(uid)) {
        const remaining = userIds.filter((id) => id !== uid)
        if (remaining.length > 0) {
          next.push({ emoji, user_ids: remaining })
        }
      } else {
        next.push({ emoji, user_ids: [...userIds, uid] })
      }
    } else {
      next.push(item)
    }
  }

  if (!matched) {
    next.push({ emoji, user_ids: [uid] })
  }
  return next
}

export function formatMessageTimestamp(isoString) {
  if (!isoString) return ''
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return ''

  const now = new Date()
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()

  if (isToday) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  }

  return date.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatCompactTime(isoString) {
  if (!isoString) return ''
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

export function getMessageDayKey(isoString) {
  if (!isoString) return ''
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return ''
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function formatDateDividerLabel(isoString) {
  if (!isoString) return ''
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return ''

  const now = new Date()
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const msgStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const dayDiff = Math.round((todayStart - msgStart) / (24 * 60 * 60 * 1000))

  if (dayDiff === 0) return 'Today'
  if (dayDiff === 1) return 'Yesterday'

  return date.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export function shouldGroupMessages(prevMsg, currMsg) {
  if (!prevMsg || !currMsg) return false

  const prevDay = getMessageDayKey(prevMsg.created_at)
  const currDay = getMessageDayKey(currMsg.created_at)
  if (!prevDay || prevDay !== currDay) return false

  const prevAi = Boolean(prevMsg.is_ai) || prevMsg.sender_id === 'teamx-ai'
  const currAi = Boolean(currMsg.is_ai) || currMsg.sender_id === 'teamx-ai'
  if (prevAi !== currAi) return false

  if (String(prevMsg.sender_id || '') !== String(currMsg.sender_id || '')) return false
  if ((prevMsg.sender_name || '') !== (currMsg.sender_name || '')) return false

  const prevTs = Date.parse(prevMsg.created_at || '')
  const currTs = Date.parse(currMsg.created_at || '')
  if (Number.isNaN(prevTs) || Number.isNaN(currTs)) return false

  const deltaMs = currTs - prevTs
  return deltaMs >= 0 && deltaMs <= 5 * 60 * 1000
}

export function formatRelativeTime(isoString) {
  if (!isoString) return ''
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return ''

  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000))
  if (diffSec < 60) return 'just now'
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}m ago`
  const diffHours = Math.floor(diffMin / 60)
  if (diffHours < 24) return `${diffHours}h ago`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays < 7) return `${diffDays}d ago`
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
}

export function tokenizeMessageMentions(text, workspaceMembers = [], currentUserId = '') {
  if (!text || typeof text !== 'string') return [{ type: 'text', text: '' }]

  const currentUid = currentUserId ? String(currentUserId) : ''
  const candidates = []
  const seen = new Set()

  ;(workspaceMembers || []).forEach((member) => {
    const uid = String(member?.user_id || member?.id || '').trim()
    if (!uid) return
    const rawName = (member?.name || '').trim()
    const rawEmail = (member?.email || '').trim()

    const aliases = []
    if (rawName) {
      aliases.push(rawName)
      const firstToken = rawName.split(/\s+/)[0]
      if (firstToken) aliases.push(firstToken)
    }
    if (rawEmail && rawEmail.includes('@')) {
      const prefix = rawEmail.split('@')[0].trim()
      if (prefix) aliases.push(prefix)
    }

    aliases.forEach((alias) => {
      const lower = alias.toLowerCase()
      if (!lower || lower === 'teamx') return
      const key = `${lower}:${uid}`
      if (!seen.has(key)) {
        seen.add(key)
        candidates.push({ aliasLower: lower, uid })
      }
    })
  })

  candidates.sort((a, b) => b.aliasLower.length - a.aliasLower.length)

  const segments = []
  const lowerText = text.toLowerCase()
  let cursor = 0
  let searchPos = 0

  while (searchPos < text.length) {
    const atPos = text.indexOf('@', searchPos)
    if (atPos === -1) break

    if (atPos > 0) {
      const prevCh = text[atPos - 1]
      if (/[a-zA-Z0-9_@]/.test(prevCh)) {
        searchPos = atPos + 1
        continue
      }
    }

    const remainderLower = lowerText.slice(atPos + 1)

    if (
      remainderLower.startsWith('teamx') &&
      (remainderLower.length === 5 || !/[a-zA-Z0-9_-]/.test(remainderLower[5]))
    ) {
      if (atPos > cursor) {
        segments.push({ type: 'text', text: text.slice(cursor, atPos) })
      }
      segments.push({ type: 'teamx', text: text.slice(atPos, atPos + 6) })
      cursor = atPos + 6
      searchPos = cursor
      continue
    }

    let matched = null
    for (const candidate of candidates) {
      if (remainderLower.startsWith(candidate.aliasLower)) {
        const endIdx = candidate.aliasLower.length
        if (
          endIdx === remainderLower.length ||
          !/[a-zA-Z0-9_-]/.test(remainderLower[endIdx])
        ) {
          matched = candidate
          break
        }
      }
    }

    if (matched) {
      if (atPos > cursor) {
        segments.push({ type: 'text', text: text.slice(cursor, atPos) })
      }
      const matchEnd = atPos + 1 + matched.aliasLower.length
      segments.push({
        type: currentUid && matched.uid === currentUid ? 'self_mention' : 'mention',
        text: text.slice(atPos, matchEnd),
      })
      cursor = matchEnd
      searchPos = cursor
    } else {
      searchPos = atPos + 1
    }
  }

  if (cursor < text.length) {
    segments.push({ type: 'text', text: text.slice(cursor) })
  }

  return segments.length > 0 ? segments : [{ type: 'text', text }]
}

export function isReadCursorAheadOrEqual(candidate, existing) {
  if (!candidate) return false
  if (!existing) return true

  const candTime = Date.parse(candidate.last_read_message_created_at || '') || 0
  const existTime = Date.parse(existing.last_read_message_created_at || '') || 0
  if (candTime !== existTime) {
    return candTime >= existTime
  }

  const candId = String(candidate.last_read_message_id || '')
  const existId = String(existing.last_read_message_id || '')
  return candId >= existId
}

export function computeMessageReadReceipts(
  messages = [],
  readStatesByUser = {},
  currentUserId = '',
  workspaceMembers = [],
) {
  const seenByMessageId = {}
  const latestSeenHereByMessageId = {}
  if (!Array.isArray(messages) || messages.length === 0) {
    return { seenByMessageId, latestSeenHereByMessageId }
  }

  const currentUid = String(currentUserId || '')
  const memberNameById = new Map()
  ;(workspaceMembers || []).forEach((m) => {
    const uid = String(m?.user_id || m?.id || '').trim()
    if (uid && m?.name) {
      memberNameById.set(uid, m.name)
    }
  })

  const messageIndexById = new Map()
  const messageTimes = messages.map((msg, idx) => {
    const msgId = getMessageId(msg)
    if (msgId) messageIndexById.set(msgId, idx)
    return Date.parse(msg?.created_at || '') || 0
  })

  messages.forEach((msg) => {
    const msgId = getMessageId(msg)
    if (msgId) {
      seenByMessageId[msgId] = []
      latestSeenHereByMessageId[msgId] = []
    }
  })

  Object.entries(readStatesByUser || {}).forEach(([rawUid, cursor]) => {
    const uid = String(rawUid || cursor?.user_id || '').trim()
    if (!uid || uid === currentUid || !cursor) return

    const cursorMsgId = String(cursor.last_read_message_id || '')
    let reachedIdx = cursorMsgId && messageIndexById.has(cursorMsgId)
      ? messageIndexById.get(cursorMsgId)
      : -1

    if (reachedIdx === -1) {
      const cursorTime = Date.parse(cursor.last_read_message_created_at || '') || 0
      if (cursorTime > 0) {
        for (let i = messageTimes.length - 1; i >= 0; i -= 1) {
          if (messageTimes[i] <= cursorTime) {
            reachedIdx = i
            break
          }
        }
      }
    }

    if (reachedIdx < 0) return

    const name = memberNameById.get(uid) || 'Team member'
    const viewer = {
      user_id: uid,
      name,
      initial: name.trim().charAt(0).toUpperCase() || 'T',
      updated_at: cursor.updated_at || cursor.last_read_message_created_at || null,
    }

    const reachedMsgId = getMessageId(messages[reachedIdx])
    if (reachedMsgId && latestSeenHereByMessageId[reachedMsgId]) {
      latestSeenHereByMessageId[reachedMsgId].push(viewer)
    }

    for (let i = 0; i <= reachedIdx; i += 1) {
      const mId = getMessageId(messages[i])
      if (mId && seenByMessageId[mId]) {
        seenByMessageId[mId].push(viewer)
      }
    }
  })

  return { seenByMessageId, latestSeenHereByMessageId }
}
