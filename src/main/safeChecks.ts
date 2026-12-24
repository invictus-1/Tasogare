import type { WebContents } from 'electron'
import { app } from 'electron'
import { EventEmitter } from 'node:events'
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import type { BattleSetup } from '@shared/battle'
import type { JudgeInput } from '@shared/judge'
import type { StreamEvent } from '@shared/types'
import { setBackgroundFile } from './background'
import { applyPendingRestore, createBackup, restoreProblem } from './backups'
import * as battle from './battle'
import * as chat from './chat'
import { settleSaves, type Unsaved, type UnsavedChoice } from './closing'
import * as code from './code/agent'
import { countOldCopies } from './code/attached'
import { ownFile } from './code/workspace'
import * as db from './db'
import { keepFresh, libraryStatus } from './docLibrary'
import * as docs from './docs'
import * as insights from './insights'
import * as judge from './judge'
import { moveData, stageMove, startFolder } from './location'
import * as local from './localModels'
import * as mcp from './mcp'
import { openData, type DamagedChoice } from './openData'
import * as providers from './providers'
import { elevationType, raised } from './raised'
import { settle, type UnreadableChoice } from './settle'
import type { StoryCheckTools } from './storyChecks'
import { placement, trackWindow, type WindowState } from './windowState'
import { askContinuity } from './writing'

// When something underneath gives way: a damaged file, a disk that takes nothing more, a backup that
// holds what it shouldn't, a server that never answers. Section 73, run with the two versions' checks
// (TWILIGHT_E2E_ONLY=editions). Everything here is made up, in the throwaway profile.

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(test: () => boolean, ms = 6000): Promise<boolean> {
  for (const end = Date.now() + ms; Date.now() < end && !test(); ) await wait(25)
  return test()
}
const outcome = <T>(run: () => T): string => {
  try {
    run()
    return 'fine'
  } catch (err) {
    return (err as Error).message
  }
}

/** While this is on, the database refuses to store what the condition names, as a full disk would. */
async function refusing<T>(table: 'nodes' | 'kv', when: string, run: () => Promise<T>): Promise<T> {
  const h = db.handle()
  for (const act of ['INSERT', 'UPDATE']) h.exec(`CREATE TEMP TRIGGER refuse_${act} BEFORE ${act} ON main.${table} WHEN ${when} BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END`)
  try {
    return await run()
  } finally {
    for (const act of ['INSERT', 'UPDATE']) h.exec(`DROP TRIGGER IF EXISTS temp.refuse_${act}`)
  }
}

/** A window that only listens. */
function listener(): { contents: WebContents; events: StreamEvent[]; done: (nodeId?: string) => Extract<StreamEvent, { kind: 'done' }> | undefined } {
  const events: StreamEvent[] = []
  const contents = { isDestroyed: () => false, getOwnerBrowserWindow: () => null, send: (_channel: string, event: StreamEvent) => void events.push(event) } as unknown as WebContents
  return { contents, events, done: (nodeId) => events.find((e): e is Extract<StreamEvent, { kind: 'done' }> => e.kind === 'done' && (!nodeId || e.nodeId === nodeId)) }
}

/** A model server that says these pieces, this far apart, and ends for this reason. */
interface Lamp {
  pieces: string[]
  gap: number
  finish: 'stop' | 'length'
  /** How long the list of models takes. */
  listAfter: number
  body: Record<string, unknown>
}

export async function safeChecks({ check, js, outDir }: StoryCheckTools): Promise<void> {
  const lamp: Lamp = { pieces: ['The lamps ', 'came on.'], gap: 5, finish: 'stop', listAfter: 0, body: {} }
  const open = new Set<ServerResponse>()
  const server: Server = createServer((req, res) => {
    open.add(res)
    res.on('close', () => open.delete(res))
    // A tool server that takes the call and never answers.
    if (req.url?.startsWith('/silent')) return
    if (req.url?.endsWith('/models')) return void setTimeout(() => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'lamp-1' }] })), lamp.listAfter)
    let body = ''
    req.on('data', (d) => (body += d))
    req.on('end', () => {
      lamp.body = JSON.parse(body || '{}') as Record<string, unknown>
      const { pieces, gap, finish } = lamp
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      void (async () => {
        for (const content of pieces) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`)
          await wait(gap)
        }
        res.end(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }], usage: { prompt_tokens: 5, completion_tokens: 5 } })}\n\ndata: [DONE]\n\n`)
      })()
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const defaults = db.kvGet('defaults')
  providers.saveProvider({ id: 'lamp', kind: 'openai', name: 'Lamp', baseUrl: `${url}/v1`, enabled: true })
  const newChat = (): string => {
    const id = chat.create(null).id
    chat.updateSettings(id, { providerId: 'lamp', modelId: 'lamp-1', library: false, choiceCards: false, mcpServers: [] })
    return id
  }
  const said = async (contents: WebContents, id: string, text: string): Promise<void> => {
    chat.send(contents, id, text)
    await until(() => !chat.isRunning(id))
  }
  try {
    // ——— "Run as administrator" ———
    const types: number[] = []
    const type = (n: number) => (): number => (types.push(n), n)
    check('safe: "Run as administrator" is refused, and so is a start Windows says nothing about', raised(() => true, type(2)) && raised(() => true, type(0)))
    check('safe: where Windows gives every program those rights Tasogare starts, and an ordinary start asks nothing', !raised(() => true, type(1)) && !raised(() => false, type(9)) && !types.includes(9))
    check('safe: Windows says which of the three this run is, and it is not refused', [1, 3].includes(elevationType()) && !raised(), elevationType())

    // ——— The library's index is damaged ———
    const data = app.getPath('userData')
    const library = join(data, 'library.db')
    if (!existsSync(library)) {
      writeFileSync(library, 'These are not the pages of a database. '.repeat(200))
      const start = outcome(keepFresh)
      const status = outcome(libraryStatus)
      const kept = readdirSync(data).filter((f) => f.startsWith('library.db.damaged-'))
      check('safe: a damaged library index never stops the start; it is kept beside the new one', start === 'fine' && status === 'fine' && kept.length === 1 && readFileSync(join(data, kept[0]), 'utf8').startsWith('These are not'), { start, status, kept })
      const told = outcome(libraryStatus) === 'fine' ? libraryStatus().error : null
      check('safe: Settings says the library was made afresh', /damaged/.test(told ?? ''), told)
    }

    // ——— A summary that was stopped or cut off ———
    const long = newChat()
    const quiet = listener()
    for (const t of ['The first lamp', 'The second lamp', 'The third lamp']) await said(quiet.contents, long, t)
    Object.assign(lamp, { pieces: Array.from({ length: 40 }, () => 'Wren lit a lamp. '), gap: 50 })
    const halfway = chat.compact(long).then(() => 'stored', (e: Error) => e.message)
    await wait(500)
    chat.cancelCompaction(long)
    const stopped = await halfway
    check('safe: a summary you stopped is never stored as the chat so far', stopped === 'Compacting stopped.' && !chat.view(long).path.some((n) => n.compaction), stopped)
    Object.assign(lamp, { pieces: ['Wren lit the first lamp and then'], gap: 5, finish: 'length' })
    chat.updateSettings(long, { maxTokens: 64 })
    const cut = await chat.compact(long).then(() => 'stored', (e: Error) => e.message)
    check('safe: nor one that was cut off, and the chat\'s own limit isn\'t put on it', /cut off/.test(cut) && !chat.view(long).path.some((n) => n.compaction) && !('max_tokens' in lamp.body), { cut, limit: lamp.body.max_tokens })

    // ——— The disk takes nothing more while a reply is written ———
    Object.assign(lamp, { pieces: Array.from({ length: 8 }, (_, i) => `Lamp ${i + 1}. `), gap: 450, finish: 'stop' })
    const whole = lamp.pieces.join('')
    const full = newChat()
    const seen = listener()
    await refusing('nodes', "new.role = 'assistant' AND new.text <> ''", async () => {
      await said(seen.contents, full, 'Count the lamps')
      await wait(50)
    })
    const end = seen.done()?.node
    check("safe: a reply that can't be stored is still written to its end and shown whole, and says so", end?.text.trim() === whole.trim() && end.status === 'error' && /couldn't be saved/.test(end.error ?? ''), { text: end?.text, status: end?.status, error: end?.error })

    // The same for a battle and for the Judge, which also keep what has come so far.
    const writer = (label: string): BattleSetup['writers'][number] => ({ label, providerId: 'lamp', modelId: 'lamp-1', effort: null }) as BattleSetup['writers'][number]
    const setup: BattleSetup = { title: 'Lamps', authorPrompt: 'Write the lamps.', systemPrompt: '', contextDocs: [], continueText: 'Go on.', writers: [writer('Alder'), writer('Birch')], extraInstructions: '', judgeProviderId: 'lamp', judgeModelId: 'lamp-1', effort: null, rubricId: 'general', bothOrders: false }
    const inBattle = listener()
    const fought = battle.createBattle(inBattle.contents, setup).battle.id
    await wait(3100)
    const sofar = db.kvGet<{ passes: { sides: { turns: { text: string }[] }[] }[] }>(`battle:${fought}`)?.passes[0].sides[0].turns[0].text ?? ''
    await until(() => inBattle.events.filter((e) => e.kind === 'done').length === 2)
    check('safe: a battle keeps what its writers have written so far', sofar.startsWith('Lamp 1.'), sofar)
    const input: JudgeInput = { title: 'Lamps', passageA: 'Lamps.', passageB: 'More lamps.', labelA: 'Alder', labelB: 'Birch', authorPrompt: '', systemPrompt: '', contextDocs: [], extraInstructions: '', judgeProviderId: 'lamp', judgeModelId: 'lamp-1', effort: null, rubricId: 'general', bothOrders: false }
    const inJudge = listener()
    const judged = judge.runJudge(inJudge.contents, input).id
    await wait(3100)
    const report = db.kvGet<{ runs: { text: string }[] }>(`judgment:${judged}`)?.runs[0].text ?? ''
    await until(() => !!inJudge.done())
    check('safe: and the Judge its report', report.startsWith('Lamp 1.'), report)
    lamp.gap = 60
    const lost = listener()
    const lostJudge = listener()
    await refusing('kv', "(new.key LIKE 'battle:%' OR new.key LIKE 'judgment:%') AND new.value LIKE '%Lamp 1.%'", async () => {
      battle.createBattle(lost.contents, setup)
      judge.runJudge(lostJudge.contents, input)
      await until(() => lost.events.filter((e) => e.kind === 'done').length === 2 && !!lostJudge.done(), 4000)
    })
    const ends = [...lost.events, ...lostJudge.events].flatMap((e) => (e.kind === 'done' ? [e.node] : []))
    check("safe: a battle and the Judge also end and show their words when they can't be stored", ends.length === 3 && ends.every((n) => n.text.trim() === whole.trim() && n.status === 'error'), ends.map((n) => [n.status, n.text]))

    // ——— Stop, while a tool server doesn't answer ———
    lamp.gap = 5
    const silent = mcp.saveServer({ id: '', name: 'Silent lamp', kind: 'http', command: '', args: [], cwd: '', url: `${url}/silent`, enabled: true, approval: 'ask', allowedTools: [], envKeys: [], headerKeys: [] }).find((s) => s.name === 'Silent lamp')!
    const waiting = newChat()
    chat.updateSettings(waiting, { mcpServers: [silent.id] })
    const seenStop = listener()
    chat.send(seenStop.contents, waiting, 'Ask the lamp')
    await wait(300)
    chat.stop(waiting)
    const ended = await until(() => !chat.isRunning(waiting), 2500)
    check("safe: Stop works at once while a tool server doesn't answer", ended && seenStop.done()?.node.status === 'stopped', { ended, node: seenStop.done()?.node })
    mcp.deleteServer(silent.id)

    // ——— A check that was cut off isn't an answer ———
    await docs.writeDoc('Lamp canon.md', 'Wren keeps nine lamps.\n')
    chat.setDefaults({ providerId: 'lamp', modelId: 'lamp-1' })
    Object.assign(lamp, { pieces: ['Wren keeps'], finish: 'length' })
    const asked = await askContinuity('Lamp page.md', 'Wren kept ten lamps.', ['Lamp canon.md'], 'How many lamps?').then((t) => `answered: ${t}`, (e: Error) => e.message)
    check('safe: an answer about continuity that was cut off says so', /cut off/.test(asked), asked)
    lamp.finish = 'stop'
    db.kvSet('defaults', defaults)

    // ——— Models asked for just before their provider was removed ———
    lamp.listAfter = 700
    const listing = providers.listModels(true)
    await wait(100)
    providers.deleteProvider('lamp')
    await listing
    const after = (await providers.listModels()).filter((m) => m.providerId === 'lamp').length
    check("safe: a removed provider's models don't come back with a late answer", after === 0, after)

    // ——— Documents and insights ———
    await docs.writeDoc('Slow lamp.md', 'Nine lamps.\n')
    const saving = docs.writeDoc('Slow lamp.md', `Ten lamps. ${'Rowan counted them again. '.repeat(40_000)}\n`)
    const named = await docs.renameDoc('Slow lamp.md', 'Quick lamp')
    await saving
    const folder = docs.writingFolder()
    check('safe: a document renamed while it is being saved takes its words along and leaves nothing behind', !existsSync(join(folder, 'Slow lamp.md')) && readFileSync(join(folder, named), 'utf8').startsWith('Ten lamps.'), readdirSync(folder))
    await insights.scan()
    const today = insights.summary().today
    renameSync(folder, `${folder}-away`)
    await insights.scan()
    if (existsSync(folder)) renameSync(folder, join(outDir, 'empty-vault'))
    renameSync(`${folder}-away`, folder)
    await insights.scan()
    check("safe: a writing folder that was gone for a moment doesn't count every word as written again", insights.summary().today === today, { today, now: insights.summary().today })

    // ——— Files put in place whole ———
    const files = join(outDir, 'safe-files')
    mkdirSync(files, { recursive: true })
    const big = 'lamp '.repeat(3_000_000)
    writeFileSync(join(files, 'lamps.txt'), big)
    linkSync(join(files, 'lamps.txt'), join(files, 'other-name.txt'))
    let least = Infinity
    let own = false
    const owning = ownFile(files, 'lamps.txt').then(() => 'fine', (e: Error) => e.message).finally(() => (own = true))
    for (const end = Date.now() + 10_000; !own && Date.now() < end; ) {
      try {
        least = Math.min(least, statSync(join(files, 'lamps.txt')).size)
      } catch {
        least = 0
      }
      await new Promise((r) => setImmediate(r))
    }
    const how = await owning
    check('safe: a file given a copy of its own is never missing or half there', least === big.length && statSync(join(files, 'lamps.txt')).nlink === 1, { how, least, whole: big.length })
    writeFileSync(join(files, 'sky.png'), 'a made-up picture')
    await setBackgroundFile(join(files, 'sky.png'))
    await setBackgroundFile(join(files, 'gone.png')).catch(() => undefined)
    check("safe: a background picture that can't be read leaves the one you have", existsSync(join(data, 'background', 'image.png')))

    // ——— The window's place ———
    const win = Object.assign(new EventEmitter(), { isMaximized: () => false, isMinimized: () => false, isDestroyed: () => false, isFullScreen: () => false, getNormalBounds: () => ({ x: 0, y: 0, width: 900, height: 600 }) })
    trackWindow(win as unknown as Parameters<typeof trackWindow>[0], () => {
      throw new Error('database or disk is full')
    })
    const closing = outcome(() => win.emit('close'))
    check("safe: a window whose place can't be stored still closes", closing === 'fine', closing)
    const screens = [{ x: 0, y: 0, width: 1920, height: 1040 }, { x: 1920, y: 0, width: 1920, height: 1040 }]
    const at = (x: number): WindowState => ({ x, y: 100, width: 1400, height: 900, maximized: false })
    const edge = placement(at(-8), screens)
    const second = placement(at(1900), screens)
    check('safe: a window a little over the edge stays on its screen', edge.x === 0 && edge.y === 100 && second.x === 1920 && second.y === 100, { edge, second })

    // ——— Where the data is can't be read ———
    const standard = join(outDir, 'safe-standard')
    mkdirSync(standard, { recursive: true })
    writeFileSync(join(standard, 'location.json'), '{ "path": "D:\\\\Lam')
    const found = startFolder(standard)
    check("safe: a note of where the data is that can't be read isn't taken for none", found.unreadable === true, found)
    const moved = join(outDir, 'safe-moved')
    const empty = join(outDir, 'safe-empty')
    for (const d of [moved, empty]) mkdirSync(d, { recursive: true })
    writeFileSync(join(moved, 'twilight.db'), 'the chats')
    const answers: UnreadableChoice[] = ['again', 'choose', 'choose']
    const folders = [empty, moved]
    const tells: string[] = []
    let settledOn = ''
    await settle({ standard, askUnreadable: () => answers.shift() ?? 'quit', choose: () => folders.shift() ?? null, tell: (m) => void tells.push(m), finish: (o) => (settledOn = o) })
    const keptNote = readdirSync(standard).filter((f) => f.startsWith('location.json.damaged-'))
    check('safe: you choose the folder, one without the data is refused, and the damaged note is kept', settledOn === 'start' && startFolder(standard).folder === moved && tells.join() === "That folder doesn't hold Tasogare's data" && keptNote.length === 1 && readFileSync(join(standard, keptNote[0]), 'utf8').startsWith('{ "path"'), { settledOn, now: startFolder(standard), tells, keptNote })

    writeFileSync(join(standard, 'twilight.db-wal'), 'left by a crash long ago')
    stageMove(standard, standard)
    const home = await moveData(standard)
    const beside = readdirSync(standard).filter((f) => f.startsWith('twilight.db'))
    check("safe: moving back, a journal left beside the old data isn't read into the new", !home.failed && home.folder === standard && readFileSync(join(standard, 'twilight.db'), 'utf8') === 'the chats' && beside.length === 2 && beside.some((f) => f.startsWith('twilight.db-wal.before-')), { home, beside })

    // ——— What a backup may bring ———
    const made = await createBackup('manual')
    const restoreOf = (name: string, change: (file: string) => void): { result: string | null; dir: string } => {
      const from = join(outDir, name)
      const dir = join(outDir, `${name}-data`)
      for (const d of [from, dir]) mkdirSync(d, { recursive: true })
      writeFileSync(join(from, 'twilight.db'), readFileSync(join(made.path, 'twilight.db')))
      change(join(from, 'twilight.db'))
      writeFileSync(join(dir, 'twilight.db'), 'the chats as they were')
      writeFileSync(join(dir, 'restore.json'), JSON.stringify({ from, known: mcp.servers().map(mcp.how) }))
      return { result: applyPendingRestore(dir, (saved) => providers.guardProviders(saved, providers.knownProviders())), dir }
    }
    const sql = (code: string) => (file: string): void => {
      const d = new Database(file)
      d.exec(code)
      d.close()
    }
    const asBefore = (dir: string): boolean => readFileSync(join(dir, 'twilight.db'), 'utf8') === 'the chats as they were'
    const rule = restoreOf('safe-rule', sql('CREATE TRIGGER t AFTER UPDATE ON conversations BEGIN DELETE FROM nodes; END'))
    const sight = restoreOf('safe-view', sql('CREATE VIEW v AS SELECT * FROM kv'))
    check("safe: a backup with rules or views of its own, which Tasogare never makes, isn't put back", rule.result === null && sight.result === null && asBefore(rule.dir) && asBefore(sight.dir), [rule.result, sight.result])
    check('safe: why a restore did not happen is kept to be shown', /never puts in a backup/.test(restoreProblem() ?? ''), restoreProblem())
    const broken = restoreOf('safe-broken', (file) => {
      const size = statSync(file).size
      const f = openSync(file, 'r+')
      // Everything from the middle on but the last page: the start of the file still reads well.
      const from = Math.floor(size / 2 / 4096) * 4096
      writeSync(f, Buffer.alloc(Math.min(80, Math.floor((size - from) / 4096) - 1) * 4096, 0x5a), 0, undefined, from)
      closeSync(f)
    })
    check("safe: a damaged backup isn't put back over good data", broken.result === null && asBefore(broken.dir), broken.result)
    mcp.saveServer({ id: '', name: 'Known lamp', kind: 'http', command: '', args: [], cwd: '', url: `${url}/silent`, enabled: true, approval: 'allow', allowedTools: ['light'], envKeys: [], headerKeys: [] })
    const withTools = await createBackup('manual')
    writeFileSync(join(made.path, 'twilight.db'), readFileSync(join(withTools.path, 'twilight.db')))
    const tools = restoreOf('safe-tools', sql(`INSERT OR REPLACE INTO kv(key, value) VALUES ('secret:mcp:x:env:LAMP', '{"enc":false,"data":"made-up"}')`))
    check('safe: a restore that worked leaves no complaint', restoreProblem() === null, restoreProblem())
    const back = new Database(join(tools.dir, 'twilight.db'), { readonly: true })
    const servers = JSON.parse((back.prepare("SELECT value FROM kv WHERE key = 'mcp.servers'").get() as { value: string }).value) as { enabled: boolean; approval: string; allowedTools: string[] }[]
    const plain = back.prepare("SELECT 1 FROM kv WHERE key = 'secret:mcp:x:env:LAMP'").get()
    back.close()
    check('safe: a tool server from a backup is off, asks first and has nothing let through; a key that was never locked stays out', !!tools.result && servers.length > 0 && servers.every((s) => !s.enabled && s.approval === 'ask' && !s.allowedTools.length) && !plain, { servers, plain })
    for (const s of mcp.servers()) if (s.name === 'Known lamp') mcp.deleteServer(s.id)

    // ——— The database itself is damaged at the start ———
    const hurt = join(outDir, 'safe-hurt')
    mkdirSync(hurt, { recursive: true })
    writeFileSync(join(hurt, 'twilight.db'), 'Not a database any more. '.repeat(300))
    writeFileSync(join(hurt, 'twilight.db-wal'), 'its journal')
    const bad = join(outDir, 'safe-rule')
    let opened: Database.Database | null = null
    const openIt = (file: string): void => {
      const d = new Database(file)
      try {
        d.pragma('journal_mode = WAL')
        d.prepare('SELECT COUNT(*) FROM conversations').get()
      } catch (err) {
        d.close()
        throw err
      }
      opened = d
    }
    const info = (path: string, name: string) => ({ ...withTools, path, name })
    const problems: (string | null)[] = []
    const guard = (saved?: Parameters<typeof providers.guardProviders>[0]): ReturnType<typeof providers.guardProviders> => providers.guardProviders(saved, [])
    const left = await openData(hurt, { open: openIt, guard, backups: async () => [], ask: () => 'quit' })
    const untouched = readFileSync(join(hurt, 'twilight.db'), 'utf8').startsWith('Not a database') && !opened
    const picks: DamagedChoice[] = [{ from: bad }, { from: withTools.path }]
    const from = await openData(hurt, { open: openIt, guard, backups: async () => [info(withTools.path, 'good'), info(bad, 'bad')], ask: (_b, problem) => (problems.push(problem), picks.shift() ?? 'quit') })
    ;(opened as Database.Database | null)?.close()
    const hurtKept = readdirSync(hurt).filter((f) => f.includes('.damaged-'))
    check('safe: quitting a start with damaged data changes nothing', left === 'quit' && untouched, { left, untouched })
    check(
      'safe: damaged data is put back from the backup you choose, a bad one is said and asked about again, and the damaged file is kept',
      from === withTools.name && !!opened && problems.length === 2 && problems[0] === null && /couldn't be put back/.test(problems[1] ?? '') && hurtKept.length === 2 && readFileSync(join(hurt, hurtKept.find((f) => !f.endsWith('-wal'))!), 'utf8').startsWith('Not a database'),
      { from, problems, hurtKept }
    )
    const busy = await openData(hurt, { open: () => { throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }) }, guard, ask: () => 'quit' }).then(String, (e: Error) => e.message)
    check('safe: data another program holds is said to be in use, not damaged', /Another program/.test(busy), busy)

    // ——— Closing ———
    const work = join(outDir, 'safe-code')
    mkdirSync(work, { recursive: true })
    const session = (await code.newSession(null, work, false))!
    const asks: Unsaved[] = []
    const stays = await refusing('kv', `new.key = 'code.session.${session.id}'`, async () => {
      code.showcaseSession(session.id, { title: 'Count the lamps', tasks: [], entries: [{ kind: 'user', text: 'Nine lamps.' }] })
      return settleSaves({ ask: (u) => (asks.push(u), 'stay'), tell: () => undefined })
    })
    const storedTitle = (): string | undefined => db.kvGet<{ title: string }>(`code.session.${session.id}`)?.title
    const beforeAgain = storedTitle()
    const goes = await settleSaves({ ask: (u) => (asks.push(u), 'stay'), tell: () => undefined })
    check("safe: closing says what couldn't be saved and lets you stay; once it can be saved, it is", !stays && asks.length === 1 && asks[0].replies === 1 && beforeAgain !== 'Count the lamps' && goes && storedTitle() === 'Count the lamps', { stays, asks, beforeAgain, goes, now: storedTitle() })
    await code.deleteSessionForever(session.id)
    // A document with nowhere to go at all: a folder stands where its file goes, and a file where the rescue folder goes.
    mkdirSync(join(docs.writingFolder(), 'Stuck lamp.md'), { recursive: true })
    const unsaved = join(data, 'unsaved')
    if (existsSync(unsaved)) renameSync(unsaved, join(outDir, 'unsaved-before'))
    writeFileSync(unsaved, 'in the way')
    await docs.writeDoc('Stuck lamp.md', 'Words with nowhere to go.\n').catch(() => undefined)
    let copied = ''
    const words: UnsavedChoice[] = ['copy', 'stay']
    const kept = await settleSaves({ ask: () => words.shift() ?? 'stay', copy: (t) => (copied = t), tell: () => undefined })
    const still = docs.hasUnsaved()
    renameSync(unsaved, join(outDir, 'unsaved-in-the-way'))
    const told: string[] = []
    const rescued = await settleSaves({ ask: () => 'stay', tell: (f) => void told.push(f) })
    check('safe: words with nowhere to go can be copied, stay in Tasogare while you stay, and are rescued once there is room', !kept && still && copied.includes('Words with nowhere to go.') && rescued && told.length === 1 && !docs.hasUnsaved() && readdirSync(unsaved).some((f) => f.startsWith('Stuck lamp')), { kept, still, copied, rescued, told })
    renameSync(join(docs.writingFolder(), 'Stuck lamp.md'), join(outDir, 'stuck-folder'))

    // ——— Copies left by messages that were never sent ———
    const drafts = join(data, 'code-files', 'lamp-session', 'draft')
    mkdirSync(drafts, { recursive: true })
    const copy = (n: string): string => `${n.repeat(32)}.txt`
    for (const n of ['a', 'b', 'c']) writeFileSync(join(drafts, copy(n)), 'Nine lamps.')
    writeFileSync(join(drafts, 'mine.txt'), 'not a copy')
    await js(`localStorage.setItem('twilight.lampCheck', '${copy('a')}')`)
    const { count, bytes } = countOldCopies([copy('a')])
    const page = await js<{ said: string; armed: string }>(`(async () => {
      const until = async (test) => { for (let end = Date.now() + 5000; Date.now() < end && !test(); ) await new Promise((r) => setTimeout(r, 25)); return test() }
      document.querySelector('[data-rail="settings"]').click()
      await until(() => document.querySelector('.settings-nav'))
      ;[...document.querySelectorAll('.settings-nav button')].find((b) => b.textContent.startsWith('Data'))?.click()
      const card = await until(() => document.querySelector('.data-copies'))
      const said = card?.querySelector('.field-note').textContent ?? ''
      card?.querySelector('button').click()
      const armed = (await until(() => card?.querySelector('.tw-btn-danger')))?.textContent ?? ''
      return { said, armed } })()`)
    const beforeYes = readdirSync(drafts).length
    await js(`(async () => { document.querySelector('.data-copies .tw-btn-danger')?.click(); for (let end = Date.now() + 5000; Date.now() < end && document.querySelector('.data-copies'); ) await new Promise((r) => setTimeout(r, 25)); localStorage.removeItem('twilight.lampCheck'); document.querySelector('.rail-item[data-mode="chat"]')?.click() })()`)
    check(
      'safe: old copies are counted and moved to the Recycle Bin only after a yes; one a message still needs, and any other file, stay',
      count === 2 && bytes === 22 && page.said.startsWith('2 copies (1 KB)') && page.armed === 'Move 2 copies to the Recycle Bin' && beforeYes === 4 && readdirSync(drafts).sort().join() === [copy('a'), 'mine.txt'].join() && readdirSync(join(data, 'e2e-recycled')).filter((f) => f.endsWith(copy('b')) || f.endsWith(copy('c'))).length === 2,
      { count, bytes, page, beforeYes, left: readdirSync(drafts) }
    )

    // ——— Two models of the same name ———
    const models = local.modelsFolder()
    mkdirSync(models, { recursive: true })
    writeFileSync(join(models, 'lamp-q4.gguf'), 'a model from someone else')
    const localBefore = db.kvGet('localModels')
    db.kvSet('localModels', { ...(localBefore as object | undefined), sources: { 'lamp-q4.gguf': 'wren/lamp' } })
    await local.downloadModel('rowan/lamp', { name: 'Q4', files: ['lamp-q4.gguf'], size: 10 } as Parameters<typeof local.downloadModel>[1])
    const job = (await local.localState()).downloads.find((d) => d.repo === 'rowan/lamp')
    check("safe: another maker's model of the same name isn't taken for the one you asked for", /wren\/lamp/.test(job?.error ?? ''), job)
    local.cancelDownload('rowan/lamp::Q4')
    if (localBefore === undefined) db.kvDelete('localModels')
    else db.kvSet('localModels', localBefore)
    renameSync(join(models, 'lamp-q4.gguf'), join(outDir, 'lamp-q4.gguf'))
  } finally {
    if (defaults) db.kvSet('defaults', defaults)
    if (providers.getProviders().some((p) => p.id === 'lamp')) providers.deleteProvider('lamp')
    for (const res of open) res.destroy()
    server.close()
  }
}
