import { useEffect, useState } from 'react'
import type { CodeFile } from '@shared/code'
import type { Attachment } from '@shared/types'
import { attachmentKind, tooBig } from '@shared/attachments'
import { draftFiles, NEW_CHAT, nowIn, onChatBegun, onDrafts, setDraftFiles } from './sessionDrafts'
import { useStore } from './store'
import { t } from '@/words'

// The files that go with a message you haven't sent, in a chat, the Code tab or Story mode. Each box
// keeps its own; copies are held by the main process (keepDraft in attached.ts there), so they are
// there again after a restart.

/** A dropped or pasted file as an attachment: text read as text, images and PDFs as base64. */
export async function fileToAttachment(file: File): Promise<Attachment> {
  // A pasted screenshot arrives as "image.png"; give it a name worth keeping. In English: the model reads it.
  const name = file.name && file.name !== 'image.png' ? file.name : `Pasted image ${new Date().toLocaleTimeString().replace(/[:\s]/g, '-')}.png`
  const { kind, mediaType } = attachmentKind(name, file.type)
  const big = tooBig(kind, file.size, name)
  if (big) throw new Error(big)
  if (kind === 'text') {
    const text = await file.text()
    if (text.includes('\u0000')) throw new Error(t("{name} isn't a text file. Text, images (PNG, JPEG, GIF, WebP) and PDFs can be attached.", { name }))
    return { name, text }
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { name, text: '', kind, mediaType, data: btoa(binary) }
}

/** What's attached for each chat or session and not sent yet; it outlives the page. */
const drafts = new Map<string, Attachment[]>()
const draftWarnings = new Map<string, string>()
const saved = new WeakMap<Attachment, { id: string; copy: CodeFile }>()
const status = new Map<string, { busy: boolean; failed: string[] }>()

/** Says what went wrong with a file, as every other fault is said. */
export const complain = (err: unknown): void => useStore.getState().setError((err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))

export interface Attached {
  failed: string[]
  lastSaved: string[]
  retry(): void
  files: Attachment[]
  set(files: Attachment[]): void
  more(files: Attachment[]): void
  add(files: File[]): Promise<void>
  pick(): Promise<void>
  /** Files of a message that is back in the box; what was attached since stays. */
  restore(files: CodeFile[]): Promise<void>
  /** The same for a message that was refused. */
  back(files: Attachment[]): void
}

/** The message boxes on screen. */
const boxes = new Set<() => void>()
const redraw = (): void => boxes.forEach((b) => b())

/** Boxes whose files from before are still on their way: the list is written down again once they're here. */
const coming = new Set<string>()

function keep(id: string, files: Attachment[]): void {
  drafts.set(id, files)
  if (coming.has(id)) return redraw()
  const state = { busy: true, failed: [] as string[] }
  status.set(id, state)
  redraw()
  const pending = files.map(file => {
    const old = saved.get(file)
    return old?.id === id ? { saved: old.copy } : { file }
  })
  const failed = (err: unknown): void => {
    if (status.get(id) !== state) return
    state.busy = false
    if (!state.failed.length) state.failed = files.map(f => f.name)
    if (!state.failed.length) state.failed.push(t('Attachment list'))
    redraw()
    complain(err)
    draftWarnings.set(id, useStore.getState().error ?? '')
  }
  void window.twilight.keepCodeDraft(id, pending).then(result => {
    if (status.get(id) !== state) return
    const names: CodeFile[] = []
    let why = ''
    files.forEach((file, i) => {
      const copy = result.items[i]
      if (copy?.file) {
        saved.set(file, { id, copy: copy.file })
        names.push(copy.file)
      } else {
        saved.delete(file)
        state.failed.push(file.name)
        why ||= copy?.error ?? t('The attachment could not be saved.')
      }
    })
    if (why) return failed(new Error(why))
    if (!setDraftFiles(id, names)) return failed(new Error(t('The draft list could not be saved. Check the storage space.')))
    state.busy = false
    const warning = draftWarnings.get(id)
    if (warning && useStore.getState().error === warning) useStore.getState().setError(null)
    draftWarnings.delete(id)
    redraw()
    void window.twilight.confirmCodeDraft(id, result.token).catch(complain)
  }).catch(failed)
}

/** Files of a message not sent before Tasogare was closed. */
function fetchKept(id: string): void {
  const names = draftFiles(id)
  if (drafts.has(id) || !names.length) return
  drafts.set(id, [])
  coming.add(id)
  void window.twilight.codeFiles(id, names, true).then((files) => {
    coming.delete(id)
    const to = nowIn(id)
    const all = [...files, ...(drafts.get(to) ?? [])]
    if (files.length === names.length) {
      keep(to, all)
      if (to !== id) keep(id, [])
      return
    }
    drafts.set(to, all)
    redraw()
    complain(new Error(t('Some draft copies are missing. Check your attachments before sending.')))
  }, (err) => {
    coming.delete(id)
    complain(err)
  })
}

// Files attached with no chat open go into the chat that was made, as the words do.
onChatBegun((box) => {
  fetchKept(NEW_CHAT)
  const files = drafts.get(NEW_CHAT) ?? []
  if (!files.length) return
  keep(box, [...files, ...(drafts.get(box) ?? [])])
  keep(NEW_CHAT, [])
})

export function useAttached(id: string): Attached {
  const [, draw] = useState(0)
  const set = (files: Attachment[]): void => keep(nowIn(id), files)
  const there = (): Attachment[] => drafts.get(nowIn(id)) ?? []
  const more = (files: Attachment[]): void => set([...there(), ...files])
  const back = (files: Attachment[]): void => {
    if (files.length) set([...files, ...there()])
  }
  useEffect(() => {
    const mine = (): void => draw((n) => n + 1)
    boxes.add(mine)
    const off = onDrafts(mine)
    return () => {
      boxes.delete(mine)
      off()
    }
  }, [])
  useEffect(() => fetchKept(id), [id])
  return {
    files: drafts.get(id) ?? [],
    failed: status.get(id)?.failed ?? [],
    lastSaved: draftFiles(id).map(f => f.name),
    retry: () => { if (!status.get(id)?.busy) set([...(drafts.get(id) ?? [])]) },
    set,
    more,
    async add(files) {
      // One that can't be attached doesn't keep the others out.
      for (const file of files) await fileToAttachment(file).then((a) => more([a]), complain)
    },
    pick: () => window.twilight.pickAttachments().then(more, complain),
    restore: (files) => (files.length ? window.twilight.codeFiles(id, files).then(back, complain) : Promise.resolve()),
    back
  }
}
