import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { extractChoices } from '@shared/choices'
import type { CodeEntry, CodeFile, CodeSessionView } from '@shared/code'
import { usesPlan, type StoryEngineStatus, type StoryView as Story } from '@shared/story'
import { useCode } from '../codeStore'
import { focusUnlessTyping } from '../focus'
import { renderMarkdownLive } from '../markdown'
import { useStore } from '../store'
import { ChoiceCard } from './ChoiceCard'
import { AttachButton, CodeBox, SentFiles, useAttached } from './CodeFiles'
import { PendingCard, ToolEntry } from './CodeView'
import { Accounts, EFFORTS, engineProblem, OpenCodePanel, openModelOf, OpenModelSelect, signInOf, tokens, useOpenCode, usePlans } from './EngineControls'
import { AlertIcon, BookIcon, ChevronLeft, ChevronRight, FolderIcon, LockIcon, PenIcon, RefreshIcon, SendIcon, SidebarIcon, StopIcon, UndoIcon } from './Icons'

// Story mode, in the Code tab: you and a model writing in a folder that holds your story. Its
// sections appear here as they are written, in the manuscript's own type; the files are kept by
// the tools. Claude Code on this PC does the writing, on your plan or with your API key, or
// OpenCode does, with any provider you've set up.

const words = (characters: number): string => `about ${tokens(Math.round(characters / 4))} tokens`
const nameOf = (path: string): string => path.split('/').pop()!.replace(/\.(md|txt)$/i, '')

const SCENE_STATE: Record<Extract<CodeEntry, { kind: 'scene' }>['status'], string> = {
  writing: 'Writing',
  draft: 'Draft',
  saved: 'Saved',
  declined: 'Not kept',
  stopped: 'Stopped before the end, not saved',
  undone: 'Undone'
}

const Scene = memo(function Scene({ e }: { e: Extract<CodeEntry, { kind: 'scene' }> }) {
  return (
    <article className={`story-scene story-scene-${e.status}`} aria-label="A section of the story" aria-busy={e.status === 'writing'}>
      <div className="story-scene-body md" dangerouslySetInnerHTML={{ __html: renderMarkdownLive(e.text) }} />
      <footer className="story-scene-foot">
        {e.status === 'writing' && <span className="tw-spin" />}
        {e.status === 'saved' && e.chapter ? `Saved to ${e.chapter}` : SCENE_STATE[e.status]}
      </footer>
    </article>
  )
})

type Version = Story['versions'][number]
const edits = new Map<string, string>()

/** Your message, with its versions: changing it or asking again keeps what followed, and ‹ › goes between them. */
function Message({ e, index, version, busy, canSend, onRewound, onSend }: { e: Extract<CodeEntry, { kind: 'user' }>; index: number; version?: Version; busy: boolean; canSend: boolean; onRewound: (back: { text: string; files: CodeFile[] }) => void; onSend: () => void }) {
  const key = `${useCode((s) => s.current?.id)}:${index}`
  const [draft, setDraft] = useState<string | null>(() => edits.get(key) ?? null)
  const change = (text: string | null): void => {
    if (text === null) edits.delete(key)
    else edits.set(key, text)
    setDraft(text)
  }
  const { sendAgain, showVersion, rewind } = useCode.getState()
  const again = (text?: string): void => {
    onSend()
    change(null)
    // Refused before anything was set aside: the edit stays open, with your words.
    void sendAgain(index, text).then((sent) => !sent && text !== undefined && useCode.getState().current?.entries[index] && change(text))
  }
  if (draft !== null && !busy)
    return (
      <div className="code-user-row">
        <div className="edit-box">
          <textarea
            autoFocus
            aria-label="Change your message"
            value={draft}
            rows={Math.min(16, Math.max(3, draft.split('\n').length + 1))}
            onChange={(x) => change(x.target.value)}
            onKeyDown={(x) => {
              if (x.key === 'Escape') (x.preventDefault(), change(null))
              if (x.key === 'Enter' && (x.ctrlKey || x.metaKey) && canSend && draft.trim()) again(draft)
            }}
          />
          <div className="edit-box-actions">
            <span className="field-note">Sent as a new version. This one stays in ‹ › with its files.</span>
            <button className="tw-btn tw-btn-sm tw-btn-ghost" onClick={() => change(null)}>
              Cancel
            </button>
            <button className="tw-btn tw-btn-sm tw-btn-primary" disabled={!canSend || !draft.trim()} onClick={() => again(draft)}>
              Send (Ctrl+Enter)
            </button>
          </div>
        </div>
      </div>
    )
  return (
    <div className="code-user-row story-user-row">
      <div className="code-user">
        <SentFiles files={e.files} />
        {e.text}
      </div>
      {e.checkpoint && (
        <div className="story-user-actions">
          {!busy && (
            <span className="story-user-tools">
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label="Edit" title="Change this message and send it as a new version" onClick={() => change(e.text)}>
                <PenIcon size={14} />
              </button>
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label="Another version" title="Send it again for another version of what followed. This one is kept." disabled={!canSend} onClick={() => again()}>
                <RefreshIcon size={14} />
              </button>
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label="Go back to here" title="Go back to just before this message, files too. What followed is kept." onClick={() => void rewind(index).then((back) => back && onRewound(back))}>
                <UndoIcon size={14} />
              </button>
            </span>
          )}
          {version && version.of > 1 && (
            <span className="tw-branch" role="group" aria-label={`Version ${version.here + 1} of ${version.of}`} title="Each version has its own draft, notes and chapters. Going to another puts its files in your folder.">
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label="Previous version" disabled={busy || version.here === 0} onClick={() => void showVersion(index, version.here - 1)}>
                <ChevronLeft size={14} />
              </button>
              {version.here + 1} / {version.of}
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label="Next version" disabled={busy || version.here === version.of - 1} onClick={() => void showVersion(index, version.here + 1)}>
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
const Reply = memo(function Reply({ text, plain, last, writing, answer, onSend }: { text: string; plain: boolean; last: boolean; writing: boolean; answer: string | null; onSend: (text: string) => void }) {
  const { body, choices } = useMemo(() => extractChoices(text, plain && !writing), [text, plain, writing])
  return (
    <>
      {body && <div className="code-assistant md" dangerouslySetInnerHTML={{ __html: renderMarkdownLive(body) }} />}
      {choices && !writing && <ChoiceCard choices={choices} active={last} answer={answer} onSend={onSend} />}
    </>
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
    setOpen({ file, text: text ?? 'This file can no longer be read.' })
  }
  return (
    <section className="code-pending story-rules" aria-label="The folder's rules">
      <div className="code-pending-head">{fresh.some((r) => r.state === 'changed') ? "The folder's rules have changed" : 'Use the rules in this folder?'}</div>
      <p className="field-note">The model will follow these files as if you had said them yourself. Read them first if the folder came from someone else.</p>
      <ul className="story-rule-list">
        {story.rules.map((r) => (
          <li key={r.file}>
            <button className="tw-btn tw-btn-ghost tw-btn-sm" aria-expanded={open?.file === r.file} onClick={() => void read(r.file)}>
              {r.file}
            </button>
            <span className="field-note">
              {r.state === 'new' ? 'New' : r.state === 'changed' ? 'Changed since you last agreed' : 'As before'} · {words(r.characters)}
            </span>
            {open?.file === r.file && <pre className="code-output story-rule-text">{open.text}</pre>}
          </li>
        ))}
      </ul>
      <div className="code-pending-actions">
        <button className="tw-btn tw-btn-primary tw-btn-sm" ref={focusUnlessTyping} onClick={() => void useCode.getState().agreeToRules()}>
          Use these rules
        </button>
      </div>
    </section>
  )
}

/** What the model has in front of it from the start, and what it costs to keep there. */
function Loaded({ story }: { story: Story }) {
  if (!story.loaded.length) return <p className="field-note">No documents are loaded from the start. List the ones it should always have under an "Essential" heading in index.md; it looks the rest up as it needs them.</p>
  const total = story.loaded.reduce((n, d) => n + d.characters, 0)
  return (
    <details className="story-loaded">
      <summary>
        {story.loaded.length} {story.loaded.length === 1 ? 'document' : 'documents'} always in view, {words(total)}. It looks the rest up as it needs them.
      </summary>
      <ul>
        {story.loaded.map((d) => (
          <li key={d.path}>
            {nameOf(d.path)}
            {d.sections.length > 0 && <span className="field-note"> · only {d.sections.join(', ')}</span>}
          </li>
        ))}
      </ul>
    </details>
  )
}

/** The message that answered a reply's card: the next thing in the conversation, notes aside. */
const answerTo = (entries: CodeEntry[], i: number): string | null => {
  const next = entries.slice(i + 1).find((e) => e.kind !== 'note')
  return next?.kind === 'user' ? next.text : null
}

const WAYS = { plan: 'Claude plan', api: 'API key', opencode: 'OpenCode' } as const
type Way = keyof typeof WAYS

/** A choice that would empty the cache, waiting for you to say it's worth it. */
type Change = { label: string; patch: Parameters<ReturnType<typeof useCode.getState>['setStoryOptions']>[0]; why?: string }

const drafts = new Map<string, string>()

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
        <button className="tw-btn tw-btn-ghost tw-btn-icon no-drag" aria-label="Toggle sidebar (Ctrl+B)" onClick={toggleSidebar}>
          <SidebarIcon />
        </button>
        <h1 className="chat-title">Story mode</h1>
      </header>
      <div className="empty">
        <h2 className="t-display">Write in your story's folder</h2>
        <p className="empty-sub">Choose the folder with your documents. Claude reads what it needs, writes each section here, and saves it to your chapters. Your documents stay as they are.</p>
        <button className="tw-btn tw-btn-primary" onClick={() => void useCode.getState().create()}>
          <FolderIcon />
          Open a story folder
        </button>
        {engine?.problem && (
          <p className="field-note story-engine-note" role="status">
            {engine.problem} You can also use OpenCode, with any provider, once a folder is open.{' '}
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void useCode.getState().checkEngine(true)}>
              Check again
            </button>
          </p>
        )}
      </div>
    </main>
  )
}

function Session({ current, story, engine, toggleSidebar }: { current: CodeSessionView; story: Story; engine: StoryEngineStatus | null; toggleSidebar: () => void }) {
  const [, redraw] = useState(0)
  const [change, setChange] = useState<Change | null>(null)
  const [accounts, setAccounts] = useState(false)
  const [panel, setPanel] = useState(false)
  const openCode = useOpenCode(true)
  // Each account has its own sign-in and its own models.
  useEffect(() => {
    if (useCode.getState().engine?.account !== story.account) void useCode.getState().checkEngine()
  }, [story.account])
  const id = current.id
  const text = drafts.get(id) ?? ''
  const setText = (t: string): void => {
    drafts.set(id, t)
    redraw((n) => n + 1)
  }
  const attached = useAttached(id)
  const takeBack = (back: { text: string; files: CodeFile[] }): void => {
    setText(back.text)
    void attached.restore(back.files)
  }
  // A message stopped before it was sent comes back to the box, unless you've begun another.
  const unsent = current.running ? null : story.unsent
  useEffect(() => {
    if (unsent !== null && !drafts.get(id) && !attached.files.length) takeBack({ text: unsent, files: story.unsentFiles })
  }, [unsent])
  // Follows the writing only while you are at the end of it, so you can read back meanwhile.
  const scroller = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const last = current.entries.at(-1)
  const length = last?.kind === 'scene' || last?.kind === 'assistant' ? last.text.length : 0
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && (atEnd.current || current.pending)) el.scrollTop = el.scrollHeight
    // A card of choices comes once the reply is done.
  }, [current.entries.length, length, current.pending?.id, current.running])

  const plans = usePlans()
  const begun = story.context > 0
  const problem = engineProblem(engine, story, openCode, plans)
  const models = engine?.models ?? []
  const byOpenCode = story.runner === 'opencode'
  const way: Way = byOpenCode ? 'opencode' : story.billing
  const openModel = openModelOf(story, useStore((s) => s.models), models, openCode)
  const model = models.find((m) => m.value === story.model)
  const effortsOf = byOpenCode ? (openModel?.efforts ?? []) : (model?.efforts ?? [])
  const effort = byOpenCode ? (story.open?.effort ?? '') : story.effort
  const chooseWay = (to: Way): void => {
    setAccounts(false)
    if (to === way) return
    if (to === 'opencode' && !openCode?.installed) return setPanel(true)
    setPanel(false)
    // Each engine keeps its own copy of the conversation, unlike a change of payer.
    const other = byOpenCode !== (to === 'opencode')
    choose(WAYS[to], to === 'opencode' ? { runner: 'opencode' } : { runner: 'claude', billing: to }, other ? `${to === 'opencode' ? 'OpenCode' : 'Claude Code'} keeps its own copy of the conversation, so the story goes on there from the recent part, and your rules and documents are sent in full once.` : undefined)
  }
  // Another model or payer starts with an empty cache, so a story under way asks first.
  const choose = (label: string, patch: Change['patch'], why?: string): void => {
    if (begun) setChange({ label, patch, why })
    else void useCode.getState().setStoryOptions(patch)
  }
  const ready = story.trusted || begun
  const canSend = ready && !problem && !current.running
  const toEnd = (): void => void (atEnd.current = true)
  // Kept the same from one drawing to the next, so a card isn't drawn again with every word.
  const pick = useRef<(text: string) => void>(() => {})
  pick.current = (words) => {
    if (!canSend) return
    toEnd()
    void useCode.getState().send(words)
  }
  const onPick = useRef((words: string) => pick.current(words)).current
  // You went back and haven't written on: what followed can be had again.
  const left = story.versions.find((v) => v.at === current.entries.length && v.here === v.of)
  const bringBack = async (v: Version): Promise<void> => {
    await useCode.getState().showVersion(v.at, v.last)
    const back = useCode.getState().current?.entries[v.at]
    if (back?.kind !== 'user' || back.text.trim() !== (drafts.get(id) ?? '').trim()) return
    setText('')
    attached.set([])
  }
  const send = (): void => {
    if (!(text.trim() || attached.files.length) || current.running || !ready || problem) return
    const { files } = attached
    atEnd.current = true
    setText('')
    attached.set([])
    void useCode.getState().send(text.trim(), files).then((sent) => {
      if (sent || drafts.get(id)) return
      setText(text)
      attached.set(files)
    })
  }
  const plan = usesPlan(story)
  const signIn = signInOf(story, openCode)
  const paid = story.paidBy ?? (plan ? 'plan' : 'api')
  const local = byOpenCode && !!openModel?.local
  // With one account there is nothing to tell apart.
  const known = useCode((s) => s.accounts)
  useEffect(() => void useCode.getState().loadAccounts(), [])
  const accountName = known.length > 1 ? (known.find((a) => a.id === story.account)?.name ?? '') : ''
  return (
    <main className="chat code-view story-view">
      <header className="chat-head drag">
        <button className="tw-btn tw-btn-ghost tw-btn-icon no-drag" aria-label="Toggle sidebar (Ctrl+B)" onClick={toggleSidebar}>
          <SidebarIcon />
        </button>
        <h1 className="chat-title">{current.title}</h1>
        <span className="code-folder no-drag" title={current.folder}>
          <FolderIcon size={14} />
          {current.folder.split(/[\\/]/).pop()}
        </span>
        <span className="tw-spacer" />
        <div className="tw-seg no-drag story-pay" role="radiogroup" aria-label="How this session reaches the model">
          {(['plan', 'api', 'opencode'] as const).filter((b) => plans || b !== 'plan').map((b) => (
            <button
              key={b}
              role="radio"
              aria-checked={way === b}
              aria-pressed={way === b}
              disabled={current.running || (b === 'api' && engine?.apiKey === false)}
              title={b === 'opencode' ? 'Runs on OpenCode instead of Claude Code, with any provider or a model on this PC' : b === 'plan' ? "Uses your Claude plan's limits, through Claude Code's own sign-in" : engine?.apiKey === false ? 'Add an Anthropic key in Settings → Model providers first' : 'Billed to your Anthropic API key'}
              onClick={() => chooseWay(b)}
            >
              {WAYS[b]}
            </button>
          ))}
        </div>
        {byOpenCode ? (
          <OpenModelSelect engine={story} models={models} disabled={current.running} onChoose={(name, open) => choose(name, { open })} />
        ) : (
          <select className="code-model no-drag" aria-label="Model" disabled={current.running} value={story.model} onChange={(e) => choose(models.find((m) => m.value === e.target.value)?.name ?? e.target.value, { model: e.target.value })}>
            {!model && <option value={story.model}>{story.model}</option>}
            {models.map((m) => (
              <option key={m.value} value={m.value} title={m.note}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag" disabled={current.running || current.undoable.length === 0} title={current.undoable.length ? `Undo: ${current.undoable.at(-1)!.label}` : 'Nothing to undo'} onClick={() => void useCode.getState().undo(false)}>
          <UndoIcon size={14} />
          Undo
        </button>
      </header>
      <div
        className="code-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
        }}
      >
        <div className="code-thread">
          {current.entries.length === 0 && (
            <div className="code-intro story-intro">
              <p>
                Say what happens next in <b>{current.folder.split(/[\\/]/).pop()}</b>, and where to stop.
              </p>
              <Loaded story={story} />
              <p className="field-note">
                <LockIcon size={13} /> Your documents are locked. It can write the draft, its notes and your chapters, and every change can be undone.
              </p>
            </div>
          )}
          {!ready && <Rules story={story} />}
          {current.entries.map((e, i) =>
            e.kind === 'user' ? (
              <Message key={`${id}:${i}`} e={e} index={i} version={story.versions.find((v) => v.at === i)} busy={current.running} canSend={canSend} onRewound={takeBack} onSend={toEnd} />
            ) : e.kind === 'assistant' ? (
              e.text && <Reply key={i} text={e.text} plain={story.choices} last={!current.running && current.entries.slice(i + 1).every((x) => x.kind === 'note')} writing={e === last && current.running} answer={answerTo(current.entries, i)} onSend={onPick} />
            ) : e.kind === 'scene' ? (
              <Scene key={e.id} e={e} />
            ) : e.kind === 'tool' ? (
              <ToolEntry key={e.id} e={e} />
            ) : e.kind === 'note' ? (
              <div key={i} className="code-note">
                {e.text}
              </div>
            ) : null
          )}
          {left && !current.running && (
            <div className="code-note story-left" role="group" aria-label="What followed is kept">
              You went back to here. What followed is kept{left.of > 1 ? `, ${left.of} versions of it` : ''}.
              <button className="tw-btn tw-btn-sm" onClick={() => void bringBack(left)}>
                Show it again
              </button>
            </div>
          )}
          {current.pending && <PendingCard key={current.pending.id} p={current.pending} />}
          {current.running && !current.pending && !(last?.kind === 'scene' && last.status === 'writing') && (
            <div className="code-working">
              <span className="tw-spin" /> Working
            </div>
          )}
          {current.error && (
            <div className="tw-msg-error" role="alert">
              <AlertIcon className="err-icon" />
              <div>{current.error}</div>
            </div>
          )}
        </div>
      </div>
      {change && (
        <div className="code-plan-bar story-change" role="group" aria-label={`Change to ${change.label}`}>
          <span>
            Change to {change.label}? {change.why ?? `The next reply sends the whole session again (${tokens(story.context)} tokens) instead of reading it from the cache.`}
          </span>
          <button
            className="tw-btn tw-btn-primary tw-btn-sm"
            onClick={() => {
              setChange(null)
              void useCode.getState().setStoryOptions(change.patch)
            }}
          >
            Change
          </button>
          <button className="tw-btn tw-btn-sm" onClick={() => setChange(null)}>
            Keep it as it is
          </button>
        </div>
      )}
      {begun && story.changed.length > 0 && !current.running && (
        <div className="code-plan-bar story-changed" role="group" aria-label="The rules changed">
          <span>
            {story.changed.join(' and ')} changed. This session keeps the version it began with, so the cache holds; a new session uses the new one.
          </span>
          <button className="tw-btn tw-btn-sm" onClick={() => void useCode.getState().agreeToRules(true)}>
            Use the changes now
          </button>
        </div>
      )}
      <div className="composer-wrap">
        {problem && (
          <p className="field-note story-engine-note" role="status">
            {problem}{' '}
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void useCode.getState().checkEngine(true)}>
              Check again
            </button>
          </p>
        )}
        {panel && !current.running && (
          <OpenCodePanel
            about={`A second way to run Story mode, with any provider in Settings${plans ? ', the models on this PC, a Claude plan, or a sign-in below' : ' or the models on this PC'}. It gets the same story tools and nothing else.`}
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
              choose(name, { account }, 'Each account keeps its own conversations, so the story goes on there from the recent part, and your rules and documents are sent in full once.')
            }}
          />
        )}
        <CodeBox attached={attached} busy={current.running}>
          <textarea
            rows={3}
            value={text}
            placeholder={current.running ? 'Writing…' : 'What happens next?'}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                send()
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
                title={signIn ? `Uses your ${signIn.name} plan, through OpenCode's own sign-in` : byOpenCode && !plan ? (local ? 'It runs on this PC, so it costs nothing' : 'Billed to your key for this provider') : `${paid === 'plan' && accountName ? `${accountName}. ` : ''}${story.paidBy ? 'What Claude Code says it used for the last reply' : 'Checked with Claude Code before anything is sent'}${plan ? `${engine?.account === story.account && engine.email ? `. Signed in as ${engine.email}` : ''}. Click to choose another Claude account.` : ''}`}
                onClick={() => setAccounts(!accounts)}
              >
                <BookIcon size={13} />
                <span className="chip-text">
                  {!signIn && paid === 'plan' && known.length > 1 && (accountName ? <span className="chip-who">{accountName} · </span> : 'Choose an account · ')}
                  {signIn ? `${signIn.name} plan` : paid === 'plan' ? ((engine?.account === story.account ? engine.plan : null) ?? story.plan ?? 'Claude plan') : local ? 'This PC' : `API key${story.cost ? ` · $${story.cost.toFixed(2)}` : ''}`}
                </span>
              </button>
              {byOpenCode && (
                <button className="code-chip" disabled={current.running} aria-expanded={panel} title="The copy of OpenCode Tasogare runs this session on" onClick={() => setPanel(!panel)}>
                  {openCode?.installed ? `OpenCode ${openCode.installed}${openCode.latest ? ' · update' : ''}` : 'Get OpenCode'}
                </button>
              )}
            </span>
            {/* Beside the rest while there's room; otherwise a second row that starts at the left as well. */}
            <span className="composer-end">
              {effortsOf.length > 0 && (
                <select className="code-model story-effort" aria-label="Effort" title="How much the model thinks before it writes" disabled={current.running} value={effort} onChange={(e) => choose(`${EFFORTS[e.target.value] ?? (e.target.value || 'Default')} effort`, byOpenCode ? { open: { effort: e.target.value } } : { effort: e.target.value })}>
                  <option value="">Default effort</option>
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
                title={story.askSaves ? 'Every save waits for you' : 'Drafts, chapters and notes are saved without asking. Each can be undone, and changing a finished chapter always asks.'}
                onClick={() => void useCode.getState().setStoryOptions({ askSaves: !story.askSaves })}
              >
                Ask before saving
              </button>
              <button
                className="code-chip story-choices"
                aria-pressed={story.choices}
                title={story.choices ? 'Replies end in a card of choices when what happens next is yours to decide' : 'Off: replies end without choices. Turn it on to be offered a few ways the story could go.'}
                onClick={() => void useCode.getState().setStoryOptions({ choices: !story.choices })}
              >
                Choices
              </button>
              {current.running ? (
                <button className="tw-send" aria-label="Stop" title="Stop" onClick={() => void useCode.getState().stop()}>
                  <StopIcon />
                </button>
              ) : (
                <button className="tw-send" aria-label="Send (Enter)" disabled={!(text.trim() || attached.files.length) || !ready || !!problem} onClick={send}>
                  <SendIcon />
                </button>
              )}
            </span>
          </div>
        </CodeBox>
        <p className="field-note code-usage">
          {[
            story.limit && plan && paid === 'plan' && story.limit.percent >= 75 && `${story.limit.percent}% of your ${story.limit.window} limit used`,
            begun && `${tokens(story.context)} tokens in view`,
            story.cached !== null && `${Math.round(story.cached * 100)}% cached`
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
    </main>
  )
}
