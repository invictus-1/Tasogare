import { useState, type ReactNode } from 'react'
import { CONTEXT_CHOICES, suggestFor, type Hardware, type LocalModel, type LocalModelOptions, type Suggestion } from '@shared/localModels'
import { modal } from '../focus'
import { BoltIcon, CloseIcon, InfoIcon } from './Icons'
import { t, tn, tx } from '@/words'

// One downloaded model's settings in Models on this PC: how llama.cpp runs it. Each setting says
// what it does in a line, and where something would make it faster on this PC, says so with a
// button to use it. Nothing changes until Apply, which restarts llama.cpp once.

const api = window.twilight
const clean = (err: unknown): string => (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

const GPU_LABEL: Record<LocalModelOptions['gpu'], string> = {
  auto: t('As much as fits'),
  all: t('All of it'),
  experts: t('All but its experts: they go in memory'),
  layers: t('A set number of layers'),
  none: t('None: the processor only')
}
const KV_LABEL = { f16: t('Full: the most exact'), q8_0: t('Compressed: half the memory'), q4_0: t('Compressed more: a quarter, a little less exact') }

/** A suggestion's settings in words, as the controls show them. */
function describe(patch: Partial<LocalModelOptions>): string {
  const parts: string[] = []
  if (patch.gpu) parts.push(GPU_LABEL[patch.gpu])
  if (patch.flash) parts.push(patch.flash === 'on' ? t('On') : t('Off'))
  if (patch.kv) parts.push(KV_LABEL[patch.kv])
  if (patch.batch) parts.push(t('{batch} and {step} tokens', { batch: patch.batch, step: patch.ubatch ?? patch.batch }))
  if (patch.threads) parts.push(tn('{n} threads', patch.threads, { one: '{n} thread' }))
  if (patch.draft) parts.push(patch.draft.replace(/\.gguf$/i, ''))
  return parts.join(', ')
}

const matches = (o: LocalModelOptions, patch: Partial<LocalModelOptions>): boolean => (Object.keys(patch) as (keyof LocalModelOptions)[]).every((k) => o[k] === patch[k])

/** One setting: its name, an ⓘ that says what it does, its control, and what would suit this PC. */
function Row({ label, tip, suggestion, o, onUse, children }: { label: string; tip: string; suggestion?: Suggestion; o: LocalModelOptions; onUse: (patch: Partial<LocalModelOptions>) => void; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const suggest = suggestion && !matches(o, suggestion.patch) ? suggestion : null
  return (
    <div className="local-setting">
      <div className="local-setting-head">
        <span className="local-setting-label">{label}</span>
        <button className={`local-info ${open ? 'is-open' : ''}`} aria-label={t('What {label} does', { label })} aria-expanded={open} title={tip} onClick={() => setOpen(!open)}>
          <InfoIcon size={14} />
        </button>
        <span className="local-setting-control" role="group" aria-label={label}>{children}</span>
      </div>
      {open && <p className="field-note local-setting-tip">{tip}</p>}
      {suggest && (
        <p className="local-suggest">
          <BoltIcon size={13} />
          <span>
            <b>{t('For your PC: {settings}.', { settings: describe(suggest.patch) })}</b> {suggest.why}
          </span>
          <button className="link-btn local-suggest-use" onClick={() => onUse(suggest.patch)}>
            {t('Use')}
          </button>
        </p>
      )}
    </div>
  )
}

/** A whole number, or blank for llama.cpp's own choice. */
function NumberField({ value, placeholder, min, max, onChange, label }: { value: number | undefined; placeholder: string; min: number; max: number; onChange: (v: number | undefined) => void; label: string }) {
  return (
    <input
      type="number"
      className="local-number"
      aria-label={label}
      value={value ?? ''}
      placeholder={placeholder}
      min={min}
      max={max}
      onChange={(e) => onChange(e.target.value === '' ? undefined : Math.max(min, Math.min(max, Math.round(Number(e.target.value)))))}
    />
  )
}

export function LocalModelSettings({ model, models, hw, onClose }: { model: LocalModel; models: LocalModel[]; hw: Hardware; onClose: () => void }) {
  const [o, setO] = useState<LocalModelOptions>(model.options ?? { ctx: null, gpu: 'auto' })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const set = (patch: Partial<LocalModelOptions>): void => setO((prev) => ({ ...prev, ...patch }))
  const tips = suggestFor(model, hw, models)
  const waiting = Object.values(tips).filter((s) => s && !matches(o, s.patch))
  const customCtx = o.ctx !== null && !CONTEXT_CHOICES.includes(o.ctx)
  const [ctxOwn, setCtxOwn] = useState(customCtx)
  const others = models.filter((m) => m.name !== model.name)
  const apply = async (): Promise<void> => {
    setSaving(true)
    setError(null)
    try {
      await api.setLocalModelOptions(model.name, o)
      onClose()
    } catch (err) {
      setError(clean(err))
    } finally {
      setSaving(false)
    }
  }
  const row = { o, onUse: set }
  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="dialog local-settings"
        role="dialog"
        aria-modal="true"
        {...modal}
        aria-label={t('Settings for {name}', { name: model.name })}
        onKeyDown={(e) => {
          // Escape closes this window only, not Settings behind it.
          if (e.key !== 'Escape') return
          e.stopPropagation()
          onClose()
        }}
      >
        <div className="panel-head">
          <h2 className="t-title local-settings-title">{model.name.replace(/\.gguf$/i, '')}</h2>
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Close')} onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <p className="field-note">
          {tx("How llama.cpp runs this model. A blank or automatic setting is llama.cpp's own choice. Point at {icon} to see what a setting does.", { icon: <InfoIcon size={12} /> })}
        </p>
        {waiting.length > 0 && (
          <div className="local-suggest-all">
            <BoltIcon size={14} />
            <span>
              {waiting.length === 1 ? t('One setting could make it faster on this PC.') : tn('{n} settings could make it faster on this PC.', waiting.length, { one: '{n} setting could make it faster on this PC.' })}
            </span>
            <button className="tw-btn tw-btn-sm" onClick={() => waiting.forEach((s) => set(s.patch))}>
              {waiting.length === 1 ? t('Use it') : t('Use them all')}
            </button>
          </div>
        )}

        <h3 className="local-settings-section">{t('Memory and context')}</h3>
        <Row label={t('Context')} tip={t('How much of the chat (or of a Story analysis chunk) the model can see at once. More needs more memory.')} {...row}>
          <select
            value={ctxOwn ? 'own' : (o.ctx ?? '')}
            onChange={(e) => {
              const v = e.target.value
              setCtxOwn(v === 'own')
              if (v !== 'own') set({ ctx: v ? Number(v) : null })
            }}
          >
            <option value="">{t('The most that fits')}</option>
            {CONTEXT_CHOICES.map((n) => (
              <option key={n} value={n}>
                {tn('{n} tokens', n, { one: '{n} token' })}
              </option>
            ))}
            <option value="own">{t('Another size…')}</option>
          </select>
          {ctxOwn && <NumberField label={t('Context in tokens')} value={o.ctx ?? undefined} placeholder="50000" min={512} max={1_048_576} onChange={(ctx) => set({ ctx: ctx ?? null })} />}
        </Row>
        <Row label={t('Chat memory')} tip={t("How the chat's memory (the KV cache) is kept. Compressed fits a longer chat in the same memory, with almost no difference at half.")} suggestion={tips.kv} {...row}>
          <select className="local-kv" value={o.kv ?? 'f16'} onChange={(e) => set({ kv: e.target.value as LocalModelOptions['kv'] })}>
            {Object.entries(KV_LABEL).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </Row>
        {hw.gpu && (
          <Row label={t('Chat memory on the card')} tip={t("Keeping the chat's memory on the graphics card is fastest. Off moves it to system memory, freeing the card for more of the model.")} {...row}>
            <input type="checkbox" className="local-kv-offload" checked={o.kvOffload !== false} onChange={(e) => set({ kvOffload: e.target.checked ? undefined : false })} />
          </Row>
        )}
        <Row label={t('Checkpoints')} tip={t("Saved points in the chat's memory, so a changed or shorter prompt starts again from one instead of reading everything again. Helps models like Gemma. Blank is llama.cpp's 32.")} {...row}>
          <NumberField label={t('Checkpoints')} value={o.checkpoints} placeholder="32" min={0} max={1024} onChange={(checkpoints) => set({ checkpoints })} />
        </Row>

        {hw.gpu && (
          <>
            <h3 className="local-settings-section">{t('Graphics card')}</h3>
            <Row label={t('On the card')} tip={t('How much of the model runs on your graphics card. On the card is many times faster than on the processor.')} suggestion={tips.gpu} {...row}>
              <select className="local-gpu" value={o.gpu} onChange={(e) => set({ gpu: e.target.value as LocalModelOptions['gpu'] })}>
                {(['auto', 'all', ...(model.moe ? ['experts'] : []), 'layers', 'none'] as LocalModelOptions['gpu'][]).map((g) => (
                  <option key={g} value={g}>
                    {GPU_LABEL[g]}
                  </option>
                ))}
              </select>
              {o.gpu === 'layers' && <NumberField label={t('Layers on the card')} value={o.layers} placeholder="20" min={0} max={999} onChange={(layers) => set({ layers })} />}
            </Row>
            {o.gpu === 'experts' && (
              <Row label={t('Layers with experts in memory')} tip={t('Only the first this many layers keep their experts in system memory; the rest go on the card. Lower is faster while it still fits. Blank puts all of them in memory.')} {...row}>
                <NumberField label={t('Layers with experts in memory')} value={o.moeLayers} placeholder={t('All')} min={1} max={999} onChange={(moeLayers) => set({ moeLayers })} />
              </Row>
            )}
          </>
        )}

        <h3 className="local-settings-section">{t('Speed')}</h3>
        {hw.gpu && (
          <Row label={t('Flash attention')} tip={t('A faster way to work out what the model attends to, using less memory. Usually best on with a graphics card.')} suggestion={tips.flash} {...row}>
            <select className="local-flash" value={o.flash ?? ''} onChange={(e) => set({ flash: (e.target.value || undefined) as LocalModelOptions['flash'] })}>
              <option value="">{t('Automatic')}</option>
              <option value="on">{t('On')}</option>
              <option value="off">{t('Off')}</option>
            </select>
          </Row>
        )}
        <Row label={t('Prompt batch')} tip={t('How many tokens of a prompt are read in one step, the most and then how many at once on the card. Larger reads long prompts faster, with more memory. Blank is 2,048 and 512.')} suggestion={tips.batch} {...row}>
          <NumberField label={t('Batch size')} value={o.batch} placeholder="2048" min={32} max={65_536} onChange={(batch) => set({ batch })} />
          <NumberField label={t('Physical batch size')} value={o.ubatch} placeholder="512" min={32} max={65_536} onChange={(ubatch) => set({ ubatch })} />
        </Row>
        <Row label={t('Processor threads')} tip={t('How many processor threads work on the parts not on the card. One per core is usually quickest.')} suggestion={tips.threads} {...row}>
          <NumberField label={t('Processor threads')} value={o.threads} placeholder={t('Auto')} min={1} max={512} onChange={(threads) => set({ threads })} />
        </Row>
        <Row label={t('Replies at once')} tip={t('How many replies it can write at the same time, as when Story analysis reads several chunks at once. They share the context. Blank lets llama.cpp choose.')} {...row}>
          <NumberField label={t('Replies at once')} value={o.parallel} placeholder={t('Auto')} min={1} max={64} onChange={(parallel) => set({ parallel })} />
        </Row>
        <Row label={t('Loading')} tip={t('How the model file is held. Mapped reads it from disk as needed and loads fast; locked keeps it in memory so Windows never swaps it out.')} {...row}>
          <select className="local-load" value={o.load ?? ''} onChange={(e) => set({ load: (e.target.value || undefined) as LocalModelOptions['load'] })}>
            <option value="">{t('Automatic')}</option>
            <option value="mmap">{t('Mapped from disk')}</option>
            <option value="mlock">{t('Locked in memory')}</option>
            <option value="mmap+mlock">{t('Mapped and locked')}</option>
            <option value="none">{t('Read in full')}</option>
          </select>
        </Row>

        <h3 className="local-settings-section">{t('Speculative decoding')}</h3>
        <Row label={t('Draft model')} tip={t('A small model of the same family guesses the next few words and this one only checks them, often making replies one and a half to two times faster. It needs memory of its own.')} suggestion={tips.draft} {...row}>
          <select className="local-draft" value={o.draft ?? ''} onChange={(e) => set({ draft: e.target.value || undefined })} disabled={!others.length}>
            <option value="">{others.length ? t('None||no model') : t('None: download a smaller model first')}</option>
            {others.map((m) => (
              <option key={m.name} value={m.name}>
                {m.name.replace(/\.gguf$/i, '')}
              </option>
            ))}
          </select>
        </Row>
        {o.draft && (
          <Row label={t('Words drafted')} tip={t("How many words the draft guesses at a time. More is faster when its guesses are often right. Blank is llama.cpp's 3.")} {...row}>
            <NumberField label={t('Words drafted')} value={o.draftMax} placeholder="3" min={1} max={64} onChange={(draftMax) => set({ draftMax })} />
          </Row>
        )}

        <h3 className="local-settings-section">{t('More llama.cpp settings')}</h3>
        <label className="field">
          <textarea
            className="code-input local-extra"
            rows={3}
            value={o.extra ?? ''}
            placeholder={'rope-freq-base = 1000000\nlazy-mode = on'}
            onChange={(e) => set({ extra: e.target.value || undefined })}
          />
          <span className="field-note">{t('Any other setting llama.cpp has, as name = value on a line each. They win over the settings above, and each is checked against your copy of llama.cpp.')}</span>
        </label>

        {error && <p className="form-error local-settings-error">{error}</p>}
        <div className="dialog-actions">
          <span className="field-note local-settings-note">{t('Applying restarts llama.cpp, which stops a reply or scan in progress.')}</span>
          <button className="tw-btn tw-btn-ghost local-settings-reset" onClick={() => setO({ ctx: null, gpu: 'auto' })}>
            {t("llama.cpp's own choices")}
          </button>
          <button className="tw-btn tw-btn-primary local-settings-apply" disabled={saving} onClick={() => void apply()}>
            {saving ? t('Applying…') : t('Apply')}
          </button>
        </div>
      </div>
    </div>
  )
}
