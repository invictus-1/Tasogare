import { existsSync, readFileSync } from 'node:fs'
import { stripHidden } from '@shared/code'
import { framed } from './storyFolder'
import * as ws from './workspace'
import { t } from '@shared/words'

// What you asked for and isn't in the story yet. The model keeps the list with a tool of its own,
// the page shows it as the Continue card, and it lies in the story's folder, so a new session, a
// summary or another model doesn't lose it, and Undo and versions take it along. A folder can come
// from someone else, so the list is only shown and told of: nothing on it is asked for until you
// say "Continue" with the card in front of you.

export const OPEN = 'state/open.json'
const MOST = 40
const LONGEST = 1_000

/** The items as they are kept: one line each, nothing invisible, none twice. */
export const tidy = (items: unknown[]): string[] => [...new Set(items.map((x) => (typeof x === 'string' ? stripHidden(x).replace(/\s+/g, ' ').trim() : '')).filter(Boolean))]

function read(folder: string): string[] {
  const full = ws.inside(folder, OPEN)
  if (!existsSync(full)) return []
  try {
    const x = JSON.parse(readFileSync(full, 'utf8')) as { open?: unknown }
    if (!Array.isArray(x.open)) throw new Error('not a list')
    return tidy(x.open)
      .slice(0, MOST)
      .map((i) => i.slice(0, LONGEST))
  } catch {
    throw new Error(t("{path}, where your open instructions are kept, can't be read any more. Put back a copy of it, or take it away to begin a new list.", { path: OPEN }))
  }
}

/** What is still to be written; nothing when the list can't be read. */
export function openOf(folder: string): string[] {
  try {
    return read(folder)
  } catch {
    return []
  }
}

/** Why the list can't be read; null when it can. */
export function openProblem(folder: string): string | null {
  try {
    read(folder)
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

/** The list as it would be written, or null when it is that already. Says why when it can't be kept. */
export function openWith(folder: string, items: unknown[]): { open: string[]; content: string } | null {
  const open = tidy(items)
  if (open.length > MOST) throw new Error(`That is too many to keep: at most ${MOST}. Put together what belongs together.`)
  const long = open.find((x) => x.length > LONGEST)
  // Cutting one would lose part of what was asked for.
  if (long) throw new Error(`"${long.slice(0, 80)}…" is too long for one item: at most ${LONGEST.toLocaleString('en-US')} characters. Make several of it.`)
  if (JSON.stringify(read(folder)) === JSON.stringify(open)) return null
  return { open, content: `${JSON.stringify({ about: 'What the author asked for that is not in the story yet. Tasogare shows it as the Continue card.', open }, null, 1)}\n` }
}

/** You change the list on the card: `was` is how it looked to you. */
export async function setOpen(folder: string, items: string[], was: string[]): Promise<void> {
  if (JSON.stringify(read(folder)) !== JSON.stringify(was)) throw new Error(t('The list changed in the meantime, so it is shown as it is now.'))
  const next = openWith(folder, items)
  if (next) await ws.writeWhole(folder, OPEN, next.content)
}

const listed = (open: string[]): string => framed('story_document', 'open instructions', open.map((x, n) => `${n + 1}. ${x}`).join('\n'))

/** For a conversation that begins, or was summarized: what is open, which isn't yet a request to write it. */
export const openNote = (folder: string): string => {
  const open = openOf(folder)
  return open.length
    ? `Still open: what the author asked for earlier and isn't in the story yet, as it was noted then. They see this list on a card, and say "Continue" when they want it written. Until then, do what their message says, and keep the list right with open_instructions.\n\n${listed(open)}`
    : ''
}

/** For one that goes on, when the list isn't what it was last told. */
export const openChanged = (folder: string): string => {
  const open = openOf(folder)
  return open.length
    ? `The list of open instructions is different now: the author changed it, or went back to it. It stands like this, and this is what counts.\n\n${listed(open)}`
    : 'Nothing is on the list of open instructions any more: the author took off what was left, or went back to before it. Write none of it unless they ask again.'
}

/** You said "Continue": the list is what you ask for now. Empty when nothing is on it. */
export const continueNote = (folder: string): string => {
  const open = openOf(folder)
  return open.length
    ? `The author says to go on with what is still open. This is what they ask for, in this order:\n\n${listed(open)}\n\nWrite the next section from where the story stands now: as many of these as one section holds well, beginning with the first. Don't rush them to get through the list, and don't go past it. When the section is saved, give open_instructions what is left.`
    : ''
}
