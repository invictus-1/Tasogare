import { app } from 'electron'
import { spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync, realpathSync, statSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { costOf } from '@shared/pricing'
import type { StoryModel } from '@shared/story'
import type { ModelInfo, ProviderConfig } from '@shared/types'
import { ANTHROPIC_DEFAULT_URL } from '../providers/anthropic'
import { isLocal, patientFetch } from '../providers/openai'
import { engineEnv, findClaudeCode, LostConversation, type StoryTurn } from './claudeCode'
import type { Helper } from './extrasRun'
import type { Block, ToolDef } from './llm'
import plugin from './openCodePlugin.js?raw'
import { commandEnv } from './workspace'
import { POWERSHELL } from '../winTools'
import { because, note, NotSent, Problem, web } from '../problems'
import { key, t } from '@shared/words'

// Runs Story mode on OpenCode, the other engine beside Claude Code (claudeCode.ts). It works with
// any provider set up in Tasogare, the models on this PC among them, or with a Claude plan through
// OpenCode's own way of running Claude Code.
//
// Tasogare keeps a copy of OpenCode to itself (openCodeSetup.ts) and starts it for each message, in
// an empty folder, with data and settings folders of its own: an OpenCode you installed yourself
// and whatever it is set up with are neither used nor touched. It is given one agent, whose rules
// are the story's, and no tools but Tasogare's story tools, which check every call themselves.
//
// It reaches the world through one door, which Tasogare opens on this PC for as long as a message
// takes: the story tools on one side of it, the model on the other. So your API key never gets to
// OpenCode, a request with anything in it that doesn't belong is stopped before it leaves, and a
// scene can be read here as it is written (OpenCode itself tells of a call only once it is whole).
//
// A session that codes (coder.ts) has OpenCode's own instructions and tools instead, and stays in
// the same empty folder: the project's is never its own, so it finds no settings, plugins or notes
// there, and runs no git in it. Each call comes to Tasogare first, through a plugin of ours
// (openCodePlugin.js), and goes back with the exact path it may use. Commands and searches are run
// here, so it starts no program either. Its permissions are set to ask about everything else, and
// the answer is yes only for a call that has been through the plugin.
//
// It can also work with a sign-in of its own, such as a ChatGPT plan (openCodeSignIns.ts). OpenCode
// keeps that sign-in and asks the model itself, so Tasogare never holds it, and nothing but the
// tools goes through the door. What the door sees to otherwise the plugin does then, inside
// OpenCode, and a message isn't sent until the plugin is known to be there.

const PROVIDER = 'tasogare'
export const CLAUDE_AGENT = 'claude-agent'
/** What Tasogare's tools and the agent are called in a conversation. */
const called = (turn: Pick<OpenTurn, 'coding'>): string => (turn.coding ? 'tasogare' : 'story')
const named = (turn: Pick<OpenTurn, 'coding'>, tool: string): string => `${called(turn)}_${tool}`
const plain = (tool: string): string => tool.replace(/^(story|tasogare)_/, '')
/** OpenCode's own tools that Tasogare runs in its place. */
const RUN_HERE = ['shell', 'glob', 'grep']
/** What it may ask leave for, with a call that has been checked. */
const MAY_ASK = ['read', 'edit', 'webfetch', 'external_directory']
// Looked at again wherever a page sends it on to; the first address is checked in coder.ts.
const LOCAL = ['localhost', '*.localhost', '*.local', '*.lan', '*.internal', '*.home.arpa', '0.*', '10.*', '127.*', '169.254.*', '192.168.*', ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*`), ...Array.from({ length: 64 }, (_, i) => `100.${64 + i}.*`), '[*'].flatMap((host) => [`http*://${host}`, `http*://${host}/*`, `http*://${host}:*`])
const SHELL_TOOL =
  "Runs a command in Windows PowerShell 5.1 and returns its output. Every command begins in the project folder; to work in a folder below it, change to it inside the command. `workdir` and `background` can't be used: nothing is left running. A command is stopped after 2 minutes unless `timeout` (in milliseconds, 600000 at most) gives it longer. Prefer the dedicated tools for reading, searching and changing files."

/** What the story is written with: a provider's model, or Claude through OpenCode's own method. */
export type OpenSource =
  | { kind: 'provider'; config: ProviderConfig; apiKey?: string; model: string; info?: ModelInfo }
  | { kind: 'claude'; model: string; models: StoryModel[]; accountFolder: string | null; plan: string | null }
  | { kind: 'signin'; service: string; name: string; model: string }

export interface OpenTurn extends Pick<StoryTurn, 'system' | 'text' | 'media' | 'effort' | 'resume' | 'tools' | 'call' | 'coding' | 'signal' | 'on' | 'summarizeAt'> {
  source: OpenSource
}

/**
 * What OpenCode is told a provider's model is called. It gives models named gpt-5 and up a patch
 * tool in place of edit and write; Tasogare shows you an edit before it is made, which it can only
 * work out for the other two, so a coding session has the name spelled another way on OpenCode's
 * side of the door.
 */
const wired = (turn: Pick<OpenTurn, 'coding' | 'source'>): string => (turn.coding && turn.source.kind === 'provider' ? turn.source.model.replace(/gpt-/gi, 'gpt_') : turn.source.model)

const providerOf = (source: OpenSource): string => (source.kind === 'claude' ? CLAUDE_AGENT : source.kind === 'signin' ? source.service : PROVIDER)
/** Whether our plugin is needed: wherever OpenCode's own tools are, and where the door doesn't see the model. */
const plugged = (turn: Pick<OpenTurn, 'coding' | 'source'>): boolean => !!turn.coding || turn.source.kind === 'signin'

// ——— Helpers ———

// OpenCode sends helpers into the background and ends the turn, to begin another when one is back.
// A message here ends when the work does, so Tasogare sends them itself: each is a conversation of
// its own in the same OpenCode, under the same checks, and its last words are the tool's result.
export const SEND_HELPER = 'send_helper'
const AT_ONCE = 4
/** Tasogare's tools a helper doesn't get: it sends no helpers, and the task list is the agent's. */
const NOT_A_HELPERS = [SEND_HELPER, 'update_tasks']
const USUAL: Helper[] = [
  { name: 'general', description: 'Does a piece of the work from beginning to end. Good for parts that do not depend on each other.', system: '', tools: null },
  { name: 'explore', description: 'Looks through the project and reports what it found. It changes nothing.', system: '', tools: ['Read', 'Glob', 'Grep'] }
]
/** OpenCode's names for the tools a helper is held to. */
const NAMED_HERE: Record<string, string> = { Read: 'read', Glob: 'glob', Grep: 'grep', Edit: 'edit', Write: 'write', PowerShell: 'shell', WebFetch: 'webfetch' }
/** Our plugin's copies of edit and write (COPIES there), which go wherever those two do. */
const COPIED = ['change_file', 'create_file']
/** Whether one of Tasogare's tools is kept from a helper: one held to certain tools has only those. */
const notItsOwn = (helper: Helper, tool: string): boolean => !!helper.tools || NOT_A_HELPERS.includes(tool)
const agentOf = (helper: Helper): string => `helper-${helper.name.toLowerCase()}`

const helpersOf = (turn: Pick<OpenTurn, 'coding'>): Helper[] => {
  const own = turn.coding?.helpers
  return own ? [...own, ...USUAL.filter((u) => !own.some((h) => h.name.toLowerCase() === u.name))] : []
}

const sendTool = (helpers: Helper[]): ToolDef => ({
  name: SEND_HELPER,
  description: [
    `Sends a helper to do a piece of the work and gives you its report when it is done. Use one to look through many files without filling your own view, or several at once for parts that don't touch the same files. It starts knowing nothing of this conversation, so put everything it needs in the task, and say what to report back.`,
    `Helpers:\n${helpers.map((h) => `- ${h.name}: ${h.description}`).join('\n')}`
  ].join('\n\n'),
  input_schema: {
    type: 'object',
    properties: { helper: { type: 'string', enum: helpers.map((h) => h.name) }, label: { type: 'string', description: 'What it is for, in three to five words. The user sees this.' }, task: { type: 'string' } },
    required: ['helper', 'label', 'task']
  }
})

interface Aide {
  helper: Helper
  text: string
  done(problem?: string): void
}

/** The helpers at work in a message, by the conversation each has. */
interface Crew {
  aides: Map<string, Aide>
  /** Which helper made a call, for a call that doesn't say. */
  by: Map<string, Aide>
  /** Calls the session itself made, as OpenCode's news of them said. Only these may send a helper. */
  mine: Set<string>
  send(input: Record<string, unknown>, id: string): Promise<{ content: string; error?: boolean }>
}

// ——— The program ———

let override: { command: string; args: string[]; env: NodeJS.ProcessEnv } | null = null
/** The suite's stand-in for OpenCode. */
export function useTestOpenCode(with_: typeof override): void {
  override = with_
}
/** What to start for a copy of OpenCode. */
export const launch = (exe: string, args: string[]): [string, string[]] => (override ? [override.command, [...override.args, ...args]] : [exe, args])

const root = (): string => join(app.getPath('userData'), 'opencode')

/** The folders it lives in, all of them Tasogare's own. */
function folders(): { home: string; work: string; runs: string } {
  const made = { home: join(root(), 'home'), work: join(root(), 'work'), runs: join(root(), 'runs') }
  for (const dir of [...Object.values(made), ...['data', 'config', 'state', 'cache', 'temp', 'system'].map((d) => join(made.home, d))]) mkdirSync(dir, { recursive: true })
  return made
}

/**
 * The environment it gets: nothing named like a key, none of its own settings from this PC, and
 * every folder it would look for settings in pointing at Tasogare's. Only Claude Code, when it is
 * to run that, needs to know your real one, as that is where its sign-in is.
 *
 * With `lists` it may fetch the list of models there are (from models.dev, as it does by itself
 * elsewhere). It keeps that among its files, so a message, which never fetches it, knows them too.
 */
export function openCodeEnv(configFile: string, password: string, claude: { accountFolder: string | null } | null, lists = false): NodeJS.ProcessEnv {
  const { home } = folders()
  const env: NodeJS.ProcessEnv = {}
  const from = claude ? engineEnv('plan', undefined, claude.accountFolder) : commandEnv()
  for (const [name, value] of Object.entries(from)) if (!/^(OPENCODE|XDG_|NODE_OPTIONS$|BUN_|OTEL_)/i.test(name) && (claude || !/^(ANTHROPIC|CLAUDE|OPENAI|AWS_|GOOGLE|AZURE)/i.test(name))) env[name] = value
  const set = (name: string, value: string): void => {
    // Windows takes names in any case, so one already there under another spelling goes first.
    for (const n of Object.keys(env)) if (n.toLowerCase() === name.toLowerCase()) delete env[n]
    env[name] = value
  }
  set('XDG_DATA_HOME', join(home, 'data'))
  set('XDG_CONFIG_HOME', join(home, 'config'))
  set('XDG_STATE_HOME', join(home, 'state'))
  set('XDG_CACHE_HOME', join(home, 'cache'))
  set('TEMP', join(home, 'temp'))
  set('TMP', join(home, 'temp'))
  // Where it looks for settings a company puts on a PC, and for yours.
  set('ProgramData', join(home, 'system'))
  set('OPENCODE_TEST_HOME', home)
  if (!claude) for (const name of ['USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA']) set(name, home)
  // The door is on this PC, so a proxy has no part in it.
  set('NO_PROXY', '127.0.0.1')
  Object.assign(env, {
    OPENCODE_PASSWORD: password,
    OPENCODE_CONFIG: configFile,
    OPENCODE_CONFIG_PROJECT_DISABLE: '1',
    OPENCODE_DISABLE_PROJECT_CONFIG: '1',
    OPENCODE_DISABLE_CLAUDE_CODE: '1',
    ...(lists ? {} : { OPENCODE_DISABLE_MODELS_FETCH: '1' }),
    OPENCODE_FILEWATCHER_DISABLE: '1'
  })
  const path = claude && findClaudeCode()
  if (path) env.OPENCODE_CLAUDE_PATH = path
  return { ...env, ...override?.env }
}

/**
 * Its settings file. OpenCode fills in {env:NAME} and {file:path} wherever they stand in the file's
 * text, so a document that held one could have pulled any file on this PC into the story's rules.
 * No brace inside a value is left as a brace: it reads the same, and nothing is filled in.
 */
export const settingsText = (config: object): string => JSON.stringify(config).replace(/"(?:[^"\\]|\\.)*"/g, (value) => value.replace(/\{/g, '\\u007b'))

/**
 * A long result, which OpenCode keeps whole in a file of its own and has the model read there. Only
 * those: their names are made up by OpenCode and can't be guessed.
 */
export function keptResult(path: string): string | null {
  try {
    const full = realpathSync.native(path)
    return dirname(full).toLowerCase() === realpathSync.native(join(root(), 'home', 'data', 'opencode', 'tool-output')).toLowerCase() && /^tool_\w{16,64}$/.test(basename(full)) ? full : null
  } catch {
    return null
  }
}

function settings(turn: OpenTurn, door: Door, pluginFolder: string): object {
  const { source, coding } = turn
  const provider = providerOf(source)
  const signIn = source.kind === 'signin'
  const server = called(turn)
  const own = turn.tools.map((t) => named(turn, t.name))
  const denied = (action: string): object => ({ action, resource: '*', effect: 'deny' })
  const aides = Object.fromEntries(
    helpersOf(turn).map((h) => [
      agentOf(h),
      { mode: 'all', description: h.description, ...(h.system ? { system: h.system } : {}), permissions: [...turn.tools.filter((t) => notItsOwn(h, t.name)).map((t) => denied(named(turn, t.name))), ...(h.tools ? Object.entries(NAMED_HERE).flatMap(([as, tool]) => (h.tools!.includes(as) ? [] : [denied(tool), ...(signIn && tool === 'edit' ? [denied(COPIED[0])] : signIn && tool === 'write' ? [denied(COPIED[1])] : [])])) : [])] }
    ])
  )
  return {
    update: 'disable',
    warming: false,
    snapshots: false,
    formatter: false,
    // A language server for a file it reads would start programs the project names (a Gemfile's
    // bundle, a build script) without any of Tasogare's checks.
    lsp: false,
    // A summary written ahead of time costs tokens whether or not it is used.
    compaction: { auto: true, background: false },
    default_agent: server,
    model: `${provider}/${wired(turn)}`,
    providers: source.kind === 'signin' ? signInService(source.service) : { [provider]: source.kind === 'claude' ? claudeProvider(source) : doorProvider(source, door, wired(turn), turn.summarizeAt) },
    // Said twice, as what an agent may use and as what nothing may.
    permissions: [
      { action: '*', resource: '*', effect: 'deny' },
      { action: named(turn, '*'), resource: '*', effect: 'allow' },
      ...(coding ? [...MAY_ASK, ...RUN_HERE].map((action) => ({ action, resource: '*', effect: 'ask' })) : []),
      ...(coding ? LOCAL.map((resource) => ({ action: 'webfetch', resource, effect: 'deny' })) : [])
    ],
    policies: [
      { action: 'provider.use', resource: '*', effect: 'deny' },
      { action: 'provider.use', resource: provider, effect: 'allow' },
      { action: 'tool.use', resource: '*', effect: 'deny' },
      { action: 'tool.use', resource: `${named(turn, '*')}:*`, effect: 'allow' },
      ...(signIn ? [{ action: 'integration.connect', resource: '*', effect: 'deny' }, { action: 'integration.connect', resource: provider, effect: 'allow' }] : []),
      ...(coding ? [...coding.builtin, ...(signIn ? COPIED : []), 'external_directory'].map((tool) => ({ action: 'tool.use', resource: `${tool}:*`, effect: 'allow' })) : [])
    ],
    agents: { [server]: coding ? { mode: 'primary', description: 'Works in a project' } : { mode: 'primary', description: 'Writes a story', system: turn.system }, ...aides },
    ...(coding ? { shell: POWERSHELL } : {}),
    ...(plugged(turn)
      ? {
          websearch: false,
          // Ours last, so what it puts before Tasogare is what the others left.
          plugins: [...(coding?.plugins ?? []).map((p, n) => ({ package: pluginPackage(p.path, pluginFolder, n) })), { package: pluginFolder, options: { url: `${door.url}/coding`, key: door.codingKey, rules: turn.system, tools: [...(coding?.builtin ?? []), ...own], own, runs: coding ? RUN_HERE : [], shell: SHELL_TOOL, story: !coding, signIn } }]
        }
      : {}),
    mcp: { servers: { [server]: { type: 'remote', url: `${door.url}/tools`, oauth: false, codemode: false, protocol: 'legacy', headers: { Authorization: `Bearer ${door.toolsKey}` } } } }
  }
}

/** OpenCode takes a plugin as a folder, so one that is a single file is loaded through a small one beside ours. */
const pluginPackage = (path: string, pluginFolder: string, n: number): string => (statSync(path).isDirectory() ? path : join(dirname(pluginFolder), `plugin-${n}`))

async function writePackage(dir: string, name: string, code: string): Promise<void> {
  await mkdir(dir)
  await writeFile(join(dir, 'index.js'), code)
  await writeFile(join(dir, 'package.json'), JSON.stringify({ name, version: '1.0.0', type: 'module', main: './index.js', exports: { '.': './index.js', './server': './index.js' } }))
}

const efforts = (names: string[], of: (name: string) => object): object[] => names.map((id) => ({ id, settings: of(id) }))

function claudeProvider(source: Extract<OpenSource, { kind: 'claude' }>): object {
  const known = source.models.some((m) => m.value === source.model) ? source.models : [...source.models, { value: source.model, name: source.model, note: '', efforts: [] }]
  return {
    // One folder, never a list of them: with several OpenCode would change accounts by itself.
    ...(source.accountFolder ? { settings: { configDir: source.accountFolder } } : {}),
    models: Object.fromEntries(known.map((m) => [m.value, { name: m.name, variants: efforts(m.efforts, (effort) => ({ effort })) }]))
  }
}

let service: object | null = null
/** The suite's made-up model, in place of the service a sign-in is for. */
export const useTestService = (url: string | null, models: object = {}): void => void (service = url ? { settings: { baseURL: url }, models } : null)
/** OpenCode knows its own services: there is nothing to tell it about one. */
export const signInService = (id: string): object => (service ? { [id]: service } : {})

const isOpenRouter = (config: ProviderConfig): boolean => /openrouter\.ai/i.test(config.baseUrl ?? '')

/** What OpenCode is told of a model's size. It sums up when there is no room left for an answer, so to have it do that sooner it is told of less room. */
export function roomOf(info: ModelInfo | undefined, summarizeAt?: number): { context: number; output: number } | null {
  const real = info?.contextWindow
  if (!real && !summarizeAt) return null
  const output = Math.min(info?.options?.maxOutput ?? 32_000, Math.floor((real ?? Infinity) / 2))
  const wanted = summarizeAt ? summarizeAt + output : Infinity
  return { context: Math.min(real ?? Infinity, wanted), output }
}

function doorProvider({ config, model, info }: Extract<OpenSource, { kind: 'provider' }>, door: Door, id: string, summarizeAt?: number): object {
  const claude = config.kind === 'anthropic'
  const limit = roomOf(info, summarizeAt)
  return {
    name: config.name,
    package: claude ? '@opencode/ai/providers/anthropic' : '@opencode/ai/providers/openai-compatible',
    settings: {
      baseURL: `${door.url}/model/v1`,
      apiKey: door.modelKey,
      // A model on this PC can read a long story for many minutes before its first word.
      headerTimeout: false,
      chunkTimeout: false,
      // An hour, so reading a scene doesn't let the cache lapse.
      ...(claude ? { cache: { ttl: '1h' } } : {})
    },
    models: {
      [id]: {
        name: info?.name ?? model,
        // Left alone it takes a model it doesn't know for one that can't read PDFs. The service says so itself if it can't.
        capabilities: { tools: true, input: ['text', 'image', 'pdf'], output: ['text'] },
        ...(limit ? { limit } : {}),
        ...(claude
          ? {}
          : {
              compatibility: {
                maxTokensField: /api\.openai\.com/i.test(config.baseUrl ?? '') ? 'max_completion_tokens' : 'max_tokens',
                // Claude behind someone else's address still needs its cache marked.
                ...(isOpenRouter(config) && /claude/i.test(model) ? { cacheFormat: 'anthropic' } : {})
              }
            }),
        variants: efforts(info?.options?.efforts ?? [], (effort) => (claude ? { effort } : { reasoningEffort: effort }))
      }
    }
  }
}

// ——— The door ———

interface Door {
  url: string
  toolsKey: string
  modelKey: string
  codingKey: string
  /** Whether a call of OpenCode's own tools has been checked and may run. */
  passed(id: string): boolean
  /** What the model's service last said when it refused; it says more than OpenCode's version of it. */
  failure(): string | null
  /** What the service itself says this turn cost, when it does. */
  spent(): number | null
  close(): void
}

/** The calls the model has made that OpenCode hasn't brought here yet: it leaves out which is which. */
class Calls {
  private open: { id: string; name: string; args: string }[] = []
  private seen = new Set<string>()

  add(id: string, name: string, args: unknown): void {
    if (this.seen.has(id)) return
    this.seen.add(id)
    this.open.push({ id, name, args: inOrder(args) })
  }

  /** A strict call waits longer and is never paired by its name alone, as being paired wrongly matters for it. */
  async take(name: string, args: unknown, strict = false): Promise<string> {
    const want = inOrder(args)
    // The news of a call and the call itself come by different ways, so either can be first.
    for (let n = 0; n < (strict ? 400 : 40); n++) {
      const at = this.open.findIndex((c) => c.name === name && c.args === want)
      if (at >= 0) return this.open.splice(at, 1)[0].id
      await new Promise((r) => setTimeout(r, 25))
    }
    const at = strict ? -1 : this.open.findIndex((c) => c.name === name)
    return at >= 0 ? this.open.splice(at, 1)[0].id : `call_${randomUUID()}`
  }
}

function inOrder(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(inOrder).join()}]`
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${JSON.stringify(k)}:${inOrder(v)}`).join()}}`
  return JSON.stringify(value) ?? 'null'
}

// Compared as digests, which are always the same length: a key of the right length in letters but
// not in bytes would otherwise make timingSafeEqual throw inside the door.
const digest = (s: string): Buffer => createHash('sha256').update(s).digest()
const same = (a: string, b: string): boolean => timingSafeEqual(digest(a), digest(b))
const secret = (): string => randomBytes(32).toString('base64url')

function bodyOf(req: IncomingMessage): Promise<string> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (part: Buffer) => {
      size += part.length
      if (size > 64 * 1024 * 1024) req.destroy(new Error('Too large'))
      else parts.push(part)
    })
    req.on('end', () => done(Buffer.concat(parts).toString('utf8')))
    req.on('error', fail)
  })
}

const json = (res: ServerResponse, status: number, body?: object): void => {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(body && JSON.stringify(body))
}

async function openDoor(turn: OpenTurn, calls: Calls, crew: Crew, stopped: AbortSignal): Promise<Door> {
  const toolsKey = secret()
  const modelKey = secret()
  const codingKey = secret()
  const passed = new Set<string>()
  const state = { failure: null as string | null, failures: 0, spent: null as number | null }
  let turnOfCalls: Promise<unknown> = Promise.resolve()
  const replies = new Map<number, (text: string) => void>()

  const tools = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const m = JSON.parse(await bodyOf(req)) as { id?: string | number; method?: string; params?: Record<string, unknown> }
    if (m.id === undefined) return json(res, 202)
    const reply = (result: object): void => json(res, 200, { jsonrpc: '2.0', id: m.id, result })
    if (m.method === 'initialize') return reply({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: called(turn), version: '1.0.0' } })
    if (m.method === 'ping') return reply({})
    if (m.method === 'tools/list') return reply({ tools: turn.tools.map((t: ToolDef & { readOnly?: boolean }) => ({ name: t.name, description: t.description, inputSchema: t.input_schema, annotations: { readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false } })) })
    if (m.method !== 'tools/call') return json(res, 200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: t('Not supported') } })
    const name = String(m.params?.name)
    const input = (m.params?.arguments ?? {}) as Record<string, unknown>
    const id = await calls.take(name, input, name === SEND_HELPER)
    // The model's words can reach the door before OpenCode's news of the call, and only the news
    // says whose call it is: sending a helper waits for it, and so does every call while one is at work.
    if (name === SEND_HELPER || crew.aides.size) for (let end = Date.now() + 10_000; !crew.mine.has(id) && !crew.by.has(id) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25))
    // Its settings keep these from a helper too; this is for when they don't hold.
    const aide = crew.by.get(id)
    crew.by.delete(id)
    if (aide && notItsOwn(aide.helper, name)) return reply({ content: [{ type: 'text', text: t("The {name} helper doesn't have {name2}.", { name: aide.helper.name, name2: name }) }], isError: true })
    // Helpers work side by side, and wait for nobody's turn.
    if (name === SEND_HELPER && turn.coding?.helpers) {
      // A call whose news never came can't be told apart from a helper's, so it is refused.
      if (!crew.mine.has(id)) return reply({ content: [{ type: 'text', text: aide ? t("The {name} helper doesn't have {name2}.", { name: aide.helper.name, name2: name }) : t("Tasogare couldn't tell who asked for this helper, so it wasn't sent.") }], isError: true })
      crew.mine.delete(id)
      const r = await crew.send(input, id).catch((err) => ({ content: err instanceof Error ? err.message : String(err), error: true }))
      return reply({ content: [{ type: 'text', text: r.content }], ...(r.error ? { isError: true } : {}) })
    }
    // One at a time, in the order they came: a save relies on the draft before it.
    const run = turnOfCalls.then(() => turn.call(name, input, id)).catch((err) => ({ content: String(err), error: true }))
    turnOfCalls = run
    const r = await run
    reply({ content: [{ type: 'text', text: r.content }], ...(r.error ? { isError: true } : {}) })
  }

  /** The plugin's side of it: a call before it runs, one to run here, and what came of one. */
  const coding = async (what: string, req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const x = JSON.parse(await bodyOf(req)) as { tool?: string; id: string; session?: string; input?: unknown; result?: { content?: unknown }; error?: string; reply?: number; text?: string }
    if (what === 'heard') {
      // A reply from a service OpenCode is signed in to, read along with there and passed on here.
      const reply = Number(x.reply)
      if (!replies.has(reply)) replies.set(reply, lines(anyReader(turn, calls, state)))
      replies.get(reply)!(String(x.text ?? ''))
      return json(res, 200, {})
    }
    const id = String(x.id)
    if (what === 'call') {
      passed.delete(id)
      const aide = crew.aides.get(String(x.session))
      const held = aide?.helper.tools
      if (held && !held.some((as) => NAMED_HERE[as] === x.tool)) return json(res, 200, { refuse: t("The {name} helper doesn't have {tool}.", { name: aide!.helper.name, tool: String(x.tool) }) })
      const out = await turn.coding!.gate({ id, name: String(x.tool), input: (x.input ?? {}) as Record<string, unknown>, helper: !!aide, session: String(x.session) })
      if ('input' in out) passed.add(id)
      return json(res, 200, out)
    }
    if (what === 'run') return json(res, 200, passed.delete(id) && turn.coding!.run ? await turn.coding!.run(id) : { error: t("Tasogare didn't let this run.") })
    const { output, note } = await turn.coding!.ran(id, x.error === undefined ? { response: x.result } : { error: String(x.error) })
    passed.delete(id)
    const clean = (output as { content?: unknown } | undefined)?.content
    const parts = typeof clean === 'string' ? [{ type: 'text', text: clean }] : Array.isArray(clean) ? clean : null
    json(res, 200, parts ? { content: [...(note ? [{ type: 'text', text: note }] : []), ...parts] } : note ? { note } : {})
  }

  const server = createServer((req, res) => {
    const at = (server.address() as AddressInfo).port
    const key = String(req.headers.authorization ?? '').replace(/^Bearer /, '') || String(req.headers['x-api-key'] ?? '')
    const side = req.url === '/tools' ? 'tools' : turn.source.kind === 'provider' && /^\/model\/v1\/(messages|chat\/completions)$/.test(req.url ?? '') ? 'model' : (turn.coding && /^\/coding\/(call|run|ran)$/.test(req.url ?? '')) || (turn.source.kind === 'signin' && !turn.coding && req.url === '/coding/heard') ? 'coding' : null
    // Only the program it was opened for, which knows the key. A web page could otherwise knock too.
    if (!side || req.headers.origin || req.headers.host !== `127.0.0.1:${at}` || !same(key, { tools: toolsKey, model: modelKey, coding: codingKey }[side])) return void json(res, 404)
    if (req.method !== 'POST') return void json(res, 405)
    res.on('error', () => {})
    void (side === 'tools' ? tools(req, res) : side === 'coding' ? coding(req.url!.split('/').pop()!, req, res) : relay(turn, calls, req, res, state, stopped)).catch((err) => {
      if (res.headersSent) res.destroy()
      else json(res, 500, { error: { message: String(err) } })
    })
  })
  await new Promise<void>((done, fail) => server.once('error', fail).listen(0, '127.0.0.1', done))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    toolsKey,
    modelKey,
    codingKey,
    passed: (id) => passed.has(id),
    failure: () => state.failure,
    spent: () => state.spent,
    close: () => {
      server.close()
      server.closeAllConnections()
    }
  }
}

// After the story's rules OpenCode adds the model's name, the day's date and the folders it runs in.
// Those hold your Windows name, and a new date would empty the cache at midnight, so a request goes
// out with the rules as they were written and nothing else. One without them (OpenCode's own, for a
// summary) keeps its words, less what is about this PC.
const ABOUT_THE_PC = /\s*Here is some useful information about the environment you are running in:\s*<env>[\s\S]*?<\/env>/g
const onlyRules = (text: string, rules: string | null): string => (rules && text.includes(rules) ? rules : text.replace(ABOUT_THE_PC, '') || text)

/** OpenCode marks Claude's cache at another company's address for five minutes; a scene takes longer to read. */
function keepAnHour(value: unknown): void {
  if (!value || typeof value !== 'object') return
  for (const [name, inner] of Object.entries(value)) {
    if (name === 'cache_control' && inner) (inner as { ttl?: string }).ttl = '1h'
    else keepAnHour(inner)
  }
}

interface Wired {
  model?: string
  system?: string | { type: string; text?: string }[]
  messages?: { role: string; content: unknown }[]
  tools?: { name?: string; type?: string; function?: { name?: string } }[]
  usage?: unknown
}

/** Sends a request on to the model with your key, if it is one Tasogare can answer for, and reads along with the reply. */
async function relay(turn: OpenTurn, calls: Calls, req: IncomingMessage, res: ServerResponse, state: { failure: string | null; failures: number; spent: number | null }, stopped: AbortSignal): Promise<void> {
  const source = turn.source as Extract<OpenSource, { kind: 'provider' }>
  const refuse = (status: number, message: string): void => {
    state.failure = message
    json(res, status, { type: 'error', error: { type: 'invalid_request_error', message } })
  }
  const body = JSON.parse(await bodyOf(req)) as Wired
  const ours = new Set([...turn.tools.map((t) => named(turn, t.name)), ...(turn.coding?.builtin ?? [])])
  // A tool of the provider's own (a search, a server) can carry one of our names, so its kind counts too.
  const extra = (body.tools ?? []).filter((t) => !ours.has(t.function?.name ?? t.name ?? '') || !(t.type === undefined || t.type === 'custom' || t.type === 'function')).map((t) => t.function?.name ?? t.name ?? t.type ?? '')
  if (extra.length) return refuse(400, t("OpenCode offered tools Tasogare didn't give it ({what}), so it was stopped.", { what: extra.slice(0, 3).join(', ') }))
  if (body.model !== wired(turn)) return refuse(400, t('OpenCode asked for another model ({what}), so it was stopped.', { what: String(body.model).slice(0, 80) }))
  // After a few refusals in a row OpenCode would go on asking for a long time.
  if (state.failures >= 3) return refuse(400, state.failure ?? t('The model did not answer.'))

  body.model = source.model
  // What would let the provider reach a server, another model or the web for it, which the door
  // can't see: none of it is anything Tasogare gave.
  for (const field of ['mcp_servers', 'container', 'models', 'route', 'plugins', 'web_search_options']) delete (body as Record<string, unknown>)[field]

  // A session that codes keeps OpenCode's own instructions before its rules, as the plugin left them.
  const rules = turn.coding ? null : turn.system.trim()
  if (typeof body.system === 'string') body.system = onlyRules(body.system, rules)
  else if (body.system) {
    const ruled = rules && body.system.find((part) => part.text?.includes(rules))
    if (ruled) body.system = [{ ...ruled, text: rules }]
    else for (const part of body.system) if (part.text) part.text = onlyRules(part.text, rules)
  }
  for (const m of body.messages ?? []) if (m.role === 'system' && typeof m.content === 'string') m.content = onlyRules(m.content, rules)

  const { config, apiKey } = source
  const claude = config.kind === 'anthropic'
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'text/event-stream' }
  let url: string
  if (claude) {
    url = `${(config.baseUrl?.trim() || ANTHROPIC_DEFAULT_URL).replace(/\/+$/, '').replace(/\/v1$/, '')}/v1/messages`
    headers['anthropic-version'] = String(req.headers['anthropic-version'] ?? '2023-06-01')
    const betas = String(req.headers['anthropic-beta'] ?? '').split(',').map((b) => b.trim()).filter((b) => b && !/mcp|code-execution|computer|files-api|skills|container/i.test(b))
    if (betas.length) headers['anthropic-beta'] = betas.join(',')
    if (apiKey) headers['x-api-key'] = apiKey
  } else {
    url = `${(config.baseUrl ?? '').replace(/\/+$/, '')}/chat/completions`
    if (apiKey) headers.authorization = t('Bearer {apiKey}', { apiKey })
    if (isOpenRouter(config)) {
      body.usage = { include: true }
      keepAnHour(body)
    }
  }

  const gone = new AbortController()
  const leave = (): void => gone.abort()
  res.on('close', leave)
  stopped.addEventListener('abort', leave, { once: true })
  try {
    const answer = await patientFetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: gone.signal })
    if (!answer.ok || !answer.body) {
      const said = await answer.text().catch(() => '')
      state.failures++
      note(__HERE__, Problem.ModelAnswer, web(answer.status))
      state.failure = `${config.name} answered ${answer.status}${said ? `: ${reason(said)}` : '.'}`
      const retry = answer.headers.get('retry-after')
      res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/json', ...(retry ? { 'retry-after': retry } : {}) })
      res.end(said)
      return
    }
    state.failures = 0
    state.failure = null
    res.writeHead(200, { 'content-type': answer.headers.get('content-type') ?? 'text/event-stream', 'cache-control': 'no-cache' })
    const read = lines(claude ? claudeReader(turn, calls, state) : openaiReader(turn, calls, state))
    const reader = answer.body.getReader()
    const decoder = new TextDecoder()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (!res.write(value)) await new Promise<void>((go) => (res.once('drain', go), res.once('close', go)))
      read(decoder.decode(value, { stream: true }))
    }
    res.end()
  } catch (err) {
    if (!gone.signal.aborted) {
      note(__HERE__, Problem.ModelReach, because(err))
      state.failures++
      const cause = (err as Error).cause as Error | undefined
      state.failure = `${config.name} couldn't be reached${cause?.message ? `: ${cause.message}` : '.'}`
    }
    if (res.headersSent) res.destroy()
    else json(res, 502, { error: { message: state.failure ?? t('Stopped.') } })
  } finally {
    stopped.removeEventListener('abort', leave)
  }
}

/** Takes a reply in pieces of any size and has each event in it read once it is whole. */
function lines(read: (event: never) => void): (text: string) => void {
  let rest = ''
  return (text) => {
    rest += text
    const whole = rest.split('\n')
    rest = whole.pop()!
    for (const line of whole) {
      const data = line.startsWith('data:') ? line.slice(5).trim() : ''
      if (!data || data === '[DONE]') continue
      try {
        read(JSON.parse(data) as never)
      } catch {
        // Not for this side to judge: OpenCode reads the same line and says what is wrong with it.
      }
    }
  }
}

function reason(said: string): string {
  try {
    const e = JSON.parse(said) as { error?: { message?: string } | string; message?: string }
    const text = typeof e.error === 'string' ? e.error : (e.error?.message ?? e.message)
    if (text) return text.slice(0, 400)
  } catch {
    // Not every service answers in JSON.
  }
  return said.slice(0, 300)
}

const REFUSED = key('The model declined to write this. Change your message and send it again, or use another model.')
type ReadState = { failure: string | null; spent: number | null }

/** Follows a call from its first piece, so a scene is on the page while it is being written. */
function callReader(turn: OpenTurn, calls: Calls): { begin(key: number, id: string, name: string): void; piece(key: number, words: string): void; end(key: number): void; endAll(): void } {
  const open = new Map<number, { id: string; name: string; args: string }>()
  const end = (key: number): void => {
    const call = open.get(key)
    if (!call) return
    open.delete(key)
    try {
      calls.add(call.id, call.name, call.args ? JSON.parse(call.args) : {})
    } catch {
      // Cut short: OpenCode tells the model so, and it is never run.
    }
  }
  return {
    begin(key, id, name) {
      open.set(key, { id, name: plain(name), args: '' })
      turn.on.tool(id, plain(name))
    },
    piece(key, words) {
      const call = open.get(key)
      if (!call || !words) return
      call.args += words
      turn.on.input(call.id, words)
    },
    end,
    endAll: () => [...open.keys()].forEach(end)
  }
}

function claudeReader(turn: OpenTurn, calls: Calls, state: ReadState) {
  const reading = callReader(turn, calls)
  return (e: { type: string; index?: number; content_block?: { type: string; id?: string; name?: string }; delta?: { type?: string; partial_json?: string; stop_reason?: string } }): void => {
    if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') reading.begin(e.index ?? 0, e.content_block.id ?? '', e.content_block.name ?? '')
    else if (e.type === 'content_block_delta' && e.delta?.type === 'input_json_delta') reading.piece(e.index ?? 0, e.delta.partial_json ?? '')
    else if (e.type === 'content_block_stop') reading.end(e.index ?? 0)
    else if (e.type === 'message_delta' && e.delta?.stop_reason === 'refusal') state.failure = REFUSED
  }
}

function openaiReader(turn: OpenTurn, calls: Calls, state: ReadState) {
  const reading = callReader(turn, calls)
  const begun = new Set<number>()
  return (e: { choices?: { delta?: { tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[]; usage?: { cost?: number } }): void => {
    const choice = e.choices?.[0]
    for (const part of choice?.delta?.tool_calls ?? []) {
      const key = part.index ?? 0
      if (part.id && part.function?.name && !begun.has(key)) {
        begun.add(key)
        reading.begin(key, part.id, part.function.name)
      }
      reading.piece(key, part.function?.arguments ?? '')
    }
    if (choice?.finish_reason) reading.endAll()
    if (choice?.finish_reason === 'content_filter') state.failure = REFUSED
    if (typeof e.usage?.cost === 'number') state.spent = (state.spent ?? 0) + e.usage.cost
  }
}

/** OpenAI's newer format, which a ChatGPT plan answers in. */
function responsesReader(turn: OpenTurn, calls: Calls) {
  const reading = callReader(turn, calls)
  return (e: { type?: string; output_index?: number; delta?: string; item?: { type?: string; call_id?: string; name?: string } }): void => {
    const at = e.output_index ?? 0
    if (e.type === 'response.output_item.added' && e.item?.type === 'function_call') reading.begin(at, e.item.call_id ?? '', e.item.name ?? '')
    else if (e.type === 'response.function_call_arguments.delta') reading.piece(at, e.delta ?? '')
    else if (e.type === 'response.output_item.done') reading.end(at)
  }
}

/** A service OpenCode is signed in to answers in whichever format it has; one that isn't known shows its scenes once they are whole. */
function anyReader(turn: OpenTurn, calls: Calls, state: ReadState) {
  const [claude, chat, responses] = [claudeReader(turn, calls, state), openaiReader(turn, calls, state), responsesReader(turn, calls)]
  return (e: { type?: string; choices?: unknown }): void => (e.choices ? chat(e as never) : e.type?.startsWith('response.') ? responses(e as never) : claude(e as never))
}

// ——— OpenCode itself ———

interface Happening {
  type: string
  data: { sessionID?: string; [key: string]: unknown }
}

interface Running {
  call<T>(method: string, path: string, body?: object): Promise<T>
  /** Everything it says, from now on; `ended` when it stops saying it. */
  follow(tell: (e: Happening) => void, ended: () => void): Promise<void>
  words(): string
  stop(): void
}

/** A service has ended its sign-in, or you did: nothing was sent. */
export class SignedOut extends NotSent {}

class Answered extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

/** Starts OpenCode as a server only Tasogare can talk to. It ends when Tasogare does. */
async function start(program: string, configFile: string, claude: { accountFolder: string | null } | null, lists = false): Promise<Running> {
  const password = secret()
  const child = spawn(...launch(program, ['serve', '--stdio']), { cwd: folders().work, env: openCodeEnv(configFile, password, claude, lists), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  let said = ''
  let out = ''
  child.stdin.on('error', () => {})
  child.stderr.setEncoding('utf8').on('data', (text: string) => (said = (said + text).slice(-4000)))
  const stop = (): void => {
    child.stdin.end()
    setTimeout(() => child.exitCode === null && child.kill(), 3000).unref()
  }
  const url = await new Promise<string>((done, fail) => {
    const timer = setTimeout(() => {
      stop()
      fail(new Error(t("OpenCode didn't start in time. Try again.")))
    }, 60_000)
    child.stdout.setEncoding('utf8').on('data', (text: string) => {
      out = (out + text).slice(-4000)
      const at = /\{"url":"(http:\/\/127\.0\.0\.1:\d+)"\}/.exec(out)?.[1]
      if (!at) return
      clearTimeout(timer)
      done(at)
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      fail(new Error(`OpenCode couldn't start: ${err.message}`))
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      const lines = said.trim().split('\n')
      const last = lines.find((l) => /error/i.test(l)) ?? lines.at(-1)
      fail(Object.assign(new Error(t('OpenCode stopped as it started{what}', { what: last ? `: ${last.slice(0, 300)}` : '.' })), { exitCode: code }))
    })
  })
  const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`
  // Not fetch(): that gives up on a quiet line after five minutes, and an approval can wait for longer.
  const ask = (method: string, path: string, body?: object): Promise<IncomingMessage> =>
    new Promise((done, fail) => {
      const req = httpRequest(`${url}${path}`, { method, headers: { authorization, 'content-type': 'application/json' }, agent: false }, done)
      req.on('error', fail)
      req.end(body && JSON.stringify(body))
    })
  return {
    async call<T>(method: string, path: string, body?: object): Promise<T> {
      const res = await ask(method, path, body)
      const text = await bodyOf(res)
      if ((res.statusCode ?? 500) >= 300) throw new Answered(res.statusCode ?? 500, reason(text) || `OpenCode answered ${res.statusCode}.`)
      return (text ? JSON.parse(text) : null) as T
    },
    async follow(tell, ended) {
      const res = await ask('GET', '/api/event')
      if (res.statusCode !== 200) throw new Error(`OpenCode answered ${res.statusCode}.`)
      let rest = ''
      let told = false
      const end = (): void => {
        if (!told) ended()
        told = true
      }
      await new Promise<void>((ready) => {
        res.setEncoding('utf8').on('data', (text: string) => {
          rest += text
          let at: number
          while ((at = rest.indexOf('\n\n')) >= 0) {
            const data = rest.slice(0, at).split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)).join('\n')
            rest = rest.slice(at + 2)
            // The first thing it says is that it is listening.
            ready()
            if (data) tell(JSON.parse(data) as Happening)
          }
        })
        res.on('close', () => (ready(), end())).on('error', () => (ready(), end()))
      })
    },
    words: () => said,
    stop
  }
}

interface Kept {
  id: string
  type: string
}

/** The first message of yours after a point in a conversation: going back there means leaving it out. */
async function nextAfter(running: Running, session: string, point: string): Promise<string | null> {
  let passed = false
  for (let cursor = ''; ; ) {
    const page = await running.call<{ data: Kept[]; cursor?: { next?: string | null } }>('GET', `/api/session/${session}/message?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : '&order=asc'}`)
    for (const m of page.data) {
      if (passed && m.type === 'user') return m.id
      if (m.id === point) passed = true
    }
    if (!page.cursor?.next || !page.data.length) {
      if (!passed) throw new LostConversation(t('OpenCode no longer has that point in the conversation.'))
      return null
    }
    cursor = page.cursor.next
  }
}

// ——— A turn ———

const samePath = (a: string, b: string): boolean => a.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase() === b.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase()

/** What a helper says is for its report and not the page; true when that is all there is to an event. */
function ofAide(aide: Aide, e: Happening): boolean {
  if (e.type === 'session.step.started') aide.text = ''
  else if (e.type === 'session.text.delta') aide.text += String(e.data.delta)
  else if (e.type === 'session.execution.succeeded') aide.done()
  else if (e.type === 'session.execution.interrupted') aide.done('It was stopped before it was done.')
  else if (e.type === 'session.execution.failed') aide.done((e.data.error as { message?: string } | undefined)?.message ?? 'It stopped before it was done.')
  // Its calls are known by the same list as the agent's, its questions are answered the same way, and it costs the same.
  return !['permission.asked', 'session.tool.called', 'session.tool.input.started', 'session.step.ended'].includes(e.type)
}

/** A picture or PDF as OpenCode takes one: the file itself in an address, as it can't reach yours. */
function sentFile(b: Block): { uri: string; name: string } {
  const { media_type, data } = b.source as { media_type: string; data: string }
  return { uri: `data:${media_type};base64,${data}`, name: typeof b.title === 'string' ? b.title : 'picture' }
}

/** Sends one message and runs until the model has nothing left to do. Returns what it cost, and why it failed if it did. */
export async function runOpenCode(program: string, asked: OpenTurn): Promise<{ cost: number; error: string | null }> {
  const turn = asked.coding?.helpers ? { ...asked, tools: [...asked.tools, sendTool(helpersOf(asked))] } : asked
  const { source } = turn
  // A call can be heard of twice, as it is written and from OpenCode once it is whole. The first one counts.
  const heard = new Set<string>()
  const on: OpenTurn['on'] = { ...turn.on, tool: (id, name) => void (heard.has(id) || (heard.add(id), turn.on.tool(id, name))) }
  const calls = new Calls()
  const over = new AbortController()
  const crew: Crew = { aides: new Map(), by: new Map(), mine: new Set(), send: async () => ({ content: t('OpenCode is still starting.'), error: true }) }
  const door = await openDoor({ ...turn, on }, calls, crew, over.signal)
  const dir = await mkdtemp(join(folders().runs, 'run-'))
  let running: Running | null = null
  let stopping: NodeJS.Timeout | undefined
  let stop = (): void => {}
  try {
    const file = join(dir, 'opencode.json')
    const pluginFolder = join(dir, 'gate')
    if (plugged(turn)) {
      await writePackage(pluginFolder, 'tasogare-gate', plugin)
      for (const [n, p] of (turn.coding?.plugins ?? []).entries())
        if (!statSync(p.path).isDirectory()) await writePackage(join(dir, `plugin-${n}`), `plugin-${n}`, `export { default } from ${JSON.stringify(pathToFileURL(p.path).href)}\n`)
    }
    await writeFile(file, settingsText(settings(turn, door, pluginFolder)))
    running = await start(program, file, source.kind === 'claude' ? { accountFolder: source.accountFolder } : null)
    const live = running
    if (turn.signal.aborted) return { cost: 0, error: null }

    if (source.kind === 'signin' || turn.coding?.plugins?.length) {
      type Loaded = { source: { path?: string }; state: { status: string; error?: string } }
      let loaded: Loaded[] = []
      const of = (path: string): Loaded | undefined => loaded.find((x) => x.source.path && samePath(x.source.path, path))
      // They load while it is already answering, and are all listed at once when the last is done.
      for (const end = Date.now() + 20_000; Date.now() < end && !turn.signal.aborted; await new Promise((r) => setTimeout(r, 50))) {
        loaded = (await live.call<{ data: Loaded[] }>('GET', '/api/plugin')).data
        if (of(pluginFolder)) break
      }
      if (turn.signal.aborted) return { cost: 0, error: null }
      for (const [n, p] of (turn.coding?.plugins ?? []).entries()) {
        const there = of(pluginPackage(p.path, pluginFolder, n))
        if (there?.state.status !== 'active') return { cost: 0, error: t("OpenCode couldn't load the plugin {name}{what} Turn it off under Extras to go on without it.", { name: p.name, what: there?.state.error ? `: ${there.state.error}` : '.' }) }
      }
      if (source.kind === 'signin') {
        // Nothing else stands between OpenCode and the service.
        if (of(pluginFolder)?.state.status !== 'active') throw new Error(t("OpenCode couldn't load Tasogare's part of it, so nothing was sent. Try again."))
        let known: Integration[] = []
        // Listed a moment after it is loaded, and one that isn't listed yet isn't one you are out of.
        for (const end = Date.now() + 10_000; Date.now() < end && !turn.signal.aborted && !known.some((i) => i.id === source.service); await new Promise((r) => setTimeout(r, 50))) known = (await live.call<{ data: Integration[] }>('GET', '/api/integration')).data
        if (turn.signal.aborted) return { cost: 0, error: null }
        if (!known.some((i) => i.id === source.service)) throw new Error(t("OpenCode didn't find its way to {name}, so nothing was sent. Try again.", { name: source.name }))
        if (!signedInTo(known, source.service)) throw new SignedOut(t("You're signed out of {name}, so nothing was sent. Sign in again from the OpenCode button.", { name: source.name }))
      }
    }

    const model = { providerID: providerOf(source), id: wired(turn), ...(turn.effort ? { variant: turn.effort } : {}) }
    let session: string
    if (turn.resume) {
      session = turn.resume.session
      try {
        await live.call('GET', `/api/session/${session}`)
        const before = turn.resume.fork && turn.resume.at ? await nextAfter(live, session, turn.resume.at) : null
        if (before) session = (await live.call<{ data: { id: string } }>('POST', `/api/session/${session}/fork`, { before })).data.id
        await live.call('POST', `/api/session/${session}/model`, { model })
      } catch (err) {
        if (err instanceof Answered && err.status === 404) throw new LostConversation(err.message)
        throw err
      }
    } else session = (await live.call<{ data: { id: string } }>('POST', '/api/session', { title: turn.coding ? 'Tasogare' : 'Tasogare story', agent: called(turn), model })).data.id

    let cost = 0
    let failed: string | null = null
    let cutShort = false
    const names = new Map<string, string>()
    let finish: (how: string) => void = () => {}
    const finished = new Promise<string>((r) => (finish = r))
    await live.follow(
      (e) => {
        const aide = crew.aides.get(e.data?.sessionID ?? '')
        if (!aide && e.data?.sessionID !== session) return
        const d = e.data as Record<string, never>
        if (aide && ofAide(aide, e)) return
        if (e.type === 'session.step.started') on.at(session, d.assistantMessageID)
        else if (e.type === 'permission.asked') {
          const yes = !!turn.coding && MAY_ASK.includes(d.action) && door.passed((d.source as { id?: string } | undefined)?.id ?? '')
          // With a reason the turn goes on; without one OpenCode ends it.
          void live.call('POST', `/api/session/${e.data.sessionID}/permission/${d.id}/reply`, yes ? { decision: 'once' } : { decision: 'reject', message: t("Tasogare didn't see this call first, so it was not done.") }).catch(() => {})
        }
        else if (e.type === 'session.text.started') on.text()
        else if (e.type === 'session.text.delta') on.delta(d.delta)
        else if (e.type === 'session.tool.called') {
          // Where the door doesn't see the model, this can be the first that is heard of a call.
          const name = plain(names.get(d.id) ?? '')
          if (source.kind !== 'provider' && !aide) on.tool(d.id, name)
          if (aide) crew.by.set(d.id, aide)
          else crew.mine.add(d.id)
          calls.add(d.id, name, d.input)
        } else if (e.type === 'session.tool.input.started') names.set(d.id, d.name)
        else if (e.type === 'session.step.ended') {
          const t = d.tokens as { input: number; output: number; reasoning: number; cache: { read: number; write: number } }
          if (!aide) {
            on.request({ input: t.input, cacheRead: t.cache.read, cacheWrite: t.cache.write })
            on.output(t.output + t.reasoning)
            cutShort = d.finish === 'length'
          }
          if (source.kind === 'provider') cost += costOf(source.model, { input: t.input, output: t.output + t.reasoning, cacheRead: t.cache.read, cacheWrite: t.cache.write, ms: 0, cacheTtl: '1h' }, isLocal(source.config.baseUrl ?? '')) ?? 0
        } else if (e.type === 'session.compaction.ended') on.compacted()
        else if (e.type === 'session.execution.failed') {
          failed = (d.error as { message?: string } | undefined)?.message ?? t('OpenCode stopped before it finished.')
          if (failed.startsWith(t('Provider blocked the response'))) failed = REFUSED
          finish('failed')
        } else if (e.type === 'session.execution.succeeded' || e.type === 'session.execution.interrupted') finish(e.type.split('.').pop()!)
      },
      () => finish('closed')
    )
    crew.send = async (input, id) => {
      const helper = helpersOf(turn).find((h) => h.name === input.helper)
      const task = typeof input.task === 'string' ? input.task.trim() : ''
      if (!helper || !task) throw new Error(t('Say which helper ({what}) and what it is to do.', { what: helpersOf(turn).map((h) => h.name).join(', ') }))
      if (crew.aides.size >= AT_ONCE) throw new Error(t('{AT_ONCE} helpers are at work already. Wait for one to be done.', { AT_ONCE }))
      const out = await turn.coding!.gate({ id, name: SEND_HELPER, input, helper: false, session })
      if ('refuse' in out) return { content: out.refuse, error: true }
      const own = await live.call<{ data: { id: string } }>('POST', '/api/session', { title: 'Tasogare helper', agent: agentOf(helper), model }).then(
        (r) => r.data.id,
        async (err) => {
          await turn.coding!.ran(id, { error: String(err) })
          throw err
        }
      )
      let aide!: Aide
      const problem = new Promise<string | undefined>((done) => (aide = { helper, text: '', done }))
      crew.aides.set(own, aide)
      const halt = (): void => {
        void live.call('POST', `/api/session/${own}/interrupt`).catch(() => {})
        aide.done(t('Stopped by the user before it was done.'))
      }
      turn.signal.addEventListener('abort', halt, { once: true })
      try {
        if (turn.signal.aborted) halt()
        else live.call('POST', `/api/session/${own}/prompt`, { text: t('You are a helper, sent by another agent to do one thing. Your last message is your report to it.\n\n{task}', { task: String(out.input.task) }) }).catch((err) => aide.done(err instanceof Error ? err.message : String(err)))
        const wrong = await problem
        const { note } = await turn.coding!.ran(id, wrong ? { error: wrong } : { response: aide.text })
        if (wrong) throw new Error(wrong)
        return { content: [aide.text || t('It finished without a report.'), note].filter(Boolean).join('\n\n') }
      } finally {
        turn.signal.removeEventListener('abort', halt)
        crew.aides.delete(own)
        // It was only for this, so nothing of it is kept.
        void live.call('DELETE', `/api/session/${own}`).catch(() => {})
      }
    }
    stop = (): void => {
      void live.call('POST', `/api/session/${session}/interrupt`).catch(() => {})
      stopping ??= setTimeout(() => finish('interrupted'), 4000)
    }
    if (turn.signal.aborted) return { cost: 0, error: null }
    on.started(source.kind === 'claude' && source.plan ? { subscriptionType: source.plan } : source.kind === 'signin' ? { subscriptionType: source.name } : {})
    turn.signal.addEventListener('abort', stop, { once: true })
    const { data } = await live.call<{ data: { id: string } }>('POST', `/api/session/${session}/prompt`, { text: turn.text, ...(turn.media?.length ? { files: turn.media.map(sentFile) } : {}) })
    on.at(session, data.id)
    const how = await finished
    if (turn.signal.aborted) return { cost: door.spent() ?? cost, error: null }
    if (how === 'closed') note(__HERE__, Problem.OpenCode)
    const error = how === 'succeeded' ? (door.failure() === REFUSED ? REFUSED : cutShort ? t('The reply ran out of room before it finished.') : null) : how === 'closed' ? t('OpenCode closed before it finished.') : (door.failure() ?? failed ?? t('OpenCode stopped before it finished.'))
    return { cost: door.spent() ?? cost, error }
  } catch (err) {
    if (turn.signal.aborted) return { cost: 0, error: null }
    throw err
  } finally {
    clearTimeout(stopping)
    turn.signal.removeEventListener('abort', stop)
    over.abort()
    running?.stop()
    door.close()
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** What OpenCode says of a service it can sign in to. Never the sign-in itself: that has an address of its own, which nothing here asks for. */
export interface Integration {
  id: string
  methods: { type: string; id?: string }[]
  connections: { type: string; id?: string; method?: string; status?: { status: string } }[]
}
export const signedInTo = (list: Integration[], service: string): boolean => !!list.find((i) => i.id === service)?.connections.some((c) => c.type === 'credential' && c.method === 'oauth' && !c.status)

/** Has OpenCode running for something other than a message: it may use no tool, and nothing beyond `more`. `lists` as in openCodeEnv. */
export async function withOpenCode<T>(program: string, more: object, work: (call: Running['call']) => Promise<T>, lists = false): Promise<T> {
  const dir = await mkdtemp(join(folders().runs, 'run-'))
  let running: Running | null = null
  try {
    const file = join(dir, 'opencode.json')
    await writeFile(file, settingsText({ update: 'disable', permissions: [{ action: '*', resource: '*', effect: 'deny' }], ...more }))
    running = await start(program, file, null, lists)
    return await work(running.call)
  } finally {
    running?.stop()
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

/** Deletes OpenCode's copies of conversations that were deleted here. */
export const forgetConversations = (program: string, sessions: string[]): Promise<void> =>
  withOpenCode(program, {}, async (call) => {
    for (const id of sessions)
      await call('DELETE', `/api/session/${id}`).catch((err) => {
        if (!(err instanceof Answered) || err.status !== 404) throw err
      })
  })
