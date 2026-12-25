import { costOf, formatCost, formatTokens } from '@shared/pricing'
import type { Pane } from '@shared/types'
import { PaneContext } from '../pane'
import { useRef } from 'react'
import { useDragResize, usePersistentNumber } from '../resize'
import { optionsFor, paneOf, useStore } from '../store'
import { cacheStatus, ContextMeter } from './CacheBar'
import { CloseIcon } from './Icons'
import { ModelPicker } from './ModelPicker'
import { BlindContext, useBlind } from './Arena'
import { Thread } from './Thread'
import { t } from '@/words'
import { took } from '../durations'

/** The same stats, in the same order, under both panes so they compare at a glance. */
function PaneFooter({ pane }: { pane: Pane }) {
  const path = useStore((s) => paneOf(s.current!, pane).path)
  const last = path.findLast((n) => n.role === 'assistant')
  const settings = useStore((s) => paneOf(s.current!, pane).settings)
  const models = useStore((s) => s.models)
  const providers = useStore((s) => s.providers)
  useStore((s) => s.prices) // re-price when your price list changes
  const blind = useBlind()
  const u = last?.usage
  const cache = cacheStatus(u, settings, optionsFor(models, providers, settings.providerId, settings.modelId))
  const cacheLabel = { hit: t('cache hit'), write: t('cache written'), miss: t('not cached'), off: t('caching off'), idle: '' }[cache.tone]
  if (!u) return <footer className="tw-pane-foot">{t('No reply yet')}{cache.tone === 'off' && ` · ${t('caching off')}`}</footer>
  const local = models.find((m) => m.id === last.modelId && m.providerId === last.providerId)?.local ?? false
  // A price would give the model away in a blind round.
  const cost = blind ? null : costOf(last.modelId, u, local)
  return (
    <footer className="tw-pane-foot">
      <span>{t('{tokens} out', { tokens: formatTokens(u.output) })}</span>
      <span>{t('{tokens} in', { tokens: formatTokens(u.input + u.cacheRead + u.cacheWrite) })}</span>
      <span>{took(u.ms)}</span>
      {cost !== null && <span>{formatCost(cost)}</span>}
      {cacheLabel && (
        <span className={`cache-${cache.tone}`} title={cache.text}>
          <span className="cache-dot" aria-hidden="true" /> {cacheLabel}
        </span>
      )}
      <span className="tw-spacer" />
      <ContextMeter path={path} settings={settings} />
    </footer>
  )
}

function PaneColumn({ pane }: { pane: Pane }) {
  const empty = useStore((s) => paneOf(s.current!, pane).path.length === 0)
  const closeSplit = useStore((s) => s.closeSplit)
  const other: Pane = pane === 'a' ? 'b' : 'a'
  const blind = useBlind()
  return (
    <PaneContext.Provider value={pane}>
      <BlindContext.Provider value={blind}>
      <section className={`tw-pane tw-pane-${pane}`} aria-label={t('Pane {pane}', { pane: pane.toUpperCase() })}>
        <header className="tw-pane-head">
          <span className="tw-pane-tag">{pane.toUpperCase()}</span>
          {blind ? <span className="arena-hidden">{t('Hidden model')}</span> : <ModelPicker placement="down" />}
          <span className="tw-spacer" />
          <button
            className="tw-btn tw-btn-ghost tw-btn-sm"
            title={t('Close the split and continue on {pane}', { pane: pane.toUpperCase() })}
            onClick={() => void closeSplit(pane)}
          >
            {t('Keep {pane}', { pane: pane.toUpperCase() })}
          </button>
          <button
            className="tw-btn tw-btn-ghost tw-btn-icon"
            aria-label={t('Close pane {pane}', { pane: pane.toUpperCase() })}
            title={t('Close {pane} (keeps {other})', { pane: pane.toUpperCase(), other: other.toUpperCase() })}
            onClick={() => void closeSplit(other)}
          >
            <CloseIcon />
          </button>
        </header>
        {empty ? <div className="pane-empty">{t('Send a message to start this pane.')}</div> : <Thread />}
        <PaneFooter pane={pane} />
      </section>
      </BlindContext.Provider>
    </PaneContext.Provider>
  )
}

/** Two panes with a draggable divider between them (double-click it to go back to half and half). */
export function SplitView() {
  const box = useRef<HTMLDivElement>(null)
  const [share, setShare] = usePersistentNumber('twilight.splitShare', 0.5)
  const drag = useDragResize({
    onMove: (x) => {
      const rect = box.current?.getBoundingClientRect()
      if (rect) setShare(Math.min(0.8, Math.max(0.2, (x - rect.left) / rect.width)))
    },
    onReset: () => setShare(0.5),
    value: share * 100
  })
  return (
    <div className="tw-split" ref={box} style={{ gridTemplateColumns: `minmax(0, ${share}fr) 6px minmax(0, ${1 - share}fr)` }}>
      <PaneColumn pane="a" />
      <div
        className="resize-handle split-handle"
        role="separator"
        aria-orientation="vertical"
        aria-label={t('Resize the panes (double-click for half and half)')}
        title={t('Drag to resize · double-click for half and half')}
        {...drag}
      />
      <PaneColumn pane="b" />
    </div>
  )
}
