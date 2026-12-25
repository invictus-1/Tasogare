import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { useMotion } from '../look'
import { setExtras, useExtras, type Horizon } from '../extras'
import type { Theme } from '../theme'
import { Stage } from './stage'
import { compose, original, hasCabin, isScenic, type Artwork } from './scenes'
import { t } from '@/words'

const reduced = matchMedia('(prefers-reduced-motion: reduce)')
function subscribe(change: () => void) {
  reduced.addEventListener('change', change)
  return () => reduced.removeEventListener('change', change)
}
export function useSkyMotion() {
  const motion = useMotion()
  const system = useSyncExternalStore(subscribe, () => reduced.matches)
  const { skyPaused } = useExtras()
  return !skyPaused && motion === 'full' && !system
}

export function ArtControls({ scene }: { scene: string }) {
  const { pixelArt, skyPaused, cabin } = useExtras()
  const moving = useSkyMotion()
  return (
    <div className="astra-controls">
      <label className="check">
        <input type="checkbox" checked={pixelArt} onChange={(e) => setExtras({ pixelArt: e.target.checked })} />
        {t('Pixel art')}
      </label>
      {hasCabin(scene) && (
        <label className="check">
          <input type="checkbox" checked={cabin} onChange={(e) => setExtras({ cabin: e.target.checked })} />
          {t('Ship interior')}
        </label>
      )}
      <button type="button" className="tw-btn" onClick={() => setExtras({ skyPaused: !skyPaused })}>
        {skyPaused ? t('Resume background') : t('Pause background')}
      </button>
      {!moving && !skyPaused && <small>{t('Motion is limited by Appearance or your system.')}</small>}
    </div>
  )
}

type Props = { art: Artwork; scene: Horizon; theme: Theme; moving: boolean }
export function Backdrop({ art, scene, theme, moving }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const { pixelArt, cabin } = useExtras()
  const full = pixelArt || isScenic(art)
  const running = useRef<(on: boolean) => void>(() => {})
  useLayoutEffect(() => {
    const canvas = ref.current!
    const p = new Stage(canvas, pixelArt, pixelArt ? 1 : full ? 3 : 2)
    const colors = getComputedStyle(document.documentElement)
    const palette = ['--night', '--iris', '--dusk', '--horizon'].map((key) => colors.getPropertyValue(key).trim())
    if (full) compose(p, art, cabin, palette)
    else original(p, scene, theme, cabin)
    let on = false,
      visible = false,
      timer = 0,
      elapsed = 0,
      last = 0
    const tick = () => {
      const now = performance.now()
      elapsed += (now - last) / 1000
      last = now
      p.frame(elapsed)
      timer = window.setTimeout(tick, 1000 / (pixelArt ? 15 : 24))
    }
    const update = () => {
      clearTimeout(timer)
      if (on && visible && !document.hidden) {
        last = performance.now()
        timer = window.setTimeout(tick, 50)
      }
    }
    running.current = (value) => {
      on = value
      update()
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      update()
    })
    observer.observe(canvas)
    document.addEventListener('visibilitychange', update)
    p.frame(0)
    return () => {
      clearTimeout(timer)
      observer.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [art, scene, theme, pixelArt, cabin, full])
  useLayoutEffect(() => running.current(moving), [moving, art, scene, theme, pixelArt, cabin])
  return (
    <canvas
      className="astra-canvas"
      data-pixel={pixelArt || undefined}
      data-full={full || undefined}
      data-cabin={(hasCabin(art) && cabin) || undefined}
      ref={ref}
    />
  )
}
