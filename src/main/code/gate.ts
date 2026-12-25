import { existsSync } from 'node:fs'
import { commandRisk, editRisk, secretFile, stripHidden, type CodePending, type CodeResponse, type DiffLine } from '@shared/code'
import type { Stored } from './agent'
import * as ws from './workspace'
import { t } from '@shared/words'

// What has to come to you before it happens. Tasogare's own agent (agent.ts) and an engine with
// tools of its own (coder.ts) go through the same checks, so the Code tab's modes and promises
// hold whichever is at work.

/** Puts a question to you. If `withdraw` fires before you answer, the question is taken away. */
export type Ask = (request: Omit<CodePending, 'id'>, withdraw?: AbortSignal) => Promise<CodeResponse>

/** Why something isn't done, for the model; `error` when the mode rules it out, rather than you. */
export interface Refusal {
  content: string
  error?: boolean
}

const PLAN_ONLY = 'Plan mode: nothing is changed or run yet. Put this step in the plan; the user approves the plan before anything happens.'
const declined = (r: CodeResponse): string => `The user declined.${r.text ? ` They said: ${r.text}` : ''}`

/**
 * Files that hold keys are read only when you say so, whatever the mode: what the agent reads is
 * sent to the model, and from then on a line in any file or page it reads could ask for it back.
 * Returns what to tell the model when you say no, or null to go on.
 */
export async function secretGate(s: Stored, path: string, ask: Ask): Promise<string | null> {
  const { full, path: rel } = ws.placeOf(s, path)
  if (!secretFile(rel) || !existsSync(full)) return null
  const seen = rel.toLowerCase()
  if (s.secretsRead?.includes(seen)) return null
  const r = await ask({ kind: 'read', title: `Read ${path}`, path, risk: t('it holds keys or passwords, and what the agent reads is sent to the model') })
  if (!r.approve) return `The user didn't let you read ${path}, which holds keys or passwords.${r.text ? ` They said: ${r.text}` : ''} Work without its contents.`
  s.secretsRead = [...(s.secretsRead ?? []), seen]
  keyInView(s, t('the agent has read a file that holds keys'))
  return null
}

/** With a key in the conversation, a web search is a way out for it. */
export function keyInView(s: Stored, why: string): void {
  if (!s.web) return
  s.web = false
  s.entries.push({ kind: 'note', text: t('Web search is off for this session now that {why}. You can turn it back on.', { why }) })
}

/** A change to a file: by the mode, by you, or let through. */
export async function editGate(s: Stored, change: { path: string; before: string | null; after: string; diff: DiffLine[]; same: () => Promise<boolean> }, ask: Ask): Promise<Refusal | null> {
  const { path, before, after, diff, same } = change
  // What you approve has to be what is written, so a file you change while the question waits
  // takes the question away, and a change in the moment before you click is caught after it.
  const moved: Refusal = { content: `The user changed ${path} while this change was waiting for them, so it wasn't made. Read the file again and redo the change if it's still needed.`, error: true }
  const changedNote = (): Refusal => {
    s.entries.push({ kind: 'note', text: t("{path} changed while the change to it was waiting, so the change wasn't made.", { path }) })
    return moved
  }
  if (s.mode === 'read') return { content: 'This session is read-only: describe the change instead of making it.', error: true }
  if (s.mode === 'plan') return { content: PLAN_ONLY, error: true }
  // Some files are run or obeyed without anyone asking (a git hook, an editor's tasks, npm's
  // scripts, the notes an agent reads), so a change to one is yours to see whatever the mode.
  const risk = editRisk(ws.placeOf(s, path).path, before, after)
  if (s.mode !== 'ask' && !risk) {
    s.unseen = (s.unseen ?? 0) + 1
    return null
  }
  const withdraw = new AbortController()
  let changed = false
  let looking = false
  const watch = setInterval(() => {
    if (looking) return
    looking = true
    void same()
      .then((ok) => {
        if (!ok && !withdraw.signal.aborted) {
          changed = true
          withdraw.abort()
        }
      })
      .catch(() => undefined)
      .finally(() => (looking = false))
  }, 700)
  let r: CodeResponse
  try {
    r = await ask({ kind: before === null ? 'write' : 'edit', title: `${before === null ? 'Create' : 'Edit'} ${path}`, path, diff, risk: risk ?? undefined }, withdraw.signal)
  } finally {
    clearInterval(watch)
  }
  if (changed) return changedNote()
  if (!r.approve) return { content: declined(r) }
  if (!(await same().catch(() => false))) return changedNote()
  if (r.always && !risk) s.mode = 'edits'
  return null
}

/** A command, shown exactly as it will run. */
export async function commandGate(s: Stored, command: string, ask: Ask): Promise<Refusal | null> {
  if (s.mode === 'read') return { content: 'This session is read-only: suggest the command instead.', error: true }
  if (s.mode === 'plan') return { content: PLAN_ONLY, error: true }
  // What you approve has to be what runs, so a command with characters you can't see isn't shown at all.
  // A carriage return on its own ends a line for PowerShell but may show as nothing at all.
  if (stripHidden(command) !== command || /\r(?!\n)/.test(command))
    throw new Error('That command holds invisible characters, so it could not be shown to the user as it would run. It was not run. Send it again in plain characters.')
  const trap = ws.gitTraps(s.folder, command)
  const risk = commandRisk(command, trap ? [trap] : [], (tool) => ws.hasTool(s.folder, tool))
  const allowed = s.allowed.includes(command)
  // An allowed command runs whatever the project's files say at the time ("npm test" runs the
  // test script), so after edits nobody looked at, it asks once more.
  const stale = allowed && !risk && (s.unseen ?? 0) > (s.allowedSeen?.[command] ?? 0)
  if (risk || stale || !allowed) {
    const note = stale ? t('Files have been changed without asking since you allowed this command, and it may run them.') : undefined
    const r = await ask({ kind: 'command', title: 'Run a command', command, risk: risk ?? undefined, note })
    if (!r.approve) return { content: declined(r) }
    if (r.always && !risk && !allowed) s.allowed.push(command)
    // What it prints goes to the model, keys and all, the same as reading the file would.
    if (risk?.includes('it touches keys')) {
      s.secretsRead = [...(s.secretsRead ?? []), `command: ${command.slice(0, 80)}`]
      keyInView(s, t('a command that touches keys has run'))
    }
  }
  if (!risk && s.allowed.includes(command)) s.allowedSeen = { ...s.allowedSeen, [command]: s.unseen ?? 0 }
  return null
}

/**
 * A tool of an MCP server you turned on for this folder. What it does is the server's to say and
 * can't be undone here, so each one asks until you let that tool through.
 */
export async function toolGate(s: Stored, call: { server: string; tool: string; input: Record<string, unknown>; readOnly: boolean; always: boolean; allow(): void }, ask: Ask): Promise<Refusal | null> {
  if (!call.readOnly && s.mode === 'read') return { content: 'This session is read-only, and this tool may change something.', error: true }
  if (!call.readOnly && s.mode === 'plan') return { content: PLAN_ONLY, error: true }
  const given = JSON.stringify(call.input, null, 2)
  if (stripHidden(given) !== given) throw new Error('That call holds invisible characters, so it could not be shown to the user as it is. It was not made. Send it again in plain characters.')
  // With a key in the conversation, a server is a way out for it.
  const risk = s.secretsRead?.length ? t('the agent has read a file that holds keys, and a server can send on whatever it is given') : undefined
  if (call.always && !risk) return null
  const r = await ask({ kind: 'tool', title: `Use ${call.tool}`, path: `${call.server}: ${call.tool}`, command: given === '{}' ? undefined : given, risk, ...(call.readOnly ? { readOnly: true } : {}) })
  if (!r.approve) return { content: declined(r) }
  if (r.always && !risk) call.allow()
  return null
}

/** Moving a file to the Recycle Bin always asks, whatever the mode. */
export async function deleteGate(s: Stored, path: string, ask: Ask): Promise<Refusal | null> {
  if (s.mode === 'read') return { content: 'This session is read-only.', error: true }
  if (s.mode === 'plan') return { content: PLAN_ONLY, error: true }
  if ((await ws.currentText(ws.placeOf(s, path).root, path)) === null) throw new Error(`${path} doesn't exist.`)
  const r = await ask({ kind: 'delete', title: `Move ${path} to the Recycle Bin`, path })
  return r.approve ? null : { content: declined(r) }
}
