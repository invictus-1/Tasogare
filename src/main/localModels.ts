import { app, BrowserWindow, shell } from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, promises as fs } from 'node:fs'
import { createServer } from 'node:net'
import { cpus, totalmem } from 'node:os'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { REG, TAR } from './winTools'
import { fitFor, hasOptions, helpOptions, isSidecar, parseExtra, moeOf, quantOf, serverId, shardBase, THIS_PC, type Hardware, type HubModel, type HubVariant, type LoadedModel, type LocalDownload, type LocalModel, type LocalState, type LocalModelOptions } from '@shared/localModels'
import { kvGet, kvSet } from './db'
import { ENGINE_KEY } from './engineKey'
import { getProviders, runningProvider, saveProvider } from './providers'
import { because, note, Problem, system, webError } from './problems'
import { sentences, t, tn } from '@shared/words'

// Models on this PC (see shared/localModels.ts). Everything that reaches the network is here, in
// the main process, and only when you ask: a search, a download, fetching llama.cpp.

let HUB = 'https://huggingface.co'
let GITHUB = 'https://api.github.com/repos/ggml-org/llama.cpp'
// Test runs point these at a stand-in server, and run a stand-in engine, or copies of llama.cpp that
// are scripts run by `runAsNode`.
let engineOverride: { command: string; args: string[]; env: Record<string, string> } | null = null
let runAsNode: string | null = null
let hardwareOverride: Hardware | null = null
export function useTestEndpoints(hub: string, github: string, engine: typeof engineOverride, hw: Hardware, node: string | null = null): void {
  HUB = hub
  GITHUB = github
  runAsNode = node
  engineOverride = engine
  hardwareOverride = hw
  hardwareCache = null
}

interface Settings {
  folder: string | null
  autoStart: boolean
  engine: Build | null
  /** The copy used before the last update, kept to go back to. */
  previous?: Build | null
  /** Which builds to follow: llama.cpp's stable releases, or every build. */
  channel?: 'stable' | 'newest'
  /** Which repository each downloaded model came from, by its name in the folder. */
  sources: Record<string, string>
  /** Each model's own settings, by its name in the folder. */
  options: Record<string, LocalModelOptions>
}
interface Build {
  version: string
  kind: string
  exe: string
}
const settings = (): Settings => ({ folder: null, autoStart: true, engine: null, sources: {}, options: {}, ...kvGet<Partial<Settings>>('localModels') })
const save = (patch: Partial<Settings>): void => kvSet('localModels', { ...settings(), ...patch })
export const modelsFolder = (): string => settings().folder ?? join(app.getPath('userData'), 'models')

// ——— This PC ———

let hardwareCache: Promise<Hardware> | null = null

const reg = (args: string[]): Promise<string> => new Promise((resolve) => execFile(REG, ['query', ...args], { windowsHide: true, maxBuffer: 1024 * 1024 }, (err, out) => resolve(err ? '' : out)))

/**
 * Memory, and the graphics card with the most memory (Windows keeps its true size in the
 * registry). Each card's key is read on its own: reading the whole display class at once takes
 * most of a minute on some PCs.
 */
export function hardware(): Promise<Hardware> {
  if (hardwareOverride) return Promise.resolve(hardwareOverride)
  hardwareCache ??= (async () => {
    const base = { memory: totalmem(), cpus: cpus().length, gpu: null }
    if (process.platform !== 'win32') return base
    const key = 'HKLM\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}'
    const subkeys = (await reg([key])).split(/\r?\n/).map((l) => l.trim()).filter((l) => /\\\d{4}$/.test(l))
    const cards = await Promise.all(
      subkeys.map(async (sub) => {
        const card: { name?: string; memory?: number } = {}
        for (const line of (await reg([sub])).split(/\r?\n/)) {
          const v = /^\s+(\S[^\t]*?)\s+REG_(\w+)\s+(.*)$/.exec(line)
          if (v?.[1] === 'DriverDesc') card.name = v[3].trim()
          if (v?.[1] === 'HardwareInformation.qwMemorySize') card.memory = Number(BigInt(v[3].trim()))
        }
        return card
      })
    )
    const best = cards
      .filter((c): c is { name: string; memory: number } => !!c.name && !!c.memory && !/basic display|virtual|remote|indirect/i.test(c.name))
      .sort((a, b) => b.memory - a.memory)[0]
    // A card with under 2 GB of its own (most built-in graphics) won't hold a useful model.
    return { ...base, gpu: best && best.memory >= 2 * 1024 ** 3 ? best : null }
  })()
  return hardwareCache
}

// ——— Hugging Face ———

export async function getJson<T>(url: string, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(url, { headers: { accept: 'application/json', ...headers } })
  if (!res.ok) throw webError(res.status, t('{site} answered {status}.', { site: new URL(url).host, status: res.status }))
  return (await res.json()) as T
}

const NOT_CHAT = /speech|text-to-audio|audio-to-audio|to-image|to-video|feature-extraction|sentence-similarity|object-detection|segmentation|classification|depth-estimation/

/** GGUF models on Hugging Face matching a search, most downloaded first. */
export async function searchHub(query: string): Promise<HubModel[]> {
  const params = new URLSearchParams({ search: query.trim(), filter: 'gguf', sort: 'downloads', direction: '-1', limit: '40' })
  for (const e of ['gguf', 'downloads', 'likes', 'pipeline_tag', 'gated', 'lastModified']) params.append('expand[]', e)
  type Row = { id: string; downloads?: number; likes?: number; gated?: boolean | string; pipeline_tag?: string; lastModified?: string; gguf?: { total?: number; context_length?: number; architecture?: string } }
  const rows = await getJson<Row[]>(`${HUB}/api/models?${params}`)
  // Speech, pictures, video and embeddings come as GGUF too, but can't hold a conversation.
  return rows.filter((r) => !NOT_CHAT.test(r.pipeline_tag ?? '')).map((r) => ({
    id: r.id,
    downloads: r.downloads ?? 0,
    likes: r.likes ?? 0,
    params: r.gguf?.total ?? null,
    context: r.gguf?.context_length ?? null,
    architecture: r.gguf?.architecture ?? null,
    gated: !!r.gated,
    vision: r.pipeline_tag === 'image-text-to-text',
    updated: r.lastModified ?? null
  }))
}

/** A repository's GGUF sizes, smallest first, each with how it would run here. Vision add-ons (mmproj) are left out. */
export async function hubVariants(repo: string): Promise<HubVariant[]> {
  const tree = await getJson<{ type: string; path: string; size: number; lfs?: { size: number } }[]>(`${HUB}/api/models/${repo}/tree/main?recursive=true`)
  const groups = new Map<string, { files: string[]; size: number }>()
  for (const f of tree) {
    if (f.type !== 'file' || !/\.gguf$/i.test(f.path) || isSidecar(f.path)) continue
    const key = shardBase(f.path)
    const g = groups.get(key) ?? { files: [], size: 0 }
    g.files.push(f.path)
    g.size += f.lfs?.size ?? f.size
    groups.set(key, g)
  }
  const hw = await hardware()
  return [...groups.entries()]
    .map(([key, g]) => ({ name: quantOf(key), files: g.files.sort(), size: g.size, fit: fitFor(g.size, hw, moeOf(repo)) }))
    .sort((a, b) => a.size - b.size)
}

// ——— The models folder ———

/** What's in the models folder: single files, and folders holding a model in parts. */
export async function localModels(): Promise<LocalModel[]> {
  const folder = modelsFolder()
  const hw = await hardware()
  // A mixture of experts is told by its name, or the repository it came from.
  const listed = (name: string, size: number, repo: string | null, opts: LocalModelOptions | null): LocalModel => {
    const moe = moeOf(`${repo ?? ''} ${name}`)
    return { name, size, repo, fit: fitFor(size, hw, moe), options: opts, moe: !!moe }
  }
  const { sources, options } = settings()
  const entries = await fs.readdir(folder, { withFileTypes: true }).catch(() => [])
  const out: LocalModel[] = []
  for (const e of entries) {
    const full = join(folder, e.name)
    if (e.isFile() && /\.gguf$/i.test(e.name) && !isSidecar(e.name)) {
      const size = (await fs.stat(full)).size
      out.push(listed(e.name, size, sources[e.name] ?? null, options[e.name] ?? null))
    } else if (e.isDirectory()) {
      const parts = (await fs.readdir(full).catch(() => [])).filter((f) => /\.gguf$/i.test(f) && !isSidecar(f))
      if (!parts.length) continue
      let size = 0
      for (const p of parts) size += (await fs.stat(join(full, p))).size
      out.push(listed(e.name, size, sources[e.name] ?? null, options[e.name] ?? null))
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

const downloads = new Map<string, LocalDownload & { controller: AbortController }>()

/**
 * Downloads one size of a model into the models folder: a single file as it is, a model in parts
 * into a folder of its own (as llama.cpp expects). Each file arrives as .part and is renamed when
 * whole; a stopped download picks up where it left off.
 */
export async function downloadModel(repo: string, variant: HubVariant): Promise<void> {
  const key = `${repo}::${variant.name}`
  if (downloads.has(key)) return
  const controller = new AbortController()
  const job = { key, repo, variant: variant.name, done: 0, total: variant.size, rate: undefined as number | undefined, error: null as string | null, controller }
  downloads.set(key, job)
  announce()
  const folder = modelsFolder()
  const name = variant.files.length > 1 ? basename(shardBase(variant.files[0])).replace(/\.gguf$/i, '') : basename(variant.files[0])
  const target = variant.files.length > 1 ? join(folder, name) : folder
  // The speed, measured over a second or more at a time and smoothed. It starts from the first
  // report, which for a resumed download is what was already on disk, so that isn't counted.
  let mark: { at: number; done: number } | null = null
  const measure = (): void => {
    const now = Date.now()
    if (!mark) return void (mark = { at: now, done: job.done })
    if (now - mark.at < 1000) return
    const r = Math.max(0, (job.done - mark.done) / ((now - mark.at) / 1000))
    job.rate = job.rate ? job.rate * 0.5 + r * 0.5 : r
    mark = { at: now, done: job.done }
  }
  try {
    // Two makers can give their files the same name. What is here is only this model if it came from there.
    const from = settings().sources[name]
    if (from && from !== repo && (await fs.stat(join(target, basename(variant.files[0]))).catch(() => null))) throw new Error(t('A model with this name is here already, from {from}. Remove that one first, then download this.', { from }))
    await fs.mkdir(target, { recursive: true })
    for (const file of variant.files) {
      const dest = join(target, basename(file))
      if (await fs.stat(dest).catch(() => null)) {
        job.done += (await fs.stat(dest)).size
        continue
      }
      await fetchTo(`${HUB}/${repo}/resolve/main/${file.split('/').map(encodeURIComponent).join('/')}`, dest, controller.signal, (n) => {
        job.done += n
        measure()
        announceSoon()
      })
    }
    save({ sources: { ...settings().sources, [name]: repo } })
    downloads.delete(key)
    // The server reads the folder when it starts.
    if (engine) await restartEngine()
    await showModel(name)
  } catch (err) {
    // Cancelled and started again, the entry is the new download's by now.
    if (!controller.signal.aborted) {
      job.error = (err as Error).message
      note(__HERE__, Problem.ModelDownload, because(err))
    } else if (downloads.get(key) === job) downloads.delete(key)
  }
  announce()
}

export function cancelDownload(key: string): void {
  const job = downloads.get(key)
  job?.controller.abort()
  downloads.delete(key)
  announce()
}

/**
 * How big files are fetched. One connection to Hugging Face's CDN runs far below a fast line, so a
 * big file comes in blocks over several connections at once, handed out in order so the writes
 * stay close together on disk (on NTFS a write far past the end makes Windows fill the gap first).
 */
export interface FetchTuning {
  connections: number
  block: number
  /** Files smaller than this come over one connection. */
  from: number
}
const TUNING: FetchTuning = { connections: 8, block: 32 * 2 ** 20, from: 64 * 2 ** 20 }

const WRITE_AT = 2 ** 20
const BLOCK_TRIES = 4

const endedEarly = (): Error => new Error(t('The download ended early. Start it again and it picks up where it left off.'))
/** Errors that asking the server again can't change. */
const final = new WeakSet<Error>()
const forGood = (err: Error): Error => (final.add(err), err)
const mismatch = (): Error => forGood(new Error(t("The download didn't match the file's size. Start it again.")))
const failedWith = (status: number): Error =>
  status === 401 || status === 403 ? forGood(webError(status, t('This model needs a Hugging Face account and accepted terms; download it on huggingface.co instead.'))) : webError(status, t('The download failed: {status}.', { status }))

/** Which blocks of a download are on disk, kept beside its .part so a stopped download resumes. */
interface BlockMap {
  size: number
  block: number
  done: number[]
}

/**
 * Asks for the file's first byte: the answer says how long it is, whether it can be fetched in
 * ranges, and where it really lives (Hugging Face redirects to a signed CDN address).
 */
async function probe(url: string, signal: AbortSignal): Promise<{ total: number; at: string } | null> {
  const res = await fetch(url, { signal, headers: { range: 'bytes=0-0' } })
  await res.body?.cancel().catch(() => undefined)
  if (res.status === 401 || res.status === 403) throw failedWith(res.status)
  const total = Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1])
  if (res.status !== 206 || res.headers.get('content-encoding') || !(total > 0)) return null
  return { total, at: res.url || url }
}

/**
 * A file from the web, written as `dest`.part and renamed when whole. A big file whose server
 * takes ranges comes in blocks over several connections; anything else over one. Either way a
 * stopped download picks up where it left off.
 */
export async function fetchTo(url: string, dest: string, signal: AbortSignal, progress: (bytes: number) => void, tuning: Partial<FetchTuning> = {}): Promise<void> {
  const t = { ...TUNING, ...tuning }
  const found = await probe(url, signal).catch((err: Error) => {
    if (signal.aborted || final.has(err)) throw err
    // A server that won't answer a range still gets the plain request, and gives its own error.
    return null
  })
  if (found && found.total >= t.from) return fetchBlocks(url, found.at, found.total, dest, signal, progress, t)
  // A download begun in blocks can't be finished over one connection from where the part ends.
  const map = `${dest}.part.json`
  if (await fs.stat(map).catch(() => null)) await Promise.all([fs.rm(map, { force: true }), fs.rm(`${dest}.part`, { force: true })])
  return fetchWhole(url, dest, signal, progress)
}

async function fetchBlocks(url: string, firstAt: string, total: number, dest: string, signal: AbortSignal, progress: (bytes: number) => void, t: FetchTuning): Promise<void> {
  const part = `${dest}.part`
  const mapFile = `${part}.json`
  const count = Math.ceil(total / t.block)
  const sizeOf = (i: number): number => Math.min(total, (i + 1) * t.block) - i * t.block
  let have = (await fs.stat(part).catch(() => null))?.size ?? 0
  const saved = await fs
    .readFile(mapFile, 'utf8')
    .then((s) => JSON.parse(s) as BlockMap)
    .catch(() => null)
  const done = new Set<number>()
  if (saved && saved.size === total && saved.block === t.block && have) {
    for (const i of saved.done) if (Number.isInteger(i) && i >= 0 && i < count) done.add(i)
  } else if (!saved && have && have <= total) {
    // A part from a download over one connection (before 1.9.5) holds the file from its start:
    // the blocks it covers whole are kept.
    for (let i = 0; i < count && i * t.block + sizeOf(i) <= have; i++) done.add(i)
  } else if (have) {
    await fs.rm(part, { force: true })
    have = 0
  }
  const kept = [...done].reduce((n, i) => n + sizeOf(i), 0)
  if (kept) progress(kept)

  // Stopping, or one block failing for good, stops every connection.
  const inner = new AbortController()
  const stop = (): void => inner.abort()
  signal.addEventListener('abort', stop, { once: true })
  const file = await fs.open(part, have ? 'r+' : 'w+')
  let saving: Promise<void> = Promise.resolve()
  const remember = (): void => {
    const body = JSON.stringify({ size: total, block: t.block, done: [...done].sort((a, b) => a - b) } satisfies BlockMap)
    saving = saving.then(() => fs.writeFile(mapFile, body)).catch(() => undefined)
  }
  remember()
  let at = firstAt
  let fresh: Promise<string> | null = null
  /** A signed CDN address that has run out is asked for again, once for every block waiting on it. */
  const refresh = (was: string): Promise<string> => {
    if (at !== was) return Promise.resolve(at)
    fresh ??= probe(url, inner.signal)
      .then((p) => {
        if (!p) throw endedEarly()
        return (at = p.at)
      })
      .finally(() => (fresh = null))
    return fresh
  }

  const fetchBlock = async (i: number): Promise<void> => {
    const start = i * t.block
    const want = sizeOf(i)
    for (let attempt = 1; ; attempt++) {
      let got = 0
      try {
        const from = at
        const res = await fetch(from, { signal: inner.signal, headers: { range: `bytes=${start}-${start + want - 1}` } })
        if (res.status === 401 || res.status === 403 || res.status === 410) {
          await res.body?.cancel().catch(() => undefined)
          if (attempt >= BLOCK_TRIES) throw failedWith(res.status)
          await refresh(from)
          continue
        }
        if (res.status !== 206 || !res.body) {
          await res.body?.cancel().catch(() => undefined)
          throw failedWith(res.status)
        }
        // Written a megabyte at a time rather than in the small pieces the network hands over.
        let held: Uint8Array[] = []
        let heldBytes = 0
        const flush = async (): Promise<void> => {
          if (!heldBytes) return
          const buf = Buffer.concat(held, heldBytes)
          held = []
          heldBytes = 0
          if (got + buf.byteLength > want) throw mismatch()
          await file.write(buf, 0, buf.byteLength, start + got)
          got += buf.byteLength
          progress(buf.byteLength)
        }
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          held.push(chunk)
          heldBytes += chunk.byteLength
          if (heldBytes >= WRITE_AT) await flush()
        }
        await flush()
        if (got !== want) throw endedEarly()
        return
      } catch (err) {
        if (got) progress(-got)
        if (inner.signal.aborted || attempt >= BLOCK_TRIES || final.has(err as Error)) throw err
        // A dropped connection is tried again after a moment; the other blocks carry on meanwhile.
        await new Promise((r) => setTimeout(r, 400 * attempt))
      }
    }
  }

  const queue = Array.from({ length: count }, (_, i) => i).filter((i) => !done.has(i))
  let failure: unknown = null
  const worker = async (): Promise<void> => {
    while (queue.length && !inner.signal.aborted) {
      const i = queue.shift() as number
      try {
        await fetchBlock(i)
      } catch (err) {
        failure ??= err
        stop()
        return
      }
      done.add(i)
      remember()
    }
  }
  try {
    if (have > total) await file.truncate(total)
    await Promise.all(Array.from({ length: Math.min(t.connections, queue.length) }, worker))
  } finally {
    signal.removeEventListener('abort', stop)
    await file.close()
    await saving
  }
  if (signal.aborted) throw new Error('Stopped.')
  if (failure) throw failure
  const got = (await fs.stat(part)).size
  if (done.size !== count || got !== total) throw got < total ? endedEarly() : mismatch()
  await fs.rename(part, dest)
  await fs.rm(mapFile, { force: true })
}

/** A file over one connection, resumed from the .part if it's there. */
async function fetchWhole(url: string, dest: string, signal: AbortSignal, progress: (bytes: number) => void): Promise<void> {
  const part = `${dest}.part`
  const have = (await fs.stat(part).catch(() => null))?.size ?? 0
  if (have) progress(have)
  const res = await fetch(url, { signal, headers: have ? { range: `bytes=${have}-` } : {} })
  // The part on disk is already as long as the file (or longer): it can't be picked up, so it starts over.
  if (res.status === 416 && have) {
    await fs.rm(part, { force: true })
    progress(-have)
    return fetchWhole(url, dest, signal, progress)
  }
  if (!res.ok || !res.body) throw failedWith(res.status)
  const resumed = res.status === 206
  if (have && !resumed) progress(-have)
  // How long the whole file should be, when the server says (and isn't sending it compressed).
  const whole = res.headers.get('content-encoding') ? NaN : resumed ? Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1]) : Number(res.headers.get('content-length') ?? NaN)
  const out = createWriteStream(part, { flags: resumed ? 'a' : 'w' })
  // A disk that fills, or a file that can't be written, fails this download with its reason.
  const failed: { error?: Error } = {}
  out.on('error', (err) => (failed.error = err))
  try {
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      if (failed.error) throw failed.error
      if (!out.write(chunk))
        await new Promise<void>((r) => {
          const go = (): void => {
            out.off('drain', go)
            out.off('error', go)
            r()
          }
          out.once('drain', go)
          out.once('error', go)
        })
      progress(chunk.byteLength)
    }
  } finally {
    await new Promise<void>((r) => {
      if (out.destroyed) return r()
      out.once('close', () => r())
      out.end()
    })
  }
  if (failed.error) throw failed.error
  // A connection that drops can end the stream quietly; a short file would load as a broken model.
  const got = (await fs.stat(part)).size
  if (whole > 0 && got !== whole) throw got < whole ? endedEarly() : mismatch()
  await fs.rename(part, dest)
}

/** Sends a model to the Recycle Bin (a model in parts goes as its folder). */
export async function removeModel(name: string): Promise<void> {
  const full = join(modelsFolder(), name)
  if (!name || name !== basename(name) || relative(modelsFolder(), full).startsWith('..')) throw new Error(t('That model is not in the models folder.'))
  await shell.trashItem(full)
  const { options } = settings()
  if (options[name]) save({ options: Object.fromEntries(Object.entries(options).filter(([n]) => n !== name)) })
  if (engine) await restartEngine()
  announce()
}

/**
 * One model's own settings, each kept only when it is one llama.cpp can take; llama.cpp restarts
 * to take them (unloading what it had loaded). Extra settings it does not know are refused here,
 * as one in the presets file would stop it from starting at all.
 */
export async function setModelOptions(name: string, options: LocalModelOptions | null): Promise<void> {
  const all = { ...settings().options }
  const clean = options && (await cleanOptions(name, options))
  if (clean && hasOptions(clean)) all[name] = clean
  else delete all[name]
  save({ options: all })
  if (engine) await restartEngine()
  announce()
}

const whole = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : undefined

async function cleanOptions(name: string, o: LocalModelOptions): Promise<LocalModelOptions> {
  const gpu = (['auto', 'all', 'none', 'experts', 'layers'] as const).includes(o.gpu) ? o.gpu : 'auto'
  const extra = (o.extra ?? '').trim()
  if (extra) {
    const { problems } = parseExtra(extra, await knownOptions())
    if (problems.length) throw new Error(problems.join(' '))
  }
  const others = (await localModels()).map((m) => m.name).filter((n) => n !== name)
  const out: LocalModelOptions = {
    ctx: whole(o.ctx, 512, 1_048_576) ?? null,
    gpu,
    ...(gpu === 'layers' ? { layers: whole(o.layers, 0, 999) ?? 0 } : {}),
    ...(gpu === 'experts' && whole(o.moeLayers, 1, 999) ? { moeLayers: whole(o.moeLayers, 1, 999) } : {}),
    ...(o.kv === 'q8_0' || o.kv === 'q4_0' ? { kv: o.kv } : {}),
    ...(whole(o.threads, 1, 512) ? { threads: whole(o.threads, 1, 512) } : {}),
    ...(whole(o.batch, 32, 65_536) ? { batch: whole(o.batch, 32, 65_536) } : {}),
    ...(whole(o.ubatch, 32, 65_536) ? { ubatch: whole(o.ubatch, 32, 65_536) } : {}),
    ...(o.flash === 'on' || o.flash === 'off' ? { flash: o.flash } : {}),
    ...(whole(o.parallel, 1, 64) ? { parallel: whole(o.parallel, 1, 64) } : {}),
    ...(o.kvOffload === false ? { kvOffload: false } : {}),
    ...(o.load && ['mmap', 'mlock', 'mmap+mlock', 'none'].includes(o.load) ? { load: o.load } : {}),
    ...(whole(o.checkpoints, 0, 1024) !== undefined ? { checkpoints: whole(o.checkpoints, 0, 1024) } : {}),
    ...(o.draft && others.includes(o.draft) ? { draft: o.draft, ...(whole(o.draftMax, 1, 64) ? { draftMax: whole(o.draftMax, 1, 64) } : {}) } : {}),
    ...(extra ? { extra } : {})
  }
  return out
}

/** The settings the installed llama.cpp lists in its help, by every name each goes by; read once for each copy of it. */
const helpCache = new Map<string, Promise<Map<string, string> | null>>()
export function knownOptions(): Promise<Map<string, string> | null> {
  const command = engineOverride?.command ?? engineProgram()
  if (!command) return Promise.resolve(null)
  const args = [...(engineOverride?.args ?? []), '--help']
  const key = [command, ...args].join('\u0000')
  let got = helpCache.get(key)
  if (!got) {
    got = engineOverride
      ? new Promise((resolve) =>
          execFile(command, args, { windowsHide: true, cwd: dirname(command), timeout: 15_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, ...engineOverride?.env } }, (err, stdout, stderr) => {
            const groups = helpOptions(`${stdout}\n${stderr}`)
            resolve(groups.size > 20 ? groups : null)
          })
        )
      : runProgram(command, ['--help'], 15_000).then(({ said }) => {
          const groups = helpOptions(said)
          return groups.size > 20 ? groups : null
        })
    helpCache.set(key, got)
    // A failed read is tried again next time, in case llama.cpp was being updated.
    void got.then((g) => g || helpCache.delete(key))
  }
  return got
}

/** A model in the folder as one file llama.cpp can open: the file itself, or the first part of a model in parts. */
async function modelFile(name: string): Promise<string | null> {
  const full = join(modelsFolder(), name)
  const st = await fs.stat(full).catch(() => null)
  if (!st) return null
  if (st.isFile()) return full
  const parts = (await fs.readdir(full).catch(() => [] as string[])).filter((f) => /\.gguf$/i.test(f) && !isSidecar(f)).sort()
  return parts.length ? join(full, parts[0]) : null
}

/** A model's settings as llama.cpp's own names and values, in the order they are written. */
export async function presetLines(o: LocalModelOptions, known: Map<string, string> | null): Promise<[string, string][]> {
  const out: [string, string][] = []
  if (o.ctx) out.push(['c', String(o.ctx)])
  if (o.gpu === 'all' || o.gpu === 'none') out.push(['n-gpu-layers', o.gpu === 'all' ? 'all' : '0'])
  if (o.gpu === 'layers') out.push(['n-gpu-layers', String(o.layers ?? 0)])
  // Everything on the card but the experts, which go in system memory: llama.cpp's own recipe.
  if (o.gpu === 'experts') out.push(['n-gpu-layers', 'all'], o.moeLayers ? ['n-cpu-moe', String(o.moeLayers)] : ['cpu-moe', 'true'])
  if (o.kv && o.kv !== 'f16') out.push(['cache-type-k', o.kv], ['cache-type-v', o.kv])
  if (o.flash) out.push(['flash-attn', o.flash])
  if (o.threads) out.push(['threads', String(o.threads)])
  if (o.batch) out.push(['batch-size', String(o.batch)])
  if (o.ubatch) out.push(['ubatch-size', String(o.ubatch)])
  if (o.parallel) out.push(['parallel', String(o.parallel)])
  if (o.kvOffload === false) out.push(['no-kv-offload', 'true'])
  if (o.load) out.push(['load-mode', o.load])
  if (o.checkpoints !== undefined) out.push(['ctx-checkpoints', String(o.checkpoints)])
  const draft = o.draft ? await modelFile(o.draft) : null
  if (draft) {
    out.push(['spec-type', 'draft-simple'], ['model-draft', draft])
    if (o.draftMax) out.push(['spec-draft-n-max', String(o.draftMax)])
  }
  // The user's own come last and win over the same setting above, under whichever name; one the
  // installed llama.cpp does not know (after an update, say) is left out rather than stop it starting.
  const extra = o.extra ? parseExtra(o.extra, known).settings : []
  const groupOf = (k: string): string => known?.get(k) ?? k
  const theirs = new Set(extra.map(([k]) => groupOf(k)))
  return [...out.filter(([k]) => !theirs.has(groupOf(k)) && (!known || known.has(k))), ...(known ? extra : [])]
}

const presetsFile = (): string => join(app.getPath('userData'), 'llama.cpp', 'presets.ini')

/**
 * llama.cpp's presets file: a section per model with settings of its own, named as the router
 * lists the model. Without any, the file isn't used and llama.cpp fits each model itself.
 */
export async function writePresets(): Promise<string | null> {
  const entries = Object.entries(settings().options)
  if (!entries.length) return null
  const known = await knownOptions()
  const lines = ['version = 1', '']
  for (const [name, o] of entries) {
    lines.push(`[${serverId(name)}]`)
    for (const [k, v] of await presetLines(o, known)) lines.push(`${k} = ${v}`)
    lines.push('')
  }
  await fs.mkdir(dirname(presetsFile()), { recursive: true })
  await fs.writeFile(presetsFile(), lines.join('\n'))
  return presetsFile()
}

export async function setModelsFolder(folder: string): Promise<void> {
  save({ folder })
  if (engine) await restartEngine()
  announce()
}

// ——— llama.cpp ———

interface Release {
  tag_name: string
  html_url?: string
  published_at?: string
  /** `digest` is GitHub's own "sha256:…" of the file as it was uploaded. */
  assets: { name: string; size: number; browser_download_url: string; digest?: string | null }[]
}

/**
 * Unpacks a downloaded zip where it lies, once it matches GitHub's digest; one that doesn't, or
 * comes without one, is thrown away. Everything GitHub has taken in since 2025 carries one.
 */
export async function unpack(zip: string, digest?: string | null): Promise<void> {
  const want = /^sha256:([0-9a-f]{64})$/i.exec(digest ?? '')?.[1].toLowerCase()
  const hash = createHash('sha256')
  if (want) for await (const chunk of createReadStream(zip)) hash.update(chunk as Buffer)
  if (!want || hash.digest('hex') !== want) {
    await fs.unlink(zip).catch(() => undefined)
    throw new Error(want ? t("The download didn't match GitHub's checksum, so it was thrown away. Try again.") : t('GitHub gave no checksum for this download, so it was thrown away.'))
  }
  // Windows' own tar unpacks zip files. It runs in the folder, as it can't take every letter in a path.
  await new Promise<void>((resolve, reject) => execFile(TAR, ['-xf', basename(zip)], { windowsHide: true, cwd: dirname(zip) }, (err) => (err ? reject(err) : resolve())))
  await fs.unlink(zip).catch(() => undefined)
}

export interface EnginePick {
  tag: string
  kind: string
  url: string
  size: number
  digest?: string | null
  /** The release page, and when it came out. */
  page?: string
  date?: string
}

/** The newest Windows build of llama.cpp for this PC: Vulkan (any recent graphics card) when there's a card, else the plain one. */
export function pickEngine(releases: Release[], gpu: boolean): EnginePick | null {
  for (const kind of gpu ? ['vulkan', 'cpu'] : ['cpu']) {
    for (const r of releases) {
      const asset = r.assets.find((a) => new RegExp(`-bin-win-${kind}-x64\\.zip$`).test(a.name))
      if (asset) return { tag: r.tag_name, kind, url: asset.browser_download_url, size: asset.size, ...(asset.digest ? { digest: asset.digest } : {}), ...(r.html_url ? { page: r.html_url } : {}), ...(r.published_at ? { date: r.published_at } : {}) }
    }
  }
  return null
}

/** A build's number, from its tag (b12977) or from what the program says of itself. */
export const buildOf = (text: string): number | null => Number(/^b(\d+)$/.exec(text.trim())?.[1] ?? /\(build (\d+)|^version: (\d+) \(/m.exec(text)?.slice(1).find(Boolean) ?? NaN) || null

/**
 * The build to offer. llama.cpp makes several a day, all marked as previews; now and then one
 * becomes a stable release, which names its build in nightly-tag.txt. Stable follows those, and
 * Newest takes the latest build.
 */
async function offered(channel: EngineChannel, gpu: boolean): Promise<(EnginePick & { stable: string | null }) | null> {
  if (channel === 'newest') {
    const pick = pickEngine(await getJson<Release[]>(`${GITHUB}/releases?per_page=10`), gpu)
    return pick && { ...pick, stable: null }
  }
  const latest = await getJson<Release>(`${GITHUB}/releases/latest`)
  const named = latest.assets.find((a) => a.name === 'nightly-tag.txt')
  let release = latest
  if (named) {
    const res = await fetch(named.browser_download_url)
    const tag = res.ok ? (await res.text()).trim() : ''
    if (!buildOf(tag)) throw new Error(t("llama.cpp's stable release {release} doesn't say which build it is.", { release: latest.tag_name }))
    release = await getJson<Release>(`${GITHUB}/releases/tags/${tag}`)
  }
  const pick = pickEngine([release], gpu)
  return pick && { ...pick, page: latest.html_url ?? pick.page, stable: latest.tag_name }
}

type EngineChannel = 'stable' | 'newest'
interface EngineCheck {
  at: number
  /** What was offered, whether or not it is newer than the one in use. */
  pick: (EnginePick & { stable: string | null }) | null
  channel: EngineChannel
}
const CHECK_KEY = 'localModels.check'
const DAY = 24 * 60 * 60 * 1000

let installing: { done: number; total: number; testing?: boolean } | null = null
let engineError: string | null = null
let checking = false
let checkError: string | null = null

const llamaDir = (): string => join(app.getPath('userData'), 'llama.cpp')

/** A newer build than the one in use, on the chosen track, if the last look found one. */
function newer(): (EnginePick & { stable: string | null }) | null {
  const s = settings()
  const check = kvGet<EngineCheck>(CHECK_KEY)
  const pick = check?.channel === (s.channel ?? 'stable') ? check.pick : null
  if (!pick) return null
  const have = buildOf(s.engine?.version ?? '')
  return !have || (buildOf(pick.tag) ?? 0) > have ? pick : null
}

/** Looks on GitHub for a newer build: once a day when the page opens, or now when you ask. */
export async function checkEngine(now = false): Promise<void> {
  const s = settings()
  const last = kvGet<EngineCheck>(CHECK_KEY)
  if (checking || !s.engine || (!now && last && last.channel === (s.channel ?? 'stable') && Date.now() - last.at < DAY)) return
  checking = true
  checkError = null
  announce()
  try {
    const channel = s.channel ?? 'stable'
    kvSet(CHECK_KEY, { at: Date.now(), pick: await offered(channel, !!(await hardware()).gpu), channel } satisfies EngineCheck)
  } catch (err) {
    checkError = t("Couldn't look for a newer llama.cpp: {message}", { message: (err as Error).message })
    note(__HERE__, Problem.LlamaCheck, because(err))
  } finally {
    checking = false
    announce()
  }
}

export async function setEngineChannel(channel: EngineChannel): Promise<void> {
  save({ channel })
  await checkEngine(true)
}

/** Runs a copy of llama.cpp for a moment, as a test or to read its help. */
function runProgram(exe: string, args: string[], timeout: number): Promise<{ ok: boolean; said: string; why: string }> {
  const [command, all] = runAsNode ? [runAsNode, [exe, ...args]] : [exe, args]
  return new Promise((resolve) =>
    execFile(command, all, { windowsHide: true, cwd: dirname(exe), timeout, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, ...(runAsNode ? { ELECTRON_RUN_AS_NODE: '1' } : {}) } }, (err, stdout, stderr) =>
      resolve({ ok: !err, said: `${stdout}\n${stderr}`, why: !err ? '' : err.killed ? tn("It hadn't answered after {n} seconds.", timeout / 1000, { one: "It hadn't answered after {n} second." }) : t('It ended with error {code}.', { code: err.code ?? err.signal ?? '?' }) })
    )
  )
}

/** Whether the server started and answers. */
const upNow = (): boolean => !!engine && !starting

/**
 * Fetches llama.cpp's server from its official GitHub releases and unpacks it beside Tasogare's
 * data. A new copy is run once to see that it works on this PC before it is used; then the
 * server moves over to it, and if it won't start there it goes back to the copy before. That one
 * is kept, so you can go back to it later too; older ones go to the Recycle Bin.
 */
export async function installEngine(): Promise<void> {
  if (installing) return
  engineError = null
  const s = settings()
  const old = s.engine
  let dir: string | null = null
  try {
    // Asked again rather than taken from the last look, so what is checked is what GitHub has now.
    const found = await offered(s.channel ?? 'stable', !!(await hardware()).gpu)
    const pick = found && (!old || (buildOf(found.tag) ?? 0) > (buildOf(old.version) ?? 0)) ? found : null
    if (!pick) throw new Error(old ? t('There is no newer llama.cpp to get. Look again with Check for updates.') : t('No Windows build of llama.cpp was found in its latest releases.'))
    if (!pick.digest) throw new Error(t("GitHub gave no checksum for llama.cpp {tag}, so Tasogare won't install it.", { tag: pick.tag }))
    installing = { done: 0, total: pick.size }
    announce()
    const name = `${pick.tag}-${pick.kind}`
    dir = join(llamaDir(), name)
    // A copy left from before (one that failed its test, say) is never trusted: it comes again.
    if (await fs.stat(dir).catch(() => null)) {
      if (old && ownProgram(old.exe, llamaDir())?.startsWith(dir + sep)) throw new Error(t('llama.cpp {tag} is the one in use.', { tag: pick.tag }))
      await shell.trashItem(dir)
    }
    await fs.mkdir(dir, { recursive: true })
    const zip = join(dir, 'llama.zip')
    await fetchTo(pick.url, zip, new AbortController().signal, (n) => {
      if (installing) installing.done += n
      announceSoon()
    })
    await unpack(zip, pick.digest)
    const exe = await findFile(dir, 'llama-server.exe')
    if (!exe) throw new Error(t("The llama.cpp download didn't hold llama-server.exe."))
    installing = { ...installing, testing: true }
    announce()
    const test = await runProgram(exe, ['--version'], 30_000)
    if (!test.ok || buildOf(test.said) !== buildOf(pick.tag)) throw new Error(sentences(old ? t("llama.cpp {tag} didn't run on this PC, so Tasogare kept {old}.", { tag: pick.tag, old: old.version }) : t("llama.cpp {tag} didn't run on this PC.", { tag: pick.tag }), test.why, test.said.trim().split(/\r?\n/).slice(-1)[0]))
    dir = null
    await moveTo({ version: pick.tag, kind: pick.kind, exe }, old, true)
  } catch (err) {
    engineError = (err as Error).message
    note(__HERE__, Problem.LlamaGet, because(err))
    if (dir) await shell.trashItem(dir).catch(() => fs.rm(dir!, { recursive: true, force: true }).catch(() => undefined))
  } finally {
    installing = null
    announce()
  }
}

/** Goes back to the copy used before the last update. */
export async function goBackEngine(): Promise<void> {
  const { engine: now, previous } = settings()
  if (!previous || installing || !ownProgram(previous.exe, llamaDir())) return
  engineError = null
  await moveTo(previous, now, false)
  announce()
}

/**
 * Has the server run `next`, keeping `from` to go back to. When `next` won't start it goes back to
 * `from`; a new copy is then thrown away, and one gone back to stays where it was.
 */
async function moveTo(next: Build, from: Build | null, fresh: boolean): Promise<void> {
  const before = settings().previous ?? null
  const run = !!engine || settings().autoStart
  if (engine) await stopAndWait()
  save({ engine: next, previous: from })
  helpCache.clear()
  if (run) await startEngine()
  if (run && !upNow() && from) {
    const why = engineError
    await stopAndWait()
    save({ engine: from, previous: fresh ? before : next })
    helpCache.clear()
    await startEngine()
    engineError = sentences(t("llama.cpp {tag} didn't start, so Tasogare went back to {old}.", { tag: next.version, old: from.version }), why)
  }
  await tidyCopies()
}

/** Copies other than the one in use and the one before it go to the Recycle Bin. */
async function tidyCopies(): Promise<void> {
  const { engine: now, previous } = settings()
  const keep = [now, previous].flatMap((b) => (b ? [ownProgram(b.exe, llamaDir())] : [])).filter(Boolean) as string[]
  for (const e of await fs.readdir(llamaDir(), { withFileTypes: true }).catch(() => [])) {
    const full = join(llamaDir(), e.name)
    if (e.isDirectory() && /^b\d+-[a-z0-9.-]+$/.test(e.name) && !keep.some((k) => k.startsWith(full + sep))) await shell.trashItem(full).catch(() => undefined)
  }
}

/**
 * A downloaded program as the settings remember it, looked for in Tasogare's own folder: settings
 * can come from someone else's backup, and data that was moved is somewhere else now.
 */
export function ownProgram(stored: string | undefined, folder: string): string | undefined {
  const parts = (stored ?? '').split(/[\\/]/)
  const at = parts.lastIndexOf(basename(folder))
  const full = at < 0 ? '' : resolve(folder, ...parts.slice(at + 1))
  return full.startsWith(folder + sep) ? full : undefined
}
const engineProgram = (): string | undefined => ownProgram(settings().engine?.exe, join(app.getPath('userData'), 'llama.cpp'))

export async function findFile(dir: string, name: string): Promise<string | null> {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const full = join(dir, e.name)
    if (e.isFile() && e.name.toLowerCase() === name) return full
    if (e.isDirectory()) {
      const found = await findFile(full, name)
      if (found) return found
    }
  }
  return null
}

let engine: ChildProcess | null = null
const KEYED = { authorization: `Bearer ${ENGINE_KEY}` }
let port: number | null = null
let starting = false
let lastOutput = ''

const freePort = (want: number): Promise<number> =>
  new Promise((resolve) => {
    const probe = createServer()
    probe.once('error', () => {
      const any = createServer()
      any.listen(0, '127.0.0.1', () => {
        const p = (any.address() as { port: number }).port
        any.close(() => resolve(p))
      })
    })
    probe.listen(want, '127.0.0.1', () => probe.close(() => resolve(want)))
  })

/**
 * Starts llama.cpp's server in router mode over the models folder: one server for every model
 * there, loading the one a chat asks for (one at a time, fitted to the graphics card). It becomes
 * the This PC provider.
 */
export async function startEngine(): Promise<void> {
  const s = settings()
  if (engine || starting || (!s.engine && !engineOverride)) return
  starting = true
  engineError = null
  announce()
  try {
    await fs.mkdir(modelsFolder(), { recursive: true })
    port = await freePort(39281)
    const presets = await writePresets()
    const args = ['--models-dir', modelsFolder(), ...(presets ? ['--models-preset', presets] : []), '--host', '127.0.0.1', '--port', String(port), '--models-max', '1']
    const program = engineProgram() ?? ''
    const [command, first] = engineOverride ? [engineOverride.command, engineOverride.args] : runAsNode ? [runAsNode, [program]] : [program, []]
    lastOutput = ''
    const child = spawn(command, [...first, ...args], { windowsHide: true, cwd: dirname(engineOverride ? command : program), env: { ...process.env, ...engineOverride?.env, ...(runAsNode && !engineOverride ? { ELECTRON_RUN_AS_NODE: '1' } : {}), LLAMA_API_KEY: ENGINE_KEY } })
    engine = child
    const keep = (d: Buffer): void => void (lastOutput = (lastOutput + d.toString()).slice(-4000))
    child.stdout?.on('data', keep)
    child.stderr?.on('data', keep)
    // A program that can't be run at all (moved, blocked) reports here rather than exiting.
    child.on('error', (err) => {
      if (engine !== child) return
      engine = null
      port = null
      engineError = t("llama.cpp couldn't start: {message}", { message: err.message })
      note(__HERE__, Problem.LlamaRun, because(err))
      announce()
    })
    child.on('exit', (code) => {
      if (engine !== child) return
      engine = null
      port = null
      if (code) {
        engineError = sentences(t('llama.cpp stopped (code {code}).', { code }), lastOutput.trim().split(/\r?\n/).slice(-2).join(' '))
        note(__HERE__, Problem.LlamaRun, system(code))
      }
      announce()
    })
    // Up when it answers its health check (within half a minute).
    const base = `http://127.0.0.1:${port}`
    for (let end = Date.now() + 30_000; ; ) {
      if (!engine) throw new Error(engineError ?? t('llama.cpp stopped as it started.'))
      const ok = await fetch(`${base}/health`).then((r) => r.ok).catch(() => false)
      if (ok) break
      if (Date.now() > end) {
        note(__HERE__, Problem.LlamaRun)
        throw new Error(t("llama.cpp didn't start within 30 seconds."))
      }
      await new Promise((r) => setTimeout(r, 250))
    }
    const had = getProviders().find((p) => p.id === THIS_PC)
    runningProvider(port, had?.shownModels ?? [])
  } catch (err) {
    engineError = (err as Error).message
    stopEngine()
  } finally {
    starting = false
    announce()
  }
}

export function stopEngine(): void {
  const child = engine
  engine = null
  port = null
  child?.kill()
  announce()
}

/** Stops the server and waits for its program to let go of its files, so its folder can be moved or thrown away. */
async function stopAndWait(): Promise<void> {
  const child = engine
  stopEngine()
  for (let end = Date.now() + 10_000; starting && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50))
  if (child && child.exitCode === null && child.signalCode === null) await new Promise((r) => (child.once('exit', r), setTimeout(r, 5000)))
}

async function restartEngine(): Promise<void> {
  stopEngine()
  // A start still under way sees the stop and gives up; wait for that, or the new start is turned away and nothing runs.
  for (let end = Date.now() + 10_000; starting && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50))
  await new Promise((r) => setTimeout(r, 300))
  await startEngine()
}

/** A newly downloaded model appears in the model picker straight away. */
async function showModel(name: string): Promise<void> {
  const provider = getProviders().find((p) => p.id === THIS_PC)
  if (!provider?.baseUrl || !engine) return
  const listed = await getJson<{ data?: { id: string }[] }>(`${provider.baseUrl}/models`, KEYED).catch(() => ({ data: [] }))
  const stem = name.replace(/\.gguf$/i, '')
  const id = listed.data?.find((m) => m.id === stem || m.id === name || m.id.includes(stem))?.id
  if (id && !provider.shownModels?.includes(id)) saveProvider({ ...provider, shownModels: [...(provider.shownModels ?? []), id] })
}

export function setAutoStart(on: boolean): void {
  save({ autoStart: on })
  announce()
}

/** On launch: the server starts in the background if it's installed and set to. */
export function initLocalModels(): void {
  const s = settings()
  if (s.engine && s.autoStart) void startEngine()
  app.on('will-quit', () => engine?.kill())
}

type Device = { kind?: string; model?: number; context?: number; compute?: number }
type RouterModel = { id: string; status?: { value?: string }; memory?: { effective?: { n_ctx?: number; devices?: Device[] } | null } }

/** What the server has loaded, and the memory each took on the graphics card and in system memory. */
async function loadedModels(): Promise<LoadedModel[]> {
  if (!engine || starting || !port) return []
  const list = await fetch(`http://127.0.0.1:${port}/models`, { headers: KEYED, signal: AbortSignal.timeout(1500) })
    .then((r) => (r.ok ? (r.json() as Promise<{ data?: RouterModel[] }>) : { data: [] }))
    .catch(() => ({ data: [] as RouterModel[] }))
  const used = (devices: Device[], kind: string): number => devices.filter((d) => (d.kind === 'host') === (kind === 'host')).reduce((n, d) => n + (d.model ?? 0) + (d.context ?? 0) + (d.compute ?? 0), 0)
  return (list.data ?? [])
    .filter((m) => m.status?.value === 'loaded' || m.status?.value === 'loading' || m.status?.value === 'sleeping')
    .map((m) => {
      const eff = m.memory?.effective
      return { id: m.id, state: m.status?.value as LoadedModel['state'], ctx: eff?.n_ctx ?? null, gpu: used(eff?.devices ?? [], 'device'), ram: used(eff?.devices ?? [], 'host') }
    })
}

/**
 * The context a model on this PC runs with: what llama.cpp loaded it with, else the context set
 * for it on the Models page; null when neither is known (llama.cpp then picks one itself).
 */
export async function contextOf(id: string): Promise<number | null> {
  const loaded = (await loadedModels()).find((m) => m.id === id)?.ctx
  if (loaded) return loaded
  return Object.entries(settings().options).find(([name]) => serverId(name) === id)?.[1].ctx ?? null
}

/** Frees the memory a loaded model holds; the next chat with it loads it again. */
export async function unloadModel(id: string): Promise<void> {
  if (!port) return
  await fetch(`http://127.0.0.1:${port}/models/unload`, { method: 'POST', headers: { ...KEYED, 'content-type': 'application/json' }, body: JSON.stringify({ model: id }) }).catch(() => undefined)
  announce()
}

// ——— State for the window ———

/** Whether llama.cpp is running, or on its way up. */
export function engineUp(): boolean {
  return !!engine
}

export async function localState(): Promise<LocalState> {
  const s = settings()
  const up = newer()
  return {
    hardware: await hardware(),
    folder: modelsFolder(),
    models: await localModels(),
    downloads: [...downloads.values()].map(({ controller: _, ...d }) => d),
    engine: {
      version: s.engine?.version ?? null,
      kind: s.engine?.kind ?? null,
      previous: s.previous && ownProgram(s.previous.exe, llamaDir()) ? s.previous.version : null,
      channel: s.channel ?? 'stable',
      newer: up && { tag: up.tag, size: up.size, page: up.page ?? null, date: up.date ?? null, stable: up.stable },
      checked: kvGet<EngineCheck>(CHECK_KEY)?.at ?? null,
      checking,
      checkError,
      installing,
      running: !!engine && !starting,
      starting,
      port,
      error: engineError,
      loaded: await loadedModels()
    },
    autoStart: s.autoStart
  }
}

function announce(): void {
  void localState().then((state) => {
    for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send('twilight:localModels', state)
  })
}

// Progress is sent at most a few times a second.
let soon: ReturnType<typeof setTimeout> | null = null
function announceSoon(): void {
  soon ??= setTimeout(() => {
    soon = null
    announce()
  }, 300)
}
