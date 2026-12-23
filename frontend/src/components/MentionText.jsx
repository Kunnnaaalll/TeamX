import { Fragment } from 'react'
import { tokenizeMessageMentions } from '../lib/messageUtils'

export default function MentionText({
  text,
  workspaceMembers = [],
  currentUserId = '',
}) {
  const segments = tokenizeMessageMentions(text, workspaceMembers, currentUserId)
  return segments.map((seg, idx) => {
    if (seg.type === 'teamx') {
      return (
        <span
          key={idx}
          className="inline-block rounded bg-indigo-100 px-1 py-0.2 font-medium text-indigo-800 ring-1 ring-inset ring-indigo-300 dark:bg-indigo-500/20 dark:text-indigo-200 dark:ring-indigo-500/30"
        >
          {seg.text}
        </span>
      )
    }
    if (seg.type === 'self_mention') {
      return (
        <span
          key={idx}
          className="inline-block rounded bg-amber-100 px-1 py-0.2 font-semibold text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/20 dark:text-amber-200 dark:ring-amber-400/40"
        >
          {seg.text}
        </span>
      )
    }
    if (seg.type === 'mention') {
      return (
        <span
          key={idx}
          className="inline-block rounded bg-indigo-50 px-1 py-0.2 font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300"
        >
          {seg.text}
        </span>
      )
    }
    return <Fragment key={idx}>{seg.text}</Fragment>
  })
}
