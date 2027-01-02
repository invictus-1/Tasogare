// Types shared by the main process, the preload bridge and the renderer.

import type { AttachmentKind } from './attachments'
import type { Theme } from './themes'
import type { CodeEvent, CodeFile, CodeMode, CodeResponse, CodeSessionSummary, CodeSessionView, DiffLine } from './code'
import type { ExtraDetail, ExtraView } from './extras'
import type { ArcFile, ArcKind, ArcWaiting, EngineView, OpenChoice, OpenCodeState, StoryArcs, StoryBilling, StoryConflicts, StoryEngineStatus, StoryContext, StoryDoc, StoryLogin, StoryMemory, StoryPanel, StoryPlace, StoryReady, StoryRunner, StorySettings } from './story'
import type { BackupInfo, BackupSettings, DataInfo, OldCopies } from './backups'
import type { LibraryHit, LibrarySettings, LibraryStatus, ScoutCaseResult, ScoutResult } from './docLibrary'
import type { HubModel, HubVariant, LocalModelOptions, LocalState } from './localModels'
import type { GeneratedImage, ImageConfig, McpServerInput, McpServerView, ToolApproval, ToolApprovalResponse, ToolStep } from './mcp'
import type { CustomPrice } from './pricing'
import type { ChoiceSet } from './choices'
import type { BranchMap } from './branchMap'
import type { ReplyConfidence, Samplers } from './confidence'
import type { VoiceState } from './voice'
import type { ProblemLog } from './problems'
import type { BattleSetup, BattleSummary, BattleView } from './battle'
import type { ModelFallback } from './fallback'
import type { AiConfig, AiState, InsightsSummary, StoryOptions, StoryPlan, TrackedCharacter } from './insights'
import type { JudgeInput, Judgment, JudgmentSummary, Leaderboard, Rubric } from './judge'
import type { Library, Persona, SavedPrompt } from './library'
import type { Wrapped, WrappedOpen, WrappedYear } from './wrapped'
import type { Lang, LangChoice } from './words'

export type ProviderKind = 'anthropic' | 'openai'

export type DraftItem = { file: Attachment } | { saved: CodeFile }
export type DraftResult = { token: string; items: { file?: CodeFile; error?: string }[] }

export interface ProviderConfig {
  /** Restored with a new address. Only explicit review reconnects it. */
  reviewAddress?: boolean
  id: string
  kind: ProviderKind
  name: string
  /** OpenAI-compatible servers only, e.g. http://localhost:11434/v1 */
  baseUrl?: string
  enabled: boolean
  /** True when an API key is stored (the key itself never leaves the main process). */
  hasKey?: boolean
  /** The API keys saved for this provider, by name; one is in use. */
  keys?: ProviderKey[]
  /** The models you chose to show in the picker; anything else the provider lists starts hidden. */
  shownModels?: string[]
  /** Older setting (before models started hidden): models hidden from the picker. */
  hiddenModels?: string[]
  /** Your own names for models, by model id. */
  labels?: Record<string, string>
  /** Model ids added by hand (for servers that don't list everything). */
  customModels?: string[]
  /** The last time Tasogare talked to this provider, and how it went. */
  status?: ProviderStatus
}

/** A saved API key as the window lists it: its name and last four characters, never the key. */
export interface ProviderKey {
  id: string
  name: string
  tail?: string
  active: boolean
}

export interface ProviderStatus {
  ok: boolean
  /** "12 models" or the provider's own error message. */
  message: string
  at: number
}

/**
 * What a model accepts, fetched from the provider where it says (the Anthropic Models API reports
 * effort levels and thinking modes per model) and filled from known conventions where it doesn't.
 */
export interface ModelOptions {
  /** Effort / reasoning levels in the provider's own names, in order; empty if not supported. */
  efforts: string[]
  /** How the effort is sent: Anthropic output_config.effort, OpenAI reasoning_effort, OpenRouter reasoning.effort. */
  effortParam: 'anthropic' | 'reasoning_effort' | 'openrouter' | null
  /** The level used when none is chosen, when known. */
  defaultEffort?: string
  /** Whether effort levels came from the provider itself rather than a convention. */
  effortsFromProvider: boolean
  /** Adaptive thinking (Claude) with a summarized/omitted display choice. */
  adaptiveThinking: boolean
  temperature: boolean
  /** Largest output in tokens, when known. */
  maxOutput?: number
  caching: boolean
  /** The model answers with pictures (OpenRouter lists it); they're asked for and kept with the reply. */
  imageOutput?: boolean
}

export interface ModelInfo {
  id: string
  providerId: string
  name: string
  local: boolean
  contextWindow?: number
  options?: ModelOptions
  /** Abilities the provider reports for this model (Vision, Thinking, Tools, PDF input…). */
  capabilities?: string[]
  /** Hidden from the model picker (Providers page setting). */
  hidden?: boolean
  /** The provider's own name for the model, when a custom label replaced it. */
  originalName?: string
  /** Added by hand rather than listed by the provider. */
  custom?: boolean
}

export type CacheTtl = '5m' | '1h'

export interface ChatSettings {
  providerId: string
  modelId: string
  /** Sent with every request. Editable any time; a change restarts the prompt cache. */
  systemPrompt: string
  /** The provider's own level name (e.g. "high"); null = the model's default. */
  effort: string | null
  /** Claude: return a readable summary of the thinking, short titles while it thinks, or nothing. */
  thinkingDisplay: 'summarized' | 'titles' | 'omitted'
  caching: boolean
  cacheTtl: CacheTtl
  showThinking: boolean
  /** Only for models that accept it; the Claude API no longer takes sampling parameters. */
  temperature: number | null
  /** null = the largest the model allows (capped at 64k for Claude), or the server default. */
  maxTokens: number | null
  /** Send only the latest N messages; null = the whole conversation. */
  messageLimit: number | null
  /** JSON merged into the request body last, for anything the panel doesn't cover. */
  extraParams: string
  /** Keep the model's token probabilities for a heatmap and branching from any word (OpenAI-compatible servers). */
  confidence: boolean
  /** Sampler settings for local servers (llama.cpp, LM Studio); null fields leave the server's default. */
  samplers: Samplers
  /** Text-adventure choice cards: the model offers numbered options to click (see shared/choices.ts). */
  choiceCards: boolean
  /** Each way of offering choices has its own switch, so only the ones you use are active. */
  /** Send the present_choices tool; the model calls it with the options as data. */
  choiceTool: boolean
  /** Read ```choices blocks written in the reply. */
  choiceFenced: boolean
  /** Read plain numbered options at the end of the reply (a title that asks, or "Something else"). */
  choicePlain: boolean
  /** Add Tasogare's short how-to to the system prompt: for the tool if it's on, else for choices blocks. */
  choiceInstructions: boolean
  /** Let the model search the web (Claude's server tool, or OpenRouter's web plugin). */
  webSearch: boolean
  /** Let the model read a web page in full (Claude only). */
  webFetch: boolean
  /** Put the local date, time and time zone at the front of each new message. */
  dateTime: boolean
  /** MCP servers (by id) whose tools this chat offers. */
  mcpServers: string[]
  /** Offer the generate_image tool (pictures from the image model in Settings → Tools). */
  imageGen: boolean
  /** Add passages from the document library to each message (and let tool-using models search it). */
  library: boolean
  /**
   * Instructions to add from the next message on. They go into that message (not the system
   * prompt), so the cached conversation before it stays valid.
   */
  pendingInstruction: string
  /**
   * System prompts this chat (pane) used before, each with when it was replaced, oldest first, so
   * replies written under one can show it and it's never lost.
   */
  promptHistory?: { text: string; until: number }[]
}

/** A saved set of model settings. */
export interface SettingsPreset {
  name: string
  settings: Partial<ChatSettings>
}

/**
 * A file attached to a message. A text file's text goes into the message in full; an image or PDF
 * goes as the file itself (base64), for models that read them natively.
 */
export interface Attachment {
  name: string
  text: string
  kind?: AttachmentKind
  mediaType?: string
  data?: string
}

export interface Usage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  ms: number
  /** TTL the cache writes were billed at. */
  cacheTtl?: CacheTtl
  /** Time to the first streamed token, for tokens-per-second. */
  ttftMs?: number
  /** How long the model thought before its first words, when it thought. */
  thinkMs?: number
  /** The reply stopped at the max output tokens, not where the model meant to end. */
  cutOff?: boolean
  /** What the provider itself says the reply cost (OpenRouter), used before any price list. */
  costUsd?: number
  /** Web searches Claude ran for the reply, billed per search on top of tokens. */
  webSearches?: number
  /** The model's token probabilities were kept for this reply (Confidence). */
  confidence?: boolean
  /** Another model answered than the one asked for (Claude's server-side fallback), and why. */
  fallback?: ModelFallback
  /** The last request's prompt and output, when the reply took several (tool rounds): what the chat fills now. */
  context?: number
  /** Copied with a chat branched into a new one; the original is what counts as spent. */
  copied?: boolean
}

/** Settings → Usage: how far back the numbers go. */
export type UsageRange = '7d' | '30d' | '12m' | 'all'

export interface UsageTotals {
  requests: number
  /** Every prompt token, cache reads and writes included. */
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** USD, over the requests with a known price. */
  cost: number
  /** Requests whose model has no price (they add tokens but nothing to cost). */
  unpriced: number
  /** USD prompt caching saved over the priced requests (see cacheSaved). */
  saved: number
}

/** One bar of the chart: a day, or a month for 12 months and all time. */
export interface UsageBucket {
  /** "2026-10-28", or "2026-10" for a month. */
  key: string
  requests: number
  /** Input and output together. */
  tokens: number
  cost: number
}

export interface UsageStats {
  range: UsageRange
  unit: 'day' | 'month'
  /** Start of the range (local midnight or the first of a month); 0 for all time. */
  since: number
  /** Chats and the Judge together. */
  totals: UsageTotals
  series: UsageBucket[]
  /** Most spent first. */
  models: (UsageTotals & { providerId: string; modelId: string })[]
  /** The chats that spent most, trashed ones included and marked. */
  chats: (UsageTotals & { id: string; title: string; trashed: boolean })[]
  /** Judge runs, which belong to no chat. */
  judge: UsageTotals
}

/** A deleted message (or message and everything below it), restorable from "Recently deleted". */
export interface DeletionView {
  id: string
  kind: 'single' | 'below'
  createdAt: number
  role: 'user' | 'assistant'
  preview: string
  /** How many messages it took out. */
  count: number
}

export type NodeStatus = 'done' | 'streaming' | 'error' | 'stopped'

export interface NodeView {
  id: string
  parentId: string | null
  role: 'user' | 'assistant'
  text: string
  thinking?: string
  modelId?: string
  providerId?: string
  usage?: Usage
  status: NodeStatus
  error?: string
  createdAt: number
  siblingIndex: number
  siblingCount: number
  /** Files attached to a user message (their text is part of the message sent). */
  attachments?: { name: string; chars: number; kind?: AttachmentKind; bytes?: number; /** Taken out of the chat: no longer sent. */ removed?: boolean }[]
  /** Choices the model offered with a present_choices tool call. */
  toolChoices?: ChoiceSet
  /** A summary that stands in for everything above it (a compacted chat): how much it carried over. */
  compaction?: { carried: number; local: boolean; kept: number }
  /** Instructions added mid-chat with this message. */
  instructionUpdate?: string
  /** The date and time sent along with this message, as the model read it. */
  dateTime?: string
  /** What the reply searched for and read on the web, and the sources it cited. */
  web?: WebActivity
  /** Tools Tasogare ran during the reply (MCP servers, pictures). */
  tools?: ToolStep[]
  /** Pictures made during the reply. */
  images?: GeneratedImage[]
  /** Passages from the document library that went with a message of yours. */
  library?: { source: string; line: number }[]
}

/** A page the model found or read. */
export interface WebSource {
  url: string
  title: string
}

/** One search or page read during a reply. */
export interface WebStep {
  kind: 'search' | 'fetch'
  /** The search terms, or the page's address. Empty for a search the provider ran by itself. */
  query: string
  sources: WebSource[]
  /** Set when the search or read failed (the API's error code). */
  error?: string
}

export interface WebActivity {
  steps: WebStep[]
  /** Cited sources, numbered in order of first citation. */
  cited: WebSource[]
}

export interface ConversationSummary {
  id: string
  title: string
  updatedAt: number
  modelId: string
  folderId: string | null
  pinned: boolean
  /** Set for chats in the trash. */
  deletedAt?: number
}

/**
 * A workspace: a sidebar group of chats with its own defaults. New chats started in it take its
 * system prompt and model. (Tasogare's own; nothing on disk.)
 */
export interface ChatFolder {
  id: string
  name: string
  collapsed: boolean
  description: string
  /** A design-system accent token name, e.g. "iris", or "" for none. */
  color: string
  systemPrompt: string
  providerId: string | null
  modelId: string | null
  /** Put the workspace name and description at the top of new chats' system prompt. */
  includeContext: boolean
  /** New chats start with choice cards on (for text-adventure workspaces). */
  choiceCards: boolean
}

export type WorkspacePatch = Partial<Omit<ChatFolder, 'id'>>

/** Split compare: A is the conversation's main thread, B a second branch of the same tree. */
export type Pane = 'a' | 'b'
export type SendTarget = Pane | 'both'

export interface PaneView {
  settings: ChatSettings
  path: NodeView[]
}

export interface ConversationView {
  id: string
  title: string
  settings: ChatSettings
  /** True once the first message has been sent. */
  started: boolean
  path: NodeView[]
  /** Pane B while split compare is open. */
  split: PaneView | null
  /** A blind arena round in the split: model names stay hidden until you vote. */
  blind: boolean
  /** When that round began (replies from before it can't be voted on); null outside one. */
  blindSince: number | null
}

export type ArenaWinner = 'a' | 'b' | 'tie' | 'bad'

/** One vote in the blind arena: the two models as they were in the panes, and which won. */
export interface ArenaVote {
  id: string
  at: number
  conversationId: string
  a: { providerId: string; modelId: string }
  b: { providerId: string; modelId: string }
  winner: ArenaWinner
}

export interface ArenaReveal {
  vote: ArenaVote
  view: ConversationView
}

/** A published version on the releases repo. */
export interface ReleaseInfo {
  version: string
  name: string
  /** Release notes, markdown. */
  notes: string
  publishedAt: number
  url: string
  installer: { name: string; size: number; url: string } | null
  /** electron-builder's latest.yml, which carries the installer's sha512. */
  checksumUrl: string | null
  /** The suite's signature of latest.yml. */
  signatureUrl: string | null
}

export interface UpdateState {
  current: string
  /** Versions this install has run as, oldest first, with when each started. */
  history: { version: string; installedAt: number }[]
  autoCheck: boolean
  lastChecked: number | null
  checking: boolean
  error: string | null
  /** Newest first. */
  releases: ReleaseInfo[]
  /** The newest version above the current one, if any. */
  latest: string | null
  downloading: { version: string; received: number; total: number } | null
  /** Versions whose installer is already on disk. */
  cached: string[]
  /** False in a dev build: installers download but don't run. */
  canInstall: boolean
  /** The owner's own copy, which isn't updated from GitHub: that would be the public version. */
  local: boolean
  /** The owner's copy as an add-on in the public install: it is updated, and an update leaves the public version. */
  addon: boolean
  releasesPage: string
}

export type InsightsEvent =
  | { kind: 'progress'; done: number; total: number }
  | { kind: 'updated' }
  | { kind: 'unlocked'; names: string[] }
  | { kind: 'ai'; state: AiState }
  /** A Story analysis job's progress alone, sent often. */
  | { kind: 'aiRunning'; running: AiState['running'] }
  /** The AI pages' settings alone, after a change. */
  | { kind: 'aiConfig'; config: AiState['config'] }

export type StreamEvent =
  | { kind: 'text'; conversationId: string; nodeId: string; delta: string }
  /** The model is thinking: what it shows of that (maybe nothing yet), and about how many more tokens it has thought. */
  | { kind: 'thinking'; conversationId: string; nodeId: string; delta: string; tokens?: number }
  /** A search or page read started while the reply streams ("Searching: …"). */
  | { kind: 'activity'; conversationId: string; nodeId: string; label: string }
  /** The reply waits for your approval of a tool call (null once answered). */
  | { kind: 'approval'; conversationId: string; nodeId: string; approval: ToolApproval | null }
  /** A reply finished; `asked` is your message when something was added to it (library passages). */
  | { kind: 'done'; conversationId: string; nodeId: string; node: NodeView; asked?: NodeView }

/** A markdown file in the writing folder. `path` is relative to the folder, with forward slashes. */
export interface DocEntry {
  path: string
  name: string
  mtime: number
  size: number
}

export interface DocContent {
  path: string
  text: string
  mtime: number
  /** The writing folder it was read from. */
  folder: string
}

/** What the writing tools know about a document, beyond the passage itself. */
export interface DocContext {
  /** The writer's standing instructions for this document (voice, rules, style). */
  instructions: string
  /** Other documents sent in full as reference: a character bible, an outline. */
  references: string[]
  /** Send the whole manuscript instead of the text around the passage. */
  wholeManuscript: boolean
}

/** A writing-tool run on a selected passage. */
export interface WritingRequest {
  docPath: string
  instruction: string
  passage: string
  before: string
  after: string
  /** The full current text, sent only when the document's context asks for the whole manuscript. */
  manuscript?: string
}

/** Where a passage contradicts a reference document (Writing → Continuity). */
export interface ContinuityIssue {
  id: string
  /** The passage's own words. */
  quote: string
  /** The reference document's path, and its words that say otherwise. */
  reference: string
  evidence: string
  why: string
}

/** A continuity check: a short account of what was compared and how it holds up, and the clashes. */
export interface ContinuityResult {
  summary: string
  issues: ContinuityIssue[]
}

/** A named set of documents to check continuity against ("Characters", "Lore"). */
export interface ContinuityPreset {
  name: string
  paths: string[]
}

/** A stretch of text around a search match, the match itself kept apart for highlighting. */
export interface Snippet {
  before: string
  match: string
  after: string
}

export type SearchHit =
  | { kind: 'chat'; conversationId: string; nodeId: string; title: string; role: 'user' | 'assistant'; at: number; snippet: Snippet }
  | { kind: 'doc'; path: string; count: number; line: number; snippet: Snippet }

export interface SearchResults {
  query: string
  chats: SearchHit[]
  docs: SearchHit[]
  /** Matches found, which can be more than the hits returned. */
  chatTotal: number
  docTotal: number
  ms: number
}

/** The Language setting: what is chosen, what is spoken now, and what a start would bring. */
export interface LanguageSetting {
  choice: LangChoice
  now: Lang
  next: Lang
  offered: Lang[]
}

export interface TwilightApi {
  listRubrics(): Promise<Rubric[]>
  saveRubric(rubric: Rubric): Promise<Rubric[]>
  deleteRubric(id: string): Promise<Rubric[]>
  /** Picks a rubric file and saves it as one of yours; null if cancelled. */
  importRubric(): Promise<{ rubrics: Rubric[]; id: string } | null>
  /** Saves a rubric to a file you choose; false if cancelled. */
  exportRubric(id: string): Promise<boolean>
  listJudgments(): Promise<JudgmentSummary[]>
  getJudgment(id: string): Promise<Judgment>
  /** Starts judging; runs stream as StreamEvents with conversationId "judge" and nodeId "<judgment id>:<run index>". */
  runJudge(input: JudgeInput): Promise<Judgment>
  /** Three or more passages (A, B and input.morePassages): starts one judgment per pair, sharing a round id. */
  runJudgeRound(input: JudgeInput): Promise<{ roundId: string; judgments: Judgment[] }>
  /** The tally by passage label across every finished judgment, or just one round's. */
  getLeaderboard(roundId?: string | null): Promise<Leaderboard>
  stopJudge(id: string): Promise<void>
  deleteJudgment(id: string): Promise<void>
  listBattles(): Promise<BattleSummary[]>
  getBattle(id: string): Promise<BattleView>
  /** Starts a fresh battle and its first pass; turns stream as StreamEvents with conversationId "battle" and nodeId "<battle id>:<pass>:<side>:<turn>". */
  createBattle(setup: BattleSetup): Promise<BattleView>
  /** Both models write from the same setup again, fresh. */
  addBattlePass(id: string): Promise<BattleView>
  /** Asks one side (0 for A, 1 for B) of a pass to go on; with nothing written yet it starts again. */
  continueBattleSide(id: string, pass: number, side: number): Promise<BattleView>
  /** Throws away what one side wrote in a pass and has it write again. */
  redoBattleSide(id: string, pass: number, side: number): Promise<BattleView>
  stopBattleSide(id: string, pass: number, side: number): Promise<void>
  /** Locks a side as done, or unlocks it. */
  setBattleFinished(id: string, pass: number, side: number, finished: boolean): Promise<BattleView>
  /** Judges the chosen passes (0-based), each as its own blind comparison. */
  judgeBattle(id: string, passes: number[]): Promise<BattleView>
  deleteBattle(id: string): Promise<void>

  listConversations(): Promise<ConversationSummary[]>
  /**
   * A new chat from the defaults, its workspace's and then the persona's (when given). `reuseId` names
   * an untouched chat to set up instead of making another.
   */
  createConversation(folderId?: string | null, personaId?: string | null, reuseId?: string | null): Promise<ConversationView>
  listFolders(): Promise<ChatFolder[]>
  createFolder(name: string): Promise<ChatFolder[]>
  renameFolder(id: string, name: string): Promise<ChatFolder[]>
  updateWorkspace(id: string, patch: WorkspacePatch): Promise<ChatFolder[]>
  setFolderCollapsed(id: string, collapsed: boolean): Promise<ChatFolder[]>
  /** Deletes the folder only; its chats move back to Recent. */
  deleteFolder(id: string): Promise<ChatFolder[]>
  moveConversation(id: string, folderId: string | null): Promise<void>
  pinConversation(id: string, pinned: boolean): Promise<void>
  openConversation(id: string): Promise<ConversationView>
  renameConversation(id: string, title: string): Promise<void>
  /** Moves the chat to the trash. */
  deleteConversation(id: string): Promise<void>
  listTrash(): Promise<ConversationSummary[]>
  restoreConversation(id: string): Promise<void>
  /** Permanent: only for chats already in the trash. */
  deleteForever(id: string): Promise<void>
  emptyTrash(): Promise<void>
  getRequestLogs(): Promise<{ enabled: boolean; folder: string; encrypted: boolean }>
  getColumnWidth(story: boolean): Promise<number | null>
  setColumnWidth(story: boolean, width: number): Promise<void>
  setRequestLogs(enabled: boolean): Promise<void>
  /** The days there are request logs for, newest first. */
  listRequestLogDays(): Promise<{ day: string; entries: number }[]>
  /** One day's request log, read by Tasogare; `unreadable` counts lines it couldn't open. */
  readRequestLogDay(day: string): Promise<{ entries: (Record<string, unknown> & { time?: string })[]; unreadable: number }>
  /** Saves the logs of the last hour, day, week, month or year, or all of them, where you choose. False if nothing was saved. */
  exportRequestLogs(range: 'hour' | 'day' | 'week' | 'month' | 'year' | 'all'): Promise<{ saved: boolean; entries: number }>
  updateChatSettings(id: string, patch: Partial<ChatSettings>, pane?: Pane): Promise<ConversationView>
  send(id: string, text: string, target?: SendTarget, attachments?: Attachment[]): Promise<ConversationView>
  /** Opens a file picker; returns the chosen text files' contents. */
  pickAttachments(): Promise<Attachment[]>
  /** Your personas and prompts (Settings → Library). */
  getLibrary(): Promise<Library>
  savePersona(persona: Persona): Promise<Library>
  deletePersona(id: string): Promise<Library>
  savePrompt(prompt: SavedPrompt): Promise<Library>
  deletePrompt(id: string): Promise<Library>
  /** Picks a library file and adds what it holds; null if cancelled. */
  importLibrary(): Promise<{ library: Library; added: number } | null>
  /** Saves the library (or only the items with these ids) to a file you choose; false if cancelled. */
  exportLibrary(ids?: string[]): Promise<boolean>
  listPresets(): Promise<SettingsPreset[]>
  savePreset(preset: SettingsPreset): Promise<SettingsPreset[]>
  deletePreset(name: string): Promise<SettingsPreset[]>
  /** Each model's own defaults (see shared/modelDefaults.ts). */
  listModelDefaults(): Promise<Record<string, Partial<ChatSettings>>>
  /** Saves a model's defaults, or clears them with null. */
  setModelDefaults(providerId: string, modelId: string, settings: Partial<ChatSettings> | null): Promise<Record<string, Partial<ChatSettings>>>
  regenerate(id: string, assistantNodeId: string, pane?: Pane): Promise<ConversationView>
  /** A reply's token probabilities (Confidence), or null if none were kept. */
  replyConfidence(id: string, nodeId: string): Promise<ReplyConfidence | null>
  /** A new version of a reply that keeps its text up to `prefix` and lets the model carry on from there. */
  branchFromWord(id: string, nodeId: string, prefix: string): Promise<ConversationView>
  /** Multiverse drafts: several new replies to a message at once (pane A), each kept as a version. */
  drafts(id: string, nodeId: string, count: number, prompts?: string[]): Promise<ConversationView>
  /** Every reply to a message and to its other versions, each with the message it answers. */
  multiverse(id: string, userNodeId: string): Promise<{ user: NodeView; reply: NodeView }[]>
  /** Every version of the reply to a message of yours, oldest first. */
  versions(id: string, userNodeId: string): Promise<NodeView[]>
  /** Deletes a message ("single": its replies move up to take its place) or it and everything below. */
  deleteMessage(id: string, nodeId: string, kind: 'single' | 'below', pane?: Pane): Promise<ConversationView>
  listDeletions(id: string): Promise<DeletionView[]>
  /** The messages a deletion took out, read-only. */
  viewDeletion(id: string, deletionId: string): Promise<NodeView[]>
  restoreDeletion(id: string, deletionId: string, pane?: Pane): Promise<ConversationView>
  /** Edits a message as a new version: a user message gets a fresh reply; a reply is saved as written. */
  /** Saves an edit as a new version; a message of yours is sent unless send is false. */
  editMessage(id: string, nodeId: string, text: string, pane?: Pane, send?: boolean): Promise<ConversationView>
  /** Takes a file attached to a message out of the chat, so nothing sent from then on holds it, or puts it back. */
  setAttachmentRemoved(id: string, nodeId: string, index: number, removed: boolean): Promise<ConversationView>
  switchBranch(id: string, nodeId: string, direction: -1 | 1, pane?: Pane): Promise<ConversationView>
  stop(id: string, target?: SendTarget): Promise<void>
  /** Opens split compare with pane B as a copy of pane A at `nodeId` (default: A's latest message). */
  cloneIntoSplit(id: string, nodeId?: string): Promise<ConversationView>
  /** Closes split compare, continuing on the kept pane's branch. */
  closeSplit(id: string, keep: Pane): Promise<ConversationView>
  /** The blind arena: on shuffles the split's two models and hides which is which. */
  setBlind(id: string, on: boolean): Promise<ConversationView>
  /** Votes on the blind round's two latest replies, which reveals the models. */
  voteArena(id: string, winner: ArenaWinner): Promise<ArenaReveal>
  arenaVotes(): Promise<ArenaVote[]>
  /** A new chat with this conversation up to `nodeId` (the pane's settings, same workspace); returns it. */
  branchToNewChat(id: string, nodeId: string, pane?: Pane): Promise<ConversationView>
  onStream(listener: (event: StreamEvent) => void): () => void
  /** Every chat message and document containing the text (case-insensitive, two letters or more). */
  searchAll(query: string): Promise<SearchResults>
  /** Makes a message part of the chat's shown thread (switching versions above it as needed). */
  revealMessage(id: string, nodeId: string): Promise<ConversationView>
  /** The chat's whole tree of messages, laid out for the branch map. */
  branchMap(id: string): Promise<BranchMap>

  listProviders(): Promise<ProviderConfig[]>
  approveProviderAddress(id: string, expected: string, address: string): Promise<ProviderConfig[]>
  saveProvider(config: ProviderConfig, apiKey?: string): Promise<ProviderConfig[]>
  deleteProvider(id: string): Promise<ProviderConfig[]>
  /** Saves another API key for a provider and puts it in use. */
  addProviderKey(id: string, name: string, apiKey: string): Promise<ProviderConfig[]>
  useProviderKey(id: string, keyId: string): Promise<ProviderConfig[]>
  renameProviderKey(id: string, keyId: string, name: string): Promise<ProviderConfig[]>
  /** Forgets a key. If it was in use, the first one left takes over. */
  removeProviderKey(id: string, keyId: string): Promise<ProviderConfig[]>
  listModels(refresh?: boolean): Promise<ModelInfo[]>
  /** Asks the provider for its models right now; returns the outcome (and remembers it). */
  testProvider(id: string): Promise<ProviderStatus>
  // ——— Tools: MCP servers and pictures ———
  listMcpServers(): Promise<McpServerView[]>
  saveMcpServer(server: McpServerInput): Promise<McpServerView[]>
  deleteMcpServer(id: string): Promise<McpServerView[]>
  /** Connects to the server and lists its tools; the outcome is in its status. */
  testMcpServer(id: string): Promise<McpServerView[]>
  /** Your answer to a tool call a reply is waiting on. */
  respondToolApproval(id: string, response: ToolApprovalResponse): Promise<void>
  getImageConfig(): Promise<ImageConfig | null>
  setImageConfig(config: ImageConfig | null): Promise<ImageConfig | null>
  onMcp(listener: (servers: McpServerView[]) => void): () => void
  getDefaults(): Promise<ChatSettings>
  setDefaults(patch: Partial<ChatSettings>): Promise<ChatSettings>

  getWritingFolder(): Promise<string>
  chooseWritingFolder(): Promise<string | null>
  listDocs(): Promise<DocEntry[]>
  /** Every subfolder of the writing folder (relative paths), empty ones included. */
  listDocFolders(): Promise<string[]>
  createDocFolder(path: string): Promise<string>
  /** Moves a document into `folder` ('' = the top level); never overwrites. Returns its new path. */
  moveDoc(path: string, folder: string): Promise<string>
  /** Renames a document in its folder; never overwrites. Returns its new path. */
  renameDoc(path: string, name: string): Promise<string>
  /** Renames a document folder; never overwrites. Returns its new path. */
  renameDocFolder(path: string, name: string): Promise<string>
  /** Sends a document or a folder (and everything in it) to the Recycle Bin. */
  trashDocPath(path: string, kind: 'doc' | 'folder'): Promise<void>
  readDoc(path: string): Promise<DocContent>
  /** Saves atomically; returns the new modified time. */
  /** `base`: what the editor last knew of the file. `kept`: the name a version changed elsewhere was kept under. */
  writeDoc(path: string, text: string, base?: { folder: string; mtime: number; text: string }): Promise<{ mtime: number; kept?: string }>
  createDoc(name: string, folder?: string): Promise<DocEntry>
  getDocContext(path: string): Promise<DocContext>
  setDocContext(path: string, context: DocContext): Promise<void>
  /** Streams a rewrite of the passage as StreamEvents with conversationId "writing" and nodeId = requestId. */
  runWritingTool(requestId: string, request: WritingRequest): Promise<void>
  stopWritingTool(requestId: string): Promise<void>
  /** A passage checked against the chosen documents, with the writing tools' model. */
  checkContinuity(docPath: string, passage: string, references: string[]): Promise<ContinuityResult>
  /** A question about a passage ("does this fit her profile?"), answered from the chosen documents. */
  askContinuity(docPath: string, passage: string, references: string[], question: string): Promise<string>
  continuityPresets(): Promise<ContinuityPreset[]>
  saveContinuityPresets(presets: ContinuityPreset[]): Promise<ContinuityPreset[]>

  /** Your own prices, per million tokens (see shared/pricing.ts). */
  getPrices(): Promise<CustomPrice[]>
  setPrices(list: CustomPrice[]): Promise<CustomPrice[]>
  /** Tokens and spend over a range: totals, a series, and splits by model and by chat. */
  usageStats(range: UsageRange): Promise<UsageStats>
  /** `local` is the owner's own copy, and `plans` whether a Claude plan or another sign-in may be used (src/main/edition.ts). */
  getAppInfo(): Promise<{ version: string; dataFolder: string; electron: string; local: boolean; plans: boolean; edition: string }>
  // ——— The problem log (src/main/problems.ts) ———
  getProblems(): Promise<ProblemLog>
  /** Both say whether it worked: another program can hold the file. */
  clearProblems(): Promise<boolean>
  setProblems(on: boolean): Promise<boolean>
  /** An error in the window: the whole of it or a part, and a line and column in its own code. Nothing else is taken. */
  pageProblem(everything: boolean, line: number, column: number): Promise<void>
  /** Loads the window again after it broke: it can't go anywhere by itself, also not to where it is. */
  reloadWindow(): Promise<void>
  /** Whether the last run ended without closing, told once. */
  takeClosedUnexpectedly(): Promise<boolean>
  // ——— Document library ———
  getDocLibrary(): Promise<{ settings: LibrarySettings; status: LibraryStatus }>
  setDocLibrarySettings(patch: Partial<LibrarySettings>): Promise<LibrarySettings>
  /** Asks for a folder to add; null if cancelled. */
  addDocLibraryFolder(): Promise<LibrarySettings | null>
  removeDocLibraryFolder(path: string): Promise<LibrarySettings>
  reindexDocLibrary(): Promise<LibraryStatus>
  searchDocLibrary(query: string): Promise<LibraryHit[]>
  /** What the scout would bring for a message. */
  scoutDocLibrary(query: string): Promise<ScoutResult>
  /** Asks for a scout test file and runs it: plain search against the scout, question by question; null if cancelled. */
  testScout(): Promise<{ file: string; results: ScoutCaseResult[] } | null>
  // ——— Models on this PC ———
  getLocalModels(): Promise<LocalState>
  /** GGUF models on Hugging Face, most downloaded first. */
  searchHubModels(query: string): Promise<HubModel[]>
  /** A repository's sizes, each with how it would run on this PC. */
  hubModelVariants(repo: string): Promise<HubVariant[]>
  /** Starts a download; progress arrives through onLocalModels. */
  downloadLocalModel(repo: string, variant: HubVariant): Promise<void>
  cancelLocalDownload(key: string): Promise<void>
  /** Sends a downloaded model to the Recycle Bin. */
  removeLocalModel(name: string): Promise<void>
  /** A model's own context and graphics card settings (null for llama.cpp's choice); llama.cpp restarts to take them. */
  setLocalModelOptions(name: string, options: LocalModelOptions | null): Promise<void>
  /** Frees the memory a loaded model holds. */
  unloadLocalModel(id: string): Promise<void>
  chooseModelsFolder(): Promise<LocalState>
  openModelsFolder(): Promise<void>
  /** Fetches llama.cpp, or the newer build found, from its official releases; progress arrives through onLocalModels. */
  installLlama(): Promise<void>
  /** Looks for a newer llama.cpp: at most once a day, unless `now`. */
  checkLlama(now?: boolean): Promise<void>
  setLlamaChannel(channel: 'stable' | 'newest'): Promise<void>
  /** Goes back to the build used before the last update. */
  goBackLlama(): Promise<void>
  startLlama(): Promise<void>
  stopLlama(): Promise<void>
  setLlamaAutoStart(on: boolean): Promise<void>
  onLocalModels(listener: (state: LocalState) => void): () => void
  /** Offline voice: Windows' voices for reading aloud, whisper.cpp for dictation. */
  voiceState(): Promise<VoiceState>
  /** Text read in your chosen voice, as WAV bytes. */
  speak(text: string): Promise<Uint8Array>
  /** Fetches whisper.cpp from its official releases; progress arrives through onVoice. */
  installWhisper(): Promise<void>
  downloadVoiceModel(file: string): Promise<void>
  cancelVoiceModel(file: string): Promise<void>
  setVoiceSettings(patch: Partial<Pick<VoiceState, 'voice' | 'rate' | 'model' | 'language'>>): Promise<VoiceState>
  /** A 16 kHz WAV of your speech, as text (whisper.cpp, on this PC). */
  transcribe(wav: Uint8Array): Promise<string>
  onVoice(listener: (state: VoiceState) => void): () => void
  onDocLibrary(listener: (status: LibraryStatus) => void): () => void
  /** The language the window speaks and its texts, as JSON (none for English). There before any file of the window. */
  readonly words: { lang: Lang; texts: string | null }
  /** What is chosen, what is spoken now, and what would be after a start. */
  getLanguage(): Promise<LanguageSetting>
  setLanguage(choice: LangChoice): Promise<LanguageSetting>
  /** Saves everything and starts Tasogare again. */
  startAgain(): Promise<void>
  /** Spelling checked as you type (Windows' own spellchecker; right-click a word for suggestions). */
  getSpellcheck(): Promise<boolean>
  /** A passage of a reply rewritten as asked (with the whole chat as context, or the passage alone); nothing is stored. */
  editPassage(id: string, nodeId: string, passage: string, instruction: string, withChat: boolean, pane?: Pane): Promise<string>
  /** Stops the passage edit under way in a chat (or pane); its editPassage call then fails with "Stopped." */
  stopPassage(id: string, pane?: Pane): Promise<void>
  /** Replaces a chat's (or pane's) conversation so far with a summary; requests start from it after. */
  compactChat(id: string, pane?: Pane): Promise<ConversationView>
  cancelCompaction(id: string): Promise<void>
  getCompaction(): Promise<{ threshold: number | null; instructions: string; keepDocs: boolean }>
  setCompaction(patch: Partial<{ threshold: number | null; instructions: string; keepDocs: boolean }>): Promise<{ threshold: number | null; instructions: string; keepDocs: boolean }>
  /** Replies you starred in a chat, to jump between. */
  listBookmarks(conversationId: string): Promise<string[]>
  toggleBookmark(conversationId: string, nodeId: string): Promise<string[]>
  /** A quiet Windows notification when a long reply finishes in the background (the taskbar glows either way). */
  getDoneNotification(): Promise<boolean>
  setDoneNotification(on: boolean): Promise<boolean>
  /** Whether a message Claude declines is answered by Anthropic's fallback model. */
  getClaudeFallback(): Promise<boolean>
  setClaudeFallback(on: boolean): Promise<boolean>
  setSpellcheck(on: boolean): Promise<boolean>
  // ——— Data: backups and where it lives ———
  getDataInfo(): Promise<DataInfo>
  listBackups(): Promise<BackupInfo[]>
  backupNow(): Promise<BackupInfo>
  setBackupSettings(patch: Partial<BackupSettings>): Promise<DataInfo>
  chooseBackupFolder(): Promise<DataInfo>
  openBackupFolder(): Promise<void>
  /** Sends a backup to the Recycle Bin. */
  removeBackup(path: string): Promise<BackupInfo[]>
  /** Copies of files from messages never sent, apart from the names still in use. */
  countOldCopies(used: string[]): Promise<OldCopies>
  /** Moves them to the Recycle Bin; returns what is left. */
  tidyOldCopies(used: string[]): Promise<OldCopies>
  /** Backs up what's there, then restarts into the backup. */
  restoreBackup(path: string): Promise<void>
  /** Asks for a folder and restarts to move the data there; returns why not, or null if cancelled. */
  moveData(): Promise<string | null>
  moveDataBack(): Promise<string | null>
  openDataFolder(): Promise<void>
  openExternal(url: string): Promise<void>
  /** Your background picture's version stamp (served as twilight-bg://image), or null. */
  getBackground(): Promise<string | null>
  /** Picks a picture and copies it in as the background; returns its stamp, or null if cancelled. */
  chooseBackground(): Promise<string | null>
  clearBackground(): Promise<void>
  // ——— Code ———
  listCodeSessions(): Promise<CodeSessionSummary[]>
  /** Asks for a project folder and starts a session in it; null if cancelled. */
  newCodeSession(story?: boolean): Promise<CodeSessionView | null>
  openCodeSession(id: string): Promise<CodeSessionView>
  /** While it works, your words wait for its next step. */
  sendCode(id: string, text: string, files?: Attachment[], now?: boolean): Promise<CodeSessionView>
  /** Takes back something that waits; null when it has been given to it meanwhile. */
  unsayCode(id: string, waiting: string): Promise<{ view: CodeSessionView; text: string; files: CodeFile[] } | null>
  sendWaitingCode(id: string): Promise<CodeSessionView>
  sendCodeAtOnce(id: string, waiting: string): Promise<CodeSessionView>
  /** Asks for a folder and lets the session work there too; null if cancelled. */
  addCodeFolder(id: string): Promise<CodeSessionView | null>
  /** The same for a folder dropped on the message box. Its path is read from the drop itself, never given by the page. */
  dropCodeFolder(id: string, folder: File): Promise<CodeSessionView | null>
  removeCodeFolder(id: string, folder: string): Promise<CodeSessionView>
  /** Files that went with a message which is back in the box. */
  codeFiles(id: string, files: CodeFile[], draft?: boolean): Promise<Attachment[]>
  /** Copies what is attached and not sent yet, in place of what was before, so it is there after a restart. */
  keepCodeDraft(id: string, files: DraftItem[]): Promise<DraftResult>
  confirmCodeDraft(id: string, token: string): Promise<void>
  /** Your answer to the approval or question the agent is waiting on. */
  respondCode(id: string, pendingId: string, response: CodeResponse): Promise<void>
  stopCode(id: string): Promise<void>
  /** Undoes the newest change still in place, or every one. */
  undoCode(id: string, all: boolean): Promise<CodeSessionView>
  /** What runs a coding session: Tasogare's own agent or Claude Code, and how Claude Code is paid and set. */
  setCodeAgent(id: string, patch: { agent?: 'own' | StoryRunner; summarizeAt?: number; open?: Partial<OpenChoice>; billing?: StoryBilling; account?: string; model?: string; effort?: string }): Promise<CodeSessionView>
  setCodeOptions(id: string, patch: { mode?: CodeMode; providerId?: string; modelId?: string; web?: boolean }): Promise<CodeSessionView>
  /** Goes back to just before one of your messages (files put back, conversation cut); returns that message. */
  rewindCode(id: string, entryIndex: number): Promise<{ view: CodeSessionView; text: string; files: CodeFile[] }>
  /** Sends one of a story's messages again, for another version of what followed; `text` changes it. */
  sendCodeAgain(id: string, entryIndex: number, text?: string): Promise<CodeSessionView>
  /** Puts version `n` of a story's message on the page, with its files. */
  showCodeVersion(id: string, at: number, n: number): Promise<CodeSessionView>
  /** Sends one of a story's messages to another model, in a copy of the story with a session of its own. */
  tryStoryModel(id: string, at: number, choices: Partial<Pick<EngineView, 'runner' | 'billing' | 'model' | 'effort' | 'open'>>, name: string): Promise<CodeSessionView>
  /** Sends such a test the message that came next in the story. */
  nextInStoryTrial(id: string): Promise<CodeSessionView>
  /** Adds what came of a test to its story as one more version of the message; gives the test back. */
  keepStoryTrial(id: string): Promise<CodeSessionView>
  /** Deletes a test, with its copy of the story going to the Recycle Bin. */
  dropStoryTrial(id: string): Promise<void>
  /** Moves a session to the trash; restored or deleted for good from there. */
  deleteCodeSession(id: string): Promise<void>
  listCodeTrash(): Promise<CodeSessionSummary[]>
  restoreCodeSession(id: string): Promise<void>
  deleteCodeSessionForever(id: string): Promise<void>
  /** Empties the trash of Code (false) or Story mode (true). */
  emptyCodeTrash(story: boolean): Promise<void>
  /** What a coding session on Claude Code or OpenCode can have besides its own tools, in its folder; off until you turn it on there. */
  codeExtras(id: string): Promise<ExtraView[]>
  showCodeExtra(id: string, extra: string): Promise<ExtraDetail>
  /** Turns one on, as it was shown to you (`seen`), or off with null. */
  setCodeExtra(id: string, extra: string, seen: string | null): Promise<ExtraView[]>
  /** The Claude Code on this PC: whether it can be used, how it is signed in, its models. Costs nothing to ask. */
  storyStatus(refresh?: boolean, account?: string): Promise<StoryEngineStatus>
  /** The Claude accounts to choose between; you sign in to each with Claude Code itself. */
  storyAccounts(): Promise<StoryLogin[]>
  addStoryAccount(name: string): Promise<StoryLogin[]>
  removeStoryAccount(id: string): Promise<StoryLogin[]>
  /** OpenCode, the other engine Story mode can run on: the copy Tasogare keeps, and newer ones. */
  openCodeState(): Promise<OpenCodeState>
  checkOpenCode(now?: boolean): Promise<OpenCodeState>
  installOpenCode(): Promise<void>
  goBackOpenCode(): Promise<OpenCodeState>
  /** Signs in to a service through OpenCode: its own page opens in your browser. Done when you are, or have given up. */
  signInOpenCode(id: string): Promise<void>
  cancelOpenCodeSignIn(): Promise<void>
  signOutOpenCode(id: string): Promise<void>
  /** Asks OpenCode what the services it is signed in to offer, unless it was just asked and `now` isn't set. */
  refreshSignIns(now?: boolean): Promise<OpenCodeState>
  setStoryOptions(id: string, patch: { runner?: StoryRunner; open?: Partial<OpenChoice>; billing?: StoryBilling; account?: string; model?: string; effort?: string; askSaves?: boolean; choices?: boolean }): Promise<CodeSessionView>
  /** The files and folders of a story, and what the model may do to each. */
  storyPlaces(id: string): Promise<StoryPlace[]>
  /** The panel beside a story. A secret note is never given, whatever is asked for. */
  storyPanel(id: string): Promise<StoryPanel>
  storyDoc(id: string, path: string, section?: string): Promise<StoryDoc>
  storyContext(id: string): Promise<StoryContext>
  /** Says when something in this story's folder changes (the 'files' event), until null is given. */
  watchStory(id: string | null): Promise<void>
  storyMemory(id: string): Promise<StoryMemory>
  /** Agrees to the workflow for completing a session, as it was shown. */
  agreeToComplete(id: string, shown: string): Promise<StoryMemory>
  setCheckpoint(id: string, section: number): Promise<StoryMemory>
  endCompleting(id: string): Promise<CodeSessionView>
  /** Changes the list of what is still to be written; `was` is the list as you saw it. */
  setStoryOpen(id: string, items: string[], was: string[]): Promise<CodeSessionView>
  /** A story's arcs and the templates for one; `beside` is where a copy for the arc called `name` would go. */
  storyArcs(id: string, name?: string): Promise<StoryArcs>
  storyArcText(id: string, path: string): Promise<string | null>
  /** An arc's other files, without their text; one of them, to read. */
  storyArcFiles(id: string, path: string): Promise<ArcFile[]>
  storyArcFileText(id: string, path: string, file: string): Promise<string | null>
  /** What of the arc that is on waits for your yes, and your yes to all of it as it was shown (each file's mark). */
  storyArcChanges(id: string): Promise<(ArcWaiting & { mark: string; diff: DiffLine[] })[]>
  acceptStoryArc(id: string, seen: Record<string, string>): Promise<CodeSessionView>
  archiveStoryArc(id: string, path: string, shown: string): Promise<StoryArcs>
  restoreStoryArc(id: string, entry: string): Promise<StoryArcs>
  designStoryAgent(id: string, brief: string): Promise<import('./story').DesignedAgent>
  updateStoryAgent(id: string, action: import('./story').AgentAction): Promise<import('./story').AgentBook>
  /** Adds an agent the writer proposed, as it was shown, or puts its card away. */
  answerProposedAgent(id: string, key: string, add: boolean): Promise<CodeSessionView>
  writeArcDraft(id: string, name: string, template: string, idea: string): Promise<string>
  saveWrittenArc(id: string, name: string, text: string): Promise<{ arcs: StoryArcs; path: string }>
  makeStoryArc(id: string, name: string, template: string): Promise<{ arcs: StoryArcs; path: string }>
  keepArcTemplate(id: string, path: string): Promise<StoryArcs>
  dropArcTemplate(id: string, name: string): Promise<StoryArcs>
  /** Starts an arc as it was shown. One that isn't canon gets a copy of the story, and its session comes back. */
  startStoryArc(id: string, path: string, shown: string, kind: ArcKind, seen: Record<string, string>): Promise<CodeSessionView>
  answerArcEnd(id: string, key: string, end: boolean): Promise<CodeSessionView>
  endStoryArc(id: string): Promise<CodeSessionView>
  /** Takes back an arc nothing was sent in yet, with the copy made for it. The session to go on with comes back, if it is still there. */
  cancelStoryArc(id: string): Promise<CodeSessionView | null>
  /** How a story stands before you write, from its files alone. A session that hasn't begun takes its documents as they are now. */
  prepareStory(id: string): Promise<{ view: CodeSessionView; ready: StoryReady }>
  /** Has the story's model compare its notes for contradictions: one request. */
  checkStory(id: string): Promise<StoryConflicts>
  setStorySettings(id: string, patch: Partial<StorySettings>): Promise<CodeSessionView>
  /** Agrees to the rules a story folder brings; with `restart`, a session under way starts again with the changed ones. */
  agreeToStoryRules(id: string, restart?: boolean): Promise<CodeSessionView>
  storyRuleText(id: string, file: string): Promise<string | null>
  onCode(listener: (event: CodeEvent) => void): () => void
  /** Puts text on the clipboard from the main process (works whether or not the window has focus). */
  copyText(text: string): Promise<void>
  /** Matches the window frame and title bar to a theme. */
  setWindowTheme(theme: Theme | 'custom', frame?: { night: string; symbol: string }): Promise<void>
  /** Whether the first-run welcome has been seen (or skipped). */
  getWelcomed(): Promise<boolean>
  /** Whether Tasogare was asked to open on Settings (started with --settings); true once. */
  takeOpenSettings(): Promise<boolean>
  setWelcomed(): Promise<void>

  getUpdateState(): Promise<UpdateState>
  checkForUpdates(): Promise<UpdateState>
  setAutoUpdateCheck(on: boolean): Promise<UpdateState>
  /** Installs any listed version, newer or older; Tasogare closes and the installer takes over. */
  installVersion(version: string): Promise<UpdateState>
  openBackupsFolder(): Promise<void>

  getInsights(): Promise<InsightsSummary>
  rescanInsights(): Promise<InsightsSummary>
  setCharacters(list: TrackedCharacter[]): Promise<InsightsSummary>
  /** Takes a large addition back off its day; it can be put back while the app is open. */
  removeWordAddition(id: string): Promise<InsightsSummary>
  /** Puts back an addition just removed. */
  restoreWordAddition(id: string): Promise<InsightsSummary>
  onInsights(listener: (event: InsightsEvent) => void): () => void
  getAiState(): Promise<AiState>
  setAiConfig(config: AiConfig): Promise<AiState>
  /** Every document with how much of it is read, and what analysing the chosen ones (null: all) would send. */
  planStory(files: string[] | null, opts?: StoryOptions): Promise<StoryPlan>
  /** Analyses the chosen documents (null: all of them). */
  runStory(mode: 'quick' | 'deep', files: string[] | null, opts?: StoryOptions): Promise<AiState>
  runFocus(): Promise<AiState>
  runNotes(): Promise<AiState>
  stopAi(): Promise<void>
  /** Removes one earlier AI result from the history. */
  forgetAiResult(kind: 'story' | 'focus' | 'notes', at: number): Promise<AiState>
  /** Counts a deep scan's tags again from what it read, and sorts them into categories. */
  redoTags(at: number): Promise<AiState>
  /** The year Wrapped is open for (December's, or null the rest of the year), and whether its banner was put away. */
  getWrappedOpen(): Promise<WrappedOpen>
  hideWrappedBanner(year: number): Promise<WrappedOpen>
  /** Every year with writing in it, or a Wrapped kept, at a glance. */
  listWrapped(): Promise<WrappedYear[]>
  getWrapped(year: number): Promise<Wrapped>
  /** Names the year's writer type with the Story analysis model, from its numbers alone. */
  wrappedWriterType(year: number): Promise<AiState>
  /** A deep scan of the documents changed in the year. */
  wrappedReadYear(year: number): Promise<AiState>
  /** Saves part of the window (the recap card) as a PNG; the file, or null when not saved. */
  saveWrappedImage(rect: { x: number; y: number; width: number; height: number }, year: number): Promise<string | null>
  /** Puts a result's tags into sections with one call, reading and sorting nothing again. */
  arrangeTags(at: number): Promise<AiState>
  /** Takes a warning about a result's tags off the page for good. */
  dismissTagWarning(at: number, which: 'uncombined' | 'unsorted' | 'unarranged'): Promise<AiState>
  /** Saves a recap as an HTML file (and opens it when asked); returns its path. */
  exportReport(kind: 'week' | 'month' | 'year' | 'all', includeAi: boolean, open: boolean): Promise<string>
  openReportsFolder(): Promise<void>
  onUpdate(listener: (state: UpdateState) => void): () => void
  onOpenSettings(listener: () => void): () => void
}
