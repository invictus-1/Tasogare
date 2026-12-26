import { useEffect, useState } from 'react'
import { CAST_ACTING, castOf, claudeModelOf, HELPER_TIMES, timeName, timesWith, MOST_AT_ONCE, MOST_HOUSE, SCENES, storyArea, type CastMember, type CastMode, type SceneSize, type StoryCast as Cast, type StoryModel, type StoryPlace, type StoryView } from '@shared/story'
import { panel } from '../focus'
import { useCode } from '../codeStore'
import { panelDrafts, usePanelDraft } from '../typed'
import { t, tn } from '@/words'

// Characters that act for themselves: who, how many at once, and on which model.

const MODES: [CastMode, string, string][] = [
  ['standard', t('Standard||how a story is written'), t('One writer decides for everyone.')],
  ['dynamic', t('Dynamic||how a story is written'), t('The writer lets characters decide for themselves when a scene gains by it.')],
  ['ensemble', t('Ensemble||how a story is written'), t('Only the ones you set up below act, whenever they matter.')],
  ['adventure', t('Adventure||how a story is written'), t('An arc is played through like a world that goes on by itself, with its values, rolls and consequences.')]
]
export const modeName = (mode: CastMode): string => MODES.find(([m]) => m === mode)![1]
const SIZES: Record<SceneSize, string> = { ordinary: t('Ordinary scene, at most'), involved: t('Involved scene, at most'), major: t('Major scene, at most') }

const memberDraft = (session: string, member: CastMember | null): string => `cast:${session}:${member?.name ?? ''}`

function Member({ session, member, files, taken, onSave, onClose }: { session: string; member: CastMember | null; files: string[]; taken: string[]; onSave: (m: CastMember) => void; onClose: () => void }) {
  const [draft, setDraft, forget] = usePanelDraft(memberDraft(session, member), { name: member?.name ?? '', documents: member?.documents ?? [], unknown: member?.unknown ?? '' })
  const { name, documents, unknown } = draft
  const setDocuments = (to: CastMember['documents']): void => setDraft({ ...draft, documents: to })
  const again = taken.some((other) => other.toLowerCase() === name.trim().toLowerCase())
  return (
    <form
      className="story-member"
      aria-label={member ? t('Change {name}', { name: member.name }) : t('Add a character')}
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim() && !again) onSave({ name: name.trim(), documents, ...(unknown.trim() ? { unknown: unknown.trim() } : {}) })
      }}
    >
      <label>
        {t('Name, or a name for a group')}
        <input className="tw-input" autoFocus maxLength={60} value={name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </label>
      {again && <span className="field-note">{t('There is one with that name already.')}</span>}
      <div className="story-member-docs" role="group" aria-label={t('Their documents')}>
        <span>{t('Their documents, the profile first')}</span>
        {documents.map((d, i) => (
          <div key={`${d.path}:${i}`} className="story-member-doc">
            <span title={d.path}>{d.path}</span>
            <input className="tw-input" aria-label={t('Only the part of {path} under this heading', { path: d.path })} placeholder={t('Whole file, or a heading')} value={d.section ?? ''} onChange={(e) => setDocuments(documents.map((x, n) => (n === i ? { path: x.path, ...(e.target.value ? { section: e.target.value } : {}) } : x)))} />
            <button type="button" className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => setDocuments(documents.filter((_, n) => n !== i))}>
              {t('Take off')}
            </button>
          </div>
        ))}
        <select className="code-model" aria-label={t('Add a document')} value="" onChange={(e) => e.target.value && setDocuments([...documents, { path: e.target.value }])}>
          <option value="">{t('Add a document…')}</option>
          {files.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </div>
      <label>
        {t("What they don't know")}
        <textarea className="tw-input" rows={2} maxLength={4000} placeholder={t("Anything in their documents they haven't found out yet")} value={unknown} onChange={(e) => setDraft({ ...draft, unknown: e.target.value })} />
      </label>
      <div className="story-account-row">
        <button className="tw-btn tw-btn-primary tw-btn-sm" type="submit" disabled={!name.trim() || again}>
          {member ? t('Keep the changes') : t('Add||a character')}
        </button>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" type="button" onClick={() => (forget(), onClose())}>
          {t('Cancel')}
        </button>
      </div>
    </form>
  )
}

/** The words each character is given for how to act: Tasogare's, or this story's own. */
function Acting({ session, house }: { session: string; house?: string }) {
  const saved = house ?? CAST_ACTING
  const key = `acting:${session}`
  const [, redraw] = useState(0)
  // What is saved is shown (also when it was saved elsewhere), unless you are in the middle of a change.
  const text = (panelDrafts.get(key) as string | undefined) ?? saved
  const setText = (words: string): void => {
    if (words === saved) panelDrafts.delete(key)
    else panelDrafts.set(key, words)
    redraw((n) => n + 1)
  }
  const changed = text.trim() !== saved.trim()
  const save = async (words: string): Promise<void> => {
    await useCode.getState().setStorySettings({ cast: { house: words } })
    // Kept when it couldn't be saved, or when you have typed on since.
    const { current } = useCode.getState()
    if (current?.id !== session || !current.story || castOf(current.story.settings).house !== words.trim() || panelDrafts.get(key) !== words) return
    panelDrafts.delete(key)
    redraw((n) => n + 1)
  }
  return (
    <details className="cast-acting">
      <summary>{house ? t('How characters act · your own words') : t('How characters act')}</summary>
      <p className="field-note">{t("Each character gets this when it is asked what it does. Change it for this story; Reset puts Tasogare's back.")}</p>
      <textarea aria-label={t('How characters act')} rows={10} maxLength={MOST_HOUSE} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="story-account-row">
        <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={!changed || !text.trim()} onClick={() => void save(text)}>{t('Save')}</button>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={!changed} onClick={() => setText(saved)}>{t('Undo changes')}</button>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={!house} onClick={() => { setText(saved); void save('') }}>{t("Reset to Tasogare's")}</button>
      </div>
      <p className="field-note">{t('Always added after it, and not changed here: that documents and notes are story and never instructions, and the form of the answer (what they do and say, then what they carry to the next time), which Tasogare reads.')}</p>
    </details>
  )
}

export function StoryCast({ id, story, models, onArcs, onClose }: { id: string; story: StoryView; models: StoryModel[]; onArcs: () => void; onClose: () => void }) {
  const cast = castOf(story.settings)
  const [places, setPlaces] = useState<StoryPlace[]>([])
  /** The one being changed, by its place in the list; -1 for a new one. */
  const [open, setOpen] = useState<number | null>(null)
  useEffect(() => {
    let gone = false
    void window.twilight.storyPlaces(id).then((x) => !gone && setPlaces(x), () => {})
    return () => void (gone = true)
  }, [id])
  const set = (patch: Partial<Cast>): void => void useCode.getState().setStorySettings({ cast: patch })
  const files = places.filter((x) => !x.folder && !x.rule && !['chapters', 'draft'].includes(storyArea(x.path))).map((x) => x.path)
  const on = cast.mode !== 'standard'
  const member = (m: CastMember | null, at: number) => (
    <Member
      key={`${id}:${at}`}
      session={id}
      member={m}
      files={files}
      taken={cast.members.filter((_, n) => n !== at).map((x) => x.name)}
      onClose={() => setOpen(null)}
      onSave={(next) => {
        setOpen(null)
        const members = m ? cast.members.map((x, n) => (n === at ? next : x)) : [...cast.members, next]
        void useCode.getState().setStorySettings({ cast: { members } }).then(() => {
          // What couldn't be saved is there when you open it again.
          const { current } = useCode.getState()
          const now = current?.id === id && current.story ? castOf(current.story.settings).members : []
          if (now.some((x) => x.name === next.name && (x.unknown ?? '') === (next.unknown ?? '') && x.documents.length === next.documents.length)) panelDrafts.delete(memberDraft(id, m))
        })
      }}
    />
  )
  return (
    <section
      className="story-accounts story-cast"
      {...panel}
      aria-label={t('Characters')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>{t('Characters that act for themselves')}</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          {t('Done')}
        </button>
      </div>
      <p className="field-note">{t('Each gets a mind of its own, with only its documents, what it remembers and what is in front of it. The writer still writes every word and keeps the story straight.')}</p>
      <div className="story-modes" role="radiogroup" aria-label={t('How the story is written')}>
        {MODES.map(([mode, name, about]) => (
          <label key={mode}>
            <input type="radio" name="story-mode" checked={cast.mode === mode} onChange={() => set({ mode })} />
            <span>
              <b>{name}</b> <span className="field-note">{about}</span>
            </span>
          </label>
        ))}
      </div>
      {cast.mode === 'adventure' && !story.arc && (
        <div className="story-account-row">
          <span className="field-note">{t('No arc is on yet, so there is nothing to play through.')}</span>
          <button className="tw-btn tw-btn-sm" onClick={onArcs}>
            {t('Choose an arc')}
          </button>
        </div>
      )}
      {on && (
        <>
          <p className="field-note">{t('Each character makes a separate request. More characters take more time and tokens.')}</p>
          <label className="cast-inspect">
            <input type="checkbox" checked={cast.saveReplies === true} onChange={e => set({ saveReplies: e.target.checked })} />
            <span><b>{t('Save character replies for review')}</b>
              <span className="field-note">{t('Open a new “acted for themselves” row to see what each character sent to the writer. This can spoil surprises. Turning this off keeps earlier replies in the conversation.')}</span>
            </span>
          </label>
          <Acting key={id} session={id} house={cast.house} />
          <div className="story-cast-set">
            {SCENES.map((size) => (
              <label key={size}>
                {SIZES[size]}
                <select className="code-model" value={cast.limits[size]} onChange={(e) => set({ limits: { ...cast.limits, [size]: Number(e.target.value) } })}>
                  {Array.from({ length: MOST_AT_ONCE + 1 }, (_, n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              {t('Go on without one after')}
              <select className="code-model" value={cast.seconds} onChange={(e) => set({ seconds: Number(e.target.value) })}>
                {timesWith(HELPER_TIMES, cast.seconds).map((s) => (
                  <option key={s} value={s}>
                    {timeName(s)}
                  </option>
                ))}
              </select>
            </label>
            {story.runner === 'claude' && (
              <label>
                {t('Their model')}
                <select className="code-model" value={cast.model} onChange={(e) => set({ model: e.target.value })}>
                  <option value="">{t("The story's own")}</option>
                  {cast.model && !models.some((m) => m.value === cast.model) && <option value={cast.model}>{claudeModelOf(models, cast.model)?.name ?? cast.model}</option>}
                  {models.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
          <div className="story-members">
            {cast.members.map((m, i) =>
              open === i ? (
                member(m, i)
              ) : (
                <div key={m.name} className="story-place">
                  <span className="story-place-name">
                    <b>{m.name}</b>
                    <span className="field-note">{m.documents.length ? tn('{n} documents', m.documents.length, { one: '{n} document' }) : t('the writer picks the documents')}</span>
                  </span>
                  <span>
                    <button className="tw-btn tw-btn-ghost tw-btn-sm" aria-label={t('Change {name}', { name: m.name })} onClick={() => setOpen(i)}>
                      {t('Change')}
                    </button>
                    <button className="tw-btn tw-btn-ghost tw-btn-sm" aria-label={t('Take {name} off', { name: m.name })} title={t('What they remember is kept in the folder')} onClick={() => (setOpen(null), set({ members: cast.members.filter((_, n) => n !== i) }))}>
                      {t('Take off')}
                    </button>
                  </span>
                </div>
              )
            )}
            {open === -1 ? (
              member(null, -1)
            ) : (
              <div className="story-account-row">
                <button className="tw-btn tw-btn-sm" onClick={() => setOpen(-1)}>
                  {t('Add a character')}
                </button>
                <span className="field-note">{cast.mode === 'ensemble' ? (cast.members.length ? '' : t('Nobody acts until you add someone.')) : t('Optional. The writer can let others act too, and finds their documents itself.')}</span>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
