import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { optionId, searches } from '../focus'
import { usePane } from '../pane'
import { modelName, paneOf, useStore } from '../store'
import { CheckIcon, ChevronDown, ChipIcon, CloudIcon, RefreshIcon, SearchIcon } from './Icons'
import { said, t, tx } from '@/words'

const keyOf = (m: { providerId: string; id: string }): string => `${m.providerId}:${m.id}`

/** Closes a menu on a press anywhere outside its root while it is open. */
function useOutside(open: boolean, close: () => void) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!root.current?.contains(e.target as Node)) close()
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [open])
  return root
}

/**
 * The menu of models: a box to filter them, the list by provider, and the way to add more. `all`
 * lists every model of the providers that are on, the hidden ones too; otherwise only the ones
 * chosen for the picker.
 */
function ModelMenu(props: {
  placement: 'up' | 'down'
  selected: { providerId?: string; modelId?: string } | null | undefined
  all?: boolean
  onPick: (providerId: string, modelId: string) => void
  onClose: () => void
  children?: ReactNode
}) {
  const { selected } = props
  const [filter, setFilter] = useState('')
  const models = useStore((s) => s.models)
  const providers = useStore((s) => s.providers)
  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase()
    return providers
      .filter((p) => p.enabled)
      .map((p) => ({
        provider: p,
        models: models.filter((m) => m.providerId === p.id && (props.all || !m.hidden) && (!f || `${m.name} ${m.id}`.toLowerCase().includes(f)))
      }))
      .filter((g) => g.models.length)
  }, [providers, models, filter, props.all])
  // Moved through with the arrow keys from the filter. Nothing is marked until you do.
  const [at, setAt] = useState<string | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const all = groups.flatMap((g) => g.models)
  const here = all.findIndex((m) => keyOf(m) === at)
  useEffect(() => {
    menu.current?.querySelector('.at')?.scrollIntoView({ block: 'nearest' })
  }, [at])
  /** The button that opened the menu has the keyboard again. */
  const back = (): void => menu.current?.parentElement?.querySelector('button')?.focus()
  const settings = (): void => {
    props.onClose()
    // Model providers is the top of the Models settings, where an API is added; models to run on
    // this PC are the page under it.
    useStore.getState().setSettingsOpen(true, 'providers')
  }
  const page = (
    <button type="button" className="link-btn" onClick={settings}>
      {t('Settings → Model providers')}
    </button>
  )

  return (
    <div className={`tw-menu picker-menu picker-${props.placement}`} ref={menu} onKeyDown={(e) => e.key === 'Escape' && (e.preventDefault(), back(), props.onClose())}>
      <div className="picker-search">
        <input
          autoFocus
          placeholder={t('Filter models')}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label={t('Filter models')}
          {...searches('model-list', here < 0 ? undefined : at!)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              const from = here < 0 ? all.findIndex((m) => selected?.modelId === m.id && selected?.providerId === m.providerId) - (e.key === 'ArrowDown' ? 1 : -1) : here
              const next = all[Math.min(all.length - 1, Math.max(0, from + (e.key === 'ArrowDown' ? 1 : -1)))]
              if (next) setAt(keyOf(next))
            } else if (e.key === 'Enter' && here >= 0) {
              e.preventDefault()
              back()
              props.onPick(all[here].providerId, all[here].id)
            }
          }}
        />
        <button
          type="button"
          className="tw-btn tw-btn-ghost tw-btn-icon"
          aria-label={t('Refresh model list')}
          title={t('Refresh model list')}
          onClick={() => void useStore.getState().refreshModels(true)}
        >
          <RefreshIcon size={14} />
        </button>
      </div>
      <div className="picker-list" role="listbox" id="model-list" aria-label={t('Model')}>
        {groups.map(({ provider, models: list }) => (
          <div key={provider.id}>
            <div className="tw-menu-label">
              {provider.name} · {provider.kind === 'anthropic' ? 'API' : list[0]?.local ? t('Local') : 'API'}
            </div>
            {list.map((m) => {
              const chosen = selected?.modelId === m.id && selected?.providerId === m.providerId
              return (
                <div key={keyOf(m)} id={optionId('model-list', keyOf(m))} className={`tw-menu-item ${at === keyOf(m) ? 'at' : ''}`} role="option" aria-label={said(m.name, provider.name, m.contextWindow && `${Math.round(m.contextWindow / 1000)}k`)} aria-selected={chosen} onClick={() => props.onPick(m.providerId, m.id)}>
                  {m.local ? <ChipIcon className="muted" /> : <CloudIcon className="muted" />}
                  <span className="picker-name">{m.name}</span>
                  <span className="tw-meta">{chosen ? <CheckIcon className="iris" /> : m.contextWindow ? `${Math.round(m.contextWindow / 1000)}k` : null}</span>
                </div>
              )
            })}
          </div>
        ))}
        {groups.length === 0 &&
          (filter.trim() && models.some((m) => props.all || !m.hidden) ? (
            <div className="picker-empty">{t('No model matches “{filter}”.', { filter: filter.trim() })}</div>
          ) : (
            <div className="picker-empty">
              {models.some((m) => m.hidden) ? tx('No models chosen yet. Tick the ones you want in {page}.', { page }) : tx('No models found. Add an API key, or a local server, in {page}.', { page })}
            </div>
          ))}
      </div>
      <div className="tw-menu-item picker-find" role="button" tabIndex={0} onClick={settings} onKeyDown={(e) => e.key === 'Enter' && settings()}>
        <SearchIcon className="muted" />
        <span className="picker-name">{t('Add or find models…')}</span>
      </div>
      {props.children}
    </div>
  )
}

/**
 * The model chip and its menu. Opens upward from the composer, downward from a header. With
 * scope "defaults" it picks the default model (used by new chats and the writing tools).
 */
export function ModelPicker({ placement = 'up', scope = 'chat' }: { placement?: 'up' | 'down'; scope?: 'chat' | 'defaults' }) {
  const pane = usePane()
  const [open, setOpen] = useState(false)
  const root = useOutside(open, () => setOpen(false))
  const models = useStore((s) => s.models)
  const settings = useStore((s) => (s.current && scope === 'chat' ? paneOf(s.current, pane).settings : s.defaults))
  const started = useStore((s) => (s.current && scope === 'chat' ? paneOf(s.current, pane).path.length > 0 : false))

  const pick = (providerId: string, modelId: string): void => {
    if (scope === 'defaults') void useStore.getState().setDefaultModel(providerId, modelId)
    else void useStore.getState().updateSettings({ providerId, modelId }, pane)
    setOpen(false)
  }

  return (
    <div className="picker" ref={root}>
      <button className="tw-chip" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)} title={t('Model')}>
        {modelName(models, settings?.modelId)}
        <ChevronDown size={14} className="chip-chevron" />
      </button>
      {open && (
        <ModelMenu placement={placement} selected={settings} onPick={pick} onClose={() => setOpen(false)}>
          {started && <div className="picker-note">{t('Switching models mid-chat starts a fresh prompt cache.')}</div>}
        </ModelMenu>
      )}
    </div>
  )
}

/**
 * A model chosen in a form (the Judge's judge and writers): the box reads like the other fields,
 * and opens the same menu as the chat's picker, so a long list can be filtered by typing. It lists
 * every model of the providers that are on.
 */
export function ModelField(props: { providerId: string; modelId: string; label: string; onPick: (providerId: string, modelId: string) => void }) {
  const [open, setOpen] = useState(false)
  const root = useOutside(open, () => setOpen(false))
  const models = useStore((s) => s.models)
  return (
    <div className="picker model-field" ref={root}>
      <button type="button" className="model-field-btn" aria-haspopup="listbox" aria-expanded={open} aria-label={said(props.label, modelName(models, props.modelId))} onClick={() => setOpen((o) => !o)}>
        <span className="picker-name">{modelName(models, props.modelId)}</span>
        <ChevronDown size={14} className="chip-chevron" />
      </button>
      {open && (
        <ModelMenu
          placement="down"
          all
          selected={props}
          onClose={() => setOpen(false)}
          onPick={(providerId, modelId) => {
            props.onPick(providerId, modelId)
            setOpen(false)
          }}
        />
      )}
    </div>
  )
}
