import { useEffect, useState } from 'react'
import { AGENT_READS, AGENT_TIMES, claudeModelOf, timeName, timesWith, type AgentBook, type DesignedAgent, type StoryAgent, type StoryModel, type StoryView } from '@shared/story'
import { keptMap } from '../typed'

const modes: [StoryAgent['when'], string, string][] = [
  ['off', 'Off', 'Keep the tracker here without making requests.'],
  ['manual', 'Manual', 'Only when you choose Run now.'],
  ['needed', 'When needed', 'The writer sees the job and can ask once per turn. It receives the result.'],
  ['every', 'Every turn', 'Update after each successful reply.']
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
    return <section className="story-accounts"><p>Reopen the story to check its agents. No tracker was changed.</p><button onClick={onClose}>Done</button></section>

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
    tell(type === 'design' ? 'Drafting the agent…' : type === 'run' ? 'Checking the latest turn…' : 'Saving…')
    warn('')
    try {
      if (type === 'design') {
        propose(await window.twilight.designStoryAgent(id, brief))
        tell('Read the draft and choose whether to use it.')
        return
      }
      const next = await window.twilight.updateStoryAgent(id, type === 'save'
        ? { type, agent: a, storyKey: book.storyKey }
        : { type, id: a.id, version: a.version, storyKey: book.storyKey })
      setBook(next)
      const saved = next.agents.find(b => a.id ? a.id === b.id : a.name.trim() === b.name)
      if (saved) select(saved)
      const changed = saved?.tracker === a.tracker ? 'Its tracker is unchanged.' : 'Its tracker was updated: compare it with the previous version below.'
      tell(type === 'save' ? 'Saved for this story.' : type === 'undo' ? 'Previous tracker restored.' :
        next.notes ? `Its notes: ${next.notes} · ${changed}` : `It ran and has nothing to add. ${changed}`)
    } catch (e) {
      warn(e instanceof Error ? e.message : 'Could not finish. Your edits are still here.')
      tell('')
    } finally { setWorking(false) }
  }
  return (
    <section className="story-accounts story-cast story-agents" aria-label="Custom agents" onKeyDown={e => {
      if (e.key === 'Escape') { e.stopPropagation(); if (!working) onClose() }
    }}>
      <div className="story-accounts-head">
        <b>Custom agents</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working} onClick={onClose}>Done</button>
      </div>
      <p className="field-note">{book.agents.length ? `This story's agents (${book.agents.length}). Choose one to change it, run it or turn it off.` : 'This story has no agents yet. Make one below, or ask the writer to propose one.'}</p>
      <div className="agent-list" role="list" aria-label="This story's agents">
        {book.agents.map(b => (
          <button key={b.id} role="listitem" className="agent-pick" aria-current={a.id === b.id || undefined} disabled={(dirty && a.id !== b.id) || working} onClick={() => a.id !== b.id && select(b)}>
            <b>{b.name}</b>
            <span className="field-note">{b.scope && b.scope !== book.scope ? 'Paused' : modes.find(m => m[0] === b.when)?.[1]}</span>
          </button>
        ))}
        <button role="listitem" className="agent-pick agent-new" aria-current={!a.id || undefined} disabled={(dirty && !!a.id) || working} onClick={() => a.id && select(fresh())}>
          <b>+ New agent</b>
        </button>
      </div>
      {dirty && <div className="agent-row">
        <span className="field-note">Save or revert your edits to open another agent.</span>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working} onClick={() => select(book.agents.find(b => b.id === a.id) ?? fresh())}>Revert edits</button>
      </div>}
      {stale && <p role="alert">A newer version is available. Copy your edits before choosing Revert edits.</p>}
      {expired && <p className="field-note">Paused. This agent was only for {a.arcName}. Choose another scope to use it again.</p>}
      <label className="field">Agent name<input id="agent-name" value={a.name} disabled={working} maxLength={60} placeholder="Harbour watch" onChange={e => edit({ name: e.target.value })} /></label>
      <details open={(!a.id && !start) || undefined}>
        <summary>Describe it and let the story's model draft it</summary>
        <label className="field">What should it do?
          <textarea id="agent-brief" disabled={working} value={brief} rows={3} maxLength={2400} placeholder="Track who knows each secret and when they learned it. Run when the writer needs it." onChange={e => { propose(null); think(e.target.value) }} />
        </label>
        <div className="agent-row">
          <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={blocked || !canWrite || !brief.trim()} onClick={() => void act('design')}>Draft agent</button>
          <span className="field-note">Sends only this idea. Read the draft before saving.</span>
        </div>
        {preview && <>
          <div className="agent-preview" aria-label="Drafted agent">
            {preview.name && <p><b>{preview.name}</b> · {modes.find(m => m[0] === preview.when)?.[1]}</p>}
            <pre>{preview.job}</pre>
          </div>
          <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={blocked} onClick={() => {
            // A name you typed stays; an agent that's already saved keeps when it runs.
            edit({ job: preview.job, ...(preview.name && !a.name.trim() ? { name: preview.name } : {}), ...(a.id ? {} : { when: preview.when }) })
            propose(null)
          }}>Use this draft</button>
        </>}
      </details>
      <label className="field">Instructions<textarea id="agent-job" disabled={working} value={a.job} maxLength={2400} rows={3} onChange={e => edit({ job: e.target.value })} /></label>
      <div className="story-modes" role="radiogroup" aria-label="When to run">
        {modes.map(([when, label, about]) => (
          <label key={when}>
            <input name="agent-mode" type="radio" value={when} disabled={working} checked={a.when === when} onChange={() => edit({ when })}/>
            <span><b>{label}</b> <span className="field-note">{about}</span></span>
          </label>
        ))}
      </div>
      <div className="story-cast-set">
        <label>Scope
          <select id="agent-scope" disabled={working} className="code-model" value={a.scope} onChange={e => edit({ scope: e.target.value })}>
            <option value="">This story</option>
            {expired && <option value={a.scope}>Previous arc · paused</option>}
            {book.scope && <option value={book.scope}>This arc only · {story.arc?.name}</option>}
          </select>
        </label>
        <label>Time limit
          <select className="code-model" disabled={working} value={a.seconds} onChange={e => edit({ seconds: Number(e.target.value) })}>
            {timesWith(AGENT_TIMES, a.seconds).map(t => <option key={t} value={t}>{timeName(t)}</option>)}
          </select>
        </label>
        {story.runner === 'claude' && <label>Model
          <select className="code-model" disabled={working} value={a.model} onChange={e => edit({ model: e.target.value })}>
            <option value="">The story's own</option>
            {a.model && !models.some(m => m.value === a.model) && <option value={a.model}>{claudeModelOf(models, a.model)?.name ?? a.model}</option>}
            {models.map(m => <option key={m.value} value={m.value}>{m.name}</option>)}
          </select>
        </label>}
      </div>
      {(a.when === 'needed' || a.when === 'every') && <label className="check">
        <input type="checkbox" checked={a.share} disabled={working} onChange={e => edit({ share: e.target.checked })}/>
        Also share this tracker with the writer at the start of every turn
      </label>}
      <div className="field agent-reads">
        <span>Also reads <span className="field-note">· the draft always goes with these, up to {AGENT_READS} files</span></span>
        {(a.reads ?? []).map((p) => (
          <span key={p} className="agent-read">
            {p}
            <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={working} aria-label={`Stop reading ${p}`} onClick={() => edit({ reads: (a.reads ?? []).filter((x) => x !== p) })}>Remove</button>
          </span>
        ))}
        {(a.reads?.length ?? 0) < AGENT_READS && (
          <select id="agent-reads" className="code-model" disabled={working} value="" onChange={(e) => e.target.value && edit({ reads: [...(a.reads ?? []), e.target.value] })}>
            <option value="">Add a file, like a status chart…</option>
            {files.filter((p) => !a.reads?.includes(p)).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        )}
      </div>
      <label className="field">Tracker · only for this agent
        <textarea id="agent-tracker" rows={4} maxLength={6000} disabled={working} value={a.tracker} placeholder="Start empty or add what you already know." onChange={e => edit({ tracker: e.target.value })}/>
      </label>
      {a.previous !== undefined && <details>
        <summary>Previous tracker</summary><pre className="agent-preview">{a.previous || 'Empty'}</pre>
      </details>}
      <p className="field-note">Each run sends the job, tracker, latest message with available reply text and saved scenes, the draft and the files it reads to the selected model. It answers with notes for the writer, which aren't kept, and its tracker. Extra requests can cost money. No other file access. Undo restores one tracker update. It cannot recall shared text.</p>
      <div className="agent-row">
        <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={!dirty || blocked || stale || !a.name.trim() || !a.job.trim()} onClick={() => void act('save')}>Save agent</button>
        {a.id && <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={blocked || stale || dirty || expired || !canWrite || a.when === 'off'} onClick={() => void act('run')}>Run now</button>}
        {a.previous !== undefined && <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={blocked || stale || dirty} onClick={() => void act('undo')}>Undo update</button>}
        {working && <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void window.twilight.stopCode(id)}>Stop</button>}
      </div>
      {problem && <p role="alert">{problem}</p>}
      <p className="field-note" role="status">{notice || (!canWrite ? 'Choose a working story model and accept the story rules to run agents.' : dirty ? 'Unsaved edits stay in this window until you close Tasogare.' : '')}</p>
    </section>
  )
}
