// node scripts/test-edition-choices.mjs
// A shared settings record, two editions and no installed runners.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/main/code/engine.ts', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '').replace(/^export /gm, '')
let local = false
const { beginEngine, choicesOf, setEngine } = runInNewContext(stripTypeScriptTypes(source) + '\n;({beginEngine, choicesOf, setEngine})', {
  plansAllowed: () => local, openCodeProgram: () => true, listAccounts: () => [{ id: 'main' }], MAIN: 'main', CLAUDE_AGENT: 'claude-agent',
  SIGN_IN: 'signin:', signInOf: id => id === 'signin:openai', getProvider: id => ({ enabled: id === 'studio' })
})
for (const provider of ['signin:openai', 'claude-agent']) {
  local = false
  const previous = { provider, model: 'Lamp', effort: '' }
  const state = beginEngine({ runner: 'opencode', open: previous })
  assert.equal(state.open, null)
  setEngine(state, { effort: 'medium' })
  const saved = choicesOf(state, previous)
  assert.equal(beginEngine(saved).open, null)
  local = true
  console.log(provider, 'after switching back', beginEngine(saved).open?.provider ?? 'missing')
  assert.equal(beginEngine(saved).open?.provider, provider)
  local = false
  setEngine(state, { open: { provider: 'studio', model: 'Lamp' } })
  assert.equal(choicesOf(state, previous).open.provider, 'studio')
}
