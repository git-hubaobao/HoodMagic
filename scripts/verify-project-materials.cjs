'use strict'
// node scripts/verify-project-materials.cjs — existing Electron out only.
// The host and child use production IPC, SQLite, local pipe and project archive.
// Native picker/confirmation answers are scoped to this synthetic run only.
const assert = require('node:assert/strict')
const { createHash, randomUUID } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const { buffer } = require('node:stream/consumers')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { withDiagnostics } = require('./project-canvas-fixtures/toolbox-ui.cjs')
const { isolate, projectWindow, verifyPickers } = require('./project-canvas-fixtures/template-electron.cjs')
const yauzl = createRequire(path.join(applicationRoot, 'package.json'))('yauzl')

assert.equal(process.argv.length, 2, 'No external input files')
const tmp = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(tmp, { recursive: true })
const run = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'materials-app-')))
const output = path.join(root, 'output/project-canvas', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const report = { status: 'Failed', stage: 'check out', checks: [], realAPI: 'Unrun' }
const context = { run, output, report }
const file = path.join(run, 'copy.hoodcreative')
const title = '个人库合成脚本', text = `# 第一镜\n仅复制这一段 ${randomUUID()}`
const other = `未选择的私有正文 ${randomUUID()}`
const sha = data => createHash('sha256').update(data).digest('hex')
const beforeBuild = () => ['main/index.js', 'preload/index.cjs', 'renderer/index.html'].map(name => fileHash(path.join(applicationRoot, 'out', name)))
const creative = (driver, request) => driver.evaluate(async r => (await window.videoTool.creative(r)).result, request)
const local = driver => driver.evaluate(async () => (await window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' } })).items)
const batches = driver => driver.evaluate(() => window.videoTool.listWorkbenchImports())
const read = (driver, row) => driver.evaluate(async (entryId, placementId) => {
  const preview = await window.videoTool.previewWorkbenchLibrary(entryId, placementId)
  return { text: preview.text, format: preview.format, kind: preview.kind }
}, row.entry.id, row.placement.id)
const expected = { text, format: 'markdown', kind: 'text' }
const hostState = driver => driver.main(() => {
  const { requests, answers } = globalThis.__mediaInAppAudit
  return { requests, answers }
})

async function configureHost(host) {
  await isolate(host)
  await host.main((title, file) => {
    const audit = globalThis.__mediaInAppAudit
    audit.answers = []
    audit.requests = 0
    // Count only the material broker requests, without reading the body or changing the channel.
    process.getBuiltinModule('diagnostics_channel').channel('http.server.request.start').subscribe(({ request }) => {
      if (request.headers['x-request-id'] && request.headers['x-signature']) audit.requests++
    })
    audit.electron.dialog.showMessageBox = async (...args) => {
      const opts = args.at(-1)
      const valid = opts?.type === 'question' && opts.defaultId === 0 && opts.cancelId === 0 && opts.buttons.length === 2 &&
        opts.detail.includes(title) && opts.detail.includes(file) && opts.buttons[1].includes('Copy to project')
      const response = valid && audit.approve === true ? 1 : 0
      audit.approve = false
      audit.answers.push({ valid, response })
      return { response, checkboxChecked: false }
    }
  }, title, file)
}

async function rejectForgery(driver) {
  const cases = [
    { type: 'projectMaterial', action: 'copy', token: randomUUID(), operationId: randomUUID() },
    { type: 'projectMaterial', action: 'list', projectId: randomUUID() },
    { type: 'projectMaterial', action: 'copy', token: report.personal.entry.id, operationId: randomUUID(), path: 'not-allowed' },
  ]
  report.rejected = []
  for (const input of cases) {
    const code = await driver.evaluate(async r => {
      try { await window.videoTool.creative(r); return null }
      catch (error) {
        const prefix = 'hoodmagic_creative_error:'
        if (!error.message.startsWith(prefix)) throw error
        return JSON.parse(error.message.slice(prefix.length)).code
      }
    }, input)
    assert.ok(code, `Main accepted forged ${input.action}`)
    report.rejected.push(code)
  }
}

async function expectNoCopies(driver) {
  assert.deepEqual(await local(driver), [])
  assert.deepEqual(await batches(driver), [])
}

const picker = '.project-material-picker'
async function pick(driver, host, approve) {
  const label = '.project-material-results label'
  await driver.wait(() => driver.evaluate(() => {
    const error = document.querySelector('.project-material-picker [role=alert]')
    if (error) throw Error(error.innerText)
    return document.querySelectorAll('.project-material-results label').length === 2
  }), 'two personal candidates')
  const index = await driver.evaluate((title, text, other) => {
    const content = document.querySelector('.project-material-picker').textContent
    if (content.includes(text) || content.includes(other)) throw Error('Exposed body before consent')
    return [...document.querySelectorAll('.project-material-results label')].findIndex(e => e.innerText.includes(title))
  }, title, text, other)
  assert.ok(index >= 0)
  assert.equal(await driver.find(`${picker} .primary-button`), null)
  await driver.click(label, undefined, index)
  await expectNoCopies(driver)
  if (approve) {
    await driver.capture('02-current-selection')
    await host.main(() => { globalThis.__mediaInAppAudit.approve = true })
  }
  await driver.click(`${picker} .primary-button`)
  await driver.wait(() => driver.evaluate(approve => {
    const error = document.querySelector('.project-material-picker [role=alert]')
    if (error) throw Error(error.innerText)
    const output = document.querySelector('.project-material-picker output')?.innerText || ''
    return (approve ? /已复制到工程|Copied to the project/ : /已取消|Cancelled/).test(output)
  }, approve), 'material confirmation result')
}

async function project(driver, host) {
  report.stage = 'project: unopened picker and denied operations'
  await driver.click('.nav-button', ['素材库', 'Assets'])
  await driver.wait(() => driver.find('.project-material-trigger'), 'project material control')
  await expectNoCopies(driver)
  await driver.capture('01-before-selection')
  assert.deepEqual(await hostState(host), { requests: 0, answers: [] })
  const denied = await driver.evaluate(async (entryId, placementId) => {
    try { await window.videoTool.previewWorkbenchLibrary(entryId, placementId); return false }
    catch (error) { return Boolean(error.message) }
  }, report.personal.entry.id, report.personal.placement.id)
  assert.equal(denied, true, 'Personal placement resolved directly in project')
  await rejectForgery(driver)
  await expectNoCopies(driver)
  assert.deepEqual((await hostState(host)).answers, [])
  report.checks.push('No broker access on mount; direct original, forged token, scope and path rejected')
  report.stage = 'project: cancelled permission'
  await driver.click('.project-material-trigger')
  await pick(driver, host, false)
  await expectNoCopies(driver)
  assert.deepEqual((await hostState(host)).answers, [{ valid: true, response: 0 }])
  report.checks.push('Metadata-only picker and native cancel: no bytes admitted, batch or local item')
  report.stage = 'project: confirmed snapshot'
  await driver.click(`${picker} form button`)
  await pick(driver, host, true)
  report.broker = await hostState(host)
  assert.deepEqual(report.broker.answers, [{ valid: true, response: 0 }, { valid: true, response: 1 }])
  assert.ok(report.broker.requests >= 4, 'Broker observation inactive')
  await driver.capture('03-copied')
  await driver.click(`${picker} .icon-button`)
  const rows = await local(driver), imports = await batches(driver)
  assert.equal(rows.length, 1)
  assert.equal(imports.length, 1)
  const [row] = rows
  assert.notEqual(row.entry.id, report.personal.entry.id)
  assert.notEqual(row.placement.id, report.personal.placement.id)
  assert.equal(row.placement.scope.kind, 'local')
  assert.equal(imports[0].state, 'completed')
  assert.equal(imports[0].items[0].entryId, row.entry.id)
  assert.equal(imports[0].items[0].placementId, row.placement.id)
  assert.deepEqual(await read(driver, row), expected)
  report.copied = { entryId: row.entry.id, placementId: row.placement.id, sha256: sha(text), batchId: imports[0].id }
  report.checks.push('Explicit consent: one local placement, exact batch receipt and Markdown bytes')
  report.stage = 'project: checkpoint'
  const projectId = await driver.evaluate(async () => (await window.videoTool.creative({ type: 'snapshot' })).snapshot.projects[0].id)
  const operationId = randomUUID(), initial = fileHash(file)
  report.saved = await creative(driver, { type: 'saveProjectFile', projectId, operationId })
  assert.equal(report.saved.projectId, projectId)
  assert.equal(report.saved.operationId, operationId)
  assert.equal(report.saved.originalCount, 1)
  report.sha256 = fileHash(file)
  assert.notEqual(report.sha256, initial)
}

async function source(host) {
  await configureHost(host)
  report.stage = 'personal: synthetic Markdown and private decoy'
  assert.deepEqual(await local(host), [])
  for (const [name, content] of [[title, text], ['不应迁入', other]]) {
    await host.evaluate(async request => { await window.videoTool.createWorkbenchText(request) },
      { title: name, content, format: 'markdown', folderId: null, operationId: randomUUID() })
  }
  const before = await local(host)
  assert.equal(before.length, 2)
  report.personal = before.find(row => row.entry.title === title)
  assert.deepEqual(await read(host, report.personal), expected)
  report.stage = 'create isolated project'
  await projectWindow(host, context, 'project', file, 'save', async () => {
    const receipt = await creative(host, { type: 'createProjectFile', title: '复制联验', operationId: randomUUID() })
    assert.equal(receipt.launched, true)
  }, driver => withDiagnostics(driver, report, () => project(driver, host)))
  await verifyPickers(host, report.host, 1)
  assert.deepEqual(await local(host), before)
  assert.deepEqual(await read(host, report.personal), expected)
  report.checks.push('Host inventory and original unchanged')
}

async function checkArchive() {
  report.stage = 'independent archive inspection'
  const zip = await yauzl.openPromise(file), blobs = []
  for await (const entry of zip.eachEntry()) {
    const bytes = await buffer(await zip.openReadStreamPromise(entry))
    for (const forbidden of [other, '不应迁入', report.personal.entry.id, report.personal.placement.id, report.copied.batchId, 'project-material-session']) {
      assert.ok(!bytes.includes(forbidden), `Unexpected personal or operational data: ${entry.fileName}`)
    }
    if (entry.fileName.startsWith('blobs/')) blobs.push(sha(bytes))
  }
  assert.deepEqual(blobs, [sha(text)])
  report.checks.push('Saved archive has one exact blob, no decoy, personal entry, placement or batch ID')
}

async function cold(driver) {
  await isolate(driver)
  report.stage = 'offline: file only, fresh domain with no personal host'
  const rows = await local(driver)
  assert.equal(rows.length, 1)
  const [row] = rows
  assert.equal(row.placement.scope.kind, 'local')
  assert.deepEqual(await read(driver, row), expected)
  assert.deepEqual(await batches(driver), [])
  const id = await driver.evaluate(async () => (await window.videoTool.creative({ type: 'snapshot' })).snapshot.projects[0].id)
  assert.equal(id, report.saved.projectId)
  report.reopened = { projectId: id, entryId: row.entry.id, placementId: row.placement.id, sha256: sha((await read(driver, row)).text) }
  await driver.click('.nav-button', ['素材库', 'Assets'])
  await driver.wait(() => driver.evaluate(title => document.querySelector('.library-main')?.innerText.includes(title), title), 'cold library item')
  await driver.capture('04-cold-import')
  await driver.click('.project-material-trigger')
  await driver.wait(() => driver.evaluate(() => !!document.querySelector('.project-material-picker [role=alert]')), 'offline host refused')
  assert.equal(await driver.find('.project-material-results label'), null)
  assert.deepEqual(await read(driver, row), expected)
  await verifyPickers(driver, report.cold, 0)
  report.checks.push('Cold file-only import: local preview without host; no replay or personal-library fallback')
}

async function verify() {
  report.build = beforeBuild()
  assert.ok(fs.readFileSync(path.join(applicationRoot, 'out/main/index.js'), 'utf8').includes('project-material-session.json'), 'Existing out does not include ProjectMaterials')
  await launch(context, 'host', null, source)
  await checkArchive()
  const folder = path.join(run, 'transfer')
  fs.mkdirSync(folder)
  const moved = path.join(folder, 'offline.hoodcreative')
  fs.copyFileSync(file, moved, fs.constants.COPYFILE_EXCL)
  assert.equal(fileHash(moved), report.sha256)
  assert.deepEqual(fs.readdirSync(folder), ['offline.hoodcreative'])
  await launch(context, 'cold', { file: moved }, driver => withDiagnostics(driver, report, () => cold(driver)))
  assert.deepEqual(beforeBuild(), report.build)
  report.status = 'Passed'
  report.stage = 'complete'
}
verify().catch(error => { report.error = String(error.stack); process.exitCode = 1 }).finally(() => {
  const evidence = path.join(output, 'materials.json')
  fs.writeFileSync(evidence, JSON.stringify(report, null, 2))
  console.log(evidence, report.status, report.stage, report.checks, report.error ?? '')
})
