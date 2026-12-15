// Renders the installer's artwork as 24-bit BMPs (the only format NSIS takes): the welcome/finish
// side panel (164×314) and the page header (150×57), both with the app icon, the Moon quill, drawn
// from build/icon.svg. Run: npx electron scripts/make-installer-art.cjs
const { app, BrowserWindow } = require('electron')
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')

const NIGHT = '#0b0d1c'
const SURFACE = '#111430'

/** The icon at a place and size, inside another picture. */
const drawing = readFileSync(join(__dirname, '..', 'build', 'icon.svg'), 'utf8').replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
const icon = (x, y, size) => `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 64 64">${drawing}</svg>`

const sidebar = `
<svg xmlns="http://www.w3.org/2000/svg" width="164" height="314" viewBox="0 0 164 314">
  <rect width="164" height="314" fill="${NIGHT}"/>
  ${icon(30, 96, 104)}
  <text x="16" y="282" font-family="Yu Mincho, Segoe UI, serif" font-weight="600" font-size="30" fill="#eceefe" letter-spacing="2">黄昏</text>
  <text x="17" y="300" font-family="Segoe UI, sans-serif" font-size="10.5" fill="#a6abd8">Models, agents and writing.</text>
</svg>`

const header = `
<svg xmlns="http://www.w3.org/2000/svg" width="150" height="57" viewBox="0 0 150 57">
  <rect width="150" height="57" fill="${SURFACE}"/>
  ${icon(100, 8, 41)}
  <text x="10" y="34" font-family="Yu Mincho, Segoe UI, serif" font-weight="600" font-size="17" fill="#eceefe" letter-spacing="1">黄昏</text>
</svg>`

/** A 24-bit, bottom-up BMP from a captured image (Electron gives BGRA bytes). */
function toBmp(image) {
  const { width, height } = image.getSize()
  const bgra = image.toBitmap()
  const rowSize = Math.ceil((width * 3) / 4) * 4
  const data = Buffer.alloc(rowSize * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const src = (y * width + x) * 4
      const dst = (height - 1 - y) * rowSize + x * 3
      data[dst] = bgra[src]
      data[dst + 1] = bgra[src + 1]
      data[dst + 2] = bgra[src + 2]
    }
  }
  const head = Buffer.alloc(54)
  head.write('BM', 0)
  head.writeUInt32LE(54 + data.length, 2)
  head.writeUInt32LE(54, 10)
  head.writeUInt32LE(40, 14)
  head.writeInt32LE(width, 18)
  head.writeInt32LE(height, 22)
  head.writeUInt16LE(1, 26)
  head.writeUInt16LE(24, 28)
  head.writeUInt32LE(data.length, 34)
  head.writeInt32LE(2835, 38)
  head.writeInt32LE(2835, 42)
  return Buffer.concat([head, data])
}

// Both images render on one page and are captured by region: a second offscreen window fails to
// load in some setups.
app.disableHardwareAcceleration()
app.whenReady().then(async () => {
  try {
    const out = join(__dirname, '..', 'build')
    mkdirSync(out, { recursive: true })
    const win = new BrowserWindow({ width: 360, height: 340, show: false, frame: false, useContentSize: true, webPreferences: { offscreen: true } })
    const html =
      `<html><body style="margin:0;overflow:hidden;background:${NIGHT}">` +
      `<div style="position:absolute;left:0;top:0">${sidebar}</div>` +
      `<div style="position:absolute;left:180px;top:0">${header}</div></body></html>`
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    await new Promise((r) => setTimeout(r, 400))
    const side = (await win.webContents.capturePage({ x: 0, y: 0, width: 164, height: 314 })).resize({ width: 164, height: 314 })
    const head = (await win.webContents.capturePage({ x: 180, y: 0, width: 150, height: 57 })).resize({ width: 150, height: 57 })
    writeFileSync(join(out, 'installerSidebar.bmp'), toBmp(side))
    writeFileSync(join(out, 'installerSidebar.preview.png'), side.toPNG())
    writeFileSync(join(out, 'installerHeader.bmp'), toBmp(head))
    writeFileSync(join(out, 'installerHeader.preview.png'), head.toPNG())
    console.log('installer art written', side.getSize(), head.getSize())
  } catch (err) {
    console.error('FAILED', err)
  }
  app.quit()
})
