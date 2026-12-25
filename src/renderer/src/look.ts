import { useSyncExternalStore } from 'react'
import duskPrint from './afterglow/prints/twilight.webp'
import duskSmall from './afterglow/prints/small/twilight.webp'
import auroraPrint from './afterglow/prints/aurora.webp'
import auroraSmall from './afterglow/prints/small/aurora.webp'
import nebulaPrint from './afterglow/prints/cosmos.webp'
import nebulaSmall from './afterglow/prints/small/cosmos.webp'
import embersPrint from './afterglow/prints/ember.webp'
import embersSmall from './afterglow/prints/small/ember.webp'
import deepSeaPrint from './afterglow/prints/abyss.webp'
import deepSeaSmall from './afterglow/prints/small/abyss.webp'
import starfieldPrint from './afterglow/prints/stars.webp'
import starfieldSmall from './afterglow/prints/small/stars.webp'
import { t } from '@/words'

// Background and motion: how the window looks around your work. Both are per install (like the
// theme), kept in local storage; the background picture itself lives in Tasogare's data folder.

export interface Backdrop {
  kind: 'none' | 'gradient' | 'image'
  gradient: string
  /** Your picture's version stamp, so a new one reloads (see main/background.ts). */
  image: string | null
  /** How much the night darkens it, 0–90 (%), so text stays easy to read. */
  dim: number
  /** Blur in pixels, 0–24. */
  blur: number
  /** Your picture's framing: the point kept in view (0–100 % across and down) and the zoom (100–300 %). */
  posX: number
  posY: number
  zoom: number
}

export type Motion = 'full' | 'reduced' | 'off'

/** The built-in backgrounds, by the names they were saved under when they were drawn as gradients. */
export const GRADIENTS: { id: string; name: string; css: string; small: string }[] = [
  { id: 'dusk', name: t('Dusk'), css: `url("${duskPrint}")`, small: `url("${duskSmall}")` },
  { id: 'aurora', name: t('Aurora'), css: `url("${auroraPrint}")`, small: `url("${auroraSmall}")` },
  { id: 'nebula', name: t('Nebula'), css: `url("${nebulaPrint}")`, small: `url("${nebulaSmall}")` },
  { id: 'embers', name: t('Embers'), css: `url("${embersPrint}")`, small: `url("${embersSmall}")` },
  { id: 'deep-sea', name: t('Deep sea'), css: `url("${deepSeaPrint}")`, small: `url("${deepSeaSmall}")` },
  { id: 'starfield', name: t('Starfield'), css: `url("${starfieldPrint}")`, small: `url("${starfieldSmall}")` }
]

const DEFAULT: Backdrop = { kind: 'none', gradient: 'dusk', image: null, dim: 55, blur: 0, posX: 50, posY: 50, zoom: 100 }

const read = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? { ...fallback, ...(JSON.parse(raw) as T) } : fallback
  } catch {
    return fallback
  }
}

let backdrop: Backdrop = read('twilight.backdrop', DEFAULT)
let motion: Motion = (() => {
  try {
    const m = localStorage.getItem('twilight.motion')
    // Until you choose, Windows' own setting decides: animation effects turned off there means Gentle here.
    if (m === null && typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) return 'reduced'
    return m === 'reduced' || m === 'off' ? m : 'full'
  } catch {
    return 'full'
  }
})()
const listeners = new Set<() => void>()
const changed = (): void => listeners.forEach((l) => l())
const subscribe = (cb: () => void): (() => void) => (listeners.add(cb), () => listeners.delete(cb))

export function setBackdrop(patch: Partial<Backdrop>): void {
  backdrop = { ...backdrop, ...patch }
  try {
    localStorage.setItem('twilight.backdrop', JSON.stringify(backdrop))
  } catch {
    // Storage unavailable: the background holds for this session.
  }
  changed()
}

export const useBackdrop = (): Backdrop => useSyncExternalStore(subscribe, () => backdrop)

/** The CSS background for the current choice, or null for none. */
export function backdropImage(b: Backdrop): string | null {
  if (b.kind === 'gradient') return GRADIENTS.find((g) => g.id === b.gradient)?.css ?? GRADIENTS[0].css
  if (b.kind === 'image' && b.image) return `url("twilight-bg://image/?v=${encodeURIComponent(b.image)}")`
  return null
}

/** Where and how big your picture sits: CSS for the background layer (nothing for gradients). */
export function framing(b: Backdrop): { backgroundPosition?: string; transform?: string; transformOrigin?: string } {
  if (b.kind !== 'image') return {}
  const at = `${b.posX}% ${b.posY}%`
  return { backgroundPosition: at, transform: b.zoom > 100 ? `scale(${b.zoom / 100})` : undefined, transformOrigin: at }
}

/** Applies the motion setting to the page (read before the first paint, like the theme). */
export function applyMotion(m: Motion = motion): void {
  if (m === 'full') delete document.documentElement.dataset.motion
  else document.documentElement.dataset.motion = m
}

export function setMotion(m: Motion): void {
  motion = m
  try {
    localStorage.setItem('twilight.motion', m)
  } catch {
    // Storage unavailable: the setting holds for this session.
  }
  applyMotion(m)
  changed()
}

export const useMotion = (): Motion => useSyncExternalStore(subscribe, () => motion)

/** The size of the words in a chat (replies, your messages and the message box). */
export type ChatText = 'small' | 'medium' | 'large'
let chatText: ChatText = (() => {
  try {
    const t = localStorage.getItem('twilight.chatText')
    return t === 'small' || t === 'large' ? t : 'medium'
  } catch {
    return 'medium'
  }
})()

/** Applies the chat text size to the page (read before the first paint, like motion). */
export function applyChatText(t: ChatText = chatText): void {
  document.documentElement.dataset.chatText = t
}

export function setChatText(t: ChatText): void {
  chatText = t
  try {
    localStorage.setItem('twilight.chatText', t)
  } catch {
    // Storage unavailable: the setting holds for this session.
  }
  applyChatText(t)
  changed()
}

export const useChatText = (): ChatText => useSyncExternalStore(subscribe, () => chatText)

/**
 * Bold and italic words in chats, each drawn in a colour from the theme (or one you pick), so they
 * stand out to the eye. Both on unless switched off.
 */
export type Emphasis = 'bold' | 'italic'
export interface EmphasisColor {
  on: boolean
  /** A colour of your own (#rrggbb), or null for the theme's. */
  tint: string | null
}
const readEmphasis = (kind: Emphasis): EmphasisColor => {
  try {
    const tint = localStorage.getItem(`twilight.${kind}Tint`)
    return { on: localStorage.getItem(`twilight.${kind}Color`) !== 'off', tint: tint && /^#[0-9a-f]{6}$/i.test(tint) ? tint : null }
  } catch {
    return { on: true, tint: null }
  }
}
const emphasis: Record<Emphasis, EmphasisColor> = { bold: readEmphasis('bold'), italic: readEmphasis('italic') }

/** Applies both to the page (read before the first paint, like motion). */
export function applyEmphasis(): void {
  const root = document.documentElement
  for (const kind of ['bold', 'italic'] as const) {
    const { on, tint } = emphasis[kind]
    if (on) delete root.dataset[`${kind}Color`]
    else root.dataset[`${kind}Color`] = 'off'
    if (tint) root.style.setProperty(`--${kind}-tint`, tint)
    else root.style.removeProperty(`--${kind}-tint`)
  }
}

export function setEmphasis(kind: Emphasis, patch: Partial<EmphasisColor>): void {
  emphasis[kind] = { ...emphasis[kind], ...patch }
  try {
    localStorage.setItem(`twilight.${kind}Color`, emphasis[kind].on ? 'on' : 'off')
    if (emphasis[kind].tint) localStorage.setItem(`twilight.${kind}Tint`, emphasis[kind].tint!)
    else localStorage.removeItem(`twilight.${kind}Tint`)
  } catch {
    // Storage unavailable: the setting holds for this session.
  }
  applyEmphasis()
  changed()
}

export const useEmphasis = (kind: Emphasis): EmphasisColor => useSyncExternalStore(subscribe, () => emphasis[kind])

export type ScrollFxStyle = 'stardust' | 'sparks' | 'fireflies' | 'snow' | 'constellations' | 'bats'
/** Particles while you scroll a chat: off unless you switch them on. */
export interface ScrollFx {
  on: boolean
  style: ScrollFxStyle
}

let scrollFx: ScrollFx = read('twilight.scrollfx', { on: false, style: 'stardust' as ScrollFxStyle })

export function setScrollFx(patch: Partial<ScrollFx>): void {
  scrollFx = { ...scrollFx, ...patch }
  try {
    localStorage.setItem('twilight.scrollfx', JSON.stringify(scrollFx))
  } catch {
    // Storage unavailable: the setting holds for this session.
  }
  changed()
}

export const useScrollFx = (): ScrollFx => useSyncExternalStore(subscribe, () => scrollFx)
