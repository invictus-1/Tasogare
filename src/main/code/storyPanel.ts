import { readdirSync, watch } from 'node:fs'
import { docSections, findSections, pathOf, sealedFile, type StoryContext, type StoryDoc, type StoryPanel, NOW, type StoryTab } from '@shared/story'
import { storySettings, textAt } from './storyFolder'
import * as ws from './workspace'
import { key } from '@shared/words'

// The panel beside a story: your own documents, read straight from the folder, and what the
// conversation holds. No model is asked for any of it, and the secret notes are never shown.

const MAX_SHOWN = 400_000

const hidden = (rel: string): boolean => sealedFile(rel) || rel.split('/').some((p) => p.startsWith('.') || p === 'node_modules')

/** The documents a tab can show. */
export function panelFiles(folder: string): string[] {
  const out: string[] = []
  const walk = (rel: string): void => {
    let entries
    try {
      entries = readdirSync(ws.inside(folder, rel || '.'), { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries.sort((a, b) => Number(a.isDirectory()) - Number(b.isDirectory()) || a.name.localeCompare(b.name, 'en', { numeric: true }))) {
      const path = rel ? `${rel}/${e.name}` : e.name
      if (out.length >= 2000 || e.isSymbolicLink() || hidden(path)) continue
      // Copies of older texts would bury the ones in use.
      if (e.isDirectory()) void (/^backups$/i.test(path) || walk(path))
      else if (/\.(md|txt)$/i.test(e.name)) out.push(path)
    }
  }
  walk('')
  return out
}

/**
 * Status, Roster and Active Arc, with the files they are most likely in. A tab without one asks you for it.
 * Their names are kept with the tabs and looked for by storyReady.ts, so the page puts them into your language.
 */
function firstTabs(files: string[], arc?: string): StoryTab[] {
  const named = (x: RegExp): string => files.find((f) => /^state\//i.test(f) && x.test(f.split('/').pop()!)) ?? files.find((f) => !/^chapters\//i.test(f) && x.test(f.split('/').pop()!)) ?? ''
  return [
    { name: key('Status'), path: named(/status/i) || (files.find((f) => f.toLowerCase() === NOW) ?? '') },
    { name: key('Roster'), path: files.find((f) => /^roster\.(md|txt)$/i.test(f)) ?? named(/roster/i) },
    { name: key('Active Arc'), path: arc || named(/(^|[^a-z])arcs?([^a-z]|$)/i) }
  ]
}

export function storyPanel(folder: string): StoryPanel {
  const files = panelFiles(folder)
  return { tabs: storySettings(folder).tabs ?? firstTabs(files, storySettings(folder).arc?.path), files }
}

/** A document for the panel, or one part of it. Never a secret note, whatever name is asked for. */
export function panelDoc(folder: string, path: string, section?: string): StoryDoc {
  const none: StoryDoc = { text: null, parts: [], cut: false }
  let settled: string
  try {
    settled = ws.shown(folder, ws.inside(folder, path)).replace(/\\/g, '/')
  } catch {
    return none
  }
  if (hidden(settled) || !/\.(md|txt)$/i.test(settled)) return none
  const whole = textAt(folder, settled)
  if (whole === null) return none
  const all = docSections(whole)
  const text = section ? findSections(all, section).map((s) => s.text).join('\n\n') : whole
  return { text: section && !text ? null : text.slice(0, MAX_SHOWN), parts: [...new Set(all.map(pathOf))].slice(0, 500), cut: text.length > MAX_SHOWN }
}

const FRAME = /<(writing_guide|workflow|index|story_document) file="([^"]*)">\n[\s\S]*?\n<\/\1>/g

/** What is in front of the model all the time, piece by piece, as it was really sent. */
export function contextParts(system: string, tools: number): StoryContext['parts'] {
  const parts: StoryContext['parts'] = []
  let framed = 0
  for (const m of system.matchAll(FRAME)) {
    framed += m[0].length
    parts.push({ name: m[2], characters: m[0].length })
  }
  return [...parts, { name: '', characters: system.length - framed + tools }]
}

/** Says when something in the folder changes, a moment after the last change. Returns how to stop. */
export function watchFolder(folder: string, changed: () => void): () => void {
  let timer: NodeJS.Timeout | null = null
  const stop = (): void => {
    if (timer) clearTimeout(timer)
    watcher?.close()
  }
  let watcher: ReturnType<typeof watch> | null = null
  try {
    watcher = watch(ws.real(folder), { recursive: true, persistent: false }, () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(changed, 200)
    })
    // The folder was taken away; the panel still reads it again when you come back to the window.
    watcher.on('error', stop)
  } catch {
    // It can't be watched (some network drives).
  }
  return stop
}
