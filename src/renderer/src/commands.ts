import { compactOpenChat } from './components/Compaction'
import { openFind } from './components/FindBar'
import { useSyncExternalStore } from 'react'
import { useInsights } from './insightsStore'
import { useCode } from './codeStore'
import { useJudge } from './judgeStore'
import { useLibrary } from './libraryStore'
import { lastSide, useStore, type Mode } from './store'
import { THEMES } from '@shared/themes'
import { setTheme } from './theme'
import { chatInGameFormat } from './gameCopy'
import { useWriting } from './writingStore'
import { t } from '@/words'

// Every action the command menu (Ctrl+K) offers, with its keyboard shortcut. Shortcuts can be
// rebound in Settings → Keyboard shortcuts; bindings are kept per install in localStorage.

export interface Command {
  id: string
  title: string
  group: 'Go to' | 'Chat' | 'Writing' | 'Code' | 'App' | 'Theme'
  /** The shortcut it ships with, e.g. "Ctrl+Shift+S"; none for menu-only commands. */
  keys?: string
  /** Extra words the menu matches on. */
  hint?: string
  /** Hidden from the menu (and its shortcut idle) when this says no. */
  when?: () => boolean
  run(): void
}

const s = (): ReturnType<typeof useStore.getState> => useStore.getState()

/** Opens a section, refreshing what it lists. */
export function openMode(mode: Mode): void {
  s().setMode(mode)
  if (mode === 'write') void useWriting.getState().refresh()
  else if (mode === 'judge') void useJudge.getState().refresh()
  else if (mode === 'insights') void useInsights.getState().init()
  else if (mode === 'code') void useCode.getState().init()
}
const go = openMode

/** The Code tab's side for stories or for code, at the one you were in last. */
export async function openCodeSide(story: boolean): Promise<void> {
  await useCode.getState().setStory(story)
  openMode('code')
}

// Coming to Chats from another section shows the sky by itself, with no chat open or made, unless
// you'd rather carry on with the last one (Settings → General). Kept per install like the theme.
const CHATS_KEY = 'twilight.chatsOpenLast'
export function readChatsOpenLast(): boolean {
  try {
    return localStorage.getItem(CHATS_KEY) === '1'
  } catch {
    return false
  }
}
export function writeChatsOpenLast(on: boolean): void {
  try {
    localStorage.setItem(CHATS_KEY, on ? '1' : '0')
  } catch {
    // Storage unavailable: the choice holds for this session.
  }
}
/**
 * The chat side of the Chat tab, and Ctrl+1: the bare sky when arriving from another section, or
 * the last chat if chosen. Coming over from Code, the switch's other side, finds the chat as you left it.
 */
export function openChats(): void {
  const arriving = s().mode !== 'chat' && s().mode !== 'code'
  openMode('chat')
  if (arriving && !readChatsOpenLast()) s().showSky()
}
/** The Chat tab's button: whichever side, Chat or Code, you were on last. */
export function openChatTab(): void {
  if (lastSide() === 'code') openMode('code')
  else openChats()
}
const settings = (section?: string): void => s().setSettingsOpen(true, section)
const split = (): boolean => !!s().current?.split

export const COMMANDS: Command[] = [
  { id: 'menu', title: t('Command menu'), group: 'App', keys: 'Ctrl+K', run: () => s().setOverlay('commands') },
  { id: 'shortcuts', title: t('Keyboard shortcuts'), group: 'App', keys: 'Ctrl+/', hint: t('keys help cheat sheet'), run: () => s().setOverlay('shortcuts') },
  {
    id: 'compact',
    title: t('Compact this chat'),
    group: 'Chat',
    hint: t('summarize summary long context compaction shrink'),
    run: () => void compactOpenChat()
  },
  { id: 'find', title: t('Find on the page'), group: 'App', keys: 'Ctrl+F', hint: t('find in chat search this text'), run: () => openFind() },
  { id: 'search', title: t('Search everything'), group: 'App', keys: 'Ctrl+Shift+F', hint: t('find chats documents'), run: () => s().setOverlay('search') },
  { id: 'new-chat', title: t('New chat'), group: 'Chat', keys: 'Ctrl+N', run: () => (go('chat'), void s().newChat()) },
  { id: 'new-persona-chat', title: t('New chat from a persona…'), group: 'Chat', hint: t('persona character system prompt library'), run: () => s().setOverlay('personas') },
  { id: 'insert-prompt', title: t('Insert a prompt'), group: 'Chat', hint: t('saved prompts library snippet composer'), run: () => (go('chat'), useLibrary.getState().setPromptsOpen(true)) },
  { id: 'new-doc', title: t('New document'), group: 'Writing', keys: 'Ctrl+Shift+N', run: () => (go('write'), void useWriting.getState().newDoc()) },
  { id: 'sidebar', title: t('Toggle sidebar'), group: 'App', keys: 'Ctrl+B', run: () => s().toggleSidebar() },
  {
    id: 'split',
    title: t('Clone into split / close split'),
    group: 'Chat',
    keys: 'Ctrl+Shift+S',
    hint: 'compare',
    when: () => s().mode === 'chat' && !s().settingsOpen && !!s().current?.path.length,
    run: () => void (split() ? s().closeSplit('a') : s().cloneIntoSplit())
  },
  {
    id: 'branches',
    title: t('Branch map'),
    group: 'Chat',
    keys: 'Ctrl+Shift+B',
    hint: t('tree versions regenerations branches map'),
    when: () => s().mode === 'chat' && !!s().current?.path.length,
    run: () => s().setOverlay('branches')
  },
  {
    id: 'multiverse',
    title: t('Multiverse drafts of the last reply'),
    group: 'Chat',
    hint: t('versions several drafts compare side by side regenerate'),
    when: () => s().mode === 'chat' && !s().current?.split && !!s().current?.path.some((n) => n.role === 'assistant'),
    run: () => {
      const last = s().current?.path.findLast((n) => n.role === 'assistant')
      if (last) s().openMultiverse(last.id, last.siblingCount < 2)
    }
  },
  { id: 'target-a', title: t('Send to pane A'), group: 'Chat', keys: 'Alt+1', when: split, run: () => s().setTarget('a') },
  { id: 'target-b', title: t('Send to pane B'), group: 'Chat', keys: 'Alt+2', when: split, run: () => s().setTarget('b') },
  { id: 'target-both', title: t('Send to both panes'), group: 'Chat', keys: 'Alt+3', when: split, run: () => s().setTarget('both') },
  {
    id: 'split-diff',
    title: t('Show or hide differences between panes'),
    group: 'Chat',
    hint: t('hide compare diff words changed'),
    when: split,
    run: () => (go('chat'), s().setSplitDiff(!s().splitDiff))
  },
  {
    id: 'model-settings',
    title: t('Model settings'),
    group: 'Chat',
    hint: t('system prompt effort temperature'),
    when: () => !!s().current,
    run: () => (go('chat'), window.dispatchEvent(new Event('twilight-model-settings')))
  },
  {
    id: 'game-chat',
    title: t('Copy the chat for a game (Game Format)'),
    group: 'Chat',
    hint: t('rpg maker export story replies'),
    when: () => !!s().current?.path.some((n) => n.role === 'assistant'),
    run: () => void window.twilight.copyText(chatInGameFormat())
  },
  { id: 'go-start', title: t('Start page'), group: 'Go to', hint: t('home welcome begin'), run: () => s().showStart() },
  { id: 'go-chat', title: t('Chats'), group: 'Go to', keys: 'Ctrl+1', run: openChats },
  { id: 'go-write', title: t('Writing||rail'), group: 'Go to', keys: 'Ctrl+2', run: () => go('write') },
  { id: 'go-judge', title: t('Judge'), group: 'Go to', keys: 'Ctrl+3', run: () => go('judge') },
  { id: 'go-insights', title: t('Writer insights'), group: 'Go to', keys: 'Ctrl+4', run: () => go('insights') },
  { id: 'go-code', title: t('Code'), group: 'Go to', keys: 'Ctrl+5', hint: t('agent project folder'), run: () => go('code') },
  { id: 'code-new', title: t('New code session'), group: 'Code', hint: t('agent project folder'), run: () => { go('code'); void useCode.getState().setStory(false).then(() => useCode.getState().create()) } },
  { id: 'code-story', title: t('Story mode'), group: 'Code', hint: t('write story folder claude code'), run: () => { go('code'); void useCode.getState().setStory(true) } },
  { id: 'story-new', title: t('New story session'), group: 'Code', hint: t('write story folder claude code'), run: () => { go('code'); void useCode.getState().setStory(true).then(() => useCode.getState().create()) } },
  { id: 'settings', title: t('Settings'), group: 'Go to', keys: 'Ctrl+,', run: () => settings() },
  { id: 'go-general', title: t('General settings'), group: 'Go to', hint: t('chats cache fallback spelling game format settings'), run: () => settings('general') },
  { id: 'go-data', title: t('Data and backups'), group: 'Go to', hint: t('backup restore move logs folder settings'), run: () => settings('data') },
  { id: 'go-voice', title: t('Voice'), group: 'Go to', hint: t('read aloud dictation whisper settings'), run: () => settings('voice') },
  { id: 'go-providers', title: t('Model providers'), group: 'Go to', hint: t('api key settings'), run: () => settings('providers') },
  { id: 'go-local', title: t('Models on this PC'), group: 'Go to', hint: t('local models llama.cpp download hugging face gguf settings'), run: () => settings('local') },
  { id: 'go-rubrics', title: t('Judge rubrics'), group: 'Go to', hint: t('rubric criteria judge settings'), run: () => settings('rubrics') },
  { id: 'go-wrapped', title: t('Wrapped'), group: 'Go to', hint: t('year in review recap december settings'), run: () => settings('wrapped') },
  { id: 'go-library', title: t('Personas and prompts'), group: 'Go to', hint: t('library persona prompt settings'), run: () => settings('library') },
  { id: 'go-appearance', title: t('Appearance'), group: 'Go to', hint: t('theme colours background motion text size bold settings'), run: () => settings('appearance') },
  { id: 'go-documents', title: t('Documents and document library'), group: 'Go to', hint: t('writing folder library embeddings search settings'), run: () => settings('writing') },
  { id: 'go-prices', title: t('Prices'), group: 'Go to', hint: t('cost price list settings'), run: () => settings('prices') },
  { id: 'go-usage', title: t('Usage'), group: 'Go to', hint: t('tokens spend cost stats settings'), run: () => settings('usage') },
  { id: 'go-updates', title: t('Updates'), group: 'Go to', hint: t('version settings'), run: () => settings('updates') },
  { id: 'go-problems', title: t('Problems'), group: 'Go to', hint: t('errors crash log report went wrong settings'), run: () => settings('problems') },
  { id: 'go-roadmap', title: t('Roadmap'), group: 'Go to', run: () => settings('roadmap') },
  { id: 'go-tools', title: t('Tools and MCP servers'), group: 'Go to', hint: t('mcp server tools pictures image generation settings'), run: () => settings('tools') },
  { id: 'go-extras', title: t('Extras'), group: 'Go to', hint: t('fun particles scrolling settings'), run: () => settings('extras') },
  { id: 'go-keys', title: t('Rebind keys'), group: 'Go to', hint: t('shortcuts settings'), run: () => settings('shortcuts') },
  ...THEMES.map((theme): Command => ({ id: `theme-${theme.id}`, title: t(theme.name), group: 'Theme', hint: `${t('theme colors')} ${t(theme.note)}`, run: () => setTheme(theme.id) })),
  { id: 'theme-custom', title: t('Your own'), group: 'Theme', hint: t('theme colors custom builder'), run: () => (setTheme('custom'), settings('appearance')) },
  { id: 'welcome', title: t('Replay the welcome'), group: 'App', hint: t('intro tour'), run: () => s().setWelcomeOpen(true) },
  { id: 'data-folder', title: t('Open the data folder'), group: 'App', run: () => void window.twilight.openDataFolder() }
]

/** A group's name as it's shown; in the code it stays the English one. */
export const GROUP_NAMES: Readonly<Record<Command['group'], string>> = {
  'Go to': t('Go to'),
  Chat: t('Chat'),
  Writing: t('Writing||rail'),
  Code: t('Code'),
  App: t('App'),
  Theme: t('Theme')
}

/** Keys that aren't rebindable, for the shortcut sheet. */
export const FIXED_KEYS: [string, string, Command['group']][] = [
  ['Enter / Shift+Enter', t('Send / new line'), 'Chat'],
  ['Esc', t('Stop generating; close a menu or Settings'), 'Chat'],
  ['1–9', t('Pick a choice (Alt+1–9 while typing)'), 'Chat'],
  ['Ctrl+J', t('Ask about the selection'), 'Writing'],
  ['Ctrl+B / Ctrl+I / Ctrl+E', t('Bold / italic / code'), 'Writing'],
  ['Alt+Enter / Alt+Backspace', t('Accept / reject a suggestion'), 'Writing'],
  ['Alt+↑ / Alt+↓', t('Move a paragraph'), 'Writing'],
  ['Ctrl+F', t('Find in document'), 'Writing']
]

// ——— Bindings ———

const STORE_KEY = 'twilight.keys'
let overrides: Record<string, string> = read()
const listeners = new Set<() => void>()

function read(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? '{}') as Record<string, string>
  } catch {
    return {}
  }
}

function write(next: Record<string, string>): void {
  overrides = next
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(next))
  } catch {
    // Storage unavailable: the binding holds until Tasogare closes.
  }
  listeners.forEach((l) => l())
}

/** A command's current shortcut ("" when it has none). */
export function keysFor(id: string): string {
  return overrides[id] ?? COMMANDS.find((c) => c.id === id)?.keys ?? ''
}

/** Binds `keys` to a command; any other command holding them gives them up. "" clears it. */
export function bind(id: string, keys: string): void {
  const next = { ...overrides, [id]: keys }
  if (keys) for (const c of COMMANDS) if (c.id !== id && keysFor(c.id) === keys) next[c.id] = ''
  write(next)
}

export function resetBindings(): void {
  write({})
}

export function isCustom(id: string): boolean {
  return id in overrides && overrides[id] !== COMMANDS.find((c) => c.id === id)?.keys
}

/** Re-renders when a binding changes. */
export function useBindings(): Record<string, string> {
  return useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    () => overrides
  )
}

// What stands on the keyboard: Strg on a German one. Kept, compared and bound by the English names.
const KEY_NAMES: Readonly<Record<string, string>> = {
  Ctrl: t('Ctrl||a key'),
  Shift: t('Shift||a key'),
  Enter: t('Enter||a key'),
  Space: t('Space||a key'),
  Backspace: t('Backspace||a key')
}
export const keyName = (key: string): string => (Object.hasOwn(KEY_NAMES, key) ? KEY_NAMES[key] : key)
/** "Ctrl+Shift+S" as the keys are called in the chosen language. */
export const keyText = (keys: string): string => keys.split(/\+(?!$)/).map(keyName).join('+')

const CODE_KEYS: Record<string, string> = {
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
  Minus: '-', Equal: '=', Backquote: '`', Space: 'Space'
}

/** The pressed combination as "Ctrl+Alt+Shift+Key", by physical key, so Shift doesn't change the name. */
export function comboOf(e: KeyboardEvent): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null
  const code = e.code
  // Alt with the number pad types a character (Alt+0151 is a dash).
  if (e.altKey && !e.ctrlKey && /^Numpad\d$/.test(code)) return null
  const key = /^Key[A-Z]$/.test(code)
    ? code.slice(3)
    : /^(Digit|Numpad)\d$/.test(code)
      ? code.slice(-1)
      : CODE_KEYS[code] ?? (/^F\d{1,2}$/.test(e.key) ? e.key : e.key.length === 1 ? e.key.toUpperCase() : e.key)
  return [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', key].filter(Boolean).join('+')
}

/** The command bound to this key press, if any is available right now. */
export function commandFor(e: KeyboardEvent): Command | null {
  const combo = comboOf(e)
  if (!combo) return null
  // Plain keys and Shift+key are typing, never commands.
  if (!/^(Ctrl|Alt)\+/.test(combo) && !/^F\d/.test(combo)) return null
  return COMMANDS.find((c) => keysFor(c.id) === combo && (!c.when || c.when())) ?? null
}

/** How well `query` matches `text`: every letter in order, scored for runs and word starts; -1 if not. */
export function fuzzyScore(query: string, text: string): number {
  const q = query.toLowerCase().replace(/\s+/g, '')
  const t = text.toLowerCase()
  if (!q) return 0
  if (t.includes(query.toLowerCase().trim())) return 1000 - t.indexOf(query.toLowerCase().trim())
  let score = 0
  let at = -1
  let run = 0
  for (const ch of q) {
    const next = t.indexOf(ch, at + 1)
    if (next < 0) return -1
    run = next === at + 1 ? run + 1 : 0
    score += 1 + run * 3 + (next === 0 || /[\s/·-]/.test(t[next - 1]) ? 5 : 0)
    at = next
  }
  return score
}
