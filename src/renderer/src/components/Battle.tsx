import { useEffect, useState, useSyncExternalStore } from 'react'
import { countWords, DEFAULT_CONTINUE, describeSettings, MAX_PASSES, passageOf, passReady, sideCut, sideWriting, tallyBattle, turnError, writerSettings, type BattlePass, type BattleSetup, type BattleSide, type BattleWriter, type WriterSettings } from '@shared/battle'
import { criteriaOf, score, shownText } from '@shared/judge'
import { modelKey, type ModelDefaults } from '@shared/modelDefaults'
import { fallbackText } from '@shared/fallback'
import { formatTokens } from '@shared/pricing'
import type { CacheTtl } from '@shared/types'
import { modal } from '../focus'
import { useJudge } from '../judgeStore'
import { together } from '../typed'
import { useLibrary } from '../libraryStore'
import { renderMarkdown, renderMarkdownLive } from '../markdown'
import { modelName, optionsFor, useStore } from '../store'
import { readStream, subscribeStream } from '../stream'
import { NumberSetting, SamplerSettings } from './ChatSettingsPanel'
import { CloseIcon, PaperclipIcon, PlusIcon, SlidersIcon, StopIcon, TrophyIcon } from './Icons'
import { ModelField } from './ModelPicker'
import { RubricActions } from './Rubrics'
import { AND, number, sentences, t, tn } from '@/words'

// A fresh battle (see @shared/battle): the form that sets one up, and the battle itself, where
// both models write side by side, pass after pass, and the passes you choose are judged.

const LETTERS = ['A', 'B'] as const
const fmt = (v: number | null): string => (v === null ? '–' : score(v))
const WON = { A: t('A won'), B: t('B won'), tie: t('Tie'), close: t('Too close to call') } as const

async function pickText(): Promise<{ name: string; text: string }[]> {
  try {
    return await window.twilight.pickAttachments()
  } catch (err) {
    useJudge.setState({ error: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err) })
    return []
  }
}

// ——— Setting up a battle ———

/** One writer's model settings: what it starts from is that model's usual settings; what is changed here is its own. */
function WriterSettingsDialog({ index, modelDefaults, onClose }: { index: number; modelDefaults: ModelDefaults; onClose: () => void }) {
  const draft = useJudge((s) => s.battleDraft)!
  const update = useJudge((s) => s.updateBattleDraft)
  const models = useStore((s) => s.models)
  const providers = useStore((s) => s.providers)
  const usual = useStore((s) => s.defaults)
  const writer = draft.writers[index]
  const provider = providers.find((p) => p.id === writer.providerId)
  const options = optionsFor(models, providers, writer.providerId, writer.modelId)
  const local = models.find((m) => m.id === writer.modelId && m.providerId === writer.providerId)?.local ?? false
  const [extra, setExtra] = useState(writer.settings?.extraParams ?? '')
  if (!usual) return null
  const shown = writerSettings(usual, modelDefaults[modelKey(writer.providerId, writer.modelId)] ?? {}, writer.settings)
  const set = (patch: WriterSettings): void => {
    const writers = draft.writers.map((w, i) => (i === index ? { ...w, settings: { ...w.settings, ...patch } } : w)) as BattleSetup['writers']
    update({ writers })
  }
  const extraError = (() => {
    if (!extra.trim()) return null
    try {
      const v: unknown = JSON.parse(extra)
      return typeof v === 'object' && v && !Array.isArray(v) ? null : t('Must be a JSON object')
    } catch {
      return t('Not valid JSON yet')
    }
  })()
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog writer-settings" role="dialog" aria-modal="true" {...modal} aria-label={t('Settings for writer {letter}', { letter: LETTERS[index] })}>
        <div className="panel-head">
          <h2 className="t-title">
            {t('Writer {letter} · {model}', { letter: LETTERS[index], model: modelName(models, writer.modelId) })}
          </h2>
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Close')} onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <p className="field-note">{t("How this model is asked in every pass of the battle. It starts from the model's usual settings; what you change here is for this battle only.")}</p>
        <NumberSetting
          label={t('Temperature')}
          value={options.temperature ? (shown.temperature ?? null) : null}
          fallback={0.7}
          min={0}
          max={2}
          step={0.05}
          disabled={options.temperature ? undefined : t('This model doesn’t accept temperature.')}
          onChange={(temperature) => set({ temperature })}
        />
        <NumberSetting
          label={t('Max output tokens')}
          value={shown.maxTokens ?? null}
          fallback={Math.min(16000, options.maxOutput ?? 16000)}
          min={256}
          max={options.maxOutput ?? 128000}
          step={256}
          inputStep={1}
          note={shown.maxTokens ? t('The most one turn can write; Continue goes on from there.') : provider?.kind === 'anthropic' ? t('Off: up to {most} a turn.', { most: Math.min(64000, options.maxOutput ?? 64000) }) : t('Off: the server decides.')}
          onChange={(maxTokens) => set({ maxTokens })}
        />
        {options.caching && (
          <div className="field">
            <label className="check">
              <input type="checkbox" checked={shown.caching ?? true} onChange={(e) => set({ caching: e.target.checked })} />
              <span className="t-label">{t('Prompt caching')}</span>
            </label>
            <select value={shown.cacheTtl ?? '1h'} disabled={shown.caching === false} onChange={(e) => set({ cacheTtl: e.target.value as CacheTtl })}>
              <option value="1h">{t('1 hour (for pauses between turns)')}</option>
              <option value="5m">{t('5 minutes (rapid back-and-forth)')}</option>
            </select>
          </div>
        )}
        {local && shown.samplers && <SamplerSettings samplers={shown.samplers} onChange={(samplers) => set({ samplers })} />}
        <label className="field">
          <span className="field-label">{t('Extra request parameters (JSON)')}</span>
          <textarea
            className="code-input"
            rows={4}
            value={extra}
            placeholder={provider?.kind === 'anthropic' ? '{ "metadata": { "user_id": "me" } }' : '{ "top_k": 40, "min_p": 0.05 }'}
            onChange={(e) => {
              setExtra(e.target.value)
              // Kept as soon as it is a JSON object (or empty); anything else waits until it is.
              try {
                const v: unknown = e.target.value.trim() ? JSON.parse(e.target.value) : {}
                if (typeof v === 'object' && v && !Array.isArray(v)) set({ extraParams: e.target.value })
              } catch {
                // Not JSON yet.
              }
            }}
          />
          <span className={`field-note ${extraError ? 'danger-text' : ''}`}>{extraError ?? t('Merged into the request last, so it can set anything the provider accepts, in its own format.')}</span>
        </label>
        <div className="dialog-actions">
          <button
            className="tw-btn tw-btn-ghost writer-settings-reset"
            disabled={!writer.settings}
            onClick={() => {
              const writers = draft.writers.map((w, i) => (i === index ? { ...w, settings: undefined } : w)) as BattleSetup['writers']
              update({ writers })
              setExtra('')
            }}
          >
            {t("Back to this model's usual settings")}
          </button>
          <button className="tw-btn tw-btn-primary writer-settings-done" disabled={!!extraError} onClick={onClose}>
            {t('Done')}
          </button>
        </div>
      </div>
    </div>
  )
}

function WriterField({ index, modelDefaults }: { index: number; modelDefaults: ModelDefaults }) {
  const draft = useJudge((s) => s.battleDraft)!
  const update = useJudge((s) => s.updateBattleDraft)
  const models = useStore((s) => s.models)
  const providers = useStore((s) => s.providers)
  const [editing, setEditing] = useState(false)
  const writer = draft.writers[index]
  const options = optionsFor(models, providers, writer.providerId, writer.modelId)
  const set = (patch: Partial<BattleWriter>): void => {
    const writers = draft.writers.map((w, i) => (i === index ? { ...w, ...patch } : w)) as BattleSetup['writers']
    update({ writers })
  }
  const own = describeSettings(writer.settings)
  return (
    <>
      <div className="battle-writer" data-writer={LETTERS[index]}>
        <span className={`tw-pane-tag judge-tag-${LETTERS[index].toLowerCase()}`}>{LETTERS[index]}</span>
        <div className="field">
          <span className="field-label">{t('Model')}</span>
          <ModelField
            label={t('Writer {letter} model', { letter: LETTERS[index] })}
            providerId={writer.providerId}
            modelId={writer.modelId}
            onPick={(providerId, modelId) => {
              // The name follows the model until you have given it one of your own. Settings belong
              // to a model, so another model starts from its own usual ones.
              const named = writer.label && writer.label !== modelName(models, writer.modelId)
              const usual = modelDefaults[modelKey(providerId, modelId)]?.effort
              set({ providerId, modelId, effort: typeof usual === 'string' ? usual : null, settings: undefined, ...(named ? {} : { label: modelName(models, modelId) }) })
            }}
          />
        </div>
        {options.efforts.length > 0 ? (
          <label className="field">
            <span className="field-label">{t('Effort')}</span>
            <select value={writer.effort ?? ''} onChange={(e) => set({ effort: e.target.value || null })}>
              <option value="">{options.defaultEffort ? t('Model default ({defaultEffort})', { defaultEffort: options.defaultEffort }) : t('Model default')}</option>
              {options.efforts.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </label>
        ) : (
          <span />
        )}
        <label className="field">
          <span className="field-label">{t('Name in the result')}</span>
          <input className="battle-label" value={writer.label} placeholder={t("e.g. the model's name")} onChange={(e) => set({ label: e.target.value })} />
        </label>
        <button className="tw-btn battle-settings" title={t('Temperature, length and the rest of how this model is asked')} onClick={() => setEditing(true)}>
          <SlidersIcon size={15} />
          {t('Settings')}
        </button>
      </div>
      {writer.settings && <p className="field-note battle-own">{own ? t('Changed for this battle: {changes}', { changes: own }) : t('Changed for this battle')}</p>}
      {editing && <WriterSettingsDialog index={index} modelDefaults={modelDefaults} onClose={() => setEditing(false)} />}
    </>
  )
}

/** Puts a kept prompt in a field: over nothing, or over another kept one; after words you wrote yourself, with a way back. */
function addKept(field: 'authorPrompt' | 'systemPrompt', text: string, others: string[]): void {
  const { battleDraft, updateBattleDraft } = useJudge.getState()
  const typed = battleDraft?.[field] ?? ''
  if (typed === text) return
  if (!typed.trim() || others.includes(typed)) return updateBattleDraft({ [field]: text })
  updateBattleDraft({ [field]: together(typed, text) })
  useStore.getState().offerUndo(t('Added after what you wrote'), async () => useJudge.getState().updateBattleDraft({ [field]: typed }))
}

export function BattleForm() {
  const draft = useJudge((s) => s.battleDraft)!
  const update = useJudge((s) => s.updateBattleDraft)
  const rubrics = useJudge((s) => s.rubrics)
  const models = useStore((s) => s.models)
  const providers = useStore((s) => s.providers)
  const folders = useStore((s) => s.folders)
  const options = optionsFor(models, providers, draft.judgeProviderId, draft.judgeModelId)
  const rubric = rubrics.find((r) => r.id === draft.rubricId) ?? rubrics[0]
  const contextChars = draft.contextDocs.reduce((n, d) => n + d.text.length, 0) + draft.systemPrompt.length + draft.authorPrompt.length
  // Each model's saved defaults: what a writer starts from before anything is changed for it.
  const [modelDefaults, setModelDefaults] = useState<ModelDefaults>({})
  useEffect(() => void window.twilight.listModelDefaults().then(setModelDefaults), [])
  // Your saved prompts and personas (Settings → Personas and prompts), to write from again.
  const prompts = useLibrary((l) => l.prompts)
  const personas = useLibrary((l) => l.personas)
  useEffect(() => void useLibrary.getState().refresh(), [])
  const systemPrompts = [...personas, ...folders].map((x) => x.systemPrompt)
  // The name being given to this prompt as it is saved; null when it is not being saved.
  const [savingAs, setSavingAs] = useState<string | null>(null)
  const sameName = savingAs === null ? undefined : prompts.find((p) => p.name.trim().toLowerCase() === savingAs.trim().toLowerCase())
  const savePrompt = async (): Promise<void> => {
    if (!savingAs?.trim() || !draft.authorPrompt.trim()) return
    if (await useLibrary.getState().savePrompt({ id: sameName?.id ?? '', name: savingAs.trim(), text: draft.authorPrompt })) setSavingAs(null)
  }
  const labels = draft.writers.map((w) => w.label.trim().toLowerCase())
  const problem = !draft.authorPrompt.trim()
    ? t('Write the prompt both models will answer')
    : labels.some((l) => !l)
      ? t('Give both writers a name')
      : labels[0] === labels[1]
        ? t('Give the two writers different names')
        : null

  return (
    <div className="judge-form battle-form">
      <p className="field-note judge-carried">
        {t('Both models write from exactly what is on this page, with no chat behind them. You say when each is finished, run it again as often as you like, and the Judge compares the passes you choose.')}
      </p>
      <label className="field">
        <span className="field-label">{t('Title')}</span>
        <input value={draft.title} placeholder={t('e.g. Harbour scene — two models, fresh')} onChange={(e) => update({ title: e.target.value })} />
      </label>

      <h3 className="settings-section">{t('The two writers')}</h3>
      <WriterField index={0} modelDefaults={modelDefaults} />
      <WriterField index={1} modelDefaults={modelDefaults} />
      <p className="field-note">
        {t("Each writes with that model's usual settings for length and temperature unless you change them under Settings. They are fixed when the battle starts, so every pass is asked the same way. Search, tools and pictures are off, so nothing but this page reaches the writers.")}
      </p>

      <h3 className="settings-section">{t('What both write from')}</h3>
      <div className="field">
        <span className="field-label judge-row">
          {t('Prompt')}
          <span className="chip-actions">
            {prompts.length > 0 && (
              <select
                className="battle-saved-prompts"
                value=""
                aria-label={t('Use a saved prompt')}
                onChange={(e) => {
                  const saved = prompts.find((p) => p.id === e.target.value)
                  if (saved) addKept('authorPrompt', saved.text, prompts.map((p) => p.text))
                }}
              >
                <option value="">{t('Use a saved prompt…')}</option>
                {prompts.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            )}
            <button
              type="button"
              className="chip-action battle-save-prompt"
              disabled={!draft.authorPrompt.trim() || savingAs !== null}
              title={t('Keeps this prompt with your saved prompts, to write from again')}
              onClick={() => setSavingAs('')}
            >
              <PlusIcon size={12} />
              {t('Save this prompt')}
            </button>
          </span>
        </span>
        {savingAs !== null && (
          <div className="battle-save-row">
            <input
              autoFocus
              className="battle-save-name"
              value={savingAs}
              placeholder={t('A name for this prompt')}
              onChange={(e) => setSavingAs(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void savePrompt()
                if (e.key === 'Escape') setSavingAs(null)
              }}
            />
            <button className="tw-btn tw-btn-primary tw-btn-sm battle-save-confirm" disabled={!savingAs.trim()} onClick={() => void savePrompt()}>
              {sameName ? t('Replace') : t('Save')}
            </button>
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => setSavingAs(null)}>
              {t('Cancel')}
            </button>
            <span className="field-note">{sameName ? t('A prompt is already saved under this name; this replaces it.') : t('Saved prompts are changed and removed in Settings, under Personas and prompts.')}</span>
          </div>
        )}
        <textarea className="battle-prompt" aria-label={t('Prompt')} rows={6} value={draft.authorPrompt} placeholder={t('The prompt both models answer')} onChange={(e) => update({ authorPrompt: e.target.value })} />
      </div>
      <div className="field">
        <span className="field-label judge-row">
          {t('Writing system prompt')}
          <span className="chip-actions">
            {personas.length > 0 && (
              <select className="battle-personas" value="" aria-label={t("Use a persona's prompt")} onChange={(e) => {
                const persona = personas.find((p) => p.id === e.target.value)
                if (persona) addKept('systemPrompt', persona.systemPrompt, systemPrompts)
              }}>
                <option value="">{t("Use a persona's prompt…")}</option>
                {personas.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            )}
            {folders.some((f) => f.systemPrompt.trim()) && (
              <select value="" aria-label={t("Use a workspace's prompt")} onChange={(e) => {
                const ws = folders.find((f) => f.id === e.target.value)
                if (ws) addKept('systemPrompt', ws.systemPrompt, systemPrompts)
              }}>
                <option value="">{t("Use a workspace's prompt…")}</option>
                {folders.filter((f) => f.systemPrompt.trim()).map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>
            )}
          </span>
        </span>
        <textarea rows={4} value={draft.systemPrompt} placeholder={t('The system prompt both models are given')} onChange={(e) => update({ systemPrompt: e.target.value })} />
      </div>
      <div className="field">
        <span className="field-label">{t('Reference files (character profiles, series notes…), given to both models and to the judge')}</span>
        <div className="tw-attach">
          {draft.contextDocs.map((d, i) => (
            <span key={`${d.name}-${i}`} className="tw-badge attach-chip">
              <PaperclipIcon size={13} />
              {d.name}
              {AND}
              <span className="attach-size">~{formatTokens(Math.round(d.text.length / 4))}</span>
              <button className="attach-remove" aria-label={t('Remove {name}', { name: d.name })} onClick={() => update({ contextDocs: draft.contextDocs.filter((_, j) => j !== i) })}>
                <CloseIcon size={11} />
              </button>
            </span>
          ))}
          <button className="tw-btn tw-btn-sm" onClick={async () => update({ contextDocs: [...draft.contextDocs, ...(await pickText())] })}>
            <PaperclipIcon size={14} />
            {t('Attach files')}
          </button>
        </div>
        <span className="field-note">{t('About {size} tokens go to each model at the start of every pass.', { size: formatTokens(Math.round(contextChars / 4)) })}</span>
      </div>
      <label className="field">
        <span className="field-label">{t('What Continue sends')}</span>
        <input value={draft.continueText} placeholder={DEFAULT_CONTINUE} onChange={(e) => update({ continueText: e.target.value })} />
        <span className="field-note">{t('Each side has its own Continue, for when it stops before the prompt is done. Both are sent these same words.')}</span>
      </label>

      <h3 className="settings-section">{t('Judge')}</h3>
      <div className="judge-settings">
        <div className="field">
          <span className="field-label">{t('Judge model')}</span>
          <ModelField
            label={t('Judge model')}
            providerId={draft.judgeProviderId}
            modelId={draft.judgeModelId}
            onPick={(judgeProviderId, judgeModelId) => update({ judgeProviderId, judgeModelId, effort: null })}
          />
        </div>
        {options.efforts.length > 0 && (
          <label className="field">
            <span className="field-label">{t('Effort')}</span>
            <select value={draft.effort ?? ''} onChange={(e) => update({ effort: e.target.value || null })}>
              <option value="">{options.defaultEffort ? t('Model default ({defaultEffort})', { defaultEffort: options.defaultEffort }) : t('Model default')}</option>
              {options.efforts.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </label>
        )}
        <div className="field">
          <span className="field-label judge-row">
            {t('Rubric')}
            <RubricActions rubric={rubric} onPick={(id) => update({ rubricId: id })} />
          </span>
          <select className="battle-rubric" aria-label={t('Rubric')} value={draft.rubricId} onChange={(e) => update({ rubricId: e.target.value })}>
            {rubrics.map((r) => <option key={r.id} value={r.id}>{shownText(r, r.name)}</option>)}
          </select>
        </div>
      </div>
      {rubric && <p className="field-note">{sentences(shownText(rubric, rubric.description), tn('{n} criteria: {names}.', rubric.criteria.length, { one: '{n} criterion: {names}.', names: criteriaOf(rubric) }), t('Every pass is judged with the rubric as it is now.'))}</p>}
      <label className="field">
        <span className="field-label">{t('Anything else to ask the judge (optional)')}</span>
        <textarea rows={2} value={draft.extraInstructions} onChange={(e) => update({ extraInstructions: e.target.value })} />
      </label>
      <label className="check">
        <input type="checkbox" checked={draft.bothOrders} onChange={(e) => update({ bothOrders: e.target.checked })} />
        {t('Judge each pass twice with the order swapped (judges tend to favour whichever passage comes first)')}
      </label>

      <div className="dialog-actions">
        <button className="tw-btn tw-btn-ghost" onClick={() => useJudge.getState().cancel()}>
          {t('Cancel')}
        </button>
        <button className="tw-btn tw-btn-primary battle-start" disabled={!!problem} title={problem ?? undefined} onClick={() => void useJudge.getState().startBattle()}>
          {t('Start the battle')}
        </button>
      </div>
    </div>
  )
}

// ——— The battle ———

/** The turn being written now, as it streams. */
function LiveTurn({ nodeId }: { nodeId: string }) {
  const subscribe = (cb: () => void): (() => void) => subscribeStream(nodeId, cb)
  const live = useSyncExternalStore(subscribe, () => readStream(nodeId).text)
  return live ? (
    <div className="md battle-live" dangerouslySetInnerHTML={{ __html: renderMarkdownLive(live) }} />
  ) : (
    <div className="msg-pending">
      <span className="tw-spin" /> {t('Writing||going on now')}
    </div>
  )
}

function SidePanel({ id, pass, index, side, writer, judged }: { id: string; pass: number; index: number; side: BattleSide; writer: BattleWriter; judged: boolean }) {
  const models = useStore((s) => s.models)
  const [confirming, setConfirming] = useState(false)
  const run = useJudge((s) => s.battleDo)
  const api = window.twilight
  const writing = sideWriting(side)
  const written = passageOf({ ...side, turns: side.turns.filter((t) => t.status !== 'streaming') })
  const parts = side.turns.filter((t) => t.text.trim() || t.status === 'streaming').length
  const last = side.turns.at(-1)
  const letter = LETTERS[index]
  const fell = side.turns.find((t) => t.usage?.fallback)?.usage?.fallback
  const fellAll = side.turns.filter((t) => t.text.trim()).every((t) => t.usage?.fallback)
  useEffect(() => setConfirming(false), [pass, writing, side.finished])
  return (
    <section className={`battle-side battle-side-${letter.toLowerCase()} ${side.finished ? 'battle-locked' : ''}`} data-side={letter}>
      <header className="battle-side-head">
        <span className={`tw-pane-tag judge-tag-${letter.toLowerCase()}`}>{letter}</span>
        {AND}
        <span className="battle-side-name">{writer.label}</span>
        {AND}
        <span className="battle-side-meta">
          {writing ? `${t('Writing…')} · ` : ''}
          {tn('{n} words', countWords(written), { one: '{n} word' })}
          {parts > 1 ? ` · ${tn('{n} parts', parts, { one: '{n} part' })}` : ''}
          {writer.label !== modelName(models, writer.modelId) ? ` · ${modelName(models, writer.modelId)}` : ''}
        </span>
      </header>
      {/* A fallback wrote some of this side: the comparison is not of the model chosen. */}
      {fell && (
        <p className="msg-fallback-why battle-fallback">
          {fellAll
            ? t('All of this pass was written by {wrote}, not {asked}.', { wrote: modelName(models, fell.to), asked: modelName(models, fell.from) })
            : t('Part of this pass was written by {wrote}, not {asked}.', { wrote: modelName(models, fell.to), asked: modelName(models, fell.from) })}{' '}
          {fallbackText(fell, (id) => modelName(models, id))}
        </p>
      )}
      <div className="battle-text">
        {written && <div className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(`${id}:${pass}:${index}`, written) }} />}
        {writing && <LiveTurn nodeId={`${id}:${pass}:${index}:${side.turns.length - 1}`} />}
        {!written && !writing && <p className="field-note">{t('Nothing written yet.')}</p>}
      </div>
      {last?.error && !writing && (
        <div className="tw-msg-error">
          <strong>{last.status === 'stopped' ? t('Stopped.') : t('Problem.')}</strong> {turnError(last.error)}
        </div>
      )}
      {!writing && !side.finished && sideCut(side) && (
        <p className="field-note battle-cut">{t('This turn stopped at the output limit, so it may be mid-sentence. Continue goes on from there.')}</p>
      )}
      <footer className="battle-side-foot">
        {writing ? (
          <button className="tw-btn tw-btn-sm battle-stop" onClick={() => void api.stopBattleSide(id, pass, index)}>
            <StopIcon size={14} />
            {t('Stop')}
          </button>
        ) : (
          <>
            <button
              className="tw-btn tw-btn-sm battle-continue"
              disabled={side.finished}
              title={side.finished ? t('Marked finished: untick Finished to go on') : written ? t('Asks this side to go on from where it stopped') : t('Has this side write again')}
              onClick={() => void run(() => api.continueBattleSide(id, pass, index))}
            >
              {written ? t('Continue') : t('Try again')}
            </button>
            {written &&
              (confirming ? (
                <button className="tw-btn tw-btn-sm danger-text battle-redo" onClick={() => void run(() => api.redoBattleSide(id, pass, index))}>
                  {t('Discard this and write again')}
                </button>
              ) : (
                <button className="tw-btn tw-btn-ghost tw-btn-sm battle-redo" disabled={side.finished} title={t('Throws away what this side wrote in this pass and has it write again')} onClick={() => setConfirming(true)}>
                  {t('Start again')}
                </button>
              ))}
          </>
        )}
        <span className="tw-spacer" />
        <label className="check battle-finished" title={judged ? t('This pass has been judged as it stands') : t('Locks this side: it can no longer be continued or started again until you untick this')}>
          <input
            type="checkbox"
            checked={side.finished}
            disabled={writing || (!side.finished && !written)}
            onChange={(e) => void run(() => api.setBattleFinished(id, pass, index, e.target.checked))}
          />
          {t('Finished')}
        </label>
      </footer>
    </section>
  )
}

/** A pass's state in a couple of words, for its tab and its tick box. */
function passState(pass: BattlePass, judged: boolean, judging: boolean): string {
  if (pass.sides.some(sideWriting)) return t('writing||a pass')
  if (judging) return t('judging||a pass')
  if (judged) return t('judged||a pass')
  return passReady(pass) ? t('finished||a pass') : t('not finished||a pass')
}

export function BattleScreen() {
  const view = useJudge((s) => s.battle)!
  const run = useJudge((s) => s.battleDo)
  const models = useStore((s) => s.models)
  const { battle, judgments } = view
  const { setup } = battle
  const [tab, setTab] = useState(battle.passes.length - 1)
  // Which passes the next judging and the averages take in; a new pass is in until unticked.
  const [left, setLeft] = useState<Set<number>>(new Set())
  const [showSetup, setShowSetup] = useState(false)
  useEffect(() => setTab(battle.passes.length - 1), [battle.id, battle.passes.length])
  const at = Math.min(tab, battle.passes.length - 1)
  const pass = battle.passes[at]
  const chosen = battle.passes.map((_, i) => i).filter((i) => !left.has(i))
  const ready = chosen.filter((i) => passReady(battle.passes[i]))
  const toJudge = ready.filter((i) => !judgments[i])
  const judging = (i: number): boolean => !!judgments[i]?.runs.some((r) => r.status === 'streaming')
  const judged = chosen.flatMap((i) => (judgments[i] ? [{ pass: i, judgment: judgments[i] }] : []))
  const tally = tallyBattle(battle.rubric, judged)
  const lastWriting = battle.passes.at(-1)?.sides.some(sideWriting) ?? false
  const api = window.twilight
  const names = setup.writers.map((w) => w.label)
  const who = (side: 'A' | 'B'): string => `${side} · ${names[side === 'A' ? 0 : 1]}`

  return (
    <div className="judge-result battle" data-battle={battle.id}>
      <p className="ins-note battle-about">
        {setup.contextDocs.length
          ? tn('{a} against {b}, written fresh from the same prompt and {n} reference files', setup.contextDocs.length, { one: '{a} against {b}, written fresh from the same prompt and {n} reference file', a: names[0], b: names[1] })
          : t('{a} against {b}, written fresh from the same prompt', { a: names[0], b: names[1] })}{' '}
        · {t('judged by {model} with {rubric}', { model: modelName(models, setup.judgeModelId), rubric: shownText(battle.rubric, battle.rubric.name) })}{' '}
        <button className="link-btn" aria-expanded={showSetup} onClick={() => setShowSetup((o) => !o)}>
          {showSetup ? t('Hide what they write from') : t('Show what they write from')}
        </button>
      </p>
      {showSetup && (
        <section className="ins-card battle-setup">
          <h3 className="ins-card-title">{t('Prompt')}</h3>
          <p className="battle-setup-text">{setup.authorPrompt}</p>
          {setup.systemPrompt.trim() && (
            <>
              <h3 className="ins-card-title">{t('Writing system prompt')}</h3>
              <p className="battle-setup-text">{setup.systemPrompt}</p>
            </>
          )}
          {setup.contextDocs.length > 0 && (
            <>
              <h3 className="ins-card-title">{t('Reference files')}</h3>
              <p className="battle-setup-text">{setup.contextDocs.map((d) => d.name).join(', ')}</p>
            </>
          )}
          <h3 className="ins-card-title">{t('Writers')}</h3>
          <ul className="battle-setup-writers">
            {setup.writers.map((w, i) => (
              <li key={i}>
                {LETTERS[i]} · {w.label}: {modelName(models, w.modelId)}
                {w.effort ? ` · ${t('effort {level}', { level: w.effort })}` : ''}
                {describeSettings(w.settings) ? ` · ${describeSettings(w.settings)}` : ''}
              </li>
            ))}
          </ul>
          <p className="field-note">{t('Continue sends: {words}', { words: setup.continueText })}</p>
        </section>
      )}

      <div className="battle-passes">
        <div className="tw-seg" role="tablist" aria-label={t('Passes')}>
          {battle.passes.map((p, i) => (
            <button key={i} role="tab" aria-pressed={at === i} className="battle-pass-tab" title={passState(p, !!judgments[i], judging(i))} onClick={() => setTab(i)}>
              {t('Pass {place}', { place: i + 1 })}
            </button>
          ))}
        </div>
        <button
          className="tw-btn tw-btn-sm battle-new-pass"
          disabled={lastWriting || battle.passes.length >= MAX_PASSES}
          title={
            battle.passes.length >= MAX_PASSES
              ? t('A battle takes up to {most} passes', { most: MAX_PASSES })
              : lastWriting
                ? t('This pass is still being written')
                : t('Both models write from the same prompt again, fresh: nothing of the earlier passes reaches them')
          }
          onClick={() => void run(() => api.addBattlePass(battle.id))}
        >
          <PlusIcon />
          {t('Pass {place}', { place: battle.passes.length + 1 })}
        </button>
        <span className="field-note battle-pass-state">{t('Pass {place}: {state}', { place: at + 1, state: passState(pass, !!judgments[at], judging(at)) })}</span>
      </div>

      <div className="battle-sides">
        {pass.sides.map((side, i) => (
          <SidePanel key={`${at}:${i}`} id={battle.id} pass={at} index={i} side={side} writer={setup.writers[i]} judged={!!judgments[at]} />
        ))}
      </div>

      <section className="ins-card battle-judge">
        <h3 className="ins-card-title">{t('Judge')}</h3>
        <div className="battle-picks">
          {battle.passes.map((p, i) => (
            <label key={i} className="check battle-pick" data-pass={i + 1}>
              <input
                type="checkbox"
                checked={!left.has(i)}
                onChange={(e) => {
                  const next = new Set(left)
                  if (e.target.checked) next.delete(i)
                  else next.add(i)
                  setLeft(next)
                }}
              />
              {t('Pass {place}', { place: i + 1 })}
              {AND}
              <span className="battle-pick-state">{passState(p, !!judgments[i], judging(i))}</span>
            </label>
          ))}
          <span className="tw-spacer" />
          <button
            className="tw-btn tw-btn-primary battle-judge-run"
            disabled={!ready.length || ready.some(judging)}
            title={!ready.length ? t('Tick Finished on both sides of a pass to judge it') : undefined}
            onClick={() => void run(() => api.judgeBattle(battle.id, toJudge.length ? toJudge : ready))}
          >
            <TrophyIcon />
            {toJudge.length === 1
              ? t('Judge pass {place}', { place: toJudge[0] + 1 })
              : toJudge.length
                ? tn('Judge {n} passes', toJudge.length, { one: 'Judge {n} pass' })
                : ready.length === 1
                  ? t('Judge it again')
                  : ready.length
                    ? t('Judge them again')
                    : t('Judge||the button')}
          </button>
        </div>
        <p className="field-note">
          {sentences(
            setup.bothOrders
              ? t('Each pass is judged as its own blind comparison of what the two wrote in that pass, in both orders, and the judge is told which pass it is.')
              : t('Each pass is judged as its own blind comparison of what the two wrote in that pass, and the judge is told which pass it is.'),
            t('The ticked passes are averaged below. A pass can be judged once both of its sides are marked Finished.')
          )}
        </p>
      </section>

      {tally.passes.length > 0 && (
        <section className="verdict battle-result" data-winner={tally.winner ?? ''}>
          <div className="verdict-head">
            <h2 className="t-title">
              {tally.counted === 0
                ? t('Judging…')
                : tally.winner === 'tie'
                  ? t('Level on average')
                  : tally.winner
                    ? t('{side} is ahead on average', { side: who(tally.winner) })
                    : t('No verdict yet')}
            </h2>
            <span className="field-note">
              {tn('{counted} of {n} passes counted', tally.passes.length, { one: '{counted} of {n} pass counted', counted: tally.counted })}
            </span>
          </div>
          <div className="verdict-scores">
            <div>
              <span className="tw-pane-tag judge-tag-a">A</span> <b>{fmt(tally.averageA)}</b>
            </div>
            <div>
              <span className="tw-pane-tag judge-tag-b">B</span> <b>{fmt(tally.averageB)}</b>
            </div>
          </div>
          <table className="criteria-table battle-table">
            <thead>
              <tr>
                <th>{t('Pass')}</th>
                <th>{who('A')}</th>
                <th>{who('B')}</th>
                <th>{t('Verdict')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {tally.passes.map((p) => (
                <tr key={p.pass} data-pass={p.pass + 1}>
                  <td>{t('Pass {place}', { place: p.pass + 1 })}</td>
                  <td className="num">{fmt(p.overallA)}</td>
                  <td className="num">{fmt(p.overallB)}</td>
                  <td>{p.running ? t('Judging…') : p.winner ? WON[p.winner] : t('No verdict')}</td>
                  <td>
                    <button className="link-btn" onClick={() => void useJudge.getState().open(p.judgmentId)}>
                      {t('Read the report')}
                    </button>
                  </td>
                </tr>
              ))}
              {tally.counted > 1 && (
                <tr className="battle-average">
                  <td>{t('Average')}</td>
                  <td className="num">{fmt(tally.averageA)}</td>
                  <td className="num">{fmt(tally.averageB)}</td>
                  <td>
                    {tally.winsA}–{tally.winsB}
                    {tally.drawn ? ` · ${tn('{n} too close', tally.drawn, { one: '{n} too close' })}` : ''}
                  </td>
                  <td />
                </tr>
              )}
            </tbody>
          </table>
          {tally.notes.length > 0 && (
            <ul className="battle-notes">
              {tally.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tally.counted > 0 && (
        <table className="criteria-table">
          <thead>
            <tr>
              <th>{tally.counted > 1 ? t('Criterion (averaged)') : t('Criterion')}</th>
              <th>{t('Weight')}</th>
              <th>A</th>
              <th>B</th>
            </tr>
          </thead>
          <tbody>
            {tally.criteria.map((c) => (
              <tr key={c.id} className={c.A === null && c.B === null ? 'criterion-na' : ''}>
                <td>{shownText(battle.rubric, c.name)}</td>
                <td className="num">{number(c.weight)}</td>
                {(['A', 'B'] as const).map((side) => (
                  <td key={side}>
                    <div className="score">
                      <div className="score-track">
                        <div className={`score-fill score-${side.toLowerCase()}`} style={{ width: `${c[side] === null ? 0 : (c[side] as number) * 10}%` }} />
                      </div>
                      <span className="score-num">{fmt(c[side])}</span>
                    </div>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
