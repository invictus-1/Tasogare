import { THIS_PC } from '@shared/localModels'
import { ENGINE_KEY } from '../engineKey'
import { randomUUID, createHash } from 'node:crypto'
import type { ModelInfo, ModelOptions, ProviderConfig, ProviderStatus } from '@shared/types'
import { kvDelete, kvGet, kvSet } from '../db'
import { copySecret, deleteSecret, getSecret, hasSecret, setSecret } from '../secrets'
import { anthropicProvider, describeAnthropicError, staleThinking } from './anthropic'
import { noteModel } from './failures'
import { openaiProvider } from './openai'
import type { Provider } from './types'
import { key, t } from '@shared/words'

// Models start hidden: you tick the ones you want in the picker (shownModels).
const DEFAULT_PROVIDERS: ProviderConfig[] = [
  { id: 'anthropic', kind: 'anthropic', name: 'Anthropic', enabled: true, shownModels: [] },
  { id: 'ollama', kind: 'openai', name: 'Ollama', baseUrl: 'http://localhost:11434/v1', enabled: true, shownModels: [] },
  { id: 'lmstudio', kind: 'openai', name: 'LM Studio', baseUrl: 'http://localhost:1234/v1', enabled: true, shownModels: [] }
]

/**
 * Once, for providers saved before models started hidden: keep showing only the model in use, so
 * the picker starts with just that and you add the rest yourself.
 */
export function migrateToShownModels(inUse: { providerId: string; modelId: string }): void {
  if (kvGet<boolean>('providers.shownModels')) return
  const stored = kvGet<ProviderConfig[]>('providers')
  if (stored) kvSet('providers', stored.map((p) => (p.shownModels ? p : { ...p, shownModels: p.id === inUse.providerId ? [inUse.modelId] : [] })))
  kvSet('providers.shownModels', true)
}

let modelCache: ModelInfo[] | null = null
/** Counts up each time the providers change, so a list asked for before that can tell it is out of date. */
let listTurn = 0
function forgetList(): void {
  modelCache = null
  listTurn++
}
/** How the last conversation with each provider went (kept in memory; shown on the Providers page). */
const statuses = new Map<string, ProviderStatus>()

export function implFor(config: ProviderConfig): Provider {
  const own = config.kind === 'anthropic' ? anthropicProvider : openaiProvider
  return {
    ...own,
    generate: async (req) => {
      try {
        return await own.generate(req)
      } catch (err) {
        // One refused for its old thinking is sent again without it (chat.ts), so nothing went wrong.
        if (!req.signal.aborted && !staleThinking(err)) noteModel(__HERE__, err)
        throw err
      }
    }
  }
}

type Stored = Omit<ProviderConfig, 'hasKey' | 'keys' | 'status'>
const strip = ({ hasKey: _h, keys: _k, status: _s, ...p }: ProviderConfig): Stored => p

// A provider can keep several keys, by name. `provider:<id>` always holds the one in use, which is
// all that requests read; each saved key also has its own copy to switch back to.
interface KeyRing {
  active: string
  list: { id: string; name: string; tail?: string }[]
}
const ringName = (id: string): string => `provider.keys:${id}`
const keySecret = (id: string, keyId: string): string => `provider-key:${id}:${keyId}`
const keyName = (n: number): string => t('Key {n}', { n: String(n) })
/** The last four characters, to tell keys apart by; none for one so short they would give it away. */
const tailOf = (key: string): string | undefined => (key.length >= 20 ? key.slice(-4) : undefined)

/** A provider's saved keys. A key from before there could be several becomes the first of them. */
function keyRing(id: string): KeyRing {
  const stored = kvGet<KeyRing>(ringName(id))
  if (stored) return stored
  if (!hasSecret(`provider:${id}`)) return { active: '', list: [] }
  let tail: string | undefined
  try {
    tail = tailOf(getApiKey(id) ?? '')
  } catch {
    // A key encrypted on another PC can't be read here; it is still listed, to be removed.
  }
  const first = { id: randomUUID(), name: keyName(1), tail }
  copySecret(`provider:${id}`, keySecret(id, first.id))
  const ring = { active: first.id, list: [first] }
  kvSet(ringName(id), ring)
  return ring
}

function saveRing(id: string, ring: KeyRing): ProviderConfig[] {
  if (ring.list.length) {
    kvSet(ringName(id), ring)
    copySecret(keySecret(id, ring.active), `provider:${id}`)
  } else {
    kvDelete(ringName(id))
    deleteSecret(`provider:${id}`)
  }
  statuses.delete(id)
  forgetList()
  return getProviders()
}

/** The first "Key n" not taken. */
function nextName(ring: KeyRing): string {
  let n = ring.list.length + 1
  while (ring.list.some((k) => k.name === keyName(n))) n++
  return keyName(n)
}

const readKey = (id: string, keyId: string): string | undefined => {
  try {
    return getSecret(keySecret(id, keyId))
  } catch {
    return undefined
  }
}

/** Saves another key and puts it in use. One already saved is put in use again, not kept twice. */
export function addProviderKey(id: string, name: string, apiKey: string): ProviderConfig[] {
  getProvider(id)
  const key = cleanApiKey(apiKey)
  if (!key) throw new Error(t('Paste a key first.'))
  const ring = keyRing(id)
  const given = name.trim()
  const same = ring.list.find((k) => readKey(id, k.id) === key)
  if (same) {
    return saveRing(id, { active: same.id, list: ring.list.map((k) => (k === same && given ? { ...k, name: given } : k)) })
  }
  const added = { id: randomUUID(), name: given || nextName(ring), tail: tailOf(key) }
  setSecret(keySecret(id, added.id), key)
  return saveRing(id, { active: added.id, list: [...ring.list, added] })
}

export function useProviderKey(id: string, keyId: string): ProviderConfig[] {
  const ring = keyRing(id)
  if (!ring.list.some((k) => k.id === keyId)) throw new Error(t('That key is no longer saved.'))
  return ring.active === keyId ? getProviders() : saveRing(id, { ...ring, active: keyId })
}

export function renameProviderKey(id: string, keyId: string, name: string): ProviderConfig[] {
  const ring = keyRing(id)
  if (name.trim()) kvSet(ringName(id), { ...ring, list: ring.list.map((k) => (k.id === keyId ? { ...k, name: name.trim() } : k)) })
  return getProviders()
}

/** Forgets a key. If it was in use, the first one left takes over. */
export function removeProviderKey(id: string, keyId: string): ProviderConfig[] {
  const ring = keyRing(id)
  if (!ring.list.some((k) => k.id === keyId)) return getProviders()
  const list = ring.list.filter((k) => k.id !== keyId)
  deleteSecret(keySecret(id, keyId))
  return saveRing(id, { active: ring.active === keyId ? (list[0]?.id ?? '') : ring.active, list })
}

// Only the provider identity, protocol and exact endpoint already in use here survive a restore.
// Keep this list in the local pending note. Never accept an approval list from the backup.
const destination = (p: ProviderConfig): string => 'provider:' + createHash('sha256').update(JSON.stringify([p.id, p.kind, p.baseUrl ?? ''])).digest('hex')
const records = (): ProviderConfig[] => kvGet<ProviderConfig[]>('providers') ?? DEFAULT_PROVIDERS
export const knownProviders = (): string[] => records().filter(p => !p.reviewAddress).map(destination)
export function guardProviders(saved: ProviderConfig[] | undefined, known: string[]): ProviderConfig[] {
  const seen = new Set<string>()
  const trusted = new Set(known)
  return (saved ?? DEFAULT_PROVIDERS).map(p => {
    if (!p || typeof p.id !== 'string' || !p.id || seen.has(p.id) || !['openai', 'anthropic'].includes(p.kind) ||
      (p.baseUrl !== undefined && typeof p.baseUrl !== 'string')) throw new Error(t('This backup has invalid model providers.'))
    seen.add(p.id)
    return trusted.has(destination(p)) && !p.reviewAddress ? p : { ...p, enabled: false, reviewAddress: true }
  })
}

const reviewFirst = key('Check this restored address in Settings → Model providers before using it.')
export function approveProviderAddress(id: string, expected: string, address: string): ProviderConfig[] {
  const list = records()
  const p = list.find(v => v.id === id)
  if (id === THIS_PC || !p?.reviewAddress || (p.baseUrl ?? '') !== expected) throw new Error(t('The saved address changed. Reopen Model providers.'))
  const url = new URL(address)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      url.href !== address) throw new Error(t('Check the full server address and try again.'))
  kvSet('providers', list.map(v => v.id === id ? {
    ...v, baseUrl: v.kind === 'anthropic' && url.href === 'https://api.anthropic.com/' ? undefined : url.href,
    enabled: true, reviewAddress: false
  } : v))
  forgetList()
  return getProviders()
}

export function getProviders(): ProviderConfig[] {
  const stored = kvGet<ProviderConfig[]>('providers') ?? DEFAULT_PROVIDERS
  return stored.map((kept) => {
    // Only yours have a name you gave; this one's is Tasogare's.
    const p = kept.id === THIS_PC ? { ...kept, name: t('This PC') } : kept
    if (p.reviewAddress) return { ...p, enabled: false, hasKey: false, keys: [], status: undefined }
    const ring = keyRing(p.id)
    return { ...p, hasKey: hasSecret(`provider:${p.id}`), keys: ring.list.map((k) => ({ ...k, active: k.id === ring.active })), status: statuses.get(p.id) }
  })
}

export function getProvider(id: string): ProviderConfig {
  const p = getProviders().find((x) => x.id === id)
  if (p?.reviewAddress) throw new Error(t(reviewFirst))
  if (!p) throw new Error(t('Provider "{id}" isn\'t set up. Pick another model.', { id }))
  return p
}

/**
 * A key as pasted, minus what tends to come along with it: an "ANTHROPIC_API_KEY=" or
 * "x-api-key:" prefix (with export, set or $env: before it), "Bearer", quotes, and spaces or
 * line breaks from copying across lines.
 */
export function cleanApiKey(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:export\s+|set\s+|\$env:)/i, '')
    .replace(/^[A-Za-z0-9_-]+\s*[=:]\s*/, '')
    .replace(/^bearer\s+/i, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, '')
}

// Cleaned on the way out too, so a key saved before cleaning existed works without re-pasting.
export function getApiKey(id: string): string | undefined {
  if (records().some(p => p.id === id && p.reviewAddress)) return undefined
  if (id === THIS_PC) return ENGINE_KEY
  const key = getSecret(`provider:${id}`)
  return key === undefined ? undefined : cleanApiKey(key)
}

/** Saves a provider's settings. With `apiKey`, the key in use is replaced by it (or, left empty, removed). */
export function saveProvider(config: ProviderConfig, apiKey?: string): ProviderConfig[] {
  return storeProvider(config, apiKey)
}

/** Only the engine that has just started can rebind This PC to its fresh loopback port. */
export function runningProvider(port: number, shownModels: string[]): void {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(t('Invalid local engine port.'))
  storeProvider({ id: THIS_PC, kind: 'openai', name: t('This PC'), baseUrl: `http://127.0.0.1:${port}/v1`, enabled: true, shownModels }, undefined, true)
}

function storeProvider(config: ProviderConfig, apiKey?: string, running = false): ProviderConfig[] {
  if (!running && records().some(p => p.id === config.id && p.reviewAddress)) throw new Error(t(reviewFirst))
  const list = getProviders().filter((p) => p.id !== config.id).map(strip)
  list.push(strip(config))
  kvSet('providers', list)
  forgetList()
  if (apiKey !== undefined) {
    const key = cleanApiKey(apiKey)
    const ring = keyRing(config.id)
    if (!key) return ring.active ? removeProviderKey(config.id, ring.active) : getProviders()
    if (!ring.active) return addProviderKey(config.id, '', key)
    setSecret(keySecret(config.id, ring.active), key)
    return saveRing(config.id, { ...ring, list: ring.list.map((k) => (k.id === ring.active ? { ...k, tail: tailOf(key) } : k)) })
  }
  return getProviders()
}

export function deleteProvider(id: string): ProviderConfig[] {
  kvSet('providers', getProviders().filter((p) => p.id !== id).map(strip))
  for (const k of keyRing(id).list) deleteSecret(keySecret(id, k.id))
  kvDelete(ringName(id))
  deleteSecret(`provider:${id}`)
  statuses.delete(id)
  forgetList()
  return getProviders()
}

/** A model as last listed (kept on disk, so it works offline). */
export function modelInfo(providerId: string, modelId: string): ModelInfo | undefined {
  const list = modelCache ?? kvGet<ModelInfo[]>(`models:${providerId}`) ?? []
  return list.find((m) => m.providerId === providerId && m.id === modelId)
}

/** A model's options from the last fetched list (kept on disk, so it works offline). */
export function modelOptions(providerId: string, modelId: string): ModelOptions | undefined {
  const list = modelCache ?? kvGet<ModelInfo[]>(`models:${providerId}`) ?? []
  return list.find((m) => m.providerId === providerId && m.id === modelId)?.options
}

/** Applies the user's per-model settings (labels, hidden, hand-added ids) to a provider's list. */
function personalize(p: ProviderConfig, listed: ModelInfo[]): ModelInfo[] {
  const ids = new Set(listed.map((m) => m.id))
  const custom: ModelInfo[] = (p.customModels ?? [])
    .filter((id) => !ids.has(id))
    .map((id) => ({ id, providerId: p.id, name: id, local: false, custom: true }))
  return [...listed, ...custom].map((m) => {
    const label = p.labels?.[m.id]
    // Hand-added models are shown: adding one is choosing it.
    const hidden = p.shownModels ? !p.shownModels.includes(m.id) && !m.custom : (p.hiddenModels?.includes(m.id) ?? false)
    return { ...m, name: label || m.name, originalName: label ? m.name : undefined, hidden }
  })
}

function errorText(err: unknown): string {
  return describeAnthropicError(err) ?? (err instanceof Error ? err.message : String(err))
}

async function fetchProvider(p: ProviderConfig): Promise<ModelInfo[]> {
  if (p.kind === 'anthropic' && !hasSecret(`provider:${p.id}`)) {
    statuses.set(p.id, { ok: false, message: t('No API key yet.'), at: Date.now() })
    return []
  }
  try {
    const models = await implFor(p).listModels(p, getApiKey(p.id))
    kvSet(`models:${p.id}`, models)
    statuses.set(p.id, { ok: true, message: `${models.length} model${models.length === 1 ? '' : 's'} available`, at: Date.now() })
    return models
  } catch (err) {
    statuses.set(p.id, { ok: false, message: errorText(err), at: Date.now() })
    return kvGet<ModelInfo[]>(`models:${p.id}`) ?? []
  }
}

/** A provider's models as last listed. */
export const lastListed = (providerId: string): ModelInfo[] => (modelCache ?? kvGet<ModelInfo[]>(`models:${providerId}`) ?? []).filter((m) => m.providerId === providerId)

// Tasogare can stay open for days, and a new model shouldn't wait for it to be started again.
const LIST_FOR = 60 * 60_000
let listedAt = 0

/** Every enabled provider's models. A provider that can't be reached falls back to its last known list. */
export async function listModels(refresh = false): Promise<ModelInfo[]> {
  if (modelCache && !refresh && Date.now() - listedAt < LIST_FOR) return modelCache
  const asked = listTurn
  const providers = getProviders().filter((p) => p.enabled)
  const results = await Promise.all(providers.map(async (p) => personalize(p, await fetchProvider(p))))
  // A provider was changed or removed meanwhile, so this answer is about how it was before.
  if (asked !== listTurn) return listModels()
  modelCache = results.flat()
  listedAt = Date.now()
  return modelCache
}

export async function testProvider(id: string): Promise<ProviderStatus> {
  await fetchProvider(getProvider(id))
  forgetList()
  return statuses.get(id)!
}
