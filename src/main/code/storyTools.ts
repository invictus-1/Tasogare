import { randomInt } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { HIDDEN_NOTE, hiddenCharacters, lineDiff, secretFile, stripHidden, type CodeEntry, type CodePending, type CodeResponse } from '@shared/code'
import { docSections, findSections, headingOf, sealedFile, storyArea } from '@shared/story'
import type { ToolDef } from './llm'
import * as ws from './workspace'

// The only things a model can do in Story mode, whichever engine runs it. There is no command
// line, no web and no way to delete: text planted in a document has nothing to turn against you.
// Where a tool may write is decided here, from where the file really is, not by the instructions:
// the draft, the tracking notes, the roster and the index are open, a chapter only grows (changing
// what is already in one asks you, whatever the settings), and everything else is locked. Every
// change is snapshotted first, so it can be undone, and a chapter is also copied to backups/.

const MAX_WHOLE = 80_000
const MAX_FOUND = 40_000
const MAX_PASSAGE = 4_000
const MAX_FILE = 4 * 1024 * 1024
const DRAFT = 'scenes/current.md'
const ROLLS = 'state/rolls.log'
/** What a story is kept in. Programs, settings and files that hold keys are none of the model's business. */
const DOCUMENT = /\.(md|markdown|txt|log)$/i
const BREAK = '\n\n---\n\n'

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
      'Read a document. With "section", only the part under that heading comes back (every part with that heading, when there are several, such as one per character), which is what you usually want from a long file. Without it, a short file comes back whole and a long one as a list of its headings.',
    input_schema: { type: 'object', properties: { path: text('The file, relative to the story folder.'), section: text('A heading in the file, without the # signs.') }, required: ['path'] },
    readOnly: true
  },
  {
    name: 'search_files',
    description: 'Find words in the documents, chapters and notes. Returns whole passages with the headings they are under. Plain words, not a pattern; upper and lower case are the same.',
    input_schema: { type: 'object', properties: { text: text('The words to find.'), path: text('A file or folder to look in. Leave out for all of them.') }, required: ['text'] },
    readOnly: true
  },
  {
    name: 'write_draft',
    description: 'Write the current section of the story. The author reads it in the conversation as you write. It replaces the draft in scenes/current.md. To correct a draft you have already written, use edit_file on scenes/current.md instead of sending it again.',
    input_schema: { type: 'object', properties: { text: text('The whole section, in Markdown.') }, required: ['text'] }
  },
  {
    name: 'edit_file',
    description: 'Replace exact text in the draft, a tracking note (state/), the roster or the index. old_text must appear exactly once. Changing a finished chapter asks the author first.',
    input_schema: { type: 'object', properties: { path: text('The file.'), old_text: text('The text as it stands.'), new_text: text('What to put in its place.') }, required: ['path', 'old_text', 'new_text'] }
  },
  {
    name: 'write_file',
    description: 'Write a whole tracking note (state/), the roster or the index. For a small change use edit_file. The draft has its own tool, write_draft.',
    input_schema: { type: 'object', properties: { path: text('The file.'), content: text('Its whole new text.') }, required: ['path', 'content'] }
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
  snapshots: { n: number; label: string; undone: boolean }[]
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

/** Words in a text, with a character for a word in scripts that don't put spaces between them. */
export function storyWords(s: string): number {
  const dense = s.match(/[぀-ヿ㐀-鿿豈-﫿]/g)?.length ?? 0
  return dense + (s.replace(/[぀-ヿ㐀-鿿豈-﫿]/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu)?.length ?? 0)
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
    await ws.writeText(host.folder, rel, content)
    host.snapshots.push({ n, label, undone: false })
    entry.snapshot = n
    return n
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
        const headings = all.map((s) => `${'  '.repeat(s.level - 1)}${s.heading}`).join('\n').slice(0, 12_000)
        if (!section) {
          if (!all.length) return end(`${clean(raw.slice(0, MAX_WHOLE))}\n\n[The file goes on; it has no headings. Use search_files to find the rest.]`)
          return end(`${rel} is long (${count(raw.length, 'character')}). Read the parts you need with "section". Its headings:\n\n${clean(headings)}`)
        }
        const hits = findSections(all, section)
        if (!hits.length) {
          entry.output = 'No such heading.'
          return end(`${rel} has no heading "${section}". ${all.length ? `Its headings:\n\n${clean(headings)}` : 'It has no headings at all; read it whole or search it.'}`, 'error')
        }
        const body = hits.map((s) => (s.under.length ? `[${s.under.join(' › ')}]\n${s.text}` : s.text)).join('\n\n')
        if (body.length > MAX_WHOLE)
          return end(`${clean(body.slice(0, MAX_WHOLE))}\n\n[Cut here: this part goes on for ${count(body.length - MAX_WHOLE, 'more character')}. Ask for one of the headings inside it.]`)
        return end(clean(body))
      }

      case 'search_files': {
        const want = str(i.text).trim()
        if (!want) throw new Error('Give the words to look for.')
        show(`Searched for "${want.slice(0, 80)}"`)
        const needle = want.toLowerCase()
        const found: string[] = []
        let size = 0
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
            if (size + item.length > MAX_FOUND) more++
            else {
              size += item.length
              found.push(item)
            }
          }
        }
        entry.title += found.length ? ` · ${count(found.length + more, 'passage')}` : ' · nothing found'
        return end(found.length ? `${clean(found.join('\n\n'))}${more ? `\n\n[${count(more, 'more passage')} not shown. Look in one file, or for more exact words.]` : ''}` : `"${want}" isn't in ${path || 'the folder'}.`)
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
        const n = host.nextSnapshot()
        await ws.snapshot(host.id, n, host, [DRAFT])
        await ws.writeText(host.folder, DRAFT, `${scene.text}\n`)
        host.snapshots.push({ n, label: 'the draft', undone: false })
        scene.snapshot = n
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
        if (area === 'locked') return end(`${rel} is locked here: only the draft, state/, roster.md, index.md and chapters can be changed. Give the author the new text in your reply instead.`, 'error')
        if (whole && area === 'draft') return end('Use write_draft for the draft, so the author can read it as you write.', 'error')
        if (whole && area === 'chapters') return end('A chapter is never written over. Add to it with save_section; correct a line in it with edit_file.', 'error')
        const before = existsSync(full) ? await read(full, rel) : null
        if (before === null && !whole) throw new Error(`There is no ${rel} yet. Use write_file to start it.`)
        const after = whole ? str(i.content) : ws.applyEdit(before!.replace(/\r\n/g, '\n'), str(i.old_text).replace(/\r\n/g, '\n'), str(i.new_text), false)
        if (stripHidden(after) !== after && hiddenCharacters(after) > hiddenCharacters(before ?? '')) throw new Error('That text holds invisible characters. Send it in plain characters.')
        const diff = sealed ? undefined : lineDiff(before ?? '', after)
        entry.diff = diff
        const no = await approve(area === 'chapters', {
          kind: before === null ? 'write' : 'edit',
          title: `Change ${name}`,
          path: name,
          diff,
          ...(area === 'chapters' ? { risk: 'it changes a chapter that is already finished' } : {}),
          ...(sealed ? { note: 'What it says is kept from you, so the story can still surprise you.' } : {})
        })
        if (no) return end(no, 'declined')
        if (area === 'chapters') await copyTo(host.folder, full, 'backups')
        // The day's secret notes are kept when new ones take their place.
        if (sealed && whole && before && before.trim().length > 200 && !rel.toLowerCase().startsWith('state/archive/')) await copyTo(host.folder, full, 'state/archive')
        await write(rel, after, sealed ? 'the secret notes' : rel)
        if (area === 'draft') {
          // The scene on the page is the draft as it stands.
          const scene = host.entries.filter((e) => e.kind === 'scene' && e.status === 'draft').at(-1) as Extract<CodeEntry, { kind: 'scene' }> | undefined
          if (scene) scene.text = stripHidden(after.trim())
        }
        entry.title = `${before === null ? 'Started' : whole ? 'Updated' : 'Edited'} ${name}`
        return end(`${before === null ? 'Started' : 'Changed'} ${rel}.`)
      }

      case 'save_section': {
        const name = str(i.chapter).trim().replace(/\.md$/i, '')
        show(`Add to ${name || 'a chapter'}`)
        if (!name || /[<>:"/\\|?*\u0000-\u001f]/.test(name) || /^\.|[. ]$/.test(name) || stripHidden(name) !== name) throw new Error('Give the chapter a plain name, like "Chapter 01".')
        const { full, rel } = at(host.folder, `chapters/${name}.md`)
        if (storyArea(rel) !== 'chapters') throw new Error('Give the chapter a plain name, like "Chapter 01".')
        const draft = (await read(at(host.folder, DRAFT).full, DRAFT).catch(() => '')).replace(/\r\n/g, '\n').trim()
        if (!draft) throw new Error('There is no draft to save. Write one with write_draft first.')
        const before = existsSync(full) ? (await read(full, rel)).replace(/\r\n/g, '\n').trimEnd() : ''
        if (before === draft || before.endsWith(BREAK + draft)) return end(`Already saved: this section is the end of ${name}.`)
        const no = await approve(false, { kind: before ? 'edit' : 'write', title: `Add to ${name}`, path: rel, note: `The draft above (${count(storyWords(draft), 'word')}) goes at the end.` })
        if (no) return end(no, 'declined')
        if (before) await copyTo(host.folder, full, 'backups')
        await write(rel, `${before ? before + BREAK : ''}${draft}\n`, `${name}, the new section`)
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
