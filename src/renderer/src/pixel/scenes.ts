import type { Theme } from '../theme'
import type { Horizon } from '../extras'
import { Stage } from './stage'
import { birds, clouds, launch, motes, ripple, shimmer } from './air'
import { cabin, cosmos } from './orbit'
import { city } from './city'
import { ravine, veranda, garden } from './landscape'
import { aurora, hills, sparks } from './hills'

export type Artwork = Theme | Horizon
export const isScenic = (k: string) => k === 'ravine' || k === 'veranda' || k === 'railway'
export const hasCabin = (k: string) => k === 'rings' || k === 'arcade'

export function compose(p: Stage, kind: Artwork, interior: boolean, palette: string[] = []) {
  switch (kind) {
    case 'ravine':
      ravine(p)
      break
    case 'veranda':
      veranda(p)
      break
    case 'railway':
    case 'rain':
    case 'synthwave':
    case 'port':
    case 'marina':
    case 'tomorrow':
    case 'city':
    case 'cyberpunk':
      city(p, kind)
      break
    case 'shrine':
    case 'genkan':
    case 'nightshade':
    case 'wisteria':
    case 'fuji':
      garden(p, kind)
      break
    case 'arcade':
    case 'rings':
    case 'ultraviolet':
    case 'starsea':
    case 'space':
      cosmos(p, kind)
      if (interior && hasCabin(kind)) cabin(p, kind === 'arcade')
      break
    default:
      hills(p, kind, palette)
  }
}

// Transparent additions to the existing paintings and classic horizons. The existing
// boats, air traffic, visitors and weather continue to run on their original layers.
export function original(p: Stage, scene: Horizon, theme: Theme, interior: boolean) {
  if (hasCabin(scene)) {
    shimmer(p, 165)
    if (interior) cabin(p, scene === 'arcade')
    return
  }
  switch (scene) {
    case 'space':
    case 'starsea':
      shimmer(p, 174)
      return
    case 'marina':
    case 'tomorrow':
    case 'port':
    case 'fuji':
    case 'shrine':
      ripple(p, 183, scene === 'shrine' ? 287 : 352, scene === 'tomorrow' ? '#71edff' : '#ffdbad')
      clouds(p, '#ffd5d316', 71)
      if (scene !== 'tomorrow') birds(p, 84, '#281c36c9')
      if (scene === 'marina' || scene === 'tomorrow') launch(p, 203, 4)
      return
    case 'genkan':
      ripple(p, 146, 265, '#e2fff9', 169, 15)
      motes(p, '#fff3ab', 'firefly', 22)
      birds(p, 78)
      return
    case 'ocean':
      ripple(p, 171, 240, '#caeeff')
      return
    case 'mountains':
      birds(p, 82, '#ffe2c4aa')
      break
    case 'dunes':
      motes(p, '#ffd288', 'spark', 26)
      return
    case 'city':
    case 'cyberpunk':
      clouds(p, '#bcb5ff12', 62)
      break
  }
  switch (theme) {
    case 'snow':
      motes(p, '#effaff', 'snow', 116)
      break
    case 'campfire':
      sparks(p, 397, 212)
      motes(p, '#ffb45a', 'spark', 45)
      break
    case 'ember':
      motes(p, '#ff8c54', 'spark', 80)
      break
    case 'rain':
      motes(p, '#86dfe64d', 'rain', 155)
      break
    case 'aurora':
      aurora(p)
      break
    case 'moonlit':
    case 'wisteria':
      motes(p, '#ffd4f4', 'petal', 38)
      break
    case 'phosphor':
      motes(p, '#74ffac', 'firefly', 28)
      break
    case 'contrast':
      shimmer(p, 72)
      break
    case 'nightshade':
    case 'ultraviolet':
      motes(p, '#e3adff', 'firefly', 32)
      break
    case 'synthwave':
      clouds(p, '#fa79be22', 89)
      break
    default:
      shimmer(p, 130)
      clouds(p, '#b3bfff18', 78)
  }
}
