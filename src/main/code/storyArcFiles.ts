import { createHash } from 'node:crypto'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { ARC_SHARED, arcHome, arcRecords, docSections, sealedFile, type ArcFile } from '@shared/story'
import { stripHidden } from '@shared/code'
import { storySettings, storyWords, textAt } from './storyFolder'
import * as ws from './workspace'

// The files an arc can have besides its main document: its own folder in scenarios/, the shared ones
// its main document names, and its running records in state/. What is here only finds and describes
// them. Which version of them counts is kept with the arc (storyArcs.ts).

/** The most files an arc can have of each kind. */
export const MOST_ARC_FILES = 200
const MOST_LOOKED = 2000
const MOST_LIST = 20_000
const MOST_HEADINGS = 60

/** A text shortened, to tell versions apart. */
export const markOf = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16)

interface Doc {
  text: string
  mark: string
}
const read = new Map<string, Doc & { as: string }>()

/** A file of an arc as it is on the disk. The page asks for all of them at every step, so one is read again only when it changed. */
export function docAt(folder: string, rel: string): Doc | null {
  const full = join(folder, rel)
  const info = (() => { try { return statSync(full, { throwIfNoEntry: false, bigint: true }) } catch { return undefined } })()
  if (!info?.isFile()) return null
  const as = [info.ino, info.mtimeNs, info.ctimeNs, info.size].join()
  const known = read.get(full)
  if (known?.as === as) return known
  const text = textAt(folder, rel)
  if (text === null) return null
  const doc = { text, mark: markOf(text), as }
  if (read.size > 2 * MOST_ARC_FILES) read.clear()
  read.set(full, doc)
  return doc
}

/** The documents under a folder of the story, by their names on the disk: no links, nothing hidden. */
function under(folder: string, dir: string | null): string[] {
  if (!dir) return []
  const out: string[] = []
  const walk = (rel: string): void => {
    const entries = (() => {
      try {
        return readdirSync(ws.inside(folder, rel), { withFileTypes: true })
      } catch {
        // One folder that can't be read doesn't hide the others.
        return []
      }
    })()
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))) {
      if (out.length >= MOST_LOOKED || e.isSymbolicLink() || e.name.startsWith('.')) continue
      const path = `${rel}/${e.name}`
      if (e.isDirectory()) walk(path)
      else if (/\.md$/i.test(e.name) && !sealedFile(path)) out.push(path)
    }
  }
  try {
    const full = ws.inside(folder, dir)
    const rel = ws.shown(folder, full)
    // A link in its place would bring in documents from elsewhere in the story.
    if (existsSync(full) && rel.toLowerCase() === dir.toLowerCase()) walk(rel)
  } catch {
    // It can't be read, so there is nothing of it.
  }
  return out
}

/** Whether a document names a shared file by its path. */
export function names(main: string, rel: string): boolean {
  const text = main.replace(/\\/g, '/').toLowerCase()
  const path = rel.toLowerCase()
  for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) if (!/[\p{L}\p{N}]/u.test(text[at + path.length] ?? '')) return true
  return false
}

/** Whether a file can count as part of an arc: it is in the arc's own folder, or a shared one its main document names. */
export function partOf(arc: string, main: string, rel: string): boolean {
  const path = rel.toLowerCase()
  const home = arcHome(arc)
  if (!path.endsWith('.md')) return false
  return (!!home && path.startsWith(`${home.toLowerCase()}/`)) || (path.startsWith(`${ARC_SHARED}/`) && names(main, rel))
}

/** The files there are now that belong to an arc's rules, besides its main document. */
export const ruleFilesOf = (folder: string, arc: string, main: string): string[] => [...under(folder, arcHome(arc)), ...under(folder, ARC_SHARED).filter((rel) => names(main, rel))]

/** The folder of an arc's records. None where the story keeps its memory in that folder, as that isn't the arc's. */
export function recordsAt(folder: string, arc: string): string | null {
  const dir = arcRecords(arc)
  const own = `${dir?.toLowerCase()}/`
  const { memory, archive } = storySettings(folder)
  return dir && ![memory, archive].some((p) => p && (p.toLowerCase().startsWith(own) || (p.endsWith('/') && own.startsWith(p.toLowerCase())))) ? dir : null
}

/** An arc's running records: notes, never rules. */
export const recordsOf = (folder: string, arc: string): string[] => under(folder, recordsAt(folder, arc))

/** What a list says of a file, without its text. */
export function describe(path: string, text: string, role: ArcFile['role'], mark: string): ArcFile {
  const openWhen = /^[ \t>*_-]*open when[*_]*:[*_]*[ \t]*(.+)$/im.exec(text.slice(0, 200_000))?.[1]
  return {
    path,
    role,
    mark,
    words: storyWords(text),
    headings: docSections(text).map(({ level, heading }) => ({ level, heading: stripHidden(heading).slice(0, 120) })),
    ...(openWhen ? { openWhen: stripHidden(openWhen.slice(0, 300)).replace(/[*_]+$/, '').trim() } : {})
  }
}

/** The list as the model is given it. A very long one leaves out the smaller headings first. */
export function listed(files: ArcFile[]): string {
  const write = (deepest: number): string =>
    files
      .map((f) => {
        const all = f.headings.filter((h) => h.level <= deepest)
        const heads = all.slice(0, MOST_HEADINGS).map((h) => h.heading).join(' · ')
        const more = f.headings.length - Math.min(all.length, MOST_HEADINGS)
        return [
          `${f.path} (${f.words.toLocaleString('en-US')} word${f.words === 1 ? '' : 's'}${f.role === 'shared' ? ', shared' : ''})`,
          ...(f.openWhen ? [`  Open when: ${f.openWhen}`] : []),
          ...(f.headings.length ? [`  Headings: ${[heads, more ? `[${more} more, see list_headings]` : ''].filter(Boolean).join(' ')}`] : [])
        ].join('\n')
      })
      .join('\n')
  for (const deepest of [6, 2, 1]) {
    const text = write(deepest)
    if (text.length <= MOST_LIST) return text
  }
  return write(0)
}
