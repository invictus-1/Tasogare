import { memo, useContext, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { gameFormat } from '@shared/gameFormat'
import { costOf, formatCost, formatTokens } from '@shared/pricing'
import { readGameFormat } from '../gameFormatSettings'
import type { NodeView, WebSource, WebStep } from '@shared/types'
import type { GeneratedImage, ToolApproval, ToolStep } from '@shared/mcp'
import { domainOf } from '@shared/webTools'
import { renderMarkdown } from '../markdown'
import { usePane } from '../pane'
import { asks, focusUnlessTyping } from '../focus'
import { EarlierPrompt } from './ChatTop'
import { CompactionMarker } from './Compaction'
import { toggleBookmark, useBookmarks } from '../bookmarks'
import { modelName, paneOf, useStore } from '../store'
import { keptMap } from '../typed'
import { readStream, subscribeStream } from '../stream'
import { extractChoices } from '@shared/choices'
import { fallbackText } from '@shared/fallback'
import { useWriting } from '../writingStore'
import { ChoiceCard } from './ChoiceCard'
import { BlindContext } from './Arena'
import { ConfidenceView } from './Confidence'
import { ReadAloudButton } from './Dictate'
import { LiveText } from './LiveText'
import { SentAt } from './SentAt'
import { DiffBody, useDiffed } from './SplitDiff'
import { AlertIcon, BookIcon, BranchIcon, CalendarIcon, ChevronLeft, CloseIcon, ImageIcon, UndoIcon, SlidersIcon, ChevronRight, CheckIcon, CopyIcon, DocIcon, GridIcon, PaperclipIcon, PenIcon, PulseIcon, RefreshIcon, SearchIcon, SplitIcon, StarIcon, ToolIcon, TrashIcon } from './Icons'
import { step } from '@shared/stepWords'
import { AND, number, t, tn, tx } from '@/words'
import { lasted, took } from '../durations'

const COLLAPSE_AT = 3000

/**
 * A close guess at a message's rendered height, given to content-visibility as its placeholder
 * size. Off-screen messages are never laid out, so a good guess keeps the scrollbar steady
 * instead of growing as messages scroll into view; once seen, the real size is remembered.
 */
function estimateHeight(text: string, chrome: number): number {
  let lines = 0
  for (const para of text.split('\n')) lines += Math.max(1, Math.ceil(para.length / 92))
  return Math.round(lines * 22 * 0.87 + chrome)
}

/** Edits begun and not saved, by message: going to another chat or section and back finds them, and a restart too. */
const editDrafts = keptMap<string>('twilight.typed.edits')

/** Edits a message in place; saving makes a new version (the original stays in the switcher). */
function EditBox({ node, onDone, onBack }: { node: NodeView; onDone: () => void; onBack: () => void }) {
  const pane = usePane()
  const [text, setDraft] = useState(() => editDrafts.get(node.id) ?? node.text)
  const setText = (t: string): void => {
    editDrafts.set(node.id, t)
    setDraft(t)
  }
  const close = (): void => {
    editDrafts.delete(node.id)
    onDone()
  }
  const busy = useRef(false)
  const save = async (send = true): Promise<void> => {
    if (!text.trim() || text === node.text) return close()
    if (busy.current) return
    busy.current = true
    // Refused (a reply is still being written): the box stays, with your words.
    if (await useStore.getState().editMessage(node.id, text, pane, send)) close()
    busy.current = false
  }
  return (
    <div className="edit-box">
      <textarea
        autoFocus
        aria-label={t('Edit (saves as a new version)')}
        value={text}
        rows={Math.min(16, Math.max(3, text.split('\n').length + 1))}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          // Esc leaves the edit and stops there: it isn't also Stop for a reply being written.
          if (e.key === 'Escape') {
            e.preventDefault()
            // Kept for the next Edit; Cancel drops it.
            if (text === node.text) return close()
            onDone()
            useStore.getState().offerUndo(t('Your change was put aside'), async () => onBack(), 'chat')
          }
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void save()
        }}
      />
      <div className="edit-box-actions">
        <span className="field-note">{t('Saved as a new version; the original stays in ‹ › .')}</span>
        <button className="tw-btn tw-btn-sm tw-btn-ghost" onClick={close}>
          {t('Cancel')}
        </button>
        {node.role === 'user' && (
          <button className="tw-btn tw-btn-sm" onClick={() => void save(false)} title={t("Keep the edit without sending it yet; send it from under the message when you're ready")}>
            {t('Save')}
          </button>
        )}
        <button className="tw-btn tw-btn-sm tw-btn-primary" onClick={() => void save()}>
          {node.role === 'user' ? t('Save and send (Ctrl+Enter)') : t('Save (Ctrl+Enter)')}
        </button>
      </div>
    </div>
  )
}

/** Trash: click deletes this message; right-click offers deleting everything below too. Undoable. */
function DeleteButton({ node }: { node: NodeView }) {
  const pane = usePane()
  const [menu, setMenu] = useState(false)
  const wrap = useRef<HTMLSpanElement>(null)
  const run = (kind: 'single' | 'below'): void => {
    setMenu(false)
    void useStore.getState().deleteMessage(node.id, kind, pane)
  }
  // Open until you choose, click elsewhere or press Esc; closing when the pointer left the button
  // shut it before it could be reached.
  useEffect(() => {
    if (!menu) return
    const down = (e: PointerEvent): void => {
      if (!wrap.current?.contains(e.target as Node)) setMenu(false)
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        wrap.current?.querySelector('button')?.focus()
        setMenu(false)
      }
    }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key, true)
    }
  }, [menu])
  return (
    <span className="delete-wrap" ref={wrap}>
      <button
        className="tw-btn tw-btn-ghost tw-btn-icon delete-btn"
        aria-label={t('Delete this message')}
        title={t('Delete this message (right-click: delete everything below too)')}
        onClick={() => run('single')}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu(true)
        }}
      >
        <TrashIcon />
      </button>
      {menu && (
        <div
          className="tw-menu delete-menu"
          role="menu"
          aria-label={t('Delete this message')}
          onKeyDown={(e) => {
            const [first, second] = e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') (document.activeElement === first ? second : first).focus()
            else if (e.key === 'Enter' || e.key === ' ') (document.activeElement as HTMLElement).click()
            else return
            e.preventDefault()
          }}
        >
          <div className="tw-menu-item" role="menuitem" tabIndex={-1} ref={focusUnlessTyping} onClick={() => run('single')}>
            {t('Delete this message')}
          </div>
          <div className="tw-menu-item danger-text" role="menuitem" tabIndex={-1} onClick={() => run('below')}>
            {t('Delete this and everything below')}
          </div>
          <div className="delete-menu-note">{t('Both can be restored from “Recently deleted”.')}</div>
        </div>
      )}
    </span>
  )
}

/**
 * Copy as an icon that answers: a tick and "Copied" for a moment. It goes through Tasogare's own
 * clipboard, since the page's is refused along with every other web permission.
 */
export function CopyIconButton({ text, label = t('Copy') }: { text: () => string; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      className={`tw-btn tw-btn-ghost ${copied ? 'tw-btn-sm copy-done' : 'tw-btn-icon'}`}
      aria-label={copied ? t('Copied') : label}
      title={copied ? t('Copied') : label}
      onClick={() => {
        void window.twilight.copyText(text())
        setCopied(true)
        setTimeout(() => setCopied(false), 1400)
      }}
    >
      {copied ? (
        <>
          <CheckIcon />
          {t('Copied')}
        </>
      ) : (
        <CopyIcon />
      )}
    </button>
  )
}

/** Star a reply (a turn in the story, a fact to keep) to jump back to it from the chat's header. */
function StarButton({ nodeId }: { nodeId: string }) {
  const on = useBookmarks().includes(nodeId)
  return (
    <button
      className={`tw-btn tw-btn-ghost tw-btn-icon star-btn ${on ? 'is-on' : ''}`}
      aria-label={on ? t('Remove the bookmark') : t('Bookmark this reply')}
      aria-pressed={on}
      title={on ? t('Bookmarked: click to remove') : t('Bookmark this reply, to jump back to it from the header')}
      onClick={() => void toggleBookmark(nodeId)}
    >
      <StarIcon />
    </button>
  )
}

/** Whether a message is new enough to ease in (one just sent or arriving, not an old one). */
const useFresh = (node: NodeView): boolean => useState(() => Date.now() - node.createdAt < 4000)[0]

function UserMessage({ node, waiting = false }: { node: NodeView; waiting?: boolean }) {
  const pane = usePane()
  const fresh = useFresh(node)
  const slide = useSlideIn()
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const long = node.text.length > COLLAPSE_AT
  const words = long ? node.text.split(/\s+/).length : 0
  const space = long ? node.text.lastIndexOf(' ', 1200) : -1
  const cut = space > 800 ? space : 1200
  if (editing) {
    return (
      <div className="msg msg-user-row">
        <EditBox node={node} onDone={() => setEditing(false)} onBack={() => setEditing(true)} />
      </div>
    )
  }
  return (
    <div
      className={`msg msg-user-row ${fresh ? 'msg-enter' : ''} ${slide}`}
      data-node={node.id}
      style={{ containIntrinsicSize: `auto ${estimateHeight(long && !expanded ? node.text.slice(0, cut) : node.text, 28)}px` }}
    >
      <div className="tw-msg-user">
        {node.library && node.library.length > 0 && (
          <div className="msg-attachments">
            <span className="tw-badge attach-chip instruction-chip library-chip" title={t('From your document library:\n{passages}', { passages: node.library.map((l) => t('{source}, line {line}', { source: l.source, line: String(l.line) })).join('\n') })}>
              <BookIcon size={13} />
              {tn('From your library · {n} passages', node.library.length, { one: 'From your library · {n} passage' })}
            </span>
          </div>
        )}
        {node.dateTime && (
          <div className="msg-attachments">
            <span className="tw-badge attach-chip instruction-chip" title={node.dateTime}>
              <CalendarIcon size={13} />
              {t('Date and time')}
            </span>
          </div>
        )}
        {node.instructionUpdate && (
          <div className="msg-attachments">
            <span className="tw-badge attach-chip instruction-chip" title={node.instructionUpdate}>
              <SlidersIcon size={13} />
              {t('Instructions updated')}
            </span>
          </div>
        )}
        {node.attachments && node.attachments.length > 0 && (
          <div className="msg-attachments">
            {node.attachments.map((a, i) => (
              <span
                key={`${a.name}-${i}`}
                className={`tw-badge attach-chip ${a.removed ? 'is-removed' : ''}`}
                title={a.removed ? t('Taken out of this chat: no longer sent') : a.kind === 'image' ? t('Sent as an image') : a.kind === 'pdf' ? t('Sent as a PDF') : tn('{n} characters, sent in full', a.chars ?? 0, { one: '{n} character, sent in full' })}
              >
                {a.kind === 'image' ? <ImageIcon size={13} /> : a.kind === 'pdf' ? <DocIcon size={13} /> : <PaperclipIcon size={13} />}
                <span className="attach-name">{a.name}</span>
                {/* Out of the chat, a file stays listed here so it can go back where it was. */}
                {a.removed ? (
                  <button
                    className="attach-remove"
                    aria-label={t('Put {name} back', { name: a.name })}
                    title={t('Put it back where it was')}
                    onClick={() => void useStore.getState().setAttachmentRemoved(node.id, i, false)}
                  >
                    <UndoIcon size={12} />
                  </button>
                ) : (
                  <button
                    className="attach-remove"
                    aria-label={t('Remove {name} from this chat', { name: a.name })}
                    title={t('Take this file out of the chat, to send a newer copy. Messages after it are read fresh once, not from cache.')}
                    onClick={() => void useStore.getState().setAttachmentRemoved(node.id, i, true)}
                  >
                    <CloseIcon size={11} />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
        {/* The rest stays on the page, hidden, so find counts its words and opens it to show one;
            cut at a space so no word is split across the two. */}
        {long ? node.text.slice(0, cut) : node.text}
        {long && !expanded && '…'}
        {long && (
          <span className="msg-rest" hidden={!expanded}>
            {node.text.slice(cut)}
          </span>
        )}
        {long && (
          <button className="msg-expand" onClick={() => setExpanded((e) => !e)}>
            {expanded ? t('Collapse') : tn('Show all · {n} words', words, { one: 'Show all · {n} word' })}
          </button>
        )}
      </div>
      <div className="user-foot">
        <SentAt at={node.createdAt} />
        {/* The newest message with no reply yet (an edit saved without sending): send it from here. */}
        {waiting && (
          <button className="tw-btn tw-btn-sm tw-btn-primary user-send" onClick={() => void useStore.getState().regenerate(node.id, pane)}>
            {t('Send')}
          </button>
        )}
        <BranchSwitcher node={node} />
        <span className="user-actions">
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Edit')} title={t('Edit (makes a new version)')} onClick={() => setEditing(true)}>
            <PenIcon />
          </button>
          <CopyIconButton text={() => node.text} />
          <button
            className="tw-btn tw-btn-ghost tw-btn-icon"
            aria-label={t('Regenerate the reply')}
            title={t('Regenerate the reply to this message (adds a new version)')}
            onClick={() => void useStore.getState().regenerate(node.id, pane)}
          >
            <RefreshIcon />
          </button>
          <DeleteButton node={node} />
        </span>
      </div>
    </div>
  )
}

// The last ‹ › click, so the version it brings in can slide in from that side (Extras).
let lastSwitch = { direction: 1 as -1 | 1, at: 0 }
/** The class that slides a message in, when it's just been switched to. */
const useSlideIn = (): string => useState(() => (Date.now() - lastSwitch.at < 600 ? (lastSwitch.direction > 0 ? 'fx-from-right' : 'fx-from-left') : ''))[0]

function BranchSwitcher({ node }: { node: NodeView }) {
  const pane = usePane()
  if (node.siblingCount < 2) return null
  const switchBranch = (direction: -1 | 1): void => {
    lastSwitch = { direction, at: Date.now() }
    void useStore.getState().switchBranch(node.id, direction, pane)
  }
  return (
    <span className="tw-branch" role="group" aria-label={t('Version {number} of {count}', { number: node.siblingIndex + 1, count: node.siblingCount })}>
      <button
        className="tw-btn tw-btn-ghost tw-btn-icon"
        aria-label={t('Previous version')}
        disabled={node.siblingIndex === 0}
        onClick={() => switchBranch(-1)}
      >
        <ChevronLeft size={14} />
      </button>
      {node.siblingIndex + 1} / {node.siblingCount}
      <button
        className="tw-btn tw-btn-ghost tw-btn-icon"
        aria-label={t('Next version')}
        disabled={node.siblingIndex === node.siblingCount - 1}
        onClick={() => switchBranch(1)}
      >
        <ChevronRight size={14} />
      </button>
    </span>
  )
}


/** A source link; the thread opens it in the browser (the window itself never loads it). */
const SourceLink = ({ source }: { source: WebSource }) => (
  <>
    <a href={source.url} title={source.url}>
      {source.title}
    </a>
    <span className="web-domain">{domainOf(source.url)}</span>
  </>
)

/** What a reply searched for and read, above its text. A search opens to the results it found. */
function WebSteps({ steps }: { steps: WebStep[] }) {
  return (
    <div className="web-steps">
      {steps.map((step, i) =>
        step.kind === 'search' ? (
          <details key={i} className="web-step">
            <summary>
              <SearchIcon size={13} />
              <span className="web-what">{step.query ? t('Searched: {query}', { query: step.query }) : t('Searched the web')}</span>
              {AND}
              <span className="web-count">{step.error ? t('failed ({error})', { error: step.error }) : tn('{n} results', step.sources.length, { one: '{n} result' })}</span>
            </summary>
            {step.sources.length > 0 && (
              <ul className="web-links">
                {step.sources.map((source) => (
                  <li key={source.url}>
                    <SourceLink source={source} />
                  </li>
                ))}
              </ul>
            )}
          </details>
        ) : (
          <div key={i} className="web-step">
            <DocIcon size={13} />
            <span className="web-what">
              {tx('Read: {page}', {
                page: step.sources[0] ? (
                  <a href={step.sources[0].url} title={step.sources[0].url}>
                    {domainOf(step.sources[0].url)}
                  </a>
                ) : (
                  domainOf(step.query)
                )
              })}
            </span>
            {step.error && <span className="web-count">{t('failed ({error})', { error: step.error })}</span>}
          </div>
        )
      )}
    </div>
  )
}

/** The sources a reply cited, numbered in the order it first cited them. */
function WebSources({ sources }: { sources: WebSource[] }) {
  return (
    <div className="web-sources">
      <div className="web-sources-head">{t('Sources')}</div>
      <ol>
        {sources.map((source, i) => (
          <li key={source.url}>
            <span className="web-num">{i + 1}</span>
            <SourceLink source={source} />
          </li>
        ))}
      </ol>
    </div>
  )
}

/** A tool call the reply is waiting on: what it is, its arguments, and your answer. */
function ApprovalCard({ approval }: { approval: ToolApproval }) {
  const [sent, setSent] = useState(false)
  const answer = (approve: boolean, always = false): void => {
    setSent(true)
    void window.twilight.respondToolApproval(approval.id, { approve, always })
  }
  return (
    <div className="tool-approval" role="dialog" aria-label={t('Allow this tool call?')} {...(approval.readOnly ? {} : asks)}>
      <div className="tool-approval-head">
        {tx('Allow <code>{tool}</code> from {server}?', { code: (s) => <code>{s}</code>, tool: approval.tool, server: approval.server })}{approval.readOnly && <span className="tw-badge">{t('read-only')}</span>}
      </div>
      <pre className="tool-approval-input">{approval.input}</pre>
      <div className="tool-approval-actions">
        <button className="tw-btn tw-btn-primary tw-btn-sm" ref={approval.readOnly ? focusUnlessTyping : undefined} disabled={sent} onClick={() => answer(true)}>
          {t('Allow once')}
        </button>
        <button className="tw-btn tw-btn-sm" disabled={sent} title={t('Run {tool} without asking from now on (Settings → Tools)', { tool: approval.tool })} onClick={() => answer(true, true)}>
          {t('Always allow {tool}', { tool: approval.tool })}
        </button>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={sent} onClick={() => answer(false)}>
          {t('Decline')}
        </button>
      </div>
    </div>
  )
}

/** The tools a finished reply used, each with what it sent and got back. */
function ToolSteps({ steps }: { steps: ToolStep[] }) {
  return (
    <div className="web-steps tool-steps">
      {steps.map((step, i) => (
        <details key={i} className={`web-step tool-step tool-${step.status}`}>
          <summary>
            <ToolIcon size={13} />
            <span className="web-what">
              {step.server ? `${step.server}: ` : ''}
              {step.tool}
            </span>
            {step.status !== 'done' && AND}
            {step.status !== 'done' && <span className="web-count">{step.status === 'declined' ? t('declined') : t('failed')}</span>}
          </summary>
          <div className="tool-io">
            <div className="tool-io-label">{t('Sent')}</div>
            <pre>{step.input}</pre>
            <div className="tool-io-label">{t('Got back')}</div>
            <pre>{step.output}</pre>
          </div>
        </details>
      ))}
    </div>
  )
}

function Pictures({ images }: { images: GeneratedImage[] }) {
  return (
    <div className="gen-images">
      {images.map((img) => (
        <figure key={img.file} className="gen-image">
          <img src={`twilight-bg://generated/${encodeURIComponent(img.file)}`} alt={img.prompt} title={img.prompt} loading="lazy" />
        </figure>
      ))}
    </div>
  )
}

/** "12s", "1m 13s": how long a reply thought. */
const thoughtFor = (ms: number): string => lasted(Math.max(1, Math.round(ms / 1000)))

// Replies whose thinking you opened, so it stays open as the reply finishes and re-renders.
const openThoughts = new Set<string>()

/**
 * The model's thinking, as a quiet section under its name: folded, while it's written too, until
 * you open it, and then it stays open.
 */
function Thoughts({ nodeId, text, live, ms, title }: { nodeId: string; text: string; live: boolean; ms?: number; title?: string }) {
  return (
    <details
      className={`thinking ${live ? 'is-live' : ''}`}
      open={openThoughts.has(nodeId) || undefined}
      onToggle={(e) => (e.currentTarget.open ? openThoughts.add(nodeId) : openThoughts.delete(nodeId))}
    >
      <summary>
        {live ? <span className="tw-spin" /> : <ChevronRight size={12} />}
        <span>{live ? title || t('Thinking') : ms ? t('Thought for {time}', { time: thoughtFor(ms) }) : t('Thoughts')}</span>
      </summary>
      <div className="thinking-body">{text}</div>
    </details>
  )
}

function StreamingBody({ nodeId }: { nodeId: string }) {
  const subscribe = (cb: () => void): (() => void) => subscribeStream(nodeId, cb)
  const text = useSyncExternalStore(subscribe, () => readStream(nodeId).text)
  const thinking = useSyncExternalStore(subscribe, () => readStream(nodeId).thinking)
  const thinks = useSyncExternalStore(subscribe, () => readStream(nodeId).thinks)
  const thought = useSyncExternalStore(subscribe, () => readStream(nodeId).thought)
  const activity = useSyncExternalStore(subscribe, () => readStream(nodeId).activity)
  const approval = useSyncExternalStore(subscribe, () => readStream(nodeId).approval)
  const pane = usePane()
  // A choices block being written stays hidden until its card can show (only when they're read).
  const fenced = useStore((s) => (s.current ? paneOf(s.current, pane).settings.choiceFenced : true))
  const titles = useStore((s) => !!s.current && paneOf(s.current, pane).settings.thinkingDisplay === 'titles')
  return (
    <>
      {thinking && <Thoughts nodeId={nodeId} text={thinking} live={!text} title={titles ? thinking.trim().split('\n').at(-1) : undefined} />}
      {activity.length > 0 && (
        <div className="web-steps">
          {activity.map((line, i) => (
            <div key={i} className="web-step">
              {!text && !approval && i === activity.length - 1 ? (
                <span className="tw-spin" />
              ) : line.startsWith('Reading') ? (
                <DocIcon size={13} />
              ) : line.startsWith('Using') || line.startsWith('Making') ? (
                <ToolIcon size={13} />
              ) : (
                <SearchIcon size={13} />
              )}
              <span className="web-what">{step(line)}</span>
            </div>
          ))}
        </div>
      )}
      {text && (
        <div className="tw-msg-body md">
          <LiveText text={extractChoices(text, false, fenced).body} />
        </div>
      )}
      {approval && <ApprovalCard key={approval.id} approval={approval} />}
      {/* A small sun rising on the horizon while the reply comes in (Extras). */}
      <div className="sun-progress" aria-hidden="true">
        <span />
      </div>
      {text || approval ? null : activity.length > 0 ? null : (
        <div className="msg-pending">
          <span className="tw-spin" /> {!thinking && !thinks ? t('Waiting for the first token') : thought ? tn('Thinking, about {n} tokens so far', thought, { one: 'Thinking, about {n} token so far' }) : t('Thinking')}
        </div>
      )}
    </>
  )
}

/** Copies the reply reflowed for a game's text boxes (see shared/gameFormat.ts). */
export function GameFormatButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      className="tw-btn tw-btn-ghost tw-btn-sm game-format-btn"
      title={t('Copy for a game: paragraphs joined with single line breaks; code and HTML blocks kept as they are (options in Settings)')}
      onClick={() => {
        void window.twilight.copyText(gameFormat(text, readGameFormat()))
        setCopied(true)
        setTimeout(() => setCopied(false), 1200)
      }}
    >
      {copied ? t('Copied') : t('Game Format')}
    </button>
  )
}

function UsageLine({ node }: { node: NodeView }) {
  const models = useStore((s) => s.models)
  useStore((s) => s.prices) // re-price when your price list changes
  const u = node.usage
  if (!u) return null
  const local = models.find((m) => m.id === node.modelId && m.providerId === node.providerId)?.local ?? false
  const cost = costOf(node.modelId, u, local)
  const prompt = u.input + u.cacheRead + u.cacheWrite
  const total = prompt + u.output
  const cachedPct = prompt ? Math.round((u.cacheRead / prompt) * 100) : 0
  // Speed of generation itself: output tokens over the time after the first token arrived.
  const genMs = u.ms - (u.ttftMs ?? 0)
  const tps = u.output > 1 && genMs > 50 ? u.output / (genMs / 1000) : null
  const detail = [
    t('Input {tokens}', { tokens: u.input }),
    t('cache read {tokens}', { tokens: u.cacheRead }),
    t('cache write {tokens}', { tokens: u.cacheWrite }),
    t('output {tokens}', { tokens: u.output }),
    took(u.ms),
    u.webSearches && tn('{n} web searches', u.webSearches, { one: '{n} web search' }),
    typeof u.costUsd === 'number' && t('cost as reported by the provider'),
    u.ttftMs && t('first token after {time}', { time: took(u.ttftMs) })
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <span className="msg-usage" title={detail}>
      {tps !== null && <>{t('{speed} tok/s', { speed: number(tps, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })} · </>}
      {cost !== null && <>{formatCost(cost)} · </>}
      {t('{tokens} tok', { tokens: formatTokens(total) })}
      {prompt > 0 && !local && <> · {t('{percent}% cached', { percent: cachedPct })}</>}
    </span>
  )
}

function AssistantMessage({ node, next, isLast }: { node: NodeView; next?: NodeView; isLast: boolean }) {
  const pane = usePane()
  const plainChoices = useStore((s) => (s.current ? paneOf(s.current, pane).settings.choiceCards && paneOf(s.current, pane).settings.choicePlain : false))
  const fencedChoices = useStore((s) => (s.current ? paneOf(s.current, pane).settings.choiceFenced : true))
  // A present_choices call carries its options as data; otherwise they're read from the text.
  const { body, choices } = node.toolChoices
    ? { body: node.text, choices: node.toolChoices }
    : extractChoices(node.text, plainChoices, fencedChoices)
  const models = useStore((s) => s.models)
  const [editing, setEditing] = useState(false)
  const fresh = useFresh(node)
  const slide = useSlideIn()
  const diffed = useDiffed(pane, node.id)
  const streaming = node.status === 'streaming'
  const blind = useContext(BlindContext)
  // The confidence heatmap stands in for the body while it's on (replies whose probabilities were kept).
  const [heatmap, setHeatmap] = useState(false)
  // Why another model wrote this reply, opened from its mark in the header.
  const [why, setWhy] = useState(false)
  // In a blind split the mark would name the models, so it waits until they are revealed.
  const fallback = blind ? undefined : node.usage?.fallback
  if (editing) {
    return (
      <div className="msg tw-msg-ai">
        <div className="tw-msg-head">{t('{model} · editing', { model: modelName(models, node.modelId) })}</div>
        <EditBox node={node} onDone={() => setEditing(false)} onBack={() => setEditing(true)} />
      </div>
    )
  }
  return (
    <div className={`msg tw-msg-ai ${fresh ? 'msg-enter' : ''} ${slide}`} data-node={node.id} style={{ containIntrinsicSize: `auto ${estimateHeight(node.text, 80)}px` }}>
      <div className="tw-msg-head">
        {blind ? t('Model {pane}', { pane: pane.toUpperCase() }) : modelName(models, node.modelId)}
        {node.usage && <span className="msg-time">· {took(node.usage.ms)}</span>}
        {node.status === 'stopped' && <span className="msg-time">· {t('stopped')}</span>}
        {fallback && (
          <button
            className="msg-fallback"
            aria-expanded={why}
            title={t('Not the model you chose: {model} was asked. Click for why.', { model: modelName(models, fallback.from) })}
            onClick={() => setWhy((w) => !w)}
          >
            <AlertIcon size={12} />
            {t('instead of {model}', { model: modelName(models, fallback.from) })}
          </button>
        )}
      </div>
      {fallback && why && <p className="msg-fallback-why">{fallbackText(fallback, (id) => modelName(models, id))}</p>}
      <EarlierPrompt createdAt={node.createdAt} />
      {streaming ? (
        <StreamingBody nodeId={node.id} />
      ) : (
        <>
          {node.thinking && <Thoughts nodeId={node.id} text={node.thinking} live={false} ms={node.usage?.thinkMs} />}
          {node.web && node.web.steps.length > 0 && <WebSteps steps={node.web.steps} />}
          {node.tools && node.tools.length > 0 && <ToolSteps steps={node.tools} />}
          {body && diffed && (
            <DiffBody pane={pane} nodeId={node.id}>
              <div className="tw-msg-body md" dangerouslySetInnerHTML={{ __html: renderMarkdown(node.id, body) }} />
            </DiffBody>
          )}
          {body && !diffed && heatmap && <ConfidenceView node={node} />}
          {body && !diffed && !heatmap && <div className="tw-msg-body md" dangerouslySetInnerHTML={{ __html: renderMarkdown(node.id, body) }} />}
          {node.images && node.images.length > 0 && <Pictures images={node.images} />}
          {node.web && node.web.cited.length > 0 && <WebSources sources={node.web.cited} />}
          {choices && (
            <ChoiceCard choices={choices} active={isLast} answer={next?.role === 'user' ? next.text : null} />
          )}
        </>
      )}
      {node.status === 'error' && (
        <div className="tw-msg-error" role="alert">
          <AlertIcon className="err-icon" />
          <div>
            <strong>{t('Request failed.')}</strong> {node.error}
          </div>
        </div>
      )}
      {/* It stopped at the max output tokens: Continue asks for the rest in a new message, so
          everything before stays cached. */}
      {!streaming && isLast && node.usage?.cutOff && (
        <div className="msg-continue">
          <span className="field-note">{t('Stopped at the max output tokens.')}</span>
          <button className="tw-btn tw-btn-sm tw-btn-primary" onClick={() => void useStore.getState().send('Continue from exactly where you stopped.', [], pane === 'b' ? 'b' : 'a')}>
            {t('Continue')}
          </button>
        </div>
      )}
      {!streaming && (
        <div className="msg-foot">
          <div className="tw-msg-actions">
            <BranchSwitcher node={node} />
            <CopyIconButton text={() => body} />
            {body && <ReadAloudButton id={node.id} text={body} />}
            <StarButton nodeId={node.id} />
            {node.usage?.confidence && pane === 'a' && (
              <button
                className="tw-btn tw-btn-ghost tw-btn-icon conf-toggle"
                aria-label={t('Confidence')}
                aria-pressed={heatmap}
                title={heatmap ? t('Back to the reply') : t('Confidence: how sure the model was of each word, and the words it nearly wrote')}
                onClick={() => setHeatmap((h) => !h)}
              >
                <PulseIcon />
              </button>
            )}
            <button
              className="tw-btn tw-btn-ghost tw-btn-icon"
              aria-label={t('Regenerate')}
              title={t('Regenerate (adds a new version)')}
              onClick={() => void useStore.getState().regenerate(node.id, pane)}
            >
              <RefreshIcon />
            </button>
            {pane === 'a' && (
              <button
                className="tw-btn tw-btn-ghost tw-btn-icon multiverse-open"
                aria-label={t('Multiverse drafts')}
                title={node.siblingCount > 1 ? t('Multiverse: every version of this reply side by side, and more at once') : t('Multiverse: write several versions at once and compare them side by side')}
                onClick={() => useStore.getState().openMultiverse(node.id, node.siblingCount < 2)}
              >
                <GridIcon />
              </button>
            )}
            <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Edit')} title={t('Edit (saves as a new version)')} onClick={() => setEditing(true)}>
              <PenIcon />
            </button>
            {body && <GameFormatButton text={body} />}
            {node.text && (
              <button
                className="tw-btn tw-btn-ghost tw-btn-icon"
                aria-label={t('Send to Writing')}
                title={t('Send to Writing (opens it as a document you can edit section by section)')}
                onClick={() => {
                  const title = useStore.getState().current?.title ?? 'From chat'
                  useStore.getState().setMode('write')
                  void useWriting.getState().fromText(title, body)
                }}
              >
                <DocIcon />
              </button>
            )}
            <button
              className="tw-btn tw-btn-ghost tw-btn-icon branch-btn"
              aria-label={t('Branch into a new chat')}
              title={t('Branch into a new chat (everything up to here; the original stays as it is)')}
              onClick={() => void useStore.getState().branchToNewChat(node.id, pane)}
            >
              <BranchIcon />
            </button>
            {pane === 'a' && (
              <button
                className="tw-btn tw-btn-ghost tw-btn-icon"
                aria-label={t('Clone into split')}
                title={t('Clone into split (Ctrl+Shift+S)')}
                onClick={() => void useStore.getState().cloneIntoSplit(node.id)}
              >
                <SplitIcon />
              </button>
            )}
            <DeleteButton node={node} />
          </div>
          {!blind && <UsageLine node={node} />}
        </div>
      )}
    </div>
  )
}

export const Message = memo(
  function Message({ node, next, isLast = false }: { node: NodeView; next?: NodeView; isLast?: boolean }) {
    if (node.compaction) return <CompactionMarker node={node} />
    return node.role === 'user' ? <UserMessage node={node} waiting={isLast} /> : <AssistantMessage node={node} next={next} isLast={isLast} />
  },
  (a, b) => sameNode(a.node, b.node) && a.isLast === b.isLast && a.next?.id === b.next?.id && a.next?.text === b.next?.text
)

/**
 * Whether two views of a message show the same thing. Every update to a chat brings every message
 * as a fresh object, so the parts that are objects themselves (usage, tool steps, pictures) are
 * compared by what they hold: otherwise each update would redraw the whole chat.
 */
function sameNode(a: NodeView, b: NodeView): boolean {
  if (a === b) return true
  const x = a as unknown as Record<string, unknown>
  const y = b as unknown as Record<string, unknown>
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
    if (x[k] === y[k]) continue
    if (typeof x[k] !== 'object' || typeof y[k] !== 'object' || JSON.stringify(x[k]) !== JSON.stringify(y[k])) return false
  }
  return true
}
