import { useEffect, useRef, useState } from 'react'
import type { StoryConflicts, StoryReady } from '@shared/story'
import { panel } from '../focus'
import { useCode } from '../codeStore'
import { AlertIcon } from './Icons'
import { t, tn } from '@/words'

const said = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')

/**
 * Where the story stands before you write, and whether the model has what it is to have. It is read
 * from the folder, so it costs nothing and takes no turn. Looking for contradictions asks the model,
 * so that is a button of its own.
 */
export function StoryPrepare({ id, busy, engine, problem, onClose }: { id: string; busy: boolean; engine: string; problem: string | null; onClose: () => void }) {
  const [ready, setReady] = useState<StoryReady | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [conflicts, setConflicts] = useState<StoryConflicts | null>(null)
  const gone = useRef(false)
  const look = async (): Promise<void> => {
    try {
      const { view, ready } = await window.twilight.prepareStory(id)
      if (gone.current) return
      if (useCode.getState().current?.id === view.id) useCode.setState({ current: view })
      setReady(ready)
      setError(null)
    } catch (err) {
      if (!gone.current) setError(said(err))
    }
  }
  useEffect(() => {
    gone.current = false
    if (!busy) void look()
    return () => void (gone.current = true)
  }, [id, busy])
  const check = async (): Promise<void> => {
    setChecking(true)
    setConflicts(null)
    setError(null)
    try {
      const found = await window.twilight.checkStory(id)
      if (!gone.current) setConflicts(found)
    } catch (err) {
      if (!gone.current) setError(said(err))
    }
    if (!gone.current) setChecking(false)
  }
  const concerns = [...(problem ? [problem] : []), ...(ready?.look ?? [])]
  return (
    <section
      className="story-accounts story-prepare"
      {...panel}
      aria-label={t('Prepare writing session')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>{!ready ? t('Preparing the writing session') : concerns.length === 1 ? t('Prepared, with one thing to look at') : concerns.length ? tn('Prepared, with {n} things to look at', concerns.length, { one: 'Prepared, with {n} thing to look at' }) : t('Writing session prepared')}</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          {t('Done')}
        </button>
      </div>
      {concerns.length > 0 && (
        <div className="story-left-out" role="status">
          <AlertIcon size={14} />
          <ul>
            {concerns.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </div>
      )}
      {ready && (
        <dl className="story-ready">
          {[...ready.rows, { name: t('Written with'), value: engine, state: problem ? 'look' : 'ok' } as const].map((r) => (
            <div key={r.name} className={`story-ready-${r.state}`}>
              <dt>{r.name}</dt>
              <dd>{r.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {ready?.stale && (
        <div className="story-account-row">
          <button className="tw-btn tw-btn-sm" disabled={busy} title={t('Your rules and documents are read again and sent in full once')} onClick={() => void useCode.getState().agreeToRules(true).then(look)}>
            {t('Read everything again')}
          </button>
          <span className="field-note">{t('The next reply then costs more, once.')}</span>
        </div>
      )}
      <p className="field-note">{t("Read from your files, without asking a model. Whether they contradict each other hasn't been checked.")}</p>
      <div className="story-account-row">
        {checking ? (
          <button className="tw-btn tw-btn-sm" onClick={() => void useCode.getState().stop()}>
            {t('Stop the check')}
          </button>
        ) : (
          <button className="tw-btn tw-btn-sm" disabled={busy || !ready || !!problem} onClick={() => void check()}>
            {t('Look for contradictions')}
          </button>
        )}
        <span className="field-note">{checking ? t('The model is comparing your notes…') : t('One request to the model with your notes, documents and the end of the story.')}</span>
      </div>
      {error && (
        <p className="field-note" role="alert">
          {error}
        </p>
      )}
      {conflicts && (
        <div className="story-conflicts" role="status">
          <b>{conflicts.found.length ? tn('{n} possible contradictions in {compared} texts', conflicts.found.length, { one: '{n} possible contradiction in {compared} texts', compared: conflicts.compared }) : t('No contradictions found in {compared} texts', { compared: conflicts.compared })}</b>
          {conflicts.found.map((c, i) => (
            <div key={i}>
              <span>
                {c.about && <span className="tw-badge">{c.about}</span>} {c.why}
              </span>
              {c.quotes.map((q, n) => (
                <span key={n} className="field-note">
                  {t('{file}: "{text}"', q)}
                </span>
              ))}
            </div>
          ))}
          <span className="field-note">{t('A model can miss something or be wrong. Nothing was changed.')}</span>
        </div>
      )}
    </section>
  )
}
