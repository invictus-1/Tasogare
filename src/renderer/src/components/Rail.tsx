import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { keysFor, keyText, openChatTab, openMode, useBindings } from '../commands'
import { useStore, type Mode } from '../store'
import { AppIcon } from './AppIcon'
import { FeatherIcon, ScaleIcon, SearchIcon, SettingsIcon, SparkIcon, SpeechIcon } from './Icons'
import { t } from '@/words'

// Chat and Code are one tab: its button opens the side you were on last, and a switch at the top
// of its sidebar goes between them. Code is still a section of its own underneath (`mode`).
// The names are the rail's own (`||rail`): there is room for about nine letters, so a language with a
// long word has a shorter one here than on the page.
const SECTIONS: { mode: Mode; label: string; icon: ReactNode; command: string }[] = [
  { mode: 'chat', label: t('Chat||rail'), icon: <SpeechIcon size={19} />, command: 'go-chat' },
  { mode: 'write', label: t('Writing||rail'), icon: <FeatherIcon size={19} />, command: 'go-write' },
  { mode: 'judge', label: t('Judge||rail'), icon: <ScaleIcon size={19} />, command: 'go-judge' },
  { mode: 'insights', label: t('Insights||rail'), icon: <SparkIcon size={19} />, command: 'go-insights' }
]
/** The section whose button is lit: Code lights the Chat tab it belongs to. */
const tabOf = (mode: Mode): Mode => (mode === 'code' ? 'chat' : mode)

// Your order for the sections, kept per install like the theme. Sections added in a later
// version join at the end, and one no longer on the rail (Code, before 2.5) drops out.
const ORDER_KEY = 'twilight.railOrder'
function savedOrder(): Mode[] {
  const all = SECTIONS.map((s) => s.mode)
  try {
    const saved = (JSON.parse(localStorage.getItem(ORDER_KEY) ?? '[]') as Mode[]).filter((m) => all.includes(m))
    return [...saved, ...all.filter((m) => !saved.includes(m))]
  } catch {
    return all
  }
}
function saveOrder(order: Mode[]): void {
  try {
    localStorage.setItem(ORDER_KEY, JSON.stringify(order))
  } catch {
    // Storage unavailable: the order holds for this session.
  }
}
const moved = <T,>(list: T[], from: number, to: number): T[] => {
  const out = [...list]
  out.splice(to, 0, ...out.splice(from, 1))
  return out
}

interface Drag {
  mode: Mode
  from: number
  over: number
  dy: number
  /** One slot's height: an item and the gap after it. */
  slot: number
  /** The first slot's top and an item's height, for drawing where it will land. */
  top: number
  height: number
}

/**
 * The column of sections down the left edge, each an icon with its name under it. It stays when
 * the sidebar is hidden; clicking the section you're in shows or hides the sidebar. Sections can
 * be dragged into your own order: the one you hold lifts and follows the pointer while the others
 * slide aside to open its new place (Alt+Up and Alt+Down move the focused one too).
 */
export function Rail() {
  useBindings()
  const mode = useStore((s) => s.mode)
  const settingsOpen = useStore((s) => s.settingsOpen)
  const latestUpdate = useStore((s) => s.updates?.latest)
  const tip = (label: string, command: string): string => (keysFor(command) ? `${label} (${keyText(keysFor(command))})` : label)
  const [order, setOrder] = useState(savedOrder)
  const [drag, setDrag] = useState<Drag | null>(null)
  // After a drop, the item eases from where it was let go into its slot.
  const [settle, setSettle] = useState<{ mode: Mode; offset: number } | null>(null)
  const dragged = useRef(false)
  const list = useRef<HTMLDivElement>(null)
  // The highlight that glides to the section you pick (Extras): placed beside the selected one.
  const glide = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const bar = glide.current
    const item = list.current?.querySelector<HTMLElement>('.rail-item[aria-selected="true"]')
    if (!bar) return
    bar.style.opacity = item ? '1' : '0'
    if (!item) return
    // The selected button can grow when the window passes a height breakpoint.
    const place = (): void => {
      bar.style.setProperty('--rail-middle', `${item.offsetHeight / 2}px`)
      bar.style.transform = `translate(calc(${item.offsetLeft}px + var(--mark-x, -6px)), calc(${item.offsetTop}px + var(--mark-y, 10px)))`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(item)
    return () => observer.disconnect()
  })
  useLayoutEffect(() => {
    if (!settle) return
    const frame = requestAnimationFrame(() => setSettle(null))
    return () => cancelAnimationFrame(frame)
  }, [settle])

  const commit = (next: Mode[]): void => {
    setOrder(next)
    saveOrder(next)
  }

  const start = (e: React.PointerEvent<HTMLButtonElement>, m: Mode, index: number): void => {
    if (e.button !== 0) return
    const y0 = e.clientY
    const item = e.currentTarget
    const slot = item.offsetHeight + parseFloat(getComputedStyle(list.current!).rowGap || '4')
    const top = (list.current!.firstElementChild as HTMLElement).offsetTop
    let live: Drag | null = null
    dragged.current = false
    const move = (ev: PointerEvent): void => {
      const dy = ev.clientY - y0
      if (!live && Math.abs(dy) < 5) return
      const over = Math.max(0, Math.min(order.length - 1, index + Math.round(dy / slot)))
      live = { mode: m, from: index, over, dy, slot, top, height: item.offsetHeight }
      dragged.current = true
      setDrag(live)
    }
    const end = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      setDrag(null)
      if (!live) return
      if (live.over !== live.from) commit(moved(order, live.from, live.over))
      setSettle({ mode: m, offset: live.dy - (live.over - live.from) * live.slot })
      // The click that ends a drag doesn't also open the section.
      setTimeout(() => (dragged.current = false), 0)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
  }

  const nudge = (e: React.KeyboardEvent, index: number): void => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
    e.preventDefault()
    const to = index + (e.key === 'ArrowUp' ? -1 : 1)
    if (to < 0 || to >= order.length) return
    const m = order[index]
    commit(moved(order, index, to))
    requestAnimationFrame(() => list.current?.querySelector<HTMLButtonElement>(`[data-mode="${m}"]`)?.focus())
  }

  /** Where an item sits while something is dragged: the held one under the pointer, the rest out of its way. */
  const offsetOf = (m: Mode, i: number): number => {
    if (settle?.mode === m) return settle.offset
    if (!drag) return 0
    if (m === drag.mode) return drag.dy
    if (drag.from < drag.over && i > drag.from && i <= drag.over) return -drag.slot
    if (drag.from > drag.over && i >= drag.over && i < drag.from) return drag.slot
    return 0
  }

  return (
    <nav className="rail" aria-label={t('Sections')}>
      <div className="rail-head drag">
        <button className="rail-home no-drag" title={t('Start page')} aria-label={t('Start page')} onClick={() => useStore.getState().showStart()}>
          <AppIcon small className="rail-mark" />
        </button>
      </div>
      <div className={`rail-items ${drag ? 'rail-dragging' : ''}`} role="tablist" aria-orientation="vertical" ref={list}>
        <span className="rail-glide" ref={glide} aria-hidden="true" />
        {drag && <span className="rail-drop" aria-hidden="true" style={{ top: drag.top + drag.over * drag.slot, height: drag.height }} />}
        {order.map((m, i) => {
          const s = SECTIONS.find((x) => x.mode === m)!
          const current = tabOf(mode) === s.mode && !settingsOpen
          const held = drag?.mode === m
          const offset = offsetOf(m, i)
          return (
            <button
              key={s.mode}
              role="tab"
              data-mode={s.mode}
              className={`rail-item ${held ? 'rail-held' : ''} ${settle?.mode === m ? 'rail-settling' : ''}`}
              style={offset ? { transform: `translateY(${offset}px)${held ? ' scale(1.06)' : ''}` } : undefined}
              aria-selected={current}
              title={`${s.mode !== 'chat' ? tip(s.label, s.command) : keysFor('go-chat') ? t('Chat and Code ({chat}, {code})', { chat: keyText(keysFor('go-chat')), code: keyText(keysFor('go-code')) }) : t('Chat and Code')} · ${t('drag to reorder')}`}
              onPointerDown={(e) => start(e, m, i)}
              onKeyDown={(e) => nudge(e, i)}
              onClick={() => {
                if (dragged.current) return
                if (current) useStore.getState().toggleSidebar()
                else if (s.mode === 'chat') openChatTab()
                else openMode(s.mode)
              }}
            >
              <span className="rail-icon">{s.icon}</span>
              <span className="rail-label">{s.label}</span>
            </button>
          )
        })}
      </div>
      <span className="tw-spacer" />
      <div className="rail-items rail-foot">
        <button className="rail-item" data-rail="search" title={tip(t('Search everything'), 'search')} onClick={() => useStore.getState().setOverlay('search')}>
          <span className="rail-icon">
            <SearchIcon size={19} />
          </span>
          <span className="rail-label">{t('Search||rail')}</span>
        </button>
        <button
          className="rail-item"
          data-rail="settings"
          aria-selected={settingsOpen}
          title={latestUpdate ? t('Settings · Tasogare {version} is available', { version: latestUpdate }) : tip(t('Settings'), 'settings')}
          onClick={() => useStore.getState().setSettingsOpen(!settingsOpen)}
        >
          <span className="rail-icon">
            <SettingsIcon size={19} />
            {latestUpdate && <span className="rail-badge" aria-label={t('Update available')} />}
          </span>
          <span className="rail-label">{t('Settings||rail')}</span>
        </button>
      </div>
    </nav>
  )
}
