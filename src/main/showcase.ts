import { app, type BrowserWindow } from 'electron'
import { THEMES } from '@shared/themes'
import { createServer, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as chat from './chat'
import * as db from './db'
import * as docs from './docs'
import * as insights from './insights'
import * as insightsAi from './insightsAi'
import * as judge from './judge'
import * as providers from './providers'
import * as updates from './updates'
import * as workspaces from './workspaces'
import * as code from './code/agent'
import { reindex as reindexLibrary, setLibrarySettings } from './docLibrary'
import * as backups from './backups'
import { localState } from './localModels'
import { useTestHome } from './code/extras'
import { lineDiff, type CodePending, type CodeSessionView } from '@shared/code'
import type { EngineView } from '@shared/story'
import type { StoryAnalysis } from '@shared/insights'
import * as wrapped from './wrapped'
import { TO_CHAT, TO_CODE } from './testNav'

// Screenshots for the releases page, run with TWILIGHT_SHOWCASE=<output folder> (a throwaway
// profile, like the self-test). Everything shown is made up here: a short original story, a
// stand-in model server and its replies. No real chats, keys or documents are ever involved.

const STORY_PROMPT = 'You are a co-writer for a quiet, atmospheric fantasy serial. Third person, past tense. Keep scenes grounded and specific.'

const REPLIES: Record<string, string> = {
  'Open on the lighthouse at dusk. Wren is eleven and counts everything.': `The lamp room smelled of brass polish and old rain. Wren climbed the last of the hundred and twelve steps (she had counted them every evening since spring) and pressed her palm to the cold glass.

Below, the harbour was going blue. Nine boats in. Two still out. Her father's was one of the two.

*Eleven gulls on the rail. Four lamps lit on the quay. One star, low and stubborn, over the Teeth.*

She wound the clockwork, struck the match, and the great lens woke with a sound like a held breath let go.`,

  "She notices a second light out on the water that shouldn't be there.": `The beam swept the water, and on its third pass Wren saw it: a second light, green and low, where no light had any business being. Not a boat. Boats rode the swell. This one held perfectly still, as if the sea had been nailed in place around it.

She counted. *One, two, three.* The green light blinked once, in time with the lighthouse.

Then it blinked again, out of time.

<details>
<summary>Logbook · Gull Point</summary>

\`\`\`
DATE      Third of Harvestmonth
WEATHER   Clear, wind from the north-east
BOATS     9 in · 2 out
LAMP      Lit at 6:42
NOTE      Green light, bearing 040, steady
\`\`\`

</details>

LANTERN · First watch
The lens is hot and the wind is rising. Whatever Wren does, she does it before the next sweep.
1 · SIGNAL BACK

* Three short flashes with the hand lamp
* Risk: whoever is out there learns someone is watching

2 · WAKE GRANDMOTHER

* She kept this light for forty years
* Risk: she'll want to know why Wren is up here alone

3 · SOMETHING ELSE

What does Wren do next?

1. Write the bearing in the logbook
2. Run down to the quay
3. Something else`,

  'Draw me a rough map of the Teeth: the rocks, the channel, and where boats go wrong.': `| Rock | Bearing from the light | What it does to boats |
|---|---|---|
| **The Molar** | 020 | Splits the swell; the safe channel runs east of it |
| **Two Sisters** | 045 | Hidden at high tide, the reason the light exists |
| **The Gap** | 060 | The only way in after dark, if you know the count |

Boats go wrong at the Sisters: they steer for the Gap too early and the tide does the rest.`,

  'How would Grandmother talk? Give me three lines of hers.': `- "A light isn't for the ones who know the way. It's for the ones who've forgotten it."
- "Count the gulls if you like. They won't count you back."
- "Forty years I kept that lamp, and the sea never once said thank you. Neither will you. Wind it anyway."`,

  'Name the eleven boats of the harbour.': `1. *Patience*
2. *The Second Try*
3. *Marrow*
4. *Gull's Due*
5. *Old Nell*
6. *Saltwife*
7. *The Brothers*
8. *Halfpenny*
9. *Lark*
10. *Tidewater*
11. *Ninth Wave*`,

  'Write the storm reaching Gull Point, in under 150 words.': `The storm came in sideways. First the gulls went quiet, then the shutters began to knock in a rhythm Wren could almost count, and then the sea stood up.

It broke over the Molar white and enormous, and for a moment the whole harbour was lit from below by the foam. The lamp held. The lens turned. Somewhere past the Teeth a horn sounded once and did not sound again.

Grandmother didn't come up the stairs. She called from the bottom, the way she always did: "Is it burning?"

"It's burning."

"Then that's all a light can do."`
}

// The second model's take on the storm, for split compare and the Judge.
const STORM_B = `Rain arrived before the wind did, fat and slanting, so that by the time the gale reached Gull Point the windows were already streaming.

Wren stood at the lens with both hands on the rail. The sea was no longer a surface but a moving country of hills. She watched the Two Sisters vanish under a wave and come up again, black and shining.

"Keep it turning," she told the clockwork, as if it could hear her.

Below, the door banged open. Grandmother, in her oilskin, a lantern swinging. "Is it lit?"

"It's lit."

The old woman nodded once and closed the door against the dark.`

const CHAPTER_ONE = `# The Count

Wren counted everything. The steps to the lamp room, a hundred and twelve. The boats in the harbour, eleven when the weather was kind. The gulls on the rail, which changed, which was the trouble with gulls.

Her grandmother said counting was a way of holding on. Her father said it was a way of not listening. Both of them were right, which Wren found unbearable.

On the evening the green light came, she had counted to nine boats and stopped, because the tenth and eleventh were still out past the Teeth, and you could not count what was not there.

The lamp was lit at six forty-two. The wind came from the north-east. Wren wrote both in the logbook in her careful, slanting hand, and then she looked up, and the sea was looking back.
`

// Paragraphs for the demo manuscript: shuffled into chapters so the numbers have something to count.
const DEMO_PARAGRAPHS = [
  'Wren counted the steps again, though she knew the number. A hundred and twelve. The count was a rope she could hold in the dark.',
  '"Is it burning?" Grandmother called from the bottom of the stair. "It\'s burning," Wren said, and the old woman went back to her chair.',
  'Rowan came up the path at dusk with a basket of bread and news from the quay. The tenth boat was late. The eleventh had not been seen since noon.',
  'The lens turned. The light swept the Teeth, the Molar, the Two Sisters, and out past them the long dark water where the fishing grounds began.',
  '"You count too much," Rowan said. "Somebody has to," said Wren. Below them the harbour bells answered each other across the water.',
  'In the morning the sea was flat and grey and innocent, as if it had never stood up in the night and tried to climb the rocks.',
  'Grandmother kept a ledger of every ship that had passed the point in forty years. Wren read it by lamplight, slowly, the way other children read stories.',
  'The green light came back on the third night. Wren wrote its bearing in the margin, carefully, and did not tell anyone at all.'
]

function demoChapter(n: number): string {
  const out: string[] = [`# Chapter ${n}`]
  for (let i = 0; i < 70; i++) out.push(DEMO_PARAGRAPHS[(i * (n + 3) + n) % DEMO_PARAGRAPHS.length])
  return out.join('\n\n') + '\n'
}

const DEMO_STORY = {
  breakdown: { Drama: 34, Mystery: 22, 'Slice of Life': 18, Worldbuilding: 14, Adventure: 8, Romance: 4 },
  genres: { Mystery: 82, Drama: 78, Fantasy: 64, 'Slice of Life': 52, Adventure: 40, 'Coming of age': 36 },
  tags: [
    { name: 'The sea', sub: ['Storms', 'Tides', 'Shipwrecks', 'Fishing'] },
    { name: 'Family', sub: ['Grandparents', 'Absent parents', 'Inheritance'] },
    { name: 'Mystery', sub: ['Strange lights', 'Secrets', 'Logbooks'] },
    { name: 'Place', sub: ['Lighthouses', 'Harbour towns', 'Coastal rocks'] }
  ],
  themes: [
    { name: 'Counting as courage', description: 'Wren holds fear at bay by counting what she can. The story asks what happens when something refuses to be counted.' },
    { name: 'Keeping the light', description: 'Tending the lamp is duty passed between generations. Each keeper inherits the work and the silence that comes with it.' },
    { name: 'What the sea returns', description: 'Boats, objects and memories come back changed. The harbour measures time by what it gets back.' },
    { name: 'Secrets kept for others', description: 'Characters hide things to protect someone else. The cost of that kindness grows with every chapter.' }
  ],
  tone: 'Hushed, precise and patient, with a cold undertow.',
  summary: 'An eleven-year-old keeper of a lighthouse counts everything she can, until a green light appears where none should be. As boats go missing, she and her grandmother keep the lamp burning while the harbour town pretends not to notice.'
}

/** A deep scan's result for the Story analysis picture: tags opening onto categories and kinds, in sections. */
function demoDeepScan(files: { path: string; words: number }[]): StoryAnalysis {
  const tag = (name: string, chunks: number, groups: [string, number, string[]][]): StoryAnalysis['tags'][number] => ({
    name,
    chunks,
    subtags: groups.flatMap(([, , types]) => types),
    groups: groups.map(([g, n, types]) => ({ name: g, chunks: n, types }))
  })
  const words = files.reduce((n, f) => n + f.words, 0)
  return {
    mode: 'deep',
    scope: '',
    model: 'demo-editor',
    at: Date.now(),
    words,
    calls: 14,
    costUsd: 0,
    breakdown: Object.entries(DEMO_STORY.breakdown).map(([name, percent]) => ({ name, percent })),
    genres: Object.entries(DEMO_STORY.genres).map(([name, percent]) => ({ name, percent })),
    tags: [
      tag('The sea', 8, [['Weather', 7, ['Storms', 'Fog', 'Squalls']], ['The water', 6, ['Tides', 'Currents', 'Rocks']], ['Boats', 5, ['Fishing boats', 'Missing boats', 'Shipwrecks']]]),
      tag('Character', 8, [['Wren', 8, ['Counting', 'Keeping secrets', 'Quiet courage']], ['Rowan', 4, ['Loyalty', 'Teasing']], ['The town', 3, ['Fishermen', 'The harbourmaster']]]),
      tag('Place', 7, [['The lighthouse', 7, ['Lamp room', 'Spiral stair', 'The lens']], ['The harbour', 4, ['The quay', 'Harbour bells']]]),
      tag('Mystery', 6, [['The light', 5, ['A green light', 'Bearings', 'Night watches']], ['Secrets', 4, ['A hidden logbook', 'Unspoken fears']]]),
      tag('Family', 5, [['Generations', 5, ['Grandmother', 'Inheritance', 'Old ledgers']], ['Absence', 2, ['Absent parents', 'Letters never sent']]]),
      { name: 'Danger', chunks: 3, subtags: ['Night storms', 'The Teeth', 'Lost at sea'] }
    ],
    tagSections: [
      { name: 'Story and setting', tags: ['The sea', 'Place'] },
      { name: 'People', tags: ['Character', 'Family'] },
      { name: 'Mystery and tension', tags: ['Mystery', 'Danger'] }
    ],
    themes: DEMO_STORY.themes,
    tone: DEMO_STORY.tone,
    summary: DEMO_STORY.summary,
    files: files.map((f) => ({ path: f.path, words: f.words, read: f.words, models: ['demo-editor'] })),
    leftOut: [],
    chunk: { size: 5000, unit: 'words' }
  }
}

const DEMO_FOCUS = {
  strength: 'Your scenes are grounded in specific, physical detail: the count of steps, the bearing in the margin.',
  areas: [
    { title: 'Vary how paragraphs open', why: 'Many paragraphs begin with a name followed by a verb. Over a chapter the rhythm flattens.', evidence: ['Wren counted the steps again'], exercise: 'Rewrite five openings so they start with place, sound or time.' },
    { title: 'Let silences carry the scene', why: 'Dialogue resolves quickly. A beat of quiet before an answer would raise the tension.', evidence: ['"It\'s burning," Wren said'], exercise: 'Add one unspoken beat to each exchange in your next scene.' },
    { title: 'Name the green light less', why: 'The mystery weakens with every direct mention. Show its effects instead.', evidence: ['The green light came back on the third night'], exercise: 'Cut half its mentions and replace them with what Wren does.' }
  ]
}

const DEMO_NOTES = {
  observations: [
    { title: 'An evening writer', text: 'Most of your words land between 8 and 11 pm, and your longest sessions start after 9.' },
    { title: 'Weekends carry the load', text: 'Saturdays and Sundays hold nearly half your words, with shorter, steadier sessions on weekdays.' },
    { title: 'Wren holds the stage', text: 'Wren is in most scenes. Grandmother and Rowan appear mostly beside her rather than on their own.' },
    { title: 'Dialogue in short bursts', text: 'A fifth of your prose is spoken, usually in quick two-line exchanges.' }
  ],
  nextStep: 'Write one scene this week from Rowan\'s point of view, without Wren in it.'
}

function json(res: ServerResponse, body: unknown): void {
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(body))
}

function startServer(): Promise<Server> {
  const server = createServer((req, res) => {
    const url = req.url ?? ''
    if (url.endsWith('/models')) return json(res, { data: [{ id: 'demo-writer' }, { id: 'demo-editor' }] })
    if (url.startsWith('/gh/releases')) {
      // This version and the two before it, a few days apart, as the releases page would list them.
      const release = (version: string, daysAgo: number, notes: string) => ({
        tag_name: `v${version}`,
        name: `Tasogare ${version}`,
        body: notes,
        draft: false,
        prerelease: false,
        published_at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
        html_url: '',
        assets: [{ name: `Tasogare-Setup-${version}.exe`, size: 122_600_000, browser_download_url: '' }]
      })
      const [major, minor, patch] = app.getVersion().split('.').map(Number)
      // Always older than this one, also for an x.0.0 (3.0.0 gives 2.9.1 and 2.9.2), so no update is offered.
      const before = (n: number): string => (patch >= n ? `${major}.${minor}.${patch - n}` : minor > 0 ? `${major}.${minor - 1}.${n - patch}` : `${major - 1}.9.${n - patch}`)
      return json(res, [
        release(app.getVersion(), 1, '- Past Wrapped in Settings\n- Arrows on the slides'),
        release(before(1), 4, '- Wrapped, your year in writing'),
        release(before(2), 9, '- Tags in sections\n- A tag style of your own')
      ])
    }
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', async () => {
      const parsed = JSON.parse(body) as { model: string; messages: { role: string; content: string }[] }
      const system = parsed.messages[0]?.content ?? ''
      const lastUser = [...parsed.messages].reverse().find((m) => m.role === 'user')?.content ?? ''
      let reply: string
      if (system.startsWith('You are a line editor')) {
        reply = 'Wren counted everything. The steps to the lamp room, a hundred and twelve. The boats, eleven when the weather was kind. The gulls on the rail, which changed, which was the trouble with gulls.'
      } else if (system.startsWith('You analyse a long work')) {
        reply = JSON.stringify(DEMO_STORY)
      } else if (system.startsWith('You are a candid, encouraging writing coach')) {
        reply = JSON.stringify(DEMO_FOCUS)
      } else if (system.startsWith("You read a writer's own statistics")) {
        reply = JSON.stringify(DEMO_NOTES)
      } else if (system.startsWith('You are an exacting fiction editor')) {
        reply = judgeReply(system, lastUser)
      } else if (lastUser.includes('storm') && parsed.model === 'demo-editor') {
        reply = STORM_B
      } else {
        reply = REPLIES[lastUser] ?? 'The light turned, and the sea waited.'
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      for (const w of reply.split(/(?<= )/)) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`)
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1840, completion_tokens: Math.ceil(reply.length / 4) } })}\n\n`)
      res.end('data: [DONE]\n\n')
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)))
}

/** The demo judge prefers the passage with the grandmother's line about what a light can do. */
function judgeReply(system: string, user: string): string {
  const ids = [...system.matchAll(/^- ([\w-]+) · /gm)].map((m) => m[1])
  const x = /<passage id="X">\n([\s\S]*?)\n<\/passage>/.exec(user)?.[1] ?? ''
  const xA = x.includes("that's all a light can do")
  const scores: Record<string, [number, number]> = {
    instructions: [9, 8], character: [8, 7], dialogue: [8, 6], prose: [8, 8], cliche: [7, 7], pacing: [9, 7], impact: [9, 7]
  }
  const criteria = ids.map((id) => {
    const [a, b] = scores[id] ?? [7, 7]
    return { id, X: xA ? a : b, Y: xA ? b : a }
  })
  const [ox, oy] = xA ? [8.5, 7.2] : [7.2, 8.5]
  const better = xA ? 'X' : 'Y'
  return `### Following the brief — X ${xA ? 9 : 8} · Y ${xA ? 8 : 9}
Both stay under 150 words and keep to the scene. ${better} lands the storm's arrival in a single movement, "then the sea stood up."

### Dialogue — X ${xA ? 8 : 6} · Y ${xA ? 6 : 8}
${better}'s exchange does more with less: the call from the bottom of the stairs and the dry answer carry the whole relationship.

### Pacing and ending — X ${xA ? 9 : 7} · Y ${xA ? 7 : 9}
${better} ends on a line that earns its weight; the other closes the door on the scene a beat too neatly.

### Verdict
${better} is the stronger passage: tighter, with a last line that reframes the scene. The other is vivid but more conventional.

\`\`\`json
${JSON.stringify({ criteria, overall: { X: ox, Y: oy }, winner: better, confidence: 'high' })}
\`\`\``
}

async function idle(id: string): Promise<void> {
  for (let i = 0; i < 750 && chat.isRunning(id); i++) await new Promise((r) => setTimeout(r, 20))
}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** A small fix in a demo project and an evening's section of the lighthouse story, as their agents left them. */
async function demoSessions(): Promise<{ code: string; story: string }> {
  const project = join(app.getPath('userData'), '..', 'lighthouse-log')
  mkdirSync(project, { recursive: true })
  const before = "import { lamps } from './lamps'\n\nexport function logEntry(night: string): string {\n  return `${night}: lit eight lamps on the bridge`\n}\n"
  const after = "import { lamps } from './lamps'\n\nexport function logEntry(night: string): string {\n  return `${night}: lit ${lamps.length} lamps on the bridge`\n}\n"
  writeFileSync(join(project, 'log.ts'), after)
  writeFileSync(join(project, 'lamps.ts'), "export const lamps = ['quay', 'quay', 'quay', 'bridge', 'bridge', 'bridge', 'hill', 'hill', 'hill']\n")
  writeFileSync(join(project, 'AGENTS.md'), 'Keep changes small. Run npm test after each one.\n')
  const session = (await code.newSession(null, project))!
  code.showcaseSession(session.id, {
    title: 'The log says eight lamps; there are nine',
    tasks: [
      { title: 'Find where the log gets its count', status: 'done' },
      { title: 'Read the count from lamps.ts', status: 'done' },
      { title: 'Run the tests', status: 'done' }
    ],
    entries: [
      { kind: 'user', text: 'The bridge has nine lamps but the nightly log says eight. Fix it so the log always matches the lamp list.' },
      { kind: 'assistant', text: "I'll find where the log writes its count first." },
      { kind: 'tool', id: 't1', tool: 'search_files', title: 'Searched for "eight"', status: 'done', output: 'log.ts:4:  return `${night}: lit eight lamps on the bridge`' },
      { kind: 'tool', id: 't2', tool: 'read_file', title: 'Read lamps.ts', status: 'done' },
      { kind: 'tool', id: 't3', tool: 'edit_file', title: 'Edited log.ts', status: 'done', diff: lineDiff(before, after), snapshot: 1 },
      { kind: 'tool', id: 't4', tool: 'run_command', title: 'Ran npm test', status: 'done', output: ' ✓ logEntry counts every lamp (3 ms)\n\n Tests  1 passed' },
      {
        kind: 'assistant',
        text: 'Done. The log hard-coded **eight**; it now counts `lamps` from `lamps.ts`, so adding a lamp updates the log too. The test passes. Undo puts `log.ts` back if you\'d rather keep it as it was.'
      }
    ]
  })
  const tale = join(app.getPath('userData'), '..', 'The Lantern Coast')
  mkdirSync(join(tale, 'chapters'), { recursive: true })
  writeFileSync(join(tale, 'writer.md'), 'Short, plain sentences.\n')
  writeFileSync(join(tale, 'world.md'), '# The coast\n\nGull Point has nine lamps and one keeper.\n')
  writeFileSync(join(tale, 'index.md'), '# Index\n\n## Essential\n- `world.md`\n')
  const story = (await code.newSession(null, tale, true))!
  code.agreeToRules(story.id, false)
  code.showcaseSession(story.id, {
    title: 'Nine lamps',
    tasks: [],
    entries: [
      { kind: 'user', text: 'Wren climbs to the lamp room on the ninth night. Stop when they see the boat.', at: Date.now() - 6 * 60_000 },
      { kind: 'tool', id: 'd1', tool: 'read_file', title: 'Read world.md', status: 'done' },
      {
        kind: 'scene',
        id: 'scene-1',
        status: 'saved',
        chapter: 'Chapter 04',
        text: 'Wren counted the stairs without meaning to. Forty-one, and the rail cold the whole way.\n\nThe ninth lamp was the one that always sulked. They turned the wick down, waited, and turned it up again. *Slowly,* Rowan used to say. **Never** like you want it.\n\n"You want it, though," Wren told the lamp.\n\nIt caught. The glass went gold, then the floor, then the window, and past the window the water gave a piece of it back.\n\nThere was a boat in it.'
      },
      { kind: 'assistant', id: 'reply-1', text: 'Saved to **Chapter 04**. I stopped at the boat, and left *whose* it is open.' }
    ]
  })
  // Skills and a helper of its own for Code's Extras, and a user folder that is made up as well.
  const away = join(app.getPath('userData'), '..', 'made-up-home')
  for (const [root, name, words] of [[project, 'commit-notes', 'Writes a short note for each change.'], [away, 'plain-words', 'Says what a change does in plain words.']]) {
    mkdirSync(join(root, '.claude', 'skills', name), { recursive: true })
    writeFileSync(join(root, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${words}\n---\nKeep it to one line.\n`)
  }
  mkdirSync(join(project, '.claude', 'agents'), { recursive: true })
  writeFileSync(join(project, '.claude', 'agents', 'reader.md'), '---\nname: reader\ndescription: Reads a file and says what it does.\ntools: Read, Grep\n---\nRead it, then answer in three lines.\n')
  useTestHome(away)
  return { code: session.id, story: story.id }
}

/**
 * The cards and sheets of Code and Story that need a state of their own: which session, how it differs
 * from what is kept, and how to open it. They are found by their place, so every language has them.
 */
function statePages(ids: { code: string; story: string }): [string, 'code' | 'story', (as: CodeSessionView) => Partial<CodeSessionView>, string][] {
  const engine: EngineView = {
    runner: 'claude', open: null, billing: 'api', account: 'demo', paidBy: 'api', plan: null, model: 'sonnet', effort: '', context: 48_200, cached: 0.93, cost: 1.27, unsent: null, unsentFiles: [], limit: null,
    codeContext: { target: 150_000, minimum: 50_000, maximum: 190_000, capacity: 200_000, adjustable: true, usage: { input: 1200, cacheRead: 44_800, cacheWrite: 2200 }, compactedAt: Date.now() - 3 * 3_600_000 }
  } as EngineView
  const checkpoint = { messages: 0, snapshots: 0, entries: 0, story: { prompt: 0, context: 41_000, told: true } }
  const diff = lineDiff("return `${night}: lit eight lamps`\n", 'return `${night}: lit ${lamps.length} lamps`\n')
  const asks = (request: Omit<CodePending, 'id'>) => (): Partial<CodeSessionView> => ({ running: true, pending: { id: `demo-${request.kind}`, ...request } })
  const told = (more: object = {}) => (as: CodeSessionView): Partial<CodeSessionView> => ({
    entries: as.entries.map((e) => (e.kind === 'user' ? { ...e, checkpoint } : e)),
    story: { ...as.story!, ...engine, versions: [{ at: 0, here: 1, of: 3, last: 0 }], ...more }
  })
  const arc = { path: 'arcs/ninth-night.md', name: 'The ninth night', kind: 'standalone', mark: '', changed: false }
  const under = (n: number): string => `document.querySelectorAll('.story-under .story-finish:not(.story-compare-button)')[${n}]?.click(); await wait(700)`
  const end = `const c = document.querySelector('.code-scroll'); if (c) c.scrollTop = c.scrollHeight; await wait(200)`
  return [
    ['codecommand', 'code', asks({ kind: 'command', title: 'Ran npm test', command: 'Remove-Item build -Recurse; npm test', risk: 'it deletes files', note: 'Files have been changed without asking since you allowed this command, and it may run them.' }), end],
    ['codeedit', 'code', asks({ kind: 'edit', title: 'Edited log.ts', path: 'log.ts', diff }), end],
    ['codequestion', 'code', asks({ kind: 'question', title: '', question: 'Should the log name each lamp?', options: ['Yes', 'No'] }), end],
    ['codechanges', 'code', asks({ kind: 'changes', title: 'Count the lamps', changes: [{ id: 'a', kind: 'edit', path: 'log.ts', diff, needs: [] }, { id: 'b', kind: 'write', path: 'count.ts', diff, needs: ['a'] }, { id: 'c', kind: 'rename', path: 'lamps.ts', to: 'lights.ts', needs: [] }] }), end],
    ['codeundone', 'code', (as) => ({ entries: as.entries.map((e) => (e.kind === 'user' ? { ...e, at: Date.now() - 60_000, checkpoint } : e.kind === 'tool' && e.diff ? { ...e, status: 'undone' } : e.kind === 'tool' && e.tool === 'run_command' ? { ...e, status: 'declined' } : e)), undoable: [{ n: 1, label: 'edited log.ts' }, { n: 2, label: 'edited lamps.ts' }] }), `document.querySelector('.code-scroll').scrollTop = 0; document.querySelector('.code-rewind')?.click(); await wait(300)`],
    ['codeplan', 'code', () => ({ mode: 'plan', planReady: true }), end],
    ['codeengine', 'code', () => ({ engine }), end],
    ['codecontext', 'code', () => ({ engine }), `document.querySelector('.context-trigger')?.click(); await wait(400)`],
    ['codeextras', 'code', () => ({ engine }), `[...document.querySelectorAll('.composer-start .code-chip[aria-expanded]')].at(-1)?.click(); await wait(900)`],
    ['storyprepare', 'story', told(), under(0)],
    ['storycomplete', 'story', told(), under(1)],
    ['storycast', 'story', told(), under(2)],
    ['storyarcs', 'story', told(), under(3)],
    ['storyarcon', 'story', told({ arc, suggestedEnd: 'demo' }), under(3)],
    ['storyarcend', 'story', told({ arc, suggestedEnd: 'demo' }), end],
    ['storyreview', 'story', (as) => told({ settings: { ...as.story!.settings, review: { when: 'needed' } } })(as), under(4)],
    ['storyagents', 'story', told(), under(5)],
    ['storyagentnew', 'story', told({ proposedAgent: { key: 'k', storyKey: 'k', name: 'Lamp keeper', job: 'Keep a list of the lamps that burn.', when: 'every', share: true, tracker: 'Nine lamps.' } }), `${end}; const d = document.querySelector('.story-agent-question details'); if (d) d.open = true; await wait(200)`],
    ['storypanel', 'story', told(), `if (!document.querySelector('.story-panel')) document.querySelector('.story-panel-open')?.click(); await wait(700)`],
    ['storypanelcontext', 'story', told(), `if (!document.querySelector('.story-panel')) document.querySelector('.story-panel-open')?.click(); await wait(500); [...document.querySelectorAll('.story-tab')].at(-1)?.click(); await wait(400)`],
    ['storyplaces', 'story', told(), `document.querySelector('.story-panel-open')?.previousElementSibling?.click(); await wait(600)`],
    ['storycontext', 'story', told(), `document.querySelector('.context-trigger')?.click(); await wait(400)`],
    ['storytry', 'story', told(), `document.querySelector('.code-scroll').scrollTop = 0; document.querySelectorAll('.story-user-tools button')[3]?.click(); await wait(700)`],
    ['storytrial', 'story', (as) => ({ ...told()(as), title: 'Nine lamps', trial: { of: ids.story, title: 'Nine lamps', at: 0, sentAt: Date.now() - 6 * 60_000, name: 'Demo Editor', was: as.entries } }), `await wait(500); document.querySelector('.code-scroll').scrollTop = 0; await wait(200)`],
    // Last: what is being changed is kept for the next page.
    ['storyedit', 'story', told(), `document.querySelector('.code-scroll').scrollTop = 0; document.querySelectorAll('.story-user-tools button')[1]?.click(); await wait(400); document.querySelector('.edit-box')?.scrollIntoView({ block: 'center' }); await wait(200)`]
  ]
}

/** Leaves out what only a copy run from its source shows. */
const PLAIN_PAGE = `const style = document.createElement('style'); style.textContent = '.folder-btn, .updates-dev-note { display: none !important; }'; document.head.appendChild(style)`

const TO_INSIGHTS = `document.querySelector('[data-mode="insights"]').click(); await wait(400)`
const TO_JUDGE = `document.querySelector('[data-mode="judge"]').click(); await wait(400)`

/** The pages of Insights in the order of its sidebar, by which they are found in every language. */
const INSIGHTS_PAGES = ['Dashboard', 'Heatmap', 'Trends', 'Records', 'Word analysis', 'Characters', 'Story analysis', 'Focus', 'Insights', 'Achievements', 'Reports'] as const
const INSIGHTS_PAGE = (name: (typeof INSIGHTS_PAGES)[number]): string => `document.querySelectorAll('.insights-nav-item')[${INSIGHTS_PAGES.indexOf(name)}]?.click(); await wait(600)`

/**
 * Every theme on the chat, the Code tab, Story mode, two models side by side, the Judge, the sky by itself, an empty
 * chat, Appearance, Insights (its Dashboard, Heatmap, Trends and Records), Writing and the start page: <theme>-<surface>.png,
 * with <theme>-contrast.json beside them. TWILIGHT_SHOWCASE_THEMES=twilight,custom takes only those, TWILIGHT_SHOWCASE_PAGES=chat,start
 * only those pages, and TWILIGHT_SHOWCASE_EXTRAS={"sky":"day"} sets the switches of Settings → Extras first.
 */
async function themeTour(win: BrowserWindow, js: (code: string) => Promise<unknown>, shot: (name: string) => Promise<void>, docPath: string, outDir: string, ids: { code: string; story: string }): Promise<void> {
  const only = process.env.TWILIGHT_SHOWCASE_THEMES === '1' ? null : (process.env.TWILIGHT_SHOWCASE_THEMES ?? '').split(',')
  const pages = process.env.TWILIGHT_SHOWCASE_PAGES?.split(',')
  const wanted = (page: string): boolean => !pages || pages.includes(page)
  const surfaces: [string, string][] = [
    ['chat', `${TO_CHAT}; await wait(300);
      [...document.querySelectorAll('.tw-conv')].find((r) => r.textContent.includes('The lighthouse at Gull Point'))?.click(); await wait(600);
      const t = document.querySelector('.thread-scroll'); if (t) t.scrollTop = t.scrollHeight`],
    ['top', `const s = document.querySelector('.thread-scroll'); if (s) s.scrollTop = 0; await wait(300)`],
    ['code', `${TO_CODE}; await wait(400);
      document.querySelectorAll('.code-kind button')[0]?.click(); await wait(600);
      const c = document.querySelector('.code-scroll'); if (c) c.scrollTop = c.scrollHeight; await wait(200)`],
    ['story', `document.querySelectorAll('.code-kind button')[1]?.click(); await wait(600);
      const c = document.querySelector('.code-scroll'); if (c) c.scrollTop = c.scrollHeight; await wait(200)`],
    ['storytop', `const c = document.querySelector('.code-scroll'); if (c) c.scrollTop = 0; await wait(300)`],
    ['split', `${TO_CHAT}; await wait(300);
      [...document.querySelectorAll('.tw-conv')].find((r) => r.textContent.includes('Two takes on the storm'))?.click(); await wait(600)`],
    ['judge', `document.querySelector('[data-mode="judge"]').click(); await wait(400); [...document.querySelectorAll('.judgment-item')][0]?.click(); await wait(500)`],
    ['settings', `document.querySelector('.rail [data-rail="settings"]').click(); await wait(400);
      document.querySelectorAll('.settings-nav-item')[1]?.click(); await wait(400)`],
    ['insights', `document.querySelector('.ach-toast [aria-label="Dismiss"]')?.click(); document.querySelector('[data-mode="insights"]').click(); await wait(500); ${INSIGHTS_PAGE('Dashboard')}`],
    ['heatmap', INSIGHTS_PAGE('Heatmap')],
    ['trends', INSIGHTS_PAGE('Trends')],
    ['records', `${INSIGHTS_PAGE('Records')}; await wait(200)`],
    ['writing', `document.querySelector('[data-mode="write"]').click(); await wait(400);
      document.querySelector('.doc-item[data-path=' + JSON.stringify(${JSON.stringify(docPath)}) + ']')?.click(); await wait(700)`]
  ]
  // Only when named in TWILIGHT_SHOWCASE_PAGES: what opens over a page, with words in the message box. Escape closes each.
  const typed = `const box = document.querySelector('.tw-composer textarea'); if (box) { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(box, 'The green light holds still while the swell runs under it. Keep Grandmother out of the lamp room for now, and let Wren decide alone.'); box.dispatchEvent(new Event('input', { bubbles: true })); box.focus() } await wait(300)`
  const over: [string, string][] = [
    ['menu', `${TO_CHAT}; await wait(300); [...document.querySelectorAll('.tw-conv')].find((r) => r.textContent.includes('The lighthouse at Gull Point'))?.click(); await wait(600); ${typed};
      document.querySelector('.tw-composer [aria-haspopup="true"]')?.click(); await wait(400)`],
    ['picker', `${TO_CHAT}; await wait(400); ${typed}; document.querySelector('.tw-chip[aria-haspopup="listbox"]')?.click(); await wait(400)`],
    ['panel', `${TO_CHAT}; await wait(400); [...document.querySelectorAll('.chat-head [aria-expanded]')].at(-1)?.click(); await wait(500)`],
    ['codebox', `${TO_CODE}; await wait(400); document.querySelectorAll('.code-kind button')[0]?.click(); await wait(600); ${typed}`],
    ['storysheet', `${TO_CODE}; await wait(400); document.querySelectorAll('.code-kind button')[1]?.click(); await wait(700); ${typed};
      [...document.querySelectorAll('.story-finish')].find((b) => b.title.includes('/prepare'))?.click(); await wait(700)`],
    ['command', `${TO_CHAT}; await wait(400); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true })); await wait(400)`],
    ['shortcuts', `window.dispatchEvent(new KeyboardEvent('keydown', { key: '/', code: 'Slash', ctrlKey: true, bubbles: true })); await wait(400)`],
    ['extras', `document.querySelector('.rail [data-rail="settings"]').click(); await wait(400); document.querySelectorAll('.settings-nav-item')[5]?.click(); await wait(500)`],
    ['extrasdown', `if (!document.querySelector('.extras-switch')) { document.querySelector('.rail [data-rail="settings"]').click(); await wait(400); document.querySelectorAll('.settings-nav-item')[5]?.click(); await wait(500) } document.querySelectorAll('.extras-switch')[4]?.scrollIntoView({ block: 'start' }); await wait(300)`],
    ['extrasend', `if (!document.querySelector('.extras-switch')) { document.querySelector('.rail [data-rail="settings"]').click(); await wait(400); document.querySelectorAll('.settings-nav-item')[5]?.click(); await wait(500) } [...document.querySelectorAll('.extras-switch')].at(-1)?.scrollIntoView({ block: 'end' }); await wait(300)`],
    ['providers', `document.querySelector('.rail [data-rail="settings"]').click(); await wait(400); document.querySelectorAll('.settings-nav-item')[10]?.click(); await wait(400); [...document.querySelectorAll('.provider-item')].find((r) => r.textContent.includes('demo'))?.click(); await wait(500)`],
    ['rubrics', `document.querySelector('.rail [data-rail="settings"]').click(); await wait(400); document.querySelectorAll('.settings-nav-item')[7]?.click(); await wait(500)`],
    ['wrappedsettings', `document.querySelector('.rail [data-rail="settings"]').click(); await wait(400); document.querySelectorAll('.settings-nav-item')[9]?.click(); await wait(500)`],
    ['words', `${TO_INSIGHTS}; ${INSIGHTS_PAGE('Word analysis')}`],
    ['characters', `${TO_INSIGHTS}; ${INSIGHTS_PAGE('Characters')}`],
    ['analysis', `${TO_INSIGHTS}; ${INSIGHTS_PAGE('Story analysis')}`],
    ['analysisside', `${TO_INSIGHTS}; ${INSIGHTS_PAGE('Story analysis')}; if (document.querySelector('.app.sidebar-closed')) document.querySelector('main header .tw-btn-icon, .insights header .tw-btn-icon, header .tw-btn-icon')?.click(); await wait(700)`],
    ['codeside', `${TO_CODE}; await wait(400); document.querySelectorAll('.code-kind button')[0]?.click(); await wait(600); if (document.querySelector('.app.sidebar-closed')) document.querySelector('main header .tw-btn-icon, .insights header .tw-btn-icon, header .tw-btn-icon')?.click(); await wait(600)`],
    ['analysistags', `document.querySelector('.tag-section .tag-head')?.click(); await wait(150); document.querySelector('.tag-category')?.click(); await wait(150); document.querySelector('.tags-card')?.scrollIntoView({ block: 'start' }); await wait(300)`],
    ['focus', `${TO_INSIGHTS}; ${INSIGHTS_PAGE('Focus')}`],
    ['notes', `${TO_INSIGHTS}; ${INSIGHTS_PAGE('Insights')}`],
    ['achievements', `${TO_INSIGHTS}; ${INSIGHTS_PAGE('Achievements')}`],
    ['reports', `${TO_INSIGHTS}; ${INSIGHTS_PAGE('Reports')}`],
    ['wrapped', `${TO_INSIGHTS}; document.querySelector('.insights-wrapped')?.click(); await wait(800); window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })); await wait(1800)`],
    ['wrappedrecap', `${TO_INSIGHTS}; document.querySelector('.insights-wrapped')?.click(); await wait(800); [...document.querySelectorAll('.wrapped-dots button')].at(-1)?.click(); await wait(900)`],
    ['judgehome', `${TO_JUDGE}; document.querySelector('.judge-home-item')?.click(); await wait(400)`],
    ['compare', `${TO_JUDGE}; document.querySelector('.judge-home-item')?.click(); await wait(300); document.querySelector('.judge-start-actions .tw-btn-primary')?.click(); await wait(400)`],
    ['battle', `${TO_JUDGE}; document.querySelector('.judge-home-item')?.click(); await wait(300); document.querySelector('.judge-new-battle')?.click(); await wait(400)`],
    ['battledown', `document.querySelectorAll('.judge-scroll').forEach((e) => { e.scrollTop = e.scrollHeight }); await wait(300)`],
    ['board', `${TO_JUDGE}; document.querySelector('.judge-board-item')?.click(); await wait(500)`]
  ]
  const escape = async (): Promise<void> => {
    for (const type of ['keyDown', 'keyUp'] as const) win.webContents.sendInputEvent({ type, keyCode: 'Escape' })
    await js(`await wait(300)`)
  }
  const again = async (startWith: 'chat' | 'page', theme: string): Promise<void> => {
    await js(`localStorage.setItem('twilight.theme', '${theme}'); localStorage.setItem('twilight.startWith', '${startWith}');
      ${process.env.TWILIGHT_SHOWCASE_EXTRAS ? `localStorage.setItem('twilight.extras', ${JSON.stringify(process.env.TWILIGHT_SHOWCASE_EXTRAS)})` : ''}`)
    const loaded = new Promise((r) => win.webContents.once('did-finish-load', () => r(null)))
    win.webContents.reload()
    await loaded
    await js(`${PLAIN_PAGE}; for (let i = 0; i < 200 && document.body.dataset.ready !== '1'; i++) await wait(25); await wait(700)`)
  }
  for (const theme of only ?? THEMES.map((t) => t.id)) {
    // Each theme from a start of its own: the page keeps the scene of the theme it began with.
    await again('chat', theme)
    const hard: string[] = []
    const look = async (page: string): Promise<void> => {
      await shot(`${theme}-${page}`)
      hard.push(...((await js(`return ${LOW_CONTRAST}`)) as string[]).map((x) => `${page}: ${x}`))
    }
    for (const [name, go] of surfaces) {
      // "top" is the chat scrolled up, "storytop" the story, so what comes before them is walked to as well.
      if (!wanted(name) && !(name === 'chat' && wanted('top')) && !(name === 'code' && (wanted('story') || wanted('storytop'))) && !(name === 'story' && wanted('storytop'))) continue
      await js(go)
      if (wanted(name)) await look(name)
    }
    for (const [name, go] of over) {
      if (!pages?.includes(name)) continue
      await js(go)
      await look(name)
      await escape()
    }
    // Only when named (or all of them as "states"): the cards and sheets of Code and Story, each from a page of its own.
    for (const [name, side, changed, open] of statePages(ids)) {
      if (!pages?.includes(name) && !pages?.includes('states')) continue
      code.showcaseView(ids[side], () => ({}))
      await again('chat', theme)
      await js(`${TO_CODE}; await wait(400); document.querySelectorAll('.code-kind button')[${side === 'story' ? 1 : 0}]?.click(); await wait(600)`)
      code.showcaseView(ids[side], changed)
      await js(`await wait(300); ${open}`)
      await look(name)
      // What is longer than its place: the rest of it, two more pictures at most.
      for (let i = 2; i <= 3; i++) {
        const more = await js(`const all = [...document.querySelectorAll('dialog[open], .composer-wrap section, .composer-wrap, .story-panel-doc, .story-panel, .code-pending, .story-panel *')].filter((e) => e.scrollHeight > e.clientHeight + 8 && e.clientHeight > 60 && /auto|scroll/.test(getComputedStyle(e).overflowY));
          const e = all.find((x) => x.scrollTop + x.clientHeight < x.scrollHeight - 8); if (!e) return false; e.scrollTop += e.clientHeight - 40; await wait(200); return true`)
        if (!more) break
        await look(`${name}${i}`)
      }
      if (name.startsWith('storypanel')) await js(`document.querySelector('.story-panel-open')?.click()`)
    }
    // Only when named: a backup about to be put back (a made-up one, in the throwaway folder), and models llama.cpp has loaded.
    if (pages?.includes('backup')) {
      if (!(await backups.listBackups()).length) await backups.createBackup('manual')
      await again('chat', theme)
      await js(`document.querySelector('.rail [data-rail="settings"]').click(); await wait(400); document.querySelectorAll('.settings-nav-item')[2]?.click();
        for (let i = 0; i < 100 && !document.querySelector('.backup-item'); i++) await wait(50);
        document.querySelector('.backup-item .tw-btn-sm')?.click(); document.querySelector('.backup-list')?.scrollIntoView({ block: 'end' }); await wait(400)`)
      await look('backup')
    }
    if (pages?.includes('loadedmodels')) {
      await js(`if (!document.querySelector('.settings-nav-item')) document.querySelector('.rail [data-rail="settings"]').click(); await wait(400); document.querySelectorAll('.settings-nav-item')[11]?.click(); await wait(8000)`)
      const as = await localState()
      const GB = 1024 ** 3
      win.webContents.send('twilight:localModels', {
        ...as,
        folder: 'D:\\Models',
        engine: { ...as.engine, version: 'b12015', kind: 'vulkan', previous: 'b11980', running: true, port: 1, checked: Date.now(), loaded: [{ id: 'gull-point-8b-instruct-Q4_K_M', state: 'loaded', ctx: 32_768, gpu: 6.4 * GB, ram: 1.2 * GB }, { id: 'lamp-3b-Q8_0', state: 'sleeping', ctx: 8192, gpu: 3.1 * GB, ram: 0 }] }
      })
      await js(`await wait(400); document.querySelector('.local-loaded')?.scrollIntoView({ block: 'center' }); await wait(300)`)
      await look('loadedmodels')
    }
    // Only when named: every Settings page by its place in the list, and every step of the first start.
    if (pages?.includes('settingsall')) {
      await js(`if (!document.querySelector('.settings-nav-item')) document.querySelector('.rail [data-rail="settings"]').click(); await wait(400)`)
      const count = (await js(`return document.querySelectorAll('.settings-nav-item').length`)) as number
      for (let i = 0; i < count; i++) {
        await js(`document.querySelectorAll('.settings-nav-item')[${i}].click(); await wait(${i === 11 ? 8000 : 700})`)
        await look(`settings${String(i).padStart(2, '0')}`)
      }
    }
    if (pages?.includes('welcome')) {
      await js(`if (!document.querySelector('.settings-nav-item')) document.querySelector('.rail [data-rail="settings"]').click(); await wait(400);
        [...document.querySelectorAll('.settings-nav-item')].at(-1).click(); await wait(400); [...document.querySelectorAll('.settings-content .field-inline .tw-btn')].at(-1)?.click(); await wait(3600)`)
      await look('welcome0')
      await js(`document.querySelector('.wl-begin')?.click(); await wait(900)`)
      for (let i = 1; i <= 4; i++) {
        await look(`welcome${i}`)
        await js(`document.querySelector('.wl-foot .tw-btn-primary')?.click(); await wait(900)`)
      }
    }
    if (wanted('sky') || wanted('empty')) {
      // The Chats button shows the sky by itself; then an empty chat under it.
      await js(`${TO_CHAT}; await wait(1500)`)
      await look('sky')
      win.webContents.focus()
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'N', modifiers: ['control'] })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'N', modifiers: ['control'] })
      await js(`await wait(1800)`)
      await look('empty')
    }
    if (wanted('start')) {
      await again('page', theme)
      await js(`for (let i = 0; i < 100 && !document.querySelector('.start-page'); i++) await wait(50); await wait(1200)`)
      await look('start')
    }
    // Text under 4.5:1 on these pages. (Rescan now stands here in every theme: only flat colours behind text are measured.)
    writeFileSync(join(outDir, `${theme}-contrast.json`), JSON.stringify(hard, null, 1))
  }
  await js(`localStorage.removeItem('twilight.theme'); localStorage.setItem('twilight.startWith', 'chat')`)
}

/**
 * What can be clicked or read but has spilled out of its place: past the window's edge, or out of
 * a box that cuts off what overflows it. A little slack is allowed for borders and focus rings.
 */
export const SPILL = `(() => {
  const out = []
  const name = (el) => (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().replace(/\\s+/g, ' ').slice(0, 40) + ' <' + el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : '') + '>'
  for (const el of document.querySelectorAll('button, select, input, textarea, a, .code-chip, .tw-badge, h1, h2, h3')) {
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue
    // In a strip that scrolls sideways, being out of view is how it's meant to be.
    let rolls = false
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth) rolls = true
    // A whole page that scrolls down shouldn't scroll sideways as well.
    const page = [...document.querySelectorAll('.judge-scroll, .insights-scroll, .page, main *')].find((p) => p.contains(el) && p !== el && p.clientHeight > innerHeight / 2 && p.scrollWidth > p.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(p).overflowX))
    if (page && r.right > page.getBoundingClientRect().left + page.clientWidth + 2) { out.push({ el: name(el), why: 'makes ' + name(page).slice(-40) + ' scroll sideways', right: Math.round(r.right), box: Math.round(page.getBoundingClientRect().left + page.clientWidth) }); continue }
    if (rolls) continue
    if (r.right > innerWidth + 2 || r.left < -2) { out.push({ el: name(el), why: 'past the window', left: Math.round(r.left), right: Math.round(r.right), width: innerWidth }); continue }
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const cs = getComputedStyle(p)
      if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
      const b = p.getBoundingClientRect()
      const scrolls = /auto|scroll/.test(cs.overflowX)
      if (!scrolls && (r.right > b.right + 2 || r.left < b.left - 2)) out.push({ el: name(el), why: 'cut off by ' + name(p), right: Math.round(r.right), box: Math.round(b.right) })
      break
    }
  }
  return out
})()`

/**
 * Visible text that reads at less than 4.5:1 against the background actually behind it, so anything
 * still coloured for another theme shows up.
 */
export const LOW_CONTRAST = `(() => {
  // Mixed colours come back as color(srgb r g b / a), with channels from 0 to 1.
  const rgb = (s) => { const m = (s.match(/[\\d.]+/g) ?? ['0', '0', '0', '0']).map(Number); return s.startsWith('color(') ? [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1] : m }
  const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }
  const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
  const ground = (el) => {
    for (let e = el; e; e = e.parentElement) {
      const c = rgb(getComputedStyle(e).backgroundColor)
      if ((c[3] ?? 1) > 0.5) return c
    }
    return rgb(getComputedStyle(document.body).backgroundColor)
  }
  const bad = []
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement
    if (!n.textContent.trim() || !el || el.closest('.backdrop, [aria-hidden="true"], .rm-hero, .ins-hero, .welcome')) continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height || r.bottom < 0 || r.top > innerHeight) continue
    const s = getComputedStyle(el)
    if (s.visibility === 'hidden' || Number(s.opacity) === 0) continue
    const [a, b] = [lum(rgb(s.color)), lum(ground(el))].sort((x, y) => y - x)
    const ratio = (a + 0.05) / (b + 0.05)
    if (ratio < 4.5) bad.push(el.className.toString().slice(0, 40) + ' "' + n.textContent.trim().slice(0, 24) + '" ' + ratio.toFixed(2))
  }
  return bad
})()`

export function runShowcase(win: BrowserWindow, outDir: string): void {
  mkdirSync(outDir, { recursive: true })
  // TWILIGHT_SHOWCASE_SIZE=900x640 photographs a smaller window, with what spills out of its place listed beside each picture.
  const small = /^(\d+)x(\d+)$/.exec(process.env.TWILIGHT_SHOWCASE_SIZE ?? '')
  win.setContentSize(small ? Number(small[1]) : 1440, small ? Number(small[2]) : 900)
  win.webContents.once('did-finish-load', async () => {
    let server: Server | undefined
    try {
      server = await startServer()
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      providers.saveProvider({
        id: 'demo',
        kind: 'openai',
        name: 'Local server (demo)',
        baseUrl: `${base}/v1`,
        enabled: true,
        labels: { 'demo-writer': 'Demo Writer', 'demo-editor': 'Demo Editor' }
      })
      for (const id of ['ollama', 'lmstudio']) providers.saveProvider({ ...providers.getProvider(id), enabled: false })
      updates.setUpdateSource(`${base}/gh`, '', {})
      chat.setDefaults({ providerId: 'demo', modelId: 'demo-writer', systemPrompt: STORY_PROMPT })
      await providers.listModels(true)
      await updates.check()
      const contents = win.webContents

      // The sidebar: a workspace, a pinned chat, and a few recent ones.
      const coast = db.createFolder('The Lantern Coast')
      workspaces.updateWorkspace(coast.id, { color: 'dusk', description: 'A lighthouse serial', systemPrompt: STORY_PROMPT })
      db.createFolder('Research')
      const say = async (id: string, text: string, title?: string): Promise<void> => {
        chat.send(contents, id, text)
        await idle(id)
        if (title) db.updateConversation(id, { title })
      }
      for (const [text, title] of [
        ['Name the eleven boats of the harbour.', 'Naming the boats'],
        ['How would Grandmother talk? Give me three lines of hers.', "Grandmother's voice"],
        ['Draw me a rough map of the Teeth: the rocks, the channel, and where boats go wrong.', 'Map of the Teeth']
      ] as const) {
        const c = chat.create(coast.id).id
        await say(c, text, title)
      }

      // Split compare: the same storm from two models, B regenerated with the second one.
      const storm = chat.create().id
      await say(storm, 'Write the storm reaching Gull Point, in under 150 words.', 'Two takes on the storm')
      const stormView = chat.cloneIntoSplit(storm)
      chat.updateSettings(storm, { modelId: 'demo-editor' }, 'b')
      chat.regenerate(contents, storm, stormView.path.at(-1)!.id, 'b')
      await idle(storm)

      // The main chat, last so it sits on top: a scene, then a reply with choices.
      const main = chat.create(coast.id).id
      chat.updateSettings(main, { choiceCards: true, choicePlain: true, choiceInstructions: false })
      await say(main, 'Open on the lighthouse at dusk. Wren is eleven and counts everything.', 'The lighthouse at Gull Point')
      await say(main, "She notices a second light out on the water that shouldn't be there.")
      db.fileConversation(main, { pinned: 1 })

      // The Judge, on the two storms.
      const verdict = judge.runJudge(contents, {
        title: 'Two takes on the storm',
        passageA: REPLIES['Write the storm reaching Gull Point, in under 150 words.'],
        passageB: STORM_B,
        labelA: 'Demo Writer',
        labelB: 'Demo Editor',
        authorPrompt: 'Write the storm reaching Gull Point, in under 150 words.',
        systemPrompt: STORY_PROMPT,
        contextDocs: [],
        extraInstructions: '',
        judgeProviderId: 'demo',
        judgeModelId: 'demo-editor',
        effort: null,
        rubricId: 'general-fiction',
        bothOrders: true
      })
      for (let i = 0; i < 400 && judge.getJudgment(verdict.id).runs.some((r) => r.status === 'streaming'); i++) await wait(25)

      // Writing: a chapter and its notes.
      await docs.createDocFolder('The Lantern Coast')
      const ch1 = await docs.createDoc('Chapter 1', 'The Lantern Coast')
      await docs.writeDoc(ch1.path, CHAPTER_ONE)
      const ch2 = await docs.createDoc('Chapter 2', 'The Lantern Coast')
      await docs.writeDoc(ch2.path, '# Green Light\n\nThe tenth boat came in after midnight.\n')
      const notes = await docs.createDoc('Characters', 'The Lantern Coast')
      await docs.writeDoc(notes.path, '# Characters\n\n- **Wren**, eleven. Counts everything.\n- **Grandmother**, kept the light for forty years.\n')

      // Insights: a few chapters, read once as the baseline, then an invented month of writing.
      const chapters: { path: string; words: number }[] = [ch1, ch2].map((d) => ({ path: d.path, words: 0 }))
      for (let n = 3; n <= 8; n++) {
        const doc = await docs.createDoc(`Chapter ${n}`, 'The Lantern Coast')
        await docs.writeDoc(doc.path, demoChapter(n))
        chapters.push({ path: doc.path, words: demoChapter(n).split(/\s+/).filter(Boolean).length })
      }
      await insights.scan()
      await insights.setCharacters([
        { name: 'Wren', aliases: [], color: '#c4a0ff' },
        { name: 'Grandmother', aliases: [], color: '#ffb48a' },
        { name: 'Rowan', aliases: [], color: '#7dd3fc' }
      ])
      const h = db.handle()
      const today = new Date()
      for (let i = 34; i >= 0; i--) {
        if ([3, 9, 10, 17, 24, 25, 31].includes(i)) continue
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
        const words = Math.round(600 + ((i * 7919) % 2300) + (d.getDay() % 6 === 0 ? 1400 : 0))
        h.prepare('INSERT OR REPLACE INTO writing_days (day, written, removed) VALUES (?, ?, 0)').run(insights.dayOf(d), words)
      }
      db.kvSet('insights.since', insights.dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 34)))
      // The weekday grid agrees with the hours: evenings, a little more at the weekend.
      const hours = [120, 40, 0, 0, 0, 0, 0, 80, 300, 420, 380, 260, 180, 220, 310, 290, 340, 520, 760, 1480, 2210, 2650, 1890, 640]
      db.kvSet('insights.hours', hours)
      db.kvSet('insights.weekHours.v1', { since: insights.dayOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 34)), cells: Array.from({ length: 168 }, (_, i) => Math.round((hours[i % 24] * [1.7, 0.7, 0.9, 0.6, 0.8, 0.9, 1.4][Math.floor(i / 24)]) / 7)) })
      // The days were written straight into the database, so the summary is told to count again.
      await insights.setCharacters(insights.getCharacters())
      await insights.scan()
      insightsAi.setConfig({ providerId: 'demo', modelId: 'demo-editor', effort: null, parallel: 3 })
      await insightsAi.runStory('quick')
      await insightsAi.runFocus()
      await insightsAi.runNotes()
      const kept = db.kvGet<{ story: StoryAnalysis[] }>('insights.ai.history')
      if (kept) db.kvSet('insights.ai.history', { ...kept, story: [demoDeepScan(chapters.filter((c) => c.words > 0)), ...kept.story] })
      // Wrapped, as it is each December, with a writer type already named.
      const year = today.getFullYear()
      wrapped.setWrappedClock(() => new Date(year, 11, 15, 20))
      db.kvSet(wrapped.writerTypeKey(year), { title: 'The Lamp Keeper', why: 'Steady evenings, a long run of them, and a story that never takes its eyes off the sea.', model: 'demo-editor', at: Date.now() })

      win.webContents.reload()
      await new Promise((r) => win.webContents.once('did-finish-load', () => r(null)))
      await wait(900)
      const shot = async (name: string): Promise<void> => {
        await wait(500)
        const image = await win.webContents.capturePage()
        writeFileSync(join(outDir, `${name}.png`), image.toPNG())
        if (small) writeFileSync(join(outDir, `${name}.spill.json`), JSON.stringify(await win.webContents.executeJavaScript(SPILL), null, 1))
      }
      const js = (code: string): Promise<unknown> => win.webContents.executeJavaScript(`(async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms)); ${code} })()`)

      await js(`localStorage.setItem('twilight.hideCacheBar', '1'); window.dispatchEvent(new Event('twilight-cachebar'))
        ${PLAIN_PAGE}`)
      // TWILIGHT_SHOWCASE_THEMES=1 photographs every theme instead, on thirteen surfaces, to check them by eye.
      if (process.env.TWILIGHT_SHOWCASE_THEMES) {
        const ids = await demoSessions()
        await themeTour(win, js, shot, ch1.path, outDir, ids)
        writeFileSync(join(outDir, 'showcase.json'), JSON.stringify({ ok: true }))
        return
      }

      await js(`[...document.querySelectorAll('.tw-conv')].find((r) => r.textContent.includes('The lighthouse at Gull Point'))?.click(); await wait(600); const t = document.querySelector('.thread'); if (t) t.scrollTop = t.scrollHeight`)
      await shot('chat')

      await js(`[...document.querySelectorAll('.tw-conv')].find((r) => r.textContent.includes('Two takes on the storm'))?.click()`)
      await shot('split')

      await js(`document.querySelector('[data-mode="judge"]').click(); await wait(300); [...document.querySelectorAll('.judgment-item')][0]?.click()`)
      await shot('judge')

      await js(`
        document.querySelector('[data-mode="write"]').click()
        await wait(400)
        document.querySelector('.doc-item[data-path="${ch1.path}"]')?.click()
        for (let i = 0; i < 300 && !(window.__twilightEditor && window.__twilightEditor.state.doc.toString().includes('Wren counted')); i++) await wait(10)
        const v = window.__twilightEditor
        const text = v.state.doc.toString()
        const from = text.indexOf('Wren counted')
        const to = text.indexOf('trouble with gulls.') + 'trouble with gulls.'.length
        v.focus()
        v.dispatch({ selection: { anchor: from, head: to } })
        await wait(200)
        ;[...document.querySelectorAll('.tw-seltool button')].find((b) => b.textContent === 'Tighten')?.click()
        for (let i = 0; i < 300 && !document.querySelector('.tw-btn-accept'); i++) await wait(10)
      `)
      await shot('writing')

      await js(`${TO_CHAT}; await wait(200); document.querySelector('.rail [data-rail="settings"]').click(); await wait(300);
        [...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.startsWith('Model providers'))?.click(); await wait(300);
        [...document.querySelectorAll('.provider-item')].find((r) => r.textContent.includes('demo'))?.click()`)
      await shot('providers')
      // In a small window every Settings page is photographed too.
      if (small) {
        const pages = (await win.webContents.executeJavaScript(`[...document.querySelectorAll('.settings-nav-item')].map((b) => b.textContent.trim())`)) as string[]
        for (const [i, page] of pages.entries()) {
          await js(`[...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.trim() === ${JSON.stringify(page)})?.click(); await wait(600)`)
          await shot(`settings-${String(i).padStart(2, '0')}-${page.toLowerCase().replace(/[^a-z]+/g, '-')}`)
        }
      }

      const size = win.getSize()
      win.setSize(small ? size[0] : 1800, size[1])
      await js(`[...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.startsWith('Roadmap'))?.click(); await wait(1600)`)
      await shot('roadmap')
      win.setSize(size[0], size[1])
      await wait(300)

      await js(`[...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.startsWith('Updates'))?.click()`)
      await shot('updates')

      // Insights pages, with the achievements notice from the invented month dismissed.
      await js(`document.querySelector('.ach-toast [aria-label="Dismiss"]')?.click(); document.querySelector('[data-mode="insights"]').click(); await wait(600)`)
      await shot('insights')
      await js(INSIGHTS_PAGE('Trends'))
      await shot('trends')
      await js(INSIGHTS_PAGE('Dashboard'))
      await js(`[...document.querySelectorAll('.insights-nav-item')].find((b) => b.textContent.startsWith('Story analysis'))?.click(); await wait(700)
        // The tags, in their sections, with one opened onto its categories and one category onto its kinds.
        document.querySelector('.tag-section .tag-head')?.click(); await wait(150)
        document.querySelector('.tag-category')?.click(); await wait(150)
        document.querySelector('.tags-card')?.scrollIntoView({ block: 'center' }); await wait(300)`)
      await shot('story')
      await js(`[...document.querySelectorAll('.insights-nav-item')].find((b) => b.textContent.startsWith('Characters'))?.click(); await wait(500)`)
      await shot('characters')
      await js(`document.querySelector('.insights-wrapped')?.click(); await wait(800)
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })); await wait(1800)`)
      await shot('wrapped')
      await js(`const dots = document.querySelectorAll('.wrapped-dots button'); dots[dots.length - 1]?.click(); await wait(900)`)
      await shot('wrapped-recap')
      await js(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); await wait(300)`)

      // Split differences on the storm chat.
      await js(`${TO_CHAT}; await wait(300);
        [...document.querySelectorAll('.tw-conv')].find((r) => r.textContent.includes('Two takes on the storm'))?.click(); await wait(600);
        [...document.querySelectorAll('.chat-head button')].find((b) => b.textContent.trim() === 'Differences')?.click(); await wait(400)`)
      await shot('diff')
      await js(`[...document.querySelectorAll('.chat-head button')].find((b) => b.textContent.trim() === 'Differences')?.click()`)

      // The command menu, mid-search.
      await js(`[...document.querySelectorAll('.tw-conv')].find((r) => r.textContent.includes('The lighthouse at Gull Point'))?.click(); await wait(500)`)
      win.webContents.focus()
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'K', modifiers: ['control'] })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'K', modifiers: ['control'] })
      await wait(300)
      await win.webContents.insertText('th')
      await shot('command')
      await js(`document.querySelector('.overlay-backdrop')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)

      // Usage, from the demo chats' replies.
      await js(`document.querySelector('.rail [data-rail="settings"]').click(); await wait(300);
        [...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.startsWith('Usage'))?.click(); await wait(700)`)
      await shot('usage')

      // The document library over the demo manuscript, with a search tried.
      setLibrarySettings({ folders: [join(app.getPath('userData'), 'vault')] })
      await reindexLibrary()
      await js(`[...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.startsWith('Documents'))?.click(); await wait(500);
        const input = document.querySelector('.library-try input');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'who lights the lamps on the bridge');
        input.dispatchEvent(new Event('input', { bubbles: true })); await wait(100);
        document.querySelector('.library-try button').click(); await wait(500);
        // The demo folder sits in the throwaway profile; the picture shows a tidy place for it.
        document.querySelectorAll('.library-folder .folder-path').forEach((e) => (e.textContent = 'Documents\\\\Writing'));
        document.querySelector('.library-card')?.scrollIntoView({ block: 'start' })`)
      await shot('library')

      // The Code tab, and Story mode beside it.
      await demoSessions()
      await js(`${TO_CODE}; await wait(600);
        document.querySelector('.code-tool[data-tool="edit_file"] .code-tool-head')?.click(); await wait(300)`)
      await shot('code')

      // The light theme, Moonlit Paper, on the lighthouse chat.
      await js(`${TO_CHAT}; await wait(300);
        [...document.querySelectorAll('.tw-conv')].find((r) => r.textContent.includes('The lighthouse at Gull Point'))?.click(); await wait(500);
        document.documentElement.dataset.theme = 'moonlit'; await wait(400)`)
      await shot('moonlit')
      await js(`delete document.documentElement.dataset.theme; await wait(200)`)

      // The themes: the Dashboard in six of them, where each one's picture shows best, set side by side.
      await js(`document.querySelector('[data-mode="insights"]').click(); await wait(500); ${INSIGHTS_PAGE('Dashboard')}`)
      const tiles: { name: string; src: string }[] = []
      for (const [theme, name] of [['tomorrow', 'Skyway'], ['fuji', 'Fuji in spring'], ['shrine', 'Floating gate'], ['genkan', 'Genkan'], ['twilight', 'Twilight'], ['moonlit', 'Moonlit Paper']]) {
        await js(`${theme === 'twilight' ? 'delete document.documentElement.dataset.theme' : `document.documentElement.dataset.theme = '${theme}'`}; await wait(350)`)
        tiles.push({ name, src: (await win.webContents.capturePage()).resize({ width: 960 }).toDataURL() })
      }
      await js(`delete document.documentElement.dataset.theme`)
      // A gallery: each window whole, at its own shape, named, under a heading.
      await js(`const page = document.createElement('div'); page.id = 'showcase-grid';
        page.style.cssText = 'position:fixed;inset:0;z-index:999;display:flex;flex-direction:column;justify-content:center;gap:28px;padding:0 44px;background:radial-gradient(120% 80% at 50% 120%, #3a2245, #05060f 70%)';
        const head = document.createElement('div');
        head.textContent = 'Twenty-three themes, light and dark, or your own';
        head.style.cssText = 'text-align:center;font-family:var(--font-serif);font-size:40px;font-weight:600;color:#eceefe;letter-spacing:-.02em';
        page.appendChild(head);
        const grid = document.createElement('div');
        grid.style.cssText = 'display:grid;grid-template-columns:repeat(3,1fr);gap:22px 20px';
        for (const t of ${JSON.stringify(tiles)}) {
          const cell = document.createElement('figure'); cell.style.cssText = 'margin:0;display:flex;flex-direction:column;gap:8px;align-items:center';
          const img = document.createElement('img'); img.src = t.src; img.style.cssText = 'width:100%;aspect-ratio:16/10;object-fit:cover;object-position:top;border-radius:12px;box-shadow:0 18px 40px -12px #000c, 0 0 0 1px #ffffff14';
          const cap = document.createElement('figcaption'); cap.textContent = t.name; cap.style.cssText = 'font-size:15px;font-weight:500;color:#a6abd8';
          cell.append(img, cap); grid.appendChild(cell)
        }
        page.appendChild(grid);
        document.body.appendChild(page); await wait(500)`)
      await shot('themes')
      await js(`document.getElementById('showcase-grid')?.remove()`)

      // The top of a chat: the sky above the first message, and the system prompt under it.
      await js(`${TO_CHAT}; await wait(300);
        [...document.querySelectorAll('.tw-conv')].find((r) => r.textContent.includes('The lighthouse at Gull Point'))?.click(); await wait(900);
        const s = document.querySelector('.thread-scroll'); if (s) s.scrollTop = 0; await wait(400)`)
      await shot('chattop')

      // The sky through the day, on an empty chat: one frame per time (scripts/readme-gifs.cjs makes the GIFs).
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'N', modifiers: ['control'] })
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'N', modifiers: ['control'] })
      await wait(1200)
      for (const time of ['dawn', 'day', 'dusk', 'night']) {
        await js(`document.querySelector('.empty .empty-sky').dataset.sky = '${time}'; await wait(1200)`)
        await shot(`sky-${time}`)
      }
      await js(`document.querySelector('.empty .empty-sky').dataset.sky = 'dusk'; await wait(1200)`)
      // The empty chat moving: the grid drifting and stars twinkling, about three seconds.
      for (let i = 0; i < 36; i++) {
        writeFileSync(join(outDir, `empty-${String(i).padStart(2, '0')}.png`), (await win.webContents.capturePage()).toPNG())
        await wait(70)
      }

      // Last, the hero: the welcome's evening, once the sun has set.
      await js(`document.querySelector('.rail [data-rail="settings"]').click(); await wait(300);
        [...document.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.startsWith('About'))?.click(); await wait(300);
        [...document.querySelectorAll('button')].find((b) => b.textContent === 'Replay the welcome')?.click(); await wait(3600)`)
      await shot('hero')
      writeFileSync(join(outDir, 'showcase.json'), JSON.stringify({ ok: true }))
    } catch (err) {
      writeFileSync(join(outDir, 'showcase.json'), JSON.stringify({ ok: false, error: String(err) }))
    } finally {
      server?.close()
      app.quit()
    }
  })
}
