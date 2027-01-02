import { create } from 'zustand'
import type { CodeFile, CodeMode, CodeResponse, CodeSessionSummary, CodeSessionView } from '@shared/code'
import type { Attachment } from '@shared/types'
import type { ExtraDetail, ExtraView } from '@shared/extras'
import type { OpenChoice, OpenCodeState, StoryBilling, StoryEngineStatus, StoryLogin, StoryRunner, StorySettings } from '@shared/story'
import { draftOf, keepOnly, setAnswer, setDraft } from './sessionDrafts'
import { useStore } from './store'

const api = window.twilight

const message = (err: unknown): string => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

interface CodeState {
  sessions: CodeSessionSummary[]
  /** Deleted sessions of both sides, until restored or deleted for good. */
  trash: CodeSessionSummary[]
  current: CodeSessionView | null
  /** Story mode is on: its sessions are listed, and a new one writes a story. */
  story: boolean
  engine: StoryEngineStatus | null
  /** Whether this version may use a Claude plan or another sign-in, rather than API keys alone. */
  plans: boolean
  loadPlans(): Promise<void>
  accounts: StoryLogin[]
  /** Tasogare's copy of OpenCode; null until it has been asked about. */
  openCode: OpenCodeState | null
  /** What the open session's folder has for an engine besides its own tools; null until it has been asked about. */
  extras: ExtraView[] | null
  loadExtras(): Promise<void>
  showExtra(id: string): Promise<ExtraDetail | null>
  /** Turns one on as it was shown (`seen`), or off with null. */
  setExtra(id: string, seen: string | null): Promise<void>
  loadAccounts(): Promise<void>
  addAccount(name: string): Promise<StoryLogin | null>
  removeAccount(id: string): Promise<void>
  /** Reads how OpenCode stands; `check` looks for a newer one now. */
  loadOpenCode(check?: boolean): Promise<void>
  installOpenCode(): Promise<void>
  goBackOpenCode(): Promise<void>
  signIn(id: string): Promise<void>
  cancelSignIn(): Promise<void>
  signOut(id: string): Promise<void>
  setStory(on: boolean): Promise<void>
  checkEngine(refresh?: boolean): Promise<void>
  setStoryOptions(patch: { runner?: StoryRunner; open?: Partial<OpenChoice>; billing?: StoryBilling; account?: string; model?: string; effort?: string; askSaves?: boolean; choices?: boolean }): Promise<void>
  endCompleting(): Promise<void>
  setStorySettings(patch: Partial<StorySettings>): Promise<void>
  /** Changes what is still to be written in a story; says whether it was. */
  setOpen(items: string[], was: string[]): Promise<boolean>
  /** What runs a coding session, and how Claude Code is paid and set when it does. */
  setAgent(patch: { agent?: 'own' | StoryRunner; summarizeAt?: number; open?: Partial<OpenChoice>; billing?: StoryBilling; account?: string; model?: string; effort?: string }): Promise<void>
  agreeToRules(restart?: boolean): Promise<void>
  init(): Promise<void>
  refresh(): Promise<void>
  open(id: string): Promise<void>
  create(): Promise<void>
  /** Says whether the message was taken. */
  /** While it works, your words wait for its next step. */
  /** With "now", it is read at once when something is being worked on. */
  send(text: string, files?: Attachment[], now?: boolean): Promise<boolean>
  /** Takes back something that waits; null when it was given to it meanwhile. */
  unsay(waiting: string): Promise<{ text: string; files: CodeFile[] } | null>
  sendWaiting(): Promise<void>
  /** Has one that waits read at once. */
  sendAtOnce(waiting: string): Promise<void>
  /** Lets a coding session work in another folder too: one you choose, or one you dropped. */
  addFolder(dropped?: File): Promise<void>
  removeFolder(folder: string): Promise<void>
  respond(response: CodeResponse): Promise<void>
  stop(): Promise<void>
  undo(all: boolean): Promise<void>
  setOptions(patch: { mode?: CodeMode; providerId?: string; modelId?: string; web?: boolean }): Promise<void>
  /** Sends one of a story's messages again, in other words if given; says whether it was taken. */
  sendAgain(entryIndex: number, text?: string): Promise<boolean>
  /** Puts another version of a story's message on the page. */
  showVersion(at: number, n: number): Promise<void>
  /** Sends one of a story's messages to another model, in a copy of the story, and opens that. Says whether it began. */
  tryModel(at: number, choices: Parameters<typeof window.twilight.tryStoryModel>[2], name: string): Promise<boolean>
  nextInTrial(): Promise<void>
  keepTrial(): Promise<void>
  /** Throws the open test away and goes back to its story. */
  dropTrial(): Promise<void>
  /** Takes back an arc nothing was sent in yet; from the copy made for one it goes back to the story. */
  cancelArc(): Promise<void>
  /** Rewinds to before one of your messages; returns its text for the message box. */
  rewind(entryIndex: number): Promise<{ text: string; files: CodeFile[] } | null>
  remove(id: string): Promise<void>
  restore(id: string): Promise<void>
  deleteForever(id: string): Promise<void>
  emptyTrash(): Promise<void>
}

/** Which session was asked for last. */
let opening = 0

const guard = async (fn: () => Promise<void>): Promise<void> => {
  try {
    await fn()
  } catch (err) {
    useStore.getState().setError(message(err))
  }
}

let listening = false
const STORY = 'twilight.storyMode'

export const useCode = create<CodeState>((set, get) => ({
  sessions: [],
  trash: [],
  current: null,
  story: localStorage.getItem(STORY) === '1',
  engine: null,
  plans: false,
  accounts: [],

  loadPlans: () => guard(async () => set({ plans: (await api.getAppInfo()).plans })),

  openCode: null,
  extras: null,

  loadExtras: () =>
    guard(async () => {
      const id = get().current?.id
      const extras = id ? await api.codeExtras(id) : null
      if (get().current?.id === id) set({ extras })
    }),

  showExtra: async (extra) => {
    let detail: ExtraDetail | null = null
    await guard(async () => {
      const id = get().current?.id
      if (id) detail = await api.showCodeExtra(id, extra)
    })
    return detail
  },

  setExtra: async (extra, seen) => {
    await guard(async () => {
      const id = get().current?.id
      const extras = id ? await api.setCodeExtra(id, extra, seen) : null
      if (get().current?.id === id) set({ extras })
    })
    // One that changed while you looked is shown as it is now.
    await get().loadExtras()
  },

  loadOpenCode: (check) => guard(async () => set({ openCode: check ? await api.checkOpenCode(true) : await api.openCodeState() })),
  installOpenCode: () => guard(() => api.installOpenCode()),
  goBackOpenCode: () => guard(async () => set({ openCode: await api.goBackOpenCode() })),
  signIn: (id) => guard(() => api.signInOpenCode(id)),
  cancelSignIn: () => guard(() => api.cancelOpenCodeSignIn()),
  signOut: (id) => guard(() => api.signOutOpenCode(id)),

  async setStory(on) {
    localStorage.setItem(STORY, on ? '1' : '0')
    set({ story: on })
    if (!!get().current?.story === on) return
    set({ current: null })
    const next = get().sessions.find((x) => x.story === on)
    if (next) await get().open(next.id)
  },

  checkEngine: (refresh) =>
    guard(async () => {
      const of = (): string => (get().current?.story ?? get().current?.engine)?.account ?? 'main'
      const account = of()
      // A new Claude may be on Anthropic's list before Claude Code knows it.
      void useStore.getState().refreshModels(refresh).catch(() => {})
      const engine = await api.storyStatus(refresh, account)
      // An answer about an account you've since left is of no use.
      if (of() !== account) return
      set({ engine })
      // Who is signed in decides which plan limit the page may show.
      const open = get().current
      if (!(open?.story ?? open?.engine) || open!.running) return
      const current = await api.openCodeSession(open!.id)
      if (get().current?.id === open!.id && !get().current?.running) set({ current })
    }),

  loadAccounts: () => guard(async () => set({ accounts: await api.storyAccounts() })),

  addAccount: async (name) => {
    let added: StoryLogin | null = null
    await guard(async () => {
      const had = new Set(get().accounts.map((a) => a.id))
      const accounts = await api.addStoryAccount(name)
      set({ accounts })
      added = accounts.find((a) => !had.has(a.id)) ?? null
    })
    return added
  },

  removeAccount: (id) => guard(async () => set({ accounts: await api.removeStoryAccount(id) })),

  setStoryOptions: (patch) =>
    guard(async () => {
      const current = get().current
      if (current) set({ current: await api.setStoryOptions(current.id, patch) })
    }),

  endCompleting: () =>
    guard(async () => {
      const current = get().current
      if (current) set({ current: await api.endCompleting(current.id) })
    }),

  setOpen: async (items, was) => {
    const current = get().current
    if (!current) return false
    try {
      const next = await api.setStoryOpen(current.id, items, was)
      if (get().current?.id === next.id) set({ current: next })
      return true
    } catch (err) {
      useStore.getState().setError(message(err))
      const now = await api.openCodeSession(current.id).catch(() => null)
      if (now && get().current?.id === now.id) set({ current: now })
      return false
    }
  },

  setStorySettings: (patch) =>
    guard(async () => {
      const current = get().current
      if (current) set({ current: await api.setStorySettings(current.id, patch) })
    }),

  setAgent: (patch) =>
    guard(async () => {
      const current = get().current
      if (current) set({ current: await api.setCodeAgent(current.id, patch) })
    }),

  agreeToRules: (restart) =>
    guard(async () => {
      const current = get().current
      if (current) set({ current: await api.agreeToStoryRules(current.id, restart) })
    }),

  async init() {
    if (!listening) {
      listening = true
      // The engine pushes the whole session after each step, and the reply's text as it streams.
      api.onCode((event) => {
        const current = get().current
        if (event.kind === 'list') void get().refresh()
        else if (event.kind === 'opencode') void get().loadOpenCode()
        else if (event.kind === 'view' && current?.id === event.view.id) set({ current: event.view })
        else if (event.kind === 'text' && current?.id === event.sessionId) {
          const entries = [...current.entries]
          const last = entries.at(-1)
          if (last?.kind === 'assistant') entries[entries.length - 1] = { ...last, text: last.text + event.delta }
          else entries.push({ kind: 'assistant', text: event.delta })
          set({ current: { ...current, entries } })
        } else if (event.kind === 'scene' && current?.id === event.sessionId)
          set({ current: { ...current, entries: current.entries.map((e) => (e.kind === 'scene' && e.id === event.id ? { ...e, text: e.text + event.delta } : e)) } })
      })
    }
    const turn = opening
    await get().refresh()
    const first = get().sessions.find((x) => x.story === get().story)
    // Not over one you clicked while the list was loading: what you type next belongs there.
    if (!get().current && first && turn === opening) await get().open(first.id)
  },

  async refresh() {
    const [sessions, trash] = await Promise.all([api.listCodeSessions(), api.listCodeTrash()])
    // What you had typed in one stays while it is in the trash.
    keepOnly(new Set([...sessions, ...trash].map((x) => x.id)))
    // A session deleted elsewhere (another window, a test) closes here too.
    const current = get().current
    set({ sessions, trash, current: current && !sessions.some((x) => x.id === current.id) ? null : current })
  },

  open: (id) =>
    guard(async () => {
      const turn = ++opening
      const current = await api.openCodeSession(id)
      // You've gone to another one since: the last click counts, not the last answer.
      if (turn !== opening) return
      // Opened from elsewhere, a session brings its own mode along.
      set({ current, story: !!current.story })
    }),

  create: () =>
    guard(async () => {
      opening++
      const view = await api.newCodeSession(get().story)
      if (view) set({ current: view })
      await get().refresh()
    }),

  addFolder: (dropped) =>
    guard(async () => {
      const id = get().current?.id
      const view = id ? await (dropped ? api.dropCodeFolder(id, dropped) : api.addCodeFolder(id)) : null
      if (view && get().current?.id === id) set({ current: view })
    }),

  removeFolder: (folder) =>
    guard(async () => {
      const id = get().current?.id
      const view = id ? await api.removeCodeFolder(id, folder) : null
      if (view && get().current?.id === id) set({ current: view })
    }),

  async unsay(waiting) {
    let back: { text: string; files: CodeFile[] } | null = null
    await guard(async () => {
      const id = get().current?.id
      const out = id ? await api.unsayCode(id, waiting) : null
      if (!out) return
      if (get().current?.id === out.view.id) set({ current: out.view })
      back = { text: out.text, files: out.files }
    })
    return back
  },

  sendWaiting: () =>
    guard(async () => {
      const id = get().current?.id
      const view = id ? await api.sendWaitingCode(id) : null
      if (view && get().current?.id === view.id) set({ current: view })
    }),

  sendAtOnce: (waiting) =>
    guard(async () => {
      const id = get().current?.id
      const view = id ? await api.sendCodeAtOnce(id, waiting) : null
      if (view && get().current?.id === view.id) set({ current: view })
    }),

  async send(text, files, now) {
    let sent = false
    await guard(async () => {
      const current = get().current
      if (!current) return
      set({ current: await api.sendCode(current.id, text, files, now) })
      sent = true
    })
    return sent
  },

  respond: (response) =>
    guard(async () => {
      const current = get().current
      if (!current?.pending) return
      await api.respondCode(current.id, current.pending.id, response)
      setAnswer(current.id, current.pending.id, '')
    }),

  stop: () =>
    guard(async () => {
      const current = get().current
      if (current) await api.stopCode(current.id)
    }),

  undo: (all) =>
    guard(async () => {
      const current = get().current
      const view = current && (await api.undoCode(current.id, all))
      if (view && get().current?.id === view.id) set({ current: view })
    }),

  setOptions: (patch) =>
    guard(async () => {
      const current = get().current
      if (current) set({ current: await api.setCodeOptions(current.id, patch) })
    }),

  async sendAgain(entryIndex, text) {
    let sent = false
    await guard(async () => {
      const current = get().current
      if (!current) return
      const view = await api.sendCodeAgain(current.id, entryIndex, text)
      if (get().current?.id === view.id) set({ current: view })
      sent = true
    })
    return sent
  },

  showVersion: (at, n) =>
    guard(async () => {
      const current = get().current
      const view = current && (await api.showCodeVersion(current.id, at, n))
      if (view && get().current?.id === view.id) set({ current: view })
    }),

  async tryModel(at, choices, name) {
    let begun = false
    await guard(async () => {
      const from = get().current
      if (!from) return
      const view = await api.tryStoryModel(from.id, at, choices, name)
      begun = true
      if (get().current?.id === from.id) set({ current: view })
      await get().refresh()
    })
    return begun
  },

  nextInTrial: () =>
    guard(async () => {
      const id = get().current?.id
      const view = id ? await api.nextInStoryTrial(id) : null
      if (view && get().current?.id === id) set({ current: view })
    }),

  keepTrial: () =>
    guard(async () => {
      const id = get().current?.id
      const view = id ? await api.keepStoryTrial(id) : null
      if (view && get().current?.id === id) set({ current: view })
    }),

  dropTrial: () =>
    guard(async () => {
      const current = get().current
      if (!current?.trial) return
      await api.dropStoryTrial(current.id)
      if (get().sessions.some((x) => x.id === current.trial!.of)) await get().open(current.trial.of)
      await get().refresh()
    }),

  cancelArc: () =>
    guard(async () => {
      const id = get().current?.id
      if (!id) return
      const written = draftOf(id)
      const view = await api.cancelStoryArc(id)
      // What you had written in the copy and not sent goes along, unless something waits there already.
      if (view && view.id !== id && written && !draftOf(view.id)) setDraft(view.id, written)
      if (get().current?.id === id) set({ current: view })
      await get().refresh()
    }),

  async rewind(entryIndex) {
    const current = get().current
    if (!current) return null
    try {
      const { view, text, files } = await api.rewindCode(current.id, entryIndex)
      if (get().current?.id === view.id) set({ current: view })
      return { text, files }
    } catch (err) {
      useStore.getState().setError(message(err))
      return null
    }
  },

  remove: (id) =>
    guard(async () => {
      await api.deleteCodeSession(id)
      if (get().current?.id === id) set({ current: null })
      await get().refresh()
      const next = get().sessions.find((x) => x.story === get().story)
      if (!get().current && next) await get().open(next.id)
    }),

  restore: (id) =>
    guard(async () => {
      await api.restoreCodeSession(id)
      await get().refresh()
    }),

  deleteForever: (id) =>
    guard(async () => {
      await api.deleteCodeSessionForever(id)
      await get().refresh()
    }),

  emptyTrash: () =>
    guard(async () => {
      await api.emptyCodeTrash(get().story)
      await get().refresh()
    })
}))
