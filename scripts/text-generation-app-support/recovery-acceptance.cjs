'use strict'

// Dedicated T10/T11/T13 acceptance. No production profile or supplier is used.
// Only one exact synthetic text-content write is faulted inside an owned Main;
// the original built-in method is restored immediately and again in finally.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { DatabaseSync } = require('node:sqlite')
const { prepareSession, stageCanvas } = require('./session.cjs')
const root = path.resolve(__dirname, '../..')
const digest = value => crypto.createHash('sha256').update(value).digest('hex')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const blocked = message => Object.assign(Error(message), { acceptanceStatus: 'Blocked' })

async function waitFor(read, label, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) { const value = await read(); if (value) return value; await delay(60) }
  throw Error('Timeout: ' + label)
}

function ownedDatabase(profile) {
  const parent = path.join(root, 'tmp', 'text-generation-app')
  const relative = path.relative(parent, path.resolve(profile))
  if (relative.startsWith('..') || path.isAbsolute(relative) ||
      path.basename(profile) !== 'profile' || !/^recovery-[A-Za-z0-9-]+$/u.test(path.basename(path.dirname(profile))))
    throw Error('Recovery acceptance may access only its owned recovery-* temporary profile.')
  return path.join(profile, 'video-tool', 'generation-storage', 'generation-runtime.sqlite')
}

function readSqliteState(profile, workflowId, nodeId) {
  const database = new DatabaseSync(ownedDatabase(profile), { readOnly: true })
  try {
    database.exec('PRAGMA busy_timeout=2000')
    const rows = database.prepare('SELECT id,status,revision,event_sequence,error_json,command_id,retry_source_run_id FROM generation_runs WHERE workflow_id=? AND node_id=? ORDER BY submission_sequence').all(workflowId, nodeId)
    const artifacts = database.prepare('SELECT id,run_id,content_identity FROM artifacts WHERE workflow_id=? AND node_id=? ORDER BY id').all(workflowId, nodeId)
    const events = database.prepare('SELECT event_id,run_id,type,revision FROM run_events WHERE workflow_id=? AND node_id=? ORDER BY workflow_sequence').all(workflowId, nodeId)
    return { rows, artifacts, events }
  } finally { database.close() }
}

/** An offline, exact-row fixture of the old missing-error shape; no event,
 * command, workflow, artifact, or other task is rewritten. */
function stageLegacyMissingError(profile, expected) {
  assert.equal(expected.appClosed, true, 'Offline legacy setup requires the owned App to be closed')
  const database = new DatabaseSync(ownedDatabase(profile))
  try {
    database.exec('BEGIN IMMEDIATE')
    const before = database.prepare('SELECT * FROM generation_runs WHERE id=?').get(expected.runId)
    assert.ok(before, 'The exact run must exist')
    assert.equal(before.workflow_id, expected.workflowId)
    assert.equal(before.node_id, expected.nodeId)
    assert.equal(before.status, 'submission_unknown')
    assert.notEqual(before.error_json, null, 'Seed must be a newly generated diagnosed unknown')
    const changed = database.prepare('UPDATE generation_runs SET error_json=NULL WHERE id=? AND workflow_id=? AND node_id=? AND status=? AND error_json=?')
      .run(expected.runId, expected.workflowId, expected.nodeId, 'submission_unknown', before.error_json)
    assert.equal(Number(changed.changes), 1)
    const after = database.prepare('SELECT * FROM generation_runs WHERE id=?').get(expected.runId)
    assert.deepEqual({ ...after }, { ...before, error_json: null }, 'Legacy fixture may only omit the error field')
    database.exec('COMMIT')
    return { changedRows: 1, runId: expected.runId, onlyErrorOmitted: true, fixtureRowSha256: digest(JSON.stringify(after)) }
  } catch (error) { try { database.exec('ROLLBACK') } catch {} throw error }
  finally { database.close() }
}

function summarizeView(view) {
  return { runs: view.runs.map(run => ({ id: run.id, commandId: run.commandId, status: run.status, revision: run.revision,
    ...(run.retrySourceRunId ? { retrySourceRunId: run.retrySourceRunId } : {}), ...(run.error ? { error: run.error } : {}), execution: run.execution })),
  artifacts: view.artifacts.map(artifact => ({ id: artifact.id, runId: artifact.runId, contentIdentity: artifact.contentIdentity, kind: artifact.locator.kind })),
  selection: view.selection, activeTextLength: view.activeText?.length ?? 0, activeTextSha256: digest(view.activeText ?? '') }
}

async function runRecoveryAcceptance(electronLauncher, options = {}) {
  // Match the production decoder's surrounding-whitespace normalization so the
  // one scoped fault targets the actual content-addressed write exactly.
  const responseText = 'Non-sensitive recovery output. '.repeat(2300).trimEnd()
  assert.ok(responseText.length > 64000)
  const outputHash = digest(responseText)
  const session = await prepareSession('recovery', { responseText })
  const report = { status: 'Unrun', evidenceClass: 'Actual Electron App + production Main/preload/SQLite + controlled loopback HTTP; one scoped local file fault',
    output: session.output, profile: session.profile, build: session.build, startedAt: new Date().toISOString(), realSuppliers: 'Unrun', packaging: 'Unrun',
    checks: [], captures: [], requests: session.requests, response: { characters: responseText.length, sha256: outputHash }, limitations: [
      'The legacy fixture omits only one newly created synthetic unknown run error_json. Its existing event history is intentionally unchanged.',
      'The original user profile and historical tasks are never opened.',
    ] }
  let app, page, identity, failedRunId, recoveredRunId, unknownRunId
  const save = () => fs.writeFileSync(path.join(session.output, 'report.json'), JSON.stringify(report, null, 2))
  const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
  const view = id => page.evaluate(({ workflowId, nodeId }) => window.videoTool.getTextGenerationNodeView({ workflowId, nodeId }), { workflowId: identity.workflowId, nodeId: id })
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const nativeClick = async locator => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const hit = await locator.evaluate(element => {
      const rect = element.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: Boolean(element.closest('[inert]')), disabled: element instanceof HTMLButtonElement && element.disabled }
    })
    assert.equal(hit.clear, true, 'Native action is covered: ' + JSON.stringify(hit))
    assert.equal(hit.inert, false); assert.equal(hit.disabled, false)
    await page.mouse.click(hit.x, hit.y)
  }
  const openTaskHistory = async id => {
    await nativeClick(node(id).locator('button[aria-label^="版本管理"]'))
    await page.locator('[data-generation-versions-dialog]').waitFor()
    const taskHistory = page.locator('[data-text-task-history]')
    if (await taskHistory.count()) {
      await nativeClick(taskHistory.locator('summary'))
      assert.equal(await taskHistory.evaluate(element => element.open), true)
    }
    return taskHistory
  }
  const startApp = async () => {
    app = await electronLauncher.launch(session.launch)
    page = await waitFor(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'production App window')
    await page.getByRole('button', { name: '工作台', exact: true }).waitFor()
    if (options.onSession) options.onSession({ app, page, session, report })
  }
  const showCanvas = async () => {
    await page.evaluate(itemId => window.videoTool.setActiveWorkspaceItem(itemId), identity.itemId)
    await page.reload(); await nativeClick(page.getByRole('button', { name: '工作台', exact: true }))
    await node(identity.unrelated).waitFor(); await nativeClick(page.getByRole('button', { name: 'Fit View', exact: true }))
  }
  const closeApp = async () => {
    if (!app) return
    await app.evaluate(() => globalThis.__recoveryAcceptanceFault?.restore()).catch(() => {})
    await app.close(); app = undefined; page = undefined
  }
  const submit = async (id, scenario) => {
    await nativeClick(node(id).locator('.workflow-generator-preview'))
    const composer = page.locator('.canvas-node-composer[data-node-type=text_generation]')
    await composer.locator('textarea').fill('CASE:' + scenario)
    await nativeClick(composer.locator('button.media-composer__send'))
  }
  const check = async (id, operation) => {
    const entry = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(entry); save()
    try { Object.assign(entry, await operation()); entry.status = 'Passed' }
    catch (error) { entry.status = error.acceptanceStatus || 'Failed'; entry.error = String(error.stack || error); if (page) { await capture(id + '-failure').catch(() => {}); fs.writeFileSync(path.join(session.output, id + '-failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Unavailable')) } }
    finally { entry.finishedAt = new Date().toISOString(); save() }
    return entry
  }
  try {
    await startApp(); identity = await stageCanvas(page); report.canvas = identity; await showCanvas()
    await check('T10-completed-checkpoint-one-materialization-failure', async () => {
      const targetDirectory = path.join(session.profile, 'video-tool', 'generation-v2', 'text-content')
      const checkpointDirectory = path.join(session.profile, 'video-tool', 'generation-v2', 'text-output-checkpoints')
      await app.evaluate((_electron, { targetDirectory, checkpointDirectory, outputHash, textLength }) => {
        const fsp = process.getBuiltinModule('node:fs/promises'), fss = process.getBuiltinModule('node:fs'), paths = process.getBuiltinModule('node:path'), modules = process.getBuiltinModule('node:module')
        const original = fsp.writeFile, state = { failures: 0, restored: false, checkpointBeforeFailure: false, targetDirectory, outputHash }
        const restore = () => { fsp.writeFile = original; modules.syncBuiltinESMExports(); state.restored = true }
        fsp.writeFile = async function (file, data, ...rest) {
          const filename = typeof file === 'string' ? paths.resolve(file) : ''
          if (state.failures === 0 && paths.dirname(filename) === paths.resolve(targetDirectory) &&
              new RegExp('^\\.' + outputHash + '\\.[A-Za-z0-9-]+\\.tmp$').test(paths.basename(filename)) && typeof data === 'string' && data.length === textLength) {
            const checkpoints = fss.readdirSync(checkpointDirectory).filter(name => name.endsWith('.json')).map(name => JSON.parse(fss.readFileSync(paths.join(checkpointDirectory, name), 'utf8')))
            state.checkpointBeforeFailure = checkpoints.some(record => record.schema === 1 && record.output?.text?.length === textLength && process.getBuiltinModule('node:crypto').createHash('sha256').update(record.output.text).digest('hex') === outputHash)
            if (!state.checkpointBeforeFailure) throw Error('Test fault refused: no complete exact output checkpoint')
            state.failures++; state.failedAt = Date.now(); restore()
            throw Object.assign(Error('Single owned-profile synthetic content write fault'), { code: 'EIO' })
          }
          return original.call(this, file, data, ...rest)
        }
        modules.syncBuiltinESMExports(); globalThis.__recoveryAcceptanceFault = { state, restore }
      }, { targetDirectory, checkpointDirectory, outputHash, textLength: responseText.length })
      const before = session.requests.length
      await submit(identity.unrelated, 'success')
      const failed = await waitFor(async () => { const candidate = await view(identity.unrelated); return candidate.runs[0]?.status === 'failed' ? candidate : null }, 'one controlled content failure')
      const fault = await app.evaluate(() => globalThis.__recoveryAcceptanceFault.state)
      assert.equal(fault.failures, 1); assert.equal(fault.restored, true); assert.equal(fault.checkpointBeforeFailure, true)
      assert.equal(session.requests.length, before + 1); assert.equal(failed.artifacts.length, 0)
      assert.match(failed.runs[0].error?.code ?? '', /materialization|save/)
      assert.deepEqual(failed.runs[0].execution, { localActive: false, canCancel: false, canRecoverLocal: true, canQueryProvider: false })
      assert.equal(failed.activeText, 'Editable unrelated body')
      failedRunId = failed.runs[0].id; report.failedRunId = failedRunId
      await capture('completed-checkpoint-local-save-failure-retains-body')
      return { fault, providerRequests: 1, snapshot: summarizeView(failed), database: readSqliteState(session.profile, identity.workflowId, identity.unrelated) }
    })
    if (!failedRunId) throw blocked('No controlled saved-output failure was produced; dependent recovery is not attempted.')
    await check('T10-live-failure-history-refreshes-actions-and-diagnostic', async () => {
      try {
        const history = await openTaskHistory(identity.unrelated)
        const recover = page.getByRole('button', { name: '恢复结果保存', exact: true })
        await recover.waitFor({ state: 'visible', timeout: 8000 })
        assert.equal(await recover.isEnabled(), true)
        const details = await history.innerText()
        assert.match(details, /text_output_materialization_failed/)
        assert.match(details, /保存结果/)
        assert.match(details, /Responses/)
        await recover.scrollIntoViewIfNeeded()
        const hit = await recover.evaluate(element => {
          const rect = element.getBoundingClientRect()
          return { clear: element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)), inert: Boolean(element.closest('[inert]')) }
        })
        assert.equal(hit.clear, true); assert.equal(hit.inert, false)
        assert.equal(session.requests.length, 1, 'Opening live history must not submit or query the provider')
        await capture('live-failed-history-verified-local-recovery-and-diagnostic')
        return { nativeHistoryOpen: true, recoverVisibleAndEnabled: true, diagnosticVisible: true, providerRequests: 0, hit }
      } finally { await page.keyboard.press('Escape') }
    })
    const postsBeforeRestart = session.requests.length
    await closeApp(); await startApp(); await showCanvas()
    await check('T10-restart-retains-complete-local-output', async () => {
      const retained = await view(identity.unrelated)
      assert.equal(retained.runs.length, 1); assert.equal(retained.runs[0].id, failedRunId)
      assert.equal(retained.runs[0].status, 'failed'); assert.equal(retained.runs[0].execution.canRecoverLocal, true)
      assert.equal(retained.runs[0].execution.localActive, false); assert.equal(retained.artifacts.length, 0)
      assert.equal(session.requests.length, postsBeforeRestart)
      return { providerRequests: 0, snapshot: summarizeView(retained) }
    })
    const nativeRecovery = await check('T10-history-native-local-recovery-entry', async () => {
      await openTaskHistory(identity.unrelated)
      const recover = page.getByRole('button', { name: '恢复结果保存', exact: true })
      await recover.waitFor({ state: 'visible', timeout: 8000 })
      await recover.scrollIntoViewIfNeeded()
      await capture('failed-output-history-recovery-entry')
      await nativeClick(recover)
      return { nativeInput: true }
    })
    if (nativeRecovery.status !== 'Passed') {
      await page.keyboard.press('Escape')
      // Actual preload/Main fallback provides backend evidence independently;
      // it does not convert a missing native UI action into a Passed UI test.
      await page.evaluate(({ runId, commandId }) => window.videoTool.recoverTextGenerationOutput({ runId, commandId }), { runId: failedRunId, commandId: 'owned-checkpoint-recovery' })
    }
    await check('T10-T11-local-recovery-zero-post-and-command-idempotency', async () => {
      const complete = await waitFor(async () => { const candidate = await view(identity.unrelated); return candidate.runs.some(run => run.status === 'succeeded') && candidate.activeText === responseText ? candidate : null }, 'checkpoint output materialized and Main-filled node')
      const recovered = complete.runs.find(run => run.status === 'succeeded'); recoveredRunId = recovered.id
      assert.equal(complete.runs.length, 2); assert.equal(complete.artifacts.length, 1); assert.equal(recovered.retrySourceRunId, failedRunId)
      const before = readSqliteState(session.profile, identity.workflowId, identity.unrelated)
      const replay = await page.evaluate(({ runId, commandId }) => window.videoTool.recoverTextGenerationOutput({ runId, commandId }), { runId: failedRunId, commandId: recovered.commandId })
      assert.equal(replay.id, recovered.id)
      const after = readSqliteState(session.profile, identity.workflowId, identity.unrelated)
      assert.deepEqual(after, before); assert.equal(after.events.filter(event => event.type === 'run.succeeded').length, 1)
      assert.equal(session.requests.length, postsBeforeRestart)
      await page.keyboard.press('Escape'); await page.reload(); await node(identity.unrelated).waitFor()
      await waitFor(() => node(identity.unrelated).locator('.workflow-generator-preview').innerText().then(text => text.startsWith('Non-sensitive recovery output.')), 'recovered content displayed in original node')
      await capture('checkpoint-recovered-original-node-one-artifact')
      return { providerRequests: 0, nativeRecovery: nativeRecovery.status, duplicateArtifacts: 0, sameCommandRunId: replay.id, snapshot: summarizeView(complete), database: after }
    })
    await check('T13-create-one-synthetic-unknown-for-legacy-fixture', async () => {
      const before = session.requests.length
      await nativeClick(page.getByRole('button', { name: 'Fit View', exact: true }))
      await submit(identity.waiting, 'disconnect')
      const unknown = await waitFor(async () => { const candidate = await view(identity.waiting); return candidate.runs[0]?.status === 'submission_unknown' && !candidate.runs[0].execution.localActive ? candidate : null }, 'controlled unknown stops local activity')
      assert.equal(session.requests.length, before + 1); assert.equal(unknown.runs.length, 1); assert.equal(unknown.artifacts.length, 0)
      assert.ok(unknown.runs[0].error); unknownRunId = unknown.runs[0].id
      return { providerRequests: 1, snapshot: summarizeView(unknown) }
    })
    if (!unknownRunId) throw blocked('The exact synthetic unknown was not produced; legacy fixture is not modified.')
    await closeApp()
    report.legacyFixture = stageLegacyMissingError(session.profile, { appClosed: true, runId: unknownRunId, workflowId: identity.workflowId, nodeId: identity.waiting })
    const legacyBefore = readSqliteState(session.profile, identity.workflowId, identity.waiting)
    const recoveredBefore = readSqliteState(session.profile, identity.workflowId, identity.unrelated)
    const beforeFinalRestart = session.requests.length
    await startApp(); await showCanvas()
    await check('T10-T13-cold-restart-old-unknown-no-rewrite-no-post-no-duplicate-version', async () => {
      const old = await view(identity.waiting), preserved = await view(identity.unrelated)
      assert.equal(old.runs.length, 1); assert.equal(old.runs[0].id, unknownRunId); assert.equal(old.runs[0].status, 'submission_unknown')
      assert.equal(old.runs[0].error, undefined)
      assert.deepEqual(old.runs[0].execution, { localActive: false, canCancel: false, canRecoverLocal: false, canQueryProvider: false })
      assert.equal(old.artifacts.length, 0); assert.equal(old.activeText, 'Original waiting body')
      assert.equal(preserved.artifacts.length, 1); assert.equal(preserved.activeText, responseText)
      assert.equal(preserved.runs.filter(run => run.status === 'succeeded').length, 1)
      assert.equal(preserved.runs.find(run => run.status === 'succeeded').id, recoveredRunId)
      await nativeClick(node(identity.waiting).locator('.workflow-generator-preview'))
      const composer = page.locator('.canvas-node-composer[data-node-type=text_generation]')
      assert.equal(await composer.getByRole('button', { name: /^停止/ }).count(), 0)
      assert.equal(await composer.locator('button.media-composer__send').isEnabled(), true)
      assert.equal(await node(identity.waiting).locator('[data-preview-state=loading]').count(), 0)
      await openTaskHistory(identity.waiting)
      assert.equal(await page.getByRole('button', { name: /查询供应商|查询任务状态|恢复结果保存/ }).count(), 0)
      await capture('legacy-unknown-history-no-active-no-query-no-fabricated-diagnostic')
      await page.keyboard.press('Escape')
      for (let index = 0; index < 4; index++) { const again = await view(identity.waiting); assert.equal(again.runs[0].error, undefined); assert.equal(again.runs[0].execution.localActive, false) }
      assert.deepEqual(readSqliteState(session.profile, identity.workflowId, identity.waiting), legacyBefore)
      assert.deepEqual(readSqliteState(session.profile, identity.workflowId, identity.unrelated), recoveredBefore)
      assert.equal(session.requests.length, beforeFinalRestart)
      return { providerRequests: 0, repeatedReadQueries: 4, unchangedLegacyRowAndEvents: true, duplicateArtifacts: 0,
        legacy: summarizeView(old), recovered: summarizeView(preserved), database: legacyBefore }
    })
    report.status = report.checks.every(entry => entry.status === 'Passed') ? 'Passed' : report.checks.some(entry => entry.status === 'Failed') ? 'Failed' : 'Blocked'
  } catch (error) { report.status = report.checks.some(entry => entry.status === 'Failed') ? 'Failed' : error.acceptanceStatus || 'Failed'; report.error = String(error.stack || error); if (page) await capture('fatal-failure').catch(() => {}) }
  finally {
    await closeApp().catch(error => { report.closeError = String(error); report.status = 'Failed' })
    await session.close(); report.finishedAt = new Date().toISOString(); report.cleanup = { ownedAppClosed: !app, localServerClosed: true, scopedFaultRestorationAttempted: true }; save()
  }
  return report
}

module.exports = { runRecoveryAcceptance, ownedDatabase, stageLegacyMissingError, readSqliteState }
