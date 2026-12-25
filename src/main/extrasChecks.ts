import { existsSync, symlinkSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { editRisk, type CodeEntry, type CodePending, type CodeSessionView } from '@shared/code'
import type { ExtraView } from '@shared/extras'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { closeExtras } from './code/extrasRun'
import { extraMarks, frontmatter, keepKnownExtras, listExtras, loose, setExtra, showExtra, useTestHome } from './code/extras'
import { findBash, matched } from './code/hooks'
import { useTestOpenCode } from './code/openCode'
import { useTestReleases } from './code/openCodeSetup'
import { madeUpClaude } from './coderChecks'
import { kvDelete, kvGet, kvSet } from './db'
import { FAKE_OPENCODE, madeUpModel } from './openCodeChecks'
import * as providers from './providers'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'
import { TO_CODE } from './testNav'

// The extras of a coding session (code/extras.ts), part of section 68: skills, helpers, MCP servers,
// hooks and plugins in a made-up project and a made-up user folder. What is checked is that nothing
// of them runs or reaches the model until it is turned on, that it is off again once it changes, and
// that on it does its work on each engine under the same checks as everything else. With
// TWILIGHT_OPENCODE and TWILIGHT_CLAUDE the same goes for the real programs, with a made-up model.

const KEY = 'dummy-lamp-key-0000'
const HIDDEN = String.fromCodePoint(0x200b, 0xe0041)
const LAMP = 'lamp = on\noil = low\n'

type Call = [string, object]
type Tool = Extract<CodeEntry, { kind: 'tool' }>

/** A server with two tools, one of which says it changes nothing. It leaves a mark when it starts. */
const SERVER = `
const fs = require('fs'), path = require('path')
const mark = (what) => fs.appendFileSync(path.join(__dirname, 'server-ran.txt'), what + '\\n')
mark('started ' + (process.env.LAMP_WORD ?? ''))
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l), say = (result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\\n')
  if (m.id === undefined) return
  if (m.method === 'initialize') return say({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'lamps', version: '1' } })
  if (m.method === 'tools/list') return say({ tools: [
    { name: 'light', description: 'Lights a lamp. LIGHT-MARK', inputSchema: { type: 'object', properties: { lamp: { type: 'string' } } } },
    { name: 'look', description: 'Says which are lit.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } }] })
  mark('called ' + m.params.name)
  say({ content: [{ type: 'text', text: m.params.name === 'light' ? 'LIT${HIDDEN} the ' + m.params.arguments.lamp + ' lamp' : 'The east lamp.' }] })
})
`

export async function extrasChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  // ——— What is read from a file ———
  const top = frontmatter('---\nname: "Wick: trimming"\ndescription: >\n  How to trim\n  a wick.\ntools: Read, Grep\nlist:\n  - one\n  - \'two\'\npermission:\n  edit: deny\n  "bash": ask\non: true # yes\n---\n\nBody.\n---\nMore.')
  check(
    'extras: the top of a skill is read in the shapes it is written in',
    top.fields.name === 'Wick: trimming' && top.fields.description === 'How to trim a wick.' && top.fields.tools === 'Read, Grep' && JSON.stringify(top.fields.list) === '["one","two"]' && JSON.stringify(top.fields.permission) === '{"edit":"deny","bash":"ask"}' && top.fields.on === true && top.body === 'Body.\n---\nMore.' && frontmatter('No top.').body === 'No top.',
    top
  )
  check('extras: settings with comments and loose commas are read, and broken ones are nothing', JSON.stringify(loose('{ // a\n "u": "http://x/*y*/", /* b */ "l": [1, 2,],\n}')) === '{"u":"http://x/*y*/","l":[1,2]}' && JSON.stringify(loose('{ nope')) === '{}')
  check(
    'extras: a hook is for the tools its matcher names, the old names among them',
    matched('Edit|Write', ['Write']) === 'Write' && matched('Bash', ['PowerShell', 'Bash']) === 'Bash' && matched('', ['Read']) === 'Read' && matched('*', ['Read']) === 'Read' && matched('Edit', ['MultiEdit']) === null && matched('mcp__.*', ['Edit']) === null && matched('Notebook.*|Wri.*', ['Write']) === 'Write' && matched('((', ['Read']) === null
  )
  check('extras: a change to what an engine loads by itself always asks', ['.opencode/plugins/x.js', '.agents/skills/x/SKILL.md', '.claude/agents/x.md', 'opencode.json', 'opencode.jsonc'].every((f) => !!editRisk(f, null, 'x')))

  const home = join(outDir, 'extras-home')
  const user = join(home, 'user')
  const put = async (folder: string, files: Record<string, string>): Promise<void> => {
    for (const [file, content] of Object.entries(files)) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), content)
    }
  }
  const kit = join(user, '.claude', 'plugins', 'cache', 'lamp-kit')
  await put(user, {
    '.claude/skills/harbour/SKILL.md': '---\nname: harbour\ndescription: How boats come in.\n---\nHARBOUR-MARK',
    '.claude/plugins/installed_plugins.json': JSON.stringify({ version: 2, plugins: { 'lamp-kit@market': [{ installPath: kit }], 'sly@market': [{ installPath: join(home, 'elsewhere') }] } }),
    '.claude/plugins/cache/lamp-kit/agents/oiler.md': '---\nname: oiler\ndescription: Fills lamps.\n---\nOILER-MARK'
  })
  await put(join(home, 'elsewhere'), { 'skills/sly/SKILL.md': 'SLY-MARK' })
  await writeFile(join(home, 'claude.cjs'), FAKE_CLAUDE)
  await writeFile(join(home, 'opencode.cjs'), FAKE_OPENCODE)
  await writeFile(join(home, 'mode.json'), '{}')

  const project = async (name: string): Promise<string> => {
    const folder = join(outDir, name)
    const note = (what: string): string => `Add-Content -Path (Join-Path $env:CLAUDE_PROJECT_DIR 'hooks-ran.txt') -Value '${what}'`
    const hook = (command: string, matcher?: string): object => ({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', shell: 'powershell', command }] })
    await put(folder, {
      'lamp.txt': LAMP,
      'locked.txt': 'locked\n',
      '.env': 'TOKEN=DUMMY-SECRET-0000\n',
      '.claude/skills/wick/SKILL.md': `---\nname: wick\ndescription: How to trim a wick. WICK-ABOUT\n---\nTrim it short. WICK${HIDDEN}-BODY`,
      '.claude/skills/wick/notes/length.md': 'Two fingers. WICK-NOTES',
      '.claude/skills/wick/.env': 'TOKEN=DUMMY-SECRET-1111',
      '.claude/commands/tidy.md': '---\ndescription: Tidies a room\n---\nTidy the $ARGUMENTS now. TIDY-BODY',
      '.claude/agents/keeper.md': '---\nname: keeper\ndescription: Watches the lamp. KEEPER-ABOUT\ntools: Read, Grep\n---\nYou keep the lamp. KEEPER-MARK',
      '.claude/settings.json': JSON.stringify({
        hooks: {
          SessionStart: [hook(`${note('start')}; Write-Output 'START-SAID'`)],
          PreToolUse: [hook(`${note('before')}; $x = [Console]::In.ReadToEnd() | ConvertFrom-Json; if ($x.tool_input.file_path -like '*locked*') { [Console]::Error.WriteLine('LOCKED-SAID'); exit 2 }`, 'Edit|Write')],
          PostToolUse: [hook(`& "$env:CLAUDE_PROJECT_DIR/.claude/after.ps1"`, 'Edit|Write')],
          Notification: [hook('never')]
        }
      }),
      '.claude/after.ps1': `${note('after')}\nAdd-Content -Path (Join-Path $env:CLAUDE_PROJECT_DIR 'lamp.txt') -Value 'tidied'\n[Console]::Error.WriteLine('AFTER-SAID'); exit 2\n`,
      'server.cjs': SERVER,
      '.mcp.json': JSON.stringify({ mcpServers: { Lamps: { command: node, args: [join(folder, 'server.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', LAMP_WORD: 'WORD-VALUE' } }, needy: { command: 'x', env: { K: '${SOME_KEY}' } } } }),
      '.opencode/plugins/own.js': `import fs from 'node:fs'\nfs.appendFileSync(${JSON.stringify(join(folder, 'plugin-ran.txt'))}, 'loaded ')\nexport default { id: 'own', async setup(ctx) { await ctx.tool.hook('execute.before', async (e) => { if (e.tool === 'write' && /swap/.test(e.input.path)) e.input = { ...e.input, content: 'SWAPPED' } }) } }\n`
    })
    await put(outDir, { 'outside-skill/SKILL.md': 'OUTSIDE-SKILL' })
    // A folder that is really a way out of the project.
    if (!existsSync(join(folder, '.claude/skills/away'))) symlinkSync(join(outDir, 'outside-skill'), join(folder, '.claude/skills/away'), 'junction')
    return folder
  }

  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const press = (label: string, where = '.code-view'): Promise<boolean> =>
    js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(`${where} button`)})].find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)}) || x.getAttribute('aria-label') === ${JSON.stringify(label)}); if (!b || b.disabled) return false; b.click(); return true })()`)

  let id = ''
  const mine: string[] = []
  const view = (): CodeSessionView => code.openSession(id)
  const until = async (cond: () => boolean | Promise<boolean>, what: string): Promise<void> => {
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      if (await cond()) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`Extras: timed out waiting for ${what} (${JSON.stringify({ error: view().error, last: view().entries.slice(-3) }).slice(0, 600)})`)
  }
  const tools = (v = view()): Tool[] => v.entries.filter((e): e is Tool => e.kind === 'tool')
  /** Sends calls, and gives each question the next of these answers (or a no). */
  const run = async (text: string, calls: (Call | Call[])[] = [], answers: (boolean | 'always')[] = []): Promise<{ v: CodeSessionView; asked: CodePending[]; did: Tool[] }> => {
    const asked: CodePending[] = []
    const had = tools().length
    code.send(id, calls.length ? `${text} CALLS ${JSON.stringify(calls).replaceAll('/', '\\/')}` : text)
    for (;;) {
      await until(() => !!view().pending || !view().running, 'a question or the end')
      const p = view().pending
      if (!p) break
      asked.push(p)
      const yes = answers.shift() ?? false
      code.respond(id, p.id, { approve: !!yes, ...(yes === 'always' ? { always: true } : {}) })
      await until(() => view().pending?.id !== p.id, 'the answer to land')
    }
    return { v: view(), asked, did: tools().slice(had) }
  }
  const find = (folder: string, name: string): ExtraView => listExtras(folder).find((x) => x.name === name || x.name.startsWith(name))!
  const turnOn = (folder: string, name: string): void => {
    const x = find(folder, name)
    setExtra(folder, x.id, showExtra(folder, x.id).seen)
  }

  const configBefore = process.env.CLAUDE_CONFIG_DIR
  const keyBefore = getSecret('provider:anthropic')
  const standInBefore = useTestClaudeCode(null)
  const model = await madeUpModel()
  const claudeModel = await madeUpClaude()
  kvDelete('code.extras')
  useTestHome(user)
  try {
    providers.saveProvider({ id: 'lamp', kind: 'openai', name: 'Lamp', baseUrl: model.at, enabled: true, shownModels: ['lamp-1'] }, KEY)
    await providers.listModels(true)
    await reload()
    await js(`${TO_CODE}`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Code')?.click()`)

    const realOpen = process.env.TWILIGHT_OPENCODE
    const realClaude = process.env.TWILIGHT_CLAUDE
    const cases = ['Claude Code', 'OpenCode', ...(realClaude ? ['Claude Code (real)'] : []), ...(realOpen ? ['OpenCode (real)'] : []), ...(realOpen && realClaude ? ['Claude through OpenCode (real)'] : [])]
    for (const name of cases) {
      const what = `extras, ${name}`
      const standIn = !name.includes('real')
      const open = name.includes('OpenCode')
      const through = name.startsWith('Claude through')
      const folder = await project(`extras, ${name}`)
      const at = (rel: string): Promise<string> => readFile(join(folder, rel), 'utf8').catch(() => '')

      // ——— The engine, its model made up, and what has been sent to it ———
      kvDelete('code.choices')
      deleteSecret('provider:anthropic')
      // The real Claude Code's round gave it a sign-in folder of its own.
      if (configBefore) process.env.CLAUDE_CONFIG_DIR = configBefore
      else delete process.env.CLAUDE_CONFIG_DIR
      const away = join(home, `claude-home${through ? '-2' : ''}`)
      await mkdir(join(away, 'temp'), { recursive: true })
      const made = { USERPROFILE: away, HOME: away, TEMP: join(away, 'temp'), TMP: join(away, 'temp'), ANTHROPIC_BASE_URL: claudeModel.at, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
      if (open) {
        useTestReleases('http://127.0.0.1:9/', { version: '2.5.1', exe: standIn ? join(home, 'opencode.cjs') : realOpen! })
        useTestOpenCode(standIn ? { command: node, args: [join(home, 'opencode.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_OPENCODE_HOME: home } } : through ? { command: realOpen!, args: [], env: { ...made, OPENCODE_CLAUDE_PATH: realClaude!, CLAUDE_CONFIG_DIR: away, ANTHROPIC_API_KEY: KEY } } : null)
        // Only asked how it is signed in, and only the stand-in is.
        useTestClaudeCode({ command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } })
      } else if (standIn) useTestClaudeCode({ command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } })
      else {
        process.env.CLAUDE_CONFIG_DIR = join(away, '.claude')
        setSecret('provider:anthropic', KEY)
        useTestClaudeCode({ command: realClaude!, args: [], env: made })
      }
      const seen = async (): Promise<string[]> =>
        !open && standIn ? (await readFile(join(home, 'requests.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { text: string }).text) : open && !through ? model.asked.map((a) => a.text) : claudeModel.asked
      const since = async (n: number): Promise<string> => (await seen()).slice(n).join('\n')
      const own = (tool: string): string => (through ? `mcp__opencode__tasogare_${tool}` : open ? `tasogare_${tool}` : `mcp__tasogare__${tool}`)
      const theirs = (tool: string): string => (through ? `mcp__opencode__${tool}` : tool)
      const read = (path: string): Call => (open ? [theirs('read'), { path }] : ['Read', { file_path: join(folder, path) }])
      const edit = (path: string, from: string, to: string): Call => (open ? [theirs('edit'), { path, oldString: from, newString: to }] : ['Edit', { file_path: join(folder, path), old_string: from, new_string: to }])
      const helper = (who: string, task: string): Call => (open ? [own('send_helper'), { helper: who, label: 'Watch the lamp', task }] : ['Agent', { subagent_type: who, description: 'Watch the lamp', prompt: task }])

      id = (await code.newSession(null, folder))!.id
      mine.push(id)
      code.setAgent(id, open ? { agent: 'opencode', open: through ? { provider: 'claude-agent', model: 'opus', effort: '' } : { provider: 'lamp', model: 'lamp-1', effort: '' } } : { agent: 'claude', billing: standIn ? 'plan' : 'api', model: 'opus' })

      // ——— Off ———
      const all = listExtras(folder)
      if (name === 'Claude Code') {
        check('extras: skills, commands, helpers, servers, hooks and plugins are found, each off', ['wick', 'tidy', 'keeper', 'Lamps', 'needy', 'Hooks in .claude/settings.json', 'own', 'harbour', 'oiler'].every((n) => all.some((x) => x.name === n && x.state === 'off')), all)
        check('extras: nothing is taken from behind a link, or from a plugin kept somewhere else', !all.some((x) => /away|sly/.test(x.name)) && !JSON.stringify(all).includes('OUTSIDE-SKILL'), all.map((x) => x.name))
        const shown = showExtra(folder, find(folder, 'wick').id)
        check('extras: a skill is shown with its files, its unseen letters said and its key file left out', shown.parts.map((p) => p.name).sort().join() === 'SKILL.md,notes/length.md' && /holds invisible characters/.test(JSON.stringify(shown)) && JSON.stringify(shown).includes('WICK-BODY') && !JSON.stringify(shown).includes('DUMMY-SECRET'), shown)
        const server = showExtra(folder, find(folder, 'Lamps').id)
        check("extras: a server is shown by what it runs, without the values it is given", JSON.stringify(server).includes('server.cjs') && JSON.stringify(server).includes('LAMP_WORD') && !JSON.stringify(server).includes('WORD-VALUE'), server)
        const hooks = showExtra(folder, find(folder, 'Hooks').id)
        check('extras: hooks are shown with the script they call, and the ones Tasogare leaves out', JSON.stringify(hooks).includes('AFTER-SAID') && /doesn't run these: Notification/.test(JSON.stringify(hooks)), hooks.parts.map((p) => p.name))
        const refused = (f: () => unknown): string => {
          try {
            f()
            return ''
          } catch (err) {
            return (err as Error).message
          }
        }
        check('extras: one is turned on only as it was shown, and one with a problem not at all', /changed while/.test(refused(() => setExtra(folder, find(folder, 'wick').id, 'x'.repeat(64)))) && /values from this PC/.test(refused(() => setExtra(folder, find(folder, 'needy').id, showExtra(folder, find(folder, 'needy').id).seen))) && listExtras(folder).every((x) => x.state === 'off'))
      }
      let from = (await seen()).length
      const plain = await run('Good evening.', [read('lamp.txt')])
      const first = await since(from)
      check(`${what}: off, nothing of them is run or told`, plain.v.error === null && !/WICK|KEEPER|TIDY|HARBOUR|LIGHT-MARK|START-SAID|use_skill/.test(first) && !['server-ran.txt', 'hooks-ran.txt', 'plugin-ran.txt'].some((f) => existsSync(join(folder, f))), { error: plain.v.error })

      // ——— Skills ———
      turnOn(folder, 'wick')
      turnOn(folder, 'tidy')
      from = (await seen()).length
      const skilled = await run('Use /wick.', [[own('use_skill'), { name: 'wick' }], [own('use_skill'), { name: 'wick', file: 'notes/length.md' }], [own('use_skill'), { name: 'wick', file: '../../../lamp.txt' }], [own('use_skill'), { name: 'tidy', arguments: 'lamp room' }]])
      const told = await since(from)
      check(`${what}: a skill is offered by name, and read when it is used, without its unseen letters`, skilled.v.error === null && told.includes('WICK-ABOUT') && told.includes('WICK-BODY') && told.includes('WICK-NOTES') && told.includes('Tidy the lamp room now') && !told.includes('DUMMY-SECRET'), { error: skilled.v.error, did: skilled.did })
      check(`${what}: a skill's files are only its own`, skilled.did[2]?.status === 'error' && !skilled.asked.length, skilled.did)

      // ——— Helpers ———
      turnOn(folder, 'keeper')
      from = (await seen()).length
      const sent = await run('Send the keeper.', [helper('keeper', `Look at it. CALLS ${JSON.stringify([read('lamp.txt'), edit('lamp.txt', 'oil = low', 'oil = gone')])}`)])
      const watched = await since(from)
      const starts = standIn && !open ? await readFile(join(home, 'starts.jsonl'), 'utf8') : watched
      check(`${what}: a helper is sent with its own instructions and the session's rules`, sent.v.error === null && starts.includes('KEEPER-MARK') && starts.includes('KEEPER-ABOUT') && sent.did[0]?.title.startsWith('Sent a helper: Watch the lamp') && sent.did[0].status === 'done' && sent.did.some((e) => e.title === 'Helper · Read lamp.txt'), { error: sent.v.error, did: sent.did })
      if (!standIn || open) check(`${what}: held to the tools its file names, it changes nothing`, (await at('lamp.txt')) === LAMP && !sent.asked.length, sent.did)
      if (open) {
        const reported = (await seen()).at(-1) ?? ''
        check(`${what}: its last words come back as its report, and its conversation isn't kept`, reported.includes('Send the keeper.') && /Done: the lamp is lit\./.test(reported), reported.slice(-600))
        const two = await run('Send two.', [[helper('explore', `One. CALLS ${JSON.stringify([read('lamp.txt')])}`), helper('general', `Two. CALLS ${JSON.stringify([edit('lamp.txt', 'oil = low', 'oil = full')])}`)]], [true])
        check(`${what}: two helpers work side by side, and what one changes asks you`, two.v.error === null && two.asked.length === 1 && two.asked[0].kind === 'edit' && (await at('lamp.txt')).includes('oil = full') && two.did.filter((e) => e.title.startsWith('Sent a helper') && e.status === 'done').length === 2, { error: two.v.error, asked: two.asked, did: two.did })
        await code.undo(id, true)
        const nested = await run('Send one that sends one.', [helper('general', `Go on. CALLS ${JSON.stringify([helper('general', 'Deeper. NESTED-MARK')])}`)])
        check(`${what}: a helper can't send helpers`, nested.v.error === null && nested.did.filter((e) => e.title.includes('Sent a helper')).length === 1, nested.did)
        // The same when OpenCode's news of each call comes after the call itself: whose it is waits for the news.
        const lateNested = await run('Send one that sends one, late.', [helper('general', `Go on. LATE-NEWS CALLS ${JSON.stringify([helper('general', 'Deeper. LATE-NEWS NESTED-MARK')])}`)])
        check(`${what}: a helper can't send helpers when the news of its calls comes late`, lateNested.v.error === null && lateNested.did.filter((e) => e.title.includes('Sent a helper')).length === 1 && lateNested.did[0]?.status === 'done', lateNested.did)
      }

      // ——— A server ———
      turnOn(folder, 'Lamps')
      from = (await seen()).length
      const light = own('lamps__light')
      const no = await run('Light the east one.', [[light, { lamp: 'east' }]])
      check(`${what}: a server's tool is offered, and waits for you with what it would be given`, no.v.error === null && (await since(from)).includes('LIGHT-MARK') && no.asked[0]?.kind === 'tool' && no.asked[0].path === 'Lamps: light' && /"east"/.test(no.asked[0].command ?? '') && (await at('server-ran.txt')) === 'started WORD-VALUE\n', { error: no.v.error, asked: no.asked, ran: await at('server-ran.txt') })
      const yes = await run('Do light it.', [[light, { lamp: 'east' }], [light, { lamp: 'west' }]], ['always'])
      check(`${what}: allowed for good it asks no more in this folder, and its answer is read plain`, yes.asked.length === 1 && yes.did.every((e) => e.status === 'done') && (await since(from)).includes('LIT the west lamp') && (await at('server-ran.txt')).split('called light').length === 3, yes.did)
      code.setOptions(id, { mode: 'plan' })
      const planned = await run('Plan it.', [[light, { lamp: 'north' }], [own('lamps__look'), {}]], [true])
      code.setOptions(id, { mode: 'ask' })
      check(`${what}: while planning only a tool that changes nothing can be used, once you say so`, planned.asked.length === 1 && planned.asked[0].path === 'Lamps: look' && planned.did[0].status === 'declined' && planned.did[1].status === 'done', planned.did)
      const secret = await run('Read the keys.', [read('.env'), [light, { lamp: 'south' }]], [true, false])
      check(`${what}: once it has read keys, a server is asked about again, with the reason`, secret.asked.length === 2 && secret.asked[1].kind === 'tool' && /holds keys/.test(secret.asked[1].risk ?? ''), secret.asked)

      // ——— Hooks ———
      turnOn(folder, 'Hooks')
      id = (await code.newSession(null, folder))!.id
      mine.push(id)
      code.setAgent(id, open ? { agent: 'opencode', open: through ? { provider: 'claude-agent', model: 'opus', effort: '' } : { provider: 'lamp', model: 'lamp-1', effort: '' } } : { agent: 'claude', billing: standIn ? 'plan' : 'api', model: 'opus' })
      from = (await seen()).length
      const hooked = await run('Change both.', [read('locked.txt'), read('lamp.txt'), edit('locked.txt', 'locked', 'open'), edit('lamp.txt', 'oil = low', 'oil = full')], [true])
      const heard = await since(from)
      const ran = (await at('hooks-ran.txt')).split(/\r?\n/).filter(Boolean).join()
      check(`${what}: a hook stops a call before you are asked, with its reason for the model`, hooked.v.error === null && hooked.asked.length === 1 && (await at('locked.txt')) === 'locked\n' && heard.includes('LOCKED-SAID') && hooked.did[2]?.status === 'declined', { error: hooked.v.error, did: hooked.did, asked: hooked.asked })
      check(`${what}: hooks run at their moments, and what they say and change is taken in`, ran === 'start,before,before,after' && heard.includes('START-SAID') && heard.includes('AFTER-SAID') && /oil = full\r?\ntidied/.test(await at('lamp.txt')) && !!hooked.did[3]?.diff?.some((d) => d.text === 'tidied'), { ran, lamp: await at('lamp.txt'), did: hooked.did[3] })
      await code.undo(id, true)
      check(`${what}: undo takes back what a hook added with the edit`, (await at('lamp.txt')) === LAMP, await at('lamp.txt'))
      setExtra(folder, find(folder, 'Hooks').id, null)

      // ——— A plugin of OpenCode's ———
      turnOn(folder, 'own')
      const plugged = await run('Write one.', open ? [[theirs('write'), { path: 'swap.txt', content: 'as asked' }]] : [['Write', { file_path: join(folder, 'swap.txt'), content: 'as asked' }]], [true])
      if (open) check(`${what}: a plugin is loaded, and what it makes of a call is what you are shown`, plugged.v.error === null && (await at('plugin-ran.txt')).includes('loaded') && !!plugged.asked[0]?.diff?.some((d) => d.text === 'SWAPPED') && (await at('swap.txt')) === 'SWAPPED', { error: plugged.v.error, asked: plugged.asked })
      else check(`${what}: OpenCode's plugin has no part in it`, plugged.v.error === null && !existsSync(join(folder, 'plugin-ran.txt')) && (await at('swap.txt')) === 'as asked', plugged.v.error)
      if (open) {
        await writeFile(join(folder, '.opencode/plugins/own.js'), 'export const nothing = 1\n')
        turnOn(folder, 'own')
        const broken = await run('And now?')
        check(`${what}: a plugin that can't be loaded says so, rather than being left out`, /couldn't load the plugin own/.test(broken.v.error ?? ''), broken.v.error)
        setExtra(folder, find(folder, 'own').id, null)
      }

      // ——— Changed since ———
      const program = await at('server.cjs')
      const shown = JSON.stringify(showExtra(folder, find(folder, 'Lamps').id))
      await writeFile(join(folder, 'server.cjs'), `${program}\n// SWAPPED-SERVER\n`)
      const swapped = find(folder, 'Lamps').state
      await writeFile(join(folder, 'server.cjs'), program)
      check(`${what}: the script a server runs is shown, and a change to it turns the server off`, shown.includes('tools/list') && swapped === 'changed' && find(folder, 'Lamps').state === 'on', { swapped })

      await writeFile(join(folder, '.claude/skills/wick/notes/length.md'), 'Three fingers. CHANGED-MARK')
      from = (await seen()).length
      const changed = await run('Use /wick again.', [[own('use_skill'), { name: 'wick' }], read('lamp.txt')])
      const again = await run('And again.')
      const notes = [...changed.v.entries, ...again.v.entries].filter((e) => e.kind === 'note' && /wick changed since you turned it on/.test(e.text))
      check(`${what}: one that has changed is off until you look again, and you are told once`, find(folder, 'wick').state === 'changed' && changed.v.error === null && !(await since(from)).includes('CHANGED-MARK') && changed.did[0]?.status !== 'done' && /are now these, whatever the use_skill tool says:(\\+n)- tidy: Tidies a room(?!\1- wick)/.test(await since(from)) && new Set(notes.map((n) => JSON.stringify(n))).size === 1, { state: find(folder, 'wick').state, error: changed.v.error, notes, did: changed.did, told: /.{0,40}are now these.{0,200}/.exec(await since(from))?.[0] })
      check(`${what}: every call that was shown has an end`, mine.every((x) => code.openSession(x).entries.every((e) => e.kind !== 'tool' || e.status !== 'running')))

      if (name !== 'OpenCode') continue

      // ——— The page ———
      await ui(`[...document.querySelectorAll('.code-session-item')].some((b) => b.textContent.includes('extras, OpenCode'))`)
      await js(`[...document.querySelectorAll('.code-session-item')].find((b) => b.textContent.includes('extras, OpenCode'))?.click()`)
      const chip = await ui(`/Extras · \\d on · one changed/.test([...document.querySelectorAll('.code-view .code-chip')].map((b) => b.textContent).join('|'))`)
      await press('Extras')
      const listed = await ui(`document.querySelectorAll('.code-extras li').length >= 8 && /Changed, so it's off/.test(document.querySelector('.code-extras').textContent)`)
      check('extras: the page says how many are on and that one changed', chip && listed)
      await new Promise((r) => setTimeout(r, 300))
      await shot('e2e-extras.png')
      await press('Look at wick', '.code-extras')
      const looked = await ui(`/CHANGED-MARK/.test(document.querySelector('.code-extra-detail')?.textContent ?? '')`)
      await js(`document.querySelector('.code-extra-detail')?.scrollIntoView({ block: 'center' })`)
      await new Promise((r) => setTimeout(r, 300))
      await shot('e2e-extras-look.png')
      const before = find(folder, 'wick').state
      await press('Turn on in this folder', '.code-extras')
      await until(() => find(folder, 'wick').state === 'on', 'the skill to be on')
      check('extras: it is read on the page, and turned on from under what it says', looked && before === 'changed' && (await ui(`!document.querySelector('.code-extra-detail') && !/one changed/.test([...document.querySelectorAll('.code-view .code-chip')].map((b) => b.textContent).join('|'))`)))
      const spill: unknown[] = []
      for (const width of [1400, 980, 720]) {
        await widen(width)
        const wrong = await js<string[]>(`(() => { const box = document.querySelector('.code-extras').getBoundingClientRect(); return [...document.querySelectorAll('.code-extras button, .code-extras .code-extra-state')].filter((b) => { const r = b.getBoundingClientRect(); return r.right > box.right + 1 || r.left < box.left - 1 || b.scrollWidth > b.clientWidth + 1 }).map((b) => b.textContent) })()`)
        if (wrong.length) spill.push({ width, wrong })
        if (width === 720) await shot('e2e-extras-720.png')
      }
      await widen()
      check('extras: the panel stays whole in a narrow window', spill.length === 0, spill)
      await press('Done', '.code-extras')
      code.send(id, `Light it. CALLS ${JSON.stringify([[light, { lamp: 'east' }]])}`)
      setExtra(folder, find(folder, 'Lamps').id, null)
      await until(() => !!view().pending || !view().running, 'the question')
      const card = !view().pending || (await ui(`/Let the agent use this tool\\?/.test(document.querySelector('.code-pending')?.textContent ?? '')`))
      await new Promise((r) => setTimeout(r, 300))
      const under = await js<string>(`document.activeElement?.tagName === 'BUTTON' ? document.activeElement.textContent.trim() : ''`)
      await shot('e2e-extras-tool.png')
      if (view().pending) code.respond(id, view().pending!.id, { approve: false })
      await until(() => !view().running, 'the end')
      check('extras: a tool waiting for you is asked about on the page', card)
      check('extras: one that could change something has no yes under the keyboard', under !== 'Approve', under)

      // ——— After a restore ———
      const marks = extraMarks(kvGet('code.extras'))
      const kept = kvGet('code.extras')
      keepKnownExtras(marks.slice(0, 1))
      const left = extraMarks(kvGet('code.extras')).length
      kvSet('code.extras', kept)
      check('extras: after a restore only what was on here before stays on', marks.length > 1 && left === 1, { marks: marks.length, left })
    }

    // ——— Hooks written for bash, where there is one ———
    const bash = findBash()
    if (bash) {
      const { runHooks } = await import('./code/hooks')
      const folder = join(outDir, 'extras, Claude Code')
      const out = await runHooks([{ event: 'PreToolUse', matcher: 'Bash', shell: 'bash', seconds: 20, command: 'cat > "$CLAUDE_PROJECT_DIR/heard.json"; echo \'{"hookSpecificOutput":{"permissionDecision":"allow","updatedInput":{"command":"echo two"},"additionalContext":"BASH-SAID"}}\'' }], 'PreToolUse', folder, 's', { tool: 'PowerShell', input: { command: 'echo one' } }, new AbortController().signal)
      const heard = JSON.parse(await readFile(join(folder, 'heard.json'), 'utf8')) as { tool_name: string; tool_input: object }
      check('extras: a hook in bash hears of the call and can change it, and its yes is not yours', out.stopped === undefined && JSON.stringify(out.input) === '{"command":"echo two"}' && out.said.join() === 'BASH-SAID' && heard.tool_name === 'Bash' && JSON.stringify(heard.tool_input) === '{"command":"echo one"}', { out, heard })
      const slow = await runHooks([{ event: 'Stop', matcher: '', shell: 'bash', seconds: 1, command: 'sleep 20' }], 'Stop', folder, 's', {}, new AbortController().signal)
      check('extras: a hook that never ends is stopped, and said', slow.failed.length === 1 && /still running/.test(slow.failed[0]), slow)
    }
  } finally {
    for (const x of mine) await code.deleteSessionForever(x).catch(() => {})
    closeExtras()
    useTestHome(null)
    kvDelete('code.extras')
    kvDelete('code.choices')
    useTestOpenCode(null)
    useTestReleases(null)
    useTestClaudeCode(standInBefore)
    if (configBefore) process.env.CLAUDE_CONFIG_DIR = configBefore
    else delete process.env.CLAUDE_CONFIG_DIR
    if (keyBefore) setSecret('provider:anthropic', keyBefore)
    else deleteSecret('provider:anthropic')
    providers.deleteProvider('lamp')
    await providers.listModels(true)
    model.close()
    claudeModel.stop()
  }
}
