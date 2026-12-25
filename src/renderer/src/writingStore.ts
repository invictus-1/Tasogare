import { create } from 'zustand'
import { useStore } from './store'
import type { DocContent, DocContext, DocEntry } from '@shared/types'
import { t } from '@/words'

const api = window.twilight

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error'

interface WritingState {
  folder: string
  docs: DocEntry[]
  /** Subfolders of the writing folder, relative, empty ones included. */
  folders: string[]
  /** Folders the reader has collapsed in the sidebar (expanded by default). */
  collapsed: Set<string>
  open: DocContent | null
  /** The open document's writing-tool context. */
  context: DocContext | null
  status: SaveStatus
  words: number
  /** Accepted AI edits in the open document that can still be reverted. */
  editCount: number
  historyOpen: boolean
  error: string | null

  init(): Promise<void>
  refresh(): Promise<void>
  openDoc(path: string): Promise<void>
  /** Text to select once the editor shows this document (a search result). */
  reveal: { path: string; text: string; seq: number } | null
  revealIn(path: string, text: string): Promise<void>
  newDoc(folder?: string): Promise<void>
  newFolder(path: string): Promise<void>
  /** Creates a document holding `text` (e.g. a chat reply) and opens it. */
  fromText(name: string, text: string): Promise<void>
  moveDoc(path: string, folder: string): Promise<void>
  /** Renames a document or a folder. */
  rename(path: string, name: string, kind: 'doc' | 'folder'): Promise<void>
  /** Sends a document or a folder to the Recycle Bin. */
  remove(path: string, kind: 'doc' | 'folder'): Promise<void>
  toggleFolder(path: string): void
  chooseFolder(): Promise<void>
  saveContext(context: DocContext): Promise<void>
  toggleHistory(): void
  setEditCount(count: number): void
  setStatus(status: SaveStatus): void
  setWords(words: number): void
  markSaved(mtime: number, text: string): void
  /** Keeps trying to save a document that couldn't be written before you left it. */
  saveLater(path: string, text: string, base: DocBase): void
  /** Takes those words back for an editor opening the document again. */
  takeLate(path: string, folder: string): { text: string; base: DocBase } | null
  savedLate(path: string, folder: string): void
  /** Says that a version changed outside Tasogare was kept beside the document. */
  keptOther(name: string): void
}

type DocBase = { folder: string; mtime: number; text: string }
// Words that haven't reached their file, by folder and path.
const late = new Map<string, { path: string; text: string; base: DocBase }>()
const lateKey = (path: string, folder: string): string => `${folder}\n${path}`
let lateTimer = 0
/** Saves on their way to the file, by document. */
const saves = new Map<string, Promise<unknown>>()
/** Remembers a save until it's over, so removing the document can wait for it. */
export function saving<T>(path: string, save: Promise<T>): Promise<T> {
  const over = Promise.allSettled([saves.get(path), save])
  saves.set(path, over)
  void over.then(() => saves.get(path) === over && saves.delete(path))
  return save
}

const message = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export const useWriting = create<WritingState>((set, get) => ({
  folder: '',
  docs: [],
  folders: [],
  collapsed: new Set(),
  open: null,
  context: null,
  status: 'saved',
  words: 0,
  editCount: 0,
  historyOpen: false,
  error: null,
  reveal: null,

  async init() {
    set({ folder: await api.getWritingFolder() })
    await get().refresh()
  },

  async refresh() {
    try {
      const [docs, folders] = await Promise.all([api.listDocs(), api.listDocFolders()])
      set({ docs, folders, error: null })
    } catch (err) {
      set({ error: message(err) })
    }
  },

  async openDoc(path) {
    if (get().open?.path === path) return
    try {
      const [open, context] = await Promise.all([api.readDoc(path), api.getDocContext(path)])
      set({ open, context, status: 'saved', error: null })
    } catch (err) {
      set({ error: message(err) })
    }
  },

  async revealIn(path, text) {
    await get().openDoc(path)
    set({ reveal: { path, text, seq: (get().reveal?.seq ?? 0) + 1 } })
  },

  async saveContext(context) {
    const open = get().open
    if (!open) return
    set({ context })
    try {
      await api.setDocContext(open.path, context)
    } catch (err) {
      set({ error: message(err) })
    }
  },

  toggleHistory: () => set({ historyOpen: !get().historyOpen }),
  setEditCount: (editCount) => set({ editCount }),

  async newDoc(folder = '') {
    try {
      const entry = await api.createDoc('Untitled', folder)
      if (folder) get().collapsed.delete(folder)
      await get().refresh()
      await get().openDoc(entry.path)
    } catch (err) {
      set({ error: message(err) })
    }
  },

  async fromText(name, text) {
    try {
      const entry = await api.createDoc(name)
      await api.writeDoc(entry.path, text)
      await get().refresh()
      set({ open: null })
      await get().openDoc(entry.path)
    } catch (err) {
      set({ error: message(err) })
    }
  },

  async newFolder(path) {
    try {
      await api.createDocFolder(path)
      await get().refresh()
    } catch (err) {
      set({ error: message(err) })
    }
  },

  async moveDoc(path, folder) {
    const { open, status } = get()
    // The editor saves to the open path; moving mid-save could leave a copy behind.
    if (open?.path === path && status !== 'saved') {
      set({ error: t('Still saving this document. Try the move again in a moment.') })
      return
    }
    try {
      const from = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
      const moved = await api.moveDoc(path, folder)
      if (open?.path === path) set({ open: { ...open, path: moved } })
      await get().refresh()
      useStore.getState().offerUndo(t('Moved to {place}', { place: folder || t('Documents') }), () => get().moveDoc(moved, from))
    } catch (err) {
      set({ error: message(err) })
    }
  },

  async rename(path, name, kind) {
    const { open, status } = get()
    const inside = !!open && (open.path === path || open.path.startsWith(`${path}/`))
    // The editor saves to the open path; renaming mid-save could leave a copy behind.
    if (inside && status !== 'saved') return set({ error: t('Still saving. Try again in a moment.') })
    try {
      const renamed = kind === 'doc' ? await api.renameDoc(path, name) : await api.renameDocFolder(path, name)
      const oldName = (path.split('/').pop() ?? path).replace(/\.md$/i, '')
      useStore.getState().offerUndo(t('Renamed to {name}', { name }), () => get().rename(renamed, oldName, kind))
      if (inside && open) set({ open: { ...open, path: renamed + open.path.slice(path.length) } })
      if (kind === 'folder' && get().collapsed.has(path)) {
        const collapsed = new Set(get().collapsed)
        collapsed.delete(path)
        collapsed.add(renamed)
        set({ collapsed })
      }
      await get().refresh()
    } catch (err) {
      set({ error: message(err) })
    }
  },

  async remove(path, kind) {
    const { open } = get()
    const within = (doc: string): boolean => doc === path || doc.startsWith(`${path}/`)
    const inside = !!open && within(open.path)
    try {
      if (inside) set({ open: null, context: null })
      // Its last words are saved first: a save that came after would make the file again.
      await new Promise((r) => setTimeout(r))
      await Promise.all([...saves].filter(([doc]) => within(doc)).map(([, save]) => save))
      await api.trashDocPath(path, kind)
      for (const [key, d] of late) if (within(d.path)) late.delete(key)
      await get().refresh()
    } catch (err) {
      set({ error: message(err) })
    }
  },

  toggleFolder(path) {
    const collapsed = new Set(get().collapsed)
    if (collapsed.has(path)) collapsed.delete(path)
    else collapsed.add(path)
    set({ collapsed })
  },

  async chooseFolder() {
    const folder = await api.chooseWritingFolder()
    if (!folder) return
    set({ folder, open: null })
    await get().refresh()
  },

  setStatus: (status) => set({ status }),
  setWords: (words) => set({ words }),
  markSaved(mtime, text) {
    const open = get().open
    if (open) set({ open: { ...open, mtime, text }, status: 'saved' })
  },

  saveLater(path, text, base) {
    late.set(lateKey(path, base.folder), { path, text, base })
    set({ error: t("“{path}” couldn't be saved. Your words are kept, and Tasogare keeps trying.", { path: path.split('/').pop() ?? '' }) })
    window.clearTimeout(lateTimer)
    lateTimer = window.setTimeout(async () => {
      for (const [key, d] of [...late]) {
        try {
          const { kept } = await api.writeDoc(d.path, d.text, d.base)
          if (late.get(key) === d) late.delete(key)
          if (kept) get().keptOther(kept)
          else if (!late.size) set({ error: null })
        } catch {
          // Still can't be written: the next round tries again.
          if (late.get(key) === d) get().saveLater(d.path, d.text, d.base)
        }
      }
    }, 5000)
  },
  takeLate(path, folder) {
    const key = lateKey(path, folder)
    const found = late.get(key) ?? null
    late.delete(key)
    return found
  },
  savedLate: (path, folder) => void late.delete(lateKey(path, folder)),
  keptOther(name) {
    useStore.getState().setError(t('This document was also changed outside Tasogare. That version is kept as “{name}”.', { name }))
    void get().refresh()
  }
}))
