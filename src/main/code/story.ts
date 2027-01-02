import { createHash } from 'node:crypto'
import { isComplete, isContinue, permissionsOf, reviewOf, SceneStream, SUMMARIZE_AT, type LeftOut, type ProposedAgent, type StoryView } from '@shared/story'
import type { CodeEntry, CodeFile } from '@shared/code'
import { kvDelete, kvGet, kvSet } from '../db'
import type { Stored } from './agent'
import { caughtUp, goOnFrom, handOver, NOT_RUN, unseen, wholeSentences, withWords } from './between'
import { askAside, atOnce, beginEngine, choicesOf, codeContext, engineView, forgetEngine, recap, runEngine, setEngine, type EngineChoices, type EngineState, type SessionHost } from './engine'
import { ARC_OVER, arcFilesNote, arcIdentity, arcNote, arcOn, arcView, recordMarks, type ToldFiles } from './storyArcs'
import { agentBook, agentTurn, proposal } from './storyAgents'
import { CAST_OFF, castNote } from './storyCast'
import { buildPrompt, HOUSE, prepareFolder, ruleHashes, startingNotes, storyRules, storySettings, permissionsText, trustRules } from './storyFolder'
import { cannotComplete, chapterDone, chapterNote, completeNote } from './storyMemory'
import { continueNote, openChanged, openNote, openOf } from './storyOpen'
import { REVIEW_OFF, reviewNote } from './storyReview'
import { pointerNote } from './storyPointers'
import { runStoryTool, STORY_TOOLS, type StoryHost, type StorySection } from './storyTools'
import { key, sentences, t } from '@shared/words'

// A Story mode session: a Code session whose agent writes a story. It shares the session list, the
// transcript, approvals, undo and rewind with the Code tab (agent.ts); what differs is here: the
// rules it is given, the tools, and an engine that keeps its own copy of the conversation.
//
// Nothing that was sent is ever changed. The system prompt is written once, kept apart from the
// session and sent the same for as long as the session lives, the tools never change, and whatever
// there is to tell the model goes with your next message. So each request begins with all of the
// one before, and the cache holds. (takes.ts keeps the versions you leave; each goes on with the
// prompt it began with.)

export interface StoryState extends EngineState {
  suggestedEnd?: string
  /** The start of the arc that was begun here, and, in a copy made for one, the session it was begun from. */
  arcBegan?: string
  arcOf?: string
  /** An agent the writer proposed, shown on a card until you answer. */
  proposedAgent?: ProposedAgent
  askSaves: boolean
  /** Replies may end in a card of choices. */
  choices?: boolean
  /** What the conversation was last told of that. */
  toldChoices?: boolean
  /** Which of the session's prompts the conversation goes by, when the rules were taken up anew on the way. */
  prompt?: number
  /** The rules and documents of each of them. */
  eras?: Pick<StoryState, 'rules' | 'loaded' | 'left'>[]
  /** The rule files as they were when this session began. */
  rules: Record<string, string>
  loaded: StoryView['loaded']
  left?: LeftOut[]
  /** The conversation was summarized since it was last told where the story stands, so the next message says it again. */
  stale?: boolean
  /** What it was last told it may change (shortened), so it hears when you set that differently. */
  toldLevels?: string
  /** The list of what is still to be written as the conversation last knew it (shortened); not set when nothing was on it. */
  toldOpen?: string
  /** The new chapter this conversation was last told to begin. */
  toldChapter?: string
  /** The same for Tasogare's instructions, where they are newer than the ones the conversation began with; for the characters; and for the arc. */
  told?: Told
  /** You are completing a session: the changes you left out on the way, and whether it is done. */
  completing?: { held: { path: string; sections: number[] }[]; done?: boolean }
  /** What is kept of a section you cut off in the middle with a message, until the rest is there. */
  cut?: string
  /** A message of yours cut the last reply off, and the next goes on with its work: what the characters did for it. */
  going?: StoryHost['cast']['deeds']
  /** The section that isn't saved yet: whether characters acted for it, and whether it was reviewed. */
  section?: StorySection
}

export interface Told {
  house?: string
  review?: string
  cast?: string
  arc?: string
  /** The arc's other files, each shortened. */
  files?: ToldFiles
  agents?: string
}

/** Said once when the custom agents a conversation was told of are gone. */
export const AGENTS_OFF = 'The author has no custom agents active now. consult_story_agent has none to ask, and no trackers are shared.'

interface Choices extends EngineChoices {
  askSaves?: boolean
  choices?: boolean
}

const short = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)
const markOf = (open: string[]): string | undefined => (open.length ? short(JSON.stringify(open)) : undefined)

export const promptKey = (id: string, n = 0): string => `code.story.system.${id}${n ? `.${n}` : ''}`

/** The next snapshot's number. A version set aside keeps its own, so none is ever used twice. */
export function nextSnapshot(s: Stored): number {
  s.lastSnapshot = Math.max(s.lastSnapshot ?? 0, ...s.snapshots.map((x) => x.n)) + 1
  return s.lastSnapshot
}

const OFFER = `The author has turned on choices. When you stop where they should decide what happens next, end your reply with a block like this, which Tasogare shows them as a card:
\`\`\`choices
What does Wren do?
1. Climbs up to see to the lamp
2. Waits by the door and listens
3. Calls down to the boat
\`\`\`
Give 2 to 6 options, one to a line and under 20 words each, that take the story to really different places. Put nothing after the block, and never put it in the draft or in a file. Nothing you keep from the author may show in an option. What they pick comes back as their next message; they may also answer in their own words. Leave the block out when nothing is open, or when they have already said what comes next. That goes for instructions of theirs that are still to be written too, unless a character of theirs now stands before a big decision they haven't made: then offer that one.`
const NO_OFFER = "The author has turned off choices. Don't end replies with a block of options any more."
/** What a new session starts with: your last choices. */
export async function beginStory(id: string, folder: string): Promise<StoryState> {
  const last = kvGet<Choices>('story.choices') ?? {}
  const { system, rules, loaded, left } = buildPrompt(folder)
  kvSet(promptKey(id), system)
  return { ...beginEngine(last), askSaves: last.askSaves ?? false, choices: last.choices ?? false, rules, loaded, left }
}

/** Forgets a deleted session, OpenCode's copies of it too (Claude Code clears its own after a while). */
export function forgetStory(s: Stored): void {
  for (let n = 0; n < (s.story?.eras?.length ?? 1); n++) kvDelete(promptKey(s.id, n))
  forgetEngine(s.story)
}

/** What a session says when an arc starts in it, and whether a line is that. */
export const arcStarted = (name: string): string => `You started the arc "${name}". Its rules go with your next message and hold until you end it.`
export const saysArcStarted = (e: CodeEntry): boolean => e.kind === 'note' && /^You started the arc "/.test(e.text)

/** Whether the arc that is on was started here and nothing was sent since, so that it can be taken back. */
export function arcUnsent(s: Stored): 'here' | 'copy' | undefined {
  const arc = s.story && !s.trial ? arcOn(s.folder) : null
  if (!arc || (s.story!.arcBegan && s.story!.arcBegan !== arc.started)) return undefined
  const only = (entries: CodeEntry[]): boolean => entries.every((e) => e.kind === 'note' && !e.text.startsWith('You ended the arc'))
  if (arc.kind !== 'canon') return s.story!.arcOf && only(s.entries) ? 'copy' : undefined
  const at = s.entries.findLastIndex(saysArcStarted)
  return at >= 0 && only(s.entries.slice(at)) ? 'here' : undefined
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
  const arc = arcView(s.folder)
  const settingsNow = storySettings(s.folder)
  const suggestedEnd = arc && st.suggestedEnd === arcIdentity(arc) ? st.suggestedEnd : undefined
  const agentsNow = agentBook(s.folder)
  // A card for another folder or a copy of it is never shown.
  const proposedAgent = st.proposedAgent && st.proposedAgent.storyKey === agentsNow?.storyKey ? st.proposedAgent : undefined
  // The story's setting can't go below its smallest choice, whatever the engine allows.
  const sum = codeContext({ ...st, summarizeAt: settingsNow.summarizeAt })
  const least = Math.max(sum.minimum, SUMMARIZE_AT[1])
  const context = { ...sum, minimum: least, adjustable: sum.adjustable && sum.maximum >= least }
  return { ...engineView(st), codeContext: context, askSaves: st.askSaves, choices: !!st.choices, versions: (s.forks ?? []).map(({ at, here, last, takes }) => ({ at, here, last, of: takes.length })), loaded: st.loaded, left: st.left ?? [], settings: settingsNow, completing: !!st.completing, toWrite: openOf(s.folder), arc, arcUnsent: arcUnsent(s), suggestedEnd, agentBook: agentsNow, proposedAgent, rules, trusted: rules.every((r) => r.state === 'same'), changed }
}

export function setStory(s: Stored, patch: Choices): void {
  const st = s.story
  if (!st) return
  setEngine(st, patch)
  if (typeof patch.askSaves === 'boolean') st.askSaves = patch.askSaves
  if (typeof patch.choices === 'boolean') st.choices = patch.choices
  const { billing: before, open } = kvGet<Choices>('story.choices') ?? {}
  kvSet('story.choices', { ...(before ? { billing: before } : {}), ...choicesOf(st, open), askSaves: st.askSaves, choices: !!st.choices })
}

/** You read the folder's rules and agree to them. A session that hasn't begun takes them as they are now. */
export function trustStory(s: Stored): void {
  if (!s.story) return
  trustRules(s.folder)
  if (!s.story.engine) renewStory(s)
}

/** The prompt the conversation goes by. */
export const storyPrompt = (s: Stored): string | null => kvGet<string>(promptKey(s.id, s.story?.prompt)) ?? null

/** Goes by one of the session's prompts, with the rules and documents it was made of. */
export function useEra(st: StoryState, n: number): void {
  st.prompt = n
  if (st.eras?.[n]) Object.assign(st, st.eras[n])
}

/**
 * Gives a session the folder's rules and documents as they stand now (its cache is written again
 * that once). What was said under the ones before can still be gone back to, so those are kept.
 */
export function renewStory(s: Stored): void {
  const st = s.story
  if (!st) return
  const { system, rules, loaded, left } = buildPrompt(s.folder)
  const said = !!s.forks?.length || s.entries.some((e) => e.kind === 'user')
  st.eras ??= [{ rules: st.rules, loaded: st.loaded, left: st.left }]
  const n = said ? st.eras.length : (st.prompt ?? 0)
  st.eras[n] = { rules, loaded, left }
  kvSet(promptKey(s.id, n), system)
  useEra(st, n)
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
  s.story.cut = s.story.going = undefined
}

/** How the engine calls an account that isn't named. */
const OTHER_ACCOUNT = key('another Claude account')

/**
 * Runs the engine on your message. `before` is the transcript as it stood without it. Says whether
 * the message was sent.
 */
export async function runStory(s: Stored, text: string, files: CodeFile[], notes: string[], before: CodeEntry[], signal: AbortSignal, host: SessionHost): Promise<boolean> {
  const st = s.story!
  await prepareFolder(s.folder)
  // A change of mind about choices goes with the message, and a conversation that has lost it is told again.
  const { choices = false, toldChoices = false } = st
  let told = choices
  const levels = permissionsText(s.folder)
  const mark = createHash('sha256').update(levels).digest('hex').slice(0, 16)
  const unset = !Object.keys(permissionsOf(storySettings(s.folder))).length
  const asked = isComplete(text)
  const why = asked ? cannotComplete(s.folder) : null
  if (why) throw new Error(why)
  const completing = st.completing
  if (asked) st.completing = { held: [] }
  // Told when it begins, and again when the conversation has lost it.
  const complete = asked || (completing && (st.stale || !st.engine)) ? await completeNote(s.folder) : null
  // With nothing new to go over, it is done when this reply is.
  if (asked && !complete!.some) st.completing!.done = true
  let stale = false
  // So is the list of what is still to be written, when it isn't what the conversation knows.
  let known = markOf(openOf(s.folder))
  const goOn = isContinue(text) ? continueNote(s.folder) : ''
  // A new chapter that is due, told once in a conversation, and not while a session is being completed.
  const due = asked || completing ? null : chapterDone(s.folder)
  const chapter = due && (!st.engine || st.stale || st.toldChapter !== due.next) ? chapterNote(due) : ''
  const open = goOn || (st.engine && !st.stale && st.toldOpen !== known ? openChanged(s.folder) : '')
  // A conversation from before an update is told how Tasogare works now, once, so it needn't be begun again to use what is new.
  const system = storyPrompt(s) ?? buildPrompt(s.folder).system
  const fresh = !st.engine || !!st.stale
  const house = system.includes(HOUSE) ? undefined : short(HOUSE)
  const cast = castNote(s.folder)
  const arc = arcNote(s.folder)
  const started = arcIdentity(arcOn(s.folder))
  let suggest = false
  // A proposal is shown only once the reply that made it is done.
  let proposed: ProposedAgent | undefined
  const review = reviewNote(s.folder)
  // The custom agents' jobs and shared trackers (up to four of 6,000 characters) go with a message
  // only when they changed, as the characters and the arc do.
  const agents = agentTurn(s.folder, s.entries, job => askAside(s, st, job), signal)
  const helpers = agents?.notes.join('\n\n') ?? ''
  const knows: Told = { ...(house ? { house } : {}), ...(review ? { review: short(review) } : {}), ...(cast ? { cast: short(cast) } : {}), ...(arc ? { arc: short(arc) } : {}), ...(helpers ? { agents: short(helpers) } : {}) }
  const was: Told = fresh ? {} : (st.told ?? {})
  const others = arcFilesNote(s.folder, was.files)
  if (others.told) knows.files = others.told
  const same = (a: ToldFiles = {}, b: ToldFiles = {}): boolean => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k])
  const news = [
    ...(knows.house && knows.house !== was.house ? [`Tasogare was updated since this conversation began, and you have tools now that you were not told of. These are its instructions as they are today. They take the place of the ones about working here that you began with; the author's guide, workflow and documents stay as they are.\n\n${HOUSE}`] : []),
    ...(knows.arc !== was.arc ? [arc || ARC_OVER] : []),
    ...(arc && others.text && !same(knows.files, was.files) ? [others.text] : []),
    ...(knows.cast !== was.cast ? [cast || CAST_OFF] : []),
    ...(knows.review !== was.review ? [review || REVIEW_OFF] : []),
    ...(knows.agents !== was.agents ? [helpers || AGENTS_OFF] : [])
  ]
  const standing = (): string => (goOn ? '' : openNote(s.folder))
  const wants = reviewOf(storySettings(s.folder))
  const held = wants.when !== 'off' && wants.hold
  const scenes = new Map<string, SceneStream>()
  // A message that cut in is a part of the work it cut into, which began with the one before.
  const { going, cut: keptBefore } = st
  st.going = undefined
  const began = going ? before.findLastIndex((e) => e.kind === 'user' && !e.cut) : -1
  const first = before[began]
  const asks = first?.kind === 'user' ? first : { text, files }
  const from = first ? began : before.length
  // Whether it was reviewed stays with the section; that it was for this message doesn't.
  if (!going) st.section = { ...st.section, here: undefined }
  const scene = (id: string): Extract<CodeEntry, { kind: 'scene' }> => {
    const found = s.entries.find((e) => e.kind === 'scene' && e.id === id)
    if (found?.kind === 'scene') return found
    const entry: Extract<CodeEntry, { kind: 'scene' }> = { kind: 'scene', id, text: '', status: 'writing', ...(held ? { held } : {}) }
    s.entries.push(entry)
    return entry
  }
  const tools: StoryHost = {
    consultAgent: agents?.call,
    proposeAgent: (input) => {
      proposed = proposal(s.folder, input)
      return proposed.name
    },
    suggestEnd: () => {
      if (!started || signal.aborted || started !== arcIdentity(arcOn(s.folder))) return false
      suggest = true
      return true
    },
    id: s.id,
    folder: s.folder,
    entries: s.entries,
    snapshots: s.snapshots,
    nextSnapshot: () => nextSnapshot(s),
    get askSaves() {
      return st.askSaves
    },
    set askSaves(on) {
      st.askSaves = on
    },
    push: host.push,
    ask: host.ask,
    unseen: () => unseen(s),
    get cut() {
      return st.cut
    },
    set cut(text) {
      st.cut = text
    },
    stopped: () => signal.aborted,
    scene,
    keptOpen: (items) => {
      known = markOf(items)
    },
    get completing() {
      return st.completing
    },
    get section() {
      return (st.section ??= {})
    },
    set section(section) {
      st.section = section
    },
    cast: {
      signal,
      acted: { count: 0 },
      deeds: going ?? [],
      atOnce: atOnce(st),
      aside: (job) => askAside(s, st, job),
      said: `${asks.text}${asks.files?.length ? `\n(With files you can't see here: ${asks.files.map((f) => f.name).join(', ')})` : ''}`,
      // What you have written since changes what was asked for.
      get since() {
        return s.entries.slice(from + 1).flatMap((e) => (e.kind === 'said' || e.kind === 'user' ? [e.text] : []))
      },
      earlier: before.slice(0, from).flatMap((e) => ((e.kind === 'user' || e.kind === 'said') && e.text.trim() ? [e.text] : [])).slice(-3),
      open: openOf(s.folder),
      guide: /<writing_guide file="[^"]*">\n([\s\S]*?)\n<\/writing_guide>/.exec(system)?.[1] ?? ''
    }
  }
  let sent = false
  try {
    sent = await runEngine(s, st, {
      text,
      files,
      notes: [...notes, ...news, ...(choices === toldChoices ? [] : [choices ? OFFER : NO_OFFER]), ...(!st.engine || st.stale || (st.toldLevels ? st.toldLevels === mark : unset) ? [] : [`The author has changed what you may do. This takes the place of what you were told before.\n\n${levels}`]), ...(complete ? [complete.text] : []), ...(open ? [open] : []), ...(chapter ? [chapter] : []), ...[pointerNote(s.folder, text)].filter(Boolean)],
      signal,
      host,
      system: () => system,
      summarizeAt: storySettings(s.folder).summarizeAt,
      opening: async () => {
        const { text, last } = startingNotes(s.folder)
        // A section that is in those last words isn't said twice.
        const rest = before.map((e) => (e.kind === 'scene' && e.status === 'saved' && e.text && last.includes(e.text) ? { ...e, text: '(It is in the last words above.)' } : e))
        return [text, standing(), recap(rest), choices && toldChoices ? OFFER : '']
      },
      again: () => (st.stale ? `The conversation was summarized since you were last told where the story stands, so here it is again.\n\n${[startingNotes(s.folder).text, standing()].filter(Boolean).join('\n\n')}` : ''),
      // Always the same list, with or without agents, so the prompt cache holds (CLAUDE.md).
      tools: STORY_TOOLS,
      step: () => caughtUp(s),
      call: async (name, input, id) => {
        if (signal.aborted) return { content: NOT_RUN, error: true }
        const out = await runStoryTool(tools, { id, name, input })
        const words = signal.aborted ? [] : handOver(s)
        if (words.length) host.push()
        return { ...out, content: withWords(words, out.content) }
      },
      tool: (id, name) => {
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
      summed: () => {
        told = false
        stale = true
      },
      words: {
        moved: (where) => t('This story now goes on in {where}, which was given the recent part.', { where: where === OTHER_ACCOUNT ? t(OTHER_ACCOUNT) : where }),
        summed: t('The conversation grew long, so its earlier part was summarized. Your rules and loaded documents are still there in full.')
      }
    })
    if (sent) {
      // What the tools did stands when a message of yours cut the reply off; after Stop it doesn't.
      const ended = !s.error && (!signal.aborted || host.cut())
      if (ended) await agents?.finish(host.cut())
      if (suggest && ended && started === arcIdentity(arcOn(s.folder))) st.suggestedEnd = started
      if (proposed && ended) st.proposedAgent = proposed
      st.toldChoices = told
      st.toldLevels = mark
      st.toldOpen = known
      st.toldChapter = due?.next ?? st.toldChapter
      // The records the model kept on the way are no news to it.
      const rules = Object.fromEntries(Object.entries(knows.files ?? {}).filter(([path]) => !path.toLowerCase().startsWith('state/')))
      st.told = knows.files ? { ...knows, files: { ...rules, ...recordMarks(s.folder) } } : knows
      st.stale = stale
    }
    // One that is kept and not taken up in the reply after either is given up.
    if (sent && !going && !host.cut() && st.cut === keptBefore) st.cut = undefined
    if (sent && st.completing?.done && !host.cut()) {
      st.completing = undefined
      const next = chapterDone(s.folder)
      s.entries.push({ kind: 'note', text: sentences(t('The session is complete. What is kept for that is closed again.'), next && t('The next section begins {chapter}.', { chapter: next.next })) })
    }
    return sent
  } finally {
    if (host.cut()) st.going = tools.cast.deeds
    // Nothing went, so nothing was begun.
    if (!sent) st.completing = completing
    for (const e of s.entries) {
      if (e.kind !== 'scene') continue
      if (e.status === 'writing') {
        e.status = 'stopped'
        // Cut off by a message of yours: what there is of it stays, for the writer to go on from.
        if (host.cut() && wholeSentences(e.text)) {
          e.text = wholeSentences(e.text)
          st.cut = st.cut && scenes.get(e.id)?.more ? goOnFrom(st.cut, e.text) : e.text
          e.cut = true
          continue
        }
      }
      // Whatever came of it, what was written is yours to see.
      delete e.held
    }
    s.entries.splice(0, s.entries.length, ...s.entries.filter((e) => !(e.kind === 'scene' && e.status === 'stopped' && !e.text)))
  }
}
