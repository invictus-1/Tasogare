import { step } from './stepWords'
import { BILLING_PROBLEMS, NO_PLANS } from './story'
import { again, counted, key, lang, list, t, tn } from './words'

// What a coding session keeps, tells the model or gives a helper program, and shows you as well: why
// an engine stopped, why something asks first, what was noted between the messages. All of that is
// written in English where it happens, in every language, and put into the chosen language here, only
// where it is drawn. Whoever adds such a text adds it here; one that isn't here is shown in English.

// ——— Why an engine couldn't do its work (claudeCode.ts, openCode.ts, engine.ts) ———

const ENGINE = [
  NO_PLANS,
  ...BILLING_PROBLEMS,
  key("Claude Code isn't installed on this PC."),
  key("Claude Code isn't installed on this PC. Get it from claude.com/claude-code."),
  key("Claude Code isn't installed on this PC. Get it from claude.com/claude-code, then run \"claude auth login\" in a terminal."),
  key('Claude Code {version} is too old for Tasogare to run. Run "claude update" in a terminal.'),
  key('This Claude Code is too old to work in the Code tab. Run "claude update" in a terminal, then send your message again.'),
  key("Claude Code didn't answer in time. Try again."),
  key("Claude Code started with tools Tasogare didn't give it ({tools}), so it was stopped."),
  key("Claude Code started with servers or plugins Tasogare didn't give it ({names}), so it was stopped."),
  key('Claude declined to do this. Change your message and send it again, or use another model.'),
  key('Claude Code stopped before it finished.'),
  key('Claude Code closed before it finished.'),
  key('Claude Code isn\'t signed in. Run "claude auth login" in a terminal, then send your message again.'),
  key('Claude Code isn\'t signed in with a Claude plan. Run "claude auth login" in a terminal, then check again.'),
  key("Anthropic wouldn't take the payment for this request. Check the account it is billed to."),
  key("You've reached your Claude limit for now. Send your message again when it resets, or switch this session to the API key."),
  key("Anthropic didn't take the API key. Check it in Settings → Model providers, then send your message again."),
  key('Anthropic is limiting requests with this API key for now. Wait a little, then send your message again.'),
  key('Choose a model for OpenCode first.'),
  key("You're signed out of {name}, so nothing was sent. Sign in again from the OpenCode button."),
  key('{name} no longer lists {model}, so nothing was sent. Choose another model at the top.'),
  key("OpenCode isn't on this PC."),
  key("OpenCode isn't on this PC. Get it again, or switch this session to Claude Code."),
  key('The model declined to write this. Change your message and send it again, or use another model.'),
  key("OpenCode didn't start in time. Try again."),
  key("OpenCode couldn't start: {what}"),
  key('OpenCode stopped as it started.'),
  key('OpenCode stopped as it started: {what}'),
  key('OpenCode answered {status}.'),
  key("OpenCode couldn't load the plugin {name}: {what} Turn it off under Extras to go on without it."),
  key("OpenCode couldn't load the plugin {name}. Turn it off under Extras to go on without it."),
  key("OpenCode couldn't load Tasogare's part of it, so nothing was sent. Try again."),
  key("OpenCode didn't find its way to {name}, so nothing was sent. Try again."),
  key("OpenCode offered tools Tasogare didn't give it ({tools}), so it was stopped."),
  key('OpenCode asked for another model ({model}), so it was stopped.'),
  key('The model did not answer.'),
  key('OpenCode stopped before it finished.'),
  key('OpenCode closed before it finished.'),
  key('The reply ran out of room before it finished.'),
  key('A hook stopped this message: it gave no reason'),
  key('A hook stopped this message: {why}'),
  key('{name} answered {status}: {what}'),
  key('{name} answered {status}.'),
  key("{name} couldn't be reached: {what}"),
  key("{name} couldn't be reached.")
]

/** Why an engine stopped, in the chosen language. What a service said itself stays as it said it. */
export const engineWords = (text: string): string => again(text, ENGINE)

/** An error of an engine as you are shown it. Any other goes on as it is. */
export function engineError(err: unknown): unknown {
  const said = err instanceof Error ? err.message : String(err)
  const shown = engineWords(said)
  return shown === said ? err : new Error(shown)
}

// ——— MCP servers (mcp/client.ts and mcp/index.ts, whose errors the model reads as well) ———

const SERVER = [
  key('it was changed while connecting'),
  key('The connection closed.'),
  key('The connection is closed.'),
  key('The server is not running.'),
  key('No answer to {method} after {seconds} s.'),
  key("Couldn't reach {url} ({what})"),
  key('The server refused access {status}: {what}'),
  key('The server refused access {status}'),
  key('The server answered {status}: {what}'),
  key('The server answered {status}'),
  key("Couldn't start {command} ({what}): {said}"),
  key("Couldn't start {command} ({what})"),
  key('The server stopped (exit code {code}): {said}'),
  key('The server stopped (exit code {code})'),
  key('The server stopped: {said}'),
  key('The server stopped')
]

/** Why a server couldn't be reached. */
export const serverWords = (text: string): string => again(text, SERVER)

const CONNECT = /^The MCP server ([^]+?) couldn't connect: ([^]*)$/
/** The same with the server's name before it. */
export function connectWords(text: string): string {
  const found = CONNECT.exec(text)
  return found ? t("The MCP server {name} couldn't connect: {message}", { name: found[1], message: serverWords(found[2]) }) : text
}

// ——— Folders the agent doesn't work in (agent.ts) ———

const FOLDER = [
  key("That folder doesn't exist."),
  key('Choose a project folder rather than a whole drive. The agent can read everything in the folder it works in.'),
  key('Choose a project folder rather than your whole user folder. The agent can read everything in the folder it works in.'),
  key('Choose a folder inside {place} rather than {place} itself. The agent can read everything in the folder it works in.'),
  key("That is where git keeps a project's history, so the agent doesn't work there."),
  key("That folder belongs to Windows or to installed programs, so the agent doesn't work there."),
  key("That is where Tasogare keeps its own data, keys included, so the agent doesn't work there."),
  key("That is where programs keep their settings and sign-ins, so the agent doesn't work there."),
  key("That folder holds keys and sign-ins, so the agent doesn't work there.")
]
export const folderWords = (text: string): string => again(text, FOLDER)

// ——— Why something asks first (code.ts, gate.ts, workspace.ts) ———

/** Each is about the command, the file or the call on the card, which goes unnamed here. */
const RISKS = [
  key('it deletes files'),
  key('it can wipe a drive'),
  key('it can throw away git work'),
  key('it moves or renames files'),
  key('it writes to a file directly'),
  key('it changes the system'),
  key('it runs code from the internet'),
  key("it hides what it runs, so it can't be checked by reading it"),
  key('it runs code written into the command, which is harder to check'),
  key('it starts another shell, which this check cannot read'),
  key('it starts another program'),
  key('it can download and run a package'),
  key('it publishes to a remote'),
  key('it changes how git runs'),
  key('it reaches the network'),
  key('it touches keys, passwords or the clipboard'),
  key('it reaches outside the project folder'),
  key('it is too long to read at a glance'),
  key('it has a long gap that can push part of it out of sight'),
  key("this folder's .git points somewhere Tasogare can't check"),
  key("this folder's git settings name a program that git runs by itself"),
  key('this folder has git hooks, which run by themselves'),
  key("this folder's git settings couldn't be read"),
  key('it changes the instructions an agent reads for this project'),
  key('tools run or load this file by themselves, without asking'),
  key('Windows runs or acts on this kind of file by itself'),
  key('it changes the scripts npm runs'),
  key('it holds keys or passwords, and what the agent reads is sent to the model'),
  key('it holds keys or passwords'),
  key('it adds invisible characters, which can hide what the text does'),
  key('it has a long gap that can push part of a line out of sight'),
  key('the agent has read a file that holds keys, and a server can send on whatever it is given')
]

/** Up to three reasons, one after the other ("it deletes files and it reaches the network"). Any it doesn't know stay in, in English. */
export function riskWords(risk: string): string {
  if (lang() === 'en') return risk
  const said: string[] = []
  for (let left = risk; left; ) {
    const known = RISKS.filter((r) => left === r || left.startsWith(`${r}, `) || left.startsWith(`${r} and `)).sort((a, b) => b.length - a.length)[0]
    if (!known) {
      said.push(left)
      break
    }
    said.push(t(known))
    left = left.slice(known.length).replace(/^(, | and )/, '')
  }
  // Whole clauses with commas of their own: in Chinese, Japanese and Korean the word for "and" joins only names.
  const between: Partial<Record<string, string>> = { zh: '；', ja: '。', ko: '; ' }
  return said.length < 2 ? (said[0] ?? '') : between[lang()] !== undefined ? said.join(between[lang()]) : list(said)
}

export const pendingNote = (note: string): string => again(note, [key('Files have been changed without asking since you allowed this command, and it may run them.')])

// ——— What is noted between the messages, and kept with the session ———

/** What a change was, for Undo. The model is told of it by the same words. */
const CHANGES = [key('edited {path}'), key('created {path}'), key('edit {path}'), key('create {path}'), key('delete {path}'), key('the draft'), key('{chapter}, the new section')]
export const changeWords = (label: string): string => again(label, CHANGES)

const NOTES = [
  key('You added the folder {folder}.'),
  key('You took the folder {folder} off this session.'),
  key('You ended the completing of the session. Sections that were not gone over come up again the next time.'),
  key('You added the agent {name}. Change it or turn it off in Custom agents.'),
  key('You took up the changed rules of the arc. They go with your next message.'),
  key('You started the arc "{name}". Its rules go with your next message and hold until you end it.'),
  key('This is a copy of the story, for the arc "{name}". Nothing written here reaches the story it was copied from.'),
  key('You ended the arc "{name}". Its rules no longer hold.'),
  key("The folder's rules and documents were read again. The next reply costs more, as everything is sent afresh."),
  key('Web search is off for this session now that the agent has read a file that holds keys. You can turn it back on.'),
  key('Web search is off for this session now that a command that touches keys has run. You can turn it back on.'),
  key('Web search is off for this session now that a file that holds keys is attached. You can turn it back on.'),
  key("{path} changed while the change to it was waiting, so the change wasn't made."),
  key('The conversation grew long, so {engine} summarized its earlier part.'),
  key('This session now goes on in another Claude account, which was given the recent part.'),
  key('This session now goes on in {engine}, which was given the recent part.'),
  key('{engine} no longer had its copy of this conversation, so it was given the recent part again.'),
  key("A hook didn't work. {command}: it needs Git for Windows, which has the shell it is written for"),
  counted("A hook didn't work. {command}: it was still running after {n} seconds and was stopped", { one: "A hook didn't work. {command}: it was still running after {n} second and was stopped" }),
  key("A hook didn't work. {command}: exit code {code}"),
  key("A hook didn't work. {problem}")
]

/** The notes with something in them that has words of its own. */
const WITH_WORDS: [RegExp, (...found: string[]) => string][] = [
  [/^Undid: ([^]+)$/, (label) => t('Undid: {label}', { label: changeWords(label) })],
  [/^Paused after ([\d,]+) steps\. Say "go on" to continue\.$/, (n) => tn('Paused after {n} steps. Say "go on" to continue.', Number(n.replaceAll(',', '')), { one: 'Paused after {n} step. Say "go on" to continue.' })],
  [/^The added folder ([^]+?) was taken off this session\. ([^]+)$/, (folder, why) => t('The added folder {folder} was taken off this session. {why}', { folder, why: folderWords(why) })],
  [/^([^]+?) isn't quite as it was shown before the change\. Open "([^]+)" to see what changed in it\.$/, (path, title) => t('{path} isn\'t quite as it was shown before the change. Open "{title}" to see what changed in it.', { path, title: step(title) })],
  [/^([^]+) changed since you turned it on, so it is off until you look again, under Extras\.$/, (name) => t('{name} changed since you turned it on, so it is off until you look again, under Extras.', { name: extraName(name) })],
  [/^([^]+) changed since you turned them on, so they are off until you look again, under Extras\.$/, (names) => t('{names} changed since you turned them on, so they are off until you look again, under Extras.', { names: names.split(', ').map(extraName).join(', ') })]
]

/** What hooks are called, by the file they are in. Everything else has a name of its own. */
export const extraName = (name: string): string => again(name, [key('Hooks in {file}')])

/** A kept note in the chosen language. */
export function noteWords(text: string): string {
  if (lang() === 'en') return text
  for (const [pattern, say] of WITH_WORDS) {
    const found = pattern.exec(text)
    if (found) return say(...found.slice(1))
  }
  return again(text, NOTES)
}

// ——— What came of a step ———

const OUTPUT = [
  key('(no output)'),
  key('No matches.'),
  key('The file is as it was.'),
  key('Stopped before it was done.'),
  key('Stopped before it finished.'),
  key('Stopped by the user before this ran.'),
  key('A hook stopped this: it gave no reason'),
  key('A hook stopped this: {why}'),
  key("Tasogare didn't let this run.")
]
/** A step's result, where it is Tasogare's word and not a program's. */
export const outputWords = (text: string): string => again(text, OUTPUT)

/** Your answer to a question, or that there was none. */
export const answerWords = (text: string): string => again(text, [key('Stopped before answering'), key('No answer')])

/** Where a diff leaves out what stayed the same. */
export const gapWords = (text: string): string => again(text, [counted('{n} unchanged lines', { one: '{n} unchanged line' })])
