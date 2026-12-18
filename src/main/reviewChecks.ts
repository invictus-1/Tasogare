import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodeEntry, CodeSessionView } from '@shared/code'
import { reviewOf, type StoryCast, type StoryReview } from '@shared/story'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { useTestOpenCode } from './code/openCode'
import { useTestReleases } from './code/openCodeSetup'
import { found, holding, mustReview, remarks, review, reviewWith, type ReviewHost } from './code/storyReview'
import { asked, castWith } from './code/storyCast'
import { madeUpClaude } from './coderChecks'
import { kvDelete, kvGet, kvSet } from './db'
import { actors, FAKE_OPENCODE, madeUpModel, type Actor, type ActorAsked } from './openCodeChecks'
import * as providers from './providers'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { SPILL } from './showcase'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'
import { TO_CODE } from './testNav'

// The editorial reviewer, part of section 68, on each engine: what it is given and what it isn't, that
// a remark has to be about words that are there, that a section is reviewed once and never lost to it,
// when one is due, and that the page shows a held section only when it is finished. With
// TWILIGHT_OPENCODE and TWILIGHT_CLAUDE the real programs do the same, with a made-up model.

type Call = [string, object]
const KEY = 'dummy-lamp-key-0000'
const finding = (f: Record<string, string>): string => `=== FINDING ===\n${Object.entries(f).map(([k, v]) => `${k}: ${v}`).join('\n')}`
const NOTHING = '=== NOTHING ==='

export async function reviewChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  // ——— Worked out ———
  check('review: a quote is known again in another kind of quotation mark, with marks, and shortened', found('She said, “Nine — *no* more,” and left the oil can.', '"nine - no more," and left') && found('She took the lamp up the stair and lit it.', 'She took the lamp … lit it'))
  check("review: words that aren't there, or hardly any, are no quote", !found('She took the lamp.', 'She took the boat') && !found('She took the lamp.', 'a') && !found('She lit it and took the lamp.', 'took the lamp ... lit it'))
  const odd = remarks(`Here you go:\n\n**=== FINDING 1 ===**\n- **Weight:** Error\n- **About:** position\n- **Quote:** "She sat\non the step"\n- **Why:** She stood.\n=== END ===\nBye`)
  check('review: an answer is read forgivingly', odd?.length === 1 && odd[0].weight === 'error' && odd[0].about === 'position' && odd[0].quote === '"She sat on the step"' && odd[0].why === 'She stood.', odd)
  check('review: nothing wrong is an answer, and chatter is none', remarks(NOTHING)?.length === 0 && remarks('No issues found.')?.length === 0 && remarks('I am a lamp.') === null)
  const of = (weight: 'error' | 'likely' | 'style', quote: string, rule = ''): NonNullable<ReturnType<typeof remarks>>[number] => ({ weight, about: 'x', quote, rule, against: '', why: `Because of ${quote}.`, fix: '' })
  const kept = holding([of('style', 'lamp', 'Short sentences'), of('style', 'lamp went out', 'No adverbs'), of('likely', 'the lamp went out'), of('error', 'a whale sang'), of('error', 'the boat comes back'), of('error', 'the boat comes back')], 'Then the lamp went out.', ['Let the boat comes back at dawn.'], 'Short sentences. No lists.')
  check("review: what counts is in the section or in the author's words, a style remark needs their rule, and the worst comes first", kept.map((k) => `${k.weight}:${k.quote}:${k.missing}`).join('|') === 'error:the boat comes back:true|likely:the lamp went out:false|style:lamp:false', kept)
  check('review: at most eight', holding(Array.from({ length: 20 }, (_, i) => ({ ...of('likely', 'the lamp went out'), why: `Reason ${i}` })), 'the lamp went out', [], '').length === 8)
  const set = reviewWith({ when: 'every' }, { when: 'always' as never, hold: 'yes' as never, seconds: 5, model: 'x; rm' })
  check('review: settings that make no sense are brought into range or left out', set.when === 'every' && set.hold === undefined && set.seconds === 30 && set.model === undefined, set)
  check('review: no time limit (0) is kept, and so is 30 minutes', reviewWith({}, { seconds: 0 }).seconds === 0 && reviewWith({}, { seconds: 1800 }).seconds === 1800 && castWith(undefined, { seconds: 0 }).seconds === 0)
  {
    // With no time limit a slow answer is waited for; with one it is left out.
    const slow = { signal: new AbortController().signal, aside: () => new Promise<string>((r) => setTimeout(() => r('SLOW-MARK'), 1500)) }
    const [none, one] = await Promise.all([asked(slow, 0, { system: '', text: '', model: '' }), asked(slow, 1, { system: '', text: '', model: '' })])
    check('review and characters: with no time limit a slow answer is waited for', none.answer === 'SLOW-MARK' && one.answer === '' && /longer than 1 seconds/.test(one.why), { none, one })
  }

  const home = join(outDir, 'review-home')
  await mkdir(home, { recursive: true })
  for (const [name, text] of Object.entries({ 'claude.cjs': FAKE_CLAUDE, 'opencode.cjs': FAKE_OPENCODE, 'mode.json': '{}' })) await writeFile(join(home, name), text)
  const fakeClaude = { command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } }
  const fakeOpen = { command: node, args: [join(home, 'opencode.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_OPENCODE_HOME: home } }
  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)

  let id = ''
  let folder = ''
  const mine: string[] = []
  const view = (): CodeSessionView => code.openSession(id)
  const until = async (cond: () => boolean | Promise<boolean>, what: string): Promise<void> => {
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      if (await cond()) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`Review: timed out waiting for ${what} (${JSON.stringify({ error: view().error, last: view().entries.slice(-3) }).slice(0, 600)})`)
  }
  const at = (rel: string): Promise<string> => readFile(join(folder, rel), 'utf8').catch(() => '')
  const tools = (name: string): Extract<CodeEntry, { kind: 'tool' }>[] => view().entries.filter((e): e is Extract<CodeEntry, { kind: 'tool' }> => e.kind === 'tool' && e.tool === name)
  const scene = (): Extract<CodeEntry, { kind: 'scene' }> => view().entries.filter((e): e is Extract<CodeEntry, { kind: 'scene' }> => e.kind === 'scene').at(-1)!
  const setReview = (patch: Partial<StoryReview>): void => void code.setSettings(id, { review: patch })
  const begin = async (name: string, choices: Parameters<typeof code.setStoryOptions>[1]): Promise<void> => {
    folder = join(outDir, name)
    const files = {
      'writer.md': 'Plain sentences. Never begin with the weather. GUIDE-MARK\n',
      'index.md': '# Index\n\nThe lamp. INDEX-MARK\n',
      'roster.md': 'Wren: at the top of the stair. ROSTER-MARK\n',
      'chapters/Chapter 01.md': 'The lamp was new. CHAPTER-MARK\n',
      'state/now.md': '# Where the story stands\n\nWren holds the oil can. NOW-MARK\n',
      'state/active-arc.md': '# The long winter\n\nOrdinary days. EVERYDAY-MARK\n',
      'state/secret-tide.md': 'The tide is alive. SECRET-MARK\n',
      'characters/Wren.md': '# Wren\n\nLeft-handed. PROFILE-WREN\n',
      'characters/Rowan.md': '# Rowan\n\nRows the boat. PROFILE-ROWAN\n',
      'scenarios/Glass.md': '# Glass\n\n## Rules while it is on\n\nNobody can hear. ARC-MARK\n'
    }
    for (const [file, text] of Object.entries(files)) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), text)
    }
    id = (await code.newSession(null, folder, true))!.id
    mine.push(id)
    code.setStoryOptions(id, { ...choices, choices: false, askSaves: false })
    if (!view().story!.trusted) code.agreeToRules(id, false)
  }

  // ——— What is asked, put together without an engine ———
  await begin('Lamp alone', {})
  setReview({ when: 'every' })
  const jobs: { system: string; text: string }[] = []
  const host = (said: string, more: Partial<ReviewHost> = {}): ReviewHost => ({ signal: new AbortController().signal, acted: { count: 0 }, deeds: [], atOnce: 1, aside: async (job) => (jobs.push(job), finding({ weight: 'error', about: 'missing', quote: 'the gull steals the bread', why: 'It is not there.' })), said, earlier: [], open: [], guide: 'GUIDE-GIVEN', ...more })
  const gone = await review(folder, host('Continue.', { open: ['At noon the gull steals the bread.', 'Then they row out.'], earlier: ['Keep it quiet. EARLIER-MARK'] }), 'Noon came.', [])
  check('review: with "Continue" it is given what was still open, and can say by those words what is missing', jobs[0].text.includes('They said to go on with what was still open') && jobs[0].text.includes('2. Then they row out.') && jobs[0].text.includes('EARLIER-MARK') && gone.remarks === 1 && gone.text.includes('Asked for: "the gull steals the bread"'), gone)
  await code.setStoryOpen(id, ['The storm, later. LATER-MARK'], [])
  await review(folder, host('Two things.'), 'Noon came.', [])
  check("review: what the writer keeps for later is told as that, so it isn't missed", /keeps this of their request for a later section[\s\S]*LATER-MARK/.test(jobs[1].text), jobs[1].text.slice(-900))
  code.setSettings(id, { cast: { members: [{ name: 'Wren', documents: [], unknown: 'That the tide is alive. UNKNOWN-MARK' }] } })
  await review(folder, host('Go.'), 'Wren looked at the tide.', [])
  await review(folder, host('Go.'), 'Rowan looked at the tide.', [])
  check("review: what you said someone doesn't know goes along when they are in the section", jobs[2].text.includes('UNKNOWN-MARK') && !jobs[3].text.includes('UNKNOWN-MARK'))
  const refused = async (documents: object[]): Promise<string> => review(folder, host('Go.'), 'Noon.', documents).then(() => '', (err) => (err as Error).message)
  const secret = await refused([{ path: 'state/secret-tide.md' }])
  const nowhere = await refused([{ path: '../../e2e.json' }])
  check("review: a secret note and anything outside the story aren't given to it, and nothing is sent", /secret notes, so it isn't given to the reviewer/.test(secret) && !!nowhere && jobs.length === 4, { secret, nowhere })
  await mkdir(join(folder, 'world'), { recursive: true })
  for (const n of [1, 2, 3]) await writeFile(join(folder, `world/long-${n}.md`), `LONG-MARK-${n} ${'word '.repeat(20_000)}`)
  const deeds = [1, 2, 3].map((n) => ({ name: `Rower ${n}`, documents: [{ path: `world/long-${n}.md` }], did: 'Rows.' }))
  await review(folder, host('Go.', { deeds }), 'Noon.', [])
  check("review: documents of those who acted that are too long together don't keep a section from being reviewed", jobs.length === 5 && jobs[4].system.includes('LONG-MARK-2') && !jobs[4].system.includes('LONG-MARK-3'), jobs[4]?.system.length)
  setReview({ when: 'needed' })
  check('review: an everyday active arc alone is no reason for one', !mustReview(folder, false) && mustReview(folder, true))

  const configBefore = process.env.CLAUDE_CONFIG_DIR
  const keyBefore = getSecret('provider:anthropic')
  const choicesBefore = kvGet('story.choices')
  const settingsBefore = kvGet('story.settings')
  const standInBefore = useTestClaudeCode(null)
  const signIn = (dir: string | undefined): void => {
    if (dir) process.env.CLAUDE_CONFIG_DIR = dir
    else delete process.env.CLAUDE_CONFIG_DIR
  }
  const model = await madeUpModel()
  const claudeModel = await madeUpClaude()
  try {
    providers.saveProvider({ id: 'lamp', kind: 'openai', name: 'Lamp', baseUrl: model.at, enabled: true, shownModels: ['lamp-1'] }, KEY)
    await providers.listModels(true)
    const realOpen = process.env.TWILIGHT_OPENCODE
    const realClaude = process.env.TWILIGHT_CLAUDE
    for (const name of ['Claude Code', 'OpenCode', ...(realClaude ? ['Claude Code (real)'] : []), ...(realOpen ? ['OpenCode (real)'] : [])]) {
      const what = `review, ${name}`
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
      const byFile = standIn && !opened
      const answers = async (on: Record<string, Actor>): Promise<void> => {
        actors.on = on
        actors.asked = []
        if (byFile) {
          await writeFile(join(home, 'mode.json'), JSON.stringify({ cast: on }))
          await writeFile(join(home, 'cast.jsonl'), '')
        }
      }
      const asked = async (): Promise<ActorAsked[]> =>
        (byFile ? (await readFile(join(home, 'cast.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => JSON.parse(l) as ActorAsked) : [...actors.asked]).filter((a) => a.name === 'Reviewer')
      const ASIDE = /one of the people in a story|editorial reviewer of a story/
      const sent = async (): Promise<string> =>
        opened ? model.asked.filter((a) => !ASIDE.test(a.text)).at(-1)!.text : standIn ? (JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').filter((l) => !ASIDE.test(l)).at(-1)!) as { text: string }).text : claudeModel.asked.at(-1)!
      const named = (x: string): string => (opened || standIn ? x : `mcp__story__${x}`)
      const start = (text: string, list: Call[] = []): unknown => code.send(id, list.length ? `${text} CALLS ${JSON.stringify(list.map(([x, input]) => [named(x), input])).replaceAll('/', '\\/')}` : text)
      const say = async (text: string, list: Call[] = []): Promise<string> => {
        start(text, list)
        await until(() => !view().running, 'the reply')
        return sent()
      }
      const draft = (text: string): Call => ['write_draft', { text }]
      const look = (...paths: string[]): Call => ['review_section', { documents: paths.map((path) => ({ path })) }]
      const fix = (old_text: string, new_text: string): Call => ['edit_file', { path: 'scenes/current.md', old_text, new_text }]
      const save: Call = ['save_section', { chapter: 'Chapter 01', now: 'Date: the ninth\nWren waits.' }]
      const chapter = (): Promise<string> => at('chapters/Chapter 01.md')
      await begin(`Lamp with a reviewer, ${name}`, opened ? { runner: 'opencode', open: { provider: 'lamp', model: 'lamp-1', effort: '' } } : { runner: 'claude', billing: standIn ? 'plan' : 'api', model: 'opus' })

      // ——— Off, as it is until you choose ———
      await answers({ Reviewer: { says: NOTHING } })
      const off = await say('First night.', [draft('FIRST-SCENE.'), look(), save])
      check(`${what}: until you turn it on nothing is reviewed, and the section is saved as before`, view().error === null && off.includes('reviewer turned off') && (await asked()).length === 0 && (await chapter()).includes('FIRST-SCENE') && !scene().reviewed && !off.includes('An editorial reviewer can read'), { error: view().error, tools: tools('review_section') })

      // ——— Every section ———
      setReview({ when: 'every' })
      await answers({
        Reviewer: {
          says: [
            finding({ weight: 'style', about: 'opening', quote: 'Rain fell.', rule: 'Never begin with the weather', why: 'It begins with rain. WHY-STYLE' }),
            finding({ weight: 'error', about: 'position', quote: 'Wren sat on the step', why: 'Wren stood at the top of the stair. WHY-POSITION', fix: 'Let Wren stand.' }),
            finding({ weight: 'error', about: 'invented', quote: 'the whale sang', why: 'WHY-INVENTED' }),
            finding({ weight: 'style', about: 'taste', quote: 'oil can', rule: 'Use more colours', why: 'WHY-TASTE' }),
            finding({ weight: 'likely', about: 'missing', quote: 'Rowan knocks twice', why: 'WHY-MISSING' })
          ].join('\n')
        }
      })
      const all = await say('Second night. Rowan knocks twice.', [draft('Rain fell. Wren sat on the step with the oil can. SECOND-SCENE'), look('characters/Wren.md'), fix('Wren sat on the step', 'Wren stood above'), save])
      const [first, ...others] = await asked()
      check(`${what}: with it on the writer is told, and the section is reviewed once in a question of its own`, view().error === null && all.includes('An editorial reviewer can read a section') && !!first && !others.length, { error: view().error, n: others.length, tools: tools('review_section') })
      if (!first) continue
      check(`${what}: it is given your words, your guide, how the story stood, the roster and the documents named`, ['GUIDE-MARK', 'PROFILE-WREN'].every((x) => first.system.includes(x)) && ['Rowan knocks twice', 'FIRST-SCENE', 'Wren waits', 'ROSTER-MARK', 'SECOND-SCENE', 'First night'].every((x) => first.text.includes(x)), { system: first.system.slice(-500), text: first.text.slice(0, 2500) })
      check(`${what}: and no more than that`, !/INDEX-MARK|SECRET-MARK|PROFILE-ROWAN|EVERYDAY-MARK|You are writing with an author/.test(first.system + first.text) && first.tools === 0, first.tools)
      check(`${what}: the writer gets the remarks that hold, and none whose words aren't there or that are only taste`, all.includes('WHY-POSITION') && all.includes('WHY-STYLE') && all.includes('WHY-MISSING') && !all.includes('WHY-INVENTED') && !all.includes('WHY-TASTE') && all.indexOf('WHY-POSITION') < all.indexOf('WHY-MISSING') && all.indexOf('WHY-MISSING') < all.indexOf('WHY-STYLE') && all.includes('You decide.'), all.slice(-2500))
      check(`${what}: it corrects and saves, without another review`, (await chapter()).includes('Wren stood above') && !(await chapter()).includes('sat on the step') && scene().status === 'saved' && scene().reviewed === 'yes')
      check(`${what}: the page says how many remarks there were, and never which`, tools('review_section').at(-1)!.title === 'Reviewed: 3 remarks, the section was corrected' && !/WHY-/.test(JSON.stringify(view().entries)), tools('review_section').at(-1))

      // ——— Forgotten by the writer ———
      await answers({ Reviewer: { says: finding({ weight: 'error', about: 'object', quote: 'THIRD-SCENE', why: 'WHY-THIRD' }) } })
      const before = await chapter()
      const forgot = await say('Third night.', [draft('THIRD-SCENE.'), save])
      check(`${what}: a section the writer saves without it is reviewed first, and waits for the remarks`, (await asked()).length === 1 && forgot.includes('Not saved yet') && forgot.includes('WHY-THIRD') && (await chapter()) === before && scene().status === 'draft', tools('save_section').at(-1))
      await say('Then save it.', [save])
      check(`${what}: left as it is, it is saved the next time, and not reviewed again`, (await asked()).length === 1 && (await chapter()).includes('THIRD-SCENE') && tools('review_section').at(-1)!.title === 'Reviewed: 1 remark, the writer left the section as it was', tools('review_section').at(-1))
      await answers({ Reviewer: { says: NOTHING } })
      await say('Fourth night.', [draft('FOURTH-SCENE.'), save])
      check(`${what}: with nothing wrong it is saved in the same step`, (await asked()).length === 1 && (await chapter()).includes('FOURTH-SCENE') && tools('review_section').at(-1)!.title === 'Reviewed: nothing to correct' && scene().reviewed === 'yes', tools('review_section').at(-1))

      // ——— One that fails ———
      await answers({ Reviewer: { says: '', fail: true } })
      await say('Fifth night.', [draft('FIFTH-SCENE.'), look(), save])
      check(`${what}: a review that fails keeps nothing back, and you are told`, view().error === null && (await chapter()).includes('FIFTH-SCENE') && scene().reviewed === 'failed' && /couldn't be reviewed/.test(tools('review_section').at(-1)!.title) && (await asked()).length >= 1, { error: view().error, tool: tools('review_section').at(-1) })

      // ——— When needed ———
      setReview({ when: 'needed' })
      await answers({ Reviewer: { says: NOTHING }, Rowan: { says: 'Rowan hides the key. DEED-ROWAN' } })
      const quiet = await say('Sixth night.', [draft('SIXTH-SCENE.'), save])
      check(`${what}: an ordinary section isn't reviewed when it needn't be, whatever the active arc`, (await asked()).length === 0 && (await chapter()).includes('SIXTH-SCENE') && quiet.includes('The everyday arc of the story'), (await asked()).length)
      code.setSettings(id, { cast: { mode: 'dynamic' } as Partial<StoryCast> })
      await say('Seventh night.', [['let_characters_act', { characters: [{ name: 'Rowan', documents: [{ path: 'characters/Rowan.md' }], situation: 'The bell rings.' }] }], draft('SEVENTH-SCENE.'), save])
      const [after] = await asked()
      check(`${what}: one that characters acted for is, with what they decided and their own documents`, !!after && after.text.includes('DEED-ROWAN') && after.system.includes('PROFILE-ROWAN') && (await chapter()).includes('SEVENTH-SCENE'), { asked: !!after, tool: tools('review_section').at(-1) })
      if (!standIn) continue
      await answers({ Reviewer: { says: NOTHING } })
      await say('Eighth night.', [draft('EIGHTH-SCENE.'), save])
      check(`${what}: and the one after it isn't`, (await asked()).length === 0 && (await chapter()).includes('EIGHTH-SCENE'))
      await code.beginArc(id, 'scenarios/Glass.md', code.arcTextOf(id, 'scenarios/Glass.md')!, 'canon')
      await say('Ninth night.', [draft('NINTH-SCENE.'), save])
      check(`${what}: while an arc with rules of its own is on, every one is, by those rules`, (await asked()).length === 1 && (await asked())[0].system.includes('ARC-MARK'))
      await code.finishArc(id)

      // ——— Never twice ———
      setReview({ when: 'every' })
      await answers({ Reviewer: { says: finding({ weight: 'likely', about: 'x', quote: 'TENTH-SCENE', why: 'WHY-TENTH' }) } })
      const twice = await say('Tenth night.', [draft('TENTH-SCENE.'), look(), look(), draft('TENTH-SCENE, again.'), look()])
      check(`${what}: however often the writer asks, a section is reviewed once`, (await asked()).length === 1 && twice.includes('reviewed already') && scene().status === 'draft', (await asked()).length)
      await say('Darker.', [draft('TENTH-SCENE, darker.'), look(), save])
      check(`${what}: written anew for your next message, it is once more`, (await asked()).length === 2 && (await chapter()).includes('darker'), (await asked()).length)

      // ——— Too slow ———
      const saved = kvGet<Record<string, { review: Partial<StoryReview> }>>('story.settings')!
      const key = Object.keys(saved).find((k) => saved[k].review && k.toLowerCase().endsWith(`lamp with a reviewer, ${name}`.toLowerCase()))!
      const limit = (seconds: number): void => kvSet('story.settings', { ...saved, [key]: { ...saved[key], review: { ...saved[key].review, seconds } } })
      limit(2)
      await answers({ Reviewer: { says: NOTHING, wait: 20_000 } })
      const began = Date.now()
      await say('Eleventh night.', [draft('ELEVENTH-SCENE.'), save])
      check(`${what}: one that takes too long is left out, and the section saved`, Date.now() - began < 18_000 && (await chapter()).includes('ELEVENTH-SCENE') && tools('review_section').at(-1)!.output === 'The reviewer took longer than 2 seconds.', { ms: Date.now() - began, tool: tools('review_section').at(-1) })
      limit(180)

      // ——— Shown when it is finished ———
      setReview({ hold: true })
      code.setStoryOptions(id, { askSaves: true })
      await answers({ Reviewer: { says: finding({ weight: 'error', about: 'x', quote: 'in the cellar', why: 'WHY-HELD' }), wait: 700 } })
      start('Twelfth night.', [draft('TWELFTH-SCENE in the cellar.'), look(), fix('in the cellar', 'on the stair'), save])
      await until(() => tools('review_section').at(-1)!.status === 'running' && scene().text.includes('TWELFTH'), 'the review to begin')
      check(`${what}: held back, the section is marked so while it is reviewed, and you aren't asked yet`, scene().held === true && view().pending === null)
      await until(() => !!view().pending, 'the question')
      check(`${what}: you are asked once, when it is finished and in front of you`, scene().held === undefined && scene().text.includes('on the stair') && view().pending!.title === 'Add to Chapter 01' && !tools('edit_file').at(-1)!.diff, view().pending)
      code.respond(id, view().pending!.id, { approve: true })
      await until(() => !view().running, 'the save')
      check(`${what}: and it is saved as you saw it`, (await chapter()).includes('TWELFTH-SCENE on the stair') && scene().status === 'saved')
      await answers({ Reviewer: { says: NOTHING, wait: 20_000 } })
      start('Thirteenth night.', [draft('THIRTEENTH-SCENE.'), look(), save])
      await until(() => tools('review_section').at(-1)!.status === 'running' && scene().text.includes('THIRTEENTH'), 'the review to begin')
      await new Promise((r) => setTimeout(r, 400))
      const stopped = Date.now()
      code.stop(id)
      await until(() => !view().running, 'the stop')
      check(`${what}: stopping while it is reviewed shows you the draft, and saves nothing`, Date.now() - stopped < 8000 && scene().held === undefined && scene().text.includes('THIRTEENTH') && scene().status === 'draft' && !(await chapter()).includes('THIRTEENTH') && (await at('scenes/current.md')).includes('THIRTEENTH'), { ms: Date.now() - stopped, scene: scene() })

      // ——— Off again ———
      code.setStoryOptions(id, { askSaves: false })
      setReview({ when: 'off' })
      const over = await say('Last night.', [draft('LAST-SCENE.'), save])
      check(`${what}: turned off, it is told so and nothing is held back any more`, over.includes('turned off the editorial reviewer') && scene().held === undefined && (await chapter()).includes('LAST-SCENE'))
    }

    // ——— The window ———
    actors.on = {}
    signIn(configBefore)
    useTestClaudeCode(fakeClaude)
    await writeFile(join(home, 'mode.json'), JSON.stringify({ cast: { Reviewer: { says: NOTHING, wait: 2500 } } }))
    await storyStatus(true)
    await begin('Lamp with a review window', { runner: 'claude', billing: 'plan', account: 'main', model: 'opus' })
    await reload()
    await js(`${TO_CODE}`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)
    await ui(`[...document.querySelectorAll('.code-session-item')].some((x) => x.textContent.includes('Lamp with a review window'))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((x) => x.textContent.includes('Lamp with a review window'))?.click()`)
    await ui(`document.querySelector('.chat-title')?.textContent.includes('Lamp with a review window')`)
    const button = (text: string): Promise<boolean> => js(`(() => { const b = [...document.querySelectorAll('.story-view button')].find((x) => x.textContent.trim() === ${JSON.stringify(text)}); if (!b || b.disabled) return false; b.click(); return true })()`)
    await button('Review')
    check('review: the window opens on off, and shows no more than that', (await ui(`!!document.querySelector('.story-review')`)) && (await js<boolean>(`document.querySelectorAll('.story-review input').length === 3 && document.querySelector('.story-review input').checked`)))
    await js(`document.querySelectorAll('.story-review input')[2].click()`)
    check('review: when is chosen with a click, and the button says so', (await ui(`document.querySelectorAll('.story-review input').length === 4 && [...document.querySelectorAll('.story-finish')].some((b) => b.textContent === 'Review: every section')`)) && reviewOf(view().story!.settings).when === 'every')
    await js(`document.querySelectorAll('.story-review input')[3].click()`)
    await until(() => reviewOf(view().story!.settings).hold, 'the tick').catch(() => {})
    check('review: so is seeing it only when it is finished', reviewOf(view().story!.settings).hold)
    await new Promise((r) => setTimeout(r, 200))
    await shot('e2e-review.png')
    await widen(720)
    await new Promise((r) => setTimeout(r, 400))
    check('review: it fits a small window', (await js<unknown[]>(SPILL)).length === 0, await js(SPILL))
    check('review: and nothing in it is drawn over another line', await js<boolean>(`[...document.querySelector('.story-review').children].every((x, i, all) => !i || x.getBoundingClientRect().top >= all[i - 1].getBoundingClientRect().bottom - 1) && [...document.querySelectorAll('.story-review > *')].every((x) => x.scrollHeight <= x.clientHeight + 2 || !x.clientHeight)`))
    await shot('e2e-review-720.png')
    await widen()
    await js(`[...document.querySelectorAll('.story-review button')].find((b) => b.textContent === 'Done').click()`)
    code.send(id, `Light it. CALLS ${JSON.stringify([['write_draft', { text: 'HELD-WORDS on the page.' }], ['review_section', {}], ['save_section', { chapter: 'Chapter 01' }]])}`)
    check('review: on the page a held section is only said to be on its way', (await ui(`document.querySelector('.story-held')?.textContent.includes('Going over the section')`)) && !(await js<boolean>(`[...document.querySelectorAll('.story-scene')].some((s) => s.textContent.includes('HELD-WORDS'))`)))
    await shot('e2e-review-held.png')
    await button('Show it now')
    check('review: it can be looked at before', (await ui(`[...document.querySelectorAll('.story-scene')].some((s) => s.textContent.includes('HELD-WORDS'))`)) && view().running)
    await until(() => !view().running, 'the section')
    check('review: and says afterwards that it was reviewed', await ui(`document.querySelector('.story-scene-foot')?.textContent.includes('Saved to Chapter 01 · reviewed')`), await js(`document.querySelector('.story-scene-foot')?.textContent`))
  } finally {
    await widen()
    actors.on = {}
    actors.asked = []
    model.close()
    claudeModel.stop()
    for (const x of mine) await code.deleteSessionForever(x).catch(() => {})
    providers.deleteProvider('lamp')
    useTestOpenCode(null)
    useTestReleases(null)
    useTestClaudeCode(standInBefore)
    signIn(configBefore)
    if (keyBefore) setSecret('provider:anthropic', keyBefore)
    else deleteSecret('provider:anthropic')
    if (settingsBefore) kvSet('story.settings', settingsBefore)
    if (choicesBefore) kvSet('story.choices', choicesBefore)
    else kvDelete('story.choices')
    await providers.listModels(true)
  }
}
