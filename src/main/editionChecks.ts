import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodeSessionView } from '@shared/code'
import { NO_PLANS } from '@shared/story'
import * as code from './code/agent'
import { planNow, useTestClaudeCode } from './code/claudeCode'
import { beginEngine, choicesOf, setEngine, storyStatus } from './code/engine'
import { useTestOpenCode } from './code/openCode'
import { openCodeState, signInOpenCode, signOutOpenCode, useTestReleases } from './code/openCodeSetup'
import { kvDelete, kvGet, kvSet } from './db'
import { ADDON, EDITION, LOCAL, plansAllowed, useTestPlans } from './edition'
import { FAKE_OPENCODE } from './openCodeChecks'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'
import { TO_CODE } from './testNav'
import { state as updateState } from './updates'

// The two ways Tasogare is built (edition.ts), part of section 68: the one on GitHub uses no plan
// and no sign-in, whatever asks for one, and a session your own copy began on a plan can be gone on
// with there. It runs first. In your own copy it turns plans off for a while and on again for the
// checks after it, which need them; the version on GitHub has no way to turn them on, so it runs
// these and leaves the rest to your own copy's suite.

const KEY = 'sk-ant-dummy-for-tests'

export async function editionChecks({ check, js, shot, reload, outDir, node }: StoryCheckTools): Promise<void> {
  check('editions: plans are on only in your own copy, and the build says which it is', plansAllowed() === LOCAL && EDITION === `tasogare-edition:${LOCAL ? 'local' : 'github'}`, { EDITION, plans: plansAllowed() })
  // The add-on (scripts/addon.cjs) is built only by its own command: neither build the suite runs is
  // it, and the public one could never be, as it has no Local code to begin with.
  check('editions: neither build is the add-on, which only its own command makes', !ADDON && updateState().addon === false, { ADDON, addon: updateState().addon })

  const home = join(outDir, 'edition-claude')
  const openHome = join(outDir, 'edition-opencode')
  const folder = join(outDir, 'Edition story')
  const shed = join(outDir, 'Edition shed')
  for (const dir of [home, openHome, folder, shed]) await mkdir(dir, { recursive: true })
  await writeFile(join(folder, 'writer.md'), 'Plain sentences about the lamp.\n')
  await writeFile(join(home, 'claude.cjs'), FAKE_CLAUDE)
  await writeFile(join(openHome, 'opencode.cjs'), FAKE_OPENCODE)
  await writeFile(join(openHome, 'mode.json'), '{}')
  /** What each start of Claude Code was paid with, and how many messages reached it. */
  const starts = async (): Promise<string[]> => (await readFile(join(home, 'starts.txt'), 'utf8').catch(() => '')).split('\n').filter(Boolean)
  const sent = async (): Promise<number> => (await readFile(join(home, 'requests.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).length
  const said = (fn: () => unknown): string => {
    try {
      fn()
      return ''
    } catch (err) {
      return err instanceof Error ? err.message : String(err)
    }
  }
  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const press = (label: string, scope: string): Promise<boolean> =>
    js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${scope} button`)})].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); if (!b || b.disabled) return false; b.click(); return true })()`)
  const open = async (title: string): Promise<void> => {
    await ui(`[...document.querySelectorAll('.code-session-item')].some((b) => b.textContent.includes(${JSON.stringify(title)}))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((b) => b.textContent.includes(${JSON.stringify(title)}))?.click()`)
  }
  const idle = async (id: string): Promise<CodeSessionView> => {
    for (const end = Date.now() + 60_000; Date.now() < end && code.openSession(id).running; ) await new Promise((r) => setTimeout(r, 25))
    return code.openSession(id)
  }
  /** A session as your own copy leaves it in the data both share: begun on a plan. */
  const asYourOwnCopy = async (id: string, open?: { provider: string; model: string; effort: string }): Promise<string> => {
    const s = kvGet<{ id: string; story?: { billing: string; open?: unknown }; coder?: { billing: string } }>(`code.session.${id}`)!
    const copy = randomUUID()
    s.id = copy
    if (s.story) s.story.billing = 'plan'
    if (s.story && open) s.story.open = open
    if (s.coder) s.coder.billing = 'plan'
    kvSet(`code.session.${copy}`, s)
    kvSet('code.sessions', [copy, ...(kvGet<string[]>('code.sessions') ?? [])])
    await code.deleteSessionForever(id)
    return copy
  }

  const choices = ['story.choices', 'code.choices'].map((k) => [k, kvGet(k)] as const)
  const keyBefore = getSecret('provider:anthropic')
  const configBefore = process.env.CLAUDE_CONFIG_DIR
  delete process.env.CLAUDE_CONFIG_DIR
  deleteSecret('provider:anthropic')
  const mine: string[] = []
  try {
    useTestClaudeCode({ command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } })
    const program = join(openHome, 'opencode.cjs')
    useTestOpenCode({ command: node, args: [program], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_OPENCODE_HOME: openHome } })
    useTestReleases('http://127.0.0.1:9/', { version: '2.5.1', exe: program })

    // Two sessions your own copy began on a plan, and the choices it left for the next.
    kvSet('story.choices', { billing: 'plan' })
    kvSet('code.choices', { agent: 'claude', billing: 'plan' })
    const story = await asYourOwnCopy((await code.newSession(null, folder, true))!.id)
    const coding = await asYourOwnCopy((await code.newSession(null, shed))!.id)
    mine.push(story, coding)
    code.agreeToRules(story, false)
    const onPlan = code.openSession(story).story?.billing === 'plan' && code.openSession(coding).engine?.billing === 'plan'

    // Your own copy checks the same with its plans off; the version on GitHub has none to turn off.
    useTestPlans(false)
    check('editions: the version on GitHub has no way to turn plans on, even in its own tests', LOCAL || (useTestPlans(true), !plansAllowed()), { plans: plansAllowed() })
    useTestPlans(false)
    for (const provider of ['signin:openai', 'claude-agent']) {
      const previous = { provider, model: 'Lamp', effort: '' }
      const state = beginEngine({ runner: 'opencode', open: previous })
      setEngine(state, { effort: 'medium' })
      const saved = choicesOf(state, previous)
      check('editions: a hidden model survives an unrelated setting without running here · ' + provider,
        state.open === null && beginEngine(saved).open === null && saved.open?.provider === provider)
      useTestPlans(true)
      check('editions: only Local recovers the hidden choice · ' + provider, (beginEngine(saved).open?.provider ?? null) === (LOCAL ? provider : null))
      useTestPlans(false)
      setEngine(state, { open: { provider: 'mock', model: 'mock-a', effort: '' } })
      check('editions: choosing an available provider replaces the hidden choice · ' + provider, choicesOf(state, previous).open?.provider === 'mock')
    }
    const noKey = await storyStatus(true)
    check('editions: without a key, the public version finds Claude Code but never starts it', onPlan && noKey.found && noKey.plan === null && noKey.email === null && !noKey.apiKey && (await starts()).length === 0, { onPlan, noKey, starts: await starts() })

    setSecret('provider:anthropic', KEY)
    const status = await storyStatus(true)
    check('editions: with a key, it lists the models and says nothing of a plan', status.models.length === 2 && status.plan === null && status.email === null && status.apiKey && !status.problem && (await starts()).join() === KEY, { status, starts: await starts() })

    // ——— What was begun on a plan ———
    const stopped = []
    for (const id of mine) {
      code.send(id, 'Go on.')
      stopped.push((await idle(id)).error)
    }
    const asked = await planNow('main', null).then(() => '', (err: Error) => err.message)
    check('editions: a session begun on a plan sends nothing there, and says what to choose', stopped.every((e) => e?.includes(NO_PLANS)) && asked === NO_PLANS && (await sent()) === 0 && (await starts()).join() === KEY, { stopped, asked, starts: await starts() })

    // ——— Nothing else turns one on ———
    const refusals = [
      () => code.setStoryOptions(story, { billing: 'plan' }),
      () => code.setAgent(coding, { agent: 'claude', billing: 'plan' }),
      () => code.setStoryOptions(story, { open: { provider: 'claude-agent', model: 'opus', effort: '' } }),
      () => code.setAgent(coding, { open: { provider: 'signin:openai', model: 'gpt-9-lamp', effort: '' } })
    ].map(said)
    const signing = await signInOpenCode('openai').then(() => '', (err: Error) => err.message)
    const leaving = await signOutOpenCode('openai').then(() => '', (err: Error) => err.message)
    check('editions: a plan, Claude by OpenCode, signing in and signing out are all refused, not only hidden', refusals.every((r) => r === NO_PLANS) && signing === NO_PLANS && leaving === NO_PLANS && openCodeState().signIns.length === 0, { refusals, signing, leaving })

    // ——— The pages ———
    await reload()
    await js(`${TO_CODE}`)
    await ui(`!!document.querySelector('.code-kind')`)
    await press('Story mode', '.code-kind')
    await open('Edition story')
    const ways = `[...document.querySelectorAll('.story-pay button')].map((b) => b.textContent.trim()).join()`
    const note = (view: string): string => `(document.querySelector('${view} .story-engine-note')?.textContent ?? '').includes(${JSON.stringify(NO_PLANS)})`
    check('editions: Story mode offers the API key and OpenCode, and says why an old session waits', (await ui(`${ways} === 'API key,OpenCode' && ${note('.story-view')}`)) && (await js<boolean>(`!!document.querySelector('.story-paid')?.disabled`)), await js(ways))
    // Past the page's opening fade.
    await new Promise((r) => setTimeout(r, 2500))
    await shot('e2e-edition-story.png')
    await press('API key', '.story-pay')
    await ui(`!document.querySelector('.story-engine-note')`)
    code.send(story, 'Wren waits.')
    const wrote = await idle(story)
    check('editions: choosing the key is all it takes to go on', !wrote.error && wrote.story?.billing === 'api' && wrote.story.paidBy === 'api' && (await sent()) === 1 && (await starts()).every((s) => s === KEY), { error: wrote.error, starts: await starts() })

    await press('Code', '.code-kind')
    await open('Edition shed')
    const agents = `[...document.querySelectorAll('.code-agent option')].map((o) => (o.disabled ? '-' : '') + o.textContent.trim()).join()`
    const listed = (await ui(`${note('.code-view')} && ${agents} === "Tasogare's agent,-Claude plan, not in this version,Claude Agent, API key,OpenCode"`)) && (await js<string>(`document.querySelector('.code-agent').value`)) === 'plan'
    await new Promise((r) => setTimeout(r, 600))
    await shot('e2e-edition-code.png')
    code.setAgent(coding, { agent: 'claude', billing: 'api' })
    await open('Edition story')
    await reload()
    await js(`${TO_CODE}`)
    await open('Edition shed')
    check("editions: the Code tab's menu has no plan once the session is off it", listed && (await ui(`${agents} === "Tasogare's agent,Claude Agent, API key,OpenCode"`)), await js(agents))
    code.setAgent(coding, { agent: 'opencode' })
    await ui(`[...document.querySelectorAll('.code-view .code-chip')].some((b) => /OpenCode 2/.test(b.textContent))`)
    await js(`[...document.querySelectorAll('.code-view button.code-chip')].find((b) => /OpenCode 2/.test(b.textContent))?.click()`)
    const panel = await ui(`/Another agent to code with/.test(document.querySelector('.story-opencode')?.textContent ?? '')`)
    const words = await js<string>(`document.querySelector('.story-opencode')?.textContent ?? ''`)
    check("editions: OpenCode's panel names no plan or sign-in", panel && !/Claude plan|sign-in|Sign in|SuperGrok/.test(words) && (await js<number>(`document.querySelectorAll('.story-sign-ins li').length`)) === 0, words)

    // ——— Another model for a message of a story your own copy began, with OpenCode left on a plan's model ———
    const lived = await asYourOwnCopy(story, { provider: 'claude-agent', model: 'opus', effort: '' })
    mine.splice(mine.indexOf(story), 1, lived)
    await reload()
    await js(`${TO_CODE}`)
    await press('Story mode', '.code-kind')
    await open('Edition story')
    await ui(`document.querySelectorAll('.story-user-row').length > 0`)
    await js(`[...document.querySelectorAll('.story-user-row')].at(-1).querySelector('button[aria-label="Try with another model"]').click()`)
    await ui(`!!document.querySelector('.story-try')`)
    const waysToTry = await js<string>(`[...document.querySelectorAll('.story-try [role="radio"]')].map((b) => b.textContent.trim()).join()`)
    await press('API key', '.story-try')
    await ui(`[...document.querySelectorAll('.story-try button')].some((b) => b.textContent.trim() === 'Try it' && !b.disabled)`)
    await press('Try it', '.story-try')
    const stood = await ui(`document.querySelectorAll('.story-trial-side').length === 2`)
    const tested = code.listSessions().find((x) => x.title.startsWith('Test, '))?.id
    const answer = tested ? await idle(tested) : null
    check('editions: another model answers by the key, whatever OpenCode was left on', waysToTry === 'API key,OpenCode' && stood && answer?.error === null && answer.story?.billing === 'api' && answer.story.paidBy === 'api', { waysToTry, stood, error: answer?.error, page: await js(`document.querySelector('.code-error, .tw-toast, [role="alert"]')?.textContent ?? ''`) })
    if (tested) await code.dropTrial(tested)
    const at = code.openSession(lived).entries.findLastIndex((e) => e.kind === 'user')
    const byOpen = await code.tryModel(lived, at, { runner: 'opencode', billing: 'plan', model: 'opus', open: { provider: 'mock', model: 'lamp', effort: '' } }, 'Lamp').then((v) => v.id, (err: Error) => err.message)
    const went = code.listSessions().some((x) => x.id === byOpen)
    check('editions: and by OpenCode, whatever pays for Claude in the story', went, byOpen)
    if (went) {
      await idle(byOpen)
      await code.dropTrial(byOpen)
    }
    const still = await code.tryModel(lived, at, { runner: 'opencode', open: { provider: 'claude-agent', model: 'opus', effort: '' } }, 'Plan').then(() => '', (err: Error) => err.message)
    check('editions: a plan is still refused there, before anything is made', still === NO_PLANS && !code.listSessions().some((x) => x.title.startsWith('Test, ')), still)

    // ——— Both copies keep their choices in the same place ———
    // A model only your own copy can use is kept when the public one saves something else.
    const hidden = { provider: 'claude-agent', model: 'opus', effort: '' }
    kvSet('story.choices', { ...(kvGet<object>('story.choices') ?? {}), open: hidden })
    const fresh = (await code.newSession(null, folder, true))!
    mine.push(fresh.id)
    code.setStoryOptions(fresh.id, { effort: 'low' })
    const here = fresh.story?.billing
    const kept = ['story.choices', 'code.choices'].map((k) => kvGet<{ billing?: string }>(k)?.billing)
    const model = kvGet<{ open?: { provider?: string } | null }>('story.choices')?.open?.provider
    check("editions: saving another choice there keeps the model only your own copy can use", model === 'claude-agent' && fresh.story?.open?.provider !== 'claude-agent', { model, open: fresh.story?.open })
    useTestPlans(true)
    const back = (await code.newSession(null, folder, true))!
    mine.push(back.id)
    check("editions: a new session there is on the key, and your own copy still begins on the plan you chose", here === 'api' && kept.join() === 'plan,plan' && back.story?.billing === (LOCAL ? 'plan' : 'api'), { here, kept, back: back.story?.billing })
  } finally {
    useTestPlans(true)
    for (const id of mine) await code.deleteSessionForever(id)
    useTestClaudeCode(null)
    useTestOpenCode(null)
    useTestReleases(null)
    for (const [k, v] of choices) if (v === undefined || v === null) kvDelete(k)
      else kvSet(k, v)
    if (configBefore) process.env.CLAUDE_CONFIG_DIR = configBefore
    if (keyBefore) setSecret('provider:anthropic', keyBefore)
    else deleteSecret('provider:anthropic')
    await reload()
  }
}
