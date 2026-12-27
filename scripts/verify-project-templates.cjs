'use strict'
// node scripts/verify-project-templates.cjs — use the existing out only.
// All projectTemplate mutations and all cold opens are real UI actions.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { withDiagnostics } = require('./project-canvas-fixtures/toolbox-ui.cjs')
const { isolate, choose, chooseExamples, verifyPickers, projectWindow } = require('./project-canvas-fixtures/template-electron.cjs')
const { makeExamples, checkLibrary } = require('./project-canvas-fixtures/template-examples.cjs')
const { title, brief, seed, inspect, updateProject, checkpoint, archive, distinct } = require('./project-canvas-fixtures/template-project.cjs')

assert.equal(process.argv.length, 2, 'No user paths accepted')
const tmp = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(tmp, { recursive: true })
const run = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'templates-')))
const output = path.join(root, 'output/project-canvas', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const report = { status: 'Failed', stage: 'compiled app', checks: [], realAPI: 'Unrun', dialogs: 'isolated picker responses' }
const context = { run, output, report }
const source = path.join(run, 'source.hoodcreative'), exported = path.join(run, 'studio.hoodtemplate')
const sampleTitle = 'sample layout', exampleFile = path.join(run, 'samples.hoodtemplate')
const samples = report.samples = {}
const instances = ['A', 'B', 'C'].map(name => ({ name, withExamples: name === 'C', file: path.join(run, `${name}.hoodcreative`), edit: { title: `实例 ${name}`, brief: `${brief} / ${name}` } }))
const build = () => ['main/index.js', 'preload/index.cjs', 'renderer/index.html'].map(f => fileHash(path.join(applicationRoot, 'out', f)))
const list = driver => driver.evaluate(async () => (await window.videoTool.creative({ type: 'projectTemplate', action: 'list' })).result.templates)
const cardButton = '.project-templates-list > li button'
const titleField = '.project-templates form .text-input-label input'
const checkbox = '.project-templates form input[type=checkbox]'
const submit = '.project-templates button[type=submit]'
const createLabels = title => [`创建工程: ${title}`, `Create project: ${title}`]

async function notice(driver, zh, en) {
  await driver.wait(async () => {
    const { alert, text } = await driver.evaluate(() => ({ alert: document.querySelector('.project-templates [role=alert]')?.textContent,
      text: document.querySelector('.project-templates output')?.textContent }))
    if (alert) throw Error(alert)
    return text === zh || text === en
  }, zh, 65000)
}

async function openLibrary(driver, project) {
  await driver.click('.nav-button', ['模板库', 'Templates'])
  await driver.click('.project-templates-tab')
  await driver.wait(() => driver.find('.project-templates header .secondary-button'), 'template list loaded')
  assert.equal(await driver.evaluate(() => Boolean(document.querySelector('.project-templates form input'))), project)
  const text = await driver.evaluate(() => document.querySelector('.project-templates').innerText)
  assert.match(text, /不含历史记录和素材原件|not history or original media/)
  assert.match(text, /简介和指令对模板使用者可见|can read its brief and instructions/)
  assert.match(text, /本机还没有整套模板|No local project templates/)
  assert.deepEqual(await list(driver), [])
}

async function card(driver, withExamples = false) {
  const items = await list(driver)
  const cards = await driver.evaluate(() => [...document.querySelectorAll('.project-templates-list > li')].map(li => ({
    title: li.querySelector('h3').innerText, counts: li.querySelector('p').innerText, date: li.querySelector('time').dateTime,
    missing: [...li.querySelectorAll('details li')].map(el => el.textContent), examples: li.querySelector('small')?.innerText,
  })))
  assert.equal(items.length, withExamples ? 2 : 1)
  assert.equal(cards.length, items.length)
  for (const name of withExamples ? [title, sampleTitle] : [title]) {
    const item = items.find(i => i.title === name), row = cards.find(c => c.title === name)
    assert.equal(item?.boards, 2)
    assert.equal(item.documents, 4)
    assert.equal(item.examples ?? 0, name === title ? 0 : 4)
    assert.equal(row?.date, item.createdAt)
    assert.match(row.counts, /2 个画板 · 4 份作品|Boards: 2 · Documents: 4/)
    assert.deepEqual(row.missing, item.missing)
    if (name === sampleTitle) assert.match(row.examples, /含 4 张公开示例图片|4 public sample images/)
    else {
      assert.ok(!row.examples)
      if (report.template) assert.deepEqual(item, report.template)
    }
  }
  return items.find(i => i.title === (withExamples ? sampleTitle : title))
}

async function checkForm(driver, name, enabled) {
  const form = await driver.evaluate((field, toggle) => ({ title: document.querySelector(field).value,
    checked: document.querySelector(toggle).checked }), titleField, checkbox)
  assert.deepEqual(form, { title: name, checked: enabled })
}

async function saveExamples(driver) {
  report.stage = 'source: opt in, cancel and reject five public examples'
  const inputs = await makeExamples(run)
  samples.selected = inputs.slice(0, 4)
  await driver.click(titleField)
  await driver.type(sampleTitle)
  await driver.click(checkbox)
  for (const selection of [[], inputs]) {
    await chooseExamples(driver, run, selection.map(s => s.file))
    await driver.click(submit)
    if (!selection.length) await notice(driver, '已取消。', 'Cancelled.')
    else {
      samples.rejection = await driver.wait(() => driver.evaluate(() =>
        document.querySelector('.project-templates [role=alert] span')?.innerText), 'five images rejected')
      await driver.capture('04-over-limit')
    }
    await checkForm(driver, sampleTitle, true)
    assert.deepEqual(await card(driver), report.template)
  }
  report.checks.push('Explicit PNG/JPEG multi-picker: cancellation and over-limit rejection leave the form and default library intact')
  report.stage = 'source: save four public examples and export'
  await chooseExamples(driver, run, samples.selected.map(s => s.file))
  await driver.click(submit)
  await notice(driver, '已保存到本机模板库。', 'Saved to the local template library.')
  await checkForm(driver, '', false)
  samples.template = await card(driver, true)
  await checkLibrary(driver)
  for (const input of inputs) assert.equal(fileHash(input.file), input.original)
  fs.renameSync(path.join(run, 'synthetic-images'), path.join(run, 'offline-images'))
  await choose(driver, run, 'save', 'hoodtemplate', exampleFile)
  await driver.click(cardButton, [`导出: ${sampleTitle}`, `Export: ${sampleTitle}`])
  await notice(driver, '已导出 .hoodtemplate 文件。', 'Exported a .hoodtemplate file.')
  await verifyPickers(driver, report.source, 5)
  samples.exported = await archive(exampleFile, samples.template, samples.selected)
  await driver.capture('05-examples')
  report.checks.push('Four public examples: source files offline, only renamed metadata-free PNGs, oriented pixels preserved')
}

async function saveAndExport(driver) {
  await seed(driver, report)
  report.stage = 'source: four native originals, two linked boards and a private draft'
  const trace = report.source
  trace.project = await inspect(driver, report, { source: true })
  trace.saved = await checkpoint(driver, source, trace.project.projectId)
  report.stage = 'source: save from the template library'
  await openLibrary(driver, true)
  await checkForm(driver, '', false)
  await driver.click(titleField)
  await driver.type(title)
  await driver.click(submit)
  await notice(driver, '已保存到本机模板库。', 'Saved to the local template library.')
  await verifyPickers(driver, trace, 0)
  report.template = await card(driver)
  report.checks.push('Project-only save UI, privacy notice, two boards and four originals')
  report.stage = 'source: export .hoodtemplate'
  await choose(driver, run, 'save', 'hoodtemplate', exported)
  await driver.click(cardButton, [`导出: ${title}`, `Export: ${title}`])
  await notice(driver, '已导出 .hoodtemplate 文件。', 'Exported a .hoodtemplate file.')
  await verifyPickers(driver, trace, 1)
  report.exported = await archive(exported, report.template)
  assert.equal(fileHash(source), trace.saved.sha256)
  await driver.capture('01-exported')
  report.checks.push('Exported ZIP manifest and nested v2 identity, brief retained, private draft excluded, empty history and originals')
  await saveExamples(driver)
}

async function importAndCreate(driver) {
  report.stage = 'host: empty library, cancel, import and duplicate import'
  await openLibrary(driver, false)
  const importButton = '.project-templates header .secondary-button'
  await choose(driver, run, 'open', 'hoodtemplate')
  await driver.click(importButton)
  await notice(driver, '已取消。', 'Cancelled.')
  assert.deepEqual(await list(driver), [])
  for (let i = 0; i < 2; ++i) {
    await choose(driver, run, 'open', 'hoodtemplate', exported)
    await driver.click(importButton)
    await notice(driver, '模板已导入本机。', 'Template imported to this device.')
    assert.deepEqual(await card(driver), report.template)
    await verifyPickers(driver, report.host, i + 2)
  }
  const local = path.join(report.host.runtime.profile, 'project-templates', `${report.template.id}.hoodtemplate`)
  report.imported = await archive(local, report.template)
  await driver.capture('02-imported')
  report.checks.push('Clean host without save form: import cancellation, real import and duplicate deduplication')
  report.stage = 'host: cancel new project destination'
  await choose(driver, run, 'save', 'hoodcreative')
  await driver.click(cardButton, createLabels(title))
  await notice(driver, '已取消。', 'Cancelled.')
  assert.equal(await driver.main(() => Boolean(globalThis.__mediaInAppAudit.child)), false)
  for (const { name, file, edit, withExamples } of instances) {
    const template = withExamples ? samples.template : report.template
    const selection = withExamples ? samples.selected : []
    if (withExamples) {
      await verifyPickers(driver, report.host, 6)
      report.stage = 'host: import template with four public examples'
      await choose(driver, run, 'open', 'hoodtemplate', exampleFile)
      await driver.click(importButton)
      await notice(driver, '模板已导入本机。', 'Template imported to this device.')
      assert.deepEqual(await card(driver, true), template)
      samples.local = path.join(report.host.runtime.profile, 'project-templates', `${template.id}.hoodtemplate`)
      samples.imported = await archive(samples.local, template, selection)
      assert.deepEqual(samples.imported.examples, samples.exported.examples)
      await checkLibrary(driver)
    }
    report.stage = `host: instantiate ${name}`
    await projectWindow(driver, context, name, file, 'save', async () => {
      await driver.click(cardButton, createLabels(template.title))
      await notice(driver, '已在新窗口打开工程。', 'Opened the new project in a separate window.')
    }, async (child, trace) => {
      report.stage = `${name}: fresh project structure`
      trace.initialFile = await archive(file, null, selection)
      assert.deepEqual(trace.initialFile.examples, withExamples ? samples.exported.examples : [])
      trace.library = await checkLibrary(child, trace.initialFile.examples)
      trace.initial = await inspect(child, report, { edit: { title: template.title, brief } })
      assert.equal(trace.initialFile.projectId, trace.initial.projectId)
      assert.equal(trace.initialFile.generation, 1)
      assert.deepEqual(await list(child), withExamples ? [template, report.template] : [report.template])
      report.stage = `${name}: independent edit and save`
      await updateProject(child, edit)
      trace.saved = await checkpoint(child, file, trace.initial.projectId)
      trace.edited = await inspect(child, report, { edit })
      assert.equal(trace.saved.originalCount, selection.length)
      trace.savedFile = await archive(file, null, selection)
      assert.deepEqual(trace.savedFile.examples, trace.library)
      assert.equal(trace.savedFile.fileId, trace.initialFile.fileId)
      assert.equal(trace.savedFile.projectId, trace.initialFile.projectId)
      assert.ok(trace.savedFile.generation > trace.initialFile.generation)
      assert.deepEqual(trace.edited, { ...trace.initial, ...edit })
    })
    assert.equal(fileHash(local), report.imported.sha256)
    if (withExamples) assert.equal(fileHash(samples.local), samples.imported.sha256)
    assert.deepEqual(await card(driver, withExamples), template)
    report.checks.push(`${name}: real child, native reads and seven links, independent title, brief and checkpoint`)
  }
  await verifyPickers(driver, report.host, 8)
  distinct([report.source.project, ...instances.map(i => report[i.name].initial)])
  for (const field of ['projectId', 'fileId', 'packageId']) {
    assert.equal(new Set([report.exported, samples.exported, ...instances.map(i => report[i.name].initialFile)].map(item => item[field])).size, 5, field)
  }
  report.checks.push('Distinct file, package, project, session, task, board, workflow and original IDs; library unchanged')
}

async function reopen(driver) {
  assert.deepEqual(await list(driver), [])
  await driver.click('.nav-button', ['创作助手', 'Creative Assistant'])
  for (const { name, file, edit, withExamples } of instances) {
    if (withExamples) await verifyPickers(driver, report.cold, 2)
    report.stage = `empty host: reopen ${name} from project menu`
    assert.equal(fileHash(file), report[name].saved.sha256)
    await projectWindow(driver, context, `cold${name}`, file, 'open', async () => {
      await driver.click('.creative-sidebar-heading button', ['项目栏菜单', 'Projects menu'])
      await driver.click('[role=menuitem]', ['打开工程文件…', 'Open project file…'])
    }, async (child, trace) => {
      trace.project = await inspect(child, report, { edit })
      assert.deepEqual(trace.project, report[name].edited)
      assert.deepEqual(await list(child), [])
      await child.click('.nav-button', ['工具箱', 'Toolbox'])
      await child.wait(() => child.evaluate((name, originals) => {
        const scope = document.querySelector('.toolbox-scope')?.innerText
        const rows = [...document.querySelectorAll('.toolbox-original')].map(el => el.innerText)
        return scope?.endsWith(name) && rows.length === originals.length && originals.every(t => rows.some(row => row.includes(t)))
      }, edit.title, trace.project.originals.map(doc => doc.title)), 'reopened project name and four toolbox originals')
      await child.capture(`03-reopened-${name}`)
      trace.library = await checkLibrary(child, report[name].library)
      if (withExamples) {
        await child.click('.nav-button', ['素材库', 'Assets'])
        await child.wait(() => child.evaluate(titles => titles.every(t => document.querySelector('.library-main')?.innerText.includes(t)),
          trace.library.map(i => i.title)), 'four re-opened local examples')
        await child.capture('06-cold-examples')
        report.checks.push('C: four project-local previews decoded after file-only cold reopen, without sample inputs or host library')
      }
    })
    report.checks.push(`${name}: file-only UI reopen under a fresh host preserves its own edits, identities and both graphs`)
  }
  await verifyPickers(driver, report.cold, 3)
}

async function verify() {
  report.build = build()
  for (const [phase, project, test] of [['source', { file: source, createTitle: '模板源工程' }, saveAndExport],
    ['host', null, importAndCreate], ['cold', null, reopen]]) {
    await launch(context, phase, project, driver => withDiagnostics(driver, report, async () => {
      await isolate(driver)
      await test(driver)
    }))
  }
  assert.equal(fileHash(source), report.source.saved.sha256)
  assert.equal(fileHash(exported), report.exported.sha256)
  assert.equal(fileHash(exampleFile), samples.exported.sha256)
  assert.deepEqual(build(), report.build, 'Compiled app changed during audit')
  report.status = 'Passed'
  report.stage = 'complete'
}

verify().catch(error => { report.error = String(error.stack); process.exitCode = 1 }).finally(() => {
  const evidence = path.join(output, 'templates.json')
  fs.writeFileSync(evidence, JSON.stringify(report, null, 2))
  console.log(evidence, report.status, report.stage, report.checks, report.error ?? '')
})
