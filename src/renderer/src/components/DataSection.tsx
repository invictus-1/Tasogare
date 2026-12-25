import { useEffect, useState } from 'react'
import type { BackupInfo, BackupSettings, DataInfo, OldCopies } from '@shared/backups'
import { useStore } from '../store'
import { FolderIcon, RefreshIcon, TrashIcon } from './Icons'
import { date, number, sentences, t, tn } from '@/words'

// Settings → Data: where Tasogare keeps its data, moving it, and backups you can go back to.

const api = window.twilight
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const REASONS: Record<BackupInfo['reason'], string> = { manual: t('by you'), scheduled: t('scheduled'), 'before-restore': t('before a restore'), 'before-move': t('before a move') }
const SCHEDULES: { id: BackupSettings['schedule']; label: string }[] = [
  { id: 'off', label: t('Off') },
  { id: 'daily', label: t('Daily') },
  { id: 'weekly', label: t('Weekly') }
]

const size = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${number(bytes / 1024 / 1024, { minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false })} MB`)
const when = (at: number): string => date(at, { dateStyle: 'medium', timeStyle: 'short' })

/** The names of copies that anything written here still needs: a message not sent yet keeps its files. */
const copiesInUse = (): string[] => Object.values({ ...localStorage }).join(' ').match(/\b[0-9a-f]{32}\.(?:txt|png|jpg|gif|webp|pdf)\b/g) ?? []

/** A button that asks once more: the first click arms it, the second does it. */
function Confirm({ label, armed, className, onConfirm }: { label: string; armed: string; className?: string; onConfirm: () => void }) {
  const [sure, setSure] = useState(false)
  return sure ? (
    <button className="tw-btn tw-btn-sm tw-btn-danger" autoFocus onBlur={() => setSure(false)} onClick={onConfirm}>
      {armed}
    </button>
  ) : (
    <button className={className ?? 'tw-btn tw-btn-ghost tw-btn-sm'} onClick={() => setSure(true)}>
      {label}
    </button>
  )
}

export function DataSection() {
  const [info, setInfo] = useState<DataInfo | null>(null)
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [old, setOld] = useState<OldCopies | null>(null)
  const refresh = (): void => {
    void api.getDataInfo().then(setInfo)
    void api.listBackups().then(setBackups)
    void api.countOldCopies(copiesInUse()).then(setOld)
  }
  useEffect(refresh, [])
  const fail = (err: unknown): void => useStore.getState().setError(errText(err))
  if (!info) return null
  const b = info.backups
  return (
    <>
      <div className="settings-card data-where">
        <h3 className="t-heading">{t('Where your data lives')}</h3>
        <p className="field-note">{t('Chats, workspaces, settings, encrypted keys, your background and the pictures chats made. Updating or reinstalling Tasogare never touches it.')}</p>
        <div className="field-inline">
          <span className="folder-path log-path">{info.folder}</span>
          <button className="tw-btn tw-btn-sm" onClick={() => void api.openDataFolder()}>
            {t('Open folder')}
          </button>
        </div>
        <div className="data-actions">
          <button
            className="tw-btn tw-btn-sm"
            onClick={() =>
              void api
                .moveData()
                .then((why) => setNote(why))
                .catch(fail)
            }
          >
            <FolderIcon size={14} />
            {t('Move to another folder…')}
          </button>
          {info.moved && <Confirm label={t('Move back to the standard place')} armed={t('Restart and move back')} onConfirm={() => void api.moveDataBack().then(setNote).catch(fail)} />}
        </div>
        <p className="field-note">
          {t('Tasogare backs up first, restarts, copies everything to the new folder and checks the copy before using it. The old copy stays where it was until you remove it yourself.')}
        </p>
        {note && (
          <p className="form-error" role="alert">
            {note}
          </p>
        )}
        {info.lastChange && (
          <p className="field-note data-last">
            {info.lastChange.kind === 'restored' ? t('Restored from {backup}', { backup: info.lastChange.detail }) : info.lastChange.kind === 'moved' ? t('Moved here: {detail}', { detail: info.lastChange.detail }) : info.lastChange.kind === 'restore-failed' ? t("The restore didn't happen, so your data is as it was. {reason}", { reason: info.lastChange.detail }) : t("The last move didn't happen: {reason}", { reason: info.lastChange.detail })} ·{' '}
            {when(info.lastChange.at)}
          </p>
        )}
      </div>

      {old && old.count > 0 && (
        <div className="settings-card data-copies">
          <h3 className="t-heading">{t('Old copies')}</h3>
          <p className="field-note">
            {tn("{n} copies ({size}) of files you attached to messages you never sent. Your own files aren't touched, and nothing is moved unless you say so.", old.count, { one: "{n} copy ({size}) of files you attached to messages you never sent. Your own files aren't touched, and nothing is moved unless you say so.", size: size(old.bytes) })}
          </p>
          <div className="data-actions">
            <Confirm
              label={t('Tidy up…')}
              armed={tn('Move {n} copies to the Recycle Bin', old.count, { one: 'Move {n} copy to the Recycle Bin' })}
              onConfirm={() => void api.tidyOldCopies(copiesInUse()).then(setOld).catch(fail)}
            />
          </div>
        </div>
      )}

      <div className="settings-card data-backups">
        <h3 className="t-heading">{t('Backups')}</h3>
        <p className="field-note">
          {t("Each backup is a plain folder with everything above, plus your theme, motion and shortcut settings. Your writing folder isn't included: those are your own files.")}
        </p>
        <div className="data-row">
          <span className="field-label">{t('Automatic')}</span>
          <div className="tw-seg backup-seg" role="radiogroup" aria-label={t('Automatic backups')}>
            {SCHEDULES.map((s) => (
              <button key={s.id} role="radio" aria-checked={b.schedule === s.id} aria-pressed={b.schedule === s.id} onClick={() => void api.setBackupSettings({ schedule: s.id }).then(setInfo)}>
                {s.label}
              </button>
            ))}
          </div>
          <label className="data-keep">
            {t('Keep the last')}
            <input
              type="number"
              min={1}
              max={100}
              value={b.keep}
              onChange={(e) => void api.setBackupSettings({ keep: Math.min(100, Math.max(1, Number(e.target.value) || 1)) }).then(setInfo)}
            />
          </label>
        </div>
        <p className="field-note">
          {sentences(
            b.schedule === 'off'
              ? t('No automatic backups.')
              : b.schedule === 'daily'
                ? t('A backup each day, a minute after Tasogare starts when one is due.')
                : t('A backup each week, a minute after Tasogare starts when one is due.'),
            t('Older automatic ones go to the Recycle Bin; ones you make stay until you remove them.'),
            !!b.last && t('Last automatic backup: {when}.', { when: when(b.last) })
          )}
        </p>
        {b.lastError && <p className="form-error">{t('The last automatic backup failed: {reason}', { reason: b.lastError })}</p>}
        <div className="field-inline">
          <span className="folder-path log-path">{b.resolvedFolder}</span>
          <button className="tw-btn tw-btn-sm" onClick={() => void api.chooseBackupFolder().then(setInfo)}>
            {t('Change')}
          </button>
          <button className="tw-btn tw-btn-sm" onClick={() => void api.openBackupFolder()}>
            {t('Open')}
          </button>
        </div>
        <div className="data-actions">
          <button
            className="tw-btn tw-btn-primary tw-btn-sm backup-now"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void api
                .backupNow()
                .then(() => refresh())
                .catch(fail)
                .finally(() => setBusy(false))
            }}
          >
            {busy ? <span className="tw-spin" /> : <RefreshIcon size={14} />}
            {t('Back up now')}
          </button>
        </div>
        <div className="backup-list">
          {backups.map((x) => (
            <div key={x.path} className="backup-item" data-reason={x.reason}>
              <div className="backup-what">
                <span className="backup-name">{when(x.createdAt)}</span>
                <span className="field-note">
                  {tn('{reason} · {n} chats · {size} · Tasogare {version}', x.chats, { one: '{reason} · {n} chat · {size} · Tasogare {version}', reason: REASONS[x.reason], size: size(x.bytes), version: x.version })}
                </span>
              </div>
              <Confirm label={t('Restore')} armed={t('Back up current, then restart into this')} className="tw-btn tw-btn-sm" onConfirm={() => void api.restoreBackup(x.path).catch(fail)} />
              <button
                className="tw-btn tw-btn-ghost tw-btn-icon"
                aria-label={t('Remove the backup from {when}', { when: when(x.createdAt) })}
                title={t('Send this backup to the Recycle Bin')}
                onClick={() => void api.removeBackup(x.path).then(setBackups).catch(fail)}
              >
                <TrashIcon size={14} />
              </button>
            </div>
          ))}
          {backups.length === 0 && <p className="sidebar-empty">{t('No backups yet.')}</p>}
        </div>
      </div>
    </>
  )
}
