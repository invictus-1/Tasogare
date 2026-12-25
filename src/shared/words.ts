// The words a person reads, in the language they chose. The English text is the key: `t('Rename')`. A
// text without a translation stays English. The translations are in lang/, the build joins them, and
// scripts/words.mjs holds them against every text that goes through here.
//
// A language is set once, before anything is shown, and stays until Tasogare starts again. In src/main and
// src/shared never call `t` outside a function: that runs before the language is known. Mark the text with
// `key('…')` there and call `t` where it's shown.
//
// What goes to a model never comes through here. It's English in every language, and byte for byte the
// same, or a chat would lose its prompt cache when the language is changed.

export type Lang = 'en' | 'de' | 'es' | 'ru' | 'zh' | 'ja' | 'ko'

/** Each by its own name, in the order of the setting. */
export const LANGS: readonly { id: Lang; name: string; locale: string }[] = [
  { id: 'en', name: 'English', locale: 'en-US' },
  { id: 'de', name: 'Deutsch', locale: 'de-DE' },
  { id: 'es', name: 'Español', locale: 'es-ES' },
  { id: 'ru', name: 'Русский', locale: 'ru-RU' },
  { id: 'zh', name: '中文', locale: 'zh-CN' },
  { id: 'ja', name: '日本語', locale: 'ja-JP' },
  { id: 'ko', name: '한국어', locale: 'ko-KR' }
]

/** What the setting keeps: a language, or the one Windows has. */
export type LangChoice = Lang | 'system'

/** One text, or for a counted one its forms (`tn`). */
export type Table = Readonly<Record<string, string | readonly string[]>>
export type Values = Readonly<Record<string, string | number>>

const isLang = (id: unknown): id is Lang => LANGS.some((l) => l.id === id)

/** The language of a tag like de-AT. One Tasogare doesn't have is English. */
export function langOf(tag: string | undefined): Lang {
  const id = (tag ?? '').toLowerCase().split(/[-_]/)[0]
  return isLang(id) ? id : 'en'
}

/** What was kept, if it's still a choice: anything unknown or damaged is Windows' language. */
export const choiceOf = (kept: unknown): LangChoice => (isLang(kept) ? kept : 'system')

let now: Lang = 'en'
let table: Table = {}
let formats = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>()

/** Sets the language and its texts. */
export function speak(lang: Lang, texts: Table = {}): void {
  now = lang
  table = texts
  formats = new Map()
}

export const lang = (): Lang => now
/** For `toLocaleString` and `Intl`, where `number` and `date` aren't enough. Never for what a model reads. */
export const locale = (): string => LANGS.find((l) => l.id === now)!.locale

/** Marks a text that is shown somewhere else with `t`, so it's found and translated. */
export const key = (text: string): string => text

/** A counted text that is shown somewhere else, as `tn` takes it. */
export interface Counted {
  text: string
  one: string
}
export const counted = (text: string, { one }: { one: string }): Counted => ({ text, one })

/** Without what comes after `||`, which only tells two meanings of an English word apart. */
const plain = (text: string): string => text.split('||', 1)[0]

const own = (text: string): string | readonly string[] | undefined => (Object.hasOwn(table, text) ? table[text] : undefined)

/** Years, codes and versions are no amounts: 2026, not 2,026. */
const AS_IT_IS = new Set(['year', 'status', 'code', 'id', 'version', 'port'])

const fill = (text: string, values?: Values): string =>
  values
    ? text.replace(/\{(\w+)\}/g, (all, name: string) => {
        const v = Object.hasOwn(values, name) ? values[name] : undefined
        return v === undefined ? all : typeof v === 'number' && !AS_IT_IS.has(name) ? number(v) : String(v)
      })
    : text

/** What was said last on Tasogare's own side, each with its English. */
const meant = new Map<string, () => string>()
const forModels = !('document' in globalThis)

/** Notes the English of a text that was put together by itself, for `inEnglish`. */
export function means(said: string, english: () => string): string {
  if (!forModels) return said
  meant.delete(said)
  meant.set(said, english)
  if (meant.size > 400) meant.delete(meant.keys().next().value!)
  return said
}

/**
 * The English of a text made for you. What goes wrong is said to you in your language, and some of it is
 * told to a model too, which gets it as it always was: `inEnglish(err.message)`. Anything else stays as it is.
 */
export const inEnglish = (said: string): string => meant.get(said)?.() ?? said

const english = (text: string, values: Values = {}): string =>
  text.replace(/\{(\w+)\}/g, (all, name: string) => {
    const v = Object.hasOwn(values, name) ? values[name] : undefined
    return v === undefined ? all : typeof v === 'number' && !AS_IT_IS.has(name) ? v.toLocaleString('en-US') : inEnglish(String(v))
  })

/**
 * A text in the chosen language. `values` go where `{name}` stands: numbers are written the language's
 * way, so a year or a version goes in as text.
 */
export function t(text: string, values?: Values): string {
  const said = own(text)
  if (typeof said !== 'string') return fill(plain(text), values)
  return means(fill(said, values), () => english(plain(text), values))
}

/** How many forms a counted text has in each language. */
export const FORMS: Readonly<Record<Lang, number>> = { en: 2, de: 2, es: 2, ru: 3, zh: 1, ja: 1, ko: 1 }

function form(n: number): number {
  if (FORMS[now] === 1) return 0
  if (now !== 'ru') return n === 1 ? 0 : 1
  // 1, 21, 31 | 2 to 4, 22 to 24, and any part of one | 5 to 20, 25 to 30
  if (!Number.isInteger(n)) return 1
  const [ten, hundred] = [Math.abs(n) % 10, Math.abs(n) % 100]
  return ten === 1 && hundred !== 11 ? 0 : ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14) ? 1 : 2
}

/**
 * The same for `n` things: `tn('{n} chats', n, { one: '{n} chat' })`. The key is the plural, `one` is the
 * English for a single one. `{n}` is the number, unless `values` has its own (one written "1.2k").
 */
export function tn(text: string, n: number, { one, ...values }: { one: string } & Values): string {
  const said = own(text)
  const all = { n, ...values }
  if (said === undefined) return fill(plain(n === 1 ? one : text), all)
  const forms = typeof said === 'string' ? [said] : said
  return means(fill(forms[Math.min(form(n), forms.length - 1)], all), () => english(plain(n === 1 ? one : text), all))
}

const known = new Map<string, { names: string[]; pattern: RegExp }>()
function patternOf(text: string): { names: string[]; pattern: RegExp } {
  let made = known.get(text)
  if (!made) {
    const names: string[] = []
    const parts = plain(text)
      .split(/(\{\w+\})/)
      .map((part) => {
        const name = /^\{(\w+)\}$/.exec(part)?.[1]
        if (!name) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        names.push(name)
        return name === 'n' ? '([\\d,]+)' : '([^]+?)'
      })
    made = { names, pattern: new RegExp(`^${parts.join('')}$`) }
    known.set(text, made)
  }
  return made
}

/**
 * A text that was kept in English, in the chosen language: `again('Read notes.md', [key('Read {path}')])`.
 * The first of `texts` that fits is taken, so the exact ones come before those with places. What stands in
 * a place is put in as it was. A text that fits none of them stays as it is.
 */
export function again(kept: string, texts: readonly (string | Counted)[]): string {
  if (now === 'en') return kept
  for (const one of texts) {
    const text = typeof one === 'string' ? one : one.text
    for (const form of typeof one === 'string' ? [one] : [one.text, one.one]) {
      const { names, pattern } = patternOf(form)
      const found = pattern.exec(kept)
      if (!found) continue
      const { n, ...values } = Object.fromEntries(names.map((name, i) => [name, found[i + 1]])) as Record<string, string>
      return typeof one === 'string' ? t(text, n === undefined ? values : { ...values, n }) : tn(text, n === undefined ? 1 : Number(n.replaceAll(',', '')), { one: one.one, ...values })
    }
  }
  return kept
}

function format<T extends Intl.NumberFormat | Intl.DateTimeFormat>(kind: string, options: object | undefined, make: () => T): T {
  const id = kind + JSON.stringify(options ?? 0)
  const known = formats.get(id)
  if (known) return known as T
  const made = make()
  formats.set(id, made)
  return made
}

/** A number as the language writes it: 1,234 or 1.234. */
export const number = (n: number, options?: Intl.NumberFormatOptions): string =>
  format('n', options, () => new Intl.NumberFormat(locale(), options)).format(n)

/** A date or a time as the language writes it. */
export const date = (at: number | Date, options: Intl.DateTimeFormatOptions): string =>
  format('d', options, () => new Intl.DateTimeFormat(locale(), options)).format(at)

/** "one, two and three" */
export const list = (items: readonly string[], type: 'conjunction' | 'disjunction' = 'conjunction'): string =>
  new Intl.ListFormat(locale(), { type }).format(items)

/** Whole sentences one after the other: Chinese and Japanese have no space between them. */
export const sentences = (...all: (string | false | null | undefined)[]): string => all.filter(Boolean).join(now === 'zh' || now === 'ja' ? '' : ' ')
