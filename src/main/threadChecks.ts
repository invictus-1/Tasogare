import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodeEntry, CodeSessionView } from '@shared/code'
import { docSections, findSections, loadFirst, pathOf } from '@shared/story'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { buildPrompt, chaptersOf, lastWords, startingNotes } from './code/storyFolder'
import { kvGet, kvSet } from './db'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'

// A story never loses its thread, part of section 68: what a new conversation is given, what one
// that was summarized is given again, what couldn't be loaded and that you are told, headings by
// their path, answers in pages, and two sessions on one story that can't write over each other.

const para = (word: string, n: number): string => Array.from({ length: n }, (_, i) => `${word}${i + 1}`).join(' ')
const PEOPLE = '# Wren\n\n## VOICE\n\nShort. WREN-VOICE\n\n### At sea\n\nShorter. WREN-SEA\n\n## PAST\n\nA ferry. WREN-PAST\n\n# Rowan\n\n## VOICE\n\nLoud. ROWAN-VOICE\n\n## PAST\n\nA storm. ROWAN-PAST\n\n# Ins > outs\n\nAn odd one. ODD-MARK\n'

type Tool = Extract<CodeEntry, { kind: 'tool' }>

export async function threadChecks({ check, js, shot, reload, outDir, node }: StoryCheckTools): Promise<void> {
  // ——— Headings by their path ———
  const all = docSections(PEOPLE)
  const marks = (heading: string): string => findSections(all, heading).map((s) => /[A-Z]+-[A-Z]+/.exec(s.text)?.[0]).join()
  check('thread: a heading by itself still finds every one of its name', marks('PAST') === 'WREN-PAST,ROWAN-PAST' && marks('## voice') === 'WREN-VOICE,ROWAN-VOICE', marks('PAST'))
  check('thread: a path finds only the one under those headings, whichever sign is between them', ['Wren › PAST', 'wren > past', '# Wren › ## PAST', 'Wren»PAST'].every((p) => marks(p) === 'WREN-PAST') && marks('Rowan › VOICE') === 'ROWAN-VOICE', marks('Wren › PAST'))
  check('thread: headings in between can be left out, and a wrong path finds nothing', marks('Wren › At sea') === 'WREN-SEA' && marks('Wren › VOICE › At sea') === 'WREN-SEA' && marks('Rowan › At sea') === '' && marks('PAST › Wren') === '', marks('Wren › At sea'))
  check('thread: a heading with the sign in it is still found by its name', marks('Ins > outs') === 'ODD-MARK', marks('Ins > outs'))
  check('thread: each heading knows its path', all.map(pathOf).join('|') === 'Wren|Wren › VOICE|Wren › VOICE › At sea|Wren › PAST|Rowan|Rowan › VOICE|Rowan › PAST|Ins > outs')
  const slow = performance.now()
  findSections(docSections(`${'# a\n'.repeat(3000)}`), 'a > b > c')
  check('thread: a path is looked up quickly in a file of thousands of headings', performance.now() - slow < 2000, performance.now() - slow)
  check('thread: the index can name one character’s heading', JSON.stringify(loadFirst('## Read at session start\n- `people.md` — read `## Wren › VOICE`.\n')) === JSON.stringify([{ path: 'people.md', sections: ['Wren › VOICE'] }]))

  const home = join(outDir, 'thread-home')
  const folder = join(outDir, 'Thread story')
  const put = async (files: Record<string, string>): Promise<void> => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), text)
    }
  }
  const at = (rel: string): Promise<string | null> => readFile(join(folder, rel), 'utf8').catch(() => null)
  await put({
    'writer.md': 'Plain sentences.\n',
    'index.md': '# Index\n\n## Essential\n- `people.md`\n- `world.md`\n- `gone.md`\n- `blank.md`\n\n## Read at session start\n- `people.md` — everything.\n- `light.md` — read `## The board` and `## The cellar`.\n- `state/secret-plan.md` — read `## All`.\n',
    'people.md': PEOPLE,
    'world.md': `WORLD-MARK ${'A long line about the tide. '.repeat(24_000)}`,
    'blank.md': '\n',
    'light.md': '# Light\n\n## The board\n\nBOARD-MARK\n',
    'state/plot.md': 'Night one. PLOT-MARK\n',
    'state/secret-plan.md': '## All\n\nSECRET-MARK\n',
    'chapters/Chapter 2.md': `${para('two', 900)}\n\n${para('deux', 300)}\n`,
    'chapters/Chapter 10.md': `${para('ten', 500)}\n\n---\n\n${para('dix', 400)}\n`,
    'chapters/Foreword.md': 'FOREWORD-MARK\n'
  })
  const old = new Date(Date.now() - 86_400_000)
  await import('node:fs/promises').then((f) => f.utimes(join(folder, 'chapters/Foreword.md'), old, old))

  // ——— What a new conversation is given ———
  check('thread: chapters are told apart by their number, not their spelling, with a foreword before them', chaptersOf(folder).join() === 'Foreword.md,Chapter 2.md,Chapter 10.md', chaptersOf(folder))
  const last = lastWords(folder, 1000)
  check('thread: the last words are whole paragraphs, reaching into the chapter before', last.map((x) => `${x.file} ${x.words}`).join() === 'chapters/Chapter 2.md 300,chapters/Chapter 10.md 900', last.map((x) => `${x.file} ${x.words}`))
  check('thread: none are sent when you ask for none', lastWords(folder, 0).length === 0)
  const { left, loaded, system } = buildPrompt(folder)
  check(
    'thread: what should have been loaded and was not is named, with what is essential marked',
    left.map((x) => `${x.path} ${x.why} ${x.essential}`).join() === 'world.md long true,gone.md missing true,blank.md empty true,light.md heading false,state/secret-plan.md sealed false' && left[3].sections?.join() === 'The cellar' && loaded.map((x) => x.path).join() === 'people.md,light.md',
    { left, loaded: loaded.map((x) => x.path) }
  )
  check('thread: and the model is told which one to look up itself', /too long for it\. Read the parts you need[\s\S]*world\.md/.test(system) && !system.includes('WORLD-MARK') && !/gone\.md\n<\/story_document>$/.test(system))

  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'claude.cjs'), FAKE_CLAUDE)
  const mode = (m: object): Promise<void> => writeFile(join(home, 'mode.json'), JSON.stringify(m))
  await mode({})
  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 10000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const keyBefore = getSecret('provider:anthropic')
  const standInBefore = useTestClaudeCode(null)
  const settingsBefore = kvGet('story.settings')
  const mine: string[] = []
  const view = (id: string): CodeSessionView => code.openSession(id)
  const until = async (cond: () => boolean, what: string): Promise<void> => {
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      if (cond()) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`Thread: timed out waiting for ${what} (${mine.map((id) => view(id).error).join()})`)
  }
  const begin = async (): Promise<string> => {
    const id = (await code.newSession(null, folder, true))!.id
    mine.push(id)
    code.setStoryOptions(id, { runner: 'claude', billing: 'plan', account: 'main', askSaves: false, choices: false })
    if (!view(id).story!.trusted) code.agreeToRules(id, false)
    return id
  }
  const say = async (id: string, words: string, calls: [string, object][] = []): Promise<CodeSessionView> => {
    code.send(id, calls.length ? `${words} CALLS ${JSON.stringify(calls)}` : words)
    await until(() => !view(id).running, 'the reply')
    return view(id)
  }
  const sent = async (): Promise<{ message: string; text: string }> => JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').at(-1)!) as { message: string; text: string }
  const results = async (): Promise<string[]> => JSON.parse(await readFile(join(home, 'results.json'), 'utf8')) as string[]
  const tools = (v: CodeSessionView): Tool[] => v.entries.filter((e): e is Tool => e.kind === 'tool')
  try {
    deleteSecret('provider:anthropic')
    useTestClaudeCode({ command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } })
    await storyStatus(true)
    await reload()
    await js(`document.querySelector('.rail-item[data-mode="code"]')?.click()`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)

    const a = await begin()
    await ui(`[...document.querySelectorAll('.code-session-item')].some((x) => x.textContent.includes('Thread story'))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((x) => x.textContent.includes('Thread story'))?.click()`)
    check('thread: the start page says what is missing, the essential first', await ui(`(() => { const x = document.querySelector('.story-left-out'); return /Something essential is missing/.test(x?.textContent ?? '') && x.querySelectorAll('li').length === 5 && x.querySelectorAll('.tw-badge').length === 3 && /world\\.md too long to load/.test(x.querySelector('li').textContent) })()`))
    await shot('e2e-thread-start.png')
    await js(`(() => { const x = document.querySelector('.story-recent select'); x.value = '500'; x.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    check('thread: how many last words are sent is yours to set, for this story', await ui(`document.querySelector('.story-recent select')?.value === '500'`) && view(a).story?.settings.recentWords === 500 && lastWords(folder, 500).length === 1)

    await say(a, 'Go on.')
    const first = await sent()
    check('thread: a new conversation is given the end of the story with its notes, before your words', /last words of the story so far[\s\S]*dix400[\s\S]*<\/note>\n\nGo on\.$/.test(first.message) && first.message.includes('ten500') && !first.message.includes('deux300') && first.message.includes('PLOT-MARK'), first.message.slice(-600))

    // ——— The tools ———
    await say(a, 'Look.', [
      ['read_file', { path: 'people.md', section: 'Rowan › PAST' }],
      ['list_headings', { path: 'people.md' }],
      ['list_headings', { path: 'people.md', section: 'Wren' }],
      ['read_file', { path: 'world.md' }],
      ['read_file', { path: 'world.md', page: 2 }],
      ['search_files', { text: 'WORLD-MARK' }],
      ['read_file', { path: 'world.md', page: 99 }]
    ])
    const got = await results()
    check('thread: a part is read by its path', got[0].includes('ROWAN-PAST') && !got[0].includes('WREN'), got[0])
    check('thread: the headings of a file are listed by path, all or those under one', /^Wren \(\d+ words\)\nWren › VOICE \(\d+ words\)\nWren › VOICE › At sea/.test(got[1]) && got[1].includes('Rowan › PAST') && got[2].split('\n').length === 4 && !got[2].includes('Rowan'), got[2])
    check('thread: a long text comes in pages that can each be asked for', /\[Page 1 of \d\. Ask again with "page": 2/.test(got[3]) && /\[Page 2 of \d/.test(got[4]) && /only \d pages/.test(got[6]), got[3].slice(-120))
    check('thread: a search looks in what could not be loaded too', got[5].startsWith('world.md'), got[5].slice(0, 80))
    await put(Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`notes/n${String(i).padStart(2, '0')}.md`, `${'lantern '.repeat(400)}N${i}-END\n`])))
    await say(a, 'Search.', [['search_files', { text: 'lantern' }], ['search_files', { text: 'lantern', page: 2 }], ['search_files', { text: 'lantern', page: 3 }]])
    const pages = await results()
    check('thread: many passages come in pages, each passage once', Array.from({ length: 30 }, (_, i) => pages.join('\n').split(`N${i}-END`).length === 2).every(Boolean) && /Page 3 of 3\.\]/.test(pages[2]), pages.map((p) => p.length))

    // ——— After a summary ———
    await mode({ compact: true })
    await say(a, 'Long now.')
    await mode({})
    await put({ 'state/plot.md': 'Night nine. PLOT-NEW\n' })
    await say(a, 'And then?')
    const again = await sent()
    check('thread: after a summary the next message brings the notes as they are now, and the last words, again', /^<note>\nThe conversation was summarized[\s\S]*PLOT-NEW[\s\S]*dix400[\s\S]*<\/note>\n\nAnd then\?$/.test(again.message), again.message.slice(0, 200))
    await say(a, 'And after that?')
    check('thread: once', (await sent()).message === 'And after that?', (await sent()).message.slice(0, 120))

    // ——— Two sessions on one story ———
    const b = await begin()
    await say(a, 'Write.', [['write_draft', { text: 'The section of A.' }]])
    await say(b, 'Write.', [['write_draft', { text: 'The section of B.' }]])
    const kept = (await readdir(join(folder, 'backups'))).filter((n) => n.startsWith('current'))
    check('thread: a draft another session left unsaved is kept when a new one takes its place', kept.length === 1 && (await at(`backups/${kept[0]}`)) === 'The section of A.\n', kept)
    const wrong = await say(a, 'Save.', [['save_section', { chapter: 'Chapter 10' }]])
    check("thread: a session can't save the other's draft as its own", /written by another session/.test((await results())[0]) && tools(wrong).at(-1)!.status === 'error' && !(await at('chapters/Chapter 10.md'))!.includes('section of B'))
    code.setStoryOptions(a, { askSaves: true })
    code.send(a, `Note. CALLS ${JSON.stringify([['edit_file', { path: 'state/plot.md', old_text: 'Night nine.', new_text: 'Night ten.' }]])}`)
    await until(() => !!view(a).pending, 'the question')
    await say(b, 'Note.', [['edit_file', { path: 'state/plot.md', old_text: 'PLOT-NEW', new_text: 'PLOT-B' }]])
    code.respond(a, view(a).pending!.id, { approve: true })
    await until(() => !view(a).running, 'the answer')
    check('thread: a change worked out from a text that has changed since is not written over it', (await at('state/plot.md')) === 'Night nine. PLOT-B\n' && /changed while this was being decided/.test((await results())[0]), await at('state/plot.md'))
    code.setStoryOptions(a, { askSaves: false })
    await say(a, 'Write.', [['write_draft', { text: 'The section of A.' }], ['save_section', { chapter: 'Chapter 10' }]])
    await say(b, 'Write.', [['write_draft', { text: 'The section of B.' }], ['save_section', { chapter: 'Chapter 10' }]])
    const both = await at('chapters/Chapter 10.md')
    check('thread: both can add to one chapter', /The section of A\.\n\n---\n\nThe section of B\.\n$/.test(both ?? ''), both?.slice(-80))
    const undone = await code.undo(a, false)
    const copies = await Promise.all((await readdir(join(folder, 'backups'))).filter((n) => n.startsWith('Chapter 10')).map((n) => at(`backups/${n}`)))
    check('thread: undoing in one keeps a copy of what the other added, and says so', copies.includes(both) && undone.entries.some((e) => e.kind === 'note' && /Chapter 10\.md had changed since/.test(e.text)), undone.entries.at(-1))
    check('thread: no half-written files are left behind', (await Promise.all(['chapters', 'state', 'scenes'].map((d) => readdir(join(folder, d))))).flat().every((n) => !n.startsWith('.tasogare')))
    const { text } = startingNotes(folder)
    check('thread: a section that was written and never saved is part of where things stand', (await at('scenes/current.md')) === 'The section of B.\n' && /The draft holds a section that isn't in any chapter:[\s\S]*The section of B/.test(text), text.slice(-300))
  } finally {
    for (const x of mine) await code.deleteSession(x)
    if (settingsBefore) kvSet('story.settings', settingsBefore)
    useTestClaudeCode(standInBefore)
    if (keyBefore) setSecret('provider:anthropic', keyBefore)
    else deleteSecret('provider:anthropic')
  }
}
