// Writes licenses/libraries.txt: the licence texts of every library built into Tasogare.
// `npm run dist` runs it.

const { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const root = join(__dirname, '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))

// Tools that build the app, packages that only hold types, and the empty stand-ins (scripts/stand-ins) aren't in it.
const TOOLS = /^(@types\/|@vitejs\/|electron|typescript$|vite$|@babel\/runtime$|json-schema-to-ts$|ts-algebra$|node-addon-api$|prebuild-install$|bindings$|zod$|@modelcontextprotocol\/sdk$)/
const found = new Map()
const add = (name, from) => {
  if (TOOLS.test(name)) return
  const dir = [join(from, 'node_modules', name), join(root, 'node_modules', name)].find((d) => existsSync(join(d, 'package.json')))
  if (!dir) return
  const p = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  const key = `${name} ${p.version}`
  if (found.has(key)) return
  const texts = readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f)).map((f) => readFileSync(join(dir, f), 'utf8').trim())
  found.set(key, `${key}\nLicence: ${p.license ?? 'see below'}\n\n${texts.join('\n\n') || `(No licence file in the package. ${typeof p.author === 'string' ? p.author : (p.author?.name ?? '')})`}`)
  for (const d of Object.keys(p.dependencies ?? {})) add(d, dir)
}
for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) add(name, root)
found.set('SQLite', 'SQLite\nLicence: public domain (https://sqlite.org/copyright.html)')
const vendor = join(root, 'installer', '.vendor')
for (const d of existsSync(vendor) ? readdirSync(vendor) : []) if (existsSync(join(vendor, d, 'LICENSE.txt'))) found.set(d, `Microsoft ${d} (in the setup)\n\n${readFileSync(join(vendor, d, 'LICENSE.txt'), 'utf8').trim()}`)
mkdirSync(join(root, 'licenses'), { recursive: true })
writeFileSync(join(root, 'licenses', 'libraries.txt'), `Libraries built into Tasogare, with their licences.\n\n${[...found.keys()].sort().map((k) => found.get(k)).join(`\n\n${'-'.repeat(80)}\n\n`)}\n`.replace(/\r\n/g, '\n'))
console.log(`notices: ${found.size} libraries`)
