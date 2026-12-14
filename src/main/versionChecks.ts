import { app } from 'electron'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { CodeEntry, CodeSessionView } from '@shared/code'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { useTestOpenCode } from './code/openCode'
import { useTestReleases } from './code/openCodeSetup'
import { madeUpClaude } from './coderChecks'
import { kvDelete, kvGet, kvSet } from './db'
import { FAKE_OPENCODE, madeUpModel } from './openCodeChecks'
import * as providers from './providers'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'

// Versions of a story, part of section 68: changing an earlier message, asking for another version
// and going back, on each engine. What matters is that nothing written is lost, that each version
// has its own files, that the model knows only the version it is in, and that what came before is
// read from the cache. Then the card of choices. With TWILIGHT_OPENCODE and TWILIGHT_CLAUDE the
// real programs do the same, with a made-up model.

const KEY = 'dummy-lamp-key-0000'
const CHAPTER = 'The lamp was new.\n'
const PLOT = 'Night one.\n'
const CARD = 'The stair splits here.\n\n```choices\nWhat does Wren do?\n1. Climbs to the lamp\n2. Waits by the door\n3. Calls to the boat\n```'

type Call = [string, object]
type User = Extract<CodeEntry, { kind: 'user' }>
interface Kept {
  takes?: string[]
}

export async function versionChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  const home = join(outDir, 'versions-home')
  await mkdir(home, { recursive: true })
  for (const [name, text] of Object.entries({ 'claude.cjs': FAKE_CLAUDE, 'opencode.cjs': FAKE_OPENCODE, 'mode.json': '{}' })) await writeFile(join(home, name), text)
  const fakeClaude = { command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } }
  const fakeOpen = { command: node, args: [join(home, 'opencode.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_OPENCODE_HOME: home } }
  const mode = (m: object): Promise<void> => writeFile(join(home, 'mode.json'), JSON.stringify(m))

  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const row = (n: number): string => `document.querySelectorAll('.story-user-row')[${n}]`
  const click = (n: number, label: string): Promise<boolean> => js(`(() => { const b = ${row(n)}?.querySelector('button[aria-label="${label}"]'); if (!b || b.disabled) return false; b.click(); return true })()`)
  const branch = (n: number): string => `(${row(n)}?.querySelector('.tw-branch')?.textContent ?? '')`

  let id = ''
  let folder = ''
  const mine: string[] = []
  const view = (): CodeSessionView => code.openSession(id)
  const until = async (cond: () => boolean | Promise<boolean>, what: string): Promise<void> => {
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      if (await cond()) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`Versions: timed out waiting for ${what} (${JSON.stringify({ error: view().error, last: view().entries.slice(-3) }).slice(0, 600)})`)
  }
  const idle = async (): Promise<CodeSessionView> => {
    await until(() => !view().running, 'the reply')
    return view()
  }
  const at = (rel: string): Promise<string | null> => readFile(join(folder, rel), 'utf8').catch(() => null)
  const chapter = (): Promise<string | null> => at('chapters/Chapter 01.md')
  const users = (): number[] => view().entries.flatMap((e, i) => (e.kind === 'user' ? [i] : []))
  const refused = async (f: () => unknown): Promise<string> => {
    try {
      await f()
      return ''
    } catch (err) {
      return (err as Error).message
    }
  }
  const begin = async (name: string, choices: Parameters<typeof code.setStoryOptions>[1]): Promise<void> => {
    folder = join(outDir, name)
    for (const [file, text] of Object.entries({ 'writer.md': 'Plain sentences. GUIDE-MARK\n', 'index.md': '# Index\n\nThe lamp.\n', 'chapters/Chapter 01.md': CHAPTER, 'state/plot.md': PLOT })) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), text)
    }
    id = (await code.newSession(null, folder, true))!.id
    mine.push(id)
    code.setStoryOptions(id, { ...choices, choices: false })
    if (!view().story!.trusted) code.agreeToRules(id, false)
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
    providers.saveProvider({ id: 'lamp', kind: 'openai', name: 'Lamp', baseUrl: model.at, enabled: true, shownModels: ['lamp-1'] }, KEY)
    await providers.listModels(true)
    const realOpen = process.env.TWILIGHT_OPENCODE
    const realClaude = process.env.TWILIGHT_CLAUDE
    for (const name of ['Claude Code', 'OpenCode', ...(realClaude ? ['Claude Code (real)'] : []), ...(realOpen ? ['OpenCode (real)'] : [])]) {
      const what = `versions, ${name}`
      const standIn = !name.includes('real')
      const opened = name.includes('OpenCode')
      deleteSecret('provider:anthropic')
      signIn(configBefore)
      useTestClaudeCode(fakeClaude)
      if (opened) {
        useTestReleases('http://127.0.0.1:9/', { version: '2.5.1', exe: standIn ? join(home, 'opencode.cjs') : realOpen! })
        useTestOpenCode(standIn ? fakeOpen : null)
      } else if (!standIn) {
        const away = join(home, 'claude-home')
        await mkdir(join(away, 'temp'), { recursive: true })
        signIn(join(away, '.claude'))
        setSecret('provider:anthropic', KEY)
        useTestClaudeCode({ command: realClaude!, args: [], env: { USERPROFILE: away, HOME: away, TEMP: join(away, 'temp'), TMP: join(away, 'temp'), ANTHROPIC_BASE_URL: claudeModel.at, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } })
      }
      await storyStatus(true)
      /** What the model was sent last, whole. */
      const sent = async (): Promise<string> =>
        opened ? model.asked.at(-1)!.text : standIn ? (JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').at(-1)!) as { text: string }).text : claudeModel.asked.at(-1)!
      const named = (tool: string): string => (opened || standIn ? tool : `mcp__story__${tool}`)
      const words = (text: string, list: Call[] = []): string => (list.length ? `${text} CALLS ${JSON.stringify(list.map(([tool, input]) => [named(tool), input])).replaceAll('/', '\\/')}` : text)
      const say = (text: string, list: Call[] = []): Promise<CodeSessionView> => (code.send(id, words(text, list)), idle())
      const again = async (n: number, text?: string, list: Call[] = []): Promise<CodeSessionView> => (await code.sendAgain(id, users()[n], text && words(text, list)), idle())
      const section = (text: string, more: Call[] = []): Call[] => [['write_draft', { text }], ...more, ['save_section', { chapter: 'Chapter 01' }]]
      const versions = (): string => view().story!.versions.map((v) => `${v.at}:${v.here + 1}/${v.of}`).join()

      await begin(`Lamp in versions, ${name}`, opened ? { runner: 'opencode', open: { provider: 'lamp', model: 'lamp-1', effort: '' } } : { runner: 'claude', billing: standIn ? 'plan' : 'api', model: 'opus' })
      await say('First night.', section('FIRST-SCENE.'))
      await say('Second night.', section('SECOND-SCENE.', [['write_file', { path: 'state/plot.md', content: 'Night two.\n' }]]))
      const third = await say('Third night.')
      const ONE = await chapter()
      check(`${what}: a story of three messages is written`, third.error === null && ONE === `${CHAPTER.trim()}\n\n---\n\nFIRST-SCENE.\n\n---\n\nSECOND-SCENE.\n` && versions() === '', { error: third.error, ONE })
      const first = view().entries
      const [, second] = users()

      // ——— Another version from the second message ———
      const fog = await again(1, 'Second night, in fog.', section('FOG-SCENE.'))
      const asked = await sent()
      const TWO = await chapter()
      check(`${what}: a changed message is a new version, and the files are as if the first had never been`, fog.error === null && TWO === `${CHAPTER.trim()}\n\n---\n\nFIRST-SCENE.\n\n---\n\nFOG-SCENE.\n` && (await at('state/plot.md')) === PLOT && versions() === `${second}:2/2`, { error: fog.error, TWO, versions: versions() })
      check(`${what}: the model knows what came before, and nothing of the other version`, asked.includes('FIRST-SCENE') && asked.includes('in fog') && !asked.includes('SECOND-SCENE') && !asked.includes('Third night'))
      if (opened || standIn) check(`${what}: what came before is still read from the cache`, (fog.story!.cached ?? 0) > 0.7, fog.story!.cached)
      await writeFile(join(folder, 'chapters/Chapter 01.md'), `${TWO}\nA line of my own.\n`)

      // ——— Back to the first, and on from there ———
      await code.showVersion(id, second, 0)
      check(`${what}: going back to the first brings all of it, word for word, with its files`, JSON.stringify(view().entries) === JSON.stringify(first) && (await chapter()) === ONE && (await at('state/plot.md')) === 'Night two.\n' && versions() === `${second}:1/2`, { versions: versions() })
      const on = await say('Fourth night.')
      const then = await sent()
      check(`${what}: and it goes on there as itself`, on.error === null && then.includes('SECOND-SCENE') && then.includes('Third night') && !then.includes('in fog') && !on.entries.some((e) => e.kind === 'note'), on.error)
      if (opened || standIn) check(`${what}: from the cache too`, (on.story!.cached ?? 0) > 0.7, on.story!.cached)
      await code.showVersion(id, second, 1)
      check(`${what}: what you wrote into a version's files stays with it`, (await chapter()) === `${TWO}\nA line of my own.\n` && versions() === `${second}:2/2`)

      // ——— Undo inside a version touches only that version ———
      await writeFile(join(folder, 'chapters/Chapter 01.md'), TWO!)
      await code.undo(id, false)
      const undone = await chapter()
      await code.showVersion(id, second, 0)
      const kept = await chapter()
      await code.undo(id, false)
      check(`${what}: undo is each version's own`, undone === `${CHAPTER.trim()}\n\n---\n\nFIRST-SCENE.\n` && kept === ONE && (await chapter()) === undone && (await at('state/plot.md')) === 'Night two.\n', { undone, kept })

      // ——— Versions inside versions ———
      await again(2)
      const inside = versions()
      await code.showVersion(id, second, 1)
      const outside = versions()
      await code.showVersion(id, second, 0)
      check(`${what}: a version keeps the versions inside it`, inside === `${second}:1/2,${users()[2]}:2/2` && outside === `${second}:2/2` && versions() === inside, { inside, outside, now: versions() })

      // ——— All the way back, and forward again ———
      const before = { entries: JSON.stringify(view().entries), chapter: await chapter(), versions: versions() }
      const back = await code.rewind(id, users()[0])
      check(`${what}: going back to the start puts every file back, and keeps it all`, back.text.startsWith('First night.') && view().entries.length === 0 && (await chapter()) === CHAPTER && (await at('state/plot.md')) === PLOT && versions() === '0:2/1', versions())
      await writeFile(join(folder, 'state/plot.md'), 'A plan of mine.\n')
      await code.showVersion(id, 0, 0)
      const copies = await readdir(join(folder, 'backups'))
      const plan = copies.find((f) => f.startsWith('plot '))
      const note = view().entries.at(-1)
      check(
        `${what}: all of it comes back, and a file you changed meanwhile is copied first`,
        JSON.stringify(view().entries.slice(0, -1)) === before.entries && (await chapter()) === before.chapter && versions() === `0:1/1,${before.versions}` && !!plan && (await at(`backups/${plan}`)) === 'A plan of mine.\n' && note?.kind === 'note' && note.text.includes('state/plot.md'),
        { copies, note, versions: versions() }
      )

      // ——— One that never went out ———
      code.setStoryOptions(id, {})
      await code.sendAgain(id, second, 'Never sent.')
      code.stop(id)
      await idle()
      const unsent = view()
      const gone = unsent.story!.unsent
      await code.showVersion(id, second, unsent.story!.versions.find((v) => v.at === second)!.last)
      check(`${what}: one stopped before it was sent leaves no version, and the one you left comes back`, gone === 'Never sent.' && unsent.entries.length === second && JSON.stringify(view().entries.slice(0, -1)) === before.entries && versions() === `0:1/1,${before.versions}`, { gone, versions: versions() })

      // ——— Choices are told once ———
      code.setStoryOptions(id, { choices: true })
      const count = (text: string, part: string): number => text.split(part).length - 1
      await say('Offer me some.')
      await say('And more.')
      const offered = count(await sent(), 'The author has turned on choices.')
      code.setStoryOptions(id, { choices: false })
      await say('No more.')
      check(`${what}: turning choices on or off is told to the model once, with your message`, offered === 1 && count(await sent(), 'The author has turned on choices.') === 1 && count(await sent(), 'The author has turned off choices.') === 1, offered)
      await code.showVersion(id, second, 1)
      code.setStoryOptions(id, { choices: true })
      await say('Offer here too.')
      check(`${what}: and to each version for itself`, count(await sent(), 'The author has turned on choices.') === 1 && !(await sent()).includes('turned off choices'))
      if (!standIn) continue

      // ——— A file that can't be changed ———
      await code.showVersion(id, second, 0)
      const plot = join(folder, 'state/plot.md')
      const held = { entries: JSON.stringify(view().entries), chapter: await chapter(), versions: versions() }
      await chmod(plot, 0o444)
      const stuck = await refused(() => code.showVersion(id, second, 1))
      await chmod(plot, 0o666)
      check(`${what}: when a file can't be put back nothing changes, and it says so`, /nothing was changed/.test(stuck) && JSON.stringify(view().entries) === held.entries && (await chapter()) === held.chapter && versions() === held.versions, { stuck, versions: versions() })

      // ——— The documents, when it begins again ———
      const sys = `code.story.system.${id}`
      const asWas = kvGet<string>(sys)
      await code.sendAgain(id, 0, 'First night, again.')
      const same = (await idle()).error === null && !kvGet(`${sys}.1`) && kvGet(sys) === asWas
      await writeFile(join(folder, 'index.md'), '# Index\n\nThe lamp. INDEX-TWO\n')
      await code.sendAgain(id, 0, 'First night, with a new index.')
      await idle()
      const fresh = (await sent()).includes('INDEX-TWO')
      await code.showVersion(id, 0, 0)
      await say('On with the old one.')
      const old = await sent()
      check(`${what}: beginning again takes up changed documents, and each version keeps the ones it began with`, same && fresh && !old.includes('INDEX-TWO') && old.includes('On with the old one.') && kvGet(sys) === asWas, { same, fresh })

      const names = kvGet<Kept>(`code.session.${id}`)!.takes!
      const data = join(app.getPath('userData'), 'code-snapshots', id)
      const full = names.length > 2 && names.every((t) => !!kvGet(`code.take.${id}.${t}`)) && existsSync(data)
      await code.deleteSession(id)
      check(`${what}: deleting the session forgets every version, and leaves your files`, full && names.every((t) => !kvGet(`code.take.${id}.${t}`)) && !existsSync(data) && !kvGet(sys) && !kvGet(`${sys}.1`) && (await chapter()) !== null, names.length)
    }

    // ——— On the page ———
    deleteSecret('provider:anthropic')
    signIn(configBefore)
    useTestClaudeCode(fakeClaude)
    await storyStatus(true)
    await reload()
    await js(`document.querySelector('.rail-item[data-mode="code"]')?.click()`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)
    await begin('Lamp on the page', { runner: 'claude', billing: 'plan', model: 'opus' })
    const scene = (text: string): string => ` CALLS ${JSON.stringify([['write_draft', { text }], ['save_section', { chapter: 'Chapter 01' }]])}`
    code.send(id, `Wren climbs the stair.${scene('The stair was cold.')}`)
    await idle()
    code.send(id, 'What does she see?')
    await idle()
    await ui(`[...document.querySelectorAll('.code-session-item')].some((b) => /Wren climbs/.test(b.textContent))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((b) => /Wren climbs/.test(b.textContent))?.click()`)
    await ui(`document.querySelectorAll('.story-user-row').length === 2`)
    check('versions: a message of one version shows no arrows', (await js(`!document.querySelector('.story-view .tw-branch')`)) === true)
    await click(1, 'Edit')
    const editing = await ui(`document.querySelector('.story-view .edit-box textarea')?.value === 'What does she see?' && document.activeElement === document.querySelector('.story-view .edit-box textarea')`)
    await js(`(() => { const t = document.querySelector('.story-view .edit-box textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, 'What does she hear?'); t.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    await new Promise((r) => setTimeout(r, 300))
    await shot('e2e-versions-edit.png')
    await js(`[...document.querySelectorAll('.story-view .edit-box button')].find((b) => /^Send/.test(b.textContent))?.click()`)
    const changed = await ui(`/2 \\/ 2/.test(${branch(1)}) && /What does she hear/.test(${row(1)}.textContent) && !document.querySelector('.story-view .tw-send[aria-label="Stop"]')`)
    check('versions: a message is changed in place, and sent as a new version with arrows between them', editing && changed && !!(await idle()))
    await mode({ says: CARD })
    await js(`[...document.querySelectorAll('.story-view .story-choices')][0]?.click()`)
    await until(() => view().story!.choices, 'choices to be on')
    await click(1, 'Another version')
    await until(() => view().story!.versions.some((v) => v.of === 3), 'the third version')
    await idle()
    const card = await ui(`document.querySelectorAll('.story-view .choice-card .choice-pick').length === 3 && document.querySelector('.story-view .choice-question')?.textContent === 'What does Wren do?'`)
    check('choices: a reply that ends in choices shows them as a card, without the block', card && (await js(`!/\`\`\`|1\\. Climbs/.test(document.querySelector('.story-view .code-thread').textContent)`)) === true)
    await new Promise((r) => setTimeout(r, 400))
    check('choices: the whole card is in view when the reply ends', await js(`(() => { const c = document.querySelector('.story-view .choice-card').getBoundingClientRect(); const b = document.querySelector('.story-view .code-scroll').getBoundingClientRect(); return c.bottom <= b.bottom && c.top >= b.top })()`))
    await js(`document.querySelectorAll('.story-user-row')[1].querySelector('button[aria-label="Edit"]').focus()`)
    await new Promise((r) => setTimeout(r, 250))
    await shot('e2e-versions.png')
    await widen(720)
    await new Promise((r) => setTimeout(r, 500))
    check('versions: it fits a small window', await js(`(() => { const t = document.querySelector('.story-view .code-scroll'); return t.scrollWidth <= t.clientWidth && [...document.querySelectorAll('.story-view .tw-composer-bar button')].every((b) => b.getBoundingClientRect().right <= innerWidth) })()`))
    await shot('e2e-versions-720.png')
    await widen()
    await mode({})
    await js(`document.querySelectorAll('.story-view .choice-card .choice-pick')[1].click()`)
    await until(() => view().entries.filter((e): e is User => e.kind === 'user').at(-1)?.text === 'Waits by the door', 'the pick to be sent')
    await idle()
    check('choices: picking one sends it, and the card shows what you picked', await ui(`document.querySelectorAll('.story-view .choice-picked').length === 1 && /Waits by the door/.test(document.querySelector('.story-view .choice-picked').textContent) && !document.querySelector('.story-view .choice-own')`))
    await mode({ says: CARD })
    code.send(id, 'And then?')
    await idle()
    await ui(`!!document.querySelector('.story-view .choice-own')`)
    await js(`(document.activeElement?.blur(), window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Digit3', key: '3', bubbles: true })))`)
    await mode({})
    check('choices: a number key picks too', await ui(`[...document.querySelectorAll('.story-user-row .code-user')].at(-1)?.textContent === 'Calls to the boat'`))
    await idle()
    const all = JSON.stringify(view().entries)
    await ui(`!!${row(0)}.querySelector('button[aria-label="Go back to here"]')`)
    await click(0, 'Go back to here')
    const left = await ui(`/You went back to here/.test(document.querySelector('.story-left')?.textContent ?? '') && /^Wren climbs the stair/.test(document.querySelector('.story-view .tw-composer textarea').value)`)
    await shot('e2e-versions-back.png')
    await js(`document.querySelector('.story-left button').click()`)
    await until(() => JSON.stringify(view().entries) === all, 'what followed to come back')
    check('versions: going back puts the message in the box, and what followed can be shown again', left && (await ui(`!document.querySelector('.story-left') && document.querySelector('.story-view .tw-composer textarea').value === ''`)) && (await chapter())!.includes('The stair was cold.'))
    await click(1, 'Previous version')
    check('versions: the arrows go between them', (await ui(`/2 \\/ 3/.test(${branch(1)}) && /What does she hear/.test(${row(1)}.textContent)`)) && users().length === 2)

    // ——— After Tasogare's data folder has been moved ———
    const was = await chapter()
    code.send(id, `A gull lands.${scene('A gull on the rail.')}`)
    await idle()
    const snaps = join(app.getPath('userData'), 'code-snapshots', id)
    const newest = (await readdir(snaps)).filter((n) => /^\d+$/.test(n)).sort((a, b) => Number(b) - Number(a))[0]
    const kept = JSON.parse(await readFile(join(snaps, newest, 'snapshot.json'), 'utf8')) as { backup: string }[]
    await writeFile(join(snaps, newest, 'snapshot.json'), JSON.stringify(kept.map((f) => ({ ...f, backup: join('C:\\somewhere else', basename(f.backup)) }))))
    const longer = await chapter()
    await code.undo(id, false)
    check("versions: undo finds its copies after Tasogare's data folder has been moved", longer !== was && (await chapter()) === was)

    // ——— A summary loses what was said in notes ———
    code.setStoryOptions(id, { choices: true })
    await mode({ says: CARD })
    code.send(id, 'One more card.')
    await idle()
    await mode({ compact: true })
    code.send(id, 'A long one.')
    await idle()
    check('choices: a message you wrote yourself shows on the card as what you wrote', await ui(`[...document.querySelectorAll('.story-view .choice-yours')].at(-1)?.textContent === 'You wrote: A long one.'`))
    await mode({})
    code.send(id, 'After the summary.')
    await idle()
    const last = JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').at(-1)!) as { message: string }
    check('choices: after a summary the model is told of them again', last.message.includes('The author has turned on choices.') && last.message.endsWith('After the summary.'), last.message.slice(0, 200))
  } finally {
    for (const x of mine) await code.deleteSession(x).catch(() => {})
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
