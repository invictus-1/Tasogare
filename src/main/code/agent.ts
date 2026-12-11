import { BrowserWindow, dialog } from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, parse, sep } from 'node:path'
import { app } from 'electron'
import { lineDiff, stripHidden, type CodeEntry, type CodeEvent, type CodeMode, type CodePending, type CodeResponse, type CodeSessionSummary, type CodeSessionView, type CodeTask } from '@shared/code'
import { kvDelete, kvGet, kvSet } from '../db'
import { getDefaults } from '../chat'
import { getApiKey, getProvider, modelOptions } from '../providers'
import { describeAnthropicError } from '../providers/anthropic'
import { stopEngines } from './claudeCode'
import { beginCoder, coderView, missed, runCoder, setCoder, type CoderChoices, type CoderState } from './coder'
import { forgetEngine, type EngineState, type SessionHost } from './engine'
import { commandGate, deleteGate, editGate, secretGate, type Ask } from './gate'
import { step, type Block, type Msg, type ToolCall, type ToolDef } from './llm'
import { onOpenCode } from './openCodeSetup'
import { PROMPT_VERSION, projectNotes, readInstructions, systemPrompt } from './prompt'
import { beginStory, forgetStory, renewStory, restartStory, runStory, setStory, storyView, trustStory, type StoryState } from './story'
import * as ws from './workspace'

// The Code tab's agent. A session is a folder, a model and a transcript. The agent works in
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

export interface Stored {
  id: string
  title: string
  folder: string
  providerId: string
  modelId: string
  mode: CodeMode
  allowed: string[]
  system: string
  messages: Msg[]
  entries: CodeEntry[]
  snapshots: { n: number; label: string; undone: boolean }[]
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
  /** A coding session that is, or was, run by an engine instead (coder.ts). */
  coder?: CoderState
  /** How much of the transcript Tasogare's own agent has seen, once an engine has been at work too. */
  ownSeen?: number
}

interface Live {
  controller: AbortController
  pending: { request: CodePending; resolve: (r: CodeResponse) => void } | null
}

const live = new Map<string, Live>()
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
  if (!s) throw new Error('That code session no longer exists.')
  sessions.set(id, s)
  return s
}

function save(s: Stored): void {
  s.updatedAt = Date.now()
  kvSet(key(s.id), s)
  const list = (kvGet<string[]>('code.sessions') ?? []).filter((x) => x !== s.id)
  kvSet('code.sessions', [s.id, ...list])
}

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
    providerId: s.providerId,
    modelId: s.modelId,
    mode: s.mode,
    entries: s.entries,
    pending: l?.pending?.request ?? null,
    running: !!l,
    undoable: s.snapshots.filter((x) => !x.undone).map(({ n, label }) => ({ n, label })),
    allowed: s.allowed,
    error: s.error,
    tokens: s.tokens,
    tasks: s.tasks ?? [],
    instructions: (s.coder?.on ? (s.coder.instructions ?? s.instructions) : s.instructions)?.file ?? null,
    web: !!s.web,
    webAvailable: !!s.coder?.on || providerKind(s.providerId) === 'anthropic',
    planReady: !!s.planFinished && s.mode === 'plan' && !l,
    story: storyView(s),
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
  save(s)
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
  return view(load(id))
}

/** A new session in a folder (chosen with a dialog when none is given); null if cancelled. */
export async function newSession(win: BrowserWindow | null, folder?: string, story = false): Promise<CodeSessionView | null> {
  let chosen = folder
  if (!chosen) {
    const options: Electron.OpenDialogOptions = { title: story ? 'Choose the folder your story is in' : 'Choose the project folder', properties: ['openDirectory'] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    chosen = result.filePaths[0]
  }
  if (!existsSync(chosen)) throw new Error("That folder doesn't exist.")
  const problem = folderProblem(chosen)
  if (problem) throw new Error(problem)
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
  if (live.has(id)) throw new Error('Stop the reply first, or wait for it.')
  return s
}

/** What runs a coding session: Tasogare's own agent, or Claude Code, and then who pays and with which model. */
export function setAgent(id: string, patch: CoderChoices): CodeSessionView {
  const s = idle(id)
  setCoder(s, patch)
  push(s)
  return view(s)
}

/** A Story mode session's own choices: who pays, the model, how hard it thinks, and whether saves ask. */
export function setStoryOptions(id: string, patch: Parameters<typeof setStory>[1]): CodeSessionView {
  // Asking before saves can be changed at any moment; the rest belongs to the next message.
  const s = Object.keys(patch).every((k) => k === 'askSaves') ? load(id) : idle(id)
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

export async function deleteSession(id: string): Promise<void> {
  stop(id)
  const forgotten = sessions.get(id) ?? kvGet<Stored>(key(id))
  if (forgotten?.story) forgetStory(forgotten)
  forgetEngine(forgotten?.coder)
  kvDelete(key(id))
  sessions.delete(id)
  kvSet('code.sessions', (kvGet<string[]>('code.sessions') ?? []).filter((x) => x !== id))
  // Its snapshots are Tasogare's own copies, not your files.
  await fs.rm(join(app.getPath('userData'), 'code-snapshots', id), { recursive: true, force: true })
  emit({ kind: 'list' })
}

/** Stops every session and every command: Tasogare is closing, and nothing it started should go on without it. */
export function stopAll(): void {
  for (const id of [...live.keys()]) stop(id)
  ws.stopAll()
  stopEngines()
}

export function stop(id: string): void {
  const l = live.get(id)
  if (!l) return
  l.controller.abort()
  ws.stopCommand(id)
  l.pending?.resolve({ approve: false, text: 'Stopped by the user.' })
}

export function respond(id: string, pendingId: string, response: CodeResponse): void {
  const p = live.get(id)?.pending
  if (p && p.request.id === pendingId) p.resolve(response)
}

/** Undoes the newest change (or every change) still in place. */
export async function undo(id: string, all: boolean): Promise<CodeSessionView> {
  const s = load(id)
  if (live.has(id)) throw new Error('Stop the agent before undoing.')
  const open = s.snapshots.filter((x) => !x.undone).reverse()
  for (const snap of all ? open : open.slice(0, 1)) {
    const files = await ws.restore(id, snap.n, s.folder)
    snap.undone = true
    for (const e of s.entries) if ((e.kind === 'tool' || e.kind === 'scene') && e.snapshot === snap.n) e.status = 'undone'
    s.entries.push({ kind: 'note', text: `Undid: ${snap.label}` })
    s.notes.push(`The ${s.story ? 'author' : 'user'} undid your change "${snap.label}"; ${files.join(', ')} ${files.length === 1 ? 'is' : 'are'} back as before it.`)
  }
  push(s)
  return view(s)
}

/**
 * Goes back to just before one of your messages: every file changed since is put back, and the
 * conversation is cut there (what came before stays, so it still reads from the cache). Returns
 * the message, for the message box.
 */
export async function rewind(id: string, entryIndex: number): Promise<{ view: CodeSessionView; text: string }> {
  const s = load(id)
  if (live.has(id)) throw new Error('Stop the agent before rewinding.')
  const entry = s.entries[entryIndex]
  if (entry?.kind !== 'user' || !entry.checkpoint) throw new Error("This message can't be rewound to.")
  const cp = entry.checkpoint
  const later = s.snapshots.slice(cp.snapshots)
  for (const snap of [...later].reverse()) if (!snap.undone) await ws.restore(id, snap.n, s.folder)
  for (const snap of later) await fs.rm(join(app.getPath('userData'), 'code-snapshots', id, String(snap.n)), { recursive: true, force: true })
  s.snapshots = s.snapshots.slice(0, cp.snapshots)
  s.messages = s.messages.slice(0, cp.messages)
  s.entries = s.entries.slice(0, cp.entries)
  s.notes = []
  s.error = null
  s.planFinished = false
  const st = s.story ?? s.coder
  if (st) {
    // The engine's copy goes back too: the next message goes on from there in a copy of its own,
    // so what came before it is still read from the cache.
    st.engine = cp.engine ?? null
    st.fork = !!cp.engine
    if (s.story && !cp.engine) renewStory(s)
  }
  if (s.coder) {
    s.coder.seen = Math.min(s.coder.seen, cp.entries)
    delete s.coder.skills
  }
  if (s.ownSeen !== undefined) s.ownSeen = Math.min(s.ownSeen, cp.entries)
  push(s)
  emit({ kind: 'list' })
  return { view: view(s), text: entry.text }
}

/** Fills a session's transcript and task list (the README screenshots' demo work, never a real session). */
export function showcaseSession(id: string, patch: { title: string; entries: CodeEntry[]; tasks: CodeTask[] }): CodeSessionView {
  const s = load(id)
  Object.assign(s, patch)
  push(s)
  emit({ kind: 'list' })
  return view(s)
}

/**
 * What has changed since a conversation was last told: the mode, and the project's notes. Each
 * conversation (Tasogare's agent's, an engine's) is told for itself.
 */
function changesOf(s: Stored, told: { lastMode?: CodeMode; instructions?: Stored['instructions'] }): string[] {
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
  return changes
}

/** Your message; starts the agent if it isn't already working. */
export function send(id: string, text: string): CodeSessionView {
  const s = load(id)
  if (live.has(id)) throw new Error('The agent is still working. Stop it first, or wait.')
  if (!text.trim()) return view(s)
  if (!existsSync(s.folder)) throw new Error("This session's folder is gone, so the agent has nowhere to work.")
  const problem = folderProblem(s.folder)
  if (problem) throw new Error(problem)
  if (s.story) return sendStory(s, text)
  if (s.coder?.on) return sendCoder(s, text)
  if ((s.promptVersion ?? 1) < PROMPT_VERSION) {
    // A session from before the current rules is given them now, with the project's notes as they stand.
    const now = readInstructions(s.folder)
    s.system = systemPrompt(s.folder, now)
    s.instructions = now && { file: now.file, hash: now.hash }
    s.promptVersion = PROMPT_VERSION
  }
  // Anything to tell the model goes with this message, so the transcript only grows and the cache holds.
  const told = [...(s.ownSeen === undefined ? [] : missed(s.entries.slice(s.ownSeen))), ...s.notes, ...changesOf(s, s)]
  const notes = told.length ? [{ type: 'text', text: `<note>\n${told.join('\n\n')}\n</note>` }] : []
  s.notes = []
  s.planFinished = false
  const checkpoint = { messages: s.messages.length, snapshots: s.snapshots.length, entries: s.entries.length, ...(s.coder ? { engine: s.coder.engine } : {}) }
  // After a stop, the transcript can end on tool results that were never sent; this message joins them.
  const last = s.messages.at(-1)
  if (last?.role === 'user') last.content.push(...notes, { type: 'text', text })
  else s.messages.push({ role: 'user', content: [...notes, { type: 'text', text }] })
  s.entries.push({ kind: 'user', text, checkpoint })
  if (s.entries.filter((e) => e.kind === 'user').length === 1) s.title = text.trim().split('\n')[0].slice(0, 60) || s.title
  s.error = null
  const controller = new AbortController()
  live.set(id, { controller, pending: null })
  push(s)
  emit({ kind: 'list' })
  void loop(s, controller.signal).finally(() => {
    live.delete(id)
    if (s.ownSeen !== undefined) s.ownSeen = s.entries.length
    // Deleted while it ran: saving it now would bring it back.
    if (sessions.get(id) === s) push(s)
    emit({ kind: 'list' })
  })
  return view(s)
}

function sendStory(s: Stored, text: string): CodeSessionView {
  if (!storyView(s)?.trusted && !s.story!.engine) throw new Error("Read the folder's rules and agree to them first.")
  return sendEngine(s, s.story!, text, s.notes, (before, notes, signal) => runStory(s, text, notes, before, signal, hostOf(s)))
}

/** Tasogare's tools that an engine has beside its own: it has none that ask you, or that delete to the Recycle Bin. */
const BESIDE = TOOLS.filter((t) => ['ask_user', 'update_tasks', 'delete_file'].includes(t.name))

function sendCoder(s: Stored, text: string): CodeSessionView {
  const st = s.coder!
  // One that begins is given the project's notes with its rules.
  if (!st.engine) st.instructions = ((now) => now && { file: now.file, hash: now.hash })(readInstructions(s.folder))
  const was = st.lastMode
  const notes = [...s.notes, ...changesOf(s, st)]
  s.planFinished = false
  return sendEngine(s, st, text, notes, (before, told, signal) =>
    runCoder(s, text, told, before, signal, { ...hostOf(s), tools: BESIDE, call: (name, input, id) => runTool(s, { id, name, input }, signal) }).then((sent) => {
      // Never sent, so it hasn't been told of the mode either.
      if (!sent) st.lastMode = was
      return sent
    })
  )
}

const hostOf = (s: Stored): SessionHost => ({ push: () => sessions.get(s.id) === s && push(s), emit, ask: (request) => ask(s, request) })

/** A message to an engine, which keeps the conversation itself, so only your words and what is new go. */
function sendEngine(s: Stored, st: EngineState, text: string, notes: string[], run: (before: CodeEntry[], notes: string[], signal: AbortSignal) => Promise<boolean>): CodeSessionView {
  const untold = s.notes
  const before = [...s.entries]
  s.notes = []
  st.unsent = null
  s.entries.push({ kind: 'user', text, checkpoint: { messages: s.messages.length, snapshots: s.snapshots.length, entries: s.entries.length, engine: st.engine } })
  if (before.every((e) => e.kind !== 'user')) s.title = text.trim().split('\n')[0].slice(0, 60) || s.title
  s.error = null
  const controller = new AbortController()
  live.set(s.id, { controller, pending: null })
  push(s)
  emit({ kind: 'list' })
  void run(before, notes, controller.signal)
    .catch((err) => {
      if (!controller.signal.aborted) s.error = err instanceof Error ? err.message : String(err)
      return false
    })
    .then((sent) => {
      // Started and cut short, it is part of the conversation; stopped before that, it never was:
      // your words go back in the box, and what was to be told goes with the next message.
      if (sent || s.entries.length > before.length + 1) return
      s.entries.splice(before.length)
      s.notes = [...untold, ...s.notes]
      st.unsent = text
    })
    .finally(() => {
      live.delete(s.id)
      if (sessions.get(s.id) === s) push(s)
      emit({ kind: 'list' })
    })
  return view(s)
}

async function loop(s: Stored, signal: AbortSignal): Promise<void> {
  try {
    for (let n = 0; n < MAX_STEPS; n++) {
      if (signal.aborted) return
      const config = getProvider(s.providerId)
      const entry: CodeEntry = { kind: 'assistant', text: '' }
      s.entries.push(entry)
      push(s)
      const result = await step({
        config,
        apiKey: getApiKey(config.id),
        modelId: s.modelId,
        options: modelOptions(s.providerId, s.modelId),
        system: s.system,
        messages: s.messages,
        tools: TOOLS,
        web: !!s.web && config.kind === 'anthropic',
        signal,
        onText: (delta) => {
          entry.text += delta
          emit({ kind: 'text', sessionId: s.id, delta })
        }
      })
      entry.text = result.text
      if (!entry.text) s.entries.splice(s.entries.indexOf(entry), 1)
      s.messages.push({ role: 'assistant', content: result.content })
      s.tokens.input += result.usage.input + result.usage.cacheWrite
      s.tokens.output += result.usage.output
      s.tokens.cacheRead += result.usage.cacheRead
      if (result.error) s.error = result.error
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
      s.messages.push({ role: 'user', content: results })
      push(s)
      if (signal.aborted) return
    }
    s.entries.push({ kind: 'note', text: `Paused after ${MAX_STEPS} steps. Say "go on" to continue.` })
  } catch (err) {
    if (!signal.aborted) s.error = describeAnthropicError(err) ?? (err instanceof Error ? err.message : String(err))
  } finally {
    // A stop between a call and its result would leave the transcript unanswerable; close it.
    const last = s.messages.at(-1)
    if (last?.role === 'assistant') {
      const open = last.content.filter((b) => b.type === 'tool_use')
      if (open.length) s.messages.push({ role: 'user', content: open.map((b) => ({ type: 'tool_result', tool_use_id: b.id, content: 'Stopped by the user.', is_error: true })) })
    }
  }
}

/** Waits for your decision on an approval or a question. */
function ask(s: Stored, request: Omit<CodePending, 'id'>): Promise<CodeResponse> {
  const l = live.get(s.id)!
  return new Promise((resolve) => {
    l.pending = {
      request: { ...request, id: randomUUID() },
      resolve: (r) => {
        l.pending = null
        resolve(r)
      }
    }
    push(s)
    emit({ kind: 'list' })
  })
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

async function runTool(s: Stored, call: ToolCall, signal: AbortSignal): Promise<{ content: string; error?: boolean }> {
  const i = call.input
  const path = str(i.path) || '.'
  const asks: Ask = (request) => ask(s, request)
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
        const out = await ws.listFiles(s.folder, path, Math.min(4, Math.max(1, Number(i.depth) || 2)))
        entry.output = out
        return finish('done', out)
      }
      case 'read_file': {
        entry.title = `Read ${path}`
        s.entries.push(entry)
        const no = await secretGate(s, path, asks)
        if (no) return finish('declined', no)
        const out = await ws.readFile(s.folder, path, Number(i.offset) || 1, Number(i.limit) || 2000)
        return finish('done', out)
      }
      case 'search_files': {
        entry.title = `Searched for "${str(i.pattern)}"${i.glob ? ` in ${str(i.glob)}` : ''}`
        s.entries.push(entry)
        const out = await ws.searchFiles(s.folder, str(i.pattern), str(i.path) || '.', str(i.glob) || undefined)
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
        const before = await ws.currentText(s.folder, path)
        const after =
          call.name === 'write_file' ? str(i.content) : ws.applyEdit(before ?? (() => { throw new Error(`${path} doesn't exist. Use write_file to create it.`) })(), str(i.old_text), str(i.new_text), i.replace_all === true)
        const diff = lineDiff(before ?? '', after)
        const verb = before === null ? 'Created' : 'Edited'
        // Named for what it will do until it's done.
        entry.title = `${before === null ? 'Create' : 'Edit'} ${path}`
        entry.diff = diff
        s.entries.push(entry)
        const no = await editGate(s, { path, before, after, diff }, asks)
        if (no) return finish('declined', no.content, no.error)
        const n = s.snapshots.length + 1
        await ws.snapshot(s.id, n, s.folder, [path])
        await ws.writeText(s.folder, path, after)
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
        await ws.snapshot(s.id, n, s.folder, [path])
        await ws.removeFile(s.folder, path)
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
        const head = res.timedOut ? 'Timed out and was stopped.' : `Exit code ${res.code}.`
        return finish(res.code === 0 ? 'done' : 'error', `${head}\n${res.output}`.trim(), res.code !== 0)
      }
      case 'ask_user': {
        const question = stripHidden(str(i.question))
        const options = Array.isArray(i.options) ? i.options.map((o) => stripHidden(String(o))).slice(0, 5) : []
        const q: CodeEntry = { kind: 'question', question, answer: null }
        s.entries.push(q)
        const r = await ask(s, { kind: 'question', title: 'A question', question, options })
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
