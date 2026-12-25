import type { McpServerView } from '@shared/mcp'
import { create } from 'zustand'
import type {
  ArenaVote,
  ArenaWinner,
  Attachment,
  ChatFolder,
  ChatSettings,
  ModelOptions,
  WorkspacePatch,
  ConversationSummary,
  ConversationView,
  DeletionView,
  ModelInfo,
  NodeView,
  Pane,
  ProviderConfig,
  SendTarget,
  UpdateState
} from '@shared/types'
import { chatBegun, chatBox, chatGone, draftOf, NEW_CHAT } from './sessionDrafts'
import { clearStream } from './stream'
import { setCustomPrices, type CustomPrice } from '@shared/pricing'
import { t } from '@/words'

export type Mode = 'chat' | 'write' | 'judge' | 'insights' | 'code'
/** A floating panel over everything: the command menu, the shortcut sheet, search or the persona chooser. */
export type Overlay = 'commands' | 'shortcuts' | 'search' | 'personas' | 'branches' | 'multiverse' | null

const api = window.twilight

export interface Undo {
  label: string
  run: () => Promise<void>
  scope: 'chat' | 'app'
}

interface State {
  conversations: ConversationSummary[]
  folders: ChatFolder[]
  trash: ConversationSummary[]
  current: ConversationView | null
  models: ModelInfo[]
  providers: ProviderConfig[]
  /** MCP servers from Settings → Tools, with how each is doing. */
  mcpServers: McpServerView[]
  defaults: ChatSettings | null
  /** Where the composer sends while split compare is open. */
  target: SendTarget
  /** Split compare shows the panes' latest replies as a word diff of each other (view only). */
  splitDiff: boolean
  setSplitDiff(on: boolean): void
  mode: Mode
  sidebarOpen: boolean
  settingsOpen: boolean
  /** The first-run welcome (also replayable from Settings → About). */
  welcomeOpen: boolean
  setWelcomeOpen(open: boolean): void
  /** The Settings section to open on. */
  settingsSection: string | null
  /** Your own prices (Settings → Prices); costs re-render when they change. */
  prices: CustomPrice[]
  setPrices(list: CustomPrice[]): Promise<void>
  overlay: Overlay
  /** A message to scroll to and highlight once its chat shows (a search result). */
  flash: string | null
  revealMessage(conversationId: string, nodeId: string): Promise<void>
  /** What search opens with (from the command menu). */
  searchQuery: string
  setOverlay(overlay: Overlay, searchQuery?: string): void
  /** The message of yours whose replies the multiverse panel shows side by side. */
  multiverseFor: string | null
  /** A new version of a reply that keeps it up to `prefix` and writes on from there (Confidence). */
  branchFromWord(nodeId: string, prefix: string): Promise<void>
  /** Opens the multiverse panel on a message (or a reply's message); `setup` opens it on choosing what to write. */
  openMultiverse(nodeId: string, setup?: boolean): void
  /** The panel starts on its setup (how many drafts, and their messages) rather than the drafts. */
  multiverseSetup: boolean
  /** Writes drafts of a reply: `prompts` gives each its own message (the same message where it's unchanged). */
  writeDrafts(userNodeId: string, count: number, prompts?: string[]): Promise<void>
  updates: UpdateState | null
  error: string | null
  /** The current chat's recently deleted messages, newest first. */
  deletions: DeletionView[]
  /**
   * The last undoable action, offered in a toast until it times out. A message's undo belongs to
   * its chat ("chat") and goes when another chat opens; the rest ("app") stay.
   */
  undo: Undo | null
  offerUndo(label: string, run: () => Promise<void>, scope?: Undo['scope']): void
  runUndo(): Promise<void>

  /** Loads what the window lists, then opens the last chat, or the start page with no chat open. */
  init(open: 'chat' | 'page'): Promise<void>
  refreshList(): Promise<void>
  refreshModels(refresh?: boolean): Promise<void>
  open(id: string): Promise<void>
  /** The Chats button: the chat view shows its sky and nothing of a chat, and no chat is open. */
  sky: boolean
  /** The bare sky as the start page: a greeting and the places to go, until you choose one. */
  start: boolean
  /** The start page: the bare sky with a greeting and the places to go. */
  showStart(): void
  showSky(): void
  /** A chat has just come in under the bare sky, so its parts ease in rather than appear. */
  arriving: boolean
  newChat(folderId?: string | null): Promise<void>
  /** A new chat set up from a persona: its system prompt, and its model and choice cards when it has them. */
  newChatFromPersona(personaId: string, folderId?: string | null): Promise<void>
  createFolder(name: string): Promise<void>
  renameFolder(id: string, name: string): Promise<void>
  toggleFolder(id: string): Promise<void>
  deleteFolder(id: string): Promise<void>
  moveChat(id: string, folderId: string | null): Promise<void>
  pinChat(id: string, pinned: boolean): Promise<void>
  /** Sends to the composer's target, or to `target` when given (a choice card sends to its own pane). */
  /** Both say whether it was taken: a refused one leaves the words where they were typed. */
  send(text: string, attachments?: Attachment[], target?: SendTarget): Promise<boolean>
  updateWorkspace(id: string, patch: WorkspacePatch): Promise<void>
  regenerate(nodeId: string, pane: Pane): Promise<void>
  switchBranch(nodeId: string, direction: -1 | 1, pane: Pane): Promise<void>
  deleteMessage(nodeId: string, kind: 'single' | 'below', pane: Pane): Promise<void>
  restoreDeletion(deletionId: string, pane?: Pane): Promise<void>
  refreshDeletions(): Promise<void>
  editMessage(nodeId: string, text: string, pane: Pane, send?: boolean): Promise<boolean>
  setAttachmentRemoved(nodeId: string, index: number, removed: boolean): Promise<void>
  dismissUndo(): void
  stop(target?: SendTarget): Promise<void>
  /** Says whether it was saved. */
  updateSettings(patch: Partial<ChatSettings>, pane?: Pane): Promise<boolean>
  cloneIntoSplit(nodeId?: string): Promise<void>
  /** The blind arena in a split chat: on shuffles the two models and hides which is which. */
  setBlind(on: boolean): Promise<void>
  /** Votes on the blind round; the vote (with who was who) shows until the next round. */
  voteArena(winner: ArenaWinner): Promise<void>
  arenaReveal: ArenaVote | null
  closeSplit(keep: Pane): Promise<void>
  /** Opens a new chat holding this one up to `nodeId`. */
  branchToNewChat(nodeId: string, pane?: Pane): Promise<void>
  setTarget(target: SendTarget): void
  setMode(mode: Mode): void
  setDefaultModel(providerId: string, modelId: string): Promise<void>
  deleteChat(id: string): Promise<void>
  refreshTrash(): Promise<void>
  restoreChat(id: string): Promise<void>
  deleteForever(id: string): Promise<void>
  emptyTrash(): Promise<void>
  renameChat(id: string, title: string): Promise<void>
  applyDone(conversationId: string, node: NodeView, asked?: NodeView): void
  setProviders(providers: ProviderConfig[]): void
  /** Puts another of a provider's saved API keys in use, and says so with a way back. */
  switchKey(providerId: string, keyId: string): Promise<void>
  toggleSidebar(): void
  setSettingsOpen(open: boolean, section?: string): void
  setError(error: string | null): void
}

async function guard<T>(set: (s: Partial<State>) => void, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (err) {
    set({ error: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err) })
    return undefined
  }
}

/** What waited for a new chat when Tasogare started. */
const waiting = draftOf(NEW_CHAT)

/** The untouched chat that was open when the sky was shown by itself; the main process checks it is still empty before reusing it. */
let spare: string | null = null

export const useStore = create<State>((set, get) => {
  /** Runs a conversation call and shows its result. */
  const ask = async (fn: (id: string) => Promise<ConversationView>): Promise<boolean> => {
    const current = get().current
    if (!current) return false
    const view = await guard(set, () => fn(current.id))
    if (view && get().current?.id === view.id) set({ current: view })
    return !!view
  }
  const withCurrent = async (fn: (id: string) => Promise<ConversationView>): Promise<void> => void (await ask(fn))

  const appUndo = (): Undo | null => (get().undo?.scope === 'app' ? get().undo : null)

  return {
    conversations: [],
    folders: [],
    trash: [],
    current: null,
    sky: false,
    start: false,
    arriving: false,
    models: [],
    providers: [],
    mcpServers: [],
    defaults: null,
    target: 'both',
    splitDiff: false,
    mode: 'chat',
    sidebarOpen: true,
    settingsOpen: false,
    welcomeOpen: false,
    settingsSection: null,
    overlay: null,
    prices: [],
    searchQuery: '',
    multiverseFor: null,
    multiverseSetup: false,
    flash: null,
    updates: null,
    error: null,
    deletions: [],
    undo: null,

    async init(open) {
      const [conversations, folders, providers, defaults] = await Promise.all([
        api.listConversations(),
        api.listFolders(),
        api.listProviders(),
        api.getDefaults()
      ])
      set({ conversations, folders, providers, defaults })
      void api.getPrices().then((prices) => {
        setCustomPrices(prices)
        set({ prices })
      })
      if (!(await api.getWelcomed())) set({ welcomeOpen: true })
      window.twilight.onUpdate((updates) => set({ updates }))
      window.twilight.onMcp((mcpServers) => set({ mcpServers }))
      void window.twilight.listMcpServers().then((mcpServers) => set({ mcpServers }))
      void api.getUpdateState().then((updates) => set({ updates }))
      void get().refreshTrash()
      if (open === 'page') get().showStart()
      else if (conversations[0]) {
        await get().open(conversations[0].id)
        // What you've typed while the chat was opening goes into it.
        if (get().current && draftOf(NEW_CHAT) !== waiting) chatBegun(get().current!.id)
      }
      void get().refreshModels()
    },

    async refreshList() {
      set({ conversations: await api.listConversations() })
    },

    async refreshModels(refresh = false) {
      set({ models: await api.listModels(refresh) })
    },

    async open(id) {
      const view = await guard(set, () => api.openConversation(id))
      if (view) {
        set({ current: view, undo: appUndo(), arenaReveal: null })
        void get().refreshDeletions()
      }
    },

    async revealMessage(conversationId, nodeId) {
      set({ mode: 'chat', settingsOpen: false })
      const view = await guard(set, () => api.revealMessage(conversationId, nodeId))
      if (!view) return
      set({ current: view, undo: appUndo(), flash: nodeId })
      void get().refreshDeletions()
    },

    showSky() {
      const current = get().current
      // An untouched chat left behind is the one the next New chat sets up, so empty chats do not pile up.
      if (current && current.path.length === 0 && !current.split) spare = current.id
      set({ current: null, sky: true, start: false, arriving: false, deletions: [], undo: appUndo(), arenaReveal: null })
    },

    showStart() {
      set({ mode: 'chat', settingsOpen: false })
      get().showSky()
      set({ start: true })
    },

    async newChat(folderId = null) {
      const current = get().current
      // Reuse an untouched chat instead of piling up empty ones. It's set up afresh for where it
      // now goes: only moving it once left a workspace's chat without the workspace's system prompt.
      const untouched = current ? (current.path.length === 0 && !current.split ? current.id : null) : spare
      const box = chatBox(current?.id)
      const before = { box, text: draftOf(box) }
      const view = await guard(set, () => api.createConversation(folderId, null, untouched))
      if (!view) return
      chatBegun(view.id, before)
      set({ current: view, deletions: [], undo: appUndo() })
      await get().refreshList()
    },

    async newChatFromPersona(personaId, folderId = null) {
      const current = get().current
      const untouched = current ? (current.path.length === 0 && !current.split ? current.id : null) : spare
      const box = chatBox(current?.id)
      const before = { box, text: draftOf(box) }
      const view = await guard(set, () => api.createConversation(folderId, personaId, untouched))
      if (!view) return
      chatBegun(view.id, before)
      set({ current: view, deletions: [], undo: appUndo() })
      await get().refreshList()
    },

    async createFolder(name) {
      set({ folders: await api.createFolder(name) })
    },
    async renameFolder(id, name) {
      set({ folders: await api.renameFolder(id, name) })
    },
    async toggleFolder(id) {
      const folder = get().folders.find((f) => f.id === id)
      if (folder) set({ folders: await api.setFolderCollapsed(id, !folder.collapsed) })
    },
    async deleteFolder(id) {
      // Undo rebuilds the workspace with its settings and files its chats back into it.
      const folder = get().folders.find((f) => f.id === id)
      const chats = get().conversations.filter((c) => c.folderId === id).map((c) => c.id)
      set({ folders: await api.deleteFolder(id) })
      await get().refreshList()
      if (!folder) return
      get().offerUndo(t('Workspace “{name}” deleted', { name: folder.name }), async () => {
        const before = new Set((await api.listFolders()).map((f) => f.id))
        const after = await api.createFolder(folder.name)
        const made = after.find((f) => !before.has(f.id))
        if (!made) return
        const { id: _id, name: _name, collapsed: _c, ...config } = folder
        set({ folders: await api.updateWorkspace(made.id, config) })
        for (const chat of chats) await api.moveConversation(chat, made.id)
        await get().refreshList()
      })
    },
    async moveChat(id, folderId) {
      const before = get().conversations.find((c) => c.id === id)?.folderId ?? null
      if (before === folderId) return
      await api.moveConversation(id, folderId)
      await get().refreshList()
      const where = folderId ? (get().folders.find((f) => f.id === folderId)?.name ?? 'workspace') : 'Recent'
      get().offerUndo(t('Moved to {where}', { where }), async () => {
        await api.moveConversation(id, before)
        await get().refreshList()
      })
    },
    async pinChat(id, pinned) {
      await api.pinConversation(id, pinned)
      await get().refreshList()
    },

    async send(text, attachments = [], explicit) {
      if (!get().current) {
        await get().newChat()
        if (!get().current) return false
      }
      const target = get().current!.split ? (explicit ?? get().target) : 'a'
      const sent = await ask((id) => api.send(id, text, target, attachments))
      await get().refreshList()
      return sent
    },

    async updateWorkspace(id, patch) {
      set({ folders: await api.updateWorkspace(id, patch) })
    },

    regenerate: (nodeId, pane) => withCurrent((id) => api.regenerate(id, nodeId, pane)),
    branchFromWord: (nodeId, prefix) => withCurrent((id) => api.branchFromWord(id, nodeId, prefix)),
    openMultiverse(nodeId, setup = false) {
      const node = get().current?.path.find((n) => n.id === nodeId)
      const userId = node?.role === 'assistant' ? node.parentId : nodeId
      if (userId) set({ multiverseFor: userId, multiverseSetup: setup, overlay: 'multiverse' })
    },
    writeDrafts: (userNodeId, count, prompts) => withCurrent((id) => api.drafts(id, userNodeId, count, prompts)),
    switchBranch: (nodeId, direction, pane) => withCurrent((id) => api.switchBranch(id, nodeId, direction, pane)),

    async deleteMessage(nodeId, kind, pane) {
      // Refused while a reply is written: the newest deletion is then an older one, not this.
      if (!(await ask((id) => api.deleteMessage(id, nodeId, kind, pane)))) return
      await get().refreshDeletions()
      const latest = get().deletions[0]
      if (latest) get().offerUndo(kind === 'below' ? t('Deleted {count} messages', { count: latest.count }) : t('Message deleted'), () => get().restoreDeletion(latest.id, pane), 'chat')
    },
    async restoreDeletion(deletionId, pane = 'a') {
      set({ undo: null })
      await withCurrent((id) => api.restoreDeletion(id, deletionId, pane))
      await get().refreshDeletions()
    },
    async refreshDeletions() {
      const current = get().current
      if (!current) return set({ deletions: [] })
      const deletions = await guard(set, () => api.listDeletions(current.id))
      if (deletions && get().current?.id === current.id) set({ deletions })
    },
    editMessage: (nodeId, text, pane, send = true) => ask((id) => api.editMessage(id, nodeId, text, pane, send)),
    setAttachmentRemoved: (nodeId, index, removed) => withCurrent((id) => api.setAttachmentRemoved(id, nodeId, index, removed)),
    dismissUndo: () => set({ undo: null }),
    offerUndo: (label, run, scope = 'app') => set({ undo: { label, run, scope } }),
    async runUndo() {
      const undo = get().undo
      set({ undo: null })
      await undo?.run()
    },

    async stop(target = 'both') {
      const current = get().current
      if (current) await api.stop(current.id, target)
    },

    async updateSettings(patch, pane = 'a') {
      if (pane === 'a' && (patch.modelId || patch.providerId)) {
        const defaults = await guard(set, () =>
          api.setDefaults({
            ...(patch.modelId ? { modelId: patch.modelId } : {}),
            ...(patch.providerId ? { providerId: patch.providerId } : {})
          })
        )
        if (!defaults) return false
        set({ defaults })
      }
      return ask((id) => api.updateChatSettings(id, patch, pane))
    },

    cloneIntoSplit: (nodeId) => withCurrent((id) => api.cloneIntoSplit(id, nodeId)),
    setBlind: (on) => (set({ arenaReveal: null }), withCurrent((id) => api.setBlind(id, on))),
    async voteArena(winner) {
      const id = get().current?.id
      if (!id) return
      const result = await guard(set, () => api.voteArena(id, winner))
      if (result && get().current?.id === id) set({ current: result.view, arenaReveal: result.vote })
    },
    arenaReveal: null,
    // Closing the split also ends the differences view, so the next split starts plain.
    closeSplit: (keep) => (set({ splitDiff: false }), withCurrent((id) => api.closeSplit(id, keep))),
    async branchToNewChat(nodeId, pane = 'a') {
      const current = get().current
      if (!current) return
      const view = await guard(set, () => api.branchToNewChat(current.id, nodeId, pane))
      if (!view) return
      set({ current: view, deletions: [], undo: appUndo() })
      await get().refreshList()
    },
    setTarget: (target) => set({ target }),
    setSplitDiff: (splitDiff) => set({ splitDiff }),
    // Switching tabs leaves Settings, so the tab you picked is what you see.
    setMode: (mode) => set({ mode, settingsOpen: false }),
    async setDefaultModel(providerId, modelId) {
      set({ defaults: await api.setDefaults({ providerId, modelId }) })
    },

    async deleteChat(id) {
      const title = get().conversations.find((c) => c.id === id)?.title ?? 'Chat'
      await api.deleteConversation(id)
      const conversations = await api.listConversations()
      set({ conversations })
      await get().refreshTrash()
      if (get().current?.id === id) {
        set({ current: null, deletions: [], undo: null })
        if (conversations[0]) await get().open(conversations[0].id)
      }
      get().offerUndo(t('“{what}” moved to the trash', { what: title.length > 40 ? `${title.slice(0, 39)}…` : title }), async () => {
        await get().restoreChat(id)
        await get().open(id)
      })
    },

    async refreshTrash() {
      set({ trash: await api.listTrash() })
    },
    async restoreChat(id) {
      await api.restoreConversation(id)
      await Promise.all([get().refreshList(), get().refreshTrash()])
    },
    async deleteForever(id) {
      await api.deleteForever(id)
      chatGone(id)
      await get().refreshTrash()
    },
    async emptyTrash() {
      const gone = await api.listTrash()
      await api.emptyTrash()
      gone.forEach((c) => chatGone(c.id))
      await get().refreshTrash()
    },

    async renameChat(id, title) {
      await api.renameConversation(id, title)
      if (get().current?.id === id) set({ current: { ...get().current!, title } })
      await get().refreshList()
    },

    applyDone(conversationId, node, asked) {
      const current = get().current
      if (current?.id === conversationId) {
        const swap = (path: NodeView[]): NodeView[] => path.map((n) => (n.id === node.id ? node : asked && n.id === asked.id ? asked : n))
        set({
          current: {
            ...current,
            path: swap(current.path),
            split: current.split ? { ...current.split, path: swap(current.split.path) } : null
          }
        })
      }
      clearStream(node.id)
      void get().refreshList()
    },

    setProviders: (providers) => set({ providers }),

    async switchKey(providerId, keyId) {
      const before = get().providers.find((p) => p.id === providerId)?.keys?.find((k) => k.active)
      const providers = await guard(set, () => api.useProviderKey(providerId, keyId))
      if (!providers) return
      set({ providers })
      const now = providers.find((p) => p.id === providerId)
      const name = now?.keys?.find((k) => k.active)?.name
      if (before && before.id !== keyId) get().offerUndo(t('{what} now uses the key {name}', { what: now?.name ?? '', name: name ?? '' }), () => get().switchKey(providerId, before.id))
      // The other account may list other models.
      await get().refreshModels(true)
      set({ providers: await api.listProviders() })
    },
    toggleSidebar: () => set({ sidebarOpen: !get().sidebarOpen }),
    setWelcomeOpen: (open) => {
      set({ welcomeOpen: open })
      if (!open) void api.setWelcomed()
    },
    async setPrices(list) {
      setCustomPrices(list)
      set({ prices: list })
      set({ prices: await api.setPrices(list) })
    },
    setOverlay: (overlay, searchQuery = '') => set({ overlay, searchQuery }),
    setSettingsOpen: (open, section) => set({ settingsOpen: open, settingsSection: section ?? null }),
    setError: (error) => set({ error })
  }
})

// Chat and Code share one tab, and its button opens whichever side you were on last, however you
// got there (the switch, a shortcut, search, the command menu). Kept per install like the theme.
const SIDE_KEY = 'twilight.chatSide'
export type Side = 'chat' | 'code'
export function lastSide(): Side {
  try {
    return localStorage.getItem(SIDE_KEY) === 'code' ? 'code' : 'chat'
  } catch {
    return 'chat'
  }
}
useStore.subscribe((s, before) => {
  if (s.mode === before.mode || (s.mode !== 'chat' && s.mode !== 'code')) return
  try {
    localStorage.setItem(SIDE_KEY, s.mode)
  } catch {
    // Storage unavailable: the side holds for this session.
  }
})

// However a chat comes to be open under the bare sky (New chat, the list, search, a persona), the
// sky stops being bare and the chat is marked as arriving, in one step with the chat itself.
useStore.subscribe((s) => {
  if (s.sky && s.current) useStore.setState({ sky: false, start: false, arriving: true })
  // Going to another section is a choice too: the Chat tab then shows the sky by itself.
  else if (s.start && s.mode !== 'chat') useStore.setState({ start: false })
})

export function modelName(models: ModelInfo[], id: string | undefined): string {
  if (!id) return t('No model')
  const known = models.find((m) => m.id === id)?.name
  if (known) return known
  // Offline or before the model list loads: "claude-opus-5-5" reads as "Claude Opus 5.5".
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?$/.exec(id)
  return m ? t('Claude {what}{what2} {what3}{what4}', { what: m[1][0].toUpperCase(), what2: m[1].slice(1), what3: m[2], what4: m[3] ? `.${m[3]}` : '' }) : id
}

/** What the selected model accepts; falls back to the provider's conventions before the list loads. */
export function optionsFor(models: ModelInfo[], providers: ProviderConfig[], providerId: string, modelId: string): ModelOptions {
  const known = models.find((m) => m.providerId === providerId && m.id === modelId)?.options
  if (known) return known
  const claude = providers.find((p) => p.id === providerId)?.kind === 'anthropic'
  return claude
    ? { efforts: ['low', 'medium', 'high', 'xhigh', 'max'], effortParam: 'anthropic', effortsFromProvider: false, adaptiveThinking: true, temperature: false, caching: true }
    : { efforts: ['low', 'medium', 'high'], effortParam: 'reasoning_effort', effortsFromProvider: false, adaptiveThinking: false, temperature: true, caching: false }
}

/** The path and settings shown in a pane. */
export function paneOf(current: ConversationView, pane: Pane): { path: NodeView[]; settings: ChatSettings } {
  return pane === 'b' && current.split ? current.split : { path: current.path, settings: current.settings }
}

// What fails in the list of chats is said, as everywhere else.
const said = <A extends unknown[]>(act: (...args: A) => Promise<void>) => async (...args: A): Promise<void> => void (await guard(useStore.setState, () => act(...args)))
{
  const s = useStore.getState()
  useStore.setState({
    createFolder: said(s.createFolder),
    renameFolder: said(s.renameFolder),
    toggleFolder: said(s.toggleFolder),
    deleteFolder: said(s.deleteFolder),
    moveChat: said(s.moveChat),
    pinChat: said(s.pinChat),
    setDefaultModel: said(s.setDefaultModel),
    deleteChat: said(s.deleteChat),
    restoreChat: said(s.restoreChat),
    deleteForever: said(s.deleteForever),
    emptyTrash: said(s.emptyTrash),
    renameChat: said(s.renameChat),
    runUndo: said(s.runUndo),
    stop: said(s.stop)
  })
}
