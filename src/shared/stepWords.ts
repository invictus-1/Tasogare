import { again, counted, key, lang, list, t, tn } from './words'

// What the agent did, one line a step ("Read notes.md"). These lines are kept in a session, and some are
// told to the model, so they are always written in English and put into the chosen language only where
// they're shown, with `step`. A line that isn't in here is shown in English: whoever adds one adds it here.

const STEPS = [
  // Chat
  key('Scouting your library'),
  key('Searching your library: {what}'),
  key('Making a picture'),
  key('Searching: {what}'),
  key('Reading: {what}'),
  key('Using {server}: {tool}'),
  // Stories
  key('Read the secret notes'),
  key('Edit the secret notes'),
  key('Write the secret notes'),
  key('Change the secret notes'),
  key('Started the secret notes'),
  key('Updated the secret notes'),
  key('Edited the secret notes'),
  key('Looked through the secret notes'),
  key('Looked through the folder'),
  key('Looked up what it may change'),
  key('Looked up what it may change in {path}'),
  key('Looked over what is still to write'),
  key('Looked in {path}'),
  key('Consulted a custom agent'),
  key('Suggested ending this arc'),
  key('Proposed the agent {name}'),
  counted('Read {n} sections of the story', { one: 'Read {n} section of the story' }),
  key('Read the sections of the story'),
  key('Read the headings of {path}'),
  key('Keep this draft'),
  key('Review the section'),
  key('The section is being reviewed'),
  key("The section couldn't be reviewed, so it stays as it was written"),
  counted('Reviewed: {n} remarks for the writer', { one: 'Reviewed: {n} remark for the writer' }),
  key('Reviewed: nothing to correct'),
  counted('Reviewed: {n} remarks, the writer left the section as it was', { one: 'Reviewed: {n} remark, the writer left the section as it was' }),
  counted('Reviewed: {n} remarks, the section was corrected', { one: 'Reviewed: {n} remark, the section was corrected' }),
  key('The section was not reviewed'),
  key('The section was reviewed already'),
  key('Not saved yet: the writer looks at the remarks first'),
  key('Not saved yet: the writer reads what you wrote first'),
  key('Back up {name}'),
  key('Backed up {name}'),
  counted('Still to write: {n} instructions', { one: 'Still to write: {n} instruction' }),
  key('Nothing is left to write'),
  key('No character acted'),
  key('No character could act, so the story goes on without'),
  key('Changes to the story'),
  key('Rolled in secret'),
  key('Rolled {chance}%: yes'),
  key('Rolled {chance}%: no'),
  key('Rolled {chance}%: yes · {reason}'),
  key('Rolled {chance}%: no · {reason}'),
  key('Rolled {dice}: {total}'),
  key('Picked {what}'),
  key('Add to {path}'),
  key('Added to {path}'),
  key('Started {path}'),
  key('Updated {path}'),
  // Code, and what it asks
  key('Read a long result'),
  key('Read a page'),
  key('Used the skill {name}'),
  key('Read {file} of the skill {name}'),
  key('Used {server}: {tool}'),
  key('Use {server}: {tool}'),
  key('Use {tool}'),
  key('Listed {path}'),
  key('Looked for {what}'),
  counted('Searched for "{what}" · {n} passages', { one: 'Searched for "{what}" · {n} passage' }),
  key('Searched for "{what}" · nothing found'),
  key('Searched for "{what}" in {where}'),
  key('Searched for "{what}"'),
  key('Searched the web for "{what}"'),
  key('Moved {path} to the Recycle Bin'),
  key('Move {path} to the Recycle Bin'),
  key('Sent a helper: {what}'),
  key('Open a web page'),
  key('Run a command'),
  key('A question'),
  key('Ran {command}'),
  key('Created {path}'),
  key('Edited {path}'),
  key('Create {path}'),
  key('Change {path}'),
  key('Edit {path}'),
  key('Write {path}'),
  key('Read {path}')
]

/** What the model proposed comes in its own words, with how many changes were taken at the end. */
const PROPOSED = [
  counted('{summary} · {n} changes, {left} left out', { one: '{summary} · {n} change, {left} left out' }),
  counted('{summary} · {n} changes', { one: '{summary} · {n} change' }),
  key('Changes to the story')
]


const HELPER = 'Helper · '

/** "Wren, Rowan and 2 others", as storyCast.ts names those who act. */
const people = (who: string): string => list(who.split(/, | and /).map((name) => again(name, [key('a character'), counted('{n} characters', { one: '{n} character' }), counted('{n} others', { one: '{n} other' })])))

/** The lines about characters who act for themselves, or undefined for any other. */
function acting(line: string): string | undefined {
  const waiting = /^Waiting for ([^]+)$/.exec(line)
  if (waiting) return t('Waiting for {who}', { who: people(waiting[1]) })
  const done = /^([^]+?) acted for themselves(?:, ([\d,]+) couldn't)?$/.exec(line)
  if (!done) return undefined
  const who = people(done[1])
  if (!done[2]) return t('{who} acted for themselves', { who })
  return tn("{who} acted for themselves, {n} couldn't", Number(done[2].replaceAll(',', '')), { one: "{who} acted for themselves, {n} couldn't", who })
}

/** A kept line in the chosen language. `tool` is the tool it belongs to, where there is one. */
export function step(line: string, tool?: string): string {
  if (lang() === 'en') return line
  if (tool === 'propose_changes') return again(line, PROPOSED)
  const did = acting(line)
  if (did) return did
  return line.startsWith(HELPER) ? t('Helper · {what}', { what: again(line.slice(HELPER.length), STEPS) }) : again(line, STEPS)
}
