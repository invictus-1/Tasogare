import { compactionOf, summaryText } from './compactionBlocks'
import Anthropic from '@anthropic-ai/sdk'
import type { ChatSettings, ModelInfo, ModelOptions, ProviderConfig, Usage } from '@shared/types'
import { fallbackOf, refusalText, type FallbackBlock, type ModelFallback, type UsageIteration } from '@shared/fallback'
import { kvGet, kvSet, type NodeRow } from '../db'
import { CHOICES_TOOL } from '@shared/choices'
import { FILE_REMOVED_NOTE, isContextText } from '@shared/attachments'
import { domainOf } from '@shared/webTools'
import { MAX_TOOL_ROUNDS, TOO_MANY_ROUNDS, mergeExtraParams, textBlocks, wantsChoiceTool, type ClientOutcome, type ClientToolDef, type GenerateRequest, type GenerateResult, type Provider } from './types'
import { noteModel } from './failures'
import { NotSent } from '../problems'
import { fetchSameServer, SentElsewhere } from '../sameServer'
import { key, sentences, t } from '@shared/words'

// Prompt caching is a prefix match, so every request is built to be the previous request plus
// the new turns: frozen system prompt first (with its own breakpoint), then the history with
// each assistant turn replayed exactly as the API returned it, then the new user turn. The
// top-level cache_control moves the second breakpoint to the end of the conversation.

/** Models older than the 4.6 generation take budget_tokens thinking, which Tasogare does not send. */
const NO_ADAPTIVE_THINKING = /^claude-(3|haiku-4-5|sonnet-4-5|sonnet-4$|sonnet-4-2|opus-4$|opus-4-1|opus-4-2|opus-4-5)/
/**
 * Whether a message Claude declines is answered by Anthropic's fallback model (Settings → General).
 * On unless turned off: off, the refusal comes back with what was flagged, and nothing goes to another
 * model, whose replies cost more and which a chat then stays with for about an hour.
 */
export const claudeFallbackOn = (): boolean => kvGet<boolean>('claudeFallback') !== false
export function setClaudeFallback(on: boolean): boolean {
  kvSet('claudeFallback', !!on)
  return claudeFallbackOn()
}

/** Models that accept the server-side refusal fallback. */
const SUPPORTS_FALLBACK = /^claude-(opus-5(-[56])?|fable-5(-[12])?|sonnet-5-[56])$/

type Block = { type: string; [key: string]: unknown }
type Message = { role: 'user' | 'assistant'; content: Block[] }

/** The beta for Claude's compaction: on the request for a summary and every request that carries one. */
export const COMPACTION_BETA = 'compact-2026-09-04'

/**
 * Results of Anthropic's server tools: web search and fetch, and the code the newer versions run
 * to filter what they find. They come back in the reply and are replayed with it.
 */
const SERVER_RESULTS = new Set([
  'web_search_tool_result',
  'web_fetch_tool_result',
  'code_execution_tool_result',
  'bash_code_execution_tool_result',
  'text_editor_code_execution_tool_result'
])
/**
 * Block types replayed from a stored reply; anything else (another provider's bookkeeping, a
 * picture Tasogare made) is left out. tool_results marks where Tasogare ran a round of tools.
 */
const REPLAYED = new Set(['text', 'thinking', 'redacted_thinking', 'tool_use', 'server_tool_use', 'tool_results', 'fallback', ...SERVER_RESULTS])

/**
 * A reply with a `fallback` block, sent back as the API asks: thinking from before the last
 * switch (the declining model's) is left out, and so is a tool call from before it that was never
 * answered; the block itself stays exactly where it was, since the API checks the thinking around
 * it by its place. Without fallbacks in the request (another model chosen since), the block goes too.
 */
function echoFallback(blocks: Block[], keepBlock: boolean): Block[] {
  const last = blocks.map((b) => b.type).lastIndexOf('fallback')
  if (last < 0) return blocks
  const answered = new Set(blocks.flatMap((b) => (b.type === 'tool_results' ? ((b.results ?? []) as Block[]).map((r) => r.tool_use_id) : [])))
  return blocks.filter((b, i) => {
    if (b.type === 'fallback') return keepBlock
    if (i > last) return true
    if (b.type === 'thinking' || b.type === 'redacted_thinking' || b.type === 'connector_text') return false
    if (b.type === 'tool_use') return answered.has(b.id)
    return true
  })
}

/** A response's blocks after its last `fallback` block: the model that answered, whose tool calls are the ones to run. */
const afterFallback = (blocks: Block[]): Block[] => blocks.slice(blocks.map((b) => b.type).lastIndexOf('fallback') + 1)
const isDocument = (b: Block): boolean => b.type === 'image' || b.type === 'document' || (b.type === 'text' && typeof b.text === 'string' && isContextText(b.text))

/**
 * Keeps a reply's server tool calls (each with its result) while their tool is in the request.
 * With a tool switched off they're left out, and so are web citations on the text, which point
 * into the search results; the cache starts over then anyway, since the tools list changed.
 */
function keepServerTools(blocks: Block[], tools: ReadonlySet<string>): Block[] {
  const answered = new Set(blocks.filter((b) => SERVER_RESULTS.has(b.type)).map((b) => b.tool_use_id))
  const allowed = (name: unknown): boolean => (name === 'web_search' || name === 'web_fetch' ? tools.has(name) : tools.size > 0)
  const kept = new Set(blocks.filter((b) => b.type === 'server_tool_use' && answered.has(b.id) && allowed(b.name)).map((b) => b.id))
  return blocks.flatMap((b): Block[] => {
    if (b.type === 'server_tool_use') return kept.has(b.id) ? [b] : []
    if (SERVER_RESULTS.has(b.type)) return kept.has(b.tool_use_id) ? [b] : []
    if (b.type === 'text' && !tools.has('web_search') && Array.isArray(b.citations) && b.citations.length) {
      const { citations: _, ...plain } = b
      return [plain as Block]
    }
    return [b]
  })
}

const resultText = (content: unknown): string =>
  typeof content === 'string' ? content : Array.isArray(content) ? (content as Block[]).map((b) => (b.type === 'text' ? String(b.text) : '')).join('\n') : ''

/**
 * A stored reply as the turns it took. Where Tasogare ran tools in the middle of it, the reply
 * becomes the assistant's calls, a user turn with their results, and the assistant carrying on,
 * exactly as they were sent. A round whose tools are no longer offered (a server switched off)
 * is told as text instead, since the API takes calls only to tools in the request.
 */
export function replyTurns(blocks: Block[], available: ReadonlySet<string> | null = null): Message[] {
  const turns: Message[] = []
  let current: Block[] = []
  for (const b of blocks) {
    if (b.type !== 'tool_results') {
      current.push(b)
      continue
    }
    const results = (b.results ?? []) as Block[]
    const answered = new Set(results.map((r) => r.tool_use_id))
    const calls = current.filter((c) => c.type === 'tool_use' && answered.has(c.id))
    if (available && calls.some((c) => !available.has(String(c.name)))) {
      const names = new Map(calls.map((c) => [c.id, String(c.name)]))
      current = current.map((c) => (c.type === 'tool_use' && answered.has(c.id) ? { type: 'text', text: `(Called ${c.name} with ${JSON.stringify(c.input)})` } : c))
      turns.push({ role: 'assistant', content: current })
      turns.push({ role: 'user', content: results.map((r) => ({ type: 'text', text: `${names.get(r.tool_use_id) ?? 'The tool'} returned: ${resultText(r.content)}` })) })
    } else {
      turns.push({ role: 'assistant', content: current })
      turns.push({ role: 'user', content: results })
    }
    current = []
  }
  if (current.length) turns.push({ role: 'assistant', content: current })
  return turns
}

/**
 * The conversation in Claude's format. `serverTools` names the web tools in this request
 * (web_search, web_fetch): replies that used them replay their calls only while they're sent.
 */
/**
 * `fallbacks`: the request carries server-side fallbacks, so a reply's `fallback` blocks go back with it.
 */
export function toMessages(history: NodeRow[], serverTools: ReadonlySet<string> = new Set(), clientTools: ReadonlySet<string> | null = null, fallbacks = false): Message[] {
  const messages: Message[] = []
  const add = (role: 'user' | 'assistant', content: Block[]): void => {
    const last = messages[messages.length - 1]
    if (last && last.role === role) last.content.push(...content)
    else messages.push({ role, content })
  }
  for (const node of history) {
    // A summary stands in for everything before it: Claude's own block goes back as it came, one
    // written by another model as text; what it carried (documents, instruction changes) follows.
    const summary = compactionOf(node)
    if (summary) {
      if (summary.local) add('user', [{ type: 'text', text: summaryText(summary.text) }, ...(summary.carried as Block[])])
      else {
        add('assistant', [summary.block as Block])
        if (summary.carried.length) add('user', summary.carried as Block[])
      }
      continue
    }
    let role: 'user' | 'assistant'
    let content: Block[]
    if (node.role === 'user') {
      role = 'user'
      content = node.content ? (JSON.parse(node.content) as Block[]) : [{ type: 'text', text: node.text }]
      // A message that was only a file, with the file since taken out of the chat, still takes its
      // turn: the API accepts no empty message, and two replies in a row would run together.
      if (!content.length) content = [{ type: 'text', text: FILE_REMOVED_NOTE }]
      // After a present_choices call, the reader's answer is that call's result. Tool results go
      // first in the turn; attached documents follow. Rebuilt the same way every time, so cached.
      const prev = messages.at(-1)
      const calls = prev?.role === 'assistant' ? prev.content.filter((b) => b.type === 'tool_use') : []
      if (calls.length) {
        const answer = content.filter((b) => b.type === 'text' && !isDocument(b)).map((b) => b.text as string).join('\n\n') || node.text
        content = [
          ...calls.map((call, i) => ({ type: 'tool_result', tool_use_id: call.id, content: i === 0 ? answer : 'Answered with the first call.' })),
          ...content.filter(isDocument)
        ]
      }
    } else if (node.role === 'assistant') {
      if (!node.text && !node.content) continue // an empty failed turn adds nothing
      role = 'assistant'
      // Replay Claude's own blocks unchanged (thinking blocks included) so the prefix and any
      // preserved thinking stay valid. Other providers store plain text blocks.
      content = node.content
        ? keepServerTools(echoFallback((JSON.parse(node.content) as Block[]).filter((b) => REPLAYED.has(b.type) && !(b.type === 'text' && !b.text)), fallbacks), serverTools)
        : textBlocks(node)
      if (node.status !== 'done') content = content.filter((b) => b.type === 'text')
      if (!content.length) continue
      for (const turn of replyTurns(content, clientTools)) add(turn.role, turn.content)
      continue
    } else continue
    add(role, content)
  }
  return messages
}

/** Claude Opus 5.6 and 5.5, Sonnet 5.6 and Haiku 5.5 default to medium effort; the rest of the current family to high. */
const MEDIUM_DEFAULT = /^claude-(opus-5-[56]|sonnet-5-6|haiku-5-5)/

type Capabilities = Record<string, { supported?: boolean; types?: Record<string, { supported?: boolean }> } & Record<string, unknown>>

/**
 * Reads a model's options from the Models API capability tree: the effort levels it lists (in the
 * API's own names and order) and whether it takes adaptive thinking. Falls back to known rules
 * for responses without capabilities.
 */
export function anthropicOptions(id: string, caps: Capabilities | undefined, maxOutput?: number): ModelOptions {
  let efforts: string[]
  let adaptive: boolean
  if (caps) {
    const effort = caps.effort as (Record<string, { supported?: boolean }> & { supported?: boolean }) | undefined
    efforts = effort?.supported
      ? Object.entries(effort).filter(([k, v]) => k !== 'supported' && typeof v === 'object' && v?.supported).map(([k]) => k)
      : []
    adaptive = !!caps.thinking?.types?.adaptive?.supported
  } else {
    adaptive = !NO_ADAPTIVE_THINKING.test(id)
    efforts = adaptive ? ['low', 'medium', 'high', 'xhigh', 'max'] : []
  }
  return {
    efforts,
    effortParam: efforts.length ? 'anthropic' : null,
    defaultEffort: efforts.length ? (MEDIUM_DEFAULT.test(id) ? 'medium' : 'high') : undefined,
    effortsFromProvider: !!caps,
    adaptiveThinking: adaptive,
    temperature: false,
    maxOutput,
    caching: true
  }
}

const CAP_LABELS: Record<string, string> = {
  image_input: key('Vision||what a model can do'),
  pdf_input: key('PDF input'),
  thinking: key('Thinking'),
  effort: key('Effort'),
  structured_outputs: key('Structured output'),
  citations: key('Citations'),
  code_execution: key('Code execution'),
  context_management: key('Context editing'),
  batch: key('Batch||what a model can do')
}

/** Every ability the Models API marks supported, in readable names (unknown keys prettified). */
function capabilityLabels(caps: Capabilities | undefined): string[] {
  const listed = caps
    ? Object.entries(caps)
        .filter(([, v]) => typeof v === 'object' && v?.supported)
        .map(([k]) => CAP_LABELS[k] ?? k.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()))
    : []
  return ['Text', 'Streaming', ...listed]
}

export const anthropicProvider: Provider = {
  listModels: (config, apiKey) => explainKey(apiKey, () => listAnthropicModels(config, apiKey)),
  generate: (req) => explainKey(req.apiKey, () => generateAnthropic(req))
}

/**
 * What a rejected key looks like, without showing it: only its public prefix and length. Claude
 * subscription sign-in tokens (sk-ant-oat…) are the usual mix-up; the API takes Console keys only.
 */
export function keyShape(key: string | undefined): string {
  if (!key) return t('No key is saved.')
  const size = `${key.length} characters`
  if (key.startsWith('sk-ant-oat'))
    return t("The saved key is a Claude subscription sign-in token (it starts with sk-ant-oat, {size}), which the API doesn't accept. Create an API key at console.anthropic.com → API keys and paste that instead.", { size })
  if (!key.startsWith('sk-ant-'))
    return t("The saved key doesn't start with sk-ant-, so it isn't an Anthropic API key ({size}). It may be from another service.", { size })
  return t("The saved key has the right shape (sk-ant-…, {size}) but Anthropic doesn't recognise it: it may have been revoked or deleted, or be from a disabled workspace. Make a new one at console.anthropic.com → API keys.", { size })
}

/** Attaches the key's shape to an authentication error, for describeAnthropicError. */
async function explainKey<T>(apiKey: string | undefined, run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) Object.assign(err, { keyHint: keyShape(apiKey) })
    throw err
  }
}

async function listAnthropicModels(config: ProviderConfig, apiKey?: string): Promise<ModelInfo[]> {
  if (!apiKey) return []
  const client = anthropicClient(config, apiKey)
  const models: ModelInfo[] = []
  for await (const m of client.models.list({ limit: 100 })) {
    const extra = m as unknown as { max_input_tokens?: number; max_tokens?: number; capabilities?: Capabilities }
    models.push({
      id: m.id,
      providerId: config.id,
      name: m.display_name,
      local: false,
      contextWindow: extra.max_input_tokens,
      options: anthropicOptions(m.id, extra.capabilities, extra.max_tokens),
      capabilities: capabilityLabels(extra.capabilities)
    })
  }
  return models
}

/** Models whose web tools filter results with code before they reach the context (the 20260209 versions). */
const DYNAMIC_FILTERING = /^claude-(opus-5|fable-5|opus-4-[678]|sonnet-5|sonnet-4-6)/

/**
 * The tools a request offers, in a fixed order: the choice tool, then web search, then web fetch.
 * Tools sit at the very start of the cached prefix, so they're the same on every turn while the
 * switches stay put. Server tools run on Anthropic's side; max_uses caps each reply's searches
 * and page reads (searches are billed per use), and max_content_tokens keeps one long page from
 * filling the context.
 */
export function anthropicTools(settings: ChatSettings, clientTools: ClientToolDef[] = []): Record<string, unknown>[] {
  const dynamic = DYNAMIC_FILTERING.test(settings.modelId)
  const tools: Record<string, unknown>[] = []
  if (wantsChoiceTool(settings)) tools.push(CHOICES_TOOL)
  if (settings.webSearch) tools.push({ type: dynamic ? 'web_search_20260209' : 'web_search_20250305', name: 'web_search', max_uses: 5 })
  if (settings.webFetch) tools.push({ type: dynamic ? 'web_fetch_20260209' : 'web_fetch_20250910', name: 'web_fetch', max_uses: 5, max_content_tokens: 20000 })
  // MCP tools and pictures come last, in the order chatTools() gives (fixed while the switches stay put).
  for (const t of clientTools) tools.push({ name: t.name, description: t.description, input_schema: t.input_schema })
  return tools
}

/** A round of results in Claude's format, stored in the reply and replayed as it is. */
export function toolResultsBlock(outcomes: ClientOutcome[]): Block {
  return {
    type: 'tool_results',
    results: outcomes.map((o) => ({
      type: 'tool_result',
      tool_use_id: o.id,
      content: [
        { type: 'text', text: o.text || '(no output)' },
        ...(o.images ?? []).map((img) => ({ type: 'image', source: { type: 'base64', media_type: img.mediaType, data: img.data } }))
      ],
      ...(o.isError ? { is_error: true } : {})
    }))
  }
}

/**
 * Claude looks at most 20 blocks back from the end for what it cached last time. A message with
 * many files is longer than that, so the end of the message before it is marked as well; without
 * it the whole chat would be paid for again.
 */
function markEarlier(messages: Message[], cache: object): void {
  const before = messages.findLastIndex((m, i) => m.role === 'user' && i < messages.length - 1)
  if (before < 0 || messages.slice(before + 1).reduce((n, m) => n + m.content.length, 0) < 18) return
  // Four marks at most: the system prompt's, the automatic one at the end, and this.
  if (messages.reduce((n, m) => n + m.content.filter((b) => b.cache_control).length, 0) > 1) return
  const content = messages[before].content
  const last = content[content.length - 1]
  if (!last.cache_control) messages[before] = { ...messages[before], content: [...content.slice(0, -1), { ...last, ...cache }] }
}

/** Short lines on what Claude is working on, sent while it thinks, in place of the summary. */
const TITLES_BETA = 'thinking-display-titles-2026-12-01'
/** These send the summary only once they have finished thinking, so they're asked how much they have thought so far. */
const SUMMARY_AFTER = /^claude-(opus|sonnet)-5-6/
const THOUGHT_COUNT_BETA = 'thinking-token-count-2026-05-13'

/** The request body (all but the stream flag) and the betas it needs. */
export function anthropicRequest(req: Pick<GenerateRequest, 'system' | 'history' | 'settings' | 'options' | 'clientTools'>): { body: Record<string, unknown>; betas: string[] } {
  const { settings } = req
  const model = settings.modelId
  const options = req.options ?? anthropicOptions(model, undefined)
  const ttl = settings.cacheTtl
  const cache = settings.caching ? { cache_control: { type: 'ephemeral', ttl } } : {}
  const tools = anthropicTools(settings, req.clientTools)
  const serverTools = new Set(tools.map((t) => t.name as string).filter((n) => n === 'web_search' || n === 'web_fetch'))
  const clientTools = new Set((req.clientTools ?? []).map((t) => t.name))
  const fallbacks = SUPPORTS_FALLBACK.test(model) && claudeFallbackOn()

  const body: Record<string, unknown> = {
    model,
    // Claude needs max_tokens; "model default" means the model's maximum, capped at 64k.
    max_tokens: Math.min(settings.maxTokens ?? 64000, options.maxOutput ?? 128000),
    messages: toMessages(req.history, serverTools, clientTools, fallbacks),
    ...cache
  }
  if (req.system) body.system = [{ type: 'text', text: req.system, ...cache }]
  if (settings.caching) markEarlier(body.messages as Message[], cache)
  if (options.adaptiveThinking) body.thinking = { type: 'adaptive', display: settings.thinkingDisplay }
  // Only levels this model lists; a level from another model would be rejected.
  if (settings.effort && options.efforts.includes(settings.effort)) body.output_config = { effort: settings.effort }
  // The choice tool's input is a few short labels: the API's default buffering (which validates
  // the JSON before streaming it) is worth more here than eager input streaming.
  if (tools.length) body.tools = tools
  const betas: string[] = []
  // A compacted chat's summary block is only understood with the compaction beta, on every request
  // that carries it (without it the API rejects the block as an unknown type).
  if ((body.messages as Message[]).some((m) => m.content.some((b) => b.type === 'compaction'))) betas.push(COMPACTION_BETA)
  if (options.adaptiveThinking && settings.thinkingDisplay === 'titles') betas.push(TITLES_BETA)
  if (options.adaptiveThinking && SUMMARY_AFTER.test(model)) betas.push(THOUGHT_COUNT_BETA)
  if (fallbacks) {
    betas.push('server-side-fallback-2026-07-01')
    body.fallbacks = 'default'
  }
  mergeExtraParams(body, settings.extraParams ?? '')
  return { body, betas }
}

/**
 * A reply's text as one string. Text that follows a search or another tool call starts a new
 * paragraph; text split only by citations joins straight on.
 */
export function replyText(blocks: { type: string; text?: string }[]): string {
  let out = ''
  let broke = false
  for (const b of blocks) {
    if (b.type !== 'text') {
      if (b.type !== 'thinking' && b.type !== 'redacted_thinking') broke = true
      continue
    }
    if (broke && out && b.text) out += '\n\n'
    out += b.text ?? ''
    if (b.text) broke = false
  }
  return out
}

/** A short line for a server tool call as it starts, in English (src/shared/stepWords.ts). */
function activityLabel(name: string, input: { query?: string; url?: string }): string | null {
  if (name === 'web_search') return t('Searching: {query}', { query: input.query ?? '' })
  if (name === 'web_fetch') return t('Reading: {what}', { what: input.url ? domainOf(input.url) : '' })
  return null
}

/** A long run of searches pauses the turn (pause_turn); it's resumed this many times at most. */
const MAX_CONTINUATIONS = 4

/** What goes back to the API from the reply so far: Tasogare's own blocks (pictures made) left out. */
const sendable = (content: Block[]): Message[] => replyTurns(echoFallback(content.filter((b) => REPLAYED.has(b.type)), true))

async function generateAnthropic(req: GenerateRequest): Promise<GenerateResult> {
  if (!req.apiKey) throw new NotSent(t('Add an Anthropic API key in Settings → Model providers.'))
  const client = anthropicClient(req.config, req.apiKey)
  const model = req.settings.modelId
  const started = Date.now()
  const { body, betas } = anthropicRequest(req)
  const messages = body.messages as Message[]

  // Everything the reply has produced so far, across continuations. A paused turn is resumed by
  // sending it back as the assistant turn; the next response carries on from there.
  const content: Block[] = []
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, webSearches: 0 }
  let text = ''
  // How much of `text` the finished rounds' own blocks already hold.
  let settled = 0
  let thinking = ''
  // Text after a tool call starts a new paragraph, as replyText() joins it.
  let broke = false
  let stopReason: string | null = null
  let stopDetails: { category?: string | null; explanation?: string | null } | null = null
  let finalModel = model
  // Another model than the one asked for answered (a fallback), and why: the first switch is kept.
  let fallback: ModelFallback | undefined
  const clientNames = new Set((req.clientTools ?? []).map((t) => t.name))
  let toolRounds = 0
  // The last finished request's prompt and output, and how many requests the reply took.
  let context = 0
  let requests = 0
  // What the request under way has reported so far: a stopped one is billed too.
  let live: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null } | null = null
  let liveFrom = 0
  // What it has thought in that request, as it says itself, and where the text stood before.
  let thought = 0
  let textFrom = 0
  for (let round = 0; round <= MAX_CONTINUATIONS; round++) {
    const sent = content.length ? [...messages, ...sendable(content)] : messages
    const stream = client.beta.messages.stream(
      { ...body, messages: sent, betas } as unknown as Parameters<typeof client.beta.messages.stream>[0],
      { signal: req.signal }
    )
    // Server tool inputs stream as JSON fragments; the line shows once the input is complete.
    const inputs = new Map<number, { name: string; json: string }>()
    live = null
    liveFrom = text.length + thinking.length
    thought = 0
    textFrom = text.length
    try {
      for await (const event of stream) {
        if (event.type === 'message_start') live = { ...event.message.usage }
        else if (event.type === 'message_delta' && live) live.output_tokens = event.usage.output_tokens
        else if (event.type === 'content_block_start') {
          const block = event.content_block
          if (block.type === 'text') {
            if (broke && text) {
              text += '\n\n'
              req.onText('\n\n')
            }
            broke = false
          } else if (block.type === 'server_tool_use') {
            inputs.set(event.index, { name: block.name, json: '' })
            broke = true
          } else if (block.type !== 'thinking' && block.type !== 'redacted_thinking') broke = true
        } else if (event.type === 'content_block_delta') {
          if (event.delta.type === 'text_delta') {
            text += event.delta.text
            req.onText(event.delta.text)
          } else if (event.delta.type === 'thinking_delta') {
            const tokens = event.delta.estimated_tokens ?? 0
            thinking += event.delta.thinking
            thought += tokens
            req.onThinking(event.delta.thinking, tokens)
          } else if (event.delta.type === 'input_json_delta') {
            const call = inputs.get(event.index)
            if (call) call.json += event.delta.partial_json
          }
        } else if (event.type === 'content_block_stop') {
          const call = inputs.get(event.index)
          if (!call) continue
          inputs.delete(event.index)
          let input: { query?: string; url?: string } = {}
          try {
            input = JSON.parse(call.json || '{}')
          } catch {
            // A cut-off input shows without its terms.
          }
          const label = activityLabel(call.name, input)
          if (label) req.onActivity?.(label)
        }
      }
    } catch (err) {
      // Stopped, or failed after tools had run: the rounds already run stay with the reply (shown
      // under it), with what they cost; such a reply replays as text. The rounds before this one
      // are in `content` with their words; only what came since is added.
      if (!req.signal.aborted && !content.length) throw err
      if (!req.signal.aborted) noteModel(__HERE__, err)
      if (live) {
        usage.input += live.input_tokens
        usage.cacheRead += live.cache_read_input_tokens ?? 0
        usage.cacheWrite += live.cache_creation_input_tokens ?? 0
        // The output is only counted at the end, so a cut-off one is told by its length.
        const output = Math.max(live.output_tokens, Math.ceil((text.length + thinking.length - liveFrom) / 4), thought + Math.ceil((text.length - textFrom) / 4))
        usage.output += output
        context = live.input_tokens + (live.cache_read_input_tokens ?? 0) + (live.cache_creation_input_tokens ?? 0) + output
      }
      const rest = text.slice(settled).replace(/^\n+/, '')
      return {
        text,
        thinking: thinking || undefined,
        content: content.length ? [...content, ...(rest ? [{ type: 'text', text: rest }] : [])] : text ? [{ type: 'text', text }] : null,
        usage: {
          input: usage.input,
          output: usage.output,
          cacheRead: usage.cacheRead,
          cacheWrite: usage.cacheWrite,
          ms: Date.now() - started,
          ...(requests && context ? { context } : {}),
          ...(usage.webSearches ? { webSearches: usage.webSearches } : {}),
          ...(fallback ? { fallback } : {})
        },
        modelId: finalModel,
        ...(req.signal.aborted ? {} : { error: describeAnthropicError(err) ?? (err instanceof Error ? err.message : String(err)) })
      }
    }
    const final = await stream.finalMessage()
    content.push(...(final.content as unknown as Block[]))
    settled = text.length
    finalModel = final.model
    const u = final.usage
    usage.input += u.input_tokens
    usage.output += u.output_tokens
    usage.cacheRead += u.cache_read_input_tokens ?? 0
    usage.cacheWrite += u.cache_creation_input_tokens ?? 0
    usage.webSearches += u.server_tool_use?.web_search_requests ?? 0
    context = u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + u.output_tokens
    requests++
    stopReason = final.stop_reason
    stopDetails = (final as unknown as { stop_details?: typeof stopDetails }).stop_details ?? null
    const here = fallbackOf(model, final.model, final.content as unknown as FallbackBlock[], (u as unknown as { iterations?: UsageIteration[] | null }).iterations)
    if (here && (!fallback || (fallback.unexplained && !here.unexplained))) fallback = here
    else if (here && fallback) fallback = { ...fallback, to: here.to }
    // Calls to Tasogare's own tools: run them, add the round, and let the reply carry on. A call
    // to present_choices among them ends the reply instead (its answer is your next message).
    // A tool call from before a switch was the declining model's, and isn't run.
    const calls = afterFallback(final.content as unknown as Block[]).filter((b) => b.type === 'tool_use')
    if (stopReason === 'tool_use' && req.runTools && calls.length && calls.every((c) => clientNames.has(String(c.name)))) {
      const asked = calls.map((c) => ({ id: String(c.id), name: String(c.name), input: (c.input ?? {}) as Record<string, unknown> }))
      if (++toolRounds > MAX_TOOL_ROUNDS) {
        content.push(toolResultsBlock(asked.map((c) => ({ id: c.id, text: TOO_MANY_ROUNDS, isError: true }))))
        break
      }
      const outcomes = await req.runTools(asked)
      content.push(toolResultsBlock(outcomes))
      for (const o of outcomes) if (o.generated) content.push({ type: 'generated_image', ...o.generated })
      broke = true
      if (req.signal.aborted) break
      round = -1 // a new round of the conversation, so pause_turn continuations count afresh
      continue
    }
    if (stopReason !== 'pause_turn') break
  }

  const finalThinking = content
    .filter((b) => b.type === 'thinking')
    .map((b) => b.thinking as string)
    .join('\n\n')
  return {
    text: replyText(content as { type: string; text?: string }[]),
    thinking: finalThinking || undefined,
    content,
    modelId: finalModel,
    usage: {
      input: usage.input,
      output: usage.output,
      cacheRead: usage.cacheRead,
      cacheWrite: usage.cacheWrite,
      ms: Date.now() - started,
      ...(requests > 1 ? { context } : {}),
      ...(usage.webSearches ? { webSearches: usage.webSearches } : {}),
      ...(stopReason === 'max_tokens' ? { cutOff: true } : {}),
      ...(fallback ? { fallback } : {})
    },
    error: stopReason === 'refusal' ? refusalText(stopDetails) : undefined
  }
}

/**
 * Claude's own compaction: the conversation goes up as it stands with the `compaction` option, and
 * a summary block comes back instead of a reply. Same model, system prompt and settings as the
 * chat, so it reads what the chat reads. `instructions`, when given, replace Claude's summary prompt.
 */
export async function compactAnthropic(req: {
  config: ProviderConfig
  apiKey?: string
  system: string
  history: NodeRow[]
  settings: ChatSettings
  options?: ModelOptions
  /** The tools the chat's replies list, so this request starts the same way and reads their cache. */
  clientTools?: ClientToolDef[]
  instructions: string
  /** Stops it (Cancel beside Compacting…). */
  signal?: AbortSignal
}): Promise<{ block: Block; text: string; usage: Usage }> {
  const started = Date.now()
  const { body, betas } = anthropicRequest(req)
  // The summary gets the model's whole output allowance, not the chat's own limit: with thinking
  // counted against it, a big chat's summary ran out of room at a reply-sized limit.
  const room = req.options?.maxOutput ?? 64000
  body.max_tokens = room
  const client = anthropicClient(req.config, req.apiKey ?? '')
  const instructions = req.instructions.trim()
  // Streamed, as a long summary on a big chat can run past what an unstreamed call may take.
  const res = (await explainKey(req.apiKey, () =>
    client.beta.messages
      .stream({ ...body, betas: [...new Set([...betas, COMPACTION_BETA])], compaction: { type: 'summarize', ...(instructions ? { instructions } : {}) } } as unknown as Parameters<typeof client.beta.messages.stream>[0], { signal: req.signal })
      .finalMessage()
  )) as unknown as { content: Block[]; stop_reason: string | null; usage?: CompactionUsage }
  const raw = res.content.find((b) => b.type === 'compaction')
  // A compaction block with no content is the API's way of saying the summary failed.
  const text = raw && typeof raw.content === 'string' ? raw.content : ''
  if (res.stop_reason !== 'compaction' || !raw || !text.trim()) {
    const why: Record<string, string> = {
      max_tokens: t("The summary ran out of room: it reached the model's limit of {room} output tokens before it was finished. Try shorter summary instructions, or lower the effort in Model settings, and compact again.", { room }),
      refusal: t("Claude declined to write this summary. Try again with Claude's own summary prompt (leave Summary instructions empty in Settings → General), or compact with another model."),
      tool_use: t('The model called a tool instead of writing the summary. Add "Do not call tools" to your summary instructions and try again.'),
      model_context_window_exceeded: t('There was no room left in the context for the summary. Try shorter summary instructions.')
    }
    throw new Error(
      (res.stop_reason && why[res.stop_reason]) ??
        (res.stop_reason === 'compaction'
          ? t("Claude couldn't produce a summary this time (it came back empty). Try again, or try Claude's own summary prompt.")
          : t('No summary came back (the reply ended with "{reason}"). Try again in a moment.', { reason: res.stop_reason ?? '?' }))
    )
  }
  const { type: _type, ...rest } = raw
  // Kept with its type first (how Tasogare finds it again) and otherwise exactly as it came.
  return { block: { type: 'compaction', ...rest }, text, usage: compactionUsage(res.usage, Date.now() - started) }
}

type CompactionUsage = { iterations?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }[] }

/**
 * What the summary cost, in Tasogare's usage shape: billed like any request, and reported under
 * usage.iterations (the top-level counts are zero, since no reply was written).
 */
function compactionUsage(u: CompactionUsage | undefined, ms: number): Usage {
  const sum = (key: 'input_tokens' | 'output_tokens' | 'cache_read_input_tokens' | 'cache_creation_input_tokens'): number =>
    (u?.iterations ?? []).reduce((n, it) => n + (it[key] ?? 0), 0)
  return { input: sum('input_tokens'), output: sum('output_tokens'), cacheRead: sum('cache_read_input_tokens'), cacheWrite: sum('cache_creation_input_tokens'), ms }
}

export const ANTHROPIC_DEFAULT_URL = 'https://api.anthropic.com'

/**
 * Every Anthropic client is built from Tasogare's own settings only. The SDK otherwise reads
 * ANTHROPIC_BASE_URL / ANTHROPIC_AUTH_TOKEN from the environment, which other tools (Claude Code
 * among them) set for themselves; inherited, they'd send Tasogare's key to the wrong place.
 */
/** Claude refusing thinking that was written with something before it that has since changed. */
export const staleThinking = (err: unknown): boolean => /signature\W+in\W+thinking\W+block/i.test(err instanceof Error ? err.message : String(err))

export function anthropicClient(config: ProviderConfig, apiKey: string): Anthropic {
  // The SDK adds /v1 itself; an endpoint written with it would become /v1/v1.
  const base = config.baseUrl?.trim().replace(/\/+$/, '').replace(/\/v1$/, '')
  return new Anthropic({ apiKey, authToken: null, baseURL: base || ANTHROPIC_DEFAULT_URL, fetch: fetchSameServer })
}

export function describeAnthropicError(err: unknown): string | undefined {
  if (err instanceof Anthropic.AuthenticationError) {
    const hint = (err as { keyHint?: string }).keyHint
    return sentences(t('Anthropic rejected the API key ({status}).', { status: String(err.status) }), hint ?? t('Check it in Settings → Model providers.'))
  }
  if (err instanceof Anthropic.RateLimitError) return t('Rate limited by Anthropic. Wait a moment and regenerate.')
  if (err instanceof Anthropic.BadRequestError) return t('Anthropic rejected the request: {message}', { message: err.message })
  if (err instanceof Anthropic.APIConnectionError && err.cause instanceof SentElsewhere) return err.cause.message
  if (err instanceof Anthropic.APIConnectionError) return t("Couldn't reach Anthropic. Check your connection.")
  if (err instanceof Anthropic.APIError) return t('Anthropic error {status}: {message}', { status: String(err.status ?? ''), message: err.message })
  return undefined
}
