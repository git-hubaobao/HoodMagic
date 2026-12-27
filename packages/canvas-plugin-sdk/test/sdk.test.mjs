import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'
import { create } from '../cli.mjs'
import { pack, unpack, registry } from '../registry.mjs'
import { serializeNode, resolveNode } from '../index.mjs'
const root = fileURLToPath(new URL('../../../output/', import.meta.url))
mkdirSync(root, { recursive: true })
const home = mkdtempSync(join(root, 'canvas-plugin-'))
const dir = create('third.note', join(home, 'plugin'))
const blob = pack(dir)
const plugin = unpack(blob)
const raw = JSON.parse(readFileSync(join(dir, 'fixture.json'), 'utf8'))
function edit(file, fn) {
  const pkg = JSON.parse(blob)
  const entry = file.endsWith('.js')
  const json = JSON.parse(pkg.files[file].slice(entry ? 15 : 0))
  fn(json)
  pkg.files[file] = (entry ? 'export default ' : '') + JSON.stringify(json)
  return JSON.stringify(pkg)
}
test('C06 migrate, serialize, render, retain original on invalid migration', () => {
  const ready = resolveNode([plugin], raw)
  assert.equal(ready.data.fields.text, 'Hello')
  assert.equal(raw.fields.body, 'Hello')
  const state = { fields: ready.data.fields, version: 2, assets: [] }
  assert.deepEqual(serializeNode(plugin, 'note', state), ready.data)
  for (const bad of [
    { ...raw, version: 9 },
    { ...raw, fields: { invalid: 'no' } },
    { ...raw, assets: [{ url: 'file:///tmp/a' }] },
  ]) {
    assert.deepEqual(resolveNode([plugin], bad), { kind: 'unknown', raw: bad })
  }
})
test('C07 durable audit and isolation across disable, update, rollback and uninstall', () => {
  const invoke = (action, arg = 'third.note') => registry(home, action, arg)
  const first = invoke('install', blob)
  assert.equal(registry(home).plugins[0].manifest.id, 'third.note')
  invoke('disable')
  assert.equal(resolveNode(registry(home).plugins, raw).kind, 'unknown')
  invoke('enable')
  assert.equal(resolveNode(registry(home).plugins, raw).kind, 'ready')
  invoke(
    'update',
    edit('plugin.json', (m) => (m.version = '1.1.0')),
  )
  assert.equal(registry(home).plugins[0].manifest.version, '1.1.0')
  invoke('rollback')
  assert.equal(registry(home).plugins[0].manifest.version, '1.0.0')
  invoke('uninstall')
  assert.equal(registry(home).plugins.length, 0)
  invoke('install', blob)
  const history = registry(home).audit
  assert.equal(history.at(-1).operationId, first.operationId)
  assert.equal(new Set(history.map((x) => x.operationId)).size, 7)
  const db = new DatabaseSync(join(home, 'registry.sqlite'))
  db.exec("UPDATE plugins SET blob='bad'")
  db.close()
  assert.equal(registry(home).statuses[0].status, 'quarantined')
  assert.equal(registry(home).plugins.length, 0)
  assert.equal(registry(home).audit.filter((x) => x.action === 'load').length, 1)
})
for (const [name, bad] of Object.entries({
  manifest: '{}',
  permissions: edit('plugin.json', (m) => m.permissions.push('filesystem')),
  schema: edit('dist/client.js', (c) => (c.nodes[0].schema.properties.text.type = 'number')),
  port: edit('dist/client.js', (c) => (c.adapters[0].port = 'image')),
  api: edit('plugin.json', (m) => (m.apiVersion = 'hoodmagic.canvas.plugin/v2')),
  range: edit('plugin.json', (m) => (m.compatibility.min = '1.2.0')),
  undeclared: edit('plugin.json', (m) => (m.contributes.tools = [])),
  migration: edit('dist/client.js', (c) => (c.nodes[0].migrations = [])),
  script: blob.replace('export default ', 'globalThis.executed=true; export default '),
  traversal: blob.replace('dist/client.js":', '../client.js":'),
  capability: edit('dist/main.js', (m) => m.generation.push({ id: 'demo', model: 'abc' })),
})) {
  test('C08 doctor rejects ' + name, () => {
    assert.throws(() => unpack(bad))
    const file = join(home, name + '.hmcanvas')
    writeFileSync(file, bad)
    const result = spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../cli.mjs', import.meta.url)), 'doctor', '--file', file],
      { encoding: 'utf8' },
    )
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Failed/)
  })
}
