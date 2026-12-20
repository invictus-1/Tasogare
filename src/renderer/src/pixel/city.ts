import { Stage, W, H, sin, random, round, wrap } from './stage'
import { sky, stars, clouds, shimmer, flights, water, launch, ripple, motes, birds } from './air'

export function city(p: Stage, kind: 'railway' | 'marina' | 'tomorrow' | 'port' | 'rain' | 'synthwave' | 'cyberpunk' | 'city') {
  const synth = kind === 'synthwave',
    rail = kind === 'railway' || kind === 'rain' || synth || kind === 'cyberpunk'
  const rain = kind === 'rain' || kind === 'cyberpunk',
    port = kind === 'port',
    blue = kind === 'tomorrow'
  const amber = '#ffc884',
    ink = '#0e1026',
    teal = '#73fbff',
    red = '#ff547b'
  const light = synth ? '#fff29a' : blue ? teal : rain ? '#a6fff7' : rail ? '#fff4ed' : '#ffdcad'
  const x = port ? 329 : rail ? 291 : 338
  const ground = rail ? 181 : 156
  p.still(() => {
    sky(
      p,
      synth
        ? ['#150931', '#ac207c', '#ff7759']
        : rain
          ? ['#061629', '#1c535e', '#c45c87']
          : blue
            ? ['#070f38', '#244db0', '#82edff']
            : rail
              ? ['#080f30', '#403876', '#f49a94']
              : ['#162255', '#8c75a8', '#ffbe83']
    )
    stars(p, 140)
    const r = synth ? 36 : rail ? 15 : 24
    p.glow(x, 78, 73, light + '89')
    for (let i = -r; i <= r; i++) {
      const w = Math.sqrt(r * r - i * i)
      if (!synth || i < 0 || i % 6 < 3) p.box(light, x - w, 78 + i, w * 2)
    }
  })
  clouds(p, rail ? '#19113255' : '#ffc9d354', 88)
  shimmer(p, 74)
  const windows: number[][] = []
  p.still(() => {
    const r = random(835)
    for (let j = 0; j < 3; j++) {
      for (let u = -5; u < W;) {
        const w = round(7 + r() * 17)
        const y = ground - round((port ? 20 : 40) + r() * (port ? 17 : 42) - j * 13 + 10 * sin(u * 0.04) + 9 * sin(u * 0.087))
        const wall = [rain ? '#225065' : '#535282', blue ? '#164074' : '#2f315e', ink][j]
        p.box(wall, u, y, w, ground - y)
        p.box('#ffffff20', u, y, w * 0.22, ground - y)
        p.box('#f8b4bf99', u, y, w)
        if (port) {
          p.poly(ink, u - 3, y, u + 2, y - 6, u + w - 2, y - 6, u + w + 3, y)
          p.box('#c48a80', u - 2, y, w + 4)
        } else {
          p.box(wall, u + 3, y - 3, w * 0.6, 3)
          if (r() < 0.55) {
            p.box(wall, u + 4, y - 13, 1, 13)
            p.box(red, u + 4, y - 13)
          }
        }
        for (let a = 2; a < w - 2; a += 4)
          for (let b = y + 3; b < ground - 2; b += 5) {
            if (r() < 0.47) {
              const c = [amber, teal, '#b6baff', red][round(r() * 3)]
              p.box(c + (j === 2 ? 'ce' : '80'), u + a, b, 2, port ? 3 : 1)
              if (j === 2 && r() < 0.23) windows.push([u + a, b])
            }
          }
        if ((blue || rain || synth) && w > 15) {
          p.box(r() < 0.5 ? teal : red, u + 1, y, 1, ground - y)
          p.glow(u, y, 9, '#42eaff66')
        }
        u += w + 1
      }
    }
    if (!rail) {
      water(p, ground, x, blue ? '#285693' : '#674c76', ink, light)
      for (let i = 0; i < 90; i++) {
        const u = r() * W
        for (let j = 0; j < r() * 74; j += 3) p.box(i % 2 ? '#ffb8775c' : '#81e9ff55', u + r() * 5, ground + j, r() * 6)
      }
    } else {
      // The truss tapers toward the beacon.
      const a = 346
      for (let i = 0; i < 116; i++) {
        const w = 1 + Math.pow(i / 116, 2) * 17
        p.box('#fd644f', a - w, 55 + i, 2)
        p.box('#ff935f', a + w, 55 + i, 2)
        if (i % 12 === 0) p.box('#ff8064', a - w, 55 + i, w * 2 + 1)
        p.box('#fabe6e', a + w * sin(i * 0.26), 55 + i)
      }
      p.box(red, a, 25, 1, 47)
      for (const y of [65, 104]) {
        p.box('#371d39', a - 10, y, 22, 6)
        p.box('#ff6d5c', a - 11, y, 24, 2)
        for (let i = -8; i <= 9; i += 4) p.box(amber, a + i, y + 3, 3, 2)
      }
      p.box(ink, 0, 184, W, 68)
      for (let i = 0; i < W; i += 42) {
        p.line('#323054', i, 204, i + 21, 191, 2)
        p.line('#323054', i + 21, 191, i + 42, 204, 2)
      }
      p.box('#b14e7f', 0, 185, W, 2)
      water(p, 222, x, '#242342', '#06091e', red)
    }
  })
  p.live((t) => {
    for (let i = 0; i < windows.length; i++) {
      const [u, v] = windows[i]
      if (sin(i * 13 + t * 0.75) > 0.6) p.box('#fff5b4', u, v, 2)
    }
    if (rail) {
      p.glow(346, 25, 8 + 5 * sin(t * 3), '#ff5355cd')
      p.box(amber, 346, 24, 2, 3)
    }
  })
  if (rail) {
    train(p)
    p.still(() => {
      for (const [a, y, b, h] of [
        [-50, 30, 52, 69],
        [52, 69, 186, 89],
        [186, 89, 389, 37],
        [389, 37, 491, 13]
      ]) {
        p.box(ink, a, y - 5, 4, 224 - y)
        for (const offset of [0, 6, 21, 32]) {
          p.box(ink, a - 7, y + offset, 19, 2)
          for (let u = a; u < b; u++) {
            const f = (u - a) / (b - a)
            p.box('#0b0c26', u, y + offset + (h - y) * f + f * (1 - f) * (offset + 43), 1, 2)
          }
        }
      }
      p.box(ink, 415, 48, 65, 179)
      for (let i = 0; i < 11; i++) p.box('#292440', 418 + 6 * i, 56, 2, 98)
      for (const [u, c] of [
        [404, red],
        [436, teal]
      ] as const) {
        p.box(c, u, 69, 19, 63)
        p.box('#1f1937', u + 1, 70, 17, 61)
        p.glow(u + 9, 100, 28, c + '55')
        // Hand-set neon glyphs: a moon and stars, a bowl of noodles.
        for (let j = 0; j < 3; j++) {
          const y = 75 + j * 18
          if (u === 404) {
            p.box(c, u + 4, y, 11, 2)
            p.box(c, u + 4, y, 2, 13)
            p.box(c, u + 13, y, 2, 13)
            p.box(c, u + 5, y + 5, 9, 2)
            p.box(c, u + 5, y + 10, 9, 2)
          } else {
            p.line(c, u + 9, y, u + 9, y + 13, 2)
            p.line(c, u + 3, y + 6, u + 15, y + 6, 2)
            p.line(c, u + 6, y + 3, u + 12, y + 9)
            p.line(c, u + 12, y + 3, u + 6, y + 9)
          }
        }
      }
      p.box('#984947', 405, 153, 75, 68)
      for (let i = 0; i < 6; i++) {
        p.box('#ffbf73', 410 + i * 14, 161, 11, 46)
        p.box('#80323a', 410 + i * 14, 191, 11, 2)
        p.box('#1c172d', 410 + i * 14, 159, 2, 64)
      }
      p.poly(ink, 386, 154, 405, 134, 480, 134, 480, 154)
      for (let i = 0; i < 5; i++) p.box('#4a3b5c', 402 - i * 4, 136 + i * 4, 85)
      p.box(amber, 389, 154, 92, 2)
      for (let i = 0; i < 5; i++) {
        const u = 402 + i * 18
        p.oval('#f55748', u, 167, 6, 7)
        p.glow(u, 167, 15, '#ff9639cb')
        for (let j = -4; j <= 4; j += 2) p.box('#ffd383', u - 4, 167 + j, 9)
      }
    })
    ripple(p, 223, 423, red)
    if (rain) motes(p, '#cfebff55', 'rain', 191)
    if (kind === 'cyberpunk') flights(p)
  } else {
    ripple(p, ground + 1, x, light)
    launch(p, 191)
    if (blue) flights(p)
    else birds(p, 55)
    if (port)
      p.still(() => {
        for (const a of [32, 409]) {
          p.box(ink, a, 52, 5, 161)
          p.box(ink, a - 9, 56, 24, 3)
        }
        for (let u = 0; u < W; u++) for (const y of [48, 53, 63]) p.box(ink, u, y + 25 * sin((u - 32) * 0.00833))
        p.box(ink, 0, 213, W, 39)
        p.box('#9c5f74', 0, 213, W, 2)
        for (let i = 0; i < W; i += 21) p.box(ink, i, 194, 3, 21)
        p.box(ink, 0, 194, W, 3)
      })
  }
}

function train(p: Stage) {
  p.live((t) => {
    const x = wrap(t * 29 + 355, 960) - 342
    for (let j = 0; j < 6; j++) {
      const u = x + j * 56
      p.box('#393452', u, 169, 55, 15)
      p.box('#e4bba0', u, 170, 54, 11)
      p.box('#d35562', u, 180, 55, 3)
      for (let i = 0; i < 8; i++) {
        p.box('#462941', u + 2 + i * 6, 172, 5, 6)
        p.box('#ffc889', u + 3 + i * 6, 173, 3, i % 3 ? 4 : 2)
      }
      p.box('#70435a', u + 50, 171, 3, 10)
    }
    p.glow(x + 336, 178, 10, '#ffcd85b5')
    p.box('#fffce0', x + 333, 176, 3, 3)
  })
}
