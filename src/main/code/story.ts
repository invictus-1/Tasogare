import { THIS_PC } from '@shared/localModels'
import { SceneStream, signInAdvice, usesPlan, type OpenChoice, type StoryBilling, type StoryEngineStatus, type StoryRunner, type StoryView } from '@shared/story'
import type { CodeEntry, CodeEvent, CodePending, CodeResponse } from '@shared/code'
import { kvDelete, kvGet, kvSet } from '../db'
import { getApiKey, getProvider, modelInfo } from '../providers'
import { contextOf } from '../localModels'
import type { Stored } from './agent'
import { accountFolder, listAccounts, MAIN } from './claudeAccounts'
import { engineStatus, limitOf, LostConversation, noteLimit, planNow, runTurn, type StoryTurn } from './claudeCode'
import { CLAUDE_AGENT, forgetConversations, runOpenCode, type OpenSource } from './openCode'
import { openCodeProgram } from './openCodeSetup'
import { buildPrompt, prepareFolder, ruleHashes, startingNotes, storyRules, trustRules } from './storyFolder'
import { runStoryTool, STORY_TOOLS, type StoryHost } from './storyTools'

// A Story mode session: a Code session whose agent writes a story. It shares the session list, the
// transcript, approvals, undo and rewind with the Code tab (agent.ts); what differs is here: the
// rules it is given, the tools, and an engine that keeps its own copy of the conversation.
//
// Nothing that was sent is ever changed. The system prompt is written once, kept apart from the
// session and sent the same for as long as the session lives, the tools never change, and whatever
// there is to tell the model goes with your next message. So each request begins with all of the
// one before, and the cache holds.

export interface StoryState {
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
  askSaves: boolean
  /** The rule files as they were when this session began. */
  rules: Record<string, string>
  loaded: StoryView['loaded']
  /** Where the engine's copy of the conversation stands, and the account that has it; null before the first message. */
  engine: { session: string; at: string; account?: string; runner?: StoryRunner } | null
  /** The next message goes on from an earlier point, in a copy of its own. */
  fork?: boolean
  /** OpenCode's copies of this conversation, to be deleted with it. */
  copies?: string[]
  context: number
  cached: number | null
  cost: number
  unsent?: string | null
}

/** What the Code tab lends a session while it works. */
export interface SessionHost {
  push(): void
  emit(event: CodeEvent): void
  ask(request: Omit<CodePending, 'id'>): Promise<CodeResponse>
}

const promptKey = (id: string): string => `code.story.system.${id}`
const CLAUDE = 'anthropic'

const hasKey = (): boolean => !!getApiKey(CLAUDE)
export const storyStatus = async (refresh: boolean, account = MAIN): Promise<StoryEngineStatus> => engineStatus(hasKey(), refresh, account, accountFolder(account))
const hasAccount = (id: string): boolean => listAccounts().some((a) => a.id === id)

interface Choices {
  runner?: StoryRunner
  open?: Partial<OpenChoice> | null
  billing?: StoryBilling
  account?: string
  model?: string
  effort?: string
  askSaves?: boolean
}

/** What a new session starts with: your last choices. */
export async function beginStory(id: string, folder: string): Promise<StoryState> {
  const last = kvGet<Choices>('story.choices') ?? {}
  const { system, rules, loaded } = buildPrompt(folder)
  kvSet(promptKey(id), system)
  return {
    runner: last.runner === 'opencode' && openCodeProgram() ? 'opencode' : 'claude',
    open: openChoice(last.open),
    billing: last.billing ?? 'plan',
    account: last.account && hasAccount(last.account) ? last.account : MAIN,
    paidBy: null,
    plan: null,
    model: last.model ?? 'opus',
    effort: last.effort ?? '',
    askSaves: last.askSaves ?? false,
    rules,
    loaded,
    engine: null,
    context: 0,
    cached: null,
    cost: 0
  }
}

/** What OpenCode is to write with, if it is something it still can. */
function openChoice(choice: Partial<OpenChoice> | null | undefined): OpenChoice | null {
  const { provider, model, effort } = choice ?? {}
  if (typeof provider !== 'string' || typeof model !== 'string' || !/^[^#\p{Cc}]{1,200}$/u.test(model)) return null
  if (provider !== CLAUDE_AGENT)
    try {
      if (!getProvider(provider).enabled) return null
    } catch {
      return null
    }
  return { provider, model, effort: typeof effort === 'string' && /^[\w-]{0,20}$/.test(effort) ? effort : '' }
}

/** Forgets a deleted session, OpenCode's copies of it too (Claude Code clears its own after a while). */
export function forgetStory(s: Stored): void {
  kvDelete(promptKey(s.id))
  const left = [...(kvGet<string[]>('story.opencode.forget') ?? []), ...(s.story?.copies ?? [])]
  if (!left.length) return
  // Kept until it is done, so one that fails is tried again with the next.
  kvSet('story.opencode.forget', left)
  const program = openCodeProgram()
  if (program)
    void forgetConversations(program.exe, left)
      .then(() => kvSet('story.opencode.forget', (kvGet<string[]>('story.opencode.forget') ?? []).filter((id) => !left.includes(id))))
      .catch(() => {})
}

export function storyView(s: Stored): StoryView | null {
  const st = s.story
  if (!st) return null
  let rules: StoryView['rules'] = []
  let changed: string[] = []
  try {
    rules = storyRules(s.folder)
    const now = ruleHashes(s.folder)
    changed = [...new Set([...Object.keys(now), ...Object.keys(st.rules)])].filter((f) => now[f] !== st.rules[f])
  } catch {
    // The folder is gone; sending says so.
  }
  const { billing, paidBy, plan, model, effort, askSaves, loaded, context, cached, cost } = st
  return { runner: st.runner ?? 'claude', open: st.open ?? null, billing, account: st.account ?? MAIN, paidBy, plan, model, effort, askSaves, loaded, context, cached, cost, limit: limitOf(st.account ?? MAIN), unsent: st.unsent ?? null, rules, trusted: rules.every((r) => r.state === 'same'), changed }
}

export function setStory(s: Stored, patch: Choices): void {
  const st = s.story
  if (!st) return
  if (patch.runner === 'claude' || patch.runner === 'opencode') {
    if (patch.runner === 'opencode' && !openCodeProgram()) throw new Error('Get OpenCode first.')
    if (patch.runner !== (st.runner ?? 'claude')) Object.assign(st, { runner: patch.runner, paidBy: null, plan: null, cached: null })
  }
  if (patch.open) {
    const open = openChoice({ ...st.open, ...patch.open })
    if (!open) throw new Error("That model isn't set up in Settings → Model providers.")
    if (open.provider !== st.open?.provider || open.model !== st.open?.model) Object.assign(st, { paidBy: null, plan: null, cached: null })
    st.open = open
  }
  if (patch.billing === 'plan' || patch.billing === 'api') {
    if (patch.billing === 'api' && !hasKey()) throw new Error('Add an Anthropic API key in Settings → Model providers first.')
    st.billing = patch.billing
  }
  if (typeof patch.account === 'string' && hasAccount(patch.account) && patch.account !== (st.account ?? MAIN)) {
    // Its plan and cache are its own, so what the page said of the other one no longer holds.
    Object.assign(st, { account: patch.account, paidBy: null, plan: null, cached: null })
  }
  if (typeof patch.model === 'string' && /^[\w.[\]-]{1,80}$/.test(patch.model)) st.model = patch.model
  if (typeof patch.effort === 'string' && /^(low|medium|high|xhigh|max)?$/.test(patch.effort)) st.effort = patch.effort
  if (typeof patch.askSaves === 'boolean') st.askSaves = patch.askSaves
  kvSet('story.choices', { runner: st.runner, open: st.open, billing: st.billing, account: st.account, model: st.model, effort: st.effort, askSaves: st.askSaves })
}

/** You read the folder's rules and agree to them. A session that hasn't begun takes them as they are now. */
export function trustStory(s: Stored): void {
  if (!s.story) return
  trustRules(s.folder)
  if (!s.story.engine) renewStory(s)
}

/** Gives a session the folder's rules and documents as they stand now (its cache is written again that once). */
export function renewStory(s: Stored): void {
  if (!s.story) return
  const { system, rules, loaded } = buildPrompt(s.folder)
  kvSet(promptKey(s.id), system)
  Object.assign(s.story, { rules, loaded })
}

/**
 * Takes up the folder's changed rules in the middle of a session. The engine goes by the rules a
 * conversation began with, so this one is begun again and told what was said so far.
 */
export function restartStory(s: Stored): void {
  if (!s.story) return
  trustRules(s.folder)
  renewStory(s)
  s.story.engine = null
  s.story.fork = false
}

/** What was said lately, for an engine that has no copy of the conversation. */
function recap(entries: CodeEntry[]): string {
  const lines: string[] = []
  let room = 24_000
  for (const e of [...entries].reverse()) {
    const line = e.kind === 'user' ? `The author: ${e.text}` : e.kind === 'assistant' && e.text ? `You: ${e.text}` : e.kind === 'scene' && e.text ? `You wrote this section${e.chapter ? `, now at the end of ${e.chapter}` : ''}:\n${e.text}` : ''
    if (!line) continue
    if (line.length > room) break
    room -= line.length
    lines.unshift(line)
  }
  return lines.length ? `This conversation goes on from an earlier one, which you no longer have. The end of it:\n\n${lines.join('\n\n')}` : ''
}

const noted = (notes: string[], text: string): string => (notes.some(Boolean) ? `<note>\n${notes.filter(Boolean).join('\n\n').replace(/<\/note>/gi, '&lt;/note>')}\n</note>\n\n${text}` : text)

const NAMES: Record<StoryRunner, string> = { claude: 'Claude Code', opencode: 'OpenCode' }

/** What OpenCode is run with. For a Claude plan, how Claude Code is signed in is settled first, as OpenCode doesn't say. */
async function openSource(st: StoryState, account: string, folder: string | null): Promise<{ source: OpenSource; effort: string }> {
  const choice = openChoice(st.open)
  if (!choice) throw new Error('Choose a model for OpenCode first.')
  const { provider, model, effort } = choice
  if (provider === CLAUDE_AGENT) {
    const { plan, problem } = await planNow(account, folder)
    if (problem) throw new Error(signInAdvice(problem, account))
    const { models } = await storyStatus(false, account)
    return { source: { kind: 'claude', model, models, accountFolder: folder, plan }, effort: models.find((m) => m.value === model)?.efforts.includes(effort) ? effort : '' }
  }
  const config = getProvider(provider)
  const info = { ...(modelInfo(provider, model) ?? { id: model, providerId: provider, name: model, local: false }) }
  // Room for the story is set per model on this PC, and OpenCode has to know it to sum up in time.
  const room = provider === THIS_PC ? await contextOf(model).catch(() => null) : null
  if (room) info.contextWindow = room
  return { source: { kind: 'provider', config, apiKey: getApiKey(provider), model, info }, effort: info.options?.efforts.includes(effort) ? effort : '' }
}

/**
 * Runs the engine on your message. `before` is the transcript as it stood without it. Says whether
 * the message was sent: one stopped before that (the payment check, say) is yours to send again.
 */
export async function runStory(s: Stored, text: string, notes: string[], before: CodeEntry[], signal: AbortSignal, host: SessionHost): Promise<boolean> {
  const st = s.story!
  await prepareFolder(s.folder)
  const scenes = new Map<string, SceneStream>()
  const scene = (id: string): Extract<CodeEntry, { kind: 'scene' }> => {
    const found = s.entries.find((e) => e.kind === 'scene' && e.id === id)
    if (found?.kind === 'scene') return found
    const entry: Extract<CodeEntry, { kind: 'scene' }> = { kind: 'scene', id, text: '', status: 'writing' }
    s.entries.push(entry)
    return entry
  }
  const tools: StoryHost = {
    id: s.id,
    folder: s.folder,
    entries: s.entries,
    snapshots: s.snapshots,
    get askSaves() {
      return st.askSaves
    },
    set askSaves(on) {
      st.askSaves = on
    },
    push: host.push,
    ask: host.ask,
    scene
  }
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
    if (st.engine && !here) aside = `This story now goes on in ${stays ? 'another Claude account' : NAMES[runner]}, which was given the recent part.`
    const resume = st.engine && here ? { session: st.engine.session, ...(st.fork ? { at: st.engine.at, fork: true } : {}) } : null
    const said = noted([...(resume ? [] : [await startingNotes(s.folder), recap(before)]), ...notes], text)
    const turn: Omit<StoryTurn, 'model' | 'effort' | 'billing' | 'account' | 'accountFolder'> = {
      system: kvGet<string>(promptKey(s.id)) ?? buildPrompt(s.folder).system,
      text: said,
      resume,
      tools: STORY_TOOLS,
      call: (name, input, id) => (signal.aborted ? Promise.resolve({ content: 'Stopped by the author before this ran.', error: true }) : runStoryTool(tools, { id, name, input })),
      signal,
      on: {
        started: (account) => {
          gone = true
          if (aside) s.entries.push({ kind: 'note', text: aside })
          aside = ''
          st.paidBy = runner === 'claude' ? st.billing : usesPlan({ runner, billing: st.billing, open: st.open ?? null }) ? 'plan' : 'api'
          st.plan = account.subscriptionType ?? null
          host.push()
        },
        text: () => {
          reply = { kind: 'assistant', text: '' }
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
          if (name !== 'write_draft') return
          scenes.set(id, new SceneStream())
          scene(id)
          host.push()
        },
        input: (id, piece) => {
          const words = scenes.get(id)?.push(piece)
          if (!words) return
          scene(id).text += words
          host.emit({ kind: 'scene', sessionId: s.id, id, delta: words })
        },
        at: (session, message) => {
          st.engine = { session, at: message, account, runner }
          if (runner === 'opencode' && !st.copies?.includes(session)) st.copies = [...(st.copies ?? []), session]
          st.fork = false
        },
        request: (u) => {
          const total = u.input + u.cacheRead + u.cacheWrite
          // The first request of a message says whether what came before was still in the cache.
          if (sent++ === 0) st.cached = resume && total ? u.cacheRead / total : null
          st.context = total
          s.tokens.input += u.input + u.cacheWrite
          s.tokens.cacheRead += u.cacheRead
        },
        output: (n) => void (s.tokens.output += n),
        limit: (limit) => {
          noteLimit(account, limit)
          host.push()
        },
        compacted: () => {
          s.entries.push({ kind: 'note', text: 'The conversation grew long, so its earlier part was summarized. Your rules and loaded documents are still there in full.' })
          host.push()
        }
      }
    }
    const { cost, error } =
      runner === 'opencode'
        ? await runOpenCode(program!.exe, { ...turn, ...(await openSource(st, account, folder)) })
        : await runTurn({ ...turn, model: st.model, effort: st.effort, billing: st.billing, apiKey: st.billing === 'api' ? getApiKey(CLAUDE) : undefined, account, accountFolder: folder })
    st.cost += cost
    if (error) s.error = signInAdvice(error, account)
  }

  try {
    await attempt()
  } catch (err) {
    if (!(err instanceof LostConversation) || signal.aborted || !st.engine) throw err
    // Claude Code clears conversations it hasn't used for a while, and a restored backup doesn't
    // bring an engine's copies along. The story is in its files.
    st.engine = null
    st.fork = false
    aside = `${NAMES[runner]} no longer had its copy of this conversation, so it was given the recent part again.`
    await attempt()
  } finally {
    for (const e of s.entries) if (e.kind === 'scene' && e.status === 'writing') e.status = 'stopped'
    s.entries.splice(0, s.entries.length, ...s.entries.filter((e) => !((e.kind === 'assistant' || (e.kind === 'scene' && e.status === 'stopped')) && !e.text)))
  }
  return gone
}
