import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { CodeEntry, StoryTrial } from '@shared/code'
import { ARC_STATE } from '@shared/story'
import { kvGet, kvSet } from '../db'
import type { Stored } from './agent'
import { filesBack, keepFiles } from './attached'
import { copyAgents } from './storyAgents'
import { agreeGone, besideOf, copyArc, copyStory } from './storyArcs'
import { OPEN } from './storyOpen'
import { nextSnapshot, promptKey } from './story'
import { addTake, stateBefore, type Take } from './takes'
import * as ws from './workspace'
import { t } from '@shared/words'

// Trying one of a story's messages with another model. The story as it stood just before the
// message is copied into a folder of its own, a session there goes on from the same place in the
// conversation, and the other model gets the same message. Nothing it writes reaches the story:
// its documents, its session and its versions stay as they are, unless you add what came of it
// as one more version of the message, which the arrows beside it then show like any other.

type Yours = Extract<CodeEntry, { kind: 'user' }>

/** What a test keeps of the story it was taken from. */
export interface Trial extends StoryTrial {
  /** Which of the story's prompts the message went with. */
  prompt: number
}

/** The most of your further messages that are kept to compare with. */
const MOST_AFTER = 5

/** Your message at `index`, when it can be tried again. */
export function tryable(s: Stored, index: number): Yours & { checkpoint: NonNullable<Yours['checkpoint']> } {
  const e = s.entries[index]
  if (!s.story || e?.kind !== 'user' || !e.checkpoint) throw new Error(t("This message can't be tried with another model."))
  return e as Yours & { checkpoint: NonNullable<Yours['checkpoint']> }
}

/** Copies the story as it stood just before your message at `index`, and says where to. */
export async function copyBefore(s: Stored, index: number, name: string): Promise<string> {
  const { checkpoint: cp, at = Date.now() } = tryable(s, index)
  // How each file was before the first change to it since. Asked first, as an old copy may be gone.
  const first = new Map<string, ws.SnapshotFile>()
  for (const snap of s.snapshots.slice(cp.snapshots)) {
    if (snap.undone) continue
    for (const f of await ws.snapshotFiles(s.id, snap.n)) if (!f.root && !first.has(f.path.toLowerCase())) first.set(f.path.toLowerCase(), f)
  }
  const to = besideOf(s.folder, `Test, ${name}`)
  await copyStory(s.folder, to, 'aside')
  try {
    // What an arc's copy leaves behind and this one needs: the arc itself, and what is still to be written.
    for (const rel of [OPEN, ARC_STATE]) {
      const from = ws.inside(s.folder, rel)
      if (!existsSync(from)) continue
      await fs.mkdir(dirname(join(to, rel)), { recursive: true })
      await fs.copyFile(from, join(to, rel))
    }
    copyArc(s.folder, to)
    copyAgents(s.folder, to, at)
    for (const f of first.values()) {
      const full = ws.inside(to, f.path)
      if (f.backup) {
        await fs.mkdir(dirname(full), { recursive: true })
        await fs.copyFile(f.backup, full)
      } else await fs.rm(full, { force: true })
    }
    // What came with a later yes wasn't a rule yet.
    agreeGone(to, [...first.values()].filter((f) => !f.backup).map((f) => f.path))
  } catch (err) {
    // Only the copy just made here.
    await fs.rm(to, { recursive: true, force: true }).catch(() => undefined)
    throw err
  }
  return to
}

/** Puts a new session in the copy where the story's own stood before your message. */
export function beginAt(own: Stored, s: Stored, index: number, name: string): void {
  const yours = tryable(s, index)
  const { checkpoint: cp } = yours
  const prompt = cp.story?.prompt ?? s.story!.prompt ?? 0
  const system = kvGet<string>(promptKey(s.id, prompt))
  if (system) kvSet(promptKey(own.id), system)
  const era = s.story!.eras?.[prompt]
  const { rules, loaded, left } = era ?? s.story!
  Object.assign(own.story!, { rules, loaded, left, ...stateBefore(cp, s.story!), askSaves: s.story!.askSaves, choices: s.story!.choices })
  // What came before can be read here, and gone back to only in the story itself, whose copies of the files those are.
  own.entries = s.entries.slice(0, index).map((e) => {
    if (e.kind === 'user') {
      const { checkpoint: _where, ...rest } = e
      return rest
    }
    if (e.kind !== 'tool') return e
    const { snapshot: _copy, ...rest } = e
    return rest
  })
  own.notes = [...(cp.notes ?? [])]
  let after = 0
  const was = s.entries.slice(index)
  const end = was.findIndex((e) => e.kind === 'user' && after++ > MOST_AFTER)
  own.trial = { of: s.id, title: s.title, at: index, sentAt: yours.at ?? 0, name, prompt, was: (end < 0 ? was : was.slice(0, end)).map((e) => ({ ...e })) }
}

const hash = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

/**
 * Adds what came of a test to the story, as one more version of the message it began with. The
 * page and the story's files stay as they are until you go to it with the arrows.
 */
export async function keepAsVersion(own: Stored, s: Stored): Promise<number> {
  const one = own.trial!
  const yours = s.entries[one.at]
  if (yours?.kind !== 'user' || !yours.checkpoint || (yours.at ?? 0) !== one.sentAt)
    throw new Error(t("The message this test began with isn't on the story's page now. Go to the version it is in first, with the arrows."))
  const cp = yours.checkpoint
  const id = randomUUID()
  const dir = join(app.getPath('userData'), 'code-snapshots', s.id, `take-${id}`)
  await fs.mkdir(dir, { recursive: true })
  const made: string[] = [dir]
  try {
    // Its steps get numbers of the story's own, with Tasogare's copies from before each.
    const numbers = new Map<number, number>()
    const files = new Map<string, Take['files'][number]>()
    for (const snap of own.snapshots) {
      const n = nextSnapshot(s)
      numbers.set(snap.n, n)
      const copies = await ws.snapshotFiles(own.id, snap.n)
      const to = join(app.getPath('userData'), 'code-snapshots', s.id, String(n))
      await fs.cp(join(app.getPath('userData'), 'code-snapshots', own.id, String(snap.n)), to, { recursive: true })
      made.push(to)
      if (snap.undone) continue
      for (const f of copies) {
        const key = f.path.toLowerCase()
        if (files.has(key)) continue
        const full = ws.inside(own.folder, f.path)
        const copy = existsSync(full) ? `${files.size}-${basename(full)}` : null
        if (copy) await fs.copyFile(full, join(dir, copy))
        files.set(key, { path: f.path, copy, was: f.backup ? hash(await fs.readFile(f.backup)) : null })
      }
    }
    // Rules taken up in the middle of the test are a prompt of their own.
    const st = own.story!
    const prompts = new Map<number, number>([[0, one.prompt]])
    const promptOf = (n = 0): number => {
      if (!prompts.has(n)) {
        s.story!.eras ??= [{ rules: s.story!.rules, loaded: s.story!.loaded, left: s.story!.left }]
        const to = s.story!.eras.push(st.eras![n]) - 1
        kvSet(promptKey(s.id, to), kvGet<string>(promptKey(own.id, n)) ?? '')
        prompts.set(n, to)
      }
      return prompts.get(n)!
    }
    const entries = own.entries.slice(one.at).map((e): CodeEntry => {
      if (e.kind === 'tool' && e.snapshot !== undefined) return { ...e, snapshot: numbers.get(e.snapshot) }
      if (e.kind !== 'user') return e
      const files = e.files?.length ? keepFiles(s.id, filesBack(own.id, e.files)) : undefined
      const c = e.checkpoint
      return { ...e, ...(files ? { files } : {}), ...(c ? { checkpoint: { ...c, snapshots: cp.snapshots + c.snapshots, ...(c.story ? { story: { ...c.story, prompt: promptOf(c.story.prompt) } } : {}) } } : {}) }
    })
    const { engine, context, toldChoices, toldLevels, toldOpen, told, stale } = st
    // It goes on in a copy of the conversation, as the test may go on in it too.
    const kept: Take['engine'] = { engine, fork: !!engine, context, cached: null, prompt: promptOf(st.prompt), toldChoices, toldLevels, toldOpen, told, stale }
    const n = addTake(s, one.at, id, { entries, snapshots: own.snapshots.map((x) => ({ ...x, n: numbers.get(x.n)! })), notes: own.notes, error: own.error, forks: [], engine: kept, files: [...files.values()] })
    // OpenCode's copy of the conversation belongs to both now, so deleting the test must leave it.
    s.story!.copies = [...new Set([...(s.story!.copies ?? []), ...(st.copies ?? [])])]
    st.copies = []
    return n
  } catch (err) {
    // Only what was just made here.
    for (const x of made) await fs.rm(x, { recursive: true, force: true }).catch(() => undefined)
    throw err
  }
}
