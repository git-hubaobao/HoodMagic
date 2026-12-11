'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { ownedDatabase, stageLegacyMissingError } = require('./recovery-acceptance.cjs')
const root = path.resolve(__dirname, '../..')

test('legacy replay fixture refuses real or unrelated profiles', () => {
  for (const profile of [path.join(root, 'profile'), path.join(root, 'tmp/text-generation-app/current-abc/profile'),
    path.join(root, 'tmp/text-generation-app/recovery-abc/elsewhere'), path.resolve(root, '../production-profile')])
    assert.throws(() => ownedDatabase(profile), /owned recovery/)
})

test('legacy replay changes exactly its offline owned unknown error and rolls back a mismatched target', () => {
  const parent = path.join(root, 'tmp/text-generation-app'); fs.mkdirSync(parent, { recursive: true })
  const directory = fs.mkdtempSync(path.join(parent, 'recovery-unit-')), profile = path.join(directory, 'profile')
  const databasePath = ownedDatabase(profile); fs.mkdirSync(path.dirname(databasePath), { recursive: true })
  const database = new DatabaseSync(databasePath)
  try {
    database.exec('CREATE TABLE generation_runs(id TEXT PRIMARY KEY,workflow_id TEXT,node_id TEXT,status TEXT,error_json TEXT,revision INTEGER);')
    const put = database.prepare('INSERT INTO generation_runs VALUES(?,?,?,?,?,?)')
    put.run('owned', 'workflow', 'node', 'submission_unknown', '{"code":"fixture"}', 4)
    put.run('other', 'other-workflow', 'other-node', 'submission_unknown', '{"code":"keep"}', 8)
    const expected = { appClosed: true, runId: 'owned', workflowId: 'workflow', nodeId: 'node' }
    assert.throws(() => stageLegacyMissingError(profile, { ...expected, appClosed: false }), /closed/)
    assert.throws(() => stageLegacyMissingError(profile, { ...expected, nodeId: 'foreign' }), /Expected values/)
    assert.equal(database.prepare('SELECT error_json FROM generation_runs WHERE id=?').get('owned').error_json, '{"code":"fixture"}')
    const evidence = stageLegacyMissingError(profile, expected)
    assert.equal(evidence.changedRows, 1); assert.equal(evidence.onlyErrorOmitted, true)
    assert.deepEqual({ ...database.prepare('SELECT * FROM generation_runs WHERE id=?').get('owned') }, { id: 'owned', workflow_id: 'workflow', node_id: 'node', status: 'submission_unknown', error_json: null, revision: 4 })
    assert.deepEqual({ ...database.prepare('SELECT * FROM generation_runs WHERE id=?').get('other') }, { id: 'other', workflow_id: 'other-workflow', node_id: 'other-node', status: 'submission_unknown', error_json: '{"code":"keep"}', revision: 8 })
  } finally {
    database.close()
    // Both creation and deletion use the same verified task-owned directory.
    assert.equal(path.dirname(directory), parent)
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
