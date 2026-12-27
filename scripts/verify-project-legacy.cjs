'use strict'
// Build the current app first. Only generated offline samples may enter this check.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { createRequire } = require('node:module')
const { execFileSync } = require('node:child_process')
const { root, applicationRoot, launch, fileHash } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { wait } = require('./media-in-app-editing/electron-driver.cjs')
const local = createRequire(path.join(applicationRoot, 'package.json'))
const base = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(base, { recursive: true })
const run = fs.mkdtempSync(path.join(base, 'legacy-app-'))
const output = path.join(root, 'output/project-canvas', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const report = { status: 'Failed', stage: 'fixture' }
console.log(output)

function sample() {
  const vitest = path.join(path.dirname(local.resolve('vitest/package.json')), 'vitest.mjs')
  const log = execFileSync(process.execPath, [vitest, 'run', 'src/main/projects/legacy/LegacyMigration.test.ts',
    '-t', 'verified file-only sample', '--reporter=verbose'], { cwd: applicationRoot, windowsHide: true,
    env: { ...process.env, TEMP: run, TMP: run, HOODMAGIC_LEGACY_REHEARSAL: '1' }, encoding: 'utf8' })
  fs.writeFileSync(path.join(output, 'fixture.log'), log)
  const sample = JSON.parse(log.match(/LEGACY_SAMPLE=(\{[^\n]+\})/)?.[1] ?? 'null')
  assert.ok(sample)
  assert.equal(path.dirname(path.dirname(sample.destination)), base)
  assert.match(path.basename(path.dirname(sample.destination)), /^migration-[a-zA-Z0-9_-]+$/)
  assert.match(path.basename(sample.destination), /^[a-f0-9]{64}\.hoodcreative$/)
  assert.equal(fs.realpathSync(sample.destination), sample.destination)
  assert.equal(fileHash(sample.destination), sample.digest)
  return sample
}

async function originals(file) {
  const zip = await local('yauzl').openPromise(file, { lazyEntries: true })
  const hashes = []
  try {
    for await (const entry of zip.eachEntry()) {
      if (!entry.fileName.startsWith('blobs/')) continue
      const hash = createHash('sha256')
      for await (const chunk of await zip.openReadStreamPromise(entry)) hash.update(chunk)
      hashes.push(hash.digest('hex'))
    }
  } finally { zip.close() }
  return hashes.sort()
}

async function main() {
  const s = sample()
  let previous = s.destination
  for (const phase of ['migrated', 'resaved']) {
    const file = path.join(run, phase + '.hoodcreative')
    fs.copyFileSync(previous, file, fs.constants.COPYFILE_EXCL)
    assert.deepEqual(await originals(file), s.originals)
    await launch({ run, output, report }, phase, { file }, async driver => {
      report.stage = phase + ': snapshot'
      await wait(() => driver.evaluate(() => !!document.querySelector('.creative-intent-tools')), 'offline assistant')
      const snapshot = await driver.evaluate(async () => (await window.videoTool.creative({ type: 'snapshot' })).snapshot)
      assert.deepEqual(snapshot.projects.map(p => p.id), [s.projectId])
      assert.deepEqual(snapshot.tasks.map(t => t.value.taskKind), ['canvas', 'canvas'])
      assert.equal(snapshot.documents.length, 2)
      assert.ok(snapshot.documents.every(d => d.value.documentKind === 'legacy_project_history'))
      assert.doesNotMatch(JSON.stringify(snapshot), /private-b|remote-only|local-only|private-run-|hidden-music-model/)
      const modes = []
      let frameBoard
      for (const task of snapshot.tasks) {
        const graph = await driver.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), task.value.workspaceItemId)
        const video = graph.nodes.find(n => n.id === 'same-node')
        assert.equal(video.type, 'compatibility')
        assert.equal(video.data.archive.originalType, 'video_generation')
        assert.equal(video.data.archive.payload.data.prompt, 'private-a')
        const mode = video.data.archive.payload.data.generationMode
        if (mode === 'first_last_frame') frameBoard = task.value.workspaceItemId
        if (mode === 'first_last_frame') assert.deepEqual(graph.edges.map(e => [e.id, e.sourceNodeId, e.sourceHandle, e.targetNodeId, e.targetHandle]),
          [['old-input', 'legacy-prompt', 'text', 'same-node', 'prompt']])
        modes.push(mode)
      }
      assert.deepEqual(modes.sort(), ['extend', 'first_last_frame'])
      report[phase].modes = modes
      report.stage = phase + ': read-only history'
      await driver.evaluate(() => document.querySelector('[data-project-drag-id] .action-menu-trigger')?.click())
      await wait(() => driver.evaluate(() => !!document.querySelector('[role=menu]')), 'project menu')
      await driver.evaluate(() => [...document.querySelectorAll('[role=menu] button,[role=menuitem]')]
        .find(b => /项目资料|Project materials/i.test(b.textContent))?.click())
      await wait(() => driver.evaluate(() => document.querySelectorAll('[data-document-id]').length === 2), 'history panel')
      const panel = await driver.evaluate(() => [...document.querySelectorAll('[data-document-id]')].map(row => ({
        text: row.innerText, controls: row.querySelectorAll('button,input,textarea,[contenteditable=true]').length,
      })))
      assert.ok(panel.every(row => row.controls === 0 && /只读历史|Read-only history/.test(row.text)))
      for (const text of ['private-a-message', 'private-a-draft', 'private-a-image', 'reconcile-original', 'avatar',
        'historical-result-a', 'earlier-message', 'private-music', 'private-lyrics', 'private-instruction']) {
        assert.ok(panel.some(row => row.text.includes(text)), text)
      }
      report[phase].readOnlyDocuments = panel.length
      if (phase === 'migrated') {
        report.stage = 'saving migrated file'
        const receipt = await driver.evaluate(async projectId => (await window.videoTool.creative({
          type: 'saveProjectFile', projectId, operationId: crypto.randomUUID(),
        })).result, s.projectId)
        assert.equal(receipt.projectId, s.projectId)
        assert.equal(receipt.taskCount, 2)
        assert.equal(receipt.originalCount, 3)
        report.saved = receipt
      }
      report.stage = phase + ': read-only board'
      await driver.click('.creative-context-header button')
      await driver.click('.nav-button', ['画板', 'Canvas', 'Boards'])
      const selector = '[data-workspace-item-id="' + frameBoard + '"]'
      const active = await driver.wait(() => driver.evaluate((id, selector) =>
        document.querySelector('.canvas-workbench')?.dataset.workspaceId === id ? 'ready' : document.querySelector(selector) && 'select',
        frameBoard, selector), 'old board')
      if (active === 'select') await driver.click(selector)
      report[phase].card = await driver.wait(() => driver.evaluate(id => {
        const board = document.querySelector('.canvas-workbench')
        if (board?.dataset.workspaceId !== id) return false
        const card = board.querySelector('[data-legacy-video=readonly]')
        if (!card?.getBoundingClientRect().width || !card.innerText.trim()) return false
        const node = card.closest('.workflow-node-compatibility')
        return { text: card.innerText, inputs: node.querySelectorAll('textarea,select,[contenteditable=true]').length,
          target: !!node.querySelector('.react-flow__handle.target'),
          canRun: [...node.querySelectorAll('button')].some(b => /generate|run|生成|运行/i.test(b.innerText)) }
      }, frameBoard), 'historical parameters')
      const card = report[phase].card
      assert.match(card.text, /private-a/)
      assert.match(card.text, /first_last_frame/)
      assert.equal(card.target, true)
      assert.equal(card.inputs, 0)
      assert.equal(card.canRun, false)
    })
    report[phase].originals = await originals(file)
    assert.deepEqual(report[phase].originals, s.originals)
    previous = file
  }
  assert.equal(fileHash(s.destination), s.digest)
  report.stage = 'complete'
  report.status = 'Passed'
}
main().catch(error => {
  report.failure = String(error.stack || error)
  console.error(report.stage, report.failure)
  process.exitCode = 1
}).finally(() => {
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2))
  console.log(report.status)
})
