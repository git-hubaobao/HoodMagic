'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')

module.exports = async ({ window, config, openFiles, saveFiles, choices, emit, capture }) => {
  const evaluate = (fn, ...args) => window.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true)
  const api = (name, ...args) => evaluate((name, args) => window.videoTool[name](...args), name, args)
  const install = () => evaluate(async () => {
    const wait = async (predicate, label, timeout = 30000) => {
      const start = Date.now()
      for (;;) {
        const result = await predicate()
        if (result) return result
        if (Date.now() - start > timeout) throw new Error(`Timed out: ${label}\n${document.body.innerText.slice(0, 3500)}`)
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    }
    const visible = selector => [...document.querySelectorAll(selector)].find(element => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden')
    const button = (text, scope) => [...(scope ? document.querySelector(scope) || document.createElement('div') : document).querySelectorAll('button')].find(element => element.getClientRects().length && !element.disabled && (element.textContent.trim() === text || element.getAttribute('aria-label') === text))
    const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const click = async (text, scope) => { const element = await wait(() => button(text, scope), `button ${text}`); element.click(); await paint() }
    const set = async (selector, value, enter = false) => {
      const element = await wait(() => visible(selector), `field ${selector}`)
      if (element.disabled || element.readOnly) throw new Error(`The field is not editable: ${selector}`)
      element.focus()
      const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : element.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value)
      element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      await paint()
      if (enter) element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      element.blur(); await paint()
    }
    window.__hmAcceptance = { wait, visible, button, paint, click, set }
    await wait(() => window.videoTool && document.querySelectorAll('.nav-list button').length === 4 && !visible('.loading-pane[aria-busy="true"]'), 'real application loaded')
    return [...document.querySelectorAll('.nav-list button')].map(element => element.textContent.trim())
  })
  const click = (text, scope) => evaluate((text, scope) => window.__hmAcceptance.click(text, scope), text, scope)
  const set = (selector, value, enter = false) => evaluate((selector, value, enter) => window.__hmAcceptance.set(selector, value, enter), selector, value, enter)
  const ready = (selector) => evaluate(selector => window.__hmAcceptance.wait(() => window.__hmAcceptance.visible(selector), selector).then(() => true), selector)
  const layoutChecks = []
  const checkLayout = async (label, controls) => {
    const originalSize = window.getSize(), originalZoom = window.webContents.getZoomFactor()
    try {
      window.setSize(980, 640)
      for (const zoom of [1.25, 1.5]) {
        window.webContents.setZoomFactor(zoom)
        await evaluate(() => window.__hmAcceptance.paint())
        // Native resize / zoom notifications and container-query layout can land
        // after the first animation frame. Wait for stable geometry before scrolling.
        await evaluate(async () => {
          let last = '', stableSince = Date.now()
          await window.__hmAcceptance.wait(async () => {
            const next = JSON.stringify([innerWidth, innerHeight, document.querySelector('.settings-content')?.getBoundingClientRect().toJSON(), document.querySelector('.settings-retained-section:not([hidden])')?.getBoundingClientRect().toJSON()])
            if (next !== last) { last = next; stableSince = Date.now() }
            return Date.now() - stableSince >= 250
          }, 'settled native window and container geometry')
        })
        const dimensions = await evaluate(async controls => {
          const checks = []
          for (const control of controls) {
            const element = await window.__hmAcceptance.wait(() => window.__hmAcceptance.button(control.text, control.scope), `layout control ${control.text}`)
            element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
            await window.__hmAcceptance.paint()
            const rect = element.getBoundingClientRect()
            const x = Math.min(innerWidth - 1, rect.right - 1, Math.max(1, rect.left + rect.width / 2))
            const y = Math.min(innerHeight - 1, rect.bottom - 1, Math.max(1, rect.top + rect.height / 2))
            const hit = document.elementFromPoint(x, y)
            const ancestors = []; for (let parent = element.parentElement; parent; parent = parent.parentElement) ancestors.push({ name: parent.className, scrollTop: parent.scrollTop, height: parent.clientHeight, scrollHeight: parent.scrollHeight, overflow: getComputedStyle(parent).overflow, rect: parent.getBoundingClientRect().toJSON() })
            if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight || !hit || !element.contains(hit)) throw new Error(`Control is clipped or covered at minimum window: ${control.text} ${JSON.stringify({ rect: rect.toJSON(), viewport: [innerWidth, innerHeight], hit: hit?.outerHTML.slice(0, 500), ancestors })}`)
            checks.push(control.text)
          }
          return { width: innerWidth, height: innerHeight, checks }
        }, controls)
        layoutChecks.push({ label, zoom, ...dimensions })
        await capture(`${label}-minimum-${Math.round(zoom * 100)}`)
      }
    } catch (error) {
      await capture(`${label}-layout-failure`)
      throw error
    } finally { window.setSize(...originalSize); window.webContents.setZoomFactor(originalZoom); await evaluate(() => window.__hmAcceptance.paint()) }
  }
  const reload = async () => { await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.webContents.reload() }); await install() }
  await install()
  const settings = await api('getSettings')
  if (config.phase === 'C') {
    assert.equal(settings.interfaceLanguage, config.previousB.preferences.interfaceLanguage)
    assert.equal(settings.appearanceTheme, config.previousB.preferences.appearanceTheme)
  }
  if (settings.interfaceLanguage !== 'zh') { await api('patchUserPreferences', { operationId: crypto.randomUUID(), clientId: 'workbench-acceptance', sequence: 1, patch: { interfaceLanguage: 'zh' } }); await reload() }
  const nav = await install()
  assert.deepEqual(nav, ['工作区', '素材库', '模板库', '导演台'])
  emit('production navigation and all four owned Main APIs are ready')
  const readGraph = id => api('getPrimaryWorkflow', id)
  const showCanvas = async (id, title) => { await api('setActiveWorkspaceItem', id); await reload(); await ready('.canvas-workbench'); if (title) assert.ok((await evaluate(() => document.body.innerText)).includes(title)); await capture(`canvas-${config.phase.toLowerCase()}`) }
  const importProject = async (source, format, title) => {
    openFiles.push(source)
    await click('工程'); await click(format === 'folder' ? '选择工程文件夹' : '选择工程包', '.project-transfer-panel')
    await ready('.project-transfer-panel input')
    await set('.project-transfer-panel input', title)
    await click('创建独立画板', '.project-transfer-panel')
    await click('打开画板', '.project-transfer-panel')
    await ready('.canvas-workbench')
    const session = await api('getSessionState'), item = session.workspaceItems.find(item => item.kind === 'canvas' && item.title === title)
    assert.ok(item, 'The actual import was not published in the workspace')
    emit(`native ${format} imported through UI: ${item.id}`)
    return { item, workflow: await readGraph(item.id) }
  }
  const validateGraph = async (id, expectedCount = config.expected.nodeCount) => {
    const workflow = await readGraph(id)
    assert.ok(workflow.nodes.length >= expectedCount)
    assert.equal(workflow.edges.length, config.expected.edgeCount)
    assert.ok(workflow.nodes.every(node => !config.expected.sourceCanvas.nodes.some(old => old.id === node.id)))
    const text = workflow.nodes.find(node => node.type === 'text_generation')
    assert.equal(text.data.documentText, config.expected.body)
    const image = workflow.nodes.find(node => node.type === 'image_generation'), pinned = workflow.edges.find(edge => edge.binding?.mode === 'imported')
    assert.ok(image && pinned)
    assert.notEqual(image.importedSelection.snapshotId, pinned.binding.snapshotId, 'The older fixed output was replaced by the current image')
    assert.equal(workflow.groups[0].name, config.expected.sourceCanvas.groups[0].name)
    return workflow
  }
  const validateOutputs = async (id) => {
    const workflow = await readGraph(id), outputs = await api('listImportedCanvasResults', workflow.id)
    assert.ok(['text', 'image', 'video', 'audio'].every(kind => outputs.some(output => output.mediaKind === kind)))
    const facts = []
    for (const snapshot of outputs) for (const output of snapshot.outputs) {
      const preview = await api('previewImportedCanvasResult', workflow.id, { snapshotId: snapshot.id, outputId: output.id })
      assert.equal(preview.availability, 'available', `Missing original ${output.name}`)
      if (preview.text !== undefined) { assert.ok(preview.text.includes('Historical source text')); facts.push({ kind: 'text', length: preview.text.length }); continue }
      // Exercise the actual controlled original-export API for byte integrity.
      // Renderer previews use image/media elements; fetch is intentionally denied
      // by production connect-src and is not the application's playback path.
      const exported = path.join(config.output, `${config.phase}-original-${facts.length}${path.extname(output.name) || '.bin'}`)
      saveFiles.push(exported)
      assert.equal((await api('exportImportedCanvasResult', workflow.id, { snapshotId: snapshot.id, outputId: output.id })).cancelled, false)
      const bytes = fs.readFileSync(exported), sha256 = createHash('sha256').update(bytes).digest('hex')
      assert.equal(bytes.length, preview.sizeBytes, 'The exported original byte count changed')
      const fact = await evaluate(async (preview) => {
        if (preview.mediaKind === 'image') {
          const image = new Image(); image.src = preview.mediaUrl; await image.decode()
          return { kind: 'image', width: image.naturalWidth, height: image.naturalHeight }
        }
        const player = document.createElement(preview.mediaKind); player.controls = true; player.muted = true; player.preload = 'auto'; player.src = preview.mediaUrl
        player.style.cssText = 'position:fixed;right:8px;bottom:8px;max-width:240px;max-height:150px;z-index:99999'
        document.body.append(player)
        try {
          await window.__hmAcceptance.wait(() => { if (player.error) throw new Error(`Original playback failed: ${player.error.code} ${player.error.message}`); return player.readyState >= 2 }, 'original media decoded')
          await player.play()
          await window.__hmAcceptance.wait(() => player.currentTime > .15, 'original player advanced')
          player.pause()
          return { kind: preview.mediaKind, duration: player.duration, width: player.videoWidth || 0, height: player.videoHeight || 0 }
        } finally { player.pause(); player.removeAttribute('src'); player.load(); player.remove() }
      }, preview)
      facts.push({ ...fact, bytes: bytes.length, sha256 })
    }
    const known = new Set(config.expected.originals.map(file => file.sha256))
    assert.ok(facts.filter(fact => fact.kind !== 'text').some(fact => known.has(fact.sha256)))
    assert.ok(facts.some(fact => fact.kind === 'video' && Math.abs(fact.duration - 1) < .05 && fact.width === 320))
    assert.ok(facts.some(fact => fact.kind === 'audio' && Math.abs(fact.duration - 1) < .05))
    emit(`all ${facts.length} imported outputs read and decoded by the real renderer`)
    return facts
  }
  const exportProject = async (id, name, format = 'zip') => {
    const graph = await readGraph(id), request = { operationId: crypto.randomUUID(), workspaceItemId: id, expectedRevision: graph.revision, format }
    const inspection = await api('prepareCanvasProjectExport', request)
    assert.equal(inspection.offlineComplete, true)
    const destination = path.join(config.output, name)
    if (format === 'zip') saveFiles.push(destination); else openFiles.push(config.output)
    const result = await api('exportCanvasProject', request)
    assert.equal(result.cancelled, false)
    assert.ok(result.files >= 5)
    return { destination: format === 'zip' ? destination : path.join(config.output, `${inspection.title}.hoodproject`), inspection }
  }
  const summaryZero = async () => { const usage = (await api('queryGenerationHistory', { timezone: 'UTC', limit: 1 })).summary; assert.equal(usage.totalAttempts, 0, 'Import, local rendering or template actions manufactured model usage'); return usage }

  if (config.phase === 'A') {
    const source = await importProject(config.expected.folder, 'folder', '完整工程 A')
    await validateGraph(source.item.id); const media = await validateOutputs(source.item.id)
    await capture('imported-four-media-canvas')
    await click('导演台', '.nav-list'); await click('新建场景')
    await ready('.director-editor[data-phase="ready"]')
    const sceneId = await evaluate(() => document.querySelector('.director-editor').dataset.sceneId)
    await set('input[aria-label="场景名称"]', '真实应用导演场景', true)
    await click('方体', '.director-palette'); await set('input[aria-label="对象名称"]', '镜头前景', true)
    await set('input[aria-label="位置 · 米 X"]', '1.25', true); await click('保存', '.director-header-tools')
    await evaluate(id => window.__hmAcceptance.wait(async () => { const scene = await window.videoTool.getDirectorScene(id); return scene.content.title === '真实应用导演场景' && scene.content.objects.some(object => object.name === '镜头前景' && object.position[0] === 1.25) }, 'director edits reached Main'), sceneId)
    await click('添加位置关键帧 · 0')
    await set('input[aria-label="当前帧"]', '119', true)
    await set('input[aria-label="位置 · 米 X"]', '2.25', true)
    await set('input[aria-label="当前帧"]', '0', true)
    await click('机位', '.director-inspector-tabs')
    const targetId = await evaluate(() => [...document.querySelector('select[aria-label="持续跟随对象"]').options].find(option => option.textContent === '镜头前景').value)
    await set('select[aria-label="持续跟随对象"]', targetId)
    await click('画幅关键帧 16:9')
    await set('input[aria-label="当前帧"]', '119', true)
    await click('画幅关键帧 9:16')
    await set('input[aria-label="当前帧"]', '0', true)
    await click('保存', '.director-header-tools')
    await evaluate(id => window.__hmAcceptance.wait(async () => {
      const scene = await window.videoTool.getDirectorScene(id), target = scene.content.objects.find(object => object.name === '镜头前景')
      return target?.positionKeys?.some(key => key.frame === 119 && key.position[0] === 2.25) && scene.content.cameras.some(camera => camera.targetObjectId === target.id && camera.keyframes.some(key => key.frame === 119 && key.aspectRatio === 9 / 16))
    }, 'animated object, persistent look-at target and composition keyframes saved'), sceneId)
    await capture('director-real-main')
    const savedScene = await api('getDirectorScene', sceneId)
    await checkLayout('director', [{ text: '保存', scope: '.director-header-tools' }, { text: '导出当前帧' }, { text: '导出运镜视频' }])
    const request = { operationId: crypto.randomUUID(), sceneId, expectedRevision: savedScene.revision, shotId: savedScene.content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'video' }
    const started = await api('startDirectorExport', request)
    const job = await evaluate(async id => window.__hmAcceptance.wait(async () => { const job = await window.videoTool.getDirectorExport(id); if (['failed', 'cancelled', 'interrupted'].includes(job.state)) throw new Error(`Real Main render failed: ${JSON.stringify(job)}`); return job.state === 'completed' ? job : false }, 'real Main rendered 120 frames', 150000), started.id)
    assert.equal(job.frameCount, 120); assert.equal(job.completedFrames, 120); assert.equal(job.width, 1280); assert.equal(job.height, 720)
    saveFiles.push(path.join(config.output, 'A-director-120frames.mp4')); assert.equal((await api('exportDirectorOriginal', job.id)).cancelled, false)
    const graph = await readGraph(source.item.id)
    await api('attachDirectorExport', { operationId: crypto.randomUUID(), exportId: job.id, target: { kind: 'canvas', workspaceItemId: source.item.id, expectedGraphRevision: graph.revision } })
    const current = await readGraph(source.item.id)
    const metadata = { title: '可迁移导演模板', description: 'Actual application acceptance', tags: ['offline'], favorite: true, folderId: null }
    const templateOperation = crypto.randomUUID()
    await api('prepareCanvasTemplate', { operationId: templateOperation, workspaceItemId: source.item.id, expectedGraphRevision: current.revision, metadata, includeExamples: true })
    const template = await api('commitCanvasTemplateSave', templateOperation)
    const prepared = await api('prepareCanvasTemplateExport', { operationId: crypto.randomUUID(), templateId: template.id, version: template.version, format: 'zip' })
    const templatePath = path.join(config.output, 'A-template.hoodproject'); saveFiles.push(templatePath)
    assert.equal((await api('exportCanvasProject', { operationId: prepared.operationId, workspaceItemId: prepared.workspaceItemId, expectedRevision: prepared.graphRevision, format: 'zip' })).cancelled, false)
    const project = await exportProject(source.item.id, 'A-project.hoodproject')
    await click('模板库', '.nav-list'); await ready('.workbench-templates'); await capture('template-main-catalog')
    const usage = await summaryZero()
    return { sourceId: source.item.id, sceneId, job, template, project, templatePath, media, usage, layoutChecks }
  }

  if (config.phase === 'B') {
    const original = await importProject(config.previousA.project.destination, 'zip', '空白环境 B 的完整工程')
    let graph = await validateGraph(original.item.id, config.expected.nodeCount + 1)
    const media = await validateOutputs(original.item.id)
    const snapshots = await api('listImportedCanvasResults', graph.id), director = snapshots.find(snapshot => snapshot.directorExportId)
    assert.ok(director)
    assert.notEqual(director.directorExportId, config.previousA.job.id)
    const scene = await api('openDirectorExportScene', director.directorExportId)
    assert.notEqual(scene.id, config.previousA.sceneId)
    assert.equal(scene.content.title, '真实应用导演场景')
    const movingTarget = scene.content.objects.find(object => object.name === '镜头前景')
    assert.ok(movingTarget.positionKeys.some(key => key.frame === 119 && key.position[0] === 2.25))
    assert.ok(scene.content.cameras.some(camera => camera.targetObjectId === movingTarget.id && camera.keyframes.some(key => key.frame === 119 && key.aspectRatio === 9 / 16)), 'Portable scene must remap its bound object, not drop the target or composition track')
    openFiles.push(config.previousA.templatePath)
    const inspection = await api('inspectCanvasTemplateImport', { operationId: crypto.randomUUID(), format: 'zip', folderId: null, includeExamples: true })
    const template = await api('commitCanvasTemplateSave', inspection.operationId), instances = []
    for (const title of ['模板实例一', '模板实例二']) {
      const operationId = crypto.randomUUID()
      await api('prepareCanvasTemplateInstance', { operationId, templateId: template.id, version: template.version, title })
      instances.push(await api('publishCanvasProject', { operationId, title }))
    }
    assert.ok(instances[0].workflow.nodes.every(node => !instances[1].workflow.nodes.some(other => node.id === other.id)))
    const frozen = await api('getWorkbenchTemplate', template.id), edited = instances[0].workflow.nodes.find(node => node.type === 'text_generation')
    const instanceEdit = await api('applyCanvasCommand', { commandId: crypto.randomUUID(), workflowId: instances[0].workflow.id, expectedGraphRevision: instances[0].workflow.revision, operations: [{ type: 'replace_nodes', nodes: [{ ...edited, position: { x: edited.position.x + 73, y: edited.position.y + 29 }, data: { ...edited.data, documentText: 'Only instance one changes' } }] }] })
    assert.equal(instanceEdit.ok, true, 'Editing the first template instance must be accepted')
    assert.equal((await readGraph(instances[0].workspaceItemId)).nodes.find(node => node.id === edited.id).data.documentText, 'Only instance one changes')
    assert.deepEqual(await readGraph(instances[1].workspaceItemId), instances[1].workflow)
    assert.deepEqual(await api('getWorkbenchTemplate', template.id), frozen)
    await api('deleteWorkspaceItem', instances[0].workspaceItemId)
    assert.deepEqual(await readGraph(instances[1].workspaceItemId), instances[1].workflow)
    const chatIds = []
    for (const title of ['隔离音频 A', '隔离音频 B']) {
      const next = await api('createWorkspaceItem', { kind: 'chat', title })
      const chat = next.workspaceItems.find(item => item.kind === 'chat' && item.title === title); assert.ok(chat)
      chatIds.push(chat.id); await api('setChatGenerationMode', chat.id, 'audio')
      const draft = await api('getChatAudioDraft', chat.id)
      await api('saveChatAudioDraft', { operationId: crypto.randomUUID(), workspaceItemId: chat.id, expectedRevision: draft.revision, draft: { ...draft.draft, speech: { ...draft.draft.speech, prompt: `${title} 重启后保留的草稿` } } })
    }
    await api('setActiveWorkspaceItem', chatIds[0]); await reload(); await ready('.chat-audio-workspace'); await capture('chat-audio-real-owner')
    assert.ok((await evaluate(() => document.body.innerText)).includes('音频'))
    assert.equal((await api('getChatAudioDraft', chatIds[1])).draft.speech.prompt, '隔离音频 B 重启后保留的草稿')
    await showCanvas(original.item.id)
    graph = await readGraph(original.item.id)
    const node = graph.nodes.find(node => node.type === 'image_asset'), changed = { ...node, position: { x: node.position.x + 19, y: node.position.y + 23 } }
    const saved = await api('applyCanvasCommand', { commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: [changed] }] })
    assert.equal(saved.ok, true, 'The imported graph edit must be accepted')
    assert.deepEqual(saved.result.workflow.nodes.find(node => node.id === changed.id).position, changed.position)
    const project = await exportProject(original.item.id, 'B-reexport.hoodproject')
    await click('素材库', '.nav-list'); await ready('.workbench-library')
    const libraryImages = await evaluate(async () => {
      const cards = await window.__hmAcceptance.wait(() => {
        const cards = [...document.querySelectorAll('.library-card[data-content-kind="image"]')]
        return cards.length >= 3 ? cards : false
      }, 'imported image originals in the library')
      const names = []
      for (const card of cards) {
        card.scrollIntoView({ block: 'center', behavior: 'instant' })
        const image = card.querySelector('img')
        if (!image) throw new Error(`Imported image lacks a thumbnail: ${card.innerText}`)
        await image.decode()
        if (!image.naturalWidth || !image.naturalHeight || card.innerText.includes('原件缺失')) throw new Error(`Imported image incorrectly missing: ${card.innerText}`)
        names.push(card.querySelector('strong').textContent)
      }
      return names
    })
    assert.ok(libraryImages.some(name => name === 'Original A'))
    assert.ok(libraryImages.some(name => name === 'Original B'))
    await capture('library-real-originals')
    await checkLayout('library', [{ text: '导入原件', scope: '.workbench-library' }, { text: '新建文本', scope: '.workbench-library' }])
    await click('设置', '.topbar-actions'); await ready('.settings-modal')
    await click('任务', '.settings-nav'); await ready('.canonical-usage-results[aria-busy="false"]')
    assert.equal(await evaluate(() => document.querySelectorAll('.settings-retained-section:not([hidden]) .canonical-usage-record').length), 0)
    await click('用量', '.settings-nav'); await ready('.canonical-usage-scorecards[aria-busy="false"]')
    assert.deepEqual(await evaluate(() => [...document.querySelectorAll('.settings-retained-section:not([hidden]) .canonical-usage-scorecards strong')].map(element => element.textContent)), ['0', '0', '0', '0', '0'])
    await checkLayout('settings-usage', [{ text: '应用筛选', scope: '.settings-retained-section:not([hidden])' }, { text: '关闭', scope: '.settings-modal-header' }])
    await capture('settings-usage-real-main')
    await click('关闭', '.settings-modal-header')
    const usage = await summaryZero()
    const preferences = { appearanceTheme: 'light', interfaceLanguage: 'en' }
    const preferenceReceipt = await api('patchUserPreferences', { operationId: crypto.randomUUID(), clientId: 'acceptance-final-preferences', sequence: 1, patch: preferences })
    assert.deepEqual(preferenceReceipt.preferences, preferences)
    await reload()
    assert.deepEqual(await install(), ['Workspace', 'Assets', 'Templates', 'Director'])
    await capture('english-light-preferences')
    return { workspaceItemId: original.item.id, savedGraph: saved.result.workflow, secondInstance: instances[1], template, scene, sourceExportId: director.directorExportId, chatIds, project, media, usage, layoutChecks, libraryImages, preferences }
  }

  const previous = config.previousB
  assert.deepEqual(await readGraph(previous.workspaceItemId), previous.savedGraph)
  assert.deepEqual(await readGraph(previous.secondInstance.workspaceItemId), previous.secondInstance.workflow)
  assert.equal((await api('getChatAudioDraft', previous.chatIds[0])).draft.speech.prompt, '隔离音频 A 重启后保留的草稿')
  assert.equal((await api('getChatAudioDraft', previous.chatIds[1])).draft.speech.prompt, '隔离音频 B 重启后保留的草稿')
  const reopened = await api('openDirectorExportScene', previous.sourceExportId)
  assert.equal(reopened.id, previous.scene.id)
  const media = await validateOutputs(previous.workspaceItemId)
  await showCanvas(previous.workspaceItemId)
  await click('导演台', '.nav-list'); await evaluate(id => window.__hmAcceptance.wait(() => document.querySelector(`.director-scene-card[data-scene-id="${id}"]`), 'restarted scene card').then(card => card.querySelector('button').click()), reopened.id)
  await ready('.director-editor[data-phase="ready"]'); await capture('restarted-director-source')
  const project = await exportProject(previous.workspaceItemId, 'C-after-restart.hoodproject')
  // A bounded, measured real-renderer load case, not an unmeasured scalability claim.
  const workloadStart = Date.now()
  const created = await api('createWorkspaceItem', { kind: 'canvas', title: '负载核验 · 200 节点' })
  const loadCanvas = created.workspaceItems.find(item => item.kind === 'canvas' && item.title === '负载核验 · 200 节点')
  assert.ok(loadCanvas)
  const empty = await readGraph(loadCanvas.id)
  const sourceText = previous.savedGraph.nodes.find(node => node.type === 'text_generation')
  const longText = '这是离线负载核验的长文本。\n'.repeat(1000)
  const nodes = Array.from({ length: 200 }, (_, index) => ({ id: `load-text-${index}`, type: 'text_generation', position: { x: (index % 20) * 420, y: Math.floor(index / 20) * 420 }, data: { ...sourceText.data, label: `本地文字 ${index + 1}`, documentText: index === 0 ? longText : `独立节点 ${index + 1}` } }))
  const populated = await api('applyCanvasCommand', { commandId: crypto.randomUUID(), workflowId: empty.id, expectedGraphRevision: empty.revision, operations: [{ type: 'add_nodes', nodes }] })
  assert.equal(populated.ok, true)
  assert.ok(populated.result.workflow.nodes.length >= 200)
  const storedText = populated.result.workflow.nodes.find(node => node.data.documentText === longText)
  assert.ok(storedText, 'Long text must not be truncated')
  await api('setActiveWorkspaceItem', loadCanvas.id); await reload(); await ready('.canvas-workbench')
  const canvasReadyMs = Date.now() - workloadStart
  await capture('load-200-node-canvas')
  const sceneStart = Date.now()
  const large = await api('createDirectorScene', { operationId: crypto.randomUUID(), title: '负载核验 · 128 物体' })
  const objects = Array.from({ length: 128 }, (_, index) => ({ id: `load-object-${index}`, name: `粗模 ${index + 1}`, kind: 'box', position: [(index % 16) * 1.1 - 8, 0.5, Math.floor(index / 16) * 1.1 - 4], quaternion: [0, 0, 0, 1], scale: [0.8, 1, 0.8], color: '#72868b', visible: true, locked: false }))
  const largeSaved = await api('saveDirectorScene', { operationId: crypto.randomUUID(), sceneId: large.id, expectedRevision: large.revision, content: { ...large.content, objects } })
  assert.equal(largeSaved.content.objects.length, 128)
  await click('导演台', '.nav-list')
  // Navigating away from a scene may retain its selected editor; return to the catalog explicitly.
  if (await evaluate(() => Boolean(window.__hmAcceptance.button('返回场景列表')))) await click('返回场景列表')
  await evaluate(id => window.__hmAcceptance.wait(() => document.querySelector(`.director-scene-card[data-scene-id="${id}"]`), 'large scene card').then(card => card.querySelector('button').click()), large.id)
  await ready(`.director-editor[data-scene-id="${large.id}"][data-phase="ready"]`)
  await evaluate(() => window.__hmAcceptance.paint())
  const sceneReadyMs = Date.now() - sceneStart
  await capture('load-128-object-scene')
  const metrics = require('electron').app.getAppMetrics()
  const renderer = metrics.find(metric => metric.pid === window.webContents.getOSProcessId())
  assert.ok(renderer, 'The real renderer must have a resource sample')
  const workload = { canvasNodes: populated.result.workflow.nodes.length, longTextCharacters: longText.length, canvasReadyMs, sceneObjects: 128, sceneReadyMs, rendererMemoryKiB: renderer.memory, rendererCpu: renderer.cpu }
  const authority = await readGraph(loadCanvas.id)
  const recoveryDraft = { sessionId: 'acceptance-retained', draftRevision: 1, baseRevision: authority.revision, workflow: { ...authority, name: '明确保留的未保存副本' } }
  choices.push('继续编辑 / Stay')
  assert.deepEqual(await api('prepareCanvasLeave', recoveryDraft), { kind: 'stay' })
  choices.push('保留副本并离开 / Keep copy and leave')
  assert.deepEqual(await api('prepareCanvasLeave', recoveryDraft), { kind: 'recovery_saved' })
  const exportedDraft = { ...recoveryDraft, sessionId: 'acceptance-exported' }
  const recoveryFile = path.join(config.output, 'C-explicit-recovery.json')
  choices.push('导出副本并离开 / Export and leave'); saveFiles.push(recoveryFile)
  assert.deepEqual(await api('prepareCanvasLeave', exportedDraft), { kind: 'exported' })
  assert.deepEqual(JSON.parse(fs.readFileSync(recoveryFile, 'utf8')).checkpoint, exportedDraft)
  choices.push('放弃本次修改 / Discard edits')
  assert.deepEqual(await api('prepareCanvasLeave', exportedDraft), { kind: 'discarded' })
  const retained = await api('listCanvasRecovery', authority.id)
  assert.ok(retained.some(copy => copy.sessionId === recoveryDraft.sessionId))
  assert.ok(!retained.some(copy => copy.sessionId === exportedDraft.sessionId), 'Discard must affect only its own session')
  openFiles.push(recoveryFile)
  assert.equal(await api('importCanvasRecovery', authority.id), true)
  const restoredCopies = await api('listCanvasRecovery', authority.id)
  assert.ok(restoredCopies.some(copy => copy.sessionId.startsWith('import:') && copy.workflow.name === recoveryDraft.workflow.name))
  assert.deepEqual(await readGraph(loadCanvas.id), authority, 'Recovery decisions must not overwrite the saved Canvas')
  const recovery = { stay: true, kept: true, exported: true, discardedOnlyOwnSession: true, reimported: true, authorityUnchanged: true }
  const usage = await summaryZero()
  emit('fresh-profile import, template instance isolation, media playback and full-process restart all verified')
  return { reopenedSceneId: reopened.id, workspaceItemId: previous.workspaceItemId, media, project, usage, restartPreserved: true, preferencesRestartPreserved: true, workload, recovery }
}
