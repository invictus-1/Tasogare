import { Fragment, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { CodeEntry, CodeSessionView, StoryTrial } from '@shared/code'
import { costOf, formatCost } from '@shared/pricing'
import { claudeModelOf, SIGN_IN, type EngineView, type StoryEngineStatus, type StoryView } from '@shared/story'
import { asks, panel } from '../focus'
import { useCode } from '../codeStore'
import { useStore } from '../store'
import { CLAUDE_AGENT, EFFORTS, engineProblem, openModelOf, OpenModelSelect, tokens, useClaudeModels, useOpenCode, usePlans } from './EngineControls'
import { CopyIconButton } from './Message'
import { UsedLine } from './SessionThread'
import { step as stepShown } from '@shared/stepWords'
import { sentences, t, tn } from '@/words'

// One of your messages, answered by another model: choosing which, and then both answers side by
// side. The other model works in a copy of the story with a session of its own (code/trial.ts),
// which is why its page is this one, with your story's answer beside its own.

/** Between an answer that stays in view and the edge of the page. */
const EDGE = 12

const WAYS = { plan: t('Claude plan'), api: t('API key'), opencode: 'OpenCode' } as const
type Way = keyof typeof WAYS

/** Choosing the model that gets the message too. */
export function TryModel({ entry, index, story, engine, onClose }: { entry: Extract<CodeEntry, { kind: 'user' }>; index: number; story: StoryView; engine: StoryEngineStatus | null; onClose: () => void }) {
  const [pick, setPick] = useState<EngineView>(story)
  const [starting, setStarting] = useState(false)
  const plans = usePlans()
  const openCode = useOpenCode(true)
  const models = useClaudeModels(engine)
  const listed = useStore((s) => s.models)
  const byOpenCode = pick.runner === 'opencode'
  const way: Way = byOpenCode ? 'opencode' : pick.billing
  const model = claudeModelOf(models, pick.model)
  const open = openModelOf(pick, listed, models, openCode)
  const efforts = byOpenCode ? (open?.efforts ?? []) : (model?.efforts ?? [])
  const effort = byOpenCode ? (pick.open?.effort ?? '') : pick.effort
  const name = byOpenCode ? (open?.name ?? pick.open?.model ?? '') : (model?.name ?? pick.model)
  const problem = engineProblem(engine, pick, openCode, plans)
  // Each engine keeps its own copy of the conversation, so another one is only told the recent part.
  const from = entry.checkpoint?.engine
  const recent = !!from && (from.runner ?? 'claude') !== pick.runner
  const size = recent ? 0 : (entry.checkpoint?.story?.context ?? 0)
  const paidByKey = byOpenCode ? pick.open?.provider !== CLAUDE_AGENT && !pick.open?.provider.startsWith(SIGN_IN) && !open?.local : pick.billing === 'api'
  const price = size && paidByKey ? costOf(byOpenCode ? pick.open?.model : pick.model, { input: byOpenCode ? size : 0, output: 0, cacheRead: 0, cacheWrite: byOpenCode ? 0 : size, ms: 0, cacheTtl: '1h' }, false) : null
  const change = (patch: Partial<EngineView>): void => setPick((was) => ({ ...was, ...patch }))
  const start = async (): Promise<void> => {
    setStarting(true)
    const begun = await useCode.getState().tryModel(index, { runner: pick.runner, billing: pick.billing, model: pick.model, effort: pick.effort, open: pick.open }, name)
    setStarting(false)
    if (begun) onClose()
  }
  return (
    <section className="story-accounts story-try" {...panel} aria-label={t('Try with another model')} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="story-accounts-head">
        <h3>{t('Try with another model')}</h3>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          {t('Close')}
        </button>
      </div>
      <p className="story-try-words">{t('“{text}”', { text: entry.text.length > 160 ? `${entry.text.slice(0, 160)}…` : entry.text })}</p>
      <div className="story-try-row">
        <div className="tw-seg" role="radiogroup" aria-label={t('How the other model is reached')}>
          {(['plan', 'api', 'opencode'] as const)
            .filter((w) => plans || w !== 'plan')
            .map((w) => (
              <button
                key={w}
                role="radio"
                aria-checked={way === w}
                aria-pressed={way === w}
                disabled={(w === 'api' && engine?.apiKey === false) || (w === 'opencode' && !openCode?.installed)}
                title={w === 'opencode' && !openCode?.installed ? t('Get OpenCode first, from the switch at the top') : undefined}
                onClick={() => change(w === 'opencode' ? { runner: 'opencode' } : { runner: 'claude', billing: w })}
              >
                {WAYS[w]}
              </button>
            ))}
        </div>
        {byOpenCode ? (
          <OpenModelSelect engine={pick} models={models} disabled={starting} onChoose={(_name, next) => change({ open: next })} />
        ) : (
          <select className="code-model" aria-label={t('Model')} disabled={starting} value={model?.value ?? pick.model} onChange={(e) => change({ model: e.target.value, effort: '' })}>
            {!model && <option value={pick.model}>{pick.model}</option>}
            {models.map((m) => (
              <option key={m.value} value={m.value} title={m.note}>
                {m.name}
              </option>
            ))}
          </select>
        )}
        {efforts.length > 0 && (
          <select className="code-model" aria-label={t('Effort')} disabled={starting} value={effort} onChange={(e) => change(byOpenCode && pick.open ? { open: { ...pick.open, effort: e.target.value } } : { effort: e.target.value })}>
            <option value="">{t('Default effort')}</option>
            {efforts.map((x) => (
              <option key={x} value={x}>
                {EFFORTS[x] ?? x}
              </option>
            ))}
          </select>
        )}
        <span className="tw-spacer" />
        <button className="tw-btn tw-btn-primary tw-btn-sm" disabled={starting || !!problem || !name} onClick={() => void start()}>
          {starting ? t('Copying the story') : t('Try it')}
        </button>
      </div>
      <p className="field-note">
        {sentences(
          t('It gets this message in a copy of the story, as it was just before it. Your story, its documents and this session stay as they are.'),
          recent
            ? t("{engine} doesn't have this conversation, so it is told the recent part: not quite the same start.", { engine: byOpenCode ? 'OpenCode' : 'Claude Code' })
            : size > 0 && (price ? t('It reads the conversation new, about {n} tokens, roughly {cost}, before it writes.', { n: tokens(size), cost: formatCost(price) }) : t('It reads the conversation new, about {n} tokens, before it writes.', { n: tokens(size) }))
        )}
      </p>
      {problem && (
        <p className="field-note story-engine-note" role="status">
          {problem}
        </p>
      )}
    </section>
  )
}

interface Turn {
  yours: Extract<CodeEntry, { kind: 'user' }>
  /** Where it begins and ends in its list. */
  from: number
  to: number
}

function turnsOf(entries: CodeEntry[], from: number): Turn[] {
  const turns: Turn[] = []
  for (let i = from; i < entries.length; i++) {
    const e = entries[i]
    if (e.kind === 'user') turns.push({ yours: e, from: i + 1, to: i + 1 })
    else if (turns.length) turns.at(-1)!.to = i + 1
  }
  return turns
}

/** An answer in pieces: steps that follow each other are one, everything else stands for itself. */
function inRuns(entries: CodeEntry[], t: Pick<Turn, 'from' | 'to'>): { from: number; to: number }[] {
  const runs: { from: number; to: number }[] = []
  let open = false
  for (let i = t.from; i < t.to; i++) {
    const step = entries[i].kind === 'tool'
    if (step && open) runs.at(-1)!.to = i + 1
    else runs.push({ from: i, to: i + 1 })
    open = step
  }
  return runs
}

/** Steps in a row, folded: beside each other it is the two texts that count. The one going on is named. */
function Steps({ steps, children }: { steps: Extract<CodeEntry, { kind: 'tool' }>[]; children: ReactNode }) {
  const now = steps.find((e) => e.status === 'running')
  const failed = steps.filter((e) => e.status === 'error').length
  const declined = steps.filter((e) => e.status === 'declined').length
  return (
    <details className="story-trial-steps">
      <summary>
        {[tn('{n} steps', steps.length, { one: '{n} step' }), failed && tn('{n} failed', failed, { one: '{n} failed' }), declined && tn('{n} declined', declined, { one: '{n} declined' })].filter(Boolean).join(', ')}
        {now && <span> · {stepShown(now.title, now.tool)}</span>}
      </summary>
      {children}
    </details>
  )
}

/**
 * Two answers are rarely as long as each other. The shorter one stays in view beside the longer
 * one: by its top while it fits the window, and by its end once it doesn't, which is where it is
 * being written.
 */
function useInView(turns: number): RefObject<HTMLDivElement | null> {
  const page = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const scroller = page.current?.closest<HTMLElement>('.code-scroll')
    if (!page.current || !scroller) return
    const sides = [...page.current.querySelectorAll<HTMLElement>('.story-trial-side')]
    const place = (): void => {
      const room = scroller.clientHeight
      const tall = sides.map((side) => side.offsetHeight)
      sides.forEach((side, i) => side.style.setProperty('--stays-at', `${Math.min(EDGE, room - tall[i] - EDGE)}px`))
    }
    place()
    const sizes = new ResizeObserver(place)
    for (const el of [scroller, ...sides]) sizes.observe(el)
    return () => sizes.disconnect()
  }, [turns])
  return page
}

/** All of an answer's words, as they'd be handed to a judge: the sections and what was said, without the steps. */
export const wordsOf = (entries: CodeEntry[], turn: Pick<Turn, 'from' | 'to'>): string =>
  entries
    .slice(turn.from, turn.to)
    .flatMap((e) => ((e.kind === 'assistant' || e.kind === 'scene') && e.text.trim() ? [e.text.trim()] : []))
    .join('\n\n')

/** How many of the test's messages are the story's own, one after the other from the first. */
const inStep = (was: Turn[], own: Turn[]): number => {
  let n = 0
  while (n < own.length && n < was.length && was[n].yours.text === own[n].yours.text) n++
  return n
}

/** The story's next message, once the test has had all before it. */
export function nextToTry(t: StoryTrial, entries: CodeEntry[]): string | null {
  const [was, own] = [turnsOf(t.was, 0), turnsOf(entries, t.at)]
  return inStep(was, own) === own.length ? (was[own.length]?.yours.text ?? null) : null
}

/** Both answers to each message, side by side. `drawn` draws one entry of either as the story's page does. */
export function TrialPage({ current, trial, modelName, drawn }: { current: CodeSessionView; trial: StoryTrial; modelName: (model: string) => string; drawn: (entries: CodeEntry[], i: number, theirs: boolean) => ReactNode }) {
  const [before, setBefore] = useState(false)
  const was = useMemo(() => turnsOf(trial.was, 0), [trial])
  const own = turnsOf(current.entries, trial.at)
  const step = inStep(was, own)
  const page = useInView(own.length)
  const all = (entries: CodeEntry[], t: Turn, theirs: boolean): ReactNode =>
    inRuns(entries, t).map(({ from, to }) =>
      to - from < 2 ? (
        drawn(entries, from, theirs)
      ) : (
        <Fragment key={`steps ${from}`}>
          <Steps steps={entries.slice(from, to).filter((e) => e.kind === 'tool')}>{Array.from({ length: to - from }, (_, n) => drawn(entries, from + n, theirs))}</Steps>
          <UsedLine entries={entries} at={to - 1} />
        </Fragment>
      )
    )
  return (
    <div className="story-trial" ref={page}>
      {trial.at > 0 && (
        <details className="story-trial-before" onToggle={(e) => setBefore(e.currentTarget.open)}>
          <summary>{t('What came before, the same for both')}</summary>
          {before && current.entries.slice(0, trial.at).map((_, i) => drawn(current.entries, i, false))}
        </details>
      )}
      {own.map((one, n) => (
        <section key={n} className="story-trial-turn" aria-label={t('Message {n}, both answers', { n: n + 1 })}>
          <div className="code-user-row">
            <div className="code-user tw-msg-user">{one.yours.text}</div>
          </div>
          <div className="story-trial-pair">
            <div className="story-trial-side" data-side="story">
              <header>
                <b>{t('Your story')}</b>
                {n < step && was[n].yours.by && <span>{modelName(was[n].yours.by!)}</span>}
                {n < step && wordsOf(trial.was, was[n]) && <CopyIconButton text={() => wordsOf(trial.was, was[n])} />}
              </header>
              {n < step ? was[n].to > was[n].from ? all(trial.was, was[n], true) : <p className="field-note">{t('It has no answer to this yet.')}</p> : <p className="field-note">{t("Your story wasn't asked this.")}</p>}
            </div>
            <div className="story-trial-side" data-side="test">
              <header>
                <b>{t('Test')}</b>
                <span>{one.yours.by ? modelName(one.yours.by) : trial.name}</span>
                {wordsOf(current.entries, one) && !(current.running && n === own.length - 1) && <CopyIconButton text={() => wordsOf(current.entries, one)} />}
              </header>
              {all(current.entries, one, false)}
            </div>
          </div>
        </section>
      ))}
    </div>
  )
}

/** What can be done with a test, above the message box. */
export function TrialBar({ current, trial, canSend }: { current: CodeSessionView; trial: StoryTrial; canSend: boolean }) {
  const [asking, setAsking] = useState(false)
  const there = useCode((s) => s.sessions.some((x) => x.id === trial.of))
  const { nextInTrial, keepTrial, dropTrial, open } = useCode.getState()
  const next = nextToTry(trial, current.entries)
  const kept = trial.kept === current.entries.length
  const title = trial.title.length > 48 ? `${trial.title.slice(0, 48).trimEnd()}…` : trial.title
  const answered = current.entries.length > trial.at + 1
  if (asking)
    return (
      <div className="code-plan-bar story-trial-bar" role="group" aria-label={t('Throw the test away')} {...asks}>
        <span>{t("Throw this test away? Its copy of the story goes to the Recycle Bin and this page is deleted. Your story isn't touched.")}</span>
        <button className="tw-btn tw-btn-primary tw-btn-sm" onClick={() => void dropTrial()}>
          {t('Throw it away')}
        </button>
        <button className="tw-btn tw-btn-sm" onClick={() => setAsking(false)}>
          {t('Keep it')}
        </button>
      </div>
    )
  return (
    <div className="code-plan-bar story-trial-bar" role="group" aria-label={t('This is a test')}>
      <span>{kept ? t('Added to “{title}” as a version of the message. The arrows beside it there show it, with its files.', { title }) : t('A test in a copy of “{title}”. Nothing here reaches your story.', { title })}</span>
      {next !== null && (
        <button className="tw-btn tw-btn-sm" disabled={!canSend} title={t('Sends what you wrote next in your story: “{text}”', { text: next.slice(0, 120) })} onClick={() => void nextInTrial()}>
          {t('Send my next message too')}
        </button>
      )}
      {there && !kept && (
        <button className="tw-btn tw-btn-sm" disabled={current.running || !answered} title={t('Adds it to your story as one more version of the message. What is on its page stays there.')} onClick={() => void keepTrial()}>
          {t('Add to my story as a version')}
        </button>
      )}
      <button className="tw-btn tw-btn-sm" disabled={current.running} onClick={() => setAsking(true)}>
        {t('Throw away')}
      </button>
      {there && (
        <button className="tw-btn tw-btn-primary tw-btn-sm" onClick={() => void open(trial.of)}>
          {t('Back to my story')}
        </button>
      )}
    </div>
  )
}
