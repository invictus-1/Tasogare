import { addCounts, counts, emptyCounts, extraCounts, type Counts } from './turnUse'
import { app } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve, sep } from 'node:path'
import { Readable, Writable } from 'node:stream'
import type { HookJSONOutput, Options, Query, SDKMessage, SDKUserMessage, SpawnedProcess, SpawnOptions } from '@anthropic-ai/claude-agent-sdk'
import { plansAllowed } from '../edition'
import { billingProblem, NO_PLANS, storyModelName, type StoryAccount, type StoryBilling, type StoryEngineStatus, type StoryModel, type StoryView } from '@shared/story'
import { stripHidden } from '@shared/code'
import type { Helper } from './extrasRun'
import type { Block, ToolDef } from './llm'
import { TASKKILL } from '../winTools'
import { commandEnv } from './workspace'
import { note, NotSent, Problem } from '../problems'
import { key, t } from '@shared/words'

// Runs Story mode on the Claude Code installed on this PC, through Anthropic's Agent SDK. Claude
// Code is used as it is and signs in by itself: Tasogare never sees or asks for a Claude sign-in.
//
// It is given nothing of its own to work with. Its built-in tools are off, so are its settings,
// hooks, MCP servers, memory and CLAUDE.md files, and it runs in an empty folder of Tasogare's
// rather than the story's, so nothing a folder brings along can start a program. What it can do is
// call Tasogare's story tools, which check every call themselves.
//
// Who pays is decided by what its process is given, so that is settled before anything is sent: the
// process starts without any key or provider setting from this PC (with yours, when you chose to
// pay by key), it is asked how it is signed in, and only an answer that fits lets the message go.

const OLDEST = [2, 1, 248]
const SERVER = 'story'

// ——— Finding it ———

let override: { command: string; args: string[]; env: NodeJS.ProcessEnv } | null = null
/** The suite's stand-in for Claude Code. */
export function useTestClaudeCode(with_: typeof override): typeof override {
  const before = override
  override = with_
  known.clear()
  knownByKey.clear()
  limits.clear()
  return before
}

/**
 * claude.exe by its full path: from PATH's absolute folders, where its own setup puts it, or npm's.
 * A bare name would be looked for in the working folder first.
 */
export function findClaudeCode(): string | null {
  if (override) return override.command
  // The suite never reaches the real one, or your sign-in, unless a check names it with a folder of its own.
  if (process.env.TWILIGHT_E2E) return null
  const folders = (process.env.PATH ?? '').split(';').map((p) => p.trim().replace(/^"|"$/g, '')).filter((p) => isAbsolute(p) && !p.startsWith('\\\\'))
  const npm = process.env.APPDATA ? [join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin')] : []
  return [...folders, join(homedir(), '.local', 'bin'), ...npm].map((dir) => join(dir, 'claude.exe')).find((file) => existsSync(file)) ?? null
}

function claudeVersion(path: string): Promise<string | null> {
  return new Promise((done) =>
    execFile(path, [...(override?.args ?? []), '--version'], { windowsHide: true, timeout: 20_000, env: engineEnv('plan') }, (err, out) => done(err ? null : (/\d+\.\d+\.\d+/.exec(String(out))?.[0] ?? null)))
  )
}

const tooOld = (version: string): boolean => {
  const v = version.split('.').map(Number)
  for (let i = 0; i < 3; i++) if (v[i] !== OLDEST[i]) return v[i] < OLDEST[i]
  return false
}

// ——— Its process ———

/**
 * The environment Claude Code gets: this PC's, without anything named like a key and without any
 * setting of its own or Anthropic's, which could change who is billed or where requests go.
 */
export function engineEnv(billing: StoryBilling, apiKey?: string, accountFolder?: string | null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [name, value] of Object.entries(commandEnv())) if (!/^(ANTHROPIC|CLAUDE|AWS_|BEDROCK|VERTEX|FOUNDRY|CLOUD_ML|NODE_OPTIONS$|BUN_)/i.test(name)) env[name] = value
  // Where Claude Code keeps this account's sign-in, when it isn't the usual place.
  const keptIn = accountFolder ?? process.env.CLAUDE_CONFIG_DIR
  if (keptIn) env.CLAUDE_CONFIG_DIR = keptIn
  Object.assign(env, {
    CLAUDE_AGENT_SDK_CLIENT_APP: `tasogare/${app.getVersion()}`,
    // An hour, so reading a scene doesn't let the cache lapse.
    CLAUDE_CODE_PROMPT_CACHE_TTL: '1h',
    ENABLE_TOOL_SEARCH: 'false',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1',
    CLAUDE_CODE_DISABLE_FEEDBACK_SURVEY: '1',
    // A program it starts by name (git, say) is never one that sits in the project folder.
    NoDefaultCurrentDirectoryInExePath: '1',
    // Updating Claude Code is yours to do.
    DISABLE_AUTOUPDATER: '1'
  })
  if (billing === 'api' && apiKey) env.ANTHROPIC_API_KEY = apiKey
  return { ...env, ...override?.env }
}

/** An empty folder of Tasogare's own to run in. */
function engineFolder(): string {
  const dir = join(app.getPath('userData'), 'story-engine')
  mkdirSync(dir, { recursive: true })
  return dir
}

const running = new Set<number>()

/** Ends a Claude Code and whatever it started (a command, say). */
function endAll(pid: number | undefined): void {
  if (pid && running.delete(pid)) spawn(TASKKILL, ['/pid', String(pid), '/T', '/F'], { windowsHide: true })
}

/** Tasogare is closing, and nothing it started should outlive it. */
export function stopEngines(): void {
  for (const pid of [...running]) endAll(pid)
}

function start(options: SpawnOptions, onError: (text: string) => void, onPid: (pid: number) => void): SpawnedProcess {
  const child = spawn(options.command, [...(override?.args ?? []), ...options.args], { cwd: options.cwd, env: options.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], signal: options.signal })
  const { pid } = child
  if (pid) {
    running.add(pid)
    onPid(pid)
    child.on('exit', () => running.delete(pid))
  }
  child.stderr.setEncoding('utf8').on('data', onError)
  // The process ending first would otherwise surface as an unhandled write error.
  child.stdin.on('error', () => {})
  return child as unknown as SpawnedProcess & { stdin: Writable; stdout: Readable }
}

interface Wire {
  onmessage?: (m: { id?: string | number; method?: string; params?: Record<string, unknown> }) => void
  start(): Promise<void>
  send(m: unknown): Promise<void>
}

/** Tasogare's tools as the MCP server Claude Code talks to, inside this process: nothing listens on a port. */
function toolServer(name: string, tools: (ToolDef & { readOnly?: boolean })[], call: (name: string, input: Record<string, unknown>, id: string) => Promise<{ content: string; error?: boolean }>): unknown {
  return {
    async connect(wire: Wire): Promise<void> {
      wire.onmessage = (m) => {
        if (m.id === undefined) return
        const reply = (body: object): void => void Promise.resolve(wire.send({ jsonrpc: '2.0', id: m.id, ...body })).catch(() => {})
        const params = m.params ?? {}
        if (m.method === 'initialize') reply({ result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '1.0.0' } } })
        else if (m.method === 'ping') reply({ result: {} })
        else if (m.method === 'tools/list')
          reply({
            result: {
              tools: tools.map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: t.input_schema,
                annotations: { readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false },
                // A long document comes back whole instead of being put in a file the model can't open.
                _meta: { 'anthropic/maxResultSizeChars': 200_000 }
              }))
            }
          })
        else if (m.method === 'tools/call') {
          const meta = (params._meta ?? {}) as Record<string, unknown>
          // Only the tools it was shown.
          if (!tools.some((t) => t.name === String(params.name))) return reply({ result: { content: [{ type: 'text', text: `There is no tool called ${stripHidden(String(params.name)).slice(0, 80)}.` }], isError: true } })
          void call(String(params.name), (params.arguments ?? {}) as Record<string, unknown>, String(meta['claudecode/toolUseId'] ?? m.id)).then(
            (r) => reply({ result: { content: [{ type: 'text', text: r.content }], ...(r.error ? { isError: true } : {}) } }),
            (err) => reply({ result: { content: [{ type: 'text', text: String(err) }], isError: true } })
          )
        } else reply({ error: { code: -32601, message: 'Not supported' } })
      }
      await wire.start()
    },
    async close(): Promise<void> {}
  }
}

interface Opened {
  query: Query
  account: StoryAccount
  email: string | null
  models: StoryModel[]
  send(message: SDKUserMessage['message']['content']): void
  stderr(): string
  close(): void
  /** Ends it at once, with whatever it started. */
  kill(): void
}

/** Starts Claude Code and waits until it has said how it is signed in. Nothing has been sent to a model yet. */
/** The copies already known to be new enough, by where they are and when they were written. */
const recentEnough = new Set<string>()

async function open(options: { billing: StoryBilling; apiKey?: string; accountFolder?: string | null; controller: AbortController; more?: NodeJS.ProcessEnv } & Partial<Options>): Promise<Opened> {
  // The last word on it, whatever asked: Claude Code isn't started on a plan in the public version.
  if (options.billing === 'plan' && !plansAllowed()) throw new NotSent(NO_PLANS)
  const path = findClaudeCode()
  if (!path) throw new NotSent(`Claude Code isn't installed on this PC. Get it from claude.com/claude-code${plansAllowed() ? ', then run "claude auth login" in a terminal' : ''}.`)
  // An older one would ignore settings Tasogare's checks rely on (reading @file in a message as a
  // file to open, say), so it is asked every time it changes, not only on the status page.
  const which = `${path}|${statSync(path).mtimeMs}`
  if (override || !recentEnough.has(which)) {
    const version = await claudeVersion(path)
    if (version && tooOld(version)) throw new NotSent(t('Claude Code {version} is too old for Tasogare to run. Run "claude update" in a terminal.', { version }))
    if (version && !override) recentEnough.add(which)
  }
  const { billing, apiKey, accountFolder, controller, more, ...rest } = options
  let errors = ''
  let pid: number | undefined
  type Said = SDKUserMessage['message']['content'] | null
  let give: (said: Said) => void = () => {}
  const words = new Promise<Said>((r) => (give = r))
  const prompt = (async function* (): AsyncGenerator<SDKUserMessage> {
    const content = await words
    if (content === null) return
    yield { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null } as SDKUserMessage
    // Held open while it works: answers to its tool calls go the same way.
    await new Promise<void>((r) => (controller.signal.aborted ? r() : controller.signal.addEventListener('abort', () => r(), { once: true })))
  })()
  const { query } = await import('@anthropic-ai/claude-agent-sdk')
  const q = query({
    prompt,
    options: {
      cwd: engineFolder(),
      env: { ...engineEnv(billing, apiKey, accountFolder), ...more } as Record<string, string | undefined>,
      pathToClaudeCodeExecutable: path,
      spawnClaudeCodeProcess: (o) => start(o, (text) => (errors = (errors + text).slice(-4000)), (id) => (pid = id)),
      abortController: controller,
      tools: [],
      settingSources: [],
      strictMcpConfig: true,
      // Only what is allowed by name runs, and anything else is refused without asking.
      permissionMode: 'dontAsk',
      includePartialMessages: true,
      // Words as you typed them: no @file or /command is acted on.
      verbatimPrompts: true,
      title: 'Tasogare story',
      ...rest
    } as Options
  })
  const close = (): void => {
    give(null)
    controller.abort()
    try {
      q.close()
    } catch {
      // Already gone.
    }
  }
  let timer: NodeJS.Timeout | undefined
  try {
    const init = await Promise.race([q.initializationResult(), new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error(t("Claude Code didn't answer in time. Try again."))), 60_000)))])
    const models = init.models
      .filter((m) => m.value !== 'default')
      .map((m) => ({ value: m.value, ...storyModelName(m), efforts: m.supportsEffort ? [...(m.supportedEffortLevels ?? [])] : [] }))
    const { subscriptionType, apiKeySource, apiProvider, email } = init.account
    return { query: q, email: email ?? null, account: { subscriptionType, apiKeySource, apiProvider }, models, send: give, stderr: () => errors, close, kill: () => endAll(pid) }
  } catch (err) {
    close()
    throw describe(err, errors)
  } finally {
    clearTimeout(timer)
  }
}

function describe(err: unknown, stderr: string): Error {
  const said = err instanceof Error ? err.message : String(err)
  if (/no (conversation|message) found/i.test(`${said} ${stderr}`)) return new LostConversation(said)
  // One from before a failed check counted as a no; the SDK won't start it with checks like ours.
  if (/not honor onFailure/.test(said)) return new Error(t('This Claude Code is too old to work in the Code tab. Run "claude update" in a terminal, then send your message again.'))
  const detail = stderr.trim().split('\n').filter(Boolean).at(-1)
  return new Error(detail && !said.includes(detail) ? `${said} (${detail.slice(0, 300)})` : said)
}

/** Claude Code no longer has its copy of the conversation (it clears old ones after a while). */
export class LostConversation extends Error {}

// ——— How it stands, for the page ———

const known = new Map<string, StoryEngineStatus>()

// How much of a plan is used, by account. It belongs to whoever was signed in when Claude said it:
// someone else can sign in to the same account folder later, and their limit is another one. Kept
// for this run only, as the number is out of date by the next.
const limits = new Map<string, { email: string | null; limit: NonNullable<StoryView['limit']> }>()

export function noteLimit(account: string, limit: NonNullable<StoryView['limit']>): void {
  limits.set(account, { email: known.get(account)?.email ?? null, limit })
}

export function limitOf(account: string): StoryView['limit'] {
  const last = limits.get(account)
  if (!last || last.email !== (known.get(account)?.email ?? null)) return null
  return last.limit.resetsAt && last.limit.resetsAt < Date.now() ? null : last.limit
}

// The same, asked with your API key where plans aren't used: which models it offers is all it is for.
const knownByKey = new Map<string, StoryEngineStatus>()

/** The Claude Code both were asked of: its path and when it was put there. */
let askedOf: string | null = null

/** Looks for Claude Code and asks how it is signed in. Sends nothing to a model and costs nothing. */
export async function engineStatus(key: string | undefined, refresh: boolean, account: string, accountFolder: string | null): Promise<StoryEngineStatus> {
  const apiKey = !!key
  const plans = plansAllowed()
  const seen = plans ? known : knownByKey
  const path = findClaudeCode()
  // Another version offers other models, so one updated while Tasogare is open is asked again.
  const program = path && `${path}|${statSync(path).mtimeMs}`
  const before = seen.get(account)
  if (before && !refresh && program === askedOf) return { ...before, apiKey }
  if (program !== askedOf) {
    known.clear()
    knownByKey.clear()
    askedOf = program
  }
  const status: StoryEngineStatus = { account, email: null, found: false, version: null, plan: null, apiKey, models: [], problem: null }
  if (!path) return { ...status, problem: t("Claude Code isn't installed on this PC.") }
  status.found = true
  status.version = await claudeVersion(path)
  if (status.version && tooOld(status.version)) return { ...status, problem: t('Claude Code {version} is too old for Tasogare to run. Run "claude update" in a terminal.', { version: status.version }) }
  // Without a key there is nothing to ask it with; the page says to add one.
  if (!plans && !key) return status
  try {
    const opened = await open({ ...(plans ? { billing: 'plan' } : { billing: 'api', apiKey: key }), accountFolder, controller: new AbortController(), persistSession: false })
    opened.close()
    status.models = opened.models
    if (plans) {
      status.email = opened.email
      status.plan = billingProblem('plan', opened.account) ? null : (opened.account.subscriptionType ?? null)
    }
  } catch (err) {
    return { ...status, problem: err instanceof Error ? err.message : String(err) }
  }
  seen.set(account, status)
  return status
}

/**
 * Asks Claude Code how it is signed in just before another program runs it (OpenCode), as that one
 * doesn't say. Returns the plan, or why it may not go ahead.
 */
export async function planNow(account: string, accountFolder: string | null): Promise<{ plan: string | null; problem: string | null }> {
  const opened = await open({ billing: 'plan', accountFolder, controller: new AbortController(), persistSession: false })
  opened.close()
  const seen = known.get(account)
  const problem = billingProblem('plan', opened.account)
  const plan = problem ? null : (opened.account.subscriptionType ?? null)
  if (seen) Object.assign(seen, { email: opened.email, plan })
  return { plan, problem }
}

// ——— A turn ———

/** A call to one of the engine's own tools, before it runs. */
export interface EngineCall {
  id: string
  name: string
  input: Record<string, unknown>
  /** Made by a helper it sent, not by the agent you talk to. */
  helper: boolean
  session: string
}

/** What a session that codes has besides: its folder, the engine's own tools, and the say over each call. */
export interface CodingTurn {
  folder: string
  builtin: string[]
  /** Helpers you turned on for this folder, for the engine to send; none when it has no helpers at all. */
  helpers?: Helper[]
  /** OpenCode plugins you turned on for it. */
  plugins?: { name: string; path: string }[]
  /** The call as it may run, or why it may not. */
  gate(call: EngineCall): Promise<{ input: Record<string, unknown> } | { refuse: string }>
  /** It ran, or failed. An output that comes back takes the place of its result; a note goes beside it. */
  ran(id: string, outcome: { response?: unknown; error?: string }): Promise<{ output?: unknown; note?: string }>
  /** Does a checked call here, for an engine that leaves it to Tasogare (OpenCode's commands and searches). */
  run?(id: string): Promise<{ content?: string; code?: number | null; seconds?: number; error?: string }>
}

// For a session that codes. Commands go to PowerShell, whose ways the checks know, begin in the
// project folder each time, can't be left running, and don't get the key Claude Code pays with.
const CODING_ENV: NodeJS.ProcessEnv = {
  CLAUDE_CODE_USE_POWERSHELL_TOOL: '1',
  CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: '1',
  CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: '1',
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1'
}

/** Puts every call of its own tools before Tasogare first. No answer, or a check that breaks, is a no. */
function coding(turn: CodingTurn, server: string, rules: string): Partial<Options> & { more: NodeJS.ProcessEnv } {
  // Each call that passed, with what was checked: that, and not what the model first sent, is what runs.
  const passed = new Map<string, Record<string, unknown>>()
  const say = (permissionDecision: 'allow' | 'deny', more: object = {}): HookJSONOutput => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, ...more } })
  return {
    more: CODING_ENV,
    cwd: turn.folder,
    tools: turn.builtin,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: rules, snapshot: true },
    title: 'Tasogare',
    // Each is told the session's rules too: it is given no others by Claude Code.
    ...(turn.helpers?.length ? { agents: Object.fromEntries(turn.helpers.map((h) => [h.name, { description: h.description, prompt: `${h.system}\n\n${rules}`, ...(h.tools ? { tools: h.tools } : {}), ...(h.model ? { model: h.model } : {}) }])) } : {}),
    permissionMode: 'default',
    // It has checks of its own after ours (a file of its own settings, say) and asks about those
    // here: what you have already said yes to goes on, and nothing else does.
    canUseTool: async (_name, _input, { toolUseID }) => {
      const checked = passed.get(toolUseID)
      return checked ? { behavior: 'allow', updatedInput: checked } : { behavior: 'deny', message: "Tasogare didn't let this run." }
    },
    hooks: {
      PreToolUse: [
        {
          // However long you take to answer.
          timeout: 7 * 24 * 3600,
          onFailure: 'block',
          hooks: [
            async (h) => {
              if (h.hook_event_name !== 'PreToolUse') return say('deny')
              // Tasogare's own tools are checked where they run.
              if (h.tool_name.startsWith(`mcp__${server}__`)) return say('allow')
              const out = await turn.gate({ id: h.tool_use_id, name: h.tool_name, input: (h.tool_input ?? {}) as Record<string, unknown>, helper: !!h.agent_id, session: h.session_id })
              if ('refuse' in out) return say('deny', { permissionDecisionReason: out.refuse })
              passed.set(h.tool_use_id, out.input)
              return say('allow', { updatedInput: out.input })
            }
          ]
        }
      ],
      PostToolUse: [
        {
          hooks: [
            async (h) => {
              if (h.hook_event_name !== 'PostToolUse') return {}
              // A result that couldn't be looked at (for hidden characters, say) isn't passed on.
              const { output, note } = await turn.ran(h.tool_use_id, { response: h.tool_response }).catch(() => ({ output: "Tasogare couldn't check this result, so it was left out." as unknown, note: undefined }))
              return output === undefined && !note ? {} : { hookSpecificOutput: { hookEventName: 'PostToolUse', ...(output === undefined ? {} : { updatedToolOutput: output }), ...(note ? { additionalContext: note } : {}) } }
            }
          ]
        }
      ],
      PostToolUseFailure: [
        {
          hooks: [
            async (h) => {
              if (h.hook_event_name === 'PostToolUseFailure') await turn.ran(h.tool_use_id, { error: h.error })
              return {}
            }
          ]
        }
      ]
    }
  }
}

export interface StoryTurn {
  priorUsage?: Counts
  system: string
  text: string
  /** Pictures and PDFs that go with it, in Claude's block format. */
  media?: Block[]
  model: string
  effort: string
  billing: StoryBilling
  apiKey?: string
  /** Which Claude account to run with, and its folder; null for the usual one. */
  account: string
  accountFolder: string | null
  /** Claude Code's own copy of the conversation to go on with. */
  resume: { session: string; at?: string; fork?: boolean } | null
  tools: (ToolDef & { readOnly?: boolean })[]
  call(name: string, input: Record<string, unknown>, id: string): Promise<{ content: string; error?: boolean }>
  /** The size, in tokens, at which a long conversation is to be summarized; the engine's own choice when not set. */
  summarizeAt?: number
  /** One question, with nothing of it kept by the engine. */
  passing?: boolean
  /** For a session that codes, with Claude Code's own prompt and tools; a story has neither. */
  coding?: CodingTurn
  signal: AbortSignal
  on: {
    started(account: StoryAccount): void
    /** A new stretch of reply, then its words. */
    text(): void
    delta(words: string): void
    /** A tool call being written, then its arguments in pieces. */
    tool(id: string, name: string): void
    input(id: string, piece: string): void
    /** Where the conversation stands now, to come back to. */
    at(session: string, message: string): void
    request(usage: { input: number; cacheRead: number; cacheWrite: number }): void
    output(tokens: number): void
    additional?(extra: Counts, total: Counts): void
    limit(limit: { percent: number; resetsAt: number | null; window: string }): void
    compacted(): void
  }
}

const WINDOWS: Record<string, string> = { five_hour: 'five-hour', seven_day: 'weekly', seven_day_opus: 'weekly Opus', seven_day_sonnet: 'weekly Sonnet' }

/** What Claude Code leaves free below the size it is given, to write the summary in (asked of 2.1.332). */
export const KEEPS_FREE = 33_000

/** Sends one message and runs until Claude has nothing left to do. Returns what it cost, and why it failed if it did. */
export async function runTurn(turn: StoryTurn): Promise<{ cost: number; total?: number; error: string | null }> {
  const controller = new AbortController()
  const server = turn.coding ? 'tasogare' : SERVER
  const names = turn.tools.map((t) => `mcp__${server}__${t.name}`)
  // It lists the tool that sends a helper by an older name.
  const given = [...names, ...(turn.coding ? [...turn.coding.builtin, 'Task'] : [])]
  const opened = await open({
    billing: turn.billing,
    apiKey: turn.apiKey,
    accountFolder: turn.accountFolder,
    controller,
    systemPrompt: { type: 'custom', prompt: turn.system, snapshot: true },
    mcpServers: { [server]: { type: 'sdk', name: server, instance: toolServer(server, turn.tools, turn.call) } } as Options['mcpServers'],
    allowedTools: names,
    ...(turn.coding ? coding(turn.coding, server, turn.system) : {}),
    model: turn.model,
    ...(turn.effort ? { effort: turn.effort as Options['effort'] } : {}),
    ...(turn.passing ? { persistSession: false } : {}),
    ...(turn.summarizeAt ? { settings: { autoCompactWindow: Math.max(100_000, turn.summarizeAt + KEEPS_FREE) } } : {}),
    ...(turn.resume ? { resume: turn.resume.session, ...(turn.resume.at ? { resumeSessionAt: turn.resume.at } : {}), ...(turn.resume.fork ? { forkSession: true } : {}) } : {})
  })
  let stopping: NodeJS.Timeout | undefined
  const stop = (): void => {
    void opened.query.interrupt().catch(() => {})
    stopping ??= setTimeout(() => {
      // It didn't stop by itself, so a command of its own may be going on too.
      if (turn.coding) opened.kill()
      opened.close()
    }, 4000)
  }
  try {
    const problem = billingProblem(turn.billing, opened.account)
    if (problem) return { cost: 0, error: problem }
    if (turn.signal.aborted) return { cost: 0, error: null }
    const seen = known.get(turn.account)
    if (seen && turn.billing === 'plan') Object.assign(seen, { email: opened.email, plan: opened.account.subscriptionType ?? null })
    turn.on.started(opened.account)
    turn.signal.addEventListener('abort', stop, { once: true })
    opened.send(turn.media?.length ? ([...turn.media, { type: 'text', text: turn.text }] as unknown as SDKUserMessage['message']['content']) : turn.text)
    const seenUsage = emptyCounts()
    let refused: string | null = null
    const calls = new Map<number, string>()
    for await (const m of opened.query as AsyncIterable<SDKMessage>) {
      if (m.type === 'system' && m.subtype === 'init') {
        // Its own word on what it has and how it pays, checked against what it was given.
        const extra = m.tools.filter((t) => !given.includes(t))
        if (extra.length) return { cost: 0, error: t("Claude Code started with tools Tasogare didn't give it ({what}), so it was stopped.", { what: extra.slice(0, 3).join(', ') }) }
        // Nor any server it found by itself, or plugin from the project. (It comes with a few
        // plugins of its own, which are part of it.)
        const project = turn.coding ? resolve(turn.coding.folder).toLowerCase() + sep : null
        const found = [...(m.mcp_servers ?? []).map((s) => s.name).filter((n) => n !== server), ...(m.plugins ?? []).filter((p) => project && resolve(p.path ?? '').toLowerCase().startsWith(project)).map((p) => p.name)]
        if (found.length) return { cost: 0, error: t("Claude Code started with servers or plugins Tasogare didn't give it ({what}), so it was stopped.", { what: found.slice(0, 3).join(', ') }) }
        const paid = billingProblem(turn.billing, { ...opened.account, apiKeySource: m.apiKeySource })
        if (paid) return { cost: 0, error: paid }
      } else if (m.type === 'system' && m.subtype === 'compact_boundary') turn.on.compacted()
      else if (m.type === 'rate_limit_event') {
        const l = m.rate_limit_info
        if (l.utilization !== undefined) turn.on.limit({ percent: Math.round(l.utilization * 100), resetsAt: l.resetsAt ? l.resetsAt * 1000 : null, window: WINDOWS[l.rateLimitType ?? ''] ?? 'plan' })
      } else if (m.type === 'stream_event') {
        if (m.parent_tool_use_id) continue
        const e = m.event
        if (e.type === 'message_start') {
          calls.clear()
          const u = e.message.usage
          addCounts(seenUsage, { ...counts(u), output: 0 })
          turn.on.request({ input: u.input_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 })
        } else if (e.type === 'content_block_start') {
          if (e.content_block.type === 'text') turn.on.text()
          else if (e.content_block.type === 'tool_use') {
            calls.set(e.index, e.content_block.id)
            turn.on.tool(e.content_block.id, e.content_block.name.replace(`mcp__${server}__`, ''))
          }
        } else if (e.type === 'content_block_delta') {
          if (e.delta.type === 'text_delta') turn.on.delta(e.delta.text)
          else if (e.delta.type === 'input_json_delta' && calls.has(e.index)) turn.on.input(calls.get(e.index)!, e.delta.partial_json)
        } else if (e.type === 'message_delta') {
          seenUsage.output += e.usage.output_tokens
          turn.on.output(e.usage.output_tokens)
          if (e.delta.stop_reason === 'refusal') refused = t('Claude declined to do this. Change your message and send it again, or use another model.')
        }
      } else if (m.type === 'assistant' || m.type === 'user') {
        if (!m.parent_tool_use_id && m.uuid && m.session_id) turn.on.at(m.session_id, m.uuid)
        if (m.type === 'assistant' && m.error) refused = (turn.billing === 'api' ? KEY_WORDS : WORDS)[m.error] ?? null
      } else if (m.type === 'result') {
        const failed = m.subtype !== 'success' ? m.errors.join(' ') || t('Claude Code stopped before it finished.') : m.is_error ? m.result : null
        if (failed && /no (conversation|message) found/i.test(failed)) throw new LostConversation(failed)
        if (m.usage) {
          const total = counts(m.usage)
          // An old resumed session without a baseline cannot safely be charged its whole history.
          turn.on.additional?.(turn.resume && !turn.priorUsage ? emptyCounts() : extraCounts(total, turn.priorUsage, seenUsage), total)
        }
        // A running total for the conversation, also when a plan pays, so the next message on a key counts only its own part.
        return { cost: turn.billing === 'api' ? m.total_cost_usd : 0, total: m.total_cost_usd, error: turn.signal.aborted ? null : (refused ?? failed) }
      }
    }
    if (!turn.signal.aborted) note(__HERE__, Problem.ClaudeCode)
    return { cost: 0, error: turn.signal.aborted ? null : t('Claude Code closed before it finished.') }
  } catch (err) {
    if (turn.signal.aborted) return { cost: 0, error: null }
    throw err instanceof LostConversation ? err : describe(err, opened.stderr())
  } finally {
    clearTimeout(stopping)
    turn.signal.removeEventListener('abort', stop)
    opened.close()
  }
}

const WORDS: Record<string, string> = {
  authentication_failed: key('Claude Code isn\'t signed in. Run "claude auth login" in a terminal, then send your message again.'),
  billing_error: key("Anthropic wouldn't take the payment for this request. Check the account it is billed to."),
  rate_limit: key("You've reached your Claude limit for now. Send your message again when it resets, or switch this session to the API key.")
}
/** The same where your API key pays: there is no sign-in to see to, and nothing to switch to. */
const KEY_WORDS: Record<string, string> = {
  ...WORDS,
  authentication_failed: key("Anthropic didn't take the API key. Check it in Settings → Model providers, then send your message again."),
  rate_limit: key('Anthropic is limiting requests with this API key for now. Wait a little, then send your message again.')
}
