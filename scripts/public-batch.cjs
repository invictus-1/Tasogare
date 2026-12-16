// Local build receipt only. The existing signature checks are still required.
const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')

function batch(dir, version, record = false) {
  if (process.env.TASOGARE_LOCAL === '1' || process.env.TASOGARE_ADDON === '1') throw Error('Only the public version can be released.')
  const app = readFileSync(join(dir, 'win-unpacked', 'resources', 'app.asar'))
  if (!app.includes('tasogare-edition:github') || app.includes('tasogare-edition:local')) throw Error('This is not a public build.')
  const digest = data => createHash('sha256').update(data).digest('hex')
  const setup = digest(readFileSync(join(dir, `Tasogare-Setup-${version}.exe`)))
  const portable = digest(readFileSync(join(dir, `Tasogare-${version}-x64.zip`)))
  const receipt = JSON.stringify({ version, setup, portable, app: digest(app) })
  const file = join(dir, 'public-' + digest(receipt) + '.json')
  if (record && !existsSync(file)) writeFileSync(file, receipt, { flag: 'wx' })
  if (!existsSync(file) || readFileSync(file, 'utf8') !== receipt) throw Error('These files did not come from the same public build. Run npm run dist again.')
}

module.exports = { batch }
