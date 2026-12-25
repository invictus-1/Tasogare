import { createHash } from 'node:crypto'
import { constants, copyFileSync, createReadStream, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { copyFile, link, mkdir, rm, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import type { AttachedInBackup } from '@shared/backups'
import { KEPT } from './code/attached'

// The files attached in Code and Story (code/attached.ts), into a backup and back. A file's name is
// made from its contents, and that is what makes both ways safe: whatever doesn't match its name is
// neither kept nor put back.

export const FILES = 'code-files'
/** Beside it while a restore gets its files ready. */
const READY = `${FILES}.restoring`
const DRAFT = 'draft'
const SESSION = /^(?!(?:con|prn|aux|nul|com\d|lpt\d)$)[a-zA-Z0-9_-]{1,128}$/i

// Far beyond what anyone attaches: against a folder that was made to fill the disk.
const LIMITS = { files: 50_000, bytes: 20 * 1024 ** 3, one: 64 * 1024 ** 2 }

// What a drive keeps free: for the end of the backup, and for the chats, which may be on the same one.
const SPARE = 200 * 1024 ** 2

/** The drive the backups are on; the checks put one here that refuses. */
export const drive = {
  copy: (from: string, to: string): Promise<void> => copyFile(from, to, constants.COPYFILE_EXCL),
  free: async (folder: string): Promise<number> => {
    try {
      const s = await statfs(folder)
      return s.bavail * s.bsize
    } catch {
      // It can't be told; then a copy that fails says so.
      return Infinity
    }
  }
}

interface Kept {
  /** Its place under the attachments' folder: the session, `draft` for a message not sent yet, and the name. */
  in: string[]
  id: string
  path: string
  size: number
}

const plainFolder = (path: string): boolean => {
  const s = lstatSync(path, { throwIfNoEntry: false })
  return !!s?.isDirectory() && !s.isSymbolicLink()
}

/** Every attached file under `root`, a session at a time. Links are never followed, and other names are left alone. */
function* sessionsOf(root: string): Generator<Kept[]> {
  if (!plainFolder(root)) return
  for (const session of readdirSync(root)) {
    if (!SESSION.test(session)) continue
    const out: Kept[] = []
    for (const at of [[session], [session, DRAFT]]) {
      const folder = join(root, ...at)
      if (!plainFolder(folder)) break
      for (const id of readdirSync(folder)) {
        if (!KEPT.test(id)) continue
        const path = join(folder, id)
        const s = lstatSync(path, { throwIfNoEntry: false })
        if (s?.isFile() && !s.isSymbolicLink()) out.push({ in: at, id, path, size: s.size })
      }
    }
    if (out.length) yield out
  }
}

/** Says of each file in turn whether there is still room for it under the limits. */
function room(limits: typeof LIMITS): (f: Kept) => boolean {
  let files = 0
  let bytes = 0
  return (f) => {
    if (f.size > limits.one || files + 1 > limits.files || bytes + f.size > limits.bytes) return false
    files++
    bytes += f.size
    return true
  }
}

const named = (id: string, sha: string): boolean => sha.slice(0, 32) === id.slice(0, 32)

/** Whether a file holds what its name says. Read in pieces, so the window stays quick. */
async function whole(path: string, id: string): Promise<boolean> {
  const hash = createHash('sha256')
  for await (const piece of createReadStream(path, { highWaterMark: 1024 * 1024 })) hash.update(piece as Buffer)
  return named(id, hash.digest('hex'))
}

const wholeNow = (path: string, id: string): boolean => named(id, createHash('sha256').update(readFileSync(path)).digest('hex'))

/** How many attached files there are to back up; at least one when that can't be told. */
export function countAttached(dataDir: string): number {
  try {
    let n = 0
    for (const files of sessionsOf(join(dataDir, FILES))) n += files.length
    return n
  } catch {
    return 1
  }
}

/** Takes a backup's own attached files out of it again; names they have in other backups stay. */
export const dropAttached = (backup: string): Promise<void> => rm(join(backup, FILES), { recursive: true, force: true }).catch(() => undefined)

/**
 * Puts the attached files into a backup. One that an earlier backup has, too, is given a second name
 * there (a hard link) and takes no room again; each backup is still whole by itself, whichever of the
 * others goes. On a drive that can't do that it is copied. Never a link to the file in use: Tasogare
 * takes a file with a second name for one that isn't its own.
 *
 * It never fails, for the chats matter most and are in the backup by now. When the drive is full or
 * refuses, it stops there: what is copied whole stays if there is room to spare, and the rest is left.
 */
export async function backUpAttached(dataDir: string, backup: string, earlier: string[], limits = LIMITS): Promise<AttachedInBackup> {
  const out: AttachedInBackup = { files: 0, left: 0 }
  try {
    await addAll(dataDir, backup, earlier, limits, out)
  } catch {
    const all = Math.max(countAttached(dataDir), out.files + out.left + 1)
    if ((await drive.free(backup)) < SPARE) {
      await dropAttached(backup)
      out.files = 0
    }
    out.left = all - out.files
  }
  return out
}

async function addAll(dataDir: string, backup: string, earlier: string[], limits: typeof LIMITS, out: AttachedInBackup): Promise<void> {
  const before = new Map<string, string>()
  for (const dir of earlier) {
    try {
      for (const files of sessionsOf(join(dir, FILES))) for (const f of files) if (!before.has(f.id)) before.set(f.id, f.path)
    } catch {
      // That backup can't be read now; the files are copied instead.
    }
  }
  const fits = room(limits)
  for (const files of sessionsOf(join(dataDir, FILES))) {
    for (const f of files) {
      if (!fits(f)) {
        out.left++
        continue
      }
      const folder = join(backup, FILES, ...f.in)
      await mkdir(folder, { recursive: true })
      const to = join(folder, f.id)
      const had = before.get(f.id)
      let there = !!had && (await link(had, to).then(() => true, () => false))
      if (there && !(await whole(to, f.id).catch(() => false))) {
        await rm(to)
        there = false
      }
      if (!there) {
        if ((await drive.free(backup)) < f.size + SPARE) {
          out.left++
          continue
        }
        try {
          await drive.copy(f.path, to)
        } catch (err) {
          await rm(to, { force: true })
          // Its session was deleted meanwhile, or the file can't be read; anything else is the drive, and ends it.
          if (!existsSync(f.path)) continue
          if (await whole(f.path, f.id).then(() => true, () => false)) throw err
          out.left++
          continue
        }
        if (!(await whole(to, f.id))) {
          await rm(to)
          out.left++
          continue
        }
        before.set(f.id, to)
      }
      out.files++
    }
  }
}

/** Copies one and looks at the copy. False when the backup's file is damaged or can't be read; a full disk throws. */
function copied(f: Kept, to: string): boolean {
  try {
    copyFileSync(f.path, to, constants.COPYFILE_EXCL)
  } catch (err) {
    try {
      wholeNow(f.path, f.id)
    } catch {
      return false
    }
    throw err
  }
  return wholeNow(to, f.id)
}

/**
 * Gets a backup's attached files ready beside the ones here; `expected` is how many it says it has.
 * Those already here are left as they are. Returns how many can't be put back.
 */
export function readyAttached(dataDir: string, backup: string, expected: number, limits = LIMITS): number {
  clearReady(dataDir)
  const fits = room(limits)
  let seen = 0
  let left = 0
  for (const files of sessionsOf(join(backup, FILES))) {
    for (const f of files) {
      seen++
      if (!fits(f)) {
        left++
        continue
      }
      const here = join(dataDir, FILES, ...f.in, f.id)
      if (lstatSync(here, { throwIfNoEntry: false })?.isFile() && wholeNow(here, f.id)) continue
      const folder = join(dataDir, READY, ...f.in)
      mkdirSync(folder, { recursive: true })
      const to = join(folder, f.id)
      if (copied(f, to)) continue
      rmSync(to, { force: true })
      left++
    }
  }
  return left + Math.max(0, expected - seen)
}

/**
 * Moves the ready ones in. Nothing that is here goes: files of sessions the backup doesn't know stay,
 * and one that no longer holds what its name says is kept beside it. Returns how many had no place.
 */
export function placeAttached(dataDir: string): number {
  let left = 0
  for (const files of sessionsOf(join(dataDir, READY))) {
    for (const f of files) {
      let folder = dataDir
      const ours = [FILES, ...f.in].every((part) => {
        folder = join(folder, part)
        if (!lstatSync(folder, { throwIfNoEntry: false })) mkdirSync(folder)
        // A link here would lead out of the folder.
        return plainFolder(folder)
      })
      if (!ours) {
        left++
        continue
      }
      const to = join(folder, f.id)
      if (lstatSync(to, { throwIfNoEntry: false })) renameSync(to, `${to}.damaged-${Date.now()}`)
      renameSync(f.path, to)
    }
  }
  clearReady(dataDir)
  return left
}

export const clearReady = (dataDir: string): void => rmSync(join(dataDir, READY), { recursive: true, force: true })
