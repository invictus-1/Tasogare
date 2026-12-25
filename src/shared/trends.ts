import type { DayCount } from './insights'
import { tn } from './words'

// What Writer insights' Trends, Records, Dashboard and Heatmap work out from the days with words.
// A day is the key it was counted under ("2026-12-16", this PC's date at the scan). Adding and
// subtracting days is done on those keys as UTC midnights, so no clock change or time zone ever
// skips a day or counts one twice.

const DAY_MS = 86_400_000
const calendar = (day: string): Date => new Date(`${day}T00:00Z`)
const iso = (d: Date): string => d.toISOString().slice(0, 10)

/** 0 is Sunday. */
export const weekday = (day: string): number => calendar(day).getUTCDay()
export const offset = (day: string, n: number): string => iso(new Date(+calendar(day) + n * DAY_MS))
export const distance = (a: string, b: string): number => (+calendar(b) - +calendar(a)) / DAY_MS

/** The first of a day's month, or of one before or after it. */
export function monthStart(day: string, delta = 0): string {
  const d = calendar(`${day.slice(0, 7)}-01`)
  d.setUTCMonth(d.getUTCMonth() + delta)
  return iso(d)
}

const wordsBetween = (days: DayCount[], from: string, before: string): number => days.reduce((n, d) => n + (d.day >= from && d.day < before ? d.words : 0), 0)

/**
 * The `span` days up to and with `end`, as a running total. It starts when tracking did if that is
 * later, so the pace isn't watered down by days nobody counted; `prior` is the same stretch before
 * it, or null when tracking doesn't cover all of that.
 */
export function timeline(days: DayCount[], end: string, span: number, since: string | null) {
  const start = offset(end, 1 - span)
  const first = since ?? days[0]?.day ?? end
  const from = first > start ? first : start
  const counts = new Map(days.map((d) => [d.day, d.words]))
  let total = 0
  let active = 0
  const points = Array.from({ length: Math.max(1, distance(from, end) + 1) }, (_, i) => {
    const day = offset(from, i)
    const words = counts.get(day) ?? 0
    total += words
    if (words) active++
    return { day, words, total }
  })
  const priorStart = offset(start, -span)
  const prior = first > priorStart ? null : wordsBetween(days, priorStart, start)
  return { points, active, total, prior, rate: total / points.length }
}

/** What some days come to: per weekday and month, the middle day, and the longest run of days in a row. */
export function summarize(days: DayCount[]) {
  const active = days.filter((d) => d.words > 0).sort((a, b) => a.day.localeCompare(b.day))
  const amounts = active.map((d) => d.words).sort((a, b) => a - b)
  const count = amounts.length
  const weekdays = Array<number>(7).fill(0)
  const months = Array<number>(12).fill(0)
  let streak = 0
  let run = 0
  let last = ''
  for (const d of active) {
    weekdays[weekday(d.day)] += d.words
    months[Number(d.day.slice(5, 7)) - 1] += d.words
    run = last && offset(last, 1) === d.day ? run + 1 : 1
    streak = Math.max(streak, run)
    last = d.day
  }
  return {
    count,
    total: amounts.reduce((a, b) => a + b, 0),
    median: count ? (amounts[Math.floor((count - 1) / 2)] + amounts[Math.floor(count / 2)]) / 2 : null,
    weekdays,
    months,
    streak
  }
}

/** The `span` days up to and with `end`, every one of them, with the stretch before to compare with (null when not all of it was tracked). */
export function period(days: DayCount[], end: string, span: number, since: string | null) {
  const start = offset(end, 1 - span)
  const previous = offset(start, -span)
  const counts = new Map(days.map((d) => [d.day, d.words]))
  const series = Array.from({ length: span }, (_, i) => {
    const day = offset(start, i)
    return { day, words: counts.get(day) ?? 0 }
  })
  return { ...summarize(series), series, start, prior: since && since <= previous ? wordsBetween(days, previous, start) : null }
}

/** The three hours in a row with the most words (past midnight too). */
export function peakWindow(hours: number[]) {
  const sums = hours.map((v, i) => v + hours[(i + 1) % 24] + hours[(i + 2) % 24])
  const words = Math.max(...sums)
  return { hour: sums.indexOf(words), words }
}

/** This year so far, and the last one up to the same date (29 February against the 28th) when all of it was tracked. */
export function yearPair(days: DayCount[], end: string, since: string | null) {
  const year = Number(end.slice(0, 4))
  const priorEnd = String(year - 1) + (end.endsWith('-02-29') ? '-02-28' : end.slice(4))
  const through = (date: string): number => wordsBetween(days, `${date.slice(0, 4)}-01-01`, offset(date, 1))
  const complete = since && since <= `${year - 1}-01-01`
  return { year, current: through(end), previous: complete ? through(priorEnd) : null, priorEnd }
}

/** The best day, week (from Monday), month, quarter, year and run of days, the earliest where two are equal. */
export function records(days: DayCount[]): { key: string; value: number }[] {
  const buckets = Array.from({ length: 5 }, () => new Map<string, number>())
  let run = 0
  let streak = 0
  let last = ''
  let streakEnd = ''
  for (const { day, words } of [...days].sort((a, b) => a.day.localeCompare(b.day))) {
    if (!words) continue
    const monday = offset(day, -((weekday(day) + 6) % 7))
    const quarter = Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1
    const keys = [day, monday, day.slice(0, 7), `${day.slice(0, 4)} Q${quarter}`, day.slice(0, 4)]
    keys.forEach((k, i) => buckets[i].set(k, (buckets[i].get(k) ?? 0) + words))
    run = last && offset(last, 1) === day ? run + 1 : 1
    if (run > streak) {
      streak = run
      streakEnd = day
    }
    last = day
  }
  const best = buckets.map((bucket) => [...bucket].reduce((top, [key, value]) => (value > top.value ? { key, value } : top), { key: '', value: 0 }))
  return [...best, { key: streakEnd, value: streak }]
}

const STEPS = [1000, 5000, 10_000, 25_000, 50_000, 75_000, 100_000, 250_000, 500_000, 750_000, 1_000_000]

/** The milestone last passed and the one ahead: after a million, every 250,000. */
export function milestones(total: number): { last: number; next: number } {
  if (total >= 1_000_000) {
    const last = Math.floor(total / 250_000) * 250_000
    return { last, next: last + 250_000 }
  }
  const i = STEPS.findIndex((m) => total < m)
  return { last: STEPS[i - 1] ?? 0, next: STEPS[i] }
}

const DAILY = [10_000, 5000, 3000, 2000, 1000, 500, 250]

/** What to celebrate, if anything: a milestone of all the words counts for more than one of the day's. */
export function crossed(dailyBefore: number, today: number, totalBefore: number, written: number): string | null {
  const mark = milestones(written).last
  if (mark > totalBefore) return tn('{n} words since tracking began', mark, { one: '{n} word since tracking began' })
  const daily = DAILY.find((n) => today >= n && dailyBefore < n)
  return daily ? tn('{n} words today', daily, { one: '{n} word today' }) : null
}
