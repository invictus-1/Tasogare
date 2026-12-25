import { useState } from 'react'
import { percent, type InsightsSummary } from '@shared/insights'
import { period, summarize } from '@shared/trends'
import { date, number, sentences, t, tn } from '@/words'

// The parts of Writer insights' Dashboard and Heatmap that look at a stretch of days: the writing pace
// over 14, 30 or 90 of them, and a year's months, weekdays and hours.

const n = (v: number) => number(Math.round(v))
const wordsOf = (v: number) => tn('{n} words', Math.round(v), { one: '{n} word' })
const daysOf = (v: number) => tn('{n} days', v, { one: '{n} day' })
const label = (day: string, year = false) => date(new Date(day + 'T12:00'), { month: 'short', day: 'numeric', ...(year && { year: 'numeric' }) })
const peak = (numbers: number[]) => numbers.indexOf(Math.max(...numbers))
const month = (i: number) => date(new Date(2000, i, 1), { month: 'short' })
const weekday = (i: number) => date(new Date(2023, 0, 1 + i), { weekday: 'short' })

function Metric({ name, value, note }: { name: string; value: string; note: string }) {
  return <div className="ag-metric"><span>{name}</span><b>{value}</b><small>{note}</small></div>
}

// The count shows on hover and on focus. A chart is one stop for Tab, and the arrow keys go along it.
function Strip({ data, title }: { data: { name: string; value: number; tick: string }[]; title: string }) {
  const [over, setOver] = useState<number | null>(null)
  const [stop, setStop] = useState(data.length - 1)
  const max = Math.max(...data.map(d => d.value))
  const point = over === null ? null : data[over]
  if (!max) return <p className="ins-note">{t('No words recorded for this period.')}</p>
  return <div className="ag-strip">
    <div className="ag-track" role="group" aria-label={title}>
      {data.map((d,i) => <div key={d.name} tabIndex={i === Math.min(stop, data.length - 1) ? 0 : -1} role="img" aria-label={`${d.name}, ${wordsOf(d.value)}`}
        className="ag-column" onMouseEnter={() => setOver(i)} onMouseLeave={() => setOver(null)}
        onFocus={() => { setOver(i); setStop(i) }} onBlur={() => setOver(null)}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
          if (!step) return
          e.preventDefault()
          const next = e.currentTarget.parentElement?.children[i + step]
          if (next instanceof HTMLElement) next.focus()
        }}>
        <i className={d.value === max ? 'peak' : ''} style={{height: d.value ? `max(2px, ${100*d.value/max}%)` : 0}} />
        <small>{d.tick}</small>
      </div>)}
    </div>
    <span className="ag-readout">{point ? `${point.name} · ${wordsOf(point.value)}` : t('Peak · {when} · {words}', { when: data.find(d=>d.value === max)?.name ?? '', words: wordsOf(max) })}</span>
  </div>
}

export function Recent({s}: {s: InsightsSummary}) {
  const [span, setSpan] = useState(14)
  const [history, setHistory] = useState(false)
  const today = s.last14.at(-1)?.day
  if (!today) return null
  const last = s.days.filter(d=>d.words > 0 && d.day <= today).map(d=>d.day).sort().at(-1)
  const end = history && last ? last : today
  const p = period(s.days, end, span, s.trackingSince)
  const change = p.prior === null ? null : p.total - p.prior
  const delta = change === null ? t('Earlier period incomplete') :
    change === 0 ? t('Same as previous period') : tn('{change} vs previous {n} days', span, { one: '{change} vs previous {n} day', change: `${change > 0 ? '+' : '−'}${n(Math.abs(change))}` })
  return <section className="ins-card ag-recent">
    <div className="ag-row">
      <h3 className="ins-card-title">{history ? t('Last active period') : t('Writing pace')} <span>· {label(p.start)} – {label(end, true)}</span></h3>
      <div className="tw-seg" role="group" aria-label={t('Days shown')}>
        {[14,30,90].map(v=><button key={v} aria-pressed={v===span} onClick={()=>{setSpan(v);setHistory(false)}}>{daysOf(v)}</button>)}
      </div>
    </div>
    {p.count ? <div className="ag-split">
      <Strip title={t('Daily words')} key={end+span} data={p.series.map((d,i)=>({ name: label(d.day), value: d.words,
        tick: i % (span===14 ? 2 : span===30 ? 5 : 15) === 0 ? d.day.slice(-2) : '' }))} />
      <div className="ag-metrics">
        <Metric name={t('Words added')} value={n(p.total)} note={delta} />
        <Metric name={t('Active days')} value={n(p.count)} note={tn('{n} words per active day', Math.round(p.total/p.count), { one: '{n} word per active day' })} />
        <Metric name={t('Median')} value={n(p.median!)} note={t('Words per active day')} />
        <Metric name={t('Longest run')} value={daysOf(p.streak)} note={t('Within this period')} />
      </div>
    </div> : <div className="ag-row ag-quiet"><span>{sentences(tn('No words recorded in the last {n} days.', span, { one: 'No words recorded in the last {n} day.' }), last && t('Last active on {date}.', { date: label(last, true) }))}</span>
      {last && <button className="tw-btn tw-btn-sm" onClick={()=>setHistory(true)}>{t('Show last active period')}</button>}</div>}
    {history && <button className="tw-btn tw-btn-sm" style={{alignSelf:'start'}} onClick={()=>setHistory(false)}>{t('Back to today')}</button>}
  </section>
}

export function Annual({days}: {days: InsightsSummary['days']}) {
  const a = summarize(days)
  if (!a.count) return <p className="ins-note">{t('No activity recorded this year. Choose another year to compare.')}</p>
  const m = peak(a.months), w = peak(a.weekdays)
  return <section className="ins-card ag-metrics ag-year" aria-label={t('Selected year')}>
    <Metric name={t('Best month')} value={month(m)} note={wordsOf(a.months[m])} />
    <Metric name={t('Top weekday')} value={weekday(w)} note={tn('{n} words in total', a.weekdays[w], { one: '{n} word in total' })} />
    <Metric name={t('Median')} value={n(a.median!)} note={t('Words per active day')} />
    <Metric name={t('Longest run')} value={daysOf(a.streak)} note={t('Within this year')} />
  </section>
}

export function Patterns({s,year}: {s: InsightsSummary; year: number}) {
  const a = summarize(s.days.filter(d=>d.day.startsWith(String(year))))
  const [weekly, setWeekly] = useState(false)
  const series = weekly ? a.weekdays : a.months
  const name = weekly ? weekday : month
  const hour = peak(s.hours)
  return <div className="ag-pair">
    <section className="ins-card">
      <div className="ag-row">
        <h3 className="ins-card-title">{t('Words in {year}', { year })}</h3>
        <div className="tw-seg" role="group" aria-label={t('Group words by')}>
          <button aria-pressed={!weekly} onClick={()=>setWeekly(false)}>{t('Month')}</button>
          <button aria-pressed={weekly} onClick={()=>setWeekly(true)}>{t('Weekday')}</button>
        </div>
      </div>
      <Strip key={String(weekly)+year} title={weekly?t('Words by weekday'):t('Words by month')} data={series.map((value,i)=>({name:name(i),tick:name(i),value}))} />
    </section>
    <section className="ins-card">
      <div className="ag-row"><h3 className="ins-card-title">{t('When you write')}</h3><span>{t('All time')}</span></div>
      <Strip title={t('Words by hour, all time')} data={s.hours.map((value,h)=>({name:`${h}:00–${h}:59`,value,tick:h%3===0?String(h).padStart(2,'0'):''}))} />
      {s.hours[hour]>0 && <small className="ag-share">{t('{percent} of hourly words were recorded between {hour}:00 and {hour}:59.', { percent: percent(Math.round(s.hours[hour]*100/s.hours.reduce((x,y)=>x+y,0))), hour })}</small>}
    </section>
  </div>
}
