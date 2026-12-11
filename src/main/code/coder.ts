import { homedir } from 'node:os'
import { join } from 'node:path'
import { HIDDEN_NOTE, hiddenCharacters, lineDiff, SECRET_GLOBS, stripHidden, type CodeEntry } from '@shared/code'
import type { EngineView } from '@shared/story'
import { kvGet, kvSet } from '../db'
import type { Stored } from './agent'
import { accountFolder, MAIN } from './claudeAccounts'
import type { CodingTurn, EngineCall } from './claudeCode'
import { beginEngine, choicesOf, engineView, recap, runEngine, setEngine, type EngineChoices, type EngineState, type SessionHost } from './engine'
import { commandGate, editGate, secretGate, type Refusal } from './gate'
import type { ToolDef } from './llm'
import { enginePrompt, readInstructions } from './prompt'
import * as ws from './workspace'

// A coding session that Claude Code runs, instead of Tasogare's own agent (agent.ts). It works with
// its own prompt and its own tools, so it codes as it does anywhere else; but every call it makes
// is held until it has been through the same checks as the agent's (gate.ts), its helpers' calls
// too. A call Tasogare doesn't know is refused, and so is one whose check fails or is never
// answered (claudeCode.ts).
//
// What runs is what was checked: the engine is handed the path as the disk spells it and the
// command as it was shown, never its own spelling of them, which it might read differently ("~" is
// your user folder to Claude Code). An edit is worked out here first, so you see the change as it
// will be, and compared with the file afterwards.

export interface CoderState extends EngineState {
  /** This session is run by the engine; off, by Tasogare's own agent. */
  on: boolean
  /** The rules its conversation began with. */
  system: string
  /** How much of the transcript its conversation holds. */
  seen: number
  instructions?: Stored['instructions']
  lastMode?: Stored['mode']
}

export interface CoderChoices extends EngineChoices {
  agent?: 'own' | 'claude'
}

const CHOICES = 'code.choices'

const fresh = (last: CoderChoices): CoderState => ({ ...beginEngine({ ...last, runner: 'claude', open: null }), on: true, system: '', seen: 0 })

/** What a new session begins with: the engine, when that was your last choice. */
export function beginCoder(): CoderState | undefined {
  const last = kvGet<CoderChoices>(CHOICES)
  return last?.agent === 'claude' ? fresh(last) : undefined
}

export function setCoder(s: Stored, patch: CoderChoices): void {
  if (s.story) return
  if (patch.agent === 'own' && s.coder) s.coder.on = false
  if (patch.agent === 'claude') {
    s.coder ??= fresh(kvGet<CoderChoices>(CHOICES) ?? {})
    s.coder.on = true
    // What Tasogare's agent has seen so far, for when it is its turn again.
    s.ownSeen ??= s.entries.length
  }
  const { billing, account, model, effort } = patch
  if (s.coder) setEngine(s.coder, { billing, account, model, effort })
  kvSet(CHOICES, { ...(s.coder ? choicesOf(s.coder) : {}), agent: s.coder?.on ? 'claude' : 'own' })
}

export const coderView = (s: Stored): EngineView | null => (s.coder?.on ? engineView(s.coder) : null)

/** What happened in the session while another agent was at work in it. */
export function missed(entries: CodeEntry[]): string[] {
  if (!entries.some((e) => e.kind === 'user')) return []
  return [`Another agent worked in this session since your last turn, so files may have changed; read them again before you edit. What was said and done:\n\n${recap(entries, 'user', false)}`]
}

/** The engine's own tools that Tasogare knows how to check. Anything else is never given to it. */
export const CODER_TOOLS = ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'PowerShell', 'Agent', 'WebSearch', 'WebFetch']

type ToolEntry = Extract<CodeEntry, { kind: 'tool' }>

interface Change {
  path: string
  before: string | null
  after: string
  snapshot: number
  over: Promise<void>
  finished: () => void
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
// Claude Code keeps a file's own line ends and shows the model plain ones.
const plainLines = (text: string): string => text.replace(/\r\n/g, '\n')
const MAX_SHOWN = 30_000
const STOPPED = 'Stopped by the user before this ran.'
const WEB_OFF = 'The web is off for this session. The user can turn it on at the top of the page; work without it, or ask them to.'

/** A result without what can't be seen in it; null when there was nothing to take out. */
export function cleaned(value: unknown): unknown {
  let found = false
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      if (!hiddenCharacters(v)) return v
      found = true
      return stripHidden(v)
    }
    if (Array.isArray(v)) return v.map(walk)
    return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v
  }
  const clean = walk(value)
  return found ? clean : null
}

/** A result as the transcript keeps it: a command's output, or what a search found. */
function shownResult(tool: string, response: unknown): string | undefined {
  const r = (response ?? {}) as { stdout?: unknown; stderr?: unknown; content?: unknown; filenames?: unknown }
  if (tool === 'PowerShell') return ws.plainOutput([str(r.stdout), str(r.stderr)].filter(Boolean).join('\n')).slice(0, MAX_SHOWN).trimEnd() || '(no output)'
  if (tool !== 'Grep' && tool !== 'Glob') return undefined
  const found = str(r.content) || (Array.isArray(r.filenames) ? r.filenames.join('\n') : '')
  return stripHidden(found).slice(0, MAX_SHOWN) || 'No matches.'
}

/** Whether a pattern could look outside the folder: a drive, a leading slash or "~", or a ".." step. */
const leavesFolder = (pattern: string): boolean => /^\s*([a-z]:|[\\/~])|(^|[\\/{,\s])\.\.([\\/},\s]|$)|[{,]\s*([a-z]:|[\\/~])/i.test(pattern)

/** The checks for one message's calls. */
export function coderGate(s: Stored, signal: AbortSignal, host: SessionHost): CodingTurn & { inTurn<T>(work: () => Promise<T>): Promise<T>; end(): Promise<void> } {
  const root = s.folder
  const entries = new Map<string, ToolEntry>()
  const changes = new Map<string, Change>()
  // Helpers work at the same time, and there is one of you: one call is checked at a time.
  let last: Promise<unknown> = Promise.resolve()
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work)
    last = mine.catch(() => {})
    return mine
  }
  const place = (path: string): { full: string; path: string } => {
    const full = ws.inside(root, path)
    return { full, path: ws.shown(root, full) }
  }

  /** A long result, which Claude Code keeps in a file of this conversation's own and has the model read there. */
  const keptResult = (path: string, session: string): string | null => {
    try {
      const home = ws.real(accountFolder(s.coder?.account ?? MAIN) ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'))
      if (!path.toLowerCase().startsWith(home.toLowerCase())) return null
      const full = ws.real(path)
      const rest = full.toLowerCase().startsWith(`${home}\\projects\\`.toLowerCase()) ? full.slice(home.length + 1).split('\\') : []
      return rest.length === 5 && rest[2] === session && rest[3] === 'tool-results' ? full : null
    } catch {
      return null
    }
  }

  const decide = async (call: EngineCall, entry: ToolEntry): Promise<{ input: Record<string, unknown> } | Refusal> => {
    const i = call.input
    // Named before it is checked, so a refusal says what was refused.
    const name = (text: string): void => void (entry.title = call.helper ? `Helper · ${stripHidden(text)}` : stripHidden(text))
    const show = (text: string): void => {
      name(text)
      s.entries.push(entry)
      host.push()
    }
    switch (call.name) {
      case 'Read': {
        const kept = keptResult(str(i.file_path), call.session)
        if (kept) {
          show('Read a long result')
          return { input: { ...i, file_path: kept } }
        }
        name(`Read ${str(i.file_path)}`)
        const at = place(str(i.file_path))
        show(`Read ${at.path}`)
        const no = await secretGate(s, at.path, host.ask)
        return no ? { content: no } : { input: { ...i, file_path: at.full } }
      }
      case 'Glob': {
        const pattern = str(i.pattern)
        name(`Looked for ${pattern}`)
        if (leavesFolder(pattern)) throw new Error('A pattern stays inside the project folder: no drive, no leading slash and no "..".')
        const at = place(str(i.path) || '.')
        show(`Looked for ${pattern}`)
        return { input: { pattern, path: at.full } }
      }
      case 'Grep': {
        const what = `Searched for "${str(i.pattern)}"${i.glob ? ` in ${str(i.glob)}` : ''}`
        name(what)
        const at = place(str(i.path) || '.')
        show(what)
        const no = await secretGate(s, at.path, host.ask)
        if (no) return { content: no }
        // Files that hold keys are read one at a time, when you allow it, never swept up by a search.
        return { input: { ...i, path: at.full, glob: [str(i.glob), ...SECRET_GLOBS].filter(Boolean).join(' ') } }
      }
      case 'Edit':
      case 'Write': {
        const edit = call.name === 'Edit'
        name(`${edit ? 'Edit' : 'Write'} ${str(i.file_path)}`)
        const at = place(str(i.file_path))
        ws.changeable(root, at.path)
        // Two at once on one file: the second is worked out from what the first leaves.
        const busy = [...changes.values()].find((c) => c.path.toLowerCase() === at.path.toLowerCase())
        if (busy) await Promise.race([busy.over, new Promise((r) => setTimeout(r, 15_000))])
        if (edit) {
          const no = await secretGate(s, at.path, host.ask)
          if (no) {
            show(`Edit ${at.path}`)
            return { content: no }
          }
        }
        const raw = await ws.currentText(root, at.path)
        const before = raw === null ? null : plainLines(raw)
        if (edit && before === null) throw new Error(`${at.path} doesn't exist. Use Write to create it.`)
        const after = edit ? ws.applyEdit(before!, plainLines(str(i.old_string)), plainLines(str(i.new_string)), i.replace_all === true) : plainLines(str(i.content))
        entry.diff = lineDiff(before ?? '', after)
        show(`${before === null ? 'Create' : 'Edit'} ${at.path}`)
        const no = await editGate(s, { path: at.path, before, after, diff: entry.diff }, host.ask)
        if (no) return no
        if (signal.aborted) return { content: STOPPED }
        const n = s.snapshots.length + 1
        await ws.snapshot(s.id, n, root, [at.path])
        await ws.ownFile(root, at.path)
        s.snapshots.push({ n, label: `${before === null ? 'create' : 'edit'} ${at.path}`, undone: false })
        entry.snapshot = n
        let finished = (): void => {}
        const over = new Promise<void>((r) => (finished = r))
        changes.set(call.id, { path: at.path, before, after, snapshot: n, over, finished })
        return { input: edit ? { file_path: at.full, old_string: str(i.old_string), new_string: str(i.new_string), replace_all: i.replace_all === true } : { file_path: at.full, content: str(i.content) } }
      }
      case 'PowerShell': {
        const command = str(i.command).trim()
        show(`Ran ${command}`)
        const no = await commandGate(s, command, host.ask)
        if (no) return no
        const limit = Number(i.timeout)
        return { input: { command, description: stripHidden(str(i.description)) || 'Command', ...(limit > 0 ? { timeout: Math.min(600_000, limit) } : {}) } }
      }
      case 'Agent': {
        show(`Sent a helper: ${str(i.description)}`)
        // Only what names the work: a helper gets no copy of the project, and no rules, of its own.
        return { input: Object.fromEntries(['description', 'prompt', 'subagent_type', 'model'].flatMap((k) => (i[k] === undefined ? [] : [[k, i[k]]]))) }
      }
      case 'WebSearch': {
        show(`Searched the web for "${str(i.query)}"`)
        return s.web ? { input: i } : { content: WEB_OFF, error: true }
      }
      case 'WebFetch': {
        const url = str(i.url)
        show(`Read ${url}`)
        if (!s.web) return { content: WEB_OFF, error: true }
        if (stripHidden(url) !== url || !/^https?:\/\/[^\s]+$/i.test(url)) throw new Error("That isn't a web address that can be opened.")
        // An address can carry words out of the folder with it, so one you didn't write yourself is shown first.
        if (!s.entries.some((e) => e.kind === 'user' && e.text.split(/[\s<>"')\]]+/).includes(url))) {
          const r = await host.ask({ kind: 'page', title: 'Open a web page', command: url })
          if (!r.approve) return { content: `The user didn't let you open that page.${r.text ? ` They said: ${r.text}` : ''}` }
        }
        return { input: { url, prompt: str(i.prompt) } }
      }
      default:
        throw new Error(`${call.name} isn't available in Tasogare.`)
    }
  }

  /** An edit is over: what is in the file now decides what is said of it and whether there is anything to undo. */
  const settle = async (entry: ToolEntry, change: Change, error?: string): Promise<void> => {
    const raw = await ws.currentText(root, change.path).catch(() => null)
    const now = raw === null ? null : plainLines(raw)
    if (now === change.before && now !== change.after) {
      const kept = s.snapshots.find((x) => x.n === change.snapshot)
      if (kept) kept.undone = true
      delete entry.snapshot
      entry.status = 'error'
      entry.output = error ?? 'The file is as it was.'
    } else {
      entry.status = 'done'
      entry.title = entry.title.replace(/\b(Edit|Create) /, (_, verb: string) => (verb === 'Edit' ? 'Edited ' : 'Created '))
      if (now !== change.after) {
        entry.diff = lineDiff(change.before ?? '', now ?? '')
        s.entries.push({ kind: 'note', text: `${change.path} isn't quite as it was shown before the change. Open "${entry.title}" to see what changed in it.` })
      }
    }
    change.finished()
  }

  return {
    folder: ws.real(root),
    builtin: CODER_TOOLS,
    inTurn,
    async gate(call) {
      const entry: ToolEntry = { kind: 'tool', id: call.id, tool: call.name, title: call.name, status: 'running' }
      entries.set(call.id, entry)
      const refuse = (content: string, status: ToolEntry['status']): { refuse: string } => {
        if (!s.entries.includes(entry)) s.entries.push(entry)
        entry.status = status
        host.push()
        return { refuse: content }
      }
      try {
        const out = await inTurn(async () => (signal.aborted ? { content: STOPPED } : decide(call, entry)))
        if ('input' in out) return out
        return refuse(out.content, 'declined')
      } catch (err) {
        entry.output = err instanceof Error ? err.message : String(err)
        return refuse(entry.output, 'error')
      }
    },
    async ran(id, { response, error }) {
      const entry = entries.get(id)
      if (!entry) return {}
      const change = changes.get(id)
      if (change) {
        await settle(entry, change, error)
        changes.delete(id)
      } else {
        entry.status = error === undefined ? 'done' : 'error'
        entry.output = error === undefined ? shownResult(entry.tool, response) : ws.plainOutput(error).slice(0, MAX_SHOWN)
      }
      host.push()
      const clean = error === undefined ? cleaned(response) : null
      return clean === null ? {} : { output: clean, note: HIDDEN_NOTE }
    },
    async end() {
      // Cut short between your yes and the work: nothing is left to undo that never was.
      for (const [id, change] of changes) await settle(entries.get(id)!, change, 'Stopped before it was done.')
      changes.clear()
      for (const entry of entries.values())
        if (entry.status === 'running') {
          entry.status = 'error'
          entry.output ??= 'Stopped before it finished.'
        }
    }
  }
}

export interface CoderHost extends SessionHost {
  /** Tasogare's own tools that go with the engine's: questions, the task list, and deleting to the Recycle Bin. */
  tools: ToolDef[]
  call(name: string, input: Record<string, unknown>, id: string): Promise<{ content: string; error?: boolean }>
}

/** Runs the engine on your message; says whether the message was sent. */
export async function runCoder(s: Stored, text: string, notes: string[], before: CodeEntry[], signal: AbortSignal, host: CoderHost): Promise<boolean> {
  const st = s.coder!
  const gate = coderGate(s, signal, host)
  try {
    const sent = await runEngine(s, st, {
      text,
      notes: [...(st.engine ? missed(before.slice(st.seen)) : []), ...notes],
      signal,
      host,
      system: () => st.system,
      opening: async () => {
        // A conversation that begins takes the project's notes as they are now.
        const now = readInstructions(s.folder)
        st.system = enginePrompt(s.folder, now)
        st.instructions = now && { file: now.file, hash: now.hash }
        return [recap(before, 'user')]
      },
      tools: host.tools,
      call: (name, input, id) => gate.inTurn(async () => (signal.aborted ? { content: STOPPED, error: true } : host.call(name, input, id))),
      coding: gate,
      words: {
        moved: (where) => `This session now goes on in ${where}, which was given the recent part.`,
        summed: 'The conversation grew long, so Claude Code summarized its earlier part.'
      }
    })
    if (sent && s.mode === 'plan' && !signal.aborted && !s.error) s.planFinished = true
    return sent
  } finally {
    await gate.end()
    st.seen = s.entries.length
  }
}
