'use strict'

// Offline archive transformation tests only. No Electron or profile is opened.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { createLongSessionArchiveFixture, readArchiveEntries, writeArchiveEntries, MESSAGE_COUNT } = require('./creative-harness-long-session-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const json = value => Buffer.from(JSON.stringify(value) + '\n')
const stamp = '2026-11-07T00:00:00.000Z'

function emptyPayload() {
  return { version: 1, project: { sourceId: 'creative-project-source', title: 'Empty actual export shape', brief: '', creationMode: 'canvas' },
    sessions: [{ id: 'harness-session-source', kind: 'session', projectId: 'creative-project-source', revision: 1, createdAt: stamp, updatedAt: stamp,
      value: { title: 'Empty actual export shape', workspaceId: 'harness-workspace-source', role: 'primary', draft: '', messages: [] } }],
    tasks: [], documents: [], links: [], directors: [], animations: [], originals: [], workHistory: [], storyboards: { version: 1, scope: 'history', books: [], contents: [] } }
}

async function sourceArchive(payload, extra = false, tamper = false) {
  const temporary = fs.mkdtempSync(path.join(root, 'tmp/creative-harness-long-session-selftest-')), source = path.join(temporary, 'source.hoodcreative'), bytes = json(payload)
  const manifest = { format: 'hoodmagic-creative', version: 1, packageId: 'source-package', createdAt: stamp,
    files: [{ path: 'project.json', sha256: tamper ? '0'.repeat(64) : hash(bytes), sizeBytes: bytes.length }] }
  const entries = new Map([['project.json', bytes], ['manifest.json', json(manifest)]])
  if (extra) entries.set('unrelated-user-original.png', Buffer.from('must not discard'))
  await writeArchiveEntries(source, entries)
  return { temporary, source, destination: path.join(temporary, 'history.hoodcreative'), title: 'Explicit long-session fixture', marker: 'LONG_HISTORY_SELFTEST_2407' }
}

test('creates exactly 2407 bounded saved-history records and updates the archive manifest without changing its source', async () => {
  const input = await sourceArchive(emptyPayload()), before = hash(fs.readFileSync(input.source))
  const receipt = await createLongSessionArchiveFixture(input), archive = await readArchiveEntries(input.destination)
  const payload = JSON.parse(archive.get('project.json')), manifest = JSON.parse(archive.get('manifest.json')), messages = payload.sessions[0].value.messages
  assert.equal(archive.size, 2); assert.equal(receipt.messageCount, MESSAGE_COUNT); assert.equal(messages.length, 2407)
  assert.equal(payload.project.sourceId, 'creative-project-source'); assert.equal(payload.project.title, input.title)
  assert.equal(payload.sessions[0].id, 'harness-session-source'); assert.equal(payload.sessions[0].value.role, 'primary')
  assert.equal(new Set(messages.map(message => message.id)).size, 2407)
  assert.equal(messages[0].text.split('\n')[0], input.marker + '_MSG_00000')
  assert.equal(messages.at(-1).text.split('\n')[0], input.marker + '_MSG_02406')
  assert(messages[0].text.split('\n').at(-1).length > 500, 'Exercise real long unbroken lines.')
  assert(messages.every((message, index) => message.role === (index % 2 ? 'assistant' : 'user') && Number.isFinite(Date.parse(message.createdAt))))
  assert.equal(manifest.files[0].sha256, hash(archive.get('project.json')))
  assert.equal(manifest.files[0].sizeBytes, archive.get('project.json').length)
  assert.equal(receipt.sourceSha256, before); assert.equal(hash(fs.readFileSync(input.source)), before)
  assert.equal(receipt.historicalAgentExecutionClaim, false); assert.equal(receipt.fixtureOnly, true)
  assert.deepEqual(payload.tasks, []); assert.deepEqual(payload.originals, [])
})

test('refuses an archive containing native tasks, existing messages or a private runtime binding', async () => {
  for (const change of [
    payload => payload.tasks.push({ id: 'existing-task' }),
    payload => payload.sessions[0].value.messages.push({ id: 'existing-message', text: 'preserve my history' }),
    payload => { payload.sessions[0].value.runtimeSessionId = 'existing-runtime' },
  ]) {
    const payload = emptyPayload(); change(payload); const input = await sourceArchive(payload)
    await assert.rejects(createLongSessionArchiveFixture(input)); assert.equal(fs.existsSync(input.destination), false)
  }
})

test('refuses undeclared original entries and a tampered input manifest before writing a fixture', async () => {
  for (const [extra, tamper] of [[true, false], [false, true]]) {
    const input = await sourceArchive(emptyPayload(), extra, tamper)
    await assert.rejects(createLongSessionArchiveFixture(input)); assert.equal(fs.existsSync(input.destination), false)
  }
})

test('never overwrites an existing fixture destination', async () => {
  const input = await sourceArchive(emptyPayload()), existing = Buffer.from('retain existing work')
  fs.writeFileSync(input.destination, existing)
  await assert.rejects(createLongSessionArchiveFixture(input), /EEXIST/u)
  assert.deepEqual(fs.readFileSync(input.destination), existing)
})
