import { useEffect, useState } from 'react'
import { COMPLETE_FILE, type StoryMemory, type StoryPlace, type StoryView } from '@shared/story'
import { panel } from '../focus'
import { useCode } from '../codeStore'
import { sentences, t, tn } from '@/words'

// Completing a session: going over what was written since the last time and bringing the story's
// memory up to date, by a workflow of yours. It starts only from here, or with /session-complete.

const ASK = `Propose a ${COMPLETE_FILE} for this story with propose_changes, so I can read it and agree to it. It is the workflow you will follow whenever I complete a session: what to go over in the sections written since the last time, which files to bring up to date and how, what goes into the memory and what into its archive, and what to tell me at the end. Look at the documents first. Change nothing else.`

export function StoryComplete({ id, story, busy, onStart, onAsk, onClose }: { id: string; story: StoryView; busy: boolean; onStart: () => void; onAsk: (text: string) => void; onClose: () => void }) {
  const [memory, setMemory] = useState<StoryMemory | null>(null)
  const [places, setPlaces] = useState<StoryPlace[]>([])
  const [problem, setProblem] = useState<string | null>(null)
  const [through, setThrough] = useState<string | null>(null)
  const run = (work: Promise<StoryMemory>): Promise<StoryMemory | null> =>
    work.then(
      (m) => (setMemory(m), setProblem(null), m),
      (err) => (setProblem(err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '') : String(err)), null)
    )
  useEffect(() => {
    if (busy) return
    void run(window.twilight.storyMemory(id))
    void window.twilight.storyPlaces(id).then(setPlaces, () => {})
  }, [id, busy])
  const { memory: file, archive } = story.settings
  const set = (patch: { memory?: string; archive?: string }): void => void useCode.getState().setStorySettings(patch)
  const start = async (): Promise<void> => {
    if (!memory?.text) return
    const m = memory.workflow === 'same' ? memory : await run(window.twilight.agreeToComplete(id, memory.text))
    if (m?.workflow === 'same') onStart()
  }
  const files = places.filter((x) => !x.folder && !x.rule).map((x) => x.path)
  // Its details stay out of the notes that go with every new conversation.
  const stores = places.filter((x) => !x.rule && !/^(state|scenes)\//i.test(x.path) && x.path.toLowerCase() !== file?.toLowerCase()).map((x) => x.path)
  const all = (list: string[], chosen?: string): string[] => (chosen && !list.includes(chosen) ? [chosen, ...list] : list)
  return (
    <section
      className="story-accounts story-complete"
      {...panel}
      aria-label={t('Complete session')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>{t('Complete session')}</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          {t('Done')}
        </button>
      </div>
      <p className="field-note">{t('It goes over the sections written since the last time and proposes what the story should remember. You see every change first, and nothing is saved without your yes.')}</p>
      {problem && (
        <p className="field-note story-opencode-problem" role="alert">
          {problem}
        </p>
      )}
      {memory && (
        <>
          <div className="story-place">
            <span>
              {memory.last === 0
                ? t('No section has been saved yet.')
                : memory.since
                  ? sentences(
                      tn('{n} sections to go over, {words}.', memory.since, { one: '{n} section to go over, {words}.', words: tn('{n} words', memory.words, { one: '{n} word' }) }),
                      memory.checkpoint ? t('Memory is up to date through section {n} of {last}.', { n: memory.checkpoint, last: memory.last }) : t('Nothing has been gone over yet.')
                    )
                  : t('Memory is up to date, through section {last}.', { last: memory.last })}
            </span>
            {memory.last > 0 &&
              (through === null ? (
                <button className="tw-btn tw-btn-ghost tw-btn-sm" disabled={busy} onClick={() => setThrough(String(memory.checkpoint || memory.last))}>
                  {t('Change')}
                </button>
              ) : (
                <form
                  className="story-through"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void run(window.twilight.setCheckpoint(id, Number(through))).then((m) => m && setThrough(null))
                  }}
                >
                  <label htmlFor="story-through">{t('In memory through section')}</label>
                  <input id="story-through" className="tw-input" type="number" min={0} max={memory.last} value={through} onChange={(e) => setThrough(e.target.value)} />
                  <button className="tw-btn tw-btn-sm" type="submit">
                    {t('Set')}
                  </button>
                </form>
              ))}
          </div>
          <div className="story-place">
            <label htmlFor="story-memory">{t('Memory file')}</label>
            <select id="story-memory" className="code-model" value={file ?? ''} onChange={(e) => set({ memory: e.target.value })}>
              <option value="">{t('None')}</option>
              {all(files, file).map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div className="story-place">
            <label htmlFor="story-archive">{t('Archive with the full details')}</label>
            <select id="story-archive" className="code-model" value={archive ?? ''} onChange={(e) => set({ archive: e.target.value })}>
              <option value="">{t('None')}</option>
              {/* A folder first: the writer then picks the file in it for the story date, or makes the next one. */}
              <optgroup label={t('A folder: it picks the file for the date')}>
                {all(stores, archive).filter((p) => p.endsWith('/')).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </optgroup>
              <optgroup label={t('One file')}>
                {all(stores, archive).filter((p) => !p.endsWith('/')).map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
          {file && <p className="field-note">{archive ? sentences(t('Nothing leaves the memory file unless the same words are in the archive. Tasogare compares them itself.'), archive.endsWith('/') && t('In the folder it uses the file for the story date, and makes the next one, named like the others.')) : t('Without an archive, the memory file can only be added to. A folder can be one: the writer then picks the file in it for the date.')}</p>}
          {memory.text && (
            <details key={memory.workflow} open={memory.workflow !== 'same'}>
              <summary>{memory.workflow === 'same' ? t('{file}, as you agreed to it', { file: COMPLETE_FILE }) : memory.workflow === 'changed' ? t('{file} changed since you agreed to it', { file: COMPLETE_FILE }) : t('{file} is new. Read it first.', { file: COMPLETE_FILE })}</summary>
              <pre className="code-output story-rule-text">{memory.text}</pre>
            </details>
          )}
          {memory.workflow === 'missing' ? (
            <div className="story-account-row">
              <button className="tw-btn tw-btn-primary tw-btn-sm" onClick={() => onAsk(ASK)}>
                {t('Have one proposed')}
              </button>
              <span className="field-note">{t("The steps are kept in {file} in the story's folder, and there is none yet. This puts the request in the message box.", { file: COMPLETE_FILE })}</span>
            </div>
          ) : (
            <div className="story-account-row">
              <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={busy || story.completing} onClick={() => void start()}>
                {memory.workflow === 'same' ? t('Complete the session') : t('Use this workflow and start')}
              </button>
              {memory.workflow !== 'same' && <span className="field-note">{t('The model will follow it as if you had said it yourself.')}</span>}
            </div>
          )}
        </>
      )}
    </section>
  )
}
