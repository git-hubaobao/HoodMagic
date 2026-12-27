'use strict'

// node scripts/verify-project-heavy.cjs — current Windows out/ only. No builds,
// provider setup or external assets. Fail the command if ANY round misses budget.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { performance } = require('node:perf_hooks')
const { root, applicationRoot, launch, fileHash } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { save } = require('./project-canvas-fixtures/reopen.cjs')
const { NODE_COUNT, REPETITIONS } = require('./measure-creative-workbench.cjs')
const { groups, project, seed, graph, inspect } = require('./project-canvas-fixtures/heavy-board.cjs')
const { protocol, surface, startProbe, sendWheels, summarize, verdict } = require('./project-canvas-fixtures/heavy-probe.cjs')

function buildIdentity() {
  const out = path.join(applicationRoot, 'out')
  const files = fs.readdirSync(out, { recursive: true }).filter(name => /\.(?:c?js|mjs|css|html)$/.test(name)).sort()
  for (const entry of ['main/index.js','renderer/index.html']) assert(files.includes(path.normalize(entry)), `Missing ${entry}`)
  assert(files.some(f => f.startsWith('preload' + path.sep)))
  return Object.fromEntries(files.map(name => [name, fileHash(path.join(out, name))]))
}

// The v2 container records both project and canvas placements. Count the
// actual distinct PNGs rather than interpreting originalCount as unique bytes.
async function checkOriginals(file, hashes, receipt) {
  const yauzl = require('node:module').createRequire(path.join(applicationRoot, 'package.json'))('yauzl')
  const zip = await yauzl.openPromise(file, { lazyEntries: true })
  const blobs = []
  try {
    for await (const entry of zip.eachEntry()) {
      if (!/(?:^|\/)blobs\//.test(entry.fileName)) continue
      const stream = await zip.openReadStreamPromise(entry)
      const digest = require('node:crypto').createHash('sha256')
      for await (const bytes of stream) digest.update(bytes)
      const hash = digest.digest('hex')
      assert.ok(entry.fileName.endsWith(`/${hash}.png`))
      blobs.push(hash)
    }
  } finally { zip.close() }
  assert.equal(blobs.length, receipt.originalCount)
  assert.deepEqual([...new Set(blobs)].sort(), [...hashes].sort())
  return { entries: blobs.length, uniqueVerifiedPngs: new Set(blobs).size }
}

function disk(run) {
  let bytes = 0, cacheBytes = 0
  function visit(folder) {
    for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, item.name)
      try {
        if (item.isDirectory()) visit(file)
        else if (item.isFile()) {
          const size = fs.statSync(file).size
          bytes += size
          if (/cache/i.test(path.relative(run, folder))) cacheBytes += size
        }
      } catch (error) { if (error.code !== 'ENOENT') throw error }
    }
  }
  visit(run)
  return { bytes, cacheBytes }
}

async function openBoard(driver, scope, current) {
  await driver.click('.nav-button', ['画板', 'Canvas', 'Boards'])
  const selector = `[data-workspace-item-id="${scope.boardId}"]`
  const active = await driver.wait(() => driver.evaluate((id, selector) =>
    document.querySelector('.canvas-workbench')?.dataset.workspaceId === id ? 'ready' : document.querySelector(selector) && 'select',
    scope.boardId, selector), 'project board')
  if (active === 'select') await driver.click(selector)
  let last
  try {
    return await driver.wait(async () => {
      last = await driver.evaluate(surface)
      return last?.boardId === scope.boardId && last.workflowId === current.id && last.revision === current.revision &&
        last.visible && last.width >= 160 && last.height >= 160 && last.mounted && last.decoded && last.hit && last
    }, 'visible mixed graph with decoded original', 30000)
  } catch (error) { throw Error(`${error.message}: ${JSON.stringify(last)}`) }
}

async function verify() {
  assert.equal(process.platform, 'win32')
  assert.equal(process.argv.length, 2, 'No overrides: use the original fixed budget')
  const base = path.join(root, 'tmp/project-canvas')
  fs.mkdirSync(base, { recursive: true })
  const run = fs.realpathSync(fs.mkdtempSync(path.join(base, 'heavy-')))
  const output = path.join(root, 'output/project-canvas', path.basename(run))
  fs.mkdirSync(output, { recursive: true })
  const write = (file, data) => fs.writeFileSync(path.join(output, file), JSON.stringify(data, null, 2) + '\n')
  const report = { status: 'Running', budget: 'Unverified', sampling: 'Unrun', realAPI: 'Unrun', run,
    machine: { os: os.release(), cpu: os.cpus()[0].model, logicalCPUs: os.cpus().length, ramBytes: os.totalmem() },
    workload: { nodes: NODE_COUNT, groups, edges: groups * 4, repetitions: REPETITIONS, ...protocol },
    reference: 'scripts/measure-creative-workbench.cjs: trusted wheel capture to second rAF (not physical display latency), nearest rank. Every round: frame p95 <=32ms AND wheel p95 <=100ms.',
    diskBoundary: 'Logical bytes under the isolated run, including two profiles and both project files. Stage samples, not continuous disk high-water marks.',
    disk: {}, metrics: [] }
  const ctx = { run, output, report }
  const stage = name => { report.stage = name; write('heavy.json', report); console.log(name) }
  const sampleDisk = key => { report.disk[key] = disk(run) }
  console.log(output)
  const file = path.join(run, 'mixed.hoodcreative'), copy = path.join(run, 'moved.hoodcreative')
  try {
    report.build = buildIdentity()
    stage('Create isolated synthetic project')
    await launch(ctx, 'source', { file, createTitle: 'Mixed 500' }, async driver => {
      report.scope = await project(driver)
      stage('Create 100 unique local PNGs and apply native mixed graph')
      const begin = performance.now()
      report.fixture = await seed(driver, report.scope.boardId)
      report.seedMs = performance.now() - begin
      report.sourceGraph = inspect(await graph(driver, report.scope.boardId))
      sampleDisk('beforeSave')
      stage('Save project through Main')
      const start = performance.now()
      report.saved = await save(driver, report.scope.projectId)
      report.saveMs = performance.now() - start
      report.originals = await checkOriginals(file, report.fixture.hashes, report.saved)
      report.fileBytes = fs.statSync(file).size
      report.fileSha256 = fileHash(file)
      sampleDisk('afterSave')
    })
    fs.copyFileSync(file, copy, fs.constants.COPYFILE_EXCL)
    assert.equal(fileHash(copy), report.fileSha256)
    assert.deepEqual(buildIdentity(), report.build)
    stage('Cold open file-only copy in a second empty profile')
    const start = performance.now()
    await launch(ctx, 'restored', { file: copy }, async driver => {
      try {
        assert.deepEqual(await project(driver), report.scope)
        report.launchToProjectMs = performance.now() - start
        const current = await graph(driver, report.scope.boardId)
        report.restoredGraph = inspect(current)
        assert.deepEqual(report.restoredGraph, report.sourceGraph)
        report.window = await driver.surface(protocol.width, protocol.height, protocol.zoom)
        assert.equal(report.window.actualZoom, protocol.zoom)
        assert.equal(report.window.bounds.width, protocol.width)
        assert.equal(report.window.bounds.height, protocol.height)
        stage('Open exact production Canvas')
        const beforeBoard = performance.now()
        report.firstSurface = await openBoard(driver, report.scope, current)
        report.boardOpenMs = performance.now() - beforeBoard
        report.launchToCanvasMs = performance.now() - start
        sampleDisk('beforeWheel')
        for (let i = 1; i <= REPETITIONS; i++) {
          const name = `canvas-${i}`
          stage(name)
          const before = await driver.evaluate(surface)
          assert.ok(before?.visible && before.hit && before.boardId === report.scope.boardId && before.workflowId === current.id && before.revision === current.revision,
            'Measured Canvas or input target changed')
          await driver.evaluate(startProbe, before.point)
          const raw = await driver.main(sendWheels, driver.getWindowId(), before.point, protocol)
          const after = await driver.evaluate(surface)
          write(`${name}.json`, { before, ...raw, after })
          const row = summarize(name, raw, current)
          if (!before.focused || !after?.focused || !after.visible || after.workflowId !== current.id || after.revision !== current.revision) row.invalid.push('inactive or changed board')
          report.metrics.push(row)
          console.log(name, 'frame p95', row.frameIntervalMs.p95, 'wheel p95', row.wheelHandlerToPaintOpportunityMs.p95, row.invalid)
        }
        sampleDisk('afterWheel')
        const { sampling, budget } = verdict(report.metrics)
        Object.assign(report, { sampling, budget })
        stage('Verify original graph after input')
        assert.deepEqual(inspect(await graph(driver, report.scope.boardId)), report.sourceGraph)
        await driver.capture('mixed-board')
      } catch (error) {
        await driver.capture('diagnostic').catch(() => {})
        throw error
      }
    })
    sampleDisk('afterQuit')
    for (const profile of ['source', 'restored']) {
      const log = fs.readFileSync(path.join(output, `${profile}-process.log`), 'utf8')
      assert.doesNotMatch(log, /generation_database_(?:queue_full|closed)|source_read_failed/,
        `${profile}: runtime projection failed despite a visible canvas`)
    }
    assert.deepEqual(buildIdentity(), report.build, 'Compiled application changed during the run')
    report.stage = 'complete'
    Object.assign(report, verdict(report.metrics))
  } catch (error) {
    report.status = 'Failed'
    report.error = error.stack ?? String(error)
  } finally {
    report.peakSampledBytes = Math.max(0, ...Object.values(report.disk).map(row => row.bytes))
    write('heavy.json', report)
    console.log(report.status, report.stage, 'sampling:', report.sampling, 'budget:', report.budget, report.error ?? '')
    if (report.status !== 'Passed') process.exitCode = 1
  }
}

if (require.main === module) verify().catch(error => { console.error(error); process.exitCode = 1 })
