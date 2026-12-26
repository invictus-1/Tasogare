import { useState, type ReactNode } from 'react'
import type { CodeFile } from '@shared/code'
import { formatBytes } from '@shared/attachments'
import { useCode } from '../codeStore'
import { complain, type Attached } from '../attachedFiles'
import { AttachChips, NotKept } from './Composer'
import { tokens } from './EngineControls'
import { CloseIcon, DocIcon, FolderIcon, FolderPlusIcon, ImageIcon, PaperclipIcon } from './Icons'
import { AND, t, tn } from '@/words'

// What goes with a message in the Code tab and Story mode: files, for the next one, and the
// folders a coding session can work in besides its own.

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
        if (!folders) return complain(new Error(t('A story keeps to its own folder. Attach files from elsewhere instead.')))
        void dropped.reduce((before, folder) => before.then(() => useCode.getState().addFolder(folder)), Promise.resolve())
      }}
      onPaste={(e) => {
        const files = [...e.clipboardData.files]
        if (!files.length) return
        e.preventDefault()
        void attached.add(files)
      }}
    >
      {dragging && <div className="drop-hint">{folders ? t('Drop files to attach them, or a folder to add it to the session') : t('Drop to attach: text, images and PDFs')}</div>}
      {!!folders?.length && (
        <div className="tw-attach code-folders" role="group" aria-label={t('Added folders')}>
          {folders.map((f) => (
            <span key={f} className="tw-badge attach-chip" title={t('The agent can work in {folder} too, with the same approvals', { folder: f })}>
              <FolderIcon size={13} />
              <span>{f.split(/[\\/]/).filter(Boolean).pop()}</span>
              <button className="attach-remove" aria-label={t('Take the folder {folder} off this session', { folder: f })} title={t('Take it off this session; nothing in it is deleted')} disabled={busy} onClick={() => void useCode.getState().removeFolder(f)}>
                <CloseIcon size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <NotKept attached={attached} busy={busy} />
      <AttachChips files={attached.files} onRemove={(i) => attached.set(attached.files.filter((_, j) => j !== i))} />
      {children}
    </div>
  )
}

export function AttachButton({ attached }: { attached: Attached }) {
  return (
    <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Attach files')} title={t('Attach files: text, images or PDFs (or drop them here, or paste a screenshot)')} onClick={() => void attached.pick()}>
      <PaperclipIcon />
    </button>
  )
}

export function AddFolderButton({ busy }: { busy: boolean }) {
  return (
    <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Add a folder')} title={t('Let the agent work in another folder too (or drop one here)')} disabled={busy} onClick={() => void useCode.getState().addFolder()}>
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
        <span key={`${f.id}-${i}`} className="tw-badge attach-chip" title={f.kind === 'text' ? tn('{n} characters, sent in full', f.size, { one: '{n} character, sent in full' }) : f.kind === 'pdf' ? t('Sent as a PDF') : t('Sent as an image')}>
          {f.kind === 'image' ? <ImageIcon size={13} /> : f.kind === 'pdf' ? <DocIcon size={13} /> : <PaperclipIcon size={13} />}
          <span>{f.name}</span>
          {AND}
          <span className="attach-size">{f.kind === 'text' ? `~${tokens(Math.round(f.size / 4))}` : formatBytes(f.size)}</span>
        </span>
      ))}
    </div>
  )
}
