import { useCallback, useEffect, useState } from 'react'
import type { ProblemLog } from '@shared/problems'
import { AND, date, t, tn } from '@/words'

// Settings → Problems: what went wrong, where and when (src/main/problems.ts). The page shows the
// whole report before it is copied, and says so when emptying the list or switching it off failed.

/** "2026-12-12 16:40" as this PC writes a date and time. */
function told(when: string): string {
  const [y, m, d, h, min] = when.split(/[- :]/).map(Number)
  return date(new Date(y, m - 1, d, h, min), { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
}

export function ProblemsSection() {
  const [log, setLog] = useState<ProblemLog | null>(null)
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null)
  /** The file couldn't be emptied or switched off, so it would be wrong to act as if it was. */
  const [stuck, setStuck] = useState(false)
  const read = useCallback(() => window.twilight.getProblems().then(setLog, () => undefined), [])
  useEffect(() => void read(), [read])
  if (!log) return null
  // What is on the screen, not what may have been added since.
  const copy = async (): Promise<void> => setCopied(await window.twilight.copyText(log.report).then(() => 'yes' as const, () => 'no' as const))
  const change = async (done: Promise<boolean>): Promise<void> => {
    setStuck(!(await done.catch(() => false)))
    setCopied(null)
    await read()
  }
  return (
    <>
      <div className="settings-card">
        {log.list.length ? (
          <ul className="problems">
            {log.list.map((p, i) => (
              <li key={i} className="problem">
                <div className="problem-head">
                  <span className="problem-place">{p.place}</span>
                  {AND}
                  <span className="field-note">
                    {told(p.when)}
                    {p.times > 1 ? ` · ${tn('{n} times', p.times, { one: '{n} time' })}` : ''}
                  </span>
                </div>
                <p>{p.what}</p>
                <p className="problem-fix">{p.fix}</p>
                <span className="problem-code">
                  {t('code {code}', { code: p.code })}
                  {p.detail && ` · ${p.detail}`} · {p.spot} · {`${log.app} ${p.version}`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="field-note">{log.on ? t('The list is empty.') : t('Recording is off.')}</p>
        )}
      </div>
      {log.list.length > 0 && (
        <div className="settings-card">
          <h3 className="t-heading">{t('Report')}</h3>
          <p className="field-note">{t('This is all that gets copied. Tasogare never sends it: paste it wherever you ask for help.')}</p>
          <pre className="problem-report" tabIndex={0} aria-label={t('The report')}>
            {log.report}
          </pre>
          <div className="field-inline">
            <button className="tw-btn tw-btn-sm" onClick={() => void copy()}>
              {t('Copy report')}
            </button>
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void change(window.twilight.clearProblems())}>
              {t('Delete all')}
            </button>
            {copied && (
              <span className="field-note" role="status">
                {copied === 'yes' ? t('Copied.') : t("Couldn't copy it. Select the text above instead.")}
              </span>
            )}
          </div>
        </div>
      )}
      <div className="settings-card">
        <label className="check">
          <input type="checkbox" checked={log.on} onChange={(e) => void change(window.twilight.setProblems(e.target.checked))} />
          {t('Keep a list of problems')}
        </label>
        <p className="field-note">{t('Turning it off also deletes the list.')}</p>
        {stuck && (
          <p className="field-note danger-text" role="alert">
            {t("That didn't work, so nothing has changed. Another program may be using the file with the list. Wait a moment and try again.")}
          </p>
        )}
      </div>
    </>
  )
}
