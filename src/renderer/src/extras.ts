import { useSyncExternalStore } from 'react'
import { isWorld, type World } from '@shared/sky'

// Settings → Extras: small things that don't change how anything works. Each is a switch, kept in
// this browser's storage like the theme, and shown to CSS as data-fx-* on <html> so the styles can
// leave a switched-off one out entirely. Motion set to Gentle or Off stills all of them.

/** Where the sky's sun is: following the clock, or held at one time of day. */
export type SkyTime = 'clock' | 'dawn' | 'day' | 'dusk' | 'night'
/** What stands under the sky: the neon grid, or a scene of its own. */
export type Horizon = 'grid' | 'ocean' | 'mountains' | 'city' | 'dunes' | 'cyberpunk' | 'space' | World

export interface Extras {
  sky: SkyTime
  horizon: Horizon
  /** The suspension bridge, its traffic and their reflection on the Blue hour waterfront. */
  bridge: boolean
  /** The top of a chat drifts toward night over a long session. */
  sessionSky: boolean
  /** The moon shows tonight's real phase instead of always being full. */
  moonPhase: boolean
  /** Rare surprises in the sky if you sit and watch. */
  easterEggs: boolean
  /** Rain or snow over the scene now and then. */
  weather: boolean
  /** Snow only in the winter months, or any time the weather turns. */
  snow: 'winter' | 'always'
  /** Snow in winter, leaves in autumn, and a few special nights. */
  seasons: boolean
  /** A small sun on the horizon under a reply rises while it streams. */
  sunProgress: boolean
  /** The rail's highlight glides to the section you pick. */
  glidingRail: boolean
  /** Your message lifts into place; versions slide; choices fan in. */
  touches: boolean
  /** Buttons give a little under a click; menus rise into place. */
  presses: boolean
  /** The spinner is a small moon on its orbit. */
  moon: boolean
  /** A sweep along the horizon when the theme changes. */
  themeWipe: boolean
  /** An achievement draws its own constellation. */
  constellations: boolean
  /** A warm glow along the horizon when a day's writing passes a milestone. */
  writingGlow: boolean
  /** After midnight, the screen warms slightly, like a reading lamp. */
  warmNight: boolean
}

export const DEFAULT_EXTRAS: Extras = {
  sky: 'clock',
  horizon: 'grid',
  bridge: false,
  sessionSky: true,
  moonPhase: false,
  easterEggs: false,
  weather: false,
  snow: 'winter',
  seasons: false,
  sunProgress: false,
  glidingRail: true,
  touches: true,
  presses: true,
  moon: true,
  themeWipe: false,
  constellations: true,
  writingGlow: true,
  warmNight: false
}

const KEY = 'twilight.extras'
/**
 * Versions before 3.1 don't know the painted scenes, and one of their visitors breaks the page on a
 * scene it doesn't know. So a painted scene is saved as `world` beside the plain grid, which is what
 * an older version then shows. A scene chosen there since (anything but the grid) counts for more.
 */
type Saved = Partial<Extras> & { world?: Horizon }
let extras: Extras = (() => {
  try {
    const { world, ...saved } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved
    const horizon = world && isWorld(world) && (saved.horizon ?? 'grid') === 'grid' ? world : saved.horizon
    return { ...DEFAULT_EXTRAS, ...saved, ...(horizon ? { horizon } : {}) }
  } catch {
    return DEFAULT_EXTRAS
  }
})()
const listeners = new Set<() => void>()
const subscribe = (cb: () => void): (() => void) => (listeners.add(cb), () => listeners.delete(cb))

/** Shows the switches to CSS: data-fx-<name> for each one that's on (read before the first paint). */
export function applyExtras(e: Extras = extras): void {
  const root = document.documentElement
  for (const [key, value] of Object.entries(e)) {
    const attr = `fx${key[0].toUpperCase()}${key.slice(1)}`
    if (typeof value === 'boolean') {
      if (value) root.dataset[attr] = ''
      else delete root.dataset[attr]
    }
  }
}

/** After midnight and before five, the warm light (when it's on) has its hours; checked each minute. */
function lateHours(): void {
  const h = new Date().getHours()
  if (h < 5) document.documentElement.dataset.lateHours = ''
  else delete document.documentElement.dataset.lateHours
}
lateHours()
setInterval(lateHours, 60_000)

export function setExtras(patch: Partial<Extras>): void {
  extras = { ...extras, ...patch }
  try {
    const saved: Saved = isWorld(extras.horizon) ? { ...extras, horizon: 'grid', world: extras.horizon } : extras
    localStorage.setItem(KEY, JSON.stringify(saved))
  } catch {
    // Storage unavailable: the setting holds for this session.
  }
  applyExtras()
  listeners.forEach((l) => l())
}

export const useExtras = (): Extras => useSyncExternalStore(subscribe, () => extras)
export const readExtras = (): Extras => extras
