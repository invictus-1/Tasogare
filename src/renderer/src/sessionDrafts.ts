import type { CodeFile } from '@shared/code'

// What you've written in the Code tab and Story mode and not sent yet: the message box of each
// session with its files, and a message you're changing. It is there again when you come back to the
// session, and after Tasogare was closed or stopped without warning, so it is written down shortly
// after each change rather than only on the way out. Files are kept by the main process
// (keepDraft in attached.ts); here are only their names.

const KEY = 'twilight.sessionDrafts'

export interface ArcDraft {
  name: string
  about: string
  template: string
  result: string
  pasted: string
  premade: boolean
}

interface Kept {
  arcs: Record<string, ArcDraft>
  text: Record<string, string>
  /** By `<session>:<which entry>`. */
  edits: Record<string, string>
  files: Record<string, CodeFile[]>
}

const kept: Kept = (() => {
  const none = { arcs: {}, text: {}, edits: {}, files: {} }
  try {
    return { ...none, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Kept>) }
  } catch {
    return none
  }
})()

/** The page that shows a draft: a refused message can come back after you left it and returned. */
const listeners = new Set<() => void>()
export const onDrafts = (cb: () => void): (() => void) => (listeners.add(cb), () => void listeners.delete(cb))

let timer: ReturnType<typeof setTimeout> | null = null
function write(): boolean {
  if (timer) clearTimeout(timer)
  timer = null
  try {
    if (Object.values(kept).some((x) => Object.keys(x).length)) localStorage.setItem(KEY, JSON.stringify(kept))
    else localStorage.removeItem(KEY)
    return true
  } catch {
    return false
  }
}
window.addEventListener('beforeunload', write)

function put<T>(where: Record<string, T>, key: string, value: T | null): void {
  if (value === null) delete where[key]
  else where[key] = value
  timer ??= setTimeout(write, 400)
  listeners.forEach((l) => l())
}

export const arcDraftOf = (session: string): ArcDraft | undefined => kept.arcs[session]
export const setArcDraft = (session: string, draft: ArcDraft): void => put(kept.arcs, session, draft)

export const draftOf = (session: string): string => kept.text[session] ?? ''
export const setDraft = (session: string, text: string): void => put(kept.text, session, text || null)

export const editOf = (message: string): string | null => kept.edits[message] ?? null
export const setEdit = (message: string, text: string | null): void => put(kept.edits, message, text)

/** An answer begun on a question's card, or why you say no. A session asks one thing at a time. */
export const answerOf = (session: string, asked: string): string => kept.edits[`${session}:ask:${asked}`] ?? ''
export function setAnswer(session: string, asked: string, text: string): void {
  const key = `${session}:ask:${asked}`
  for (const old of Object.keys(kept.edits)) if (old !== key && old.startsWith(`${session}:ask:`)) delete kept.edits[old]
  put(kept.edits, key, text || null)
}

export const draftFiles = (session: string): CodeFile[] => kept.files[session] ?? []
export function setDraftFiles(session: string, files: CodeFile[]): boolean {
  const before = kept.files[session]
  put(kept.files, session, files.length ? files : null)
  if (write()) return true
  put(kept.files, session, before ?? null)
  return false
}

/** A deleted session takes what was never sent in it along. */
export function keepOnly(sessions: ReadonlySet<string>): void {
  for (const where of Object.values(kept) as Record<string, unknown>[]) for (const key of Object.keys(where)) if (!sessions.has(key.split(':')[0])) put(where, key, null)
}
