'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { importedProjectFixture } = require('./fixtures.cjs')
const assert = (value, message) => { if (!value) throw Error(message) }

/** Actual input and public Main readback. Fixture setup never replaces UI entry actions. */
async function run(context) {
  const { config, driver, report, setup, check, observe, screenshot, activate, open, session, scoped,
    closeClean, counts, records, refresh, media } = context
  const { evaluate: ev, click, key, type, wait, delay } = driver
  const graph = () => ev(id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
  const saveEvidence = (name, value) => {
    fs.writeFileSync(path.join(config.output, `${name}.json`), JSON.stringify(value, null, 2))
    report.readbacks.push({ name, ...value })
  }
  const sourceEdit = async (scope, kind) => {
    const result = await open(scope, kind, 'preview', kind === 'image' && scope === 'chat' ? 2 : 0)
    await click('.media-preview__actions button', kind === 'image' ? ['编辑图片', 'Edit image'] : ['编辑视频', 'Edit video'])
    await wait(() => ev(kind => !!document.querySelector(kind === 'image' ? '.image-mask-editor' : '.video-advanced-editor'), kind),
      'source preview to embedded edit')
    return result
  }
  const maskState = () => ev(() => {
    const canvas = document.querySelector('.image-mask-editor__mask-canvas')
    const bytes = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    let colored = 0
    for (let i = 3; i < bytes.length; i += 4) if (bytes[i] > 0) colored++
    return { width: canvas.width, height: canvas.height, colored, pixels: canvas.toDataURL('image/png'),
      rect: canvas.getBoundingClientRect().toJSON(),
      transform: canvas.closest('.image-mask-editor__image-frame')?.getAttribute('style') }
  })
  const draw = async () => {
    await click('.image-mask-editor__tools button', ['涂抹', 'Paint'])
    await ev(() => {
      globalThis.__mediaMaskPointerEvents = []
      const canvas = document.querySelector('.image-mask-editor__mask-canvas')
      for (const name of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
        canvas.addEventListener(name, event => globalThis.__mediaMaskPointerEvents.push({
          type: name, trusted: event.isTrusted, pointerType: event.pointerType,
          buttons: event.buttons, clientX: event.clientX, clientY: event.clientY,
        }))
      }
    })
    const { rect } = await driver.find('.image-mask-editor__mask-canvas')
    const x = rect.x + rect.width * .3, y = rect.y + rect.height * .45
    const events = [{ type: 'mouseMove', x, y }, { type: 'mouseDown', button: 'left', clickCount: 1, x, y }]
    for (let i = 1; i <= 14; i++) events.push({ type: 'mouseMove', x: x + rect.width * .025 * i,
      y: y + rect.height * .005 * i, modifiers: ['leftButtonDown'] })
    events.push({ type: 'mouseUp', button: 'left', clickCount: 1, x: x + rect.width * .35, y: y + rect.height * .07 })
    await driver.input(events)
    await wait(async () => (await maskState()).colored > 0, 'native pointer stroke rendered nonempty mask')
    const pointerTrace = await ev(() => globalThis.__mediaMaskPointerEvents)
    assert(pointerTrace.some(e => e.type === 'pointerdown' && e.trusted) &&
      pointerTrace.some(e => e.type === 'pointermove' && e.trusted && e.buttons === 1) &&
      pointerTrace.some(e => e.type === 'pointerup' && e.trusted), 'Mask drawing lacks native trusted drag evidence')
    return pointerTrace
  }
  const changeParameter = async (labels, desired) => {
    await click('.image-mask-editor .media-composer button', labels)
    await wait(() => ev(() => !!document.querySelector('.select-menu-option')), 'shared parameter options')
    const geometry = await ev(() => {
      const panel = document.querySelector('.select-menu-popover').getBoundingClientRect()
      const boundary = document.querySelector('.media-workspace-dialog__body').getBoundingClientRect()
      return { panel: panel.toJSON(), boundary: boundary.toJSON() }
    })
    assert(geometry.panel.x >= geometry.boundary.x - 1 && geometry.panel.y >= geometry.boundary.y - 1 &&
      geometry.panel.right <= geometry.boundary.right + 1 && geometry.panel.bottom <= geometry.boundary.bottom + 1,
    'Parameter popup positioned outside media modal boundary')
    const chosen = await ev(desired => {
      const options = [...document.querySelectorAll('.select-menu-option')].filter(e => !e.disabled)
      return (options.find(e => e.dataset.value === desired && e.getAttribute('aria-selected') !== 'true') ||
        options.find(e => e.getAttribute('aria-selected') !== 'true'))?.dataset.value
    }, desired)
    assert(chosen, `No alternative legal parameter: ${labels.join('/')}`)
    await click(`.select-menu-option[data-value="${chosen}"]`)
    await key('Escape')
    assert(await ev(() => !!document.querySelector('.image-mask-editor')), 'Parameter Escape closed editor')
    return chosen
  }

  for (const scope of ['chat', 'canvas']) {
    await check(`${scope}-native-mask-save-synthetic-edit`, 'Native mask/undo/redo, legal parameters, latest Save/readback, synthetic edit result and owner', async () => {
      await closeClean()
      const opened = await sourceEdit(scope, 'image')
      const initial = await session(scope)
      const beforeCounters = counts()
      if (initial.draft?.modelConfigId !== setup.imageModel.id) {
        // Local Canvas assets intentionally do not inherit a generation model.
        // Select the supported editing model explicitly through the public UI.
        await click('.image-mask-editor .media-composer .select-menu-button', ['编辑模型', 'Editing model'])
        await wait(() => ev(() => !!document.querySelector('.select-menu-option')), 'explicit editing model options')
        await click(`.select-menu-option[data-value="${setup.imageModel.id}"]`)
        await key('Escape')
        assert(await ev(id => document.querySelector('.image-mask-editor .media-composer [aria-label="编辑模型"],.image-mask-editor .media-composer [aria-label="Editing model"]')?.dataset.value === id, setup.imageModel.id),
          'Explicit editing model selection was not retained in the composer')
      }
      const start = await maskState()
      assert(start.colored === 0, 'Distinct image source fixture must begin without a saved mask')
      const pointerTrace = await draw()
      const drawn = await maskState()
      // The fitted preview is a screen-sized raster, not the durable mask.
      // Read back the actual source-resolution export on either side of history.
      await click('.image-mask-editor__save')
      const beforeHistorySave = await wait(async () => {
        const read = await scoped(scope, 'readSession', initial.sessionId)
        return read.draft?.mask && read.draftRevision > initial.draftRevision ? read : null
      }, 'Main persisted original stroke before history verification')
      await click('.image-mask-editor__tools button', ['撤销', 'Undo'])
      const undone = await maskState()
      assert(undone.colored === 0, 'Native Undo did not clear the one stroke')
      await click('.image-mask-editor__tools button', ['重做', 'Redo'])
      const redone = await maskState()
      assert(redone.colored > 0 &&
        Math.abs(redone.rect.width / redone.rect.height - drawn.rect.width / drawn.rect.height) < .002,
      'Native Redo did not restore a visible mask with the unchanged source aspect ratio')
      await click('.image-mask-editor__save')
      const afterHistorySave = await wait(async () => {
        const read = await scoped(scope, 'readSession', initial.sessionId)
        return read.draft?.mask && read.draftRevision > beforeHistorySave.draftRevision ? read : null
      }, 'Main persisted redone stroke at source resolution')
      saveEvidence(`${scope}-native-mask-history`, { start, drawn, undone, redone, pointerTrace,
        beforeHistorySave, afterHistorySave,
        previewRasterIdentical: redone.pixels === drawn.pixels })
      assert(afterHistorySave.draft.mask.base64 === beforeHistorySave.draft.mask.base64,
      'Native Redo did not restore identical persisted source-resolution mask bytes')
      const size = await changeParameter(['图片尺寸', 'Image size'], '1024x1536')
      const quality = await changeParameter(['图片质量', 'Image quality'], 'high')
      const prompt = `native-mask-${scope}-latest-Z!`
      await click('.image-mask-editor textarea'); await key('A', ['control']); await type(prompt)
      await screenshot(`${scope}-native-mask-before-save`)
      assert(counts().generation === beforeCounters.generation, 'Drawing/changing parameters generated a task')
      assert((await graph()).nodes.length === opened.graphBefore.nodes.length, 'Open/edit/drawing created a Canvas node')
      await click('.image-mask-editor__save')
      const saved = await wait(async () => {
        const read = await scoped(scope, 'readSession', initial.sessionId)
        return read.draft?.prompt === prompt && read.draft?.mask && read.draftRevision > initial.draftRevision ? read : null
      }, 'Main persisted current image mask/parameters/prompt')
      assert(saved.draft.size === size && saved.draft.quality === quality, 'Save omitted latest legal parameters')
      assert(saved.draft.mask.mimeType === 'image/png' && saved.draft.mask.base64.length > 100, 'Save omitted drawn mask')
      const maskBytes = Buffer.from(saved.draft.mask.base64, 'base64')
      assert(maskBytes.subarray(1, 4).toString() === 'PNG', 'Saved mask is not a PNG')
      const maskFacts = { width: maskBytes.readUInt32BE(16), height: maskBytes.readUInt32BE(20), bytes: maskBytes.length }
      assert(maskFacts.width === saved.width && maskFacts.height === saved.height, 'Saved mask dimensions do not match fixed source')
      assert((await graph()).nodes.length === opened.graphBefore.nodes.length, 'Save draft created a Canvas derived node')
      await closeClean()
      await sourceEdit(scope, 'image')
      const restored = await session(scope)
      const read = await scoped(scope, 'readSession', restored.sessionId)
      assert(read.draft.mask.base64 === saved.draft.mask.base64 && read.draft.prompt === prompt,
        'Reopened source journal did not restore identical draft')
      assert((await maskState()).colored > 0, 'Reopened UI lost saved mask')
      const beforeGenerate = counts(), graphBeforeGenerate = await graph()
      await click('.image-mask-editor__generate')
      let submission
      await wait(async () => {
        try {
          const current = await scoped(scope, 'readSession', restored.sessionId)
          submission = current.submission
          if (submission?.status === 'failed') throw Error(`Editor submit failed: ${submission.error}`)
          return submission?.status === 'accepted' && submission.taskId ? true : null
        } catch (error) {
          if (!/session|closed|unavailable/i.test(error.message)) throw error
          const observed = await session(scope)
          submission = observed.submission
          return submission?.status === 'accepted' && submission.taskId ? true : null
        }
      }, 'explicit image generation accepted', 60000)
      let result, owner
      if (scope === 'chat') {
        result = await wait(async () => {
          const task = (await ev(() => window.videoTool.listImageTasks())).find(t => t.id === submission.taskId)
          if (task?.status === 'failed') throw Error(`Synthetic Chat edit failed: ${JSON.stringify(task.error)}`)
          return task?.status === 'succeeded' ? task : null
        }, 'synthetic Chat image edit succeeded', 60000)
        const artifacts = await ev(id => window.videoTool.listImageArtifacts({ taskId: id }), result.id)
        assert(artifacts.length > 0, 'Chat accepted edit has no materialized artifact')
        const state = await ev(() => window.videoTool.getSessionState())
        const chat = state.workspaceItems.find(x => x.id === setup.chat.id)
        // Both legacy image tasks and V2 origin keep the original Chat identity.
        owner = result.request?.origin || result.origin || result.owner || { conversationId: result.conversationId }
        assert(JSON.stringify(owner).includes(setup.chat.id) || JSON.stringify(chat).includes(result.id),
          'Synthetic image edit result was not persisted to original Chat')
        assert((await graph()).nodes.length === graphBeforeGenerate.nodes.length, 'Chat edit mutated Canvas graph')
        result = { task: result, artifacts, chat }
      } else {
        assert(submission.workflowId === setup.workflowId, 'Canvas receipt changed workflow owner')
        const after = await graph()
        const added = after.nodes.filter(n => !graphBeforeGenerate.nodes.some(old => old.id === n.id))
        assert(added.length === 1 && added[0].id === submission.nodeId, 'Explicit Generate did not create exactly one receipt target')
        result = await wait(async () => {
          const view = await ev(request => window.videoTool.getImageGenerationNodeView(request),
            { workflowId: submission.workflowId, nodeId: submission.nodeId })
          const run = view.runs.find(r => r.id === submission.runId)
          if (run?.status === 'failed') throw Error(`Synthetic Canvas edit failed: ${JSON.stringify(run.error)}`)
          return run?.status === 'succeeded' && view.artifacts.length ? { run, view, graph: after } : null
        }, 'synthetic Canvas image edit succeeded', 60000)
        owner = result.run.owner
        assert(owner?.kind === 'canvas' && owner.workspaceItemId === setup.canvas.id && owner.nodeId === submission.nodeId,
          'Canvas run is not owned by original Canvas/target')
      }
      const requests = records().slice(beforeGenerate.requests)
      assert(counts().generation === beforeGenerate.generation + 1, 'Generate dispatched multiple provider POSTs')
      assert(requests.some(r => r.method === 'POST' && r.path === '/v1/images/edits'), 'Masked generation did not use simulated image edit adapter')
      assert(counts().uploads === beforeGenerate.uploads, 'Image editing unexpectedly uploaded to object storage')
      saveEvidence(`${scope}-native-mask-edit-readback`, { source: initial.source, pointerTrace, maskFacts,
        drawn, saved, restored: read, submission, owner, result, requests })
      report.syntheticEdits ??= {}
      report.syntheticEdits[scope] = { submission, source: initial.source, owner }
      await screenshot(`${scope}-native-mask-generation-accepted`)
      await closeClean()
      await activate(scope)
      const projection = await wait(() => ev((scope, identity) => {
        const element = document.querySelector(scope === 'chat'
          ? `.image-task-card li[data-artifact-id="${identity}"]`
          : `.react-flow__node[data-id="${identity}"]`)
        const image = element?.querySelector('img')
        return image?.complete && image.naturalWidth > 0
          ? { identity, source: image.currentSrc, width: image.naturalWidth, height: image.naturalHeight,
            element: element.outerHTML.slice(0, 1600) } : null
      }, scope, scope === 'chat' ? result.artifacts[0].id : submission.nodeId), 'generated result projected to original UI', 30000)
      saveEvidence(`${scope}-native-mask-result-projection`, { submission, owner, projection })
      await screenshot(`${scope}-native-mask-result-origin`)
      return { source: initial.source, submission, owner, requestCount: requests.length,
        readback: `${scope}-native-mask-edit-readback.json` }
    })
    await closeClean().catch(() => {})
  }

  await check('canvas-native-generation-history', 'Actual native result version history preview/edit retains pinned run/artifact and parent Escape', async () => {
    await closeClean()
    await activate('canvas')
    const receipt = report.syntheticEdits?.canvas?.submission
    assert(receipt?.nodeId && receipt?.runId, 'Prerequisite Canvas simulated image edit did not complete')
    const node = `.react-flow__node[data-id="${receipt.nodeId}"]`
    await click(`${node} [data-generation-versions-trigger]`)
    await wait(() => ev(() => !!document.querySelector('[data-generation-versions-dialog]')), 'native generation version history')
    const artifactId = await ev(() => document.querySelector('[data-generation-version-card="image"]')?.dataset.artifactId)
    assert(artifactId, 'Native Canvas history lacks the generated image artifact')
    await click('[data-generation-versions-dialog] [data-media-viewer-trigger="image"]')
    await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog .media-preview')), 'native history preview Host')
    const current = await session('canvas')
    assert(current.source.kind === 'generation_artifact' && current.source.runId === receipt.runId &&
      current.source.artifactId === artifactId, 'Native version history did not pin clicked run/artifact')
    await screenshot('canvas-native-generation-history-preview')
    await click('.media-preview__actions button', ['编辑图片', 'Edit image'])
    await wait(() => ev(() => !!document.querySelector('.image-mask-editor')), 'native history preview-to-edit')
    assert((await session('canvas')).sessionId === current.sessionId, 'Native history forked preview/edit session')
    await screenshot('canvas-native-generation-history-edit')
    await closeClean()
    assert(await ev(() => !!document.querySelector('[data-generation-versions-dialog]')), 'Closing media dismissed the history parent')
    await key('Escape')
    await wait(() => ev(() => !document.querySelector('[data-generation-versions-dialog]')), 'second Escape dismisses native history')
    saveEvidence('canvas-native-history-readback', { source: current.source, artifactId, receipt, sessionId: current.sessionId })
    return { source: current.source, parentEscape: 'two distinct layers' }
  })
  await closeClean().catch(() => {})

  for (const scope of ['chat', 'canvas']) {
    await check(`${scope}-dirty-navigation-main-close`, 'Native background switch attempts, Back/Keep editing, actual main-window close request preserve unsaved text', async () => {
      await closeClean()
      await sourceEdit(scope, 'image')
      const text = `unsaved-${scope}-close-barrier`
      await click('.image-mask-editor textarea'); await key('A', ['control']); await type(text)
      const current = await session(scope), windowsBefore = await driver.windows()
      const other = scope === 'chat' ? 'canvas' : 'chat'
      const switchTarget = await ev(async id => {
        const state = await window.videoTool.getSessionState(), title = state.workspaceItems.find(x => x.id === id).title
        const button = [...document.querySelectorAll('.workspace-item-select')].find(e => e.getAttribute('aria-label') === title || e.textContent.trim() === title)
        const rect = button?.getBoundingClientRect()
        if (!rect) throw Error('Other project switch button absent')
        const p = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
        return { ...p, title, hit: document.elementFromPoint(p.x, p.y)?.outerHTML.slice(0, 400),
          inert: !!button.closest('[inert]') }
      }, setup[other].id)
      // Intentionally click the requested background coordinates. The modal
      // should intercept this real click; driver.click rejects occluded actions.
      await driver.point(switchTarget.x, switchTarget.y)
      await delay(150)
      const protectedState = await ev(() => window.videoTool.getSessionState())
      assert(protectedState.activeWorkspaceItem?.id === setup[scope].id, 'Dirty background click switched project')
      assert(await ev(text => document.querySelector('.image-mask-editor textarea')?.value === text, text), 'Background switch lost prompt')
      await click('.media-window__edit-toolbar button', ['返回预览', 'Back to preview'])
      await wait(() => ev(() => !!document.querySelector('[role="alertdialog"]')), 'dirty Back decision')
      await screenshot(`${scope}-dirty-back-decision`)
      await click('[role="alertdialog"] button', ['继续编辑', 'Keep editing'])
      await driver.main(id => {
        const window = globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id)
        globalThis.__mediaInAppAudit.closeRequests ??= []
        globalThis.__mediaInAppAudit.closeRequests.push({ id, at: Date.now(), method: 'BrowserWindow.close' })
        window.close()
      }, report.runtime.windowId)
      await wait(() => ev(() => !!document.querySelector('[role="alertdialog"]')), 'Main native close barrier decision', 20000)
      await screenshot(`${scope}-main-close-dirty-decision`)
      assert((await driver.windows()).some(w => w.id === report.runtime.windowId), 'Main window closed with unsaved prompt')
      await click('[role="alertdialog"] button', ['继续编辑', 'Keep editing'])
      await wait(() => ev(() => !document.querySelector('[role="alertdialog"]')), 'Keep editing dismissed decision')
      assert(await ev(text => document.querySelector('.image-mask-editor textarea')?.value === text, text), 'Keep editing after Main close lost unsaved prompt')
      assert((await session(scope)).sessionId === current.sessionId, 'Close barrier replaced media session')
      await screenshot(`${scope}-main-close-kept-editing`)
      await closeClean()
      await activate(other)
      const switched = await ev(() => window.videoTool.getSessionState())
      assert(switched.activeWorkspaceItem?.id === setup[other].id, 'Project remained locked after explicit discard/close')
      saveEvidence(`${scope}-dirty-close-readback`, { text, switchTarget,
        protectedActive: protectedState.activeWorkspaceItem?.id, switchedActive: switched.activeWorkspaceItem?.id,
        windowsBefore, windowsAfter: await driver.windows(), sessionId: current.sessionId,
        method: 'Native sendInputEvent clicks; Electron Main BrowserWindow.close, not Windows Alt+F4' })
      return { switchTarget, closeMethod: 'BrowserWindow.close', sameSession: current.sessionId }
    })
    await closeClean().catch(() => {})
  }

  await importedAndHistory({ ...context, sourceEdit, saveEvidence })
}

async function importedAndHistory(context) {
  const { config, driver, report, setup, media, check, observe, screenshot, activate, session, closeClean, counts, saveEvidence } = context
  const { evaluate: ev, click, key, type, wait } = driver
  const callers = [
    'apps/video-tool/src/renderer/src/api.ts',
    'apps/video-tool/src/renderer/src/features/mediaWorkspace/MediaWorkspaceCoordinator.ts',
    'apps/video-tool/src/renderer/src/components/workflow/CanvasMediaViewerPreview.tsx',
    'apps/video-tool/src/renderer/src/components/workflow/CanvasGenerationVersionsDialog.tsx',
    'apps/video-tool/src/renderer/src/features/projects/ImportedResultControls.tsx',
    'apps/video-tool/src/renderer/src/features/projects/ImportedResultWorkflowNode.tsx',
    'apps/video-tool/src/renderer/src/features/canvasMediaWindow/canvasMediaWindowEntries.ts',
    'apps/video-tool/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx',
  ]
  const audit = callers.map(file => ({ file, exists: fs.existsSync(path.join(config.root, file)),
    lines: fs.existsSync(path.join(config.root, file)) ? fs.readFileSync(path.join(config.root, file), 'utf8').split(/\r?\n/)
      .flatMap((text, i) => /openCanvasMediaWindow|getVideoToolApi|CanvasMediaViewerPreview|imported_result|mediaWorkspace|importedSelection/.test(text)
        ? [{ line: i + 1, text }] : []) : [] }))
  saveEvidence('history-import-source-callers', { callers: audit,
    chain: 'ImportedOriginalView / CanvasGenerationVersionsDialog → CanvasMediaViewerPreview → CanvasMediaWindowEntryContext → wrapped getVideoToolApi → shared Host' })
  observe('history-import-source-callers', audit.every(x => x.exists) ? 'Passed' : 'Failed',
    'Current source caller map recorded separately from actual runtime checks', { file: 'history-import-source-callers.json' })
  await check('actual-project-imported-history-media', 'Actual project import UI and material/history previews pin exact imported identities without editing or generation', async () => {
    await closeClean()
    await activate('canvas')
    const expected = importedProjectFixture(config, media)
    const before = counts()
    // Simulates only the native file picker selection in this test-owned process.
    // Import validation, publish, managed originals and UI mounting remain production.
    await driver.main(folder => {
      const audit = globalThis.__mediaInAppAudit, dialog = audit.electron.dialog
      audit.originalOpenDialog = dialog.showOpenDialog
      audit.pickerSelections ??= []
      dialog.showOpenDialog = async () => {
        audit.pickerSelections.push({ path: folder, kind: 'test-owned folder choice' })
        return { canceled: false, filePaths: [folder] }
      }
    }, expected.folder)
    try {
      await click('button', ['工程', 'Projects'])
      await click('.project-command-menu button', ['打开画板工程', 'Open Canvas project'])
      await click('.project-transfer-options summary', ['更多', 'More'])
      await click('.project-transfer-panel button', ['选择工程文件夹', 'Choose project folder'])
      await wait(() => ev(() => !!document.querySelector('.project-transfer-panel input')), 'actual project inspection')
      await click('.project-transfer-panel input'); await key('A', ['control']); await type('Media in-app imported history')
      await click('.project-transfer-panel button', ['打开', 'Open', '导入新画板', 'Import new Canvas', '创建独立画板'])
      const publication = await wait(async () => {
        const current = await ev(() => window.videoTool.getSessionState())
        const imported = current.workspaceItems.find(item => item.title === 'Media in-app imported history')
        if (imported && current.activeWorkspaceItem?.id === imported.id &&
          await ev(() => !document.querySelector('.project-transfer-panel'))) return 'navigated'
        return await driver.find('.project-transfer-panel button', ['打开画板', 'Open Canvas']) ? 'published' : null
      }, 'actual import published or automatically navigated', 60000)
      if (publication === 'published') await click('.project-transfer-panel button', ['打开画板', 'Open Canvas'])
      await wait(() => ev(() => !document.querySelector('.project-transfer-panel') && !!document.querySelector('.canvas-workbench')), 'imported canvas visible')
    } finally {
      await driver.main(() => {
        const audit = globalThis.__mediaInAppAudit
        if (audit.originalOpenDialog) audit.electron.dialog.showOpenDialog = audit.originalOpenDialog
      })
    }
    const state = await ev(() => window.videoTool.getSessionState())
    const imported = state.workspaceItems.find(x => x.title === 'Media in-app imported history')
    assert(imported, 'Native import chain did not create isolated Canvas')
    const workflow = await ev(id => window.videoTool.getWorkflowForCanvasItem(id), imported.id)
    const snapshots = await ev(id => window.videoTool.listImportedCanvasResults(id), workflow.id)
    const runtimePaths = []
    if (await driver.find('button', ['适应画布', 'Fit Canvas'])) await click('button', ['适应画布', 'Fit Canvas'])
    for (const kind of ['image', 'video']) {
      for (const entry of ['node', 'history']) {
        const node = workflow.nodes.find(n => n.type === 'imported_result' && n.data.mediaKind === kind)
        const selector = `.react-flow__node[data-id="${node.id}"]`
        if (entry === 'history') {
          await click(`${selector} .imported-history-trigger`)
          await wait(() => ev(() => !!document.querySelector('.imported-original')), 'history original body')
          await click(`.imported-original [data-media-viewer-trigger="${kind}"]`)
        } else await click(`${selector} [data-media-viewer-trigger="${kind}"]`)
        await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog .media-preview')), 'imported preview mounted Host')
        await wait(() => ev(() => {
          const media = document.querySelector('.media-workspace-dialog .media-preview img,.media-workspace-dialog .media-preview video')
          return media && (media.tagName === 'VIDEO' ? media.readyState >= 2 && media.videoWidth > 0 : media.complete && media.naturalWidth > 0)
        }), 'imported controlled original decoded')
        const current = await session('canvas')
        assert(current.workspaceItemId === imported.id && current.source.kind === 'imported_result' &&
          current.source.snapshotId === node.data.reference.snapshotId && current.source.outputId === node.data.reference.outputId,
        'Historical original source identity differs from selected output')
        assert((await driver.windows()).length === 1, 'Imported history created independent media window')
        await screenshot(`imported-${kind}-${entry}-preview`)
        assert(await ev(() => ![...document.querySelectorAll('.media-preview__actions button')]
          .some(button => /编辑图片|编辑视频|Edit image|Edit video/.test(button.textContent))),
        'Imported material preview unexpectedly exposed editing')
        await closeClean()
        if (entry === 'history') {
          assert(await ev(() => !!document.querySelector('.project-transfer-panel')), 'Media close lost history parent')
          await key('Escape')
          await wait(() => ev(() => !document.querySelector('.project-transfer-panel')), 'history Escape after media')
        }
        runtimePaths.push({ kind, entry, source: current.source, sessionId: current.sessionId })
      }
    }
    const after = await ev(id => window.videoTool.getWorkflowForCanvasItem(id), imported.id)
    assert(after.nodes.length === workflow.nodes.length, 'Imported preview/cancel created derived nodes')
    assert(counts().generation === before.generation && counts().uploads === before.uploads, 'Import/history invoked supplier')
    saveEvidence('actual-imported-history-readback', { expected, imported, workflow, snapshots, after, runtimePaths,
      nativeDialog: 'Simulated folder choice only; production import/publish/UI and media Host are executed' })
    await activate('canvas')
    return { workspaceItemId: imported.id, runtimePaths, readback: 'actual-imported-history-readback.json' }
  })
  await closeClean().catch(() => {})
}

module.exports = { run }
