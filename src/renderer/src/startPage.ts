// What Tasogare opens with (Settings → General): its start page, the last chat, or the Code side
// where you left it. Kept per install like the theme.
export type StartWith = 'page' | 'chat' | 'code'
const KEY = 'twilight.startWith'

export function readStartWith(): StartWith {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === 'page' || saved === 'chat' || saved === 'code') return saved
  } catch {
    // Storage unavailable: the start page.
  }
  // The test runs (a "#" in the page's address, see main/index.ts) begin in the last chat.
  return location.hash ? 'chat' : 'page'
}

export function writeStartWith(value: StartWith): void {
  try {
    localStorage.setItem(KEY, value)
  } catch {
    // Storage unavailable: the next start asks again.
  }
}
