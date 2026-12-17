import type { BrowserWindow } from 'electron'
import { app } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WORLDS } from '@shared/sky'

// TWILIGHT_ACTS=<dir>: plays every visitor's act on an empty chat and saves frames of each at a few
// moments, for looking at them (the acts are drawn and timed in SkyActs and acts.css). A throwaway
// profile, like the other test runs; nothing touches real data.

const ACTS: [string, string, number][] = [
  ['platypus-trot', 'city', 16_000],
  ['ufo', 'city', 15_000],
  ['whale', 'city', 20_000],
  ['pumpkin', 'city', 17_000],
  ['platypus-trot', 'cyberpunk', 18_000],
  ['ufo', 'cyberpunk', 13_000],
  ['whale', 'cyberpunk', 18_000],
  ['pumpkin', 'cyberpunk', 19_000],
  ['platypus-trot', 'dunes', 14_000],
  ['ufo', 'dunes', 14_000],
  ['whale', 'dunes', 12_000],
  ['pumpkin', 'dunes', 17_000],
  ['platypus-trot', 'ocean', 14_000],
  ['ufo', 'ocean', 14_000],
  ['whale', 'ocean', 12_000],
  ['pumpkin', 'ocean', 17_000],
  ['pumpkin', 'grid', 15_000],
  ['pumpkin', 'mountains', 13_000],
  ['platypus-trot', 'mountains', 15_000],
  ['platypus', 'city', 4_200],
  ['platypus', 'ocean', 4_200],
  ['platypus', 'mountains', 4_200],
  ['platypus', 'dunes', 4_200],
  ['platypus', 'grid', 4_200],
  ['platypus', 'cyberpunk', 4_200],
  ['comet', 'grid', 6_000],
  // On the painted scenes the two of them have one act together, with one of two props a visit.
  ...WORLDS.flatMap((w): [string, string, number][] => [['pumpkin', w, 16_000], ['platypus-trot', w, 18_000]])
]
// When each act is caught: early, the middle, late (or the fractions in TWILIGHT_ACTS_AT).
const MOMENTS = process.env.TWILIGHT_ACTS_AT ? process.env.TWILIGHT_ACTS_AT.split(",").map(Number) : [0.3, 0.5, 0.72]

export function runActShots(win: BrowserWindow, outDir: string): void {
  mkdirSync(outDir, { recursive: true })
  // TWILIGHT_ACTS_SIZE (like 2560x1400) looks at a larger window; TWILIGHT_ACTS_THEME and
  // TWILIGHT_ACTS_SKY (dawn, day, dusk, night) look at the acts in another theme or hour.
  const [w, h] = (process.env.TWILIGHT_ACTS_SIZE ?? '1600x900').split('x').map(Number)
  win.setContentSize(w, h)
  // Your own mouse passing over the window would clear the sky and restart an act mid-capture.
  win.setIgnoreMouseEvents(true)
  const only = process.env.TWILIGHT_ACTS_ONLY?.split(',')
  win.webContents.once('did-finish-load', async () => {
    const js = <T,>(code: string): Promise<T> => win.webContents.executeJavaScript(code)
    const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
    // TWILIGHT_ACTS_SCENES: no visitors, just each scene under the sky at each hour, one picture
    // apiece (all of them, or the ones listed like "cyberpunk,space"; hours from TWILIGHT_ACTS_SKY,
    // which may list several here; TWILIGHT_ACTS_EXTRAS is more Extras as JSON, like {"moonPhase":true}).
    const scenes = process.env.TWILIGHT_ACTS_SCENES
    if (scenes) {
      const which = scenes === '1' ? ['grid', 'ocean', 'mountains', 'city', 'dunes', 'cyberpunk', 'space', ...WORLDS] : scenes.split(',')
      for (const horizon of which) {
        for (const sky of (process.env.TWILIGHT_ACTS_SKY ?? 'dawn,day,dusk,night').split(',')) {
          await js(`localStorage.setItem('twilight.extras', JSON.stringify({ ...JSON.parse(localStorage.getItem('twilight.extras') || '{}'), horizon: '${horizon}', easterEggs: false, sky: '${sky}', ...${process.env.TWILIGHT_ACTS_EXTRAS ?? '{}'} })); ${process.env.TWILIGHT_ACTS_THEME ? `localStorage.setItem('twilight.theme', '${process.env.TWILIGHT_ACTS_THEME}'); ` : ''}localStorage.removeItem('twilight.e2eEgg'); localStorage.setItem('twilight.e2eWeather', '${process.env.TWILIGHT_ACTS_WEATHER ?? ''}')`)
          win.webContents.reload()
          await new Promise((r) => win.webContents.once('did-finish-load', () => r(null)))
          // The heavy scenery is drawn in an idle moment after the page opens.
          await wait(Number(process.env.TWILIGHT_ACTS_WAIT ?? 1800))
          if (process.env.TWILIGHT_ACTS_PROBE) writeFileSync(join(outDir, `${horizon}-${sky}-probe.json`), JSON.stringify(await js(process.env.TWILIGHT_ACTS_PROBE).catch((err: Error) => err.message), null, 1))
          try {
            writeFileSync(join(outDir, `${horizon}-${sky}.png`), (await win.webContents.capturePage()).toPNG())
          } catch {
            // A refused capture is skipped.
          }
        }
      }
      return app.quit()
    }
    for (const [egg, horizon, ms] of ACTS) {
      if (only && !only.includes(`${egg}:${horizon}`)) continue
      await js(`localStorage.setItem('twilight.extras', JSON.stringify({ ...JSON.parse(localStorage.getItem('twilight.extras') || '{}'), horizon: '${horizon}', easterEggs: true, sky: '${process.env.TWILIGHT_ACTS_SKY ?? 'dusk'}' })); ${process.env.TWILIGHT_ACTS_THEME ? `localStorage.setItem('twilight.theme', '${process.env.TWILIGHT_ACTS_THEME}'); ` : ''}localStorage.setItem('twilight.e2eEgg', '${egg}'); localStorage.setItem('twilight.e2eWeather', '${process.env.TWILIGHT_ACTS_WEATHER ?? ''}')`)
      win.webContents.reload()
      await new Promise((r) => win.webContents.once('did-finish-load', () => r(null)))
      // The visitor comes after the quiet spell (1.2 s in test runs); then each moment in turn.
      await js(`(async () => { for (let end = Date.now() + 8000; Date.now() < end && !document.querySelector('.act, .sky-egg'); ) await new Promise((r) => setTimeout(r, 25)) })()`)
      const began = Date.now()
      // TWILIGHT_ACTS_PROBE: an expression run in the page a moment in, its result saved beside the pictures.
      if (process.env.TWILIGHT_ACTS_PROBE) {
        await wait(800)
        writeFileSync(join(outDir, `${egg}-${horizon}-probe.json`), JSON.stringify(await js(process.env.TWILIGHT_ACTS_PROBE).catch((err: Error) => err.message), null, 1))
      }
      for (const at of MOMENTS) {
        await wait(Math.max(0, ms * at - (Date.now() - began)))
        try {
          writeFileSync(join(outDir, `${egg}-${horizon}-${Math.round(at * 100)}.png`), (await win.webContents.capturePage()).toPNG())
        } catch {
          // A refused capture is skipped.
        }
      }
    }
    app.quit()
  })
}
