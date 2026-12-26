import { useEffect, useState } from 'react'
import { formatCost, formatTokens } from '@shared/pricing'
import type { UsageRange, UsageStats, UsageTotals } from '@shared/types'
import { useStore } from '../store'
import { Bars, Stat } from './InsightsView'
import { BoltIcon, PulseIcon, ScaleIcon, SendIcon } from './Icons'
import { AND, date, number, t, tn, tnx, tx } from '@/words'

// Settings → Usage: tokens and spend over a range, from every reply's stored usage and the
// Judge's runs. The main process does the counting (and the pricing, with your own prices).

const RANGES: { id: UsageRange; label: string }[] = [
  { id: '7d', label: t('7 days') },
  { id: '30d', label: t('30 days') },
  { id: '12m', label: t('12 months') },
  { id: 'all', label: t('All time') }
]

// Millions as "3.4M" rather than formatTokens' "3400k": totals here run far past one reply's.
const tokens = (v: number): string => (v >= 1e6 ? `${number(v / 1e6, v >= 1e7 ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M` : formatTokens(Math.round(v)))

const dateOf = (key: string): Date => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d || 1)
}

/** Labels under the bars: every one for a week or a year, about six for longer runs. */
function barLabel(key: string, i: number, count: number, unit: 'day' | 'month'): string {
  const every = Math.ceil(count / (unit === 'day' && count <= 7 ? 7 : 12))
  if (i % every !== 0) return ''
  const d = dateOf(key)
  if (unit === 'month') return date(d, count > 12 ? { month: 'short', year: '2-digit' } : { month: 'short' })
  return count <= 7 ? date(d, { weekday: 'short' }) : date(d, { month: 'short', day: 'numeric' })
}

const spend = (one: UsageTotals): string => (one.requests > 0 && one.unpriced === one.requests ? t('No price') : formatCost(one.cost))

export function UsageSection() {
  const [range, setRange] = useState<UsageRange>('30d')
  const [measure, setMeasure] = useState<'tokens' | 'cost'>('tokens')
  const [stats, setStats] = useState<UsageStats | null>(null)
  const models = useStore((s) => s.models)
  const providers = useStore((s) => s.providers)
  // Re-counted when your price list changes, since the main process prices every request.
  const prices = useStore((s) => s.prices)
  useEffect(() => {
    let live = true
    void window.twilight.usageStats(range).then((s) => live && setStats(s))
    return () => {
      live = false
    }
  }, [range, prices])

  const item = stats?.totals
  const now = new Date()
  const current = stats?.unit === 'month' ? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}` : stats?.series.at(-1)?.key
  const modelName = (providerId: string, modelId: string): string => models.find((m) => m.providerId === providerId && m.id === modelId)?.name ?? (modelId || t('Unknown model'))
  const providerName = (id: string): string => providers.find((p) => p.id === id)?.name ?? id
  const openChat = (id: string): void => {
    const s = useStore.getState()
    s.setMode('chat')
    void s.open(id)
  }

  return (
    <div className="usage-section" data-range={range} data-loaded={stats?.range === range ? '1' : undefined}>
      <div className="usage-bar">
        <div className="tw-seg ins-seg" role="group" aria-label={t('Range')}>
          {RANGES.map((r) => (
            <button key={r.id} aria-pressed={range === r.id} data-range={r.id} onClick={() => setRange(r.id)}>
              {r.label}
            </button>
          ))}
        </div>
        <span className="field-note">{t("Costs use today's prices, yours included. Local models are free unless you price them.")}</span>
      </div>

      {stats && item && (
        <>
          {item.unpriced > 0 && (
            <p className="usage-unpriced">
              {tnx('{n} requests have no price: add one in {prices}.', item.unpriced, {
                one: '{n} request has no price: add one in {prices}.',
                prices: (
                  <button className="link-btn" onClick={() => useStore.getState().setSettingsOpen(true, 'prices')}>
                    {t('Prices')}
                  </button>
                )
              })}
            </p>
          )}
          <div className="ins-grid4 usage-stats">
            <Stat index={0} label={t('Spend')} value={item.cost} format={formatCost} sub={item.unpriced ? tn('{n} requests not priced', item.unpriced, { one: '{n} request not priced' }) : t('every request priced')} icon={<ScaleIcon />} tone="var(--horizon)" />
            <Stat index={1} label={t('Requests')} value={item.requests} sub={stats.judge.requests ? tn('{n} Judge runs among them', stats.judge.requests, { one: '{n} Judge run among them' }) : t('replies in chats')} icon={<SendIcon />} tone="var(--iris)" />
            <Stat
              index={2}
              label={t('Input tokens')}
              value={item.input}
              format={tokens}
              sub={item.input ? t('{share}% read from cache', { share: Math.round((item.cacheRead / item.input) * 100) }) : t('nothing sent yet')}
              icon={<PulseIcon />}
              tone="var(--dusk)"
            />
            <Stat index={3} label={t('Output tokens')} value={item.output} format={tokens} sub={item.requests ? t('{tokens} a reply', { tokens: tokens(item.output / item.requests) }) : t('nothing back yet')} icon={<BoltIcon />} tone="var(--success)" />
          </div>

          {item.saved > 0.005 && (
            <p className="usage-saved" data-saved={item.saved.toFixed(4)}>
              {tx('Prompt caching saved <strong>{saved}</strong> in this range. Without it, these requests would have cost {cost}.', { strong: (s) => <strong>{s}</strong>, saved: formatCost(item.saved), cost: formatCost(item.cost + item.saved) })}
            </p>
          )}

          <section className="ins-card">
            <div className="panel-head">
              <h3 className="ins-card-title">
                {stats.unit === 'month' ? (measure === 'tokens' ? t('Tokens per month') : t('Spend per month')) : measure === 'tokens' ? t('Tokens per day') : t('Spend per day')}
              </h3>
              <div className="tw-seg" role="group" aria-label={t('Chart shows')}>
                <button aria-pressed={measure === 'tokens'} onClick={() => setMeasure('tokens')}>
                  {t('Tokens')}
                </button>
                <button aria-pressed={measure === 'cost'} onClick={() => setMeasure('cost')}>
                  {t('Spend')}
                </button>
              </div>
            </div>
            <Bars
              key={`${range}:${measure}`}
              label={stats.unit === 'month' ? (measure === 'tokens' ? t('Tokens each month') : t('Spend each month')) : measure === 'tokens' ? t('Tokens each day') : t('Spend each day')}
              highlight={current}
              format={measure === 'tokens' ? tokens : formatCost}
              floor={measure === 'tokens' ? 1000 : 0.01}
              data={stats.series.map((b, i) => {
                const when = date(dateOf(b.key), stats.unit === 'month' ? { month: 'long', year: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric' })
                return {
                  key: b.key,
                  label: barLabel(b.key, i, stats.series.length, stats.unit),
                  value: measure === 'tokens' ? b.tokens : b.cost,
                  title: `${when}|${t('{tokens} tokens', { tokens: tokens(b.tokens) })} · ${formatCost(b.cost)} · ${tn('{n} requests', b.requests, { one: '{n} request' })}`
                }
              })}
            />
          </section>

          {item.requests === 0 ? (
            <div className="ins-empty">{t('No replies in this range yet.')}</div>
          ) : (
            <div className="ins-two">
              <section className="ins-card">
                <h3 className="ins-card-title">{t('By model')}</h3>
                <table className="ins-table usage-models">
                  <thead>
                    <tr>
                      <th>{t('Model')}</th>
                      <th>{t('Requests')}</th>
                      <th>{t('Input')}</th>
                      <th>{t('Output')}</th>
                      <th>{t('Spend')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.models.map((m) => (
                      <tr key={`${m.providerId}:${m.modelId}`} data-model={m.modelId}>
                        <td className="ins-table-file" title={`${m.modelId} · ${providerName(m.providerId)}`}>
                          {modelName(m.providerId, m.modelId)}
                          {AND}
                          <span className="usage-provider">{providerName(m.providerId)}</span>
                        </td>
                        <td>{number(m.requests)}</td>
                        <td title={t('{tokens} read from cache', { tokens: tokens(m.cacheRead) })}>{tokens(m.input)}</td>
                        <td>{tokens(m.output)}</td>
                        <td className={m.unpriced ? 'usage-nocost' : ''} title={m.unpriced ? tn('{n} requests with no price', m.unpriced, { one: '{n} request with no price' }) : undefined}>
                          {spend(m)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <section className="ins-card">
                <h3 className="ins-card-title">{t('Top chats')}</h3>
                <table className="ins-table usage-chats">
                  <thead>
                    <tr>
                      <th>{t('Chat')}</th>
                      <th>{t('Tokens')}</th>
                      <th>{t('Spend')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.chats.map((c) => (
                      <tr key={c.id} data-chat={c.id} data-trashed={c.trashed ? '1' : undefined}>
                        <td className="ins-table-file">
                          {c.trashed ? (
                            <span className="usage-chat-trashed" title={t('Restore it from the trash to open it')}>
                              {c.title}
                              {AND}
                              <span className="tw-badge">{t('In the trash')}</span>
                            </span>
                          ) : (
                            <button className="usage-chat" title={t('Open this chat')} onClick={() => openChat(c.id)}>
                              {c.title}
                            </button>
                          )}
                        </td>
                        <td>{tokens(c.input + c.output)}</td>
                        <td className={c.unpriced ? 'usage-nocost' : ''}>{spend(c)}</td>
                      </tr>
                    ))}
                    {stats.judge.requests > 0 && (
                      <tr data-chat="judge">
                        <td className="ins-table-file">
                          <span className="usage-chat-trashed">
                            {t('The Judge')}{AND} <span className="usage-provider">{tn('{n} runs', stats.judge.requests, { one: '{n} run' })}</span>
                          </span>
                        </td>
                        <td>{tokens(stats.judge.input + stats.judge.output)}</td>
                        <td className={stats.judge.unpriced ? 'usage-nocost' : ''}>{spend(stats.judge)}</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </section>
            </div>
          )}
        </>
      )}
    </div>
  )
}
