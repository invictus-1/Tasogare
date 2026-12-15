// node scripts/test-story-recovery.mjs
// Exercise the two file operations with memory in place of the desktop, disk and database.
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import assert from 'node:assert/strict'
import { runInNewContext } from 'node:vm'

function operation(file, name, context) {
  const source = readFileSync(new URL('../src/main/code/' + file + '.ts', import.meta.url), 'utf8')
  const start = source.indexOf('async function ' + name + '(')
  const end = source.indexOf('\n}', start)
  if (start < 0 || end < 0) throw Error('Missing operation ' + name)
  return runInNewContext('(' + stripTypeScriptTypes(source.slice(start, end + 2)) + ')', context)
}

async function trial(version, secondFailure) {
  const files = new Map([['one', 'first'], ['two', 'second'], ['three', 'third']])
  const original = new Map(files)
  const restored = []
  const write = async (_, path, value) => {
    if (value === 'new' && path === 'three') throw Error('Save failed')
    if (value !== 'new') {
      restored.push(path)
      if (secondFailure && path === 'two') throw Error('Restore failed')
    }
    files.set(path, value)
  }
  const ws = {
    place: write, writeWhole: write, snapshot: async () => {}, inside: (_, path) => path,
    snapshotFiles: async () => [...original].map(([path, backup]) => ({ path, backup }))
  }
  const context = {
    ws, Error, at: (_, path) => ({ full: path, rel: path }), existsSync: path => files.has(path),
    read: async path => files.get(path), fs: { readFile: async path => (files.has(path) ? files.get(path) : path) }, archiveTexts: () => new Map(), inArchive: () => false,
    isMemory: () => false, storyArea: () => 'free'
  }
  context.putBack = operation('storyTools', 'putBack', context)
  const host = { id: 'sample', folder: 'paper', nextSnapshot: () => 1, snapshots: [] }
  const run = version
    ? () => operation('takes', 'change', context)([...original].map(([path, back]) => ({ root: host.folder, path, from: 'new', back })))
    : () => operation('storyTools', 'apply', context)(host, [...original].map(([path, before]) => ({ from: path, to: path, before, after: 'new' })), 'sample', null)
  const message = await run().then(() => assert.fail('Expected a failed save'), err => err.message)
  assert.equal(files.get('one'), 'first')
  assert.equal(files.get('two'), secondFailure ? 'new' : 'second')
  assert.equal(files.get('three'), 'third')
  assert.deepEqual(restored.sort(), ['one', 'three', 'two'])
  console.log(version ? 'Version' : 'Group', secondFailure ? 'partial' : 'restored', message)
  // The reason stays in brackets, and a partial restore names what to check.
  const reason = /\((Save failed)\)$/.test(message)
  return reason && (secondFailure ? /couldn.t restore two\b/i.test(message) && !/nothing was changed|all of them are as they were/i.test(message) : /nothing was changed|all of them are as they were/i.test(message))
}

const results = []
for (const version of [true, false]) for (const failure of [false, true]) results.push(await trial(version, failure))
assert.ok(results.every(Boolean), 'The message must agree with the saved files')
