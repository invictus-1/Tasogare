import type { CodeFile, CodeSessionView } from '@shared/code'
import { useCode } from '../codeStore'
import { SentFiles } from './CodeFiles'
import { SendIcon, StopIcon } from './Icons'
import { t } from '@/words'

// What you write while a reply is being worked on: where it was given to the model, and what still waits.

/** One that was given to it, where that was. */
export function Said({ text }: { text: string }) {
  return (
    <div className="code-user-row">
      <div className="code-user-said">
        <div className="code-user tw-msg-user">{text}</div>
        <span className="between-state">{t('Delivered while it worked')}</span>
      </div>
    </div>
  )
}

/** Those it doesn't have yet, at the end of the page. */
export function Between({ current, canSend, onBack }: { current: CodeSessionView; canSend: boolean; onBack: (back: { text: string; files: CodeFile[] }) => void }) {
  const { between, running } = current
  if (!between.length) return null
  const takeBack = async (id: string): Promise<void> => {
    const back = await useCode.getState().unsay(id)
    if (back) onBack(back)
  }
  return (
    <div className="between" role="group" aria-label={t('Waiting to be delivered')} aria-live="polite">
      {between.map((w) => (
        <div key={w.id} className="code-user-row">
          <div className="code-user-said">
            <div className="code-user tw-msg-user between-waits">
              <SentFiles files={w.files} />
              {w.text}
            </div>
            <span className="between-state">
              {!running || w.held ? t('Not sent') : w.now && !current.pending ? t('Going in at the next safe spot') : w.later && !w.now ? t('Waiting: it goes out when this reply is done') : current.pending ? t('Waiting: it is delivered once you have answered above') : t('Waiting: it is delivered at the next step')}
              {running && !w.now && (
                <button className="tw-btn tw-btn-ghost tw-btn-sm" title={t('It is read right away and answered, then the work goes on. Nothing that is done is lost.')} onClick={() => void useCode.getState().sendAtOnce(w.id)}>
                  {t('Send now')}
                </button>
              )}
              <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void takeBack(w.id)}>
                {t('Take it back')}
              </button>
            </span>
          </div>
        </div>
      ))}
      {!running && (
        <button className="tw-btn tw-btn-sm between-send" disabled={!canSend} onClick={() => void useCode.getState().sendWaiting()}>
          {t('Send now')}
        </button>
      )}
    </div>
  )
}

/** Stop while it works, and Send beside it once there is something to send. */
export function SendOrStop({ running, can, onSend }: { running: boolean; can: boolean; onSend: () => void }) {
  return (
    <>
      {(!running || can) && (
        <button className="tw-send" aria-label={t('Send (Enter)')} title={running ? t('Send it while it works. Ctrl + Enter: it is read right away') : undefined} disabled={!can} onClick={onSend}>
          <SendIcon />
        </button>
      )}
      {running && (
        <button className="tw-send" aria-label={t('Stop')} title={t('Stop')} onClick={() => void useCode.getState().stop()}>
          <StopIcon />
        </button>
      )}
    </>
  )
}
