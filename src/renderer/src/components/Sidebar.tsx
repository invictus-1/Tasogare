import { memo, useEffect, useRef, useState, type DragEvent, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { storyOrder } from '@shared/order'
import type { ChatFolder, ConversationSummary, DocEntry } from '@shared/types'
import { modelName, useStore } from '../store'
import { keysFor, keyText, openChats, openMode } from '../commands'
import { useBlind } from './Arena'
import { useInsights, type InsightsPage } from '../insightsStore'
import { battleState, judgmentState, useJudge } from '../judgeStore'
import { useWriting } from '../writingStore'
import { useCode } from '../codeStore'
import {
  BookIcon,
  BulbIcon,
  CalendarIcon,
  TrendIcon,
  BoltIcon,
  ChevronDown,
  ChevronRight,
  ExportIcon,
  FolderIcon,
  FolderPlusIcon,
  GridIcon,
  PenIcon,
  PeopleIcon,
  PinIcon,
  PlusIcon,
  RefreshIcon,
  SlidersIcon,
  SparkIcon,
  TargetIcon,
  TrashIcon,
  TrophyIcon
} from './Icons'
import { WorkspaceDialog } from './WorkspaceDialog'
import { AND, date, said, t, tn } from '@/words'

const CHAT_MIME = 'application/x-twilight-chat'
const DOC_MIME = 'application/x-twilight-doc'

const INSIGHT_PAGES: { id: InsightsPage; label: string; icon: React.ReactElement; ai?: boolean }[] = [
  { id: 'dashboard', label: t('Dashboard'), icon: <GridIcon /> },
  { id: 'heatmap', label: t('Heatmap'), icon: <CalendarIcon /> },
  { id: 'trends', label: t('Trends'), icon: <TrendIcon /> },
  { id: 'records', label: t('Records'), icon: <BoltIcon /> },
  { id: 'words', label: t('Word analysis'), icon: <BookIcon /> },
  { id: 'characters', label: t('Characters'), icon: <PeopleIcon /> },
  { id: 'story', label: t('Story analysis'), icon: <SparkIcon />, ai: true },
  { id: 'focus', label: t('Focus'), icon: <TargetIcon />, ai: true },
  { id: 'insights', label: t('Insights'), icon: <BulbIcon />, ai: true },
  { id: 'achievements', label: t('Achievements'), icon: <TrophyIcon /> },
  { id: 'reports', label: t('Reports'), icon: <ExportIcon /> }
]

/** The Insights pages, and the rescan button with its progress. */
function InsightsNav() {
  const page = useInsights((s) => s.page)
  const setPage = useInsights((s) => s.setPage)
  const scanning = useInsights((s) => s.summary?.scanning ?? false)
  const progress = useInsights((s) => s.progress)
  const scannedAt = useInsights((s) => s.summary?.scannedAt ?? null)
  const wrappedYear = useInsights((s) => s.wrappedYear)
  return (
    <>
      {wrappedYear && (
        <button className="insights-wrapped" onClick={() => useInsights.getState().showWrapped(wrappedYear)}>
          <SparkIcon />
          <span>{t('Your {year} Wrapped', { year: wrappedYear })}</span>
        </button>
      )}
      <div className="sidebar-list insights-nav" role="tablist" aria-label={t('Insights pages')}>
        {INSIGHT_PAGES.map((p) => (
          <button key={p.id} role="tab" aria-selected={page === p.id} className="insights-nav-item" onClick={() => setPage(p.id)}>
            {p.icon}
            <span>{p.label}</span>
            {p.ai && AND}
            {p.ai && (
              <span className="ai-badge" title={t('Uses a model you choose; runs only when you ask')}>
                {t('AI')}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="insights-rescan">
        <button className="tw-btn tw-btn-primary rescan-btn" disabled={scanning} onClick={() => void useInsights.getState().rescan()}>
          <RefreshIcon className={scanning ? 'spinning' : ''} />
          {scanning ? (progress ? t('Reading {done} of {total}', { done: progress.done, total: progress.total }) : t('Reading…')) : t('Rescan now')}
        </button>
        {scannedAt && !scanning && <span className="field-note">{t('Last read {when}', { when: relativeTime(scannedAt) })}</span>}
      </div>
    </>
  )
}

export function relativeTime(ts: number): string {
  const diff = Date.now() - ts
  const min = Math.round(diff / 60_000)
  if (min < 1) return t('just now')
  if (min < 60) return t('{n}m ago', { n: min })
  const h = Math.round(min / 60)
  if (h < 24) return t('{n}h ago', { n: h })
  const d = Math.round(h / 24)
  if (d === 1) return t('yesterday')
  if (d < 7) return t('{n}d ago', { n: d })
  return date(ts, { dateStyle: 'short' })
}

/** Makes an element accept one kind of dragged item, highlighting while something hovers over it. */
function useDrop(mime: string, onDrop: (value: string) => void) {
  const [over, setOver] = useState(false)
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(mime)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        setOver(true)
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false)
      },
      onDrop: (e: DragEvent) => {
        setOver(false)
        const value = e.dataTransfer.getData(mime)
        if (value) {
          e.preventDefault()
          onDrop(value)
        }
      }
    }
  }
}

/** Inline name field: Enter or leaving it commits, Esc cancels. */
function NameInput({ initial, placeholder, onDone }: { initial: string; placeholder: string; onDone: (name: string | null) => void }) {
  return (
    <input
      className="tw-conv-edit name-input"
      autoFocus
      defaultValue={initial}
      placeholder={placeholder}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => onDone(e.currentTarget.value.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          // Esc drops the rename and stops there: it isn't also Stop for a reply being written.
          e.preventDefault()
          e.currentTarget.value = ''
          e.currentTarget.blur()
        }
      }}
    />
  )
}

/** A row's title is what the keyboard opens it by: a press goes to the row, as a click on it does. */
const opens = {
  role: 'button',
  tabIndex: 0,
  // The mouse leaves the keyboard to the page, whose own keys (a choice card's numbers) go on working.
  onClick: (e: MouseEvent<HTMLElement>): void => void (e.detail > 0 && e.currentTarget.blur()),
  onKeyDown: (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.currentTarget.click()
  },
  // The row shows its buttons until the keyboard has left all of it: hidden at the step from the title
  // to the first of them, that one couldn't take the focus.
  onFocus: (e: FocusEvent<HTMLElement>): void => {
    const row = e.currentTarget.parentElement
    if (!row || row.dataset.keys || !e.currentTarget.matches(':focus-visible')) return
    row.dataset.keys = 'in'
    const left = (): void =>
      void requestAnimationFrame(() => {
        if (row.contains(document.activeElement)) return
        delete row.dataset.keys
        row.removeEventListener('focusout', left)
      })
    row.addEventListener('focusout', left)
  }
}

function SectionHeader({ title, children, drop }: { title: string; children?: ReactNode; drop?: ReturnType<typeof useDrop> }) {
  return (
    <div className={`side-section ${drop?.over ? 'drop-over' : ''}`} {...drop?.props}>
      <span>{title}</span>
      {children}
    </div>
  )
}

// ——— Chats ———

const ChatRow = memo(function ChatRow({ c, active, model, depth }: { c: ConversationSummary; active: boolean; model: string; depth: number }) {
  const [editing, setEditing] = useState(false)
  const store = useStore.getState()
  return (
    <div
      className="tw-conv"
      style={{ paddingLeft: 12 + depth * 16 }}
      aria-current={active ? 'true' : undefined}
      draggable={!editing}
      onDragStart={(e) => {
        e.dataTransfer.setData(CHAT_MIME, c.id)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onClick={() => !editing && void store.open(c.id)}
      onDoubleClick={() => setEditing(true)}
    >
      {editing ? (
        <NameInput
          initial={c.title}
          placeholder={t('Chat title')}
          onDone={(title) => {
            setEditing(false)
            if (title && title !== c.title) void store.renameChat(c.id, title)
          }}
        />
      ) : (
        <span className="tw-conv-title" {...opens} aria-current={active ? 'true' : undefined} aria-description={`${model} · ${relativeTime(c.updatedAt)}`}>
          {c.pinned && <PinIcon size={12} className="pinned-mark" />}
          {c.title}
        </span>
      )}
      <span className="tw-conv-meta">
        {model} · {relativeTime(c.updatedAt)}
      </span>
      <span className="row-actions">
        <button
          className="tw-btn tw-btn-ghost tw-btn-icon"
          aria-label={c.pinned ? t('Unpin {title}', { title: c.title }) : t('Pin {title}', { title: c.title })}
          title={c.pinned ? t('Unpin') : t('Pin')}
          aria-pressed={c.pinned}
          onClick={(e) => {
            e.stopPropagation()
            void store.pinChat(c.id, !c.pinned)
          }}
        >
          <PinIcon size={14} />
        </button>
        <button
          className="tw-btn tw-btn-ghost tw-btn-icon"
          aria-label={t('Move {title} to the trash', { title: c.title })}
          title={t('Move to trash')}
          onClick={(e) => {
            e.stopPropagation()
            void store.deleteChat(c.id)
          }}
        >
          <TrashIcon size={14} />
        </button>
      </span>
    </div>
  )
})

/** A workspace shows this many chats before it scrolls. */
const FOLDER_ROWS = 10

function ChatFolderGroup({ folder, chats }: { folder: ChatFolder; chats: ConversationSummary[] }) {
  const [renaming, setRenaming] = useState(false)
  const [editing, setEditing] = useState(false)
  const currentId = useStore((s) => s.current?.id)
  const models = useStore((s) => s.models)
  const blind = useBlind()
  const store = useStore.getState()
  const drop = useDrop(CHAT_MIME, (id) => void store.moveChat(id, folder.id))
  // The open chat is brought into the workspace's own scroll when it is one of these (opened from
  // search, say), moving only that box.
  const list = useRef<HTMLDivElement>(null)
  const holds = !!currentId && chats.some((c) => c.id === currentId)
  useEffect(() => {
    const box = list.current
    const row = box?.querySelector<HTMLElement>('.tw-conv[aria-current="true"]')
    if (!box || !row || box.scrollHeight <= box.clientHeight) return
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    if (top < box.scrollTop) box.scrollTop = top
    else if (top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + row.offsetHeight - box.clientHeight
  }, [currentId, holds, folder.collapsed])
  return (
    <div className={`folder ${drop.over ? 'drop-over' : ''}`} {...drop.props}>
      <div className="folder-head" onClick={() => !renaming && void store.toggleFolder(folder.id)} onDoubleClick={() => setRenaming(true)}>
        {folder.collapsed ? <ChevronRight size={14} className="folder-chevron" /> : <ChevronDown size={14} className="folder-chevron" />}
        <FolderIcon size={15} className="folder-icon" style={folder.color ? { color: `var(--${folder.color})` } : undefined} />
        {renaming ? (
          <NameInput
            initial={folder.name}
            placeholder={t('Workspace name')}
            onDone={(name) => {
              setRenaming(false)
              if (name && name !== folder.name) void store.renameFolder(folder.id, name)
            }}
          />
        ) : (
          <span className="folder-name" {...opens} aria-expanded={!folder.collapsed}>{folder.name}</span>
        )}
        <span className="folder-count">{chats.length || ''}</span>
        <span className="row-actions">
          <button
            className="tw-btn tw-btn-ghost tw-btn-icon"
            aria-label={t('New chat in {name}', { name: folder.name })}
            title={t('New chat in this workspace')}
            onClick={(e) => {
              e.stopPropagation()
              store.setMode('chat')
              void store.newChat(folder.id)
            }}
          >
            <PlusIcon size={14} />
          </button>
          <button
            className="tw-btn tw-btn-ghost tw-btn-icon"
            aria-label={t('Edit workspace {name}', { name: folder.name })}
            title={t('Workspace settings: default system prompt and model')}
            onClick={(e) => {
              e.stopPropagation()
              setEditing(true)
            }}
          >
            <SlidersIcon size={14} />
          </button>
          <button
            className="tw-btn tw-btn-ghost tw-btn-icon"
            aria-label={t('Delete workspace {name}', { name: folder.name })}
            title={t('Delete workspace (its chats move to Recent)')}
            onClick={(e) => {
              e.stopPropagation()
              void store.deleteFolder(folder.id)
            }}
          >
            <TrashIcon size={14} />
          </button>
        </span>
      </div>
      {/* Past FOLDER_ROWS chats a workspace scrolls in its own box, so one big workspace doesn't push
          the rest of the list out of sight. */}
      {!folder.collapsed && chats.length > 0 && (
        <div ref={list} className={`folder-chats ${chats.length > FOLDER_ROWS ? 'folder-scroll' : ''}`}>
          {chats.map((c) => (
            <ChatRow key={c.id} c={c} active={c.id === currentId} model={blind && c.id === currentId ? '' : modelName(models, c.modelId)} depth={1} />
          ))}
        </div>
      )}
      {!folder.collapsed && chats.length === 0 && <p className="folder-empty">{t('Drag chats here')}</p>}
      {editing && <WorkspaceDialog workspace={folder} onClose={() => setEditing(false)} />}
    </div>
  )
}

function ChatList({ creating, onCreated }: { creating: boolean; onCreated: () => void }) {
  const conversations = useStore((s) => s.conversations)
  const folders = useStore((s) => s.folders)
  const currentId = useStore((s) => s.current?.id)
  const models = useStore((s) => s.models)
  const blind = useBlind()
  const store = useStore.getState()
  const recentDrop = useDrop(CHAT_MIME, (id) => void store.moveChat(id, null))
  const pinned = conversations.filter((c) => c.pinned)
  const recent = conversations.filter((c) => !c.pinned && !c.folderId)
  const row = (c: ConversationSummary): ReactNode => (
    <ChatRow key={c.id} c={c} active={c.id === currentId} model={blind && c.id === currentId ? '' : modelName(models, c.modelId)} depth={0} />
  )

  return (
    <div className="sidebar-list">
      {pinned.length > 0 && (
        <>
          <SectionHeader title={t('Pinned')} />
          {pinned.map(row)}
        </>
      )}
      {(folders.length > 0 || creating) && <SectionHeader title={t('Workspaces')} />}
      {creating && (
        <div className="folder-head">
          <FolderIcon size={15} className="folder-icon" />
          <NameInput
            initial=""
            placeholder={t('Workspace name')}
            onDone={(name) => {
              onCreated()
              if (name) void store.createFolder(name)
            }}
          />
        </div>
      )}
      {folders.map((f) => (
        <ChatFolderGroup key={f.id} folder={f} chats={conversations.filter((c) => c.folderId === f.id)} />
      ))}
      <SectionHeader title={t('Recent')} drop={recentDrop} />
      <div className={`recent ${recentDrop.over ? 'drop-over' : ''}`} {...recentDrop.props}>
        {recent.map(row)}
        {recent.length === 0 && <p className="sidebar-empty">{conversations.length ? t('Everything is filed.') : t('No chats yet.')}</p>}
      </div>
      <Trash />
    </div>
  )
}

/** Deleted chats wait here until restored or deleted for good. */
function Trash() {
  const trash = useStore((s) => s.trash)
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const store = useStore.getState()
  if (trash.length === 0) return null
  return (
    <div className="trash">
      <div className="folder-head" onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown size={14} className="folder-chevron" /> : <ChevronRight size={14} className="folder-chevron" />}
        <TrashIcon size={15} className="folder-icon" />
        <span className="folder-name" {...opens} aria-expanded={open}>{t('Trash')}</span>
        <span className="folder-count">{trash.length}</span>
      </div>
      {open && (
        <>
          {trash.map((c) => (
            <div key={c.id} className="tw-conv trash-row" style={{ paddingLeft: 28 }}>
              <span className="tw-conv-title">{c.title}</span>
              <span className="tw-conv-meta">{t('Deleted {when}', { when: relativeTime(c.deletedAt ?? 0) })}</span>
              <span className="trash-actions">
                <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void store.restoreChat(c.id)}>
                  {t('Restore')}
                </button>
                <button className="tw-btn tw-btn-ghost tw-btn-sm danger-text" onClick={() => void store.deleteForever(c.id)}>
                  {t('Delete forever')}
                </button>
              </span>
            </div>
          ))}
          <button
            className={`tw-btn tw-btn-sm empty-trash ${confirming ? 'tw-btn-danger' : 'tw-btn-ghost'}`}
            onBlur={() => setConfirming(false)}
            onClick={() => {
              if (!confirming) return setConfirming(true)
              setConfirming(false)
              void store.emptyTrash()
            }}
          >
            {confirming ? tn('Delete {n} chats forever', trash.length, { one: 'Delete {n} chat forever' }) : t('Empty trash')}
          </button>
        </>
      )}
    </div>
  )
}

// ——— Documents (real folders on disk) ———

const parentOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')

/** Rename and remove for a document or folder row. Removing asks once more, then goes to the Recycle Bin. */
function DocActions({ path, kind, onRename, children }: { path: string; kind: 'doc' | 'folder'; onRename: () => void; children?: ReactNode }) {
  const [confirming, setConfirming] = useState(false)
  return (
    <span className="row-actions" onClick={(e) => e.stopPropagation()}>
      {children}
      <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Rename {path}', { path })} title={t('Rename')} onClick={onRename}>
        <PenIcon size={13} />
      </button>
      {confirming ? (
        <button
          className="tw-btn tw-btn-sm tw-btn-danger remove-confirm"
          autoFocus
          onBlur={() => setConfirming(false)}
          onClick={() => {
            setConfirming(false)
            void useWriting.getState().remove(path, kind)
          }}
        >
          {t('Move to Recycle Bin')}
        </button>
      ) : (
        <button
          className="tw-btn tw-btn-ghost tw-btn-icon"
          aria-label={t('Remove {path}', { path })}
          title={kind === 'folder' ? t('Move this folder and everything in it to the Recycle Bin') : t('Move to the Recycle Bin')}
          onClick={() => setConfirming(true)}
        >
          <TrashIcon size={13} />
        </button>
      )}
    </span>
  )
}

function DocRow({ d, depth }: { d: DocEntry; depth: number }) {
  const active = useWriting((s) => s.open?.path === d.path)
  const [renaming, setRenaming] = useState(false)
  return (
    <div
      className="tw-conv doc-item"
      style={{ paddingLeft: 12 + depth * 16 }}
      data-path={d.path}
      aria-current={active ? 'true' : undefined}
      draggable={!renaming}
      onDragStart={(e) => {
        e.dataTransfer.setData(DOC_MIME, d.path)
        e.dataTransfer.effectAllowed = 'move'
      }}
      onClick={() => !renaming && void useWriting.getState().openDoc(d.path)}
    >
      {renaming ? (
        <NameInput
          initial={d.name}
          placeholder={t('Document name')}
          onDone={(name) => {
            setRenaming(false)
            if (name && name !== d.name) void useWriting.getState().rename(d.path, name, 'doc')
          }}
        />
      ) : (
        <>
          <span className="tw-conv-title" {...opens} aria-current={active ? 'true' : undefined}>{d.name}</span>
          <span className="tw-conv-meta">{relativeTime(d.mtime)}</span>
          <DocActions path={d.path} kind="doc" onRename={() => setRenaming(true)} />
        </>
      )}
    </div>
  )
}

function DocFolder({ path, depth }: { path: string; depth: number }) {
  const folders = useWriting((s) => s.folders)
  const docs = useWriting((s) => s.docs)
  const collapsed = useWriting((s) => s.collapsed.has(path))
  const w = useWriting.getState()
  const drop = useDrop(DOC_MIME, (doc) => void w.moveDoc(doc, path))
  const subfolders = folders.filter((f) => parentOf(f) === path)
  const inHere = docs.filter((d) => parentOf(d.path) === path).sort((a, b) => storyOrder(a.name, b.name))
  const count = docs.filter((d) => d.path.startsWith(`${path}/`)).length
  const [renaming, setRenaming] = useState(false)
  const name = path.split('/').pop() ?? path
  return (
    <div className={`folder ${drop.over ? 'drop-over' : ''}`} {...drop.props}>
      <div className="folder-head" style={{ paddingLeft: 8 + depth * 16 }} data-folder={path} onClick={() => w.toggleFolder(path)}>
        {collapsed ? <ChevronRight size={14} className="folder-chevron" /> : <ChevronDown size={14} className="folder-chevron" />}
        <FolderIcon size={15} className="folder-icon" />
        {renaming ? (
          <NameInput
            initial={name}
            placeholder={t('Folder name')}
            onDone={(next) => {
              setRenaming(false)
              if (next && next !== name) void w.rename(path, next, 'folder')
            }}
          />
        ) : (
          <>
            <span className="folder-name" {...opens} aria-expanded={!collapsed}>{name}</span>
            <span className="folder-count">{count || ''}</span>
            <DocActions path={path} kind="folder" onRename={() => setRenaming(true)}>
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('New document in {path}', { path })} title={t('New document in this folder')} onClick={() => void w.newDoc(path)}>
                <PlusIcon size={14} />
              </button>
            </DocActions>
          </>
        )}
      </div>
      {!collapsed && (
        <>
          {subfolders.map((f) => (
            <DocFolder key={f} path={f} depth={depth + 1} />
          ))}
          {inHere.map((d) => (
            <DocRow key={d.path} d={d} depth={depth + 1} />
          ))}
          {subfolders.length === 0 && inHere.length === 0 && (
            <p className="folder-empty" style={{ paddingLeft: 28 + depth * 16 }}>
              {t('Drag documents here')}
            </p>
          )}
        </>
      )}
    </div>
  )
}

function DocList({ creating, onCreated }: { creating: boolean; onCreated: () => void }) {
  const docs = useWriting((s) => s.docs)
  const folders = useWriting((s) => s.folders)
  const folder = useWriting((s) => s.folder)
  const error = useWriting((s) => s.error)
  const w = useWriting.getState()
  const rootDrop = useDrop(DOC_MIME, (doc) => void w.moveDoc(doc, ''))
  const topFolders = folders.filter((f) => !f.includes('/'))
  const rootDocs = docs.filter((d) => !d.path.includes('/'))
  return (
    <>
      <div className="sidebar-list">
        {creating && (
          <div className="folder-head">
            <FolderIcon size={15} className="folder-icon" />
            <NameInput
              initial=""
              placeholder={t('Folder name (a/b for a subfolder)')}
              onDone={(name) => {
                onCreated()
                if (name) void w.newFolder(name)
              }}
            />
          </div>
        )}
        {topFolders.map((f) => (
          <DocFolder key={f} path={f} depth={0} />
        ))}
        <SectionHeader title={t('Documents')} drop={rootDrop} />
        <div className={`recent ${rootDrop.over ? 'drop-over' : ''}`} {...rootDrop.props}>
          {rootDocs.map((d) => (
            <DocRow key={d.path} d={d} depth={0} />
          ))}
          {docs.length === 0 && <p className="sidebar-empty">{t('No documents yet.')}</p>}
        </div>
      </div>
      {error && (
        <p className="side-error" role="alert" onClick={() => useWriting.setState({ error: null })}>
          {error}
        </p>
      )}
      <button className="folder-btn" aria-label={said(t('Writing folder'), folder)} title={t('{folder}\nClick to choose another folder (an Obsidian vault works)', { folder })} onClick={() => void w.chooseFolder()}>
        <span className="folder-label">{t('Writing folder')}</span>
        <span className="folder-path">{folder}</span>
      </button>
    </>
  )
}

// ——— Judge ———

function JudgeList() {
  const list = useJudge((s) => s.list)
  const battles = useJudge((s) => s.battles)
  const currentId = useJudge((s) => s.current?.id)
  const battleId = useJudge((s) => s.battle?.battle.id)
  const boardOpen = useJudge((s) => s.board !== null)
  // Nothing open: the start page, with every battle and comparison listed.
  const atHome = useJudge((s) => !s.current && !s.board && !s.battle && !s.draft && !s.battleDraft)
  return (
    <div className="sidebar-list">
      <button className="judge-home-item" aria-current={atHome ? 'true' : undefined} title={t('The list of every battle and comparison')} onClick={() => useJudge.getState().home()}>
        <GridIcon />
        <span>{t('All comparisons')}</span>
      </button>
      <button className="judge-board-item" aria-current={boardOpen ? 'true' : undefined} onClick={() => void useJudge.getState().openBoard(null)}>
        <TrophyIcon />
        <span>{t('Leaderboard')}</span>
      </button>
      {battles.map((b) => (
        <div key={b.id} className="tw-conv battle-item" aria-current={b.id === battleId ? 'true' : undefined} onClick={() => void useJudge.getState().openBattle(b.id)}>
          <span className="tw-conv-title" {...opens} aria-current={b.id === battleId ? 'true' : undefined}>{b.title}</span>
          <span className="tw-conv-meta">
            {battleState(b)} · {relativeTime(b.createdAt)}
          </span>
        </div>
      ))}
      {list.map((j) => (
        <div
          key={j.id}
          className="tw-conv judgment-item"
          aria-current={j.id === currentId ? 'true' : undefined}
          onClick={() => void useJudge.getState().open(j.id)}
        >
          <span className="tw-conv-title" {...opens} aria-current={j.id === currentId ? 'true' : undefined}>{j.title}</span>
          <span className="tw-conv-meta">
            {judgmentState(j)} · {relativeTime(j.createdAt)}
          </span>
        </div>
      ))}
      {list.length === 0 && battles.length === 0 && <p className="sidebar-empty">{t('No comparisons yet.')}</p>}
    </div>
  )
}

/** Deleted sessions of the side you're on wait here until restored or deleted for good, like deleted chats. */
function CodeTrash({ story }: { story: boolean }) {
  const trash = useCode((s) => s.trash).filter((s) => s.story === story)
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  if (trash.length === 0) return null
  const code = useCode.getState()
  return (
    <div className="trash code-trash">
      <div className="folder-head" onClick={() => setOpen((o) => !o)}>
        {open ? <ChevronDown size={14} className="folder-chevron" /> : <ChevronRight size={14} className="folder-chevron" />}
        <TrashIcon size={15} className="folder-icon" />
        <span className="folder-name" {...opens} aria-expanded={open}>{t('Trash')}</span>
        <span className="folder-count">{trash.length}</span>
      </div>
      {open && (
        <>
          {trash.map((c) => (
            <div key={c.id} className="tw-conv trash-row" style={{ paddingLeft: 28 }}>
              <span className="tw-conv-title">{c.title}</span>
              <span className="tw-conv-meta">{t('Deleted {when}', { when: relativeTime(c.deletedAt ?? 0) })}</span>
              <span className="trash-actions">
                <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void code.restore(c.id)}>
                  {t('Restore')}
                </button>
                <button className="tw-btn tw-btn-ghost tw-btn-sm danger-text" title={t("Its history and undo snapshots go; the folder's files stay as they are")} onClick={() => void code.deleteForever(c.id)}>
                  {t('Delete forever')}
                </button>
              </span>
            </div>
          ))}
          <button
            className={`tw-btn tw-btn-sm empty-trash ${confirming ? 'tw-btn-danger' : 'tw-btn-ghost'}`}
            onBlur={() => setConfirming(false)}
            onClick={() => {
              if (!confirming) return setConfirming(true)
              setConfirming(false)
              void code.emptyTrash()
            }}
          >
            {!confirming
              ? t('Empty trash')
              : story
                ? tn('Delete {n} stories forever', trash.length, { one: 'Delete {n} story forever' })
                : tn('Delete {n} sessions forever', trash.length, { one: 'Delete {n} session forever' })}
          </button>
        </>
      )}
    </div>
  )
}

/** Deleting a session moves it to the trash below the list; the folder's files are never touched. */
function CodeSessionActions({ id, title }: { id: string; title: string }) {
  const [confirming, setConfirming] = useState(false)
  return (
    <span className="row-actions" onClick={(e) => e.stopPropagation()}>
      {confirming ? (
        <button
          className="tw-btn tw-btn-sm tw-btn-danger remove-confirm"
          autoFocus
          title={t('It goes to the trash below the list, where you can restore it. Files in the folder stay as they are')}
          onBlur={() => setConfirming(false)}
          onClick={() => {
            setConfirming(false)
            void useCode.getState().remove(id)
          }}
        >
          {t('Delete session')}
        </button>
      ) : (
        <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Delete {title}', { title })} title={t('Move this session to the trash (files stay as they are)')} onClick={() => setConfirming(true)}>
          <TrashIcon size={13} />
        </button>
      )}
    </span>
  )
}

function CodeList() {
  const story = useCode((s) => s.story)
  const all = useCode((s) => s.sessions)
  const sessions = all.filter((s) => s.story === story)
  const currentId = useCode((s) => s.current?.id)
  useEffect(() => void useCode.getState().init(), [])
  return (
    <div className="sidebar-list">
      <div className="tw-seg code-kind" role="radiogroup" aria-label={t('What the Code tab is for')}>
        <button role="radio" aria-checked={!story} aria-pressed={!story} onClick={() => void useCode.getState().setStory(false)}>
          {t('Code')}
        </button>
        <button role="radio" aria-checked={story} aria-pressed={story} title={t('Write a story in a folder of your own documents')} onClick={() => void useCode.getState().setStory(true)}>
          {t('Story mode')}
        </button>
      </div>
      {sessions.map((c) => (
        <div
          key={c.id}
          className="tw-conv code-session-item"
          aria-current={c.id === currentId ? 'true' : undefined}
          onClick={() => void useCode.getState().open(c.id)}
        >
          <span className="tw-conv-title" {...opens} aria-current={c.id === currentId ? 'true' : undefined} aria-description={c.waiting ? t('Waiting for you') : c.running ? t('Working…') : undefined}>{c.title}</span>
          <span className="tw-conv-meta">
            {c.waiting ? t('Waiting for you') : c.running ? t('Working…') : c.folder.split(/[\\/]/).pop()} · {relativeTime(c.updatedAt)}
          </span>
          <CodeSessionActions id={c.id} title={c.title} />
        </div>
      ))}
      {sessions.length === 0 && <p className="sidebar-empty">{story ? t('No stories yet.') : t('No sessions yet.')}</p>}
      <CodeTrash story={story} />
    </div>
  )
}

const SECTION_NAMES = { chat: t('Chats'), write: t('Writing'), judge: t('Judge'), insights: t('Insights'), code: t('Code') } as const

/**
 * The top of the Chat tab's sidebar: a switch between your chats and Code. Nothing is lost going
 * across: a chat keeps what is typed in its box, Code and Story mode keep their unsent messages and
 * attachments, and whatever is running carries on.
 */
function SideSwitch({ side }: { side: 'chat' | 'code' }) {
  const to = (next: 'chat' | 'code'): void => {
    // From Settings the switch also closes them, as the rail's buttons do.
    if (next === side && !useStore.getState().settingsOpen) return
    if (next === 'chat') openChats()
    else openMode('code')
  }
  return (
    <div className="tw-seg side-switch no-drag" role="radiogroup" aria-label={t('Chat or Code')} data-on={side}>
      <button role="radio" data-side="chat" aria-checked={side === 'chat'} aria-pressed={side === 'chat'} title={keysFor('go-chat') ? `${t('Chat')} (${keyText(keysFor('go-chat'))})` : t('Chat')} onClick={() => to('chat')}>
        {t('Chat')}
      </button>
      <button role="radio" data-side="code" aria-checked={side === 'code'} aria-pressed={side === 'code'} title={keysFor('go-code') ? `${t('Code')} (${keyText(keysFor('go-code'))})` : t('Code')} onClick={() => to('code')}>
        {t('Code')}
      </button>
    </div>
  )
}

export function Sidebar() {
  const mode = useStore((s) => s.mode)
  const newChat = useStore((s) => s.newChat)
  const setSettingsOpen = useStore((s) => s.setSettingsOpen)
  const latestUpdate = useStore((s) => s.updates?.latest)
  const [creating, setCreating] = useState(false)
  // Switching sections drops a half-typed new folder name.
  useEffect(() => setCreating(false), [mode])

  return (
    <nav className="sidebar" aria-label={mode === 'chat' ? t('Conversations') : t('Documents')}>
      <div className="sidebar-head drag">
        {mode === 'chat' || mode === 'code' ? <SideSwitch side={mode} /> : <span className="brand">{SECTION_NAMES[mode]}</span>}
        <span className="head-actions" hidden={mode === 'insights'}>
          <button
            className="tw-btn tw-btn-ghost tw-btn-icon no-drag"
            hidden={mode === 'code'}
            aria-label={mode === 'chat' ? t('New workspace') : t('New folder')}
            title={mode === 'chat' ? t('New workspace') : t('New folder')}
            onClick={() => setCreating(true)}
          >
            <FolderPlusIcon />
          </button>
          <button
            className="tw-btn tw-btn-ghost tw-btn-icon no-drag"
            aria-label={mode === 'chat' ? t('New chat (Ctrl+N)') : mode === 'code' ? t('New session') : t('New document (Ctrl+Shift+N)')}
            title={mode === 'chat' ? t('New chat (Ctrl+N)') : mode === 'code' ? t('New session in a folder') : t('New document (Ctrl+Shift+N)')}
            onClick={() =>
              void (mode === 'chat'
                ? newChat()
                : mode === 'write'
                  ? useWriting.getState().newDoc()
                  : mode === 'code'
                    ? useCode.getState().create()
                    : useJudge.getState().newDraft())
            }
          >
            <PlusIcon />
          </button>
        </span>
      </div>
      {mode === 'chat' ? (
        <ChatList creating={creating} onCreated={() => setCreating(false)} />
      ) : mode === 'write' ? (
        <DocList creating={creating} onCreated={() => setCreating(false)} />
      ) : mode === 'insights' ? (
        <InsightsNav />
      ) : mode === 'code' ? (
        <CodeList />
      ) : (
        <JudgeList />
      )}
      {latestUpdate && (
        <div className="sidebar-foot">
          <button className="tw-btn tw-btn-ghost tw-btn-sm update-chip" title={t('Open Settings → Updates')} onClick={() => setSettingsOpen(true, 'updates')}>
            <span className="update-dot" />
            {t('Update {version}', { version: latestUpdate })}
          </button>
        </div>
      )}
    </nav>
  )
}
