'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { workload, inspect } = require('./heavy-board.cjs')
const { summarize, verdict } = require('./heavy-probe.cjs')

const assets = Array.from({ length: 100 }, (_, i) => ({ assetId: `plate-${i}`, name: `Plate ${i}`,
  assetUrl: `hoodmagic-image://artifact/plate-${i}`, namespace: 'hoodmagic', status: 'Active' }))
const [{ nodes }, { edges }] = workload(assets)
const graph = { id: 'graph', nodes, edges }

test('rich board needs all five kinds, connected originals and full drafts', () => {
  assert.equal(nodes.length, 500)
  assert.equal(inspect(graph).edges, 400)
  assert.throws(() => inspect({ ...graph, edges: edges.slice(1) }))
  assert.throws(() => workload(Array(100).fill(assets[0])))
  const empty = structuredClone(graph)
  empty.nodes.find(n => n.type === 'text_generation').data.documentText = ''
  assert.throws(() => inspect(empty))
})

function raw() {
  return { frames: Array(40).fill(32), point: { x: 60, y: 100 }, connected: true, interruptions: [],
    changes: [1, .25, 1].map(scale => ({ transform: `translate(50px, 20px) scale(${scale})` })),
    sent: Array.from({ length: 24 }, (_, i) => ({ deltaY: i < 12 ? -95 : 95, focused: true })),
    wheels: Array.from({ length: 24 }, (_, i) => ({ deltaY: i < 12 ? 95 : -95, x: 60, y: 100, ms: 100 })),
    snapshots: Array.from({ length: 6 }, () => ({ memory: [], ids: nodes.slice(0, 30).map(n => n.id), decoded: 6, edges: 20 })) }
}
const rounds = last => [raw(), raw(), last].map((data, i) => summarize(`canvas-${i + 1}`, data, graph))
test('nearest-rank p95 must pass BOTH original inclusive limits in EVERY run, not on average', () => {
  assert.equal(verdict(rounds(raw())).status, 'Passed')
  const slow = raw()
  slow.frames.fill(32.1, -3)
  assert.equal(verdict(rounds(slow)).budget, 'Failed')
  const delayed = raw()
  delayed.wheels.slice(-2).forEach(w => { w.ms = 100.1 })
  assert.equal(verdict(rounds(delayed)).budget, 'Failed')
  assert.equal(verdict(rounds(raw()).slice(0, 2)).status, 'Failed')
})
test('missing, unfocused, stationary or unfinished samples never certify a budget', () => {
  for (const patch of [r => r.frames.splice(9), r => r.wheels.splice(5), r => r.sent.pop(),
    r => { r.sent[8].focused = false }, r => { delete r.wheels[22].ms }, r => { r.changes = r.changes.slice(0, 1) },
    r => r.snapshots.forEach(s => { s.decoded = 0 }), r => r.interruptions.push('blur')]) {
    const sample = raw(); patch(sample)
    assert.deepEqual(verdict(rounds(sample)), { status: 'Failed', budget: 'Unverified', sampling: 'Failed' })
  }
})
