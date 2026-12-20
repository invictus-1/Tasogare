import { Stage, W, H, sin, cos, abs, random, wrap } from './stage'

export function sky(p: Stage, colors: string[], horizon = 165) {
  p.box(p.gradient(0, horizon, ...colors), 0, 0, W, H)
}

export function stars(p: Stage, count = 145, height = 135) {
  const r = random(348)
  for (let i = 0; i < count; i++) {
    const x = r() * W,
      y = r() * height
    p.fade(r() * 0.8 + 0.15, () => p.box(i % 5 ? '#dfebff' : '#ffd4bb', x, y))
    if (i % 19 === 0) {
      p.glow(x, y, 6, '#86caff77')
      p.box('#b0ceff88', x - 1, y, 3)
      p.box('#fffdf3', x, y - 1, 1, 3)
    }
  }
}

export function shimmer(p: Stage, height = 100) {
  p.live((t) => {
    for (let i = 0; i < 35; i++) {
      const x = wrap(i * 97.46, W),
        y = wrap(i * 63.28, height)
      if (x > 279 && x < 360 && y > 45) continue
      const f = sin(i * 7.1 + t * (1 + (i % 4) * 0.23))
      if (f > 0.25)
        p.fade(f * f, () => {
          p.box('#fff8ee', x, y)
          if (i % 3 === 0) p.glow(x, y, 5, '#8ad9ffa6')
        })
    }
  })
}

export function clouds(p: Stage, color: string, height = 108) {
  const r = random(161)
  const list = Array.from({ length: 13 }, (_, i) => ({
    x: r() * 625,
    y: 14 + r() * height,
    speed: 1 + (i % 4) * 0.55,
    size: 16 + r() * 37,
    billows: Array.from({ length: 9 }, () => [r() - 0.5, r() * 0.3 + 0.14, r() * 0.18 + 0.04])
  }))
  p.live((t) => {
    for (const l of list) {
      const x = wrap(l.x + t * l.speed, 625) - 72
      for (const [dx, w, h] of l.billows) p.oval(color, x + l.size * dx, l.y - h * l.size * 0.65, l.size * w, l.size * h)
      p.box(color, x - l.size, l.y, l.size * 1.85)
      p.box(color, x - l.size * 0.8, l.y + 2, l.size * 0.77)
    }
  })
}

export function birds(p: Stage, y = 64, color = '#182436') {
  p.live((t) => {
    for (let i = 0; i < 6; i++) {
      const x = wrap(176 + t * 8, 640) - 100 + i * 12
      const h = y + abs(i - 3) * 4 + sin(i * 35 + t * 0.85) * 3
      const flap = sin(t * 5 + i * 2.7) * 2 - 1
      p.line(color, x, h, x - 3, h + flap)
      p.line(color, x, h, x + 3, h + flap)
    }
  })
}

export function motes(p: Stage, color: string, type: 'petal' | 'snow' | 'spark' | 'firefly' | 'rain', n = 48) {
  const r = random(722)
  const list = Array.from({ length: n }, () => [r() * W, r() * H, r() + 0.4, r() * 7])
  p.live((t) => {
    for (const [x, y, s, a] of list) {
      const k = t * s,
        sway = sin(k + a)
      if (type === 'firefly') {
        const u = x + 9 * sway,
          v = 38 + y * 0.78 + 7 * cos(0.64 * k + a)
        p.fade(0.48 + 0.46 * sin(a * 7 + k * 1.6), () => {
          p.glow(u, v, 6, color + 'ab')
          p.box(color, u, v, s > 1.2 ? 2 : 1, s > 1.2 ? 2 : 1)
        })
      } else if (type === 'rain') {
        const v = wrap(y + k * 108, H + 16) - 12
        const u = wrap(x - v * 0.23, W)
        p.line(color, u, v, u - 2 * s, v + 8 * s)
      } else {
        const up = type === 'spark'
        const u = wrap(x + k * (up ? 3 : 7) + sway * 5, W)
        const v = wrap(y + k * (up ? -15 : 12), H)
        p.fade(0.65 + 0.31 * sin(k * 2 + a), () => {
          if (up && s > 1) p.glow(u, v, 4, color + '88')
          p.box(color, u, v, type === 'petal' ? 2 : 1, s > 1.15 ? 2 : 1)
          if (type === 'petal') p.box(color, u + 2, v + sin(a + k * 3))
        })
      }
    }
  })
}

export function ripple(p: Stage, top: number, x: number, color: string, end = H, radius = 26) {
  const r = random(186)
  const flecks = Array.from({ length: 165 }, (_, i) => {
    const y = r()
    return [i % 2 ? r() * W : x + (r() - 0.5) * radius * (1 + 3 * y), top + y * (end - top), r() * 8 + 1, r() * 6]
  })
  p.live((t) => {
    for (const [u, v, size, a] of flecks) {
      const f = sin(t * (1.2 + a * 0.18) + v * 0.24 + a)
      if (f > -0.5) p.fade(0.15 + f * 0.29, () => p.box(color, u + cos(a + t) * 3, v, size * (0.7 + 0.4 * f), p.pixel ? 1 : 0.65))
    }
  })
}

export function water(p: Stage, y: number, x: number, light: string, deep: string, reflection: string) {
  p.box(p.gradient(y, H, light, deep), 0, y, W, H - y)
  p.glow(x, y, 86, reflection + '4a')
  const r = random(973)
  for (let i = 0; i < 1150; i++) {
    const h = r() * (H - y)
    const u = i % 4 ? r() * W : x + (r() - 0.5) * (28 + h * 0.86)
    p.box(i % 4 ? (i % 2 ? '#0a112a33' : '#bfdcff22') : reflection + '44', u, y + h, 1 + r() * (4 + h * 0.1))
  }
}

export function launch(p: Stage, y: number, speed = 6) {
  p.live((t) => {
    const x = wrap(385 + t * speed, 570) - 45
    const h = y + sin(t * 1.9)
    p.line('#f4d5be77', x - 25, y + 4, x + 14, y + 4)
    p.poly('#14152f', x - 14, h, x + 16, h - 1, x + 11, h + 3, x - 10, h + 3)
    p.box('#2d2550', x - 9, h - 6, 15, 6)
    for (let i = 0; i < 4; i++) p.box('#ffc787', x - 8 + i * 3, h - 4, 2, 3)
    p.box('#151831', x - 11, h - 7, 18, 2)
    p.box('#21213b', x + 8, h - 11, 1, 11)
    p.glow(x + 8, h - 10, 6, '#ffb24aaa')
    p.box('#fffccb', x + 8, h - 11, 2, 2)
    p.box('#ffc67599', x - 6 + 2 * sin(t * 3), y + 6, 9)
  })
}

export function flights(p: Stage, low = false) {
  p.live((t) => {
    for (let i = 0; i < 4; i++) {
      const x = wrap(84 + i * 149 + t * (13 + i * 5) * (i % 2 ? -1 : 1), 572) - 46
      const h = (low ? 114 : 42) + i * 18 + 4 * sin(0.27 * t + i)
      const d = i % 2 ? -1 : 1
      p.line('#75dbff55', x, h, x - d * 29, h + 1, 2)
      p.line('#b5fcff', x, h + 1, x - d * (9 + sin(t * 7) * 2), h + 1)
      p.poly('#1b1838', x, h - 2, x + 9 * d, h - 3, x + 17 * d, h + 1, x + 11 * d, h + 3, x, h + 3)
      p.line('#ffd8c7', x, h - 2, x + d * 10, h - 2)
      p.box('#8aefff', x + d * 9, h, 3)
      p.glow(x, h, 6, '#5cbfffdd')
      if (sin(t * 4 + i) > 0) p.box('#ff6e81', x + d * 4, h - 3, 2)
    }
  })
}
