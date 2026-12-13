import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as code from './code/agent'
import { useTestClaudeCode } from './code/claudeCode'
import { storyStatus } from './code/engine'
import { contextParts, panelDoc, panelFiles } from './code/storyPanel'
import { kvGet, kvSet } from './db'
import { SPILL } from './showcase'
import { FAKE_CLAUDE, type StoryCheckTools } from './storyChecks'

// The panel beside a story, part of section 68: your documents as they are on the disk, read again
// when they change, without a model and without the secret notes; and what the conversation holds.

export async function panelChecks({ check, js, shot, reload, widen, outDir, node }: StoryCheckTools): Promise<void> {
  const home = join(outDir, 'panel-home')
  const folder = join(outDir, 'Panel story')
  const put = async (files: Record<string, string>): Promise<void> => {
    for (const [file, text] of Object.entries(files)) {
      await mkdir(join(folder, file, '..'), { recursive: true })
      await writeFile(join(folder, file), text)
    }
  }
  await put({
    'writer.md': 'Plain sentences.\n',
    'index.md': '# Index\n\n## Essential\n\n- `places.md`\n',
    'roster.md': '# Roster\n\nWren, ROSTER-MARK.\n',
    'places.md': '# Places\n\n## The ramp\n\nWet stone.\n\n## The lamp room\n\nLAMP-MARK glass.\n',
    'state/status.md': '# Status\n\nTide is out. STATUS-MARK\n',
    'state/day-card.md': 'SECRET-MARK\n',
    'state/archive/old.md': 'SECRET-MARK\n',
    'backups/old.md': 'Old.\n',
    'chapters/Chapter 01.md': 'It began.\n'
  })
  await mkdir(home, { recursive: true })
  await writeFile(join(home, 'claude.cjs'), FAKE_CLAUDE)
  await writeFile(join(home, 'mode.json'), '{}')

  // ——— Worked out ———
  const files = panelFiles(folder)
  check('panel: it offers the documents, without the secret notes and the backups', files.includes('places.md') && files.includes('state/status.md') && files.includes('chapters/Chapter 01.md') && !files.some((f) => /day-card|archive|backups/.test(f)), files)
  const sealed = ['state/day-card.md', 'state/archive/old.md', './state/Day-Card.md', 'state\\day-card.md', 'places.md/../state/day-card.md', '../panel-home/mode.json'].map((p) => panelDoc(folder, p).text)
  check('panel: a secret note is not given, however its name is written', sealed.every((t) => t === null), sealed)
  const part = panelDoc(folder, 'places.md', 'Places › The lamp room')
  check('panel: one part of a document can be shown by itself', !!part.text?.includes('LAMP-MARK') && !part.text.includes('Wet stone') && part.parts.join('|') === 'Places|Places › The ramp|Places › The lamp room', part)
  const parts = contextParts('House.<index file="index.md">\nabc\n</index> and <story_document file="a.md">\nx\n</story_document>', 100)
  check('panel: what is always in view is counted piece by piece, as it was sent', parts.map((p) => p.name).join() === 'index.md,a.md,' && parts.reduce((n, p) => n + p.characters, 0) === 'House.<index file="index.md">\nabc\n</index> and <story_document file="a.md">\nx\n</story_document>'.length + 100, parts)

  const ui = (cond: string): Promise<boolean> =>
    js(`(async () => { for (let end = Date.now() + 10000; Date.now() < end; ) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 25)) } return false })()`)
  const text = (): Promise<string> => js(`document.querySelector('.story-panel')?.innerText ?? ''`)
  const tab = (name: string): Promise<void> => js(`[...document.querySelectorAll('.story-tab')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})?.click()`)
  const choose = (label: string, value: string): Promise<void> => js(`(() => { const s = document.querySelector('.story-tab-edit select[aria-label="${label}"]'); s.value = ${JSON.stringify(value)}; s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
  const standInBefore = useTestClaudeCode(null)
  const settingsBefore = kvGet('story.settings')
  let id = ''
  try {
    useTestClaudeCode({ command: node, args: [join(home, 'claude.cjs')], env: { ELECTRON_RUN_AS_NODE: '1', FAKE_CLAUDE_HOME: home } })
    await storyStatus(true)
    await js(`localStorage.removeItem('twilight.storyPanel'), localStorage.removeItem('twilight.storyPanelWidth')`)
    await reload()
    await js(`document.querySelector('.rail-item[data-mode="code"]')?.click()`)
    await js(`[...document.querySelectorAll('.code-kind button')].find((b) => b.textContent.trim() === 'Story mode')?.click()`)
    id = (await code.newSession(null, folder, true))!.id
    code.setStoryOptions(id, { runner: 'claude', billing: 'plan', account: 'main', askSaves: false, choices: false })
    if (!code.openSession(id).story!.trusted) code.agreeToRules(id, false)
    await ui(`[...document.querySelectorAll('.code-session-item')].some((x) => x.textContent.includes('Panel story'))`)
    await js(`[...document.querySelectorAll('.code-session-item')].find((x) => x.textContent.includes('Panel story'))?.click()`)
    await ui(`!!document.querySelector('.story-panel-open')`)
    check('panel: it is closed until you open it', !(await js<boolean>(`!!document.querySelector('.story-panel')`)))
    await widen(1400)
    const before = await js<number>(`document.querySelector('.composer-wrap').getBoundingClientRect().width`)
    await js(`document.querySelector('.story-panel-open').click()`)
    check('panel: it opens on the status, found by its name', await ui(`/STATUS-MARK/.test(document.querySelector('.story-panel')?.innerText ?? '')`), await text())
    const place = await js<{ page: number; panel: number; box: number }>(`({ page: document.querySelector('.composer-wrap').getBoundingClientRect().right, panel: document.querySelector('.story-panel').getBoundingClientRect().left, box: document.querySelector('.composer-wrap').getBoundingClientRect().width })`)
    check('panel: the story makes room for it', place.page <= place.panel + 1 && place.box < before, place)
    await shot('e2e-panel.png')
    await tab('Roster')
    check('panel: the roster has a tab', await ui(`/ROSTER-MARK/.test(document.querySelector('.story-panel').innerText)`), await text())

    // ——— Read again when it changes ———
    await writeFile(join(folder, 'roster.md'), '# Roster\n\nRowan, CHANGED-MARK.\n')
    check('panel: a document that changes on the disk is shown anew by itself', await ui(`/CHANGED-MARK/.test(document.querySelector('.story-panel').innerText)`), await text())
    await rename(join(folder, 'roster.md'), join(folder, 'people.md'))
    check('panel: one that is taken away says so', await ui(`/isn't there/.test(document.querySelector('.story-panel').innerText) || /No document|Choose a document/.test(document.querySelector('.story-panel').innerText)`), await text())

    // ——— Your own tabs ———
    await tab('Active Arc')
    check('panel: a tab without a document asks you for it', await ui(`!!document.querySelector('.story-tab-edit select[aria-label="Document"]')`))
    const offered = await js<string[]>(`[...document.querySelectorAll('.story-tab-edit select[aria-label="Document"] option')].map((o) => o.value)`)
    check('panel: the list has no secret note in it', offered.includes('places.md') && !offered.some((f) => /day-card|archive/.test(f)), offered)
    await js(`document.querySelector('.story-panel [aria-label="Add a tab"]').click()`)
    await ui(`document.querySelectorAll('.story-tab').length === 5 && !!document.querySelector('.story-tab-edit select')`)
    await choose('Document', 'places.md')
    await ui(`!!document.querySelector('.story-tab-edit select[aria-label="Part"] option[value="Places › The lamp room"]')`)
    await choose('Part', 'Places › The lamp room')
    check('panel: a tab can be added for one part of any document', (await ui(`/LAMP-MARK/.test(document.querySelector('.story-doc')?.innerText ?? '') && !/Wet stone/.test(document.querySelector('.story-doc').innerText)`)) && (await ui(`[...document.querySelectorAll('.story-tab')].some((b) => b.textContent === 'places')`)), await text())
    check('panel: your tabs are kept for the story', code.openSession(id).story!.settings.tabs?.at(-1)?.section === 'Places › The lamp room' && code.openSession(id).story!.settings.tabs?.length === 4, code.openSession(id).story!.settings.tabs)

    // ——— What the conversation holds ———
    await tab('Context')
    await ui(`/Always in view/.test(document.querySelector('.story-panel').innerText)`)
    const empty = await text()
    check('panel: before anything is sent it says there is no count', /no count/.test(empty) && /places\.md/.test(empty) && /Estimates/.test(empty) && !/The conversation, with notes/.test(empty), empty)
    code.send(id, 'Go on.')
    for (const end = Date.now() + 60_000; Date.now() < end && code.openSession(id).running; ) await new Promise((r) => setTimeout(r, 25))
    const total = code.openSession(id).story!.context
    const counted = await ui(`document.querySelector('.story-panel').innerText.includes(${JSON.stringify(`${total.toLocaleString('en-US')} tokens`)})`)
    check("panel: the provider's count stands apart from the estimates, and what isn't known says so", counted && total > 0 && /As the provider counted it/.test(await text()) && /Room the model has\s+Not known/.test(await text()), await text())
    await shot('e2e-panel-context.png')

    // ——— Small windows, and closing ———
    for (const wide of [1000, 720]) {
      await widen(wide)
      await ui(`true`)
      const spill = await js<unknown[]>(SPILL)
      check(`panel: nothing spills out with it open at ${wide} wide`, spill.length === 0, spill)
      await shot(`e2e-panel-${wide}.png`)
    }
    check('panel: in a small window it lies over the story, and can be closed', await js<boolean>(`!!document.querySelector('.story-panel-over') && (document.querySelector('.story-panel [aria-label="Close the panel"]').click(), true)`))
    check('panel: closed, the story has its room back', await ui(`!document.querySelector('.story-panel') && !document.querySelector('.story-beside')`))
    await widen()
    await rm(join(folder, 'places.md'))
  } finally {
    await js(`localStorage.removeItem('twilight.storyPanel')`)
    code.watchStory(null)
    if (id) await code.deleteSession(id)
    if (settingsBefore) kvSet('story.settings', settingsBefore)
    useTestClaudeCode(standInBefore)
  }
}
