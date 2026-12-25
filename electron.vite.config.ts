import { existsSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { ownThousands, places } from './electron.vite.places'
import { words } from './electron.vite.words'

/**
 * Bundlers write module ids into the output (the worker import's source comment, for one), and an
 * id can hold the absolute path of the folder the app was built in. Nobody's local paths belong in
 * a published build, so every chunk has the project folder replaced with ".".
 */
function scrubLocalPaths(): Plugin {
  const root = resolve('.')
  const forms = [root, root.replace(/\\/g, '/'), root.replace(/\\/g, '\\\\')]
  return {
    name: 'twilight-scrub-local-paths',
    enforce: 'post',
    renderChunk(code) {
      let out = code
      for (const form of forms) out = out.split(form).join('.')
      return out === code ? null : { code: out, map: null }
    }
  }
}

/**
 * Clears a build's folder before it is written, or files from older builds would be packed too.
 * Vite's own clearing does nothing, and says nothing, when the path has Japanese in it: rmSync in
 * Node 24.7 fails silently there (Electron's own Node doesn't, so the app can use it).
 */
function clearFirst(): Plugin {
  const clear = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, e.name)
      if (!e.isDirectory()) unlinkSync(path)
      else {
        clear(path)
        rmdirSync(path)
      }
    }
  }
  let out = ''
  return {
    name: 'twilight-clear-first',
    apply: 'build',
    configResolved(config) {
      // A worker is built with the same plugins, into the same folder.
      if (!config.isWorker) out = resolve(config.root, config.build.outDir)
    },
    buildStart() {
      if (out && existsSync(out)) clear(out)
      out = ''
    }
  }
}

// The owner's own copy, which may use a Claude plan (src/main/edition.ts). Anything else is the public one.
const local = process.env.TASOGARE_LOCAL === '1'
// The same copy made as an add-on for an installed public Tasogare (scripts/addon.cjs): it lives in
// that install, so it follows the public releases.
const addon = local && process.env.TASOGARE_ADDON === '1'

export default defineConfig({
  // Minified: less for the app to read and compile at every start.
  main: {
    define: { __TASOGARE_LOCAL__: JSON.stringify(local), __TASOGARE_ADDON__: JSON.stringify(addon) },
    resolve: { alias: { '@shared': resolve('src/shared') } },
    plugins: [clearFirst(), places(), words(), scrubLocalPaths()],
    build: { minify: true }
  },
  preload: {
    resolve: { alias: { '@shared': resolve('src/shared') } },
    plugins: [clearFirst(), scrubLocalPaths()],
    build: { minify: true }
  },
  renderer: {
    build: { minify: true },
    resolve: {
      alias: {
        '@': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [clearFirst(), react(), scrubLocalPaths(), ownThousands()]
  }
})
