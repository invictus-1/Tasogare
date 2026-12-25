import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer, validateHeaderValue } from 'node:http'
import type { AddressInfo } from 'node:net'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, clipboard } from 'electron'
import type { GenerateRequest } from './providers/types'
import type { ProviderConfig } from '@shared/types'
import type { ProblemLog } from '@shared/problems'
import * as docs from './docs'
import * as mcp from './mcp'
import { implFor } from './providers'
import { noteModel } from './providers/failures'
import * as problems from './problems'
import { because, boot, dayOf, DAYS, detailText, entryLine, files, HEAD, KEEP, Log, MAX_FILE, NEW_PER_DAY, NONE, note, noteMistake, NotSent, now, page, PER_FILE, Problem, readDetail, readEntry, readWhen, spotOf, system, SYSTEM, VERSION, web, webError, type Detail, type Entry, type When } from './problems'
import { APP, PROBLEMS } from './problemList'
import { FILES } from './sourceFiles'
import type { StoryCheckTools } from './storyChecks'
import { POWERSHELL } from './winTools'

const MOUNTVOL = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'mountvol.exe')

// The problem log (problems.ts), part of section 69. Most of these try to get something private in.
// The first part is the suite's own tests for it (problems_test.rs in the Rust apps), one for one; the
// rest is what is different here: nothing in JavaScript keeps a text out by itself, errors come from
// services that quote the prompt, and the window reports its own.

/** What must never turn up in the log, whatever happens. */
const SECRETS = ['hunter2-Passw0rd', 'recovery-7F3K-22QP', 'C:\\Users\\Someone\\Documents\\diary.txt', 'Nocturne for Mia.mid', 'someone@example.com', '秘密のフォルダ', 'sk-ant-dummy-lamp', 'Wren lit the lamp and lied to Rowan']
const PIECES = ['Users', 'Someone', 'example', 'hunter2', 'Mia', 'diary', 'Wren', 'Rowan', 'sk-ant', '秘密']

const FIRST = 0 * PER_FILE + 12
const line = (at: number): number => at % PER_FILE
const day = (d: number, h: number): When => [2026, 12, d, h, 5]
const entry = (problem: number, detail: Detail, when: When): Entry => ({ when, version: '1.2.3', problem, detail, spot: spotOf(0, 12), times: 1, run: 0 })
const add = (l: Log, problem: number, d: Detail, at = FIRST, when: When = now()): boolean => l.add(problem, d[0], d[1], d[2], at, when)
const read = (dir: string, name = 'problems.txt'): string => readFileSync(join(dir, name), 'utf8')

/** Only ever a folder these checks made. A link is taken away, never what it points to. */
function away(path: string): void {
  const there = lstatSync(path, { throwIfNoEntry: false })
  if (!there) return
  // First as it is: that takes a link away whatever kind it is, and leaves a folder with something in it.
  try {
    return rmdirSync(path)
  } catch {
    // A folder with something in it, or a file.
  }
  if (there.isDirectory()) {
    for (const n of readdirSync(path)) away(join(path, n))
    rmdirSync(path)
  } else {
    if (!there.isSymbolicLink()) chmodSync(path, 0o666)
    unlinkSync(path)
  }
}

/** Another program that has the file open, letting others do only so much with it meanwhile. */
async function hold(file: string, share: 'None' | 'Read' | 'ReadWrite'): Promise<() => Promise<void>> {
  const script = "$f = [IO.File]::Open($env:HELD, 'Open', 'Read', $env:SHARE); [Console]::Out.WriteLine('held'); [Console]::In.ReadLine() | Out-Null; $f.Close()"
  const child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, env: { ...process.env, HELD: file, SHARE: share } })
  const over = new Promise<void>((done) => child.once('exit', () => done()))
  await new Promise<void>((done, failed) => {
    child.stdout.once('data', () => done())
    child.once('exit', () => failed(new Error("The file couldn't be held.")))
  })
  return async () => {
    child.stdin.end('\n')
    await over
  }
}

export async function problemChecks({ check, js, shot, reload, widen, outDir }: StoryCheckTools): Promise<void> {
  const real = join(outDir, 'Problems')
  let made = 0
  const folder = (): string => {
    const dir = join(outDir, `problems 秘密 ${made++}`)
    away(dir)
    return dir
  }
  const test = async (name: string, run: () => unknown): Promise<void> => {
    try {
      const more = await run()
      check(`problems: ${name}`, true, more)
    } catch (err) {
      check(`problems: ${name}`, false, err instanceof Error ? (err.stack ?? err.message).slice(0, 900) : String(err))
    }
  }

  const entries = (): ProblemLog => problems.view()

  // ——— The suite's tests ———

  await test('every entry survives being written and read', () => {
    for (const p of Object.values(Problem))
      for (const d of [NONE, system(-2147024891), system(5), web(503), files(12), page(1, 48211)]) {
        const e = { ...entry(p, d, day(12, 16)), times: 7 }
        assert.deepEqual(readEntry(entryLine(e)), e)
      }
  })

  await test('the list itself is sound', () => {
    const all = Object.values(PROBLEMS)
    assert.equal(new Set(all.map(([code]) => code)).size, all.length)
    for (const [code, ...words] of all) {
      assert.ok(Number.isInteger(code) && code > 0 && code < 65536)
      for (const w of words) assert.ok(w && !/[|\n\r{}]/.test(w), w)
    }
    // The four every app has, with the numbers they have everywhere.
    assert.deepEqual([Problem.Crash, Problem.ClosedUnexpectedly, Problem.Page, Problem.Screen], [1, 2, 3, 4])
  })

  // Someone (or something) else wrote into the file: none of it reaches the page or a report.
  await test('nothing foreign is read back', () => {
    const good = entryLine(entry(Problem.Crash, system(5), day(12, 16)))
    const what = PROBLEMS.Crash[2]
    const place = `${FILES[0]} 12`
    for (const s of SECRETS) {
      assert.equal(readEntry(s), null)
      for (const part of ['2026-12-12 16:05', '1.2.3', 'code 1', `${SYSTEM} 5`, place, '1x']) {
        assert.ok(good.includes(part), good)
        assert.equal(readEntry(good.replace(part, () => s)), null, part)
        assert.equal(readEntry(good.replace(part, () => `${part} ${s}`)), null, part)
      }
      // The words are the one part that may differ (an older version's): they are read past, not kept.
      const older = readEntry(good.replace(what, () => s))
      assert.ok(older && entryLine(older) === good)
      // A place that is no source file of ours (or not any more) loses its name, not the entry.
      assert.equal(readEntry(good.replace(place, 'hunter2-Passw0rd.ts 198705'))?.spot, 'other-code 0')
      assert.equal(readEntry(good.replace(place, `${FILES[0]} 012`)), null)
      const dir = folder()
      mkdirSync(dir)
      writeFileSync(join(dir, 'problems.txt'), `${HEAD}\r\n${s}\r\n${good} | ${s}\r\n${s} | ${good}\r\n${good.replace(what, () => s)}`)
      const l = Log.load(dir)
      for (const e of l.list) e.when = now()
      l.save()
      assert.ok(!read(dir).includes(s), read(dir))
      away(dir)
    }
  })

  // Numbers are written one way only, so they can't carry anything in how they're written.
  await test('odd numbers are refused', () => {
    for (const d of ['Windows error +5', 'Windows error 05', 'Windows error -0', 'system error 05', 'web answer 99999', 'web answer 700', 'files: -1', 'files: 4294967296', 'Windows error 4294967295', 'page 1', 'page 1:2:3', 'page 1: 2', 'page 01:2', '', '5', 'Windows error', 'Windows error 5 ', 'Windows error ٥'])
      assert.equal(readDetail(d), null, d)
    for (const w of ['2026-12-12', '2026-13-01 10:00', '2026-12-12 24:00', '2026-1-2 1:2', '2026-12-12 10:00 ', '99999-01-01 00:00', '0000-00-00 00:00', '2026-12-12-1 10:00']) assert.equal(readWhen(w), null, w)
    const good = entryLine(entry(Problem.Crash, NONE, day(12, 16)))
    for (const t of ['0x', '01x', '4294967296x', '-1x', '1e3x', '1']) assert.equal(readEntry(good.replace(/1x$/, t)), null, t)
  })

  // An error's text can hold a path. Only its number is taken.
  await test('an error gives its number and nothing else', () => {
    for (const s of SECRETS) {
      assert.deepEqual(problems.because(new Error(s)), NONE)
      assert.deepEqual(problems.because(Object.assign(new Error(s), { code: s, status: s, exitCode: s, name: s, cause: s })), NONE)
      for (const odd of [s, { message: s, status: 1987 }, { code: 'constructor' }, { code: '__proto__' }, null, undefined, 404, [404]]) assert.deepEqual(problems.because(odd), NONE)
    }
    assert.deepEqual(problems.because(Object.assign(new Error(SECRETS[2]), { code: 'EPERM' })), system(5))
    assert.deepEqual(problems.because(new TypeError('fetch failed', { cause: Object.assign(new Error(SECRETS[0]), { code: 'ECONNREFUSED' }) })), system(10061))
    assert.deepEqual(problems.because(webError(429, SECRETS[7])), web(429))
    assert.deepEqual(problems.because(new Error(SECRETS[0], { cause: webError(503, SECRETS[1]) })), web(503))
    // One that fails on being looked at, and one that goes round in circles.
    assert.deepEqual(problems.because({ get status() { throw new Error(SECRETS[0]) } }), NONE)
    const round: { cause?: unknown } = {}
    round.cause = round
    assert.deepEqual(problems.because(round), NONE)
  })

  await test('places in the code are ours, or "other-code 0"', () => {
    FILES.forEach((f, i) => assert.equal(spotOf(i, 88), `${f} 88`))
    for (const [file, at] of [[-1, 5], [FILES.length, 5], [0, 0], [0, -3], [0, PER_FILE], [0.5, 5], [NaN, 5], ['0', 5], [0, '5'], [null, null], [FILES[0], 5]]) assert.equal(spotOf(file, at), 'other-code 0')
    const good = entryLine(entry(Problem.Crash, NONE, day(12, 16)))
    for (const odd of ['src/', 'Someone', '秘密.ts', 'hunter2-Passw0rd.ts', 'gif.ts', 'chat.ts/../x', `${'x'.repeat(60)}.ts`, 'problems.rs']) assert.equal(readEntry(good.replace(FILES[0], odd))?.spot, 'other-code 0', odd)
  })

  await test('days are counted right', () => {
    const on = (y: number, m: number, d: number): number => dayOf([y, m, d, 0, 0])
    assert.equal(on(2027, 1, 1) - on(2026, 12, 31), 1)
    assert.equal(on(2028, 3, 1) - on(2028, 2, 28), 2)
    assert.equal(on(2026, 3, 1) - on(2026, 2, 28), 1)
    assert.equal(on(2030, 1, 1) - on(2026, 1, 1), 1461)
  })

  await test('it stays small and forgets', () => {
    const dir = folder()
    const l = new Log(dir)
    // The same problem over and over is one entry, and is rarely written.
    for (let n = 0; n < 1000; n++) add(l, Problem.Crash, NONE, 1, day(10, 10))
    assert.deepEqual([l.list.length, l.list[0].times], [1, 1000])
    // A problem that is different every time can't push everything else out.
    for (let n = 0; n < 1000; n++) add(l, Problem.Page, page(1, n), 2, day(10, 11))
    assert.equal(l.list.length, NEW_PER_DAY)
    assert.equal(l.list[0].problem, Problem.Crash)
    // Over many runs: never more than 200.
    for (let run = 0; run < 10; run++) {
      l.added = 0
      for (let n = 0; n < 100; n++) add(l, Problem.Page, page(2 + run, n), 2, day(10, 12))
    }
    assert.equal(l.list.length, KEEP)
    assert.ok(lstatSync(l.file).size < 64 << 10)
    // 30 days later it's gone, and so is what a wrong clock dated far ahead.
    assert.equal(DAYS, 30)
    l.tidy([2027, 1, 9, 0, 0])
    assert.equal(l.list.length, KEEP)
    l.tidy([2027, 1, 10, 0, 0])
    assert.equal(l.list.length, 0)
    l.list.push(entry(Problem.Crash, NONE, day(20, 1)))
    l.tidy(day(12, 1))
    assert.equal(l.list.length, 0)
    away(dir)
  })

  // An app that stays open for months: every day counts anew, and a crash always gets in.
  await test('it never stops listening', () => {
    const dir = folder()
    const l = new Log(dir)
    const days = Array.from({ length: 120 }, (_, n): When => {
      const d = new Date(2026, 0, 2 + n)
      return [d.getFullYear(), d.getMonth() + 1, d.getDate(), 9, 0]
    })
    for (const when of days) {
      add(l, Problem.Page, NONE, 1, when)
      add(l, Problem.Page, NONE, 2, when)
      assert.equal(l.list.filter((e) => e.when === when).length, 2, String(when))
    }
    const last = days.at(-1)!
    for (let n = 0; n < 500; n++) add(l, Problem.Page, NONE, 10 + n, last)
    assert.equal(l.added, NEW_PER_DAY)
    for (const p of [Problem.Crash, Problem.ClosedUnexpectedly]) {
      add(l, p, NONE, 5, last)
      assert.equal(l.list.at(-1)?.problem, p)
    }
    away(dir)
  })

  // Another program holds open.txt just as Tasogare closes: that is no crash.
  await test('a held sign is no crash', async () => {
    const dir = folder()
    const sign = join(dir, 'open.txt')
    assert.ok(!new Log(dir).opened())
    let free = await hold(sign, 'ReadWrite')
    new Log(dir).closed()
    assert.ok(existsSync(sign), 'it was really held')
    await free()
    assert.ok(!new Log(dir).opened())
    assert.ok(new Log(dir).opened(), 'and the next one is noticed again')
    // Not even that: closing doesn't wait for long.
    free = await hold(sign, 'Read')
    const t = Date.now()
    new Log(dir).closed()
    const took = Date.now() - t
    await free()
    assert.ok(took > 500 && took < 3000, String(took))
    away(dir)
  })

  await test('a crash is noticed once, and a restart of the PC is not one', () => {
    const dir = folder()
    const open = (): boolean => new Log(dir).opened()
    assert.ok(!open(), 'the first start')
    assert.ok(open(), 'the last run left its sign')
    assert.ok(open())
    unlinkSync(join(dir, 'open.txt'))
    assert.ok(!open(), 'closed as it should')
    writeFileSync(join(dir, 'open.txt'), String(boot() - 5000))
    assert.ok(!open(), 'the PC was restarted since')
    for (const odd of ['', 'x', SECRETS[0], '9'.repeat(500), '1e9', '-5']) {
      writeFileSync(join(dir, 'open.txt'), odd)
      assert.ok(!open(), odd)
    }
    away(dir)
  })

  // Only its own files: the rest of the folder, and whatever a link points to, stays as it was.
  await test('no other file is touched', () => {
    const dir = folder()
    const outside = folder()
    mkdirSync(dir)
    mkdirSync(outside)
    const song = join(outside, 'song.mid')
    writeFileSync(song, SECRETS[0])
    writeFileSync(join(dir, 'mine.txt'), SECRETS[1])
    // Windows may not let an ordinary account make these.
    let linked = true
    try {
      for (const n of ['problems.txt', 'problems.tmp', 'open.txt']) symlinkSync(song, join(dir, n), 'file')
    } catch {
      linked = false
    }
    const l = Log.load(dir)
    assert.ok(!l.list.length && !l.opened())
    // A link is no list of ours: nothing is kept until someone turns it on, which replaces the link.
    assert.equal(l.on, !linked)
    if (!l.on) assert.ok(l.turn(true))
    add(l, Problem.Crash, NONE)
    assert.equal(Log.load(dir).list.length, 1)
    assert.equal(readFileSync(song, 'utf8'), SECRETS[0])
    assert.equal(read(dir, 'mine.txt'), SECRETS[1])
    assert.deepEqual(readdirSync(dir).filter((n) => n !== 'open.txt').sort(), ['mine.txt', 'problems.txt'])
    // A folder that can't be written: nothing happens, and nothing is lost.
    add(new Log(song), Problem.Crash, NONE)
    assert.equal(readFileSync(song, 'utf8'), SECRETS[0])
    away(dir)
    away(outside)
    if (!linked) return "not tried with links to a file: Windows doesn't let this account make them"
  })

  // The whole thing, the way Tasogare uses it.
  await test('from start to finish', async () => {
    const dir = folder()
    assert.ok(!problems.start(dir))
    for (const s of SECRETS) {
      // Failures whose messages quote what they tripped over, the way JavaScript's own do.
      const fail: (() => unknown)[] = [
        () => { throw new Error(`couldn't open ${s}`) },
        () => JSON.parse(s),
        () => readFileSync(join(dir, s)),
        () => (({}) as Record<string, () => void>)[s](),
        () => new URL(s.replace(':', '')),
        () => { throw s }
      ]
      // Ones nobody caught.
      for (const f of fail) void (async () => f())()
      note(__HERE__, Problem.Page, problems.because(new Error(s)))
    }
    await new Promise((r) => setTimeout(r, 200))
    const here = __HERE__; const thrown = new Error(SECRETS[7]) // prettier-ignore
    process.emit('uncaughtExceptionMonitor' as never, thrown as never, 'uncaughtException' as never)
    note(__HERE__, Problem.Page, web(404))
    const seen = problems.view()
    const text = read(dir)
    // Each is known by its source file and line, though the built app has neither.
    assert.ok(seen.list.some((e) => e.code === Problem.Crash && e.spot === `problemChecks.ts ${line(here)}`), `${line(here)} in ${text}`)
    assert.ok(seen.list.filter((e) => e.code === Problem.Crash && e.spot.startsWith('problemChecks.ts ')).length >= 5, text)
    assert.ok(seen.list.some((e) => e.detail === 'web answer 404'))
    const everything = text + JSON.stringify(seen)
    for (const s of [...SECRETS, ...PIECES, userInfo().username]) assert.ok(!s || !everything.includes(s), `${s} in:\n${everything}`)
    // Cleared, switched off, and on again.
    assert.ok(problems.clear())
    assert.ok(!problems.view().list.length && !existsSync(join(dir, 'problems.txt')))
    note(__HERE__, Problem.Crash)
    assert.ok(problems.setOn(false))
    note(__HERE__, Problem.Crash)
    assert.ok(!problems.view().list.length && !problems.isOn() && !existsSync(join(dir, 'open.txt')))
    assert.ok(!Log.load(dir).on)
    assert.ok(problems.setOn(true))
    note(__HERE__, Problem.Crash)
    assert.ok(problems.view().list.length === 1 && Log.load(dir).on && existsSync(join(dir, 'open.txt')))
    problems.finish()
    assert.ok(!existsSync(join(dir, 'open.txt')))
    away(dir)
  })
  problems.start(real)

  // The build checks the list against the source (electron.vite.places.ts), as the app has none to look at.
  await test('the built app knows its places, and holds no text to find them with', () => {
    const built = JSON.parse(readFileSync(join(__dirname, 'places.json'), 'utf8')) as Record<string, unknown>
    assert.ok(Object.keys(built).includes('index.js'))
    for (const marks of Object.values(built)) assert.ok((marks as unknown[]).flat().every((n) => Number.isInteger(n)))
    assert.ok(!readFileSync(join(__dirname, 'index.js'), 'utf8').match(/_{2}HERE_{2}/))
    assert.equal(new Set(FILES).size, FILES.length)
    assert.ok(FILES.every((f) => /^[\w./]+\.ts$/.test(f)))
  })

  /** A file with one entry of each kind of age, and a line that isn't ours. */
  const planted = (dir: string): void => {
    mkdirSync(dir, { recursive: true })
    const old = entryLine(entry(Problem.Crash, NONE, [2024, 1, 2, 3, 4]))
    const fresh = entryLine(entry(Problem.Crash, NONE, now()))
    writeFileSync(join(dir, 'problems.txt'), `${HEAD}\r\n\r\n${old}\r\n${SECRETS[2]}\r\n${fresh}\r\n`)
  }

  // Too old, or not ours: gone from the disk as well as from the page.
  await test('what goes leaves the disk', () => {
    const dir = folder()
    planted(dir)
    assert.equal(Log.load(dir).list.length, 1)
    assert.ok(!read(dir).includes('2024-') && !read(dir).includes(SECRETS[2]), read(dir))
    away(dir)
  })

  // Many runs that each end in the same crash, and repeats still unwritten at closing.
  await test('crashes are all counted', () => {
    const dir = folder()
    for (let n = 0; n < 12; n++) add(Log.load(dir), Problem.Crash, NONE)
    assert.equal(Log.load(dir).list[0].times, 12)
    const l = Log.load(dir)
    for (let n = 0; n < 100; n++) add(l, Problem.Crash, NONE)
    l.closed()
    assert.equal(Log.load(dir).list[0].times, 112)
    away(dir)
  })

  // Not readable, or not ours: it may have said "off", so nothing is recorded and nothing is written.
  await test('an unreadable file means off', () => {
    const dir = folder()
    mkdirSync(dir)
    for (const odd of ['', SECRETS[0], `${HEAD}\r\n${'x'.repeat(MAX_FILE)}`]) {
      writeFileSync(join(dir, 'problems.txt'), odd)
      const l = Log.load(dir)
      add(l, Problem.Crash, NONE)
      assert.ok(!l.on && !l.list.length)
      assert.equal(read(dir), odd)
    }
    assert.ok(Log.load(dir).turn(true) && Log.load(dir).on)
    away(dir)
  })

  // Another program has the file open in an unfriendly way, as backup tools and antivirus do.
  await test('a busy file is emptied, or we say so', async () => {
    const dir = folder()
    const file = join(dir, 'problems.txt')
    const empty = (l: Log, off: boolean): boolean => (off ? l.turn(false) : l.clear())
    for (const off of [true, false]) {
      planted(dir)
      let l = Log.load(dir)
      let free = await hold(file, 'ReadWrite')
      assert.ok(empty(l, off), "it can't be replaced, but it can be written over")
      await free()
      assert.ok(!existsSync(file) || !read(dir).includes(' | '))
      assert.equal(Log.load(dir).on, !off)
      // Nothing helps: that is said, and it works once the other program is done.
      planted(dir)
      l = Log.load(dir)
      free = await hold(file, 'Read')
      assert.ok(!empty(l, off))
      assert.ok(l.on && l.list.length === 1, 'as it was')
      await free()
      assert.ok(empty(l, off))
      assert.equal(Log.load(dir).list.length, 0)
    }
    // Unreadable at the start only: the page finds out, and "off" really empties it.
    for (const look of [true, false]) {
      planted(dir)
      const free = await hold(file, 'None')
      const l = Log.load(dir)
      assert.ok(!l.on && !l.list.length && !l.turn(false), "not while it's busy")
      await free()
      if (look) {
        l.look()
        assert.ok(l.on && l.list.length === 1)
      }
      assert.ok(l.turn(false) && !Log.load(dir).on)
      assert.ok(!read(dir).includes(' | '))
    }
    // Marked read-only.
    planted(dir)
    let l = Log.load(dir)
    chmodSync(file, 0o444)
    assert.ok(l.turn(false) && !Log.load(dir).on)
    // The second file can't go: nothing at all has changed.
    assert.ok(l.turn(true))
    add(l, Problem.Crash, NONE)
    mkdirSync(join(dir, 'problems.tmp'))
    assert.ok(!l.clear() && !l.turn(false) && l.on && l.list.length === 1 && Log.load(dir).list.length === 1)
    rmdirSync(join(dir, 'problems.tmp'))
    // Someone's own file under our name (a hard link): never written over, only let go of.
    const diary = folder()
    writeFileSync(diary, SECRETS[0])
    assert.ok(l.clear())
    linkSync(diary, file)
    l = Log.load(dir)
    let free = await hold(file, 'ReadWrite')
    assert.ok(!l.on && !l.turn(true))
    await free()
    assert.ok(l.turn(true) && l.turn(false))
    assert.equal(readFileSync(diary, 'utf8'), SECRETS[0])
    away(diary)
    // Off, and not even readable at the start: still off.
    assert.ok(Log.load(dir).turn(false))
    free = await hold(file, 'None')
    assert.ok(!Log.load(dir).on)
    await free()
    assert.ok(!Log.load(dir).on)
    away(dir)
  })

  // The folder itself leads somewhere else: nothing there is written, replaced or deleted.
  await test('a linked folder is left alone', () => {
    const dir = folder()
    const outside = folder()
    mkdirSync(outside)
    const names = ['problems.txt', 'problems.tmp', 'open.txt']
    for (const n of names) writeFileSync(join(outside, n), SECRETS[0])
    // By the drive's letter, and by its own name, which Node takes for a real folder.
    const volume = execFileSync(MOUNTVOL, [outside.slice(0, 3), '/L'], { encoding: 'utf8', windowsHide: true }).trim()
    assert.ok(volume.startsWith('\\\\?\\Volume{'), volume)
    for (const target of [outside, volume + outside.slice(3)]) {
      symlinkSync(target, dir, 'junction')
      assert.equal(read(dir), SECRETS[0], 'the link works')
      const l = Log.load(dir)
      assert.ok(!l.opened() && !l.on)
      assert.ok(!l.turn(true) && !l.clear())
      add(l, Problem.Crash, NONE)
      l.closed()
      for (const n of names) assert.equal(read(outside, n), SECRETS[0])
      rmdirSync(dir)
    }
    assert.equal(readdirSync(outside).length, 3)
    away(outside)
  })

  // A save cut short by a crash leaves a second file, which must not outlive "Delete all".
  await test('no half-saved file stays', () => {
    const dir = folder()
    planted(dir)
    writeFileSync(join(dir, 'problems.tmp'), SECRETS[0])
    const l = Log.load(dir)
    assert.ok(!existsSync(join(dir, 'problems.tmp')))
    writeFileSync(join(dir, 'problems.tmp'), SECRETS[0])
    assert.ok(l.clear() && !readdirSync(dir).length)
    away(dir)
  })

  // ——— Only whole numbers it knows, checked as it runs ———

  await test('whatever is handed over, only a known code and whole numbers are written', () => {
    const dir = folder()
    const l = new Log(dir)
    const odd: unknown[] = [...SECRETS, '1', '40', '', NaN, Infinity, -Infinity, 1.5, 2 ** 53, 5n, true, null, undefined, {}, [], [1], () => 1, Symbol('1'), new Date(), { valueOf: () => 1 }, { toString: () => SECRETS[0] }, Object(1)]
    const good = [Problem.Crash, 1, 5, 0, FIRST] as unknown[]
    for (let i = 0; i < good.length; i++)
      for (const o of odd) {
        const given = good.slice()
        given[i] = o
        assert.equal(l.add(given[0], given[1], given[2], given[3], given[4]), false, `${i}: ${String(o)}`)
      }
    for (const [p, k, a, b, at] of [[7, 0, 0, 0, 1], [0, 0, 0, 0, 1], [-1, 0, 0, 0, 1], [1, 5, 0, 0, 1], [1, 0, 1, 0, 1], [1, 1, 2 ** 31, 0, 1], [1, 1, 5, 7, 1], [1, 2, 99, 0, 1], [1, 2, 600, 0, 1], [1, 3, -1, 0, 1], [1, 4, -1, 0, 1], [1, 4, 1, 1e9, 1], [1, 0, 0, 0, -1], [1, 0, 0, 0, FILES.length * PER_FILE + 1]])
      assert.equal(l.add(p, k, a, b, at), false, String([p, k, a, b, at]))
    assert.ok(!l.list.length && !existsSync(dir))
    assert.ok(add(l, Problem.Crash, system(5)))
    // The way in the rest of Tasogare uses refuses the same, and never fails.
    const before = read(real)
    for (const o of odd) {
      const any = o as never
      assert.equal(note(any, Problem.Crash), false)
      assert.equal(note(1, any), false)
      if (o !== undefined) assert.equal(note(1, Problem.Crash, any), false)
      assert.equal(note(1, Problem.Crash, [any, 0, 0]), false)
      assert.equal(note(1, Problem.Crash, system(any)), false)
      assert.equal(note(1, Problem.Crash, web(any)), false)
      assert.equal(note(1, Problem.Crash, page(1, any)), false)
      if (typeof o !== 'boolean') assert.equal(problems.notePage(o, 1, 1), false)
      assert.equal(problems.notePage(true, o, 1), false)
      assert.equal(problems.notePage(true, 1, o), false)
    }
    assert.equal(read(real), before)
    away(dir)
  })

  await test('an exit code above what Windows errors go to is the same one written as Windows does', () => {
    assert.equal(detailText(system(0xc0000135)), 'Windows error -1073741515')
    assert.equal(detailText(system(3)), 'Windows error 3')
  })

  await test('a place comes from the stack behind the message, never from the message', () => {
    const own = join(__dirname, 'index.js')
    const at = __HERE__; const plain = new Error('made up') // prettier-ignore
    assert.equal(problems.placeOf(plain), at)
    const forged = new Error(`no\n    at x (${own}:1:1)\n    at y (${own}:2:200)`)
    const found = problems.placeOf(forged)
    assert.equal(Math.floor(found / PER_FILE), FILES.indexOf('problemChecks.ts'))
    for (const s of SECRETS) {
      const e = new Error(s)
      e.stack = `Error: ${s}\n    at ${s} (C:\\elsewhere\\index.js:1:1)\n    at f (${own}.js:1:1)\n    at ${own}:99999999:1`
      assert.equal(problems.placeOf(e), 0)
    }
    // A message changed after the stack was written can't be told from the places.
    const changed = new Error('a')
    assert.ok(changed.stack?.includes('Error: a'))
    changed.message = 'said since'
    // Nor one cut down to its beginning, with places of its own in the rest.
    const cut = new Error(`first ${own}:1:1\n    at x (${own}:1:1)`)
    assert.ok(cut.stack)
    cut.message = 'first'
    for (const odd of [null, 'x', {}, new Error(''), changed, cut]) assert.equal(problems.placeOf(odd), 0)
  })

  await test('what is a mistake of ours, what is an answer, and what is only a no', () => {
    assert.deepEqual(because(Object.assign(new Error(SECRETS[0]), { exitCode: 0xc0000135 })), system(0xc0000135))
    assert.deepEqual(because(new DOMException(SECRETS[0], 'TimeoutError')), system(10060))
    const codes = (run: () => unknown): string => {
      assert.ok(problems.clear())
      run()
      return problems.view().list.map((e) => `${e.code} ${e.spot.split(' ')[0]}`).join()
    }
    const thrown = (run: () => unknown): unknown => {
      try {
        return void run()
      } catch (err) {
        return err
      }
    }
    const sqlite = Object.assign(new Error(SECRETS[2]), { name: 'SqliteError', code: 'SQLITE_FULL' })
    assert.equal(codes(() => noteMistake(sqlite)), '11 problemChecks.ts')
    assert.equal(codes(() => noteMistake(new TypeError(SECRETS[0]))), '1 problemChecks.ts')
    for (const answer of [new Error(SECRETS[0]), SECRETS[0], null, new NotSent(SECRETS[0]), Object.assign(new TypeError(SECRETS[0]), { code: 'ERR_INVALID_ARG_TYPE' }), new TypeError('fetch failed', { cause: new Error(SECRETS[0]) })]) assert.equal(codes(() => noteMistake(answer)), '')
    // A key with a character no request can hold.
    const badKey = thrown(() => validateHeaderValue('authorization', `Bearer ${SECRETS[5]}`))
    assert.ok(badKey instanceof TypeError)
    assert.equal(codes(() => noteModel(1, badKey)).split(' ')[0], String(Problem.ModelOther))
    assert.equal(codes(() => noteModel(1, new NotSent(SECRETS[0]))), '')
    assert.equal(codes(() => noteModel(1, new ReferenceError(SECRETS[0]))), '1 problemChecks.ts')
    clean()
  })
  await test('something that was stopped is no crash', async () => {
    assert.ok(problems.clear())
    void Promise.reject(new DOMException(SECRETS[0], 'AbortError'))
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(entries().list.length, 0)
  })

  // ——— What really goes wrong, with made-up words in all of it ———

  const PROMPT = SECRETS[7]
  await test('a service that quotes the prompt leaves only its answer’s number', async () => {
    assert.ok(problems.clear())
    const server = createServer((req, res) => {
      let body = ''
      req.on('data', (d) => (body += d)).on('end', () => {
        res.writeHead(400, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: `can't answer: ${body} ${SECRETS[0]}` } }))
      })
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const port = (server.address() as AddressInfo).port
    const said: string[] = []
    const ask = async (kind: 'openai' | 'anthropic', signal = new AbortController().signal): Promise<void> => {
      const config = { id: 'made-up', kind, name: SECRETS[3], baseUrl: `http://127.0.0.1:${port}${kind === 'openai' ? '/v1' : ''}`, enabled: true } as ProviderConfig
      const history = [{ id: 'u', role: 'user', text: PROMPT, content: JSON.stringify([{ type: 'text', text: PROMPT }]), status: 'done' }]
      const request = { config, apiKey: SECRETS[6], system: PROMPT, history, settings: { modelId: 'claude-opus-5-5', extraParams: '' }, options: undefined, signal, onText: () => {}, onThinking: () => {} } as unknown as GenerateRequest
      await implFor(config)
        .generate(request)
        .then((r) => said.push(r.error ?? ''), (err: Error) => said.push(err.message))
    }
    await ask('openai')
    await ask('anthropic')
    // The person is still told everything; only the list isn't.
    assert.ok(said[0].includes('Wren'), said[0])
    const answered = entries().list.filter((e) => e.code === Problem.ModelAnswer && e.detail === 'web answer 400')
    assert.equal(answered.reduce((n, e) => n + e.times, 0), 2, JSON.stringify(entries().list))
    // Stopped by the person: nothing went wrong.
    const stop = new AbortController()
    stop.abort()
    await ask('openai', stop.signal)
    assert.equal(entries().list.reduce((n, e) => n + e.times, 0), 2)
    await new Promise((done) => server.close(done))
    // Nobody there any more.
    await ask('openai')
    assert.ok(entries().list.some((e) => e.code === Problem.ModelReach && e.detail === `${SYSTEM} 10061`), JSON.stringify(entries().list))
    clean()
  })

  await test('a document that can’t be saved and a server that can’t be reached leave no names', async () => {
    const name = 'Nocturne for Mia.md'
    const inTheWay = join(docs.writingFolder(), `.${name}.twilight-tmp`)
    mkdirSync(inTheWay, { recursive: true })
    await assert.rejects(docs.writeDoc(name, PROMPT))
    rmdirSync(inTheWay)
    await docs.writeDoc(name, PROMPT)
    unlinkSync(join(docs.writingFolder(), name))
    assert.ok(entries().list.some((e) => e.code === Problem.DocumentSave && e.spot.startsWith('docs.ts ')))
    const id = 'made-up-server'
    mcp.saveServer({ id, name: SECRETS[3], kind: 'http', command: '', args: [], cwd: '', approval: 'ask', allowedTools: [], envKeys: [], headerKeys: [], url: 'http://127.0.0.1:9/hunter2', enabled: true, headers: { authorization: SECRETS[6] } })
    await mcp.testServer(id)
    mcp.deleteServer(id)
    assert.ok(entries().list.some((e) => e.code === Problem.ToolServer), JSON.stringify(entries().list))
    clean()
  })

  /** Nothing made up is in what was written or is shown, and every line on the disk is one of ours. */
  function clean(): void {
    const text = read(real)
    const everything = text + JSON.stringify(entries())
    for (const s of [...SECRETS, ...PIECES, userInfo().username, '127.0.0.1', 'made-up']) assert.ok(!everything.includes(s), `${s} in:\n${everything}`)
    const rows = text.split('\r\n')
    assert.deepEqual([rows[0], rows[1], rows[2], rows.at(-1)], [HEAD, `No names of your files or folders, and nothing you typed. ${APP} never sends this anywhere.`, '', ''])
    for (const row of rows.slice(3, -1)) {
      const e = readEntry(row)
      assert.ok(e && entryLine(e) === row, row)
    }
  }

  // ——— The window ———

  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const press = (label: string, scope: string): Promise<boolean> =>
    js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); b?.click(); return !!b })()`)
  const openPage = async (): Promise<void> => {
    await js(`document.querySelector('.settings-nav') || document.querySelector('.rail-item[data-rail="settings"]')?.click()`)
    await ui(`document.querySelector('.settings-nav-item')`)
    await press('General', '.settings-nav')
    await press('Problems', '.settings-nav')
    await ui(`document.querySelector('.settings-content h2')?.textContent === 'Problems' && document.querySelector('.settings-content .settings-card')`)
  }

  await test('an error in the window gives its line and column, and not a word', async () => {
    assert.ok(problems.clear())
    problems.useTestPage()
    await reload()
    for (const s of SECRETS) {
      await js(`setTimeout(() => { throw new Error(${JSON.stringify(s)}) }); void Promise.reject(new TypeError(${JSON.stringify(s)})); void Promise.reject(${JSON.stringify(s)}); true`)
    }
    // An answer from the main process isn't an error in the window, and the person sees it anyway.
    await js(`void window.twilight.openConversation(${JSON.stringify(SECRETS[0])}); true`)
    await new Promise((r) => setTimeout(r, 400))
    const here = entries().list.filter((e) => e.code === Problem.Page)
    assert.equal(here.reduce((n, e) => n + e.times, 0), SECRETS.length * 2, JSON.stringify(entries().list))
    clean()
  })

  await test('the window can hand over nothing but numbers', async () => {
    problems.useTestPage()
    note(__HERE__, Problem.Crash)
    const before = read(real)
    for (const s of SECRETS) {
      const q = JSON.stringify(s)
      for (const args of [`${q}, 1, 1`, `true, ${q}, 1`, `true, 1, ${q}`, `{ a: ${q} }, 1, 1`, `true, [${q}], 1`, `true, 1.5, 1`, `true, 1, -1`, `true`, ``, `true, NaN, 1`, `true, '1', '2'`]) await js(`window.twilight.pageProblem(${args}).then(() => true, () => true)`)
    }
    assert.equal(read(real), before)
    // Whole numbers that are no place in the window's code can't stand for anything either.
    for (const args of ['true, 20261212, 19870514', 'false, 1, 999999999', 'false, 999, 1', 'true, 0, 7']) await js(`window.twilight.pageProblem(${args}).then(() => true)`)
    assert.deepEqual([...new Set(entries().list.filter((e) => e.code !== Problem.Crash).map((e) => e.detail))], ['page 0:0'])
    // Anything but a real "on" is off, and off empties the list.
    for (const s of SECRETS) {
      await js(`window.twilight.setProblems(${JSON.stringify(s)}).then(() => true, () => true)`)
      assert.ok(!entries().on && !entries().list.length && !read(real).includes(s))
    }
    assert.ok(problems.setOn(true))
  })

  await test('many small errors don’t hide that the whole window broke', async () => {
    problems.useTestPage()
    for (let n = 0; n < 60; n++) problems.notePage(false, 0, 0)
    assert.equal(problems.notePage(false, 0, 0), false)
    assert.ok(problems.notePage(true, 0, 0))
    assert.ok(problems.clear())
  })

  await test('when the whole window breaks, a page says so, and Reload brings it back', async () => {
    const win = BrowserWindow.getAllWindows()[0]
    // A version that can't be drawn: React's message names what is in it.
    const state = await js<Record<string, unknown>>(`window.twilight.getUpdateState()`)
    // The Updates page draws it as it is; a value inside a text would only be written out.
    await openPage()
    await press('Updates', '.settings-nav')
    assert.ok(await ui(`document.querySelector('.settings-content h2')?.textContent === 'Updates'`))
    win.webContents.send('twilight:update', { ...state, current: { 'hunter2-Passw0rd': PROMPT } })
    const shown = await ui(`document.querySelector('.broken')`)
    await new Promise((r) => setTimeout(r, 900))
    await shot('problems-broken.png')
    assert.ok(shown)
    const whole = entries().list.filter((e) => e.code === Problem.Screen)
    assert.equal(whole.length, 1, JSON.stringify(entries().list))
    // Its line says which of the window's files it was in.
    const [l, c] = whole[0].detail.replace('page ', '').split(':').map(Number)
    const assets = join(__dirname, '../renderer/assets')
    const at = readdirSync(assets).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(assets, f), 'utf8').split('\n')).filter((rows) => rows[l - 1] && rows[l - 1].length >= c)
    assert.equal(at.length, 1, whole[0].detail)
    clean()
    const loaded = new Promise<void>((done) => win.webContents.once('did-finish-load', () => done()))
    await press('Reload', '.broken')
    await loaded
    assert.ok(await ui(`document.body.dataset.ready && document.querySelector('.rail') && !document.querySelector('.broken')`))
  })

  await test('Settings shows the list and the whole report, copies that, and empties it', async () => {
    assert.ok(problems.clear())
    const at = __HERE__
    note(at, Problem.ModelAnswer, web(503))
    for (let n = 0; n < 3; n++) note(at, Problem.DocumentSave, system(112))
    await openPage()
    const seen = await js<{ rows: string[]; report: string }>(`({ rows: [...document.querySelectorAll('.problem')].map((p) => p.innerText), report: document.querySelector('.problem-report')?.textContent })`)
    assert.equal(seen.rows.length, 2)
    assert.ok(seen.rows[0].includes(PROBLEMS.DocumentSave[2]) && seen.rows[0].includes('3 times') && seen.rows[0].includes(`code 30 · Windows error 112 · problemChecks.ts ${line(at)} · ${APP} ${VERSION}`), seen.rows[0])
    assert.equal(seen.report, entries().report)
    assert.match(seen.report, /^Tasogare( Local)? [0-9.]+, Windows [0-9.]+\n\n/)
    await shot('problems.png')
    await widen(760)
    await shot('problems-narrow.png')
    const spill = await js<boolean>(`(() => { const c = document.querySelector('.settings-content'); return c.scrollWidth > c.clientWidth + 1 })()`)
    await widen()
    assert.ok(!spill)
    // What is copied is what is on the screen, also when something was added since.
    note(at, Problem.Picture)
    await clipboard.writeText('')
    await press('Copy report', '.settings-content')
    assert.ok(await ui(`[...document.querySelectorAll('.settings-content [role=status]')].some((n) => n.textContent === 'Copied.')`))
    assert.equal((await clipboard.readText()).replace(/\r\n/g, '\n'), seen.report)
    await press('Delete all', '.settings-content')
    assert.ok(await ui(`document.querySelector('.settings-content').textContent.includes('The list is empty.')`))
    assert.ok(!existsSync(join(real, 'problems.txt')))
  })

  await test('off stays off, and a switch that didn’t work says so', async () => {
    const toggle = (): Promise<void> => js(`document.querySelector('.settings-content .check input')?.click()`)
    note(__HERE__, Problem.ModelAnswer, web(503))
    await openPage()
    const free = await hold(join(real, 'problems.txt'), 'Read')
    await toggle()
    const told = await ui(`document.querySelector('.settings-content [role=alert]')?.textContent.startsWith("That didn't work")`)
    const still = await js<boolean>(`document.querySelector('.settings-content .check input').checked && document.querySelectorAll('.problem').length === 1`)
    await free()
    assert.ok(told && still && problems.isOn())
    await toggle()
    assert.ok(await ui(`document.querySelector('.settings-content').textContent.includes('Recording is off.') && !document.querySelector('.settings-content [role=alert]')`))
    note(__HERE__, Problem.ModelAnswer, web(503))
    assert.ok(!problems.isOn() && !entries().list.length && !read(real).includes(' | ') && !existsSync(join(real, 'open.txt')))
    await toggle()
    assert.ok(await ui(`document.querySelector('.settings-content').textContent.includes('The list is empty.')`))
    assert.ok(problems.isOn())
  })

  await test('a run that ended without closing is told once, and leads to the list', async () => {
    // The sign is still there, as after a crash.
    assert.ok(existsSync(join(real, 'open.txt')))
    assert.ok(problems.start(real))
    await reload()
    const said = await ui(`[...document.querySelectorAll('.toast')].some((t) => t.textContent.includes("didn't close properly last time"))`)
    await shot('problems-notice.png')
    await press("Show what's known", '.toast')
    const led = await ui(`document.querySelector('.settings-content h2')?.textContent === 'Problems' && document.querySelector('.problem')?.innerText.includes('It ended without closing')`)
    await reload()
    await new Promise((r) => setTimeout(r, 500))
    const again = await js<boolean>(`[...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('last time'))`)
    assert.ok(said && led && !again, JSON.stringify({ said, led, again }))
  })
}
