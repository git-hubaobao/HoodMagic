'use strict'
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { tracedNativePoint } = require('./native-click-diagnostics.cjs')
const { stableNativePoint } = require('./native-click-settle.cjs')

// Preserve earlier phases while rejecting any unexpected stage requests.
function assertPostDelta(check, baseline, current, expectedDelta, message) {
  check.deepEqual(current.slice(0, baseline.length), baseline, message + ' (prior request log changed)')
  check.equal(current.length - baseline.length, expectedDelta, message)
}

async function prepareTextMediaFixture(config) {
  const fixture = JSON.parse(fs.readFileSync(config.fixtureFile, 'utf8'))
  const texts = ['Synthetic generated paper bird.', 'Synthetic later paper bird candidate.']
  fixture.routes.push(...texts.map((content, index) => ({
    host: 'storyboard-text-fixture.invalid', method: 'POST', path: '/v1/chat/completions',
    requestIndex: index + 1, ...(index ? { delayMs: 4500 } : {}),
    json: { id: 'storyboard-text-' + (index + 1), object: 'chat.completion',
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 20, completion_tokens: 6, total_tokens: 26 } },
  })))
  fs.writeFileSync(config.fixtureFile, JSON.stringify(fixture))
  const sharp = createRequire(path.join(config.applicationRoot, 'package.json'))('sharp')
  const replacement = await sharp({ create: { width: 320, height: 240, channels: 3, background: '#5e9474' } }).png().toBuffer()
  const file = path.join(config.temporary, 'storyboard-replacement.png')
  fs.writeFileSync(file, replacement, { flag: 'wx' })
  return { texts, replacementFile: file, replacementSha256: crypto.createHash('sha256').update(replacement).digest('hex'),
    supplier: 'Run-local intercepted HTTP; no real supplier or material upload', nativeFileDialogKeys: 'Unrun' }
}

async function runTextMediaCases({ driver, config, report, wait, assert }) {
  const ev = driver.evaluate, check = assert, until = wait || driver.wait
  const suffix = crypto.randomUUID().slice(0, 8), panel = '.storyboard-cell-composer'
  const state = { cases: [], expectedBooks: {}, expectedCanvas: {}, coldPreferenceRequests: [] }
  const visible = selector => ev(selector => [...document.querySelectorAll(selector)].some(element => element.getClientRects().length), selector)
  const record = (id, ux, status, detail) => {
    const item = { id, ux, status, reason: typeof detail === 'string' ? detail : detail.reason, detail,
      evidenceClass: 'Actual isolated Electron App, native input, production Main/SQLite; synthetic local HTTP/media' }
    report.observations.push(item); state.cases.push(item)
  }
  const run = async (id, ux, action, ready = true) => {
    if (!ready) { record(id, ux, 'Blocked', 'Required independent fixture or prior candidate failed.'); return false }
    try { record(id, ux, 'Passed', await action()); return true } catch (error) {
      const detail = { reason: String(error?.stack || error) }
      try { detail.capture = await driver.capture(id + '-failed') } catch {}
      try {
        detail.dom = path.join(config.output, id + '-dom.json')
        fs.writeFileSync(detail.dom, JSON.stringify(await ev(() => ({ text: document.body.innerText, html: document.body.outerHTML })), null, 2))
      } catch {}
      record(id, ux, 'Failed', detail)
      if (config.failFast) throw error
      try { await driver.key('Escape'); await driver.key('Escape') } catch {}
      return false
    }
  }
  const click = async (selector, names) => {
    for (let attempt = 0; attempt < 15; attempt++) {
      const match = await until(() => ev((selector, names) => {
        const elements = [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length && !element.disabled)
        const index = elements.findIndex(element => !names || names.some(name => [element.getAttribute('aria-label'), element.textContent].some(value => value && value.trim() === name)))
        if (index < 0) return null
        const target = elements[index], rect = target.getBoundingClientRect()
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2, hit = document.elementFromPoint(x, y)
        if (x > 0 && y > 0 && x < innerWidth && y < innerHeight && (hit === target || target.contains(hit))) return { index, hit: true, point: { x, y } }
        let scroller = target.parentElement
        while (scroller && !(scroller.scrollHeight > scroller.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement
        if (!scroller) return { index, hit: false }
        const bounds = scroller.getBoundingClientRect(), point = { x: Math.min(innerWidth - 20, bounds.right - 24), y: Math.max(20, Math.min(innerHeight - 20, bounds.top + bounds.height / 2)) }
        return { index, hit: false, point, deltaY: y > bounds.bottom ? -450 : 450 }
      }, selector, names), 'Native text/media action ' + (names || [selector]).join('/'))
      // Use the point just hit-tested; a second scrollIntoView can move this popover.
      if (match.hit) {
        // Wait for wheel inertia and anchored popover geometry to settle before the sole click.
        const settled = await stableNativePoint(driver, selector, names)
        return tracedNativePoint(driver, report, selector, names, settled.point, crypto.randomUUID())
      }
      check(match.point, 'Native action has no scrollable hit route: ' + selector)
      await driver.input([{ type: 'mouseMove', ...match.point }, { type: 'mouseWheel', ...match.point, deltaX: 0, deltaY: match.deltaY, canScroll: true }])
      await driver.paint()
    }
    throw Error('Native action remained outside its scroll area: ' + selector)
  }
  const replace = async (selector, text) => { await click(selector); await driver.key('A', ['control']); await driver.paste(text) }
  const save = () => driver.key('S', ['control'])
  let setup
  const book = () => ev(id => window.videoTool.getStoryboardBook(id), setup.bookId)
  const cell = async target => (await book()).cells.find(value => value.cellId === target.cellId)
  const versions = target => ev(target => window.videoTool.listStoryboardCellVersions(target), target)
  const textBody = (scope = '.storyboard-table-main') => scope + ' [data-grid-address="' + setup.textTarget.cellId + '"] textarea'
  const mediaButton = (scope = '.storyboard-table-main') => scope + ' [data-grid-address="' + setup.mediaTarget.cellId + '"] .storyboard-media-cell'
  const prompt = panel + ' textarea[aria-label="单元格生成提示词"],' + panel + ' textarea[aria-label="Cell generation prompt"]'
  const graph = () => ev(id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
  const openMain = async () => {
    await driver.key('Escape'); await driver.key('Escape')
    if (!await visible('.storyboard-workspace,.storyboard-table-main')) await click('.nav-list button', ['分镜本', 'Storyboards'])
    if (await visible('.storyboard-table-main')) await click('.storyboard-table-main > .storyboard-header button', ['返回分镜列表', 'Back to storyboards'])
    const index = await until(() => ev(title => {
      const nodes = [...document.querySelectorAll('.storyboard-book-open')].filter(element => element.getClientRects().length)
      const index = nodes.findIndex(element => element.textContent.includes(title)); return index < 0 ? null : { index }
    }, setup.title), 'Text/media book catalogue entry')
    await driver.click('.storyboard-book-open', undefined, index.index)
    await until(() => visible(textBody()), 'Text/media main sheet')
  }
  const openCanvas = async () => {
    await driver.key('Escape'); await driver.key('Escape')
    if (!await driver.find('.workspace-item-select', [setup.canvas.title])) await click('.nav-list button', ['工作台', 'Workbench', 'Workspace'])
    await driver.click('.workspace-item-select', [setup.canvas.title])
    await until(() => visible('.react-flow__node[data-id="' + setup.nodeId + '"] .storyboard-source-node'), 'Same-book actual Canvas card')
    if (await driver.find('.react-flow__controls-fitview')) await driver.click('.react-flow__controls-fitview')
    await driver.delay(300)
  }
  const settledRun = async excluded => until(async () => {
    const values = await ev(target => window.videoTool.listStoryboardCellGenerations(target), setup.textTarget)
    const value = values.find(value => !excluded.includes(value.commandId))
    if (!value) return null
    if (['failed', 'cancelled', 'submission_unknown'].includes(value.state) || value.state === 'materialization_pending' && value.errorCode) throw Error('Text generation failed: ' + JSON.stringify(value))
    return value.state === 'succeeded' && value.versionIds.length ? value : null
  }, 'Native text task and managed candidate', 90000)
  const posts = () => fs.existsSync(config.requestLog) ? fs.readFileSync(config.requestLog, 'utf8').trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)).filter(item => item.method === 'POST') : []
  const initialPosts = posts()
  const ready = await run('text-media-public-isolated-fixture', [], async () => {
    check.equal(path.resolve(report.runtime.profile).toLowerCase(), path.resolve(config.profile).toLowerCase())
    const replacement = fs.readFileSync(path.join(config.temporary, 'storyboard-replacement.png')).toString('base64')
    setup = await ev(async (suffix, replacement) => {
      const api = window.videoTool, definitions = await api.listProviderInstallationDefinitions(), registryFingerprint = definitions.registryFingerprint
      const installation = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible',
        url: 'https://storyboard-text-fixture.invalid/v1', apiKey: 'test-provider-chain-synthetic-storyboard-text-only', displayName: 'Synthetic storyboard text ' + suffix })
      const templates = definitions.definitions.find(value => value.id === 'openai-compatible').manualTemplates.filter(value => value.mediaKind === 'text')
      const template = templates.find(value => /chat/i.test(value.id)) || templates[0]
      if (!template) throw Error('Explicit public text template missing')
      const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: installation.id, upstreamModel: 'Fixture/Future-Text-2026', templateId: template.id })
      const title = 'Text media audit ' + suffix
      let document = await api.createStoryboardBook({ commandId: 'text-media-book-' + suffix, title })
      const bookId = document.book.bookId, rowId = document.rows[0].rowId
      const visual = document.columns.find(value => value.kind === 'text' && value.binding.kind === 'prompt' && value.binding.role === 'visual')
      const image = document.columns.find(value => value.kind === 'image')
      if (!visual || !image) throw Error('Default text/image columns missing')
      const target = column => { const value = document.cells.find(value => value.rowId === rowId && value.columnId === column.columnId); return { bookId, rowId, columnId: column.columnId, cellId: value.cellId } }
      const textTarget = target(visual), mediaTarget = target(image), value = document.cells.find(value => value.cellId === textTarget.cellId)
      await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'text-media-fixture', bookId,
        guard: { cells: [{ cellId: value.cellId, expectedDraftRevision: value.draftRevision }] },
        operation: { kind: 'saveCellDraft', cellId: value.cellId, draft: { prompt: 'Saved independent instruction', modelConfigId: model.id,
          parameters: { maxTokens: 128 }, contextSelections: [], mediaSelections: [] } } })
      const canvasTitle = 'Text media Canvas ' + suffix
      await api.createWorkspaceItem({ kind: 'canvas', title: canvasTitle })
      const session = await api.getSessionState(), canvas = session.workspaceItems.find(value => value.title === canvasTitle)
      const initial = await api.getWorkflowForCanvasItem(canvas.id)
      const reference = await api.addStoryboardToCanvas({ commandId: 'text-media-source-' + suffix, bookId, workspaceItemId: canvas.id, expectedGraphRevision: initial.revision, createVideoNodes: false })
      const hostId = 'canvas:' + reference.workflowId + ':' + reference.nodeId
      for (const host of ['storyboard-main', hostId]) await api.saveStoryboardViewPreferences({ bookId, hostId: host, preferences: {
        columns: [{ columnId: image.columnId, width: 160, hidden: false }, { columnId: visual.columnId, width: host === 'storyboard-main' ? 460 : 180, hidden: false },
          ...document.columns.filter(value => ![image.columnId, visual.columnId].includes(value.columnId)).map(value => ({ columnId: value.columnId, width: 180, hidden: true }))],
        rowHeight: 'media', search: '', sort: 'manual' } })
      const upload = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Image', name: 'Storyboard replacement ' + suffix, fileName: 'storyboard-replacement.png',
        mimeType: 'image/png', bytes: Uint8Array.from(atob(replacement), character => character.charCodeAt(0)).buffer })
      if (!upload.asset) throw Error('Replacement fixture was not imported')
      await api.setActiveWorkspaceItem(canvas.id)
      return { title, bookId, textTarget, mediaTarget, modelId: model.id, templateId: template.id,
        canvas: { id: canvas.id, title: canvasTitle }, nodeId: reference.nodeId, hostId, asset: upload.asset }
    }, suffix, replacement)
    state.setup = setup; state.coldPreferenceRequests = ['storyboard-main', setup.hostId].map(hostId => ({ bookId: setup.bookId, hostId }))
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), driver.getWindowId())
    await until(() => visible('.nav-list'), 'Persisted text/media fixture reload')
    assertPostDelta(check, initialPosts, posts(), 0, 'Text/media fixture setup created a request')
    return { reason: 'Public Main created isolated same-book hosts and a manual text model with synthetic credentials; no generation or real provider call.', setup }
  })
  const firstReady = await run('text-native-candidate-adopt-and-second-edit', ['UX-05', 'UX-07', 'UX-08'], async () => {
    await openMain()
    const initialText = 'Handwritten before generation.', instruction = 'Generate a synthetic paper bird sentence.'
    await replace(textBody(), initialText); await save()
    await until(async () => (await cell(setup.textTarget)).value.text === initialText, 'Native handwritten body saved')
    await replace(prompt, instruction)
    await click(panel + ' button.primary-button', ['生成', 'Generate'])
    state.firstRun = await settledRun([])
    state.firstVersion = (await versions(setup.textTarget)).find(value => state.firstRun.versionIds.includes(value.versionId))
    check.equal(state.firstVersion.text, 'Synthetic generated paper bird.')
    check.deepEqual(state.firstRun.target, setup.textTarget)
    await click('[data-version-id="' + state.firstVersion.versionId + '"] p')
    const beforeAdopt = await cell(setup.textTarget)
    check.equal(beforeAdopt.value.text, initialText, 'Browsing a candidate auto-adopted it')
    check.equal(beforeAdopt.draft.prompt, instruction)
    await click('[data-version-id="' + state.firstVersion.versionId + '"] button', ['采用此版本', 'Adopt version'])
    await until(async () => (await cell(setup.textTarget)).value.text === state.firstVersion.text, 'Explicit text adoption saved')
    state.edited = state.firstVersion.text + ' Second manual edit.'
    await replace(textBody(), state.edited); await save()
    await until(async () => (await cell(setup.textTarget)).value.text === state.edited, 'Generated body accepts a second native edit')
    check.deepEqual((await versions(setup.textTarget)).find(value => value.versionId === state.firstVersion.versionId), state.firstVersion, 'Manual editing changed immutable generated history')
    check.equal((await cell(setup.textTarget)).draft.prompt, instruction)
    state.firstPrompt = instruction
    return { reason: 'Actual native Generate creates only a candidate; browsing leaves body unchanged, explicit adoption changes it, and the adopted text can be edited again while generated history and prompt stay intact.', capture: await driver.capture('text-native-adopt-second-edit'), runId: state.firstRun.runId }
  }, ready)
  await run('text-canvas-late-result-frozen-history', ['UX-07', 'UX-08', 'UX-25', 'UX-26', 'UX-35'], async () => {
    await openCanvas()
    const scope = '.react-flow__node[data-id="' + setup.nodeId + '"]', beforeGraph = await graph()
    await click(textBody(scope))
    check.equal(await ev(selector => document.querySelector(selector).value, textBody(scope)), state.edited, 'Same-book Canvas did not receive acknowledged adopted body')
    const secondPrompt = 'Second frozen paper bird instruction.'
    await replace(prompt, secondPrompt)
    await click(panel + ' button.primary-button', ['生成', 'Generate'])
    await until(async () => (await ev(target => window.videoTool.listStoryboardCellGenerations(target), setup.textTarget)).some(value => value.commandId !== state.firstRun.commandId), 'Second task accepted before editing current body')
    const lateBody = 'Typed while the synthetic response is delayed.'
    await replace(textBody(scope), lateBody); await save()
    await until(async () => (await cell(setup.textTarget)).value.text === lateBody, 'Current body acknowledged before delayed result')
    state.secondRun = await settledRun([state.firstRun.commandId])
    const current = await cell(setup.textTarget), allVersions = await versions(setup.textTarget)
    check.equal(current.value.text, lateBody, 'Late result overwrote current body')
    check.equal(current.draft.prompt, secondPrompt)
    check.deepEqual(allVersions.find(value => value.versionId === state.firstVersion.versionId), state.firstVersion, 'Late task changed original generated version')
    check.equal(allVersions.find(value => state.secondRun.versionIds.includes(value.versionId)).text, 'Synthetic later paper bird candidate.')
    const afterGraph = await graph(); check.deepEqual(afterGraph.nodes, beforeGraph.nodes); check.deepEqual(afterGraph.edges, beforeGraph.edges)
    await click(panel + ' button', ['准备再次生成', 'Prepare another generation'])
    await click(panel + ' header button', ['历史', 'History'])
    await click('[data-version-id="' + state.firstVersion.versionId + '"] button', ['查看此版本重试配方', 'Preview retry recipe'])
    await until(() => ev(instruction => [...document.querySelectorAll('.storyboard-dialog')].some(element => element.innerText.includes(instruction)), state.firstPrompt), 'Actual retry preview shows original frozen prompt')
    assertPostDelta(check, initialPosts, posts(), 2, 'Text generation, history browsing or recipe preview created an unexpected request count')
    await click('.storyboard-dialog button', ['取消', 'Cancel'])
    await openMain(); await click(textBody())
    check.equal(await ev(selector => document.querySelector(selector).value, textBody()), lateBody)
    state.edited = lateBody
    return { reason: 'Actual Canvas edits the same stable text cell; a delayed synthetic result remains a candidate, preserves newer body and frozen history, and native retry preview uses the original prompt. Node IDs, positions and edges remain exact.', capture: await driver.capture('text-canvas-late-result-main-sync'), secondRun: state.secondRun }
  }, firstReady)
  const imported = await run('media-native-main-import-managed-original', ['UX-13', 'UX-14', 'UX-25'], async () => {
    await openMain(); await click(mediaButton())
    const beforePosts = posts().length, windowId = driver.getWindowId(), token = crypto.randomUUID(), selectedFile = path.join(config.temporary, 'portrait.png')
    await driver.main((windowId, token, selectedFile) => {
      const audit = globalThis.__mediaInAppAudit, { dialog, BrowserWindow } = audit.electron
      if (audit.storyboardTextMediaPicker) throw Error('Another text/media picker is active')
      const original = dialog.showOpenDialog
      audit.storyboardTextMediaPicker = { original, token, consumed: 0 }
      dialog.showOpenDialog = function (...args) {
        const owner = args[0]?.webContents ? args[0] : BrowserWindow.getFocusedWindow(), state = audit.storyboardTextMediaPicker
        if (owner?.id !== windowId || state?.token !== token || state.consumed) return original.apply(dialog, args)
        state.consumed++
        return Promise.resolve({ canceled: false, filePaths: [selectedFile] })
      }
    }, windowId, token, selectedFile)
    try {
      await click(panel + ' button', ['导入本地素材', 'Import local media'])
      await until(() => driver.main(token => {
        const state = globalThis.__mediaInAppAudit.storyboardTextMediaPicker; return state?.token === token && state.consumed === 1
      }, token), 'Actual native import entry invoked this process picker')
      const saved = await until(async () => { const value = await cell(setup.mediaTarget); return value.value.kind === 'media' && value.value.slots.length === 1 ? value : null }, 'Main imports one controlled local media slot')
      state.importSlot = saved.value.slots[0]
      state.importVersion = (await versions(setup.mediaTarget)).find(value => value.versionId === state.importSlot.selectedVersionId)
      check.equal(state.importVersion.mediaSource.mediaKind, 'image')
      const decoded = await until(() => ev(() => { const image = document.querySelector('.storyboard-media-preview img'); return image?.complete && image.naturalWidth ? { width: image.naturalWidth, height: image.naturalHeight, src: image.currentSrc } : null }), 'Actual managed imported image decoded')
      check.equal(decoded.width, 768); check.equal(decoded.height, 1024); check(/^hoodmagic-/.test(decoded.src))
      check.equal(posts().length, beforePosts)
      return { reason: 'Native Import local media invoked a run-local Main file chooser response and production managed import; the adopted original decoded with exact fixture dimensions and did not generate.', picker: { windowId, token, file: selectedFile, nativeOsKeys: 'Unrun' }, slot: state.importSlot, decoded, capture: await driver.capture('media-native-main-imported-original') }
    } finally {
      await driver.main(token => { const audit = globalThis.__mediaInAppAudit, state = audit.storyboardTextMediaPicker; if (state?.token === token) { audit.electron.dialog.showOpenDialog = state.original; delete audit.storyboardTextMediaPicker } }, token)
    }
  }, ready)
  await run('media-canvas-library-replace-remove-stable-slot', ['UX-13', 'UX-25', 'UX-26'], async () => {
    await openCanvas()
    const scope = '.react-flow__node[data-id="' + setup.nodeId + '"]', beforeGraph = await graph(), beforePosts = posts().length
    await click(mediaButton(scope))
    const slotSelector = panel + ' select[aria-label="素材目标槽"],' + panel + ' select[aria-label="Media destination slot"]'
    await click(slotSelector); await driver.key('End'); await driver.key('Tab')
    await until(() => ev((selector, slotId) => document.querySelector(selector)?.value === slotId, slotSelector, state.importSlot.slotId), 'Native destination select chose existing stable slot')
    await click(panel + ' button', ['从素材库选择', 'Choose from library'])
    await until(() => ev(() => { const list = document.querySelector('.storyboard-reference-options'); return list && list.getAttribute('aria-busy') === 'false' }), 'Real local library picker loaded')
    const selected = await until(() => ev(name => {
      const elements = [...document.querySelectorAll('.storyboard-reference-options button')].filter(element => element.getClientRects().length)
      const index = elements.findIndex(element => element.querySelector('strong')?.textContent === name)
      return index >= 0 ? { index } : null
    }, setup.asset.name), 'Fresh replacement original appears in actual library')
    await driver.click('.storyboard-reference-options button', undefined, selected.index)
    const replaced = await until(async () => {
      const value = await cell(setup.mediaTarget), slots = value.value.slots || []
      return slots.length === 1 && slots[0].slotId === state.importSlot.slotId && slots[0].selectedVersionId !== state.importSlot.selectedVersionId ? value : null
    }, 'Native library replacement acknowledged in original slot')
    await until(async () => !await visible('.storyboard-reference-dialog'), 'Successful attachment closes its picker')
    const decoded = await until(() => ev(() => { const image = document.querySelector('.storyboard-media-preview img'); return image?.complete && image.naturalWidth === 320 ? { width: image.naturalWidth, height: image.naturalHeight, src: image.currentSrc } : null }), 'Actual replacement original decoded')
    check.equal(decoded.height, 240)
    check.deepEqual((await versions(setup.mediaTarget)).find(value => value.versionId === state.importVersion.versionId), state.importVersion, 'Replacing the selected version mutated original media history')
    state.replacementSlot = replaced.value.slots[0]
    await click(panel + ' button', ['移除素材 ' + state.importSlot.slotId, 'Remove material ' + state.importSlot.slotId])
    await save()
    await until(async () => (await cell(setup.mediaTarget)).value.slots.length === 0, 'Native removal clears only this cell reference')
    const retained = await versions(setup.mediaTarget)
    check(retained.some(value => value.versionId === state.importVersion.versionId)); check(retained.some(value => value.versionId === state.replacementSlot.selectedVersionId))
    const library = await ev(() => window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' }, limit: 60 }))
    check(library.items.some(value => value.entry.title === setup.asset.name), 'Reference removal deleted the library original')
    const afterGraph = await graph(); check.deepEqual(afterGraph.nodes, beforeGraph.nodes); check.deepEqual(afterGraph.edges, beforeGraph.edges)
    check.equal(posts().length, beforePosts)
    await openMain(); await click(mediaButton())
    check.equal((await cell(setup.mediaTarget)).value.slots.length, 0)
    return { reason: 'Native Canvas media picker replaces the exact existing slot and decodes the chosen original; native removal clears the cell reference while history/library originals and Canvas graph remain intact. Main sheet sees the same book immediately; no generation.', slotId: state.importSlot.slotId, decoded, capture: await driver.capture('media-canvas-replaced-removed-main-sync') }
  }, imported)
  await run('text-media-final-main-cold-expectation', [], async () => {
    await save(); state.expectedBooks[setup.bookId] = await book(); state.expectedCanvas[setup.canvas.id] = await graph()
    report.readbacks.push({ id: 'text-media-final', books: state.expectedBooks, canvases: state.expectedCanvas, requests: posts() })
    return { reason: 'Exact stable document, graph, immutable versions and synthetic requests retained for separate fresh-process cold verification.' }
  }, ready)
  return state
}
module.exports = { prepareTextMediaFixture, runTextMediaCases, assertPostDelta }
