import type { StoryCheckTools } from './storyChecks'
import { TO_CHAT } from './testNav'

// Everything by keyboard, and what a screen reader is told: rows of the sidebar, windows over the page,
// the edges that are dragged, footnotes, and that an answer is there.

/**
 * Texts side by side in one line that a screen reader reads as one word ("Later2"), as "place: one|two";
 * for buttons and list entries by their name, for the rest by what is between the texts.
 */
const GLUED = `(() => {
  const CTRL = 'button, a[href], summary, [role=button], [role=tab], [role=option], [role=menuitem]'
  const found = []
  const texts = (root) => {
    const all = []
    const go = (n) => {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) c.data.trim() && all.push(c)
        else if (c.nodeType === 1 && c.getAttribute('aria-hidden') !== 'true' && c.checkVisibility({ visibilityProperty: true }) && !c.matches('svg, style')) c !== root && c.getAttribute('aria-label') ? all.push(c) : go(c)
      }
    }
    go(root)
    return all
  }
  const inline = (e) => e.tagName === 'SPAN' || getComputedStyle(e).display.startsWith('inline')
  const all = texts(document.body)
  for (let i = 1; i < all.length; i++) {
    const [a, b] = [all[i - 1], all[i]]
    if (a.nodeType !== 3 || b.nodeType !== 3 || !/[\\p{L}\\p{N}%]$/u.test(a.data) || !/^[\\p{L}\\p{N}]/u.test(b.data)) continue
    const range = document.createRange()
    range.setStart(a, 0)
    range.setEnd(b, 0)
    let top = range.commonAncestorContainer
    if (top.nodeType === 3) top = top.parentElement
    const holder = top.closest(CTRL)
    if (holder?.getAttribute('aria-label') || top.closest('[contenteditable=true], pre, .tw-msg-ai')) continue
    const line = (n) => { for (let p = n.parentElement; p && p !== top; p = p.parentElement) if (!inline(p)) return false; return true }
    if (!holder && (!line(a) || !line(b) || range.cloneContents().querySelector('button, input, select, textarea, img, br'))) continue
    found.push((holder ?? top).className + ': ' + a.data.trim().slice(-30) + '|' + b.data.trim().slice(0, 30))
  }
  return [...new Set(found)]
})()`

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

  // Lists moved through with the arrow keys: the entry is said while the keyboard stays in the box.
  const LISTED = `(() => { const box = document.activeElement, on = document.getElementById(box?.getAttribute('aria-activedescendant') ?? ''); return { role: box?.getAttribute('role') ?? '', name: on?.getAttribute('aria-label') ?? '', selected: on?.getAttribute('aria-selected') ?? '', inside: !!on && on.parentElement.closest('[role="listbox"]')?.id === box.getAttribute('aria-controls') } })()`
  type Listed = { role: string; name: string; selected: string; inside: boolean }
  const glued: Record<string, string[]> = {}
  await key('K', ['control'])
  await until(`document.querySelector('.palette [role="option"]')`)
  const one = await js<Listed>(LISTED)
  await key('Down')
  await until(`document.querySelectorAll('.palette [role="option"]')[1]?.getAttribute('aria-selected') === 'true'`)
  const two = await js<Listed>(LISTED)
  await fill('.palette input', 'settings')
  await until(`/Settings/.test(document.querySelector('.palette [aria-selected="true"]')?.textContent ?? '')`)
  const three = await js<Listed>(LISTED)
  check('the command menu says the command you are on, with its group', one.role === 'combobox' && [one, two, three].every((x) => x.inside && x.selected === 'true' && /, /.test(x.name)) && new Set([one.name, two.name, three.name]).size === 3, { one, two, three })
  glued.menu = await js(GLUED)
  await key('Escape')
  await key('/', ['control'])
  await until(`document.querySelector('.shortcut-sheet')`)
  glued.shortcuts = await js(GLUED)
  await key('Escape')
  await until(`!document.querySelector('[aria-modal="true"]')`)

  // The models, which could only be clicked.
  const chip = `document.querySelector('.tw-composer .picker .tw-chip')`
  await js(`(${chip}.focus(), ${chip}.click())`)
  await until(`document.querySelectorAll('.picker-menu [role="option"]').length > 1`)
  const unmarked = await js<Listed>(LISTED)
  await key('Down')
  await until(`document.querySelector('.picker-menu .at')`)
  await key('Down')
  await key('Up')
  const model = await js<Listed>(LISTED)
  const wanted = await js<string>(`document.querySelector('.picker-menu .at .picker-name')?.textContent ?? ''`)
  await key('Return')
  check('a model is chosen with the arrow keys and Enter, and said', unmarked.role === 'combobox' && !unmarked.name && model.inside && wanted !== '' && model.name.startsWith(`${wanted}, `) && (await until(`!document.querySelector('.picker-menu') && document.activeElement === ${chip} && ${chip}.textContent.trim() === ${JSON.stringify(wanted)}`)), { unmarked, model, wanted })

  // The chat's settings are a panel on the page: opened by its button, it has the keyboard.
  const gear = `document.querySelectorAll('.chat-head [aria-expanded]')`
  await js(`(() => { const b = [...${gear}].at(-1); b.focus(); b.click() })()`)
  const held = await until(`document.activeElement?.matches('.settings-panel[aria-label="Model settings"]')`)
  const nameless = await js<string[]>(`[...document.querySelectorAll('.settings-panel :is(input, select, textarea)')].filter((e) => !e.getAttribute('aria-label') && !e.labels?.length && !e.placeholder).map((e) => e.outerHTML.slice(0, 120))`)
  check("a chat's settings have the keyboard once opened, and every field in them has a name", held && !nameless.length, { held, nameless, at: await js(`document.activeElement?.outerHTML.slice(0, 160)`) })
  await js(`document.querySelector('.settings-panel [aria-label="Close"]')?.click()`)
  await until(`!document.querySelector('.settings-panel')`)

  // Every page of the settings, read as a screen reader reads it.
  await js(`document.querySelector('.rail-item[data-rail="settings"]').click()`)
  await until(`document.querySelectorAll('.settings-nav-item').length > 5`)
  check('the settings have the keyboard once opened, and are called Settings', await until(`document.activeElement?.matches('main.settings-view[aria-label="Settings"]')`), await js(`document.activeElement?.outerHTML.slice(0, 120)`))
  const pages = await js<string[]>(`[...document.querySelectorAll('.settings-nav-item')].map((b) => b.textContent.trim())`)
  for (const [i, page] of pages.entries()) {
    await js(`document.querySelectorAll('.settings-nav-item')[${i}].click()`)
    await until(`document.querySelectorAll('.settings-nav-item')[${i}].getAttribute('aria-current') === 'true'`)
    await new Promise((r) => setTimeout(r, 250))
    glued[page] = await js(GLUED)
  }
  await js(`document.querySelector('.rail-item[data-rail="settings"]').click()`)
  await until(`!document.querySelector('.settings-nav-item')`)
  await js(TO_CHAT)
  glued.chat = await js(GLUED)
  const stuck = Object.fromEntries(Object.entries(glued).filter(([, x]) => x.length))
  check('no two texts are read as one word: the command menu, the shortcuts, every page of the settings, a chat', pages.length > 5 && !Object.keys(stuck).length, stuck)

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
  await js(`(() => { const b = [...document.querySelectorAll('.delete-btn')].at(-1); b.focus(); b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })) })()`)
  const first = await until(`document.activeElement?.matches('.delete-menu [role="menuitem"]') && document.activeElement.textContent.trim() === 'Delete this message'`)
  await key('Down')
  const second = await until(`document.activeElement?.textContent.trim() === 'Delete this and everything below'`)
  await key('Escape')
  check("a message's delete menu is moved through by keyboard, and Esc goes back to its button", first && second && (await until(`!document.querySelector('.delete-menu') && document.activeElement?.matches('.delete-btn')`)), { first, second })
  check('and again for the next one', (await js<string[]>(`window.__said`)).join() === 'Answer finished,Answer finished')
  const mixed = await js<{ notes: string[]; link: string | null }>(`(() => { const last = [...document.querySelectorAll('.tw-msg-ai')].at(-1); return { notes: [...last.querySelectorAll('a[href^="#fn"]')].map((a) => a.getAttribute('aria-label')), link: last.querySelector('a[href="https://example.com"]')?.getAttribute('aria-label') ?? null } })()`)
  check('they keep them beside raw HTML, and a message cannot name a link itself', mixed.notes.join() === 'Footnote 1,Back from footnote 1' && mixed.link === null, mixed)
}
