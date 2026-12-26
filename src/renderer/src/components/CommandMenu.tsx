import { useEffect, useMemo, useRef, useState } from 'react'
import { modal, optionId, searches } from '../focus'
import { COMMANDS, FIXED_KEYS, fuzzyScore, GROUP_NAMES, keyName, keysFor, useBindings, type Command } from '../commands'
import { useStore } from '../store'
import { useWriting } from '../writingStore'
import { CloseIcon, DocIcon, SearchIcon, SpeechIcon } from './Icons'
import { AND, said, t } from '@/words'

/** The same keys as words, for a name. */
const keyWords = (keys: string): string => keys.split(/\+(?!$)/).map(keyName).join(' ')

/** "Ctrl+Shift+S" as key caps. */
export function Keys({ keys }: { keys: string }) {
  if (!keys) return null
  return (
    <span className="keys">
      {keys.split(' / ').map((combo, i) => (
        <span key={combo}>
          {i > 0 && <span className="keys-or">/</span>}
          {combo.split(/\+(?!$)/).map((k) => (
            <kbd key={k} className="tw-kbd">
              {keyName(k)}
              {AND}
            </kbd>
          ))}
        </span>
      ))}
    </span>
  )
}

interface Item {
  key: string
  title: string
  group: string
  keys?: string
  icon?: 'chat' | 'doc'
  hint?: string
  run(): void
}

/**
 * Ctrl+K: every command, chat and document by name. Type to filter (letters in order are
 * enough), arrows to move, Enter to run. Typing with nothing matched offers a full search.
 */
export function CommandMenu() {
  useBindings()
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const conversations = useStore((s) => s.conversations)
  const docs = useWriting((s) => s.docs)
  const providers = useStore((s) => s.providers)
  const close = (): void => useStore.getState().setOverlay(null)

  const items = useMemo((): Item[] => {
    const commands: Item[] = COMMANDS.filter((c) => c.id !== 'menu' && (!c.when || c.when())).map((c) => ({
      key: `cmd:${c.id}`,
      title: c.title,
      group: GROUP_NAMES[c.group],
      keys: keysFor(c.id),
      run: c.run,
      hint: c.hint
    }))
    // With several API keys saved for a provider, each one not in use can be switched to here.
    const keys: Item[] = providers.flatMap((p) =>
      (p.keys ?? [])
        .filter((k) => !k.active)
        .map((k) => ({
          key: `key:${p.id}:${k.id}`,
          title: t('Use {provider} key: {name}', { provider: p.name, name: k.name }),
          group: GROUP_NAMES.App,
          hint: t('switch api key account'),
          run: () => void useStore.getState().switchKey(p.id, k.id)
        }))
    )
    const chats: Item[] = conversations.map((c) => ({
      key: `chat:${c.id}`,
      title: c.title,
      group: t('Chats'),
      icon: 'chat',
      run: () => {
        useStore.getState().setMode('chat')
        void useStore.getState().open(c.id)
      }
    }))
    const documents: Item[] = docs.map((d) => ({
      key: `doc:${d.path}`,
      title: d.path.replace(/\.md$/i, ''),
      group: t('Documents'),
      icon: 'doc',
      run: () => {
        useStore.getState().setMode('write')
        void useWriting.getState().openDoc(d.path)
      }
    }))
    const q = query.trim()
    if (!q) return [...commands, ...keys, ...chats.slice(0, 6)]
    return [...commands, ...keys, ...chats, ...documents]
      .map((item) => ({ item, score: Math.max(fuzzyScore(q, item.title), fuzzyScore(q, `${item.group} ${item.title} ${item.hint ?? ''}`) - 10) }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 40)
      .map((x) => x.item)
  }, [query, conversations, docs, providers])

  const searchItem: Item | null = query.trim()
    ? {
        key: 'search',
        title: t('Search chats and documents for “{query}”', { query: query.trim() }),
        group: t('Search'),
        keys: keysFor('search'),
        run: () => useStore.getState().setOverlay('search', query.trim())
      }
    : null
  const shown = searchItem ? [...items, searchItem] : items

  useEffect(() => setActive(0), [query])
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const run = (item: Item | undefined): void => {
    if (!item) return
    if (item.key !== 'search') close()
    item.run()
  }

  return (
    <div className="dialog-backdrop overlay-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" {...modal} aria-label={t('Command menu')}>
        <div className="palette-input">
          <SearchIcon size={16} />
          <input
            autoFocus
            value={query}
            placeholder={t('Type a command, chat or document…')}
            aria-label={t('Command')}
            {...searches('palette-list', shown[active]?.key)}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActive((a) => Math.min(shown.length - 1, a + 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActive((a) => Math.max(0, a - 1))
              } else if (e.key === 'Enter') {
                e.preventDefault()
                run(shown[active])
              }
            }}
          />
          <Keys keys="Esc" />
        </div>
        <div className="palette-list" id="palette-list" role="listbox" aria-label={t('Command menu')} ref={list}>
          {shown.length === 0 && <div className="palette-empty">{t('Nothing matches.')}</div>}
          {shown.map((item, i) => (
            <div
              key={item.key}
              role="option"
              id={optionId('palette-list', item.key)}
              aria-label={said(item.title, item.group, item.keys && keyWords(item.keys))}
              aria-selected={i === active}
              className="palette-item"
              onMouseMove={() => i !== active && setActive(i)}
              onClick={() => run(item)}
            >
              <span className="palette-icon" aria-hidden="true">
                {item.icon === 'chat' ? <SpeechIcon size={14} /> : item.icon === 'doc' ? <DocIcon size={14} /> : item.key === 'search' ? <SearchIcon size={14} /> : null}
              </span>
              <span className="palette-title">{item.title}</span>
              <span className="palette-group">{item.group}</span>
              {item.keys && <Keys keys={item.keys} />}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

/** Ctrl+/: every shortcut on one sheet. */
export function ShortcutSheet() {
  useBindings()
  const close = (): void => useStore.getState().setOverlay(null)
  const groups = new Map<Command['group'], [string, string][]>()
  const add = (group: Command['group'], keys: string, what: string): void => {
    if (!keys) return
    groups.set(group, [...(groups.get(group) ?? []), [keys, what]])
  }
  for (const c of COMMANDS) add(c.group === 'Theme' ? 'App' : c.group, keysFor(c.id), c.title)
  for (const [keys, what, group] of FIXED_KEYS) add(group, keys, what)
  return (
    <div className="dialog-backdrop overlay-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog shortcut-sheet" role="dialog" aria-modal="true" {...modal} aria-label={t('Keyboard shortcuts')}>
        <div className="panel-head">
          <h2 className="t-title">{t('Keyboard shortcuts')}</h2>
          <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => (close(), useStore.getState().setSettingsOpen(true, 'shortcuts'))}>
            {t('Rebind keys')}
          </button>
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Close')} onClick={close}>
            <CloseIcon />
          </button>
        </div>
        <div className="sheet-grid">
          {[...groups].map(([group, rows]) => (
            <section key={group} className="sheet-group">
              <h3 className="t-label">{GROUP_NAMES[group]}</h3>
              {rows.map(([keys, what]) => (
                <div key={what} className="sheet-row">
                  <span>{what}</span>
                  {AND}
                  <Keys keys={keys} />
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
