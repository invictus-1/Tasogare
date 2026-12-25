// Updates from this repository's GitHub releases. Tasogare
// checks GitHub's release list at most once a day when automatic checks are on, or when asked.
// Nothing else reaches the network. Installing any listed version, newer or older, downloads
// its installer, checks it against the release's latest.yml hash (which must carry the suite's
// signature; releases from before that are known by their hashes), backs up the database, and hands over to the installer, which closes Tasogare and starts the new version.

import { app, type WebContents } from 'electron'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, lstatSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ReleaseInfo, UpdateState } from '@shared/types'
import * as db from './db'
import { ADDON, LOCAL } from './edition'
import { PAST_RELEASES } from './pastReleases'
import { signedBy, SUITE_KEY } from './signature'
import { because, note, Problem, webError } from './problems'
import { t } from '@shared/words'

export const RELEASES_REPO = 'invictus-1/Tasogare'
const RELEASES_PAGE = `https://github.com/${RELEASES_REPO}/releases`
const DAY = 24 * 60 * 60 * 1000
const KEEP_INSTALLERS = 3
const KEEP_BACKUPS = 3

let apiBase = `https://api.github.com/repos/${RELEASES_REPO}`
let releases: ReleaseInfo[] = []
let checking = false
let error: string | null = null
let downloading: UpdateState['downloading'] = null
// From the click to the installer starting (or failing), so a second click can't start another.
let installing = false
const listeners = new Set<WebContents>()
let testMode = false
let testInstalled: string | null = null

/** Tests point the updater at a mock of GitHub's API; installers then download but never run. */
export function setUpdateSource(base: string, key: string, past: Record<string, string>): void {
  apiBase = base
  signingKey = key
  pastReleases = past
  testMode = true
}
let signingKey = SUITE_KEY
let pastReleases = PAST_RELEASES

/** In test mode, the installer that would have run. */
export const lastTestInstall = (): string | null => testInstalled

/**
 * The owner's own copy has no releases to follow, unless it came as an add-on: that lives in the public
 * install, so it follows the public releases, and an update puts the plain public version back until
 * the add-on is run again. The suite checks updates with made-up ones all the same.
 */
const own = (): boolean => LOCAL && !ADDON && !testMode

const updatesFolder = (): string => join(app.getPath('userData'), 'updates')
const backupsFolder = (): string => join(app.getPath('userData'), 'backups')
/** An installer by either name: releases before 1.6 were Twilight-Setup-<version>.exe. */
export const INSTALLER = /^(Tasogare|Twilight)-Setup-.*\.exe$/
const installerPath = (version: string): string => join(updatesFolder(), `Tasogare-Setup-${version}.exe`)

function parseVersion(v: string): number[] {
  return v.replace(/^v/, '').split(/[.-]/).slice(0, 3).map((n) => Number.parseInt(n, 10) || 0)
}

export function compareVersions(a: string, b: string): number {
  const [x, y] = [parseVersion(a), parseVersion(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]
  return 0
}

/** Each version this copy of Tasogare has run as, oldest first, with when it first did. */
function history(): UpdateState['history'] {
  return db.kvGet<UpdateState['history']>('updates.history') ?? []
}

export function recordRunningVersion(): void {
  const list = history()
  const version = app.getVersion()
  if (list.at(-1)?.version !== version) db.kvSet('updates.history', [...list, { version, installedAt: Date.now() }].slice(-20))
}

export function state(): UpdateState {
  const current = app.getVersion()
  const newer = releases.filter((r) => compareVersions(r.version, current) > 0)
  return {
    current,
    history: history(),
    autoCheck: db.kvGet<boolean>('updates.autoCheck') ?? true,
    lastChecked: db.kvGet<number>('updates.lastChecked') ?? null,
    checking,
    error,
    releases,
    latest: newer[0]?.version ?? null,
    downloading,
    cached: releases.filter((r) => existsSync(installerPath(r.version))).map((r) => r.version),
    canInstall: app.isPackaged,
    local: own(),
    addon: ADDON,
    releasesPage: RELEASES_PAGE
  }
}

function broadcast(): void {
  const s = state()
  for (const wc of listeners) {
    if (wc.isDestroyed()) listeners.delete(wc)
    else wc.send('twilight:update', s)
  }
}

export function subscribe(wc: WebContents): UpdateState {
  listeners.add(wc)
  return state()
}

export function setAutoCheck(on: boolean): UpdateState {
  db.kvSet('updates.autoCheck', on)
  broadcast()
  return state()
}

interface GithubRelease {
  tag_name: string
  name: string | null
  body: string | null
  draft: boolean
  prerelease: boolean
  published_at: string | null
  html_url: string
  assets: { name: string; size: number; browser_download_url: string }[]
}

async function github(path: string): Promise<Response> {
  const res = await fetch(`${apiBase}${path}`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': `Tasogare/${app.getVersion()}` },
    signal: AbortSignal.timeout(15000)
  })
  if (!res.ok) throw webError(res.status, res.status === 403 ? t('GitHub is rate limiting checks right now; try again in an hour.') : t('{site} answered {status}.', { site: 'GitHub', status: res.status }))
  return res
}

/** Whether a check by itself has failed in this run: on a day without internet it tries every hour, and once says it. */
let quietlyFailed = false
export async function check(byItself = false): Promise<UpdateState> {
  if (checking || own()) return state()
  checking = true
  error = null
  broadcast()
  try {
    const list = (await (await github('/releases?per_page=20')).json()) as GithubRelease[]
    releases = list
      .filter((r) => !r.draft && !r.prerelease && /^v?\d+\.\d+\.\d+$/.test(r.tag_name))
      .map((r) => {
        const setup = r.assets.find((a) => /^Tasogare-Setup-.*\.exe$/.test(a.name)) ?? r.assets.find((a) => INSTALLER.test(a.name))
        const yml = r.assets.find((a) => a.name === 'latest.yml')
        return {
          version: r.tag_name.replace(/^v/, ''),
          name: r.name || r.tag_name,
          notes: r.body ?? '',
          publishedAt: r.published_at ? Date.parse(r.published_at) : 0,
          url: r.html_url,
          installer: setup ? { name: setup.name, size: setup.size, url: setup.browser_download_url } : null,
          checksumUrl: yml?.browser_download_url ?? null,
          signatureUrl: r.assets.find((a) => a.name === 'latest.yml.sig')?.browser_download_url ?? null
        }
      })
      .sort((a, b) => compareVersions(b.version, a.version))
    db.kvSet('updates.lastChecked', Date.now())
  } catch (err) {
    error = err instanceof Error ? (err.name === 'TimeoutError' ? t('GitHub did not answer in time.') : err.message) : String(err)
    if (!byItself || !quietlyFailed) note(__HERE__, Problem.UpdateCheck, because(err))
    quietlyFailed ||= byItself
  } finally {
    checking = false
    broadcast()
  }
  return state()
}

/** Checks once a day while automatic checks are on: shortly after launch, then hourly looks at the clock. */
export function startDailyCheck(): void {
  const due = (): void => {
    const s = state()
    if (s.autoCheck && !s.checking && Date.now() - (s.lastChecked ?? 0) > DAY) void check(true)
  }
  setTimeout(due, 15000)
  setInterval(due, 60 * 60 * 1000).unref()
}

/** How far an update has got, for the problem log. */
let stage: number = Problem.UpdateDownload

interface Expected {
  algorithm: 'sha256' | 'sha512'
  encoding: 'hex' | 'base64'
  hash: string
}

/**
 * What a release's installer must hash to. It comes from its latest.yml, once the signature on it
 * holds and it names this version; the pair is kept beside the installer, so a version already
 * downloaded can be put back without the network.
 */
async function expectedFor(release: ReleaseInfo): Promise<Expected> {
  const past = Object.hasOwn(pastReleases, release.version) ? pastReleases[release.version] : undefined
  if (past) return { algorithm: 'sha256', encoding: 'hex', hash: past }
  const kept = `${installerPath(release.version)}.json`
  const get = async (url: string | null): Promise<string> => {
    const res = url ? await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(() => null) : null
    return res?.ok ? res.text() : ''
  }
  let [yml, sig] = await Promise.all([get(release.checksumUrl), get(release.signatureUrl)])
  if (!yml || !sig) ({ yml, sig } = await readFile(kept, 'utf8').then((t) => JSON.parse(t) as { yml: string; sig: string }, () => ({ yml, sig })))
  if (!yml || (!sig && release.signatureUrl)) throw new Error(t("The release's checksum couldn't be read, so nothing was installed. Try again in a moment."))
  const hash = /^sha512:\s*(\S+)\s*$/m.exec(yml)?.[1]
  stage = Problem.UpdateUnsafe
  if (!sig || !hash || !signedBy(signingKey, Buffer.from(yml), sig) || /^version:\s*(\S+)\s*$/m.exec(yml)?.[1] !== release.version)
    throw new Error(t("This release doesn't carry Tasogare's signature, so it wasn't installed."))
  stage = Problem.UpdateSave
  await mkdir(updatesFolder(), { recursive: true })
  await writeFile(kept, JSON.stringify({ yml, sig }))
  return { algorithm: 'sha512', encoding: 'base64', hash }
}

async function hashOf(file: string, expected: Expected): Promise<string> {
  const hash = createHash(expected.algorithm)
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer)
  return hash.digest(expected.encoding)
}

// The database backup can take time. Verify the final path after that work.
function plainPath(file: string, folder = false): void {
  if (!/^[a-z]:[\\/]/i.test(file)) throw new Error(t('A local folder is required to update Tasogare.'))
  const parent = dirname(file)
  if (parent === file) return
  plainPath(parent, true)
  const info = lstatSync(file, { throwIfNoEntry: false })
  if (info && (info.isSymbolicLink() || (folder ? !info.isDirectory() : !info.isFile() || info.nlink !== 1)))
    throw new Error(t('An update path is linked or unrecognized. Check the update folder.'))
}

export async function verifyAtLaunch(file: string, expected: Expected): Promise<void> {
  plainPath(file)
  const a = lstatSync(file, { bigint: true })
  const hash = await hashOf(file, expected)
  plainPath(file)
  const b = lstatSync(file, { bigint: true })
  if (hash !== expected.hash || a.dev !== b.dev || a.ino !== b.ino || a.ctimeNs !== b.ctimeNs || a.size !== b.size)
    throw new Error(t('The saved installer changed. Nothing was started. Check again.'))
}

async function download(release: ReleaseInfo): Promise<{ file: string; expected: Expected }> {
  const target = installerPath(release.version)
  plainPath(target)
  plainPath(`${target}.json`)
  const expected = await expectedFor(release)
  // One already here is checked again: it has lain in a folder any program can write to.
  if (existsSync(target)) {
    if ((await hashOf(target, expected)) === expected.hash) return { file: target, expected }
    plainPath(target)
    const saved = await mkdtemp(join(updatesFolder(), 'unverified-'))
    await rename(target, join(saved, 'installer.saved'))
  }
  stage = Problem.UpdateDownload
  if (!release.installer) throw new Error(t('Release {version} has no installer attached.', { version: release.version }))
  await mkdir(updatesFolder(), { recursive: true })
  const res = await fetch(release.installer.url)
  if (!res.ok || !res.body) throw webError(res.status, t('Download failed ({status}).', { status: res.status }))
  const total = Number(res.headers.get('content-length')) || release.installer.size
  downloading = { version: release.version, received: 0, total }
  broadcast()
  const hash = createHash(expected.algorithm)
  const chunks: Buffer[] = []
  let lastSent = 0
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    const buf = Buffer.from(chunk)
    hash.update(buf)
    chunks.push(buf)
    downloading.received += buf.length
    if (Date.now() - lastSent > 150) {
      lastSent = Date.now()
      broadcast()
    }
  }
  stage = Problem.UpdateDamaged
  if (hash.digest(expected.encoding) !== expected.hash) throw new Error(t('The download does not match the release checksum, so it was discarded. Try again.'))
  stage = Problem.UpdateSave
  // Written whole, then renamed, so a half-finished download never looks like an installer.
  downloading = null
  plainPath(target)
  const part = `${target}.${randomUUID()}.part`
  await writeFile(part, Buffer.concat(chunks), { flag: 'wx' })
  plainPath(part)
  if (existsSync(target)) throw new Error(t('An installer appeared during the download. Check again.'))
  await rename(part, target)
  await prune(join(updatesFolder()), INSTALLER, KEEP_INSTALLERS, target)
  return { file: target, expected }
}

async function prune(folder: string, pattern: RegExp, keep: number, protect?: string): Promise<void> {
  const files = await Promise.all(
    (await readdir(folder)).filter((f) => pattern.test(f)).map(async (f) => ({ path: join(folder, f), mtime: (await stat(join(folder, f))).mtimeMs }))
  )
  files.sort((a, b) => b.mtime - a.mtime)
  for (const f of files.slice(keep))
    if (f.path !== protect) {
      await rm(f.path, { force: true })
      await rm(`${f.path}.json`, { force: true })
    }
}

/** Installs a listed version, newer or older. Returns only if something went wrong. */
export async function install(version: string): Promise<UpdateState> {
  if (own()) throw new Error("Tasogare Local isn't updated from GitHub. Build it again with npm run dist:local.")
  const release = releases.find((r) => r.version === version)
  if (!release) throw new Error(t('Check for updates first.'))
  if (downloading || installing) throw new Error(t('A download is already running.'))
  installing = true
  error = null
  stage = Problem.UpdateDownload
  try {
    const { file, expected } = await download(release)
    stage = Problem.UpdateSave
    // A copy of everything from before the switch, in case the other version needs it.
    plainPath(backupsFolder(), true)
    await mkdir(backupsFolder(), { recursive: true })
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
    await db.backupDatabase(join(backupsFolder(), `twilight-${app.getVersion()}-${stamp}.db`))
    await prune(backupsFolder(), /^twilight-.*\.db$/, KEEP_BACKUPS)
    stage = Problem.UpdateDamaged
    await verifyAtLaunch(file, expected)
    if (testMode) {
      testInstalled = file
      return state()
    }
    if (!app.isPackaged) throw new Error(t('Downloaded to {file}. Installing only works from the installed app.', { file }))
    // An installed copy updates quietly and starts again by itself; a portable copy gets the
    // installer's usual pages.
    const installed = ['Uninstall Tasogare.exe', 'Uninstall Twilight.exe'].some((f) => existsSync(join(dirname(app.getPath('exe')), f)))
    stage = Problem.UpdateStart
    await new Promise<void>((started, failed) => {
      const child = spawn(file, installed ? ['/S', '--updated', '--force-run'] : [], { detached: true, stdio: 'ignore' })
      child.once('spawn', () => started())
      // Never remove a file by name after a failed start. Recheck it on retry.
      child.once('error', (err) => failed(new Error(t("The installer couldn't start: {message}", { message: err.message }), { cause: err })))
      child.unref()
    })
    setTimeout(() => app.quit(), 300)
    return state()
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
    note(__HERE__, stage, because(err))
    throw err
  } finally {
    installing = false
    downloading = null
    broadcast()
  }
}

export async function openBackups(): Promise<string> {
  await mkdir(backupsFolder(), { recursive: true })
  return backupsFolder()
}
