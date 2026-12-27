'use strict'
// Use compiled HoodMagic, the embedded layer engine and new profiles. Only OS file dialogs are answered here.
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const { createRequire } = require('node:module')
const path = require('node:path')
const { root, applicationRoot, fileHash, launch } = require('./project-canvas-fixtures/toolbox-electron.cjs')
const { toolbox } = require('./project-canvas-fixtures/toolbox-api.cjs')
const { withDiagnostics } = require('./project-canvas-fixtures/toolbox-ui.cjs')
const sharp = createRequire(path.join(applicationRoot, 'package.json'))('sharp')

fs.mkdirSync(path.join(root, 'tmp'), { recursive: true })
const run = fs.mkdtempSync(path.join(root, 'tmp/photocraft-'))
const output = path.join(root, 'output', path.basename(run))
fs.mkdirSync(output, { recursive: true })
const report = { status: 'Failed', checks: [], paidModels: 'Unrun' }
const context = { run, output, report }
const file = path.join(run, 'source.hoodcreative')
const copy = path.join(run, 'copy.hoodcreative')
const build = () => ['out/main/index.js', 'out/preload/index.cjs', 'out/renderer/index.html']
  .map(name => fileHash(path.join(applicationRoot, name)))
const directory = '.toolbox-directory[data-return="dir:photocraft"]'
const open = ['打开图片编辑', 'Open image editor']
const photo = '.react-flow__node-photocraft_source .canvas-plugin-source'
const title = 'HoodMagic Poster'
const saveDialog = (driver, target) => driver.main(filePath => {
  globalThis.__mediaInAppAudit.electron.dialog.showSaveDialog = async () => ({ canceled: false, filePath })
}, target)
async function waitForEditor(driver, revision, capture) {
  await driver.wait(() => driver.evaluate(rev => {
    if (document.querySelector('iframe')) throw new Error('Image editing must run directly in the HoodMagic workspace')
    const error = document.querySelector('.photo-error')
    if (error) throw new Error(error.innerText)
    const editor = document.querySelector('.photo-workspace[aria-busy=false]')
    const image = editor?.querySelector('.photo-stage img')
    return editor?.querySelector('header small')?.textContent === 'r' + rev &&
      !!editor.querySelector('.photo-tools button') && !!editor.querySelector('.photo-inspector') &&
      image?.complete && image.naturalWidth > 0 && image.getBoundingClientRect().width > 100
  }, revision), 'Native image editor r' + revision, 50000)
  assert.equal(await driver.main(() => globalThis.__mediaInAppAudit.electron.BrowserWindow.getAllWindows().length), 1)
  if (capture) await driver.capture(capture)
}

async function imageDigest(bytes) {
  const { data, info } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, rgba: createHash('sha256').update(data).digest('hex') }
}

async function stageDigest(driver) {
  const image = await driver.evaluate(() => document.querySelector('.photo-stage img').currentSrc)
  assert.match(image, /^data:image\/png;base64,/)
  return imageDigest(Buffer.from(image.slice(image.indexOf(',') + 1), 'base64'))
}

const waitForStatus = (driver, pattern, label) => driver.wait(async () => pattern.test(await driver.evaluate(() =>
  Array.from(document.querySelectorAll('.photo-workspace [role=status]'), node => node.innerText).join(' '))), label)

async function inspect(driver) {
  const catalog = await toolbox(driver, report).list()
  assert.ok(catalog.available.includes('photocraft'))
  assert.equal(catalog.documents.length, 1)
  const [entry] = catalog.documents
  assert.equal(entry.pluginId, 'photocraft')
  assert.equal(entry.attachable, false)
  assert.equal(entry.boardId, catalog.boards[0].id)
  assert.match(entry.preview, /^data:image\/webp;base64,/)
  const { nodes, doc, versions } = await driver.evaluate(async ({boardId, id}) => {
    const api = window.videoTool
    const { nodes } = await api.getWorkflowForCanvasItem(boardId)
    const { preview, ...doc } = await api.photoEditor.get(id)
    return { nodes, doc, versions: await api.photoEditor.versions(id) }
  }, { boardId: entry.boardId, id: entry.id })
  assert.equal(nodes.length, 1)
  const [node] = nodes
  assert.equal(node.type, 'photocraft_source')
  assert.equal(node.id, entry.nodeId)
  assert.deepEqual(node.data, { documentId: doc.id, label: doc.title, sourceRevision: 1 })
  assert.equal(doc.id, entry.id)
  assert.equal(doc.revision, entry.revision)
  return { project: catalog.project.id, board: entry.boardId, node: entry.nodeId, doc, versions }
}

async function brushStroke(driver) {
  await driver.click('.photo-tools button', ['画笔', 'Brush'])
  const box = await driver.evaluate(() => document.querySelector('.photo-stage img').getBoundingClientRect().toJSON())
  const point = i => ({ x: box.x + box.width * (0.32 + 0.36 * i / 24), y: box.y + box.height * (0.55 + 0.1 * Math.sin(i / 4)) })
  await driver.input([
    { type: 'mouseMove', ...point(0) },
    { type: 'mouseDown', ...point(0), button: 'left', clickCount: 1 },
    ...Array.from({ length: 24 }, (_, i) => ({ type: 'mouseMove', ...point(i + 1), modifiers: ['leftButtonDown'] })),
    { type: 'mouseUp', ...point(24), button: 'left', clickCount: 1 },
  ])
}

async function create(driver) {
  report.stage = 'New private project and right-click node'
  await driver.surface(1280, 820)
  const catalog = await toolbox(driver, report).list()
  assert.equal(catalog.boards.length, 1)
  assert.deepEqual(catalog.documents, [])
  await driver.click('.nav-button', ['画板', 'Canvas'])
  await driver.click('[data-workspace-item-id="' + catalog.boards[0].id + '"]')
  const point = await driver.wait(() => driver.evaluate(() => {
    const bounds = document.querySelector('.react-flow__pane')?.getBoundingClientRect()
    if (!bounds) return
    const x = bounds.left + bounds.width * 0.21, y = bounds.top + bounds.height * 0.22
    return document.elementFromPoint(x, y)?.classList.contains('react-flow__pane') && { x, y }
  }), 'empty board')
  await driver.input([{ type: 'mouseMove', ...point }, ...['mouseDown', 'mouseUp'].map(type => ({ type, ...point, button: 'right', clickCount: 1 }))])
  const add = ['图片编辑 节点', 'Image editor node']
  await driver.wait(() => driver.find('.canvas-context-menu button', add), 'PhotoEditor pane menu')
  await driver.capture('menu')
  await driver.click('.canvas-context-menu button', add)
  await driver.wait(() => driver.find(photo + ' button', open), 'created PhotoEditor node', 45000)
  await driver.wait(async () => (await toolbox(driver, report).list()).documents[0]?.nodeId, 'stored native node')
  const initial = await inspect(driver)
  assert.equal(initial.doc.revision, 1)
  const thumbnail = () => driver.evaluate(async id => (await window.videoTool.photoEditor.get(id)).preview, initial.doc.id)
  const blankThumbnail = await thumbnail()
  await driver.capture('node')
  report.checks.push('A new project owns one image document and one bound node')

  report.stage = 'Layer editing and export'
  await driver.click(photo + ' button', open)
  await waitForEditor(driver, 1, 'native')
  report.blank = await stageDigest(driver)
  await brushStroke(driver)
  await waitForEditor(driver, 2, 'painted')
  const painted = await inspect(driver)
  assert.equal(painted.doc.id, initial.doc.id)
  assert.equal(painted.versions[0].action, 'stroke')
  assert.notEqual(await thumbnail(), blankThumbnail)
  report.painted = await stageDigest(driver)
  assert.notEqual(report.painted.rgba, report.blank.rgba)
  report.checks.push('One HoodMagic window without a child frame. Pointer release saved the brush stroke and updated both preview and thumbnail')
  await driver.click('.photo-tools button', ['添加文字', 'Add text'])
  await driver.click('.photo-inspector textarea[name=text]')
  await driver.type(title)
  await driver.click('.photo-inspector button', ['创建文字图层', 'Create text layer'])
  await waitForEditor(driver, 3)
  await driver.click('.photo-inspector button', ['图层', 'Layers'])
  const expected = report.original = await inspect(driver)
  assert.equal(expected.doc.id, initial.doc.id)
  assert.equal(expected.doc.layers.length, initial.doc.layers.length + 1)
  assert.ok(expected.doc.layers.some(l => l.kind.toLowerCase() === 'type' && l.text === title))
  assert.deepEqual(expected.versions.map(v => v.revision), [3, 2, 1])
  await driver.capture('edited')
  report.edited = await stageDigest(driver)
  assert.notEqual(report.edited.rgba, report.painted.rgba)
  const png = path.join(output, 'poster.png')
  await saveDialog(driver, png)
  await driver.click('.photo-export button', ['导出', 'Export'])
  await waitForStatus(driver, /已导出当前版本|Revision exported/, 'export confirmation')
  await driver.wait(() => fs.existsSync(png) && fs.statSync(png).size > 100, 'PNG export')
  assert.equal(fs.readFileSync(png).subarray(1, 4).toString(), 'PNG')
  assert.deepEqual(await imageDigest(png), report.edited, 'Exported pixels match the editor preview for the default canvas')
  await driver.click('.photo-workspace header button', ['加入素材库', 'Add to library'])
  await waitForStatus(driver, /已将当前 PNG 添加到素材库|Added PNG to library/, 'library publication')
  report.checks.push('Edited text layer via UI, exported PNG and added it to the library')

  report.stage = 'Board return and original in Toolbox'
  await driver.click('.photo-workspace header button', ['返回', 'Back'])
  await driver.wait(() => driver.evaluate(selector => /当前版本 3|Current revision 3/.test(document.querySelector(selector)?.innerText), photo), 'updated board revision')
  await driver.capture('updated-node')
  const visible = await driver.find(photo + ' button', open)
  assert.ok(visible?.point, 'Editor action should be visible on return to the board')
  await driver.click('.nav-button', ['工具箱', 'Toolbox'])
  await driver.click(directory)
  await driver.capture('toolbox')
  await driver.click('.photo-directory-open')
  await waitForEditor(driver, 3, 'text-in-editor')
  assert.deepEqual(await stageDigest(driver), report.edited)
  await driver.surface(800, 640)
  await waitForEditor(driver, 3, 'compact')
  await driver.click('.photo-workspace header button', ['返回', 'Back'])
  await driver.wait(() => driver.evaluate(() => document.activeElement?.matches('.photo-directory-open')), 'return focus')
  assert.deepEqual(await inspect(driver), expected)
  report.checks.push('Board and Toolbox open the same r3 document and restore their source')

  report.stage = 'Project save and save as'
  await driver.surface(1280, 820)
  await driver.click('.nav-button', ['创作助手', 'Creative assistant'])
  const original = fileHash(file)
  await driver.key('S', ['control'])
  await driver.wait(() => !fs.existsSync(file + '.lock') && fileHash(file) !== original, 'Ctrl+S checkpoint', 30000)
  report.savedHash = fileHash(file)
  await saveDialog(driver, copy)
  await driver.click('[data-project-drag-id] .action-menu-trigger')
  await driver.click('[role=menuitem]', ['另存工程副本…', 'Save a project copy…'])
  await driver.wait(() => fs.existsSync(copy) && !fs.existsSync(copy + '.lock'), 'save a copy', 30000)
  assert.equal(fileHash(file), report.savedHash)
  assert.notEqual(fileHash(copy), report.savedHash)
  report.checks.push('Ctrl+S and Save a project copy preserve the original checkpoint')
}

async function importAndRestore(driver, expected) {
  report.stage = 'Import PNG from the copied project library'
  await driver.click('.photo-sources button', ['素材库选图', 'From library'])
  const row = '.animation-library-picker section > button'
  await driver.wait(() => driver.find(row), 'published PhotoEditor PNG')
  const entry = await driver.evaluate(selector => Array.from(document.querySelectorAll(selector), item => item.textContent), row)
  assert.equal(entry.length, 1)
  assert.match(entry[0], /image\/png/)
  await driver.capture('copy-library')
  await driver.click(row)
  await waitForEditor(driver, 4)
  const imported = await inspect(driver)
  assert.equal(imported.doc.id, expected.doc.id)
  assert.equal(imported.doc.layers.length, 1)
  assert.equal(imported.doc.layers[0].kind.toLowerCase(), 'pixel')
  assert.equal(imported.versions[0].action, 'library')
  report.stage = 'Restore the editable layer stack'
  await driver.click('.photo-inspector button', ['版本', 'History'])
  await driver.click('.photo-history button', ['恢复', 'Restore'])
  await waitForEditor(driver, 5)
  const restored = await inspect(driver)
  assert.deepEqual(restored.doc, { ...expected.doc, revision: 5 })
  assert.deepEqual(restored.versions.map(v => v.revision), [5, 4, 3, 2, 1])
  assert.equal(restored.versions[0].action, 'restore')
  assert.deepEqual(await stageDigest(driver), report.edited)
  await driver.capture('copy-restored')
  assert.equal(fileHash(file), report.savedHash)
  report.checks.push('Imported the copied PNG as r4 and restored editable r3 as r5, retaining all revisions')

  report.stage = 'Place a library image into the restored layer stack'
  await driver.click('.photo-import-mode button', ['置入', 'Place'])
  await driver.click('.photo-sources button', ['素材库选图', 'From library'])
  await driver.click(row)
  await waitForEditor(driver, 6)
  await driver.click('.photo-inspector button', ['图层', 'Layers'])
  const placed = await inspect(driver)
  assert.equal(placed.doc.id, restored.doc.id)
  assert.equal(placed.versions[0].action, 'place')
  assert.deepEqual(placed.versions.slice(1), restored.versions)
  const ids = new Set(restored.doc.layers.map(layer => layer.id))
  assert.deepEqual(placed.doc.layers.filter(layer => ids.has(layer.id)), restored.doc.layers)
  const added = placed.doc.layers.filter(layer => !ids.has(layer.id))
  assert.equal(added.length, 1)
  assert.equal(added[0].kind, 'Pixel')
  assert.deepEqual(added[0].bounds, [0, 0, expected.doc.width, expected.doc.height])
  assert.deepEqual(await stageDigest(driver), report.edited)
  assert.equal(fileHash(file), report.savedHash)
  await driver.capture('copy-placed')
  report.checks.push('Placed the copied library PNG as a pixel layer in r6 while preserving all editable layers and prior revisions')
}

async function verify() {
  report.build = build()
  await launch(context, 'source', { file, createTitle: 'PhotoEditor smoke' }, driver => withDiagnostics(driver, report, () => create(driver)))
  for (const [phase, target] of [['reopened', file], ['duplicate', copy]]) {
    await launch(context, phase, { file: target }, driver => withDiagnostics(driver, report, async () => {
      report.stage = phase + ' in a fresh profile'
      const actual = report[phase].evidence = await inspect(driver)
      const expected = report.original
      if (phase === 'reopened') assert.deepEqual(actual, expected)
      else {
        for (const field of ['project','board','node']) assert.notEqual(actual[field], expected[field])
        assert.notEqual(actual.doc.id, expected.doc.id)
        assert.deepEqual({ ...actual.doc, id: expected.doc.id }, expected.doc)
        assert.deepEqual(actual.versions, expected.versions)
        const denied = await driver.evaluate(id => window.videoTool.photoEditor.get(id).then(() => false, () => true), expected.doc.id)
        assert.equal(denied, true)
      }
      await driver.click('.nav-button', ['工具箱', 'Toolbox'])
      await driver.click('.toolbox-original')
      await waitForEditor(driver, 3, phase)
      assert.deepEqual(await stageDigest(driver), report.edited)
      if (phase === 'duplicate') await importAndRestore(driver, actual)
      else {
        await driver.click('.photo-workspace header button',['交给助手','Ask assistant'])
        await driver.wait(()=>driver.evaluate(()=>!document.querySelector('.photo-workspace')), 'Switch to project assistant')
        report.attachment = await driver.wait(()=>driver.evaluate(async id=>{
          const { snapshot } = await window.videoTool.creative({type:'snapshot'})
          const session=snapshot.sessions.find(s=>s.value.role==='primary')
          const ref=session?.value.draftContext?.find(r=>r.kind==='object' && r.objectKind==='photocraft' && r.id===id)
          return ref && {id:ref.id,revision:ref.revision,focused:!!ref.focusId,messages:session.value.messages.length}
        }, actual.doc.id),'Saved draft attachment')
        assert.deepEqual(report.attachment,{id:actual.doc.id,revision:actual.doc.revision,focused:true,messages:0})
        await driver.capture('assistant-handoff')
        report.checks.push('The project assistant draft contains the exact restored document and revision without sending')
      }
      report.checks.push(phase + ' verified the layer, history, preview and graph ownership')
    }))
  }
  await launch(context, 'standalone', null, driver => withDiagnostics(driver, report, async () => {
    report.stage = 'Standalone Toolbox creation and rename'
    const list = toolbox(driver, report).list
    assert.deepEqual((await list()).documents, [])
    await driver.click('.nav-button', ['工具箱', 'Toolbox'])
    await driver.click(directory)
    await driver.click('.photo-directory-create')
    await waitForEditor(driver, 1, 'standalone-new')
    report.stage = 'Standalone native undo and redo'
    const blank = await stageDigest(driver)
    await brushStroke(driver)
    await waitForEditor(driver, 2, 'standalone-stroke')
    const stroke = await stageDigest(driver)
    assert.notEqual(stroke.rgba, blank.rgba)
    await driver.click('.photo-workspace header button', ['撤销', 'Undo'])
    await waitForEditor(driver, 3, 'standalone-undo')
    assert.deepEqual(await stageDigest(driver), blank)
    await driver.click('.photo-workspace header button', ['重做', 'Redo'])
    await waitForEditor(driver, 4, 'standalone-redo')
    assert.deepEqual(await stageDigest(driver), stroke)
    const id = (await list()).documents[0].id
    const history = await driver.evaluate(id => window.videoTool.photoEditor.versions(id), id)
    assert.deepEqual(history.map(v => [v.revision, v.action]), [[4, 'restore'], [3, 'restore'], [2, 'stroke'], [1, 'create']])
    report.checks.push('Undo and redo retained the stroke and restored the exact pixels as new revisions r3 and r4')
    report.stage = 'Standalone Toolbox rename'
    await driver.click('.photo-workspace header button', ['重命名', 'Rename'])
    await driver.click('.photo-workspace header input[name=title]')
    await driver.key('A', ['control'])
    await driver.type('Standalone')
    await driver.click('.photo-workspace header button', ['保存名称', 'Save title'])
    await waitForEditor(driver, 5)
    await driver.wait(() => driver.evaluate(() => document.querySelector('.photo-workspace header strong')?.innerText === 'Standalone'), 'rename')
    report.stage = 'Two consecutive strokes while Main is writing'
    const rect = await driver.evaluate(()=>document.querySelector('.photo-stage img').getBoundingClientRect().toJSON())
    await driver.input([0.2,0.8].flatMap(frac=>{
      const point={x:rect.x+rect.width*frac,y:rect.y+rect.height*0.3}
      return [{type:'mouseMove',...point},{type:'mouseDown',button:'left',clickCount:1,...point},
        {type:'mouseMove',x:point.x,y:point.y+40,modifiers:['leftButtonDown']},{type:'mouseUp',x:point.x,y:point.y+40,button:'left',clickCount:1}]
    }))
    await waitForEditor(driver,7,'queued-strokes')
    const latest=await driver.evaluate(id=>window.videoTool.photoEditor.versions(id),id)
    assert.deepEqual(latest.slice(0,2).map(v=>v.action),['stroke','stroke'])
    report.checks.push('Two rapid strokes produced two successive acknowledged revisions')
    await driver.click('.photo-workspace header button', ['返回', 'Back'])
    await driver.wait(() => driver.find('.photo-directory-open', ['Standalone']), 'renamed work in image directory')
    await driver.click('.photo-directory header button', ['返回工具箱','Back to toolbox'])
    await driver.wait(() => driver.find('.toolbox-original', ['打开原作: Standalone', 'Open original: Standalone']), 'renamed work')
    const { documents } = await list()
    assert.equal(documents.length, 1)
    assert.equal(documents[0].id, id)
    assert.equal(documents[0].revision, 7)
    assert.equal(documents[0].attachable, true)
    assert.notEqual(documents[0].id, report.original.doc.id)
    await driver.capture('standalone')
    report.checks.push('Standalone Toolbox creates an unbound work and shows the edited title')
  }))
  assert.deepEqual(build(), report.build, 'Build changed during test')
  report.status = 'Passed'
  report.stage = 'complete'
}
verify().catch(error => { report.error = String(error.stack); process.exitCode = 1 }).finally(() => {
  const evidence = path.join(output, 'photocraft.json')
  fs.writeFileSync(evidence, JSON.stringify(report, null, 2))
  console.log(evidence, report.status, report.stage, report.checks, report.error ?? '')
})
