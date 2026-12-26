import { useEffect, useRef, useState } from 'react'
import type { SearchHit, SearchResults, Snippet } from '@shared/types'
import { modal, optionId, searches } from '../focus'
import { useStore } from '../store'
import { useWriting } from '../writingStore'
import { Keys } from './CommandMenu'
import { CloseIcon, DocIcon, SearchIcon, SpeechIcon } from './Icons'
import { date, number, said, t, tn } from '@/words'

function Snip({ s }: { s: Snippet }) {
  return (
    <span className="search-snippet">
      {s.before}
      {s.match && <mark>{s.match}</mark>}
      {s.after}
    </span>
  )
}

const when = (at: number): string => {
  const d = new Date(at)
  return d.toDateString() === new Date().toDateString()
    ? date(d, { hour: 'numeric', minute: '2-digit' })
    : date(d, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

const keyOf = (hit: SearchHit | undefined): string | undefined => (hit?.kind === 'chat' ? hit.nodeId : hit?.path)

/**
 * Ctrl+Shift+F: every chat message and document at once. Results come as you type; arrows move
 * between them and Enter opens one at the match.
 */
export function SearchPanel() {
  const initial = useStore((s) => s.searchQuery)
  const [query, setQuery] = useState(initial)
  const [results, setResults] = useState<SearchResults | null>(null)
  const [active, setActive] = useState(0)
  const [scope, setScope] = useState<'all' | 'chats' | 'docs'>('all')
  const list = useRef<HTMLDivElement>(null)
  const close = (): void => useStore.getState().setOverlay(null)

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) return setResults(null)
    let live = true
    const t = setTimeout(() => {
      void window.twilight.searchAll(q).then((r) => live && setResults(r))
    }, 140)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [query])

  const hits: SearchHit[] = results ? [...(scope !== 'docs' ? results.chats : []), ...(scope !== 'chats' ? results.docs : [])] : []
  useEffect(() => setActive(0), [results, scope])
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const open = (hit: SearchHit | undefined): void => {
    if (!hit) return
    close()
    if (hit.kind === 'chat') void useStore.getState().revealMessage(hit.conversationId, hit.nodeId)
    else {
      useStore.getState().setMode('write')
      void useWriting.getState().revealIn(hit.path, hit.snippet.match || '')
    }
  }

  let lastTitle = ''
  return (
    <div className="dialog-backdrop overlay-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette search-panel" role="dialog" aria-modal="true" {...modal} aria-label={t('Search everything')}>
        <div className="palette-input">
          <SearchIcon size={16} />
          <input
            autoFocus
            value={query}
            placeholder={t('Search every chat and document…')}
            aria-label={t('Search')}
            {...searches('search-list', keyOf(hits[active]))}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((a) => Math.min(hits.length - 1, a + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((a) => Math.max(0, a - 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                open(hits[active])
              }
            }}
          />
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Close')} onClick={close}>
            <CloseIcon />
          </button>
        </div>
        <div className="search-scopes" role="tablist" aria-label={t('Where to search')}>
          {(['all', 'chats', 'docs'] as const).map((s) => (
            <button key={s} role="tab" aria-selected={scope === s} className="search-scope" onClick={() => setScope(s)}>
              {s === 'all' ? t('Everything') : s === 'chats' ? `${t('Chats')}${results ? ` · ${number(results.chatTotal)}` : ''}` : `${t('Documents')}${results ? ` · ${number(results.docTotal)}` : ''}`}
            </button>
          ))}
          <span className="tw-spacer" />
          {results && <span className="field-note search-time">{t('{ms} ms', { ms: results.ms })}</span>}
        </div>
        <div className="palette-list search-list" role="listbox" id="search-list" aria-label={t('Search everything')} ref={list}>
          {!results && <div className="palette-empty">{query.trim().length < 2 ? t('Type at least two letters.') : t('Searching…')}</div>}
          {results && hits.length === 0 && <div className="palette-empty">{t('Nothing found for “{query}”.', { query: results.query })}</div>}
          {hits.map((hit, i) => {
            const title = hit.kind === 'chat' ? hit.title : hit.path.replace(/\.md$/i, '')
            const head = hit.kind === 'chat' && title !== lastTitle
            lastTitle = hit.kind === 'chat' ? title : ''
            return (
              <div
                key={keyOf(hit)}
                role="option"
                id={optionId('search-list', keyOf(hit)!)}
                aria-label={said(title, hit.kind === 'doc' && hit.count > 0 && tn('{n} matches', hit.count, { one: '{n} match' }), hit.kind === 'chat' && (hit.role === 'user' ? t('You') : t('Reply')), hit.snippet.before + hit.snippet.match + hit.snippet.after, hit.kind === 'chat' && when(hit.at))}
                aria-selected={i === active}
                className={`search-hit ${head || hit.kind === 'doc' ? 'search-hit-first' : ''}`}
                onMouseMove={() => i !== active && setActive(i)}
                onClick={() => open(hit)}
              >
                <span className="palette-icon" aria-hidden="true">
                  {hit.kind === 'chat' ? head && <SpeechIcon size={14} /> : <DocIcon size={14} />}
                </span>
                <span className="search-body">
                  {(head || hit.kind === 'doc') && (
                    <span className="search-title">
                      {title}
                      {hit.kind === 'doc' && hit.count > 0 && <span className="field-note"> · {tn('{n} matches', hit.count, { one: '{n} match' })}</span>}
                    </span>
                  )}
                  <span className="search-line">
                    {hit.kind === 'chat' && <span className="search-role">{hit.role === 'user' ? t('You') : t('Reply')}</span>}
                    <Snip s={hit.snippet} />
                  </span>
                </span>
                {hit.kind === 'chat' && <span className="search-when">{when(hit.at)}</span>}
              </div>
            )
          })}
        </div>
        <div className="palette-foot">
          <Keys keys="↑ / ↓" /> {t('move||beside its keys')} <Keys keys="Enter" /> {t('open||beside its key')} <Keys keys="Esc" /> {t('close||beside its key')}
        </div>
      </div>
    </div>
  )
}
