import type { WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import {
  computeVerdict,
  MAX_PASSAGES,
  parseScores,
  passageLetter,
  roundPairs,
  tallyLeaderboard,
  type JudgeInput,
  type JudgeOrder,
  type JudgeRun,
  type Judgment,
  type JudgmentSummary,
  type Leaderboard,
  type LeaderboardMatch,
  type Rubric
} from '@shared/judge'
import type { ChatSettings, StreamEvent } from '@shared/types'
import { getDefaults, STORE_EVERY } from './chat'
import { keep, NOT_SAVED, whileWriting } from './unkept'
import { t, key } from '@shared/words'
import * as db from './db'
import { appendLog } from './logs'
import { getApiKey, getProvider, implFor, modelOptions } from './providers'
import type { GenerateResult } from './providers/types'
import { describeAnthropicError } from './providers/anthropic'

// ——— Rubrics ———

const GENERAL: Rubric = {
  id: 'general-fiction',
  name: key('General fiction'),
  description: key('Craft criteria for any fiction: prose, dialogue, character, pacing, instructions.'),
  builtIn: true,
  criteria: [
    { id: 'instructions', name: key('Following the brief'), weight: 3, guide: key('Does what the prompt and system prompt ask: every requested beat, the right point of view, tense, length and format; nothing that contradicts them; stops where asked.') },
    { id: 'character', name: key('Character and voice'), weight: 2.5, guide: key('People act from their own wants and knowledge, stay consistent with any provided canon, and sound distinct from one another.') },
    { id: 'dialogue', name: key('Dialogue'), weight: 2, guide: key('Lines only this character would say; subtext where they would use it; living exchanges rather than speeches or exposition.') },
    { id: 'prose', name: key('Prose'), weight: 2.5, guide: key('Specific, grounded, chosen language; rhythm varies; images earn their place; no padding.') },
    { id: 'cliche', name: key('Freedom from clichés and model tics'), weight: 1.5, guide: key('Free of stock phrases and patterns: "a breath she didn\'t know she was holding", "something shifted", "not X but Y" antitheses, rhetorical question-and-answer, reflexive triplets, portentous closing lines. Quote each one found.') },
    { id: 'pacing', name: key('Pacing and ending'), weight: 2, guide: key('Lives in the scene rather than summarizing it; ends at a natural, earned moment without a tacked-on wrap-up.') },
    { id: 'impact', name: key('Overall effect'), weight: 1.5, guide: key('How much the passage would hold a reader: tension, emotion, surprise, atmosphere.') }
  ]
}

// Rubrics of your own (say, one built from your writing system prompt) live only in your
// database: export one to a file to keep or move it, import it on another install.
const BUILT_IN = [GENERAL]

export function listRubrics(): Rubric[] {
  return [...BUILT_IN, ...(db.kvGet<Rubric[]>('rubrics') ?? [])]
}

export function saveRubric(rubric: Rubric): Rubric[] {
  const custom = (db.kvGet<Rubric[]>('rubrics') ?? []).filter((r) => r.id !== rubric.id)
  custom.push({ ...rubric, builtIn: false })
  db.kvSet('rubrics', custom)
  return listRubrics()
}

/** Reads a rubric file (as exported, or written by hand) and checks its shape. */
export function parseRubric(text: string): Rubric {
  let raw: Partial<Rubric>
  try {
    raw = JSON.parse(text) as Partial<Rubric>
  } catch {
    throw new Error(t("That file isn't valid JSON."))
  }
  const criteria = Array.isArray(raw.criteria) ? raw.criteria : []
  if (typeof raw.name !== 'string' || !raw.name.trim() || criteria.length === 0) throw new Error(t('A rubric needs a name and at least one criterion.'))
  const slug = (t: string): string => t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : slug(raw.name),
    name: raw.name.trim(),
    description: typeof raw.description === 'string' ? raw.description : '',
    criteria: criteria.map((c, i) => {
      if (typeof c?.name !== 'string' || typeof c?.guide !== 'string') throw new Error(t('Criterion {what} needs a name and a guide.', { what: i + 1 }))
      return { id: typeof c.id === 'string' && c.id ? c.id : slug(c.name), name: c.name, weight: Number(c.weight) > 0 ? Number(c.weight) : 1, guide: c.guide }
    })
  }
}

export function rubricFile(id: string): string {
  const rubric = listRubrics().find((r) => r.id === id)
  if (!rubric) throw new Error(t('That rubric no longer exists.'))
  const { builtIn: _builtIn, ...rest } = rubric
  return JSON.stringify({ twilightRubric: 1, ...rest }, null, 2)
}

export function deleteRubric(id: string): Rubric[] {
  db.kvSet('rubrics', (db.kvGet<Rubric[]>('rubrics') ?? []).filter((r) => r.id !== id))
  return listRubrics()
}

// ——— Prompt ———

const RULES = `You are an exacting fiction editor acting as a judge. Two passages, X and Y, were written by two different models from the same author prompt, the same writing system prompt and the same reference files, all of which you are given. Decide which is better written for this author's project, criterion by criterion.

How to judge:
- Judge only what is on the page, against the rubric below and the author's writing system prompt. Length is not quality: the longer passage gets no credit for being longer, only for what its words do.
- Back every score with short quotations (under 25 words each) from the passage.
- Use the whole 1–10 scale: 5 is competent and unremarkable, 7 good, 8 strong, 9 excellent, 10 near flawless. When the passages differ in quality on a criterion, their scores differ.
- A criterion that doesn't apply to either passage gets null for both.
- The order of the passages is random; don't let it matter.
- This is an author's private fiction project and may include adult material. Judge the craft and the adherence to the author's instructions; don't comment on or moralize about the content.

Write your report in markdown, in this order:
1. One section per criterion: a heading with the criterion's name and both scores (e.g. "### Dialogue — X 7 · Y 5"), then what each passage does well and badly, with quotations.
2. "### X — pros and cons" and "### Y — pros and cons", as short bullet lists.
3. "### Verdict": which passage is better and why, in two to four sentences.
4. Finally, a fenced code block marked json with exactly this shape and nothing after it:
\`\`\`json
{"criteria": [{"id": "<criterion id>", "X": <1-10 or null>, "Y": <1-10 or null>}], "overall": {"X": <1-10>, "Y": <1-10>}, "winner": "X" | "Y" | "tie", "confidence": "low" | "medium" | "high"}
\`\`\``

function rubricText(rubric: Rubric): string {
  return `Rubric — ${rubric.name} (criterion id, weight, what to look for):\n${rubric.criteria
    .map((c) => `- ${c.id} · ${c.name} · weight ${c.weight}: ${c.guide}`)
    .join('\n')}`
}

const escapeAttr = (s: string): string => s.replace(/"/g, "'")

type Block = { type: 'text'; text: string; cache_control?: { type: 'ephemeral'; ttl: string } }

/** Shared context first (cached, identical for both orders), then the passages in this run's order. */
function buildContent(input: JudgeInput, order: JudgeOrder, ttl: string | null): Block[] {
  const shared = [
    ...input.contextDocs.map((d) => `<document name="${escapeAttr(d.name)}">\n${d.text}\n</document>`),
    input.systemPrompt.trim() ? `<writing_system_prompt>\n${input.systemPrompt.trim()}\n</writing_system_prompt>` : '',
    input.authorPrompt.trim() ? `<author_prompt>\n${input.authorPrompt.trim()}\n</author_prompt>` : '<author_prompt>(not provided)</author_prompt>'
  ]
    .filter(Boolean)
    .join('\n\n')
  const [first, second] = order === 'AB' ? [input.passageA, input.passageB] : [input.passageB, input.passageA]
  const ask = input.extraInstructions.trim() ? `\n\nThe author also asks:\n${input.extraInstructions.trim()}\nAnswer that within the report, before the verdict.` : ''
  // A fresh battle's pass: the judge is told which, and that it stands alone. It goes with the
  // passages, after the shared context, so that context is still read from the cache.
  const pass = input.pass
    ? `These two passages are pass ${input.pass}: each writer wrote from the same prompt more than once, starting fresh every time. Judge this pass on its own, by what is on the page.\n\n`
    : ''
  return [
    { type: 'text', text: shared, ...(ttl ? { cache_control: { type: 'ephemeral' as const, ttl } } : {}) },
    { type: 'text', text: `${pass}<passage id="X">\n${first}\n</passage>\n\n<passage id="Y">\n${second}\n</passage>\n\nJudge X against Y now.${ask}` }
  ]
}

// ——— Storage ———

/** Runs that ended while the database took nothing: shown from here until they are stored. */
const late = new Map<string, Partial<JudgeRun>>()

function load(id: string): Judgment | undefined {
  const j = db.kvGet<Judgment>(`judgment:${id}`)
  if (late.size) j?.runs.forEach((r, i) => Object.assign(r, late.get(`${id}:${i}`)))
  // A run still "streaming" with nothing running it was cut short by a close; it never finishes.
  if (j && !running.has(id))
    for (const r of j.runs)
      if (r.status === 'streaming') {
        r.status = 'stopped'
        r.error ??= t('Tasogare closed before this run finished.')
      }
  return j
}

function store(j: Judgment): void {
  db.kvSet(`judgment:${j.id}`, j)
  const index = (db.kvGet<string[]>('judgments') ?? []).filter((x) => x !== j.id)
  index.unshift(j.id)
  db.kvSet('judgments', index)
}

export function getJudgment(id: string): Judgment {
  const j = load(id)
  if (!j) throw new Error(t('That judgment no longer exists.'))
  return j
}

function allJudgments(): Judgment[] {
  return (db.kvGet<string[]>('judgments') ?? []).map(load).filter((j): j is Judgment => !!j)
}

function summarize(j: Judgment): JudgmentSummary {
  const v = computeVerdict(j.rubric, j.runs)
  const running = j.runs.some((r) => r.status === 'streaming')
  return {
    id: j.id,
    title: j.input.title || 'Untitled comparison',
    createdAt: j.createdAt,
    status: running ? 'running' : j.runs.every((r) => r.status === 'error') ? 'error' : 'done',
    winner: v.winner,
    ...(j.roundId ? { roundId: j.roundId } : {})
  }
}

export function listJudgments(): JudgmentSummary[] {
  return allJudgments().map(summarize)
}

/**
 * The running tally by passage label, across every judgment or one round. Only finished
 * judgments with both passages labelled (differently) count; the rest are left out.
 */
export function getLeaderboard(roundId?: string | null): Leaderboard {
  const scope = allJudgments().filter((j) => !roundId || j.roundId === roundId)
  const matches: LeaderboardMatch[] = []
  let running = 0
  for (const j of scope) {
    const labelA = j.input.labelA.trim()
    const labelB = j.input.labelB.trim()
    if (!labelA || !labelB || labelA === labelB) continue
    const summary = summarize(j)
    if (summary.status === 'running') running++
    if (summary.status !== 'done' || !summary.winner) continue
    const v = computeVerdict(j.rubric, j.runs)
    matches.push({ labelA, labelB, winner: summary.winner, overallA: v.overallA, overallB: v.overallB, createdAt: j.createdAt })
  }
  return {
    roundId: roundId || null,
    roundTitle: roundId ? (scope[0]?.roundTitle ?? null) : null,
    entries: tallyLeaderboard(matches),
    counted: matches.length,
    running,
    judgments: roundId
      ? scope.sort((a, b) => a.createdAt - b.createdAt).map((j) => ({ ...summarize(j), labelA: j.input.labelA, labelB: j.input.labelB }))
      : []
  }
}

export function deleteJudgment(id: string): void {
  stopJudge(id)
  db.kvDelete(`judgment:${id}`)
  db.kvSet('judgments', (db.kvGet<string[]>('judgments') ?? []).filter((x) => x !== id))
}

// ——— Running ———

const running = new Map<string, AbortController[]>()

export function stopJudge(id: string): void {
  running.get(id)?.forEach((c) => c.abort())
}

export function runJudge(contents: WebContents, input: JudgeInput): Judgment {
  return startJudgment(contents, input).judgment
}

/**
 * Judges three or more passages as a round: every pair is its own ordinary judgment (blind,
 * both orders), tagged with one round id so the leaderboard can show the round on its own.
 */
export function runRound(contents: WebContents, input: JudgeInput): { roundId: string; judgments: Judgment[] } {
  const passages = [{ passage: input.passageA, label: input.labelA }, { passage: input.passageB, label: input.labelB }, ...(input.morePassages ?? [])]
  if (passages.length < 3) throw new Error(t('A round needs at least three passages.'))
  if (passages.length > MAX_PASSAGES) throw new Error(t('A round takes up to {MAX_PASSAGES} passages.', { MAX_PASSAGES }))
  if (passages.some((p) => !p.passage.trim())) throw new Error(t('Every passage needs text.'))
  const labels = passages.map((p) => p.label.trim())
  const repeated = labels.find((l, i) => l && labels.indexOf(l) !== i)
  if (repeated) throw new Error(t('Two passages are both labelled {repeated}.', { repeated }))
  const name = (i: number): string => labels[i] || passageLetter(i)
  const roundId = randomUUID()
  const roundTitle = input.title.trim()
  // Every pair shares the same context, so all of them wait for the first pair's first token
  // and read its cache rather than each writing its own. At most PAIRS_AT_ONCE pairs run
  // together (six passages make fifteen pairs), so a round stays inside ordinary rate limits.
  let first: Promise<void> | undefined
  const finished: Promise<void>[] = []
  const judgments = roundPairs(passages.length).map(([i, j], k) => {
    const pair: JudgeInput = {
      ...input,
      title: `${roundTitle ? `${roundTitle} · ` : ''}${name(i)} vs ${name(j)}`,
      passageA: passages[i].passage,
      passageB: passages[j].passage,
      labelA: labels[i],
      labelB: labels[j]
    }
    const waits = [first, finished[k - PAIRS_AT_ONCE]].filter((p): p is Promise<void> => !!p)
    const started = startJudgment(contents, pair, { roundId, roundTitle, after: waits.length ? Promise.all(waits).then(() => undefined) : undefined })
    first ??= started.started
    finished.push(started.done)
    return started.judgment
  })
  return { roundId, judgments }
}

/**
 * Judges the passes of a fresh battle, each as its own ordinary judgment. They share one context,
 * so like a round's pairs they wait for the first one's first token and read its cache.
 */
export function runPasses(contents: WebContents, inputs: JudgeInput[], battleId: string): Judgment[] {
  let first: Promise<void> | undefined
  const finished: Promise<void>[] = []
  return inputs.map((input, k) => {
    const waits = [first, finished[k - PAIRS_AT_ONCE]].filter((p): p is Promise<void> => !!p)
    const started = startJudgment(contents, input, { battleId, after: waits.length ? Promise.all(waits).then(() => undefined) : undefined })
    first ??= started.started
    finished.push(started.done)
    return started.judgment
  })
}

const PAIRS_AT_ONCE = 3

/** A run's output limit: a report is a few thousand tokens, and a model's thinking counts against the same limit. */
const JUDGE_MAX_TOKENS = 32000
/** How often a report cut off at that limit is asked to go on. */
const MAX_CONTINUES = 2
const CONTINUE_REPORT = 'Continue from exactly where you stopped, and finish the report.'

/**
 * The rubric an earlier comparison used, when a new one made from it still has that rubric
 * chosen: it is judged with the rubric as it was then, whatever has happened to the saved one.
 */
function keptRubric(kept: unknown, id: string): Rubric | null {
  if (!kept || typeof kept !== 'object' || (kept as Rubric).id !== id) return null
  try {
    const checked = parseRubric(JSON.stringify(kept))
    return (kept as Rubric).builtIn ? { ...checked, builtIn: true } : checked
  } catch {
    return null
  }
}

// Strictly increasing, so the pairs of a round (started in the same millisecond) keep their
// order wherever judgments are sorted by age, the leaderboard's replay included.
let lastCreated = 0

function startJudgment(
  contents: WebContents,
  input: JudgeInput,
  round: { roundId?: string; roundTitle?: string; battleId?: string; after?: Promise<void> } = {}
): { judgment: Judgment; started: Promise<void>; done: Promise<void> } {
  if (!input.passageA.trim() || !input.passageB.trim()) throw new Error(t('Both passages need text.'))
  // Extra passages and a kept rubric belong to the draft; each stored judgment holds only its own pair.
  const { morePassages: _more, rubricAsJudged, ...pairInput } = input
  const rubric = keptRubric(rubricAsJudged, pairInput.rubricId) ?? listRubrics().find((r) => r.id === pairInput.rubricId) ?? GENERAL
  const orders: JudgeOrder[] = pairInput.bothOrders ? ['AB', 'BA'] : ['AB']
  lastCreated = Math.max(Date.now(), lastCreated + 1)
  const judgment: Judgment = {
    id: randomUUID(),
    createdAt: lastCreated,
    input: pairInput,
    rubric,
    runs: orders.map((order) => ({ order, status: 'streaming', text: '' })),
    ...(round.roundId ? { roundId: round.roundId, roundTitle: round.roundTitle ?? '' } : {}),
    ...(round.battleId ? { battleId: round.battleId } : {})
  }
  store(judgment)
  const controllers = orders.map(() => new AbortController())
  running.set(judgment.id, controllers)

  // The second run waits for the first one's first token so it reads the cached shared context.
  let first: Promise<void> | undefined
  const done: Promise<void>[] = []
  orders.forEach((order, i) => {
    const run = startRun(contents, judgment.id, i, order, pairInput, rubric, controllers[i], i === 0 ? round.after : first)
    if (i === 0) first = run.started
    done.push(run.done)
  })
  return { judgment, started: first!, done: Promise.all(done).then(() => undefined) }
}

function startRun(
  contents: WebContents,
  id: string,
  index: number,
  order: JudgeOrder,
  input: JudgeInput,
  rubric: Rubric,
  controller: AbortController,
  after?: Promise<void>
): { started: Promise<void>; done: Promise<void> } {
  let markStarted!: () => void
  const started = new Promise<void>((r) => (markStarted = r))
  let markDone!: () => void
  const done = new Promise<void>((r) => (markDone = r))
  const nodeId = `${id}:${index}`
  const emit = (event: StreamEvent): void => {
    if (!contents.isDestroyed()) contents.send('twilight:stream', event)
  }
  // Read-modify-write is synchronous here, so the two runs can't overwrite each other.
  const put = (patch: Partial<JudgeRun>): void => {
    const j = load(id)
    if (j) {
      j.runs[index] = { ...j.runs[index], ...patch }
      store(j)
    }
    late.delete(nodeId)
  }
  let text = ''
  let storedAt = Date.now()
  /** What has come so far, so closing Tasogare (or a crash) keeps it. */
  const storeNow = (): void => {
    storedAt = Date.now()
    keep(nodeId, () => put({ text }))
  }
  const written = whileWriting(storeNow)
  const finish = (patch: Partial<JudgeRun>): void => {
    written()
    if (!keep(nodeId, () => put(patch))) late.set(nodeId, { ...patch, status: 'error', error: t(NOT_SAVED) })
    const j = load(id)
    if (!j) return void running.delete(id)
    if (j.runs.every((r) => r.status !== 'streaming')) running.delete(id)
    emit({
      kind: 'done',
      conversationId: 'judge',
      nodeId,
      node: { id: nodeId, parentId: id, role: 'assistant', text: j.runs[index].text, status: j.runs[index].status, createdAt: Date.now(), siblingIndex: index, siblingCount: j.runs.length }
    })
  }

  void (async () => {
    try {
      if (after) await after
      const defaults = getDefaults()
      const config = getProvider(input.judgeProviderId)
      const options = modelOptions(input.judgeProviderId, input.judgeModelId)
      const settings: ChatSettings = {
        ...defaults,
        providerId: input.judgeProviderId,
        modelId: input.judgeModelId,
        systemPrompt: '',
        effort: input.effort,
        maxTokens: JUDGE_MAX_TOKENS,
        messageLimit: null,
        temperature: null,
        extraParams: '',
        // The Judge reads only the passages.
        webSearch: false,
        webFetch: false
      }
      const content = buildContent(input, order, settings.caching ? settings.cacheTtl : null)
      const row = (rowId: string, role: 'user' | 'assistant', blocks: { type: 'text'; text: string }[]): db.NodeRow => ({
        id: rowId, conversation_id: 'judge', parent_id: null, role, text: blocks.map((b) => b.text).join('\n\n'),
        content: JSON.stringify(blocks), thinking: null, model: null, provider_id: null, usage: null, status: 'done',
        error: null, active_child_id: null, created_at: Date.now()
      })
      const asked = row(nodeId, 'user', content)
      const ask = (history: db.NodeRow[]): Promise<GenerateResult> =>
        implFor(config).generate({
          config,
          apiKey: getApiKey(config.id),
          system: `${RULES}\n\n${rubricText(rubric)}`,
          history,
          settings,
          options,
          signal: controller.signal,
          onText: (delta) => {
            markStarted()
            text += delta
            emit({ kind: 'text', conversationId: 'judge', nodeId, delta })
            if (Date.now() - storedAt >= STORE_EVERY) storeNow()
          },
          onThinking: () => markStarted()
        })
      let result = await ask([asked])
      let report = result.text
      let usage = result.usage
      // The scores are the last thing in a report, so one that stops at the output limit has none.
      // It is asked to go on from where it stopped, a few times at most, rather than being lost.
      for (let more = 0; more < MAX_CONTINUES && result.usage.cutOff && !result.error && !controller.signal.aborted && !parseScores(report); more++) {
        result = await ask([asked, row(`${nodeId}:a${more}`, 'assistant', [{ type: 'text', text: report }]), row(`${nodeId}:u${more}`, 'user', [{ type: 'text', text: CONTINUE_REPORT }])])
        report += result.text
        usage = {
          ...result.usage,
          input: usage.input + result.usage.input,
          output: usage.output + result.usage.output,
          cacheRead: usage.cacheRead + result.usage.cacheRead,
          cacheWrite: usage.cacheWrite + result.usage.cacheWrite,
          ms: usage.ms + result.usage.ms
        }
      }
      const scores = parseScores(report) ?? undefined
      const unread = usage.cutOff
        ? t("The judge's report was cut off at the output limit before its scores, so this run isn't counted. Lower the judge's effort and judge it again.")
        : t("The judge's report has no readable score block, so this run isn't counted.")
      finish({
        text: report,
        status: controller.signal.aborted ? 'stopped' : result.error ? 'error' : 'done',
        error: result.error ?? (scores ? undefined : unread),
        scores,
        modelId: result.modelId,
        usage
      })
      appendLog({ kind: 'judge', judgment: id, order, rubric: rubric.id, model: result.modelId, title: input.title, response: report })
    } catch (err) {
      finish({ text, status: controller.signal.aborted ? 'stopped' : 'error', error: describeAnthropicError(err) ?? (err instanceof Error ? err.message : String(err)) })
    } finally {
      markStarted()
      markDone()
    }
  })()
  return { started, done }
}
