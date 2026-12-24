import { useEffect, useState, type ReactNode } from 'react'
import type { CodeFile } from '@shared/code'
import type { Attachment } from '@shared/types'
import { formatBytes } from '@shared/attachments'
import { useCode } from '../codeStore'
import { draftFiles, onDrafts, setDraftFiles } from '../sessionDrafts'
import { useStore } from '../store'
import { AttachChips, fileToAttachment } from './Composer'
import { tokens } from './EngineControls'
import { CloseIcon, DocIcon, FolderIcon, FolderPlusIcon, ImageIcon, PaperclipIcon } from './Icons'

// What goes with a message in the Code tab and Story mode: files, for the next one, and the
// folders a coding session can work in besides its own.

/** What's attached for each session and not sent yet; it outlives the page. */
const drafts = new Map<string, Attachment[]>()
const draftWarnings = new Map<string, string>()
const saved = new WeakMap<Attachment, { id: string; copy: CodeFile }>()
const status = new Map<string, { busy: boolean; failed: string[] }>()

const complain = (err: unknown): void => useStore.getState().setError((err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))

export interface Attached {
  failed: string[]
  lastSaved: string[]
  retry(): void
  files: Attachment[]
  set(files: Attachment[]): void
  add(files: File[]): Promise<void>
  pick(): Promise<void>
  /** Files of a message that is back in the box; what was attached since stays. */
  restore(files: CodeFile[]): Promise<void>
  /** The same for a message that was refused. */
  back(files: Attachment[]): void
}

export function useAttached(id: string): Attached {
  const [, redraw] = useState(0)
  const set = (files: Attachment[]): void => {
    drafts.set(id, files)
    const state = { busy: true, failed: [] as string[] }
    status.set(id, state)
    redraw(n => n + 1)
    const pending = files.map(file => {
      const old = saved.get(file)
      return old?.id === id ? { saved: old.copy } : { file }
    })
    const failed = (err: unknown): void => {
      if (status.get(id) !== state) return
      state.busy = false
      if (!state.failed.length) state.failed = files.map(f => f.name)
      if (!state.failed.length) state.failed.push('Attachment list')
      redraw(n => n + 1)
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
          why ||= copy?.error ?? 'The attachment could not be saved.'
        }
      })
      if (why) return failed(new Error(why))
      if (!setDraftFiles(id, names)) return failed(new Error('The draft list could not be saved. Check the storage space.'))
      state.busy = false
      const warning = draftWarnings.get(id)
      if (warning && useStore.getState().error === warning) useStore.getState().setError(null)
      draftWarnings.delete(id)
      redraw(n => n + 1)
      void window.twilight.confirmCodeDraft(id, result.token).catch(complain)
    }).catch(failed)
  }
  const more = (files: Attachment[]): void => set([...(drafts.get(id) ?? []), ...files])
  const back = (files: Attachment[]): void => {
    if (files.length) set([...files, ...(drafts.get(id) ?? [])])
  }
  useEffect(() => onDrafts(() => redraw(n => n + 1)), [])
  // Those from before Tasogare was closed.
  useEffect(() => {
    const names = draftFiles(id)
    if (drafts.has(id) || !names.length) return
    drafts.set(id, [])
    void window.twilight.codeFiles(id, names, true).then(files => {
      if (files.length !== names.length) {
        drafts.set(id, [...files, ...(drafts.get(id) ?? [])])
        redraw(n => n + 1)
        complain(new Error('Some draft copies are missing. Check your attachments before sending.'))
        return
      }
      set([...files, ...(drafts.get(id) ?? [])])
    }, complain)
  }, [id])
  return {
    files: drafts.get(id) ?? [],
    failed: status.get(id)?.failed ?? [],
    lastSaved: draftFiles(id).map(f => f.name),
    retry: () => { if (!status.get(id)?.busy) set([...(drafts.get(id) ?? [])]) },
    set,
    async add(files) {
      // One that can't be attached doesn't keep the others out.
      for (const file of files) await fileToAttachment(file).then((a) => more([a]), complain)
    },
    pick: () => window.twilight.pickAttachments().then(more, complain),
    restore: (files) => (files.length ? window.twilight.codeFiles(id, files).then(back, complain) : Promise.resolve()),
    back
  }
}

/** The message box: takes files dropped or pasted into it, and shows what goes with the message. */
export function CodeBox({ attached, folders, busy, children }: { attached: Attached; /** Those added to a coding session; none for a story, which keeps to its own. */ folders?: string[]; busy: boolean; children: ReactNode }) {
  const [dragging, setDragging] = useState(false)
  return (
    <div
      className={`tw-composer ${dragging ? 'tw-composer-drop' : ''}`}
      onDragOver={(e) => {
        if (![...e.dataTransfer.types].includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDragging(true)
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setDragging(false)}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return
        e.preventDefault()
        setDragging(false)
        const files: File[] = []
        const dropped: File[] = []
        for (const item of [...e.dataTransfer.items]) {
          const file = item.kind === 'file' ? item.getAsFile() : null
          if (file) (item.webkitGetAsEntry()?.isDirectory ? dropped : files).push(file)
        }
        void attached.add(files)
        if (!dropped.length) return
        if (!folders) return complain(new Error('A story keeps to its own folder. Attach files from elsewhere instead.'))
        void dropped.reduce((before, folder) => before.then(() => useCode.getState().addFolder(folder)), Promise.resolve())
      }}
      onPaste={(e) => {
        const files = [...e.clipboardData.files]
        if (!files.length) return
        e.preventDefault()
        void attached.add(files)
      }}
    >
      {dragging && <div className="drop-hint">{folders ? 'Drop files to attach them, or a folder to add it to the session' : 'Drop to attach: text, images and PDFs'}</div>}
      {!!folders?.length && (
        <div className="tw-attach code-folders" role="group" aria-label="Added folders">
          {folders.map((f) => (
            <span key={f} className="tw-badge attach-chip" title={`The agent can work in ${f} too, with the same approvals`}>
              <FolderIcon size={13} />
              <span>{f.split(/[\\/]/).filter(Boolean).pop()}</span>
              <button className="attach-remove" aria-label={`Take the folder ${f} off this session`} title="Take it off this session; nothing in it is deleted" disabled={busy} onClick={() => void useCode.getState().removeFolder(f)}>
                <CloseIcon size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      {!!attached.failed.length && (
        <div className="attachment-retry" role="status">
          <div>Not saved · {attached.failed.join(', ')}</div>
          <details><summary>Last saved · {attached.lastSaved.length}</summary>{attached.lastSaved.join(', ') || 'No attachments saved yet.'}</details>
          <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={busy} onClick={attached.retry}>Retry failed attachments</button>
        </div>
      )}
      <AttachChips files={attached.files} onRemove={(i) => attached.set(attached.files.filter((_, j) => j !== i))} />
      {children}
    </div>
  )
}

export function AttachButton({ attached }: { attached: Attached }) {
  return (
    <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label="Attach files" title="Attach files: text, images or PDFs (or drop them here, or paste a screenshot)" onClick={() => void attached.pick()}>
      <PaperclipIcon />
    </button>
  )
}

export function AddFolderButton({ busy }: { busy: boolean }) {
  return (
    <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label="Add a folder" title="Let the agent work in another folder too (or drop one here)" disabled={busy} onClick={() => void useCode.getState().addFolder()}>
      <FolderPlusIcon />
    </button>
  )
}

/** The files a message of yours went with. */
export function SentFiles({ files }: { files?: CodeFile[] }) {
  if (!files?.length) return null
  return (
    <div className="msg-attachments">
      {files.map((f, i) => (
        <span key={`${f.id}-${i}`} className="tw-badge attach-chip" title={f.kind === 'text' ? `${f.size.toLocaleString()} characters, sent in full` : f.kind === 'pdf' ? 'Sent as a PDF' : 'Sent as an image'}>
          {f.kind === 'image' ? <ImageIcon size={13} /> : f.kind === 'pdf' ? <DocIcon size={13} /> : <PaperclipIcon size={13} />}
          <span>{f.name}</span>
          <span className="attach-size">{f.kind === 'text' ? `~${tokens(Math.round(f.size / 4))}` : formatBytes(f.size)}</span>
        </span>
      ))}
    </div>
  )
}
