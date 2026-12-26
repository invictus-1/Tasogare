import { useEffect, useState } from 'react'
import { bestStarter, FIT_LABEL, fitFor, moeOf, paramsLabel, serverId, sizeLabel, STARTERS, type HubModel, type HubVariant, type LocalState, type ModelFit, type StarterModel } from '@shared/localModels'
import { useStore } from '../store'
import { LocalModelSettings } from './LocalModelSettings'
import { ChevronDown, ChevronRight, ChipIcon, FolderIcon, SearchIcon, SlidersIcon, TrashIcon } from './Icons'
import { AND, date, number, sentences, t, tn } from '@/words'

// Settings → Models on this PC: what this computer can run, llama.cpp fetched and started for
// you, the models you've downloaded (each with settings of its own), a few good first models, and
// a search of Hugging Face where every size says whether it fits before you download it.

const api = window.twilight
const count = (n: number): string => (n >= 1e6 ? `${number(n / 1e6, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))
const clean = (err: unknown): string => (err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

function Fit({ fit }: { fit: ModelFit }) {
  return <span className={`fit-badge fit-${fit}`}>{t(FIT_LABEL[fit])}</span>
}

function Progress({ done, total }: { done: number; total: number }) {
  const pct = Math.min(100, (done / Math.max(1, total)) * 100)
  return (
    <div className="library-progress" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${pct}%` }} />
    </div>
  )
}

/** A newer llama.cpp, by what GitHub says of it. */
function isOut({ tag, stable, date: at }: NonNullable<LocalState['engine']['newer']>): string {
  const day = at && date(new Date(at), { day: 'numeric', month: 'short' })
  if (stable) return day ? t('llama.cpp {tag} is out (stable release {stable}), {day}.', { tag, stable, day }) : t('llama.cpp {tag} is out (stable release {stable}).', { tag, stable })
  return day ? t('llama.cpp {tag} is out, {day}.', { tag, day }) : t('llama.cpp {tag} is out.', { tag })
}

export function LocalModelsSection() {
  const [state, setState] = useState<LocalState | null>(null)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<HubModel[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [tuning, setTuning] = useState<string | null>(null)
  const [starterError, setStarterError] = useState<string | null>(null)
  const [variants, setVariants] = useState<Record<string, HubVariant[] | 'loading' | { error: string }>>({})
  useEffect(() => {
    void api.getLocalModels().then(setState)
    // Looks for a newer llama.cpp at most once a day, when the page opens.
    void api.checkLlama()
    return api.onLocalModels((s) => {
      setState(s)
      // A started server or a new model changes what the model picker offers.
      void useStore.getState().refreshModels()
      void api.listProviders().then((p) => useStore.getState().setProviders(p))
    })
  }, [])
  // A chat loads a model without this page hearing of it, so while the server runs the page looks again every few seconds.
  const running = !!state?.engine.running
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => void api.getLocalModels().then(setState), 3000)
    return () => clearInterval(timer)
  }, [running])
  if (!state) return <p className="field-note local-reading">{t('Reading this PC…')}</p>
  const { hardware: hw, engine } = state

  const search = async (): Promise<void> => {
    setSearching(true)
    setError(null)
    try {
      setResults(await api.searchHubModels(query))
    } catch (err) {
      setError(clean(err))
    } finally {
      setSearching(false)
    }
  }
  const toggle = async (repo: string): Promise<void> => {
    if (open === repo) return setOpen(null)
    setOpen(repo)
    if (variants[repo] && variants[repo] !== 'loading' && !('error' in (variants[repo] as object))) return
    setVariants((v) => ({ ...v, [repo]: 'loading' }))
    try {
      const list = await api.hubModelVariants(repo)
      setVariants((v) => ({ ...v, [repo]: list }))
    } catch (err) {
      setVariants((v) => ({ ...v, [repo]: { error: clean(err) } }))
    }
  }
  const getStarter = async (s: StarterModel): Promise<void> => {
    setStarterError(null)
    try {
      const v = (await api.hubModelVariants(s.repo)).find((x) => x.name === s.quant)
      if (!v) throw new Error(t('{label} has no {quant} size on Hugging Face any more; search for it below.', { label: s.label, quant: s.quant }))
      await api.downloadLocalModel(s.repo, v)
    } catch (err) {
      setStarterError(clean(err))
    }
  }
  const best = bestStarter(hw)
  const starters = STARTERS.filter((s) => fitFor(s.size, hw, moeOf(s.repo)) !== 'no')
  const have = (repo: string, quant: string): boolean => state.models.some((m) => m.repo === repo && m.name.toUpperCase().includes(quant))
  const busy = (repo: string, quant: string): boolean => state.downloads.some((d) => d.repo === repo && d.variant === quant && !d.error)

  return (
    <>
      <div className="settings-card local-pc">
        <h3 className="t-heading">{t('This PC')}</h3>
        <p className="local-hardware">
          <ChipIcon size={14} />
          {[
            t('{size} memory', { size: sizeLabel(hw.memory) }),
            hw.gpu ? `${hw.gpu.name}, ${sizeLabel(hw.gpu.memory)}` : t('no graphics card with memory of its own'),
            tn('{n} processor threads', hw.cpus, { one: '{n} processor thread' })
          ].join(' · ')}
        </p>
        <p className="field-note">{t('Every model size below is checked against this: whether it fits on the graphics card (fast), is a mixture of experts that can keep its experts in system memory (still quick), needs some of the system memory too (slower), or is too large.')}</p>
      </div>

      <div className="settings-card local-engine">
        <h3 className="t-heading">llama.cpp</h3>
        <p className="field-note">
          {t('Tasogare runs your downloaded models with llama.cpp, fetched from its official releases on GitHub. One server serves every model in the folder and loads the one a chat asks for. It shows in the model picker as This PC. LM Studio and Ollama work too, as providers in Model providers.')}
        </p>
        {engine.installing ? (
          <>
            <p className="field-note" aria-live="polite">
              {engine.installing.testing ? t('Trying the new llama.cpp on this PC…') : t('Getting llama.cpp: {done} of {total}…', { done: sizeLabel(engine.installing.done), total: sizeLabel(engine.installing.total) })}
            </p>
            <Progress done={engine.installing.done} total={engine.installing.total} />
          </>
        ) : !engine.version && !engine.running && !engine.starting ? (
          <div className="data-actions">
            <button className="tw-btn tw-btn-sm local-install" onClick={() => void api.installLlama()}>
              {t('Get llama.cpp')}
            </button>
            <span className="field-note">{sentences(hw.gpu ? t('The Vulkan build, which runs on any recent graphics card.') : t('The build for the processor.'), t('About 40 MB, from its latest stable release.'))}</span>
          </div>
        ) : (
          <>
            <p className="local-engine-status" aria-live="polite">
              <span className={`local-dot ${engine.running ? 'is-on' : ''}`} />
              {engine.starting ? t('Starting…') : `${engine.running ? t('Running') : t('Stopped')} · llama.cpp${engine.version ? ` ${engine.version} (${engine.kind})` : ''}`}
            </p>
            {engine.running && (
              <div className="local-loaded">
                {engine.loaded.map((m) => (
                  <div key={m.id} className="field-inline local-loaded-model">
                    <span className="local-name">{m.id}</span>
                    {AND}
                    <span className="field-note">
                      {m.state === 'loading'
                        ? t('Loading…')
                        : [m.state === 'sleeping' ? t('Asleep') : '', m.ctx ? tn('{n} tokens of context', m.ctx, { one: '{n} token of context' }) : '', m.gpu ? t('{size} on the graphics card', { size: sizeLabel(m.gpu) }) : '', m.ram ? t('{size} in memory', { size: sizeLabel(m.ram) }) : ''].filter(Boolean).join(' · ')}
                    </span>
                    <button className="tw-btn tw-btn-ghost tw-btn-sm local-unload" disabled={m.state === 'loading'} onClick={() => void api.unloadLocalModel(m.id).then(() => api.getLocalModels().then(setState))}>
                      {t('Unload')}
                    </button>
                  </div>
                ))}
                {!engine.loaded.length && <p className="field-note">{t('No model loaded. A chat on This PC loads its model, which takes a few seconds the first time.')}</p>}
              </div>
            )}
            <div className="data-actions">
              {engine.running ? (
                <button className="tw-btn tw-btn-sm local-stop" onClick={() => void api.stopLlama()}>
                  {t('Stop')}
                </button>
              ) : (
                <button className="tw-btn tw-btn-sm local-start" disabled={engine.starting} onClick={() => void api.startLlama()}>
                  {t('Start')}
                </button>
              )}
              <label className="check">
                <input type="checkbox" checked={state.autoStart} onChange={(e) => void api.setLlamaAutoStart(e.target.checked)} />
                {t('Start with Tasogare')}
              </label>
            </div>
            <div className="local-updates">
              {engine.newer ? (
                <p className="field-note local-newer">
                  {sentences(
                    isOut(engine.newer),
                    engine.version
                      ? t("It's tried on this PC before it's used, and {version} is kept so you can go back.", { version: engine.version })
                      : t("It's tried on this PC before it's used, and the one you have is kept so you can go back.")
                  )}
                </p>
              ) : (
                <p className="field-note local-newer" aria-live="polite">
                  {engine.checking ? t('Looking for a newer llama.cpp…') : engine.checked ? t('Up to date. Last looked {when}.', { when: date(engine.checked, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) }) : ''}
                </p>
              )}
              <div className="data-actions">
                {engine.newer ? (
                  <button className="tw-btn tw-btn-sm local-update" onClick={() => void api.installLlama()}>
                    {t('Update to {version}', { version: engine.newer.tag })}
                  </button>
                ) : (
                  <button className="tw-btn tw-btn-ghost tw-btn-sm local-check" disabled={engine.checking} onClick={() => void api.checkLlama(true)}>
                    {t('Check for updates')}
                  </button>
                )}
                {engine.newer?.page && (
                  <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void api.openExternal(engine.newer!.page!)}>
                    {t("What's new")}
                  </button>
                )}
                {engine.previous && (
                  <button className="tw-btn tw-btn-ghost tw-btn-sm local-back" onClick={() => void api.goBackLlama()}>
                    {t('Use {previous} instead', { previous: engine.previous })}
                  </button>
                )}
                <div className="tw-seg local-channel" role="group" aria-label={t('Which builds to update to')} title={t('llama.cpp makes several builds a day. Now and then one becomes a stable release.')}>
                  <button aria-pressed={engine.channel === 'stable'} onClick={() => void api.setLlamaChannel('stable')}>
                    {t('Stable releases')}
                  </button>
                  <button aria-pressed={engine.channel === 'newest'} onClick={() => void api.setLlamaChannel('newest')}>
                    {t('Every build')}
                  </button>
                </div>
              </div>
              {engine.checkError && <p className="field-note">{engine.checkError}</p>}
            </div>
          </>
        )}
        {engine.error && <p className="form-error">{engine.error}</p>}
      </div>

      <div className="settings-card local-models">
        <h3 className="t-heading">{t('Downloaded models')}</h3>
        <div className="field-inline">
          <span className="folder-path log-path">{state.folder}</span>
          <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Open the models folder')} title={t('Open the models folder')} onClick={() => void api.openModelsFolder()}>
            <FolderIcon size={14} />
          </button>
          <button className="tw-btn tw-btn-sm" onClick={() => void api.chooseModelsFolder().then(setState)}>
            {t('Choose…')}
          </button>
        </div>
        {state.downloads.map((d) => (
          <div key={d.key} className="local-download">
            <div className="field-inline">
              <span className="local-name">
                {d.repo} · {d.variant}
              </span>
              <span className="field-note">{d.error ? '' : `${t('{done} of {total}', { done: sizeLabel(d.done), total: sizeLabel(d.total) })}${d.rate ? ` · ${sizeLabel(d.rate)}/s` : ''}`}</span>
              <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void api.cancelLocalDownload(d.key)}>
                {d.error ? t('Dismiss') : t('Cancel')}
              </button>
            </div>
            {d.error ? <p className="form-error">{d.error}</p> : <Progress done={d.done} total={d.total} />}
          </div>
        ))}
        {state.models.map((m) => (
          <div key={m.name} className="local-model-wrap">
            <div className="field-inline local-model">
              <span className="local-name" title={m.repo ?? undefined}>
                {m.name}
              </span>
              {AND}
              <span className="field-note">
                {sizeLabel(m.size)}
                {m.options?.ctx ? ` · ${tn('{n} tokens', m.options.ctx, { one: '{n} token' })}` : ''}
                {engine.loaded.some((l) => l.id === serverId(m.name) && l.state === 'loaded') ? ` · ${t('loaded')}` : ''}
              </span>
              {AND}
              <Fit fit={m.fit} />
              <button
                className={`tw-btn tw-btn-ghost tw-btn-icon local-tune ${m.options ? 'is-set' : ''}`}
                aria-label={t('Settings for {name}', { name: m.name })}
                aria-expanded={tuning === m.name}
                title={t('Settings: context, graphics card and speed')}
                onClick={() => setTuning((t) => (t === m.name ? null : m.name))}
              >
                <SlidersIcon size={14} />
              </button>
              <button className="tw-btn tw-btn-ghost tw-btn-icon" aria-label={t('Move {name} to the Recycle Bin', { name: m.name })} title={t('Move to the Recycle Bin')} onClick={() => void api.removeLocalModel(m.name)}>
                <TrashIcon size={14} />
              </button>
            </div>
            {tuning === m.name && <LocalModelSettings model={m} models={state.models} hw={hw} onClose={() => setTuning(null)} />}
          </div>
        ))}
        {!state.models.length && !state.downloads.length && <p className="sidebar-empty">{t('No models yet. Pick a first one below, or search for one.')}</p>}
      </div>

      <div className="settings-card local-starters">
        <h3 className="t-heading">{t('Good first models')}</h3>
        <p className="field-note">{t('A few well-known models at the size most people pick, leaving out any too large for this PC.')}</p>
        {starters.map((s) => (
          <div key={s.repo} className="field-inline local-starter">
            <div className="local-starter-text">
              <span className="local-starter-name">
                {s.label}
                {best?.repo === s.repo && AND}
                {best?.repo === s.repo && <span className="local-best">{t('Best for this PC')}</span>}
              </span>
              {AND}
              <span className="field-note">{t(s.note)}</span>
            </div>
            <span className="field-note">{sizeLabel(s.size)}</span>
            {AND}
            <Fit fit={fitFor(s.size, hw, moeOf(s.repo))} />
            <button className="tw-btn tw-btn-sm local-starter-get" disabled={have(s.repo, s.quant) || busy(s.repo, s.quant)} onClick={() => void getStarter(s)}>
              {have(s.repo, s.quant) ? t('Downloaded') : busy(s.repo, s.quant) ? t('Downloading…') : t('Download')}
            </button>
          </div>
        ))}
        {starterError && <p className="form-error">{starterError}</p>}
      </div>

      <div className="settings-card local-search">
        <h3 className="t-heading">{t('Find a model')}</h3>
        <form
          className="library-try"
          onSubmit={(e) => {
            e.preventDefault()
            void search()
          }}
        >
          <input value={query} placeholder={t('Search Hugging Face, like qwen, gemma or mistral')} onChange={(e) => setQuery(e.target.value)} />
          <button className="tw-btn tw-btn-sm" type="submit" disabled={searching}>
            <SearchIcon size={14} />
            {searching ? t('Searching…') : t('Search')}
          </button>
        </form>
        <p className="field-note">{t('GGUF models that can chat, most downloaded first. Open one to see its sizes; smaller sizes lose a little quality and need far less memory. Q4_K_M is the usual choice.')}</p>
        {error && <p className="form-error">{error}</p>}
        {results && (
          <ul className="hub-results">
            {results.map((r) => {
              const v = variants[r.id]
              return (
                <li key={r.id} className="hub-model">
                  <button className="hub-model-head" aria-expanded={open === r.id} onClick={() => void toggle(r.id)}>
                    {open === r.id ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                    <span className="local-name">{r.id}</span>
                    {AND}
                    <span className="field-note">
                      {[paramsLabel(r.params), r.vision ? t('sees pictures') : '', tn('{count} downloads', r.downloads, { one: '{count} download', count: count(r.downloads) }), r.gated ? t('needs an account') : ''].filter(Boolean).join(' · ')}
                    </span>
                  </button>
                  {open === r.id && (
                    <div className="hub-variants">
                      {v === 'loading' && <p className="field-note">{t('Reading its files…')}</p>}
                      {v && typeof v === 'object' && 'error' in v && <p className="form-error">{v.error}</p>}
                      {Array.isArray(v) && !v.length && <p className="field-note">{t('No GGUF files in this repository.')}</p>}
                      {Array.isArray(v) &&
                        v.map((x) => (
                          <div key={x.name} className="field-inline hub-variant">
                            <span className="local-name">{x.name}</span>
                            {AND}
                            <span className="field-note">
                              {x.files.length > 1 ? tn('{size} in {n} parts', x.files.length, { one: '{size} in {n} part', size: sizeLabel(x.size) }) : sizeLabel(x.size)}
                            </span>
                            {AND}
                            <Fit fit={x.fit} />
                            <button className="tw-btn tw-btn-sm hub-download" disabled={busy(r.id, x.name) || r.gated || x.fit === 'no'} title={r.gated ? t('This model needs a Hugging Face account and accepted terms.') : undefined} onClick={() => void api.downloadLocalModel(r.id, x)}>
                              {busy(r.id, x.name) ? t('Downloading…') : t('Download')}
                            </button>
                          </div>
                        ))}
                    </div>
                  )}
                </li>
              )
            })}
            {!results.length && <li className="field-note">{t('Nothing matched.')}</li>}
          </ul>
        )}
      </div>
    </>
  )
}
