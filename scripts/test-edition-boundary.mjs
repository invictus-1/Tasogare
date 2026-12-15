// node scripts/test-edition-boundary.mjs
// No Electron or external services. The stand-in stops before any account operation.
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { runInNewContext } from 'node:vm'
import assert from 'node:assert/strict'

const load = (file, names, env) => {
  const source = readFileSync(new URL('../src/main/' + file + '.ts', import.meta.url), 'utf8')
    .replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return runInNewContext(stripTypeScriptTypes(source) + '\n;({' + names + '})', env)
}

for (const local of [false, true]) {
  const env = { __TASOGARE_LOCAL__: local, process: { env: {} }, Error }
  const edition = load('edition', 'plansAllowed, useTestPlans', env)
  edition.useTestPlans(!local)
  assert.equal(edition.plansAllowed(), local)
  let asked = 0
  const service = load('code/openCodeSignIns', 'signInState, signIn, signOut', {
    ...edition, NO_PLANS: 'No plans', Error, kvGet: () => undefined,
    signInService: () => ({}),
    withOpenCode: async () => { asked++; throw Error('Stand-in reached') }
  })
  assert.equal(service.signInState().signIns.length > 0, local)
  if (!local) await assert.rejects(service.signIn('stand-in', 'openai'), /No plans/)
  const result = await service.signOut('stand-in', 'openai').then(() => '', e => e.message)
  console.log(local ? 'Local' : 'Public', result, asked)
  assert.equal(result, local ? 'Stand-in reached' : 'No plans')
  assert.equal(asked, local ? 1 : 0)
}
