import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { changesLeft, type CodeEntry, type CodePending, type CodeResponse, type CodeSessionView } from '@shared/code'
import { levelOf, levelsFor, onlyAdds, smallChange, type StoryLevel } from '@shared/story'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { permissionsText, storyPlaces } from './code/storyFolder'
import { kvGet, kvSet } from './db'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'
import { TO_CODE } from './testNav'

// What the model may change in a story, part of section 68: what you set for a file or folder holds
// whatever it is told, several changes are put to you together, and exactly what you said yes to is
// done, all or none.

type Tool = Extract<CodeEntry, { kind: 'tool' }>
type Calls = [string, object][]
const LONG = 'The tide came up the ramp and went down again. '.repeat(60).trim()

export async function permitChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  // ——— The rules, worked out ———
  const set: Record<string, StoryLevel> = { '/': 'ask', 'World/': 'small', 'world/fixed.md': 'locked', 'state/bank.md': 'end', 'archive/': 'add' }
  const levels = ['plain.md', 'world/sea.md', 'WORLD/deep/sea.md', 'world/Fixed.md', 'state/bank.md', 'state/plot.md', 'archive/one.md', 'archive/one/two.txt'].map((f) => levelOf(f, set)).join()
  check('permit: the nearest of what you set counts, whatever its capitals', levels === 'ask,small,small,locked,end,open,add,add', levels)
  check('permit: with nothing set, the notes are open and every document is locked', levelOf('state/plot.md', {}) === 'open' && levelOf('world/sea.md', {}) === 'locked' && levelOf('writer.md', {}) === 'locked')
  check('permit: the rules the model works by can never be opened further than asking', levelOf('writer.md', { '/': 'small' }) === 'ask' && levelOf('AGENTS.md', { 'agents.md': 'open' }) === 'ask' && !levelsFor('CLAUDE.md')!.some((l) => ['open', 'small', 'add'].includes(l)))
  check('permit: hidden folders, copies, programs and other files stay out of reach whatever you set', ['.claude/output-styles/a.md', 'world/.x/a.md', 'backups/a.md', 'tools/roll.py', '../a.md'].every((f) => levelsFor(f) === null && levelOf(f, { '/': 'ask', 'world/': 'ask', 'tools/': 'ask' }) === 'locked'))
  check('permit: chapters, the draft and the secret notes keep their own rules', ['chapters/One.md', 'scenes/current.md', 'state/day-card.md', 'state/archive/a.md'].every((f) => levelsFor(f) === null))
  check('permit: adding keeps every line, in its order', onlyAdds('a\nb\n', 'new\na\nmore\nb\nend\n') && onlyAdds('', 'x') && !onlyAdds('a\nb', 'b\na') && !onlyAdds('a\nb', 'a') && !onlyAdds('a b', 'a c b') && !onlyAdds('a\na', 'a'))
  check('permit: a small change is counted from its first letter to its last', smallChange(`${LONG} old ${LONG}`, `${LONG} new words ${LONG}`) && !smallChange(`a${LONG}b`, 'ab') && !smallChange('ab', `a${LONG}b`) && !smallChange(`x ${LONG} x`, `y ${LONG} y`))
  const chain = [{ id: 'a', needs: [] }, { id: 'b', needs: ['a'] }, { id: 'c', needs: ['b'] }, { id: 'd', needs: [] }]
  check('permit: leaving one out takes along all that need it', [...changesLeft(chain, new Set(['a']))].join() === 'd' && [...changesLeft(chain, new Set(['c']))].join() === 'a,b,d' && changesLeft([{ id: 'a', needs: ['b'] }, { id: 'b', needs: ['a'] }], new Set()).size === 2)

  const home = join(outDir, 'permit-home')
  const folder = join(outDir, 'Permit story')
  const at = (rel: string): Promise<string | null> => readFile(join(folder, rel), 'utf8').catch(() => null)
  const put = async (files: Record<string, string>): Promise<void> => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), text)
    }
  }
  await put({
    'writer.md': 'Plain sentences.\n',
    'index.md': '# Index\n\nThe lamp.\n',
    'arc.md': '# Active arc\r\n\r\nWren finds the lamp.\r\n\r\n## Later\r\n\r\nNothing yet.\r\n',
    'world/sea.md': 'The sea is grey.\n\nThe sea is cold.\n',
    'world/isles.md': 'Three isles.\n',
    'archive/old.md': 'Day one, in full.\n\nDay two, in full.\n',
    'chapters/Chapter 01.md': 'The lamp was new.\n',
    'state/plot.md': 'Night one.\n',
    'state/day-card.md': 'SECRET-MARK\n',
    'backups/arc.md': 'Old.\n'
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
    throw new Error(`Permit: timed out waiting for ${what} (${view().error ?? ''} ${view().pending?.title ?? ''})`)
  }
  const last = (): Tool => view().entries.filter((e): e is Tool => e.kind === 'tool').at(-1)!
  const results = async (): Promise<string[]> => JSON.parse(await readFile(join(home, 'results.json'), 'utf8')) as string[]
  /** Sends it, answers what is asked (no, when nothing else is said), and gives what was asked and what the tools said. */
  const say = async (calls: Calls, answer?: (p: CodePending) => CodeResponse | Promise<CodeResponse>): Promise<{ asked: CodePending[]; said: string[] }> => {
    const asked: CodePending[] = []
    code.send(id, `Go on. CALLS ${JSON.stringify(calls)}`)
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
  const permit = (permissions: Record<string, StoryLevel>): void => void code.setSettings(id, { permissions })
  const sent = async (): Promise<string> => (JSON.parse((await readFile(join(home, 'requests.jsonl'), 'utf8')).trim().split('\n').at(-1)!) as { message: string }).message
  const propose = (changes: object[], summary = 'The arc moves on'): Calls => [['propose_changes', { summary, changes }]]
  const edit = (path: string, old_text: string, new_text: string): Calls => [['edit_file', { path, old_text, new_text }]]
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
    await ui(`[...document.querySelectorAll('.code-session-item')].some((x) => x.textContent.includes('Permit story'))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((x) => x.textContent.includes('Permit story'))?.click()`)
    await ui(`!!document.querySelector('.chat-head button[aria-label="What it may change"]')`)

    // ——— Locked, as ever ———
    const locked = await say([...edit('arc.md', 'Wren finds', 'Wren hides'), ...propose([{ kind: 'edit', path: 'arc.md', old_text: 'Wren finds', new_text: 'Wren hides' }]), ['permissions', {}], ['permissions', { path: 'arc.md' }]])
    check('permit: a document you opened nothing for is locked, for a proposal too', locked.asked.length === 0 && /arc\.md is locked/.test(locked.said[0]) && /Change 1: arc\.md is locked/.test(locked.said[1]) && (await at('arc.md'))!.includes('Wren finds'), locked.said)
    check('permit: the model can look up what it may change', /Everything else: locked/.test(locked.said[2]) && /^arc\.md: locked/.test(locked.said[3]), locked.said[2])

    // ——— Choosing it ———
    await js(`(() => { const b = document.querySelector('.chat-head button[aria-label="What it may change"]'); b.focus(); b.click() })()`)
    check('permit: opened, the panel has the keyboard, and its name is said', await ui(`document.activeElement?.matches('.story-places[aria-label="What it may change"]')`), await js(`document.activeElement?.outerHTML.slice(0, 200)`))
    const rows = await ui(`document.querySelectorAll('.story-place-list .story-place').length >= 8`)
    const names = storyPlaces(folder).map((x) => x.path)
    const rest = names.filter((n) => !['scenes/'].includes(n)).sort().join()
    check('permit: the list has your documents and folders, without chapters, copies or the secret notes', rows && rest === ['index.md', 'arc.md', 'writer.md', 'archive/', 'archive/old.md', 'state/', 'state/plot.md', 'world/', 'world/isles.md', 'world/sea.md'].sort().join(), names)
    await js(`(() => { const s = document.querySelector('.story-places select[aria-label="What it may do to world/"]'); s.value = 'ask'; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    const took = await ui(`document.querySelector('.story-places select[aria-label="What it may do to world/"]')?.value === 'ask' && /Ask me/.test(document.querySelector('.story-places select[aria-label="What it may do to world/sea.md"]')?.selectedOptions[0].textContent ?? '')`)
    check('permit: what you choose for a folder goes for what is in it, and shows there', took && view().story!.settings.permissions['world/'] === 'ask', view().story!.settings.permissions)
    await shot('e2e-permit-places.png')
    const twice = (): Promise<string[]> => js(`[...document.querySelectorAll('.story-place-list select')].filter((s) => { const names = [...s.options].map((o) => o.textContent.replace(' (set here)', '')); return new Set(names).size !== names.length }).map((s) => s.getAttribute('aria-label'))`)
    const pick = (name: string): Promise<void> => js(`(() => { const s = document.querySelector('.story-places select[aria-label="What it may do to world/sea.md"]'); s.value = [...s.options].find((o) => o.textContent.trim() === '${name}').value; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
    const picked = (name: string): Promise<boolean> => ui(`document.querySelector('.story-places select[aria-label="What it may do to world/sea.md"]')?.selectedOptions[0].textContent.trim() === '${name}'`)
    const plain = await twice()
    await pick('Small edits')
    const own = (await picked('Small edits (set here)')) && view().story!.settings.permissions['world/sea.md'] === 'small'
    const set = await twice()
    await pick('Ask me')
    const follows = (await picked('Ask me')) && !('world/sea.md' in view().story!.settings.permissions)
    check('permit: each choice is there once, and the one its folder has goes by the folder', !plain.length && !set.length && own && follows, { plain, set, own, follows })
    await js(`[...document.querySelectorAll('.story-places button')].find((b) => b.textContent.trim() === 'Done')?.focus()`)
    await js(`document.activeElement.click()`)
    check('permit: closed from inside, the keyboard is back on the button that opened it', await ui(`document.activeElement?.matches('.chat-head button[aria-label="What it may change"]')`), await js(`document.activeElement?.outerHTML.slice(0, 200)`))

    // ——— Ask ———
    const yes = await say(edit('world/sea.md', 'grey', 'green'), async (p) => {
      await ui(`!!document.querySelector('.code-pending')`)
      const buttons = await js<string>(`[...document.querySelectorAll('.code-pending button')].map((b) => b.textContent.trim()).join('|')`)
      return { approve: !/Approve all/.test(buttons) && !!p.diff?.length, always: true }
    })
    const told = await sent()
    check('permit: the model is told when you change what it may do', /<note>\nThe author has changed what you may do[\s\S]*- world\/: the author is asked[\s\S]*<\/note>/.test(told), told.slice(0, 300))
    const again = await say(edit('world/sea.md', 'green', 'blue'))
    check('permit: "ask me" asks every time, with no way to wave the rest through', yes.asked.length === 1 && again.asked.length === 1 && (await at('world/sea.md'))!.startsWith('The sea is green.') && !(await sent()).includes('has changed what you may do'), [yes.asked.length, again.asked.length, await at('world/sea.md')])
    const copies = await readdir(join(folder, 'backups'))
    check('permit: a document that changes is copied to backups first', copies.some((n) => n.startsWith('sea ')), copies)

    // ——— Small edits, add only, end of session ———
    permit({ 'arc.md': 'small', 'archive/': 'add', 'world/': 'end', 'state/plot.md': 'locked' })
    const small = await say([...edit('arc.md', 'Wren finds the lamp.', 'Rowan takes the lamp.'), ...edit('arc.md', 'Nothing yet.', LONG)])
    check('permit: a short passage is replaced without a question, a long one is asked about, and line ends stay', small.asked.length === 1 && /Small changes/.test(small.asked[0].note ?? '') && (await at('arc.md')) === '# Active arc\r\n\r\nRowan takes the lamp.\r\n\r\n## Later\r\n\r\nNothing yet.\r\n', [small.asked.length, await at('arc.md')])
    const add = await say([
      ...edit('archive/old.md', 'Day two, in full.', 'Day two, in full.\n\nDay three, in full.'),
      ...edit('archive/old.md', 'Day one, in full.', 'Day one.'),
      ['write_file', { path: 'archive/old.md', content: 'Day three, in full.\n' }],
      ['write_file', { path: 'archive/new.md', content: 'Day four.\n' }]
    ])
    check('permit: what can only be added to keeps every line', add.asked.length === 0 && add.said.filter((x) => /only be added to/.test(x)).length === 2 && (await at('archive/old.md')) === 'Day one, in full.\n\nDay two, in full.\n\nDay three, in full.\n' && (await at('archive/new.md')) === 'Day four.\n', add.said)
    const end = await say([...edit('world/isles.md', 'Three', 'Four'), ...propose([{ kind: 'edit', path: 'world/isles.md', old_text: 'Three', new_text: 'Four' }]), ...edit('state/plot.md', 'one', 'two')])
    check('permit: what is for the end of a session stays as it is until then, and your notes can be locked too', end.asked.length === 0 && /completes a session/.test(end.said[0]) && /completes a session/.test(end.said[1]) && /plot\.md is locked/.test(end.said[2]) && (await at('world/isles.md')) === 'Three isles.\n', end.said)

    // ——— Several at once ———
    permit({ '/': 'ask' })
    const before = { arc: await at('arc.md'), sea: await at('world/sea.md'), isles: await at('world/isles.md') }
    const many = propose([
      { kind: 'edit', path: 'arc.md', old_text: 'Rowan takes the lamp.', new_text: 'The lamp goes out.', needs: ['memory/arcs.md'] },
      { kind: 'edit', path: 'arc.md', old_text: 'Nothing yet.', new_text: 'A boat.' },
      { kind: 'new_folder', path: 'memory' },
      { kind: 'write', path: 'memory/arcs.md', content: 'Rowan takes the lamp.\n' },
      { kind: 'edit', path: 'world/sea.md', old_text: 'cold', new_text: 'warm' },
      { kind: 'rename', path: 'world/isles.md', to: 'world/islands.md' }
    ])
    let card = { items: 0, whole: '', notes: [] as string[], rest: '', none: false }
    let atCard: (string | null)[] = []
    const some = await say(many, async () => {
      await ui(`document.querySelectorAll('.code-changes li').length === 5`)
      atCard = [await at('arc.md'), await at('memory/arcs.md')]
      await shot('e2e-permit-changes.png')
      await widen(720)
      await shot('e2e-permit-changes-720.png')
      await widen()
      card = await js(`(async () => {
        const box = (name) => [...document.querySelectorAll('.code-changes li')].find((l) => l.querySelector('code').textContent === name).querySelector('input')
        const go = () => document.querySelector('.code-changes .tw-btn-primary')
        const wait = () => new Promise((r) => setTimeout(r, 60))
        const out = { items: document.querySelectorAll('.code-changes li').length, whole: go().textContent.trim() }
        box('memory').click(); await wait()
        out.notes = [...document.querySelectorAll('.code-changes .code-change-note')].map((x) => x.textContent)
        out.rest = go().textContent.trim()
        box('world/sea.md').click(); box('world/isles.md → world/islands.md').click(); await wait()
        out.none = go().disabled
        box('memory').click(); await wait()
        go().click()
        return out
      })()`)
      // The page has answered by now.
      return { approve: false }
    })
    check('permit: several changes are one question, with two edits to one file as one, and nothing is done before you answer', some.asked.length === 1 && card.items === 5 && card.whole === 'Make all changes' && atCard[0] === before.arc && atCard[1] === null, { card, atCard, asked: some.asked.length })
    check('permit: leaving one out leaves out what needs it, and says why', card.notes.length === 2 && card.notes.some((x) => x.includes("can't go without memory.")) && card.notes.some((x) => x.includes("can't go without memory/arcs.md.")) && card.rest === 'Make 2 of 5' && card.none, card)
    check('permit: exactly what you said yes to is done', (await at('arc.md'))!.includes('The lamp goes out.\r\n') && (await at('arc.md'))!.includes('A boat.') && (await at('memory/arcs.md')) === 'Rowan takes the lamp.\n' && (await at('world/sea.md')) === before.sea && (await at('world/isles.md')) === before.isles && (await at('world/islands.md')) === null, some.said)
    check('permit: and the model is told what was left out', /this was done:\n- arc\.md\n- memory\n- memory\/arcs\.md\n\nLeft out by the author, and not changed:\n- world\/sea\.md\n- world\/isles\.md/.test(some.said[0]), some.said[0])
    const undone = await code.undo(id, false)
    check('permit: one Undo takes all of it back', (await at('arc.md')) === before.arc && (await at('memory/arcs.md')) === null && undone.entries.some((e) => e.kind === 'note' && e.text === 'Undid: The arc moves on'))
    const forged = await say(many, () => ({ approve: true, chosen: ['1', '4', '5'] }))
    check('permit: a change whose needed one is missing is not made, even if the page says so', (await at('arc.md')) === before.arc && (await at('world/islands.md')) === before.isles && (await at('world/isles.md')) === null && /arc\.md \(it needs one/.test(forged.said[0]), forged.said[0])
    await code.undo(id, false)
    check('permit: a file gets its old name back', (await at('world/isles.md')) === before.isles && (await at('world/islands.md')) === null)

    // ——— All or none ———
    const two = propose([
      { kind: 'edit', path: 'world/isles.md', old_text: 'Three', new_text: 'Four' },
      { kind: 'edit', path: 'world/sea.md', old_text: 'cold', new_text: 'warm' }
    ])
    const stale = await say(two, async () => {
      await put({ 'world/sea.md': 'The sea is cold, and mine.\n' })
      return { approve: true }
    })
    check('permit: if a file changed while you were looking, nothing is done', /sea\.md changed while/.test(stale.said[0]) && last().status === 'error' && (await at('world/isles.md')) === before.isles && (await at('world/sea.md')) === 'The sea is cold, and mine.\n', stale.said[0])
    await chmod(join(folder, 'world/sea.md'), 0o444)
    const stuck = await say(two, () => ({ approve: true }))
    await chmod(join(folder, 'world/sea.md'), 0o666)
    check("permit: if one can't be written, the others are put back", /couldn't be written, so all of them are as they were/.test(stuck.said[0]) && (await at('world/isles.md')) === before.isles && (await at('world/sea.md')) === 'The sea is cold, and mine.\n', stuck.said[0])
    const no = await say(two, () => ({ approve: false, text: 'Leave the sea.' }))
    check('permit: a no changes nothing, and your reason is passed on', /The author said no[\s\S]*Leave the sea\./.test(no.said[0]) && last().status === 'declined' && (await at('world/isles.md')) === before.isles)

    // ——— What can't be proposed ———
    const bad: object[][] = [
      [{ kind: 'rename', path: 'world/isles.md', to: 'world/sea.md' }],
      [{ kind: 'write', path: '../out.md', content: 'x' }],
      [{ kind: 'write', path: '.claude/settings.md', content: 'x' }],
      [{ kind: 'write', path: 'tools/run.ps1', content: 'x' }],
      [{ kind: 'write', path: 'backups/arc.md', content: 'x' }],
      [{ kind: 'edit', path: 'state/day-card.md', old_text: 'SECRET-MARK', new_text: 'x' }],
      [{ kind: 'write', path: 'chapters/Chapter 01.md', content: 'x' }],
      [{ kind: 'rename', path: 'writer.md', to: 'old.md' }],
      [{ kind: 'delete', path: 'world/sea.md' }],
      [{ kind: 'edit', path: 'arc.md', old_text: 'Later', new_text: 'Soon', needs: ['world/sea.md'] }],
      [{ kind: 'edit', path: 'arc.md', old_text: 'Later', new_text: 'Soon​' }],
      []
    ]
    const refused = await say(bad.flatMap((changes) => propose(changes)))
    check('permit: nothing can be deleted or written over, and what is out of reach stays so', refused.asked.length === 0 && refused.said.every((x) => /Nothing was put to the author|There are no changes/.test(x)) && !refused.said.join().includes('SECRET-MARK') && (await at('world/sea.md')) === 'The sea is cold, and mine.\n', refused.said)

    // ——— The rules the model works by ———
    const rules = await say(propose([{ kind: 'edit', path: 'writer.md', old_text: 'Plain', new_text: 'Short, plain' }], 'A shorter style'), async () => {
      await ui(`!!document.querySelector('.code-change-careful')`)
      return { approve: await js<boolean>(`/as if you had said it yourself/.test(document.querySelector('.code-change-careful')?.textContent ?? '')`) }
    })
    check('permit: a change to the rules says what it is, and you are asked to agree to them again', rules.asked.length === 1 && (await at('writer.md')) === 'Short, plain sentences.\n' && view().story!.trusted === false && view().story!.changed.join() === 'writer.md', rules.said)
    check('permit: what you set is kept by Tasogare and not in the folder', !(await readdir(folder)).some((n) => /permission|tasogare/i.test(n)) && permissionsText(folder).includes('Everything else: the author is asked'))
  } finally {
    for (const x of mine) await code.deleteSessionForever(x)
    if (settingsBefore) kvSet('story.settings', settingsBefore)
    useTestClaudeCode(standInBefore)
    if (keyBefore) setSecret('provider:anthropic', keyBefore)
    else deleteSecret('provider:anthropic')
  }
}
