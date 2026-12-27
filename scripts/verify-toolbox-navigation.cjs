'use strict'
// U02. Uses the compiled Electron application, isolated profile and actual menu/keyboard input.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { toolbox } = require('./project-canvas-fixtures/toolbox-api.cjs')
const { withDiagnostics } = require('./project-canvas-fixtures/toolbox-ui.cjs')

const tools = {
  storyboard: { header: '.storyboard-workspace .storyboard-header', open: '.storyboard-book-open', title: '.storyboard-title', back: '.storyboard-sheet .storyboard-header > button:first-child', channel: 'hoodmagic:storyboard:getStoryboardBook' },
  editing: { header: '.edit-directory-header', open: '.edit-directory-card-open', title: '.ve-topbar h2', back: '.ve-topbar .ve-back', channel: 'video-tool:edit-project:get', dialog: '.edit-directory-dialog' },
  animation: { header: '.animation-catalog-header', open: '.animation-project-open', title: '.animation-header .animation-title', back: '.animation-header .animation-actions:first-child button:first-child', channel: 'creative:animation', dialog: '.animation-catalog-dialog' },
  director: { header: '.director-catalog-header', open: '.director-scene-open', title: '.director-title-field input', back: '.director-editor-header .director-back', channel: 'hoodmagic:director:scene' },
}
const tmp = path.join(root, 'tmp/project-canvas')
fs.mkdirSync(tmp, { recursive: true })
const run = fs.realpathSync(fs.mkdtempSync(path.join(tmp, 'toolbox-nav-')))
const output = path.join(root, 'output/ux-20261216/B', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const report = { status: 'Failed', checks: [], documents: [], realAPI: 'Unrun' }
const main = path.join(applicationRoot, 'out/main/index.js')
const renderer = path.join(applicationRoot, 'out/renderer/index.html')
const build = () => [main, renderer].map(fileHash)
const ids = docs => docs.map(doc => doc.id).sort()

async function verify(driver) {
  const api = toolbox(driver, report)
  // Observe the production read handlers without substituting requests or any Main results.
  await driver.main(tools => {
    const audit = globalThis.__mediaInAppAudit
    const handlers = audit.electron.ipcMain._invokeHandlers
    audit.reads = []
    for (const [pluginId, { channel }] of Object.entries(tools)) {
      const handler = handlers.get(channel)
      if (typeof handler !== 'function') throw Error('Expected handler for ' + channel)
      handlers.set(channel, async (event, ...args) => {
        const result = await handler(event, ...args)
        const id = pluginId === 'animation' ? (args[0] === 'get' && args[1]?.[0]) : args[0]
        if (typeof id === 'string') audit.reads.push({ pluginId, id })
        return result
      })
    }
  }, tools)
  const editor = async doc => {
    await driver.wait(() => driver.evaluate((selector, title) => {
      const element = document.querySelector(selector)
      return element?.getClientRects().length && (element.value ?? element.textContent) === title
    }, tools[doc.pluginId].title, doc.title), 'editor for ' + doc.title)
    const reads = await driver.main(() => globalThis.__mediaInAppAudit.reads.splice(0))
    assert.ok(reads.some(item => item.id === doc.id && item.pluginId === doc.pluginId), 'Editor did not read the requested native ID')
  }
  const focused = key => driver.wait(() => driver.evaluate(key => document.activeElement?.dataset.return === key, key), 'return focus ' + key)
  const leaveCatalog = async id => {
    await driver.click(tools[id].header + ' .workspace-page-heading button')
    await focused('dir:' + id)
  }
  await driver.surface(1280, 820)
  await driver.click('.nav-button', ['工具箱', 'Toolbox'])
  assert.deepEqual((await api.list()).documents, [])
  for (const [id, spec] of Object.entries(tools)) {
    report.stage = 'browse without creating ' + id
    const directory = '.toolbox-directory[data-return="dir:' + id + '"]'
    await driver.click(directory)
    await driver.wait(() => driver.find(spec.header), spec.header)
    if (spec.dialog) {
      await driver.click(spec.header + ' .primary-button')
      await driver.wait(() => driver.find(spec.dialog + ' input'), 'new work dialog')
      await driver.key('Escape')
      await driver.wait(() => driver.evaluate(dialog => !document.querySelector(dialog), spec.dialog), 'cancel new work')
    }
    await driver.capture(id + '-catalog')
    await leaveCatalog(id)
    const before = (await api.list()).documents
    assert.deepEqual(ids(before), ids(report.documents))
    report.checks.push(id + ' browse and return with no creation' + (spec.dialog ? ', Escape cancels creation' : ''))
    report.stage = 'create ' + id
    await driver.click('.toolbox-create[data-return="new:' + id + '"]')
    const after = await driver.wait(async () => {
      const docs = (await api.list()).documents
      return docs.length > before.length && docs
    }, 'created ' + id)
    assert.equal(after.length, before.length + 1)
    const doc = after.find(item => !before.some(old => old.id === item.id))
    assert.equal(doc.pluginId, id)
    await editor(doc)
    await driver.capture(id + '-editor')
    report.documents.push(doc)
    await driver.click(spec.back)
    await focused('new:' + id)
    report.stage = 'recent ' + id
    await driver.click('.toolbox-original', ['打开原作: ' + doc.title, 'Open original: ' + doc.title])
    await editor(doc)
    await driver.click(spec.back)
    await focused(JSON.stringify([id, doc.id]))
    const recentKey = 'recent:' + JSON.stringify([id, doc.id])
    await driver.click('.toolbox-original[data-return="' + recentKey.replaceAll('"','\\"') + '"]')
    await editor(doc)
    await driver.click(spec.back)
    await focused(recentKey)
    report.stage = 'from directory ' + id
    await driver.click(directory)
    await driver.click(spec.open)
    await editor(doc)
    await driver.click(spec.back)
    await driver.wait(() => driver.find(spec.open), 'back to catalog ' + id)
    await leaveCatalog(id)
    assert.deepEqual(ids((await api.list()).documents), ids(report.documents))
    report.checks.push(id + ' plus creates one native work, recent and catalog read same ID, return to source and focus')
  }
  await driver.capture('toolbox-recent')
  report.stage = 'filter and scrolled position'
  for (let i = 0; i < 12; i++) await api.create('storyboard', 'shot-' + (100 + i))
  await driver.click('.toolbox-bar .toolbox-action', ['刷新', 'Refresh'])
  await driver.wait(() => driver.evaluate(() => {
    const all = [...document.querySelectorAll('.toolbox-original:not([data-return^="recent:"])')].map(el => el.dataset.return)
    const recent = [...document.querySelectorAll('.toolbox-original[data-return^="recent:"]')]
    return all.length === 16 && new Set(all).size === 16 && recent.length === 4 &&
      recent.every(el => all.includes(el.dataset.return.slice('recent:'.length)))
  }), 'refresh works')
  await driver.surface(800, 640)
  await driver.click('.toolbox input[type=search]')
  await driver.type('shot')
  await driver.wait(() => driver.evaluate(() => document.querySelectorAll('.toolbox-original').length === 12), 'filter works')
  // The selected work moves to the top of Recent on its first visit. Reopen it
  // there to measure scroll preservation with an unchanged list order.
  await driver.click('.toolbox-original', undefined, 11)
  await driver.click(tools.storyboard.back)
  await driver.wait(() => driver.evaluate(() => document.activeElement?.matches('.toolbox-original')), 'return after filter')
  const query = await driver.evaluate(() => document.querySelector('.toolbox input[type=search]').value)
  assert.equal(query, 'shot')
  const key = await driver.evaluate(() => {
    document.activeElement.scrollIntoView({ block: 'start' })
    return document.activeElement.dataset.return
  })
  const scroll = () => driver.evaluate(() => document.querySelector('.toolbox').scrollTop)
  const before = await scroll()
  assert.ok(before > 0)
  await driver.key('Enter')
  await driver.click(tools.storyboard.back)
  await focused(key)
  const after = await scroll()
  assert.ok(Math.abs(before - after) <= 1, 'Recent work position changed on return')
  await driver.capture('toolbox-filtered')
  report.filter = { query, before, after, key }
  report.checks.push('filtered list returns to the opened work and preserves the search query in a narrow window')
}

async function runAudit() {
  report.build = build()
  await launch({ run, output, report }, 'navigation', null, driver => withDiagnostics(driver, report, () => verify(driver)))
  assert.deepEqual(build(), report.build, 'Build changed while running')
  report.stage = 'complete'
  report.status = 'Passed'
}
runAudit().catch(error => { report.error = String(error.stack); process.exitCode = 1 }).finally(() => {
  const file = path.join(output, 'navigation.json')
  fs.writeFileSync(file, JSON.stringify(report, null, 2))
  console.log(file, report.status, report.stage, report.checks, report.error ?? '')
})
