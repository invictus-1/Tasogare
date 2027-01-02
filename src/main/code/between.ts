import type { CodeEntry, CodeFile } from '@shared/code'
import { isComplete, isContinue } from '@shared/story'

// What you write while a reply is being worked on. It waits with the session until the next step of
// the work is done, and goes to the model with what that step gave. What can't go along, or comes
// after the last step, is sent as your next message. Until the model has been asked anything since,
// a message counts as not seen yet: nothing may be saved over it, and a reply that stops there gives it back.
// What is left after a stop or a fault is held: it goes nowhere until you send it or take it back.
// One you want read at once doesn't wait for the step: while the model thinks or writes, that step is
// cut off there and yours is the next message (agent.ts). A tool that runs is never cut off: it ends
// first, and yours goes with what it gave.

export interface Waiting {
  id: string
  text: string
  files?: CodeFile[]
  at: number
  /** Left from a reply that was stopped or failed: only you send it. */
  held?: boolean
  /** You want it read at once. */
  now?: boolean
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

/** Those that can go with the next step, in the order you wrote them: none overtakes one with a file, unless you want it read at once. */
export const ready = (s: Busy): Waiting[] => {
  const all = now(s)
  const stop = all.findIndex((w) => !goesAlong(w))
  return stop < 0 ? all : all.filter((w, i) => i < stop || (!!w.now && goesAlong(w)))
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
export function handOver(s: Busy): { text: string; now?: boolean }[] {
  const given = ready(s)
  if (!given.length) return []
  leave(s, given)
  s.handed = [...(s.handed ?? []), ...given]
  for (const { id, text, at } of given) s.entries.push({ kind: 'said', id, text, at })
  return given.map(({ text, now }) => ({ text, now }))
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
  if (all.length) s.between = all.map(({ now: _, ...w }) => ({ ...w, held: true }))
  return !!lost.length
}

/** What the conversation is told then: the engine may have noted the step those words were given in. */
export const GIVEN_BACK = "The last tool answer before this may hold words of theirs in author_message tags. Your reply was ended before you read them, and they were given back: they may have changed or dropped them since. Go only by what they write in their messages from here on."

/** Whether one waits that you want read at once. */
export const pressing = (s: Busy): boolean => going(s).some((w) => w.now)

/** That one, as your next message, with what you wrote before it that can go along. */
export function takePressing(s: Busy): { text: string; files: CodeFile[] } | null {
  const all = going(s)
  const last = all.reduce((n, w, i) => (w.now ? i : n), -1)
  const were = all.filter((w, i) => w.now || (i < last && goesAlong(w)))
  // "Continue." means what it does only alone, so beside others it waits for the end of the reply.
  const alone = were.length > 1 ? were.filter((w) => !w.files?.length && isContinue(w.text)) : []
  for (const w of alone) delete w.now
  const go = were.filter((w) => !alone.includes(w))
  if (!go.length) return null
  leave(s, go)
  return { text: go.map((w) => w.text).filter(Boolean).join('\n\n'), files: go.flatMap((w) => w.files ?? []) }
}

/** What the model is told with it: where it was cut off, and what there is of the section it was writing. */
export const cutNote = (section?: string): string =>
  `This message came while you were working and can't wait, so your last step was cut off there. What was in that step may be missing here, and a call you were making was not run. What your tools did before it stands. Answer them first, in a line or two. Then go on in this same reply with what you were doing, unless what they write changes or ends it. Don't ask whether to go on.${section ? `\n\nYou were in the middle of writing a section, and this much of it is kept:\n\n${section}\n\nIf it still fits, go on from there: call write_draft with "more" set to true, and send only what comes after its last words. Begin with an empty line if that is a new paragraph. It isn't in scenes/current.md yet: if they want it kept as it stands, make that call with an empty "text" before you save it. If they want it otherwise, write the section anew, without "more".` : ''}`

/** Why a reply ended that a message of yours cut off, to be answered in the next. */
export const CUT = 'cut'

/** What a call is told that didn't come to run. */
export const NOT_RUN = 'Not run: the author stopped you, or wrote to you, before it began. Make it again if it still fits.'

/** What was written of a section, up to its last whole sentence. */
export function wholeSentences(text: string): string {
  const ends = [...text.matchAll(/[.!?…]["'”’»)\]*_]*(?=\s|$)|[。！？]["”’»」』）]*|\n\n/g)].at(-1)
  return ends ? text.slice(0, ends.index + ends[0].length).trimEnd() : ''
}

/** The rest of a section after that. */
export const goOnFrom = (kept: string, rest: string): string => !rest.trim() ? kept : `${kept}${/^\s*\n/.test(rest) ? '\n\n' : /[。！？」』）]$/.test(kept) ? '' : ' '}${rest.trim()}`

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
export const withWords = (words: { text: string; now?: boolean }[], result: string): string => [...words.map((w) => `<${TAG}${w.now ? ' answer="now"' : ''}>\n${without(w.text)}\n</${TAG}>`), without(result)].join('\n\n')
