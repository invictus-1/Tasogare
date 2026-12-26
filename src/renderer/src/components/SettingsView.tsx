import { Studio } from '../afterglow/Studio'
import { saveCompactionSettings, useCompactionSettings } from './Compaction'
import { ExtrasSettings } from './ExtrasSettings'
import { ThemePicker } from './ThemePicker'
import { BackgroundPicker, ChatTextPicker, MotionPicker, ScrollFxPicker, ThemeBuilder } from './LookSettings'
import { useEffect, useMemo, useState } from 'react'
import { ShortcutsSection } from './ShortcutsSection'
import { PricesSection } from './PricesSection'
import { LibrarySection } from './LibrarySection'
import { RubricSettings } from './Rubrics'
import { UsageSection } from './UsageSection'
import type { ModelInfo, ProviderConfig } from '@shared/types'
import { readGameFormat, writeGameFormat } from '../gameFormatSettings'
import { useStore } from '../store'
import { useWriting } from '../writingStore'
import { panel } from '../focus'
import { savedTheme, setTheme, type Theme } from '../theme'
import { readHidden, writeHidden } from './ChatSettingsPanel'
import { readChatsOpenLast, writeChatsOpenLast } from '../commands'
import { readStartWith, writeStartWith, type StartWith } from '../startPage'
import { ProblemsSection } from './ProblemsSection'
import { RoadmapSection } from './RoadmapSection'
import { UpdatesSection } from './UpdatesSection'
import { ToolsSection } from './ToolsSection'
import { DataSection } from './DataSection'
import { LibraryCard } from './LibraryCard'
import { LocalModelsSection } from './LocalModelsSection'
import { VoiceSection } from './VoiceSection'
import { ChipIcon, CloseIcon, CloudIcon, PenIcon, PlusIcon, RefreshIcon, TrashIcon } from './Icons'
import { WrappedSection } from './WrappedSettings'
import { LanguagePicker } from './LanguagePicker'
import { AND, date, said, sentences, t, tn, tx } from '@/words'

// The Settings page: a section list on the left, one section on the right. Each section opens
// with a line saying what it's for.

type Section = 'providers' | 'local' | 'tools' | 'voice' | 'prices' | 'usage' | 'general' | 'appearance' | 'library' | 'rubrics' | 'writing' | 'wrapped' | 'data' | 'shortcuts' | 'extras' | 'updates' | 'problems' | 'roadmap' | 'about'

// Grouped by what people come looking for: how the app behaves and looks, what you write with,
// the models, and Tasogare itself. Each page holds one kind of thing, named the way you'd ask for it.
const SECTIONS: { id: Section; group: string; label: string; description: string }[] = [
  { id: 'general', group: 'App', label: t('General'), description: t("What Tasogare opens with and how chats behave: what the Chat button opens, the cache line, long chats, Claude's fallback, the ready signal, spelling, and Game Format for copying replies into a game.") },
  { id: 'appearance', group: 'App', label: t('Appearance'), description: t('How Tasogare looks: the theme, a background, motion, the size of chat text and the colours of bold and italic words.') },
  { id: 'data', group: 'App', label: t('Data'), description: t('Where Tasogare keeps your chats and settings, backups you can go back to, moving it all, and request logs.') },
  { id: 'voice', group: 'App', label: t('Voice'), description: t('Replies read aloud in a voice Windows already has, and dictation into the message box, transcribed on this PC by whisper.cpp. Nothing is sent anywhere.') },
  { id: 'shortcuts', group: 'App', label: t('Keyboard shortcuts'), description: t('Every shortcut Tasogare knows, and your own bindings.') },
  { id: 'extras', group: 'App', label: t('Extras'), description: t('Just for fun: the sky through the day and the scene under it, weather, small motions, celebrations and scroll particles. None of them change how anything works; each has its own switch.') },
  { id: 'library', group: 'Writing', label: t('Personas and prompts'), description: t('Your personas and prompts. A persona starts a chat with its instructions; a prompt goes into the message box from the composer.') },
  { id: 'rubrics', group: 'Writing', label: t('Judge rubrics'), description: t('What the Judge scores against. Change your own rubrics, copy the built-in one, and move them between installs as files.') },
  { id: 'writing', group: 'Writing', label: t('Documents'), description: t('Where your documents live, and the document library that finds passages for your messages. Point it at an Obsidian vault and both apps edit the same files.') },
  { id: 'wrapped', group: 'Writing', label: t('Wrapped'), description: t('Your year in writing, each December. Open any year again, at any time of year, and see your years side by side.') },
  { id: 'providers', group: 'Models', label: t('Model providers'), description: t('Connect cloud APIs and local servers, test them, and choose which models appear in the picker.') },
  { id: 'local', group: 'Models', label: t('Models on this PC'), description: t('Find models on Hugging Face, see which sizes this PC can run, download them, and run them with llama.cpp. Nothing leaves this PC once a model is here.') },
  { id: 'tools', group: 'Models', label: t('Tools'), description: t('MCP servers that give chats tools, and the model that makes pictures. Each is switched on per chat in the Tools menu.') },
  { id: 'prices', group: 'Models', label: t('Prices'), description: t('What replies cost: your own prices per model, and the built-in ones. A cost the provider reports itself comes first.') },
  { id: 'usage', group: 'Models', label: t('Usage'), description: t('Tokens and spend over time, by model and by chat, counted from every reply and Judge run.') },
  { id: 'updates', group: 'About', label: t('Updates'), description: t('Your version, new releases, and rolling back to an earlier one. The daily check is the only request Tasogare makes on its own.') },
  { id: 'problems', group: 'About', label: t('Problems'), description: t("When something goes wrong, Tasogare writes down what, where and when, so it's easier to fix. It never writes down what you or a model wrote, names of stories, files or folders, or keys. The list stays on this PC, and entries older than 30 days are removed.") },
  { id: 'roadmap', group: 'About', label: t('Roadmap'), description: t('What has shipped, what comes next, and the ideas further out.') },
  { id: 'about', group: 'About', label: t('About'), description: t('Version, and the welcome again.') }
]

/** The headings of the list on the left. */
const GROUPS: Record<string, string> = { App: t('App'), Writing: t('Writing'), Models: t('Models'), About: t('About') }

const BUILT_IN = new Set(['anthropic', 'ollama', 'lmstudio'])

/** One-click starting points for the "Add provider" form. */
const PRESETS = [
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { name: 'llama.cpp', baseUrl: 'http://localhost:8080/v1' },
  { name: 'vLLM', baseUrl: 'http://localhost:8000/v1' }
]

/** The provider with these models shown or hidden in the picker (converting the older hidden list). */
function showModels(provider: ProviderConfig, ids: string[], show: boolean): ProviderConfig {
  const all = useStore.getState().models.filter((m) => m.providerId === provider.id)
  const shown = new Set(provider.shownModels ?? all.filter((m) => !m.hidden).map((m) => m.id))
  for (const id of ids) show ? shown.add(id) : shown.delete(id)
  return { ...provider, shownModels: [...shown], hiddenModels: undefined }
}

const saveProvider = async (provider: ProviderConfig, apiKey?: string): Promise<void> => {
  useStore.getState().setProviders(await window.twilight.saveProvider(provider, apiKey))
  await useStore.getState().refreshModels(true)
  useStore.getState().setProviders(await window.twilight.listProviders())
}

// ——— Providers ———

function ModelRow({ provider, model }: { provider: ProviderConfig; model: ModelInfo }) {
  const [renaming, setRenaming] = useState(false)
  const toggleHidden = (): void => void saveProvider(showModels(provider, [model.id], model.hidden ?? false))
  return (
    <div className={`model-row ${model.hidden ? 'model-hidden' : ''}`}>
      <label className="check" title={model.hidden ? t('Hidden from the model picker') : t('Shown in the model picker')}>
        <input type="checkbox" checked={!model.hidden} onChange={toggleHidden} aria-label={t('Show {name} in the model picker', { name: model.name })} />
      </label>
      <div className="model-main">
        {renaming ? (
          <input
            className="tw-conv-edit"
            autoFocus
            defaultValue={model.name}
            onBlur={(e) => {
              setRenaming(false)
              const label = e.currentTarget.value.trim()
              const labels = { ...(provider.labels ?? {}) }
              if (!label || label === (model.originalName ?? model.id)) delete labels[model.id]
              else labels[model.id] = label
              void saveProvider({ ...provider, labels })
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        ) : (
          <div className="model-name">
            {model.name}
            {model.originalName && model.originalName !== model.id && <span className="field-note"> ({model.originalName})</span>}
            <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Rename {name}', { name: model.name })} title={t('Rename')} onClick={() => setRenaming(true)}>
              <PenIcon size={13} />
            </button>
          </div>
        )}
        <div className="model-id">
          <code>{model.id}</code>
          {model.contextWindow ? <span> · {t('{size} context', { size: `${Math.round(model.contextWindow / 1000)}k` })}</span> : null}
          {model.options?.maxOutput ? <span> · {t('{size} output', { size: `${Math.round(model.options.maxOutput / 1000)}k` })}</span> : null}
          {model.custom && <span> · {t('added by hand')}</span>}
        </div>
        <div className="model-caps">
          {(model.capabilities ?? ['Text']).map((c) => (
            <span key={c} className="tw-badge cap-badge">
              {t(c)}
              {AND}
            </span>
          ))}
          {model.options && model.options.efforts.length > 0 && (
            <span className="tw-badge cap-effort" title={model.options.effortsFromProvider ? t('Levels reported by the provider') : t('Standard level names')}>
              {t('effort: {levels}', { levels: model.options.efforts.join(' · ') })}
            </span>
          )}
        </div>
      </div>
      {model.custom && (
        <button
          className="tw-btn tw-btn-ghost tw-btn-icon"
          aria-label={t('Remove {id}', { id: model.id })}
          onClick={() => void saveProvider({ ...provider, customModels: (provider.customModels ?? []).filter((id) => id !== model.id) })}
        >
          <TrashIcon size={14} />
        </button>
      )}
    </div>
  )
}

const providerIcon = (provider: ProviderConfig): React.ReactElement =>
  provider.kind === 'anthropic' || !/localhost|127\.0\.0\.1/.test(provider.baseUrl ?? '') ? <CloudIcon className="muted" /> : <ChipIcon className="muted" />

/** A provider in the list on the left: name, kind, how it's doing, and its on/off switch. */
function ProviderListItem({ provider, selected, onSelect }: { provider: ProviderConfig; selected: boolean; onSelect: () => void }) {
  const count = useStore((s) => s.models.filter((m) => m.providerId === provider.id).length)
  const status = provider.status
  return (
    <div className={`provider-item ${selected ? 'selected' : ''} ${provider.enabled ? '' : 'off'}`} role="button" tabIndex={0} aria-current={selected || undefined} aria-label={said(provider.name, provider.reviewAddress ? t('Check address') : provider.enabled ? tn('{n} models', count, { one: '{n} model' }) : t('Off'))} onClick={onSelect} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onSelect())}>
      <span className="provider-item-icon">{providerIcon(provider)}</span>
      <span className="provider-item-text">
        <span className="provider-name">{provider.name}</span>
        <span className="provider-item-meta">
          <span className={`provider-dot ${status ? (status.ok ? 'ok' : 'bad') : ''}`} />
          {provider.reviewAddress ? t('Check address') : provider.enabled ? tn('{n} models', count, { one: '{n} model' }) : t('Off')}
        </span>
      </span>
      <label className="switch" onClick={(e) => e.stopPropagation()} title={provider.enabled ? t('On') : t('Off')}>
        <input type="checkbox" disabled={provider.reviewAddress} checked={provider.enabled} aria-label={t('{name} on', { name: provider.name })} onChange={(e) => void saveProvider({ ...provider, enabled: e.target.checked })} />
        <span className="switch-track" />
      </label>
    </div>
  )
}

/**
 * A provider's API keys: the saved ones by name, one in use, and a place to add another. With none
 * saved it is the one field to paste a key into.
 */
function ProviderKeys({ provider, test }: { provider: ProviderConfig; test(): Promise<void> }) {
  const keys = provider.keys ?? []
  const anthropic = provider.kind === 'anthropic'
  const [adding, setAdding] = useState(false)
  const [key, setKey] = useState('')
  const [name, setName] = useState('')
  const [renaming, setRenaming] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const apply = async (change: Promise<ProviderConfig[]>): Promise<void> => {
    useStore.getState().setProviders(await change)
    await test()
  }
  const close = (): void => {
    setAdding(false)
    setKey('')
    setName('')
  }
  return (
    <div className="field provider-keys">
      <span className="field-label">
        {keys.length > 1 ? t('API keys') : t('API key')} {!anthropic && !keys.length && t('(optional for local servers)')}
      </span>
      {keys.length > 0 && (
        <div className="key-list" role="radiogroup" aria-label={t('{name} API key in use', { name: provider.name })}>
          {keys.map((k) => (
            <div key={k.id} className={`key-row ${k.active ? 'active' : ''}`}>
              {renaming === k.id ? (
                <input
                  className="tw-conv-edit"
                  autoFocus
                  defaultValue={k.name}
                  aria-label={t('Name for {name}', { name: k.name })}
                  onBlur={(e) => {
                    setRenaming(null)
                    void window.twilight.renameProviderKey(provider.id, k.id, e.currentTarget.value).then(useStore.getState().setProviders)
                  }}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                />
              ) : (
                <label className="key-pick" title={k.active ? t('In use') : t('Use this key')}>
                  <input type="radio" name={`key-${provider.id}`} checked={k.active} onChange={() => void apply(window.twilight.useProviderKey(provider.id, k.id))} />
                  <span className="key-name">{k.name}</span>
                  {k.tail && <code className="key-tail">…{k.tail}</code>}
                </label>
              )}
              {removing === k.id ? (
                <>
                  <button
                    className="tw-btn tw-btn-sm tw-btn-danger"
                    type="button"
                    onClick={() => {
                      setRemoving(null)
                      void apply(window.twilight.removeProviderKey(provider.id, k.id))
                    }}
                  >
                    {t('Remove key')}
                  </button>
                  <button className="tw-btn tw-btn-sm tw-btn-ghost" type="button" onClick={() => setRemoving(null)}>
                    {t('Keep')}
                  </button>
                </>
              ) : (
                <>
                  {k.active && keys.length > 1 && <span className="key-in-use">{t('In use')}</span>}
                  <button className="tw-btn tw-btn-ghost tw-btn-icon" type="button" aria-label={t('Rename {name}', { name: k.name })} title={t('Rename')} onClick={() => setRenaming(k.id)}>
                    <PenIcon size={13} />
                  </button>
                  <button className="tw-btn tw-btn-ghost tw-btn-icon" type="button" aria-label={t('Remove {name}', { name: k.name })} title={t('Remove')} onClick={() => setRemoving(k.id)}>
                    <CloseIcon size={13} />
                  </button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
      {keys.length > 0 && !adding ? (
        <button className="tw-btn tw-btn-sm key-add" type="button" onClick={() => setAdding(true)}>
          {t('Add another key')}
        </button>
      ) : (
        <form
          className="key-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!key.trim()) return
            void apply(window.twilight.addProviderKey(provider.id, name, key))
            close()
          }}
        >
          <input value={name} maxLength={40} placeholder={t('Name (optional)')} aria-label={t('Key name')} onChange={(e) => setName(e.target.value)} />
          <div className="field-inline">
            <input type="password" value={key} autoComplete="off" aria-label={t('API key')} placeholder={anthropic ? 'sk-ant-api…' : t('Paste key')} onChange={(e) => setKey(e.target.value)} />
            <button className="tw-btn tw-btn-sm" type="submit" disabled={!key.trim()}>
              {t('Save')}
            </button>
            {keys.length > 0 && (
              <button className="tw-btn tw-btn-sm tw-btn-ghost" type="button" onClick={close}>
                {t('Cancel')}
              </button>
            )}
          </div>
        </form>
      )}
      {keys.length > 1 ? (
        <span className="field-note">
          {sentences(
            t("Every chat and tool uses the key picked here. Ctrl+K switches too: type the key's name."),
            anthropic && t('Accounts and workspaces keep separate caches, so after a switch the next message in a chat may be read at full price.')
          )}
        </span>
      ) : (
        anthropic && <span className="field-note">{t("An API key from console.anthropic.com → API keys, kept encrypted. A Claude subscription can't be used here.")}</span>
      )}
    </div>
  )
}

/** The selected provider: connection on top, then its models as a grid. */
function ReviewProvider({ provider }: { provider: ProviderConfig }) {
  const expected = provider.baseUrl ?? ''
  const [address, setAddress] = useState(expected || (provider.kind === 'anthropic' ? 'https://api.anthropic.com/' : ''))
  const [problem, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const target = URL.canParse(address) ? new URL(address) : null
  const valid = target && ['https:', 'http:'].includes(target.protocol) && !target.username && !target.password && !target.hash && !target.search
  const allow = async (): Promise<void> => {
    if (!target || !valid || busy) return
    setBusy(true)
    try {
      const next = await window.twilight.approveProviderAddress(provider.id, expected, target.href)
      useStore.getState().setProviders(next)
      await useStore.getState().refreshModels(true)
    } catch {
      warn(t('Could not reconnect. Reopen Model providers and check the address again.'))
    } finally { setBusy(false) }
  }
  return (
    <div className="provider-detail">
      <section className="settings-card provider-review">
        <h3 className="t-heading">{t('Check this restored connection')}</h3>
        <p>{tx('{name} has a new or changed address. It stays off until you approve it. Check the server with your provider before sending any saved key or messages.', { name: <bdi>{provider.name}</bdi> })}</p>
        {provider.id === 'thispc' ? <p>{t('Start your local model again to use its new address on this PC.')}</p> : <>
          <label className="field">
            <span className="field-label">{t('Server address')}</span>
            <input dir="ltr" value={address} spellCheck={false} disabled={busy} onChange={e => setAddress(e.target.value)}/>
          </label>
          {valid && target ? <>
            <div>{t('Requests will go to')}</div>
            <code dir="ltr" style={{ overflowWrap: 'anywhere' }}>{target.href}</code>
            {target.protocol === 'http:' && <p className="tw-msg-error">{t('HTTP sends data without encryption. Only use this for a server you trust on your own PC.')}</p>}
          </> : <p>{t('Enter a full HTTP or HTTPS server address without credentials, a query or a fragment.')}</p>}
          <div><button className="tw-btn tw-btn-primary" disabled={busy || !valid} onClick={() => void allow()}>{t('Trust this address and connect')}</button></div>
          {problem && <p role="alert">{problem}</p>}
        </>}
      </section>
    </div>
  )
}

function ProviderDetail({ provider, filter }: { provider: ProviderConfig; filter: string }) {
  const models = useStore((s) => s.models).filter((m) => m.providerId === provider.id)
  const [url, setUrl] = useState(provider.baseUrl ?? '')
  const [testing, setTesting] = useState(false)
  const [modelFilter, setModelFilter] = useState('')
  const [newModel, setNewModel] = useState('')
  const status = provider.status
  const shown = models.filter((m) => `${m.name} ${m.id}`.toLowerCase().includes((modelFilter || filter).toLowerCase()))
  const hiddenCount = models.filter((m) => m.hidden).length
  const anthropic = provider.kind === 'anthropic'

  const test = async (): Promise<void> => {
    setTesting(true)
    await window.twilight.testProvider(provider.id)
    await useStore.getState().refreshModels(true)
    useStore.getState().setProviders(await window.twilight.listProviders())
    setTesting(false)
  }

  return (
    <div className="provider-detail">
      <header className="provider-detail-head">
        <span className="provider-detail-icon">{providerIcon(provider)}</span>
        <div className="provider-detail-title">
          <h3 className="t-heading">{provider.name}</h3>
          <span className="provider-kind-inline">{anthropic ? t('Claude API') : t('OpenAI-compatible')}{provider.baseUrl ? ` · ${provider.baseUrl}` : ''}</span>
        </div>
        <span className="tw-spacer" />
        {status && (
          <span className={`provider-pill ${status.ok ? 'ok' : 'bad'}`} title={status.message}>
            <span className="provider-dot" /> {status.ok ? t('Connected') : t('Problem')}
          </span>
        )}
        <label className="switch" title={provider.enabled ? t('On') : t('Off')}>
          <input type="checkbox" checked={provider.enabled} aria-label={t('{name} on', { name: provider.name })} onChange={(e) => void saveProvider({ ...provider, enabled: e.target.checked })} />
          <span className="switch-track" />
        </label>
      </header>

      {status && !status.ok && (
        <div className="tw-msg-error">
          <strong>{t('{name} says:', { name: provider.name })}</strong> {status.message}
        </div>
      )}

      <section className="settings-card">
        <h4 className="provider-section-title">{t('Connection')}</h4>
        <div className="connection-grid">
          <ProviderKeys provider={provider} test={test} />
          <label className="field">
            <span className="field-label">{anthropic ? t('Endpoint') : t('Server address')}</span>
            <input
              value={url}
              placeholder={anthropic ? 'https://api.anthropic.com' : 'http://localhost:11434/v1'}
              onChange={(e) => setUrl(e.target.value)}
              onBlur={() => url !== (provider.baseUrl ?? '') && void saveProvider({ ...provider, baseUrl: url.trim() || undefined })}
            />
            <span className="field-note">{anthropic ? t('Leave empty for api.anthropic.com. No /v1 needed; Tasogare adds it.') : t('Most servers end in /v1.')}</span>
          </label>
        </div>
        <div className="field-inline">
          <button className="tw-btn tw-btn-sm" disabled={testing} onClick={() => void test()}>
            <RefreshIcon size={14} className={testing ? 'spinning' : ''} />
            {testing ? t('Testing…') : t('Test connection')}
          </button>
          {status && <span className={`field-note ${status.ok ? '' : 'danger-text'}`}>{status.ok ? status.message : t('See the message above.')}</span>}
          <span className="tw-spacer" />
          {!BUILT_IN.has(provider.id) && (
            <button
              className="tw-btn tw-btn-sm tw-btn-ghost danger-text"
              onClick={async () => {
                useStore.getState().setProviders(await window.twilight.deleteProvider(provider.id))
                void useStore.getState().refreshModels(true)
              }}
            >
              {t('Remove provider')}
            </button>
          )}
        </div>
      </section>

      <section className="settings-card">
        <div className="models-head">
          <h4 className="provider-section-title">
            {t('Models')}{AND} <span className="rm-heading-count">{models.length}</span>
            {AND}
            <span className="field-note">{t('{n} in the picker', { n: models.length - hiddenCount })}</span>
          </h4>
          {models.length > 0 && (
            <span className="models-head-actions">
              <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void saveProvider(showModels(provider, shown.map((m) => m.id), true))}>
                {t('Show all')}
              </button>
              <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void saveProvider(showModels(provider, shown.map((m) => m.id), false))}>
                {t('Hide all')}
              </button>
              <input placeholder={t('Filter models')} value={modelFilter} onChange={(e) => setModelFilter(e.target.value)} />
            </span>
          )}
        </div>
        {models.length === 0 ? (
          <div className="models-empty">
            <span className="models-empty-icon">{providerIcon(provider)}</span>
            <div>
              <div className="t-label">{t('No models yet')}</div>
              <ol className="models-empty-steps">
                {anthropic ? <li>{t('Paste an API key above and press Save.')}</li> : <li>{t('Start {name} on this computer, or check the server address.', { name: provider.name })}</li>}
                <li>{t('Press Test connection. The models and what each can do appear here.')}</li>
                <li>{t('Or add a model id by hand below.')}</li>
              </ol>
            </div>
          </div>
        ) : (
          <>
            <p className="field-note">
              {t('New models start hidden: tick the ones you want in the model picker. What each can do comes from the provider; the pencil gives a model a name of your own.')}
            </p>
            <div className="model-list">
              {shown.map((m) => (
                <ModelRow key={m.id} provider={provider} model={m} />
              ))}
            </div>
          </>
        )}
        <form
          className="field-inline"
          onSubmit={(e) => {
            e.preventDefault()
            if (!newModel.trim()) return
            void saveProvider({ ...provider, customModels: [...new Set([...(provider.customModels ?? []), newModel.trim()])] })
            setNewModel('')
          }}
        >
          <input placeholder={t('Add a model id by hand, e.g. {example}', { example: anthropic ? 'claude-opus-5-5' : 'llama3.3' })} value={newModel} onChange={(e) => setNewModel(e.target.value)} />
          <button className="tw-btn tw-btn-sm" type="submit" disabled={!newModel.trim()}>
            <PlusIcon size={14} />
            {t('Add model')}
          </button>
        </form>
      </section>
    </div>
  )
}

function ProvidersSection() {
  const providers = useStore((s) => s.providers)
  const models = useStore((s) => s.models)
  const [filter, setFilter] = useState('')
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const visible = useMemo(
    () =>
      providers.filter(
        (p) =>
          !filter.trim() ||
          p.name.toLowerCase().includes(filter.toLowerCase()) ||
          models.some((m) => m.providerId === p.id && `${m.name} ${m.id}`.toLowerCase().includes(filter.toLowerCase()))
      ),
    [providers, models, filter]
  )
  const selected = visible.find((p) => p.id === selectedId) ?? visible[0]

  return (
    <>
      <div className="providers-bar">
        <input className="providers-search" placeholder={t('Search providers and models')} value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button
          className="tw-btn tw-btn-ghost tw-btn-icon"
          aria-label={t('Refresh every provider')}
          title={t('Refresh every provider')}
          disabled={refreshing}
          onClick={async () => {
            setRefreshing(true)
            await useStore.getState().refreshModels(true)
            useStore.getState().setProviders(await window.twilight.listProviders())
            setRefreshing(false)
          }}
        >
          <RefreshIcon className={refreshing ? 'spinning' : ''} />
        </button>
      </div>
      <div className="providers-layout">
        <nav className="provider-list" aria-label={t('Providers')}>
          {visible.map((p) => (
            <ProviderListItem key={p.id} provider={p} selected={p.id === selected?.id} onSelect={() => setSelectedId(p.id)} />
          ))}
          {visible.length === 0 && <p className="field-note">{t('Nothing matches “{filter}”.', { filter })}</p>}
          {adding ? (
            <div className="add-provider">
              <span className="t-label">{t('Add an OpenAI-compatible provider')}</span>
              <div className="preset-chips">
                {PRESETS.map((p) => (
                  <button key={p.name} className="tw-btn tw-btn-sm" onClick={() => (setName(p.name), setUrl(p.baseUrl))}>
                    {p.name}
                  </button>
                ))}
              </div>
              <input placeholder={t('Name')} value={name} onChange={(e) => setName(e.target.value)} />
              <input placeholder="https://host/v1" value={url} onChange={(e) => setUrl(e.target.value)} />
              <div className="field-inline">
                <button
                  className="tw-btn tw-btn-sm tw-btn-primary"
                  disabled={!name.trim() || !url.trim()}
                  onClick={async () => {
                    // Never another provider's id (two names in Japanese come out the same): it would take its place, and its key.
                    const base = `custom-${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
                    const taken = new Set(useStore.getState().providers.map((p) => p.id))
                    let id = base
                    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
                    await saveProvider({ id, kind: 'openai', name: name.trim(), baseUrl: url.trim(), enabled: true, shownModels: [] })
                    setSelectedId(id)
                    setName('')
                    setUrl('')
                    setAdding(false)
                  }}
                >
                  {t('Add')}
                </button>
                <button className="tw-btn tw-btn-sm tw-btn-ghost" onClick={() => setAdding(false)}>
                  {t('Cancel')}
                </button>
              </div>
            </div>
          ) : (
            <button className="provider-add" onClick={() => setAdding(true)}>
              <PlusIcon size={14} />
              {t('Add provider')}
            </button>
          )}
          <p className="field-note provider-list-note">{t("Keys are encrypted with Windows' own credential protection and only ever sent to their provider.")}</p>
        </nav>
        {selected?.reviewAddress ? <ReviewProvider key={selected.id} provider={selected} /> : selected ? <ProviderDetail key={selected.id} provider={selected} filter={filter} /> : <div className="provider-detail" />}
      </div>
    </>
  )
}

// ——— Other sections ———

const STARTS: { id: StartWith; label: string; note: string }[] = [
  { id: 'page', label: t('Start page'), note: t('Your background with the places to go. Nothing is opened until you choose.') },
  { id: 'chat', label: t('Last chat'), note: t('The chat you used last.') },
  { id: 'code', label: t('Code or Story'), note: t('The Code tab, in the session you used last, coding or story.') }
]

/** What Tasogare shows first. */
function StartWithPicker() {
  const [start, setStart] = useState(readStartWith)
  return (
    <div className="settings-card">
      <h3 className="t-heading">{t('When Tasogare opens')}</h3>
      <div className="tw-seg motion-seg" role="radiogroup" aria-label={t('When Tasogare opens')}>
        {STARTS.map((s) => (
          <button
            key={s.id}
            role="radio"
            aria-checked={start === s.id}
            aria-pressed={start === s.id}
            onClick={() => {
              writeStartWith(s.id)
              setStart(s.id)
            }}
          >
            {s.label}
          </button>
        ))}
      </div>
      <p className="field-note">{sentences(STARTS.find((s) => s.id === start)?.note, t('The sign at the top left always brings the start page back.'))}</p>
    </div>
  )
}

function GeneralSection() {
  const [options, setOptions] = useState(readGameFormat)
  const [cacheBar, setCacheBar] = useState(() => !readHidden())
  const [openLast, setOpenLast] = useState(readChatsOpenLast)
  const setGame = (patch: Partial<typeof options>): void => {
    const next = { ...options, ...patch }
    writeGameFormat(next)
    setOptions(next)
  }
  return (
    <>
      <LanguagePicker />
      <StartWithPicker />
      <div className="settings-card">
        <h3 className="t-heading">{t('Chat')}</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={cacheBar}
            onChange={(e) => {
              writeHidden(!e.target.checked)
              setCacheBar(e.target.checked)
            }}
          />
          {t('Show the prompt cache status line under chats')}
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={openLast}
            onChange={(e) => {
              writeChatsOpenLast(e.target.checked)
              setOpenLast(e.target.checked)
            }}
          />
          {t('Coming to Chat from another section opens the last chat you were on, instead of the sky by itself')}
        </label>
      </div>
      <LongChats />
      <ClaudeFallbackSwitch />
      <DoneSignal />
      <SpellcheckSwitch />
      <div className="settings-card">
        <h3 className="t-heading">{t('Game Format')}</h3>
        <p className="field-note">
          {t("The Game Format button on a reply copies it with each chunk's paragraphs joined by single line breaks. Code blocks and HTML blocks (stat sheets, status cards) are copied exactly as they are.")}
        </p>
        <label className="check">
          <input type="checkbox" checked={options.removeDividers} onChange={(e) => setGame({ removeDividers: e.target.checked })} />
          {t('Remove the --- dividers between chunks too')}
        </label>
        <label className="check">
          <input type="checkbox" checked={options.stripMarkdown} onChange={(e) => setGame({ stripMarkdown: e.target.checked })} />
          {t('Remove markdown marks from prose (**bold**, *italic*, # headings)')}
        </label>
      </div>
    </>
  )
}

/** How Tasogare looks: theme, background, motion, chat text. */
function AppearanceSection() {
  const [theme, setThemeState] = useState<Theme>(savedTheme)
  const pick = (t: Theme): void => {
    setTheme(t)
    setThemeState(t)
  }
  return (
    <div className="look-layout">
      <div className="settings-card">
        <Studio theme={theme} />
        <h3 className="t-heading">{t('Theme')}</h3>
        <ThemePicker value={theme} onPick={pick} custom />
        {theme === 'custom' && <ThemeBuilder />}
        <BackgroundPicker />
        <MotionPicker />
        <ScrollFxPicker />
        <ChatTextPicker />
      </div>
      <LookPreview />
    </div>
  )
}

/**
 * A few lines of chat beside the Appearance settings, drawn with the chat's own styles, so the
 * theme, the text size and the colours of bold and italic words show as you pick them.
 */
function LookPreview() {
  return (
    <aside className="look-preview" aria-label={t('Preview')}>
      <span className="field-label">{t('Preview')}</span>
      <div className="look-preview-window">
        <div className="thread look-preview-thread">
          <div className="msg msg-user-row warm">
            <div className="tw-msg-user">{t('Wren lights the lamps. What does Rowan see from the boat?')}</div>
          </div>
          <div className="msg warm">
            <div className="tw-msg-body md">
              <p>
                {tx('From the water, Rowan watches the lamps come on one by one, <strong>warm and steady</strong> along the harbour wall.', { strong: (s) => <strong>{s}</strong> })}
              </p>
              <p>
                {tx("Above them, Wren's lantern <em>swings</em> as she climbs the last stair, and the light finds the boat.", { em: (s) => <em>{s}</em> })}
              </p>
            </div>
          </div>
        </div>
        <div className="look-preview-composer">{t('Ask anything')}</div>
      </div>
    </aside>
  )
}

/** Request logs, the safety net for your words: shown with the rest of your data. */
function RequestLogsCard() {
  const [logs, setLogs] = useState<{ enabled: boolean; folder: string; encrypted: boolean } | null>(null)
  const [reading, setReading] = useState(false)
  const [range, setRange] = useState<LogRange>('day')
  const [exported, setExported] = useState<string | null>(null)
  useEffect(() => {
    void window.twilight.getRequestLogs().then(setLogs)
  }, [])
  const exportLogs = async (): Promise<void> => {
    const r = await window.twilight.exportRequestLogs(range)
    setExported(r.saved ? tn('Saved {n} entries.', r.entries, { one: 'Saved {n} entry.' }) : r.entries ? null : t('Nothing was logged in that time.'))
  }
  return (
    <>
      {logs && (
        <div className="settings-card">
          <h3 className="t-heading">{t('Safety net')}</h3>
          <label className="check">
            <input
              type="checkbox"
              checked={logs.enabled}
              onChange={async (e) => {
                await window.twilight.setRequestLogs(e.target.checked)
                setLogs({ ...logs, enabled: e.target.checked })
              }}
            />
            {t('Keep request logs')}
          </label>
          <p className="field-note">
            {t('Every prompt and reply, from chats, writing tools and the Judge, is added to a daily file. The files are encrypted, so only Tasogare, on this Windows account, can read them. Nothing is ever removed from them, and API keys are never written. Deleted chats wait in the Trash; deleted messages in “Recently deleted” in each chat.')}
          </p>
          {!logs.encrypted && <p className="field-note">{t("Windows can't protect the key on this PC, so no logs are kept.")}</p>}
          <div className="field-inline log-actions">
            <button className="tw-btn tw-btn-sm" aria-expanded={reading} onClick={() => setReading(!reading)}>
              {reading ? t('Close logs') : t('Read logs')}
            </button>
            <select aria-label={t('How far back to export')} value={range} onChange={(e) => setRange(e.target.value as LogRange)}>
              {LOG_RANGES.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button className="tw-btn tw-btn-sm" onClick={() => void exportLogs()}>
              {t('Export…')}
            </button>
          </div>
          {exported && <p className="field-note">{exported}</p>}
          {reading && <LogReader />}
        </div>
      )}
    </>
  )
}

type LogRange = 'hour' | 'day' | 'week' | 'month' | 'year' | 'all'
const LOG_RANGES: [LogRange, string][] = [
  ['hour', t('Last hour')],
  ['day', t('Last day')],
  ['week', t('Last week')],
  ['month', t('Last month')],
  ['year', t('Last year')],
  ['all', t('All time')]
]
type LogEntry = Record<string, unknown> & { time?: string }
const LONG_FIELDS = ['system', 'prompt', 'request', 'instruction', 'passage', 'response']

/** The logs, a day at a time, read by Tasogare: each entry folded to its time and what it was until you open it. */
function LogReader() {
  const [days, setDays] = useState<{ day: string; entries: number }[] | null>(null)
  const [day, setDay] = useState<string | null>(null)
  const [read, setRead] = useState<{ entries: LogEntry[]; unreadable: number } | null>(null)
  useEffect(() => {
    void window.twilight.listRequestLogDays().then((d) => {
      setDays(d)
      setDay(d[0]?.day ?? null)
    })
  }, [])
  useEffect(() => {
    setRead(null)
    if (day) void window.twilight.readRequestLogDay(day).then(setRead)
  }, [day])
  if (!days) return null
  if (!days.length) return <p className="field-note">{t('No logs yet.')}</p>
  return (
    <div className="log-reader">
      <select aria-label={t('Day')} value={day ?? ''} onChange={(e) => setDay(e.target.value)}>
        {days.map((d) => (
          <option key={d.day} value={d.day}>
            {d.day} · {tn('{n} entries', d.entries, { one: '{n} entry' })}
          </option>
        ))}
      </select>
      {read && read.unreadable > 0 && <p className="field-note">{tn('{n} entries could not be read: written on another PC or Windows account, or damaged.', read.unreadable, { one: '{n} entry could not be read: written on another PC or Windows account, or damaged.' })}</p>}
      {read && (
        <div className="log-entries">
          {[...read.entries].reverse().map((e, i) => (
            <LogItem key={`${e.time ?? ''}-${i}`} entry={e} />
          ))}
        </div>
      )}
    </div>
  )
}

function LogItem({ entry }: { entry: LogEntry }) {
  const [open, setOpen] = useState(false)
  const when = typeof entry.time === 'string' ? date(new Date(entry.time), { hour: '2-digit', minute: '2-digit' }) : ''
  const what = [entry.kind, entry.model, entry.title].filter((x) => typeof x === 'string' && x).join(' · ')
  return (
    <details className="log-entry" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary>
        <span className="log-time">{when}</span>{AND} {what}
      </summary>
      {open &&
        LONG_FIELDS.filter((k) => typeof entry[k] === 'string' && entry[k]).map((k) => (
          <div key={k} className="log-field">
            <div className="log-field-name">{k}</div>
            <div className="log-field-text">{String(entry[k])}</div>
          </div>
        ))}
    </details>
  )
}

/** Compacting long chats: when to offer it, your own summary instructions, and documents carried over. */
function LongChats() {
  const settings = useCompactionSettings()
  if (!settings) return null
  return (
    <div className="settings-card">
      <h3 className="t-heading">{t('Long chats')}</h3>
      <p className="field-note">
        {t("Compacting sums up everything before your latest message in a summary; that message and its reply go on word for word, and the chat carries on from there: quicker and cheaper, with everything still there to read. With Claude it's Anthropic's own compaction; other models write the summary themselves. You can always compact from the command menu (Ctrl+K).")}
      </p>
      <label className="field">
        <span className="field-label">{t('Offer to compact at')}</span>
        <span className="field-inline">
          <input
            type="number"
            min={10000}
            step={10000}
            placeholder={t('Never')}
            defaultValue={settings.threshold ?? ''}
            onBlur={(e) => void saveCompactionSettings({ threshold: e.currentTarget.value ? Math.max(10000, Number(e.currentTarget.value)) : null })}
          />
          <span className="field-note">{t('tokens (for example 250000; empty never offers)')}</span>
        </span>
      </label>
      <label className="field">
        <span className="field-label">{t('Summary instructions')}</span>
        <textarea
          rows={6}
          defaultValue={settings.instructions}
          placeholder={t("Empty uses the model's own summary prompt. Yours replaces it entirely: say what the summary must keep, and tell it not to call tools.")}
          onBlur={(e) => e.currentTarget.value !== settings.instructions && void saveCompactionSettings({ instructions: e.currentTarget.value })}
        />
      </label>
      <label className="check">
        <input type="checkbox" checked={settings.keepDocs} onChange={(e) => void saveCompactionSettings({ keepDocs: e.target.checked })} />
        {t('Attach my documents again after the summary')}
      </label>
      <p className="field-note">{t('The documents, pictures and instruction changes from the summarized turns go in again right after the summary, word for word, so they never become part of it.')}</p>
    </div>
  )
}

/** When a long reply finishes while you're in another window. */
function DoneSignal() {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => void window.twilight.getDoneNotification().then(setOn), [])
  if (on === null) return null
  return (
    <div className="settings-card">
      <h3 className="t-heading">{t('When a long reply is ready')}</h3>
      <p className="field-note">{t("If a reply takes 10 seconds or more and you're in another window when it finishes, Tasogare's taskbar button glows until you come back.")}</p>
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => void window.twilight.setDoneNotification(e.target.checked).then(setOn)} />
        {t('Also show a quiet Windows notification')}
      </label>
    </div>
  )
}

/** Whether a message Claude declines is answered by Anthropic's fallback model, or comes back as a refusal. */
function ClaudeFallbackSwitch() {
  const [on, setOn] = useState(true)
  useEffect(() => void window.twilight.getClaudeFallback().then(setOn), [])
  return (
    <div className="settings-card claude-fallback">
      <h3 className="t-heading">{t('When Claude declines a message')}</h3>
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => void window.twilight.setClaudeFallback(e.target.checked).then(setOn)} />
        {t('Let Anthropic answer it with another model')}
      </label>
      <p className="field-note">
        {t('Claude Opus 5, Sonnet 5.5, Fable 5 and the newer ones run a safety check that can decline a message, sometimes for nothing. On, Anthropic answers it with another model instead (usually Opus 4.8, which costs more), the reply is marked, and the chat can stay with that model for about an hour. Off, you get the refusal and what was flagged, and every message goes to the model you chose.')}
      </p>
    </div>
  )
}

function SpellcheckSwitch() {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => void window.twilight.getSpellcheck().then(setOn), [])
  if (on === null) return null
  return (
    <div className="settings-card">
      <h3 className="t-heading">{t('Spelling')}</h3>
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => void window.twilight.setSpellcheck(e.target.checked).then(setOn)} />
        {t('Check spelling as you type')}
      </label>
      <p className="field-note">
        {t("In the editor, the message box and everywhere else you type. Right-click an underlined word for suggestions, or to add it to the dictionary. It uses Windows' own spellchecker and the languages set in Windows, so nothing is downloaded.")}
      </p>
    </div>
  )
}

function WritingSection() {
  const folder = useWriting((s) => s.folder)
  return (
    <>
      <LibraryCard />
      <div className="settings-card">
        <h3 className="t-heading">{t('Writing folder')}</h3>
        <div className="field-inline">
          <span className="folder-path log-path">{folder}</span>
          <button className="tw-btn tw-btn-sm" onClick={() => void useWriting.getState().chooseFolder()}>
            {t('Choose…')}
          </button>
        </div>
        <p className="field-note">{t("Documents are plain .md files. Tasogare's per-document context and edit history stay in its own database, never in your files.")}</p>
      </div>
    </>
  )
}

/** Extras: things for fun that have no other home. */
function ExtrasSection() {
  return <ExtrasSettings />
}

function AboutSection() {
  const [info, setInfo] = useState<{ version: string; electron: string; local: boolean } | null>(null)
  useEffect(() => {
    void window.twilight.getAppInfo().then(setInfo)
  }, [])
  return (
    <div className="settings-card">
      <h3 className="t-heading">黄昏 Tasogare {info?.local ? 'Local ' : ''}{info?.version}</h3>
      <p className="field-note">{t('Electron {version}. Local-first: the interface never touches the network. Models, downloads and the daily update check are reached only by the app itself, and only when you set them up.', { version: info?.electron ?? '' })}</p>
      <p className="field-note">
        {tx("© 2026 invictus-1. Tasogare is free software under the GNU GPL, version 3, with additional terms, and comes without any warranty. The full texts are in the folder it's installed in (LICENSE.txt, ADDITIONAL-TERMS.md and Licences.txt), and the source is at {link}. If you paid someone for it, the money didn't go to the people who made it.", {
          link: (
            <button className="link-btn" onClick={() => void window.twilight.openExternal('https://github.com/invictus-1/Tasogare')}>
              github.com/invictus-1/Tasogare
            </button>
          )
        })}
      </p>
      <div className="field-inline">
        <button className="tw-btn tw-btn-sm" onClick={() => useStore.getState().setWelcomeOpen(true)}>
          {t('Replay the welcome')}
        </button>
      </div>
    </div>
  )
}

function UpdateDot() {
  const latest = useStore((s) => s.updates?.latest)
  return latest ? <span className="update-dot" title={t('Tasogare {version} is available', { version: latest })} /> : null
}

export function SettingsView() {
  const [section, setSection] = useState<Section>(() => (useStore.getState().settingsSection as Section | null) ?? 'general')
  const current = SECTIONS.find((s) => s.id === section)!
  const groups = [...new Set(SECTIONS.map((s) => s.group))]
  return (
    <main className="chat settings-view" aria-label={t('Settings')} {...panel}>
      <header className="chat-head drag">
        <h1 className="chat-title">{t('Settings')}</h1>
        <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag" onClick={() => useStore.getState().setSettingsOpen(false)}>
          <CloseIcon />
          {t('Close (Esc)')}
        </button>
      </header>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('Settings sections')}>
          {groups.map((g) => (
            <div key={g}>
              <div className="side-section">{GROUPS[g]}</div>
              {SECTIONS.filter((s) => s.group === g).map((s) => (
                <button key={s.id} className="settings-nav-item" aria-current={s.id === section ? 'true' : undefined} onClick={() => setSection(s.id)}>
                  {s.label}
                  {s.id === 'updates' && <UpdateDot />}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="settings-content">
          <h2 className="t-title">{current.label}</h2>
          <p className="section-description">{current.description}</p>
          {section === 'providers' && <ProvidersSection />}
          {section === 'local' && <LocalModelsSection />}
          {section === 'voice' && <VoiceSection />}
          {section === 'tools' && <ToolsSection />}
          {section === 'prices' && <PricesSection />}
          {section === 'usage' && <UsageSection />}
          {section === 'general' && <GeneralSection />}
          {section === 'appearance' && <AppearanceSection />}
          {section === 'library' && <LibrarySection />}
          {section === 'rubrics' && <RubricSettings />}
          {section === 'writing' && <WritingSection />}
          {section === 'wrapped' && <WrappedSection />}
          {section === 'data' && (
            <>
              <DataSection />
              <RequestLogsCard />
            </>
          )}
          {section === 'shortcuts' && <ShortcutsSection />}
          {section === 'extras' && <ExtrasSection />}
          {section === 'updates' && <UpdatesSection />}
          {section === 'problems' && <ProblemsSection />}
          {section === 'roadmap' && <RoadmapSection />}
          {section === 'about' && <AboutSection />}
        </div>
      </div>
    </main>
  )
}
