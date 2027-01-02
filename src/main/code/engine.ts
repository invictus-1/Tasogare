import { addCounts, outside, type Counts } from './turnUse'
import { randomUUID } from 'node:crypto'
import { THIS_PC } from '@shared/localModels'
import type { CodeEntry, CodeEvent, CodeFile, CodePending, CodeResponse } from '@shared/code'
import { claudeModelOf, needsPlan, NO_PLANS, SIGN_IN, signInAdvice, usesPlan, withNewer, type EngineView, type OpenChoice, type StoryBilling, type StoryEngineStatus, type StoryRunner } from '@shared/story'
import { kvGet, kvSet } from '../db'
import { plansAllowed } from '../edition'
import { because, note, NotSent, Problem } from '../problems'
import { getApiKey, getProvider, lastListed, modelInfo } from '../providers'
import { isLocal } from '../providers/openai'
import { contextOf } from '../localModels'
import type { Stored } from './agent'
import { fileMedia, fileNote, fileText } from './attached'
import { without } from './between'
import { accountFolder, listAccounts, MAIN } from './claudeAccounts'
import { KEEPS_FREE, engineStatus, limitOf, LostConversation, noteLimit, planNow, runTurn, type StoryTurn } from './claudeCode'
import { CLAUDE_AGENT, roomOf, forgetConversations, runOpenCode, SignedOut, type OpenSource } from './openCode'
import { openCodeProgram } from './openCodeSetup'
import { noteSignedOut, signInOf } from './openCodeSignIns'
import { engineWords } from '@shared/codeWords'
import { t } from '@shared/words'

// A session that another program runs: Claude Code, or OpenCode. Story mode (story.ts) and the
// Code tab (coder.ts) both have them, and what they share is here: which engine, who pays, which
// account and model, and keeping the conversation going in the engine's own copy of it.
//
// What goes wrong in here is said in English: a question beside the conversation (askAside) can have
// its error passed on to the model. It is put into your language where you are shown it (codeWords.ts).

export interface EngineState {
  /** What runs it; none means Claude Code, as in sessions from before there was a choice. */
  runner?: StoryRunner
  open?: OpenChoice | null
  billing: StoryBilling
  /** Which Claude account it runs with (claudeAccounts.ts); none means the main one. */
  account?: string
  paidBy: StoryBilling | null
  plan: string | null
  model: string
  effort: string
  /** Where the engine's copy of the conversation stands, and the account that has it; null before the first message. */
  engine: { session: string; at: string; account?: string; runner?: StoryRunner } | null
  /** The next message goes on from an earlier point, in a copy of its own. */
  fork?: boolean
  /** OpenCode's copies of this conversation, to be deleted with it. */
  copies?: string[]
  /**
   * What Claude Code said its conversation had cost so far, by the message it ended on, as it gives a
   * running total. A conversation that goes on from an earlier message, after going back, begins from that one's.
   */
  billed?: Record<string, number>
  billedTokens?: Record<string, Counts>
  context: number
  lastRequest?: { input: number; cacheRead: number; cacheWrite: number }
  compactedAt?: number
  cached: number | null
  cost: number
  unsent?: string | null
  unsentFiles?: CodeFile[]
}

/** What the Code tab lends a session while it works. */
export interface SessionHost {
  push(): void
  /** The model thinks or writes now, so the step can be cut off without leaving anything half done; or no longer does. */
  thinks(on: boolean): void
  /** The reply was cut off for a message that can't wait, and you didn't press Stop. */
  cut(): boolean
  emit(event: CodeEvent): void
  ask(request: Omit<CodePending, 'id'>, withdraw?: AbortSignal): Promise<CodeResponse>
}

const CLAUDE = 'anthropic'

const hasKey = (): boolean => !!getApiKey(CLAUDE)
export async function storyStatus(refresh: boolean, account = MAIN): Promise<StoryEngineStatus> {
  const status = await engineStatus(hasKey() ? getApiKey(CLAUDE) : undefined, refresh, account, accountFolder(account))
  return status.problem ? { ...status, problem: engineWords(status.problem) } : status
}
const hasAccount = (id: string): boolean => listAccounts().some((a) => a.id === id)

export interface EngineChoices {
  runner?: StoryRunner
  open?: Partial<OpenChoice> | null
  billing?: StoryBilling
  account?: string
  model?: string
  effort?: string
}

/** A session's engine as it begins, from what you chose last. */
export function beginEngine(last: EngineChoices): EngineState {
  const open = openChoice(last.open)
  return {
    runner: last.runner === 'opencode' && openCodeProgram() ? 'opencode' : 'claude',
    open: open && !plansAllowed() && byPlan(open.provider) ? null : open,
    billing: plansAllowed() ? (last.billing ?? 'plan') : 'api',
    account: last.account && hasAccount(last.account) ? last.account : MAIN,
    paidBy: null,
    plan: null,
    model: last.model ?? 'opus',
    effort: last.effort ?? '',
    engine: null,
    context: 0,
    cached: null,
    cost: 0
  }
}

/** Whether OpenCode would use a plan of yours for this, rather than a provider in Settings. */
const byPlan = (provider: string): boolean => provider === CLAUDE_AGENT || provider.startsWith(SIGN_IN)

/**
 * The choices as they stand, for the next session to begin with. The version without plans leaves
 * out who pays, so your own copy, which shares them, doesn't start billing your key by itself.
 * It also keeps a model the public version hid when saving another setting: that one stays out of
 * the running session, and choosing a model here still replaces the shared default.
 */
export function choicesOf({ runner, open, billing, account, model, effort }: EngineState, previous?: EngineChoices['open']): EngineChoices {
  const plans = plansAllowed()
  if (!plans && !open && typeof previous?.provider === 'string' && byPlan(previous.provider)) open = openChoice(previous)
  return { runner, open, ...(plans ? { billing } : {}), account, model, effort }
}

export function engineView(st: EngineState): EngineView {
  const { billing, paidBy, plan, model, effort, context, cached, cost } = st
  const account = st.account ?? MAIN
  return { runner: st.runner ?? 'claude', open: st.open ?? null, billing, account, paidBy, plan, model, effort, context, cached, cost, limit: limitOf(account), unsent: st.unsent ?? null, unsentFiles: st.unsentFiles ?? [] }
}

/** Per Code session. The provider still controls its true limit and may compact sooner. */
export function codeContext(st: EngineState & { summarizeAt?: number }): NonNullable<EngineView['codeContext']> {
  const open = st.runner === 'opencode'
  const choice = open ? st.open : null
  const supported = !open || !!choice && !byPlan(choice.provider)
  const info = !supported ? undefined : choice ? modelInfo(choice.provider, choice.model) : modelInfo(CLAUDE, st.model)
  const capacity = info?.contextWindow && Number.isSafeInteger(info.contextWindow) && info.contextWindow > 0 ? info.contextWindow : undefined
  const reserve = open ? roomOf(info)?.output ?? 0 : KEEPS_FREE
  const minimum = open ? 1_000 : 100_000 - KEEPS_FREE
  const maximum = capacity ? Math.min(2_000_000, capacity - reserve) : 2_000_000
  const adjustable = supported && maximum >= minimum
  const n = st.summarizeAt
  const target = adjustable && typeof n === 'number' && Number.isSafeInteger(n) && n >= minimum ? Math.min(n, maximum) : 0
  const u = st.lastRequest
  const usage = u && [u.input, u.cacheRead, u.cacheWrite].every((x) => Number.isSafeInteger(x) && x >= 0) && u.input + u.cacheRead + u.cacheWrite === st.context ? u : undefined
  return { target, minimum, maximum, adjustable, capacity, usage, compactedAt: st.compactedAt }
}

/** What OpenCode is to write with, if it is something it still can. */
function openChoice(choice: Partial<OpenChoice> | null | undefined): OpenChoice | null {
  const { provider, model, effort } = choice ?? {}
  if (typeof provider !== 'string' || typeof model !== 'string' || !/^[^#\p{Cc}]{1,200}$/u.test(model)) return null
  // One you are signed out of stays chosen, for when you are back.
  if (provider !== CLAUDE_AGENT && !signInOf(provider))
    try {
      if (!getProvider(provider).enabled) return null
    } catch {
      return null
    }
  return { provider, model, effort: typeof effort === 'string' && /^[\w-]{0,20}$/.test(effort) ? effort : '' }
}

export function setEngine(st: EngineState, patch: EngineChoices): void {
  if (patch.runner === 'claude' || patch.runner === 'opencode') {
    if (patch.runner === 'opencode' && !openCodeProgram()) throw new Error(t('Get OpenCode first.'))
    if (patch.runner !== (st.runner ?? 'claude')) Object.assign(st, { runner: patch.runner, paidBy: null, plan: null, cached: null })
  }
  if (patch.open) {
    const open = openChoice({ ...st.open, ...patch.open })
    if (!open) throw new Error(t("That model isn't set up in Settings → Model providers."))
    if (byPlan(open.provider) && !plansAllowed()) throw new Error(NO_PLANS)
    if (open.provider !== st.open?.provider || open.model !== st.open?.model) Object.assign(st, { paidBy: null, plan: null, cached: null })
    st.open = open
  }
  if (patch.billing === 'plan' && !plansAllowed()) throw new Error(NO_PLANS)
  if (patch.billing === 'plan' || patch.billing === 'api') {
    if (patch.billing === 'api' && !hasKey()) throw new Error(t('Add an Anthropic API key in Settings → Model providers first.'))
    st.billing = patch.billing
  }
  if (typeof patch.account === 'string' && hasAccount(patch.account) && patch.account !== (st.account ?? MAIN)) {
    // Its plan and cache are its own, so what the page said of the other one no longer holds.
    Object.assign(st, { account: patch.account, paidBy: null, plan: null, cached: null })
  }
  if (typeof patch.model === 'string' && /^[\w.[\]-]{1,80}$/.test(patch.model)) st.model = patch.model
  if (typeof patch.effort === 'string' && /^(low|medium|high|xhigh|max)?$/.test(patch.effort)) st.effort = patch.effort
}

/** Deletes OpenCode's copies of a deleted session (Claude Code clears its own after a while). */
export function forgetEngine(st: EngineState | undefined): void {
  const left = [...(kvGet<string[]>('story.opencode.forget') ?? []), ...(st?.copies ?? [])]
  if (!left.length) return
  // Kept until it is done, so one that fails is tried again with the next.
  kvSet('story.opencode.forget', left)
  const program = openCodeProgram()
  if (program)
    void forgetConversations(program.exe, left)
      .then(() => kvSet('story.opencode.forget', (kvGet<string[]>('story.opencode.forget') ?? []).filter((id) => !left.includes(id))))
      .catch(() => {})
}

/** What was said lately, for an engine that has no copy of the conversation. */
export function recap(entries: CodeEntry[], who: 'author' | 'user' = 'author', lost = true): string {
  const lines: string[] = []
  let room = 24_000
  for (const e of [...entries].reverse()) {
    const line = e.kind === 'said' ? `The ${who}, while you worked: ${e.text}` : e.kind === 'user' ? `The ${who}: ${e.text}${e.files?.length ? ` (with files attached that you can't see here: ${e.files.map((f) => f.name).join(', ')})` : ''}` : e.kind === 'assistant' && e.text ? `You: ${e.text}` : e.kind === 'scene' && e.text ? `You wrote this section${e.chapter ? `, now at the end of ${e.chapter}` : ''}:\n${e.text}` : who === 'user' && e.kind === 'tool' && e.status === 'done' && /^(Helper · )?(Created|Edited|Moved|Ran) /.test(e.title) ? `You: [${e.title.slice(0, 300)}]` : ''
    if (!line) continue
    if (line.length > room) break
    room -= line.length
    lines.unshift(without(line))
  }
  if (!lost) return lines.join('\n\n')
  return lines.length ? `This conversation goes on from an earlier one, which you no longer have. The end of it:\n\n${lines.join('\n\n')}` : ''
}

const noted = (notes: string[], text: string): string => (notes.some(Boolean) ? `<note>\n${notes.filter(Boolean).join('\n\n').replace(/<\/note>/gi, '&lt;/note>')}\n</note>\n\n${text}` : text)

const NAMES: Record<StoryRunner, string> = { claude: 'Claude Code', opencode: 'OpenCode' }

/** What OpenCode is run with. For a Claude plan, how Claude Code is signed in is settled first, as OpenCode doesn't say. */
async function openSource(st: EngineState, account: string, folder: string | null): Promise<{ source: OpenSource; effort: string }> {
  const choice = openChoice(st.open)
  if (!choice) throw new NotSent('Choose a model for OpenCode first.')
  const { provider, model, effort } = choice
  if (provider === CLAUDE_AGENT) {
    const { plan, problem } = await planNow(account, folder)
    if (problem) throw new NotSent(signInAdvice(problem, account))
    const models = withNewer((await storyStatus(false, account)).models, lastListed(CLAUDE))
    return { source: { kind: 'claude', model, models, accountFolder: folder, plan }, effort: claudeModelOf(models, model)?.efforts.includes(effort) ? effort : '' }
  }
  const signedIn = signInOf(provider)
  if (signedIn) {
    const { service, name, models } = signedIn
    if (!models) throw new NotSent(`You're signed out of ${name}, so nothing was sent. Sign in again from the OpenCode button.`)
    const known = models.find((m) => m.value === model)
    if (!known) throw new NotSent(`${name} no longer lists ${model}, so nothing was sent. Choose another model at the top.`)
    return { source: { kind: 'signin', service, name, model }, effort: known.efforts.includes(effort) ? effort : '' }
  }
  const config = getProvider(provider)
  const info = { ...(modelInfo(provider, model) ?? { id: model, providerId: provider, name: model, local: false }) }
  // Room for the story is set per model on this PC, and OpenCode has to know it to sum up in time.
  const room = provider === THIS_PC ? await contextOf(model).catch(() => null) : null
  if (room) info.contextWindow = room
  return { source: { kind: 'provider', config, apiKey: getApiKey(provider), model, info }, effort: info.options?.efforts.includes(effort) ? effort : '' }
}

/** What a session asks of its engine for one message. */
export interface EngineJob {
  text: string
  files: CodeFile[]
  notes: string[]
  signal: AbortSignal
  host: SessionHost
  /** The rules a conversation begins with; it keeps the ones it began with. */
  system(): string
  /** What a conversation is told when it begins: where things stand, and what was said before. */
  opening(): Promise<string[]>
  /** What one that goes on is told again, when it has lost it. */
  again?(): string
  tools: StoryTurn['tools']
  call: StoryTurn['call']
  /** For a session that codes: where, with which of the engine's own tools, and what may run. */
  coding?: StoryTurn['coding']
  /** The size, in tokens, at which a long conversation is summarized. */
  summarizeAt?: number
  /** The model is asked again, with all that the steps before gave. */
  step?(): void
  /** A tool call being written, then its arguments in pieces. */
  tool?(id: string, name: string): void
  input?(id: string, piece: string): void
  /** The conversation was summed up, so what it was told in notes may be gone. */
  summed?(): void
  words: { moved(where: string): string; summed: string }
}

/** Whether the model runs on this PC, where nothing is paid for. */
export function onThisPc(st: EngineState): boolean {
  if (st.runner !== 'opencode' || !st.open) return false
  try {
    return isLocal(getProvider(st.open.provider).baseUrl ?? '')
  } catch {
    // A sign-in, or a provider since removed.
    return false
  }
}

/** How many questions beside the conversation an engine answers at once. A model on this PC has one memory to share. */
export const atOnce = (st: EngineState): number => (st.runner === 'opencode' && st.open?.provider === THIS_PC ? 1 : 4)

/**
 * One question to the engine a session runs on, outside its conversation, with rules of its own and
 * no tools. It is paid for as the session is, and that is checked the same way.
 */
export async function askAside(s: Stored, st: EngineState, job: { system: string; text: string; signal: AbortSignal; model: string }, separate = false): Promise<string> {
  if (!plansAllowed() && needsPlan({ runner: st.runner ?? 'claude', billing: st.billing, open: st.open ?? null })) throw new Error(NO_PLANS)
  const account = st.account ?? MAIN
  const opencode = st.runner === 'opencode'
  const folder = opencode && st.open?.provider !== CLAUDE_AGENT ? null : accountFolder(account)
  const program = openCodeProgram()
  if (opencode && !program) throw new Error("OpenCode isn't on this PC.")
  const record = (n: Counts): void => {
    addCounts(s.tokens, n)
    if (separate) addCounts(outside(s), n)
  }
  let answer = ''
  const turn: Omit<StoryTurn, 'model' | 'effort' | 'billing' | 'account' | 'accountFolder'> = {
    system: job.system,
    text: job.text,
    resume: null,
    tools: [],
    call: async () => ({ content: 'There are no tools here.', error: true }),
    signal: job.signal,
    passing: true,
    on: {
      started: () => {},
      text: () => void (answer = answer && `${answer.trimEnd()}\n\n`),
      delta: (words) => void (answer += words),
      tool: () => {},
      input: () => {},
      at: (session) => {
        // OpenCode keeps a copy, which is deleted with the story's own.
        if (opencode && !st.copies?.includes(session)) st.copies = [...(st.copies ?? []), session]
      },
      request: u => record({ input: u.input + u.cacheWrite, cacheRead: u.cacheRead, output: 0 }),
      output: output => record({ input: 0, cacheRead: 0, output }),
      additional: record,
      limit: (limit) => noteLimit(account, limit),
      compacted: () => {}
    }
  }
  const { cost, error } = opencode
    ? await runOpenCode(program!.exe, { ...turn, ...(await openSource(st, account, folder)) })
    : await runTurn({ ...turn, model: job.model || st.model, effort: job.model && job.model !== st.model ? '' : st.effort, billing: st.billing, apiKey: st.billing === 'api' ? getApiKey(CLAUDE) : undefined, account, accountFolder: folder })
  st.cost += cost
  if (separate) outside(s).cost += cost
  if (error) throw new Error(signInAdvice(error, account))
  return answer
}

/**
 * Runs the engine on your message. Says whether the message was sent: one stopped before that (the
 * payment check, say) is yours to send again.
 */
export async function runEngine(s: Stored, st: EngineState, job: EngineJob): Promise<boolean> {
  const { host, signal } = job
  if (!plansAllowed() && needsPlan({ runner: st.runner ?? 'claude', billing: st.billing, open: st.open ?? null })) throw new Error(NO_PLANS)
  let reply: Extract<CodeEntry, { kind: 'assistant' }> | null = null
  let sent = 0
  let gone = false
  // Said in the conversation once the message has really gone.
  let aside = ''
  const account = st.account ?? MAIN
  const runner = st.runner ?? 'claude'
  // Without Claude there is no account to find, so one taken off the list is in nobody's way.
  const folder = runner === 'opencode' && st.open?.provider !== CLAUDE_AGENT ? null : accountFolder(account)
  const program = openCodeProgram()
  if (runner === 'opencode' && !program) throw new Error("OpenCode isn't on this PC. Get it again, or switch this session to Claude Code.")

  const attempt = async (): Promise<void> => {
    // An engine only has the conversations held with it, and with Claude Code so does an account.
    // After a switch (or a rewind to before one) the story goes on in a new conversation there,
    // which is told the recent part. OpenCode carries one from model to model by itself.
    const stays = (st.engine?.runner ?? 'claude') === runner
    const here = st.engine && stays && (runner === 'opencode' || (st.engine.account ?? MAIN) === account)
    if (st.engine && !here) aside = job.words.moved(stays ? 'another Claude account' : NAMES[runner])
    const resume = st.engine && here ? { session: st.engine.session, ...(st.fork ? { at: st.engine.at, fork: true } : {}) } : null
    // The message the conversation goes on from, whose running total it begins with.
    const from = resume ? st.engine!.at : null
    let reported: Counts | undefined
    const said = [fileText(s.id, job.files), noted([...(resume ? [job.again?.() ?? ''] : await job.opening()), ...job.notes, fileNote(job.files)], job.text).trim()].filter(Boolean).join('\n\n')
    const turn: Omit<StoryTurn, 'model' | 'effort' | 'billing' | 'account' | 'accountFolder'> = {
      system: job.system(),
      text: said,
      media: fileMedia(s.id, job.files),
      resume,
      tools: job.tools,
      call: (name, input, id) => {
        host.thinks(false)
        return job.call(name, input, id)
      },
      coding: job.coding && {
        ...job.coding,
        gate: (call) => {
          host.thinks(false)
          return job.coding!.gate(call)
        }
      },
      priorUsage: from ? st.billedTokens?.[from] : undefined,
      ...(job.summarizeAt ? { summarizeAt: job.summarizeAt } : {}),
      signal,
      on: {
        started: (account) => {
          gone = true
          if (aside) s.entries.push({ kind: 'note', text: aside })
          aside = ''
          st.paidBy = runner === 'claude' ? st.billing : usesPlan({ runner, billing: st.billing, open: st.open ?? null }) || signInOf(st.open?.provider ?? '') ? 'plan' : 'api'
          st.plan = account.subscriptionType ?? null
          host.push()
        },
        text: () => {
          reply = { kind: 'assistant', text: '', id: randomUUID() }
          s.entries.push(reply)
          host.push()
        },
        delta: (words) => {
          if (!reply) return
          reply.text += words
          host.emit({ kind: 'text', sessionId: s.id, delta: words })
        },
        tool: (id, name) => {
          reply = null
          job.tool?.(id, name)
        },
        input: (id, piece) => job.input?.(id, piece),
        at: (session, message) => {
          st.engine = { session, at: message, account, runner }
          if (runner === 'opencode' && !st.copies?.includes(session)) st.copies = [...(st.copies ?? []), session]
          st.fork = false
        },
        step: () => {
          job.step?.()
          host.thinks(true)
        },
        request: (u) => {
          const total = u.input + u.cacheRead + u.cacheWrite
          // The first request of a message says whether what came before was still in the cache.
          if (sent++ === 0) st.cached = resume && total ? u.cacheRead / total : null
          st.context = total
          if (job.coding) st.lastRequest = { input: u.input, cacheRead: u.cacheRead, cacheWrite: u.cacheWrite }
          s.tokens.input += u.input + u.cacheWrite
          s.tokens.cacheRead += u.cacheRead
        },
        output: (n) => void (s.tokens.output += n),
        additional: (extra, total) => {
          addCounts(s.tokens, extra)
          reported = total
        },
        limit: (limit) => {
          noteLimit(account, limit)
          host.push()
        },
        compacted: () => {
          if (job.coding) st.compactedAt = Date.now()
          job.summed?.()
          s.entries.push({ kind: 'note', text: job.words.summed })
          host.push()
        }
      }
    }
    const { cost, total, error }: { cost: number; total?: number; error: string | null } =
      runner === 'opencode'
        ? await runOpenCode(program!.exe, { ...turn, ...(await openSource(st, account, folder)) }).catch((err) => {
            if (err instanceof SignedOut) noteSignedOut(signInOf(st.open!.provider)!.service)
            throw err
          })
        : await runTurn({ ...turn, model: st.model, effort: st.effort, billing: st.billing, apiKey: st.billing === 'api' ? getApiKey(CLAUDE) : undefined, account, accountFolder: folder })
    host.thinks(false)
    if (runner === 'opencode') st.cost += cost
    else {
      // Claude Code gives what its conversation has cost so far, a resumed one included, so only what is new is added.
      // A total below the last one is a conversation that began again, and is new as a whole.
      const before = (from && st.billed?.[from]) || 0
      const now = total ?? 0
      if (cost) st.cost += now >= before ? now - before : now
      // The last few hundred are plenty to go back to.
      if (st.engine && reported) st.billedTokens = Object.fromEntries([...Object.entries(st.billedTokens ?? {}), [st.engine.at, reported] as const].slice(-300))
      if (st.engine && now) st.billed = Object.fromEntries([...Object.entries(st.billed ?? {}), [st.engine.at, now] as const].slice(-300))
    }
    if (error) s.error = engineWords(signInAdvice(error, account))
  }

  // Being signed out, having no model chosen, or stopped, isn't something that went wrong.
  const failed = (err: unknown): never => {
    if (!signal.aborted && !(err instanceof NotSent)) note(__HERE__, runner === 'opencode' ? Problem.OpenCode : Problem.ClaudeCode, because(err))
    throw err
  }
  try {
    await attempt()
  } catch (err) {
    if (!(err instanceof LostConversation) || signal.aborted || !st.engine) return failed(err)
    // Claude Code clears conversations it hasn't used for a while, and a restored backup doesn't
    // bring an engine's copies along. The work itself is in the folder's files.
    st.engine = null
    st.fork = false
    aside = `${NAMES[runner]} no longer had its copy of this conversation, so it was given the recent part again.`
    await attempt().catch(failed)
  } finally {
    s.entries.splice(0, s.entries.length, ...s.entries.filter((e) => !(e.kind === 'assistant' && !e.text)))
  }
  return gone
}
