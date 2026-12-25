import type { Plugin } from 'vite'
import { check } from './scripts/words.mjs'

/**
 * Made-up words for the tests (TWILIGHT_LANG=long): every text 40 % longer, as German and Russian can
 * be. The pad has no spaces in short texts, where a long word is what breaks a button.
 */
function longer(text: string): string {
  const shown = text.split('||')[0]
  const pad = 'verlängerungsweise noch etwas länger geschrieben als sonst üblich '
  const more = Math.ceil(shown.replace(/\{\w+\}|<\/?\w+>/g, '').length * 0.4)
  const tail = pad.repeat(Math.ceil(more / pad.length)).slice(0, more).trim()
  return shown.includes(' ') ? `${shown} ${tail}` : shown + tail
}

/**
 * Joins lang/<area>.<language>.json to one file a language beside the app's own files, and stops the
 * build when something in them is wrong. A language that isn't whole yet is left out, so nobody is
 * offered half of one. TASOGARE_WORDS=all takes them all, and the made-up one, for work on them.
 */
export function words(): Plugin {
  const all = process.env.TASOGARE_WORDS === 'all'
  return {
    name: 'tasogare-words',
    apply: 'build',
    generateBundle() {
      const { texts, tables, missing, wrong } = check()
      if (wrong.length) throw new Error(`The translations aren't right (node scripts/words.mjs):\n${wrong.join('\n')}`)
      const add = (lang: string, table: object): string => this.emitFile({ type: 'asset', fileName: `lang/${lang}.json`, source: JSON.stringify(table) })
      for (const [lang, table] of Object.entries(tables)) if (all || !missing[lang].length) add(lang, table)
      if (all) add('long', Object.fromEntries([...texts].map(([key, use]) => [key, use.one === undefined ? longer(key) : [longer(use.one), longer(key)]])))
    }
  }
}
