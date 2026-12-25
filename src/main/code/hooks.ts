import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { stripHidden } from '@shared/code'
import { POWERSHELL, TASKKILL } from '../winTools'
import type { Hook } from './extras'
import { commandEnv, plainOutput, real } from './workspace'
import { t } from '@shared/words'

// Runs the hooks you turned on for a folder: commands a project (or you) set to run by themselves
// at certain moments of a session. Claude Code would run them itself, but there one could change a
// call after you had seen it. Run here they come before Tasogare's checks, so what you are shown
// is what they left; and a hook can stop a call or add to what the model is told, but never wave a
// call through. It works the same when OpenCode is the one at work.

const MAX_SAID = 10_000
const ALSO_CALLED: Record<string, string[]> = { PowerShell: ['Bash'], Agent: ['Task'] }

export interface HookOutcome {
  /** Why a hook stopped it. */
  stopped?: string
  /** What the call should be instead. */
  input?: Record<string, unknown>
  /** What the model is to be told. */
  said: string[]
  /** Hooks that failed, for you. */
  failed: string[]
}

/** Git's own bash, by its full path: what these commands are written for. */
export function findBash(): string | null {
  if (process.platform !== 'win32') return '/bin/bash'
  const beside = (process.env.PATH ?? '').split(';').map((p) => p.trim().replace(/^"|"$/g, '')).filter((p) => isAbsolute(p) && !p.startsWith('\\\\') && existsSync(join(p, 'git.exe'))).map((p) => dirname(p))
  const usual = [process.env.ProgramFiles, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs')].flatMap((p) => (p ? [join(p, 'Git')] : []))
  return [...beside, ...usual].map((p) => join(p, 'bin', 'bash.exe')).find((p) => existsSync(p)) ?? null
}

/** What a matcher calls this tool, or null when it isn't about it. */
export function matched(matcher: string, names: string[]): string | null {
  const m = matcher.trim()
  if (!m || m === '*') return names[0]
  if (/^[\w\s|,-]+$/.test(m)) return names.find((n) => m.split(/[|,]/).some((x) => x.trim() === n)) ?? null
  try {
    const test = new RegExp(`^(?:${m})$`)
    return names.find((n) => test.test(n)) ?? null
  } catch {
    return null
  }
}

function run(hook: Hook, folder: string, about: object, signal: AbortSignal): Promise<{ code: number | null; out: string; err: string }> {
  const bash = hook.shell === 'bash' ? findBash() : null
  if (hook.shell === 'bash' && !bash) return Promise.resolve({ code: null, out: '', err: t('it needs Git for Windows, which has the shell it is written for') })
  const root = real(folder)
  // PowerShell makes 1 of whatever number a script ends with, and it is the number that says "stop".
  const told = bash ? hook.command : `${hook.command}\nif (-not $?) { if ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 } }`
  const slashes = (path: string): string => (bash ? path.replace(/\\/g, '/') : path)
  return new Promise((done) => {
    const child = spawn(bash ?? POWERSHELL, bash ? ['-c', told] : ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', told], {
      cwd: root,
      windowsHide: true,
      env: { ...commandEnv(), CLAUDE_PROJECT_DIR: slashes(root), ...(hook.plugin ? { CLAUDE_PLUGIN_ROOT: slashes(hook.plugin) } : {}) }
    })
    let out = ''
    let err = ''
    let late = false
    const kill = (): void => {
      if (child.pid) spawn(TASKKILL, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
    }
    const timer = setTimeout(() => ((late = true), kill()), hook.seconds * 1000)
    signal.addEventListener('abort', kill, { once: true })
    const over = (code: number | null, problem = ''): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', kill)
      done({ code: late ? null : code, out, err: late ? t('it was still running after {seconds} seconds and was stopped', { seconds: hook.seconds }) : problem || err })
    }
    child.stdout.setEncoding('utf8').on('data', (t: string) => (out = (out + t).slice(0, 200_000)))
    child.stderr.setEncoding('utf8').on('data', (t: string) => (err = (err + t).slice(0, 50_000)))
    child.stdin.on('error', () => {})
    child.stdin.end(JSON.stringify(about))
    child.on('close', (code) => over(code))
    child.on('error', (e) => over(null, e.message))
  })
}

const object = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const words = (v: unknown): string => (typeof v === 'string' ? plainOutput(v).trim().slice(0, MAX_SAID) : '')

/** Runs what is set for a moment, one after another, each seeing the call as the one before left it. */
export async function runHooks(hooks: Hook[], event: string, folder: string, session: string, about: { tool?: string; input?: Record<string, unknown>; more?: Record<string, unknown> }, signal: AbortSignal): Promise<HookOutcome> {
  const outcome: HookOutcome = { said: [], failed: [] }
  const names = about.tool ? [about.tool, ...(ALSO_CALLED[about.tool] ?? [])] : [event === 'SessionStart' ? 'startup' : event]
  for (const hook of hooks) {
    if (hook.event !== event || signal.aborted) continue
    const name = about.tool || event === 'SessionStart' ? matched(hook.matcher, names) : event
    if (!name) continue
    const { code, out, err } = await run(
      hook,
      folder,
      {
        session_id: session,
        transcript_path: '',
        cwd: real(folder),
        hook_event_name: event,
        ...(about.tool ? { tool_name: name, tool_input: outcome.input ?? about.input } : event === 'SessionStart' ? { source: 'startup' } : {}),
        ...about.more
      },
      signal
    )
    if (signal.aborted) break
    if (code === 2) {
      const why = words(err) || t('it gave no reason')
      if (event === 'PreToolUse' || event === 'UserPromptSubmit') return { ...outcome, stopped: why }
      outcome.said.push(why)
      continue
    }
    if (code !== 0) {
      outcome.failed.push(`${stripHidden(hook.command).slice(0, 120)}: ${words(err).slice(0, 300) || `exit code ${code}`}`)
      continue
    }
    let answer: Record<string, unknown> = {}
    try {
      if (out.trim().startsWith('{')) answer = object(JSON.parse(out))
    } catch {
      // Words that only look like an answer.
    }
    const own = object(answer.hookSpecificOutput)
    const why = words(own.permissionDecisionReason) || words(answer.reason) || words(answer.stopReason) || t('it gave no reason')
    if (answer.decision === 'block' || answer.continue === false || own.permissionDecision === 'deny') {
      if (event === 'PreToolUse' || event === 'UserPromptSubmit') return { ...outcome, stopped: why }
      outcome.said.push(why)
    }
    // A yes from a hook ("allow", "approve") is no yes of yours, so nothing is made of it.
    if (event === 'PreToolUse' && own.updatedInput && typeof own.updatedInput === 'object') outcome.input = { ...(outcome.input ?? about.input), ...object(own.updatedInput) }
    if (words(own.additionalContext)) outcome.said.push(words(own.additionalContext))
    // At these two moments, plain words are for the model.
    else if ((event === 'SessionStart' || event === 'UserPromptSubmit') && !Object.keys(answer).length && words(out)) outcome.said.push(words(out))
  }
  return outcome
}
