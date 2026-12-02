// Wrapped: a year of writing in Tasogare, told a slide at a time each December. What it shows is
// worked out in the main process (src/main/wrapped.ts); the sums that need no database are here, so
// both sides and the end-to-end checks share them.

/** A day's writing, as writing_days keeps it. */
export interface WrittenDay {
  day: string
  written: number
  removed: number
}

/** A model's part in the year's chats. */
export interface WrappedModel {
  model: string
  providerId: string | null
  replies: number
  words: number
  costUsd: number | null
}

/** The AI's name for the kind of writer the year shows, and why. */
export interface WriterType {
  title: string
  why: string
  model: string
  at: number
}

export interface Wrapped {
  year: number
  words: number
  removed: number
  days: number
  longestStreak: { days: number; from: string; to: string } | null
  bestDay: { day: string; words: number } | null
  /** Words written in each month, January first. */
  months: number[]
  /** Words written by hour of the day; \`ofYear\` is false when only all-time hours are kept. */
  hours: { counts: number[]; ofYear: boolean } | null
  /** From the manuscript as it stands. */
  cast: { top: { name: string; mentions: number } | null; pair: { a: string; b: string; scenes: number } | null }
  style: { signature: { word: string; count: number } | null; dialoguePercent: number; vocabulary: number; avgSentence: number }
  /** From the latest deep scan; \`ofYear\` when it was made this year. */
  story: {
    at: number
    ofYear: boolean
    model: string
    genres: { name: string; percent: number }[]
    tags: string[]
    themes: { name: string; description: string }[]
    tone: string
  } | null
  chats: { conversations: number; replies: number; words: number; costUsd: number | null; models: WrappedModel[] }
  judge: { judgments: number; battles: number }
  achievements: { id: string; name: string; icon: string; at: number }[]
  writerType: WriterType | null
  /** When the year was kept as it stood in its December; absent for one worked out now. */
  keptAt?: number
}

/** A year at a glance, for comparing years side by side. */
export interface WrappedYear {
  year: number
  words: number
  days: number
  longestStreak: number
  busiestMonth: number | null
  topGenre: string | null
  topCharacter: string | null
  partner: string | null
  writerType: string | null
  kept: boolean
}

/** What the app needs to know about Wrapped now: the year it is open for (December's), and whether its banner was put away. */
export interface WrappedOpen {
  year: number | null
  bannerHidden: boolean
}

/** A year at a glance, from its Wrapped. */
export const yearOf = (w: Wrapped): WrappedYear => ({
  year: w.year,
  words: w.words,
  days: w.days,
  longestStreak: w.longestStreak?.days ?? 0,
  busiestMonth: w.words ? w.months.indexOf(Math.max(...w.months)) : null,
  topGenre: w.story?.genres[0]?.name ?? null,
  topCharacter: w.cast.top?.name ?? null,
  partner: w.chats.models[0]?.model ?? null,
  writerType: w.writerType?.title ?? null,
  kept: !!w.keptAt
})

/** The year Wrapped is open for: in December, that year's; otherwise none. */
export const wrappedYearOf = (now: Date): number | null => (now.getMonth() === 11 ? now.getFullYear() : null)

/** About how many novels' worth some words are, a novel being 90,000 of them. */
export const NOVEL_WORDS = 90_000

const nextDay = (day: string): string => {
  const d = new Date(`${day}T12:00:00`)
  d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The longest run of days in a row with words written, and when it ran. */
export function longestStreak(days: WrittenDay[]): Wrapped['longestStreak'] {
  const written = days.filter((d) => d.written > 0).map((d) => d.day).sort()
  let best: Wrapped['longestStreak'] = null
  let from = ''
  let run = 0
  for (let i = 0; i < written.length; i++) {
    if (i && written[i] === nextDay(written[i - 1])) run++
    else {
      run = 1
      from = written[i]
    }
    if (!best || run > best.days) best = { days: run, from, to: written[i] }
  }
  return best
}

/** Words written in each month of a year. */
export function monthsOf(days: WrittenDay[]): number[] {
  const months = Array(12).fill(0) as number[]
  for (const d of days) months[Number(d.day.slice(5, 7)) - 1] += d.written
  return months
}
