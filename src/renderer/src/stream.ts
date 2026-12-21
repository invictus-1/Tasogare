import type { StreamEvent } from '@shared/types'
import type { ToolApproval } from '@shared/mcp'

// Streaming text lives outside React state. Deltas are appended to a buffer and subscribers
// are notified at most once per animation frame, so a fast model never re-renders the thread
// more often than the screen refreshes, and only the streaming message re-renders at all.

interface Buffer {
  text: string
  thinking: string
  /** It has begun to think, though it may show nothing of that until it's done; and about how many tokens so far. */
  thinks: boolean
  thought: number
  /** Searches, page reads and tool calls so far ("Searching: …"), newest last. */
  activity: string[]
  /** A tool call waiting for your approval. */
  approval: ToolApproval | null
}

const EMPTY: Buffer = { text: '', thinking: '', thinks: false, thought: 0, activity: [], approval: null }

const buffers = new Map<string, Buffer>()
const listeners = new Map<string, Set<() => void>>()
const dirty = new Set<string>()
let frame = 0

function flush(): void {
  frame = 0
  for (const id of dirty) listeners.get(id)?.forEach((l) => l())
  dirty.clear()
}

export function handleStreamEvent(event: StreamEvent): void {
  if (event.kind === 'done') return
  const buf = buffers.get(event.nodeId) ?? { ...EMPTY }
  if (event.kind === 'text') buf.text += event.delta
  else if (event.kind === 'thinking') {
    buf.thinking += event.delta
    buf.thinks = true
    buf.thought += event.tokens ?? 0
  }
  else if (event.kind === 'approval') buf.approval = event.approval
  // A new array, so a subscriber comparing snapshots sees the change.
  else buf.activity = [...buf.activity, event.label]
  buffers.set(event.nodeId, buf)
  dirty.add(event.nodeId)
  if (!frame) frame = requestAnimationFrame(flush)
}

export function readStream(nodeId: string): Buffer {
  return buffers.get(nodeId) ?? EMPTY
}

export function clearStream(nodeId: string): void {
  buffers.delete(nodeId)
}

export function subscribeStream(nodeId: string, listener: () => void): () => void {
  let set = listeners.get(nodeId)
  if (!set) listeners.set(nodeId, (set = new Set()))
  set.add(listener)
  return () => {
    set.delete(listener)
    if (!set.size) listeners.delete(nodeId)
  }
}
