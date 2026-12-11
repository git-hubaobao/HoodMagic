'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createSession, createImage, summarizeRequest, resultText, digest } = require('./second-repair-session.cjs')

test('request evidence contains shape and exact input facts without raw content', () => {
  const image = Buffer.from('non-sensitive-original')
  const evidence = summarizeRequest({ model: 'gpt-5.5', stream: true, store: false, max_output_tokens: 2048, input: [{ role: 'user', content: [
    { type: 'input_text', text: 'PRIVATE_PROMPT' }, { type: 'input_image', image_url: 'data:image/jpeg;base64,' + image.toString('base64') },
  ] }] }, 999)
  assert.equal(evidence.inputParts[1].sha256, digest(image)); assert.equal(evidence.inputParts[1].bytes, image.length)
  assert.equal(evidence.tokenParameters.max_output_tokens, 2048); assert.equal(evidence.temperatureApplied, false)
  assert.doesNotMatch(JSON.stringify(evidence), /PRIVATE_PROMPT|base64|non-sensitive-original/u)
})

test('synthetic session gates then completes metadata stream and records one exact request', async () => {
  const session = await createSession()
  try {
    const fixture = JSON.parse(fs.readFileSync(path.join(session.temporary, 'provider.json'), 'utf8'))
    const response = await fetch('http://127.0.0.1:' + fixture.loopbackReceiverPort + '/v1/responses', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'gpt-5.5', stream: true, store: false, input: [{ role: 'user', content: [{ type: 'input_text', text: 'CASE:gated-unit' }] }] }) })
    assert.equal(response.status, 200); assert.equal(session.requests.length, 1)
    assert.equal(session.release('gated-unit'), 1)
    const body = await response.text(); assert.ok(body.includes('response.metadata')); assert.ok(body.includes('response.completed')); assert.ok(body.includes(resultText('gated-unit')))
    assert.equal(session.requests[0].events.filter(value => value === 'response.completed').length, 1)
    assert.equal(session.release('gated-unit'), 0)
  } finally { await session.close() }
})

test('fresh synthetic normal-sized image has independently recorded original hash', async () => {
  const parent = path.resolve(__dirname, '../../tmp/text-generation-second-repair')
  fs.mkdirSync(parent, { recursive: true }); const directory = fs.mkdtempSync(path.join(parent, 'image-unit-'))
  const image = await createImage(directory)
  assert.ok(image.facts.bytes > 1500000); assert.ok(image.facts.bytes < 8 * 1024 * 1024)
  assert.equal(digest(fs.readFileSync(image.file)), image.facts.sha256)
  assert.equal(image.facts.width, 1920); assert.equal(image.facts.height, 1080)
})
