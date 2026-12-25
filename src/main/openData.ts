import { dialog } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { BackupInfo } from '@shared/backups'
import type { ProviderConfig } from '@shared/types'
import { DB, inWords, listBackups, putBackNow, restoreProblem } from './backups'
import { isDamaged, notDatabase, setAside } from './damaged'
import { documentsFolder } from './location'
import { because, note, Problem } from './problems'
import { date, sentences, t } from '@shared/words'

// Opens the database at the start. One that is damaged is never written over: you are told, and
// choose one of your backups by its date. The damaged file stays beside the new one. One that
// another program holds isn't damaged, and is said to be in use.

export type DamagedChoice = { from: string } | 'folder' | 'quit'

export interface OpenDataOptions {
  open: (file: string) => void
  guard: (saved?: ProviderConfig[]) => ProviderConfig[]
  backups?: () => Promise<BackupInfo[]>
  ask?: (backups: BackupInfo[], problem: string | null) => DamagedChoice
  /** Picks another folder that holds backups, or null. */
  choose?: () => string | null
}

const SHOWN = 6

function askDamaged(backups: BackupInfo[], problem: string | null): DamagedChoice {
  const shown = backups.slice(0, SHOWN)
  const when = (b: BackupInfo): string => date(new Date(b.createdAt), { dateStyle: 'full', timeStyle: 'short' })
  const picked = dialog.showMessageBoxSync({
    type: 'warning',
    title: 'Tasogare',
    message: t("Tasogare's data is damaged"),
    detail: `${problem ? `${problem}\n\n` : ''}${sentences(t("Your chats and settings can't be read."), shown.length ? t('Choose a backup to go on with.') : t('No backup was found in the usual folder.'), t('The damaged file is kept beside it, so nothing is thrown away.'))}`,
    buttons: [...shown.map((b) => t('Backup of {date}', { date: when(b) })), t('Look for backups in another folder…'), t('Quit')],
    defaultId: 0,
    cancelId: shown.length + 1
  })
  return picked < shown.length ? { from: shown[picked].path } : picked === shown.length ? 'folder' : 'quit'
}

const chooseFolder = (): string | null => dialog.showOpenDialogSync({ title: t('The folder your backups are in'), properties: ['openDirectory'] })?.[0] ?? null

/** Opens the data. Returns the name of a backup it was put back from (null when it simply opened), or 'quit'. */
export async function openData(dataDir: string, options: OpenDataOptions): Promise<string | null> {
  const file = join(dataDir, DB)
  try {
    if (notDatabase(file)) throw Object.assign(new Error(t('The data is damaged.')), { code: 'SQLITE_NOTADB' })
    options.open(file)
    return null
  } catch (err) {
    const code = String((err as { code?: unknown }).code ?? '')
    if (/^SQLITE_(BUSY|LOCKED|CANTOPEN|IOERR|READONLY|PERM)/.test(code))
      throw new Error(t("Tasogare's data can't be opened just now. Another program may be using it (a backup or a sync, for example), or its drive isn't ready. Nothing was changed. Try again in a moment.") + `\n\n${file}`, { cause: err })
    if (!isDamaged(err)) throw err
    note(__HERE__, Problem.DataDamaged, because(err))
  }
  let root = process.env.TWILIGHT_E2E || process.env.TWILIGHT_SHOWCASE ? join(dataDir, 'backups') : documentsFolder('Tasogare backups', 'Twilight backups')
  let problem: string | null = null
  for (;;) {
    const found = await (options.backups ?? (() => listBackups(root)))()
    const choice = (options.ask ?? askDamaged)(found, problem)
    if (choice === 'quit') return 'quit'
    problem = null
    if (choice === 'folder') {
      const other = (options.choose ?? chooseFolder)()
      if (other) root = other
      continue
    }
    const aside = existsSync(file) ? setAside(file) : null
    const restored = putBackNow(dataDir, choice.from, options.guard)
    if (restored) {
      options.open(file)
      return restored
    }
    aside?.back()
    problem = sentences(t("That backup couldn't be put back."), inWords(restoreProblem() ?? ''))
  }
}
