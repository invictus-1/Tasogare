import { shell } from 'electron'
import { NO_PLANS, SIGN_IN, type OpenSigning, type OpenSignIn, type StoryModel } from '@shared/story'
import { kvGet, kvSet } from '../db'
import { plansAllowed } from '../edition'
import { signedInTo, signInService, withOpenCode, type Integration } from './openCode'
import { engineError, engineWords } from '@shared/codeWords'
import { key, t } from '@shared/words'

// Signing in to a service through OpenCode, to use a plan you have there in place of an API key.
//
// The sign-in is between you, the service and OpenCode. Tasogare has OpenCode begin one, opens the
// service's own page in your browser, and waits to be told it is done. OpenCode keeps what comes of
// it among its own files (in the data folder, openCode.ts), renews it, and is the only one to use
// it: Tasogare never asks for it, and keeps only which services there are and what models they had.
//
// Only services that have a way in meant for programs like this are here. One account for each, so
// there is nothing to change between by itself.

interface Service {
  id: string
  name: string
  about: string
  method: string
  answer?: Record<string, string>
  /** Where its sign-in page is. An address anywhere else is never opened. */
  at: string
}

const SERVICES: Service[] = [
  { id: 'openai', name: 'ChatGPT', about: key('With a ChatGPT plan'), method: 'chatgpt-token-sharing', at: 'auth.openai.com' },
  { id: 'github-copilot', name: 'GitHub Copilot', about: key('With a Copilot plan'), method: 'device', answer: { deploymentType: 'github.com' }, at: 'github.com' },
  { id: 'xai', name: 'SuperGrok', about: key('With a SuperGrok plan'), method: 'device', at: 'x.ai' },
  { id: 'google-ai-plan', name: 'Google AI', about: key('With a Google AI Ultra plan'), method: 'google', at: 'accounts.google.com' }
]
const serviceOf = (id: string): Service => {
  const service = SERVICES.find((s) => s.id === id)
  if (!service) throw new Error(t("Tasogare doesn't know that service."))
  return service
}

interface Saved {
  at?: number
  /** The OpenCode that was asked: another version may know other models. */
  version?: string
  models?: Record<string, StoryModel[]>
}
const KEY = 'story.opencode.signins'
const saved = (): Saved => kvGet<Saved>(KEY) ?? {}
const FRESH = 10 * 60 * 1000

let signing: OpenSigning | null = null
let problem: string | null = null
let stop: AbortController | null = null
let tell: () => void = () => {}
export const onSignIn = (listener: () => void): void => void (tell = listener)

let open: (url: string) => void = (url) => void shell.openExternal(url)
/** Where the suite has a sign-in page go, in place of your browser. */
export const useTestBrowser = (with_: (url: string) => void): void => void (open = with_)

export const signInState = (): { signIns: OpenSignIn[]; signing: OpenSigning | null; signInProblem: string | null } => ({
  signIns: plansAllowed() ? SERVICES.map(({ id, name, about }) => ({ id, name, about: t(about), models: saved().models?.[id] ?? null })) : [],
  signing,
  signInProblem: problem
})

/** The service a model is used through, when it is one of these: its name, and its models if you are signed in. */
export function signInOf(provider: string): { service: string; name: string; models: StoryModel[] | null } | null {
  const service = provider.startsWith(SIGN_IN) && SERVICES.find((s) => s.id === provider.slice(SIGN_IN.length))
  return service ? { service: service.id, name: service.name, models: saved().models?.[service.id] ?? null } : null
}

type Call = Parameters<Parameters<typeof withOpenCode>[2]>[0]

/** Has OpenCode running with nothing allowed but these services, once it has loaded what it knows of them. With `lists` it looks for newer models too. */
const withServices = <T>(exe: string, ids: string[], lists: boolean, work: (call: Call) => Promise<T>): Promise<T> =>
  withOpenCode(
    exe,
    {
      warming: false,
      providers: Object.assign({}, ...ids.map(signInService)),
      policies: ['provider.use', 'integration.connect'].flatMap((action) => [{ action, resource: '*', effect: 'deny' }, ...ids.map((resource) => ({ action, resource, effect: 'allow' }))])
    },
    async (call) => {
      // It answers before it has loaded them.
      for (const end = Date.now() + 20_000; ; await wait(100)) {
        const list = await integrations(call).catch(() => [])
        if (ids.every((id) => list.some((i) => i.id === id && i.methods.some((m) => m.type === 'oauth')))) return work(call)
        if (Date.now() > end) throw new Error(t('OpenCode has no way to sign in there. Update it, and try again.'))
      }
    },
    lists
  )

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const integrations = async (call: Call): Promise<Integration[]> => (await call<{ data: Integration[] }>('GET', '/api/integration')).data

interface Listed {
  id: string
  providerID: string
  name?: string
  enabled?: boolean
  variants?: { id: string }[]
  capabilities?: { tools?: boolean; output?: string[] }
}

/**
 * How long the models must have stayed the same. OpenCode answers with the ones it knew, then adds
 * what it fetches, and doesn't say when that is done. Stopped before it, it would never have them.
 */
const QUIET = 4000

/** The models these services give you. Some ask the service itself which those are, which takes a moment. */
async function modelsOf(call: Call, ids: string[]): Promise<Record<string, StoryModel[]>> {
  let found: Record<string, StoryModel[]> = {}
  let last = ''
  let since = Date.now()
  for (const end = Date.now() + 15_000; Date.now() < end; await wait(250)) {
    const { data } = await call<{ data: Listed[] }>('GET', '/api/model')
    found = Object.fromEntries(
      ids.map((id) => [
        id,
        data
          // A story and a coding session are both done with tools.
          .filter((m) => m.providerID === id && m.enabled !== false && m.capabilities?.tools !== false && (m.capabilities?.output?.includes('text') ?? true))
          .map((m) => ({ value: m.id, name: m.name ?? m.id, note: '', efforts: (m.variants ?? []).map((v) => v.id) }))
      ])
    )
    const now = JSON.stringify(found)
    if (now !== last) since = Date.now()
    last = now
    if (Date.now() - since > QUIET && ids.every((id) => found[id].length)) break
  }
  return found
}

/** Asks OpenCode again which services it is signed in to and what they offer, unless that was just done. */
export async function checkSignIns(copy: { exe: string; version: string } | null, now = false): Promise<void> {
  const { at = 0, version, models = {} } = saved()
  const ids = Object.keys(models)
  if (!plansAllowed() || !copy || signing || !ids.length || (!now && version === copy.version && Date.now() - at < FRESH)) return
  kvSet(KEY, { ...saved(), at: Date.now(), version: copy.version })
  const found = await withServices(copy.exe, ids, true, async (call) => {
    const list = await integrations(call)
    return modelsOf(call, ids.filter((id) => signedInTo(list, id)))
  })
  // You may have signed in or out somewhere meanwhile: one not asked about stays as it is, and one you left stays left.
  const still = Object.entries(saved().models ?? {}).filter(([id]) => !ids.includes(id) || found[id])
  kvSet(KEY, { ...saved(), models: Object.fromEntries(still.map(([id, list]) => [id, found[id]?.length ? found[id] : list])) })
  tell()
}

/** A service that has ended its sign-in is one you are signed out of. */
export function noteSignedOut(id: string): void {
  const { [id]: _, ...models } = saved().models ?? {}
  kvSet(KEY, { ...saved(), models })
  tell()
}

/** Whether an address is the service's own sign-in page. */
export function signInPage(url: unknown, at: string): URL | null {
  try {
    const page = new URL(String(url))
    return page.protocol === 'https:' && !page.username && !page.password && !page.port && (page.hostname === at || page.hostname.endsWith(`.${at}`)) ? page : null
  } catch {
    return null
  }
}

type Attempt = { attemptID: string; url: string; instructions?: string; mode: string }
type Standing = { status: 'pending' | 'complete' | 'failed' | 'expired'; message?: string }

/** Signs in to a service: its page opens in your browser, and this waits until you are done there. */
export async function signIn(exe: string, id: string): Promise<void> {
  if (!plansAllowed()) throw new Error(NO_PLANS)
  const { name, method, answer, at } = serviceOf(id)
  if (signing) throw new Error(t('Finish the other sign-in first, or cancel it.'))
  signing = { id, host: null, url: null, code: null }
  problem = null
  const stopped = (stop = new AbortController()).signal
  tell()
  try {
    await withServices(exe, [id], true, async (call) => {
      const before = (await integrations(call)).find((i) => i.id === id)?.connections ?? []
      if (stopped.aborted) return
      const { data: attempt } = await call<{ data: Attempt }>('POST', `/api/integration/${id}/connect/oauth`, { methodID: method, ...(answer ? { answer } : {}) })
      const on = `/api/integration/${id}/connect/oauth/${encodeURIComponent(attempt.attemptID)}`
      let standing: Standing = { status: 'pending' }
      try {
        const page = signInPage(attempt.url, at)
        if (!page || attempt.mode !== 'auto') throw new Error(t("OpenCode gave a sign-in page for {name} that isn't one Tasogare knows, so it wasn't opened.", { name }))
        signing = { id, host: page.hostname, url: page.href, code: /\bcode:?\s+([A-Z0-9][A-Z0-9-]{3,19})\b/i.exec(attempt.instructions ?? '')?.[1] ?? null }
        tell()
        if (!stopped.aborted) open(page.href)
        while (standing.status === 'pending' && !stopped.aborted) {
          await wait(500)
          standing = (await call<{ data: Standing }>('GET', on)).data
        }
      } finally {
        if (standing.status === 'pending') await call('DELETE', on).catch(() => {})
      }
      if (stopped.aborted && standing.status !== 'complete') return
      if (standing.status === 'expired') throw new Error(t('The sign-in to {name} took too long. Try again.', { name }))
      if (standing.status !== 'complete') throw new Error(standing.message ? t("{name} didn't sign you in: {what}", { name, what: standing.message.slice(0, 300) }) : t("{name} didn't sign you in.", { name }))
      // One account for each: the one just signed in to.
      for (const old of before) if (old.type === 'credential' && old.id) await call('DELETE', `/api/credential/${encodeURIComponent(old.id)}`)
      const models = (await modelsOf(call, [id]))[id]
      kvSet(KEY, { ...saved(), at: Date.now(), models: { ...saved().models, [id]: models } })
      if (!models.length) problem = t("You're signed in to {name}, but it listed no models. Your plan may not include any.", { name })
    })
  } catch (err) {
    if (!stopped.aborted) problem = engineWords(err instanceof Error ? err.message : String(err))
  } finally {
    signing = null
    stop = null
    tell()
  }
}

export const cancelSignIn = (): void => stop?.abort()

/** Signs out of a service: OpenCode tells the service where it can, and forgets its sign-in. */
export async function signOut(exe: string, id: string): Promise<void> {
  if (!plansAllowed()) throw new Error(NO_PLANS)
  const { name } = serviceOf(id)
  if (signing) throw new Error(t('Finish the other sign-in first, or cancel it.'))
  problem = null
  await withServices(exe, [id], false, async (call) => {
    for (const c of (await integrations(call)).find((i) => i.id === id)?.connections ?? []) if (c.type === 'credential' && c.id) await call('DELETE', `/api/credential/${encodeURIComponent(c.id)}`)
    if ((await integrations(call)).find((i) => i.id === id)?.connections.some((c) => c.type === 'credential')) throw new Error(t('OpenCode is still signed in to {name}. Try again.', { name }))
  }).catch((err) => {
    throw engineError(err)
  })
  noteSignedOut(id)
}
