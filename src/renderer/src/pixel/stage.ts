// Logical coordinates are the same for both styles. A pixel is one whole sample.
// Build scenery once and composite it in order with the moving layers each frame.
export const W = 480,
  H = 252
type Paint = string | CanvasGradient
type Draw = (time: number) => void
export const { sin, cos, PI, round, floor, abs, sqrt } = Math
export const wrap = (x: number, length: number) => ((x % length) + length) % length

export function random(seed: number) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

export class Stage {
  private layers: Draw[] = []
  private ctx: CanvasRenderingContext2D
  readonly scale: number
  readonly rand = random(19719)
  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly pixel: boolean,
    scale = pixel ? 1 : 3
  ) {
    this.scale = scale
    canvas.width = W * scale
    canvas.height = H * scale
    this.ctx = canvas.getContext('2d')!
    this.ctx.scale(scale, scale)
    this.ctx.imageSmoothingEnabled = false
  }

  still(draw: () => void) {
    const layer = document.createElement('canvas')
    layer.width = this.canvas.width
    layer.height = this.canvas.height
    const target = this.ctx
    this.ctx = layer.getContext('2d')!
    this.ctx.scale(this.scale, this.scale)
    draw()
    this.ctx = target
    this.live(() => target.drawImage(layer, 0, 0, W, H))
  }

  live(draw: Draw) {
    this.layers.push(draw)
  }

  frame(t: number) {
    this.ctx.clearRect(0, 0, W, H)
    for (const layer of this.layers) layer(t)
  }

  fade(alpha: number, draw: () => void) {
    const old = this.ctx.globalAlpha
    this.ctx.globalAlpha = old * Math.max(0, Math.min(1, alpha))
    draw()
    this.ctx.globalAlpha = old
  }

  gradient(top: number, bottom: number, ...colors: string[]) {
    const g = this.ctx.createLinearGradient(0, top, 0, bottom)
    colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color))
    return g
  }

  glow(x: number, y: number, r: number, color: string) {
    const g = this.ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, color.slice(0, 7) + '00')
    this.box(g, x - r, y - r, r * 2, r * 2)
  }

  box(c: Paint, x: number, y: number, w = 1, h = 1) {
    this.ctx.fillStyle = c
    if (this.pixel) this.ctx.fillRect(round(x), round(y), round(w), round(h))
    else this.ctx.fillRect(x, y, w, h)
  }

  oval(c: Paint, x: number, y: number, rx: number, ry = rx) {
    const ctx = this.ctx
    ctx.fillStyle = c
    if (this.pixel) {
      x = round(x)
      y = round(y)
      for (let j = -floor(ry); j <= ry; j++) {
        const d = floor(rx * sqrt(1 - (j / (ry + 0.25)) ** 2))
        ctx.fillRect(x - d, y + j, 2 * d + 1, 1)
      }
    } else {
      ctx.beginPath()
      ctx.ellipse(x, y, rx, ry, 0, 0, 2 * PI)
      ctx.fill()
    }
  }

  line(c: Paint, x: number, y: number, X: number, Y: number, size = 1) {
    const ctx = this.ctx
    if (this.pixel) {
      const n = Math.max(1, Math.ceil(Math.max(abs(X - x), abs(Y - y))))
      ctx.fillStyle = c
      const s = round(size)
      for (let i = 0; i <= n; i++) ctx.fillRect(round(x + ((X - x) * i) / n), round(y + ((Y - y) * i) / n), s, s)
    } else {
      ctx.strokeStyle = c
      ctx.lineWidth = size
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(X, Y)
      ctx.stroke()
    }
  }

  poly(c: Paint, ...points: number[]) {
    const ctx = this.ctx
    ctx.fillStyle = c
    if (!this.pixel) {
      ctx.beginPath()
      for (let i = 0; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1])
      ctx.closePath()
      ctx.fill()
      return
    }
    const ys = points.filter((_, i) => i % 2)
    for (let y = round(Math.min(...ys)); y < Math.max(...ys); y++) {
      const hits: number[] = []
      for (let i = 0; i < points.length; i += 2) {
        const j = (i + 2) % points.length
        const a = points[i + 1],
          b = points[j + 1]
        if (a > y !== b > y) hits.push(round(points[i] + ((points[j] - points[i]) * (y - a)) / (b - a)))
      }
      hits.sort((a, b) => a - b)
      for (let i = 0; i < hits.length; i += 2) ctx.fillRect(hits[i], y, hits[i + 1] - hits[i], 1)
    }
  }
}
