import { app } from 'electron'
import { closeSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { release, uptime } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import type { ProblemLog, ShownProblem } from '@shared/problems'
import { APP, Problem, PROBLEMS } from './problemList'
import { again, key, t } from '@shared/words'
import { FILES } from './sourceFiles'

// The problem log of the 生活 Suite: what went wrong, where and when, without anything private. The
// same as the one in the suite's Rust apps (problems.rs), with the same file; what can go wrong in
// Tasogare is in problemList.ts.
//
// It holds no text from outside the source code, and can't. `note` takes a place in the code, a
// problem (one of a fixed list, its words written in the source) and a detail (a number of a known
// kind). Nothing in JavaScript keeps a text out by itself, so `add`, the one way in, looks at what it
// was really given: a known code and whole numbers, or nothing is written. So no name, path, error
// message, or anything typed or answered can be logged by mistake. A crash keeps only the source
// file and line, never its message: those can quote what they tripped over.
//
// - Everything is in one folder of its own: `problems.txt` (the list, plain text), `problems.tmp` (the
//   same, for a moment, while it is saved) and `open.txt` (there while Tasogare runs and records, so
//   a crash is noticed at the next start). No other file is ever written or deleted.
// - At most 200 entries. The same problem at the same place on the same day is one entry. Those older
//   than 30 days go when Tasogare starts or shows the list.
// - Nothing is sent anywhere. Reading the file back accepts only our own words, file names and kinds
//   of numbers, so someone who changes the file can't put words in the report.
// - The log may never cause trouble itself: whatever fails in here is ignored.
//
// What to watch: a number can be private too. Never pass one that was typed, or that says something
// about what the person has. Where even the kind of problem would tell, don't note it at all.

export { Problem } from './problemList'

export const KEEP = 200
export const DAYS = 30
/** New entries one run may add in a day, so that a problem that keeps changing can't push out all the others. Crashes always get in. */
export const NEW_PER_DAY = 60
/** Far more than 200 entries need. A bigger file isn't ours. */
export const MAX_FILE = 256 << 10
const OFF = key('Recording is off.')
/** The file's first line, which tells it's ours. Don't change it: an "off" in an older file would be read past. */
export const HEAD = key('Problem log of the Seikatsu Suite')
/** How an error number of the system is written. */
export const SYSTEM = key('Windows error')
/** A place is a file's number in FILES times this, plus the line. */
export const PER_FILE = 1_000_000

const isVersion = (s: string): boolean => /^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$/.test(s)
export const VERSION: string = isVersion(app.getVersion()) ? app.getVersion() : '0.0.0'

/** A whole number from `low` to `high`, and really a number. */
const whole = (n: unknown, low: number, high: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= low && n <= high

// ——— The one thing an entry can say besides its problem: a number of a known kind ———

export type Detail = readonly [kind: number, a: number, b: number]
const KIND = { none: 0, system: 1, web: 2, files: 3, page: 4 } as const

export const NONE: Detail = [KIND.none, 0, 0]
/** The system's own number for what went wrong (5: not allowed, 112: the disk is full), or a program's exit code. */
export const system = (n: number): Detail => [KIND.system, whole(n, 2 ** 31, 2 ** 32 - 1) ? n - 2 ** 32 : n, 0]
/** A website's answer (404, 503). */
export const web = (n: number): Detail => [KIND.web, n, 0]
export const isWeb = (d: Detail): boolean => d[0] === KIND.web
/** How many files it was about. */
export const files = (n: number): Detail => [KIND.files, n, 0]
/** Line and column in the window's own code. */
export const page = (line: number, column: number): Detail => [KIND.page, line, column]

function sound(kind: unknown, a: unknown, b: unknown): boolean {
  switch (kind) {
    case KIND.none:
      return a === 0 && b === 0
    case KIND.system:
      return whole(a, -(2 ** 31), 2 ** 31 - 1) && b === 0
    case KIND.web:
      return whole(a, 100, 599) && b === 0
    case KIND.files:
      return whole(a, 0, 2 ** 32 - 1) && b === 0
    case KIND.page:
      return whole(a, 0, 999_999_999) && whole(b, 0, 999_999_999)
    default:
      return false
  }
}

export function detailText([kind, a, b]: Detail): string {
  switch (kind) {
    case KIND.system:
      return `${SYSTEM} ${a}`
    case KIND.web:
      return `web answer ${a}`
    case KIND.files:
      return `files: ${a}`
    case KIND.page:
      return `page ${a}:${b}`
    default:
      return '-'
  }
}

export function readDetail(s: string): Detail | null {
  let d: Detail = NONE
  if (s !== '-') {
    const m = /^(?:Windows error (-?[0-9]{1,10})|web answer ([0-9]{3})|files: ([0-9]{1,10})|page ([0-9]{1,9}):([0-9]{1,9}))$/.exec(s)
    if (!m) return null
    if (m[1]) d = [KIND.system, Number(m[1]), 0]
    else if (m[2]) d = [KIND.web, Number(m[2]), 0]
    else if (m[3]) d = [KIND.files, Number(m[3]), 0]
    else d = [KIND.page, Number(m[4]), Number(m[5])]
  }
  // Written the way we write it ("05" is a number too).
  return sound(...d) && detailText(d) === s ? d : null
}

// Windows' numbers for what Node says in words. Only a word that is in here counts, and only its number is kept.
const NUMBERS = new Map<unknown, number>(
  Object.entries({
    ENOENT: 2, EMFILE: 4, EACCES: 5, EPERM: 5, EXDEV: 17, EROFS: 19, EBUSY: 32, EINVAL: 87, ENOSPC: 112, ENOTEMPTY: 145, EEXIST: 183, ENAMETOOLONG: 206, EFBIG: 223, ENOTDIR: 267, EIO: 1117,
    EADDRINUSE: 10048, ENETUNREACH: 10051, ECONNABORTED: 10053, ECONNRESET: 10054, EPIPE: 10054, UND_ERR_SOCKET: 10054, ETIMEDOUT: 10060, UND_ERR_CONNECT_TIMEOUT: 10060, UND_ERR_HEADERS_TIMEOUT: 10060,
    UND_ERR_BODY_TIMEOUT: 10060, ECONNREFUSED: 10061, EHOSTUNREACH: 10065, ENOTFOUND: 11001, EAI_AGAIN: 11002
  })
)

/** What a website answered, for errors that were made from such an answer. */
const answers = new WeakMap<Error, number>()

/** An error for the person to read, that also knows the web answer it came from: the log takes only that number. */
export function webError(status: number, message: string): Error {
  const err = new Error(message)
  answers.set(err, status)
  return err
}

/**
 * Tasogare didn't begin, and says why: no key, no model chosen, signed out. An answer for the person,
 * not something that went wrong, so it's never in the list.
 */
export class NotSent extends Error {}

/** An error's number, or what caused it: never its text, which can hold a file's name or quote a prompt. */
export function because(err: unknown): Detail {
  try {
    let e = err as { status?: unknown; code?: unknown; exitCode?: unknown; name?: unknown; cause?: unknown } | null | undefined
    for (let depth = 0; depth < 5 && typeof e === 'object' && e !== null; depth++, e = e.cause as typeof e) {
      const status = answers.get(e as Error) ?? e.status
      if (whole(status, 100, 599)) return web(status)
      const n = NUMBERS.get(e.code)
      if (n !== undefined) return system(n)
      if (whole(e.exitCode, -(2 ** 31), 2 ** 32 - 1)) return system(e.exitCode)
      if (e.name === 'TimeoutError') return system(10060)
    }
  } catch {
    // An odd error gives no number.
  }
  return NONE
}

// ——— Times ———

/** A local time, to the minute: year, month, day, hour, minute. */
export type When = readonly [y: number, m: number, d: number, h: number, min: number]

export const whenText = ([y, m, d, h, min]: When): string => {
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${String(y).padStart(4, '0')}-${two(m)}-${two(d)} ${two(h)}:${two(min)}`
}

export function readWhen(s: string): When | null {
  const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2}) ([0-9]{2}):([0-9]{2})$/.exec(s)
  if (!m) return null
  const w: When = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])]
  return w[1] >= 1 && w[1] <= 12 && w[2] >= 1 && w[2] <= 31 && w[3] < 24 && w[4] < 60 ? w : null
}

/** Days since a fixed day long ago. */
export const dayOf = ([y, m, d]: When): number => Math.round(new Date(0).setUTCFullYear(y, m - 1, d) / 86_400_000)

export function now(): When {
  const t = new Date()
  return [t.getFullYear(), t.getMonth() + 1, t.getDate(), t.getHours(), t.getMinutes()]
}

/** When this PC was last started, in seconds since 1970 (a few seconds either way). */
export const boot = (): number => Math.max(0, Math.floor(Date.now() / 1000) - Math.floor(uptime()))

// ——— Entries ———

export interface Entry {
  when: When
  version: string
  problem: number
  detail: Detail
  /** Source file and line. */
  spot: string
  times: number
  /** How many of them in this run. */
  run: number
}

const OTHER = 'other-code 0'
const WORDS = new Map<number, readonly [place: string, what: string, fix: string]>(Object.values(PROBLEMS).map(([code, place, what, fix]) => [code, [place, what, fix]]))
const wordsOf = (problem: number): readonly [place: string, what: string, fix: string] => WORDS.get(problem)!

/**
 * "chat.ts 120", for Tasogare's own source files. Anything else is "other-code 0": which part it is
 * built from failed, even only its line, can tell what was being opened.
 */
export const spotOf = (file: unknown, line: unknown): string => (whole(file, 0, FILES.length - 1) && whole(line, 1, PER_FILE - 1) ? `${FILES[file]} ${line}` : OTHER)
/** The same for a place as the build writes it. */
const spotAt = (at: number): string => spotOf(Math.floor(at / PER_FILE), at % PER_FILE)

export function entryLine(e: Entry): string {
  const [place, what] = wordsOf(e.problem)
  return `${whenText(e.when)} | ${APP} ${e.version} | ${place} | ${what} | code ${e.problem} | ${detailText(e.detail)} | ${e.spot} | ${e.times}x`
}

/**
 * Only a line as `entryLine` writes it. Anything else in the file is dropped, so the words the page
 * shows and copies are always ours, whoever changed the file.
 */
export function readEntry(line: string): Entry | null {
  const p = line.split(' | ')
  if (p.length !== 8) return null
  const when = readWhen(p[0])
  const version = p[1].startsWith(`${APP} `) ? p[1].slice(APP.length + 1) : ''
  const code = /^code ([1-9][0-9]{0,4})$/.exec(p[4])
  const detail = readDetail(p[5])
  const at = /^([^ ]+) (0|[1-9][0-9]{0,5})$/.exec(p[6])
  const times = /^([1-9][0-9]{0,9})x$/.exec(p[7])
  if (!when || !isVersion(version) || !code || !WORDS.has(Number(code[1])) || !detail || !at || !times || Number(times[1]) >= 2 ** 32) return null
  // An entry of an older version may be worded differently, so the words aren't compared; they aren't
  // kept either: what is shown comes from this version's list. A source file renamed since then
  // becomes "other-code", like anything that never was one.
  return { when, version, problem: Number(code[1]), detail, spot: spotOf(FILES.indexOf(at[1]), Number(at[2])), times: Number(times[1]), run: 0 }
}

// ——— The list and its file ———

/** Does it, and says whether it worked. */
function works(job: () => unknown): boolean {
  try {
    job()
    return true
  } catch {
    return false
  }
}
function textOf(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}
/** Deleted, or never there. */
function gone(file: string): boolean {
  try {
    unlinkSync(file)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT'
  }
}
/** A file of ours is a real file of a sane size. Null when there is none, false when it is anything else. */
function plain(file: string, most: number): boolean | null {
  try {
    const m = lstatSync(file)
    return m.isFile() && m.size <= most
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? null : false
  }
}
function write(file: string, flag: 'wx' | 'r+', text: string): void {
  const f = openSync(file, flag)
  try {
    if (flag === 'r+') ftruncateSync(f, 0)
    writeFileSync(f, text)
    fsyncSync(f)
  } finally {
    closeSync(f)
  }
}
const linesOf = (text: string): string[] => text.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))

export class Log {
  on = true
  list: Entry[] = []
  /** New entries of this run on `day`. */
  added = 0
  day = 0
  /** The list holds something the file doesn't yet. */
  unsaved = false
  /** There is a file that couldn't be read, so `on` is a guess. */
  unread = false

  constructor(readonly dir: string) {}

  static load(dir: string): Log {
    const log = new Log(dir)
    log.read()
    return log
  }
  private read(): void {
    this.on = true
    this.list = []
    this.added = 0
    this.unread = false
    this.unsaved = false
    if (!this.ours()) {
      this.on = false
      return
    }
    gone(this.tmp)
    const there = plain(this.file, MAX_FILE)
    if (there === null) return
    const text = there ? textOf(this.file) : null
    const lines = text === null ? [] : linesOf(text)
    // There's a file, but it can't be read or isn't ours. It may have said that recording is off, so
    // it is, until someone turns it on.
    if (lines[0] !== HEAD) {
      this.on = false
      this.unread = true
      return
    }
    this.on = !lines.slice(0, 4).includes(OFF)
    if (this.on) this.list = lines.map(readEntry).filter((e) => e !== null)
    this.tidy(now())
    // What is too old, or isn't ours, leaves the disk too.
    if (text !== this.text()) this.save()
  }
  get file(): string {
    return join(this.dir, 'problems.txt')
  }
  get tmp(): string {
    return join(this.dir, 'problems.tmp')
  }
  get marker(): string {
    return join(this.dir, 'open.txt')
  }
  /**
   * The folder is a real one (or not there yet), not a link to somewhere else. Node takes a link made
   * with a drive's own name (Volume{…}) for a folder, so where it really is has to agree too.
   */
  ours(): boolean {
    try {
      if (!lstatSync(this.dir).isDirectory()) return false
      const real = (path: string): string => realpathSync.native(path).toLowerCase()
      return real(this.dir) === join(real(dirname(this.dir)), basename(this.dir).toLowerCase())
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'ENOENT'
    }
  }
  /** Forgets what is old (or from a future the clock has since left), and all but the newest 200. True if something went. */
  tidy(at: When): boolean {
    const today = dayOf(at)
    const before = this.list.length
    this.list = this.list.filter((e) => today - dayOf(e.when) >= -1 && today - dayOf(e.when) <= DAYS).slice(-KEEP)
    return this.list.length !== before
  }
  text(): string {
    const head = [HEAD, t('No names of your files or folders, and nothing you typed. {APP} never sends this anywhere.', { APP }), ...(this.on ? [] : [OFF]), '']
    return [...head, ...this.list.map(entryLine)].map((l) => `${l}\r\n`).join('')
  }
  /** The whole file anew, beside the old one and then in its place. A link put there by someone is replaced, never followed. */
  save(): boolean {
    if (!this.ours()) return false
    works(() => mkdirSync(this.dir, { recursive: true }))
    gone(this.tmp)
    const done = works(() => {
      write(this.tmp, 'wx', this.text())
      renameSync(this.tmp, this.file)
    })
    if (!done) gone(this.tmp)
    this.unsaved = !done
    return done
  }
  /** For when the old text has to go: another program may have the file open in a way that doesn't let it be replaced, only written over. */
  private overwrite(): boolean {
    return (
      this.ours() &&
      plain(this.file, MAX_FILE) === true &&
      works(() => {
        if (!readFileSync(this.file).subarray(0, HEAD.length).equals(Buffer.from(HEAD))) throw new Error(t('Not ours'))
        write(this.file, 'r+', this.text())
      })
    )
  }
  /** Forgets everything. False, with the list as it was, if the file couldn't be emptied. */
  clear(): boolean {
    if (!this.ours() || !gone(this.tmp)) return false
    const old = this.list
    this.list = []
    // A file marked read-only can't be replaced, but it can be deleted.
    const done = (this.on ? gone(this.file) : this.save() || (gone(this.file) && this.save())) || this.overwrite()
    if (done) {
      this.added = 0
      this.unread = false
    } else this.list = old
    this.unsaved = !done
    return done
  }
  /** On or off. Either way it starts empty. False, with all as it was, if the file couldn't be changed. */
  turn(on: boolean): boolean {
    if (this.on === on && !this.unread) return true
    const was = this.on
    this.on = on
    if (!this.clear()) {
      this.on = was
      return false
    }
    this.opened()
    return true
  }
  /** For the page: what is true now. The file may be readable by now, if it wasn't at the start. */
  look(): void {
    if (this.unread) {
      this.read()
      this.opened()
    }
    if (this.tidy(now())) this.save()
  }
  /**
   * The one way into the list. What it is given is looked at, not trusted: anything but a known code
   * and whole numbers in their range is refused, and nothing is written. False then.
   */
  add(problem: unknown, kind: unknown, a: unknown, b: unknown, at: unknown, when: When = now()): boolean {
    if (typeof problem !== 'number' || !WORDS.has(problem) || !sound(kind, a, b) || !whole(at, 0, FILES.length * PER_FILE)) return false
    if (!this.on) return true
    const detail = [kind, a, b] as unknown as Detail
    const spot = spotAt(at)
    const i = this.list.findIndex(
      (e) => e.problem === problem && e.detail.every((n, k) => n === detail[k]) && e.spot === spot && e.version === VERSION && dayOf(e.when) === dayOf(when)
    )
    if (i >= 0) {
      const [e] = this.list.splice(i, 1)
      e.times = Math.min(e.times + 1, 2 ** 32 - 1)
      e.run++
      e.when = when
      this.list.push(e)
      this.unsaved = true
      // Something failing every second mustn't write every second. `closed` writes the rest.
      if (Number.isInteger(Math.log2(e.run))) this.save()
      return true
    }
    if (this.day !== dayOf(when)) {
      this.day = dayOf(when)
      this.added = 0
    }
    if (this.added >= NEW_PER_DAY && problem !== Problem.Crash && problem !== Problem.ClosedUnexpectedly) return true
    this.added++
    this.list.push({ when, version: VERSION, problem, detail, spot, times: 1, run: 1 })
    this.tidy(when)
    this.save()
    return true
  }
  /**
   * Leaves the sign that Tasogare is open. Says whether the last run left its own behind: it ended
   * without closing, and not because the PC was switched off or restarted.
   */
  opened(): boolean {
    if (!this.ours()) return false
    const started = boot()
    const sign = plain(this.marker, 31) ? (textOf(this.marker)?.trim() ?? '') : ''
    gone(this.marker)
    if (this.on) {
      works(() => mkdirSync(this.dir, { recursive: true }))
      works(() => write(this.marker, 'wx', String(started)))
    }
    return this.on && /^[0-9]{1,15}$/.test(sign) && Math.abs(Number(sign) - started) < 60
  }
  closed(): void {
    if (!this.ours()) return
    if (this.on && this.unsaved) this.save()
    // Another program may have it open so that it can't go. Then it says so instead, if it's ours. Where
    // neither works, it's tried for a second: backup tools and antivirus let go soon.
    for (let tries = 0; tries < 10 && !gone(this.marker); tries++) {
      if (plain(this.marker, 31) && /^[0-9]{1,15}$/.test(textOf(this.marker)?.trim() ?? '') && works(() => write(this.marker, 'r+', 'closed'))) break
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}

// ——— For the rest of Tasogare ———

let log: Log | null = null
let watching = false
let crashed = false

/**
 * Call once, as Tasogare starts, with a folder of its own that nothing else uses. From here on
 * crashes are noted too. True if the last run ended without closing.
 *
 * Only one running copy may use the folder: two would undo each other's list, and one would take the
 * other for a crash.
 */
export function start(dir: string): boolean {
  try {
    log = Log.load(dir)
    crashed = log.opened()
    if (crashed) note(__HERE__, Problem.ClosedUnexpectedly)
    if (!watching) {
      watching = true
      // Only looks on: Electron shows its own message for these, as before.
      process.on('uncaughtExceptionMonitor', (err) => noteCrash(err))
      process.on('unhandledRejection', (reason) => {
        // Something that was stopped isn't a crash.
        if (!(reason instanceof Error && reason.name === 'AbortError')) noteCrash(reason)
        // What Node writes for itself when nobody listens.
        console.error('Unhandled rejection:', reason)
      })
      // Comes last whichever way Tasogare closes, also by app.exit.
      process.on('exit', finish)
    }
  } catch {
    // A log that can't start isn't worth a start that fails.
  }
  return crashed
}

/** Call when Windows signs out or shuts down; every other way out is seen to here. */
export function finish(): void {
  works(() => log?.closed())
}

/** Whether the last run ended without closing, told once. */
export function takeCrashed(): boolean {
  const was = crashed
  crashed = false
  return was
}

/**
 * Notes a problem. `at` is always `__HERE__`, the place it is written. False if it was given
 * anything but whole numbers it knows: then nothing is kept.
 */
export function note(at: number, problem: number, detail: Detail = NONE): boolean {
  try {
    if (!log || !Array.isArray(detail) || detail.length !== 3) return false
    return log.add(problem, detail[0], detail[1], detail[2], at)
  } catch {
    return false
  }
}

/** Something that failed inside Tasogare: where, never the message. */
export const noteCrash = (err: unknown): boolean => note(placeOf(err), Problem.Crash)

/** A mistake in Tasogare's own code. With a code or a cause it's Node's answer to something it was given. */
export const isMistake = (err: unknown): boolean => (err instanceof TypeError || err instanceof RangeError || err instanceof ReferenceError) && !('code' in err) && !err.cause

/**
 * What went wrong while the window asked for something: a mistake in Tasogare's own code, or its
 * database. Anything else is an answer for the person, and is noted where it happens if at all.
 */
export function noteMistake(err: unknown): void {
  works(() => {
    if (!(err instanceof Error)) return
    if (err.name === 'SqliteError') note(placeOf(err) || __HERE__, Problem.DataSave)
    else if (isMistake(err)) noteCrash(err)
  })
}

// ——— Where an error started ———

/** For each built file, its lines' [column, place, column, place …] (electron.vite.places.ts). */
let places: Record<string, number[][]> | null = null

/** A place in a built file as one in the source, or 0. */
export function sourceOf(file: string, line: number, column: number): number {
  places ??= JSON.parse(readFileSync(join(__dirname, 'places.json'), 'utf8')) as Record<string, number[][]>
  const marks = Object.hasOwn(places, file) ? places[file][line - 1] : undefined
  let at = -1
  for (let i = 0; marks && i < marks.length && marks[i] < column; i += 2) at = marks[i + 1]
  return at
}

/**
 * Where an error started, from its stack: the first place in Tasogare's own source. The text in
 * front is cut off first, and only places in its own built files count.
 */
export function placeOf(err: unknown): number {
  const other = 0
  try {
    if (!(err instanceof Error) || typeof err.stack !== 'string' || !err.message) return other
    const at = err.stack.indexOf(err.message)
    // Not there, or not all of it: it can't be told where the text ends and the places begin.
    if (at < 0 || err.stack[at + err.message.length] !== '\n') return other
    const home = __dirname + sep
    for (const call of err.stack.slice(at + err.message.length).split('\n').slice(1)) {
      const begins = call.indexOf(home)
      const m = /^\s+at /.test(call) && begins > 0 ? /^([\w.-]+\.js):([0-9]{1,7}):([0-9]{1,9})\)?$/.exec(call.slice(begins + home.length)) : null
      const place = m ? sourceOf(m[1], Number(m[2]), Number(m[3])) : -1
      if (place > 0) return place
    }
  } catch {
    // No place is an answer too.
  }
  return other
}

// ——— For the page ———

/** The newest first. */
function shown(): ShownProblem[] {
  if (!log) return []
  log.look()
  return log.list
    .map((e) => {
      const [place, what, fix] = wordsOf(e.problem)
      return { when: whenText(e.when), version: e.version, place, what, fix, code: e.problem, detail: e.detail[0] === KIND.none ? '' : detailText(e.detail), spot: e.spot, times: e.times }
    })
    .reverse()
}

const DETAILS = [key('Windows error {code}'), key('web answer {code}'), key('files: {count}'), key('page {place}')]

/** Windows' version number, the same on millions of PCs. */
const windows = (): string => /^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,6}$/.exec(release())?.[0] ?? ''

function reportOf(list: ShownProblem[]): string {
  let s = `${APP} ${VERSION}, Windows ${windows()}\n`
  for (const e of list) s += `\n${e.when}  ${APP} ${e.version}\n${e.place}: ${e.what}\ncode ${e.code}, ${e.detail && `${e.detail}, `}${e.spot}${e.times > 1 ? `, ${e.times} times` : ''}\n`
  return s
}

/** The page is in your language. The report stays in English, for whoever helps you with it. */
export function view(): ProblemLog {
  const list = shown()
  return { app: APP, on: isOn(), list: list.map((e) => ({ ...e, place: t(e.place), what: t(e.what), fix: t(e.fix), detail: again(e.detail, DETAILS) })), report: reportOf(list) }
}

/** Forgets everything. False if the file couldn't be emptied: say so. */
export const clear = (): boolean => !!log?.clear()
export const isOn = (): boolean => !!log?.on
/** Off also forgets everything, and keeps nothing from then on. False if the file couldn't be changed, and then nothing is: say so. */
export const setOn = (on: boolean): boolean => !!log?.turn(on === true)

/** How long each line of the window's own code is, by its number (each file begins at its own thousand). */
let windowLines: Map<number, number> | null = null
function inWindow(line: number, column: number): boolean {
  if (!windowLines) {
    const lines = new Map<number, number>()
    works(() => {
      const dir = join(__dirname, '../renderer/assets')
      for (const file of readdirSync(dir).filter((f) => f.endsWith('.js')))
        readFileSync(join(dir, file), 'utf8')
          .split('\n')
          .forEach((text, i) => text && lines.set(i + 1, Math.max(text.length, lines.get(i + 1) ?? 0)))
    })
    windowLines = lines
  }
  return column > 0 && column <= (windowLines.get(line) ?? 0)
}

/** A day's. Plenty to see what's wrong; a page that fails on every frame mustn't fill the list, nor keep out that the whole of it failed. */
const PARTS = 40
const WHOLES = 10
const fromPage = { day: 0, parts: 0, wholes: 0 }
/**
 * An error in the window, as it hands it over: the whole of it or a part, and a line and column in its
 * own code. Numbers that are no place in that code are left out, so they can't stand for anything else.
 */
export function notePage(everything: unknown, line: unknown, column: unknown): boolean {
  if (typeof everything !== 'boolean' || !sound(KIND.page, line, column)) return false
  const today = dayOf(now())
  if (fromPage.day !== today) Object.assign(fromPage, { day: today, parts: 0, wholes: 0 })
  if (everything ? fromPage.wholes >= WHOLES : fromPage.parts >= PARTS) return false
  const known = inWindow(line as number, column as number)
  const taken = note(__HERE__, everything ? Problem.Screen : Problem.Page, known ? page(line as number, column as number) : page(0, 0))
  if (taken) fromPage[everything ? 'wholes' : 'parts']++
  return taken
}
/** The suite looks at more of them than a run would have. */
export function useTestPage(): void {
  if (process.env.TWILIGHT_E2E) fromPage.parts = fromPage.wholes = 0
}
