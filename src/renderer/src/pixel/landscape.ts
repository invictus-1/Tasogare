import { Stage, W, H, sin, cos, abs, random, round, wrap } from './stage'
import { sky, stars, shimmer, clouds, birds, motes, ripple, water, launch } from './air'

export function pine(p: Stage, x: number, foot: number, h: number, c: string, snow = false) {
  p.box(c, x, foot - h, Math.max(h * 0.042, 1), h)
  for (let j = 1; j <= 7; j++) {
    const y = foot - h + j * h * 0.115,
      w = h * (0.02 + 0.023 * j)
    p.poly(c, x - w, y, x, y - h * 0.32 * Math.min(1, j / 3), x + w, y, x, y - h * 0.03)
    if (snow) p.line('#96bee2', x - w, y - 1, x, y - h * 0.19, Math.max(1, h / 38))
  }
}

export function ridges(p: Stage, base: number, colors: string[], rough = 1, woods = false) {
  const r = random(71)
  colors.forEach((c, i) => {
    let d = 0
    for (let x = 0; x < W; x++) {
      d = 0.91 * d + (r() - 0.5) * rough * 2
      const k = x + i * 93
      const y = round(base - (colors.length - 1 - i) * 14 + rough * (10 * sin(k * 0.031) + 4 * sin(k * 0.079) + 7 * sin(k * 0.014) + d))
      p.box(c, x, y, 1, H - y)
      if (woods && r() < 0.31) pine(p, x, y + 2, 4 + r() * 7, c)
    }
  })
}

// Broad flanks, narrow summit and gullies cut through the snow cap.
function mountain(p: Stage, x: number, top: number, dawn: boolean) {
  const r = random(500)
  const body = p.gradient(top, top + 92, ...(dawn ? ['#534377', '#cf8e9d'] : ['#4c77a6', '#98bcce']))
  const light = dawn ? '#ffd9be' : '#fff9e6',
    shade = dawn ? '#ddabc6' : '#cce4ef'
  let noise = 0
  for (let i = -144; i < 145; i++) {
    noise = noise * 0.7 + r() - 0.5
    const u = Math.max(0, abs(i) - 8)
    const y = round(top + u * 0.99 - u * u * 0.0027 + noise * 2)
    const snow = top + 31 + 6 * sin(i * 0.27) + 4 * cos(i * 0.64) + 6 * sin(i * 0.13) + r() * 6
    p.box(body, x + i, y, 1, top + 97 - y)
    if (y < snow) p.box(i < -3 + 4 * sin(i * 0.27) ? light : shade, x + i, y, 1, snow - y)
    if (r() < 0.48) p.line(i < 0 ? '#fae4d33b' : '#414e8333', x + i, Math.max(y, snow), x + i * 1.29, Math.max(y, snow) + r() * 28)
  }
}

const green = ['#0a313a', '#135245', '#287052', '#55964b', '#9cbe55']
const blossom = ['#502646', '#973965', '#cd6380', '#f697a4', '#ffd3be']
const violet = ['#281735', '#633c83', '#935eb0', '#bd8cdd', '#f3b3de']
function leaves(p: Stage, x: number, y: number, w: number, colors: string[], r: () => number) {
  for (let i = 0; i < 36; i++) {
    const u = x + (r() - 0.5) * w * 1.7,
      v = y + (r() - 0.5) * w * 0.55
    const n = Math.min(3, Math.max(0, round(((y - v) * 4) / w + r() * 2)))
    p.oval(colors[n], u, v, 2 + r() * w * 0.23, 1 + r() * w * 0.15)
    for (let j = 0; j < 14; j++)
      p.box(colors[r() < 0.75 ? n : n + 1], u + w * (r() - 0.5) * 0.48, v - w * r() * 0.22, 1 + r() * 3, 1 + r() * 2)
  }
}

function tree(p: Stage, x: number, y: number, h: number, dir: number, colors: string[], seed: number) {
  const r = random(seed)
  const unit = h / 140
  const trunk = colors[0]
  p.poly(trunk, x - 7 * unit, y, x - 3 * unit, y - h, x + 4 * unit, y - h, x + 9 * unit, y)
  p.line(colors[1], x + 4 * unit * dir, y - h, x + 6 * unit * dir, y, 2)
  for (let j = 0; j < 10; j++) {
    const u = x + (j % 3 === 0 ? -1 : 1) * dir * (12 + r() * 48) * unit
    const v = y - h * (0.48 + 0.54 * r())
    p.line(trunk, x, y - (y - v) * 0.71, u, v, 5 * unit)
    p.line(trunk, u, v, u + dir * 14, v - 14, 3 * unit)
    leaves(p, u, v - 11, unit * (18 + r() * 24), colors, r)
  }
}

function house(p: Stage, x: number, y: number, w: number, winter = false) {
  p.box('#472a39', x, y - w * 0.35, w, w * 0.35)
  p.box('#996354', x + 2, y - w * 0.32, w * 0.33, w * 0.32)
  p.poly(winter ? '#bdddfa' : '#243049', x - 5, y - w * 0.3, x + 3, y - w * 0.55, x + w - 3, y - w * 0.55, x + w + 5, y - w * 0.3)
  p.box('#192035', x - 4, y - w * 0.3, w + 9, 2)
  for (let i = 0; i < 3; i++) p.box('#ffdb95', x + w * 0.45 + i * w * 0.15, y - w * 0.23, w * 0.12, w * 0.16)
  p.glow(x + w * 0.65, y - w * 0.14, w * 0.44, '#ffc66870')
}

function cat(p: Stage, x: number, y: number) {
  const c = '#111727'
  p.live((t) => {
    p.oval(c, x, y - 7, 6, 8)
    p.oval(c, x + 1, y - 15, 5, 5)
    p.poly(c, x - 4, y - 16, x - 4, y - 22, x + 1, y - 17, x + 6, y - 22, x + 6, y - 15)
    p.box('#df4f4c', x - 3, y - 12, 9)
    p.box('#ffd875', x - 3, y - 12, 2, 2)
    for (let i = 0; i < 18; i++) p.box(c, x - i, y - 2 + sin(i * 0.2) - Math.pow(i / 18, 4) * (3 + sin(t * 2) * 3), 2, 3)
  })
}

function porch(p: Stage) {
  p.still(() => {
    for (let i = 0; i < 4; i++) {
      p.box(p.gradient(222 + i * 8, 230 + i * 8, '#754839', '#271c29'), 0, 222 + i * 8, W, 7)
      p.box('#16121f', 0, 229 + i * 8, W)
    }
    for (const x of [9, 65, 432, 457]) {
      p.box('#191524', x, 0, 11, 244)
      p.box('#654033', x + 1, 0, 2, 242)
      p.box('#3a2530', x + 3, 0, 5, 241)
    }
    p.box('#171525', 0, 0, W, 14)
    p.box('#54312e', 0, 13, W, 3)
    for (let i = 0; i < W; i += 26) {
      p.box('#241a27', i, 0, 8, 23)
      p.box('#6c4032', i, 22, 8, 2)
    }
  })
  cat(p, 314, 221)
  p.live((t) => {
    const a = sin(1.8 * t) + 0.6 * sin(2.7 * t),
      x = 392 + a
    p.line('#352730', 392, 13, x, 32)
    p.oval('#a8edf1c9', x, 37, 7, 7)
    p.oval('#367b95', x, 41, 7, 2)
    p.box('#fffef6', x - 4, 34, 2, 4)
    p.line('#393147', x, 40, x + a * 3, 51)
    p.line('#ed6144', x + 3 * a, 51, x + 8 * a, 71, 4)
    p.line('#ffb46a', x + 3 * a, 51, x + 8 * a, 71)
  })
}

export function veranda(p: Stage) {
  p.still(() => {
    sky(p, ['#2d689f', '#73ccde', '#fff4cd'])
    p.glow(311, 68, 91, '#fffde5a1')
  })
  clouds(p, '#fffff6a0')
  p.still(() => {
    mountain(p, 302, 47, false)
    ridges(p, 147, ['#558da0', '#367478', '#235555'], 0.62, true)
    p.box(p.gradient(153, 226, '#d9c463', '#819337', '#253d31'), 0, 153, W, 70)
    const r = random(174)
    for (let i = 0; i < 2500; i++) p.box(i % 3 ? '#36532266' : '#fff09288', r() * W, 154 + r() * 66, r() * 4 + 1)
    for (const x of [92, 120, 165, 260, 347, 379]) house(p, x, 161 + r() * 6, 12 + r() * 14)
    for (let i = 0; i < 640; i++) {
      const x = r() * W
      p.line(i % 3 ? '#193832' : '#96aa48', x, 223, x + r() * 4, 201 + r() * 20)
    }
    tree(p, 28, 221, 153, 1, green, 479)
    tree(p, 448, 221, 114, -1, green, 311)
  })
  birds(p, 50)
  motes(p, '#fff8b2', 'petal', 19)
  porch(p)
}

export function ravine(p: Stage) {
  const canopy = ['#071f2c', '#0c3739', '#125446', '#28725a', '#489a73']
  p.still(() => {
    sky(p, ['#031325', '#206462', '#7ad1a7'])
    stars(p, 78, 90)
    p.glow(298, 42, 68, '#b8ffe885')
    p.oval('#edfff5', 298, 42, 18)
    const r = random(81)
    for (let x = 0; x < W; x += 5) pine(p, x, 122, 18 + r() * 49, '#144446')
    for (let x = 0; x < W; x += 6) {
      const y = 96 + sin(x * 0.06) * 7 + sin(x * 0.17) * 3 + r() * 5
      p.box(p.gradient(92, 179, '#153f48', '#0c1e30'), x, y, 7, H - y)
      p.box('#367374', x, y, 1, r() * 52)
      p.oval('#287459', x, y, 8, 5)
      p.box('#70c49a', x - 2, y - 5, 6, 2)
    }
    water(p, 177, 311, '#287c7b', '#081a2b', '#76f8de')
    for (const [x, w] of [
      [285, 27],
      [319, 16],
      [342, 4]
    ]) {
      p.box(p.gradient(95, 180, '#e1fff3', '#72d9cf', '#49a1b1'), x, 97, w, 82)
      for (let j = 0; j < w; j++) {
        const y = 96 + sin(j * 0.33) * 2 + r() * 2
        p.box(j % 3 ? '#8ae6d477' : '#15778677', x + j, y, 1, 180 - y)
        p.box('#e2fff8', x + j, y - 2, 1, r() * 11 + 3)
      }
      p.glow(x + w / 2, 177, 43, '#a4fff6aa')
    }
  })
  p.live((t) => {
    for (let j = 0; j < 76; j++) {
      const x = 285 + (j % 44) + (j % 44 >= 27 ? 7 : 0)
      const h = wrap(t * (46 + (j % 6) * 5) + j * 23, 77)
      p.box('#eefff89c', x, 100 + h, 1, Math.min(78 - h, 5 + (j % 18)))
      p.oval(j % 2 ? '#cafff2af' : '#83ddd6a8', x + 5 * sin(j * 62), 178 + 2 * sin(j * 50 + 4 * t), 3 + (j % 4), 1 + (j % 3))
      const f = wrap(t * 1.8 + j * 0.37, 1)
      p.box('#d7ffffc9', x + sin(j) * f * 11, 177 - 25 * f * (1 - f))
    }
  })
  ripple(p, 181, 312, '#befff4')
  p.still(() => {
    const r = random(109)
    for (const x of [14, 50, 89, 127, 153, 177, 439, 468]) {
      const h = 171 + r() * 32
      tree(p, x, h, h + 11, x < 230 ? 1 : -1, canopy, x * 125)
    }
    // Leave the clearing above the cascades open to the moon.
    for (let i = 0; i < 310; i++) {
      const y = 170 + r() * 87
      const x = i % 2 ? r() * (203 + (y - 170) * 0.83) : W - r() * (102 + (y - 170) * 0.55)
      const w = 5 + r() * 14
      p.oval('#071c2a', x, y, w, w * 0.55)
      p.oval(i % 3 ? '#12373a' : '#184746', x, y - w * 0.29, w * 0.91, w * 0.28)
      p.box('#32705a', x - w * 0.58, y - w * 0.56, w * 0.57, 1)
    }
    p.box(p.gradient(188, H, '#04102500', '#020e22ab'), 0, 188, W, 64)
  })
  motes(p, '#e5ff8b', 'firefly', 54)
}

export function garden(p: Stage, kind: 'fuji' | 'genkan' | 'shrine' | 'wisteria' | 'nightshade') {
  const torii = kind === 'shrine',
    day = kind === 'genkan',
    spring = kind === 'fuji',
    purple = kind === 'nightshade'
  const waterline = day ? 145 : 162
  p.still(() => {
    sky(
      p,
      day
        ? ['#3579a0', '#99e0dc', '#fff5c9']
        : torii
          ? ['#071829', '#13676b', '#ffc590']
          : spring
            ? ['#553460', '#ee929d', '#ffdeb4']
            : ['#130e33', '#5c397b', '#eb90ae']
    )
    if (!day) stars(p, 99)
    const x = spring ? 172 : 334
    p.glow(x, 78, 67, '#ffdab783')
    p.oval('#fff0cb', x, 78, 20)
    if (purple) p.oval('#473367', x + 7, 73, 19)
  })
  clouds(p, day ? '#fffff887' : '#ffbecc43')
  p.still(() => {
    if (spring) mountain(p, 302, 40, true)
    ridges(p, waterline - 7, day || torii ? ['#65949b', '#326778', '#16414c'] : ['#8a557c', '#563665', '#322446'], spring ? 0.69 : 1, true)
    if (spring) for (let i = 0; i < 20; i++) house(p, i * 26, 161, 18 + p.rand() * 9)
    water(p, waterline, spring ? 172 : 334, day ? '#91d2be' : torii ? '#2b716d' : '#93567f', '#131634', '#ffdeb2')
  })
  ripple(p, waterline + 1, spring ? 172 : 334, '#ffe4ba')
  launch(p, 183)
  p.still(() => {
    if (torii) {
      for (const x of [265, 347]) {
        p.box('#af3628', x, 78, 10, 114)
        p.box('#ff8454', x + 6, 80, 3, 98)
        p.box('#1b2334', x - 1, 171, 12, 22)
        p.box('#ef732e', x - 2, 91, 14, 4)
        p.box('#84292b99', x, 194, 10, 58)
      }
      p.box('#be402a', 243, 100, 135, 7)
      p.box('#ff8457', 243, 100, 135, 2)
      p.box('#d54528', 247, 72, 126, 8)
      p.poly('#151f2c', 234, 57, 259, 65, 363, 65, 387, 57, 379, 70, 357, 74, 264, 74, 242, 70)
      p.box('#ee9c46', 303, 78, 14, 23)
      p.box('#352533', 305, 80, 10, 19)
    } else if (!day && !spring) {
      p.oval('#171733', 302, 178, 72, 17)
      for (let i = 0; i < 32; i++) {
        const x = 239 + p.rand() * 132
        pine(p, x, 176, 5 + p.rand() * 20, '#171733')
        p.box('#e7a767', x, 177, 2)
      }
      p.box('#1b172f', 304, 53, 2, 120)
      for (let i = 0; i < 5; i++) {
        const y = 69 + i * 20,
          w = 19 + i * 5
        p.box('#241833', 305 - w * 0.55, y, w * 1.1, 24)
        for (let j = -2; j <= 2; j++) p.box('#ffa878', 304 + j * 5, y + 7, 2, 6)
        p.poly('#100f27', 305 - w, y - 4, 295, y - 6, 305, y - 14, 315, y - 6, 305 + w, y - 4, 298 + w, y + 4, 312 - w, y + 4)
      }
    }
    const c = day || torii ? green : spring ? blossom : violet
    tree(p, 11, 197, 197, 1, c, 191)
    tree(p, 474, 187, 202, -1, c, 514)
    if (kind === 'wisteria') {
      for (let i = 0; i < 160; i++) {
        const x = i % 2 ? p.rand() * 173 : W - p.rand() * 142
        const length = p.rand() * 63 + 10
        for (let j = 0; j < length; j += 2) p.box(violet[1 + round((3 * j) / length)], x + p.rand() * 3, j, 3, 3)
      }
    }
    if (day) {
      for (let i = 0; i < 21; i++) leaves(p, i * 24, 208 + sin(i) * 6, 23, green, p.rand)
      for (const x of [0, 416]) {
        p.box('#271929', x, 0, 64, H)
        for (let i = 0; i < 4; i++) for (let j = 0; j < 12; j++) p.box('#ffe6b9', x + 4 + i * 14, 9 + j * 18, 12, 16)
      }
    }
  })
  if (day) porch(p)
  if (!purple) birds(p, 66)
  motes(p, day || torii ? '#cfff95' : spring ? '#ffd0d5' : '#ecc2ff', torii || purple ? 'firefly' : 'petal')
}
