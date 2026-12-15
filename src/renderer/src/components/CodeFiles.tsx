import { useEffect, useState, type ReactNode } from 'react'
import type { CodeFile } from '@shared/code'
import type { Attachment } from '@shared/types'
import { formatBytes } from '@shared/attachments'
import { useCode } from '../codeStore'
import { draftFiles, setDraftFiles } from '../sessionDrafts'
import { useStore } from '../store'
import { AttachChips, fileToAttachment } from './Composer'
import { tokens } from './EngineControls'
import { CloseIcon, DocIcon, FolderIcon, FolderPlusIcon, ImageIcon, PaperclipIcon } from './Icons'

// What goes with a message in the Code tab and Story mode: files, for the next one, and the
// folders a coding session can work in besides its own.

/** What's attached for each session and not sent yet; it outlives the page. */
const drafts = new Map<string, Attachment[]>()

const complain = (err: unknown): void => useStore.getState().setError((err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))

export interface Attached {
  files: Attachment[]
  set(files: Attachment[]): void
  add(files: File[]): Promise<void>
  pick(): Promise<void>
  /** Files of a message that is back in the box. */
  restore(files: CodeFile[]): Promise<void>
}

export function useAttached(id: string): Attached {
  const [, redraw] = useState(0)
  const set = (files: Attachment[]): void => {
    drafts.set(id, files)
    redraw((n) => n + 1)
    // Copied as they are attached, so they are still here after a restart. One that can't be kept leaves
    // the last list that was, so the others come back, and the reason is said.
    const now = (names: CodeFile[]): void => {
      if (drafts.get(id) === files) setDraftFiles(id, names)
    }
    void window.twilight.keepCodeDraft(id, files).then(now, (err: unknown) => {
      if (drafts.get(id) === files) complain(err)
    })
  }
  const more = (files: Attachment[]): void => set([...(drafts.get(id) ?? []), ...files])
  // Those from before Tasogare was closed.
  useEffect(() => {
    const names = draftFiles(id)
    if (drafts.has(id) || !names.length) return
    drafts.set(id, [])
    void window.twilight.codeFiles(id, names, true).then((files) => set([...files, ...(drafts.get(id) ?? [])]), () => drafts.delete(id))
  }, [id])
  return {
    files: drafts.get(id) ?? [],
    set,
    async add(files) {
      // One that can't be attached doesn't keep the others out.
      for (const file of files) await fileToAttachment(file).then((a) => more([a]), complain)
    },
    pick: () => window.twilight.pickAttachments().then(more, complain),
    restore: (files) => (files.length ? window.twilight.codeFiles(id, files).then(set, complain) : Promise.resolve())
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
