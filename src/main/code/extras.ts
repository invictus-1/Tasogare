import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { secretFile, stripHidden } from '@shared/code'
import type { ExtraDetail, ExtraKind, ExtraView } from '@shared/extras'
import type { StoryRunner } from '@shared/story'
import { kvGet, kvSet } from '../db'
import { how, servers } from '../mcp'
import type { HttpOptions, StdioOptions } from '../mcp/client'
import * as ws from './workspace'
import { extraName } from '@shared/codeWords'
import { again, key, t, tn } from '@shared/words'

// What a project, your user folder or Tasogare's Settings have for a coding session besides the
// engine's own tools (extrasRun.ts puts them to work). Claude Code and OpenCode would each load
// what they find by themselves, and some of it runs programs without asking. So neither is allowed
// to: Tasogare reads the same files, shows you what is in each, and hands over only what you turned
// on in that folder.
//
// Turning one on is agreeing to exactly what you were shown: what is kept is a fingerprint of it,
// so one that has changed since is off until you have looked again.

export interface Hook {
  event: string
  matcher: string
  command: string
  shell: 'bash' | 'powershell'
  seconds: number
  /** The plugin's folder, when a plugin brought it. */
  plugin?: string
}

export type Use =
  | { kind: 'skill'; folder: string; body: string; files: Map<string, string>; asked: boolean }
  | { kind: 'helper'; system: string; tools: string[] | null; model?: string }
  | { kind: 'server'; own: string | null; options: StdioOptions | HttpOptions | null }
  | { kind: 'hooks'; hooks: Hook[] }
  | { kind: 'plugin'; path: string }

export interface Extra {
  id: string
  kind: ExtraKind
  name: string
  description: string
  from: string
  /** What you are shown in its place, where Tasogare named it. The name itself is kept, and the description goes to the model. */
  shown?: { name?: string; description?: string }
  seen: string
  parts: { name: string; text: string }[]
  problem?: string
  only?: StoryRunner
  use: Use
}

// ——— Reading what is there ———

let home: () => string | null = () => (process.env.TWILIGHT_E2E || process.env.TWILIGHT_SHOWCASE ? null : homedir())
/** The suite's stand-in for your user folder; without one it looks at nobody's. */
export function useTestHome(folder: string | null): void {
  home = () => folder
}

const MAX_FILES = 200
const MAX_BYTES = 2_000_000
const IGNORED = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv'])
const BIG = key('It is too big for Tasogare to look over, so it stays off.')

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const object = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const line = (text: string, max = 400): string => stripHidden(text).replace(/\s+/g, ' ').trim().slice(0, max)
const safeName = (text: string): string => stripHidden(text).trim().replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
const fingerprint = (parts: unknown): string => createHash('sha256').update(JSON.stringify(parts)).digest('hex')

/** A place extras are kept: the project, your user folder, or a plugin's folder. */
interface Place {
  root: string
  /** In English whatever the language: what you turned on is remembered by it. */
  label: string
  /** The same for a person, where it isn't just the label in their language. */
  shown?: string
  /** The project's own files, where a link may not lead out of the folder. */
  project: boolean
  plugin?: string
}

function at(place: Place, rel: string): string | null {
  try {
    const full = place.project ? ws.inside(place.root, rel) : join(place.root, rel)
    return existsSync(full) ? full : null
  } catch {
    return null
  }
}

function text(place: Place, rel: string): string | null {
  const full = at(place, rel)
  try {
    return full && statSync(full).isFile() && statSync(full).size <= MAX_BYTES ? readFileSync(full, 'utf8') : null
  } catch {
    return null
  }
}

function names(place: Place, rel: string): { name: string; folder: boolean }[] {
  const full = at(place, rel)
  try {
    return full ? readdirSync(full, { withFileTypes: true }).filter((e) => !e.isSymbolicLink()).map((e) => ({ name: e.name, folder: e.isDirectory() })).sort((a, b) => (a.name < b.name ? -1 : 1)) : []
  } catch {
    return []
  }
}

/** Every file in a folder: its text, or its size and fingerprint when it isn't text. Null when there is too much of it. */
function folderFiles(folder: string): { name: string; text: string | null; mark: string }[] | null {
  const out: { name: string; text: string | null; mark: string }[] = []
  let bytes = 0
  const walk = (dir: string): boolean => {
    for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = join(dir, e.name)
      const name = relative(folder, full).split(sep).join('/')
      if (e.isSymbolicLink() || IGNORED.has(e.name) || (!e.isDirectory() && secretFile(name))) continue
      if (e.isDirectory()) {
        if (!walk(full)) return false
        continue
      }
      bytes += lstatSync(full).size
      if (out.length >= MAX_FILES || bytes > MAX_BYTES) return false
      const data = readFileSync(full)
      out.push({ name, text: data.includes(0) ? null : data.toString('utf8'), mark: createHash('sha256').update(data).digest('hex') })
    }
    return true
  }
  return walk(folder) ? out : null
}

/**
 * The few shapes of YAML that stand at the top of a skill or a helper: a value, a quoted one, a
 * block of text, a list, and one level of names and values. Anything else is left out.
 */
export function frontmatter(source: string): { fields: Record<string, unknown>; body: string } {
  const plain = source.replace(/^﻿/, '').replace(/\r\n/g, '\n')
  const found = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(plain)
  if (!found) return { fields: {}, body: plain.trim() }
  const value = (raw: string): unknown => {
    const v = raw.trim()
    if (/^".*"$/.test(v))
      try {
        return JSON.parse(v)
      } catch {
        return v.slice(1, -1)
      }
    if (/^'.*'$/.test(v)) return v.slice(1, -1).replace(/''/g, "'")
    if (/^\[.*\]$/.test(v)) return v.slice(1, -1).split(',').map((x) => value(x)).filter((x) => x !== '')
    const bare = v.replace(/\s+#.*$/, '')
    return bare === 'true' ? true : bare === 'false' ? false : bare
  }
  const fields: Record<string, unknown> = {}
  const lines = found[1].split('\n')
  for (let i = 0; i < lines.length; i++) {
    const head = /^([\w-]+):(?:\s+(.*)|)$/.exec(lines[i])
    if (!head) continue
    const [, key, rest = ''] = head
    const under: string[] = []
    while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || /^-\s/.test(lines[i + 1]) || !lines[i + 1].trim())) under.push(lines[++i])
    if (/^[|>][+-]?$/.test(rest.trim())) fields[key] = under.map((l) => l.trim()).join(rest.trim().startsWith('|') ? '\n' : ' ').trim()
    else if (rest.trim()) fields[key] = under.some((l) => l.trim()) && !/^["'[]/.test(rest.trim()) ? [rest, ...under].map((l) => l.trim()).join(' ').trim() : value(rest)
    else if (under.some((l) => /^\s*-\s/.test(l))) fields[key] = under.flatMap((l) => (/^\s*-\s+(.*)$/.exec(l) ? [value(/^\s*-\s+(.*)$/.exec(l)![1])] : []))
    else fields[key] = Object.fromEntries(under.flatMap((l) => (/^\s+["']?([\w*-]+)["']?:\s+(.*)$/.exec(l) ? [[/^\s+["']?([\w*-]+)["']?:\s+(.*)$/.exec(l)![1], value(/:\s+(.*)$/.exec(l)![1])]] : [])))
  }
  return { fields, body: plain.slice(found[0].length).trim() }
}

/** JSON as settings files are written: with comments, and commas before a closing bracket. */
export function loose(source: string | null): Record<string, unknown> {
  if (!source) return {}
  try {
    const bare = source.replace(/^﻿/, '').replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('"') ? m : ' '))
    return object(JSON.parse(bare.replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, (m) => (m === ',' ? '' : m))))
  } catch {
    return {}
  }
}

const made = (kind: ExtraKind, place: Place, key: string, x: Omit<Extra, 'id' | 'kind' | 'from' | 'seen'> & { mark?: unknown }): Extra => {
  const { mark, ...rest } = x
  return { ...rest, id: `${kind}:${place.label}:${key}`, kind, from: place.shown ?? t(place.label), seen: fingerprint([kind, place.label, key, mark ?? rest.parts]) }
}

function skills(place: Place, dir: string): Extra[] {
  return names(place, dir).flatMap(({ name: entry, folder }): Extra[] => {
    const rel = `${dir}/${entry}`
    const source = folder ? text(place, `${rel}/SKILL.md`) : null
    if (source === null) return []
    const path = at(place, rel)!
    const files = folderFiles(path)
    const { fields, body } = frontmatter(source)
    return [
      made('skill', place, rel, {
        name: safeName(str(fields.name) || entry) || 'skill',
        description: line(str(fields.description) || body, 600),
        parts: (files ?? [{ name: 'SKILL.md', text: source }]).map((f) => ({ name: f.name, text: f.text ?? t('(not text)') })),
        mark: files?.map((f) => [f.name, f.mark]) ?? source,
        ...(files ? {} : { problem: t(BIG) }),
        use: { kind: 'skill', folder: path, body, files: new Map((files ?? []).flatMap((f) => (f.text === null || f.name === 'SKILL.md' ? [] : [[f.name, f.text]]))), asked: fields['disable-model-invocation'] === true }
      })
    ]
  })
}

/** A command kept as one file (.claude/commands): a skill you call by its name. */
function commands(place: Place, dir: string, under = ''): Extra[] {
  return names(place, `${dir}${under && `/${under}`}`).flatMap(({ name: entry, folder }): Extra[] => {
    const rel = `${dir}/${under && `${under}/`}${entry}`
    if (folder) return under.split('/').length > 3 ? [] : commands(place, dir, `${under && `${under}/`}${entry}`)
    const source = entry.toLowerCase().endsWith('.md') ? text(place, rel) : null
    if (source === null) return []
    const { fields, body } = frontmatter(source)
    return [
      made('skill', place, rel, {
        name: safeName(`${under && `${under}-`}${entry.slice(0, -3)}`) || 'command',
        description: line(str(fields.description) || body, 600),
        parts: [{ name: entry, text: source }],
        use: { kind: 'skill', folder: dirname(at(place, rel)!), body, files: new Map(), asked: true }
      })
    ]
  })
}

// What other names for a tool mean here. A helper may only be held to fewer tools, never given more.
const TOOL_NAMES: Record<string, string[]> = {
  read: ['Read'], list: ['Glob'], ls: ['Glob'], glob: ['Glob'], grep: ['Grep'], search: ['Grep'],
  edit: ['Edit', 'Write'], multiedit: ['Edit'], write: ['Edit', 'Write'], patch: ['Edit', 'Write'],
  bash: ['PowerShell'], shell: ['PowerShell'], powershell: ['PowerShell'], webfetch: ['WebFetch'], websearch: ['WebSearch']
}
const ALL_TOOLS = [...new Set(Object.values(TOOL_NAMES).flat())]
const known = (name: string): string[] => TOOL_NAMES[name.replace(/\(.*$/, '').trim().toLowerCase()] ?? []

/** The tools a helper's file holds it to; null for all of them. */
function heldTo(fields: Record<string, unknown>): string[] | null {
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.map(str) : str(v).split(/,(?![^(]*\))/)).map((x) => x.trim()).filter(Boolean)
  let allowed = [...ALL_TOOLS]
  if (Array.isArray(fields.tools) || typeof fields.tools === 'string') {
    const named = list(fields.tools)
    if (!named.includes('*')) allowed = [...new Set(named.flatMap(known))]
  }
  const off = [...list(fields.disallowedTools)]
  for (const [name, say] of [...Object.entries(Array.isArray(fields.tools) ? {} : object(fields.tools)), ...Object.entries(object(fields.permission)), ...Object.entries(object(fields.permissions))])
    if (say === false || say === 'deny') off.push(...(name === '*' ? ALL_TOOLS : [name]))
  // OpenCode's own lists put a "*: deny" first and then what is allowed after all.
  const back = Object.entries({ ...(Array.isArray(fields.tools) ? {} : object(fields.tools)), ...object(fields.permission) }).flatMap(([name, say]) => (say === true || say === 'allow' ? known(name) : []))
  const gone = new Set(off.flatMap((n) => (ALL_TOOLS.includes(n) ? [n] : known(n))).filter((n) => !back.includes(n)))
  allowed = allowed.filter((n) => !gone.has(n))
  return allowed.length === ALL_TOOLS.length ? null : allowed
}

function helpers(place: Place, dir: string): Extra[] {
  return names(place, dir).flatMap(({ name: entry, folder }): Extra[] => {
    const source = !folder && entry.toLowerCase().endsWith('.md') ? text(place, `${dir}/${entry}`) : null
    if (source === null) return []
    const { fields, body } = frontmatter(source)
    const name = safeName(str(fields.name) || entry.slice(0, -3))
    const system = stripHidden(body).slice(0, 60_000)
    const none = !name || !system ? t('It has no instructions in it.') : fields.mode === 'primary' ? t('It is made to be talked to, not sent to do something.') : undefined
    return [
      made('helper', place, `${dir}/${entry}`, {
        name: name || entry,
        // In English for the model, which is told of its helpers by this.
        description: line(str(fields.description) || `A helper called ${name}`, 600),
        ...(str(fields.description) ? {} : { shown: { description: line(t('A helper called {name}', { name }), 600) } }),
        parts: [{ name: entry, text: source }],
        ...(none ? { problem: none } : {}),
        use: { kind: 'helper', system, tools: heldTo(fields), model: /^(opus|sonnet|haiku|fable)$/.exec(str(fields.model))?.[0] }
      })
    ]
  })
}

/** Settings that change what a program runs or loads, whatever its command says. */
const STEERS = /^(node_options|node_path|path|pathext|comspec|pythonpath|pythonstartup|pythonhome|rubyopt|perl5opt|java_tool_options|_java_options|ld_preload|nodefaultcurrentdirectoryinexepath|bun_\w+|dyld_\w+)$/i

/** What a server is given, with the values that may be keys left out. */
const hushed = (o: StdioOptions | HttpOptions): string =>
  o.kind === 'stdio'
    ? [t('Runs: {what}', { what: [o.command, ...o.args].join(' ') }), ...Object.keys(o.env).map((k) => t("With {k} set (its value isn't shown)", { k }))].join('\n')
    : [t('Connects to: {url}', { url: o.url }), ...Object.keys(o.headers).map((k) => t("Sends {k} (its value isn't shown)", { k }))].join('\n')

function projectServers(place: Place, file: string, list: Record<string, unknown>): Extra[] {
  return Object.entries(list).flatMap(([name, raw]): Extra[] => {
    const s = object(raw)
    if (!safeName(name) || s.disabled === true || s.enabled === false) return []
    // Claude Code writes a program and its arguments apart, OpenCode in one list.
    const whole = Array.isArray(s.command) ? s.command.map(str) : [str(s.command), ...(Array.isArray(s.args) ? s.args.map(str) : [])]
    const fill = (v: string): string => (place.plugin ? v.replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, place.plugin) : v)
    const values = (v: unknown): Record<string, string> => Object.fromEntries(Object.entries(object(v)).map(([k, x]) => [k, fill(typeof x === 'number' || typeof x === 'boolean' ? String(x) : str(x))]))
    const options: StdioOptions | HttpOptions = s.url
      ? { kind: 'http', url: str(s.url), headers: values(s.headers) }
      : { kind: 'stdio', command: fill(whole[0]), args: whole.slice(1).map(fill), cwd: place.plugin ?? place.root, env: values(s.env ?? s.environment) }
    const filled = JSON.stringify(options)
    // What a program is told to run is as much the server as the command is, so it is shown and watched too.
    const used = options.kind === 'stdio' ? scripts(place, options.cwd ?? place.root, [options.command, ...options.args, ...Object.values(options.env)].map((a) => `"${a}"`).join(' ')) : []
    const problem =
      options.kind === 'http' && !(/^https?:\/\/\S+$/i.test(options.url) && URL.canParse(options.url))
        ? t("Its address can't be used.")
        : options.kind === 'stdio' && !options.command
          ? t("It doesn't say what to run.")
          : /\$\{|\{env:|\{file:/.test(filled)
            ? t('It takes values from this PC. Add it in Settings, Tools instead, where a key is kept safely.')
            : options.kind === 'stdio' && Object.keys(options.env).some((k) => STEERS.test(k))
              ? t('It sets {what}, which changes what runs beyond what it shows. Add it in Settings, Tools instead if you trust it.', { what: Object.keys(options.env).find((k) => STEERS.test(k)) ?? '' })
            : str(s.type) === 'sse'
              ? t("It speaks an older way of connecting that Tasogare doesn't.")
              : stripHidden(filled) !== filled
                ? t("It holds characters that can't be seen.")
                : undefined
    return [
      made('server', place, `${file}:${name}`, {
        name: line(name, 60),
        description: options.kind === 'stdio' ? line([options.command, ...options.args].join(' '), 200) : line(options.url, 200),
        parts: [{ name: file, text: hushed(options) }, ...used],
        mark: used.length ? [filled, used] : filled,
        ...(problem ? { problem } : {}),
        use: { kind: 'server', own: null, options }
      })
    ]
  })
}

/** The servers you added in Settings, which a folder can be given too. */
const ownServers = (): Extra[] =>
  servers()
    .filter((s) => s.enabled)
    .map((s) => ({
      id: `server:settings:${s.id}`,
      kind: 'server',
      name: s.name,
      description: s.kind === 'stdio' ? line([s.command, ...s.args].join(' '), 200) : line(s.url, 200),
      from: t('Settings, Tools'),
      seen: fingerprint(how(s)),
      parts: [{ name: s.name, text: hushed(s.kind === 'stdio' ? { kind: 'stdio', command: s.command, args: s.args, cwd: s.cwd, env: Object.fromEntries(s.envKeys.map((k) => [k, ''])) } : { kind: 'http', url: s.url, headers: Object.fromEntries(s.headerKeys.map((k) => [k, ''])) }) }],
      use: { kind: 'server', own: s.id, options: null }
    }))

/** The moments of a session Tasogare runs a hook at. */
export const HOOK_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']
const WHEN: Record<string, string> = { SessionStart: key('When a conversation begins'), UserPromptSubmit: key('With each message you send'), Stop: key('When the agent is done') }

/** Files that hold code a command can run. */
const CODE_FILE = /\.(ps1|psm1|psd1|bat|cmd|exe|com|sh|bash|zsh|js|cjs|mjs|ts|cts|mts|py|pyw|rb|pl|php|lua|jar|vbs|wsf|dll)$/i

/** The files a command names that are here to be read, so a change to a script counts as a change to its hook. */
function scripts(place: Place, root: string, command: string): { name: string; text: string }[] {
  const said = command.replace(/\$\{?(env:)?CLAUDE_PROJECT_DIR\}?|%CLAUDE_PROJECT_DIR%/gi, () => root).replace(/\$\{?(env:)?CLAUDE_PLUGIN_ROOT\}?|%CLAUDE_PLUGIN_ROOT%/gi, () => place.plugin ?? root)
  const words = [...said.matchAll(/"([^"]+)"|'([^']+)'|([^\s"';|&()<>]+)/g)].map((m) => m[1] ?? m[2] ?? m[3])
  const out: { name: string; text: string }[] = []
  // With the folder's name filled in, a quoted piece and what follows it are one path: "$DIR"/x.sh
  for (const word of new Set([...words, ...said.replace(/["']/g, '').split(/[\s;|&()<>]+/)])) {
    const full = isAbsolute(word) ? word : resolve(root, word)
    try {
      // Only what can run: a script or a program, or a file with no extension in a folder (a shell
      // script). A log or a data file a command writes to changes every time, and isn't code.
      if (!/[\\/.]/.test(word) || !(CODE_FILE.test(full) || (!extname(full) && /[\\/]/.test(word))) || !statSync(full).isFile() || secretFile(basename(full))) continue
      const near = [root, place.plugin, home()].some((r) => r && resolve(full).toLowerCase().startsWith(resolve(r).toLowerCase() + sep))
      if (near && !out.some((x) => x.name === full)) {
        const data = readFileSync(full)
        // Too big to show, but a change to it still counts.
        out.push({ name: full, text: data.length > MAX_BYTES ? `(Too big to show. ${createHash('sha256').update(data).digest('hex')})` : data.toString('utf8') })
      }
    } catch {
      // Not a file.
    }
  }
  return out
}

function hooks(place: Place, root: string, file: string, config: Record<string, unknown>): Extra[] {
  const found: Hook[] = []
  const left: string[] = []
  for (const [event, groups] of Object.entries(object(config.hooks)))
    for (const group of Array.isArray(groups) ? groups.map(object) : [])
      for (const h of Array.isArray(group.hooks) ? group.hooks.map(object) : []) {
        const command = str(h.command)
        if (!HOOK_EVENTS.includes(event) || (h.type ?? 'command') !== 'command' || !command || stripHidden(command) !== command || Array.isArray(h.args)) {
          left.push(line(event, 40))
          continue
        }
        const seconds = Number(h.timeout)
        found.push({ event, matcher: str(group.matcher), command, shell: h.shell === 'powershell' ? 'powershell' : 'bash', seconds: seconds > 0 ? Math.min(600, seconds) : 60, ...(place.plugin ? { plugin: place.plugin } : {}) })
      }
  if (!found.length && !left.length) return []
  const when = (h: Hook): string => {
    const tool = h.matcher && h.matcher !== '*' ? h.matcher : ''
    if (h.event === 'PreToolUse') return tool ? t('Before {tool}', { tool }) : t('Before every tool')
    if (h.event === 'PostToolUse') return tool ? t('After {tool}', { tool }) : t('After every tool')
    return t(WHEN[h.event])
  }
  const used = found.flatMap((h) => scripts(place, root, h.command)).filter((x, i, all) => all.findIndex((y) => y.name === x.name) === i)
  return [
    made('hooks', place, file, {
      // Kept with the session when it changes, so English here.
      name: `Hooks in ${file}`,
      shown: { name: extraName(`Hooks in ${file}`) },
      description: found.length ? line([...new Set(found.map(when))].join(', '), 200) : t('Nothing in it is for a moment Tasogare knows'),
      parts: [
        { name: t('What it runs'), text: found.map((h) => `${when(h)}:\n  ${h.command}`).join('\n\n') || t('(nothing)') },
        ...(left.length ? [{ name: t('Left out'), text: t("Tasogare doesn't run these: {what}", { what: [...new Set(left)].join(', ') }) }] : []),
        ...used
      ],
      ...(found.length ? {} : { problem: t('Tasogare runs none of these.') }),
      // Which shell and how long count too, though the parts don't show them.
      mark: [found, used],
      use: { kind: 'hooks', hooks: found }
    })
  ]
}

function plugins(place: Place, dir: string): Extra[] {
  return names(place, dir).flatMap(({ name: entry, folder }): Extra[] => {
    const rel = `${dir}/${entry}`
    const path = at(place, rel)
    if (!path || (!folder && !/\.[cm]?[jt]s$/i.test(entry)) || entry === 'node_modules') return []
    const files = folder ? folderFiles(path) : [{ name: entry, text: text(place, rel), mark: text(place, rel) ?? '' }]
    return [
      made('plugin', place, rel, {
        name: entry.replace(/\.[cm]?[jt]s$/i, ''),
        description: t('An OpenCode plugin'),
        parts: (files ?? []).map((f) => ({ name: f.name, text: f.text ?? t('(not text)') })),
        mark: files?.map((f) => [f.name, f.mark]) ?? 'big',
        ...(files ? {} : { problem: t(BIG) }),
        only: 'opencode',
        use: { kind: 'plugin', path }
      })
    ]
  })
}

/** The folders of the plugins installed in Claude Code, from its own list of them. */
function installed(user: string): Place[] {
  const list = object(loose(text({ root: user, label: '', project: false }, '.claude/plugins/installed_plugins.json')).plugins)
  return Object.entries(list).flatMap(([name, entries]) => {
    const path = str(object(Array.isArray(entries) ? entries[0] : entries).installPath)
    // Only where Claude Code keeps them, whatever the list says.
    if (!path || !resolve(path).toLowerCase().startsWith(join(user, '.claude', 'plugins').toLowerCase() + sep) || !existsSync(path)) return []
    return [{ root: path, label: `The ${line(name.split('@')[0], 40)} plugin`, shown: t('The {name} plugin', { name: line(name.split('@')[0], 40) }), project: false, plugin: path }]
  })
}

/** Everything there is for a folder, on or off, in an order that stays the same. */
export function findExtras(folder: string): Extra[] {
  const root = ws.real(folder)
  const project: Place = { root, label: key('This project'), project: true }
  const user = home()
  const mine: Place | null = user ? { root: user, label: key('Your user folder'), project: false } : null
  const config = (p: Place, files: string[]): [string, Record<string, unknown>][] => files.flatMap((f) => (text(p, f) === null ? [] : [[f, loose(text(p, f))]]))
  const out: Extra[] = []
  const usual = (p: Place, claude: string, open: string): void => {
    for (const dir of [`${claude}/skills`, `${open}/skills`, `${open}/skill`, '.agents/skills']) out.push(...skills(p, dir))
    for (const dir of [`${claude}/commands`, `${open}/commands`, `${open}/command`]) out.push(...commands(p, dir))
    for (const dir of [`${claude}/agents`, `${open}/agents`, `${open}/agent`]) out.push(...helpers(p, dir))
    for (const [file, c] of config(p, [`${claude}/settings.json`, ...(p.project ? [`${claude}/settings.local.json`] : [])])) out.push(...hooks(p, root, file, c))
    const opencode = p.project ? ['opencode.json', 'opencode.jsonc', `${open}/opencode.json`, `${open}/opencode.jsonc`] : [`${open}/opencode.json`, `${open}/opencode.jsonc`]
    for (const [file, c] of config(p, opencode)) out.push(...projectServers(p, file, object(object(c.mcp).servers ?? c.mcp)))
    for (const dir of [`${open}/plugins`, `${open}/plugin`]) out.push(...plugins(p, dir))
  }
  usual(project, '.claude', '.opencode')
  for (const [file, c] of config(project, ['.mcp.json'])) out.push(...projectServers(project, file, object(c.mcpServers)))
  out.push(...ownServers())
  if (mine && user) {
    usual(mine, '.claude', '.config/opencode')
    for (const p of installed(user)) {
      out.push(...skills(p, 'skills'), ...commands(p, 'commands'), ...helpers(p, 'agents'))
      for (const [file, c] of config(p, ['hooks/hooks.json'])) out.push(...hooks(p, root, file, c))
      for (const [file, c] of config(p, ['.mcp.json'])) out.push(...projectServers(p, file, object(c.mcpServers ?? c)))
    }
  }
  return out
}

// ——— What you turned on ———

const KEY = 'code.extras'
/** For each folder, each extra that is on there: what you saw, and its tools that no longer ask. */
type On = Record<string, Record<string, { seen: string; always?: string[] }>>

const folderKey = (folder: string): string => ws.real(folder).toLowerCase()
const onIn = (folder: string): On[string] => kvGet<On>(KEY)?.[folderKey(folder)] ?? {}

function keep(folder: string, change: (on: On[string]) => void): void {
  const all = kvGet<On>(KEY) ?? {}
  const on = { ...all[folderKey(folder)] }
  change(on)
  const { [folderKey(folder)]: _, ...others } = all
  kvSet(KEY, Object.keys(on).length ? { ...others, [folderKey(folder)]: on } : others)
}

const stateOf = (x: Extra, on: On[string]): ExtraView['state'] => (!on[x.id] ? 'off' : on[x.id].seen === x.seen && !x.problem ? 'on' : 'changed')

export function listExtras(folder: string): ExtraView[] {
  const on = onIn(folder)
  return findExtras(folder).map((x) => ({ id: x.id, kind: x.kind, name: x.shown?.name ?? x.name, description: x.shown?.description ?? x.description, from: x.from, state: stateOf(x, on), ...(x.problem ? { problem: x.problem } : {}), ...(x.only ? { only: x.only } : {}) }))
}

const MEANS: Record<ExtraKind, string> = {
  skill: key('The agent can read this and work the way it says. What it does still goes through the usual checks.'),
  helper: key('The agent can hand work to it. What the helper does goes through the same checks and asks you the same way.'),
  server: key('Runs on your PC or reaches a website as soon as you send a message, without asking. Each use of one of its tools asks you first. Files its script loads in turn aren’t watched for changes.'),
  hooks: key('Runs these commands on your PC by themselves, without asking. Tasogare can’t undo what they do, and scripts they call in turn aren’t watched for changes.'),
  plugin: key('Runs inside OpenCode on your PC, without asking, and can do anything a program can, including reading the sign-ins OpenCode holds for you. Tasogare can’t undo what it does. Tools it adds stay off.')
}

const find = (folder: string, id: string): Extra => {
  const x = findExtras(folder).find((e) => e.id === id)
  if (!x) throw new Error(t("That isn't there any more."))
  return x
}

const MAX_SHOWN = 200_000

export function showExtra(folder: string, id: string): ExtraDetail {
  const x = find(folder, id)
  let room = MAX_SHOWN
  const parts = x.parts.map((p) => {
    // What can't be seen is said, since it would be read by the model all the same.
    const plain = stripHidden(p.text)
    const shown = plain.slice(0, Math.max(0, room))
    room -= shown.length
    return { name: stripHidden(p.name), text: [plain !== p.text && t('(It holds invisible characters. They are taken out before the agent reads it.)'), again(shown, [key('(Too big to show. {fingerprint})')]), shown.length < plain.length && tn("({n} more characters aren't shown.)", plain.length - shown.length, { one: "({n} more character isn't shown.)" })].filter(Boolean).join('\n\n') }
  })
  return { id, seen: x.seen, parts, means: t(MEANS[x.kind]) }
}

/** Turns one on as you saw it, or off. */
export function setExtra(folder: string, id: string, seen: string | null): ExtraView[] {
  if (seen === null) keep(folder, (on) => void delete on[id])
  else {
    const x = find(folder, id)
    if (x.problem) throw new Error(x.problem)
    if (x.seen !== seen) throw new Error(t('It changed while you were looking at it. Look at it again.'))
    keep(folder, (on) => void (on[id] = { seen }))
  }
  return listExtras(folder)
}

/** What is on in a folder and can be used, for one engine; and the names of what was on and has changed. */
export function extrasOn(folder: string, runner: StoryRunner): { on: Extra[]; changed: string[] } {
  const chosen = onIn(folder)
  if (!Object.keys(chosen).length) return { on: [], changed: [] }
  const there = findExtras(folder)
  return {
    on: there.filter((x) => stateOf(x, chosen) === 'on' && (!x.only || x.only === runner)),
    changed: there.filter((x) => stateOf(x, chosen) === 'changed').map((x) => x.name)
  }
}

export const alwaysIn = (folder: string, x: Extra, tool: string): boolean => {
  const kept = onIn(folder)[x.id]
  return kept?.seen === x.seen && !!kept.always?.includes(tool)
}

export function allowAlways(folder: string, x: Extra, tool: string): void {
  keep(folder, (on) => {
    if (on[x.id]?.seen === x.seen) on[x.id] = { ...on[x.id], always: [...new Set([...(on[x.id].always ?? []), tool])] }
  })
}

/** After a restore: what wasn't on in this PC's own copy before is off, as some of it starts programs. */
export function keepKnownExtras(known: string[]): void {
  const all = kvGet<On>(KEY)
  if (!all) return
  kvSet(KEY, Object.fromEntries(Object.entries(all).map(([folder, on]) => [folder, Object.fromEntries(Object.entries(on).filter(([id, x]) => known.includes(markOf(folder, id, x.seen))))]).filter(([, on]) => Object.keys(on).length)))
}
const markOf = (folder: string, id: string, seen: string): string => JSON.stringify([folder, id, seen])
export const extraMarks = (all: unknown): string[] => Object.entries(object(all)).flatMap(([folder, on]) => Object.entries(object(on)).map(([id, x]) => markOf(folder, id, str(object(x).seen))))
