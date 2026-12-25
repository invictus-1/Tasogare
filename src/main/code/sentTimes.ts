import Database from 'better-sqlite3'
import { app } from 'electron'
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { CodeEntry } from '@shared/code'
import type { Stored } from './agent'
import { accountFolder, MAIN } from './claudeAccounts'

// When messages from before 2.2 were sent. Tasogare didn't keep that then, but the engines did: each
// message remembers where the engine's copy stood before it, so the one after it, or the session, says
// which reply it got, and the engine's own record has the time of the message that reply is to. Only
// times and the order of things are read from there, never what was written. Where that record is gone,
// the copies made for Undo show about when it was. What can't be found out stays without a time.

/** Where a test keeps made-up records, so none of yours is ever read by one. */
let testRecords: { claude: string; openCode: string } | null = null
export const useTestRecords = (where: typeof testRecords): void => void (testRecords = where)

type User = Extract<CodeEntry, { kind: 'user' }>
type Place = NonNullable<NonNullable<User['checkpoint']>['engine']>

/** What a line of Claude Code's record needs to have to be followed back. */
interface Line {
  type?: string
  uuid?: string
  parentUuid?: string | null
  timestamp?: string
  isMeta?: boolean
  isSidechain?: boolean
  message?: { content?: unknown }
}

/** From a reply back to the message it is to, in Claude Code's record. */
export function askedInRecord(lines: ReadonlyMap<string, Line>, reply: string): number | null {
  const seen = new Set<string>()
  for (let at: string | null | undefined = reply; at && !seen.has(at); ) {
    seen.add(at)
    const line = lines.get(at)
    if (!line) return null
    const content = line.message?.content
    // What a tool gave back is put in as the user's too.
    const result = Array.isArray(content) && content.some((b: { type?: string }) => b?.type === 'tool_result')
    if (line.type === 'user' && !line.isMeta && !line.isSidechain && !result) return Date.parse(line.timestamp ?? '') || null
    at = line.parentUuid
  }
  return null
}

/** The time in one of OpenCode's ids: its last 36 bits of milliseconds, so the nearest time that fits. */
export function timeInId(id: string, near: number): number | null {
  const m = /^[a-z]+_([0-9a-f]{12})/.exec(id)
  if (!m) return null
  const round = 2n ** 36n
  const low = BigInt(`0x${m[1]}`) >> 12n
  const now = BigInt(Math.round(near))
  let at = (now / round) * round + low
  if (at > now + round / 2n) at -= round
  else if (at < now - round / 2n) at += round
  return Number(at)
}

async function claudeRecord({ session, account }: Place): Promise<Map<string, Line>> {
  const lines = new Map<string, Line>()
  if (!/^[\w-]{8,80}$/.test(session)) return lines
  if ((process.env.TWILIGHT_E2E || process.env.TWILIGHT_SHOWCASE) && !testRecords) return lines
  const home = testRecords?.claude ?? accountFolder(account ?? MAIN) ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude')
  const projects = join(home, 'projects')
  for (const dir of await readdir(projects).catch(() => [])) {
    const file = join(projects, dir, `${session}.jsonl`)
    if (!existsSync(file)) continue
    for (const text of (await readFile(file, 'utf8')).split('\n')) {
      try {
        const line = JSON.parse(text) as Line
        if (line.uuid) lines.set(line.uuid, line)
      } catch {
        // A line that was never finished.
      }
    }
    break
  }
  return lines
}

/** Asks OpenCode's record for the message before a reply. Only its order and time are read. */
function openCodeRecord(): { asked(place: Place): number | null; close(): void } | null {
  const file = testRecords?.openCode ?? join(app.getPath('userData'), 'opencode', 'home', 'data', 'opencode', 'opencode.db')
  if (!existsSync(file)) return null
  try {
    const db = new Database(file, { readonly: true, fileMustExist: true })
    try {
      const find = db.prepare(`SELECT time_created AS at FROM session_message WHERE session_id = @session AND type = 'user' AND seq < (SELECT seq FROM session_message WHERE session_id = @session AND id = @at) ORDER BY seq DESC LIMIT 1`)
      return { asked: ({ session, at }) => (find.get({ session, at }) as { at: number } | undefined)?.at ?? null, close: () => db.close() }
    } catch (err) {
      db.close()
      throw err
    }
  } catch {
    // Another version of OpenCode may keep it otherwise.
    return null
  }
}

/** Gives messages without a time the one they were sent at. True when there was any. */
export async function findTimes(s: Stored): Promise<boolean> {
  const users = s.entries.filter((e): e is User => e.kind === 'user')
  if (users.every((e) => e.at)) return false
  const last = (s.story ?? s.coder)?.engine ?? null
  const records = new Map<string, Map<string, Line>>()
  let open: ReturnType<typeof openCodeRecord> | undefined
  let found = false
  // Times only go up, so one that doesn't fit between its neighbours isn't it.
  let after = s.createdAt - 60_000
  try {
    for (const [n, e] of users.entries()) {
      if (e.at) {
        after = e.at
        continue
      }
      const before = users.slice(n + 1).find((x) => x.at && !x.about)?.at ?? s.updatedAt + 60_000
      const fits = (at: number | null | undefined): at is number => !!at && at >= after - 1000 && at <= before + 1000
      const next = users[n + 1]
      const reply = next ? next.checkpoint?.engine : last
      let at: number | null = null
      let about = false
      // Without a reply of its own, the engine still stood where it did before.
      if (reply && reply.at !== e.checkpoint?.engine?.at) {
        if (reply.runner === 'opencode') {
          open = open === undefined ? openCodeRecord() : open
          at = open?.asked(reply) ?? null
          if (!fits(at)) {
            at = timeInId(reply.at, s.updatedAt)
            about = true
          }
        } else {
          const key = `${reply.account ?? MAIN}\n${reply.session}`
          if (!records.has(key)) records.set(key, await claudeRecord(reply).catch(() => new Map<string, Line>()))
          at = askedInRecord(records.get(key)!, reply.at)
        }
      }
      if (!fits(at)) {
        const from = e.checkpoint?.snapshots
        const snap = from === undefined ? undefined : s.snapshots.slice(from, next?.checkpoint?.snapshots)[0]
        at = snap ? await stat(join(app.getPath('userData'), 'code-snapshots', s.id, String(snap.n))).then((x) => Math.round(Math.min(x.birthtimeMs || x.mtimeMs, x.mtimeMs)), () => null) : null
        about = true
      }
      if (!fits(at)) continue
      e.at = at
      if (about) e.about = true
      after = at
      found = true
    }
  } finally {
    open?.close()
  }
  return found
}
