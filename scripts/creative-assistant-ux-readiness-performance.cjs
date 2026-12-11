'use strict'

// The caller owns the already running packaged App and its isolated V5 A/B
// model fixture. Importing this helper has no side effects. run() only reads
// public Main status and this task's SQLite profile; it never launches an App,
// installs/tests a runtime, changes models, submits input or retries a request.
// A caller may inject requireModule for code-only dependency/behavior checks.
async function run(t, requireModule = require) {
  const assert = requireModule('node:assert/strict')
  const path = requireModule('node:path')
  const { createHash } = requireModule('node:crypto')
  const { performance } = requireModule('node:perf_hooks')
  const { setTimeout, clearTimeout } = requireModule('node:timers')
  const { DatabaseSync } = requireModule('node:sqlite')
  const id = 'A04-final-package-many-models-readonly-readiness-no-backlog'
  const deadlineMs = 12000
  const projectId = t.report.identity?.projectId
  const configuration = t.dualModel?.configuration
  const packageIdentity = t.report.packageIdentity ?? t.s.report?.packageIdentity
  const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
  const serialError = error => ({ name: error?.name ?? 'Error', message: String(error?.message ?? error) })
  const requests = []
  const fact = {
    id, status: 'Unrun', projectId, packageIdentity,
    sourceHead: t.report.head ?? null, startedAt: new Date().toISOString(),
    deadline: { milliseconds: deadlineMs, scope: 'Ordinary UI interactivity deadline, matching s.page default timeout in creative-harness-packaged-ui-acceptance.cjs; no production timeout or retry override.' },
    workload: { settingsRequests: 1, readinessRequests: 8, launch: 'One settings read, then eight concurrent explicit projectId/modelId readiness reads; A/B alternate and each exact ID repeats four times.' },
    requests,
    historicalComparison: { diagnosticPathElapsedMs: 31374, status: 'Unrun', scope: 'Historical repair-before diagnostic only; its concurrent request count is unknown and is not inferred or compared as equivalent throughput.' },
    boundary: 'Caller-owned packaged App, production Main/preload and ordinary V5 A/B local fixture; read-only status plus read-only task-owned SQLite. No App lifecycle, model transport, probe, send, control, installation, private configuration write or automatic retry.',
  }
  // t.check saves this same object even when a timeout/assertion throws before
  // its callback can return. Timed-out original request identities stay Failed.
  t.report.readinessPerformance = fact

  function stored() {
    const profile = path.resolve(t.media.profile)
    const relative = path.relative(path.resolve(__dirname, '../tmp/creative-runtime'), profile)
    assert(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Read only this task-owned isolated profile')
    const database = path.join(profile, 'video-tool/generation-storage/generation-runtime.sqlite')
    const db = new DatabaseSync(database, { readOnly: true })
    try {
      const operations = db.prepare('SELECT id,revision,value_json FROM creative_operation WHERE project_id=? ORDER BY id').all(projectId)
      const sessions = db.prepare('SELECT id,revision,value_json FROM creative_session WHERE project_id=? ORDER BY id').all(projectId)
      const queue = operations.flatMap(row => {
        const value = JSON.parse(row.value_json)
        return value.inputId && value.phase === 'queued' ? [{ operationId: row.id, revision: row.revision, sessionId: value.sessionId, queueOrder: value.queueOrder ?? null, textSha256: digest(value.text), modelConfigId: value.frozenInput?.modelConfigId ?? null }] : []
      }).sort((a, b) => a.operationId.localeCompare(b.operationId))
      const operationRows = operations.map(row => { const value = JSON.parse(row.value_json); return { id: row.id, revision: row.revision, phase: value.phase ?? null, sessionId: value.sessionId ?? null } })
      return { database, operationsSha256: digest(operations), operationsCount: operations.length, operationRows, sessionsSha256: digest(sessions), sessionsCount: sessions.length, queue, queueSha256: digest(queue) }
    } finally { db.close() }
  }

  async function counters() {
    return { normalV5BridgeRequests: t.dualModel.requests.length, underlyingModelFixtureRequests: await t.s.modelRequestCount() }
  }

  async function read(request, ordinal) {
    const entry = { ordinal, request, status: 'Unrun', startedAt: new Date().toISOString(), deadlineMs }
    requests.push(entry)
    const started = performance.now()
    let timer, timedOut = false
    // Attach handlers to the original promise before racing the deadline. A
    // late rejection is observed, retained as a late settlement and never
    // becomes an unhandled rejection or a reason to resubmit the request.
    const original = Promise.resolve().then(() => t.api(request)).then(
      response => ({ response }), error => ({ error }),
    ).then(result => {
      if (timedOut) entry.lateSettlement = { at: new Date().toISOString(), elapsedMs: performance.now() - started, outcome: result.error ? 'rejected' : 'fulfilled', ...(result.error ? { error: serialError(result.error) } : {}) }
      return result
    })
    const deadline = new Promise(resolve => { timer = setTimeout(() => { timedOut = true; resolve({ timeout: true }) }, deadlineMs) })
    const outcome = await Promise.race([original, deadline])
    clearTimeout(timer)
    entry.finishedAt = new Date().toISOString()
    entry.elapsedMs = performance.now() - started
    if (outcome.timeout || entry.elapsedMs > deadlineMs) {
      entry.status = 'Failed'; entry.outcome = 'deadline_exceeded'
      entry.originalRequestContinued = Boolean(outcome.timeout)
      entry.error = { name: 'ReadinessUiDeadlineError', message: `Original read-only ${request.type} request exceeded ${deadlineMs}ms; ${outcome.timeout ? 'it remains in flight' : 'it completed after the deadline'} without cancellation or retry.` }
      return { entry }
    }
    if (outcome.error || outcome.response?.error) {
      entry.status = 'Failed'; entry.outcome = 'rejected'
      entry.error = outcome.response?.error ?? serialError(outcome.error)
      return { entry }
    }
    entry.status = 'Passed'; entry.outcome = 'fulfilled'
    return { entry, result: outcome.response?.result }
  }

  await t.check(id, async () => {
    let before
    try {
      assert.equal(typeof projectId, 'string'); assert(projectId)
      assert.equal(typeof t.api, 'function')
      assert(Array.isArray(t.dualModel?.requests), 'Require the caller-owned normal V5 transport counter')
      assert.equal(typeof configuration?.a?.modelConfigId, 'string')
      assert.equal(typeof configuration?.b?.modelConfigId, 'string')
      assert.notEqual(configuration.a.modelConfigId, configuration.b.modelConfigId)
      assert.notEqual(configuration.a.installationId, configuration.b.installationId)
      assert(packageIdentity?.executableSha256 && packageIdentity?.asarSha256, 'Retain the caller-observed actual package identity')
      fact.configuration = { a: { ...configuration.a }, b: { ...configuration.b } }
      before = { stored: stored(), counters: await counters() }
      fact.before = before
      const settings = await read({ type: 'settings' }, 0)
      if (settings.entry.status !== 'Passed') {
        const reason = settings.entry.outcome === 'deadline_exceeded' ? 'failed its ordinary UI deadline' : 'was rejected by the public API'
        throw new Error(`The original settings read ${reason}; no further status requests were submitted.`)
      }
      assert(settings.result?.settings, 'Settings must return the public persisted settings projection')
      settings.entry.settingsRevision = settings.result.revision
      settings.entry.configuredModelId = settings.result.settings.modelId
      settings.entry.agentModelProbeState = settings.result.agentModelProbe?.state ?? null
      settings.entry.modelsCount = null
      settings.entry.modelsCountBoundary = 'The public settings projection has no model list; catalog counts belong to each readiness response.'
      const concurrentStarted = performance.now()
      const responses = await Promise.all(Array.from({ length: 8 }, (_, index) => {
        const side = index % 2 === 0 ? 'a' : 'b'
        return read({ type: 'readiness', projectId, modelId: configuration[side].modelConfigId }, index + 1)
      }))
      fact.concurrentReadinessElapsedMs = performance.now() - concurrentStarted
      fact.completedWithinDeadline = responses.filter(({ entry }) => entry.status === 'Passed').length
      const failures = []
      let catalog
      for (const { entry, result } of responses) {
        if (entry.status !== 'Passed') { failures.push(entry.ordinal); continue }
        try {
          assert(Array.isArray(result?.models), 'Readiness must return the public model list')
          entry.modelsCount = result.models.length
          entry.effectiveModel = result.effectiveModel
          entry.modelState = result.model?.state
          entry.runtimeState = result.runtime?.state
          assert.equal(result.effectiveModel?.modelConfigId, entry.request.modelId, 'Each concurrent response must retain its exact requested model identity')
          const identities = result.models.map(({ modelConfigId, label, providerLabel }) => ({ modelConfigId, label, providerLabel })).sort((a, b) => a.modelConfigId.localeCompare(b.modelConfigId))
          assert.equal(new Set(identities.map(model => model.modelConfigId)).size, identities.length, 'Model list must not contain duplicate IDs')
          for (const side of ['a', 'b']) {
            const expected = configuration[side], choice = identities.find(model => model.modelConfigId === expected.modelConfigId)
            assert(choice, `The ${side.toUpperCase()} normal V5 model ID must remain in every catalog`)
            assert(choice.label.includes(expected.upstreamModel), `The ${side.toUpperCase()} label must describe its own actual upstream model`)
          }
          assert.equal(result.effectiveModel.label, identities.find(model => model.modelConfigId === entry.request.modelId)?.label)
          if (catalog) assert.deepEqual(identities, catalog, 'Concurrent responses must not mix or change model IDs and labels')
          else catalog = identities
          entry.modelCatalogSha256 = digest(identities)
        } catch (error) { entry.status = 'Failed'; entry.validationError = serialError(error); failures.push(entry.ordinal) }
      }
      fact.models = catalog ?? []
      fact.modelsCount = catalog?.length ?? null
      assert.deepEqual(failures, [], 'All eight original readiness requests must complete within 12s with the correct model identities')
      return fact
    } catch (error) {
      fact.status = 'Failed'; fact.error = serialError(error)
      throw error
    } finally {
      try {
        if (before) {
          fact.after = { stored: stored(), counters: await counters() }
          fact.modelTransportDelta = Object.fromEntries(Object.keys(before.counters).map(key => [key, fact.after.counters[key] - before.counters[key]]))
          fact.modelTransportAttribution = 'Both monotonic fixture counters cover the complete measured workload; a total delta of zero proves no measured request reached either model transport. No per-request nonzero attribution is inferred.'
          fact.readOnly = {
            operations: before.stored.operationsSha256 === fact.after.stored.operationsSha256 ? 'Passed' : 'Failed',
            queue: before.stored.queueSha256 === fact.after.stored.queueSha256 ? 'Passed' : 'Failed',
            sessions: before.stored.sessionsSha256 === fact.after.stored.sessionsSha256 ? 'Passed' : 'Failed',
            modelTransports: Object.values(fact.modelTransportDelta).every(delta => delta === 0) ? 'Passed' : 'Failed',
          }
          assert(Object.values(fact.readOnly).every(status => status === 'Passed'), 'Read-only settings/readiness must preserve every operation, queue, session and both model transport counters')
        }
        if (fact.status !== 'Failed') fact.status = 'Passed'
      } catch (error) {
        fact.status = 'Failed'; fact.finalizationError = serialError(error)
        throw error
      } finally {
        fact.finishedAt = new Date().toISOString()
      }
    }
  })
  return fact
}

module.exports = { run }
