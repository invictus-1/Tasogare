import { useEffect, useState } from 'react'
import { AGENT_READS, AGENT_TIMES, claudeModelOf, timeName, timesWith, type AgentBook, type DesignedAgent, type StoryAgent, type StoryModel, type StoryView } from '@shared/story'
import { panel } from '../focus'
import { keptMap } from '../typed'
import { t, tx } from '@/words'

const modes: [StoryAgent['when'], string, string][] = [
  ['off', t('Off||a helper'), t('Keep the tracker here without making requests.')],
  ['manual', t('Manual'), t('Only when you choose Run now.')],
  ['needed', t('When needed'), t('The writer sees the job and can ask once per turn. It receives the result.')],
  ['every', t('Every turn'), t('Update after each successful reply.')]
]
const fresh = (): StoryAgent => ({
  id: '', version: '', name: '', job: '', when: 'off', scope: '', seconds: 60, model: '', share: false, tracker: ''
})
type Draft = { agent: StoryAgent; brief: string; dirty: boolean }
// Preserve unfinished edits when switching panels. Keep them out of the transcript.
const drafts = keptMap<Draft>('twilight.typed.agents')
const last = (book: AgentBook): StoryAgent =>
  [...book.agents].sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0))[0] ?? fresh()

export function StoryAgents({ id, story, models, busy, canWrite, start, onClose }: {
  id: string; story: StoryView; models: StoryModel[]; busy: boolean; canWrite: boolean
  /** An agent the writer proposed, opened here to change before it is saved. */
  start?: StoryAgent
  onClose: () => void
}) {
  const current = story.agentBook
  const cache = id + '/' + current?.storyKey
  const [book, setBook] = useState(current)
  const [draft, setDraft] = useState<Draft>(() => {
    if (start) {
      const opened = { agent: start, brief: '', dirty: true }
      drafts.set(cache, opened)
      return opened
    }
    const kept = drafts.get(cache)
    if (kept?.dirty) return kept
    const selected = current?.agents.find(b => b.id === kept?.agent.id)
    return { agent: selected ?? (current ? last(current) : fresh()), brief: kept?.brief ?? '', dirty: false }
  })
  const [working, setWorking] = useState(false)
  const [notice, tell] = useState('')
  const [problem, warn] = useState('')
  const [preview, propose] = useState<DesignedAgent | null>(null)
  const [seen, setSeen] = useState(current)
  // The story's text files, to choose what an agent reads too: a status chart, say.
  const [files, setFiles] = useState<string[]>([])
  useEffect(() => {
    void window.twilight.storyPlaces(id).then((all) => setFiles(all.filter((x) => !x.folder && !x.rule).map((x) => x.path)), () => {})
  }, [id])
  if (current && JSON.stringify(current) !== JSON.stringify(seen)) {
    setSeen(current)
    setBook(current)
    if (!draft.dirty && draft.agent.id) {
      const latest = current.agents.find(a => a.id === draft.agent.id)
      if (latest) setDraft({ ...draft, agent: latest })
    }
  }
  if (!book || !current || book.storyKey !== current.storyKey)
    return <section className="story-accounts"><p>{t('Reopen the story to check its agents. No tracker was changed.')}</p><button onClick={onClose}>{t('Done')}</button></section>

  const { agent: a, brief, dirty } = draft
  const edit = (changes: Partial<StoryAgent>, idea = brief): void => {
    const next = { agent: { ...a, ...changes }, brief: idea, dirty: true }
    drafts.set(cache, next)
    setDraft(next)
    tell('')
    warn('')
  }
  // The idea for a draft isn't part of the agent, so typing one never holds the list.
  const think = (idea: string): void => {
    const next = { ...draft, brief: idea }
    drafts.set(cache, next)
    setDraft(next)
  }
  const select = (agent: StoryAgent): void => {
    const next = { agent, brief: '', dirty: false }
    drafts.set(cache, next)
    setDraft(next)
    propose(null)
    tell('')
    warn('')
  }
  const blocked = working || busy
  const expired = !!a.scope && a.scope !== book.scope
  const stale = !!a.id && !book.agents.some(b => b.version === a.version && b.id === a.id)
  const act = async (type: 'save' | 'run' | 'undo' | 'design'): Promise<void> => {
    if (blocked) return
    setWorking(true)
    tell(type === 'design' ? t('Drafting the agent…') : type === 'run' ? t('Checking the latest turn…') : t('Saving…'))
    warn('')
    try {
      if (type === 'design') {
        propose(await window.twilight.designStoryAgent(id, brief))
        tell(t('Read the draft and choose whether to use it.'))
        return
      }
      const next = await window.twilight.updateStoryAgent(id, type === 'save'
        ? { type, agent: a, storyKey: book.storyKey }
        : { type, id: a.id, version: a.version, storyKey: book.storyKey })
      setBook(next)
      const saved = next.agents.find(b => a.id ? a.id === b.id : a.name.trim() === b.name)
      if (saved) select(saved)
      const changed = saved?.tracker === a.tracker ? t('Its tracker is unchanged.') : t('Its tracker was updated: compare it with the previous version below.')
      tell(type === 'save' ? t('Saved for this story.') : type === 'undo' ? t('Previous tracker restored.') :
        next.notes ? t('Its notes: {notes} · {changed}', { notes: next.notes, changed }) : t('It ran and has nothing to add. {changed}', { changed }))
    } catch (e) {
      warn(e instanceof Error ? e.message : t('Could not finish. Your edits are still here.'))
      tell('')
    } finally { setWorking(false) }
  }
  return (
    <section className="story-accounts story-cast story-agents" {...panel} aria-label={t('Custom agents')} onKeyDown={e => {
      if (e.key === 'Escape') { e.stopPropagation(); if (!working) onClose() }
    }}>
      <div className="story-accounts-head">
        <b>{t('Custom agents')}</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working} onClick={onClose}>{t('Done')}</button>
      </div>
      <p className="field-note">{book.agents.length ? t("This story's agents ({n}). Choose one to change it, run it or turn it off.", { n: book.agents.length }) : t('This story has no agents yet. Make one below, or ask the writer to propose one.')}</p>
      <div className="agent-list" role="list" aria-label={t("This story's agents")}>
        {book.agents.map(b => (
          <button key={b.id} role="listitem" className="agent-pick" aria-current={a.id === b.id || undefined} disabled={(dirty && a.id !== b.id) || working} onClick={() => a.id !== b.id && select(b)}>
            <b>{b.name}</b>
            <span className="field-note">{b.scope && b.scope !== book.scope ? t('Paused||an agent') : modes.find(m => m[0] === b.when)?.[1]}</span>
          </button>
        ))}
        <button role="listitem" className="agent-pick agent-new" aria-current={!a.id || undefined} disabled={(dirty && !!a.id) || working} onClick={() => a.id && select(fresh())}>
          <b>{t('+ New agent')}</b>
        </button>
      </div>
      {dirty && <div className="agent-row">
        <span className="field-note">{t('Save or revert your edits to open another agent.')}</span>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working} onClick={() => select(book.agents.find(b => b.id === a.id) ?? fresh())}>{t('Revert edits')}</button>
      </div>}
      {stale && <p role="alert">{t('A newer version is available. Copy your edits before choosing Revert edits.')}</p>}
      {expired && <p className="field-note">{t('Paused. This agent was only for {arc}. Choose another scope to use it again.', { arc: a.arcName ?? '' })}</p>}
      <label className="field">{t('Agent name')}<input id="agent-name" value={a.name} disabled={working} maxLength={60} placeholder={t('Harbour watch')} onChange={e => edit({ name: e.target.value })} /></label>
      <details open={(!a.id && !start) || undefined}>
        <summary>{t("Describe it and let the story's model draft it")}</summary>
        <label className="field">{t('What should it do?')}
          <textarea id="agent-brief" disabled={working} value={brief} rows={3} maxLength={2400} placeholder={t('Track who knows each secret and when they learned it. Run when the writer needs it.')} onChange={e => { propose(null); think(e.target.value) }} />
        </label>
        <div className="agent-row">
          <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={blocked || !canWrite || !brief.trim()} onClick={() => void act('design')}>{t('Draft agent')}</button>
          <span className="field-note">{t('Sends only this idea. Read the draft before saving.')}</span>
        </div>
        {preview && <>
          <div className="agent-preview" aria-label={t('Drafted agent')}>
            {preview.name && <p><b>{preview.name}</b> · {modes.find(m => m[0] === preview.when)?.[1]}</p>}
            <pre>{preview.job}</pre>
          </div>
          <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={blocked} onClick={() => {
            // A name you typed stays; an agent that's already saved keeps when it runs.
            edit({ job: preview.job, ...(preview.name && !a.name.trim() ? { name: preview.name } : {}), ...(a.id ? {} : { when: preview.when }) })
            propose(null)
          }}>{t('Use this draft')}</button>
        </>}
      </details>
      <label className="field">{t('Instructions')}<textarea id="agent-job" disabled={working} value={a.job} maxLength={2400} rows={3} onChange={e => edit({ job: e.target.value })} /></label>
      <div className="story-modes" role="radiogroup" aria-label={t('When to run')}>
        {modes.map(([when, label, about]) => (
          <label key={when}>
            <input name="agent-mode" type="radio" value={when} disabled={working} checked={a.when === when} onChange={() => edit({ when })}/>
            <span><b>{label}</b> <span className="field-note">{about}</span></span>
          </label>
        ))}
      </div>
      <div className="story-cast-set">
        <label>{t('Scope')}
          <select id="agent-scope" disabled={working} className="code-model" value={a.scope} onChange={e => edit({ scope: e.target.value })}>
            <option value="">{t('This story')}</option>
            {expired && <option value={a.scope}>{t('Previous arc · paused')}</option>}
            {book.scope && <option value={book.scope}>{t('This arc only · {name}', { name: story.arc?.name ?? '' })}</option>}
          </select>
        </label>
        <label>{t('Time limit')}
          <select className="code-model" disabled={working} value={a.seconds} onChange={e => edit({ seconds: Number(e.target.value) })}>
            {timesWith(AGENT_TIMES, a.seconds).map(s => <option key={s} value={s}>{timeName(s)}</option>)}
          </select>
        </label>
        {story.runner === 'claude' && <label>{t('Model')}
          <select className="code-model" disabled={working} value={a.model} onChange={e => edit({ model: e.target.value })}>
            <option value="">{t("The story's own")}</option>
            {a.model && !models.some(m => m.value === a.model) && <option value={a.model}>{claudeModelOf(models, a.model)?.name ?? a.model}</option>}
            {models.map(m => <option key={m.value} value={m.value}>{m.name}</option>)}
          </select>
        </label>}
      </div>
      {(a.when === 'needed' || a.when === 'every') && <label className="check">
        <input type="checkbox" checked={a.share} disabled={working} onChange={e => edit({ share: e.target.checked })}/>
        {t('Also share this tracker with the writer at the start of every turn')}
      </label>}
      <div className="field agent-reads">
        <span>{tx('Also reads <small>· the draft always goes with these, up to {n} files</small>', { small: (s) => <span className="field-note">{s}</span>, n: AGENT_READS })}</span>
        {(a.reads ?? []).map((p) => (
          <span key={p} className="agent-read">
            {p}
            <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working} aria-label={t('Stop reading {path}', { path: p })} onClick={() => edit({ reads: (a.reads ?? []).filter((x) => x !== p) })}>{t('Remove')}</button>
          </span>
        ))}
        {(a.reads?.length ?? 0) < AGENT_READS && (
          <select id="agent-reads" className="code-model" disabled={working} value="" onChange={(e) => e.target.value && edit({ reads: [...(a.reads ?? []), e.target.value] })}>
            <option value="">{t('Add a file, like a status chart…')}</option>
            {files.filter((p) => !a.reads?.includes(p)).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        )}
      </div>
      <label className="field">{t('Tracker · only for this agent')}
        <textarea id="agent-tracker" rows={4} maxLength={6000} disabled={working} value={a.tracker} placeholder={t('Start empty or add what you already know.')} onChange={e => edit({ tracker: e.target.value })}/>
      </label>
      {a.previous !== undefined && <details>
        <summary>{t('Previous tracker')}</summary><pre className="agent-preview">{a.previous || t('Empty||a tracker')}</pre>
      </details>}
      <p className="field-note">{t("Each run sends the job, tracker, latest message with available reply text and saved scenes, the draft and the files it reads to the selected model. It answers with notes for the writer, which aren't kept, and its tracker. Extra requests can cost money. No other file access. Undo restores one tracker update. It cannot recall shared text.")}</p>
      <div className="agent-row">
        <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={!dirty || blocked || stale || !a.name.trim() || !a.job.trim()} onClick={() => void act('save')}>{t('Save agent')}</button>
        {a.id && <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={blocked || stale || dirty || expired || !canWrite || a.when === 'off'} onClick={() => void act('run')}>{t('Run now')}</button>}
        {a.previous !== undefined && <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={blocked || stale || dirty} onClick={() => void act('undo')}>{t('Undo update')}</button>}
        {working && <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void window.twilight.stopCode(id)}>{t('Stop')}</button>}
      </div>
      {problem && <p role="alert">{problem}</p>}
      <p className="field-note" role="status">{notice || (!canWrite ? t('Choose a working story model and accept the story rules to run agents.') : dirty ? t('Unsaved edits stay in this window until you close Tasogare.') : '')}</p>
    </section>
  )
}
