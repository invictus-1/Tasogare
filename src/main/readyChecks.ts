import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodeSessionView } from '@shared/code'
import { isPrepare, type StoryReady } from '@shared/story'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { buildPrompt } from './code/storyFolder'
import { factsIn } from './code/storyReady'
import { kvDelete, kvGet, kvSet } from './db'
import type { ActorAsked } from './openCodeChecks'
import { SPILL } from './showcase'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'

// Preparing a writing session, part of section 68: that it says what is there and what isn't, claims
// nothing it didn't look at, asks no model and writes nothing; and the check for contradictions, which
// asks one only when you want it and shows nothing it can't point to.

export async function readyChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  // ——— Worked out ———
  check('ready: /prepare is the command, and nothing longer is', isPrepare(' /prepare ') && !isPrepare('/prepare the boat') && !isPrepare('prepare'))
  const lines = factsIn('# Where the story stands\n\n**Date:** the ninth of March\nTime: 08:28\n- Place: the stair\nPresent: Wren, Rowan\nWren means to go. Place: unsure.\n\n(At the end of Chapter 02, section 3.)')
  check('ready: the day, the time and the place are read from lines', lines.facts.Date === 'the ninth of March' && lines.facts.Time === '08:28' && lines.facts.Place === 'the stair' && lines.facts.Present === 'Wren, Rowan' && lines.rest === 'Wren means to go. Place: unsure.', lines)
  const table = factsIn('| Field | Value |\n|---|---|\n| Date | the tenth |\n| Location | the pier |\n\n## POV\n\nWren, first person\n')
  check('ready: from a table, and from under a heading', table.facts.Date === 'the tenth' && table.facts.Place === 'the pier' && table.facts['Point of view'] === 'Wren, first person', table)
  const long = `Date: ${'x'.repeat(100_000)}\n${'| '.repeat(50_000)}\n${'* '.repeat(50_000)}`
  const began = Date.now()
  // A secret note named in index.md another way is still one: it is neither loaded nor named.
  const sly = join(outDir, 'Sly index')
  await mkdir(join(sly, 'state'), { recursive: true })
  await writeFile(join(sly, 'index.md'), '# Index\n\n## Essential\n- `scenes/../state/day-card.md`\n- `State/Day-Card.md`\n')
  await writeFile(join(sly, 'state/day-card.md'), 'Rowan is Wren\'s brother. DAY-SECRET-MARK\n')
  const built = buildPrompt(sly)
  check('ready: a secret note named another way in index.md is not loaded, and is said to be one', !built.system.includes('DAY-SECRET-MARK') && !built.loaded.length && built.left.length === 2 && built.left.every((x) => x.why === 'sealed'), built.left)
  check('ready: a file made to be slow is not', factsIn(long).facts.Date.length <= 200 && Date.now() - began < 500, Date.now() - began)

  const home = join(outDir, 'ready-home')
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'claude.cjs'), FAKE_CLAUDE)
  const mode = (m: object): Promise<void> => writeFile(join(home, 'mode.json'), JSON.stringify(m))
  await mode({})
  const requests = async (): Promise<string> => readFile(join(home, 'requests.jsonl'), 'utf8').catch(() => '')
  const asked = async (): Promise<ActorAsked[]> => (await readFile(join(home, 'cast.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l) as ActorAsked)
  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const button = (text: string): Promise<boolean> => js(`(() => { const b = [...document.querySelectorAll('.story-view button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); if (!b || b.disabled) return false; b.click(); return true })()`)

  let id = ''
  let folder = ''
  const mine: string[] = []
  const view = (): CodeSessionView => code.openSession(id)
  const until = async (cond: () => boolean | Promise<boolean>, what: string): Promise<void> => {
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      if (await cond()) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`Ready: timed out waiting for ${what} (${JSON.stringify({ error: view().error, last: view().entries.slice(-3) }).slice(0, 600)})`)
  }
  const put = async (files: Record<string, string>): Promise<void> => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), text)
    }
  }
  const begin = async (name: string, files: Record<string, string>): Promise<void> => {
    folder = join(outDir, name)
    await put(files)
    id = (await code.newSession(null, folder, true))!.id
    mine.push(id)
    code.setStoryOptions(id, { runner: 'claude', billing: 'plan', account: 'main', model: 'opus', choices: false, askSaves: false })
  }
  /** Everything in the folder, to see that nothing in it changed. */
  const all = async (): Promise<string> => {
    const names = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort()
    return JSON.stringify(await Promise.all(names.map(async (n) => [n, await readFile(n, 'utf8')])))
  }
  const say = async (text: string, list: [string, object][] = []): Promise<void> => {
    code.send(id, list.length ? `${text} CALLS ${JSON.stringify(list)}` : text)
    await until(() => !view().running, 'the reply')
  }
  const value = (r: StoryReady, name: string): string => r.rows.find((x) => x.name === name)?.value ?? '(no line)'
  const state = (r: StoryReady, name: string): string => r.rows.find((x) => x.name === name)?.state ?? '(no line)'

  const standInBefore = useTestClaudeCode({ command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } })
  const settingsBefore = kvGet('story.settings')
  const choicesBefore = kvGet('story.choices')
  try {
    await storyStatus(true)

    // ——— A story from before, with a status file of its own ———
    await begin('Pier story', {
      'writer.md': 'Plain sentences.\n',
      'AGENTS.md': 'Read the roster.\n',
      'index.md': '# Index\n\n## Essential\n- `characters/Wren.md`\n- `world/tides.md`\n',
      'roster.md': 'Wren, on the pier.\n',
      'characters/Wren.md': '# Wren\n\nLeft-handed.\n',
      'chapters/Chapter 01.md': 'One.\n\n---\n\nTwo.\n',
      'chapters/Chapter 02.md': 'Three words here.\n\n---\n\nFour.\n',
      'state/status.md': '| Date | the tenth of March |\n| Location | the pier |\n',
      'state/active-arc.md': '# The long winter\n\nOrdinary days.\n',
      'state/secret-tide.md': 'SECRET-MARK\n'
    })
    const was = await all()
    const unread = code.prepareStory(id).ready
    check("ready: rules you haven't agreed to are said, and not called loaded", unread.look.some((x) => /rules are new or changed/.test(x)) && state(unread, 'Writing guide') === 'look', unread)
    code.agreeToRules(id, false)
    const old = code.prepareStory(id).ready
    check('ready: it says where the story stands, from its files', value(old, 'Chapter') === 'Chapter 02, 2 sections, 4 words' && value(old, 'Date') === 'the tenth of March (from state/status.md)' && value(old, 'Place') === 'the pier (from state/status.md)', old.rows)
    check("ready: what isn't recorded is said to be just that", value(old, 'Time') === 'Not recorded' && state(old, 'Time') === 'none' && value(old, 'Where it stands') === 'Not recorded' && !/verified/i.test(JSON.stringify(old)))
    check('ready: the everyday arc and one with rules of its own are two things', value(old, 'Active arc') === 'The long winter (state/active-arc.md)' && value(old, 'Arc with its own rules') === 'None is on', old.rows)
    check('ready: an essential document that is missing is pointed out', old.look.some((x) => x.includes('world/tides.md')) && value(old, 'Documents') === '1 loaded, as index.md asks, 1 missing or cut' && state(old, 'Documents') === 'look', old)
    check('ready: a secret note is never named', !/secret/i.test(JSON.stringify(old)))
    check('ready: it writes nothing in the folder and asks no model', (await all()) === was && (await requests()) === '' && view().entries.length === 0)
    await put({ 'world/tides.md': 'TIDES-MARK\n', 'characters/Wren.md': '# Wren\n\nRight-handed now. NEW-WREN\n' })
    const mended = code.prepareStory(id).ready
    check("ready: a session that hasn't begun takes the documents as they are now", !mended.look.length && value(mended, 'Documents') === '2 loaded, as index.md asks' && view().story!.loaded.length === 2 && view().story!.left.length === 0, mended)
    await say('Go on.')
    check('ready: and that is what it is given', (await requests()).includes('NEW-WREN') && (await requests()).includes('TIDES-MARK'))

    // ——— On the way ———
    await say('More.', [['write_draft', { text: 'Five.' }], ['save_section', { chapter: 'Chapter 02', now: 'Date: the eleventh\nTime: night\nPlace: the stair\nPresent: Wren\nPoint of view: Wren\nWren waits for the bell.' }], ['open_instructions', { open: ['The storm.', 'The boat.'] }]])
    const going = code.prepareStory(id).ready
    check('ready: what is kept with a section counts over an older file', value(going, 'Date') === 'the eleventh' && value(going, 'Time') === 'night' && value(going, 'Place') === 'the stair' && value(going, 'Point of view') === 'Wren' && value(going, 'Where it stands') === 'Wren waits for the bell.', going.rows)
    check('ready: what is still to write is counted', value(going, 'Still to write') === '2 instructions' && !going.look.length, going)
    await put({ 'characters/Wren.md': '# Wren\n\nOne-armed. NEWEST-WREN\n', 'scenes/current.md': 'Not saved yet.\n', 'chapters/Chapter 02.md': `${await readFile(join(folder, 'chapters/Chapter 02.md'), 'utf8')}\n---\n\nSix, by hand.\n`, 'state/open.json': '{broken' })
    const look = code.prepareStory(id).ready
    check('ready: a document that changed since the conversation began is said', look.stale && look.look.some((x) => x.startsWith('Changed since this conversation began') && x.includes('characters/Wren.md') && !x.includes('tides')), look.look)
    check("ready: so are a note that is behind the story, a draft in no chapter, and a list that can't be read", look.look.some((x) => /kept at section \d+, and the newest one is \d+/.test(x)) && look.look.some((x) => /isn't in any chapter/.test(x)) && look.look.some((x) => /open\.json/.test(x)) && state(look, 'Still to write') === 'look', look)

    // ——— Contradictions ———
    const sent = (await requests()).length
    const answer = (...f: string[]): Promise<void> => mode({ cast: { Checker: { says: f.join('\n') } } })
    const finding = (quote: string, against: string, why: string): string => `=== FINDING ===\nabout: place\nquote: ${quote}\nagainst: ${against}\nwhy: ${why}`
    await answer(finding('Wren, on the pier', 'Place: the stair', 'Wren is in two places.'), finding('Wren, on the pier', 'Wren flew away', 'INVENTED'))
    const found = await code.checkStory(id)
    const [one] = await asked()
    check('ready: a contradiction is shown with the words of both texts and where they are', found.found.length === 1 && found.found[0].why === 'Wren is in two places.' && found.found[0].quotes.map((q) => q.file).join() === 'roster.md,state/now.md', found)
    check("ready: one whose words aren't there is left out", !JSON.stringify(found).includes('INVENTED'))
    check('ready: it compares the notes, the documents and the end of the story, and no secret note', !!one && one.text.includes('NEWEST-WREN') && one.text.includes('by hand') && one.text.includes('Place: the stair') && !one.text.includes('SECRET-MARK') && !one.system.includes('SECRET-MARK') && one.tools === 0)
    check('ready: it is one question beside the conversation', (await asked()).length === 1 && view().entries.filter((e) => e.kind === 'user').length === 2 && (await requests()).length > sent)
    await answer('=== NOTHING ===')
    check('ready: finding none is an answer too', (await code.checkStory(id)).found.length === 0)
    await mode({ cast: { Checker: { says: '', fail: true } } })
    const failed = await code.checkStory(id).then(() => '', (err) => (err as Error).message)
    check('ready: one that fails says so, and the story goes on', /couldn't be asked/.test(failed) && view().error === null, failed)
    await mode({ cast: { Checker: { says: '=== NOTHING ===', wait: 20_000 } } })
    const slow = code.checkStory(id).then(() => '', (err) => (err as Error).message)
    await new Promise((r) => setTimeout(r, 500))
    const stopped = Date.now()
    code.stop(id)
    check('ready: it can be stopped', (await slow) === 'Stopped.' && Date.now() - stopped < 8000)

    // ——— The window ———
    await answer(finding('Wren, on the pier', 'Place: the stair', 'Wren is in two places.'))
    await reload()
    await js(`document.querySelector('.rail-item[data-mode="code"]')?.click()`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)
    await ui(`[...document.querySelectorAll('.code-session-item')].some((x) => x.textContent.includes('Go on.'))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((x) => x.textContent.includes('Go on.'))?.click()`)
    await ui(`document.querySelector('.chat-title')?.textContent.includes('Go on.')`)
    const before = view().entries.length
    await js(`(() => { const t = document.querySelector('.story-view .tw-composer textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, '/prepare'); t.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await ui(`!document.querySelector('.story-view .tw-send').disabled`)
    await js(`document.querySelector('.story-view .tw-send').click()`)
    check('ready: /prepare opens the card, and nothing is sent', (await ui(`document.querySelectorAll('.story-prepare .story-ready > div').length > 8`)) && view().entries.length === before && !view().running && (await js<string>(`document.querySelector('.story-view .tw-composer textarea').value`)) === '')
    check('ready: the card says how many things need a look, and what it is written with', await js<boolean>(`/^Prepared, with \\d+ things to look at$/.test(document.querySelector('.story-prepare b').textContent) && [...document.querySelectorAll('.story-ready dd')].some((d) => d.textContent.includes('one writer'))`), await js(`document.querySelector('.story-prepare')?.textContent`))
    await new Promise((r) => setTimeout(r, 200))
    await shot('e2e-ready.png')
    await button('Look for contradictions')
    check('ready: what it finds is in the card', await ui(`document.querySelector('.story-conflicts')?.textContent.includes('Wren is in two places.')`))
    await js(`document.querySelector('.story-conflicts').scrollIntoView({ block: 'end' })`)
    await widen(720)
    await new Promise((r) => setTimeout(r, 400))
    check('ready: it fits a small window', (await js<unknown[]>(SPILL)).length === 0, await js(SPILL))
    check('ready: and nothing in it is drawn over another line', await js<boolean>(`[...document.querySelector('.story-prepare').children].every((x, i, all) => !i || x.getBoundingClientRect().top >= all[i - 1].getBoundingClientRect().bottom - 1) && [...document.querySelectorAll('.story-prepare > *')].every((x) => x.scrollHeight <= x.clientHeight + 2 || !x.clientHeight)`))
    await shot('e2e-ready-720.png')
    await widen()
    await button('Read everything again')
    check('ready: reading everything again puts the older documents right', await ui(`document.querySelector('.story-prepare') && !document.querySelector('.story-prepare').textContent.includes('Changed since this conversation began')`), code.prepareStory(id).ready.look)
    const stay = await all()
    await button('Prepare')
    await ui(`!document.querySelector('.story-prepare')`)
    check('ready: closing it leaves everything as it is', (await all()) === stay)

    // ——— A new folder with nothing in it ———
    await begin('Empty story', { 'notes.txt': 'x' })
    const empty = code.prepareStory(id).ready
    check('ready: an empty story is said to be one, without a fault', value(empty, 'Chapter') === 'None written yet' && value(empty, 'Writing guide') === 'None in the folder' && !empty.look.length, empty)
  } finally {
    await widen()
    for (const x of mine) await code.deleteSession(x).catch(() => {})
    useTestClaudeCode(standInBefore)
    if (settingsBefore) kvSet('story.settings', settingsBefore)
    if (choicesBefore) kvSet('story.choices', choicesBefore)
    else kvDelete('story.choices')
  }
}
