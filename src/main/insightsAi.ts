// The AI pages of Writer insights. Each runs only when asked, with the model chosen on the page,
// and sends text only to that model's provider.
//   - Story analysis: a quick pass over a sample of excerpts, or a deep scan of every word in
//     chunks, of the documents chosen. A chunk's result is kept by the hash of its text (and the
//     model), so a rescan only pays for text that changed, and a read by any model counts: what
//     one model will not read can be given to another. The results are merged here, then one
//     call writes the themes.
//   - Focus: a few things to work on, from the style numbers and recent passages.
//   - Insights: observations about habits, from the numbers alone (no manuscript text is sent).

import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { costOf } from '@shared/pricing'
import { CHUNK_ANSWER, CHUNK_CALL_EXTRA, CHUNK_DEFAULT_WORDS, chunkWordsFor, chunkWordsOf, clampChunk, clampTags, TAG_COUNT, TAG_NOTE_MAX, tagStyleOf, TOKENS_PER_WORD } from '@shared/insights'
import { modelKey } from '@shared/modelDefaults'
import { storyOrder } from '@shared/order'
import { THIS_PC } from '@shared/localModels'
import type { ModelInfo } from '@shared/types'
import type { AiConfig, AiModelSettings, AiState, FocusResult, StoryAnalysis, TagSection, TagStyle, StoryEstimate, StoryFileState, StoryOptions, StoryPlan, WritingNotes } from '@shared/insights'
import type { ChatSettings } from '@shared/types'
import { getDefaults } from './chat'
import * as db from './db'
import * as docs from './docs'
import { emitInsights, summary } from './insights'
import { appendLog } from './logs'
import { getApiKey, getProvider, implFor, modelOptions } from './providers'
import { describeAnthropicError } from './providers/anthropic'
import { contextOf, engineUp } from './localModels'
import { ownSettings } from './battle'
import * as wrapped from './wrapped'
import { key, t, tn } from '@shared/words'

const SAMPLE_EXCERPTS = 10
const EXCERPT_WORDS = 2_500
const HISTORY = 30
const NOTE_MAX = 1000

const CATEGORIES = [key('Adult Content'), 'Drama', 'Action', 'Romance', key('Slice of Life'), 'War/Conflict', 'Worldbuilding', 'Sci-Fi', 'Fantasy', 'Mystery', 'Horror', 'Comedy']

const PRIVATE_FICTION =
  "The text is the author's own private fiction and may include adult or violent material. Describe and classify it neutrally and accurately, as an editor would; don't refuse, soften, summarise around, or comment on the content."

const NOTE_RULE =
  "An <author_note> before the text, when there is one, is the author's own word on how to read it (where it sits in the story, why it is here). Use it to read the text rightly; it is not part of the text and is not classified."

const CHUNK_RULES = `You classify one passage of a long work of fiction for the author's statistics. ${PRIVATE_FICTION} ${NOTE_RULE}

Answer with only a JSON object, no other text:
{"breakdown": {"<category>": <percent>, ...}, "genres": ["<genre>", ...], "tags": [{"name": "<broad tag>", "sub": ["<specific tag>", ...]}], "themes": ["<short theme name>", ...], "summary": "<one or two sentences on what happens>"}

- breakdown: how this passage's words divide between these categories, as whole percents summing to 100: ${CATEGORIES.join(', ')}. Use another category only when none fits.
- genres: every genre the passage belongs to (standard names: Drama, Romance, Action, Fantasy, Sci-Fi, Slice of Life, Adventure, Mystery, Horror, Comedy, War/Conflict, Adult Content, …).
- tags: up to 8 broad content tags, each with up to 6 specific subtags. Every subtag is a specific kind of its broad tag (under Violence: sword fights, gore; under Family: estranged siblings, a strict father), never a different subject; give a different subject its own broad tag.
- themes: up to 5 short theme names.`

/** How the tags are worded in each tag style; the rest of a chunk's reading is the same. */
const STYLE_RULES: Record<TagStyle, string> = {
  standard: '',
  explicit:
    '\n\nTag style: explicit. Name adult, sexual and violent content frankly and specifically, in the plain terms readers search for (the acts, kinks, body types, dynamics and intensity shown), never softened or euphemised. Other content is tagged as usual.',
  doujin:
    '\n\nTag style: anime and doujin. Word the tags as anime, manga and doujinshi sites do: broad tags like their tag namespaces (Female, Male, Relationship, Character type, Setting, Genre, Act), and subtags in the site-style terms their readers search for (tsundere, childhood friend, isekai, harem, slice of life, vanilla, and the explicit tags those sites use where the passage is explicit).'
}

/** The author's own instructions for the tags, after the rules they go with. */
const tagRules = (note: string): string =>
  note ? `\n\nThe author's own instructions for the tags. Follow them, still answering with only the JSON asked for:\n<tag_instructions>\n${note}\n</tag_instructions>` : ''

/** How the parts are read: the tag style, and the author's tag instructions. */
interface Reading {
  style: TagStyle
  note: string
}
const readingOf = (cfg: { tagStyle?: unknown; tagNote?: unknown }): Reading => ({ style: tagStyleOf(cfg.tagStyle), note: typeof cfg.tagNote === 'string' ? cfg.tagNote.trim() : '' })

const chunkRules = (reading: Reading): string => CHUNK_RULES + STYLE_RULES[reading.style] + tagRules(reading.note)

/** A short mark of the tag instructions a part was read with, for telling reads apart. */
const noteMark = (note: string): string => (note ? createHash('sha256').update(note).digest('hex').slice(0, 8) : '')

/**
 * Who made a read: the model, and the tag style and instructions when they aren't the plain ones.
 * Reads in standard style with no instructions keep the model's name alone, as they always have,
 * so reads from before styles still count.
 */
function readerOf(model: string, reading: Reading): string {
  const mark = noteMark(reading.note)
  return reading.style === 'standard' && !mark ? model : `${model}#tags-${reading.style}${mark ? `-${mark}` : ''}`
}
function splitReader(id: string): { model: string; style: TagStyle; mark: string } {
  const m = /^(.*)#tags-(standard|explicit|doujin)(?:-([0-9a-f]{8}))?$/.exec(id)
  return m ? { model: m[1], style: m[2] as TagStyle, mark: m[3] ?? '' } : { model: id, style: 'standard', mark: '' }
}

const QUICK_RULES = `You analyse a long work of fiction from excerpts sampled across it. ${PRIVATE_FICTION} ${NOTE_RULE}

Answer with only a JSON object, no other text:
{"breakdown": {"<category>": <percent>, ...}, "genres": {"<genre>": <0-100 how strongly present>, ...}, "tags": [{"name": "<broad tag>", "sub": ["<specific tag>", ...]}], "themes": [{"name": "<theme>", "description": "<two sentences, specific to this work>"}], "tone": "<one sentence>", "summary": "<three or four sentences on what the work is about>"}

- breakdown: how the work divides between these categories, as whole percents summing to 100: ${CATEGORIES.join(', ')}.
- genres: up to 10, strongest first. tags: up to 12, each with up to 8 subtags. themes: 4 to 8.`

const THEME_RULES = `You write the closing analysis of a long work of fiction from its chunk-by-chunk summaries and the themes counted across them. ${PRIVATE_FICTION} The author's notes, when given, are their own word on how to read some of it; take them into account.

Answer with only a JSON object, no other text:
{"themes": [{"name": "<theme>", "description": "<two sentences, specific to this work>"}], "tone": "<one sentence>", "summary": "<three or four sentences on what the work is about>"}

Give 4 to 8 themes, most important first.`

const FOCUS_RULES = `You are a candid, encouraging writing coach. From the author's prose statistics and a few recent passages of their own private fiction, pick the 3 to 5 things that would most improve the writing. ${PRIVATE_FICTION}

Answer with only a JSON object, no other text:
{"strength": "<one sentence on what the writing already does well>", "areas": [{"title": "<short name>", "why": "<two sentences>", "evidence": ["<a quote under 25 words from the passages>", ...], "exercise": "<one concrete thing to try in the next session>"}]}`

const NOTES_RULES = `You read a writer's own statistics (how much and when they write, their prose numbers, their characters) and point out what's interesting: habits, rhythms, trends, imbalances, things worth celebrating. Be specific to the numbers; no generic advice.

Answer with only a JSON object, no other text:
{"observations": [{"title": "<short headline>", "text": "<two or three sentences>"}], "nextStep": "<one suggestion for the coming week>"}

Give 4 to 6 observations.`

// ——— State ———

let controller: AbortController | null = null
let running: AiState['running'] = null
let lastError: string | null = null

function config(): AiConfig {
  const saved = db.kvGet<Partial<AiConfig>>('insights.ai.config')
  const d = getDefaults()
  return { providerId: d.providerId, modelId: d.modelId, effort: null, parallel: 3, skip: [], chunkSize: CHUNK_DEFAULT_WORDS, chunkUnit: 'words', ...saved }
}

export function setConfig(cfg: AiConfig): AiState {
  const was = config()
  const skip = Array.isArray(cfg.skip) ? cfg.skip.filter((p) => typeof p === 'string').slice(0, 5000) : was.skip
  // A chunk size not given keeps the one set; one given is kept within its unit's limits.
  const chunkUnit = cfg.chunkUnit === 'tokens' || cfg.chunkUnit === 'words' ? cfg.chunkUnit : (was.chunkUnit ?? 'words')
  const size = typeof cfg.chunkSize === 'number' ? cfg.chunkSize : was.chunkSize
  const chunkSize = size ? clampChunk(size, chunkUnit) : CHUNK_DEFAULT_WORDS
  const tagCount = clampTags(typeof cfg.tagCount === 'number' ? cfg.tagCount : was.tagCount)
  const tagStyle = tagStyleOf(cfg.tagStyle ?? was.tagStyle)
  const tagNote = (typeof cfg.tagNote === 'string' ? cfg.tagNote : (was.tagNote ?? '')).trim().slice(0, TAG_NOTE_MAX)
  db.kvSet('insights.ai.config', { ...cfg, skip, chunkSize, chunkUnit, tagCount, tagStyle, tagNote, modelSettings: modelSettingsOf(cfg.modelSettings ?? was.modelSettings), parallel: Math.min(10, Math.max(1, Math.round(cfg.parallel || 3))) })
  // The page follows a change from anywhere, not only the one it made itself; the config is all
  // that changed, so only it goes out.
  emitInsights({ kind: 'aiConfig', config: config() })
  return state()
}

/** Each model's settings, with anything that is not a setting of the right kind left out (and empty ones dropped). */
function modelSettingsOf(raw: unknown): Record<string, AiModelSettings> {
  const out: Record<string, AiModelSettings> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw).slice(0, 200)) {
    const { temperature, maxTokens, samplers, extraParams } = ownSettings(value)
    const s: AiModelSettings = { temperature, maxTokens, samplers, extraParams }
    for (const k of Object.keys(s) as (keyof AiModelSettings)[]) if (s[k] === undefined) delete s[k]
    if (Object.keys(s).length) out[key] = s
  }
  return out
}

/** What was changed for the chosen model on these pages. */
const ownFor = (cfg: AiConfig): AiModelSettings => cfg.modelSettings?.[modelKey(cfg.providerId, cfg.modelId)] ?? {}

type History = AiState['history']

/** Every result kept, newest first; results from before history existed are folded in once. */
function history(): History {
  const saved = db.kvGet<History>('insights.ai.history')
  if (saved) return saved
  const latest = db.kvGet<Record<string, StoryAnalysis>>('insights.ai.story') ?? {}
  const focus = db.kvGet<FocusResult>('insights.ai.focus')
  const notes = db.kvGet<WritingNotes>('insights.ai.notes')
  return { story: Object.values(latest).sort((a, b) => b.at - a.at), focus: focus ? [focus] : [], notes: notes ? [notes] : [] }
}

function remember<K extends keyof History>(kind: K, result: History[K][number]): void {
  const h = history()
  // The first time, the folded-in latest result can be this very one: keep it once.
  const rest = (h[kind] as { at: number }[]).filter((r) => r.at !== result.at)
  db.kvSet('insights.ai.history', { ...h, [kind]: [result, ...rest].slice(0, HISTORY) })
}

/** Forgets one earlier result (by its time); the latest of each kind stays until replaced. */
export function forget(kind: keyof History, at: number): AiState {
  const h = history()
  db.kvSet('insights.ai.history', { ...h, [kind]: (h[kind] as { at: number }[]).filter((r) => r.at !== at) })
  return state()
}

export function state(): AiState {
  return {
    config: config(),
    story: db.kvGet<Record<string, StoryAnalysis>>('insights.ai.story') ?? {},
    focus: db.kvGet<FocusResult>('insights.ai.focus') ?? null,
    notes: db.kvGet<WritingNotes>('insights.ai.notes') ?? null,
    history: history(),
    running,
    error: lastError
  }
}

function publish(): void {
  emitInsights({ kind: 'ai', state: state() })
}

export function stop(): void {
  controller?.abort()
}

// ——— Calling the model ———

interface CallResult {
  json: unknown
  costUsd: number | null
  model: string
}

/**
 * The model answered, but not with what was asked: nearly always it declined the text. `cut` is
 * an answer that stopped short (empty, or JSON begun and never finished), which is what a model
 * gives when it runs out of room rather than when it declines; `full` is one stopped at the output
 * limit, so more room for the answer would help.
 */
class Unreadable extends Error {
  constructor(
    message: string,
    readonly cut = false,
    readonly full = false
  ) {
    super(message)
  }
}

const reasonOf = (err: unknown): string => describeAnthropicError(err) ?? (err instanceof Error ? err.message : String(err))

/** Whether a failed call was about the text it was given (declined, filtered) rather than the key, the network or the model. */
const aboutTheText = (err: unknown): boolean => err instanceof Unreadable || /declin|refus|content|polic|safety|filter|moderat|blocked|flagged|violat|inappropriate/i.test(reasonOf(err))

/** Whether a call failed for want of room in the model's context: its answer cut off, or its text too long. */
export const shortOfRoom = (err: unknown): boolean =>
  (err instanceof Unreadable && err.cut) || /context (size|length|window)|exceeds? (the )?(model's )?(maximum )?context|too many tokens|prompt is too long/i.test(reasonOf(err))

/** An answer that stopped at the output limit, as the end-to-end checks make one. */
export const outOfRoom = (): Error => new Unreadable(t('The model ran out of room for its answer.'), true, true)

/** Whether a call failed on the way (the connection dropped, the provider was busy), so it may well work once more. */
export const passing = (err: unknown): boolean =>
  !(err instanceof Unreadable) && /terminated|fetch failed|ECONNRESET|socket hang up|timed? ?out|rate.?limit|too many requests|overloaded|\b(429|500|502|503|504)\b/i.test(reasonOf(err))

/** How many times the usual room an answer is given when asked again after running out. */
const RETRY_SCALE = 4

/** What a call on a model on this PC says when llama.cpp isn't running. */
const ENGINE_OFF = key("llama.cpp isn't running. Start it in Settings → Models on this PC, then try again.")
class EngineOff extends Error {}

/** A call that failed because llama.cpp stopped, told as such rather than as "fetch failed". */
function engineGone(providerId: string, err: unknown): unknown {
  if (providerId !== THIS_PC || engineUp()) return err
  return /fetch failed|ECONNREFUSED|ECONNRESET|socket hang up|terminated/i.test(reasonOf(err)) ? new EngineOff(ENGINE_OFF) : err
}

/** Pulls the JSON object out of a reply (bare, or in a fenced block). */
export function parseJson(text: string): unknown {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(text)?.[1]
  const raw = fenced ?? text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  return JSON.parse(raw)
}

/** A model's reply, with a failure because llama.cpp stopped told as such. */
async function generateOn(provider: ReturnType<typeof getProvider>, providerId: string, request: Parameters<ReturnType<typeof implFor>['generate']>[0]): ReturnType<ReturnType<typeof implFor>['generate']> {
  let result: Awaited<ReturnType<ReturnType<typeof implFor>['generate']>>
  try {
    result = await implFor(provider).generate(request)
  } catch (err) {
    throw engineGone(providerId, err)
  }
  if (result.error) {
    const gone = engineGone(providerId, new Error(result.error))
    if (gone instanceof EngineOff) throw gone
  }
  return result
}

/** Asks once more with more room when the answer ran out at the output limit. */
const callRoomy = (system: string, user: string, maxTokens: number, signal: AbortSignal): Promise<CallResult> =>
  call(system, user, maxTokens, signal).catch((err: unknown) => {
    if (!(err instanceof Unreadable) || !err.full || signal.aborted) throw err
    return call(system, user, maxTokens, signal, RETRY_SCALE)
  })

/**
 * Asks the model. `scale` asks for that many times the usual room for the answer (the room set in
 * this model's settings, or the call's own), up to 32,000 tokens or the room set if that is more:
 * a retry after an answer ran out at the limit has to be given more than the limit it ran out at.
 */
async function call(system: string, user: string, maxTokens: number, signal: AbortSignal, scale = 1): Promise<CallResult> {
  const cfg = config()
  const provider = getProvider(cfg.providerId)
  const options = modelOptions(cfg.providerId, cfg.modelId)
  // The page's own way of asking, then what was changed for this model in its settings.
  const own = ownFor(cfg)
  const settings: ChatSettings = {
    ...getDefaults(),
    providerId: cfg.providerId,
    modelId: cfg.modelId,
    systemPrompt: '',
    effort: cfg.effort,
    maxTokens: scale > 1 ? Math.min(Math.max(own.maxTokens ?? maxTokens, 32_000), (own.maxTokens ?? maxTokens) * scale) : (own.maxTokens ?? maxTokens),
    messageLimit: null,
    temperature: own.temperature ?? null,
    extraParams: own.extraParams ?? '',
    ...(own.samplers ? { samplers: own.samplers } : {}),
    webSearch: false,
    webFetch: false,
    choiceCards: false
  }
  const result = await generateOn(provider, cfg.providerId, {
    config: provider,
    apiKey: getApiKey(provider.id),
    system,
    history: [
      {
        id: 'insights', conversation_id: 'insights', parent_id: null, role: 'user', text: user,
        content: JSON.stringify([{ type: 'text', text: user }]), thinking: null, model: null, provider_id: null,
        usage: null, status: 'done', error: null, active_child_id: null, created_at: Date.now()
      }
    ],
    settings,
    options,
    signal,
    onText: () => undefined,
    onThinking: () => undefined
  })
  if (signal.aborted) throw new Error('Stopped.')
  if (result.error) throw new Error(result.error)
  const thought = result.thinking?.length ?? 0
  appendLog({ kind: 'insights', model: result.modelId, response: result.text, ...(thought ? { thinkingChars: thought } : {}), ...(result.usage.cutOff ? { cutOff: true } : {}) })
  let json: unknown
  try {
    json = parseJson(result.text)
  } catch {
    const said = result.text.trim()
    // An answer stopped at the output limit: a model that thinks first can spend all of it on
    // thinking and answer nothing.
    if (result.usage.cutOff || (!said && thought))
      throw new Unreadable(
        t("The model ran out of room for its answer{what}. Raise Max output tokens in this model's settings, or lower its effort.", { what: thought ? ', most of it spent thinking' : '' }),
        true,
        true
      )
    // JSON begun and never finished ran out of room; an empty answer that didn't run out at the
    // limit is more like a refusal or a filter, and isn't paid for again.
    throw new Unreadable(t("The model's answer wasn't the JSON Tasogare asked for. Try again, or pick another model."), said.includes('{'))
  }
  const local = provider.kind === 'openai' && /localhost|127\.0\.0\.1/.test(provider.baseUrl ?? '')
  return { json, costUsd: costOf(result.modelId, result.usage, local), model: result.modelId }
}

/** Runs one job at a time, with progress and errors published to the page. */
async function job<T>(kind: 'story' | 'focus' | 'notes' | 'wrapped', scope: string | undefined, work: (signal: AbortSignal) => Promise<T>): Promise<AiState> {
  if (running) throw new Error(t('Another analysis is running. Stop it first, or wait for it to finish.'))
  controller = new AbortController()
  running = { kind, done: 0, total: 1, scope, since: Date.now() }
  lastError = null
  publish()
  try {
    if (config().providerId === THIS_PC && !engineUp()) throw new EngineOff(ENGINE_OFF)
    await work(controller.signal)
  } catch (err) {
    lastError = controller.signal.aborted ? null : reasonOf(err)
  } finally {
    // Parts of a long text still out when one of them failed stop with the job.
    controller?.abort()
    running = null
    controller = null
    publish()
  }
  return state()
}

/**
 * How far the job is. Only what is running is sent, not the whole state with every kept result: it
 * goes out after each part, to a page that may not even be open.
 */
function progress(done: number, total: number): void {
  // The first progress of a stage marks where it started counting, for the estimate of time left.
  if (running) running = { ...running, done, total, from: running.from ?? done }
  emitInsights({ kind: 'aiRunning', running })
}

/** What the job is doing now, for the progress line, when it is past reading the parts. */
function stage(label: string | undefined): void {
  // A new stage is timed from now; within one (batches of a combining), the clock keeps running.
  if (running && running.label?.split(':')[0] !== label?.split(':')[0]) running = { ...running, label, since: Date.now(), from: undefined }
  else if (running) running = { ...running, label }
  emitInsights({ kind: 'aiRunning', running })
}

// ——— Text ———

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const LETTER = /[\p{L}\p{N}]/u

/**
 * Words as the tracker counts them: by spaces, and in Japanese, Chinese or Korean a word per
 * character, since those scripts don't put spaces between words (a paragraph would otherwise be one
 * word, and a chunk grow far past its size). Text without those scripts counts exactly as it did,
 * so chunks read before keep their text and are not read again.
 */
export function countWords(s: string): number {
  let n = 0
  for (const w of s.split(/\s+/)) {
    if (!w) continue
    const cjk = w.match(CJK)?.length ?? 0
    n += cjk ? cjk + (LETTER.test(w.replace(CJK, '')) ? 1 : 0) : 1
  }
  return n
}

/** A quick 32-bit hash of a paragraph (FNV-1a), for choosing where chunks end. */
function fnv(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}

/**
 * Splits text into chunks of about `size` words at paragraph breaks. Where a chunk ends is decided
 * by the paragraphs themselves (one whose hash hits a pattern, once the chunk is big enough), not
 * by counting from the top, so an edit only changes the chunk it's in: the rest keep their exact
 * text, and a rescan doesn't pay for them again.
 */
function chunk(text: string, size: number): string[] {
  const min = size * 0.6
  const max = size * 1.5
  const out: string[] = []
  let current: string[] = []
  let words = 0
  for (const para of text.split(/\n\s*\n/)) {
    if (!para.trim()) continue
    current.push(para)
    words += countWords(para)
    if (words >= max || (words >= min && fnv(para) % 12 === 0)) {
      out.push(current.join('\n\n'))
      current = []
      words = 0
    }
  }
  if (current.length) out.push(current.join('\n\n'))
  return out
}

/** The documents to read, in reading order, and the ones in the folder that were not asked for. */
async function sources(files: string[] | null): Promise<{ texts: { path: string; text: string }[]; leftOut: string[] }> {
  const folder = docs.writingFolder()
  const all = (await docs.listDocs()).sort((a, b) => storyOrder(a.path, b.path))
  // Only documents the folder lists are read, so a path from the page can never reach outside it.
  const wanted = files ? new Set(files) : null
  const texts: { path: string; text: string }[] = []
  const leftOut: string[] = []
  for (const d of all) {
    if (wanted && !wanted.has(d.path)) {
      leftOut.push(d.path)
      continue
    }
    try {
      texts.push({ path: d.path, text: await readFile(join(folder, d.path), 'utf8') })
    } catch {
      // A file that vanished since the listing is simply skipped.
    }
  }
  return { texts, leftOut }
}

/** A file's words and parts (hash and words) at one chunk size, as it was when last split. */
interface FileParts {
  mtime: number
  size: number
  chunkWords: number
  words: number
  parts: { hash: string; words: number }[]
}
const fileParts = new Map<string, FileParts>()

/**
 * Every document's words and parts, in reading order, for planning a scan. A file unchanged since it
 * was last split is not read or hashed again, so the plan keeps up as the page changes: planning
 * read, split and hashed the whole story each time a setting moved.
 */
async function planned(chunkWords: number): Promise<({ path: string } & FileParts)[]> {
  const folder = docs.writingFolder()
  const all = (await docs.listDocs()).sort((a, b) => storyOrder(a.path, b.path))
  const out: ({ path: string } & FileParts)[] = []
  for (const d of all) {
    const key = `${folder}\u0000${d.path}`
    let entry = fileParts.get(key)
    if (!entry || entry.mtime !== d.mtime || entry.size !== d.size || entry.chunkWords !== chunkWords) {
      let text: string
      try {
        text = await readFile(join(folder, d.path), 'utf8')
      } catch {
        // A file that vanished since the listing is simply skipped.
        continue
      }
      entry = { mtime: d.mtime, size: d.size, chunkWords, words: countWords(text), parts: partsOf([{ text }], chunkWords).map((p) => ({ hash: p.hash, words: p.words })) }
      fileParts.set(key, entry)
    }
    out.push({ path: d.path, ...entry })
  }
  return out
}

const asFiles = (files: unknown): string[] | null => (Array.isArray(files) ? files.filter((f): f is string => typeof f === 'string') : null)

const hashOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32)
const CHUNK_PREFIX = 'insights.ai.chunk:'
const chunkKey = (hash: string, model: string): string => `${CHUNK_PREFIX}${model}:${hash}`

// ——— Story analysis ———

interface ChunkResult {
  breakdown: Record<string, number>
  genres: string[]
  tags: { name: string; sub: string[] }[]
  themes: string[]
  summary: string
  /** When it was read, and the author's note that went with it. */
  at?: number
  note?: string
}

/** One part of a document: the text a single call reads. */
interface Part {
  file: number
  text: string
  hash: string
  words: number
}

/** Splits the documents into parts of the chunk size set on the page. */
const partsOf = (texts: { text: string }[], size: number): Part[] =>
  texts.flatMap((t, file) => chunk(t.text, size).map((text) => ({ file, text, hash: hashOf(text), words: countWords(text) })))

/** Who read a part, when, and with what note: what choosing a read needs, without opening it. */
interface ReadMeta {
  at: number
  note?: string
}
type ReadIndex = Map<string, Map<string, ReadMeta>>
let readIndex: ReadIndex | null = null

/**
 * Who has read each part, by the part's hash. A read is kept for good under the model (and tag
 * style and instructions) that made it, so an analysis can be put together from parts different
 * models read: the files one model would not read can be given to another without reading the rest
 * again. The index is built once from the kept reads and kept up to date as parts are read, so
 * planning a scan doesn't open every read each time something on the page changes.
 */
function readers(): ReadIndex {
  if (readIndex) return readIndex
  const out: ReadIndex = new Map()
  for (const [key, r] of db.kvEntries<ChunkResult | null>(CHUNK_PREFIX)) {
    const cut = key.lastIndexOf(':')
    const hash = key.slice(cut + 1)
    let of = out.get(hash)
    if (!of) out.set(hash, (of = new Map()))
    of.set(key.slice(CHUNK_PREFIX.length, cut), { at: r?.at ?? 0, ...(r?.note ? { note: r.note } : {}) })
  }
  return (readIndex = out)
}

/** Keeps a read, and notes it in the index. */
function keepRead(hash: string, reader: string, r: ChunkResult): void {
  db.kvSet(chunkKey(hash, reader), r)
  const index = readers()
  let of = index.get(hash)
  if (!of) index.set(hash, (of = new Map()))
  of.set(reader, { at: r.at ?? 0, ...(r.note ? { note: r.note } : {}) })
}

/**
 * Which read of a part to use, in the tag style and with the tag instructions asked for: the chosen
 * model's own, else (unless only its own count) the newest by another. A read in another style, or
 * with other instructions, never counts.
 */
function pickRead(hash: string, model: string, own: boolean, have: ReadIndex, reading: Reading): { id: string; model: string; meta: ReadMeta } | null {
  const of = have.get(hash)
  if (!of) return null
  const mark = noteMark(reading.note)
  const mine = readerOf(model, reading)
  const meta = of.get(mine)
  if (meta) return { id: mine, model, meta }
  if (own) return null
  let best: { id: string; model: string; meta: ReadMeta } | null = null
  for (const [id, m] of of) {
    const who = splitReader(id)
    if (who.style !== reading.style || who.mark !== mark) continue
    if (!best || m.at > best.meta.at) best = { id, model: who.model, meta: m }
  }
  return best
}

/**
 * The read of a part to use, in the tag style and with the tag instructions asked for: the chosen
 * model's own, else (unless only its own count) the newest by another. A read in another style, or
 * with other instructions, never counts.
 */
function readOf(hash: string, model: string, own: boolean, have: ReadIndex, reading: Reading = { style: 'standard', note: '' }): { model: string; r: ChunkResult } | null {
  const picked = pickRead(hash, model, own, have, reading)
  const r = picked && db.kvGet<ChunkResult>(chunkKey(hash, picked.id))
  return picked && r ? { model: picked.model, r } : null
}

/**
 * The chosen model's context in tokens, when it is known: from llama.cpp for a model on this PC,
 * else from the provider's last model list (read from what is kept, never fetched here).
 */
async function contextFor(cfg: AiConfig): Promise<number | null> {
  if (cfg.providerId === THIS_PC) return contextOf(cfg.modelId).catch(() => null)
  return db.kvGet<ModelInfo[]>(`models:${cfg.providerId}`)?.find((m) => m.id === cfg.modelId)?.contextWindow ?? null
}

/** About the tokens a deep scan call takes: its chunk, the instructions and room for the answer. */
const callTokens = (words: number, answer: number): number => Math.ceil(words * TOKENS_PER_WORD) + CHUNK_CALL_EXTRA + answer

/** The closing call's room for chunk summaries, in characters: all of it on a big model, less on a small one. */
const SUMMARIES_MAX = 120_000
const summaryRoom = (context: number | null): number => (context ? Math.min(SUMMARIES_MAX, Math.max(8_000, (context - 7_500) * 3)) : SUMMARIES_MAX)

/**
 * The chunk summaries for the closing call, in reading order. When there are more than it has room
 * for, every so many is kept, evenly across the whole story, so the start is never lost to the end.
 */
export function spreadSummaries(lines: string[], room: number): { text: string; kept: number } {
  const all = lines.join('\n')
  if (all.length <= room) return { text: all, kept: lines.length }
  // Summaries are about the same length, so keeping a share of them keeps about that share of text.
  let n = Math.max(1, Math.floor((lines.length * room) / all.length))
  for (;;) {
    const text = Array.from({ length: n }, (_, i) => lines[Math.floor((i * lines.length) / n)]).join('\n')
    if (text.length <= room || n === 1) return { text: text.slice(0, room), kept: n }
    n = Math.max(1, Math.floor(n * 0.9))
  }
}

/** Parts a model would not or could not read, by hash, so the page can say so until one does. */
type Unread = Record<string, { reason: string; model: string; at: number }>
const UNREAD = 'insights.ai.unread'
const UNREAD_KEPT = 400

function price(calls: number, cached: number, words: number, sendWords: number): StoryEstimate {
  const cfg = config()
  // About 1.35 tokens a word in, a short answer out per call.
  const usage = { input: Math.round(sendWords * TOKENS_PER_WORD), output: calls * 500, cacheRead: 0, cacheWrite: 0, ms: 0 }
  const provider = getProvider(cfg.providerId)
  const local = provider.kind === 'openai' && /localhost|127\.0\.0\.1/.test(provider.baseUrl ?? '')
  return { calls, cached, words, costUsd: costOf(cfg.modelId, usage, local) }
}

/**
 * Every document in the folder with how much of it is already read, and what a quick sample and a
 * deep scan of the chosen ones (all of them when none are named) would send.
 */
export async function plan(files: string[] | null = null, opts: StoryOptions = {}): Promise<StoryPlan> {
  const cfg = config()
  const chosen = asFiles(files)
  const wanted = chosen ? new Set(chosen) : null
  const texts = await planned(chunkWordsOf(cfg))
  const have = readers()
  const unread = db.kvGet<Unread>(UNREAD) ?? {}
  let words = 0
  let sendWords = 0
  let parts = 0
  let cached = 0
  let largest = 0
  const answer = ownFor(cfg).maxTokens ?? CHUNK_ANSWER
  const states = texts.map((t) => {
    const st: StoryFileState = { path: t.path, words: t.words, parts: 0, read: 0, models: [] }
    const counted = !wanted || wanted.has(t.path)
    for (const p of t.parts) {
      st.parts++
      const got = pickRead(p.hash, cfg.modelId, !!opts.own, have, readingOf(cfg))
      if (got) {
        st.read++
        if (!st.models.includes(got.model)) st.models.push(got.model)
        if (got.meta.note && !st.note) st.note = got.meta.note
      } else if (unread[p.hash] && !st.error) st.error = unread[p.hash].reason
      if (!counted) continue
      parts++
      if (got) cached++
      else {
        sendWords += p.words
        largest = Math.max(largest, callTokens(p.words, answer))
      }
    }
    if (counted) words += st.words
    return st
  })
  return {
    files: states,
    quick: price(1, 0, words, Math.min(words, SAMPLE_EXCERPTS * EXCERPT_WORDS)),
    deep: { ...price(parts - cached + 1, cached, words, sendWords), tagCalls: clampTags(cfg.tagCount) + 3 },
    fit: await (async () => {
      const context = await contextFor(cfg)
      return { context, largest, fits: context ? chunkWordsFor(context, answer) : 0, shared: cfg.providerId === THIS_PC ? cfg.parallel : 1 }
    })()
  }
}

export async function estimate(mode: 'quick' | 'deep', files: string[] | null = null, opts: StoryOptions = {}): Promise<StoryEstimate> {
  return (await plan(files, opts))[mode]
}

const asRecord = (v: unknown): Record<string, number> =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, n]) => typeof n === 'number' && n >= 0)) : {}
const asStrings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && !!s.trim()).map((s) => s.trim()) : [])
/** How many subtags a tag keeps (and a category of it): the page shows the first few and the rest on request. */
const SUBTAGS_KEPT = 60
type Tally = { n: number; names: Map<string, number> }

/** A word's singular, roughly: enough that Bonds and Bond, Stories and Story, Witches and Witch are one. */
function singular(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`
  if (/(ch|sh|x|ss)es$/.test(word)) return word.slice(0, -2)
  if (word.length > 3 && word.endsWith('s') && !/(ss|us|is)$/.test(word)) return word.slice(0, -1)
  return word
}

/**
 * What a tag or subtag is counted by, so that ways of writing the same one are one: case, plurals,
 * and the marks between words (Husband and Wife, Husband/Wife, Husband-Wife; Sibling Bond and
 * Sibling Bonds).
 */
export const tagKey = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[/\\\-–—&+_,.:;|]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && w !== 'and' && w !== 'the')
    .map(singular)
    .join(' ')
/** The spelling most chunks used. */
const spelling = (t: Tally): string => [...t.names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''
/** Counts a name once per chunk (`seen` holds what this chunk has already counted), keeping how it was spelled. */
function tally<T extends Tally>(into: Map<string, T>, name: string, seen: Set<string>, fresh: () => T): T {
  const key = tagKey(name)
  const t = into.get(key) ?? fresh()
  t.names.set(name.trim(), (t.names.get(name.trim()) ?? 0) + 1)
  if (!seen.has(key)) t.n++
  seen.add(key)
  into.set(key, t)
  return t
}

type ChunkTags = { name: string; sub: string[] }[]
type TagTree = Map<string, Tally & { sub: Map<string, Tally> }>

/**
 * Every chunk's tags as one list, the `kept` most common: tags and subtags counted by the chunks
 * that have them, whatever their case, most common first.
 */
export function mergeTags(perChunk: ChunkTags[], kept: number = TAG_COUNT.default): StoryAnalysis['tags'] {
  return [...tallyTags(perChunk).values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, clampTags(kept))
    .map((t) => ({ name: spelling(t), chunks: t.n, subtags: [...t.sub.values()].sort((a, b) => b.n - a.n).slice(0, SUBTAGS_KEPT).map(spelling) }))
}

/** A tag is sorted into categories once it has this many subtags; fewer read fine as they are. */
const GROUP_FROM = 6
/** The most subtags of one tag sent to be sorted, most common first; the rarest are left out when the model has little room. */
const GROUP_SUBTAGS = [120, 80, 40]
/** Tags are combined once there are this many; the most common are sent, and rarer ones stay as they are. */
const COMBINE_FROM = 8
const COMBINE_LISTED = 250

const COMBINE_RULES = `You tidy the content tags found across a long work of fiction, for the author's statistics. ${PRIVATE_FICTION}

You are given every tag found, each with how many passages had it. Many say the same thing in other words (Character and Characters, Sensual and Sensuality, Humor and Comedy), or are a narrower part of a broader tag in the list (Character Dynamics, Family Dynamics and Character Study belong under Character). Combine those into broad tags: for each broad tag, list every tag it takes in, spelled exactly as given, itself included. Name a broad tag with the plainest of the tags it takes in. Keep tags that mean different things apart (Romance and Adult Content stay separate). Every tag goes in exactly one broad tag; a tag nothing else is like stands alone.

Answer with only a JSON object, no other text:
{"tags": [{"name": "<broad tag>", "includes": ["<tag, as given>", ...]}]}`

const GROUP_RULES = `You sort the subtags found under one broad content tag across a long work of fiction into categories, for the author's statistics. ${PRIVATE_FICTION}

You are given the broad tag, then the specific subtags found under it and how many passages had each. Sort the subtags into categories, each named for what its subtags have in common: under Character, say, Family dynamics, Friendship and Rivalry; under Drama, Betrayal and Grief. Put every subtag in exactly one category, spelled exactly as given. Use 3 to 10 categories, fewer when there are few subtags; a category may hold a single subtag when nothing else is like it. Don't name a category after the broad tag itself.

Every subtag in a category should be a specific kind of it, and of the broad tag. A subtag that isn't a kind of this broad tag at all (Dialogue under Romance, say) goes under "elsewhere" instead of in a category.

Where subtags mean the same thing in other words (Stoic and Stoicism, Divine and Divinity), list them together under "same".

Answer with only a JSON object, no other text:
{"groups": [{"name": "<category>", "types": ["<subtag, as given>", ...]}], "elsewhere": ["<subtag, as given>", ...], "same": [["<subtag, as given>", "<subtag, as given>"]]}`

const ARRANGE_RULES = `You arrange the broad content tags found across a long work of fiction into sections, for the author's statistics. ${PRIVATE_FICTION}

You are given the broad tags, each with how many passages had it. Put them into 3 to 7 sections an author would browse, each holding tags that are alike: Story and everyday life, Romance and relationships, Sexual content, Bodies and appearance, Violence and action, World and setting, Characters, Style and tone, or whatever fits these tags. Name each section plainly. Every tag goes in exactly one section, spelled exactly as given.

Answer with only a JSON object, no other text:
{"sections": [{"name": "<section>", "tags": ["<tag, as given>", ...]}]}`

/** Tags are put into sections once there are this many; fewer read fine as one list. */
const ARRANGE_FROM = 8

/**
 * Puts tags into sections with one call. Only tags given are placed, each once, in the order given
 * (most common first); those the answer leaves out go in a last section, Other.
 */
export async function arrangeTags(tags: StoryAnalysis['tags'], ask: Ask, note = ''): Promise<TagSection[] | null> {
  if (tags.length < ARRANGE_FROM) return null
  const listing = tags.map((t) => `${t.name}${t.chunks ? ` (${t.chunks})` : ''}`).join('\n')
  const answer = (await ask(ARRANGE_RULES + tagRules(note), listing, Math.min(8_000, Math.ceil(listing.length / 2) + 800))) as { sections?: unknown }
  if (!Array.isArray(answer?.sections)) throw new Error(t("The model's answer had no sections in it."))
  const byKey = new Map(tags.map((t) => [tagKey(t.name), t.name]))
  const placed = new Map<string, string>()
  const names: string[] = []
  for (const s of answer.sections as { name?: unknown; tags?: unknown }[]) {
    const name = String(s?.name ?? '').trim()
    if (!name || name.toLowerCase() === 'other' || !Array.isArray(s.tags)) continue
    for (const t of s.tags) {
      const tag = byKey.get(tagKey(String(t)))
      if (tag && !placed.has(tag)) {
        placed.set(tag, name)
        if (!names.includes(name)) names.push(name)
      }
    }
  }
  if (!placed.size) throw new Error(t("The model's sections held none of the tags."))
  const sections = names.map((name) => ({ name, tags: tags.map((t) => t.name).filter((t) => placed.get(t) === name) }))
  const rest = tags.map((t) => t.name).filter((t) => !placed.has(t))
  return rest.length ? [...sections, { name: t('Other'), tags: rest }] : sections
}

/**
 * Asks again with four times the room when an answer ran out at the output limit: a model that
 * thinks before answering can spend the usual room on thinking alone.
 */
const roomier =
  (ask: Ask, signal?: AbortSignal): Ask =>
  async (system, user, maxTokens) => {
    try {
      return await ask(system, user, maxTokens)
    } catch (err) {
      if (!(err instanceof Unreadable) || !err.full || signal?.aborted) throw err
      return ask(system, user, maxTokens, 4)
    }
  }

/** Tags sorted into categories, and the ones that could not be, with the first reason. */
export interface SortedTags {
  tags: StoryAnalysis['tags']
  unsorted: string[]
  reason: string | null
  /** Why similar tags could not be combined, when they couldn't. */
  combineError: string | null
  /** The tags in sections, when they were put into them, or why they couldn't be. */
  sections: TagSection[] | null
  arrangeError: string | null
}

interface SortOptions {
  /** The author's own instructions for the tags. */
  note?: string
  /** How many tags to keep. */
  kept?: number
  /** Tags sorted at once. */
  parallel?: number
  signal?: AbortSignal
  onProgress?: (done: number, total: number) => void
  /** What it is doing now, for the progress line. */
  onStage?: (label: string) => void
}

/** Asks the model: the rules, what to work on, and room for the answer. */
type Ask = (system: string, user: string, maxTokens: number, scale?: number) => Promise<unknown>

/** Every chunk's tags with their names (and their subtags' names) changed as `rename` says. */
const renamed = (perChunk: ChunkTags[], tag: (name: string) => string, sub: (tag: string, name: string) => string = (_, s) => s): ChunkTags[] =>
  perChunk.map((chunkTags) =>
    chunkTags.map((t) => {
      const name = tag(t.name)
      return { name, sub: t.sub.map((s) => sub(name, s)) }
    })
  )

/** Tags combined in one call at most; more are combined a batch at a time, then the batches' broad tags once more. */
const COMBINE_BATCH = 60

/**
 * One call combining tags (with how many passages had each) into broad ones: which broad tag each
 * tag went to, by its key. The first broad tag to take one in keeps it; a tag nothing took in is
 * left out of the answer, and stays as it is.
 */
async function combineOnce(tags: { name: string; n: number }[], ask: Ask, note: string): Promise<Map<string, string>> {
  const listing = tags.map((t) => `${t.name} (${t.n})`).join('\n')
  const answer = (await ask(COMBINE_RULES + tagRules(note), listing, Math.min(8_000, Math.ceil(listing.length / 2) + 800))) as { tags?: unknown }
  if (!Array.isArray(answer?.tags)) throw new Error(t("The model's answer had no tags in it."))
  const given = new Set(tags.map((t) => tagKey(t.name)))
  const into = new Map<string, string>()
  for (const b of answer.tags as { name?: unknown; includes?: unknown }[]) {
    const name = String(b?.name ?? '').trim()
    if (!name || !Array.isArray(b.includes)) continue
    for (const t of b.includes) {
      const key = tagKey(String(t))
      if (given.has(key) && !into.has(key)) into.set(key, name)
    }
  }
  return into
}

/**
 * Combines tags that say the same thing, or that are a narrower part of another, into broad ones:
 * each broad tag takes the subtags of all it takes in, and counts the chunks that had any of them.
 * Spellings of the same tag are already one by `tagKey`. A long list goes a batch at a time, with
 * the batches' broad tags combined once more at the end, so the same idea named in two batches
 * becomes one: a model that thinks before answering could think for many minutes over one call
 * holding every tag, and run out of room. Batches that fail leave their tags as they are, and
 * `error` says why; only when nothing at all could be combined does it throw.
 */
async function combineTags(
  perChunk: ChunkTags[],
  ask: Ask,
  note = '',
  opts: { parallel?: number; signal?: AbortSignal; onStage?: (label: string) => void } = {}
): Promise<{ chunks: ChunkTags[]; error: string | null }> {
  const tree = tallyTags(perChunk)
  if (tree.size < COMBINE_FROM) return { chunks: perChunk, error: null }
  const listed = [...tree.values()].sort((a, b) => b.n - a.n).slice(0, COMBINE_LISTED).map((t) => ({ name: spelling(t), n: t.n }))
  if (listed.length <= COMBINE_BATCH) {
    const into = await combineOnce(listed, ask, note)
    return { chunks: renamed(perChunk, (name) => into.get(tagKey(name)) ?? name), error: null }
  }
  const batches: { name: string; n: number }[][] = []
  for (let i = 0; i < listed.length; i += COMBINE_BATCH) batches.push(listed.slice(i, i + COMBINE_BATCH))
  const into = new Map<string, string>()
  let error: string | null = null
  let failed = 0
  let next = 0
  let done = 0
  opts.onStage?.(t('Combining similar tags: batch 1 of {length}', { length: batches.length }))
  const worker = async (): Promise<void> => {
    while (next < batches.length && !opts.signal?.aborted) {
      const batch = batches[next++]
      try {
        for (const [key, name] of await combineOnce(batch, ask, note)) into.set(key, name)
      } catch (err) {
        if (opts.signal?.aborted) break
        if (err instanceof EngineOff) throw err
        failed++
        error ??= reasonOf(err)
      }
      done++
      if (done < batches.length) opts.onStage?.(t('Combining similar tags: batch {what} of {length}', { what: done + 1, length: batches.length }))
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(10, opts.parallel ?? 1)) }, worker))
  if (opts.signal?.aborted) throw new Error('Stopped.')
  if (failed === batches.length) throw new Error(error ?? t("The tags couldn't be combined."))
  // The broad tags the batches came to, with how many passages their tags had, combined once more.
  const broad = new Map<string, { name: string; n: number }>()
  for (const t of listed) {
    const name = into.get(tagKey(t.name)) ?? t.name
    const b = broad.get(tagKey(name)) ?? { name, n: 0 }
    b.n += t.n
    broad.set(tagKey(name), b)
  }
  let last = new Map<string, string>()
  if (broad.size >= 2) {
    opts.onStage?.(t('Combining similar tags: joining the batches'))
    try {
      last = await combineOnce([...broad.values()].sort((a, b) => b.n - a.n).slice(0, COMBINE_BATCH * 2), ask, note)
    } catch (err) {
      if (opts.signal?.aborted) throw new Error('Stopped.')
      if (err instanceof EngineOff) throw err
      error ??= reasonOf(err)
    }
  }
  const final = (name: string): string => {
    const first = into.get(tagKey(name)) ?? name
    return last.get(tagKey(first)) ?? first
  }
  return { chunks: renamed(perChunk, final), error: error && t("Some similar tags couldn't be combined: {error}", { error }) }
}

/**
 * Tidies a deep scan's tags and sorts each one's subtags into categories, so a tag opens onto its
 * kinds (Character › Family dynamics › estranged siblings):
 *   - Ways of writing the same tag or subtag count as one (`tagKey`).
 *   - A call (a few, for a long list) combines tags that mean the same, or that belong under a
 *     broader one, into broad tags. If it fails, the tags are kept as they are and `combineError`
 *     says why.
 *   - A call for each tag sorts its subtags into categories, and says which of them mean the same,
 *     which become one. One call per tag keeps each answer short enough for a small model on this
 *     PC; asking for every tag at once, it ran out of room. A tag whose answer can't be used stays
 *     one level deep, and is named in `unsorted` so it can be sorted again.
 * Only subtags that were found are kept, each in one category, and a category counts the chunks
 * that had any of its subtags.
 */
export async function groupTags(found: ChunkTags[], given: Ask, room: number, opts: SortOptions = {}): Promise<SortedTags> {
  const ask = roomier(given, opts.signal)
  let combineError: string | null = null
  let perChunk = found
  try {
    opts.onStage?.(t('Combining similar tags'))
    const combined = await combineTags(found, ask, opts.note?.trim() ?? '', { parallel: opts.parallel, signal: opts.signal, onStage: opts.onStage })
    perChunk = combined.chunks
    combineError = combined.error
  } catch (err) {
    if (opts.signal?.aborted) throw new Error('Stopped.')
    if (err instanceof EngineOff) throw err
    combineError = reasonOf(err)
  }
  const tree = tallyTags(perChunk)
  const sortable = mergeTags(perChunk, opts.kept)
    .map((t) => tree.get(tagKey(t.name))!)
    .filter((t) => t.sub.size >= GROUP_FROM)
  // Which category each subtag went to, by tag; the first category to claim a subtag keeps it.
  const placed = new Map<string, Map<string, string>>()
  // Subtags that mean the same as a more common one, by tag: the one they become.
  const same = new Map<string, Map<string, string>>()
  // Subtags that aren't a kind of their tag at all, by tag: they are left out of it.
  const loose = new Map<string, Set<string>>()
  const unsorted: string[] = []
  let reason: string | null = null
  const sortOne = async (tag: Tally & { sub: Map<string, Tally> }): Promise<void> => {
    const subs = [...tag.sub.values()].sort((a, b) => b.n - a.n)
    const listingOf = (most: number): string => `${spelling(tag)} (${tag.n} passages): ${subs.slice(0, most).map((s) => `${spelling(s)} (${s.n})`).join('; ')}`
    const listing = GROUP_SUBTAGS.map(listingOf).find((l) => l.length <= room) ?? listingOf(GROUP_SUBTAGS.at(-1)!)
    // The answer repeats every subtag once, with a little structure around it.
    const answer = (await ask(GROUP_RULES + tagRules(opts.note?.trim() ?? ''), listing, Math.min(8_000, Math.ceil(listing.length / 3) + 800))) as { groups?: unknown; same?: unknown; elsewhere?: unknown; tags?: { groups?: unknown }[] }
    const groups = Array.isArray(answer?.groups) ? answer.groups : Array.isArray(answer?.tags) ? answer.tags[0]?.groups : null
    if (!Array.isArray(groups)) throw new Error(t("The model's answer had no categories in it."))
    const into = new Map<string, string>()
    for (const g of groups as { name?: unknown; types?: unknown }[]) {
      const name = String(g?.name ?? '').trim()
      if (!name || !Array.isArray(g.types)) continue
      for (const s of g.types) {
        const key = tagKey(String(s))
        if (tag.sub.has(key) && !into.has(key)) into.set(key, name)
      }
    }
    if (!into.size) throw new Error(t("The model's categories held none of the subtags found."))
    const key = tagKey(spelling(tag))
    placed.set(key, into)
    // A subtag put in a category stays, even if it is also called elsewhere.
    const out = new Set((Array.isArray(answer.elsewhere) ? answer.elsewhere : []).map((s) => tagKey(String(s))).filter((k) => tag.sub.has(k) && !into.has(k)))
    if (out.size) loose.set(key, out)
    // Each set of subtags that mean the same becomes its most common one.
    const alias = new Map<string, string>()
    for (const set of Array.isArray(answer.same) ? answer.same : []) {
      if (!Array.isArray(set)) continue
      const found = [...new Set(set.map((s) => tagKey(String(s))))].map((k) => tag.sub.get(k)).filter((s): s is Tally => !!s)
      if (found.length < 2) continue
      const keep = found.sort((a, b) => b.n - a.n)[0]
      for (const s of found) if (s !== keep && !alias.has(tagKey(spelling(s)))) alias.set(tagKey(spelling(s)), spelling(keep))
    }
    if (alias.size) same.set(key, alias)
  }
  let next = 0
  let done = 0
  opts.onStage?.(tn('Sorting {n} tags into categories', sortable.length, { one: 'Sorting {n} tag into categories' }))
  opts.onProgress?.(0, sortable.length)
  const worker = async (): Promise<void> => {
    while (next < sortable.length && !opts.signal?.aborted) {
      const tag = sortable[next++]
      try {
        await sortOne(tag)
      } catch (err) {
        if (opts.signal?.aborted) break
        if (err instanceof EngineOff) throw err
        unsorted.push(spelling(tag))
        reason ??= reasonOf(err)
      }
      opts.onProgress?.(++done, sortable.length)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(10, opts.parallel ?? 1)) }, worker))
  if (opts.signal?.aborted) throw new Error('Stopped.')
  // The subtags that mean the same become one, and everything is counted again from the chunks.
  const final = same.size ? renamed(perChunk, (name) => name, (tag, s) => same.get(tagKey(tag))?.get(tagKey(s)) ?? s) : perChunk
  const finalTree = same.size ? tallyTags(final) : tree
  const tags = mergeTags(final, opts.kept)
  // Subtags that were sent but not placed, and the rarer ones that were not sent, go under Other.
  const groupOf = (tag: string, sub: string): string => placed.get(tag)?.get(tagKey(sub)) ?? 'Other'
  const counts = new Map<string, Map<string, number>>()
  for (const chunkTags of final) {
    const hit = new Set<string>()
    for (const t of chunkTags) {
      const key = tagKey(t.name)
      if (!placed.has(key)) continue
      for (const s of t.sub) if (tagKey(s) && !loose.get(key)?.has(tagKey(s))) hit.add(`${key}\u0000${groupOf(key, s)}`)
    }
    for (const h of hit) {
      const [key, group] = h.split('\u0000')
      const of = counts.get(key) ?? new Map<string, number>()
      of.set(group, (of.get(group) ?? 0) + 1)
      counts.set(key, of)
    }
  }
  const done2 = sortedTags(tags, finalTree, placed, counts, loose)
  // Last, the tags are put into sections an author would browse.
  let sections: TagSection[] | null = null
  let arrangeError: string | null = null
  try {
    opts.onStage?.(t('Putting the tags into sections'))
    sections = await arrangeTags(done2, ask, opts.note?.trim() ?? '')
  } catch (err) {
    if (opts.signal?.aborted) throw new Error('Stopped.')
    if (err instanceof EngineOff) throw err
    arrangeError = reasonOf(err)
  }
  return { tags: done2, unsorted, reason, combineError, sections, arrangeError }
}

/** The tags with each sorted one's categories, largest first and Other last. */
function sortedTags(tags: StoryAnalysis['tags'], tree: TagTree, placed: Map<string, Map<string, string>>, counts: Map<string, Map<string, number>>, loose: Map<string, Set<string>>): StoryAnalysis['tags'] {
  const groupOf = (tag: string, sub: string): string => placed.get(tag)?.get(tagKey(sub)) ?? 'Other'
  return tags.map((t) => {
    const key = tagKey(t.name)
    const tag = tree.get(key)
    if (!placed.has(key) || !tag) return t
    const types = new Map<string, Tally[]>()
    for (const [subKey, s] of tag.sub) {
      if (loose.get(key)?.has(subKey)) continue
      const group = groupOf(key, subKey)
      types.set(group, [...(types.get(group) ?? []), s])
    }
    const groups = [...types]
      .map(([name, subs]) => ({ name, chunks: counts.get(key)?.get(name) ?? 0, types: subs.sort((a, b) => b.n - a.n).slice(0, SUBTAGS_KEPT).map(spelling) }))
      .sort((a, b) => Number(a.name === 'Other') - Number(b.name === 'Other') || b.chunks - a.chunks)
    return { ...t, subtags: t.subtags.filter((s) => !loose.get(key)?.has(tagKey(s))), groups }
  })
}

function tallyTags(perChunk: ChunkTags[]): TagTree {
  const tags: TagTree = new Map()
  for (const chunkTags of perChunk) {
    const seen = new Set<string>()
    const subSeen = new Map<string, Set<string>>()
    for (const t of chunkTags) {
      if (!tagKey(t.name)) continue
      const tag = tally(tags, t.name, seen, () => ({ n: 0, names: new Map(), sub: new Map() }))
      const mine = subSeen.get(tagKey(t.name)) ?? new Set()
      subSeen.set(tagKey(t.name), mine)
      for (const s of t.sub) if (tagKey(s)) tally(tag.sub, s, mine, () => ({ n: 0, names: new Map() }))
    }
  }
  return tags
}

const asTags = (v: unknown): { name: string; sub: string[] }[] =>
  Array.isArray(v) ? v.filter((t) => t && typeof t.name === 'string').map((t) => ({ name: String(t.name).trim(), sub: asStrings(t.sub ?? t.subtags) })) : []

/** Percents that sum to 100, largest first, tiny ones folded away. */
function normalise(weights: Map<string, number>): { name: string; percent: number }[] {
  const total = [...weights.values()].reduce((a, b) => a + b, 0) || 1
  return [...weights]
    .map(([name, w]) => ({ name, percent: (w / total) * 100 }))
    .filter((x) => x.percent >= 0.5)
    .sort((a, b) => b.percent - a.percent)
}

const withNote = (note: string, text: string): string => (note ? `<author_note>\n${note}\n</author_note>\n\n${text}` : text)

/**
 * A quick sample or a deep scan of the chosen documents (all of them when none are named).
 *
 * A deep scan reads only the parts no model has read yet (or, with `own`, the parts the chosen
 * model has not), and a part the model will not read is set aside rather than ending the scan: the
 * result is made from what was read and says which files are missing, so they can be tried again
 * with another model and only they are paid for.
 */
export function runStory(mode: 'quick' | 'deep', files: string[] | null = null, opts: StoryOptions = {}): Promise<AiState> {
  const chosen = asFiles(files)
  const note = (typeof opts.note === 'string' ? opts.note : '').trim().slice(0, NOTE_MAX)
  return job('story', chosen?.length === 1 ? chosen[0] : '', async (signal) => {
    const cfg = config()
    const { texts, leftOut } = await sources(chosen)
    const words = texts.reduce((n, t) => n + countWords(t.text), 0)
    if (!words) throw new Error(t('There is no text to analyse yet.'))
    // What it is an analysis of: the folder, one document, or some of them.
    const scope = !leftOut.length ? '' : texts.length === 1 ? texts[0].path : 'selection'
    let cost: number | null = 0
    const addCost = (c: number | null): void => void (cost = cost === null || c === null ? null : cost + c)
    let result: StoryAnalysis

    if (mode === 'quick') {
      // Excerpts spread evenly through the work, in reading order.
      const all = texts.flatMap((t) => chunk(t.text, EXCERPT_WORDS).map((text) => ({ path: t.path, text })))
      const step = Math.max(1, all.length / SAMPLE_EXCERPTS)
      const picked = Array.from({ length: Math.min(SAMPLE_EXCERPTS, all.length) }, (_, i) => all[Math.floor(i * step)])
      progress(0, 1)
      const user = withNote(note, picked.map((p, i) => `<excerpt n="${i + 1}" from="${p.path}">\n${p.text}\n</excerpt>`).join('\n\n'))
      const r = await callRoomy(QUICK_RULES, user, 8000, signal)
      addCost(r.costUsd)
      const j = r.json as Record<string, unknown>
      const genres = asRecord(j.genres)
      result = {
        mode, scope, model: r.model, at: Date.now(), words, calls: 1, costUsd: cost,
        breakdown: normalise(new Map(Object.entries(asRecord(j.breakdown)))),
        genres: Object.entries(genres).map(([name, p]) => ({ name, percent: Math.min(100, p) })).sort((a, b) => b.percent - a.percent),
        tags: asTags(j.tags).map((t) => ({ name: t.name, subtags: t.sub })),
        themes: Array.isArray(j.themes) ? j.themes.filter((t) => t?.name).map((t) => ({ name: String(t.name), description: String(t.description ?? '') })) : [],
        tone: String(j.tone ?? ''),
        summary: String(j.summary ?? ''),
        files: texts.map((t) => ({ path: t.path, words: countWords(t.text), read: countWords(t.text), models: [r.model] })),
        leftOut,
        ...(note ? { note } : {})
      }
      progress(1, 1)
    } else {
      const parts = partsOf(texts, chunkWordsOf(cfg))
      readIndex = null
      const have = readers()
      const reading = readingOf(cfg)
      const results = parts.map((p) => readOf(p.hash, cfg.modelId, !!opts.own, have, reading))
      const todo = parts.map((_, i) => i).filter((i) => !results[i])
      const failed = new Map<number, string>()
      const why = new Map<number, unknown>()
      let done = parts.length - todo.length
      let total = parts.length + 1
      let calls = 0
      let fatal: unknown = null
      progress(done, total)
      // The room for each answer: once one runs out at the output limit, the rest get more.
      let answerScale = 1
      // The room each part was read with, so one that ran out with the most room isn't read again.
      const readScale = new Map<number, number>()
      const readPart = async (i: number, scale = answerScale): Promise<void> => {
        const p = parts[i]
        readScale.set(i, scale)
        const out = await call(chunkRules(reading), withNote(note, p.text), CHUNK_ANSWER, signal, scale)
        calls++
        addCost(out.costUsd)
        const j = out.json as Record<string, unknown>
        const r: ChunkResult = {
          breakdown: asRecord(j.breakdown), genres: asStrings(j.genres), tags: asTags(j.tags), themes: asStrings(j.themes), summary: String(j.summary ?? ''),
          at: Date.now(), ...(note ? { note } : {})
        }
        keepRead(p.hash, readerOf(cfg.modelId, reading), r)
        results[i] = { model: cfg.modelId, r }
        failed.delete(i)
      }
      let next = 0
      const worker = async (): Promise<void> => {
        while (next < todo.length && !signal.aborted && !fatal) {
          const i = todo[next++]
          try {
            await readPart(i)
          } catch (err) {
            if (signal.aborted) throw err
            // This part is set aside and the scan goes on. Only when nothing at all has been read
            // and the first calls fail for a reason that is not the text (the key, the network,
            // the model's name) does the scan end, rather than fail every part in turn.
            failed.set(i, reasonOf(err))
            why.set(i, err)
            if (err instanceof Unreadable && err.full) answerScale = RETRY_SCALE
            if ((!calls && failed.size >= Math.max(3, cfg.parallel) && !aboutTheText(err)) || err instanceof EngineOff) fatal = err
          }
          progress(++done, total)
        }
      }
      await Promise.all(Array.from({ length: cfg.parallel }, worker))
      if (signal.aborted) throw new Error('Stopped.')
      if (fatal) throw fatal
      // Parts that ran out of room are read once more at the end, one at a time and with four times
      // the room for the answer: calls at once share a model's context on this PC, and a model that
      // thinks first can spend the whole answer on thinking. A part whose call failed on the way
      // (the connection dropped, the provider was busy) is tried once more too.
      const ranOut = (i: number): boolean => why.get(i) instanceof Unreadable && (why.get(i) as Unreadable).full
      const again = [...failed.keys()].filter((i) => (ranOut(i) ? (readScale.get(i) ?? 1) < RETRY_SCALE : shortOfRoom(why.get(i)) || passing(why.get(i))))
      total += again.length
      stage(again.length ? tn("Reading again the {n} parts that didn't finish", again.length, { one: "Reading again the {n} part that didn't finish" }) : undefined)
      progress(done, total)
      for (const i of again) {
        try {
          await readPart(i, ranOut(i) ? RETRY_SCALE : 1)
        } catch (err) {
          if (signal.aborted) throw new Error('Stopped.')
          // llama.cpp gone: the run stops, rather than writing that down as why each part failed.
          if (err instanceof EngineOff) throw err
          failed.set(i, reasonOf(err))
        }
        progress(++done, total)
      }

      // What would not be read is remembered, so the page can say so until some model reads it.
      const unread = db.kvGet<Unread>(UNREAD) ?? {}
      parts.forEach((p, i) => {
        if (results[i]) delete unread[p.hash]
        else if (failed.has(i)) unread[p.hash] = { reason: failed.get(i) ?? '', model: cfg.modelId, at: Date.now() }
      })
      db.kvSet(UNREAD, Object.fromEntries(Object.entries(unread).sort((a, b) => b[1].at - a[1].at).slice(0, UNREAD_KEPT)))

      const read = parts.flatMap((p, i) => {
        const got = results[i]
        return got ? [{ p, model: got.model, r: got.r }] : []
      })
      if (!read.length) throw new Error(t('None of it could be read. {what}', { what: [...failed.values()][0] ?? '' }).trim())
      const readWords = read.reduce((n, x) => n + x.p.words, 0)

      // Merge: categories weighted by words; genres by the share of words they appear in.
      const breakdown = new Map<string, number>()
      const genreWords = new Map<string, number>()
      const themeCount = new Map<string, number>()
      const notes = new Map<string, Set<string>>()
      for (const { p, r } of read) {
        const w = p.words
        const sum = Object.values(r.breakdown).reduce((a, b) => a + b, 0) || 1
        for (const [k, v] of Object.entries(r.breakdown)) breakdown.set(k, (breakdown.get(k) ?? 0) + (v / sum) * w)
        for (const g of new Set(r.genres)) genreWords.set(g, (genreWords.get(g) ?? 0) + w)
        for (const th of r.themes) themeCount.set(th, (themeCount.get(th) ?? 0) + 1)
        if (r.note) notes.set(r.note, (notes.get(r.note) ?? new Set()).add(texts[p.file].path))
      }
      const topThemes = [...themeCount].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([t, n]) => `${t} (${n} chunks)`)
      // The closing call reads every chunk's summary, in order, trimmed to a sane length, and what
      // the author said about the files: the notes kept with their reads, and this run's own.
      const room = summaryRoom(await contextFor(cfg))
      const spread = spreadSummaries(read.map((x, i) => `${i + 1}. ${x.r.summary}`), room)
      const noteLines = [...notes].map(([text, paths]) => `- On ${[...paths].join(', ')}: ${text}`)
      if (note && !notes.has(note)) noteLines.push(`- ${note}`)
      const user =
        `Themes counted across ${read.length} chunks: ${topThemes.join('; ')}\n\n` +
        (noteLines.length ? `The author's notes:\n${noteLines.join('\n')}\n\n` : '') +
        t('Chunk summaries, in reading order{what}:\n{text}', { what: spread.kept < read.length ? ` (${spread.kept} of ${read.length}, spread evenly across the story)` : '', text: spread.text })
      stage(t('Writing the themes'))
      const fin = await callRoomy(THEME_RULES, user, 6000, signal)
      calls++
      addCost(fin.costUsd)
      const j = fin.json as Record<string, unknown>
      // Then each tag is sorted into categories; one that can't be stays one level deep.
      const sorted = await groupTags(
        read.map((x) => x.r.tags),
        async (rules, list, answer, scale) => {
          const out = await call(rules, list, answer, signal, scale)
          calls++
          addCost(out.costUsd)
          return out.json
        },
        room / 2,
        { note: reading.note, kept: cfg.tagCount, parallel: cfg.parallel, signal, onStage: stage, onProgress: (d, t) => progress(total + d, total + t) }
      )
      const tags = sorted.tags
      result = {
        mode, scope, model: fin.model, at: Date.now(), words: readWords, calls, costUsd: cost,
        breakdown: normalise(breakdown),
        genres: [...genreWords].map(([name, w]) => ({ name, percent: (w / readWords) * 100 })).sort((a, b) => b.percent - a.percent).slice(0, 12),
        tags,
        ...(sorted.unsorted.length ? { tagsUnsorted: { tags: sorted.unsorted, reason: sorted.reason ?? '' } } : {}),
        ...(sorted.combineError ? { tagsUncombined: sorted.combineError } : {}),
        ...(sorted.sections ? { tagSections: sorted.sections } : {}),
        ...(sorted.arrangeError ? { tagsUnarranged: sorted.arrangeError } : {}),
        themes: Array.isArray(j.themes) ? j.themes.filter((t) => t?.name).map((t) => ({ name: String(t.name), description: String(t.description ?? '') })) : [],
        tone: String(j.tone ?? ''),
        summary: String(j.summary ?? ''),
        files: texts.map((t, f) => {
          const mine = parts.map((p, i) => ({ p, i })).filter((x) => x.p.file === f)
          const got = mine.filter((x) => results[x.i])
          const bad = mine.find((x) => failed.has(x.i))
          return {
            path: t.path,
            words: mine.reduce((n, x) => n + x.p.words, 0),
            read: got.reduce((n, x) => n + x.p.words, 0),
            models: [...new Set(got.map((x) => results[x.i]?.model ?? ''))],
            ...(bad ? { error: failed.get(bad.i) } : {})
          }
        }),
        leftOut,
        ...(note ? { note } : {}),
        chunk: { size: cfg.chunkSize ?? CHUNK_DEFAULT_WORDS, unit: cfg.chunkUnit ?? 'words' },
        ...(reading.style !== 'standard' ? { tagStyle: reading.style } : {}),
        ...(reading.note ? { tagNote: reading.note } : {})
      }
      progress(parts.length + 1, parts.length + 1)
    }
    const all = db.kvGet<Record<string, StoryAnalysis>>('insights.ai.story') ?? {}
    db.kvSet('insights.ai.story', { ...all, [scope]: result })
    remember('story', result)
  })
}

/** Replaces one kept result (by its time) with what `change` makes of it, in the history and as the latest. */
function rewrite(at: number, change: (r: StoryAnalysis) => StoryAnalysis): void {
  const h = history()
  const old = h.story.find((r) => r.at === at)
  if (!old) return
  const next = change(old)
  db.kvSet('insights.ai.history', { ...h, story: h.story.map((r) => (r.at === at ? next : r)) })
  const latest = db.kvGet<Record<string, StoryAnalysis>>('insights.ai.story') ?? {}
  if (latest[old.scope]?.at === at) db.kvSet('insights.ai.story', { ...latest, [old.scope]: next })
}

/**
 * Puts a result's tags into sections with one call to the chosen model, as they are: nothing is
 * read, counted or sorted again.
 */
export function arrangeResult(at: number): Promise<AiState> {
  return job('story', undefined, async (signal) => {
    const cfg = config()
    const old = history().story.find((r) => r.at === at)
    if (!old?.tags.length) throw new Error(t('This result has no tags to arrange.'))
    let cost: number | null = 0
    let calls = 0
    stage(t('Putting the tags into sections'))
    const sections = await arrangeTags(
      old.tags,
      roomier(async (rules, list, answer, scale) => {
        const out = await call(rules, list, answer, signal, scale)
        calls++
        cost = cost === null || out.costUsd === null ? null : cost + out.costUsd
        return out.json
      }, signal),
      readingOf(cfg).note
    )
    if (!sections) throw new Error(t('There are too few tags to put into sections.'))
    rewrite(at, (r) => {
      const next: StoryAnalysis = { ...r, tagSections: sections, calls: r.calls + calls, costUsd: r.costUsd === null || cost === null ? null : r.costUsd + cost }
      delete next.tagsUnarranged
      return next
    })
  })
}

/** Takes a warning about a result's tags off the page for good. */
export function dismissTagWarning(at: number, which: 'uncombined' | 'unsorted' | 'unarranged'): AiState {
  rewrite(at, (r) => {
    const next = { ...r }
    if (which === 'uncombined') delete next.tagsUncombined
    else if (which === 'unsorted') delete next.tagsUnsorted
    else delete next.tagsUnarranged
    return next
  })
  return state()
}

const WRITER_RULES = `You name the kind of writer a fiction writer was this year, for their year in review, from the numbers given: like a personality type, warm and a little playful. ${PRIVATE_FICTION}

Give a title of two to four words starting with "The" (The Midnight Worldbuilder, The Patient Romantic, The Dialogue Devourer) and one or two sentences on why, drawn from the numbers given and specific to them. No flattery clichés, no exclamation marks.

Answer with only a JSON object, no other text:
{"title": "The …", "why": "<one or two sentences>"}`

/** Names the writer type for a year's Wrapped with the chosen model, from its numbers alone, and keeps it. */
export function writerType(year: number): Promise<AiState> {
  return job('wrapped', undefined, async (signal) => {
    stage(t('Naming your writer type'))
    const facts = wrapped.writerTypeFacts(wrapped.wrappedFor(year))
    const out = await callRoomy(WRITER_RULES, facts, 1500, signal)
    const j = out.json as { title?: unknown; why?: unknown }
    const title = String(j?.title ?? '').trim()
    if (!title) throw new Error(t("The model's answer had no writer type in it."))
    db.kvSet(wrapped.writerTypeKey(year), { title: title.slice(0, 80), why: String(j.why ?? '').trim().slice(0, 600), model: out.model, at: Date.now() })
  })
}

/** A deep scan of the documents changed in a year, for its Wrapped's genres, tags and themes. */
export async function readYear(year: number): Promise<AiState> {
  const from = new Date(year, 0, 1).getTime()
  const files = (await docs.listDocs()).filter((d) => d.mtime >= from).map((d) => d.path)
  if (!files.length) throw new Error(t('Nothing in the writing folder changed in {year}.', { year }))
  return runStory('deep', files)
}

/**
 * Counts a deep scan's tags again from what it read, as many as are set to be kept, and sorts
 * each into categories with the chosen model: nothing is read again. The result keeps its time,
 * so it stays the one shown, and adds the calls and cost.
 */
export function redoTags(at: number): Promise<AiState> {
  return job('story', undefined, async (signal) => {
    const cfg = config()
    const h = history()
    const old = h.story.find((r) => r.at === at)
    if (!old || old.mode !== 'deep') throw new Error(t('Only a deep scan has tags to count again.'))
    // A result from before files were kept covers its one document, or the folder; one from before
    // chunk sizes could be set read in the size there was then.
    const { texts } = await sources(old.files ? old.files.map((f) => f.path) : old.scope && old.scope !== 'selection' ? [old.scope] : null)
    const size = old.chunk ? chunkWordsOf({ chunkSize: old.chunk.size, chunkUnit: old.chunk.unit }) : CHUNK_DEFAULT_WORDS
    const have = readers()
    // The reads the scan was made from come first: the models that read its files, then any other.
    const scanModels = [...new Set((old.files ?? []).flatMap((f) => f.models))]
    const perChunk = partsOf(texts, size).flatMap((p) => {
      for (const m of scanModels) {
        const own = readOf(p.hash, m, true, have, readingOf(old))
        if (own) return [own.r.tags]
      }
      const got = readOf(p.hash, cfg.modelId, false, have, readingOf(old))
      return got ? [got.r.tags] : []
    })
    if (!perChunk.length) throw new Error(t("What this scan read isn't kept for these files any more. Run the deep scan again."))
    let calls = 0
    let cost: number | null = 0
    const sorted = await groupTags(
      perChunk,
      async (rules, list, answer, scale) => {
        const out = await call(rules, list, answer, signal, scale)
        calls++
        cost = cost === null || out.costUsd === null ? null : cost + out.costUsd
        return out.json
      },
      summaryRoom(await contextFor(cfg)) / 2,
      { note: readingOf(cfg).note, kept: cfg.tagCount, parallel: cfg.parallel, signal, onStage: stage, onProgress: (d, t) => progress(d, Math.max(1, t)) }
    )
    const next: StoryAnalysis = { ...old, tags: sorted.tags, calls: old.calls + calls, costUsd: old.costUsd === null || cost === null ? null : old.costUsd + cost }
    delete next.tagsUnsorted
    delete next.tagsUncombined
    delete next.tagSections
    delete next.tagsUnarranged
    if (sorted.combineError) next.tagsUncombined = sorted.combineError
    if (sorted.sections) next.tagSections = sorted.sections
    if (sorted.arrangeError) next.tagsUnarranged = sorted.arrangeError
    if (sorted.unsorted.length) next.tagsUnsorted = { tags: sorted.unsorted, reason: sorted.reason ?? '' }
    const now = history()
    db.kvSet('insights.ai.history', { ...now, story: now.story.map((r) => (r.at === at ? next : r)) })
    const latest = db.kvGet<Record<string, StoryAnalysis>>('insights.ai.story') ?? {}
    if (latest[old.scope]?.at === at) db.kvSet('insights.ai.story', { ...latest, [old.scope]: next })
  })
}

// ——— Focus and Insights ———

/** The last stretch of the most recently changed documents: what's being written now. */
async function recentPassages(count: number, words: number): Promise<string[]> {
  const folder = docs.writingFolder()
  const recent = (await docs.listDocs()).slice(0, count)
  const out: string[] = []
  for (const d of recent) {
    const text = await readFile(join(folder, d.path), 'utf8').catch(() => '')
    const paras = text.split(/\n\s*\n/)
    const kept: string[] = []
    let n = 0
    for (let i = paras.length - 1; i >= 0 && n < words; i--) {
      kept.unshift(paras[i])
      n += countWords(paras[i])
    }
    if (kept.join('').trim()) out.push(`<passage from="${d.path}">\n${kept.join('\n\n')}\n</passage>`)
  }
  return out
}

function styleLines(): string {
  const s = summary()
  const st = s.style
  return [
    `Words in the folder: ${s.storyTotal}`,
    `Average sentence: ${st.avgSentence.toFixed(1)} words (longest ${st.longestSentence})`,
    `Dialogue: ${st.dialoguePercent.toFixed(1)}% of words`,
    `Adverbs (-ly): ${st.adverbsPer1k.toFixed(1)} per 1,000 words; most used: ${st.topAdverbs.slice(0, 12).map((w) => `${w.word} ${w.count}`).join(', ')}`,
    `Vocabulary: ${st.vocabulary} different words (richness ${st.richness.toFixed(2)}%)`,
    `Most used words: ${st.topWords.slice(0, 25).map((w) => `${w.word} ${w.count}`).join(', ')}`
  ].join('\n')
}

export function runFocus(): Promise<AiState> {
  return job('focus', undefined, async (signal) => {
    const passages = await recentPassages(3, 1200)
    if (!passages.length) throw new Error(t('There is no writing to look at yet.'))
    progress(0, 1)
    const r = await call(FOCUS_RULES, t('Prose statistics:\n{styleLines}\n\nRecent passages:\n{what}', { styleLines: styleLines(), what: passages.join('\n\n') }), 4000, signal)
    const j = r.json as Record<string, unknown>
    const result: FocusResult = {
      model: r.model,
      at: Date.now(),
      strength: String(j.strength ?? ''),
      areas: Array.isArray(j.areas)
        ? j.areas.filter((a) => a?.title).map((a) => ({ title: String(a.title), why: String(a.why ?? ''), evidence: asStrings(a.evidence).slice(0, 3), exercise: String(a.exercise ?? '') }))
        : []
    }
    db.kvSet('insights.ai.focus', result)
    remember('focus', result)
    progress(1, 1)
  })
}

export function runNotes(): Promise<AiState> {
  return job('notes', undefined, async (signal) => {
    const s = summary()
    const weekdays = Array(7).fill(0)
    for (const d of s.days) {
      const [y, m, day] = d.day.split('-').map(Number)
      weekdays[new Date(y, m - 1, day).getDay()] += d.words
    }
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
    const numbers = [
      t('Tracking since {trackingSince}; {written} words written on {activeDays} days; current streak {streak}, longest {longestStreak}; best day {what} words on {what2}.', { trackingSince: s.trackingSince ?? '', written: s.written, activeDays: s.activeDays, streak: s.streak, longestStreak: s.longestStreak, what: s.bestDay?.words ?? 0, what2: s.bestDay?.day ?? 'n/a' }),
      t('Today {today}, this week {week}, this month {month}, this year {year}.', { today: s.today, week: s.week, month: s.month, year: s.year }),
      t('Last 14 days: {what}', { what: s.last14.map((d) => `${d.day} ${d.words}`).join(', ') }),
      t('By weekday: {what}', { what: weekdays.map((w, i) => `${names[i]} ${w}`).join(', ') }),
      `By hour: ${s.hours.map((w, h) => `${h}:00 ${w}`).filter((x) => !x.endsWith(' 0')).join(', ') || 'no data yet'}`,
      t('Documents: {files}; largest: {what}', { files: s.files, what: [...s.perFile].sort((a, b) => b.words - a.words).slice(0, 8).map((f) => `${f.path} ${f.words}`).join(', ') }),
      styleLines(),
      `Characters by mentions: ${s.characters.map((c) => `${c.name} ${c.mentions} (${c.share.toFixed(0)}%)`).join(', ') || 'none tracked'}`,
      `Most paired: ${s.pairs.slice(0, 8).map((p) => `${p.a}+${p.b} ${p.scenes}`).join(', ') || 'none'}`
    ].join('\n')
    progress(0, 1)
    const r = await call(NOTES_RULES, numbers, 3000, signal)
    const j = r.json as Record<string, unknown>
    const result: WritingNotes = {
      model: r.model,
      at: Date.now(),
      observations: Array.isArray(j.observations) ? j.observations.filter((o) => o?.title).map((o) => ({ title: String(o.title), text: String(o.text ?? '') })) : [],
      nextStep: String(j.nextStep ?? '')
    }
    db.kvSet('insights.ai.notes', result)
    remember('notes', result)
    progress(1, 1)
  })
}
