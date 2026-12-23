// Runs the whole end-to-end suite of a finished build in parts, side by side, and adds them up.
//
//   node scripts/check.mjs                   the public build in release/
//   node scripts/check.mjs local             the owner's own copy in release-local/
//   --app=<Tasogare.exe>                     another public build (scripts/check-build.mjs makes one of the code as it is now)
//   --claude=<claude.exe>                    Story and Code also on a real Claude Code (local only)
//   --out=<folder>                           where the results go (default: a new folder in Temp)
//   --only=main,story                        only these parts
//   --minutes=25                             the longest a part may take
//   --no-pictures                            no screenshots, but for a check that fails (faster)
//
// Ends with 0 only when every part ran to its end and every check passed. Each part has a profile,
// ports and folder of its own. Whatever a part started is ended with it, by number. One build at a
// time: never the public one and the local one together.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { constants, setPriority, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const args = process.argv.slice(2)
const option = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const unknown = args.filter((a) => a !== 'local' && a !== '--no-pictures' && !/^--(app|claude|out|only|minutes)=./.test(a))
if (unknown.length) {
  console.error(`Not known: ${unknown.join(' ')}`)
  process.exit(2)
}
const local = args.includes('local')
const app = option('app') ? resolve(option('app')) : join(root, local ? 'release-local/win-unpacked/Tasogare Local.exe' : 'release/win-unpacked/Tasogare.exe')
if (!existsSync(app)) {
  console.error(`${app} isn't there. Build it first.`)
  process.exit(2)
}
const out = option('out') ? resolve(option('out')) : mkdtempSync(join(tmpdir(), 'tasogare-check-'))
const minutes = Number(option('minutes') ?? 25)
// main1 to main8 are what =main runs in one go, and problems is its end (src/main/e2e.ts).
// Story mode's own checks need a plan, so the public build has only what the two builds may use.
const parts = option('only')?.split(',') ?? [...Array.from({ length: 8 }, (_, i) => `main${i + 1}`), 'problems', local ? 'story' : 'editions', 'trends', 'start']
const running = new Set()
const end = (pid) => spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true })
const endAll = () => running.forEach(end)
process.on('exit', endAll)
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(130))

const run = (part) =>
  new Promise((done) => {
    const dir = join(out, part)
    if (existsSync(dir)) return done({ part, why: `${dir} is there already; each run needs a fresh folder` })
    mkdirSync(dir, { recursive: true })
    // The stand-ins run on Electron's own Node: Node 24.7.0 crashes on its way out about once in twenty.
    const own = resolve('node_modules/electron/dist/electron.exe')
    const env = { ...process.env, TWILIGHT_E2E: dir, TWILIGHT_E2E_ONLY: part, TWILIGHT_NODE: process.env.TWILIGHT_NODE || (existsSync(own) ? own : process.execPath) }
    if (args.includes('--no-pictures')) env.TWILIGHT_E2E_PICTURES = 'no'
    delete env.TWILIGHT_CLAUDE
    if (option('claude') && part === 'story') env.TWILIGHT_CLAUDE = option('claude')
    const from = Date.now()
    const child = spawn(app, [], { env, stdio: 'ignore' })
    if (child.pid) {
      running.add(child.pid)
      try {
        setPriority(child.pid, constants.priority.PRIORITY_BELOW_NORMAL)
      } catch {
        /* It runs at the usual one, then. */
      }
    }
    let late = false
    const limit = setTimeout(() => {
      late = true
      end(child.pid)
    }, minutes * 60_000)
    let mute = false
    const begun = setTimeout(() => {
      if (existsSync(join(dir, 'progress.log'))) return
      mute = true
      end(child.pid)
    }, 60_000)
    const over = (why) => {
      clearTimeout(limit)
      clearTimeout(begun)
      running.delete(child.pid)
      const seconds = Math.round((Date.now() - from) / 1000)
      let result = null
      try {
        result = JSON.parse(readFileSync(join(dir, 'e2e.json'), 'utf8'))
      } catch {
        /* It never got to its end. */
      }
      done({ part, seconds, result, why: mute ? 'it never began: nothing after a minute' : late ? `not done after ${minutes} minutes` : result ? null : why })
    }
    child.on('error', (e) => over(e.message))
    child.on('exit', (code) => over(`ended with ${code} and left no result`))
  }).then((r) => {
    const { part, seconds = 0, result, why } = r
    const good = !why && result?.failed === 0 && result.passed > 0
    console.log(`${good ? 'ok  ' : 'FAIL'} ${part}: ${result ? `${result.passed} passed, ${result.failed} failed` : 'no result'} in ${seconds} s${why ? ` (${why})` : ''}`)
    for (const f of result?.failures ?? []) console.log(`       ${f.name}\n         ${JSON.stringify(f.detail)?.slice(0, 1500) ?? ''}`)
    return { ...r, good }
  })

console.log(`${local ? 'Tasogare Local' : 'Tasogare'}, ${parts.length} parts side by side, results in ${out}`)
const from = Date.now()
const all = await Promise.all(parts.map(run))
const sum = (k) => all.reduce((n, r) => n + (r.result?.[k] ?? 0), 0)
const bad = all.filter((r) => !r.good)
console.log(`${bad.length ? 'FAILED' : 'Everything passed'}: ${sum('passed')} passed, ${sum('failed')} failed, ${Math.round((Date.now() - from) / 1000)} s`)
process.exit(bad.length ? 1 : 0)
