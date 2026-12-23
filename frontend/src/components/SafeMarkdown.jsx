import { Fragment, useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import MentionText from './MentionText'

function CodeBlock({ language, code }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-[#2B2B30] bg-[#171719] dark:border-white/[0.08] dark:bg-zinc-950/90">
      <div className="flex items-center justify-between border-b border-[#2B2B30] bg-[#202024] px-3 py-1.5 text-[11px] text-zinc-400 dark:border-white/[0.06] dark:bg-zinc-900/70">
        <span className="font-mono lowercase">{language || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy code block"
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              <span className="text-emerald-300">Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-xs leading-relaxed text-[#F7F5F0] dark:text-zinc-200">
        <code className="font-mono">{code}</code>
      </pre>
    </div>
  )
}

const INLINE_TOKEN_RE =
  /(`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|\*[^*\n]+\*|_[^_\n]+_)/g

function renderInlineMarkdown(text, workspaceMembers, currentUserId, keyPrefix = 'in') {
  if (!text) return null
  const parts = String(text).split(INLINE_TOKEN_RE)

  return parts.map((part, idx) => {
    if (!part) return null
    const k = `${keyPrefix}-${idx}`

    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code
          key={k}
          className="rounded border border-[#E8E3D9] bg-[#F3EFE7] px-1.5 py-0.5 font-mono text-[12px] text-indigo-700 dark:border-white/[0.08] dark:bg-zinc-900/90 dark:text-indigo-200"
        >
          {part.slice(1, -1)}
        </code>
      )
    }

    if (part.startsWith('[') && part.includes('](') && part.endsWith(')')) {
      const match = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part)
      if (match) {
        return (
          <a
            key={k}
            href={match[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-indigo-600 underline decoration-indigo-500/40 underline-offset-2 transition hover:text-indigo-700 dark:text-indigo-300 dark:hover:text-indigo-200"
          >
            {match[1]}
          </a>
        )
      }
    }

    if (
      (part.startsWith('**') && part.endsWith('**') && part.length > 4) ||
      (part.startsWith('__') && part.endsWith('__') && part.length > 4)
    ) {
      return (
        <strong key={k} className="font-semibold text-[#171719] dark:text-zinc-100">
          {renderInlineMarkdown(part.slice(2, -2), workspaceMembers, currentUserId, k)}
        </strong>
      )
    }

    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
      return (
        <del key={k} className="text-[#8C857A] line-through dark:text-zinc-500">
          {renderInlineMarkdown(part.slice(2, -2), workspaceMembers, currentUserId, k)}
        </del>
      )
    }

    if (
      (part.startsWith('*') && part.endsWith('*') && part.length > 2) ||
      (part.startsWith('_') && part.endsWith('_') && part.length > 2)
    ) {
      return (
        <em key={k} className="italic text-[#27272A] dark:text-zinc-200">
          {renderInlineMarkdown(part.slice(1, -1), workspaceMembers, currentUserId, k)}
        </em>
      )
    }

    return (
      <MentionText
        key={k}
        text={part}
        workspaceMembers={workspaceMembers}
        currentUserId={currentUserId}
      />
    )
  })
}

function parseMarkdownBlocks(text) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // Fenced code block
    const fenceMatch = /^```([a-zA-Z0-9_-]*)\s*$/.exec(line.trim())
    if (fenceMatch) {
      const lang = fenceMatch[1] || ''
      const codeLines = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i += 1
      }
      blocks.push({ type: 'code', language: lang, code: codeLines.join('\n') })
      continue
    }

    // Blank line
    if (!line.trim()) {
      i += 1
      continue
    }

    // Horizontal rule
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }

    // Heading
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(line.trim())
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length,
        text: headingMatch[2],
      })
      i += 1
      continue
    }

    // Blockquote
    if (line.trimStart().startsWith('>')) {
      const quoteLines = []
      while (i < lines.length && lines[i].trimStart().startsWith('>')) {
        quoteLines.push(lines[i].trimStart().replace(/^>\s?/, ''))
        i += 1
      }
      blocks.push({ type: 'blockquote', lines: quoteLines })
      continue
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items = []
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ''))
        i += 1
      }
      blocks.push({ type: 'ul', items })
      continue
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ''))
        i += 1
      }
      blocks.push({ type: 'ol', items })
      continue
    }

    // Paragraph (coalesce contiguous plain lines until blank/block boundary)
    const paraLines = []
    while (i < lines.length) {
      const curr = lines[i]
      if (
        !curr.trim() ||
        /^```/.test(curr.trim()) ||
        /^(#{1,4})\s+/.test(curr.trim()) ||
        curr.trimStart().startsWith('>') ||
        /^\s*[-*•]\s+/.test(curr) ||
        /^\s*\d+\.\s+/.test(curr) ||
        /^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(curr)
      ) {
        break
      }
      paraLines.push(curr)
      i += 1
    }
    if (paraLines.length > 0) {
      blocks.push({ type: 'paragraph', lines: paraLines })
    }
  }

  return blocks
}

export default function SafeMarkdown({
  content,
  workspaceMembers = [],
  currentUserId = '',
}) {
  const blocks = parseMarkdownBlocks(content)

  if (blocks.length === 0) {
    return null
  }

  return (
    <div className="space-y-2 text-sm leading-relaxed text-[#27272A] dark:text-zinc-200">
      {blocks.map((block, idx) => {
        if (block.type === 'code') {
          return <CodeBlock key={idx} language={block.language} code={block.code} />
        }

        if (block.type === 'hr') {
          return <hr key={idx} className="my-2 border-[#E8E3D9] dark:border-white/[0.08]" />
        }

        if (block.type === 'heading') {
          const sizeClass =
            block.level === 1
              ? 'text-base font-bold text-[#171719] dark:text-zinc-100'
              : block.level === 2
                ? 'text-[15px] font-semibold text-[#171719] dark:text-zinc-100'
                : 'text-sm font-semibold text-[#171719] dark:text-zinc-100'
          return (
            <div key={idx} className={`${sizeClass} pt-0.5`}>
              {renderInlineMarkdown(block.text, workspaceMembers, currentUserId, `h-${idx}`)}
            </div>
          )
        }

        if (block.type === 'blockquote') {
          return (
            <blockquote
              key={idx}
              className="border-l-2 border-indigo-500/50 pl-3 text-xs leading-relaxed text-[#57524A] dark:text-zinc-300"
            >
              {block.lines.map((line, lIdx) => (
                <p key={lIdx}>
                  {renderInlineMarkdown(line, workspaceMembers, currentUserId, `bq-${idx}-${lIdx}`)}
                </p>
              ))}
            </blockquote>
          )
        }

        if (block.type === 'ul') {
          return (
            <ul key={idx} className="list-disc space-y-1 pl-5 text-sm text-[#27272A] marker:text-indigo-500 dark:text-zinc-200 dark:marker:text-indigo-400">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="break-words">
                  {renderInlineMarkdown(
                    item,
                    workspaceMembers,
                    currentUserId,
                    `ul-${idx}-${itemIdx}`,
                  )}
                </li>
              ))}
            </ul>
          )
        }

        if (block.type === 'ol') {
          return (
            <ol key={idx} className="list-decimal space-y-1 pl-5 text-sm text-[#27272A] marker:text-indigo-600 dark:text-zinc-200 dark:marker:text-indigo-300">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="break-words">
                  {renderInlineMarkdown(
                    item,
                    workspaceMembers,
                    currentUserId,
                    `ol-${idx}-${itemIdx}`,
                  )}
                </li>
              ))}
            </ol>
          )
        }

        return (
          <p key={idx} className="whitespace-pre-wrap break-words">
            {block.lines.map((line, lIdx) => (
              <Fragment key={lIdx}>
                {lIdx > 0 && '\n'}
                {renderInlineMarkdown(line, workspaceMembers, currentUserId, `p-${idx}-${lIdx}`)}
              </Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}
