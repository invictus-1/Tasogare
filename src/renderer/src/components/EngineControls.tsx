import { useEffect, useState } from 'react'
import { signInAdvice, usesPlan, type EngineView, type OpenCodeState, type StoryEngineStatus } from '@shared/story'
import { useCode } from '../codeStore'

// What Story mode and the Code tab share when another program runs the session: whether it can
// run, and the Claude accounts to choose between.

export const tokens = (n: number): string => (n < 1000 ? String(n) : `${(n / 1000).toFixed(n < 10000 ? 1 : 0)}k`)
export const EFFORTS: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }

export const CLAUDE_AGENT = 'claude-agent'

/** Why the engine can't be sent a message as it is set now; null when it can. */
export function engineProblem(engine: StoryEngineStatus | null, st: EngineView, openCode: OpenCodeState | null): string | null {
  if (st.runner === 'opencode') {
    if (openCode && !openCode.installed) return "OpenCode isn't on this PC yet. Get it from the button below."
    if (!st.open) return 'Choose a model for OpenCode at the top.'
    if (st.open.provider !== CLAUDE_AGENT) return null
  }
  if (!engine || engine.account !== st.account) return null
  if (engine.problem) return engine.problem
  if (usesPlan(st) && !engine.plan) return signInAdvice('Claude Code isn\'t signed in with a Claude plan. Run "claude auth login" in a terminal, then check again.', st.account)
  if (!usesPlan(st) && !engine.apiKey) return 'There is no Anthropic API key in Settings → Model providers.'
  return null
}

/** Your Claude accounts, the one in use, and how to sign in to another. */
export function Accounts({ inUse, onChoose, onClose }: { inUse: string; onChoose: (id: string, name: string) => void; onClose: () => void }) {
  const accounts = useCode((s) => s.accounts)
  const [found, setFound] = useState<Record<string, StoryEngineStatus | string>>({})
  const [name, setName] = useState('')
  const ask = async (id: string, refresh: boolean): Promise<void> => {
    setFound(({ [id]: _, ...rest }) => rest)
    const status = await window.twilight.storyStatus(refresh, id).catch((err) => String(err))
    setFound((f) => ({ ...f, [id]: status }))
    if (id === inUse) void useCode.getState().checkEngine()
  }
  useEffect(() => void useCode.getState().loadAccounts(), [])
  useEffect(() => {
    for (const a of accounts) if (!found[a.id]) void ask(a.id, true)
  }, [accounts])
  const add = async (): Promise<void> => {
    if (name.trim() && (await useCode.getState().addAccount(name))) setName('')
  }
  return (
    <section
      className="story-accounts"
      aria-label="Claude accounts"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        onClose()
      }}
    >
      <div className="story-accounts-head">
        <b>Claude accounts</b>
        <button className="tw-btn tw-btn-ghost tw-btn-sm" onClick={onClose}>
          Done
        </button>
      </div>
      <ul>
        {accounts.map((a) => {
          const s = found[a.id]
          const status = typeof s === 'object' ? s : null
          return (
            <li key={a.id} data-account={a.id}>
              <div className="story-account-row">
                <label>
                  <input type="radio" name="story-account" checked={inUse === a.id} disabled={!status?.plan} onChange={() => onChoose(a.id, a.name)} />
                  {a.name}
                </label>
                <span className="field-note">{!s ? 'Checking…' : status ? (status.problem ?? (status.plan ? [status.plan, status.email].filter(Boolean).join(' · ') : 'Not signed in')) : String(s)}</span>
                <span className="tw-spacer" />
                {a.id !== 'main' && a.id !== inUse && (
                  <button className="tw-btn tw-btn-ghost tw-btn-sm" title="Takes it off this list. Claude Code stays signed in to it." onClick={() => void useCode.getState().removeAccount(a.id)}>
                    Remove
                  </button>
                )}
              </div>
              {status && !status.plan && !status.problem && (
                <div className="story-account-how">
                  <span className="field-note">To sign in, run this in PowerShell and follow Claude Code's own page. Then check again.</span>
                  <code>{a.signIn}</code>
                  <button className="tw-btn tw-btn-sm" onClick={() => void window.twilight.copyText(a.signIn)}>
                    Copy
                  </button>
                  <button className="tw-btn tw-btn-sm" onClick={() => void ask(a.id, true)}>
                    Check again
                  </button>
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <form
        className="story-account-add"
        onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}
      >
        <input value={name} maxLength={40} placeholder="Name for another account" aria-label="Name for another account" onChange={(e) => setName(e.target.value)} />
        <button className="tw-btn tw-btn-sm" type="submit" disabled={!name.trim()}>
          Add account
        </button>
      </form>
    </section>
  )
}
