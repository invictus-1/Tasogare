import { useEffect, useMemo, useRef, useState } from 'react'
import { CHUNK_ANSWER, CHUNK_DEFAULT_WORDS, CHUNK_LIMITS, clampChunk, clampTags, crowdedAt, percent, saidAgain, sectionName, timingOf, TAG_COUNT, TAG_NOTE_MAX, TAG_STYLES, tagStyleOf, TOKENS_PER_WORD } from '@shared/insights'
import { modelKey } from '@shared/modelDefaults'
import type { AiModelSettings, AiState, ChunkUnit, InsightsSummary, StoryAnalysis, StoryEstimate, StoryFileState, StoryPlan, StoryTag, TagSection, TagStyle } from '@shared/insights'
import { formatCost } from '@shared/pricing'
import { modal } from '../focus'
import { useInsights, type InsightsPage } from '../insightsStore'
import { modelName, optionsFor, useStore } from '../store'
import { NumberSetting, SamplerSettings } from './ChatSettingsPanel'
import { BulbIcon, ChevronDown, ChevronRight, CloseIcon, HistoryIcon, SlidersIcon, SparkIcon, StopIcon, TargetIcon } from './Icons'
import { ReportsPage as Reports } from './InsightsReports'
import { AND, date, list, number, sentences, t, tn, tx } from '@/words'

// The AI pages of Writer insights: story analysis, focus and insights. Nothing runs until asked,
// and the page says what will be sent where before it is.

const PALETTE = ['#e48ef5', '#9d7bf5', '#38d4e6', '#f5c76a', '#a3e635', '#f472b6', '#b4a2ff', '#7c5cf2', '#c084fc', '#22d3ee', '#fbbf24', '#fb7185']
const ago = (ms: number): string => date(ms, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const wordsOf = (n: number): string => tn('{n} words', n, { one: '{n} word' })
const tokensOf = (n: number): string => tn('{n} tokens', n, { one: '{n} token' })
const filesOf = (n: number, all: number): string => tn('{chosen} of {n} files', all, { one: '{chosen} of {n} file', chosen: n })
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

function useAi(): AiState | null {
  return useInsights((s) => s.ai)
}

/** Which model the AI pages use, and how hard it thinks. */
/**
 * How the chosen model is asked on these pages: temperature, answer length, samplers for a local
 * model, and extra request parameters. Kept for that model alone, so a cloud model and a local one
 * each keep their own.
 */
function AiSettingsDialog({ ai, onClose }: { ai: AiState; onClose: () => void }) {
  const models = useStore((s) => s.models)
  const providers = useStore((s) => s.providers)
  const usual = useStore((s) => s.defaults)
  const key = modelKey(ai.config.providerId, ai.config.modelId)
  // The settings as shown, changed at once as a slider moves; they are saved once it rests, since
  // each save sends the pages' whole state back and plans the scan again.
  const [own, setOwn] = useState<AiModelSettings>(ai.config.modelSettings?.[key] ?? {})
  const provider = providers.find((p) => p.id === ai.config.providerId)
  const options = optionsFor(models, providers, ai.config.providerId, ai.config.modelId)
  const local = models.find((m) => m.id === ai.config.modelId && m.providerId === ai.config.providerId)?.local ?? false
  const [extra, setExtra] = useState(own.extraParams ?? '')
  const pending = useRef<{ next: AiModelSettings | null; timer: number } | null>(null)
  const save = (next: AiModelSettings | null): void => {
    const cfg = useInsights.getState().ai?.config ?? ai.config
    const all = { ...cfg.modelSettings }
    if (next && Object.keys(next).length) all[key] = next
    else delete all[key]
    void window.twilight.setAiConfig({ ...cfg, modelSettings: all }).then((state) => useInsights.setState({ ai: state }))
  }
  const flush = (): void => {
    if (!pending.current) return
    window.clearTimeout(pending.current.timer)
    const { next } = pending.current
    pending.current = null
    save(next)
  }
  // Whatever is still waiting is saved when the window closes.
  useEffect(() => flush, [])
  const set = (patch: AiModelSettings): void => {
    const next: AiModelSettings = { ...own, ...patch }
    // A setting put back to off is simply not kept.
    for (const k of Object.keys(next) as (keyof AiModelSettings)[]) if (next[k] === null || next[k] === '') delete next[k]
    setOwn(next)
    if (pending.current) window.clearTimeout(pending.current.timer)
    pending.current = { next, timer: window.setTimeout(flush, 400) }
  }
  const extraError = (() => {
    if (!extra.trim()) return null
    try {
      const v: unknown = JSON.parse(extra)
      return typeof v === 'object' && v && !Array.isArray(v) ? null : t('Must be a JSON object')
    } catch {
      return t('Not valid JSON yet')
    }
  })()
  const samplers = own.samplers ?? usual?.samplers
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog writer-settings ai-settings" role="dialog" aria-modal="true" {...modal} aria-label={t('Model settings for Writer insights')}>
        <div className="panel-head">
          <h2 className="t-title">{modelName(models, ai.config.modelId)}</h2>
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Close')} onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <p className="field-note">{t('How this model is asked for Story analysis, Focus and Insights. Kept for this model only; your chats are not changed.')}</p>
        <NumberSetting
          label={t('Temperature')}
          value={options.temperature ? (own.temperature ?? null) : null}
          fallback={0.7}
          min={0}
          max={2}
          step={0.05}
          disabled={options.temperature ? undefined : t('This model doesn’t accept temperature.')}
          note={own.temperature == null ? t("Off: the model's own.") : undefined}
          onChange={(temperature) => set({ temperature })}
        />
        <NumberSetting
          label={t('Max output tokens')}
          value={own.maxTokens ?? null}
          fallback={CHUNK_ANSWER}
          min={256}
          max={options.maxOutput ?? 128000}
          step={256}
          inputStep={1}
          note={
            own.maxTokens
              ? t('The most each answer can be. A thinking model needs room for its thinking too.')
              : t('Off: {chunk} for each chunk of a deep scan, {closing} for its closing analysis, {quick} for a quick sample.', { chunk: CHUNK_ANSWER, closing: 6000, quick: 8000 })
          }
          onChange={(maxTokens) => set({ maxTokens })}
        />
        {local && samplers && <SamplerSettings samplers={samplers} onChange={(next) => set({ samplers: next })} />}
        <label className="field">
          <span className="field-label">{t('Extra request parameters (JSON)')}</span>
          <textarea
            className="code-input"
            rows={4}
            value={extra}
            placeholder={provider?.kind === 'anthropic' ? '{ "metadata": { "user_id": "me" } }' : '{ "top_k": 40, "min_p": 0.05 }'}
            onChange={(e) => {
              setExtra(e.target.value)
              // Kept as soon as it is a JSON object (or empty); anything else waits until it is.
              try {
                const v: unknown = e.target.value.trim() ? JSON.parse(e.target.value) : {}
                if (typeof v === 'object' && v && !Array.isArray(v)) set({ extraParams: e.target.value.trim() })
              } catch {
                // Not JSON yet.
              }
            }}
          />
          <span className={`field-note ${extraError ? 'danger-text' : ''}`}>{extraError ?? t('Merged into the request last, so it can set anything the provider accepts, in its own format.')}</span>
        </label>
        <div className="dialog-actions">
          <button
            className="tw-btn tw-btn-ghost ai-settings-reset"
            disabled={!Object.keys(own).length && !ai.config.modelSettings?.[key]}
            onClick={() => {
              if (pending.current) window.clearTimeout(pending.current.timer)
              pending.current = null
              setOwn({})
              save(null)
              setExtra('')
            }}
          >
            {t('Back to the usual settings')}
          </button>
          <button className="tw-btn tw-btn-primary ai-settings-done" disabled={!!extraError} onClick={onClose}>
            {t('Done')}
          </button>
        </div>
      </div>
    </div>
  )
}

/** What was changed for a model, in a few words. */
function describeOwn(s: AiModelSettings | undefined): string {
  if (!s) return ''
  const parts: string[] = []
  if (s.temperature != null) parts.push(t('temperature {value}', { value: s.temperature }))
  if (s.maxTokens != null) parts.push(t('up to {tokens}', { tokens: tokensOf(s.maxTokens) }))
  if (s.samplers) parts.push(t('samplers'))
  if (s.extraParams?.trim()) parts.push(t('extra parameters'))
  return parts.join(' · ')
}

function ModelBar({ ai, sends }: { ai: AiState; sends: string }) {
  const [editing, setEditing] = useState(false)
  const changed = describeOwn(ai.config.modelSettings?.[modelKey(ai.config.providerId, ai.config.modelId)])
  const models = useStore((s) => s.models)
  const providers = useStore((s) => s.providers)
  const visible = models.filter((m) => !m.hidden || (m.providerId === ai.config.providerId && m.id === ai.config.modelId))
  const options = optionsFor(models, providers, ai.config.providerId, ai.config.modelId)
  const provider = providers.find((p) => p.id === ai.config.providerId)
  const set = (patch: Partial<AiState['config']>): void => void window.twilight.setAiConfig({ ...ai.config, ...patch }).then((state) => useInsights.setState({ ai: state }))
  return (
    <div className="ai-bar">
      <label className="ai-field">
        <span>{t('Model')}</span>
        <select
          value={`${ai.config.providerId}::${ai.config.modelId}`}
          onChange={(e) => {
            const [providerId, modelId] = e.target.value.split('::')
            set({ providerId, modelId, effort: null })
          }}
        >
          {!visible.some((m) => m.providerId === ai.config.providerId && m.id === ai.config.modelId) && (
            <option value={`${ai.config.providerId}::${ai.config.modelId}`}>{modelName(models, ai.config.modelId)}</option>
          )}
          {visible.map((m) => (
            <option key={`${m.providerId}::${m.id}`} value={`${m.providerId}::${m.id}`}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      {options.efforts.length > 0 && (
        <label className="ai-field">
          <span>{t('Effort')}</span>
          <select value={ai.config.effort ?? ''} onChange={(e) => set({ effort: e.target.value || null })}>
            <option value="">{options.defaultEffort ? t('Model default ({defaultEffort})', { defaultEffort: options.defaultEffort }) : t('Model default')}</option>
            {options.efforts.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
      )}
      <button className="tw-btn ai-settings-open" title={changed ? t('Changed for this model: {changed}', { changed }) : t('Temperature, answer length, samplers and extra parameters for this model')} onClick={() => setEditing(true)}>
        <SlidersIcon size={15} />
        {t('Settings')}
        {changed && <span className="ai-settings-dot" aria-label={t('changed')} />}
      </button>
      <p className="ai-sends">
        {t('Sends {what} to {provider}. Nothing runs until you press the button.', { what: sends, provider: provider?.name ?? ai.config.providerId })}
      </p>
      {editing && <AiSettingsDialog ai={ai} onClose={() => setEditing(false)} />}
    </div>
  )
}

function RunState({ ai, kind }: { ai: AiState; kind: 'story' | 'focus' | 'notes' }) {
  const r = ai.running
  const mine = r?.kind === kind
  // The time taken and left are worked out each second while this job runs.
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!mine) return
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(tick)
  }, [mine])
  if (r && mine) {
    const timing = timingOf(r, Math.max(now, r.since ?? 0))
    const pct = r.total ? Math.round((r.done / r.total) * 100) : 0
    return (
      <div className="ai-progress">
        <div className="ai-progress-track">
          <span style={{ width: `${Math.max(3, pct)}%` }} />
        </div>
        <span className="field-note ai-progress-label">
          {r.total > 1
            ? r.label
              ? tn('{label}: {done} of {n} calls', r.total, { one: '{label}: {done} of {n} call', label: r.label, done: r.done })
              : tn('{done} of {n} calls', r.total, { one: '{done} of {n} call', done: r.done })
            : (r.label ?? t('Waiting for the model…'))}
          {timing && <span className="ai-progress-time"> · {timing}</span>}
        </span>
        <button className="tw-btn tw-btn-sm tw-btn-ghost" onClick={() => void window.twilight.stopAi()}>
          <StopIcon size={14} />
          {t('Stop')}
        </button>
      </div>
    )
  }
  return ai.error ? <div className="tw-msg-error">{saidAgain(ai.error)}</div> : null
}

function Head({ title, sub, children }: { title: string; sub: string; children?: React.ReactNode }) {
  return (
    <header className="ins-head">
      <div>
        <h2 className="ins-title">{title}</h2>
        <p className="ins-sub">{sub}</p>
      </div>
      {children}
    </header>
  )
}

/** Earlier results of one kind: pick one to read it again, or remove it. */
function History<T extends { at: number; model: string }>(props: {
  items: T[]
  viewing: number | null
  onView: (at: number | null) => void
  onForget: (at: number) => void
  describe?: (item: T) => string
}) {
  const { items, viewing } = props
  if (items.length < 2) return null
  const models = useStore.getState().models
  const viewed = items.find((i) => i.at === viewing)
  return (
    <div className="ai-history">
      <label className="ai-history-pick">
        <HistoryIcon size={14} />
        <span>{t('Earlier results')}</span>
        <select value={viewing ?? items[0].at} onChange={(e) => props.onView(Number(e.target.value) === items[0].at ? null : Number(e.target.value))}>
          {items.map((item, i) => (
            <option key={item.at} value={item.at}>
              {i === 0 ? t('Latest · {when}', { when: ago(item.at) }) : ago(item.at)} · {modelName(models, item.model)}
              {props.describe ? ` · ${props.describe(item)}` : ''}
            </option>
          ))}
        </select>
      </label>
      {viewed && viewed.at !== items[0].at && (
        <span className="ai-history-viewing">
          {t('Viewing an earlier result.')}
          <button className="link-btn" onClick={() => props.onView(null)}>
            {t('Back to the latest')}
          </button>
          <button
            className="link-btn danger-text"
            onClick={() => {
              props.onForget(viewed.at)
              props.onView(null)
            }}
          >
            {t('Remove it')}
          </button>
        </span>
      )}
    </div>
  )
}

const forget = (kind: 'story' | 'focus' | 'notes', at: number): void =>
  void window.twilight.forgetAiResult(kind, at).then((state) => useInsights.setState({ ai: state }))

// ——— Story analysis ———

function Donut({ parts }: { parts: { name: string; percent: number }[] }) {
  const r = 70
  const c = 2 * Math.PI * r
  let offset = 0
  return (
    <div className="donut-wrap">
      <svg className="donut" viewBox="0 0 200 200" role="img" aria-label={t('Content breakdown')}>
        {parts.map((p, i) => {
          const len = (p.percent / 100) * c
          const seg = (
            <circle
              key={p.name}
              cx="100"
              cy="100"
              r={r}
              fill="none"
              stroke={PALETTE[i % PALETTE.length]}
              strokeWidth="28"
              strokeDasharray={`${Math.max(0, len - 2)} ${c}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 100 100)"
            >
              <title>{`${p.name}: ${percent(p.percent, 1)}`}</title>
            </circle>
          )
          offset += len
          return seg
        })}
      </svg>
      <ul className="donut-legend">
        {parts.map((p, i) => (
          <li key={p.name}>
            <span className="donut-swatch" style={{ background: PALETTE[i % PALETTE.length] }} />
            {p.name} <b>{percent(p.percent, 1)}</b>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Tags and subtags shown before "Show all". */
const TAGS_SHOWN = 12
const SUBTAGS_SHOWN = 8

const inChunks = (n?: number): string | undefined => (n ? tn('In {n} chunks', n, { one: 'In {n} chunk' }) : undefined)

/** Subtags as chips, the first few and the rest on request. */
function TagChips({ names }: { names: string[] }) {
  const [all, setAll] = useState(false)
  return (
    <div className="word-chips tag-subs">
      {(all ? names : names.slice(0, SUBTAGS_SHOWN)).map((s) => (
        <span key={s} className="word-chip">
          {s}
          {AND}
        </span>
      ))}
      {names.length > SUBTAGS_SHOWN && (
        <button className="word-chip word-chip-add tag-subs-more" onClick={() => setAll(!all)}>
          {all ? t('Fewer') : t('{n} more', { n: names.length - SUBTAGS_SHOWN })}
        </button>
      )}
    </div>
  )
}

/** A tag sorted into categories: each category opens onto its kinds. */
function TagCategories({ groups }: { groups: NonNullable<StoryTag['groups']> }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <div className="tag-groups tag-categories">
      {groups.map((g) => (
        <div key={g.name} className={`tag-group ${open === g.name ? 'open' : ''}`}>
          <button className="tag-head tag-category" aria-expanded={open === g.name} title={inChunks(g.chunks)} onClick={() => setOpen(open === g.name ? null : g.name)}>
            {open === g.name ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            {sectionName(g.name)}
            {AND}
            <span className="tag-count">{g.types.length}</span>
          </button>
          {open === g.name && <TagChips names={g.types} />}
        </div>
      ))}
    </div>
  )
}

/** One tag: it opens onto its categories, or straight onto its kinds when it has none. */
function TagRow({ t, open, onOpen }: { t: StoryTag; open: boolean; onOpen: (name: string | null) => void }) {
  return (
    <div className={`tag-group ${open ? 'open' : ''}`}>
      <button className="tag-head" aria-expanded={open} title={inChunks(t.chunks)} onClick={() => onOpen(open ? null : t.name)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        {t.name}
        {AND}
        <span className="tag-count">{t.groups?.length ?? t.subtags.length}</span>
      </button>
      {open && (t.groups?.length ? <TagCategories groups={t.groups} /> : <TagChips names={t.subtags} />)}
    </div>
  )
}

/** Tags shown in each section before its "more". */
const SECTION_SHOWN = 8

/** A section of tags (Sexual content, Story and everyday life …): its first few, and the rest on request. */
function TagSectionCard({ name, tags, open, onOpen }: { name: string; tags: StoryTag[]; open: string | null; onOpen: (name: string | null) => void }) {
  const [all, setAll] = useState(false)
  // A tag left open stays shown when the section folds.
  const shown = all ? tags : tags.filter((t, i) => i < SECTION_SHOWN || t.name === open)
  return (
    <section className="tag-section">
      <h4 className="tag-section-title">
        {sectionName(name)}
        {AND}
        <span className="tag-count">{tags.length}</span>
      </h4>
      <div className="tag-groups">
        {shown.map((t) => (
          <TagRow key={t.name} t={t} open={open === t.name} onOpen={onOpen} />
        ))}
      </div>
      {tags.length > SECTION_SHOWN && (
        <button className="link-btn tag-section-more" onClick={() => setAll(!all)}>
          {all ? t('Fewer') : t('{n} more', { n: tags.length - SECTION_SHOWN })}
        </button>
      )}
    </section>
  )
}

/**
 * A deep scan's tags: in sections side by side when they have been put into them, each tag opening
 * onto its categories and kinds; otherwise one list, the first few and the rest on request.
 */
function Tags({ tags, sections }: { tags: StoryAnalysis['tags']; sections?: TagSection[] }) {
  const [open, setOpen] = useState<string | null>(null)
  const [allTags, setAllTags] = useState(false)
  const grouped = useMemo(() => {
    if (!sections?.length) return null
    const byName = new Map(tags.map((t) => [t.name, t]))
    const placed = new Set<string>()
    const out = sections
      .map((s) => ({ name: s.name, tags: s.tags.flatMap((n) => (byName.has(n) && !placed.has(n) ? (placed.add(n), [byName.get(n)!]) : [])) }))
      .filter((s) => s.tags.length)
    // Tags the sections don't name (a result changed since) go in a last one.
    const rest = tags.filter((t) => !placed.has(t.name))
    if (rest.length) {
      const other = out.find((s) => s.name === 'Other')
      if (other) other.tags.push(...rest)
      else out.push({ name: 'Other', tags: rest })
    }
    return out
  }, [tags, sections])
  if (grouped)
    return (
      <div className="tag-sections">
        {grouped.map((s) => (
          <TagSectionCard key={s.name} name={s.name} tags={s.tags} open={open} onOpen={setOpen} />
        ))}
      </div>
    )
  const shown = allTags ? tags : tags.slice(0, TAGS_SHOWN)
  return (
    <div className="tag-groups">
      {shown.map((t) => (
        <TagRow key={t.name} t={t} open={open === t.name} onOpen={setOpen} />
      ))}
      {tags.length > TAGS_SHOWN && (
        <button className="link-btn tag-more" onClick={() => setAllTags(!allTags)}>
          {allTags ? t('Show the first {count}', { count: TAGS_SHOWN }) : t('Show all {count} tags', { count: tags.length })}
        </button>
      )}
    </div>
  )
}

/** A warning about a result's tags, with an × that takes it off the page for good. */
function TagWarning({ at, which, children }: { at: number; which: 'uncombined' | 'unsorted' | 'unarranged'; children: React.ReactNode }) {
  return (
    <div className={`form-error tag-warning tags-${which}`}>
      <p>{children}</p>
      <button
        className="tw-btn tw-btn-ghost tw-btn-icon tag-warning-close"
        aria-label={t('Dismiss')}
        title={t('Dismiss')}
        onClick={() => void window.twilight.dismissTagWarning(at, which).then((state) => useInsights.setState({ ai: state }))}
      >
        <CloseIcon size={14} />
      </button>
    </div>
  )
}

/**
 * The author's own instructions for the tags, saved when the box is left. They go with every read,
 * so new ones read the files again (the reads with the old ones are kept), and with combining and
 * sorting, which Redo tags does again without reading.
 */
function TagInstructions({ saved, disabled, onSave }: { saved: string; disabled: boolean; onSave: (note: string) => void }) {
  const [text, setText] = useState(saved)
  useEffect(() => setText(saved), [saved])
  return (
    <label
      className="story-note story-tag-rules"
      title={t('Sent with every part a deep scan reads, and with combining and sorting the tags. New instructions read the files again, as a new tag style does; the reads with the old ones are kept. Redo tags uses them for combining and sorting without reading again.')}
    >
      <span>{t('Tag instructions (optional)')}</span>
      <textarea
        rows={2}
        maxLength={TAG_NOTE_MAX}
        value={text}
        disabled={disabled}
        placeholder={t('How you want the tags: always tag body types and outfits, use booru-style names, keep violence under one tag')}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() !== saved && onSave(text.trim())}
      />
    </label>
  )
}

/** How many tags a deep scan keeps, and counting a scan's tags again from what it read. */
function TagTools({ at, arranged }: { at: number; arranged: boolean }) {
  const ai = useInsights((s) => s.ai)
  const busy = !!ai?.running
  const kept = clampTags(ai?.config.tagCount)
  const [count, setCount] = useState(String(kept))
  useEffect(() => setCount(String(kept)), [kept])
  const save = async (): Promise<void> => {
    const n = clampTags(Number(count) || kept)
    setCount(String(n))
    if (ai && n !== kept) useInsights.setState({ ai: await window.twilight.setAiConfig({ ...ai.config, tagCount: n }) })
  }
  const redo = (): void =>
    void save()
      .then(() => window.twilight.redoTags(at))
      .then((state) => useInsights.setState({ ai: state }))
      .catch((err) => useStore.getState().setError(errText(err)))
  const arrange = (): void =>
    void window.twilight
      .arrangeTags(at)
      .then((state) => useInsights.setState({ ai: state }))
      .catch((err) => useStore.getState().setError(errText(err)))
  return (
    <div className="tag-tools">
      <label className="ai-parallel tag-count-set" title={t('How many tags a deep scan keeps, most common first, from {min} to {max}. Redo tags uses it too.', { min: TAG_COUNT.min, max: TAG_COUNT.max })}>
        <span>{t('Tags kept')}</span>
        <input
          type="number"
          min={TAG_COUNT.min}
          max={TAG_COUNT.max}
          value={count}
          disabled={busy}
          onChange={(e) => setCount(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
        />
      </label>
      <button
        className="tw-btn tw-btn-sm tw-btn-ghost tag-redo"
        disabled={busy}
        title={t("Counts this scan's tags again from what it read, as many as are kept, and sorts each into categories with the model chosen above. Nothing is read again.")}
        onClick={redo}
      >
        {t('Redo tags')}
      </button>
      <button
        className="tw-btn tw-btn-sm tw-btn-ghost tag-arrange"
        disabled={busy}
        title={t('Puts these tags into sections side by side (story and everyday life, sexual content, world and setting …) with one call to the model chosen above. Nothing is read, counted or sorted again.')}
        onClick={arrange}
      >
        {arranged ? t('Arrange again') : t('Arrange in sections')}
      </button>
    </div>
  )
}

const docName = (path: string): string => path.replace(/\.md$/i, '')
const listed = (names: string[], max = 6): string => (names.length > max ? t('{names} and {n} more', { names: names.slice(0, max).join(', '), n: names.length - max }) : names.join(', '))

const styledTags = (style: TagStyle): string => (style === 'explicit' ? t('explicit tags') : style === 'doujin' ? t('anime and doujin tags') : t('standard tags'))

/** What a result covers, in a few words: the folder, one document, or some of them. */
function covers(r: StoryAnalysis): string {
  if (!r.files) return r.scope ? docName(r.scope) : t('the folder')
  if (r.files.length === 1) return docName(r.files[0].path)
  const total = r.files.length + (r.leftOut?.length ?? 0)
  return r.files.length === total ? tn('all {n} files', total, { one: 'all {n} files' }) : filesOf(r.files.length, total)
}

/** A result, with what it covers: the files a model would not read and the ones left out can be chosen from here. */
function StoryResult({ r, onChoose }: { r: StoryAnalysis; onChoose: (paths: string[]) => void }) {
  const models = useStore((s) => s.models)
  const closing = modelName(models, r.model)
  const readBy = [...new Set((r.files ?? []).flatMap((f) => f.models).filter(Boolean).map((m) => modelName(models, m)))]
  const who = readBy.length > 1 || (readBy.length === 1 && readBy[0] !== closing) ? t('read by {models}', { models: list(readBy) }) : closing
  const covered = (r.files ?? []).map((f) => f.path)
  const missed = (r.files ?? []).filter((f) => f.read < f.words)
  const left = r.leftOut ?? []
  return (
    <>
      <p className="ins-note">
        {r.files
          ? r.mode === 'deep'
            ? t('Deep scan of {words} in {files}', { words: wordsOf(r.words), files: covers(r) })
            : t('Quick sample of {words} in {files}', { words: wordsOf(r.words), files: covers(r) })
          : r.mode === 'deep'
            ? t('Deep scan of {words}', { words: wordsOf(r.words) })
            : t('Quick sample of {words}', { words: wordsOf(r.words) })}{' '}
        · {who}
        {r.tagStyle ? ` · ${styledTags(r.tagStyle)}` : ''} · {ago(r.at)}
        {r.costUsd !== null ? ` · ${formatCost(r.costUsd)}` : ''}
      </p>
      {(missed.length > 0 || left.length > 0 || r.note || r.tagNote) && (
        <div className="story-covers">
          {missed.length > 0 && (
            <p className="story-missed">
              {tx('<b>Not read:</b> {files}.', { b: (x) => <b>{x}</b>, files: listed(missed.map((f) => (f.read ? tn('{file} ({unread} of {n} words)', f.words, { one: '{file} ({unread} of {n} word)', file: docName(f.path), unread: f.words - f.read }) : docName(f.path)))) })}{' '}
              {saidAgain(missed.find((f) => f.error)?.error ?? '')}{' '}
              <button className="link-btn" title={t('Chooses these files again. Pick another model if this one will not read them: a deep scan then reads only what is missing.')} onClick={() => onChoose(covered)}>
                {t('Try again')}
              </button>
            </p>
          )}
          {left.length > 0 && (
            <p>
              {tx('<b>Left out:</b> {files}.', { b: (x) => <b>{x}</b>, files: listed(left.map(docName)) })}{' '}
              <button className="link-btn" title={t('Chooses them along with the files already covered. A deep scan then reads only them, with the model you pick.')} onClick={() => onChoose([...covered, ...left])}>
                {t('Add back')}
              </button>
            </p>
          )}
          {r.note && (
            <p>
              <b>{t('Your note:')}</b> {r.note}
            </p>
          )}
          {r.tagNote && (
            <p className="story-tag-note">
              <b>{t('Tag instructions:')}</b> {r.tagNote}
            </p>
          )}
        </div>
      )}
      {r.summary && (
        <section className="ins-card">
          <h3 className="ins-card-title">{t('In short')}</h3>
          <p className="ai-prose">{r.summary}</p>
          {r.tone && <p className="ai-prose ai-tone">{r.tone}</p>}
        </section>
      )}
      <div className="ins-two">
        <section className="ins-card">
          <h3 className="ins-card-title">{t('Content breakdown')}</h3>
          <Donut parts={r.breakdown} />
        </section>
        <section className="ins-card">
          <h3 className="ins-card-title">{t('Genres')}</h3>
          <ol className="word-bars genre-bars">
            {r.genres.map((g) => (
              <li key={g.name}>
                <span className="word-bars-word">{g.name}</span>
                {AND}
                <span className="word-bars-track">
                  <span style={{ width: `${Math.min(100, g.percent)}%` }} />
                </span>
                <span className="word-bars-n">{percent(Math.round(g.percent))}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>
      {r.tags.length > 0 && (
        <section className="ins-card tags-card">
          <h3 className="ins-card-title">{t('Tags')}</h3>
          <p className="ins-card-note">{t('Click one for its categories, and a category for its kinds.')}</p>
          {r.tagsUncombined && (
            <TagWarning at={r.at} which="uncombined">
              {t("Similar tags couldn't be combined: {reason} Redo tags tries again.", { reason: saidAgain(r.tagsUncombined) })}
            </TagWarning>
          )}
          {r.tagsUnsorted && (
            <TagWarning at={r.at} which="unsorted">
              {r.tagsUnsorted.tags.length === 1
                ? t("{tag} couldn't be sorted into categories, so it shows its kinds in one list. {reason} Redo tags tries again.", { tag: r.tagsUnsorted.tags[0], reason: saidAgain(r.tagsUnsorted.reason) })
                : tn("{n} tags couldn't be sorted into categories, so they show their kinds in one list. {reason} Redo tags tries again.", r.tagsUnsorted.tags.length, { one: "{n} tag couldn't be sorted into categories, so it shows its kinds in one list. {reason} Redo tags tries again.", reason: saidAgain(r.tagsUnsorted.reason) })}
            </TagWarning>
          )}
          {r.tagsUnarranged && (
            <TagWarning at={r.at} which="unarranged">
              {t("The tags couldn't be put into sections: {reason} Arrange in sections tries again.", { reason: saidAgain(r.tagsUnarranged) })}
            </TagWarning>
          )}
          <Tags tags={r.tags} sections={r.tagSections} />
          {r.mode === 'deep' && <TagTools at={r.at} arranged={!!r.tagSections?.length} />}
        </section>
      )}
      {r.themes.length > 0 && (
        <section className="ins-card">
          <h3 className="ins-card-title">{t('Themes')}</h3>
          <div className="theme-grid">
            {r.themes.map((t) => (
              <article key={t.name} className="theme-card">
                <h4>{t.name}</h4>
                <p>{t.description}</p>
              </article>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

/** How much of a document a deep scan has read, in a few words. */
function fileState(f: StoryFileState, by: string): { label: string; tone: 'read' | 'part' | 'none' | 'failed'; title?: string } {
  if (!f.parts) return { label: f.words ? '' : t('Empty'), tone: 'none' }
  if (f.read === f.parts) return { label: t('Read by {models}', { models: by }), tone: 'read' }
  if (f.read) return { label: t('Part read: {read} of {parts}', { read: f.read, parts: f.parts }), tone: 'part', title: f.error ? saidAgain(f.error) : t('It has changed since it was read, or part of it has not been read yet') }
  return f.error ? { label: t("Couldn't be read"), tone: 'failed', title: saidAgain(f.error) } : { label: t('Not read'), tone: 'none' }
}

/**
 * How much text each call of a deep scan reads, in words or tokens. The number is typed freely and
 * saved on leaving the field (or Enter), so a half-typed size is never clamped under the cursor.
 * Switching the unit converts the number, so the chunks stay the same size until it is changed.
 */
function ChunkSize({ size, unit, disabled, onSave }: { size: number; unit: ChunkUnit; disabled: boolean; onSave: (size: number, unit: ChunkUnit) => void }) {
  const [draft, setDraft] = useState(String(size))
  useEffect(() => setDraft(String(size)), [size, unit])
  const commit = (): void => {
    const n = clampChunk(Number(draft.replace(/[,s]/g, '')), unit)
    setDraft(String(n))
    if (n !== size) onSave(n, unit)
  }
  const switchTo = (next: ChunkUnit): void => {
    const words = unit === 'tokens' ? size / TOKENS_PER_WORD : size
    onSave(clampChunk(next === 'tokens' ? words * TOKENS_PER_WORD : words, next), next)
  }
  const { min, max } = CHUNK_LIMITS[unit]
  return (
    <label
      className="ai-parallel ai-chunk"
      title={t('How much text each call of a deep scan reads, from {min} to {max}. Chunks end at paragraph breaks, so each runs a little over or under. Smaller chunks mean more calls and a closer read; a new size reads the files again, and reads in an earlier size are kept for when you go back to it.', { min, max: unit === 'tokens' ? tokensOf(max) : wordsOf(max) })}
    >
      <span>{t('Chunk size')}</span>
      <input
        type="number"
        min={min}
        max={max}
        step={500}
        value={draft}
        disabled={disabled}
        aria-label={unit === 'tokens' ? t('Chunk size in tokens') : t('Chunk size in words')}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <select value={unit} disabled={disabled} aria-label={t('Chunk size unit')} onChange={(e) => switchTo(e.target.value as ChunkUnit)}>
        <option value="words">{t('words')}</option>
        <option value="tokens">{t('tokens')}</option>
      </select>
    </label>
  )
}

function StoryPage({ ai, s }: { ai: AiState; s: InsightsSummary }) {
  const models = useStore((st) => st.models)
  const [plan, setPlan] = useState<StoryPlan | null>(null)
  const [open, setOpen] = useState(false)
  const [note, setNote] = useState('')
  const [own, setOwn] = useState(false)
  const [viewing, setViewing] = useState<number | null>(null)
  const card = useRef<HTMLElement>(null)
  const busy = !!ai.running
  const skipped = (ai.config.skip ?? []).join('\n')
  const skip = useMemo(() => new Set(skipped ? skipped.split('\n') : []), [skipped])
  // The folder's documents: from the plan once it is in, from the tracker's own list until then.
  const docs: StoryFileState[] = plan?.files ?? s.perFile.map((f) => ({ path: f.path, words: f.words, parts: 0, read: 0, models: [] }))
  const chosen = docs.filter((d) => !skip.has(d.path)).map((d) => d.path)
  const chosenKey = chosen.join('\n')
  const files = skip.size ? chosen : null
  // The page shows the latest analysis, whatever it covered; which files are ticked only decides
  // what the next one reads.
  const latest = ai.history.story[0] ?? null
  const result = (viewing && ai.history.story.find((r) => r.at === viewing)) || latest
  useEffect(() => {
    setViewing(null)
    setNote('')
  }, [latest?.at])
  useEffect(() => {
    let live = true
    void window.twilight.planStory(files, { own }).then((p) => live && setPlan(p))
    return () => {
      live = false
    }
  }, [chosenKey, skip.size, own, ai.config.providerId, ai.config.modelId, ai.config.parallel, ai.config.chunkSize, ai.config.chunkUnit, ai.config.tagStyle, ai.config.tagNote, ai.config.modelSettings?.[modelKey(ai.config.providerId, ai.config.modelId)]?.maxTokens, ai.running === null, s.scannedAt])

  const saveConfig = (patch: Partial<AiState['config']>): void =>
    void window.twilight.setAiConfig({ ...ai.config, ...patch }).then((state) => useInsights.setState({ ai: state }))
  /** Ticks exactly these documents; the rest are left out until ticked again. */
  const choose = (paths: string[]): void => {
    const keep = new Set(paths)
    saveConfig({ skip: docs.map((d) => d.path).filter((p) => !keep.has(p)) })
  }
  const fromResult = (paths: string[]): void => {
    choose(paths)
    setOpen(true)
    card.current?.scrollIntoView({ block: 'nearest' })
  }
  const run = (mode: 'quick' | 'deep'): void => {
    void window.twilight.runStory(mode, files, { own, note }).catch((err) => useStore.getState().setError(errText(err)))
  }
  const cost = (e: StoryEstimate | null): string =>
    e?.costUsd == null ? t('cost unknown for this model') : e.costUsd === 0 ? t('free on a local model') : t('about {cost}', { cost: formatCost(e.costUsd) })

  /** The parts of what a deep scan would do, for its sentence. */
  const deepScan = (e: StoryEstimate): { words: string; chunk: string; cost: string; parallel: number } => ({
    words: wordsOf(e.words),
    chunk: chunkUnit === 'tokens' ? tokensOf(chunkSize) : wordsOf(chunkSize),
    cost: cost(e),
    parallel: ai.config.parallel
  })

  const total = docs.length
  const label = !total
    ? t('No documents yet')
    : !chosen.length
      ? t('No files chosen')
      : chosen.length === 1
        ? docName(chosen[0])
        : chosen.length === total
          ? tn('All {n} files', total, { one: 'All {n} files' })
          : filesOf(chosen.length, total)
  const unread = docs.filter((d) => d.parts > 0 && d.read < d.parts).map((d) => d.path)
  const othersRead = !!plan?.files.some((f) => !skip.has(f.path) && f.models.some((m) => m !== ai.config.modelId))
  const quick = plan?.quick ?? null
  const deep = plan?.deep ?? null
  const chunkUnit: ChunkUnit = ai.config.chunkUnit === 'tokens' ? 'tokens' : 'words'
  const chunkSize = ai.config.chunkSize ?? CHUNK_DEFAULT_WORDS
  // A chunk too big for the model fails, and its file shows as not read: say so before the scan.
  const fit = plan?.fit
  const tooBig = !!fit?.context && fit.largest > fit.context
  const fitsWords = fit?.fits ?? 0
  // On this PC calls at once share the model's context, so the largest ones may not fit side by side.
  const crowded = fit && !tooBig ? crowdedAt(fit) : null
  const fits = chunkUnit === 'tokens' ? Math.floor((fitsWords * TOKENS_PER_WORD) / 500) * 500 : fitsWords
  return (
    <>
      <Head title={t('Story analysis')} sub={t('What your story is made of: content, genres, tags and themes, read by a model you choose')} />
      <ModelBar ai={ai} sends={chosen.length === 1 ? t('this document') : t('the documents you choose')} />
      <section className="ins-card ai-run" ref={card}>
        <div className="ai-run-row">
          <button className="story-pick" aria-expanded={open} aria-label={t('Files to analyse')} title={t('Choose which files are analysed')} onClick={() => setOpen((o) => !o)}>
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span>{label}</span>
          </button>
          <button className="tw-btn tw-btn-primary" disabled={busy || !chosen.length} onClick={() => run('quick')}>
            <SparkIcon size={15} />
            {t('Quick sample')}
          </button>
          <button className="tw-btn" disabled={busy || !chosen.length} onClick={() => run('deep')}>
            {t('Deep scan')}
          </button>
          <label className="ai-parallel" title={t('How many parts of a deep scan are read at the same time. More is faster; some providers limit how many requests you can make at once.')}>
            <span>{t('Calls at once')}</span>
            <input
              type="number"
              min={1}
              max={10}
              value={ai.config.parallel}
              disabled={busy}
              onChange={(e) => saveConfig({ parallel: Math.min(10, Math.max(1, Number(e.target.value) || 1)) })}
            />
          </label>
          <ChunkSize size={chunkSize} unit={chunkUnit} disabled={busy} onSave={(size, unit) => saveConfig({ chunkSize: size, chunkUnit: unit })} />
          <label
            className="ai-parallel ai-tagstyle"
            title={t('How a deep scan words its tags: plainly, frankly for adult content, or the way anime, manga and doujinshi sites tag. A new style reads the files again; reads in each style are kept, so going back costs nothing, and earlier results stay in History.')}
          >
            <span>{t('Tag style')}</span>
            <select value={tagStyleOf(ai.config.tagStyle)} disabled={busy} onChange={(e) => saveConfig({ tagStyle: e.target.value as TagStyle })}>
              {TAG_STYLES.map((s) => (
                <option key={s.id} value={s.id}>
                  {t(s.label)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {open && (
          <div className="story-files">
            <div className="story-files-pick">
              <span>{t('Choose')}</span>
              <button className="link-btn" disabled={busy} onClick={() => choose(docs.map((d) => d.path))}>
                {t('All')}
              </button>
              <button className="link-btn" disabled={busy} onClick={() => choose([])}>
                {t('None')}
              </button>
              <button className="link-btn" disabled={busy || !plan} title={t('Only the files a deep scan has not read, or has not read all of')} onClick={() => choose(unread)}>
                {t('Not read yet')}
              </button>
            </div>
            <ul className="story-file-list">
              {docs.map((f) => {
                const st = fileState(f, list(f.models.map((m) => modelName(models, m))))
                return (
                  <li key={f.path}>
                    <label className="story-file">
                      <input
                        type="checkbox"
                        checked={!skip.has(f.path)}
                        disabled={busy}
                        onChange={() => choose(skip.has(f.path) ? [...chosen, f.path] : chosen.filter((p) => p !== f.path))}
                      />
                      <span className="story-file-name">{docName(f.path)}</span>
                      {AND}
                      {f.note && (
                        <span className="tw-badge" title={t('Your note: {note}', { note: f.note })}>
                          {t('Note')}
                        </span>
                      )}
                      {f.note && AND}
                      <span className="story-file-words">{wordsOf(f.words)}</span>
                      {AND}
                      <span className={`story-file-state story-${st.tone}`} title={st.title}>
                        {st.label}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        <label className="story-note">
          <span>{t('Note for the model (optional)')}</span>
          <textarea
            rows={2}
            maxLength={1000}
            value={note}
            disabled={busy}
            placeholder={t('Anything it should know about these files: where they sit in the story, why they are here')}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        <TagInstructions saved={(ai.config.tagNote ?? '').trim()} disabled={busy} onSave={(tagNote) => saveConfig({ tagNote })} />
        {(own || othersRead) && (
          <label className="check story-own">
            <input type="checkbox" checked={own} disabled={busy} onChange={(e) => setOwn(e.target.checked)} />
            {t('Read everything with {model}, even what another model has read', { model: modelName(models, ai.config.modelId) })}
          </label>
        )}
        <p className="field-note">
          {sentences(
            !quick
              ? t('Quick sample: one call reading …')
              : quick.words > 25000
                ? t('Quick sample: one call reading about {words} words of excerpts, {cost}.', { words: 25000, cost: cost(quick) })
                : tn('Quick sample: one call reading all {n} words, {cost}.', quick.words, { one: 'Quick sample: one call reading {n} word, {cost}.', cost: cost(quick) }),
            !deep
              ? t('Deep scan: …')
              : deep.cached > 0
                ? tn('Deep scan: {n} calls over {words} in chunks of about {chunk} ({cached}), {cost}, {parallel} at a time;', deep.calls, { one: 'Deep scan: {n} call over {words} in chunks of about {chunk} ({cached}), {cost}, {parallel} at a time;', ...deepScan(deep), cached: tn('{n} parts already read, never billed twice', deep.cached, { one: '{n} part already read, never billed twice' }) })
                : tn('Deep scan: {n} calls over {words} in chunks of about {chunk}, {cost}, {parallel} at a time;', deep.calls, { one: 'Deep scan: {n} call over {words} in chunks of about {chunk}, {cost}, {parallel} at a time;', ...deepScan(deep) }),
            deep?.tagCalls
              ? tn('the same model writes the final themes, then makes up to {n} smaller calls to tidy the tags.', deep.tagCalls, { one: 'the same model writes the final themes, then makes up to {n} smaller call to tidy the tags.' })
              : t('the same model writes the final themes.'),
            t('A part a model will not read is set aside, and the rest is still analysed.'),
            note.trim() && t('Your note goes with what is read in this run.')
          )}
        </p>
        {tooBig && fit?.context && (
          <p className="form-error story-fit">
            {sentences(
              tn('The largest chunk to read needs about {n} tokens with its answer, more than the {context} this model has, so it would not be read.', fit.largest, { one: 'The largest chunk to read needs about {n} token with its answer, more than the {context} this model has, so it would not be read.', context: fit.context }),
              fitsWords >= CHUNK_LIMITS.words.min
                ? t('A chunk size of about {size} fits, or give the model more context.', { size: chunkUnit === 'tokens' ? tokensOf(fits) : wordsOf(fits) })
                : t('Give the model more context.')
            )}
          </p>
        )}
        {crowded !== null && fit?.context && (
          <p className="form-error story-crowded">
            {sentences(
              tn("Calls at once share this model's {n} tokens on this PC, and the largest chunk needs about {largest} with its answer, so {shared} at once can cut answers short.", fit.context, { one: "Calls at once share this model's {n} token on this PC, and the largest chunk needs about {largest} with its answer, so {shared} at once can cut answers short.", largest: fit.largest, shared: fit.shared }),
              crowded === 1
                ? t('One at a time fits; a part cut short is read again by itself at the end.')
                : t('Up to {crowded} at a time fit; a part cut short is read again by itself at the end.', { crowded })
            )}
          </p>
        )}
        <RunState ai={ai} kind="story" />
      </section>
      <History
        items={ai.history.story}
        viewing={viewing}
        onView={setViewing}
        onForget={(at) => forget('story', at)}
        describe={(r) => `${r.mode === 'deep' ? t('deep scan') : t('quick sample')} · ${covers(r)}`}
      />
      {result ? <StoryResult key={result.at} r={result} onChoose={fromResult} /> : !busy && <div className="ins-empty">{t('No analysis yet. A quick sample is a good start.')}</div>}
    </>
  )
}

// ——— Focus ———

function FocusPage({ ai }: { ai: AiState }) {
  const [viewing, setViewing] = useState<number | null>(null)
  useEffect(() => setViewing(null), [ai.focus?.at])
  const f = (viewing && ai.history.focus.find((r) => r.at === viewing)) || ai.focus
  return (
    <>
      <Head title={t('Focus')} sub={t('A few things to work on, chosen from your prose numbers and what you wrote most recently')}>
        <button className="tw-btn tw-btn-primary" disabled={!!ai.running} onClick={() => void window.twilight.runFocus().catch((e) => useStore.getState().setError(errText(e)))}>
          <TargetIcon size={15} />
          {f ? t('Look again') : t('Find my focus')}
        </button>
      </Head>
      <ModelBar ai={ai} sends={t('your prose numbers and about 3,600 words from your most recently changed documents')} />
      <RunState ai={ai} kind="focus" />
      <History items={ai.history.focus} viewing={viewing} onView={setViewing} onForget={(at) => forget('focus', at)} />
      {f ? (
        <>
          <p className="ins-note">
            {modelName(useStore.getState().models, f.model)} · {ago(f.at)}
          </p>
          {f.strength && (
            <section className="ins-card focus-strength">
              <h3 className="ins-card-title">{t('Already working')}</h3>
              <p className="ai-prose">{f.strength}</p>
            </section>
          )}
          <div className="theme-grid focus-grid">
            {f.areas.map((a, i) => (
              <article key={a.title} className="focus-card">
                <span className="focus-n">{i + 1}</span>
                <h4>{a.title}</h4>
                <p>{a.why}</p>
                {a.evidence.map((q) => (
                  <blockquote key={q}>{q}</blockquote>
                ))}
                {a.exercise && (
                  <p className="focus-try">
                    <b>{t('Try:')}</b> {a.exercise}
                  </p>
                )}
              </article>
            ))}
          </div>
        </>
      ) : (
        !ai.running && <div className="ins-empty">{t('Nothing yet. Press "Find my focus" to get a few concrete things to work on.')}</div>
      )}
    </>
  )
}

// ——— Insights ———

function NotesPage({ ai }: { ai: AiState }) {
  const [viewing, setViewing] = useState<number | null>(null)
  useEffect(() => setViewing(null), [ai.notes?.at])
  const n = (viewing && ai.history.notes.find((r) => r.at === viewing)) || ai.notes
  return (
    <>
      <Head title={t('Insights')} sub={t('What your numbers say about how you write: habits, rhythms and trends')}>
        <button className="tw-btn tw-btn-primary" disabled={!!ai.running} onClick={() => void window.twilight.runNotes().catch((e) => useStore.getState().setError(errText(e)))}>
          <BulbIcon size={15} />
          {n ? t('Refresh') : t('Read my numbers')}
        </button>
      </Head>
      <ModelBar ai={ai} sends={t('your statistics only (no manuscript text)')} />
      <RunState ai={ai} kind="notes" />
      <History items={ai.history.notes} viewing={viewing} onView={setViewing} onForget={(at) => forget('notes', at)} />
      {n ? (
        <>
          <p className="ins-note">
            {modelName(useStore.getState().models, n.model)} · {ago(n.at)}
          </p>
          <div className="theme-grid">
            {n.observations.map((o) => (
              <article key={o.title} className="theme-card">
                <h4>{o.title}</h4>
                <p>{o.text}</p>
              </article>
            ))}
          </div>
          {n.nextStep && (
            <section className="ins-card focus-strength">
              <h3 className="ins-card-title">{t('For the week ahead')}</h3>
              <p className="ai-prose">{n.nextStep}</p>
            </section>
          )}
        </>
      ) : (
        !ai.running && <div className="ins-empty">{t('Nothing yet. Only your statistics are sent, never your writing.')}</div>
      )}
    </>
  )
}

export function AiPage({ page, s }: { page: InsightsPage; s: InsightsSummary }) {
  const ai = useAi()
  if (!ai) return <div className="ins-empty">{t('Loading…')}</div>
  if (page === 'story') return <StoryPage ai={ai} s={s} />
  if (page === 'focus') return <FocusPage ai={ai} />
  return <NotesPage ai={ai} />
}

export const ReportsPage = Reports
