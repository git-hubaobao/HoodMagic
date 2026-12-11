'use strict'
const assert = require('node:assert/strict')
const { test } = require('node:test')
const { assertPostDelta } = require('./text-media.cjs')

const post = id => ({ method: 'POST', host: 'fixture.invalid', path: '/generate', id })
for (const size of [0, 1, 3]) {
  const baseline = Array.from({ length: size }, (_, index) => post('earlier-' + index))
  test('setup permits zero additional requests after ' + size + ' earlier POSTs', () => {
    assertPostDelta(assert, baseline, baseline.map(value => ({ ...value })), 0, 'setup')
  })
  test('history permits exactly two stage requests after ' + size + ' earlier POSTs', () => {
    assertPostDelta(assert, baseline, [...baseline, post('text-1'), post('text-2')], 2, 'history')
  })
}
test('setup still rejects one unexpected POST', () => {
  const baseline = [post('earlier')]
  assert.throws(() => assertPostDelta(assert, baseline, [...baseline, post('unexpected')], 0, 'setup'), assert.AssertionError)
})
test('history still rejects a third stage POST', () => {
  const baseline = [post('earlier')]
  assert.throws(() => assertPostDelta(assert, baseline, [...baseline, post('text-1'), post('text-2'), post('unexpected')], 2, 'history'), assert.AssertionError)
})
test('history rejects a missing expected request', () => {
  const baseline = [post('earlier')]
  assert.throws(() => assertPostDelta(assert, baseline, [...baseline, post('text-1')], 2, 'history'), assert.AssertionError)
})
test('a log reset cannot masquerade as the correct stage delta', () => {
  const baseline = [post('earlier')]
  assert.throws(() => assertPostDelta(assert, baseline, [post('new-1'), post('new-2'), post('new-3')], 2, 'history'), assert.AssertionError)
})
test('same-length replacement of the prior log is rejected', () => {
  const baseline = [post('earlier')]
  assert.throws(() => assertPostDelta(assert, baseline, [post('replacement')], 0, 'setup'), assert.AssertionError)
})
test('truncation of the prior log is rejected', () => {
  assert.throws(() => assertPostDelta(assert, [post('earlier')], [], 0, 'setup'), assert.AssertionError)
})
