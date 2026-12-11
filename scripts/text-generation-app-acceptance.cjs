'use strict'

const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { prepareSession, stageCanvas } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

async function waitFor(read, label, timeout = 15000) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    const result = await read()
    if (result) return result
    await delay(80)
  }
  throw Error('Timeout: ' + label)
}

async function runAcceptance(electronLauncher, options = {}) {
  const session = await prepareSession('current')
  const report = { status: 'Unrun', evidenceClass: 'Actual Electron App + production Main/preload/SQLite + controlled local HTTP',
    output: session.output, profile: session.profile, build: session.build, startedAt: new Date().toISOString(),
    realSuppliers: 'Unrun', packaging: 'Unrun', actions: [], checks: [], requests: session.requests, captures: [] }
  let app, page
  const save = () => fs.writeFileSync(path.join(session.output, 'report.json'), JSON.stringify(report, null, 2))
  const capture = async name => { const file = path.join(session.output, name + '.png'); await page.screenshot({ path: file }); report.captures.push(file); save() }
  const record = async (label, operation, verify) => {
    const at = Date.now(); await operation(); if (verify) await verify()
    const elapsedMs = Date.now() - at
    report.actions.push({ label, elapsedMs }); save()
    assert.ok(elapsedMs < 1000, label + ' did not visibly respond within 1 second: ' + elapsedMs)
  }
  try {
    app = await electronLauncher.launch(session.launch)
    page = await waitFor(async () => (await app.windows()).find(p => p.url().includes('/renderer/index.html')), 'production App window')
    if (options.onSession) options.onSession({ app, page, session, report })
    await page.getByRole('button', { name: '工作台', exact: true }).waitFor()
    const identity = await stageCanvas(page)
    report.canvas = identity
    await page.reload()
    await page.locator('.workflow-node-text-generator').first().waitFor()
    const node = id => page.locator('.react-flow__node[data-id=' + JSON.stringify(id) + ']')
    const view = id => page.evaluate(({ workflowId, nodeId }) => window.videoTool.getTextGenerationNodeView({ workflowId, nodeId }), { workflowId: identity.workflowId, nodeId: id })
    const composer = page.locator('.canvas-node-composer[data-node-type=text_generation]')
    const select = async id => { await node(id).locator('.workflow-generator-preview').click(); await composer.locator('textarea').waitFor() }
    const submit = async (scenario, id = identity.waiting) => {
      await select(id)
      await composer.locator('textarea').fill('CASE:' + scenario)
      await composer.locator('button.media-composer__send').click()
    }
    await page.evaluate(() => {
      window.__textRepairEvidence = { tasks: [], ticks: [], mutations: 0 }
      new PerformanceObserver(list => window.__textRepairEvidence.tasks.push(...list.getEntries().map(x => ({ start: x.startTime, duration: x.duration })))).observe({ type: 'longtask', buffered: true })
      setInterval(() => window.__textRepairEvidence.ticks.push(performance.now()), 250)
      new MutationObserver(entries => window.__textRepairEvidence.mutations += entries.length).observe(document.body, { subtree: true, childList: true })
    })
    await app.evaluate(() => {
      const monitor = process.getBuiltinModule('node:perf_hooks').monitorEventLoopDelay({ resolution: 20 })
      monitor.enable(); globalThis.__textRepairMain = { monitor }
    })
    await submit('hang')
    await waitFor(() => session.requests.length === 1, 'hang reached controlled HTTP')
    const hangStarted = Date.now()
    await capture('hanging-model-start')
    for (let index = 0; index < 4; index++) {
      for (const [direction, next] of [['In', 'Out'], ['Out', 'In']]) {
        await record('zoom-' + direction + '-' + index, () => page.getByRole('button', { name: 'Zoom ' + direction, exact: true }).click(),
          () => page.getByRole('button', { name: 'Zoom ' + next, exact: true }).isEnabled())
      }
    }
    await record('switch-unrelated-node', () => select(identity.unrelated))
    await record('open-unrelated-history', () => node(identity.unrelated).locator('button[aria-label^="版本管理"]').click(), () => page.getByText('暂无可选生成版本', { exact: true }).waitFor())
    await record('close-unrelated-history', () => page.keyboard.press('Escape'))
    await record('open-unrelated-document', () => node(identity.unrelated).locator('.workflow-generator-preview').dblclick(), () => page.locator('dialog textarea').waitFor())
    await record('type-unrelated-document', () => page.locator('dialog textarea').fill('Edited while model is waiting'))
    await record('save-unrelated-document', () => page.getByRole('button', { name: '保存并关闭', exact: true }).click(), () => page.locator('dialog').waitFor({ state: 'detached' }))
    await record('switch-library', () => page.getByRole('button', { name: '素材库', exact: true }).click(), () => page.locator('.canvas-workbench').waitFor({ state: 'hidden' }))
    await record('switch-workbench', () => page.getByRole('button', { name: '工作台', exact: true }).click(), () => node(identity.waiting).waitFor())
    await record('waiting-node-select', () => select(identity.waiting))
    await record('waiting-history-open', () => node(identity.waiting).locator('button[aria-label^="版本管理"]').click())
    await record('waiting-history-close', () => page.keyboard.press('Escape'))
    await record('fit-view', () => page.getByRole('button', { name: 'Fit View', exact: true }).click())
    await record('pan-canvas', async () => {
      await page.mouse.move(1100, 700); await page.mouse.down({ button: 'middle' }); await page.mouse.move(1130, 720, { steps: 8 }); await page.mouse.up({ button: 'middle' })
    })
    const holdMs = Number(options.hangMs ?? 120000)
    const samples = []
    while (Date.now() - hangStarted < holdMs) {
      const pingAt = Date.now()
      await page.evaluate(() => window.videoTool.getSessionState())
      samples.push({ elapsedMs: Date.now() - hangStarted, ipcRoundtripMs: Date.now() - pingAt })
      if (samples.length % 4 === 0) {
        await record('periodic-zoom-' + samples.length, () => page.getByRole('button', { name: 'Zoom In', exact: true }).click())
        await record('periodic-fit-' + samples.length, () => page.getByRole('button', { name: 'Fit View', exact: true }).click())
      }
      await delay(Math.min(3000, Math.max(0, holdMs - (Date.now() - hangStarted))))
    }
    report.hang = { holdMs, actualMs: Date.now() - hangStarted, samples,
      renderer: await page.evaluate(() => {
        const e = window.__textRepairEvidence
        return { longTasks: e.tasks, tickGapMaxMs: e.ticks.reduce((max, n, i, a) => i ? Math.max(max, n - a[i - 1]) : max, 0),
          mutations: e.mutations, inert: [...document.querySelectorAll('[inert]')].map(x => ({ tag: x.tagName, className: x.className })),
          openDialogs: document.querySelectorAll('dialog[open],[role=dialog]').length }
      }),
      main: await app.evaluate(() => { const m = globalThis.__textRepairMain.monitor; return { maxMs: m.max / 1e6, p99Ms: m.percentile(99) / 1e6 } }) }
    assert.ok(report.actions.length >= 20)
    assert.ok(report.hang.renderer.tickGapMaxMs < 2000)
    assert.deepEqual(report.hang.renderer.inert, [])
    assert.ok(Math.max(...samples.map(x => x.ipcRoundtripMs)) < 2000)
    await capture('hanging-model-interactive')
    const current = await view(identity.waiting)
    if (current.runs[0].execution?.canCancel) {
      await select(identity.waiting)
      await composer.getByRole('button', { name: '停止本地等待', exact: true }).click()
      await waitFor(async () => (await view(identity.waiting)).runs[0]?.status === 'cancelled', 'local stop receipt')
    } else assert.equal(current.runs[0].status, 'submission_unknown')
    report.checks.push({ id: 'T15-controlled-' + holdMs + '-millisecond-hang', status: 'Passed', actions: report.actions.length, originalFreezeRootCause: 'Unrun: original incident was not reproduced' })
    // Check cancellation independently before its stage timeout can win.
    await submit('hang')
    await waitFor(() => session.requests.filter(x => x.scenario === 'hang').length === 2, 'second explicitly requested hang')
    await composer.getByRole('button', { name: '停止本地等待', exact: true }).click()
    await waitFor(async () => (await view(identity.waiting)).runs[0]?.status === 'cancelled', 'active local cancellation')
    report.checks.push({ id: 'T08-full-app-stop-local-waiting', status: 'Passed' })
    for (const scenario of ['terminal-open', 'reasoning', 'disconnect', 'incomplete']) {
      const before = session.requests.length
      const started = Date.now()
      await submit(scenario)
      const result = await waitFor(async () => {
        const candidate = await view(identity.waiting), run = candidate.runs[0]
        return run && session.requests.length > before && ['succeeded', 'failed', 'submission_unknown'].includes(run.status) ? candidate : null
      }, scenario + ' completed locally', 15000)
      assert.equal(session.requests.length, before + 1, 'No automatic resubmission')
      const run = result.runs[0]
      assert.equal(run.execution?.localActive, false)
      assert.equal(run.execution?.canQueryProvider, false)
      assert.equal(run.status, scenario === 'disconnect' ? 'submission_unknown' : scenario === 'incomplete' ? 'failed' : 'succeeded')
      if (run.status === 'succeeded') {
        assert.equal(result.activeText, 'Fixture result ' + scenario)
        await waitFor(() => node(identity.waiting).locator('.workflow-generator-preview').innerText().then(text => text.includes(result.activeText)), 'node result displayed')
        assert.ok(!/PRIVATE_REASONING|PRIVATE_AUXILIARY/.test(result.activeText))
      }
      if (scenario === 'terminal-open' || scenario === 'incomplete') await waitFor(() => session.requests.at(-1).closedAt, 'terminal reader connection released', 1500)
      if (scenario === 'disconnect') {
        const errorNotice = page.locator('.notification-card.error-toast')
        await errorNotice.waitFor()
        const box = await errorNotice.boundingBox()
        assert.ok(box.x > 500 && box.y < 180)
        await capture('unknown-notification-new-command-available')
        await errorNotice.locator('.notification-dismiss').click()
        await page.getByRole('button', { name: '素材库', exact: true }).click()
        await page.getByRole('button', { name: '工作台', exact: true }).click()
        assert.equal(await page.locator('.notification-card.error-toast').count(), 0, 'Same failed task does not announce after remount')
        await select(identity.waiting)
        assert.equal(await composer.locator('.media-composer__send').isEnabled(), true)
      }
      report.checks.push({ id: 'T03-T07-' + scenario, status: 'Passed', statusObserved: run.status, elapsedMs: Date.now() - started,
        errorCode: run.error?.code, stage: run.error?.textDiagnostic?.stage, requestCount: 1 })
      await capture('scenario-' + scenario)
      while (await page.locator('.notification-dismiss').count()) await page.locator('.notification-dismiss').first().click()
    }
    await submit('delayed')
    await waitFor(() => session.requests.at(-1)?.scenario === 'delayed', 'delayed completion started')
    await node(identity.waiting).locator('.workflow-generator-preview').dblclick()
    await page.locator('dialog textarea').fill('New user edit owns this document')
    await page.getByRole('button', { name: '保存并关闭', exact: true }).click()
    await page.locator('dialog').waitFor({ state: 'detached' })
    const conflicted = await waitFor(async () => {
      const value = await view(identity.waiting)
      return value.runs[0]?.status === 'succeeded' ? value : null
    }, 'late completion remains historical')
    assert.equal(conflicted.activeText, 'New user edit owns this document')
    assert.ok(conflicted.artifacts.some(artifact => artifact.runId === conflicted.runs[0].id))
    await waitFor(() => node(identity.waiting).locator('.workflow-generator-preview').innerText().then(text => text.includes('New user edit owns this document')), 'new edit remains visibly selected')
    report.checks.push({ id: 'T12-canvas-late-output-preserves-edit', status: 'Passed' })
    await capture('late-output-preserves-new-document')
    const story = await page.evaluate(async modelConfigId => {
      const api = window.videoTool
      const document = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title: 'Text repair result ownership' })
      const column = document.columns.find(c => c.kind === 'text' && c.binding.role === 'visual')
      const cell = document.cells.find(c => c.columnId === column.columnId && c.rowId === document.rows[0].rowId)
      const target = { bookId: document.book.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'text-repair-app', bookId: target.bookId,
        guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId,
          draft: { prompt: 'CASE:success', modelConfigId, parameters: { maxTokens: 32 }, contextSelections: [], mediaSelections: [] } } })
      await api.saveStoryboardViewPreferences({ bookId: target.bookId, hostId: 'storyboard-main', preferences: {
        columns: document.columns.map(c => ({ columnId: c.columnId, width: 300, hidden: c.columnId !== column.columnId })), rowHeight: 'media', search: '', sort: 'manual' } })
      return { target, title: document.book.title }
    }, identity.modelId)
    report.storyboard = story
    await page.getByRole('button', { name: '分镜本', exact: true }).click()
    await page.locator('.storyboard-book-open').filter({ has: page.getByRole('heading', { name: story.title, exact: true }) }).click()
    await page.locator('[data-grid-address=' + JSON.stringify(story.target.cellId) + ']').click()
    const cellComposer = page.locator('.storyboard-cell-composer')
    await cellComposer.locator('button.media-composer__send').click()
    await waitFor(async () => {
      const document = await page.evaluate(bookId => window.videoTool.getStoryboardBook(bookId), story.target.bookId)
      return document.cells.find(cell => cell.cellId === story.target.cellId)?.value?.text === 'Fixture result success'
    }, 'Storyboard output atomically enters original cell')
    await waitFor(() => page.locator('[data-grid-address=' + JSON.stringify(story.target.cellId) + '] textarea').inputValue().then(text => text.includes('Fixture result success')), 'cell output visible')
    assert.equal(await cellComposer.locator('.storyboard-generation-status,.storyboard-version-history').count(), 0)
    await capture('storyboard-result-in-cell-clean-generation-panel')
    await cellComposer.getByRole('button', { name: '历史', exact: true }).click()
    await cellComposer.locator('.storyboard-version-history').waitFor()
    assert.ok((await cellComposer.innerText()).includes('Fixture result success'))
    assert.equal(await cellComposer.getByRole('button', { name: '查询任务状态', exact: true }).count(), 0)
    report.checks.push({ id: 'T14-text-result-direct-cell-and-history', status: 'Passed' })
    await capture('storyboard-history-result-and-local-actions')
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'; report.error = String(error?.stack || error)
    if (page) {
      await capture('failure').catch(() => {})
      fs.writeFileSync(path.join(session.output, 'failure-dom.txt'), await page.locator('body').innerText().catch(() => 'Unavailable'))
    }
  } finally {
    if (app) await app.close().catch(error => { report.closeError = String(error) })
    await session.close()
    report.finishedAt = new Date().toISOString(); save()
  }
  return report
}

module.exports = { runAcceptance }
if (require.main === module) {
  const modulePath = process.argv.find(x => x.startsWith('--playwright-module='))?.slice('--playwright-module='.length)
  const playwright = modulePath ? createRequire(path.resolve(modulePath, '../package.json'))(modulePath) : require('playwright')
  const hangMs = process.argv.find(x => x.startsWith('--hang-ms='))?.slice('--hang-ms='.length)
  runAcceptance(playwright._electron, { ...(hangMs ? { hangMs: Number(hangMs) } : {}) }).then(report => {
    console.log(JSON.stringify({ status: report.status, output: report.output, checks: report.checks, error: report.error }, null, 2))
    process.exitCode = report.status === 'Passed' ? 0 : 1
  }).catch(error => { console.error(error); process.exitCode = 1 })
}
