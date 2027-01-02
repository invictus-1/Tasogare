import { createHash, randomInt } from 'node:crypto'
import { constants, existsSync, promises as fs } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { changesLeft, checkpointLeft, HIDDEN_NOTE, hiddenCharacters, lineDiff, secretFile, stripHidden, type CodeChange, type CodeEntry, type CodePending, type CodeResponse } from '@shared/code'
import { arcFile, COMPLETE_FILE, docSections, findSections, headingOf, inArcs, levelOf, levelsFor, NOW, onlyAdds, pathOf, permissionsOf, READ_MANY, reviewOf, ruleFile, sealedFile, smallChange, storyArea, type StoryLevel } from '@shared/story'
import { goOnFrom, NOT_RUN } from './between'
import type { ToolDef } from './llm'
import { chaptersOf, permissionsText, storySettings, storyWords } from './storyFolder'
import { agreeToChanges, alsoCounts, arcFits, arcMissing, arcOn, arcVersion, arcVersions, arcView, yesAgrees } from './storyArcs'
import { archiveTexts, chapterDone, chapterNote, goneLines, inArchive, isMemory, LEDGER, ledgerAt, ledgerWith, numbered, runs, twice, unarchived } from './storyMemory'
import { OPEN, openOf, openWith } from './storyOpen'
import { act } from './storyCast'
import { mustReview, review, type ReviewHost } from './storyReview'
import { inEnglish, key, list as listed, sentences, t, tn } from '@shared/words'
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
const MOST_NOW = 6_000
const DRAFT = 'scenes/current.md'
const ROLLS = 'state/rolls.log'
/** What a story is kept in. Programs, settings and files that hold keys are none of the model's business. */
const DOCUMENT = /\.(md|markdown|txt|log)$/i
import { failedStep, restoreStep } from './restoreReview'

const BREAK = '\n\n---\n\n'

const PAGE = { type: 'integer', description: 'For an answer that came in pages: which one. The first when left out.' }

const text = (description: string): { type: string; description: string } => ({ type: 'string', description })

export const STORY_TOOLS: (ToolDef & { readOnly?: boolean })[] = [
  {
    name: 'consult_story_agent',
    description: 'Consult a custom agent the author set to When needed, by exact name, once per turn. It receives this exchange, the draft as it stands, the files the author chose for it and its own tracker, and answers with notes for you, or that it has nothing to add, and its tracker.',
    input_schema: { type: 'object', properties: { name: text('The exact name supplied by the author') }, required: ['name'], additionalProperties: false }
  },
  {
    name: 'suggest_arc_end',
    description: 'Ask the author whether to end the active arc once its ending is reached. This only proposes an ending. It changes neither files nor rules.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false }
  },
  {
    name: 'propose_story_agent',
    description: 'When the author asks for a custom agent, talk it through with them first. Once you agree on it, call this with the finished agent. The author sees it on a card after your reply and adds it with one click or edits it first; nothing exists or runs until then. Use it only when the author asked for an agent.',
    input_schema: {
      type: 'object',
      properties: {
        name: text('A short name, one line, up to 60 characters.'),
        job: text('Its instructions: what to keep track of, how to lay out the tracker, and what counts as evidence. Up to 2400 characters. It sees only its tracker and the latest exchange, with no files or tools.'),
        when: { type: 'string', enum: ['manual', 'needed', 'every', 'off'], description: 'manual: only when the author runs it. needed: you may ask it once a turn. every: it updates after each reply. off: kept, not run. Each run is a request that can cost money.' },
        share: { type: 'boolean', description: 'For needed or every: whether you see its tracker at the start of each turn.' },
        tracker: text('What it starts with, if the author gave anything. Up to 6000 characters.')
      },
      required: ['name', 'job'],
      additionalProperties: false
    }
  },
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
    name: 'read_files',
    description:
      `Read several documents, or parts of them, in one call: up to ${READ_MANY}, each as read_file would give it. Use it when you already know what you need, rather than one read_file after another. Each comes under its own "=== path ===" line.`,
    input_schema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          maxItems: READ_MANY,
          items: { type: 'object', properties: { path: text('The file, relative to the story folder.'), section: text('A heading in it, as for read_file. Leave out for the whole file.') }, required: ['path'] }
        }
      },
      required: ['files']
    },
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
    name: 'read_sections',
    description: "Read saved sections of the story by their numbers, word for word. Without numbers: all those saved since the story's memory was last brought up to date.",
    input_schema: { type: 'object', properties: { from: { type: 'integer', description: 'The first one.' }, to: { type: 'integer', description: 'The last one. The newest when left out.' }, page: PAGE } },
    readOnly: true
  },
  {
    name: 'write_draft',
    description: 'Write the current section of the story. The author reads it in the conversation as you write. It replaces the draft in scenes/current.md. To correct a draft you have already written, use edit_file on scenes/current.md instead of sending it again.',
    input_schema: { type: 'object', properties: { more: { type: 'boolean', description: 'Give it first, and only when a note says that you were cut off in the middle of this section: true when "text" is only the rest of it. Tasogare puts it after what is kept.' }, text: text('The whole section, in Markdown.') }, required: ['text'] }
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
    name: 'back_up',
    description: "Keep a copy of one document in backups/, with the date and time in its name. It only ever adds a copy: nothing in backups/ is changed, replaced or taken away. Works for locked documents and chapters too.",
    input_schema: { type: 'object', properties: { path: text('The document to copy, relative to the story folder.') }, required: ['path'] }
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
              needs: { type: 'array', items: { type: 'string' }, description: "Paths of other files in this proposal that this one can't go without. If the author leaves one of those out, this one is left out too." },
              sections: { type: 'array', items: { type: 'integer' }, description: 'While a session is completed: the numbers of the saved sections this change is about.' }
            },
            required: ['kind', 'path']
          }
        },
        checkpoint: { type: 'integer', description: "Only while a session is completed: the story's memory is up to date through this section once these changes are made. With an empty \"changes\" when there is nothing to remember." }
      },
      required: ['summary', 'changes']
    }
  },
  {
    name: 'save_section',
    description: 'Add the draft to the end of a chapter, once it is finished. It is copied in for you. A chapter that does not exist yet is started.',
    input_schema: {
      type: 'object',
      properties: {
        chapter: text('The chapter\'s name, like "Chapter 01".'),
        now: text("Give it every time. Where the story stands at the end of this section. Begin with these lines, each on its own and as the story tells it: \"Date:\", \"Time:\", \"Place:\", \"Present:\" (who is there) and \"Point of view:\". Then in a few more: what each is about to do or holds back, and what is still open. It takes the place of state/now.md. The author can read it, so leave out what you keep from them. What other tracking notes say needn't be repeated.")
      },
      // OpenCode refuses a call without something that is required, and a section must never be lost to that.
      required: ['chapter']
    }
  },
  {
    name: 'review_section',
    description:
      'Have an editorial reviewer read the draft before it is saved, once. It looks with fresh eyes for what contradicts the documents, the author\'s words or the section itself, and gives you its remarks; it changes nothing, and you decide what to correct. Only when a note says the author has turned this on. It is given the author\'s message, the guide, how the story stood before, the roster and what characters decided. You name the rest.',
    input_schema: {
      type: 'object',
      properties: {
        documents: {
          type: 'array',
          description: 'What else the section has to be held to: the profiles of those in it, and the parts of other documents that matter, such as a place or a rule of the world. Not your secret notes.',
          items: { type: 'object', properties: { path: text('The file.'), section: text('Only the part under this heading, or its path: "Wren › PAST".') }, required: ['path'] }
        }
      }
    },
    readOnly: true
  },
  {
    name: 'let_characters_act',
    description:
      "Let characters decide for themselves what they do and say, each with a mind of its own that has only their documents, what they remember, and what you tell them. Only when a note says the author has turned this on. They answer side by side, and you write the scene from what they decided. Everyone remembers what they did the last time, so documents need to be named only once.",
    input_schema: {
      type: 'object',
      properties: {
        scene: { type: 'string', enum: ['ordinary', 'involved', 'major'], description: 'How much goes on in the scene, which sets how many may act at once. Ordinary when left out.' },
        characters: {
          type: 'array',
          description: 'Who acts now.',
          items: {
            type: 'object',
            properties: {
              name: text('Their name, or a name for the group. The same each time.'),
              plays: { type: 'array', items: { type: 'string' }, description: 'For a group: everyone this one plays.' },
              documents: {
                type: 'array',
                description: 'What they are made of: their whole profile, and the parts of other documents that are about them. Not the chapters or your secret notes. An empty list for someone who has none.',
                items: { type: 'object', properties: { path: text('The file.'), section: text('Only the part under this heading, or its path: "Wren › PAST".') }, required: ['path'] }
              },
              situation: text('What is in front of them: where they are, what they see and hear, what was said to them, what they already know of it, and anything the author wants of them. Nothing they can\'t know.'),
              elapsed: text('How much time has passed in the story since they last acted.')
            },
            required: ['name', 'situation']
          }
        }
      },
      required: ['characters']
    }
  },
  {
    name: 'open_instructions',
    description:
      "Keep the list of what the author asked for that isn't in the story yet. Use it when a message asks for more than you write in one section, and after each section that wrote something on the list. Give everything that is left, in order: each event or wish as one item, in the author's own words and with every detail they gave. It takes the place of the list before; leave out what has been written, and give an empty list when nothing is left. The author sees it as a card with a Continue button, and it outlasts this conversation. So never put in it what they didn't ask for: no plans of yours, and nothing you keep from them.",
    input_schema: { type: 'object', properties: { open: { type: 'array', items: { type: 'string' }, description: 'What is still to be written, one item each, in order.' } }, required: ['open'] }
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
  snapshots: { n: number; label: string; undone: boolean; after?: Record<string, string>; quiet?: boolean; led?: boolean }[]
  consultAgent?(name: string): Promise<string>
  suggestEnd?(): boolean
  /** Checks an agent the writer proposes and keeps it for the card; returns its name. */
  proposeAgent?(input: Record<string, unknown>): string
  nextSnapshot(): number
  askSaves: boolean
  push(): void
  ask(request: Omit<CodePending, 'id'>): Promise<CodeResponse>
  /** The scene's place in the conversation, made when the model began to write it. */
  scene(callId: string): Extract<CodeEntry, { kind: 'scene' }>
  /** The list of what is still to be written, as the model just left it. */
  keptOpen(items: string[]): void
  /** While you complete a session: what you left out of it so far. */
  readonly completing?: { held: { path: string; sections: number[] }[]; done?: boolean }
  /** The author wrote something the model hasn't read yet, which it gets with this step or only after the reply (between.ts). */
  unseen?(): 'step' | 'reply' | null
  /** What is kept of a section that was cut off in the middle, until the rest is there. */
  cut?: string
  /** It was told that this isn't in the draft yet. */
  cutTold?: boolean
  /** You pressed Stop. */
  stopped?(): boolean
  /** What characters need to act for themselves, and the reviewer to read a section. */
  cast: ReviewHost
  /** The section that isn't saved yet: whether it was reviewed, and whether characters acted for it. */
  section: StorySection
}

export interface StorySection {
  acted?: boolean
  /** It was, or it was tried: it is never done twice. `here` is by the message that is running. */
  reviewed?: 'yes' | 'failed'
  here?: boolean
  /** The remarks there were: the entry on the page, how many, and the draft they were made on. */
  remarks?: { entry: string; n: number; draft: string }
}

type Result = { content: string; error?: boolean }
type ToolEntry = Extract<CodeEntry, { kind: 'tool' }>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const count = (n: number, one: string): string => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`

export { storyWords }

// What stands on the cards you answer.
const ASKED = key('The author is asked before this file changes.')
const ONLY_ADD = 'can only be added to: every line that is there has to stay as it is. Put new text before, between or after them.'
/** The draft is still the one before the section that was cut off. */
const NOT_YET = `Not done yet: what you had written when the author's message cut in is not in ${DRAFT}, which still holds the draft before it. To use it, call write_draft with "more" set to true and the rest in "text", or an empty "text" to keep it as it stands. If the author wants the draft from before, make this call again.`
const AT_END = 'is changed only while the author completes a session, which they start themselves. Leave it as it is for now.'
const SHOWN = 'is changed through propose_changes, so the author sees it with the rest of the session.'
const short = (s: string): string => `"${s.replace(/\s+/g, ' ').slice(0, 200)}${s.length > 200 ? '…' : ''}"`
/** Every line that left the memory file and isn't kept, named by its number in the file (3.1.4). */
const goneFrom = (rel: string, before: string, gone: string[], archived: boolean): string =>
  `These lines of ${rel} are taken out, or changed, ${archived ? "and aren't in the archive word for word" : 'and the author has chosen no archive to keep them in'}:\n${goneLines(before, gone)}\n${archived ? 'Put each in the archive in the same proposal, exactly as it stands; lines that go together stay together there. Lines moved elsewhere in the file, added lines and blank lines are fine.' : 'Only add to the memory file, or move lines within it.'}`
const closed = (rel: string): string => `${rel} is locked. The author can open it under "What it may change". Give them the new text in your reply instead, or say what you would change.`
const IN_ARC = key('An arc is on. Its rules hold only while it lasts, so look whether this is to outlast it.')
const RULES = key('The model works by this file as if you had said it yourself. You will be asked to agree to it again.')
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

/**
 * A document as the model reads it. A file of the arc that is on comes as the author agreed to it,
 * also when they have changed it since.
 */
async function readFor(folder: string, full: string, rel: string, versions = arcVersions(folder)): Promise<{ raw: string; about: string }> {
  const arc = versions(rel)
  if (!arc || arc.text === null) return { raw: await read(full, rel), about: arc ? `[The author hasn't agreed to ${rel} yet, so nothing in it is a rule.]\n\n` : '' }
  return { raw: arc.text, about: arc.waits ? `[${rel} was changed since, and the author hasn't agreed to that yet. This is the version that counts.]\n\n` : '' }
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
  // One that waited its turn while you pressed Stop isn't begun any more.
  const next = (changes.get(host.id) ?? Promise.resolve()).then(() => (host.stopped?.() ? { content: NOT_RUN, error: true } : run(host, call)))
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
  /** Whether it is to be told first that what was kept isn't in the draft, which is said once. */
  const notYet = (): boolean => !!host.cut && !host.cutTold && (host.cutTold = true)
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
  const lastScene = (): Extract<CodeEntry, { kind: 'scene' }> | undefined => host.entries.filter((e) => e.kind === 'scene' && e.status === 'draft').at(-1) as Extract<CodeEntry, { kind: 'scene' }> | undefined
  /** Has the draft reviewed. `title` puts it on the page; the remarks themselves are for the writer. */
  const reviewing = async (draft: string, documents: unknown, on: ToolEntry): Promise<{ text: string; remarks: number | null }> => {
    on.title = 'The section is being reviewed'
    host.push()
    const done = await review(host.folder, host.cast, draft, documents)
    const { remarks } = done
    host.section.reviewed = remarks === null ? 'failed' : 'yes'
    host.section.here = true
    host.section.remarks = remarks ? { entry: on.id, n: remarks, draft: hash(draft) } : undefined
    on.title = remarks === null ? "The section couldn't be reviewed, so it stays as it was written" : remarks ? `Reviewed: ${count(remarks, 'remark')} for the writer` : 'Reviewed: nothing to correct'
    if (done.why) on.output = done.why
    on.status = remarks === null ? 'error' : 'done'
    const scene = lastScene()
    if (scene) scene.reviewed = host.section.reviewed
    host.push()
    return done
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
      case 'consult_story_agent': {
        if (!host.consultAgent) return end('No custom agent is active in this story now.', 'error')
        if (Object.keys(i).length !== 1 || typeof i.name !== 'string') return end('No such custom agent is available.', 'error')
        show('Consulted a custom agent')
        return end(await host.consultAgent(i.name))
      }
      case 'suggest_arc_end': {
        if (!host.suggestEnd?.()) return end('There is no matching active arc to ask about.', 'error')
        show('Suggested ending this arc')
        return end('The author will be asked after your reply. The arc is still active. Do not change its state.')
      }
      case 'propose_story_agent': {
        if (!host.proposeAgent) return end('Custom agents are unavailable here.', 'error')
        const name = host.proposeAgent(i)
        show(`Proposed the agent ${name}`)
        return end(`The author sees ${name} on a card after your reply and decides. It doesn't exist yet: don't consult it or say it is running.`)
      }

      case 'list_files': {
        const rel = at(host.folder, path || '.').rel
        show(!path ? 'Looked through the folder' : sealedFile(rel) || sealedFile(path) ? 'Looked through the secret notes' : `Looked in ${rel}`)
        const found = await documents(host.folder, path)
        return end(found.map((f) => clean(f.rel)).join('\n') || 'Nothing here yet.')
      }

      case 'read_file': {
        const { full, rel } = at(host.folder, path)
        const section = str(i.section).trim()
        const name = basename(rel, extname(rel))
        show(sealedFile(rel) ? 'Read the secret notes' : section ? `Read ${name}: ${section}` : `Read ${name}`)
        const { raw, about } = await readFor(host.folder, full, rel)
        if (!section && raw.length <= MAX_WHOLE) return end(about + (clean(raw.trim()) || '(empty)'))
        const all = docSections(raw)
        const lines = all.map((s) => `${'  '.repeat(s.level - 1)}${s.heading}`).join('\n')
        const headings = lines.length > 12_000 ? `${lines.slice(0, 12_000)}\n[More than fit here. Use list_headings for all of them.]` : lines
        if (!section) {
          if (!all.length || i.page !== undefined) {
            const { text, more } = paged(raw.trim().split(/\n{2,}/), '\n\n', MAX_WHOLE, i.page)
            return end(about + clean(text) + more)
          }
          return end(`${about}${rel} is long (${count(raw.length, 'character')}). Read the parts you need with "section". Its headings:\n\n${clean(headings)}`)
        }
        const hits = findSections(all, section)
        if (!hits.length) {
          entry.output = 'No such heading.'
          return end(`${rel} has no heading "${section}". ${all.length ? `Its headings:\n\n${clean(headings)}` : 'It has no headings at all; read it whole or search it.'}`, 'error')
        }
        const body = hits.map((s) => (s.under.length ? `[${s.under.join(' › ')}]\n${s.text}` : s.text)).join('\n\n')
        const { text, more } = paged(body.split(/\n{2,}/), '\n\n', MAX_WHOLE, i.page)
        return end(about + clean(text) + more)
      }

      case 'back_up': {
        const { full, rel } = at(host.folder, path)
        const name = basename(rel, extname(rel))
        // A copy in backups/ would lie open to the author.
        if (sealedFile(rel) || sealedFile(path)) throw new Error("The secret notes aren't copied there, as the author would see them. What they held is kept in state/archive when they change.")
        show(`Back up ${name}`)
        const info = await fs.stat(full).catch(() => null)
        if (!info) throw new Error(`There is no ${rel}. Use list_files to see what there is.`)
        if (!info.isFile()) throw new Error(`${rel} is a folder. Name one document at a time.`)
        const parts = rel.toLowerCase().split('/')
        if (!/\.(md|txt)$/.test(rel.toLowerCase()) || parts[0] === 'backups' || parts.some((x) => x.startsWith('.'))) throw new Error(`${rel} isn't copied: only .md and .txt documents of the story, outside backups/ and hidden folders.`)
        const to = await inTurn(host.folder, () => copyTo(host.folder, full, 'backups'))
        entry.title = `Backed up ${name}`
        return end(`${rel} is copied to ${to}.`)
      }

      case 'list_headings': {
        const { full, rel } = at(host.folder, path)
        const section = str(i.section).trim()
        show(sealedFile(rel) ? 'Read the secret notes' : `Read the headings of ${basename(rel, extname(rel))}`)
        const { raw, about } = await readFor(host.folder, full, rel)
        const all = docSections(raw)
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
        return end(about + clean(text) + more)
      }

      case 'search_files': {
        const want = str(i.text).trim()
        if (!want) throw new Error('Give the words to look for.')
        show(`Searched for "${want.slice(0, 80)}"`)
        const needle = want.toLowerCase()
        const found: string[] = []
        let more = 0
        const versions = arcVersions(host.folder)
        const start = at(host.folder, path || '.').rel.toLowerCase()
        const missing = arcMissing(host.folder).filter((rel) => start === '.' || rel.toLowerCase() === start || rel.toLowerCase().startsWith(`${start}/`)).map((rel) => ({ full: join(host.folder, rel), rel }))
        for (const doc of [...(await documents(host.folder, path).catch((err: unknown) => { if (missing.length) return []; throw err })), ...missing]) {
          if (secretFile(doc.rel) || doc.rel.toLowerCase() === 'state/rolls.log') continue
          const { raw, about } = await readFor(host.folder, doc.full, doc.rel, versions).catch(() => ({ raw: '', about: '' }))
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
            const item = `${doc.rel}${trail.filter(Boolean).length ? ` › ${trail.filter(Boolean).join(' › ')}` : ''}\n${about.trimEnd()}${about && '\n'}${passage}`
            if (found.length < MOST_FOUND) found.push(item)
            else more++
          }
        }
        entry.title += found.length ? ` · ${count(found.length + more, 'passage')}` : ' · nothing found'
        if (!found.length) return end(`"${want}" isn't in ${path || 'the folder'}.`)
        const part = paged(found, '\n\n', MAX_FOUND, i.page)
        return end(`${clean(part.text)}${part.more}${more ? `\n[${count(more, 'more passage')} beyond these pages. Look in one file, or for more exact words.]` : ''}`)
      }

      case 'read_files': {
        // Each is read as read_file would, with its own line on the page; one call instead of several,
        // so the conversation is gone over once rather than once a file (3.1.9).
        if (storySettings(host.folder).readMany === false) throw new Error('The author has turned off reading several files at once. Read them one at a time with read_file.')
        const list = Array.isArray(i.files) ? i.files.slice(0, READ_MANY + 1) : []
        if (!list.length || list.length > READ_MANY) throw new Error(`Give between 1 and ${READ_MANY} files in "files".`)
        const parts: string[] = []
        let size = 0
        for (const [k, f] of list.entries()) {
          const one = f && typeof f === 'object' ? (f as Record<string, unknown>) : {}
          const name = `${str(one.path).trim()}${str(one.section).trim() ? ` › ${str(one.section).trim()}` : ''}`
          if (size > 2 * MAX_WHOLE) {
            parts.push(`=== ${name} (not read: that is as much as fits at once; read it on its own) ===`)
            continue
          }
          const got = await run(host, { id: `${call.id}:${k}`, name: 'read_file', input: { path: str(one.path), ...(str(one.section).trim() ? { section: str(one.section) } : {}) } })
          size += got.content.length
          parts.push(`=== ${name}${got.error ? ' (could not be read)' : ''} ===
${got.content}`)
        }
        return end(parts.join('\n\n'))
      }

      case 'read_sections': {
        const { sections, checkpoint } = await inTurn(host.folder, () => numbered(host.folder))
        const given = i.from !== undefined || i.to !== undefined
        const first = given ? Math.floor(Number(i.from ?? 1)) || 1 : checkpoint + 1
        const to = i.to === undefined ? Infinity : Math.floor(Number(i.to)) || 0
        const wanted = sections.filter((s) => s.n >= first && s.n <= to).sort((a, b) => a.n - b.n)
        show(wanted.length ? `Read ${count(wanted.length, 'section')} of the story` : 'Read the sections of the story')
        if (!wanted.length) return end(given ? `There are no such sections. ${sections.length ? `There are ${runs(sections.map((s) => s.n))}.` : 'None was saved yet.'}` : `No section was saved since the story's memory was last brought up to date (section ${checkpoint}).`)
        const { text, more } = paged(wanted.map((s) => `[Section ${s.n}, ${s.chapter}]\n${s.text}`), '\n\n', MAX_WHOLE, i.page)
        return end(clean(text) + more)
      }

      case 'write_draft': {
        const body = str(i.text).trim()
        const scene = host.scene(call.id)
        if (!body && !(i.more === true && host.cut)) {
          host.entries.splice(host.entries.indexOf(scene), 1)
          throw new Error('The draft was empty. Send the section in "text".')
        }
        const kept = i.more === true ? host.cut : undefined
        if (i.more === true && !kept) {
          scene.status = 'stopped'
          throw new Error('Nothing is kept of this section to go on from, so the rest alone wasn\'t written. Send the whole section, without "more".')
        }
        scene.text = stripHidden(kept ? goOnFrom(kept, str(i.text)) : body)
        scene.status = 'draft'
        host.push()
        // One written for another message is another section, or this one anew: it gets a review of its own.
        if (!host.section.here) host.section.reviewed = host.section.remarks = undefined
        // One you don't see yet is put to you once, whole, when it is to be saved.
        const no = scene.held ? null : await approve(false, { kind: 'write', title: 'Keep this draft', path: DRAFT })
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
          host.cut = undefined
          drafts.set(key, { session: host.id, hash: hash(content) })
        })
        host.push()
        return { content: `The draft is in ${DRAFT} (${count(storyWords(scene.text), 'word')})${scene.held ? '. The author sees it when it is saved' : ', and the author has read along'}. ${mustReview(host.folder, !!host.section.acted) && !host.section.reviewed ? 'Now have it reviewed with review_section, naming the documents it has to be held to. Then fix what needs it with edit_file, and save_section.' : 'Check it against your rules; fix what needs it with edit_file, then save_section.'}` }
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
        const level: StoryLevel = area === 'draft' || area === 'chapters' || sealed ? 'open' : levelOf(rel, permissionsOf(storySettings(host.folder)))
        if (level === 'locked') return end(closed(rel), 'error')
        if (level === 'end') return end(`${rel} ${host.completing ? SHOWN : AT_END}`, 'error')
        if (area === 'draft' && notYet()) return end(NOT_YET, 'error')
        const before = await now(full, rel)
        if (before === null && !whole) throw new Error(`There is no ${rel} yet. Use write_file to start it.`)
        const after = whole ? str(i.content) : ws.applyEdit(before!.replace(/\r\n/g, '\n'), str(i.old_text).replace(/\r\n/g, '\n'), str(i.new_text), false)
        if (stripHidden(after) !== after && hiddenCharacters(after) > hiddenCharacters(before ?? '')) throw new Error('That text holds invisible characters. Send it in plain characters.')
        if (level === 'add' && !onlyAdds(lf(before ?? ''), lf(after))) return end(`${rel} ${ONLY_ADD}`, 'error')
        const memory = isMemory(host.folder, rel)
        const gone = memory && before !== null ? unarchived(before, after, [...archiveTexts(host.folder).values()]) : []
        if (gone.length) return end(`Nothing was changed. ${goneFrom(rel, before!, gone, !!storySettings(host.folder).archive)}`, 'error')
        const diff = sealed ? undefined : lineDiff(lf(before ?? ''), lf(after))
        const unseen = area === 'draft' && !!lastScene()?.held
        if (!unseen) entry.diff = diff
        // What an arc changes for a while doesn't slip into a document that stays.
        const lasting = area === 'locked' && !!storySettings(host.folder).arc
        const agrees = yesAgrees(host.folder, rel, before)
        const waits = whole && writtenBlind(host.folder, rel)
        if (waits) return end(waits, 'error')
        const must = memory || lasting || area === 'chapters' || level === 'ask' || (level === 'small' && !smallChange(lf(before ?? ''), lf(after)))
        if (agrees) arcFits(rel, after)
        const also = agrees ? alsoCounts(host.folder, rel, after) : []
        const no = unseen ? null : await approve(must, {
          kind: before === null ? 'write' : 'edit',
          title: `Change ${name}`,
          path: name,
          diff,
          ...(area === 'chapters' ? { risk: t('it changes a chapter that is already finished') } : agrees ? { risk: also.length ? t('this arc is on, and with your yes the model goes by the new version and by the files it names, as they are now: {files}', { files: listed(also) }) : t('this arc is on, and with your yes the model goes by the new version') } : ruleFile(rel) ? { risk: t('the model works by this file as if you had said it yourself, and you will be asked to agree to it again') } : must ? { once: true, note: lasting && !inArcs(rel) ? t(IN_ARC) : level === 'small' ? t('Small changes to this file go through by themselves. This one is larger.') : t(ASKED) } : {}),
          ...(sealed ? { note: t('What it says is kept from you, so the story can still surprise you.') } : {})
        })
        if (no) return end(no, 'declined')
        await inTurn(host.folder, async () => {
          await same(full, rel, before)
          // A chapter, and any document that isn't one of the model's own notes, is also copied in the folder itself.
          if (before !== null && (area === 'chapters' || area === 'locked')) await copyTo(host.folder, full, 'backups')
          // The day's secret notes are kept when new ones take their place.
          if (sealed && whole && before && before.trim().length > 200 && !rel.toLowerCase().startsWith('state/archive/')) await copyTo(host.folder, full, 'state/archive')
          await write(rel, likeBefore(before, after), sealed ? 'the secret notes' : rel)
          if (must && agrees) agreeToChanges(host.folder, [{ from: rel, to: rel, before }])
          if (area === 'draft') drafts.set(key, { session: host.id, hash: hash(likeBefore(before, after)) })
        })
        if (area === 'draft') {
          // The scene on the page is the draft as it stands.
          const scene = lastScene()
          if (scene) scene.text = stripHidden(after.trim())
        }
        entry.title = `${before === null ? 'Started' : whole ? 'Updated' : 'Edited'} ${name}`
        return end([`${before === null ? 'Started' : 'Changed'} ${rel}.`, ...arcNow(host.folder, [rel])].join(' '))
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
        return end(`${rel}: ${levelOf(rel, permissionsOf(storySettings(host.folder)))}. ${permissionsText(host.folder)}`)
      }

      case 'propose_changes': {
        const summary = stripHidden(str(i.summary)).replace(/\s+/g, ' ').trim().slice(0, 200) || 'Changes to the story'
        show(summary)
        if (i.checkpoint !== undefined && !host.completing) return end('The checkpoint moves only while the author completes a session. Nothing was put to the author.', 'error')
        const items = await proposed(host, Array.isArray(i.changes) ? i.changes : [], i.checkpoint !== undefined)
        // How far the memory would be up to date: no further than there are sections, nor past one whose update was left out earlier on.
        const memory = i.checkpoint === undefined && !items.some((x) => x.sections.length) ? null : await inTurn(host.folder, () => numbered(host.folder))
        const newest = memory ? memory.sections.reduce((n, s) => Math.max(n, s.n), memory.checkpoint) : 0
        for (const x of items) for (const n of x.sections) if (!memory!.sections.some((s) => s.n === n)) return end(`There is no section ${n}. The newest is ${newest}. Nothing was put to the author.`, 'error')
        const from = memory?.checkpoint ?? 0
        const held = host.completing?.held ?? []
        const covers = (x: Proposed, h: (typeof held)[number]): boolean => [x.from, x.to].some((p) => p.toLowerCase() === h.path.toLowerCase()) && h.sections.every((n) => x.sections.includes(n))
        const open = held.filter((h) => !items.some((x) => covers(x, h)))
        const asked = Math.min(newest, Math.max(from, Math.floor(Number(i.checkpoint)) || 0))
        const to = i.checkpoint === undefined ? from : checkpointLeft(open.map((h, n) => ({ id: String(n), sections: h.sections })), new Set(), from, asked)
        if (!items.length && to === from) return end(asked === from ? `The story's memory is up to date through section ${from} already, so there was nothing to ask the author.` : `The author left out ${open.map((h) => h.path).join(' and ')} before, so the checkpoint can't move yet. Propose that again, or tell them.`, asked === from ? 'done' : 'error')
        const about = new Set(items.flatMap((x) => x.sections))
        const changes = items.map((x): CodeChange => ({
          id: x.id,
          kind: x.folder ? 'folder' : x.from !== x.to ? 'rename' : x.before === null ? 'write' : 'edit',
          path: x.from,
          ...(x.from !== x.to ? { to: x.to } : {}),
          ...(x.folder || x.before === x.after ? {} : { diff: lineDiff(lf(x.before ?? ''), lf(x.after)) }),
          needs: x.needs,
          ...(x.note ? { note: x.note } : {}),
          ...(x.sections.length ? { sections: x.sections } : {})
        }))
        const r = await host.ask({
          kind: 'changes',
          title: summary,
          changes,
          once: true,
          ...(i.checkpoint === undefined ? {} : { checkpoint: { from, to, without: runs(memory!.sections.map((s) => s.n).filter((n) => n > from && n <= to && !about.has(n))) } })
        })
        // What you leave out of a session that is being completed holds the checkpoint back until it is made after all.
        const hold = (list: Proposed[]): void => {
          if (!host.completing) return
          const { held } = host.completing
          for (const x of list) if (!x.folder && !held.some((h) => h.path === x.to && h.sections.join() === x.sections.join())) held.push({ path: x.to, sections: x.sections })
        }
        if (!r.approve) hold(items)
        if (!r.approve) return end(`The author said no, so nothing was changed.${r.text ? ` They said: ${r.text}` : ''}`, 'declined')
        const yes = new Set(r.chosen ?? changes.map((c) => c.id))
        const left = changesLeft(changes, new Set(changes.map((c) => c.id).filter((id) => !yes.has(id))))
        const chosen = items.filter((x) => left.has(x.id))
        const out = items.filter((x) => !left.has(x.id))
        hold(out)
        if (!chosen.length && items.length) return end('The author left every one of them out, so nothing was changed.', 'declined')
        const reached = checkpointLeft(changes, left, from, to)
        try {
          entry.snapshot = await inTurn(host.folder, () => apply(host, chosen, summary, reached > from ? reached : null))
        } catch (err) {
          hold(chosen)
          throw err
        }
        if (host.completing) {
          host.completing.held = host.completing.held.filter((h) => !chosen.some((x) => covers(x, h)))
          if (memory && Math.max(from, reached) >= newest && !host.completing.held.length) host.completing.done = true
        }
        entry.diff = chosen.flatMap((x) => (x.folder ? [] : [{ kind: 'gap' as const, text: x.from === x.to ? x.to : `${x.from} → ${x.to}` }, ...(x.before === x.after ? [] : lineDiff(lf(x.before ?? ''), lf(x.after)))]))
        entry.title = `${summary} · ${count(chosen.length, 'change')}${out.length ? `, ${out.length} left out` : ''}`
        return end(
          [
            ...(chosen.length ? [`The author said yes, and this was done:\n${chosen.map((x) => `- ${x.from === x.to ? x.to : `${x.from}, now ${x.to}`}`).join('\n')}`] : ['The author said yes.']),
            ...(out.length ? [`Left out by the author, and not changed:\n${out.map((x) => `- ${x.from}${yes.has(x.id) ? ' (it needs one that was left out)' : ''}`).join('\n')}`] : []),
            ...(i.checkpoint === undefined ? [] : [reached > from ? `The story's memory is now up to date through section ${reached}.${reached < newest ? ` Sections after it were not counted as done: ${out.length || open.length ? 'an update was left out' : 'they were not in this'}.` : ''}` : `The checkpoint stays at section ${from}${out.length || open.length ? ', since an update was left out' : ''}.`]),
            ...(chosen.some((x) => ruleFile(x.to) && x.to.toLowerCase() !== COMPLETE_FILE && !arcFile(x.to)) ? ['The rules changed. This conversation goes by the ones it began with until the author takes up the new ones.'] : []),
            ...arcNow(host.folder, chosen.map((x) => x.to)),
            ...(chosen.some((x) => arcFile(x.to) && !isActiveArc(host.folder, x.to)) ? ['An arc\'s document only counts once the author has read and started it, under "Arcs". Until then, don\'t write by it.'] : [])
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
        if (notYet()) return end(NOT_YET, 'error')
        if (!draft) throw new Error('There is no draft to save. Write one with write_draft first.')
        const last = drafts.get(key)
        if (last && last.session !== host.id && last.hash === hash(held)) throw new Error('The draft was written by another session on this story since, so it is not yours to save. Send your section again with write_draft, then save it.')
        let number = 0
        let unnumbered = ''
        // What the author just wrote may be about this very draft, so it is read before anything is kept.
        const first = (): Result => {
          entry.title = 'Not saved yet: the writer reads what you wrote first'
          if (host.unseen?.() === 'reply') return end("Not saved yet: the author has sent you a message that can only reach you once this reply is over, as it has a file with it or is long. End your reply now, in a line, and save nothing before you have read it. The draft stays as it is.")
          return end('Not saved yet: the author has written to you since you wrote this. Their words are with this answer or with another of this step. Do what they ask first, with edit_file where the draft needs it, then call save_section again.')
        }
        if (host.unseen?.()) return first()
        const stood = await now(full, rel)
        const before = (stood ?? '').replace(/\r\n/g, '\n').trimEnd()
        if (before === draft || before.endsWith(BREAK + draft)) return end(`Already saved: this section is the end of ${name}.`)
        // The author has a completed session end the chapter, so one that is done takes no more.
        const done = chapterDone(host.folder)
        if (done && chaptersOf(host.folder).some((n) => n.replace(/\.(md|txt)$/i, '').toLowerCase() === name.toLowerCase())) throw new Error(`Not saved. ${chapterNote(done)}`)
        // Not left to the writer's memory. One that is fine is saved in the same step.
        let unread = ''
        if (!host.section.reviewed && mustReview(host.folder, !!host.section.acted)) {
          const own: ToolEntry = { kind: 'tool', id: `${call.id}-review`, tool: 'review_section', title: '', status: 'running' }
          host.entries.splice(host.entries.indexOf(entry), 0, own)
          const { text: said, remarks } = await reviewing(draft, [], own).catch((err: unknown) => {
            own.status = 'error'
            own.title = 'The section was not reviewed'
            throw err
          })
          if (remarks) {
            entry.title = 'Not saved yet: the writer looks at the remarks first'
            return end(`Not saved yet, since the author wants it reviewed first.\n\n${said}`)
          }
          if (remarks === null) unread = ' It couldn\'t be reviewed, so it was saved as it is.'
          if (host.unseen?.()) return first()
        }
        const shown = lastScene()
        if (shown?.held) {
          delete shown.held
          host.push()
        }
        // Where the story stands is kept with the section, so whatever becomes of this conversation, the next one knows.
        const standing = stripHidden(str(i.now)).replace(/\r\n/g, '\n').trim()
        const keeps = standing && standing.length <= MOST_NOW && levelOf(NOW, permissionsOf(storySettings(host.folder))) === 'open'
        const no = await approve(false, { kind: before ? 'edit' : 'write', title: `Add to ${name}`, path: rel, note: sentences(tn('The draft above ({n} words) goes at the end.', storyWords(draft), { one: 'The draft above ({n} word) goes at the end.' }), keeps && t('Where the story stands is kept with it: {text}', { text: standing })) })
        if (no) return end(no, 'declined')
        let late = false
        await inTurn(host.folder, async () => {
          await same(full, rel, stood)
          await same(at(host.folder, DRAFT).full, DRAFT, held)
          // It waits for your yes, and for other changes, so this is asked once more at the last moment.
          late = !!host.unseen?.()
          if (late) return
          if (before) await copyTo(host.folder, full, 'backups')
          const content = `${before ? before + BREAK : ''}${draft}\n`
          // Its number is kept in the same step. A list of numbers that can't be read never keeps a section from being saved.
          let numbers: ReturnType<typeof ledgerWith> | null = null
          try {
            numbers = ledgerWith(host.folder, basename(full), content)
          } catch (err) {
            unnumbered = ` ${whatFailed(err)} Tell the author.`
          }
          const n = host.nextSnapshot()
          const note = keeps ? `# Where the story stands\n\n${standing}\n\n(At the end of ${name}${numbers ? `, section ${numbers.n}` : ''}.)\n` : null
          await ws.snapshot(host.id, n, host, [rel, ...(numbers ? [LEDGER] : []), ...(note ? [NOW] : [])])
          // The section first and its number last, so neither the note nor the list ever says more than what is there.
          // If one can't be written, the others are put back.
          try {
            await ws.writeWhole(host.folder, rel, content)
            if (note) await ws.writeWhole(host.folder, NOW, note)
            if (numbers) await ws.writeWhole(host.folder, LEDGER, numbers.content)
          } catch (err) {
            throw (await putBack(host, n, err)) ?? new Error(`The section couldn't be saved, so the chapter, its numbers and ${NOW} are as they were. Ask the author to close the file if it is open in another program. (${err instanceof Error ? err.message : String(err)})`)
          }
          host.snapshots.push({ n, label: `${name}, the new section`, undone: false, after: { [rel]: hash(content), ...(note ? { [NOW]: hash(note) } : {}) } })
          entry.snapshot = n
          number = numbers?.n ?? 0
        })
        if (late) return first()
        const scene = lastScene()
        if (scene) {
          scene.status = 'saved'
          scene.chapter = name
        }
        const { remarks } = host.section
        const noted = remarks && host.entries.find((e) => e.kind === 'tool' && e.id === remarks.entry)
        if (remarks && noted?.kind === 'tool') noted.title = `Reviewed: ${count(remarks.n, 'remark')}, ${hash(draft) === remarks.draft ? 'the writer left the section as it was' : 'the section was corrected'}`
        host.section = {}
        host.cut = undefined
        host.cast.deeds.length = 0
        entry.title = `${before ? 'Added to' : 'Started'} ${name}`
        const open = openOf(host.folder).length
        return end(`Added ${count(storyWords(draft), 'word')} to ${rel}${number ? ` as section ${number}` : ''}.${unread}${unnumbered}${keeps ? '' : standing.length > MOST_NOW ? ` "now" was too long (at most ${MOST_NOW.toLocaleString('en-US')} characters), so ${NOW} is as it was. Write it shorter with write_file.` : standing ? ` The author keeps ${NOW} for themselves, so it is as it was.` : ` Where the story stands wasn't given. Write it to ${NOW} with write_file.`}${open ? ` The list of open instructions has ${count(open, 'item')}: if this section wrote any of it, give open_instructions what is left.` : ''}`)
      }

      case 'open_instructions': {
        show('Looked over what is still to write')
        if (!Array.isArray(i.open)) throw new Error('Give what is left in "open", as a list. An empty one when nothing is.')
        const kept = await inTurn(host.folder, async () => {
          const next = openWith(host.folder, i.open as unknown[])
          if (!next) return null
          const n = host.nextSnapshot()
          await ws.snapshot(host.id, n, host, [OPEN])
          await ws.writeWhole(host.folder, OPEN, next.content)
          // Undo takes it back with the section it came after.
          host.snapshots.push({ n, label: 'what is still to write', undone: false, quiet: true })
          entry.snapshot = n
          return next.open
        })
        const open = kept ?? openOf(host.folder)
        host.keptOpen(open)
        entry.title = open.length ? `Still to write: ${count(open.length, 'instruction')}` : 'Nothing is left to write'
        return end(open.length ? `${kept ? 'Kept' : 'It was that already'}: ${count(open.length, 'item')} still to write. The author sees them on the Continue card, so don't list them in your reply.` : 'Nothing is open any more.')
      }

      case 'review_section': {
        show('Review the section')
        if (reviewOf(storySettings(host.folder)).when === 'off') return end('The author has the reviewer turned off, so read the section over yourself and save it.', 'error')
        const held = await read(at(host.folder, DRAFT).full, DRAFT).catch(() => '')
        const draft = lf(held).trim()
        if (notYet()) return end(NOT_YET, 'error')
        if (!draft) throw new Error('There is no draft to review. Write one with write_draft first.')
        const last = drafts.get(key)
        if (last && last.session !== host.id && last.hash === hash(held)) throw new Error('The draft was written by another session on this story since, so it is not yours to have reviewed. Send your section again with write_draft.')
        if (host.section.reviewed) {
          entry.title = 'The section was reviewed already'
          return end('This section was reviewed already, and that is done only once. Correct what still needs it and save it with save_section.')
        }
        const { text: said } = await reviewing(draft, i.documents, entry)
        return { content: said }
      }

      case 'let_characters_act': {
        // The title stays spoiler free. Only an author who opted in can unfold replies.
        try {
          const done = await act(host.folder, host.cast, i, show)
          entry.title = done.title
          if (Object.keys(done.files).length) host.section.acted = true
          const paths = Object.keys(done.files)
          if (paths.length)
            await inTurn(host.folder, async () => {
              const n = host.nextSnapshot()
              await ws.snapshot(host.id, n, host, paths)
              for (const [file, kept] of Object.entries(done.files)) await ws.writeWhole(host.folder, file, kept)
              // Undo takes it back with the draft that is written from it.
              host.snapshots.push({ n, label: 'what characters remember', undone: false, quiet: true, led: true })
              entry.snapshot = n
            })
          if (done.replies) entry.characterReplies = done.replies
          return end(done.text)
        } catch (err) {
          if (!host.entries.includes(entry)) show('No character acted')
          else entry.title = 'No character acted'
          return end(whatFailed(err), 'error')
        }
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
    entry.output = whatFailed(err)
    return end(entry.output, 'error')
  }
}

/** What went wrong, as the model is told it: in English, whatever you read. */
const whatFailed = (err: unknown): string => (err instanceof Error ? inEnglish(err.message) : String(err))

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
  /** The saved sections it is about. */
  sections: number[]
  note?: string
}

/** Whether a new folder can be here: nothing is, or an empty one, such as an undone proposal leaves. */
const roomFor = async (full: string): Promise<boolean> => !existsSync(full) || (await fs.readdir(full).catch(() => ['a file'])).length === 0

/** What a proposal's changes come to, one for each file, with everything that can be refused refused. */
async function proposed(host: StoryHost, list: unknown[], mayBeNone: boolean): Promise<Proposed[]> {
  if (!list.length && mayBeNone) return []
  if (!list.length) throw new Error('There are no changes in it. Give at least one in "changes".')
  if (list.length > MOST_CHANGES) throw new Error(`That is too much to look through at once. Send at most ${MOST_CHANGES} changes.`)
  const permissions = permissionsOf(storySettings(host.folder))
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
    if (level === 'end' && !host.completing) throw new Error(`${rel} ${AT_END}`)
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
        item = { id: String(items.length + 1), folder: true, from: rel, to: rel, before: null, after: '', needs: [], sections: [] }
        items.push(item)
      } else {
        if (item?.folder) throw new Error(`${rel} is a folder.`)
        allowed(rel)
        if (!item) {
          if (items.some((x) => same(x.from, rel))) throw new Error(`${rel} has another name by then. Use the new one.`)
          const before = existsSync(full) ? await read(full, rel) : null
          if (before === null && c.kind !== 'write') throw new Error(`there is no ${rel}.`)
          item = { id: String(items.length + 1), folder: false, from: rel, to: rel, before, after: before ?? '', needs: [], sections: [] }
          items.push(item)
        }
        const area = storyArea(rel)
        const stood = item.after
        if (c.kind === 'edit') item.after = likeBefore(item.before, ws.applyEdit(lf(item.after), lf(str(c.old_text)), lf(str(c.new_text)), false))
        else if (c.kind === 'write') {
          if (area === 'chapters') throw new Error('a chapter is never written over or started here. Add to it with save_section; correct a line in it with "edit".')
          const waits = writtenBlind(host.folder, item.from)
          if (waits) throw new Error(waits)
          item.after = likeBefore(item.before, str(c.content))
        } else if (c.kind === 'rename') {
          if (!to) throw new Error('give the new name in "to".')
          if (item.before === null) throw new Error(`${rel} is new, so give it the right name at once.`)
          const next = at(host.folder, to)
          if (area === 'chapters' || storyArea(next.rel) === 'chapters') throw new Error("chapters keep their names. The author can rename one in the folder.")
          if (ruleFile(rel) || ruleFile(next.rel)) throw new Error('the writing guide and the workflow keep their names.')
          allowed(next.rel)
          if (isMemory(host.folder, rel)) throw new Error('the memory file keeps its name.')
          if (levelOf(rel, permissions) === 'add') throw new Error(`${rel} can only be added to, so it keeps its name.`)
          if (existsSync(next.full) || items.some((x) => same(x.to, next.rel))) throw new Error(`there is already a ${next.rel}, and nothing is written over.`)
          item.to = next.rel
        } else throw new Error('its kind is none of edit, write, new_folder and rename.')
        if (hiddenCharacters(item.after) > hiddenCharacters(stood)) throw new Error('its text holds invisible characters. Send it in plain characters.')
        if (item.after.length > MAX_FILE) throw new Error('its text is too long.')
      }
      if (Array.isArray(c.sections)) for (const n of c.sections.map((x) => Math.floor(Number(x)))) if (n > 0 && !item.sections.includes(n)) item.sections.push(n)
      wants.push([item, Array.isArray(c.needs) ? c.needs.map(String) : []])
    } catch (err) {
      throw new Error(`${where}${whatFailed(err)} Nothing was put to the author.`)
    }
  }
  // Its main document as this would leave it can name shared files that come along.
  const main = items.find((x) => arcFile(x.to) && isActiveArc(host.folder, x.to))?.after ?? ''
  for (const item of items) {
    if (item.folder) continue
    if (item.before !== null && item.before === item.after && item.from === item.to) throw new Error(`${item.from} would stay as it is. Leave it out. Nothing was put to the author.`)
    if (item.before !== null && levelOf(item.from, permissions) === 'add' && !onlyAdds(lf(item.before), lf(item.after))) throw new Error(`${item.from} ${ONLY_ADD} Nothing was put to the author.`)
    const agrees = yesAgrees(host.folder, item.from, item.before, main) && yesAgrees(host.folder, item.to, null, main)
    if (agrees) arcFits(item.to, item.after)
    const also = agrees ? alsoCounts(host.folder, item.from, item.after) : []
    if (agrees) item.note = also.length ? t('This arc is on. With your yes the model goes by the new version, and these files it names count as they are now: {files}.', { files: listed(also) }) : t('This arc is on. With your yes the model goes by the new version.')
    else if (ruleFile(item.to)) item.note = isActiveArc(host.folder, item.from) ? t(RULES) : arcFile(item.to) ? t('An arc changes nothing by itself. You start it under "Arcs", after reading it.') : t(RULES)
    else if (storyArea(item.to) === 'chapters') item.note = t('This changes a chapter that is already finished.')
    else if (!inArcs(item.to) && storyArea(item.to) === 'locked' && storySettings(host.folder).arc) item.note = t(IN_ARC)
  }
  for (const [item, needs] of wants)
    for (const name of needs) {
      const rel = at(host.folder, name).rel
      const other = items.find((x) => same(x.to, rel) || same(x.from, rel))
      if (!other) throw new Error(`${item.from} needs ${rel}, which is not in this proposal. Nothing was put to the author.`)
      if (other !== item && !item.needs.includes(other.id)) item.needs.push(other.id)
    }
  // What leaves the memory file is kept in the archive first, and what is there already isn't put there again.
  const archive = archiveTexts(host.folder)
  for (const item of items) {
    if (item.folder || (!isMemory(host.folder, item.to) && !inArchive(host.folder, item.to))) continue
    const again = item.before === null ? [] : twice(item.before, item.after)
    if (again.length) throw new Error(`${item.to} already has ${short(again[0])}. Leave out what is there, so nothing is in it twice. Nothing was put to the author.`)
    if (!isMemory(host.folder, item.to) || item.before === null) continue
    const untouched = [...archive].flatMap(([rel, x]) => (items.some((y) => same(y.from, rel)) ? [] : [x]))
    const homeless: string[] = []
    for (const p of unarchived(item.before, item.after, untouched)) {
      const holds = (x: string): boolean => !unarchived(p, '', [x]).length
      const into = items.find((x) => x !== item && !x.folder && inArchive(host.folder, x.to) && holds(x.after))
      if (!into) {
        homeless.push(p)
        continue
      }
      if (!(into.before !== null && inArchive(host.folder, into.from) && holds(into.before)) && !item.needs.includes(into.id)) item.needs.push(into.id)
    }
    if (homeless.length) throw new Error(`${goneFrom(item.to, item.before, homeless, !!storySettings(host.folder).archive)} Nothing was put to the author.`)
  }
  // What goes into a new folder goes with it.
  for (const folder of items.filter((x) => x.folder)) for (const x of items) if (x !== folder && x.to.toLowerCase().startsWith(`${folder.to.toLowerCase()}/`) && !x.needs.includes(folder.id)) x.needs.push(folder.id)
  return items
}

/**
 * Puts a step's files back as its snapshot has them, after a write failed partway. Null when every
 * one is back; otherwise the error to give, naming those that may hold part of the change, so
 * nobody carries on from a mix of versions believing nothing happened.
 */
async function putBack(host: StoryHost, n: number, err: unknown): Promise<Error | null> {
  try {
    const files = await ws.snapshotFiles(host.id, n)
    const missed = await restoreStep(host.id, files.map(f => ({
      path: f.path,
      restore: () => ws.place(host.folder, f.path, f.backup),
      compare: async () => {
        const { full, rel } = at(host.folder, f.path)
        const before = f.backup ? await fs.readFile(f.backup, 'utf8').catch(() => undefined) : null
        const after = await fs.readFile(full, 'utf8').catch((e: NodeJS.ErrnoException) => e.code === 'ENOENT' ? null : undefined)
        return { before, after, resolved: rel }
      }
    })))
    return missed.length ? failedStep(missed, err) : null
  } catch {
    return failedStep(['the files of this step'], err)
  }
}

const isActiveArc = (folder: string, rel: string): boolean => arcOn(folder)?.path.toLowerCase() === rel.toLowerCase()

/** What the model hears after a change to the document of the arc that is on. */
const arcNow = (folder: string, changed: string[]): string[] => {
  const arc = arcView(folder)
  const mine = changed.filter((x) => arcVersion(folder, x))
  if (!arc || !mine.length) return []
  return mine.some((x) => arc.waiting.some((w) => w.path.toLowerCase() === x.toLowerCase()))
    ? [`${mine.length === 1 && isActiveArc(folder, mine[0]) ? 'This is the document of the arc that is on' : 'This belongs to the arc that is on'}. The arc goes by the version the author agreed to before, until they read the new one under "Arcs".`]
    : ['The author agreed to the new version of the arc that is on, so its rules hold as they are in it now.']
}

/** Why a file of the arc may not be written over whole: the author changed it, and the model has only the version before. */
const writtenBlind = (folder: string, rel: string): string | null => {
  const arc = arcVersion(folder, rel)
  return arc?.waits && arc.text !== null ? `The author changed ${rel} and hasn't agreed to that version yet, so it isn't written over. Change single passages with "edit", or ask them to read the changes above the message box first.` : null
}

/** Makes the changes you said yes to: all of them, or none. The number of their snapshot. */
async function apply(host: StoryHost, items: Proposed[], label: string, checkpoint: number | null): Promise<number> {
  const changed = (rel: string): Error => new Error(`${rel} changed while the author was looking at this, so nothing was changed. Read it again and make a new proposal.`)
  for (const x of items) {
    const { full, rel } = at(host.folder, x.from)
    if (rel !== x.from) throw changed(x.from)
    const there = x.folder ? !(await roomFor(full)) : existsSync(full)
    if (x.folder || x.before === null ? there : !there || (await read(full, rel)) !== x.before) throw changed(rel)
    if (x.to !== x.from && existsSync(at(host.folder, x.to).full)) throw changed(x.to)
  }
  const files = items.filter((x) => !x.folder)
  // The archive, as it will be: looked at once more, with only what you said yes to.
  const archive = archiveTexts(host.folder)
  for (const x of files) archive.delete(x.from.toLowerCase())
  const kept = [...archive.values(), ...files.filter((x) => inArchive(host.folder, x.to)).map((x) => x.after)]
  for (const x of files) {
    const gone = isMemory(host.folder, x.to) && x.before !== null ? unarchived(x.before, x.after, kept) : []
    if (gone.length) throw new Error(`Nothing was changed. ${goneFrom(x.to, x.before!, gone, true)}`)
  }
  const paths = files.flatMap((x) => (x.from === x.to ? [x.to] : [x.to, x.from]))
  for (const x of files) if (x.before !== null && ['chapters', 'locked'].includes(storyArea(x.from))) await copyTo(host.folder, at(host.folder, x.from).full, 'backups')
  const n = host.nextSnapshot()
  await ws.snapshot(host.id, n, host, checkpoint === null ? paths : [...paths, LEDGER])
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
    // Last of all, so it never says more than what is there.
    if (checkpoint !== null) await ws.writeWhole(host.folder, LEDGER, ledgerAt(host.folder, checkpoint))
  } catch (err) {
    const unsure = await putBack(host, n, err)
    // Only the folders this made, and only empty ones. One left behind is only an empty folder, so it isn't worth a warning.
    for (const dir of made.reverse()) await fs.rmdir(dir).catch(() => undefined)
    throw unsure ?? failedStep([], err)
  }
  agreeToChanges(host.folder, files)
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
export async function copyTo(folder: string, full: string, where: string): Promise<string> {
  const ext = extname(full)
  const name = `${where}/${basename(full, ext)} ${stamp()}`
  await fs.mkdir(ws.inside(folder, where), { recursive: true })
  // Two in the same second are both kept, and never one over the other.
  for (let n = 1; ; n++) {
    const target = ws.inside(folder, `${name}${n > 1 ? ` ${n}` : ''}${ext}`)
    try {
      await fs.copyFile(full, target, constants.COPYFILE_EXCL)
      return ws.shown(folder, target)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    }
  }
}
