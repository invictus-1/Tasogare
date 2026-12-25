import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { OpenCodeState } from '@shared/story'
import { kvGet, kvSet } from '../db'
import { fetchTo, findFile, getJson, ownProgram, unpack } from '../localModels'
import { launch, openCodeEnv, runOpenCode, type OpenTurn } from './openCode'
import { cancelSignIn, checkSignIns, onSignIn, signIn, signInState, signOut } from './openCodeSignIns'
import { because, note, Problem } from '../problems'
import { engineWords } from '@shared/codeWords'
import { t } from '@shared/words'

// Getting OpenCode and keeping it up to date. Nothing is fetched until you ask. It comes from its
// official GitHub releases, and only a file that matches the checksum GitHub published with it is
// opened. A new copy is put beside the one in use and has to show it works, on a story of one line
// with a made-up model on this PC, before it takes over; the one before it is kept to go back to.

const RELEASES = 'https://api.github.com/repos/anomalyco/opencode/releases?per_page=40'
const FILES = ['opencode-windows-x64.zip', 'opencode-windows-x64-baseline.zip']
interface Tested {
  version: string
  digests: Record<string, string>
}
/**
 * The version this code was tried on. Nothing older is offered, as it may speak differently, and the
 * files are held to these checksums too, so not even its own release page can change them.
 */
const TESTED: Tested = {
  version: '2.5.1',
  digests: {
    'opencode-windows-x64.zip': 'sha256:0072544b2a8bc9c8abbd866c7989bf41e70e8ff003b077acec8edbe63e7fe430',
    'opencode-windows-x64-baseline.zip': 'sha256:7549fd91f1acc23178238ff41863ebfd9f6d749f970cba26344e85271d4fd4f9'
  }
}
/** A newer one is offered once it has been out this long, so one that is taken back never gets here. */
const SETTLED = 3 * 24 * 60 * 60 * 1000
const DAY = 24 * 60 * 60 * 1000

export interface OpenCodeRelease {
  tag_name: string
  draft?: boolean
  prerelease?: boolean
  published_at?: string
  assets: { name: string; size: number; browser_download_url: string; digest?: string | null }[]
}
interface Copy {
  version: string
  exe: string
}
interface Saved {
  current?: Copy
  previous?: Copy
  latest?: string
  checkedAt?: number
}

const saved = (): Saved => kvGet<Saved>('story.opencode') ?? {}
const save = (patch: Saved): void => kvSet('story.opencode', { ...saved(), ...patch })
const folder = (): string => join(app.getPath('userData'), 'opencode', 'versions')

let releases = RELEASES
let tested = TESTED
let test: Copy | null = null
/** The suite's own list of releases, and its stand-in for an installed copy. */
export function useTestReleases(url: string | null, installed: Copy | null = null): void {
  releases = url ?? RELEASES
  tested = url ? { version: '2.5.0', digests: {} } : TESTED
  test = installed
}

let busy: OpenCodeState['busy'] = null
let problem: string | null = null
let tell: () => void = () => {}
export const onOpenCode = (listener: () => void): void => void (tell = listener)
onSignIn(() => tell())

const copy = (c: Copy | undefined): Copy | null => {
  const exe = ownProgram(c?.exe, folder())
  return c && exe && existsSync(exe) ? { version: c.version, exe } : null
}

/** The copy in use, or null when there is none yet. */
export const openCodeProgram = (): Copy | null => test ?? copy(saved().current)

export function openCodeState(): OpenCodeState {
  const { latest } = saved()
  const installed = openCodeProgram()?.version ?? null
  return { installed, previous: copy(saved().previous)?.version ?? null, latest: latest && (!installed || newer(latest, installed)) ? latest : null, busy, problem, ...signInState() }
}

const needed = (): Copy => {
  const program = openCodeProgram()
  if (!program) throw new Error(t('Get OpenCode first.'))
  return program
}
/** Signing in to a service through OpenCode, and out again (openCodeSignIns.ts). */
export const signInOpenCode = (id: string): Promise<void> => signIn(needed().exe, id)
export const signOutOpenCode = (id: string): Promise<void> => signOut(needed().exe, id)
export const cancelOpenCodeSignIn = (): void => cancelSignIn()
export async function refreshSignIns(now = false): Promise<OpenCodeState> {
  await checkSignIns(openCodeProgram(), now)
  return openCodeState()
}

const numbers = (version: string): number[] => version.split('.').map(Number)
export function newer(a: string, b: string): boolean {
  const [x, y] = [numbers(a), numbers(b)]
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]
  return false
}

/**
 * The release to offer: the newest finished one of version 2, the one Tasogare knows how to talk
 * to, that has been out a few days and whose file for this PC has a checksum to hold it to. The one
 * Tasogare was tried on doesn't wait.
 */
export function pickRelease(list: OpenCodeRelease[], now = Date.now(), from = tested): { version: string; files: { url: string; size: number; digest: string }[] } | null {
  let best: ReturnType<typeof pickRelease> = null
  for (const r of list) {
    const version = /^v(2\.\d+\.\d+)$/.exec(r.tag_name)?.[1]
    if (!version || r.draft || r.prerelease || newer(from.version, version)) continue
    if (version !== from.version && !(now - Date.parse(r.published_at ?? '') >= SETTLED)) continue
    const files = FILES.flatMap((name) => {
      const a = r.assets.find((x) => x.name === name)
      const known = version === from.version ? (from.digests[name] ?? 'none') : a?.digest
      return a && /^sha256:[0-9a-f]{64}$/i.test(a.digest ?? '') && a.digest === known ? [{ url: a.browser_download_url, size: a.size, digest: a.digest! }] : []
    })
    if (files.length && (!best || newer(version, best.version))) best = { version, files }
  }
  return best
}

/** Looks for a newer release, once a day at most unless you ask. */
export async function checkOpenCode(now = false): Promise<OpenCodeState> {
  if (!now && Date.now() - (saved().checkedAt ?? 0) < DAY) return openCodeState()
  const pick = pickRelease(await getJson<OpenCodeRelease[]>(releases))
  save({ latest: pick?.version, checkedAt: Date.now() })
  return openCodeState()
}

/** Fetches the newest release, or the same one again, and puts it to use once it has shown it works. */
export async function installOpenCode(): Promise<void> {
  if (busy) return
  problem = null
  busy = { what: 'download', done: 0, total: 0 }
  tell()
  let timer: NodeJS.Timeout | null = null
  const soon = (): void => void (timer ??= setTimeout(() => ((timer = null), tell()), 200))
  try {
    const pick = pickRelease(await getJson<OpenCodeRelease[]>(releases))
    if (!pick) throw new Error(t('No OpenCode release for this PC with a checksum was found. Try again in a few days.'))
    save({ latest: pick.version, checkedAt: Date.now() })
    let exe: string | null = null
    for (const [i, file] of pick.files.entries()) {
      busy = { what: 'download', done: 0, total: file.size }
      tell()
      const dir = await fs.mkdir(folder(), { recursive: true }).then(() => fs.mkdtemp(join(folder(), `${pick.version}-`)))
      try {
        const zip = join(dir, 'opencode.zip')
        await fetchTo(file.url, zip, new AbortController().signal, (n) => {
          if (busy) busy.done += n
          soon()
        })
        await unpack(zip, file.digest)
        const found = await findFile(dir, 'opencode.exe')
        if (!found) throw new Error(t("The download didn't hold opencode.exe."))
        busy = { what: 'test', done: 0, total: 0 }
        tell()
        await proveOpenCode(found, pick.version)
        exe = found
        break
      } catch (err) {
        await discard(dir)
        // The usual build needs a processor from the last ten years or so; the other one doesn't.
        if ((err as { exitCode?: number }).exitCode !== ILLEGAL_INSTRUCTION || i === pick.files.length - 1) throw err
      }
    }
    const before = copy(saved().current)
    const old = copy(saved().previous)
    save({ current: { version: pick.version, exe: exe! }, previous: before ?? undefined })
    if (old && old.exe !== before?.exe) await discard(join(old.exe, '..'))
  } catch (err) {
    problem = engineWords(err instanceof Error ? err.message : String(err))
    note(__HERE__, Problem.OpenCodeGet, because(err))
  } finally {
    if (timer) clearTimeout(timer)
    busy = null
    tell()
  }
}

const ILLEGAL_INSTRUCTION = 0xc000001d

/** Only ever a folder of its own making, inside the versions folder. */
async function discard(dir: string): Promise<void> {
  if (ownProgram(join(dir, 'x'), folder())) await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
}

/** Puts the copy before this one back in use. */
export function goBackOpenCode(): OpenCodeState {
  const { current } = saved()
  const previous = copy(saved().previous)
  if (previous && !busy) save({ current: previous, previous: current })
  problem = null
  tell()
  return openCodeState()
}

const versionOf = (exe: string): Promise<string> =>
  new Promise((done, fail) =>
    execFile(...launch(exe, ['--version']), { windowsHide: true, timeout: 60_000, env: openCodeEnv('', '', null) }, (err, out) =>
      err ? fail(Object.assign(new Error(`OpenCode couldn't start: ${err.message.split('\n')[0]}`), { exitCode: (err as { code?: unknown }).code })) : done(/\d+\.\d+\.\d+/.exec(String(out))?.[0] ?? '')
    )
  )

type Given = { tools?: { function: { name: string } }[]; messages: { role: string; content: unknown }[] }

/** One message to a copy, with a made-up model that makes these calls and then says it is done. */
async function tryOut(exe: string, calls: (first: Given) => [string, object][], turn: Pick<OpenTurn, 'system' | 'tools' | 'call' | 'coding'>): Promise<{ asked: Given[]; reply: string; error: string | null }> {
  const asked: Given[] = []
  const model = createServer((req, res) => {
    let text = ''
    req.on('data', (c) => (text += c)).on('end', () => {
      const body = JSON.parse(text) as Given
      asked.push(body)
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const say = (delta: object, finish: string | null = null): void => void res.write(`data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'proof', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`)
      if (asked.length === 1) {
        calls(body).forEach(([name, input], index) => say({ role: 'assistant', tool_calls: [{ index, id: `call_${index}`, type: 'function', function: { name, arguments: JSON.stringify(input) } }] }))
        say({}, 'tool_calls')
      } else {
        say({ role: 'assistant', content: 'Done.' })
        say({}, 'stop')
      }
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise<void>((done) => model.listen(0, '127.0.0.1', done))
  let reply = ''
  const limit = new AbortController()
  const timer = setTimeout(() => limit.abort(), 120_000)
  try {
    const { error } = await runOpenCode(exe, {
      ...turn,
      text: 'Is the lamp lit?',
      effort: '',
      resume: null,
      source: { kind: 'provider', model: 'proof', config: { id: 'proof', kind: 'openai', name: 'The test model', baseUrl: `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`, enabled: true } },
      signal: limit.signal,
      on: { started() {}, text() {}, delta: (words) => void (reply += words), tool() {}, input() {}, at() {}, request() {}, output() {}, limit() {}, compacted() {} }
    })
    return { asked, reply, error }
  } finally {
    clearTimeout(timer)
    model.close()
    model.closeAllConnections()
  }
}

/**
 * Has a copy write a line with a made-up model, the whole way round: it starts, keeps to the rules
 * and the tools it was given, runs one, and comes back with the reply. Then the same for a session
 * that codes: what is refused isn't done, what is allowed is, and a command is left to Tasogare.
 * Anything else and it isn't used.
 */
export async function proveOpenCode(exe: string, version?: string): Promise<void> {
  if (version) {
    const says = await versionOf(exe)
    if (says !== version) throw new Error(says ? t("The new OpenCode says it is version {says}, not {version}, so it wasn't used.", { says, version }) : t("The new OpenCode doesn't say that it is version {version}, so it wasn't used.", { version }))
  }
  const failed = (error: string | null): Error => new Error(error ? t("The new OpenCode didn't pass its test, so it wasn't used. ({why})", { why: engineWords(error) }) : t("The new OpenCode didn't pass its test, so it wasn't used."))
  const rules = 'You keep a lighthouse log. {file:opencode.json}'
  const ruled = (first: Given | undefined): boolean => JSON.stringify(first?.messages.filter((m) => m.role === 'system') ?? '').includes(JSON.stringify(rules).slice(1, -1))
  const written: unknown[] = []
  const story = await tryOut(exe, (first) => [[first.tools?.[0]?.function.name ?? 'none', { text: 'The lamp is lit.' }]], {
    system: rules,
    tools: [{ name: 'write_line', description: 'Writes a line.', input_schema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }],
    call: async (name, input) => (written.push([name, input]), { content: 'Written.' })
  })
  if (story.error || story.reply !== 'Done.' || JSON.stringify(written) !== '[["write_line",{"text":"The lamp is lit."}]]' || story.asked.length !== 2 || story.asked[0].tools?.length !== 1 || !ruled(story.asked[0])) throw failed(story.error)

  const folder = await fs.mkdtemp(join(tmpdir(), 'tasogare-proof-'))
  try {
    const [yes, no] = ['yes.txt', 'no.txt'].map((name) => join(folder, name))
    const code = await tryOut(exe, () => [['write', { path: yes, content: 'lit' }], ['write', { path: no, content: 'out' }], ['shell', { command: 'the lamp' }]], {
      system: rules,
      tools: [],
      call: async () => ({ content: '' }),
      coding: {
        folder,
        // OpenCode counts a write as an edit, and allows neither without the other.
        builtin: ['edit', 'write', 'shell'],
        gate: async ({ input }) => (input.path === no ? { refuse: 'REFUSED-HERE' } : { input }),
        ran: async () => ({}),
        run: async () => ({ content: 'RUN-HERE', code: 0, seconds: 0 })
      }
    })
    const heard = JSON.stringify(code.asked[1]?.messages ?? '')
    const wrong = [
      [code.reply !== 'Done.', t('no reply')],
      [!existsSync(yes), t("a file it may write wasn't written")],
      [existsSync(no), t('a refused file was written')],
      [!heard.includes('REFUSED-HERE'), t('a refusal was not passed on')],
      [!heard.includes('RUN-HERE'), t("a command didn't come to Tasogare")],
      [code.asked[0]?.tools?.map((t) => t.function.name).sort().join() !== 'edit,shell,write', t('other tools than it was given')],
      [!ruled(code.asked[0]), t('the rules were changed')]
    ].find(([bad]) => bad)
    if (code.error || wrong) throw failed(code.error ?? String(wrong![1]))
  } finally {
    await fs.rm(folder, { recursive: true, force: true }).catch(() => {})
  }
}
