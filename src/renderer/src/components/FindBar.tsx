import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useCode } from '../codeStore'
import { useStore } from '../store'
import { ChevronDown, CloseIcon } from './Icons'
import { t } from '@/words'

// Open or closed, outside React so the command (Ctrl+F) can open it from anywhere.
let open = false
let focusTick = 0
const listeners = new Set<() => void>()
const subscribe = (cb: () => void): (() => void) => (listeners.add(cb), () => listeners.delete(cb))
const changed = (): void => listeners.forEach((l) => l())

/** Opens the find bar, or brings the cursor back to it when it's already open. */
export function openFind(): void {
  open = true
  focusTick++
  changed()
}

/** Text that isn't read as part of the page: what's being typed, code for the page itself, icons. */
const SKIP = 'textarea, input, select, script, style, svg, .find-bar, [aria-hidden="true"]'

/** Every place the words appear in what's on screen (the open section), in reading order. */
function findAll(query: string): Range[] {
  const root = document.querySelector('.app > main')
  if (!root || !query) return []
  // Not by lower-casing both: a few letters grow longer that way, and every place after them would be off.
  const needle = new RegExp(query.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'), 'giu')
  const ranges: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => (node.parentElement?.closest(SKIP) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
  })
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const found of (node.nodeValue ?? '').matchAll(needle)) {
      const range = new Range()
      range.setStart(node, found.index)
      range.setEnd(node, found.index + found[0].length)
      ranges.push(range)
    }
  }
  return ranges
}

const paint = (ranges: Range[], current: number): void => {
  // Added one by one: a word found a hundred thousand times is too many to hand over at once.
  const all = new Highlight()
  for (const range of ranges) all.add(range)
  CSS.highlights.set('find', all)
  if (ranges[current]) CSS.highlights.set('find-current', new Highlight(ranges[current]))
  else CSS.highlights.delete('find-current')
}

const clear = (): void => {
  CSS.highlights.delete('find')
  CSS.highlights.delete('find-current')
}

/**
 * Brings a match to the middle of the chat; twice, as messages above may lay out on the way.
 * A match inside something folded (a chat's summary, thinking, a tool step, a collapsed code block,
 * the rest of a long message) has nowhere on screen to scroll to, so it's unfolded first, as the
 * browser's own find does.
 */
function reveal(range: Range | undefined): void {
  const el = range?.startContainer.parentElement
  if (!range || !el) return
  for (let fold = el.closest('details:not([open])'); fold; fold = fold.parentElement?.closest('details:not([open])') ?? null) {
    // Its own summary line shows while folded.
    if (!fold.querySelector(':scope > summary')?.contains(el)) (fold as HTMLDetailsElement).open = true
  }
  const code = el.closest('.tw-codeblock.collapsed')
  if (code) {
    code.classList.remove('collapsed')
    const toggle = code.querySelector('[data-collapse]')
    if (toggle) toggle.textContent = t('Collapse')
  }
  // The rest of a long message, as Show all would: shown here at once so it can be measured, and
  // the button pressed so the message knows it's open.
  const rest = el.closest<HTMLElement>('.msg-rest[hidden]')
  if (rest) {
    rest.hidden = false
    rest.closest('.msg')?.querySelector<HTMLElement>('.msg-expand')?.click()
  }
  // A system prompt shown in two lines opens when clicked.
  el.closest<HTMLElement>('.chat-prompt-text.is-clamped')?.click()
  // Laid out for good, as the idle pass in Thread would, so its place is its real one.
  el.closest('.msg')?.classList.add('warm')
  centre(range)
  requestAnimationFrame(() => centre(range))
}

/**
 * Centres the words themselves in each box that scrolls around them, innermost first. Not the
 * element they're in: a reply's thinking or a long message is one tall block, and centring that
 * would bring every match in it to the same spot, often with the match itself off screen.
 */
function centre(range: Range): void {
  for (let box = range.startContainer.parentElement; box; box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight) continue
    const overflow = getComputedStyle(box).overflowY
    if (overflow !== 'auto' && overflow !== 'scroll') continue
    const at = range.getBoundingClientRect()
    const view = box.getBoundingClientRect()
    box.scrollTop += at.top + at.height / 2 - (view.top + view.height / 2)
  }
}

/**
 * Find on the page (Ctrl+F): matches light up as you type, Enter and Shift+Enter step through
 * them, Esc closes. It reads the open section only, so a chat's thread or the Judge, never the
 * sidebar. The writing editor keeps its own find.
 */
export function FindBar() {
  const isOpen = useSyncExternalStore(subscribe, () => open)
  const tick = useSyncExternalStore(subscribe, () => focusTick)
  const [query, setQuery] = useState('')
  const [count, setCount] = useState(0)
  const [index, setIndex] = useState(0)
  const ranges = useRef<Range[]>([])
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!isOpen) return
    input.current?.focus()
    input.current?.select()
  }, [isOpen, tick])

  // Search as you type, settled for a moment so a long chat isn't read on every key.
  useEffect(() => {
    if (!isOpen) return
    const timer = setTimeout(() => {
      ranges.current = findAll(query)
      setCount(ranges.current.length)
      setIndex(0)
      paint(ranges.current, 0)
      reveal(ranges.current[0])
    }, 120)
    return () => clearTimeout(timer)
  }, [query, isOpen])

  // Another chat or session: what it holds is marked and counted, and nothing scrolls.
  const place = [useStore((s) => s.mode), useStore((s) => s.current?.id), useCode((s) => s.current?.id)].join()
  useEffect(() => {
    if (!isOpen || !query) return
    const timer = setTimeout(() => {
      ranges.current = findAll(query)
      setCount(ranges.current.length)
      setIndex(0)
      paint(ranges.current, 0)
    }, 200)
    return () => clearTimeout(timer)
  }, [place])

  useEffect(() => (isOpen ? undefined : clear()), [isOpen])

  if (!isOpen) return null

  const step = (by: 1 | -1): void => {
    // Read again first: a reply may have streamed in or the chat changed since the last search.
    ranges.current = findAll(query)
    const n = ranges.current.length
    setCount(n)
    if (!n) return paint([], 0)
    const next = (((index + by) % n) + n) % n
    setIndex(next)
    paint(ranges.current, next)
    reveal(ranges.current[next])
  }
  const close = (): void => {
    open = false
    changed()
  }

  return (
    <div className="find-bar" role="search">
      <input
        ref={input}
        value={query}
        placeholder={t('Find')}
        aria-label={t('Find on the page')}
        spellCheck={false}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            step(e.shiftKey ? -1 : 1)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            close()
          }
        }}
      />
      <span className="find-count" aria-live="polite">
        {query ? (count ? t('{number} of {count}', { number: index + 1, count }) : t('No matches')) : ''}
      </span>
      <button className="tw-btn tw-btn-ghost tw-btn-icon find-prev" aria-label={t('Previous match (Shift+Enter)')} title={t('Previous (Shift+Enter)')} disabled={!count} onClick={() => step(-1)}>
        <ChevronDown size={14} />
      </button>
      <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Next match (Enter)')} title={t('Next (Enter)')} disabled={!count} onClick={() => step(1)}>
        <ChevronDown size={14} />
      </button>
      <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Close find (Esc)')} title={t('Close (Esc)')} onClick={close}>
        <CloseIcon size={14} />
      </button>
    </div>
  )
}
