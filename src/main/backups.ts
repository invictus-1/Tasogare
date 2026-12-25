import { app, BrowserWindow, dialog } from 'electron'
import { cpSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { McpServer } from '@shared/mcp'
import type { ProviderConfig } from '@shared/types'
import type { BackupInfo, BackupSettings } from '@shared/backups'
import { backUpAttached, clearReady, countAttached, dropAttached, placeAttached, readyAttached } from './attachedBackup'
import { backupDatabase, kvGet, kvSet } from './db'
import { toRecycleBin } from './code/workspace'
import { isDamaged } from './damaged'
import { documentsFolder } from './location'
import { guardServers } from './mcp'
import { because, note, Problem } from './problems'
import { again, key, t } from '@shared/words'

// Backups of everything Tasogare keeps: the database (chats, workspaces, settings, encrypted
// keys), your background picture, the pictures chats made, and the window's own settings (theme,
// motion, shortcuts), and the files attached in Code and Story (attachedBackup.ts). Each is a plain folder, so it can be copied anywhere and looked into. A
// restore happens on the next start, before anything is open, and the state it replaces is
// backed up first; old scheduled backups go to the Recycle Bin, never straight to deletion.

const FOLDERS = ['background', 'generated']
export const DB = 'twilight.db'
const MANIFEST = 'backup.json'
const SETTINGS = 'window-settings.json'

const DEFAULTS: BackupSettings = { schedule: 'daily', keep: 10, folder: '' }

export function backupSettings(): BackupSettings {
  return { ...DEFAULTS, ...kvGet<Partial<BackupSettings>>('backups.settings') }
}

export function setBackupSettings(patch: Partial<BackupSettings>): BackupSettings {
  kvSet('backups.settings', { ...backupSettings(), ...patch })
  return backupSettings()
}

/** Where backups go: your choice, or a folder in Documents (in the throwaway profile for tests). */
export function backupFolder(): string {
  const chosen = backupSettings().folder
  if (chosen) return chosen
  return process.env.TWILIGHT_E2E || process.env.TWILIGHT_SHOWCASE ? join(app.getPath('userData'), 'backups') : documentsFolder('Tasogare backups', 'Twilight backups')
}

export async function chooseBackupFolder(win: BrowserWindow | null): Promise<BackupSettings> {
  const options: Electron.OpenDialogOptions = { title: t('Choose where backups go'), properties: ['openDirectory', 'createDirectory'] }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (result.canceled || !result.filePaths[0]) return backupSettings()
  return setBackupSettings({ folder: result.filePaths[0] })
}

const stamp = (d: Date): string => {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`
}

/** The window's own settings (local storage under twilight.*), read from an open window. */
async function windowSettings(): Promise<Record<string, string>> {
  const win = BrowserWindow.getAllWindows().find((w) => !w.webContents.isDestroyed())
  if (!win) return {}
  try {
    return (await win.webContents.executeJavaScript(
      `Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('twilight.')).map((k) => [k, localStorage.getItem(k)]))`
    )) as Record<string, string>
  } catch {
    return {}
  }
}

async function folderSize(dir: string): Promise<number> {
  let total = 0
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, e.name)
    total += e.isDirectory() ? await folderSize(full) : (await stat(full)).size
  }
  return total
}

/** Makes a backup now; returns it. */
export async function createBackup(reason: BackupInfo['reason']): Promise<BackupInfo> {
  try {
    return await makeBackup(reason)
  } catch (err) {
    note(__HERE__, Problem.BackupMake, because(err))
    // The scheduled one keeps its error to be shown later (inWords); the others show it now.
    const said = inWords((err as Error).message)
    throw reason === 'scheduled' || said === (err as Error).message ? err : new Error(said)
  }
}

// Why a backup or a restore failed is kept, and a restore runs before the language is known. So these are
// English until they're shown.
const DAMAGED = key('The backup is damaged.')
const OWN_DAMAGE = key("Tasogare's own data has damage in it, so this copy wasn't kept. Your earlier backups are untouched: restore one of them.")
const GONE = key("The backup wasn't there any more. If it is on another drive, connect it and try again.")
const ODD = key("It holds something Tasogare never puts in a backup, so it wasn't used.")
const UNGUARDED = key('Cannot protect the restored provider addresses.')

/** Why a backup or a restore failed, as it was kept, in the chosen language. */
export const inWords = (kept: string): string => again(kept, [DAMAGED, OWN_DAMAGE, GONE, ODD, UNGUARDED])

/** Reads a database through, a table at a time so the window stays quick, and throws when any of it is broken. */
async function checkWhole(file: string): Promise<void> {
  const copy = new Database(file, { readonly: true })
  try {
    const tables = copy.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]
    for (const { name } of tables) {
      if (copy.pragma(`quick_check("${name.replace(/"/g, '""')}")`, { simple: true }) !== 'ok') throw new Error(DAMAGED)
      await new Promise((r) => setImmediate(r))
    }
  } catch (err) {
    throw isDamaged(err) ? new Error(DAMAGED) : err
  } finally {
    copy.close()
  }
}

/** Written beside the old one, read again and then put in its place, so a full disk never leaves half of one. */
async function writeManifest(dir: string, info: Omit<BackupInfo, 'path' | 'bytes'>): Promise<void> {
  const text = JSON.stringify(info, null, 2)
  const made = join(dir, `${MANIFEST}.new`)
  try {
    await writeFile(made, text)
    if ((await readFile(made, 'utf8')) !== text) throw new Error(DAMAGED)
    await rename(made, join(dir, MANIFEST))
  } catch (err) {
    await rm(made, { force: true }).catch(() => undefined)
    throw err
  }
}

async function makeBackup(reason: BackupInfo['reason']): Promise<BackupInfo> {
  const root = backupFolder()
  const now = new Date()
  let dir = join(root, `Tasogare ${stamp(now)}`)
  for (let n = 2; existsSync(dir); n++) dir = join(root, `Tasogare ${stamp(now)} (${n})`)
  await mkdir(dir, { recursive: true })
  let info: Omit<BackupInfo, 'path' | 'bytes'>
  // The newest backups are enough to find an attached file that is kept already.
  const earlier = (await backupsIn(root)).slice(0, 10).map((b) => b.path)
  const files = countAttached(app.getPath('userData'))
  try {
    await backupDatabase(join(dir, DB))
    // A copy of damaged data isn't a backup, and mustn't push out the good ones. Before a restore or a
    // move it is all there is, so there it is kept as it is.
    if (reason === 'manual' || reason === 'scheduled')
      await checkWhole(join(dir, DB)).catch((err: Error) => {
        throw err.message === DAMAGED ? new Error(OWN_DAMAGE) : err
      })
    for (const f of FOLDERS) {
      const from = join(app.getPath('userData'), f)
      if (existsSync(from)) await cp(from, join(dir, f), { recursive: true })
    }
    await writeFile(join(dir, SETTINGS), JSON.stringify(await windowSettings(), null, 2))
    const counts = new Database(join(dir, DB), { readonly: true })
    const chats = (counts.prepare('SELECT COUNT(*) AS n FROM conversations').get() as { n: number }).n
    counts.close()
    info = { name: dir.split(/[\\/]/).pop()!, createdAt: now.getTime(), reason, version: app.getVersion(), chats, attached: { files: 0, left: files } }
    await writeManifest(dir, info)
  } catch (err) {
    // A backup that stopped part way (a full disk, a drive unplugged) isn't one; the folder
    // this call made goes again, so they don't pile up.
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw err
  }
  // From here it is a whole backup that says it has no attached files. Whatever happens to them now, it stays one.
  if (files) {
    const attached = await backUpAttached(app.getPath('userData'), dir, earlier)
    try {
      await writeManifest(dir, { ...info, attached })
      info = { ...info, attached }
    } catch {
      await dropAttached(dir)
    }
  }
  if (reason === 'scheduled') kvSet('backups.last', now.getTime())
  return { ...info, path: dir, bytes: await folderSize(dir) }
}

/** Every backup in the folder, newest first. */
export async function listBackups(root = backupFolder()): Promise<BackupInfo[]> {
  return Promise.all((await backupsIn(root)).map(async (b) => ({ ...b, bytes: await folderSize(b.path) })))
}

async function backupsIn(root: string): Promise<Omit<BackupInfo, 'bytes'>[]> {
  if (!existsSync(root)) return []
  const out: Omit<BackupInfo, 'bytes'>[] = []
  for (const e of await readdir(root, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    const dir = join(root, e.name)
    try {
      const info = JSON.parse(await readFile(join(dir, MANIFEST), 'utf8')) as Omit<BackupInfo, 'path' | 'bytes'>
      if (!existsSync(join(dir, DB))) continue
      out.push({ ...info, path: dir })
    } catch {
      // Not a backup (or an unfinished one); left alone.
    }
  }
  return out.sort((a, b) => b.createdAt - a.createdAt)
}

/** Scheduled backups beyond the number kept go to the Recycle Bin; ones you made are never removed. */
export async function pruneBackups(): Promise<string[]> {
  const keep = Math.max(1, backupSettings().keep)
  const scheduled = (await listBackups()).filter((b) => b.reason === 'scheduled')
  const extra = scheduled.slice(keep)
  for (const b of extra) await toRecycleBin(b.path)
  return extra.map((b) => b.name)
}

const DAY = 24 * 60 * 60 * 1000

/** Whether a scheduled backup is due. */
export function backupDue(settings: BackupSettings, last: number | undefined, now: number): boolean {
  if (settings.schedule === 'off') return false
  const every = settings.schedule === 'daily' ? DAY : 7 * DAY
  return !last || now - last >= every
}

/** Checks now and then; a due backup runs a minute after start, so it never slows opening. */
export function startBackupSchedule(): void {
  // After a failure the next try waits six hours rather than one.
  let failedAt = 0
  const check = (): void => {
    if (Date.now() - failedAt < 6 * 60 * 60 * 1000) return
    if (!backupDue(backupSettings(), kvGet<number>('backups.last'), Date.now())) return
    void createBackup('scheduled')
      .then(() => {
        kvSet('backups.error', null)
        // The backup is made by now; old ones that can't go to the Recycle Bin simply stay.
        return pruneBackups().catch(() => undefined)
      })
      .catch((err) => {
        failedAt = Date.now()
        kvSet('backups.error', { at: failedAt, message: (err as Error).message })
      })
  }
  setTimeout(check, 60_000).unref()
  setInterval(check, 60 * 60 * 1000).unref()
}

// ——— Restoring ———
// The database is open while Tasogare runs, so a restore is set up now and done on the next
// start, before the database opens. What's there is backed up first.

const PENDING = 'restore.json'
/** What a restore replaces. The database's write-ahead files belong to the copy being replaced. */
const SWAPPED = [DB, `${DB}-wal`, `${DB}-shm`, ...FOLDERS]

/** Renames, waiting a moment when an antivirus or a sync client still holds the file. */
function renameFirmly(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      return renameSync(from, to)
    } catch (err) {
      if (attempt >= 10) throw err
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (attempt + 1))
    }
  }
}
const LOCAL = 'restore-window-settings.json'

/** `known`: the providers' addresses here now, and the extras on in a folder, as extraMarks() writes them. */
export async function stageRestore(backupPath: string, known: string[] = []): Promise<void> {
  if (!existsSync(join(backupPath, DB)) || !existsSync(join(backupPath, MANIFEST))) throw new Error(t("That folder isn't a Tasogare backup."))
  await checkWhole(join(backupPath, DB)).catch((err: Error) => {
    throw err.message === DAMAGED ? new Error(t(DAMAGED)) : err
  })
  await createBackup('before-restore')
  // Left by an earlier restore that couldn't clear up after itself.
  for (const f of SWAPPED) await rm(join(app.getPath('userData'), `${f}.replaced`), { recursive: true, force: true })
  await writeFile(join(app.getPath('userData'), PENDING), JSON.stringify({ from: backupPath, known }))
}

/** What this PC had when the waiting restore was asked for. */
export function knownBeforeRestore(dataDir: string): string[] {
  try {
    const { known } = JSON.parse(readFileSync(join(dataDir, PENDING), 'utf8')) as { known?: string[] }
    return Array.isArray(known) ? known : []
  } catch {
    return []
  }
}

/** How many attached files a backup says it has. */
function attachedIn(backup: string): number {
  try {
    const { attached } = JSON.parse(readFileSync(join(backup, MANIFEST), 'utf8')) as Partial<BackupInfo>
    return Number.isSafeInteger(attached?.files) ? attached!.files : 0
  } catch {
    return 0
  }
}

let missing = 0
/** How many of the backup's attached files the restore of this start couldn't bring back. */
export const attachedMissing = (): number => missing

let problem: string | null = null
/** Why the restore of this start didn't happen, or null. */
export const restoreProblem = (): string | null => problem

/** Puts a backup back now, for a start whose own data can't be read. Returns its name, or null. */
export function putBackNow(dataDir: string, from: string, guard: (saved?: ProviderConfig[]) => ProviderConfig[]): string | null {
  writeFileSync(join(dataDir, PENDING), JSON.stringify({ from, known: [] }))
  return applyPendingRestore(dataDir, guard)
}

/**
 * Runs at start, before the database opens: puts a staged backup's files in place. Returns the
 * backup's name when it restored one. A failed restore leaves your data as it was.
 */
export function applyPendingRestore(dataDir: string, guard?: (saved?: ProviderConfig[]) => ProviderConfig[]): string | null {
  const pending = join(dataDir, PENDING)
  problem = null
  missing = 0
  if (!existsSync(pending)) return null
  let from = ''
  try {
    from = (JSON.parse(readFileSync(pending, 'utf8')) as { from?: string }).from ?? ''
  } catch {
    // A note that can't be read is dropped, so a start never trips over it twice.
  }
  const finish = (): null => (rmSync(pending, { force: true }), null)
  const aside = (f: string): string => join(dataDir, `${f}.replaced`)
  /** Puts back what was there before, as far as the swap had got. */
  const putBack = (): void => {
    for (const f of SWAPPED) {
      if (!existsSync(aside(f))) continue
      rmSync(join(dataDir, f), { recursive: true, force: true })
      renameFirmly(aside(f), join(dataDir, f))
    }
  }
  // A start cut off halfway through the swap (a power cut) left the note: undo that first.
  putBack()
  if (!from || !existsSync(join(from, DB))) {
    problem = GONE
    return finish()
  }
  // The backup is copied in beside what's there, under spare names, and swapped in only once
  // all of it has copied: a backup that can't be read whole changes nothing.
  const spare = (f: string): string => join(dataDir, `${f}.restoring`)
  const folders = FOLDERS.filter((f) => existsSync(join(from, f)))
  const clearSpare = (): void => {
    for (const f of [DB, ...FOLDERS]) rmSync(spare(f), { recursive: true, force: true })
    clearReady(dataDir)
  }
  try {
    clearSpare()
    cpSync(join(from, DB), spare(DB))
    // Gate the private copy before it can become the live database, even across a power cut.
    if (guard) {
      const copy = new Database(spare(DB), { fileMustExist: true })
      try {
        copy.pragma('trusted_schema = OFF')
        if (copy.pragma('quick_check', { simple: true }) !== 'ok') throw new Error(DAMAGED)
        // Tasogare makes neither. One in a backup was put there by someone, to run or to stand in for its data.
        if (copy.prepare("SELECT 1 FROM sqlite_master WHERE type IN ('trigger', 'view')").get()) throw new Error(ODD)
        const row = copy.prepare("SELECT value FROM kv WHERE key='providers'").get() as { value: string } | undefined
        const value = JSON.stringify(guard(row ? JSON.parse(row.value) : undefined))
        copy.prepare("INSERT INTO kv (key, value) VALUES ('providers', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(value)
        const tools = copy.prepare("SELECT value FROM kv WHERE key='mcp.servers'").get() as { value: string } | undefined
        if (tools) copy.prepare("UPDATE kv SET value = ? WHERE key='mcp.servers'").run(JSON.stringify(guardServers(JSON.parse(tools.value) as McpServer[])))
        // Windows locks every key Tasogare stores, so one in plain text didn't come from it.
        copy.prepare("DELETE FROM kv WHERE key LIKE 'secret:%' AND json_valid(value) AND json_extract(value, '$.enc') = 0").run()
        copy.pragma('wal_checkpoint(TRUNCATE)')
        const check = copy.prepare("SELECT value FROM kv WHERE key='providers'").get() as { value: string }
        if (check.value !== value) throw new Error(UNGUARDED)
      } finally { copy.close() }
    }
    for (const f of folders) cpSync(join(from, f), spare(f), { recursive: true })
    const unread = readyAttached(dataDir, from, attachedIn(from))
    // What's there moves aside rather than being deleted, so a file that won't move undoes it all.
    for (const f of SWAPPED) if (existsSync(join(dataDir, f))) renameFirmly(join(dataDir, f), aside(f))
    for (const f of [DB, ...folders]) renameFirmly(spare(f), join(dataDir, f))
    // Only added to what is here, so a restore that is undone after this has lost nothing.
    missing = unread + placeAttached(dataDir)
  } catch (err) {
    note(__HERE__, Problem.BackupRestore, because(err))
    problem = isDamaged(err) ? DAMAGED : (err as Error).message
    putBack()
    clearSpare()
    return finish()
  }
  finish()
  try {
    for (const f of SWAPPED) rmSync(aside(f), { recursive: true, force: true })
  } catch {
    // Something still holds an old file: the next restore clears it.
  }
  if (existsSync(join(from, SETTINGS))) writeFileSync(join(dataDir, LOCAL), readFileSync(join(from, SETTINGS)))
  return from.split(/[\\/]/).pop() ?? null
}

/** Done once the window has them: until then a start that is cut off finds them again. */
export const forgetRestoredWindowSettings = (dataDir: string): void => rmSync(join(dataDir, LOCAL), { force: true })

/** The window settings a restore brought back (the window writes them and reloads). */
export function restoredWindowSettings(dataDir: string): Record<string, string> | null {
  const file = join(dataDir, LOCAL)
  if (!existsSync(file)) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
  } catch {
    // Damaged: the window keeps the settings it has.
    forgetRestoredWindowSettings(dataDir)
    return null
  }
}

