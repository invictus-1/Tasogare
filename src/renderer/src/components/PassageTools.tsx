import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { locatePassage } from '@shared/passage'
import { usePane } from '../pane'
import { optionsFor, paneOf, useStore } from '../store'
import { CloseIcon, PenIcon, SpeechIcon } from './Icons'
import { sentences, t } from '@/words'

// Quick asks, in the editor's spirit; anything else goes in the box. The model gets them in English, whatever the language.
const QUICK: { label: string; ask: string }[] = [
  { label: t('Rewrite'), ask: 'Rewrite this passage: the same events and meaning, in fresher, stronger prose.' },
  { label: t('Tighten'), ask: 'Tighten this passage: cut filler and repetition, keep every beat.' },
  { label: t('Expand'), ask: 'Expand this passage: more sensory detail, interiority and dialogue, the same events and voice.' }
]

const CONTEXT_KEY = 'twilight.passageWithChat'
const readWithChat = (): boolean => {
  try {
    return localStorage.getItem(CONTEXT_KEY) !== 'off'
  } catch {
    return true
  }
}

// When each thread last sent its whole chat for a passage: that reads the cache too, which keeps it alive.
const lastSent = new Map<string, number>()

/**
 * Why sending the whole chat would pay full price for it, when it would: the provider's side of the
 * cache. Claude keeps a chat cached for five minutes (or an hour) after it was last read, and not at
 * all with caching off. Null while the cache should still be there, and for servers that keep their own.
 */
function cacheLapse(key: string): string | null {
  const { current, models, providers } = useStore.getState()
  if (!current) return null
  const [, pane] = key.split('\n') as [string, 'a' | 'b']
  const { path, settings } = paneOf(current, pane)
  if (!optionsFor(models, providers, settings.providerId, settings.modelId).caching) return null
  if (!settings.caching) return t('Prompt caching is off for this chat, so the whole chat is sent at full price.')
  const last = Math.max(path.at(-1)?.createdAt ?? 0, lastSent.get(key) ?? 0)
  const hour = settings.cacheTtl === '1h'
  if (!last || Date.now() - last < (hour ? 60 : 5) * 60_000) return null
  return hour
    ? t("This chat's cache has lapsed: the provider keeps it for an hour after the last reply, so the whole chat is sent at full price this once.")
    : t("This chat's cache has lapsed: the provider keeps it for 5 minutes after the last reply, so the whole chat is sent at full price this once.")
}

type Picked = { nodeId: string; source: string; start: number; end: number; top: number; left: number }
type Spot = { top: number; left: number }

/** A spot that keeps a box of this size inside the window, 16px from every edge. */
const inWindow = (top: number, left: number, width: number, height: number): Spot => ({
  top: Math.max(16, Math.min(top, window.innerHeight - height - 16)),
  left: Math.max(16, Math.min(left, window.innerWidth - width - 16))
})

/**
 * Select text in a finished reply and a small toolbar offers to change it: Rewrite (plain, or with
 * a note on what you want from it), Tighten, Expand, or anything you ask. The model sees the
 * passage (and, unless you switch it off, the whole chat, read from its cache); a request can be
 * stopped; the change shows before and after, in a panel that stays inside the window and can be
 * dragged by its top, and Accept saves the reply with it as a new version, the original one ‹ › away.
 */
export function PassageTools({ scroller }: { scroller: React.RefObject<HTMLDivElement | null> }) {
  const pane = usePane()
  const [picked, setPicked] = useState<Picked | null>(null)
  const [ask, setAsk] = useState('')
  // The box for asking opens only when you click Ask (or the pen beside Rewrite), as in the editor.
  const [asking, setAsking] = useState<'ask' | 'note' | null>(null)
  const [withChat, setWithChat] = useState(readWithChat)
  // What the change on show was made from, for its heading.
  const [usedChat, setUsedChat] = useState(withChat)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Where it sits once kept inside the window or dragged; until then, under the selection.
  const [spot, setSpot] = useState<Spot | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  // Each run's number: a stopped or replaced run's answer is let go when it arrives.
  const runs = useRef(0)

  // A selection inside one finished reply of this thread opens it; one elsewhere closes it.
  useEffect(() => {
    const up = (e: MouseEvent): void => {
      if (bar.current?.contains(e.target as Node)) return
      requestAnimationFrame(() => {
        const sel = document.getSelection()
        const el = scroller.current
        if (!sel || sel.isCollapsed || !el || !el.contains(sel.anchorNode)) {
          if (!busy && !result) setPicked(null)
          return
        }
        if (busy || result !== null) return
        const reply = (sel.anchorNode as Node).parentElement?.closest<HTMLElement>('.tw-msg-ai[data-node]')
        const end = (sel.focusNode as Node).parentElement?.closest<HTMLElement>('.tw-msg-ai[data-node]')
        if (!reply || reply !== end || !reply.querySelector('.tw-msg-body')?.contains(sel.anchorNode)) return
        const current = useStore.getState().current
        const node = current ? paneOf(current, pane).path.find((n) => n.id === reply.dataset.node) : undefined
        if (!node || node.status !== 'done' || node.compaction) return
        const span = locatePassage(node.text, sel.toString())
        const rect = sel.getRangeAt(0).getBoundingClientRect()
        setError(span ? null : t("That passage couldn't be matched in the reply's text. Try selecting within one paragraph."))
        setSpot(null)
        setPicked({ nodeId: node.id, source: node.text, start: span?.start ?? 0, end: span?.end ?? 0, top: rect.bottom + 8, left: rect.left })
      })
    }
    document.addEventListener('mouseup', up)
    return () => document.removeEventListener('mouseup', up)
  }, [scroller, pane, busy, result])

  // Scrolling moves the passage away from the toolbar; while nothing is running, it closes.
  useEffect(() => {
    const el = scroller.current
    if (!picked || !el) return
    const away = (): void => void (!busy && !result && setPicked(null))
    el.addEventListener('scroll', away, { passive: true, once: true })
    return () => el.removeEventListener('scroll', away)
  }, [picked, busy, result, scroller])

  // Kept inside the window as it changes (Working, the box for asking, before and after: measured
  // as each is drawn, before it shows) and as the window does.
  useLayoutEffect(() => {
    const el = bar.current
    if (!picked || !el) return
    const fit = (): void => {
      const r = el.getBoundingClientRect()
      const next = inWindow(r.top, r.left, r.width, r.height)
      if (Math.abs(next.top - r.top) > 0.5 || Math.abs(next.left - r.left) > 0.5) setSpot(next)
    }
    fit()
    const watch = new ResizeObserver(fit)
    watch.observe(el)
    window.addEventListener('resize', fit)
    return () => {
      watch.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [picked, busy, asking, result, error])

  const close = (): void => {
    // Closing while it works stops the request too.
    if (busy) stop()
    setPicked(null)
    setResult(null)
    setError(null)
    setAsk('')
    setAsking(null)
  }

  // Esc closes it, from anywhere (the box for asking takes the first Esc to clear itself).
  useEffect(() => {
    if (!picked) return
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      close()
    }
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  })

  if (!picked) return null
  const passage = picked.source.slice(picked.start, picked.end)
  const run = async (instruction: string): Promise<void> => {
    const id = useStore.getState().current?.id
    if (!id || !instruction.trim() || !passage) return
    const mine = ++runs.current
    if (withChat) lastSent.set(`${id}\n${pane}`, Date.now())
    setUsedChat(withChat)
    setBusy(true)
    setError(null)
    try {
      const text = await window.twilight.editPassage(id, picked.nodeId, passage, instruction, withChat, pane)
      if (mine === runs.current) setResult(text)
    } catch (err) {
      if (mine === runs.current) setError(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))
    } finally {
      if (mine === runs.current) setBusy(false)
    }
  }
  function stop(): void {
    const id = useStore.getState().current?.id
    runs.current++
    setBusy(false)
    if (id) void window.twilight.stopPassage(id, pane)
  }
  const accept = (): void => {
    if (result === null) return
    // Refused (a reply is still being written): the new passage stays here to accept again.
    void useStore
      .getState()
      .editMessage(picked.nodeId, picked.source.slice(0, picked.start) + result + picked.source.slice(picked.end), pane, false)
      .then((taken) => taken && close())
  }
  // Dragged by its top row: it follows the pointer, inside the window.
  const drag = (e: React.PointerEvent): void => {
    const el = bar.current
    if (!el || e.button !== 0 || (e.target as HTMLElement).closest('button, input')) return
    e.preventDefault()
    const r = el.getBoundingClientRect()
    const dx = e.clientX - r.left
    const dy = e.clientY - r.top
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      // A pointer that isn't down any more: it follows while it stays over the panel.
    }
    const move = (ev: PointerEvent): void => setSpot(inWindow(ev.clientY - dy, ev.clientX - dx, r.width, el.offsetHeight))
    const done = (): void => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', done)
      el.removeEventListener('pointercancel', done)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', done)
    el.addEventListener('pointercancel', done)
  }
  const rewrite = QUICK[0]
  const lapse = withChat ? cacheLapse(`${useStore.getState().current?.id}\n${pane}`) : null
  const at = spot ?? { top: picked.top, left: picked.left }

  // Drawn on the page itself: the chat's area keeps its opening animation's end, which makes
  // "fixed" count from that area rather than the window, so it would sit off by the rail's width.
  return createPortal(
    <div className={`passage-tools ${result === null ? 'is-bar' : ''}`} ref={bar} style={{ top: at.top, left: at.left }} role="dialog" aria-label={t('Change this passage')}>
      {result === null ? (
        busy ? (
          <>
            <span className="passage-working field-note">
              <span className="tw-spin" /> {t('Working…')}
            </span>
            <button className="tw-btn tw-btn-ghost tw-btn-sm passage-stop" onClick={stop}>
              {t('Stop')}
            </button>
          </>
        ) : asking ? (
          <form
            className="seltool-ask"
            onSubmit={(e) => {
              e.preventDefault()
              if (asking === 'ask') void run(ask)
              // An empty note is a plain rewrite.
              else void run(ask.trim() ? `${rewrite.ask}\nWhat I want from the rewrite: ${ask.trim()}` : rewrite.ask)
            }}
          >
            <input
              className="passage-ask"
              autoFocus
              placeholder={asking === 'ask' ? t('What should change? Enter to run') : t('Why rewrite it? Enter to run, or leave it empty')}
              value={ask}
              disabled={!passage}
              onChange={(e) => setAsk(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return
                e.preventDefault()
                e.stopPropagation()
                if (ask) setAsk('')
                else setAsking(null)
              }}
            />
          </form>
        ) : (
          <>
            <button className="tw-btn tw-btn-ghost tw-btn-sm tw-ask" disabled={!passage} onClick={() => setAsking('ask')}>
              {t('Ask')}
            </button>
            <span className="tw-sep" />
            {QUICK.map((q) => (
              <span key={q.label} className="passage-quick">
                <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={!passage} onClick={() => void run(q.ask)}>
                  {q.label}
                </button>
                {q === rewrite && (
                  <button
                    className="tw-btn tw-btn-ghost tw-btn-icon passage-note"
                    disabled={!passage}
                    aria-label={t('Rewrite with a note')}
                    title={t('Rewrite with a note on what you want from it')}
                    onClick={() => {
                      setAsk('')
                      setAsking('note')
                    }}
                  >
                    <PenIcon size={13} />
                  </button>
                )}
              </span>
            ))}
            <span className="tw-sep" />
            {/* Says what the model will see, in words, and switches it. */}
            <button
              className="tw-btn tw-btn-ghost tw-btn-sm passage-context"
              aria-pressed={withChat}
              title={
                !withChat
                  ? t('The model sees the passage alone. Click to send the whole chat with it.')
                  : lapse
                    ? sentences(lapse, t('Click to send the passage alone.'))
                    : t("The model sees the whole chat, read from its cache (the request isn't added to the chat). Click to send the passage alone.")
              }
              onClick={() => {
                setWithChat(!withChat)
                try {
                  localStorage.setItem(CONTEXT_KEY, withChat ? 'off' : 'on')
                } catch {
                  // Storage unavailable: the choice holds while the app is open.
                }
              }}
            >
              <SpeechIcon size={13} />
              {withChat ? t('Whole chat') : t('Passage only')}
              {/* A small mark, no words: the cache this would read has lapsed (the title says why). */}
              {lapse && <span className="passage-lapsed" aria-hidden="true" />}
            </button>
          </>
        )
      ) : (
        <>
          <div className="passage-head" onPointerDown={drag} title={t('Drag to move')}>
            <span className="field-note">{usedChat ? t('Before and after · with the whole chat') : t('Before and after · from the passage alone')}</span>
            <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Close (Esc)')} title={t('Close (Esc)')} onClick={close}>
              <CloseIcon size={14} />
            </button>
          </div>
          <div className="passage-compare">
            <div className="passage-old">{passage}</div>
            <div className="passage-new">{result}</div>
          </div>
          <div className="passage-row">
            <button className="tw-btn tw-btn-sm tw-btn-primary" onClick={accept} title={t('Saved as a new version of the reply; the original stays one ‹ › away')}>
              {t('Accept')}
            </button>
            <button className="tw-btn tw-btn-sm" onClick={() => setResult(null)}>
              {t('Try another')}
            </button>
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={close}>
              {t('Discard')}
            </button>
          </div>
        </>
      )}
      {error && <p className="passage-error">{error}</p>}
    </div>,
    document.body
  )
}
