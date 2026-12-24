import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CodeEntry, CodeSessionView } from '@shared/code'
import { CAST_ACTING, castOf } from '@shared/story'
import * as chat from './chat'
import * as code from './code/agent'
import * as db from './db'
import * as docs from './docs'
import type { StoryCheckTools } from './storyChecks'
import { TO_CHAT, TO_CODE } from './testNav'

// What a person typed stays, section 72 (after the start page's, so TWILIGHT_E2E_ONLY=start runs it):
// a message that was refused, words typed while something else arrives, half-written changes, and
// answers that come late. The main process is made slow or unwilling by standing in for a handler.

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<unknown>
const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers
export const REFUSED = 'Not now, says the check.'

export const HELP = `const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  const until = async (test, ms = 5000) => { for (let end = Date.now() + ms; Date.now() < end && !test(); ) await wait(20); return !!test() }
  const $ = (q) => document.querySelector(q)
  const all = (q) => [...document.querySelectorAll(q)]
  const put = (el, value) => {
    const kind = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : el instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement
    Object.getOwnPropertyDescriptor(kind.prototype, 'value').set.call(el, value)
    el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  }
  const button = (words, within = document) => [...within.querySelectorAll('button')].find((b) => b.textContent.trim().startsWith(words))
  const row = (title) => all('.tw-conv').find((r) => r.querySelector('.tw-conv-title')?.textContent === title)
  const shown = (title) => until(() => $('.chat-title')?.textContent === title)
  const chatBox = () => $('.composer-wrap textarea')
  const codeBox = () => $('.code-view .tw-composer textarea')
  const error = () => $('.toast[role="alert"]')
  const dismiss = async () => { while (error()) { error().querySelector('[aria-label="Dismiss"]').click(); await wait(50) } }
  const undo = () => $('.toast-info')
  const noUndo = async () => { while (undo()) { undo().querySelector('[aria-label="Dismiss"]').click(); await wait(50) } }
  const onDisk = (words) => until(() => Object.values({ ...localStorage }).some((v) => v.includes(words)), 2500)
  const rail = async (mode) => { $('.rail-item[data-mode="' + mode + '"]').click(); await wait(150) };`

/** Other answers for some of the page's calls, until `back`. */
export function standIns() {
  const real = new Map<string, Handler>()
  /** Another answer for one call of the page's, until `back`. */
  const stand = (name: string, make: (before: Handler) => Handler): void => {
    const channel = `twilight:${name}`
    const before = real.get(channel) ?? handlers.get(channel)
    if (!before) throw new Error(`There is no call named ${name}.`)
    real.set(channel, before)
    handlers.set(channel, make(before))
  }
  const back = (): void => {
    for (const [channel, before] of real) handlers.set(channel, before)
    real.clear()
  }
  return { stand, back }
}
export const later = <T>(ms: number, value: T): Promise<T> => new Promise((r) => setTimeout(() => r(value), ms))

export async function keptChecks({ check, js, reload, outDir }: StoryCheckTools): Promise<void> {
  const { stand, back } = standIns()
  const refuse = (ms = 0): (() => Handler) => () => async () => {
    await later(ms, null)
    throw new Error(REFUSED)
  }
  const page = <T>(body: string): Promise<T> => js<T>(`(async () => { ${HELP}\ntry { ${body} } catch (e) { return { broke: String(e?.stack ?? e).slice(0, 300) } } })()`)

  const session = async (folder: string, title: string, entries: CodeEntry[], story = false): Promise<string> => {
    const dir = join(outDir, folder)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'notes.md'), 'Nine lamps on the bridge.\n')
    const made = (await code.newSession(null, dir, story))!
    code.showcaseSession(made.id, { title, tasks: [], entries })
    return made.id
  }
  const talk = async (title: string): Promise<string> => {
    const { id } = chat.create()
    db.updateConversation(id, { title, started: 1 })
    await js(`window.twilight.send(${JSON.stringify(id)}, 'How many lamps?')`)
    for (const end = Date.now() + 15_000; Date.now() < end && chat.view(id).path.at(-1)?.status !== 'done'; ) await later(20, null)
    db.updateConversation(id, { title })
    return id
  }

  await js(`localStorage.setItem('twilight.startWith', 'chat'); localStorage.setItem('twilight.chatsOpenLast', '1')`)
  const first = await talk('Kept lamps')
  await talk('Other lamps')
  const said: CodeEntry[] = [{ kind: 'user', text: 'Count the lamps.', checkpoint: { messages: 0, snapshots: 0, entries: 0 } }, { kind: 'assistant', text: 'İİİ Nine lamps.[^1]\n\n[^1]: Counted twice.' }, { kind: 'user', text: 'Again.' }, { kind: 'assistant', text: 'Ten.[^1]\n\n[^1]: Counted once.' }]
  const slow = await session('kept-slow', 'Slow lamps', said)
  const quick = await session('kept-quick', 'Quick lamps', said)
  const tale = await session('kept-tale', 'Lamp tale', [{ kind: 'user', text: 'Begin.' }, { kind: 'assistant', text: 'A bridge.\n\n```choices\nWhat now?\n1. Go left\n2. Go right\n```' }], true)

  try {
    await reload()
    await js(TO_CHAT)

    // ——— Chats ———
    stand('send', refuse(500))
    const refused = await page<{ box: string }>(`
      row('Kept lamps').click(); await shown('Kept lamps')
      put(chatBox(), 'The first long message'); await wait(50); $('.composer-wrap .tw-send').click(); await wait(100)
      put(chatBox(), 'The next one'); await until(error); await wait(100)
      const out = { box: chatBox().value }; put(chatBox(), ''); await dismiss(); return out`)
    check('kept: a refused message comes back in front of what was typed since', refused.box?.startsWith('The first long message') && refused.box?.endsWith('The next one'), refused)
    const away = await page<{ box: string }>(`
      put(chatBox(), 'Sent, then away'); await wait(50); $('.composer-wrap .tw-send').click(); await wait(50)
      await rail('judge'); await until(error); await dismiss(); await rail('chat'); ${TO_CHAT}; await wait(50); row('Kept lamps').click(); await shown('Kept lamps'); await until(chatBox); await wait(100)
      const out = { box: chatBox().value }; put(chatBox(), ''); return out`)
    check('kept: a message refused while you were elsewhere is in the box when you come back', away.box === 'Sent, then away', away)
    back()

    stand('voiceState', (before) => async (...a) => ({ ...((await before(...a)) as object), whisper: { version: 'x' }, model: 'x' }))
    stand('transcribe', () => () => later(2000, 'spoken words'))
    const spoken = await page<{ box: string; error?: string }>(`
      row('Kept lamps').click(); await shown('Kept lamps'); await until(() => $('.dictate'))
      const media = navigator.mediaDevices, ask = media.getUserMedia, tap = AudioContext.prototype.createScriptProcessor
      // Nothing is recorded, and Chromium's note that this is an old way of doing it isn't what's checked.
      AudioContext.prototype.createScriptProcessor = function () { return this.createGain() }
      media.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream
      try {
        put(chatBox(), 'Before'); chatBox().setSelectionRange(6, 6); await wait(50)
        $('.dictate').click(); await until(() => $('.dictate.is-recording')); await wait(200); $('.dictate').click()
        await until(() => $('.dictate.is-working')); put(chatBox(), 'Before and typed meanwhile'); chatBox().setSelectionRange(26, 26)
        await until(() => $('.dictate.is-idle')); await wait(100)
        return { box: chatBox().value, error: error()?.textContent }
      } finally { media.getUserMedia = ask; AudioContext.prototype.createScriptProcessor = tap; put(chatBox(), ''); await dismiss() }`)
    check('kept: words typed while dictation is written out stay, with the spoken ones after them', spoken.box === 'Before and typed meanwhile spoken words', spoken)
    back()

    const soon = await page<boolean>(`put(chatBox(), 'Written down soon'); const kept = await onDisk('Written down soon'); put(chatBox(), ''); return kept`)
    check('kept: what is in a chat’s box is on the disk soon after you stop typing', soon === true, soon)

    const change = await page<{ kept: boolean; offered: boolean; again?: string }>(`
      await until(() => $('.msg-user-row')); const open = async () => { all('.msg-user-row').at(-1).querySelector('[aria-label="Edit"]').click(); await until(() => $('.edit-box textarea')) }
      await open(); put($('.edit-box textarea'), 'How many lamps, really?'); const kept = await onDisk('really?')
      $('.edit-box textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await wait(100)
      const offered = !!undo() && !$('.edit-box'); if (offered) button('Undo', undo()).click(); await wait(100)
      return { kept, offered, again: $('.edit-box textarea')?.value }`)
    check('kept: a half-written change of a message is on the disk soon', change.kept, change)
    check('kept: Esc in a change can be undone, with its words', change.offered && change.again === 'How many lamps, really?', change)
    await page(`if ($('.edit-box')) { button('Cancel', $('.edit-box')).click(); await wait(50) } await noUndo()`)

    const prompt = await page<{ kept: boolean }>(`
      const card = $('.chat-prompt'); (button('Edit', card) ?? button('Add one', card)).click(); await until(() => $('.chat-prompt-edit'))
      put($('.chat-prompt-edit'), 'Speak like a lamplighter.'); return { kept: await onDisk('lamplighter.') }`)
    check('kept: a half-written system prompt is on the disk soon', prompt.kept)
    stand('updateChatSettings', refuse())
    const unsaved = await page<{ box?: string }>(`button('Save', $('.chat-prompt')).click(); await until(error); await wait(50); await dismiss(); return { box: $('.chat-prompt-edit')?.value }`)
    check('kept: a system prompt that couldn’t be saved stays in its box', unsaved.box === 'Speak like a lamplighter.', unsaved)
    back()
    await page(`if ($('.chat-prompt-edit')) button('Cancel', $('.chat-prompt')).click()`)

    // Deleting is refused while a reply is written; an older deletion must not pass for this one.
    chat.deleteMessage(first, chat.view(first).path.at(-1)!.id, 'single')
    await reload()
    stand('deleteMessage', refuse())
    const wrong = await page<{ error?: string; undo?: string }>(`
      ${TO_CHAT}; row('Kept lamps').click(); await shown('Kept lamps'); await until(() => $('.msg-user-row')); await noUndo()
      $('.msg-user-row [aria-label^="Delete"]').click(); await until(error); const out = { error: error()?.textContent }; await dismiss(); await wait(100)
      out.undo = undo()?.textContent; await noUndo(); return out`)
    check('kept: a deletion that was refused offers no Undo for an older one', wrong.error === REFUSED && wrong.undo === undefined, wrong)
    back()

    // A box that saves when you leave it, with the window closed from inside it.
    await page(`button('Model settings').click(); await until(() => $('.pending-instruction')); $('.pending-instruction').focus(); put($('.pending-instruction'), 'Answer in rhyme.')`)
    await reload()
    await later(200, null)
    check('kept: a setting typed just before the window closes is saved', chat.view(first).settings.pendingInstruction === 'Answer in rhyme.', chat.view(first).settings.pendingInstruction)

    stand('renameConversation', refuse())
    stand('pinConversation', refuse())
    const silent = await page<{ error?: string }>(`${TO_CHAT}; await until(() => row('Kept lamps')); row('Kept lamps').querySelector('[aria-label^="Pin "]').click(); await until(error, 1500); const out = { error: error()?.textContent }; await dismiss(); return out`)
    check('kept: something in the list of chats that fails says so', silent.error === REFUSED, silent)
    back()

    // ——— Code and Story mode ———
    await js(TO_CODE)
    stand('sendCode', refuse(500))
    const codeBack = await page<{ box: string }>(`
      await until(() => row('Slow lamps')); row('Slow lamps').click(); await shown('Slow lamps')
      put(codeBox(), 'Look at every lamp'); await until(() => !$('.code-view .tw-send').disabled); $('.code-view .tw-send').click(); await wait(100)
      put(codeBox(), 'And the bridge'); await until(error); await wait(100)
      const out = { box: codeBox().value }; put(codeBox(), ''); await dismiss(); return out`)
    check('kept: a refused message in Code comes back in front of what was typed since', codeBack.box?.startsWith('Look at every lamp') && codeBack.box?.endsWith('And the bridge'), codeBack)
    back()

    const view = (): CodeSessionView => code.openSession(slow)
    stand('rewindCode', () => () => later(600, { view: view(), text: 'Count the lamps.', files: [] }))
    const rewound = await page<{ stays: string; box: string }>(`
      const again = async () => { if (!$('.code-user-row .code-rewind')) throw new Error($('.code-view')?.innerHTML.slice(0, 1500)); $('.code-user-row .code-rewind').click(); await until(() => $('.tw-btn-danger.code-rewind')); $('.tw-btn-danger.code-rewind').click() }
      put(codeBox(), 'Half a thought'); await wait(50); await again(); await wait(100)
      row('Quick lamps').click(); await shown('Quick lamps'); await wait(900); const stays = $('.chat-title').textContent
      row('Slow lamps').click(); await shown('Slow lamps'); await wait(100); const box = codeBox().value; put(codeBox(), ''); return { stays, box }`)
    check('kept: going back in a session doesn’t take you out of the one you went to meanwhile', rewound.stays === 'Quick lamps', rewound)
    check('kept: going back puts the old message in front of a half-written one', rewound.box?.startsWith('Count the lamps.') && rewound.box?.endsWith('Half a thought'), rewound)
    back()

    stand('openCodeSession', (before) => async (e, id) => {
      if (id === slow) await later(500, null)
      return before(e, id)
    })
    const race = await page<{ title: string }>(`
      row('Quick lamps').click(); await shown('Quick lamps'); row('Slow lamps').click(); await wait(50); row('Quick lamps').click(); let title = ''
      for (let i = 0; i < 10; i++) { await wait(100); if ($('.chat-title').textContent !== 'Quick lamps') title += i + $('.chat-title').textContent }
      return { title }`)
    check('kept: of two quick clicks in the list, the last one counts', race.title === '', race)
    back()

    // Words found, in a text whose letters grow when they're made small, then in another session.
    const found = await page<{ words: string[]; there: boolean; foot?: string }>(`
      row('Slow lamps').click(); await shown('Slow lamps'); await until(() => all('.code-reply').length === 2)
      let foot; const scroll = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function () { foot = this.textContent }
      try { all('.code-reply').at(-1).querySelector('a[href="#fn1"]').click(); await wait(50) } finally { Element.prototype.scrollIntoView = scroll }
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true })); await until(() => $('.find-bar input'))
      const marks = () => [...(CSS.highlights.get('find') ?? [])]
      put($('.find-bar input'), 'lamps.'); await until(() => marks().length); const words = marks().map(String)
      row('Quick lamps').click(); await shown('Quick lamps'); await wait(500); const there = marks().length > 0 && marks().every((r) => r.startContainer.isConnected)
      put($('.find-bar input'), ''); await wait(200); $('.find-bar input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return { words, there, foot }`)
    check('kept: finding marks the words themselves after letters like İ', found.words?.length > 0 && found.words.every((w) => w === 'lamps.'), found)
    check('kept: the find bar marks what is in the session you went to', found.there === true, found)
    check('kept: a footnote’s number goes to its own reply’s footnote', !!found.foot?.includes('Counted once.'), found)

    // A question with an answer begun, left and come back to.
    stand('openCodeSession', (before) => async (e, id) => {
      const v = (await before(e, id)) as CodeSessionView
      return id === slow ? { ...v, pending: { id: 'ask-1', kind: 'question', title: 'A question', question: 'Which lamp?' } } : v
    })
    const asked = await page<{ kept: boolean; box?: string }>(`
      row('Slow lamps').click(); await until(() => $('.code-answer input')); put($('.code-answer input'), 'The one by the ferry'); const kept = await onDisk('by the ferry')
      row('Quick lamps').click(); await shown('Quick lamps'); row('Slow lamps').click(); await until(() => $('.code-answer input')); return { kept, box: $('.code-answer input')?.value }`)
    check('kept: an answer begun on a question card is there when you come back, and on the disk', asked.kept && asked.box === 'The one by the ferry', asked)
    back()

    stand('storyStatus', () => async () => ({ account: 'main', email: null, found: true, version: '9.9.9', plan: 'Claude Max', apiKey: true, models: [], problem: null }))
    stand('storyMemory', () => async () => ({ workflow: 'same', text: 'Go over it.', checkpoint: 0, last: 1, since: 1, words: 9 }))
    stand('sendCode', refuse())
    const picked = await page<{ again?: string; error?: string }>(`
      button('Story mode', $('.code-kind')).click(); await until(() => row('Lamp tale')); row('Lamp tale').click(); await until(() => $('.choice-pick:not(:disabled)'))
      $('.choice [aria-label^="Edit"]').click(); await until(() => $('.choice-edit input')); put($('.choice-edit input'), 'Go left, slowly'); $('.choice-edit button').click()
      await until(error); await wait(100); const out = { again: $('.choice-edit input')?.value, error: error()?.textContent }; await dismiss()
      if ($('.choice-edit input')) $('.choice-edit input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return out`)
    check('kept: a changed option that was refused opens again with your words', picked.error === REFUSED && picked.again === 'Go left, slowly', picked)
    const complete = await page<{ box?: string; error?: string }>(`
      button('Story mode', $('.code-kind')).click(); await until(() => row('Lamp tale')); row('Lamp tale').click(); await until(() => $('.story-view') && $('.chat-title')?.textContent === 'Lamp tale'); await until(() => !$('.story-engine-note'), 2000)
      put(codeBox(), '/session-complete and mind the ferry'); await wait(100)
      all('.story-view button').find((b) => /complete/i.test(b.textContent + b.title + (b.getAttribute('aria-label') ?? '')) && b.hasAttribute('aria-expanded')).click()
      await until(() => $('.story-complete')); await until(() => button('Complete the session', $('.story-complete'))); button('Complete the session', $('.story-complete')).click()
      await until(error); await wait(100); const out = { box: codeBox()?.value, error: error()?.textContent }; await dismiss(); if (codeBox()) put(codeBox(), ''); return out`)
    check('kept: completing a session that is refused keeps what was written after the command', complete.error === REFUSED && complete.box === '/session-complete and mind the ferry', complete)
    back()

    // ——— The Judge ———
    const judged = await page<{ kept: boolean; undo?: string; again?: string }>(`
      await noUndo(); await rail('judge'); $('[aria-label^="New document"]').click(); await until(() => $('.judge-passages textarea'))
      put($('.judge-passages textarea'), 'Nine lamps were lit that night.'); const kept = await onDisk('lit that night.')
      button('Cancel', $('.judge-form')).click(); await wait(100); const label = undo()?.textContent
      if (undo()) button('Undo', undo()).click(); await until(() => $('.judge-passages textarea'), 500); return { kept, undo: label, again: $('.judge-passages textarea')?.value }`)
    check('kept: Cancel in a comparison offers the way back', !!judged.undo?.startsWith('Comparison put aside') && judged.again === 'Nine lamps were lit that night.', judged)
    check('kept: a comparison being set up is on the disk soon', judged.kept)
    await reload()
    const after = await page<{ text?: string }>(`await rail('judge'); await until(() => $('.judge-passages textarea'), 1500); const text = $('.judge-passages textarea')?.value; if (text !== undefined) { button('Cancel', $('.judge-form')).click(); await wait(50); await noUndo() } return { text }`)
    check('kept: and is there again after a restart', after.text === 'Nine lamps were lit that night.', after)

    const saved = await page<{ box: string; undo?: string; undone?: string }>(`
      await window.twilight.savePrompt({ id: '', name: 'Kept harbour', text: 'Write the harbour.' }); await until(() => $('.judge-new-battle')); $('.judge-new-battle').click()
      await until(() => $('.battle-saved-prompts')); put($('.battle-prompt'), 'My own long prompt.'); await wait(50)
      const pick = $('.battle-saved-prompts'); put(pick, [...pick.options].find((o) => o.textContent === 'Kept harbour').value); await wait(100)
      const out = { box: $('.battle-prompt').value, undo: undo()?.textContent }; if (undo()) { button('Undo', undo()).click(); await wait(100) } out.undone = $('.battle-prompt').value
      button('Cancel', $('.battle-form')).click(); await wait(50); await noUndo(); return out`)
    check('kept: a saved prompt goes after what was typed in a battle, and can be undone', saved.box?.startsWith('My own long prompt.') && saved.box?.endsWith('Write the harbour.') && saved.undone === 'My own long prompt.', saved)

    // ——— Writing ———
    await docs.createDoc('Kept away')
    stand('writeDoc', (before) => async (...a) => {
      await later(400, null)
      return before(...a)
    })
    await page(`await rail('write'); await until(() => $('[data-path="Kept away.md"]')); $('[data-path="Kept away.md"]').click(); await until(() => $('.cm-content')); await wait(200); $('.cm-content').focus(); document.execCommand('insertText', false, 'Last words.')
      await wait(50); $('[aria-label="Remove Kept away.md"]').click(); await until(() => $('.remove-confirm')); $('.remove-confirm').click()`)
    await later(2000, null)
    const left = (await docs.listDocs()).some((d) => d.path === 'Kept away.md')
    check('kept: a document removed right after typing stays removed', !left)
    back()
    // The main process holds to it by itself: a save that comes while it goes, and one after.
    const vanished = await docs.createDoc('Kept gone')
    const { folder, mtime, text } = await docs.readDoc(vanished.path)
    const known = { folder: folder!, mtime, text }
    const going = docs.trashDocPath(vanished.path, 'doc')
    await Promise.all([going, docs.saveDoc(vanished.path, 'Too late.', known)])
    await docs.saveDoc(vanished.path, 'Later still.', known)
    const again = (await docs.listDocs()).some((d) => d.path === vanished.path)
    await docs.createDoc('Kept gone')
    await docs.saveDoc(vanished.path, 'A new page.')
    const fresh = (await docs.readDoc(vanished.path)).text
    await docs.trashDocPath(vanished.path, 'doc')
    check('kept: a save that comes late doesn’t make a removed document again, and a new one of that name is saved', !again && fresh === 'A new page.', { again, fresh })

    // ——— What is being changed in a panel ———
    await reload()
    stand('saveRubric', refuse())
    stand('deleteRubric', refuse())
    const openRubrics = `const settings = async (name) => { if (!$('.settings-nav-item')) $('.rail [data-rail="settings"]').click(); await until(() => $('.settings-nav-item')); all('.settings-nav-item').find((b) => b.textContent.trim().startsWith(name)).click(); await wait(100) }`
    const rubric = await page<{ error?: string; name?: string; kept?: boolean }>(`${openRubrics}
      await settings('Judge rubrics'); await until(() => $('.rubric-new')); $('.rubric-new').click(); await until(() => $('.rubric-dialog'))
      put($('.rubric-dialog .field input'), 'Lamplight rubric'); put($('.criterion-head input'), 'Light'); const kept = await onDisk('Lamplight rubric')
      $('.rubric-save').click(); await until(error, 2000); const out = { error: error()?.textContent, name: $('.rubric-dialog .field input')?.value, kept }; await dismiss(); return out`)
    check('kept: a rubric that can’t be saved says so and stays open with your words', rubric.error === REFUSED && rubric.name === 'Lamplight rubric', rubric)
    back()
    const begun = await page<{ broke?: string } | undefined>(`${openRubrics}
      await window.twilight.savePersona({ id: '', name: 'Lamp editor', description: '', systemPrompt: 'Be kind.', providerId: null, modelId: null, choiceCards: false })
      await settings('Personas and prompts'); await until(() => button('New persona')); button('New persona').click(); await until(() => $('[data-editing="persona"] textarea')); put($('[data-editing="persona"] textarea'), 'A patient lamplighter.')
      await wait(50); button('New prompt').click(); await until(() => $('[data-editing="prompt"] textarea')); put($('[data-editing="prompt"] textarea'), 'Count them twice.'); await onDisk('Count them twice.')`)
    const begunCast = await page<{ broke?: string } | undefined>(`${TO_CODE}; await until(() => $('.code-kind')); button('Story mode', $('.code-kind')).click(); await until(() => row('Lamp tale')); row('Lamp tale').click(); await until(() => $('.story-view') && $('.chat-title')?.textContent === 'Lamp tale')
      all('.story-finish').find((b) => b.textContent.trim().startsWith('Characters')).click(); await until(() => $('.story-modes input')); all('.story-modes input')[1].click()
      await until(() => button('Add a character')); button('Add a character').click(); await until(() => $('.story-member textarea')); put($('.story-member textarea'), 'That the ferry is late.')
      put($('.cast-acting textarea'), 'Speak like lamplighters.'); await onDisk('Speak like lamplighters.')`)
    await reload()
    const panels = await page<Record<string, string | undefined>>(`${openRubrics}; const out = {}
      await settings('Judge rubrics'); await until(() => $('.rubric-new')); $('.rubric-new').click(); await until(() => $('.rubric-dialog')); out.rubric = $('.rubric-dialog .field input').value; button('Cancel', $('.rubric-dialog')).click(); await wait(50)
      $('.rubric-new').click(); await until(() => $('.rubric-dialog')); out.dropped = $('.rubric-dialog .field input').value; button('Cancel', $('.rubric-dialog')).click(); await wait(50)
      await settings('Personas and prompts'); await until(() => button('New persona')); button('New persona').click(); await until(() => $('[data-editing="persona"] textarea')); out.persona = $('[data-editing="persona"] textarea').value; button('Cancel', $('[data-editing="persona"]')).click(); await wait(50)
      button('New prompt').click(); await until(() => $('[data-editing="prompt"] textarea')); out.prompt = $('[data-editing="prompt"] textarea').value; button('Cancel', $('[data-editing="prompt"]')).click(); await wait(50)
      ${TO_CODE}; await until(() => $('.code-kind')); button('Story mode', $('.code-kind')).click(); await until(() => row('Lamp tale')); row('Lamp tale').click(); await until(() => $('.story-view') && $('.chat-title')?.textContent === 'Lamp tale')
      all('.story-finish').find((b) => b.textContent.trim().startsWith('Characters')).click(); await until(() => button('Add a character')); button('Add a character').click(); await until(() => $('.story-member textarea'))
      out.member = $('.story-member textarea').value; out.acting = $('.cast-acting textarea').value; return out`)
    check('kept: what was begun in the rubric, persona, prompt and character panels is there after a restart, and Cancel drops it',
      panels.rubric === 'Lamplight rubric' && panels.dropped === '' && panels.persona === 'A patient lamplighter.' && panels.prompt === 'Count them twice.' && panels.member === 'That the ferry is late.' && panels.acting === 'Speak like lamplighters.', { panels, begun, begunCast })

    const cast = (): { house?: string; members: string[] } => {
      const { house, members } = castOf(code.openSession(tale).story!.settings)
      return { house, members: members.map((m) => `${m.name}: ${m.unknown}`) }
    }
    const kept = await page<{ words?: string; empty?: string; reset?: string }>(`const out = {}
      put($('.story-member input.tw-input'), 'Ferryman'); await wait(50); $('.story-member').requestSubmit(); await until(() => all('.story-members .story-place-name b').some((b) => b.textContent === 'Ferryman'))
      await until(() => !localStorage.getItem('twilight.typed.panels')?.includes('ferry is late')); button('Add a character').click(); await until(() => $('.story-member textarea')); out.empty = $('.story-member textarea').value
      button('Save', $('.cast-acting')).click(); await until(() => $('.cast-acting summary').textContent.includes('your own words')); out.words = $('.cast-acting textarea').value; return out`)
    const said = cast()
    const reset = await page<string>(`button('Reset', $('.cast-acting')).click(); await until(() => !$('.cast-acting summary').textContent.includes('your own words')); await wait(50); return $('.cast-acting textarea').value`)
    check('kept: a character and how characters act are saved from what was kept, and Reset puts Tasogare’s words back',
      said.members.join() === 'Ferryman: That the ferry is late.' && said.house === 'Speak like lamplighters.' && kept.words === said.house && kept.empty === '' && reset === CAST_ACTING && cast().house === undefined, { kept, said, reset: String(reset).slice(0, 80) })

    // ——— A reply's end ———
    const long = chat.create().id
    let parent = db.getConversation(long).root_id
    for (let i = 0; i < 12; i++)
      for (const role of ['user', 'assistant'] as const) {
        const words = 'The keeper wrote the hour in the log. '.repeat(role === 'user' ? 1 : 12)
        parent = db.insertNode({ id: randomUUID(), conversation_id: long, parent_id: parent, role, text: words, content: JSON.stringify([{ type: 'text', text: words }]), thinking: null, model: role === 'user' ? null : 'mock-a', provider_id: role === 'user' ? null : 'mock', usage: null, status: 'done', error: null }).id
      }
    db.updateConversation(long, { started: 1, title: 'Long lamps' })
    await reload()
    const end = await page<{ away: number; replies: number }>(`
      ${TO_CHAT}; await until(() => row('Long lamps')); row('Long lamps').click(); await shown('Long lamps'); await until(() => all('.thread [data-node]').length === 24); await wait(300)
      put(chatBox(), 'How many lamps?'); await wait(50); $('.composer-wrap .tw-send').click()
      await until(() => all('.thread [data-node]').length === 26 && all('.tw-msg-ai').at(-1).querySelector('.msg-foot button'), 15000); await wait(400)
      const box = $('.thread-scroll'); return { away: Math.round(box.scrollHeight - box.scrollTop - box.clientHeight), replies: all('.tw-msg-ai').length }`)
    check('kept: at a reply’s end its buttons are in view, when you were at the end', end.away <= 2, end)
  } finally {
    back()
    await js(`localStorage.removeItem('twilight.startWith'); localStorage.removeItem('twilight.chatsOpenLast')`)
    for (const id of [slow, quick, tale]) await code.deleteSessionForever(id)
    await reload()
  }
}
