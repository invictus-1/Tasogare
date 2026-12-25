import { useState } from 'react'
import { CONTINUE } from '@shared/story'
import { useCode } from '../codeStore'
import { CheckIcon, CloseIcon, PenIcon } from './Icons'
import { t } from '@/words'

/**
 * What you asked for and isn't written yet, with a button to go on. It belongs to the story, so a
 * new session shows it too. You can put an item differently or take it off, and have that back.
 */
export function StoryContinue({ open, ready, onSend }: { open: string[]; ready: boolean; onSend: (text: string) => void }) {
  const [editing, setEditing] = useState<number | null>(null)
  const [before, setBefore] = useState<string[] | null>(null)
  const change = async (next: string[]): Promise<void> => {
    setEditing(null)
    if (await useCode.getState().setOpen(next, open)) setBefore(open)
  }
  const back = async (): Promise<void> => {
    if (before && (await useCode.getState().setOpen(before, open))) setBefore(null)
  }
  if (!open.length && !before) return null
  return (
    <section className="choice-card story-continue" aria-label={t('Still to write')}>
      <div className="choice-question">{open.length ? t('Still to write') : t('Nothing is left to write')}</div>
      {open.length > 0 && (
        <ol className="choice-list story-open">
          {open.map((x, i) => (
            <li key={`${i}:${x}`} className="choice">
              {editing === i ? (
                <form
                  className="choice-edit"
                  onSubmit={(e) => {
                    e.preventDefault()
                    const text = new FormData(e.currentTarget).get('item')?.toString().trim()
                    if (text && text !== x) void change(open.map((y, j) => (j === i ? text : y)))
                    else setEditing(null)
                  }}
                >
                  <span className="choice-num">{i + 1}</span>
                  <input
                    name="item"
                    autoFocus
                    maxLength={1000}
                    defaultValue={x}
                    aria-label={t('Instruction {what}', { what: i + 1 })}
                    onKeyDown={(e) => {
                      if (e.key !== 'Escape') return
                      e.preventDefault()
                      e.stopPropagation()
                      setEditing(null)
                    }}
                  />
                  <button className="tw-btn tw-btn-ghost tw-btn-icon" type="submit" aria-label={t('Keep this wording')}>
                    <CheckIcon size={14} />
                  </button>
                </form>
              ) : (
                <>
                  <span className="story-open-item">
                    <span className="choice-num">{i + 1}</span>
                    <span className="choice-text">{x}</span>
                  </span>
                  <button className="tw-btn tw-btn-ghost tw-btn-icon choice-edit-btn" aria-label={t('Change instruction {what}', { what: i + 1 })} title={t('Put it differently')} onClick={() => setEditing(i)}>
                    <PenIcon size={14} />
                  </button>
                  <button className="tw-btn tw-btn-ghost tw-btn-icon choice-edit-btn" aria-label={t('Take off instruction {what}', { what: i + 1 })} title={t('Take it off the list')} onClick={() => void change(open.filter((_, j) => j !== i))}>
                    <CloseIcon size={14} />
                  </button>
                </>
              )}
            </li>
          ))}
        </ol>
      )}
      <div className="choice-send">
        {open.length > 0 && (
          <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void change([])}>
            {t('Take all off')}
          </button>
        )}
        {before && (
          <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void back()}>
            {t('Put back')}
          </button>
        )}
        <span className="choice-keys">{open.length ? t('Or write something else below. This stays until it is written.') : ''}</span>
        {open.length > 0 && (
          <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={!ready} onClick={() => onSend(CONTINUE)}>
            {t('Continue')}
          </button>
        )}
      </div>
    </section>
  )
}
