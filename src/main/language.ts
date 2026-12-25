import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { choiceOf, type Lang, LANGS, type LangChoice, langOf, speak, type Table } from '@shared/words'
import { kvGet, kvSet } from './db'

// Which language Tasogare speaks: the one you chose, or Windows' own. It's settled once at the start and
// stays until the next one, as texts are read in many places that wouldn't notice a change.

const KEPT = 'language'
const DIR = join(__dirname, 'lang')
const fileOf = (lang: string): string => join(DIR, `${lang}.json`)

/** The languages in this build. One that isn't whole yet isn't in it (electron.vite.words.ts). */
export const offered = (): Lang[] => LANGS.map((l) => l.id).filter((l) => l === 'en' || existsSync(fileOf(l)))

/** Windows' own list, the one it shows its menus in first. (`getLocale` only knows the languages Chromium was packed with.) */
const windows = (): string | undefined => app.getPreferredSystemLanguages()[0]

/** The language to speak: one that isn't offered is English. */
export function resolve(choice: LangChoice, system: string | undefined, has: readonly Lang[]): Lang {
  const lang = choice === 'system' ? langOf(system) : choice
  return has.includes(lang) ? lang : 'en'
}

/** What the window gets as it loads (src/preload/index.ts). */
let forWindow: { lang: Lang; texts: string | null } = { lang: 'en', texts: null }
export const windowWords = (): typeof forWindow => forWindow

export function use(lang: Lang, file: string = lang): void {
  let texts: string | null = null
  let table: Table = {}
  if (file !== 'en')
    try {
      texts = readFileSync(fileOf(file), 'utf8')
      table = JSON.parse(texts) as Table
    } catch (err) {
      // Then it's English, which needs no file.
      console.error('The words could not be read:', err)
      lang = 'en'
      texts = null
    }
  speak(lang, table)
  forWindow = { lang, texts }
}

/**
 * Before the data is open, Windows' language; once it is, the one you chose. A test speaks English on
 * every PC, or what TWILIGHT_LANG says: a language, or `long` for made-up words that are 40 % longer.
 */
export function speakAtStart(data: boolean, test: boolean): void {
  if (!test) return use(resolve(data ? choiceOf(kvGet(KEPT)) : 'system', windows(), offered()))
  const asked = process.env.TWILIGHT_LANG
  if (asked === 'long') use('de', 'long')
  // English in the window, and every text of this side with a mark at its end: one that reaches a model
  // shows by it (watchModels in wordsChecks.ts).
  else if (asked === 'marked') speak('en', marked)
  else use(resolve(choiceOf(asked ?? 'en'), undefined, offered()))
}

/** Ends every text made for a person, so a check can find one where it doesn't belong. */
export const MARK = '¤'
export const marked: Table = new Proxy<Record<string, string>>({}, {
  get: (_all, text) => `${String(text).split('||')[0]}${MARK}`,
  getOwnPropertyDescriptor: (_all, text) => ({ value: `${String(text)}${MARK}`, configurable: true, enumerable: true })
})

export const languageSetting = (): { choice: LangChoice; now: Lang; next: Lang; offered: Lang[] } => {
  const choice = choiceOf(kvGet(KEPT))
  return { choice, now: forWindow.lang, next: resolve(choice, windows(), offered()), offered: offered() }
}

export function setLanguage(choice: unknown): ReturnType<typeof languageSetting> {
  kvSet(KEPT, choiceOf(choice))
  return languageSetting()
}
