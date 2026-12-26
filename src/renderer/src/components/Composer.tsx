import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { formatBytes } from '@shared/attachments'
import { costOf, formatCost, formatTokens } from '@shared/pricing'
import type { Attachment, SendTarget } from '@shared/types'
import { useAttached, type Attached } from '../attachedFiles'
import { useStore } from '../store'
import { chatBox, draftOf, NEW_CHAT, noChatYet, nowIn, onDrafts, setDraft, takeShared } from '../sessionDrafts'
import { together } from '../typed'
import { CloseIcon, DocIcon, PaperclipIcon, SendIcon, SlidersIcon, StopIcon } from './Icons'
import { DocPicker } from './DocPicker'
import { ModelPicker } from './ModelPicker'
import { useCompacting } from './Compaction'
import { DictateButton } from './Dictate'
import { PromptPicker } from './PromptPicker'
import { Hint, ToolsMenu } from './ToolsMenu'
import { AND, t, tn } from '@/words'

const MAX_LINES = 12
const LINE = 22

const TARGETS: { value: SendTarget; label: string; hint: string }[] = [
  { value: 'a', label: 'A', hint: 'Alt+1' },
  { value: 'b', label: 'B', hint: 'Alt+2' },
  { value: 'both', label: t('Both'), hint: 'Alt+3' }
]

const PLACEHOLDER: Record<SendTarget, string> = { a: t('Message A'), b: t('Message B'), both: t('Message both panes') }

/** Below this many tokens a message isn't worth a word about its size. */
const BIG_SEND = 8000

/**
 * What a big message costs to send, before you send it: its tokens (about four characters each)
 * and, with a price for the model, what they cost going in. With the cache on they're written to
 * it once (at the cache-write price) and read cheaply after.
 */
function SendSize({ text, attachments }: { text: string; attachments: Attachment[] }) {
  const settings = useStore((s) => s.current?.settings ?? s.defaults)
  const models = useStore((s) => s.models)
  const tokens = Math.round((text.length + attachments.reduce((n, a) => n + a.text.length, 0)) / 4)
  if (!settings || tokens < BIG_SEND) return null
  const local = models.find((m) => m.id === settings.modelId && m.providerId === settings.providerId)?.local ?? false
  const usage = { input: settings.caching ? 0 : tokens, cacheWrite: settings.caching ? tokens : 0, cacheRead: 0, output: 0, ms: 0, cacheTtl: settings.cacheTtl }
  const cost = local ? null : costOf(settings.modelId, usage, false)
  return (
    <div className="send-size" title={t("An estimate from the length of what's in the box and attached; the model counts exactly")}>
      {t('~{tokens} tokens to send', { tokens: formatTokens(tokens) })}
      {cost !== null && <> · {settings.caching ? t('about {cost} the first time, then cached', { cost: formatCost(cost) }) : t('about {cost}', { cost: formatCost(cost) })}</>}
    </div>
  )
}

/** What is attached and not sent yet, each with a way to take it out again. */
export function AttachChips({ files, onRemove }: { files: Attachment[]; onRemove: (index: number) => void }) {
  if (!files.length) return null
  return (
    <div className="tw-attach">
      {files.map((a, i) => (
        <span
          key={`${a.name}-${i}`}
          className={`tw-badge attach-chip ${a.kind === 'image' ? 'attach-image' : ''}`}
          title={a.kind === 'image' ? t('Sent as an image') : a.kind === 'pdf' ? t('Sent as a PDF: pages are read as text and images') : tn('{n} characters, sent in full', a.text.length, { one: '{n} character, sent in full' })}
        >
          {a.kind === 'image' && a.data ? (
            <img className="attach-thumb" src={`data:${a.mediaType};base64,${a.data}`} alt="" />
          ) : a.kind === 'pdf' ? (
            <DocIcon size={13} />
          ) : (
            <PaperclipIcon size={13} />
          )}
          {a.name}
          {AND}
          <span className="attach-size">{chipSize(a)}</span>
          <button className="attach-remove" aria-label={t('Remove {name}', { name: a.name })} onClick={() => onRemove(i)}>
            <CloseIcon size={11} />
          </button>
        </span>
      ))}
    </div>
  )
}

/** Files that couldn't be kept for later, and trying again. */
export function NotKept({ attached, busy }: { attached: Attached; busy: boolean }) {
  if (!attached.failed.length) return null
  return (
    <div className="attachment-retry" role="status">
      <div>{t('Not saved · {names}', { names: attached.failed.join(', ') })}</div>
      <details><summary>{t('Last saved · {count}', { count: attached.lastSaved.length })}</summary>{attached.lastSaved.join(', ') || t('No attachments saved yet.')}</details>
      <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={busy} onClick={attached.retry}>{t('Retry failed attachments')}</button>
    </div>
  )
}

const chipSize = (a: Attachment): string => (a.data ? formatBytes(Math.floor((a.data.length * 3) / 4)) : `~${formatTokens(Math.round(a.text.length / 4))}`)

/** A chat's message box. What you've typed and attached stays with its chat until you send or remove it (sessionDrafts.ts). */
export function Composer() {
  const currentId = useStore((s) => s.current?.id)
  const box = chatBox(currentId)
  const text = useSyncExternalStore(onDrafts, () => draftOf(box))
  const attached = useAttached(box)
  const attachments = attached.files
  const onScreen = useRef(box)
  // Not while Tasogare is still opening the last chat: the words would go into no chat's box.
  const ready = useStore((s) => !!s.current || (!!s.defaults && !s.conversations.length && !s.sky))
  useLayoutEffect(() => {
    onScreen.current = box
    if (box === NEW_CHAT) noChatYet()
    if (ready) takeShared(box)
  }, [box, ready])
  const [dragging, setDragging] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const split = useStore((s) => !!s.current?.split)
  const target = useStore((s) => (s.current?.split ? s.target : 'a'))
  const streaming = useStore((s) => {
    const c = s.current
    if (!c) return false
    const a = c.path.at(-1)?.status === 'streaming'
    const b = c.split?.path.at(-1)?.status === 'streaming'
    return target === 'a' ? a : target === 'b' ? b : a || b
  })
  const send = useStore((s) => s.send)
  const stop = useStore((s) => s.stop)
  // A chat being compacted takes nothing new until its summary is in; what you've typed waits here.
  const compacting = useCompacting(currentId)
  const choiceCards = useStore((s) => s.current?.settings.choiceCards ?? false)
  const pendingA = useStore((s) => s.current?.settings.pendingInstruction ?? '')
  const pendingB = useStore((s) => s.current?.split?.settings.pendingInstruction ?? '')
  const pending = (target === 'b' ? pendingB : target === 'both' ? pendingA || pendingB : pendingA).trim()

  // Grow with the text up to MAX_LINES, then scroll. How much it has grown is told to the window
  // (--composer-grow), so over a new chat's sky the box rises over the sky's foot rather than
  // shrinking the sky, which would rescale the whole scene with every new line.
  const baseHeight = useRef(0)
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    const height = Math.min(el.scrollHeight, MAX_LINES * LINE + 8)
    el.style.height = `${height}px`
    if (!text) baseHeight.current = height
    el.closest('main')?.style.setProperty('--composer-grow', `${Math.max(0, height - (baseHeight.current || height))}px`)
  }, [text, box])

  useLayoutEffect(() => area.current?.focus(), [box])

  const submit = (): void => {
    const value = text.trim()
    if ((!value && attachments.length === 0) || streaming || compacting) return
    setDraft(box, '')
    if (attachments.length) attached.set([])
    // Refused (a reply is still being written, say): back in its chat's box, in front of what you've typed since.
    void send(value, attachments).then((sent) => {
      if (sent) return
      const to = nowIn(box)
      setDraft(to, together(text, draftOf(to)))
      attached.back(attachments)
    })
  }

  /** Puts a saved prompt where the caret is (over any selection), for you to send or change. */
  const insert = (snippet: string): void => {
    // Dictated words come seconds after the button: you may have typed on, or gone to another chat.
    const to = nowIn(box)
    const el = onScreen.current === to ? area.current : null
    const now = draftOf(to)
    const start = el?.selectionStart ?? now.length
    const end = el?.selectionEnd ?? now.length
    // A prompt put after (or before) words you typed keeps a space between them.
    const before = now.slice(0, start)
    const after = now.slice(end)
    const piece = `${before && !/\s$/.test(before) ? ' ' : ''}${snippet}${after && !/^\s/.test(after) ? ' ' : ''}`
    setDraft(to, before + piece + after)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + piece.length, start + piece.length)
    })
  }

  const addFiles = async (files: File[]): Promise<void> => {
    await attached.add(files)
    area.current?.focus()
  }

  const attach = async (): Promise<void> => {
    await attached.pick()
    area.current?.focus()
  }

  return (
    <div className={`composer-wrap ${split ? 'composer-split' : ''}`}>
      <div
        className={`tw-composer ${dragging ? 'tw-composer-drop' : ''}`}
        onDragOver={(e) => {
          if (![...e.dataTransfer.types].includes('Files')) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setDragging(true)
        }}
        onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
        onDrop={(e) => {
          if (!e.dataTransfer.files.length) return
          e.preventDefault()
          setDragging(false)
          void addFiles([...e.dataTransfer.files])
        }}
      >
        {dragging && <div className="drop-hint">{t('Drop to attach: text, images and PDFs')}</div>}
        {pending && (
          <div className="pending-chip" title={pending}>
            <SlidersIcon size={13} />
            <span>{t('Instruction change goes with this message: {instruction}', { instruction: pending })}</span>
            <button
              className="attach-remove"
              aria-label={t('Drop the instruction change')}
              onClick={() => {
                const s = useStore.getState()
                if (target !== 'b') void s.updateSettings({ pendingInstruction: '' }, 'a')
                if (target !== 'a' && split) void s.updateSettings({ pendingInstruction: '' }, 'b')
              }}
            >
              <CloseIcon size={11} />
            </button>
          </div>
        )}
        <SendSize text={text} attachments={attachments} />
        <NotKept attached={attached} busy={streaming} />
        <AttachChips files={attachments} onRemove={(i) => attached.set(attachments.filter((_, j) => j !== i))} />
        {/* A box of its own for each chat, so Ctrl+Z never brings back words written in another. */}
        <textarea
          key={box}
          ref={area}
          rows={split ? 1 : 2}
          value={text}
          placeholder={split ? PLACEHOLDER[target] : t('Ask anything')}
          onChange={(e) => setDraft(box, e.target.value)}
          onPaste={(e) => {
            const files = [...e.clipboardData.files]
            if (!files.length) return
            e.preventDefault()
            void addFiles(files)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <div className="tw-composer-bar">
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Attach files')} title={t('Attach files: text, images or PDFs (or drop them here, or paste a screenshot)')} onClick={() => void attach()}>
            <PaperclipIcon />
          </button>
          <DocPicker
            onPick={(a) => {
              attached.more([a])
              area.current?.focus()
            }}
          />
          <PromptPicker onInsert={insert} />
          {currentId && <ToolsMenu />}
          {currentId && (
            <Hint
              title={choiceCards ? t('Choice cards: on') : t('Choice cards: off')}
              text={t("When the story reaches a decision, the model's options become a card you can click, edit, or answer in your own words. How the options arrive (a tool call, a choices block, or plain numbered text) is set in Tools.")}
            >
              <button
                className="tw-btn tw-btn-ghost tw-btn-sm tw-toggle"
                aria-pressed={choiceCards}
                aria-label={t('Choice cards')}
                onClick={() => {
                  const s = useStore.getState()
                  void s.updateSettings({ choiceCards: !choiceCards }, 'a')
                  if (split) void s.updateSettings({ choiceCards: !choiceCards }, 'b')
                }}
              >
                {t('Choices')}
              </button>
            </Hint>
          )}
          {split && (
            <div className="tw-seg" role="group" aria-label={t('Send to')}>
              {TARGETS.map((one) => (
                <button
                  key={one.value}
                  className={one.value === 'a' ? 'tw-seg-a' : one.value === 'b' ? 'tw-seg-b' : undefined}
                  aria-pressed={target === one.value}
                  title={one.value === 'both' ? t('Send to Both ({keys})', { keys: one.hint }) : t('Send to {pane} ({keys})', { pane: one.label, keys: one.hint })}
                  onClick={() => useStore.getState().setTarget(one.value)}
                >
                  {one.label}
                </button>
              ))}
            </div>
          )}
          {/* What sends goes to the end of the last line together, so a full bar never pushes it out. */}
          <span className="composer-end">
            {!streaming && <DictateButton onText={insert} />}
            {!split && <ModelPicker />}
            {streaming ? (
              <button className="tw-send" aria-label={t('Stop (Esc)')} title={t('Stop (Esc)')} onClick={() => void stop(target)}>
                <StopIcon />
              </button>
            ) : (
              <button
                className="tw-send"
                aria-label={t('Send (Enter)')}
                title={t('Send (Enter)')}
                disabled={!text.trim() && attachments.length === 0}
                onClick={submit}
              >
                <SendIcon />
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  )
}
