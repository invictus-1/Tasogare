// Builds the owner's add-on: release-addon/Tasogare-Local-Extras-<version>.exe. It puts the owner's
// own copy of the app files (src/main/edition.ts) into an installed public Tasogare of the same
// version, so a Claude plan and the sign-ins OpenCode holds can be used there, with the same folder,
// data and themes. The public app has nothing to switch on: the add-on brings that code itself, and
// a Tasogare update puts the public version back until the add-on for it is run.
//
// For this PC only, never published, like Tasogare Local (scripts/local.cjs). It is built apart from
// out/ and release/, so those only ever hold the public version, and scripts/release.cjs refuses
// anything with the owner's edition in it.
//
//   npm run addon        (after a Tasogare update, run it again for the new version)

const { execFileSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeFileSync, writeSync } = require('node:fs')
const { homedir } = require('node:os')
const { join } = require('node:path')
const { build, Platform } = require('electron-builder')
const installer = require('../installer/build.cjs')

const root = join(__dirname, '..')
process.chdir(root)
const pkg = require('../package.json')
const { version } = pkg
const OUT = 'out-addon'
const RELEASE = join(root, 'release-addon')
const target = join(RELEASE, `Tasogare-Local-Extras-${version}.exe`)

const log = (msg) => console.log(`addon: ${msg}`)
const fail = (msg) => {
  console.error(`addon: ${msg}`)
  process.exit(1)
}

/** Every file under a folder, as paths from it, for checking what goes in. */
const filesIn = (dir, at = '') =>
  readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesIn(dir, join(at, e.name)) : [join(at, e.name)]))

/** NSIS as electron-builder keeps it on this PC: the one the public installer is made with. */
function makensis() {
  const cache = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'electron-builder', 'Cache', 'nsis')
  const found = existsSync(cache)
    ? readdirSync(cache)
        .filter((d) => /^nsis-\d/.test(d))
        .sort()
        .map((d) => join(cache, d, 'Bin', 'makensis.exe'))
        .find(existsSync)
    : null
  if (!found) fail("NSIS wasn't found. Build the public version once first (npm run dist), which fetches it.")
  return found
}

;(async () => {
  const bat = installer.vcvars()
  if (!bat) fail("Visual Studio's C++ tools weren't found; the add-on's window needs them, as the public installer does.")

  // 1. The owner's copy, made as the add-on: the same as Tasogare Local, but it follows the public
  //    releases, as it lives in the public install.
  log(`building the app files for Tasogare ${version}`)
  execFileSync(process.execPath, [join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build', '--outDir', OUT], {
    stdio: 'inherit',
    env: { ...process.env, TASOGARE_LOCAL: '1', TASOGARE_ADDON: '1' }
  })

  // 2. Packed by electron-builder as the public app is, with the public app's name, so Windows and
  //    Tasogare see the same app; only the folder of built files differs.
  const config = {
    ...pkg.build,
    extraMetadata: { main: `${OUT}/main/index.js` },
    directories: { ...pkg.build.directories, output: 'release-addon' },
    files: pkg.build.files.map((f) => f.replace(/^out\//, `${OUT}/`)),
    win: { ...pkg.build.win, target: ['dir'] },
    publish: null
  }
  mkdirSync(RELEASE, { recursive: true })
  const settings = join(RELEASE, 'electron-builder.json')
  writeFileSync(settings, JSON.stringify(config, null, 2))
  await build({ targets: Platform.WINDOWS.createTarget(['dir']), publish: 'never', config: settings })
  const resources = join(RELEASE, 'win-unpacked', 'resources')
  const asar = readFileSync(join(resources, 'app.asar'))

  // 3. It must be the owner's copy, and hold nothing from this machine.
  if (!asar.includes('tasogare-edition:local') || asar.includes('tasogare-edition:github')) fail("the app files aren't the owner's own copy.")
  const unpacked = join(resources, 'app.asar.unpacked')
  for (const p of [homedir(), root])
    for (const file of [join(resources, 'app.asar'), ...(existsSync(unpacked) ? filesIn(unpacked).map((f) => join(unpacked, f)) : [])]) {
      const bytes = readFileSync(file)
      if (bytes.includes(Buffer.from(p)) || bytes.includes(Buffer.from(p, 'utf16le'))) fail(`${file} holds a path from this machine (${p}).`)
    }

  // 4. The small NSIS program that puts them in place.
  const [major, minor, patch] = version.split('.').map(Number)
  const core = join(RELEASE, `addon-core-${version}.exe`)
  execFileSync(
    makensis(),
    ['-V2', `-DVERSION=${version}`, `-DMAJOR=${major}`, `-DMINOR=${minor}`, `-DPATCH=${patch}`, `-DFILES=${resources}`, `-DOUT=${core}`, join(root, 'installer', 'addon.nsi')],
    { stdio: 'inherit' }
  )

  // 5. Tasogare's setup window around it, told by its metadata that it carries the add-on.
  await installer.fetchWebView2()
  const stub = installer.compile(bat, join(RELEASE, '.build'), 'Tasogare Local extras', 'Tasogare-Local-Extras.exe')
  const bytes = statSync(join(resources, 'app.asar')).size + (existsSync(unpacked) ? filesIn(unpacked).reduce((n, f) => n + statSync(join(unpacked, f)).size, 0) : 0)
  const meta = Buffer.from(JSON.stringify({ version, installedBytes: bytes, addon: true }))
  const payload = readFileSync(core)
  const trailer = Buffer.alloc(48)
  trailer.write('TWILIGHT-SETUP-1', 0, 'latin1')
  trailer.writeBigUInt64LE(BigInt(stub.length), 16)
  trailer.writeBigUInt64LE(BigInt(payload.length), 24)
  trailer.writeBigUInt64LE(BigInt(stub.length + payload.length), 32)
  trailer.writeBigUInt64LE(BigInt(meta.length), 40)
  const out = openSync(target, 'w')
  for (const part of [stub, payload, meta, trailer]) writeSync(out, part)
  closeSync(out)
  log(`built ${target} (${(statSync(target).size / 1024 / 1024).toFixed(1)} MB, sha256 ${createHash('sha256').update(readFileSync(target)).digest('hex').slice(0, 16)}…)`)
})().catch((err) => fail(err instanceof Error ? err.message : String(err)))
