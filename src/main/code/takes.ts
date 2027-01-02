import { app } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import { basename, join } from 'node:path'
import type { CodeEntry } from '@shared/code'
import { sealedFile } from '@shared/story'
import { kvDelete, kvGet, kvSet } from '../db'
import type { Stored } from './agent'
import { nextSnapshot, renewStory, storyPrompt, useEra, type StoryState } from './story'
import { agreeGone } from './storyArcs'
import { buildPrompt } from './storyFolder'
import { failedRestore, restoreStep } from './restoreReview'
import { copyTo } from './storyTools'
import * as ws from './workspace'
import { key, list as listed, sentences, t } from '@shared/words'

// Versions of a story. When you change an earlier message, ask for another version of a reply, or
// go back, what followed is set aside whole: its part of the conversation, where the engine's copy
// of it stands, and the files as they were at its end. It can be brought back at any time, and then
// the one on the page is set aside in its place. So nothing written is lost by trying again, each
// version's draft, notes and chapters go with it, and since the engine branches its copy from the
// same point, what came before is still read from the cache.

/** A message of which there are several versions, by its place in the transcript. */
export interface Fork {
  at: number
  /** Which one is on the page. One past the last when none is: you went back and haven't written on. */
  here: number
  /** The ones set aside; null for the one on the page. */
  takes: (string | null)[]
  /** The one set aside last. */
  last: number
}

interface KeptFile {
  path: string
  root?: string
  /** Its name among this version's copies, or null when there was no such file. */
  copy: string | null
  /** What it held at the message the versions part from; null when there was no such file. */
  was: string | null
}

type Kept = Pick<StoryState, 'engine' | 'fork' | 'context' | 'cached' | 'prompt' | 'toldChoices' | 'toldLevels' | 'toldOpen' | 'told' | 'stale' | 'cut'>

export interface Take {
  entries: CodeEntry[]
  snapshots: Stored['snapshots']
  notes: string[]
  error: string | null
  /** Messages further on that have versions of their own. */
  forks: Fork[]
  engine: Kept
  files: KeptFile[]
}

const takeKey = (session: string, id: string): string => `code.take.${session}.${id}`
const copies = (session: string, id: string): string => join(app.getPath('userData'), 'code-snapshots', session, `take-${id}`)
const hash = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const hashOf = async (full: string): Promise<string | null> => (existsSync(full) ? hash(await fs.readFile(full)) : null)

/** What the secret notes are called where they aren't named. */
const SECRET = key('the secret notes')

interface Change {
  root: string
  path: string
  /** The file whose contents it gets, or null when there is to be none. */
  from: string | null
  /** The same for how it is now, so a change that fails halfway can be taken back. */
  back: string | null
}

/** Puts files in place: all of them, or none. */
async function change(id: string, list: Change[]): Promise<void> {
  const done: Change[] = []
  try {
    for (const c of list) {
      done.push(c)
      await ws.place(c.root, c.path, c.from)
    }
    for (const c of list) if (!c.from) agreeGone(c.root, [c.path])
  } catch (err) {
    const missed = await restoreStep(id, done.reverse().map(c => ({
      path: c.path,
      restore: () => ws.place(c.root, c.path, c.back),
      compare: async () => {
        const full = ws.inside(c.root, c.path)
        const before = c.back ? await fs.readFile(c.back, 'utf8').catch(() => undefined) : null
        const after = await fs.readFile(full, 'utf8').catch((e: NodeJS.ErrnoException) => e.code === 'ENOENT' ? null : undefined)
        return { before, after, resolved: ws.shown(c.root, full) }
      }
    })))
    throw failedRestore(missed, err)
  }
}

type Checkpoint = NonNullable<Extract<CodeEntry, { kind: 'user' }>['checkpoint']>

/** A story's state as it stood just before a message. The engine goes on from there in a copy of its own. */
export function stateBefore(cp: Checkpoint, st: StoryState): Partial<StoryState> {
  const engine = cp.engine ?? null
  return { engine, fork: !!engine, context: engine ? (cp.story?.context ?? st.context) : 0, cached: null, toldChoices: cp.story?.told ?? false, toldLevels: cp.story?.levels, toldOpen: cp.story?.open, told: cp.story?.news, stale: !!cp.story?.stale, cut: cp.story?.cut, going: undefined, completing: undefined, section: undefined, unsent: null, unsentFiles: [] }
}

/** Adds a version of the message at `at` beside the one on the page, which stays there. Says which it is. */
export function addTake(s: Stored, at: number, id: string, take: Take): number {
  kvSet(takeKey(s.id, id), take)
  s.takes = [...(s.takes ?? []), id]
  let fork = s.forks?.find((f) => f.at === at)
  if (!fork) {
    fork = { at, here: 0, takes: [null], last: 0 }
    s.forks = [...(s.forks ?? []), fork].sort((a, b) => a.at - b.at)
  }
  return fork.takes.push(id) - 1
}

/** Goes back to just before your message at `index`, keeping what followed as a version of it. */
export async function setAside(s: Stored, index: number): Promise<void> {
  const st = s.story!
  const entry = s.entries[index]
  if (entry?.kind !== 'user' || !entry.checkpoint) throw new Error(t("This message can't be gone back to."))
  const cp = entry.checkpoint
  const tail = s.snapshots.slice(cp.snapshots)
  const id = randomUUID()
  const dir = copies(s.id, id)

  // How each file was before the first change to it since, and how it is now.
  const first = new Map<string, ws.SnapshotFile>()
  for (const snap of tail) {
    if (snap.undone) continue
    for (const f of await ws.snapshotFiles(s.id, snap.n)) {
      const name = `${f.root ?? ''}|${f.path.toLowerCase()}`
      if (!first.has(name)) first.set(name, f)
    }
  }
  await fs.mkdir(dir, { recursive: true })
  const files: KeptFile[] = []
  const list: Change[] = []
  for (const f of first.values()) {
    const root = f.root ?? s.folder
    const full = ws.inside(root, f.path)
    const copy = existsSync(full) ? `${files.length}-${basename(full)}` : null
    if (copy) await fs.copyFile(full, join(dir, copy))
    files.push({ path: f.path, ...(f.root ? { root: f.root } : {}), copy, was: f.backup ? hash(await fs.readFile(f.backup)) : null })
    list.push({ root, path: f.path, from: f.backup, back: copy && join(dir, copy) })
  }
  const forks = s.forks ?? []
  const take: Take = {
    entries: s.entries.slice(index),
    snapshots: tail,
    notes: s.notes,
    error: s.error,
    forks: forks.filter((f) => f.at > index),
    engine: { engine: st.engine, fork: st.fork, context: st.context, cached: st.cached, prompt: st.prompt, toldChoices: st.toldChoices, toldLevels: st.toldLevels, toldOpen: st.toldOpen, told: st.told, stale: st.stale, cut: st.cut },
    files
  }
  // Its snapshots keep their numbers, so the next ones have to come after them.
  nextSnapshot(s)
  kvSet(takeKey(s.id, id), take)
  s.takes = [...(s.takes ?? []), id]
  await change(s.id, list)

  const fork = forks.find((f) => f.at === index) ?? { at: index, here: 0, takes: [null], last: 0 }
  fork.takes[fork.here] = id
  fork.last = fork.here
  fork.here = fork.takes.length
  s.forks = [...forks.filter((f) => f.at < index), fork]
  s.snapshots = s.snapshots.slice(0, cp.snapshots)
  s.entries = s.entries.slice(0, index)
  s.notes = [...(cp.notes ?? [])]
  s.error = null
  // The engine goes on from there in a copy of its own.
  const engine = cp.engine ?? null
  Object.assign(st, stateBefore(cp, st))
  if (cp.story) useEra(st, cp.story.prompt)
  // A conversation that begins again takes the documents as they are now. When they are the same,
  // so is what is sent, and the cache holds.
  if (!engine && buildPrompt(s.folder).system !== storyPrompt(s)) renewStory(s)
}

/** Brings a version back, setting aside the one on the page. `save` is called whenever the session is whole. */
export async function bringBack(s: Stored, at: number, n: number, save: () => void): Promise<void> {
  const id = s.forks?.find((f) => f.at === at)?.takes[n]
  if (!id) return
  const take = kvGet<Take>(takeKey(s.id, id))
  const dir = copies(s.id, id)
  if (!take || take.files.some((f) => f.copy && !existsSync(join(dir, f.copy)))) throw new Error(t("Tasogare no longer has that version's files, so it can't be brought back."))
  if (s.entries.length > at) {
    await setAside(s, at)
    save()
  }

  const list: Change[] = []
  const yours: string[] = []
  const hold = join(dir, 'now')
  await fs.mkdir(hold, { recursive: true })
  for (const f of take.files) {
    const root = f.root ?? s.folder
    const full = ws.inside(root, f.path)
    const now = await hashOf(full)
    const from = f.copy && join(dir, f.copy)
    // Changed since by you, as neither the story before it nor this version left it like that.
    if (now && now !== f.was && now !== (from && (await hashOf(from)))) {
      const sealed = sealedFile(f.path)
      await copyTo(s.folder, full, sealed ? 'state/archive' : 'backups')
      yours.push(sealed ? SECRET : f.path)
    }
    const back = now ? join(hold, String(list.length)) : null
    if (back) await fs.copyFile(full, back)
    list.push({ root, path: f.path, from, back })
  }
  await change(s.id, list)

  const st = s.story!
  const fork = s.forks!.find((f) => f.at === at)!
  fork.takes[n] = null
  fork.here = n
  s.forks = [...s.forks!.filter((f) => f.at <= at), ...take.forks]
  s.entries = [...s.entries, ...take.entries]
  s.snapshots = [...s.snapshots, ...take.snapshots]
  s.notes = take.notes
  s.error = take.error
  const { prompt, ...engine } = take.engine
  Object.assign(st, { cut: undefined }, engine, { going: undefined, completing: undefined, section: undefined, unsent: null, unsentFiles: [] })
  useEra(st, prompt ?? 0)
  if (yours.length) s.entries.push({ kind: 'note', text: sentences(t('You had changed {names} since.', { names: listed(yours.map((x) => (x === SECRET ? t(SECRET) : x))) }), yours.includes(SECRET) ? t('A copy from just before this is in the backups folder (the secret notes: state/archive).') : t('A copy from just before this is in the backups folder.')) })
  s.takes = s.takes?.filter((x) => x !== id)
  save()
  // It is on the page and in your folder again, so what was kept of it can go.
  kvDelete(takeKey(s.id, id))
  await fs.rm(dir, { recursive: true, force: true })
}

/** Copies of the files that are no longer as this change left them, before it is undone. Their names, as you may see them, in English. */
export async function keepNewer(s: Stored, snap: Stored['snapshots'][number]): Promise<string[]> {
  const kept: string[] = []
  for (const [path, left] of Object.entries(snap.after ?? {})) {
    const full = ws.inside(s.folder, path)
    const now = await hashOf(full)
    if (!now || now === left) continue
    const sealed = sealedFile(path)
    await copyTo(s.folder, full, sealed ? 'state/archive' : 'backups')
    kept.push(sealed ? SECRET : path)
  }
  return kept
}

/** A message sent where versions part is the newest of them. */
export function joinFork(s: Stored): void {
  const fork = s.forks?.find((f) => f.at === s.entries.length)
  if (fork) fork.here = fork.takes.push(null) - 1
}

/** It was never sent after all. */
export function leaveFork(s: Stored): void {
  const fork = s.forks?.find((f) => f.at === s.entries.length)
  if (!fork || fork.takes[fork.here] !== null) return
  fork.takes.splice(fork.here, 1)
  fork.here = fork.takes.length
}

/** Forgets a deleted session's versions (their files go with its snapshots). */
export const forgetTakes = (s: Stored): void => s.takes?.forEach((id) => kvDelete(takeKey(s.id, id)))
