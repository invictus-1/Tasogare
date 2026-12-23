import { adjustWeekHours, type WeekHours, type WordAddition } from '@shared/insights'
import { isSpace, WORLDS } from '@shared/sky'
import { crossed, milestones, monthStart, peakWindow, period, records, timeline, yearPair } from '@shared/trends'
import { THEMES } from '@shared/themes'
import * as db from './db'
import * as docs from './docs'
import * as insights from './insights'
import { LOW_CONTRAST, SPILL } from './showcase'
import type { StoryCheckTools } from './storyChecks'
import { TO_CHAT } from './testNav'

// Trends, Records, celebrations and the painted scenes, section 70 (TWILIGHT_E2E_ONLY=trends runs it
// alone). The words come from real scans of made-up files, so what is counted, taken back and
// celebrated goes the way it does in use.

const GRID = 'insights.weekHours.v1'
const grid = (): WeekHours | undefined => db.kvGet<WeekHours>(GRID)
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0)
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const WAIT = 'const wait = (ms) => new Promise((r) => setTimeout(r, ms))'

export async function trendsChecks({ check, js, shot, reload, widen }: StoryCheckTools): Promise<void> {
  // ——— The arithmetic ———
  const days = (o: Record<string, number>): { day: string; words: number }[] => Object.entries(o).map(([day, words]) => ({ day, words }))
  const week = timeline(days({ '2026-03-01': 10, '2026-03-07': 20, '2026-03-08': 30, '2026-03-14': 40 }), '2026-03-14', 7, '2026-03-01')
  const early = timeline(days({ '2026-03-12': 10, '2026-03-14': 20 }), '2026-03-14', 7, '2026-03-12')
  check(
    'trends: a week is seven days over a clock change, set against the seven before only when all of them were tracked',
    week.points.length === 7 && week.total === 70 && week.active === 2 && week.rate === 10 && week.prior === 30 && early.points.length === 3 && early.rate === 10 && early.prior === null && period(days({ '2026-03-12': 10 }), '2026-03-14', 7, '2026-03-12').prior === null,
    { week, early }
  )
  const leap = days({ '2022-12-31': 1, '2023-02-28': 5, '2023-03-01': 7, '2024-02-29': 3 })
  const pair = yearPair(leap, '2024-02-29', '2022-12-31')
  check(
    'trends: the year so far is set against the last one up to the same date, 29 February against the 28th, and only if that year was tracked from its first day',
    pair.current === 3 && pair.previous === 5 && pair.priorEnd === '2023-02-28' && yearPair(leap, '2024-02-29', '2023-01-02').previous === null && monthStart('2024-12-31', 1) === '2025-01-01',
    pair
  )
  const best = records(days({ '2025-12-29': 5, '2025-12-31': 5, '2026-01-01': 5, '2026-01-02': 1, '2026-03-08': 9, '2026-03-09': 9 }))
  check(
    'records: weeks begin on Monday and run over New Year, the earliest of two equal ones is kept, and a streak ends on its last day',
    best[0].key === '2026-03-08' && best[1].key === '2025-12-29' && best[1].value === 16 && best[2].key === '2026-03' && best[3].key === '2026 Q1' && best[4].value === 24 && best[5].key === '2026-01-02' && best[5].value === 3,
    best
  )
  const late = Array<number>(24).fill(0)
  late[23] = late[0] = late[1] = 5
  late[12] = 14
  check('trends: the busiest three hours may run past midnight', peakWindow(late).hour === 23 && peakWindow(late).words === 15)
  check(
    'milestones: each is passed once, the total before the day, and the next one is always ahead',
    crossed(240, 260, 700, 720) === `${(250).toLocaleString()} words today` && /^1.?000 words since/.test(crossed(240, 260, 995, 1015) ?? '') && crossed(300, 300, 5000, 5000) === null && crossed(300, 200, 5000, 4000) === null &&
      [0, 999, 1000, 99_999, 999_999, 1_000_000, 1_250_000].every((n) => milestones(n).last <= n && milestones(n).next > n)
  )

  // ——— The weekday and hour of what is counted, and taking it back ———
  await reload()
  await insights.scan()
  const doc = await docs.createDoc(`Trends ${Date.now()}`)
  await docs.writeDoc(doc.path, 'lamp '.repeat(10))
  await insights.scan()
  const before = { grid: grid(), hours: [...insights.summary().hours], today: insights.summary().today }
  await docs.writeDoc(doc.path, 'lamp '.repeat(310))
  const at = new Date()
  await insights.scan()
  const slot = at.getDay() * 24 + at.getHours()
  // An hour that turns in the middle of the check is the next one's.
  const turned = new Date().getHours() !== at.getHours()
  check(
    'the words found are counted to their weekday and hour',
    turned || (grid()!.cells.length === 168 && grid()!.cells[slot] === before.grid!.cells[slot] + 300 && sum(grid()!.cells) === sum(before.grid!.cells) + 300 && /^\d{4}-\d\d-\d\d$/.test(grid()!.since)),
    { slot, was: before.grid?.cells[slot], now: grid()?.cells[slot] }
  )
  await insights.scan()
  check('an unchanged file scanned again adds nothing', insights.summary().today === before.today + 300, insights.summary().today)
  const held = JSON.stringify([grid(), insights.summary().hours, insights.summary().today])
  await docs.writeDoc(doc.path, 'lamp '.repeat(6310))
  await insights.scan()
  const big = insights.summary().additions[0]
  const added = JSON.stringify([grid(), insights.summary().hours, insights.summary().today])
  insights.removeAddition(big.id)
  const off = JSON.stringify([grid(), insights.summary().hours, insights.summary().today])
  insights.restoreAddition(big.id)
  const back = JSON.stringify([grid(), insights.summary().hours, insights.summary().today])
  insights.removeAddition(big.id)
  check('taking a large addition back, and putting it back, leaves every count exactly as it was', big.words === 6000 && big.hourSlot !== undefined && off === held && back === added, { words: big.words, slot: big.hourSlot })
  // One listed before 3.1 (no slot), and one made in another time zone on New Year's Eve: its own day, hour and year count, not what this PC's clock makes of the moment.
  const listed = db.kvGet<WordAddition[]>('insights.additions') ?? []
  const moment = Date.UTC(2021, 0, 1, 12)
  const away: WordAddition = { id: 'away-1', path: 'Away.md', words: 9000, day: '2020-12-31', at: moment, hourSlot: 4 * 24 + 22 }
  const old: WordAddition = { id: 'old-1', path: 'Old.md', words: 8000, day: '2020-06-01', at: new Date(2020, 5, 1, 9).getTime() }
  db.handle().prepare("INSERT OR REPLACE INTO writing_days (day, written, removed) VALUES ('2020-12-31', 9100, 0), ('2020-06-01', 8100, 0)").run()
  const hours0 = db.kvGet<number[]>('insights.hours')!
  db.kvSet('insights.hours', hours0.map((v, i) => v + (i === 22 ? 9000 : i === 9 ? 8000 : 0)))
  db.kvSet('insights.hours.2020', Array.from({ length: 24 }, (_, i) => (i === 22 ? 9000 : i === 9 ? 8000 : 0)))
  db.kvSet(GRID, adjustWeekHours(grid(), '2020-12-31', away.hourSlot!, 9000))
  db.kvSet('insights.additions', [...listed, away, old])
  const gridWith = sum(grid()!.cells)
  insights.removeAddition('away-1')
  const gridAway = sum(grid()!.cells)
  insights.removeAddition('old-1')
  const left = insights.summary().days.filter((d) => d.day.startsWith('2020')).map((d) => `${d.day} ${d.words}`)
  check(
    'an addition from another time zone is taken off its own day, hour and year, and one from before 3.1 leaves the weekday grid alone',
    left.join() === '2020-06-01 100,2020-12-31 100' && gridWith - gridAway === 9000 && sum(grid()!.cells) === gridAway && db.kvGet<number[]>('insights.hours')!.join() === hours0.join() && sum(db.kvGet<number[]>('insights.hours.2020')!) === 0,
    { left, gridWith, gridAway, now: sum(grid()!.cells) }
  )
  db.handle().prepare("DELETE FROM writing_days WHERE day LIKE '2020-%'").run()
  db.kvDelete('insights.hours.2020')
  // Rows taken out by hand: this has the totals counted again.
  await insights.setCharacters(insights.getCharacters())

  // ——— Celebrations ———
  // Words enough to pass the next milestone of them all, whatever the run has written so far.
  const ahead = async (): Promise<number> => {
    await docs.writeDoc(doc.path, (await docs.readDoc(doc.path)).text + '\nlamp' + ' lamp'.repeat(milestones(insights.summary().written).next - insights.summary().written + 4))
    const mark = milestones(insights.summary().written).next
    await insights.scan()
    return mark
  }
  const notice = (): Promise<{ text: string; shapes: number } | null> =>
    js(`(async () => { ${WAIT}; for (let end = Date.now() + 2500; Date.now() < end && !document.querySelector('.ag-celebrate'); ) await wait(25); const n = document.querySelector('.ag-celebrate'); return n && { text: n.textContent, shapes: n.querySelectorAll('svg').length } })()`)
  const gone = (): Promise<void> => js(`(async () => { ${WAIT}; for (let end = Date.now() + 5000; Date.now() < end && document.querySelector('.ag-celebrate'); ) await wait(50) })()`)
  await reload()
  const onOpening = await js<boolean>(`(async () => { ${WAIT}; await wait(1500); return !!document.querySelector('.ag-celebrate') })()`)
  const mark = await ahead()
  const first = await notice()
  await shot('e2e-celebration.png')
  await gone()
  check('a milestone passed while writing is celebrated once, and nothing is on opening', !onOpening && first?.text === `${mark.toLocaleString()} words since tracking began` && first.shapes === 24, { onOpening, first, mark })
  // In a big enough step the addition is listed: off and on again must not celebrate it twice.
  const listedNow = insights.summary().additions[0]
  let again: unknown = null
  if (listedNow && listedNow.path === doc.path && listedNow.words !== 6000) {
    await js(`window.twilight.removeWordAddition(${JSON.stringify(listedNow.id)})`)
    await pause(400)
    await js(`window.twilight.restoreWordAddition(${JSON.stringify(listedNow.id)})`)
    again = await notice()
  }
  check('taking an addition off and putting it back celebrates nothing twice', again === null, again)
  await js(`localStorage.setItem('twilight.motion', 'off')`)
  await reload()
  await ahead()
  const still = await notice()
  await gone()
  await js(`localStorage.removeItem('twilight.motion'); localStorage.setItem('twilight.extras', JSON.stringify({ writingGlow: false }))`)
  await reload()
  await ahead()
  const none = await notice()
  await js(`localStorage.removeItem('twilight.extras')`)
  await reload()
  check('with motion off the notice comes without its shapes, and with milestones off there is none', !!still && still.shapes === 0 && none === null, { still, none })

  // ——— The pages ———
  const open = (name: string): string => `document.querySelector('[data-mode="insights"]').click()
    for (let end = Date.now() + 4000; Date.now() < end && !document.querySelector('.insights-nav-item'); ) await wait(25)
    ;[...document.querySelectorAll('.insights-nav-item')].find((b) => b.textContent.trim() === '${name}')?.click()
    await wait(500)`
  const asNow = insights.summary()
  const pages = await js<{ words: string; spans: string; points: string; line: boolean; clock: string; cell: string; stops: number; moved: string; today: string; records: string[]; next: string; preview: string; after: number }>(`(async () => {
    ${WAIT}
    const out = {}
    ${open('Trends')}
    out.words = document.querySelector('.ag-highlights strong').textContent
    const range = [...document.querySelector('.ag-switch').querySelectorAll('button')]
    out.spans = range.map((b) => b.textContent).join()
    range[0].click(); await wait(100)
    out.points = document.querySelectorAll('.ag-highlights strong')[2].textContent
    out.line = !!document.querySelector('.ag-plot path') || !!document.querySelector('.ag-growth .ag-note')
    out.clock = document.querySelector('.ag-clock .ag-note').textContent
    const cells = document.querySelectorAll('.ag-matrix button')
    cells[${slot}].focus(); await wait(60)
    out.cell = cells[${slot}].getAttribute('aria-label')
    out.stops = [...cells].filter((c) => c.tabIndex === 0).length
    const key = ${slot} % 24 === 23 ? 'ArrowLeft' : 'ArrowRight'
    cells[${slot}].dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })); await wait(60)
    out.moved = String([...cells].indexOf(document.activeElement) - ${slot})
    out.today = document.querySelector('.ag-calendar [aria-current] b').textContent
    ${open('Records')}
    out.records = [...document.querySelectorAll('.ag-trophies strong')].map((e) => e.textContent)
    out.next = document.querySelector('.ag-achievement h3').textContent
    ;[...document.querySelectorAll('.ins-head button')].find((b) => b.textContent === 'Preview celebration').click(); await wait(80)
    out.preview = document.querySelector('.ag-celebrate strong')?.textContent ?? ''
    out.after = (await window.twilight.getInsights()).written
    return out
  })()`)
  const n = (x: number): string => x.toLocaleString()
  check(
    'Trends shows the range you pick, the clock, the weekday grid with one stop for Tab, and the month',
    pages.spans === '7d,30d,90d,365d' && pages.words === n(timeline(asNow.days, asNow.last14.at(-1)!.day, 30, asNow.trackingSince).total) && /^1 \/ \d$/.test(pages.points) && pages.line && / words$/.test(pages.clock) && pages.cell.endsWith(`${n(asNow.weekHours!.cells[slot])} words`) && pages.stops === 1 && Math.abs(Number(pages.moved)) === 1 && pages.today === n(asNow.today),
    pages
  )
  check(
    'Records shows the bests and the next milestone, and a preview writes nothing',
    pages.records.length === 6 && pages.records[0] === n(Math.max(...asNow.days.map((d) => d.words))) && pages.next.includes(n(milestones(asNow.written).next)) && pages.preview === 'Milestone preview' && pages.after === asNow.written,
    pages
  )
  await shot('e2e-records.png')
  // Counts from before 3.1 have no weekday grid: the page says so and shows the rest.
  const kept = grid()!
  db.kvDelete(GRID)
  await insights.setCharacters(insights.getCharacters())
  await reload()
  const without = await js<string>(`(async () => { ${WAIT}; ${open('Trends')}; return document.querySelector('.ag-matrix') ? 'grid' : document.querySelector('.ag-pair').textContent })()`)
  db.kvSet(GRID, kept)
  await insights.setCharacters(insights.getCharacters())
  check('without a weekday grid yet, Trends says when it starts', /starts with the next words/.test(without) && insights.summary().weekHours!.cells.join() === kept.cells.join(), without)
  // In every theme, what is written on the new pages reads, and nothing is cut off in a small window.
  await reload()
  // Colours fade from one theme to the next, and one read half way is neither's.
  await js(`(() => { const s = document.createElement('style'); s.id = 'e2e-still'; s.textContent = '*, ::before, ::after { transition: none !important }'; document.head.append(s) })()`)
  const faint: string[] = []
  const spills: string[] = []
  for (const page of ['Dashboard', 'Heatmap', 'Trends', 'Records']) {
    await js(`(async () => { ${WAIT}; ${open(page)} })()`)
    for (const t of THEMES) {
      await js(`(async () => { ${WAIT}; ${t.id === 'twilight' ? 'delete document.documentElement.dataset.theme' : `document.documentElement.dataset.theme = '${t.id}'`}; await wait(60) })()`)
      // Rescan now is painted with a gradient, which has no one colour to measure: its two ends are.
      const ends = `(() => { const b = document.querySelector('.rescan-btn'); return ['--iris', '--dusk'].flatMap((c) => { b.style.cssText = 'opacity: 1; background: var(' + c + ')'; const low = ${LOW_CONTRAST}.filter((x) => x.includes('rescan-btn')); b.style.cssText = ''; return low.map((x) => x + ' on ' + c) }) })()`
      faint.push(...[...(await js<string[]>(LOW_CONTRAST)).filter((x) => !x.includes('rescan-btn')), ...(page === 'Dashboard' ? await js<string[]>(ends) : [])].map((x) => `${t.id} ${page}: ${x}`))
    }
    await js(`delete document.documentElement.dataset.theme`)
    await widen(760)
    spills.push(...(await js<{ el: string; why: string }[]>(SPILL)).map((x) => `${page}: ${x.el} ${x.why}`))
    await widen()
  }
  check('the Writer insights pages read at 4.5:1 or better in every theme', faint.length === 0, [...new Set(faint)].slice(0, 25))
  check('the Writer insights pages fit a small window', spills.length === 0, spills.slice(0, 10))

  // ——— The painted scenes ———
  const store = (extras: object, egg = ''): Promise<unknown> => js(`localStorage.setItem('twilight.extras', ${JSON.stringify(JSON.stringify(extras))}); ${egg ? `localStorage.setItem('twilight.e2eEgg', '${egg}')` : `localStorage.removeItem('twilight.e2eEgg')`}`)
  const drawn: Record<string, unknown> = {}
  const acts: Record<string, string> = {}
  for (const [i, world] of WORLDS.entries()) {
    const egg = (['pumpkin', 'platypus-trot', 'platypus'] as const)[i % 3]
    await store({ horizon: world, easterEggs: true }, egg)
    await reload()
    const seen = await js<{ ok: boolean; act: string; art: boolean }>(`(async () => {
      ${WAIT}
      ${TO_CHAT}
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true }))
      for (let end = Date.now() + 5000; Date.now() < end && !document.querySelector('.empty .ag-world'); ) await wait(50)
      const sky = document.querySelector('.empty .empty-sky')
      const whole = getComputedStyle(sky?.querySelector('.ag-world') ?? document.body, '::after')
      // The picture's full width, not a close crop (3.1.2), with its own top edge filling the rest.
      const art = whole.backgroundImage.includes('${world === 'marina' ? 'marina-open' : world}') && whole.backgroundSize.split(',').pop().trim() === '100% auto' && getComputedStyle(sky.querySelector('.ag-world'), '::before').backgroundImage.includes('${world === 'marina' ? 'marina-open' : world}')
      for (let end = Date.now() + 6000; Date.now() < end && !document.querySelector('.empty :is(.ag-act, .act-peek[data-placed])'); ) await wait(30)
      const act = document.querySelector('.empty :is(.ag-act, .act-peek)')
      return { ok: sky?.dataset.horizon === '${world}' && sky.querySelectorAll('.ag-ship').length === ${isSpace(world) || world === 'tomorrow' ? 3 : 0}, act: act ? act.className + ' ' + act.querySelectorAll('.cast').length : 'none', art }
    })()`)
    drawn[world] = seen
    acts[world] = seen.act
  }
  check('each painted scene is drawn on an empty chat with its own picture', Object.values(drawn).every((d) => (d as { ok: boolean; art: boolean }).ok && (d as { art: boolean }).art), drawn)
  check('the pumpkin and the platypus act together on them, and the platypus peeks', WORLDS.every((w, i) => (i % 3 === 2 ? /act-peek/ : /ag-act.* 2$/).test(acts[w])), acts)
  await shot('e2e-painted-scene.png')
  // Settings → Appearance → Preview scenes: nothing is kept until it is chosen, and 3.0.2 gets a scene it knows.
  await store({ horizon: 'ocean' })
  await reload()
  const studio = await js<{ theme: string; acts: boolean; before: string; saved: string; shut: boolean }>(`(async () => {
    ${WAIT}
    document.querySelector('.rail [data-rail="settings"]').click()
    for (let end = Date.now() + 4000; Date.now() < end && !document.querySelector('.settings-nav'); ) await wait(25)
    ;[...document.querySelectorAll('.settings-nav button')].find((b) => b.textContent === 'Appearance')?.click()
    for (let end = Date.now() + 4000; Date.now() < end && !document.querySelector('.ag-studio'); ) await wait(25)
    const box = document.querySelector('.ag-studio')
    const press = (name) => [...box.querySelectorAll('button')].find((b) => b.textContent === name).click()
    press('Preview scenes'); await wait(200)
    for (let end = Date.now() + 4000; Date.now() < end && !(box.querySelector('dialog').open && box.querySelector('select')); ) await wait(25)
    const pick = box.querySelector('select')
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(pick, 'rings')
    pick.dispatchEvent(new Event('change', { bubbles: true })); await wait(400)
    // On a busy PC all of this takes longer than it does by itself.
    for (let end = Date.now() + 4000; Date.now() < end && !(box.querySelector('.ag-world')?.dataset.world === 'rings' && box.querySelector('.ag-act')); ) await wait(25)
    const out = { theme: box.querySelector('.ag-world')?.dataset.world ?? '', acts: !!box.querySelector('.ag-act'), before: JSON.parse(localStorage.getItem('twilight.extras')).horizon }
    press('Use this scene'); await wait(100)
    for (let end = Date.now() + 4000; Date.now() < end && !(!box.querySelector('dialog').open && !box.querySelector('.empty-sky')); ) await wait(25)
    out.saved = localStorage.getItem('twilight.extras')
    out.shut = !box.querySelector('dialog').open && !box.querySelector('.empty-sky')
    return out
  })()`)
  // The two style switches apply immediately even if the preview itself isn't saved.
  const styles = await js<boolean>(`(async () => {
    ${WAIT}
    const box = document.querySelector('.ag-studio')
    const press = name => [...box.querySelectorAll('button')].find(b => b.textContent === name).click()
    press('Preview scenes')
    await wait(100)
    for (let end = Date.now() + 4000; Date.now() < end && !(box.querySelector('dialog .astra-controls input')); ) await wait(25)
    const toggle = box.querySelector('dialog .astra-controls input')
    toggle.click()
    await wait(120)
    for (let end = Date.now() + 4000; Date.now() < end && !(box.querySelector('.ag-stage canvas[data-pixel][data-cabin]')); ) await wait(25)
    const canvas = box.querySelector('.ag-stage canvas[data-pixel][data-cabin]')
    if (!canvas) return false
    press('Pause background')
    for (let end = Date.now() + 4000; Date.now() < end && !([...box.querySelectorAll('button')].some((b) => b.textContent === 'Resume background')); ) await wait(25)
    await wait(80)
    const frame = canvas.toDataURL()
    await wait(200)
    const paused = frame === canvas.toDataURL() && JSON.parse(localStorage.getItem('twilight.extras')).skyPaused && box.querySelector('.ag-stage .empty-sky').dataset.horizon === 'rings'
    press('Resume background')
    await wait(80)
    for (let end = Date.now() + 4000; Date.now() < end && !(!JSON.parse(localStorage.getItem('twilight.extras')).skyPaused); ) await wait(25)
    toggle.click()
    press('Close')
    await wait(100)
    for (let end = Date.now() + 4000; Date.now() < end && !(!box.querySelector('.empty-sky')); ) await wait(25)
    const kept = JSON.parse(localStorage.getItem('twilight.extras'))
    return paused && !kept.pixelArt && !kept.skyPaused && kept.world === 'rings' && !box.querySelector('.empty-sky')
  })()`)
  check('Pixel art and background pause keep the chosen scene', styles, styles)
  await shot('e2e-scene-preview.png')
  const saved = JSON.parse(studio.saved) as { horizon: string; world: string }
  check('a scene is previewed with its visitors and kept only when chosen', studio.theme === 'rings' && studio.acts && studio.before === 'ocean' && studio.shut, studio)
  const horizonNow = async (): Promise<string> => {
    await reload()
    return js(`(async () => { ${WAIT}; ${TO_CHAT}; window.dispatchEvent(new KeyboardEvent('keydown', { key: 'n', ctrlKey: true, bubbles: true })); for (let end = Date.now() + 5000; Date.now() < end && !document.querySelector('.empty .empty-sky'); ) await wait(50); return document.querySelector('.empty .empty-sky')?.dataset.horizon ?? '' })()`)
  }
  const kept31 = await horizonNow()
  await store({ ...saved, horizon: 'dunes' })
  const since302 = await horizonNow()
  check('an older version reads a painted scene as the grid, it is still there after, and one chosen in the older version counts', saved.horizon === 'grid' && saved.world === 'rings' && kept31 === 'rings' && since302 === 'dunes', { saved, kept31, since302 })
  // In pixel art a theme from before 3.1 has a picture of its own, until a scene is chosen by hand.
  const pixelSky = async (extras: object): Promise<string> => {
    await store({ pixelArt: true, ...extras })
    await horizonNow()
    return js<string>(`(() => { const s = document.querySelector('.empty .empty-sky'); return (s?.querySelector('.ag-world')?.dataset.world ?? '') + ' ' + !!s?.querySelector('canvas[data-pixel]') })()`)
  }
  const palette = await pixelSky({})
  const chosen = await pixelSky({ horizon: 'grid', world: 'railway' })
  const plain = await pixelSky({ horizon: 'grid', picked: true })
  check('pixel art shows a theme from before 3.1 its own picture, and a scene chosen by hand stays', /^(twilight) true$/.test(palette) && chosen === 'railway true' && plain === 'grid true', { palette, chosen, plain })
  // 3.1.1: a painted theme shows its own scene in the sky, unless that switch is off; the two themes taken out give way.
  const themeWas = await js<string | null>(`localStorage.getItem('twilight.theme')`)
  await js(`localStorage.setItem('twilight.theme', 'tomorrow')`)
  await store({ horizon: 'cyberpunk' })
  const followed = await horizonNow()
  await shot('e2e-theme-scene.png')
  await store({ horizon: 'cyberpunk', themeScene: false })
  const own = await horizonNow()
  await js(`localStorage.setItem('twilight.theme', 'twilight')`)
  await store({ horizon: 'cyberpunk' })
  const legacy = await horizonNow()
  check("a painted theme's own scene is in the sky, and with the switch off the one you chose", followed === 'tomorrow' && own === 'cyberpunk' && legacy === 'cyberpunk', { followed, own, legacy })
  await js(`localStorage.setItem('twilight.theme', 'orbit')`)
  await store({ horizon: 'grid', world: 'lanterns', themeScene: false })
  const retiredScene = await horizonNow()
  const goneTheme = await js<string>(`document.documentElement.dataset.theme ?? 'twilight'`)
  check('Earthrise and Lantern festival, taken out, give way to Ring system and Floating gate', goneTheme === 'rings' && retiredScene === 'shrine', { goneTheme, retiredScene })
  await js(`${themeWas === null ? `localStorage.removeItem('twilight.theme')` : `localStorage.setItem('twilight.theme', ${JSON.stringify(themeWas)})`}; localStorage.removeItem('twilight.extras'); localStorage.removeItem('twilight.e2eEgg')`)
  await reload()
}
