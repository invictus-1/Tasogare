import type { NodeView } from '@shared/types'
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { usePane } from '../pane'
import { ChatTop } from './ChatTop'
import { PassageTools } from './PassageTools'
import { paneOf, useStore } from '../store'
import { useSpot } from '../spots'
import { subscribeStream } from '../stream'
import { Message } from './Message'
import { useMotion, useScrollFx } from '../look'
import { attachScrollFx } from '../scrollFx'

// Scrolling is left entirely to the browser's compositor: no scroll listeners, no JS-driven
// virtual list. Each message uses content-visibility: auto (see app.css), so off-screen
// messages skip layout and paint, and the thread is a plain block (not flex) so a message
// coming into view lays out alone. Measured with `TWILIGHT_SELFTEST` (src/main/selftest.ts).

/** The path as it reads: each summary moved in front of the messages it kept. */
function inReadingOrder(path: NodeView[]): NodeView[] {
  if (!path.some((n) => n.compaction?.kept)) return path
  const out = [...path]
  for (let i = 0; i < out.length; i++) {
    const kept = out[i].compaction?.kept ?? 0
    if (kept && i >= kept) out.splice(i - kept, 0, ...out.splice(i, 1))
  }
  return out
}

export function Thread() {
  const pane = usePane()
  const path = useStore((s) => paneOf(s.current!, pane).path)
  // A summary is stored after the exchange it kept word for word; it's shown above that exchange,
  // where it takes over, and the kept exchange still counts as the newest (its choices stay live).
  const shown = useMemo(() => inReadingOrder(path), [path])
  const lastReal = shown.findLastIndex((n) => !n.compaction)
  const spotKey = useStore((s) => `${s.current!.id}:${pane}`)
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)

  // Opens where it was left, or at the newest message; and remembers the place when leaving it.
  useSpot(spotKey, scroller, content, atBottom)

  // Track whether the reader is at the bottom without a scroll listener.
  useEffect(() => {
    const el = sentinel.current
    if (!el) return
    const io = new IntersectionObserver(([entry]) => (atBottom.current = entry.isIntersecting), {
      root: scroller.current,
      rootMargin: '0px 0px 80px 0px'
    })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  // Follow a streaming reply only while the reader is already at the bottom.
  const last = path[path.length - 1]
  const streamingId = last?.status === 'streaming' ? last.id : null
  // While you're selecting (the mouse held down, or text selected in the chat) it stays put, so a
  // selection isn't dragged along by the reply; it follows again once you let go and click away.
  const selecting = useRef(false)
  useEffect(() => {
    if (!streamingId) return
    return subscribeStream(streamingId, () => {
      requestAnimationFrame(() => {
        const el = scroller.current
        if (!el || !atBottom.current || selecting.current) return
        const sel = document.getSelection()
        if (sel && !sel.isCollapsed && el.contains(sel.anchorNode)) return
        el.scrollTop = el.scrollHeight
      })
    })
  }, [streamingId])

  // Its end brings its buttons, sources and choices all at once: they come into view too. Before
  // anything is painted, so `atBottom` still says where you were.
  const wasStreaming = useRef(streamingId)
  useLayoutEffect(() => {
    // The same message, now finished: not another chat or version, which has its own place.
    const ended = !streamingId && !!last && wasStreaming.current === last.id
    wasStreaming.current = streamingId
    const el = scroller.current
    if (!ended || !el || !atBottom.current || selecting.current) return
    const sel = document.getSelection()
    if (sel && !sel.isCollapsed && el.contains(sel.anchorNode)) return
    el.scrollTop = el.scrollHeight
  }, [streamingId])

  // Once the chat has painted, lay out every message for good ("warm") in one idle moment, so
  // later scrolling has no layout left to do. Warming them gradually measured far slower: each
  // change re-checks every placeholder, so one pass is cheapest.
  const count = path.length
  useEffect(() => {
    const root = content.current
    if (!root) return
    const handle = requestIdleCallback(
      () => root.querySelectorAll<HTMLElement>('.msg:not(.warm)').forEach((el) => el.classList.add('warm')),
      { timeout: 1000 }
    )
    return () => cancelIdleCallback(handle)
  }, [count])

  // Scroll to a newly sent message (not on opening: that's the place it was left, above). Only
  // when the chat grew by a message of yours or a reply being written: deleting, restoring and
  // stepping to another version change its length too, and leave you where you are.
  const before = useRef(-1)
  const sent = !!streamingId || last?.role === 'user'
  useEffect(() => {
    const grew = before.current >= 0 && count > before.current
    before.current = count
    const el = scroller.current
    if (grew && sent && el) el.scrollTop = el.scrollHeight
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count])

  // A search result: bring its message to the middle and light it up for a moment. Twice, since
  // messages above it may lay out at their real height after the first jump.
  const flash = useStore((s) => s.flash)
  useEffect(() => {
    if (!flash) return
    const el = (): HTMLElement | null | undefined => scroller.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(flash)}"]`)
    const go = (): void => {
      const message = el()
      if (!message) return
      scroller.current?.dispatchEvent(new Event('twilight-jump'))
      message.scrollIntoView({ block: 'center' })
    }
    const frame = requestAnimationFrame(go)
    const again = setTimeout(() => {
      go()
      el()?.classList.add('msg-flash')
      useStore.setState({ flash: null })
    }, 180)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(again)
    }
  }, [flash])

  return (
    <div className="thread-wrap">
      <div
        className="thread-scroll"
        ref={scroller}
        onPointerDown={() => {
          // Let go anywhere (a drag can end outside the chat) and it follows again.
          selecting.current = true
          const up = (): void => {
            selecting.current = false
            window.removeEventListener('pointerup', up)
            window.removeEventListener('pointercancel', up)
          }
          window.addEventListener('pointerup', up)
          window.addEventListener('pointercancel', up)
        }}
      >
        <ChatTop />
        <div className="thread" ref={content}>
          {shown.map((node, i) => (
            <Message key={node.id} node={node} next={shown[i + 1]} isLast={i === lastReal} />
          ))}
          <div ref={sentinel} className="thread-end" />
        </div>
      </div>
      <ScrollParticles scroller={scroller} />
      <PassageTools scroller={scroller} />
    </div>
  )
}

/** The scroll particles, when they're on and motion is Full (Windows' reduce motion turns them off too). */
export function ScrollParticles({ scroller }: { scroller: React.RefObject<HTMLDivElement | null> }) {
  const fx = useScrollFx()
  const motion = useMotion()
  const canvas = useRef<HTMLCanvasElement>(null)
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  const on = fx.on && motion === 'full' && !reduce
  useEffect(() => {
    if (!on || !scroller.current || !canvas.current) return
    return attachScrollFx(scroller.current, canvas.current, fx.style)
  }, [on, fx.style, scroller])
  return on ? <canvas ref={canvas} className="scroll-fx" data-style={fx.style} aria-hidden="true" /> : null
}
