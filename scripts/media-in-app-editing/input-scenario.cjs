'use strict'

const fs = require('node:fs')
const path = require('node:path')
const assert = (value, message) => {
  if (!value) throw Error(message)
}
const modal = '.media-workspace-dialog'
const fieldSelector = (entryId) =>
  `${modal} .video-annotation-session-input__body [data-annotation-description="${entryId}"]`
const phases = [
  'second-entry-native-add',
  'cross-entry-native-copy-edit-undo-redo',
  'native-paste-and-explicit-delete',
  'two-frame-main-save-reopen',
]

/**
 * Call inside the existing isolated actual-App run, after scenario.cjs has saved
 * one entry in each original video source journal:
 *   await require('./input-scenario.cjs').run(context)
 * Both scopes reopen through preview -> edit, including Canvas's derived journal.
 * No DOM text/Selection writes, DOM click(), fabricated entry, or annotation-save
 * API is used. DOM/Range access measures the real native drag and reads its result.
 */
async function run(context) {
  const {
    config,
    driver,
    report,
    setup,
    check,
    observe,
    screenshot,
    open,
    session,
    scoped,
    closeClean,
    counts,
    records,
  } = context
  const { evaluate: ev, click, key, type, wait } = driver
  const output = path.join(config.output, 'input-scenario.json')
  const result = {
    startedAt: new Date().toISOString(),
    status: 'Unrun',
    evidenceClass: config.packaged
      ? 'actual packaged EXE, native input, public Main readback'
      : 'actual development App, native input, public Main readback',
    nativeWindowsIme: 'Unrun',
    composition: 'Unrun; this scenario injects no composition events',
    nativeWindowsDpi: 'Unrun',
    realProviders: 'Unrun',
    scopes: {},
    observations: [],
  }
  const ids = [
    'input-owned-profile',
    ...['chat', 'canvas'].flatMap((scope) => phases.map((p) => `${scope}-input-${p}`)),
  ]
  const publish = () => {
    result.observations = report.observations.filter((row) => ids.includes(row.id))
    result.status = result.observations.some((row) => row.status === 'Failed')
      ? 'Failed'
      : result.observations.some((row) => row.status === 'Blocked')
        ? 'Blocked'
        : ids.every((id) => result.observations.some((row) => row.id === id && row.status === 'Passed'))
          ? 'Passed'
          : 'Unrun'
    fs.writeFileSync(output, JSON.stringify(result, null, 2))
  }
  const write = (name, value) => {
    fs.writeFileSync(path.join(config.output, `${name}.json`), JSON.stringify(value, null, 2))
    report.readbacks.push({ name, ...value })
    publish()
  }
  const state = () =>
    ev(() => {
      const host = document.querySelector('.media-workspace-dialog .video-annotation-session-input__body')
      const selection = getSelection(),
        range = selection?.rangeCount ? selection.getRangeAt(0) : null
      const endpoint = (node, offset) => {
        const element = node instanceof Element ? node : node?.parentElement
        const field = element?.closest('[data-annotation-description]') ??
          element?.closest('[data-entry-id]')?.querySelector('[data-annotation-description]')
        if (!field || !host?.contains(field)) return { entryId: null, offset }
        if (field.contains(node)) {
          const prefix = document.createRange()
          prefix.selectNodeContents(field)
          prefix.setEnd(node, offset)
          return { entryId: field.dataset.annotationDescription, offset: prefix.toString().length }
        }
        // Chromium may represent the exact end as offset 0 of the trailing
        // separator. Read that equivalent boundary; never include its space.
        if (!element?.closest('[data-annotation-tag]')) {
          const point = document.createRange(); point.setStart(node, offset); point.collapse(true)
          const end = document.createRange(); end.selectNodeContents(field); end.collapse(false)
          const start = document.createRange(); start.selectNodeContents(field); start.collapse(true)
          const between = document.createRange()
          if (point.compareBoundaryPoints(Range.START_TO_START, end) >= 0) {
            between.setStart(field, 0); between.setEnd(node, offset)
            if (between.toString() === field.textContent) return {
              entryId: field.dataset.annotationDescription, offset: field.textContent.length, boundary: true,
            }
          } else if (point.compareBoundaryPoints(Range.START_TO_START, start) <= 0) {
            between.setStart(node, offset); between.setEnd(field, 0)
            if (!between.toString()) return { entryId: field.dataset.annotationDescription, offset: 0, boundary: true }
          }
        }
        return { entryId: null, offset }
      }
      return {
        entries: [...(host?.querySelectorAll('[data-entry-id]') || [])].map((e) => ({
          entryId: e.dataset.entryId,
          description: e.querySelector('[data-annotation-description]')?.innerText.replace(/\r\n?/g, '\n') ?? '',
        })),
        pending: host?.querySelector('[data-annotation-draft]')?.innerText ?? '',
        focused: document.activeElement === host,
        selection: range
          ? {
              collapsed: range.collapsed,
              text: selection.toString(),
              start: endpoint(range.startContainer, range.startOffset),
              end: endpoint(range.endContainer, range.endOffset),
            }
          : null,
        playback: [...document.querySelectorAll('.media-workspace-dialog .video-advanced-editor video')].map((v) => ({
          paused: v.paused,
          currentTime: v.currentTime,
        })),
      }
    })
  const graph = () => ev((id) => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
  const reference = (current) =>
    current.draft?.kind === 'video' ? current.draft.operationDraft.annotationDocument : undefined
  const sourceEdit = async (scope) => {
    const opened = await open(scope, 'video', 'preview')
    await click(`${modal} .media-preview__actions button`, ['编辑视频', 'Edit video'])
    await wait(
      () => ev(() => !!document.querySelector('.media-workspace-dialog .video-advanced-editor')),
      `${scope} source journal preview -> edit`,
    )
    await wait(
      () =>
        ev(() => {
          const video = document.querySelector('.media-workspace-dialog .video-advanced-editor video')
          return video?.readyState >= 2 && video.videoWidth > 0 && video.duration > 0
        }),
      `${scope} embedded editor video decoded`,
      30000,
    )
    return opened
  }
  const installTrace = (scope) =>
    ev((scope) => {
      globalThis.__mediaTwoEntryTraceCleanup?.()
      globalThis.__mediaTwoEntryEvents = []
      const listeners = []
      for (const name of [
        'keydown',
        'keyup',
        'beforeinput',
        'input',
        'copy',
        'paste',
        'selectionchange',
        'compositionstart',
        'compositionupdate',
        'compositionend',
        'pointerdown',
        'pointermove',
        'pointerup',
        'pointercancel',
      ]) {
        const listener = (event) => {
          const host = document.querySelector('.media-workspace-dialog .video-annotation-session-input__body')
          const selection = getSelection()
          const element = (node) => (node instanceof Element ? node : node?.parentElement)
          const canvas = element(event.target)?.closest('.video-annotation-canvas')
          const inCanvas = canvas?.closest('.media-workspace-dialog')
          if (
            !host ||
            !(
              host.contains(event.target) ||
              host.contains(document.activeElement) ||
              host.contains(selection?.anchorNode) ||
              inCanvas
            )
          )
            return
          const row = {
            scope,
            at: performance.now(),
            type: name,
            trusted: event.isTrusted,
            key: event.key,
            inputType: event.inputType,
            data: event.data,
            composing: event.isComposing,
            active: element(document.activeElement)?.className,
            anchorEntryId: element(selection?.anchorNode)?.closest('[data-entry-id]')?.dataset.entryId,
            focusEntryId: element(selection?.focusNode)?.closest('[data-entry-id]')?.dataset.entryId,
            anchorOffset: selection?.anchorOffset,
            focusOffset: selection?.focusOffset,
            selectedText: selection?.toString(),
            preventedAtCapture: event.defaultPrevented,
            pointerType: event.pointerType,
            pointerId: event.pointerId,
            buttons: event.buttons,
            clientX: event.clientX,
            clientY: event.clientY,
            ...(inCanvas ? {
              canvasRect: canvas.getBoundingClientRect().toJSON(),
              frameRect: canvas.parentElement.querySelector('img')?.getBoundingClientRect().toJSON(),
              canvasTool: canvas.dataset.tool,
            } : {}),
          }
          globalThis.__mediaTwoEntryEvents.push(row)
          setTimeout(() => {
            row.preventedAfterDispatch = event.defaultPrevented
            row.entriesAfterDispatch = [...host.querySelectorAll('[data-entry-id]')].map((e) => ({
              entryId: e.dataset.entryId,
              description: e.querySelector('[data-annotation-description]')?.innerText,
            }))
          }, 0)
        }
        document.addEventListener(name, listener, true)
        listeners.push([name, listener])
      }
      globalThis.__mediaTwoEntryTraceCleanup = () => {
        for (const [name, listener] of listeners) document.removeEventListener(name, listener, true)
        delete globalThis.__mediaTwoEntryTraceCleanup
      }
    }, scope)
  const stagedObjects = () => ev(() => {
    const input = document.querySelector('.media-workspace-dialog .video-annotation-session-input')
    const entries = [...input.querySelectorAll('.video-annotation-session-input__body [data-entry-id]')]
    const thumbnails = [...input.querySelectorAll('.video-annotation-session-input__stack > span .video-annotation-thumbnail')]
    if (entries.length !== thumbnails.length) throw Error('Expected an individual visible thumbnail for both staged frames')
    return entries.map((entry, index) => ({
      entryId: entry.dataset.entryId,
      image: thumbnails[index].querySelector('image')?.getAttribute('href'),
      viewBox: thumbnails[index].getAttribute('viewBox'),
      objects: [...thumbnails[index].querySelectorAll(':scope > g')].map(group => group.outerHTML),
    }))
  })
  const assertObjects = async (expected, label) => {
    const actual = await stagedObjects()
    assert(JSON.stringify(actual) === JSON.stringify(expected), `${label}: ${JSON.stringify(actual)}`)
    return actual
  }
  const drawRectangle = async scope => {
    await click(`${modal} .video-advanced-editor__tools button`, ['矩形', 'Rectangle'])
    await wait(() => ev(() => {
      const canvas = document.querySelector('.media-workspace-dialog .video-annotation-canvas')
      const image = canvas?.parentElement.querySelector('img')
      return canvas?.dataset.tool === 'rectangle' && image?.complete && image.naturalWidth > 0
    }), 'working frame and Rectangle tool ready')
    const geometry = await ev(() => {
      const canvas = document.querySelector('.media-workspace-dialog .video-annotation-canvas')
      const image = canvas.parentElement.querySelector('img')
      const rect = canvas.getBoundingClientRect(), frame = image.getBoundingClientRect()
      const start = { x: rect.left + rect.width * .25, y: rect.top + rect.height * .3 }
      const end = { x: rect.left + rect.width * .62, y: rect.top + rect.height * .66 }
      return { canvas: rect.toJSON(), frame: frame.toJSON(), natural: {
        width: image.naturalWidth, height: image.naturalHeight,
      }, viewBox: canvas.getAttribute('viewBox'), start, end,
      startReachable: canvas.contains(document.elementFromPoint(start.x, start.y)),
      endReachable: canvas.contains(document.elementFromPoint(end.x, end.y)) }
    })
    result.scopes[scope].drawing = { geometry, status: 'before-native-draw' }
    publish()
    assert(geometry.startReachable && geometry.endReachable, 'Actual annotation hit layer is occluded')
    for (const edge of ['left', 'top', 'right', 'bottom']) {
      assert(Math.abs(geometry.canvas[edge] - geometry.frame[edge]) <= 1,
        `Frame and annotation hit rectangle differ at ${edge}: ${JSON.stringify(geometry)}`)
    }
    assert(Math.abs(geometry.canvas.width / geometry.canvas.height -
      geometry.natural.width / geometry.natural.height) < .002, 'Working frame display lost its actual aspect ratio')
    const events = [{ type: 'mouseMove', ...geometry.start },
      { type: 'mouseDown', button: 'left', clickCount: 1, ...geometry.start }]
    for (let n = 1; n <= 14; n++) events.push({ type: 'mouseMove',
      x: geometry.start.x + (geometry.end.x - geometry.start.x) * n / 14,
      y: geometry.start.y + (geometry.end.y - geometry.start.y) * n / 14,
      modifiers: ['leftButtonDown'] })
    events.push({ type: 'mouseUp', button: 'left', clickCount: 1, ...geometry.end })
    await driver.input(events)
    const pointerEvents = await ev(() => (globalThis.__mediaTwoEntryEvents || []).filter(e => e.canvasRect && e.type.startsWith('pointer')))
    result.scopes[scope].drawing = { geometry, pointerEvents, status: 'native-drag-sent' }
    publish()
    const objects = await wait(() => ev(() => {
      const canvas = document.querySelector('.media-workspace-dialog .video-annotation-canvas')
      if (!canvas) return null
      const box = canvas.viewBox.baseVal
      const groups = [...canvas.querySelectorAll(':scope > g[data-annotation-id]')]
        .filter(group => group.querySelector('rect[fill="transparent"]'))
      return groups.length ? groups.map(group => {
        const rect = group.querySelector('rect[fill="transparent"]')
        const x = Number(rect.getAttribute('x')), y = Number(rect.getAttribute('y'))
        const width = Number(rect.getAttribute('width')), height = Number(rect.getAttribute('height'))
        return { id: group.dataset.annotationId, type: 'rectangle', color: group.getAttribute('stroke'),
          width: Number(group.getAttribute('stroke-width')) / Math.min(box.width, box.height),
          points: [{ x: x / box.width, y: y / box.height },
            { x: (x + width) / box.width, y: (y + height) / box.height }],
          rendered: group.outerHTML }
      }) : null
    }), 'native rectangle rendered in working frame')
    assert(objects.length === 1 && objects[0].points[1].x > objects[0].points[0].x &&
      objects[0].points[1].y > objects[0].points[0].y, 'Native rectangle has no area or drawing created unexpected objects')
    assert(pointerEvents.some(e => e.type === 'pointerdown' && e.trusted && e.buttons === 1) &&
      pointerEvents.some(e => e.type === 'pointermove' && e.trusted && e.buttons === 1) &&
      pointerEvents.some(e => e.type === 'pointerup' && e.trusted && e.buttons === 0) &&
      !pointerEvents.some(e => e.type === 'pointercancel'), 'Rectangle lacks a complete trusted native pointer gesture')
    assert((await state()).entries.length === 1, 'Working rectangle created a staged entry before explicit Add')
    await screenshot(`${scope}-input-native-rectangle-working`)
    return { geometry, objects, pointerEvents, status: 'native-draw-verified' }
  }
  // Measuring a Range does not change the live native Selection.
  const textPoint = async (entryId, offset, edge) => {
    const selector = fieldSelector(entryId)
    await wait(() => driver.find(selector), `visible modal description ${entryId}`)
    await driver.paint()
    const zoom = await driver.main(
      (id) => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.getZoomFactor(),
      driver.getWindowId(),
    )
    return ev(
      (selector, entryId, offset, edge, zoom) => {
        const matches = [...document.querySelectorAll(selector)].filter((e) => e.getClientRects().length)
        if (matches.length !== 1) throw Error(`Expected one live modal description ${entryId}; got ${matches.length}`)
        const field = matches[0], host = field.closest('.video-annotation-session-input__body')
        if (field.closest('[inert]')) throw Error(`Modal description is inert: ${entryId}`)
        const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT),
          nodes = []
        for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node)
        const length = nodes.reduce((n, node) => n + node.textContent.length, 0)
        if (!length || offset < 0 || offset > length) throw Error(`Invalid native text offset ${offset}/${length}`)
        const before = edge === 'before' && offset < length
        let remaining = before ? offset : Math.max(0, offset - 1),
          target
        for (const node of nodes) {
          if (remaining < node.textContent.length) {
            target = node
            break
          }
          remaining -= node.textContent.length
        }
        const range = document.createRange()
        range.setStart(target, remaining)
        range.setEnd(target, remaining + 1)
        const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0)
        const attempts = [], seen = new Set()
        const nativePixel = (value) => Math.round(value * zoom) / zoom
        for (const rect of rects) {
          // Inline glyph hit boxes can belong to the segment/body rather than
          // the description span. Read Chromium's caret as well as the hit;
          // never accept a separator or another field just because it is nearby.
          for (const fraction of [.15, .3, .4, .05, .49]) {
            for (const vertical of [.5, .4, .6]) {
              const x = nativePixel(before ? rect.left + rect.width * fraction : rect.right - rect.width * fraction)
              const y = nativePixel(rect.top + rect.height * vertical)
              const key = `${x}:${y}`
              if (seen.has(key)) continue
              seen.add(key)
              const hit = document.elementFromPoint(x, y)
              const caret = document.caretPositionFromPoint?.(x, y)
              const caretRange = caret ? null : document.caretRangeFromPoint?.(x, y)
              const node = caret?.offsetNode ?? caretRange?.startContainer
              const nodeOffset = caret?.offset ?? caretRange?.startOffset
              let textOffset
              if (node && field.contains(node)) {
                const prefix = document.createRange()
                prefix.selectNodeContents(field)
                prefix.setEnd(node, nodeOffset)
                textOffset = prefix.toString().length
              } else if (node) {
                const element = node instanceof Element ? node : node.parentElement
                if (element?.closest('[data-entry-id]') === field.closest('[data-entry-id]') &&
                  !element?.closest('[data-annotation-tag]')) {
                  const point = document.createRange(); point.setStart(node, nodeOffset); point.collapse(true)
                  const start = document.createRange(); start.selectNodeContents(field); start.collapse(true)
                  const end = document.createRange(); end.selectNodeContents(field); end.collapse(false)
                  const between = document.createRange()
                  if (point.compareBoundaryPoints(Range.START_TO_START, end) >= 0) {
                    between.setStart(field, 0); between.setEnd(node, nodeOffset)
                    if (between.toString() === field.textContent) textOffset = length
                  } else if (point.compareBoundaryPoints(Range.START_TO_START, start) <= 0) {
                    between.setStart(node, nodeOffset); between.setEnd(field, 0)
                    if (!between.toString()) textOffset = 0
                  }
                }
              }
              const reachable = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight &&
                !!hit && host.contains(hit) && !hit.closest('button,input,textarea,select,[inert]')
              const detail = { x, y, reachable, textOffset,
                hit: hit?.outerHTML.slice(0, 400),
                caretEntryId: (node instanceof Element ? node : node?.parentElement)
                  ?.closest('[data-annotation-description]')?.dataset.annotationDescription,
                caretSegmentId: (node instanceof Element ? node : node?.parentElement)
                  ?.closest('[data-entry-id]')?.dataset.entryId,
                equivalentBoundary: node && !field.contains(node) && textOffset !== undefined,
                caretNodeOffset: nodeOffset }
              attempts.push(detail)
              if (reachable && textOffset === offset) return {
                x, y, entryId, offset, selector, zoom, rect: rect.toJSON(), nativeCaret: detail,
              }
            }
          }
        }
        throw Error(`Native text endpoint is clipped/occluded or has a different caret: ${entryId}:${offset}; ` +
          JSON.stringify({ selector, field: field.getBoundingClientRect().toJSON(),
            host: host.getBoundingClientRect().toJSON(), glyphs: rects.map(r => r.toJSON()), attempts }))
      },
      selector,
      entryId,
      offset,
      edge,
      zoom,
    )
  }
  const selectText = async (firstId, from, lastId, to) => {
    const start = await textPoint(firstId, from, 'before'),
      end = await textPoint(lastId, to, 'after')
    const events = [
      { type: 'mouseMove', x: start.x, y: start.y },
      { type: 'mouseDown', button: 'left', clickCount: 1, x: start.x, y: start.y },
    ]
    for (let n = 1; n <= 12; n++)
      events.push({
        type: 'mouseMove',
        x: start.x + ((end.x - start.x) * n) / 12,
        y: start.y + ((end.y - start.y) * n) / 12,
        modifiers: ['leftButtonDown'],
      })
    events.push({ type: 'mouseUp', button: 'left', clickCount: 1, x: end.x, y: end.y })
    await driver.input(events)
    const selected = await state()
    assert(
      selected.selection &&
        !selected.selection.collapsed &&
        selected.selection.start.entryId === firstId &&
        selected.selection.start.offset === from &&
        selected.selection.end.entryId === lastId &&
        selected.selection.end.offset === to,
      `Native drag selected different endpoints: ${JSON.stringify(selected.selection)}`,
    )
    return { start, end, selected }
  }
  const assertEntries = async (expected, label) => {
    const actual = await state()
    assert(JSON.stringify(actual.entries) === JSON.stringify(expected), `${label}: ${JSON.stringify(actual.entries)}`)
    assert(!actual.pending, `${label} unexpectedly wrote an unadded draft`)
    return actual
  }
  publish()
  try {
    if (config.baseline) throw Error('This scenario requires current scoped sessions, not legacy media windows')
    result.capabilities = await driver.main(
      (options) => {
        const audit = globalThis.__mediaInAppAudit,
          app = audit?.electron?.app
        const path = process.getBuiltinModule('path')
        const same = (a, b) => !!a && !!b && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
        if (
          !app ||
          !same(app.getPath('userData'), options.profile) ||
          !same(process.env.HOODMAGIC_PROVIDER_CHAIN_FIXTURE, options.fixtureFile) ||
          !process.argv.includes('--provider-chain-test')
        )
          throw Error('Run-owned isolated profile/transport could not be proved')
        // Preserve the pre-run clipboard BEFORE native Ctrl+C changes it.
        const clipboard = audit.electron.clipboard
        if (!audit.clipboard)
          audit.clipboard = clipboard.availableFormats().map((format) => [format, clipboard.readBuffer(format)])
        return { pid: process.pid, profile: app.getPath('userData'), isPackaged: app.isPackaged }
      },
      { profile: config.profile, fixtureFile: config.fixtureFile },
    )
    observe(
      'input-owned-profile',
      'Passed',
      'Native input limited to this run-owned actual App/profile',
      result.capabilities,
    )
  } catch (error) {
    for (const id of ids) observe(id, 'Blocked', `Input scenario not attempted: ${error.message}`)
    result.finishedAt = new Date().toISOString()
    publish()
    return result
  }

  for (const scope of ['chat', 'canvas']) {
    const evidence = { status: 'Unrun', checkpoints: {} }
    result.scopes[scope] = evidence
    const beforeCounts = counts(),
      beforeRecords = records().length
    let current, original, baselineGraph, firstId, secondId
    const expected = () => evidence.expected
    let blockedBy
    try {
      for (const phase of phases) {
        const id = `${scope}-input-${phase}`
        if (blockedBy) {
          observe(id, 'Blocked', `Dependent scenario stopped after ${blockedBy}`)
          continue
        }
        const passed = await check(
          id,
          {
            'second-entry-native-add':
              'Same one-entry source journal; native aligned hit-layer rectangle then explicit Add creates a second stable local entry',
            'cross-entry-native-copy-edit-undo-redo':
              'Native cross-entry selection/clipboard copy/replacement and Ctrl+Z/Ctrl+Y restore stable entries',
            'native-paste-and-explicit-delete':
              'Native clipboard paste preserves IDs; explicit entry delete/annotation Undo/Redo preserve complete frames',
            'two-frame-main-save-reopen':
              'Native Save, same source preview -> edit reopen, scoped Main load proves both frames and latest text',
          }[phase],
          async () => {
            if (phase === 'second-entry-native-add') {
              await closeClean()
              const opened = await sourceEdit(scope)
              current = await session(scope)
              assert(reference(current), 'Prerequisite source journal has no saved annotation reference')
              original = await scoped(scope, 'loadVideoAnnotationDocument', current.sessionId, reference(current))
              await wait(
                async () => (await state()).entries.length === original.keyframes.length,
                'existing journal annotations loaded',
              )
              assert(
                original.keyframes.length === 1,
                `Requires this run's saved one-entry source journal; got ${original.keyframes.length}`,
              )
              baselineGraph = await graph()
              await installTrace(scope)
              firstId = original.keyframes[0].entryId
              assert(firstId && (await state()).entries[0].entryId === firstId, 'UI/Main initial stable entry differs')
              evidence.initial = { session: current, document: original, opened, graph: baselineGraph }
              // Native range click at a position well away from the existing saved frame.
              const seek = await ev((timestamp) => {
                const slider = document.querySelector(
                  '.media-workspace-dialog .video-advanced-editor input[type="range"][aria-label="视频时间定位"],.media-workspace-dialog .video-advanced-editor input[type="range"][aria-label="Video time"]',
                )
                if (!slider || slider.disabled) throw Error('Native video time slider unavailable')
                const duration = Number(slider.max),
                  rect = slider.getBoundingClientRect()
                const fraction = timestamp / duration < 0.45 ? 0.7 : 0.2
                return {
                  x: rect.left + 8 + (rect.width - 16) * fraction,
                  y: rect.top + rect.height / 2,
                  duration,
                  fraction,
                }
              }, original.keyframes[0].frame.timestamp)
              await driver.point(seek.x, seek.y)
              const located = await state()
              assert(
                located.playback[0]?.paused &&
                  Math.abs(located.playback[0].currentTime - original.keyframes[0].frame.timestamp) > 0.2,
                'Native seek did not reach a distinct paused frame',
              )
              await click(`${modal} .video-annotation-session-input__add`)
              await wait(
                () => ev(() => !!document.querySelector('.media-workspace-dialog [data-video-editor-add]')),
                'explicit frame Add available',
              )
              evidence.drawing = await drawRectangle(scope)
              await click(`${modal} [data-video-editor-add]`)
              const added = await wait(async () => {
                const value = await state()
                return value.entries.length === 2 ? value : null
              }, 'two local stable entries')
              secondId = added.entries.find((entry) => entry.entryId !== firstId)?.entryId
              assert(secondId && secondId !== firstId, 'Second Add did not create a distinct stable entryId')
              evidence.drawnEntryId = secondId
              assert(added.entries[1].entryId === secondId,
                'New drawn frame must be the second displayed entry for cross-entry delete/Undo coverage')
              await click(fieldSelector(secondId))
              await type(`SECOND-${scope}-right`)
              const initialFirst = added.entries.find((e) => e.entryId === firstId).description
              assert(initialFirst, 'Prerequisite saved first description is empty')
              await selectText(firstId, 0, firstId, initialFirst.length)
              await type(`FIRST-${scope}-left`)
              evidence.expected = (await state()).entries
              assert(
                expected().length === 2 && expected().every((e) => e.description),
                'Native typing did not populate both entries',
              )
              // Use actual display order when the new requested time precedes the existing one.
              firstId = expected()[0].entryId
              secondId = expected()[1].entryId
              evidence.entryIds = [firstId, secondId]
              evidence.stagedObjectBaseline = await stagedObjects()
              assert(evidence.stagedObjectBaseline[1].objects.length === 1,
                'Explicit Add omitted the working rectangle from the second thumbnail')
              evidence.checkpoints.add = { seek, located, state: await state() }
              assert((await graph()).nodes.length === baselineGraph.nodes.length, 'Add created another Canvas target')
              await screenshot(`${scope}-input-two-local-entries`)
            } else if (phase === 'cross-entry-native-copy-edit-undo-redo') {
              const first = expected()[0],
                second = expected()[1]
              const drag = await selectText(firstId, 4, secondId, 6)
              await key('C', ['control'])
              const copied = await driver.main(() => globalThis.__mediaInAppAudit.electron.clipboard.readText())
              assert(
                copied.includes(first.description.slice(4)) &&
                  copied.includes(second.description.slice(0, 6)) &&
                  /视频帧标注|Video frame annotation/.test(copied),
                'Native Copy omitted selected descriptions or immutable time label',
              )
              evidence.copied = copied
              await screenshot(`${scope}-input-native-cross-selection`)
              await type('X')
              const edited = await state()
              assert(
                edited.entries.length === 1 &&
                  edited.entries[0].entryId === firstId &&
                  edited.entries[0].description === `${first.description.slice(0, 4)}X`,
                'Cross-entry replacement did not apply the explicit tag/text selection atomically',
              )
              const editedObjects = await assertObjects([evidence.stagedObjectBaseline[0]],
                'Cross-entry replacement removed the explicitly selected frame/rectangle')
              await key('Z', ['control'])
              const undone = await assertEntries(expected(), 'Cross-entry Undo')
              const undoneObjects = await assertObjects(evidence.stagedObjectBaseline, 'Cross-entry Undo restored complete frame/rectangle')
              await key('Y', ['control'])
              await assertEntries(edited.entries, 'Cross-entry Redo')
              const redoneObjects = await assertObjects(editedObjects, 'Cross-entry Redo')
              await key('Z', ['control'])
              await assertEntries(expected(), 'Final cross-entry Undo')
              const restoredObjects = await assertObjects(evidence.stagedObjectBaseline, 'Final cross-entry Undo')
              evidence.checkpoints.cross = { drag, copied, edited, undone, editedObjects, undoneObjects, redoneObjects, restoredObjects }
            } else if (phase === 'native-paste-and-explicit-delete') {
              const position = await textPoint(secondId, expected()[1].description.length, 'after')
              await driver.point(position.x, position.y)
              const caret = await state()
              assert(
                caret.selection?.collapsed &&
                  caret.selection.start.entryId === secondId &&
                  caret.selection.start.offset === expected()[1].description.length,
                'Native paste caret is not at the second description end',
              )
              const beforePaste = structuredClone(expected())
              await driver.paste(evidence.copied)
              evidence.expected = beforePaste.map((entry) =>
                entry.entryId === secondId ? { ...entry, description: entry.description + evidence.copied } : entry,
              )
              const pasted = await assertEntries(expected(), 'Native plaintext paste')
              await assertObjects(evidence.stagedObjectBaseline, 'Paste preserved frame/rectangle')
              await key('Z', ['control'])
              await assertEntries(beforePaste, 'Paste Undo')
              await assertObjects(evidence.stagedObjectBaseline, 'Paste Undo preserved frame/rectangle')
              await key('Y', ['control'])
              await assertEntries(expected(), 'Paste Redo')
              await assertObjects(evidence.stagedObjectBaseline, 'Paste Redo preserved frame/rectangle')
              await type('!')
              evidence.expected = expected().map((entry) =>
                entry.entryId === secondId ? { ...entry, description: `${entry.description}!` } : entry,
              )
              await assertEntries(expected(), 'Latest native suffix')
              await click(`${modal} .video-annotation-session-input__stack`)
              await click(`${modal} .video-annotation-session-input__list > div:nth-child(2) button`, undefined, 1)
              const deleted = await assertEntries([expected()[0]], 'Explicit second-entry delete')
              const deletedObjects = await assertObjects([evidence.stagedObjectBaseline[0]], 'Explicit delete removed selected frame/rectangle')
              await click(`${modal} .video-advanced-editor__tools button`, ['撤销标注', 'Undo annotation'])
              const restored = await assertEntries(expected(), 'Explicit delete Undo')
              const undoneObjects = await assertObjects(evidence.stagedObjectBaseline, 'Explicit delete Undo restored frame/rectangle')
              await click(`${modal} .video-advanced-editor__tools button`, ['重做标注', 'Redo annotation'])
              await assertEntries(deleted.entries, 'Explicit delete Redo')
              const redoneObjects = await assertObjects(deletedObjects, 'Explicit delete Redo')
              await click(`${modal} .video-advanced-editor__tools button`, ['撤销标注', 'Undo annotation'])
              await assertEntries(expected(), 'Final explicit delete Undo')
              const restoredObjects = await assertObjects(evidence.stagedObjectBaseline, 'Final explicit delete Undo')
              evidence.checkpoints.pasteDelete = { caret, pasted, deleted, restored, deletedObjects, undoneObjects, redoneObjects, restoredObjects }
              await screenshot(`${scope}-input-paste-delete-undo-restored`)
            } else {
              assert(
                (await graph()).nodes.length === baselineGraph.nodes.length,
                'Input operations created a Canvas node',
              )
              const finalPoint = await textPoint(secondId, expected()[1].description.length, 'after')
              await driver.point(finalPoint.x, finalPoint.y)
              await type('Z')
              evidence.expected = expected().map((entry) =>
                entry.entryId === secondId ? { ...entry, description: `${entry.description}Z` } : entry,
              )
              await click(`${modal} [data-video-editor-save]`)
              await wait(
                () => ev(() => !document.querySelector('.media-workspace-dialog .video-advanced-editor')),
                'Main accepted two-frame Save',
                30000,
              )
              await closeClean()
              await sourceEdit(scope)
              const reopened = await session(scope)
              assert(
                reopened.sessionId !== current.sessionId && reference(reopened),
                'Reopen did not create a fresh session with a saved document',
              )
              const document = await scoped(
                scope,
                'loadVideoAnnotationDocument',
                reopened.sessionId,
                reference(reopened),
              )
              // Documents are immutable content hashes; edited content gets a new ID.
              assert(
                reference(reopened).id !== reference(current).id &&
                  reference(reopened).version > reference(current).version &&
                  reference(reopened).sourceRevision === reference(current).sourceRevision,
                'Two-frame Save did not publish a new immutable version or changed source identity',
              )
              const rows = [...document.keyframes]
                .sort((a, b) => a.frame.timestamp - b.frame.timestamp)
                .map((frame) => ({ entryId: frame.entryId, description: frame.description ?? '' }))
              assert(
                JSON.stringify(rows) === JSON.stringify(expected()),
                'Scoped Main load lost one of the stable entries or latest text',
              )
              assert(
                document.keyframes.length === 2 &&
                  new Set(document.keyframes.map((frame) => frame.frame.id)).size === 2 &&
                  document.keyframes.every(
                    (frame) => frame.frame.sourceRevision === reference(reopened).sourceRevision,
                  ),
                'Main did not persist two distinct real frames',
              )
              assert(
                JSON.stringify(document.source) === JSON.stringify(original.source),
                'Saved annotations changed the primary source identity',
              )
              const originalEntry = document.keyframes.find((e) => e.entryId === original.keyframes[0].entryId)
              const frameIdentity = (frame) => ({
                id: frame.id,
                sourceRevision: frame.sourceRevision,
                timestamp: frame.timestamp,
                requestedTimestamp: frame.requestedTimestamp,
                width: frame.width,
                height: frame.height,
                durationSeconds: frame.durationSeconds,
              })
              assert(
                JSON.stringify(frameIdentity(originalEntry.frame)) ===
                  JSON.stringify(frameIdentity(original.keyframes[0].frame)) &&
                  JSON.stringify(originalEntry.objects) === JSON.stringify(original.keyframes[0].objects),
                'Text/delete Undo changed the original frame or annotation objects',
              )
              const drawnEntry = document.keyframes.find(entry => entry.entryId === evidence.drawnEntryId)
              assert(drawnEntry?.objects.length >= 1, 'Main save/reopen omitted the drawn second-frame objects')
              for (const observed of evidence.drawing.objects) {
                const savedObject = drawnEntry.objects.find(object => object.id === observed.id)
                assert(savedObject?.type === 'rectangle' && savedObject.color === observed.color &&
                  Math.abs(savedObject.width - observed.width) < 1e-7 &&
                  savedObject.points.length === observed.points.length &&
                  savedObject.points.every((point, index) =>
                    Math.abs(point.x - observed.points[index].x) < 1e-7 &&
                    Math.abs(point.y - observed.points[index].y) < 1e-7),
                `Main save/reopen changed the native rectangle: ${JSON.stringify({ observed, savedObject })}`)
              }
              await wait(
                async () => JSON.stringify((await state()).entries) === JSON.stringify(expected()),
                'both persisted descriptions rendered on reopen',
              )
              const reopenedObjects = await assertObjects(evidence.stagedObjectBaseline, 'Reopened Main document restored complete frame/rectangle')
              const afterGraph = await graph(),
                target = current.targetNodeId || current.target?.nodeId
              assert(
                afterGraph.nodes.length === baselineGraph.nodes.length,
                'Saving a second frame created a second derived target',
              )
              if (scope === 'canvas') {
                assert(
                  target && (reopened.targetNodeId || reopened.target?.nodeId) === target,
                  'Canvas source journal changed its existing target',
                )
                assert(
                  JSON.stringify(afterGraph.nodes.find((n) => n.id === target)?.data?.annotationDocument) ===
                    JSON.stringify(reference(reopened)),
                  'Canvas target reference differs from the reopened annotation document',
                )
              }
              const journal =
                scope === 'chat'
                  ? await ev(
                      (id, source) =>
                        window.videoTool.readChatVideoOperationDraft({
                          workspaceItemId: id,
                          source,
                        }),
                      setup.chat.id,
                      current.source,
                    )
                  : afterGraph.nodes.find((n) => n.id === target)
              if (scope === 'chat')
                assert(
                  JSON.stringify(journal.draft?.annotationDocument) === JSON.stringify(reference(reopened)),
                  'Chat durable operation journal did not persist the two-frame reference',
                )
              assert(
                reopened.draft.operationDraft.prompt === current.draft.operationDraft.prompt,
                'Per-frame text leaked into the external overall prompt',
              )
              const providerRequests = records().slice(beforeRecords)
              assert(
                counts().generation === beforeCounts.generation &&
                  counts().uploads === beforeCounts.uploads &&
                  !providerRequests.some((row) => row.method === 'POST' || row.method === 'PUT'),
                'Annotation input/Save generated or uploaded media',
              )
              const events = await ev(() => globalThis.__mediaTwoEntryEvents || [])
              assert(
                events.some((e) => e.type === 'copy' && e.trusted) &&
                  events.some((e) => e.type === 'paste' && e.trusted) &&
                  events.some((e) => e.type === 'beforeinput' && e.trusted && e.inputType === 'insertText'),
                'Copy/paste/edit evidence lacks trusted native events',
              )
              evidence.saved = {
                reopened,
                reference: reference(reopened),
                document,
                journal,
                graph: afterGraph,
                providerRequests,
                ui: await state(),
                events,
                drawnEntry,
                reopenedObjects,
              }
              await screenshot(`${scope}-input-two-frame-main-reopened`)
              write(`${scope}-input-two-frame-main-readback`, evidence)
            }
            publish()
            return {
              entryIds: evidence.entryIds,
              checkpoint: phase,
              evidence: `${scope}-input-two-frame-main-readback.json`,
            }
          },
        )
        if (!passed) blockedBy = id
        publish()
      }
    } finally {
      evidence.events = await ev(() => {
        globalThis.__mediaTwoEntryTraceCleanup?.()
        return globalThis.__mediaTwoEntryEvents || []
      }).catch(() => [])
      const scopeRows = report.observations.filter((row) => phases.some((p) => row.id === `${scope}-input-${p}`))
      evidence.status = scopeRows.some((row) => row.status === 'Failed')
        ? 'Failed'
        : scopeRows.some((row) => row.status === 'Blocked')
          ? 'Blocked'
          : scopeRows.length === phases.length && scopeRows.every((row) => row.status === 'Passed')
            ? 'Passed'
            : 'Unrun'
      write(`${scope}-input-scenario-detail`, evidence)
      await closeClean().catch((error) => {
        evidence.cleanupError = error.message
      })
      publish()
    }
  }
  result.finishedAt = new Date().toISOString()
  publish()
  return result
}

module.exports = { run }
