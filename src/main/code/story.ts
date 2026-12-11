import { SceneStream, signInAdvice, type StoryBilling, type StoryEngineStatus, type StoryView } from '@shared/story'
import type { CodeEntry, CodeEvent, CodePending, CodeResponse } from '@shared/code'
import { kvDelete, kvGet, kvSet } from '../db'
import { getApiKey } from '../providers'
import type { Stored } from './agent'
import { accountFolder, listAccounts, MAIN } from './claudeAccounts'
import { engineStatus, limitOf, LostConversation, noteLimit, runTurn } from './claudeCode'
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
  engine: { session: string; at: string; account?: string } | null
  /** The next message goes on from an earlier point, in a copy of its own. */
  fork?: boolean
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

export const forgetStory = (id: string): void => kvDelete(promptKey(id))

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
  return { billing, account: st.account ?? MAIN, paidBy, plan, model, effort, askSaves, loaded, context, cached, cost, limit: limitOf(st.account ?? MAIN), unsent: st.unsent ?? null, rules, trusted: rules.every((r) => r.state === 'same'), changed }
}

export function setStory(s: Stored, patch: Choices): void {
  const st = s.story
  if (!st) return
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
  kvSet('story.choices', { billing: st.billing, account: st.account, model: st.model, effort: st.effort, askSaves: st.askSaves })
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
  const folder = accountFolder(account)

  const attempt = async (): Promise<void> => {
    // An account only has the conversations held with it. After a switch (or a rewind to before
    // one) the story goes on in a new conversation there, which is told the recent part.
    const here = st.engine && (st.engine.account ?? MAIN) === account
    if (st.engine && !here) aside = 'This story now goes on in another Claude account, which was given the recent part.'
    const resume = st.engine && here ? { session: st.engine.session, ...(st.fork ? { at: st.engine.at, fork: true } : {}) } : null
    const said = noted([...(resume ? [] : [await startingNotes(s.folder), recap(before)]), ...notes], text)
    const { cost, error } = await runTurn({
      system: kvGet<string>(promptKey(s.id)) ?? buildPrompt(s.folder).system,
      text: said,
      model: st.model,
      effort: st.effort,
      billing: st.billing,
      apiKey: st.billing === 'api' ? getApiKey(CLAUDE) : undefined,
      account,
      accountFolder: folder,
      resume,
      tools: STORY_TOOLS,
      call: (name, input, id) => (signal.aborted ? Promise.resolve({ content: 'Stopped by the author before this ran.', error: true }) : runStoryTool(tools, { id, name, input })),
      signal,
      on: {
        started: (account) => {
          gone = true
          if (aside) s.entries.push({ kind: 'note', text: aside })
          aside = ''
          st.paidBy = st.billing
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
          st.engine = { session, at: message, account }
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
    })
    st.cost += cost
    if (error) s.error = signInAdvice(error, account)
  }

  try {
    await attempt()
  } catch (err) {
    if (!(err instanceof LostConversation) || signal.aborted || !st.engine) throw err
    // Claude Code clears conversations it hasn't used for a while. The story is in its files.
    st.engine = null
    st.fork = false
    aside = 'Claude Code had cleared its copy of this conversation, so it was given the recent part again.'
    await attempt()
  } finally {
    for (const e of s.entries) if (e.kind === 'scene' && e.status === 'writing') e.status = 'stopped'
    s.entries.splice(0, s.entries.length, ...s.entries.filter((e) => !((e.kind === 'assistant' || (e.kind === 'scene' && e.status === 'stopped')) && !e.text)))
  }
  return gone
}
