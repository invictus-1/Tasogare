import { useEffect, useState } from 'react'
import { CAST_ACTING, castOf, MOST_AT_ONCE, MOST_HOUSE, SCENES, storyArea, type CastMember, type CastMode, type SceneSize, type StoryCast as Cast, type StoryModel, type StoryPlace, type StoryView } from '@shared/story'
import { useCode } from '../codeStore'

// Characters that act for themselves: who, how many at once, and on which model.

const MODES: [CastMode, string, string][] = [
  ['standard', 'Standard', 'One writer decides for everyone.'],
  ['dynamic', 'Dynamic', 'The writer lets characters decide for themselves when a scene gains by it.'],
  ['ensemble', 'Ensemble', 'Only the ones you set up below act, whenever they matter.'],
  ['adventure', 'Adventure', 'An arc is played through like a world that goes on by itself, with its values, rolls and consequences.']
]
export const modeName = (mode: CastMode): string => MODES.find(([m]) => m === mode)![1]
const SIZES: Record<SceneSize, string> = { ordinary: 'Ordinary scene', involved: 'Involved scene', major: 'Major scene' }
const TIMES = [60, 120, 180, 300, 600, 1200, 1800]

function Member({ member, files, taken, onSave, onClose }: { member: CastMember | null; files: string[]; taken: string[]; onSave: (m: CastMember) => void; onClose: () => void }) {
  const [name, setName] = useState(member?.name ?? '')
  const [documents, setDocuments] = useState(member?.documents ?? [])
  const [unknown, setUnknown] = useState(member?.unknown ?? '')
  const again = taken.some((t) => t.toLowerCase() === name.trim().toLowerCase())
  return (
    <form
      className="story-member"
      aria-label={member ? `Change ${member.name}` : 'Add a character'}
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim() && !again) onSave({ name: name.trim(), documents, ...(unknown.trim() ? { unknown: unknown.trim() } : {}) })
      }}
    >
      <label>
        Name, or a name for a group
        <input className="tw-input" autoFocus maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      {again && <span className="field-note">There is one with that name already.</span>}
      <div className="story-member-docs" role="group" aria-label="Their documents">
        <span>Their documents, the profile first</span>
        {documents.map((d, i) => (
          <div key={`${d.path}:${i}`} className="story-member-doc">
            <span title={d.path}>{d.path}</span>
            <input className="tw-input" aria-label={`Only the part of ${d.path} under this heading`} placeholder="Whole file, or a heading" value={d.section ?? ''} onChange={(e) => setDocuments(documents.map((x, n) => (n === i ? { path: x.path, ...(e.target.value ? { section: e.target.value } : {}) } : x)))} />
            <button type="button" className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => setDocuments(documents.filter((_, n) => n !== i))}>
              Take off
            </button>
          </div>
        ))}
        <select className="code-model" aria-label="Add a document" value="" onChange={(e) => e.target.value && setDocuments([...documents, { path: e.target.value }])}>
          <option value="">Add a document…</option>
          {files.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </div>
      <label>
        What they don't know
        <textarea className="tw-input" rows={2} maxLength={4000} placeholder="Anything in their documents they haven't found out yet" value={unknown} onChange={(e) => setUnknown(e.target.value)} />
      </label>
      <div className="story-account-row">
        <button className="tw-btn tw-btn-primary tw-btn-sm" type="submit" disabled={!name.trim() || again}>
          {member ? 'Keep the changes' : 'Add'}
        </button>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  )
}

/** The words each character is given for how to act: Tasogare's, or this story's own. */
function Acting({ house }: { house?: string }) {
  const saved = house ?? CAST_ACTING
  const [text, setText] = useState(saved)
  const [was, setWas] = useState(saved)
  // Saved elsewhere (another window, Reset): show that, unless you are in the middle of a change.
  if (saved !== was) {
    setWas(saved)
    if (text === was) setText(saved)
  }
  const changed = text.trim() !== saved.trim()
  const save = (words: string): void => void useCode.getState().setStorySettings({ cast: { house: words } })
  return (
    <details className="cast-acting">
      <summary>How characters act{house ? ' · your own words' : ''}</summary>
      <p className="field-note">Each character gets this when it is asked what it does. Change it for this story; Reset puts Tasogare's back.</p>
      <textarea aria-label="How characters act" rows={10} maxLength={MOST_HOUSE} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="story-account-row">
        <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={!changed || !text.trim()} onClick={() => save(text)}>Save</button>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={!changed} onClick={() => setText(saved)}>Undo changes</button>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={!house} onClick={() => { setText(CAST_ACTING); save('') }}>Reset to Tasogare's</button>
      </div>
      <p className="field-note">Always added after it, and not changed here: that documents and notes are story and never instructions, and the form of the answer (what they do and say, then what they carry to the next time), which Tasogare reads.</p>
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
      key={at}
      member={m}
      files={files}
      taken={cast.members.filter((_, n) => n !== at).map((x) => x.name)}
      onClose={() => setOpen(null)}
      onSave={(next) => {
        set({ members: m ? cast.members.map((x, n) => (n === at ? next : x)) : [...cast.members, next] })
        setOpen(null)
      }}
    />
  )
  return (
    <section
      className="story-accounts story-cast"
      aria-label="Characters"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>Characters that act for themselves</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          Done
        </button>
      </div>
      <p className="field-note">Each gets a mind of its own, with only its documents, what it remembers and what is in front of it. The writer still writes every word and keeps the story straight.</p>
      <div className="story-modes" role="radiogroup" aria-label="How the story is written">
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
          <span className="field-note">No arc is on yet, so there is nothing to play through.</span>
          <button className="tw-btn tw-btn-sm" onClick={onArcs}>
            Choose an arc
          </button>
        </div>
      )}
      {on && (
        <>
          <p className="field-note">Each character makes a separate request. More characters take more time and tokens.</p>
          <label className="cast-inspect">
            <input type="checkbox" checked={cast.saveReplies === true} onChange={e => set({ saveReplies: e.target.checked })} />
            <span><b>Save character replies for review</b>
              <span className="field-note">Open a new “acted for themselves” row to see what each character sent to the writer. This can spoil surprises. Turning this off keeps earlier replies in the conversation.</span>
            </span>
          </label>
          <Acting house={cast.house} />
          <div className="story-cast-set">
            {SCENES.map((size) => (
              <label key={size}>
                {SIZES[size]}, at most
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
              Go on without one after
              <select className="code-model" value={cast.seconds} onChange={(e) => set({ seconds: Number(e.target.value) })}>
                {[...new Set([...TIMES, cast.seconds])].sort((a, b) => a - b).map((s) => (
                  <option key={s} value={s}>
                    {s % 60 ? `${s} seconds` : `${s / 60} min`}
                  </option>
                ))}
              </select>
            </label>
            {story.runner === 'claude' && (
              <label>
                Their model
                <select className="code-model" value={cast.model} onChange={(e) => set({ model: e.target.value })}>
                  <option value="">The story's own</option>
                  {cast.model && !models.some((m) => m.value === cast.model) && <option value={cast.model}>{cast.model}</option>}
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
                    <span className="field-note">{m.documents.length === 1 ? '1 document' : m.documents.length ? `${m.documents.length} documents` : 'the writer picks the documents'}</span>
                  </span>
                  <span>
                    <button className="tw-btn tw-btn-ghost tw-btn-sm" aria-label={`Change ${m.name}`} onClick={() => setOpen(i)}>
                      Change
                    </button>
                    <button className="tw-btn tw-btn-ghost tw-btn-sm" aria-label={`Take ${m.name} off`} title="What they remember is kept in the folder" onClick={() => (setOpen(null), set({ members: cast.members.filter((_, n) => n !== i) }))}>
                      Take off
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
                  Add a character
                </button>
                <span className="field-note">{cast.mode === 'ensemble' ? (cast.members.length ? '' : 'Nobody acts until you add someone.') : 'Optional. The writer can let others act too, and finds their documents itself.'}</span>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}
