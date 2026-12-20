import { Stage, W, H, sin, cos, wrap } from './stage'
import { sky, stars, shimmer, clouds, birds, motes, ripple, water, launch } from './air'
import { ridges, pine } from './landscape'

export function aurora(p: Stage) {
  p.live((t) => {
    for (let x = 0; x < W; x += 2) {
      const y = 69 + 14 * sin(x * 0.023 + t * 0.32) + 13 * sin(x * 0.048 - t * 0.44)
      const h = 39 + 19 * sin(x * 0.15 + t * 0.6) + 7 * sin(x)
      const c = x < 275 ? '#57ffcd' : '#b48bff'
      p.box(p.gradient(y - h, y, c + '00', c + '39', c + '9c', c + '00'), x, y - h, 2, h)
    }
  })
}

export function beacon(p: Stage, x: number, y: number) {
  p.live((t) => {
    const u = x + cos(t * 0.71) * 158
    p.poly('#fff6b827', x, y, u, y + sin(t * 0.71) * 11 - 14, u, y + sin(t * 0.71) * 11 + 14)
    p.glow(x, y, 10 + sin(t * 0.71) * 4, '#fff4b4c9')
    p.box('#ffffdb', x - 2, y - 1, 5, 3)
  })
}

export function sparks(p: Stage, x: number, y: number) {
  p.live((t) => {
    p.glow(x, y - 6, 40 + sin(t * 6) * 3, '#ff711ca9')
    for (let i = 0; i < 13; i++) {
      const u = x + sin(i * 7) * 8
      const h = 9 + 7 * sin(i + t * 5) + 4 * cos(i * 7 + t * 2)
      p.poly('#fc5c27', u - 4, y, u + 2 * sin(i + t * 6), y - h - 5, u + 4, y)
      p.poly('#ffcb49', u - 2, y, u, y - h * 0.8, u + 2, y)
    }
    p.oval('#fff5ae', x, y - 3, 6, 4)
    for (let j = 0; j < 28; j++) {
      const h = wrap(t * (12 + (j % 5)) + j * 15, 51)
      p.fade(1 - h / 51, () => p.box('#ffb854', x + sin(j * 3) * 10 + 5 * sin(h * 0.16 + j), y - h))
    }
  })
}

export function lattice(p: Stage, color: string) {
  p.still(() => {
    p.box('#030919', 0, 158, W, 94)
    for (let i = -18; i <= 18; i++) p.line(color, 240 + i * 9, 158, 240 + i * 51, H)
    p.box(color, 0, 158, W, 2)
  })
  p.live((t) => {
    for (let i = 0; i < 14; i++) {
      const u = wrap(i + t * 0.8, 14) / 14
      p.box(color, 0, 158 + 94 * u ** 2.4, W)
    }
    p.glow(240, 158, 61, color + '60')
  })
}

const skies = {
  twilight: ['#101134', '#524986', '#f49778'],
  midnight: ['#030822', '#192d61', '#6388ae'],
  aurora: ['#030d24', '#0f3855', '#4aa898'],
  campfire: ['#20122e', '#842f3b', '#ffa356'],
  ember: ['#200817', '#90202b', '#fa7a45'],
  snow: ['#0b1735', '#35597c', '#e6af97'],
  moonlit: ['#a6a8d5', '#ffdcd9', '#fff5ce'],
  contrast: ['#000000', '#000000', '#000000'],
  phosphor: ['#010609', '#063c30', '#51bc6e'],
  grid: ['#111332', '#683479', '#ff9d8d'],
  ocean: ['#18214e', '#396a97', '#ffa17f'],
  mountains: ['#2a2159', '#795eac', '#ffc990'],
  dunes: ['#532051', '#e46356', '#ffc379']
}
export function hills(p: Stage, kind: keyof typeof skies | 'custom', palette: string[]) {
  const colors = kind === 'custom' ? palette : skies[kind]
  const ice = kind === 'snow',
    paper = kind === 'moonlit',
    high = kind === 'contrast',
    sand = kind === 'dunes'
  const fire = kind === 'campfire' || kind === 'ember',
    grid = kind === 'phosphor' || kind === 'grid'
  const lamp = ['midnight', 'ocean', 'twilight', 'contrast'].includes(kind)
  const accent = high ? '#ffda08' : fire || sand ? '#ffb05c' : ice ? '#fff0ba' : colors[2]
  p.still(() => {
    sky(p, colors)
    if (!paper && !sand && !high) stars(p, 140)
    if (kind !== 'aurora') {
      p.glow(330, 83, 60, accent + '66')
      p.oval(grid ? '#e5ff9d' : '#fff6d7', 330, 83, sand ? 35 : 24)
      if (grid) for (let y = 85; y < 108; y += 4) p.box('#0a3736', 305, y, 51, 2)
    }
  })
  if (kind === 'aurora') aurora(p)
  else if (!high) clouds(p, paper ? '#ffffff88' : '#fff1eb2a')
  if (!paper && !sand) shimmer(p)
  p.still(() => {
    ridges(
      p,
      153,
      sand
        ? ['#da7353', '#ad4552', '#853452']
        : paper
          ? ['#c292a6', '#916b91', '#675675']
          : high
            ? ['#ffffff', '#000000']
            : fire
              ? ['#843348', '#53213e', '#270f27']
              : grid
                ? ['#16414e', '#09212b']
                : ['#425282', '#273360', '#121834'],
      kind === 'mountains' ? 2.4 : sand ? 0.84 : 1.15,
      !sand && !grid && !paper
    )
    if (sand) {
      for (let i = 0; i < 4; i++)
        for (let x = 0; x < W; x++) {
          const y = 142 + i * 26 + 18 * sin(x * 0.018 + i * 3) + 6 * cos(x * 0.038 + i)
          p.box(['#a64446', '#883344', '#55233c', '#2e1932'][i], x, y, 1, H - y + 1)
          p.box('#fd9b59', x, y, 1, 2)
        }
    } else if (!grid) {
      water(
        p,
        159,
        330,
        paper ? '#e3baba' : fire ? '#993c39' : high ? '#000000' : '#485380',
        paper ? '#907594' : high ? '#000000' : '#0b102a',
        accent
      )
    }
  })
  if (!grid && !sand) ripple(p, 162, 330, high ? '#ffffff' : '#ffe9cc', H, 18)
  p.still(() => {
    if (!grid && !sand) {
      for (const side of [0, 1]) {
        const c = high ? '#000000' : paper ? '#604366' : '#0b1023'
        const x = side ? W : 0,
          d = side ? -1 : 1
        for (let y = 159; y < H; y++) {
          const k = side ? 0 : 2
          const u = 103 + 24 * sin(0.096 * y + k) + 8 * cos(0.19 * y + k) + p.rand() * 7 + Math.max(0, y - 195) * 1.8
          p.box(c, x, y, d * u)
          p.box(paper ? '#96739a' : '#252339', x + d * (u - 3), y, 4)
        }
        for (let j = 0; j < 68; j++) {
          const u = p.rand() * 115
          p.oval(c, x + d * u, 162 + p.rand() * 20, 3 + p.rand() * 10, 2 + p.rand() * 5)
        }
        for (let i = 0; i < 63; i++) {
          const u = p.rand() * 120
          pine(p, x + d * u, 164 + u * 0.1, 8 + (1 - u / 128) * (p.rand() * 117), c, ice)
        }
      }
    }
    if (lamp) {
      p.poly('#111427', 346, 171, 367, 151, 404, 156, 431, 176)
      p.poly('#f4c8a5', 364, 155, 369, 110, 375, 110, 380, 155)
      p.box('#a83943', 367, 128, 11, 9)
      p.box('#171832', 364, 104, 17, 10)
      p.poly('#ac4647', 360, 104, 372, 95, 384, 104)
      p.box('#15172e', 360, 112, 24, 2)
    }
    if (ice || kind === 'campfire') {
      p.box('#583039', 65, 178, 45, 25)
      p.poly(ice ? '#e0f4ff' : '#161428', 57, 182, 86, 156, 118, 182)
      p.box('#ffcc7b', 72, 185, 10, 11)
      p.box('#ffcc7b', 93, 185, 10, 11)
      p.glow(88, 192, 29, '#ffb44472')
      p.oval(ice ? '#879eba' : '#151021', 104, 215, 78, 18)
      for (let i = 0; i < 45; i++) {
        const x = 27 + p.rand() * 134,
          y = 205 + p.rand() * 25
        p.oval(ice ? '#b7d1e6' : '#211329', x, y, 8 + p.rand() * 14, 1 + p.rand() * 5)
      }
    }
  })
  if (grid) lattice(p, kind === 'phosphor' ? '#51ec94' : '#da84ff')
  else if (sand) motes(p, '#ffd06a', 'spark', 33)
  if (lamp) beacon(p, 372, 108)
  if (ice) motes(p, '#effaff', 'snow', 165)
  if (fire) {
    motes(p, '#ffbc57', 'spark', 73)
    if (kind === 'campfire') sparks(p, 151, 215)
  }
  if (paper) motes(p, '#fff5f5', 'petal', 38)
  if (kind === 'mountains' || paper || sand) birds(p, 62)
  if (kind === 'ocean' || kind === 'custom') launch(p, 199)
}
