import { app } from 'electron'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, symlinkSync } from 'node:fs'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { BackupInfo } from '@shared/backups'
import { backUpAttached, countAttached, drive, FILES, placeAttached, readyAttached } from './attachedBackup'
import { applyPendingRestore, attachedMissing, createBackup } from './backups'

// The files attached in Code and Story, in a backup and back (attachedBackup.ts). Everything is made
// up and stays in the run's own throwaway folders.

const nameOf = (data: Buffer | string, ending = 'txt'): string => `${createHash('sha256').update(data).digest('hex').slice(0, 32)}.${ending}`

export async function attachedBackupChecks({ check, outDir }: { check(name: string, pass: boolean, detail?: unknown): void; outDir: string }): Promise<void> {
  const live = join(app.getPath('userData'), FILES)
  const session = randomUUID()
  const twin = randomUUID()
  const [lamp, chart, note] = ['The lamp log.', randomBytes(300_000), 'Not sent yet.']
  const put = async (root: string, at: string[], name: string, data: Buffer | string): Promise<string> => {
    await mkdir(join(root, ...at), { recursive: true })
    await writeFile(join(root, ...at, name), data)
    return join(root, ...at, name)
  }
  await put(live, [session], nameOf(lamp), lamp)
  await put(live, [session], nameOf(chart, 'png'), chart)
  await put(live, [session, 'draft'], nameOf(note), note)
  await put(live, [twin], nameOf(chart, 'png'), chart)
  await put(live, [session], nameOf('whole'), 'half')
  await put(live, [session], 'readme.txt', 'not one of them')
  try {
    const first = await createBackup('manual')
    const second = await createBackup('manual')
    const inside = join(first.path, FILES)
    const same = (root: string, at: string[], name: string, data: Buffer | string): boolean => existsSync(join(root, ...at, name)) && readFileSync(join(root, ...at, name)).equals(Buffer.from(data))
    check(
      'a backup has the files attached in Code and Story, those of a message not sent yet too',
      same(inside, [session], nameOf(lamp), lamp) && same(inside, [session], nameOf(chart, 'png'), chart) && same(inside, [session, 'draft'], nameOf(note), note) && same(inside, [twin], nameOf(chart, 'png'), chart),
      first
    )
    check('it leaves out one that no longer holds what its name says, and says how many', !existsSync(join(inside, session, nameOf('whole'))) && !existsSync(join(inside, session, 'readme.txt')) && first.attached?.left === 1 && first.attached.files >= 4, first.attached)
    const at = (dir: string, s: string): string => join(dir, FILES, s, nameOf(chart, 'png'))
    const ids = [at(first.path, session), at(first.path, twin), at(second.path, session), at(second.path, twin)].map((p) => String(lstatSync(p, { bigint: true }).ino))
    check('a file already in a backup takes no room again, in the next one or in another session', new Set(ids).size === 1, ids)
    check('the file in use is never one of those', lstatSync(join(live, session, nameOf(chart, 'png'))).nlink === 1)
    // A damaged one in the backup before isn't carried on.
    await writeFile(at(second.path, session), 'damaged')
    const third = await createBackup('manual')
    check('one that got damaged in an earlier backup is copied anew', same(join(third.path, FILES), [session], nameOf(chart, 'png'), chart) && same(join(third.path, FILES), [twin], nameOf(chart, 'png'), chart))
    await rm(second.path, { recursive: true })
    await rm(first.path, { recursive: true })
    check('a backup is whole by itself when the ones before it are gone', same(join(third.path, FILES), [session], nameOf(chart, 'png'), chart) && same(join(third.path, FILES), [session], nameOf(lamp), lamp))
    const few = await backUpAttached(app.getPath('userData'), join(outDir, 'few-files'), [], { files: 2, bytes: 1e9, one: 1e9 })
    const small = await backUpAttached(app.getPath('userData'), join(outDir, 'small-files'), [], { files: 99, bytes: 100, one: 1e9 })
    check('a backup takes no more files, and no more of them, than its limits', few.files + few.left >= 5 && few.files <= 2 && small.files >= 2 && small.left >= 2, { few, small })

    // The drive refuses in the middle of the files (made up): the chats are backed up all the same.
    const real = { ...drive }
    const count = (dir: string): number => readdirSync(join(dir, FILES), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length
    const manifest = async (dir: string): Promise<unknown> => (JSON.parse(await readFile(join(dir, 'backup.json'), 'utf8')) as BackupInfo).attached
    const refuse = async (after: number, free?: number): Promise<BackupInfo> => {
      let copies = 0
      drive.copy = async (from, to) => {
        if (++copies <= after) return real.copy(from, to)
        // As a full drive does it: the file is there, but not all of it.
        await writeFile(to, 'half')
        throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
      }
      if (free !== undefined) drive.free = async () => (copies > after ? free : Infinity)
      try {
        return await createBackup('manual')
      } finally {
        Object.assign(drive, real)
      }
    }
    // New files each time, so none can be linked to a copy in an earlier backup.
    const fresh = ['One.', 'Two.', 'Three.', 'Four.']
    for (const f of fresh) await put(live, [twin], nameOf(f), f)
    const total = countAttached(app.getPath('userData'))
    const taken = (dir: string): number => fresh.filter((f) => same(join(dir, FILES), [twin], nameOf(f), f)).length
    const part = await refuse(2)
    const some = part.attached!
    check(
      'a drive that refuses in the middle of the attached files leaves the backup of everything else, and it says how many are missing',
      existsSync(join(part.path, 'twilight.db')) && some.files === count(part.path) && [1, 2].includes(taken(part.path)) && some.left >= 2 && some.files + some.left === total && JSON.stringify(await manifest(part.path)) === JSON.stringify(some),
      { some, total, kept: count(part.path) }
    )
    const none = await refuse(0, 1000)
    check('with no room to spare, the files it had taken go again, and only its own', none.attached?.files === 0 && none.attached.left === total && !existsSync(join(none.path, FILES)) && existsSync(join(none.path, 'twilight.db')) && JSON.stringify(await manifest(none.path)) === JSON.stringify(none.attached) && count(part.path) === some.files, none.attached)
    const full = await (async () => {
      drive.free = async () => 1000
      try {
        return await createBackup('manual')
      } finally {
        Object.assign(drive, real)
      }
    })()
    check('a nearly full drive is not filled up: what an earlier backup has is still in it, the rest is left', full.attached?.files === count(full.path) && taken(full.path) === taken(part.path) && same(join(full.path, FILES), [session], nameOf(lamp), lamp) && full.attached.files + full.attached.left === total, full.attached)
    const next = await createBackup('manual')
    check('the next backup has all of them again', next.attached?.left === 1 && fresh.every((f) => same(join(next.path, FILES), [twin], nameOf(f), f)) && same(join(next.path, FILES), [session], nameOf(lamp), lamp), next.attached)
    const partHome = join(outDir, 'part-restore')
    await mkdir(partHome, { recursive: true })
    await writeFile(join(partHome, 'twilight.db'), 'not the backup')
    await writeFile(join(partHome, 'restore.json'), JSON.stringify({ from: part.path, known: [] }))
    const partBack = applyPendingRestore(partHome)
    check('such a backup can be put back, with the files it has', partBack === part.name && attachedMissing() === 0 && count(partHome) === some.files && readFileSync(join(partHome, 'twilight.db')).equals(readFileSync(join(part.path, 'twilight.db'))), { partBack, missing: attachedMissing() })

    // Back into another folder, which has a session of its own and a damaged copy of one file.
    const home = join(outDir, 'attached-restore')
    const own = await put(join(home, FILES), ['later-session'], nameOf('Later.'), 'Later.')
    await put(join(home, FILES), [session], nameOf(lamp), 'The la')
    await writeFile(join(home, 'twilight.db'), 'not the backup')
    const restore = async (from: string): Promise<string | null> => {
      await writeFile(join(home, 'restore.json'), JSON.stringify({ from, known: [] }))
      return applyPendingRestore(home)
    }
    const back = await restore(third.path)
    const files = join(home, FILES)
    check(
      'a restore brings them back',
      back === third.name && attachedMissing() === 0 && same(files, [session], nameOf(lamp), lamp) && same(files, [session], nameOf(chart, 'png'), chart) && same(files, [session, 'draft'], nameOf(note), note) && same(files, [twin], nameOf(chart, 'png'), chart) && !existsSync(`${files}.restoring`),
      { back, missing: attachedMissing() }
    )
    check('it keeps what is there: files of a later session, and a damaged one beside its good copy', existsSync(own) && readdirSync(join(files, session)).some((f) => f.startsWith(`${nameOf(lamp)}.damaged-`)), readdirSync(join(files, session)))
    check('files put back are plain files of their own', lstatSync(join(files, session, nameOf(chart, 'png'))).nlink === 1)

    // An older backup knows nothing of them.
    const old = join(outDir, 'older-backup')
    await cp(third.path, old, { recursive: true })
    await rm(join(old, FILES), { recursive: true })
    const { attached: _, ...before } = JSON.parse(await readFile(join(old, 'backup.json'), 'utf8')) as Record<string, unknown>
    await writeFile(join(old, 'backup.json'), JSON.stringify(before))
    const kept = JSON.stringify(readdirSync(files, { recursive: true }))
    check('an older backup without them restores as before, and leaves the ones here alone', (await restore(old)) === 'older-backup' && attachedMissing() === 0 && JSON.stringify(readdirSync(files, { recursive: true })) === kept)

    // A backup somebody made to write elsewhere, or to pass something off as one of the files.
    const bad = join(outDir, 'made-up-backup')
    await cp(old, bad, { recursive: true })
    const secret = await put(outDir, ['outside'], nameOf('secret'), 'secret')
    await put(join(bad, FILES), ['wick'], nameOf('one thing'), 'another thing')
    await put(join(bad, FILES), ['wick'], 'run.cmd', 'echo')
    await put(join(bad, FILES), ['wick', 'deeper'], nameOf('deep'), 'deep')
    await put(join(bad, FILES), ['..wick'], nameOf('dots'), 'dots')
    await put(join(bad, FILES), ['wick'], nameOf('good'), 'good')
    symlinkSync(join(outDir, 'outside'), join(bad, FILES, 'linked'), 'junction')
    await writeFile(join(bad, 'backup.json'), JSON.stringify({ ...before, attached: { files: 5, left: 0 } }))
    const took = await restore(bad)
    const wick = readdirSync(join(files, 'wick'))
    check('a restore takes only files whose contents match their name, and follows no link', took === 'made-up-backup' && wick.join() === nameOf('good') && !existsSync(join(files, 'linked')) && !existsSync(join(files, '..wick')) && existsSync(secret), wick)
    check('it says how many it could not bring back', attachedMissing() === 4, attachedMissing())

    // Here a session's folder is a link out of the attachments' folder: nothing is written through it.
    const odd = join(outDir, 'linked-home')
    await mkdir(join(odd, FILES), { recursive: true })
    await mkdir(join(outDir, 'elsewhere'), { recursive: true })
    symlinkSync(join(outDir, 'elsewhere'), join(odd, FILES, 'wick'), 'junction')
    const ready = readyAttached(odd, bad, 0)
    const noPlace = placeAttached(odd)
    check('a restore never writes outside the folder of the attachments', ready === 1 && noPlace === 1 && readdirSync(join(outDir, 'elsewhere')).length === 0, { ready, noPlace })
    const capped = readyAttached(join(outDir, 'capped-home'), third.path, 0, { files: 1, bytes: 1e9, one: 1e9 })
    check('a restore has a limit on their number and size', capped >= 3 && readyAttached(join(outDir, 'capped-home'), third.path, 0, { files: 99, bytes: 1e9, one: 100 }) >= 2, capped)

    // A disk that refuses: here the way is blocked by a file where the folder should be.
    const stuck = join(outDir, 'stuck-home')
    await mkdir(stuck, { recursive: true })
    await writeFile(join(stuck, 'twilight.db'), 'as it was')
    await writeFile(join(stuck, FILES), 'a file, no folder')
    await writeFile(join(stuck, 'restore.json'), JSON.stringify({ from: third.path, known: [] }))
    const blocked = applyPendingRestore(stuck)
    check('when they have no place the rest of the restore still happens, and it says so', blocked === third.name && attachedMissing() >= 4 && readFileSync(join(stuck, FILES), 'utf8') === 'a file, no folder', { blocked, missing: attachedMissing() })
  } finally {
    for (const s of [session, twin]) await rm(join(live, s), { recursive: true, force: true })
  }
}
