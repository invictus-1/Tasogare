import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodePending, CodeSessionView } from '@shared/code'
import { ARC_STATE, arcHome, arcRecords, levelOf, NOW } from '@shared/story'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { arcFilesOf, arcIdentity, arcText, arcVersion } from './code/storyArcs'
import { describe, names } from './code/storyArcFiles'
import { buildPrompt } from './code/storyFolder'
import { keyed, pointed } from './code/storyPointers'
import { review, type ReviewHost } from './code/storyReview'
import { kvGet, kvSet } from './db'
import { SPILL } from './showcase'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'
import { TO_CODE } from './testNav'

// Arcs with more files than their main document, part of section 68: that only the main one is
// loaded and the rest listed, that a file counts as you agreed to it and no other way, what the
// pointers lead to, who is given what, and what is left when the arc is over.

type Calls = [string, object][]

export async function arcFileChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  const home = join(outDir, 'arc-files-home')
  const folder = join(outDir, 'Harbour story')
  const put = async (files: Record<string, string>): Promise<void> => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), text)
    }
  }
  const at = (rel: string): Promise<string | null> => readFile(join(folder, rel), 'utf8').catch(() => null)
  const MAIN = 'scenarios/Salt week.md'
  const MAIN_TEXT = '# Salt week\n\n## Rules while it is on\n\nNobody sells salt by night. MAIN-MARK\n\nWeather goes by scenarios/shared/weather.md.\n\n## For everyone playing\n\nThe bells are silent this week. EVERYONE-MARK\n'
  const PLACES = 'scenarios/Salt week/places.md'
  const PLACES_TEXT = '# Places\n\nOpen when: someone goes somewhere in town.\n\n## Market\n\n### The salt market\n\nKeys: salt market, **Odile**, scales\n\nThe scales are false. PLACE-MARK\n\n## The lighthouse\n\nKeys: lighthouse, keeper\n\nThe lamp is out. LAMP-MARK\n'
  const PEOPLE = 'scenarios/Salt week/people/traders.md'
  const WEATHER = 'scenarios/shared/weather.md'
  const CLUES = 'state/Salt week/clues.md'
  await put({
    'writer.md': 'Plain sentences.\n',
    'index.md': `# Index\n\nThe harbour.\n\n## Essential\n\n- \`${PEOPLE}\`\n`,
    'chapters/Chapter 01.md': 'It began. CHAPTER-MARK\n',
    [NOW]: '# Where the story stands\n\nPlace: the old quay\nPresent: Mika\n',
    'characters/Mika.md': '# Mika\n\nCounts everything.\n',
    [MAIN]: MAIN_TEXT,
    [PLACES]: PLACES_TEXT,
    [PEOPLE]: '# Traders\n\n## Odile\n\nOdile cheats and hides it. TRADER-MARK\n',
    [WEATHER]: '# Weather\n\nFog every morning. FOG-MARK\n',
    'scenarios/shared/unnamed.md': '# Unnamed\n\nKeys: salt market\n\nUNNAMED-MARK\n',
    [CLUES]: '# Clues\n\n## The ledger\n\nKeys: ledger\n\nIt has two columns. CLUE-MARK\n',
    'scenarios/Ice week.md': '# Ice week\n\nICE-MAIN\n',
    'scenarios/Ice week/places.md': '# Ice places\n\nKeys: salt market\n\nICE-MARK\n',
    'scenarios/Plain week.md': '# Plain week\n\nNobody whistles. PLAIN-MARK\n',
    'scenarios/progress/Old week.md': 'OLD-PROGRESS\n'
  })
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'claude.cjs'), FAKE_CLAUDE)
  const mode = (m: object): Promise<void> => writeFile(join(home, 'mode.json'), JSON.stringify(m))
  await mode({})
  const refused = async (f: () => unknown): Promise<string> => {
    try {
      await f()
      return ''
    } catch (err) {
      return (err as Error).message
    }
  }

  // ——— Worked out ———
  check('arc files: shared and progress are never an arc\'s own folder, nor is the folder of the secret notes', arcHome(MAIN) === 'scenarios/Salt week' && arcHome('scenarios/shared.md') === null && arcHome('scenarios/Progress.md') === null && arcHome('scenarios/shared/x.md') === null && arcRecords(MAIN) === 'state/Salt week' && arcRecords('scenarios/archive.md') === null && arcRecords('scenarios/secret-week.md') === null)
  check('arc files: a shared file is named by its whole path', names('See `scenarios\\Shared\\Weather.md`.', WEATHER) && !names('See scenarios/shared/weather.mdx', WEATHER) && !names('See weather.md', WEATHER))
  check('arc files: documents in folders of scenarios are asked about, and your own rule wins', levelOf(PEOPLE, {}) === 'ask' && levelOf(WEATHER, {}) === 'ask' && levelOf(PLACES, { [PLACES]: 'locked' }) === 'locked' && levelOf(PLACES, { 'scenarios/Salt week/': 'small' }) === 'small' && levelOf('scenarios/Salt week/map.png', {}) === 'locked', [levelOf(PEOPLE, {}), levelOf(PLACES, { 'scenarios/Salt week/': 'small' })])
  const keys = keyed(PLACES, PLACES_TEXT)
  const to = (message: string, stands = ''): string[] => pointed(keys, message, stands).map((k) => k.under.at(-1)!)
  check('arc files: keys are found as whole words, whatever their case, and marks around them do not matter', to('We go to the SALT-market!').join() === 'The salt market' && to('odile?').join() === 'The salt market' && !to('The salt marketing. Odiles.').length && !to('').length && to('Hello.', 'the lighthouse').join() === 'The lighthouse', keys)
  check('arc files: at most six sections, those your message names first', pointed([...Array.from({ length: 9 }, (_, i) => ({ path: 'a', under: [`${i}`], keys: [' quay '] })), { path: 'b', under: ['asked'], keys: [' rope '] }], 'a rope', 'the quay').map((k) => k.under[0]).join() === 'asked,0,1,2,3,4')
  check('arc files: two lines of keys under one heading are one place', keyed('a', '# A\n\nKeys: one\nKeys: two\n\n# A\n\nKeys: three\n').map((k) => k.keys.length).join() === '2,1')
  const slowFrom = Date.now()
  keyed('a', `Keys: ${'a,'.repeat(2000)}\n`.repeat(200))
  keyed('a', `Keys:${' '.repeat(200_000)}x\n${'*'.repeat(200_000)}\n${'> '.repeat(100_000)}`)
  describe('a', `Open when: ${'*'.repeat(190_000)}x\n`, 'own', '')
  check('arc files: a strange file takes no longer to look through', Date.now() - slowFrom < 1500, Date.now() - slowFrom)

  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const button = (text: string, within = '.story-view'): Promise<boolean> =>
    js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((x) => (x.getAttribute('aria-label') ?? x.textContent).trim() === ${JSON.stringify(text)}); if (!b || b.disabled) return false; b.click(); return true })()`)
  const has = (text: string, within: string): string => `[...document.querySelectorAll(${JSON.stringify(`${within} button`)})].some((x) => (x.getAttribute('aria-label') ?? x.textContent).trim() === ${JSON.stringify(text)} && !x.disabled)`

  const standInBefore = useTestClaudeCode(null)
  const settingsBefore = kvGet('story.settings')
  const mine: string[] = []
  let id = ''
  const view = (): CodeSessionView => code.openSession(id)
  const until = async (cond: () => boolean, what: string): Promise<void> => {
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      if (cond()) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`Arc files: timed out waiting for ${what} (${view().error ?? ''} ${view().pending?.title ?? ''})`)
  }
  const say = async (words: string, calls: Calls = [], yes = true): Promise<{ asked: CodePending[]; said: string[] }> => {
    await writeFile(join(home, 'results.json'), '[]')
    code.send(id, calls.length ? `${words} CALLS ${JSON.stringify(calls)}` : words)
    const asked: CodePending[] = []
    for (;;) {
      await until(() => !view().running || !!view().pending, 'the reply')
      const p = view().pending
      if (!p) break
      asked.push(p)
      code.respond(id, p.id, { approve: yes })
      await until(() => view().pending?.id !== p.id, 'the answer to be taken')
    }
    return { asked, said: JSON.parse(await readFile(join(home, 'results.json'), 'utf8')) as string[] }
  }
  const sent = async (): Promise<string> => (JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').at(-1)!) as { message: string }).message
  const begin = async (): Promise<void> => {
    id = (await code.newSession(null, folder, true))!.id
    mine.push(id)
    code.setStoryOptions(id, { runner: 'claude', billing: 'plan', account: 'main', askSaves: false, choices: false })
    if (!view().story!.trusted) code.agreeToRules(id, false)
  }
  const acted = async (): Promise<{ system: string; text: string }> => JSON.parse((await readFile(join(home, 'cast.jsonl'), 'utf8').catch(() => '{}')).trim().split('\n').at(-1)!) as { system: string; text: string }
  const TEXTS = /PLACE-MARK|LAMP-MARK|TRADER-MARK|FOG-MARK|CLUE-MARK|UNNAMED-MARK|ICE-M|OLD-PROGRESS/
  const waiting = (): string => (view().story!.arc?.waiting ?? []).map((w) => `${w.path} ${w.how}`).join('; ')
  const accept = (): CodeSessionView => code.acceptArcChanges(id, Object.fromEntries(code.arcChanges(id).map((c) => [c.path, c.mark])))
  const marks = (path: string): Record<string, string> => Object.fromEntries(arcFilesOf(folder, path).filter((f) => f.role !== 'record').map((f) => [f.path, f.mark]))

  try {
    useTestClaudeCode({ command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } })
    await storyStatus(true)
    await reload()
    await js(`${TO_CODE}`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)
    await begin()
    await ui(`[...document.querySelectorAll('.code-session-item')].some((x) => x.textContent.includes('Harbour story'))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((x) => x.textContent.includes('Harbour story'))?.click()`)

    const act = (documents: object[] | null, name = 'Mika'): Calls => [['let_characters_act', { characters: [{ name, ...(documents ? { documents } : {}), situation: `${name} stands by the scales.` }] }]]
    code.setSettings(id, { cast: { mode: 'dynamic' } })
    await say('Let Ama act.', act([{ path: PLACES }], 'Ama'))
    const wholeThen = JSON.stringify(await acted()).includes('PLACE-MARK')
    code.setSettings(id, { cast: { mode: 'standard' } })
    const indexed = buildPrompt(folder).system.includes('TRADER-MARK')

    // ——— One with a folder ———
    await say('To the salt market.')
    check('arc files: while no arc is on, nothing of them is listed, pointed to or sent', !/Salt week|Ice week|have to do with this message/.test(await sent()) && !TEXTS.test(await sent()), await sent())
    await ui(has('Arcs', '.story-view'))
    await button('Arcs')
    await ui(has('Read Salt week', '.story-arcs'))
    await button('Read Salt week')
    const listedThere = await ui(`document.querySelector('.story-arc-read > pre')?.textContent.includes('MAIN-MARK') && document.querySelector('.story-arc-others')?.textContent.includes(${JSON.stringify(PEOPLE)})`)
    const others = await js<string>(`document.querySelector('.story-arc-others')?.textContent ?? ''`)
    await button(`Read ${PEOPLE}`, '.story-arc-others')
    const opened = await ui(`document.querySelector('.story-arc-others pre')?.textContent.includes('TRADER-MARK')`)
    check('arc files: the Arcs screen shows the main document and the list of the others, and opens each before you start', listedThere && opened && [PLACES, WEATHER, CLUES].every((x) => others.includes(x)) && !/unnamed|Ice week|Old week/.test(others), { listedThere, opened, others })
    await shot('e2e-arc-files.png')
    await widen(720)
    await new Promise((r) => setTimeout(r, 400))
    check('arc files: the list fits a small window', (await js<unknown[]>(SPILL)).length === 0, await js(SPILL))
    await shot('e2e-arc-files-720.png')
    await widen()
    const before = marks(MAIN)
    await put({ [PEOPLE]: '# Traders\n\n## Odile\n\nOdile cheats and hides it well. TRADER-MARK\n' })
    const stale = await refused(() => code.beginArc(id, MAIN, arcText(folder, MAIN)!, 'canon', before))
    check('arc files: an arc whose other files changed since you saw the list is not started', /changed while you were reading/.test(stale) && view().story!.arc === null, stale)
    await button('Close Salt week')
    await ui(has('Read Salt week', '.story-arcs'))
    await button('Read Salt week')
    await ui(has('Start this arc', '.story-arc-read'))
    await button('Start this arc')
    check('arc files: started with the list as shown, and nothing waits', (await ui(`[...document.querySelectorAll('.story-finish')].some((b) => b.textContent === 'Arc: Salt week')`)) && view().story!.arc?.changed === false, view().story!.arc)
    await say('We begin.')
    const first = await sent()
    check('arc files: the main document goes whole, the rest as a list without its text', first.includes('MAIN-MARK') && !TEXTS.test(first) && first.includes(`${PLACES} (`) && first.includes('Open when: someone goes somewhere in town.') && first.includes('Places · Market · The salt market · The lighthouse') && first.includes(`${WEATHER} (`) && first.includes(', shared)') && first.includes(`${CLUES} (`) && /notes and no rules/.test(first) && !/unnamed\.md|Ice week|Old week/.test(first), first)
    check('arc files: a file of it that the index asks for stays in the list, and out of the instructions a conversation begins with', indexed && !buildPrompt(folder).system.includes('TRADER-MARK'))
    await say('Nothing special.')
    const none = await sent()
    check('arc files: with nothing new and no key in your message, no note goes along', !/MAIN-MARK|more files than|have to do with this message/.test(none), none)
    await say('We go to the salt market.')
    const pointer = await sent()
    check('arc files: a message that names a key points to the section, and only points', pointer.includes(`${PLACES} › Places › Market › The salt market`) && !TEXTS.test(pointer) && !/lighthouse|unnamed|Ice/.test(pointer.slice(pointer.indexOf('have to do with'))) && !/more files than/.test(pointer), pointer)
    await put({ [NOW]: '# Where the story stands\n\nPlace: the lighthouse\nPresent: Mika\n' })
    await say('I look around.')
    check('arc files: so does the place the story stands at', (await sent()).includes('The lighthouse') && !/The salt market/.test(await sent()), await sent())
    await put({ [NOW]: '# Where the story stands\n\nPlace: the old quay\nPresent: Mika\n' })

    // ——— A change you weren't asked about ———
    await put({ [PLACES]: PLACES_TEXT.replace('PLACE-MARK', 'OUTSIDE-MARK') })
    await js(`window.dispatchEvent(new Event('focus'))`)
    const notice = await ui(`document.querySelector('.story-arc-changed')?.textContent.includes(${JSON.stringify(PLACES)})`)
    await new Promise((r) => setTimeout(r, 500))
    await shot('e2e-arc-files-wait.png')
    const openIt = await say('Open it.', [['read_file', { path: PLACES, section: 'The salt market' }], ['search_files', { text: 'MARK', path: 'scenarios' }], ['write_file', { path: PLACES, content: '# Places\n\nOVER-MARK\n' }], ['read_files', { files: [{ path: PLACES }] }]])
    check('arc files: your own change waits, the chat names the file, and the writer is given the version you accepted', notice && waiting() === `${PLACES} changed` && !/changed since/.test(await sent()) && [0, 1, 3].every((n) => openIt.said[n].includes('PLACE-MARK') && !openIt.said[n].includes('OUTSIDE-MARK')) && /hasn't agreed to that yet/.test(openIt.said[0]), { notice, waits: waiting(), openIt })
    check('arc files: however its path is written, it is the version you accepted', [`scenarios\\Salt week\\places.md`, './scenarios/Salt week//places.md', 'state/../scenarios/salt week/PLACES.md'].every((x) => arcVersion(folder, x)?.text?.includes('PLACE-MARK') === true))
    check('arc files: what you wrote is not written over by one who cannot see it', !openIt.asked.length && /isn't written over/.test(openIt.said[2]) && (await at(PLACES))!.includes('OUTSIDE-MARK'), openIt.said[2])
    const onTop = await say('Add a line.', [['edit_file', { path: PLACES, old_text: 'The lamp is out.', new_text: 'The lamp is out again.' }]])
    check('arc files: a yes to an edit on top of it does not accept what you wrote', onTop.asked.length === 1 && waiting() === `${PLACES} changed` && /until they read the new one/.test(onTop.said[0]), { onTop, waits: waiting() })
    await ui(`!!document.querySelector('.story-arc-changed button')`)
    await button('Read the changes')
    const shownChange = await ui(`(() => { const d = document.querySelector('.story-arc-changes'); return !!d && d.textContent.includes('OUTSIDE-MARK') && [...d.querySelectorAll('.diff-del')].some((x) => x.textContent.includes('PLACE-MARK')) })()`)
    await new Promise((r) => setTimeout(r, 300))
    await shot('e2e-arc-files-changes.png')
    await button('Use it as it is now', '.story-arcs')
    await ui(`!document.querySelector('.story-arc-read')`)
    await button('Done', '.story-arcs')
    const noneLeft = await ui(`!document.querySelector('.story-arc-changed')`)
    const taken = await say('Go on.', [['read_file', { path: PLACES, section: 'The salt market' }]])
    const told = await sent()
    check('arc files: one button shows and accepts it, and it is current at your next message, with a note of which file changed', shownChange && noneLeft && waiting() === '' && taken.said[0].includes('OUTSIDE-MARK') && told.includes(`${PLACES} (changed)`) && told.includes('more files than') && !told.includes('MAIN-MARK'), { shownChange, noneLeft, told, taken })
    await put({ 'scenarios/Salt week/late.md': '# Late\n\nKeys: salt market\n\nLATE-MARK\n' })
    const late = await say('Look at the salt market.', [['read_file', { path: 'scenarios/Salt week/late.md' }]])
    check('arc files: a file you add yourself waits too: not listed, not pointed to, and no rule when it is read', waiting() === 'scenarios/Salt week/late.md new' && !(await sent()).includes('late.md\n') && !/late\.md/.test((await sent()).split('CALLS')[0]) && /nothing in it is a rule/.test(late.said[0]), { waits: waiting(), sent: await sent(), late })
    const seenThen = Object.fromEntries(code.arcChanges(id).map((c) => [c.path, c.mark]))
    await put({ 'scenarios/Salt week/late.md': '# Late\n\nLATER-MARK\n' })
    check('arc files: what changed after you read it is not accepted with it', /changed while you were reading/.test(await refused(() => code.acceptArcChanges(id, seenThen))) && waiting() !== '')
    accept()
    await rename(join(folder, 'scenarios/Salt week/late.md'), join(folder, 'late.txt'))
    const looked = await say('And now?', [['search_files', { text: 'LATER-MARK', path: 'scenarios/Salt week' }]])
    check('arc files: one you take away holds until you agree to that, and is still found', /late\.md/.test(looked.said[0]) && waiting() === 'scenarios/Salt week/late.md removed' && (await sent()).includes('late.md (new)'), [waiting(), await sent()])
    accept()
    await say('And now again?')
    check('arc files: then it is gone', waiting() === '' && (await sent()).includes('late.md (gone)'), await sent())

    await writeFile(join(folder, 'scenarios/Salt week/odd.md'), Buffer.from('\ufeff# Odd\n\nODD-MARK\n', 'utf16le'))
    const odd = [waiting(), await refused(accept)]
    await rename(join(folder, 'scenarios/Salt week/odd.md'), join(folder, 'odd.txt'))
    check("arc files: one that isn't text is named, never taken as empty", odd[0] === 'scenarios/Salt week/odd.md new' && /odd\.md can't be read as text/.test(odd[1]) && waiting() === '', odd)

    // ——— Changes on a card ———
    const inside = await say('Change the lamp.', [['edit_file', { path: PLACES, old_text: 'The lamp is out again.', new_text: 'The lamp burns blue.' }], ['read_file', { path: PLACES }]])
    await say('Carry on.')
    check('arc files: a change you approve counts at once', inside.asked.length === 1 && /The author agreed to the new version/.test(inside.said[0]) && inside.said[1].includes('burns blue') && waiting() === '' && (await sent()).includes(`${PLACES} (changed)`), { inside, waits: waiting() })
    await code.undo(id, false)
    check('arc files: undone, the version before it holds again', waiting() === '' && (await at(PLACES))!.includes('out again'), waiting())
    const fresh = await say('A new place.', [['write_file', { path: 'scenarios/Salt week/quay.md', content: '# Quay\n\nQUAY-MARK\n' }]])
    const listedNew = arcFilesOf(folder, MAIN).some((f) => f.path.endsWith('quay.md'))
    await code.undo(id, false)
    check('arc files: a file that came with your yes goes with Undo, and nothing of it waits', fresh.asked.length === 1 && listedNew && waiting() === '' && !arcFilesOf(folder, MAIN).some((f) => f.path.endsWith('quay.md')), { listedNew, waits: waiting() })
    const records = await say('Keep it.', [['edit_file', { path: CLUES, old_text: 'It has two columns.', new_text: 'It has three columns.' }]])
    await say('Next.')
    check('arc files: what the writer keeps itself is no news to it', !/more files than/.test(await sent()), { records, sent: await sent() })
    code.setSettings(id, { permissions: { [PLACES]: 'locked' } })
    const locked = await say('Change it.', [['propose_changes', { summary: 'x', changes: [{ kind: 'edit', path: PLACES, old_text: 'The scales are false.', new_text: 'The scales are true.' }] }]])
    check('arc files: one you set to locked stays locked', locked.asked.length === 0 && (await at(PLACES))!.includes('are false') && /lock/i.test(locked.said[0]), locked)
    code.setSettings(id, { permissions: {} })

    // ——— Told again ———
    const isWhole = (text: string): boolean => text.includes('MAIN-MARK') && text.includes(`${PLACES} (`) && /no longer in front of you/.test(text) && !/OUTSIDE-MARK|TRADER-MARK|FOG-MARK/.test(text)
    const here = id
    await begin()
    await say('A new day.')
    const newDay = await sent()
    id = here
    check('arc files: the main document and the list return in a new conversation', isWhole(newDay), newDay)
    await mode({ compact: true })
    await say('Long now.')
    await mode({})
    await say('Where were we?')
    check('arc files: and after a summary', isWhole(await sent()), await sent())

    // ——— Who is given what ———
    code.setSettings(id, { cast: { mode: 'dynamic' } })
    await say('Let Mika act.', act([{ path: 'characters/Mika.md' }, { path: PLACES, section: 'The salt market' }]))
    const mika = await acted()
    const all = `${mika.system}\n${mika.text}`
    check('arc files: a character gets "For everyone playing" and the sections named, never the whole of the arc', all.includes('EVERYONE-MARK') && all.includes('OUTSIDE-MARK') && !/MAIN-MARK|LAMP-MARK|TRADER-MARK|FOG-MARK|burns blue|out again/.test(all), all.slice(-1500))
    const wholeFile = await say('Give it all.', act([{ path: PLACES }]))
    const byTitle = await say('By its title.', act([{ path: PLACES, section: 'Places' }]))
    const mainTitle = await say('And the main one.', act([{ path: MAIN, section: 'Salt' }]))
    check('arc files: a whole file of the arc is not handed over, nor by its title', /name only the parts/.test(wholeFile.said[0]) && /is the whole of/.test(byTitle.said[0]) && /is the whole of/.test(mainTitle.said[0]), [wholeFile.said, byTitle.said, mainTitle.said])
    await say('Ama again.', act(null, 'Ama'))
    const ama = await acted()
    check('arc files: what someone was given whole before the arc began is not given again in it', wholeThen && ama.text.includes('Ama stands') && !/PLACE-MARK|OUTSIDE-MARK|LAMP-MARK/.test(`${ama.system}${ama.text}`), ama)
    await put({ [MAIN]: MAIN_TEXT.replace('## For everyone playing', '## For some') })
    accept()
    const missing = await say('Once more.', act([{ path: 'characters/Mika.md' }]))
    check('arc files: without that section the writer is told so, and nothing else is given in its place', /no section "For everyone playing"/.test(missing.said[0]) && /no section "For everyone playing"/.test(await sent()) && !/MAIN-MARK|EVERYONE-MARK/.test(JSON.stringify(await acted())), { said: missing.said, sent: await sent() })
    code.setSettings(id, { cast: { mode: 'standard' } })
    await put({ [MAIN]: MAIN_TEXT })
    const jobs: { system: string; text: string }[] = []
    const host: ReviewHost = { signal: new AbortController().signal, acted: { count: 0 }, deeds: [], atOnce: 1, aside: async (job) => (jobs.push(job), 'NO ISSUES'), said: 'Go.', earlier: [], open: [], guide: '' }
    await review(folder, host, 'Mika looked at the scales.', [{ path: PLACES, section: 'The salt market' }]).catch(() => null)
    const reviewed = jobs.map((j) => j.system + j.text).join('\n')
    check('arc files: the reviewer gets the main document, and the sections it is handed count as rules', reviewed.includes('MAIN-MARK') && reviewed.includes('OUTSIDE-MARK') && !/LAMP-MARK|TRADER-MARK/.test(reviewed) && /belong to the arc, so they count/.test(reviewed), reviewed.slice(-1500))

    // ——— Over ———
    await say('Keep count.', [['write_file', { path: ARC_STATE, content: 'Salt: 3. COUNT-MARK\n' }]])
    await put({ 'scenarios/progress/Salt week.md': 'EARLIER-PROGRESS\n', 'scenarios/progress/Salt week 2/clues.md': 'EARLIER-CLUES\n' })
    await code.finishArc(id)
    check('arc files: at its end the records go to progress beside its notes, over nothing that is there', !existsSync(join(folder, ARC_STATE)) && !existsSync(join(folder, 'state/Salt week')) && (await at('scenarios/progress/Salt week 3.md'))?.includes('COUNT-MARK') === true && (await at('scenarios/progress/Salt week 3/clues.md'))?.includes('CLUE-MARK') === true && (await at('scenarios/progress/Salt week.md')) === 'EARLIER-PROGRESS\n' && (await at('scenarios/progress/Salt week 2/clues.md')) === 'EARLIER-CLUES\n')
    check('arc files: its own files stay where they are', !!(await at(MAIN)) && !!(await at(PLACES)) && !!(await at(PEOPLE)) && !!(await at(WEATHER)))
    await say('To the salt market once more.')
    const over = await sent()
    check('arc files: and are no longer sent, listed or pointed to', /ended the arc/.test(over) && !/MAIN-MARK|more files than|have to do with this message|places\.md/.test(over), over)

    // ——— One without a folder, which gets one on a card ———
    const PLAIN = 'scenarios/Plain week.md'
    await code.beginArc(id, PLAIN, arcText(folder, PLAIN)!, 'canon', {})
    await say('Plainly to the salt market.')
    const plain = await sent()
    check('arc files: an arc without a folder is its main document alone, as before', plain.includes('PLAIN-MARK') && !/more files than|have to do with this message/.test(plain) && view().story!.arc?.changed === false, plain)
    code.setSettings(id, { cast: { mode: 'dynamic' } })
    await say('Let Mika act.', act([{ path: 'characters/Mika.md' }]))
    check('arc files: and its characters go by the whole of it', JSON.stringify(await acted()).includes('PLAIN-MARK'))
    code.setSettings(id, { cast: { mode: 'standard' } })
    await say('Keep count.', [['write_file', { path: ARC_STATE, content: 'Whistles: 0. WHISTLE-MARK\n' }]])
    const same = arcIdentity(view().story!.arc)
    const card: Calls = [['propose_changes', { summary: 'Split it.', changes: [
      { kind: 'new_folder', path: 'scenarios/Plain week' },
      { kind: 'write', path: 'scenarios/Plain week/places.md', content: '# Places\n\n## The pump\n\nKeys: pump\n\nIt is dry. PUMP-MARK\n' },
      { kind: 'write', path: 'scenarios/Plain week/people.md', content: '# People\n\nNobody knows. WHO-MARK\n' },
      { kind: 'write', path: 'scenarios/Plain week/events.md', content: '# Events\n\nDay one. DAY-MARK\n' },
      { kind: 'edit', path: PLAIN, old_text: 'Nobody whistles. PLAIN-MARK', new_text: 'Nobody whistles at all. PLAIN-MARK-TWO. See scenarios/shared/unnamed.md.' }
    ] }]]
    const no = await say('Split it.', card, false)
    await say('So?')
    check('arc files: a no to the card changes nothing', no.asked.length === 1 && !existsSync(join(folder, 'scenarios/Plain week')) && (await at(PLAIN))!.includes('Nobody whistles. PLAIN-MARK') && !/PLAIN-MARK|more files than/.test(await sent()) && waiting() === '', { no, sent: await sent() })
    const yes = await say('Yes, split it.', card)
    check('arc files: one card makes the folder and three files and changes the main document', yes.asked.length === 1 && ['places', 'people', 'events'].every((x) => existsSync(join(folder, `scenarios/Plain week/${x}.md`))) && (await at(PLAIN))!.includes('PLAIN-MARK-TWO') && waiting() === '', { yes, waits: waiting() })
    check('arc files: the card says which shared file counts along', /count as they are now: scenarios\/shared\/unnamed\.md/.test(JSON.stringify(yes.asked)), JSON.stringify(yes.asked).slice(0, 1500))
    const askedAt = view().entries.findLastIndex((e) => e.kind === 'user' && e.text.startsWith('Yes, split it.'))
    const other = await code.tryModel(id, askedAt, { model: 'sonnet' }, 'Pump')
    mine.push(other.id)
    const early = arcFilesOf(other.folder, PLAIN).filter((f) => f.role === 'own').length
    check('arc files: another model tried from before the card has none of its files as rules', early === 0 && arcVersion(other.folder, PLAIN)?.text?.includes('PLAIN-MARK-TWO') === false && !code.openSession(other.id).story!.arc?.waiting.some((w) => w.path.includes('Plain week/')), { early, waits: code.openSession(other.id).story!.arc })
    for (const end = Date.now() + 30_000; code.openSession(other.id).running && Date.now() < end; ) await new Promise((r) => setTimeout(r, 50))
    await say('To the pump.')
    const split = await sent()
    const arcNow = view().story!.arc!
    check('arc files: with your next message it goes by its files, as the same arc, its notes kept', split.includes('PLAIN-MARK-TWO') && split.includes('scenarios/Plain week/places.md (') && split.includes('scenarios/shared/unnamed.md (') && !/PUMP-MARK|WHO-MARK|DAY-MARK|UNNAMED-MARK/.test(split) && split.includes('Places › The pump') && !!same && arcIdentity(arcNow) === same && arcNow.name === 'Plain week' && (await at(ARC_STATE))?.includes('WHISTLE-MARK') === true && !/started an arc/.test(split.replace(/The author has started an arc: "Plain week"/, '')), { split, same, now: arcNow })
    const reserved = [await refused(() => code.saveWrittenArc(id, 'Shared', '# Shared\n\nx\n')), await refused(() => code.newArc(id, 'progress', 'Empty'))]
    check('arc files: no arc can take the name of a folder Tasogare keeps there', reserved.every((x) => /keeps among the arcs/.test(x)), reserved)
    await code.finishArc(id)

    // ——— Only records beside it ———
    const BARE = 'scenarios/Bare week.md'
    await put({ [BARE]: '# Bare week\n\nNobody sings. BARE-MARK\n', 'state/Bare week/log.md': '# Log\n\nDay one. LOG-MARK\n' })
    await code.beginArc(id, BARE, arcText(folder, BARE)!, 'canon', {})
    await say('Barely.')
    const bare = await sent()
    await code.finishArc(id)
    check('arc files: one with records and no other files has them listed, and moved at its end', bare.includes('BARE-MARK') && bare.includes('state/Bare week/log.md (') && !/LOG-MARK|more files than/.test(bare) && !existsSync(join(folder, 'state/Bare week')) && !!(await at('scenarios/progress/Bare week/log.md')), bare)

    // ——— Many of them ———
    const LARGE = 'scenarios/Large week.md'
    await put({ [LARGE]: '# Large week\n\nMany places.\n', ...Object.fromEntries(Array.from({ length: 150 }, (_, n) => [`scenarios/Large week/place ${n}.md`, `# Place ${n}\n\n${`## Room ${n}\n\nKeys: room ${n}\n\n${'A wall and a door. '.repeat(20)}\n\n`.repeat(20)}`])) })
    await code.beginArc(id, LARGE, arcText(folder, LARGE)!, 'canon', marks(LARGE))
    const from = performance.now()
    for (let n = 0; n < 5; n++) view()
    const each = (performance.now() - from) / 5
    await say('To room 7.')
    const large = await sent()
    check('arc files: with 150 files the page is as quick, and the list stays short', each < 120 && large.length < 60_000 && large.includes('place 149.md') && large.includes('place 7.md › Place 7 › Room 7'), { each, length: large.length })
    await code.finishArc(id)
  } finally {
    await widen()
    for (const x of mine) await code.deleteSessionForever(x).catch(() => {})
    useTestClaudeCode(standInBefore)
    if (settingsBefore) kvSet('story.settings', settingsBefore)
  }
}
