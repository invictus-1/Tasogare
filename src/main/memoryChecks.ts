import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { checkpointLeft, type CodePending, type CodeResponse, type CodeSessionView } from '@shared/code'
import { COMPLETE_FILE, isComplete, levelOf, permissionsOf } from '@shared/story'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { goneLines, LEDGER, numbered, runs, sectionsOf, twice, unarchived } from './code/storyMemory'
import { kvGet, kvSet } from './db'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'
import { TO_CODE } from './testNav'

// What a story remembers, part of section 68: every saved section has a number for good, a session
// is completed by a workflow you agreed to, nothing leaves the memory file that isn't in the
// archive, and the checkpoint never passes a section whose update you left out.

type Calls = [string, object][]
const WORKFLOW = '# Completing a session\n\nGo over each section. WORKFLOW-MARK\n'
const ONE = 'Wren finds the lamp under the stairs, and tells nobody of it until the boat is gone and the tide has turned.'
const TWO = 'Rowan sells the boat to pay for oil, and says it was stolen from the ramp in the night by somebody from the mainland.'

export async function memoryChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  // ——— Worked out ———
  check('memory: sections are what stands between lines of dashes', sectionsOf('One.\r\n\r\n---\r\n\r\nTwo --- still two.\n\n ---\n\n\n---\nThree.').join('|') === 'One.|Two --- still two.|Three.')
  check('memory: numbers are said in runs', runs([3, 1, 2, 5, 7, 8]) === '1 to 3, 5, 7 and 8' && runs([]) === '')
  const bank = `# Bank\n\n${ONE}\n\n${TWO}\n`
  check('memory: what leaves the memory file is found paragraph by paragraph', unarchived(bank, `# Bank\n\n${ONE}\n`, []).join() === TWO && unarchived(bank, `# Bank\n\nWren has the lamp.\n\n${TWO}\n`, []).join() === ONE)
  check('memory: it counts as kept only word for word', unarchived(bank, '# Bank\n', [`Old\n\n${ONE}\r\n\r\n${TWO}  \n`]).length === 0 && unarchived(bank, '# Bank\n', [`${ONE} And more.\n\n${TWO}`]).join() === ONE && unarchived(bank, `# Bank\n\n${TWO}\n\n${ONE}\n`, []).length === 0)
  // Line by line (3.1.4): a tight list under a heading, lines that move, line endings and blank lines.
  const tight = '# Bank\r\n## RECENT\r\n- Wren lit the lamp.\r\n- Rowan sold the boat.\r\n  He lied about it.\r\n## PAST\r\n- The storm came.\r\n'
  check('memory: an added line, even inside a list, never counts as taken out', unarchived(tight, '# Bank\n## RECENT\n- Wren lit the lamp.\n- NEW: the tide turned.\n- Rowan sold the boat.\n  He lied about it.\n\n## PAST\n- The storm came.\n', []).length === 0)
  check('memory: a line moved from RECENT to PAST is kept, and line endings, end spaces and blank lines make no difference', unarchived(tight, '# Bank\n## RECENT\n- Rowan sold the boat.  \n  He lied about it.\n\n\n## PAST\n- Wren lit the lamp.\n- The storm came.\n', []).length === 0)
  check('memory: a line there twice has to stay twice', unarchived('- Ash.\n- Ash.\n', '- Ash.\n', []).join() === '- Ash.' && unarchived('- Ash.\n- Ash.\n', '- Ash.\n- Ash.\n', []).length === 0)
  const shortened = '# Bank\n## RECENT\n- Wren lit the lamp.\n## PAST\n- The storm came.\n'
  check('memory: an entry of several lines taken out needs all its lines together in one archive file', unarchived(tight, shortened, []).join('|') === '- Rowan sold the boat.\n  He lied about it.' && unarchived(tight, shortened, ['## May\n- Rowan sold the boat.\r\n  He lied about it.\n']).length === 0 && unarchived(tight, shortened, ['- Rowan sold the boat.\n- Other.\n  He lied about it.']).length === 1 && unarchived(tight, shortened, ['- Rowan sold the boat.', '  He lied about it.']).length === 1)
  const twoGone = '# Bank\n## RECENT\n## PAST\n- The storm came.\n'
  check('memory: entries that went together may be kept in different files, one a month', unarchived(tight, twoGone, ['# April\n- Wren lit the lamp.\n', '# May\n- Rowan sold the boat.\n  He lied about it.\n']).length === 0 && unarchived(tight, twoGone, ['# April\n- Wren lit the lamp.\n']).join('|') === '- Rowan sold the boat.\n  He lied about it.')
  const told = goneLines(tight, unarchived(tight, '# Bank\n## PAST\n', []))
  check('memory: what is missing is named line by line, every one, by its number in the file', told === 'line 2: "## RECENT"\nline 3: "- Wren lit the lamp."\nline 4: "- Rowan sold the boat."\nline 5: "He lied about it."\nline 7: "- The storm came."', told)
  check('memory: an update made twice is noticed, a new one is not', twice(bank, `${bank}\n${ONE}\n`).join() === ONE && twice(bank, `${bank}\nWren leaves.\n`).length === 0 && twice(bank, bank).length === 0)
  const three = [{ id: 'a', sections: [4] }, { id: 'b', sections: [5, 6] }, { id: 'c' }]
  check('memory: the checkpoint stops before the first section left out, and stays when that is unknown', checkpointLeft(three, new Set(['a', 'b', 'c']), 3, 7) === 7 && checkpointLeft(three, new Set(['a', 'c']), 3, 7) === 4 && checkpointLeft(three, new Set(['b', 'c']), 3, 7) === 3 && checkpointLeft(three, new Set(['a', 'b']), 3, 7) === 3)
  check('memory: only the command itself starts it', isComplete('/session-complete') && isComplete(' /Session-Complete and keep the lamp') && !isComplete('/session-completed') && !isComplete('do /session-complete'))
  const roles = permissionsOf({ recentWords: 0, permissions: { 'old/': 'ask' }, memory: 'bank.md', archive: 'full/' })
  check('memory: the memory file waits for the end of a session and the archive only grows, unless you set them', levelOf('bank.md', roles) === 'end' && levelOf('full/a.md', roles) === 'add' && permissionsOf({ recentWords: 0, permissions: { 'bank.md': 'ask' }, memory: 'bank.md' })['bank.md'] === 'ask')

  const home = join(outDir, 'memory-home')
  const folder = join(outDir, 'Memory story')
  const at = (rel: string): Promise<string | null> => readFile(join(folder, rel), 'utf8').catch(() => null)
  const put = async (files: Record<string, string>): Promise<void> => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), text)
    }
  }
  const ledger = async (): Promise<{ next: number; checkpoint: number; sections: { n: number; chapter: string }[] }> => JSON.parse((await at(LEDGER)) ?? 'null') as never
  const numbers = async (): Promise<string> => (await numbered(folder)).sections.map((s) => `${s.n}:${/[A-Z]+-MARK/.exec(s.text)?.[0] ?? ''}`).join()
  await put({
    'writer.md': 'Plain sentences.\n',
    'bank.md': bank,
    'cast.md': 'Wren. Rowan.\n',
    'full/old.md': 'The first night, in full.\n',
    'chapters/Chapter 01.md': 'FIRST-MARK\n\n---\n\nSECOND-MARK\n',
    'chapters/Chapter 02.md': 'THIRD-MARK\n'
  })
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'claude.cjs'), FAKE_CLAUDE)
  await writeFile(join(home, 'mode.json'), '{}')
  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const keyBefore = getSecret('provider:anthropic')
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
    throw new Error(`Memory: timed out waiting for ${what} (${view().error ?? ''} ${view().pending?.title ?? ''})`)
  }
  const results = async (): Promise<string[]> => JSON.parse(await readFile(join(home, 'results.json'), 'utf8')) as string[]
  const say = async (calls: Calls, answer?: (p: CodePending) => CodeResponse | Promise<CodeResponse>, words = 'Go on.'): Promise<{ asked: CodePending[]; said: string[] }> => {
    const asked: CodePending[] = []
    await writeFile(join(home, 'results.json'), '[]')
    code.send(id, calls.length ? `${words} CALLS ${JSON.stringify(calls)}` : words)
    for (;;) {
      await until(() => !view().running || !!view().pending, 'the reply')
      const p = view().pending
      if (!p) break
      asked.push(p)
      code.respond(id, p.id, answer ? await answer(p) : { approve: false })
      await until(() => view().pending?.id !== p.id, 'the answer to be taken')
    }
    return { asked, said: await results() }
  }
  const sent = async (): Promise<string> => (JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').at(-1)!) as { message: string }).message
  const propose = (changes: object[], checkpoint?: number): Calls => [['propose_changes', { summary: 'What to remember', changes, ...(checkpoint === undefined ? {} : { checkpoint }) }]]
  const write = (text: string, chapter = 'Chapter 02'): Calls => [['write_draft', { text }], ['save_section', { chapter }]]
  const yes = (): CodeResponse => ({ approve: true })
  const finish = '/session-complete'
  try {
    deleteSecret('provider:anthropic')
    useTestClaudeCode({ command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } })
    await storyStatus(true)
    await reload()
    await js(`${TO_CODE}`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)
    id = (await code.newSession(null, folder, true))!.id
    mine.push(id)
    code.setStoryOptions(id, { runner: 'claude', billing: 'plan', account: 'main', askSaves: false, choices: false })
    if (!view().story!.trusted) code.agreeToRules(id, false)
    await ui(`[...document.querySelectorAll('.code-session-item')].some((x) => x.textContent.includes('Memory story'))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((x) => x.textContent.includes('Memory story'))?.click()`)
    await ui(`!!document.querySelector('.story-finish')`)

    // ——— Numbers ———
    const saved = await say(write('FOURTH-MARK'))
    check('memory: a saved section gets the next number, after those that were there already', /as section 4\./.test(saved.said[1]) && (await numbers()) === '1:FIRST-MARK,2:SECOND-MARK,3:THIRD-MARK,4:FOURTH-MARK' && (await ledger()).next === 5, saved.said)
    await code.undo(id, false)
    check('memory: undoing it takes the number back with it', (await at(LEDGER)) === null && (await at('chapters/Chapter 02.md')) === 'THIRD-MARK\n')
    await say(write('FOURTH-MARK'))
    await put({ 'chapters/Chapter 01.md': 'FIRST-MARK, put another way.\n\n---\n\nBETWEEN-MARK\n\n---\n\nSECOND-MARK\n' })
    check('memory: one you edit keeps its number, and one you put in between gets a new one', (await numbers()) === '1:FIRST-MARK,5:BETWEEN-MARK,2:SECOND-MARK,3:THIRD-MARK,4:FOURTH-MARK', await numbers())
    await put({ 'chapters/Chapter 01.md': 'FIRST-MARK, put another way.\n\n---\n\nSECOND-MARK\n' })
    await numbered(folder)
    await say(write('SIXTH-MARK'))
    check('memory: a number is never given again', (await numbers()) === '1:FIRST-MARK,2:SECOND-MARK,3:THIRD-MARK,4:FOURTH-MARK,6:SIXTH-MARK', await numbers())
    // The chapter is written first and its number last, so a failure leaves neither saying more than what is there.
    const chapter = { text: await at('chapters/Chapter 02.md'), numbers: await at(LEDGER) }
    await chmod(join(folder, 'chapters/Chapter 02.md'), 0o444)
    const stuck = await say(write('LOST-MARK'))
    await chmod(join(folder, 'chapters/Chapter 02.md'), 0o666)
    check("memory: a section whose chapter can't be written gets no number", (await at('chapters/Chapter 02.md')) === chapter.text && (await at(LEDGER)) === chapter.numbers && /couldn't be saved, so the chapter, its numbers and .* are as they were/.test(stuck.said[1]), stuck.said)
    await chmod(join(folder, LEDGER), 0o444)
    const unnumbered = await say(write('LOST-MARK'))
    await chmod(join(folder, LEDGER), 0o666)
    check("memory: and one whose number can't be written is taken out of the chapter again", (await at('chapters/Chapter 02.md')) === chapter.text && (await at(LEDGER)) === chapter.numbers && /are as they were/.test(unnumbered.said[1]) && !/couldn't restore/.test(unnumbered.said[1]), unnumbered.said)
    const read = await say([['read_sections', {}], ['read_sections', { from: 2, to: 3 }], ['read_sections', { from: 40 }], ['read_file', { path: LEDGER }], ['write_file', { path: LEDGER, content: '{}' }], ...propose([{ kind: 'edit', path: 'cast.md', old_text: 'Wren.', new_text: 'Wren, the keeper.' }], 4)])
    check('memory: sections are read by number, those since the checkpoint when none is given', read.said[0].includes('[Section 1, Chapter 01.md]') && read.said[0].includes('SIXTH-MARK') && read.said[1].startsWith('[Section 2, Chapter 01.md]\nSECOND-MARK') && !read.said[1].includes('FOURTH') && /There are 1 to 4, 6\./.test(read.said[2]), read.said.slice(0, 3))
    check('memory: the model can reach neither the numbers nor the checkpoint by itself', /isn't a document/.test(read.said[3]) && /locked/.test(read.said[4]) && /only while the author completes a session/.test(read.said[5]) && read.asked.length === 0, read.said.slice(3))

    // ——— The workflow is yours to agree to ———
    const refused = ((): string => {
      try {
        code.send(id, finish)
        return ''
      } catch (err) {
        return String(err)
      }
    })()
    check('memory: without a workflow nothing starts', /There is no session-complete\.md/.test(refused) && !view().running, refused)
    await js(`[...document.querySelectorAll('.story-finish')].find((b) => b.textContent.trim() === 'Complete session').click()`)
    const offered = await ui(`[...document.querySelectorAll('.story-complete button')].some((b) => b.textContent.trim() === 'Have one proposed')`)
    await js(`[...document.querySelectorAll('.story-complete button')].find((b) => b.textContent.trim() === 'Have one proposed').click()`)
    check('memory: the window has the model propose one, with the request in your message box', offered && (await ui(`/session-complete\\.md/.test(document.querySelector('.story-view textarea').value)`)))
    const made = await say(propose([{ kind: 'write', path: COMPLETE_FILE, content: WORKFLOW }]), yes)
    check('memory: it can propose that file though every document is locked, and the window says what it is', made.asked[0]?.changes?.[0].note !== undefined && (await at(COMPLETE_FILE)) === WORKFLOW && (await code.memoryOf(id)).workflow === 'new', made.said)
    const other = await code.agreeToComplete(id, 'Something else').then(() => '', String)
    check('memory: you agree to what you were shown, and to nothing else', /changed while you were reading/.test(other) && (await code.memoryOf(id)).workflow === 'new', other)

    // ——— Choosing the files, and starting ———
    await js(`[...document.querySelectorAll('.story-finish')].find((b) => b.textContent.trim() === 'Complete session').click()`)
    await ui(`!!document.querySelector('#story-memory option[value="bank.md"]') && !!document.querySelector('#story-archive option[value="full/"]')`)
    const set = (what: string, value: string): Promise<void> => js(`(() => { const s = document.querySelector('#story-${what}'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await set('memory', 'bank.md')
    await ui(`document.querySelector('#story-memory')?.value === 'bank.md'`)
    await set('archive', 'full/')
    check('memory: you choose the memory file and its archive', (await ui(`document.querySelector('#story-archive')?.value === 'full/'`)) && view().story!.settings.memory === 'bank.md' && view().story!.settings.archive === 'full/', view().story!.settings)
    check('memory: the workflow is shown before you agree to it, with what there is to go over', await ui(`/WORKFLOW-MARK/.test(document.querySelector('.story-complete pre')?.textContent ?? '') && /5 sections to go over/.test(document.querySelector('.story-complete').textContent) && [...document.querySelectorAll('.story-complete button')].some((b) => b.textContent.trim() === 'Use this workflow and start')`), await js(`document.querySelector('.story-complete')?.textContent`))
    await shot('e2e-memory-panel.png')
    await widen(720)
    await shot('e2e-memory-panel-720.png')
    await widen()
    await code.setCheckpoint(id, 2)
    check('memory: you can say what is in memory already', (await code.memoryOf(id)).checkpoint === 2 && (await code.memoryOf(id)).since === 3)
    const early = await say(propose([{ kind: 'edit', path: 'bank.md', old_text: TWO, new_text: `${TWO}\n\nMore.` }]))
    check('memory: until you complete a session the memory file stays as it is', early.asked.length === 0 && /completes a session/.test(early.said[0]) && (await at('bank.md')) === bank, early.said)

    await js(`[...document.querySelectorAll('.story-complete button')].find((b) => b.textContent.trim() === 'Use this workflow and start').click()`)
    await until(() => view().running || !!view().story!.completing, 'the start')
    await until(() => !view().running, 'the first reply')
    const note = await sent()
    check('memory: the button agrees to the workflow and starts it, with your workflow and what is to go over', (await code.memoryOf(id)).workflow === 'same' && /\/session-complete$/.test(note) && note.includes('WORKFLOW-MARK') && /up to date through section 2\. To go over now: sections 3 and 4, 6/.test(note) && /three times/.test(note) && /full\//.test(note), note.slice(0, 1500))
    check('memory: the page says that it is under way', await ui(`!!document.querySelector('.story-completing')`))
    check('memory: with a folder for an archive, the writer is told to use the file there for the story date, and to make one named like the others when there is none', /That is a folder: put each paragraph in the file there for its story date/.test(note) && /make one, named and laid out like the others/.test(note), note.slice(-1500))

    // A message that can't wait doesn't end it.
    code.send(id, 'Go on. CALLS ' + JSON.stringify(propose([{ kind: 'edit', path: 'cast.md', old_text: 'Wren.', new_text: 'Wren?', sections: [3] }], 3)))
    await until(() => !!view().pending || !view().running, 'the question')
    if (view().pending) {
      code.say(id, 'Which one is this about?', [], true)
      code.respond(id, view().pending!.id, { approve: false })
    }
    await until(() => !view().running, 'the reply')
    check("memory: a message that can't wait doesn't end the completing", !!view().story!.completing && view().between.length === 0 && !view().error, view().entries.slice(-4))

    // ——— The archive ———
    const direct = await say([['edit_file', { path: 'bank.md', old_text: ONE, new_text: 'Wren has the lamp.' }], ...propose([{ kind: 'edit', path: 'bank.md', old_text: ONE, new_text: 'Wren has the lamp.', sections: [3] }], 3), ...propose([{ kind: 'edit', path: 'bank.md', old_text: ONE, new_text: 'Wren has the lamp.', sections: [3] }, { kind: 'write', path: 'full/lamp.md', content: `${ONE} More or less.\n` }], 3)])
    check('memory: nothing is made shorter there without the old words in the archive', direct.asked.length === 0 && /propose_changes/.test(direct.said[0]) && /aren't in the archive word for word/.test(direct.said[1]) && /aren't in the archive word for word/.test(direct.said[2]) && /line \d+: /.test(direct.said[1]) && (await at('bank.md')) === bank, direct.said)
    const condense = propose([
      { kind: 'edit', path: 'bank.md', old_text: ONE, new_text: 'Wren has the lamp.', sections: [3] },
      { kind: 'write', path: 'full/lamp.md', content: `# Section 3\n\n${ONE}\n`, sections: [3] },
      { kind: 'edit', path: 'cast.md', old_text: 'Rowan.', new_text: 'Rowan, who lies.', sections: [4] }
    ], 6)
    // Locked, as you opened nothing but the memory.
    check('memory: the other documents stay locked while it is done', /cast\.md is locked/.test((await say(condense)).said[0]))
    code.setSettings(id, { permissions: { 'cast.md': 'end' } })
    const shown = await say(condense, async () => {
      await ui(`document.querySelectorAll('.code-changes li').length === 3`)
      await js(`(async () => { const box = (name) => [...document.querySelectorAll('.code-changes li')].find((l) => l.querySelector('code').textContent === name).querySelector('input'); box('full/lamp.md').click(); await new Promise((r) => setTimeout(r, 80)); window.__out = document.querySelector('.code-changes').textContent; box('full/lamp.md').click(); box('cast.md').click(); await new Promise((r) => setTimeout(r, 80)); window.__cast = document.querySelector('.code-checkpoint').textContent })()`)
      await shot('e2e-memory-changes.png')
      return { approve: true, chosen: ['1'] }
    })
    const texts = await js<{ out: string; cast: string }>(`({ out: window.__out, cast: window.__cast })`)
    check('memory: leaving out the archive entry leaves out what it makes room for, and the checkpoint stays', /can't go without full\/lamp\.md/.test(texts.out) && /stays up to date through section 2 only/.test(texts.out), texts.out)
    check('memory: leaving out an update holds the checkpoint before its section, and the window says so', /up to date through section 3, not 6/.test(texts.cast), texts.cast)
    check('memory: the memory is not made shorter without its archive entry, even if the page says so', (await at('bank.md')) === bank && (await at('full/lamp.md')) === null && (await ledger()).checkpoint === 2, shown.said)

    // ——— The checkpoint ———
    const part = await say(condense, () => ({ approve: true, chosen: ['1', '2'] }))
    check('memory: what you said yes to is saved, the archive and the memory together', (await at('bank.md'))!.includes('Wren has the lamp.') && (await at('full/lamp.md'))!.includes(ONE) && (await at('cast.md')) === 'Wren. Rowan.\n' && (await ledger()).checkpoint === 3 && /up to date through section 3\./.test(part.said[0]), part.said)
    const past = await say(propose([], 6))
    check('memory: the checkpoint can not be moved past it afterwards either', past.asked.length === 0 && /left out cast\.md/.test(past.said[0]) && (await ledger()).checkpoint === 3, past.said)
    const double = await say(propose([{ kind: 'edit', path: 'full/lamp.md', old_text: '# Section 3', new_text: `# Section 3\n\n${ONE}` }], 3))
    check('memory: the same thing is not put there twice', double.asked.length === 0 && /already has/.test(double.said[0]), double.said)
    check('memory: it stays open until it is done', view().story!.completing)
    const rest = await say(propose([{ kind: 'edit', path: 'cast.md', old_text: 'Rowan.', new_text: 'Rowan, who lies.', sections: [4] }], 99), yes)
    const line = rest.asked[0]?.checkpoint
    check('memory: once that is saved after all it goes on to the newest, naming the sections nothing is about', line?.from === 3 && line.to === 6 && line.without === '6' && (await ledger()).checkpoint === 6 && !view().story!.completing && view().entries.some((e) => e.kind === 'note' && /The session is complete/.test(e.text)), { line, said: rest.said, completing: view().story!.completing })
    const closed = await say(propose([{ kind: 'edit', path: 'cast.md', old_text: 'Wren.', new_text: 'Wren!' }]))
    check('memory: and then it is closed again', closed.asked.length === 0 && /completes a session/.test(closed.said[0]), closed.said)

    // ——— A second time, and going back ———
    const before = { bank: await at('bank.md'), ledger: await at(LEDGER) }
    const again = await say([['read_sections', {}], ...propose([], 6)], yes, finish)
    check('memory: run again it finds nothing new, asks nothing and is done', /No section was saved since/.test(again.said[0]) && again.asked.length === 0 && /no section was saved since/.test(await sent()) && !view().story!.completing && (await at('bank.md')) === before.bank && (await at(LEDGER)) === before.ledger, again.said)
    await say(write('SEVENTH-MARK'))
    const turn = view().entries.length
    await say(propose([{ kind: 'edit', path: 'bank.md', old_text: 'Wren has the lamp.', new_text: 'Wren has the lamp.\n\nRowan knows.', sections: [7] }], 7), yes, finish)
    check('memory: the next session goes on from there', (await ledger()).checkpoint === 7 && (await at('bank.md'))!.includes('Rowan knows.'))
    await code.rewind(id, turn)
    check('memory: going back takes the memory and the checkpoint back together', (await ledger()).checkpoint === 6 && (await at('bank.md')) === before.bank && (await numbers()).endsWith('7:SEVENTH-MARK'), await ledger())

    // ——— A new chapter after each completed session (3.1.11) ———
    const plain = await say([])
    check('memory: without the switch nothing is said of a new chapter', !/new chapter/.test(await sent()) && !view().story!.settings.chapterPerSession, plain.said)
    code.setSettings(id, { chapterPerSession: true })
    await say([['read_sections', {}]])
    check('memory: with it on, nothing is said while the chapter has sections not gone over', !/new chapter/.test(await sent()))
    await say(propose([{ kind: 'edit', path: 'bank.md', old_text: 'Wren has the lamp.', new_text: 'Wren has the lamp.\n\nRowan knows.', sections: [7] }], 7), yes, finish)
    check('memory: a completed session says on the page that the next section begins a new chapter', (await ledger()).checkpoint === 7 && view().entries.some((e) => e.kind === 'note' && /The session is complete\..*The next section begins Chapter 03\./.test(e.text)), view().entries.filter((e) => e.kind === 'note').map((e) => (e as { text: string }).text).slice(-2))
    await say([])
    const toldNew = await sent()
    await say([])
    check('memory: the writer is told with the next message to save to the new chapter, once', /begin a new chapter after each one\. Save your next section to a new chapter: "Chapter 03"/.test(toldNew) && !/new chapter/.test(await sent()), toldNew.slice(-400))
    const intoOld = await say(write('NINTH-MARK'))
    check('memory: a section saved to the finished chapter is refused, and the chapter stays as it was', /Not saved\..*"Chapter 03"/.test(intoOld.said[1]) && !(await at('chapters/Chapter 02.md'))!.includes('NINTH-MARK') && (await at('chapters/Chapter 03.md')) === null, intoOld.said)
    const intoNew = await say(write('NINTH-MARK', 'Chapter 03'))
    await say([])
    check('memory: saved to the new chapter it goes there, and nothing more is said of it', (await at('chapters/Chapter 03.md'))!.includes('NINTH-MARK') && /as section 8\./.test(intoNew.said[1]) && !/new chapter/.test(await sent()), intoNew.said)
    code.setSettings(id, { chapterPerSession: false })

    // ——— Ending it, and a list that is broken ———
    await say([], undefined, finish)
    await js(`[...document.querySelectorAll('.story-completing button')][0]?.click()`)
    await until(() => !view().story!.completing, 'the end')
    await say([])
    check('memory: you can end it, and the model is told', (await sent()).includes('ended the completing of the session'))
    await put({ [LEDGER]: '{ broken' })
    const safe = await say(write('EIGHTH-MARK'))
    check('memory: a broken list of numbers never keeps a section from being saved, and is left for you', /Added/.test(safe.said[1]) && /can't be read any more/.test(safe.said[1]) && (await at('chapters/Chapter 02.md'))!.endsWith('EIGHTH-MARK\n') && (await at(LEDGER)) === '{ broken', safe.said)
  } finally {
    for (const x of mine) await code.deleteSessionForever(x)
    if (settingsBefore) kvSet('story.settings', settingsBefore)
    useTestClaudeCode(standInBefore)
    if (keyBefore) setSecret('provider:anthropic', keyBefore)
    else deleteSecret('provider:anthropic')
  }
}
