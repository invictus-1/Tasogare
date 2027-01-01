import { app } from 'electron'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { join } from 'node:path'
import type { CodeEntry, CodePending, CodeSessionView } from '@shared/code'
import * as code from './code/agent'
import { useTestOpenCode, useTestService, withOpenCode } from './code/openCode'
import { openCodeState, refreshSignIns, signInOpenCode, signOutOpenCode, useTestReleases } from './code/openCodeSetup'
import { signInPage, useTestBrowser } from './code/openCodeSignIns'
import { kvDelete, kvGet, kvSet } from './db'
import { FAKE_OPENCODE, madeUpModel, namesOf, systemOf } from './openCodeChecks'
import type { StoryCheckTools } from './storyChecks'
import { TO_CODE } from './testNav'

// Using a plan through a sign-in OpenCode holds, part of section 68: signing in and out, and then
// both kinds of session on it, where OpenCode asks the model itself and our plugin does the door's
// work. No one signs in to anything: the stand-in's service is made up, and a real OpenCode
// (TWILIGHT_OPENCODE) begins a sign-in that is turned down, then is given a made-up one, with the
// made-up model in the service's place and no way out to the internet.

const ACCESS = 'made-up-access'
const SCENE = 'Rowan counted the wicks.\n\n"Nine," Wren said, \\ and the 灯台 was lit.'
const LAMP = 'lamp = on\noil = low\n'

type Call = [string, object]

export async function signInChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  // ——— Which page may be opened ———
  const page = (url: unknown, at = 'auth.openai.com'): boolean => !!signInPage(url, at)
  check(
    "sign-in: only a service's own page is ever opened",
    page('https://auth.openai.com/oauth/authorize?x=1') && page('https://accounts.x.ai/device', 'x.ai') && !['http://auth.openai.com/', 'https://auth.openai.com.example.com/', 'https://example.com/auth.openai.com', 'https://auth.openai.com@example.com/', 'https://auth.openai.com:8443/', 'https://notauth.openai.com/', 'file:///C:/Windows/notepad.exe', 'auth.openai.com', undefined].some((u) => page(u))
  )

  const home = join(outDir, 'signin-opencode')
  await mkdir(home, { recursive: true })
  const program = join(home, 'opencode.cjs')
  await writeFile(program, FAKE_OPENCODE)
  const mode = (m: object): Promise<void> => writeFile(join(home, 'mode.json'), JSON.stringify(m))
  await mode({})

  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const press = (label: string, scope: string): Promise<boolean> =>
    js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b || b.disabled) return false; b.click(); return true })()`)
  const choose = (label: string, value: string): Promise<boolean> =>
    js(`(() => { const s = document.querySelector('.code-view select[aria-label="${label}"]'); if (!s || s.disabled || ![...s.options].some((o) => o.value === ${JSON.stringify(value)})) return false; s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
  const row = (id: string): string => `.story-sign-ins li[data-sign-in="${id}"]`
  const says = (id: string): string => `(document.querySelector(${JSON.stringify(row(id))})?.textContent ?? '')`

  let id = ''
  const mine: string[] = []
  const view = (): CodeSessionView => code.openSession(id)
  const until = async (cond: () => boolean | Promise<boolean>, what: string): Promise<void> => {
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      if (await cond()) return
      await new Promise((r) => setTimeout(r, 25))
    }
    const { signIns: _, ...state } = openCodeState()
    throw new Error(`Sign-ins: timed out waiting for ${what} (${JSON.stringify({ state, error: id && view().error, last: id && view().entries.slice(-3) }).slice(0, 600)})`)
  }
  const signedIn = (service = 'openai'): string[] | null => openCodeState().signIns.find((x) => x.id === service)!.models?.map((m) => m.value) ?? null
  const send = (text: string, calls: Call[] = []): void => void code.send(id, calls.length ? `${text} CALLS ${JSON.stringify(calls).replaceAll('/', '\\/')}` : text)
  const say = async (text: string, calls: Call[] = []): Promise<CodeSessionView> => {
    send(text, calls)
    await until(() => !view().running, 'the reply')
    return view()
  }
  /** Sends calls, and gives each question the next of these answers (or a no). */
  const run = async (text: string, calls: Call[], answers: boolean[] = []): Promise<{ v: CodeSessionView; asked: CodePending[] }> => {
    const asked: CodePending[] = []
    send(text, calls)
    for (;;) {
      await until(() => !!view().pending || !view().running, 'a question or the end')
      const p = view().pending
      if (!p) return { v: view(), asked }
      asked.push(p)
      code.respond(id, p.id, { approve: answers.shift() ?? false })
      await until(() => view().pending?.id !== p.id, 'the answer to land')
    }
  }
  const scenes = (v = view()): Extract<CodeEntry, { kind: 'scene' }>[] => v.entries.filter((e): e is Extract<CodeEntry, { kind: 'scene' }> => e.kind === 'scene')
  const begin = async (name: string, story: boolean): Promise<string> => {
    const dir = join(outDir, name)
    const files: Record<string, string> = story ? { 'writer.md': '# How to write\n\nPlain sentences about the lamp. GUIDE-MARK\n', 'chapters/Chapter 01.md': 'The first night was quiet.\n', 'state/plot.md': 'Night three.\n' } : { 'lamp.txt': LAMP, '.env': 'TOKEN=DUMMY-SECRET-0000\n', 'AGENTS.md': 'Keep the lamp lit. NOTES-MARK\n' }
    for (const [file, content] of Object.entries(files)) {
      await mkdir(join(dir, file, '..'), { recursive: true })
      await writeFile(join(dir, file), content)
    }
    id = (await code.newSession(null, dir, story))!.id
    mine.push(id)
    if (story) code.agreeToRules(id, false)
    return dir
  }

  const opened: string[] = []
  const had = kvGet('story.opencode.signins')
  const proxies = Object.fromEntries(['HTTPS_PROXY', 'HTTP_PROXY'].map((name) => [name, process.env[name]]))
  const model = await madeUpModel()
  try {
    kvDelete('story.opencode.signins')
    kvDelete('code.choices')
    useTestBrowser((url) => void opened.push(url))
    useTestService(model.at)
    useTestOpenCode({ command: node, args: [program], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_OPENCODE_HOME: home } })
    useTestReleases('http://127.0.0.1:9/', { version: '2.5.1', exe: program })
    await reload()
    await js(`${TO_CODE}`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Code')?.click()`)

    // ——— Signing in, on the page ———
    let folder = await begin('Lamp signed in', false)
    code.setAgent(id, { agent: 'opencode' })
    await ui(`[...document.querySelectorAll('.code-session-item')].some((b) => b.textContent.includes('Lamp signed in'))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((b) => b.textContent.includes('Lamp signed in'))?.click()`)
    await ui(`[...document.querySelectorAll('.code-view .code-chip')].some((b) => /OpenCode 2/.test(b.textContent))`)
    await js(`[...document.querySelectorAll('.code-view button.code-chip')].find((b) => /OpenCode 2/.test(b.textContent))?.click()`)
    const offered = await ui(`document.querySelectorAll('.story-sign-ins li').length === 4 && /ChatGPT/.test(${says('openai')})`)
    check('sign-in: the OpenCode panel lists the services, and nothing is signed in to or opened by itself', offered && openCodeState().signIns.every((x) => x.models === null) && opened.length === 0 && !existsSync(join(home, 'attempts.txt')))
    await press('Sign in', row('openai'))
    const waiting = await ui(`/Waiting for you to sign in at auth\\.openai\\.com/.test(${says('openai')})`)
    check('sign-in: its page is opened in your browser, and the panel says where', waiting && opened.join() === 'https://auth.openai.com/oauth/authorize?state=x' && (await js(`[...document.querySelectorAll('.story-sign-ins button')].filter((b) => b.textContent.trim() === 'Sign in').every((b) => b.disabled)`)), opened)
    const second = await signInOpenCode('xai').then(() => '', String)
    await press('Cancel', row('openai'))
    await until(() => !openCodeState().signing, 'the cancel')
    check('sign-in: one at a time, and it can be cancelled', /other sign-in/.test(second) && signedIn() === null && openCodeState().signInProblem === null && / DELETE $/.test(await readFile(join(home, 'attempts.txt'), 'utf8')), second)
    await mode({ answer: 'no' })
    await signInOpenCode('openai')
    check('sign-in: one that is turned down says so', signedIn() === null && /ChatGPT didn't sign you in: access_denied/.test(openCodeState().signInProblem ?? '') && (await ui(`/access_denied/.test(document.querySelector('.story-sign-ins [role="alert"]')?.textContent ?? '')`)), openCodeState().signInProblem)
    const before = opened.length
    await mode({ page: 'https://auth.openai.com.example.com/', answer: 'yes' })
    await signInOpenCode('openai')
    check('sign-in: a page that is not the service is not opened', opened.length === before && signedIn() === null && /isn't one Tasogare knows/.test(openCodeState().signInProblem ?? ''), openCodeState().signInProblem)
    await mode({ page: 'https://github.com/login/device', instructions: 'Enter code: WREN-1234' })
    const device = signInOpenCode('github-copilot')
    check('sign-in: a code the service asks for is shown', (await ui(`document.querySelector(${JSON.stringify(`${row('github-copilot')} code`)})?.textContent === 'WREN-1234'`)) && opened.at(-1) === 'https://github.com/login/device')
    await new Promise((r) => setTimeout(r, 300))
    await js(`document.querySelector('.story-sign-ins')?.scrollIntoView()`)
    await shot('e2e-signin.png')
    await widen(720)
    await shot('e2e-signin-720.png')
    await widen()
    await press('Cancel', row('github-copilot'))
    await device
    await mode({ answer: 'yes' })
    await press('Sign in', row('openai'))
    await until(() => !!signedIn(), 'the sign-in')
    check('sign-in: once done, the models it gives you are there to choose, and only those that can work with tools', signedIn()!.join() === 'gpt-9-lamp,lamp-plan' && (await ui(`/Signed in · 2 models/.test(${says('openai')}) && [...document.querySelectorAll('.code-view select[aria-label="Model"] optgroup')].some((g) => g.label === 'ChatGPT plan, through OpenCode' && g.children.length === 2)`)), signedIn())

    // ——— A model that came out since ———
    // Asked once since the sign-in, so that the next time is too soon.
    await mode({})
    await refreshSignIns()
    await mode({ newer: ['lamp-next'] })
    await refreshSignIns()
    const soon = signedIn()
    const began = Date.now()
    const pressed = await press('Check for updates', '.story-opencode')
    const came = await ui(`/Signed in · 3 models/.test(${says('openai')})`)
    check('sign-in: a model that came out since is found by Check for updates, and the service is not asked again before that', soon?.length === 2 && came && !!signedIn()?.includes('lamp-next'), { soon, now: signedIn(), pressed, took: Date.now() - began, latest: openCodeState().latest, problem: openCodeState().problem })
    await mode({})

    const real = process.env.TWILIGHT_OPENCODE
    for (const which of real ? ['stand-in', 'real'] : ['stand-in']) {
      const standIn = which === 'stand-in'
      const what = `sign-in${standIn ? '' : ' (real)'}`
      const name = standIn ? 'gpt-9-lamp' : 'gpt-6-sol'
      if (!standIn) {
        // No way out: a sign-in is begun and turned down here, and what it is then given is made up.
        for (const proxy of Object.keys(proxies)) process.env[proxy] = 'http://127.0.0.1:9'
        useTestOpenCode(null)
        useTestReleases('http://127.0.0.1:9/', { version: '2.5.1', exe: real! })
        kvDelete('story.opencode.signins')
        opened.length = 0
        const attempt = signInOpenCode('openai')
        await until(() => !!openCodeState().signing?.url || !openCodeState().signing, 'the page')
        const address = new URL(opened[0] ?? 'https://none.example/')
        await fetch(`${address.searchParams.get('redirect_uri')}?error=access_denied&state=${address.searchParams.get('state')}`).catch(() => {})
        await attempt
        check(`${what}: OpenCode begins one at the service's own page, and one turned down there is said`, address.hostname === 'auth.openai.com' && opened.length === 1 && signedIn() === null && /ChatGPT didn't sign you in/.test(openCodeState().signInProblem ?? ''), [opened, openCodeState().signInProblem])
        await withOpenCode(real!, {}, async (call) => {
          await new Promise((r) => setTimeout(r, 1500))
          await call('POST', '/api/credential', { integrationID: 'openai', value: { type: 'oauth', methodID: 'chatgpt-token-sharing', access: ACCESS, refresh: 'made-up-refresh', expires: Date.now() + 864e5, metadata: { clientID: 'made-up', scopes: [], email: 'wren@example.com' } } })
        })
        kvSet('story.opencode.signins', { models: { openai: [] } })
        await refreshSignIns(true)
        check(`${what}: it lists what the sign-in gives`, !!signedIn()?.includes(name) && openCodeState().signIns[0].models!.find((m) => m.value === name)!.efforts.includes('high'), signedIn())
      }

      // ——— Coding on it ———
      model.asked.length = 0
      if (standIn) {
        await choose('Model', `signin:openai::${name}`)
        await until(() => view().engine?.open?.model === name, 'the model')
      } else {
        folder = await begin('Lamp signed in, real', false)
        code.setAgent(id, { agent: 'opencode', open: { provider: 'signin:openai', model: name, effort: 'high' } })
      }
      const lit = await run('Light the lamp.', [['read', { path: 'lamp.txt' }], ['edit', { path: 'lamp.txt', oldString: 'oil = low', newString: 'oil = full' }], ['write', { path: 'log.txt', content: 'lit' }], ['read', { path: '.env' }], ['read', { path: join(outDir, 'outside.txt') }]], [true, true])
      const first = model.asked[0]
      const text = (): string => model.asked.map((a) => a.text).join('\n')
      check(
        `${what}, coding: an edit is shown first and then made, and what needs a yes still does`,
        lit.v.error === null && lit.asked.slice(0, 2).map((p) => p.kind).join() === 'edit,write' && !!lit.asked[0].diff?.some((d) => d.text === 'oil = full') && (await readFile(join(folder, 'lamp.txt'), 'utf8')).includes('oil = full') && (await readFile(join(folder, 'log.txt'), 'utf8')) === 'lit' && !text().includes('DUMMY-SECRET'),
        { error: lit.v.error, asked: lit.asked.map((p) => [p.kind, p.path]), last: lit.v.entries.slice(-4) }
      )
      check(
        `${what}, coding: the service gets the tools the checks know, the rules, and nothing of this PC`,
        namesOf(first).sort().join() === 'edit,glob,grep,read,shell,tasogare_ask_user,tasogare_delete_file,tasogare_send_helper,tasogare_update_tasks,webfetch,write' && first.headers.authorization === `Bearer ${ACCESS}` && first.body.model === name && systemOf(first).includes('Tasogare checks every call') && systemOf(first).includes('NOTES-MARK') && !/PC-MARK|<env>|Today's date|NEARBY-NOTES/.test(text()) && systemOf(first).split(`\\${userInfo().username}\\`).length <= 2,
        { names: namesOf(first), system: systemOf(first).slice(0, 600) }
      )
      if (standIn) {
        const starts = (await readFile(join(home, 'starts.jsonl'), 'utf8')).trim().split('\n').map((l) => (JSON.parse(l) as { env: Record<string, string> }).env.OPENCODE_DISABLE_MODELS_FETCH)
        check('sign-in: a message never has OpenCode look for newer models', starts.length > 0 && starts.every((x) => x === '1'), starts)
      }
      await code.undo(id, true)
      check(`${what}, coding: and Undo puts it back`, (await readFile(join(folder, 'lamp.txt'), 'utf8')) === LAMP && !existsSync(join(folder, 'log.txt')))
      check(`${what}: it is paid for by your plan there, and costs nothing here`, view().engine?.paidBy === 'plan' && view().engine?.plan === 'ChatGPT' && view().engine?.cost === 0, view().engine)
      if (standIn) {
        check('sign-in: the page says so', await ui(`document.querySelector('.code-view .story-paid')?.textContent.trim() === 'ChatGPT plan'`))
        await js(`[...document.querySelectorAll('.story-opencode button')].find((b) => b.textContent.trim() === 'Done')?.click()`)
        await shot('e2e-signin-coding.png')
      }

      // ——— A story on it ———
      model.asked.length = 0
      folder = await begin(`Lamp story, ${which}`, true)
      code.setStoryOptions(id, { runner: 'opencode', open: { provider: 'signin:openai', model: name, effort: 'low' } })
      model.mode.slow = true
      send('Wren lights the lamp.', [['write_draft', { text: SCENE }], ['read_file', { path: 'state/plot.md' }], ['save_section', { chapter: 'Chapter 01' }]])
      await until(() => !view().running || scenes().some((e) => e.status === 'writing' && e.text.startsWith('Rowan counted')), 'the scene')
      const early = scenes()[0]?.status === 'writing' && !scenes()[0].text.includes('was lit')
      await until(() => !view().running, 'the first reply')
      model.mode.slow = false
      const done = view()
      check(`${what}, story: a scene shows while it is being written, then is saved once`, early && !done.error && scenes(done).length === 1 && scenes(done)[0].text === SCENE && scenes(done)[0].status === 'saved' && (await readFile(join(folder, 'chapters', 'Chapter 01.md'), 'utf8')).includes(SCENE) && done.entries.at(-1)?.kind === 'assistant', { early, error: done.error, entries: done.entries.map((e) => [e.kind, 'text' in e ? e.text.slice(0, 60) : '']) })
      const told = model.asked[0]
      check(
        `${what}, story: the service gets the story's rules and tools, and nothing else`,
        systemOf(told).trim().startsWith('You') && systemOf(told).includes('GUIDE-MARK') && namesOf(told).sort().join() === 'story_back_up,story_consult_story_agent,story_edit_file,story_let_characters_act,story_list_files,story_list_headings,story_open_instructions,story_permissions,story_propose_changes,story_propose_story_agent,story_read_file,story_read_files,story_read_sections,story_review_section,story_roll_dice,story_save_section,story_search_files,story_suggest_arc_end,story_write_draft,story_write_file' && !/OWN-PROMPT-MARK|PC-MARK|<env>|Your Model|Today's date|OpenCode/.test(systemOf(told)) && !told.body.verbosity && !told.body.text?.verbosity,
        { names: namesOf(told), system: [systemOf(told).slice(0, 300), systemOf(told).slice(-300)], verbosity: told.body.text }
      )
      const on = await say('And then?')
      check(`${what}, story: each request begins with all of the one before, so the cache holds`, !on.error && model.asked.every((a, i) => i === 0 || a.text.startsWith(model.asked[i - 1].text.slice(0, -2))) && (on.story?.cached ?? 0) > 0.8, { error: on.error, cached: on.story?.cached, lengths: model.asked.map((a) => a.text.length) })

      // ——— When the service says no ———
      const asked = model.asked.length
      model.mode.status = 503
      const tired = await say('Are you there?')
      check(`${what}: it stops asking a service that keeps failing`, !!tired.error && model.asked.length - asked === 3, { error: tired.error, asked: model.asked.length - asked })
      Object.assign(model.mode, { status: 429, code: 'subscription_sharing_usage_limit_exceeded' })
      const spent = await say('Now?')
      check(`${what}: a plan that has run out is said, not asked again and again`, (standIn ? /resting/ : /usage limit/i).test(spent.error ?? '') && (standIn || model.asked.length - asked === 4), { error: spent.error, asked: model.asked.length - asked })
      Object.assign(model.mode, { status: undefined, code: undefined })
      check(`${what}: and the story goes on after`, !(await say('Again, then.')).error, view().error)

      // ——— A long story, on a model said to have little room ———
      if (!standIn) {
        await begin('Lamp story in a small room', true)
        code.setStoryOptions(id, { runner: 'opencode', open: { provider: 'signin:openai', model: name, effort: '' } })
        useTestService(model.at, { [name]: { limit: { context: 12_000, output: 2_000 } } })
        model.asked.length = 0
        let long = view()
        for (let i = 0; i < 6 && !long.error && !long.entries.some((e) => e.kind === 'note'); i++) long = await say(`Night ${i}. ${'The tide came in and the gulls went out. '.repeat(250)}`)
        const still = await say('Is the lamp still lit?')
        useTestService(model.at)
        check(
          `${what}: a long story is summed up, said so, and goes on by the same rules`,
          !long.error && !still.error && long.entries.some((e) => e.kind === 'note' && /summarized/.test(e.text)) && model.asked.at(-1)!.text.includes('SUMMARY-MARK') && systemOf(model.asked.at(-1)!).includes('GUIDE-MARK') && !model.asked.some((a) => /PC-MARK|<env>|Today's date/.test(a.text)),
          { errors: [long.error, still.error], kinds: long.entries.map((e) => e.kind), asked: model.asked.map((a) => [a.text.length, namesOf(a).length, systemOf(a).slice(0, 80), a.text.slice(-160)]) }
        )
      }

      // ——— Signing out ———
      if (standIn) {
        const sent = model.asked.length
        await mode({ brokenPlugin: true })
        const broken = await say('Without the plugin?')
        check("sign-in: nothing is sent when Tasogare's part isn't there", /nothing was sent/.test(broken.error ?? '') && model.asked.length === sent && broken.story?.unsent === 'Without the plugin?', broken.error)
        await mode({ ended: true })
        const ended = await say('Still in?')
        check('sign-in: one the service has ended is said, and nothing is sent', /signed out of ChatGPT/.test(ended.error ?? '') && signedIn() === null && model.asked.length === sent && ended.story?.unsent === 'Still in?', ended.error)
        await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)
        await ui(`[...document.querySelectorAll('.code-session-item')].some((b) => b.textContent.includes('Lamp story'))`)
        await js(`[...document.querySelectorAll('.code-session-item')].find((b) => b.textContent.includes('Lamp story'))?.click()`)
        check('sign-in: and the page says to sign in again', await ui(`/signed out of ChatGPT\\. Sign in again/.test(document.querySelector('.story-view .story-engine-note')?.textContent ?? '')`))
        await new Promise((r) => setTimeout(r, 900))
        await shot('e2e-signin-story.png')
        await mode({ answer: 'yes' })
        await signInOpenCode('openai')
        check('sign-in: signing in again goes on with the one account, where it left off', !!signedIn() && (JSON.parse(await readFile(join(app.getPath('userData'), 'opencode', 'home', 'data', 'signins.json'), 'utf8')) as object[]).length === 1 && !(await say('Back again.')).error, view().error)
        await mode({})
      }
      const sent = model.asked.length
      await signOutOpenCode('openai')
      const left = await say('And now?')
      check(`${what}: signing out ends it, and nothing is sent after`, signedIn() === null && /signed out of ChatGPT/.test(left.error ?? '') && model.asked.length === sent, left.error)
      if (standIn) check('sign-in: and OpenCode has forgotten it', (await readFile(join(app.getPath('userData'), 'opencode', 'home', 'data', 'signins.json'), 'utf8')) === '[]' && !existsSync(join(home, 'looked.txt')))
      else check(`${what}: and OpenCode has forgotten it`, (await withOpenCode(real!, {}, async (call) => (await call<{ data: object[] }>('GET', '/api/credential')).data)).length === 0)
    }

    // Tasogare's own store never has it, wherever it might be put by mistake.
    const data = app.getPath('userData')
    const holding = readdirSync(data).filter((f) => /^twilight\.db/.test(f) && readFileSync(join(data, f)).includes(ACCESS))
    check('sign-in: Tasogare keeps nothing of a sign-in itself', holding.length === 0, holding)
  } finally {
    for (const x of mine) await code.deleteSessionForever(x).catch(() => {})
    for (const [name, value] of Object.entries(proxies)) if (value === undefined) delete process.env[name]
      else process.env[name] = value
    if (had) kvSet('story.opencode.signins', had)
    else kvDelete('story.opencode.signins')
    kvDelete('code.choices')
    useTestService(null)
    useTestOpenCode(null)
    useTestReleases(null)
    model.close()
  }
}
