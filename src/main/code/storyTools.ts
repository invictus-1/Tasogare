import { createHash, randomInt } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { changesLeft, HIDDEN_NOTE, hiddenCharacters, lineDiff, secretFile, stripHidden, type CodeChange, type CodeEntry, type CodePending, type CodeResponse } from '@shared/code'
import { docSections, findSections, headingOf, levelOf, levelsFor, onlyAdds, pathOf, ruleFile, sealedFile, smallChange, storyArea, type StoryLevel } from '@shared/story'
import type { ToolDef } from './llm'
import { permissionsText, storySettings, storyWords } from './storyFolder'
import * as ws from './workspace'

// The only things a model can do in Story mode, whichever engine runs it. There is no command
// line, no web and no way to delete: text planted in a document has nothing to turn against you.
// Where a tool may write is decided here, from where the file really is, not by the instructions:
// the draft, the tracking notes, the roster and the index are open, a chapter only grows (changing
// what is already in one asks you, whatever the settings), and everything else is locked unless you
// set it otherwise (levelOf in shared/story.ts). Several changes can be put to you together, and
// then exactly the ones you said yes to are made, all or none. Every change is snapshotted first,
// so it can be undone, and a chapter or document is also copied to backups/.

const MAX_WHOLE = 80_000
const MAX_FOUND = 40_000
const MAX_PASSAGE = 4_000
const MOST_FOUND = 2_000
const MAX_FILE = 4 * 1024 * 1024
const DRAFT = 'scenes/current.md'
const ROLLS = 'state/rolls.log'
/** What a story is kept in. Programs, settings and files that hold keys are none of the model's business. */
const DOCUMENT = /\.(md|markdown|txt|log)$/i
const BREAK = '\n\n---\n\n'

const PAGE = { type: 'integer', description: 'For an answer that came in pages: which one. The first when left out.' }

const text = (description: string): { type: string; description: string } => ({ type: 'string', description })

export const STORY_TOOLS: (ToolDef & { readOnly?: boolean })[] = [
  {
    name: 'list_files',
    description: 'List the files in the story folder, or in one folder of it.',
    input_schema: { type: 'object', properties: { path: text('A folder, relative to the story folder. Leave out for all of it.') } },
    readOnly: true
  },
  {
    name: 'read_file',
    description:
      'Read a document. With "section", only the part under that heading comes back (every part with that heading, when there are several, such as one per character), which is what you usually want from a long file. To mean one of several, give its path: "Wren › PAST". Without it, a short file comes back whole and a long one as a list of its headings.',
    input_schema: { type: 'object', properties: { path: text('The file, relative to the story folder.'), section: text('A heading in the file, without the # signs, or its path: the headings above it and then its own, with › between them.'), page: PAGE }, required: ['path'] },
    readOnly: true
  },
  {
    name: 'list_headings',
    description: 'List the headings of a document, each by its full path and with how many words are under it. Any of them can be given to read_file as "section".',
    input_schema: { type: 'object', properties: { path: text('The file, relative to the story folder.'), section: text('Only the headings under this one.'), page: PAGE }, required: ['path'] },
    readOnly: true
  },
  {
    name: 'search_files',
    description: 'Find words in the documents, chapters and notes. Returns whole passages with the headings they are under. Plain words, not a pattern; upper and lower case are the same. It looks in every document, whether or not the index names it.',
    input_schema: { type: 'object', properties: { text: text('The words to find.'), path: text('A file or folder to look in. Leave out for all of them.'), page: PAGE }, required: ['text'] },
    readOnly: true
  },
  {
    name: 'write_draft',
    description: 'Write the current section of the story. The author reads it in the conversation as you write. It replaces the draft in scenes/current.md. To correct a draft you have already written, use edit_file on scenes/current.md instead of sending it again.',
    input_schema: { type: 'object', properties: { text: text('The whole section, in Markdown.') }, required: ['text'] }
  },
  {
    name: 'edit_file',
    description: 'Replace exact text in the draft, a tracking note (state/), the roster, the index, or another document the author has opened (see permissions). old_text must appear exactly once. Changing a finished chapter asks the author first.',
    input_schema: { type: 'object', properties: { path: text('The file.'), old_text: text('The text as it stands.'), new_text: text('What to put in its place.') }, required: ['path', 'old_text', 'new_text'] }
  },
  {
    name: 'write_file',
    description: 'Write a whole tracking note (state/), the roster, the index, or another document the author has opened (see permissions). For a small change use edit_file. The draft has its own tool, write_draft.',
    input_schema: { type: 'object', properties: { path: text('The file.'), content: text('Its whole new text.') }, required: ['path', 'content'] }
  },
  {
    name: 'permissions',
    description: 'What you may change in this story, as the author has set it: what is free, what asks them first, what can only be added to, and what is locked. With "path", what goes for that one file.',
    input_schema: { type: 'object', properties: { path: text('A file, relative to the story folder. Leave out for all the rules.') } },
    readOnly: true
  },
  {
    name: 'propose_changes',
    description:
      'Put finished changes to one or more files before the author together: edits, new files, new folders, other names. They see the exact differences, can leave single files out, and say yes once; then exactly those are made, all of them or none. Use it for changes that belong together, and for a file that needs the author\'s yes. Locked files and the draft can\'t be in it, and finished chapters only with "edit". Several edits to one file are shown as one change.',
    input_schema: {
      type: 'object',
      properties: {
        summary: text('What these changes are, in one short line for the author.'),
        changes: {
          type: 'array',
          description: 'The changes, in the order they are made.',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string', enum: ['edit', 'write', 'new_folder', 'rename'], description: 'edit: old_text becomes new_text. write: the whole file becomes "content". new_folder: an empty folder. rename: the file is called "to" from now on.' },
              path: text('The file or folder, relative to the story folder.'),
              old_text: text('For edit: the text as it stands. It must appear exactly once.'),
              new_text: text('For edit: what to put in its place.'),
              content: text('For write: the whole new text.'),
              to: text('For rename: the new name, as a path in the story folder.'),
              needs: { type: 'array', items: { type: 'string' }, description: "Paths of other files in this proposal that this one can't go without. If the author leaves one of those out, this one is left out too." }
            },
            required: ['kind', 'path']
          }
        }
      },
      required: ['summary', 'changes']
    }
  },
  {
    name: 'save_section',
    description: 'Add the draft to the end of a chapter, once it is finished. It is copied in for you. A chapter that does not exist yet is started.',
    input_schema: { type: 'object', properties: { chapter: text('The chapter\'s name, like "Chapter 01".') }, required: ['chapter'] }
  },
  {
    name: 'roll_dice',
    description: 'Leave something to chance, with a real roll that is kept in state/rolls.log. Give exactly one of percent, dice or pick.',
    input_schema: {
      type: 'object',
      properties: {
        percent: { type: 'integer', description: 'The chance out of 100: answers HIT or MISS.' },
        dice: text('Dice such as "d20" or "2d6".'),
        pick: { type: 'array', items: { type: 'string' }, description: 'Options, one of which is picked.' },
        reason: text('What the roll is for, in a few words.'),
        secret: { type: 'boolean', description: "True when the author shouldn't see this roll yet." }
      }
    }
  }
]

/** What a tool needs from the session it works for. */
export interface StoryHost {
  id: string
  folder: string
  entries: CodeEntry[]
  snapshots: { n: number; label: string; undone: boolean; after?: Record<string, string> }[]
  nextSnapshot(): number
  askSaves: boolean
  push(): void
  ask(request: Omit<CodePending, 'id'>): Promise<CodeResponse>
  /** The scene's place in the conversation, made when the model began to write it. */
  scene(callId: string): Extract<CodeEntry, { kind: 'scene' }>
}

type Result = { content: string; error?: boolean }
type ToolEntry = Extract<CodeEntry, { kind: 'tool' }>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const count = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`

export { storyWords }

const ASKED = "The author is asked before this file changes."
const ONLY_ADD = 'can only be added to: every line that is there has to stay as it is. Put new text before, between or after them.'
const AT_END = 'is changed only while the author completes a session, which they start themselves. Leave it as it is for now.'
const closed = (rel: string): string => `${rel} is locked. The author can open it under "What it may change". Give them the new text in your reply instead, or say what you would change.`
const RULES = "The model works by this file as if you had said it yourself. You will be asked to agree to it again."
const MOST_CHANGES = 60

/** A change keeps the line ends the file had. */
const likeBefore = (before: string | null, after: string): string => (before?.includes('\r\n') ? after.replace(/\r?\n/g, '\r\n') : after)
const lf = (s: string): string => s.replace(/\r\n/g, '\n')

const hash = (s: string): string => createHash('sha256').update(s).digest('hex')

/** One page of pieces that belong together, and what to say about the others. */
function paged(pieces: string[], between: string, size: number, page: unknown): { text: string; more: string } {
  const pages: string[] = []
  let at = ''
  for (let piece of pieces) {
    // One longer than a page goes on over the next ones.
    for (; piece.length > size; piece = piece.slice(size)) {
      if (at) pages.push(at)
      at = ''
      pages.push(piece.slice(0, size))
    }
    if (at && at.length + between.length + piece.length > size) {
      pages.push(at)
      at = ''
    }
    at = at ? at + between + piece : piece
  }
  if (at || !pages.length) pages.push(at)
  const n = Math.floor(Number(page)) || 1
  if (n < 1 || n > pages.length) throw new Error(`There ${pages.length === 1 ? 'is only 1 page' : `are only ${pages.length} pages`} of this.`)
  return { text: pages[n - 1], more: pages.length > 1 ? `\n\n[Page ${n} of ${pages.length}.${n < pages.length ? ` Ask again with "page": ${n + 1} for the next.` : ''}]` : '' }
}

const stamp = (): string => {
  const d = new Date()
  const two = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
}

/** The file a path means, and its name as the disk spells it. */
function at(folder: string, path: string): { full: string; rel: string } {
  const full = ws.inside(folder, path)
  return { full, rel: ws.shown(folder, full) }
}

async function read(full: string, rel: string): Promise<string> {
  if (secretFile(rel)) throw new Error(`${rel} looks like a file that holds keys, so it isn't read here.`)
  const info = await fs.stat(full).catch(() => null)
  if (!info) throw new Error(`There is no ${rel}. Use list_files to see what there is.`)
  if (info.isDirectory()) throw new Error(`${rel} is a folder; use list_files.`)
  if (!DOCUMENT.test(rel)) throw new Error(`${rel} isn't a document (.md or .txt), so it isn't read here.`)
  if (info.size > MAX_FILE) throw new Error(`${rel} is too big to read here.`)
  const raw = (await fs.readFile(full, 'utf8')).replace(/^﻿/, '')
  if (raw.includes('\u0000')) throw new Error(`${rel} isn't a text file.`)
  return raw
}

const clean = (s: string): string => (hiddenCharacters(s) ? `${HIDDEN_NOTE}\n${stripHidden(s)}` : s)

/** The documents under a path: no links, nothing hidden, no copies of older chapters. */
async function documents(folder: string, rel: string): Promise<{ full: string; rel: string }[]> {
  const start = at(folder, rel || '.')
  const info = await fs.stat(start.full).catch(() => null)
  if (!info) throw new Error(`There is no ${start.rel}.`)
  if (info.isFile()) return [start]
  const out: { full: string; rel: string }[] = []
  const walk = async (dir: string): Promise<void> => {
    for (const e of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= 2000 || e.isSymbolicLink() || e.name.startsWith('.')) continue
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && ws.shown(folder, full).toLowerCase() !== 'backups') await walk(full)
      } else if (DOCUMENT.test(e.name)) out.push({ full, rel: ws.shown(folder, full) })
    }
  }
  await walk(start.full)
  return out
}

const folders = new Map<string, Promise<unknown>>()

/**
 * One change at a time for a story, however many sessions are open on it. What a change was worked
 * out from is looked at again in here, so two of them never write over each other.
 */
export function inTurn<T>(folder: string, work: () => Promise<T>): Promise<T> {
  const key = ws.real(folder).toLowerCase()
  const next = (folders.get(key) ?? Promise.resolve()).then(work)
  const done = next.catch(() => undefined)
  folders.set(key, done)
  void done.then(() => folders.get(key) === done && folders.delete(key))
  return next
}

/** Which session's section is in a story's draft, as far as Tasogare put it there. */
const drafts = new Map<string, { session: string; hash: string }>()

const changes = new Map<string, Promise<unknown>>()

/** One call at a time for a session: two edits to a file can't cross, and only one thing asks you at once. */
export function runStoryTool(host: StoryHost, call: { id: string; name: string; input: Record<string, unknown> }): Promise<Result> {
  const next = (changes.get(host.id) ?? Promise.resolve()).then(() => run(host, call))
  changes.set(host.id, next)
  void next.finally(() => {
    if (changes.get(host.id) === next) changes.delete(host.id)
  })
  return next
}

async function run(host: StoryHost, call: { id: string; name: string; input: Record<string, unknown> }): Promise<Result> {
  const i = call.input
  const entry: ToolEntry = { kind: 'tool', id: call.id, tool: call.name, title: call.name, status: 'running' }
  const show = (title: string): void => {
    entry.title = stripHidden(title)
    host.entries.push(entry)
    host.push()
  }
  const end = (content: string, status: ToolEntry['status'] = 'done'): Result => {
    entry.status = status
    host.push()
    return { content, ...(status === 'error' ? { error: true } : {}) }
  }
  /** Asks when it has to; says what to tell the model when the answer is no. */
  const approve = async (must: boolean, request: Omit<CodePending, 'id'>): Promise<string | null> => {
    if (!must && !host.askSaves) return null
    const r = await host.ask(request)
    if (r.approve) {
      if (r.always && !must) host.askSaves = false
      return null
    }
    return `The author said no.${r.text ? ` They said: ${r.text}` : ''}`
  }
  /** Writes one file, snapshotted first. */
  const write = async (rel: string, content: string, label: string): Promise<number> => {
    const n = host.nextSnapshot()
    await ws.snapshot(host.id, n, host, [rel])
    await ws.writeWhole(host.folder, rel, content)
    host.snapshots.push({ n, label, undone: false, after: { [rel]: hash(content) } })
    entry.snapshot = n
    return n
  }
  /** What a file holds now; null when there is none. */
  const now = async (full: string, rel: string): Promise<string | null> => (existsSync(full) ? read(full, rel) : null)
  const key = ws.real(host.folder).toLowerCase()
  /** Stops a change that was worked out from a text that is no longer there. */
  const same = async (full: string, rel: string, was: string | null): Promise<void> => {
    if ((await now(full, rel)) !== was) throw new Error(`${sealedFile(rel) ? 'The secret notes' : rel} changed while this was being decided, so nothing was written. Read it again and make your change to what is there now.`)
  }

  try {
    const path = str(i.path).trim()
    if (stripHidden(path) !== path) throw new Error('That path holds invisible characters. Use the name in plain characters.')
    switch (call.name) {
      case 'list_files': {
        show(path ? `Looked in ${path}` : 'Looked through the folder')
        const found = await documents(host.folder, path)
        return end(found.map((f) => clean(f.rel)).join('\n') || 'Nothing here yet.')
      }

      case 'read_file': {
        const { full, rel } = at(host.folder, path)
        const section = str(i.section).trim()
        const name = basename(rel, extname(rel))
        show(sealedFile(rel) ? 'Read the secret notes' : section ? `Read ${name}: ${section}` : `Read ${name}`)
        const raw = await read(full, rel)
        if (!section && raw.length <= MAX_WHOLE) return end(clean(raw.trim()) || '(empty)')
        const all = docSections(raw)
        const lines = all.map((s) => `${'  '.repeat(s.level - 1)}${s.heading}`).join('\n')
        const headings = lines.length > 12_000 ? `${lines.slice(0, 12_000)}\n[More than fit here. Use list_headings for all of them.]` : lines
        if (!section) {
          if (!all.length || i.page !== undefined) {
            const { text, more } = paged(raw.trim().split(/\n{2,}/), '\n\n', MAX_WHOLE, i.page)
            return end(clean(text) + more)
          }
          return end(`${rel} is long (${count(raw.length, 'character')}). Read the parts you need with "section". Its headings:\n\n${clean(headings)}`)
        }
        const hits = findSections(all, section)
        if (!hits.length) {
          entry.output = 'No such heading.'
          return end(`${rel} has no heading "${section}". ${all.length ? `Its headings:\n\n${clean(headings)}` : 'It has no headings at all; read it whole or search it.'}`, 'error')
        }
        const body = hits.map((s) => (s.under.length ? `[${s.under.join(' › ')}]\n${s.text}` : s.text)).join('\n\n')
        const { text, more } = paged(body.split(/\n{2,}/), '\n\n', MAX_WHOLE, i.page)
        return end(clean(text) + more)
      }

      case 'list_headings': {
        const { full, rel } = at(host.folder, path)
        const section = str(i.section).trim()
        show(sealedFile(rel) ? 'Read the secret notes' : `Read the headings of ${basename(rel, extname(rel))}`)
        const all = docSections(await read(full, rel))
        if (!all.length) return end(`${rel} has no headings.`)
        const under = section ? findSections(all, section).map(pathOf) : null
        if (under && !under.length) return end(`${rel} has no heading "${section}".`, 'error')
        const wanted = under ? all.filter((s) => under.some((p) => pathOf(s) === p || pathOf(s).startsWith(`${p} › `))) : all
        const { text, more } = paged(
          wanted.map((s) => `${pathOf(s)} (${count(storyWords(s.text), 'word')})`),
          '\n',
          MAX_FOUND,
          i.page
        )
        return end(clean(text) + more)
      }

      case 'search_files': {
        const want = str(i.text).trim()
        if (!want) throw new Error('Give the words to look for.')
        show(`Searched for "${want.slice(0, 80)}"`)
        const needle = want.toLowerCase()
        const found: string[] = []
        let more = 0
        for (const doc of await documents(host.folder, path)) {
          if (secretFile(doc.rel) || doc.rel.toLowerCase() === 'state/rolls.log') continue
          const raw = await read(doc.full, doc.rel).catch(() => '')
          if (!raw.toLowerCase().includes(needle)) continue
          const trail: string[] = []
          for (const line of raw.replace(/\r\n/g, '\n').split('\n')) {
            const head = headingOf(line)
            if (head) {
              trail.length = Math.min(trail.length, head.level - 1)
              trail[head.level - 1] = head.text.replace(/[*_`]/g, '')
            }
            const where = line.toLowerCase().indexOf(needle)
            if (where < 0) continue
            // Long paragraphs keep the part around the words.
            const from = line.length <= MAX_PASSAGE ? 0 : Math.max(0, Math.min(where - MAX_PASSAGE / 2, line.length - MAX_PASSAGE))
            const passage = `${from ? '…' : ''}${line.slice(from, from + MAX_PASSAGE).trim()}${from + MAX_PASSAGE < line.length ? '…' : ''}`
            const item = `${doc.rel}${trail.filter(Boolean).length ? ` › ${trail.filter(Boolean).join(' › ')}` : ''}\n${passage}`
            if (found.length < MOST_FOUND) found.push(item)
            else more++
          }
        }
        entry.title += found.length ? ` · ${count(found.length + more, 'passage')}` : ' · nothing found'
        if (!found.length) return end(`"${want}" isn't in ${path || 'the folder'}.`)
        const part = paged(found, '\n\n', MAX_FOUND, i.page)
        return end(`${clean(part.text)}${part.more}${more ? `\n[${count(more, 'more passage')} beyond these pages. Look in one file, or for more exact words.]` : ''}`)
      }

      case 'write_draft': {
        const body = str(i.text).trim()
        const scene = host.scene(call.id)
        if (!body) {
          host.entries.splice(host.entries.indexOf(scene), 1)
          throw new Error('The draft was empty. Send the section in "text".')
        }
        scene.text = stripHidden(body)
        scene.status = 'draft'
        host.push()
        const no = await approve(false, { kind: 'write', title: 'Keep this draft', path: DRAFT })
        if (no) {
          scene.status = 'declined'
          host.push()
          return { content: `${no} The draft wasn't kept.` }
        }
        // A link in its place (a folder can come with one) would make this write a chapter.
        if (at(host.folder, DRAFT).rel.toLowerCase() !== DRAFT) throw new Error(`${DRAFT} leads somewhere else in the folder, so the draft wasn't written. Ask the author to look at it.`)
        await inTurn(host.folder, async () => {
          const full = at(host.folder, DRAFT).full
          const was = await now(full, DRAFT)
          // Another session's section, or one you wrote in yourself, that is in no chapter yet is kept.
          const last = drafts.get(key)
          if (was?.trim() && (last ? last.session !== host.id || last.hash !== hash(was) : false) && !(await inChapters(host.folder, was))) await copyTo(host.folder, full, 'backups')
          const n = host.nextSnapshot()
          const content = `${scene.text}\n`
          await ws.snapshot(host.id, n, host, [DRAFT])
          await ws.writeWhole(host.folder, DRAFT, content)
          host.snapshots.push({ n, label: 'the draft', undone: false, after: { [DRAFT]: hash(content) } })
          scene.snapshot = n
          drafts.set(key, { session: host.id, hash: hash(content) })
        })
        host.push()
        return { content: `The draft is in ${DRAFT} (${count(storyWords(scene.text), 'word')}), and the author has read along. Check it against your rules; fix what needs it with edit_file, then save_section.` }
      }

      case 'edit_file':
      case 'write_file': {
        const { full, rel } = at(host.folder, path)
        const area = storyArea(rel)
        const sealed = sealedFile(rel)
        const name = sealed ? 'the secret notes' : rel
        const whole = call.name === 'write_file'
        show(whole ? `Write ${name}` : `Edit ${name}`)
        if (whole && area === 'draft') return end('Use write_draft for the draft, so the author can read it as you write.', 'error')
        if (whole && area === 'chapters') return end('A chapter is never written over. Add to it with save_section; correct a line in it with edit_file.', 'error')
        const level: StoryLevel = area === 'draft' || area === 'chapters' || sealed ? 'open' : levelOf(rel, storySettings(host.folder).permissions)
        if (level === 'locked') return end(closed(rel), 'error')
        if (level === 'end') return end(`${rel} ${AT_END}`, 'error')
        const before = await now(full, rel)
        if (before === null && !whole) throw new Error(`There is no ${rel} yet. Use write_file to start it.`)
        const after = whole ? str(i.content) : ws.applyEdit(before!.replace(/\r\n/g, '\n'), str(i.old_text).replace(/\r\n/g, '\n'), str(i.new_text), false)
        if (stripHidden(after) !== after && hiddenCharacters(after) > hiddenCharacters(before ?? '')) throw new Error('That text holds invisible characters. Send it in plain characters.')
        if (level === 'add' && !onlyAdds(lf(before ?? ''), lf(after))) return end(`${rel} ${ONLY_ADD}`, 'error')
        const diff = sealed ? undefined : lineDiff(lf(before ?? ''), lf(after))
        entry.diff = diff
        const must = area === 'chapters' || level === 'ask' || (level === 'small' && !smallChange(lf(before ?? ''), lf(after)))
        const no = await approve(must, {
          kind: before === null ? 'write' : 'edit',
          title: `Change ${name}`,
          path: name,
          diff,
          ...(area === 'chapters' ? { risk: 'it changes a chapter that is already finished' } : ruleFile(rel) ? { risk: 'the model works by this file as if you had said it yourself, and you will be asked to agree to it again' } : must ? { once: true, note: level === 'small' ? 'Small changes to this file go through by themselves. This one is larger.' : ASKED } : {}),
          ...(sealed ? { note: 'What it says is kept from you, so the story can still surprise you.' } : {})
        })
        if (no) return end(no, 'declined')
        await inTurn(host.folder, async () => {
          await same(full, rel, before)
          // A chapter, and any document that isn't one of the model's own notes, is also copied in the folder itself.
          if (before !== null && (area === 'chapters' || area === 'locked')) await copyTo(host.folder, full, 'backups')
          // The day's secret notes are kept when new ones take their place.
          if (sealed && whole && before && before.trim().length > 200 && !rel.toLowerCase().startsWith('state/archive/')) await copyTo(host.folder, full, 'state/archive')
          await write(rel, likeBefore(before, after), sealed ? 'the secret notes' : rel)
          if (area === 'draft') drafts.set(key, { session: host.id, hash: hash(likeBefore(before, after)) })
        })
        if (area === 'draft') {
          // The scene on the page is the draft as it stands.
          const scene = host.entries.filter((e) => e.kind === 'scene' && e.status === 'draft').at(-1) as Extract<CodeEntry, { kind: 'scene' }> | undefined
          if (scene) scene.text = stripHidden(after.trim())
        }
        entry.title = `${before === null ? 'Started' : whole ? 'Updated' : 'Edited'} ${name}`
        return end(`${before === null ? 'Started' : 'Changed'} ${rel}.`)
      }

      case 'permissions': {
        if (!path) {
          show('Looked up what it may change')
          return end(permissionsText(host.folder))
        }
        const { rel } = at(host.folder, path)
        show(sealedFile(rel) ? 'Looked up what it may change' : `Looked up what it may change in ${rel}`)
        const area = storyArea(rel)
        if (area === 'draft') return end(`${rel}: the draft. Write it with write_draft, correct it with edit_file.`)
        if (area === 'chapters') return end(`${rel}: save_section adds to the end. The author is asked before anything already in it changes.`)
        return end(`${rel}: ${levelOf(rel, storySettings(host.folder).permissions)}. ${permissionsText(host.folder)}`)
      }

      case 'propose_changes': {
        const summary = stripHidden(str(i.summary)).replace(/\s+/g, ' ').trim().slice(0, 200) || 'Changes to the story'
        show(summary)
        const items = await proposed(host, Array.isArray(i.changes) ? i.changes : [])
        const changes = items.map((x): CodeChange => ({
          id: x.id,
          kind: x.folder ? 'folder' : x.from !== x.to ? 'rename' : x.before === null ? 'write' : 'edit',
          path: x.from,
          ...(x.from !== x.to ? { to: x.to } : {}),
          ...(x.folder || x.before === x.after ? {} : { diff: lineDiff(lf(x.before ?? ''), lf(x.after)) }),
          needs: x.needs,
          ...(x.note ? { note: x.note } : {})
        }))
        const r = await host.ask({ kind: 'changes', title: summary, changes, once: true })
        if (!r.approve) return end(`The author said no, so nothing was changed.${r.text ? ` They said: ${r.text}` : ''}`, 'declined')
        const yes = new Set(r.chosen ?? changes.map((c) => c.id))
        const left = changesLeft(changes, new Set(changes.map((c) => c.id).filter((id) => !yes.has(id))))
        const chosen = items.filter((x) => left.has(x.id))
        const out = items.filter((x) => !left.has(x.id))
        if (!chosen.length) return end('The author left every one of them out, so nothing was changed.', 'declined')
        entry.snapshot = await inTurn(host.folder, () => apply(host, chosen, summary))
        entry.diff = chosen.flatMap((x) => (x.folder ? [] : [{ kind: 'gap' as const, text: x.from === x.to ? x.to : `${x.from} → ${x.to}` }, ...(x.before === x.after ? [] : lineDiff(lf(x.before ?? ''), lf(x.after)))]))
        entry.title = `${summary} · ${count(chosen.length, 'change')}${out.length ? `, ${out.length} left out` : ''}`
        return end(
          [
            `The author said yes, and this was done:\n${chosen.map((x) => `- ${x.from === x.to ? x.to : `${x.from}, now ${x.to}`}`).join('\n')}`,
            ...(out.length ? [`Left out by the author, and not changed:\n${out.map((x) => `- ${x.from}${yes.has(x.id) ? ' (it needs one that was left out)' : ''}`).join('\n')}`] : []),
            ...(chosen.some((x) => ruleFile(x.to)) ? ['The rules changed. This conversation goes by the ones it began with until the author takes up the new ones.'] : [])
          ].join('\n\n')
        )
      }

      case 'save_section': {
        const name = str(i.chapter).trim().replace(/\.md$/i, '')
        show(`Add to ${name || 'a chapter'}`)
        if (!name || /[<>:"/\\|?*\u0000-\u001f]/.test(name) || /^\.|[. ]$/.test(name) || stripHidden(name) !== name) throw new Error('Give the chapter a plain name, like "Chapter 01".')
        const { full, rel } = at(host.folder, `chapters/${name}.md`)
        if (storyArea(rel) !== 'chapters') throw new Error('Give the chapter a plain name, like "Chapter 01".')
        const held = await read(at(host.folder, DRAFT).full, DRAFT).catch(() => '')
        const draft = held.replace(/\r\n/g, '\n').trim()
        if (!draft) throw new Error('There is no draft to save. Write one with write_draft first.')
        const last = drafts.get(key)
        if (last && last.session !== host.id && last.hash === hash(held)) throw new Error('The draft was written by another session on this story since, so it is not yours to save. Send your section again with write_draft, then save it.')
        const stood = await now(full, rel)
        const before = (stood ?? '').replace(/\r\n/g, '\n').trimEnd()
        if (before === draft || before.endsWith(BREAK + draft)) return end(`Already saved: this section is the end of ${name}.`)
        const no = await approve(false, { kind: before ? 'edit' : 'write', title: `Add to ${name}`, path: rel, note: `The draft above (${count(storyWords(draft), 'word')}) goes at the end.` })
        if (no) return end(no, 'declined')
        await inTurn(host.folder, async () => {
          await same(full, rel, stood)
          await same(at(host.folder, DRAFT).full, DRAFT, held)
          if (before) await copyTo(host.folder, full, 'backups')
          await write(rel, `${before ? before + BREAK : ''}${draft}\n`, `${name}, the new section`)
        })
        const scene = host.entries.filter((e) => e.kind === 'scene' && e.status === 'draft').at(-1) as Extract<CodeEntry, { kind: 'scene' }> | undefined
        if (scene) {
          scene.status = 'saved'
          scene.chapter = name
        }
        entry.title = `${before ? 'Added to' : 'Started'} ${name}`
        return end(`Added ${count(storyWords(draft), 'word')} to ${rel}.`)
      }

      case 'roll_dice': {
        const reason = stripHidden(str(i.reason)).replace(/\s+/g, ' ').trim().slice(0, 120)
        const pick = Array.isArray(i.pick) ? i.pick.map((x) => stripHidden(String(x)).replace(/\s+/g, ' ').trim().slice(0, 200)).filter(Boolean).slice(0, 50) : []
        const dice = str(i.dice).trim().toLowerCase()
        let said: string
        let title: string
        if (pick.length) {
          const chosen = pick[randomInt(pick.length)]
          said = `PICK -> ${chosen}  (from ${pick.join(', ')})`
          title = `Picked ${chosen}`
        } else if (dice) {
          const m = /^(\d{0,2})d(\d{1,4})$/.exec(dice)
          const n = m ? Number(m[1] || 1) : 0
          const sides = m ? Number(m[2]) : 0
          if (!n || sides < 2) throw new Error('Dice look like "d20" or "2d6".')
          const rolls = Array.from({ length: n }, () => randomInt(1, sides + 1))
          const total = rolls.reduce((a, b) => a + b, 0)
          said = `${dice}: [${rolls.join(', ')}] total ${total}`
          title = `Rolled ${dice}: ${total}`
        } else {
          const chance = Number(i.percent)
          if (i.percent === undefined || !Number.isFinite(chance) || chance < 0 || chance > 100) throw new Error('Give a percent from 0 to 100, dice, or options to pick from.')
          const r = randomInt(1, 101)
          said = `${r <= chance ? 'HIT' : 'MISS'}  (rolled ${r} vs ${Math.round(chance)}%)`
          title = `Rolled ${Math.round(chance)}%: ${r <= chance ? 'yes' : 'no'}`
        }
        show(i.secret === true ? 'Rolled in secret' : `${title}${reason ? ` · ${reason}` : ''}`)
        const logFile = at(host.folder, ROLLS)
        await fs.mkdir(join(logFile.full, '..'), { recursive: true })
        // Only the log itself, never a link or a second name for another file, and never without end.
        const was = await fs.lstat(logFile.full).catch(() => null)
        if (logFile.rel.toLowerCase() !== ROLLS || was?.isSymbolicLink() || (was && !was.isFile())) throw new Error(`${ROLLS} leads somewhere else in the folder, so the roll wasn't kept. Ask the author to look at it.`)
        if (was) await ws.ownFile(host.folder, ROLLS)
        if (was && was.size > 2_000_000) await fs.rename(logFile.full, `${logFile.full}.old`).catch(() => undefined)
        await fs.appendFile(logFile.full, `${stamp().replace(/(\d\d)(\d\d)\d\d$/, '$1:$2')}  ${said}${reason ? `  [${reason}]` : ''}\n`, 'utf8')
        return end(said)
      }

      default:
        throw new Error(`There is no tool called ${stripHidden(call.name)}.`)
    }
  } catch (err) {
    if (!host.entries.includes(entry)) host.entries.push(entry)
    entry.output = err instanceof Error ? err.message : String(err)
    return end(entry.output, 'error')
  }
}

/** A file or folder as a proposal would leave it. */
interface Proposed {
  id: string
  folder: boolean
  /** Its name now, and the one it is to have. */
  from: string
  to: string
  /** Its text, exactly as it is on the disk; null when there is none yet. */
  before: string | null
  after: string
  needs: string[]
  note?: string
}

/** Whether a new folder can be here: nothing is, or an empty one, such as an undone proposal leaves. */
const roomFor = async (full: string): Promise<boolean> => !existsSync(full) || (await fs.readdir(full).catch(() => ['a file'])).length === 0

/** What a proposal's changes come to, one for each file, with everything that can be refused refused. */
async function proposed(host: StoryHost, list: unknown[]): Promise<Proposed[]> {
  if (!list.length) throw new Error('There are no changes in it. Give at least one in "changes".')
  if (list.length > MOST_CHANGES) throw new Error(`That is too much to look through at once. Send at most ${MOST_CHANGES} changes.`)
  const { permissions } = storySettings(host.folder)
  const items: Proposed[] = []
  const wants: [Proposed, string[]][] = []
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
  const allowed = (rel: string): void => {
    if (secretFile(rel)) throw new Error(`${rel} looks like a file that holds keys, so it can't be changed here.`)
    if (sealedFile(rel)) throw new Error('The secret notes are not shown to the author, so they are not put to them in a proposal. Change them with edit_file or write_file.')
    const area = storyArea(rel)
    if (area === 'draft') throw new Error('The draft has its own tools: write_draft and edit_file.')
    if (area === 'chapters') return
    if (!levelsFor(rel)) throw new Error(`${rel} can't be changed here: only .md and .txt documents, outside backups/ and hidden folders.`)
    const level = levelOf(rel, permissions)
    if (level === 'locked') throw new Error(closed(rel))
    if (level === 'end') throw new Error(`${rel} ${AT_END}`)
  }
  for (const [n, raw] of list.entries()) {
    const c = (raw ?? {}) as Record<string, unknown>
    const where = `Change ${n + 1}: `
    try {
      const path = str(c.path).trim()
      if (!path) throw new Error('it has no path.')
      const to = str(c.to).trim()
      if (stripHidden(path + to) !== path + to) throw new Error('its path holds invisible characters. Use the name in plain characters.')
      const { full, rel } = at(host.folder, path)
      let item = items.find((x) => same(x.to, rel))
      if (c.kind === 'new_folder') {
        if (rel === '.') throw new Error('give the new folder a name.')
        allowed(`${rel}/a.md`)
        if (storyArea(`${rel}/a.md`) === 'chapters') throw new Error('chapters are kept in chapters/ itself.')
        if (item || !(await roomFor(full))) throw new Error(`there is already a ${rel}.`)
        item = { id: String(items.length + 1), folder: true, from: rel, to: rel, before: null, after: '', needs: [] }
        items.push(item)
      } else {
        if (item?.folder) throw new Error(`${rel} is a folder.`)
        allowed(rel)
        if (!item) {
          if (items.some((x) => same(x.from, rel))) throw new Error(`${rel} has another name by then. Use the new one.`)
          const before = existsSync(full) ? await read(full, rel) : null
          if (before === null && c.kind !== 'write') throw new Error(`there is no ${rel}.`)
          item = { id: String(items.length + 1), folder: false, from: rel, to: rel, before, after: before ?? '', needs: [] }
          items.push(item)
        }
        const area = storyArea(rel)
        const stood = item.after
        if (c.kind === 'edit') item.after = likeBefore(item.before, ws.applyEdit(lf(item.after), lf(str(c.old_text)), lf(str(c.new_text)), false))
        else if (c.kind === 'write') {
          if (area === 'chapters') throw new Error('a chapter is never written over or started here. Add to it with save_section; correct a line in it with "edit".')
          item.after = likeBefore(item.before, str(c.content))
        } else if (c.kind === 'rename') {
          if (!to) throw new Error('give the new name in "to".')
          if (item.before === null) throw new Error(`${rel} is new, so give it the right name at once.`)
          const next = at(host.folder, to)
          if (area === 'chapters' || storyArea(next.rel) === 'chapters') throw new Error("chapters keep their names. The author can rename one in the folder.")
          if (ruleFile(rel) || ruleFile(next.rel)) throw new Error('the writing guide and the workflow keep their names.')
          allowed(next.rel)
          if (levelOf(rel, permissions) === 'add') throw new Error(`${rel} can only be added to, so it keeps its name.`)
          if (existsSync(next.full) || items.some((x) => same(x.to, next.rel))) throw new Error(`there is already a ${next.rel}, and nothing is written over.`)
          item.to = next.rel
        } else throw new Error('its kind is none of edit, write, new_folder and rename.')
        if (hiddenCharacters(item.after) > hiddenCharacters(stood)) throw new Error('its text holds invisible characters. Send it in plain characters.')
        if (item.after.length > MAX_FILE) throw new Error('its text is too long.')
      }
      wants.push([item, Array.isArray(c.needs) ? c.needs.map(String) : []])
    } catch (err) {
      throw new Error(`${where}${err instanceof Error ? err.message : String(err)} Nothing was put to the author.`)
    }
  }
  for (const item of items) {
    if (item.folder) continue
    if (item.before !== null && item.before === item.after && item.from === item.to) throw new Error(`${item.from} would stay as it is. Leave it out. Nothing was put to the author.`)
    if (item.before !== null && levelOf(item.from, permissions) === 'add' && !onlyAdds(lf(item.before), lf(item.after))) throw new Error(`${item.from} ${ONLY_ADD} Nothing was put to the author.`)
    if (ruleFile(item.to)) item.note = RULES
    else if (storyArea(item.to) === 'chapters') item.note = 'This changes a chapter that is already finished.'
  }
  for (const [item, needs] of wants)
    for (const name of needs) {
      const rel = at(host.folder, name).rel
      const other = items.find((x) => same(x.to, rel) || same(x.from, rel))
      if (!other) throw new Error(`${item.from} needs ${rel}, which is not in this proposal. Nothing was put to the author.`)
      if (other !== item && !item.needs.includes(other.id)) item.needs.push(other.id)
    }
  // What goes into a new folder goes with it.
  for (const folder of items.filter((x) => x.folder)) for (const x of items) if (x !== folder && x.to.toLowerCase().startsWith(`${folder.to.toLowerCase()}/`) && !x.needs.includes(folder.id)) x.needs.push(folder.id)
  return items
}

/** Makes the changes you said yes to: all of them, or none. The number of their snapshot. */
async function apply(host: StoryHost, items: Proposed[], label: string): Promise<number> {
  const changed = (rel: string): Error => new Error(`${rel} changed while the author was looking at this, so nothing was changed. Read it again and make a new proposal.`)
  for (const x of items) {
    const { full, rel } = at(host.folder, x.from)
    if (rel !== x.from) throw changed(x.from)
    const there = x.folder ? !(await roomFor(full)) : existsSync(full)
    if (x.folder || x.before === null ? there : !there || (await read(full, rel)) !== x.before) throw changed(rel)
    if (x.to !== x.from && existsSync(at(host.folder, x.to).full)) throw changed(x.to)
  }
  const files = items.filter((x) => !x.folder)
  const paths = files.flatMap((x) => (x.from === x.to ? [x.to] : [x.to, x.from]))
  for (const x of files) if (x.before !== null && ['chapters', 'locked'].includes(storyArea(x.from))) await copyTo(host.folder, at(host.folder, x.from).full, 'backups')
  const n = host.nextSnapshot()
  await ws.snapshot(host.id, n, host, paths)
  const made: string[] = []
  try {
    for (const x of items.filter((y) => y.folder)) {
      const { full } = at(host.folder, x.to)
      if (await fs.mkdir(full, { recursive: true })) made.push(full)
    }
    for (const x of files) {
      await ws.writeWhole(host.folder, x.to, x.after)
      if (x.from !== x.to) await ws.place(host.folder, x.from, null)
    }
  } catch (err) {
    for (const f of await ws.snapshotFiles(host.id, n)) await ws.place(host.folder, f.path, f.backup).catch(() => undefined)
    // Only the folders this made, and only empty ones.
    for (const dir of made.reverse()) await fs.rmdir(dir).catch(() => undefined)
    throw new Error(`A file couldn't be written, so all of them are as they were. Ask the author to close it if it is open in another program. (${err instanceof Error ? err.message : String(err)})`)
  }
  host.snapshots.push({ n, label, undone: false, after: Object.fromEntries(files.map((x) => [x.to, hash(x.after)])) })
  return n
}

/** Whether a section is in one of the chapters already. */
async function inChapters(folder: string, section: string): Promise<boolean> {
  const want = section.replace(/\r\n/g, '\n').trim()
  for (const doc of await documents(folder, 'chapters').catch(() => [])) if ((await read(doc.full, doc.rel).catch(() => '')).replace(/\r\n/g, '\n').includes(want)) return true
  return false
}

/** Keeps a copy of a file in another folder of the story, named with the time. */
export async function copyTo(folder: string, full: string, where: string): Promise<void> {
  const ext = extname(full)
  const name = `${where}/${basename(full, ext)} ${stamp()}`
  let target = ws.inside(folder, name + ext)
  // Two in the same second are both kept.
  for (let n = 2; existsSync(target); n++) target = ws.inside(folder, `${name} ${n}${ext}`)
  await fs.mkdir(join(target, '..'), { recursive: true })
  await fs.copyFile(full, target)
}
