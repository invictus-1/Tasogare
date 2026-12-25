import { execFileSync } from 'node:child_process'
import { readdirSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { key } from '@shared/words'

// "Run as administrator" is refused, by Tasogare, its setup (installer/setup.cpp) and its uninstaller
// (build/installer.nsh), before anything is read or written: with those rights, a link that any program
// of this person may have planted could make Tasogare write where only administrators may, and what the
// Code agent runs would have them too. Where Windows gives every program these rights (the prompts
// switched off, or the built-in administrator), it starts as always.

export const NORMAL_START = key('Close this window and open Tasogare normally, without Run as administrator. This also applies to setup and removal.')

/** Windows' own folder, asked of Windows: a variable that says where it is can be changed by anyone. */
const system32 = (): string => realpathSync.native('\\\\?\\GLOBALROOT\\SystemRoot\\System32')

/** A folder only administrators may look into. Costs an ordinary start nothing. */
function administrator(): boolean {
  try {
    readdirSync(join(system32(), 'config'))
    return true
  } catch {
    return false
  }
}

// Windows' name for it is the token's elevation type: 1 where every program has the same rights, 2 for
// one that was given more, 3 for an ordinary one. PowerShell only asks and writes nothing, and it gets
// none of this process's variables, which could make it load something.
const ASK = [
  "$ErrorActionPreference = 'Stop'",
  '$who = [Security.Principal.WindowsIdentity]',
  "$ask = $who.GetMethod('GetTokenInformation', [Reflection.BindingFlags]'NonPublic,Static')",
  '$into = $ask.Invoke($null, @($who::GetCurrent().AccessToken, ($ask.GetParameters()[1].ParameterType -as [type])::TokenElevationType))',
  '[Runtime.InteropServices.Marshal]::ReadInt32($into.DangerousGetHandle())'
].join('; ')

/** The token's elevation type, or 0 when Windows didn't say. */
export function elevationType(): number {
  try {
    const system = system32()
    const root = join(system, '..')
    const said = execFileSync(join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', ASK], { encoding: 'utf8', windowsHide: true, timeout: 20_000, cwd: system, env: { SystemRoot: root, windir: root } })
    return /^[123]$/.test(said.trim()) ? Number(said) : 0
  } catch {
    return 0
  }
}

/** Whether someone chose "Run as administrator". Not where Windows gives every program those rights; when it can't be told, yes. */
export function raised(isAdministrator = administrator, type = elevationType): boolean {
  if (process.platform !== 'win32' || !isAdministrator()) return false
  const kind = type()
  return kind !== 1 && kind !== 3
}
