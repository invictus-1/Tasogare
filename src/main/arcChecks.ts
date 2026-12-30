import { existsSync, readdirSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { CodePending, CodeSessionView } from '@shared/code'
import { ARC_STATE, MOST_ARC, NOW, sealedFile, type StoryAgent } from '@shared/story'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { roomOf } from './code/openCode'
import { agentAnswer, onlyWritten, whyNot } from './code/storyAgents'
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

    // ——— Taken back before anything was sent in it (3.6.0) ———
    const cancelIn = (within: string): Promise<boolean> => ui(`[...document.querySelectorAll('${within} button')].some((b) => b.textContent.trim() === 'Cancel the arc' && !b.disabled)`)
    const line = (): boolean => view().entries.some((e) => e.kind === 'note' && /started the arc|changed rules of the arc/.test(e.text))
    const mayCancel = (await cancelIn('.story-left')) && line()
    const seen = await ui(`(() => { const b = [...document.querySelectorAll('.story-left button')].find((x) => x.textContent.trim() === 'Cancel the arc')?.getBoundingClientRect(); return !!b && document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.textContent.trim() === 'Cancel the arc' })()`)
    check('arcs: the chat shows it at once, without being scrolled', seen)
    await shot('e2e-arc-cancel.png')
    await button('Cancel the arc', '.story-left')
    const gone = await ui(`[...document.querySelectorAll('.story-finish')].some((b) => b.textContent === 'Arcs') && !document.querySelector('.story-left')`)
    check('arcs: one you started by mistake is taken back in the chat, and its line goes with it', mayCancel && gone && view().story!.arc === null && !line(), { mayCancel, gone, arc: view().story!.arc })
    await say('Not into the city.')
    check('arcs: the model never hears of one that was taken back', !/REEF-MARK|started an arc|ended the arc/.test(await sent()), await sent())
    await code.beginArc(id, REEF, text, 'canon')
    await code.beginArc(id, REEF, text, 'canon')
    await ui(`[...document.querySelectorAll('.story-finish')].some((b) => b.textContent === 'Arc: The drowned city')`)
    if (!(await js<boolean>(`!!document.querySelector('.story-arcs')`))) await js(`document.querySelector('.story-arc-button').click()`)
    const inSheet = await cancelIn('.story-arc-on')
    const noEnd = await js<boolean>(`![...document.querySelectorAll('.story-arc-on button')].some((b) => b.textContent.trim() === 'End the arc')`)
    await button('Cancel the arc', '.story-arc-on')
    const goneToo = await ui(`[...document.querySelectorAll('.story-finish')].some((b) => b.textContent === 'Arcs')`)
    check('arcs: and among the arcs, where nothing is left of it either', inSheet && noEnd && goneToo && view().story!.arc === null && !line() && !!(await at(REEF)), { inSheet, noEnd, goneToo })
    await button('Done', '.story-arcs')
    await code.beginArc(id, REEF, text, 'canon')
    await say('Into the city.')
    check('arcs: once something was sent in it, it is ended and no longer cancelled', view().story!.arcUnsent === undefined && /already sent/.test(await refused(() => code.cancelArc(id))) && view().story!.arc !== null)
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
    const change = (content: string): Calls => [['propose_changes', { summary: 'As you asked.', changes: [{ kind: 'write', path: REEF, content }] }]]
    const refusedEdit = await say('Make it harder.', change(`${RULES}\nNobody sleeps. NO-MARK\n`), false)
    await say('And now?')
    check('arcs: a change to the one that is on is asked for, and a no keeps it as it was', refusedEdit.asked.length === 1 && /With your yes the model goes by the new version/.test(JSON.stringify(refusedEdit.asked)) && !(await at(REEF))!.includes('NO-MARK') && !/NO-MARK|REEF-MARK/.test(await sent()) && view().story!.arc?.changed === false, refusedEdit)
    const scope = view().story!.agentBook?.scope
    const EDITED = `${RULES}\nA rope holds for three dives. EDIT-MARK\n`
    const edited = await say('Give them ropes.', change(EDITED))
    check('arcs: your yes to a change is a yes to the new version, and the model is told so', edited.asked.length === 1 && view().story!.arc?.changed === false && /The author agreed to the new version/.test(edited.said[0]) && !/only counts once the author/.test(edited.said[0]), edited.said)
    check('arcs: agents that belong to the arc stay with it when its document changes', !!scope && view().story!.agentBook?.scope === scope, [scope, view().story!.agentBook?.scope])
    await say('Down again.')
    const nextNote = await sent()
    await say('Deeper.')
    check('arcs: the change you approved goes with the next message, once', nextNote.includes('EDIT-MARK') && nextNote.includes('REEF-MARK') && !(await sent()).includes('EDIT-MARK') && view().story!.arc?.kind === 'canon', nextNote)
    const summary = async (): Promise<string> => {
      await mode({ compact: true })
      await say('Long now.')
      await mode({})
      await say('Where were we?')
      return sent()
    }
    const after = await summary()
    check('arcs: after a summary it is told again, with the change you approved', after.includes('REEF-MARK') && after.includes('EDIT-MARK') && after.includes('AIR-MARK'), after)
    const here = id
    await begin()
    await say('A new day.')
    const elsewhere = await sent()
    id = here
    check('arcs: and so it is in a new conversation', elsewhere.includes('REEF-MARK') && elsewhere.includes('EDIT-MARK') && elsewhere.includes('It is canon'), elsewhere)
    const oneLine = await say('Two dives only.', [['edit_file', { path: REEF, old_text: 'three dives', new_text: 'two dives' }], ['suggest_arc_end', {}]])
    const asksEnd = view().story!.suggestedEnd
    if (asksEnd) await code.finishArc(id, asksEnd, true)
    await say('Down.')
    check('arcs: a yes to a single edit counts too, and it is still the same arc, whose end can be suggested', oneLine.asked.length === 1 && /The author agreed to the new version/.test(oneLine.said[0]) && !!asksEnd && (await sent()).includes('two dives'), oneLine)

    // A change nobody was asked about waits for you, where you see it.
    const LATER = `${RULES}\nEverybody can fly. LATER-MARK\n`
    const waits = `!!document.querySelector('.story-arc-changed')`
    const noneYet = !(await js<boolean>(waits))
    await put({ [REEF]: LATER })
    await js(`window.dispatchEvent(new Event('focus'))`)
    const seenAtOnce = await ui(waits)
    await new Promise((r) => setTimeout(r, 600))
    await shot('e2e-arc-waits.png')
    const unread = await summary()
    check('arcs: a change made outside waits for your yes, and says so above the message box', noneYet && seenAtOnce && (await js<boolean>(waits)) && view().story!.arc?.changed === true && unread.includes('two dives') && !unread.includes('LATER-MARK'), { noneYet, seenAtOnce, unread })
    const onTop = await say('Add a bell.', [['edit_file', { path: REEF, old_text: 'LATER-MARK', new_text: 'LATER-MARK BELL-MARK' }]])
    await say('Listen.')
    check('arcs: a yes to a change on top of it says nothing about what you have not read', onTop.asked.length === 1 && !/With your yes|with your yes/.test(JSON.stringify(onTop.asked)) && /until they read the new one/.test(onTop.said[0]) && view().story!.arc?.changed === true && !(await sent()).includes('BELL-MARK'), onTop)
    await ui(waits)
    await button('Read the changes')
    const readIt = await ui(`document.querySelector('.story-arc-read')?.textContent.includes('BELL-MARK')`)
    await button('Use it as it is now', '.story-arcs')
    await ui(`!document.querySelector('.story-arc-read')`)
    await button('Done', '.story-arcs')
    const goneAfter = await ui(`!document.querySelector('.story-arc-changed')`)
    await say('On.')
    const taken = await sent()
    check('arcs: the changed one counts once you have read it there, and stays canon', readIt && goneAfter && taken.includes('LATER-MARK') && taken.includes('BELL-MARK') && view().story!.arc?.changed === false && view().story!.arc?.kind === 'canon' && view().story!.agentBook?.scope === scope, { readIt, goneAfter, taken })
    await put({ [REEF]: EDITED })
    await say('Back up.')
    const oldAgain = await sent()
    check('arcs: put back to a version you agreed to in it, that one holds again', oldAgain.includes('EDIT-MARK') && !oldAgain.includes('LATER-MARK') && view().story!.arc?.changed === false, oldAgain)
    // A long one is kept whole. One that is too long is refused before you are asked, as your yes couldn't count.
    const long = (length: number): string => `${EDITED}${'The tide turns again. '.repeat(10_000)}`.slice(0, length - 10) + ' LONG-MARK'
    const longer = await say('Write it all down.', change(long(MOST_ARC)))
    await say('Swim.')
    const longNote = await sent()
    check('arcs: a document as long as it can be counts with your yes, and goes whole', longer.asked.length === 1 && view().story!.arc?.changed === false && longNote.includes('EDIT-MARK') && longNote.includes('LONG-MARK'), [longer.said, longNote.length])
    const pastMost = await say('More.', change(long(MOST_ARC + 1)))
    const pastLine = await say('One more.', [['edit_file', { path: REEF, old_text: 'LONG-MARK', new_text: 'LONG-MARKS' }]])
    check('arcs: one that would be too long is refused before you are asked', !pastMost.asked.length && !pastLine.asked.length && /at most 200,000/.test(pastMost.said[0]) && /at most 200,000/.test(pastLine.said[0]) && (await at(REEF)) === long(MOST_ARC) && view().story!.arc?.changed === false, [pastMost, pastLine])
    await put({ [REEF]: LATER })
    await code.beginArc(id, REEF, arcText(folder, REEF)!, 'canon')
    await makeArc(folder, 'Second', 'Empty')
    check('arcs: one at a time', /still on/.test(await refused(() => code.beginArc(id, 'scenarios/Second.md', arcText(folder, 'scenarios/Second.md')!, 'canon'))))

    // ——— Over ———
    await button('Arc: The drowned city')
    if (!(await js<boolean>(`!!document.querySelector('.story-arcs')`))) await js(`document.querySelector('.story-arc-button').click()`)
    await ui(`!!document.querySelector('.story-arc-on')`)
    const pressOn = (name: string): Promise<void> => js(`(() => { const b = [...document.querySelectorAll('.story-arcs button')].find((x) => x.textContent.trim() === ${JSON.stringify(name)}); b.focus(); b.click() })()`)
    await pressOn('End the arc')
    const holds = await ui(`document.activeElement?.matches('[role="group"][aria-label="End the arc?"]')`)
    await pressOn('Keep going')
    check('arcs: the question to end it takes the keyboard, and a no gives it back to its button', holds && (await ui(`document.activeElement?.textContent.trim() === 'End the arc'`)), { holds, at: await js(`document.activeElement?.outerHTML.slice(0, 200)`) })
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

    // ——— Bold words in a scene look as they do in a chat (3.1.7) ———
    await say('Ring it.', [['write_draft', { text: 'The **BOLD-MARK** bell and the *ITALIC-MARK* tide.\n\n# Elsewhere\n\nThe light went out.' }]])
    await ui(`!!document.querySelector('.story-scene-body strong')`)
    const boldLook = await js<Record<string, string>>(`(() => { const b = document.querySelector('.story-scene-body strong'), i = document.querySelector('.story-scene-body em'), body = b && b.closest('.story-scene-body'); const st = (x) => x ? getComputedStyle(x) : null; return { bold: st(b)?.color, weight: st(b)?.fontWeight, italic: st(i)?.color, heading: st(document.querySelector('.story-scene-body h1'))?.color, body: st(body)?.color, family: st(b)?.fontFamily, setting: document.documentElement.dataset.boldColor ?? '' } })()`)
    await writeFile(join(home, 'bold-look.json'), JSON.stringify(boldLook))
    await js(`document.querySelector('.story-scene-body strong')?.scrollIntoView({ block: 'center' })`)
    await shot('e2e-story-bold.png')
    // The documents opened beside the story take them too (the panel is outside the thread).
    const panelLook = await js<Record<string, string>>(`(() => { const host = document.createElement('div'); host.className = 'story-panel-body'; host.innerHTML = '<div class="md story-doc"><p>a <strong>b</strong> <em>c</em></p></div>'; document.body.append(host); const st = (s) => getComputedStyle(host.querySelector(s)).color; const r = { bold: st('strong'), italic: st('em'), body: st('p') }; host.remove(); return r })()`)
    check('story: bold and italic words in a document beside the story take the theme colours too', panelLook.bold !== panelLook.body && panelLook.italic !== panelLook.body, panelLook)
    check('story: bold words and headings in a scene take the theme colour for bold, as in a chat', !!boldLook.bold && boldLook.bold !== boldLook.body && Number(boldLook.weight) >= 600 && boldLook.italic !== boldLook.body && boldLook.heading === boldLook.bold, boldLook)

    // ——— Several files in one call (3.1.9) ———
    const severalRead = await say('Read up.', [['read_files', { files: [{ path: 'characters/Wren.md' }, { path: 'memory.md' }, { path: 'nowhere.md' }] }]])
    const readLines = view().entries.filter((e) => e.kind === 'tool' && /^Read (Wren|memory)$/.test(e.title)).length
    check('story: the writer can read several files in one call, each under its own line, one missing said so', /=== characters\/Wren\.md ===\n# Wren/.test(severalRead.said[0] ?? '') && /=== memory\.md ===[\s\S]*MEMORY-MARK/.test(severalRead.said[0] ?? '') && /=== nowhere\.md \(could not be read\) ===/.test(severalRead.said[0] ?? '') && readLines >= 2, { said: severalRead.said[0]?.slice(0, 600), readLines })
    await code.setSettings(id, { readMany: false })
    const one = await say('One at a time.', [['read_files', { files: [{ path: 'memory.md' }] }]])
    const stillOffered = (await last()).text.includes('read_files')
    await code.setSettings(id, { readMany: true })
    check('story: turned off, it is told to read one at a time, and the tool stays offered so the cache holds', /one at a time with read_file/.test(one.said[0] ?? '') && stillOffered, one.said)

    // ——— A click outside closes it (3.1.2) ———
    const press = (sel: string): Promise<unknown> => js(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`)
    if (!(await js<boolean>(`!!document.querySelector('.story-arcs')`))) await js(`document.querySelector('.story-arc-button').click()`)
    await ui(`!!document.querySelector('.story-arcs')`)
    await press('.story-arcs .story-accounts-head')
    const stays = await js<boolean>(`!!document.querySelector('.story-arcs')`)
    await press('body')
    check('arcs: a click inside the Arcs window keeps it open; a click outside closes it, as a menu does', stays && (await ui(`!document.querySelector('.story-arcs')`)))
    await js(`document.querySelector('.story-agents-button').click()`)
    await ui(`!!document.querySelector('.story-agents')`)
    await press('body')
    check('agents: the Custom agents window closes on a click outside it too', await ui(`!document.querySelector('.story-agents')`))

    // ——— Templates ———
    code.keepArcTemplate(id, REEF)
    const own = templates().find((t) => t.own)
    const made = await code.newArc(id, 'The glass reef', own?.name ?? '')
    check('arcs: one of yours is a template for others, under a new name', own?.name === 'The drowned city' && (await at(made.path))!.startsWith('# The glass reef\n') && (await at(made.path))!.includes('LATER-MARK'), { own, made: made.path })
    check('arcs: an arc is never written over by another', /already an arc/.test(await refused(() => code.newArc(id, 'The glass reef', 'Empty'))))
    code.dropArcTemplate(id, 'The drowned city')
    check('arcs: a template of yours can be taken off', !templates().some((t) => t.own) && existsSync(join(folder, made.path)))

    // ——— Put away and brought back (0008) ———
    const SECOND = 'scenarios/Second.md'
    const secondWas = await at(SECOND)
    const shownSecond = arcText(folder, SECOND)!
    const changedAway = await refused(() => code.changeArcArchive(id, SECOND, `${shownSecond} `))
    let shelf = await code.changeArcArchive(id, SECOND, shownSecond)
    const kept = (shelf.archived ?? []).find((x) => x.name === 'Second.md')
    const keptText = kept ? await readFile(join(folder, 'backups/removed-arcs', kept.id, 'Second.md.saved'), 'utf8').catch(() => null) : null
    check('arcs: one you aren\'t using is put away as you read it, word for word, out of the list', /changed/.test(changedAway) && !existsSync(join(folder, SECOND)) && !!kept && keptText === secondWas && !shelf.arcs.some((x) => x.path === SECOND), { changedAway, shelf })
    await writeFile(join(folder, SECOND), 'ANOTHER-SECOND\n')
    const both = await refused(() => code.changeArcArchive(id, kept!.id))
    check('arcs: it is never brought back over one of the same name, and both are kept', /already exists/.test(both) && (await at(SECOND)) === 'ANOTHER-SECOND\n' && (code.storyArcs(id).archived ?? []).some((x) => x.id === kept!.id), both)
    await rm(join(folder, SECOND))
    shelf = await code.changeArcArchive(id, kept!.id)
    const removedDir = join(folder, 'backups/removed-arcs')
    check('arcs: and brought back as it was, its copy kept aside', (await at(SECOND)) === secondWas && !(shelf.archived ?? []).length && shelf.arcs.some((x) => x.path === SECOND) && readdirSync(removedDir).some((d) => d.startsWith('restored-')), shelf)

    // ——— Written up from your idea, or pasted (0009) ———
    const TIDE = 'scenarios/The tide gate.md'
    await mode({ says: '# The tide gate\n\nThe gate opens at low water. TIDE-MARK\n' })
    const drafted = await code.writeArcDraft(id, 'The tide gate', templates()[0].name, 'Wren finds a gate that opens only at low water.')
    const draftAsk = (await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { message?: string; text?: string }).at(-1)
    check('arcs: the model drafts one from your idea, and nothing is written until you save it', drafted.includes('TIDE-MARK') && !existsSync(join(folder, TIDE)) && JSON.stringify(draftAsk).includes('opens only at low water'), { drafted, draftAsk })
    await mode({ says: ' ' })
    const copied = await refused(() => code.writeArcDraft(id, 'The tide gate', templates()[0].name, 'Wren finds a gate.'))
    await mode({})
    check('arcs: a draft with nothing in it is refused, and nothing is written', !!copied && !existsSync(join(folder, TIDE)), copied)
    const savedArc = await code.saveWrittenArc(id, 'The tide gate', drafted)
    check('arcs: the draft is saved as you read it, under its name', savedArc.path === TIDE && (await at(TIDE)) === drafted && savedArc.arcs.arcs.some((x) => x.path === TIDE), savedArc.path)
    check('arcs: a saved arc is never written over', /taken/.test(await refused(() => code.saveWrittenArc(id, 'The tide gate', 'Other words.'))) && (await at(TIDE)) === drafted)
    check('arcs: a pasted one that is too long is refused whole, never cut short', /200,?000/.test(await refused(() => code.saveWrittenArc(id, 'Too long', '# Too long\n'.padEnd(MOST_ARC + 1, 'x')))) && (await at('scenarios/Too long.md')) === null)
    const pasted = await code.saveWrittenArc(id, 'Pasted shoals', '# Pasted shoals\n\nSHOAL-MARK\n')
    check('arcs: one you paste in is saved the same way, with no model asked', (await at(pasted.path)) === '# Pasted shoals\n\nSHOAL-MARK\n', pasted.path)

    // ——— An ending the author decides (0010) ———
    const noArc = await say('Is anything on?', [['suggest_arc_end', {}]])
    check('arcs: with no arc on, the model has no ending to suggest', /no matching active arc/.test(noArc.said[0] ?? '') && !view().story!.suggestedEnd, noArc.said)
    await code.beginArc(id, TIDE, arcText(folder, TIDE)!, 'canon')
    await say('Begin.')
    const suggested = await say('The gate shut.', [['suggest_arc_end', {}]])
    const endKey = view().story!.suggestedEnd ?? ''
    check('arcs: the model may only suggest an ending; the arc stays on', !!endKey && view().story!.arc?.name === 'The tide gate' && suggested.asked.length === 0, { endKey, arc: view().story!.arc })
    // The question waits while the Arcs sheet is open, so close it as you would.
    if (await js<boolean>(`!!document.querySelector('.story-arcs')`)) await js(`document.querySelector('.story-arc-button').click()`)
    check('arcs: and the page asks you', await ui(`!!document.querySelector('.story-arc-question') && document.querySelector('.story-arc-question').textContent.includes('The tide gate')`), await js(`({ sheet: !!document.querySelector('.story-arcs'), title: document.querySelector('.story-view .chat-title, .code-title')?.textContent, finish: [...document.querySelectorAll('.story-finish')].map((b) => b.textContent), dialogs: [...document.querySelectorAll('[role=dialog]')].map((d) => d.className) })`))
    // In a wide window the question stays a card as wide as the box under it, its buttons beside its words.
    const arcCard = await js<{ card: number; box: number; gap: number; wide: number }>(`(() => { const q = document.querySelector('.story-arc-question'), box = document.querySelector('.story-view .tw-composer'), words = q.firstElementChild.getBoundingClientRect(), row = q.querySelector('.story-account-row').getBoundingClientRect(), c = q.getBoundingClientRect(); return { card: Math.round(c.width), box: Math.round(box.getBoundingClientRect().width), gap: Math.round(row.left - words.right), wide: innerWidth } })()`)
    check('arcs: the question is a card as wide as the box, with its buttons beside its words', arcCard.card <= arcCard.box + 2 && arcCard.gap < 40 && arcCard.card < arcCard.wide - 100, arcCard)
    await shot('e2e-arc-question.png')
    const wrongKey = await refused(() => code.finishArc(id, `${endKey}x`, false))
    await code.finishArc(id, endKey, true)
    check('arcs: "Keep going" keeps it, and an answer to another arc is refused', /changed/.test(wrongKey) && view().story!.arc?.name === 'The tide gate' && !view().story!.suggestedEnd && (await ui(`!document.querySelector('.story-arc-question')`)), wrongKey)
    await say('Now it ends.', [['suggest_arc_end', {}]])
    await code.finishArc(id, view().story!.suggestedEnd ?? '', false)
    check('arcs: "End arc" ends it, as your answer', view().story!.arc === null && !view().story!.suggestedEnd)
    await say('After.')

    // ——— Custom agents (0011) ———
    const tracked = async (): Promise<{ name: string; system: string; text: string; tools: number }[]> =>
      (await readFile(join(home, 'cast.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { name: string; system: string; text: string; tools: number })
    const noAgent = await say('Anyone keeping track?', [['consult_story_agent', { name: 'Tide clerk' }]])
    check('agents: the tool to ask one is always there, and says when none is on', (await last()).text.includes('consult_story_agent') && /No custom agent is active/.test(noAgent.said[0] ?? '') && !/custom agents/.test(await sent()), noAgent.said)
    const book = (): NonNullable<CodeSessionView['story']>['agentBook'] => view().story!.agentBook
    const agent = (over: Partial<StoryAgent> = {}): StoryAgent => ({ id: '', version: '', name: 'Tide clerk', job: 'Track the tides at the gate.', when: 'needed', scope: '', seconds: 30, model: '', share: true, tracker: 'TRACK-ONE', ...over })
    await mode({ cast: { Designer: { says: 'Track each tide and who saw it. JOB-MARK' } } })
    const job = await code.designStoryAgent(id, 'Keep the tides straight.')
    check('agents: a draft that ignores the form is all instructions, and nothing is saved', /JOB-MARK/.test(job.job) && job.name === '' && job.when === 'manual' && !book()?.agents.length, job)
    await mode({ cast: { Designer: { says: 'NAME: **Bell ringer**\nRUNS: every hour\nINSTRUCTIONS:\nRing the hours and note who hears. FORM-MARK' } } })
    const whole = await code.designStoryAgent(id, 'Someone to ring the hours.')
    check('agents: from your idea the model drafts the whole agent, its name, when it runs and its instructions', whole.name === 'Bell ringer' && whole.when === 'every' && /^Ring the hours[\s\S]*FORM-MARK$/.test(whole.job) && !book()?.agents.length, whole)
    await code.updateStoryAgent(id, { type: 'save', storyKey: book()!.storyKey, agent: agent() })
    await say('With a clerk now.')
    const toldOf = await sent()
    await say('And again.')
    check('agents: one that is on goes with your next message, its job and shared tracker once', toldOf.includes('Track the tides at the gate.') && toldOf.includes('TRACK-ONE') && !(await sent()).includes('TRACK-ONE'), toldOf.slice(-800))
    await mode({ cast: { Tracker: { says: 'TRACK-TWO: low water at dusk.' } } })
    const asked = await say('Ask the clerk.', [['consult_story_agent', { name: 'Tide clerk' }]])
    const clerk = (await tracked()).filter((x) => x.name === 'Tracker').at(-1)
    const twice = await say('Ask it twice.', [['consult_story_agent', { name: 'Tide clerk' }], ['consult_story_agent', { name: 'Tide clerk' }]])
    const changedTold = await sent()
    check('agents: the writer can ask one by name, once a message', /TRACK-TWO/.test(asked.said[0] ?? '') && /TRACK-TWO/.test(twice.said[0] ?? '') && /already consulted this turn/.test(twice.said[1] ?? ''), { asked: asked.said, twice: twice.said })
    check('agents: it sees its tracker and the message, and nothing of the folder or a tool', !!clerk && clerk.text.includes('TRACK-ONE') && clerk.text.includes('Ask the clerk.') && !/SECRET-MARK|PLOT-MARK|MEMORY-MARK|CHAPTER-MARK/.test(clerk.text) && clerk.tools === 0, clerk && { text: clerk.text.slice(0, 400), tools: clerk.tools })
    const clerkNow = book()!.agents[0]
    check('agents: what it found is clerkNow once the reply is done, and you are told', /TRACK-TWO/.test(clerkNow.tracker) && clerkNow.previous === 'TRACK-ONE' && view().entries.some((e) => e.kind === 'note' && /Tide clerk updated its tracker/.test(e.text)), clerkNow)
    await say('Carry on.')
    const quiet = await sent()
    await code.updateStoryAgent(id, { type: 'undo', id: clerkNow.id, version: clerkNow.version, storyKey: book()!.storyKey })
    check('agents: a changed tracker goes with the next message, once, and undo puts the last one back', changedTold.includes('TRACK-TWO') && !quiet.includes('TRACK-TWO') && book()!.agents[0].tracker === 'TRACK-ONE', changedTold.slice(-400))
    const stale = await refused(() => code.updateStoryAgent(id, { type: 'undo', id: clerkNow.id, version: clerkNow.version, storyKey: book()!.storyKey }))
    const many = await refused(async () => {
      for (const n of ['Two', 'Three', 'Four', 'Five']) await code.updateStoryAgent(id, { type: 'save', storyKey: book()!.storyKey, agent: agent({ name: `Clerk ${n}`, when: 'every', tracker: '' }) })
    })
    check('agents: a change to an agent that changed since is refused, and only four run by themselves', /changed/.test(stale) && /four automatic/.test(many) && book()!.agents.length === 4, { stale, many, n: book()!.agents.length })
    for (const a of book()!.agents) await code.updateStoryAgent(id, { type: 'save', storyKey: book()!.storyKey, agent: { ...a, when: 'off' } })
    // Longer limits and none at all (3.1.2): each is kept as chosen, and one the page doesn't offer is refused.
    const timed = async (seconds: number): Promise<number | string> => {
      const a = book()!.agents.at(-1)!
      return code.updateStoryAgent(id, { type: 'save', storyKey: book()!.storyKey, agent: { ...a, seconds } }).then(() => book()!.agents.at(-1)!.seconds, (err: Error) => err.message)
    }
    const times = [await timed(1800), await timed(0), await timed(45)]
    await timed(60)
    check('agents: a time limit of up to 30 minutes, or none at all, is kept; one not offered is refused', times[0] === 1800 && times[1] === 0 && typeof times[2] === 'string', times)
    // Notes for the writer, the draft and the files you chose (3.1.5).
    const two = agentAnswer('NOTES:\nToo tidy for day three.\nTRACKER:\nNO_CHANGE', 'OLD')
    const nothing = agentAnswer('NOTES:\nNOTHING_TO_ADD\r\nTRACKER:\nHEAT: 2', 'OLD')
    const oldForm = agentAnswer('HEAT: 3', 'OLD')
    check('agents: an answer gives notes and its tracker; "nothing to add" and "no change" are said outright; the tracker alone still counts', two.notes === 'Too tidy for day three.' && two.tracker === 'OLD' && nothing.notes === '' && nothing.tracker === 'HEAT: 2' && oldForm.tracker === 'HEAT: 3' && oldForm.notes === '', { two, nothing, oldForm })
    {
      const at = (over: Partial<StoryAgent>): StoryAgent => agent({ id: 'w-' + (over.name ?? ''), version: 'v', ...over })
      const shelf = { storyKey: 'k', scope: 'arc-now', agents: [at({ name: 'Heat & Detail' }), at({ name: 'Bell ringer', when: 'manual' }), at({ name: 'Old arc', scope: 'arc-then', arcName: 'The flood' }), at({ name: 'Ledger', when: 'every' })] }
      const found = whyNot(shelf, '  heat and detail ', new Set())
      const twiceAsked = whyNot(shelf, 'Heat & Detail', new Set(['w-Heat & Detail']))
      const reasons = ['Nobody', 'Bell ringer', 'Old arc', 'Ledger'].map((n) => whyNot(shelf, n, new Set()).why ?? '')
      check('agents: a name is found in any case, spacing or with "and", and each refusal says why', found.agent?.name === 'Heat & Detail' && /already consulted/.test(twiceAsked.why ?? '') && /No custom agent is called "Nobody"\. Agents you can consult now: "Heat & Detail"/.test(reasons[0]) && /set to Manual/.test(reasons[1]) && /paused.*"The flood"/.test(reasons[2]) && /Every turn/.test(reasons[3]), { found: found.agent?.name, twiceAsked, reasons })
    }
    const guessed = { tracker: 'STATE: broken west pane, six slaps', notes: 'Keep the heat low.' }
    const ahead = onlyWritten(guessed, 'STATE: at the gate', '', '  ')
    const written = onlyWritten(guessed, 'STATE: at the gate', '', 'The west pane broke.')
    check('agents: asked before anything is written, its notes come through but its tracker stays as it was', ahead.tracker === 'STATE: at the gate' && ahead.notes === 'Keep the heat low.' && written.tracker === guessed.tracker, { ahead, written })
    await put({ 'notes/status.md': '# Status\nLAYERS: two STATUS-MARK\nHEAT: 3\n' })
    const reader = book()!.agents.at(-1)!
    const sealedRead = await code.updateStoryAgent(id, { type: 'save', storyKey: book()!.storyKey, agent: { ...reader, reads: ['state/day-card.md'] } }).then(() => '', (err: Error) => err.message)
    await code.updateStoryAgent(id, { type: 'save', storyKey: book()!.storyKey, agent: { ...book()!.agents.at(-1)!, when: 'manual', reads: ['notes/status.md'] } })
    await mode({ cast: { Tracker: { says: 'NOTES:\nThe mess is too tidy for HEAT 3.\nTRACKER:\nNO_CHANGE' } } })
    const ran = book()!.agents.at(-1)!
    const ranBook = await code.updateStoryAgent(id, { type: 'run', id: ran.id, version: ran.version, storyKey: book()!.storyKey })
    const readerCall = (await tracked()).filter((x) => x.name === 'Tracker').at(-1)
    check('agents: it reads the files you chose and the draft, never a secret note, and Run now shows its notes', /secret notes/i.test(sealedRead) && ranBook.notes === 'The mess is too tidy for HEAT 3.' && !!readerCall && readerCall.text.includes('STATUS-MARK') && readerCall.text.includes('"draft"') && /NOTHING_TO_ADD/.test(readerCall.system) && /not something that has happened/.test(readerCall.system), { sealedRead, notes: ranBook.notes, text: readerCall?.text.slice(-300) })
    await mode({ cast: { Tracker: { says: 'NOTES:\nNOTHING_TO_ADD\nTRACKER:\nNO_CHANGE' } } })
    const quietRun = book()!.agents.at(-1)!
    const quietAfter = await code.updateStoryAgent(id, { type: 'run', id: quietRun.id, version: quietRun.version, storyKey: book()!.storyKey })
    check('agents: with nothing to add, it says so and keeps its tracker', quietAfter.notes === '' && quietAfter.agents.at(-1)!.tracker === quietRun.tracker)
    await mode({ cast: { Tracker: { says: 'NOTES:\nNOTHING_TO_ADD\nTRACKER:\nNO_CHANGE', wait: 40_000 } } })
    const slow = book()!.agents.at(-1)!
    await code.updateStoryAgent(id, { type: 'save', storyKey: book()!.storyKey, agent: { ...slow, seconds: 30 } })
    const slowNow = book()!.agents.at(-1)!
    const tooLong = await code.updateStoryAgent(id, { type: 'run', id: slowNow.id, version: slowNow.version, storyKey: book()!.storyKey }).then(() => '', (err: Error) => err.message)
    check('agents: one that runs over its time limit says so, and how long the limit is', /took longer than its time limit of 30 seconds/.test(tooLong), tooLong)
    await mode({ cast: { Tracker: { says: 'NOTES:\nNOTHING_TO_ADD\nTRACKER:\nNO_CHANGE' } } })
    await code.updateStoryAgent(id, { type: 'save', storyKey: book()!.storyKey, agent: { ...book()!.agents.at(-1)!, when: 'off', reads: [] } })
    await say('All off.')
    const offTold = await sent()
    const offCall = await say('Ask anyway.', [['consult_story_agent', { name: 'Tide clerk' }]])
    check('agents: turned off, the model is told once, and the tool stays but has none to ask', offTold.includes('no custom agents active') && !(await sent()).includes('no custom agents active') && (await last()).text.includes('consult_story_agent') && /No custom agent is active/.test(offCall.said[0] ?? ''), { offTold: offTold.slice(-300), said: offCall.said })
    // ——— One the writer proposes ———
    const offerNow = (): NonNullable<CodeSessionView['story']>['proposedAgent'] => view().story!.proposedAgent
    const lamp = { name: 'Lamp keeper', job: 'Track which lamps are lit. LAMP-JOB', when: 'needed', share: true, tracker: 'LAMP-START' }
    const offered = await say("Let's make an agent for the lamps.", [['propose_story_agent', lamp]])
    const card = offerNow()
    check('agents: the writer can propose an agent it worked out with you, and nothing exists until you answer', /sees Lamp keeper on a card/.test(offered.said[0] ?? '') && card?.name === 'Lamp keeper' && card.when === 'needed' && card.tracker === 'LAMP-START' && !book()!.agents.some((a) => a.name === 'Lamp keeper'), { said: offered.said, card })
    const clash = await say('Another clerk?', [['propose_story_agent', { name: 'tide CLERK', job: 'More tides.' }], ['propose_story_agent', { name: 'Odd', job: 'x', when: 'always' }]])
    check('agents: a proposal with a name in use or an unknown way to run is refused, and the card stays as it was', /already has an agent called/.test(clash.said[0] ?? '') && /one of off, manual, needed or every/.test(clash.said[1] ?? '') && offerNow()?.key === card?.key, clash.said)
    check('agents: the card shows the proposal, what it does and that it can cost money', await ui(`document.querySelector('.story-agent-question')?.textContent.includes('Add the agent Lamp keeper?') && document.querySelector('.story-agent-question')?.textContent.includes('once a turn') && document.querySelector('.story-agent-question')?.textContent.includes('cost money')`))
    const oldCard = await refused(() => code.answerProposedAgent(id, 'an-old-card', true))
    await code.answerProposedAgent(id, card!.key, true)
    const added = book()!.agents.find((a) => a.name === 'Lamp keeper')
    check('agents: Add agent adds it as it was shown, for this story on its model, and an old card is refused', /changed/.test(oldCard) && !!added && added.job === lamp.job && added.when === 'needed' && added.share && added.tracker === 'LAMP-START' && added.scope === '' && added.model === '' && !offerNow() &&
      view().entries.some((e) => e.kind === 'note' && /You added the agent Lamp keeper/.test(e.text)) && (await ui(`!document.querySelector('.story-agent-question')`)), { oldCard, added })
    await say('Tell me about the lamps.')
    check('agents: the writer is told of the one you added with your next message', (await sent()).includes('LAMP-JOB'))
    await say('One more?', [['propose_story_agent', { name: 'Gull counter', job: 'Count the gulls.' }]])
    await code.answerProposedAgent(id, offerNow()!.key, false)
    check('agents: Not now puts the card away and adds nothing, and a proposal runs only when you run it unless it says otherwise', !offerNow() && !book()!.agents.some((a) => a.name === 'Gull counter'))
    await say('Then a bell agent.', [['propose_story_agent', { name: 'Bell ringer', job: 'Ring the hours. EDIT-MARK', when: 'manual' }]])
    await ui(`!!document.querySelector('.story-agent-question')`)
    await button('Edit first')
    const editing = await ui(`document.querySelector('#agent-name')?.value === 'Bell ringer' && document.querySelector('#agent-job')?.value.includes('EDIT-MARK')`)
    check('agents: Edit first opens it in Custom agents to change before saving, and nothing is added yet', editing && !offerNow() && !book()!.agents.some((a) => a.name === 'Bell ringer'))
    const picks = (): Promise<{ name: string; off: boolean; on: boolean }[]> => js(`[...document.querySelectorAll('.agent-list .agent-pick')].map((b) => ({ name: b.querySelector('b').textContent, off: b.disabled, on: b.getAttribute('aria-current') === 'true' }))`)
    const listed = await picks()
    const held = listed.find((p) => p.name === 'Lamp keeper')?.off === true && (await ui(`document.querySelector('.story-agents')?.textContent.includes('Save or revert your edits')`))
    await button('Revert edits')
    await fill('#agent-brief', 'Someone to count the boats.')
    const free = (await picks()).find((p) => p.name === 'Lamp keeper')?.off === false
    await js(`[...document.querySelectorAll('.agent-list .agent-pick')].find((b) => b.querySelector('b').textContent === 'Lamp keeper')?.click()`)
    const opened = await ui(`document.querySelector('#agent-name')?.value === 'Lamp keeper' && document.querySelector('.agent-pick[aria-current="true"] b')?.textContent === 'Lamp keeper'`)
    check("agents: Custom agents lists the story's agents where you see them, an idea you type doesn't hold the list, and unsaved edits say why it is held",
      listed.some((p) => p.name === 'Lamp keeper') && listed.some((p) => p.name === '+ New agent' && p.on) && held && free && opened, { listed, held, free, opened })
    await button('Done')
    await mode({})

    // ——— Not canon: in a copy ———
    const before = { chapter: await at('chapters/Chapter 01.md'), entries: view().entries.length, id }
    code.setSettings(id, { memory: 'memory.md' })
    // Taken back with its copy, which nobody else may be writing in.
    const wrong = await code.beginArc(id, made.path, arcText(folder, made.path)!, 'alternate')
    mine.push(wrong.id)
    const second = (await code.newSession(null, wrong.folder, true))!
    mine.push(second.id)
    const shared = await refused(() => code.cancelArc(wrong.id))
    const stood = existsSync(join(wrong.folder, 'chapters/Chapter 01.md')) && code.openSession(wrong.id).story!.arc !== null
    await code.deleteSessionForever(second.id)
    const back = await code.cancelArc(wrong.id)
    check('arcs: a copy another session writes in is left alone', wrong.story!.arcUnsent === 'copy' && /Another session/.test(shared) && stood, { shared, stood })
    check('arcs: one taken back takes its copy along, and the story is as it was', back?.id === id && !existsSync(wrong.folder) && !code.listSessions().some((x) => x.id === wrong.id) && (await at('chapters/Chapter 01.md')) === before.chapter && view().entries.length === before.entries && !!(await at(made.path)), { back: back?.id, folder: existsSync(wrong.folder) })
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
    check('now: where the story stands is clerkNow with the section', (await at(NOW))?.includes('NOW-ONE') === true && (await at(NOW))!.includes('At the end of Chapter 01'), await at(NOW))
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
    check('update: one from before is told how it works now, once', /Tasogare was updated since this conversation began/.test(told) && told.includes('let_characters_act') && told.includes('propose it with propose_story_agent') && !/Tasogare was updated/.test(then) && view().error === null, told.slice(0, 600))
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
    for (const x of mine) await code.deleteSessionForever(x).catch(() => {})
    useTestClaudeCode(standInBefore)
    if (settingsBefore) kvSet('story.settings', settingsBefore)
    if (templatesBefore) kvSet('story.arcTemplates', templatesBefore)
    else kvDelete('story.arcTemplates')
  }
}
