import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { CodePending, CodeSessionView } from '@shared/code'
import { ARC_STATE, NOW, sealedFile } from '@shared/story'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { roomOf } from './code/openCode'
import { arcText, makeArc, templates } from './code/storyArcs'
import { HOUSE } from './code/storyFolder'
import { kvDelete, kvGet, kvSet } from './db'
import { SPILL } from './showcase'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'
import { TO_CODE } from './testNav'

// Arcs with rules of their own, part of section 68: that one counts only once you have read it, as you
// read it, and only while it is on; that one that isn't canon never touches the story. Then what a
// conversation is told again: where the story stands after each section, when a long one is summarized,
// and how Tasogare works now, for one that began before an update.

type Calls = [string, object][]

export async function arcChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  const home = join(outDir, 'arc-home')
  let folder = join(outDir, 'Reef story')
  const put = async (files: Record<string, string>): Promise<void> => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), text)
    }
  }
  await put({
    'writer.md': 'Plain sentences.\n',
    'index.md': '# Index\n\nThe reef.\n',
    'chapters/Chapter 01.md': 'It began. CHAPTER-MARK\n',
    'state/plot.md': 'The storm is near. PLOT-MARK\n',
    'state/secret-reef.md': 'SECRET-MARK\n',
    'characters/Wren.md': '# Wren\n\nBreathes under water.\n',
    'memory.md': '# Memory\n\nMEMORY-MARK\n',
    'backups/old.md': 'OLD-COPY\n',
    'cover.png': 'not a document'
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
  const at = (rel: string, where = folder): Promise<string | null> => readFile(join(where, rel), 'utf8').catch(() => null)

  // ——— Worked out ———
  check('story: secret folders stay sealed at any depth', sealedFile('State/Secrets/Future.md') && sealedFile('state/secret-plan/part/turn.txt') && !sealedFile('state/now.md'))
  const plain = roomOf({ id: 'x', contextWindow: 400_000 } as never)
  const sooner = roomOf({ id: 'x', contextWindow: 400_000 } as never, 100_000)
  const tiny = roomOf({ id: 'x', contextWindow: 40_000 } as never, 100_000)
  check('arcs: OpenCode is told of less room, never of more', plain?.context === 400_000 && sooner?.context === 132_000 && sooner.output === 32_000 && tiny?.context === 40_000 && roomOf(undefined) === null, { plain, sooner, tiny })
  check('arcs: there are templates to begin with, none of them of a story', templates().length >= 4 && templates().slice(0, 4).every((t) => !t.own))

  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const button = (text: string, within = '.story-view'): Promise<boolean> =>
    js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${within} button`)})].find((x) => (x.getAttribute('aria-label') ?? x.textContent).trim() === ${JSON.stringify(text)}); if (!b || b.disabled) return false; b.click(); return true })()`)
  const fill = (sel: string, value: string): Promise<boolean> =>
    js(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); if (!i) return false; const proto = i.tagName === 'SELECT' ? HTMLSelectElement : i.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement; Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)

  const standInBefore = useTestClaudeCode(null)
  const settingsBefore = kvGet('story.settings')
  const templatesBefore = kvGet('story.arcTemplates')
  const mine: string[] = []
  let id = ''
  const view = (): CodeSessionView => code.openSession(id)
  const until = async (cond: () => boolean, what: string): Promise<void> => {
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      if (cond()) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`Arcs: timed out waiting for ${what} (${view().error ?? ''} ${view().pending?.title ?? ''})`)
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
  const last = async (): Promise<{ message: string; args: string[]; text: string }> => JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').at(-1)!) as { message: string; args: string[]; text: string }
  const sent = async (): Promise<string> => (await last()).message
  const begin = async (): Promise<void> => {
    id = (await code.newSession(null, folder, true))!.id
    mine.push(id)
    code.setStoryOptions(id, { runner: 'claude', billing: 'plan', account: 'main', askSaves: false, choices: false })
    if (!view().story!.trusted) code.agreeToRules(id, false)
  }
  const REEF = 'scenarios/The drowned city.md'
  const RULES = '# The drowned city\n\n## Rules while it is on\nNobody breathes under water. REEF-MARK\n'
  try {
    useTestClaudeCode({ command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } })
    await storyStatus(true)
    await reload()
    await js(`${TO_CODE}`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)
    await begin()
    await ui(`[...document.querySelectorAll('.code-session-item')].some((x) => x.textContent.includes('Reef story'))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((x) => x.textContent.includes('Reef story'))?.click()`)

    // ——— Written up by the model, and read by you ———
    const proposed = await say('An arc.', [['propose_changes', { summary: 'As you asked.', changes: [{ kind: 'write', path: REEF, content: RULES }] }]])
    const shownThen = JSON.stringify(proposed.asked)
    check('arcs: an arc the model writes up is yours to read first, and starts nothing', proposed.asked.length === 1 && /changes nothing by itself/.test(shownThen) && (await at(REEF))?.trim() === RULES.trim() && view().story!.arc === null && /only counts once the author has read and started it/.test(proposed.said[0]), { proposed, has: await at(REEF) })
    const onItsOwn = await say('Write one yourself.', [['write_file', { path: 'scenarios/Own.md', content: '# Own\n' }]], false)
    check('arcs: nor can it put one there without you', onItsOwn.asked.length === 1 && !(await at('scenarios/Own.md')), onItsOwn)
    await say('Well?')
    check("arcs: until it is started, its rules aren't sent", !/REEF-MARK/.test(await sent()))
    const text = arcText(folder, REEF)!
    check('arcs: only a document as you read it is started', /changed while you were reading/.test(await refused(() => code.beginArc(id, REEF, `${text} `, 'canon'))) && /can no longer be read/.test(await refused(() => code.beginArc(id, 'characters/Wren.md', 'x', 'canon'))))

    // ——— On ———
    await button('Arcs')
    await ui(`!!document.querySelector('.story-arcs')`)
    await ui(`[...document.querySelectorAll('.story-arcs button')].some((b) => b.getAttribute('aria-label') === 'Read The drowned city')`)
    await button('Read The drowned city')
    check('arcs: you read it whole before you start it', await ui(`document.querySelector('.story-arc-read pre')?.textContent.includes('REEF-MARK')`))
    await js(`document.querySelectorAll('.story-arc-read input[type="radio"]')[1].click()`)
    check('arcs: one that isn\'t canon says where its copy goes', await ui(`document.querySelector('.story-arc-where')?.textContent.includes('Reef story - The drowned city')`), await js(`document.querySelector('.story-arc-where')?.textContent`))
    await shot('e2e-arcs.png')
    await widen(720)
    await new Promise((r) => setTimeout(r, 400))
    check('arcs: it fits a small window', (await js<unknown[]>(SPILL)).length === 0, await js(SPILL))
    await shot('e2e-arcs-720.png')
    await widen()
    await js(`document.querySelectorAll('.story-arc-read input[type="radio"]')[0].click()`)
    await ui(`[...document.querySelectorAll('.story-arc-read button')].some((b) => b.textContent.trim() === 'Start this arc')`)
    await button('Start this arc')
    check('arcs: it starts with your click, and the page says which is on', (await ui(`[...document.querySelectorAll('.story-finish')].some((b) => b.textContent === 'Arc: The drowned city')`)) && view().story!.arc?.kind === 'canon', view().story!.arc)
    await say('Into the city.')
    const first = await sent()
    await say('Further in.')
    check('arcs: its rules go with your next message, once', /The author has started an arc: "The drowned city"/.test(first) && first.includes('REEF-MARK') && first.includes('It is canon') && !(await sent()).includes('REEF-MARK'), first)

    // ——— What it keeps out of the rest ———
    code.setSettings(id, { permissions: { 'characters/': 'small' } })
    const edit: Calls = [['edit_file', { path: 'characters/Wren.md', old_text: 'Breathes under water.', new_text: 'Drowns like anyone.' }]]
    const tried = await say('Change her.', edit, false)
    check('arcs: while one is on, a change to a document that stays always comes to you', tried.asked.length === 1 && /hold only while it lasts/.test(JSON.stringify(tried.asked)) && (await at('characters/Wren.md'))!.includes('Breathes'), tried)
    await say('Keep count.', [['write_file', { path: ARC_STATE, content: 'Air: 3. AIR-MARK\n' }]])
    code.setSettings(id, { cast: { mode: 'adventure' } })
    await say('Let her act.', [['let_characters_act', { characters: [{ name: 'Wren', documents: [{ path: 'characters/Wren.md' }], situation: 'The water rises.' }] }]])
    const wren = JSON.parse((await readFile(join(home, 'cast.jsonl'), 'utf8').catch(() => '{}')).trim().split('\n').at(-1)!) as { system?: string }
    check('arcs: its rules hold for characters that act for themselves too', wren.system?.includes('REEF-MARK') === true && wren.system.includes('Breathes under water') && /Play the arc's scenario/.test(await sent()), wren.system?.slice(-600))
    code.setSettings(id, { cast: { mode: 'standard' } })
    check('arcs: what changes in it is kept apart', (await at(ARC_STATE))?.includes('AIR-MARK') === true)

    // ——— Its document changes ———
    await put({ [REEF]: `${RULES}\nEverybody can fly. LATER-MARK\n` })
    await mode({ compact: true })
    await say('Long now.')
    await mode({})
    await say('Where were we?')
    const after = await sent()
    check('arcs: after a summary it is told again, as you agreed to it', after.includes('REEF-MARK') && !after.includes('LATER-MARK') && after.includes('AIR-MARK') && view().story!.arc?.changed === true, after)
    await code.beginArc(id, REEF, arcText(folder, REEF)!, 'alternate')
    await say('On.')
    check('arcs: the changed one counts once you have read it, and stays canon', (await sent()).includes('LATER-MARK') && view().story!.arc?.changed === false && view().story!.arc?.kind === 'canon')
    await makeArc(folder, 'Second', 'Empty')
    check('arcs: one at a time', /still on/.test(await refused(() => code.beginArc(id, 'scenarios/Second.md', arcText(folder, 'scenarios/Second.md')!, 'canon'))))

    // ——— Over ———
    await button('Arc: The drowned city')
    if (!(await js<boolean>(`!!document.querySelector('.story-arcs')`))) await js(`document.querySelector('.story-arc-button').click()`)
    await ui(`!!document.querySelector('.story-arc-on')`)
    await button('End the arc', '.story-arcs')
    await ui(`[...document.querySelectorAll('.story-arcs button')].some((b) => b.textContent.trim() === 'End it')`)
    await button('End it', '.story-arcs')
    check('arcs: you end it, after being asked', (await ui(`[...document.querySelectorAll('.story-finish')].some((b) => b.textContent === 'Arcs')`)) && view().story!.arc === null)
    check('arcs: its progress is put beside it, out of the tracking notes', !existsSync(join(folder, ARC_STATE)) && (await at('scenarios/progress/The drowned city.md'))?.includes('AIR-MARK') === true)
    await say('Home.')
    const over = await sent()
    await say('And rest.')
    check('arcs: the model hears once that it is over', /The author has ended the arc/.test(over) && !over.includes('REEF-MARK') && !/ended the arc/.test(await sent()), over)
    const freely = await say('Change her now.', [['edit_file', { path: 'characters/Wren.md', old_text: 'Breathes under water.', new_text: 'Breathes under water, still.' }]])
    check('arcs: and what you opened is open again', freely.asked.length === 0 && (await at('characters/Wren.md'))!.includes('still'), freely)

    // ——— Templates ———
    code.keepArcTemplate(id, REEF)
    const own = templates().find((t) => t.own)
    const made = await code.newArc(id, 'The glass reef', own?.name ?? '')
    check('arcs: one of yours is a template for others, under a new name', own?.name === 'The drowned city' && (await at(made.path))!.startsWith('# The glass reef\n') && (await at(made.path))!.includes('LATER-MARK'), { own, made: made.path })
    check('arcs: an arc is never written over by another', /already an arc/.test(await refused(() => code.newArc(id, 'The glass reef', 'Empty'))))
    code.dropArcTemplate(id, 'The drowned city')
    check('arcs: a template of yours can be taken off', !templates().some((t) => t.own) && existsSync(join(folder, made.path)))

    // ——— Not canon: in a copy ———
    const before = { chapter: await at('chapters/Chapter 01.md'), entries: view().entries.length, id }
    code.setSettings(id, { memory: 'memory.md' })
    const aside = await code.beginArc(id, made.path, arcText(folder, made.path)!, 'alternate')
    mine.push(aside.id)
    const copy = aside.folder
    check('arcs: one that goes its own way is a session of its own, in a copy beside the story', aside.id !== id && basename(copy) === 'Reef story - The glass reef' && aside.story!.arc?.kind === 'alternate' && view().story!.arc === null && view().entries.length === before.entries, { copy, arc: aside.story!.arc })
    check('arcs: the copy has the story up to here, and its notes', (await at('chapters/Chapter 01.md', copy)) === before.chapter && !!(await at('state/plot.md', copy)) && !!(await at('memory.md', copy)) && !!(await at('state/secret-reef.md', copy)))
    check('arcs: and leaves out what is no document of the story', !existsSync(join(copy, 'backups')) && !existsSync(join(copy, 'cover.png')) && !existsSync(`${copy} (being copied)`))
    check('arcs: what you agreed to and set holds in the copy', aside.story!.trusted && aside.story!.settings.permissions['characters/'] === 'small' && aside.story!.model === view().story!.model, aside.story!.settings)
    id = aside.id
    await say('Into the glass.', [['write_draft', { text: 'GLASS-SCENE.' }], ['save_section', { chapter: 'Chapter 01', now: 'On the reef.' }]])
    check('arcs: what is written there stays there', (await at('chapters/Chapter 01.md', copy))!.includes('GLASS-SCENE') && (await at('chapters/Chapter 01.md')) === before.chapter && /another way the story could have gone/.test(await readFile(join(home, 'requests.jsonl'), 'utf8')))
    id = before.id
    const alone = await code.beginArc(id, made.path, arcText(folder, made.path)!, 'standalone')
    mine.push(alone.id)
    check('arcs: one by itself has the people, and nothing that has happened', basename(alone.folder) === 'Reef story - The glass reef 2' && !!(await at('characters/Wren.md', alone.folder)) && !existsSync(join(alone.folder, 'chapters/Chapter 01.md')) && !existsSync(join(alone.folder, 'state/plot.md')) && !existsSync(join(alone.folder, 'state/secret-reef.md')) && !existsSync(join(alone.folder, 'memory.md')), alone.folder)

    // ——— Where the story stands, after each section ———
    let bells = 0
    const section = (more: object): Calls => [['write_draft', { text: `The bell rang ${++bells} times.` }], ['save_section', { chapter: 'Chapter 01', ...more }]]
    await say('Write.', section({ now: 'Dawn, third day. Wren by the bell. NOW-ONE' }))
    check('now: where the story stands is kept with the section', (await at(NOW))?.includes('NOW-ONE') === true && (await at(NOW))!.includes('At the end of Chapter 01'), await at(NOW))
    await say('Write.', section({ now: 'Noon. Wren at sea. NOW-TWO' }))
    check('now: and is new with the next', (await at(NOW))!.includes('NOW-TWO') && !(await at(NOW))!.includes('NOW-ONE'))
    await code.undo(id, false)
    check('now: undoing the section puts it back', (await at(NOW))!.includes('NOW-ONE'), await at(NOW))
    const without = await say('Write.', section({}))
    check('now: a section without it is saved all the same, and the model is reminded', /Where the story stands wasn't given/.test(without.said[1]) && (await at(NOW))!.includes('NOW-ONE') && view().error === null, without.said)
    code.setSettings(id, { permissions: { [NOW]: 'locked' } })
    const closed = await say('Write.', section({ now: 'NOW-THREE' }))
    check('now: a lock of yours on it holds', !(await at(NOW))!.includes('NOW-THREE') && /keeps state\/now\.md for themselves/.test(closed.said[1]), closed.said)
    code.setSettings(id, { permissions: {} })

    // ——— When a long conversation is summarized ———
    const flag = async (): Promise<string> => {
      const { args } = await last()
      const i = args.findIndex((a) => a.startsWith('--settings'))
      return i < 0 ? '' : args[i].includes('=') ? args[i] : args[i + 1]
    }
    const none = await flag()
    code.setSettings(id, { summarizeAt: 150_000 })
    await say('On.')
    const set = await flag()
    code.setSettings(id, { summarizeAt: 5 })
    const least = view().story!.settings.summarizeAt
    code.setSettings(id, { summarizeAt: 0 })
    await say('On.')
    check('summary: Claude Code is told of your size, and of none when it is to decide', !none.includes('autoCompactWindow') && set.includes('"autoCompactWindow":183000') && least === 70_000 && !(await flag()).includes('autoCompactWindow'), { none, set, least })
    check('summary: the size is yours to choose on the page', await js(`(() => { const s = document.querySelector('select[aria-label="When a long conversation is summarized"]'); return !!s && s.options.length >= 6 })()`))

    // ——— A conversation from before an update ———
    await begin()
    await say('Hello.')
    const key = `code.story.system.${id}`
    const system = kvGet<string>(key)!
    check('update: a new conversation has the instructions from the start, and is told of no update', system.includes(HOUSE) && !/Tasogare was updated/.test(await sent()))
    kvSet(key, system.replace(HOUSE, 'You write with the author. OLD-HOUSE'))
    await say('Still here?')
    const told = await sent()
    await say('And now?')
    const then = await sent()
    check('update: one from before is told how it works now, once', /Tasogare was updated since this conversation began/.test(told) && told.includes('let_characters_act') && !/Tasogare was updated/.test(then) && view().error === null, told.slice(0, 600))
    check('update: what it began with stays as it was, so the cache holds', (view().story!.cached ?? 0) > 0.5 && kvGet<string>(key)!.includes('OLD-HOUSE'), view().story!.cached)
    await mode({ compact: true })
    await say('Long now.')
    await mode({})
    await say('Where were we?')
    check('update: after a summary it is told again', /Tasogare was updated/.test(await sent()))
    const users = view().entries.flatMap((e, i) => (e.kind === 'user' ? [i] : []))
    await code.sendAgain(id, users[1], 'Still here, again?')
    await until(() => !view().running, 'the other version')
    check('update: and so is a version that begins before it was told', /Tasogare was updated/.test(await sent()))
  } finally {
    await widen()
    for (const x of mine) await code.deleteSession(x).catch(() => {})
    useTestClaudeCode(standInBefore)
    if (settingsBefore) kvSet('story.settings', settingsBefore)
    if (templatesBefore) kvSet('story.arcTemplates', templatesBefore)
    else kvDelete('story.arcTemplates')
  }
}
