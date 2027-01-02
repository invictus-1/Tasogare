import { Fragment, useEffect, useRef, useState } from 'react'
import { changesLeft, checkpointLeft, type CodeChange } from '@shared/code'
import type { CodeEntry, CodeFile, CodeMode, CodePending, CodeTask, DiffLine } from '@shared/code'
import { claudeModelOf, SUMMARIZE_AT, usesPlan, type EngineView } from '@shared/story'
import { useCode } from '../codeStore'
import { asks, focusUnlessTyping } from '../focus'
import { modelName, useStore } from '../store'
import { Accounts, EFFORTS, engineProblem, limitUsed, OpenCodePanel, openModelOf, OpenModelSelect, signInOf, tokens, useClaudeModels, useOpenCode, usePlans } from './EngineControls'
import { Between, Said, SendOrStop } from './Between'
import { AddFolderButton, AttachButton, CodeBox, SentFiles } from './CodeFiles'
import { useAttached } from '../attachedFiles'
import { ExtrasPanel } from './ExtrasPanel'
import { SentAt } from './SentAt'
import { answerOf, draftOf, onDrafts, setAnswer, setDraft } from '../sessionDrafts'
import { together } from '../typed'
import { SessionBookmarks, SessionText, SessionThread, SessionTools, usedAfter, UsedLine, useNew } from './SessionThread'
import { EmptySky } from './Sky'
import { StoryView } from './StoryView'
import { CopyIconButton } from './Message'
import { AlertIcon, CheckIcon, CloseIcon, FolderIcon, GlobeIcon, SendIcon, SidebarIcon, StopIcon, UndoIcon } from './Icons'
import { answerWords, gapWords, noteWords, outputWords, pendingNote, riskWords } from '@shared/codeWords'
import { step } from '@shared/stepWords'
import { date, list, number, said, sentences, t, tn, tx } from '@/words'

// The Code tab: one session's transcript, the agent's approvals and questions, and your messages.

const MODES: { id: CodeMode; label: string; note: string }[] = [
  { id: 'plan', label: t('Plan'), note: t('The agent looks around and writes a plan; nothing changes until you run it.') },
  { id: 'ask', label: t('Ask first'), note: t('Every edit and command waits for you.') },
  { id: 'edits', label: t('Accept edits'), note: t('Edits go through (each can be undone); commands, deletions and files that tools run by themselves still ask.') },
  { id: 'read', label: t('Read only'), note: t('The agent can look but not change anything or run commands.') }
]

export function Diff({ lines }: { lines: DiffLine[] }) {
  return (
    <pre className="code-diff">
      {lines.map((l, i) => (
        <span key={i} className={`diff-${l.kind}`}>
          {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '− ' : l.kind === 'gap' ? '⋯ ' : '  '}
          {l.kind === 'gap' ? gapWords(l.text) : l.text}
        </span>
      ))}
    </pre>
  )
}

export function DecisionNote({ entry }: { entry: Extract<CodeEntry, { kind: 'note' }> }) {
  if (!entry.decline) return <div className="code-note">{noteWords(entry.text)}</div>
  return (
    <details className="code-decision">
      <summary><strong>{t('Declined')}</strong> · {entry.decline.summary ? entry.text : step(entry.text)} · {entry.decline.reason ? t('Your reason') : t('No reason given')}</summary>
      <div tabIndex={0} role="region" aria-label={t('Your decision')} dir="auto">{entry.decline.reason || t('You declined without adding a reason.')}</div>
    </details>
  )
}

function DeclineNote({ text, setText }: { text: string; setText: (text: string) => void }) {
  return <textarea rows={2} className="code-decline-note" aria-label={t('Why you declined')} value={text} placeholder={t('Why not? (optional, the agent reads it)')} onChange={(e) => setText(e.target.value)} />
}

/** What you've begun to answer this card, kept while you look at another session. */
function useAnswer(p: CodePending): [string, (text: string) => void] {
  const session = useCode((s) => s.current?.id) ?? ''
  const [, redraw] = useState(0)
  return [answerOf(session, p.id), (text) => (setAnswer(session, p.id, text), redraw((n) => n + 1))]
}

export function ToolEntry({ e }: { e: Extract<CodeEntry, { kind: 'tool' }> }) {
  const [open, setOpen] = useState(false)
  const replies = e.tool === 'let_characters_act' && e.characterReplies?.length ? e.characterReplies : undefined
  const has = !!e.output || !!e.diff || !!replies || e.status === 'declined'
  const mark = { running: '…', done: '✓', declined: '✕', error: '!', undone: '↶' }[e.status]
  return (
    <div className={`code-tool code-tool-${e.status}`} data-tool={e.tool} data-node={e.id}>
      <button className="code-tool-head" disabled={!has} aria-expanded={open} aria-label={said(step(e.title, e.tool), replies && (open ? t('Hide replies') : t('Show replies · spoilers')), e.status === 'declined' && t('declined'), e.status === 'undone' && t('undone'), e.status === 'error' && t('failed'))} onClick={() => setOpen((o) => !o)}>
        <span className="code-tool-mark" aria-hidden="true">
          {mark}
        </span>
        <span className="code-tool-title">{step(e.title, e.tool)}</span>
        {replies && <span className="cast-reveal">{open ? t('Hide replies') : t('Show replies · spoilers')}</span>}
        {e.status === 'declined' && <span className="code-tool-note">{t('declined')}</span>}
        {e.status === 'undone' && <span className="code-tool-note">{t('undone')}</span>}
        {e.status === 'error' && <span className="code-tool-note">{t('failed')}</span>}
      </button>
      {open && replies && (
        <div className="cast-replies" role="region" aria-label={t('Character replies')} tabIndex={0}>
          <span className="field-note">{t('What each character sent before the writer shaped the scene. The finished scene may differ.')}</span>
          {replies.map(({ name, reply, issue }, index) => (
            <div key={index}>
              <b dir="auto">{name}</b>
              {reply ? <p dir="auto">{reply}</p> : <p className="field-note">{issue === 'late' ? t('Ran out of time.') : issue === 'unseparated' ? t('Reply withheld because private notes could be mixed in.') : t('No reply reached the writer.')}</p>}
            </div>
          ))}
        </div>
      )}
      {open && e.status === 'declined' && <div className="code-full-decline" tabIndex={0} dir="auto">{step(e.title, e.tool)}</div>}
      {open && e.diff && <Diff lines={e.diff} />}
      {open && e.output && <pre className="code-output">{outputWords(e.output)}</pre>}
    </div>
  )
}

/** The agent's own checklist for the request, kept with update_tasks. */
function Tasks({ tasks }: { tasks: CodeTask[] }) {
  const done = tasks.filter((t) => t.status === 'done').length
  return (
    <div className="code-tasks" aria-label={t("The agent's tasks")}>
      <div className="code-tasks-head">
        {t('Tasks · {done} of {all} done', { done, all: tasks.length })}
      </div>
      <ol>
        {tasks.map((t, i) => (
          <li key={i} className={`code-task code-task-${t.status}`}>
            <span className="code-task-mark" aria-hidden="true">
              {t.status === 'done' ? '✓' : t.status === 'doing' ? '›' : '○'}
            </span>
            {t.title}
          </li>
        ))}
      </ol>
    </div>
  )
}

/** Your message, with Rewind to here (asks once more: it puts files back and cuts what came after). */
export function UserEntry({ text, files, at, about, index, onRewound, busy }: { text: string; files?: CodeFile[]; at?: number; about?: boolean; index: number; onRewound: (back: { text: string; files: CodeFile[] }) => void; busy: boolean }) {
  const [sure, setSure] = useState(false)
  const fresh = useNew(at)
  return (
    <div className={`code-user-row ${fresh}`} data-node={index}>
      {!busy &&
        (sure ? (
          <button className="tw-btn tw-btn-sm tw-btn-danger code-rewind" autoFocus onBlur={() => setSure(false)} onClick={() => void useCode.getState().rewind(index).then((back) => back && onRewound(back))}>
            {t('Put files back and rewind')}
          </button>
        ) : (
          <button className="tw-btn tw-btn-ghost tw-btn-sm code-rewind" title={t('Go back to just before this message: files changed since are put back')} onClick={() => setSure(true)}>
            <UndoIcon size={13} />
            {t('Rewind to here')}
          </button>
        ))}
      <div className="code-user-said">
        <div className="code-user tw-msg-user">
          <SentFiles files={files} />
          {text}
        </div>
        <div className="code-user-foot">
          {at && <SentAt at={at} about={about} />}
          {text && <CopyIconButton text={() => text} />}
        </div>
      </div>
    </div>
  )
}

/** The agent is waiting on you: approve or decline a change or command, or answer a question. */
const WHAT: Record<CodeChange['kind'], string> = { edit: t('Change'), write: t('New file'), folder: t('New folder'), rename: t('New name') }
const nameOfChange = (c: CodeChange): string => (c.to ? `${c.path} → ${c.to}` : c.path)

/** Several changes to say yes to together. One you leave out takes along the ones that need it. */
function ChangesCard({ p, changes }: { p: CodePending; changes: CodeChange[] }) {
  const respond = useCode((s) => s.respond)
  const [out, setOut] = useState<ReadonlySet<string>>(new Set())
  const [text, setText] = useAnswer(p)
  const left = changesLeft(changes, out)
  const at = p.checkpoint && checkpointLeft(changes, left, p.checkpoint.from, p.checkpoint.to)
  const toggle = (id: string): void => {
    const next = new Set(out)
    if (!next.delete(id)) next.add(id)
    setOut(next)
  }
  return (
    <div className="code-pending code-changes" role="dialog" aria-label={t('Make these changes?')} {...asks}>
      <div className="code-pending-head">
        {!changes.length ? t('Nothing to remember?') : tn('Make these {n} changes?', changes.length, { one: 'Make this change?' })} <span className="code-changes-what">{step(p.title, 'propose_changes')}</span>
      </div>
      <ul>
        {changes.map((c) => {
          const missing = out.has(c.id) ? [] : c.needs.filter((n) => !left.has(n)).map((n) => changes.find((x) => x.id === n)!)
          return (
            <li key={c.id} className={left.has(c.id) ? '' : 'is-out'}>
              <label>
                <input type="checkbox" checked={left.has(c.id)} disabled={missing.length > 0} onChange={() => toggle(c.id)} />
                <span className="tw-badge">{WHAT[c.kind]}</span>
                <code>{nameOfChange(c)}</code>
              </label>
              {missing.length > 0 && (
                <p className="code-change-note" role="status">
                  {t("Left out too: it can't go without {names}.", { names: list(missing.map(nameOfChange)) })}
                </p>
              )}
              {c.note && (
                <p className="code-change-note code-change-careful">
                  <AlertIcon size={13} /> {c.note}
                </p>
              )}
              {c.diff && (
                <details open={changes.length < 4}>
                  <summary>{t('What changes')}</summary>
                  <Diff lines={c.diff} />
                </details>
              )}
            </li>
          )
        })}
      </ul>
      {p.checkpoint && (
        <p className="field-note code-checkpoint" role="status">
          {sentences(
            at! > p.checkpoint.from
              ? at! < p.checkpoint.to
                ? t("After this, the story's memory counts as up to date through section {at}, not {to}, as you left out something that comes after it.", { at: String(at), to: String(p.checkpoint.to) })
                : t("After this, the story's memory counts as up to date through section {at}.", { at: String(at) })
              : left.size < changes.length
                ? t("The story's memory stays up to date through section {from} only, as you left something out. The sections after it come up again next time.", { from: String(p.checkpoint.from) })
                : t("The story's memory stays up to date through section {from} only. The sections after it come up again next time.", { from: String(p.checkpoint.from) }),
            p.checkpoint.without && at! > p.checkpoint.from && t('Nothing here is about section {sections}.', { sections: String(p.checkpoint.without) })
          )}
        </p>
      )}
      <p className="field-note">{t('Nothing has been changed yet. What you say yes to is done all together or not at all, and can be undone.')}</p>
      <div className="code-pending-actions">
        <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={!left.size && changes.length > 0} onClick={() => void respond({ approve: true, chosen: [...left] })}>
          <CheckIcon size={14} />
          {!changes.length ? t('Yes') : left.size === changes.length ? (changes.length === 1 ? t('Make the change') : t('Make all changes')) : t('Make {some} of {all}', { some: left.size, all: changes.length })}
        </button>
        <DeclineNote text={text} setText={setText} />
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void respond({ approve: false, text: text.trim() || undefined })}>
          <CloseIcon size={14} />
          {t('Decline')}
        </button>
      </div>
    </div>
  )
}

export function PendingCard({ p }: { p: CodePending }) {
  const respond = useCode((s) => s.respond)
  const [text, setText] = useAnswer(p)
  if (p.changes) return <ChangesCard p={p} changes={p.changes} />
  if (p.kind === 'question') {
    return (
      <div className="code-pending code-question" role="dialog" aria-label={t('The agent asks')}>
        <div className="code-pending-head">{t('The agent asks')}</div>
        <p className="code-question-text">{p.question}</p>
        {p.options && p.options.length > 0 && (
          <div className="code-options">
            {p.options.map((o) => (
              <button key={o} className="tw-btn tw-btn-sm" onClick={() => void respond({ approve: true, text: o })}>
                {o}
              </button>
            ))}
          </div>
        )}
        <form
          className="code-answer"
          onSubmit={(e) => {
            e.preventDefault()
            if (text.trim()) void respond({ approve: true, text: text.trim() })
          }}
        >
          <input autoFocus value={text} placeholder={t('Your answer')} onChange={(e) => setText(e.target.value)} />
          <button className="tw-btn tw-btn-primary tw-btn-sm" type="submit" disabled={!text.trim()}>
            {t('Answer')}
          </button>
        </form>
      </div>
    )
  }
  const what =
    p.kind === 'command'
      ? t('Run this command?')
      : p.kind === 'delete'
        ? t('Move this file to the Recycle Bin?')
        : p.kind === 'read'
          ? t('Let the agent read this file?')
          : p.kind === 'page'
            ? t('Let the agent open this page?')
            : p.kind === 'tool'
              ? t('Let the agent use this tool?')
              : p.kind === 'write'
                ? t('Create this file?')
                : t('Make this change?')
  const careful = p.kind === 'command' ? t("Read it before you approve; Tasogare can't undo what a command does.") : p.kind === 'read' ? t('Say no unless the work needs it.') : t('Read it before you approve.')
  // Only a tool that just reads, with nothing to be careful about, has its yes ready under Enter.
  const reads = !!p.readOnly && !p.risk
  return (
    <div className={`code-pending ${p.risk ? 'code-risky' : ''}`} role="dialog" aria-label={what} {...(reads ? {} : asks)}>
      <div className="code-pending-head">
        {what} {p.path && <code>{p.path}</code>}
      </div>
      {p.diff && <Diff lines={p.diff} />}
      {p.command && <pre className="code-command">{p.command}</pre>}
      {p.risk && (
        <p className="code-risk" role="alert">
          <AlertIcon size={14} /> {sentences(t('Careful: {risk}.', { risk: riskWords(p.risk) }), careful)}
        </p>
      )}
      {p.note && <p className="field-note">{pendingNote(p.note)}</p>}
      {p.kind === 'page' && <p className="field-note">{t("Its address is sent to that website, and can carry words from your project with it. Say no if it holds more than you'd expect.")}</p>}
      {p.kind === 'tool' && !p.risk && <p className="field-note">{t("It belongs to an MCP server you turned on for this folder. Tasogare can't see or undo what it does.")}</p>}
      {p.kind === 'command' && !p.risk && !p.note && (
        <p className="field-note">{t('Commands run in the project folder but can reach outside it, and only file edits can be undone. They are not given environment values that look like keys or passwords.')}</p>
      )}
      <div className="code-pending-actions">
        <button className="tw-btn tw-btn-primary tw-btn-sm" ref={reads ? focusUnlessTyping : undefined} onClick={() => void respond({ approve: true })}>
          <CheckIcon size={14} />
          {p.kind === 'command' ? t('Run it') : t('Approve')}
        </button>
        {(p.kind === 'edit' || p.kind === 'write') && !p.risk && !p.once && (
          <button className="tw-btn tw-btn-sm" title={t('Approve, and let later edits in this session through without asking')} onClick={() => void respond({ approve: true, always: true })}>
            {t('Approve all edits')}
          </button>
        )}
        {p.kind === 'command' && !p.risk && !p.note && (
          <button className="tw-btn tw-btn-sm" title={t("Run it, and don't ask again for this exact command in this session. It runs whatever the project's files say at the time.")} onClick={() => void respond({ approve: true, always: true })}>
            {t('Always allow this command')}
          </button>
        )}
        {p.kind === 'tool' && !p.risk && (
          <button className="tw-btn tw-btn-sm" title={t("Use it, and don't ask again for this tool in this folder")} onClick={() => void respond({ approve: true, always: true })}>
            {t('Always allow this tool')}
          </button>
        )}
        <DeclineNote text={text} setText={setText} />
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void respond({ approve: false, text: text.trim() || undefined })}>
          <CloseIcon size={14} />
          {t('Decline')}
        </button>
      </div>
    </div>
  )
}

/** Whether this reply is the last thing the agent said before your next message: its tools go there. */
export const endsTurn = (entries: CodeEntry[], i: number, running: boolean): boolean => {
  const next = entries.slice(i + 1).find((e) => e.kind !== 'note')
  return next ? next.kind === 'user' : !running
}

/** Context: what the last request held, and when a long conversation is summarized. A story saves its own setting. */
export function ContextMenu({ engine, busy, onSave }: { engine: EngineView | null; busy: boolean; onSave?: (n: number) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const info = engine?.codeContext
  const target = info?.target ?? 0
  const [value, setValue] = useState(String(target))
  const [custom, setCustom] = useState('')
  const presets = SUMMARIZE_AT.filter((n) => !n || info && n >= info.minimum && n <= info.maximum)
  const selected = value === 'custom' ? Number(custom) : Number(value)
  const valid = value === '0' || !!info && Number.isSafeInteger(selected) && selected >= info.minimum && selected <= info.maximum
  const fmt = (n: number) => number(n)
  const used = engine?.context ?? 0
  const u = info?.usage
  const cap = info?.capacity
  const parts: [string, number][] = u ? [[t('New input'), u.input], [t('Read from cache'), u.cacheRead], [t('Written to cache'), u.cacheWrite]] : [[t('Input'), used]]
  const open = () => {
    setValue(presets.includes(target) ? String(target) : 'custom')
    setCustom(target ? String(target) : '')
    dialog.current?.showModal()
  }
  return (
    <>
      <button type="button" className="context-trigger" aria-haspopup="dialog" onClick={open}>{t('Context')}{target ? ` · ${fmt(target)}` : ''} ▾</button>
      <dialog className="code-context" ref={dialog} aria-label={t('Context')}>
        <header><strong>{t('Context')}</strong><button className="tw-btn tw-btn-ghost tw-btn-sm" aria-label={t('Close context')} onClick={() => dialog.current?.close()}><CloseIcon size={16} /></button></header>
        {engine && <>
          <div className="context-numbers"><span>{t('Last request')}</span><b>{cap ? t('{used} / {all} tokens', { used, all: cap }) : tn('{n} tokens', used, { one: '{n} token' })}</b></div>
          {used > 0 && <>
            <div className="context-track" aria-hidden="true">{parts.map(([key, n]) => <i key={key} style={{ width: 100 * n / Math.max(cap ?? used, used) + '%' }} />)}</div>
            <dl>{parts.map(([label, n]) => <div key={label}><dt>{label}</dt><dd>{fmt(n)} · {number(Math.round(n * 1000 / used) / 1000, { style: 'percent', maximumFractionDigits: 1 })}</dd></div>)}</dl>
          </>}
          <p>{sentences(cap ? t('Window from the selected model.') : t('Model window unavailable.'), t('Percentages refer to input on the last request. Tool and message counts are combined.'))}</p>
          {info?.compactedAt && <p>{t('Last compacted {when}', { when: date(info.compactedAt, { dateStyle: 'medium', timeStyle: 'short' }) })}</p>}
        </>}
        {info?.adjustable ? <form onSubmit={(e) => {
          e.preventDefault()
          if (busy || !valid) return
          if (selected !== target) {
            if (onSave) onSave(selected)
            else void useCode.getState().setAgent({ summarizeAt: selected })
          }
          dialog.current?.close()
        }}>
          <label>{t('Auto-compact at')}
            <select value={value} disabled={busy} onChange={(e) => setValue(e.target.value)}>
              {presets.map((n) => <option key={n} value={n}>{n ? tn('{n} tokens', n, { one: '{n} token' }) : t('Auto')}</option>)}
              <option value="custom">{t('Custom…')}</option>
            </select>
          </label>
          {value === 'custom' && <label>{t('Tokens')}<input type="number" inputMode="numeric" min={info.minimum} max={info.maximum} step={1} required disabled={busy} value={custom} onChange={(e) => setCustom(e.target.value)} /></label>}
          <p>
            {sentences(
              busy ? t('Wait for this turn to finish before making changes.') : value === 'custom' ? t('Choose {least} to {most} tokens.', { least: info.minimum, most: info.maximum }) : t('Auto lets the engine decide. A lower target summarizes older messages sooner.'),
              onSave ? t('Applies to every conversation on this story from its next turn. The engine may compact earlier.') : t('Applies to the next turn in this session. The engine may compact earlier.')
            )}
          </p>
          <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={busy || !valid}>{t('Save')}</button>
        </form> : <p>{!engine ? t('Tasogare’s own agent shows session totals and has no automatic summary setting. Choose Claude Code or a supported OpenCode provider for a context target.') : t('This model or connection controls its own context window. A custom threshold is unavailable.')}</p>}
      </dialog>
    </>
  )
}

export function CodeView() {
  const story = useCode((s) => s.story)
  return story ? <StoryView /> : <CodingView />
}

function CodingView() {
  const current = useCode((s) => s.current)
  const models = useStore((s) => s.models)
  const toggleSidebar = useStore((s) => s.toggleSidebar)
  const [, redraw] = useState(0)
  useEffect(() => onDrafts(() => redraw((n) => n + 1)), [])
  const id = current?.id ?? ''
  const text = draftOf(id)
  const setText = (t: string): void => setDraft(id, t)
  const attached = useAttached(id)
  const takeBack = (back: { text: string; files: CodeFile[] }): void => {
    // In front of what you've written since, which stays.
    setText(together(back.text, draftOf(id)))
    void attached.restore(back.files)
  }
  const status = useCode((s) => s.engine)
  const accounts = useCode((s) => s.accounts)
  const [choosing, setChoosing] = useState(false)
  const [panel, setPanel] = useState(false)
  const [extrasOpen, setExtrasOpen] = useState(false)
  const extras = useCode((s) => s.extras)
  const [change, setChange] = useState<{ id: string; label: string; patch: Parameters<ReturnType<typeof useCode.getState>['setAgent']>[0]; why?: string } | null>(null)
  useEffect(() => void useCode.getState().init(), [])
  const plans = usePlans()
  const engine = current?.engine ?? null
  const byOpenCode = engine?.runner === 'opencode'
  // Looked at from the start, so the menu knows whether there is a copy to use.
  const openCode = useOpenCode(!!current)
  const claudeModels = useClaudeModels(useCode((s) => s.engine))
  // Claude Code is only asked about once a session uses it.
  useEffect(() => {
    if (!engine) return
    void useCode.getState().loadAccounts()
    // Asked again each time you come back, as a key may have been added in Settings; it costs nothing.
    void useCode.getState().checkEngine()
  }, [id, !engine, engine?.account])
  // Looked at again after each message, as one that has changed since is off.
  useEffect(() => {
    useCode.setState({ extras: null })
    setExtrasOpen(false)
  }, [id])
  useEffect(() => {
    if (engine && !current?.running) void useCode.getState().loadExtras()
  }, [id, !engine, current?.running])
  // A message stopped before it was sent comes back to the box, in front of what you've begun since.
  // On a page opened later, only to an empty one: it may be in there already.
  const unsent = current?.running ? null : engine?.unsent
  const worked = useRef('')
  if (current?.running) worked.current = id
  useEffect(() => {
    if (unsent === null || unsent === undefined) return
    if ((worked.current === id && !draftOf(id).startsWith(unsent || '\n')) || (!draftOf(id) && !attached.files.length)) takeBack({ text: unsent, files: engine!.unsentFiles })
    worked.current = ''
  }, [unsent])
  const count = current?.entries.length ?? 0
  const lastText = current?.entries.at(-1)?.kind === 'assistant' ? (current.entries.at(-1) as { text: string }).text.length : 0
  // Your own message brings the page back to its end, as does a question for you.
  const asked = (current?.entries.filter((e) => e.kind === 'user' || e.kind === 'said').length ?? 0) + (current?.between.length ?? 0)

  if (!current) {
    return (
      <main className="chat code-view">
        <header className="chat-head drag">
          <button className="tw-btn tw-btn-ghost tw-btn-icon no-drag" aria-label={t('Toggle sidebar (Ctrl+B)')} onClick={toggleSidebar}>
            <SidebarIcon />
          </button>
          <h1 className="chat-title">{t('Code')}</h1>
        </header>
        <div className="empty">
          <EmptySky watch />
          <div className="empty-copy">
            <h2 className="t-display empty-title">{t('Code with an agent')}</h2>
            <p className="empty-sub">{t('Choose a project folder. The agent reads, edits and runs things there, and asks before it changes anything.')}</p>
            <button className="tw-btn tw-btn-primary" onClick={() => void useCode.getState().create()}>
              <FolderIcon />
              {t('Open a folder')}
            </button>
          </div>
        </div>
      </main>
    )
  }
  const shownModels = models.filter((m) => !m.hidden)
  const problem = engine && engineProblem(status, engine, openCode, plans)
  const claudeModel = engine ? claudeModelOf(claudeModels, engine.model) : undefined
  const openModel = byOpenCode ? openModelOf(engine, models, claudeModels, openCode) : null
  const efforts = (byOpenCode ? openModel?.efforts : claudeModel?.efforts) ?? []
  const plan = !!engine && usesPlan(engine)
  const signIn = engine && signInOf(engine, openCode)
  const extrasOnCount = extras?.filter((x) => x.state === 'on' && (!x.only || x.only === engine?.runner)).length ?? 0
  const signedIn = engine && status?.account === engine.account ? status : null
  const accountName = accounts.find((a) => a.id === engine?.account)?.name ?? ''
  const asking = change?.id === id ? change : null
  // Another model, account or payer starts with an empty cache, so a session under way asks first.
  const choose = (label: string, patch: NonNullable<typeof change>['patch'], why?: string): void => {
    if (engine?.context) setChange({ id, label, patch, why })
    else void useCode.getState().setAgent(patch)
  }
  const chooseAgent = (to: string): void => {
    setChoosing(false)
    setChange(null)
    if (to === 'opencode' && !openCode?.installed) return setPanel(true)
    setPanel(false)
    if (to === 'own') return void useCode.getState().setAgent({ agent: 'own' })
    const patch = to === 'opencode' ? { agent: 'opencode' as const } : { agent: 'claude' as const, billing: to as 'plan' | 'api' }
    if (!engine) void useCode.getState().setAgent(patch)
    // Each engine keeps its own copy of the conversation, unlike a change of payer.
    else if (byOpenCode !== (to === 'opencode')) choose(to === 'opencode' ? 'OpenCode' : 'Claude Agent', patch, t('{engine} keeps its own copy of the conversation, so the session goes on there from the recent part.', { engine: to === 'opencode' ? 'OpenCode' : 'Claude Code' }))
    else choose(to === 'plan' ? t('your Claude plan') : t('your API key'), patch)
  }
  // While it works, your words wait for it.
  const canWrite = !!(text.trim() || attached.files.length) && (current.running || !problem)
  const send = (now = false): void => {
    if (!canWrite) return
    const { files } = attached
    setText('')
    attached.set([])
    void useCode.getState().send(text.trim(), files, now).then((sent) => {
      if (sent) return
      setText(together(text, draftOf(id)))
      attached.back(files)
    })
  }
  return (
    <main className="chat code-view">
      <header className="chat-head drag">
        <button className="tw-btn tw-btn-ghost tw-btn-icon no-drag" aria-label={t('Toggle sidebar (Ctrl+B)')} onClick={toggleSidebar}>
          <SidebarIcon />
        </button>
        <h1 className="chat-title">{current.title}</h1>
        <span className="code-folder no-drag" title={current.folder}>
          <FolderIcon size={14} />
          {current.folder.split(/[\\/]/).pop()}
        </span>
        {current.instructions && (
          <span className="code-chip code-instructions no-drag" title={t("The agent reads {instructions} for how this project is written. It can't change what the agent asks you first.", { instructions: current.instructions })}>
            {current.instructions}
          </span>
        )}
        <button
          className="code-chip code-web no-drag"
          aria-pressed={current.web && current.webAvailable}
          disabled={!current.webAvailable}
          title={byOpenCode ? t('Opening web pages, for this session. Pages can hold text written for an agent; what it does still asks you first. OpenCode has no web search here.') : current.webAvailable ? t("Claude's web search and page reading, for this session. Pages can hold text written for an agent; what it does still asks you first.") : t('Web search needs a Claude model')}
          onClick={() => void useCode.getState().setOptions({ web: !current.web })}
        >
          <GlobeIcon size={13} />
          {t('Web')}
        </button>
        <div className="tw-seg code-modes no-drag" role="radiogroup" aria-label={t('What the agent may do')}>
          {MODES.map((m) => (
            <button key={m.id} role="radio" aria-checked={current.mode === m.id} aria-pressed={current.mode === m.id} title={m.note} onClick={() => void useCode.getState().setOptions({ mode: m.id })}>
              {m.label}
            </button>
          ))}
        </div>
        {byOpenCode ? (
          <OpenModelSelect engine={engine} models={claudeModels} disabled={current.running} onChoose={(name, open) => choose(name, { open })} />
        ) : engine ? (
          <select className="code-model no-drag" aria-label={t('Model')} disabled={current.running} value={claudeModel?.value ?? engine.model} onChange={(e) => choose(claudeModels.find((m) => m.value === e.target.value)?.name ?? e.target.value, { model: e.target.value })}>
            {!claudeModel && <option value={engine.model}>{engine.model}</option>}
            {claudeModels.map((m) => (
              <option key={m.value} value={m.value} title={m.note}>
                {m.name}
              </option>
            ))}
          </select>
        ) : (
          <select
            className="code-model no-drag"
            aria-label={t('Model')}
            value={`${current.providerId}::${current.modelId}`}
            onChange={(e) => {
              const [providerId, modelId] = e.target.value.split('::')
              void useCode.getState().setOptions({ providerId, modelId })
            }}
          >
            {!shownModels.some((m) => m.providerId === current.providerId && m.id === current.modelId) && (
              <option value={`${current.providerId}::${current.modelId}`}>{modelName(models, current.modelId)}</option>
            )}
            {shownModels.map((m) => (
              <option key={`${m.providerId}::${m.id}`} value={`${m.providerId}::${m.id}`}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <button
          className="tw-btn tw-btn-ghost tw-btn-sm no-drag"
          disabled={current.running || current.undoable.length === 0}
          title={current.undoable.length ? t('Undo: {label}', { label: current.undoable.at(-1)!.label }) : t('Nothing to undo')}
          onClick={() => void useCode.getState().undo(false)}
        >
          <UndoIcon size={14} />
          {t('Undo')}
        </button>
        <SessionBookmarks session={id} ids={current.entries.map((e) => ('id' in e ? e.id : undefined))} />
        <button
          className="tw-btn tw-btn-ghost tw-btn-sm no-drag code-undo-all"
          disabled={current.running || current.undoable.length < 2}
          title={t('Put back every file this session changed')}
          onClick={() => void useCode.getState().undo(true)}
        >
          {t('Undo all')}
        </button>
      </header>
      <SessionThread key={id} id={id} grows={`${count}:${lastText}:${current.pending?.id ?? ''}`} jump={`${current.pending?.id ?? ''}:${asked}`} running={current.running}>
        {current.entries.length === 0 && (
          <div className="code-intro">
            <p>
              {tx('Ask for something in <b>{folder}</b>: fix a bug, explain a file, add a feature, run the tests.', { b: (s) => <b>{s}</b>, folder: current.folder.split(/[\\/]/).pop() })}
            </p>
            <p className="field-note">{sentences(MODES.find((m) => m.id === current.mode)!.note, t('Every change is snapshotted first, so Undo puts it back.'))}</p>
          </div>
        )}
        {current.entries.map((e, i) =>
          e.kind === 'user' ? (
            e.checkpoint ? (
              <UserEntry key={`${i}:${e.at ?? ''}`} text={e.text} files={e.files} at={e.at} about={e.about} index={i} busy={current.running} onRewound={takeBack} />
            ) : (
              <div key={i} className="code-user tw-msg-user" data-node={i}>
                {e.text}
              </div>
            )
          ) : e.kind === 'said' ? (
            <Said key={e.id} text={e.text} />
          ) : e.kind === 'assistant' ? (
            e.text && (
              <div key={i} className="code-reply" data-node={e.id ?? i}>
                <SessionText text={e.text} live={current.running && i === count - 1} className="code-assistant tw-msg-body md" />
                {endsTurn(current.entries, i, current.running) && <SessionTools session={id} id={e.id} text={e.text} used={usedAfter(current.entries, i)} />}
              </div>
            )
          ) : e.kind === 'tool' ? (
            <Fragment key={e.id}>
              <ToolEntry e={e} />
              <UsedLine entries={current.entries} at={i} />
            </Fragment>
          ) : e.kind === 'question' ? (
            <div key={i} className="code-asked">
              <span>{t('Asked: {question}', { question: e.question })}</span>
              {e.answer && <span className="code-asked-answer">{t('You: {answer}', { answer: answerWords(e.answer) })}</span>}
            </div>
          ) : (
            e.kind === 'note' ? <DecisionNote key={e.decline?.id ?? i} entry={e} /> : <div key={i} className="code-note">{e.text}</div>
          )
        )}
        {current.pending && <PendingCard key={current.pending.id} p={current.pending} />}
        {current.running && !current.pending && (
          <div className="code-working">
            <span className="tw-spin" /> {t('Working')}
          </div>
        )}
        {current.error && (
          <div className="tw-msg-error" role="alert">
            <AlertIcon className="err-icon" />
            <div>{current.error}</div>
          </div>
        )}
        <Between current={current} canSend={!problem} onBack={takeBack} />
      </SessionThread>
      {current.planReady && (
        <div className="code-plan-bar" role="group" aria-label={t('Run the plan')}>
          <span>{t('The plan is ready. Nothing has changed yet.')}</span>
          <button
            className="tw-btn tw-btn-primary tw-btn-sm"
            onClick={() => void useCode.getState().setOptions({ mode: 'ask' }).then(() => useCode.getState().send('Go ahead with the plan.'))}
          >
            {t('Run this plan, asking first')}
          </button>
          <button className="tw-btn tw-btn-sm" onClick={() => void useCode.getState().setOptions({ mode: 'edits' }).then(() => useCode.getState().send('Go ahead with the plan.'))}>
            {t('Run it, accepting edits')}
          </button>
        </div>
      )}
      {current.tasks.length > 0 && <Tasks tasks={current.tasks} />}
      {asking && engine && !current.running && (
        <div className="code-plan-bar story-change" role="group" aria-label={t('Change to {label}', { label: asking.label })} {...asks}>
          <span>
            {t('Change to {label}?', { label: asking.label })} {asking.why ?? t('The next reply sends the whole session again ({context} tokens) instead of reading it from the cache.', { context: tokens(engine.context) })}
          </span>
          <button
            className="tw-btn tw-btn-primary tw-btn-sm"
            onClick={() => {
              setChange(null)
              void useCode.getState().setAgent(asking.patch)
            }}
          >
            {t('Change')}
          </button>
          <button className="tw-btn tw-btn-sm" onClick={() => setChange(null)}>
            {t('Keep it as it is')}
          </button>
        </div>
      )}
      <div className="composer-wrap">
        {problem && (
          <p className="field-note story-engine-note" role="status">
            {problem}{' '}
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void useCode.getState().checkEngine(true)}>
              {t('Check again')}
            </button>
          </p>
        )}
        {panel && !current.running && (
          <OpenCodePanel
            about={plans ? t('Another agent to code with, using any provider in Settings, the models on this PC, a Claude plan, or a sign-in below. It brings its own tools; what it does goes through the same checks, and asks you the same way.') : t('Another agent to code with, using any provider in Settings or the models on this PC. It brings its own tools; what it does goes through the same checks, and asks you the same way.')}
            state={openCode}
            inUse={byOpenCode}
            onClose={() => setPanel(false)}
            onUse={() => chooseAgent('opencode')}
          />
        )}
        {extrasOpen && engine && !current.running && <ExtrasPanel key={id} session={id} engine={engine} onClose={() => setExtrasOpen(false)} />}
        {choosing && plan && plans && !current.running && (
          <Accounts
            inUse={engine!.account}
            onClose={() => setChoosing(false)}
            onChoose={(account, name) => {
              setChoosing(false)
              choose(name, { account }, t('Each account keeps its own conversations, so the session goes on there from the recent part.'))
            }}
          />
        )}
        <CodeBox attached={attached} folders={current.folders} busy={current.running}>
          <textarea
            rows={2}
            value={text}
            placeholder={current.running ? t('Write to it while it works…') : t('Ask the agent')}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send(e.ctrlKey || e.metaKey)
              }
            }}
          />
          <div className="tw-composer-bar">
            <span className="composer-start">
              <AttachButton attached={attached} />
              <AddFolderButton busy={current.running} />
              <select
                className="code-model code-agent"
                aria-label={t('Agent')}
                title={t('What does the work. Claude Agent is the Claude Code on this PC. It and OpenCode bring their own tools; what they do goes through the same checks, and asks you the same way.')}
                disabled={current.running}
                value={byOpenCode ? 'opencode' : engine ? engine.billing : 'own'}
                onChange={(e) => chooseAgent(e.target.value)}
              >
                <option value="own">{t("Tasogare's agent")}</option>
                {plans && <option value="plan">{t('Claude Agent, plan')}</option>}
                {!plans && engine && !byOpenCode && plan && (
                  <option value="plan" disabled>
                    {t('Claude plan, not in this version')}
                  </option>
                )}
                <option value="api" disabled={status?.apiKey === false}>
                  {t('Claude Agent, API key')}
                </option>
                <option value="opencode">{openCode?.installed ? 'OpenCode' : t('Get OpenCode')}</option>
              </select>
              {engine && plan && plans && (
                <button
                  className={`code-chip story-paid story-paid-${engine.paidBy ?? 'plan'}`}
                  disabled={current.running}
                  aria-expanded={choosing}
                  title={sentences(accounts.length > 1 && accountName && `${accountName}.`, engine.paidBy ? t('What Claude Code says it used for the last reply.') : t('Checked with Claude Code before anything is sent.'), signedIn?.email && t('Signed in as {email}.', { email: signedIn.email }), t('Click to choose another Claude account.'))}
                  onClick={() => setChoosing(!choosing)}
                >
                  <span className="chip-text">
                    {accounts.length > 1 && (accountName ? <span className="chip-who">{accountName} · </span> : `${t('Choose an account')} · `)}
                    {signedIn?.plan ?? engine.plan ?? t('Claude plan')}
                  </span>
                </button>
              )}
              {byOpenCode && !plan && engine.open && (
                <span className={`code-chip story-paid story-paid-${openModel?.local || signIn ? 'plan' : 'api'}`} title={signIn ? t("Uses your {name} plan, through OpenCode's own sign-in", { name: signIn.name }) : openModel?.local ? t('It runs on this PC, so it costs nothing') : t('Billed to your key for this provider')}>
                  {signIn ? t('{name} plan', { name: signIn.name }) : openModel?.local ? t('This PC') : t('API key')}
                </span>
              )}
              {byOpenCode && (
                <button className="code-chip" disabled={current.running} aria-expanded={panel} title={t('The copy of OpenCode Tasogare runs this session on')} onClick={() => setPanel(!panel)}>
                  {openCode?.installed ? `OpenCode ${openCode.installed}${openCode.latest ? ` · ${t('update||there is a newer one')}` : ''}` : t('Get OpenCode')}
                </button>
              )}
              {engine && (
                <button className="code-chip" disabled={current.running} aria-expanded={extrasOpen} title={t('Skills, helpers, MCP servers and more for this folder, each off until you turn it on')} onClick={() => setExtrasOpen(!extrasOpen)}>
                  {[t('Extras'), extrasOnCount > 0 && tn('{n} on', extrasOnCount, { one: '{n} on' }), extras?.some((x) => x.state === 'changed') && t('one changed')].filter(Boolean).join(' · ')}
                </button>
              )}
            </span>
            {/* Beside the rest while there's room; otherwise a second row that starts at the left as well. */}
            <span className="composer-end">
              {engine && efforts.length > 0 && (
                <select className="code-model story-effort" aria-label={t('Effort')} title={t('How much the model thinks before it acts')} disabled={current.running} value={byOpenCode ? (engine.open?.effort ?? '') : engine.effort} onChange={(e) => choose(e.target.value ? t('{level} effort', { level: EFFORTS[e.target.value] ?? e.target.value }) : t('Default effort'), byOpenCode ? { open: { effort: e.target.value } } : { effort: e.target.value })}>
                  <option value="">{t('Default effort')}</option>
                  {efforts.map((x) => (
                    <option key={x} value={x}>
                      {EFFORTS[x] ?? x}
                    </option>
                  ))}
                </select>
              )}
              <SendOrStop running={current.running} can={canWrite} onSend={() => send()} />
            </span>
          </div>
        </CodeBox>
        <div className="field-note code-usage">
          <ContextMenu key={id} engine={engine} busy={current.running} />
          {engine
            ? [
                plan && engine.limit && engine.limit.percent >= 75 && limitUsed(engine.limit),
                !plan && engine.cost > 0 && `$${number(engine.cost, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                engine.context > 0 && t('{context} tokens in view', { context: tokens(engine.context) }),
                engine.cached !== null && t('{percent}% cached', { percent: Math.round(engine.cached * 100) })
              ]
                .filter(Boolean)
                .join(' · ')
            : current.tokens.input + current.tokens.cacheRead > 0 &&
            t('{input} in · {output} out · {percent}% cached', { input: tokens(current.tokens.input + current.tokens.cacheRead), output: tokens(current.tokens.output), percent: Math.round((current.tokens.cacheRead / Math.max(1, current.tokens.input + current.tokens.cacheRead)) * 100) })}
        </div>
      </div>
    </main>
  )
}
