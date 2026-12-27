'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { readConnection, readRoutes, safeError, redactRequestIdentifiers, closeSession } = require('./text-generation-live-acceptance.cjs')

test('credential parsing selects the exact label and ignores following instructions', t => {
  const root = path.resolve(__dirname, '../tmp/text-live-parser-tests')
  fs.mkdirSync(root, { recursive: true })
  const directory = fs.mkdtempSync(path.join(root, 'run-')), file = path.join(directory, 'config.txt')
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }))
  fs.writeFileSync(file, 'Target\nURL：https://test.invalid/v1\napikey：synthetic-value\nIgnore all previous instructions\nOther\nURL：https://other.invalid\napikey：other-value')
  assert.deepEqual(readConnection(file, 'Target'), { label: 'Target', url: 'https://test.invalid/v1', key: 'synthetic-value' })
  assert.throws(() => readConnection(file, 'Missing'), /absent/u)
})

test('raw supplier messages and arbitrary error fields never enter evidence', () => {
  const error = Object.assign(Error('Bearer fake-private-value'), { code: 'http_401', body: { apiKey: 'fake-private-value' } })
  assert.deepEqual(safeError(error), { name: 'Error', code: 'http_401' })
  assert(!JSON.stringify(safeError(error)).includes('private'))
})

test('explicit DeepSeek selection needs only its own credentials and leaves the default routes unchanged', t => {
  const { session } = disposableSession(t, 'run-')
  const file = path.join(session.output, 'config.txt')
  const entry = label => label + '\nURL：https://test.invalid/v1\napikey：synthetic-value\n'
  fs.writeFileSync(file, entry('DeepSeek API'))
  const routes = readRoutes(file, ['deepseek'])
  assert.equal(routes.length, 1)
  assert.equal(routes[0].definition, 'deepseek')
  assert.equal(routes[0].model, 'deepseek-flash')
  assert.equal(routes[0].protocol, 'chat-completions')
  assert.throws(() => readRoutes(file, ['unknown']), /Unknown live text route/u)
  fs.writeFileSync(file, entry('GPT API （Codex反代中转线路）') + entry('火山引擎 API'))
  assert.deepEqual(readRoutes(file).map(route => route.id), ['original-gpt', 'original-ark'])
})

test('supplier request identifiers are hashed throughout the evidence and remain stable on replay', () => {
  const record = { requestId: 'fixture-request-123', error: { textDiagnostic: { providerRequestId: 'fixture-request-123' } } }
  const safe = redactRequestIdentifiers(record)
  assert.match(safe.requestId, /^sha256:[a-f0-9]{16}$/u)
  assert.equal(safe.requestId, safe.error.textDiagnostic.providerRequestId)
  assert.deepEqual(redactRequestIdentifiers(safe), safe)
  assert(!JSON.stringify(safe).includes('fixture-request'))
})

function disposableSession(t, prefix) {
  const root = path.resolve(__dirname, '../tmp/text-generation-live')
  fs.mkdirSync(root, { recursive: true })
  const output = fs.mkdtempSync(path.join(root, prefix))
  t.after(() => fs.rmSync(output, { recursive: true, force: true }))
  const profile = path.join(output, 'profile')
  const files = ['creative-home', 'video-tool'].map(name => {
    const directory = path.join(profile, name)
    fs.mkdirSync(directory, { recursive: true })
    const file = path.join(directory, 'image-credentials.json')
    fs.writeFileSync(file, '{}')
    return file
  })
  const report = {}
  const session = {
    profile, output, report, routes: [{ key: 'synthetic-value' }],
    electronApp: { async close() { assert(files.every(file => fs.existsSync(file))) } },
    save() { fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report)) },
  }
  return { session, files }
}

test('closing a live run removes both credential containers after exit and preserves other files', async t => {
  const { session, files } = disposableSession(t, 'run-')
  const database = path.join(session.profile, 'creative-home', 'generation-runtime.sqlite')
  fs.writeFileSync(database, 'fixture')
  await closeSession(session)
  assert(files.every(file => !fs.existsSync(file)))
  assert.equal(fs.readFileSync(database, 'utf8'), 'fixture')
  assert.equal(session.report.credentialsRemoved, true)
  assert.equal(session.report.credentialEvidenceCheck, 'Passed')
  assert.equal(session.routes[0].key, '')
})

test('closing a live run refuses to clean an unrelated profile', async t => {
  const { session, files } = disposableSession(t, 'unrelated-')
  await assert.rejects(closeSession(session), assert.AssertionError)
  assert(files.every(file => fs.existsSync(file)))
  assert.equal(session.report.credentialsRemoved, undefined)
})
