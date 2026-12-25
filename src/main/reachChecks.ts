import type { StoryCheckTools } from './storyChecks'
import { TO_CHAT } from './testNav'

// Everything by keyboard, and what a screen reader is told: rows of the sidebar, windows over the page,
// the edges that are dragged, footnotes, and that an answer is there.

type Key = (keyCode: string, modifiers?: ('control' | 'shift' | 'alt')[]) => Promise<void>

export async function reachChecks({ check, js, key, send }: Pick<StoryCheckTools, 'check' | 'js'> & { key: Key; send(text: string): Promise<void>}): Promise<void> {
  const until = (test: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 5000; Date.now() < end; ) { if (${test}) return true; await new Promise((r) => setTimeout(r, 30)) } return false })()`)
  const at = (test: string): Promise<boolean> => js(`!!(${test})`)
  await js(TO_CHAT)
  await until(`document.querySelectorAll('.recent .tw-conv').length > 1`)

  const fill = (box: string, text: string): Promise<void> =>
    js(`(() => { const b = document.querySelector(${JSON.stringify(box)}); b.focus(); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(b), 'value').set.call(b, ${JSON.stringify(text)}); b.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  const press = (scope: string, label: string): Promise<void> => js(`[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find((b) => b.textContent.trim() === ${JSON.stringify(label)})?.click()`)
  if (!(await at(`document.querySelector('.folder-head')`))) {
    await js(`document.querySelector('[aria-label="New workspace"]').click()`)
    await until(`document.querySelector('.sidebar input[placeholder="Workspace name"]')`)
    await fill('.sidebar input[placeholder="Workspace name"]', 'Harbour')
    await key('Return')
    await until(`document.querySelector('.folder-head .folder-name')`)
  }

  // Rows of the sidebar.
  const rows = await js<{ all: number; reached: number }>(`(() => { const all = [...document.querySelectorAll('.sidebar-list .tw-conv:not(.trash-row), .sidebar-list .folder-head')]
    return { all: all.length, reached: all.filter((r) => r.querySelector('[role="button"][tabindex="0"]')?.textContent.trim()).length } })()`)
  check('every chat and workspace in the sidebar can be reached by keyboard', rows.all > 2 && rows.reached === rows.all, rows)
  const want = await js<string>(`(() => { const row = document.querySelector('.recent .tw-conv:not([aria-current])'); const title = row.querySelector('.tw-conv-title'); title.focus(); return title.textContent })()`)
  await key('Return')
  check('Enter on a chat opens it, and it is said to be the open one', await until(`document.querySelector('.tw-conv[aria-current="true"] .tw-conv-title[aria-current="true"]')?.textContent === ${JSON.stringify(want)}`), want)
  await js(`document.querySelector('.tw-conv[aria-current="true"] .tw-conv-title').focus()`)
  await key('Tab')
  check('Tab goes on from there to its buttons', await at(`document.activeElement?.matches('.tw-conv[aria-current="true"] .row-actions button')`), await js(`document.activeElement?.outerHTML.slice(0, 160)`))
  const folded = await js<string | null>(`(() => { const f = document.querySelector('.folder-head .folder-name'); f?.focus(); return f?.getAttribute('aria-expanded') ?? null })()`)
  await key('Space')
  check('Space opens and closes a workspace', folded !== null && (await until(`document.querySelector('.folder-head .folder-name').getAttribute('aria-expanded') === '${folded === 'true' ? 'false' : 'true'}'`)), folded)
  await key('Space')

  // A window over the page keeps Tab, and gives the keyboard back.
  for (const [name, keys, first] of [['the command menu', ['K', ['control']], 'INPUT'], ['the shortcuts', ['/', ['control']], 'DIV']] as const) {
    await js(`document.querySelector('.rail-item[data-e2e-back]')?.removeAttribute('data-e2e-back'); (() => { const b = document.querySelector('.rail-item'); b.dataset.e2eBack = '1'; b.focus() })()`)
    await key(keys[0], [...keys[1]])
    await until(`document.querySelector('[aria-modal="true"]')`)
    const start = await js<string>(`document.activeElement?.closest('[aria-modal="true"]') ? document.activeElement.tagName : 'outside'`)
    const inside: boolean[] = []
    for (const back of [false, false, false, false, true, true]) {
      await key('Tab', back ? ['shift'] : [])
      inside.push(await at(`document.activeElement?.closest('[aria-modal="true"]')`))
    }
    await key('Escape')
    await until(`!document.querySelector('[aria-modal="true"]') && document.activeElement !== document.body`)
    const back = await at(`document.activeElement?.dataset.e2eBack === '1'`)
    check(`${name} has the keyboard from the start, keeps Tab inside, and gives it back when closed`, start === first && inside.every(Boolean) && back, { start, inside, back })
  }
  // From the message box, the most usual place.
  await js(`document.querySelector('.tw-composer textarea').focus()`)
  await key('K', ['control'])
  await until(`document.querySelector('.palette')`)
  await key('Escape')
  check('closing the command menu goes back to the message box', await until(`document.activeElement?.closest('.tw-composer')`))

  // A workspace's colours have names, not the app's own words for them.
  await js(`[...document.querySelectorAll('.folder-head .row-actions button')].at(1)?.click()`)
  await until(`document.querySelector('.workspace-dialog .swatch')`)
  const colors = await js<string[]>(`[...document.querySelectorAll('.workspace-dialog .swatch')].map((s) => s.getAttribute('aria-label'))`)
  check("a workspace's colours have names", colors.length === 8 && new Set(colors).size === 8 && !colors.some((c) => /iris|dusk|horizon|ink|success|danger/i.test(c)), colors)
  await js(`document.querySelector('.workspace-dialog [aria-label="Close"]')?.click()`)

  // The edge of the sidebar by keyboard.
  const width = (): Promise<number> => js(`Math.round(document.querySelector('nav.sidebar').getBoundingClientRect().width)`)
  const was = await width()
  await js(`document.querySelector('.sidebar-handle').focus()`)
  await key('Right')
  const wider = await width()
  const said = await js<string>(`document.querySelector('.sidebar-handle').getAttribute('aria-valuenow')`)
  await key('Return')
  const reset = await width()
  check('the edge of the sidebar can have the focus: arrow keys move it, Enter puts it back', Math.abs(wider - was - 24) <= 2 && reset === 264 && Number(said) > 0, { was, wider, reset, said })

  // The instructions of a chat, shown whole by keyboard; and the end of an answer, said once.
  await key('N', ['control'])
  await until(`document.querySelector('.empty-prompt-chip')`)
  await js(`document.querySelector('.empty-prompt-chip').click()`)
  await until(`document.querySelector('.chat-prompt.is-compact')`)
  await js(`document.querySelector('.chat-prompt.is-compact .chat-prompt-head button:last-child').click()`)
  await until(`document.querySelector('.chat-prompt-edit')`)
  await fill('.chat-prompt-edit', 'Keep the lamps lit.\n'.repeat(12))
  await press('.chat-prompt', 'Save')
  const clamped = await until(`document.querySelector('.chat-prompt-text.is-clamped')`)
  await js(`document.querySelector('.chat-prompt-text.is-clamped')?.focus()`)
  await key('Return')
  check('the instructions of a new chat are shown whole with Enter, and keep the focus', clamped && (await until(`!document.querySelector('.chat-prompt-text.is-clamped') && document.activeElement?.matches('.chat-prompt-text')`)))
  await js(`(() => { window.__said = []; const box = document.querySelector('.unseen[role="status"]'); new MutationObserver(() => box.textContent.trim() && window.__said.push(box.textContent.trim())).observe(box, { childList: true, characterData: true, subtree: true }) })()`)
  await send('A lamp with a note.[^1]\n\n[^1]: The note.')
  const heard = await until(`window.__said.length > 0`)
  await new Promise((r) => setTimeout(r, 2200))
  const times = await js<string[]>(`window.__said`)
  check('that an answer is finished is said once, not the answer itself', heard && times.join() === 'Answer finished' && (await at(`document.querySelector('.unseen[role="status"]').textContent === ''`)), times)
  const notes = await js<(string | null)[]>(`[...document.querySelectorAll('.tw-msg-ai a[href^="#fn"]')].map((a) => a.getAttribute('aria-label'))`)
  check('a footnote and the way back from it have names', notes.join() === 'Footnote 1,Back from footnote 1', notes)
  await send('And <b>a</b> second lamp.[^1] <a href="https://example.com" aria-label="Safe">x</a>\n\n[^1]: Another.')
  await until(`window.__said.length > 1`)
  check('and again for the next one', (await js<string[]>(`window.__said`)).join() === 'Answer finished,Answer finished')
  const mixed = await js<{ notes: string[]; link: string | null }>(`(() => { const last = [...document.querySelectorAll('.tw-msg-ai')].at(-1); return { notes: [...last.querySelectorAll('a[href^="#fn"]')].map((a) => a.getAttribute('aria-label')), link: last.querySelector('a[href="https://example.com"]')?.getAttribute('aria-label') ?? null } })()`)
  check('they keep them beside raw HTML, and a message cannot name a link itself', mixed.notes.join() === 'Footnote 1,Back from footnote 1' && mixed.link === null, mixed)
}
