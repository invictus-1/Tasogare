import { useState, type KeyboardEvent } from 'react'
import { CHOICES_INSTRUCTION, CHOICES_TOOL_INSTRUCTION } from '@shared/choices'
import { paneOf, useStore } from '../store'
import { keptMap } from '../typed'
import { usePane } from '../pane'
import { CopyIcon, PenIcon } from './Icons'
import { EmptySky } from './Sky'
import { date, t } from '@/words'

/** Copies text, saying so on the button for a moment. */
function CopyButton({ text, label = t('Copy') }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      className="tw-btn tw-btn-ghost tw-btn-sm"
      onClick={() => {
        void window.twilight.copyText(text)
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      }}
    >
      <CopyIcon size={13} />
      {copied ? t('Copied') : label}
    </button>
  )
}

/** The top of a chat: half a screen of the evening sky, then the chat's system prompt. */
export function ChatTop() {
  return (
    <div className="thread-top">
      <EmptySky session />
      <SystemPromptCard />
    </div>
  )
}

/**
 * The chat's system prompt, editable in place: on an empty chat before the first message, and at
 * the top of a started one. Once started, a change either replaces the system prompt (the cache
 * restarts) or goes in from the next message on (the cache holds), and every replaced prompt stays
 * here to read and copy. Compact shows two lines until it's opened.
 */
const promptDrafts = keptMap<string>('twilight.typed.prompts')

export function SystemPromptCard({ compact = false }: { compact?: boolean }) {
  const pane = usePane()
  const settings = useStore((s) => paneOf(s.current!, pane).settings)
  const started = useStore((s) => !!s.current?.started)
  const [open, setOpen] = useState(!compact)
  // Kept by chat and pane, so going elsewhere and back finds it as you left it.
  const draftKey = useStore((s) => `${s.current!.id}:${pane}`)
  const [, redraw] = useState(0)
  const draft = promptDrafts.get(draftKey) ?? null
  const setDraft = (d: string | null): void => {
    if (d === null) promptDrafts.delete(draftKey)
    else promptDrafts.set(draftKey, d)
    redraw((n) => n + 1)
  }
  const prompt = settings.systemPrompt
  const history = settings.promptHistory ?? []
  const update = (patch: Parameters<ReturnType<typeof useStore.getState>['updateSettings']>[0]): void => {
    void useStore.getState().updateSettings(patch, pane).then((saved) => saved && setDraft(null))
  }
  const changed = draft !== null && draft !== prompt
  // What choice cards add after the system prompt (the same rule as the request), shown so nobody
  // wonders where it came from.
  const howTo = settings.choiceCards && settings.choiceInstructions ? (settings.choiceTool ? CHOICES_TOOL_INSTRUCTION : settings.choiceFenced ? CHOICES_INSTRUCTION : '') : ''

  return (
    <section className={`chat-prompt ${compact ? 'is-compact' : ''}`} aria-label={t('System prompt')}>
      <div className="chat-prompt-head">
        <span className="chat-prompt-label">{t('System prompt')}</span>
        {draft === null && (
          <>
            {prompt && <CopyButton text={prompt} />}
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => setDraft(prompt)}>
              <PenIcon size={13} />
              {prompt ? t('Edit') : t('Add one')}
            </button>
          </>
        )}
      </div>
      {draft === null ? (
        prompt ? (
          <div
            className={`chat-prompt-text ${open ? '' : 'is-clamped'}`}
            onClick={() => setOpen(true)}
            title={open ? undefined : t('Show all')}
            {...(open
              ? { tabIndex: -1 }
              : {
                  role: 'button',
                  tabIndex: 0,
                  'aria-expanded': false,
                  onKeyDown: (e: KeyboardEvent) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return
                    e.preventDefault()
                    setOpen(true)
                  }
                })}
          >
            {prompt}
          </div>
        ) : (
          <p className="chat-prompt-none">{t('None. The model gets only your messages.')}</p>
        )
      ) : (
        <>
          <textarea className="chat-prompt-edit" rows={6} value={draft} autoFocus onChange={(e) => setDraft(e.target.value)} placeholder={t('Instructions the model follows for this chat')} />
          <div className="chat-prompt-actions">
            <button className="tw-btn tw-btn-sm tw-btn-primary" disabled={!changed} onClick={() => update({ systemPrompt: draft })} title={started ? t('Every message is sent again under the new system prompt') : undefined}>
              {started ? t('Save, restarting the cache') : t('Save')}
            </button>
            {started && (
              <button
                className="tw-btn tw-btn-sm"
                disabled={!changed || !draft.trim()}
                onClick={() => update({ pendingInstruction: [settings.pendingInstruction, draft].filter((t) => t.trim()).join('\n\n') })}
                title={t('Goes into your next message instead, so everything before it stays cached')}
              >
                {t('From the next message on')}
              </button>
            )}
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => setDraft(null)}>
              {t('Cancel')}
            </button>
          </div>
          {started && <p className="field-note">{t('Saving sends the whole chat again under the new prompt, so the prompt cache restarts. From the next message on keeps it.')}</p>}
        </>
      )}
      {howTo && draft === null && (
        <details className="chat-prompt-added">
          <summary>{t('Choice cards add their how-to after it')}</summary>
          <div className="chat-prompt-text">{howTo}</div>
          <button
            className="tw-btn tw-btn-ghost tw-btn-sm"
            onClick={() => update({ choiceInstructions: false })}
            title={t('Your own prompt then says how to offer choices. The system prompt changes, so the prompt cache restarts.')}
          >
            {t('Stop adding it')}
          </button>
        </details>
      )}
      {settings.pendingInstruction.trim() && draft === null && (
        <p className="chat-prompt-pending">{t('From your next message: {instruction}', { instruction: settings.pendingInstruction })}</p>
      )}
      {history.length > 0 && (
        <details className="chat-prompt-history">
          <summary>{t('Earlier system prompts ({count})', { count: history.length })}</summary>
          {[...history].reverse().map((h) => (
            <div key={h.until} className="chat-prompt-old">
              <div className="chat-prompt-old-head">
                <span>{t('Used until {date}', { date: date(h.until, { dateStyle: 'medium', timeStyle: 'short' }) })}</span>
                <CopyButton text={h.text} />
              </div>
              <div className="chat-prompt-text">{h.text}</div>
            </div>
          ))}
        </details>
      )}
    </section>
  )
}

/** A quiet line on a reply written under an earlier system prompt, to read or copy that prompt. */
export function EarlierPrompt({ createdAt }: { createdAt: number }) {
  const pane = usePane()
  const history = useStore((s) => (s.current ? paneOf(s.current, pane).settings.promptHistory : undefined))
  const now = useStore((s) => (s.current ? paneOf(s.current, pane).settings.systemPrompt : ''))
  const used = history?.find((h) => createdAt < h.until)
  // Changed and changed back: the reply's prompt is the one in use, so there's nothing to flag.
  if (!used || used.text === now) return null
  return (
    <details className="earlier-prompt">
      <summary>{t('Written under an earlier system prompt')}</summary>
      <div className="chat-prompt-text">{used.text}</div>
      <CopyButton text={used.text} label={t('Copy that prompt')} />
    </details>
  )
}
