import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { stripHidden } from '@shared/code'
import { COMPLETE_FILE, type StoryMemory } from '@shared/story'
import { kvGet, kvSet } from '../db'
import { chaptersOf, framed, place, storySettings, storyWords, textAt } from './storyFolder'
import * as ws from './workspace'
import { t } from '@shared/words'

// What a story remembers. Every section in the chapters has a number of its own that never changes
// and is never given again, and a checkpoint says up to which of them the memory has been brought
// up to date. Both are kept in chapters/sections.json, beside what they are about, so an undo or
// another version of the story takes them along. The workflow for completing a session is a
// document of yours (session-complete.md), agreed to like the guide. And what leaves the memory
// file has to be in the archive first, word for word: that is looked at here, not left to the model.

export const LEDGER = 'chapters/sections.json'
const MAX_WORKFLOW = 100_000

interface Kept {
  n: number
  chapter: string
  hash: string
}

interface Ledger {
  /** The number the next new section gets. */
  next: number
  /** Memory is up to date through this section. */
  checkpoint: number
  sections: Kept[]
}

export interface Section {
  n: number
  chapter: string
  text: string
}

const hash = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 24)
const lf = (s: string): string => s.replace(/\r\n/g, '\n')

/** A chapter's sections: what stands between lines of three dashes, as save_section puts them. */
export const sectionsOf = (text: string): string[] =>
  lf(text)
    .split(/^[ \t]*---[ \t]*$/m)
    .map((x) => x.trim())
    .filter(Boolean)

function readLedger(folder: string): Ledger | null {
  let raw: string
  try {
    const full = ws.inside(folder, LEDGER)
    if (!existsSync(full)) return null
    raw = readFileSync(full, 'utf8')
  } catch {
    return null
  }
  try {
    const x = JSON.parse(raw) as Ledger
    const whole = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0
    const sections = Array.isArray(x.sections) ? x.sections.filter((s) => s && whole(s.n) && s.n > 0 && typeof s.chapter === 'string' && typeof s.hash === 'string') : []
    if (!whole(x.next) || !whole(x.checkpoint)) throw new Error('not numbers')
    return { next: Math.max(x.next, 1, ...sections.map((s) => s.n + 1)), checkpoint: x.checkpoint, sections }
  } catch {
    throw new Error(t("{LEDGER}, where the sections' numbers are kept, can't be read any more. Put back a copy of it, or take it away to number the story afresh.", { LEDGER }))
  }
}

const written = (x: Ledger): string =>
  `${JSON.stringify({ about: "Tasogare's numbers for the sections in these chapters, and up to which of them the story's memory is up to date. Leave it as it is.", next: x.next, checkpoint: x.checkpoint, sections: x.sections }, null, 1)}\n`

/**
 * The sections there are, each with its number. One that was edited keeps its number by its place
 * between its neighbours, one that moved keeps it by its text, and one that wasn't there before
 * gets a new one. `chapters` stands in for the files where it names one.
 */
function settle(folder: string, chapters: Record<string, string> = {}): { ledger: Ledger; sections: Section[]; changed: boolean } {
  const old = readLedger(folder)
  const names = [...new Set([...chaptersOf(folder), ...Object.keys(chapters)])]
  const found = names.flatMap((chapter) => sectionsOf(chapters[chapter] ?? textAt(folder, `chapters/${chapter}`) ?? '').map((text) => ({ chapter, text, hash: hash(text), n: 0 })))
  const left = [...(old?.sections ?? [])]
  const take = (i: number): number => left.splice(i, 1)[0].n
  // The same words in the same chapter first, then the same words anywhere.
  for (const same of [(a: Kept, b: Kept) => a.hash === b.hash && a.chapter === b.chapter, (a: Kept, b: Kept) => a.hash === b.hash])
    for (const s of found) {
      const i = s.n ? -1 : left.findIndex((k) => same(k, s))
      if (i >= 0) s.n = take(i)
    }
  // One that was edited stands between the same neighbours as before.
  const order = old?.sections ?? []
  found.forEach((s, at) => {
    if (s.n) return
    const before = found[at - 1]?.chapter === s.chapter ? found[at - 1].n : 0
    const from = before ? order.findIndex((k) => k.n === before) + 1 : order.findIndex((k) => k.chapter === s.chapter)
    const was = from >= 0 ? order[from] : undefined
    const i = was && was.chapter === s.chapter ? left.findIndex((k) => k.n === was.n) : -1
    if (i >= 0) s.n = take(i)
  })
  let next = old?.next ?? 1
  for (const s of found) if (!s.n) s.n = next++
  const ledger: Ledger = { next, checkpoint: Math.min(old?.checkpoint ?? 0, next - 1), sections: found.map(({ n, chapter, hash }) => ({ n, chapter, hash })) }
  return { ledger, sections: found.map(({ n, chapter, text }) => ({ n, chapter, text })), changed: !old || written(old) !== written(ledger) }
}

/** The numbers as they are with a chapter's new text, to be written in the same step as it. */
export const ledgerWith = (folder: string, chapter: string, text: string): { content: string; n: number } => {
  const { ledger, sections } = settle(folder, { [chapter]: text })
  return { content: written(ledger), n: sections.filter((s) => s.chapter === chapter).at(-1)?.n ?? 0 }
}

/** The same with the checkpoint moved on. It never moves back here. */
export const ledgerAt = (folder: string, checkpoint: number, chapters: Record<string, string> = {}): string => {
  const { ledger } = settle(folder, chapters)
  return written({ ...ledger, checkpoint: Math.min(ledger.next - 1, Math.max(ledger.checkpoint, checkpoint)) })
}

/** The name after `last` that no chapter has yet: "Chapter 01" gives "Chapter 02". */
function nextChapter(names: string[], last: string): string {
  const bare = (n: string): string => n.replace(/\.(md|txt)$/i, '')
  const taken = new Set(names.map((n) => bare(n).toLowerCase()))
  const m = /^(.*?)(\d+)(\D*)$/.exec(bare(last))
  const [head, tail, width] = m ? [m[1], m[3], m[2].length] : ['Chapter ', '', 2]
  let n = m ? Number(m[2]) : names.length
  let name = ''
  do name = `${head}${String(++n).padStart(width, '0')}${tail}`
  while (taken.has(name.toLowerCase()))
  return name
}

/**
 * When the author has each completed session end the chapter: the chapter that is done, and the
 * name for the next. It is read from the numbers alone: once the memory is up to date through the
 * newest chapter's last section, a session was completed over all of it. So Undo, going back and
 * versions take it along with the numbers, and nothing else is kept for it.
 */
export function chapterDone(folder: string): { last: string; next: string } | null {
  if (storySettings(folder).chapterPerSession !== true) return null
  let now: ReturnType<typeof settle>
  try {
    now = settle(folder)
  } catch {
    return null
  }
  const names = chaptersOf(folder)
  const last = names.at(-1)
  const its = now.sections.filter((s) => s.chapter === last).map((s) => s.n)
  if (!last || !its.length || now.ledger.checkpoint < Math.max(...its)) return null
  return { last: last.replace(/\.(md|txt)$/i, ''), next: nextChapter(names, last) }
}

/** What the writer is told while a new chapter is due. */
export const chapterNote = (x: { last: string; next: string }): string =>
  `The author completed a session over ${x.last}, and they begin a new chapter after each one. Save your next section to a new chapter: "${x.next}". ${x.last} is finished.`

/** The sections with their numbers, only looked at: nothing is written for it. */
export const sectionsNow = (folder: string): Section[] => settle(folder).sections

/** The sections and the checkpoint. Numbers given just now are kept at once, so they stay the same from here on. */
export async function numbered(folder: string): Promise<{ sections: Section[]; checkpoint: number }> {
  const { ledger, sections, changed } = settle(folder)
  if (changed && sections.length) await ws.writeWhole(folder, LEDGER, written(ledger))
  return { sections, checkpoint: ledger.checkpoint }
}

/** You say up to which section the memory is up to date already. */
export async function markMemory(folder: string, checkpoint: number): Promise<void> {
  const { ledger, sections } = settle(folder)
  if (!sections.length) return
  await ws.writeWhole(folder, LEDGER, written({ ...ledger, checkpoint: Math.round(Math.min(ledger.next - 1, Math.max(0, Number(checkpoint) || 0))) }))
}

/** "1 to 4, 7 and 9", for numbers in order. */
export function runs(numbers: number[]): string {
  const out: string[] = []
  const list = [...new Set(numbers)].sort((a, b) => a - b)
  for (let i = 0; i < list.length; ) {
    let j = i
    while (list[j + 1] === list[j] + 1) j++
    out.push(i === j ? String(list[i]) : j === i + 1 ? `${list[i]} and ${list[j]}` : `${list[i]} to ${list[j]}`)
    i = j + 1
  }
  return out.join(', ')
}

// ——— The archive ———

/** A text's paragraphs, without what can't be seen: blank lines between them and spaces at the ends of lines. */
const paragraphs = (text: string): string[] =>
  lf(text)
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .split(/\n{2,}/)
    .map((p) => p.replace(/^\n+|\n+$/g, ''))
    .filter((p) => p.trim() && !/^\s*(---|\*\*\*)\s*$/.test(p))

/** A text's lines that hold something: line endings, spaces at their ends and blank lines don't count (3.1.4). */
const lines = (text: string): string[] => lf(text).split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() && !/^\s*(---|\*\*\*)\s*$/.test(l))

/**
 * What a change takes out of the memory file and is in none of the archive's texts, line by line
 * (3.1.4): every line that held something has to be in the new text as it was, as often as it was,
 * anywhere (so a line that moves from one heading to another is kept). Added lines never count.
 * What is gone is given in runs of lines that stood together, and a run is kept when the archive
 * has it word for word, its lines together in one text. A run the archive has only in parts is
 * looked for entry by entry, the most entries first, so entries kept in different files (a month
 * each, say) still count; an entry is a line with the indented lines under it, and stays whole.
 */
export function unarchived(before: string, after: string, archive: string[]): string[] {
  const left = new Map<string, number>()
  for (const l of lines(after)) left.set(l, (left.get(l) ?? 0) + 1)
  const runs: string[][] = []
  let open = false
  for (const l of lines(before)) {
    const n = left.get(l) ?? 0
    if (n > 0) {
      left.set(l, n - 1)
      open = false
    } else if (open) runs[runs.length - 1].push(l)
    else {
      runs.push([l])
      open = true
    }
  }
  const kept = archive.map((x) => `\n${lines(x).join('\n')}\n`)
  const has = (part: string[]): boolean => kept.some((x) => x.includes(`\n${part.join('\n')}\n`))
  const out: string[] = []
  for (const run of runs) {
    // Entries: a line that isn't indented, or is a list item, begins one.
    const entries: string[][] = []
    for (const l of run) {
      if (!entries.length || !/^\s/.test(l) || /^\s*([-*+]|\d+[.)])\s/.test(l)) entries.push([l])
      else entries[entries.length - 1].push(l)
    }
    let i = 0
    let lost: string[] = []
    while (i < entries.length) {
      let j = entries.length
      while (j > i && !has(entries.slice(i, j).flat())) j--
      if (j > i) {
        if (lost.length) out.push(lost.join('\n'))
        lost = []
        i = j
      } else lost.push(...entries[i++])
    }
    if (lost.length) out.push(lost.join('\n'))
  }
  return out
}

/** The lines that went, by their number in the old text, every one of them, for the model to find (3.1.4). */
export function goneLines(before: string, gone: string[]): string {
  const all = lf(before).split('\n').map((l) => l.trimEnd())
  const used = new Set<number>()
  const where = (l: string): number => {
    const n = all.findIndex((x, k) => x === l && !used.has(k))
    used.add(n)
    return n + 1
  }
  const say = (l: string): string => `"${l.trim().length > 160 ? `${l.trim().slice(0, 160)}…` : l.trim()}"`
  const told = gone.flatMap((run) => run.split('\n')).map((l) => `line ${where(l)}: ${say(l)}`)
  return told.length > 60 ? `${told.slice(0, 60).join('\n')}\nand ${told.length - 60} lines more` : told.join('\n')
}

/** Long paragraphs a change adds that the file already had: the same update made twice. */
export function twice(before: string, after: string): string[] {
  const count = (list: string[]): Map<string, number> => list.reduce((m, p) => m.set(p, (m.get(p) ?? 0) + 1), new Map<string, number>())
  const had = count(paragraphs(before))
  return [...count(paragraphs(after))].flatMap(([p, n]) => (p.length > 80 && had.has(p) && n > had.get(p)! ? [p] : []))
}

/** Whether a file is in the archive you chose, which can be a folder or one file. */
export function inArchive(folder: string, rel: string): boolean {
  const { archive } = storySettings(folder)
  if (!archive) return false
  const at = rel.toLowerCase()
  const root = archive.toLowerCase()
  return root.endsWith('/') ? at.startsWith(root) : at === root
}

export const isMemory = (folder: string, rel: string): boolean => storySettings(folder).memory?.toLowerCase() === rel.toLowerCase()

/** The archive's texts as they are, by their path in small letters. */
export function archiveTexts(folder: string): Map<string, string> {
  const { archive } = storySettings(folder)
  const out = new Map<string, string>()
  const add = (rel: string): void => {
    const text = textAt(folder, rel)
    if (text) out.set(rel.toLowerCase(), text)
  }
  const walk = (rel: string): void => {
    let entries
    try {
      entries = readdirSync(ws.inside(folder, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      if (e.isSymbolicLink() || e.name.startsWith('.') || out.size > 5000) continue
      if (e.isDirectory()) walk(`${rel}/${e.name}`)
      else if (/\.(md|txt)$/i.test(e.name)) add(`${rel}/${e.name}`)
    }
  }
  if (archive?.endsWith('/')) walk(archive.slice(0, -1))
  else if (archive) add(archive)
  return out
}

// ——— Completing a session ———

type Agreed = Record<string, string>

const workflowText = (folder: string): string | null => {
  const text = textAt(folder, COMPLETE_FILE)
  return text?.trim() ? text : null
}

function stateOf(folder: string, text: string | null): StoryMemory['workflow'] {
  if (!text) return 'missing'
  const agreed = kvGet<Agreed>('story.complete')?.[place(folder)]
  return !agreed ? 'new' : agreed === hash(text) ? 'same' : 'changed'
}

/** You read the workflow and agree to it, as it was shown to you. */
export function agreeToWorkflow(folder: string, shown: string): void {
  const text = workflowText(folder)
  if (!text || text !== shown) throw new Error(t('{COMPLETE_FILE} changed while you were reading it. Look at it again.', { COMPLETE_FILE }))
  kvSet('story.complete', { ...kvGet<Agreed>('story.complete'), [place(folder)]: hash(text) })
}

/** How the story's memory stands, for the page. */
export async function memoryView(folder: string): Promise<StoryMemory> {
  const text = workflowText(folder)
  const { sections, checkpoint } = await numbered(folder)
  const since = sections.filter((s) => s.n > checkpoint)
  return { workflow: stateOf(folder, text), text, checkpoint, last: sections.reduce((n, s) => Math.max(n, s.n), 0), since: since.length, words: since.reduce((n, s) => n + storyWords(s.text), 0) }
}

/** Why a session can't be completed yet, or null. */
export function cannotComplete(folder: string): string | null {
  const state = stateOf(folder, workflowText(folder))
  if (state === 'missing') return t('There is no {COMPLETE_FILE} in the story\'s folder yet. It says what to do when a session is completed. Open "Complete session" to have one proposed.', { COMPLETE_FILE })
  if (state !== 'same') return t('Read {COMPLETE_FILE} and agree to it first: open "Complete session".', { COMPLETE_FILE })
  return null
}

/** What the model is told when you complete a session: your workflow, and how the memory stands. And whether there is anything new to go over. */
export async function completeNote(folder: string): Promise<{ text: string; some: boolean }> {
  const { memory, archive } = storySettings(folder)
  const { sections, checkpoint } = await numbered(folder)
  const since = sections.filter((s) => s.n > checkpoint)
  const name = (path: string): string => stripHidden(path).replace(/\s+/g, ' ')
  const chapters = [...new Set(since.map((s) => s.chapter))].map((c) => `${name(c)}: sections ${runs(since.filter((s) => s.chapter === c).map((s) => s.n))}`)
  const text = [
    `The author is completing this session. Do it now, by their own workflow below, and go on until it is done or they stop you. Write no new section of the story.`,
    framed('workflow', COMPLETE_FILE, workflowText(folder)!.slice(0, MAX_WORKFLOW)),
    since.length
      ? `Every saved section has a number. The story's memory is up to date through section ${checkpoint}${checkpoint ? '' : ' (nothing has been gone over yet)'}. To go over now: sections ${runs(since.map((s) => s.n))}, ${since.reduce((n, s) => n + storyWords(s.text), 0).toLocaleString('en-US')} words.\n${chapters.join('\n')}\nread_sections gives them to you.`
      : `The story's memory is up to date through section ${checkpoint}, and no section was saved since, so there is nothing new to remember. Propose only what is really missing, and never the same thing twice.`,
    [
      'However the workflow words it, this holds here:',
      '- Go over your updates three times before you show them: that nothing that matters is missing, that each is true to the text, and that nothing is there twice or said in more words than it needs.',
      '- Then put them all to the author with propose_changes. Give each change "sections": the numbers of the sections it is about. Give the whole "checkpoint": the last section you have gone over.',
      '- The checkpoint moves only with their yes, after everything was saved, and never past a section whose update they left out.',
      ...(memory ? [`- The memory file is ${name(memory)}.${archive ? ` Its full-detail archive is ${name(archive)}.${archive.endsWith('/') ? ` That is a folder: put each paragraph in the file there for its story date, as its files are named and laid out (one a month, for example). When none is for that date yet, make one, named and laid out like the others. list_files shows what is there.` : ''} A line can leave the memory file, or be changed, only when the old line is in the archive word for word, with the lines of its entry together: put that in the same proposal, as a change to the archive. Lines moved within the memory file, new lines and blank lines need nothing. Tasogare compares them line by line.` : ' No archive is set, so nothing can be taken out of it, only added.'}`] : []),
      '- Files the author keeps for the end of a session can be changed now, always through propose_changes.',
      'When they have answered, say in a few lines what was saved and what was left out.'
    ].join('\n')
  ].join('\n\n')
  return { text, some: since.length > 0 }
}
