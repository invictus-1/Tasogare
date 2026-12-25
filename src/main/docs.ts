import { app, dialog, shell, type BrowserWindow } from 'electron'
import { existsSync, promises as fs, mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import type { DocContent, DocContext, DocEntry } from '@shared/types'
import { handle, kvDelete, kvGet, kvSet } from './db'
import { documentsFolder } from './location'
import { because, note, Problem } from './problems'
import { t } from '@shared/words'

// A document's writing-tool context lives in Tasogare's database, never in the user's files.
const EMPTY_CONTEXT: DocContext = { instructions: '', references: [], wholeManuscript: false }
const contextKey = (rel: string): string => `docContext:${writingFolder()}:${rel}`

export function getDocContext(rel: string): DocContext {
  return { ...EMPTY_CONTEXT, ...kvGet<DocContext>(contextKey(rel)) }
}

export function setDocContext(rel: string, context: DocContext): void {
  kvSet(contextKey(rel), context)
}

// Manuscripts are plain markdown files in a folder the user picks — an Obsidian vault works as
// is, and both apps can edit the same files. Nothing is imported or copied.

const MAX_FILES = 10_000
const SKIP = new Set(['node_modules'])

export function writingFolder(): string {
  return kvGet<string>('writingFolder') ?? documentsFolder('Tasogare', 'Twilight')
}

export async function chooseWritingFolder(win: BrowserWindow | null): Promise<string | null> {
  const options: Electron.OpenDialogOptions = {
    title: t('Choose your writing folder'),
    defaultPath: writingFolder(),
    properties: ['openDirectory', 'createDirectory']
  }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths[0]) return null
  kvSet('writingFolder', result.filePaths[0])
  return result.filePaths[0]
}

/** Resolves a folder-relative path, refusing anything that would land outside the folder. */
function resolveInside(rel: string, folder = writingFolder()): string {
  const root = resolve(folder)
  const full = resolve(root, rel)
  if (!full.startsWith(root + sep) || !full.toLowerCase().endsWith('.md')) throw new Error(t('Not a document in the writing folder: {rel}', { rel }))
  return full
}

/** Resolves a folder-relative directory ('' is the writing folder itself), refusing anything outside it. */
function resolveFolder(rel: string): string {
  const root = resolve(writingFolder())
  const full = resolve(root, rel)
  if (full !== root && !full.startsWith(root + sep)) throw new Error(t('Not a folder in the writing folder: {rel}', { rel }))
  if (relative(root, full).split(sep).some((part) => part.startsWith('.'))) throw new Error(t('Hidden folders are off limits: {rel}', { rel }))
  return full
}

const toRel = (full: string): string => relative(resolve(writingFolder()), full).split(sep).join('/')

export async function listDocFolders(): Promise<string[]> {
  const root = resolve(writingFolder())
  await fs.mkdir(root, { recursive: true })
  const out: string[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP.has(e.name)) continue
      const full = join(dir, e.name)
      out.push(toRel(full))
      if (out.length < MAX_FILES) await walk(full)
    }
  }
  await walk(root)
  return out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
}

export async function createDocFolder(rel: string): Promise<string> {
  const clean = rel
    .split('/')
    .map((part) => part.replace(/[\\:*?"<>|]+/g, ' ').trim())
    .filter(Boolean)
    .join('/')
  if (!clean) throw new Error(t('Give the folder a name.'))
  const full = resolveFolder(clean)
  await fs.mkdir(full, { recursive: true })
  return toRel(full)
}

/** Moves a document into another folder of the writing folder, keeping its name; never overwrites. */
export async function moveDoc(rel: string, folder: string): Promise<string> {
  const from = resolveInside(rel)
  const to = join(resolveFolder(folder), basename(from))
  if (to === from) return toRel(from)
  try {
    await fs.access(to)
    throw new Error(t('"{from}" already exists in that folder.', { from: basename(from) }))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
  }
  await savedFirst(from)
  await renameOver(from, to)
  moveStats(rel, toRel(to))
  // The document's context moves with it.
  const context = kvGet<DocContext>(contextKey(rel))
  if (context) {
    kvSet(contextKey(toRel(to)), context)
    kvDelete(contextKey(rel))
  }
  return toRel(to)
}

export async function listDocs(): Promise<DocEntry[]> {
  const root = resolve(writingFolder())
  await fs.mkdir(root, { recursive: true })
  const out: DocEntry[] = []
  const walk = async (dir: string): Promise<void> => {
    if (out.length >= MAX_FILES) return
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const e of entries) {
      if (e.name.startsWith('.') || SKIP.has(e.name)) continue // .obsidian, .trash, .git …
      const full = join(dir, e.name)
      if (e.isDirectory()) await walk(full)
      else if (e.isFile() && e.name.toLowerCase().endsWith('.md')) {
        const st = await fs.stat(full)
        out.push({ path: toRel(full), name: e.name.slice(0, -3), mtime: st.mtimeMs, size: st.size })
        if (out.length >= MAX_FILES) return
      }
    }
  }
  await walk(root)
  return out.sort((a, b) => b.mtime - a.mtime)
}

export async function readDoc(rel: string): Promise<DocContent> {
  const full = resolveInside(rel)
  // A save of it still on its way lands first, so what's read is what was last written.
  await saving.get(full)?.catch(() => 0)
  const [bytes, st] = await Promise.all([fs.readFile(full), fs.stat(full)])
  const folder = writingFolder()
  opened.add(folder)
  return { path: toRel(full), text: decode(bytes), mtime: st.mtimeMs, folder }
}

/** A document's text. One in another encoding is refused: read as UTF-8, its first save would destroy it. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    throw new Error(t("This file isn't saved as UTF-8 text, so editing it here would damage it. Save it as UTF-8 in another editor first."))
  }
}

/** What the editor last knew of a document: its folder, and the file's time and text then. */
export interface DocBase {
  folder: string
  mtime: number
  text: string
}

// Writing folders documents were opened from: a late save goes to the folder its document came
// from, even when another was chosen meanwhile, and to no other.
const opened = new Set<string>()
// When Tasogare itself last wrote each file.
const ours = new Map<string, number>()

/**
 * The editor's save. A file changed by something else since the editor read it (Obsidian, a sync
 * client) isn't lost under it: that version is kept beside it first, and its name returned.
 */
export async function saveDoc(rel: string, text: string, base?: DocBase): Promise<{ mtime: number; kept?: string }> {
  const folder = base && opened.has(base.folder) ? base.folder : writingFolder()
  const full = resolveInside(rel, folder)
  // One you've just removed isn't made again by a save that comes late.
  await Promise.all([...removing].filter(([path]) => within(full, path)).map(([, over]) => over))
  if ([...removed].some((path) => within(full, path)) && !existsSync(full)) return { mtime: base?.mtime ?? Date.now() }
  let kept: string | undefined
  const mtime = await queueWrite(full, text, async (full) => {
    if (base) kept = await keepOther(full, text, base)
  })
  return { mtime, kept }
}

// Documents and folders sent to the Recycle Bin since the start, and those on their way there.
const removed = new Set<string>()
const removing = new Map<string, Promise<unknown>>()
const within = (full: string, path: string): boolean => full === path || full.startsWith(path + sep)

async function keepOther(full: string, text: string, base: DocBase): Promise<string | undefined> {
  const st = await fs.stat(full).catch(() => null)
  if (!st || st.mtimeMs === base.mtime || st.mtimeMs === ours.get(full)) return undefined
  const bytes = await fs.readFile(full)
  const there = bytes.toString('utf8')
  if (!bytes.length || there === text || there === base.text) return undefined
  const stem = basename(full).slice(0, -3)
  for (let n = 1; ; n++) {
    const name = `${stem} (other version${n === 1 ? '' : ` ${n}`}).md`
    try {
      await fs.writeFile(join(dirname(full), name), bytes, { flag: 'wx' })
      return name
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
}

/** Writes to a temporary file beside the target, then renames it over: a crash never leaves half a manuscript. */
export async function writeDoc(rel: string, text: string): Promise<number> {
  return queueWrite(resolveInside(rel), text)
}

function queueWrite(full: string, text: string, before?: (full: string) => Promise<void>): Promise<number> {
  // Two saves of one file would share the temporary name, so the later one waits its turn.
  inHand.set(full, text)
  const turn = (saving.get(full) ?? Promise.resolve(0))
    .catch(() => 0)
    .then(() => before?.(full))
    .then(() => writeNow(full, text))
    .then(
      (mtime) => {
        ours.set(full, mtime)
        failed.delete(full)
        return mtime
      },
      (err) => {
        failed.set(full, text)
        note(__HERE__, Problem.DocumentSave, because(err))
        throw err
      }
    )
  saving.set(full, turn)
  const clear = (): void => {
    if (saving.get(full) !== turn) return
    saving.delete(full)
    inHand.delete(full)
  }
  turn.then(clear, clear)
  return turn
}

const saving = new Map<string, Promise<number>>()
// Words that couldn't be written (a full disk, a drive that's gone), until a later save lands.
const failed = new Map<string, string>()

// The newest words of each save under way.
const inHand = new Map<string, string>()

export const hasUnsaved = (): boolean => failed.size > 0

/** Words that are in no file yet: saves that failed, and any still waiting for a drive that doesn't answer. */
export const unsavedWords = (): { name: string; text: string }[] => [...new Map([...failed, ...inHand])].map(([full, text]) => ({ name: basename(full), text }))

const rescueFolder = (): string => join(app.getPath('userData'), 'unsaved')
function rescueNames(): (full: string) => string {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')
  let n = 0
  return (full) => join(rescueFolder(), `${basename(full, '.md')} ${stamp}${n++ ? ` ${n}` : ''}.md`)
}

/** At quit: documents that still couldn't be saved go to Tasogare's own folder. Returns that folder, or null. */
export async function rescueUnsaved(): Promise<string | null> {
  const words = new Map([...failed, ...inHand])
  if (!words.size) return null
  const folder = rescueFolder()
  await fs.mkdir(folder, { recursive: true })
  const nameFor = rescueNames()
  // One that is in a file now isn't asked about again, whatever happens to the next.
  for (const [full, text] of words) {
    await fs.writeFile(nameFor(full), text, 'utf8')
    if (failed.get(full) === text) failed.delete(full)
    if (inHand.get(full) === text) inHand.delete(full)
  }
  return folder
}

/** The same without waiting, for Windows shutting down. */
export function rescueAtOnce(): void {
  const words = new Map([...failed, ...inHand])
  if (!words.size) return
  try {
    mkdirSync(rescueFolder(), { recursive: true })
    const nameFor = rescueNames()
    for (const [full, text] of words) writeFileSync(nameFor(full), text, 'utf8')
  } catch (err) {
    note(__HERE__, Problem.DocumentSave, because(err))
  }
}

/** A save under way lands before its document is renamed, moved or removed, or it would put the old name back. */
async function savedFirst(full: string): Promise<void> {
  for (const [path, turn] of [...saving]) if (within(path, full)) await turn.catch(() => 0)
}

/** Settles once every save under way has landed (null when there is none): quitting waits for it. */
export function savesDone(): Promise<unknown> | null {
  return saving.size ? Promise.allSettled([...saving.values()]) : null
}

async function writeNow(full: string, text: string): Promise<number> {
  await fs.mkdir(dirname(full), { recursive: true })
  const tmp = join(dirname(full), `.${basename(full)}.twilight-tmp`)
  // On the disk itself before it takes the document's name: a power cut can't leave an empty file.
  const file = await fs.open(tmp, 'w')
  try {
    await file.writeFile(text, 'utf8')
    await file.sync()
  } finally {
    await file.close()
  }
  await renameOver(tmp, full)
  return (await fs.stat(full)).mtimeMs
}

/**
 * Windows refuses to replace a file while anything has it open (the insights reader, an
 * antivirus scan, Obsidian's indexer, a sync client) and lets go milliseconds later, so the swap
 * is retried briefly before giving up.
 */
export async function renameOver(from: string, to: string, tries = 8): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (attempt >= tries || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err
      await new Promise((r) => setTimeout(r, 25 * (attempt + 1)))
    }
  }
}

export async function createDoc(name: string, folder = ''): Promise<DocEntry> {
  const clean = name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'Untitled'
  const dir = resolveFolder(folder)
  await fs.mkdir(dir, { recursive: true })
  for (let n = 1; ; n++) {
    const fileName = `${n === 1 ? clean : `${clean} ${n}`}.md`
    const full = resolveInside(toRel(join(dir, fileName)))
    try {
      await fs.writeFile(full, '', { encoding: 'utf8', flag: 'wx' }) // wx: never overwrite an existing file
      const st = await fs.stat(full)
      return { path: toRel(full), name: fileName.slice(0, -3), mtime: st.mtimeMs, size: 0 }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
}

// ——— Renaming and removing ———
// Removing sends to the Recycle Bin, never deletes outright, so a slip is one restore away.

const cleanName = (name: string): string => name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim()

async function refuseExisting(full: string, label: string): Promise<void> {
  try {
    await fs.access(full)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
    throw err
  }
  throw new Error(t('"{label}" already exists there.', { label }))
}

/** Moves every stored document context under `from` (a document or a folder) to `to`. */
function moveContexts(from: string, to: string | null): void {
  const prefix = contextKey('')
  const rows = handle().prepare('SELECT key, value FROM kv WHERE substr(key, 1, ?) = ?').all(prefix.length, prefix) as { key: string; value: string }[]
  for (const row of rows) {
    const rel = row.key.slice(prefix.length)
    if (rel !== from && !rel.startsWith(`${from}/`)) continue
    kvDelete(row.key)
    if (to !== null) kvSet(contextKey(to + rel.slice(from.length)), JSON.parse(row.value))
  }
}

/** Insights' word counts go with a renamed or moved document (or folder), so its words aren't counted as new. */
function moveStats(from: string, to: string): void {
  const rows = handle().prepare('SELECT path FROM doc_stats').all() as { path: string }[]
  for (const { path } of rows) if (path === from || path.startsWith(`${from}/`)) handle().prepare('UPDATE OR REPLACE doc_stats SET path = ? WHERE path = ?').run(to + path.slice(from.length), path)
}

/** Renames a document in place (".md" is added); never overwrites. Returns its new path. */
export async function renameDoc(rel: string, name: string): Promise<string> {
  const from = resolveInside(rel)
  const clean = cleanName(name.replace(/\.md$/i, ''))
  if (!clean || clean.startsWith('.')) throw new Error(t('Give the document a name.'))
  const to = join(dirname(from), `${clean}.md`)
  if (to === from) return rel
  // A change of case alone is the same file to Windows, not one in the way.
  if (to.toLowerCase() !== from.toLowerCase()) await refuseExisting(to, `${clean}.md`)
  await savedFirst(from)
  await renameOver(from, to)
  moveContexts(rel, toRel(to))
  moveStats(rel, toRel(to))
  return toRel(to)
}

/** Renames a folder (its last part); never overwrites. Returns its new path. */
export async function renameDocFolder(rel: string, name: string): Promise<string> {
  if (!rel) throw new Error(t("The writing folder itself can't be renamed here."))
  const from = resolveFolder(rel)
  const clean = cleanName(name)
  if (!clean || clean.startsWith('.')) throw new Error(t('Give the folder a name.'))
  const to = join(dirname(from), clean)
  if (to === from) return rel
  if (to.toLowerCase() !== from.toLowerCase()) await refuseExisting(to, clean)
  await savedFirst(from)
  await renameOver(from, to)
  moveContexts(rel, toRel(to))
  moveStats(rel, toRel(to))
  return toRel(to)
}

/** Sends a document or a folder (with everything in it) to the Recycle Bin. */
export async function trashDocPath(rel: string, kind: 'doc' | 'folder'): Promise<void> {
  if (kind === 'folder' && !rel) throw new Error(t("The writing folder itself can't be removed here."))
  const full = kind === 'doc' ? resolveInside(rel) : resolveFolder(rel)
  const gone = toBin(full)
  // A save that comes meanwhile waits to see whether it worked.
  const over = gone.catch(() => {})
  removing.set(full, over)
  try {
    await gone
    removed.add(full)
  } finally {
    if (removing.get(full) === over) removing.delete(full)
  }
  moveContexts(rel, null)
}

async function toBin(full: string): Promise<void> {
  await savedFirst(full)
  if (process.env.TWILIGHT_E2E) {
    // Test runs keep their removals in the throwaway profile, out of the real Recycle Bin.
    const bin = join(app.getPath('userData'), 'e2e-recycled')
    await fs.mkdir(bin, { recursive: true })
    await renameOver(full, join(bin, `${Date.now()}-${basename(full)}`), 12)
  } else await shell.trashItem(full)
}
