import { Trends, Records } from '../afterglow/Chronicle'
import { Recent, Annual, Patterns } from '../afterglow/RhythmPanel'
import { useMotion } from '../look'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { achievementGoal, achievementName, ADDITION_LOGGED, percent, short as shortened, tenth, type AchievementDef, type InsightsSummary, type TrackedCharacter, type WordAddition } from '@shared/insights'
import { useInsights, type InsightsPage } from '../insightsStore'
import { useStore } from '../store'
import {
  BoltIcon,
  BookIcon,
  CalendarIcon,
  ChevronDown,
  ChevronRight,
  CloseIcon,
  FeatherIcon,
  FlameIcon,
  LockIcon,
  MoonIcon,
  PeopleIcon,
  PlusIcon,
  PulseIcon,
  ScaleIcon,
  SidebarIcon,
  SparkIcon,
  SpeechIcon,
  SunIcon,
  TrendIcon,
  TrophyIcon
} from './Icons'
import { AiPage, ReportsPage } from './InsightsAi'
import { AND, date as dated, lang, number, t, tn, tx } from '@/words'

// Writer insights: the writing folder seen as numbers. Every page reads the one summary the main
// process keeps up to date; the AI pages live in InsightsAi.tsx.

const n = (v: number): string => number(Math.round(v))
const wordsOf = (v: number): string => tn('{n} words', Math.round(v), { one: '{n} word' })
const short = (v: number): string => (lang() !== 'en' ? shortened(v) : v >= 1e6 ? `${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M` : v >= 1e4 ? `${Math.round(v / 1e3)}k` : n(v))
const dayLabel = (day: string, opts: Intl.DateTimeFormatOptions): string => {
  const [y, m, d] = day.split('-').map(Number)
  return dated(new Date(y, m - 1, d), opts)
}

const weekdayName = (day: number): string => dated(new Date(2023, 0, 1 + day), { weekday: 'short' })

function PageHead({ title, sub, children }: { title: string; sub: string; children?: React.ReactNode }) {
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

const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** A number that counts up to its value when it first shows (and glides when it changes). */
function useCountUp(target: number, ms = 750): number {
  const motion = useMotion()
  const [value, setValue] = useState(() => (motion !== 'full' || reducedMotion() ? target : 0))
  const shown = useRef(value)
  useEffect(() => {
    if (motion !== 'full' || reducedMotion()) {
      shown.current = target
      setValue(target)
      return
    }
    const from = shown.current
    const start = performance.now()
    let frame = 0
    const tick = (now: number): void => {
      const p = Math.min(1, (now - start) / ms)
      shown.current = from + (target - from) * (1 - (1 - p) ** 3)
      setValue(shown.current)
      if (p < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [target, ms, motion])
  return value
}

export function Stat(props: { label: string; value: number | string; format?: (v: number) => string; sub?: string; icon: React.ReactNode; tone: string; index?: number }) {
  const counted = useCountUp(typeof props.value === 'number' ? props.value : 0)
  const shown = typeof props.value === 'number' ? (props.format ?? n)(counted) : props.value
  return (
    <div className="ins-stat" style={{ '--tone': props.tone, '--i': props.index ?? 0 } as React.CSSProperties}>
      <div className="ins-stat-text">
        <span className="ins-stat-label">{props.label}</span>
        {AND}
        <span className="ins-stat-value" title={typeof props.value === 'number' ? n(props.value) : props.value}>
          {shown}
        </span>
        {props.sub && AND}
        {props.sub && <span className="ins-stat-sub">{props.sub}</span>}
      </div>
      <span className="ins-stat-icon">{props.icon}</span>
    </div>
  )
}

/**
 * Bars with a few labelled gridlines; used for the last 14 days, the hours of the day, and
 * Settings → Usage (which formats its axis as tokens or dollars, and has a smaller floor for cost).
 */
/**
 * One label for whatever's under the pointer in a chart (anything with data-tip="head|body"): it
 * shows at once, unlike the browser's own, in the theme's colours, and sits above everything so a
 * chart's edges never cut it off.
 */
function useChartTip(): [{ onMouseOver: (e: React.MouseEvent) => void; onMouseLeave: () => void }, React.ReactNode] {
  const [tip, setTip] = useState<{ head: string; body: string; x: number; y: number } | null>(null)
  const handlers = {
    onMouseOver: (e: React.MouseEvent): void => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tip]')
      if (!el?.dataset.tip) return setTip(null)
      // Over a bar, the label sits on the bar's top rather than the top of its column.
      const r = (el.querySelector('.ins-bar') ?? el).getBoundingClientRect()
      const [head, body = ''] = el.dataset.tip.split('|')
      setTip({ head, body, x: Math.min(innerWidth - 90, Math.max(90, r.left + r.width / 2)), y: r.top })
    },
    onMouseLeave: (): void => setTip(null)
  }
  const node =
    tip &&
    createPortal(
      <div className="chart-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
        <span className="chart-tip-head">{tip.head}</span>
        {tip.body && <span className="chart-tip-body">{tip.body}</span>}
      </div>,
      document.body
    )
  return [handlers, node]
}

export function Bars({
  data,
  label,
  highlight,
  format = short,
  floor = 1
}: {
  /** title: the label shown over a bar, its heading and its figure as "head|body". */
  data: { key: string; label: string; value: number; title: string }[]
  label: string
  highlight?: string
  format?: (v: number) => string
  floor?: number
}) {
  const max = Math.max(floor, ...data.map((d) => d.value))
  const step = niceStep(max)
  const top = Math.ceil(max / step) * step
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).reverse()
  const [tipOn, tip] = useChartTip()
  return (
    <div className="ins-bars" role="img" aria-label={label}>
      <div className="ins-bars-axis">
        {ticks.map((t) => (
          <span key={t}>{format(t)}</span>
        ))}
      </div>
      <div className="ins-bars-plot" {...tipOn}>
        {ticks.map((t) => (
          <span key={t} className="ins-bars-grid" style={{ bottom: `calc(22px + (100% - 22px) * ${t / top})` }} />
        ))}
        {data.map((d) => (
          <div key={d.key} className="ins-bar-col" data-tip={d.title}>
            <span className={`ins-bar ${d.key === highlight ? 'now' : ''}`} style={{ height: `${(d.value / top) * 100}%` }} />
            <span className="ins-bar-label">{d.label}</span>
          </div>
        ))}
      </div>
      {tip}
    </div>
  )
}

function niceStep(max: number): number {
  const raw = max / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? mag * 10
}

function Empty({ children }: { children: React.ReactNode }) {
  return <div className="ins-empty">{children}</div>
}

// ——— Dashboard ———

/** Today, front and centre: the evening sky from the Roadmap, with today's count in the writing face. */
function TodayHero({ s }: { s: InsightsSummary }) {
  const today = useCountUp(s.today, 900)
  const now = new Date()
  return (
    <section className="ins-hero">
      <div className="rm-sky" aria-hidden="true">
        <span className="rm-sun" />
        <span className="rm-band rm-band-1" />
        <span className="rm-band rm-band-2" />
        <span className="rm-band rm-band-3" />
      </div>
      <div className="ins-hero-body">
        <span className="rm-eyebrow">{dated(now, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
        <div className="ins-hero-count">
          <span className="ins-hero-n">{n(today)}</span>
          {AND}
          <span className="ins-hero-unit">{tn('words today', s.today, { one: 'word today' })}</span>
        </div>
        <div className="ins-hero-chips">
          <span className={`ins-chip ${s.streak ? 'lit' : ''}`}>
            <FlameIcon size={14} />
            {s.streak ? tn('{n}-day streak', s.streak, { one: '{n}-day streak' }) : t('No streak yet')}
            {s.longestStreak > s.streak && AND}
            {s.longestStreak > s.streak && <em>{t('best {days}', { days: s.longestStreak })}</em>}
          </span>
          {AND}
          {s.bestDay && (
            <span className="ins-chip">
              <TrophyIcon size={14} />
              {t('Best day {words}', { words: n(s.bestDay.words) })}
              {AND}
            </span>
          )}
          {s.trackingSince && (
            <span className="ins-chip">
              <CalendarIcon size={14} />
              {t('Since {date}', { date: dayLabel(s.trackingSince, { month: 'short', day: 'numeric', year: 'numeric' }) })}
            </span>
          )}
        </div>
      </div>
    </section>
  )
}

const fileName = (path: string): string => path.split(/[\\/]/).pop()?.replace(/\.md$/i, '') ?? path
const when = (at: number): string => dated(at, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })

/**
 * Large additions (a paste, an import, a long session between scans) are counted as writing like
 * the rest, and listed here with their date and time, so one that wasn't writing can be taken off
 * its day. Folded away until opened, so the dashboard stays the numbers.
 */
function Additions({ list }: { list: WordAddition[] }) {
  const remove = useInsights((st) => st.removeAddition)
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)
  if (!list.length) return null
  const latest = list[0]
  return (
    <section className="ins-card ins-additions" aria-label={t('Large additions')}>
      <button className="ins-additions-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <strong>
          {tn('{n} large additions counted', list.length, { one: '{n} large addition counted' })}
        </strong>
        {AND}
        <span>
          {t('Latest: {words} in {file}, {when}', { words: wordsOf(latest.words), file: fileName(latest.path), when: when(latest.at) })}
        </span>
      </button>
      {open && (
        <>
          <p className="field-note">
            {t('Anything over {words} words at once is counted as writing and listed here. If one was a paste or an import, remove it and its words come off its day.', { words: ADDITION_LOGGED })}
          </p>
          <ul className="ins-additions-list">
            {list.map((a) => (
              <li key={a.id} className="ins-addition" data-addition={a.id}>
                <span className="ins-addition-words">{wordsOf(a.words)}</span>
                <span className="ins-addition-file" title={a.path}>
                  {fileName(a.path)}
                </span>
                <span className="ins-addition-when">{when(a.at)}</span>
                <span className="ins-addition-actions">
                  {confirming === a.id ? (
                    <>
                      <button
                        className="tw-btn tw-btn-sm danger-text ins-addition-confirm"
                        onClick={() => {
                          setConfirming(null)
                          void remove(a.id)
                        }}
                      >
                        {tn('Take {n} words off {day}', a.words, { one: 'Take {n} word off {day}', day: dayLabel(a.day, { month: 'short', day: 'numeric' }) })}
                      </button>
                      <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => setConfirming(null)}>
                        {t('Keep')}
                      </button>
                    </>
                  ) : (
                    <button className="tw-btn tw-btn-ghost tw-btn-sm ins-addition-remove" onClick={() => setConfirming(a.id)}>
                      {t('Remove')}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** In December, the year's Wrapped waits at the top of the dashboard. */
function WrappedBanner() {
  const year = useInsights((st) => st.wrappedYear)
  const hidden = useInsights((st) => st.wrappedBannerHidden)
  if (!year || hidden) return null
  return (
    <div className="wrapped-banner">
      <button className="wrapped-banner-open" onClick={() => useInsights.getState().showWrapped(year)}>
        <SparkIcon size={18} />
        <span>
          {tx('<b>Your {wrapped} Wrapped is ready.</b> Your year in writing, a slide at a time.', { b: (x) => <b>{x}</b>, wrapped: String(year) })}
        </span>
      </button>
      <button
        className="tw-btn tw-btn-ghost tw-btn-icon wrapped-banner-hide"
        aria-label={t('Put away')}
        title={t('Put this away. Wrapped stays in the Insights sidebar all December, and in Settings → Wrapped after.')}
        onClick={() => useInsights.getState().hideWrappedBanner()}
      >
        <CloseIcon size={14} />
      </button>
    </div>
  )
}

function Dashboard({ s }: { s: InsightsSummary }) {
  const avg = s.activeDays ? s.written / s.activeDays : 0
  return (
    <>
      <PageHead title={t('Dashboard')} sub={t('Words written, counted as your files grow, wherever you write them')} />
      <WrappedBanner />
      <TodayHero s={s} />
      <Additions list={s.additions} />
      <div className="ins-grid3">
        <Stat index={0} label={t('This week')} value={s.week} sub={t('last 7 days')} icon={<FeatherIcon />} tone="var(--dusk)" />
        <Stat index={1} label={t('This month')} value={s.month} sub={dated(new Date(), { month: 'long' })} icon={<TrendIcon />} tone="var(--horizon)" />
        <Stat index={2} label={t('This year')} value={s.year} sub={String(new Date().getFullYear())} icon={<CalendarIcon />} tone="var(--success)" />
        <Stat index={3} label={t('Story total')} value={s.storyTotal} sub={tn('{n} files', s.files, { one: '{n} file' })} icon={<BookIcon />} tone="var(--iris)" />
        <Stat
          index={4}
          label={t('Written since tracking')}
          value={s.written}
          sub={tn('{n} active days · {average} a day', s.activeDays, { one: '{n} active day · {average} a day', average: n(avg) })}
          icon={<PulseIcon />}
          tone="var(--dusk)"
        />
        <Stat
          index={5}
          label={t('Best day')}
          value={s.bestDay?.words ?? 0}
          sub={s.bestDay ? dayLabel(s.bestDay.day, { month: 'short', day: 'numeric', year: 'numeric' }) : t('not yet')}
          icon={<BoltIcon />}
          tone="var(--warning)"
        />
      </div>
      <Recent s={s} />
      {s.written === 0 && (
        <p className="ins-note">
          {tn("Your folder's existing {n} words are the starting point, not today's work. From here on, words you add (in Tasogare, Obsidian or anywhere else) are counted on the day you write them.", s.storyTotal, { one: "Your folder's existing {n} word is the starting point, not today's work. From here on, words you add (in Tasogare, Obsidian or anywhere else) are counted on the day you write them." })}
        </p>
      )}
    </>
  )
}

// ——— Heatmap ———

/** A year too wide for the window opens at its latest writing, not at an empty January. */
function atLatest(el: HTMLElement | null): void {
  const last = el && [...el.querySelectorAll('.heatmap-cell:is(.l1, .l2, .l3, .l4)')].at(-1)
  if (last) el.scrollLeft += last.getBoundingClientRect().right + 12 - el.getBoundingClientRect().right
}

function Heatmap({ s }: { s: InsightsSummary }) {
  const [tipOn, tip] = useChartTip()
  const years = useMemo(() => {
    const ys = new Set(s.days.map((d) => Number(d.day.slice(0, 4))))
    ys.add(new Date().getFullYear())
    return [...ys].sort((a, b) => b - a)
  }, [s.days])
  const [year, setYear] = useState(years[0])
  const byDay = new Map(s.days.map((d) => [d.day, d.words]))
  const inYear = s.days.filter((d) => d.day.startsWith(String(year)))
  const total = inYear.reduce((a, d) => a + d.words, 0)
  // Four levels from the year's own spread, so a light year still shows its shape.
  const values = inYear.map((d) => d.words).sort((a, b) => a - b)
  const q = (p: number): number => values[Math.min(values.length - 1, Math.floor(p * values.length))] ?? 0
  const cut = [q(0.25), q(0.5), q(0.75)]
  const level = (w: number): number => (w <= 0 ? 0 : w <= cut[0] ? 1 : w <= cut[1] ? 2 : w <= cut[2] ? 3 : 4)

  const start = new Date(year, 0, 1)
  const first = new Date(year, 0, 1 - start.getDay())
  const weeks: { day: string; inYear: boolean; words: number }[][] = []
  const months: { col: number; label: string }[] = []
  for (let w = 0; w < 54; w++) {
    const col: { day: string; inYear: boolean; words: number }[] = []
    for (let d = 0; d < 7; d++) {
      const date = new Date(first.getFullYear(), first.getMonth(), first.getDate() + w * 7 + d)
      const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
      col.push({ day, inYear: date.getFullYear() === year, words: byDay.get(day) ?? 0 })
      if (date.getFullYear() === year && date.getDate() === 1) months.push({ col: w, label: dated(date, { month: 'short' }) })
    }
    if (col.some((c) => c.inYear)) weeks.push(col)
  }
  return (
    <>
      <PageHead title={t('Writing heatmap')} sub={tn('{words} across {n} active days in {year}', inYear.length, { one: '{words} across {n} active day in {year}', words: wordsOf(total), year })}>
        <select className="ins-select" value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label={t('Year')}>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </select>
      </PageHead>
      <Annual days={inYear} />
      <section className="ins-card">
        <div className="heatmap" key={year} ref={atLatest} style={{ '--weeks': weeks.length } as React.CSSProperties}>
          <div className="heatmap-months">
            {months.map((m) => (
              <span key={m.label} style={{ gridColumn: m.col + 1 }}>
                {m.label}
                {AND}
              </span>
            ))}
          </div>
          <div className="heatmap-days">
            <span>{weekdayName(0)}{AND}</span>
            <span />
            <span />
            <span>{weekdayName(3)}{AND}</span>
            <span />
            <span />
            <span>{weekdayName(6)}</span>
          </div>
          <div className="heatmap-grid" {...tipOn}>
            {weeks.map((col, i) => (
              <div key={i} className="heatmap-col">
                {col.map((c) => (
                  <span
                    key={c.day}
                    className={`heatmap-cell l${c.inYear ? level(c.words) : 'x'}`}
                    data-tip={c.inYear ? `${dayLabel(c.day, { weekday: 'long', month: 'short', day: 'numeric' })}|${wordsOf(c.words)}` : undefined}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="heatmap-legend">
          {t('Less')}
          {AND}
          {[0, 1, 2, 3, 4].map((l) => (
            <span key={l} className={`heatmap-cell l${l}`} />
          ))}
          {t('More')}
        </div>
        {tip}
      </section>
      <Patterns s={s} year={year} />
    </>
  )
}

// ——— Word analysis ———

function Words({ s }: { s: InsightsSummary }) {
  const st = s.style
  const maxWord = st.topWords[0]?.count ?? 1
  return (
    <>
      <PageHead title={t('Word analysis')} sub={t('Prose health and vocabulary across the whole writing folder')} />
      <div className="ins-grid4">
        <Stat index={0} label={t('Avg sentence')} value={st.avgSentence} format={(v) => t('{words} words||an average', { words: tenth(v) })} sub={t('longest: {words}', { words: wordsOf(st.longestSentence) })} icon={<PulseIcon />} tone="var(--horizon)" />
        <Stat index={1} label={t('Dialogue')} value={st.dialoguePercent} format={(v) => percent(Math.round(v))} sub={t('of the prose is spoken')} icon={<SpeechIcon />} tone="var(--dusk)" />
        <Stat index={2} label={t('Adverb density')} value={st.adverbsPer1k} format={tenth} sub={t('-ly words per 1,000')} icon={<FeatherIcon />} tone="var(--warning)" />
        <Stat index={3} label={t('Vocabulary')} value={st.vocabulary} sub={tn('different words · richness {percent}', st.vocabulary, { one: 'different word · richness {percent}', percent: percent(st.richness, 2) })} icon={<BookIcon />} tone="var(--success)" />
      </div>
      <div className="ins-two">
        <section className="ins-card">
          <h3 className="ins-card-title">{t('Most used words')}</h3>
          <p className="ins-card-note">{t('Common words like "the" and "said", and your tracked characters, are left out.')}</p>
          <ol className="word-bars">
            {st.topWords.slice(0, 20).map((w) => (
              <li key={w.word}>
                <span className="word-bars-word">{w.word}</span>
                {AND}
                <span className="word-bars-track">
                  <span style={{ width: `${(w.count / maxWord) * 100}%` }} />
                </span>
                <span className="word-bars-n">{n(w.count)}</span>
              </li>
            ))}
          </ol>
        </section>
        <section className="ins-card">
          <h3 className="ins-card-title">{t('Most used -ly words')}</h3>
          <p className="ins-card-note">{t('Worth a look when one keeps coming back.')}</p>
          <div className="word-chips">
            {st.topAdverbs.map((w) => (
              <span key={w.word} className="word-chip">
                {w.word} <b>{n(w.count)}</b>
              </span>
            ))}
            {st.topAdverbs.length === 0 && <span className="ins-card-note">{t('None yet.')}</span>}
          </div>
        </section>
      </div>
      <section className="ins-card">
        <h3 className="ins-card-title">{t('By file')}</h3>
        <table className="ins-table">
          <thead>
            <tr>
              <th>{t('File')}</th>
              <th>{t('Words')}</th>
              <th>{t('Avg sentence')}</th>
              <th>{t('Dialogue')}</th>
            </tr>
          </thead>
          <tbody>
            {s.perFile.map((f) => (
              <tr key={f.path}>
                <td className="ins-table-file">{f.path.replace(/\.md$/i, '')}</td>
                <td>{n(f.words)}</td>
                <td>{tenth(f.avgSentence)}</td>
                <td>{percent(Math.round(f.dialoguePercent))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  )
}

// ——— Characters ———

function CharacterEditor({ list, onSave, onClose }: { list: TrackedCharacter[]; onSave: (l: TrackedCharacter[]) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(list.map((c) => ({ ...c, aliasText: c.aliases.join(', ') })))
  return (
    <section className="ins-card char-editor">
      <h3 className="ins-card-title">{t('Tracked characters')}</h3>
      <p className="ins-card-note">{t('Aliases count as the same character (nicknames, titles). Separate them with commas.')}</p>
      {draft.map((c, i) => (
        <div key={i} className="char-edit-row">
          <input type="color" value={c.color || '#9497ff'} aria-label={t('Color for {name}', { name: c.name })} onChange={(e) => setDraft(draft.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)))} />
          <input value={c.name} placeholder={t('Name')} onChange={(e) => setDraft(draft.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
          <input value={c.aliasText} placeholder={t('Aliases')} onChange={(e) => setDraft(draft.map((x, j) => (j === i ? { ...x, aliasText: e.target.value } : x)))} />
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Stop tracking {name}', { name: c.name })} onClick={() => setDraft(draft.filter((_, j) => j !== i))}>
            <CloseIcon size={14} />
          </button>
        </div>
      ))}
      <div className="field-inline">
        <button className="tw-btn tw-btn-sm" onClick={() => setDraft([...draft, { name: '', aliases: [], color: '', aliasText: '' }])}>
          <PlusIcon size={14} />
          {t('Add character')}
        </button>
        <span className="tw-spacer" />
        <button className="tw-btn tw-btn-sm tw-btn-ghost" onClick={onClose}>
          {t('Cancel')}
        </button>
        <button
          className="tw-btn tw-btn-sm tw-btn-primary"
          onClick={() => onSave(draft.map(({ aliasText, ...c }) => ({ ...c, aliases: aliasText.split(',').map((a) => a.trim()).filter(Boolean) })))}
        >
          {t('Save and recount')}
        </button>
      </div>
    </section>
  )
}

function Characters({ s }: { s: InsightsSummary }) {
  const [editing, setEditing] = useState(false)
  const setCharacters = useInsights((st) => st.setCharacters)
  const total = s.characters.reduce((a, c) => a + c.mentions, 0)
  const ranked = [...s.characters].sort((a, b) => b.mentions - a.mentions)
  const max = ranked[0]?.mentions || 1
  const colorOf = new Map(s.characters.map((c) => [c.name, c.color]))
  const tracked = s.characters.map(({ name, aliases, color }) => ({ name, aliases, color }))
  return (
    <>
      <PageHead title={t('Characters')} sub={tn('{mentions} across {n} tracked characters', s.characters.length, { one: '{mentions} across {n} tracked character', mentions: tn('{n} mentions', total, { one: '{n} mention' }) })}>
        <button className="tw-btn tw-btn-sm" onClick={() => setEditing((e) => !e)}>
          <PeopleIcon size={14} />
          {t('Edit characters')}
        </button>
      </PageHead>
      {editing && (
        <CharacterEditor
          list={tracked}
          onClose={() => setEditing(false)}
          onSave={(list) => {
            setEditing(false)
            void setCharacters(list)
          }}
        />
      )}
      {s.characters.length === 0 ? (
        <Empty>{t('No characters tracked yet. Add names above, or pick from the suggestions below.')}</Empty>
      ) : (
        <div className="ins-two">
          <section className="ins-card">
            <h3 className="ins-card-title">{t('Screen time')}</h3>
            <ol className="char-bars">
              {ranked.map((c) => (
                <li key={c.name}>
                  <span className="char-name" style={{ color: c.color }}>
                    {c.name}
                  </span>
                  {AND}
                  <span className="char-track">
                    <span style={{ width: `${(c.mentions / max) * 100}%`, '--c': c.color } as React.CSSProperties} />
                  </span>
                  <span className="char-n">
                    {n(c.mentions)} · {percent(Math.round(c.share))}
                  </span>
                </li>
              ))}
            </ol>
          </section>
          <div className="ins-stack">
            <section className="ins-card">
              <h3 className="ins-card-title">{t('Most paired')}</h3>
              <p className="ins-card-note">{t('Characters named in the same paragraph.')}</p>
              <ul className="pair-list">
                {s.pairs.map((p) => (
                  <li key={`${p.a}|${p.b}`}>
                    <span>
                      <b style={{ color: colorOf.get(p.a) }}>{p.a}</b> <span className="pair-x">×</span> <b style={{ color: colorOf.get(p.b) }}>{p.b}</b>
                    </span>
                    {AND}
                    <span className="pair-n">{tn('{n} scenes', p.scenes, { one: '{n} scene' })}</span>
                  </li>
                ))}
                {s.pairs.length === 0 && <li className="ins-card-note">{t('No two tracked characters share a paragraph yet.')}</li>}
              </ul>
            </section>
            <section className="ins-card">
              <h3 className="ins-card-title">{t('Where they live')}</h3>
              <ul className="pair-list where-list">
                {s.perFile
                  .filter((f) => f.topCharacter)
                  .map((f) => (
                    <li key={f.path}>
                      <span className="ins-table-file">{f.path.replace(/\.md$/i, '')}</span>
                      {AND}
                      <span className="pair-n" style={{ color: colorOf.get(f.topCharacter!) }}>
                        {f.topCharacter} · {n(f.topMentions)}
                      </span>
                    </li>
                  ))}
              </ul>
            </section>
          </div>
        </div>
      )}
      {s.suggestions.length > 0 && (
        <section className="ins-card">
          <h3 className="ins-card-title">{t('Names Tasogare noticed')}</h3>
          <p className="ins-card-note">{t('Capitalised words that keep turning up mid-sentence. Click one to track it.')}</p>
          <div className="word-chips">
            {s.suggestions.map((sg) => (
              <button
                key={sg.name}
                className="word-chip word-chip-add"
                onClick={() => void setCharacters([...tracked, { name: sg.name, aliases: [], color: '' }])}
                title={t('Track {name}', { name: sg.name })}
              >
                <PlusIcon size={12} /> {sg.name} <b>{n(sg.count)}</b>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

// ——— Achievements ———

export const ACH_ICONS: Record<string, (p: { size?: number }) => React.ReactElement> = {
  book: BookIcon,
  pen: FeatherIcon,
  bolt: BoltIcon,
  flame: FlameIcon,
  calendar: CalendarIcon,
  people: PeopleIcon,
  feather: FeatherIcon,
  moon: MoonIcon,
  sun: SunIcon,
  speech: SpeechIcon,
  scale: ScaleIcon
}
const ACH_TONES: Record<string, string> = {
  'Magnum Opus': 'var(--iris)',
  'Ink Spilled': 'var(--dusk)',
  'Big Day': 'var(--warning)',
  Unbroken: 'var(--horizon)',
  Regular: 'var(--success)',
  'Full Cast': '#7dd3fc',
  Wordsmith: '#f9a8d4',
  Hours: 'var(--dusk)',
  Style: 'var(--horizon)',
  Judge: 'var(--success)'
}

function AchievementCard({ def, value, unlockedAt }: { def: AchievementDef; value: number; unlockedAt: number | null }) {
  const Ico = ACH_ICONS[def.icon] ?? TrophyIcon
  const pct = Math.min(100, (value / def.target) * 100)
  return (
    <article className={`ach ${unlockedAt ? 'ach-on' : 'ach-off'}`} style={{ '--tone': ACH_TONES[def.family] ?? 'var(--iris)' } as React.CSSProperties}>
      <div className="ach-top">
        <span className="ach-icon">{unlockedAt ? <Ico size={20} /> : <LockIcon size={18} />}</span>
        {unlockedAt && <TrophyIcon size={16} className="ach-trophy" />}
      </div>
      <h4 className="ach-name">{achievementName(def.name)}</h4>
      <p className="ach-goal">{achievementGoal(def)}</p>
      <div className="ach-bar">
        <span style={{ width: `${pct}%` }} />
      </div>
      <div className="ach-foot">
        <span>{percent(Math.floor(pct))}</span>
        {AND}
        {unlockedAt && <span>{dated(unlockedAt, { year: 'numeric', month: 'numeric', day: 'numeric' })}</span>}
      </div>
    </article>
  )
}

function Achievements({ s }: { s: InsightsSummary }) {
  const [filter, setFilter] = useState<'all' | 'on' | 'off'>('all')
  const on = s.achievements.filter((a) => a.unlockedAt).length
  const shown = s.achievements.filter((a) => (filter === 'all' ? true : filter === 'on' ? a.unlockedAt : !a.unlockedAt))
  return (
    <>
      <PageHead title={t('Achievements')} sub={t('{unlocked} of {all} unlocked', { unlocked: on, all: s.achievements.length })}>
        <div className="tw-seg ins-seg" role="group" aria-label={t('Show')}>
          {(['all', 'on', 'off'] as const).map((f) => (
            <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
              {f === 'all' ? t('All') : f === 'on' ? t('Unlocked') : t('Locked')}
            </button>
          ))}
        </div>
      </PageHead>
      <div className="ach-grid">
        {shown.map((a) => (
          <AchievementCard key={a.def.id} {...a} />
        ))}
      </div>
    </>
  )
}

// ——— The view ———

export function InsightsView() {
  const summary = useInsights((s) => s.summary)
  const page = useInsights((s) => s.page)
  const toggleSidebar = useStore((s) => s.toggleSidebar)
  return (
    <main className="chat insights-view">
      <header className="chat-head drag">
        <button className="tw-btn tw-btn-ghost tw-btn-icon no-drag" aria-label={t('Toggle sidebar (Ctrl+B)')} title={t('Toggle sidebar (Ctrl+B)')} onClick={toggleSidebar}>
          <SidebarIcon />
        </button>
        <h1 className="chat-title">{t('Insights')}</h1>
      </header>
      <div className="insights-scroll">
        <div className="insights-page" key={page}>
          {!summary ? (
            <Empty>{t('Reading your writing folder…')}</Empty>
          ) : summary.files === 0 && !summary.scanning ? (
            <Empty>
              {t('No documents yet. Insights read the markdown files in your writing folder ({folder}). Write in the Writing tab, or point Settings → Documents at your manuscript folder.', { folder: summary.folder })}
            </Empty>
          ) : (
            <PageBody page={page} s={summary} />
          )}
        </div>
      </div>
    </main>
  )
}

function PageBody({ page, s }: { page: InsightsPage; s: InsightsSummary }) {
  switch (page) {
    case 'dashboard':
      return <Dashboard s={s} />
    case 'trends':
      return <Trends s={s} />
    case 'records':
      return <Records s={s} />
    case 'heatmap':
      return <Heatmap s={s} />
    case 'words':
      return <Words s={s} />
    case 'characters':
      return <Characters s={s} />
    case 'achievements':
      return <Achievements s={s} />
    case 'reports':
      return <ReportsPage s={s} />
    default:
      return <AiPage page={page} s={s} />
  }
}

