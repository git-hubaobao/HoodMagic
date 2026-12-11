'use strict'

// Actual Settings controls only. Observe the same existing unknown identities;
// a review-policy change is never a reconciliation or a retry authorization.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const { policy } = require('./creative-native-tools-package-qa.cjs')
const { selectConversation } = require('./creative-assistant-autonomy-package-qa.cjs')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')
const root = path.resolve(__dirname, '..')
const sha = value => createHash('sha256').update(value).digest('hex')
const clone = value => JSON.parse(JSON.stringify(value))

function locations(t) {
  const profile = path.resolve(t.media.profile), output = path.resolve(t.output)
  for (const [base, target] of [[path.join(root, 'tmp/creative-runtime'), profile], [path.join(root, 'output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16'), output]]) {
    const relative = path.relative(base, target)
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative))
  }
  return { checkpoint: path.join(output, 'policy-original-unknown-checkpoint.jsonl'), proof: path.join(output, 'policy-original-unknown-proof.json'), database: path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite') }
}

function unknownRows(t, projectId) {
  const db = new DatabaseSync(locations(t).database, { readOnly: true })
  try {
    return db.prepare('SELECT id,revision,value_json FROM creative_operation WHERE project_id=? ORDER BY id').all(projectId).flatMap(row => {
      const value = JSON.parse(row.value_json)
      return ['unknown', 'reconciliation_required'].includes(value.phase) || value.effect === 'unknown' || value.state === 'unknown'
        ? [{ id: row.id, revision: row.revision, sha256: sha(row.value_json), sessionId: value.sessionId ?? value.scope?.sessionId, phase: value.phase }] : []
    })
  } finally { db.close() }
}

async function observe(t, unknown) {
  const snapshot = await t.s.snapshot()
  return {
    unknownRows: unknownRows(t, unknown.projectId),
    gates: (await t.api({ type: 'effectGates', projectId: unknown.projectId, includeResolved: true })).result,
    session: snapshot.sessions.find(row => row.id === unknown.sessionId),
    queue: (await t.api({ type: 'inputQueue', sessionId: unknown.sessionId, includeWithdrawn: true })).result,
    readiness: (await t.api({ type: 'readiness', sessionId: unknown.sessionId })).result,
    reviewPolicy: (await t.api({ type: 'settings' })).result.settings.reviewPolicy,
    localFixtureRequests: await t.s.modelRequestCount(), ordinaryTransportRequests: t.dualModel?.requests.length ?? 0,
  }
}

function assertUnchanged(before, after, unknown) {
  for (const key of ['unknownRows', 'gates', 'session', 'queue', 'localFixtureRequests', 'ordinaryTransportRequests']) assert.deepEqual(after[key], before[key], key + ' cannot be changed by a policy toggle')
  assert(after.unknownRows.some(row => row.id === unknown.turnId && row.sessionId === unknown.sessionId && row.phase === 'reconciliation_required'))
  assert.equal(after.readiness.canSubmit, false)
  assert.equal(after.readiness.run.state, 'reconciliation_required')
  assert(after.queue.some(row => row.operationId === unknown.queuedId))
}

async function run(t, unknown) {
  const files = locations(t)
  if (fs.existsSync(files.checkpoint)) {
    const states = fs.readFileSync(files.checkpoint, 'utf8').trim().split(/\r?\n/u).filter(Boolean).map(line => JSON.parse(line))
    assert(states.length, 'An empty reserved original checkpoint also forbids another toggle attempt.')
    return { status: 'Passed', scope: 'read-only-original-policy-unknown-observation', originalAttemptStatus: states.at(-1).status, observation: await observe(t, states[0].unknown) }
  }
  assert(unknown.projectId && unknown.sessionId && unknown.turnId && unknown.queuedId)
  fs.closeSync(fs.openSync(files.checkpoint, 'wx'))
  const state = { status: 'Unrun', unknown: clone(unknown), packageIdentity: clone(t.report.packageIdentity), profile: t.media.profile, observations: [] }
  const append = (stage, extra = {}) => {
    Object.assign(state, extra, { stage, recordedAt: new Date().toISOString() })
    fs.appendFileSync(files.checkpoint, JSON.stringify(state) + '\n')
    t.report.r2PolicyUnknown = state; t.save()
  }
  append('reserved-before-any-settings-control')
  try {
    await t.check('R01-P-policy-switch-preserves-all-original-unknowns-and-queue', async () => {
      await selectConversation(t, unknown.sessionId)
      const activity = t.s.page.locator(`.creative-turn-activity[data-turn-id="${unknown.turnId}"]`)
      await waitFor(async () => await activity.getAttribute('data-activity-state') === 'reconciliation_required', 'same original unknown UI readiness', 10000)
      state.before = await observe(t, unknown)
      assertUnchanged(state.before, state.before, unknown)
      assert(['automatic', 'manual'].includes(state.before.reviewPolicy))
      append('original-identities-frozen')
      for (const next of [state.before.reviewPolicy === 'automatic' ? 'manual' : 'automatic', state.before.reviewPolicy]) {
        append('before-actual-policy-toggle', { nextPolicy: next })
        await policy(t, next)
        const observation = await observe(t, unknown)
        assert.equal(observation.reviewPolicy, next)
        assertUnchanged(state.before, observation, unknown)
        await waitFor(async () => await activity.getAttribute('data-activity-state') === 'reconciliation_required', 'original unknown remains visible after policy toggle', 10000)
        assert.equal(await activity.getAttribute('data-execution-dynamic'), 'false')
        state.observations.push(observation)
        append('actual-policy-toggle-original-facts-retained')
        await t.capture('r2-original-unknown-preserved-policy-' + next)
      }
      assert.equal(state.observations.length, 2)
      const proof = { status: 'Passed', layers: ['P'], unknown, packageIdentity: state.packageIdentity, before: state.before, observations: state.observations,
        scope: 'R01 policy-switch-preserves-unknown P only. Actual Settings toggles both policies and restores original policy. Every existing project unknown operation complete hash/revision, original gates, exact selected original session/queue, and actual model request counters remain unchanged. No send, tool, approval, reconciliation, gate release, ID replacement or SDK call.' }
      fs.writeFileSync(files.proof, JSON.stringify(proof, null, 2), { flag: 'wx' })
      append('same-original-policy-boundary-verified', { status: 'Passed' })
      return { ...proof, proof: files.proof }
    })
    return { status: 'Passed', proof: files.proof }
  } catch (error) {
    append('original-policy-attempt-failed-preserved', { status: 'Failed', error: String(error.stack ?? error) })
    throw error
  }
}

module.exports = { run }
