import { useEffect, useState } from 'react'
import type { LanguageSetting } from '@shared/types'
import { LANGS, t, type LangChoice } from '@/words'

/** Which language Tasogare speaks. Each is written in its own name, to be found from any other. */
export function LanguagePicker() {
  const [set, setSet] = useState<LanguageSetting | null>(null)
  const [starting, setStarting] = useState(false)
  useEffect(() => void window.twilight.getLanguage().then(setSet), [])
  if (!set || set.offered.length < 2) return null
  return (
    <div className="settings-card">
      <h3 className="t-heading">{t('Language')}</h3>
      <div className="field-inline">
        <select aria-label={t('Language')} data-setting="language" value={set.choice} onChange={(e) => void window.twilight.setLanguage(e.target.value as LangChoice).then(setSet)}>
          <option value="system">{t('Same as Windows')}</option>
          {LANGS.filter((l) => set.offered.includes(l.id)).map((l) => (
            <option key={l.id} value={l.id} lang={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      <p className="field-note">{t("The language of Tasogare's window. What you write, and what models answer, stays as it is.")}</p>
      {set.next !== set.now && (
        <div className="field-inline" role="status">
          <span className="field-note">{t('Tasogare speaks it once it starts again. A reply on its way is stopped by that.')}</span>
          <button
            className="tw-btn tw-btn-sm"
            disabled={starting}
            onClick={() => {
              setStarting(true)
              void window.twilight.startAgain().finally(() => setStarting(false))
            }}
          >
            {t('Start again now')}
          </button>
        </div>
      )}
    </div>
  )
}
