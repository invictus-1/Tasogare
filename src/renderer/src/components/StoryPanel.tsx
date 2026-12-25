import { useEffect, useState } from 'react'
import { THEIR_TOOLS, type StoryContext, type StoryDoc, type StoryPanel as Panel, type StoryTab, type StoryView } from '@shared/story'
import { useCode } from '../codeStore'
import { renderMarkdown } from '../markdown'
import { useDragResize, usePersistentNumber } from '../resize'
import { useStore } from '../store'
import { tokens } from './EngineControls'
import { CloseIcon, PenIcon, PlusIcon } from './Icons'
import { again, key, number, sentences, t, tn } from '@/words'

// The panel beside a story: documents of yours, read from the folder and read again when they
// change, and how much the conversation holds. It is closed until you open it, and never asks a model.

const WIDTH = 360
const LEAST = 260
/** What the story itself keeps. With less than that beside it, the panel goes over it. */
const STORY = 460

const nameOf = (path: string): string => path.split('/').pop()!.replace(/\.(md|txt)$/i, '')
const about = (characters: number): string => t('about {n}', { n: tokens(Math.round(characters / 4)) })
/** The tabs a story begins with are kept under their English names (storyPanel.ts). */
const FIRST = [key('Status'), key('Roster'), key('Active Arc')]
const tabName = (name: string): string => again(name, FIRST)
/** The tab you had open in each session. */
const opened = new Map<string, number | 'context'>()

/** How wide the panel is in a story this wide; null when it takes the whole of it. */
export function usePanelWidth(room: number): { width: number | null; setWidth: (n: number) => void } {
  const [saved, setWidth] = usePersistentNumber('twilight.storyPanelWidth', WIDTH)
  const width = Math.min(Math.max(saved, LEAST), room - STORY)
  return { width: width < LEAST ? null : width, setWidth }
}

export function StoryPanel({ id, story, running, width, setWidth, onClose }: { id: string; story: StoryView; running: boolean; width: number | null; setWidth: (n: number) => void; onClose: () => void }) {
  const [panel, setPanel] = useState<Panel | null>(null)
  const [tab, setTabs] = useState<number | 'context'>(opened.get(id) ?? 0)
  const [editing, setEditing] = useState(false)
  const [reads, setReads] = useState(0)
  const setTab = (to: number | 'context'): void => {
    opened.set(id, to)
    setTabs(to)
  }
  useEffect(() => {
    void window.twilight.watchStory(id)
    const reread = (): void => setReads((n) => n + 1)
    const off = window.twilight.onCode((e) => e.kind === 'files' && e.sessionId === id && reread())
    // A folder that can't be watched is still read again when you come back to the window.
    window.addEventListener('focus', reread)
    return () => {
      void window.twilight.watchStory(null)
      off()
      window.removeEventListener('focus', reread)
    }
  }, [id])
  // Compared by what is in them: the page gets a new copy with every step of a reply.
  const chosen = JSON.stringify(story.settings.tabs)
  useEffect(() => {
    let gone = false
    void window.twilight.storyPanel(id).then((x) => !gone && setPanel(x), () => !gone && setPanel({ tabs: [], files: [] }))
    return () => void (gone = true)
  }, [id, chosen, reads])
  const tabs = panel?.tabs ?? []
  const at = tab === 'context' ? tab : Math.min(tab, Math.max(0, tabs.length - 1))
  const shown = at === 'context' ? null : (tabs[at] ?? null)
  const keep = (next: StoryTab[]): void => {
    setPanel((p) => p && { ...p, tabs: next })
    void useCode.getState().setStorySettings({ tabs: next })
  }
  const change = (patch: Partial<StoryTab>): void => keep(tabs.map((one, i) => (i === at ? { ...one, ...patch } : one)))
  const drag = useDragResize({ onMove: (x) => setWidth(Math.max(LEAST, window.innerWidth - x)), onReset: () => setWidth(WIDTH), value: (100 * (width ?? WIDTH)) / window.innerWidth })
  return (
    <aside
      className={`story-panel${width === null ? ' story-panel-over' : ''}`}
      style={width === null ? undefined : { width }}
      aria-label={t('Story panel')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        if (editing) setEditing(false)
        else onClose()
      }}
    >
      {width !== null && <div className="resize-handle story-panel-handle" role="separator" aria-orientation="vertical" aria-label={t('Resize the panel (double-click to reset)')} title={t('Drag to resize · double-click to reset')} {...drag} />}
      <div className="story-panel-top drag" />
      <div className="story-panel-head">
        <div className="story-tabs" role="tablist" aria-label={t('Documents beside the story')}>
          {tabs.map((one, i) => (
            <button key={i} role="tab" aria-selected={at === i} className="story-tab" title={one.path || t('No document chosen yet')} onClick={() => (setTab(i), setEditing(false))}>
              {tabName(one.name) || t('New tab')}
            </button>
          ))}
          <button role="tab" aria-selected={at === 'context'} className="story-tab" onClick={() => (setTab('context'), setEditing(false))}>
            {t('Context')}
          </button>
          {tabs.length < 20 && (
            <button
              className="tw-btn tw-btn-ghost tw-btn-icon"
              aria-label={t('Add a tab')}
              title={t('Add a tab for any document')}
              disabled={!panel}
              onClick={() => {
                keep([...tabs, { name: '', path: '' }])
                setTab(tabs.length)
                setEditing(true)
              }}
            >
              <PlusIcon size={14} />
            </button>
          )}
        </div>
        {shown && (
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Change this tab')} aria-expanded={editing} title={t('Choose what this tab shows')} onClick={() => setEditing(!editing)}>
            <PenIcon size={14} />
          </button>
        )}
        <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Close the panel')} onClick={onClose}>
          <CloseIcon size={14} />
        </button>
      </div>
      {at === 'context' ? (
        <Context id={id} story={story} running={running} />
      ) : shown ? (
        <Doc
          key={at}
          id={id}
          tab={shown}
          files={panel!.files}
          reads={reads}
          editing={editing || !shown.path}
          onChange={change}
          onDone={() => setEditing(false)}
          onRemove={() => {
            keep(tabs.filter((_, i) => i !== at))
            setEditing(false)
          }}
        />
      ) : (
        panel && <p className="field-note story-panel-empty">{t('Add a tab for a document you want to keep an eye on.')}</p>
      )}
    </aside>
  )
}

function Doc({ id, tab, files, reads, editing, onChange, onDone, onRemove }: { id: string; tab: StoryTab; files: string[]; reads: number; editing: boolean; onChange: (patch: Partial<StoryTab>) => void; onDone: () => void; onRemove: () => void }) {
  const [doc, setDoc] = useState<StoryDoc | null>(null)
  const shownName = tabName(tab.name)
  const [name, setName] = useState(shownName)
  useEffect(() => setName(shownName), [shownName])
  useEffect(() => {
    if (!tab.path) return setDoc(null)
    let gone = false
    const none: StoryDoc = { text: null, parts: [], cut: false }
    void window.twilight.storyDoc(id, tab.path, tab.section).then((x) => !gone && setDoc(x), () => !gone && setDoc(none))
    return () => void (gone = true)
  }, [id, tab.path, tab.section, reads])
  const all = (list: string[], now?: string): string[] => (now && !list.includes(now) ? [now, ...list] : list)
  return (
    <>
      {editing && (
        <div className="story-tab-edit" role="group" aria-label={t('What this tab shows')}>
          <label>
            {t('Document')}
            <select
              className="code-model"
              aria-label={t('Document')}
              value={tab.path}
              onChange={(e) => {
                const path = e.target.value
                onChange({ path, section: undefined, name: tab.name && tab.name !== nameOf(tab.path) ? tab.name : nameOf(path) })
              }}
            >
              <option value="">{t('Choose a document')}</option>
              {all(files, tab.path).map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </label>
          {doc && (doc.parts.length > 0 || tab.section) && (
            <label>
              {t('Part')}
              <select className="code-model" aria-label={t('Part')} value={tab.section ?? ''} onChange={(e) => onChange({ section: e.target.value || undefined })}>
                <option value="">{t('All of it')}</option>
                {all(doc.parts, tab.section).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t('Name')}
            <input className="tw-input" aria-label={t('Name')} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onBlur={() => name !== shownName && onChange({ name: name.trim() })} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
          </label>
          <div className="story-tab-actions">
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onRemove}>
              {t('Remove tab')}
            </button>
            {tab.path && (
              <button className="tw-btn tw-btn-sm" onClick={onDone}>
                {t('Done')}
              </button>
            )}
          </div>
        </div>
      )}
      <div className="story-panel-body" tabIndex={0} role="tabpanel" aria-label={shownName}>
        {doc &&
          (doc.text === null ? (
            <p className="field-note">{tab.section ? t('{path} has no part called "{section}" now.', { path: tab.path, section: tab.section }) : t("{path} isn't there.", { path: tab.path })}</p>
          ) : doc.text.trim() ? (
            <>
              <div className="md story-doc" dangerouslySetInnerHTML={{ __html: renderMarkdown(`panel:${id}:${reads}:${tab.path}:${tab.section ?? ''}`, doc.text) }} />
              {doc.cut && <p className="field-note">{t('The rest is too long to show here.')}</p>}
            </>
          ) : (
            <p className="field-note">{t('It is empty.')}</p>
          ))}
      </div>
    </>
  )
}

function Context({ id, story, running }: { id: string; story: StoryView; running: boolean }) {
  const loaded = JSON.stringify(story.loaded)
  const [held, setHeld] = useState<StoryContext | null>(null)
  const models = useStore((s) => s.models)
  useEffect(() => {
    let gone = false
    void window.twilight.storyContext(id).then((x) => !gone && setHeld(x), () => {})
    return () => void (gone = true)
  }, [id, story.context, loaded, running])
  if (!held) return <div className="story-panel-body" />
  const begun = story.context > 0
  const always = held.parts.reduce((n, p) => n + p.characters, 0)
  const rest = story.context - Math.round(always / 4)
  // Only OpenCode's models from your providers come with their size.
  const room = story.runner === 'opencode' ? models.find((m) => m.providerId === story.open?.provider && m.id === story.open?.model)?.contextWindow : undefined
  return (
    <div className="story-panel-body story-context" tabIndex={0} role="tabpanel" aria-label={t('Context')}>
      <h3>{t('As the provider counted it')}</h3>
      {begun ? (
        <dl>
          <dt>{t('In view with the last reply')}</dt>
          <dd>{tn('{n} tokens', story.context, { one: '{n} token' })}</dd>
          <dt>{t('Of it, read from the cache when that message began')}</dt>
          <dd>{story.cached === null ? t('Not known') : number(story.cached, { style: 'percent' })}</dd>
        </dl>
      ) : (
        <p className="field-note">{t('Nothing has been sent yet, so there is no count.')}</p>
      )}
      <dl>
        <dt>{t('Room the model has')}</dt>
        <dd>{room ? tn('{n} tokens', room, { one: '{n} token' }) : t('Not known')}</dd>
      </dl>
      <h3>{t('Estimates, at four characters a token')}</h3>
      <dl>
        {held.parts.map((p, i) => (
          <div key={i} className="story-context-row">
            <dt>{p.name || t(THEIR_TOOLS)}</dt>
            <dd>{about(p.characters)}</dd>
          </div>
        ))}
        <div className="story-context-row story-context-sum">
          <dt>{t('Always in view')}</dt>
          <dd>{about(always)}</dd>
        </div>
        {begun && (
          <div className="story-context-row">
            <dt>{t('The conversation, with notes and what it looked up')}</dt>
            <dd>{rest > 0 ? about(rest * 4) : t('Not known')}</dd>
          </div>
        )}
      </dl>
      <p className="field-note">{sentences(t('Text in Chinese or Japanese takes more than the estimate says.'), begun && t("The conversation is the provider's count less the estimate above it."))}</p>
    </div>
  )
}
