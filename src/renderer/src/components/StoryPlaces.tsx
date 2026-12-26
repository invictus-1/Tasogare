import { useEffect, useState } from 'react'
import { levelOf, levelsFor, type StoryLevel, type StoryPlace, type StoryView } from '@shared/story'
import { panel } from '../focus'
import { useCode } from '../codeStore'
import { AlertIcon, FolderIcon } from './Icons'
import { t } from '@/words'

// What the model may change in a story, file by file or for a whole folder. Tasogare keeps it for
// the folder; nothing in the folder itself can set it.

const LEVELS: Record<StoryLevel, string> = { open: t('Free to change'), ask: t('Ask me'), small: t('Small edits'), add: t('Add only'), end: t('End of session only'), locked: t('Locked||a file') }
const ABOUT: [StoryLevel, string][] = [
  ['locked', t('It can read it, and that is all.')],
  ['ask', t('You see every change first and say yes or no.')],
  ['small', t('Short changes go through, such as a new summary. You are asked about longer ones.')],
  ['add', t('It can add to it. Nothing that is there can be changed or taken out.')],
  ['end', t('It stays as it is while you write, and changes only when you complete the session.')]
]
const REST: StoryLevel[] = ['locked', 'ask', 'small', 'add', 'end']

export function StoryPlaces({ id, story, onClose }: { id: string; story: StoryView; onClose: () => void }) {
  const [places, setPlaces] = useState<StoryPlace[] | null>(null)
  const [find, setFind] = useState('')
  const set = story.settings.permissions
  useEffect(() => {
    let gone = false
    void window.twilight.storyPlaces(id).then((x) => !gone && setPlaces(x), () => !gone && setPlaces([]))
    return () => void (gone = true)
  }, [id, set])
  const choose = (path: string, level: StoryLevel | ''): void => {
    const next = Object.fromEntries(Object.entries(set).filter(([p]) => p.toLowerCase() !== path.toLowerCase()))
    void useCode.getState().setStorySettings({ permissions: level ? { ...next, [path]: level } : next })
  }
  /** What it would be if you hadn't set it. */
  const otherwise = (x: StoryPlace): StoryLevel =>
    levelOf(x.folder ? `${x.path}a.md` : x.path, Object.fromEntries(Object.entries(set).filter(([p]) => p.toLowerCase() !== x.path.toLowerCase())))
  const want = find.trim().toLowerCase()
  const shown = (places ?? []).filter((x) => !want || x.path.toLowerCase().includes(want))
  // What you set for something that is no longer there still counts if it comes back, so it can be taken off.
  const gone = places ? Object.keys(set).filter((p) => p !== '/' && levelsFor(p.endsWith('/') ? `${p}a.md` : p) && !places.some((x) => x.path.toLowerCase() === p.toLowerCase())) : []
  return (
    <section
      className="story-accounts story-places"
      {...panel}
      aria-label={t('What it may change')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>{t('What it may change')}</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          {t('Done')}
        </button>
      </div>
      <details className="field-note">
        <summary>{t('The draft, its notes (state/), the roster and the index are free to change, and chapters only grow. What do the choices mean?')}</summary>
        <ul className="story-levels">
          {ABOUT.map(([level, about]) => (
            <li key={level}>
              <b>{LEVELS[level]}</b> {about}
            </li>
          ))}
        </ul>
        <p>{t("The nearest choice counts: a file's own over its folder's. Nothing can be deleted, and every change can be undone.")}</p>
      </details>
      <div className="story-place story-place-rest">
        <label htmlFor="story-place-rest">{t('Everything else')}</label>
        <select id="story-place-rest" className="code-model" value={set['/'] ?? 'locked'} onChange={(e) => choose('/', e.target.value === 'locked' ? '' : (e.target.value as StoryLevel))}>
          {REST.map((l) => (
            <option key={l} value={l}>
              {LEVELS[l]}
            </option>
          ))}
        </select>
      </div>
      {(places?.length ?? 0) > 12 && <input className="tw-input" type="search" aria-label={t('Find a file or folder')} placeholder={t('Find a file or folder')} value={find} onChange={(e) => setFind(e.target.value)} />}
      <div className="story-place-list">
        {shown.map((x) => (
          <div key={x.path} className={`story-place ${x.set ? 'is-set' : ''}`} style={{ paddingLeft: (x.path.replace(/\/$/, '').split('/').length - 1) * 16 }}>
            <span className="story-place-name" title={x.path}>
              {x.folder && <FolderIcon size={13} />}
              {x.path.replace(/\/$/, '').split('/').pop()}
              {x.rule && (
                <span className="field-note" title={t('The model works by this file as if you had said it yourself')}>
                  <AlertIcon size={12} /> {t('its rules')}
                </span>
              )}
            </span>
            <select className="code-model" aria-label={t('What it may do to {path}', { path: x.path })} value={x.set ? x.level : ''} onChange={(e) => choose(x.path, e.target.value as StoryLevel | '')}>
              {/* What its folder says anyway is there once: chosen, it goes by the folder. */}
              {!x.levels.includes(otherwise(x)) && <option value="">{LEVELS[otherwise(x)]}</option>}
              {x.levels.map((l) => (
                <option key={l} value={l === otherwise(x) && !(x.set && x.level === l) ? '' : l}>
                  {x.level === l && x.set ? t('{level} (set here)', { level: LEVELS[l] }) : LEVELS[l]}
                </option>
              ))}
            </select>
          </div>
        ))}
        {gone.map((path) => (
          <div key={path} className="story-place is-set">
            <span className="story-place-name">
              {path} <span className="field-note">{t('not in the folder now')}</span>
            </span>
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => choose(path, '')}>
              {t('Take off ({level})', { level: LEVELS[set[path]] })}
            </button>
          </div>
        ))}
        {places && !places.length && <p className="field-note">{t('There are no documents in the folder yet.')}</p>}
      </div>
    </section>
  )
}
