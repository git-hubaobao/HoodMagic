'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { waitFor } = require('./creative-harness-packaged-ui-acceptance.cjs')

async function runCreativeHarnessAnimationHostsPackagedAcceptance({ s, scenarios, animationId, renderId, projectId, output, resumeFromReport }) {
  fs.mkdirSync(output, { recursive: true })
  const report = { status: 'Running', startedAt: new Date().toISOString(), evidenceClass: 'Packaged App / production Main / real native OpenCode / local model fixture; business writes through UI and Agent tools; public read-only host/original verification', checks: [], animationId, renderId, projectId }
  const save = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  const button = (scope, name) => scope.getByRole('button', { name, exact: true })
  const click = (locator, label) => s.click(locator, 'animation hosts: ' + label)
  const step = async (id, run) => { const row = { id, status: 'Running' }; report.checks.push(row); save(); try { Object.assign(row, await run()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error } finally { save() } }
  // Values here are Main-generated opaque IDs, never labels or user CSS.
  const select = async (scope, label, value) => { await click(button(scope, label), 'open choice'); await click(s.page.locator(`[role="option"][data-value="${value}"]`), 'select identity ' + value) }
  const read = (method, ...args) => s.page.evaluate(({ method, args }) => window.videoTool[method](...args), { method, args })
  const probeOriginal = async url => {
    assert(typeof url === 'string' && /^(?:hoodmagic-[a-z-]+:|file:)/u.test(url), 'Verify only a production Main-controlled local original.')
    const result = await s.app.evaluate(async ({ net }, url) => {
      const response = await net.fetch(url)
      if (!response.ok) throw Error('Adopted original unavailable: ' + response.status)
      const bytes = await response.arrayBuffer(), hash = await crypto.subtle.digest('SHA-256', bytes)
      return { sizeBytes: bytes.byteLength, sha256: [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join(''), mimeType: response.headers.get('content-type') }
    }, url)
    assert(result.sizeBytes > 0); assert.match(result.sha256, /^[a-f0-9]{64}$/u)
    return { url, ...result }
  }
  // The production catalog and output articles intentionally do not expose
  // opaque IDs in the DOM. Map their complete visible sequence to the public
  // Main read sequence, then use that exact index; never guess from MP4.first().
  const openExactAnimation = async () => {
    await click(button(s.page.locator('.app-navigation-rail'), /^(动画制作|Animation)$/u), 'open animation workspace')
    if (await s.page.getByTestId('animation-editor').count()) await click(button(s.page.getByTestId('animation-editor'), /^(返回动画列表|Back to animations)$/u), 'return to real animation catalog')
    await s.page.getByTestId('animation-workspace').waitFor()
    const mapped = await waitFor(async () => {
      const documents = await s.page.evaluate(() => window.videoTool.animation.list())
      const titles = await s.page.locator('.animation-catalog .animation-project h2').allTextContents()
      if (titles.length !== documents.length || titles.some((title, index) => title !== documents[index].content.title)) return false
      const index = documents.findIndex(document => document.id === animationId)
      assert(index >= 0, 'The exact requested animation must be in the current catalog.')
      return { index, ids: documents.map(document => document.id), title: documents[index].content.title, revision: documents[index].revision }
    }, 'actual catalog sequence for requested animation')
    await click(s.page.locator('.animation-catalog .animation-project').nth(mapped.index), 'open exact animation ' + animationId)
    await waitFor(async () => await s.page.getByRole('textbox', { name: /^(动画名称|Animation title)$/u, exact: true }).inputValue() === mapped.title, 'exact requested source title')
    report.animationSelection = mapped
  }
  const exactOutput = async () => waitFor(async () => {
    const renders = await s.page.evaluate(id => window.videoTool.animation.renders(id), animationId)
    const index = renders.findIndex(render => render.id === renderId)
    assert(index >= 0, 'The requested render must belong to the requested animation.')
    const render = renders[index]
    assert.equal(render.animationId, animationId); assert.equal(render.format, 'mp4'); assert.equal(render.state, 'succeeded')
    assert(render.entryId && render.contentId && render.previewUrl, 'The exact render must have a registered completed original.')
    const articles = s.page.locator('.animation-outputs article')
    if (await articles.count() !== renders.length) return false
      const titles = await articles.evaluateAll(items => items.map(item => item.querySelector(':scope > div > strong')?.textContent))
    const states = await articles.evaluateAll(items => items.map(item => ({ state: item.getAttribute('data-render-state'), label: item.querySelector(':scope > div > span')?.textContent })))
    const settings = await s.page.evaluate(() => window.videoTool.getSettings())
    const language = settings.interfaceLanguage ?? 'zh'
    const localized = language === 'en' ? { queued: 'Queued', compiling: 'Compiling', rendering: 'Rendering', encoding: 'Encoding', verifying: 'Verifying', publishing: 'Publishing', succeeded: 'Succeeded', failed: 'Failed', cancelled: 'Cancelled', interrupted: 'Interrupted' } : { queued: '排队中', compiling: '编译中', rendering: '渲染中', encoding: '编码中', verifying: '校验中', publishing: '登记成果中', succeeded: '已完成', failed: '失败', cancelled: '已取消', interrupted: '已中断' }
    if (titles.length !== renders.length || titles.some((title, offset) => title !== `r${renders[offset].sourceRevision} · ${renders[offset].format.toUpperCase()}`) || states.some((state, offset) => state.state !== renders[offset].state || state.label !== `${localized[renders[offset].state]} · ${renders[offset].completedFrames}/${renders[offset].totalFrames}`)) return false
    return { index, render, ids: renders.map(item => item.id) }
  }, 'actual output article sequence for exact render')
  const verifyHost = async (destination, before, render, original) => {
    let result, url
    if (destination.kind === 'canvas') {
      const graph = await read('getWorkflowForCanvasItem', destination.id)
      assert.equal(graph.id, before.id); assert(graph.revision > before.revision)
      const added = graph.nodes.filter(node => !before.nodes.some(previous => previous.id === node.id))
      assert.equal(added.length, 1, 'Adoption must add exactly one permanent Canvas node.')
      const node = added[0]; assert.equal(node.type, 'video_asset'); assert(node.data.assetId)
      const asset = await read('getAsset', node.data.assetId)
      assert.equal(asset.id, node.data.assetId); assert.equal(asset.librarySelection?.entryId, render.entryId)
      assert.equal(asset.librarySelection?.origin, 'local'); assert.equal(asset.mimeType, 'video/mp4'); assert.equal(asset.sizeBytes, original.sizeBytes)
      result = { workflowId: graph.id, workspaceItemId: destination.id, graphRevision: graph.revision, nodeId: node.id, assetId: asset.id, libraryEntryId: asset.librarySelection.entryId, contentId: render.contentId }
      url = asset.assetUrl
    } else if (destination.kind === 'chat') {
      const entries = (await read('creative', { type: 'listImportedChatHistory', workspaceItemId: destination.id })).result
      const added = entries.filter(entry => !before.some(previous => previous.id === entry.id))
      assert.equal(added.length, 1, 'Adoption must add exactly one native Chat media history entry.')
      const entry = added[0]
      assert.equal(entry.workspaceItemId, destination.id); assert.equal(entry.kind, 'video'); assert.equal(entry.state, 'succeeded'); assert.equal(entry.foreignHistory, false)
      assert.deepEqual(entry.source, { kind: 'animation', animationId, sourceRevision: render.sourceRevision, renderId })
      assert.equal(entry.outputs.length, 1)
      const output = entry.outputs[0]
      assert.equal(output.contentId, render.contentId); assert.equal(output.sha256, original.sha256); assert.equal(output.availability, 'available'); assert.equal(output.mediaKind, 'video')
      result = { workspaceItemId: destination.id, historyId: entry.id, source: entry.source, outputId: output.id, contentId: output.contentId }
      url = output.previewUrl
    } else {
      const document = await read('getStoryboardBook', destination.id), cell = document.cells.find(cell => cell.cellId === destination.cellId)
      assert(cell && cell.valueRevision > before.valueRevision); assert(['media', 'motion'].includes(cell.value.kind))
      const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
      const previews = await read('getStoryboardCellPreviews', target), versions = await read('listStoryboardCellVersions', target)
      const previousSlots = ['media', 'motion'].includes(before.value.kind) ? before.value.slots : []
      const added = previews.filter(preview => !previousSlots.some(slot => slot.slotId === preview.slotId))
      assert.equal(added.length, 1, 'Adoption must add exactly one selected Storyboard media slot.')
      const preview = added[0], slot = cell.value.slots.find(slot => slot.slotId === preview.slotId), version = versions.find(version => version.versionId === preview.versionId)
      assert(slot && version); assert.equal(slot.selectedVersionId, preview.versionId); assert.equal(slot.role, 'reference_video')
      assert.equal(version.mediaSource?.contentId, render.contentId); assert.equal(preview.source.contentId, render.contentId); assert.equal(preview.source.availability, 'available'); assert.equal(preview.source.mediaKind, 'video')
      result = { bookId: cell.bookId, cellId: cell.cellId, valueRevision: cell.valueRevision, slotId: preview.slotId, versionId: preview.versionId, contentId: preview.source.contentId }
      url = preview.source.previewUrl
    }
    const hostOriginal = await probeOriginal(url)
    assert.equal(hostOriginal.sha256, original.sha256); assert.equal(hostOriginal.sizeBytes, original.sizeBytes)
    return { ...result, original: hostOriginal, readOnlyVerification: true }
  }
  try {
    await s.setSize(1400, 1000)
    const original = await s.page.evaluate(id => window.videoTool.animation.get(id), animationId)
    const parent = (await s.snapshot()).projects.find(item => item.id === projectId); assert(parent)
    await step('link-independent-animation-and-native-followup', async () => {
      if (resumeFromReport) {
        assert.equal(resumeFromReport.animationId, animationId); assert.equal(resumeFromReport.renderId, renderId); assert.equal(resumeFromReport.projectId, projectId)
        const completed = resumeFromReport.checks.find(check => check.id === 'link-independent-animation-and-native-followup' && check.status === 'Passed')
        assert(completed && completed.afterRevision === original.revision && completed.afterRevision > completed.beforeRevision)
        assert((await s.snapshot()).links.some(link => link.projectId === projectId && link.value.objectKind === 'animation' && link.value.objectId === animationId))
        report.title = original.content.title
        return { ...completed, resumedFromCompletedReceipt: true, noRepeatedModelRequest: true }
      }
      await click(button(s.page.locator('.app-navigation-rail'), /^(创作助手|Creative Assistant)$/u), 'open assistant')
      await click(s.page.locator('.creative-project-row').filter({ hasText: parent.value.title }), 'select parent')
      if (!await s.page.locator('.creative-context').isVisible()) await click(button(s.page, /^(项目上下文|Project context)$/u), 'open context')
      const links = s.page.getByRole('region', { name: /^(关联已有作品|Link existing work)$/u })
      if (!(await s.snapshot()).links.some(link => link.projectId === projectId && link.value.objectKind === 'animation' && link.value.objectId === animationId)) {
        await select(links, /^(选择已有作品|Choose existing work)$/u, animationId)
        await click(button(links, /^(关联到项目|Link to project)$/u), 'link editable independent animation')
      }
      await waitFor(async () => (await s.snapshot()).links.some(link => link.projectId === projectId && link.value.objectKind === 'animation' && link.value.objectId === animationId), 'animation link')
      await click(button(s.page.locator('.creative-context'), /^(关闭|Close)$/u), 'close context')
      await click(button(s.page, /^(新会话|New chat)$/u), 'new independent primary context')
      scenarios.configure({ animationId })
      const marker = 'CREATIVE_CASE3_AFTER ' + randomUUID()
      await s.page.getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }).fill(marker)
      await click(button(s.page.locator('.creative-composer'), /^(发送|Send)$/u), 'request visible modification through real runtime')
      const changed = await waitFor(async () => { const doc = await s.page.evaluate(id => window.videoTool.animation.get(id), animationId); return doc.revision > original.revision && doc }, 'native Agent changed formal animation', 90000)
      assert.deepEqual(changed.content.assets, original.content.assets); assert.deepEqual(changed.content.audio, original.content.audio); assert.equal(changed.content.source, original.content.source)
      assert.notDeepEqual(changed.content.layers, original.content.layers)
      report.title = changed.content.title
      return { marker, beforeRevision: original.revision, afterRevision: changed.revision, originalsPreserved: true, codePreserved: true, changedLayerIds: changed.content.layers.filter((layer, index) => JSON.stringify(layer) !== JSON.stringify(original.content.layers[index])).map(layer => layer.id) }
    })
    await openExactAnimation()
    const state = await s.snapshot(), canvas = state.tasks.find(task => task.projectId === projectId && task.value.taskKind === 'canvas'), chat = state.tasks.find(task => task.projectId === projectId && task.value.taskKind === 'chat')
    assert(canvas && chat, 'The requested project must own both native child task destinations.')
    const linkedBooks = state.links.filter(link => link.projectId === projectId && ['storyboard', 'storyboard_book'].includes(link.value.objectKind)).map(link => String(link.value.objectId))
    assert(linkedBooks.length, 'Use a Storyboard linked to the requested parent; never an unrelated old book.')
    let book, cell
    for (const bookId of linkedBooks) {
      const document = await read('getStoryboardBook', bookId)
      const candidate = document.cells.find(cell => document.columns.some(column => column.columnId === cell.columnId && ['video', 'motion'].includes(column.kind) && !column.deletedAt) && document.rows.some(row => row.rowId === cell.rowId && !row.deletedAt))
      if (candidate) { book = document.book; cell = candidate; break }
    }
    assert(book && cell, 'A linked project Storyboard must have a live video or motion cell.')
    report.storyboardSelection = { linkedBookIds: linkedBooks, bookId: book.bookId, cellId: cell.cellId, source: 'current project object links only' }
    for (const destination of [{ kind: 'canvas', id: canvas.value.workspaceItemId }, { kind: 'chat', id: chat.value.workspaceItemId }, { kind: 'storyboard', id: book.bookId, cellId: cell.cellId }]) {
      await step('adopt-real-original-into-' + destination.kind, async () => {
        const selection = await exactOutput(), render = selection.render, original = await probeOriginal(render.previewUrl)
        assert.equal(render.contentId, original.sha256 + '.mp4')
        const before = destination.kind === 'canvas' ? await read('getWorkflowForCanvasItem', destination.id) : destination.kind === 'chat' ? (await read('creative', { type: 'listImportedChatHistory', workspaceItemId: destination.id })).result : (await read('getStoryboardBook', destination.id)).cells.find(cell => cell.cellId === destination.cellId)
        if (destination.kind === 'storyboard') assert(before && ['empty', 'media', 'motion'].includes(before.value.kind), 'The selected target must be a compatible formal media cell.')
        const article = s.page.locator('.animation-outputs article').nth(selection.index)
        await click(button(article, /^(采用成果|Use output)$/u), 'open native adoption dialog')
        const dialog = s.page.getByRole('dialog', { name: /^(采用动画成果|Adopt animation result)$/u, exact: true })
        if (destination.kind !== 'canvas') await select(dialog, /^(目标类型|Destination type)$/u, destination.kind)
        await select(dialog, /^(选择目标|Choose destination)$/u, destination.id)
        if (destination.cellId) await select(dialog, /^(目标单元格|Destination cell)$/u, destination.cellId)
        await click(button(dialog, /^(采用到目标|Adopt into destination)$/u), 'adopt into ' + destination.kind)
        await dialog.getByRole('status').filter({ hasText: /已采用到所选目标|Adopted into the selected destination/u }).waitFor()
        await s.page.screenshot({ path: path.join(output, 'adopt-' + destination.kind + '.png') })
        await click(button(dialog, /^(完成|Done)$/u), 'close acknowledged adoption')
        const hostVerification = await verifyHost(destination, before, render, original)
        return { destination, animationId, renderId, sourceRevision: render.sourceRevision, contentId: render.contentId, entryId: render.entryId, outputSelection: { index: selection.index, renderIds: selection.ids }, original, hostVerification }
      })
    }
    report.status = 'Passed'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); await s.page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); throw error }
  finally { report.finishedAt = new Date().toISOString(); save() }
  return report
}

module.exports = { runCreativeHarnessAnimationHostsPackagedAcceptance }
