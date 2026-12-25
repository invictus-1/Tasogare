import { useEffect, useMemo, useRef, useState } from 'react'
import { achievementName, percent, saidAgain, tenth, timingOf, type AiState } from '@shared/insights'
import { formatCost } from '@shared/pricing'
import { NOVEL_WORDS, type Wrapped } from '@shared/wrapped'
import { modal } from '../focus'
import { useInsights } from '../insightsStore'
import { modelName, useStore } from '../store'
import { ChevronRight, CloseIcon, SparkIcon, TrophyIcon } from './Icons'
import { ACH_ICONS } from './InsightsView'
import { date, number, sentences, t, tn } from '@/words'

// Wrapped: a year of writing told a slide at a time, over the theme's own sky, each December. The
// numbers come from the main process (src/main/wrapped.ts); two slides can ask a model for more,
// and only when asked: a deep scan of the year's files, and the writer type.

const n = (v: number): string => number(Math.round(v))
const reduceMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const dayName = (day: string, opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' }): string => date(new Date(`${day}T12:00:00`), opts)
const monthName = (year: number, m: number, style: 'long' | 'narrow' = 'long'): string => date(new Date(year, m, 1), { month: style })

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

const repliesOf = (v: number): string => tn('{n} replies', v, { one: '{n} reply' })
const inAll = (w: Wrapped): { chats: string; replies: string } => ({ chats: tn('{n} chats', w.chats.conversations, { one: '{n} chat' }), replies: repliesOf(w.chats.replies) })

/** When in the day someone writes most, and what that makes them. */
function writerHours(peak: number): string {
  if (peak >= 21 || peak < 5) return t('You wrote most around {peak}:00, a night owl.', { peak })
  if (peak < 11) return t('You wrote most around {peak}:00, an early bird.', { peak })
  if (peak < 17) return t('You wrote most around {peak}:00, an afternoon writer.', { peak })
  return t('You wrote most around {peak}:00, an evening writer.', { peak })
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
        {running.total > 1
          ? tn('{label}: {done} of {n} calls', running.total, { one: '{label}: {done} of {n} call', label: running.label ?? t('Reading your year'), done: running.done })
          : (running.label ?? t('Waiting for the model…'))}
        {timing ? ` · ${timing}` : ''}
      </p>
    )
  }
  return ai?.error ? <p className="wrapped-run wrapped-error">{saidAgain(ai.error)}</p> : null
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

  const chosen = ai ? modelName(models, ai.config.modelId) : t('the chosen model')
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
          <p className="wrapped-kicker">{t('Tasogare Wrapped')}</p>
          <p className="wrapped-big">{w.year}</p>
          <p className="wrapped-line">{t('Your year in writing, a slide at a time.')}</p>
          {w.keptAt && w.year !== new Date().getFullYear() && (
            <p className="wrapped-note">{t('As it stood in {date}.', { date: date(w.keptAt, { month: 'long', day: 'numeric', year: 'numeric' }) })}</p>
          )}
          <p className="wrapped-hint">{t('Click, or press →, to go on')}</p>
        </>
      )
    })
    out.push({
      key: 'words',
      node: (
        <>
          <p className="wrapped-kicker">{t('This year you wrote')}</p>
          <p className="wrapped-big">
            <CountUp value={w.words} />
          </p>
          <p className="wrapped-line">
            {w.words >= NOVEL_WORDS / 10
              ? tn("words, about {novels} novels' worth.", w.words, { one: "word, about {novels} novels' worth.", novels: tenth(w.words / NOVEL_WORDS) })
              : tn('words.', w.words, { one: 'word.' })}
          </p>
          {w.removed > 0 && <p className="wrapped-sub">{tn('And cut {n} on the way, which counts too.', w.removed, { one: 'And cut {n} on the way, which counts too.' })}</p>}
        </>
      )
    })
    if (w.days > 0)
      out.push({
        key: 'days',
        node: (
          <>
            <p className="wrapped-kicker">{t('You showed up on')}</p>
            <p className="wrapped-big">
              <CountUp value={w.days} />
            </p>
            <p className="wrapped-line">{tn('days with words written.', w.days, { one: 'day with words written.' })}</p>
            {w.longestStreak && w.longestStreak.days > 1 && (
              <p className="wrapped-sub">
                {tn('Your longest run: {n} days in a row, {from} to {to}.', w.longestStreak.days, { one: 'Your longest run: {n} day in a row, {from} to {to}.', from: dayName(w.longestStreak.from), to: dayName(w.longestStreak.to) })}
              </p>
            )}
            {w.bestDay && (
              <p className="wrapped-sub">
                {tn('Your biggest day: {day}, with {n} words.', w.bestDay.words, { one: 'Your biggest day: {day}, with {n} word.', day: dayName(w.bestDay.day, { weekday: 'long', month: 'long', day: 'numeric' }) })}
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
            <p className="wrapped-kicker">{t('Your busiest month was')}</p>
            <p className="wrapped-big">{monthName(w.year, busiest)}</p>
            <div className="wrapped-months" aria-label={t('Words by month')}>
              {w.months.map((v, i) => (
                <span key={i} className={i === busiest ? 'top' : ''} title={t('{month}: {words}', { month: monthName(w.year, i), words: tn('{n} words', v, { one: '{n} word' }) })}>
                  <i style={{ height: `${top ? Math.max(4, (v / top) * 100) : 4}%` }} />
                  <b>{monthName(w.year, i, 'narrow')}</b>
                </span>
              ))}
            </div>
            {peak >= 0 && (
              <p className="wrapped-sub">
                {sentences(writerHours(peak), w.hours && !w.hours.ofYear && t('(From all your writing; hours by year are kept from now on.)'))}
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
            <p className="wrapped-kicker">{t('Your most written character')}</p>
            <p className="wrapped-big">{w.cast.top.name}</p>
            <p className="wrapped-line">{tn('{n} mentions across your manuscript.', w.cast.top.mentions, { one: '{n} mention across your manuscript.' })}</p>
            {w.cast.pair && (
              <p className="wrapped-sub">
                {tn('And the pair who shared the most scenes: {a} and {b}, {n} of them.', w.cast.pair.scenes, { one: 'And the pair who shared the most scenes: {a} and {b}, {n} of them.', a: w.cast.pair.a, b: w.cast.pair.b })}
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
            <p className="wrapped-kicker">{t('Your signature word')}</p>
            <p className="wrapped-big">{w.style.signature.word}</p>
            <p className="wrapped-line">{tn("used {n} times, more than any other that isn't a common one.", w.style.signature.count, { one: "used {n} time, more than any other that isn't a common one." })}</p>
            <p className="wrapped-sub">
              {tn('{percent} of your prose is dialogue, your sentences run {average} words on average, and you have a vocabulary of {n} words.', w.style.vocabulary, { one: '{percent} of your prose is dialogue, your sentences run {average} words on average, and you have a vocabulary of {n} word.', percent: percent(Math.round(w.style.dialoguePercent)), average: tenth(w.style.avgSentence) })}
            </p>
          </>
        )
      })
    out.push({
      key: 'story',
      node: w.story ? (
        <>
          <p className="wrapped-kicker">{t('Your story was mostly')}</p>
          <p className="wrapped-big">{w.story.genres[0]?.name ?? t('yours')}</p>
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
          {w.story.themes.length > 0 && <p className="wrapped-sub">{t('Its themes: {themes}.', { themes: w.story.themes.map((t) => t.name).join(', ') })}</p>}
          {!w.story.ofYear && <p className="wrapped-note">{t('From your last deep scan, of {month}.', { month: date(w.story.at, { month: 'long', year: 'numeric' }) })}</p>}
          <button className="tw-btn tw-btn-sm tw-btn-ghost wrapped-read" disabled={busy} onClick={readYear}>
            {t('Read my year again with {model}', { model: chosen })}
          </button>
          <RunLine kind="story" />
        </>
      ) : (
        <>
          <p className="wrapped-kicker">{t('Your genres, tags and themes')}</p>
          <p className="wrapped-line">{t("A deep scan of this year's files says what your story was made of.")}</p>
          <button className="tw-btn tw-btn-primary wrapped-read" disabled={busy} onClick={readYear}>
            <SparkIcon size={15} />
            {t('Read my year with {model}', { model: chosen })}
          </button>
          <p className="wrapped-note">{t("Uses Story analysis's model and settings; parts it has already read aren't read again.")}</p>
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
            <p className="wrapped-kicker">{t('Your favourite writing partner')}</p>
            <p className="wrapped-big wrapped-big-name">{modelName(models, top.model)}</p>
            <p className="wrapped-line">
              {t('{replies}, {words}.', { replies: repliesOf(top.replies), words: tn('{n} words', top.words, { one: '{n} word' }) })}
            </p>
            <ol className="wrapped-models">
              {w.chats.models.map((m) => (
                <li key={m.model}>
                  <span>{modelName(models, m.model)}</span>
                  <span>{repliesOf(m.replies)}</span>
                </li>
              ))}
            </ol>
            <p className="wrapped-sub">
              {(w.chats.costUsd ? t('{chats} and {replies} in all, about {cost}.', { ...inAll(w), cost: formatCost(w.chats.costUsd) }) : t('{chats} and {replies} in all.', inAll(w)))}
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
            <p className="wrapped-kicker">{t('Unlocked this year')}</p>
            <p className="wrapped-big">
              <CountUp value={w.achievements.length} />
            </p>
            <p className="wrapped-line">{tn('achievements', w.achievements.length, { one: 'achievement' })}</p>
            <div className="wrapped-achievements">
              {w.achievements.slice(0, 8).map((a) => {
                const Icon = ACH_ICONS[a.icon] ?? TrophyIcon
                return (
                  <span key={a.id} className="wrapped-chip">
                    <Icon size={14} />
                    {achievementName(a.name)}
                  </span>
                )
              })}
            </div>
            {(w.judge.judgments > 0 || w.judge.battles > 0) && (
              <p className="wrapped-sub">
                {t('And {passages} put before the Judge, {battles}.', {
                  passages: tn('{n} passages||judged texts', w.judge.judgments, { one: '{n} passage' }),
                  battles: tn('{n} battles', w.judge.battles, { one: '{n} battle' })
                })}
              </p>
            )}
          </>
        )
      })
    out.push({
      key: 'type',
      node: w.writerType ? (
        <>
          <p className="wrapped-kicker">{t('Your writer type')}</p>
          <p className="wrapped-big wrapped-big-name">{w.writerType.title}</p>
          <p className="wrapped-line">{w.writerType.why}</p>
          <button className="tw-btn tw-btn-sm tw-btn-ghost wrapped-type" disabled={busy} onClick={nameType}>
            {t('Ask again')}
          </button>
          <RunLine kind="wrapped" />
        </>
      ) : (
        <>
          <p className="wrapped-kicker">{t('Your writer type')}</p>
          <p className="wrapped-line">{t('One call to {model} names the kind of writer your year shows.', { model: chosen })}</p>
          <button className="tw-btn tw-btn-primary wrapped-type" disabled={busy} onClick={nameType}>
            <SparkIcon size={15} />
            {t('Find my writer type')}
          </button>
          <p className="wrapped-note">{t('It is sent the numbers on these slides and your tags, never your writing.')}</p>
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
              黄昏 <span>{t('Wrapped {year}', { year: w.year })}</span>
            </p>
            {w.writerType && <p className="wrapped-card-type">{w.writerType.title}</p>}
            <dl>
              <div>
                <dt>{t('Words')}</dt>
                <dd>{n(w.words)}</dd>
              </div>
              <div>
                <dt>{t('Days written')}</dt>
                <dd>{n(w.days)}</dd>
              </div>
              <div>
                <dt>{t('Longest run')}</dt>
                <dd>{w.longestStreak ? tn('{n} days', w.longestStreak.days, { one: '{n} day' }) : '—'}</dd>
              </div>
              <div>
                <dt>{t('Busiest month')}</dt>
                <dd>{w.words ? monthName(w.year, w.months.indexOf(Math.max(...w.months))) : '—'}</dd>
              </div>
              {w.story?.genres[0] && (
                <div>
                  <dt>{t('Top genre')}</dt>
                  <dd>{w.story.genres[0].name}</dd>
                </div>
              )}
              {w.cast.top && (
                <div>
                  <dt>{t('Top character')}</dt>
                  <dd>{w.cast.top.name}</dd>
                </div>
              )}
              {w.style.signature && (
                <div>
                  <dt>{t('Signature word')}</dt>
                  <dd>{w.style.signature.word}</dd>
                </div>
              )}
              {w.chats.models[0] && (
                <div>
                  <dt>{t('Writing partner')}</dt>
                  <dd>{modelName(models, w.chats.models[0].model)}</dd>
                </div>
              )}
            </dl>
          </div>
          <div className="wrapped-actions">
            <button className="tw-btn tw-btn-primary wrapped-save" onClick={() => void saveImage()}>
              {t('Save as image')}
            </button>
            {saved && <span className="wrapped-saved">{t('Saved to {file}', { file: saved })}</span>}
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
    <div className="wrapped" role="dialog" aria-modal="true" {...modal} aria-label={t('Wrapped {year}', { year })}>
      {/* A little motion in the theme's own manner behind the slides: stars, embers, an aurora, a grid. */}
      <div className="wrapped-fx" aria-hidden="true">
        <i className="fx-a" />
        <i className="fx-b" />
        <i className="fx-c" />
      </div>
      <button className="tw-btn tw-btn-ghost tw-btn-icon wrapped-close" aria-label={t('Close')} title={t('Close (Esc)')} onClick={onClose}>
        <CloseIcon />
      </button>
      {w && at > 0 && (
        <button className="wrapped-arrow wrapped-prev" aria-label={t('Previous slide')} title={t('Previous (←)')} onClick={() => go(at - 1)}>
          <ChevronRight size={28} />
        </button>
      )}
      {w && at < last && (
        <button className="wrapped-arrow wrapped-next" aria-label={t('Next slide')} title={t('Next (→)')} onClick={() => go(at + 1)}>
          <ChevronRight size={28} />
        </button>
      )}
      {!w ? (
        <p className="wrapped-line wrapped-loading">{t('Adding up your year…')}</p>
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
        <nav className="wrapped-dots" aria-label={t('Slides')}>
          {slides.map((s, i) => (
            <button key={s.key} className={i === at ? 'on' : ''} aria-label={t('Slide {place}', { place: i + 1 })} aria-current={i === at} onClick={() => go(i)} />
          ))}
        </nav>
      )}
    </div>
  )
}
