// Publishes the built installers as a GitHub release of this repository, where Tasogare's
// updater finds them. Run `npm run dist` first. The release notes come from this version's
// section of CHANGELOG.md, and the release is tagged on the current commit.
//
//   npm run release            publish release/ for the version in package.json
//   npm run release -- --dry   show what would be published

const { execFileSync } = require('node:child_process')
const { createHash, createPublicKey, verify } = require('node:crypto')
const { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync, mkdtempSync } = require('node:fs')
const { join } = require('node:path')
const { homedir, tmpdir } = require('node:os')

const REPO = 'invictus-1/Tasogare'
const root = join(__dirname, '..')
const dry = process.argv.includes('--dry')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const tag = `v${version}`

// Commands run with stdio 'inherit' print straight to the terminal and return nothing.
const run = (cmd, args, opts = {}) => (execFileSync(cmd, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts }) ?? '').trim()
const fail = (msg) => {
  console.error(`release: ${msg}`)
  process.exit(1)
}

// The animated installer (installer/build.cjs) and the portable zip; latest.yml carries the installer's hash.
// Copies from before 1.6 look for an installer named Twilight-Setup-<version>.exe, so the installer
// goes up under that name too (the same file, so latest.yml's checksum holds for both).
const installer = join(root, 'release', `Tasogare-Setup-${version}.exe`)
if (!existsSync(installer)) fail(`missing ${installer}; run npm run dist first.`)
require('./public-batch.cjs').batch(join(root, 'release'), version)
const legacy = join(root, 'release', `Twilight-Setup-${version}.exe`)
if (!existsSync(legacy)) copyFileSync(installer, legacy, require('node:fs').constants.COPYFILE_EXCL)
if (!readFileSync(legacy).equals(readFileSync(installer))) fail('The legacy setup differs from the public setup. Preserve it separately and try again.')
// Both are signed with the suite's key after the build: the updater checks latest.yml.sig, and the
// suite's hub checks the installer's.
const files = [`Tasogare-Setup-${version}.exe`, `Tasogare-Setup-${version}.exe.sig`, 'latest.yml', 'latest.yml.sig', `Tasogare-${version}-x64.zip`, `Twilight-Setup-${version}.exe`].map((f) =>
  join(root, 'release', f)
)
for (const f of files) if (!existsSync(f)) fail(`missing ${f}; run npm run dist first.`)
const yml = readFileSync(join(root, 'release', 'latest.yml'), 'utf8')
if (!yml.includes(`version: ${version}`)) fail(`release/latest.yml is for another version; run npm run dist again.`)
// The updater checks its download against this hash, so a latest.yml from another build would
// make every copy refuse the update.
if (!yml.includes(createHash('sha512').update(readFileSync(installer)).digest('base64'))) fail(`release/latest.yml doesn't match the installer; run npm run dist again.`)

const SUITE_KEY = Buffer.from(/SUITE_KEY = '([^']+)'/.exec(readFileSync(join(root, 'src', 'main', 'signature.ts'), 'utf8'))[1], 'base64')
for (const name of [`Tasogare-Setup-${version}.exe`, 'latest.yml']) {
  const sig = Buffer.from(Buffer.from(readFileSync(join(root, 'release', `${name}.sig`), 'utf8'), 'base64').toString('utf8').split(/\r?\n/)[1] ?? '', 'base64')
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), SUITE_KEY.subarray(10)]), format: 'der', type: 'spki' })
  const good = sig.length === 74 && verify(null, createHash('blake2b512').update(readFileSync(join(root, 'release', name))).digest(), key, sig.subarray(10))
  if (!good) fail(`release/${name}.sig isn't the suite's signature of this build; sign it again.`)
}

// Only the version without Claude plans is published (src/main/edition.ts).
const app = readFileSync(join(root, 'release', 'win-unpacked', 'resources', 'app.asar'), 'latin1')
if (!app.includes('tasogare-edition:github') || app.includes('tasogare-edition:local')) fail('release/ holds your own copy, with Claude plans; run npm run dist without TASOGARE_LOCAL.')

// The built app must not carry paths from this machine (a home folder holds the user's name).
const leaks = [homedir(), root].flatMap((p) => [p, p.replace(/\\/g, '/'), p.replace(/\\/g, '\\\\')])
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
for (const file of walk(join(root, 'out'))) {
  const text = readFileSync(file, 'utf8')
  if (leaks.some((p) => text.includes(p))) fail(`${file} contains a path from this machine; rebuild with npm run dist (the build scrubs them).`)
}

const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8')
const section = new RegExp(`^## ${version.replace(/\./g, '\\.')}\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))`, 'm').exec(changelog)
if (!section) fail(`CHANGELOG.md has no "## ${version}" section.`)
const notes = section[1].trim()

if (run('git', ['status', '--porcelain'])) fail('commit your changes first, so the tag matches what was built.')
let published = false
try {
  run('gh', ['release', 'view', tag, '--repo', REPO])
  published = true
} catch {}
if (published) fail(`${tag} is already published. Bump the version in package.json for a new release.`)

console.log(`Publishing Tasogare ${version} to ${REPO}:\n${files.map((f) => `  ${f}`).join('\n')}\n\n${notes}\n`)
if (dry) process.exit(0)

const notesFile = join(mkdtempSync(join(tmpdir(), 'twilight-release-')), 'notes.md')
writeFileSync(notesFile, notes)
if (!run('git', ['tag', '--list', tag])) run('git', ['tag', '-a', tag, '-m', `Tasogare ${version}`])
run('git', ['push', 'origin', tag], { stdio: 'inherit' })
run('gh', ['release', 'create', tag, '--repo', REPO, '--title', `Tasogare ${version}`, '--notes-file', notesFile, ...files], { stdio: 'inherit' })
console.log(`Done: https://github.com/${REPO}/releases/tag/${tag}`)
