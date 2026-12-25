import { useEffect, useState } from 'react'
import type { WrappedYear } from '@shared/wrapped'
import { useInsights } from '../insightsStore'
import { modelName, useStore } from '../store'
import { SparkIcon } from './Icons'
import { t } from '@/words'

// Settings → Wrapped: every year with writing in it, side by side, each opening its Wrapped again
// at any time of year. A year's Wrapped is kept as it stood in its December.

const n = (v: number): string => v.toLocaleString()
const monthName = (year: number, m: number | null): string => (m === null ? '—' : new Date(year, m, 1).toLocaleString(undefined, { month: 'long' }))

export function WrappedSection() {
  const [years, setYears] = useState<WrappedYear[] | null>(null)
  const models = useStore((s) => s.models)
  const showing = useInsights((s) => s.wrappedShowing)
  // Read again when a Wrapped closes: naming a writer type there changes its column.
  useEffect(() => {
    if (!showing) void window.twilight.listWrapped().then(setYears)
  }, [showing])
  if (!years) return <p className="field-note">{t('Adding up your years…')}</p>
  if (!years.length) return <p className="field-note wrapped-years-empty">{t('No years yet. Wrapped counts the words you write in your writing folder; once there are some, each year shows here.')}</p>
  const rows: { label: string; value: (y: WrappedYear) => string }[] = [
    { label: t('Words'), value: (y) => n(y.words) },
    { label: t('Days written'), value: (y) => n(y.days) },
    { label: t('Longest run'), value: (y) => (y.longestStreak ? `${y.longestStreak} ${y.longestStreak === 1 ? 'day' : 'days'}` : '—') },
    { label: t('Busiest month'), value: (y) => monthName(y.year, y.busiestMonth) },
    { label: t('Top genre'), value: (y) => y.topGenre ?? '—' },
    { label: t('Top character'), value: (y) => y.topCharacter ?? '—' },
    { label: t('Writing partner'), value: (y) => (y.partner ? modelName(models, y.partner) : '—') },
    { label: t('Writer type'), value: (y) => y.writerType ?? '—' }
  ]
  return (
    <div className="wrapped-years">
      <p className="field-note">
        {t("Each December's Wrapped is kept as it stood then. A year that was never opened in its December is worked out from what is kept now, so its cast and style are your manuscript's as it stands today.")}
      </p>
      <div className="wrapped-years-scroll">
        <table className="wrapped-years-table">
          <thead>
            <tr>
              <th />
              {years.map((y) => (
                <th key={y.year} scope="col">
                  <span className="wrapped-years-year">{y.year}</span>
                  <button className="tw-btn tw-btn-sm wrapped-years-open" onClick={() => useInsights.getState().showWrapped(y.year)}>
                    <SparkIcon size={13} />
                    {t('Open')}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label}>
                <th scope="row">{r.label}</th>
                {years.map((y) => (
                  <td key={y.year}>{r.value(y)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
