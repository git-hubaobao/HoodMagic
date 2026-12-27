import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { resolveNode, serializeNode } from '../../../packages/canvas-plugin-sdk/index.mjs'
import { pack, readFile, unpack } from '../../../packages/canvas-plugin-sdk/registry.mjs'

const blob = readFile(process.argv[2])
assert.ok(pack(import.meta.dirname) === blob, 'Package differs from source')
const plugin = unpack(blob)
assert.deepEqual(plugin.manifest.permissions, ['node.edit', 'asset.text.create'])
assert.deepEqual(plugin.nodes.map(n => n.id), ['continuity', 'camera', 'lighting'])
for (const node of plugin.nodes) {
  const actions = plugin.toolbar.filter(a => a.node === node.id)
  assert.deepEqual(actions.map(a => a.command), ['publish', 'reset'])
  assert.equal(plugin.adapters.filter(a => a.node === node.id).length, 1)
  const panel = plugin.panels.find(p => p.id === node.inspector)
  const text = '07B｜' + node.title.zh + '\n' + panel.title.en
  const sha256 = createHash('sha256').update(text).digest('hex')
  const assets = [{ contentId: sha256 + '.txt', version: 1, sha256 }]
  const raw = serializeNode(plugin, node.id, { version: 1, fields: { text }, assets })
  const loaded = resolveNode([plugin], JSON.parse(JSON.stringify(raw)))
  assert.equal(loaded.kind, 'ready')
  assert.deepEqual(loaded.data, raw)
  assert.equal(resolveNode([plugin], raw, '').data.fields.text, '')
  assert.equal(resolveNode([plugin], raw, 'a'.repeat(20001)).kind, 'unknown')
  assert.deepEqual(resolveNode([], raw), { kind: 'unknown', raw })
  console.log(node.id, 'Passed')
}
