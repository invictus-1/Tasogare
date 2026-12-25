// Errors in the window, noted in the problem log (src/main/problems.ts). Only where one happened is
// handed over, as a line and a column of Tasogare's own code: never the error's text, which can hold
// a story's words, a file's name or a prompt.

import { t } from '@/words'

/** Plenty to see what's wrong; an error on every frame mustn't keep the app busy. */
const PARTS = 40
/** That the whole window broke is counted apart from those, or many small ones would hide it. */
const WHOLES = 10
/** Every day counts anew, or a window left open for weeks would stop telling. */
let sent = { day: '', parts: 0, wholes: 0 }

function send(everything: boolean, [line, column]: [number, number]): void {
  const day = new Date().toDateString()
  if (sent.day !== day) sent = { day, parts: 0, wholes: 0 }
  if (everything ? sent.wholes++ >= WHOLES : sent.parts++ >= PARTS) return
  const n = (x: number): number => (Number.isInteger(x) && x >= 0 && x < 1e9 ? x : 0)
  void window.twilight.pageProblem(everything, n(line), n(column)).catch(() => undefined)
}

/**
 * The line and column where an error started, from its stack. The text in front is cut off first,
 * and only places in the window's own files count. Each of those begins at a thousand lines of its
 * own (electron.vite.places.ts), so the line says which one it was.
 */
export function placeOf(error: unknown): [number, number] {
  if (!(error instanceof Error) || typeof error.stack !== 'string' || !error.message) return [0, 0]
  const at = error.stack.indexOf(error.message)
  // Not there, or not all of it: it can't be told where the text ends and the places begin.
  if (at < 0 || error.stack[at + error.message.length] !== '\n') return [0, 0]
  const home = new URL('.', location.href).href
  for (const call of error.stack.slice(at + error.message.length).split('\n').slice(1)) {
    const begins = call.indexOf(home)
    const m = /^\s+at /.test(call) && begins > 0 ? /^assets\/[\w.-]+\.js:([0-9]{1,9}):([0-9]{1,9})\)?$/.exec(call.slice(begins + home.length)) : null
    if (m) return [Number(m[1]), Number(m[2])]
  }
  return [0, 0]
}

/** An answer from the main process, which notes its own problems (a limit reached, a file in use), or something that was stopped. */
const answered = (error: Error): boolean => error.message.startsWith(t('Error invoking remote method')) || error.name === 'AbortError'

/** The whole window broke and the "Something went wrong" page is showing. */
export const noteBroken = (error: unknown): void => send(true, placeOf(error))

export function watchPage(): void {
  window.addEventListener('error', (e) => {
    // Not errors: the browser only says it will finish measuring a frame later. And files that don't
    // load come without an error.
    if (e.error) send(false, placeOf(e.error))
  })
  window.addEventListener('unhandledrejection', (e) => {
    if (e.reason instanceof Error && !answered(e.reason)) send(false, placeOf(e.reason))
  })
}
