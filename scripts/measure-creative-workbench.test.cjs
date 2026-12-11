'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const { stats, interactionTarget, NODE_COUNT, MESSAGE_COUNT, REPETITIONS } = require('./measure-creative-workbench.cjs')

test('nearest-rank measurement retains an interaction tail without changing source samples', () => {
  const ascending = Array.from({ length: 20 }, (_, i) => i + 1)
  const raw = ascending.slice().reverse()
  assert.deepEqual(stats(raw), { samples: 20, p50: 10, p95: 19, max: 20 })
  assert.deepEqual(raw, ascending.reverse())
  assert.deepEqual(stats([0.5]), { samples: 1, p50: 0.5, p95: 0.5, max: 0.5 })
})

test('absent measurements are distinct from zero and invalid values fail', () => {
  assert.deepEqual(stats([]), { samples: 0, p50: null, p95: null, max: null })
  for (const value of [-1, NaN, Infinity]) assert.throws(() => stats([value]))
  assert.deepEqual([NODE_COUNT, MESSAGE_COUNT, REPETITIONS], [500, 1000, 3])
})


test('performance targets require actual samples and both exact inclusive budgets', () => {
  const target = (frames, input) => interactionTarget({ stage: 'canvas-1', frameIntervalMs: stats(frames), wheelHandlerToPaintOpportunityMs: stats(input) })
  assert.deepEqual(target([], []), { stage: 'canvas-1', frameP95Within32ms: false, wheelPaintOpportunityP95Within100ms: false })
  assert.deepEqual(target([32], [100]), { stage: 'canvas-1', frameP95Within32ms: true, wheelPaintOpportunityP95Within100ms: true })
  assert.deepEqual(target([32.1], [100.1]), { stage: 'canvas-1', frameP95Within32ms: false, wheelPaintOpportunityP95Within100ms: false })
})
