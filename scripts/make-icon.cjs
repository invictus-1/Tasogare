// Renders the app icon, the Moon quill, from its drawings: build/icon.svg for 32 pixels and up,
// and build/small.svg, with a bolder line and no stars, for 16 to 24, where the details of the big
// one would blur. Writes build/icon.png (512×512) and build/icon.ico, which Windows takes each
// size from, so the small drawing is the one in the smallest places.
// Run: npx electron scripts/make-icon.cjs
const { app, BrowserWindow } = require('electron')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const build = join(__dirname, '..', 'build')
const big = readFileSync(join(build, 'icon.svg'), 'utf8')
const small = readFileSync(join(build, 'small.svg'), 'utf8')
const SIZES = [16, 20, 24, 32, 48, 64, 128, 256]

/** An .ico of PNG images, which Windows Vista and later read at every size. */
function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(images.length, 4)
  let offset = head.length
  images.forEach(({ size, png }, i) => {
    const at = 6 + i * 16
    head.writeUInt8(size >= 256 ? 0 : size, at)
    head.writeUInt8(size >= 256 ? 0 : size, at + 1)
    head.writeUInt16LE(1, at + 4)
    head.writeUInt16LE(32, at + 6)
    head.writeUInt32LE(png.length, at + 8)
    head.writeUInt32LE(offset, at + 12)
    offset += png.length
  })
  return Buffer.concat([head, ...images.map((x) => x.png)])
}

app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, transparent: true, frame: false, webPreferences: { offscreen: true } })
  const render = async (svg, size) => {
    const sized = svg.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`)
    const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${sized}</body></html>`
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    await new Promise((r) => setTimeout(r, 200))
    const image = await win.webContents.capturePage({ x: 0, y: 0, width: size, height: size })
    return image.resize({ width: size, height: size, quality: 'best' }).toPNG()
  }
  writeFileSync(join(build, 'icon.png'), await render(big, 512))
  const images = []
  for (const size of SIZES) images.push({ size, png: await render(size <= 24 ? small : big, size) })
  writeFileSync(join(build, 'icon.ico'), ico(images))
  console.log('build/icon.png and build/icon.ico written:', SIZES.join(', '))
  app.quit()
})
