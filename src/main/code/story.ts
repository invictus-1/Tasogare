import { SceneStream, type StoryView } from '@shared/story'
import type { CodeEntry, CodeFile } from '@shared/code'
import { kvDelete, kvGet, kvSet } from '../db'
import type { Stored } from './agent'
import { beginEngine, choicesOf, engineView, forgetEngine, recap, runEngine, setEngine, type EngineChoices, type EngineState, type SessionHost } from './engine'
import { buildPrompt, prepareFolder, ruleHashes, startingNotes, storyRules, trustRules } from './storyFolder'
import { runStoryTool, STORY_TOOLS, type StoryHost } from './storyTools'

// A Story mode session: a Code session whose agent writes a story. It shares the session list, the
// transcript, approvals, undo and rewind with the Code tab (agent.ts); what differs is here: the
// rules it is given, the tools, and an engine that keeps its own copy of the conversation.
//
// Nothing that was sent is ever changed. The system prompt is written once, kept apart from the
// session and sent the same for as long as the session lives, the tools never change, and whatever
// there is to tell the model goes with your next message. So each request begins with all of the
// one before, and the cache holds.

export interface StoryState extends EngineState {
  askSaves: boolean
  /** The rule files as they were when this session began. */
  rules: Record<string, string>
  loaded: StoryView['loaded']
}

interface Choices extends EngineChoices {
  askSaves?: boolean
}

const promptKey = (id: string): string => `code.story.system.${id}`
/** What a new session starts with: your last choices. */
export async function beginStory(id: string, folder: string): Promise<StoryState> {
  const last = kvGet<Choices>('story.choices') ?? {}
  const { system, rules, loaded } = buildPrompt(folder)
  kvSet(promptKey(id), system)
  return { ...beginEngine(last), askSaves: last.askSaves ?? false, rules, loaded }
}

/** Forgets a deleted session, OpenCode's copies of it too (Claude Code clears its own after a while). */
export function forgetStory(s: Stored): void {
  kvDelete(promptKey(s.id))
  forgetEngine(s.story)
}

export function storyView(s: Stored): StoryView | null {
  const st = s.story
  if (!st) return null
  let rules: StoryView['rules'] = []
  let changed: string[] = []
  try {
    rules = storyRules(s.folder)
    const now = ruleHashes(s.folder)
    changed = [...new Set([...Object.keys(now), ...Object.keys(st.rules)])].filter((f) => now[f] !== st.rules[f])
  } catch {
    // The folder is gone; sending says so.
  }
  return { ...engineView(st), askSaves: st.askSaves, loaded: st.loaded, rules, trusted: rules.every((r) => r.state === 'same'), changed }
}

export function setStory(s: Stored, patch: Choices): void {
  const st = s.story
  if (!st) return
  setEngine(st, patch)
  if (typeof patch.askSaves === 'boolean') st.askSaves = patch.askSaves
  kvSet('story.choices', { ...choicesOf(st), askSaves: st.askSaves })
}

/** You read the folder's rules and agree to them. A session that hasn't begun takes them as they are now. */
export function trustStory(s: Stored): void {
  if (!s.story) return
  trustRules(s.folder)
  if (!s.story.engine) renewStory(s)
}

/** Gives a session the folder's rules and documents as they stand now (its cache is written again that once). */
export function renewStory(s: Stored): void {
  if (!s.story) return
  const { system, rules, loaded } = buildPrompt(s.folder)
  kvSet(promptKey(s.id), system)
  Object.assign(s.story, { rules, loaded })
}

/**
 * Takes up the folder's changed rules in the middle of a session. The engine goes by the rules a
 * conversation began with, so this one is begun again and told what was said so far.
 */
export function restartStory(s: Stored): void {
  if (!s.story) return
  trustRules(s.folder)
  renewStory(s)
  s.story.engine = null
  s.story.fork = false
}

/**
 * Runs the engine on your message. `before` is the transcript as it stood without it. Says whether
 * the message was sent.
 */
export async function runStory(s: Stored, text: string, files: CodeFile[], notes: string[], before: CodeEntry[], signal: AbortSignal, host: SessionHost): Promise<boolean> {
  const st = s.story!
  await prepareFolder(s.folder)
  const scenes = new Map<string, SceneStream>()
  const scene = (id: string): Extract<CodeEntry, { kind: 'scene' }> => {
    const found = s.entries.find((e) => e.kind === 'scene' && e.id === id)
    if (found?.kind === 'scene') return found
    const entry: Extract<CodeEntry, { kind: 'scene' }> = { kind: 'scene', id, text: '', status: 'writing' }
    s.entries.push(entry)
    return entry
  }
  const tools: StoryHost = {
    id: s.id,
    folder: s.folder,
    entries: s.entries,
    snapshots: s.snapshots,
    get askSaves() {
      return st.askSaves
    },
    set askSaves(on) {
      st.askSaves = on
    },
    push: host.push,
    ask: host.ask,
    scene
  }
  try {
    return await runEngine(s, st, {
      text,
      files,
      notes,
      signal,
      host,
      system: () => kvGet<string>(promptKey(s.id)) ?? buildPrompt(s.folder).system,
      opening: async () => [await startingNotes(s.folder), recap(before)],
      tools: STORY_TOOLS,
      call: (name, input, id) => (signal.aborted ? Promise.resolve({ content: 'Stopped by the author before this ran.', error: true }) : runStoryTool(tools, { id, name, input })),
      tool: (id, name) => {
        if (name !== 'write_draft') return
        scenes.set(id, new SceneStream())
        scene(id)
        host.push()
      },
      input: (id, piece) => {
        const words = scenes.get(id)?.push(piece)
        if (!words) return
        scene(id).text += words
        host.emit({ kind: 'scene', sessionId: s.id, id, delta: words })
      },
      words: {
        moved: (where) => `This story now goes on in ${where}, which was given the recent part.`,
        summed: 'The conversation grew long, so its earlier part was summarized. Your rules and loaded documents are still there in full.'
      }
    })
  } finally {
    for (const e of s.entries) if (e.kind === 'scene' && e.status === 'writing') e.status = 'stopped'
    s.entries.splice(0, s.entries.length, ...s.entries.filter((e) => !(e.kind === 'scene' && e.status === 'stopped' && !e.text)))
  }
}
