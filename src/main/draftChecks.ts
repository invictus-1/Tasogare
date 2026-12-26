import { app, BrowserWindow } from 'electron'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { CodeEntry } from '@shared/code'
import * as chat from './chat'
import * as code from './code/agent'
import * as db from './db'
import { HELP, later, REFUSED, standIns } from './keptChecks'
import type { StoryCheckTools } from './storyChecks'
import { TO_CHAT, TO_CODE } from './testNav'

// Every chat keeps its own draft, section 73 (after "kept", so TWILIGHT_E2E_ONLY=start runs it): the
// words and files in the message box stay with their chat until they are sent or removed, whatever
// comes late, and nothing written in one box turns up in another.

const MORE = `
  const files = () => all('.composer-wrap .attach-chip').map((c) => c.textContent.replace(', ', ''))
  const has = (name) => files().some((f) => f.includes(name))
  const drop = (name, words) => { const d = new DataTransfer(); d.items.add(new File([words], name, { type: 'text/plain' })); $('.composer-wrap .tw-composer').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: d })) }
  const go = async (title) => { row(title).click(); if (!(await shown(title))) throw new Error('not opened: ' + title); await until(chatBox) }
  const press = (el, key) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  const typeIn = (el, words) => { el.focus(); document.execCommand('insertText', false, words) }
  const box = () => ({ text: chatBox()?.value, files: files().map((f) => f.replace(/~.*/, '')) })`

interface Box {
  text?: string
  files: string[]
}

export async function draftChecks({ check, js, reload, outDir }: StoryCheckTools): Promise<void> {
  const { stand, back } = standIns()
  const page = <T>(body: string): Promise<T> => js<T>(`(async () => { ${HELP}${MORE}\ntry { ${body} } catch (e) { return { broke: String(e?.stack ?? e).slice(0, 400) } } })()`)
  const talk = async (title: string): Promise<string> => {
    const { id } = chat.create()
    await js(`window.twilight.send(${JSON.stringify(id)}, 'How many lamps?')`)
    for (const end = Date.now() + 15_000; Date.now() < end && chat.view(id).path.at(-1)?.status !== 'done'; ) await later(20, null)
    db.updateConversation(id, { title, started: 1 })
    return id
  }
  const copies = (id: string): string[] => {
    const folder = join(app.getPath('userData'), 'code-files', `chat_${id}`, 'draft')
    return existsSync(folder) ? readdirSync(folder) : []
  }
  const settled = async (test: () => boolean): Promise<boolean> => {
    for (const end = Date.now() + 5000; Date.now() < end && !test(); ) await later(20, null)
    return test()
  }

  await js(`localStorage.setItem('twilight.startWith', 'chat'); localStorage.setItem('twilight.chatsOpenLast', '1')`)
  const north = await talk('North pier')
  const south = await talk('South pier')
  const said: CodeEntry[] = [{ kind: 'user', text: 'Count the lamps.', checkpoint: { messages: 0, snapshots: 0, entries: 0 } }, { kind: 'assistant', text: 'Nine.' }]
  const session = async (folder: string, title: string, story: boolean): Promise<string> => {
    const dir = join(outDir, folder)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'notes.md'), 'Nine lamps on the bridge.\n')
    const made = (await code.newSession(null, dir, story))!
    code.showcaseSession(made.id, { title, tasks: [], entries: said })
    return made.id
  }
  const sessions = [await session('draft-one', 'Pier one', false), await session('draft-two', 'Pier two', false), await session('draft-tale', 'Pier tale', true)]
  const binned: string[] = []

  try {
    // ——— What an earlier Tasogare kept: one box for all chats ———
    await js(`localStorage.setItem('twilight.draft', 'From the one old box')`)
    await reload()
    const old = await page<{ first: Box; second: Box; left: string | null }>(`${TO_CHAT}; await until(() => row('South pier') && chatBox())
      await go('South pier'); await until(() => chatBox().value); const first = box(); await go('North pier'); const second = box()
      await until(() => localStorage.getItem('twilight.draft') === null); const left = localStorage.getItem('twilight.draft'); await go('South pier'); put(chatBox(), ''); return { first, second, left }`)
    check('drafts: words from the box all chats shared go to the first chat you open, and only there', old.first?.text === 'From the one old box' && old.second?.text === '' && old.left === null, old)

    // The last chat opens slowly, and you type into the box that is already there.
    stand('openConversation', (before) => async (...a) => {
      await later(3000, null)
      return before(...a)
    })
    // Not the usual reload, which waits until all is there.
    const { webContents } = BrowserWindow.getAllWindows()[0]
    const loaded = new Promise<void>((r) => void webContents.once('did-finish-load', () => r()))
    webContents.reload()
    await loaded
    const early = await page<{ open?: string; box: Box; stored: string | null }>(`await until(chatBox); const open = $('.tw-conv[aria-current]')?.textContent; put(chatBox(), 'Typed at once'); await until(() => $('.tw-conv[aria-current="true"]'), 8000); await until(() => chatBox()?.value, 1000)
      const now = box(); put(chatBox(), ''); await until(() => !localStorage.getItem('twilight.chatDrafts')); return { open, box: now, stored: localStorage.getItem('twilight.chatDrafts') }`)
    check('drafts: words typed while the last chat still opens stay in the box', !early.open && early.box?.text === 'Typed at once' && !early.stored, early)
    back()

    // ——— Each chat has its own ———
    const two = await page<{ there: Box; here: Box; undone: Box; back: Box }>(`
      await go('North pier'); typeIn(chatBox(), 'For the north'); drop('north.txt', 'Tide at nine.'); await until(() => has('north.txt'))
      await go('South pier'); const there = box(); typeIn(chatBox(), 'For the south'); const here = box()
      document.execCommand('undo'); document.execCommand('undo'); document.execCommand('undo'); const undone = box(); put(chatBox(), 'For the south'); await go('North pier'); return { there, here, undone, back: box() }`)
    check('drafts: another chat’s box is its own, without the words or files of the one you left', two.there?.text === '' && two.there.files.length === 0 && two.here.text === 'For the south', two)
    check('drafts: words and files are there when you come back to their chat', two.back?.text === 'For the north' && two.back.files.join() === 'north.txt', two)
    check('drafts: Ctrl+Z in one chat’s box never brings back or changes another’s words', two.undone?.text === '' && two.back?.text === 'For the north', two)

    const sent = await page<{ box: Box }>(`await go('South pier'); $('.composer-wrap .tw-send').click(); await until(() => all('.msg-user-row').length === 2); await until(() => !$('[aria-label="Stop (Esc)"]'), 15000); return { box: box() }`)
    const asked = chat.view(south).path.filter((n) => n.role === 'user').at(-1)
    check('drafts: only what stands in the box of this chat is sent', sent.box?.text === '' && asked?.text === 'For the south' && !asked.attachments?.length, { sent, asked })

    await settled(() => copies(north).length === 1)
    await page(`await onDisk('For the north'); await onDisk('north.txt')`)
    // The files come slowly, and you write and attach on meanwhile.
    stand('codeFiles', (before) => async (...a) => {
      await later(700, null)
      return before(...a)
    })
    await reload()
    const slow = await page<{ first: Box; end: Box; other: Box }>(`${TO_CHAT}; await until(() => row('North pier')); await go('North pier'); const first = box()
      put(chatBox(), 'For the north, and more'); drop('gull.txt', 'Gulls at dawn.'); await until(() => has('gull.txt')); await go('South pier'); await onDisk('gull.txt'); const other = box()
      await go('North pier'); await until(() => files().length === 2); return { first, end: box(), other }`)
    check('drafts: a chat’s words are in its box again after a restart', slow.first?.text === 'For the north', slow)
    check('drafts: files that come late join what you’ve written since, in their own chat only', slow.end?.text === 'For the north, and more' && slow.end.files.join() === 'north.txt,gull.txt' && slow.other?.text === '' && slow.other.files.length === 0, slow)
    back()

    const off = await page<{ box: Box }>(`all('.composer-wrap .attach-remove')[1].click(); await until(() => files().length === 1); return { box: box() }`)
    const one = await settled(() => copies(north).length === 1)
    await reload()
    const kept = await page<{ box: Box }>(`${TO_CHAT}; await until(() => row('North pier')); await go('North pier'); await until(() => files().length); return { box: box() }`)
    check('drafts: a file you take off stays off, and its copy goes', off.box?.files.join() === 'north.txt' && one && kept.box?.files.join() === 'north.txt', { off, kept, copies: copies(north) })
    await page(`$('.composer-wrap .tw-send').click(); await until(() => all('.msg-user-row').length === 2); await until(() => !$('[aria-label="Stop (Esc)"]'), 15000)`)
    const north2 = chat.view(north).path.filter((n) => n.role === 'user').at(-1)
    const cleared = await settled(() => copies(north).length === 0)
    const empty = await page<{ box: Box; stored: string | null }>(`await until(() => !(localStorage.getItem('twilight.chatDrafts') ?? '').includes('For the north')); return { box: box(), stored: localStorage.getItem('twilight.chatDrafts') }`)
    check('drafts: sent after a restart, the file goes along whole, and nothing of it is left waiting', north2?.text === 'For the north, and more' && north2.attachments?.[0]?.name === 'north.txt' && north2.attachments[0].chars === 13 && cleared && empty.box?.text === '' && !empty.box.files.length && !empty.stored?.includes('north.txt'), { north2, cleared, empty })

    // ——— What comes late goes to its own chat ———
    stand('send', () => async () => {
      await later(500, null)
      throw new Error(REFUSED)
    })
    const refused = await page<{ here: Box; there: Box }>(`
      put(chatBox(), 'Refused in the north'); drop('buoy.txt', 'Red.'); await until(() => has('buoy.txt')); $('.composer-wrap .tw-send').click(); await go('South pier'); put(chatBox(), 'Quietly in the south')
      await until(error); await dismiss(); await onDisk('Refused in the north'); const here = box(); await go('North pier'); await until(() => files().length); const there = box(); put(chatBox(), ''); $('.composer-wrap .attach-remove').click(); await until(() => !files().length); return { here, there }`)
    check('drafts: a refused message goes back to its own chat, files too, not to the one you’re in', refused.here?.text === 'Quietly in the south' && !refused.here.files.length && refused.there?.text === 'Refused in the north' && refused.there.files.join() === 'buoy.txt', refused)
    back()

    stand('voiceState', (before) => async (...a) => ({ ...((await before(...a)) as object), whisper: { version: 'x' }, model: 'x' }))
    stand('transcribe', () => () => later(700, 'spoken words'))
    const spoken = await page<{ here: Box; there: Box }>(`
      await until(() => $('.dictate')); const media = navigator.mediaDevices, ask = media.getUserMedia, tap = AudioContext.prototype.createScriptProcessor
      AudioContext.prototype.createScriptProcessor = function () { return this.createGain() }
      media.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream
      try {
        put(chatBox(), 'North:'); $('.dictate').click(); await until(() => $('.dictate.is-recording')); $('.dictate').click(); await until(() => $('.dictate.is-working'))
        await go('South pier'); await until(() => $('.dictate.is-idle')); const here = box(); await go('North pier'); const there = box(); put(chatBox(), ''); return { here, there }
      } finally { media.getUserMedia = ask; AudioContext.prototype.createScriptProcessor = tap; await dismiss() }`)
    check('drafts: dictated words go to the chat they were spoken in', spoken.here?.text === 'Quietly in the south' && spoken.there?.text === 'North: spoken words', spoken)
    back()

    // ——— Deleting ———
    const undone = await page<{ box: Box; other: Box }>(`
      await go('South pier'); drop('shell.txt', 'White.'); await until(() => has('shell.txt')); await onDisk('shell.txt'); await noUndo()
      row('South pier').querySelector('[aria-label^="Move "]').click(); await until(() => undo() && $('.chat-title')?.textContent !== 'South pier'); const other = box()
      button('Undo', undo()).click(); await until(() => row('South pier')); await shown('South pier'); await until(() => files().length); return { box: box(), other }`)
    check('drafts: a chat back from the trash has its words and files, and no other got them', undone.box?.text === 'Quietly in the south' && undone.box.files.join() === 'shell.txt' && undone.other?.text === '' && !undone.other.files.length, undone)
    const had = copies(south).length
    const gone = await page<{ stored: string | null }>(`
      row('South pier').querySelector('[aria-label^="Move "]').click(); await until(() => $('.trash .folder-head')); if (!$('.trash-row')) $('.trash .folder-head').click()
      const mine = () => all('.trash-row').find((r) => r.textContent.includes('South pier')); await until(mine); mine().querySelector('.danger-text').click(); await until(() => !mine())
      await until(() => !(localStorage.getItem('twilight.chatDrafts') ?? '').includes('${south}')); await noUndo(); return { stored: localStorage.getItem('twilight.chatDrafts') }`)
    check('drafts: a chat deleted for good takes its words and its files’ copies along', had === 1 && !gone.stored?.includes(south) && (await settled(() => !existsSync(join(app.getPath('userData'), 'code-files', `chat_${south}`)))), { had, gone })

    // ——— A chat that isn't made yet ———
    for (const { id } of db.listConversations()) {
      db.trashConversation(id)
      binned.push(id)
    }
    await reload()
    await page(`${TO_CHAT}; await until(() => chatBox() && !$('.tw-conv[aria-current]')); put(chatBox(), 'Before there was a chat'); drop('new.txt', 'New.'); await until(() => has('new.txt')); await onDisk('new.txt'); await onDisk('Before there was a chat')`)
    db.restoreConversation(north)
    db.updateConversation(north, { title: 'North pier' })
    await reload()
    const fresh = await page<{ north: Box; made: Box; again: Box }>(`
      ${TO_CHAT}; await until(() => row('North pier')); await go('North pier'); const north = box()
      $('.sidebar-head [aria-label="New chat (Ctrl+N)"]').click(); await until(() => $('.chat-title')?.textContent === 'New chat'); await until(() => files().length); const made = box()
      await go('North pier'); $('.sidebar-head [aria-label="New chat (Ctrl+N)"]').click(); await until(() => $('.chat-title')?.textContent === 'New chat'); const again = box(); return { north, made, again }`)
    check('drafts: what you began with no chat open waits for the next new chat, files too', fresh.north?.text === '' && !fresh.north.files.length && fresh.made?.text === 'Before there was a chat' && fresh.made.files.join() === 'new.txt', fresh)
    check('drafts: and only for that one', fresh.again?.text === '' && !fresh.again.files.length, fresh)

    for (const { id } of db.listConversations()) {
      db.trashConversation(id)
      binned.push(id)
    }
    await reload()
    stand('send', () => async () => {
      await later(300, null)
      throw new Error(REFUSED)
    })
    const first = await page<{ box: Box; stored: string | null }>(`
      ${TO_CHAT}; await until(() => chatBox() && !$('.tw-conv[aria-current]')); put(chatBox(), 'The very first'); await until(() => !$('.composer-wrap .tw-send').disabled); $('.composer-wrap .tw-send').click()
      await until(() => $('.tw-conv[aria-current]')); put(chatBox(), 'And more'); await until(error); await dismiss(); await onDisk('The very first'); const now = box(); return { box: now, stored: localStorage.getItem('twilight.chatDrafts') }`)
    check('drafts: a first message that’s refused is in the chat it made', first.box?.text === 'The very first\n\nAnd more' && !!first.stored && !first.stored.includes('chat_new'), first)
    back()
    for (const id of binned.splice(0)) db.restoreConversation(id)
    await reload()

    // A new chat takes a moment, and you type on at once.
    stand('createConversation', (before) => async (...a) => {
      await later(600, null)
      return before(...a)
    })
    const quick = await page<{ made: Box; left: Box }>(`
      ${TO_CHAT}; await until(() => row('North pier')); await go('North pier'); put(chatBox(), 'Stays here'); $('.sidebar-head [aria-label="New chat (Ctrl+N)"]').click(); await wait(50); put(chatBox(), 'Stays here, goes there')
      await until(() => $('.chat-title')?.textContent === 'New chat'); const made = box(); put(chatBox(), ''); await go('North pier'); const left = box(); put(chatBox(), ''); return { made, left }`)
    check('drafts: words typed while a new chat is being made go into it, and the rest stays', quick.made?.text === ', goes there' && quick.left?.text === 'Stays here', quick)
    back()

    // ——— Esc closes and keeps, Cancel drops ———
    const change = await page<{ closed: boolean; again?: string; dropped?: string }>(`
      ${TO_CHAT}; await until(() => row('North pier')); await go('North pier'); await until(() => $('.msg-user-row')); await noUndo()
      const open = async () => { all('.msg-user-row').at(-1).querySelector('[aria-label="Edit"]').click(); await until(() => $('.edit-box textarea')); return $('.edit-box textarea').value }
      await open(); put($('.edit-box textarea'), 'Changed by the north'); press($('.edit-box textarea'), 'Escape'); await until(() => !$('.edit-box')); const closed = !$('.edit-box'); await noUndo()
      const again = await open(); button('Cancel', $('.edit-box')).click(); await until(() => !$('.edit-box')); const dropped = await open(); button('Cancel', $('.edit-box')).click(); return { closed, again, dropped }`)
    check('drafts: Esc closes a changed message and keeps it for the next Edit, Cancel drops it', change.closed && change.again === 'Changed by the north' && change.dropped === 'For the north, and more', change)

    const drafts = await page<{ again?: string; other?: string }>(`
      const open = async () => { all('.multiverse-open').at(-1).click(); await until(() => $('.multiverse-setup')); if (!$('.multiverse-each').checked) $('.multiverse-each').click(); await until(() => $('.multiverse-prompt textarea')); return all('.multiverse-prompt textarea').map((t) => t.value) }
      await open(); put($('.multiverse-prompt textarea'), 'Ask it as a gull'); press(document.body, 'Escape'); if (!(await until(() => !$('.multiverse-panel'), 1000))) $('.multiverse-backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await until(() => !$('.multiverse-panel'))
      const [again, other] = await open(); put($('.multiverse-prompt textarea'), other); $('.multiverse-backdrop').dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return { again, other }`)
    check('drafts: a message written for one of several drafts is there when the panel opens again', drafts.again === 'Ask it as a gull' && drafts.other === 'For the north, and more', drafts)

    // ——— The Judge ———
    const passage = `$('.judge-passages textarea')`
    const judge = await page<{ again?: string; dropped?: string; battle?: string; none?: string; both?: string }>(`
      await rail('judge'); const home = async () => { $('.judge-home-item').click(); await until(() => $('.judge-new-battle')); await noUndo() }
      const compare = async () => { $('[aria-label^="New document"]').click(); await until(() => ${passage}); return ${passage}.value }
      const fight = async () => { $('.judge-new-battle').click(); await until(() => $('.battle-prompt')); return $('.battle-prompt').value }
      await home(); await compare(); put(${passage}, 'Nine lamps at the pier.'); await home(); await fight(); put($('.battle-prompt'), 'Write the pier.'); await home()
      const again = await compare(); const battle = (await home(), await fight()); await home(); await compare(); button('Cancel', $('.judge-form')).click(); await until(() => $('.judge-new-battle')); await noUndo(); const dropped = await compare()
      await home(); const both = await fight(); button('Cancel', $('.battle-form')).click(); await until(() => $('.judge-new-battle')); await noUndo(); const none = await fight(); button('Cancel', $('.battle-form')).click(); return { again, dropped, battle, none, both }`)
    check('drafts: a comparison and a battle you leave are there with the next new one', judge.again === 'Nine lamps at the pier.' && judge.battle === 'Write the pier.' && judge.both === 'Write the pier.', judge)
    check('drafts: Cancel drops them', judge.dropped === '' && judge.none === '', judge)
    await page(`await noUndo(); await until(() => $('.judge-new-battle')); $('[aria-label^="New document"]').click(); await until(() => ${passage}); put(${passage}, 'Left at the pier.'); $('.judge-home-item').click(); await until(() => $('.judge-new-battle')); $('.judge-new-battle').click(); await until(() => $('.battle-prompt')); put($('.battle-prompt'), 'Left to fight.'); await onDisk('Left to fight.')`)
    await reload()
    const restarted = await page<{ first?: string; battle?: string }>(`await rail('judge'); await until(() => $('.battle-prompt')); const battle = $('.battle-prompt')?.value; if (battle !== undefined) button('Cancel', $('.battle-form')).click(); await until(() => $('.judge-new-battle')); await noUndo()
      $('[aria-label^="New document"]').click(); await until(() => ${passage}); const first = ${passage}.value; button('Cancel', $('.judge-form')).click(); await noUndo(); return { first, battle }`)
    check('drafts: both are there after a restart, the open one still open', restarted.first === 'Left at the pier.' && restarted.battle === 'Left to fight.', restarted)

    // ——— Code and Story mode ———
    // A session clicked while the tab is still loading its lists: the click counts, not the one it opens by itself.
    await js(`localStorage.setItem('twilight.storyMode', '0')`)
    await reload()
    let lists = 0
    stand('listCodeTrash', (before) => async (...a) => {
      if (lists++) await later(800, null)
      return before(...a)
    })
    stand('openCodeSession', (before) => async (...a) => {
      await later(1500, null)
      return before(...a)
    })
    const clicked = await page<{ title?: string }>(`${TO_CODE}; await until(() => row('Pier one')); row('Pier one').click(); await shown('Pier one'); return { title: $('.chat-title')?.textContent }`)
    check('drafts: a session clicked while the tab still loads is the one that opens', clicked.title === 'Pier one' && lists > 1, { clicked, lists })
    back()
    const coding = await page<{ there?: string; undone?: string; back?: string; focus: boolean }>(`
      ${TO_CODE}; await until(() => $('.code-kind') && $('.chat-title')?.textContent.startsWith('Pier ')); button('Code', $('.code-kind')).click(); await until(() => row('Pier one') && $('.chat-title')?.textContent.startsWith('Pier ') && codeBox()); row('Pier one').click(); if (!(await shown('Pier one'))) throw new Error('not opened'); await until(codeBox); typeIn(codeBox(), 'For pier one')
      row('Pier two').click(); await shown('Pier two'); const focus = document.activeElement === codeBox(); const there = codeBox().value; codeBox().focus(); document.execCommand('undo'); document.execCommand('undo'); const undone = codeBox().value
      row('Pier one').click(); await shown('Pier one'); const back = codeBox().value; put(codeBox(), ''); return { there, undone, back, focus }`)
    check('drafts: Ctrl+Z in one session’s box leaves the others alone', coding.there === '' && coding.undone === '' && coding.back === 'For pier one' && coding.focus, coding)
    const tale = await page<{ closed: boolean; again?: string; dropped?: string }>(`
      button('Story mode', $('.code-kind')).click(); await until(() => row('Pier tale')); row('Pier tale').click(); await shown('Pier tale'); await until(() => $('.story-user-row [aria-label="Edit"]')); await noUndo()
      const open = async () => { $('.story-user-row [aria-label="Edit"]').click(); await until(() => $('.edit-box textarea')); return $('.edit-box textarea').value }
      await open(); put($('.edit-box textarea'), 'Count them slowly.'); press($('.edit-box textarea'), 'Escape'); await until(() => !$('.edit-box')); const closed = !$('.edit-box'); await noUndo()
      const again = await open(); button('Cancel', $('.edit-box')).click(); await until(() => !$('.edit-box')); const dropped = await open(); button('Cancel', $('.edit-box')).click(); return { closed, again, dropped }`)
    check('drafts: Esc keeps a changed message in Story mode too, Cancel drops it', tale.closed && tale.again === 'Count them slowly.' && tale.dropped === 'Count the lamps.', tale)
    const idea = await page<{ again?: string }>(`
      const open = async () => { $('.story-agents-button').click(); await until(() => $('#agent-brief')); return $('#agent-brief').value }
      await open(); put($('#agent-brief'), 'Watch the ferry.'); $('.story-agents-button').click(); await until(() => !$('#agent-brief')); const again = await open(); put($('#agent-brief'), ''); $('.story-agents-button').click(); return { again }`)
    check('drafts: an idea for a story’s agent is there when its panel opens again', idea.again === 'Watch the ferry.', idea)
  } finally {
    back()
    for (const id of binned) db.restoreConversation(id)
    await js(`localStorage.removeItem('twilight.startWith'); localStorage.removeItem('twilight.chatsOpenLast')`)
    for (const id of sessions) await code.deleteSessionForever(id)
    await reload()
  }
}
