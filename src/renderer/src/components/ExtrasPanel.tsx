import { useEffect, useState } from 'react'
import type { ExtraDetail, ExtraKind, ExtraView } from '@shared/extras'
import type { EngineView } from '@shared/story'
import { panel } from '../focus'
import { useCode } from '../codeStore'
import { t } from '@/words'

// The extras a coding session can have on Claude Code or OpenCode. Each is off until you have
// looked at it: the button that turns one on is under what is in it, not beside its name.

const GROUPS: { title: string; kinds: ExtraKind[] }[] = [
  { title: t('Skills'), kinds: ['skill'] },
  { title: t('Helpers'), kinds: ['helper'] },
  { title: t('MCP servers'), kinds: ['server'] },
  { title: t('Runs by itself'), kinds: ['hooks', 'plugin'] }
]

export function ExtrasPanel({ session, engine, onClose }: { session: string; engine: EngineView; onClose: () => void }) {
  const extras = useCode((s) => s.extras)
  const [looking, setLooking] = useState<ExtraDetail | null>(null)
  const [touched, setTouched] = useState(false)
  useEffect(() => void useCode.getState().loadExtras(), [session])
  const look = async (id: string): Promise<void> => setLooking(looking?.id === id ? null : await useCode.getState().showExtra(id))
  const set = async (id: string, seen: string | null): Promise<void> => {
    await useCode.getState().setExtra(id, seen)
    setLooking(null)
    setTouched(true)
  }
  return (
    <section
      className="story-accounts code-extras"
      {...panel}
      aria-label={t('Extras')}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>{t('Extras')}</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          {t('Done')}
        </button>
      </div>
      <p className="field-note">
        {extras?.length === 0
          ? t('Nothing found for this folder. Skills go in .claude/skills, helpers in .claude/agents, and MCP servers in .mcp.json or in Settings, Tools.')
          : t("Found in this project, your user folder and Settings. Each is off in this folder until you've looked at it, and goes off again if it changes.")}
      </p>
      <div className="code-extras-list">
        {GROUPS.map(({ title, kinds }) => {
          const here = (extras ?? []).filter((x) => kinds.includes(x.kind))
          return (
            here.length > 0 && (
              <section key={title} aria-label={title}>
                <h3>{title}</h3>
                <ul>
                  {here.map((x) => (
                    <Row key={x.id} x={x} engine={engine} detail={looking?.id === x.id ? looking : null} onLook={() => void look(x.id)} onSet={(seen) => void set(x.id, seen)} />
                  ))}
                </ul>
              </section>
            )
          )
        })}
      </div>
      {touched && engine.context > 0 && <p className="field-note">{t("This starts with your next message. If the agent's tools change, that message sends the whole session again once instead of reading it from the cache.")}</p>}
    </section>
  )
}

function Row({ x, engine, detail, onLook, onSet }: { x: ExtraView; engine: EngineView; detail: ExtraDetail | null; onLook: () => void; onSet: (seen: string | null) => void }) {
  const elsewhere = x.only && x.only !== engine.runner
  const state = x.state === 'on' ? (elsewhere ? t('On, with OpenCode only') : t('On')) : x.state === 'changed' ? t("Changed, so it's off") : elsewhere ? t('With OpenCode only') : ''
  return (
    <li data-extra={x.id}>
      <div className="story-account-row">
        <span className="code-extra-name">{x.name}</span>
        <span className="field-note code-extra-about" title={x.problem ?? x.description}>
          {x.problem ?? x.description}
        </span>
        <span className="tw-spacer" />
        {state && <span className={`code-extra-state code-extra-${x.state}`}>{state}</span>}
        {x.state !== 'off' && (
          <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={() => onSet(null)}>
            {t('Turn off')}
          </button>
        )}
        <button className="tw-btn tw-btn-sm" aria-expanded={!!detail} aria-label={t('Look at {name}', { name: x.name })} onClick={onLook}>
          {detail ? t('Close') : t('Look')}
        </button>
      </div>
      {detail && (
        <div className="code-extra-detail">
          <p className="field-note">{t('From: {from}', { from: x.from })}</p>
          {detail.parts.map((p) => (
            <figure key={p.name}>
              <figcaption>{p.name}</figcaption>
              <pre>{p.text}</pre>
            </figure>
          ))}
          <div className="code-extra-yes">
            <p className="field-note">{x.problem ?? detail.means}</p>
            {!x.problem && x.state !== 'on' && (
              <button className="tw-btn tw-btn-primary tw-btn-sm" onClick={() => onSet(detail.seen)}>
                {t('Turn on in this folder')}
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  )
}
