'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const { readReferenceImages, resolveOptionalAuditInput } = require('./lib/audit-reference-inputs.cjs')
const { recordSeparateEvidence } = require('./media-in-app-editing/scenario.cjs')

const fixture = t => {
  const temporary = path.join(__dirname, '..', 'tmp')
  fs.mkdirSync(temporary, { recursive: true })
  const root = fs.mkdtempSync(path.join(temporary, 'audit-reference-inputs-'))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  return root
}

const observations = (config, report = { relatedEvidence: [] }) => {
  const rows = []
  recordSeparateEvidence(config, report, (id, status, reason, detail) => rows.push({ id, status, reason, detail }))
  return { rows, report }
}

test('no reference input works after generated directories have been removed', t => {
  const root = fixture(t)
  assert.deepEqual(readReferenceImages(root), [])
  const { rows, report } = observations({ root })
  assert.deepEqual(rows.map(row => row.status), ['Unrun', 'Unrun'])
  assert.deepEqual(report.relatedEvidence, [])
})

test('previous default reports cannot silently supply evidence', t => {
  const root = fixture(t)
  const legacy = path.join(root, 'output', 'media-editing-2026-10-12', 'video-editor-zero-native')
  fs.mkdirSync(legacy, { recursive: true })
  fs.writeFileSync(path.join(legacy, 'result.json'), 'invalid JSON must not be read')
  fs.writeFileSync(path.join(root, 'output', 'media-in-app-frozen-main-tests.log'), '✓ MediaSessions.test.ts (6 tests)')
  assert(observations({ root }).rows.every(row => row.status === 'Unrun'))
})

test('explicit reference images are hashed and missing inputs fail clearly', t => {
  const root = fixture(t)
  assert.throws(() => readReferenceImages(root, 'missing'), /does not exist/u)
  const references = path.join(root, 'references')
  fs.mkdirSync(references)
  assert.throws(() => readReferenceImages(root, 'references'), /Reference image does not exist/u)
  for (const name of ['reference-01-annotating.png', 'reference-02-dialog-input.png', 'reference-03-outer-input.png']) {
    fs.writeFileSync(path.join(references, name), name)
  }
  const result = readReferenceImages(root, 'references')
  assert.equal(result.length, 3)
  assert(result.every(row => /^[a-f0-9]{64}$/u.test(row.sha256)))
})

test('audit inputs reject paths and junctions escaping the selected repository', t => {
  const root = fixture(t)
  const outside = fixture(t)
  fs.writeFileSync(path.join(outside, 'report.json'), '{}')
  assert.throws(() => resolveOptionalAuditInput(root, path.join(outside, 'report.json'), 'Evidence'), /within the repository/u)
  fs.symlinkSync(outside, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => resolveOptionalAuditInput(root, 'linked/report.json', 'Evidence'), /within the repository/u)
})

test('explicit component results preserve failed checks and separate attribution', t => {
  const root = fixture(t)
  const componentEvidence = path.join(root, 'component.json')
  const checks = {
    saveFailureKeepsTextAndDoesNotCallHost: true,
    saveSnapshotIncludesCompositionFinalCharacter: true,
    saveRetryKeepsIdentityAndExternalPrompt: false,
  }
  fs.writeFileSync(componentEvidence, JSON.stringify({ checks }))
  let result = observations({ root, componentEvidence })
  assert.equal(result.rows[0].status, 'Failed')
  assert.match(result.report.relatedEvidence[0].evidenceClass, /not full-App/u)
  checks.saveRetryKeepsIdentityAndExternalPrompt = true
  fs.writeFileSync(componentEvidence, JSON.stringify({ checks }))
  result = observations({ root, componentEvidence })
  assert.equal(result.rows[0].status, 'Passed')
  assert.equal(result.rows[1].status, 'Unrun')
  fs.writeFileSync(componentEvidence, 'malformed')
  assert.throws(() => observations({ root, componentEvidence }), SyntaxError)
})

test('explicit Main evidence preserves aggregate failures and blocks an unproven target', t => {
  const root = fixture(t)
  const mainTestsLog = path.join(root, 'main.log')
  fs.writeFileSync(mainTestsLog, '✓ MediaSessions.test.ts (12 tests)\nTest Files 1 failed | 1 passed')
  let result = observations({ root, mainTestsLog })
  assert.equal(result.rows[1].status, 'Passed')
  assert.equal(result.rows[1].detail.aggregateHasFailures, true)
  fs.writeFileSync(mainTestsLog, 'Test Files 1 passed')
  result = observations({ root, mainTestsLog })
  assert.equal(result.rows[1].status, 'Blocked')
  assert.throws(() => observations({ root, mainTestsLog: 'missing.log' }), /does not exist/u)
})
