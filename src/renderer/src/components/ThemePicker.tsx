import { THEMES, type ThemeInfo } from '@shared/themes'
import { customTokens, loadCustom, type CustomTheme } from '../customTheme'
import type { Theme } from '../theme'
import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { useExtras } from '../extras'
import { Stage } from '../pixel/stage'
import { compose } from '../pixel/scenes'
import { said, t } from '@/words'

function CustomSwatch({ palette }: { palette: CustomTheme }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => {
    const tokens = customTokens(palette)
    const p = new Stage(ref.current!, true)
    compose(p, 'custom', false, ['--night', '--iris', '--dusk', '--horizon'].map(key => tokens[key]))
    p.frame(0)
  }, [palette.ground, palette.actions, palette.tools, palette.writing])
  return <canvas className="astra-custom" ref={ref} aria-hidden="true" />
}

/** A swatch's colours, for the scene the stylesheet draws on it. */
const scene = (sky: string, ground: string, dots: readonly string[]): CSSProperties =>
  ({ background: sky, '--sw-ground': ground, '--sw-a': dots[0], '--sw-b': dots[1], '--sw-c': dots[2] }) as CSSProperties

/** Every theme as a swatch card, the painted ones first, then (in Settings) your own, then the ones from before 3.1; used in Settings and in the welcome. */
export function ThemePicker({ value, onPick, className = '', custom = false }: { value: Theme; onPick: (theme: Theme) => void; className?: string; custom?: boolean }) {
  const mine = loadCustom()
  const { pixelArt } = useExtras()
  const card = (one: ThemeInfo & { id: Theme }): React.JSX.Element => (
    <button key={one.id} className="theme-option" data-theme-id={one.id} aria-pressed={value === one.id} aria-label={said(t(one.name), t(one.note))} onClick={() => onPick(one.id)}>
      <span className="theme-swatch" style={scene(one.swatch, one.night, one.dots)}>
        {one.dots.map((d) => (
          <span key={d} style={{ background: d }} />
        ))}
      </span>
      <b>{t(one.name)}</b>
      <small>{t(one.note)}</small>
    </button>
  )
  const all: readonly (ThemeInfo & { id: Theme })[] = THEMES
  return (
    <div className={`theme-picker ${className}`} role="group" aria-label={t('Theme')}>
      {all.filter((t) => !t.legacy).map(card)}
      {custom && (
        <button className="theme-option" data-theme-id="custom" aria-pressed={value === 'custom'} aria-label={said(t('Your own'), t('Pick a ground and three accents.'))} onClick={() => onPick('custom')}>
          <span className="theme-swatch" style={scene(mine.ground, mine.ground, [mine.actions, mine.tools, mine.writing])}>
            {pixelArt && <CustomSwatch palette={mine} />}
            {[mine.actions, mine.tools, mine.writing].map((d, i) => (
              <span key={i} style={{ background: d }} />
            ))}
          </span>
          <b>{t('Your own')}</b>
          <small>{t('Pick a ground and three accents.')}</small>
        </button>
      )}
      <h4 className="theme-legacy">{t('Legacy themes')}</h4>
      {all.filter((t) => t.legacy).map(card)}
    </div>
  )
}
