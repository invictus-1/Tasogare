import { app, shell } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, promises as fs, readFileSync, readdirSync, readlinkSync, realpathSync, type Stats } from 'node:fs'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import type { Worker } from 'node:worker_threads'
import createPatternWorker from './pattern.worker?nodeWorker'
import { HIDDEN_NOTE, hiddenCharacters, secretFile, stripHidden } from '@shared/code'
import { renameOver } from '../docs'
import { POWERSHELL, TASKKILL } from '../winTools'
import { t } from '@shared/words'

// Everything the agent does to files goes through here, and nothing here reaches outside the
// session's folder and those you added to it: every path is resolved and checked against the folder's real location
// (links, short names and odd spellings included). Before anything is changed, the original is
// copied into a snapshot, so each step can be undone; deleting sends to the Recycle Bin rather
// than erasing. What the agent reads comes back with invisible characters taken out, and files
// that hold keys are left out of searches.

const SKIP = new Set(['node_modules', '.git', 'dist', 'out', 'build', 'release', '.next', '.venv', 'venv', '__pycache__', '.cache', 'coverage', 'target'])
const MAX_READ = 2 * 1024 * 1024
const MAX_OUTPUT = 30_000

export class OutsideFolder extends Error {}

/**
 * Where a path really is: links followed, and on Windows the name as the disk spells it, so a
 * short name (PROGRA~1) or another case can't stand in for a folder that is checked by name.
 */
export function real(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    // Some drives (RAM disks, mapped ones) refuse the native call.
    return realpathSync(path)
  }
}

const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9]|conin\$|conout\$)(\s*\..*)?$/i

/**
 * Names Windows reads as something other than what is written: a colon names a hidden stream of a
 * file (notes.txt:other), a trailing dot or space is dropped (".git." is ".git"), and CON, NUL and
 * the like are devices wherever they appear. A drive letter at the front and ".." are left for the
 * folder check below.
 */
function refuseOddNames(rel: string): void {
  if (stripHidden(rel) !== rel) throw new Error(t("{rel} holds invisible characters, so it can't be shown as it is written. The agent can't use that name.", { rel: stripHidden(rel) }))
  rel.split(/[\\/]/).forEach((part, i) => {
    if (!part || part === '.' || part === '..' || (i === 0 && /^[a-z]:$/i.test(part))) return
    if (/[<>:"|?*\u0000-\u001f]/.test(part) || /[. ]$/.test(part)) throw new Error(t("{rel} isn't a name Windows keeps as written, so the agent can't use it.", { rel: stripHidden(rel) }))
    if (DEVICE.test(part)) throw new Error(`${stripHidden(rel)} names a Windows device, not a file.`)
  })
}

/** Whether a path, as written, is the folder or something in it. Windows reads C:\Work and c:\work as one. */
function within(base: string, full: string): boolean {
  const b = base.toLowerCase()
  return full.toLowerCase() === b || full.toLowerCase().startsWith(b.endsWith(sep) ? b : b + sep)
}

/** What is at a path, without following it if it's a link; null for nothing. */
function look(path: string): Stats | null {
  try {
    return lstatSync(path)
  } catch {
    return null
  }
}

/**
 * Follows the links in a path by reading where they point, one at a time, and gives up at the
 * first that leaves the folder. Nothing outside is even looked at: only asking Windows whether
 * a path on another computer exists already contacts that computer. Null when it leads out.
 */
function followInside(realRoot: string, root: string, start: string): string | null {
  /** The names between the folder and a path in it; null for a path that isn't. */
  const names = (path: string): string[] | null => {
    const home = [realRoot, resolve(root)].find((base) => within(base, path))
    return home ? relative(home, path).split(sep).filter(Boolean) : null
  }
  let at = realRoot
  let rest = names(start)
  for (let links = 0; rest?.length; ) {
    const next = join(at, rest[0])
    const info = look(next)
    if (!info) return join(at, ...rest)
    if (!info.isSymbolicLink()) {
      at = next
      rest = rest.slice(1)
      continue
    }
    if (++links > 40) return null
    const target = names(resolve(at, readlinkSync(next)))
    rest = target && [...target, ...rest.slice(1)]
    at = realRoot
  }
  return rest && at
}

/** A path inside the folder, or an error that says it isn't. */
export function inside(root: string, rel: string): string {
  refuseOddNames(rel)
  const realRoot = real(root)
  const full = followInside(realRoot, root, resolve(realRoot, rel || '.'))
  if (!full) throw new OutsideFolder(t('{rel} is outside the folder this session works in.', { rel: stripHidden(rel) }))
  // The deepest part that exists decides, so a link inside can't lead out.
  let probe = full
  while (!existsSync(probe) && dirname(probe) !== probe) probe = dirname(probe)
  const settled = resolve(real(probe), relative(probe, full))
  if (!within(realRoot, settled)) throw new OutsideFolder(t('{rel} is outside the folder this session works in.', { rel: stripHidden(rel) }))
  return settled
}

/** Where a session may work: its project folder, and the folders you added to it. */
export interface Reach {
  folder: string
  folders?: string[]
}

/**
 * Which of a session's folders a path is in, and how it is written. One in the project folder is
 * relative to it, as ever; one in a folder you added is always its full path, so there is never a
 * doubt which file is meant. A path that is in neither is left to the project folder, which refuses it.
 */
export function placeOf(reach: Reach, path: string): { root: string; full: string; path: string } {
  const added = (reach.folders ?? []).length && /^\s*([a-z]:[\\/]|[\\/]{2})/i.test(path) ? resolve(path) : null
  if (added && ![resolve(reach.folder), real(reach.folder)].some((own) => within(own, added))) {
    const root = reach.folders!.find((f) => within(f, added))
    if (root) {
      const full = inside(root, path)
      return { root, full, path: full }
    }
  }
  const full = inside(reach.folder, path)
  return { root: reach.folder, full, path: shown(reach.folder, full) }
}

/** The same path, written relative to the folder with forward slashes. */
export const shown = (root: string, full: string): string => relative(real(root), full).split(sep).join('/') || '.'

/** Writes inside .git would let the agent rewrite history behind your back. */
function refuseGitInternals(root: string, full: string): void {
  // Windows reads .GIT and .git as the same folder.
  if (shown(root, full).toLowerCase().split('/').includes('.git')) throw new Error(t("Tasogare's agent doesn't change files inside .git. Use a git command instead, which asks first."))
}

/** Refuses a file the agent may not change itself, for an engine that writes its files its own way. */
export const changeable = (root: string, rel: string): void => refuseGitInternals(root, inside(root, rel))

/** A name as the agent is shown it: nothing invisible in it, and a word when something was. */
const named = (name: string): string => (hiddenCharacters(name) ? t('{name} (its name holds invisible characters)', { name: stripHidden(name) }) : name)

export async function listFiles(root: string, rel = '.', depth = 2): Promise<string> {
  const start = inside(root, rel)
  const lines: string[] = []
  const walk = async (dir: string, level: number, indent: string): Promise<void> => {
    if (lines.length >= 400) return
    const entries = (await fs.readdir(dir, { withFileTypes: true })).sort((x, y) => Number(y.isDirectory()) - Number(x.isDirectory()) || x.name.localeCompare(y.name))
    for (const e of entries) {
      if (lines.length >= 400) {
        lines.push(`${indent}… (more not shown)`)
        return
      }
      // A link is named but never opened: where it leads is decided when something reads it.
      if (e.isSymbolicLink()) lines.push(`${indent}${named(e.name)} (link)`)
      else if (e.isDirectory()) {
        if (SKIP.has(e.name)) {
          lines.push(`${indent}${named(e.name)}/ (skipped)`)
          continue
        }
        lines.push(`${indent}${named(e.name)}/`)
        if (level < depth) await walk(join(dir, e.name), level + 1, `${indent}  `)
      } else lines.push(`${indent}${named(e.name)}`)
    }
  }
  await walk(start, 1, '')
  return lines.join('\n') || '(empty folder)'
}

export async function readFile(root: string, rel: string, offset = 1, limit = 2000): Promise<string> {
  const full = inside(root, rel)
  const info = await fs.stat(full)
  if (info.isDirectory()) throw new Error(`${rel} is a folder; list it instead.`)
  if (info.size > MAX_READ) throw new Error(`${rel} is ${(info.size / 1024 / 1024).toFixed(1)} MB, too big to read whole. Search it instead.`)
  const text = (await fs.readFile(full, 'utf8')).replace(/^\ufeff/, '')
  if (text.includes('\u0000')) throw new Error(`${rel} isn't a text file.`)
  const lines = text.split('\n')
  const from = Math.max(1, offset)
  const slice = lines.slice(from - 1, from - 1 + limit)
  // Invisible characters can carry whole sentences no editor shows. The agent gets the text
  // without them, and is told, so nothing reaches it that you could not have read yourself.
  const hidden = slice.some((l) => hiddenCharacters(l) > 0)
  const body = slice.map((l, i) => `${String(from + i).padStart(5)}  ${hidden ? stripHidden(l) : l}`).join('\n')
  const more = from - 1 + limit < lines.length ? `\n… ${lines.length - (from - 1 + limit)} more lines (read on with offset ${from + limit})` : ''
  return `${hidden ? `${HIDDEN_NOTE} Lines that held them will not match in edit_file as shown here.\n` : ''}${body}${more}`
}

/** Raw text of a file, or null if it doesn't exist (for diffs and snapshots). */
export async function currentText(root: string, rel: string): Promise<string | null> {
  const full = inside(root, rel)
  try {
    return await fs.readFile(full, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

/** The files a search looks through, from a folder down, or the one file it was given. */
async function* filesUnder(root: string, rel: string, hidden = false, signal?: AbortSignal): AsyncGenerator<{ full: string; name: string; named?: boolean }> {
  const base = real(root)
  const start = inside(root, rel)
  const nameOf = (full: string): string => relative(base, full).split(sep).join('/')
  const info = await fs.stat(start).catch(() => null)
  if (!info) throw new Error(`${rel} doesn't exist.`)
  if (!info.isDirectory()) return void (yield { full: start, name: nameOf(start), named: true })
  const walk = async function* (dir: string): AsyncGenerator<{ full: string; name: string }> {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      if (signal?.aborted) return
      // A link can lead anywhere on the disk, so a search never follows one.
      if (e.isSymbolicLink()) continue
      const full = join(dir, e.name)
      if (!e.isDirectory()) yield { full, name: nameOf(full) }
      else if (!SKIP.has(e.name) && (hidden || !e.name.startsWith('.'))) yield* walk(full)
    }
  }
  yield* walk(start)
}

/** A file's text for a search; null for one too big to search, or that isn't text. */
async function searchable(full: string): Promise<string | null> {
  const info = await fs.stat(full)
  if (info.size > MAX_READ) return null
  const text = await fs.readFile(full, 'utf8').catch(() => '')
  return text.includes('\u0000') ? null : text
}

/**
 * Where a pattern is found in each line, worked out in a thread of its own: a pattern the model
 * wrote can take forever on the wrong line, and only a thread can be stopped while it runs. One
 * search keeps one thread, and ends it when it is done.
 */
export class PatternRunner {
  private worker: Worker | null = null
  private next = 0
  constructor(private source: string, private flags: string) {}

  async find(lines: string[]): Promise<number[]> {
    const worker = (this.worker ??= createPatternWorker({}))
    const id = ++this.next
    return new Promise<number[]>((done, fail) => {
      const timer = setTimeout(() => {
        this.close()
        fail(new Error(t('That search pattern took too long to run, so it was stopped. Use a simpler one.')))
      }, PATTERN_TIME)
      const heard = (m: { id: number; at?: number[]; error?: string }): void => {
        if (m.id !== id) return
        clearTimeout(timer)
        worker.off('message', heard)
        if (m.at) done(m.at)
        else fail(new Error(m.error ?? t('The search failed.')))
      }
      worker.on('message', heard)
      worker.postMessage({ id, source: this.source, flags: this.flags, lines })
    })
  }

  close(): void {
    void this.worker?.terminate()
    this.worker = null
  }
}
const PATTERN_TIME = 5000

/** `whole` gives the files found by their full paths, for a folder that isn't the project's. */
export async function searchFiles(root: string, pattern: string, rel = '.', glob?: string, whole = false): Promise<string> {
  let re: RegExp
  try {
    re = new RegExp(pattern, 'i')
  } catch {
    re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
  }
  const ext = glob ? globTest(glob.replace(/[\\/]/g, '')) : null
  const runner = new PatternRunner(re.source, re.flags)
  const hits: string[] = []
  try {
    for await (const { full, name } of filesUnder(root, rel)) {
      if (hits.length >= 200) break
      // Files that hold keys are read one at a time, when you allow it, never swept up by a search.
      if ((ext && !ext(basename(full))) || secretFile(name)) continue
      const lines = (await searchable(full))?.split('\n') ?? []
      const at = lines.length ? await runner.find(lines) : []
      lines.forEach((line, i) => {
        if (hits.length < 200 && at[i] >= 0) hits.push(`${stripHidden(whole ? full : name)}:${i + 1}: ${stripHidden(line).trim().slice(0, 200)}`)
      })
    }
  } finally {
    runner.close()
  }
  return hits.length ? hits.join('\n') + (hits.length >= 200 ? '\n… stopped at 200 matches; narrow the search' : '') : 'No matches.'
}

// The two searches below are for an engine that would otherwise need a search program of its own.
// They take what its tools take and answer in its words.

const FOUND = 100

/**
 * A file pattern as a test on a path with forward slashes: ** for any folders, * and ? within a
 * name, {a,b} and [abc]. One without a slash is tried on the name alone, whatever folder it is in.
 */
export function globTest(pattern: string): (name: string) => boolean {
  const glob = pattern.trim().replace(/\\/g, '/').replace(/^(\.\/)+/, '').slice(0, 400)
  const ways = braces(glob).map(globParts)
  // Windows reads names without minding capitals.
  const test = (name: string): boolean => ways.some((parts) => globFits(parts, name.toLowerCase()))
  return glob.includes('/') ? test : (name) => test(name.slice(name.lastIndexOf('/') + 1))
}

/**
 * The patterns {a,b} stands for, inside one another too. Matched one by one below, with a table
 * rather than a regular expression, as one like *a*a*a*a*b would otherwise take years on a long name.
 */
function braces(glob: string): string[] {
  const open = glob.indexOf('{')
  if (open < 0) return [glob]
  let depth = 0
  const cuts: number[] = []
  for (let i = open; i < glob.length; i++) {
    if (glob[i] === '{') depth++
    else if (glob[i] === '}' && !--depth) {
      const options: string[] = []
      let from = open + 1
      for (const c of [...cuts, i]) (options.push(glob.slice(from, c)), (from = c + 1))
      const rest = braces(glob.slice(i + 1))
      return options.flatMap((o) => braces(glob.slice(0, open) + o).flatMap((head) => rest.map((tail) => head + tail))).slice(0, 64)
    } else if (glob[i] === ',' && depth === 1) cuts.push(i)
  }
  return [glob.replace(/[{}]/g, '').replace(/,/g, ',')]
}

type GlobPart = { k: 'one'; fits: (c: string) => boolean } | { k: 'name' } | { k: 'dirs' } | { k: 'all' }

function globParts(glob: string): GlobPart[] {
  const parts: GlobPart[] = []
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]
    if (c === '*') {
      const stars = /^\*+/.exec(glob.slice(i))![0].length
      i += stars - 1
      if (stars === 1) parts.push({ k: 'name' })
      else if (glob[i + 1] === '/') (parts.push({ k: 'dirs' }), i++)
      else parts.push({ k: 'all' })
    } else if (c === '?') parts.push({ k: 'one', fits: (x) => x !== '/' })
    else if (c === '[' && glob.indexOf(']', i + 2) > 0) {
      const end = glob.indexOf(']', i + 2)
      const set = glob.slice(i + 1, end)
      let one: RegExp
      try {
        // One letter against a set can't be slow.
        one = new RegExp(`^[${/^[!^]/.test(set) ? '^' : ''}${set.replace(/^[!^]/, '').replace(/[[\]\\^]/g, '\\$&')}]$`, 'i')
      } catch {
        throw new Error(t("{glob} isn't a file pattern that can be used.", { glob: stripHidden(glob) }))
      }
      parts.push({ k: 'one', fits: (x) => one.test(x) })
      i = end
    } else {
      const lower = c.toLowerCase()
      parts.push({ k: 'one', fits: (x) => x === lower })
    }
  }
  return parts
}

/** Whether a name fits, one part at a time over every place in it: never more than parts × letters steps. */
function globFits(parts: GlobPart[], name: string): boolean {
  const n = name.length
  let can = new Array<boolean>(n + 1).fill(false)
  can[0] = true
  for (const part of parts) {
    const next = new Array<boolean>(n + 1).fill(false)
    if (part.k === 'one') for (let j = 0; j < n; j++) next[j + 1] = can[j] && part.fits(name[j])
    else if (part.k === 'name') for (let j = 0; j <= n; j++) next[j] = can[j] || (j > 0 && next[j - 1] && name[j - 1] !== '/')
    else if (part.k === 'all') for (let j = 0; j <= n; j++) next[j] = can[j] || (j > 0 && next[j - 1])
    else {
      // Any number of whole folders: a stretch without a slash, then a slash, again and again.
      // `open`: the parts so far fit up to some place, and no slash has come since.
      let open = false
      for (let j = 0; j <= n; j++) {
        next[j] = can[j] || (j > 0 && name[j - 1] === '/' && open)
        open = next[j] || (j > 0 && open && name[j - 1] !== '/')
      }
    }
    can = next
  }
  return can[n]
}

const cut = (n: number): string => `\n\n(Results are truncated: showing first ${n} results. Consider using a more specific path or pattern.)`
const upTo = (limit: unknown): number => Math.min(1000, Math.max(1, Math.floor(Number(limit)) || FOUND))

/** The files whose names fit a pattern. */
export async function findFiles(root: string, o: { pattern: string; path?: string; hidden?: boolean; limit?: unknown }, signal?: AbortSignal): Promise<string> {
  const fits = globTest(o.pattern)
  const limit = upTo(o.limit)
  const start = inside(root, o.path || '.')
  const found: string[] = []
  for await (const { full } of filesUnder(root, o.path || '.', o.hidden, signal)) {
    // A pattern is about what is below the folder it is given with.
    if ((!o.hidden && basename(full).startsWith('.')) || !fits(relative(start, full).split(sep).join('/') || basename(full))) continue
    if (found.length === limit) return found.join('\n') + cut(limit)
    found.push(named(full))
  }
  return [...found, ...(await emptyFolders(root, o.path || '.', o.pattern, signal))].join('\n') || 'No files found'
}

/**
 * The folders with nothing in them, for a search that asks for everything: it finds files only, so
 * without this a folder of empty folders would look empty itself.
 */
export async function emptyFolders(root: string, rel: string, pattern: string, signal?: AbortSignal): Promise<string[]> {
  if (!/^(\.\/)?(\*\*\/)*\*+(\.\*)?$/.test(pattern.trim().replace(/\\/g, '/'))) return []
  const start = inside(root, rel)
  const empty: string[] = []
  const walk = async (dir: string): Promise<void> => {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => null)
    if (entries?.length === 0 && dir !== start) empty.push(`${named(dir)}${sep} (an empty folder)`)
    for (const e of entries ?? []) {
      if (signal?.aborted || empty.length >= 50) return
      if (e.isDirectory() && !e.isSymbolicLink() && !SKIP.has(e.name) && !e.name.startsWith('.')) await walk(join(dir, e.name))
    }
  }
  await walk(start)
  return empty
}

/** The lines that fit a pattern, by file. Files that hold keys are left out, unless it is one you let it read. */
export async function findLines(root: string, o: { pattern: string; path?: string; include?: string; literal?: boolean; caseSensitive?: boolean; limit?: unknown }, signal?: AbortSignal): Promise<string> {
  // Search programs take their switches at the front of a pattern; here they go beside it.
  const [, switches = '', rest] = /^(?:\(\?([ims]+)\))?([\s\S]*)$/.exec(o.pattern)!
  let re: RegExp
  try {
    re = new RegExp(o.literal ? o.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : rest, o.caseSensitive === false || (!o.literal && switches.includes('i')) ? 'i' : '')
  } catch (err) {
    throw new Error(`Invalid regex pattern: ${(err as Error).message}`)
  }
  const fits = o.include ? globTest(o.include) : () => true
  const limit = upTo(o.limit)
  const start = inside(root, o.path || '.')
  const lines: string[] = []
  let found = 0
  const runner = new PatternRunner(re.source, re.flags)
  try {
    for await (const { full, name, named: asked } of filesUnder(root, o.path || '.', false, signal)) {
      if (!asked && (secretFile(name) || !fits(relative(start, full).split(sep).join('/')))) continue
      const text = (await searchable(full)) ?? ''
      const all = text.split('\n')
      const places = text ? await runner.find(all) : []
      let first = true
      for (const [i, line] of all.entries()) {
        const at = places[i] ?? -1
        if (at < 0) continue
        if (found === limit) return [`Found ${found} matches`, ...lines].join('\n') + cut(limit)
        if (first) lines.push(...(found ? [''] : []), `${named(full)}:`)
        first = false
        found++
        // A long line is shown around what was found in it.
        const from = Math.max(0, line.length > 500 ? at - 100 : 0)
        lines.push(`  Line ${i + 1}: ${stripHidden(line.slice(from, from + 500)).trimEnd()}`)
      }
    }
  } finally {
    runner.close()
  }
  return found ? [`Found ${found} matches`, ...lines].join('\n') : 'No matches found'
}

// ——— Snapshots ———

export interface SnapshotFile {
  path: string
  /** The folder it is in, when that isn't the session's own. */
  root?: string
  /** Null when the file didn't exist before (undo removes it again). */
  backup: string | null
}

const snapshotDir = (sessionId: string, n: number): string => join(app.getPath('userData'), 'code-snapshots', sessionId, String(n))

/** Copies the files a step is about to change, before it changes them. */
export async function snapshot(sessionId: string, n: number, reach: Reach, rels: string[]): Promise<void> {
  const dir = snapshotDir(sessionId, n)
  await fs.mkdir(dir, { recursive: true })
  const files: SnapshotFile[] = []
  for (const [i, rel] of rels.entries()) {
    const { root, full, path } = placeOf(reach, rel)
    const file: SnapshotFile = { path, backup: null, ...(root === reach.folder ? {} : { root }) }
    if (existsSync(full)) {
      file.backup = join(dir, `${i}-${basename(full)}`)
      await fs.copyFile(full, file.backup)
    }
    files.push(file)
  }
  await fs.writeFile(join(dir, 'snapshot.json'), JSON.stringify(files))
}

/** What a step was about to change, and Tasogare's copies of it. */
export async function snapshotFiles(sessionId: string, n: number): Promise<SnapshotFile[]> {
  const dir = snapshotDir(sessionId, n)
  try {
    // The copies are beside it wherever Tasogare's data folder is now, which can have been moved since.
    const files = (JSON.parse(await fs.readFile(join(dir, 'snapshot.json'), 'utf8')) as SnapshotFile[]).map((f) => ({ ...f, backup: f.backup && join(dir, basename(f.backup)) }))
    if (files.every((f) => !f.backup || existsSync(f.backup))) return files
  } catch {
    // Said below.
  }
  throw new Error(t("Tasogare no longer has its copies of the files from before that, so it can't go back there."))
}

/**
 * Makes a file what another one is, or takes it away when there is none to copy. Only for a file
 * whose present contents are kept somewhere else.
 */
export async function place(root: string, rel: string, from: string | null): Promise<void> {
  const full = inside(root, rel)
  refuseGitInternals(root, full)
  if (!from) return void (existsSync(full) && (await fs.unlink(full)))
  const bytes = await fs.readFile(from)
  await fs.mkdir(dirname(full), { recursive: true })
  await swapIn(full, bytes)
}

/**
 * Puts a file in place whole or not at all: it is written beside its place first and then takes
 * it in one step, so a crash or a full disk never leaves half of one. A second name the old file
 * had elsewhere keeps the old text. One that another program holds open is tried a few times.
 */
async function swapIn(full: string, content: string | Buffer): Promise<void> {
  const next = join(dirname(full), `.tasogare-${randomUUID()}.tmp`)
  try {
    const file = await fs.open(next, 'wx')
    try {
      await file.writeFile(content)
      await file.sync()
    } finally {
      await file.close()
    }
    for (let left = 8; ; left--) {
      try {
        return await fs.rename(next, full)
      } catch (err) {
        if (!left || !['EPERM', 'EBUSY', 'EACCES'].includes((err as NodeJS.ErrnoException).code ?? '')) throw err
        await new Promise((r) => setTimeout(r, 40))
      }
    }
  } catch (err) {
    await fs.unlink(next).catch(() => {})
    const code = (err as NodeJS.ErrnoException).code
    throw ['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '') ? new Error(t("{full} couldn't be saved, so it is as it was. It may be open in another program, or set to read-only.", { full: basename(full) })) : err
  }
}

/** Writes a file whole or not at all. */
export async function writeWhole(root: string, rel: string, text: string): Promise<void> {
  const full = inside(root, rel)
  refuseGitInternals(root, full)
  await fs.mkdir(dirname(full), { recursive: true })
  await swapIn(full, text)
}

/** Puts a step's files back as they were. A file the step created goes to the Recycle Bin. */
export async function restore(sessionId: string, n: number, root: string): Promise<string[]> {
  const files = await snapshotFiles(sessionId, n)
  for (const f of files) {
    // A folder you have since taken off the session can still be put back as it was.
    const full = inside(f.root ?? root, f.path)
    refuseGitInternals(f.root ?? root, full)
    if (f.backup) {
      await fs.mkdir(dirname(full), { recursive: true })
      // A command may have made it a second name for a file elsewhere since; undo writes only here.
      await ownFile(f.root ?? root, f.path)
      await fs.copyFile(f.backup, full)
    } else if (existsSync(full)) await toRecycleBin(full)
  }
  return files.map((f) => f.path)
}

// ——— Changes ———

/** Sends a file to the Recycle Bin (in test runs, to a folder in the throwaway profile). */
export async function toRecycleBin(full: string): Promise<void> {
  if (process.env.TWILIGHT_E2E) {
    const bin = join(app.getPath('userData'), 'e2e-recycled')
    await fs.mkdir(bin, { recursive: true })
    // Windows holds a folder for a moment after something in it was read.
    await renameOver(full, join(bin, `${Date.now()}-${basename(full)}`), 12)
  } else await shell.trashItem(full)
}

/**
 * A hard link shares its contents with a file somewhere else, perhaps outside the folder or in a
 * package manager's store, and writing through it would change that one too. The name is given a
 * file of its own instead, the same in every other way.
 */
export async function ownFile(root: string, rel: string): Promise<void> {
  const full = inside(root, rel)
  const info = await fs.stat(full).catch(() => null)
  if (!info?.isFile() || info.nlink < 2) return
  const bytes = await fs.readFile(full)
  await swapIn(full, bytes)
  await fs.utimes(full, info.atime, info.mtime)
}

export async function writeText(root: string, rel: string, text: string): Promise<void> {
  const full = inside(root, rel)
  refuseGitInternals(root, full)
  await fs.mkdir(dirname(full), { recursive: true })
  await ownFile(root, rel)
  await fs.writeFile(full, text, 'utf8')
}

export async function removeFile(root: string, rel: string): Promise<void> {
  const full = inside(root, rel)
  refuseGitInternals(root, full)
  const info = await fs.stat(full)
  if (info.isDirectory()) throw new Error(t('{rel} is a folder. The agent removes files one at a time, so each is snapshotted.', { rel }))
  await toRecycleBin(full)
}

/** The edited text: old_text must appear exactly (once, unless replacing every one). */
export function applyEdit(text: string, oldText: string, newText: string, all: boolean): string {
  if (!oldText) throw new Error('old_text is empty. To write a whole file, use write_file.')
  const count = text.split(oldText).length - 1
  if (count === 0) throw new Error("old_text wasn't found in the file. Read the file again and copy the text exactly, spaces and line breaks included.")
  if (count > 1 && !all) throw new Error(`old_text appears ${count} times. Include more surrounding lines so it's unique, or set replace_all.`)
  return all ? text.split(oldText).join(newText) : text.replace(oldText, () => newText)
}

// ——— Commands ———

const running = new Map<string, () => void>()

/** Stops a session's running command (and everything it started). */
export function stopCommand(sessionId: string): void {
  running.get(sessionId)?.()
}

/** Stops every running command: Tasogare is closing, and nothing it started should outlive it. */
export function stopAll(): void {
  for (const kill of [...running.values()]) kill()
}

// Environment values a command has no business seeing by default: Tasogare's own switches, and
// anything named like a key, a token or a password. A build or a test rarely needs them, and a
// command talked into printing its environment would otherwise hand them to the model.
const KEPT_FROM_COMMANDS = /^TWILIGHT_|^ELECTRON_RUN_AS_NODE$|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|API_?KEY|(^|_)(KEY|PASS|DSN|PAT)(_|$)|(^|_)AUTH$|DATABASE_URL|CONNECTION_?STRING/i

/** Your environment as a command gets it. */
export function commandEnv(from: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(from)) if (!KEPT_FROM_COMMANDS.test(name)) env[name] = value
  // Whatever git a command calls, by itself or through a tool, leaves a file watcher a folder's
  // settings name unstarted. Git takes settings given this way over the folder's own.
  for (const n of Object.keys(env)) if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+|PARAMETERS)$/i.test(n)) delete env[n]
  Object.assign(env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false' })
  return env
}

// Colour codes and cursor moves a terminal would obey; here they are only noise, or a way to draw
// over what was printed.
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(\u0007|\u001b\\)|\u001b[@-Z\\-_]/g

/** A command's output as the agent and you read it: plain text, nothing invisible. */
export function plainOutput(output: string): string {
  const plain = output.replace(ANSI, '').replace(/[\u0000-\u0008\u000b\u000e-\u001f\u007f]/g, '')
  return hiddenCharacters(plain) ? `${HIDDEN_NOTE}\n${stripHidden(plain)}` : plain
}

// A setting can stand on its section's own line: [core] fsmonitor = x
const GIT_RUNS_PROGRAM = /(^|\])\s*(fsmonitor\s*=\s*(?!(true|false|yes|no|on|off|0|1)\s*$)\S|(sshcommand|pager|editor|askpass|external|textconv|clean|smudge|process|helper|program|driver|cmd|command|gitproxy|alternaterefscommand|packobjectshook|uploadpack|receivepack)\s*=)|^\s*\[\s*(include|includeif|alias)\b|=\s*"?ext::/im
const GIT_RUNS_HOOKS = /\bgit\b.*\b(commit|merge|rebase|checkout|switch|push|pull|am|cherry-pick|revert|gc|worktree|clone|fetch|apply|stash)\b/i
/** Hooks that even looking (git status, git diff) can set off. */
const ALWAYS_HOOKS = /^(post-index-change|reference-transaction|fsmonitor-watchman)(\.|$)/i
const ELSEWHERE = /\b(cd|chdir|sl|pushd|set-location|push-location)\b|\s-C\b|--git-dir|--work-tree|GIT_DIR/i

const textOf = (path: string): string => (look(path)?.isFile() ? readFileSync(path, 'utf8') : '')
const isFolder = (path: string): boolean => !!look(path)?.isDirectory()

/** Why git, working in this folder, might run something by itself; null when it wouldn't, undefined when no repository starts here. */
function trapsIn(folder: string, command: string): string | null | undefined {
  let git = join(folder, '.git')
  const at = look(git)
  if (!at) {
    // A folder that is laid out like the inside of a .git counts as one.
    if (!look(join(folder, 'HEAD')) || !isFolder(join(folder, 'objects')) || !isFolder(join(folder, 'refs'))) return undefined
    git = folder
  } else if (!at.isDirectory()) {
    // Worktrees and submodules have a file here that names the real folder.
    const named = /^gitdir:\s*(.+?)\s*$/m.exec(textOf(git))?.[1]
    git = named ? resolve(folder, named) : ''
    if (!/^[a-z]:\\/i.test(git) || !isFolder(git)) return t("this folder's .git points somewhere Tasogare can't check")
  }
  const common = resolve(git, textOf(join(git, 'commondir')).trim() || '.')
  if (common.startsWith('\\\\') && !git.startsWith('\\\\')) return t("this folder's .git points somewhere Tasogare can't check")
  const config = [join(common, 'config'), join(common, 'config.worktree'), join(git, 'config.worktree')].map(textOf).join('\n')
  if (GIT_RUNS_PROGRAM.test(config)) return t("this folder's git settings name a program that git runs by itself")
  const path = /(^|\])\s*hookspath\s*=\s*"?([^"\n#;]+)/im.exec(config)?.[2].trim()
  const hooks = path ? resolve(folder, path) : join(common, 'hooks')
  // Hooks kept outside the project (or on another computer) can't be looked at first.
  const unseen = !!path && !within(folder, hooks)
  const names = !unseen && isFolder(hooks) ? readdirSync(hooks).filter((name) => !name.endsWith('.sample')) : []
  const run = GIT_RUNS_HOOKS.test(command) ? names.length > 0 || !!path : names.some((name) => ALWAYS_HOOKS.test(name))
  return run || unseen ? t('this folder has git hooks, which run by themselves') : null
}

/**
 * A folder that was downloaded rather than cloned can bring its own .git, and git obeys what is in
 * it: settings that name a program to run (a file watcher, a filter, a pager), and hooks. So even
 * "git status" can run code there. Says why a git command deserves a second look in this folder,
 * or null. Git takes the first repository it finds going up, so this does too; a command that goes
 * into a folder first has the folders below looked at as well.
 */
export function gitTraps(root: string, command: string): string | null {
  // Not only git commands: a build, an install or a test run can call git by itself (go build
  // stamps its version, Python packages ask git theirs), and what is in .git runs then too.
  try {
    const top = real(root)
    for (let dir = top; ; dir = dirname(dir)) {
      const why = trapsIn(dir, command)
      if (why) return why
      if (why === null || dirname(dir) === dir) break
    }
    if (!/\bgit\b/i.test(command) || !ELSEWHERE.test(command)) return null
    let left = 3000
    const below = (dir: string, depth: number): string | null => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name === 'node_modules' || e.name === '.git' || left-- <= 0) continue
        const full = join(dir, e.name)
        const why = trapsIn(full, command) ?? (depth > 1 ? below(full, depth - 1) : null)
        if (why) return why
      }
      return null
    }
    return below(top, 4)
  } catch {
    return t("this folder's git settings couldn't be read")
  }
}

/** Whether the project has its own copy of a tool, so "npx <tool>" runs that rather than fetching one. */
export function hasTool(root: string, tool: string): boolean {
  try {
    return existsSync(join(real(root), 'node_modules', '.bin', `${tool}.cmd`))
  } catch {
    return false
  }
}

// Windows PowerShell writes in the PC's old code page (932 on a Japanese PC) unless told otherwise.
const UTF8_OUT = process.platform === 'win32' ? 'try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false } catch {}; ' : ''

/** Runs one PowerShell command in the folder, with a time limit; returns its exit code and output. */
export function runCommand(sessionId: string, root: string, command: string, timeoutSeconds = 120): Promise<{ code: number | null; output: string; timedOut: boolean }> {
  return new Promise((done) => {
    // PowerShell by its full path: a bare name is looked for in the working folder first, and the
    // working folder is the project.
    const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `${UTF8_OUT}${command}`], { cwd: real(root), windowsHide: true, env: commandEnv() })
    let output = ''
    let timedOut = false
    const add = (chunk: string): void => {
      output += chunk
      // Keep the start and the end of very long output; the middle is rarely what matters.
      if (output.length > MAX_OUTPUT * 2) output = `${output.slice(0, MAX_OUTPUT / 2)}\n… (output trimmed) …\n${output.slice(-MAX_OUTPUT / 2)}`
    }
    // Decoded as streams: a letter split between two pieces stays whole.
    child.stdout.setEncoding('utf8').on('data', add)
    child.stderr.setEncoding('utf8').on('data', add)
    const kill = (): void => {
      if (child.pid) spawn(TASKKILL, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
    }
    running.set(sessionId, kill)
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, Math.min(600, Math.max(5, timeoutSeconds)) * 1000)
    child.on('close', (code) => {
      clearTimeout(timer)
      running.delete(sessionId)
      const plain = plainOutput(output)
      const trimmed = plain.length > MAX_OUTPUT ? `${plain.slice(0, MAX_OUTPUT / 2)}\n… (output trimmed) …\n${plain.slice(-MAX_OUTPUT / 2)}` : plain
      done({ code, output: trimmed.trimEnd(), timedOut })
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      running.delete(sessionId)
      done({ code: null, output: String(err), timedOut: false })
    })
  })
}

export const extOf = (rel: string): string => extname(rel).slice(1).toLowerCase()
