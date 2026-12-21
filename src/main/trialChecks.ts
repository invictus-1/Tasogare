import { app } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { CodeEntry, CodeSessionView } from '@shared/code'
import type { EngineView } from '@shared/story'
import * as code from './code/agent'
import { filesBack } from './code/attached'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { useTestOpenCode } from './code/openCode'
import { useTestReleases } from './code/openCodeSetup'
import { agentBook, agentsKey } from './code/storyAgents'
import { arcRules, startArc } from './code/storyArcs'
import { madeUpClaude } from './coderChecks'
import { kvDelete, kvGet, kvSet } from './db'
import { FAKE_OPENCODE, madeUpModel } from './openCodeChecks'
import * as providers from './providers'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'
import { TO_CODE } from './testNav'

// Trying a story's message with another model, part of section 68. What matters: the story isn't
// touched, down to the last byte; the other model gets the same start and nothing of what came
// after; what it wrote can be added to the story as a version, and that outlives the test.

const KEY = 'dummy-lamp-key-0000'
const CHAPTER = 'The lamp was new.\n'
const PLOT = 'Night one.\n'
type Call = [string, object]

export async function trialChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  const home = join(outDir, 'trial-home')
  await mkdir(home, { recursive: true })
  for (const [name, text] of Object.entries({ 'claude.cjs': FAKE_CLAUDE, 'opencode.cjs': FAKE_OPENCODE, 'mode.json': '{}' })) await writeFile(join(home, name), text)
  const fakeClaude = { command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } }
  const fakeOpen = { command: node, args: [join(home, 'opencode.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_OPENCODE_HOME: home } }
  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

  const mine: string[] = []
  const idle = async (id: string): Promise<CodeSessionView> => {
    for (const end = Date.now() + 60_000; Date.now() < end; await pause(25)) if (!code.openSession(id).running) return code.openSession(id)
    throw new Error(`Another model: timed out waiting for a reply (${JSON.stringify({ error: code.openSession(id).error, last: code.openSession(id).entries.slice(-3) }).slice(0, 600)})`)
  }
  const users = (id: string): number[] => code.openSession(id).entries.flatMap((e, i) => (e.kind === 'user' ? [i] : []))
  const refused = async (f: () => unknown): Promise<string> => {
    try {
      await f()
      return ''
    } catch (err) {
      return (err as Error).message
    }
  }
  /** Every file in a folder, with what is in it. */
  const whole = async (folder: string): Promise<string> =>
    (await Promise.all((await readdir(folder, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map(async (e) => `${join(e.parentPath, e.name)} ${createHash('sha256').update(await readFile(join(e.parentPath, e.name))).digest('hex')}`))).sort().join('\n')
  const chapterOf = (folder: string): Promise<string | null> => readFile(join(folder, 'chapters/Chapter 01.md'), 'utf8').catch(() => null)
  const chapter = (...sections: string[]): string => [CHAPTER.trim(), ...sections].join('\n\n---\n\n') + '\n'
  const begin = async (name: string, choices: Parameters<typeof code.setStoryOptions>[1]): Promise<{ id: string; folder: string }> => {
    const folder = join(outDir, name)
    for (const [file, text] of Object.entries({ 'writer.md': 'Plain sentences. GUIDE-MARK\n', 'index.md': '# Index\n\nThe lamp.\n', 'chapters/Chapter 01.md': CHAPTER, 'state/plot.md': PLOT })) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), text)
    }
    const id = (await code.newSession(null, folder, true))!.id
    mine.push(id)
    code.setStoryOptions(id, { ...choices, choices: false })
    if (!code.openSession(id).story!.trusted) code.agreeToRules(id, false)
    return { id, folder }
  }

  const configBefore = process.env.CLAUDE_CONFIG_DIR
  const keyBefore = getSecret('provider:anthropic')
  const choicesBefore = kvGet('story.choices')
  const standInBefore = useTestClaudeCode(null)
  const signIn = (dir: string | undefined): void => {
    if (dir) process.env.CLAUDE_CONFIG_DIR = dir
    else delete process.env.CLAUDE_CONFIG_DIR
  }
  const model = await madeUpModel()
  const claudeModel = await madeUpClaude()
  try {
    kvDelete('story.choices')
    providers.saveProvider({ id: 'lamp', kind: 'openai', name: 'Lamp', baseUrl: model.at, enabled: true, shownModels: ['lamp-1', 'gpt-9-lamp'] }, KEY)
    await providers.listModels(true)
    const realOpen = process.env.TWILIGHT_OPENCODE
    const realClaude = process.env.TWILIGHT_CLAUDE
    for (const name of ['Claude Code', 'OpenCode', ...(realClaude ? ['Claude Code (real)'] : []), ...(realOpen ? ['OpenCode (real)'] : [])]) {
      const what = `another model, ${name}`
      const standIn = !name.includes('real')
      const opened = name.includes('OpenCode')
      deleteSecret('provider:anthropic')
      signIn(configBefore)
      useTestClaudeCode(fakeClaude)
      useTestReleases('http://127.0.0.1:9/', { version: '2.5.1', exe: standIn || !realOpen ? join(home, 'opencode.cjs') : realOpen })
      useTestOpenCode(standIn || !realOpen ? fakeOpen : null)
      if (!opened && !standIn) {
        const away = join(home, 'claude-home')
        await mkdir(join(away, 'temp'), { recursive: true })
        signIn(join(away, '.claude'))
        setSecret('provider:anthropic', KEY)
        useTestClaudeCode({ command: realClaude!, args: [], env: { USERPROFILE: away, HOME: away, TEMP: join(away, 'temp'), TMP: join(away, 'temp'), ANTHROPIC_BASE_URL: claudeModel.at, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } })
      }
      await storyStatus(true)
      /** What the model was sent last, whole, and which one it was. */
      const sent = async (): Promise<string> =>
        opened ? model.asked.at(-1)!.text : standIn ? (JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').at(-1)!) as { text: string }).text : claudeModel.asked.at(-1)!
      const named = (tool: string): string => (opened || standIn ? tool : `mcp__story__${tool}`)
      const words = (text: string, list: Call[] = []): string => (list.length ? `${text} CALLS ${JSON.stringify(list.map(([tool, input]) => [named(tool), input])).replaceAll('/', '\\/')}` : text)
      const section = (text: string, more: Call[] = []): Call[] => [['write_draft', { text }], ...more, ['save_section', { chapter: 'Chapter 01' }]]
      const own: Partial<EngineView> = opened ? { runner: 'opencode', open: { provider: 'lamp', model: 'lamp-1', effort: '' } } : { runner: 'claude', billing: standIn ? 'plan' : 'api', model: 'opus' }
      const other: Partial<EngineView> = opened ? { runner: 'opencode', open: { provider: 'lamp', model: 'gpt-9-lamp', effort: '' } } : { ...own, model: 'sonnet' }

      const { id, folder } = await begin(`Lamp for two, ${name}`, own)
      const say = async (text: string, list: Call[] = []): Promise<CodeSessionView> => (code.send(id, words(text, list)), idle(id))
      await say('First night.', section('FIRST-SCENE.'))
      await say('Second night.', section('SECOND-SCENE.', [['write_file', { path: 'state/plot.md', content: 'Night two.\n' }], ['write_file', { path: 'state/new.md', content: 'Made on the second night.\n' }]]))
      await say('Third night.', section('THIRD-SCENE.'))
      const [, second] = users(id)
      const before = { files: await whole(folder), session: JSON.stringify(kvGet(`code.session.${id}`)), page: JSON.stringify(code.openSession(id).entries) }
      const asBefore = async (): Promise<boolean> => (await whole(folder)) === before.files && JSON.stringify(code.openSession(id).entries) === before.page

      // ——— The same message, to another model ———
      const begun = await code.tryModel(id, second, other, 'Second <Lamp>')
      mine.push(begun.id)
      const test = await idle(begun.id)
      const asked = await sent()
      check(`${what}: the message goes to it in a folder of its own, and the page has both`, test.error === null && test.folder !== folder && dirname(test.folder) === dirname(folder) && basename(test.folder).endsWith('Test, Second Lamp') && test.trial?.of === id && test.trial.at === second && test.trial.name === 'Second Lamp' && test.trial.was.length === code.openSession(id).entries.length - second && test.entries.length > second + 1, { error: test.error, folder: test.folder, trial: test.trial && { ...test.trial, was: test.trial.was.length } })
      check(`${what}: it knows what came before the message, and nothing of what your story went on to say`, asked.includes('FIRST-SCENE') && asked.includes('Second night') && !asked.includes('Third night') && !asked.includes('THIRD-SCENE') && !/recent part/i.test(asked), asked.slice(-600))
      check(`${what}: its documents are as they were before the message, with only what it wrote itself`, (await chapterOf(test.folder)) === chapter('FIRST-SCENE.', 'SECOND-SCENE.') && (await readFile(join(test.folder, 'state/plot.md'), 'utf8')) === 'Night two.\n' && existsSync(join(test.folder, 'state/new.md')), { chapter: await chapterOf(test.folder) })
      const by = test.entries[second]
      check(`${what}: the other model did the writing, and each message says which it went to`, by.kind === 'user' && by.by === (opened ? 'gpt-9-lamp' : 'sonnet') && (opened ? model.asked.at(-1)!.body.model === 'gpt-9-lamp' : !standIn || asked.startsWith('["sonnet"')), { by, sent: asked.slice(0, 80) })
      check(`${what}: your story is untouched, its files and its session`, (await asBefore()) && JSON.stringify(kvGet(`code.session.${id}`)) === before.session)

      // ——— Your next message too ———
      await code.nextInTrial(begun.id)
      const further = await idle(begun.id)
      const last = await refused(() => code.nextInTrial(begun.id))
      check(`${what}: your story's next message can follow, once each`, further.error === null && users(begun.id).length === 3 && (await chapterOf(test.folder)) === chapter('FIRST-SCENE.', 'SECOND-SCENE.', 'THIRD-SCENE.') && /no next message/.test(last), { error: further.error, last })
      check(`${what}: and your story is still untouched`, (await asBefore()) && JSON.stringify(kvGet(`code.session.${id}`)) === before.session)

      // ——— Something of its own, then into the story as a version ———
      code.send(begun.id, words('A night of its own.', section('OTHER-SCENE.')))
      await idle(begun.id)
      const kept = await code.keepTrial(begun.id)
      const versions = (): string => code.openSession(id).story!.versions.map((v) => `${v.at}:${v.here + 1}/${v.of}`).join()
      check(`${what}: added to your story it is one more version, and what is on the page stays`, kept.trial!.kept === kept.entries.length && versions() === `${second}:1/2` && (await asBefore()), versions())
      await code.dropTrial(begun.id)
      const gone = await readdir(join(app.getPath('userData'), 'e2e-recycled')).catch(() => [])
      check(`${what}: thrown away, its folder goes to the Recycle Bin and its page is gone`, !existsSync(test.folder) && gone.some((f) => f.endsWith(basename(test.folder))) && !kvGet(`code.session.${begun.id}`) && (await asBefore()))
      await code.showVersion(id, second, 1)
      const shown = code.openSession(id)
      check(`${what}: the version outlives the test, with all it wrote`, (await chapterOf(folder)) === chapter('FIRST-SCENE.', 'SECOND-SCENE.', 'THIRD-SCENE.', 'OTHER-SCENE.') && shown.entries.some((e) => e.kind === 'user' && e.text.startsWith('A night of its own.')) && versions() === `${second}:2/2`, { chapter: await chapterOf(folder), versions: versions() })
      const on = await say('And on from there.')
      const then = await sent()
      check(`${what}: and the story can go on in it`, on.error === null && then.includes('OTHER-SCENE') && then.includes('And on from there'), on.error)
      await code.undo(id, false)
      check(`${what}: undo works there, from the copies that came with it`, (await chapterOf(folder)) === chapter('FIRST-SCENE.', 'SECOND-SCENE.', 'THIRD-SCENE.'), await chapterOf(folder))
      await code.showVersion(id, second, 0)
      check(`${what}: back in your own version everything is as it was, word for word`, (await chapterOf(folder)) === chapter('FIRST-SCENE.', 'SECOND-SCENE.', 'THIRD-SCENE.') && JSON.stringify(code.openSession(id).entries.filter((e) => e.kind !== 'note')) === JSON.stringify((JSON.parse(before.page) as CodeEntry[]).filter((e) => e.kind !== 'note')) && versions() === `${second}:1/2`)
      const third = await say('Fourth night.')
      check(`${what}: and goes on as itself`, third.error === null && !(await sent()).includes('OTHER-SCENE') && (await sent()).includes('THIRD-SCENE'))
      if (!standIn) continue

      // ——— By the other engine, which has none of the conversation ———
      // One without calls: the made-up model would take those in the retelling for its own.
      await say('Fifth night.')
      const crossed = await code.tryModel(id, users(id)[3], opened ? { runner: 'claude', billing: 'plan', model: 'opus' } : { runner: 'opencode', open: { provider: 'lamp', model: 'gpt-9-lamp', effort: '' } }, 'The other way')
      mine.push(crossed.id)
      const across = await idle(crossed.id)
      const told = opened ? (JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').at(-1)!) as { text: string }).text : model.asked.at(-1)!.text
      check(`${what}: another engine is told the recent part, up to the message`, across.error === null && told.includes('Third night') && told.includes('GUIDE-MARK') && told.includes('Fourth night') && !told.includes('Fifth night') && !told.includes('OTHER-SCENE'), { error: across.error, told: told.slice(-900) })
      await code.dropTrial(crossed.id)

      // ——— What can't be done makes nothing ———
      const there = async (): Promise<string> => JSON.stringify([(await readdir(dirname(folder))).sort(), code.listSessions().length])
      const had = await there()
      const wrong = [
        await refused(() => code.tryModel(id, second + 1, other, 'x')),
        await refused(() => code.tryModel(id, second, { runner: 'opencode', open: { provider: 'nobody', model: 'none', effort: '' } }, 'x')),
        await refused(() => code.keepTrial(id)),
        await refused(() => code.dropTrial(id))
      ]
      check(`${what}: what can't be tried says so and leaves nothing behind`, wrong.every(Boolean) && (await there()) === had, wrong)
    }

    // ——— A story in the middle of an arc, with an agent of its own and a file sent along ———
    {
      useTestClaudeCode(fakeClaude)
      signIn(configBefore)
      deleteSecret('provider:anthropic')
      await storyStatus(true)
      const { id, folder } = await begin('Lamp in an arc', { runner: 'claude', billing: 'plan', model: 'opus' })
      await mkdir(join(folder, 'scenarios'), { recursive: true })
      await writeFile(join(folder, 'scenarios/Reef.md'), '# The reef\n\nNobody may speak. REEF-MARK\n')
      startArc(folder, 'scenarios/Reef.md', '# The reef\n\nNobody may speak. REEF-MARK\n', 'canon')
      const agent = { id: 'a1', version: 'v1', name: 'Tide keeper', job: 'Keep the tide.', when: 'manual' as const, scope: '', seconds: 60, model: '', share: false, tracker: 'Low tide.' }
      kvSet(agentsKey(folder), [agent])
      code.send(id, 'The tide is out.')
      await idle(id)
      code.send(id, 'The tide turns.', [{ name: 'tide.txt', text: 'High at nine. FILE-MARK' }])
      await idle(id)
      kvSet(agentsKey(folder), [{ ...agent, version: 'v2', tracker: 'High tide.', previous: 'Low tide.', updated: Date.now() }])
      const begun = await code.tryModel(id, users(id)[1], { model: 'sonnet' }, 'Reef')
      mine.push(begun.id)
      const test = await idle(begun.id)
      const asked = (JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').at(-1)!) as { text: string }).text
      const agents = agentBook(test.folder)?.agents
      check('another model: an arc that is on is on for it too, by the same rules', arcRules(test.folder) === arcRules(folder) && arcRules(test.folder).includes('REEF-MARK') && test.story!.arc?.name === 'The reef' && asked.includes('REEF-MARK'), { arc: test.story!.arc, error: test.error })
      check("another model: your own agents are there, with what they kept before the message, and your story's are as they were", agents?.length === 1 && agents[0].tracker === 'Low tide.' && agentBook(folder)?.agents[0].tracker === 'High tide.', agents)
      check('another model: a file that went with the message goes to it too', asked.includes('FILE-MARK') && test.trial!.was[0].kind === 'user')
      await code.keepTrial(begun.id)
      const where = agentsKey(test.folder)
      await code.dropTrial(begun.id)
      await code.showVersion(id, users(id)[1], 1)
      const back = code.openSession(id).entries[users(id)[1]]
      check('another model: the file is still there once the test is gone, and nothing else of the test', back.kind === 'user' && back.files?.length === 1 && filesBack(id, back.files)[0]?.text.includes('FILE-MARK') && !kvGet(where) && !['story.settings', 'story.trusted'].some((key) => JSON.stringify(kvGet(key) ?? {}).toLowerCase().includes('test, reef')) && arcRules(folder).includes('REEF-MARK'), back)
    }

    // ——— On the page ———
    deleteSecret('provider:anthropic')
    signIn(configBefore)
    useTestClaudeCode(fakeClaude)
    await storyStatus(true)
    await reload()
    await js(`${TO_CODE}`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)
    const { id } = await begin('Lamp seen twice', { runner: 'claude', billing: 'plan', model: 'opus' })
    const scene = (text: string): string => ` CALLS ${JSON.stringify([['write_draft', { text }], ['save_section', { chapter: 'Chapter 01' }]])}`
    code.send(id, `Wren trims the wick.${scene('The wick was short, and the flame leaned from the glass as if it knew the wind by name.')}`)
    await idle(id)
    code.send(id, 'What does she see?')
    await idle(id)
    await ui(`[...document.querySelectorAll('.code-session-item')].some((b) => /Wren trims/.test(b.textContent))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((b) => /Wren trims/.test(b.textContent))?.click()`)
    await ui(`document.querySelectorAll('.story-user-row').length === 2`)
    await js(`document.querySelectorAll('.story-user-row')[0].querySelector('button[aria-label="Try with another model"]').click()`)
    const sheet = await ui(`document.querySelectorAll('.story-try select[aria-label="Model"] option').length > 1`)
    await js(`(() => { const m = document.querySelector('.story-try select[aria-label="Model"]'); m.value = [...m.options].find((o) => o.value !== m.value).value; m.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await pause(300)
    await shot('e2e-trial-choose.png')
    const picked = await js<string>(`(() => { const m = document.querySelector('.story-try select[aria-label="Model"]'); return m.options[m.selectedIndex].textContent.trim() })()`)
    await js(`[...document.querySelectorAll('.story-try button')].find((b) => b.textContent.trim() === 'Try it').click()`)
    const both = await ui(`document.querySelectorAll('.story-trial-side').length === 2 && [...document.querySelectorAll('.story-trial-side')].every((x) => /The wick was short/.test(x.textContent)) && !document.querySelector('.story-view .tw-send[aria-label="Stop"]')`)
    const testId = code.listSessions().find((x) => x.title.startsWith('Test, '))?.id
    if (testId) mine.push(testId)
    check('another model: chosen under your message, both answers stand side by side', sheet && both && (await js(`(() => { const [a, b] = [...document.querySelectorAll('.story-trial-side')].map((x) => x.getBoundingClientRect()); return a.right <= b.left && Math.abs(a.top - b.top) < 2 })()`)) === true, { sheet, both })
    check('another model: each side says whose it is', (await js<string>(`document.querySelector('.story-trial-side[data-side="test"] header').textContent`)).includes(picked) && (await js<string>(`document.querySelector('.story-trial-side[data-side="story"] header').textContent`)).startsWith('Your story'), picked)
    await pause(300)
    await shot('e2e-trial.png')
    const press = (label: string): Promise<void> => js(`[...document.querySelectorAll('.story-trial-bar button')].find((b) => b.textContent.trim() === ${JSON.stringify(label)})?.click()`)
    await press('Send my next message too')
    check('another model: your next message goes to it too', await ui(`document.querySelectorAll('.story-trial-turn').length === 2 && !document.querySelector('.story-view .tw-send[aria-label="Stop"]') && ![...document.querySelectorAll('.story-trial-bar button')].some((b) => /next message/.test(b.textContent))`))
    await widen(720)
    await pause(500)
    check('another model: in a small window one answer stands above the other', await js(`(() => { const [a, b] = [...document.querySelectorAll('.story-trial-side')].map((x) => x.getBoundingClientRect()); const t = document.querySelector('.story-view .code-scroll'); return a.bottom <= b.top && t.scrollWidth <= t.clientWidth })()`))
    await shot('e2e-trial-720.png')
    await widen()
    await ui(`[...document.querySelectorAll('.story-trial-bar button')].some((b) => /as a version/.test(b.textContent) && !b.disabled)`)
    await press('Add to my story as a version')
    check('another model: it can be added to your story from there', (await ui(`/as a version of the message/.test(document.querySelector('.story-trial-bar')?.textContent ?? '')`)) && code.openSession(id).story!.versions.some((v) => v.of === 2))
    await press('Throw away')
    const sure = await ui(`/Recycle Bin/.test(document.querySelector('.story-trial-bar')?.textContent ?? '')`)
    await shot('e2e-trial-away.png')
    await press('Throw it away')
    check('another model: thrown away only once you say so, and you are back in your story', sure && (await ui(`!document.querySelector('.story-trial') && /1 \\/ 2/.test(document.querySelector('.story-user-row .tw-branch')?.textContent ?? '')`)) && !code.listSessions().some((x) => x.id === testId))

    // ——— A long answer beside one that is still being written ———
    const watch = await begin('Lamp burning long', { runner: 'claude', billing: 'plan', model: 'opus' })
    const long = (n: number): string => Array.from({ length: 24 }, (_, i) => `Hour ${n}.${i}, and the oil went down by the width of a finger while the wind leaned on the glass.`).join(' ')
    const steps: Call[] = [...Array.from({ length: 6 }, (): Call => ['list_files', {}]), ...[1, 2, 3].flatMap((n): Call[] => [['write_draft', { text: long(n) }], ['save_section', { chapter: 'Chapter 01' }], ['list_files', {}], ['list_files', {}]])]
    code.send(watch.id, `The long watch. CALLS ${JSON.stringify(steps)}`)
    await idle(watch.id)
    await writeFile(join(home, 'mode.json'), JSON.stringify({ slow: true }))
    await ui(`[...document.querySelectorAll('.code-session-item')].some((b) => /The long watch/.test(b.textContent))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((b) => /The long watch/.test(b.textContent))?.click()`)
    await ui(`/The long watch/.test(document.querySelector('.story-user-row')?.textContent ?? '')`)
    await js(`document.querySelector('.story-user-row button[aria-label="Try with another model"]').click()`)
    await ui(`document.querySelectorAll('.story-try select[aria-label="Model"] option').length > 1`)
    await js(`(() => { const m = document.querySelector('.story-try select[aria-label="Model"]'); m.value = [...m.options].find((o) => o.value !== m.value).value; m.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    await pause(200)
    await js(`[...document.querySelectorAll('.story-try button')].find((b) => b.textContent.trim() === 'Try it').click()`)
    /** Where both answers stand in the part of the page that is on screen, whose top is 0. */
    type Seen = { room: number; left: number; story: [number, number]; test: [number, number] }
    const seen = (): Promise<Seen> => js(`(() => { const t = document.querySelector('.story-view .code-scroll'), at = t.getBoundingClientRect().top, side = (s) => { const r = document.querySelector('.story-trial-side[data-side="' + s + '"]').getBoundingClientRect(); return [Math.round(r.top - at), Math.round(r.bottom - at)] }; return { room: t.clientHeight, left: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight), story: side('story'), test: side('test') } })()`)
    const writing = await ui(`/Hour 1\.2/.test(document.querySelector('.story-trial-side[data-side="test"]')?.textContent ?? '')`)
    const newest = code.listSessions().find((x) => x.title.startsWith('Test, '))?.id
    if (newest) mine.push(newest)
    // All the way down, where the longer answer ends.
    await js(`(() => { const t = document.querySelector('.story-view .code-scroll'); t.scrollTop = t.scrollHeight })()`)
    await pause(300)
    const early = await seen()
    await shot('e2e-trial-writing.png')
    check('another model: all the way down a long answer, the one being written is beside it', writing && early.left < 80 && early.story[0] < 0 && early.test[0] >= 0 && early.test[1] <= early.room, early)
    await js(`(() => { const t = document.querySelector('.story-view .code-scroll'); t.scrollTop -= 900; t.dispatchEvent(new Event('scroll')) })()`)
    await pause(300)
    const midway = await seen()
    check('another model: and halfway up too', midway.left > 800 && midway.test[0] >= 0 && midway.test[1] <= midway.room, midway)
    await js(`(() => { const t = document.querySelector('.story-view .code-scroll'); t.scrollTop = t.scrollHeight })()`)
    const tall = await ui(`document.querySelector('.story-trial-side[data-side="test"]').offsetHeight > document.querySelector('.story-view .code-scroll').clientHeight + 150`)
    await pause(300)
    const later = await seen()
    await shot('e2e-trial-writing-long.png')
    check('another model: once it is taller than the window, its end is what you see', tall && later.left < 80 && later.test[0] < 0 && later.test[1] <= later.room && later.test[1] > later.room - 120 && later.story[1] - later.story[0] > later.test[1] - later.test[0], later)
    const folds = await js<{ story: string[]; open: number; shown: number }>(`(() => { const s = document.querySelector('.story-trial-side[data-side="story"]'), f = [...s.querySelectorAll('.story-trial-steps')]; return { story: f.map((x) => x.querySelector('summary').textContent.trim()), open: f.filter((x) => x.open).length, shown: [...s.querySelectorAll('.code-tool')].filter((x) => x.checkVisibility()).length } })()`)
    check('another model: steps in a row are one line', folds.story.join() === '6 steps,3 steps,3 steps,3 steps' && folds.open === 0 && folds.shown === 0, folds)
    await js(`document.querySelector('.story-trial-side[data-side="story"] .story-trial-steps summary').click()`)
    check('another model: which opens to show them', await ui(`[...document.querySelectorAll('.story-trial-side[data-side="story"] .code-tool')].filter((x) => x.checkVisibility()).length === 6`))
    if (newest) code.stop(newest)
    await writeFile(join(home, 'mode.json'), '{}')
  } finally {
    for (const id of mine) {
      if (!kvGet(`code.session.${id}`)) continue
      code.stop(id)
      await idle(id).catch(() => undefined)
      await code.deleteSessionForever(id).catch(() => undefined)
    }
    if (choicesBefore) kvSet('story.choices', choicesBefore)
    else kvDelete('story.choices')
    useTestOpenCode(null)
    useTestReleases(null)
    useTestClaudeCode(standInBefore)
    signIn(configBefore)
    if (keyBefore) setSecret('provider:anthropic', keyBefore)
    else deleteSecret('provider:anthropic')
    providers.deleteProvider('lamp')
    await providers.listModels(true)
    model.close()
    claudeModel.stop()
  }
}
