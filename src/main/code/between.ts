import type { CodeEntry, CodeFile } from '@shared/code'
import { isComplete, isContinue } from '@shared/story'

// What you write while a reply is being worked on. It waits with the session until the next step of
// the work is done, and goes to the model with what that step gave. What can't go along, or comes
// after the last step, is sent as your next message. Until the model has been asked anything since,
// a message counts as not seen yet: nothing may be saved over it, and a reply that stops there gives it back.
// What is left after a stop or a fault is held: it goes nowhere until you send it or take it back.

export interface Waiting {
  id: string
  text: string
  files?: CodeFile[]
  at: number
  /** Left from a reply that was stopped or failed: only you send it. */
  held?: boolean
}

/** A session, as far as this goes. */
interface Busy {
  entries: CodeEntry[]
  between?: Waiting[]
  /** Given to the model in the step that is running, and not read yet. Kept, as Tasogare can be closed there. */
  handed?: Waiting[]
}

/** A longer one is a message of its own. */
const MOST = 20_000

/** Whether it can go along with a step: files can't, and "Continue" asks for the next section. */
export const goesAlong = (w: Waiting): boolean => !w.files?.length && w.text.length <= MOST && !isContinue(w.text) && !isComplete(w.text)

/** Those to be sent without you: all but the held ones. "Continue" is about the next section, so it holds nothing up. */
const going = (s: Busy): Waiting[] => (s.between ?? []).filter((w) => !w.held)
const now = (s: Busy): Waiting[] => going(s).filter((w) => w.files?.length || !isContinue(w.text))

/** Those that can go with the next step, in the order you wrote them: none overtakes one with a file. */
export const ready = (s: Busy): Waiting[] => {
  const all = now(s)
  const stop = all.findIndex((w) => !goesAlong(w))
  return stop < 0 ? all : all.slice(0, stop)
}

/**
 * Whether there are words of yours the model hasn't seen: ones it gets with a step, or has got in
 * the very one that is running, or ones that only reach it once the reply is over.
 */
export const unseen = (s: Busy): 'step' | 'reply' | null => (ready(s).length || s.handed?.length ? 'step' : now(s).length ? 'reply' : null)

const leave = (s: Busy, gone: Waiting[]): void => {
  s.between = s.between?.filter((w) => !gone.includes(w))
  if (!s.between?.length) delete s.between
}

/** Takes what waits, to be given to the model now, and puts it in the conversation there. */
export function handOver(s: Busy): string[] {
  const given = ready(s)
  if (!given.length) return []
  leave(s, given)
  s.handed = [...(s.handed ?? []), ...given]
  for (const { id, text, at } of given) s.entries.push({ kind: 'said', id, text, at })
  return given.map((w) => w.text)
}

/** The model is asked again, so it has what it was given. */
export const caughtUp = (s: Busy): void => void delete s.handed

/** The work stopped, or Tasogare was closed. What was given and never read is yours again, and nothing goes out by itself. Whether any was given. */
export function giveBack(s: Busy): boolean {
  const lost = s.handed ?? []
  delete s.handed
  const ids = new Set(lost.map((w) => w.id))
  if (lost.length) s.entries.splice(0, s.entries.length, ...s.entries.filter((e) => e.kind !== 'said' || !ids.has(e.id)))
  const all = [...lost, ...(s.between ?? [])]
  if (all.length) s.between = all.map((w) => ({ ...w, held: true }))
  return !!lost.length
}

/** What the conversation is told then: the engine may have noted the step those words were given in. */
export const GIVEN_BACK = "The last tool answer before this may hold words of theirs in author_message tags. Your reply was ended before you read them, and they were given back: they may have changed or dropped them since. Go only by what they write in their messages from here on."

/** What is sent next: all that can go together as one message, or one that stands alone. */
export function takeNext(s: Busy): { text: string; files: CodeFile[] } | null {
  const all = going(s)
  if (!all.length) return null
  const stop = all.findIndex((w) => !goesAlong(w))
  const were = all.slice(0, stop < 0 ? all.length : Math.max(1, stop))
  leave(s, were)
  return { text: were.map((w) => w.text).join('\n\n'), files: were.flatMap((w) => w.files ?? []) }
}

const TAG = 'author_message'
// Only Tasogare gives the model these tags, so nothing in a document can pass for words of yours.
export const without = (text: string): string => text.replace(/<(\/?)\s*author_message/gi, '&lt;$1author_message')

/** What a step gave, with your words before it: a long result can be cut at its end. */
export const withWords = (words: string[], result: string): string => [...words.map((w) => `<${TAG}>\n${without(w)}\n</${TAG}>`), without(result)].join('\n\n')
