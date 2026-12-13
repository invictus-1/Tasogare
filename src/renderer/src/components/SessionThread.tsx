import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { renderMarkdownLive } from '../markdown'
import { useSpot } from '../spots'
import { useStore } from '../store'
import { toggleBookmark, nextBookmark, useBookmarks } from '../bookmarks'
import { ReadAloudButton } from './Dictate'
import { StarIcon } from './Icons'
import { LiveText } from './LiveText'
import { CopyIconButton, GameFormatButton } from './Message'
import { EmptySky } from './Sky'
import { ScrollParticles } from './Thread'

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
    const el = scroller.current?.querySelector<HTMLElement>(`[data-node="${flash}"]`)
    if (!el) return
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
export function SessionTools({ session, id, text }: { session: string; id?: string; text: string }) {
  const starred = useBookmarks(session).includes(id ?? '')
  return (
    <span className="tw-msg-actions session-tools">
      <CopyIconButton text={() => text} />
      {id && <ReadAloudButton id={id} text={text} />}
      {id && (
        <button
          className={`tw-btn tw-btn-ghost tw-btn-icon star-btn ${starred ? 'is-on' : ''}`}
          aria-label={starred ? 'Remove the bookmark' : 'Bookmark this'}
          aria-pressed={starred}
          title={starred ? 'Bookmarked: click to remove' : 'Bookmark this, to jump back to it from the header'}
          onClick={() => void toggleBookmark(id, session)}
        >
          <StarIcon />
        </button>
      )}
      <GameFormatButton text={text} />
    </span>
  )
}

/** Goes through the session's bookmarks, from its header. */
export function SessionBookmarks({ session, ids }: { session: string; ids: (string | undefined)[] }) {
  const marks = useBookmarks(session)
  const here = ids.filter((id): id is string => !!id && marks.includes(id))
  if (!here.length) return null
  return (
    <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag bookmark-jump" title="Go to the next bookmark" onClick={() => nextBookmark(here)}>
      <StarIcon />
      {here.length}
    </button>
  )
}
