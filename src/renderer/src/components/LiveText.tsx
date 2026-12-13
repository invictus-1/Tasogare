import { memo } from 'react'
import { renderMarkdownLive } from '../markdown'

/**
 * A streaming reply in blocks (split at blank lines outside code fences): finished blocks are drawn
 * once and never touched again, so text in them can be selected and copied while the rest streams.
 * Only the block still being written is redrawn as text arrives.
 */
function liveBlocks(text: string): string[] {
  const blocks: string[] = []
  let current: string[] = []
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1].slice(0, 3)
    if (marker) fence = fence === null ? marker : marker === fence ? null : fence
    if (fence === null && !marker && line.trim() === '' && current.length) {
      blocks.push(current.join('\n'))
      current = []
    } else current.push(line)
  }
  blocks.push(current.join('\n'))
  return blocks
}

const LiveBlock = memo(function LiveBlock({ md }: { md: string }) {
  return <div className="md-block" dangerouslySetInnerHTML={{ __html: renderMarkdownLive(md) }} />
})

/** Text still being written, drawn block by block. */
export function LiveText({ text }: { text: string }) {
  return liveBlocks(text).map((block, i) => <LiveBlock key={i} md={block} />)
}
