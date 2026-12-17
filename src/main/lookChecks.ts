import Database from 'better-sqlite3'
import { app, BrowserWindow, clipboard } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodeSessionView } from '@shared/code'
import { barFaults } from './barCheck'
import * as code from './code/agent'
import { kvGet, kvSet } from './db'
import { timeInId, useTestRecords } from './code/sentTimes'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'
import { TO_CODE } from './testNav'

// What Code and Story mode share with the chats, part of section 68: the sky, the type and colours,
// text that can be selected while it streams, bookmarks, and opening where you left it.

const LINE = 'Wren climbed the stair and **counted** every lamp, *slowly*, twice. '
const SCENE = Array.from({ length: 14 }, (_, i) => `${i === 0 ? 'FIRST-LINE. ' : ''}${LINE.repeat(3).trim()}`).join('\n\n')

export async function lookChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  const home = join(outDir, 'look-home')
  const folder = join(outDir, 'Look story')
  for (const [file, text] of Object.entries({ 'writer.md': 'Plain sentences.\n', 'index.md': '# Index\n\nThe lamp.\n', 'chapters/Chapter 01.md': 'The lamp was new.\n' })) {
    await mkdir(join(folder, file, '..'), { recursive: true })
    await writeFile(join(folder, file), text)
  }
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'claude.cjs'), FAKE_CLAUDE)
  const mode = (m: object): Promise<void> => writeFile(join(home, 'mode.json'), JSON.stringify(m))
  await mode({})
  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 20000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)

  const keyBefore = getSecret('provider:anthropic')
  const standInBefore = useTestClaudeCode(null)
  const mine: string[] = []
  let id = ''
  const view = (): CodeSessionView => code.openSession(id)
  const until = async (cond: () => boolean, what: string): Promise<void> => {
    for (const end = Date.now() + 60_000; Date.now() < end; ) {
      if (cond()) return
      await new Promise((r) => setTimeout(r, 25))
    }
    throw new Error(`Look: timed out waiting for ${what} (${view().error})`)
  }
  const open = async (title: string): Promise<boolean> => {
    await ui(`[...document.querySelectorAll('.code-session-item')].some((x) => x.textContent.includes(${JSON.stringify(title)}))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((x) => x.textContent.includes(${JSON.stringify(title)}))?.click()`)
    return ui(`document.querySelector('.chat-title')?.textContent.includes(${JSON.stringify(title)})`)
  }
  const begin = async (words: string, calls: [string, object][]): Promise<void> => {
    id = (await code.newSession(null, folder, true))!.id
    mine.push(id)
    code.setStoryOptions(id, { runner: 'claude', billing: 'plan', account: 'main', askSaves: false, choices: false })
    if (!view().story!.trusted) code.agreeToRules(id, false)
    code.send(id, calls.length ? `${words} CALLS ${JSON.stringify(calls)}` : words)
  }
  try {
    deleteSecret('provider:anthropic')
    useTestClaudeCode({ command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } })
    await storyStatus(true)
    await reload()
    await js(`document.documentElement.dataset.fxSunProgress = ''; ${TO_CODE}`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)
    await ui(`!!document.querySelector('.story-view')`)
    // After other checks, one of their stories may still be open.
    if (!code.listSessions().length) check('look: with nothing open, Story mode shows the evening sky', await ui(`!!document.querySelector('.story-view .empty > .empty-sky')`))

    // ——— Copying while it streams ———
    await mode({ slow: true })
    await begin('Light them.', [['write_draft', { text: SCENE }], ['save_section', { chapter: 'Chapter 01' }]])
    await open('Light them.')
    const begun = await ui(`document.querySelectorAll('.story-scene-writing .md-block').length >= 4`)
    if (!begun) {
      await shot('e2e-look-stuck.png')
      throw new Error(`Look: no section streamed in: ${await js<string>(`document.querySelector('.code-scroll')?.innerHTML.slice(0, 1500) ?? document.querySelector('main').innerText`)} ${JSON.stringify(view().entries).slice(0, 600)} ${view().error}`)
    }
    const held = await js<{ picked: string; top: number; blocks: number }>(`(async () => {
      const el = document.querySelector('.code-scroll')
      const p = document.querySelector('.story-scene-writing .story-scene-body p')
      const range = document.createRange(); range.selectNodeContents(p)
      const sel = document.getSelection(); sel.removeAllRanges(); sel.addRange(range)
      window.__picked = p
      await new Promise((r) => setTimeout(r, 60))
      return { picked: sel.toString(), top: el.scrollTop, blocks: document.querySelectorAll('.story-scene-writing .md-block').length }
    })()`)
    const more = await ui(`document.querySelectorAll('.story-scene-writing .md-block').length >= ${held.blocks + 2}`)
    const after = await js<{ picked: string; top: number; same: boolean }>(`({ picked: document.getSelection().toString(), top: document.querySelector('.code-scroll').scrollTop, same: window.__picked.isConnected })`)
    check('look: words you select while a section streams in stay selected, and the page holds still', begun && more && held.picked.startsWith('FIRST-LINE') && after.picked === held.picked && after.same && after.top === held.top, { begun, more, held, after })
    check('look: a small sun rises while it is written', await js(`!!document.querySelector('.code-thread .sun-progress')?.getClientRects().length`))
    await js(`document.getSelection().removeAllRanges(); document.querySelector('.code-scroll').scrollTop = 1e9`)
    check('look: let go at the end of it, and it follows again', await ui(`(() => { const el = document.querySelector('.code-scroll'); return el.scrollHeight - el.scrollTop - el.clientHeight < 80 && document.querySelectorAll('.story-scene-writing .md-block').length > ${held.blocks + 3} })()`))
    await mode({})
    await until(() => !view().running, 'the section')
    await ui(`!!document.querySelector('.story-scene-saved')`)

    // ——— The chat's type and colours ———
    const looks = (): Promise<Record<string, string | boolean>> =>
      js(`(() => {
        const css = (s) => getComputedStyle(document.querySelector(s))
        const root = getComputedStyle(document.documentElement)
        const probe = document.createElement('div'); probe.className = 'thread'; probe.innerHTML = '<div class="tw-msg-user">a</div><div class="tw-msg-body md"><strong>b</strong><em>c</em></div>'
        document.querySelector('main').append(probe)
        const chat = (s) => getComputedStyle(probe.querySelector(s))
        const out = {
          size: root.getPropertyValue('--chat-size').trim(),
          scene: css('.story-scene-body').fontSize, line: css('.story-scene-body').lineHeight, font: css('.story-scene-body').fontFamily,
          reply: css('.code-assistant').fontSize, user: css('.code-user').fontSize,
          fill: css('.code-user').backgroundImage === chat('.tw-msg-user').backgroundImage && css('.code-user').backgroundColor === chat('.tw-msg-user').backgroundColor,
          tints: css('.story-scene-body strong').color === chat('strong').color && css('.story-scene-body em').color === chat('em').color && chat('strong').color !== chat('.tw-msg-body').color
        }
        probe.remove()
        return out
      })()`)
    const medium = await looks()
    check('look: messages and replies take the chat text size, and sections the book font a step above', medium.size === '15px' && medium.reply === '15px' && medium.user === '15px' && medium.scene === '17px' && medium.line === '29px' && /serif/i.test(String(medium.font)), medium)
    check('look: your messages, bold and italic wear the same colours as in a chat', medium.fill === true && medium.tints === true, medium)
    await js(`document.documentElement.dataset.chatText = 'large'`)
    const large = await looks()
    check('look: a larger chat text makes the sections larger too', large.reply === '17px' && large.scene === '19px', large)
    await js(`delete document.documentElement.dataset.chatText`)
    check('look: above the first message is the sky, with what is always in view at its foot', await js(`!!document.querySelector('.code-scroll > .thread-top > .empty-sky') && !!document.querySelector('.thread-top .story-top')`))

    // ——— What can be done with a section ———
    clipboard.writeText('')
    await js(`document.querySelector('.story-scene-foot button[aria-label="Copy"]').click()`)
    await new Promise((r) => setTimeout(r, 200))
    const copied = await clipboard.readText()
    check('look: a section is copied as it was written', copied === SCENE, copied.slice(0, 80))
    check('look: no jump without a bookmark', await js(`!document.querySelector('.bookmark-jump')`))
    await js(`document.querySelector('.story-scene-foot .star-btn').click()`)
    const starred = await ui(`document.querySelector('.story-scene-foot .star-btn').getAttribute('aria-pressed') === 'true' && document.querySelector('.bookmark-jump')?.textContent === '1'`)
    await js(`document.querySelector('.bookmark-jump').click()`)
    check('look: a bookmarked section is found again from the header', starred && (await ui(`document.querySelector('.story-scene').classList.contains('msg-flash')`)), starred)
    check('look: a reply has its tools under it, once', await js(`document.querySelectorAll('.code-reply .session-tools').length === 1 && !!document.querySelector('.code-reply .session-tools button[aria-label="Copy"]')`))
    await shot('e2e-look-story.png')

    // ——— It opens where you left it ———
    // Where the words are, not how far it is scrolled: the sky above has its real height only once it was in view.
    const where = `document.querySelectorAll('.story-scene-body p')[6].getBoundingClientRect().top`
    await js(`(async () => { const el = document.querySelector('.code-scroll'); const p = document.querySelectorAll('.story-scene-body p')[6]; el.dispatchEvent(new PointerEvent('pointerdown')); dispatchEvent(new PointerEvent('pointerup')); el.scrollTop += p.getBoundingClientRect().top - el.getBoundingClientRect().top; await new Promise((r) => setTimeout(r, 200)); window.__left = ${where} })()`)
    await begin('Put them out.', [])
    await until(() => !view().running, 'the second story')
    await open('Put them out.')
    const atEnd = await ui(`(() => { const el = document.querySelector('.code-scroll'); return el.scrollHeight - el.scrollTop - el.clientHeight < 80 })()`)
    await open('Light them.')
    await new Promise((r) => setTimeout(r, 1600))
    const place = await js<{ now: number; left: number; scrolled: number }>(`({ now: ${where}, left: window.__left, scrolled: document.querySelector('.code-scroll').scrollTop })`)
    check('look: a story opens where you left it, and a new one at its end', atEnd && place.scrolled > 0 && Math.abs(place.now - place.left) < 4, { atEnd, place })

    // ——— Messages from before 2.2, which were kept without a time ———
    const began = new Date(2026, 8, 3, 9, 0).getTime()
    const min = (n: number): number => began + n * 60_000
    const claudeAt = [randomUUID(), randomUUID()]
    const record = randomUUID()
    const asked = randomUUID()
    const tool = randomUUID()
    const second = randomUUID()
    const line = (uuid: string, parentUuid: string | null, type: string, at: number, content: unknown, more = {}): string => JSON.stringify({ uuid, parentUuid, type, timestamp: new Date(at).toISOString(), message: { content }, ...more })
    await mkdir(join(home, 'records', 'projects', 'some-folder'), { recursive: true })
    await writeFile(
      join(home, 'records', 'projects', 'some-folder', `${record}.jsonl`),
      [
        JSON.stringify({ type: 'summary' }),
        line(asked, null, 'user', min(1), 'Light the lamp.'),
        line(tool, asked, 'user', min(2), [{ type: 'tool_result', content: 'ok' }]),
        line(claudeAt[0], tool, 'assistant', min(3), [{ type: 'text', text: 'Lit.' }]),
        line(second, claudeAt[0], 'user', min(10), [{ type: 'text', text: 'Again.' }]),
        line(claudeAt[1], second, 'assistant', min(11), [{ type: 'text', text: 'Lit again.' }]),
        '{"type":"assistant","uu'
      ].join('\n')
    )
    const hex = (at: number): string => ((BigInt(at) * 4096n) % 2n ** 48n).toString(16).padStart(12, '0')
    const openAt = [`msg_${hex(min(21))}001aaaaaaaaaaaaaa`, `msg_${hex(min(31))}001bbbbbbbbbbbbbb`]
    const made = new Database(join(home, 'records', 'opencode.db'))
    made.exec('CREATE TABLE session_message (id TEXT, session_id TEXT, type TEXT, seq INTEGER, time_created INTEGER, time_updated INTEGER, data TEXT)')
    const put = made.prepare('INSERT INTO session_message VALUES (?, ?, ?, ?, ?, ?, ?)')
    put.run('msg_u1', 'ses_lamp', 'user', 1, min(20), min(20), '{}')
    put.run('msg_s1', 'ses_lamp', 'synthetic', 2, min(20) + 500, min(20), '{}')
    put.run(openAt[0], 'ses_lamp', 'assistant', 3, min(21), min(21), '{}')
    made.close()
    useTestRecords({ claude: join(home, 'records'), openCode: join(home, 'records', 'opencode.db') })
    check('look: the time in one of OpenCode’s ids is read back', timeInId(openAt[0], min(9000)) === min(21) && timeInId('prt_zz', began) === null, timeInId(openAt[0], min(9000)))

    // The two before it, one answered by each program, one whose record is gone, one no program
    // answered but that changed a file, and one that left nothing behind.
    const claudeHere = (n: number): object => ({ session: record, at: claudeAt[n], runner: 'claude' })
    const openHere = (n: number): object => ({ session: 'ses_lamp', at: openAt[n], runner: 'opencode' })
    const said = (text: string, engine: object | null, snapshots: number): object => ({ kind: 'user', text, checkpoint: { entries: 0, messages: 0, snapshots, engine } })
    const entries = [
      said('First of old.', null, 0),
      { kind: 'assistant', text: 'Old reply one.' },
      said('Second of old.', claudeHere(0), 0),
      { kind: 'assistant', text: 'Old reply two.' },
      said('Third of old.', claudeHere(1), 0),
      { kind: 'assistant', text: 'Old reply three.' },
      said('Fourth of old.', openHere(0), 0),
      { kind: 'assistant', text: 'Old reply four.' },
      said('Fifth of old.', openHere(1), 0),
      { kind: 'assistant', text: 'Old reply five.' },
      said('Sixth of old.', openHere(1), 0),
      { kind: 'assistant', text: 'Old reply six.' }
    ]
    const older = async (title: string, story: boolean): Promise<string> => {
      const from = (await code.newSession(null, folder, story))!.id
      const nid = randomUUID()
      mine.push(from, nid)
      const s = kvGet<Record<string, unknown>>(`code.session.${from}`)!
      const state = { ...((s.story ?? s.coder ?? kvGet<Record<string, unknown>>(`code.session.${id}`)!.story) as object), engine: openHere(1), runner: 'opencode' }
      kvSet(`code.session.${nid}`, { ...s, id: nid, title, entries, createdAt: began, updatedAt: min(60), ...(story ? { story: state } : { coder: { ...state, on: false, system: '', seen: 0 } }) })
      kvSet('code.sessions', [...(kvGet<string[]>('code.sessions') ?? []), nid])
      return nid
    }
    type Said = Extract<CodeSessionView['entries'][number], { kind: 'user' }>
    const times = (s: CodeSessionView): (number | string | undefined)[] => s.entries.filter((e): e is Said => e.kind === 'user').map((e) => (e.about ? `about ${e.at}` : e.at))
    const wanted = [min(1), min(10), min(20), `about ${min(31)}`, null, null]
    for (const story of [true, false]) {
      const title = story ? 'An old story' : 'An old program'
      const nid = await older(title, story)
      const order = code.listSessions().map((x) => x.id).join()
      const before = kvGet<{ updatedAt: number }>(`code.session.${nid}`)!.updatedAt
      await code.catchUp(nid)
      const got = times(code.openSession(nid)).map((x) => x ?? null)
      const stored = kvGet<CodeSessionView & { updatedAt: number }>(`code.session.${nid}`)!
      check(`look: ${story ? 'a story' : 'a coding session'} from before 2.2 gets the times the engines kept, and none is made up`, JSON.stringify(got) === JSON.stringify(wanted) && JSON.stringify(times(stored).map((x) => x ?? null)) === JSON.stringify(wanted), { got, wanted })
      check(`look: finding them doesn't count as using ${story ? 'the story' : 'the session'}`, stored.updatedAt === before && code.listSessions().map((x) => x.id).join() === order, stored.updatedAt)
      const ids = stored.entries.flatMap((e) => (e.kind === 'assistant' ? [e.id] : []))
      check(`look: its replies can be bookmarked (${story ? 'story' : 'code'})`, ids.every(Boolean) && new Set(ids).size === 6)

      await reload()
      await js(`${TO_CODE}`)
      const kind = `[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === '${story ? 'Story mode' : 'Code'}')`
      await ui(`!!${kind}`)
      // What was open last is still coming in, and would bring its own side back.
      await new Promise((r) => setTimeout(r, 1500))
      await js(`${kind}.click()`)
      const opened = await open(title)
      const shown = `[...document.querySelectorAll('.code-user-row')].map((r) => r.querySelector('.sent-at')?.textContent ?? '')`
      await ui(`document.querySelectorAll('.code-user-row').length === 6 && !!document.querySelector('.sent-at')`)
      const page = await js<{ rows: string[]; titles: string[]; stars: number; aloud: number }>(`({ rows: ${shown}, titles: [...document.querySelectorAll('.code-user-row .sent-at')].map((x) => x.title), stars: document.querySelectorAll('.code-thread .star-btn').length, aloud: document.querySelectorAll('.code-thread .session-tools button').length })`)
      check(
        `look: under each old message is when it was sent, "about" where that is all there is (${story ? 'story' : 'code'})`,
        opened && page.rows.length === 6 && page.rows.slice(0, 3).every((x) => /\w/.test(x) && !x.startsWith('about')) && page.rows[3].startsWith('about ') && !page.rows[4] && !page.rows[5] && page.titles[0].includes('2026') && page.titles[3].startsWith('About ') && page.stars === 6,
        page
      )
      await new Promise((r) => setTimeout(r, 900))
      await shot(`e2e-look-old-${story ? 'story' : 'code'}.png`)
      await widen(720)
      const spill = await js<number>(`Math.max(0, ...[...document.querySelectorAll('.code-user-row .sent-at')].map((x) => x.getBoundingClientRect().right - innerWidth))`)
      check(`look: they fit the smallest window (${story ? 'story' : 'code'})`, spill === 0, spill)
      await shot(`e2e-look-old-${story ? 'story' : 'code'}-720.png`)
      await widen()
    }

    // Tasogare's own agent kept no record of its own, but the copies for Undo have a time.
    const own = await older('An old one of ours', false)
    const plain = kvGet<Record<string, unknown>>(`code.session.${own}`)!
    const copy = join(app.getPath('userData'), 'code-snapshots', own, '1')
    await mkdir(copy, { recursive: true })
    kvSet(`code.session.${own}`, { ...plain, coder: undefined, entries: [said('Change it.', null, 0), { kind: 'assistant', text: 'Changed.' }, said('And now?', null, 1), { kind: 'assistant', text: 'Now nothing.' }], snapshots: [{ n: 1, label: 'x', undone: false }], updatedAt: Date.now() })
    await code.catchUp(own)
    const ours = code.openSession(own).entries.filter((e): e is Said => e.kind === 'user')
    check('look: without a record, the copies for Undo say about when', !!ours[0].about && Math.abs(Date.now() - (ours[0].at ?? 0)) < 60_000 && ours[1].at === undefined, ours)

    // ——— What you've written and not sent ———
    const box = `document.querySelector('.code-view .tw-composer textarea')`
    const type = (where: string, words: string): Promise<void> =>
      js(`(() => { const t = ${where}; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(words)}); t.dispatchEvent(new Event('input', { bubbles: true })) })()`)
    const attach = (name: string, words: string): Promise<void> =>
      js(`(() => { const d = new DataTransfer(); d.items.add(new File([${JSON.stringify(words)}], ${JSON.stringify(name)}, { type: 'text/plain' })); document.querySelector('.code-view .tw-composer').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d })) })()`)
    const chips = `[...document.querySelectorAll('.code-view .tw-composer .attach-chip')].map((x) => x.textContent).join()`
    const stored = (): Promise<string> => js(`localStorage.getItem('twilight.sessionDrafts') ?? ''`)
    const again = async (story: boolean, title: string): Promise<boolean> => {
      await reload()
      await js(`${TO_CODE}`)
      const kind = `[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === '${story ? 'Story mode' : 'Code'}')`
      await ui(`!!${kind}`)
      await new Promise((r) => setTimeout(r, 1200))
      await js(`${kind}.click()`)
      return open(title)
    }
    for (const story of [false, true]) {
      const where = story ? 'story' : 'code'
      const title = story ? 'An unsent story' : 'An unsent program'
      const nid = await older(title, story)
      await again(story, title)
      await ui(`!!${box}`)
      await type(box, `Half a thought\nabout the ${where} lamp`)
      // Both at once, as when you drop several.
      await Promise.all([attach('tide.txt', 'High at nine.'), attach('moon.txt', 'Full.')])
      await ui(`/tide/.test(${chips}) && /moon/.test(${chips})`)
      let early = ''
      for (const end = Date.now() + 3000; Date.now() < end && !(early.includes(`the ${where} lamp`) && early.includes('moon.txt')); ) {
        early = await stored()
        await new Promise((r) => setTimeout(r, 50))
      }
      check(`look: what you write is written down at once, not only when Tasogare closes (${where})`, early.includes(`the ${where} lamp`) && early.includes('tide.txt') && early.includes('moon.txt') && !early.includes('High at nine'), early)
      const opened = await again(story, title)
      const back = await ui(`${box}?.value === ${JSON.stringify(`Half a thought\nabout the ${where} lamp`)} && /tide/.test(${chips}) && /moon/.test(${chips})`)
      check(`look: it is in the box again after a restart, with its files (${where})`, opened && back, await js(`({ text: ${box}?.value, chips: ${chips} })`))
      await shot(`e2e-look-unsent-${where}.png`)
      await js(`document.querySelector('.code-view .tw-composer .attach-remove').click()`)
      await new Promise((r) => setTimeout(r, 700))
      const copies = await readdir(join(app.getPath('userData'), 'code-files', nid, 'draft')).catch(() => [])
      check(`look: a file you take off again isn't kept (${where})`, copies.length === 1 && !(await stored()).includes('tide.txt'), copies)
      // The 21st is refused before any files on disk change, with the reason. The first 20 still come back.
      for (let n = 2; n <= 20; n++) await attach(`lamp-${n}.txt`, `Lamp ${n}`)
      await ui(`(localStorage.getItem('twilight.sessionDrafts') ?? '').includes('lamp-20.txt')`)
      await attach('one-too-many.txt', 'One too many')
      await ui(`${chips}.includes('one-too-many.txt')`)
      await new Promise((r) => setTimeout(r, 700))
      const kept = await stored()
      const warned = await js(`document.body.innerText.includes('Attach at most 20 files to one message.')`)
      await again(story, title)
      const allBack = await ui(`document.querySelectorAll('.code-view .tw-composer .attach-chip').length === 20`)
      check(`look: a refused attachment keeps the last good draft (${where})`, !!warned && kept.includes('lamp-20.txt') && !kept.includes('one-too-many.txt') && allBack)
      if (!story) {
        // In a session of its own: a file that fails is said on its own and can be tried again, the
        // good ones are kept, and copies from before go only once a whole list is saved (0014).
        const retryId = (await code.newSession(null, folder, false))!.id
        mine.push(retryId)
        const draftDir = join(app.getPath('userData'), 'code-files', retryId, 'draft')
        const old = code.keepDraft(retryId, [{ file: { name: 'old.txt', text: 'From before.' } }])
        code.confirmCodeDraft(retryId, old.token)
        const partial = code.keepDraft(retryId, [{ file: { name: 'gull.txt', text: 'Gulls at dawn.' } }, { file: { name: 'lamp.exe', text: '', data: Buffer.from('MZ').toString('base64'), mediaType: 'application/octet-stream' } }])
        code.confirmCodeDraft(retryId, partial.token)
        const afterPartial = await readdir(draftDir)
        check('look: one file that fails is said beside it, and nothing from before goes', !!partial.items[0].file && /can't be attached/.test(partial.items[1].error ?? '') && afterPartial.includes(old.items[0].file!.id) && afterPartial.length === 2, { items: partial.items, afterPartial })
        const retried = code.keepDraft(retryId, [{ saved: partial.items[0].file! }, { file: { name: 'tern.txt', text: 'Terns at noon.' } }])
        code.confirmCodeDraft(retryId, 'not-the-token')
        const stale = await readdir(draftDir)
        code.confirmCodeDraft(retryId, retried.token)
        const afterRetry = await readdir(draftDir)
        check('look: tried again, only the one that failed is sent, and the old copy goes once the list is saved', retried.items.every((i) => !!i.file) && retried.items[0].file!.id === partial.items[0].file!.id && stale.includes(old.items[0].file!.id) && afterRetry.sort().join() === retried.items.map((i) => i.file!.id).sort().join(), { stale, afterRetry })
        await writeFile(join(draftDir, partial.items[0].file!.id), 'Changed behind its back.')
        const changed = code.keepDraft(retryId, [{ saved: partial.items[0].file! }])
        check('look: a saved copy that changed on disk is never used as it was', /changed/.test(changed.items[0].error ?? ''), changed.items)
      }
      if (story) {
        await js(`document.querySelector('.code-user-row button[aria-label="Edit"]').click()`)
        await ui(`!!document.querySelector('textarea[aria-label="Change your message"]')`)
        await type(`document.querySelector('textarea[aria-label="Change your message"]')`, 'First of old, but better.')
        await again(true, title)
        check('look: a message you were changing is still open with your words', await ui(`document.querySelector('textarea[aria-label="Change your message"]')?.value === 'First of old, but better.'`))
        await js(`[...document.querySelectorAll('.edit-box button')].find((b) => b.textContent.trim() === 'Cancel').click()`)
      }
      await type(box, '')
      await again(story, title)
      check(`look: an emptied box stays empty (${where})`, (await ui(`${box}?.value === ''`)) && !(await stored()).includes(`the ${where} lamp`))
      await type(box, 'Never sent.')
      await new Promise((r) => setTimeout(r, 600))
      const there = (await stored()).includes(nid)
      await code.deleteSessionForever(nid)
      await ui(`!(localStorage.getItem('twilight.sessionDrafts') ?? '').includes(${JSON.stringify(nid)})`)
      check(`look: a deleted session takes it along (${where})`, there && !(await stored()).includes(nid) && !(await readdir(join(app.getPath('userData'), 'code-files', nid)).catch(() => [])).length)
    }
    // Sent, it is gone from the box for good.
    const last = (await code.newSession(null, folder, true))!.id
    mine.push(last)
    code.setStoryOptions(last, { runner: 'claude', billing: 'plan', account: 'main', askSaves: false, choices: false })
    if (!code.openSession(last).story!.trusted) code.agreeToRules(last, false)
    await again(true, 'Look story')
    await type(box, 'Send this one.')
    await new Promise((r) => setTimeout(r, 600))
    const before = (await stored()).includes('Send this one.')
    await js(`${box}.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))`)
    await until(() => code.openSession(last).entries.some((e) => e.kind === 'assistant') && !code.openSession(last).running, 'the one that is sent')
    await again(true, 'Send this one.')
    check('look: once sent, it is not in the box again', before && (await ui(`${box}?.value === ''`)) && !(await stored()).includes('Send this one.'), await stored())

    // ——— What each reply used ———
    const uses = (): Promise<{ text: string; title: string }[]> => js(`[...document.querySelectorAll('.story-view .turn-use')].map((x) => ({ text: x.textContent, title: x.title }))`)
    const shown = await ui(`document.querySelectorAll('.story-view .turn-use').length === 1`)
    const planned = await uses()
    check('look: under a reply your plan covers are its tokens, with no price', shown && /^[\d.k]+ tok · \d+% cached$/.test(planned[0]?.text ?? '') && /Your plan covers it/.test(planned[0]?.title ?? ''), planned)
    setSecret('provider:anthropic', 'sk-ant-dummy-for-tests')
    await storyStatus(true)
    code.setStoryOptions(last, { billing: 'api' })
    for (const words of ['Now on the key.', 'And once more.']) {
      const n = code.openSession(last).entries.length
      code.send(last, words)
      await until(() => code.openSession(last).entries.length > n + 1 && !code.openSession(last).running, 'a reply on the key')
    }
    await ui(`document.querySelectorAll('.story-view .turn-use').length === 3`)
    const priced = await uses()
    check('look: on a key each reply shows its own price, not the total', priced.length === 3 && priced[0].text === planned[0]?.text && priced.slice(1).every((x) => /^\$0\.25 · [\d.k]+ tok/.test(x.text)) && code.openSession(last).story?.cost === 0.5, { priced, cost: code.openSession(last).story?.cost })
    await shot('e2e-look-cost.png')
    await again(true, 'Send this one.')
    await ui(`document.querySelectorAll('.story-view .turn-use').length === 3`)
    check('look: what they used is still there after a restart', JSON.stringify(await uses()) === JSON.stringify(priced), await uses())
    // A section ends its reply here, not words.
    code.send(last, `Only a section. CALLS ${JSON.stringify([['write_draft', { text: SCENE }]])}`)
    await until(() => code.openSession(last).entries.some((e) => e.kind === 'scene') && !code.openSession(last).running, 'the section on the key')
    const fourth = code.openSession(last).entries.filter((e) => e.kind === 'user').at(-1)
    check('look: a reply of several steps is counted whole, once', (await ui(`document.querySelectorAll('.story-view .turn-use').length === 4`)) && fourth?.kind === 'user' && fourth.used?.cost === 0.25 && fourth.used.output > 0, fourth?.kind === 'user' && fourth.used)

    // ——— How wide the text is ———
    type Wide = { column: number; box: number; section: number; room: number; over: number; left: number; right: number; y: number; end: boolean }
    const wide = (): Promise<Wide> =>
      js(`(() => {
        const r = (s) => document.querySelector(s)?.getBoundingClientRect() ?? { width: 0, left: 0, right: 0, top: 0, height: 0 }
        const el = document.querySelector('.code-scroll'), wrap = r('.code-view .thread-wrap'), l = r('.column-edge-left'), e = r('.column-edge-right')
        return { column: Math.round(r('.code-thread').width), box: Math.round(r('.code-view .tw-composer').width), section: Math.round(r('.story-scene-body').width), room: Math.round(wrap.width), over: el.scrollWidth - el.clientWidth, left: Math.round(l.left + l.width / 2), right: Math.round(e.left + e.width / 2), y: Math.round(wrap.top + wrap.height / 2), end: el.scrollHeight - el.scrollTop - el.clientHeight < 4 }
      })()`)
    const page = BrowserWindow.getAllWindows()[0].webContents
    const point = async (type: 'mouseDown' | 'mouseMove' | 'mouseUp', x: number, y: number, clickCount = 1): Promise<void> => {
      page.sendInputEvent({ type, x: Math.round(x), y, button: 'left', clickCount, modifiers: type === 'mouseMove' ? ['leftbuttondown'] : [] })
      await new Promise((r) => setTimeout(r, 60))
    }
    const pull = async (from: number, to: number, y: number): Promise<void> => {
      await point('mouseMove', from, y)
      await point('mouseDown', from, y)
      for (const part of [0.3, 0.7, 1]) await point('mouseMove', from + (to - from) * part, y)
      await point('mouseUp', to, y)
      await new Promise((r) => setTimeout(r, 200))
    }
    await js(`document.querySelector('.code-scroll').scrollTop = 1e9`)
    await new Promise((r) => setTimeout(r, 300))
    const usual = await wide()
    check('look: the text begins at its usual width, with an edge to drag on both sides', usual.column === 760 && usual.box === 760 && Math.abs(usual.right - usual.left - 760) < 6, usual)
    const by = Math.min(150, Math.floor((usual.room - 760) / 2) - 40)
    await pull(usual.right, usual.right + by, usual.y)
    const wider = await wide()
    check('look: dragged out, the text, the sections and the message box get wider', Math.abs(wider.column - 760 - 2 * by) < 8 && wider.column === wider.box && wider.section > usual.section + by && wider.end && !(await js(`document.body.classList.contains('resizing')`)), { by, usual, wider })
    await shot('e2e-look-wide.png')
    const held2 = `[...document.querySelectorAll('.story-scene-body p')][3].getBoundingClientRect().top`
    await js(`(() => { const el = document.querySelector('.code-scroll'); el.scrollTop += [...document.querySelectorAll('.story-scene-body p')][3].getBoundingClientRect().top - el.getBoundingClientRect().top - 4 })()`)
    await new Promise((r) => setTimeout(r, 300))
    const lineWas = await js<number>(held2)
    await pull(wider.left, wider.left + by + 60, wider.y)
    const narrower = await wide()
    const lineIs = await js<number>(held2)
    check('look: dragged in from the other side it gets narrower, and the line you are reading stays', Math.abs(narrower.column - (wider.column - 2 * (by + 60))) < 8 && Math.abs(lineIs - lineWas) < 3, { wider, narrower, lineWas, lineIs })
    await again(true, 'Send this one.')
    check('look: the width is kept after a restart', await ui(`Math.round(document.querySelector('.code-thread')?.getBoundingClientRect().width ?? 0) === ${narrower.column}`), await wide())
    // Kept in the database too, so it holds when the window's own storage is cleared (0012).
    await js(`localStorage.removeItem('twilight.storyWidth')`)
    await again(true, 'Send this one.')
    check('look: the width is kept with your data, not only in the window', kvGet<number>('column.story') === narrower.column && (await ui(`Math.round(document.querySelector('.code-thread')?.getBoundingClientRect().width ?? 0) === ${narrower.column}`)), { kept: kvGet('column.story'), now: await wide() })
    await again(false, 'An old program')
    check('look: Code has a width of its own', await ui(`Math.round(document.querySelector('.code-view:not(.story-view) .code-thread')?.getBoundingClientRect().width ?? 0) === 760`), await wide())
    await again(true, 'Send this one.')
    const now2 = await wide()
    await pull(now2.right, now2.right - 900, now2.y)
    const least = await wide()
    const faults = await js<string[]>(barFaults(4))
    check('look: it stops where the message box still fits', least.column === 480 && least.over <= 0 && !faults.length, { least, faults })
    await shot('e2e-look-narrowest.png')
    await js(`document.querySelector('.column-edge-right').focus()`)
    for (const keyCode of ['Right', 'Right', 'Left']) for (const type of ['keyDown', 'keyUp'] as const) page.sendInputEvent({ type, keyCode })
    check('look: the arrow keys change it too', await ui(`Math.round(document.querySelector('.code-thread').getBoundingClientRect().width) === 520`), await wide())
    const edge = await wide()
    for (const n of [1, 2]) for (const type of ['mouseDown', 'mouseUp'] as const) await point(type, edge.right, edge.y, n)
    check('look: a double-click puts the usual width back, and keeps it', (await ui(`Math.round(document.querySelector('.code-thread').getBoundingClientRect().width) === 760`)) && (await ui(`[null, '760'].includes(localStorage.getItem('twilight.storyWidth'))`)) && [undefined, 760].includes(kvGet<number>('column.story')), { now: await wide(), kept: kvGet('column.story') })
  } finally {
    for (const x of mine) await code.deleteSessionForever(x).catch(() => {})
    await js(`delete document.documentElement.dataset.fxSunProgress`)
    useTestRecords(null)
    useTestClaudeCode(standInBefore)
    if (keyBefore) setSecret('provider:anthropic', keyBefore)
    else deleteSecret('provider:anthropic')
  }
}
