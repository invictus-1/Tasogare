import { useLayoutEffect, type RefObject } from 'react'

// Where each chat, and each Code or Story session, was left: the message at the top of the view and
// how far into it, so it reopens there, or at its end when it was left there. Kept across restarts.
const SPOTS_KEY = 'twilight.chatSpots'
type Spot = { node: string; offset: number }
const readSpots = (): Record<string, Spot> => {
  try {
    return JSON.parse(localStorage.getItem(SPOTS_KEY) ?? '{}') as Record<string, Spot>
  } catch {
    return {}
  }
}
function saveSpot(key: string, spot: Spot | null): void {
  try {
    const all = readSpots()
    delete all[key]
    if (spot) all[key] = spot
    // The 200 chats seen most recently are plenty.
    const keys = Object.keys(all)
    for (const k of keys.slice(0, Math.max(0, keys.length - 200))) delete all[k]
    localStorage.setItem(SPOTS_KEY, JSON.stringify(all))
  } catch {
    // Storage unavailable: the chat opens at its newest message.
  }
}

/**
 * Opens a page of messages where it was left, or at its end, and remembers the place when leaving
 * it. Its messages are the elements with `data-node`.
 */
export function useSpot(spotKey: string, scroller: RefObject<HTMLDivElement | null>, content: RefObject<HTMLDivElement | null>, atBottom: RefObject<boolean>): void {
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const spot = readSpots()[spotKey]
    const target = spot ? el.querySelector<HTMLElement>(`[data-node="${spot.node}"]`) : null
    let placed = -1
    const place = (): void => {
      if (target) el.scrollTop += target.getBoundingClientRect().top - el.getBoundingClientRect().top + spot!.offset
      else el.scrollTop = el.scrollHeight
      placed = el.scrollTop
    }
    if (target) atBottom.current = false
    place()
    // Messages above lay out at their real height over the next moments (they start as estimates),
    // which moves things; place it again as they settle, unless the chat has been scrolled since
    // (by you or anything else). The listener lives only for that first second.
    // The browser nudges the view itself as heights settle (a few pixels); a move further than that
    // is someone scrolling.
    let yours = false
    const mine = (): void => {
      if (Math.abs(el.scrollTop - placed) > 120) yours = true
    }
    const hand = (): void => void (yours = true)
    el.addEventListener('scroll', mine, { passive: true })
    el.addEventListener('wheel', hand, { passive: true })
    el.addEventListener('pointerdown', hand)
    // The last one comes after the idle pass that lays every message out for good (Thread.tsx).
    const timers = [0, 120, 350, 800, 1300].map((ms) => setTimeout(() => !yours && place(), ms))
    timers.push(
      setTimeout(() => {
        el.removeEventListener('scroll', mine)
        el.removeEventListener('wheel', hand)
        el.removeEventListener('pointerdown', hand)
      }, 1400)
    )
    const leave = (): void => {
      if (atBottom.current) return saveSpot(spotKey, null)
      const top = el.getBoundingClientRect().top
      const msg = [...(content.current?.querySelectorAll<HTMLElement>('[data-node]') ?? [])].find((m) => m.getBoundingClientRect().bottom > top)
      saveSpot(spotKey, msg ? { node: msg.dataset.node!, offset: top - msg.getBoundingClientRect().top } : null)
    }
    window.addEventListener('beforeunload', leave)
    return () => {
      timers.forEach(clearTimeout)
      el.removeEventListener('scroll', mine)
      el.removeEventListener('wheel', hand)
      el.removeEventListener('pointerdown', hand)
      window.removeEventListener('beforeunload', leave)
      leave()
    }
  }, [spotKey])
}
