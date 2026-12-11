'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomUUID, createHash } = require('node:crypto')

const modal = '.media-workspace-dialog'
const preview = `${modal} .media-preview`
const assert = (value, message) => { if (!value) throw Error(message) }
const requiredObservations = ['chat', 'canvas'].flatMap(scope => [
  `${scope}-preview-image-native-controls`,
  `${scope}-preview-video-native-controls`,
  `${scope}-preview-video-native-escape`,
  ...['dark', 'light'].map(theme => `${scope}-preview-video-native-fullscreen-escape-${theme}`),
])
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Read only the actual App controls; all interactions use the Electron driver. */
function readAppControls() {
  const root = document.querySelector('.media-workspace-dialog .media-preview [data-media-workspace-video-controls]')
  const buttons = [...(root?.querySelectorAll('button') || [])]
  const describe = element => {
    if (!element) return { available: false, reason: 'No matching actual App control' }
    const rect = element.getBoundingClientRect(), style = getComputedStyle(element)
    const visible = element.getClientRects().length > 0 && rect.width > 0 && rect.height > 0 &&
      style.visibility !== 'hidden' && style.display !== 'none'
    return { available: !!visible, visible: !!visible, enabled: !element.disabled,
      label: element.getAttribute('aria-label'), tag: element.tagName, type: element.type,
      focused: document.activeElement === element, pressed: element.getAttribute('aria-pressed'),
      value: element.value, min: element.min, max: element.max, step: element.step, rect: rect.toJSON() }
  }
  const play = buttons.find(button => /^(播放视频|暂停视频|Play video|Pause video)$/.test(button.getAttribute('aria-label') || ''))
  const mute = buttons.find(button => button.hasAttribute('aria-pressed') &&
    /^(静音视频|取消静音视频|Mute video|Unmute video)$/.test(button.getAttribute('aria-label') || ''))
  return { rootPresent: !!root, controls: { play: describe(play), mute: describe(mute),
    progress: describe(root?.querySelector('input[type="range"]')) },
    buttons: buttons.map(describe), inspectedAt: new Date().toISOString() }
}

async function installTrace(ev, openerSelector) {
  await ev(openerSelector => {
    globalThis.__mediaPreviewControlsTrace?.dispose()
    const host = document.querySelector('.media-workspace-dialog .media-preview')
    if (!host) throw Error('Preview trace requires the actual Host')
    const video = host.querySelector('video')
    const opener = document.querySelector(openerSelector)
    if (!opener) throw Error('Actual preview source opener is absent')
    const state = { phase: 'initial', rows: [], listeners: [], opener }
    const add = (target, name, mediaEvent = false) => {
      const listener = event => {
        if (!mediaEvent && !host.contains(event.target) && !host.contains(document.activeElement)) return
        state.rows.push({ time: performance.now(), phase: state.phase, type: name, trusted: event.isTrusted,
          key: event.key, buttons: event.buttons, pointerType: event.pointerType,
          clientX: event.clientX, clientY: event.clientY,
          target: event.target?.tagName, label: event.target?.getAttribute?.('aria-label'),
          activeVideo: !!video && document.activeElement === video,
          fullscreenPreview: document.fullscreenElement === host,
          activeAppControls: !!host.querySelector('[data-media-workspace-video-controls]')?.contains(document.activeElement),
          targetValue: event.target?.value,
          ...(video ? { paused: video.paused, ended: video.ended, currentTime: video.currentTime,
            muted: video.muted, volume: video.volume, duration: video.duration } : {}) })
      }
      target.addEventListener(name, listener, true)
      state.listeners.push([target, name, listener])
    }
    for (const name of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click', 'dblclick',
      'keydown', 'keyup', 'focusin', 'focusout', 'input', 'change']) add(document, name)
    if (video) for (const name of ['play', 'playing', 'pause', 'timeupdate', 'seeking', 'seeked',
      'volumechange', 'ended', 'error']) add(video, name, true)
    for (const name of ['fullscreenchange', 'fullscreenerror']) add(document, name, true)
    state.dispose = () => state.listeners.forEach(([target, name, listener]) =>
      target.removeEventListener(name, listener, true))
    globalThis.__mediaPreviewControlsTrace = state
  }, openerSelector)
}

/**
 * Existing run(context) contract: actual open(scope, kind, 'preview') UI actions.
 * This module launches/builds/packages nothing and never changes the fixtures.
 * Integrate only after existing fixture tasks have settled. Missing visible App
 * controls are explicit Unrun; available core behaviors must all pass afresh.
 */
async function run(context) {
  const { config, driver, report, setup, open, session, closeClean, counts, check, observe, screenshot } = context
  const { evaluate: ev, click, key, wait, delay } = driver
  const started = report.observations.length
  const result = { startedAt: new Date().toISOString(), status: 'Blocked', scopes: {},
    evidenceClass: 'Actual App previews: Electron native pointer/keyboard on visible App controls; no inherited UA results',
    nativeWindowsIme: 'Unrun', nativeWindowsDpi: 'Unrun', realProviders: 'Unrun' }
  const write = (name, value) => {
    const file = path.join(config.output, `${name}.json`)
    fs.writeFileSync(file, JSON.stringify(value, null, 2))
    report.readbacks.push({ name, file, ...value })
    return file
  }
  const phase = name => ev(name => { globalThis.__mediaPreviewControlsTrace.phase = name }, name)
  const trace = () => ev(() => globalThis.__mediaPreviewControlsTrace?.rows ?? [])
  const graph = () => ev(id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
  const authority = current => ({
    sessionId: current.sessionId, workspaceItemId: current.workspaceItemId, workflowId: current.workflowId,
    nodeId: current.nodeId, kind: current.kind, mode: current.mode, source: current.source,
    primarySource: current.primarySource, target: current.target, targetNodeId: current.targetNodeId,
    draftRevision: current.draftRevision, workflowRevision: current.workflowRevision,
    draftHash: createHash('sha256').update(JSON.stringify(current.draft ?? null)).digest('hex'),
    submission: current.submission,
  })
  const state = () => ev(() => {
    const host = document.querySelector('.media-workspace-dialog .media-preview')
    const image = host?.querySelector('.media-preview__image'), video = host?.querySelector('.media-preview__video')
    const matrix = image ? new DOMMatrixReadOnly(getComputedStyle(image).transform) : null
    return { present: !!host, fullscreenVideo: !!video && document.fullscreenElement === video,
      fullscreenPresent: !!document.fullscreenElement,
      image: image ? { src: image.currentSrc, width: image.naturalWidth,
      height: image.naturalHeight, zoomLabel: host.querySelector('.media-preview__heading output')?.textContent,
      scale: matrix.a, x: matrix.m41, y: matrix.m42,
      dragging: host.querySelector('.media-preview__stage').classList.contains('is-dragging') } : null,
      video: video ? { src: video.currentSrc, controls: video.controls, paused: video.paused,
        currentTime: video.currentTime, duration: video.duration, ended: video.ended, muted: video.muted,
        volume: video.volume, readyState: video.readyState, width: video.videoWidth, height: video.videoHeight,
        focused: document.activeElement === video,
        controlsFocused: !!host.querySelector('[data-media-workspace-video-controls]')?.contains(document.activeElement),
        focusTarget: { tag: document.activeElement?.tagName, label: document.activeElement?.getAttribute('aria-label'),
          type: document.activeElement?.getAttribute('type') }, error: video.error?.code ?? null } : null }
  })
  if (config.baseline || !report.runtime?.windowId || !setup?.canvas?.id ||
    typeof open !== 'function' || typeof check !== 'function') {
    for (const id of requiredObservations) observe(id, 'Blocked', 'Requires the actual scoped Host and settled run-owned fixture context')
    write('preview-controls-scenario', result)
    return result
  }
  try {
    for (const scope of ['chat', 'canvas']) for (const kind of ['image', 'video']) {
      const id = `${scope}-preview-${kind}-native-controls`, token = randomUUID()
      const item = result.scopes[id] = { status: 'Blocked', token, controlSnapshots: [] }
      const openerSelector = scope === 'canvas'
        ? `.react-flow__node[data-id="${setup.nodeIds[kind]}"] [data-media-viewer-trigger="${kind}"]`
        : kind === 'video' ? '.chat-inline-video__preview'
          : `.image-task-card li[data-artifact-id="${report.setup.imageArtifacts[0].id}"] .image-task-card__open-preview`
      const focusReadback = () => ev(selector => {
        const active = document.activeElement, original = globalThis.__mediaPreviewControlsTrace?.opener
        return { openerSelector: selector, modalPresent: !!document.querySelector('.media-workspace-dialog'),
          matchesOpener: !!active?.matches(selector), exactOriginalOpener: !!original && active === original,
          originalConnected: !!original?.isConnected, active: active ? { tag: active.tagName,
            id: active.id, className: active.getAttribute('class'), label: active.getAttribute('aria-label'),
            connected: active.isConnected, inMediaModal: !!active.closest('.media-workspace-dialog') } : null }
      }, openerSelector)
      let failed = false, preparedSession, prepareError
      const prepare = async () => {
        driver.useWindow(report.runtime.windowId)
        await closeClean()
        item.graphBefore = await graph(); item.countersBefore = counts(); item.windowsBefore = await driver.windows()
        item.opened = await open(scope, kind, 'preview', 0)
        const current = await session(scope)
        assert(current.workspaceItemId === setup[scope].id && current.kind === kind && current.mode === 'preview',
          'Preview was opened under the wrong scope/source/mode')
        item.authorityBefore = authority(current); item.initial = await state()
        assert(item.initial.present && item.initial[kind], 'Actual preview media did not mount')
        await installTrace(ev, openerSelector)
        return current
      }
      try {
        if (kind === 'video') {
          try { preparedSession = await prepare(); item.runtimeCapabilities = await ev(readAppControls) }
          catch (error) { prepareError = error }
          if (!prepareError && !['play', 'progress', 'mute'].every(name => item.runtimeCapabilities.controls[name].available)) {
            item.status = 'Unrun'
            item.lastState = await state(); item.lastCounters = counts(); item.trace = await trace()
            item.escape = { status: 'Unrun', reason: 'Current visible App controls are unavailable',
              capabilities: item.runtimeCapabilities, focus: await focusReadback() }
            await screenshot(`${id}-controls-unavailable`)
            write(`${scope}-preview-video-native-escape`, item.escape)
            observe(id, 'Unrun', 'Current runtime lacks one or more visible App play/progress/mute controls; no historical UA result reused',
              { readback: id + '.json', nativeVideoControls: item.initial.video.controls, capabilities: item.runtimeCapabilities })
            observe(scope + '-preview-video-native-escape', 'Unrun', 'Control-focused Escape cannot run without the current App controls')
            continue
          }
        }
        const passed = await check(id, kind === 'image'
          ? 'Actual native zoom buttons, trusted image drag, reset and double-click reset; source/draft/graph/provider unchanged'
          : 'Electron native pointer/Space play-pause, actual App range seek/Arrow and mute readback; source/draft/graph/provider unchanged',
        async () => {
          try {
            if (prepareError) throw prepareError
            const current = kind === 'video' ? preparedSession : await prepare()
            if (kind === 'image') {
              const buttons = await ev(() => [...document.querySelectorAll(
                '.media-workspace-dialog .media-preview__view-actions button')].map(button => ({
                label: button.getAttribute('aria-label'), disabled: button.disabled,
                minus: !!button.querySelector('.lucide-minus'), plus: !!button.querySelector('.lucide-plus'),
                reset: !!button.querySelector('.lucide-rotate-ccw'),
              })))
              item.buttons = buttons
              assert(buttons.length === 3 && buttons[0].minus && buttons[1].plus && buttons[2].reset &&
                buttons.every(button => button.label), 'Actual preview zoom/reset controls changed or lost accessible labels')
              const readImage = async () => (await state()).image
              const fitted = value => value.scale === 1 && value.x === 0 && value.y === 0 && value.zoomLabel === '100%'
              assert(fitted(item.initial.image) && buttons[0].disabled, 'Fresh fitted preview is not 100% with Zoom out disabled')
              const action = async (index, name) => {
                await phase(name); await click(`${preview} .media-preview__view-actions button`, [buttons[index].label])
              }
              await action(1, 'zoom-in')
              item.zoomIn = await wait(async () => {
                const value = await readImage(); return Math.abs(value.scale - 1.25) < .001 && value.zoomLabel === '125%' ? value : null
              }, 'native Zoom in produces 125%')
              await action(0, 'zoom-out')
              item.zoomOut = await readImage()
              assert(fitted(item.zoomOut), 'Native Zoom out did not restore fitted geometry')
              await action(1, 'zoom-before-drag'); await action(1, 'zoom-before-drag')
              const drag = async name => {
                await phase(name)
                const before = await readImage()
                const target = await ev(() => {
                  const stage = document.querySelector('.media-workspace-dialog .media-preview__stage')
                  const r = stage.getBoundingClientRect(), x = r.x + r.width * .42, y = r.y + r.height * .45
                  if (!stage.contains(document.elementFromPoint(x, y))) throw Error('Image stage drag origin is occluded')
                  return { x, y, dx: Math.min(80, r.width * .12), dy: Math.min(45, r.height * .12) }
                })
                const events = [{ type: 'mouseMove', x: target.x, y: target.y },
                  { type: 'mouseDown', button: 'left', clickCount: 1, x: target.x, y: target.y }]
                for (let n = 1; n <= 8; n++) events.push({ type: 'mouseMove', modifiers: ['leftButtonDown'],
                  x: target.x + target.dx * n / 8, y: target.y + target.dy * n / 8 })
                events.push({ type: 'mouseUp', button: 'left', clickCount: 1,
                  x: target.x + target.dx, y: target.y + target.dy })
                await driver.input(events)
                const after = await readImage(), rows = (await trace()).filter(row => row.phase === name)
                assert(rows.some(row => row.type === 'pointerdown' && row.trusted) &&
                  rows.some(row => row.type === 'pointermove' && row.trusted && row.buttons === 1) &&
                  rows.some(row => row.type === 'pointerup' && row.trusted), 'Image drag lacks actual trusted pointer delivery')
                assert(Math.abs(after.x - before.x - target.dx) < 2 && Math.abs(after.y - before.y - target.dy) < 2 &&
                  after.scale === before.scale && !after.dragging, 'Trusted image drag did not pan and release at the native displacement')
                return { before, after, target, events: rows }
              }
              item.drag = await drag('image-drag')
              await screenshot(`${id}-dragged`)
              await action(2, 'reset-button')
              item.reset = await readImage()
              assert(fitted(item.reset), 'Native Reset button did not clear zoom and both pan coordinates')
              await action(1, 'zoom-before-double-click')
              item.secondDrag = await drag('image-drag-before-double-click')
              await phase('double-click-reset')
              const { point } = await driver.find(`${preview} .media-preview__stage`)
              assert(point, 'Double-click stage is occluded or outside the client area')
              await driver.point(point.x, point.y, 2)
              item.doubleReset = await readImage()
              assert(fitted(item.doubleReset) && (await trace()).some(row =>
                row.phase === 'double-click-reset' && row.type === 'dblclick' && row.trusted),
              'Actual native double-click did not reset zoom/pan')
              for (const name of ['zoom-in', 'zoom-out', 'reset-button']) assert((await trace()).some(row =>
                row.phase === name && row.type === 'click' && row.trusted), `Missing trusted ${name} button click`)
            } else {
              const initial = item.initial.video
              assert(initial.readyState >= 2 && initial.width > 0 && initial.height > 0 &&
                Number.isFinite(initial.duration) && initial.duration >= 2 && initial.paused && !initial.error,
              'Preview must begin paused with a decoded, finite-duration video')
              const controlsSelector = preview + ' [data-media-workspace-video-controls]'
              const readVideo = async () => {
                const value = (await state()).video
                assert(value && !value.error && value.src === initial.src, 'Control operation replaced the source or caused media error')
                return value
              }
              item.keyboardInputs = {}
              const nativeKey = async (name, keyCode, character, control) => {
                await phase(name)
                const evidence = item.keyboardInputs[name] = { keyCode, before: await readVideo(), controlsBefore: await ev(readAppControls) }
                assert(evidence.controlsBefore.controls[control].focused, name + ' requires actual focus on its App control')
                const inputStart = report.inputs.length
                await key(keyCode, [], character)
                evidence.inputs = report.inputs.slice(inputStart)
                const events = evidence.inputs.filter(row => row.windowId === report.runtime.windowId &&
                  row.transport === 'Electron webContents.sendInputEvent').flatMap(row => row.events)
                assert(events.some(event => event.type === 'keyDown' && event.keyCode === keyCode) &&
                  events.some(event => event.type === 'keyUp' && event.keyCode === keyCode) &&
                  (character === undefined || events.some(event => event.type === 'char' && event.keyCode === character)),
                'Missing actual Electron ' + name + ' keyDown/char/keyUp input')
                evidence.after = await readVideo()
                evidence.controlsAfter = await ev(readAppControls)
                assert(evidence.controlsAfter.controls[control].focused, name + ' lost focus from its actual App control')
                return evidence
              }
              const native = async (control, name, fraction) => {
                await phase(name)
                const snapshot = await ev(readAppControls), target = snapshot.controls[control]
                item.controlSnapshots.push({ phase: name, ...snapshot })
                assert(target.available && target.enabled && target.label, 'Actual App ' + control + ' is absent, hidden, disabled or unnamed')
                const inputStart = report.inputs.length
                if (control === 'progress') {
                  const found = await driver.find(controlsSelector + ' input[type="range"]', [target.label])
                  assert(found?.point, 'Actual progress range is occluded or outside the client area')
                  const point = { x: found.rect.x + found.rect.width * fraction, y: found.rect.y + found.rect.height / 2 }
                  await ev(point => {
                    const range = document.querySelector('.media-workspace-dialog [data-media-workspace-video-controls] input[type="range"]')
                    if (document.elementFromPoint(point.x, point.y) !== range) throw Error('Progress pointer is occluded by another App surface')
                  }, point)
                  await driver.point(point.x, point.y)
                } else await click(controlsSelector + ' button', [target.label])
                const inputs = report.inputs.slice(inputStart)
                assert(inputs.some(row => row.windowId === report.runtime.windowId && row.transport === 'Electron webContents.sendInputEvent' &&
                  row.events.some(event => event.type === 'mouseDown')), 'App control click lacks physical Electron input evidence')
                const controlsAfter = await ev(readAppControls)
                assert(controlsAfter.controls[control].focused, 'Native ' + name + ' did not retain focus on its actual App control')
                return { snapshot, inputs, controlsAfter, readback: await readVideo() }
              }
              item.pointerPlay = await native('play', 'native-play')
              item.playAdvance = await wait(async () => {
                const v = await readVideo(); return !v.paused && v.currentTime > initial.currentTime + .08 ? v : null
              }, 'native App Play advances media time', 5000)
              item.pointerPause = await native('play', 'native-pause')
              assert(item.pointerPause.readback.paused, 'Native App Pause did not pause')
              const pausedAt = item.pointerPause.readback.currentTime
              await delay(180)
              assert(Math.abs((await readVideo()).currentTime - pausedAt) < .04, 'Native App Pause did not freeze progress')
              const spacePlay = await nativeKey('native-space-play', 'Space', ' ', 'play')
              item.spacePlay = await wait(async () => { const v = await readVideo(); return !v.paused ? v : null }, 'native Space on App Play resumes video', 5000)
              spacePlay.after = item.spacePlay
              assert(spacePlay.before.paused && !spacePlay.after.paused, 'Native Space did not change paused to playing')
              const spacePause = await nativeKey('native-space-pause', 'Space', ' ', 'play')
              item.spacePause = await wait(async () => { const v = await readVideo(); return v.paused ? v : null }, 'native Space on App Pause pauses video', 5000)
              spacePause.after = item.spacePause
              assert(!spacePause.before.paused && spacePause.after.paused, 'Native Space did not change playing to paused')
              const beforeSeek = await readVideo()
              item.pointerSeek = await native('progress', 'native-progress-seek', .65)
              item.seek = await wait(async () => {
                const v = await readVideo()
                return v.paused && Math.abs(v.currentTime - beforeSeek.currentTime) > .1 &&
                  Math.abs(v.currentTime / v.duration - .65) < .2 ? v : null
              }, 'native App range pointer seeks to selected progress', 5000)
              const arrow = await nativeKey('native-arrow-seek', 'Left', undefined, 'progress')
              item.arrowSeek = await wait(async () => {
                const v = await readVideo(); return v.paused && v.currentTime >= 0 && v.currentTime < arrow.before.currentTime - .001 ? v : null
              }, 'native ArrowLeft on App range seeks backwards without playback', 5000)
              arrow.after = item.arrowSeek
              item.mute = await native('mute', 'native-mute')
              assert(item.mute.readback.muted !== initial.muted, 'Native App Mute did not toggle actual muted state')
              item.unmute = await native('mute', 'native-unmute')
              assert(item.unmute.readback.muted === initial.muted, 'Native App Unmute did not restore original state')
              assert(item.mute.controlsAfter.controls.mute.pressed === String(item.mute.readback.muted) &&
                item.unmute.controlsAfter.controls.mute.pressed === String(item.unmute.readback.muted),
              'App mute button state diverged from the actual video')
              const rows = await trace()
              for (const [name, event] of [['native-play', 'play'], ['native-pause', 'pause'],
                ['native-space-play', 'play'], ['native-space-pause', 'pause'], ['native-progress-seek', 'seeking'],
                ['native-arrow-seek', 'seeking'], ['native-mute', 'volumechange'], ['native-unmute', 'volumechange']]) assert(rows.some(row =>
                  row.phase === name && row.type === event && row.trusted), 'Missing actual trusted ' + name + '/' + event + ' media event')
              for (const name of ['native-play', 'native-pause', 'native-mute', 'native-unmute']) assert(rows.some(row =>
                row.phase === name && row.type === 'click' && row.trusted), 'Missing trusted App ' + name + ' click')
              assert(rows.some(row => row.phase === 'native-progress-seek' && row.type === 'input' && row.trusted),
                'Native App range seek lacks a trusted browser input event')
              for (const name of ['native-space-play', 'native-space-pause', 'native-arrow-seek']) {
                item.keyboardInputs[name].mediaEvents = rows.filter(row => row.phase === name && ['play', 'pause', 'seeking', 'seeked'].includes(row.type))
                item.keyboardInputs[name].documentKeyboardEvents = rows.filter(row => row.phase === name && ['keydown', 'keyup'].includes(row.type))
              }
            }
            item.final = await state()
            item.authorityAfter = authority(await session(scope))
            item.graphAfter = await graph()
            item.countersAfter = counts()
            item.windowsAfter = await driver.windows()
            assert(same(item.authorityBefore, item.authorityAfter), 'Preview controls changed session/source/draft/submission authority')
            assert(same(item.graphBefore, item.graphAfter), 'Preview controls changed Canvas graph, target or node timing')
            assert(same(item.countersBefore, item.countersAfter), 'Preview controls issued a provider request/generation/upload')
            assert(same(item.windowsBefore.map(w => w.id), item.windowsAfter.map(w => w.id)), 'Preview controls created or closed a native window')
            assert(item.final.present && item.final[kind].src === item.initial[kind].src, 'Preview controls lost or changed the original media')
            await screenshot(`${id}-completed`)
            return { readback: `${id}.json`, sessionId: current.sessionId, source: current.source,
              counters: item.countersAfter, nativeControls: kind === 'video' ? 'Actual visible App controls via Electron input' : 'Actual product zoom controls' }
          } catch (error) {
            failed = true
            item.error = String(error.stack || error)
            throw error
          } finally {
            item.trace = await trace().catch(() => [])
            item.lastState = await state().catch(error => ({ readError: String(error.message) }))
            item.lastCounters = counts()
            write(id, item)
          }
        })
        item.status = passed ? 'Passed' : 'Failed'
        if (kind === 'video' && passed) {
          const escapeId = scope + '-preview-video-native-escape'
          const escape = item.escape = { status: 'Blocked', openerSelector, inputPolicy: 'Exactly one native Escape; no retry' }
          const escapePassed = await check(escapeId, 'Actual App control focus: one native Escape closes only preview and returns the exact original opener', async () => {
            try {
              escape.before = await state(); escape.controlsBefore = await ev(readAppControls)
              escape.focusBefore = await focusReadback()
              assert(escape.before.present && escape.before.video?.controlsFocused && escape.controlsBefore.controls.mute.focused,
                'Escape must originate from the actual App Mute control after playback/progress/mute operations')
              assert(same(item.authorityBefore, authority(await session(scope))), 'Controls changed source/session/draft before Escape')
              await phase('ordinary-app-controls-escape')
              await screenshot(escapeId + '-before')
              const inputStart = report.inputs.length
              await key('Escape')
              escape.inputs = report.inputs.slice(inputStart)
              const events = escape.inputs.filter(row => row.windowId === report.runtime.windowId &&
                row.transport === 'Electron webContents.sendInputEvent').flatMap(row => row.events)
              assert(events.length === 2 && events[0].type === 'keyDown' && events[0].keyCode === 'Escape' &&
                events[1].type === 'keyUp' && events[1].keyCode === 'Escape', 'Escape requires exactly one native keyDown/keyUp pair')
              escape.afterInput = await state()
              await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'one native Escape closes only preview', 5000)
              await wait(async () => (await focusReadback()).exactOriginalOpener, 'one native Escape returns exact original opener', 5000)
              escape.after = await state(); escape.focusAfter = await focusReadback()
              assert(escape.focusAfter.originalConnected && !escape.focusAfter.modalPresent, 'Escape lost original source entry or left a modal')
              escape.graphAfter = await graph(); escape.countersAfter = counts(); escape.windowsAfter = await driver.windows()
              assert(same(item.graphBefore, escape.graphAfter) && same(item.countersBefore, escape.countersAfter),
                'Escape changed graph/nodes or issued a provider request')
              assert(same(item.windowsBefore.map(w => w.id), escape.windowsAfter.map(w => w.id)) &&
                escape.windowsAfter.some(w => w.id === report.runtime.windowId), 'Escape closed/replaced main App or another window')
              await screenshot(escapeId + '-after')
              escape.status = 'Passed'
              return { readback: escapeId + '.json', actualControl: escape.controlsBefore.controls.mute.label,
                nativeEscapePresses: 1, exactOriginalOpener: true }
            } catch (error) {
              failed = true; escape.status = 'Failed'; escape.error = String(error.stack || error)
              throw error
            } finally {
              escape.trace = await trace().catch(() => []); escape.lastState = await state().catch(() => null)
              escape.lastFocus = await focusReadback().catch(() => null)
              write(escapeId, escape)
            }
          })
          if (!escapePassed) item.status = 'Failed'
        } else if (kind === 'video') {
          observe(scope + '-preview-video-native-escape', 'Blocked', 'Current actual App controls must pass before focused Escape')
        }
      } catch (error) {
        item.status = 'Failed'; item.error ??= String(error.stack || error)
        throw error
      } finally {
        if (failed || item.status === 'Failed') await screenshot(`failed-${id}-readback`).catch(error => {
          item.captureError = String(error.message)
        })
        try {
          item.focusBeforeClose = await focusReadback()
          try {
            const closeControl = await ev(() => {
              const host = document.querySelector('.media-workspace-dialog .media-preview')
              const button = [...(host?.querySelectorAll('.media-preview__actions button') || [])]
                .find(button => button.querySelector('.lucide-x'))
              return { previewPresent: !!host, label: button?.getAttribute('aria-label'), disabled: button?.disabled }
            })
            item.closeControl = closeControl
            if (closeControl.previewPresent) {
              assert(closeControl.label && !closeControl.disabled, 'Actual preview Close button is absent or disabled')
              await ev(() => {
                if (globalThis.__mediaPreviewControlsTrace) globalThis.__mediaPreviewControlsTrace.phase = 'native-preview-close'
              })
              const inputStart = report.inputs.length
              await click(`${preview} .media-preview__actions button`, [closeControl.label])
              item.closeInputs = report.inputs.slice(inputStart)
              assert(item.closeInputs.some(row => row.windowId === report.runtime.windowId &&
                row.transport === 'Electron webContents.sendInputEvent' &&
                row.events.some(event => event.type === 'mouseDown')), 'Preview Close lacks actual native pointer input')
              await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'native preview Close dismisses media')
              item.focusAfterClose = await focusReadback()
              if (item.opened) {
                await wait(async () => (await focusReadback()).matchesOpener, 'native preview Close returns focus to its source entry')
                item.focusAfterClose = await focusReadback()
              }
            }
          } finally {
            // Close is failure isolation, outside the required one-Escape check.
            // It never changes a failed/unrun Escape into Passed.
            await closeClean()
            item.focusAfterCleanup = await focusReadback()
          }
          if (item.graphBefore) {
            item.graphAfterClose = await graph(); item.countersAfterClose = counts()
            assert(same(item.graphBefore, item.graphAfterClose) && same(item.countersBefore, item.countersAfterClose),
              'Closing the preview changed graph/provider counters')
          }
        } catch (error) {
          item.status = 'Failed'; item.closeError = String(error.stack || error)
          observe(`${id}-cleanup`, 'Failed', 'Preview close/unchanged graph/provider verification failed', { error: item.closeError })
        } finally {
          item.trace = await trace().catch(() => item.trace ?? [])
          await ev(() => { globalThis.__mediaPreviewControlsTrace?.dispose(); delete globalThis.__mediaPreviewControlsTrace }).catch(() => {})
        }
        write(id, item)
      }
    }
    for (const scope of ['chat', 'canvas']) for (const theme of ['dark', 'light']) {
      const id = scope + '-preview-video-native-fullscreen-escape-' + theme
      if (config.skipFullscreen) {
        observe(id, 'Unrun', 'Explicit --skip-fullscreen; no fullscreen behavior is promoted to Passed')
        continue
      }
      const item = result.scopes[id] = { status: 'Blocked', scope, theme, presses: [] }
      const surfaceState = () => ev(() => {
        const section = document.querySelector('.media-workspace-dialog .media-preview')
        const video = section?.querySelector('video'), active = document.activeElement
        const original = globalThis.__mediaPreviewControlsTrace?.opener
        const controls = section?.querySelector('[data-media-workspace-video-controls]')
        return { theme: document.documentElement.dataset.theme,
          modalPresent: !!section, fullscreenExact: !!section && document.fullscreenElement === section,
          fullscreenPresent: !!document.fullscreenElement, mediaUrl: video?.currentSrc,
          previewFocus: !!section?.contains(active), controlsFocus: !!controls?.contains(active),
          exactOriginalOpener: !!original && active === original, originalConnected: !!original?.isConnected,
          active: { tag: active?.tagName, label: active?.getAttribute('aria-label') },
          sectionRect: section?.getBoundingClientRect().toJSON(),
          background: section ? { surface: getComputedStyle(section).backgroundColor,
            stage: getComputedStyle(section.querySelector('.media-preview__stage')).backgroundColor,
            surfaceToken: getComputedStyle(section).getPropertyValue('--surface-raised').trim() } : null }
      })
      const unchanged = async name => {
        const current = { graph: await graph(), counters: counts(), windows: await driver.windows() }
        ;(item.invariants ??= {})[name] = current
        assert(same(item.graphBefore, current.graph) && same(item.countersBefore, current.counters),
          'Fullscreen/Escape changed graph, nodes or provider counters')
        assert(same(item.windowsBefore.map(w => w.id), current.windows.map(w => w.id)) &&
          current.windows.some(w => w.id === report.runtime.windowId), 'Fullscreen/Escape closed/replaced the main App or another window')
      }
      const oneEscape = async name => {
        await phase(name)
        const press = { phase: name, before: await surfaceState() }
        item.presses.push(press)
        assert(press.before.modalPresent && press.before.previewFocus, 'Fullscreen Escape must originate within the actual preview')
        const inputStart = report.inputs.length
        await key('Escape')
        press.inputs = report.inputs.slice(inputStart)
        const events = press.inputs.filter(row => row.windowId === report.runtime.windowId &&
          row.transport === 'Electron webContents.sendInputEvent').flatMap(row => row.events)
        assert(events.length === 2 && events[0].type === 'keyDown' && events[0].keyCode === 'Escape' &&
          events[1].type === 'keyUp' && events[1].keyCode === 'Escape', 'Each fullscreen layer requires exactly one native Escape keyDown/keyUp pair')
        press.afterInput = await surfaceState()
        return press
      }
      try {
        const passed = await check(id, 'Actual App Fullscreen: first native Escape only exits fullscreen; second closes preview and restores exact opener', async () => {
          try {
            driver.useWindow(report.runtime.windowId)
            await closeClean()
            const selectedTheme = await ev(() => [...document.querySelectorAll('.topbar-select .select-menu-button')]
              .find(button => ['选择界面主题', 'Select appearance theme'].includes(button.getAttribute('aria-label')))?.dataset.value)
            if (selectedTheme !== theme) {
              await click('.topbar-select .select-menu-button', ['选择界面主题', 'Select appearance theme'])
              await click(`.select-menu-option[data-value="${theme}"]`)
              await key('Escape')
            }
            item.appearance = await wait(() => ev(async theme => {
              const settings = await window.videoTool.getSettings()
              return document.documentElement.dataset.theme === theme && settings.appearanceTheme === theme &&
                !document.querySelector('[role="listbox"]')
                ? { theme, persistedTheme: settings.appearanceTheme } : null
            }, theme), 'native fullscreen theme selection is projected and persisted')
            item.graphBefore = await graph(); item.countersBefore = counts(); item.windowsBefore = await driver.windows()
            item.opened = await open(scope, 'video', 'preview', 0)
            const current = await session(scope)
            assert(current.workspaceItemId === setup[scope].id && current.kind === 'video' && current.mode === 'preview',
              'Fullscreen source opened under the wrong scope/owner/mode')
            item.authorityBefore = authority(current)
            const openerSelector = scope === 'canvas'
              ? '.react-flow__node[data-id="' + setup.nodeIds.video + '"] [data-media-viewer-trigger="video"]'
              : '.chat-inline-video__preview'
            await installTrace(ev, openerSelector)
            item.initial = await surfaceState()
            assert(item.initial.modalPresent && !item.initial.fullscreenPresent, 'Fullscreen entry requires an ordinary actual preview')
            item.control = await ev(() => {
              const root = document.querySelector('.media-workspace-dialog .media-preview [data-media-workspace-video-controls]')
              const button = [...(root?.querySelectorAll('button') || [])].find(button =>
                ['视频全屏', 'Video fullscreen'].includes(button.getAttribute('aria-label')))
              const rect = button?.getBoundingClientRect(), style = button && getComputedStyle(button)
              return { label: button?.getAttribute('aria-label'), disabled: button?.disabled,
                visible: !!rect && rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none',
                rect: rect?.toJSON() }
            })
            assert(item.control.visible && !item.control.disabled && item.control.label,
              'Required actual App Fullscreen button is missing, hidden, disabled or unnamed')
            await phase('native-app-fullscreen-enter')
            const inputStart = report.inputs.length
            await click(preview + ' [data-media-workspace-video-controls] button', [item.control.label])
            item.enterInputs = report.inputs.slice(inputStart)
            assert(item.enterInputs.some(row => row.windowId === report.runtime.windowId &&
              row.transport === 'Electron webContents.sendInputEvent' && row.events.some(event => event.type === 'mouseDown')),
            'Fullscreen activation lacks actual Electron pointer input')
            item.fullscreen = await wait(async () => {
              const value = await surfaceState(); return value.fullscreenExact && value.modalPresent ? value : null
            }, 'native Fullscreen button makes the actual preview section the fullscreen element', 5000)
            assert(item.fullscreen.theme === theme && item.fullscreen.background.surfaceToken &&
              !['transparent', 'rgba(0, 0, 0, 0)'].includes(item.fullscreen.background.surface),
            'Fullscreen must use an opaque surface in the actual selected App theme')
            assert(item.fullscreen.previewFocus && item.fullscreen.mediaUrl === item.initial.mediaUrl, 'Fullscreen changed source or lost preview focus')
            assert((await trace()).some(row => row.phase === 'native-app-fullscreen-enter' && row.type === 'click' && row.trusted) &&
              (await trace()).some(row => row.type === 'fullscreenchange' && row.fullscreenPreview && row.trusted),
            'Fullscreen lacks trusted activation/fullscreenchange events')
            await unchanged('fullscreen')
            await screenshot(id + '-fullscreen')
            const first = await oneEscape('first-fullscreen-exit-escape')
            first.after = await wait(async () => {
              const value = await surfaceState(); return !value.fullscreenPresent && value.modalPresent ? value : null
            }, 'first single Escape exits fullscreen and retains the preview', 5000)
            assert(first.after.previewFocus && first.after.mediaUrl === item.initial.mediaUrl &&
              !first.after.exactOriginalOpener, 'First Escape dismissed/replaced the preview or returned focus to background')
            item.authorityAfterFirstEscape = authority(await session(scope))
            assert(same(item.authorityBefore, item.authorityAfterFirstEscape), 'First Escape changed the retained session/source/draft')
            assert((await trace()).some(row => row.phase === 'first-fullscreen-exit-escape' &&
              row.type === 'fullscreenchange' && !row.fullscreenPreview && row.trusted), 'Fullscreen exit lacks trusted fullscreenchange')
            await unchanged('firstEscape')
            await screenshot(id + '-first-escape')
            const second = await oneEscape('second-preview-close-escape')
            await wait(async () => !(await surfaceState()).modalPresent, 'second single Escape closes preview', 5000)
            second.after = await wait(async () => {
              const value = await surfaceState(); return value.exactOriginalOpener && value.originalConnected && !value.modalPresent ? value : null
            }, 'second Escape returns focus to exact original opener', 5000)
            assert(!second.after.fullscreenPresent && item.presses.length === 2, 'Fullscreen flow did not finish with exactly two scoped Escape presses')
            await unchanged('secondEscape')
            await screenshot(id + '-second-escape')
            return { readback: id + '.json', nativeEscapePresses: 2, firstRetainsSession: true,
              secondExactOriginalOpener: true, fullscreenBackground: item.fullscreen.background }
          } catch (error) { item.error = String(error.stack || error); throw error }
          finally {
            item.trace = await trace().catch(() => []); item.lastState = await surfaceState().catch(() => null)
            write(id, item)
          }
        })
        item.status = passed ? 'Passed' : 'Failed'
      } catch (error) { item.status = 'Failed'; item.error ??= String(error.stack || error); throw error }
      finally {
        try {
          const close = await ev(() => [...document.querySelectorAll('.media-workspace-dialog .media-preview__actions button')]
            .find(button => button.querySelector('.lucide-x'))?.getAttribute('aria-label'))
          if (close) {
            await phase('fullscreen-failure-close-isolation')
            await click(preview + ' .media-preview__actions button', [close])
            await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'native Close isolates failed fullscreen case')
          }
          assert(!(await surfaceState()).modalPresent && !(await surfaceState()).fullscreenPresent,
            'Fullscreen cleanup retained a preview/fullscreen layer')
          if (item.graphBefore) await unchanged('cleanup')
        } catch (error) {
          item.status = 'Failed'; item.cleanupError = String(error.stack || error)
          observe(id + '-cleanup', 'Failed', 'Native Close could not isolate fullscreen case', { error: item.cleanupError })
        } finally {
          item.trace = await trace().catch(() => item.trace ?? [])
          await ev(() => { globalThis.__mediaPreviewControlsTrace?.dispose(); delete globalThis.__mediaPreviewControlsTrace }).catch(() => {})
          write(id, item)
        }
      }
    }
    const statuses = Object.values(result.scopes).map(item => item.status)
    result.status = statuses.includes('Failed') ? 'Failed' : statuses.includes('Blocked') ? 'Blocked'
      : statuses.includes('Unrun') ? 'Unrun' : 'Passed'
    return result
  } finally {
    for (const id of requiredObservations) if (!report.observations.slice(started).some(row => row.id === id)) {
      observe(id, 'Blocked', 'Preview-controls scenario stopped before this actual behavior executed')
    }
    if (Object.values(result.scopes).some(item => item.status === 'Failed')) result.status = 'Failed'
    result.finishedAt = new Date().toISOString()
    write('preview-controls-scenario', result)
  }
}

module.exports = { run, requiredObservations }
