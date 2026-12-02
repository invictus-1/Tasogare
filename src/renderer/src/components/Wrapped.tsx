import { useEffect, useMemo, useRef, useState } from 'react'
import { timingOf, type AiState } from '@shared/insights'
import { formatCost } from '@shared/pricing'
import { NOVEL_WORDS, type Wrapped } from '@shared/wrapped'
import { useInsights } from '../insightsStore'
import { modelName, useStore } from '../store'
import { ChevronRight, CloseIcon, SparkIcon, TrophyIcon } from './Icons'
import { ACH_ICONS } from './InsightsView'

// Wrapped: a year of writing told a slide at a time, over the theme's own sky, each December. The
// numbers come from the main process (src/main/wrapped.ts); two slides can ask a model for more,
// and only when asked: a deep scan of the year's files, and the writer type.

const n = (v: number): string => Math.round(v).toLocaleString()
const reduceMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const dayName = (day: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }): string => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, opts)
const monthName = (year: number, m: number, style: 'long' | 'short' = 'long'): string => new Date(year, m, 1).toLocaleString(undefined, { month: style })

/** A number that counts up to its value when its slide comes in (at once, with reduced motion). */
function CountUp({ value, format = n }: { value: number; format?: (v: number) => string }) {
  const [shown, setShown] = useState(reduceMotion() ? value : 0)
  useEffect(() => {
    if (reduceMotion()) return setShown(value)
    const start = performance.now()
    let frame = 0
    const step = (now: number): void => {
      const t = Math.min(1, (now - start) / 1200)
      setShown(value * (1 - Math.pow(1 - t, 3)))
      if (t < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [value])
  return <>{format(shown)}</>
}

/** When in the day someone writes most, in a word. */
function writerHours(peak: number): string {
  if (peak >= 21 || peak < 5) return 'a night owl'
  if (peak < 11) return 'an early bird'
  if (peak < 17) return 'an afternoon writer'
  return 'an evening writer'
}

/** The progress of a run started from a slide, with the time it has taken. */
function RunLine({ kind }: { kind: 'story' | 'wrapped' }) {
  const ai = useInsights((s) => s.ai)
  const [now, setNow] = useState(Date.now())
  const running = ai?.running?.kind === kind ? ai.running : null
  useEffect(() => {
    if (!running) return
    const tick = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(tick)
  }, [!!running])
  if (running) {
    const timing = timingOf(running, Math.max(now, running.since ?? 0))
    return (
      <p className="wrapped-run">
        {running.label ?? (running.total > 1 ? 'Reading your year' : 'Waiting for the model…')}
        {running.total > 1 ? `: ${running.done} of ${running.total} calls` : ''}
        {timing ? ` · ${timing}` : ''}
      </p>
    )
  }
  return ai?.error ? <p className="wrapped-run wrapped-error">{ai.error}</p> : null
}

export function WrappedView({ year, onClose }: { year: number; onClose: () => void }) {
  const [w, setW] = useState<Wrapped | null>(null)
  const [at, setAt] = useState(0)
  const [saved, setSaved] = useState<string | null>(null)
  const models = useStore((s) => s.models)
  const ai = useInsights((s) => s.ai)
  const card = useRef<HTMLDivElement>(null)
  const busy = !!ai?.running
  const load = (): void => void window.twilight.getWrapped(year).then(setW)
  useEffect(load, [year])

  const chosen = ai ? modelName(models, ai.config.modelId) : 'the chosen model'
  // A run started here resolves once it is done; the slides then take in what it found.
  const done = (s: AiState): void => {
    useInsights.setState({ ai: s })
    load()
  }
  const failed = (err: unknown): void => useStore.getState().setError(String((err as Error)?.message ?? err))
  const readYear = (): void => void window.twilight.wrappedReadYear(year).then(done).catch(failed)
  const nameType = (): void => void window.twilight.wrappedWriterType(year).then(done).catch(failed)
  const saveImage = async (): Promise<void> => {
    const r = card.current?.getBoundingClientRect()
    if (!r) return
    setSaved(await window.twilight.saveWrappedImage({ x: r.left, y: r.top, width: r.width, height: r.height }, year))
  }

  const slides = useMemo(() => {
    if (!w) return []
    const out: { key: string; node: React.ReactNode }[] = []
    out.push({
      key: 'intro',
      node: (
        <>
          <p className="wrapped-kicker">Tasogare Wrapped</p>
          <p className="wrapped-big">{w.year}</p>
          <p className="wrapped-line">Your year in writing, a slide at a time.</p>
          {w.keptAt && w.year !== new Date().getFullYear() && (
            <p className="wrapped-note">As it stood in {new Date(w.keptAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}.</p>
          )}
          <p className="wrapped-hint">Click, or press →, to go on</p>
        </>
      )
    })
    out.push({
      key: 'words',
      node: (
        <>
          <p className="wrapped-kicker">This year you wrote</p>
          <p className="wrapped-big">
            <CountUp value={w.words} />
          </p>
          <p className="wrapped-line">
            {w.words === 1 ? 'word' : 'words'}
            {w.words >= NOVEL_WORDS / 10 ? `, about ${(w.words / NOVEL_WORDS).toFixed(1)} novels' worth` : ''}.
          </p>
          {w.removed > 0 && <p className="wrapped-sub">And cut {n(w.removed)} on the way, which counts too.</p>}
        </>
      )
    })
    if (w.days > 0)
      out.push({
        key: 'days',
        node: (
          <>
            <p className="wrapped-kicker">You showed up on</p>
            <p className="wrapped-big">
              <CountUp value={w.days} />
            </p>
            <p className="wrapped-line">{w.days === 1 ? 'day' : 'days'} with words written.</p>
            {w.longestStreak && w.longestStreak.days > 1 && (
              <p className="wrapped-sub">
                Your longest run: {w.longestStreak.days} days in a row, {dayName(w.longestStreak.from)} to {dayName(w.longestStreak.to)}.
              </p>
            )}
            {w.bestDay && (
              <p className="wrapped-sub">
                Your biggest day: {dayName(w.bestDay.day, { weekday: 'long', month: 'long', day: 'numeric' })}, with {n(w.bestDay.words)} words.
              </p>
            )}
          </>
        )
      })
    if (w.words > 0) {
      const top = Math.max(...w.months)
      const busiest = w.months.indexOf(top)
      const peak = w.hours ? w.hours.counts.indexOf(Math.max(...w.hours.counts)) : -1
      out.push({
        key: 'when',
        node: (
          <>
            <p className="wrapped-kicker">Your busiest month was</p>
            <p className="wrapped-big">{monthName(w.year, busiest)}</p>
            <div className="wrapped-months" aria-label="Words by month">
              {w.months.map((v, i) => (
                <span key={i} className={i === busiest ? 'top' : ''} title={`${monthName(w.year, i)}: ${n(v)} words`}>
                  <i style={{ height: `${top ? Math.max(4, (v / top) * 100) : 4}%` }} />
                  <b>{monthName(w.year, i, 'short').slice(0, 1)}</b>
                </span>
              ))}
            </div>
            {peak >= 0 && (
              <p className="wrapped-sub">
                You wrote most around {peak}:00, {writerHours(peak)}.{w.hours && !w.hours.ofYear ? ' (From all your writing; hours by year are kept from now on.)' : ''}
              </p>
            )}
          </>
        )
      })
    }
    if (w.cast.top)
      out.push({
        key: 'cast',
        node: (
          <>
            <p className="wrapped-kicker">Your most written character</p>
            <p className="wrapped-big">{w.cast.top.name}</p>
            <p className="wrapped-line">{n(w.cast.top.mentions)} mentions across your manuscript.</p>
            {w.cast.pair && (
              <p className="wrapped-sub">
                And the pair who shared the most scenes: {w.cast.pair.a} and {w.cast.pair.b}, {n(w.cast.pair.scenes)} of them.
              </p>
            )}
          </>
        )
      })
    if (w.style.signature)
      out.push({
        key: 'style',
        node: (
          <>
            <p className="wrapped-kicker">Your signature word</p>
            <p className="wrapped-big">{w.style.signature.word}</p>
            <p className="wrapped-line">used {n(w.style.signature.count)} times, more than any other that isn't a common one.</p>
            <p className="wrapped-sub">
              {Math.round(w.style.dialoguePercent)}% of your prose is dialogue, your sentences run {w.style.avgSentence.toFixed(1)} words on average, and you have a vocabulary of{' '}
              {n(w.style.vocabulary)} words.
            </p>
          </>
        )
      })
    out.push({
      key: 'story',
      node: w.story ? (
        <>
          <p className="wrapped-kicker">Your story was mostly</p>
          <p className="wrapped-big">{w.story.genres[0]?.name ?? 'yours'}</p>
          <div className="wrapped-chips">
            {w.story.genres.map((g) => (
              <span key={g.name} className="wrapped-chip">
                {g.name}
              </span>
            ))}
          </div>
          {w.story.tags.length > 0 && (
            <div className="wrapped-chips wrapped-tags">
              {w.story.tags.map((t) => (
                <span key={t} className="wrapped-chip">
                  {t}
                </span>
              ))}
            </div>
          )}
          {w.story.themes.length > 0 && <p className="wrapped-sub">Its themes: {w.story.themes.map((t) => t.name).join(', ')}.</p>}
          {!w.story.ofYear && <p className="wrapped-note">From your last deep scan, of {new Date(w.story.at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}.</p>}
          <button className="tw-btn tw-btn-sm tw-btn-ghost wrapped-read" disabled={busy} onClick={readYear}>
            Read my year again with {chosen}
          </button>
          <RunLine kind="story" />
        </>
      ) : (
        <>
          <p className="wrapped-kicker">Your genres, tags and themes</p>
          <p className="wrapped-line">A deep scan of this year's files says what your story was made of.</p>
          <button className="tw-btn tw-btn-primary wrapped-read" disabled={busy} onClick={readYear}>
            <SparkIcon size={15} />
            Read my year with {chosen}
          </button>
          <p className="wrapped-note">Uses Story analysis's model and settings; parts it has already read aren't read again.</p>
          <RunLine kind="story" />
        </>
      )
    })
    if (w.chats.replies > 0) {
      const top = w.chats.models[0]
      out.push({
        key: 'chats',
        node: (
          <>
            <p className="wrapped-kicker">Your favourite writing partner</p>
            <p className="wrapped-big wrapped-big-name">{modelName(models, top.model)}</p>
            <p className="wrapped-line">
              {n(top.replies)} replies, {n(top.words)} words.
            </p>
            <ol className="wrapped-models">
              {w.chats.models.map((m) => (
                <li key={m.model}>
                  <span>{modelName(models, m.model)}</span>
                  <span>{n(m.replies)} replies</span>
                </li>
              ))}
            </ol>
            <p className="wrapped-sub">
              {n(w.chats.conversations)} chats and {n(w.chats.replies)} replies in all{w.chats.costUsd ? `, about ${formatCost(w.chats.costUsd)}` : ''}.
            </p>
          </>
        )
      })
    }
    if (w.achievements.length || w.judge.judgments || w.judge.battles)
      out.push({
        key: 'milestones',
        node: (
          <>
            <p className="wrapped-kicker">Unlocked this year</p>
            <p className="wrapped-big">
              <CountUp value={w.achievements.length} />
            </p>
            <p className="wrapped-line">{w.achievements.length === 1 ? 'achievement' : 'achievements'}</p>
            <div className="wrapped-achievements">
              {w.achievements.slice(0, 8).map((a) => {
                const Icon = ACH_ICONS[a.icon] ?? TrophyIcon
                return (
                  <span key={a.id} className="wrapped-chip">
                    <Icon size={14} />
                    {a.name}
                  </span>
                )
              })}
            </div>
            {(w.judge.judgments > 0 || w.judge.battles > 0) && (
              <p className="wrapped-sub">
                And {n(w.judge.judgments)} {w.judge.judgments === 1 ? 'passage' : 'passages'} put before the Judge, {n(w.judge.battles)}{' '}
                {w.judge.battles === 1 ? 'battle' : 'battles'}.
              </p>
            )}
          </>
        )
      })
    out.push({
      key: 'type',
      node: w.writerType ? (
        <>
          <p className="wrapped-kicker">Your writer type</p>
          <p className="wrapped-big wrapped-big-name">{w.writerType.title}</p>
          <p className="wrapped-line">{w.writerType.why}</p>
          <button className="tw-btn tw-btn-sm tw-btn-ghost wrapped-type" disabled={busy} onClick={nameType}>
            Ask again
          </button>
          <RunLine kind="wrapped" />
        </>
      ) : (
        <>
          <p className="wrapped-kicker">Your writer type</p>
          <p className="wrapped-line">One call to {chosen} names the kind of writer your year shows.</p>
          <button className="tw-btn tw-btn-primary wrapped-type" disabled={busy} onClick={nameType}>
            <SparkIcon size={15} />
            Find my writer type
          </button>
          <p className="wrapped-note">It is sent the numbers on these slides and your tags, never your writing.</p>
          <RunLine kind="wrapped" />
        </>
      )
    })
    out.push({
      key: 'recap',
      node: (
        <>
          <div className="wrapped-card" ref={card}>
            <p className="wrapped-card-head">
              黄昏 <span>Wrapped {w.year}</span>
            </p>
            {w.writerType && <p className="wrapped-card-type">{w.writerType.title}</p>}
            <dl>
              <div>
                <dt>Words</dt>
                <dd>{n(w.words)}</dd>
              </div>
              <div>
                <dt>Days written</dt>
                <dd>{n(w.days)}</dd>
              </div>
              <div>
                <dt>Longest run</dt>
                <dd>{w.longestStreak ? `${w.longestStreak.days} ${w.longestStreak.days === 1 ? 'day' : 'days'}` : '—'}</dd>
              </div>
              <div>
                <dt>Busiest month</dt>
                <dd>{w.words ? monthName(w.year, w.months.indexOf(Math.max(...w.months))) : '—'}</dd>
              </div>
              {w.story?.genres[0] && (
                <div>
                  <dt>Top genre</dt>
                  <dd>{w.story.genres[0].name}</dd>
                </div>
              )}
              {w.cast.top && (
                <div>
                  <dt>Top character</dt>
                  <dd>{w.cast.top.name}</dd>
                </div>
              )}
              {w.style.signature && (
                <div>
                  <dt>Signature word</dt>
                  <dd>{w.style.signature.word}</dd>
                </div>
              )}
              {w.chats.models[0] && (
                <div>
                  <dt>Writing partner</dt>
                  <dd>{modelName(models, w.chats.models[0].model)}</dd>
                </div>
              )}
            </dl>
          </div>
          <div className="wrapped-actions">
            <button className="tw-btn tw-btn-primary wrapped-save" onClick={() => void saveImage()}>
              Save as image
            </button>
            {saved && <span className="wrapped-saved">Saved to {saved}</span>}
          </div>
        </>
      )
    })
    return out
  }, [w, busy, chosen, models, saved])

  const last = slides.length - 1
  const go = (to: number): void => setAt(Math.max(0, Math.min(last, to)))
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight' || e.key === ' ') go(at + 1)
      else if (e.key === 'ArrowLeft') go(at - 1)
      else return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [at, last])

  const slide = slides[Math.min(at, last)]
  return (
    <div className="wrapped" role="dialog" aria-modal="true" aria-label={`Wrapped ${year}`}>
      {/* A little motion in the theme's own manner behind the slides: stars, embers, an aurora, a grid. */}
      <div className="wrapped-fx" aria-hidden="true">
        <i className="fx-a" />
        <i className="fx-b" />
        <i className="fx-c" />
      </div>
      <button className="tw-btn tw-btn-ghost tw-btn-icon wrapped-close" aria-label="Close" title="Close (Esc)" onClick={onClose}>
        <CloseIcon />
      </button>
      {w && at > 0 && (
        <button className="wrapped-arrow wrapped-prev" aria-label="Previous slide" title="Previous (←)" onClick={() => go(at - 1)}>
          <ChevronRight size={28} />
        </button>
      )}
      {w && at < last && (
        <button className="wrapped-arrow wrapped-next" aria-label="Next slide" title="Next (→)" onClick={() => go(at + 1)}>
          <ChevronRight size={28} />
        </button>
      )}
      {!w ? (
        <p className="wrapped-line wrapped-loading">Adding up your year…</p>
      ) : (
        <div
          className="wrapped-stage"
          // A click anywhere but on a button goes on to the next slide.
          onClick={(e) => !(e.target as HTMLElement).closest('button, a, .wrapped-card') && go(at + 1)}
        >
          <section key={slide.key} className={`wrapped-slide wrapped-slide-${slide.key}`}>
            {slide.node}
          </section>
        </div>
      )}
      {w && (
        <nav className="wrapped-dots" aria-label="Slides">
          {slides.map((s, i) => (
            <button key={s.key} className={i === at ? 'on' : ''} aria-label={`Slide ${i + 1}`} aria-current={i === at} onClick={() => go(i)} />
          ))}
        </nav>
      )}
    </div>
  )
}
