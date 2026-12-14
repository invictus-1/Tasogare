import { useLayoutEffect, useRef, type PointerEvent, type RefObject } from 'react'

// The edges of the column in Code and Story mode, which you can drag to make it wider or narrower.
// The message box and the bars above it take the same width (--thread). Each mode keeps its own.
// The width is set on the page itself and not through React: a long story would be drawn anew with
// every pixel of the drag.

/** The width they come with, and the narrowest the bar under the message box still fits in. */
const USUAL = 760
const LEAST = 480
const key = (story: boolean): string => (story ? 'twilight.storyWidth' : 'twilight.codeWidth')

function kept(story: boolean): number {
  try {
    const n = Number(localStorage.getItem(key(story)))
    return n >= LEAST ? n : USUAL
  } catch {
    return USUAL
  }
}

export function ColumnEdges({ scroller, atEnd }: { scroller: RefObject<HTMLDivElement | null>; atEnd: RefObject<boolean> }) {
  const box = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const page = (): HTMLElement | null => box.current?.closest<HTMLElement>('.code-view') ?? null
  const isStory = (): boolean => !!page()?.classList.contains('story-view')

  const show = (width: number): void => {
    page()?.style.setProperty('--thread', `${width}px`)
    box.current?.querySelector('[aria-valuenow]')?.setAttribute('aria-valuenow', String(width))
  }
  useLayoutEffect(() => {
    show(kept(isStory()))
    return () => cancelAnimationFrame(frame.current)
  }, [])

  /** Sets the width with the line you are reading held where it is, or the end if you are there. */
  const set = (width: number): void => {
    const el = scroller.current
    const room = box.current?.parentElement?.clientWidth ?? 0
    if (!el || !room) return
    const next = Math.round(Math.max(LEAST, Math.min(width, Math.max(LEAST, room))))
    const end = atEnd.current
    const top = el.getBoundingClientRect().top
    const line = end ? null : [...el.querySelectorAll<HTMLElement>('.code-thread p, .code-thread li, .code-thread pre, .code-thread [data-node]')].find((x) => x.getBoundingClientRect().bottom > top + 8 && !x.querySelector('p, li, pre'))
    const was = line?.getBoundingClientRect().top ?? 0
    show(next)
    if (end) el.scrollTop = el.scrollHeight
    else if (line) el.scrollTop += line.getBoundingClientRect().top - was
    try {
      if (next === USUAL) localStorage.removeItem(key(isStory()))
      else localStorage.setItem(key(isStory()), String(next))
    } catch {
      /* storage unavailable: the width just isn't remembered */
    }
  }

  const drag = (side: -1 | 1) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return
      e.preventDefault()
      e.currentTarget.setPointerCapture(e.pointerId)
      document.body.classList.add('resizing')
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
      const x = e.clientX
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => {
        const r = box.current?.parentElement?.getBoundingClientRect()
        // The column stays in the middle, so both edges move; past the middle it stays at its narrowest.
        if (r) set(2 * side * (x - (r.left + r.width / 2)))
      })
    },
    // Also when the drag is cut off, or the page would stay in the middle of one.
    onLostPointerCapture: () => document.body.classList.remove('resizing'),
    onDoubleClick: () => set(USUAL)
  })
  const title = 'Drag to make the text wider or narrower · double-click to reset'
  return (
    <div ref={box} className="column-edges">
      <div className="resize-handle column-edge column-edge-left" aria-hidden="true" title={title} {...drag(-1)} />
      <div
        className="resize-handle column-edge column-edge-right"
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="Width of the text (arrow keys, or double-click to reset)"
        aria-valuemin={LEAST}
        aria-valuenow={USUAL}
        title={title}
        {...drag(1)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -40, ArrowRight: 40 }[e.key]
          if (!step) return
          e.preventDefault()
          set((parseInt(page()?.style.getPropertyValue('--thread') ?? '', 10) || USUAL) + step)
        }}
      />
    </div>
  )
}
