import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { CodeEntry } from '@shared/code'
import { formatCost, formatTokens } from '@shared/pricing'
import { renderMarkdownLive } from '../markdown'
import { useSpot } from '../spots'
import { useStore } from '../store'
import { toggleBookmark, nextBookmark, useBookmarks } from '../bookmarks'
import { ColumnEdges } from './ColumnEdges'
import { ReadAloudButton } from './Dictate'
import { StarIcon } from './Icons'
import { LiveText } from './LiveText'
import { CopyIconButton, GameFormatButton } from './Message'
import { EmptySky } from './Sky'
import { ScrollParticles } from './Thread'
import { t } from '@/words'

// What a Code or Story session shares with a chat: the sky at its top, the same type and colours,
// the particles as you scroll, opening where you left it, and text you can select while it streams.

/**
 * The page of a session. It follows what is being written while you are at its end; scroll up, or
 * select something, and it stays where you are. `jump` brings it back: your own message, or a
 * question for you.
 */
export function SessionThread({ id, grows, jump, running, top, children }: { id: string; /** Changes with everything added to the page. */ grows: string; jump: string; running: boolean; top?: ReactNode; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)
  const selecting = useRef(false)
  useSpot(`code:${id}`, scroller, content, atEnd)
  const jumped = useRef(jump)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    if (jumped.current !== jump) {
      jumped.current = jump
      atEnd.current = true
    }
    if (!atEnd.current) return
    const sel = document.getSelection()
    if (running && (selecting.current || (sel && !sel.isCollapsed && el.contains(sel.anchorNode)))) return
    el.scrollTop = el.scrollHeight
  }, [grows, jump, running])

  // The bookmark button in the header brings a starred section to the middle and lights it up.
  const flash = useStore((s) => s.flash)
  useEffect(() => {
    if (!flash) return
    const el = scroller.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(flash)}"]`)
    if (!el) return
    scroller.current?.dispatchEvent(new Event('twilight-jump'))
    atEnd.current = false
    el.scrollIntoView({ block: 'center' })
    el.classList.remove('msg-flash')
    void el.offsetWidth
    el.classList.add('msg-flash')
    useStore.setState({ flash: null })
  }, [flash])

  return (
    <div className="thread-wrap">
      <div
        className="thread-scroll code-scroll"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
        }}
        onPointerDown={() => {
          selecting.current = true
          const up = (): void => {
            selecting.current = false
            window.removeEventListener('pointerup', up)
            window.removeEventListener('pointercancel', up)
          }
          window.addEventListener('pointerup', up)
          window.addEventListener('pointercancel', up)
        }}
      >
        <div className="thread-top code-top">
          <EmptySky session />
          {top}
        </div>
        <div className="thread code-thread" ref={content}>
          {children}
          {running && (
            <div className="sun-progress" aria-hidden="true">
              <span />
            </div>
          )}
        </div>
      </div>
      <ScrollParticles scroller={scroller} />
      <ColumnEdges scroller={scroller} atEnd={atEnd} />
    </div>
  )
}

/** A reply's words: drawn block by block while they come in, and as one piece once they're done. */
export function SessionText({ text, live, className }: { text: string; live: boolean; className: string }) {
  const html = useMemo(() => (live ? '' : renderMarkdownLive(text)), [text, live])
  return live ? (
    <div className={className}>
      <LiveText text={text} />
    </div>
  ) : (
    <div className={className} dangerouslySetInnerHTML={{ __html: html }} />
  )
}

/** Whether a message has only just been sent or begun, so it eases in as a chat's does. */
export const useNew = (at: number | undefined): string => useState(() => (at && Date.now() - at < 4000 ? 'msg-enter' : ''))[0]

/** What can be done with a finished reply or section, as under a chat's. */
export function SessionTools({ session, id, text, used }: { session: string; id?: string; text: string; used?: string }) {
  const starred = useBookmarks(session).includes(id ?? '')
  return (
    <span className="tw-msg-actions session-tools">
      <CopyIconButton text={() => text} />
      {id && <ReadAloudButton id={id} text={text} />}
      {id && (
        <button
          className={`tw-btn tw-btn-ghost tw-btn-icon star-btn ${starred ? 'is-on' : ''}`}
          aria-label={starred ? t('Remove the bookmark') : t('Bookmark this')}
          aria-pressed={starred}
          title={starred ? t('Bookmarked: click to remove') : t('Bookmark this, to jump back to it from the header')}
          onClick={() => void toggleBookmark(id, session)}
        >
          <StarIcon />
        </button>
      )}
      <GameFormatButton text={text} />
      {used && <Used words={used} />}
    </span>
  )
}

/**
 * What the reply to a message of yours used, for the entry that ends it: what is shown, and after a
 * line break the whole of it. As text, so a reply isn't drawn again when nothing about it changed.
 */
export function usedAfter(entries: CodeEntry[], i: number): string | undefined {
  if (entries[i].kind === 'note' || entries[i].kind === 'user') return undefined
  for (let n = i + 1; n < entries.length && entries[n].kind !== 'user'; n++) if (entries[n].kind !== 'note') return undefined
  let n = i
  while (n >= 0 && entries[n].kind !== 'user') n--
  const yours = entries[n]
  if (yours?.kind !== 'user' || !yours.used) return undefined
  const { input, cacheRead, output, cost, paid } = yours.used
  const prompt = input + cacheRead
  const short = [cost !== null && formatCost(cost), t('{tokens} tok', { tokens: formatTokens(prompt + output) }), prompt > 0 && paid !== 'pc' && t('{percent}% cached', { percent: Math.round((cacheRead / prompt) * 100) })].filter(Boolean).join(' · ')
  const why = paid === 'plan' ? t('Your plan covers it, so it has no price of its own.') : paid === 'pc' ? t('It ran on this PC, so it cost nothing.') : cost === null ? t("What it cost isn't known: the model has no price here (you can set one in Settings, Prices), or it was stopped early.") : ''
  return t('{short}\nEverything the model did for this message: input {input} · read from the cache {cacheRead} · output {output}. {why}', { short, input, cacheRead, output, why }).trim()
}

export function Used({ words }: { words: string }) {
  const [short, whole] = words.split('\n')
  return (
    <span className="msg-usage turn-use" title={whole}>
      {short}
    </span>
  )
}

/** The same on a line of its own, where what ends a reply isn't words (a section, a command). */
export function UsedLine({ entries, at }: { entries: CodeEntry[]; at: number }) {
  const words = usedAfter(entries, at)
  return words ? (
    <div className="turn-use-line">
      <Used words={words} />
    </div>
  ) : null
}

/** Goes through the session's bookmarks, from its header. */
export function SessionBookmarks({ session, ids }: { session: string; ids: (string | undefined)[] }) {
  const marks = useBookmarks(session)
  const here = ids.filter((id): id is string => !!id && marks.includes(id))
  if (!here.length) return null
  return (
    <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag bookmark-jump" title={t('Go to the next bookmark')} onClick={() => nextBookmark(here)}>
      <StarIcon />
      {here.length}
    </button>
  )
}
