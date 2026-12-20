import { useSyncExternalStore } from 'react'
import { isWorld, type World } from '@shared/sky'
import { RETIRED } from '@shared/themes'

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
  /** On a painted theme, the sky shows the theme's own scene instead of `horizon`. */
  themeScene: boolean
  /** A scene was chosen by hand: pixel art then draws that one on a theme from before 3.1, which has a picture of its own only there. */
  picked: boolean
  /** The sky drawn as pixel art, on every theme and scene. */
  pixelArt: boolean
  /** The sky stands still: its drawing and its moving parts. */
  skyPaused: boolean
  /** The flight deck in front of Ring system and Pixel frontier. */
  cabin: boolean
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
  themeScene: true,
  picked: false,
  pixelArt: false,
  skyPaused: false,
  cabin: true,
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
type Saved = Partial<Extras> & { world?: Horizon; bridge?: boolean }
let extras: Extras = (() => {
  try {
    const { world: was, bridge: _retired, ...saved } = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Saved
    // A scene taken out since (3.1.1) gives way to the one that took its place.
    const world = (was && RETIRED[was]) || was
    const horizon = world && isWorld(world) && (saved.horizon ?? 'grid') === 'grid' ? world : saved.horizon
    // Versions before 3.2 didn't note that a scene was chosen: anything but the plain grid was.
    const picked = saved.picked ?? ((horizon ?? 'grid') !== 'grid' || saved.themeScene === false)
    return { ...DEFAULT_EXTRAS, ...saved, picked, ...(horizon ? { horizon } : {}) }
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

/** The scene in the sky: the painted theme's own while that switch is on, otherwise the one chosen under the sky. */
export const sceneFor = (e: Extras, theme: string): Horizon => (e.themeScene && isWorld(theme) ? theme : e.horizon)
/** 'palette' is the picture a theme from before 3.1 has in pixel art only. The chosen scene is kept beside it, for going back. */
export type SceneChoice = Horizon | 'palette'
export const sceneChoice = (e: Extras, theme: string): SceneChoice => (e.pixelArt && !isWorld(theme) && !e.picked ? 'palette' : sceneFor(e, theme))
/** Whether the sky follows the theme here, and what to save when that is switched. */
export const follows = (e: Extras, theme: string): boolean => (e.pixelArt && !isWorld(theme) ? !e.picked : e.themeScene)
export const followTheme = (e: Extras, theme: string, on: boolean): Partial<Extras> => (e.pixelArt && !isWorld(theme) ? { picked: !on } : { themeScene: on })
/** What to save when a scene is chosen. */
export function pickScene(theme: string, scene: SceneChoice): Partial<Extras> {
  if (scene === 'palette') return { picked: false }
  return { horizon: scene, picked: true, ...(isWorld(theme) ? { themeScene: scene === theme } : {}) }
}

export const readExtras = (): Extras => extras
