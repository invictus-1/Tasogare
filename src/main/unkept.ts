import { because, note, Problem } from './problems'
import { key } from '@shared/words'

// Words the database wouldn't take (a full disk, a file another program holds) are kept here and
// tried again until they are stored, so a moment's trouble costs nothing. Closing asks here what is
// still waiting (closing.ts), and has what is being written this moment stored first.

const waiting = new Map<string, () => void>()
let timer: ReturnType<typeof setTimeout> | null = null
const AGAIN = 5000

/** Shown on a reply whose words are on screen but not stored yet. */
export const NOT_SAVED = key("This reply couldn't be saved: the disk may be full. Tasogare keeps trying while it is open.")

/** Stores something now, or keeps it to try again. `name` is one per thing: the newest try stands for all. */
export function keep(name: string, save: () => void): boolean {
  try {
    save()
    waiting.delete(name)
    return true
  } catch (err) {
    if (!waiting.has(name)) note(__HERE__, Problem.DataSave, because(err))
    waiting.set(name, save)
    timer ??= setTimeout(again, AGAIN)
    timer.unref?.()
    return false
  }
}

function again(): void {
  timer = null
  if (saveWaiting()) (timer = setTimeout(again, AGAIN)).unref?.()
}

/** Tries everything that is waiting once more. Returns how many things still are. */
export function saveWaiting(): number {
  for (const [name, save] of [...waiting]) {
    try {
      save()
      if (waiting.get(name) === save) waiting.delete(name)
    } catch {
      // Still not: it stays in line.
    }
  }
  return waiting.size
}

/** What is being written this moment: each stores what has come so far. */
const underway = new Set<() => void>()
/** Has something being written stored when Tasogare closes. Returns how to take it out again. */
export function whileWriting(store: () => void): () => void {
  underway.add(store)
  return () => void underway.delete(store)
}
export function storeUnderway(): void {
  for (const store of [...underway]) store()
}
