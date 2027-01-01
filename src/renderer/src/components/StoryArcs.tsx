import { useEffect, useState } from 'react'
import type { DiffLine } from '@shared/code'
import { ARCS, type ArcFile, type ArcKind, type ArcWaiting, type StoryArcs as Arcs, type StoryView } from '@shared/story'
import { asks, backTo, panel } from '../focus'
import { useCode } from '../codeStore'
import { arcDraftOf, setArcDraft, type ArcDraft } from '../sessionDrafts'
import { Diff } from './CodeView'
import { again, key, t, tn, tx } from '@/words'

// Arcs with rules of their own for a while. You read an arc's document and start it; a canon one is
// written in the story itself, any other in a copy of it, which opens as a session of its own.

const KINDS: [ArcKind, string, string][] = [
  ['canon', t('Canon'), t('It happens in this story. Its rules end with it, and what happened stays.')],
  ['alternate', t('Another timeline'), t('It goes its own way from here, in a copy of the story.')],
  ['aside', t('Not canon'), t('An episode that never counts, in a copy of the story.')],
  ['standalone', t('By itself'), t('The same people and world without anything that has happened, in a copy without chapters, notes and memory.')]
]

/** What happened to a file of an arc that waits for you. */
export const HOW: Record<ArcWaiting['how'], string> = { changed: t('changed'), new: t('new||a file'), removed: t('removed') }

/** What a file is to its arc. */
const ROLES: Record<ArcFile['role'], string> = { own: t('of this arc'), shared: t('shared by arcs'), record: t('kept while it is on, no rule') }

interface Reading {
  path: string
  text: string
  files: ArcFile[]
  /** What waits for you, of the arc that is on. */
  changes: (ArcWaiting & { mark: string; diff: DiffLine[] })[]
}

/** An arc's files besides its main document, each to open. */
function Files({ id, path, files }: { id: string; path: string; files: ArcFile[] }) {
  const [open, setOpen] = useState<Record<string, string | null>>({})
  const toggle = (file: string): void => {
    if (file in open) return setOpen(({ [file]: _, ...rest }) => rest)
    void window.twilight.storyArcFileText(id, path, file).then((text) => setOpen((now) => ({ ...now, [file]: text })), () => setOpen((now) => ({ ...now, [file]: null })))
  }
  return (
    <div className="story-arc-others" role="group" aria-label={t('Other files of this arc')}>
      <b>{t('Other files of this arc')}</b>
      <p className="field-note">{t('The model gets this list with the document above, and opens a file when the story needs it.')}</p>
      {files.map((f) => (
        <div key={f.path}>
          <div className="story-place">
            <span className="story-place-name">
              <span>
                {f.path} <span className="field-note">{ROLES[f.role]} · {tn('{n} words', f.words, { one: '{n} word' })}</span>
              </span>
            </span>
            <button className="tw-btn tw-btn-ghost tw-btn-sm" aria-expanded={f.path in open} aria-label={f.path in open ? t('Close {name}', { name: f.path }) : t('Read {name}', { name: f.path })} onClick={() => toggle(f.path)}>
              {f.path in open ? t('Close') : t('Read it')}
            </button>
          </div>
          {f.path in open && <pre className="code-output story-rule-text">{open[f.path] || t('This document is empty, or can no longer be read.')}</pre>}
        </div>
      ))}
    </div>
  )
}

/** Tasogare's own templates are chosen by their English names (storyArcs.ts). */
const TEMPLATES = [key('Text adventure'), key('Without their powers'), key('A place with its own rules'), key('Empty')]

const problemOf = (err: unknown): string => (err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : String(err))

/** Takes back an arc you started and sent nothing in. One in a copy asks first, as the copy goes with it. */
export function CancelArc({ how, busy }: { how: 'here' | 'copy'; busy: boolean }) {
  const [asking, setAsking] = useState(false)
  const [kept, setKept] = useState(false)
  const cancel = (): void => {
    setAsking(false)
    void useCode.getState().cancelArc()
  }
  if (asking)
    return (
      <span role="group" aria-label={t('Cancel the arc?')} {...asks}>
        {t('The copy of the story made for it goes to the Recycle Bin, and you are back in the story itself.')}{' '}
        <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={busy} onClick={cancel}>
          {t('Cancel the arc')}
        </button>{' '}
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => (setAsking(false), setKept(true))}>
          {t('Keep it')}
        </button>
      </span>
    )
  return (
    <button className="tw-btn tw-btn-sm" {...backTo(kept)} disabled={busy} title={t('As if it had not been started. The model never hears of it.')} onClick={() => (how === 'copy' ? setAsking(true) : cancel())}>
      {t('Cancel the arc')}
    </button>
  )
}

export function StoryArcs({ id, story, busy, canWrite, open, onClose }: { id: string; story: StoryView; busy: boolean; canWrite: boolean; /** The document to begin with, such as one that changed. */ open?: string; onClose: () => void }) {
  const on = story.arc
  const [arcs, setArcs] = useState<Arcs | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [reading, setReading] = useState<Reading | null>(null)
  const [kind, setKind] = useState<ArcKind>('canon')
  const [form, setForm] = useState<ArcDraft>(() => arcDraftOf(id) ?? { name: '', about: '', template: '', pasted: '', result: '', premade: false })
  const [writing, setWriting] = useState(false)
  const { about, name, template, pasted, result, premade } = form
  const change = (patch: Partial<ArcDraft>): void => {
    const next = { ...form, ...patch }
    setArcDraft(id, next)
    setForm(next)
  }
  const [removing, setRemoving] = useState(false)
  const [ending, setEnding] = useState(false)
  /** The question last answered with no, whose button comes back. */
  const [kept, setKept] = useState<'end' | 'remove' | null>(null)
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
    const mine = on?.path === path
    const [text, files, changes] = await Promise.all([window.twilight.storyArcText(id, path), window.twilight.storyArcFiles(id, path), mine ? window.twilight.storyArcChanges(id) : []])
    if (text === null && !changes.length) throw new Error(t('This arc could not be read. Its file was left alone.'))
    setReading({ path, text: text ?? '', files, changes })
  })
  useEffect(() => {
    if (open) void read(open)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])
  const shown = useCode.getState
  const start = (as: ArcKind): Promise<void> =>
    run(async () => {
      if (!reading) return
      const view = await window.twilight.startStoryArc(id, reading.path, reading.text, as, Object.fromEntries(reading.files.filter((f) => f.role !== 'record').map((f) => [f.path, f.mark])))
      // Yours to leave meanwhile: another session you opened stays open.
      if (shown().current?.id === id) useCode.setState({ current: view })
      await shown().refresh()
      setReading(null)
      if (view.id !== id || !on) onClose()
    })
  const accept = (): Promise<void> =>
    run(async () => {
      if (!reading) return
      const view = await window.twilight.acceptStoryArc(id, Object.fromEntries(reading.changes.map((c) => [c.path, c.mark])))
      if (shown().current?.id === id) useCode.setState({ current: view })
      setReading(null)
    })
  const end = (): Promise<void> =>
    run(async () => {
      const view = await window.twilight.endStoryArc(id)
      if (shown().current?.id === id) useCode.setState({ current: view })
      setEnding(false)
    })
  const own = arcs?.templates.find((x) => x.name === template)
  const stuck = busy || working
  return (
    <section
      className="story-accounts story-arcs"
      {...panel}
      aria-label={t('Arcs')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>{t('Arcs with their own rules')}</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          {t('Done')}
        </button>
      </div>
      <p className="field-note">{t("A text adventure, a time without powers, a place where other things hold. An arc's rules count while it is on and are gone when it ends. Your profiles stay as they are.")}</p>
      {problem && (
        <p className="field-note story-opencode-problem" role="alert">
          {problem}
        </p>
      )}
      {on && (
        <div className="story-arc-on">
          <div className="story-place">
            <span>
              {tx('<b>{name}</b> is on. <span>{what}</span>', { b: (s) => <b>{s}</b>, name: on.name, span: (s) => <span className="field-note">{s}</span>, what: KINDS.find(([k]) => k === on.kind)![1] })}
            </span>
            <span>
              <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working} onClick={() => (reading?.path === on.path ? setReading(null) : void read(on.path))}>
                {reading?.path === on.path ? t('Close') : on.changed ? t('Read the changes') : t('Read it')}
              </button>
              {story.arcUnsent && <CancelArc how={story.arcUnsent} busy={stuck} />}
              {!ending && story.arcUnsent !== 'here' && (
                <button className="tw-btn tw-btn-sm" {...backTo(kept === 'end')} disabled={stuck} onClick={() => setEnding(true)}>
                  {t('End the arc')}
                </button>
              )}
            </span>
          </div>
          {on.changed && <p className="field-note">{t('Files of it changed since you agreed to them. The model goes by the versions you agreed to until you take up the new ones.')}</p>}
          {ending && (
            <div className="story-account-row" role="group" aria-label={t('End the arc?')} {...asks}>
              <span>{t('Its rules stop counting with your next message. What was written stays.')}</span>
              <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={stuck} onClick={() => void end()}>
                {t('End it')}
              </button>
              <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => (setEnding(false), setKept('end'))}>
                {t('Keep going')}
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
                <button className="tw-btn tw-btn-ghost tw-btn-sm" aria-label={reading?.path === a.path ? t('Close {name}', { name: a.name }) : t('Read {name}', { name: a.name })} disabled={working} onClick={() => (reading?.path === a.path ? setReading(null) : void read(a.path))}>
                  {reading?.path === a.path ? t('Close') : t('Read||an arc')}
                </button>
              </div>
            ))}
        </div>
      )}
      {!!arcs?.archived?.length && (
        <details className="story-arc-new">
          <summary>{t('Removed arcs ({n})', { n: arcs.archived.length })}</summary>
          {arcs.archived.map((a) => (
            <div key={a.id} className="story-place">
              <span className="story-place-name">{a.name}</span>
              <button type="button" className="tw-btn tw-btn-sm" disabled={stuck} aria-label={t('Restore {name}', { name: a.name })}
                onClick={() => void run(async () => setArcs(await window.twilight.restoreStoryArc(id, a.id)))}>
                {t('Restore')}
              </button>
            </div>
          ))}
        </details>
      )}
      {reading && (
        <div className="story-arc-read">
          {on?.path === reading.path && reading.changes.length > 0 && (
            <div className="story-arc-changes" role="group" aria-label={t('What changed')}>
              {reading.changes.map((c) => (
                <div key={c.path}>
                  <b>{t('{file}: {how}', { file: c.path, how: HOW[c.how] })}</b>
                  <Diff lines={c.diff} />
                </div>
              ))}
              <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={stuck} onClick={() => void accept()}>
                {t('Use it as it is now')}
              </button>
            </div>
          )}
          <pre className="code-output story-rule-text">{reading.text || t('This document is empty, or can no longer be read.')}</pre>
          {reading.files.length > 0 && <Files key={reading.path} id={id} path={reading.path} files={reading.files} />}
          {on?.path === reading.path ? null : (
            <>
              {!on && (
                <div className="story-modes" role="radiogroup" aria-label={t('What it is to the story')}>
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
              {!on && kind !== 'canon' && arcs && <p className="field-note story-arc-where">{t("The copy is made in {folder}, and opens as a session of its own. This story isn't touched.", { folder: arcs.beside })}</p>}
              <div className="story-account-row">
                {on ? (
                  <span className="field-note">{t('End "{name}" before you start another.', { name: on.name })}</span>
                ) : (
                  <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={stuck || !reading.text.trim()} onClick={() => void start(kind)}>
                    {kind === 'canon' ? t('Start this arc') : t('Copy the story and start')}
                  </button>
                )}
                <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working || !reading.text.trim()} title={t('For other arcs, in any of your stories')} onClick={() => void run(async () => setArcs(await window.twilight.keepArcTemplate(id, reading.path)))}>
                  {t('Keep as a template')}
                </button>
                {!removing && (
                  <button type="button" className="tw-btn tw-btn-ghost tw-btn-sm" {...backTo(kept === 'remove')} disabled={stuck} onClick={() => setRemoving(true)}>
                    {t('Remove arc…')}
                  </button>
                )}
              </div>
              {removing && (
                <div role="group" aria-label={t('Remove arc?')} {...asks}>
                  <p className="field-note">{t('Move “{name}” to Removed arcs? You can restore it here. Chapters and progress stay where they are.', { name: named })}</p>
                  <div className="story-account-row">
                    <button className="tw-btn tw-btn-sm" disabled={stuck} onClick={() => (setRemoving(false), setKept('remove'))}>{t('Keep it')}</button>
                    <button className="tw-btn tw-btn-sm" disabled={stuck} onClick={() => void run(async () => {
                      setArcs(await window.twilight.archiveStoryArc(id, reading.path, reading.text))
                      setReading(null)
                      setRemoving(false)
                    })}>{t('Move to archive')}</button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
      <details className="story-arc-new" open={!!(about || pasted || result || (arcs && !arcs.arcs.length))}>
        <summary>{t('Make a new arc')}</summary>
        <div className="story-arc-from">
          <label htmlFor="story-arc-name">{t('Name of the arc')}</label>
          <div className="story-account-row">
            <input id="story-arc-name" className="tw-input" maxLength={60} placeholder={t('The drowned city')} disabled={working} value={name} onChange={(e) => change({ name: e.target.value })} />
            <label><input type="checkbox" checked={premade} disabled={working} onChange={(e) => change({ premade: e.target.checked })} /> {t('Pre-made arc')}</label>
          </div>
          {premade ? (
            <>
              <label htmlFor="story-arc-paste">{t('Paste the complete arc. No model is used.')}</label>
              <textarea id="story-arc-paste" className="tw-input" rows={9} disabled={working} value={pasted} onChange={(e) => change({ pasted: e.target.value })} />
            </>
          ) : (
            <>
              <label htmlFor="story-arc-about">{t('Say what you have in mind')}</label>
              <textarea id="story-arc-about" className="tw-input" rows={4} disabled={working} placeholder={t('Three days in the drowned city. Nobody has powers there, and the tide decides when they can leave.')} value={about} onChange={(e) => change({ about: e.target.value })} />
              <div className="story-account-row">
                <select className="code-model" aria-label={t('Template')} title={own?.about} disabled={working} value={template || (arcs?.templates[0]?.name ?? '')} onChange={(e) => change({ template: e.target.value })}>
                  {arcs?.templates.map((x) => <option key={x.name} value={x.name} title={x.about}>{x.own ? t('{name} (yours)', { name: x.name }) : again(x.name, TEMPLATES)}</option>)}
                </select>
                <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={stuck || !name.trim() || !about.trim() || !arcs?.templates.length || !canWrite} onClick={() => void run(async () => {
                  const draft = arcDraftOf(id)
                  setWriting(true)
                  try {
                    const text = await window.twilight.writeArcDraft(id, name, template || arcs!.templates[0].name, about)
                    if (arcDraftOf(id) === draft) change({ result: text })
                  } finally {
                    setWriting(false)
                  }
                })}>
                  {writing ? t('Writing…') : result ? t('Rewrite draft') : t('Make it')}
                </button>
                {writing && <button className="tw-btn tw-btn-sm" onClick={() => void window.twilight.stopCode(id)}>{t('Stop')}</button>}
                {own?.own && (
                  <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working} onClick={() => void run(async () => {
                    setArcs(await window.twilight.dropArcTemplate(id, own.name))
                    change({ template: '' })
                  })}>{t('Take this template off')}</button>
                )}
              </div>
              <p className="field-note" role="status">
                {!canWrite ? t('Choose a working story model and accept the story rules first.') : t('Your story model receives the name, idea and template. Normal model costs apply. Read and edit the draft before saving.')}
              </p>
              {result !== '' && (
                <>
                  <label htmlFor="story-arc-result">{t('Review your arc')}</label>
                  <textarea id="story-arc-result" className="tw-input" rows={10} disabled={working} value={result} onChange={(e) => change({ result: e.target.value })} />
                </>
              )}
            </>
          )}
          {(premade || result !== '') && (
            <div className="story-account-row">
              <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={stuck || !name.trim() || !(premade ? pasted : result).trim()} onClick={() => void run(async () => {
                const draft = arcDraftOf(id)
                const made = await window.twilight.saveWrittenArc(id, name, premade ? pasted : result)
                const saved = await window.twilight.storyArcText(id, made.path)
                if (!saved) throw new Error(t('The arc was saved but could not be read back. Check its file before trying again.'))
                setArcs(made.arcs)
                setRemoving(false)
                setReading({ path: made.path, text: saved, files: await window.twilight.storyArcFiles(id, made.path), changes: [] })
                if (arcDraftOf(id) === draft) change(premade ? { pasted: '', name: '' } : { result: '', about: '', name: '' })
              })}>{t('Save arc')}</button>
              <span className="field-note">{t('Saving puts it in {folder}. You decide when to start it.', { folder: ARCS })}</span>
            </div>
          )}
        </div>
      </details>
    </section>
  )
}
