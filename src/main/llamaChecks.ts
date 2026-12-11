import { app } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Hardware } from '@shared/localModels'
import { kvDelete, kvGet, kvSet } from './db'
import * as local from './localModels'
import { TAR } from './winTools'

// Updating llama.cpp, part of section 49: a newer build is found on the track chosen (llama.cpp's
// stable releases, or every build), shown, and installed only when asked; it is run once to see
// that it works before the server moves to it, and if it won't start the server goes back. The
// copy before is kept to go back to. GitHub here is a stand-in, and each build a small script
// that answers like llama-server, run by Electron's own Node.

/** One build: what --version says, and whether it serves. */
const program = (build: number, says: number, serves: boolean): string => `
const http = require('http')
if (process.argv.includes('--version')) { console.error('version: 0.9.0-dev (build ${says}, commit 0000000)'); process.exit(0) }
if (process.argv.includes('--help')) process.exit(0)
if (!${serves}) { console.error('ggml_vulkan: no device'); process.exit(3) }
const arg = (n) => process.argv[process.argv.indexOf(n) + 1]
http.createServer((req, res) => {
  if (req.url === '/health') return res.end('{"status":"ok"}')
  if (req.url === '/build') return res.end('${build}')
  if (req.headers.authorization !== 'Bearer ' + process.env.LLAMA_API_KEY) return res.writeHead(401).end('{}')
  res.setHeader('content-type', 'application/json')
  res.end('{"data":[]}')
}).listen(Number(arg('--port')), '127.0.0.1')
`

type Mode = 'good' | 'wrong' | 'nostart' | 'nodigest' | 'baddigest'
interface Tools {
  check: (name: string, pass: boolean, detail?: unknown) => void
  js: <T>(code: string) => Promise<T>
  shot: (name: string) => Promise<void>
  key: (code: string, modifiers?: ('control' | 'shift' | 'alt')[]) => Promise<void>
  outDir: string
  node: string
  hw: Hardware
  /** Puts section 49's stand-ins back. */
  restore: () => void
}

export async function llamaChecks({ check, js, shot, key, outDir, node, hw, restore }: Tools): Promise<void> {
  const work = join(outDir, 'llama-builds')
  await mkdir(work, { recursive: true })
  const zips = new Map<number, { bytes: Buffer; mode: Mode }>()
  const listed: number[] = []
  const asked: string[] = []
  const build = async (n: number, mode: Mode = 'good'): Promise<void> => {
    const dir = join(work, `b${n}-${mode}`)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'llama-server.exe'), program(n, mode === 'wrong' ? n - 1 : n, mode !== 'nostart'))
    await new Promise<void>((resolve, reject) => execFile(TAR, ['-a', '-cf', 'build.zip', 'llama-server.exe'], { cwd: dir, windowsHide: true }, (err) => (err ? reject(err) : resolve())))
    zips.set(n, { bytes: await readFile(join(dir, 'build.zip')), mode })
  }
  const server = createServer((req, res) => {
    const url = req.url ?? ''
    asked.push(url)
    const base = `http://${req.headers.host}/gh`
    const release = (n: number): object => {
      const z = zips.get(n)!
      const sha = createHash('sha256').update(z.mode === 'baddigest' ? Buffer.from('other') : z.bytes).digest('hex')
      return {
        tag_name: `b${n}`,
        html_url: `${base}/page/b${n}`,
        published_at: '2026-12-04T07:46:23Z',
        prerelease: true,
        assets: [
          { name: `llama-b${n}-bin-ubuntu-x64.tar.gz`, size: 1, browser_download_url: `${base}/none` },
          { name: `llama-b${n}-bin-win-vulkan-x64.zip`, size: z.bytes.length, browser_download_url: `${base}/dl/b${n}.zip`, ...(z.mode === 'nodigest' ? {} : { digest: `sha256:${sha}` }) }
        ]
      }
    }
    const json = (body: unknown): void => void (res.setHeader('content-type', 'application/json'), res.end(JSON.stringify(body)))
    if (url === '/gh/releases/latest') return json({ tag_name: 'v1.0.0', html_url: `${base}/page/v1.0.0`, published_at: '2026-12-04T08:21:49Z', assets: [{ name: 'nightly-tag.txt', size: 5, browser_download_url: `${base}/dl/nightly-tag.txt` }] })
    if (url === '/gh/dl/nightly-tag.txt') return res.end('b120\n')
    if (url.startsWith('/gh/releases?')) return json(listed.map(release))
    const tag = /^\/gh\/releases\/tags\/b(\d+)$/.exec(url)
    if (tag && zips.has(Number(tag[1]))) return json(release(Number(tag[1])))
    const zip = /^\/gh\/dl\/b(\d+)\.zip$/.exec(url)
    if (zip && zips.has(Number(zip[1]))) return res.end(zips.get(Number(zip[1]))!.bytes)
    res.writeHead(404).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const gh = `http://127.0.0.1:${(server.address() as AddressInfo).port}/gh`

  const kept = kvGet('localModels')
  const folder = join(app.getPath('userData'), 'llama.cpp')
  const state = (): ReturnType<typeof local.localState> => local.localState()
  const running = async (): Promise<number | null> => {
    const { engine } = await state()
    return engine.running && engine.port ? Number(await fetch(`http://127.0.0.1:${engine.port}/build`).then((r) => r.text()).catch(() => 'NaN')) || null : null
  }
  const copies = async (): Promise<string> => (await readdir(folder).catch(() => [] as string[])).filter((n) => /^b\d+-/.test(n)).sort().join()
  check(
    "a build's number is read from its tag and from what each version of llama-server says",
    local.buildOf('b12977') === 12977 && local.buildOf('version: 0.8.0-dev (build 12017, commit 5047748f1)\nbuilt with Clang') === 12017 && local.buildOf('version: 4567 (abc1234)') === 4567 && local.buildOf('v1.1.1') === null
  )
  try {
    local.stopEngine()
    kvSet('localModels', { ...(kept as object), engine: null, previous: null, channel: undefined, autoStart: true })
    kvDelete('localModels.check')
    local.useTestEndpoints('http://127.0.0.1:9/hf', gh, null, hw, node)
    await build(120)
    await build(140, 'wrong')
    listed.push(140, 120)

    // ——— The first one is the stable release's build ———
    await local.installEngine()
    const first = await state()
    check('llama.cpp comes from its stable release, the build that release names, and starts', first.engine.version === 'b120' && first.engine.kind === 'vulkan' && (await running()) === 120 && first.engine.previous === null && !first.engine.error, first.engine)
    await local.checkEngine(true)
    check('it is up to date while the stable release names the build you have', (await state()).engine.newer === null && !!(await state()).engine.checked)

    // ——— Every build: one that doesn't run is never used ———
    await local.setEngineChannel('newest')
    const offered = (await state()).engine.newer
    check('following every build, the newest is offered, with its page', offered?.tag === 'b140' && offered.stable === null && !!offered.page?.endsWith('/page/b140'), offered)
    await local.installEngine()
    const wrong = await state()
    check("a build that doesn't run as itself here is thrown away, and the one you had runs on", /llama\.cpp b140 didn't run on this PC, so Tasogare kept b120/.test(wrong.engine.error ?? '') && wrong.engine.version === 'b120' && (await running()) === 120 && (await copies()) === 'b120-vulkan', wrong.engine)

    await build(140, 'nostart')
    await local.installEngine()
    const nostart = await state()
    check("one that won't start: the server goes back to the one you had, and the new one is thrown away", /llama\.cpp b140 didn't start, so Tasogare went back to b120/.test(nostart.engine.error ?? '') && nostart.engine.version === 'b120' && nostart.engine.previous === null && (await running()) === 120 && (await copies()) === 'b120-vulkan', nostart.engine)

    await build(140, 'nodigest')
    await local.installEngine()
    const bare = (await state()).engine.error
    await build(140, 'baddigest')
    await local.installEngine()
    const forged = (await state()).engine.error
    check('a build without GitHub\'s checksum, or that doesn\'t match it, is never unpacked', /no checksum/.test(bare ?? '') && /didn't match GitHub's checksum/.test(forged ?? '') && (await running()) === 120 && (await copies()) === 'b120-vulkan', { bare, forged })

    // ——— A good one, the way back, and only two kept ———
    await build(140)
    await local.installEngine()
    const good = await state()
    check('a newer build that works is used, and the one before is kept', good.engine.version === 'b140' && good.engine.previous === 'b120' && (await running()) === 140 && !good.engine.error && good.engine.newer === null && (await copies()) === 'b120-vulkan,b140-vulkan', good.engine)
    await local.goBackEngine()
    const back = await state()
    check('you can go back to it, and forward again', back.engine.version === 'b120' && back.engine.previous === 'b140' && (await running()) === 120, back.engine)
    await build(150)
    listed.unshift(150)
    await local.checkEngine(true)
    await local.installEngine()
    const tidy = await state()
    check('older copies go to the Recycle Bin, keeping the one in use and the one before', tidy.engine.version === 'b150' && tidy.engine.previous === 'b120' && (await copies()) === 'b120-vulkan,b150-vulkan' && !existsSync(join(folder, 'b140-vulkan')), await copies())

    const before = asked.length
    await local.checkEngine()
    check('GitHub is asked at most once a day unless you ask', asked.length === before)

    // ——— On the page ———
    await build(160)
    listed.unshift(160)
    await local.checkEngine(true)
    await key(',', ['control'])
    const page = await js<{ update: boolean; back: boolean; channel: string; note: string }>(`(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms))
      for (let end = Date.now() + 3000; Date.now() < end && !document.querySelector('.settings-nav button'); ) await wait(50)
      ;[...document.querySelectorAll('.settings-nav button')].find((b) => b.textContent === 'Models on this PC')?.click()
      for (let end = Date.now() + 4000; Date.now() < end && !document.querySelector('.local-update'); ) await wait(50)
      document.querySelector('.local-updates')?.scrollIntoView({ block: 'center' })
      await wait(300)
      return {
        update: document.querySelector('.local-update')?.textContent.trim() === 'Update to b160',
        back: document.querySelector('.local-back')?.textContent.trim() === 'Use b120 instead',
        channel: document.querySelector('.local-channel [aria-pressed="true"]')?.textContent.trim() ?? '',
        note: document.querySelector('.local-newer')?.textContent ?? ''
      }
    })()`)
    await shot('e2e-llama-update.png')
    check('the page shows the newer build, the way back and which builds it follows', page.update && page.back && page.channel === 'Every build' && /b160 is out.*b150 is kept/.test(page.note), page)
    await js(`document.querySelector('.local-back')?.click()`)
    for (let end = Date.now() + 15_000; Date.now() < end && (await running()) !== 120; ) await new Promise((r) => setTimeout(r, 100))
    check('Use b120 instead, from the page', (await js<boolean>(`(async () => { for (let end = Date.now() + 4000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (/b120/.test(document.querySelector('.local-engine-status')?.textContent ?? '') && /Use b150 instead/.test(document.querySelector('.local-back')?.textContent ?? '')) return true; return false })()`)) === true)
    await key('Escape')
  } finally {
    local.stopEngine()
    await new Promise((r) => setTimeout(r, 300))
    kvSet('localModels', kept ?? {})
    kvDelete('localModels.check')
    restore()
    server.close()
  }
}
