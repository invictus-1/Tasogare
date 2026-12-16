import { useEffect, useState } from 'react'
import { ARCS, type ArcKind, type StoryArcs as Arcs, type StoryView } from '@shared/story'
import { useCode } from '../codeStore'

// Arcs with rules of their own for a while. You read an arc's document and start it; a canon one is
// written in the story itself, any other in a copy of it, which opens as a session of its own.

const KINDS: [ArcKind, string, string][] = [
  ['canon', 'Canon', 'It happens in this story. Its rules end with it, and what happened stays.'],
  ['alternate', 'Another timeline', 'It goes its own way from here, in a copy of the story.'],
  ['aside', 'Not canon', 'An episode that never counts, in a copy of the story.'],
  ['standalone', 'By itself', 'The same people and world without anything that has happened, in a copy without chapters, notes and memory.']
]

const ask = (about: string): string =>
  `Propose a new arc for this story with propose_changes, as a document in ${ARCS}/, so I can read it and start it. Look at the documents it touches first, and change nothing else. Ask me if something important is open. What I have in mind: ${about.trim()}`

const problemOf = (err: unknown): string => (err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : String(err))

export function StoryArcs({ id, story, busy, onAsk, onClose }: { id: string; story: StoryView; busy: boolean; onAsk: (text: string) => void; onClose: () => void }) {
  const on = story.arc
  const [arcs, setArcs] = useState<Arcs | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [reading, setReading] = useState<{ path: string; text: string } | null>(null)
  const [kind, setKind] = useState<ArcKind>('canon')
  const [about, setAbout] = useState('')
  const [name, setName] = useState('')
  const [template, setTemplate] = useState('')
  const [removing, setRemoving] = useState(false)
  const [ending, setEnding] = useState(false)
  const [working, setWorking] = useState(false)
  const named = arcs?.arcs.find((a) => a.path === reading?.path)?.name ?? ''
  const run = async (work: () => Promise<void>): Promise<void> => {
    setWorking(true)
    setProblem(null)
    try {
      await work()
    } catch (err) {
      setProblem(problemOf(err))
    }
    setWorking(false)
  }
  useEffect(() => {
    let gone = false
    // Asked with the arc's name, as a copy for it is named after it.
    void window.twilight.storyArcs(id, named).then((x) => !gone && setArcs(x), (err) => !gone && setProblem(problemOf(err)))
    return () => void (gone = true)
  }, [id, named, busy, on?.path])
  const read = (path: string): Promise<void> => run(async () => {
    setRemoving(false)
    const text = await window.twilight.storyArcText(id, path)
    if (text === null) throw new Error('This arc could not be read. Its file was left alone.')
    setReading({ path, text })
  })
  const shown = useCode.getState
  const start = (as: ArcKind): Promise<void> =>
    run(async () => {
      if (!reading) return
      const view = await window.twilight.startStoryArc(id, reading.path, reading.text, as)
      // Yours to leave meanwhile: another session you opened stays open.
      if (shown().current?.id === id) useCode.setState({ current: view })
      await shown().refresh()
      setReading(null)
      if (view.id !== id || !on) onClose()
    })
  const end = (): Promise<void> =>
    run(async () => {
      const view = await window.twilight.endStoryArc(id)
      if (shown().current?.id === id) useCode.setState({ current: view })
      setEnding(false)
    })
  const own = arcs?.templates.find((t) => t.name === template)
  const stuck = busy || working
  return (
    <section
      className="story-accounts story-arcs"
      aria-label="Arcs"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>Arcs with their own rules</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          Done
        </button>
      </div>
      <p className="field-note">A text adventure, a time without powers, a place where other things hold. An arc's rules count while it is on and are gone when it ends. Your profiles stay as they are.</p>
      {problem && (
        <p className="field-note story-opencode-problem" role="alert">
          {problem}
        </p>
      )}
      {on && (
        <div className="story-arc-on">
          <div className="story-place">
            <span>
              <b>{on.name}</b> is on. <span className="field-note">{KINDS.find(([k]) => k === on.kind)![1]}</span>
            </span>
            <span>
              <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working} onClick={() => (reading?.path === on.path ? setReading(null) : void read(on.path))}>
                {reading?.path === on.path ? 'Close' : on.changed ? 'Read the changes' : 'Read it'}
              </button>
              {!ending && (
                <button className="tw-btn tw-btn-sm" disabled={stuck} onClick={() => setEnding(true)}>
                  End the arc
                </button>
              )}
            </span>
          </div>
          {on.changed && <p className="field-note">Its document changed since you agreed to it. The model goes by the one you read until you take up the new one.</p>}
          {ending && (
            <div className="story-account-row" role="group" aria-label="End the arc?">
              <span>Its rules stop counting with your next message. What was written stays.</span>
              <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={stuck} onClick={() => void end()}>
                End it
              </button>
              <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => setEnding(false)}>
                Keep going
              </button>
            </div>
          )}
        </div>
      )}
      {arcs && arcs.arcs.filter((a) => a.path !== on?.path).length > 0 && (
        <div className="story-place-list">
          {arcs.arcs
            .filter((a) => a.path !== on?.path)
            .map((a) => (
              <div key={a.path} className="story-place">
                <span className="story-place-name" title={a.path}>
                  {a.name}
                </span>
                <button className="tw-btn tw-btn-ghost tw-btn-sm" aria-label={`${reading?.path === a.path ? 'Close' : 'Read'} ${a.name}`} disabled={working} onClick={() => (reading?.path === a.path ? setReading(null) : void read(a.path))}>
                  {reading?.path === a.path ? 'Close' : 'Read'}
                </button>
              </div>
            ))}
        </div>
      )}
      {!!arcs?.archived?.length && (
        <details className="story-arc-new">
          <summary>Removed arcs ({arcs.archived.length})</summary>
          {arcs.archived.map((a) => (
            <div key={a.id} className="story-place">
              <span className="story-place-name">{a.name}</span>
              <button type="button" className="tw-btn tw-btn-sm" disabled={stuck} aria-label={`Restore ${a.name}`}
                onClick={() => void run(async () => setArcs(await window.twilight.restoreStoryArc(id, a.id)))}>
                Restore
              </button>
            </div>
          ))}
        </details>
      )}
      {reading && (
        <div className="story-arc-read">
          <pre className="code-output story-rule-text">{reading.text || 'This document is empty, or can no longer be read.'}</pre>
          {on?.path === reading.path ? (
            on.changed && (
              <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={stuck} onClick={() => void start(on.kind)}>
                Use it as it is now
              </button>
            )
          ) : (
            <>
              {!on && (
                <div className="story-modes" role="radiogroup" aria-label="What it is to the story">
                  {KINDS.map(([k, label, says]) => (
                    <label key={k}>
                      <input type="radio" name="story-arc-kind" checked={kind === k} onChange={() => setKind(k)} />
                      <span>
                        <b>{label}</b> <span className="field-note">{says}</span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
              {!on && kind !== 'canon' && arcs && <p className="field-note story-arc-where">The copy is made in {arcs.beside}, and opens as a session of its own. This story isn't touched.</p>}
              <div className="story-account-row">
                {on ? (
                  <span className="field-note">End "{on.name}" before you start another.</span>
                ) : (
                  <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={stuck || !reading.text.trim()} onClick={() => void start(kind)}>
                    {kind === 'canon' ? 'Start this arc' : 'Copy the story and start'}
                  </button>
                )}
                <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working || !reading.text.trim()} title="For other arcs, in any of your stories" onClick={() => void run(async () => setArcs(await window.twilight.keepArcTemplate(id, reading.path)))}>
                  Keep as a template
                </button>
                {!removing && (
                  <button type="button" className="tw-btn tw-btn-ghost tw-btn-sm" disabled={stuck} onClick={() => setRemoving(true)}>
                    Remove arc…
                  </button>
                )}
              </div>
              {removing && (
                <div role="group" aria-label="Remove arc?">
                  <p className="field-note">Move “{named}” to Removed arcs? You can restore it here. Chapters and progress stay where they are.</p>
                  <div className="story-account-row">
                    <button className="tw-btn tw-btn-sm" disabled={stuck} onClick={() => setRemoving(false)}>Keep it</button>
                    <button className="tw-btn tw-btn-sm" disabled={stuck} onClick={() => void run(async () => {
                      setArcs(await window.twilight.archiveStoryArc(id, reading.path, reading.text))
                      setReading(null)
                      setRemoving(false)
                    })}>Move to archive</button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
      <details className="story-arc-new" open={arcs ? !arcs.arcs.length : false}>
        <summary>Make a new arc</summary>
        <label htmlFor="story-arc-about">Say what you have in mind, and the model writes it up for you to read</label>
        <textarea id="story-arc-about" className="tw-input" rows={3} placeholder="Three days in the drowned city. Nobody has powers there, and the tide decides when they can leave." value={about} onChange={(e) => setAbout(e.target.value)} />
        <div className="story-account-row">
          <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={!about.trim()} onClick={() => onAsk(ask(about))}>
            Have it written up
          </button>
          <span className="field-note">This puts the request in the message box.</span>
        </div>
        <form
          className="story-arc-from"
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => {
              const made = await window.twilight.makeStoryArc(id, name, template || arcs!.templates[0].name)
              setArcs(made.arcs)
              setName('')
              setReading({ path: made.path, text: (await window.twilight.storyArcText(id, made.path)) ?? '' })
            })
          }}
        >
          <label htmlFor="story-arc-name">Or fill in a template yourself</label>
          <div className="story-account-row">
            <input id="story-arc-name" className="tw-input" maxLength={60} placeholder="Name of the arc" value={name} onChange={(e) => setName(e.target.value)} />
            <select className="code-model" aria-label="Template" title={own?.about} value={template || (arcs?.templates[0]?.name ?? '')} onChange={(e) => setTemplate(e.target.value)}>
              {arcs?.templates.map((t) => (
                <option key={t.name} value={t.name} title={t.about}>
                  {t.name}
                  {t.own ? ' (yours)' : ''}
                </option>
              ))}
            </select>
            <button className="tw-btn tw-btn-sm" type="submit" disabled={stuck || !name.trim() || !arcs}>
              Make it
            </button>
            {own?.own && (
              <button
                className="tw-btn tw-btn-ghost tw-btn-sm"
                type="button"
                disabled={working}
                onClick={() =>
                  void run(async () => {
                    setArcs(await window.twilight.dropArcTemplate(id, own.name))
                    setTemplate('')
                  })
                }
              >
                Take this template off
              </button>
            )}
          </div>
          <span className="field-note">It is put in the story's folder, under {ARCS}. Write in it with any editor, then read and start it here.</span>
        </form>
      </details>
    </section>
  )
}
