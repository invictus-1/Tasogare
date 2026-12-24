import { useState } from 'react'

// What you've typed in the chats, the Judge and a story's agents and not saved or sent yet. Like
// what's written in Code and Story mode (sessionDrafts.ts), it's written down shortly after each
// change, so it is there again after Tasogare was closed or stopped without warning.

/** Words that come back, then what was typed meanwhile: neither takes the other's place. */
export const together = (back: string, typed: string): string => (!typed.trim() ? back : !back.trim() ? typed : `${back.trimEnd()}\n\n${typed}`)

/** Writes `value()` under a name in local storage soon after each `changed()`; null takes it out again. */
export function keepSoon(key: string, value: () => string | null): { changed(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null
  const write = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
    try {
      const now = value()
      if (now === null) localStorage.removeItem(key)
      else localStorage.setItem(key, now)
    } catch {
      // Storage full or unavailable: it still holds while Tasogare is open.
    }
  }
  window.addEventListener('beforeunload', () => timer && write())
  return { changed: () => void (timer ??= setTimeout(write, 400)) }
}

const read = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

/** The most that is kept of one kind: a deleted chat leaves its own behind, and the oldest go first. */
const MOST = 40

export interface KeptMap<T> {
  get(id: string): T | undefined
  set(id: string, value: T): void
  delete(id: string): void
}

/** A Map whose entries are still there after a restart. */
export function keptMap<T>(key: string): KeptMap<T> {
  const was = read(key)
  const map = new Map<string, T>(was && typeof was === 'object' ? (Object.entries(was) as [string, T][]) : [])
  const { changed } = keepSoon(key, () => (map.size ? JSON.stringify(Object.fromEntries(map)) : null))
  return {
    get: (id) => map.get(id),
    set(id, value) {
      map.delete(id)
      map.set(id, value)
      for (const old of map.keys()) {
        if (map.size <= MOST) break
        map.delete(old)
      }
      changed()
    },
    delete(id) {
      if (map.delete(id)) changed()
    }
  }
}

/** What's being changed in a small panel (a rubric, a persona, a prompt, a story's characters), by panel. */
export const panelDrafts = keptMap<unknown>('twilight.typed.panels')

/** A panel's draft, there again when it is opened again: what it holds, changing it, and dropping it. */
export function usePanelDraft<T>(key: string, start: T): [T, (next: T) => void, () => void] {
  const [draft, show] = useState(() => (panelDrafts.get(key) as T | undefined) ?? start)
  return [draft, (next) => (panelDrafts.set(key, next), show(next)), () => panelDrafts.delete(key)]
}

/** One thing being set up, or null. More than local storage should hold is kept without its files. */
export function keptDraft<T extends object>(key: string, small: (value: T) => T): { start: T | null; set(value: T | null): void } {
  const LARGE = 1_000_000
  const was = read(key)
  let now = was && typeof was === 'object' ? (was as T) : null
  const { changed } = keepSoon(key, () => {
    if (!now) return null
    const whole = JSON.stringify(now)
    if (whole.length <= LARGE) return whole
    const less = JSON.stringify(small(now))
    return less.length <= LARGE ? less : null
  })
  return {
    start: now,
    set(value) {
      if (value === now) return
      now = value
      changed()
    }
  }
}
