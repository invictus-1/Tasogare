import { useId, useState, useEffect } from 'react'
import type { InsightsSummary } from '@shared/insights'
import { distance, milestones, monthStart, offset, peakWindow, records, timeline, weekday, yearPair } from '@shared/trends'
import { Celebration } from './Celebration'
import { percent } from '@shared/insights'
import { date as dated, number, t, tn, tnx } from '@/words'

type Props = { s: InsightsSummary }

// Writer insights → Trends and Records: where the words went over time, and the best of them. Everything
// is worked out in shared/trends.ts from the one summary the other pages read.
const n = (x: number) => number(Math.round(x))
const wordsOf = (x: number) => tn('{n} words', Math.round(x), { one: '{n} word' })
const compact = (x: number) => number(x, { notation: 'compact', maximumFractionDigits: 1 })
const date = (day: string, format = 'short') =>
  dated(new Date(day + 'T00:00Z'), {
    month: format === 'month' ? 'long' : 'short',
    day: format === 'month' ? undefined : 'numeric',
    year: format === 'short' ? undefined : 'numeric',
    timeZone: 'UTC'
  })
const hour = (h: number) => (h % 24).toString().padStart(2, '0') + ':00'
const names = Array.from({ length: 7 }, (_, i) => dated(Date.UTC(2023, 0, 1 + i), { weekday: 'short', timeZone: 'UTC' }))
const change = (now: number, prior: number | null) =>
  prior === null
    ? t('Waiting for a full comparison')
    : prior === 0
      ? t('0 words in the previous period')
      : t('{change} vs previous period', { change: (now > prior ? '+' : '') + percent((now / prior - 1) * 100, 1) })

function Growth({ data }: { data: ReturnType<typeof timeline> }) {
  const id = useId()
  const { points, total } = data
  const last = points.length - 1
  const [cursor, set] = useState<number | null>(null)
  const i = Math.min(cursor ?? last, last)
  const p = points[i]
  const x = (j: number) => (last ? (j / last) * 100 : 100)
  const y = (v: number) => 100 - (96 * v) / Math.max(1, total)
  const line = points.map((d, j) => (j ? 'L' : 'M') + x(j) + ' ' + y(d.total)).join(' ')
  return (
    <>
      <div className="ag-row">
        <h3 className="ins-card-title">{t('Cumulative words')}</h3>
        <span>
          {date(p.day, 'full')} · +{n(p.words)} · <b>{t('{words} in range', { words: n(p.total) })}</b>
        </span>
      </div>
      {last && total ? (
        <div className="ag-graph">
          <div className="ag-scale">
            <span>{compact(total)}</span>
            <span>{compact(total / 2)}</span>
            <span>0</span>
          </div>
          <div
            className="ag-plot"
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              set(Math.max(0, Math.min(last, Math.round((last * (e.clientX - rect.left)) / rect.width))))
            }}
            onPointerLeave={() => set(null)}
          >
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <linearGradient id={id} x2="0" y2="1">
                  <stop stopColor="var(--iris)" stopOpacity=".47" />
                  <stop offset="1" stopColor="var(--dusk)" stopOpacity=".03" />
                </linearGradient>
              </defs>
              <path d={line + ' L100 100 H0 Z'} fill={`url(#${id})`} />
              <path
                d={line}
                fill="none"
                stroke="var(--dusk)"
                strokeWidth="2.6"
                vectorEffect="non-scaling-stroke"
                strokeLinejoin="round"
              />
            </svg>
            <i style={{ left: x(i) + '%', top: y(p.total) + '%' }} />
            <input
              type="range"
              aria-label={t('Inspect cumulative words')}
              min={0}
              max={last}
              value={i}
              aria-valuetext={t('{date}, {words}, {total} in all', { date: date(p.day, 'full'), words: wordsOf(p.words), total: n(p.total) })}
              onChange={(e) => set(+e.target.value)}
              onBlur={() => set(null)}
            />
          </div>
          <div className="ag-axis">
            {[0, Math.floor(last / 2), last]
              .filter((v, k, a) => a.indexOf(v) === k)
              .map((j) => (
                <span key={j}>{date(points[j].day)}</span>
              ))}
          </div>
        </div>
      ) : (
        <p className="ag-note">
          {total ? t('Your curve begins with the next tracked day.') : t('No words recorded in this period.')}
        </p>
      )}
    </>
  )
}

function Clock({ s }: Props) {
  const { hours } = s
  const peak = peakWindow(hours)
  const max = Math.max(1, ...hours)
  const [index, set] = useState<number | null>(null)
  const h = index ?? peak.hour
  return (
    <section className="ins-card ag-clock">
      <h3 className="ins-card-title">{t('Writing clock · all time')}</h3>
      <svg viewBox="-126 -126 252 252" role="img" aria-label={t('Hourly word totals. Midnight at the top.')}>
        {[60, 80, 98].map((r) => (
          <circle key={r} r={r} stroke="var(--line)" fill="none" strokeDasharray="2 4" />
        ))}
        {hours.map((v, j) => (
          <g
            key={j}
            transform={`rotate(${j * 15})`}
            onMouseEnter={() => set(j)}
            onMouseLeave={() => set(null)}
            onClick={() => set(j)}
          >
            <path d="M-6 -50 L-13 -100 H13 L6 -50Z" fill="transparent" />
            <path
              d={`M0 -55 V-${56 + (40 * v) / max}`}
              strokeWidth="9"
              strokeLinecap="round"
              stroke={
                index === j
                  ? 'var(--ink)'
                  : !v
                    ? 'var(--line)'
                    : (j - peak.hour + 24) % 24 < 3
                      ? 'var(--horizon)'
                      : 'var(--iris)'
              }
            />
            {j % 3 === 0 && (
              <text transform={`translate(0 -113) rotate(${-j * 15})`} y="4">
                {hour(j).slice(0, 2)}
              </text>
            )}
          </g>
        ))}
        <text y="-9">{index !== null ? hour(h) : t('Peak hours')}</text>
        <text y="12" className="ag-time">
          {index !== null ? compact(hours[h]) : peak.words ? hour(h).slice(0, 2) + '–' + hour(h + 3).slice(0, 2) : '—'}
        </text>
      </svg>
      <div className="ag-note">
        {index !== null
          ? hour(h) + ' · ' + wordsOf(hours[h])
          : peak.words
            ? hour(h) + '–' + hour(h + 3) + ' · ' + wordsOf(peak.words)
            : t('Waiting for the first writing scan')}
      </div>
      <input
        type="range"
        min="0"
        max="23"
        value={h}
        aria-label={t('Inspect an hour')}
        aria-valuetext={hour(h) + ', ' + wordsOf(hours[h])}
        onChange={(e) => set(+e.target.value)}
        onBlur={() => set(null)}
      />
    </section>
  )
}

function WeekGrid({ s }: Props) {
  const data = s.weekHours
  const [index, set] = useState(0)
  if (!data)
    return (
      <section className="ins-card">
        <h3 className="ins-card-title">{t('Weekday × hour')}</h3>
        <p className="ag-note">
          {t('This chart starts with the next words you write. What was counted before has no weekday kept beside its hour.')}
        </p>
      </section>
    )
  const max = Math.max(...data.cells)
  const label = (j: number) => names[Math.floor(j / 24)] + ' · ' + hour(j) + ' · ' + wordsOf(data.cells[j])
  return (
    <section className="ins-card">
      <div className="ag-row">
        <h3 className="ins-card-title">{t('Weekday × hour')}</h3>
        <span>{t('Since {date}', { date: date(data.since, 'full') })}</span>
      </div>
      <div className="ag-over">
        <div className="ag-matrix">
          <span />
          {data.cells.slice(0, 24).map((_, j) => (
            <span key={j}>{j % 3 === 0 ? hour(j).slice(0, 2) : ''}</span>
          ))}
          {names.map((day, d) => (
            <div className="ag-matrix-row" key={day}>
              <span>{day}</span>
              {data.cells.slice(d * 24, d * 24 + 24).map((v, h) => {
                const j = d * 24 + h
                const color =
                  v && v === max
                    ? 'var(--horizon)'
                    : v
                      ? `color-mix(in srgb,var(--iris) ${24 + 76 * Math.sqrt(v / max)}%,var(--surface))`
                      : 'var(--line)'
                return (
                  <button
                    key={h}
                    aria-label={label(j)}
                    title={label(j)}
                    tabIndex={index === j ? 0 : -1}
                    style={{ background: color }}
                    onFocus={() => set(j)}
                    onMouseEnter={() => set(j)}
                    onClick={() => set(j)}
                    onKeyDown={(e) => {
                      const delta: Record<string, number> = { ArrowUp: -24, ArrowDown: 24, ArrowLeft: -1, ArrowRight: 1 }
                      if (!(e.key in delta)) return
                      e.preventDefault()
                      const target = Math.max(0, Math.min(167, j + delta[e.key]))
                      e.currentTarget.closest('.ag-matrix')?.querySelectorAll('button')[target].focus()
                    }}
                  />
                )
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="ag-row">
        <span>{label(index)}</span>
        <span>{t('Peak cell · {words}', { words: wordsOf(max) })}</span>
      </div>
    </section>
  )
}

function Calendar({ s, end }: Props & { end: string }) {
  const current = monthStart(end)
  const [start, set] = useState(current)
  const first = s.trackingSince ?? s.days[0]?.day ?? end
  const length = distance(start, monthStart(start, 1))
  const counts = new Map(s.days.map((d) => [d.day, d.words]))
  const days = Array.from({ length }, (_, j) => offset(start, j))
  const words = days.map((day) => counts.get(day) ?? 0)
  const max = Math.max(1, ...words)
  return (
    <section className="ins-card">
      <div className="ag-row">
        <h3 className="ins-card-title">{t('Daily words')}</h3>
        <div className="ag-switch">
          <button
            aria-label={t('Previous month')}
            disabled={start <= monthStart(first)}
            onClick={() => set(monthStart(start, -1))}
          >
            ‹
          </button>
          <b>{date(start, 'month')}</b>
          <button aria-label={t('Next month')} disabled={start >= current} onClick={() => set(monthStart(start, 1))}>
            ›
          </button>
        </div>
      </div>
      <div className="ag-over">
        <div className="ag-calendar">
          {names.map((day) => (
            <span key={day}>{day}</span>
          ))}
          {days.map((day, j) => {
            const known = day >= first && day <= end
            return (
              <div
                key={day}
                aria-current={day === end ? 'date' : undefined}
                style={{
                  gridColumnStart: j ? undefined : weekday(start) + 1,
                  background: words[j]
                    ? `color-mix(in srgb,var(--iris) ${6 + (20 * words[j]) / max}%,var(--surface))`
                    : undefined
                }}
              >
                <small>{j + 1}</small>
                <b>{known ? n(words[j]) : '—'}</b>
              </div>
            )
          })}
        </div>
      </div>
      <div className="ag-row">
        <span>
          {wordsOf(words.reduce((a, b) => a + b, 0))} · {tn('{n} active days', words.filter(Boolean).length, { one: '{n} active day' })}
        </span>
        <span>{t('— Outside tracking')}</span>
      </div>
    </section>
  )
}

export function Trends({ s }: Props) {
  const [span, set] = useState(30)
  const end = s.last14.at(-1)!.day
  const data = timeline(s.days, end, span, s.trackingSince)
  const { total, prior, active, rate, points } = data
  const pair = yearPair(s.days, end, s.trackingSince)
  const max = Math.max(pair.current, pair.previous ?? 0, 1)
  return (
    <>
      <header className="ins-head">
        <div>
          <h1 className="ins-title">{t('Trends')}</h1>
          <div className="ins-sub">
            {t('Words added between scans · {from} – {to}', { from: date(points[0].day, 'full'), to: date(end, 'full') })}
          </div>
        </div>
        <div className="ag-switch" role="group" aria-label={t('Growth range')}>
          {[7, 30, 90, 365].map((v) => (
            <button key={v} aria-pressed={span === v} onClick={() => set(v)}>
              {t('{days}d', { days: v })}
            </button>
          ))}
        </div>
      </header>
      <section className="ins-card ag-growth">
        <div className="ag-highlights">
          {[
            [t('Words added'), n(total), change(total, prior)],
            [t('Daily pace'), n(rate), t('Per calendar day')],
            [t('Active days'), active + ' / ' + points.length, t('{percent} consistency', { percent: percent((active / points.length) * 100) })],
            [t('On writing days'), active ? n(total / active) : '—', t('Average words')]
          ].map(([label, value, note]) => (
            <div key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
              <span>{note}</span>
            </div>
          ))}
        </div>
        <Growth key={span} data={data} />
      </section>
      <div className="ag-pair">
        <Clock s={s} />
        <WeekGrid s={s} />
      </div>
      <section className="ins-card">
        <div className="ag-row">
          <h3 className="ins-card-title">{t('Year to date')}</h3>
          <span>
            {pair.previous === null ? t('Tracking began after {date}', { date: date(pair.year - 1 + '-01-01', 'full') }) : change(pair.current, pair.previous)}
          </span>
        </div>
        {[pair.current, pair.previous].map((value, i) => (
          <div key={i} className="ag-yoy">
            <span>{date(i ? pair.priorEnd : end, 'full')}</span>
            <div>
              <i style={{ width: (100 * (value ?? 0)) / max + '%' }} />
            </div>
            <b>{value === null ? '—' : n(value)}</b>
          </div>
        ))}
      </section>
      <Calendar s={s} end={end} />
    </>
  )
}

const drawings = [
  'M12 44H68 M18 36A12 12 0 0 1 42 36 M6 38L24 31L41 39L55 28L74 38 M30 17V12 M13 24L9 20 M47 24L51 20',
  'M11 44L30 21L39 30L51 15L72 44Z M23 30L30 33L35 27 M43 25L51 29L58 25 M51 15V6L63 9L51 12',
  'M51 12A17 17 0 1 0 64 33A16 16 0 0 1 51 12Z M13 25H25 M19 19V31 M14 41H38 M22 47H50',
  'M8 44Q24 37 40 44Q56 37 72 44V15Q56 10 40 17Q24 10 8 15Z M40 17V44 M15 22L31 23 M15 29L31 30 M49 23L65 22 M49 30L65 29',
  'M24 10H56Q56 32 40 35Q24 32 24 10Z M24 14H14Q14 27 30 27 M56 14H66Q66 27 50 27 M40 35V43 M28 46H52 M36 20L39 23L45 17',
  'M41 6Q30 22 37 28Q31 29 27 21C13 41 35 52 45 46Q64 40 52 20L49 26Q48 16 41 6Z M41 31Q30 43 41 46Q50 42 41 31Z'
]
function recordLabel(i: number, k: string, v: number) {
  if (!k) return t('Waiting for writing')
  if (i === 0) return date(k, 'full')
  if (i === 1) return date(k, 'full') + ' – ' + date(offset(k, 6), 'full')
  if (i === 2) return date(k + '-01', 'month')
  if (i === 5) return (v > 1 ? date(offset(k, 1 - v), 'full') + ' – ' : '') + date(k, 'full')
  if (i === 3) return t('{year} Q{quarter}', { year: k.slice(0, 4), quarter: k.slice(-1) })
  return k
}

export function Records({ s }: Props) {
  const end = s.last14.at(-1)!.day
  const best = records(s.days)
  const { last, next } = milestones(s.written)
  const pace = timeline(s.days, end, 30, s.trackingSince)
  const remaining = next - s.written
  const eta = Math.ceil(remaining / pace.rate)
  const [preview, set] = useState(0)
  useEffect(() => {
    if (!preview) return
    const timer = setTimeout(() => set(0), 3300)
    return () => clearTimeout(timer)
  }, [preview])
  return (
    <>
      <header className="ins-head">
        <div>
          <h1 className="ins-title">{t('Records')}</h1>
          <div className="ins-sub">
            {s.trackingSince ? t('Personal bests since {date}', { date: date(s.trackingSince, 'full') }) : t('Personal bests across all tracked days')}
          </div>
        </div>
        <div className="ag-switch">
          <button onClick={() => set((x) => x + 1)}>{t('Preview celebration')}</button>
        </div>
      </header>
      <section className="ins-card ag-achievement">
        <div>
          <h3 className="ins-card-title">{t('Next milestone · {words}', { words: wordsOf(next) })}</h3>
          {tnx('<strong>{n}</strong> words tracked', Math.round(s.written), { one: '<strong>{n}</strong> word tracked', strong: (x) => <strong>{x}</strong> })}
          <div className="ag-progress">
            <i style={{ width: (100 * (s.written - last)) / (next - last) + '%' }} />
          </div>
          <div className="ag-row">
            <span>{n(last)}</span>
            <b>{t('{words} to go', { words: n(remaining) })}</b>
            <span>{n(next)}</span>
          </div>
          <p className="ag-note">
            {pace.points.length >= 7 && pace.active >= 3 && eta <= 3650
              ? tn('Around {date} at {rate} words/day over the last {n} days.', pace.points.length, {
                  one: 'Around {date} at {rate} words/day over the last {n} day.',
                  date: date(offset(end, eta), 'full'),
                  rate: n(pace.rate)
                })
              : t('A projected date appears when there’s enough recent writing to estimate your pace.')}
          </p>
        </div>
      </section>
      <div className="ag-trophies">
        {[t('Best day'), t('Best week'), t('Best month'), t('Best quarter'), t('Best year'), t('Longest streak')].map((label, i) => {
          const { key, value } = best[i]
          return (
            <section className="ins-card" key={label}>
              <svg
                aria-hidden="true"
                viewBox="0 0 80 54"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="40" cy="27" r="25" fill="currentColor" opacity=".1" />
                <path d={drawings[i]} />
                <path d="M65 6V14M61 10H69M10 30V34M8 32H12" stroke="var(--horizon)" />
              </svg>
              <h3 className="ins-card-title">{label}</h3>
              <div>
                {i === 5
                  ? tnx('<strong>{shown}</strong> days', value, { one: '<strong>{shown}</strong> day', strong: (x) => <strong>{x}</strong>, shown: value ? n(value) : '—' })
                  : tnx('<strong>{shown}</strong> words', value, { one: '<strong>{shown}</strong> word', strong: (x) => <strong>{x}</strong>, shown: value ? n(value) : '—' })}
              </div>
              <span>{recordLabel(i, key, value)}</span>
            </section>
          )
        })}
      </div>
      <div className="ag-note ag-caption">
        {t('Calendar periods include work in progress. Weeks begin on Monday. Ties show the earliest record.')}
      </div>
      {preview > 0 && <Celebration key={preview} message={t('Milestone preview')} />}
    </>
  )
}
