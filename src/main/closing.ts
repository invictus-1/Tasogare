import { clipboard, dialog } from 'electron'
import * as docs from './docs'
import { saveWaiting, storeUnderway } from './unkept'

// The last thing before Tasogare ends, however it ends (you close it, a restore or a move starts it
// again, an update): everything written is stored, and what can't be is said, with the choice to stay.

/** What to do about words that can't be saved. */
export type UnsavedChoice = 'again' | 'copy' | 'close' | 'stay'

export interface Unsaved {
  /** Documents whose words are in no file at all. */
  documents: { name: string; text: string }[]
  /** Replies and sessions the database wouldn't take. */
  replies: number
}

export interface SettleSavesOptions {
  ask?: (left: Unsaved) => UnsavedChoice
  /** Says where the copies of documents went. */
  tell?: (folder: string) => void
  copy?: (text: string) => void
  /** How long a save under way (a drive that doesn't answer) is waited for. */
  limit?: number
}

function askUnsaved(left: Unsaved): UnsavedChoice {
  const what = [...left.documents.map((d) => d.name), ...(left.replies ? [left.replies === 1 ? '1 reply or session' : `${left.replies} replies or sessions`] : [])]
  const choices: [UnsavedChoice, string][] = [['again', 'Try again'], ...(left.documents.length ? [['copy', 'Copy the words'] as [UnsavedChoice, string]] : []), ['close', 'Close anyway'], ['stay', 'Stay']]
  const picked = dialog.showMessageBoxSync({
    type: 'warning',
    title: 'Tasogare',
    message: "Something couldn't be saved",
    detail: `${what.join('\n')}\n\nThe disk may be full, or its drive isn't there. If you close now, this is lost.`,
    buttons: choices.map(([, label]) => label),
    defaultId: 0,
    cancelId: choices.length - 1,
    noLink: true
  })
  return choices[picked]?.[0] ?? 'stay'
}

const tellRescued = (folder: string): void =>
  void dialog.showMessageBoxSync({ type: 'warning', title: 'Tasogare', message: "A document couldn't be saved", detail: `Its file couldn't be written, so a copy of your words is in:\n${folder}`, buttons: ['OK'], noLink: true })

/** Whether anything is still to be stored before Tasogare can end. */
export const savesLeft = (): boolean => !!docs.savesDone() || docs.hasUnsaved() || saveWaiting() > 0

/** Stores everything there is. False: you chose to stay. */
export async function settleSaves(options: SettleSavesOptions = {}): Promise<boolean> {
  const { ask = askUnsaved, tell = tellRescued, copy = (text) => clipboard.writeText(text), limit = 10_000 } = options
  storeUnderway()
  const writing = docs.savesDone()
  if (writing) await Promise.race([writing, new Promise((r) => setTimeout(r, limit))])
  for (;;) {
    // Documents whose own file can't be written go to Tasogare's folder instead.
    const folder = await docs.rescueUnsaved().catch(() => null)
    if (folder) tell(folder)
    const left: Unsaved = { documents: docs.unsavedWords(), replies: saveWaiting() }
    if (!left.documents.length && !left.replies) return true
    const choice = ask(left)
    if (choice === 'stay') return false
    if (choice === 'close') return true
    if (choice === 'copy') copy(left.documents.map((d) => `${d.name}\n\n${d.text}`).join('\n\n'))
  }
}

/** Windows is shutting down and waits a few seconds at most: everything is stored here and now, without asking. */
export function saveAtOnce(): void {
  storeUnderway()
  saveWaiting()
  docs.rescueAtOnce()
}
