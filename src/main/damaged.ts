import { closeSync, existsSync, openSync, readSync, renameSync } from 'node:fs'

// "Can't be read" is never "isn't there": a damaged file is moved beside its place under a name that
// says so, and never written over.

/** SQLite says the file's contents are broken, rather than out of reach or in use. */
export const isDamaged = (err: unknown): boolean => /^SQLITE_(CORRUPT|NOTADB)/.test(String((err as { code?: unknown } | null)?.code ?? ''))

/**
 * Whether a file that should be a database plainly isn't one. Asked before SQLite opens it: opening one
 * and closing it again throws away the journal beside it, which may hold the last of what was written.
 */
export function notDatabase(file: string): boolean {
  if (!existsSync(file)) return false
  const start = Buffer.alloc(16)
  const f = openSync(file, 'r')
  try {
    const got = readSync(f, start, 0, 16, 0)
    // An empty file is a new database that has nothing in it yet.
    return got > 0 && start.toString('latin1') !== 'SQLite format 3\0'
  } finally {
    closeSync(f)
  }
}

/** Moves a damaged file, and what SQLite keeps beside it, out of the way. Nothing may have it open. */
export function setAside(file: string): { name: string; back: () => void } {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  let name = `${file}.damaged-${stamp}`
  for (let n = 2; existsSync(name); n++) name = `${file}.damaged-${stamp}-${n}`
  const moved: [string, string][] = []
  const back = (): void => {
    for (const [from, to] of moved.splice(0)) renameSync(to, from)
  }
  try {
    for (const end of ['', '-wal', '-shm']) {
      if (!existsSync(file + end)) continue
      renameSync(file + end, name + end)
      moved.push([file + end, name + end])
    }
  } catch (err) {
    back()
    throw err
  }
  return { name, back }
}
