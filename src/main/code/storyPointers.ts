import { headingOf, NOW } from '@shared/story'
import { stripHidden } from '@shared/code'
import { arcKeyed } from './storyArcs'
import { framed, textAt } from './storyFolder'
import { factsIn } from './storyReady'

// Pointers into the files of the arc that is on: a line "Keys: harbour, ferry, tide" under a
// heading, looked for in your message and in where the story stands. The model is told where to
// look, never what is there.

const MOST = 6
const MOST_TEXT = 60_000

/** Words as they are compared: in lower case, with one space between them and around them. */
const words = (text: string): string => ` ${text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim()} `
/** Scripts that put no spaces between words have no whole words to look for. */
const DENSE = /[぀-ヿ㐀-鿿豈-﫿]/

export interface Keyed {
  path: string
  /** The headings it is under, outermost first; empty for the top of a file. */
  under: string[]
  keys: string[]
}

/** The sections of a text that have keys. Read line by line, so a long file takes no longer than its length. */
export function keyed(path: string, text: string): Keyed[] {
  const out: Keyed[] = []
  const trail: { level: number; heading: string }[] = []
  const byHeading = new Map<object, Keyed>()
  let top: Keyed | undefined
  let fenced = false
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    if (fenced) continue
    const head = headingOf(line)
    if (head) {
      while (trail.length && trail[trail.length - 1].level >= head.level) trail.pop()
      trail.push({ level: head.level, heading: head.text.replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim() })
      continue
    }
    const said = /^[ \t>*_-]{0,20}keys[*_]{0,3}:(.*)$/i.exec(line.slice(0, 4000))
    if (!said) continue
    const keys = said[1].split(/[,;、，]/).map((k) => words(k)).filter((k) => k.trim())
    const at = trail[trail.length - 1]
    if (!keys.length) continue
    // Several such lines under one heading are one section.
    const same = at ? byHeading.get(at) : top
    if (same) {
      same.keys.push(...keys)
      continue
    }
    const one = { path, under: trail.map((h) => h.heading), keys }
    if (at) byHeading.set(at, one)
    else top = one
    out.push(one)
  }
  return out
}

/** The sections whose keys come up, those your message names first. */
export function pointed(all: Keyed[], message: string, stands: string): Keyed[] {
  const has = (text: string) => (k: Keyed): boolean => k.keys.some((key) => (DENSE.test(key) ? text.includes(key.trim()) : text.includes(key)))
  const asked = all.filter(has(words(message.slice(0, MOST_TEXT))))
  const near = all.filter((k) => !asked.includes(k) && has(words(stands))(k))
  return [...asked, ...near].slice(0, MOST)
}

/** The note that goes with your message; empty when nothing comes up. */
export function pointerNote(folder: string, message: string): string {
  const all = arcKeyed(folder).flatMap(({ path, text }) => keyed(path, text))
  if (!all.length) return ''
  const { facts } = factsIn(textAt(folder, NOW) ?? '')
  const found = pointed(all, message, [facts.Place, facts.Present].filter(Boolean).join('\n'))
  if (!found.length) return ''
  return `These sections of the arc's files have to do with this message or with where the story stands. Open those you need and don't have in front of you, with read_file and "section":\n${framed('story_document', 'where to look', found.map((k) => stripHidden([k.path, ...k.under].join(' › '))).join('\n'))}`
}
