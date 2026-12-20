import { Stage, W, H, sin, cos, sqrt, abs, PI, random, round } from './stage'
import { sky, stars, shimmer, flights } from './air'
import { ridges } from './landscape'

export function planet(p: Stage, x: number, y: number, r: number, copper: boolean) {
  const colors = copper
    ? ['#fff4cc', '#ffbb87', '#e68264', '#b95155', '#7b354b', '#321d3e']
    : ['#ccffff', '#77dff9', '#758bea', '#9255b9', '#462f84', '#231948']
  p.glow(x, y, r * 1.55, colors[2] + '99')
  function ring(front: boolean) {
    for (let i = 0; i < 20; i++) {
      if (i === 4 || i === 14 || i === 15 || i === 17) continue
      const a = r * (1.31 + i * 0.037),
        b = a * 0.217
      for (let j = 0; j < 420; j++) {
        const k = (j / 420 + (front ? 0 : 1)) * PI
        const dx = a * cos(k),
          dy = b * sin(k)
        p.box(colors[i % 7 === 1 ? 3 : i % 3 === 1 ? 2 : i % 4 === 0 ? 0 : 1], x + dx + dy * 0.32, y + dy - dx * 0.32, 1, 2)
      }
    }
  }
  ring(false)
  for (let j = -r; j <= r; j++) {
    const w = round(sqrt(r * r - j * j))
    for (let i = -w; i <= w; i++) {
      const u = i / r,
        v = j / r
      const z = sqrt(Math.max(0, 1 - u * u - v * v))
      const light = 0.5 * z - 0.62 * u - 0.54 * v
      const bands = sin((j + i * 0.31 + z * 4) * 0.71) + 0.42 * sin((j + i * 0.31 + z * 4) * 2.3) + 0.3 * sin(i * 0.19 + v * 9)
      const shade = round(3.25 - 2.8 * light + 0.63 * bands + (v + 0.32 * u > 0.24 && v + 0.32 * u < 0.4 ? 0.95 : 0))
      p.box(colors[z < 0.16 ? 1 : Math.min(5, Math.max(0, shade))], x + i, y + j)
    }
  }
  ring(true)
}

export function cosmos(p: Stage, kind: 'rings' | 'arcade' | 'starsea' | 'ultraviolet' | 'space') {
  const copper = kind === 'rings',
    sea = kind === 'starsea',
    frontier = kind === 'arcade'
  p.still(() => {
    sky(p, sea ? ['#030a20', '#153888', '#766db7'] : copper ? ['#100e24', '#412258', '#b76a78'] : ['#0a0722', '#302071', '#b04a9b'], H)
    const r = random(677)
    for (let i = 0; i < 600; i++) {
      const x = r() * W,
        y = 166 - x * 0.24 + (r() + r() + r() - 1.5) * 65 + sin(x * 0.031) * 9
      p.glow(x, y, 8 + r() * 32, sea ? '#5885ff0c' : '#bd68ef0b')
      p.box('#fff4f963', x, y)
    }
    stars(p, 370, 211)
    if (sea) {
      const chain = [
        [27, 88],
        [87, 52],
        [128, 64],
        [142, 101],
        [87, 89],
        [87, 52],
        [211, 46],
        [265, 78],
        [340, 71],
        [376, 40],
        [420, 65],
        [386, 103],
        [340, 71],
        [298, 138],
        [259, 127]
      ]
      chain.forEach(([x, y], i) => {
        if (i) p.line('#98daff65', ...(chain[i - 1] as [number, number]), x, y)
        p.glow(x, y, 17, '#51bdfa99')
        p.box('#a2deff', x - 3, y, 7)
        p.box('#b4fcff', x, y - 4, 1, 9)
        p.oval('#ffffff', x, y, 1)
      })
    } else {
      planet(p, frontier ? 325 : 306, 97, frontier ? 49 : 54, copper)
      for (const [x, y, size] of [
        [136, 90, 13],
        [219, 159, 6],
        [391, 145, 10]
      ]) {
        p.oval('#100d28', x, y, size)
        p.oval(copper ? '#e28c70' : '#bd83ff', x - 2, y - 2, size - 2)
        p.oval('#37204e', x + 1, y + 1, size - 2)
        p.glow(x - 5, y - 5, 9, copper ? '#ffbf7e99' : '#91e3ff99')
      }
    }
  })
  shimmer(p, 145)
  if (sea || kind === 'ultraviolet') {
    p.still(() => {
      ridges(p, 198, ['#433576', '#20174c', '#0f1138'], 1.1)
      p.box(p.gradient(194, H, '#42418b', '#0c0d2c'), 0, 194, W, H - 194)
    })
    p.live((t) => {
      for (let i = 0; i < 106; i++) p.box('#aceaff99', ((i * 79) % W) + 4 * sin(t + i), 196 + ((i * 23) % 55), 4 + 3 * cos(t + i))
    })
  }
  if (frontier || kind === 'space')
    p.still(() => {
      const r = random(597)
      for (let i = 0; i < 3; i++) {
        for (let x = 0; x < W;) {
          const y = round(147 + r() * 38 + i * 19 + 17 * sin(0.03 * x))
          const w = round(7 + r() * 18)
          p.box(['#4e3a84', '#262053', '#0d1336'][i], x, y, w, H - y)
          p.box('#b085d7', x, y, w)
          p.box('#29274f', x + 3, y - 9, 1, 9)
          p.box('#ff5984', x + 3, y - 9)
          for (let u = 2; u < w - 1; u += 4)
            for (let j = y + 3; j < H; j += 4) if (r() < 0.5) p.box(r() < 0.7 ? '#67b3f0' : '#ff8ca8', x + u, j, 2)
          x += w + 1
        }
      }
    })
  flights(p)
}

// The foreground sits in front of passing freight. Portside has analogue dials,
// starboard has a CRT sweep. Keep the middle of the window free for the sky.
export function cabin(p: Stage, neon: boolean) {
  const shadow = '#090c1a',
    edge = neon ? '#5884ad' : '#b56a45',
    metal = neon ? '#253862' : '#58333a'
  const light = neon ? '#62faff' : '#ffb353',
    alt = neon ? '#fb71bd' : '#9eedd6'
  const panel = neon ? '#181d3a' : '#2f2029'
  p.still(() => {
    for (const side of [0, 1]) {
      const at = (x: number) => (side ? W - x : x)
      for (const [offset, c] of [
        [0, edge],
        [3, shadow],
        [9, metal],
        [14, shadow]
      ] as const) {
        p.poly(c, at(0), 0, at(105 - offset), 0, at(39 - offset), 61, at(39 - offset), 162, at(114 - offset), 230, at(0), H)
      }
      for (const x of [5, 14, 28]) {
        p.box(metal, at(x) - 3, 10, 7, 186)
        p.box(edge, at(x) - 2, 10, 2, 186)
        for (const y of [35, 41, 85, 148, 155, 182]) {
          p.box(shadow, at(x) - 4, y, 9, 5)
          p.box(edge, at(x) - 4, y, 9, 1)
        }
      }
      for (let i = 0; i < 10; i++) {
        p.box('#dcc0a2', at(35), 64 + i * 10, 1, 2)
        p.box('#553735', at(34), 66 + i * 10, 2)
      }
      p.box(panel, at(21) - 13, 96, 26, 38)
      for (let i = 0; i < 4; i++) p.box(i % 2 ? edge : shadow, at(21) - 10, 100 + i * 6, 20, 3)
      p.box(light, at(21) - 8, 128, 16, 2)
      p.glow(at(21), 128, 16, light + '55')
    }
    if (neon) {
      // A projected targeting scale and a second windscreen pillar.
      p.poly(shadow, 77, 0, 88, 0, 66, 177, 58, 177)
      p.line(edge, 87, 0, 65, 174, 2)
      p.line(light + '80', 94, 65, 94, 132)
      for (let i = 0; i < 14; i++) p.box(light + '96', 94, 65 + i * 5, i % 3 ? 4 : 9)
      p.box(alt + 'a8', 91, 109, 21, 2)
      p.box(light + '6a', 389, 113, 30)
      p.box(light + '6a', 418, 113, 1, 29)
      for (let i = 0; i < 7; i++) p.box(light + '91', 391 + i * 4, 110, 2, -4 - (i % 4))
    } else {
      p.poly('#fde3b812', 103, 18, 118, 18, 40, 127, 40, 107)
      p.poly('#fde3b80c', 125, 18, 159, 18, 58, 175, 41, 159)
      p.box(metal, 378, 14, 27, 14)
      for (let i = 0; i < 4; i++) p.box(edge, 381 + 6 * i, 15, 3, 11)
    }
    p.box(shadow, 0, 0, W, 14)
    p.box(metal, 51, 13, 378, 6)
    p.box(edge, 55, 18, 370)
    for (let i = 0; i < 18; i++) {
      p.box(panel, 71 + i * 19, 0, 17, 12)
      p.box(i % 6 === 0 ? light : edge, 73 + i * 19, 9, 12)
    }
    for (let j = 0; j < 3; j++) {
      for (let i = 0; i < 116; i++) p.box(shadow, 16 + i, 6 + j * 3 + (34 + j * 2) * sin((PI * i) / 116), 2, 3)
    }
    p.poly(shadow, 0, 172, 47, 172, 103, 199, 373, 199, 414, 171, 480, 171, 480, H, 0, H)
    p.poly(metal, 50, 188, 113, 195, 367, 195, 417, 184, 389, 205, 79, 205)
    p.box(edge, 96, 195, 276, 2)
    p.box(panel, 80, 209, 320, 42)
    p.box(edge, 97, 211, 286)
    p.box(shadow, 110, 214, 260, 32)
    for (let x = 128; x < 362; x += 33) {
      p.box(metal, x, 219, 26, 18)
      for (let j = 0; j < 5; j++) {
        p.box(shadow, x + 2 + j * 5, 221, 3, 14)
        p.box((j + x) % 3 ? edge : alt, x + 2 + j * 5, 223 + (j % 3) * 3, 3, 4)
      }
    }
    for (const x of [11, 369]) {
      p.poly(edge, x, 247, x + 6, 170, x + 87, 170, x + 104, 247)
      p.poly(panel, x, 250, x + 6, 173, x + 86, 173, x + 104, 250)
      p.box(shadow, x + 10, 177, 73, 51)
      for (let i = 0; i < 9; i++) p.box(i % 4 === 0 ? light : metal, x + 10 + i * 9, 234, 7, 5)
    }
    for (const [x, y, r] of [
      [47, 201, 21],
      [82, 191, 9],
      [82, 214, 8]
    ]) {
      p.oval(edge, x, y, r)
      p.oval(shadow, x, y, r - 2)
      for (let i = -9; i <= 9; i++) p.box(i > 6 ? '#ff795d' : light, x + sin(i * 0.26) * (r - 4), y - cos(i * 0.26) * (r - 4))
    }
    p.box('#0b262c', 381, 179, 68, 46)
    for (let i = 0; i < 8; i++) p.box('#245255', 384 + i * 8, 180, 1, 44)
    for (let i = 0; i < 6; i++) p.box('#245255', 382, 181 + i * 8, 66)
    for (const r of [9, 18]) for (let j = 0; j < 108; j++) p.box(alt + '99', 405 + cos(j * 0.06) * r, 201 + sin(j * 0.06) * r)
    // Enamel mug and a stack of route charts on the ledge.
    p.box('#221929', 130, 191, 46, 4)
    p.box('#dbac84', 135, 190, 36, 2)
    p.box('#91574b', 126, 187, 40, 3)
    p.oval('#d4ab83', 327, 183, 6)
    p.oval('#201b2d', 327, 183, 4)
    p.box('#99685b', 310, 175, 16, 19)
    p.box('#fad198', 311, 175, 6, 18)
    p.box('#fff2c2', 310, 175, 16, 2)
    p.box('#8b3540', 310, 187, 16, 3)
    p.box(p.gradient(219, H, '#05071300', '#040714a0'), 0, 219, W, 33)
  })
  p.live((t) => {
    if (!neon) {
      const x = 393 + sin(t * 1.5) * 3
      p.line('#221d29', 393, 26, x, 59)
      p.oval('#382132', x, 63, 6)
      p.oval('#cf864d', x, 63, 5)
      p.oval('#ffda93', x, 63, 3)
      p.box('#9d3334', x - 1, 69, 3, 9)
      p.box('#ffcc78', x - 1, 71, 3, 2)
    }
    for (const [x, y, r] of [
      [47, 201, 15],
      [82, 191, 6],
      [82, 214, 5]
    ]) {
      const a = sin(t * 0.91 + x) * 0.95 + 0.09 * sin(t * 5)
      p.line(light, x, y, x + sin(a) * r, y - cos(a) * r)
      p.oval('#ff8169', x, y, 1)
    }
    p.line(alt, 405, 201, 405 + 18 * cos(t * 1.6), 201 + 18 * sin(t * 1.6))
    for (let i = 0; i < 6; i++) {
      p.box(alt, 426, 184 + i * 6, 7 + 6 * sin(i + t))
      p.box(i % 2 ? light : alt, 440, 184 + i * 6, 4, 2)
      if (sin(i + t * 2) > 0.1) p.box(alt, 394 + ((i * 7) % 22), 196 + ((i * 5) % 14), 2, 2)
    }
    for (let j = 0; j < 15; j++) {
      const y = (t * 9 + j * 2) % 30
      p.fade((30 - y) / 62, () => p.box('#fff3ce', 317 + sin(y * 0.23 + t * 2) * 2, 173 - y, 2, 2))
    }
    for (let i = 0; i < 8; i++)
      if (sin(t * 3 + i) > 0.3) {
        p.box(light, 132 + 30 * i, 207, 8, 2)
        p.glow(136 + 30 * i, 208, 9, light + '66')
      }
  })
}
