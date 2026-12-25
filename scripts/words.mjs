// Finds every text that goes through src/shared/words.ts, and holds the translations in lang/ against them.
//
//   node scripts/words.mjs             what is wrong, and how much is still missing in each area
//   node scripts/words.mjs chat        the same for one area, with every missing text and its place
//   node scripts/words.mjs chat --new  writes the missing texts of that area to lang/new.chat.json, to fill in
//   node scripts/words.mjs --take      takes what is filled in there into lang/chat.de.json and the others
//   node scripts/words.mjs --tidy      sorts the files, takes out what nothing uses any more, and writes build/words.nsh and installer/words.h
//
// The build (electron.vite.words.ts) runs the same checks and stops at a fault. A language with missing
// texts is left out of the app, so it's offered only when it's whole.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseAst } from 'rolldown/parseAst'

export const LANGS = ['de', 'es', 'ru', 'zh', 'ja', 'ko']
export const AREAS = ['shared', 'base', 'chat', 'settings', 'insights', 'story', 'code', 'setup']
const FORMS = { de: 2, es: 2, ru: 3, zh: 1, ja: 1, ko: 1 }

/** Which area a source file belongs to. A text used in several is in `shared`. */
export function areaOf(file) {
  const f = file.replace(/^src\//, '')
  if (/^(installer|build)\//.test(f)) return 'setup'
  if (/renderer.*(Story|SessionThread)|main\/code\/(story|takes|trial|restoreReview)|shared\/story/.test(f)) return 'story'
  if (/renderer.*(Code|Engine|Extras|codeStore)|main\/code\/|shared\/(code|extras|mcp)|main\/mcp/.test(f)) return 'code'
  if (/renderer.*(Settings|Section|Welcome|ThemePicker|LocalModel|customTheme)|shared\/(themes|localModels|voice)|main\/(localModels|voice|updates|location|backups|background)/.test(f)) return 'settings'
  if (/nsights|udge|attle|Rubric|Arena|rapped|afterglow|trends|reports/.test(f)) return 'insights'
  return /^(main|shared)/.test(f) ? 'base' : 'chat'
}

// What only a model reads: whole files, or the functions and constants named. A word of the chosen
// language in there would change what is sent, and with it every chat's prompt cache.
const MODEL = {
  'main/chat.ts': 'toolRunner LIBRARY_TOOL fromMcp LOCAL_SUMMARY PASSAGE_RULES',
  'main/code/agent.ts': 'TOOLS changesOf runTool folderProblem',
  'main/code/attached.ts': 'fileNote fileText mediaBlock',
  'main/code/coder.ts': 'openRules STOPPED WEB_OFF missed shownResult coderGate noteFailed runCoder',
  // What goes wrong here can be passed on to the model by a story's helpers (askAside).
  'main/code/engine.ts': 'recap askAside openSource',
  // What a hook said goes on to the model.
  'main/code/hooks.ts': '*',
  // Asks OpenCode a made-up question before it is used.
  'main/code/openCodeSetup.ts': 'tryOut',
  'main/code/openCode.ts': '*',
  'main/code/claudeCode.ts': '*',
  'main/code/extrasRun.ts': 'readyExtras words',
  'main/code/prompt.ts': '*',
  'main/code/story.ts': 'AGENTS_OFF OFFER NO_OFFER',
  'main/code/restoreReview.ts': 'failedStep',
  'main/code/storyAgents.ts': 'consult proposal design whyNot reason',
  'main/code/storyArcs.ts': 'BUILT_IN KINDS arcNote ARC_OVER draftJob',
  'main/code/storyCast.ts': 'partsOf reading asking castNote asked HOUSE_FIXED written CAST_OFF',
  'main/code/storyFolder.ts': 'buildPrompt permissionsText HOUSE NO_GUIDE startingNotes trackingNotes LEVELS',
  'main/code/storyMemory.ts': 'completeNote written chapterNote',
  'main/code/storyOpen.ts': 'openWith openChanged openNote continueNote',
  'main/code/storyReady.ts': 'HOUSE contradictions texts',
  'main/code/storyReview.ts': 'asking reviewNote HOUSE REVIEW_OFF WEIGHTS review',
  'main/code/storyTools.ts': 'STORY_TOOLS goneFrom PAGE ONLY_ADD AT_END SHOWN closed paged whatFailed',
  'main/code/workspace.ts': '*',
  'main/mcp/client.ts': '*',
  // A call of a tool can bring a connection about.
  'main/mcp/index.ts': 'connect callTool',
  // What asks first, and why: kept, and translated where it is drawn (codeWords.ts).
  'main/code/gate.ts': '*',
  // What goes wrong with a picture is told to the model that asked for it.
  'main/images.ts': '*',
  'main/generated.ts': '*',
  'main/battle.ts': 'inputFor',
  'main/insightsAi.ts': 'CATEGORIES withNote PRIVATE_FICTION NOTE_RULE CHUNK_RULES tagRules QUICK_RULES THEME_RULES FOCUS_RULES NOTES_RULES COMBINE_RULES GROUP_RULES ARRANGE_RULES WRITER_RULES styleLines STYLE_RULES',
  'main/judge.ts': 'RULES rubricText buildContent CONTINUE_REPORT summarize',
  'main/scout.ts': 'SCOUT_SYSTEM FINAL_NOTE ask listing',
  'main/writing.ts': 'RULES CONTINUITY_SYSTEM CHECK_TASK ASK_TASK',
  'main/providers/openai.ts': 'roundMessages outcomeText headers openaiMessages toMessages',
  'main/providers/anthropic.ts': 'replyTurns toMessages toolResultsBlock',
  'main/providers/compactionBlocks.ts': '*',
  'main/workspaces.ts': '*',
  'main/wrapped.ts': 'writerTypeFacts',
  'shared/attachments.ts': 'instructionBlock FILE_REMOVED_NOTE',
  'shared/choices.ts': '*',
  'shared/docLibrary.ts': '*',
  'shared/story.ts': 'CAST_ACTING signInAdvice billingProblem',
  // Told to the agent with its refusal as well as to you; code.ts asks for one of them by its words.
  'shared/code.ts': '*',
  // Scripts and file names, no texts.
  'main/voice.ts': 'speak powershell',
  'shared/mcp.ts': '*'
}

const root = resolve(fileURLToPath(import.meta.url), '../..')
const SKIP = /(Checks|e2e|showcase|selftest|bench|testNav|actShots|barCheck|sourceFiles|damaged)\.ts$|\.d\.ts$|shared\/words\.ts$|renderer\/src\/words\.tsx$/
/** What takes a text, and for a counted one the argument that holds its single form. */
const TAKES = { t: 0, key: 0, tx: 0, tn: 2, tnx: 2, counted: 1 }
const SPEAKS = new Set(['t', 'tn', 'tx', 'tnx', 'number', 'date', 'list', 'locale', 'sentences'])

const slash = (p) => p.replaceAll('\\', '/')
const read = (p) => readFileSync(p, 'utf8')

function sources(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name)
    if (e.isDirectory()) sources(path, out)
    else if (/\.tsx?$/.test(e.name) && !SKIP.test(slash(path))) out.push(path)
  }
  return out
}

const literal = (n) => (n?.type === 'Literal' && typeof n.value === 'string' ? n.value : n?.type === 'TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : null)

/** {places} and <marks>, in order, each once. */
export const places = (text) => [...new Set([...text.matchAll(/\{(\w+)\}|<(\w+)>/g)].map((m) => m[1] ?? `<${m[2]}>`))].sort()

/** Every text that is used: its places in the source, and the single form of a counted one. */
export function scan() {
  const texts = new Map()
  const wrong = []
  const add = (text, at, one) => {
    const known = texts.get(text)
    if (known && known.one !== one) wrong.push(`${at}: "${text}" is counted differently in ${known.at[0]}`)
    if (known) known.at.push(at)
    else texts.set(text, { one, at: [at] })
  }
  const look = (code, file, lang, from = 0) => {
    const name = file.replace(/^src\//, '')
    const model = MODEL[name]?.split(' ')
    const inWindow = file.startsWith('src/renderer/') || file.startsWith('installer/')
    const tree = parseAst(code, { lang })
    const line = (at) => from + code.slice(0, at).split('\n').length
    const imported = new Set(file.startsWith('installer/') ? ['t'] : [])
    for (const n of tree.body)
      if (n.type === 'ImportDeclaration' && /words$/.test(n.source.value)) for (const s of n.specifiers) if (s.local) imported.add(s.local.name)
    if (!imported.size) return
    const visit = (n, top, inside) => {
      if (Array.isArray(n)) return n.forEach((x) => visit(x, top, inside))
      if (!n || typeof n !== 'object' || !n.type) return
      const named = (n.type === 'FunctionDeclaration' || n.type === 'VariableDeclarator') && n.id?.name
      if (named && top) inside = n.id.name
      if (/Function/.test(n.type)) top = false
      if (n.type === 'CallExpression' && n.callee.type === 'Identifier' && imported.has(n.callee.name)) {
        const call = n.callee.name
        const at = `${file}:${line(n.start)}`
        if (SPEAKS.has(call) && top && !inWindow) wrong.push(`${at}: ${call}() runs before the language is known. Mark the text with key() and call it where it's shown.`)
        if (SPEAKS.has(call) && (model?.[0] === '*' || model?.includes(inside))) wrong.push(`${at}: ${call}() in ${inside || 'a file'} that a model reads. That stays English in every language.`)
        if (call in TAKES) {
          const text = literal(n.arguments[0])
          if (text !== null) {
            let one
            if (TAKES[call]) {
              one = literal(n.arguments[TAKES[call]]?.properties?.find((p) => (p.key?.name ?? p.key?.value) === 'one')?.value)
              if (one === null) wrong.push(`${at}: "${text}" needs { one: '…' }`)
            }
            if (!text.trim() || text !== text.trim()) wrong.push(`${at}: "${text}" begins or ends with a space, so it's a piece of a sentence`)
            add(text, at, one ?? undefined)
          } else if (call === 'key' || call === 'counted' || n.arguments[0]?.type === 'TemplateLiteral' || n.arguments[0]?.type === 'BinaryExpression') wrong.push(`${at}: ${call}() needs one whole text in quotes, with {places}`)
        }
      }
      for (const k in n) if (k !== 'type' && k !== 'start' && k !== 'end') visit(n[k], top, inside)
    }
    visit(tree.body, true, '')
  }
  for (const path of sources(join(root, 'src'))) {
    const file = slash(relative(root, path))
    const code = read(path)
    if (/words['"]/.test(code)) look(code, file, path.endsWith('x') ? 'tsx' : 'ts')
  }
  // The setup's page: its script, and what stands in elements marked data-t.
  const page = read(join(root, 'installer/ui/index.html'))
  const from = page.lastIndexOf('<script>') + 8
  look(page.slice(from, page.lastIndexOf('</script>')), 'installer/ui/index.html', 'js', page.slice(0, from).split('\n').length - 1)
  const at = (i) => `installer/ui/index.html:${page.slice(0, i).split('\n').length}`
  for (const m of page.matchAll(/ data-t>([^<]+)</g)) add(m[1], at(m.index))
  for (const m of page.matchAll(/ data-t="([\w-]+)"/g)) add(new RegExp(`${m[1]}="([^"]+)"`).exec(page.slice(page.lastIndexOf('<', m.index), page.indexOf('>', m.index)))[1], at(m.index))
  // The classic setup's own texts stand in lang/setup.native.json, by their name in NSIS (in. and un.) or setup.cpp (cpp.).
  for (const text of Object.values(native())) add(text, 'installer/setup.cpp')
  return { texts, wrong }
}

const native = () => JSON.parse(read(join(root, 'lang/setup.native.json')))
const fileOf = (area, lang) => join(root, 'lang', `${area}.${lang}.json`)

/** Each language's texts from its files, and what is wrong with them. */
export function joinAll(used = scan().texts) {
  const wrong = []
  const tables = {}
  for (const lang of LANGS) {
    const table = (tables[lang] = {})
    const from = {}
    for (const area of AREAS) {
      if (!existsSync(fileOf(area, lang))) continue
      const text = read(fileOf(area, lang))
      const here = `lang/${area}.${lang}.json`
      let own
      try {
        own = JSON.parse(text)
      } catch (err) {
        wrong.push(`${here}: ${err.message}`)
        continue
      }
      // JSON.parse keeps the last of two and says nothing.
      const seen = new Set()
      for (const m of text.matchAll(/^ *("(?:[^"\\]|\\.)*") *:/gm)) {
        const key = JSON.parse(m[1])
        if (seen.has(key)) wrong.push(`${here}: "${key}" is there twice`)
        seen.add(key)
      }
      if (seen.size !== Object.keys(own).length) wrong.push(`${here}: every text needs a line of its own (node scripts/words.mjs --tidy)`)
      for (const [key, said] of Object.entries(own)) {
        const say = (what) => wrong.push(`${here}: "${key}" ${what}`)
        if (from[key]) say(`is in lang/${from[key]}.${lang}.json too`)
        from[key] = area
        table[key] = said
        const use = used.get(key)
        if (!use) {
          say("isn't used anywhere")
          continue
        }
        const forms = use.one !== undefined ? said : [said]
        if (!Array.isArray(forms) || forms.length !== (use.one !== undefined ? FORMS[lang] : 1) || forms.some((f) => typeof f !== 'string')) {
          say(use.one !== undefined ? `needs its ${FORMS[lang]} forms: [${'"…", '.repeat(FORMS[lang]).slice(0, -2)}]` : 'needs one text')
          continue
        }
        const want = places(key)
        for (const f of forms) {
          if (!f.trim() || f !== f.trim()) say('is empty, or begins or ends with a space')
          if (f.includes('||')) say('still has its hint')
          // "One chat" may leave out the number.
          const has = places(f)
          if (String(use.one !== undefined ? want.filter((p) => p !== 'n') : want) !== String(use.one !== undefined ? has.filter((p) => p !== 'n') : has)) say(`has other places in "${f}"`)
        }
      }
    }
  }
  const missing = Object.fromEntries(LANGS.map((l) => [l, [...used.keys()].filter((k) => !Object.hasOwn(tables[l], k))]))
  return { tables, missing, wrong }
}

/** The area a text belongs to: its own, or `shared` when several use it. */
const home = (use) => {
  const areas = new Set(use.at.map((a) => areaOf(a.replace(/:\d+$/, ''))))
  return areas.size > 1 ? 'shared' : [...areas][0]
}

/** build/words.nsh: the classic setup's texts, in NSIS' own form. */
function forNsis(tables) {
  const NAMES = { en: 'ENGLISH', de: 'GERMAN', es: 'SPANISHINTERNATIONAL', ru: 'RUSSIAN', zh: 'SIMPCHINESE', ja: 'JAPANESE', ko: 'KOREAN' }
  const quote = (s) => s.replaceAll('$', '$$').replaceAll('"', '$\\"').replaceAll('\n', '$\\r$\\n').replaceAll('{version}', '${VERSION}').replaceAll('{code}', '$R0')
  const lines = ['; Written by scripts/words.mjs --tidy from lang/setup.*.json. Do not edit.', '!macro TasogareWords']
  for (const [name, text] of Object.entries(native())) {
    if (name.startsWith('cpp.')) continue
    const un = name.startsWith('un.')
    // The installer and the uninstaller are built from the same script, and NSIS warns about a text without a use.
    lines.push(un ? '!ifdef BUILD_UNINSTALLER' : name.startsWith('in.') ? '!ifndef BUILD_UNINSTALLER' : '')
    for (const l of ['en', ...LANGS]) lines.push(`LangString ${un ? 'un.' : ''}t${name.replace(/^(un|in)\./, '')} \${LANG_${NAMES[l]}} "${quote(l === 'en' ? text : (tables[l][text] ?? text))}"`)
    lines.push(un || name.startsWith('in.') ? '!endif' : '')
  }
  // NSIS reads a file as UTF-8 only with its mark.
  return `\uFEFF${[...lines.filter(Boolean), '!macroend', ''].join('\r\n')}`
}

/** installer/words.h: the few texts setup.cpp shows by itself, without its page. */
function forCpp(tables) {
  const IDS = { de: '0x07', es: '0x0a', ru: '0x19', zh: '0x04', ja: '0x11', ko: '0x12' }
  const wide = (s) => `L${JSON.stringify(s)}`
  const lines = ['// Written by scripts/words.mjs --tidy from lang/setup.*.json. Do not edit.', '#pragma once', '', "/** Windows' own language, without where it is spoken. */", 'inline int spoken() { return GetUserDefaultUILanguage() & 0x3ff; }', '']
  for (const [name, text] of Object.entries(native()).filter(([n]) => n.startsWith('cpp.')))
    lines.push(`inline const wchar_t* said${name.slice(4)}() {`, '  switch (spoken()) {', ...LANGS.map((l) => `    case ${IDS[l]}: return ${wide(tables[l][text] ?? text)};`), `    default: return ${wide(text)};`, '  }', '}', '')
  return lines.join('\n')
}

/** What is written from the translations for programs that can't read them. */
const written = (tables) => [
  ['build/words.nsh', forNsis(tables)],
  ['installer/words.h', forCpp(tables)]
]

/** Everything that is wrong. What is only missing isn't: that language isn't offered yet. */
export function check() {
  const { texts, wrong } = scan()
  const joined = joinAll(texts)
  const all = [...wrong, ...joined.wrong]
  if (!all.length) for (const [file, text] of written(joined.tables)) if (!existsSync(join(root, file)) || read(join(root, file)).replaceAll('\r', '') !== text.replaceAll('\r', '')) all.push(`${file} is old (node scripts/words.mjs --tidy)`)
  return { texts, ...joined, wrong: all }
}

const write = (file, table) => {
  const keys = Object.keys(table).sort()
  const line = (v) => (Array.isArray(v) ? `[${v.map((x) => JSON.stringify(x)).join(', ')}]` : JSON.stringify(v))
  writeFileSync(file, keys.length ? `{\n${keys.map((k) => `  ${JSON.stringify(k)}: ${line(table[k])}`).join(',\n')}\n}\n` : '{}\n')
}

function main(args) {
  const { texts } = scan()
  const area = args.find((a) => AREAS.includes(a))
  if (args.includes('--take')) {
    for (const a of AREAS) {
      const file = join(root, `lang/new.${a}.json`)
      if (!existsSync(file)) continue
      const filled = JSON.parse(read(file))
      for (const l of LANGS) {
        const own = existsSync(fileOf(a, l)) ? JSON.parse(read(fileOf(a, l))) : {}
        for (const [k, said] of Object.entries(filled)) if (said[l]?.length) own[k] = said[l]
        write(fileOf(a, l), own)
      }
    }
  }
  if (args.includes('--tidy') || args.includes('--take')) {
    for (const a of AREAS)
      for (const l of LANGS)
        if (existsSync(fileOf(a, l))) write(fileOf(a, l), Object.fromEntries(Object.entries(JSON.parse(read(fileOf(a, l)))).filter(([k]) => texts.has(k))))
    for (const [file, text] of written(joinAll(texts).tables)) writeFileSync(join(root, file), text)
  }
  const { missing, wrong } = check()
  const of = (a) => [...texts].filter(([, u]) => home(u) === a)
  if (args.includes('--new') && area) {
    const open = of(area).filter(([k]) => LANGS.some((l) => missing[l].includes(k)))
    writeFileSync(join(root, `lang/new.${area}.json`), `{\n${open.map(([k, u]) => `  ${JSON.stringify(k)}: ${JSON.stringify({ at: u.at[0], ...(u.one !== undefined && { one: u.one }), ...Object.fromEntries(LANGS.map((l) => [l, u.one !== undefined ? [] : ''])) })}`).join(',\n')}\n}\n`)
  }
  for (const w of wrong) console.log(w)
  for (const a of area ? [area] : AREAS) {
    const mine = of(a)
    console.log(`${a}: ${mine.length} texts, missing ${LANGS.map((l) => `${l} ${mine.filter(([k]) => missing[l].includes(k)).length}`).join(', ')}`)
    if (area) for (const [k, u] of mine) if (LANGS.some((l) => missing[l].includes(k))) console.log(`  ${u.at[0]}  ${k}`)
  }
  if (wrong.length) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
