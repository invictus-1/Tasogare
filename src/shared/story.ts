// Story mode (in the Code tab): a model that works in a story folder, with writing tools and no
// others. Types shared by the main process (src/main/code/story*.ts) and the interface, plus the
// pieces that only read text: what each part of the folder may be used for, a document's sections,
// what the index says to load first, a scene read out of a tool call while it is being written,
// and whether a session is paid for the way you chose.

import type { CodeFile } from './code'
import type { ModelInfo } from './types'
import { key, t, tn } from './words'

/** Who pays for a session: your Claude plan (Claude Code's own sign-in), or an API key. */
export type StoryBilling = 'plan' | 'api'

/** What runs a session: the Claude Code on this PC, or OpenCode. */
export type StoryRunner = 'claude' | 'opencode'

/** What OpenCode writes with: a provider's model, Claude by its own method ("claude-agent"), or a service it is signed in to ("signin:openai"). */
export interface OpenChoice {
  provider: string
  model: string
  effort: string
}

/** Tasogare's own copy of OpenCode. */
export interface OpenCodeState {
  /** The version in use, or null before the first download. */
  installed: string | null
  /** The one before it, which can be gone back to. */
  previous: string | null
  /** A newer one than the one in use. */
  latest: string | null
  busy: { what: 'download' | 'test'; done: number; total: number } | null
  problem: string | null
  signIns: OpenSignIn[]
  /** The sign-in under way. */
  signing: OpenSigning | null
  signInProblem: string | null
}

/** How a service OpenCode is signed in to is told from a provider of yours with the same name. */
export const SIGN_IN = 'signin:'

/** A service you can use your plan with, by signing in to it through OpenCode. */
export interface OpenSignIn {
  id: string
  name: string
  about: string
  /** The models it gives you; null while you are signed out. */
  models: StoryModel[] | null
}

/** A sign-in waiting for you in your browser. The address and code are null until OpenCode has them. */
export interface OpenSigning {
  id: string
  host: string | null
  url: string | null
  /** To be typed on the page, where a service asks for one. */
  code: string | null
}

export interface StoryModel {
  value: string
  name: string
  note: string
  efforts: string[]
}

/**
 * A model's name and what Claude Code says about it. It writes them in two ways: "Opus 5.5" with a
 * description beside it, or "Opus" with "Opus 5.5 · For everyday work" as the description.
 */
export function storyModelName(m: { value: string; displayName: string; description: string; resolvedModel?: string }): { name: string; note: string } {
  const [first, ...rest] = m.description.split(' · ')
  if (rest.length && /\d/.test(first)) return { name: first, note: rest.join(' · ') }
  if (/\d/.test(m.displayName)) return { name: m.displayName, note: m.description }
  const id = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(m.resolvedModel ?? m.value)
  return { name: id ? `${id[1][0].toUpperCase()}${id[1].slice(1)} ${id[2]}${id[3] ? `.${id[3]}` : ''}` : m.displayName || m.value, note: m.description }
}

/** Which Claude a name ("Opus 5.6") or a full id ("claude-opus-5-6") stands for; null for an alias such as "opus". */
function claudeOf(text: string): { family: string; version: number } | null {
  const m = /^(?:claude[ -])?(?!claude)([a-z]+)[ -](\d{1,2})(?:[.-](\d{1,2}))?(?!\d)/i.exec(text)
  return m && { family: m[1].toLowerCase(), version: Number(m[2]) * 100 + Number(m[3] ?? 0) }
}

/**
 * What Claude Code offers, with the models Anthropic's API lists that it doesn't know yet. Its own
 * list comes with the program, so a new Claude would otherwise be missing until Claude Code is
 * updated. It takes any model by its full id. Only newer ones are added, each above its family.
 */
export function withNewer(models: StoryModel[], listed: ModelInfo[]): StoryModel[] {
  const theirs = models.flatMap((m) => claudeOf(m.name) ?? claudeOf(m.value) ?? [])
  if (!theirs.length) return models
  const oldest = Math.min(...theirs.map((t) => t.version))
  const newer = new Map<string, { id: string; family: string; version: number; model: StoryModel }>()
  for (const m of listed) {
    const is = m.providerId === 'anthropic' ? claudeOf(m.id) : null
    if (!is) continue
    const same = theirs.filter((t) => t.family === is.family).map((t) => t.version)
    if (same.length ? is.version <= Math.max(...same) : is.version < oldest) continue
    const key = `${is.family} ${is.version}`
    // The same model can be listed by its date too; the plain id is the shorter one.
    if ((newer.get(key)?.id.length ?? Infinity) <= m.id.length) continue
    newer.set(key, { id: m.id, ...is, model: { value: m.id, name: (m.originalName ?? m.name).replace(/^Claude /, ''), note: t('Newer than the Claude Code on this PC. If it doesn\'t answer, run "claude update" in a terminal.'), efforts: m.options?.efforts ?? [] } })
  }
  const out = [...models]
  for (const { family, model } of [...newer.values()].sort((a, b) => a.version - b.version)) {
    const at = out.findIndex((m) => (claudeOf(m.name) ?? claudeOf(m.value))?.family === family)
    out.splice(at < 0 ? out.length : at, 0, model)
  }
  return out
}

/** The model a session is on. One chosen by its full id is found again once Claude Code lists it under a name of its own. */
export function claudeModelOf(models: StoryModel[], value: string): StoryModel | undefined {
  const is = claudeOf(value)
  return (
    models.find((m) => m.value === value) ??
    (is ? models.find((m) => { const its = claudeOf(m.name) ?? claudeOf(m.value); return its?.family === is.family && its.version === is.version }) : undefined)
  )
}

/** A Claude account Claude Code can be run with. */
export interface StoryLogin {
  id: string
  name: string
  /** The line that signs in to it, for a terminal. */
  signIn: string
}

/** The Claude Code on this PC, as Story mode finds it. */
export interface StoryEngineStatus {
  /** The account it was asked about. */
  account: string
  /** Who is signed in there, to tell two accounts apart; shown, never kept. */
  email: string | null
  found: boolean
  version: string | null
  /** The plan it is signed in with ("Claude Max"), or null. */
  plan: string | null
  /** Tasogare has an Anthropic key saved. */
  apiKey: boolean
  models: StoryModel[]
  /** Why it can't be used yet, in words for the page. */
  problem: string | null
}

/** A file whose text becomes part of the rules the model works under. */
export interface StoryRule {
  file: string
  characters: number
  /** New to Tasogare, changed since you last agreed to it, or as you agreed to it. */
  state: 'new' | 'changed' | 'same'
}

/** A session another program runs, as the page sees it: what runs it, who pays, and how it stands. */
export interface EngineView {
  codeContext?: {
    target: number
    minimum: number
    maximum: number
    capacity?: number
    adjustable: boolean
    usage?: { input: number; cacheRead: number; cacheWrite: number }
    compactedAt?: number
  }
  runner: StoryRunner
  /** What OpenCode runs with; null until you have chosen. */
  open: OpenChoice | null
  billing: StoryBilling
  /** The Claude account it runs with, when it is Claude's plan that is used. */
  account: string
  /** What the last reply was really paid with; null before the first. */
  paidBy: StoryBilling | null
  plan: string | null
  model: string
  effort: string
  /** Tokens in the conversation as of the last request. */
  context: number
  /** The last reply's share read from the cache, 0–1; null before the first. */
  cached: number | null
  /** Money spent by this session, with an API key, as far as the model's price is known. */
  cost: number
  /** Your last message, when it was stopped before anything was sent: it goes back in the box. */
  unsent: string | null
  unsentFiles: CodeFile[]
  /** The plan's nearest limit, when Claude Code reports one. */
  limit: { percent: number; resetsAt: number | null; window: string } | null
}

export interface StoryAgent {
  id: string
  version: string
  name: string
  job: string
  when: 'off' | 'manual' | 'needed' | 'every'
  scope: string
  arcName?: string
  seconds: number
  model: string
  share: boolean
  tracker: string
  previous?: string
  updated?: number
  /** Files of the story it reads too when it runs, a status chart say (3.1.5). The draft always goes with them. */
  reads?: string[]
}

/** The most files an agent reads, and how much of each. */
export const AGENT_READS = 4
export const AGENT_READ_CHARS = 12_000

export interface AgentBook {
  agents: StoryAgent[]
  scope: string
  storyKey: string
  /** After Run now: what the agent had to say this time; empty when it had nothing to add. Never saved. */
  notes?: string
}

export type AgentAction =
  | { type: 'save'; agent: StoryAgent; storyKey: string }
  | { type: 'undo' | 'run'; id: string; version: string; storyKey: string }

/** What the story's model drafts for a new agent from your idea, for you to read and change before saving. */
export interface DesignedAgent {
  name: string
  job: string
  when: StoryAgent['when']
}

/** An agent the writer put together with you in the conversation. Nothing exists until you add it. */
export interface ProposedAgent {
  /** Which proposal you answer, so an old card can't add a newer one. */
  key: string
  storyKey: string
  name: string
  job: string
  when: StoryAgent['when']
  share: boolean
  tracker: string
}

export interface StoryView extends EngineView {
  agentBook?: AgentBook
  /** An agent the writer proposed, waiting for your answer. */
  proposedAgent?: ProposedAgent
  /** Scenes, chapters and notes are saved without asking unless this is on. */
  askSaves: boolean
  /** Replies may end in a card of choices. */
  choices: boolean
  /**
   * Your messages that have several versions, by their place in the transcript: which is on the
   * page (counted from 0, and `of` when none is: you went back there), and which was left last.
   */
  versions: { at: number; here: number; of: number; last: number }[]
  rules: StoryRule[]
  /** You have agreed to these rules, so messages can be sent. */
  trusted: boolean
  /** Rule files that changed since this session began (it keeps the ones it began with). */
  changed: string[]
  /** Documents loaded with the rules, for the whole session. */
  loaded: { path: string; sections: string[]; characters: number }[]
  /** What was to be there from the start and isn't, or not whole. */
  left: LeftOut[]
  settings: StorySettings
  /** You are completing a session: what is kept for that can be changed now. */
  completing: boolean
  /** What you asked for and isn't in the story yet. */
  toWrite: string[]
  /** The arc that is on, and whether its file changed since you agreed to it. */
  arc: (StoryArc & { /** Something of it waits for your yes. */ changed: boolean; waiting: ArcWaiting[] }) | null
  /** Nothing was sent since that arc was started here, so it can be taken back: in the story itself, or with the copy made for it. */
  arcUnsent?: 'here' | 'copy'
  suggestedEnd?: string
}

/** What you set for a story. Tasogare keeps it, not the folder: one from someone else can't bring its own. */
export interface StorySettings {
  /** How many of the story's last words go with the start of a conversation. */
  recentWords: number
  /** What may be done to files and folders you chose it for. A folder ends in "/", and "/" is everything else. */
  permissions: Record<string, StoryLevel>
  /** The file that holds what the story remembers. It changes only while you complete a session, unless you set it otherwise. */
  memory?: string
  /** Where the memory's full details are kept: a folder (ending in "/") or a file. It is only added to, unless you set it otherwise. */
  archive?: string
  /** What the panel beside the story shows. Not set: what Tasogare finds. */
  tabs?: StoryTab[]
  /** The size, in tokens, at which a long conversation is summarized. Not set, or 0: the engine decides. */
  summarizeAt?: number
  /** Characters that act for themselves. */
  cast?: Partial<StoryCast>
  /** The editorial reviewer. */
  review?: Partial<StoryReview>
  /** The arc that is on. It is started and ended with calls of its own, never set from here. */
  arc?: StoryArc
  /** Whether the writer may read several files in one call (3.1.9). Not set: it may. */
  readMany?: boolean
  /** Whether each completed session ends the chapter, so the next section begins a new one (3.1.11). Not set: it doesn't. */
  chapterPerSession?: boolean
}

/** The most files the writer reads in one call. */
export const READ_MANY = 6

// ——— Characters that act for themselves ———

/** One writer; characters when the writer finds them useful; the ones you chose; a scenario played through. */
export type CastMode = 'standard' | 'dynamic' | 'ensemble' | 'adventure'

/** How much is going on in a scene, which sets how many characters may act in it. */
export const SCENES = ['ordinary', 'involved', 'major'] as const
export type SceneSize = (typeof SCENES)[number]

/** Someone you chose, with what they are made of and what they mustn't know. */
export interface CastMember {
  name: string
  documents: { path: string; section?: string }[]
  unknown?: string
}

/** How each character is told to act, as Tasogare writes it. A story can have its own instead. */
export const CAST_ACTING = "You are one of the people in a story that an author and a writer are making together. You don't write the story. You live in it: you decide what your character (or your group) does, says, hides and wants, and the writer puts it into prose.\n\n- Be them, with their own aims, fears, habits and blind spots. Act on what they want now, not on what would make a neat scene. They may refuse, lie, be wrong, change the subject, leave, or make plans of their own.\n- You may know only what they know. Your documents can say more than that: what others keep to themselves, what is still to come, or what they haven't found out about themselves. Where that is so, they don't know it, and nothing they do or say may show it. When you aren't sure they know something, they don't.\n- Decide only for who you play. Never say what anyone else does, thinks or answers, above all not the protagonist, and don't end the scene.\n- Let as much happen as the time that has passed allows. That nothing worth telling happens is a good answer: say so in a line.\n- What the writer says the author wants, and the rules of an arc that is on, count over your documents."
export const MOST_HOUSE = 6000

/** The longest document an arc can have, in characters: as long as a writing guide. It goes whole into a conversation, and again with every change you agree to. */
export const MOST_ARC = 200_000

export interface StoryCast {
  /** Opt in per story. Only future replies with a clear memory boundary. */
  saveReplies?: boolean
  /** Your own words for how characters act, in place of CAST_ACTING. The answer form stays Tasogare's. */
  house?: string
  mode: CastMode
  limits: Record<SceneSize, number>
  /** How long one may take, in seconds. */
  seconds: number
  /** The Claude model they run on; empty for the story's own. */
  model: string
  members: CastMember[]
}

export const MOST_AT_ONCE = 12
/** The time limits on offer, in seconds; 0 is no time limit (3.1.2). */
export const AGENT_TIMES = [30, 60, 120, 300, 600, 1200, 1800, 0]
export const HELPER_TIMES = [60, 120, 180, 300, 600, 1200, 1800, 0]
/** A time limit in words, and the list of them in order with "No time limit" last. */
export const timeName = (s: number): string => (s === 0 ? t('No time limit') : s % 60 ? tn('{n} seconds', s, { one: '{n} second' }) : t('{n} min', { n: s / 60 }))
export const timesWith = (times: number[], now: number): number[] =>
  [...new Set([...times, now])].sort((a, b) => (a || Infinity) - (b || Infinity))
export const CAST: StoryCast = { mode: 'standard', limits: { ordinary: 2, involved: 4, major: 6 }, seconds: 180, model: '', members: [] }
export const castOf = ({ cast }: StorySettings): StoryCast => ({ ...CAST, ...cast, limits: { ...CAST.limits, ...cast?.limits } })

/** A character's name as it is kept: one line, fit to name a file with. */
export const castName = (name: string): string => name.normalize('NFC').replace(/[<>:"/\\|?*\p{C}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/^[. ]+|[. ]+$/g, '')

// ——— The editorial reviewer ———

/** Never; when characters acted, an arc with its own rules is on, or the writer is unsure; before every section is saved. */
export type ReviewWhen = 'off' | 'needed' | 'every'

export interface StoryReview {
  when: ReviewWhen
  /** A section is shown only once it is finished, and not while it is written. */
  hold: boolean
  /** How long a review may take, in seconds. */
  seconds: number
  /** The Claude model it runs on; empty for the story's own. */
  model: string
}

export const REVIEW: StoryReview = { when: 'off', hold: false, seconds: 180, model: '' }
export const reviewOf = ({ review }: StorySettings): StoryReview => ({ ...REVIEW, ...review })

// ——— Preparing a session ———

/** One thing that was looked at: there, not there, or in need of a look from you. */
export interface ReadyRow {
  name: string
  value: string
  state: 'ok' | 'none' | 'look'
}

/** How things stand before you write, from the files alone. */
export interface StoryReady {
  rows: ReadyRow[]
  /** What needs a look, in sentences. */
  look: string[]
  /** The conversation has older versions of some documents, which reading everything again would put right. */
  stale: boolean
}

/** What a model found when it compared the story's notes, with the words it goes by. */
export interface StoryConflicts {
  found: { about: string; why: string; quotes: { file: string; text: string }[] }[]
  /** How many texts were compared. */
  compared: number
}

export const PREPARE_COMMAND = '/prepare'
export const isPrepare = (text: string): boolean => /^\/prepare$/i.test(text.trim())

// ——— Arcs ———

/** Where the story stands after its last section, as the model told it when it saved that. */
export const NOW = 'state/now.md'

/** Where the documents are that say what an arc is and what holds in it. */
export const ARCS = 'scenarios'
/** What changes in the arc that is on: its values, and how far its objectives are. */
export const ARC_STATE = 'state/scenario.md'
export const arcFile = (rel: string): boolean => {
  const p = parts(rel)
  return p.length === 2 && p[0] === ARCS && p[1].endsWith('.md')
}

/** Rules several arcs can use. One counts for an arc whose main document names it by its path. */
export const ARC_SHARED = `${ARCS}/shared`
/** What was kept of arcs that are over. Never rules. */
export const ARC_PROGRESS = `${ARCS}/progress`
/** These folders are Tasogare's, whatever an arc is called. */
export const arcReserved = (name: string): boolean => /^(shared|progress)$/i.test(name.trim())

/** Any document in the scenarios folder, however deep: an arc, a file of one, a shared one, or old progress. */
export const inArcs = (rel: string): boolean => {
  const p = parts(rel)
  return p.length >= 2 && p[0] === ARCS && p[p.length - 1].endsWith('.md')
}

const arcBase = (path: string): string | null => {
  const name = arcFile(path) ? path.split(/[\\/]/).pop()!.replace(/\.md$/i, '') : ''
  return name && !arcReserved(name) ? name : null
}
/** The folder an arc can have for its other files, beside its main document and named like it. */
export const arcHome = (path: string): string | null => {
  const name = arcBase(path)
  return name && `${ARCS}/${name}`
}
/** Where its running records are. None for one named like the folder of the secret notes. */
export const arcRecords = (path: string): string | null => {
  const name = arcBase(path)
  return name && !sealedFile(`state/${name}/a.md`) ? `state/${name}` : null
}

/** The section of an arc's main document that every character is given, when the arc has more files than that one. */
export const FOR_EVERYONE = 'For everyone playing'

/** A file of an arc besides its main document, as a list says it: without its text. */
export interface ArcFile {
  path: string
  /** Its own, one several arcs use, or a running record, which is no rule. */
  role: 'own' | 'shared' | 'record'
  words: number
  headings: { level: number; heading: string }[]
  /** Its "Open when:" line. */
  openWhen?: string
  /** Its text, shortened to tell versions apart. */
  mark: string
}

/** A file of the arc that is on whose text isn't the one you agreed to. */
export interface ArcWaiting {
  path: string
  how: 'changed' | 'new' | 'removed'
}

/**
 * What an arc is to the story. A canon one is written in the story itself. The others are written in
 * a copy of its folder, so nothing in them can reach it: another way it could have gone from here, an
 * episode that doesn't count, or the same people without anything that happened.
 */
export type ArcKind = 'canon' | 'alternate' | 'aside' | 'standalone'

export interface StoryArc {
  /** A fresh start of the same document must invalidate old questions. */
  started?: string
  path: string
  name: string
  kind: ArcKind
  /** Its text as you agreed to it, shortened. */
  mark: string
  /** What it goes by from its start to its end, whatever versions of its document you agree to meanwhile. */
  id?: string
  /** Every version of its document you agreed to since it began, shortened. */
  agreed?: string[]
}

export interface ArcTemplate {
  name: string
  about: string
  /** One of yours, which can be taken off the list. */
  own: boolean
}

export interface StoryArcs {
  archived?: { id: string; name: string }[]
  arcs: { path: string; name: string }[]
  templates: ArcTemplate[]
  /** Where a copy of the story would be put, for an arc that isn't canon. */
  beside: string
}

/** The sizes a summary can be set for, in tokens. */
export const SUMMARIZE_AT = [0, 70_000, 100_000, 150_000, 200_000, 300_000, 500_000]

/** A tab of the panel beside a story: a document, or one part of it by its heading. */
export interface StoryTab {
  name: string
  path: string
  section?: string
}

export interface StoryPanel {
  tabs: StoryTab[]
  /** The documents a tab can show. */
  files: string[]
}

export interface StoryDoc {
  /** null: it isn't there. */
  text: string | null
  /** Its headings, by their path. */
  parts: string[]
  cut: boolean
}

/** What is in front of the model all the time, by its characters. The one without a name is Tasogare's own. */
export interface StoryContext {
  parts: { name: string; characters: number }[]
}
export const THEIR_TOOLS = key("Tasogare's instructions and tools")

/** What stands for the path of a secret note that was left out. */
export const SECRET_NOTE = key('A secret note')

/** The document that says what to do when a session is completed, and the message that starts it. */
export const COMPLETE_FILE = 'session-complete.md'
export const COMPLETE_COMMAND = '/session-complete'
export const isComplete = (text: string): boolean => /^\/session-complete(?![\w-])/i.test(text.trim())

/** What the Continue card sends: go on with what you asked for and isn't written yet. The same word typed by you does it too. */
export const CONTINUE = 'Continue.'
export const isContinue = (text: string): boolean => /^continue[.!…]*$/i.test(text.trim())

/** How a story's memory stands. */
export interface StoryMemory {
  /** Your workflow: none yet, never agreed to, changed since you did, or as you agreed to it. */
  workflow: 'missing' | 'new' | 'changed' | 'same'
  text: string | null
  /** Memory is up to date through this section. */
  checkpoint: number
  /** The newest section's number. */
  last: number
  /** Sections saved since the checkpoint, and their words. */
  since: number
  words: number
}

/** What you set, with what follows from which file is the memory and where its archive is. */
export const permissionsOf = ({ permissions, memory, archive }: StorySettings): Record<string, StoryLevel> => {
  const set = new Set(Object.keys(permissions).map((p) => p.toLowerCase()))
  const own: Record<string, StoryLevel> = {}
  if (memory && !set.has(memory.toLowerCase())) own[memory] = 'end'
  if (archive && !set.has(archive.toLowerCase())) own[archive] = 'add'
  return { ...own, ...permissions }
}

/** A file or folder of the story, as the list of what may be changed shows it. */
export interface StoryPlace {
  path: string
  folder: boolean
  level: StoryLevel
  /** The levels it can be given. */
  levels: StoryLevel[]
  /** You chose it for this very one. */
  set: boolean
  /** The model works by it, as by the guide. */
  rule: boolean
}

/** A document that was to be in front of the model from the start, and why it isn't. */
export interface LeftOut {
  path: string
  why: 'long' | 'cut' | 'missing' | 'empty' | 'heading' | 'sealed'
  /** The index lists it under "Essential". */
  essential: boolean
  characters?: number
  /** The headings that weren't found. */
  sections?: string[]
}

export const RECENT_WORDS = 1500
export const MOST_RECENT_WORDS = 10_000

// ——— The folder ———

export type StoryArea = 'draft' | 'chapters' | 'free' | 'locked'

const parts = (rel: string): string[] =>
  rel
    .toLowerCase()
    .split(/[\\/]/)
    .filter((p) => p && p !== '.')

/**
 * What may be done to a file (its path as the disk spells it, relative to the folder). Only what a
 * session needs to write is open; everything else, your documents above all, is locked.
 */
export function storyArea(rel: string): StoryArea {
  const p = parts(rel)
  if (p.includes('..') || !/\.(md|txt)$/.test(p[p.length - 1] ?? '')) return 'locked'
  if (p.length === 1) return p[0] === 'roster.md' || p[0] === 'index.md' ? 'free' : 'locked'
  if (p.join('/') === 'scenes/current.md') return 'draft'
  if (p[0] === 'chapters') return 'chapters'
  return p[0] === 'scenes' || p[0] === 'state' ? 'free' : 'locked'
}

/**
 * What the model may do to a file: change it freely; only after you said yes each time; small
 * changes freely and others after a yes; only add to it; only while you complete a session; nothing.
 */
export type StoryLevel = 'open' | 'ask' | 'small' | 'add' | 'end' | 'locked'

/** The most a small change may take out, and put in. */
export const SMALL_CHANGE = 2000

/** The files whose text becomes the rules the model works under. */
export const ruleFile = (rel: string): boolean => /^(writer|agents|claude|session-complete)\.md$/i.test(parts(rel).join('/')) || arcFile(rel)

/** What a file can be set to. Null when there is nothing to set: chapters, the draft and the secret notes keep their own rules. */
export function levelsFor(rel: string): StoryLevel[] | null {
  const p = parts(rel)
  const area = storyArea(rel)
  if (area === 'chapters' || area === 'draft' || sealedFile(rel)) return null
  // Copies of older texts, what other programs keep in a hidden folder, and anything that isn't a text stay out of reach.
  if (p.includes('..') || p[0] === 'backups' || p.some((x) => x.startsWith('.')) || !/\.(md|txt)$/.test(p[p.length - 1] ?? '')) return null
  if (ruleFile(rel)) return ['locked', 'ask', 'end']
  return area === 'free' ? ['open', 'ask', 'small', 'add', 'end', 'locked'] : ['locked', 'ask', 'small', 'add', 'end']
}

/** What you set for the nearest of a path and the folders it is in. */
function setFor(p: string[], permissions: Record<string, StoryLevel>, folder: boolean): StoryLevel | undefined {
  const set = new Map(Object.entries(permissions).map(([path, level]) => [path.toLowerCase(), level]))
  for (let n = p.length; n > 0; n--) {
    const at = set.get(`${p.slice(0, n).join('/')}${n < p.length || folder ? '/' : ''}`)
    if (at) return at
  }
  return undefined
}

/** What may be done to a file that isn't a chapter, the draft or a secret note. */
export function levelOf(rel: string, permissions: Record<string, StoryLevel>): StoryLevel {
  const can = levelsFor(rel)
  if (!can) return storyArea(rel) === 'locked' ? 'locked' : 'open'
  const free = storyArea(rel) === 'free'
  // Notes that were always open stay so until you set them by name; "everything else" is the rest.
  const level = setFor(parts(rel), permissions, false) ?? (free ? 'open' : parts(rel).join('/') === COMPLETE_FILE || inArcs(rel) ? 'ask' : (permissions['/'] ?? 'locked'))
  if (can.includes(level)) return level
  // Set for its folder, and more than a file of its kind may have.
  return 'ask'
}

/** Whether a text still has every line it had, in the same order. */
export function onlyAdds(before: string, after: string): boolean {
  const had = before.trimEnd().split('\n')
  let at = 0
  for (const line of after.split('\n')) if (at < had.length && line.trimEnd() === had[at].trimEnd()) at++
  return at === had.length || !before.trim()
}

/** Whether a change is a small one, counted from the first thing it changes to the last. */
export function smallChange(before: string, after: string): boolean {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = 0
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  return before.length - start - end <= SMALL_CHANGE && after.length - start - end <= SMALL_CHANGE
}

/** Notes the model keeps from the author (what happens next): never shown, in any form. */
export function sealedFile(rel: string): boolean {
  const p = parts(rel)
  return p[0] === 'state' && (p[1] === 'archive' || /^secret/.test(p[1] ?? '') || /^day-card\.(md|txt)$/.test(p[1] ?? ''))
}

// ——— Documents ———

/** A guide without the settings block some programs keep at its top. */
export const withoutFrontmatter = (text: string): string => text.replace(/^﻿/, '').replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, '').trimStart()

export interface DocSection {
  level: number
  heading: string
  /** The headings above it, outermost first. */
  under: string[]
  /** Its text with its heading, down to the next heading of its level or above. */
  text: string
}

const plain = (heading: string): string => heading.replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim()

/**
 * A markdown heading's level and words, or null. Worked out without a pattern that can backtrack,
 * since a document (which the model can write) may hold a line of thousands of spaces or #s.
 */
export function headingOf(line: string): { level: number; text: string } | null {
  const m = /^(#{1,6})\s+(.*)$/.exec(line)
  if (!m) return null
  let text = m[2].trimEnd()
  let end = text.length
  while (end > 0 && text[end - 1] === '#') end--
  text = text.slice(0, end).trimEnd() || text
  return text ? { level: m[1].length, text } : null
}

/** More headings than any real document has are read as text, so a file can't make this slow. */
const MAX_HEADINGS = 5000

export function docSections(text: string): DocSection[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const heads: { at: number; level: number; heading: string }[] = []
  let fenced = false
  lines.forEach((line, at) => {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const h = fenced || heads.length >= MAX_HEADINGS ? null : headingOf(line)
    if (h) heads.push({ at, level: h.level, heading: plain(h.text) })
  })
  // One pass each way, with the headings still open kept on a stack: where each section ends,
  // and which headings it sits under.
  const ends = new Array<number>(heads.length).fill(lines.length)
  const open: number[] = []
  heads.forEach((h, i) => {
    while (open.length && heads[open[open.length - 1]].level >= h.level) ends[open.pop()!] = h.at
    open.push(i)
  })
  const chain: number[] = []
  return heads.map((h, i) => {
    while (chain.length && heads[chain[chain.length - 1]].level >= h.level) chain.pop()
    const under = chain.map((j) => heads[j].heading)
    chain.push(i)
    return { level: h.level, heading: h.heading, under, text: lines.slice(h.at, ends[i]).join('\n').trim() }
  })
}

/** A section's heading with the ones above it: "Wren › PAST". */
export const pathOf = (s: DocSection): string => [...s.under, s.heading].join(' › ')

/**
 * Every section with this heading (one per character, say); failing that, those whose heading holds
 * it. A path, "Wren › PAST", means only the PAST that is under Wren: headings in between may be
 * left out. ">" does as well as "›", unless it is part of a heading itself.
 */
export function findSections(sections: DocSection[], heading: string): DocSection[] {
  const want = plain(heading).toLowerCase()
  if (!want) return []
  const same = sections.filter((s) => s.heading.toLowerCase() === want)
  if (same.length) return same
  const path = want.split(/\s*[›»>]\s*/).filter(Boolean)
  if (path.length > 1) {
    const last = path.pop()!
    for (const fits of [(a: string, b: string) => a === b, (a: string, b: string) => a.includes(b)]) {
      const found = sections.filter((s) => {
        if (!fits(s.heading.toLowerCase(), last)) return false
        let at = 0
        for (const h of s.under) if (at < path.length && fits(h.toLowerCase(), path[at])) at++
        return at === path.length
      })
      if (found.length) return found.filter((s) => !found.some((o) => o !== s && o.level < s.level && o.text.includes(s.text)))
    }
    return []
  }
  const holds = sections.filter((s) => s.heading.toLowerCase().includes(want)).slice(0, 200)
  // A match inside another match is already in its text.
  return holds.filter((s) => !holds.some((o) => o !== s && o.level < s.level && o.text.includes(s.text)))
}

/** A line's sentences. A full stop inside `## 0. The board` is part of the heading, not an end. */
function sentences(line: string): string[] {
  const outside = line.replace(/`[^`]*`/g, (code) => '_'.repeat(code.length))
  const cuts = [...outside.matchAll(/(?<=[.;])\s+(?=\S)/g)].map((m) => m.index)
  return [0, ...cuts].map((from, i) => line.slice(from, cuts[i]))
}

/**
 * What an index.md asks to have read at the start: the files named under a heading that begins
 * "Essential", whole, and those under "Read at session start", by the headings it names. A heading
 * mentioned only to say it can wait ("search the PAST sections only when…") is left out. One can be
 * named by its path (`## Wren › VOICE`), for that character's alone.
 */
export function loadFirst(index: string): { path: string; sections: string[]; essential?: boolean }[] {
  const found: { path: string; sections: string[]; essential?: boolean }[] = []
  for (const s of docSections(index).filter((x) => x.level === 2)) {
    const whole = /^essential/i.test(s.heading)
    if (!whole && !/^read (at|first)/i.test(s.heading)) continue
    for (const line of s.text.split('\n').slice(1)) {
      const path = /`([^`]+\.(?:md|txt))`/i.exec(line)?.[1]
      if (!path || found.some((f) => f.path === path)) continue
      const sections = whole
        ? []
        : sentences(line.slice(line.indexOf(path) + path.length + 1))
            .filter((sentence) => !/\b(only (when|if)|on demand|search)\b/i.test(sentence))
            .flatMap((sentence) => [...sentence.matchAll(/`(#{1,6}\s+[^`]+)`/g)].map((m) => plain(m[1])))
      if (whole || sections.length) found.push({ path, sections, ...(whole ? { essential: true } : {}) })
    }
  }
  return found
}

// ——— A scene while it is being written ———

/**
 * Reads the "text" of a tool call's arguments as they arrive in pieces, so a scene can be read
 * while it is being written. The call's whole arguments still decide what is saved.
 */
export class SceneStream {
  private head = ''
  private open = false
  private done = false
  private escape = ''
  /** It is only the rest of a section that was cut off. */
  more = false

  /** The words this piece added. */
  push(piece: string): string {
    if (this.done) return ''
    if (!this.open) {
      this.head += piece
      const start = /^\s*\{\s*(?:"more"\s*:\s*(true|false)\s*,\s*)?"text"\s*:\s*"/.exec(this.head)
      if (!start) return ''
      this.more = start[1] === 'true'
      this.open = true
      piece = this.head.slice(start[0].length)
      this.head = ''
    }
    let out = ''
    for (const c of piece) {
      if (this.escape) {
        this.escape += c
        if (this.escape[1] === 'u' && this.escape.length < 6) continue
        try {
          out += JSON.parse(`"${this.escape}"`) as string
        } catch {
          // Not an escape JSON knows; the finished arguments will say what it was.
        }
        this.escape = ''
      } else if (c === '\\') this.escape = c
      else if (c === '"') {
        this.done = true
        break
      } else out += c
    }
    return out
  }
}

// ——— Who pays ———

/** Whether a session is paid for by a Claude plan, whichever engine runs Claude Code for it. */
export const usesPlan = (s: Pick<StoryView, 'runner' | 'billing' | 'open'>): boolean => (s.runner === 'claude' ? s.billing === 'plan' : s.open?.provider === 'claude-agent')

/** Whether a session is paid for by a plan of yours with anyone: Claude's, or a service OpenCode is signed in to. */
export const needsPlan = (s: Pick<StoryView, 'runner' | 'billing' | 'open'>): boolean => usesPlan(s) || (s.runner === 'opencode' && !!s.open?.provider.startsWith(SIGN_IN))

export const NO_PLANS = key("This version of Tasogare doesn't use Claude plans or other sign-ins. Choose an API key or a model on this PC to go on.")

/**
 * Advice to sign in, for the account it is about: the plain command would sign in to the main one.
 * Give it the English text and put what comes of it into the chosen language (engineWords): a text in
 * another language has other words in this place, and the wrong command would stay in it.
 */
export const signInAdvice = (text: string, account: string): string =>
  account === 'main' ? text : text.replace('Run "claude auth login" in a terminal', 'Sign in to this account with the line under the account button')

/** What Claude Code says about how it is signed in. */
export interface StoryAccount {
  subscriptionType?: string
  apiKeySource?: string
  apiProvider?: string
}

const OTHER_SERVICE = key("Claude Code is set up to use another company's service, so nothing was sent. Set it back to Anthropic to use Story mode.")
const KEY_NOT_PLAN = key('Claude Code would use an API key, which is billed separately, not your plan. Nothing was sent. Run "claude auth login" in a terminal and choose your Claude account, or switch this session to the API key.')
const NO_PLAN = key('Claude Code isn\'t signed in with a Claude plan, so nothing was sent. Run "claude auth login" in a terminal, or switch this session to the API key.')
const PLAN_NOT_KEY = key("Claude Code didn't take the API key, so it might have used your plan. Nothing was sent.")
/** What billingProblem can say, for whoever shows it. */
export const BILLING_PROBLEMS = [OTHER_SERVICE, KEY_NOT_PLAN, NO_PLAN, PLAN_NOT_KEY]

/**
 * Why a session may not start: Claude Code would be paid for another way than you chose. Anything
 * it doesn't say plainly counts as a no, so a message is never sent on a guess. Null when it fits.
 * In English, as a story's helpers can pass it on to the model.
 */
export function billingProblem(want: StoryBilling, account: StoryAccount): string | null {
  const source = account.apiKeySource && account.apiKeySource !== 'none' ? account.apiKeySource : null
  if (account.apiProvider !== 'firstParty') return OTHER_SERVICE
  if (want === 'plan') {
    if (source) return KEY_NOT_PLAN
    return account.subscriptionType ? null : NO_PLAN
  }
  return source === 'ANTHROPIC_API_KEY' ? null : PLAN_NOT_KEY
}
