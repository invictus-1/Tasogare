import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { FILES } from './src/main/sourceFiles'

// The problem log (src/main/problems.ts) names a place in Tasogare's source by two whole numbers, a
// file's and a line's, and nothing else. These put them there: the built app has no source in it, and
// its own lines are thousands of letters long.

/** A file's number times this, plus the line, as problems.ts reads it. */
const PER_FILE = 1_000_000
const MAIN = resolve('src/main')
const SHARED = resolve('src/shared')

/** A source file's name as FILES has it, or null for anything that isn't Tasogare's. */
function nameOf(path: string): string | null {
  const within = (dir: string): string | null => {
    const rel = relative(dir, path).replace(/\\/g, '/')
    return rel && !rel.startsWith('..') && !/^[a-z]:/i.test(rel) ? rel : null
  }
  const shared = within(SHARED)
  return within(MAIN) ?? (shared && `shared/${shared}`)
}

/** The list in sourceFiles.ts holds every source file, or an entry would lose its place without anyone noticing. */
export function checkFiles(): void {
  const found: string[] = []
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name)
      if (e.isDirectory()) walk(path)
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) found.push(nameOf(path)!)
    }
  }
  walk(MAIN)
  walk(SHARED)
  const missing = found.filter((f) => !FILES.includes(f))
  const extra = FILES.filter((f) => !found.includes(f))
  if (missing.length || extra.length) throw new Error(`FILES in src/main/sourceFiles.ts isn't right. Missing: ${missing.join(', ') || 'none'}. Not there any more: ${extra.join(', ') || 'none'}.`)
}

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
/** The numbers in one mark of a source map. */
function numbers(mark: string): number[] {
  const out: number[] = []
  let value = 0
  let shift = 0
  for (const c of mark) {
    const digit = DIGITS.indexOf(c)
    value += (digit & 31) * 2 ** shift
    shift += 5
    if (digit & 32) continue
    out.push(value % 2 ? -Math.floor(value / 2) : value / 2)
    value = 0
    shift = 0
  }
  return out
}

/**
 * For the main process: `__HERE__` becomes the place it is written, and places.json tells which
 * source line each part of the built files came from, for crashes. It holds only numbers.
 */
export function places(): Plugin {
  return {
    name: 'tasogare-places',
    enforce: 'pre',
    apply: 'build',
    config: () => ({ build: { sourcemap: 'hidden' } }),
    buildStart: checkFiles,
    transform(code, id) {
      const name = nameOf(id.split('?')[0])
      if (!name || !code.includes('__HERE__')) return null
      const file = FILES.indexOf(name)
      let line = 1
      let from = 0
      const out = code.replace(/__HERE__/g, (_m, at: number) => {
        line += code.slice(from, at).split('\n').length - 1
        from = at
        return String(file * PER_FILE + line)
      })
      return { code: out, map: null }
    },
    generateBundle(options, bundle) {
      const dir = options.dir ?? resolve('out/main')
      const table: Record<string, number[][]> = {}
      for (const [file, item] of Object.entries(bundle)) {
        if (item.type !== 'chunk' || !item.map) continue
        const files = item.map.sources.map((s) => (s ? FILES.indexOf(nameOf(resolve(dir, dirname(file), s)) ?? '') : -1))
        let source = 0
        let line = 0
        table[file] = item.map.mappings.split(';').map((marks) => {
          let column = 0
          let last = -1
          const out: number[] = []
          for (const mark of marks ? marks.split(',') : []) {
            const n = numbers(mark)
            column += n[0]
            if (n.length > 1) {
              source += n[1]
              line += n[2]
            }
            const at = n.length > 1 && files[source] >= 0 ? files[source] * PER_FILE + line + 1 : -1
            if (at !== last) out.push(column, at)
            last = at
          }
          return out
        })
        // The map itself names every folder it came from, and stays out of the app.
        item.map = null
      }
      for (const file of Object.keys(bundle)) if (file.endsWith('.map')) delete bundle[file]
      if (Object.keys(table).length) this.emitFile({ type: 'asset', fileName: 'places.json', source: JSON.stringify(table) })
    }
  }
}

/**
 * For the window: each built file begins at a thousand lines of its own, so a line number alone says
 * which file an error was in. (The page hands over a line and a column, and no names.)
 */
export function ownThousands(): Plugin {
  return {
    name: 'tasogare-own-thousands',
    enforce: 'post',
    apply: 'build',
    // Once they are written: the bundler still changes some of them after its last step for plugins.
    writeBundle(options, bundle) {
      const files = Object.values(bundle).filter((b) => b.type === 'chunk').map((b) => join(options.dir!, b.fileName))
      files.sort().forEach((f, i) => writeFileSync(f, '\n'.repeat(1000 * i) + readFileSync(f, 'utf8')))
    }
  }
}
