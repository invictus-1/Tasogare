import { useState, useSyncExternalStore } from 'react'
import { computeVerdict, ELO_K, ELO_START, keepSide, MAX_PASSAGES, passageLetter, criteriaOf, roundPairs, runError, sameRubric, score, shownText, titleOf, type JudgeInput, type Judgment } from '@shared/judge'
import { formatTokens } from '@shared/pricing'
import { battleState, judgmentState, useJudge } from '../judgeStore'
import { renderMarkdown, renderMarkdownLive } from '../markdown'
import { modelName, optionsFor, useStore } from '../store'
import { readStream, subscribeStream } from '../stream'
import { CloseIcon, PaperclipIcon, PlusIcon, SidebarIcon, TrashIcon, TrophyIcon } from './Icons'
import { ArenaBoard } from './Arena'
import { BattleForm, BattleScreen } from './Battle'
import { ModelField } from './ModelPicker'
import { RubricActions } from './Rubrics'
import { AND, date, number, sentences, t, tn } from '@/words'

const words = (s: string): number => s.match(/\S+/g)?.length ?? 0
const fmt = (n: number | null): string => (n === null ? '–' : score(n))

async function pickText(): Promise<{ name: string; text: string }[]> {
  try {
    return await window.twilight.pickAttachments()
  } catch (err) {
    useJudge.setState({ error: err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err) })
    return []
  }
}

// ——— Setting up a comparison ———

/** Every passage in the draft, A and B first, then any added for a round. */
const draftPassages = (d: JudgeInput): { passage: string; label: string }[] => [
  { passage: d.passageA, label: d.labelA },
  { passage: d.passageB, label: d.labelB },
  ...(d.morePassages ?? [])
]

function PassageInput({ index }: { index: number }) {
  const draft = useJudge((s) => s.draft)!
  const update = useJudge((s) => s.updateDraft)
  const side = passageLetter(index)
  const { passage: text, label } = draftPassages(draft)[index]
  const set = (patch: { passage?: string; label?: string }): void => {
    if (index === 0) update({ ...(patch.passage !== undefined && { passageA: patch.passage }), ...(patch.label !== undefined && { labelA: patch.label }) })
    else if (index === 1) update({ ...(patch.passage !== undefined && { passageB: patch.passage }), ...(patch.label !== undefined && { labelB: patch.label }) })
    else {
      // Read the list fresh: a file load sets text and label in one go, after an await.
      const latest = useJudge.getState().draft?.morePassages ?? []
      update({ morePassages: latest.map((p, j) => (j === index - 2 ? { ...p, ...patch } : p)) })
    }
  }
  return (
    <section className={`judge-passage judge-passage-${index < 2 ? side.toLowerCase() : 'more'}`} data-passage={side}>
      <header className="judge-passage-head">
        <span className="tw-pane-tag">{side}</span>
        <input className="judge-label" value={label} placeholder={t('Who wrote it (hidden from the judge)')} onChange={(e) => set({ label: e.target.value })} />
        <button
          className="tw-btn tw-btn-ghost tw-btn-icon"
          aria-label={t('Load passage {side} from a file', { side })}
          title={t('Load from a file')}
          onClick={async () => {
            const [file] = await pickText()
            if (file) set({ passage: file.text, label: label || file.name })
          }}
        >
          <PaperclipIcon />
        </button>
        {index >= 2 && (
          <button
            className="tw-btn tw-btn-ghost tw-btn-icon judge-passage-remove"
            aria-label={t('Remove passage {side}', { side })}
            title={t('Remove this passage')}
            onClick={() => update({ morePassages: (draft.morePassages ?? []).filter((_, j) => j !== index - 2) })}
          >
            <CloseIcon />
          </button>
        )}
      </header>
      <textarea value={text} placeholder={t('Paste passage {side}', { side })} onChange={(e) => set({ passage: e.target.value })} />
      <span className="field-note">{tn('{n} words', words(text), { one: '{n} word' })}</span>
    </section>
  )
}

function JudgeForm() {
  const draft = useJudge((s) => s.draft)!
  const rubrics = useJudge((s) => s.rubrics)
  const update = useJudge((s) => s.updateDraft)
  const models = useStore((s) => s.models)
  const providers = useStore((s) => s.providers)
  const folders = useStore((s) => s.folders)
  const options = optionsFor(models, providers, draft.judgeProviderId, draft.judgeModelId)
  const saved = rubrics.find((r) => r.id === draft.rubricId)
  // A draft made from an earlier comparison is judged with the rubric as it was then, while that
  // rubric is still the one chosen: the saved one may have been edited or deleted since.
  const kept = draft.rubricAsJudged && draft.rubricAsJudged.id === draft.rubricId ? draft.rubricAsJudged : null
  const asJudged = !!kept && (!saved || !sameRubric(kept, saved))
  const rubric = (asJudged ? kept : null) ?? saved ?? rubrics[0]
  const contextChars = draft.contextDocs.reduce((n, d) => n + d.text.length, 0) + draft.systemPrompt.length + draft.authorPrompt.length
  const passages = draftPassages(draft)
  const ready = passages.every((p) => p.passage.trim())
  const round = passages.length > 2
  const pairs = roundPairs(passages.length).length
  const runs = pairs * (draft.bothOrders ? 2 : 1)
  const labels = passages.map((p) => p.label.trim())
  const unlabelled = labels.some((l) => !l)
  const repeated = labels.find((l, i) => l && labels.indexOf(l) !== i)

  return (
    <div className="judge-form">
      {draft.rubricAsJudged && (
        <p className="field-note judge-carried">
          {sentences(
            t('From an earlier comparison: its prompts, reference files, rubric and judge are carried over, so this one is measured the same way.'),
            !draft.passageB.trim() && t('Add the new passage as B.')
          )}
        </p>
      )}
      <label className="field">
        <span className="field-label">{t('Title')}</span>
        <input value={draft.title} placeholder={t('e.g. Chapter 7 opening — Opus 5.5 vs Sonnet 5.5')} onChange={(e) => update({ title: e.target.value })} />
      </label>

      <div className="judge-passages">
        {passages.map((_, i) => (
          <PassageInput key={i} index={i} />
        ))}
      </div>
      <div className="judge-add-row">
        {passages.length < MAX_PASSAGES && (
          <button className="tw-btn tw-btn-sm judge-add-passage" onClick={() => update({ morePassages: [...(draft.morePassages ?? []), { passage: '', label: '' }] })}>
            <PlusIcon size={14} />
            {t('Add a passage')}
          </button>
        )}
        <span className="field-note">
          {round
            ? sentences(
                tn('A round: each of the {n} pairs is judged blind as its own comparison, and the round gets its own leaderboard.', pairs, { one: 'A round: the {n} pair is judged blind as its own comparison, and the round gets its own leaderboard.' }),
                unlabelled && t('Unlabelled passages are left out of the leaderboard.')
              )
            : t('Add more passages, up to {most}, to judge every pair and rank them.', { most: MAX_PASSAGES })}
        </span>
      </div>

      <h3 className="settings-section">{round ? t('What the passages were written from') : t('What both passages were written from')}</h3>
      <label className="field">
        <span className="field-label">{t('Author prompt')}</span>
        <textarea rows={3} value={draft.authorPrompt} placeholder={t('The prompt both models answered')} onChange={(e) => update({ authorPrompt: e.target.value })} />
      </label>
      <div className="field">
        <span className="field-label judge-row">
          {t('Writing system prompt')}
          {folders.some((f) => f.systemPrompt.trim()) && (
            <select value="" aria-label={t("Use a workspace's prompt…")} onChange={(e) => {
              const ws = folders.find((f) => f.id === e.target.value)
              if (ws) update({ systemPrompt: ws.systemPrompt })
            }}>
              <option value="">{t("Use a workspace's prompt…")}</option>
              {folders.filter((f) => f.systemPrompt.trim()).map((f) => (
                <option key={f.id} value={f.id}>{f.name}</option>
              ))}
            </select>
          )}
        </span>
        <textarea rows={4} aria-label={t('Writing system prompt')} value={draft.systemPrompt} placeholder={t('The system prompt both models had (the judge scores against it)')} onChange={(e) => update({ systemPrompt: e.target.value })} />
      </div>
      <div className="field">
        <span className="field-label">{t('Reference files for the judge (character profiles, series notes…)')}</span>
        <div className="tw-attach">
          {draft.contextDocs.map((d, i) => (
            <span key={`${d.name}-${i}`} className="tw-badge attach-chip">
              <PaperclipIcon size={13} />
              {d.name}
              {AND}
              <span className="attach-size">~{formatTokens(Math.round(d.text.length / 4))}</span>
              <button className="attach-remove" aria-label={t('Remove {name}', { name: d.name })} onClick={() => update({ contextDocs: draft.contextDocs.filter((_, j) => j !== i) })}>
                <CloseIcon size={11} />
              </button>
            </span>
          ))}
          <button className="tw-btn tw-btn-sm" onClick={async () => update({ contextDocs: [...draft.contextDocs, ...(await pickText())] })}>
            <PaperclipIcon size={14} />
            {t('Attach files')}
          </button>
        </div>
        <span className="field-note">{t('Shared context, ~{size} tokens: sent once, cached, and reused by the second run.', { size: formatTokens(Math.round(contextChars / 4)) })}</span>
      </div>
      <label className="field">
        <span className="field-label">{t('Anything else to ask the judge (optional)')}</span>
        <textarea
          rows={3}
          value={draft.extraInstructions}
          placeholder={t("e.g. Pay special attention to how each handles Wren's register under pressure.")}
          onChange={(e) => update({ extraInstructions: e.target.value })}
        />
      </label>

      <h3 className="settings-section">{t('Judge')}</h3>
      <div className="judge-settings">
        <div className="field">
          <span className="field-label">{t('Judge model')}</span>
          <ModelField
            label={t('Judge model')}
            providerId={draft.judgeProviderId}
            modelId={draft.judgeModelId}
            onPick={(judgeProviderId, judgeModelId) => update({ judgeProviderId, judgeModelId, effort: null })}
          />
        </div>
        {options.efforts.length > 0 && (
          <label className="field">
            <span className="field-label">{t('Effort')}</span>
            <select value={draft.effort ?? ''} onChange={(e) => update({ effort: e.target.value || null })}>
              <option value="">{options.defaultEffort ? t('Model default ({defaultEffort})', { defaultEffort: options.defaultEffort }) : t('Model default')}</option>
              {options.efforts.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </label>
        )}
        <div className="field">
          <span className="field-label judge-row">
            {t('Rubric')}
            <RubricActions rubric={rubric} locked={asJudged} onPick={(id) => update({ rubricId: id })} />
          </span>
          <select aria-label={t('Rubric')} value={draft.rubricId} onChange={(e) => update({ rubricId: e.target.value })}>
            {kept && !saved && <option value={kept.id}>{t('{name} (as judged before)', { name: shownText(kept, kept.name) })}</option>}
            {rubrics.map((r) => <option key={r.id} value={r.id}>{shownText(r, r.name)}</option>)}
          </select>
        </div>
      </div>
      {rubric && <p className="field-note">{sentences(shownText(rubric, rubric.description), tn('{n} criteria: {names}.', rubric.criteria.length, { one: '{n} criterion: {names}.', names: criteriaOf(rubric) }))}</p>}
      {asJudged && (
        <p className="field-note judge-as-judged">
          {saved
            ? t('Judging with this rubric as it was in the earlier comparison: the saved one has since changed.')
            : t('Judging with this rubric as it was in the earlier comparison: the saved one has since been deleted.')}{' '}
          {saved && (
            <button className="link-btn" onClick={() => update({ rubricAsJudged: undefined })}>
              {t('Use the saved one')}
            </button>
          )}
        </p>
      )}
      <label className="check">
        <input type="checkbox" checked={draft.bothOrders} onChange={(e) => update({ bothOrders: e.target.checked })} />
        {t('Judge twice with the order swapped (judges tend to favour whichever passage comes first)')}
      </label>
      <p className="field-note">{t('The judge never sees model names: passages are labelled X and Y, and mapped back to A and B afterwards.')}</p>

      <div className="dialog-actions">
        <button className="tw-btn tw-btn-ghost" onClick={() => useJudge.getState().cancel()}>
          {t('Cancel')}
        </button>
        <button
          className="tw-btn tw-btn-primary judge-run"
          disabled={!ready || (round && !!repeated)}
          title={round && repeated ? t('Two passages are both labelled {name}', { name: repeated }) : undefined}
          onClick={() => void useJudge.getState().run()}
        >
          {round
            ? tn('Start {n} judgments ({runs})', pairs, { one: 'Start {n} judgment ({runs})', runs: tn('{n} runs', runs, { one: '{n} run' }) })
            : draft.bothOrders
              ? t('Judge ({runs})', { runs: tn('{n} runs', 2, { one: '{n} run' }) })
              : t('Judge||the button')}
        </button>
      </div>
    </div>
  )
}

// ——— Leaderboard ———

const PAIR_RESULT = { tie: t('Tie'), close: t('Too close to call') } as const

function LeaderboardView() {
  const board = useJudge((s) => s.board)!
  const round = board.roundId !== null
  const leader = board.entries[0]
  const status = [
    round
      ? tn('{counted} of {n} pairs counted', board.judgments.length, { one: '{counted} of {n} pair counted', counted: board.counted })
      : tn('{n} judgments counted', board.counted, { one: '{n} judgment counted' }),
    board.running ? tn('{n} still judging', board.running, { one: '{n} still judging' }) : ''
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <div className="judge-result leaderboard" data-round={board.roundId ?? ''}>
      <section className="board-head">
        <div className="verdict-head">
          <h2 className="t-title">{leader ? t('{name} leads', { name: leader.label }) : round && board.running ? t('Judging the pairs…') : t('Nothing ranked yet')}</h2>
          <span className="field-note board-status">{status}</span>
        </div>
        {round && (
          <button className="link-btn board-overall" onClick={() => void useJudge.getState().openBoard(null)}>
            {t('Show the overall leaderboard')}
          </button>
        )}
      </section>

      {board.entries.length > 0 ? (
        <table className="criteria-table board-table">
          <thead>
            <tr>
              <th className="num">#</th>
              <th>{t('Label')}</th>
              <th className="num">{t('Rating')}</th>
              <th className="rec">{t('W–L–T')}</th>
              <th className="num">{t('Average score')}</th>
              <th className="num">{t('Judgments')}</th>
            </tr>
          </thead>
          <tbody>
            {board.entries.map((e, i) => (
              <tr
                key={e.label}
                className={i === 0 ? 'board-leader' : ''}
                data-label={e.label}
                data-rank={i + 1}
                data-rating={Math.round(e.rating)}
                data-record={`${e.wins}-${e.losses}-${e.ties}`}
              >
                <td className="num">{i + 1}</td>
                <td className="board-label">{e.label}</td>
                <td className="num board-rating">{number(Math.round(e.rating))}</td>
                <td className="num rec">
                  {e.wins}–{e.losses}–{e.ties}
                </td>
                <td className="num">{fmt(e.averageScore)}</td>
                <td className="num">{e.judgments}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="empty board-empty">
          <TrophyIcon size={28} />
          <p className="empty-sub">
            {round
              ? board.running
                ? t('Pairs join the table as they finish.')
                : t("This round's passages aren't labelled, so there's nothing to rank.")
              : t('Label the passages when you set up a comparison, and finished judgments are tallied here by label.')}
          </p>
        </div>
      )}

      {round && board.judgments.length > 0 && (
        <section className="board-pairs">
          <h3 className="settings-section">{t('Pairs in this round')}</h3>
          {board.judgments.map((j) => (
            <button key={j.id} className="tw-conv board-pair" data-status={j.status} onClick={() => void useJudge.getState().open(j.id)}>
              <span className="tw-conv-title">{titleOf(j.title)}</span>
              {AND}
              <span className="tw-conv-meta">
                {j.status === 'running'
                  ? t('Judging…')
                  : j.status === 'error'
                    ? t('Failed')
                    : j.winner === 'A' || j.winner === 'B'
                      ? t('{name} won', { name: (j.winner === 'A' ? j.labelA : j.labelB) || j.winner })
                      : j.winner
                        ? PAIR_RESULT[j.winner]
                        : t('No verdict')}
              </span>
            </button>
          ))}
        </section>
      )}

      {!round && <ArenaBoard />}

      <p className="field-note">
        {t('Counted by label, from finished judgments where both passages are labelled. Ratings are Elo-style: every label starts at {start}, and each judgment, oldest first, moves the two by up to {most} points, more for an upset. A tie or a too-close call counts as half a win each.', { start: ELO_START, most: ELO_K })}
      </p>
    </div>
  )
}

// ——— Results ———

function RunReport({ judgment, index }: { judgment: Judgment; index: number }) {
  const run = judgment.runs[index]
  const nodeId = `${judgment.id}:${index}`
  const subscribe = (cb: () => void): (() => void) => subscribeStream(nodeId, cb)
  const live = useSyncExternalStore(subscribe, () => readStream(nodeId).text)
  if (run.status === 'streaming') {
    return live ? (
      <div className="md judge-report" dangerouslySetInnerHTML={{ __html: renderMarkdownLive(live) }} />
    ) : (
      <div className="msg-pending">
        <span className="tw-spin" /> {index === 1 ? t('Waiting for the first run, so this one can read its cache') : t('Judging')}
      </div>
    )
  }
  return (
    <>
      {run.error && <div className="tw-msg-error"><strong>{run.status === 'stopped' ? t('Stopped.') : t('Problem.')}</strong> {runError(run.error)}</div>}
      {run.text && <div className="md judge-report" dangerouslySetInnerHTML={{ __html: renderMarkdown(nodeId, run.text) }} />}
    </>
  )
}

function ScoreBar({ value, side }: { value: number | null; side: 'a' | 'b' }) {
  return (
    <div className="score">
      <div className="score-track">
        <div className={`score-fill score-${side}`} style={{ width: `${value === null ? 0 : value * 10}%` }} />
      </div>
      <span className="score-num">{fmt(value)}</span>
    </div>
  )
}

function JudgeResult() {
  const judgment = useJudge((s) => s.current)!
  const models = useStore((s) => s.models)
  const [revealed, setRevealed] = useState(false)
  const [tab, setTab] = useState(0)
  const v = computeVerdict(judgment.rubric, judgment.runs)
  const running = judgment.runs.some((r) => r.status === 'streaming')
  const { input } = judgment
  const name = (side: 'A' | 'B'): string => {
    const label = side === 'A' ? input.labelA : input.labelB
    return revealed && label ? `${side} · ${label}` : side
  }
  const headline = running
    ? t('Judging…')
    : v.winner === 'A' || v.winner === 'B'
      ? t('{side} is better written', { side: name(v.winner) })
      : v.winner === 'tie'
        ? t('A tie')
        : v.winner === 'close'
          ? t('Too close to call')
          : t('No verdict')
  const picked = (won: string | null | undefined): string => (won === 'tie' ? t('tie') : (won ?? '–'))
  const agreement =
    v.agreement === 'agree'
      ? (v.runWinners[0] === 'tie' ? t('Both orders agree (tie).') : t('Both orders agree ({side} both times).', { side: v.runWinners[0] ?? '–' }))
      : v.agreement === 'flipped'
        ? t('The order changed the verdict: run 1 picked {first}, run 2 picked {second}.', { first: picked(v.runWinners[0]), second: picked(v.runWinners[1]) })
        : v.agreement === 'single'
          ? t('Judged once, in one order.')
          : ''

  return (
    <div className="judge-result">
      <section className={`verdict verdict-${(v.winner ?? 'none').toString().toLowerCase()}`}>
        <div className="verdict-head">
          <h2 className="t-title">{headline}</h2>
          <span className="field-note">
            {modelName(models, input.judgeModelId)} · {shownText(judgment.rubric, judgment.rubric.name)}
          </span>
        </div>
        <div className="verdict-scores">
          <div>
            <span className="tw-pane-tag judge-tag-a">A</span> <b>{fmt(v.overallA)}</b>
          </div>
          <div>
            <span className="tw-pane-tag judge-tag-b">B</span> <b>{fmt(v.overallB)}</b>
          </div>
        </div>
        {agreement && <p className="field-note">{sentences(agreement, t('Overall scores are weighted by the rubric and averaged across runs.'))}</p>}
        {(input.labelA || input.labelB) && !running && (
          <button className="tw-btn tw-btn-sm" onClick={() => setRevealed((r) => !r)}>
            {revealed ? t('Hide who wrote which') : t('Reveal who wrote which')}
          </button>
        )}
        {revealed && (
          <p className="reveal">
            {t('A was {a} · B was {b}', { a: input.labelA || t('unlabelled'), b: input.labelB || t('unlabelled') })}
          </p>
        )}
        {!running && (
          <div className="verdict-next">
            <span className="verdict-next-text">
              <b>{t('Judge a new passage against one of these')}</b>
              <span className="field-note">{t('Same prompt, reference files, rubric and judge. The other side starts empty for the new passage.')}</span>
            </span>
            {(['A', 'B'] as const).map((side) => (
              <button
                key={side}
                className="tw-btn judge-keep"
                data-side={side}
                title={t('Starts a new comparison with passage {side} kept and the other side empty', { side })}
                onClick={() => useJudge.getState().newDraft(keepSide(judgment, side))}
              >
                <PlusIcon />
                {t('New passage vs {side}', { side: name(side) })}
              </button>
            ))}
          </div>
        )}
      </section>

      <table className="criteria-table">
        <thead>
          <tr>
            <th>{t('Criterion')}</th>
            <th>{t('Weight')}</th>
            <th>A</th>
            <th>B</th>
          </tr>
        </thead>
        <tbody>
          {v.criteria.map((c) => (
            <tr key={c.id} className={c.A === null && c.B === null ? 'criterion-na' : ''}>
              <td>{shownText(judgment.rubric, c.name)}</td>
              <td className="num">{number(c.weight)}</td>
              <td><ScoreBar value={c.A} side="a" /></td>
              <td><ScoreBar value={c.B} side="b" /></td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="tw-seg run-tabs" role="tablist">
        {judgment.runs.map((r, i) => (
          <button key={i} role="tab" aria-pressed={tab === i} onClick={() => setTab(i)}>
            {t('Run {place}', { place: i + 1 })} · {r.order === 'AB' ? 'X = A, Y = B' : 'X = B, Y = A'}
          </button>
        ))}
      </div>
      <RunReport key={tab} judgment={judgment} index={Math.min(tab, judgment.runs.length - 1)} />
    </div>
  )
}

/** Deleting a battle asks once more: what the models wrote goes with it. */
function DeleteBattle({ id }: { id: string }) {
  const [confirming, setConfirming] = useState(false)
  return confirming ? (
    <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag danger-text battle-delete" title={t('The passes written here are removed. The comparisons that judged them stay in the list.')} onClick={() => void useJudge.getState().removeBattle(id)}>
      {t('Delete this battle and its passes')}
    </button>
  ) : (
    <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag battle-delete" onClick={() => setConfirming(true)}>
      <TrashIcon />
      {t('Delete')}
    </button>
  )
}

export function JudgeView() {
  const current = useJudge((s) => s.current)
  const draft = useJudge((s) => s.draft)
  const board = useJudge((s) => s.board)
  const error = useJudge((s) => s.error)
  const toggleSidebar = useStore((s) => s.toggleSidebar)
  // Past comparisons are listed in the sidebar and on the start page; whatever is open, the
  // header has the way back to that page, and so does the top of the sidebar.
  const list = useJudge((s) => s.list)
  const battles = useJudge((s) => s.battles)
  const battle = useJudge((s) => s.battle)
  const battleDraft = useJudge((s) => s.battleDraft)
  const running = current?.runs.some((r) => r.status === 'streaming')
  const roundRunning = board?.judgments.filter((j) => j.status === 'running') ?? []
  const title = draft
    ? t('New comparison')
    : battleDraft
      ? t('New battle')
      : current
        ? titleOf(current.input.title) || t('Comparison')
        : battle
          ? battle.battle.setup.title || t('Battle')
          : board
            ? board.roundId
              ? board.roundTitle || t('Round')
              : t('Leaderboard')
            : t('Judge')

  return (
    <main className="chat judge">
      <header className="chat-head drag">
        <button className="tw-btn tw-btn-ghost tw-btn-icon no-drag" aria-label={t('Toggle sidebar (Ctrl+B)')} onClick={toggleSidebar}>
          <SidebarIcon />
        </button>
        <h1 className="chat-title">{title}</h1>
        {(current || board || battle) && (
          <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag judge-home" title={t('Back to the list of every comparison')} onClick={() => useJudge.getState().home()}>
            {t('All comparisons')}
          </button>
        )}
        {current?.battleId && battles.some((b) => b.id === current.battleId) && (
          <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag judge-to-battle" onClick={() => void useJudge.getState().openBattle(current.battleId ?? '')}>
            {t('Back to the battle')}
          </button>
        )}
        {battle && !battleDraft && !draft && !current && <DeleteBattle key={battle.battle.id} id={battle.battle.id} />}
        {current?.roundId && (
          <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag" onClick={() => void useJudge.getState().openBoard(current.roundId)}>
            <TrophyIcon />
            {t('Round leaderboard')}
          </button>
        )}
        {!draft && !current && roundRunning.length > 0 && (
          <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag" onClick={() => roundRunning.forEach((j) => void window.twilight.stopJudge(j.id))}>
            {t('Stop')}
          </button>
        )}
        {current && running && (
          <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag" onClick={() => void useJudge.getState().stop()}>
            {t('Stop')}
          </button>
        )}
        {current && !running && (
          <>
            <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag" onClick={() => useJudge.getState().newDraft({ ...current.input, rubricAsJudged: current.rubric })}>
              {t('Edit and re-run')}
            </button>
            <button className="tw-btn tw-btn-ghost tw-btn-sm no-drag" onClick={() => void useJudge.getState().remove(current.id)}>
              <TrashIcon />
              {t('Delete')}
            </button>
          </>
        )}
      </header>
      {error && (
        <div className="tw-msg-error judge-error" role="alert" onClick={() => useJudge.setState({ error: null })}>
          <strong>{t('Problem.')}</strong> {error}
        </div>
      )}
      <div className="judge-scroll">
        {draft ? (
          <JudgeForm />
        ) : battleDraft ? (
          <BattleForm />
        ) : current ? (
          // Keyed, so a judgment opens on its own first tab with its own names still hidden.
          <JudgeResult key={current.id} />
        ) : battle ? (
          <BattleScreen key={battle.battle.id} />
        ) : board ? (
          <LeaderboardView />
        ) : (
          <div className="empty">
            <h2 className="t-display">{t('Judge passages')}</h2>
            <p className="empty-sub">{t('Blind, rubric-scored, judged in both orders. Paste two passages or a round of up to six, use “Judge A vs B” from a split chat, or have two models write fresh from one prompt.')}</p>
            <div className="judge-start-actions">
              <button className="tw-btn tw-btn-primary" onClick={() => useJudge.getState().newDraft()}>
                <PlusIcon />
                {t('New comparison')}
              </button>
              <button className="tw-btn judge-new-battle" title={t('Two models write from the same prompt and files, with no chat behind them, as many passes as you want')} onClick={() => useJudge.getState().newBattle()}>
                <PlusIcon />
                {t('New battle')}
              </button>
              {list.length > 0 && (
                <button className="tw-btn" onClick={() => void useJudge.getState().openBoard(null)}>
                  <TrophyIcon />
                  {t('Leaderboard')}
                </button>
              )}
            </div>
            {battles.length > 0 && (
              <section className="judge-past judge-battles" aria-label={t('Battles')}>
                <h3 className="judge-past-title">
                  {t('Battles')}
                  <span>{number(battles.length)}</span>
                </h3>
                <div className="judge-past-list">
                  {battles.map((b) => (
                    <button key={b.id} className="judge-past-item judge-battle-item" onClick={() => void useJudge.getState().openBattle(b.id)}>
                      <span className="judge-past-name">{b.title}</span>
                      <span className="judge-past-meta">
                        {battleState(b)} · {date(b.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
            {list.length > 0 && (
              <section className="judge-past" aria-label={t('Past comparisons')}>
                <h3 className="judge-past-title">
                  {t('Past comparisons')}
                  <span>{number(list.length)}</span>
                </h3>
                <p className="field-note">{t("Kept until you delete them. Open one to read it again, or to edit and re-run it with a new model's passages.")}</p>
                <div className="judge-past-list">
                  {list.map((j) => (
                    <button key={j.id} className="judge-past-item" onClick={() => void useJudge.getState().open(j.id)}>
                      <span className="judge-past-name">{j.title}</span>
                      <span className="judge-past-meta">
                        {judgmentState(j)} · {date(j.createdAt, { month: 'short', day: 'numeric', year: 'numeric' })}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>
    </main>
  )
}

export type { JudgeInput }
