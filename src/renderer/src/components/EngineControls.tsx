import { useEffect, useMemo, useState } from 'react'
import { sizeLabel } from '@shared/localModels'
import { claudeModelOf, needsPlan, NO_PLANS, SIGN_IN, signInAdvice, usesPlan, withNewer, type EngineView, type OpenChoice, type OpenCodeState, type OpenSignIn, type StoryEngineStatus, type StoryModel } from '@shared/story'
import type { ModelInfo } from '@shared/types'
import { panel } from '../focus'
import { useCode } from '../codeStore'
import { useStore } from '../store'
import { engineWords } from '@shared/codeWords'
import { number, sentences, t, tn } from '@/words'

// What Story mode and the Code tab share when another program runs the session: whether it can
// run, the Claude accounts to choose between, and OpenCode with the models it can use.

export const tokens = (n: number): string => (n < 1000 ? String(n) : `${number(n / 1000, n < 10000 ? { minimumFractionDigits: 1, maximumFractionDigits: 1 } : { maximumFractionDigits: 0, useGrouping: false })}k`)
export const EFFORTS: Record<string, string> = { low: t('Low'), medium: t('Medium'), high: t('High'), xhigh: t('Extra high'), max: t('Max') }

export const CLAUDE_AGENT = 'claude-agent'

const LIMITS: Record<string, string> = {
  'five-hour': t('{percent}% of your five-hour limit used'),
  weekly: t('{percent}% of your weekly limit used'),
  'weekly Opus': t('{percent}% of your weekly Opus limit used'),
  'weekly Sonnet': t('{percent}% of your weekly Sonnet limit used')
}
/** How much of a Claude plan is used, once it is most of it. */
export const limitUsed = ({ percent, window }: NonNullable<EngineView['limit']>): string => (LIMITS[window] ?? t('{percent}% of your plan limit used')).replace('{percent}', number(percent))

/** The Claude models a session can use: Claude Code's own, and newer ones Anthropic lists that it doesn't know yet. */
export function useClaudeModels(engine: StoryEngineStatus | null): StoryModel[] {
  const listed = useStore((s) => s.models)
  return useMemo(() => withNewer(engine?.models ?? [], listed), [engine, listed])
}

/** The service a session on OpenCode is signed in to, when it uses one. */
export const signInOf = (st: EngineView, openCode: OpenCodeState | null): OpenSignIn | null =>
  (st.runner === 'opencode' && openCode?.signIns.find((x) => `${SIGN_IN}${x.id}` === st.open?.provider)) || null

/** Whether a Claude plan or another sign-in can be chosen at all in this version. */
export function usePlans(): boolean {
  useEffect(() => void useCode.getState().loadPlans(), [])
  return useCode((s) => s.plans)
}

/** Why the engine can't be sent a message as it is set now; null when it can. */
export function engineProblem(engine: StoryEngineStatus | null, st: EngineView, openCode: OpenCodeState | null, plans: boolean): string | null {
  if (!plans && needsPlan(st)) return engineWords(NO_PLANS)
  if (st.runner === 'opencode') {
    if (openCode && !openCode.installed) return t("OpenCode isn't on this PC yet. Get it from the button below.")
    if (!st.open) return t('Choose a model for OpenCode at the top.')
    const signIn = signInOf(st, openCode)
    if (signIn && !signIn.models) return t("You're signed out of {name}. Sign in again from the OpenCode button below.", { name: signIn.name })
    if (st.open.provider !== CLAUDE_AGENT) return null
  }
  if (!engine || engine.account !== st.account) return null
  if (engine.problem) return engine.problem
  if (usesPlan(st) && !engine.plan) return engineWords(signInAdvice('Claude Code isn\'t signed in with a Claude plan. Run "claude auth login" in a terminal, then check again.', st.account))
  if (!usesPlan(st) && !engine.apiKey) return t('There is no Anthropic API key in Settings → Model providers.')
  return null
}

/** Tasogare's copy of OpenCode as it stands, kept up to date while a session uses it. */
export function useOpenCode(wanted: boolean): OpenCodeState | null {
  useEffect(() => {
    if (!wanted) return
    void useCode.getState().loadOpenCode()
    // Once a day at most, and only when there is a copy to keep up to date.
    void (async () => {
      if ((await window.twilight.openCodeState()).installed) useCode.setState({ openCode: await window.twilight.checkOpenCode() })
    })().catch(() => {})
    if (!useStore.getState().models.length) void useStore.getState().refreshModels()
  }, [wanted])
  return useCode((s) => s.openCode)
}

/** The model a session on OpenCode uses, whichever kind it is. */
export function openModelOf(engine: EngineView, listed: ModelInfo[], claude: StoryModel[], openCode: OpenCodeState | null): { name: string; efforts: string[]; local: boolean } | null {
  const { open } = engine
  const theirs = open?.provider === CLAUDE_AGENT ? claude : open?.provider.startsWith(SIGN_IN) ? (signInOf(engine, openCode)?.models ?? []) : null
  const own = open?.provider === CLAUDE_AGENT ? claudeModelOf(claude, open.model) : undefined
  if (own) return { name: own.name, efforts: own.efforts, local: false }
  if (theirs) return theirs.flatMap((m) => (m.value === open!.model ? [{ name: m.name, efforts: m.efforts, local: false }] : []))[0] ?? null
  return listed.flatMap((m) => (!m.hidden && m.providerId === open?.provider && m.id === open.model ? [{ name: m.name, efforts: m.options?.efforts ?? [], local: !!m.local }] : []))[0] ?? null
}

/** What OpenCode can work with: Claude by its own method, what it is signed in to, then every model shown in Settings. */
export function OpenModelSelect({ engine, models, disabled, onChoose }: { engine: EngineView; models: StoryModel[]; disabled: boolean; onChoose: (name: string, open: OpenChoice) => void }) {
  // Claude is listed here by its own method, which is on a plan.
  const found = useCode((s) => s.engine?.found && s.plans)
  const openCode = useCode((s) => s.openCode)
  const all = useStore((s) => s.models)
  const listed = all.filter((m) => !m.hidden)
  const providers = useStore((s) => s.providers).filter((p) => p.enabled && listed.some((m) => m.providerId === p.id))
  const { open } = engine
  // One chosen by its full id is shown as the entry Claude Code has for it since.
  const chosen = open ? `${open.provider}::${(open.provider === CLAUDE_AGENT && found && claudeModelOf(models, open.model)?.value) || open.model}` : ''
  const choose = (value: string): void => {
    const at = value.indexOf('::')
    // Another model may not know this level of effort, so it starts on its own default.
    const next = { provider: value.slice(0, at), model: value.slice(at + 2), effort: '' }
    onChoose(openModelOf({ ...engine, open: next }, all, models, openCode)?.name ?? next.model, next)
  }
  return (
    <select className="code-model no-drag" aria-label={t('Model')} disabled={disabled} value={chosen} onChange={(e) => choose(e.target.value)}>
      {!open && <option value="">{t('Choose a model')}</option>}
      {open && !openModelOf(engine, all, found ? models : [], openCode) && <option value={chosen}>{open.model}</option>}
      {found && models.length > 0 && (
        <optgroup label={t('Claude plan, through OpenCode')}>
          {models.map((m) => (
            <option key={m.value} value={`${CLAUDE_AGENT}::${m.value}`} title={m.note}>
              {m.name}
            </option>
          ))}
        </optgroup>
      )}
      {(openCode?.signIns ?? []).map(
        (x) =>
          !!x.models?.length && (
            <optgroup key={x.id} label={t('{name} plan, through OpenCode', { name: x.name })}>
              {x.models.map((m) => (
                <option key={m.value} value={`${SIGN_IN}${x.id}::${m.value}`}>
                  {m.name}
                </option>
              ))}
            </optgroup>
          )
      )}
      {providers.map((p) => (
        <optgroup key={p.id} label={p.name}>
          {listed
            .filter((m) => m.providerId === p.id)
            .map((m) => (
              <option key={m.id} value={`${p.id}::${m.id}`}>
                {m.name}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  )
}

/** Has OpenCode look again at what the services it is signed in to offer. Without `now`, not if it just did. */
const askSignIns = (now?: boolean): Promise<void> => window.twilight.refreshSignIns(now).then((openCode) => useCode.setState({ openCode }), () => {})

/** Tasogare's own copy of OpenCode: getting it, keeping it up to date, and going back. */
export function OpenCodePanel({ about, state, inUse, onUse, onClose }: { about: string; state: OpenCodeState | null; inUse: boolean; onUse: () => void; onClose: () => void }) {
  const [checked, setChecked] = useState(false)
  const busy = state?.busy ?? null
  return (
    <section
      className="story-accounts story-opencode"
      {...panel}
      aria-label="OpenCode"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>{state?.installed ? `OpenCode ${state.installed}` : 'OpenCode'}</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          {t('Done')}
        </button>
      </div>
      <p className="field-note">
        {sentences(about, t('Tasogare keeps its own copy, apart from any OpenCode you installed yourself.'))}
      </p>
      {busy ? (
        <p className="field-note" role="status">
          <span className="tw-spin" /> {busy.what === 'test' ? t('Testing it with a made-up model') : busy.total ? t('Downloading, {done} of {all}', { done: sizeLabel(busy.done), all: sizeLabel(busy.total) }) : t('Downloading')}
        </p>
      ) : (
        <div className="story-account-row">
          {!state?.installed && (
            <button className="tw-btn tw-btn-primary tw-btn-sm" onClick={() => void useCode.getState().installOpenCode()}>
              {t('Get OpenCode')}
            </button>
          )}
          {state?.installed && !inUse && (
            <button className="tw-btn tw-btn-primary tw-btn-sm" onClick={onUse}>
              {t('Use OpenCode')}
            </button>
          )}
          {state?.installed && state.latest && (
            <button className="tw-btn tw-btn-sm" onClick={() => void useCode.getState().installOpenCode()}>
              {t('Update to {latest}', { latest: state.latest })}
            </button>
          )}
          {state?.installed && (
            <button className="tw-btn tw-btn-sm" onClick={() => void useCode.getState().loadOpenCode(true).then(() => (setChecked(true), askSignIns(true)))}>
              {t('Check for updates')}
            </button>
          )}
          {state?.previous && (
            <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void useCode.getState().goBackOpenCode()}>
              {t('Use {previous} instead', { previous: state.previous })}
            </button>
          )}
          <span className="field-note">{state?.installed ? (checked && !state.latest ? t('Up to date') : '') : t('About 140 MB from its official releases on GitHub, checked before it is opened.')}</span>
        </div>
      )}
      {state?.problem && !busy && (
        <p className="field-note story-opencode-problem" role="alert">
          {state.problem}
        </p>
      )}
      {state?.installed && !busy && state.signIns.length > 0 && <SignIns state={state} />}
    </section>
  )
}

/** The services OpenCode can sign in to, so a plan you have there can be used in place of an API key. */
function SignIns({ state }: { state: OpenCodeState }) {
  const [leaving, setLeaving] = useState<string | null>(null)
  const { signing } = state
  // What they offer changes now and then, and so can whether you are still signed in. Another version of OpenCode may know other models.
  useEffect(() => void askSignIns(), [state.installed])
  const signOut = async (id: string): Promise<void> => {
    setLeaving(id)
    await useCode.getState().signOut(id)
    setLeaving(null)
  }
  return (
    <div className="story-sign-ins">
      <b>{t('Sign-ins')}</b>
      <p className="field-note">{t("Use a plan you have with one of these in place of an API key. You sign in on the service's own page, which may call the app OpenCode. OpenCode keeps the sign-in with its files on this PC, and Tasogare never reads it.")}</p>
      <ul>
        {state.signIns.map((x) => (
          <li key={x.id} data-sign-in={x.id}>
            <div className="story-account-row">
              {x.name}
              <span className="field-note">{x.models ? tn('Signed in · {n} models', x.models.length, { one: 'Signed in · {n} model' }) : x.about}</span>
              <span className="tw-spacer" />
              {signing?.id === x.id ? (
                <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => void useCode.getState().cancelSignIn()}>
                  {t('Cancel')}
                </button>
              ) : x.models ? (
                <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={!!signing || !!leaving} onClick={() => void signOut(x.id)}>
                  {leaving === x.id ? t('Signing out…') : t('Sign out')}
                </button>
              ) : (
                <button className="tw-btn tw-btn-sm" disabled={!!signing || !!leaving} onClick={() => void useCode.getState().signIn(x.id)}>
                  {t('Sign in')}
                </button>
              )}
            </div>
            {signing?.id === x.id && (
              <div className="story-account-how" role="status">
                <span className="field-note">
                  <span className="tw-spin" /> {!signing.url ? t('Asking OpenCode for the sign-in page…') : signing.code ? t('Waiting for you to sign in at {host}, in your browser. Type this code there:', { host: signing.host ?? '' }) : t('Waiting for you to sign in at {host}, in your browser.', { host: signing.host ?? '' })}
                </span>
                {signing.code && (
                  <>
                    <code>{signing.code}</code>
                    <button className="tw-btn tw-btn-sm" onClick={() => void window.twilight.copyText(signing.code!)}>
                      {t('Copy code')}
                    </button>
                  </>
                )}
                {signing.url && (
                  <button className="tw-btn tw-btn-ghost tw-btn-sm" title={t("For another browser, or if the page didn't open")} onClick={() => void window.twilight.copyText(signing.url!)}>
                    {t('Copy address')}
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {state.signInProblem && (
        <p className="field-note story-opencode-problem" role="alert">
          {state.signInProblem}
        </p>
      )}
    </div>
  )
}

/** Your Claude accounts, the one in use, and how to sign in to another. */
export function Accounts({ inUse, onChoose, onClose }: { inUse: string; onChoose: (id: string, name: string) => void; onClose: () => void }) {
  const accounts = useCode((s) => s.accounts)
  const [found, setFound] = useState<Record<string, StoryEngineStatus | string>>({})
  const [name, setName] = useState('')
  const ask = async (id: string, refresh: boolean): Promise<void> => {
    setFound(({ [id]: _, ...rest }) => rest)
    const status = await window.twilight.storyStatus(refresh, id).catch((err) => String(err))
    setFound((f) => ({ ...f, [id]: status }))
    if (id === inUse) void useCode.getState().checkEngine()
  }
  useEffect(() => void useCode.getState().loadAccounts(), [])
  useEffect(() => {
    for (const a of accounts) if (!found[a.id]) void ask(a.id, true)
  }, [accounts])
  const add = async (): Promise<void> => {
    if (name.trim() && (await useCode.getState().addAccount(name))) setName('')
  }
  return (
    <section
      className="story-accounts"
      {...panel}
      aria-label={t('Claude accounts')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>{t('Claude accounts')}</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          {t('Done')}
        </button>
      </div>
      <ul>
        {accounts.map((a) => {
          const s = found[a.id]
          const status = typeof s === 'object' ? s : null
          return (
            <li key={a.id} data-account={a.id}>
              <div className="story-account-row">
                <label>
                  <input type="radio" name="story-account" checked={inUse === a.id} disabled={!status?.plan} onChange={() => onChoose(a.id, a.name)} />
                  {a.name}
                </label>
                <span className="field-note">{!s ? t('Checking…') : status ? (status.problem ?? (status.plan ? [status.plan, status.email].filter(Boolean).join(' · ') : t('Not signed in'))) : String(s)}</span>
                <span className="tw-spacer" />
                {a.id !== 'main' && a.id !== inUse && (
                  <button className="tw-btn tw-btn-ghost tw-btn-sm" title={t('Takes it off this list. Claude Code stays signed in to it.')} onClick={() => void useCode.getState().removeAccount(a.id)}>
                    {t('Remove')}
                  </button>
                )}
              </div>
              {status && !status.plan && !status.problem && (
                <div className="story-account-how">
                  <span className="field-note">{t("To sign in, run this in PowerShell and follow Claude Code's own page. Then check again.")}</span>
                  <code>{a.signIn}</code>
                  <button className="tw-btn tw-btn-sm" onClick={() => void window.twilight.copyText(a.signIn)}>
                    {t('Copy')}
                  </button>
                  <button className="tw-btn tw-btn-sm" onClick={() => void ask(a.id, true)}>
                    {t('Check again')}
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <form
        className="story-account-add"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <input value={name} maxLength={40} placeholder={t('Name for another account')} aria-label={t('Name for another account')} onChange={(e) => setName(e.target.value)} />
        <button className="tw-btn tw-btn-sm" type="submit" disabled={!name.trim()}>
          {t('Add account')}
        </button>
      </form>
    </section>
  )
}
