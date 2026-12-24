import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { THEMES } from '@shared/themes'
import * as code from './code/agent'
import { LOW_CONTRAST } from './showcase'
import type { StoryCheckTools } from './storyChecks'

// The start page, section 71 (TWILIGHT_E2E_ONLY=start runs it alone): what Tasogare opens with, the
// places to go from there, and the way back to it. Test runs begin in the last chat otherwise.

const HELP = `const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (test) => { for (let end = Date.now() + 4000; Date.now() < end && !test(); ) await wait(25); return !!test() }
  const place = (id) => document.querySelector('.start-place[data-place="' + id + '"]')
  const note = (id) => place(id)?.querySelector('small')?.textContent ?? ''
  const home = async () => { document.querySelector('.rail-home')?.click(); await until(() => document.querySelector('.start-page')); await wait(150) }
  const chats = async () => (await window.twilight.listConversations()).length;`

export async function startChecks({ check, js, shot, reload, widen, outDir }: StoryCheckTools): Promise<void> {
  const made: string[] = []
  for (const [folder, title, story] of [['start-code', 'Count the lamps', false], ['start-story', 'The lamplighter', true]] as const) {
    const dir = join(outDir, folder)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'notes.md'), 'Nine lamps on the bridge.\n')
    const session = (await code.newSession(null, dir, story))!
    code.showcaseSession(session.id, { title, tasks: [], entries: [{ kind: 'user', text: 'Read the notes first.' }] })
    made.push(session.id)
  }
  const start = (value: string): Promise<void> => js(`localStorage.setItem('twilight.startWith', '${value}')`)

  await start('page')
  await reload()
  const first = await js<{ page: boolean; names: string; story: string; code: string; noChat: boolean; box: string; current: boolean; chats: number }>(`(async () => { ${HELP}
    await until(() => document.querySelector('.start-page') && note('story').includes('lamplighter'))
    return { page: !!document.querySelector('main.chat-bare > .start-page'), names: [...document.querySelectorAll('.start-place b')].map((b) => b.textContent).join(), story: note('story'), code: note('code'),
      noChat: !document.querySelector('.msg, .chat-title'), box: getComputedStyle(document.querySelector('.composer-wrap')).visibility, current: !!document.querySelector('.tw-conv[aria-current="true"]'), chats: await chats() } })()`)
  check(
    'start page: Tasogare opens on it with no chat open, and it names the last story and the last coding session',
    first.page && first.names === 'Chat,Story,Code,Writing' && first.story.startsWith('The lamplighter · ') && first.code.startsWith('Count the lamps · ') && first.noChat && first.box === 'hidden' && !first.current,
    first
  )
  // Past the opening fade, so the picture shows the page.
  await new Promise((r) => setTimeout(r, 2500))
  await shot('start-page.png')
  const room = await js<{ below: boolean; clear: boolean }>(`(() => { const cards = document.querySelector('.start-places').getBoundingClientRect(), scene = document.querySelector('.empty').getBoundingClientRect(), main = document.querySelector('main.chat').getBoundingClientRect()
    return { below: cards.top >= scene.bottom, clear: cards.bottom <= main.bottom - 8 } })()`)
  check('start page: the places lie under the scene and cover none of it', room.below && room.clear, room)
  const low = await js<string[]>(`(async () => { ${HELP}
    const was = document.documentElement.dataset.theme; const out = []
    for (const id of ${JSON.stringify(THEMES.map((t) => t.id))}) {
      if (id === 'twilight') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = id
      await wait(60); out.push(...${LOW_CONTRAST}.filter((x) => x.includes('start-')).map((x) => id + ': ' + x))
    }
    if (was) document.documentElement.dataset.theme = was; else delete document.documentElement.dataset.theme
    return out })()`)
  check('start page: the places can be read in every theme', low.length === 0, low.slice(0, 12))
  // The softer look's faint edges and shadows (soft.css) leave a card's own ring alone, in every theme.
  const EACH = `const each = async (look) => { const was = document.documentElement.dataset.theme; const out = []
    for (const id of ${JSON.stringify(THEMES.map((t) => t.id))}) {
      if (id === 'twilight') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = id
      await wait(60); const bad = await look(); if (bad) out.push(id + ': ' + bad)
    }
    if (was) document.documentElement.dataset.theme = was; else delete document.documentElement.dataset.theme
    return out }`
  const ringless = await js<string[]>(`(async () => { ${HELP} ${EACH}
    const card = document.querySelector('.start-place'); const look = () => getComputedStyle(card).boxShadow
    return each(async () => { card.blur(); await wait(20); const plain = look(); card.focus({ focusVisible: true }); await wait(20); const on = look(); card.blur(); return on === plain || !/0px [46]px/.test(on) ? on : '' }) })()`)
  check('start page: a place reached with the keyboard shows its ring in every theme', ringless.length === 0, ringless)

  const going = await js<Record<string, unknown>>(`(async () => { ${HELP}
    const out = {}
    const title = () => document.querySelector('.chat-title')?.textContent ?? ''
    place('story').click(); await until(() => document.querySelector('.story-view') && title().includes('lamplighter'))
    out.story = !!document.querySelector('.story-view') && title().includes('lamplighter')
    await home(); out.back = !!document.querySelector('.start-page')
    place('code').click(); await until(() => document.querySelector('.code-view:not(.story-view)') && title().includes('Count the lamps'))
    out.code = !!document.querySelector('.code-view:not(.story-view)') && title().includes('Count the lamps')
    await home(); place('write').click()
    out.write = await until(() => document.querySelector('.rail-item[data-mode="write"][aria-selected="true"]'))
    // Having gone somewhere, the Chats button shows the bare sky, as before.
    document.querySelector('.rail-item[data-mode="chat"]').click(); await wait(400)
    out.gone = !document.querySelector('.start-page')
    await home(); const before = await chats(); out.none = before === ${first.chats}
    place('chat').click(); out.chat = await until(() => document.querySelector('.composer-wrap') && getComputedStyle(document.querySelector('.composer-wrap')).visibility === 'visible' && document.querySelector('.empty-copy'))
    out.left = !document.querySelector('.start-page'); out.one = (await chats()) - before
    await until(() => !document.querySelector('.chat-arriving'))
    // Opened from Settings too, and never two chats for nothing.
    document.querySelector('[data-rail="settings"]').click(); await until(() => document.querySelector('.settings-nav'))
    await home(); out.fromSettings = !!document.querySelector('.start-page') && !document.querySelector('.settings-nav')
    place('chat').click(); await until(() => !document.querySelector('.start-page')); await wait(200); out.still = (await chats()) - before
    return out })()`)
  check('start page: each place opens what it says, and the sign at the top left comes back to it', !!going.story && !!going.back && !!going.code && !!going.write && !!going.chat && !!going.left && !!going.fromSettings, going)
  check('start page: no chat is made until you choose one, and an untouched one is used again', going.none === true && Number(going.one) <= 1 && going.still === going.one, going)
  check('start page: once you have gone somewhere, the Chat tab shows the sky by itself as before', going.gone === true, going)

  // A chat from the list, and the narrowest window.
  await reload()
  const list = await js<{ open: boolean }>(`(async () => { ${HELP} await until(() => document.querySelector('.start-page')); document.querySelector('.tw-conv')?.click(); return { open: await until(() => document.querySelector('.chat-title') && !document.querySelector('.start-page')) } })()`)
  check('start page: a chat from the list opens over it', list.open, list)
  await js(`(async () => { ${HELP} await home() })()`)
  await widen(760)
  const narrow = await js<{ fits: boolean; places: number; inside: boolean }>(`(async () => { ${HELP} await wait(300)
    const main = document.querySelector('main.chat').getBoundingClientRect(); const all = [...document.querySelectorAll('.start-place')].map((p) => p.getBoundingClientRect()); const head = document.querySelector('.chat-head').getBoundingClientRect()
    return { fits: document.documentElement.scrollWidth <= innerWidth, places: all.length, inside: all.every((r) => r.left >= main.left && r.right <= main.right && r.bottom <= main.bottom - 8 && r.top >= main.top + main.height * 0.6) && document.querySelector('.empty-title').getBoundingClientRect().top >= head.bottom } })()`)
  check('start page: everything fits in a narrow window', narrow.fits && narrow.places === 4 && narrow.inside, narrow)
  await shot('start-page-narrow.png')
  await widen()

  // The setting, and the other two ways to begin.
  const setting = await js<{ options: string; was: string; now: string | null }>(`(async () => { ${HELP}
    document.querySelector('[data-rail="settings"]').click(); await until(() => document.querySelector('.settings-nav'))
    ;[...document.querySelectorAll('.settings-nav button')].find((b) => b.textContent === 'General')?.click(); await until(() => document.querySelector('[aria-label="When Tasogare opens"]'))
    const all = [...document.querySelectorAll('[aria-label="When Tasogare opens"] button')]
    const was = all.find((b) => b.getAttribute('aria-checked') === 'true')?.textContent ?? ''
    all.find((b) => b.textContent === 'Code or Story')?.click(); await wait(100)
    return { options: all.map((b) => b.textContent).join(), was, now: localStorage.getItem('twilight.startWith') } })()`)
  check('start page: Settings → General chooses what Tasogare opens with', setting.options === 'Start page,Last chat,Code or Story' && setting.was === 'Start page' && setting.now === 'code', setting)
  await shot('start-page-setting.png')
  const edgeless = await js<string[]>(`(async () => { ${HELP} ${EACH}
    [...document.querySelectorAll('.settings-nav button')].find((b) => b.textContent === 'Appearance')?.click(); await until(() => document.querySelector('.theme-option[aria-pressed="true"]'))
    const look = (sel) => { const s = getComputedStyle(document.querySelector(sel)); return s.borderTopColor + ' ' + s.boxShadow }
    return each(async () => { await wait(300); const chosen = look('.theme-option[aria-pressed="true"]'); return chosen === look('.theme-option[aria-pressed="false"]') ? chosen : '' }) })()`)
  check("softer look: the chosen theme's card keeps its bright edge in every theme", edgeless.length === 0, edgeless)
  await reload()
  const side = await js<{ code: boolean; page: boolean }>(`(async () => { ${HELP} return { code: await until(() => document.querySelector('.code-view')), page: !!document.querySelector('.start-page') } })()`)
  check('start page: with "Code or Story" it opens in the Code tab', side.code && !side.page, side)
  await start('chat')
  await reload()
  const chat = await js<{ open: boolean; page: boolean }>(`(async () => { ${HELP} return { open: await until(() => document.querySelector('.tw-conv[aria-current="true"]')), page: !!document.querySelector('.start-page') } })()`)
  check('start page: with "Last chat" it opens the chat used last', chat.open && !chat.page, chat)

  for (const id of made) await code.deleteSessionForever(id)
  await js(`localStorage.removeItem('twilight.startWith')`)
  await reload()
}
