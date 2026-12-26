import { useEffect, useMemo, useState } from 'react'
import { cacheSaved, formatCost, formatTokens } from '@shared/pricing'
import type { ChatSettings, ModelInfo, ModelOptions, NodeView, Usage } from '@shared/types'
import { optionsFor, paneOf, useStore } from '../store'
import { readHidden } from './ChatSettingsPanel'
import { CloseIcon } from './Icons'
import { AND, t, tn } from '@/words'

export type CacheTone = 'hit' | 'write' | 'miss' | 'off' | 'idle'

/** Whether the last reply's prompt came from the cache, in a sentence. */
export function cacheStatus(usage: Usage | undefined, settings: ChatSettings, options: ModelOptions): { tone: CacheTone; text: string } {
  if (!options.caching) {
    if (usage?.cacheRead) return { tone: 'hit', text: tn('Server reused {n} cached tokens', usage.cacheRead, { one: 'Server reused {n} cached token', n: formatTokens(usage.cacheRead) }) }
    return { tone: 'idle', text: t('This server keeps its own cache and doesn’t report it') }
  }
  if (!settings.caching) return { tone: 'off', text: t('Prompt caching is off: every message pays full price for the whole conversation') }
  if (!usage) return { tone: 'idle', text: settings.cacheTtl === '1h' ? t('Prompt caching on (1 hour); status shows after the first reply') : t('Prompt caching on (5 minutes); status shows after the first reply') }
  const prompt = usage.input + usage.cacheRead + usage.cacheWrite
  if (usage.cacheRead > 0) {
    const read = { read: formatTokens(usage.cacheRead), total: formatTokens(prompt), percent: Math.round((usage.cacheRead / prompt) * 100) }
    return {
      tone: 'hit',
      text: usage.cacheWrite
        ? t('Cache hit · {read} of {total} tokens read from cache ({percent}%) · {written} new written', { ...read, written: formatTokens(usage.cacheWrite) })
        : t('Cache hit · {read} of {total} tokens read from cache ({percent}%)', read)
    }
  }
  if (usage.cacheWrite > 0)
    return { tone: 'write', text: t('Cache written · {tokens} tokens (first message, expired, or something earlier changed)', { tokens: formatTokens(usage.cacheWrite) }) }
  return { tone: 'miss', text: t('Not cached · the prompt is under this model’s minimum for caching') }
}

/**
 * How much of the model's context window the conversation fills: the last reply's whole prompt
 * plus what it wrote, which is what the next message builds on.
 */
export function contextUse(path: NodeView[], models: ModelInfo[], settings: ChatSettings): { used: number; window?: number } | null {
  // After a summary, only replies since it count: the summary is what's sent now.
  const u = path.slice(path.findLastIndex((n) => n.compaction) + 1).findLast((n) => n.role === 'assistant' && n.usage)?.usage
  if (!u) return null
  const window = models.find((m) => m.id === settings.modelId && m.providerId === settings.providerId)?.contextWindow
  return { used: u.context ?? u.input + u.cacheRead + u.cacheWrite + u.output, window }
}

/** Tokens used against the window, with a thin bar that warms as it fills. */
export function ContextMeter({ path, settings }: { path: NodeView[]; settings: ChatSettings }) {
  const models = useStore((s) => s.models)
  const use = contextUse(path, models, settings)
  if (!use) return null
  const pct = use.window ? Math.min(100, (use.used / use.window) * 100) : null
  const level = pct === null ? '' : pct >= 90 ? 'ctx-full' : pct >= 70 ? 'ctx-high' : ''
  const title = use.window
    ? t("{used} of {window} tokens in this model's context window ({percent}%)", { used: use.used, window: use.window, percent: pct!.toFixed(0) })
    : t("{used} tokens in the conversation (this model doesn't report its window)", { used: use.used })
  return (
    <span className={`ctx-meter ${level}`} title={title}>
      {pct !== null && (
        <span className="ctx-track" aria-hidden="true">
          <span className="ctx-fill" style={{ width: `${Math.max(2, pct)}%` }} />
        </span>
      )}
      <span className="ctx-text">
        {use.window ? `${formatTokens(use.used)} / ${formatTokens(use.window)}` : tn('{n} tokens', use.used, { one: '{n} token', n: formatTokens(use.used) })}
      </span>
    </span>
  )
}

/** What prompt caching has saved over this chat's replies on the branch shown, in USD (null with no price). */
export function chatSaved(path: NodeView[], models: ModelInfo[]): number | null {
  let saved: number | null = null
  for (const n of path) {
    if (n.role !== 'assistant' || !n.usage) continue
    const local = models.find((m) => m.id === n.modelId && m.providerId === n.providerId)?.local ?? false
    const s = cacheSaved(n.modelId, n.usage, local)
    if (s !== null) saved = (saved ?? 0) + s
  }
  return saved
}

/** Under a single-pane chat. (Split panes show the same status in their footers.) */
// Chats whose bar was closed with its ×, for this session. Turning it off everywhere is the
// Model settings switch: a single click that hid it in every chat for good too easily happened
// by accident, as the compaction bar going away moved it under the pointer.
const closedFor = new Set<string>()

export function CacheBar() {
  const [hidden, setHidden] = useState(readHidden)
  const [, setClosed] = useState(0)
  const current = useStore((s) => s.current)
  const models = useStore((s) => s.models)
  const providers = useStore((s) => s.providers)
  const prices = useStore((s) => s.prices)

  useEffect(() => {
    const onChange = (): void => setHidden(readHidden())
    window.addEventListener('twilight-cachebar', onChange)
    return () => window.removeEventListener('twilight-cachebar', onChange)
  }, [])

  const path = current ? paneOf(current, 'a').path : null
  // Worked out again only when the thread or a price changes, not on every redraw.
  const saved = useMemo(() => (path ? chatSaved(path, models) : null), [path, models, prices])

  if (hidden || !current || !path || closedFor.has(current.id)) return null
  const { settings } = paneOf(current, 'a')
  const last = path.findLast((n) => n.role === 'assistant' && n.status !== 'streaming')
  const status = cacheStatus(last?.usage, settings, optionsFor(models, providers, settings.providerId, settings.modelId))
  return (
    <div className={`cache-bar cache-${status.tone}`} role="status">
      <span className="cache-dot" aria-hidden="true" />
      <span className="cache-text">{status.text}</span>
      {AND}
      {saved !== null && saved >= 0.005 && (
        <span className="cache-saved" title={t("What prompt caching has saved over this chat's replies, against sending every token at the full price")}>
          {t('{saved} saved', { saved: formatCost(saved) })}
          {AND}
        </span>
      )}
      <ContextMeter path={path} settings={settings} />
      <button
        className="tw-btn tw-btn-ghost tw-btn-icon"
        aria-label={t('Hide the cache status bar for this chat')}
        title={t('Hide for this chat (turn it off everywhere in Model settings)')}
        onClick={() => {
          closedFor.add(current.id)
          setClosed((n) => n + 1)
        }}
      >
        <CloseIcon size={12} />
      </button>
    </div>
  )
}
