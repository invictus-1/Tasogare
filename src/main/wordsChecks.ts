import type { WebContents } from 'electron'
import child from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import { Socket, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { libraryBlock } from '@shared/docLibrary'
import { step } from '@shared/stepWords'
import { again, choiceOf, counted, key, LANGS, langOf, number, speak, t, tn, type Lang } from '@shared/words'
import { arcNote } from './code/storyArcs'
import { castNote } from './code/storyCast'
import { buildPrompt, permissionsText } from './code/storyFolder'
import { continueNote, openNote } from './code/storyOpen'
import { reviewNote } from './code/storyReview'
import { enginePrompt, projectNotes, systemPrompt } from './code/prompt'
import { kvSet } from './db'
import { languageSetting, MARK, marked, offered, resolve, setLanguage, use } from './language'
import type { StoryCheckTools } from './storyChecks'
import { workspaceSystemPrompt } from './workspaces'

// The languages (TWILIGHT_E2E_ONLY=words runs these alone). Every other check speaks English, whatever
// this PC does.

/**
 * With TWILIGHT_LANG=marked, every text made for a person ends in a mark. What this process sends to a
 * server or to a program it started is looked through for it, and what has one goes into leaks.log: a
 * model would have got a text in the chosen language, and lost its cache when that is changed.
 */
export function watchModels(outDir: string): void {
  const file = join(outDir, 'leaks.log')
  const bytes = Buffer.from(MARK)
  const seen = new Set<string>()
  const look = (what: Buffer, how: string): void => {
    for (let at = what.indexOf(bytes); at >= 0; at = what.indexOf(bytes, at + 1)) {
      const said = what.subarray(Math.max(0, at - 160), at + 2).toString('utf8').replace(/\s+/g, ' ')
      if (!seen.has(said)) appendFileSync(file, `${how}  ${said}\n`)
      seen.add(said)
    }
  }
  // A last piece can come with end(), which doesn't go through write().
  for (const way of ['write', 'end'] as const) {
    const real = Socket.prototype[way] as (...all: unknown[]) => unknown
    Object.assign(Socket.prototype, {
      [way](this: Socket, chunk: unknown, ...rest: unknown[]) {
        if (typeof chunk === 'string' || chunk instanceof Uint8Array) look(Buffer.from(chunk as string), 'sent')
        return real.call(this, chunk, ...rest)
      }
    })
  }
  const spawn = child.spawn
  child.spawn = ((command: string, args?: unknown, ...rest: unknown[]) => {
    if (Array.isArray(args)) look(Buffer.from(args.join(' ')), 'started')
    return (spawn as (...all: unknown[]) => unknown)(command, args, ...rest)
  }) as typeof spawn
  syncBuiltinESMExports()
}

/**
 * The checks look for buttons by their English names, so in a marked run the page hands its words out without
 * the mark. Otherwise the first name that isn't found ends the group, and nothing after it is watched.
 */
export async function readPlain(page: WebContents): Promise<void> {
  const script = `(() => {
    if (window.__plain) return
    window.__plain = true
    const plain = (v) => (typeof v === 'string' ? v.replaceAll('${MARK}', '') : v)
    for (const [of, name] of [[Node.prototype, 'textContent'], [HTMLElement.prototype, 'innerText']]) {
      const real = Object.getOwnPropertyDescriptor(of, name)
      Object.defineProperty(of, name, { ...real, get() { return plain(real.get.call(this)) } })
    }
    const attribute = Element.prototype.getAttribute
    Element.prototype.getAttribute = function (name) { return plain(attribute.call(this, name)) }
    const either = (q) => String(q).replace(/\\[(aria-label|title|placeholder|alt)=("|')(.*?)\\2\\]/g, (_, name, quote, text) => ':is([' + name + '=' + quote + text + quote + '],[' + name + '=' + quote + text + '${MARK}' + quote + '])')
    for (const of of [Element.prototype, Document.prototype, DocumentFragment.prototype]) for (const name of ['querySelector', 'querySelectorAll', 'closest', 'matches']) {
      const real = of[name]
      if (real) of[name] = function (q) { return real.call(this, either(q)) }
    }
  })()`
  page.on('dom-ready', () => void page.executeJavaScript(script).catch(() => {}))
  await page.executeJavaScript(script)
}

export async function wordsChecks({ check, js, shot, reload, outDir }: StoryCheckTools): Promise<void> {
  const tags = { 'de-AT': 'de', 'zh-TW': 'zh', 'pt-BR': 'en', 'es-419': 'es', ru: 'ru', 'ja-JP': 'ja', 'KO-kr': 'ko', '': 'en' }
  const found = Object.fromEntries(Object.keys(tags).map((tag) => [tag, langOf(tag)]))
  check("words: Windows' language is found from its tag, and one Tasogare doesn't have is English", JSON.stringify(found) === JSON.stringify(tags) && langOf(undefined) === 'en', found)
  const all = LANGS.map((l) => l.id)
  check(
    "words: the chosen language counts before Windows' own, a damaged choice is Windows', and one that isn't in the build is English",
    choiceOf('ja') === 'ja' && ['xx', 3, null, undefined, {}].every((v) => choiceOf(v) === 'system') && resolve('system', 'de-DE', all) === 'de' && resolve('ja', 'de-DE', all) === 'ja' && resolve('ja', 'de-DE', ['en', 'de']) === 'en'
  )

  try {
    speak('ru', { '{n} chats': ['{n} чат', '{n} чата', '{n} чатов'], 'Hello {name}, {n}': 'Привет, {name}: {n}', 'Edit {path}': 'Правка: {path}' })
    const ru = [1, 2, 5, 11, 12, 21, 22, 25, 111, 1.5].map((n) => tn('{n} chats', n, { one: '{n} chat' }).split(' ').at(-1))
    check('words: Russian counts with its three forms', ru.join() === 'чат,чата,чатов,чатов,чатов,чат,чата,чатов,чатов,чата', ru)
    const odd = [t('Hello {name}, {n}', { name: '{n}', n: 1234 }), t('constructor'), t('Open||a verb'), again('Edit a/b.md', [key('Edit {path}')]), again('3 chats', [counted('{n} chats', { one: '{n} chat' })]), step('Helper · Edit x.md')]
    check('words: what is put into a place is left as it is, and a text without a translation stays English without its hint', odd[0].startsWith('Привет, {n}: 1') && odd.slice(1).join('|') === 'constructor|Open|Правка: a/b.md|3 чата|Helper · Правка: x.md', odd)
    speak('en')
    check('words: English counts and writes numbers as before', [0, 1, 2].map((n) => tn('{n} chats', n, { one: '{n} chat' })).join() === '0 chats,1 chat,2 chats' && number(1234567) === '1,234,567' && step('Read notes.md') === 'Read notes.md')

    // What a model reads doesn't change with the language: byte for byte, or every chat pays for its cache again.
    const folder = join(outDir, 'words-story')
    for (const [name, text] of Object.entries({ 'CLAUDE.md': '# Rules\nWrite in the past tense.\n', 'canon/world.md': '# World\nNine lamps on the bridge.\n', 'state/now.md': '# Now\nIt rains.\n', 'chapters/01.md': '# One\nThe lamps were lit.\n' })) {
      mkdirSync(join(folder, name, '..'), { recursive: true })
      writeFileSync(join(folder, name), text)
    }
    const prompts = (): Record<string, string> => ({
      code: systemPrompt(folder, { file: 'CLAUDE.md', text: 'Be brief.' }),
      engine: enginePrompt(folder, { file: 'CLAUDE.md', text: 'Be brief.' }, ['More.']),
      notes: projectNotes('CLAUDE.md', 'Be brief.'),
      story: buildPrompt(folder).system,
      permissions: permissionsText(folder),
      arc: arcNote(folder),
      cast: castNote(folder),
      review: reviewNote(folder),
      open: openNote(folder),
      next: continueNote(folder),
      library: libraryBlock([{ id: 1, source: 'notes/a.md', section: 'Lamps', line: 3, text: 'Nine of them.' }] as Parameters<typeof libraryBlock>[0], true),
      workspace: workspaceSystemPrompt({ id: 'w', name: 'Lamps', description: 'A bridge.', includeContext: true, systemPrompt: 'Be brief.' } as unknown as Parameters<typeof workspaceSystemPrompt>[0])
    })
    const english = prompts()
    const other: string[] = []
    for (const { id } of LANGS) {
      speak(id, marked)
      const now = prompts()
      for (const name of Object.keys(english)) if (now[name] !== english[name]) other.push(`${id} ${name}`)
    }
    check('words: every prompt is byte for byte the same in every language', other.length === 0 && Object.values(english).join('').length > 2000, other)
  } finally {
    speak('en')
  }

  // The watch over what a model is sent sees a text that shouldn't be there.
  const watched = join(outDir, 'words-watch')
  mkdirSync(watched, { recursive: true })
  watchModels(watched)
  const server = createServer((req, res) => req.resume().on('end', () => res.end('ok')))
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, { method: 'POST', body: JSON.stringify({ prompt: `Sent by the web${MARK}` }) })
  server.close()
  await new Promise<void>((done) => {
    const helper = child.spawn(process.execPath, ['-e', 'process.stdin.resume()'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true })
    helper.on('exit', () => done())
    helper.on('error', () => done())
    helper.stdin.end(`Told to a program${MARK}`)
  })
  const caught = existsSync(join(watched, 'leaks.log')) ? readFileSync(join(watched, 'leaks.log'), 'utf8') : ''
  check('words: the watch over what is sent to a model sees a text for people in it', caught.includes(`Sent by the web${MARK}`) && caught.includes(`Told to a program${MARK}`), caught)

  // The setting: kept, and shown with each language's own name once there is one to choose.
  const kept = [setLanguage('ko').choice, (kvSet('language', { odd: true }), languageSetting().choice), setLanguage('nonsense').choice]
  check('words: the choice is kept, and a damaged one is Same as Windows', kept.join() === 'ko,system,system', kept)

  // Tasogare as it starts in each language this build has.
  const has = offered()
  for (const id of has.filter((l): l is Lang => l !== 'en')) {
    use(id)
    await reload()
    const seen = await js<{ lang: string; rail: string; cut: string[] }>(`(async () => {
      for (let end = Date.now() + 5000; Date.now() < end && !document.querySelector('.rail-label'); ) await new Promise((r) => setTimeout(r, 50))
      const labels = [...document.querySelectorAll('.rail-label')]
      return { lang: document.documentElement.lang, rail: labels.map((l) => l.textContent).join(), cut: labels.filter((l) => l.getBoundingClientRect().width > l.closest('.rail-item').getBoundingClientRect().width - 2 || l.getBoundingClientRect().height > 18).map((l) => l.textContent + ' ' + Math.round(l.getBoundingClientRect().width)) }
    })()`)
    check(`words: Tasogare starts in ${LANGS.find((l) => l.id === id)!.name}, and every name in the rail fits`, seen.lang === id && seen.rail === [t('Chat||rail'), t('Writing||rail'), t('Judge||rail'), t('Insights||rail'), t('Search||rail'), t('Settings||rail')].join() && seen.cut.length === 0, seen)
    await shot(`words-${id}.png`)
  }
  use('en')
  await reload()
  const back = await js<{ lang: string; label: string }>(`(async () => {
    for (let end = Date.now() + 5000; Date.now() < end && !document.querySelector('.rail-label'); ) await new Promise((r) => setTimeout(r, 50))
    return { lang: document.documentElement.lang, label: document.querySelector('[data-rail="settings"] .rail-label')?.textContent }
  })()`)
  check('words: and in English again', back.lang === 'en' && back.label === 'Settings', back)
}
