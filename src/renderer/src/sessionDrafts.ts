import { CHAT_DRAFT } from '@shared/attachments'
import type { CodeFile } from '@shared/code'
import { together } from './typed'

// What you've written in a chat, the Code tab and Story mode and not sent yet: the message box of each
// one with its files, and a message you're changing. It is there again when you come back to it, and after Tasogare was closed or stopped without warning, so it is written down shortly
// after each change rather than only on the way out. Files are kept by the main process
// (keepDraft in attached.ts); here are only their names.

const KEY = 'twilight.sessionDrafts'
/** The chats' are kept apart: a copy of Tasogare from before them clears what isn't a session's out of the other. */
const CHATS = 'twilight.chatDrafts'
/** The one box all chats shared before each had its own. */
const SHARED = 'twilight.draft'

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

const read = (key: string): Kept => {
  const none = { arcs: {}, text: {}, edits: {}, files: {} }
  try {
    return { ...none, ...(JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Kept>) }
  } catch {
    return none
  }
}
const kept = read(KEY)
const chats = read(CHATS)
const of = (id: string): Kept => (id.startsWith(CHAT_DRAFT) ? chats : kept)

/** The page that shows a draft: a refused message can come back after you left it and returned. */
const listeners = new Set<() => void>()
export const onDrafts = (cb: () => void): (() => void) => (listeners.add(cb), () => void listeners.delete(cb))

let timer: ReturnType<typeof setTimeout> | null = null
function write(): boolean {
  if (timer) clearTimeout(timer)
  timer = null
  let all = true
  for (const [key, what] of [[KEY, kept], [CHATS, chats]] as const)
    try {
      if (Object.values(what).some((x) => Object.keys(x).length)) localStorage.setItem(key, JSON.stringify(what))
      else localStorage.removeItem(key)
    } catch {
      all = false
    }
  return all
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

export const draftOf = (session: string): string => of(session).text[session] ?? ''
export const setDraft = (session: string, text: string): void => put(of(session).text, session, text || null)

export const editOf = (message: string): string | null => kept.edits[message] ?? null
export const setEdit = (message: string, text: string | null): void => put(kept.edits, message, text)

/** An answer begun on a question's card, or why you say no. A session asks one thing at a time. */
export const answerOf = (session: string, asked: string): string => kept.edits[`${session}:ask:${asked}`] ?? ''
export function setAnswer(session: string, asked: string, text: string): void {
  const key = `${session}:ask:${asked}`
  for (const old of Object.keys(kept.edits)) if (old !== key && old.startsWith(`${session}:ask:`)) delete kept.edits[old]
  put(kept.edits, key, text || null)
}

export const draftFiles = (session: string): CodeFile[] => of(session).files[session] ?? []
export function setDraftFiles(session: string, files: CodeFile[]): boolean {
  const { files: all } = of(session)
  const before = all[session]
  put(all, session, files.length ? files : null)
  if (write()) return true
  put(all, session, before ?? null)
  return false
}

/** A deleted session takes what was never sent in it along. */
export function keepOnly(sessions: ReadonlySet<string>): void {
  for (const where of Object.values(kept) as Record<string, unknown>[]) for (const key of Object.keys(where)) if (!sessions.has(key.split(':')[0])) put(where, key, null)
}

// ——— Chats ———

/** Where a message waits that you began with no chat open: it goes along into the next new one. */
export const NEW_CHAT = `${CHAT_DRAFT}new`
export const chatBox = (chat: string | undefined): string => (chat ? CHAT_DRAFT + chat : NEW_CHAT)

/** The chat the last such message went to, while no other box without a chat has been on screen. */
let became: string | null = null
export const noChatYet = (): void => void (became = null)
/** The box something belongs in that was begun in `box`: its chat may have been made meanwhile. */
export const nowIn = (box: string): string => (box === NEW_CHAT && became ? became : box)

/** Its files follow by themselves (attachedFiles.ts). */
const begun = new Set<(box: string) => void>()
export const onChatBegun = (cb: (box: string) => void): void => void begun.add(cb)

/**
 * A new chat was made: what was written before there was one goes into it. So do words typed at the
 * end of the chat you were in (`before`, as it was when you asked) while the new one was being made.
 */
export function chatBegun(chat: string, before?: { box: string; text: string }): void {
  const box = chatBox(chat)
  const since = before && before.box !== NEW_CHAT && before.box !== box ? draftOf(before.box) : ''
  if (before && since.length > before.text.length && since.startsWith(before.text)) {
    setDraft(before.box, before.text)
    setDraft(box, together(since.slice(before.text.length), draftOf(box)))
  }
  const text = draftOf(NEW_CHAT)
  became = box
  if (text) {
    setDraft(NEW_CHAT, '')
    setDraft(box, together(text, draftOf(box)))
  }
  begun.forEach((cb) => cb(box))
}

/** A chat deleted for good takes what was never sent in it along. */
export function chatGone(chat: string): void {
  put(chats.text, chatBox(chat), null)
  put(chats.files, chatBox(chat), null)
}

/** What an earlier Tasogare kept for all chats at once goes to the first one you open. */
export function takeShared(box: string): void {
  try {
    const text = localStorage.getItem(SHARED)
    if (text === null) return
    if (text) setDraft(box, together(text, draftOf(box)))
    if (write()) localStorage.removeItem(SHARED)
  } catch {
    // Storage unavailable: there is nothing to take over.
  }
}
