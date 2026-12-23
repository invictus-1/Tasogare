// Builds the public Tasogare as it is in this folder now, for scripts/check.mjs only, into a folder
// of its own: never out/, release/ or the owner's own copy. Packed by electron-builder with
// package.json's own settings, so the suite runs on what a release would hold; only the installer
// is left out, which takes most of `npm run dist`. Packing takes 25 s and Tasogare's own code is all
// that differs from one time to the next, so as long as the settings, the packages and Electron are
// the ones it was packed with, only that part of app.asar is put in again.
//
//   node scripts/check-build.mjs <folder>        → <folder>/win-unpacked/Tasogare.exe
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createPackageWithOptions, extractAll, listPackage } from '@electron/asar'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
process.chdir(root)
if (!process.argv[2]) {
  console.error('Say which folder it goes to.')
  process.exit(2)
}
const to = resolve(process.argv[2])
const within = relative(root, to)
if (!within || (!within.startsWith('..') && !/^[a-z]:/i.test(within))) {
  console.error("The checks' build goes outside this folder, so it never lands among the real ones.")
  process.exit(2)
}
mkdirSync(to, { recursive: true })

const env = { ...process.env }
// The public one, whatever this window was set to.
for (const k of ['TASOGARE_LOCAL', 'TASOGARE_ADDON', 'ELECTRON_RENDERER_URL']) delete env[k]
const run = (what, file, ...args) => {
  const from = Date.now()
  const r = spawnSync(process.execPath, ['--max-old-space-size=2048', join(root, file), ...args], { env, encoding: 'utf8', windowsHide: true, timeout: 280_000, maxBuffer: 1 << 26 })
  if (r.status !== 0) {
    console.error(`FAIL ${what}\n${(r.stdout ?? '').slice(-4000)}\n${(r.stderr ?? '').slice(-4000)}\n${r.error ?? ''}`)
    process.exit(1)
  }
  console.log(`${what}: ${((Date.now() - from) / 1000).toFixed(1)} s`)
}

// What is packed beside Tasogare's own code comes from these. While they are the same, so is it.
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const hash = createHash('sha256')
for (const f of ['package.json', 'package-lock.json', 'scripts/check-build.mjs', 'node_modules/.package-lock.json', 'node_modules/electron/dist/version', 'build/icon.ico', 'LICENSE', 'ADDITIONAL-TERMS.md', 'licenses/libraries.txt']) hash.update(`\0${f}\0`).update(readFileSync(f))
const packedFrom = hash.digest('hex')
const inside = join(to, `app-${packedFrom.slice(0, 12)}`)
const out = join(inside, 'out')
run('the code', 'node_modules/electron-vite/bin/electron-vite.js', 'build', '--outDir', out)

const asar = join(to, 'win-unpacked', 'resources', 'app.asar')
const mark = join(to, 'packed-from.txt')
const from = Date.now()
if (existsSync(asar) && existsSync(mark) && readFileSync(mark, 'utf8') === packedFrom) {
  await createPackageWithOptions(inside, join(to, 'app.asar'), { unpackDir: 'node_modules/better-sqlite3' })
  // Everything but Tasogare's own code is as electron-builder put it there.
  const rest = (file) => listPackage(file).map((f) => f.replace(/\\/g, '/')).filter((f) => !f.startsWith('/out/')).sort().join('\n')
  if (rest(asar) !== rest(join(to, 'app.asar'))) throw new Error('the packed app lost or gained something')
  renameSync(join(to, 'app.asar'), asar)
  console.log(`put in: ${((Date.now() - from) / 1000).toFixed(1)} s`)
} else {
  // Its own out folder in the place of the real one. (package.json is named so that a pattern is left
  // that says what goes in: with only "!" ones electron-builder would pack the whole project.)
  const files = [{ from: out, to: 'out' }, 'package.json', ...pkg.build.files.filter((f) => !f.startsWith('out/'))]
  if (files.length !== pkg.build.files.length + 1) throw new Error("package.json's list of files isn't what this script knows.")
  const config = { ...pkg.build, files, directories: { ...pkg.build.directories, output: to }, win: { ...pkg.build.win, target: ['dir'] }, publish: null }
  // As a file, since settings given directly are added to package.json's, with the real out folder.
  const settings = join(to, 'electron-builder.json')
  writeFileSync(settings, JSON.stringify(config, null, 2))
  writeFileSync(mark, '')
  run('packed', 'node_modules/electron-builder/cli.js', '--win', 'dir', '--publish', 'never', '--config', settings)
  extractAll(asar, inside)
  writeFileSync(mark, packedFrom)
}
