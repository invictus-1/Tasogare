import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { CodeEntry, CodeSessionView } from '@shared/code'
import { sizeLabel } from '@shared/localModels'
import { signInAdvice, usesPlan, type OpenCodeState, type StoryEngineStatus, type StoryView as Story } from '@shared/story'
import { useCode } from '../codeStore'
import { focusUnlessTyping } from '../focus'
import { renderMarkdownLive } from '../markdown'
import { useStore } from '../store'
import { PendingCard, ToolEntry, UserEntry } from './CodeView'
import { AlertIcon, BookIcon, FolderIcon, LockIcon, SendIcon, SidebarIcon, StopIcon, UndoIcon } from './Icons'

// Story mode, in the Code tab: you and a model writing in a folder that holds your story. Its
// sections appear here as they are written, in the manuscript's own type; the files are kept by
// the tools. Claude Code on this PC does the writing, on your plan or with your API key, or
// OpenCode does, with any provider you've set up.

const tokens = (n: number): string => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`)
const words = (characters: number): string => `about ${tokens(Math.round(characters / 4))} tokens`
const EFFORTS: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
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

const CLAUDE_AGENT = 'claude-agent'

function engineProblem(engine: StoryEngineStatus | null, story: Story, openCode: OpenCodeState | null): string | null {
  if (story.runner === 'opencode') {
    if (openCode && !openCode.installed) return "OpenCode isn't on this PC yet. Get it from the button below."
    if (!story.open) return 'Choose a model for OpenCode at the top.'
    if (story.open.provider !== CLAUDE_AGENT) return null
  }
  if (!engine || engine.account !== story.account) return null
  if (engine.problem) return engine.problem
  if (usesPlan(story) && !engine.plan) return signInAdvice('Claude Code isn\'t signed in with a Claude plan. Run "claude auth login" in a terminal, then check again.', story.account)
  if (!usesPlan(story) && !engine.apiKey) return 'There is no Anthropic API key in Settings → Model providers.'
  return null
}

const WAYS = { plan: 'Claude plan', api: 'API key', opencode: 'OpenCode' } as const
type Way = keyof typeof WAYS

/** A choice that would empty the cache, waiting for you to say it's worth it. */
type Change = { label: string; patch: Parameters<ReturnType<typeof useCode.getState>['setStoryOptions']>[0]; why?: string }

/** Your Claude accounts, the one in use, and how to sign in to another. */
function Accounts({ inUse, onChoose, onClose }: { inUse: string; onChoose: (id: string, name: string) => void; onClose: () => void }) {
  const accounts = useCode((s) => s.accounts)
  const [found, setFound] = useState<Record<string, StoryEngineStatus | string>>({})
  const [name, setName] = useState('')
  const ask = async (id: string, refresh: boolean): Promise<void> => {
    setFound(({ [id]: _, ...rest }) => rest)
    const status = await window.twilight.storyStatus(refresh, id).catch((err) => String(err))
    setFound((f) => ({ ...f, [id]: status }))
    if (id === inUse) void useCode.getState().checkEngine()
  }
  useEffect(() => void useCode.getState().loadAccounts(), [])
  useEffect(() => {
    for (const a of accounts) if (!found[a.id]) void ask(a.id, true)
  }, [accounts])
  const add = async (): Promise<void> => {
    if (name.trim() && (await useCode.getState().addAccount(name))) setName('')
  }
  return (
    <section
      className="story-accounts"
      aria-label="Claude accounts"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>Claude accounts</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          Done
        </button>
      </div>
      <ul>
        {accounts.map((a) => {
          const s = found[a.id]
          const status = typeof s === 'object' ? s : null
          return (
            <li key={a.id} data-account={a.id}>
              <div className="story-account-row">
                <label>
                  <input type="radio" name="story-account" checked={inUse === a.id} disabled={!status?.plan} onChange={() => onChoose(a.id, a.name)} />
                  {a.name}
                </label>
                <span className="field-note">{!s ? 'Checking…' : status ? (status.problem ?? (status.plan ? [status.plan, status.email].filter(Boolean).join(' · ') : 'Not signed in')) : String(s)}</span>
                <span className="tw-spacer" />
                {a.id !== 'main' && a.id !== inUse && (
                  <button className="tw-btn tw-btn-ghost tw-btn-sm" title="Takes it off this list. Claude Code stays signed in to it." onClick={() => void useCode.getState().removeAccount(a.id)}>
                    Remove
                  </button>
                )}
              </div>
              {status && !status.plan && !status.problem && (
                <div className="story-account-how">
                  <span className="field-note">To sign in, run this in PowerShell and follow Claude Code's own page. Then check again.</span>
                  <code>{a.signIn}</code>
                  <button className="tw-btn tw-btn-sm" onClick={() => void window.twilight.copyText(a.signIn)}>
                    Copy
                  </button>
                  <button className="tw-btn tw-btn-sm" onClick={() => void ask(a.id, true)}>
                    Check again
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <form
        className="story-account-add"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <input value={name} maxLength={40} placeholder="Name for another account" aria-label="Name for another account" onChange={(e) => setName(e.target.value)} />
        <button className="tw-btn tw-btn-sm" type="submit" disabled={!name.trim()}>
          Add account
        </button>
      </form>
    </section>
  )
}

/** Tasogare's own copy of OpenCode: getting it, keeping it up to date, and going back. */
function OpenCodePanel({ state, inUse, onUse, onClose }: { state: OpenCodeState | null; inUse: boolean; onUse: () => void; onClose: () => void }) {
  const [checked, setChecked] = useState(false)
  const busy = state?.busy ?? null
  return (
    <section
      className="story-accounts story-opencode"
      aria-label="OpenCode"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>OpenCode{state?.installed ? ` ${state.installed}` : ''}</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          Done
        </button>
      </div>
      <p className="field-note">
        A second way to run Story mode, with any provider in Settings, the models on this PC, or a Claude plan. It gets the same story tools and nothing else. Tasogare keeps its own copy, apart from any OpenCode you installed yourself.
      </p>
      {busy ? (
        <p className="field-note" role="status">
          <span className="tw-spin" /> {busy.what === 'test' ? 'Testing it with a made-up model' : `Downloading${busy.total ? `, ${sizeLabel(busy.done)} of ${sizeLabel(busy.total)}` : ''}`}
        </p>
      ) : (
        <div className="story-account-row">
          {!state?.installed && (
            <button className="tw-btn tw-btn-primary tw-btn-sm" onClick={() => void useCode.getState().installOpenCode()}>
              Get OpenCode
            </button>
          )}
          {state?.installed && !inUse && (
            <button className="tw-btn tw-btn-primary tw-btn-sm" onClick={onUse}>
              Use OpenCode
            </button>
          )}
          {state?.installed && state.latest && (
            <button className="tw-btn tw-btn-sm" onClick={() => void useCode.getState().installOpenCode()}>
              Update to {state.latest}
            </button>
          )}
          {state?.installed && !state.latest && (
            <button className="tw-btn tw-btn-sm" onClick={() => void useCode.getState().loadOpenCode(true).then(() => setChecked(true))}>
              Check for updates
            </button>
          )}
          {state?.previous && (
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void useCode.getState().goBackOpenCode()}>
              Use {state.previous} instead
            </button>
          )}
          <span className="field-note">{state?.installed ? (checked && !state.latest ? 'Up to date' : '') : 'About 140 MB from its official releases on GitHub, checked before it is opened.'}</span>
        </div>
      )}
      {state?.problem && !busy && (
        <p className="field-note story-opencode-problem" role="alert">
          {state.problem}
        </p>
      )}
    </section>
  )
}

const drafts = new Map<string, string>()

export function StoryView() {
  const current = useCode((s) => s.current)
  const engine = useCode((s) => s.engine)
  const toggleSidebar = useStore((s) => s.toggleSidebar)
  useEffect(() => {
    void useCode.getState().init()
    if (!useCode.getState().engine) void useCode.getState().checkEngine()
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
  const openCode = useCode((s) => s.openCode)
  useEffect(() => {
    void useCode.getState().loadOpenCode()
    // Once a day at most, and only when there is a copy to keep up to date.
    void (async () => {
      if ((await window.twilight.openCodeState()).installed) useCode.setState({ openCode: await window.twilight.checkOpenCode() })
    })().catch(() => {})
    if (!useStore.getState().models.length) void useStore.getState().refreshModels()
  }, [])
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
  // A message stopped before it was sent comes back to the box, unless you've begun another.
  const unsent = current.running ? null : story.unsent
  useEffect(() => {
    if (unsent && !drafts.get(id)) setText(unsent)
  }, [unsent])
  // Follows the writing only while you are at the end of it, so you can read back meanwhile.
  const scroller = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const last = current.entries.at(-1)
  const length = last?.kind === 'scene' || last?.kind === 'assistant' ? last.text.length : 0
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && (atEnd.current || current.pending)) el.scrollTop = el.scrollHeight
  }, [current.entries.length, length, current.pending?.id])

  const begun = story.context > 0
  const problem = engineProblem(engine, story, openCode)
  const models = engine?.models ?? []
  const byOpenCode = story.runner === 'opencode'
  const way: Way = byOpenCode ? 'opencode' : story.billing
  // What OpenCode can write with: Claude by its own method, then every model shown in Settings.
  const listed = useStore((s) => s.models).filter((m) => !m.hidden)
  const providers = useStore((s) => s.providers).filter((p) => p.enabled && listed.some((m) => m.providerId === p.id))
  const claudeModels = engine?.found ? models : []
  const chosen = story.open ? `${story.open.provider}::${story.open.model}` : ''
  const openModel = story.open && story.open.provider !== CLAUDE_AGENT ? listed.find((m) => m.providerId === story.open!.provider && m.id === story.open!.model) : undefined
  const model = models.find((m) => m.value === (byOpenCode ? story.open?.model : story.model))
  const effortsOf = byOpenCode && story.open?.provider !== CLAUDE_AGENT ? (openModel?.options?.efforts ?? []) : (model?.efforts ?? [])
  const effort = byOpenCode ? (story.open?.effort ?? '') : story.effort
  const chooseOpen = (value: string): void => {
    const at = value.indexOf('::')
    const [provider, id] = [value.slice(0, at), value.slice(at + 2)]
    const name = provider === CLAUDE_AGENT ? models.find((m) => m.value === id)?.name : listed.find((m) => m.providerId === provider && m.id === id)?.name
    // Another model may not know this level, so it starts on its own default.
    choose(name ?? id, { open: { provider, model: id, effort: '' } })
  }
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
  const send = (): void => {
    if (!text.trim() || current.running || !ready || problem) return
    atEnd.current = true
    setText('')
    void useCode.getState().send(text.trim()).then((sent) => {
      if (!sent && !drafts.get(id)) setText(text)
    })
  }
  const plan = usesPlan(story)
  const paid = story.paidBy ?? (plan ? 'plan' : 'api')
  const local = byOpenCode && !!openModel?.local
  // With one account there is nothing to tell apart.
  const known = useCode((s) => s.accounts)
  useEffect(() => void useCode.getState().loadAccounts(), [])
  const accountName = known.length > 1 ? (known.find((a) => a.id === story.account)?.name ?? 'Choose an account') : ''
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
          {(['plan', 'api', 'opencode'] as const).map((b) => (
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
          <select className="code-model no-drag" aria-label="Model" disabled={current.running} value={chosen} onChange={(e) => chooseOpen(e.target.value)}>
            {!story.open && <option value="">Choose a model</option>}
            {story.open && !openModel && !(story.open.provider === CLAUDE_AGENT && model) && <option value={chosen}>{story.open.model}</option>}
            {claudeModels.length > 0 && (
              <optgroup label="Claude plan, through OpenCode">
                {claudeModels.map((m) => (
                  <option key={m.value} value={`${CLAUDE_AGENT}::${m.value}`} title={m.note}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            )}
            {providers.map((p) => (
              <optgroup key={p.id} label={p.name}>
                {listed
                  .filter((m) => m.providerId === p.id)
                  .map((m) => (
                    <option key={m.id} value={`${p.id}::${m.id}`}>
                      {m.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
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
              <UserEntry key={i} text={e.text} index={i} busy={current.running} onRewound={setText} />
            ) : e.kind === 'assistant' ? (
              e.text && <div key={i} className="code-assistant md" dangerouslySetInnerHTML={{ __html: renderMarkdownLive(e.text) }} />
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
            state={openCode}
            inUse={byOpenCode}
            onClose={() => setPanel(false)}
            onUse={() => chooseWay('opencode')}
          />
        )}
        {accounts && plan && !current.running && (
          <Accounts
            inUse={story.account}
            onClose={() => setAccounts(false)}
            onChoose={(account, name) => {
              setAccounts(false)
              choose(name, { account }, 'Each account keeps its own conversations, so the story goes on there from the recent part, and your rules and documents are sent in full once.')
            }}
          />
        )}
        <div className="tw-composer">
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
            <button
              className={`code-chip story-paid story-paid-${paid}`}
              disabled={current.running || !plan}
              aria-expanded={accounts}
              title={byOpenCode && !plan ? (local ? 'It runs on this PC, so it costs nothing' : 'Billed to your key for this provider') : `${story.paidBy ? 'What Claude Code says it used for the last reply' : 'Checked with Claude Code before anything is sent'}${plan ? `${engine?.account === story.account && engine.email ? `. Signed in as ${engine.email}` : ''}. Click to choose another Claude account.` : ''}`}
              onClick={() => setAccounts(!accounts)}
            >
              <BookIcon size={13} />
              {paid === 'plan' ? [accountName, (engine?.account === story.account ? engine.plan : null) ?? story.plan ?? 'Claude plan'].filter(Boolean).join(' · ') : local ? 'This PC' : `API key${story.cost ? ` · $${story.cost.toFixed(2)}` : ''}`}
            </button>
            {byOpenCode && (
              <button className="code-chip" disabled={current.running} aria-expanded={panel} title="The copy of OpenCode Tasogare runs this session on" onClick={() => setPanel(!panel)}>
                {openCode?.installed ? `OpenCode ${openCode.installed}${openCode.latest ? ' · update' : ''}` : 'Get OpenCode'}
              </button>
            )}
            <span className="field-note code-usage">
              {[
                story.limit && paid === 'plan' && story.limit.percent >= 75 && `${story.limit.percent}% of your ${story.limit.window} limit used`,
                begun && `${tokens(story.context)} tokens in view`,
                story.cached !== null && `${Math.round(story.cached * 100)}% cached`
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <span className="tw-spacer" />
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
            {current.running ? (
              <button className="tw-send" aria-label="Stop" title="Stop" onClick={() => void useCode.getState().stop()}>
                <StopIcon />
              </button>
            ) : (
              <button className="tw-send" aria-label="Send (Enter)" disabled={!text.trim() || !ready || !!problem} onClick={send}>
                <SendIcon />
              </button>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}
