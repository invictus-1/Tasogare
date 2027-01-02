import { BrowserWindow, dialog } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, parse, resolve, sep } from 'node:path'
import { app } from 'electron'
import type { Attachment, DraftItem, DraftResult } from '@shared/types'
import { lineDiff, secretFile, stripHidden, type CodeEntry, type CodeEvent, type CodeFile, type CodeMode, type CodePending, type CodeResponse, type CodeSessionSummary, type CodeSessionView, type TurnUse, type CodeTask } from '@shared/code'
import { CHAT_DRAFT } from '@shared/attachments'
import { getConversation, kvDelete, kvGet, kvSet } from '../db'
import { getDefaults } from '../chat'
import { getApiKey, getProvider, modelOptions } from '../providers'
import { describeAnthropicError } from '../providers/anthropic'
import { isLocal } from '../providers/openai'
import { caughtUp as readAll, CUT, cutNote, GIVEN_BACK, giveBack, handOver, pressing, ready, takeNext, takePressing, type Waiting } from './between'
import { costOf } from '@shared/pricing'
import { confirmDraft, fileNote, filesBack, fileText, forgetFiles, keepDraftFiles, keepFiles, keptBlocks, withFiles } from './attached'
import { stopEngines } from './claudeCode'
import { beginCoder, coderView, missed, runCoder, setCoder, type CoderChoices, type CoderState } from './coder'
import { askAside, forgetEngine, onThisPc, setEngine, type EngineChoices, type EngineState, type SessionHost } from './engine'
import { commandGate, deleteGate, editGate, keyInView, secretGate, type Ask } from './gate'
import { step, withoutThinking, type Block, type Msg, type ToolCall, type ToolDef, stillToRun } from './llm'
import { onOpenCode } from './openCodeSetup'
import { foldersNote, PROMPT_VERSION, projectNotes, readInstructions, systemPrompt } from './prompt'
import { isComplete, isContinue, reviewOf, type ArcFile, type ArcKind, type StoryConflicts, type StoryReady, type StoryArcs, type StoryContext, type StoryDoc, type StoryMemory, type StoryPanel, type StoryPlace, type StorySettings } from '@shared/story'
import { usageStart } from './turnUse'
import { restoreReview } from './restoreReview'
import { design, editAgent, proposedAgent } from './storyAgents'
import type { AgentAction, AgentBook } from '@shared/story'
import { acceptWaiting, agreeGone, arcFilesOf, arcFileText, arcIdentity, arcWaiting, archiveArc, archivedArcs, restoreArc, draftArc, saveArcDocument, arcsOf, arcText, besideOf, checkArc, copyStory, dropTemplate, endArc, keepTemplate, makeArc, startArc, templates } from './storyArcs'
import { framed, setStorySettings, storyPlaces, storySettings } from './storyFolder'
import { contradictions, readiness } from './storyReady'
import { agreeToWorkflow, cannotComplete, markMemory, memoryView } from './storyMemory'
import { openOf, setOpen } from './storyOpen'
import { contextParts, panelDoc, storyPanel, watchFolder } from './storyPanel'
import { inTurn, STORY_TOOLS } from './storyTools'
import { arcStarted, arcUnsent, saysArcStarted, beginStory, forgetStory, renewStory, restartStory, runStory, setStory, storyPrompt, storyView, trustStory, type StoryState } from './story'
import { findTimes } from './sentTimes'
import { agentsKey } from './storyAgents'
import { forgetCopy } from './storyArcs'
import { beginAt, copyBefore, keepAsVersion, tryable, type Trial } from './trial'
import { bringBack, forgetTakes, joinFork, keepNewer, leaveFork, setAside, type Fork } from './takes'
import { keep, whileWriting } from '../unkept'
import * as ws from './workspace'
import { noteModel } from '../providers/failures'
import { changeWords, engineError, engineWords, folderWords } from '@shared/codeWords'
import { list, t } from '@shared/words'

// The Code tab's agent. A session is a folder (and any you add), a model and a transcript. The agent works in
// steps: it answers, may call tools, gets their results, and goes on until it has nothing left
// to call. Reading is free; anything that changes files or runs a command waits for your
// approval (edits can be let through for a session; commands that can delete or overwrite never
// can), and every change is snapshotted first so it can be undone.
//
// What the agent reads is never trusted: a file, a page or a command's output can be written to
// give it orders. So the rules it works under say that only your messages are instructions, and
// the things that would let such text do harm stay with you whatever the mode: files that tools
// run by themselves, files that hold keys, and commands, which are shown exactly as they will run.

const MAX_STEPS = 40
/** Before words of yours that come with a step and can't wait. */
const AT_ONCE = "<note>\nThe user wrote this while you were working, and it can't wait: answer it in a line or two before your next call, then go on with what you were doing unless it changes that.\n</note>"

export interface Stored {
  id: string
  title: string
  folder: string
  /** Folders you added to the session, each by its real path. */
  folders?: string[]
  providerId: string
  modelId: string
  mode: CodeMode
  allowed: string[]
  system: string
  messages: Msg[]
  entries: CodeEntry[]
  snapshots: { n: number; label: string; undone: boolean; /** What each file held right after it (a hash), in a story. */ after?: Record<string, string>; /** Tasogare's own bookkeeping: it goes back with the change before it, not by a step of its own. */ quiet?: boolean; /** The same, but it led to the change after it, and goes back with that one. */ led?: boolean }[]
  /** What you wrote while it worked and it hasn't been given yet (between.ts). */
  between?: Waiting[]
  handed?: Waiting[]
  /** Things to tell the model with your next message (an undo, say). */
  notes: string[]
  tokens: { input: number; output: number; cacheRead: number }
  error: string | null
  createdAt: number
  updatedAt: number
  /** The agent's own task list (update_tasks). */
  tasks?: CodeTask[]
  /** The project's instructions file, as last sent to the model. */
  instructions?: { file: string; hash: string } | null
  /** Web search and fetch (Claude only). */
  web?: boolean
  /** The added folders Tasogare's own agent was last told of. */
  toldFolders?: string[]
  /** The mode the last message went with, so a change is told to the model once. */
  lastMode?: CodeMode
  /** The last turn ended with a plan, in plan mode. */
  planFinished?: boolean
  /** The rules the system prompt was written under (PROMPT_VERSION). */
  promptVersion?: number
  /** Files that hold keys which you let the agent read. */
  secretsRead?: string[]
  /** How many edits have gone through without asking. */
  unseen?: number
  /** For each always-allowed command, how many unasked edits there were when you last saw it. */
  allowedSeen?: Record<string, number>
  /** Story mode (story.ts): what such a session keeps besides. */
  story?: StoryState
  /** A story's messages that have several versions, and the names of all that are set aside (takes.ts). */
  forks?: Fork[]
  takes?: string[]
  /** The highest number a snapshot of it has had. */
  lastSnapshot?: number
  /** One of a story's messages tried with another model, in a copy of it (trial.ts). */
  trial?: Trial
  /** A coding session that is, or was, run by an engine instead (coder.ts). */
  coder?: CoderState
  /** How much of the transcript Tasogare's own agent has seen, once an engine has been at work too. */
  ownSeen?: number
}

interface Live {
  controller: AbortController
  pending: { request: CodePending; resolve: (r: CodeResponse, answered?: boolean) => void } | null
  /** The model thinks or writes, and no tool runs: a message you want read at once can cut in here. */
  thinks?: boolean
  /** You pressed Stop. */
  stopped?: boolean
}

const live = new Map<string, Live>()
/** Sessions whose files are being put back this moment. */
const moving = new Set<string>()
const key = (id: string): string => `code.session.${id}`

const TOOLS: ToolDef[] = [
  {
    name: 'list_files',
    description: 'List the files and folders under a path in the project (folders first). Big generated folders like node_modules are shown but not opened.',
    input_schema: { type: 'object', properties: { path: { type: 'string', description: 'Folder, relative to the project. Default ".".' }, depth: { type: 'integer', description: 'How many levels to open, 1–4. Default 2.' } } }
  },
  {
    name: 'read_file',
    description: 'Read a text file, with line numbers. Long files come in pages: use offset to read on.',
    input_schema: { type: 'object', properties: { path: { type: 'string' }, offset: { type: 'integer', description: 'First line to read (1-based).' }, limit: { type: 'integer', description: 'How many lines. Default 2000.' } }, required: ['path'] }
  },
  {
    name: 'search_files',
    description: 'Search file contents with a regular expression (case-insensitive). Returns file:line: text, up to 200 matches.',
    input_schema: { type: 'object', properties: { pattern: { type: 'string' }, path: { type: 'string', description: 'Folder to search in. Default ".".' }, glob: { type: 'string', description: 'Only file names matching this, like "*.ts".' } }, required: ['pattern'] }
  },
  {
    name: 'edit_file',
    description: 'Replace exact text in a file. old_text must appear exactly once (copy it from read_file, without the line numbers), unless replace_all is true. The user sees the diff and approves it.',
    input_schema: { type: 'object', properties: { path: { type: 'string' }, old_text: { type: 'string' }, new_text: { type: 'string' }, replace_all: { type: 'boolean' } }, required: ['path', 'old_text', 'new_text'] }
  },
  {
    name: 'write_file',
    description: 'Create a file, or replace a whole file. Prefer edit_file for changes to an existing file. The user sees the diff and approves it.',
    input_schema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] }
  },
  {
    name: 'delete_file',
    description: 'Move one file to the Recycle Bin. The user approves it, and it can be undone.',
    input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }
  },
  {
    name: 'run_command',
    description: 'Run one PowerShell command in the project folder (Windows) and get its exit code and output. The user approves each command. Use it for builds, tests and git; avoid commands that delete or overwrite files.',
    input_schema: { type: 'object', properties: { command: { type: 'string' }, timeout_seconds: { type: 'integer', description: 'Default 120, at most 600.' } }, required: ['command'] }
  },
  {
    name: 'update_tasks',
    description:
      'Keep your task list for this request, shown to the user above the message box. Send the whole list each time: the steps you plan, with the one you are on as doing and finished ones as done. Use it for work of three steps or more.',
    input_schema: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          items: { type: 'object', properties: { title: { type: 'string' }, status: { type: 'string', enum: ['pending', 'doing', 'done'] } }, required: ['title', 'status'] }
        }
      },
      required: ['tasks']
    }
  },
  {
    name: 'ask_user',
    description: "Ask the user a question and wait for the answer. Use it whenever you're unsure what they want, before doing something they might not expect.",
    input_schema: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, description: 'Up to 5 suggested answers.' } }, required: ['question'] }
  }
]

/** Why a folder is more than an agent should be handed, or null. */
/** In English, as what comes of it can be kept with the session (codeWords.ts). */
function folderProblem(folder: string): string | null {
  let at: string
  try {
    at = ws.real(folder)
  } catch {
    return "That folder doesn't exist."
  }
  const known = (p: string | undefined): string | null => {
    if (!p) return null
    try {
      return ws.real(p)
    } catch {
      return p
    }
  }
  const ended = (p: string): string => (p.endsWith(sep) ? p : p + sep).toLowerCase()
  const here = ended(at)
  /** The folder is this place, or somewhere inside it. */
  const within = (p: string | null): boolean => !!p && here.startsWith(ended(p))
  /** The folder is this place, or has it somewhere inside. */
  const holds = (p: string | null): boolean => !!p && ended(p).startsWith(here)
  const path = (name: Parameters<typeof app.getPath>[0]): string | null => {
    try {
      return known(app.getPath(name))
    } catch {
      return null
    }
  }
  const all = 'The agent can read everything in the folder it works in.'
  if (ended(parse(at).root) === here) return `Choose a project folder rather than a whole drive. ${all}`
  const home = known(homedir())
  if (holds(home)) return `Choose a project folder rather than your whole user folder. ${all}`
  for (const name of ['desktop', 'documents', 'downloads'] as const) {
    const place = path(name)
    if (place && ended(place) === here) return `Choose a folder inside ${basename(place)} rather than ${basename(place)} itself. ${all}`
  }
  // Git acts on what is in there by itself, so the agent changes nothing in it wherever it is opened.
  if (at.toLowerCase().split(sep).includes('.git')) return "That is where git keeps a project's history, so the agent doesn't work there."
  if ([process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData].some((p) => within(known(p))))
    return "That folder belongs to Windows or to installed programs, so the agent doesn't work there."
  const data = path('userData')
  if (within(data) || holds(data)) return "That is where Tasogare keeps its own data, keys included, so the agent doesn't work there."
  if (holds(path('appData')) || holds(known(process.env.LOCALAPPDATA))) return "That is where programs keep their settings and sign-ins, so the agent doesn't work there."
  // Claude Code's own folders: `.claude`, and one per further account (claudeAccounts.ts).
  const signIns = home && here.startsWith(ended(home)) && /^\.claude(-[^\\/]*)?[\\/]/.test(here.slice(ended(home).length))
  if (signIns || (home && ['.ssh', '.aws', '.azure', '.gnupg', '.kube', '.docker'].some((name) => within(join(home, name))))) return "That folder holds keys and sign-ins, so the agent doesn't work there."
  return null
}

// One object per session, shared by the running agent and everything you do meanwhile (changing
// the mode, answering), so neither saves over the other.
const sessions = new Map<string, Stored>()

function load(id: string): Stored {
  const cached = sessions.get(id)
  if (cached) return cached
  const s = kvGet<Stored>(key(id))
  if (!s) throw new Error(t('That code session no longer exists.'))
  // Tasogare was closed in the middle of a reply.
  handBack(s)
  sessions.set(id, s)
  return s
}

function save(s: Stored): void {
  s.updatedAt = Date.now()
  // Out of line only once it is stored: one the disk didn't take is tried again.
  unsaved.add(s.id)
  keep(`code:${s.id}`, () => {
    if (!unsaved.has(s.id)) return
    kvSet(key(s.id), s)
    // One in the trash stays there: what it still writes (a step that was under way) doesn't bring it back.
    const list = kvGet<string[]>('code.sessions') ?? []
    if (!binned().some((b) => b.id === s.id) && list[0] !== s.id) kvSet('code.sessions', [s.id, ...list.filter((x) => x !== s.id)])
    unsaved.delete(s.id)
  })
}

/** Deleted sessions, newest first: kept whole until restored or deleted for good, like deleted chats. */
const binned = (): { id: string; deletedAt: number }[] => kvGet<{ id: string; deletedAt: number }[]>('code.trash') ?? []

// While a session runs, a long one would be written whole at every step; it is written at most
// once a second instead, and at once when it ends or Tasogare closes. What is in memory is used meanwhile.
const unsaved = new Set<string>()
let saveTimer: ReturnType<typeof setTimeout> | null = null
function saveSoon(s: Stored): void {
  unsaved.add(s.id)
  saveTimer ??= setTimeout(flushSaves, 1000)
}
function flushSaves(): void {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  for (const id of [...unsaved]) {
    const s = sessions.get(id)
    // By itself: one that can't be stored doesn't hold back the others.
    if (s) save(s)
    else unsaved.delete(id)
  }
}

whileWriting(flushSaves)

function emit(event: CodeEvent): void {
  for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send('twilight:code', event)
}

onOpenCode(() => emit({ kind: 'opencode' }))

export function view(s: Stored): CodeSessionView {
  const l = live.get(s.id)
  return {
    id: s.id,
    title: s.title,
    folder: s.folder,
    folders: s.folders ?? [],
    providerId: s.providerId,
    modelId: s.modelId,
    mode: s.mode,
    entries: s.entries,
    pending: l?.pending?.request ?? null,
    restoreReview: s.story ? restoreReview(s.id) : undefined,
    running: !!l,
    between: (s.between ?? []).map((w) => ({ ...w, later: !!l && (!!s.coder?.on || !ready(s).includes(w)) })),
    undoable: s.snapshots.filter((x) => !x.undone && !x.quiet).map(({ n, label }) => ({ n, label: changeWords(label) })),
    allowed: s.allowed,
    error: s.error,
    tokens: s.tokens,
    tasks: s.tasks ?? [],
    instructions: (s.coder?.on ? (s.coder.instructions ?? s.instructions) : s.instructions)?.file ?? null,
    web: !!s.web,
    webAvailable: !!s.coder?.on || providerKind(s.providerId) === 'anthropic',
    planReady: !!s.planFinished && s.mode === 'plan' && !l,
    story: storyView(s),
    trial: s.trial ?? null,
    engine: coderView(s)
  }
}

const providerKind = (id: string): string | null => {
  try {
    return getProvider(id).kind
  } catch {
    return null
  }
}

const push = (s: Stored): void => {
  if (live.has(s.id)) saveSoon(s)
  else save(s)
  emit({ kind: 'view', view: view(s) })
}

export function listSessions(): CodeSessionSummary[] {
  return (kvGet<string[]>('code.sessions') ?? []).flatMap((id) => {
    const s = sessions.get(id) ?? kvGet<Stored>(key(id))
    if (!s) return []
    const l = live.get(id)
    return [{ id, title: s.title, folder: s.folder, updatedAt: s.updatedAt, story: !!s.story, running: !!l, waiting: !!l?.pending }]
  })
}

export function openSession(id: string): CodeSessionView {
  const as = view(load(id))
  return { ...as, ...posing.get(id)?.(as) }
}

/** Sessions whose older messages have been looked at since Tasogare started. */
const caughtUp = new Set<string>()

/**
 * Gives messages from before 2.2 what newer ones have: when they were sent, and an id for each reply,
 * so it can be bookmarked and read aloud. Looked for once, when you open the session; it isn't a
 * change of yours, so the session keeps its place in the list.
 */
export async function catchUp(id: string): Promise<void> {
  if (caughtUp.has(id)) return
  caughtUp.add(id)
  const s = load(id)
  const bare = s.entries.filter((e) => e.kind === 'assistant' && !e.id)
  for (const e of bare) if (e.kind === 'assistant') e.id = randomUUID()
  const found = await findTimes(s).catch(() => false)
  // Deleted meanwhile: nothing is written back.
  if ((!bare.length && !found) || sessions.get(id) !== s) return
  if (live.has(id)) saveSoon(s)
  else kvSet(key(id), s)
}

/** A new session in a folder (chosen with a dialog when none is given); null if cancelled. */
export async function newSession(win: BrowserWindow | null, folder?: string, story = false): Promise<CodeSessionView | null> {
  let chosen = folder
  if (!chosen) {
    const options: Electron.OpenDialogOptions = { title: story ? t('Choose the folder your story is in') : t('Choose the project folder'), properties: ['openDirectory'] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    chosen = result.filePaths[0]
  }
  if (!existsSync(chosen)) throw new Error(t("That folder doesn't exist."))
  const problem = folderProblem(chosen)
  if (problem) throw new Error(folderWords(problem))
  const defaults = getDefaults()
  const id = randomUUID()
  const instructions = story ? null : readInstructions(chosen)
  const s: Stored = {
    id,
    title: basename(chosen),
    folder: chosen,
    providerId: defaults.providerId,
    modelId: defaults.modelId,
    mode: 'ask',
    allowed: [],
    system: story ? '' : systemPrompt(chosen, instructions),
    instructions: instructions && { file: instructions.file, hash: instructions.hash },
    promptVersion: PROMPT_VERSION,
    tasks: [],
    messages: [],
    entries: [],
    snapshots: [],
    notes: [],
    tokens: { input: 0, output: 0, cacheRead: 0 },
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...(story ? { story: await beginStory(id, chosen) } : { coder: beginCoder() })
  }
  sessions.set(s.id, s)
  save(s)
  emit({ kind: 'list' })
  return view(s)
}

export function setOptions(id: string, patch: { mode?: CodeMode; providerId?: string; modelId?: string; web?: boolean }): CodeSessionView {
  const s = load(id)
  if (patch.mode) s.mode = patch.mode
  if (patch.web !== undefined) s.web = patch.web
  if (patch.providerId && patch.modelId) {
    s.providerId = patch.providerId
    s.modelId = patch.modelId
  }
  push(s)
  return view(s)
}

const idle = (id: string): Stored => {
  const s = load(id)
  if (live.has(id) || moving.has(id)) throw new Error(t('Stop the reply first, or wait for it.'))
  return s
}

/** Nothing else may happen in a session while its files change places. */
async function moved<T>(s: Stored, work: () => Promise<T>): Promise<T> {
  moving.add(s.id)
  const before = restoreReview(s.id)
  try {
    return await work()
  } catch (error) {
    if (restoreReview(s.id) !== before && sessions.get(s.id) === s) emit({ kind: 'view', view: view(s) })
    throw error
  } finally {
    moving.delete(s.id)
  }
}

const MOST_FOLDERS = 10

/** Lets a coding session work in another folder too (chosen with a dialog when none is given); null if cancelled. */
export async function addFolder(win: BrowserWindow | null, id: string, folder?: string): Promise<CodeSessionView | null> {
  let chosen = folder
  if (!chosen) {
    const options: Electron.OpenDialogOptions = { title: t('Choose a folder to add to this session'), properties: ['openDirectory'] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    chosen = result.filePaths[0]
  }
  const s = idle(id)
  if (s.story) throw new Error(t('A story keeps to its own folder. Attach a file instead to show it something from elsewhere.'))
  const problem = folderProblem(chosen)
  if (problem) throw new Error(folderWords(problem))
  if (!(await fs.stat(chosen)).isDirectory()) throw new Error(t("That isn't a folder."))
  const at = ws.real(chosen)
  const under = (inner: string, outer: string): boolean => `${inner}${sep}`.toLowerCase().startsWith(`${outer.replace(/\\$/, '')}${sep}`.toLowerCase())
  const have = s.folders ?? []
  if ([ws.real(s.folder), ...have].some((f) => under(at, f))) throw new Error(t('The agent can already work in that folder.'))
  // One that holds others you added takes their place.
  const folders = [...have.filter((f) => !under(f, at)), at]
  if (folders.length > MOST_FOLDERS) throw new Error(t('A session can have {most} added folders at most.', { most: MOST_FOLDERS }))
  s.folders = folders
  s.entries.push({ kind: 'note', text: `You added the folder ${at}.` })
  push(s)
  return view(s)
}

export function removeFolder(id: string, folder: string): CodeSessionView {
  const s = idle(id)
  if (s.folders?.includes(folder)) {
    s.folders = s.folders.filter((f) => f !== folder)
    s.entries.push({ kind: 'note', text: `You took the folder ${folder} off this session.` })
    push(s)
  }
  return view(s)
}

/** Whose draft it is: a session's, a chat's, or that of a chat which isn't made yet. */
function draftOwner(id: string): string {
  if (!id.startsWith(CHAT_DRAFT)) return load(id).id
  const chat = id.slice(CHAT_DRAFT.length)
  return CHAT_DRAFT + (chat === 'new' ? chat : getConversation(chat).id)
}
/** Files a message of this session brought, or those of one not sent yet, to go back in the box. */
export const sessionFiles = (id: string, files: CodeFile[], draft = false): Attachment[] => filesBack(draft ? draftOwner(id) : load(id).id, files, draft)
/** What is attached and not sent yet. */
export const keepDraft = (id: string, files: DraftItem[]): DraftResult => keepDraftFiles(draftOwner(id), files)
export const confirmCodeDraft = (id: string, token: string): void => confirmDraft(draftOwner(id), token)

/** What runs a coding session: Tasogare's own agent, or Claude Code, and then who pays and with which model. */
export function setAgent(id: string, patch: CoderChoices): CodeSessionView {
  const s = idle(id)
  setCoder(s, patch)
  push(s)
  return view(s)
}

/** What can be set for a story's files. */
export const placesOf = (id: string): StoryPlace[] => storyPlaces(load(id).folder)

/** The panel beside a story: its tabs, and the documents there are for them. */
export const panelOf = (id: string): StoryPanel => storyPanel(load(id).folder)
export const docOf = (id: string, path: string, section?: string): StoryDoc => panelDoc(load(id).folder, path, section)

/** What the model always has in front of it in a story, by size. */
export const contextOfStory = (id: string): StoryContext => ({ parts: contextParts(storyPrompt(load(id)) ?? '', JSON.stringify(STORY_TOOLS).length) })

let unwatch: (() => void) | null = null
/** The story whose panel is open: you hear when something in its folder changes. null when none is. */
export function watchStory(id: string | null): void {
  unwatch?.()
  unwatch = id ? watchFolder(load(id).folder, () => emit({ kind: 'files', sessionId: id })) : null
}

/** How a story's memory stands: your workflow, and the sections since the checkpoint. */
export const memoryOf = (id: string): Promise<StoryMemory> => {
  const { folder } = load(id)
  return inTurn(folder, () => memoryView(folder))
}

/** You read the workflow for completing a session and agree to it. */
export async function agreeToComplete(id: string, shown: string): Promise<StoryMemory> {
  agreeToWorkflow(load(id).folder, shown)
  return memoryOf(id)
}

/** You say through which section the memory is up to date already. */
export async function setCheckpoint(id: string, section: number): Promise<StoryMemory> {
  const { folder } = idle(id)
  await inTurn(folder, () => markMemory(folder, section))
  return memoryOf(id)
}

/** Ends the completing of a session before it is done. */
export function endCompleting(id: string): CodeSessionView {
  const s = idle(id)
  if (s.story?.completing) {
    s.story.completing = undefined
    s.notes.push('The author has ended the completing of the session. Files kept for that are closed again.')
    s.entries.push({ kind: 'note', text: 'You ended the completing of the session. Sections that were not gone over come up again the next time.' })
    push(s)
  }
  return view(s)
}

/**
 * How the story stands before you write, and what the model has of it. No model is asked and nothing
 * is written in the folder. A session that hasn't begun takes the documents as they are now.
 */
export function prepareStory(id: string): { view: CodeSessionView; ready: StoryReady } {
  const s = idle(id)
  if (!s.story) throw new Error(t('This is no story.'))
  const begun = !!s.story.engine
  if (!begun && storyView(s)?.trusted) {
    renewStory(s)
    push(s)
  }
  return { view: view(s), ready: readiness(s.folder, storyView(s)!, storyPrompt(s) ?? '', begun) }
}

const checks = new Map<string, AbortController>()
/** Has the story's notes compared by its model, as you asked for it. Sending a message or stopping ends it. */
export async function checkStory(id: string): Promise<StoryConflicts> {
  const s = idle(id)
  if (!s.story) throw new Error(t('This is no story.'))
  mayWrite(s)
  checks.get(id)?.abort()
  const controller = new AbortController()
  checks.set(id, controller)
  const st = s.story
  try {
    return await contradictions(s.folder, { signal: controller.signal, aside: (job) => askAside(s, st, job, true) }, reviewOf(storySettings(s.folder)))
  } catch (err) {
    throw engineError(err)
  } finally {
    if (checks.get(id) === controller) checks.delete(id)
    if (sessions.get(id) === s) push(s)
  }
}

/** You change what is still to be written, on the card. */
export async function setStoryOpen(id: string, items: string[], was: string[]): Promise<CodeSessionView> {
  const s = idle(id)
  if (s.story) await inTurn(s.folder, () => setOpen(s.folder, items, was))
  push(s)
  return view(s)
}

/** The arcs there are for a story, the templates to make one from, and where a copy for one would go. */
export function storyArcs(id: string, name = ''): StoryArcs {
  const { folder } = load(id)
  return { arcs: arcsOf(folder), archived: archivedArcs(folder), templates: templates(), beside: besideOf(folder, name) }
}

export async function changeArcArchive(id: string, entry: string, shown?: string): Promise<StoryArcs> {
  const s = idle(id)
  if (!s.story) throw new Error(t('Choose a story first.'))
  await inTurn(s.folder, async () => {
    idle(id)
    if (shown === undefined) restoreArc(s.folder, entry)
    else archiveArc(s.folder, entry, shown)
  })
  return storyArcs(id)
}

export const arcTextOf = (id: string, path: string): string | null => arcText(load(id).folder, path)

/** An arc's other files, as a list; one of them, to read; and the changes of the one that is on that wait for you. */
export const arcFiles = (id: string, path: string): ArcFile[] => arcFilesOf(load(id).folder, path)
export const arcFileTextOf = (id: string, path: string, file: string): string | null => arcFileText(load(id).folder, path, file)
export const arcChanges = (id: string): ReturnType<typeof arcWaiting> => arcWaiting(load(id).folder)

/** You read the changes that wait and take them up: all of them, as they were shown. */
export function acceptArcChanges(id: string, seen: Record<string, string>): CodeSessionView {
  const s = idle(id)
  if (!s.story) return view(s)
  const mine = !!arcUnsent(s)
  acceptWaiting(s.folder, seen)
  if (mine) s.story.arcBegan = storyView(s)!.arc!.started
  // Asked about the rules as they were.
  s.story.suggestedEnd = undefined
  s.entries.push({ kind: 'note', text: ARC_TAKEN_UP })
  push(s)
  return view(s)
}

async function agentWork<T>(id: string, model: boolean, work: (s: Stored, st: StoryState, signal: AbortSignal) => Promise<T>): Promise<T> {
  const s = idle(id)
  const st = s.story
  if (!st) throw new Error(t('Choose a story first.'))
  if (model) mayWrite(s)
  if (checks.has(id)) throw new Error(t('Wait for the story check to finish first.'))
  const controller = new AbortController()
  checks.set(id, controller)
  try {
    const result = await moved(s, () => work(s, st, controller.signal))
    controller.signal.throwIfAborted()
    return result
  } catch (err) {
    throw engineError(err)
  } finally {
    if (checks.get(id) === controller) checks.delete(id)
    if (sessions.get(id) === s) push(s)
  }
}

export function designStoryAgent(id: string, brief: string): Promise<import('@shared/story').DesignedAgent> {
  return agentWork(id, true, (s, st, signal) => design(brief, job => askAside(s, st, job), signal))
}

export function updateStoryAgent(id: string, action: AgentAction): Promise<AgentBook> {
  return agentWork(id, action.type === 'run', (s, st, signal) =>
    editAgent(s.folder, action, s.entries, job => askAside(s, st, job), signal))
}

/** Your answer to an agent the writer proposed: add it as it is, or put the card away. */
export async function answerProposedAgent(id: string, key: string, add: boolean): Promise<CodeSessionView> {
  const s = idle(id)
  const shown = storyView(s)?.proposedAgent
  if (!s.story || !shown || shown.key !== key) throw new Error(t('This proposal changed. Read it again before deciding.'))
  if (add) {
    await agentWork(id, false, (s2, _st, signal) => editAgent(s2.folder, { type: 'save', storyKey: shown.storyKey, agent: proposedAgent(shown) }, s2.entries, () => Promise.reject(new Error(t('Nothing is asked to add an agent.'))), signal))
    s.entries.push({ kind: 'note', text: `You added the agent ${shown.name}. Change it or turn it off in Custom agents.` })
  }
  if (s.story.proposedAgent?.key === key) s.story.proposedAgent = undefined
  push(s)
  return view(s)
}

export async function writeArcDraft(id: string, name: string, template: string, idea: string): Promise<string> {
  const s = idle(id)
  const st = s.story
  if (!st) throw new Error(t('Choose a story first.'))
  mayWrite(s)
  if (checks.has(id)) throw new Error(t('Wait for the story check to finish first.'))
  const controller = new AbortController()
  checks.set(id, controller)
  try {
    const text = await moved(s, () => draftArc(name, template, idea, (job) => askAside(s, st, { ...job, model: '', signal: controller.signal })))
    if (controller.signal.aborted || sessions.get(id) !== s) throw new Error(t('Stopped. Your idea is still here.'))
    return text
  } finally {
    if (checks.get(id) === controller) checks.delete(id)
    if (sessions.get(id) === s) push(s)
  }
}

export async function saveWrittenArc(id: string, name: string, text: string): Promise<{ arcs: StoryArcs; path: string }> {
  const s = idle(id)
  if (!s.story) throw new Error(t('Choose a story first.'))
  const path = await moved(s, () => inTurn(s.folder, () => saveArcDocument(s.folder, name, text)))
  return { arcs: storyArcs(id), path }
}

export async function newArc(id: string, name: string, template: string): Promise<{ arcs: StoryArcs; path: string }> {
  const { folder } = load(id)
  const path = await inTurn(folder, () => makeArc(folder, name, template))
  return { arcs: storyArcs(id), path }
}

export function keepArcTemplate(id: string, path: string): StoryArcs {
  keepTemplate(load(id).folder, path)
  return storyArcs(id)
}

export function dropArcTemplate(id: string, name: string): StoryArcs {
  dropTemplate(name)
  return storyArcs(id)
}

const ARC_TAKEN_UP = 'You took up the changed rules of the arc. They go with your next message.'

/**
 * Starts an arc you have read. A canon one begins in the story, from its next message on. Any other
 * begins in a copy of the story with a session of its own, which is what comes back.
 */
export async function beginArc(id: string, path: string, shown: string, kind: ArcKind, seen?: Record<string, string>): Promise<CodeSessionView> {
  const s = idle(id)
  if (!s.story) return view(s)
  if (kind === 'canon' || storyView(s)?.arc?.path === path) {
    const on = storyView(s)?.arc
    const mine = !on || !!arcUnsent(s)
    startArc(s.folder, path, shown, 'canon', seen)
    if (mine) s.story.arcBegan = storyView(s)!.arc!.started
    // Asked about the rules as they were.
    s.story.suggestedEnd = undefined
    s.entries.push({ kind: 'note', text: on ? ARC_TAKEN_UP : arcStarted(storyView(s)!.arc!.name) })
    push(s)
    return view(s)
  }
  const to = besideOf(s.folder, checkArc(s.folder, path, shown, seen))
  await inTurn(s.folder, () => copyStory(s.folder, to, kind, path))
  startArc(to, path, shown, kind, seen)
  const { runner, open, billing, account, model, effort } = s.story
  const made = await newSession(null, to, true)
  const own = load(made!.id)
  // It goes on with the engine and model this story has, whatever was used last elsewhere.
  Object.assign(own.story!, { runner, open, billing, account, model, effort, askSaves: s.story.askSaves, choices: s.story.choices, arcBegan: storyView(own)!.arc!.started, arcOf: s.id })
  own.entries.push({ kind: 'note', text: `This is a copy of the story, for the arc "${storyView(own)!.arc!.name}". Nothing written here reaches the story it was copied from.` })
  push(own)
  return view(own)
}

/** Ends the arc that is on; the model hears of it with your next message. */
export async function finishArc(id: string, expected?: string, keep = false): Promise<CodeSessionView> {
  const s = idle(id)
  const on = storyView(s)?.arc
  if (!on) return view(s)
  const key = arcIdentity(on)
  await moved(s, () => inTurn(s.folder, async () => {
    if (!s.story || arcIdentity(storyView(s)?.arc ?? null) !== key ||
        (expected !== undefined && (expected !== key || s.story.suggestedEnd !== key))) {
      throw new Error(t('The active arc changed. Read it again before deciding.'))
    }
    if (!keep) await endArc(s.folder)
    s.story.suggestedEnd = undefined
  }))
  if (keep) {
    push(s)
    return view(s)
  }
  s.entries.push({ kind: 'note', text: `You ended the arc "${on.name}". Its rules no longer hold.` })
  push(s)
  return view(s)
}

/**
 * Takes back an arc that was started and that nothing was sent in yet, as if it hadn't been: the line
 * about it goes, and the model never hears of it. A copy made for it goes to the Recycle Bin with its
 * session, and the one it was begun from comes back.
 */
export async function cancelArc(id: string): Promise<CodeSessionView | null> {
  const s = idle(id)
  const how = arcUnsent(s)
  if (!how) throw new Error(t('Something was already sent in this arc, or it is over. End it instead.'))
  if (how === 'copy') {
    const from = s.story!.arcOf!
    const here = resolve(s.folder).toLowerCase()
    if (listSessions().some((x) => x.id !== id && resolve(x.folder).toLowerCase() === here)) throw new Error(t('Another session writes in this copy too, so it was left alone. End the arc instead.'))
    await moved(s, () => binCopy(s.folder))
    await deleteSessionForever(id)
    return listSessions().some((x) => x.id === from) ? openSession(from) : null
  }
  await moved(s, () => inTurn(s.folder, async () => {
    if (arcUnsent(s) !== 'here') throw new Error(t('The active arc changed. Read it again before deciding.'))
    await endArc(s.folder, { unsent: true })
  }))
  const at = s.entries.findLastIndex(saysArcStarted)
  s.entries = s.entries.filter((e, i) => i < at || !(saysArcStarted(e) || (e.kind === 'note' && e.text === ARC_TAKEN_UP)))
  s.story!.arcBegan = s.story!.suggestedEnd = undefined
  push(s)
  return view(s)
}

/** What you set for a story; every session on its folder goes by it from its next step on. */
export function setSettings(id: string, patch: Partial<StorySettings>): CodeSessionView {
  const s = load(id)
  if (s.story) setStorySettings(s.folder, patch)
  push(s)
  return view(s)
}

export function setStoryOptions(id: string, patch: Parameters<typeof setStory>[1]): CodeSessionView {
  // Asking before saves and choices can be changed at any moment; the rest belongs to the next message.
  const s = Object.keys(patch).every((k) => k === 'askSaves' || k === 'choices') ? load(id) : idle(id)
  setStory(s, patch)
  push(s)
  return view(s)
}

/** You agree to the folder's rules. With `restart`, a session under way takes up the changed ones. */
export function agreeToRules(id: string, restart: boolean): CodeSessionView {
  const s = idle(id)
  if (restart) {
    restartStory(s)
    s.entries.push({ kind: 'note', text: "The folder's rules and documents were read again. The next reply costs more, as everything is sent afresh." })
  } else trustStory(s)
  push(s)
  return view(s)
}

/** Moves a session to the trash: it leaves the list, and everything in it stays until it is deleted for good. */
export function deleteSession(id: string): void {
  stop(id)
  const s = sessions.get(id)
  if (s && unsaved.has(id)) save(s)
  unsaved.delete(id)
  if (!s && !kvGet<Stored>(key(id))) return
  kvSet('code.sessions', (kvGet<string[]>('code.sessions') ?? []).filter((x) => x !== id))
  kvSet('code.trash', [{ id, deletedAt: Date.now() }, ...binned().filter((b) => b.id !== id)])
  emit({ kind: 'list' })
}

export function listTrash(): CodeSessionSummary[] {
  return binned().flatMap(({ id, deletedAt }) => {
    const s = sessions.get(id) ?? kvGet<Stored>(key(id))
    return s ? [{ id, title: s.title, folder: s.folder, updatedAt: s.updatedAt, story: !!s.story, running: false, waiting: false, deletedAt }] : []
  })
}

/** Puts a session from the trash back at the top of its list, as it was. */
export function restoreSession(id: string): void {
  if (!binned().some((b) => b.id === id)) return
  kvSet('code.trash', binned().filter((b) => b.id !== id))
  kvSet('code.sessions', [id, ...(kvGet<string[]>('code.sessions') ?? []).filter((x) => x !== id)])
  emit({ kind: 'list' })
}

/** Deletes every session in the trash on one side (Code or Story mode) for good. */
export async function emptyTrash(story: boolean): Promise<void> {
  for (const s of listTrash()) if (s.story === story) await deleteSessionForever(s.id)
}

/** Deletes a session for good: its history, its undo snapshots and what its engine kept. Never the folder's files. */
export async function deleteSessionForever(id: string): Promise<void> {
  stop(id)
  const forgotten = sessions.get(id) ?? kvGet<Stored>(key(id))
  if (forgotten?.story) {
    forgetStory(forgotten)
    forgetTakes(forgotten)
  }
  forgetEngine(forgotten?.coder)
  unsaved.delete(id)
  kvDelete(key(id))
  sessions.delete(id)
  kvSet('code.sessions', (kvGet<string[]>('code.sessions') ?? []).filter((x) => x !== id))
  kvSet('code.trash', binned().filter((b) => b.id !== id))
  // Its snapshots are Tasogare's own copies, not your files.
  await fs.rm(join(app.getPath('userData'), 'code-snapshots', id), { recursive: true, force: true })
  await forgetFiles(id)
  emit({ kind: 'list' })
}

/** Stops every session and every command: Tasogare is closing, and nothing it started should go on without it. */
export function stopAll(): void {
  for (const id of [...live.keys(), ...checks.keys()]) stop(id)
  flushSaves()
  watchStory(null)
  ws.stopAll()
  stopEngines()
}

export function stop(id: string): void {
  checks.get(id)?.abort()
  const l = live.get(id)
  if (!l) return
  l.stopped = true
  l.controller.abort()
  ws.stopCommand(id)
  l.pending?.resolve({ approve: false, text: 'Stopped by the user.' })
}

export function respond(id: string, pendingId: string, response: CodeResponse): void {
  const p = live.get(id)?.pending
  if (p && p.request.id === pendingId) p.resolve(response, true)
}

/** The one note that is kept in the language it was made in: a file's name can hold any word a list is joined with. */
function keptNewer(yours: string[]): string {
  const files = list(yours.map((name) => (name === 'the secret notes' ? t('the secret notes') : name)))
  return yours.includes('the secret notes')
    ? t('{files} had changed since. A copy from just before this is in the backups folder (the secret notes: state/archive).', { files })
    : t('{files} had changed since. A copy from just before this is in the backups folder.', { files })
}

/** Undoes the newest change (or every change) still in place. */
export async function undo(id: string, all: boolean): Promise<CodeSessionView> {
  const s = load(id)
  if (live.has(id) || moving.has(id)) throw new Error(t('Stop the agent before undoing.'))
  const open = s.snapshots.filter((x) => !x.undone).reverse()
  let upto = open.findIndex((x) => !x.quiet) + 1
  // Only what led to it in the same message: what came of an earlier one has nothing to do with it.
  const place = s.snapshots.indexOf(open[upto - 1])
  const since = Math.max(0, ...s.entries.map((e) => (e.kind === 'user' && e.checkpoint && e.checkpoint.snapshots <= place ? e.checkpoint.snapshots : 0)))
  while (open[upto]?.led && s.snapshots.indexOf(open[upto]) >= since) upto++
  for (const snap of all ? open : open.slice(0, upto)) {
    // A story can be open twice, and you can write in its files yourself: what came since is kept.
    const yours = s.story ? await keepNewer(s, snap) : []
    const files = await ws.restore(id, snap.n, s.folder)
    if (s.story) agreeGone(s.folder, files)
    snap.undone = true
    for (const e of s.entries) if ((e.kind === 'tool' || e.kind === 'scene') && e.snapshot === snap.n) e.status = 'undone'
    if (snap.quiet) continue
    s.entries.push({ kind: 'note', text: `Undid: ${snap.label}` })
    s.notes.push(`The ${s.story ? 'author' : 'user'} undid your change "${snap.label}"; ${files.join(', ')} ${files.length === 1 ? 'is' : 'are'} back as before it.`)
    if (yours.length) s.entries.push({ kind: 'note', text: keptNewer(yours) })
  }
  push(s)
  return view(s)
}

/**
 * Goes back to just before one of your messages: every file changed since is put back, and the
 * conversation is cut there (what came before stays, so it still reads from the cache). Returns
 * the message, for the message box. In a story nothing is cut: what followed is kept as a version.
 */
export async function rewind(id: string, entryIndex: number): Promise<{ view: CodeSessionView; text: string; files: CodeFile[] }> {
  const s = load(id)
  if (live.has(id) || moving.has(id)) throw new Error(t('Stop the agent before rewinding.'))
  const entry = s.entries[entryIndex]
  if (s.story && entry?.kind === 'user') {
    await moved(s, () => setAside(s, entryIndex))
    push(s)
    emit({ kind: 'list' })
    return { view: view(s), text: entry.text, files: entry.files ?? [] }
  }
  if (entry?.kind !== 'user' || !entry.checkpoint) throw new Error(t("This message can't be rewound to."))
  const cp = entry.checkpoint
  const later = s.snapshots.slice(cp.snapshots)
  for (const snap of [...later].reverse()) if (!snap.undone) await ws.restore(id, snap.n, s.folder)
  for (const snap of later) await fs.rm(join(app.getPath('userData'), 'code-snapshots', id, String(snap.n)), { recursive: true, force: true })
  s.snapshots = s.snapshots.slice(0, cp.snapshots)
  s.messages = s.messages.slice(0, cp.messages)
  const joined = s.messages.at(-1)
  if (joined && cp.joined !== undefined) joined.content = joined.content.slice(0, cp.joined)
  s.entries = s.entries.slice(0, cp.entries)
  s.notes = []
  s.error = null
  s.planFinished = false
  if (s.coder) {
    // The engine's copy goes back too: the next message goes on from there in a copy of its own,
    // so what came before it is still read from the cache.
    s.coder.engine = cp.engine ?? null
    s.coder.fork = !!cp.engine
    s.coder.seen = Math.min(s.coder.seen, cp.entries)
    delete s.coder.skills
    delete s.coder.toldFolders
  }
  // What it was told of them may be in the part that was cut.
  delete s.toldFolders
  if (s.ownSeen !== undefined) s.ownSeen = Math.min(s.ownSeen, cp.entries)
  push(s)
  emit({ kind: 'list' })
  return { view: view(s), text: entry.text, files: entry.files ?? [] }
}

/**
 * Sends one of a story's messages again, as it was or in other words, for another version of all
 * that followed it. The one on the page is kept.
 */
export async function sendAgain(id: string, entryIndex: number, text?: string): Promise<CodeSessionView> {
  const s = idle(id)
  const entry = s.entries[entryIndex]
  if (!s.story || entry?.kind !== 'user') throw new Error(t("That message can't be sent again."))
  const words = (text ?? entry.text).trim()
  const files = entry.files ?? []
  if (!words && !files.length) throw new Error(t('Write something first.'))
  const attached = filesBack(id, files)
  await moved(s, () => setAside(s, entryIndex))
  try {
    return send(id, words, attached)
  } catch (err) {
    // Not sent after all: the words go to the box, and the version just left is one click away.
    s.story.unsent = words
    s.story.unsentFiles = files
    push(s)
    throw err
  }
}

/** Puts another version of one of a story's messages on the page, and its files in the folder. */
export async function showVersion(id: string, at: number, n: number): Promise<CodeSessionView> {
  const s = idle(id)
  if (s.story) await moved(s, () => bringBack(s, at, n, () => save(s)))
  // The version may be from before messages had a time.
  caughtUp.delete(id)
  await catchUp(id)
  push(s)
  emit({ kind: 'list' })
  return view(s)
}

/**
 * Sends one of a story's messages to another model as well: in a copy of the story as it stood just
 * before it, with a session of its own that goes on from the same place in the conversation. What
 * comes back is that session. The story is only read.
 */
export async function tryModel(id: string, index: number, choices: EngineChoices, name: string): Promise<CodeSessionView> {
  const s = idle(id)
  const yours = tryable(s, index)
  // Asked of a copy first, so a model that can't be used is said before anything is made.
  const st = { ...s.story! }
  // Only what the chosen engine goes by: what the story has for the other may be a plan that this version refuses.
  const { runner = st.runner ?? 'claude', open: byOpen, ...byClaude } = choices
  setEngine(st, runner === 'opencode' ? { runner, open: byOpen } : { runner, ...byClaude })
  const called = stripHidden(String(name)).replace(/[\p{Cc}<>"]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'another model'
  const attached = filesBack(id, yours.files ?? [])
  if (attached.length !== (yours.files?.length ?? 0)) throw new Error(t("Tasogare no longer has the files that went with this message, so the test wouldn't be the same."))
  const to = await inTurn(s.folder, () => copyBefore(s, index, called))
  let made: string | null = null
  try {
    made = (await newSession(null, to, true))!.id
    const own = load(made)
    beginAt(own, s, index, called)
    const { runner, open, billing, account, model, effort } = st
    Object.assign(own.story!, { runner, open, billing, account, model, effort, paidBy: null, plan: null })
    send(made, yours.text, attached)
    own.title = t('Test, {model}: {title}', { model: called, title: s.title }).slice(0, 80)
    push(own)
    emit({ kind: 'list' })
    return view(own)
  } catch (err) {
    // Only what was just made here.
    if (made) await deleteSessionForever(made)
    await fs.rm(to, { recursive: true, force: true }).catch(() => undefined)
    throw err
  }
}

const trialOf = (id: string): Stored & { trial: Trial } => {
  const own = idle(id)
  if (!own.trial) throw new Error(t("This session isn't a test."))
  return own as Stored & { trial: Trial }
}

/** Sends a test the message that came next in the story, as long as it has had only the story's own. */
export function nextInTrial(id: string): CodeSessionView {
  const own = trialOf(id)
  const users = (entries: CodeEntry[]): Yours[] => entries.filter((e): e is Yours => e.kind === 'user')
  const was = users(own.trial.was)
  const had = users(own.entries.slice(own.trial.at))
  const next = was[had.length]
  if (!next || had.some((e, i) => e.text !== was[i].text)) throw new Error(t('There is no next message of the story to send.'))
  const attached = filesBack(own.trial.of, next.files ?? [])
  if (attached.length !== (next.files?.length ?? 0)) throw new Error(t('Tasogare no longer has the files that went with that message.'))
  return send(id, next.text, attached)
}

/** Adds what came of a test to its story, as one more version of the message. */
export async function keepTrial(id: string): Promise<CodeSessionView> {
  const own = trialOf(id)
  const s = idle(own.trial.of)
  await moved(s, () => keepAsVersion(own, s))
  own.trial.kept = own.entries.length
  save(s)
  push(own)
  return view(own)
}

/** Sends a copy of a story to the Recycle Bin, and forgets what was set for it. */
async function binCopy(folder: string): Promise<void> {
  if (!existsSync(folder)) return
  const [agents, forget] = [agentsKey(folder), forgetCopy(folder)]
  await ws.toRecycleBin(folder)
  kvDelete(agents)
  forget()
}

/** Deletes a test for good. Its copy of the story goes to the Recycle Bin. */
export async function dropTrial(id: string): Promise<void> {
  const own = trialOf(id)
  await binCopy(own.folder)
  await deleteSessionForever(id)
}

/** Fills a session's transcript and task list (the README screenshots' demo work, never a real session). */
export function showcaseSession(id: string, patch: { title: string; entries: CodeEntry[]; tasks: CodeTask[] }): CodeSessionView {
  const s = load(id)
  Object.assign(s, patch)
  push(s)
  emit({ kind: 'list' })
  return view(s)
}

/** Sessions that pose for the pictures: empty in every other run. */
const posing = new Map<string, (as: CodeSessionView) => Partial<CodeSessionView>>()

/** Shows the window a session as it would look in another state, for the pictures, until the next one: nothing of it is kept. */
export function showcaseView(id: string, changed: (as: CodeSessionView) => Partial<CodeSessionView>): void {
  posing.clear()
  posing.set(id, changed)
  emit({ kind: 'view', view: openSession(id) })
}

/**
 * What has changed since a conversation was last told: the mode, and the project's notes. Each
 * conversation (Tasogare's agent's, an engine's) is told for itself.
 */
function changesOf(s: Stored, told: { lastMode?: CodeMode; instructions?: Stored['instructions']; toldFolders?: string[] }): string[] {
  const changes: string[] = []
  const was = told.lastMode ?? 'ask'
  if (s.mode === 'plan' && was !== 'plan')
    changes.push('Plan mode: look around as much as you need, then write a short numbered plan of the changes you would make and how you would check them. Change nothing and run no commands yet; the user approves the plan first.')
  if (was === 'plan' && s.mode !== 'plan') changes.push(`The user approved the plan. Carry it out now${s.mode === 'read' ? ', though this session is read-only, so describe the changes instead of making them' : ''}.`)
  told.lastMode = s.mode
  const now = readInstructions(s.folder)
  if ((now?.hash ?? null) !== (told.instructions?.hash ?? null)) {
    changes.push(now ? `The project's notes for agents changed. They now read, ${projectNotes(now.file, now.text)}` : "The project's notes for agents were removed; go by the request alone.")
    told.instructions = now && { file: now.file, hash: now.hash }
  }
  const folders = s.folders ?? []
  if (folders.join('\n') !== (told.toldFolders ?? []).join('\n')) {
    changes.push(foldersNote(folders))
    told.toldFolders = folders
  }
  return changes
}

/** Your message; starts the agent if it isn't already working. */
export function send(id: string, text: string, attached: Attachment[] = []): CodeSessionView {
  const s = load(id)
  if (live.has(id) || moving.has(id)) throw new Error(t('The agent is still working. Stop it first, or wait.'))
  if (!text.trim() && !attached.length) return view(s)
  if (!existsSync(s.folder)) throw new Error(t("This session's folder is gone, so the agent has nowhere to work."))
  const problem = folderProblem(s.folder)
  if (problem) throw new Error(folderWords(problem))
  if (s.story) mayWrite(s)
  checks.get(id)?.abort()
  const not = s.story && isComplete(text) ? cannotComplete(s.folder) : null
  if (not) throw new Error(not)
  // An added folder that has gone, or is now somewhere the agent doesn't work, is left out from here on.
  for (const folder of s.folders ?? []) {
    const why = folderProblem(folder)
    if (!why) continue
    s.folders = s.folders!.filter((f) => f !== folder)
    s.entries.push({ kind: 'note', text: `The added folder ${folder} was taken off this session. ${why}` })
  }
  const files = keepFiles(id, attached)
  if (files.some((f) => secretFile(f.name))) keyInView(s, 'a file that holds keys is attached')
  if (s.story) return sendStory(s, text, files)
  if (s.coder?.on) return sendCoder(s, text, files)
  if ((s.promptVersion ?? 1) < PROMPT_VERSION) {
    // A session from before the current rules is given them now, with the project's notes as they stand.
    const now = readInstructions(s.folder)
    s.system = systemPrompt(s.folder, now)
    s.instructions = now && { file: now.file, hash: now.hash }
    s.promptVersion = PROMPT_VERSION
  }
  // Anything to tell the model goes with this message, so the transcript only grows and the cache holds.
  const told = [...(s.ownSeen === undefined ? [] : missed(s.entries.slice(s.ownSeen))), ...s.notes, ...changesOf(s, s), ...(files.length ? [fileNote(files)] : [])]
  // What the engine wrote earlier is in here too, so nothing in it may close the note.
  const notes = told.length ? [{ type: 'text', text: `<note>\n${told.join('\n\n').replace(/<\/note>/gi, '&lt;/note>')}\n</note>` }] : []
  s.notes = []
  s.planFinished = false
  const checkpoint: NonNullable<Yours['checkpoint']> = { messages: s.messages.length, snapshots: s.snapshots.length, entries: s.entries.length, ...(s.coder ? { engine: s.coder.engine } : {}) }
  // After a stop, the transcript can end on tool results that were never sent; this message joins them.
  const last = s.messages.at(-1)
  if (last?.role === 'user') checkpoint.joined = last.content.length
  const textFiles = fileText(id, files)
  const content = [...keptBlocks(files), ...(textFiles ? [{ type: 'text', text: textFiles }] : []), ...notes, ...(text ? [{ type: 'text', text }] : [])]
  if (last?.role === 'user') last.content.push(...content)
  else s.messages.push({ role: 'user', content })
  s.entries.push({ kind: 'user', text, at: Date.now(), ...(files.length ? { files } : {}), checkpoint })
  if (s.entries.filter((e) => e.kind === 'user').length === 1) s.title = titleOf(text, files) || s.title
  s.error = null
  const controller = new AbortController()
  const l: Live = { controller, pending: null }
  live.set(id, l)
  push(s)
  emit({ kind: 'list' })
  void loop(s, controller.signal).finally(() => {
    live.delete(id)
    if (s.ownSeen !== undefined) s.ownSeen = s.entries.length
    if (goesOn(s, l)) return
    // Deleted while it ran: saving it now would bring it back.
    if (sessions.get(id) === s) push(s)
    emit({ kind: 'list' })
  })
  return view(s)
}

/** What you write in the box: a message, or while it works words for it to take up at its next step. */
export function say(id: string, text: string, attached: Attachment[] = [], now = false): CodeSessionView {
  const s = load(id)
  if (!live.has(id)) return send(id, text, attached)
  const words = text.trim()
  if (!words && !attached.length) return view(s)
  // It has a card of its own, which can't come up while something is being written.
  if (s.story && isComplete(words)) throw new Error(t('The agent is still working. Stop it first, or wait.'))
  const files = keepFiles(id, attached)
  s.between = [...(s.between ?? []), { id: randomUUID(), text: words, at: Date.now(), ...(files.length ? { files } : {}), ...(now ? { now } : {}) }]
  push(s)
  cutIn(s)
  return view(s)
}

/** One that waits is to be read at once. With nothing at work, it is sent. */
export function sendAtOnce(id: string, waiting: string): CodeSessionView {
  const s = load(id)
  if (!live.has(id)) return sendWaiting(id)
  s.between = s.between?.map(({ held, ...w }) => (w.id === waiting ? { ...w, now: true } : { ...w, ...(held ? { held } : {}) }))
  push(s)
  cutIn(s)
  return view(s)
}

/** Cuts the step off for a message that can't wait, if no tool is at work. Otherwise it is looked at again when the model is next asked. */
function cutIn(s: Stored): void {
  const l = live.get(s.id)
  if (l?.thinks && !l.controller.signal.aborted && pressing(s)) l.controller.abort(CUT)
}

/** Takes back something you wrote that hasn't been given to it, for the message box. */
export function unsay(id: string, waiting: string): { view: CodeSessionView; text: string; files: CodeFile[] } | null {
  const s = load(id)
  const one = s.between?.find((w) => w.id === waiting)
  // One the work was just cut off for is on its way.
  if (!one || (one.now && live.get(id)?.controller.signal.reason === CUT)) return null
  s.between = s.between!.filter((w) => w !== one)
  if (!s.between.length) delete s.between
  push(s)
  return { view: view(s), text: one.text, files: one.files ?? [] }
}

/** Sends what waits as your next message. One that can't be sent goes on waiting, for you. */
export function sendWaiting(id: string): CodeSessionView {
  const s = load(id)
  if (live.has(id) || moving.has(id) || !s.between) return view(s)
  const before = s.between.map((w) => ({ ...w, held: true }))
  s.between = s.between.map(({ held: _, ...w }) => w)
  return sendNext(s, before)
}

/** The sessions whose message is one that waited, while it is being sent. */
const waited = new Set<string>()

function sendNext(s: Stored, before: Waiting[], next = takeNext(s)): CodeSessionView {
  if (!next) return view(s)
  waited.add(s.id)
  try {
    const files = filesBack(s.id, next.files)
    if (files.length !== next.files.length) throw new Error(t('Tasogare no longer has the files that went with that message.'))
    return send(s.id, next.text, files)
  } catch (err) {
    s.between = before
    push(s)
    throw err
  } finally {
    waited.delete(s.id)
  }
}

/** Nothing of yours goes out by itself from here. In a story the model is told of words it may have been given and not read. */
function handBack(s: Stored): void {
  if (giveBack(s) && s.story) s.notes.push(GIVEN_BACK)
}

/** After a reply: what came too late for it goes on as your next message. After a stop or a fault it waits for you. */
function goesOn(s: Stored, l: Live): boolean {
  // In its own transcript an earlier step may have left a fault that the work went on from.
  const cut = l.controller.signal.reason === CUT && !l.stopped && (!s.error || (!s.story && !s.coder)) && pressing(s)
  if (!cut && (l.controller.signal.aborted || s.error)) handBack(s)
  readAll(s)
  if (!s.between?.some((w) => !w.held) || sessions.get(s.id) !== s || binned().some((b) => b.id === s.id)) return false
  const note = cut && cutNote(s.story?.cut && framed('story_document', 'the section so far', s.story.cut))
  try {
    const before = s.between.map(({ now: _, ...w }) => ({ ...w, held: true }))
    if (!note) sendNext(s, before)
    else {
      s.notes.push(note)
      sendNext(s, before, takePressing(s))
      const now = s.entries.findLast((e) => e.kind === 'user')
      if (now?.kind === 'user') now.cut = true
    }
    return true
  } catch (err) {
    // It wasn't sent, so what was to go with it goes with nothing else.
    s.notes = s.notes.filter((n) => n !== note)
    if (s.story) s.story.going = undefined
    s.error = err instanceof Error ? err.message : String(err)
    return false
  }
}

const titleOf = (text: string, files: CodeFile[]): string => (text.trim().split('\n')[0] || files[0]?.name || '').slice(0, 60)

function mayWrite(s: Stored): void {
  if (!storyView(s)?.trusted && !s.story!.engine) throw new Error(t("Read the folder's rules and agree to them first."))
}

const sendStory = (s: Stored, text: string, files: CodeFile[]): CodeSessionView =>
  sendEngine(s, s.story!, text, files, s.notes, (before, notes, signal) => runStory(s, text, files, notes, before, signal, hostOf(s, signal)))

/** Tasogare's tools that an engine has beside its own: it has none that ask you, or that delete to the Recycle Bin. */
const BESIDE = TOOLS.filter((t) => ['ask_user', 'update_tasks', 'delete_file'].includes(t.name))

function sendCoder(s: Stored, text: string, files: CodeFile[]): CodeSessionView {
  const st = s.coder!
  // One that begins is given the project's notes with its rules.
  if (!st.engine) {
    st.instructions = ((now) => now && { file: now.file, hash: now.hash })(readInstructions(s.folder))
    delete st.toldFolders
  }
  const was = { lastMode: st.lastMode, toldFolders: st.toldFolders }
  const notes = [...s.notes, ...changesOf(s, st)]
  s.planFinished = false
  return sendEngine(s, st, text, files, notes, (before, told, signal) =>
    runCoder(s, text, files, told, before, signal, { ...hostOf(s, signal), tools: BESIDE, call: (name, input, id) => runTool(s, { id, name, input }, signal) }).then((sent) => {
      // Never sent, so it hasn't been told of the mode or the folders either.
      if (!sent) Object.assign(st, was)
      return sent
    })
  )
}

const hostOf = (s: Stored, signal: AbortSignal): SessionHost => ({
  push: () => sessions.get(s.id) === s && push(s),
  thinks: (on) => {
    const l = live.get(s.id)
    if (l?.controller.signal !== signal) return
    l.thinks = on
    cutIn(s)
  },
  cut: () => signal.reason === CUT && !live.get(s.id)?.stopped,
  emit,
  ask: (request, withdraw) => ask(s, request, signal, withdraw)
})

type Yours = Extract<CodeEntry, { kind: 'user' }>

/** Keeps with your message what the reply to it used, counted from what the session had used before. */
function noteUse(s: Stored, yours: Yours, before: Stored['tokens'], cost: number | null, paid: TurnUse['paid']): void {
  const input = s.tokens.input - before.input
  const cacheRead = s.tokens.cacheRead - before.cacheRead
  const output = s.tokens.output - before.output
  if (input + cacheRead + output > 0) yours.used = { input, cacheRead, output, cost: paid === 'key' ? cost : null, paid }
}

/** A message to an engine, which keeps the conversation itself, so only your words and what is new go. */
function sendEngine(s: Stored, st: EngineState, text: string, files: CodeFile[], notes: string[], run: (before: CodeEntry[], notes: string[], signal: AbortSignal) => Promise<boolean>): CodeSessionView {
  const untold = s.notes
  const before = [...s.entries]
  const queued = waited.has(s.id)
  s.notes = []
  st.unsent = null
  st.unsentFiles = []
  const story = s.story && { prompt: s.story.prompt ?? 0, context: s.story.context, told: !!s.story.toldChoices, ...(s.story.toldLevels ? { levels: s.story.toldLevels } : {}), ...(s.story.toldOpen ? { open: s.story.toldOpen } : {}), ...(s.story.told ? { news: s.story.told } : {}), ...(s.story.stale ? { stale: true } : {}), ...(s.story.cut ? { cut: s.story.cut } : {}) }
  joinFork(s)
  const replyUse = usageStart(s, st)
  const pc = onThisPc(st)
  const yours: Yours = {
    kind: 'user',
    text,
    at: Date.now(),
    by: st.runner === 'opencode' ? st.open?.model : st.model,
    ...(files.length ? { files } : {}),
    checkpoint: { messages: s.messages.length, snapshots: s.snapshots.length, entries: s.entries.length, engine: st.engine, ...(untold.length ? { notes: untold } : {}), ...(story ? { story } : {}) }
  }
  s.entries.push(yours)
  if (before.every((e) => e.kind !== 'user')) s.title = titleOf((s.story && isContinue(text) && openOf(s.folder)[0]) || text, files) || s.title
  s.error = null
  const controller = new AbortController()
  const l: Live = { controller, pending: null }
  live.set(s.id, l)
  push(s)
  emit({ kind: 'list' })
  void run(before, notes, controller.signal)
    .catch((err) => {
      if (!controller.signal.aborted) s.error = engineWords(err instanceof Error ? err.message : String(err))
      return false
    })
    .then((sent) => {
      // A price of nothing is one that isn't known: the model has none here, or it was stopped before it was said.
      const { basis, paid } = replyUse()
      noteUse(s, yours, basis, paid, pc ? 'pc' : st.paidBy === 'plan' ? 'plan' : 'key')
      // Started and cut short, it is part of the conversation; stopped before that, it never was:
      // your words go back in the box, and what was to be told goes with the next message.
      if (sent || s.entries.length > before.length + 1) return
      s.entries.splice(before.length)
      leaveFork(s)
      s.notes = [...untold, ...s.notes]
      // Where others wait it waits with them, before them, or it would be sent after what you wrote later.
      if (queued || s.between?.length) s.between = [{ id: randomUUID(), text, at: yours.at ?? Date.now(), ...(files.length ? { files } : {}), held: true }, ...(s.between ?? [])]
      else {
        st.unsent = text
        st.unsentFiles = files
      }
    })
    .finally(() => {
      live.delete(s.id)
      if (goesOn(s, l)) return
      if (sessions.get(s.id) === s) push(s)
      emit({ kind: 'list' })
    })
  return view(s)
}

async function loop(s: Stored, signal: AbortSignal): Promise<void> {
  const yours = s.entries.filter((e): e is Yours => e.kind === 'user').at(-1)
  const used = { ...s.tokens }
  let cost: number | null = 0
  let pc = false
  const { thinks } = hostOf(s, signal)
  try {
    for (let n = 0; n < MAX_STEPS; n++) {
      if (signal.aborted) return
      const config = getProvider(s.providerId)
      const entry: CodeEntry = { kind: 'assistant', text: '', id: randomUUID() }
      s.entries.push(entry)
      push(s)
      pc = isLocal(config.baseUrl ?? '')
      thinks(true)
      const result = await step({
        config,
        apiKey: getApiKey(config.id),
        modelId: s.modelId,
        options: modelOptions(s.providerId, s.modelId),
        system: s.system,
        messages: withFiles(s.id, s.messages),
        tools: TOOLS,
        web: !!s.web && config.kind === 'anthropic',
        cacheTtl: getDefaults().caching ? getDefaults().cacheTtl : null,
        signal,
        onInterrupted: usage => {
          s.tokens.input += usage.input + usage.cacheWrite
          s.tokens.output += usage.output
          s.tokens.cacheRead += usage.cacheRead
          // The request may still be billed. Only show a price when reported by the provider.
          cost = cost === null || usage.costUsd === undefined ? null : cost + usage.costUsd
        },
        onText: (delta) => {
          entry.text += delta
          emit({ kind: 'text', sessionId: s.id, delta })
        }
      })
      thinks(false)
      entry.text = result.text
      if (!entry.text) s.entries.splice(s.entries.indexOf(entry), 1)
      // What Claude refused once it would refuse every time; the transcript keeps no thinking from before.
      if (result.thinkingDropped) s.messages = s.messages.map(withoutThinking)
      if (result.content.length && !result.refused) s.messages.push({ role: 'assistant', content: result.content })
      s.tokens.input += result.usage.input + result.usage.cacheWrite
      s.tokens.output += result.usage.output
      s.tokens.cacheRead += result.usage.cacheRead
      const webSearches = result.content.filter((b) => b.type === 'server_tool_use' && b.name === 'web_search').length
      const priced = costOf(s.modelId, { ...result.usage, ms: 0, webSearches, cacheTtl: getDefaults().cacheTtl }, pc)
      cost = cost === null || priced === null ? null : cost + priced
      if (result.error) s.error = result.error
      if (result.refused) {
        // Claude tends to decline whatever follows a message it declined, so one it did nothing for
        // yet leaves the conversation. What Tasogare told it beside your words stays.
        const said = s.messages.at(-1)
        if (yours?.checkpoint && said?.role === 'user' && s.messages.length === yours.checkpoint.messages + 1) {
          said.content = said.content.filter((b) => b.type === 'text' && String(b.text).startsWith('<note>\n'))
          if (!said.content.length) s.messages.pop()
          s.error = t('{error} It no longer sees that message, so what you write next starts afresh from the one before.', { error: result.error ?? '' })
        }
        return
      }
      // Searches and page reads Claude ran itself, shown in the transcript.
      for (const b of result.content.filter((x) => x.type === 'server_tool_use')) {
        const input = (b.input ?? {}) as { query?: string; url?: string }
        s.entries.push({ kind: 'tool', id: String(b.id), tool: String(b.name), title: b.name === 'web_fetch' ? `Read ${input.url ?? 'a page'}` : `Searched the web for "${input.query ?? ''}"`, status: 'done' })
      }
      if (!result.calls.length) {
        if (s.mode === 'plan') s.planFinished = true
        return
      }
      const results: Block[] = []
      for (const call of result.calls) {
        // A reply that ran out of room may have left its last call half written (a file's first
        // half, say), so that one isn't run; the model is told, and sends it again.
        const cut = result.cutOff && call === result.calls.at(-1)
        const out = signal.aborted
          ? { content: 'Stopped by the user before this ran.', error: true }
          : cut
            ? { content: 'The reply ran out of room before this call was complete, so it was not run. Send it again; if it is long, in smaller parts.', error: true }
            : await runTool(s, call, signal)
        results.push({ type: 'tool_result', tool_use_id: call.id, content: out.content, ...(out.error ? { is_error: true } : {}) })
      }
      // Words of yours in a block of their own, as in any message. They are in the transcript with that,
      // so they count as read. Not beside a search that is still to run, which they would cancel (llm.ts),
      // and not when nothing is asked after this step: then they are your next message.
      if (!signal.aborted && !stillToRun(result.content) && n < MAX_STEPS - 1) results.push(...handOver(s).flatMap(({ text, now }) => [...(now ? [{ type: 'text', text: AT_ONCE }] : []), { type: 'text', text }]))
      readAll(s)
      s.messages.push({ role: 'user', content: results })
      push(s)
      if (signal.aborted) return
    }
    s.entries.push({ kind: 'note', text: `Paused after ${MAX_STEPS} steps. Say "go on" to continue.` })
  } catch (err) {
    if (!signal.aborted) {
      noteModel(__HERE__, err)
      s.error = describeAnthropicError(err) ?? (err instanceof Error ? err.message : String(err))
    }
  } finally {
    if (yours) noteUse(s, yours, used, cost, pc ? 'pc' : 'key')
    // A stop between a call and its result would leave the transcript unanswerable; close it.
    const last = s.messages.at(-1)
    if (last?.role === 'assistant') {
      const open = last.content.filter((b) => b.type === 'tool_use')
      if (open.length) s.messages.push({ role: 'user', content: open.map((b) => ({ type: 'tool_result', tool_use_id: b.id, content: 'Stopped by the user.', is_error: true })) })
    }
  }
}

/** Waits for your decision on an approval or a question. */
function ask(s: Stored, request: Omit<CodePending, 'id'>, signal: AbortSignal, withdraw?: AbortSignal): Promise<CodeResponse> {
  const reply = live.get(s.id)
  // Stopped just before it came to ask: nobody would answer, and what waits for this call would wait
  // for good. By now another reply may be on, and it is no card of that one.
  if (!reply || signal.aborted || reply.controller.signal !== signal) return Promise.resolve({ approve: false, text: 'Stopped by the user.' })
  if (withdraw?.aborted) return Promise.resolve({ approve: false })
  const l = reply
  return new Promise((resolve) => {
    const pending: NonNullable<typeof l.pending> = {
      request: { ...request, id: randomUUID() },
      resolve: (r, answered) => {
        const current = l.pending === pending
        if (current) l.pending = null
        withdraw?.removeEventListener('abort', away)
        resolve(r)
        // A short-lived approval card has no tool id. Keep the actual answer with its own
        // request, never by looking back for the last tool. Withdrawal and Stop are silent.
        if (current && answered && !r.approve && request.kind !== 'question') {
          s.entries.push({ kind: 'note', text: request.title, decline: { id: pending.request.id, reason: typeof r.text === 'string' ? r.text : '', ...(request.changes ? { summary: true } : {}) } })
          push(s)
        }
      }
    }
    // Taken away: the card goes, and whoever asked is told no.
    function away(): void {
      if (l.pending !== pending) return
      pending.resolve({ approve: false })
      push(s)
      emit({ kind: 'list' })
    }
    l.pending = pending
    withdraw?.addEventListener('abort', away)
    push(s)
    emit({ kind: 'list' })
  })
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

async function runTool(s: Stored, call: ToolCall, signal: AbortSignal): Promise<{ content: string; error?: boolean }> {
  const i = call.input
  const path = str(i.path) || '.'
  // The folder the path is in: the project's, or one you added.
  const root = (): string => ws.placeOf(s, path).root
  const asks: Ask = (request, withdraw) => ask(s, request, signal, withdraw)
  const entry: Extract<CodeEntry, { kind: 'tool' }> = { kind: 'tool', id: call.id, tool: call.name, title: call.name, status: 'running' }
  const finish = (status: typeof entry.status, content: string, error = false): { content: string; error?: boolean } => {
    entry.status = status
    push(s)
    return { content, error }
  }
  try {
    if ('__unreadable' in i) throw new Error("The tool call's arguments weren't valid JSON. Send them again.")
    if (stripHidden(path) !== path) {
      entry.title = `${call.name} ${stripHidden(path)}`
      throw new Error("That path holds invisible characters, so it can't be shown to the user as it is written. Use the name in plain characters.")
    }
    switch (call.name) {
      case 'list_files': {
        entry.title = `Listed ${path}`
        s.entries.push(entry)
        const out = await ws.listFiles(root(), path, Math.min(4, Math.max(1, Number(i.depth) || 2)))
        entry.output = out
        return finish('done', out)
      }
      case 'read_file': {
        entry.title = `Read ${path}`
        s.entries.push(entry)
        const no = await secretGate(s, path, asks)
        if (no) return finish('declined', no)
        const out = await ws.readFile(root(), path, Number(i.offset) || 1, Number(i.limit) || 2000)
        return finish('done', out)
      }
      case 'search_files': {
        entry.title = `Searched for "${str(i.pattern)}"${i.glob ? ` in ${str(i.glob)}` : ''}`
        s.entries.push(entry)
        const out = await ws.searchFiles(root(), str(i.pattern), path, str(i.glob) || undefined, root() !== s.folder)
        entry.output = out
        return finish('done', out)
      }
      case 'update_tasks': {
        const tasks = (Array.isArray(i.tasks) ? (i.tasks as Record<string, unknown>[]) : []).slice(0, 30).map((t) => ({
          title: str(t.title).slice(0, 200),
          status: (['pending', 'doing', 'done'].includes(str(t.status)) ? str(t.status) : 'pending') as CodeTask['status']
        }))
        s.tasks = tasks.filter((t) => t.title)
        push(s)
        return { content: `Task list updated (${s.tasks.filter((t) => t.status === 'done').length} of ${s.tasks.length} done).` }
      }
      case 'edit_file':
      case 'write_file': {
        if (call.name === 'edit_file') {
          // Whether an edit's old text was found says what is in the file, a guess at a time, so a
          // file that holds keys is asked about before the edit is even tried.
          const no = await secretGate(s, path, asks)
          if (no) {
            entry.title = `Edit ${path}`
            s.entries.push(entry)
            return finish('declined', no)
          }
        }
        const before = await ws.currentText(root(), path)
        const after =
          call.name === 'write_file' ? str(i.content) : ws.applyEdit(before ?? (() => { throw new Error(`${path} doesn't exist. Use write_file to create it.`) })(), str(i.old_text), str(i.new_text), i.replace_all === true)
        const diff = lineDiff(before ?? '', after)
        const verb = before === null ? 'Created' : 'Edited'
        // Named for what it will do until it's done.
        entry.title = `${before === null ? 'Create' : 'Edit'} ${path}`
        entry.diff = diff
        s.entries.push(entry)
        // What was shown is what is written: a file that changed while you looked is left as it is.
        const no = await editGate(s, { path, before, after, diff, same: async () => (await ws.currentText(root(), path)) === before }, asks)
        if (no) return finish('declined', no.content, no.error)
        const n = s.snapshots.length + 1
        await ws.snapshot(s.id, n, s, [path])
        await ws.writeText(root(), path, after)
        entry.title = `${verb} ${path}`
        s.snapshots.push({ n, label: `${verb.toLowerCase()} ${path}`, undone: false })
        entry.snapshot = n
        const added = diff.filter((d) => d.kind === 'add').length
        const removed = diff.filter((d) => d.kind === 'del').length
        return finish('done', `${verb} ${path} (+${added} −${removed} lines).`)
      }
      case 'delete_file': {
        entry.title = `Moved ${path} to the Recycle Bin`
        s.entries.push(entry)
        const no = await deleteGate(s, path, asks)
        if (no) return finish('declined', no.content, no.error)
        const n = s.snapshots.length + 1
        await ws.snapshot(s.id, n, s, [path])
        await ws.removeFile(root(), path)
        s.snapshots.push({ n, label: `delete ${path}`, undone: false })
        entry.snapshot = n
        return finish('done', `Moved ${path} to the Recycle Bin.`)
      }
      case 'run_command': {
        const command = str(i.command).trim()
        entry.title = `Ran ${stripHidden(command)}`
        s.entries.push(entry)
        const no = await commandGate(s, command, asks)
        if (no) return finish('declined', no.content, no.error)
        entry.status = 'running'
        push(s)
        const res = await ws.runCommand(s.id, s.folder, command, Number(i.timeout_seconds) || 120)
        if (signal.aborted) return finish('error', 'Stopped by the user while it ran.', true)
        entry.output = res.output || '(no output)'
        const head = res.timedOut ? 'Timed out and was stopped.' : `Exit code ${res.code ?? ''}.`
        return finish(res.code === 0 ? 'done' : 'error', `${head}\n${res.output}`.trim(), res.code !== 0)
      }
      case 'ask_user': {
        const question = stripHidden(str(i.question))
        const options = Array.isArray(i.options) ? i.options.map((o) => stripHidden(String(o))).slice(0, 5) : []
        const q: CodeEntry = { kind: 'question', question, answer: null }
        s.entries.push(q)
        const r = await ask(s, { kind: 'question', title: 'A question', question, options }, signal)
        if (signal.aborted) {
          q.answer = 'Stopped before answering'
          return { content: 'Stopped by the user before answering.', error: true }
        }
        q.answer = r.text ?? (r.approve ? 'Yes' : 'No answer')
        push(s)
        return { content: r.text ? `The user answered: ${r.text}` : 'The user gave no answer.' }
      }
      default:
        throw new Error(`There's no tool called ${call.name}.`)
    }
  } catch (err) {
    if (!s.entries.includes(entry)) s.entries.push(entry)
    entry.output = err instanceof Error ? err.message : String(err)
    return finish('error', entry.output, true)
  }
}
