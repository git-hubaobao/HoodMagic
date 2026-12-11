'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const modal = '.media-workspace-dialog'
const input = `${modal} .video-annotation-session-input__body`
const saveButton = `${modal} [data-video-editor-save]`
const assert = (value, message) => { if (!value) throw Error(message) }
const requiredObservations = ['chat', 'canvas'].flatMap(scope => [
  `${scope}-save-failure-main-injected`,
  `${scope}-save-failure-handler-restored`,
  `${scope}-save-failure-retry-readback`,
])

/**
 * Serialized into the test-owned Electron Main by driver.main.
 * One matching IPC invocation fails before its production handler runs.
 * Other callers retain the exact production handler, including its trust checks.
 * The private handler map is deliberately capability-checked rather than assumed.
 */
function installMainFault(options) {
  const audit = globalThis.__mediaInAppAudit
  const { app, BrowserWindow, ipcMain } = audit?.electron || {}
  const path = process.getBuiltinModule('path')
  const samePath = (a, b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
  if (!app || !samePath(app.getPath('userData'), options.profile) ||
    !samePath(process.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE, options.fixtureFile) ||
    !process.argv.includes('--provider-chain-test')) {
    throw Error('MEDIA_AUDIT_BLOCKED: requires the run-owned isolated Main and synthetic transport')
  }
  if (!['chat', 'canvas'].includes(options.scope) || !options.sessionId || !options.token) {
    throw Error('MEDIA_AUDIT_BLOCKED: invalid fault scope/session')
  }
  if (!(ipcMain._invokeHandlers instanceof Map)) {
    throw Error('MEDIA_AUDIT_BLOCKED: Electron ipcMain._invokeHandlers Map is unavailable')
  }
  if (audit.videoSaveFault && !audit.videoSaveFault.restored) {
    throw Error('MEDIA_AUDIT_BLOCKED: an earlier Main fault is still installed')
  }
  const window = BrowserWindow.fromId(options.windowId)
  if (!window || window.isDestroyed() || window.webContents.isDestroyed() ||
    !/\/renderer\/index\.html/.test(window.webContents.getURL())) {
    throw Error('MEDIA_AUDIT_BLOCKED: expected production Main window is unavailable')
  }
  const senderId = window.webContents.id
  const prefix = `hoodmagic:${options.scope}-media:`
  const faultChannel = `${prefix}annotation-save-target`
  const channels = [faultChannel, `${prefix}save`, `${prefix}submit`, `${prefix}annotation-save`,
    ...(options.scope === 'chat'
      ? [`${prefix}operation-draft-write`, `${prefix}operation-annotation-save`]
      : [`${prefix}node-annotation-save`])]
  const originals = new Map(channels.map(channel => [channel, ipcMain._invokeHandlers.get(channel)]))
  if ([...originals.values()].some(handler => typeof handler !== 'function')) {
    throw Error('MEDIA_AUDIT_BLOCKED: a required production media write handler is unavailable')
  }
  const installedHandlers = new Map()
  const state = { token: options.token, scope: options.scope, sessionId: options.sessionId,
    senderId, faultChannel, channels, installedAt: Date.now(), restored: false, restoreReason: null,
    installation: 'Installing', touchedChannels: [], injected: 0, calls: [], collisions: [], timer: null }
  state.snapshot = () => ({
    token: state.token, scope: state.scope, sessionId: state.sessionId, senderId: state.senderId,
    faultChannel, channels, installedAt: state.installedAt, restored: state.restored,
    restoreReason: state.restoreReason, injected: state.injected, calls: state.calls,
    installation: state.installation, touchedChannels: state.touchedChannels,
    registeredChannels: [...installedHandlers.keys()], collisions: state.collisions,
    timerCleared: state.timer === null,
    handlersMatchOriginal: state.restored && channels.every(channel =>
      ipcMain._invokeHandlers.get(channel) === originals.get(channel)),
    evidenceClass: 'Actual test-owned Main: one IPC rejection before production saveTarget; not a Service persistence failure',
  })
  state.restore = reason => {
    if (state.restored) return state.snapshot()
    clearTimeout(state.timer)
    state.timer = null
    for (const [channel, installed] of installedHandlers) {
      // Do not overwrite a handler replaced by another owner during this audit.
      if (ipcMain._invokeHandlers.get(channel) !== installed) {
        state.collisions.push(channel)
        continue
      }
      // Electron.handle can register a different function from its argument.
      // Restore the captured exact Map value, not another newly wrapped handler.
      ipcMain._invokeHandlers.set(channel, originals.get(channel))
    }
    state.restored = true
    state.restoreReason = reason
    return state.snapshot()
  }
  audit.videoSaveFault = state
  try {
    for (const [channel, original] of originals) {
      const wrapper = async function (event, ...values) {
        const unscoped = channel.endsWith('operation-draft-write') ||
          channel.endsWith('operation-annotation-save') || channel.endsWith('node-annotation-save')
        const request = values[unscoped ? 0 : 1]
        const matches = event.sender.id === senderId && (unscoped
          ? options.scope === 'chat' ? request?.workspaceItemId === options.workspaceItemId
            : request?.workflowId === options.workflowId
          : values[0] === options.sessionId)
        if (!matches) return original.call(this, event, ...values)
        const annotation = request?.annotation
        const row = { at: Date.now(), channel, senderId: event.sender.id, sessionId: options.sessionId,
          operationId: request?.operationId, outcome: 'delegating',
          ...(annotation ? {
            source: annotation.source,
            annotationSha256: process.getBuiltinModule('crypto').createHash('sha256')
              .update(JSON.stringify(annotation)).digest('hex'),
            rows: annotation.keyframes.map(frame => ({
              entryId: frame.entryId, frameId: frame.frameId, description: frame.description ?? '',
              objects: frame.objects,
            })),
          } : {}) }
        state.calls.push(row)
        if (channel === faultChannel && state.injected === 0 && !state.restored) {
          state.injected++
          row.outcome = 'injected-rejection'
          throw Error('media_in_app_audit_save_failure_once')
        }
        try {
          const result = await original.call(this, event, ...values)
          row.outcome = 'delegated-success'
          return result
        } catch (error) {
          row.outcome = 'delegated-rejection'
          throw error
        }
      }
      state.touchedChannels.push(channel)
      ipcMain.removeHandler(channel)
      try {
        ipcMain.handle(channel, wrapper)
      } catch (error) {
        if (!ipcMain._invokeHandlers.has(channel)) ipcMain._invokeHandlers.set(channel, original)
        else state.collisions.push(channel)
        throw error
      }
      const installed = ipcMain._invokeHandlers.get(channel)
      if (typeof installed !== 'function') {
        if (!ipcMain._invokeHandlers.has(channel)) ipcMain._invokeHandlers.set(channel, original)
        else state.collisions.push(channel)
        throw Error(`MEDIA_AUDIT_BLOCKED: handler registration failed for ${channel}`)
      }
      installedHandlers.set(channel, installed)
    }
    state.installation = 'Installed'
    // A crash/disconnect cannot leave an indefinite failure shim in Main.
    state.timer = setTimeout(() => state.restore('bounded-deadline'), 30000)
    state.timer.unref?.()
    return state.snapshot()
  } catch (error) {
    state.installation = 'InstallationFailed'
    state.restore('installation-failed')
    throw error
  }
}

function readMainFault(token) {
  const state = globalThis.__mediaInAppAudit?.videoSaveFault
  if (!state || state.token !== token) throw Error('Main fault observation token changed')
  return state.snapshot()
}

function restoreMainFault(token) {
  const state = globalThis.__mediaInAppAudit?.videoSaveFault
  if (!state || state.token !== token) throw Error('Main fault restoration token changed')
  return state.restore('explicit-finally')
}

/**
 * Same contract as extended-scenario.run(context). Invoke inside the existing
 * actual-App session, before the driver's finish / Main shutdown:
 *
 *   await require('./failure-scenario.cjs').run({
 *     config, driver, media, report, setup, check, observe, screenshot, refresh,
 *     session, scoped, closeClean, counts,
 *   })
 *
 * The caller owns integration and the actual-App process. This module launches
 * no process, does not build/package, and never substitutes a Renderer bridge or component.
 * Fresh owned sources keep both checks at REAL zero entries even after full-run.
 */
async function run(context) {
  const { config, driver, media, report, setup, check, observe, screenshot, refresh,
    session, scoped, closeClean, counts } = context
  const { evaluate: ev, click, key, type, wait, delay } = driver
  const result = { startedAt: new Date().toISOString(), status: 'Blocked', requiredObservations,
    evidenceClass: 'Actual App/Host native input + bounded Main IPC failure injection',
    packaged: !!report.runtime?.isPackaged, scopes: {}, nativeWindowsIme: 'Unrun',
    nativeWindowsDpi: 'Unrun', realProviders: 'Unrun' }
  const observationsStart = report.observations.length
  const publish = () => fs.writeFileSync(path.join(config.output, 'failure-scenario.json'), JSON.stringify(result, null, 2))
  const evidence = (name, value) => {
    const file = path.join(config.output, `${name}.json`)
    fs.writeFileSync(file, JSON.stringify(value, null, 2))
    report.readbacks.push({ name, file, ...value })
    return file
  }
  if (config.baseline || !media?.video || !setup.videoModel?.id || !report.runtime?.windowId) {
    for (const id of requiredObservations) observe(id, 'Blocked', 'Requires current Host build, owned Main and run-local video fixture')
    publish()
    return result
  }
  // Prove isolation/transport BEFORE preparing a synthetic task, not just when
  // installing the failure shim later. Refuse an ordinary user profile.
  try {
    const relativeProfile = path.relative(path.join(config.root, 'tmp'), config.profile)
    assert(/^media-audit[\\/]run-[A-Za-z0-9]{6}[\\/]profile$/.test(relativeProfile),
      'Requires this runner\'s short, fresh profile inside repository tmp/media-audit')
    result.capabilities = await driver.main(options => {
      const audit = globalThis.__mediaInAppAudit
      const { app, BrowserWindow, ipcMain } = audit?.electron || {}
      const path = process.getBuiltinModule('path')
      const samePath = (a, b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
      if (!app || !samePath(app.getPath('userData'), options.profile) ||
        !samePath(process.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE, options.fixtureFile) ||
        !process.argv.includes('--provider-chain-test')) throw Error('Run-owned synthetic Main/profile could not be proved')
      const fixture = JSON.parse(audit.fs.readFileSync(options.fixtureFile, 'utf8'))
      if (!fixture.localObjectStorage || !fixture.captureNativeRequests) throw Error('Required run-local synthetic transport is unavailable')
      if (!(ipcMain._invokeHandlers instanceof Map)) throw Error('Electron invocation handler Map is unavailable')
      const window = BrowserWindow.fromId(options.windowId)
      if (!window || window.isDestroyed() || !/\/renderer\/index\.html/.test(window.webContents.getURL())) {
        throw Error('Expected actual production Main window is unavailable')
      }
      return { pid: process.pid, windowId: window.id, senderId: window.webContents.id,
        profile: app.getPath('userData'), isPackaged: app.isPackaged,
        handlerMap: true, syntheticTransport: true }
    }, { windowId: report.runtime.windowId, profile: config.profile, fixtureFile: config.fixtureFile })
    observe('save-failure-main-capabilities', 'Passed', 'Actual run-owned Main/profile, synthetic transport and handler-map capability verified', result.capabilities)
  } catch (error) {
    result.blocker = error.message
    for (const id of requiredObservations) observe(id, 'Blocked', `No source/task or failure injection attempted: ${error.message}`)
    publish()
    return result
  }
  const originalSurface = await driver.main(id => {
    const w = globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id)
    const { width, height } = w.getBounds()
    return { width, height, zoom: w.webContents.getZoomFactor() }
  }, report.runtime.windowId)
  let prepared
  try {
    await closeClean()
    driver.useWindow(report.runtime.windowId)
    await driver.surface(1266, 813, 1)
    const preparation = await check('save-failure-owned-source-setup', 'Fresh Chat/Canvas video sources; no annotations or edit target', async () => {
      prepared = await ev(async (token, modelId, bytes) => {
        const api = window.videoTool
        const item = async kind => {
          const title = `Save failure ${kind} ${token}`
          const state = await api.createWorkspaceItem({ kind, title })
          const value = state.workspaceItems.find(x => x.title === title && x.kind === kind)
          if (!value) throw Error(`New owned ${kind} workspace was not returned`)
          return value
        }
        const chat = await item('chat'), canvas = await item('canvas')
        const upload = await api.uploadLocalAssetFile({ targetLibrary: 'local', assetType: 'Video',
          name: `Save failure source ${token}`, fileName: 'failure-source.mp4', mimeType: 'video/mp4',
          bytes: Uint8Array.from(atob(bytes), c => c.charCodeAt(0)).buffer })
        if (!upload.asset) throw Error('Owned local video import failed')
        const graph = await api.getWorkflowForCanvasItem(canvas.id)
        const added = await api.applyCanvasCommand({ workflowId: graph.id, expectedGraphRevision: graph.revision,
          commandId: `save-failure-source-${token}`, operations: [{ type: 'add_nodes', nodes: [{
            id: 'save-failure-video-source', type: 'video_asset', position: { x: 100, y: 100 },
            data: { assetId: upload.asset.id, assetUrl: upload.asset.assetUrl, name: upload.asset.name,
              status: upload.asset.status, namespace: 'hoodmagic' },
          }] }] })
        if (!added.ok) throw Error('Owned Canvas source command failed')
        const savedGraph = await api.getWorkflowForCanvasItem(canvas.id)
        const sourceNodeId = savedGraph.nodes.find(n => n.data.assetId === upload.asset.id)?.id
        if (!sourceNodeId || savedGraph.nodes.length !== 1) throw Error('Owned Canvas must have exactly one source and no target')
        const task = await api.createVideoTask({ conversationId: chat.id, modelConfigId: modelId, model: '',
          mode: 'text_only', prompt: 'Synthetic save failure source',
          content: [{ type: 'text', text: 'Synthetic save failure source' }], duration: 5, ratio: '9:16',
          resolution: '720p', generateAudio: false, watermark: false, returnLastFrame: false })
        return { chat, canvas, workflowId: graph.id, sourceNodeId, assetId: upload.asset.id, taskId: task.id }
      }, randomUUID().slice(0, 8), setup.videoModel.id, media.video)
      await wait(async () => {
        const task = await ev(id => window.videoTool.refreshVideoTask(id), prepared.taskId)
        if (task?.status === 'failed') throw Error('Synthetic owned video source failed')
        return task?.status === 'succeeded' && task.localFileUrl
      }, 'owned synthetic source materialized', 60000)
      await refresh()
      result.prepared = prepared
      return prepared
    })
    if (!preparation) {
      for (const id of requiredObservations) observe(id, 'Blocked', 'Owned zero-entry source preparation failed')
      return result
    }
    const graph = () => ev(id => window.videoTool.getWorkflowForCanvasItem(id), prepared.canvas.id)
    const hostRead = (scope, source) => scope === 'chat'
      ? ev((id, source) => window.videoTool.readChatVideoOperationDraft({ workspaceItemId: id, source }),
        prepared.chat.id, source)
      : graph()
    const stateRead = () => ev(() => {
      const modal = document.querySelector('.media-workspace-dialog')
      const body = modal?.querySelector('.video-annotation-session-input__body')
      return { hostPresent: !!modal, editorPresent: !!modal?.querySelector('.video-advanced-editor'),
        bodyText: body?.innerText ?? '',
        entries: [...(body?.querySelectorAll('[data-entry-id]') || [])].map(e => ({
          entryId: e.dataset.entryId, description: e.querySelector('[data-annotation-description]')?.innerText ?? '',
          frameLabel: e.querySelector('[data-annotation-tag]')?.innerText ?? '',
        })),
        frames: [...(modal?.querySelectorAll('.video-annotation-session-input__stack .video-annotation-thumbnail') || [])]
          .map(svg => ({ viewBox: svg.getAttribute('viewBox'), preview: svg.querySelector('image')?.getAttribute('href'),
            objects: [...svg.querySelectorAll('g')].map(g => g.outerHTML) })),
        pending: body?.querySelector('[data-annotation-draft]')?.innerText ?? null,
        alerts: [...(modal?.querySelectorAll('.video-advanced-editor [role="alert"]') || [])].map(e => e.innerText),
        saveEnabled: !!modal?.querySelector('[data-video-editor-save]') &&
          !modal.querySelector('[data-video-editor-save]').disabled }
    })
    const openOwned = async scope => {
      driver.useWindow(report.runtime.windowId)
      await closeClean()
      const activation = { scope, workspaceItemId: prepared[scope].id,
        preparedTitle: prepared[scope].title, reloaded: false }
      ;(result.activations ??= []).push(activation)
      const readWorkspace = async () => {
        const state = await ev(() => window.videoTool.getSessionState())
        const item = state.workspaceItems.find(item => item.id === prepared[scope].id)
        assert(item?.kind === scope && item.title, `Owned ${scope} workspace no longer exists`)
        activation.currentTitle = item.title
        activation.activeBefore = state.activeWorkspaceItem?.id
        return item.title
      }
      let title = await readWorkspace()
      activation.residualOverlays = await ev(() =>
        [...document.querySelectorAll('[aria-modal="true"],[role="dialog"],[role="alertdialog"],[role="menu"]')]
          .filter(e => e.getClientRects().length)
          .map(e => ({ role: e.getAttribute('role'), label: e.getAttribute('aria-label'),
            className: e.className, text: e.innerText.slice(0, 300) })))
      if (activation.residualOverlays.length || !await driver.find('.workspace-item-select', [title])) {
        // Discard only residual test-owned panels after closeClean has handled
        // the media dirty barrier. Reload projects Main's persisted fixtures;
        // workspace activation and the media entry still use native clicks.
        assert(!await ev(() => !!document.querySelector('.media-workspace-dialog')),
          'Cannot reload while an owned media editor is still open')
        await refresh()
        activation.reloaded = true
        title = await readWorkspace()
      }
      await wait(() => driver.find('.workspace-item-select', [title]), `owned workspace projected: ${title}`, 30000)
      await click('.workspace-item-select', [title])
      await wait(async () => {
        const state = await ev(() => window.videoTool.getSessionState())
        activation.activeAfterClick = state.activeWorkspaceItem?.id
        return state.activeWorkspaceItem?.id === prepared[scope].id
      }, 'native workspace click accepted by Main', 10000)
      await ev(scope => { if (globalThis.__mediaInAppSessions) delete globalThis.__mediaInAppSessions[scope] }, scope)
      const windowsBefore = await driver.windows()
      if (scope === 'chat') {
        await wait(() => driver.find('button', ['视频更多操作', 'More video actions']), 'owned Chat source rendered', 30000)
        await click('button', ['视频更多操作', 'More video actions'])
        await click('[role="menu"] button,[role="menuitem"]', ['编辑视频', 'Edit video'])
      } else {
        await wait(() => driver.find(`.react-flow__node[data-id="${prepared.sourceNodeId}"]`), 'owned Canvas source rendered', 30000)
        if (await driver.find('.react-flow__controls-fitview')) await click('.react-flow__controls-fitview')
        const trigger = `.react-flow__node[data-id="${prepared.sourceNodeId}"] [data-media-viewer-trigger="video"]`
        const target = await driver.find(trigger)
        assert(target, 'Owned Canvas preview trigger absent')
        await driver.input([{ type: 'mouseMove', x: target.rect.x + target.rect.width / 2,
          y: target.rect.y + target.rect.height / 2 }])
        await delay(150)
        await click(trigger)
        await wait(() => driver.find(`${modal} .media-preview__actions button`, ['编辑视频', 'Edit video']), 'owned video preview')
        await click(`${modal} .media-preview__actions button`, ['编辑视频', 'Edit video'])
      }
      await wait(() => ev(() => {
        const video = document.querySelector('.media-workspace-dialog .video-advanced-editor video')
        return video?.readyState >= 2 && video.videoWidth > 0
      }), 'owned embedded video edit decoded', 30000)
      const current = await session(scope)
      assert(current.workspaceItemId === prepared[scope].id, 'Host session belongs to a different workspace')
      assert(scope === 'chat' ? current.source.taskId === prepared.taskId
        : current.source.assetId === prepared.assetId, 'Host source identity changed')
      assert((await driver.windows()).length === windowsBefore.length, 'Owned UI entry created a media BrowserWindow')
      return current
    }
    for (const scope of ['chat', 'canvas']) {
      const token = randomUUID(), scopeResult = result.scopes[scope] = {
        faultLifecycle: { token, installation: 'NotInstalled', injection: 'NotTriggered' },
      }
      let installationAttempted = false, restoration, current, added, expected
      const retained = await check(`${scope}-save-failure-main-injected`, 'Real zero entries -> native input/Add/tail -> one Main saveTarget rejection; Host retains content without submission', async () => {
        try {
          current = await openOwned(scope)
          scopeResult.openedSession = current
          const initial = await stateRead()
          assert(initial.entries.length === 0 && initial.pending === '', 'Failure check must start at REAL zero entries and empty pending text')
          assert(!current.draft?.operationDraft?.annotationDocument, 'Fresh source inherited a persisted annotation')
          if (scope === 'canvas') assert(!current.targetNodeId && current.target.kind === 'derived', 'Fresh source already has an edit target')
          scopeResult.hostBefore = await hostRead(scope, current.primarySource || current.source)
          scopeResult.graphBefore = await graph()
          scopeResult.countersBefore = counts()
          await installTrace(ev)
          const text = `failure-${scope}-native-tail`
          await click(input); await type(text)
          const pending = await stateRead()
          assert(pending.entries.length === 0 && pending.pending === text, 'Native typing did not remain pending at zero entries')
          await click(`${modal} .video-annotation-session-input__add`)
          await wait(() => driver.find(`${modal} [data-video-editor-add]`), 'explicit frame confirmation')
          await click(`${modal} [data-video-editor-add]`)
          await wait(async () => (await stateRead()).entries.length === 1, 'explicit Add produces stable entry')
          added = (await stateRead()).entries[0]
          assert(added.description === text, 'Explicit Add lost pending text')
          assert(JSON.stringify(await hostRead(scope, current.primarySource || current.source)) === JSON.stringify(scopeResult.hostBefore),
            'Typing/Add persisted the host draft or created a target')
          assert(JSON.stringify(await graph()) === JSON.stringify(scopeResult.graphBefore), 'Typing/Add changed Canvas graph')
          await click(`${modal} [data-annotation-description="${added.entryId}"]`)
          await key('End')
          // Native End can land in the editable trailing space AFTER description.
          // Walk back using native keys and read selection, without writing a Range.
          for (let n = 0; n < 4 && !await selectionAtDescriptionEnd(ev, added.entryId); n++) await key('Left')
          assert(await selectionAtDescriptionEnd(ev, added.entryId), 'Native caret could not reach description end')
          scopeResult.tailBefore = await stateRead()
          scopeResult.tailTraceStart = await ev(() => globalThis.__mediaAuditFailureTrace.rows.length)
          await type('!')
          expected = `${text}!`
          scopeResult.beforeSave = await wait(async () => {
            const state = await stateRead()
            return state.entries[0]?.description === expected ? state : null
          }, 'native final character reaches intended description', 10000)
          assert(scopeResult.beforeSave.entries[0].description === expected, 'Native final character is not inside the intended description')
          assert(await selectionAtDescriptionEnd(ev, added.entryId), 'Native final character moved selection outside its description')
          assert(scopeResult.beforeSave.frames.length === 1 && scopeResult.beforeSave.frames[0].preview,
            'Added entry lacks its real frame thumbnail')
          scopeResult.expected = { entryId: added.entryId, description: expected }
          installationAttempted = true
          scopeResult.faultLifecycle.installation = 'Installing'
          scopeResult.installation = await driver.main(installMainFault, { token, scope, sessionId: current.sessionId,
            windowId: report.runtime.windowId, profile: config.profile, fixtureFile: config.fixtureFile,
            workspaceItemId: prepared[scope].id, workflowId: prepared.workflowId })
          scopeResult.faultLifecycle.installation = scopeResult.installation.installation
          await click(saveButton)
          await wait(async () => (await driver.main(readMainFault, token)).injected === 1, 'actual Main injected one rejection', 10000)
          await wait(async () => {
            const state = await stateRead()
            return state.saveEnabled && state.alerts.some(text => /保存失败|Save failed/.test(text))
          }, 'actual Host shows failure and enables retry', 10000)
          await delay(400)
          const fault = scopeResult.fault = await driver.main(readMainFault, token)
          scopeResult.faultLifecycle.injection = fault.injected === 1 ? 'RejectedOnce' : 'NotTriggered'
          scopeResult.retained = await stateRead()
          scopeResult.sessionAfterFailure = await session(scope)
          scopeResult.hostAfterFailure = await hostRead(scope, current.primarySource || current.source)
          scopeResult.graphAfterFailure = await graph()
          scopeResult.countersAfterFailure = counts()
          assert(!fault.restored && fault.injected === 1 && fault.calls.length === 1 &&
            fault.calls[0].outcome === 'injected-rejection', 'Save auto-retried or invoked a later host write/submit after rejection')
          assert(fault.calls[0].operationId && fault.calls[0].rows.length === 1 &&
            fault.calls[0].rows[0].entryId === added.entryId && fault.calls[0].rows[0].description === expected,
          'Actual failing Main request omitted stable entry or latest character')
          assert(scopeResult.retained.hostPresent && scopeResult.retained.editorPresent &&
            scopeResult.retained.entries.length === 1 && scopeResult.retained.entries[0].entryId === added.entryId &&
            scopeResult.retained.entries[0].description === expected, 'Failure discarded/remounted/changed the entered annotation')
          assert(JSON.stringify(scopeResult.retained.frames) === JSON.stringify(scopeResult.beforeSave.frames) &&
            scopeResult.retained.entries[0].frameLabel === scopeResult.beforeSave.entries[0].frameLabel,
          'Failure removed or changed the retained frame/thumbnail/annotation objects')
          assert(scopeResult.sessionAfterFailure.sessionId === current.sessionId, 'Failure replaced the media session')
          assert(JSON.stringify(scopeResult.hostAfterFailure) === JSON.stringify(scopeResult.hostBefore),
            'Failed save wrote the external prompt, annotation reference or target')
          assert(JSON.stringify(scopeResult.graphAfterFailure) === JSON.stringify(scopeResult.graphBefore),
            'Failed save changed Canvas graph or created a derived node')
          assert(scopeResult.countersAfterFailure.generation === scopeResult.countersBefore.generation &&
            scopeResult.countersAfterFailure.uploads === scopeResult.countersBefore.uploads, 'Failed Save caused generation/upload')
          const trace = scopeResult.trace = await ev(() => globalThis.__mediaAuditFailureTrace.rows)
          scopeResult.nativeTail = verifyNativeTail(trace.slice(scopeResult.tailTraceStart),
            added.entryId, scopeResult.tailBefore, scopeResult.beforeSave)
          await screenshot(`${scope}-save-failure-main-injected`)
          return { evidence: `${scope}-save-failure-retention.json`, injection: fault.evidenceClass,
            entryId: added.entryId, description: expected }
        } finally {
          if (installationAttempted) {
            try {
              // Also covers a partial installation or an inspector failure
              // after registration. Never infer NotInstalled merely from a
              // missing successful install return.
              restoration = await driver.main(restoreMainFault, token)
              scopeResult.faultLifecycle.installation = restoration.installation
              scopeResult.faultLifecycle.injection = restoration.injected === 1 ? 'RejectedOnce' : 'NotTriggered'
            } catch (error) {
              const message = String(error.message)
              const tokenAbsent = message.includes('Main fault restoration token changed')
              restoration = { token, installation: tokenAbsent ? 'NotInstalled' : 'Unknown',
                restoration: tokenAbsent ? 'NotRequired' : 'Unknown', error: message }
              scopeResult.faultLifecycle.installation = restoration.installation
            }
          } else {
            restoration = { token, installation: 'NotInstalled', restoration: 'NotRequired',
              injection: 'NotTriggered', reason: 'Scenario failed before any Main handler installation was attempted' }
          }
          scopeResult.restoration = restoration
          scopeResult.trace ??= await ev(() => globalThis.__mediaAuditFailureTrace?.rows ?? []).catch(() => [])
          evidence(`${scope}-save-failure-retention`, scopeResult)
        }
      })
      const restorationCheck = classifyRestoration(restoration)
      const restored = restorationCheck.status === 'Passed'
      scopeResult.handlerRestorationStatus = restorationCheck.status
      observe(`${scope}-save-failure-handler-restored`, restorationCheck.status,
        restored ? 'Exact original Main handlers restored before native retry; timer cleared'
          : restorationCheck.lifecycle === 'NotInstalled'
            ? 'NotInstalled: no matching Main fault was installed; restoration is Unrun, not a failed restore'
            : 'Exact handler restoration not established; retry prohibited',
        { ...restoration, lifecycle: restorationCheck.lifecycle,
          injection: scopeResult.faultLifecycle.injection })
      scopeResult.retentionStatus = retained ? 'Passed' : 'Failed'
      if (retained && restored) {
        const retried = await check(`${scope}-save-failure-retry-readback`, 'Native retry uses restored production handler; Main document/UI reopen preserve latest text and entry; first valid Canvas Save creates one target', async () => {
          await click(saveButton)
          await wait(() => ev(() => !document.querySelector('.media-workspace-dialog .video-advanced-editor')), 'native retry Save completes', 30000)
          assert((await driver.main(readMainFault, token)).handlersMatchOriginal, 'Production handlers changed during retry')
          const host = await hostRead(scope, current.primarySource || current.source)
          const newNodes = scope === 'canvas' ? host.nodes.filter(n =>
            !scopeResult.graphBefore.nodes.some(old => old.id === n.id)) : []
          if (scope === 'canvas') assert(newNodes.length === 1 && newNodes[0].data?.annotationDocument,
            'First successful Save after rejection must create exactly one annotated target')
          const reference = scope === 'chat' ? host.draft?.annotationDocument : newNodes[0].data.annotationDocument
          assert(reference, 'Retry returned without durable host annotation reference')
          const originalPrompt = scopeResult.hostBefore.draft?.prompt ?? current.draft?.operationDraft?.prompt ?? ''
          const savedPrompt = scope === 'chat' ? host.draft?.prompt : newNodes[0].data.prompt
          assert((savedPrompt ?? '') === originalPrompt, 'Per-frame text spilled into overall prompt')
          const reopened = await openOwned(scope)
          const document = await scoped(scope, 'loadVideoAnnotationDocument', reopened.sessionId, reference)
          const rows = document.keyframes.map(frame => ({ entryId: frame.entryId, frameId: frame.frame.id,
            timestamp: frame.frame.timestamp, description: frame.description ?? '', objects: frame.objects }))
          assert(rows.length === 1 && rows[0].entryId === added.entryId && rows[0].description === expected,
            'Retry Main readback lost the last character or stable entry')
          assert(rows[0].frameId === scopeResult.fault.calls[0].rows[0].frameId &&
            JSON.stringify(rows[0].objects) === JSON.stringify(scopeResult.fault.calls[0].rows[0].objects),
          'Retry changed the failed request\'s frame identity or annotation objects')
          await wait(async () => {
            const state = await stateRead()
            return state.entries.length === 1 && state.entries[0].entryId === added.entryId &&
              state.entries[0].description === expected
          }, 'actual reopened UI restored the persisted annotation', 15000)
          const ui = await stateRead()
          assert(ui.entries.length === 1 && ui.entries[0].entryId === added.entryId && ui.entries[0].description === expected,
            'Actual reopened UI disagrees with Main persisted document')
          const finalCounters = counts()
          assert(finalCounters.generation === scopeResult.countersBefore.generation &&
            finalCounters.uploads === scopeResult.countersBefore.uploads, 'Retry Save/Reopen generated or uploaded media')
          scopeResult.retry = { host, reference, rows, ui, reopenedSession: reopened,
            targetNodeId: newNodes[0]?.id, originalHandler: await driver.main(readMainFault, token), finalCounters }
          evidence(`${scope}-save-failure-retry-readback`, scopeResult.retry)
          await screenshot(`${scope}-save-failure-retry-readback`)
          return { reference, entryId: rows[0].entryId, targetNodeId: newNodes[0]?.id,
            evidence: `${scope}-save-failure-retry-readback.json` }
        })
        scopeResult.retryStatus = retried ? 'Passed' : 'Failed'
      } else {
        observe(`${scope}-save-failure-retry-readback`, 'Blocked', 'Failure-retention or exact handler restoration failed; no retry is sent')
        scopeResult.retryStatus = 'Blocked'
      }
      await ev(() => {
        globalThis.__mediaAuditFailureTrace?.dispose()
        delete globalThis.__mediaAuditFailureTrace
      })
      await closeClean()
      evidence(`${scope}-save-failure-retention`, scopeResult)
      if (restorationCheck.status === 'Failed' || restorationCheck.lifecycle === 'Unknown') {
        const other = scope === 'chat' ? 'canvas' : null
        if (other) for (const id of requiredObservations.filter(id => id.startsWith(other))) {
          observe(id, 'Blocked', 'Earlier Main handler restoration failed; no further fault is installed')
        }
        break
      }
    }
    result.status = Object.values(result.scopes).length === 2 && Object.values(result.scopes)
      .every(scope => scope.retentionStatus === 'Passed' && scope.retryStatus === 'Passed') ? 'Passed' : 'Failed'
    return result
  } finally {
    for (const id of requiredObservations) {
      if (!report.observations.slice(observationsStart).some(row => row.id === id)) {
        observe(id, 'Blocked', 'Independent failure scenario exited before this dependent behavior executed')
      }
    }
    result.finishedAt = new Date().toISOString()
    publish()
    await ev(() => {
      globalThis.__mediaAuditFailureTrace?.dispose()
      delete globalThis.__mediaAuditFailureTrace
    }).catch(() => {})
    await closeClean().catch(() => {})
    await driver.surface(originalSurface.width, originalSurface.height, originalSurface.zoom).catch(() => {})
  }
}

async function selectionAtDescriptionEnd(ev, entryId) {
  return ev(entryId => {
    const description = document.querySelector(`.media-workspace-dialog [data-annotation-description="${entryId}"]`)
    const selection = getSelection()
    if (!description || !selection?.isCollapsed || !description.contains(selection.anchorNode)) return false
    const read = document.createRange()
    read.selectNodeContents(description)
    read.setEnd(selection.anchorNode, selection.anchorOffset)
    return read.toString().length === description.textContent.length
  }, entryId)
}

function classifyRestoration(restoration) {
  if (restoration?.installation === 'NotInstalled') return { status: 'Unrun', lifecycle: 'NotInstalled' }
  if (!restoration || restoration.installation === 'Unknown') return { status: 'Blocked', lifecycle: 'Unknown' }
  const exact = restoration.restored && restoration.handlersMatchOriginal &&
    restoration.collisions?.length === 0 && restoration.timerCleared &&
    ['explicit-finally', 'bounded-deadline', 'installation-failed'].includes(restoration.restoreReason)
  return { status: exact ? 'Passed' : 'Failed', lifecycle: exact ? 'Restored' : 'RestoreFailed' }
}

/**
 * Validate one native character's complete observed chain, not the existence
 * of an unrelated input event from earlier typing. The selection controller
 * legitimately prevents beforeinput and writes through the entry state owner;
 * Chromium then emits no native input. No synthetic event is dispatched here.
 */
function verifyNativeTail(trace, entryId, before, after) {
  const description = state => state.entries.find(row => row.entryId === entryId)?.description
  const oldText = description(before), newText = description(after)
  assert(typeof oldText === 'string' && newText === `${oldText}!`,
    'Native tail must append exactly one character to the same entry')
  const textIn = (rows, text) => rows?.some(row => row.entryId === entryId && row.description === text)
  const caretAt = (row, offset) => row.selectionCollapsed === true &&
    row.anchorEntryId === entryId && row.focusEntryId === entryId &&
    row.anchorTextOffset === offset && row.focusTextOffset === offset
  const index = trace.findIndex(row => row.type === 'beforeinput' && row.trusted &&
    row.data === '!' && row.inputType === 'insertText' && !row.composing)
  assert(index >= 0, 'Final character lacks its actual trusted beforeinput insertText')
  const event = trace[index]
  assert(caretAt(event, oldText.length) && event.body === before.bodyText &&
    textIn(event.descriptions, oldText), 'Native beforeinput selection/text belongs to the wrong entry or position')
  const down = trace.slice(0, index).reverse().find(row => row.type === 'keydown')
  assert(down?.trusted && down.key === '!' && !down.composing &&
    caretAt(down, oldText.length) && textIn(down.descriptions, oldText),
  'Final character lacks a matching trusted keydown at the description end')
  const up = trace.slice(index + 1).find(row => row.type === 'keyup' && row.key === '!')
  assert(up?.trusted && !up.composing && caretAt(up, newText.length) &&
    textIn(up.descriptions, newText), 'Native keyup does not retain the final character and caret in its entry')
  assert(event.bodyAfterDispatch === after.bodyText && textIn(event.descriptionsAfterDispatch, newText),
    'Actual beforeinput dispatch did not write the final character through the description owner')
  const selection = trace.slice(index + 1).find(row => row.type === 'selectionchange' &&
    row.trusted && caretAt(row, newText.length) && textIn(row.descriptions, newText))
  assert(selection, 'Native post-character selection did not stay at the intended description end')
  const nativeInputs = trace.slice(index + 1).filter(row => row.type === 'input' && row.trusted &&
    row.data === '!' && row.inputType === 'insertText')
  if (!event.preventedAfterDispatch) {
    assert(nativeInputs.some(row => textIn(row.descriptions, newText)),
      'Non-prevented beforeinput lacks its actual native input/state write')
  }
  return { evidenceClass: 'Actual trusted Electron keyboard/selection events and observed description writes',
    entryId, before: oldText, after: newText,
    inputPath: event.preventedAfterDispatch
      ? 'trusted-beforeinput-prevented-controller-write' : 'trusted-beforeinput-native-input',
    nativeInputEventCount: nativeInputs.length, keydownTime: down.time,
    beforeinputTime: event.time, keyupTime: up.time, selectionTime: selection.time,
    defaultPrevented: event.preventedAfterDispatch,
    mainPayloadAndRetryReadbackRequired: true }
}

async function installTrace(ev) {
  return ev(() => {
    globalThis.__mediaAuditFailureTrace?.dispose()
    const state = { rows: [], listeners: [] }
    for (const name of ['focusin', 'focusout', 'keydown', 'keyup', 'beforeinput', 'input',
      'compositionstart', 'compositionupdate', 'compositionend', 'selectionchange']) {
      const listener = event => {
        const body = document.querySelector('.media-workspace-dialog .video-annotation-session-input__body')
        const selection = getSelection()
        if (!body || !(body.contains(event.target) || body.contains(document.activeElement) ||
          body.contains(selection?.anchorNode))) return
        const owner = node => (node instanceof Element ? node : node?.parentElement)
          ?.closest('[data-annotation-description]')?.dataset.annotationDescription ?? null
        const textOffset = (node, offset) => {
          const description = (node instanceof Element ? node : node?.parentElement)
            ?.closest('[data-annotation-description]')
          if (!description || !body.contains(description) || !description.contains(node)) return null
          const range = document.createRange()
          range.selectNodeContents(description)
          range.setEnd(node, offset)
          return range.toString().length
        }
        const descriptions = () => [...body.querySelectorAll('[data-annotation-description]')]
          .map(e => ({ entryId: e.dataset.annotationDescription, description: e.innerText }))
        const row = { time: performance.now(), type: name, trusted: event.isTrusted, key: event.key,
          data: event.data, inputType: event.inputType, composing: event.isComposing,
          anchorEntryId: owner(selection?.anchorNode), anchorOffset: selection?.anchorOffset,
          focusEntryId: owner(selection?.focusNode), focusOffset: selection?.focusOffset,
          anchorTextOffset: textOffset(selection?.anchorNode, selection?.anchorOffset),
          focusTextOffset: textOffset(selection?.focusNode, selection?.focusOffset),
          selectionCollapsed: selection?.isCollapsed, descriptions: descriptions(),
          pending: body.querySelector('[data-annotation-draft]')?.innerText ?? null,
          body: body.innerText, preventedAtCapture: event.defaultPrevented }
        state.rows.push(row)
        setTimeout(() => {
          row.preventedAfterDispatch = event.defaultPrevented
          row.bodyAfterDispatch = body.innerText
          row.descriptionsAfterDispatch = descriptions()
        }, 0)
      }
      document.addEventListener(name, listener, true)
      state.listeners.push([name, listener])
    }
    state.dispose = () => state.listeners.forEach(([name, listener]) => document.removeEventListener(name, listener, true))
    globalThis.__mediaAuditFailureTrace = state
  })
}

module.exports = { run, requiredObservations, installMainFault, readMainFault, restoreMainFault,
  classifyRestoration, verifyNativeTail }
