import { useEffect, useRef, useState } from 'react'
import { crossed } from '@shared/trends'
import { Celebration } from '../afterglow/Celebration'
import { useExtras } from '../extras'
import { useInsights } from '../insightsStore'

/**
 * A notice when the day's words, or all of them, pass a milestone. Only for words that come in while
 * Tasogare is open: what the first scan after opening finds was written before, so it is counted
 * quietly. The highest counts seen are kept, so taking a large addition off and putting it back
 * doesn't celebrate the same one twice.
 */
export function WritingGlow() {
  const on = useExtras().writingGlow
  const summary = useInsights((s) => s.summary)
  const seen = useRef<{ day: string; daily: number; total: number; ready: boolean } | null>(null)
  const [glow, setGlow] = useState<{ message: string } | null>(null)
  useEffect(() => {
    if (!summary) {
      seen.current = null
      return
    }
    const day = summary.last14.at(-1)?.day ?? ''
    const before = seen.current
    const daily = before?.day === day ? before.daily : 0
    seen.current = { day, daily: Math.max(daily, summary.today), total: Math.max(before?.total ?? 0, summary.written), ready: before?.ready || !!summary.caughtUp }
    if (!on || !before?.ready) return
    const message = crossed(daily, summary.today, before.total, summary.written)
    if (message) setGlow({ message })
  }, [summary, on])
  useEffect(() => {
    if (!glow) return
    const done = setTimeout(() => setGlow(null), 3300)
    return () => clearTimeout(done)
  }, [glow])
  return on && glow ? <Celebration key={glow.message} message={glow.message} /> : null
}

/** A small constellation of its own for each achievement: stars placed from its name, drawn line by line. */
export function Constellation({ name }: { name: string }) {
  let seed = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7)
  const next = (): number => {
    seed = (seed * 1103515245 + 12345) | 0
    return ((seed >>> 8) & 0xffff) / 0xffff
  }
  const stars = Array.from({ length: 5 }, (_, i) => ({ x: 6 + i * 11 + next() * 6, y: 5 + next() * 22 }))
  return (
    <svg className="ach-constellation" viewBox="0 0 56 32" aria-hidden="true">
      {stars.slice(1).map((s, i) => (
        <line key={i} x1={stars[i].x} y1={stars[i].y} x2={s.x} y2={s.y} style={{ animationDelay: `${i * 220}ms` }} />
      ))}
      {stars.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={i === 0 ? 1.8 : 1.3} style={{ animationDelay: `${i * 220}ms` }} />
      ))}
    </svg>
  )
}
