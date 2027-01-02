import { app, clipboard, BrowserWindow, dialog, ipcMain, Menu, screen, session, shell } from 'electron'
import { placement, secondStart, startCrossed, trackWindow, type WindowState } from './windowState'
import { modelKey, pickModelDefaults, type ModelDefaults } from '@shared/modelDefaults'
import { join } from 'node:path'
import { appendFileSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'
import type {
  Attachment,
  ChatFolder,
  ConversationSummary,
  ArenaWinner,
  ContinuityPreset,
  DocContext,
  Pane,
  SendTarget,
  ChatSettings,
  SettingsPreset,
  TwilightApi,
  UsageRange,
  WorkspacePatch,
  WritingRequest
} from '@shared/types'
import * as chat from './chat'
import * as db from './db'
import * as docs from './docs'
import * as battle from './battle'
import * as judge from './judge'
import * as library from './library'
import * as voice from './voice'
import * as logs from './logs'
import * as workspaces from './workspaces'
import type { BattleSetup } from '@shared/battle'
import type { JudgeInput, Rubric } from '@shared/judge'
import type { Persona, SavedPrompt } from '@shared/library'
import type { AiConfig, StoryOptions, TrackedCharacter } from '@shared/insights'
import * as writing from './writing'
import * as providers from './providers'
import * as insights from './insights'
import * as insightsAi from './insightsAi'
import * as wrapped from './wrapped'
import * as reports from './reports'
import * as updates from './updates'
import { usageStats } from './usage'
import { runE2E } from './e2e'
import { prepareSelfTest, runSelfTest, seedSelfTest } from './selftest'
import { mark, runBench, seedBench } from './bench'
import { runShowcase } from './showcase'
import { runActShots } from './actShots'
import { searchAll } from './search'
import * as code from './code/agent'
import { addAccount, listAccounts, removeAccount } from './code/claudeAccounts'
import { storyStatus } from './code/engine'
import { EDITION, LOCAL, plansAllowed } from './edition'
import { ruleText } from './code/storyFolder'
import { extraMarks, keepKnownExtras, listExtras, setExtra, showExtra } from './code/extras'
import { closeExtra, closeExtras } from './code/extrasRun'
import { cancelOpenCodeSignIn, checkOpenCode, goBackOpenCode, installOpenCode, openCodeState, refreshSignIns, signInOpenCode, signOutOpenCode } from './code/openCodeSetup'
import { applyPendingRestore, attachedMissing, backupFolder, backupSettings, chooseBackupFolder, createBackup, inWords, knownBeforeRestore, listBackups, setBackupSettings, stageRestore, startBackupSchedule, forgetRestoredWindowSettings, restoredWindowSettings, restoreProblem } from './backups'
import { attachContextMenu, setSpellcheck, spellcheckOn } from './contextMenu'
import { languageSetting, setLanguage, speakAtStart, windowWords } from './language'
import { doneNotificationOn, setDoneNotification } from './doneNotice'
import { claudeFallbackOn, setClaudeFallback } from './providers/anthropic'
import { keepFresh, librarySettings, libraryStatus, reindex as reindexLibrary, searchLibrary, setLibrarySettings } from './docLibrary'
import { parseScoutCases, scout, testScout } from './scout'
import * as local from './localModels'
import type { HubVariant, LocalModelOptions } from '@shared/localModels'
import type { LibrarySettings } from '@shared/docLibrary'
import { checkTarget, isMoved, lastLocationChange, moveInWords, stageMove, standardFolder, startFolder } from './location'
import { settle } from './settle'
import { saveAtOnce, savesLeft, settleSaves } from './closing'
import { openData } from './openData'
import { storeUnderway } from './unkept'
import { countOldCopies, forgetFiles, tidyOldCopies } from './code/attached'
import { toRecycleBin } from './code/workspace'
import type { BackupSettings, DataInfo } from '@shared/backups'
import * as mcp from './mcp'
import { imageConfig, setImageConfig } from './images'
import type { ImageConfig, McpServerInput, ToolApprovalResponse } from '@shared/mcp'
import type { CodeFile, CodeMode, CodeResponse } from '@shared/code'
import type { ArcKind } from '@shared/story'
import * as problems from './problems'
import { APP } from './problemList'
import { backgroundVersion, chooseBackground, clearBackgroundFile, registerBackgroundScheme, serveBackground } from './background'
import { themeInfo, type Theme } from '@shared/themes'
import { setCustomPrices, type CustomPrice } from '@shared/pricing'
import { attachmentKind, CHAT_DRAFT, IMAGE_EXTENSIONS, tooBig } from '@shared/attachments'
import { NORMAL_START, raised } from './raised'
import { t } from '@shared/words'

const testing = !!(process.env.TWILIGHT_SELFTEST ?? process.env.TWILIGHT_E2E ?? process.env.TWILIGHT_SHOWCASE ?? process.env.TWILIGHT_BENCH ?? process.env.TWILIGHT_ACTS)
speakAtStart(false, testing)

// First of all: before any folder is chosen, and before an open Tasogare is looked for.
const sayNormalStart = (): void => dialog.showErrorBox('Tasogare', t(NORMAL_START))
if (raised()) {
  sayNormalStart()
  process.exit(0)
}

const devUrl = process.env.ELECTRON_RENDERER_URL
// Startup timings for the benchmark (cheap notes; nothing is written unless it runs).
mark('mainLoaded')
const selfTestDir = process.env.TWILIGHT_SELFTEST
/** Startup and navigation timings on a lived-in profile (see bench.ts and scripts/bench.cjs). */
const benchDir = process.env.TWILIGHT_BENCH
const e2eDir = process.env.TWILIGHT_E2E
/** Releases-page screenshots from made-up demo data (see showcase.ts). */
const showcaseDir = process.env.TWILIGHT_SHOWCASE
/** Frames of every visitor's act in the sky (see actShots.ts). */
const actsDir = process.env.TWILIGHT_ACTS
const testDir = selfTestDir ?? e2eDir ?? showcaseDir ?? benchDir ?? actsDir
if (testDir) {
  // A test window is often covered by other windows. Chromium treats that as hidden and, after a
  // while, wakes its timers about once a minute; a run would crawl. Test runs opt out of that.
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,IntensiveWakeUpThrottling')
}
// Where the data lives. A move you asked for, or a moved folder that isn't there now, is settled
// first with a window on screen (settle.ts); until then the app keeps its own files out of both.
const start = testDir ? null : startFolder()
const settling = !!start && (!!start.move || !!start.missing || !!start.unreadable)
if (testDir) prepareSelfTest(testDir)
else app.setPath('userData', settling ? join(app.getPath('temp'), 'Tasogare-start') : start!.folder)

// The suite's hub starts Tasogare with --settings to open it there; the window asks once it's up.
let openSettings = process.argv.includes('--settings')

// One Tasogare per data folder: two would write over each other's settings and could undo a
// restore or a move. A second start brings the open window forward instead. Tests and the
// development build keep their own way of starting.
const alone = !!testDir || !!devUrl || app.requestSingleInstanceLock()
/** You closed the last window, so this copy is quitting. */
let closedByHand = false
/** A start came while the window was still being made: it is brought forward once it is. */
let bringForward = false
let startingAgain = false
/** When a start last brought the window forward, and whether the window was closing as it did (startCrossed). */
let broughtForwardAt = -Infinity
let crossed = false
let crossedArgs: string[] = []
app.on('browser-window-created', (_e, win) => {
  win.on('close', () => (crossed = startCrossed(broughtForwardAt, performance.now())))
})
if (!alone) app.quit()
else
  app.on('second-instance', (_e, argv) => {
    const win = BrowserWindow.getAllWindows()[0]
    const next = secondStart(!!win, closedByHand, argv)
    if (next.act === 'again') {
      // Asked for once, however many times it is clicked: each call would start another copy.
      if (!startingAgain) app.relaunch({ args: next.args })
      startingAgain = true
      return
    }
    if (argv.includes('--settings')) {
      openSettings = true
      win?.webContents.send('twilight:settings')
    }
    if (!win) {
      bringForward = true
      return
    }
    broughtForwardAt = performance.now()
    crossedArgs = secondStart(false, true, argv).args
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })

// What goes wrong is written down, without anything private (problems.ts): from here on, and by the
// one Tasogare that is open. It has a folder of its own, which the uninstaller removes; it isn't kept
// with the data, as that can be moved, backed up, and shared by both editions. The development build keeps none.
if (alone && (testDir || !devUrl))
  problems.start(testDir ? join(testDir, 'Problems') : join(process.env.LOCALAPPDATA || join(app.getPath('home'), 'AppData', 'Local'), APP, 'Problems'))
app.on('render-process-gone', (_e, _contents, gone) => {
  if (gone.reason !== 'clean-exit') problems.note(__HERE__, problems.Problem.WindowEnded, problems.system(gone.exitCode))
})
app.on('child-process-gone', (_e, gone) => {
  if (gone.reason !== 'clean-exit' && gone.reason !== 'killed') problems.note(__HERE__, problems.Problem.HelperEnded, problems.system(gone.exitCode))
})

/**
 * Everything written is stored before a restore or a move is even set up, so the backup made first holds
 * it. False: something couldn't be, and you chose to stay. Then nothing is set up either.
 */
async function savedForRestart(): Promise<boolean> {
  // The windows aren't closed on this way out, so what they still hold is asked for here.
  for (const w of BrowserWindow.getAllWindows())
    await Promise.race([w.webContents.executeJavaScript("window.dispatchEvent(new Event('beforeunload')), new Promise((r) => setTimeout(r, 100))").catch(() => undefined), new Promise((r) => setTimeout(r, 2000))])
  return settleSaves()
}

/** Starts again (after a restore or a move is staged). Leaving this way skips will-quit, so what Tasogare started is ended here. */
function restart(): void {
  saveAtOnce()
  code.stopAll()
  mcp.closeAll()
  closeExtras()
  local.stopEngine()
  app.relaunch()
  app.exit(0)
}

function dataInfo(): DataInfo {
  const err = db.kvGet<{ message: string }>('backups.error')
  const last = db.kvGet<DataInfo['lastChange']>('data.lastRestore') ?? lastLocationChange() ?? null
  return {
    folder: app.getPath('userData'),
    moved: isMoved(),
    standard: standardFolder(),
    lastChange: last && { ...last, detail: last.kind === 'restore-failed' ? inWords(last.detail) : last.kind === 'restored' ? last.detail : moveInWords(last.detail) },
    backups: { ...backupSettings(), resolvedFolder: backupFolder(), last: db.kvGet<number>('backups.last') ?? null, lastError: err ? inWords(err.message) : null }
  }
}

/** A move to another folder: checked, backed up first, then done on a restart. Returns why not, or restarts. */
async function startMove(target: string): Promise<string | null> {
  const why = checkTarget(target, app.getPath('userData'))
  if (why) return why
  if (!(await savedForRestart())) return null
  await createBackup('before-move')
  stageMove(target)
  db.kvSet('data.lastRestore', null)
  restart()
  return null
}

function isWebUrl(url: string): boolean {
  return /^https?:\/\//i.test(url)
}

// Fully local: the interface itself never reaches the network. Model calls run in this
// process, so the only outbound traffic is to providers the user configured.
function lockDownNetwork(): void {
  const devOrigin = devUrl ? new URL(devUrl).host : null
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['<all_urls>'] },
    (details, callback) => {
      const url = new URL(details.url)
      // Only a file on one of this PC's drives is local: file://computer/share is the network too. The
      // address as it came, because taking it apart drops the name "localhost".
      if (!/^(https?|wss?|file):$/.test(url.protocol) || /^file:\/\/\/[a-z]:\//i.test(details.url)) return callback({})
      const allowed = devOrigin !== null && url.host === devOrigin
      callback({ cancel: !allowed })
    }
  )
  // The microphone only, for dictation, and only for Tasogare's own page; everything else is refused.
  const ownPage = (url: string): boolean => url.startsWith('file:') || (devOrigin !== null && url.includes(devOrigin))
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    const audioOnly = permission === 'media' && 'mediaTypes' in details && (details.mediaTypes ?? []).every((t) => t === 'audio')
    callback(audioOnly && ownPage(wc.getURL()))
  })
  session.defaultSession.setPermissionCheckHandler((wc, permission) => permission === 'media' && !!wc && ownPage(wc.getURL()))
}

/** Window frame colours per theme: the title bar overlay sits outside the page, so it's set here. */
const frameFor = (theme: string | undefined): { night: string; symbol: string } => themeInfo(theme ?? 'twilight')

function createWindow(): BrowserWindow {
  const frame = db.kvGet<{ night: string; symbol: string }>('themeFrame') ?? frameFor(db.kvGet<string>('theme'))
  // The window opens where it was last closed, maximized or not. Test runs keep the fixed size their
  // screenshots and timings expect.
  const primary = screen.getPrimaryDisplay()
  const areas = [primary, ...screen.getAllDisplays().filter(d => d.id !== primary.id)].map(d => d.workArea)
  // Started by hand after being quit minimized, it opens as it was before (maximized if it was),
  // never minimized: only a start with Windows may bring it back minimized, and Tasogare has none.
  const place = testDir ? { maximized: false } : placement(db.kvGet<WindowState>('windowState') ?? null, areas)
  const win = new BrowserWindow({
    width: place.width ?? 1280,
    height: place.height ?? 820,
    ...(place.x !== undefined && place.y !== undefined ? { x: place.x, y: place.y } : {}),
    minWidth: Math.min(720, place.width ?? 720),
    minHeight: Math.min(480, place.height ?? 480),
    // Shown at once in the theme's own colour: waiting for the first paint of a hidden window kept
    // it from view a few hundred milliseconds longer than the page needed.
    // A maximized window shows as it maximizes, so it never flashes at its smaller size first.
    show: !place.maximized,
    backgroundColor: frame.night,
    title: LOCAL ? '黄昏 Local' : '黄昏',
    titleBarStyle: 'hidden',
    // A pixel short of the page's 40 px bar, so the line under the bar runs on under the window's buttons.
    titleBarOverlay: { color: frame.night, symbolColor: frame.symbol, height: 39 },
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      // On Windows this is the system's own spellchecker: offline, with the languages Windows has.
      spellcheck: true
    }
  })
  // maximize() shows the window without giving it the keyboard, so it could open behind the one in
  // front; a start that came while it was being made wants it in front too.
  if (place.maximized) win.maximize()
  if (place.maximized || bringForward) win.focus()
  bringForward = false
  if (!testDir) trackWindow(win, (state) => db.kvSet('windowState', state))
  mark('windowShown')
  // Windows signs out or shuts down: it doesn't wait for the usual goodbyes.
  win.on('query-session-end', saveAtOnce)
  win.on('session-end', () => {
    saveAtOnce()
    problems.finish()
  })
  attachContextMenu(win)
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  // "#e2e" lets the end-to-end test (and the showcase) reach the editor; it does nothing otherwise.
  // Any "#" also begins in the last chat instead of on the start page (startPage.ts).
  const hash = e2eDir || showcaseDir || actsDir ? 'e2e' : selfTestDir ? 'selftest' : undefined
  // Window settings a restore brought back (theme, motion, shortcuts) go in once, then a reload.
  const restoredSettings = restoredWindowSettings(app.getPath('userData'))
  if (restoredSettings) {
    win.webContents.once('did-finish-load', () => {
      void win.webContents
        .executeJavaScript(`(() => { const s = ${JSON.stringify(restoredSettings)}; for (const k of Object.keys(localStorage)) if (k.startsWith('twilight.')) localStorage.removeItem(k); for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v) })()`)
        .then(() => {
          forgetRestoredWindowSettings(app.getPath('userData'))
          win.webContents.reload()
        })
        .catch(() => undefined)
    })
  }
  mark('pageNavigation')
  if (devUrl) void win.loadURL(hash ? `${devUrl}#${hash}` : devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { hash })
  return win
}

const folders = (): ChatFolder[] => workspaces.listWorkspaces()


/** Reads text files picked by the user; binary files are refused rather than injected as noise. */
async function pickAttachments(win: BrowserWindow | null): Promise<Attachment[]> {
  const options: Electron.OpenDialogOptions = {
    title: t('Attach files'),
    // The folder you last attached from, so a set of files is a click away; the writing folder at first.
    defaultPath: db.kvGet<string>('lastAttachFolder') ?? docs.writingFolder(),
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: t('Everything Tasogare can attach'), extensions: ['md', 'txt', 'markdown', 'json', 'csv', 'tsv', 'yaml', 'yml', 'xml', 'html', 'htm', 'log', 'ini', 'toml', 'pdf', ...IMAGE_EXTENSIONS] },
      { name: t('Images and PDFs'), extensions: ['pdf', ...IMAGE_EXTENSIONS] },
      { name: t('Text and documents'), extensions: ['md', 'txt', 'markdown', 'json', 'csv', 'tsv', 'yaml', 'yml', 'xml', 'html', 'htm', 'log', 'ini', 'toml'] },
      { name: t('Code'), extensions: ['ts', 'tsx', 'js', 'jsx', 'py', 'rs', 'go', 'java', 'cs', 'cpp', 'c', 'h', 'css', 'sql', 'sh', 'ps1', 'lua', 'rb', 'php'] },
      { name: t('All files'), extensions: ['*'] }
    ]
  }
  const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (result.canceled) return []
  if (result.filePaths[0]) db.kvSet('lastAttachFolder', dirname(result.filePaths[0]))
  const out: Attachment[] = []
  for (const file of result.filePaths) {
    const name = basename(file)
    const { kind, mediaType } = attachmentKind(name)
    const info = await stat(file)
    const big = tooBig(kind, info.size, name)
    if (big) throw new Error(big)
    if (kind !== 'text') {
      out.push({ name, text: '', kind, mediaType, data: (await readFile(file)).toString('base64') })
      continue
    }
    const text = await readFile(file, 'utf8')
    if (text.includes('\u0000')) throw new Error(t("{name} isn't a text file. Text, images (PNG, JPEG, GIF, WebP) and PDFs can be attached.", { name }))
    out.push({ name, text })
  }
  return out
}

const summary = (c: db.ConversationRow): ConversationSummary => ({
  id: c.id,
  title: c.title,
  updatedAt: c.updated_at,
  modelId: (JSON.parse(c.settings) as { modelId: string }).modelId,
  folderId: c.folder_id,
  pinned: !!c.pinned,
  deletedAt: c.deleted_at ?? undefined
})

type Handlers ={ [K in keyof TwilightApi]?: (event: Electron.IpcMainInvokeEvent, ...args: never[]) => unknown }

/** Deletes chats in the trash for good, with the copies of files that were attached in them and never sent. */
async function chatsGone(chats: { id: string }[]): Promise<void> {
  for (const { id } of chats) db.deleteConversationForever(id)
  // A copy another program has open stays behind; the chat is gone all the same.
  for (const { id } of chats) await forgetFiles(CHAT_DRAFT + id).catch(() => undefined)
}

function registerIpc(): void {
  const handlers: Handlers = {
    listConversations: () => db.listConversations().map(summary),
    listTrash: () => db.listTrash().map(summary),
    restoreConversation: (_e, id: string) => db.restoreConversation(id),
    deleteForever: (_e, id: string) => chatsGone(db.listTrash().filter((c) => c.id === id)),
    emptyTrash: () => chatsGone(db.listTrash()),
    getRequestLogs: () => ({ enabled: logs.loggingEnabled(), folder: logs.logsFolder(), encrypted: logs.canEncrypt() }),
    getColumnWidth: (_e, story: boolean) => {
      const width = db.kvGet<number>(story === true ? 'column.story' : 'column.code')
      return typeof width === 'number' && Number.isInteger(width) && width >= 480 && width <= 32768 ? width : null
    },
    setColumnWidth: (_e, story: boolean, width: number) => {
      if (Number.isInteger(width) && width >= 480 && width <= 32768) db.kvSet(story === true ? 'column.story' : 'column.code', width)
    },
    setRequestLogs: (_e, enabled: boolean) => db.kvSet('requestLogs', enabled),
    listRequestLogDays: () => logs.listLogDays(),
    readRequestLogDay: (_e, day: string) => logs.readLogDay(String(day)),
    exportRequestLogs: async (e, range: logs.LogRange) => {
      if (!['hour', 'day', 'week', 'month', 'year', 'all'].includes(range)) return { saved: false, entries: 0 }
      const entries = await logs.logsSince(range)
      if (!entries.length) return { saved: false, entries: 0 }
      const win = BrowserWindow.fromWebContents(e.sender)
      const name = range === 'all' ? 'all' : `last ${range}`
      const options: Electron.SaveDialogOptions = {
        title: t('Export request logs'),
        defaultPath: t('Tasogare request logs ({name}).txt', { name }),
        filters: [
          { name: t('Readable text'), extensions: ['txt'] },
          { name: 'JSON Lines', extensions: ['jsonl'] }
        ]
      }
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return { saved: false, entries: entries.length }
      const text = /\.jsonl$/i.test(result.filePath) ? entries.map((x) => JSON.stringify(x)).join('\n') + '\n' : logs.readableLogs(entries)
      await writeFile(result.filePath, text, 'utf8')
      return { saved: true, entries: entries.length }
    },
    createConversation: (_e, folderId?: string | null, personaId?: string | null, reuseId?: string | null) =>
      chat.create(folderId ?? null, personaId ?? null, reuseId ?? null),
    listFolders: () => folders(),
    createFolder: (_e, name: string) => (db.createFolder(name.trim() || t('New folder')), folders()),
    renameFolder: (_e, id: string, name: string) => (name.trim() && db.updateFolder(id, { name: name.trim() }), folders()),
    updateWorkspace: (_e, id: string, patch: WorkspacePatch) => (workspaces.updateWorkspace(id, patch), folders()),
    pickAttachments: (e) => pickAttachments(BrowserWindow.fromWebContents(e.sender)),
    importRubric: async (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const options: Electron.OpenDialogOptions = { title: t('Import a rubric'), properties: ['openFile'], filters: [{ name: t('Rubric'), extensions: ['json'] }] }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return null
      const rubric = judge.parseRubric(await readFile(result.filePaths[0], 'utf8'))
      return { rubrics: judge.saveRubric(rubric), id: rubric.id }
    },
    exportRubric: async (e, id: string) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const text = judge.rubricFile(id)
      const options: Electron.SaveDialogOptions = { title: t('Export rubric'), defaultPath: `${id}.rubric.json`, filters: [{ name: t('Rubric'), extensions: ['json'] }] }
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return false
      await writeFile(result.filePath, text)
      return true
    },
    getLibrary: () => library.getLibrary(),
    savePersona: (_e, persona: Persona) => library.savePersona(persona),
    deletePersona: (_e, id: string) => library.deletePersona(id),
    savePrompt: (_e, prompt: SavedPrompt) => library.savePrompt(prompt),
    deletePrompt: (_e, id: string) => library.deletePrompt(id),
    importLibrary: async (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const options: Electron.OpenDialogOptions = { title: t('Import personas and prompts'), properties: ['openFile'], filters: [{ name: t('Tasogare library'), extensions: ['json'] }] }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return null
      return library.importLibrary(await readFile(result.filePaths[0], 'utf8'))
    },
    exportLibrary: async (e, ids?: string[]) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const text = library.libraryFile(ids)
      const options: Electron.SaveDialogOptions = { title: t('Export personas and prompts'), defaultPath: 'tasogare-library.json', filters: [{ name: t('Tasogare library'), extensions: ['json'] }] }
      const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return false
      await writeFile(result.filePath, text)
      return true
    },
    listPresets: () => db.kvGet<SettingsPreset[]>('presets') ?? [],
    listModelDefaults: () => db.kvGet<ModelDefaults>('modelDefaults') ?? {},
    setModelDefaults: (_e, providerId: string, modelId: string, settings: Partial<ChatSettings> | null) => {
      const all = { ...(db.kvGet<ModelDefaults>('modelDefaults') ?? {}) }
      if (settings) all[modelKey(providerId, modelId)] = pickModelDefaults(settings)
      else delete all[modelKey(providerId, modelId)]
      db.kvSet('modelDefaults', all)
      return all
    },
    savePreset: (_e, preset: SettingsPreset) => {
      const list = (db.kvGet<SettingsPreset[]>('presets') ?? []).filter((p) => p.name !== preset.name)
      list.push(preset)
      list.sort((a, b) => a.name.localeCompare(b.name))
      db.kvSet('presets', list)
      return list
    },
    deletePreset: (_e, name: string) => {
      const list = (db.kvGet<SettingsPreset[]>('presets') ?? []).filter((p) => p.name !== name)
      db.kvSet('presets', list)
      return list
    },
    setFolderCollapsed: (_e, id: string, collapsed: boolean) => (db.updateFolder(id, { collapsed: collapsed ? 1 : 0 }), folders()),
    deleteFolder: (_e, id: string) => (db.deleteFolder(id), folders()),
    moveConversation: (_e, id: string, folderId: string | null) => db.fileConversation(id, { folder_id: folderId }),
    pinConversation: (_e, id: string, pinned: boolean) => db.fileConversation(id, { pinned: pinned ? 1 : 0 }),
    openConversation: (_e, id: string) => chat.view(id),
    renameConversation: (_e, id: string, title: string) => db.updateConversation(id, { title }),
    deleteConversation: (_e, id: string) => {
      chat.stop(id, 'both')
      db.trashConversation(id)
    },
    updateChatSettings: (_e, id: string, patch, pane?: Pane) => chat.updateSettings(id, patch, pane),
    send: (e, id: string, text: string, target?: SendTarget, attachments?: Attachment[]) =>
      chat.send(e.sender, id, text, target, attachments),
    regenerate: (e, id: string, nodeId: string, pane?: Pane) => chat.regenerate(e.sender, id, nodeId, pane),
    drafts: (e, id: string, nodeId: string, count: number, prompts?: string[]) => chat.drafts(e.sender, id, nodeId, count, prompts),
    multiverse: (_e, id: string, userNodeId: string) => chat.multiverse(id, userNodeId),
    replyConfidence: (_e, id: string, nodeId: string) => chat.replyConfidence(id, nodeId),
    branchFromWord: (e, id: string, nodeId: string, prefix: string) => chat.branchFromWord(e.sender, id, nodeId, prefix),
    versions: (_e, id: string, userNodeId: string) => chat.versions(id, userNodeId),
    deleteMessage: (_e, id: string, nodeId: string, kind: 'single' | 'below', pane?: Pane) => chat.deleteMessage(id, nodeId, kind, pane),
    listDeletions: (_e, id: string) => chat.listDeletions(id),
    viewDeletion: (_e, id: string, deletionId: string) => chat.viewDeletion(id, deletionId),
    restoreDeletion: (_e, id: string, deletionId: string, pane?: Pane) => chat.restoreDeletion(id, deletionId, pane),
    editMessage: (e, id: string, nodeId: string, text: string, pane?: Pane, send?: boolean) => chat.editMessage(e.sender, id, nodeId, text, pane, send),
    setAttachmentRemoved: (_e, id: string, nodeId: string, index: number, removed: boolean) => chat.setAttachmentRemoved(id, nodeId, index, removed),
    switchBranch: (_e, id: string, nodeId: string, direction: -1 | 1, pane?: Pane) =>
      chat.switchBranch(id, nodeId, direction, pane),
    stop: (_e, id: string, target?: SendTarget) => chat.stop(id, target),
    cloneIntoSplit: (_e, id: string, nodeId?: string) => chat.cloneIntoSplit(id, nodeId),
    closeSplit: (_e, id: string, keep: Pane) => chat.closeSplit(id, keep),
    setBlind: (_e, id: string, on: boolean) => chat.setBlind(id, on),
    voteArena: (_e, id: string, winner: ArenaWinner) => chat.voteArena(id, winner),
    arenaVotes: () => chat.arenaVotes(),
    branchToNewChat: (_e, id: string, nodeId: string, pane?: Pane) => chat.branchToNewChat(id, nodeId, pane),
    searchAll: (_e, query: string) => searchAll(query),
    listMcpServers: () => mcp.listServers(),
    saveMcpServer: (_e, server: McpServerInput) => mcp.saveServer(server),
    deleteMcpServer: (_e, id: string) => mcp.deleteServer(id),
    testMcpServer: (_e, id: string) => mcp.testServer(id),
    respondToolApproval: (_e, id: string, response: ToolApprovalResponse) => chat.respondApproval(id, response),
    getImageConfig: () => imageConfig(),
    setImageConfig: (_e, config: ImageConfig | null) => setImageConfig(config),
    listCodeSessions: () => code.listSessions(),
    newCodeSession: (e, story?: boolean) => code.newSession(BrowserWindow.fromWebContents(e.sender), undefined, story === true),
    openCodeSession: async (_e, id: string) => {
      await code.catchUp(id)
      return code.openSession(id)
    },
    sendCode: (_e, id: string, text: string, files?: Attachment[], now?: boolean) => code.say(id, text, files, now === true),
    unsayCode: (_e, id: string, waiting: string) => code.unsay(id, waiting),
    sendCodeAtOnce: (_e, id: string, waiting: string) => code.sendAtOnce(id, waiting),
    sendWaitingCode: (_e, id: string) => code.sendWaiting(id),
    addCodeFolder: (e, id: string) => code.addFolder(BrowserWindow.fromWebContents(e.sender), id),
    dropCodeFolder: (e, id: string, path: string) => {
      if (!path) throw new Error(t("That folder couldn't be read. Use the folder button instead."))
      return code.addFolder(BrowserWindow.fromWebContents(e.sender), id, path)
    },
    removeCodeFolder: (_e, id: string, folder: string) => code.removeFolder(id, folder),
    codeFiles: (_e, id: string, files: CodeFile[], draft?: boolean) => code.sessionFiles(id, files, draft),
    keepCodeDraft: (_e, id: string, files: import('@shared/types').DraftItem[]) => code.keepDraft(id, files),
    confirmCodeDraft: (_e, id: string, token: string) => code.confirmCodeDraft(id, token),
    respondCode: (_e, id: string, pendingId: string, response: CodeResponse) => code.respond(id, pendingId, response),
    stopCode: (_e, id: string) => code.stop(id),
    undoCode: (_e, id: string, all: boolean) => code.undo(id, all),
    setCodeOptions: (_e, id: string, patch: { mode?: CodeMode; providerId?: string; modelId?: string; web?: boolean }) => code.setOptions(id, patch),
    sendCodeAgain: (_e, id: string, entryIndex: number, text?: string) => code.sendAgain(id, entryIndex, text),
    showCodeVersion: (_e, id: string, at: number, n: number) => code.showVersion(id, at, n),
    tryStoryModel: (_e, id: string, at: number, choices: Parameters<typeof code.tryModel>[2], name: string) => code.tryModel(id, at, choices, name),
    nextInStoryTrial: (_e, id: string) => code.nextInTrial(id),
    keepStoryTrial: (_e, id: string) => code.keepTrial(id),
    dropStoryTrial: (_e, id: string) => code.dropTrial(id),
    rewindCode: (_e, id: string, entryIndex: number) => code.rewind(id, entryIndex),
    deleteCodeSession: (_e, id: string) => code.deleteSession(id),
    listCodeTrash: () => code.listTrash(),
    restoreCodeSession: (_e, id: string) => code.restoreSession(id),
    deleteCodeSessionForever: (_e, id: string) => code.deleteSessionForever(id),
    emptyCodeTrash: (_e, story: boolean) => code.emptyTrash(story),
    codeExtras: (_e, id: string) => listExtras(code.openSession(id).folder),
    showCodeExtra: (_e, id: string, extra: string) => showExtra(code.openSession(id).folder, extra),
    setCodeExtra: (_e, id: string, extra: string, seen: string | null) => {
      const { folder } = code.openSession(id)
      if (seen === null) closeExtra(folder, extra)
      return setExtra(folder, extra, seen)
    },
    storyStatus: (_e, refresh?: boolean, account?: string) => storyStatus(refresh === true, account),
    storyAccounts: () => listAccounts(),
    addStoryAccount: (_e, name: string) => addAccount(name),
    removeStoryAccount: (_e, id: string) => removeAccount(id),
    openCodeState: () => openCodeState(),
    checkOpenCode: (_e, now?: boolean) => checkOpenCode(now === true),
    installOpenCode: () => installOpenCode(),
    goBackOpenCode: () => goBackOpenCode(),
    signInOpenCode: (_e, id: string) => signInOpenCode(id),
    cancelOpenCodeSignIn: () => cancelOpenCodeSignIn(),
    signOutOpenCode: (_e, id: string) => signOutOpenCode(id),
    refreshSignIns: (_e, now?: boolean) => refreshSignIns(now === true),
    setStoryOptions: (_e, id: string, patch: Parameters<typeof code.setStoryOptions>[1]) => code.setStoryOptions(id, patch),
    storyPlaces: (_e, id: string) => code.placesOf(id),
    storyPanel: (_e, id: string) => code.panelOf(id),
    storyDoc: (_e, id: string, path: string, section?: string) => code.docOf(id, String(path), section ? String(section) : undefined),
    storyContext: (_e, id: string) => code.contextOfStory(id),
    watchStory: (_e, id: string | null) => code.watchStory(id),
    storyMemory: (_e, id: string) => code.memoryOf(id),
    agreeToComplete: (_e, id: string, shown: string) => code.agreeToComplete(id, String(shown)),
    setCheckpoint: (_e, id: string, section: number) => code.setCheckpoint(id, section),
    endCompleting: (_e, id: string) => code.endCompleting(id),
    setStoryOpen: (_e, id: string, items: string[], was: string[]) => code.setStoryOpen(id, items, was),
    storyArcs: (_e, id: string, name?: string) => code.storyArcs(id, String(name ?? '')),
    storyArcText: (_e, id: string, path: string) => code.arcTextOf(id, String(path)),
    storyArcFiles: (_e, id: string, path: string) => code.arcFiles(id, String(path)),
    storyArcFileText: (_e, id: string, path: string, file: string) => code.arcFileTextOf(id, String(path), String(file)),
    storyArcChanges: (_e, id: string) => code.arcChanges(id),
    acceptStoryArc: (_e, id: string, seen: Record<string, string>) => code.acceptArcChanges(id, { ...seen }),
    archiveStoryArc: (_e, id: string, path: string, shown: string) => code.changeArcArchive(id, String(path), String(shown)),
    restoreStoryArc: (_e, id: string, entry: string) => code.changeArcArchive(id, String(entry)),
    designStoryAgent: (_e, id: string, brief: string) => code.designStoryAgent(id, brief),
    updateStoryAgent: (_e, id: string, action: import('@shared/story').AgentAction) => code.updateStoryAgent(id, action),
    answerProposedAgent: (_e, id: string, key: string, add: boolean) => code.answerProposedAgent(id, String(key), add === true),
    writeArcDraft: (_e, id: string, name: string, template: string, idea: string) => code.writeArcDraft(id, String(name), String(template), String(idea)),
    saveWrittenArc: (_e, id: string, name: string, text: string) => code.saveWrittenArc(id, String(name), String(text)),
    makeStoryArc: (_e, id: string, name: string, template: string) => code.newArc(id, String(name), String(template)),
    keepArcTemplate: (_e, id: string, path: string) => code.keepArcTemplate(id, String(path)),
    dropArcTemplate: (_e, id: string, name: string) => code.dropArcTemplate(id, String(name)),
    startStoryArc: (_e, id: string, path: string, shown: string, kind: ArcKind, seen: Record<string, string>) => code.beginArc(id, String(path), String(shown), (['canon', 'alternate', 'aside', 'standalone'] as const).find((k) => k === kind) ?? 'standalone', { ...seen }),
    endStoryArc: (_e, id: string) => code.finishArc(id),
    cancelStoryArc: (_e, id: string) => code.cancelArc(id),
    answerArcEnd: (_e, id: string, key: string, end: boolean) => code.finishArc(id, String(key), end !== true),
    prepareStory: (_e, id: string) => code.prepareStory(id),
    checkStory: (_e, id: string) => code.checkStory(id),
    setStorySettings: (_e, id: string, patch: Parameters<typeof code.setSettings>[1]) => code.setSettings(id, patch),
    setCodeAgent: (_e, id: string, patch: Parameters<typeof code.setAgent>[1]) => code.setAgent(id, patch),
    agreeToStoryRules: (_e, id: string, restart?: boolean) => code.agreeToRules(id, restart === true),
    storyRuleText: (_e, id: string, file: string) => ruleText(code.openSession(id).folder, file),
    getPrices: () => db.kvGet<CustomPrice[]>('prices') ?? [],
    setPrices: (_e, list: CustomPrice[]) => {
      db.kvSet('prices', list)
      setCustomPrices(list)
      return list
    },
    usageStats: (_e, range: UsageRange) => usageStats(range),
    copyText: (_e, text: string) => clipboard.writeText(String(text)),
    renameDoc: (_e, path: string, name: string) => docs.renameDoc(path, name),
    renameDocFolder: (_e, path: string, name: string) => docs.renameDocFolder(path, name),
    trashDocPath: (_e, path: string, kind: 'doc' | 'folder') => docs.trashDocPath(path, kind),
    revealMessage: (_e, id: string, nodeId: string) => chat.revealMessage(id, nodeId),
    branchMap: (_e, id: string) => chat.branchMap(id),
    listProviders: () => providers.getProviders(),
    approveProviderAddress: (_e, id: string, expected: string, address: string) => providers.approveProviderAddress(id, expected, address),
    saveProvider: (_e, config, apiKey?: string) => providers.saveProvider(config, apiKey),
    deleteProvider: (_e, id: string) => providers.deleteProvider(id),
    addProviderKey: (_e, id: string, name: string, apiKey: string) => providers.addProviderKey(id, name, apiKey),
    useProviderKey: (_e, id: string, keyId: string) => providers.useProviderKey(id, keyId),
    renameProviderKey: (_e, id: string, keyId: string, name: string) => providers.renameProviderKey(id, keyId, name),
    removeProviderKey: (_e, id: string, keyId: string) => providers.removeProviderKey(id, keyId),
    listModels: (_e, refresh?: boolean) => providers.listModels(refresh),
    testProvider: (_e, id: string) => providers.testProvider(id),
    getDefaults: () => chat.getDefaults(),
    setDefaults: (_e, patch) => chat.setDefaults(patch),
    listRubrics: () => judge.listRubrics(),
    saveRubric: (_e, rubric: Rubric) => judge.saveRubric(rubric),
    deleteRubric: (_e, id: string) => judge.deleteRubric(id),
    listJudgments: () => judge.listJudgments(),
    getJudgment: (_e, id: string) => judge.getJudgment(id),
    runJudge: (e, input: JudgeInput) => judge.runJudge(e.sender, input),
    runJudgeRound: (e, input: JudgeInput) => judge.runRound(e.sender, input),
    getLeaderboard: (_e, roundId?: string | null) => judge.getLeaderboard(roundId),
    stopJudge: (_e, id: string) => judge.stopJudge(id),
    deleteJudgment: (_e, id: string) => judge.deleteJudgment(id),
    listBattles: () => battle.listBattles(),
    getBattle: (_e, id: string) => battle.getBattle(id),
    createBattle: (e, setup: BattleSetup) => battle.createBattle(e.sender, setup),
    addBattlePass: (e, id: string) => battle.addPass(e.sender, id),
    continueBattleSide: (e, id: string, pass: number, side: number) => battle.continueSide(e.sender, id, pass, side),
    redoBattleSide: (e, id: string, pass: number, side: number) => battle.redoSide(e.sender, id, pass, side),
    stopBattleSide: (_e, id: string, pass: number, side: number) => battle.stopSide(id, pass, side),
    setBattleFinished: (_e, id: string, pass: number, side: number, finished: boolean) => battle.setFinished(id, pass, side, finished),
    judgeBattle: (e, id: string, passes: number[]) => battle.judgePasses(e.sender, id, passes),
    deleteBattle: (_e, id: string) => battle.deleteBattle(id),
    getWritingFolder: () => docs.writingFolder(),
    chooseWritingFolder: async (e) => {
      const folder = await docs.chooseWritingFolder(BrowserWindow.fromWebContents(e.sender))
      if (folder) {
        insights.watchFolder()
        void insights.scan()
      }
      return folder
    },
    getInsights: (e) => insights.subscribe(e.sender),
    rescanInsights: async () => {
      await insights.scan()
      return insights.summary()
    },
    setCharacters: (_e, list: TrackedCharacter[]) => insights.setCharacters(list),
    removeWordAddition: (_e, id: string) => insights.removeAddition(id),
    restoreWordAddition: (_e, id: string) => insights.restoreAddition(id),
    getAiState: () => insightsAi.state(),
    setAiConfig: (_e, config: AiConfig) => insightsAi.setConfig(config),
    planStory: (_e, files: string[] | null, opts?: StoryOptions) => insightsAi.plan(files, opts ?? {}),
    runStory: (_e, mode: 'quick' | 'deep', files: string[] | null, opts?: StoryOptions) => insightsAi.runStory(mode === 'deep' ? 'deep' : 'quick', files, opts ?? {}),
    runFocus: () => insightsAi.runFocus(),
    runNotes: () => insightsAi.runNotes(),
    stopAi: () => insightsAi.stop(),
    forgetAiResult: (_e, kind: 'story' | 'focus' | 'notes', at: number) => insightsAi.forget(kind, at),
    redoTags: (_e, at: number) => insightsAi.redoTags(Number(at)),
    getWrappedOpen: () => wrapped.wrappedOpen(),
    hideWrappedBanner: (_e, year: number) => wrapped.hideWrappedBanner(Number(year)),
    listWrapped: () => wrapped.wrappedYears(),
    getWrapped: (_e, year: number) => wrapped.wrappedFor(Number(year)),
    wrappedWriterType: (_e, year: number) => insightsAi.writerType(Number(year)),
    wrappedReadYear: (_e, year: number) => insightsAi.readYear(Number(year)),
    saveWrappedImage: async (e, rect: { x: number; y: number; width: number; height: number }, year: number) => {
      // The recap card as it is drawn on screen, saved where the user says (in test runs, beside the results).
      const area = { x: Math.max(0, Math.round(rect.x)), y: Math.max(0, Math.round(rect.y)), width: Math.max(1, Math.round(rect.width)), height: Math.max(1, Math.round(rect.height)) }
      const image = await e.sender.capturePage(area)
      const name = `Tasogare Wrapped ${Number(year)}.png`
      let file: string
      if (e2eDir) file = join(e2eDir, name)
      else {
        const win = BrowserWindow.fromWebContents(e.sender)
        const options: Electron.SaveDialogOptions = { title: t('Save your Wrapped'), defaultPath: join(app.getPath('pictures'), name), filters: [{ name: t('PNG image'), extensions: ['png'] }] }
        const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
        if (result.canceled || !result.filePath) return null
        file = result.filePath
      }
      await writeFile(file, image.toPNG())
      return file
    },
    arrangeTags: (_e, at: number) => insightsAi.arrangeResult(Number(at)),
    dismissTagWarning: (_e, at: number, which: 'uncombined' | 'unsorted' | 'unarranged') =>
      insightsAi.dismissTagWarning(Number(at), which === 'uncombined' || which === 'unsorted' ? which : 'unarranged'),
    exportReport: async (_e, kind: reports.ReportKind, includeAi: boolean, open: boolean) => {
      const file = await reports.exportReport(kind, includeAi)
      if (open) await reports.openReport(file)
      return file
    },
    openReportsFolder: async () => {
      await mkdir(reports.reportsFolder(), { recursive: true })
      await shell.openPath(reports.reportsFolder())
    },
    listDocs: () => docs.listDocs(),
    listDocFolders: () => docs.listDocFolders(),
    createDocFolder: (_e, path: string) => docs.createDocFolder(path),
    moveDoc: (_e, path: string, folder: string) => docs.moveDoc(path, folder),
    readDoc: (_e, path: string) => docs.readDoc(path),
    writeDoc: (_e, path: string, text: string, base?: docs.DocBase) => docs.saveDoc(path, text, base),
    createDoc: (_e, name: string, folder?: string) => docs.createDoc(name, folder),
    getDocContext: (_e, path: string) => docs.getDocContext(path),
    setDocContext: (_e, path: string, context: DocContext) => docs.setDocContext(path, context),
    runWritingTool: (e, requestId: string, request: WritingRequest) => writing.runWritingTool(e.sender, requestId, request),
    stopWritingTool: (_e, requestId: string) => writing.stopWritingTool(requestId),
    checkContinuity: (_e, docPath: string, passage: string, references: string[]) => writing.checkContinuity(docPath, passage, references),
    askContinuity: (_e, docPath: string, passage: string, references: string[], question: string) => writing.askContinuity(docPath, passage, references, question),
    continuityPresets: () => db.kvGet<ContinuityPreset[]>('continuityPresets') ?? [],
    saveContinuityPresets: (_e, presets: ContinuityPreset[]) => {
      db.kvSet('continuityPresets', presets)
      return presets
    },
    getAppInfo: () => ({ version: app.getVersion(), dataFolder: app.getPath('userData'), electron: process.versions.electron, local: LOCAL, plans: plansAllowed(), edition: EDITION }),
    getDocLibrary: () => ({ settings: librarySettings(), status: libraryStatus() }),
    setDocLibrarySettings: (_e, patch: Partial<LibrarySettings>) => setLibrarySettings(patch),
    addDocLibraryFolder: async (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const options: Electron.OpenDialogOptions = { title: t('Add a folder to the document library'), properties: ['openDirectory'] }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return null
      const folders = librarySettings().folders
      return folders.includes(result.filePaths[0]) ? librarySettings() : setLibrarySettings({ folders: [...folders, result.filePaths[0]] })
    },
    removeDocLibraryFolder: (_e, path: string) => setLibrarySettings({ folders: librarySettings().folders.filter((f) => f !== path) }),
    reindexDocLibrary: async () => {
      await reindexLibrary()
      return libraryStatus()
    },
    searchDocLibrary: (_e, query: string) => searchLibrary(query),
    scoutDocLibrary: (_e, query: string) => scout(query, ''),
    getLocalModels: () => local.localState(),
    voiceState: () => voice.voiceState(),
    speak: (_e, text: string) => voice.speak(text),
    installWhisper: () => void voice.installWhisper(),
    downloadVoiceModel: (_e, file: string) => void voice.downloadVoiceModel(file),
    cancelVoiceModel: (_e, file: string) => voice.cancelVoiceModel(file),
    setVoiceSettings: (_e, patch) => voice.setVoiceSettings(patch),
    transcribe: (_e, wav: Uint8Array) => voice.transcribe(wav),
    searchHubModels: (_e, query: string) => local.searchHub(query),
    hubModelVariants: (_e, repo: string) => local.hubVariants(repo),
    downloadLocalModel: (_e, repo: string, variant: HubVariant) => void local.downloadModel(repo, variant),
    cancelLocalDownload: (_e, key: string) => local.cancelDownload(key),
    removeLocalModel: (_e, name: string) => local.removeModel(name),
    setLocalModelOptions: (_e, name: string, options: LocalModelOptions | null) => local.setModelOptions(name, options),
    unloadLocalModel: (_e, id: string) => local.unloadModel(id),
    chooseModelsFolder: async (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const options: Electron.OpenDialogOptions = { title: t('Choose a folder for models'), defaultPath: local.modelsFolder(), properties: ['openDirectory', 'createDirectory'] }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (!result.canceled && result.filePaths[0]) await local.setModelsFolder(result.filePaths[0])
      return local.localState()
    },
    openModelsFolder: async () => {
      await mkdir(local.modelsFolder(), { recursive: true })
      await shell.openPath(local.modelsFolder())
    },
    installLlama: () => void local.installEngine(),
    checkLlama: (_e, now?: boolean) => local.checkEngine(now === true),
    setLlamaChannel: (_e, channel: string) => local.setEngineChannel(channel === 'newest' ? 'newest' : 'stable'),
    goBackLlama: () => local.goBackEngine(),
    startLlama: () => local.startEngine(),
    stopLlama: () => local.stopEngine(),
    setLlamaAutoStart: (_e, on: boolean) => local.setAutoStart(on),
    testScout: async (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const options: Electron.OpenDialogOptions = { title: t('Choose a scout test file'), properties: ['openFile'], filters: [{ name: t('Scout tests'), extensions: ['json'] }] }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return null
      const cases = parseScoutCases(await readFile(result.filePaths[0], 'utf8'))
      return { file: basename(result.filePaths[0]), results: await testScout(cases, new AbortController().signal, () => undefined) }
    },
    getSpellcheck: () => spellcheckOn(),
    getLanguage: () => languageSetting(),
    setLanguage: (_e, choice: unknown) => setLanguage(choice),
    startAgain: async () => {
      if (await savedForRestart()) restart()
    },
    editPassage: (_e, id: string, nodeId: string, passage: string, instruction: string, withChat: boolean, pane?: Pane) => chat.editPassage(id, nodeId, passage, instruction, withChat, pane),
    stopPassage: (_e, id: string, pane?: Pane) => chat.stopPassage(id, pane),
    compactChat: (_e, id: string, pane?: Pane) => chat.compact(id, pane),
    cancelCompaction: (_e, id: string) => chat.cancelCompaction(id),
    getCompaction: () => chat.compactionSettings(),
    setCompaction: (_e, patch: Partial<chat.CompactionSettings>) => chat.setCompactionSettings(patch),
    listBookmarks: (_e, conversationId: string) => db.kvGet<Record<string, string[]>>('bookmarks')?.[conversationId] ?? [],
    toggleBookmark: (_e, conversationId: string, nodeId: string) => {
      const all = db.kvGet<Record<string, string[]>>('bookmarks') ?? {}
      const marks = all[conversationId] ?? []
      all[conversationId] = marks.includes(nodeId) ? marks.filter((id) => id !== nodeId) : [...marks, nodeId]
      if (!all[conversationId].length) delete all[conversationId]
      db.kvSet('bookmarks', all)
      return all[conversationId] ?? []
    },
    getDoneNotification: () => doneNotificationOn(),
    setDoneNotification: (_e, on: boolean) => setDoneNotification(on),
    getClaudeFallback: () => claudeFallbackOn(),
    setClaudeFallback: (_e, on: boolean) => setClaudeFallback(on === true),
    setSpellcheck: (e, on: boolean) => setSpellcheck(BrowserWindow.fromWebContents(e.sender), on),
    getDataInfo: () => dataInfo(),
    listBackups: () => listBackups(),
    backupNow: async () => {
      const made = await createBackup('manual')
      return made
    },
    setBackupSettings: (_e, patch: Partial<BackupSettings>) => {
      setBackupSettings(patch)
      return dataInfo()
    },
    chooseBackupFolder: async (e) => {
      await chooseBackupFolder(BrowserWindow.fromWebContents(e.sender))
      return dataInfo()
    },
    openBackupFolder: async () => {
      await mkdir(backupFolder(), { recursive: true })
      await shell.openPath(backupFolder())
    },
    countOldCopies: (_e, used: string[]) => countOldCopies(used.map(String)),
    tidyOldCopies: (_e, used: string[]) => tidyOldCopies(used.map(String)),
    removeBackup: async (_e, path: string) => {
      // Only folders that are backups in the backup folder, and to the Recycle Bin.
      if (!(await listBackups()).some((b) => b.path === path)) throw new Error(t('That backup is gone.'))
      await toRecycleBin(path)
      return listBackups()
    },
    restoreBackup: async (_e, path: string) => {
      if (!(await listBackups()).some((b) => b.path === path)) throw new Error(t('That backup is gone.'))
      if (!(await savedForRestart())) return
      await stageRestore(path, [...providers.knownProviders(), ...extraMarks(db.kvGet('code.extras'))])
      restart()
    },
    moveData: async (e) => {
      const win = BrowserWindow.fromWebContents(e.sender)
      const options: Electron.OpenDialogOptions = { title: t("Choose a new folder for Tasogare's data"), properties: ['openDirectory', 'createDirectory'] }
      const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
      if (result.canceled || !result.filePaths[0]) return null
      return startMove(result.filePaths[0])
    },
    moveDataBack: () => startMove(standardFolder()),
    openDataFolder: async () => {
      await shell.openPath(app.getPath('userData'))
    },
    getBackground: () => backgroundVersion(),
    chooseBackground: (e) => chooseBackground(BrowserWindow.fromWebContents(e.sender)),
    clearBackground: () => clearBackgroundFile(),
    openExternal: async (_e, url: string) => {
      if (isWebUrl(url)) await shell.openExternal(url)
    },
    setWindowTheme: (e, theme: Theme | 'custom', custom?: { night: string; symbol: string }) => {
      db.kvSet('theme', theme)
      db.kvSet('themeFrame', theme === 'custom' && custom ? custom : null)
      const frame = theme === 'custom' && custom ? custom : frameFor(theme)
      const win = BrowserWindow.fromWebContents(e.sender)
      win?.setBackgroundColor(frame.night)
      win?.setTitleBarOverlay({ color: frame.night, symbolColor: frame.symbol, height: 39 })
    },
    getWelcomed: () => db.kvGet<boolean>('welcomed') ?? false,
    takeOpenSettings: () => {
      const open = openSettings
      openSettings = false
      return open
    },
    getProblems: () => problems.view(),
    clearProblems: () => problems.clear(),
    setProblems: (_e, on: boolean) => problems.setOn(on),
    pageProblem: (_e, everything: unknown, line: unknown, column: unknown) => void problems.notePage(everything, line, column),
    reloadWindow: (e) => e.sender.reload(),
    takeClosedUnexpectedly: () => problems.takeCrashed(),
    setWelcomed: () => db.kvSet('welcomed', true),
    getUpdateState: (e) => updates.subscribe(e.sender),
    checkForUpdates: () => updates.check(),
    setAutoUpdateCheck: (_e, on: boolean) => updates.setAutoCheck(on),
    installVersion: (_e, version: string) => updates.install(version),
    openBackupsFolder: async () => {
      await shell.openPath(await updates.openBackups())
    }
  }
  ipcMain.on('twilight:words', (e) => {
    e.returnValue = windowWords()
  })
  for (const [name, handler] of Object.entries(handlers)) {
    const run = async (event: Electron.IpcMainInvokeEvent, ...args: unknown[]): Promise<unknown> => {
      try {
        return await (handler as (event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => unknown)(event, ...args)
      } catch (err) {
        problems.noteMistake(err)
        throw err
      }
    }
    if (!e2eDir) {
      ipcMain.handle(`twilight:${name}`, run)
      continue
    }
    // In test runs, slow calls are logged, so a slowdown shows where it is.
    ipcMain.handle(`twilight:${name}`, async (event, ...args) => {
      const t0 = Date.now()
      try {
        return await run(event, ...args)
      } finally {
        const ms = Date.now() - t0
        if (ms > 300) appendFileSync(join(e2eDir, 'timings.log'), `ipc ${name} took ${ms} ms\n`)
      }
    })
  }
}

registerBackgroundScheme()

app.whenReady().then(async () => {
  if (!alone) return
  if (settling) return void settle()
  mark('appReady')
  // A restore you asked for goes in before the database opens.
  const known = knownBeforeRestore(app.getPath('userData'))
  const guard = (saved?: Parameters<typeof providers.guardProviders>[0]): ReturnType<typeof providers.guardProviders> => providers.guardProviders(saved, known)
  const asked = applyPendingRestore(app.getPath('userData'), guard)
  const problem = restoreProblem()
  const opened = await openData(app.getPath('userData'), { open: db.openDatabase, guard })
  if (opened === 'quit') return app.exit(0)
  const restored = opened ?? asked
  if (restored) {
    db.kvSet('data.lastRestore', { kind: 'restored', detail: restored, at: Date.now(), missing: attachedMissing() })
    keepKnownExtras(known)
  } else if (problem) db.kvSet('data.lastRestore', { kind: 'restore-failed', detail: problem, at: Date.now() })
  mark('databaseOpen')
  speakAtStart(true, testing)
  // Logs written before they were encrypted are encrypted now, in the background.
  void logs.sealOldLogs().catch((err) => console.error('Encrypting old request logs failed:', err))
  setCustomPrices(db.kvGet<CustomPrice[]>('prices') ?? [])
  serveBackground()
  // Tests keep their documents in the throwaway profile, never in the real Documents folder.
  if (testDir) {
    db.kvSet('writingFolder', join(app.getPath('userData'), 'vault'))
    // Tests drive the app directly; the e2e opens the welcome itself when it checks it.
    db.kvSet('welcomed', true)
  }
  if (!devUrl) Menu.setApplicationMenu(null)
  lockDownNetwork()
  registerIpc()
  updates.recordRunningVersion()
  providers.migrateToShownModels(chat.getDefaults())
  // Tests never reach GitHub; the e2e run checks against its own mock.
  if (!testDir) {
    updates.startDailyCheck()
    insights.start()
    startBackupSchedule()
    // The document library catches up with files changed while Tasogare was closed.
    keepFresh()
    local.initLocalModels()
  }
  if (selfTestDir) seedSelfTest()
  if (benchDir) seedBench()
  mark('windowCreating')
  const win = createWindow()
  if (benchDir) runBench(win, benchDir)
  if (selfTestDir) runSelfTest(win, selfTestDir)
  if (e2eDir) runE2E(win, e2eDir)
  if (showcaseDir) runShowcase(win, showcaseDir)
  if (actsDir) runActShots(win, actsDir)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
}).catch((err: unknown) => {
  // A start that fails (a database that won't open, say) says why, instead of leaving a
  // process running with no window.
  problems.note(problems.placeOf(err) || __HERE__, problems.Problem.StartFailed, problems.because(err))
  dialog.showErrorBox(t("Tasogare couldn't start"), err instanceof Error ? err.message : String(err))
  app.exit(1)
})

// Only closing the last window comes here; app.quit() from an update doesn't (secondStart).
app.on('window-all-closed', () => {
  closedByHand = true
  if (crossed && !startingAgain) {
    startingAgain = true
    app.relaunch({ args: crossedArgs })
  }
  if (process.platform !== 'darwin') app.quit()
})

// What is still being written (the editor's last edits, sent as the window closed, a reply on its way)
// lands first. What can't be saved is said, with the choice to stay (closing.ts).
let settled = false
let settlingSaves = false
app.on('before-quit', (e) => {
  if (settled || !alone || settling) return
  storeUnderway()
  if (!savesLeft()) return
  e.preventDefault()
  if (settlingSaves) return
  settlingSaves = true
  // A test run is never asked anything.
  void settleSaves(testDir ? { ask: () => 'close', tell: () => undefined } : {})
    .catch(() => true)
    .then((close) => {
      settlingSaves = false
      if (close) {
        settled = true
        return app.quit()
      }
      // You stay. The window had closed already when it was the cross that began this.
      closedByHand = false
      startingAgain = false
      if (!BrowserWindow.getAllWindows().length) createWindow()
    })
})

// MCP servers and the agent's commands end with Tasogare.
app.on('will-quit', () => {
  code.stopAll()
  mcp.closeAll()
  closeExtras()
})
