import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { extractChoices } from '@shared/choices'
import type { CodeEntry, CodeFile, CodeSessionView } from '@shared/code'
import { castOf, claudeModelOf, COMPLETE_COMMAND, isComplete, isPrepare, PREPARE_COMMAND, reviewOf, SECRET_NOTE, SUMMARIZE_AT, usesPlan, type LeftOut, type StoryAgent, type StoryEngineStatus, type StoryView as Story } from '@shared/story'
import { useCode } from '../codeStore'
import { asks, panel as intoPanel } from '../focus'
import { useStore } from '../store'
import { Between, Said, SendOrStop } from './Between'
import { ChoiceCard } from './ChoiceCard'
import { AttachButton, CodeBox, SentFiles } from './CodeFiles'
import { useAttached } from '../attachedFiles'
import { ContextMenu, DecisionNote, Diff, endsTurn, PendingCard, ToolEntry } from './CodeView'
import { Accounts, EFFORTS, engineProblem, OpenCodePanel, openModelOf, OpenModelSelect, signInOf, tokens, useClaudeModels, useOpenCode, usePlans } from './EngineControls'
import { AlertIcon, BookIcon, ChevronLeft, ChevronRight, FolderIcon, LockIcon, PanelIcon, PenIcon, RefreshIcon, SendIcon, SidebarIcon, SplitIcon, StopIcon, UndoIcon } from './Icons'
import { CopyIconButton } from './Message'
import { SentAt } from './SentAt'
import { draftOf, editOf, onDrafts, setDraft, setEdit } from '../sessionDrafts'
import { together } from '../typed'
import { SessionBookmarks, SessionText, SessionThread, SessionTools, usedAfter, UsedLine, useNew } from './SessionThread'
import { EmptySky } from './Sky'
import { StoryAgents } from './StoryAgents'
import { CancelArc, HOW, StoryArcs } from './StoryArcs'
import { modeName, StoryCast } from './StoryCast'
import { StoryComplete } from './StoryComplete'
import { StoryContinue } from './StoryContinue'
import { StoryPanel, usePanelWidth } from './StoryPanel'
import { StoryPlaces } from './StoryPlaces'
import { StoryPrepare } from './StoryPrepare'
import { StoryReview } from './StoryReview'
import { TrialBar, TrialPage, TryModel } from './StoryTrial'
import { date, list, number, sentences, t, tn, tx } from '@/words'

// Story mode, in the Code tab: you and a model writing in a folder that holds your story. Its
// sections appear here as they are written, in the manuscript's own type; the files are kept by
// the tools. Claude Code on this PC does the writing, on your plan or with your API key, or
// OpenCode does, with any provider you've set up.

const about = (characters: number): string => tokens(Math.round(characters / 4))
const words = (characters: number): string => t('about {n} tokens', { n: about(characters) })
const nameOf = (path: string): string => path.split('/').pop()!.replace(/\.(md|txt)$/i, '')

const SCENE_STATE: Record<Extract<CodeEntry, { kind: 'scene' }>['status'], string> = {
  writing: t('Writing||a section'),
  draft: t('Draft||a section'),
  saved: t('Saved||a section'),
  declined: t('Not kept'),
  stopped: t('Stopped before the end, not saved'),
  undone: t('Undone||a section')
}

const Scene = memo(function Scene({ e, session, running }: { e: Extract<CodeEntry, { kind: 'scene' }>; session: string; running: boolean }) {
  const writing = e.status === 'writing'
  // One you are to see when it is finished waits here, and can be looked at before.
  const [early, setEarly] = useState(false)
  const held = !!e.held && running && !early
  // Only one you watched being written eases in.
  const [came] = useState(writing ? 'msg-enter' : '')
  if (held)
    return (
      <div className="story-held" role="status">
        <span className="tw-spin" />
        <span>{e.cut ? t('Paused for your message') : writing ? t('Writing the section. You see it when it is finished.') : t('Going over the section. You see it when it is finished.')}</span>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => setEarly(true)}>
          {t('Show it now')}
        </button>
      </div>
    )
  return (
    <article className={`story-scene story-scene-${e.status} ${came}`} data-node={e.id} aria-label={t('A section of the story')} aria-busy={writing}>
      <SessionText text={e.text} live={writing} className="story-scene-body md" />
      <footer className="story-scene-foot">
        {writing && <span className="tw-spin" />}
        <span className="story-scene-state">{e.status === 'saved' && e.chapter ? t('Saved to {chapter}', { chapter: e.chapter }) : e.cut && e.status === 'stopped' ? t('Paused for your message') : SCENE_STATE[e.status]}
          {(e.status === 'saved' || e.status === 'draft') && e.reviewed && ` · ${e.reviewed === 'yes' ? t('reviewed||a section') : t('not reviewed||a section')}`}
        </span>
        {!writing && e.text && <SessionTools session={session} id={e.id} text={e.text} />}
      </footer>
    </article>
  )
})

type Version = Story['versions'][number]

/** A few letters that tell one text from another. */
const mark = (text: string): string => [...text].reduce((n, c) => (Math.imul(n, 31) + c.codePointAt(0)!) | 0, text.length).toString(36)

/** Your message, with its versions: changing it or asking again keeps what followed, and ‹ › goes between them. */
function Message({ e, index, version, busy, canSend, onTry, onRewound, onSend }: { e: Extract<CodeEntry, { kind: 'user' }>; index: number; version?: Version; busy: boolean; canSend: boolean; onTry: (index: number) => void; onRewound: (back: { text: string; files: CodeFile[] }) => void; onSend: () => void }) {
  // By its words too: after going back, another message can stand in this place.
  const place = `${useCode((s) => s.current?.id)}:${index}`
  const key = `${place}:${mark(e.text)}`
  const fresh = useNew(e.at)
  const [draft, setText] = useState<string | null>(() => editOf(key) ?? editOf(place))
  const [open, setOpen] = useState(draft !== null)
  const change = (text: string | null): void => {
    setEdit(key, text)
    // How 3.5.0 kept it.
    if (editOf(place) !== null) setEdit(place, null)
    setText(text)
    setOpen(text !== null)
  }
  const { sendAgain, showVersion, rewind } = useCode.getState()
  const again = (text?: string): void => {
    onSend()
    change(null)
    // Refused before anything was set aside: the edit stays open, with your words.
    void sendAgain(index, text).then((sent) => !sent && text !== undefined && useCode.getState().current?.entries[index] && change(text))
  }
  if (draft !== null && open && !busy)
    return (
      <div className="code-user-row">
        <div className="edit-box">
          <textarea
            autoFocus
            aria-label={t('Change your message')}
            value={draft}
            rows={Math.min(16, Math.max(3, draft.split('\n').length + 1))}
            onChange={(x) => change(x.target.value)}
            onKeyDown={(x) => {
              if (x.key === 'Escape') {
                x.preventDefault()
                // Kept for the next Edit; Cancel drops it.
                if (draft === e.text) return change(null)
                setOpen(false)
                useStore.getState().offerUndo(t('Your change was put aside'), async () => setOpen(true))
              }
              if (x.key === 'Enter' && (x.ctrlKey || x.metaKey) && canSend && draft.trim()) again(draft)
            }}
          />
          <div className="edit-box-actions">
            <span className="field-note">{t('Sent as a new version. This one stays in ‹ › with its files.')}</span>
            <button className="tw-btn tw-btn-sm tw-btn-ghost" onClick={() => change(null)}>
              {t('Cancel')}
            </button>
            <button className="tw-btn tw-btn-sm tw-btn-primary" disabled={!canSend || !draft.trim()} onClick={() => again(draft)}>
              {t('Send (Ctrl+Enter)')}
            </button>
          </div>
        </div>
      </div>
    )
  return (
    <div className={`code-user-row story-user-row ${fresh}`} data-node={index}>
      <div className="code-user tw-msg-user">
        <SentFiles files={e.files} />
        {e.text}
      </div>
      {e.checkpoint && (
        <div className="story-user-actions">
          {e.at && <SentAt at={e.at} about={e.about} />}
          {!busy && (
            <span className="story-user-tools">
              {e.text && <CopyIconButton text={() => e.text} />}
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Edit')} title={t('Change this message and send it as a new version')} onClick={() => change(draft ?? e.text)}>
                <PenIcon size={14} />
              </button>
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Another version')} title={t('Send it again for another version of what followed. This one is kept.')} disabled={!canSend} onClick={() => again()}>
                <RefreshIcon size={14} />
              </button>
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Try with another model')} title={t('See how another model answers this, side by side. It works in a copy, so your story stays as it is.')} onClick={() => onTry(index)}>
                <SplitIcon size={14} />
              </button>
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Go back to here')} title={t('Go back to just before this message, files too. What followed is kept.')} onClick={() => void rewind(index).then((back) => back && onRewound(back))}>
                <UndoIcon size={14} />
              </button>
            </span>
          )}
          {version && version.of > 1 && (
            <span className="tw-branch" role="group" aria-label={t('Version {n} of {count}', { n: version.here + 1, count: version.of })} title={t('Each version has its own draft, notes and chapters. Going to another puts its files in your folder.')}>
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Previous version')} disabled={busy || version.here === 0} onClick={() => void showVersion(index, version.here - 1)}>
                <ChevronLeft size={14} />
              </button>
              {version.here + 1} / {version.of}
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Next version')} disabled={busy || version.here === version.of - 1} onClick={() => void showVersion(index, version.here + 1)}>
                <ChevronRight size={14} />
              </button>
            </span>
          )}
        </div>
      )}
    </div>
  )
}

/** A reply, and the card when it ends in choices. `last` is the one you can still answer. */
const Reply = memo(function Reply({ text, node, session, ends, used, plain, last, writing, answer, onSend }: { text: string; node: string | number; session: string; ends: boolean; used?: string; plain: boolean; last: boolean; writing: boolean; answer: string | null; onSend: (text: string) => Promise<boolean> }) {
  const { body, choices } = useMemo(() => extractChoices(text, plain && !writing), [text, plain, writing])
  return (
    <div className="code-reply" data-node={node}>
      {body && <SessionText text={body} live={writing} className="code-assistant tw-msg-body md" />}
      {choices && !writing && <ChoiceCard choices={choices} active={last} answer={answer} onSend={onSend} />}
      {ends && body && <SessionTools session={session} id={typeof node === 'string' ? node : undefined} text={body} used={used} />}
    </div>
  )
})

/** The folder brings rules the model will follow, so they are yours to read and agree to first. */
function Rules({ story }: { story: Story }) {
  const id = useCode((s) => s.current?.id)
  const [open, setOpen] = useState<{ file: string; text: string } | null>(null)
  const fresh = story.rules.filter((r) => r.state !== 'same')
  const read = async (file: string): Promise<void> => {
    if (open?.file === file) return setOpen(null)
    const text = id ? await window.twilight.storyRuleText(id, file) : null
    setOpen({ file, text: text ?? t('This file can no longer be read.') })
  }
  return (
    <section className="code-pending story-rules" aria-label={t("The folder's rules")} {...asks}>
      <div className="code-pending-head">{fresh.some((r) => r.state === 'changed') ? t("The folder's rules have changed") : t('Use the rules in this folder?')}</div>
      <p className="field-note">{t('The model will follow these files as if you had said them yourself. Read them first if the folder came from someone else.')}</p>
      <ul className="story-rule-list">
        {story.rules.map((r) => (
          <li key={r.file}>
            <button className="tw-btn tw-btn-ghost tw-btn-sm" aria-expanded={open?.file === r.file} onClick={() => void read(r.file)}>
              {r.file}
            </button>
            <span className="field-note">
              {r.state === 'new' ? t('New||a file with rules') : r.state === 'changed' ? t('Changed since you last agreed') : t('As before')} · {words(r.characters)}
            </span>
            {open?.file === r.file && <pre className="code-output story-rule-text">{open.text}</pre>}
          </li>
        ))}
      </ul>
      <div className="code-pending-actions">
        <button className="tw-btn tw-btn-primary tw-btn-sm" onClick={() => void useCode.getState().agreeToRules()}>
          {t('Use these rules')}
        </button>
      </div>
    </section>
  )
}

/** Why a document isn't in front of the model, in a few words. */
function whyLeft(x: LeftOut): string {
  if (x.why === 'long') return t('too long to load (about {n} tokens)', { n: about(x.characters ?? 0) })
  if (x.why === 'cut') return t('too long: its last about {n} tokens are missing', { n: about(x.characters ?? 0) })
  if (x.why === 'missing') return t("isn't in the folder, or isn't a .md or .txt file")
  if (x.why === 'empty') return t('is empty')
  if (x.why === 'sealed') return t('is a secret note, so it only goes with the first message')
  return t('has no heading {names}', { names: list(x.sections!.map((h) => t('"{name}"', { name: h })), 'disjunction') })
}

const RECENT = [0, 500, 1000, 1500, 2500, 4000, 7000, 10_000]

/** What the model has in front of it from the start, what it costs to keep there, and what didn't make it. */
function Loaded({ story, sizable }: { story: Story; sizable: boolean }) {
  const total = story.loaded.reduce((n, d) => n + d.characters, 0)
  const left = [...story.left].sort((a, b) => Number(b.essential) - Number(a.essential))
  const recent = story.settings.recentWords
  const sumAt = story.settings.summarizeAt ?? 0
  return (
    <div className="story-start">
      {left.length > 0 && (
        <div className="story-left-out" role="status">
          <AlertIcon size={14} />
          <div>
            <b>{left.some((x) => x.essential) ? t('Something essential is missing from what it always has in view') : t("Some documents couldn't be loaded from the start")}</b>
            <ul>
              {left.map((x, i) => (
                <li key={i}>
                  {x.essential && <span className="tw-badge">{t('Essential')}</span>} {x.path === SECRET_NOTE ? t(SECRET_NOTE) : x.path} {whyLeft(x)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {story.loaded.length ? (
        <details className="story-loaded">
          <summary>
            {tn('{n} documents always in view, {total}. It looks the rest up as it needs them.', story.loaded.length, { one: '{n} document always in view, {total}. It looks the rest up as it needs them.', total: words(total) })}
          </summary>
          <ul>
            {story.loaded.map((d) => (
              <li key={d.path}>
                {nameOf(d.path)}
                {d.sections.length > 0 && <span className="field-note"> {t('· only {names}', { names: d.sections.join(', ') })}</span>}
                <span className="field-note"> · {words(d.characters)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="field-note">{t('No documents are loaded from the start. List the ones it should always have under an "Essential" heading in index.md; it looks the rest up as it needs them.')}</p>
      )}
      <label className="field-note story-recent" title={t('Sent when a conversation begins, after it was summarized, and when you change engine or account')}>
        {tx("A new conversation also gets the story's last {words} and your tracking notes.", {
          words: (
            <select className="code-model" aria-label={t("How many of the story's last words a new conversation gets")} value={recent} onChange={(e) => void useCode.getState().setStorySettings({ recentWords: Number(e.target.value) })}>
              {[...new Set([...RECENT, recent])].sort((a, b) => a - b).map((n) => (
                <option key={n} value={n}>
                  {tn('{n} words', n, { one: '{n} word' })}
                </option>
              ))}
            </select>
          )
        })}
      </label>
      {sizable ? (
        <label className="field-note story-recent" title={t("The engine then sums up what came before and goes on. Your files, the story's last words and the tracking notes are given to it again in full. It never starts Complete session.")}>
          {tx('A long conversation is summarized {when}', {
            when: (
              <select className="code-model" aria-label={t('When a long conversation is summarized')} value={sumAt} onChange={(e) => void useCode.getState().setStorySettings({ summarizeAt: Number(e.target.value) })}>
                {[...new Set([...SUMMARIZE_AT, sumAt])].sort((a, b) => a - b).map((n) => (
                  <option key={n} value={n}>
                    {n ? t('at {n} tokens', { n: tokens(n) }) : t('when the engine decides')}
                  </option>
                ))}
              </select>
            )
          })}
        </label>
      ) : (
        <p className="field-note">{t('OpenCode decides by itself when a long conversation is summarized here.')}</p>
      )}
      <label className="check field-note" title={t('Reading several files in one call goes over the conversation once rather than once a file, which costs less. Turned off, it reads them one at a time.')}>
        <input type="checkbox" checked={story.settings.readMany !== false} onChange={(e) => void useCode.getState().setStorySettings({ readMany: e.target.checked })} />
        {t('Let the writer read several files in one call')}
      </label>
      <label className="check field-note" title={t('Once a session is completed, the writer is told to save the next section to a new chapter, and the one before takes no more.')}>
        <input type="checkbox" checked={story.settings.chapterPerSession === true} onChange={(e) => void useCode.getState().setStorySettings({ chapterPerSession: e.target.checked })} />
        {t('Start a new chapter after each completed session')}
      </label>
    </div>
  )
}

/** The message that answered a reply's card: the next thing in the conversation, notes aside. */
const answerTo = (entries: CodeEntry[], i: number): string | null => {
  const next = entries.slice(i + 1).find((e) => e.kind !== 'note')
  return next?.kind === 'user' ? next.text : null
}

const WAYS = { plan: t('Claude plan'), api: t('API key'), opencode: 'OpenCode' } as const
type Way = keyof typeof WAYS

/** How much of a plan's limit is used, by the limit Claude Code names (claudeCode.ts). */
const limitUsed = (percent: number, window: string): string =>
  window === 'five-hour' ? t('{percent}% of your five-hour limit used', { percent })
  : window === 'weekly' ? t('{percent}% of your weekly limit used', { percent })
  : window === 'weekly Opus' ? t('{percent}% of your weekly Opus limit used', { percent })
  : window === 'weekly Sonnet' ? t('{percent}% of your weekly Sonnet limit used', { percent })
  : t('{percent}% of your plan limit used', { percent })

/** When an agent the writer proposed would run, and whether the writer sees what it keeps. */
const RUNS: Record<StoryAgent['when'], [alone: string, shared: string]> = {
  off: [t('Kept, not run.'), t('Kept, not run, and the writer sees its tracker.')],
  manual: [t('Runs when you choose Run now.'), t('Runs when you choose Run now, and the writer sees its tracker.')],
  needed: [t('The writer may ask it once a turn.'), t('The writer may ask it once a turn, and sees its tracker.')],
  every: [t('Updates after every reply.'), t('Updates after every reply, and the writer sees its tracker.')]
}

/** A choice that would empty the cache, waiting for you to say it's worth it. */
type Change = { label: string; patch: Parameters<ReturnType<typeof useCode.getState>['setStoryOptions']>[0]; why?: string }

/** Whether the panel beside the story is open, which stays as you left it. */
const PANEL = 'twilight.storyPanel'
const beside = (): boolean => {
  try {
    return localStorage.getItem(PANEL) === '1'
  } catch {
    return false
  }
}

export function StoryView() {
  const current = useCode((s) => s.current)
  const engine = useCode((s) => s.engine)
  const toggleSidebar = useStore((s) => s.toggleSidebar)
  useEffect(() => {
    void useCode.getState().init()
    // Asked again each time you come back, as a key may have been added in Settings; it costs nothing.
    void useCode.getState().checkEngine()
  }, [])
  if (current?.story) return <Session key={current.id} current={current} story={current.story} engine={engine} toggleSidebar={toggleSidebar} />
  return (
    <main className="chat code-view story-view">
      <header className="chat-head drag">
        <button className="tw-btn tw-btn-ghost tw-btn-icon no-drag" aria-label={t('Toggle sidebar (Ctrl+B)')} onClick={toggleSidebar}>
          <SidebarIcon />
        </button>
        <h1 className="chat-title">{t('Story mode')}</h1>
      </header>
      <div className="empty">
        <EmptySky watch />
        <div className="empty-copy">
          <h2 className="t-display empty-title">{t("Write in your story's folder")}</h2>
          <p className="empty-sub">{t('Choose the folder with your documents. Claude reads what it needs, writes each section here, and saves it to your chapters. Your documents stay as they are.')}</p>
          <button className="tw-btn tw-btn-primary" onClick={() => void useCode.getState().create()}>
            <FolderIcon />
            {t('Open a story folder')}
          </button>
          {engine?.problem && (
            <p className="field-note story-engine-note" role="status">
              {t('{problem} You can also use OpenCode, with any provider, once a folder is open.', { problem: engine.problem })}{' '}
              <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void useCode.getState().checkEngine(true)}>
                {t('Check again')}
              </button>
            </p>
          )}
        </div>
      </div>
    </main>
  )
}

function Session({ current, story, engine, toggleSidebar }: { current: CodeSessionView; story: Story; engine: StoryEngineStatus | null; toggleSidebar: () => void }) {
  const [, redraw] = useState(0)
  useEffect(() => onDrafts(() => redraw((n) => n + 1)), [])
  const [change, setChange] = useState<Change | null>(null)
  const [accounts, setAccounts] = useState(false)
  const [panel, setPanel] = useState(false)
  const [places, setPlaces] = useState(false)
  const [completing, setCompleting] = useState(false)
  /** The arc's document to show at once when its window opens, as something in it waits for you. */
  const [readArc, setReadArc] = useState<string>()
  const [sheet, setSheet] = useState<'compare' | 'agents' | 'cast' | 'arcs' | 'review' | 'prepare' | null>(null)
  // One of these windows at a time, as they share the room above the message box.
  const show = (which: 'places' | 'complete' | 'compare' | 'agents' | 'cast' | 'arcs' | 'review' | 'prepare' | null): void => {
    setReadArc(undefined)
    setPlaces(which === 'places')
    setCompleting(which === 'complete')
    setSheet(which === 'places' || which === 'complete' ? null : which)
  }
  const [docs, setDocs] = useState(beside)
  const showDocs = (on: boolean): void => {
    setDocs(on)
    try {
      localStorage.setItem(PANEL, on ? '1' : '')
    } catch {
      // It just isn't remembered.
    }
  }
  const page = useRef<HTMLElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    const el = page.current!
    const measure = (): void => setRoom(el.offsetWidth)
    measure()
    const seen = new ResizeObserver(measure)
    seen.observe(el, { box: 'border-box' })
    return () => seen.disconnect()
  }, [])
  const { width: docsWidth, setWidth: setDocsWidth } = usePanelWidth(room)
  const openCode = useOpenCode(true)
  // Each account has its own sign-in and its own models.
  useEffect(() => {
    if (useCode.getState().engine?.account !== story.account) void useCode.getState().checkEngine()
  }, [story.account])
  const id = current.id
  const [answeringArc, setAnsweringArc] = useState(false)
  const [arcProblem, setArcProblem] = useState('')
  // Back from another program, where the arc's document may have been written in.
  const arcOn = !!story.arc
  useEffect(() => {
    if (!arcOn) return
    const look = (): void =>
      void window.twilight.openCodeSession(id).then((now) => {
        const { current: here } = useCode.getState()
        if (here?.id === now.id && !here.running && !now.running && here.story?.arc && JSON.stringify(here.story.arc.waiting) !== JSON.stringify(now.story?.arc?.waiting)) useCode.setState({ current: now })
      }, () => undefined)
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [id, arcOn])
  const answerArc = async (key: string, end: boolean): Promise<void> => {
    if (answeringArc) return
    setAnsweringArc(true)
    setArcProblem('')
    try {
      const view = await window.twilight.answerArcEnd(id, key, end)
      if (useCode.getState().current?.id === id) useCode.setState({ current: view })
    } catch {
      setArcProblem(t('The decision could not be saved. Check the active arc before trying again.'))
    } finally {
      setAnsweringArc(false)
    }
  }
  // An agent the writer proposed: added as shown, opened in Custom agents to change first, or put away.
  const [answeringAgent, setAnsweringAgent] = useState(false)
  const [agentProblem, setAgentProblem] = useState('')
  const [agentStart, setAgentStart] = useState<StoryAgent | undefined>()
  // A click outside the open window above the message box closes it, as a menu does. Its own button, a
  // pop-up it opened (a dialog, a list) and the window itself don't count.
  const anyOpen = places || completing || !!sheet || panel || accounts
  useEffect(() => {
    if (!anyOpen) return
    const down = (e: PointerEvent): void => {
      const at = e.target instanceof Element ? e.target : null
      if (!at?.isConnected || at.closest('.story-accounts, [aria-expanded], [role=dialog], [role=alertdialog], [role=menu], [role=listbox]')) return
      setAgentStart(undefined)
      show(null)
      setPanel(false)
      setAccounts(false)
    }
    document.addEventListener('pointerdown', down, true)
    return () => document.removeEventListener('pointerdown', down, true)
  }, [anyOpen])
  const answerAgent = async (how: 'add' | 'edit' | 'no'): Promise<void> => {
    const proposed = story.proposedAgent
    if (answeringAgent || !proposed) return
    setAnsweringAgent(true)
    setAgentProblem('')
    try {
      const view = await window.twilight.answerProposedAgent(id, proposed.key, how === 'add')
      if (useCode.getState().current?.id === id) useCode.setState({ current: view })
      if (how === 'edit') {
        setAgentStart({ id: '', version: '', name: proposed.name, job: proposed.job, when: proposed.when, scope: '', seconds: 60, model: '', share: proposed.share, tracker: proposed.tracker })
        show('agents')
      }
    } catch (e) {
      // Main's messages are written for you: too many agents, a name in use, a card that changed.
      const why = e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : ''
      setAgentProblem(sentences(why || t('The agent could not be added.'), t('Use Edit first to change it.')))
    } finally {
      setAnsweringAgent(false)
    }
  }
  const text = draftOf(id)
  const setText = (words: string): void => setDraft(id, words)
  const attached = useAttached(id)
  const takeBack = (back: { text: string; files: CodeFile[] }): void => {
    // In front of what you've written since, which stays.
    setText(together(back.text, draftOf(id)))
    void attached.restore(back.files)
  }
  // A message stopped before it was sent comes back to the box, in front of what you've begun since.
  // On a page opened later, only to an empty one: it may be in there already.
  const unsent = current.running ? null : story.unsent
  const worked = useRef('')
  if (current.running) worked.current = id
  useEffect(() => {
    if (unsent !== null && ((worked.current === id && !draftOf(id).startsWith(unsent || '\n')) || (!draftOf(id) && !attached.files.length))) takeBack({ text: unsent, files: story.unsentFiles })
    if (unsent !== null) worked.current = ''
  }, [unsent])
  const last = current.entries.at(-1)
  const length = last?.kind === 'scene' || last?.kind === 'assistant' ? last.text.length : 0
  // A card of choices comes first: what is still to write waits below it until that is decided.
  const reply = current.entries.filter((e) => e.kind !== 'note').at(-1)
  const replied = !current.running && reply?.kind === 'assistant' ? reply.text : ''
  const deciding = useMemo(() => !!replied && !!extractChoices(replied, story.choices).choices, [replied, story.choices])
  const toWrite = current.running || deciding ? null : story.toWrite
  // Your own message brings the page back to its end, as do a question and a choice you pick.
  const asked = current.entries.filter((e) => e.kind === 'user' || e.kind === 'said').length + current.between.length

  const plans = usePlans()
  const begun = story.context > 0
  const problem = engineProblem(engine, story, openCode, plans)
  const models = useClaudeModels(engine)
  const byOpenCode = story.runner === 'opencode'
  const way: Way = byOpenCode ? 'opencode' : story.billing
  const openModel = openModelOf(story, useStore((s) => s.models), models, openCode)
  const model = claudeModelOf(models, story.model)
  const effortsOf = byOpenCode ? (openModel?.efforts ?? []) : (model?.efforts ?? [])
  const effort = byOpenCode ? (story.open?.effort ?? '') : story.effort
  const chooseWay = (to: Way): void => {
    setAccounts(false)
    if (to === way) return
    if (to === 'opencode' && !openCode?.installed) return setPanel(true)
    setPanel(false)
    // Each engine keeps its own copy of the conversation, unlike a change of payer.
    const other = byOpenCode !== (to === 'opencode')
    choose(WAYS[to], to === 'opencode' ? { runner: 'opencode' } : { runner: 'claude', billing: to }, other ? t('{engine} keeps its own copy of the conversation, so the story goes on there from the recent part, and your rules and documents are sent in full once.', { engine: to === 'opencode' ? 'OpenCode' : 'Claude Code' }) : undefined)
  }
  // Another model or payer starts with an empty cache, so a story under way asks first.
  const choose = (label: string, patch: Change['patch'], why?: string): void => {
    if (begun) setChange({ label, patch, why })
    else void useCode.getState().setStoryOptions(patch)
  }
  const ready = story.trusted || begun
  const canSend = ready && !problem && !current.running
  // While it works, your words wait for its next step. Completing the session has a card of its own, so that waits for the end.
  const canWrite = current.running ? !!(text.trim() || attached.files.length) && !isPrepare(text) && !isComplete(text) : isPrepare(text) || (!!(text.trim() || attached.files.length) && ready && !problem)
  // Sending again puts a message where another was, so its count alone wouldn't tell.
  const [sends, setSends] = useState(0)
  const toEnd = (): void => setSends((n) => n + 1)
  // Kept the same from one drawing to the next, so a card isn't drawn again with every word.
  const pick = useRef<(text: string) => Promise<boolean>>(async () => false)
  pick.current = async (words) => {
    if (!canSend) return false
    toEnd()
    return useCode.getState().send(words)
  }
  const onPick = useRef((words: string) => pick.current(words)).current
  // The message that is being tried with another model, while that is chosen.
  const [trying, setTrying] = useState<number | null>(null)
  const tryAt = (index: number): void => {
    show(null)
    setTrying(index)
  }
  const tried = trying !== null && !current.running ? current.entries[trying] : undefined
  /** An entry as the page shows it: this session's, or the story's own beside a test (`theirs`). */
  const drawn = (entries: CodeEntry[], i: number, theirs: boolean): ReactNode => {
    const e = entries[i]
    const session = theirs ? current.trial!.of : id
    const running = !theirs && current.running
    return e.kind === 'user' ? (
      <div key={i} className="code-user-row">
        <div className="code-user tw-msg-user">
          <SentFiles files={e.files} />
          {e.text}
        </div>
      </div>
    ) : e.kind === 'said' ? (
      <Said key={e.id} text={e.text} />
    ) : e.kind === 'assistant' ? (
      e.text && <Reply key={i} text={e.text} node={e.id ?? i} session={session} ends={endsTurn(entries, i, running)} used={usedAfter(entries, i)} plain={story.choices} last={!theirs && !running && entries.slice(i + 1).every((x) => x.kind === 'note')} writing={running && e === last} answer={answerTo(entries, i)} onSend={onPick} />
    ) : e.kind === 'scene' ? (
      <Fragment key={e.id}>
        <Scene e={e} session={session} running={running} />
        <UsedLine entries={entries} at={i} />
      </Fragment>
    ) : e.kind === 'tool' ? (
      <Fragment key={e.id}>
        <ToolEntry e={e} />
        <UsedLine entries={entries} at={i} />
      </Fragment>
    ) : e.kind === 'note' ? (
      <DecisionNote key={e.decline?.id ?? i} entry={e} />
    ) : null
  }
  // You went back and haven't written on: what followed can be had again.
  const left = story.versions.find((v) => v.at === current.entries.length && v.here === v.of)
  const bringBack = async (v: Version): Promise<void> => {
    await useCode.getState().showVersion(v.at, v.last)
    const back = useCode.getState().current?.entries[v.at]
    if (back?.kind !== 'user' || back.text.trim() !== draftOf(id).trim()) return
    setText('')
    attached.set([])
  }
  const send = (now = false): void => {
    if (!canWrite) return
    // Preparing is no message: nothing is sent for it.
    if (isPrepare(text)) {
      setText('')
      return show('prepare')
    }
    // Its workflow is read and agreed to first.
    if (isComplete(text)) return void window.twilight.storyMemory(id).then((m) => (m.workflow === 'same' ? sendNow() : show('complete')), () => show('complete'))
    sendNow(now)
  }
  const sendNow = (now = false): void => {
    const { files } = attached
    toEnd()
    setText('')
    attached.set([])
    void useCode.getState().send(text.trim(), files, now).then((sent) => {
      if (sent) return
      setText(together(text, draftOf(id)))
      attached.back(files)
    })
  }
  const plan = usesPlan(story)
  const signIn = signInOf(story, openCode)
  const paid = story.paidBy ?? (plan ? 'plan' : 'api')
  const local = byOpenCode && !!openModel?.local
  // Where OpenCode reaches the model by itself, Tasogare has no say in when it sums up.
  const sizable = !byOpenCode || (!signIn && !plan)
  const mode = castOf(story.settings).mode
  const review = reviewOf(story.settings)
  const writtenWith = [
    byOpenCode ? `OpenCode, ${openModel?.name ?? (story.open?.model || t('no model chosen yet'))}` : `Claude Code, ${model?.name ?? story.model}`,
    mode === 'standard' ? t('one writer') : t('characters: {mode}', { mode: modeName(mode) }),
    review.when === 'off' ? t('no reviewer') : review.when === 'every' ? t('reviewer: every section') : t('reviewer: when needed')
  ].join(' · ')
  const paidBy = story.paidBy ? t('What Claude Code says it used for the last reply') : t('Checked with Claude Code before anything is sent')
  const paidNote = !plan ? paidBy
    : engine?.account === story.account && engine.email ? t('{what}. Signed in as {email}. Click to choose another Claude account.', { what: paidBy, email: engine.email })
    : t('{what}. Click to choose another Claude account.', { what: paidBy })
  // With one account there is nothing to tell apart.
  const known = useCode((s) => s.accounts)
  useEffect(() => void useCode.getState().loadAccounts(), [])
  const accountName = known.length > 1 ? (known.find((a) => a.id === story.account)?.name ?? '') : ''
  return (
    <main ref={page} className={`chat code-view story-view${docs && docsWidth !== null ? ' story-beside' : ''}`} style={docs && docsWidth !== null ? { paddingRight: docsWidth } : undefined}>
      <header className="chat-head drag">
        <button className="tw-btn tw-btn-ghost tw-btn-icon no-drag" aria-label={t('Toggle sidebar (Ctrl+B)')} onClick={toggleSidebar}>
          <SidebarIcon />
        </button>
        <h1 className="chat-title">{current.title}</h1>
        <span className="code-folder no-drag" title={current.folder}>
          <FolderIcon size={14} />
          {current.folder.split(/[\\/]/).pop()}
        </span>
        <span className="tw-spacer" />
        <div className="tw-seg no-drag story-pay" role="radiogroup" aria-label={t('How this session reaches the model')}>
          {(['plan', 'api', 'opencode'] as const).filter((b) => plans || b !== 'plan').map((b) => (
            <button
              key={b}
              role="radio"
              aria-checked={way === b}
              aria-pressed={way === b}
              disabled={current.running || (b === 'api' && engine?.apiKey === false)}
              title={b === 'opencode' ? t('Runs on OpenCode instead of Claude Code, with any provider or a model on this PC') : b === 'plan' ? t("Uses your Claude plan's limits, through Claude Code's own sign-in") : engine?.apiKey === false ? t('Add an Anthropic key in Settings → Model providers first') : t('Billed to your Anthropic API key')}
              onClick={() => chooseWay(b)}
            >
              {WAYS[b]}
            </button>
          ))}
        </div>
        {byOpenCode ? (
          <OpenModelSelect engine={story} models={models} disabled={current.running} onChoose={(name, open) => choose(name, { open })} />
        ) : (
          <select className="code-model no-drag" aria-label={t('Model')} disabled={current.running} value={model?.value ?? story.model} onChange={(e) => choose(models.find((m) => m.value === e.target.value)?.name ?? e.target.value, { model: e.target.value })}>
            {!model && <option value={story.model}>{story.model}</option>}
            {models.map((m) => (
              <option key={m.value} value={m.value} title={m.note}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <button className="tw-btn tw-btn-ghost tw-btn-icon no-drag" aria-label={t('What it may change')} aria-expanded={places} title={t('What it may change in this folder')} onClick={() => show(places ? null : 'places')}>
          <LockIcon />
        </button>
        <button className="tw-btn tw-btn-ghost tw-btn-icon no-drag story-panel-open" aria-label={t('Story panel')} aria-pressed={docs} title={t('Status, roster and other documents beside the story')} onClick={() => showDocs(!docs)}>
          <PanelIcon />
        </button>
        <SessionBookmarks session={id} ids={current.entries.map((e) => ('id' in e ? e.id : undefined))} />
        <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag" disabled={current.running || current.undoable.length === 0} title={current.undoable.length ? t('Undo: {label}', { label: current.undoable.at(-1)!.label }) : t('Nothing to undo')} onClick={() => void useCode.getState().undo(false)}>
          <UndoIcon size={14} />
          {t('Undo')}
        </button>
      </header>
      <SessionThread
        id={id}
        grows={`${current.entries.length}:${length}:${current.pending?.id ?? ''}:${toWrite?.length ?? 0}`}
        jump={`${current.pending?.id ?? ''}:${asked}:${sends}:${(story.arcUnsent && story.arc?.started) ?? ''}`}
        running={current.running}
        top={
          current.entries.length > 0 && (
            <div className="chat-prompt story-top">
              <Loaded story={story} sizable={sizable} />
            </div>
          )
        }
      >
        {current.entries.length === 0 && (
          <div className="code-intro story-intro">
            <p>
              {tx('Say what happens next in <b>{folder}</b>, and where to stop.', { b: (s) => <b>{s}</b>, folder: current.folder.split(/[\\/]/).pop() })}
            </p>
            <Loaded story={story} sizable={sizable} />
            <p className="field-note">
              <LockIcon size={13} /> {Object.values(story.settings.permissions).some((l) => l !== 'locked') ? t('It can change what you opened for it, and write the draft, its notes and your chapters. Every change can be undone.') : t('Your documents are locked. It can write the draft, its notes and your chapters. Every change can be undone.')}
              <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => show('places')}>
                {t('Choose what it may change')}
              </button>
            </p>
            <p className="field-note">
              {tx('{button} shows where the story stands and whether everything is loaded. Or just write.', {
                button: (
                  <button className="tw-btn tw-btn-sm" onClick={() => show('prepare')}>
                    {t('Prepare writing session')}
                  </button>
                )
              })}
            </p>
          </div>
        )}
        {!ready && <Rules story={story} />}
        {current.trial && <TrialPage current={current} trial={current.trial} modelName={(m) => claudeModelOf(models, m)?.name ?? m} drawn={drawn} />}
        {!current.trial && current.entries.map((e, i) =>
          e.kind === 'user' ? (
            <Message key={`${id}:${i}:${e.at ?? ''}`} e={e} index={i} version={story.versions.find((v) => v.at === i)} busy={current.running} canSend={canSend} onTry={tryAt} onRewound={takeBack} onSend={toEnd} />
          ) : e.kind === 'said' ? (
            <Said key={e.id} text={e.text} />
          ) : e.kind === 'assistant' ? (
            e.text && <Reply key={i} text={e.text} node={e.id ?? i} session={id} ends={endsTurn(current.entries, i, current.running)} used={usedAfter(current.entries, i)} plain={story.choices} last={!current.running && current.entries.slice(i + 1).every((x) => x.kind === 'note')} writing={e === last && current.running} answer={answerTo(current.entries, i)} onSend={onPick} />
          ) : e.kind === 'scene' ? (
            <Fragment key={e.id}>
              <Scene e={e} session={id} running={current.running} />
              <UsedLine entries={current.entries} at={i} />
            </Fragment>
          ) : e.kind === 'tool' ? (
            <Fragment key={e.id}>
              <ToolEntry key={`${id}:${e.id}`} e={e} />
              <UsedLine entries={current.entries} at={i} />
            </Fragment>
          ) : e.kind === 'note' ? (
            <DecisionNote key={e.decline?.id ?? i} entry={e} />
          ) : null
        )}
        {story.arcUnsent && !current.running && (
          <div className="code-note story-left story-arc-cancel" role="group" aria-label={t('Nothing was sent in this arc yet')}>
            <CancelArc key={story.arc?.started} how={story.arcUnsent} busy={false} />
          </div>
        )}
        {left && !current.running && (
          <div className="code-note story-left" role="group" aria-label={t('What followed is kept')}>
            {left.of > 1 ? tn('You went back to here. What followed is kept, {n} versions of it.', left.of, { one: 'You went back to here. What followed is kept, {n} version of it.' }) : t('You went back to here. What followed is kept.')}
            <button className="tw-btn tw-btn-sm" onClick={() => void bringBack(left)}>
              {t('Show it again')}
            </button>
          </div>
        )}
        {toWrite && <StoryContinue open={toWrite} ready={canSend} onSend={onPick} />}
        {current.pending && <PendingCard key={current.pending.id} p={current.pending} />}
        {current.running && !current.pending && !(last?.kind === 'scene' && last.status === 'writing') && (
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
        <Between current={current} canSend={canSend} onBack={takeBack} />
      </SessionThread>
      {change && (
        <div className="code-plan-bar story-change" role="group" aria-label={t('Change to {label}', { label: change.label })} {...asks}>
          <span>
            {t('Change to {label}?', { label: change.label })} {change.why ?? t('The next reply sends the whole session again ({context} tokens) instead of reading it from the cache.', { context: tokens(story.context) })}
          </span>
          <button
            className="tw-btn tw-btn-primary tw-btn-sm"
            onClick={() => {
              setChange(null)
              void useCode.getState().setStoryOptions(change.patch)
            }}
          >
            {t('Change')}
          </button>
          <button className="tw-btn tw-btn-sm" onClick={() => setChange(null)}>
            {t('Keep it as it is')}
          </button>
        </div>
      )}
      {story.completing && !current.running && (
        <div className="code-plan-bar story-completing" role="group" aria-label={t('Completing the session')}>
          <span>{t('Completing the session. What is kept for that can be changed until it is done, each time with your yes.')}</span>
          <button className="tw-btn tw-btn-sm" onClick={() => void useCode.getState().endCompleting()}>
            {t('End it here')}
          </button>
        </div>
      )}
      {begun && story.changed.length > 0 && !current.running && (
        <div className="code-plan-bar story-changed" role="group" aria-label={t('The rules changed')}>
          <span>
            {t('{files} changed. This session keeps the version it began with, so the cache holds; a new session uses the new one.', { files: list(story.changed) })}
          </span>
          <button className="tw-btn tw-btn-sm" onClick={() => void useCode.getState().agreeToRules(true)}>
            {t('Use the changes now')}
          </button>
        </div>
      )}
      {current.trial && <TrialBar key={id} current={current} trial={current.trial} canSend={canSend} />}
      <div className="composer-wrap">
        {tried?.kind === 'user' && <TryModel key={trying} entry={tried} index={trying!} story={story} engine={engine} onClose={() => setTrying(null)} />}
        {problem && (
          <p className="field-note story-engine-note" role="status">
            {problem}{' '}
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void useCode.getState().checkEngine(true)}>
              {t('Check again')}
            </button>
          </p>
        )}
        {completing && (
          <StoryComplete
            id={id}
            story={story}
            busy={!canSend}
            onClose={() => setCompleting(false)}
            onStart={() => {
              setCompleting(false)
              toEnd()
              // What you wrote after the command goes as any message does, and comes back if it's refused.
              if (isComplete(text)) sendNow()
              else void useCode.getState().send(COMPLETE_COMMAND, [])
            }}
            onAsk={(words) => {
              setCompleting(false)
              setText(text.trim() && !isComplete(text) ? `${text.trim()}\n\n${words}` : words)
            }}
          />
        )}
        {places && <StoryPlaces id={id} story={story} onClose={() => setPlaces(false)} />}
        {sheet === 'cast' && <StoryCast id={id} story={story} models={models} onArcs={() => show('arcs')} onClose={() => show(null)} />}
        {sheet === 'compare' && current.restoreReview && (
          <section className="story-accounts story-cast restore-compare" {...intoPanel} aria-label={t('Compare after restore')} onKeyDown={e => {
            if (e.key === 'Escape') { e.stopPropagation(); show(null) }
          }}>
            <div className="story-accounts-head">
              <b>{t('Partial restore · read only')}</b>
              <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => show(null)}>{t('Done')}</button>
            </div>
            <p className="field-note">{t('Captured at {when}. Minus shows the recovery copy. Plus shows what remained after the failure. Later edits are not shown.', { when: date(current.restoreReview.at, { dateStyle: 'medium', timeStyle: 'short' }) })}</p>
            {current.restoreReview.files.map((f, n) => (
              <details key={n} open={n === 0}>
                <summary>{f.name}</summary>
                {f.note && <p>{f.note}</p>}
                {f.lines && <Diff lines={f.lines}/>}
              </details>
            ))}
          </section>
        )}
        {sheet === 'agents' && <StoryAgents key={id + story.agentBook?.storyKey + (agentStart ? '+' : '')} id={id} story={story} models={models} busy={current.running} canWrite={ready && !problem} start={agentStart} onClose={() => { setAgentStart(undefined); show(null) }} />}
        {sheet === 'review' && <StoryReview story={story} models={models} onClose={() => show(null)} />}
        {sheet === 'prepare' && <StoryPrepare id={id} busy={current.running} engine={writtenWith} problem={problem} onClose={() => show(null)} />}
        {sheet === 'arcs' && (
          <StoryArcs
            key={id}
            id={id}
            story={story}
            busy={current.running}
            canWrite={ready && !problem}
            open={readArc}
            onClose={() => show(null)}
          />
        )}
        {panel && !current.running && (
          <OpenCodePanel
            about={plans ? t('A second way to run Story mode, with any provider in Settings, the models on this PC, a Claude plan, or a sign-in below. It gets the same story tools and nothing else.') : t('A second way to run Story mode, with any provider in Settings or the models on this PC. It gets the same story tools and nothing else.')}
            state={openCode}
            inUse={byOpenCode}
            onClose={() => setPanel(false)}
            onUse={() => chooseWay('opencode')}
          />
        )}
        {accounts && plan && plans && !current.running && (
          <Accounts
            inUse={story.account}
            onClose={() => setAccounts(false)}
            onChoose={(account, name) => {
              setAccounts(false)
              choose(name, { account }, t('Each account keeps its own conversations, so the story goes on there from the recent part, and your rules and documents are sent in full once.'))
            }}
          />
        )}
        {story.proposedAgent && !current.running && !sheet && !panel && !accounts && !places && (
          <section className="story-arc-question story-agent-question" role="group" aria-label={t('Add this agent?')} {...asks}>
            <div aria-live="polite">
              <b>{t('Add the agent {name}?', { name: story.proposedAgent.name })}</b>
              <span> {sentences(RUNS[story.proposedAgent.when][story.proposedAgent.share ? 1 : 0], t('Each run is a request that can cost money.'))}</span>
              <details>
                <summary>{t('Its instructions')}</summary>
                <p>{story.proposedAgent.job}</p>
                {story.proposedAgent.tracker && <p className="field-note">{t('Starts with: {tracker}', { tracker: story.proposedAgent.tracker })}</p>}
              </details>
              {agentProblem && <div role="alert">{agentProblem}</div>}
            </div>
            <div className="story-account-row">
              <button className="tw-btn tw-btn-sm" disabled={answeringAgent} onClick={() => void answerAgent('no')}>{t('Not now')}</button>
              <button className="tw-btn tw-btn-sm" disabled={answeringAgent} onClick={() => void answerAgent('edit')}>{t('Edit first')}</button>
              <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={answeringAgent} onClick={() => void answerAgent('add')}>{t('Add agent')}</button>
            </div>
          </section>
        )}
        {story.arc?.changed && !current.running && !sheet && !panel && !accounts && !places && (
          <section className="story-arc-question story-arc-changed" role="group" aria-label={t('The arc waits for you')}>
            <div aria-live="polite">
              <b>{t('The arc waits for you')}</b>
              <span> {t("Files of “{name}” changed. They count once you agree to them; until then the model goes by what you agreed to before.", { name: story.arc.name })}</span>
              <ul className="story-arc-files">
                {story.arc.waiting.slice(0, 8).map((w) => (
                  <li key={w.path}>{t('{file}: {how}', { file: w.path, how: HOW[w.how] })}</li>
                ))}
                {story.arc.waiting.length > 8 && <li>{t('{n} more', { n: story.arc.waiting.length - 8 })}</li>}
              </ul>
            </div>
            <div className="story-account-row">
              <button className="tw-btn tw-btn-sm" onClick={() => (show('arcs'), setReadArc(story.arc!.path))}>{t('Read the changes')}</button>
            </div>
          </section>
        )}
        {story.arc && story.suggestedEnd && !current.running && !sheet && !panel && !accounts && !places && (
          <section className="story-arc-question" role="group" aria-label={t('End this arc?')} {...asks}>
            <div aria-live="polite">
              <b>{t('Should I end this arc?')}</b>
              <span> {t('The model thinks “{name}” is complete. Ending it keeps the story and saves its progress.', { name: story.arc.name })}</span>
              {arcProblem && <div role="alert">{arcProblem}</div>}
            </div>
            <div className="story-account-row">
              <button className="tw-btn tw-btn-sm" disabled={answeringArc} onClick={() => void answerArc(story.suggestedEnd!, false)}>{t('Keep going')}</button>
              <button className="tw-btn tw-btn-sm" disabled={answeringArc} onClick={() => void answerArc(story.suggestedEnd!, true)}>{t('End arc')}</button>
            </div>
          </section>
        )}
        <CodeBox attached={attached} busy={current.running}>
          <textarea
            rows={3}
            value={text}
            placeholder={current.running ? t('Write to it while it works…') : t('What happens next?')}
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
              <button
                className={`code-chip story-paid story-paid-${signIn ? 'plan' : paid}`}
                disabled={current.running || !plan || !plans}
                aria-expanded={accounts}
                title={signIn ? t("Uses your {name} plan, through OpenCode's own sign-in", { name: signIn.name }) : byOpenCode && !plan ? (local ? t('It runs on this PC, so it costs nothing') : t('Billed to your key for this provider')) : `${paid === 'plan' && accountName ? `${accountName}. ` : ''}${paidNote}`}
                onClick={() => setAccounts(!accounts)}
              >
                <BookIcon size={13} />
                <span className="chip-text">
                  {!signIn && paid === 'plan' && known.length > 1 && (accountName ? <span className="chip-who">{accountName} · </span> : `${t('Choose an account')} · `)}
                  {signIn ? t('{name} plan', { name: signIn.name }) : paid === 'plan' ? ((engine?.account === story.account ? engine.plan : null) ?? story.plan ?? t('Claude plan')) : local ? t('This PC') : `${t('API key')}${story.cost ? ` · $${number(story.cost, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false })}` : ''}`}
                </span>
              </button>
              {byOpenCode && (
                <button className="code-chip" disabled={current.running} aria-expanded={panel} title={t('The copy of OpenCode Tasogare runs this session on')} onClick={() => setPanel(!panel)}>
                  {openCode?.installed ? `OpenCode ${openCode.installed}${openCode.latest ? ` · ${t('update||there is a newer one')}` : ''}` : t('Get OpenCode')}
                </button>
              )}
            </span>
            {/* Beside the rest while there's room; otherwise a second row that starts at the left as well. */}
            <span className="composer-end">
              {effortsOf.length > 0 && (
                <select className="code-model story-effort" aria-label={t('Effort')} title={t('How much the model thinks before it writes')} disabled={current.running} value={effort} onChange={(e) => choose(e.target.value ? t('{level} effort', { level: EFFORTS[e.target.value] ?? e.target.value }) : t('Default effort'), byOpenCode ? { open: { effort: e.target.value } } : { effort: e.target.value })}>
                  <option value="">{t('Default effort')}</option>
                  {effortsOf.map((x) => (
                    <option key={x} value={x}>
                      {EFFORTS[x] ?? x}
                    </option>
                  ))}
                </select>
              )}
              <button
                className="code-chip story-ask"
                aria-pressed={story.askSaves}
                title={story.askSaves ? t('Every save waits for you') : t('Drafts, chapters and notes are saved without asking. Each can be undone, and changing a finished chapter always asks.')}
                onClick={() => void useCode.getState().setStoryOptions({ askSaves: !story.askSaves })}
              >
                {t('Ask before saving')}
              </button>
              <button
                className="code-chip story-choices"
                aria-pressed={story.choices}
                title={story.choices ? t('Replies end in a card of choices when what happens next is yours to decide') : t('Off: replies end without choices. Turn it on to be offered a few ways the story could go.')}
                onClick={() => void useCode.getState().setStoryOptions({ choices: !story.choices })}
              >
                {t('Choices')}
              </button>
              <SendOrStop running={current.running} can={canWrite} onSend={() => send()} />
            </span>
          </div>
        </CodeBox>
        <div className="story-under">
          {current.restoreReview && <button className="story-finish story-compare-button" aria-expanded={sheet === 'compare'} onClick={() => show(sheet === 'compare' ? null : 'compare')}>{t('Compare partial restore')}</button>}
          <button className="story-finish" aria-expanded={sheet === 'prepare'} title={t('See where the story stands and whether everything is loaded, before you write ({command})', { command: PREPARE_COMMAND })} onClick={() => show(sheet === 'prepare' ? null : 'prepare')}>
            {t('Prepare')}
          </button>
          <button
            className="story-finish"
            aria-expanded={completing}
            title={t("Go over what was written since the last time and bring the story's memory up to date ({command})", { command: COMPLETE_COMMAND })}
            onClick={() => show(completing ? null : 'complete')}
          >
            {t('Complete session')}
          </button>
          <button className="story-finish" aria-expanded={sheet === 'cast'} title={t('Let characters decide for themselves what they do and say')} onClick={() => show(sheet === 'cast' ? null : 'cast')}>
            {mode === 'standard' ? t('Characters') : t('Characters: {mode}', { mode: modeName(mode) })}
          </button>
          <button className="story-finish story-arc-button" aria-expanded={sheet === 'arcs'} title={story.arc ? t('{name} is on', { name: story.arc.name }) : t('Adventures and other arcs with rules of their own')} onClick={() => show(sheet === 'arcs' ? null : 'arcs')}>
            {story.arc ? t('Arc: {name}', { name: story.arc.name }) : t('Arcs')}
          </button>
          <button className="story-finish" aria-expanded={sheet === 'review'} title={t('Have sections read over with fresh eyes before they are saved')} onClick={() => show(sheet === 'review' ? null : 'review')}>
            {review.when === 'off' ? t('Review||have sections reviewed') : review.when === 'every' ? t('Review: every section') : t('Review: when needed')}
          </button>
          <button className="story-finish story-agents-button" aria-expanded={sheet === 'agents'} onClick={() => show(sheet === 'agents' ? null : 'agents')}>
            {t('Custom agents')}
          </button>
          <div className="field-note code-usage">
            <ContextMenu key={id} engine={story} busy={current.running} onSave={(n) => void useCode.getState().setStorySettings({ summarizeAt: n })} />
            {[
              story.limit && plan && paid === 'plan' && story.limit.percent >= 75 && limitUsed(story.limit.percent, story.limit.window),
              begun && t('{context} tokens in view', { context: tokens(story.context) }),
              story.cached !== null && t('{percent}% cached', { percent: Math.round(story.cached * 100) })
            ]
              .filter(Boolean)
              .join(' · ')}
          </div>
        </div>
      </div>
      {docs && room > 0 && <StoryPanel id={id} story={story} running={current.running} width={docsWidth} setWidth={setDocsWidth} onClose={() => showDocs(false)} />}
    </main>
  )
}
