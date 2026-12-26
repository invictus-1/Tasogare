import { useEffect, useRef, useState } from 'react'
import { editorText } from '../gameCopy'
import { defaultKeymap, history, historyKeymap, redo, undo } from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { search, searchKeymap } from '@codemirror/search'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { modelName, useStore } from '../store'
import { clearStream, readStream, subscribeStream } from '../stream'
import { saving, useWriting } from '../writingStore'
import { cycleHeading, toggleQuote, toggleWrap } from '../editor/format'
import {
  acceptSuggestion,
  currentSuggestion,
  editsField,
  rejectSuggestion,
  restoreEdits,
  revertEdit,
  setSuggestion,
  suggestionExtension,
  updateProposed,
  type AppliedEdit,
  type Suggestion
} from '../editor/suggestion'
import { twilightEditorTheme } from '../editor/theme'
import { keyText } from '../commands'
import { FIX_EVENT, OPEN_EVENT } from './ContinuityPanel'
import { ChevronDown, CloseIcon, RedoIcon, UndoIcon } from './Icons'
import { date, t, tx } from '@/words'

/** Accepted-edit history per document, kept across switching documents for this session. */
const savedEdits = new Map<string, { text: string; edits: AppliedEdit[] }>()

const FORMAT = [
  { label: 'B', title: t('Bold (Ctrl+B)'), run: toggleWrap('**'), className: 'fmt-bold' },
  { label: 'I', title: t('Italic (Ctrl+I)'), run: toggleWrap('*'), className: 'fmt-italic' },
  { label: 'S', title: t('Strikethrough (Ctrl+Shift+X)'), run: toggleWrap('~~'), className: 'fmt-strike' },
  { label: '</>', title: t('Inline code (Ctrl+E)'), run: toggleWrap('`'), className: 'fmt-code' },
  { label: 'H', title: t('Heading: cycles #, ##, ###'), run: cycleHeading, className: '' },
  { label: '❝', title: t('Quote'), run: toggleQuote, className: '' }
]

const timeOf = (ts: number): string => date(ts, { hour: 'numeric', minute: '2-digit' })

const SAVE_DELAY = 700
/** How long after a save that failed it's tried again. */
const RETRY_DELAY = 5000
const CONTEXT_BEFORE = 6000
const CONTEXT_AFTER = 3000

// What the model is asked stays English in every language; only the names are translated.
const TOOLS: { name: string; ask: string }[] = [
  { name: t('Rewrite'), ask: 'Rewrite this passage so it reads better, keeping its meaning.' },
  { name: t('Tighten'), ask: 'Tighten this passage: cut redundancy and filler, keep every important detail.' },
  { name: t('Expand'), ask: 'Expand this passage with more concrete detail and texture, about one and a half to two times as long.' }
]

const TONES: { tone: string; name: string; label: string }[] = [
  { tone: 'warmer', name: t('Warmer'), label: t('Tone: warmer') },
  { tone: 'darker', name: t('Darker'), label: t('Tone: darker') },
  { tone: 'plainer', name: t('Plainer'), label: t('Tone: plainer') },
  { tone: 'more vivid', name: t('More vivid'), label: t('Tone: more vivid') },
  { tone: 'more formal', name: t('More formal'), label: t('Tone: more formal') }
]

const countWords = (text: string): number => text.match(/\S+/g)?.length ?? 0

interface Overlay {
  top: number
  left: number
}

export function Editor({ docPath }: { docPath: string }) {
  /** Outer box: overlays position against it. CodeMirror owns `host`; React never renders into it. */
  const box = useRef<HTMLDivElement>(null)
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const saveTimer = useRef<number>(0)
  const wordTimer = useRef<number>(0)
  const request = useRef<{ id: string; label: string; instruction: string } | null>(null)
  const [toolbar, setToolbar] = useState<Overlay | null>(null)
  const [bar, setBar] = useState<(Overlay & { suggestion: Suggestion }) | null>(null)
  const [asking, setAsking] = useState(false)
  const [toneOpen, setToneOpen] = useState(false)
  const [edits, setEdits] = useState<AppliedEdit[]>([])
  const [applied, setApplied] = useState<AppliedEdit | null>(null)
  const appliedTimer = useRef<number>(0)
  const historyOpen = useWriting((s) => s.historyOpen)
  const models = useStore((s) => s.models)
  const defaultModel = useStore((s) => s.defaults?.modelId)

  /** Mirrors the edit history into React only when an edit is added or changes state. */
  const syncEdits = (view: EditorView): void => {
    const next = view.state.field(editsField)
    setEdits((prev) => {
      const sig = (list: AppliedEdit[]): string => list.map((e) => e.id + e.state).join()
      if (sig(prev) === sig(next)) return prev
      const fresh = next.find((e) => e.state === 'applied' && !prev.some((p) => p.id === e.id))
      if (fresh) {
        setApplied(fresh)
        window.clearTimeout(appliedTimer.current)
        appliedTimer.current = window.setTimeout(() => setApplied(null), 8000)
      }
      useWriting.getState().setEditCount(next.filter((e) => e.state === 'applied').length)
      return next
    })
  }

  const revert = (id: string): void => {
    const view = viewRef.current
    if (!view) return
    if (!revertEdit(view, id)) useWriting.setState({ error: t('That passage was edited after the change, so it can’t be reverted on its own. Use Ctrl+Z.') })
    setApplied(null)
    view.focus()
  }

  /** Positions the selection toolbar and the suggestion bar relative to the editor. */
  const layoutOverlays = (view: EditorView): void => {
    const outer = box.current
    const rect = outer?.getBoundingClientRect()
    if (!outer || !rect) return
    const s = currentSuggestion(view.state)
    if (s) {
      // In the right margin beside the passage when there's room; otherwise under its
      // paragraph, so the bar never covers manuscript text.
      const textRight = view.contentDOM.getBoundingClientRect().right - 32
      const start = view.coordsAtPos(s.from)
      if (start && rect.right - textRight >= 400) {
        setBar({ top: start.top - rect.top - 4, left: textRight - rect.left + 24, suggestion: s })
      } else {
        const below = view.coordsAtPos(view.state.doc.lineAt(s.to).to) ?? view.coordsAtPos(s.to)
        setBar(below ? { top: below.bottom - rect.top + 8, left: Math.max(16, Math.min(below.left - rect.left - 120, rect.width - 380)), suggestion: s } : null)
      }
      setToolbar(null)
      return
    }
    setBar(null)
    const sel = view.state.selection.main
    // Focus moving into the toolbar itself (the Ask box) keeps it open.
    const focused = view.hasFocus || outer.contains(document.activeElement)
    if (sel.empty || !focused) {
      setToolbar(null)
      setAsking(false)
      setToneOpen(false)
      return
    }
    const start = view.coordsAtPos(sel.from)
    if (!start) return setToolbar(null)
    setToolbar({ top: Math.max(8, start.top - rect.top - 48), left: Math.max(16, Math.min(start.left - rect.left, rect.width - 660)) })
  }

  // Whether the editor holds words the file doesn't have yet.
  const dirty = useRef(false)
  // What the file was when last read or written here, so a save can tell when something else changed it.
  const base = useRef({ folder: '', mtime: 0, text: '' })

  const save = async (view: EditorView): Promise<void> => {
    window.clearTimeout(saveTimer.current)
    const text = view.state.doc.toString()
    // The status line belongs to the document on screen: a save that outlives its editor (another
    // document was opened, or you left Writing) says nothing about the one shown now.
    const shown = (): boolean => useWriting.getState().open?.path === docPath
    if (shown()) useWriting.getState().setStatus('saving')
    const known = base.current
    try {
      const { mtime, kept } = await saving(docPath, window.twilight.writeDoc(docPath, text, known))
      const w = useWriting.getState()
      w.savedLate(docPath, known.folder)
      if (kept) w.keptOther(kept)
      if (viewRef.current === view) {
        base.current = { ...known, mtime, text }
        // Typed since: the save already waiting answers for those words.
        if (view.state.doc.toString() !== text) return
        dirty.current = false
        if (shown()) w.markSaved(mtime, text)
      } else if (shown() && w.open?.text === text && w.status === 'saving') w.markSaved(mtime, text)
    } catch {
      if (shown()) useWriting.getState().setStatus('error')
      // Tried again every few seconds: here while the document is open, and by the store after that.
      if (viewRef.current === view) {
        window.clearTimeout(saveTimer.current)
        saveTimer.current = window.setTimeout(() => void save(view), RETRY_DELAY)
      } else useWriting.getState().saveLater(docPath, text, known)
    }
  }

  // Create the editor for this document.
  useEffect(() => {
    const open = useWriting.getState().open
    if (!host.current || !open) return
    // Words from before that never reached the file come back with the document.
    const late = useWriting.getState().takeLate(docPath, open.folder)
    base.current = late?.base ?? { folder: open.folder, mtime: open.mtime, text: open.text }
    dirty.current = !!late
    const view = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: late?.text ?? open.text,
        extensions: [
          history(),
          search({ top: true }),
          suggestionExtension({ onReject: () => request.current && void window.twilight.stopWritingTool(request.current.id) }),
          keymap.of([
            { key: 'Mod-s', run: (v) => (void save(v), true) },
            { key: 'Mod-j', run: () => (setAsking(true), true) },
            { key: 'Mod-b', run: toggleWrap('**') },
            { key: 'Mod-i', run: toggleWrap('*') },
            { key: 'Mod-Shift-x', run: toggleWrap('~~') },
            { key: 'Mod-e', run: toggleWrap('`') },
            ...searchKeymap,
            ...historyKeymap,
            // Ctrl+/ is Tasogare's shortcut sheet; CodeMirror would wrap the line in an HTML comment.
            ...defaultKeymap.filter((k) => k.key !== 'Mod-/' && k.key !== 'Alt-A')
          ]),
          markdown({ base: markdownLanguage }),
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ spellcheck: 'true', 'aria-label': t('Manuscript') }),
          twilightEditorTheme,
          EditorView.updateListener.of((u) => {
            if (u.docChanged) {
              dirty.current = true
              useWriting.getState().setStatus('unsaved')
              window.clearTimeout(saveTimer.current)
              saveTimer.current = window.setTimeout(() => void save(u.view), SAVE_DELAY)
              window.clearTimeout(wordTimer.current)
              wordTimer.current = window.setTimeout(() => useWriting.getState().setWords(countWords(u.view.state.doc.toString())), 300)
            }
            if (u.docChanged || u.selectionSet || u.focusChanged || u.transactions.some((t) => t.effects.length)) {
              requestAnimationFrame(() => layoutOverlays(u.view))
            }
            if (u.docChanged || u.transactions.some((t) => t.effects.length)) syncEdits(u.view)
          })
        ]
      })
    })
    viewRef.current = view
    if (late) void save(view)
    editorText.get = () => {
      const { from, to } = view.state.selection.main
      return from === to ? view.state.doc.toString() : view.state.sliceDoc(from, to)
    }
    useWriting.getState().setWords(countWords(open.text))
    // Bring back this session's edit history if the text is as we left it.
    const kept = savedEdits.get(docPath)
    if (kept && kept.text === open.text) view.dispatch({ effects: restoreEdits.of(kept.edits) })
    else useWriting.getState().setEditCount(0)
    const onScroll = (): void => void requestAnimationFrame(() => layoutOverlays(view))
    view.scrollDOM.addEventListener('scroll', onScroll, { passive: true })
    view.focus()
    if (location.hash === '#e2e') (window as unknown as { __twilightEditor: EditorView }).__twilightEditor = view
    // Closing the window inside the pause before a save: the words go to the file as it closes,
    // and the app waits for them before it quits.
    const flush = (): void => {
      if (dirty.current) void window.twilight.writeDoc(docPath, view.state.doc.toString(), base.current)
    }
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('beforeunload', flush)
      // Words the file doesn't have yet are written now. If this document is still the open one
      // (you went to another tab), the store takes them too, so coming back shows what you wrote.
      if (dirty.current) {
        const w = useWriting.getState()
        if (w.open?.path === docPath) useWriting.setState({ open: { ...w.open, text: view.state.doc.toString() } })
        void save(view)
      }
      window.clearTimeout(saveTimer.current)
      window.clearTimeout(wordTimer.current)
      savedEdits.set(docPath, { text: view.state.doc.toString(), edits: view.state.field(editsField) })
      window.clearTimeout(appliedTimer.current)
      view.scrollDOM.removeEventListener('scroll', onScroll)
      view.destroy()
      viewRef.current = null
      editorText.get = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docPath])

  // A search result: select the first place the text appears and bring it into view.
  const reveal = useWriting((s) => s.reveal)
  useEffect(() => {
    const view = viewRef.current
    if (!view || !reveal || reveal.path !== docPath) return
    const at = view.state.doc.toString().toLowerCase().indexOf(reveal.text.toLowerCase())
    if (at >= 0) view.dispatch({ selection: { anchor: at, head: at + reveal.text.length }, effects: EditorView.scrollIntoView(at, { y: 'center' }) })
    view.focus()
  }, [reveal, docPath])

  // The continuity panel's Fix the text: the passage is found and rewritten as a suggestion.
  const runToolRef = useRef<((label: string, instruction: string, range?: { from: number; to: number }) => void) | null>(null)
  useEffect(() => {
    const onFix = (e: Event): void => {
      const view = viewRef.current
      const { quote, instruction } = (e as CustomEvent<{ quote: string; instruction: string }>).detail
      if (!view) return
      const at = view.state.doc.toString().indexOf(quote)
      if (at >= 0) runToolRef.current?.(t('Continuity'), instruction, { from: at, to: at + quote.length })
    }
    window.addEventListener(FIX_EVENT, onFix)
    return () => window.removeEventListener(FIX_EVENT, onFix)
  }, [])

  // Stream a tool's output into the suggestion, then switch it to a diff when done.
  useEffect(
    () =>
      window.twilight.onStream((event) => {
        const view = viewRef.current
        if (!view || event.kind !== 'done' || event.nodeId !== request.current?.id) return
        clearStream(event.nodeId)
        view.dispatch({
          effects: updateProposed.of({
            proposed: event.node.text,
            status: event.node.status === 'done' && event.node.text ? 'ready' : 'error',
            error: event.node.error ?? (event.node.text ? undefined : t('The model returned nothing.'))
          })
        })
      }),
    []
  )

  // Pick up edits made outside Tasogare (in Obsidian, say) when the window regains focus, and when
  // you come back to Writing.
  useEffect(() => {
    const onFocus = async (): Promise<void> => {
      const view = viewRef.current
      const open = useWriting.getState().open
      if (!view || !open || useWriting.getState().status !== 'saved') return
      const fresh = await window.twilight.readDoc(open.path).catch(() => null)
      if (!fresh || fresh.mtime === open.mtime || fresh.text === view.state.doc.toString()) return
      // Typed, saved or switched while the file was being read: the next save sorts it out.
      const now = useWriting.getState()
      if (viewRef.current !== view || now.open !== open || now.status !== 'saved') return
      base.current = { folder: fresh.folder, mtime: fresh.mtime, text: fresh.text }
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: fresh.text }, effects: setSuggestion.of(null) })
      useWriting.getState().markSaved(fresh.mtime, fresh.text)
    }
    void onFocus()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [docPath])

  const runTool = (label: string, instruction: string, range?: { from: number; to: number }): void => {
    const view = viewRef.current
    if (!view) return
    const sel = range ?? view.state.selection.main
    if (sel.from === sel.to) return
    const doc = view.state.doc
    const id = crypto.randomUUID()
    request.current = { id, label, instruction }
    setAsking(false)
    setToneOpen(false)
    view.dispatch({
      effects: setSuggestion.of({ from: sel.from, to: sel.to, original: doc.sliceString(sel.from, sel.to), proposed: '', label, status: 'streaming' }),
      selection: { anchor: sel.to } // drop the highlight so the diff reads cleanly
    })
    const unsubscribe = subscribeStream(id, () => {
      const v = viewRef.current
      if (!v || request.current?.id !== id) return unsubscribe()
      if (currentSuggestion(v.state)?.status === 'streaming') v.dispatch({ effects: updateProposed.of({ proposed: readStream(id).text }) })
    })
    void window.twilight.runWritingTool(id, {
      docPath,
      instruction,
      passage: doc.sliceString(sel.from, sel.to),
      before: doc.sliceString(Math.max(0, sel.from - CONTEXT_BEFORE), sel.from),
      after: doc.sliceString(sel.to, Math.min(doc.length, sel.to + CONTEXT_AFTER)),
      manuscript: useWriting.getState().context?.wholeManuscript ? doc.toString() : undefined
    })
  }
  runToolRef.current = runTool

  const retry = (): void => {
    const view = viewRef.current
    const s = view && currentSuggestion(view.state)
    if (!view || !s || !request.current) return
    const { label, instruction } = request.current
    rejectSuggestion(view)
    runTool(label, instruction, { from: s.from, to: s.to })
  }

  const reject = (): void => {
    if (request.current) void window.twilight.stopWritingTool(request.current.id)
    if (viewRef.current) rejectSuggestion(viewRef.current)
    viewRef.current?.focus()
  }

  return (
    <div className="editor-box" ref={box}>
      <div className="editor-host" ref={host} />
      {toolbar && (
        <div
          className="tw-seltool"
          role="toolbar"
          aria-label={t('Writing tools')}
          style={{ top: toolbar.top, left: toolbar.left }}
          onMouseDown={(e) => e.target instanceof HTMLInputElement || e.preventDefault()}
        >
          {asking ? (
            <form
              className="seltool-ask"
              onSubmit={(e) => {
                e.preventDefault()
                const value = new FormData(e.currentTarget).get('ask')?.toString().trim()
                if (value) runTool(t('Ask'), value)
              }}
            >
              <input name="ask" autoFocus placeholder={t('What should change? Enter to run')} onKeyDown={(e) => e.key === 'Escape' && setAsking(false)} />
            </form>
          ) : (
            <>
              <button className="tw-btn tw-btn-ghost tw-btn-sm tw-ask" title={t('Ask (Ctrl+J)')} onClick={() => setAsking(true)}>
                {t('Ask')}
              </button>
              <span className="tw-sep" />
              {TOOLS.map(({ name, ask }) => (
                <button key={ask} className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => runTool(name, ask)}>
                  {name}
                </button>
              ))}
              <span className="tone">
                <button className="tw-btn tw-btn-ghost tw-btn-sm" aria-expanded={toneOpen} onClick={() => setToneOpen((o) => !o)}>
                  {t('Tone')}
                  <ChevronDown size={12} />
                </button>
                {toneOpen && (
                  <div className="tw-menu tone-menu">
                    {TONES.map(({ tone, name, label }) => (
                      <div key={tone} className="tw-menu-item" onClick={() => runTool(label, `Rewrite this passage in a ${tone} tone.`)}>
                        {name}
                      </div>
                    ))}
                  </div>
                )}
              </span>
              <button
                className="tw-btn tw-btn-ghost tw-btn-sm seltool-continuity"
                title={t('Check this passage against documents you pick, or ask about it')}
                onClick={() => {
                  const view = viewRef.current
                  if (!view) return
                  const sel = view.state.selection.main
                  if (sel.from !== sel.to) window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { text: view.state.doc.sliceString(sel.from, sel.to) } }))
                }}
              >
                {t('Continuity')}
              </button>
              <span className="tw-sep" />
              {FORMAT.map((f) => (
                <button
                  key={f.title}
                  className={`tw-btn tw-btn-ghost tw-btn-icon fmt ${f.className}`}
                  title={f.title}
                  aria-label={f.title}
                  onClick={() => viewRef.current && f.run(viewRef.current)}
                >
                  {f.label}
                </button>
              ))}
              <span className="tw-sep" />
              <button className="tw-btn tw-btn-ghost tw-btn-icon" title={t('Undo (Ctrl+Z)')} aria-label={t('Undo')} onClick={() => viewRef.current && undo(viewRef.current)}>
                <UndoIcon size={15} />
              </button>
              <button className="tw-btn tw-btn-ghost tw-btn-icon" title={t('Redo (Ctrl+Y)')} aria-label={t('Redo')} onClick={() => viewRef.current && redo(viewRef.current)}>
                <RedoIcon size={15} />
              </button>
            </>
          )}
        </div>
      )}
      {applied && !bar && (
        <div className="applied-pill" role="status">
          <span>
            {tx('<b>{label}</b> applied', { b: (s) => <b>{s}</b>, label: applied.label })}
          </span>
          <button className="tw-btn tw-btn-sm" onClick={() => revert(applied.id)}>
            {t('Revert')}
          </button>
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Dismiss')} onClick={() => setApplied(null)}>
            <CloseIcon size={14} />
          </button>
        </div>
      )}
      {historyOpen && (
        <aside className="edit-history" aria-label={t('AI edits')}>
          <div className="panel-head">
            <h2 className="t-heading">{t('AI edits this session')}</h2>
            <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Close')} onClick={() => useWriting.getState().toggleHistory()}>
              <CloseIcon />
            </button>
          </div>
          {edits.length === 0 && <p className="field-note">{t('Accepted suggestions appear here, each with a way back.')}</p>}
          {edits.map((e) => (
            <div key={e.id} className={`edit-item edit-${e.state}`}>
              <div className="edit-meta">
                <b>{e.label}</b> · {timeOf(e.at)}
                {e.state === 'reverted' && ` · ${t('reverted')}`}
                {e.state === 'changed' && ` · ${t('edited since')}`}
              </div>
              <div className="edit-text">
                <span className="tw-del">{e.original.length > 140 ? `${e.original.slice(0, 140)}…` : e.original}</span>
              </div>
              <div className="edit-actions">
                {e.state === 'applied' && (
                  <>
                    <button
                      className="tw-btn tw-btn-ghost tw-btn-sm"
                      onClick={() => {
                        const v = viewRef.current
                        if (!v) return
                        v.dispatch({ selection: { anchor: e.from, head: e.to }, scrollIntoView: true })
                        v.focus()
                      }}
                    >
                      {t('Show')}
                    </button>
                    <button className="tw-btn tw-btn-sm" onClick={() => revert(e.id)}>
                      {t('Revert')}
                    </button>
                  </>
                )}
                {e.state === 'changed' && <span className="field-note">{t('Use Ctrl+Z to step back past later typing.')}</span>}
              </div>
            </div>
          ))}
        </aside>
      )}
      {bar && (
        <div className="tw-suggest" role="group" aria-label={t('Suggestion')} style={{ top: bar.top, left: bar.left }} onMouseDown={(e) => e.preventDefault()}>
          {bar.suggestion.status === 'error' ? (
            <span className="suggest-error">{bar.suggestion.error}</span>
          ) : (
            <span>
              <b>{bar.suggestion.label}</b> · {modelName(models, defaultModel)}
              {bar.suggestion.status === 'streaming' && <span className="tw-spin" />}
            </span>
          )}
          <button className="tw-btn tw-btn-sm tw-btn-ghost" onClick={retry}>
            {t('Retry')}
          </button>
          <button className="tw-btn tw-btn-sm" onClick={reject} title={t('Reject (Alt+Backspace)')}>
            {bar.suggestion.status === 'streaming' ? t('Stop') : t('Reject')}
          </button>
          {bar.suggestion.status === 'ready' && (
            <button
              className="tw-btn tw-btn-sm tw-btn-accept"
              aria-label={t('Accept (Alt+Enter)')}
              title={t('Accept (Alt+Enter)')}
              onClick={() => {
                if (viewRef.current) acceptSuggestion(viewRef.current)
                viewRef.current?.focus()
              }}
            >
              {t('Accept')} <span className="tw-kbd accept-kbd">{keyText('Alt+Enter')}</span>
            </button>
          )}
        </div>
      )}
    </div>
  )
}
