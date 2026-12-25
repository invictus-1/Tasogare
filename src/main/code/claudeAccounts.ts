import { app } from 'electron'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { stripHidden } from '@shared/code'
import type { StoryLogin } from '@shared/story'
import { kvGet, kvSet } from '../db'
import { plansAllowed } from '../edition'
import { t } from '@shared/words'

// The Claude accounts you can choose between. Claude Code keeps an account's sign-in and its
// conversations in one folder, and a second account is a second folder (CLAUDE_CONFIG_DIR, as its
// documentation describes), so that is all an account is here: a name and which folder. You sign in
// to each with Claude Code itself, in a terminal; Tasogare never opens what is in them. Which one is
// used is yours to choose each time, and nothing here changes it by itself.

/** The account Claude Code uses on its own. */
export const MAIN = 'main'

interface Saved {
  id: string
  name: string
}

// The id names the folder, so one brought by a restored backup is held to the same shape.
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const saved = (): Saved[] => (kvGet<Saved[]>('story.accounts') ?? []).filter((a) => a && typeof a.name === 'string' && ID.test(a.id) && a.id !== MAIN)

const folderOf = (id: string): string => join(process.env.TWILIGHT_E2E || process.env.TWILIGHT_SHOWCASE ? app.getPath('userData') : homedir(), `.claude-${id}`)

/** The folder to run Claude Code with; null for its usual one. An account you took away is refused, never swapped for another. */
export function accountFolder(id: string): string | null {
  // With an API key the account has no part in who pays, so there is none to choose again.
  if (id === MAIN || (!plansAllowed() && !saved().some((a) => a.id === id))) return null
  if (!saved().some((a) => a.id === id)) throw new Error(t('This session used a Claude account that is no longer in the list. Choose another from the account button.'))
  return folderOf(id)
}

export function listAccounts(): StoryLogin[] {
  return [
    { id: MAIN, name: t('Main account'), signIn: 'claude auth login' },
    // For PowerShell; the variable is cleared again so the terminal goes back to the usual account.
    ...saved().map((a) => ({ id: a.id, name: a.name, signIn: `$env:CLAUDE_CONFIG_DIR = '${folderOf(a.id).replace(/'/g, "''")}'; claude auth login; $env:CLAUDE_CONFIG_DIR = $null` }))
  ]
}

export function addAccount(wanted: string): StoryLogin[] {
  const name = stripHidden(String(wanted)).replace(/\s+/g, ' ').trim().slice(0, 40)
  if (!name) throw new Error(t('Give the account a name.'))
  const list = saved()
  if ([...list.map((a) => a.name), t('Main account')].some((n) => n.toLowerCase() === name.toLowerCase())) throw new Error(t('There is already an account with that name.'))
  // A name in another script has no letters to make a folder from.
  const base = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/, '') || 'account'
  let id = base
  for (let n = 2; id === MAIN || list.some((a) => a.id === id); n++) id = `${base}-${n}`
  kvSet('story.accounts', [...list, { id, name }])
  return listAccounts()
}

/** Takes an account off the list. Its folder and sign-in are Claude Code's and stay where they are. */
export function removeAccount(id: string): StoryLogin[] {
  kvSet('story.accounts', saved().filter((a) => a.id !== id))
  return listAccounts()
}
