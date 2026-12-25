// Backups and where Tasogare keeps its data (Settings → Data).

import { key, tn } from './words'

/** What the data is, and what of it a backup has (backups.ts): said here, beside each other, so they stay true. */
export const DATA_HOLDS = key('Chats, Code and Story sessions with the files attached to them, workspaces, settings, encrypted keys, your background and the pictures chats made. Updating or reinstalling Tasogare never touches it.')
export const BACKUP_HOLDS = key("Each backup is a plain folder with everything above, plus your theme, motion and shortcut settings. Not in it: the undo steps of Code and Story, and your writing folder and project folders, which are your own files. On most drives, an attached file that several backups have takes room only once.")

/** How many attached files a backup or a restore had to leave out. */
export const filesLeft = (n: number): string => tn("{n} attached files aren't in it: they were damaged or missing, or there was no room for them.", n, { one: "{n} attached file isn't in it: it was damaged or missing, or there was no room for it." })
export const filesMissing = (n: number): string => tn("{n} attached files couldn't be brought back: they are damaged or missing in the backup.", n, { one: "{n} attached file couldn't be brought back: it is damaged or missing in the backup." })

/** The files attached in Code and Story that are in a backup, and how many couldn't be. */
export interface AttachedInBackup {
  files: number
  left: number
}

export interface BackupSettings {
  schedule: 'off' | 'daily' | 'weekly'
  /** Scheduled backups kept; older ones go to the Recycle Bin. Ones you make are kept until you remove them. */
  keep: number
  /** Where backups go; empty for "Tasogare backups" in Documents. */
  folder: string
}

export interface BackupInfo {
  name: string
  path: string
  createdAt: number
  /** Why it was made: by you, on the schedule, or before a restore or a move. */
  reason: 'manual' | 'scheduled' | 'before-restore' | 'before-move'
  version: string
  chats: number
  /** Not in older backups. */
  attached?: AttachedInBackup
  bytes: number
}

export interface DataInfo {
  /** Where the data lives now. */
  folder: string
  /** True when it's not the standard place. */
  moved: boolean
  /** The standard place, for moving back. */
  standard: string
  /** What the last start did with a move or restore you asked for. */
  lastChange: { kind: 'moved' | 'restored' | 'move-failed' | 'restore-failed'; detail: string; at: number; /** Attached files a restore couldn't bring back. */ missing?: number } | null
  backups: BackupSettings & { resolvedFolder: string; last: number | null; lastError: string | null }
}

/** Copies of files that went with messages you never sent, from earlier runs. */
export interface OldCopies {
  count: number
  bytes: number
}
