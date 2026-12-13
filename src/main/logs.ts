import { app, safeStorage, shell } from 'electron'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { kvGet, kvSet } from './db'
import { because, note, Problem } from './problems'

// Request logs: every chat turn and writing-tool run is added to a daily file (logs/2026-10-28.tlog)
// as a safety net: the prompt, the reply and what produced it. Files are only ever added to; API
// keys are never written.
//
// Each entry is a line of its own, encrypted with AES-256-GCM, so a file can be added to without
// reading it and a damaged line costs only itself. The key is kept in the database under
// Windows' protection for this account (as API keys are), so the files can be read by Tasogare
// here and by no one who only has the files. Without that protection nothing is written at all.

export function logsFolder(): string {
  return join(app.getPath('userData'), 'logs')
}

export function loggingEnabled(): boolean {
  return kvGet<boolean>('requestLogs') ?? true
}

/** Whether logs can be kept encrypted on this PC. */
export function canEncrypt(): boolean {
  return safeStorage.isEncryptionAvailable()
}

const KEY = 'requestLogs.key'
const LABEL = Buffer.from('tasogare-request-log-1')
const PLAIN = /^(\d{4}-\d{2}-\d{2})\.jsonl$/
const SEALED = /^(\d{4}-\d{2}-\d{2})\.tlog$/

let key: Buffer | null = null
function logKey(): Buffer | null {
  if (key) return key
  if (!canEncrypt()) return null
  const stored = kvGet<string>(KEY)
  if (stored) {
    try {
      key = Buffer.from(safeStorage.decryptString(Buffer.from(stored, 'base64')), 'base64')
    } catch {
      // Protected for another Windows account or another PC: these logs can't be read here, and
      // new ones mustn't be written with a key that can't be found again.
      return null
    }
  } else {
    key = randomBytes(32)
    kvSet(KEY, safeStorage.encryptString(key.toString('base64')).toString('base64'))
  }
  return key
}

function seal(k: Buffer, text: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', k, iv)
  cipher.setAAD(LABEL)
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return Buffer.concat([iv, data, cipher.getAuthTag()]).toString('base64')
}

function open(k: Buffer, line: string): string | null {
  try {
    const raw = Buffer.from(line, 'base64')
    if (raw.length < 29) return null
    const decipher = createDecipheriv('aes-256-gcm', k, raw.subarray(0, 12))
    decipher.setAAD(LABEL)
    decipher.setAuthTag(raw.subarray(raw.length - 16))
    return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

const dayOf = (now: Date): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

let queue: Promise<unknown> = Promise.resolve()
/** Every write and every change to the folder goes in turn, so lines never interleave (split compare). */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job)
  queue = run.catch(() => undefined)
  return run
}

export function appendLog(entry: Record<string, unknown>): void {
  if (!loggingEnabled()) return
  const k = logKey()
  if (!k) return
  const now = new Date()
  const line = seal(k, JSON.stringify({ time: now.toISOString(), ...entry })) + '\n'
  void inTurn(async () => {
    await fs.mkdir(logsFolder(), { recursive: true })
    await fs.appendFile(join(logsFolder(), `${dayOf(now)}.tlog`), line, 'utf8')
  }).catch((err) => {
    note(__HERE__, Problem.LogWrite, because(err))
    console.error('Request log write failed:', err)
  })
}

/**
 * Logs written before they were encrypted are encrypted in place: each day's lines are added to
 * its encrypted file, read back, and only then is the plain file put in the Recycle Bin.
 * Returns how many files were done.
 */
export function sealOldLogs(): Promise<number> {
  return inTurn(async () => {
    const k = logKey()
    if (!k) return 0
    const names = await fs.readdir(logsFolder()).catch(() => [] as string[])
    let done = 0
    for (const name of names) {
      const day = PLAIN.exec(name)?.[1]
      if (!day) continue
      const plainPath = join(logsFolder(), name)
      const lines = (await fs.readFile(plainPath, 'utf8')).split('\n').filter((l) => l.trim())
      const sealedPath = join(logsFolder(), `${day}.tlog`)
      const had = await fs.readFile(sealedPath, 'utf8').catch(() => '')
      // The old lines come first, as they were written first.
      const next = lines.map((l) => seal(k, l)).join('\n') + (lines.length ? '\n' : '') + had
      const temp = `${sealedPath}.new`
      await fs.writeFile(temp, next, 'utf8')
      const back = (await fs.readFile(temp, 'utf8')).split('\n').filter(Boolean)
      if (back.length < lines.length || lines.some((l, i) => open(k, back[i]) !== l)) {
        await fs.rm(temp, { force: true })
        continue
      }
      await fs.rename(temp, sealedPath)
      await shell.trashItem(plainPath).catch(() => fs.rm(plainPath, { force: true }))
      done++
    }
    return done
  })
}

export interface LogDay {
  day: string
  entries: number
}

/** The days there are logs for, newest first. */
export async function listLogDays(): Promise<LogDay[]> {
  const names = await fs.readdir(logsFolder()).catch(() => [] as string[])
  const days: LogDay[] = []
  for (const name of names) {
    const day = SEALED.exec(name)?.[1]
    if (!day) continue
    const text = await fs.readFile(join(logsFolder(), name), 'utf8')
    days.push({ day, entries: text.split('\n').filter(Boolean).length })
  }
  return days.sort((a, b) => b.day.localeCompare(a.day))
}

export type LogEntry = Record<string, unknown> & { time?: string }

/** One day's entries, oldest first, and how many lines couldn't be read (damaged, or another key's). */
export async function readLogDay(day: string): Promise<{ entries: LogEntry[]; unreadable: number }> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { entries: [], unreadable: 0 }
  const k = logKey()
  const text = await fs.readFile(join(logsFolder(), `${day}.tlog`), 'utf8').catch(() => '')
  const entries: LogEntry[] = []
  let unreadable = 0
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    const plain = k ? open(k, line.trim()) : null
    try {
      if (plain === null) throw new Error('unreadable')
      entries.push(JSON.parse(plain) as LogEntry)
    } catch {
      unreadable++
    }
  }
  return { entries, unreadable }
}

export type LogRange = 'hour' | 'day' | 'week' | 'month' | 'year' | 'all'
const SPAN: Record<Exclude<LogRange, 'all'>, number> = { hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000, year: 365 * 86_400_000 }

/** The entries from the last hour, day, week, month or year, or all of them, oldest first. */
export async function logsSince(range: LogRange, now = Date.now()): Promise<LogEntry[]> {
  const since = range === 'all' ? 0 : now - SPAN[range]
  // A day's file can hold entries from a little before local midnight's date in UTC, so one
  // more day is looked at and the times decide.
  const first = range === 'all' ? '' : dayOf(new Date(since - 86_400_000))
  const days = (await listLogDays()).filter((d) => d.day >= first).reverse()
  const out: LogEntry[] = []
  for (const d of days) {
    for (const e of (await readLogDay(d.day)).entries) {
      const t = typeof e.time === 'string' ? Date.parse(e.time) : NaN
      if (range === 'all' || (t >= since && t <= now)) out.push(e)
    }
  }
  return out
}

/** Entries as plain text a person can read: one block each, with its time and what it was. */
export function readableLogs(entries: LogEntry[]): string {
  const LONG = ['system', 'prompt', 'request', 'instruction', 'passage', 'response']
  return entries
    .map((e) => {
      const when = typeof e.time === 'string' ? new Date(e.time).toLocaleString() : ''
      const head = [when, e.kind, e.model].filter((x) => typeof x === 'string' && x).join(' · ')
      const short = Object.entries(e)
        .filter(([k, v]) => !['time', 'kind', 'model', ...LONG].includes(k) && v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
      const long = LONG.filter((k) => typeof e[k] === 'string' && e[k]).map((k) => `--- ${k} ---\n${String(e[k])}`)
      return [`=== ${head} ===`, ...short, ...long].join('\n')
    })
    .join('\n\n')
}
