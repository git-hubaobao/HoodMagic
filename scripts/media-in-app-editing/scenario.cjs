'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const { seed } = require('./fixtures.cjs')
const { resolveOptionalAuditInput } = require('../lib/audit-reference-inputs.cjs')
const assert = (value, message) => { if (!value) throw Error(message) }
const hostSelector = '.media-workspace-dialog'
const editorSelector = '.video-annotation-session-input__body'

function recordSeparateEvidence(config, report, observe) {
  const componentFile = resolveOptionalAuditInput(config.root, config.componentEvidence, 'Component evidence')
  if (componentFile) {
    const content = fs.readFileSync(componentFile, 'utf8'), result = JSON.parse(content)
    const requiredChecks = [
      'saveFailureKeepsTextAndDoesNotCallHost',
      'saveSnapshotIncludesCompositionFinalCharacter',
      'saveRetryKeepsIdentityAndExternalPrompt',
    ]
    const good = requiredChecks.every(name => result.checks?.[name] === true)
    const metadata = {
      file: componentFile, exists: true, sha256: createHash('sha256').update(content).digest('hex'),
      recordedAt: fs.statSync(componentFile).mtime.toISOString(),
      evidenceClass: 'explicit separate Electron component report; not full-App runtime',
      checks: Object.fromEntries(requiredChecks.map(name => [name, result.checks?.[name] ?? null])),
    }
    report.relatedEvidence.push({ ...metadata, contents: content })
    observe('save-failure-retention', good ? 'Passed' : 'Failed', 'Explicit separate component checks', metadata)
  } else observe('save-failure-retention', 'Unrun', 'No optional --component-evidence supplied; no previous run is reused')

  const mainLog = resolveOptionalAuditInput(config.root, config.mainTestsLog, 'Main test log')
  if (mainLog) {
    const log = fs.readFileSync(mainLog, 'utf8')
    const targetedPassed = /[✓√][^\r\n]*MediaSessions\.test\.ts\s*\(\d+ tests?\)/u.test(log)
    const detail = {
      file: mainLog, exists: true, sha256: createHash('sha256').update(log).digest('hex'),
      recordedAt: fs.statSync(mainLog).mtime.toISOString(),
      evidenceClass: 'explicit separate Main test log; not a second actual App window',
      aggregateHasFailures: /Test Files\s+\d+\s+failed/u.test(log),
    }
    report.relatedEvidence.push({ ...detail, contents: log })
    observe('another-owner-trust', targetedPassed ? 'Passed' : 'Blocked',
      targetedPassed ? 'Targeted MediaSessions tests passed in explicit separate log; aggregate failures retained'
        : 'Explicit Main log does not establish targeted foreign-owner test result', detail)
  } else observe('another-owner-trust', 'Unrun', 'No optional --main-tests-log supplied; no previous run is reused')
}

async function run(config, driver, media, report) {
  const { evaluate: ev, click, key, type, wait, capture, delay } = driver
  const observe = (id, status, reason, detail) => {
    const row = { id, status, reason, ...(detail === undefined ? {} : { detail }) }
    report.observations.push(row)
    console.log(`${id} ${status}: ${reason}`)
    fs.writeFileSync(path.join(config.output, 'progress.json'), JSON.stringify(report, null, 2))
    return row
  }
  const check = async (id, reason, action) => {
    try { const detail = await action(); observe(id, 'Passed', reason, detail); return true }
    catch (error) {
      const name = `failed-${id.replace(/[^a-zA-Z0-9-]/g, '-')}`
      await capture(name).catch(() => {})
      const state = await ev(() => ({ text: document.body.innerText,
        dialogs: [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].map(e => e.outerHTML) })).catch(() => null)
      fs.writeFileSync(path.join(config.output, `${name}.json`), JSON.stringify(state, null, 2))
      observe(id, 'Failed', `${reason}: ${error.message}`, { capture: `${name}.png`, state: `${name}.json` })
      if (config.failFast) throw error
      return false
    }
  }
  const records = () => fs.existsSync(config.requestLog) ? fs.readFileSync(config.requestLog, 'utf8')
    .split(/\r?\n/).filter(Boolean).map(x => JSON.parse(x)) : []
  const counts = () => ({ requests: records().length, generation: records().filter(x => x.method === 'POST').length,
    uploads: records().filter(x => x.method === 'PUT').length })
  const screenshot = async name => {
    const file = await capture(name)
    const geometry = await ev(() => {
      const rect = e => e ? e.getBoundingClientRect().toJSON() : null
      const host = document.querySelector('.media-workspace-dialog')
      const media = host?.querySelector('video,.image-mask-editor__source,.media-preview__image')
      const style = e => {
        if (!e) return null
        const s = getComputedStyle(e)
        return { background: s.backgroundColor, padding: s.padding, width: s.width, height: s.height }
      }
      const actionGeometry = e => {
        const r = e.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
        return { label: e.getAttribute('aria-label') || e.textContent.trim(), rect: r.toJSON(),
          disabled: !!e.disabled, reachable: r.x >= 0 && r.y >= 0 && r.right <= innerWidth &&
            r.bottom <= innerHeight && e.contains(hit) }
      }
      return { viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
        theme: document.documentElement.dataset.theme, language: document.documentElement.lang,
        host: rect(host), media: rect(media),
        natural: media?.tagName === 'VIDEO' ? { width: media.videoWidth, height: media.videoHeight }
          : media?.tagName === 'IMG' ? { width: media.naturalWidth, height: media.naturalHeight } : null,
        annotation: rect(host?.querySelector('.video-annotation-canvas')),
        prompt: rect(host?.querySelector('.image-mask-editor__prompt-dock,.media-composer')),
        promptStyle: style(host?.querySelector('textarea,.video-annotation-session-input__body')),
        tools: rect(host?.querySelector('.image-mask-editor__tools,.video-advanced-editor__tools')),
        protectedControls: [...(host?.querySelectorAll(
          '.image-mask-editor__tools button,.image-mask-editor__tools input,' +
          '.video-advanced-editor__tools button,.video-advanced-editor__tools input,' +
          '.video-annotation-timebar button,.video-annotation-timebar input,' +
          '[data-media-workspace-video-controls] button,[data-media-workspace-video-controls] input,' +
          '.media-composer__toolbar button,.media-composer__toolbar input',
        ) || [])].filter(e => e.getClientRects().length).map(actionGeometry),
        actions: [...(host?.querySelectorAll('button,[role="textbox"],textarea,input,summary') || [])]
          .filter(e => e.getClientRects().length).map(actionGeometry),
        active: document.activeElement?.outerHTML?.slice(0, 600),
        videos: [...document.querySelectorAll('video')].map(v => ({ paused: v.paused, currentTime: v.currentTime,
          src: v.currentSrc, playerId: v.closest('[data-player-id]')?.dataset.playerId })),
      }
    })
    report.geometry.push({ name, file, ...geometry })
    return geometry
  }
  const installTrace = async () => ev(() => {
    globalThis.__mediaInAppEvents ??= []
    if (globalThis.__mediaInAppTraceInstalled) return
    globalThis.__mediaInAppTraceInstalled = true
    const node = n => {
      if (!n) return null
      const e = n instanceof Element ? n : n.parentElement
      return { kind: n.nodeType, tag: e?.tagName, className: e?.className?.baseVal ?? e?.className,
        description: e?.closest('[data-annotation-description]')?.dataset.annotationDescription,
        draft: !!e?.closest('[data-annotation-draft]') }
    }
    for (const name of ['focusin', 'focusout', 'keydown', 'keyup', 'beforeinput', 'input',
      'compositionstart', 'compositionupdate', 'compositionend', 'paste', 'copy', 'selectionchange']) {
      document.addEventListener(name, event => {
        const host = document.querySelector('.video-annotation-session-input__body')
        if (!host || !(host.contains(event.target) || host.contains(document.activeElement) ||
          host.contains(getSelection()?.anchorNode))) return
        const selection = getSelection()
        const row = { time: performance.now(), type: name, trusted: event.isTrusted, key: event.key,
          inputType: event.inputType, data: event.data, composing: event.isComposing,
          target: node(event.target), active: node(document.activeElement),
          anchor: node(selection?.anchorNode), anchorOffset: selection?.anchorOffset,
          focus: node(selection?.focusNode), focusOffset: selection?.focusOffset,
          selectedText: selection?.toString(), entryIds: [...host.querySelectorAll('[data-entry-id]')].map(e => e.dataset.entryId),
          pending: host.querySelector('[data-annotation-draft]')?.innerText ?? null,
          bodyText: host.innerText, preventedAtCapture: event.defaultPrevented }
        globalThis.__mediaInAppEvents.push(row)
        // Microtasks can run between native capture and target listeners. A task
        // records preventDefault only after the complete dispatch has finished.
        setTimeout(() => {
          row.preventedAfterDispatch = event.defaultPrevented
          row.pendingAfterDispatch = host.querySelector('[data-annotation-draft]')?.innerText ?? null
          row.bodyAfterDispatch = host.innerText
        }, 0)
      }, true)
    }
  })
  const flushTrace = async name => {
    const events = await ev(() => globalThis.__mediaInAppEvents || [])
    const file = path.join(config.output, `${name}-events.json`)
    fs.writeFileSync(file, JSON.stringify(events, null, 2))
    return { file, eventCount: events.length,
      trustedKeydowns: events.filter(x => x.type === 'keydown' && x.trusted).length,
      preventedBeforeinputs: events.filter(x => x.type === 'beforeinput' && x.preventedAfterDispatch).length }
  }
  await wait(() => ev(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'production App ready')
  const initialSurface = await driver.surface(1266, 813, 1)
  report.initialSurface = initialSurface
  const setup = await seed(driver, media)
  report.setup = setup
  const videoTask = await wait(async () => {
    const task = await ev(id => window.videoTool.refreshVideoTask(id), setup.videoTaskId)
    if (task?.status === 'failed') throw Error(`Synthetic source task failed: ${JSON.stringify(task.error)}`)
    return task?.status === 'succeeded' && task.localFileUrl ? task : null
  }, 'synthetic video materialization', 60000)
  report.setup.videoTask = videoTask
  report.setupCounters = counts()
  await ev(() => {
    globalThis.__mediaInAppSessions = {}
    for (const scope of ['chat', 'canvas']) {
      const api = window.videoTool[scope === 'chat' ? 'chatMediaSessions' : 'canvasMediaSessions']
      api?.onSessionChanged(session => { globalThis.__mediaInAppSessions[scope] = session })
    }
  })
  const refresh = async () => {
    await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(), report.runtime.windowId)
    await wait(() => ev(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'App reloaded')
    await ev(() => {
      globalThis.__mediaInAppSessions = {}
      for (const scope of ['chat', 'canvas']) {
        window.videoTool[scope === 'chat' ? 'chatMediaSessions' : 'canvasMediaSessions']
          ?.onSessionChanged(session => { globalThis.__mediaInAppSessions[scope] = session })
      }
    })
  }
  const activate = async scope => {
    driver.useWindow(report.runtime.windowId)
    const title = await ev(async id => (await window.videoTool.getSessionState()).workspaceItems.find(x => x.id === id)?.title,
      setup[scope].id)
    assert(title, `Fixture ${scope} workspace no longer exists`)
    if (!await driver.find('.workspace-item-select', [title])) {
      // Fixture setup uses public Main APIs; reloading only projects their persisted result.
      await ev(id => window.videoTool.setActiveWorkspaceItem(id), setup[scope].id)
      await refresh()
    }
    await wait(() => driver.find('.workspace-item-select', [title]), `persisted sidebar entry ${title}`, 30000)
    await click('.workspace-item-select', [title])
    await wait(() => ev(scope => scope === 'chat' ? !!document.querySelector('.dream-task-card,.image-task-card')
      : !!document.querySelector('.react-flow__node'), scope), `${scope} rendered entries`, 30000)
    if (scope === 'canvas' && await driver.find('.react-flow__controls-fitview')) {
      await click('.react-flow__controls-fitview')
      await delay(180)
    }
  }
  const open = async (scope, kind, mode = 'edit', imageIndex = 0) => {
    await activate(scope)
    if (!config.baseline) await ev(scope => { delete globalThis.__mediaInAppSessions[scope] }, scope)
    const windowsBefore = await driver.windows()
    const graphBefore = await ev(id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
    if (scope === 'chat') {
      if (kind === 'video') {
        if (mode === 'preview') await click('.chat-inline-video__preview', undefined, 0)
        else {
          await click('button', ['视频更多操作', 'More video actions'])
          await click('[role="menu"] button,[role="menuitem"]', ['编辑视频', 'Edit video'])
        }
      } else if (mode === 'preview') {
        const artifactId = report.setup.imageArtifacts[imageIndex]?.id
        assert(artifactId, `Missing source image artifact index ${imageIndex}`)
        await click(`.image-task-card li[data-artifact-id="${artifactId}"] .image-task-card__open-preview`)
      }
      else {
        const artifactId = report.setup.imageArtifacts[imageIndex]?.id
        assert(artifactId, `Missing source image artifact index ${imageIndex}`)
        const actionSelector = `.image-task-card li[data-artifact-id="${artifactId}"] .image-task-card__output-actions button`
        const labels = ['图片更多操作', 'More image actions']
        const target = await driver.find(actionSelector, labels)
        if (target && !target.point) {
          // At small zoomed viewports the nearest scroll position can put a
          // source action beneath the floating scroll-to-bottom control.
          // Scroll that same pinned action to the start, then retain the real
          // hit test and native click; never invoke its handler through JS.
          await ev(selector => {
            document.querySelector(selector)?.scrollIntoView({ block: 'start', inline: 'nearest' })
          }, actionSelector)
          await delay(120)
        }
        await click(actionSelector, labels)
        await click('[role="menu"] button,[role="menuitem"]', ['编辑图片', 'Edit image'])
      }
    } else {
      const nodeSelector = `.react-flow__node[data-id="${setup.nodeIds[kind]}"]`
      if (mode === 'preview') await click(`${nodeSelector} [data-media-viewer-trigger="${kind}"]`)
      else {
        // Direct edit uses a pre-existing fixed-input editor, never a context
        // command that explicitly creates an edit branch before this audit.
        await click(`.react-flow__node[data-id="${setup.editorNodeIds[kind]}"] .workflow-image-editor-trigger`)
      }
    }
    let child
    if (config.baseline) {
      child = await wait(async () => (await driver.windows()).find(w =>
        scope === 'chat' ? /\/media-window.html/.test(w.url) : /\/canvas-media-window.html/.test(w.url)),
      'legacy media window baseline', 20000)
      driver.useWindow(child.id)
    } else {
      await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog')), 'actual in-app Host mount', 20000)
    }
    await wait(() => ev((kind, mode) => !!document.querySelector(mode === 'preview' ? '.media-preview'
      : kind === 'image' ? '.image-mask-editor' : '.video-advanced-editor'), kind, mode), `${kind} ${mode} actual DOM`)
    await wait(() => ev((kind, mode) => {
      const media = document.querySelector(mode === 'preview' ? '.media-preview video,.media-preview img'
        : kind === 'image' ? '.image-mask-editor__source' : '.video-advanced-editor video')
      return media && (media.tagName === 'VIDEO' ? media.readyState >= 2 && media.videoWidth > 0
        : media.complete && media.naturalWidth > 0)
    }, kind, mode), 'actual media decode', 30000)
    const windowsAfter = await driver.windows()
    const graphAfter = await ev(id => window.videoTool?.getWorkflowForCanvasItem(id), setup.canvas.id)
    return { scope, kind, mode, imageIndex, windowsBefore, windowsAfter, graphBefore, graphAfter, child }
  }
  const session = async scope => {
    if (config.baseline) return ev(() => (window.chatMediaWindow || window.canvasMediaWindow).readSession())
    const observed = await wait(() => ev(scope => globalThis.__mediaInAppSessions?.[scope], scope), 'observed scoped session event')
    // Session events establish identity. Read Main's latest snapshot rather than
    // assuming asynchronous preview/edit/save notifications already arrived.
    return ev((scope, id) => window.videoTool[scope === 'chat' ? 'chatMediaSessions' : 'canvasMediaSessions'].readSession(id),
      scope, observed.sessionId)
  }
  const scoped = (scope, method, sessionId, ...args) => config.baseline
    ? ev((method, args) => (window.chatMediaWindow || window.canvasMediaWindow)[method](...args), method, args)
    : ev((scope, method, id, args) => window.videoTool[scope === 'chat' ? 'chatMediaSessions' : 'canvasMediaSessions'][method](id, ...args),
      scope, method, sessionId, args)
  const closeClean = async () => {
    if (config.baseline) {
      const id = driver.getWindowId()
      await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id)?.destroy(), id)
      driver.useWindow(report.runtime.windowId)
    } else {
      for (let n = 0; n < 7 && await ev(() => !!document.querySelector('.media-workspace-dialog')); n++) {
        // Failed-case recovery still uses the visible leave decision. Never
        // mutate an editor/controller or silently bypass its lifecycle.
        if (await driver.find('[role="alertdialog"] button', ['放弃未保存更改', 'Discard unsaved edits', '放弃修改', 'Discard changes'])) {
          await click('[role="alertdialog"] button', ['放弃未保存更改', 'Discard unsaved edits', '放弃修改', 'Discard changes'])
        } else await key('Escape')
        await delay(100)
      }
      await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'media close without closing App')
    }
  }
  const inputState = () => ev(() => {
    const host = document.querySelector('.video-annotation-session-input__body')
    const pending = host?.querySelector('[data-annotation-draft]')
    const legacyHint = host?.querySelector('.video-annotation-session-input__empty')
    const s = getSelection()
    return { entries: [...(host?.querySelectorAll('[data-entry-id]') || [])].map(e => ({ id: e.dataset.entryId,
      description: e.querySelector('[data-annotation-description]')?.innerText ?? '' })),
      pending: pending?.innerText.replace(/\r\n?/g, '\n') ?? null,
      body: host?.innerText, legacyHint: legacyHint?.innerText, focused: document.activeElement === host,
      selection: { anchorOffset: s?.anchorOffset, focusOffset: s?.focusOffset, text: s?.toString() },
      video: [...document.querySelectorAll('.video-advanced-editor video')].map(v => ({ paused: v.paused, time: v.currentTime })),
      placeholder: pending ? {
        content: getComputedStyle(pending, '::before').content,
        visibility: getComputedStyle(pending, '::before').visibility,
        opacity: getComputedStyle(pending, '::before').opacity,
      } : null }
  })
  const assertNoImplicitWrites = async (scope, before, initialGraph) => {
    assert(counts().generation === before.generation && counts().uploads === before.uploads,
      'Typing/Add caused generation or upload')
    if (scope === 'canvas') {
      const graph = await ev(id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
      assert(graph.nodes.length === initialGraph.nodes.length, 'Typing/Add created a derived node')
    }
  }
  const zero = async scope => {
    // Canvas zero-entry typing tests derived-save timing from a source preview.
    // Existing editor direct entry is covered independently in the eight paths.
    const opened = await open(scope, 'video', scope === 'canvas' ? 'preview' : 'edit')
    if (scope === 'canvas') {
      await click('.media-preview__actions button', ['编辑视频', 'Edit video'])
      await wait(() => ev(() => !!document.querySelector('.video-advanced-editor')), 'Canvas preview-to-edit')
    }
    await installTrace()
    const before = await inputState()
    assert(before.entries.length === 0, 'Zero-entry reproduction must start at exactly zero, not empty descriptions')
    const baselineCounters = counts()
    await screenshot(`${scope}-zero-unfocused`)
    await click(editorSelector)
    const focused = await inputState()
    await check(`${scope}-zero-focus-placeholder`, 'Real zero entries; focus hides presented placeholder', () => {
      assert(focused.focused, 'Actual focus is not the editing host')
      assert(focused.pending === '', 'Missing empty pending field; immutable instruction is not a text draft')
      assert(!focused.legacyHint, 'Instruction remains a DOM child inside editable body')
      assert(!focused.placeholder || focused.placeholder.visibility === 'hidden' || Number(focused.placeholder.opacity) === 0 ||
        ['none', 'normal', '""', "''"].includes(focused.placeholder.content),
        'Placeholder remains visible while focused')
      return focused
    })
    await type('abc')
    const typed = await inputState()
    await check(`${scope}-zero-native-type`, 'Native keyDown/char/keyUp writes pending abc, no entries created', () => {
      assert(typed.pending === 'abc', `Pending is ${JSON.stringify(typed.pending)}; body ${JSON.stringify(typed.body)}`)
      assert(typed.entries.length === 0, 'Typing silently created an entry')
      return typed
    })
    await screenshot(`${scope}-zero-after-native-abc`)
    await key('Backspace')
    await check(`${scope}-zero-backspace`, 'Native Backspace removes final pending character', async () =>
      assert((await inputState()).pending === 'ab', 'Backspace did not yield ab'))
    await key('Home'); await key('Delete')
    await check(`${scope}-zero-delete`, 'Native Delete removes first pending character', async () =>
      assert((await inputState()).pending === 'b', 'Delete did not yield b'))
    await key('A', ['control']); await key('Backspace')
    await check(`${scope}-zero-select-clear`, 'Native Ctrl+A / Backspace leaves an editable empty pending field', async () =>
      assert((await inputState()).pending === '' && (await inputState()).entries.length === 0, 'All-clear did not leave zero entries'))
    await type('line1\nline2')
    await check(`${scope}-zero-newline`, 'Native Enter preserves pending multiline text', async () =>
      assert((await inputState()).pending === 'line1\nline2', 'Multiline text was changed/lost'))
    await key('A', ['control']); await key('Delete')
    await driver.paste('中文粘贴🙂\nend')
    await check(`${scope}-zero-paste`, 'Native clipboard paste preserves Chinese/newline; not a Windows IME test', async () =>
      assert((await inputState()).pending === '中文粘贴🙂\nend', 'Paste changed/lost characters'))
    await key('A', ['control']); await key('Backspace')
    await type('undo')
    await key('Z', ['control'])
    const undone = await inputState()
    await key('Y', ['control'])
    await check(`${scope}-zero-undo-redo`, 'Native Ctrl+Z / Ctrl+Y affects pending text, not annotations/background', async () => {
      assert(undone.pending !== 'undo', 'Ctrl+Z did not undo text')
      assert((await inputState()).pending === 'undo', 'Ctrl+Y did not restore text')
      assert((await inputState()).entries.length === 0, 'Undo created/deleted an annotation')
    })
    await key('A', ['control']); await key('Backspace')
    await type('latest-tail-Z')
    await check(`${scope}-zero-space-isolation`, 'Pending Space cannot play/pause the video', async () => {
      const beforeSpace = await inputState()
      await key('Space', [], ' ')
      const afterSpace = await inputState()
      assert(afterSpace.pending === 'latest-tail-Z ', 'Space was intercepted by background shortcut')
      assert(JSON.stringify(beforeSpace.video) === JSON.stringify(afterSpace.video), 'Space changed playback while editing text')
      await key('Backspace')
    })
    await assertNoImplicitWrites(scope, baselineCounters, opened.graphBefore)
    const trace = await flushTrace(`${scope}-zero`)
    observe(`${scope}-zero-trace`, 'Passed', 'Actual focus/selection/beforeinput/input/composition event recorder executed', trace)
    report.zeroReproduction ??= {}
    report.zeroReproduction[scope] = { before, typed, final: await inputState(), trace }
    return { opened, baselineCounters, trace, usable: typed.pending === 'abc' }
  }

  const zeroChat = await zero('chat')
  if (config.zeroOnly) {
    for (const id of ['eight-ui-entry-paths', 'save-readback', 'image-dom-parameters', 'existing-entries',
      'delete-last-entry', 'close-escape', 'same-webcontents-playback', 'size-theme-language-app-zoom',
      'source-scope-trust', 'save-failure-retention', 'packaged-entries']) {
      observe(id, 'Unrun', 'This zero-only run intentionally does not execute this scope')
    }
    if (!config.baseline && zeroChat.usable) {
      // Exercise pending-close protection but do not discard the draft to make a report.
      await check('chat-zero-escape-protection', 'Escape preserves pending text behind a top-layer leave decision', async () => {
        await key('Escape')
        assert(await ev(() => !!document.querySelector('[role="alertdialog"]')), 'Dirty Escape did not show leave protection')
        assert((await inputState()).pending === 'latest-tail-Z', 'Dirty Escape lost pending text')
      })
    }
    return
  }
  if (!zeroChat.usable) {
    observe('chat-video-save-chain', 'Blocked', 'Actual zero-entry input failed; dependent Add/save chain cannot establish correct behavior')
    await closeClean()
  }
  const saveVideo = async (scope, zeroResult) => {
    await check(`${scope}-pending-save-resolution`, 'Save explicitly resolves unadded text instead of silently saving it', async () => {
      await click('[data-video-editor-save]')
      assert(await ev(() => !!document.querySelector('.video-annotation-working-notice')), 'Unadded description not explicitly resolved')
      assert((await inputState()).pending === 'latest-tail-Z', 'Save consumed/discarded pending text')
      await click('.video-annotation-working-notice button', ['继续编辑', 'Keep editing'])
    })
    await click('.video-annotation-session-input__add')
    await wait(() => ev(() => !!document.querySelector('[data-video-editor-add]')), 'current frame working copy')
    await click('[data-video-editor-add]')
    await wait(async () => (await inputState()).entries.length === 1, 'explicit Add binds one stable entry')
    const added = await inputState()
    assert(added.entries[0].description === 'latest-tail-Z', 'Add lost or mixed pending text')
    assert(added.pending === '' || added.pending === null, 'Add did not clear pending buffer')
    await assertNoImplicitWrites(scope, zeroResult.baselineCounters, zeroResult.opened.graphBefore)
    observe(`${scope}-explicit-add-no-side-effects`, 'Passed', 'Add creates only stable local entry; no derived node, upload or generation', added)
    const selector = `[data-annotation-description="${added.entries[0].id}"]`
    await click(selector); await key('End'); await type('!')
    const expected = 'latest-tail-Z!'
    // No DOM assignment, no timer between last key and Save beyond native dispatch.
    const activeSession = await session(scope)
    await click('[data-video-editor-save]')
    await wait(() => ev(() => !document.querySelector('.video-advanced-editor')), 'Save completed/closed editor', 30000)
    driver.useWindow(report.runtime.windowId)
    const host = scope === 'chat'
      ? await ev((id, source) => window.videoTool.readChatVideoOperationDraft({ workspaceItemId: id, source }),
        setup.chat.id, activeSession.source)
      : await ev(id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
    const newNodes = scope === 'canvas' ? host.nodes.filter(n =>
      !zeroResult.opened.graphBefore.nodes.some(old => old.id === n.id)) : []
    if (scope === 'canvas') assert(newNodes.length === 1 && newNodes[0].data?.annotationDocument,
      'First valid annotation Save must create exactly one annotated target')
    const targetNodeId = scope === 'canvas' ? activeSession.targetNodeId || activeSession.target?.nodeId || newNodes[0]?.id : undefined
    const reference = scope === 'chat' ? host.draft?.annotationDocument
      : host.nodes.find(n => n.id === targetNodeId)?.data?.annotationDocument
    assert(reference, 'Saved annotation document reference absent from host')
    if (scope === 'canvas') await check('canvas-saved-target-direct-reopen', 'First saved production video target has a decoded fixed input and direct edit restores its annotation', async () => {
      await wait(() => ev(id => !!document.querySelector(`.react-flow__node[data-id="${id}"]`), targetNodeId), 'production saved target rendered')
      await click('.react-flow__controls-fitview')
      await delay(200)
      await click(`.react-flow__node[data-id="${targetNodeId}"] .workflow-image-editor-trigger`)
      await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog .video-advanced-editor')), 'saved target direct editor mounted')
      await wait(() => ev(() => {
        const v = document.querySelector('.media-workspace-dialog .video-advanced-editor video')
        return v?.readyState >= 2 && v.videoWidth > 0
      }), 'saved target fixed input decoded')
      const direct = await session('canvas')
      assert(direct.target?.kind === 'existing' && direct.target.nodeId === targetNodeId, 'Direct saved target rebound a derived destination')
      const savedDocument = await scoped('canvas', 'loadVideoAnnotationDocument', direct.sessionId, reference)
      assert(savedDocument.keyframes.length === 1 && savedDocument.keyframes[0].description === expected,
        'Direct production target lost its saved annotation')
      await screenshot('canvas-saved-target-direct-edit')
      await closeClean()
      return { targetNodeId, source: direct.source, sessionId: direct.sessionId, reference }
    })
    if (scope === 'canvas') await check('canvas-legacy-saved-target-direct-reopen', 'Old saved target without a display URL restores through fixed identity and Main original validation', async () => {
      const legacy = await ev(async (workspaceItemId, targetNodeId) => {
        const api = window.videoTool, graph = await api.getWorkflowForCanvasItem(workspaceItemId)
        const target = graph.nodes.find(n => n.id === targetNodeId)
        if (!target?.data.sourceAsset) throw Error('Saved target has no fixed embedded source')
        const sourceAsset = { ...target.data.sourceAsset }
        delete sourceAsset.previewUrl
        delete sourceAsset.publicUrl
        const oldTarget = { ...target, data: { ...target.data, sourceAsset } }
        const receipt = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id,
          expectedGraphRevision: graph.revision, operations: [{ type: 'replace_nodes', nodes: [oldTarget] }] })
        if (!receipt.ok) throw Error('Test-owned legacy display-field setup failed')
        return { oldTarget, revision: receipt.graphRevision }
      }, setup.canvas.id, targetNodeId)
      await click('.react-flow__controls-fitview')
      await delay(200)
      await click(`.react-flow__node[data-id="${targetNodeId}"] .workflow-image-editor-trigger`)
      await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog .video-advanced-editor')), 'legacy target direct edit mounted')
      await wait(() => ev(() => {
        const video = document.querySelector('.media-workspace-dialog .video-advanced-editor video')
        return video?.readyState >= 2 && video.videoWidth > 0
      }), 'legacy target Main original decoded')
      const restored = await session('canvas')
      const document = await scoped('canvas', 'loadVideoAnnotationDocument', restored.sessionId, reference)
      assert(restored.target?.kind === 'existing' && restored.target.nodeId === targetNodeId &&
        document.keyframes.length === 1 && document.keyframes[0].description === expected &&
        document.keyframes[0].entryId === added.entries[0].id, 'Legacy direct restore changed target/annotation identity')
      const evidence = { legacy, targetNodeId, source: restored.source, reference, document, session: restored }
      fs.writeFileSync(path.join(config.output, 'canvas-legacy-saved-target-readback.json'), JSON.stringify(evidence, null, 2))
      await screenshot('canvas-legacy-saved-target-direct-edit')
      await closeClean()
      return evidence
    })
    await open(scope, 'video', scope === 'canvas' ? 'preview' : 'edit')
    if (scope === 'canvas') {
      await click('.media-preview__actions button', ['编辑视频', 'Edit video'])
      await wait(() => ev(() => !!document.querySelector('.video-advanced-editor')), 'same Canvas source journal reopened')
    }
    const reopened = await session(scope)
    const document = await scoped(scope, 'loadVideoAnnotationDocument', reopened.sessionId, reference)
    const rows = document.keyframes.map(frame => ({ entryId: frame.entryId, frameId: frame.frame.id,
      timestamp: frame.frame.timestamp, description: frame.description, objects: frame.objects }))
    assert(rows.length === 1 && rows[0].description === expected, 'Last character did not survive Main persistence/reopen')
    assert(rows[0].entryId === added.entries[0].id, 'Saved stable entryId changed')
    const evidence = { scope, source: activeSession.source, targetNodeId, reference, host, rows, reopenedSession: reopened }
    report.readbacks.push(evidence)
    fs.writeFileSync(path.join(config.output, `${scope}-save-readback.json`), JSON.stringify(evidence, null, 2))
    observe(`${scope}-save-main-readback`, 'Passed', 'Last keyboard character survives Add / Save / Main load / UI reopen', evidence)
    await screenshot(`${scope}-saved-readback`)
    await check(`${scope}-clear-description-keeps-entry`, 'Description selection clear keeps stable frame/image/objects', async () => {
      await click(`.media-workspace-dialog [data-annotation-description="${added.entries[0].id}"]`)
      await key('End')
      // Native End includes the segment's trailing separator. Move back into
      // the description before selecting its exact authored characters.
      await key('Left')
      for (let i = 0; i < expected.length; i++) await key('Left', ['shift'])
      await key('Backspace')
      const state = await inputState()
      assert(state.entries.length === 1 && state.entries[0].id === added.entries[0].id &&
        state.entries[0].description === '', 'Clearing description deleted/changed the frame')
      await key('Z', ['control'])
      assert((await inputState()).entries[0].description === expected, 'Description undo failed')
    })
    await check(`${scope}-delete-last-then-input`, 'Explicitly deleting final entry re-enters editable pending state', async () => {
      await click('.video-annotation-session-input__stack')
      await click('.video-annotation-session-input__list button', undefined, 1)
      await wait(async () => (await inputState()).entries.length === 0, 'last entry deleted')
      await click(editorSelector); await type('after-final-delete')
      assert((await inputState()).pending === 'after-final-delete', 'Re-input after last entry deletion failed')
    })
    // Return through the real leave UI, never clear a product controller directly.
    await key('Escape')
    await click('[role="alertdialog"] button', ['放弃未保存更改', 'Discard unsaved edits', '放弃修改', 'Discard changes'])
    await closeClean()
    return evidence
  }
  if (zeroChat.usable) await check('chat-video-save-chain', 'Chat Add / latest-character Save / reopen and clear/delete behavior', () => saveVideo('chat', zeroChat))
  if (await ev(() => !!document.querySelector('.media-workspace-dialog'))) await closeClean().catch(() => {})

  // Create Chat image outputs using the production public task API solely for fixture setup.
  // The actual acceptance opens only through real result UI clicks.
  const imageTask = await ev(async setup => {
    const catalog = await window.videoTool.listProviderRuntimeCatalog()
    const model = catalog.models.find(m => m.modelConfigId === setup.imageModel.id && m.mediaKind === 'image')
    const c = model.capabilities
    return window.videoTool.createImageTask({ providerProfileId: model.modelConfigId, modelConfigId: model.modelConfigId,
      prompt: 'Synthetic three image source identities', size: c.defaultSize2k || c.supportedSizes[0],
      quality: c.supportedQualities.includes('auto') ? 'auto' : c.supportedQualities[0],
      outputFormat: 'png', count: Math.min(3, c.maxOutputCount),
      origin: { kind: 'chat', workspaceItemId: setup.chat.id } })
  }, setup)
  report.setup.imageTask = await wait(async () => {
    const tasks = await ev(() => window.videoTool.listImageTasks())
    const task = tasks.find(t => t.id === imageTask.id)
    if (task?.status === 'failed') throw Error(`Synthetic image source failed: ${JSON.stringify(task.error)}`)
    return task?.status === 'succeeded' ? task : null
  }, 'synthetic three-image source', 60000)
  const sourceArtifacts = await ev(id => window.videoTool.listImageArtifacts({ taskId: id }), imageTask.id)
  report.setup.imageArtifacts = report.setup.imageTask.result?.artifactIds
    ? report.setup.imageTask.result.artifactIds.map(id => sourceArtifacts.find(a => a.id === id)).filter(Boolean)
    : sourceArtifacts
  assert(report.setup.imageArtifacts.length === 3, 'Three distinct source result identities are required by this audit')
  await refresh()
  const basic = async (scope, kind, mode, imageIndex = 0) => check(`${scope}-${kind}-${mode}-ui`, 'Actual UI entry mounts one main-window media workspace', async () => {
    await closeClean()
    const opened = await open(scope, kind, mode, imageIndex)
    assert(opened.windowsAfter.length === opened.windowsBefore.length &&
      opened.windowsAfter.every(w => opened.windowsBefore.some(old => old.id === w.id)),
    'Actual media operation created a BrowserWindow')
    const view = await session(scope)
    assert(view.kind === kind && view.mode === mode, 'Incorrect session kind/mode')
    assert(view.workspaceItemId === setup[scope].id, 'Cross-scope workspace source')
    if (scope === 'chat' && kind === 'image') assert(view.source.artifactId === report.setup.imageArtifacts[imageIndex].id,
      'Clicked image output source does not match artifact identity')
    if (scope === 'chat' && kind === 'video') assert(view.source.taskId === setup.videoTaskId, 'Clicked video task identity changed')
    if (scope === 'canvas') assert(view.source.assetId === setup.assets[kind].id, 'Canvas source identity changed')
    assert(await ev(() => document.querySelectorAll('.media-workspace-dialog').length === 1), 'Duplicate media modal')
    await screenshot(`${scope}-${kind}-${mode}${kind === 'image' && imageIndex ? `-result-${imageIndex + 1}` : ''}`)
    if (mode === 'preview') {
      await click('.media-preview__actions button', kind === 'image' ? ['编辑图片', 'Edit image'] : ['编辑视频', 'Edit video'])
      await wait(() => ev(() => !!document.querySelector('.image-mask-editor,.video-advanced-editor')), 'preview-to-edit same Host')
      const next = await session(scope)
      assert(next.sessionId === view.sessionId, 'Preview-to-edit created a new session')
      assert((await driver.windows()).length === opened.windowsAfter.length, 'Preview-to-edit created a window')
      await screenshot(`${scope}-${kind}-preview-then-edit`)
    }
    await closeClean()
    assert(await ev(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'Closing media closed main App')
    return { source: view.source, sessionId: view.sessionId, windows: opened.windowsAfter }
  })
  for (const scope of ['chat', 'canvas']) for (const kind of ['image', 'video']) for (const mode of ['preview', 'edit']) {
    await basic(scope, kind, mode)
  }
  for (const index of [1, 2]) await basic('chat', 'image', 'edit', index)
  for (const scope of ['chat', 'canvas']) for (const kind of ['image', 'video']) {
    await check(`${scope}-${kind}-focus-backdrop-return`, 'Native preview Escape restores entry focus; edit backdrop retains session; clean Back reuses preview', async () => {
      await closeClean()
      await open(scope, kind, 'preview')
      const openerSelector = scope === 'canvas'
        ? `.react-flow__node[data-id="${setup.nodeIds[kind]}"] [data-media-viewer-trigger="${kind}"]`
        : kind === 'video' ? '.chat-inline-video__preview'
          : `.image-task-card li[data-artifact-id="${report.setup.imageArtifacts[0].id}"] .image-task-card__open-preview`
      await key('Escape')
      await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'preview Escape closed only media')
      await wait(() => ev(selector => document.activeElement?.matches(selector), openerSelector), 'focus returned to actual result entry')
      await open(scope, kind, 'preview')
      const current = await session(scope)
      await click('.media-preview__actions button', kind === 'image' ? ['编辑图片', 'Edit image'] : ['编辑视频', 'Edit video'])
      await wait(() => ev(() => !!document.querySelector('.image-mask-editor,.video-advanced-editor')), 'preview editor mounted')
      await driver.point(2, 2)
      assert(await ev(() => !!document.querySelector('.media-workspace-dialog') && !document.querySelector('[role="alertdialog"]')),
        'Edit backdrop closed media or opened a leave decision')
      assert((await session(scope)).sessionId === current.sessionId, 'Backdrop changed session identity')
      await click('.media-window__edit-toolbar button', ['返回预览', 'Back to preview'])
      await wait(() => ev(() => !!document.querySelector('.media-preview')), 'clean Back returned preview')
      assert((await session(scope)).sessionId === current.sessionId, 'Clean Back created another session')
      await key('Escape')
      await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'returned preview Escape closed media')
      return { sessionId: current.sessionId, openerSelector, editBackdropRetained: true, sameSessionBack: true }
    })
  }
  await require('./preview-controls-scenario.cjs').run({
    config, driver, media, report, setup, check, observe, screenshot, activate, open, session, scoped, closeClean, counts, records, refresh,
  })
  const zeroCanvas = await zero('canvas')
  if (zeroCanvas.usable) await check('canvas-video-save-chain', 'Canvas Add / Save / node timing / Main readback', () => saveVideo('canvas', zeroCanvas))
  else observe('canvas-video-save-chain', 'Blocked', 'Actual zero-entry input failed; dependent Add/save chain cannot establish correct behavior')
  await closeClean().catch(() => {})
  await require('./input-scenario.cjs').run({
    config, driver, media, report, setup, check, observe, screenshot, activate, open, session, scoped, closeClean, counts, records, refresh,
  })

  for (const scope of ['chat', 'canvas']) await check(`${scope}-image-layout-and-draft`, 'Actual image DOM order, embedded parameters and latest prompt snapshot', async () => {
    await closeClean()
    await open(scope, 'image', 'edit', scope === 'chat' ? 1 : 0)
    const layout = await ev(() => {
      const stage = document.querySelector('.image-mask-editor__stage')
      const tools = document.querySelector('.image-mask-editor__tools')
      const composer = document.querySelector('.image-mask-editor .media-composer')
      const prompt = composer?.querySelector('textarea')
      const parameters = document.querySelector('.image-mask-editor__parameter-controls')
      const before = (a, b) => !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
      return { stageBeforeTools: before(stage, tools), toolsBeforeComposer: before(tools, composer),
        composerExists: !!composer, promptWithinComposer: !!prompt, parametersWithinComposer: !!parameters && composer?.contains(parameters),
        parameterOutsideTools: !tools?.contains(parameters), promptBeforeParameters: before(prompt, parameters) }
    })
    assert(layout.stageBeforeTools && layout.toolsBeforeComposer && layout.composerExists && layout.promptWithinComposer &&
      layout.parametersWithinComposer && layout.parameterOutsideTools && layout.promptBeforeParameters,
    `Incorrect actual DOM/composer parameter nesting: ${JSON.stringify(layout)}`)
    await click('.image-mask-editor textarea')
    await key('A', ['control']); await type(`latest-${scope}-image-tail!`)
    const beforeStyle = await screenshot(`${scope}-image-prompt-focused`)
    await click('.image-mask-editor__tools button', undefined, 0)
    const blurStyle = await screenshot(`${scope}-image-prompt-blurred`)
    assert(JSON.stringify(beforeStyle.promptStyle) === JSON.stringify(blurStyle.promptStyle), 'Prompt focus changes geometry/background/padding')
    await click('.image-mask-editor__save')
    const current = await session(scope)
    const read = await wait(async () => {
      const read = await scoped(scope, 'readSession', current.sessionId)
      return read.draft?.prompt === `latest-${scope}-image-tail!` ? read : null
    }, 'latest image prompt persisted to Main')
    assert(read.draft?.prompt === `latest-${scope}-image-tail!`, 'Saved image prompt snapshot is stale')
    report.readbacks.push({ scope, kind: 'image', source: read.source, draft: read.draft })
    await screenshot(`${scope}-image-parameters-embedded`)
    await check(`${scope}-image-parameter-escape`, 'Native Escape closes top model/parameter menu only', async () => {
      const buttons = await ev(() => [...document.querySelectorAll('.image-mask-editor .media-composer [aria-haspopup]')]
        .filter(e => e.getClientRects().length && !e.disabled).map(e => e.getAttribute('aria-label') || e.textContent.trim()))
      assert(buttons.length > 0, 'No shared model/parameter control')
      await click('.image-mask-editor .media-composer [aria-haspopup]', [buttons[0]])
      await key('Escape')
      assert(await ev(() => !!document.querySelector('.media-workspace-dialog') && !!document.querySelector('.image-mask-editor')),
        'Escape escaped the child menu and closed media editor')
    })
    for (let i = 0; i < 12; i++) {
      await key('Tab')
      assert(await ev(() => !!document.activeElement?.closest('.media-workspace-dialog,[role="menu"],[role="listbox"]')),
        'Tab focus leaked into background')
    }
    await closeClean()
    return layout
  })

  await check('source-scope-trust', 'Forged/cross-scope/closed session IDs rejected by actual Main IPC', async () => {
    await open('chat', 'image', 'preview')
    const current = await session('chat')
    const rejects = await ev(async id => {
      const results = []
      for (const [scope, value] of [['chat', 'forged-session-id'], ['canvas', id]]) {
        try { await window.videoTool[scope === 'chat' ? 'chatMediaSessions' : 'canvasMediaSessions'].readSession(value); results.push(false) }
        catch { results.push(true) }
      }
      return results
    }, current.sessionId)
    assert(rejects.every(Boolean), 'Main allowed forged/cross-scope session')
    await closeClean()
    const closedRejected = await ev(async id => {
      try { await window.videoTool.chatMediaSessions.readSession(id); return false } catch { return true }
    }, current.sessionId)
    assert(closedRejected, 'Closed session remained writable/readable')
    return { sessionId: current.sessionId, rejects, closedRejected }
  })

  await check('same-webcontents-playback', 'Actual Chat inline player stops when in-app preview takes playback', async () => {
    await activate('chat')
    await click('.chat-inline-video button', ['播放视频', 'Play video'])
    await wait(() => ev(() => [...document.querySelectorAll('.chat-inline-video video')].some(v => !v.paused)), 'inline playback active')
    await click('.chat-inline-video__preview')
    await wait(() => ev(() => !!document.querySelector('.media-preview video')), 'preview player')
    const playingBefore = await ev(() => [...document.querySelectorAll('video')].map(v => ({ paused: v.paused, src: v.currentSrc })))
    assert(playingBefore.every(v => v.paused), 'Opening preview left hidden/background playback running')
    // Tab to the native controls host without clicking the middle play overlay
    // (which itself can toggle playback). Do not synthesize DOM play().
    for (let i = 0; i < 24 && !await ev(() => document.activeElement?.matches('.media-preview video')); i++) await key('Tab')
    assert(await ev(() => document.activeElement?.matches('.media-preview video')), 'Native video controls host not Tab reachable')
    await key('Space', [], ' ')
    const playback = await wait(() => ev(() => {
      const preview = document.querySelector('.media-preview video')
      return preview && !preview.paused && preview.currentTime > .15
        ? [...document.querySelectorAll('video')].map(v => ({ src: v.currentSrc, time: v.currentTime, paused: v.paused })) : null
    }), 'native preview playback actually advanced', 8000)
    assert(playback.filter(v => !v.paused).length === 1, 'Two players in one webContents are playing')
    await screenshot('same-webcontents-exclusive-playing')
    report.readbacks.push({ name: 'same-webcontents-exclusive-playing', playback })
    await closeClean()
    assert(await ev(() => [...document.querySelectorAll('video')].every(v => v.paused)), 'Closing preview resumed hidden playback')
  })
  for (const scope of ['chat', 'canvas']) for (const kind of ['image', 'video']) {
    await check(`${scope}-${kind}-native-dialog-download`, 'Actual download UI uses Main-owned parent dialog and writes exact original; native picker selection is simulated', async () => {
      await closeClean()
      await open(scope, kind, 'preview')
      const current = await session(scope), before = counts()
      const file = path.join(config.temporary, `${scope}-download.${kind === 'image' ? 'png' : 'mp4'}`)
      await driver.main((file, windowId) => {
        const audit = globalThis.__mediaInAppAudit, dialog = audit.electron.dialog
        audit.downloadPicker = { original: dialog.showSaveDialog, rows: [], file, windowId }
        dialog.showSaveDialog = async (parent, options) => {
          audit.downloadPicker.rows.push({ parentId: parent?.id, defaultPath: options?.defaultPath })
          return { canceled: false, filePath: file }
        }
      }, file, report.runtime.windowId)
      let picks
      try {
        await click('.media-preview button', kind === 'image' ? ['下载图片', 'Download image'] : ['下载视频', 'Download video'])
        await wait(() => fs.existsSync(file), 'Main original export wrote selected file')
      } finally {
        picks = await driver.main(() => {
          const audit = globalThis.__mediaInAppAudit
          audit.electron.dialog.showSaveDialog = audit.downloadPicker.original
          return audit.downloadPicker.rows
        })
      }
      assert(picks.length === 1 && picks[0].parentId === report.runtime.windowId, 'Native save dialog used another owner/window')
      const bytes = fs.readFileSync(file), sha256 = createHash('sha256').update(bytes).digest('hex')
      // Public DTOs deliberately omit private content hashes. Compare against
      // this run's original bytes and the exact simulated provider response.
      const expectedBase64 = scope === 'chat' && kind === 'image'
        ? JSON.parse(fs.readFileSync(config.fixtureFile, 'utf8')).routes
          .find(route => route.path === '/v1/images/generations').json.data[0].b64_json
        : media[kind]
      const expectedHash = createHash('sha256').update(Buffer.from(expectedBase64, 'base64')).digest('hex')
      assert(sha256 === expectedHash, `Downloaded original differs from pinned fixture bytes: ${sha256}/${expectedHash}`)
      assert((await session(scope)).sessionId === current.sessionId, 'Download changed/closed session')
      assert(counts().generation === before.generation && counts().uploads === before.uploads, 'Download invoked supplier or upload')
      const evidence = { scope, kind, source: current.source, file, bytes: bytes.length, sha256, expectedHash, picks,
        evidenceClass: 'Actual download Main/IPC/filesystem; simulated native file picker result' }
      fs.writeFileSync(path.join(config.output, `${scope}-${kind}-download-readback.json`), JSON.stringify(evidence, null, 2))
      await closeClean()
      return evidence
    })
  }

  await require('./extended-scenario.cjs').run({
    config, driver, media, report, setup, check, observe, screenshot, activate, open, session, scoped, closeClean, counts, records, refresh,
  })
  await require('./failure-scenario.cjs').run({
    config, driver, media, report, setup, check, observe, screenshot, activate, open, session, scoped, closeClean, counts, records, refresh,
  })

  if (config.quick) observe('size-theme-language-app-zoom', 'Unrun', '--quick skips full layout cross-product')
  else {
    const appearanceState = () => ev(async () => {
      const settings = await window.videoTool.getSettings()
      return {
        theme: document.documentElement.dataset.theme,
        language: document.documentElement.lang,
        persistedTheme: settings.appearanceTheme,
        persistedLanguage: settings.interfaceLanguage,
        selected: [...document.querySelectorAll('.topbar-select .select-menu-button')]
          .map(button => ({ label: button.getAttribute('aria-label'), value: button.dataset.value })),
      }
    })
    const setAppearance = async (theme, language) => {
      // The App owns its optimistic preference projection. A direct Main patch
      // changes persistence but does not exercise the App's settings controller.
      // Use the actual selectors and wait for both its DOM and Main receipt.
      const before = await appearanceState()
      if (before.theme !== theme || !before.language.startsWith(language) ||
        before.persistedTheme !== theme || before.persistedLanguage !== language) {
        await driver.surface(1266, 813, 1)
        for (const [value, labels] of [
          [theme, ['选择界面主题', 'Select appearance theme']],
          [language, ['选择界面语言', 'Select interface language']],
        ]) {
          const selected = await ev(labels => [...document.querySelectorAll('.topbar-select .select-menu-button')]
            .find(button => labels.includes(button.getAttribute('aria-label')))?.dataset.value, labels)
          if (selected !== value) {
            await click('.topbar-select .select-menu-button', labels)
            await click(`.select-menu-option[data-value="${value}"]`)
            // SelectMenu deliberately keeps selection lists open; dismiss its
            // top layer with the real key before changing another preference.
            await key('Escape')
            await wait(() => ev(() => !document.querySelector('[role="listbox"]')), 'appearance selector closed')
          }
        }
      }
      return wait(async () => {
        const current = await appearanceState()
        return current.theme === theme && current.language.startsWith(language) &&
          current.persistedTheme === theme && current.persistedLanguage === language ? current : null
      }, 'native App preference projection and Main persistence agree')
    }
    const sizes = [[1266, 813], [1920, 1080], report.runtime.minimumSize]
    for (const scope of ['chat', 'canvas']) for (const kind of ['image', 'video']) {
      for (const [width, height] of sizes) for (const theme of ['dark', 'light']) for (const language of ['zh', 'en']) {
        for (const zoom of [1, 1.25, 1.5]) {
          const name = `${scope}-${kind}-${width}x${height}-${theme}-${language}-z${zoom}`
          await check(name, 'Actual App theme/language/size/setZoomFactor with bounded controls', async () => {
            await activate(scope)
            const appearance = await setAppearance(theme, language)
            const measurement = await driver.surface(width, height, zoom)
            await open(scope, kind, 'edit')
            const current = await session(scope)
            assert(current.theme === theme && current.language === language, 'Main media session appearance differs from the App')
            const geometry = await screenshot(name)
            assert(geometry.theme === theme && geometry.language.startsWith(language), 'Theme/language did not reach Host')
            const h = geometry.host, v = geometry.viewport
            assert(h && h.x >= 11 && h.y >= 11 && h.right <= v.width - 11 && h.bottom <= v.height - 11,
              'Media modal exceeds client-area margin')
            const critical = geometry.actions.filter(a => /保存|生成|Save|Generate|关闭|Close/.test(a.label) && !a.disabled)
            assert(critical.length && critical.every(a => a.reachable), 'Critical control clipped/occluded')
            assert(geometry.protectedControls.length && geometry.protectedControls
              .filter(control => !control.disabled).every(control => control.reachable),
            'An enabled player, marker or composer control is clipped/occluded')
            await closeClean()
            return { appearance, measurement, capture: `${name}.png` }
          })
        }
      }
    }
  }
  // Separate checks are optional explicit inputs, never implicit prior-run dependencies.
  recordSeparateEvidence(config, report, observe)
  // Physical input and real suppliers remain Unrun; optional separate reports
  // above also remain Unrun when omitted. Main close is labelled BrowserWindow.close.
  for (const [id, reason] of [
    ['real-windows-ime', 'No actual Windows candidate/composition interaction; Chinese paste is not IME'],
    ['native-windows-dpi', 'setZoomFactor is App zoom, not Windows system DPI'],
    ['real-providers', 'No paid supplier/network/cloud invocation authorized or attempted'],
  ]) observe(id, 'Unrun', reason)
  report.finalCounters = counts()
  assert(records().every(row => row.matched !== false), 'Synthetic transport received an unmatched provider request')
}

module.exports = { recordSeparateEvidence, run }
