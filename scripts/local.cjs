// Builds the owner's own copy, Tasogare Local (src/main/edition.ts): release-local/Tasogare-Local-Setup-<version>.exe.
// It is for this PC only and is never published. It has a name, a folder and a place in Windows'
// list of apps of its own, so it sits beside the Tasogare from GitHub, and it uses the same data
// folder, so only one of the two is open at a time. It is built apart from out/ and release/, so
// those only ever hold the public version.
//
//   npm run dist:local

const { execFileSync } = require('node:child_process')
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { build, Platform } = require('electron-builder')

const root = join(__dirname, '..')
process.chdir(root)
const pkg = require('../package.json')
const OUT = 'out-local'

execFileSync(process.execPath, [join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build', '--outDir', OUT], { stdio: 'inherit', env: { ...process.env, TASOGARE_LOCAL: '1' } })

const { include, installerSidebar, uninstallerSidebar, installerHeader, ...nsis } = pkg.build.nsis
const setup = `Tasogare-Local-Setup-${pkg.version}.exe`
const config = {
  ...pkg.build,
  appId: 'app.twilight.local',
  productName: 'Tasogare Local',
  extraMetadata: { name: 'tasogare-local', productName: 'Tasogare Local', main: `${OUT}/main/index.js` },
  directories: { ...pkg.build.directories, output: 'release-local' },
  files: pkg.build.files.map((f) => f.replace(/^out\//, `${OUT}/`)),
  win: { ...pkg.build.win, target: ['nsis'] },
  // The plain installer: the animated one, and its uninstaller, are the public version's.
  nsis: { ...nsis, oneClick: true, allowToChangeInstallationDirectory: undefined, include: 'build/local.nsh', shortcutName: 'Tasogare Local', artifactName: setup },
  publish: null
}
// As a file, since settings given directly are added to package.json's, the public app's files too.
const settings = join(root, 'release-local', 'electron-builder.json')
mkdirSync(join(root, 'release-local'), { recursive: true })
writeFileSync(settings, JSON.stringify(config, null, 2))

build({ targets: Platform.WINDOWS.createTarget(['nsis']), publish: 'never', config: settings }).then(() => {
  const app = readFileSync(join(root, 'release-local', 'win-unpacked', 'resources', 'app.asar'), 'latin1')
  if (!app.includes('tasogare-edition:local') || app.includes('tasogare-edition:github')) throw new Error("the build isn't the owner's own copy.")
  if (!existsSync(join(root, 'release-local', setup))) throw new Error(`release-local/${setup} wasn't made.`)
  console.log(`local: built release-local/${setup}`)
}).catch((err) => {
  console.error(`local: ${err instanceof Error ? err.message : err}`)
  process.exit(1)
})
