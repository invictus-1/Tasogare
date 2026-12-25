import type { ChatSettings } from './types'
import { again, key, lang, number, t, tn } from './words'
// Writer insights: what a manuscript says about the writing. analyzeText runs in a worker thread
// over every file in the writing folder; the main process keeps the results per file (so only
// changed files are read again) and a day-by-day history of words written. Nothing here leaves
// the computer; the AI pages (story analysis, focus, insights) are separate and on request.

export interface TrackedCharacter {
  name: string
  aliases: string[]
  color: string
}

export interface DocAnalysis {
  words: number
  paragraphs: number
  sentences: number
  /** Words across all sentences, for the average. */
  sentenceWords: number
  longestSentence: number
  dialogueWords: number
  adverbs: number
  /** Every word, lowercased, with its count. */
  vocab: Record<string, number>
  /** Capitalised words met mid-sentence: likely names. */
  names: Record<string, number>
  /** Tracked characters: mentions in this file. */
  mentions: Record<string, number>
  /** "A|B" (sorted) → paragraphs where both appear. */
  pairs: Record<string, number>
}

// Fenced code, HTML tags, front matter and markdown punctuation aren't prose.
function prose(text: string): string {
  return text
    .replace(/^---\n[\s\S]*?\n---\n/, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>\n]+>/g, ' ')
    .replace(/!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a: string, b?: string) => b ?? a)
    .replace(/^[#>\s]*[-*+]?\s*/gm, (m) => m.replace(/[#>*+-]/g, ' '))
}

const WORD = /[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*(?:-[\p{L}\p{M}\p{N}]+)*/gu
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const SENTENCE_END = /[.!?…]+["”’)\]]*(?=\s|$)/g

/** Words in a span; CJK runs count a word per character, as word counts for those scripts do. */
function countWords(text: string): number {
  let n = 0
  for (const m of text.matchAll(WORD)) n += CJK.test(m[0]) ? [...m[0]].filter((c) => CJK.test(c)).length : 1
  return n
}

// -ly words that aren't adverbs (or aren't the kind worth counting).
const NOT_ADVERBS = new Set(
  'only family early reply holy ugly belly lily rely supply apply fly july italy ally bully jelly silly friendly lovely lonely likely daily elderly costly lively deadly curly chilly jolly smelly wobbly sly comply assembly anomaly monopoly rally gully folly tally sally emily molly kelly holly polly billy willy dolly woolly hourly weekly monthly yearly nightly unlikely heavenly manly womanly kindly orderly'.split(' ')
)
// Capitalised words that are rarely names.
const NOT_NAMES = new Set(
  'I I’m I’d I’ll I’ve OK Mr Mrs Ms Dr Sir Lady Lord God Oh Ah Yes No Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December English Christmas TV'.split(
    ' '
  )
)

/** A bag of counts with nothing inherited, so words like "constructor" start from nothing like any other. */
const tally = (): Record<string, number> => Object.create(null) as Record<string, number>

export function analyzeText(raw: string, characters: TrackedCharacter[] = []): DocAnalysis {
  const text = prose(raw.replace(/\r\n?/g, '\n'))
  const result: DocAnalysis = {
    words: 0, paragraphs: 0, sentences: 0, sentenceWords: 0, longestSentence: 0,
    dialogueWords: 0, adverbs: 0, vocab: tally(), names: tally(), mentions: tally(), pairs: tally()
  }
  const patterns = characters.map((c) => ({
    name: c.name,
    re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${[c.name, ...c.aliases].filter(Boolean).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}])`, 'gu')
  }))
  for (const para of text.split(/\n\s*\n/)) {
    if (!para.trim()) continue
    const words = countWords(para)
    if (!words) continue
    result.paragraphs++
    result.words += words
    // Sentences: split at terminal punctuation; a paragraph without any is one sentence.
    let last = 0
    const spans: string[] = []
    for (const m of para.matchAll(SENTENCE_END)) {
      spans.push(para.slice(last, m.index! + m[0].length))
      last = m.index! + m[0].length
    }
    if (para.slice(last).trim()) spans.push(para.slice(last))
    for (const s of spans) {
      const n = countWords(s)
      if (!n) continue
      result.sentences++
      result.sentenceWords += n
      if (n > result.longestSentence) result.longestSentence = n
    }
    for (const q of para.matchAll(/“[^”]*”|"[^"\n]*"/g)) result.dialogueWords += countWords(q[0])
    // Vocabulary, adverbs and likely names, word by word.
    let sentenceStart = true
    for (const m of para.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*(?:-[\p{L}\p{M}\p{N}]+)*|[.!?…]/gu)) {
      const w = m[0]
      if (/^[.!?…]$/.test(w)) {
        sentenceStart = true
        continue
      }
      const lower = w.toLowerCase()
      if (!/^\p{N}+$/u.test(w)) result.vocab[lower] = (result.vocab[lower] ?? 0) + 1
      if (lower.length > 4 && lower.endsWith('ly') && !NOT_ADVERBS.has(lower)) result.adverbs++
      // Common words ("The" after an opening quote, say) are capitalised mid-sentence too; they're never names.
      if (!sentenceStart && /^\p{Lu}\p{Ll}+$/u.test(w) && !NOT_NAMES.has(w) && !STOPWORDS.has(lower)) result.names[w] = (result.names[w] ?? 0) + 1
      sentenceStart = false
    }
    // Tracked characters: mentions, and who shares a paragraph with whom.
    if (patterns.length) {
      const here: string[] = []
      for (const p of patterns) {
        const n = para.match(p.re)?.length ?? 0
        if (n) {
          result.mentions[p.name] = (result.mentions[p.name] ?? 0) + n
          here.push(p.name)
        }
      }
      here.sort()
      for (let i = 0; i < here.length; i++)
        for (let j = i + 1; j < here.length; j++) {
          const key = `${here[i]}|${here[j]}`
          result.pairs[key] = (result.pairs[key] ?? 0) + 1
        }
    }
  }
  return result
}

/** Common words left out of "most used" lists. */
export const STOPWORDS = new Set(
  "the a an and or but if then so of to in on at by for with from up down out over under into onto about as is are was were be been being have has had do does did not no nor it its it's he she they them their his her hers him we us our you your i me my mine this that these those there here what which who whom whose when where why how all any both each few more most other some such than too very can will just would could should shall may might must said says say like one two also back again still even well get got go went come came now then into through after before while because i'm don't didn't she'd he'd they'd i'd you'd it'd that's there's she's he's let's what's can't won't wasn't weren't isn't aren't hadn't hasn't haven't couldn't wouldn't shouldn't i've you've we've they've i'll you'll we'll they'll she'll he'll it'll you're we're they're oh ah yes yeah okay just only own same off around away down toward towards against between onto upon".split(
    ' '
  )
)

// ——— Achievements ———

export interface AchievementDef {
  id: string
  family: string
  name: string
  /** What it takes, in the user's terms. */
  icon: string
  metric: keyof AchievementStats
  target: number
}

export interface AchievementStats {
  storyTotal: number
  written: number
  bestDay: number
  longestStreak: number
  activeDays: number
  characters: number
  vocabulary: number
  nightWords: number
  dawnWords: number
  dialoguePercent: number
  judgments: number
}

const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']
const tiers = (family: string, icon: string, metric: keyof AchievementStats, targets: number[]): AchievementDef[] =>
  targets.map((target, i) => ({
    id: `${family.toLowerCase().replace(/\W+/g, '-')}-${i + 1}`,
    family,
    name: `${family} ${roman[i]}`,
    icon,
    metric,
    target
  }))

export const ACHIEVEMENTS: AchievementDef[] = [
  ...tiers(key('Magnum Opus'), 'book', 'storyTotal', [50e3, 100e3, 250e3, 500e3, 1e6, 2.5e6, 5e6, 10e6, 25e6]),
  ...tiers(key('Ink Spilled'), 'pen', 'written', [10e3, 50e3, 100e3, 250e3, 500e3, 1e6, 5e6, 10e6]),
  ...tiers(key('Big Day'), 'bolt', 'bestDay', [1e3, 2.5e3, 5e3, 10e3, 20e3]),
  ...tiers(key('Unbroken'), 'flame', 'longestStreak', [3, 7, 14, 30, 60, 100, 365]),
  ...tiers(key('Regular'), 'calendar', 'activeDays', [10, 30, 100, 250]),
  ...tiers(key('Full Cast'), 'people', 'characters', [5, 10, 25]),
  ...tiers(key('Wordsmith'), 'feather', 'vocabulary', [10e3, 25e3, 50e3]),
  { id: 'night-owl', family: 'Hours', name: key('Night Owl'), icon: 'moon', metric: 'nightWords', target: 1000 },
  { id: 'early-bird', family: 'Hours', name: key('Early Bird'), icon: 'sun', metric: 'dawnWords', target: 1000 },
  { id: 'chatterbox', family: 'Style', name: key('Chatterbox'), icon: 'speech', metric: 'dialoguePercent', target: 30 },
  { id: 'second-opinion', family: 'Judge', name: key('Second Opinion'), icon: 'scale', metric: 'judgments', target: 10 }
]

/** An achievement's name as it's shown: names are kept, and sent to the window, in English. */
export function achievementName(name: string): string {
  const tier = / [IVX]+$/.exec(name)?.[0] ?? ''
  return t(name.slice(0, name.length - tier.length)) + tier
}

/** What an achievement asks for. A thousand words or more are written as short as the language does: 50k, 5万. */
export function achievementGoal({ metric, target }: Pick<AchievementDef, 'metric' | 'target'>): string {
  const words = { n: short(target, lang() === 'en' ? 1e3 : 1e4) }
  switch (metric) {
    case 'storyTotal':
      return tn('A manuscript of {n} words', target, { one: 'A manuscript of {n} word', ...words })
    case 'written':
      return tn('{n} words written since tracking began', target, { one: '{n} word written since tracking began', ...words })
    case 'bestDay':
      return tn('{n} words in one day', target, { one: '{n} word in one day', ...words })
    case 'longestStreak':
      return tn('Write {n} days in a row', target, { one: 'Write {n} day in a row' })
    case 'activeDays':
      return tn('Write on {n} different days', target, { one: 'Write on {n} day' })
    case 'characters':
      return tn('Track {n} characters', target, { one: 'Track {n} character' })
    case 'vocabulary':
      return tn('Use {n} different words', target, { one: 'Use {n} word', ...words })
    case 'nightWords':
      return tn('{n} words between midnight and 4 am', target, { one: '{n} word between midnight and 4 am', ...words })
    case 'dawnWords':
      return tn('{n} words between 5 and 8 am', target, { one: '{n} word between 5 and 8 am', ...words })
    case 'dialoguePercent':
      return t('A manuscript that is {percent} dialogue', { percent: percent(target) })
    case 'judgments':
      return tn('Judge {n} pairs of passages', target, { one: 'Judge {n} pair of passages' })
  }
}

// ——— Numbers as the pages write them ———

/** 12k and 1.2M, or how the language shortens a large number; whole below `from`. */
export function short(v: number, from = 1e4): string {
  if (v < from) return number(Math.round(v))
  if (lang() === 'en') return v >= 1e6 ? `${Number((v / 1e6).toFixed(v >= 1e7 ? 0 : 1))}M` : `${Number((v / 1e3).toFixed(1))}k`
  return number(v, { notation: 'compact', maximumFractionDigits: 1 })
}

/** Of a hundred, to so many places: 30%, or 30 % where the language leaves room. */
export const percent = (v: number, places = 0): string => number(v / 100, { style: 'percent', minimumFractionDigits: places, maximumFractionDigits: places })

/** To one place, always: 12.0. */
export const tenth = (v: number): string => number(v, { minimumFractionDigits: 1, maximumFractionDigits: 1 })

// ——— What a call can fail with ———

// These are kept with a result, so they're in English there, and `saidAgain` says them in the chosen language.
export const NO_ROOM = key('The model ran out of room for its answer.')
export const NO_ROOM_RAISE = key("The model ran out of room for its answer. Raise Max output tokens in this model's settings, or lower its effort.")
export const NO_ROOM_THOUGHT = key("The model ran out of room for its answer, most of it spent thinking. Raise Max output tokens in this model's settings, or lower its effort.")
export const NOT_JSON = key("The model's answer wasn't the JSON Tasogare asked for. Try again, or pick another model.")
export const NO_SECTIONS = key("The model's answer had no sections in it.")
export const EMPTY_SECTIONS = key("The model's sections held none of the tags.")
export const NO_TAGS = key("The model's answer had no tags in it.")
export const NO_CATEGORIES = key("The model's answer had no categories in it.")
export const EMPTY_CATEGORIES = key("The model's categories held none of the subtags found.")
export const NOT_COMBINED = key("The tags couldn't be combined.")
export const ENGINE_OFF = key("llama.cpp isn't running. Start it in Settings → Models on this PC, then try again.")

/** A kept failure in the chosen language; one that came from a provider stays as it came. */
export function saidAgain(kept: string): string {
  const some = /^Some similar tags couldn't be combined: ([^]+)$/.exec(kept)
  if (some) return t("Some similar tags couldn't be combined: {error}", { error: saidAgain(some[1]) })
  return again(kept, [NO_ROOM, NO_ROOM_RAISE, NO_ROOM_THOUGHT, NOT_JSON, NO_SECTIONS, EMPTY_SECTIONS, NO_TAGS, NO_CATEGORIES, EMPTY_CATEGORIES, NOT_COMBINED, ENGINE_OFF])
}

/** A tag's section or category as it's shown: the model's own words, but for the last one, which Tasogare adds. */
export const sectionName = (name: string): string => (name === 'Other' ? t('Other||the rest of the tags') : name)

// ——— What the Insights pages show ———

export interface DayCount {
  day: string
  words: number
}

/** A large addition: over ADDITION_LOGGED words in one file between two scans, counted as writing and listed so it can be taken back. */
export interface WordAddition {
  id: string
  path: string
  words: number
  /** The day and moment it appeared, which it is counted to. */
  day: string
  at: number
  /** Its weekday and hour then (as in WeekHours), so taking it back finds the same ones in another time zone; missing before 3.1. */
  hourSlot?: number
}

/** Additions bigger than this are listed with their date and time, to be removed if they were not writing. */
export const ADDITION_LOGGED = 5_000

/** Words by weekday and hour, since 3.1: `weekday * 24 + hour`, Sunday first, by this PC's clock at the scan. */
export interface WeekHours {
  since: string
  cells: number[]
}

/** Adds to (or takes from) one hour of one weekday. */
export function adjustWeekHours(previous: WeekHours | null | undefined, day: string, slot: number, delta: number): WeekHours {
  const cells = previous?.cells.slice() ?? Array<number>(168).fill(0)
  cells[slot] = Math.max(0, cells[slot] + delta)
  return { since: previous?.since ?? day, cells }
}

export interface InsightsSummary {
  scannedAt: number | null
  scanning: boolean
  /** The folder has been read once since Tasogare opened, so what is found from now on is new. */
  caughtUp?: boolean
  folder: string
  trackingSince: string | null
  files: number
  storyTotal: number
  today: number
  week: number
  month: number
  year: number
  written: number
  activeDays: number
  streak: number
  longestStreak: number
  bestDay: DayCount | null
  last14: DayCount[]
  /** Words written by hour of day, 0–23. */
  hours: number[]
  /** Missing until the first words counted by 3.1 or later: what was kept before has no weekday beside its hour. */
  weekHours?: WeekHours
  /** Every day with words written, for the heatmap. */
  days: DayCount[]
  style: {
    avgSentence: number
    longestSentence: number
    dialoguePercent: number
    adverbsPer1k: number
    vocabulary: number
    richness: number
    paragraphs: number
    topWords: { word: string; count: number }[]
    topAdverbs: { word: string; count: number }[]
  }
  perFile: { path: string; words: number; avgSentence: number; dialoguePercent: number; topCharacter: string | null; topMentions: number }[]
  characters: { name: string; color: string; aliases: string[]; mentions: number; share: number }[]
  pairs: { a: string; b: string; scenes: number }[]
  suggestions: { name: string; count: number }[]
  achievements: { def: AchievementDef; value: number; unlockedAt: number | null }[]
  /** Big jumps waiting for you to say whether they were your writing. */
  /** Large additions, newest first. */
  additions: WordAddition[]
}

// ——— The AI pages (run only when asked, with a model you choose) ———

export interface AiConfig {
  providerId: string
  modelId: string
  effort: string | null
  /** Deep scan calls sent at once, 1–10. */
  parallel: number
  /** Documents left out of Story analysis, by path; a new document is in until it is unticked. */
  skip?: string[]
  /**
   * How each model is asked on these pages, by `providerId:modelId`, so a cloud model and a local
   * one keep their own: what was changed from the usual way (no temperature, the page's own
   * answer lengths, your chat samplers).
   */
  modelSettings?: Record<string, AiModelSettings>
  /** How much text each call of a deep scan reads, in `chunkUnit`s (15,000 words when unset). */
  chunkSize?: number
  chunkUnit?: ChunkUnit
  /** How many tags a deep scan keeps (40 when unset). */
  tagCount?: number
  /** How a deep scan words its tags (plainly when unset); reads are kept per style. */
  tagStyle?: TagStyle
  /**
   * The author's own instructions for the tags, sent with every read, and with combining and
   * sorting the tags; reads are kept per instructions, as per style.
   */
  tagNote?: string
}

/** The longest tag instructions kept. */
export const TAG_NOTE_MAX = 2000

/**
 * How a deep scan words its tags: plainly, frankly for adult content, or in the tag vocabulary of
 * anime, manga and doujinshi sites. Each is a reading of its own, so a new style reads the files again.
 */
export type TagStyle = 'standard' | 'explicit' | 'doujin'
export const TAG_STYLES: { id: TagStyle; label: string }[] = [
  { id: 'standard', label: key('Standard') },
  { id: 'explicit', label: key('Explicit') },
  { id: 'doujin', label: key('Anime and doujin') }
]
export const tagStyleOf = (style: unknown): TagStyle => (style === 'explicit' || style === 'doujin' ? style : 'standard')

/** How many tags a deep scan can be set to keep. */
export const TAG_COUNT = { min: 5, max: 100, default: 40 }
export const clampTags = (n: unknown): number =>
  typeof n === 'number' && Number.isFinite(n) ? Math.min(TAG_COUNT.max, Math.max(TAG_COUNT.min, Math.round(n))) : TAG_COUNT.default

export type ChunkUnit = 'words' | 'tokens'

/** The model settings the AI pages can be given: how the model is asked, never what it is told. */
export type AiModelSettings = Partial<Pick<ChatSettings, 'temperature' | 'maxTokens' | 'samplers' | 'extraParams'>>

/** The answer room a deep scan's chunk call is given unless Max output tokens is set. */
export const CHUNK_ANSWER = 3_000

/** About how many tokens a word of prose takes; used for chunk sizes and estimates. */
export const TOKENS_PER_WORD = 1.35
export const CHUNK_DEFAULT_WORDS = 15_000
/** The sizes a chunk can be set to, in each unit. */
export const CHUNK_LIMITS: Record<ChunkUnit, { min: number; max: number }> = {
  words: { min: 1_000, max: 100_000 },
  tokens: { min: 1_000, max: 135_000 }
}

/** A chunk size kept within its unit's limits, a whole number. */
export function clampChunk(size: number, unit: ChunkUnit): number {
  const { min, max } = CHUNK_LIMITS[unit]
  return Math.min(max, Math.max(min, Math.round(Number.isFinite(size) ? size : CHUNK_DEFAULT_WORDS)))
}

/** The chunk size a config asks for, in words: what the text is split by. */
export function chunkWordsOf(cfg: Pick<AiConfig, 'chunkSize' | 'chunkUnit'>): number {
  if (!cfg.chunkSize) return CHUNK_DEFAULT_WORDS
  const unit = cfg.chunkUnit === 'tokens' ? 'tokens' : 'words'
  const size = clampChunk(cfg.chunkSize, unit)
  return unit === 'tokens' ? Math.round(size / TOKENS_PER_WORD) : size
}

/** How a story analysis is run. */
export interface StoryOptions {
  /** Count only what the chosen model has read itself, and read the rest with it. */
  own?: boolean
  /** The author's note: given to the model with what it reads in this run, and kept with those reads. */
  note?: string
}

/** One document a story analysis covers. */
export interface StoryFile {
  path: string
  words: number
  /** How many of its words were read: all of them, unless a model would not read a part. */
  read: number
  /** The models whose reads were used. */
  models: string[]
  /** Why a part of it was not read. */
  error?: string
}

/** One document in the writing folder, and how much of it a deep scan has already read. */
export interface StoryFileState {
  path: string
  words: number
  /** The parts a deep scan reads it in, and how many of them are read. */
  parts: number
  read: number
  models: string[]
  /** The note that went with its reads, and why a part was not read last time. */
  note?: string
  error?: string
}

/** A broad tag, its subtags most common first, and (from 1.9.8, for a tag with many) its subtags sorted into categories. */
/** A section of a deep scan's tags: its name, and the tags in it, by name, most common first. */
export interface TagSection {
  name: string
  tags: string[]
}

export interface StoryTag {
  name: string
  subtags: string[]
  /** How many chunks had it (a deep scan). */
  chunks?: number
  /** Categories of its subtags, each with the chunks that had any of them: Character › Family dynamics › estranged siblings. */
  groups?: { name: string; chunks: number; types: string[] }[]
}

export interface StoryAnalysis {
  mode: 'quick' | 'deep'
  /** '' for the whole writing folder, one document's path, or 'selection' for some of them. */
  scope: string
  model: string
  at: number
  words: number
  calls: number
  costUsd: number | null
  /** What the writing is made of, in percent (sums to about 100). */
  breakdown: { name: string; percent: number }[]
  /** How strongly each genre is present, 0–100. */
  genres: { name: string; percent: number }[]
  /** Most common first. A deep scan says how many chunks had each (results from before 1.9.8 keep 12 tags of 8). */
  tags: StoryTag[]
  /** Tags of a deep scan that could not be sorted into categories, and why; they show one level deep. */
  tagsUnsorted?: { tags: string[]; reason: string }
  /** Why a deep scan's similar tags could not be combined, when they couldn't. */
  tagsUncombined?: string
  /** The tags put into sections an author would browse (Everyday life, Sexual content …), by name. */
  tagSections?: TagSection[]
  /** Why the tags could not be put into sections, when they couldn't. */
  tagsUnarranged?: string
  /** The tag style a deep scan read in (standard when unset). */
  tagStyle?: TagStyle
  /** The tag instructions a deep scan read with, when there were any. */
  tagNote?: string
  themes: { name: string; description: string }[]
  tone: string
  summary: string
  /** The documents it covers, in reading order (results from before 1.7 have none). */
  files?: StoryFile[]
  /** Documents in the folder that were not chosen when it ran. */
  leftOut?: string[]
  /** The author's note that went with it. */
  note?: string
  /** A deep scan's chunk size, as it was set (results from before 1.9.5 have none). */
  chunk?: { size: number; unit: ChunkUnit }
}

/** The analysis a report quotes: the latest of the folder, or of several of its documents. */
export function overallStory(ai: Pick<AiState, 'story' | 'history'>): StoryAnalysis | null {
  return ai.history.story.find((r) => r.scope === '' || (r.files?.length ?? 0) > 1) ?? ai.story[''] ?? null
}

export interface FocusResult {
  model: string
  at: number
  strength: string
  areas: { title: string; why: string; evidence: string[]; exercise: string }[]
}

export interface WritingNotes {
  model: string
  at: number
  observations: { title: string; text: string }[]
  nextStep: string
}

export interface AiState {
  config: AiConfig
  /** The latest result of each kind (story by scope). */
  story: Record<string, StoryAnalysis>
  focus: FocusResult | null
  notes: WritingNotes | null
  /** Earlier results too, newest first, to look back on. */
  history: { story: StoryAnalysis[]; focus: FocusResult[]; notes: WritingNotes[] }
  /** The job running: how far along, and past reading the parts, what it is doing. */
  running: {
    kind: 'story' | 'focus' | 'notes' | 'wrapped'
    done: number
    total: number
    scope?: string
    label?: string
    /** When the current stage began, and how many calls were done when it started counting. */
    since?: number
    from?: number
  } | null
  error: string | null
}

export interface StoryEstimate {
  calls: number
  cached: number
  words: number
  costUsd: number | null
  /** At most how many more calls tidying a deep scan's tags makes: combining, sorting each, arranging. */
  tagCalls?: number
}

/** A stretch of time in words: "40 s", "3 min 20 s", "25 min", "1 h 10 min". */
export function spanOf(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 60) return t('{s} s', { s })
  const m = Math.floor(s / 60)
  if (m < 10 && s % 60) return t('{m} min {s} s', { m, s: s % 60 })
  if (m < 60) return t('{m} min', { m })
  return m % 60 ? t('{h} h {m} min', { h: Math.floor(m / 60), m: m % 60 }) : t('{h} h', { h: m / 60 })
}

/** Calls a stage must finish before its pace says how long the rest will take. */
const PACE_FROM = 3

/**
 * How long the running stage has taken, and once a few of its calls are done, about how long the
 * rest will take at the pace they went: "about 25 min left", or "3 min 20 s so far" until then.
 */
export function timingOf(running: NonNullable<AiState['running']>, now: number): string {
  if (!running.since) return ''
  const elapsed = now - running.since
  const doneHere = running.from === undefined ? 0 : running.done - running.from
  const left = running.total - running.done
  if (doneHere >= PACE_FROM && left > 0) return t('about {time} left', { time: spanOf((elapsed / doneHere) * left) })
  return elapsed >= 5000 ? t('{time} so far', { time: spanOf(elapsed) }) : ''
}

/** Every document with how much of it is read, and what analysing the chosen ones would send. */
export interface StoryPlan {
  files: StoryFileState[]
  quick: StoryEstimate
  deep: StoryEstimate
  /**
   * Whether a deep scan's calls fit the chosen model: its context in tokens (null when not known)
   * and about how many the largest chunk still to read takes with its instructions and answer
   * (0 when nothing is left to read). `shared` is how many calls at once share that context:
   * the calls at once for a model on this PC, where llama.cpp gives them room from one context,
   * and 1 elsewhere, where each call has a context of its own.
   */
  fit: { context: number | null; largest: number; fits: number; shared: number }
}

/**
 * How many of the largest calls fit the model's context side by side, when calls at once share it
 * and they don't all fit; null when they do, or it can't be told.
 */
export function crowdedAt(fit: StoryPlan['fit']): number | null {
  if (!fit.context || !fit.largest || fit.shared <= 1) return null
  const fits = Math.floor(fit.context / fit.largest)
  return fits < fit.shared ? fits : null
}

/** The tokens a deep scan call takes besides its chunk and answer: the instructions and a note. */
export const CHUNK_CALL_EXTRA = 500

/** About the largest chunk size, in words, whose calls fit a context: chunks run up to half again over. */
export function chunkWordsFor(context: number, answer: number = CHUNK_ANSWER): number {
  return Math.max(0, Math.floor((context - CHUNK_CALL_EXTRA - answer) / TOKENS_PER_WORD / 1.5 / 500) * 500)
}
