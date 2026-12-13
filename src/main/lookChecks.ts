import { clipboard } from 'electron'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { CodeSessionView } from '@shared/code'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { deleteSecret, getSecret, setSecret } from './secrets'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'

// What Code and Story mode share with the chats, part of section 68: the sky, the type and colours,
// text that can be selected while it streams, bookmarks, and opening where you left it.

const LINE = 'Wren climbed the stair and **counted** every lamp, *slowly*, twice. '
const SCENE = Array.from({ length: 14 }, (_, i) => `${i === 0 ? 'FIRST-LINE. ' : ''}${LINE.repeat(3).trim()}`).join('\n\n')

export async function lookChecks({ check, js, shot, reload, outDir, node }: StoryCheckTools): Promise<void> {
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
    js(`(async () => { for (let end = Date.now() + 10000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)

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
    await js(`document.documentElement.dataset.fxSunProgress = ''; document.querySelector('.rail-item[data-mode="code"]')?.click()`)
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
  } finally {
    for (const x of mine) await code.deleteSession(x)
    await js(`delete document.documentElement.dataset.fxSunProgress`)
    useTestClaudeCode(standInBefore)
    if (keyBefore) setSecret('provider:anthropic', keyBefore)
    else deleteSecret('provider:anthropic')
  }
}
