import { lineDiff, secretFile, stripHidden, type RestoreReview } from '@shared/code'
import { sealedFile } from '@shared/story'
import { t } from '@shared/words'

// Transient author-only comparison. Never saved to the session, log, model or another turn.
const recent = new Map<string, RestoreReview>()
export const restoreReview = (id: string): RestoreReview | undefined => recent.get(id)

type SnapshotText = string | null | undefined
type Attempt = {
  path: string
  restore(): Promise<void>
  compare(): Promise<{ before: SnapshotText; after: SnapshotText; resolved: string }>
}

/** A second failure must not prevent the rest of the files from being put back. */
export async function restoreStep(id: string, attempts: Attempt[]): Promise<string[]> {
  const missed: string[] = []
  const files: RestoreReview['files'] = []
  let room = 120000
  for (const step of attempts) {
    try {
      await step.restore()
      continue
    } catch { /* The failed write may have left the original intact. Check each file separately. */ }
    let name = t('an unreadable file')
    try {
      const { before, after, resolved } = await step.compare()
      if (before !== undefined && before === after) continue
      const hidden = [step.path, resolved].some(p => sealedFile(p) || secretFile(p))
      name = hidden ? 'private notes' : stripHidden(resolved)
      const size = (before?.length ?? 0) + (after?.length ?? 0)
      if (hidden || before === undefined || after === undefined || size > room ||
          !/\.(md|txt)$/i.test(name) || before?.includes('\0') || after?.includes('\0')) {
        files.push({ name, note: hidden ? t('Private text stays hidden.') : t('Open the recovery copy to check this file.') })
      } else {
        room -= size
        files.push({ name, note: before === null ? t('This file was new.') : after === null ? t('The file was missing after the failure.') : '', lines: lineDiff(before ?? '', after ?? '') })
      }
    } catch {
      files.push({ name, note: t('Could not compare this file safely.') })
    }
    missed.push(name)
  }
  if (missed.length) recent.set(id, { at: Date.now(), files })
  return missed
}

export function failedRestore(missed: string[], reason: unknown, version: boolean): Error {
  const why = missed.includes('private notes') ? t('Private file unavailable') : reason instanceof Error ? reason.message : String(reason)
  if (!missed.length) return new Error(version
    ? t("A file couldn't be put back, so nothing was changed. Close it if it is open in another program. ({why})", { why })
    : t("A file couldn't be written, so all of them are as they were. Ask the author to close it if it is open in another program. ({why})", { why }))
  const names = missed.length === 1 ? missed[0] : `${missed.slice(0, -1).join(', ')} and ${missed.at(-1)}`
  return new Error(t("Tasogare couldn't restore {names}. Some changes may still be present. Check the recovery copies before going on. ({why})", { names, why }))
}
