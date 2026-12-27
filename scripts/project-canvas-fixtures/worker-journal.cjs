'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')

// Inspect only this launch's isolated SQLite databases, read-only and after clean exit.
function verifyJournal(run, trace) {
  const { scope, lastList, rollback } = trace
  const { projectId, sessionId, boardId } = scope
  const { workItemId, batch } = lastList.workers[0]
  const profile = path.resolve(trace.runtime.profile, 'video-tool')
  assert.equal(trace.exitCode, 0)
  assert(profile.startsWith(path.join(run, 'create') + path.sep))
  const db = new DatabaseSync(path.join(profile, 'generation-storage/generation-runtime.sqlite'), { readOnly: true })
  let parent, child
  try {
    const op = db.prepare('SELECT value_json FROM creative_operation WHERE project_id=? AND id=?')
    const get = id => JSON.parse(op.get(projectId, id).value_json)
    const work = JSON.parse(db.prepare('SELECT value_json FROM creative_work WHERE project_id=? AND id=?').get(projectId, workItemId).value_json)
    const session = JSON.parse(db.prepare('SELECT value_json FROM creative_session WHERE project_id=? AND id=?').get(projectId, sessionId).value_json)
    const grant = work.canvasGrant, delegation = get(workItemId), owner = get(`delegate-turn:${workItemId}`)
    assert.equal(delegation.tool, 'harness_delegate'); assert.equal(delegation.receipt.phase, 'accepted')
    assert.equal(delegation.receipt.result.workItemId, workItemId)
    assert.equal(work.role, 'canvas'); assert.equal(work.state, 'succeeded'); assert.equal(work.sessionId, sessionId)
    assert.equal(grant.boardId, boardId); assert.equal(grant.rootTurnId, owner.turnId)
    assert.equal(get(grant.rootTurnId).kind, 'canvas_parent_request')
    assert.deepEqual(grant.budget, { batches: 1, media: 0, render: 0 })
    assert.deepEqual(grant.writable, batch.changedNodeIds)
    assert.equal(session.role, 'primary'); assert.deepEqual(session.messages, [])
    parent = session.runtimeSessionId; child = work.runtimeSessionId
    assert(parent && child && parent !== child); assert.equal(grant.parentRuntimeId, parent)
    assert.equal(owner.canvasBatch, batch.operationId); assert.equal(owner.runtimeSessionId, child)
    assert.equal(get(owner.canvasBatch).receipt.effect, 'committed')
    const history = db.prepare(`SELECT value_json FROM creative_operation WHERE project_id=? AND json_extract(value_json,'$.kind')='canvas_semantic_history'`).all(projectId)
      .map(row => JSON.parse(row.value_json)).sort((a, b) => a.result.graphRevision - b.result.graphRevision)
    trace.journal = history.map(row => {
      assert.equal(row.phase, 'canvas_applied'); assert.equal(row.canvasWorkItemId, boardId)
      assert.deepEqual(row.scope, { projectId, sessionId, workItemId, operationId: row.command.commandId })
      assert.equal(row.command.workflowId, grant.workflowId)
      return { action: row.action, commandId: row.command.commandId, sourceOperationId: row.sourceOperationId,
        expectedRevision: row.command.expectedGraphRevision, revision: row.result.graphRevision }
    })
    assert.deepEqual(trace.journal.map(item => item.action), ['apply','undo'])
    const [publish, undo] = trace.journal
    assert.equal(publish.commandId, owner.canvasBatch); assert.equal(undo.commandId, owner.canvasRollback)
    assert.equal(undo.sourceOperationId, publish.commandId); assert.equal(undo.expectedRevision, publish.revision)
    assert.equal(undo.revision, rollback.workflowRevision)
    assert.deepEqual(history[1].command.operations, history[0].inverse)
  } finally { db.close() }
  // Short copy avoids Windows SQLite path limits. Include the WAL, not just the DB header.
  const base = path.join(profile, 'creative/runtime', projectId, sessionId)
  const files = fs.readdirSync(base, { recursive: true }).filter(name => path.basename(name) === 'agent.sqlite')
  assert.equal(files.length, 1)
  for (const suffix of ['', '-wal', '-shm']) {
    const source = path.join(base, files[0] + suffix)
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(run, 'audit.db' + suffix), fs.constants.COPYFILE_EXCL)
  }
  const runtime = new DatabaseSync(path.join(run, 'audit.db'), { readOnly: true })
  try {
    const sessions = runtime.prepare('SELECT id,parent AS parent_id FROM sessions').all()
    assert.equal(sessions.length, 2)
    assert.equal(sessions.find(row => row.id === parent)?.parent_id, null)
    assert.equal(sessions.find(row => row.id === child)?.parent_id, parent)
    trace.parentChildVerified = true
  } finally { runtime.close() }
}
// Check file evidence against the original native journal, not against a second UI projection.
function verifyHistory(create, records, graph, rolledBack) {
  assert.equal(records.length, 1)
  const [history] = records, [work] = create.lastList.workers, [publish, undo] = create.journal
  assert.equal(history.version, 1); assert.equal(history.foreignHistory, true); assert.equal(history.replayable, false)
  assert.equal(history.sessionId, create.scope.sessionId); assert.equal(history.workspaceItemId, create.scope.boardId)
  assert.equal(history.workflowId, graph.id); assert.equal(history.workflowRevision, publish.expectedRevision)
  assert.equal(history.workItemId, work.workItemId); assert.equal(history.parentKind, 'canvas')
  assert.equal(history.parentId, `canvas-turn:${work.workItemId}`)
  assert.equal(history.objective, work.objective); assert.equal(history.answer, work.answer); assert.equal(history.state, 'succeeded')
  assert.deepEqual(history.result, {
    operationId: publish.commandId, graphRevision: publish.revision,
    nodes: [{ kind: 'canvas_node', parentId: graph.id, id: graph.nodes[0].id }], edges: [],
    ...(rolledBack ? { rollback: { operationId: undo.commandId, graphRevision: undo.revision, removedNodes: [], removedEdges: [] } } : {}),
  })
  assert(!/runtimeSessionId|canvasGrant|grantHash|canvasRollback|inputId/.test(JSON.stringify(history)))
  return { ...work, historical: true, batch: { ...work.batch, canRollback: false, rolledBack } }
}
module.exports = { verifyJournal, verifyHistory }
