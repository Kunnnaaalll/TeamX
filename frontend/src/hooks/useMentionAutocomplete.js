import { useState } from 'react'

function findActiveMentionToken(value, cursorPos) {
  if (typeof value !== 'string' || typeof cursorPos !== 'number') return null
  if (value.trimStart().startsWith('/')) return null

  const beforeCursor = value.slice(0, cursorPos)
  const match = /(?:^|\s)@([^\n@]{0,40})$/.exec(beforeCursor)
  if (!match) return null

  const query = match[1]
  // Stop suggesting once the user types multiple spaces past a name
  if (/\s{2,}/.test(query)) return null

  const atOffsetInMatch = match[0].lastIndexOf('@')
  const startIndex = match.index + atOffsetInMatch
  return {
    startIndex,
    endIndex: cursorPos,
    query,
  }
}

export default function useMentionAutocomplete({
  value,
  cursorPos,
  members = [],
  onlineUserIds = [],
  currentUserId = '',
  channel = null,
  allowTeamX = false,
}) {
  const [activeIndex, setActiveIndex] = useState(0)
  const [dismissedKey, setDismissedKey] = useState(null)

  const token = findActiveMentionToken(value, cursorPos)
  const tokenKey = token ? `${token.startIndex}:${token.query}` : null

  const currentUid = String(currentUserId || '')
  const onlineSet = new Set((onlineUserIds || []).map((id) => String(id)))
  const isPrivate = channel?.type === 'private'
  const privateMemberSet =
    isPrivate && Array.isArray(channel?.members)
      ? new Set(channel.members.map((id) => String(id)))
      : null

  let suggestions = []
  if (token && dismissedKey !== tokenKey) {
    const qLower = token.query.toLowerCase()

    const memberSuggestions = (members || [])
      .filter((member) => {
        const uid = String(member?.user_id || member?.id || '')
        if (!uid || uid === currentUid) return false
        if (privateMemberSet && !privateMemberSet.has(uid)) return false
        if (!qLower) return true
        const nameMatch = (member?.name || '').toLowerCase().includes(qLower)
        const emailMatch = (member?.email || '').toLowerCase().includes(qLower)
        return nameMatch || emailMatch
      })
      .map((member) => {
        const uid = String(member.user_id || member.id)
        return {
          id: uid,
          name: member.name || 'Team member',
          email: member.email || '',
          role: member.role || 'member',
          isOnline: onlineSet.has(uid),
          isAi: false,
          insertName: member.name || 'Team member',
        }
      })
      .slice(0, 7)

    if (allowTeamX && (!qLower || 'teamx'.includes(qLower))) {
      suggestions.push({
        id: '__teamx__',
        name: 'TeamX',
        email: 'AI Copilot · Ask about channel or workspace',
        role: 'ai',
        isOnline: true,
        isAi: true,
        insertName: 'TeamX',
      })
    }

    suggestions = [...suggestions, ...memberSuggestions]
  }

  const isOpen = Boolean(token && dismissedKey !== tokenKey && suggestions.length > 0)
  const safeIndex = isOpen ? Math.min(activeIndex, suggestions.length - 1) : 0

  const applySuggestion = (item) => {
    if (!token || !item) return null
    const inserted = `@${item.insertName} `
    const nextValue = `${value.slice(0, token.startIndex)}${inserted}${value.slice(token.endIndex)}`
    const nextCursor = token.startIndex + inserted.length
    setDismissedKey(null)
    setActiveIndex(0)
    return { nextValue, nextCursor }
  }

  const handleMentionKeyDown = (e, onApply) => {
    if (!isOpen) return false

    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => (prev + 1) % suggestions.length)
      return true
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length)
      return true
    }

    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault()
      e.stopPropagation()
      const picked = suggestions[safeIndex]
      const result = applySuggestion(picked)
      if (result) {
        onApply?.(result)
      }
      return true
    }

    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setDismissedKey(tokenKey)
      return true
    }

    return false
  }

  const resetDismiss = () => {
    if (dismissedKey !== null) {
      setDismissedKey(null)
    }
    setActiveIndex(0)
  }

  return {
    isOpen,
    suggestions,
    activeIndex: safeIndex,
    setActiveIndex,
    applySuggestion,
    handleMentionKeyDown,
    resetDismiss,
  }
}
