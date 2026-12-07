// Wrapped: what a year of writing in Tasogare comes to, for the slides each December. Everything is
// read from what is already kept (the days written, the manuscript's last analysis, the latest
// deep scan, the chats); nothing is sent anywhere, except the one call that names the writer type
// (in insightsAi.ts), and only when asked.

import { ACHIEVEMENTS } from '@shared/insights'
import { THIS_PC } from '@shared/localModels'
import { costOf } from '@shared/pricing'
import type { Usage } from '@shared/types'
import { longestStreak, monthsOf, wrappedYearOf, yearOf, type Wrapped, type WrappedOpen, type WrappedYear, type WrappedModel, type WriterType, type WrittenDay } from '@shared/wrapped'
import { listBattles } from './battle'
import * as db from './db'
import { summary } from './insights'
import { state as aiState } from './insightsAi'
import { listJudgments } from './judge'

let clock = (): Date => new Date()

/** Sets the clock Wrapped goes by (for the end-to-end checks). */
export function setWrappedClock(now: () => Date): void {
  clock = now
}

/** The year Wrapped is open for now: December's, or none. */
export const openYear = (): number | null => wrappedYearOf(clock())

/** The writer type named for a year, kept once it is. */
export const writerTypeKey = (year: number): string => `wrapped.writerType.${year}`

/** Words written by hour of the day in a year, kept from December 2026 on. */
export const yearHoursKey = (year: number): string => `insights.hours.${year}`

const wordsIn = (text: string): number => {
  let n = 0
  for (const w of text.split(/\s+/)) if (w) n++
  return n
}

/** A year's Wrapped as it stood in its December. */
const keptKey = (year: number): string => `wrapped.kept.${year}`
/** Whether a year's banner on the dashboard was put away. */
const bannerKey = (year: number): string => `wrapped.bannerHidden.${year}`

/**
 * A year's Wrapped. In its own December it is worked out from what is kept now, and kept as it
 * stands, so the year reads the same later even as the manuscript (its cast, its style) moves on;
 * a past year shows what was kept then, or, never opened in its December, is worked out now.
 */
export function wrappedFor(year: number): Wrapped {
  const writerType = db.kvGet<WriterType>(writerTypeKey(year)) ?? null
  if (openYear() !== year) {
    const kept = db.kvGet<Wrapped>(keptKey(year))
    // The year's own writing is counted to its last day, not only to when it was last looked at.
    if (kept) return { ...kept, ...writtenIn(year), writerType: writerType ?? kept.writerType }
    return workOut(year)
  }
  const w = workOut(year)
  db.kvSet(keptKey(year), { ...w, keptAt: Date.now() })
  return w
}

/** Every year with writing in it, or a Wrapped kept, newest first, at a glance. */
export function wrappedYears(): WrappedYear[] {
  const written = (db.handle().prepare("SELECT DISTINCT substr(day, 1, 4) AS y FROM writing_days WHERE written > 0").all() as { y: string }[]).map((r) => Number(r.y))
  const kept = db.kvKeys('wrapped.kept.').map((k) => Number(k.slice('wrapped.kept.'.length)))
  return [...new Set([...written, ...kept])]
    .filter((y) => Number.isInteger(y) && y > 1990)
    .sort((a, b) => b - a)
    .map((y) => yearOf(wrappedFor(y)))
}

/** The year Wrapped is open for, and whether its banner was put away. */
export function wrappedOpen(): WrappedOpen {
  const year = openYear()
  return { year, bannerHidden: year !== null && !!db.kvGet<boolean>(bannerKey(year)) }
}

/** Puts a year's banner on the dashboard away; the sidebar keeps its entry. */
export function hideWrappedBanner(year: number): WrappedOpen {
  db.kvSet(bannerKey(year), true)
  return wrappedOpen()
}

/** What was written in a year, by its days. */
function writtenIn(year: number): Pick<Wrapped, 'words' | 'removed' | 'days' | 'longestStreak' | 'bestDay' | 'months'> {
  const days = db.handle().prepare('SELECT day, written, removed FROM writing_days WHERE day >= ? AND day <= ?').all(`${year}-01-01`, `${year}-12-31`) as WrittenDay[]
  const best = days.reduce<WrittenDay | null>((b, d) => (d.written > (b?.written ?? 0) ? d : b), null)
  return {
    words: days.reduce((n, d) => n + d.written, 0),
    removed: days.reduce((n, d) => n + d.removed, 0),
    days: days.filter((d) => d.written > 0).length,
    longestStreak: longestStreak(days),
    bestDay: best ? { day: best.day, words: best.written } : null,
    months: monthsOf(days)
  }
}

/** A year of writing in Tasogare, worked out from what is kept now. */
function workOut(year: number): Wrapped {
  const h = db.handle()

  // Hours by year are kept from when Wrapped came; before that, only all-time ones were.
  const yearHours = db.kvGet<number[]>(yearHoursKey(year))
  const allHours = db.kvGet<number[]>('insights.hours')
  const hours = yearHours?.some((v) => v > 0) ? { counts: yearHours, ofYear: true } : allHours?.some((v) => v > 0) ? { counts: allHours, ofYear: false } : null

  // The cast and the style are the manuscript's as it stands.
  const s = summary()
  const top = [...s.characters].sort((a, b) => b.mentions - a.mentions)[0]
  const pair = [...s.pairs].sort((a, b) => b.scenes - a.scenes)[0]

  // The latest deep scan, one made this year first.
  const from = new Date(year, 0, 1).getTime()
  const to = new Date(year + 1, 0, 1).getTime()
  const scans = aiState().history.story.filter((r) => r.mode === 'deep')
  const scan = scans.find((r) => r.at >= from && r.at < to) ?? scans[0]

  // The year's chats: replies written by a model, with what they cost where that is known.
  const rows = h
    .prepare(
      `SELECT n.model, n.provider_id, n.text, n.usage FROM nodes n JOIN conversations c ON c.id = n.conversation_id
       WHERE n.role = 'assistant' AND n.status = 'done' AND n.deleted_at IS NULL AND c.deleted_at IS NULL AND n.created_at >= ? AND n.created_at < ?`
    )
    .all(from, to) as { model: string | null; provider_id: string | null; text: string; usage: string | null }[]
  const models = new Map<string, WrappedModel>()
  let chatCost: number | null = 0
  for (const r of rows) {
    const key = r.model ?? 'unknown'
    const m = models.get(key) ?? { model: key, providerId: r.provider_id, replies: 0, words: 0, costUsd: 0 }
    m.replies++
    m.words += wordsIn(r.text)
    let usage: Usage | undefined
    try {
      usage = r.usage ? (JSON.parse(r.usage) as Usage) : undefined
    } catch {
      usage = undefined
    }
    const cost = usage ? costOf(r.model ?? undefined, usage, r.provider_id === THIS_PC) : null
    if (cost !== null && m.costUsd !== null) m.costUsd += cost
    if (cost !== null && chatCost !== null) chatCost += cost
    models.set(key, m)
  }
  const conversations = (h.prepare('SELECT COUNT(*) AS n FROM conversations WHERE deleted_at IS NULL AND started = 1 AND created_at >= ? AND created_at < ?').get(from, to) as { n: number }).n

  const unlocked = db.kvGet<Record<string, number>>('insights.achievements') ?? {}
  const achievements = ACHIEVEMENTS.flatMap((a) => (unlocked[a.id] >= from && unlocked[a.id] < to ? [{ id: a.id, name: a.name, icon: a.icon, at: unlocked[a.id] }] : [])).sort((a, b) => a.at - b.at)

  return {
    year,
    ...writtenIn(year),
    hours,
    cast: { top: top && top.mentions > 0 ? { name: top.name, mentions: top.mentions } : null, pair: pair && pair.scenes > 0 ? pair : null },
    style: {
      signature: s.style.topWords[0] ?? null,
      dialoguePercent: s.style.dialoguePercent,
      vocabulary: s.style.vocabulary,
      avgSentence: s.style.avgSentence
    },
    story: scan
      ? {
          at: scan.at,
          ofYear: scan.at >= from && scan.at < to,
          model: scan.model,
          genres: scan.genres.slice(0, 4),
          tags: scan.tags.slice(0, 8).map((t) => t.name),
          themes: scan.themes.slice(0, 3),
          tone: scan.tone ?? ''
        }
      : null,
    chats: {
      conversations,
      replies: rows.length,
      words: [...models.values()].reduce((n, m) => n + m.words, 0),
      costUsd: chatCost,
      models: [...models.values()].sort((a, b) => b.replies - a.replies).slice(0, 3)
    },
    judge: {
      judgments: listJudgments().filter((j) => j.createdAt >= from && j.createdAt < to).length,
      battles: listBattles().filter((b) => b.createdAt >= from && b.createdAt < to).length
    },
    achievements,
    writerType: db.kvGet<WriterType>(writerTypeKey(year)) ?? null
  }
}

/** The numbers the writer type is named from: no text from the manuscript, only what it adds up to. */
export function writerTypeFacts(w: Wrapped): string {
  const month = w.months.indexOf(Math.max(...w.months))
  const peak = w.hours ? w.hours.counts.indexOf(Math.max(...w.hours.counts)) : -1
  const lines = [
    `Words written in ${w.year}: ${w.words.toLocaleString('en-US')} over ${w.days} days; ${w.removed.toLocaleString('en-US')} cut.`,
    w.longestStreak && `Longest streak: ${w.longestStreak.days} days in a row.`,
    w.bestDay && `Biggest day: ${w.bestDay.words.toLocaleString('en-US')} words.`,
    w.words > 0 && `Busiest month: ${new Date(w.year, month, 1).toLocaleString('en-US', { month: 'long' })}.`,
    peak >= 0 && `Writes most around ${peak}:00.`,
    w.cast.top && `Most written character: ${w.cast.top.name}.`,
    w.cast.pair && `Pair sharing the most scenes: ${w.cast.pair.a} and ${w.cast.pair.b}.`,
    w.style.signature && `Most used word (common words left out): ${w.style.signature.word}.`,
    `Dialogue: ${Math.round(w.style.dialoguePercent)}% of the prose; average sentence ${w.style.avgSentence.toFixed(1)} words; vocabulary ${w.style.vocabulary.toLocaleString('en-US')} words.`,
    w.story?.genres.length && `Genres: ${w.story.genres.map((g) => g.name).join(', ')}.`,
    w.story?.tags.length && `Tags: ${w.story.tags.join(', ')}.`,
    w.story?.themes.length && `Themes: ${w.story.themes.map((t) => t.name).join(', ')}.`,
    w.story?.tone && `Tone: ${w.story.tone}`,
    w.chats.replies > 0 && `Chats with models: ${w.chats.replies} replies across ${w.chats.conversations} chats.`,
    w.judge.judgments + w.judge.battles > 0 && `Passages judged: ${w.judge.judgments}; battles: ${w.judge.battles}.`
  ]
  return lines.filter((l): l is string => typeof l === 'string').join('\n')
}
