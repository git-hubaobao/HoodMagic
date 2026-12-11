'use strict'

// Targeted production Main/preload/renderer acceptance. Fixtures never use real credentials.
const fs = require('node:fs')
const path = require('node:path')
const cp = require('node:child_process')
const net = require('node:net')
const crypto = require('node:crypto')
const { createRequire } = require('node:module')
const { connect } = require('./media-in-app-editing/electron-driver.cjs')
const { fixtures, seed } = require('./media-in-app-editing/fixtures.cjs')
const root = path.resolve(__dirname, '..')
const applicationRoot = path.join(root, 'apps/video-tool')
const twoDetails = process.argv.includes('--two-details')
const detailFollowup = twoDetails || process.argv.includes('--editor-details')
const uiConsistency = detailFollowup || process.argv.includes('--ui-consistency')
const base = path.join(
  root,
  twoDetails
    ? 'output/video-editor-two-details-2026-10-13'
    : detailFollowup
    ? 'output/video-editor-detail-followup-2026-10-13'
    : process.argv.includes('--ui-consistency')
    ? 'output/video-ui-consistency-2026-10-13'
    : process.argv.includes('--display-followup')
    ? 'output/video-edit-display-loading-followup-2026-10-12'
    : 'output/video-edit-unified-prompt-repair-2026-10-12',
)
const assert = (value, message) => {
  if (!value) throw Error(message)
}
const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const timestampText = (value) => (Number(value.toFixed(3)) === value ? value.toFixed(3) : String(value))
const promptSelector = '.media-workspace-dialog .unified-video-prompt-editor__body'

async function run() {
  fs.mkdirSync(base, { recursive: true })
  const tempBase = path.join(root, 'tmp/media-audit')
  fs.mkdirSync(tempBase, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(tempBase, 'unified-'))
  const output = fs.mkdtempSync(path.join(base, 'production-app-'))
  const config = {
    root,
    applicationRoot,
    temporary,
    output,
    packaged: process.argv.includes('--packaged'),
    profile: path.join(temporary, 'profile'),
    fixtureFile: path.join(temporary, 'provider-chain.json'),
    requestLog: path.join(output, 'provider-requests.ndjson'),
  }
  fs.mkdirSync(config.profile)
  const requireApplication = createRequire(path.join(applicationRoot, 'package.json'))
  const executable = config.packaged
    ? path.join(applicationRoot, 'release/win-unpacked/HoodMagic.exe')
    : requireApplication('electron')
  const sharp = requireApplication('sharp')
  const entry = path.join(applicationRoot, 'out/main/index.js')
  const entryHash = hash(entry)
  const packagedArchive = config.packaged
    ? path.join(applicationRoot, 'release/win-unpacked/resources/app.asar')
    : undefined
  const packagedArchiveHash = packagedArchive ? hash(packagedArchive) : undefined
  const report = {
    status: 'Blocked',
    startedAt: new Date().toISOString(),
    observations: [],
    actions: [],
    inputs: [],
    captures: [],
    readbacks: [],
    evidenceClass: `${config.packaged ? 'Packaged HoodMagic.exe' : 'Production development App'}; native input; production Main; local simulated provider`,
    nativeWindowsIme: 'Unrun',
    nativeWindowsDpi: 'Unrun',
    realProviders: 'Unrun',
    packaging: config.packaged ? 'Under test' : 'Unrun',
    entry,
    entryHash,
    ...(packagedArchive ? { packagedArchive, packagedArchiveHash, executableHash: hash(executable) } : {}),
    output,
    profile: config.profile,
  }
  let child,
    driver,
    timer,
    processLog = ''
  const publish = () => fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify(report, null, 2))
  const check = (id, condition, detail) => {
    report.observations.push({ id, status: condition ? 'Passed' : 'Failed', detail })
    publish()
    assert(condition, id)
    console.log(`${id}: Passed`)
  }
  try {
    const media = await fixtures(config)
    const resultFile = path.join(temporary, 'edited-result.mp4')
    const resultEncode = cp.spawnSync(
      requireApplication.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'),
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        path.join(temporary, 'portrait.mp4'),
        '-vf',
        'hue=h=45',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-c:a',
        'copy',
        '-movflags',
        '+faststart',
        '-n',
        resultFile,
      ],
      { windowsHide: true, timeout: 30_000, encoding: 'utf8' },
    )
    assert(resultEncode.status === 0, `Synthetic result encode: ${resultEncode.stderr}`)
    report.syntheticResultHash = hash(resultFile)
    assert(
      report.syntheticResultHash !== hash(path.join(temporary, 'portrait.mp4')),
      'Synthetic result must differ from input',
    )
    const transport = JSON.parse(fs.readFileSync(config.fixtureFile, 'utf8'))
    const taskPath = '/api/v3/contents/generations/tasks'
    transport.routes.find((route) => route.method === 'POST' && route.path === taskPath).requestIndex = 1
    for (const [requestIndex, taskId] of [
      [2, 'unified-chat-result'],
      [3, 'unified-canvas-result'],
      [4, 'ui-controls-canvas-result'],
    ]) {
      if (taskId === 'unified-canvas-result') {
        transport.routes.push({
          host: 'ark.cn-beijing.volces.com',
          method: 'GET',
          path: `${taskPath}/${taskId}`,
          requestIndex: 1,
          json: { id: taskId, status: 'running', model: 'doubao-seedance-2-5-260628' },
        })
      }
      transport.routes.push(
        { host: 'ark.cn-beijing.volces.com', method: 'POST', path: taskPath, requestIndex, json: { id: taskId } },
        {
          host: 'ark.cn-beijing.volces.com',
          method: 'GET',
          path: `${taskPath}/${taskId}`,
          json: {
            id: taskId,
            status: 'succeeded',
            model: 'doubao-seedance-2-5-260628',
            content: { video_url: 'https://media-in-app-fixture.invalid/edited-result.mp4' },
          },
        },
      )
    }
    transport.routes.push({
      host: 'media-in-app-fixture.invalid',
      method: 'GET',
      path: '/edited-result.mp4',
      base64: fs.readFileSync(resultFile).toString('base64'),
      contentType: 'video/mp4',
    })
    fs.writeFileSync(config.fixtureFile, JSON.stringify(transport))
    const server = net.createServer()
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    config.port = server.address().port
    await new Promise((resolve) => server.close(resolve))
    const env = { ...process.env, HOODMAGIC_PROVIDER_CHAIN_FIXTURE: config.fixtureFile }
    delete env.ELECTRON_RUN_AS_NODE
    delete env.ELECTRON_RENDERER_URL
    child = cp.spawn(
      executable,
      [
        ...(config.packaged ? [] : [applicationRoot]),
        `--user-data-dir=${config.profile}`,
        '--provider-chain-test',
        `--inspect=127.0.0.1:${config.port}`,
        '--use-angle=d3d11-warp',
      ],
      {
        cwd: root,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    child.stdout.on('data', (data) => {
      processLog += data
    })
    child.stderr.on('data', (data) => {
      processLog += data
    })
    timer = setTimeout(() => child.kill(), 240_000)
    driver = await connect(config, child, report)
    await driver.main(() => {
      const audit = globalThis.__mediaInAppAudit
      audit.promptAuditIpc = []
      audit.promptConsole = []
      for (const window of audit.electron.BrowserWindow.getAllWindows())
        window.webContents.on('console-message', (_event, ...args) => {
          const detail = args.find((value) => value && typeof value === 'object' && 'message' in value)
          const text = detail?.message ?? args.find((value) => typeof value === 'string')
          if (text) audit.promptConsole.push(text)
        })
      const handlers = audit.electron.ipcMain._invokeHandlers
      for (const [channel, original] of handlers) {
        handlers.set(channel, async (event, ...args) => {
          const entry = {
            channel,
            at: new Date().toISOString(),
            ...(channel === 'video-tool:set-active-workspace-item' ? { itemId: args[0] } : {}),
          }
          audit.promptAuditIpc.push(entry)
          try {
            const result = await original(event, ...args)
            if (result?.activeWorkspaceItem) entry.active = result.activeWorkspaceItem
            if (result?.workspaceItems)
              entry.items = result.workspaceItems.map((item) => ({ id: item.id, kind: item.kind }))
            return result
          } catch (error) {
            entry.error = String(error)
            throw error
          }
        })
      }
    })
    const { evaluate: ev, click, key, type, wait } = driver
    await wait(() => ev(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'production App')
    const setup = await seed(driver, media)
    report.setup = setup
    await ev(async (setup) => {
      const graph = await window.videoTool.getWorkflowForCanvasItem(setup.canvas.id)
      await window.videoTool.saveWorkflow({
        expectedRevision: graph.revision,
        workflow: {
          ...graph,
          nodes: graph.nodes.map((node) =>
            Object.values(setup.editorNodeIds).includes(node.id)
              ? { ...node, position: { ...node.position, y: 1100 } }
              : node,
          ),
        },
      })
    }, setup)
    await wait(
      async () => {
        const task = await ev((id) => window.videoTool.refreshVideoTask(id), setup.videoTaskId)
        if (task?.status === 'failed') throw Error(JSON.stringify(task.error))
        return task?.status === 'succeeded'
      },
      'simulated source materialization',
      60_000,
    )
    // Project provider installations and workspace fixtures created through Main
    // into a fresh renderer before driving only the user-facing controls.
    await driver.main(
      (id) => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(),
      report.runtime.windowId,
    )
    await wait(
      () => ev(() => !!window.videoTool && !!document.querySelector('.api-pill.ready')),
      'fixture catalog loaded',
    )
    const sources = {
      chat: { kind: 'video_task', taskId: setup.videoTaskId },
      canvas: { kind: 'asset', assetId: setup.assets.video.id },
    }
    const session = (scope) => ev((scope) => globalThis.__unifiedSessions?.[scope], scope)
    const navigation = () =>
      ev(async () => ({
        active: (await window.videoTool.getSessionState()).activeWorkspaceItem,
        items: (await window.videoTool.getSessionState()).workspaceItems.map((item) => ({
          id: item.id,
          kind: item.kind,
        })),
        visible: document.querySelector('.topbar-context strong')?.textContent,
        prompt: document.querySelector('.media-workspace-dialog .unified-video-prompt-editor__body')?.innerText,
        leave: document.querySelector('[role="alertdialog"]')?.innerText,
      }))
    const readDraft = (scope) =>
      ev(
        async (scope, setup, sources) =>
          scope === 'chat'
            ? (
                await window.videoTool.readChatVideoOperationDraft({
                  workspaceItemId: setup.chat.id,
                  source: sources.chat,
                })
              ).draft
            : (await window.videoTool.getWorkflowForCanvasItem(setup.canvas.id)).nodes.find(
                (node) => node.id === setup.editorNodeIds.video,
              )?.data,
        scope,
        setup,
        sources,
      )
    const open = async (scope) => {
      const title = await ev(
        async (id) => (await window.videoTool.getSessionState()).workspaceItems.find((item) => item.id === id)?.title,
        setup[scope].id,
      )
      if (!(await driver.find('.workspace-item-select', [title]))) {
        await ev((id) => window.videoTool.setActiveWorkspaceItem(id), setup[scope].id)
        await driver.main(
          (id) => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(),
          report.runtime.windowId,
        )
        await wait(() => ev(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'fixture App reloaded')
      }
      await click('.workspace-item-select', [title])
      await wait(
        () => ev((title) => document.querySelector('.topbar-context strong')?.textContent === title, title),
        `${scope} native sidebar navigation`,
      )
      await ev((scope) => {
        globalThis.__unifiedSessionOff?.()
        globalThis.__unifiedSessions ??= {}
        delete globalThis.__unifiedSessions[scope]
        const api = window.videoTool[scope === 'chat' ? 'chatMediaSessions' : 'canvasMediaSessions']
        globalThis.__unifiedSessionOff = api.onSessionChanged((value) => {
          globalThis.__unifiedSessions[scope] = value
        })
      }, scope)
      await wait(
        () =>
          ev(
            (scope) =>
              scope === 'chat'
                ? !!document.querySelector('.dream-task-card,.image-task-card')
                : !!document.querySelector('.react-flow__node'),
            scope,
          ),
        `${scope} persisted workspace rendered`,
      )
      if (scope === 'chat') {
        await click('button', ['视频更多操作', 'More video actions'])
        if (!report.nativeVideoMenu) {
          report.nativeVideoMenu = await ev(() =>
            [...document.querySelectorAll('[role="menu"] button,[role="menuitem"]')]
              .filter((item) => item.getClientRects().length)
              .map((item) => item.textContent.trim()),
          )
          check(
            'production-video-menu-order',
            report.nativeVideoMenu.join('|') === '编辑视频|延长视频|添加到画板',
            report.nativeVideoMenu,
          )
        }
        await click('[role="menu"] button,[role="menuitem"]', ['编辑视频', 'Edit video'])
      } else {
        if (await driver.find('.react-flow__controls-fitview')) await click('.react-flow__controls-fitview')
        await click(`.react-flow__node[data-id="${setup.editorNodeIds.video}"] .workflow-image-editor-trigger`)
      }
      await wait(
        () => ev((selector) => !!document.querySelector(selector), promptSelector),
        'continuous prompt mounted',
      )
      await wait(
        () =>
          ev(() => {
            const video = document.querySelector('.media-workspace-dialog .video-advanced-editor video')
            return video?.readyState >= 2 && video.videoWidth > 0
          }),
        'source decoded',
        30_000,
      )
    }
    const save = async () => {
      await click('.media-workspace-dialog [data-video-editor-save]')
      await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'saved editor closes', 20_000)
    }
    for (const scope of ['chat', 'canvas']) {
      await open(scope)
      if (scope === 'canvas') {
        await wait(
          () =>
            ev(async (taskId) => {
              const task = await window.videoTool.refreshVideoTask(taskId)
              if (task.status === 'failed') throw Error(JSON.stringify(task.error))
              return task.status === 'succeeded'
            }, report.generatedChatTaskId),
          'background Chat job completes while Canvas editor stays open',
          60_000,
        )
        const current = await navigation()
        check(
          'background-chat-completion-keeps-canvas-owner',
          current.active?.id === setup.canvas.id && current.visible === setup.canvas.title,
          current,
        )
        check('chat-simulated-job-completed', true)
      }
      const openedSession = await session(scope)
      check(
        `${scope}-production-session-owner`,
        openedSession?.workspaceItemId === setup[scope].id &&
          (scope !== 'canvas' || openedSession?.target?.nodeId === setup.editorNodeIds.video),
        {
          sessionId: openedSession?.sessionId,
          workspaceItemId: openedSession?.workspaceItemId,
          target: openedSession?.target,
        },
      )
      check(
        `${scope}-one-native-host`,
        await ev(
          (selector) =>
            document.querySelectorAll(`${selector}[contenteditable=true]`).length === 1 &&
            !document.querySelector('.media-workspace-dialog [data-annotation-description]'),
          promptSelector,
        ),
      )
      const surfaceStyle = () =>
        ev((selector) => {
          const body = document.querySelector(selector),
            style = getComputedStyle(body)
          return {
            background: style.backgroundColor,
            padding: style.padding,
            width: body.getBoundingClientRect().width,
            height: body.getBoundingClientRect().height,
            placeholder: getComputedStyle(body, '::before').content,
          }
        }, promptSelector)
      const unfocused = await surfaceStyle()
      await click(promptSelector)
      const focused = await surfaceStyle()
      check(
        `${scope}-focus-keeps-input-geometry`,
        unfocused.background === focused.background &&
          unfocused.padding === focused.padding &&
          unfocused.width === focused.width &&
          unfocused.height === focused.height &&
          ['none', 'normal', '""'].includes(focused.placeholder),
        { unfocused, focused },
      )
      await key('A', ['control'])
      await type(`先写${scope}连续正文`)
      await save()
      let saved = await readDraft(scope)
      check(
        `${scope}-zero-frame-main-save`,
        saved?.prompt === `先写${scope}连续正文` &&
          saved?.annotationPrompt?.schemaVersion === 1 &&
          saved.annotationPrompt.bindings.length === 0,
        saved,
      )
      // Fixture setup adds an ordinary image before frame references; production Main owns every write.
      await ev(
        async (scope, setup, sources) => {
          const api = window.videoTool
          if (scope === 'chat') {
            const current = await api.readChatVideoOperationDraft({
              workspaceItemId: setup.chat.id,
              source: sources.chat,
            })
            return api.writeChatVideoOperationDraft({
              workspaceItemId: setup.chat.id,
              source: sources.chat,
              expectedRevision: current.revision,
              operationId: crypto.randomUUID(),
              activate: true,
              draft: {
                ...current.draft,
                modelConfigId: setup.videoModel.id,
                referenceAssetIds: [setup.assets.image.id],
              },
            })
          }
          const graph = await api.getWorkflowForCanvasItem(setup.canvas.id)
          const image = setup.assets.image
          return api.saveWorkflow({
            expectedRevision: graph.revision,
            workflow: {
              ...graph,
              nodes: graph.nodes.map((node) =>
                node.id !== setup.editorNodeIds.video
                  ? node
                  : {
                      ...node,
                      data: {
                        ...node.data,
                        operationReferenceAssets: [
                          {
                            assetId: image.id,
                            assetUrl: image.assetUrl,
                            publicUrl: image.url,
                            name: image.name,
                            namespace: 'hoodmagic',
                            status: image.status,
                            mediaType: 'Image',
                          },
                        ],
                      },
                    },
              ),
            },
          })
        },
        scope,
        setup,
        sources,
      )
      await open(scope)
      check(
        `${scope}-reopen-full-prompt`,
        await ev(
          (selector, expected) => document.querySelector(selector).innerText === expected,
          promptSelector,
          saved.prompt,
        ),
      )
      // A later frame is added before an earlier frame. A slider's native keys set the location.
      await click('.media-workspace-dialog input[aria-label="视频时间定位"]')
      await key('End')
      await click('.media-workspace-dialog .video-annotation-session-input__add')
      await wait(
        () => ev(() => !!document.querySelector('.media-workspace-dialog [data-video-editor-add]')),
        'captured frame',
      )
      if (detailFollowup) {
        await click('.media-workspace-dialog .video-advanced-editor__tool', ['矩形', 'Rectangle'])
        const rect = await ev(() =>
          document.querySelector('.media-workspace-dialog .video-annotation-canvas').getBoundingClientRect().toJSON())
        await driver.input([
          { type: 'mouseMove', x: rect.left + rect.width * .2, y: rect.top + rect.height * .2 },
          { type: 'mouseDown', x: rect.left + rect.width * .2, y: rect.top + rect.height * .2, button: 'left' },
          { type: 'mouseMove', x: rect.left + rect.width * .55, y: rect.top + rect.height * .55, modifiers: ['leftButtonDown'] },
          { type: 'mouseUp', x: rect.left + rect.width * .55, y: rect.top + rect.height * .55, button: 'left' },
        ])
        check(`${scope}-saved-mark-drawn-with-native-pointer`, await ev(() =>
          !!document.querySelector('.media-workspace-dialog .video-annotation-canvas [data-annotation-id]')))
      }
      await click('.media-workspace-dialog [data-video-editor-add]')
      await type('修改后帧，')
      await click('.media-workspace-dialog input[aria-label="视频时间定位"]')
      await key('Home')
      await click('.media-workspace-dialog .video-annotation-session-input__add')
      await wait(
        () => ev(() => !!document.querySelector('.media-workspace-dialog [data-video-editor-add]')),
        'second frame',
      )
      await click('.media-workspace-dialog [data-video-editor-add]')
      await type('修改前帧，保留镜头末字')
      await driver.capture(`${scope}-continuous-two-frame`)
      await save()
      saved = await readDraft(scope)
      const refMatches = [...saved.prompt.matchAll(/\{\{hoodmagic:material-ref:([^}]+)\}\}/gu)]
      const byId = new Map(saved.annotationPrompt.bindings.map((binding) => [binding.bindingId, binding]))
      const active = refMatches.map((match) => byId.get(decodeURIComponent(match[1])))
      check(
        `${scope}-user-order-main-snapshot`,
        active.length === 2 &&
          active[0]?.timestamp > active[1]?.timestamp &&
          saved.prompt.startsWith(`先写${scope}连续正文`) &&
          saved.prompt.endsWith('修改前帧，保留镜头末字'),
        saved,
      )
      const materials = await ev(
        (reference) => window.videoTool.projectVideoAnnotationDocument(reference),
        saved.annotationDocument,
      )
      report.readbacks.push({ owner: scope, saved, materials })
      await open(scope)
      check(
        `${scope}-save-reopen-binding-order`,
        await ev((selector) => {
          const host = document.querySelector(selector)
          return (
            host.querySelectorAll('[data-video-frame-reference]').length === 2 &&
            host.innerText.endsWith('修改前帧，保留镜头末字')
          )
        }, promptSelector),
      )
      if (detailFollowup) {
        check(`${scope}-reopen-without-marking-draft`, await ev(() =>
          !document.querySelector('.media-workspace-dialog .video-annotation-canvas')))
        await click('.media-workspace-dialog .video-advanced-editor__tool', ['矩形', 'Rectangle'])
        await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog .video-annotation-canvas')),
          'fresh marking canvas')
        check(`${scope}-default-marking-starts-clean`, await ev(() =>
          !document.querySelector('.media-workspace-dialog .video-annotation-canvas [data-annotation-id]')))
        await driver.capture(`${scope}-fresh-default-marking`)
        await click('.media-workspace-dialog button', ['取消', 'Cancel'])
        await click(`${promptSelector} [data-video-frame-reference]`, undefined, 0)
        await wait(() => ev(() =>
          !!document.querySelector('.media-workspace-dialog .video-annotation-canvas [data-annotation-id]')),
          'explicit saved mark restored')
        check(`${scope}-explicit-frame-restores-saved-mark`, true)
        await driver.capture(`${scope}-explicit-saved-mark`)
        await click('.media-workspace-dialog button', ['取消', 'Cancel'])
      }
      for (const [theme, width, height, zoom] of [
        ['light', 1266, 813, 1],
        ['dark', 1266, 813, 1.25],
        ['light', 996, 660, 1.5],
      ]) {
        await driver.surface(1266, 813, 1)
        await driver.delay(180)
        await click('.media-workspace-dialog .media-window__edit-toolbar button', ['关闭媒体', 'Close media'])
        await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'close for theme change')
        await click('.topbar-actions .topbar-select')
        await click('[role="option"]', theme === 'light' ? ['浅色', 'Light'] : ['深色', 'Dark'])
        await wait(() => ev((theme) => document.documentElement.dataset.theme === theme, theme), 'actual App theme')
        if (
          await ev(() =>
            document.querySelector('.notification-card:not(.error-toast)')?.textContent.includes('设置已保存'),
          )
        ) {
          await click('.notification-card:not(.error-toast) button')
        }
        await open(scope)
        await driver.surface(width, height, zoom)
        const geometry = await ev((selector) => {
          const host = document.querySelector(selector),
            save = document.querySelector('[data-video-editor-save]')
          const rect = save.getBoundingClientRect(),
            style = getComputedStyle(host)
          return {
            prompt: host.getBoundingClientRect().toJSON(),
            save: rect.toJSON(),
            width: innerWidth,
            height: innerHeight,
            outline: style.outlineWidth,
            border: style.borderWidth,
            theme: document.documentElement.dataset.theme,
            reachable:
              rect.left >= 0 && rect.right <= innerWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight + 1,
          }
        }, promptSelector)
        check(
          `${scope}-${theme}-${zoom}-reachable`,
          geometry.reachable && geometry.outline === '0px' && geometry.theme === theme,
          geometry,
        )
        await driver.capture(`${scope}-${theme}-${width}-${zoom}`)
      }
      await driver.surface(1266, 813, 1)
      await driver.delay(180)
      report.navigationBeforeClose = await navigation()
      await click('.media-workspace-dialog .media-window__edit-toolbar button', ['关闭媒体', 'Close media'])
      report.navigationAfterCloseClick = await navigation()
      await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'clean close')
      const workspaceTitle = await ev(
        async (id) => (await window.videoTool.getSessionState()).workspaceItems.find((item) => item.id === id)?.title,
        setup[scope].id,
      )
      await click('.workspace-item-select', [workspaceTitle])
      await wait(
        () => ev((title) => document.querySelector('.topbar-context strong')?.textContent === title, workspaceTitle),
        `${scope} external owner visible`,
      )
      // Native clicks enter each owner's external composer, then the production submit button flushes the latest text.
      if (scope === 'chat') {
        await click('.media-composer [aria-label="生成模式"]')
        await click('[role="option"]', ['视频生成'])
        await wait(
          () => ev(() => !!document.querySelector('.media-composer [aria-label="视频操作"]')),
          'Chat video mode',
        )
        await click('.media-composer [aria-label="视频操作"]')
        if (uiConsistency) {
          const options = await ev(() =>
            [...document.querySelectorAll('[role="option"]')].map(option => ({
              value: option.dataset.value, label: option.textContent.trim(), disabled: option.disabled,
            })),
          )
          report.chatModeOptions = options
          check('chat-production-mode-labels-and-order',
            options.map(option => option.label).join('|') ===
              '文生视频|全能参考|首帧参考|尾帧参考|首尾帧参考|视频编辑|视频延长', options)
          await driver.capture('chat-video-mode-order')
        }
        await click('[role="option"]', ['视频编辑'])
      } else {
        const fit = await driver.find('.react-flow__controls-fitview')
        if (fit) await click('.react-flow__controls-fitview')
        const activation = `.react-flow__node[data-id="${setup.editorNodeIds.video}"] .workflow-node-keyboard-activation`
        let activated = false
        for (let attempt = 0; attempt < 64; attempt++) {
          if (await ev((selector) => document.activeElement?.matches(selector), activation)) {
            activated = true
            break
          }
          await key('Tab', ['shift'])
        }
        assert(activated, 'Canvas card keyboard activator must be reachable by native Tab')
        await key('Enter')
      }
      const external = scope === 'chat' ? '.media-composer[data-composer-variant="chat"]' : '.canvas-node-composer'
      const externalBody = `${external} .unified-video-prompt-editor__body[contenteditable=true]`
      const materialStack = scope === 'chat' ? '.chat-material-tray' : '.video-annotation-stack'
      await wait(
        () => ev((selector) => !!document.querySelector(selector), externalBody),
        `${scope} external prompt ready`,
      )
      check(
        `${scope}-production-external-binding-readback`,
        await ev((selector) => {
          const body = document.querySelector(selector)
          return (
            body.querySelectorAll('[data-video-frame-reference]').length === 2 &&
            body.innerText.endsWith('修改前帧，保留镜头末字')
          )
        }, externalBody),
      )
      check(
        `${scope}-saved-annotations-without-add-overlay`,
        await ev(({ selector, stackSelector, expectedCount }) => {
          const composer = document.querySelector(selector)
          const stack = composer.querySelector(stackSelector)
          return (
            stack?.querySelector('.composer-material-stack__count')?.textContent === expectedCount &&
            !composer.querySelector('.video-annotation-stack__add,.video-annotation-stack .lucide-plus') &&
            composer.textContent.includes('高级编辑')
          )
        }, { selector: external, stackSelector: materialStack, expectedCount: '3' }),
      )
      if (uiConsistency) {
        check(`${scope}-visible-time-labels-seconds-only`,
          await ev(selector =>
            [...document.querySelector(selector).querySelectorAll('[data-video-frame-reference]')]
              .every(item => /^\d{2}:\d{2}$/u.test(item.textContent)), externalBody))
        if (scope === 'canvas')
          check('canvas-annotated-editor-retains-auxiliary-plus',
            await ev(selector => {
              const composer = document.querySelector(selector), add = composer.querySelector('[aria-label="添加辅助素材"]')
              return !!add && !add.disabled && !add.closest('.video-annotation-stack')
            }, external))
      }
      if (detailFollowup) {
        check(`${scope}-auxiliary-and-annotation-share-one-stack`, await ev(({ selector, stackSelector }) => {
          const references = document.querySelector(selector).querySelector('.media-composer__references'),
            stack = references.querySelector(stackSelector)
          return references.querySelectorAll('.composer-material-stack').length === 1 &&
            stack?.querySelector('.composer-material-stack__count')?.textContent === '3' &&
            stack?.querySelectorAll('.composer-material-stack__layer').length === 3
        }, { selector: external, stackSelector: materialStack }))
        const layout = await ev(({ selector, stackSelector }) => {
          const composer = document.querySelector(selector), body = composer.querySelector('.unified-video-prompt-editor__body'),
            stack = composer.querySelector(stackSelector),
            add = composer.querySelector('[aria-label="添加辅助素材"]') ??
              composer.querySelector('.media-composer__add'),
            plus = add?.querySelector('svg')
          return {
            stackBeforeAdd: !!stack && !!add && !!(stack.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING),
            addBeforePrompt: !!add && !!(add.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING),
            button: add?.getBoundingClientRect().toJSON(), icon: plus?.getBoundingClientRect().toJSON(),
            prompt: body?.getBoundingClientRect().toJSON(),
          }
        }, { selector: external, stackSelector: materialStack })
        // Chat has its own auxiliary upload label; Canvas has the node-picker action.
        check(`${scope}-annotation-stack-plus-prompt-order`,
          layout.stackBeforeAdd && layout.addBeforePrompt, layout)
        if (layout.icon) check(`${scope}-auxiliary-plus-centered`,
          Math.abs(layout.button.x + layout.button.width / 2 - layout.icon.x - layout.icon.width / 2) < 1 &&
          Math.abs(layout.button.y + layout.button.height / 2 - layout.icon.y - layout.icon.height / 2) < 1, layout)
        if (twoDetails) check(`${scope}-auxiliary-plus-at-first-prompt-line`,
          Math.abs(layout.button.top - layout.prompt.top) < 1 &&
          layout.prompt.left >= layout.button.right && layout.prompt.left - layout.button.right <= 16, layout)
        await driver.capture(`${scope}-materials-plus-prompt-order`)
        await click(`${external} ${materialStack} .composer-material-stack__trigger`)
        await wait(() => ev(() => !!document.querySelector('.composer-material-popover')), 'mixed materials expanded')
        check(`${scope}-mixed-stack-keeps-item-specific-actions`, await ev(scope => {
          const list = document.querySelector('.composer-material-popover__list'),
            annotations = list.querySelectorAll('.video-annotation-stack__actions'),
            ordinary = [...list.querySelectorAll(':scope > .composer-material')]
              .filter(item => !item.querySelector('.video-annotation-stack__actions'))
          // This Canvas fixture is a persisted operationReferenceAsset, not a
          // removable graph edge. Node-picked edge removal has its own regression.
          return list.querySelectorAll(':scope > .composer-material').length === 3 &&
            annotations.length === 2 && ordinary.length === 1 &&
            !!ordinary[0].querySelector(scope === 'chat' ? '.chat-material-tray__remove' : '.composer-material__preview')
        }, scope))
        await driver.capture(`${scope}-mixed-material-stack-expanded`)
        await key('Escape')
        await wait(() => ev(() => !document.querySelector('.composer-material-popover')), 'mixed materials close')
      }
      if (scope === 'canvas') {
        const layout = await ev((selector) => {
          const composer = document.querySelector(selector)
          const captions = [...composer.querySelectorAll('.composer-material__name,.composer-material__role')]
          return {
            count: captions.length,
            captionBottom: Math.max(...captions.map((item) => item.getBoundingClientRect().bottom)),
            toolbarTop: composer.querySelector('.media-composer__toolbar').getBoundingClientRect().top,
            previews: [...composer.querySelectorAll('.composer-material-single > .composer-material__preview')].map(
              (item) => item.getBoundingClientRect().height,
            ),
          }
        }, external)
        check(
          'canvas-production-caption-above-parameters',
          layout.count >= 1 &&
            layout.toolbarTop - layout.captionBottom >= 6 &&
            layout.previews.every((height) => height === 72),
          layout,
        )
      }
      await click(externalBody)
      await key('End', ['control'])
      await type('外部末字')
      await key('Z', ['control'])
      check(
        `${scope}-production-text-undo`,
        await ev((selector) => document.querySelector(selector).innerText.endsWith('保留镜头末字外部末'), externalBody),
      )
      await key('Y', ['control'])
      check(
        `${scope}-production-windows-redo`,
        await ev(
          (selector) =>
            document.querySelector(selector).innerText.endsWith('保留镜头末字外部末字') &&
            document.querySelector(selector).querySelectorAll('[data-video-frame-reference]').length === 2,
          externalBody,
        ),
      )
      check(
        `${scope}-no-obsolete-delete-action`,
        await ev((selector) => !document.querySelector(selector).innerText.includes('撤销删除'), external),
      )
      await driver.capture(`${scope}-external-before-generate`)
      await click(`${external} .media-composer__send`)
      if (scope === 'canvas') {
        const nodeSelector = `.react-flow__node[data-id="${setup.editorNodeIds.video}"]`
        await wait(
          () => ev((selector) => !!document.querySelector(`${selector} [data-generation-progress-ring]`), nodeSelector),
          'Canvas editor generation progress',
        )
        const status = await ev((selector) => {
          const node = document.querySelector(selector)
          const progress = node.querySelector('[data-generation-progress-ring]')
          return {
            ringCount: node.querySelectorAll('[data-generation-progress-ring]').length,
            editorTriggerCount: node.querySelectorAll('.workflow-image-editor-trigger').length,
            progressPhase: progress?.dataset.progressPhase,
            percent: progress?.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow'),
          }
        }, nodeSelector)
        check(
          'canvas-generating-progress-without-editor-overlay',
          status.ringCount === 1 && status.editorTriggerCount === 0,
          status,
        )
        await driver.capture('canvas-generating-progress-only')
      }
      await wait(
        () => {
          const records = fs
            .readFileSync(config.requestLog, 'utf8')
            .split(/\r?\n/u)
            .filter(Boolean)
            .map((row) => JSON.parse(row))
          const posts = records.filter((row) => row.method === 'POST' && row.path?.includes('generations/tasks'))
          return posts.length >= (scope === 'chat' ? 2 : 3)
        },
        `${scope} native simulated provider request`,
        45_000,
      )
      const records = fs
        .readFileSync(config.requestLog, 'utf8')
        .split(/\r?\n/u)
        .filter(Boolean)
        .map((row) => JSON.parse(row))
      const request = records.filter((row) => row.method === 'POST' && row.path?.includes('generations/tasks')).at(-1)
      const content = request?.nativeBody?.content ?? []
      const images = content.filter((item) => item.type === 'image_url')
      const text = content
        .filter((item) => item.type === 'text')
        .map((item) => item.text)
        .join('\n')
      const firstText = `@图片2 对应主源@视频1第 ${timestampText(active[0].timestamp)} 秒`
      const secondText = `@图片3 对应主源@视频1第 ${timestampText(active[1].timestamp)} 秒`
      check(
        `${scope}-actual-image-ordinal-mapping`,
        images.length === 3 &&
          text.indexOf(firstText) >= 0 &&
          text.indexOf(secondText) > text.indexOf(firstText) &&
          text.includes('修改前帧，保留镜头末字外部末字') &&
          !text.includes('{{hoodmagic:') &&
          !text.includes('该帧修改要求'),
        { images, text, active },
      )
      const submitted = await readDraft(scope)
      check(`${scope}-external-final-character-persisted`, submitted.prompt.endsWith('保留镜头末字外部末字'), submitted)
      const ordinaryHash = crypto.createHash('sha256').update(Buffer.from(media.image, 'base64')).digest('hex')
      check(`${scope}-ordinary-image-first`, images[0].image_url.url.includes(ordinaryHash), images[0])
      // For this 540x960 fixture the provider derivative preserves dimensions and all pixels.
      // Resolve only hash-addressed files in this run's isolated profile, then compare actual pixels.
      const annotationImages = path.join(config.profile, 'video-tool/local-assets/video-annotations/images')
      for (const [index, binding] of active.entries()) {
        const material = materials.find(
          (item) =>
            item.entryId === binding.entryId &&
            item.frameId === binding.frameId &&
            item.timestamp === binding.timestamp,
        )
        const localHash = /^video-annotation-([a-f0-9]{64})$/u.exec(material?.imageAssetId)?.[1]
        const nativeUrl = new URL(images[index + 1].image_url.url)
        const canvasTransport = /^\/video-inputs\/sha256\/([a-f0-9]{2})\/([a-f0-9]{64})\.png$/u.exec(nativeUrl.pathname)
        const nativeHash =
          scope === 'chat'
            ? /^\/video-operation-sources\/([a-f0-9]{64})\/\1\.png$/u.exec(nativeUrl.pathname)?.[1]
            : canvasTransport?.[1] === canvasTransport?.[2]?.slice(0, 2)
              ? canvasTransport?.[2]
              : undefined
        assert(
          localHash && nativeHash && nativeUrl.hostname === 'storage.provider-chain.invalid',
          'Unknown frame transport',
        )
        const localFile = path.join(annotationImages, `${localHash}.png`)
        const nativeFile = path.join(annotationImages, `${nativeHash}.png`)
        const [local, native] = await Promise.all([
          sharp(localFile).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
          sharp(nativeFile).ensureAlpha().raw().toBuffer({ resolveWithObject: true }),
        ])
        check(
          `${scope}-image-${index + 2}-bound-frame-pixels`,
          hash(localFile) === localHash &&
            hash(nativeFile) === nativeHash &&
            local.info.width === native.info.width &&
            local.info.height === native.info.height &&
            local.data.equals(native.data),
          { binding, material, nativeUrl: nativeUrl.href, nativeHash, localHash, dimensions: native.info },
        )
      }
      // Chat completion is exercised with the Canvas editor open on the next iteration.
      if (scope === 'chat') {
        report.generatedChatTaskId = await ev(
          async (prompt, sourceId) =>
            (await window.videoTool.listVideoTasks()).find((item) => item.id !== sourceId && item.prompt === prompt)
              ?.id,
          submitted.prompt,
          setup.videoTaskId,
        )
        assert(report.generatedChatTaskId, 'Submitted Chat task identity must be persisted')
      } else
        await wait(
          () =>
            ev(
              async (scope, prompt, setup) => {
                if (scope === 'chat') {
                  const task = (await window.videoTool.listVideoTasks()).find(
                    (item) => item.id !== setup.videoTaskId && item.prompt === prompt,
                  )
                  if (!task) return false
                  const latest = await window.videoTool.refreshVideoTask(task.id)
                  if (latest.status === 'failed') throw Error(JSON.stringify(latest.error))
                  return latest.status === 'succeeded'
                }
                const view = await window.videoTool.getVideoGenerationNodeView({
                  workflowId: setup.workflowId,
                  nodeId: setup.editorNodeIds.video,
                })
                const run = view.runs.find((item) => item.nodeId === setup.editorNodeIds.video)
                if (run?.status === 'failed') throw Error(JSON.stringify(run.error))
                return run?.status === 'succeeded'
              },
              scope,
              submitted.prompt,
              setup,
            ),
          `${scope} simulated job completed`,
          60_000,
        )
      if (scope === 'canvas') check(`${scope}-simulated-job-completed`, true)
      if (scope === 'canvas') {
        report.canvasResultView = await ev(
          (setup) =>
            window.videoTool.getVideoGenerationNodeView({
              workflowId: setup.workflowId,
              nodeId: setup.editorNodeIds.video,
            }),
          setup,
        )
        const artifact = report.canvasResultView.activeArtifact
        check(
          'canvas-result-owner-and-local-materialization',
          artifact?.workflowId === setup.workflowId &&
            artifact?.nodeId === setup.editorNodeIds.video &&
            artifact?.availability === 'available' &&
            artifact?.locator?.kind === 'controlled_local',
          artifact,
        )
        if (detailFollowup) {
          await click(`.react-flow__node[data-id="${setup.editorNodeIds.video}"] [data-media-viewer-trigger="video"]`)
          await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog .media-preview')),
            'generated-result preview')
          await click('.media-workspace-dialog .media-preview__actions button', ['编辑视频', 'Edit video'])
          await wait(() => ev(selector => !!document.querySelector(selector), promptSelector),
            'generated-result advanced editor')
          const newSession = await session('canvas')
          check('canvas-new-result-has-own-clean-edit-source',
            newSession.source.kind === 'generation_artifact' && newSession.source.artifactId === artifact.id &&
            !newSession.targetNodeId && await ev(selector => {
              const body = document.querySelector(selector)
              return body.innerText === '' && !body.querySelector('[data-video-frame-reference]') &&
                !document.querySelector('.media-workspace-dialog .video-annotation-canvas')
            }, promptSelector), newSession)
          await click('.media-workspace-dialog .video-advanced-editor__tool', ['矩形', 'Rectangle'])
          await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog .video-annotation-canvas')),
            'new generated-result marking')
          check('canvas-new-result-marking-does-not-inherit-original-graphics', await ev(() =>
            !document.querySelector('.media-workspace-dialog .video-annotation-canvas [data-annotation-id]')))
          await driver.capture('canvas-new-result-fresh-marking')
          await click('.media-workspace-dialog button', ['取消', 'Cancel'])
          await click('.media-workspace-dialog .media-window__edit-toolbar button', ['关闭媒体', 'Close media'])
          await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'new result editor closed')
        }
      }
      if (scope === 'chat') {
        const display = await wait(
          () =>
            ev(() =>
              [...document.querySelectorAll('.dream-task-card .generation-message-entry__prompt')]
                .map((item) => item.textContent)
                .find((value) => value.startsWith('先写chat连续正文') && !value.includes('{{hoodmagic:')),
            ),
          'generated Chat message displays readable references',
        )
        check(
          'production-generated-message-time-references',
          display.includes('00:04') &&
            display.includes('00:00') &&
            display.indexOf('修改后帧') < display.indexOf('修改前帧') &&
            display.endsWith('外部末字'),
          display,
        )
      }
    }
    if (detailFollowup) {
      await ev(() => {
        globalThis.__unifiedSessionOff?.()
        delete globalThis.__unifiedSessions.chat
        globalThis.__unifiedSessionOff = window.videoTool.chatMediaSessions.onSessionChanged(value => {
          globalThis.__unifiedSessions.chat = value
        })
      })
      const chatTitle = await ev(async id =>
        (await window.videoTool.getSessionState()).workspaceItems.find(item => item.id === id)?.title, setup.chat.id)
      await click('.workspace-item-select', [chatTitle])
      await wait(() => ev(title => document.querySelector('.topbar-context strong')?.textContent === title,
        chatTitle), 'Chat new-result workspace')
      const previewSelector = `[data-player-id^="chat-video:${report.generatedChatTaskId}:"] [aria-label="打开预览"]`
      await wait(() => ev(selector => {
        const button = document.querySelector(selector), figure = button?.closest('figure'), video = figure?.querySelector('video')
        if (!video || video.readyState < 2) return false
        button.scrollIntoView({ block: 'center', behavior: 'instant' })
        return true
      }, previewSelector), 'generated Chat result decoded')
      await driver.find(previewSelector)
      await driver.delay(700)
      await click(previewSelector)
      await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog .media-preview')),
        'generated Chat preview')
      await click('.media-workspace-dialog .media-preview__actions button', ['编辑视频', 'Edit video'])
      await wait(() => ev(selector => !!document.querySelector(selector), promptSelector), 'new Chat result edit')
      const newSession = await wait(() => session('chat'), 'new Chat session observation')
      check('chat-new-result-has-own-clean-edit-source',
        newSession.source.kind === 'video_task' && newSession.source.taskId === report.generatedChatTaskId &&
        await ev(selector => {
          const body = document.querySelector(selector)
          return body.innerText === '' && !body.querySelector('[data-video-frame-reference]') &&
            !document.querySelector('.media-workspace-dialog .video-annotation-canvas')
        }, promptSelector), newSession)
      await click('.media-workspace-dialog .video-advanced-editor__tool', ['矩形', 'Rectangle'])
      await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog .video-annotation-canvas')),
        'new Chat result marking')
      check('chat-new-result-marking-does-not-inherit-original-graphics', await ev(() =>
        !document.querySelector('.media-workspace-dialog .video-annotation-canvas [data-annotation-id]')))
      await driver.capture('chat-new-result-fresh-marking')
      await click('.media-workspace-dialog button', ['取消', 'Cancel'])
      await click('.media-workspace-dialog .media-window__edit-toolbar button', ['关闭媒体', 'Close media'])
      await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'new Chat result closed')
      await click('.workspace-item-select', [setup.canvas.title])
      await wait(() => ev(() => !!document.querySelector('.react-flow__node')), 'return to Canvas')
    }
    if (uiConsistency) {
      const added = await ev(async setup => {
        const api = window.videoTool, graph = await api.getWorkflowForCanvasItem(setup.canvas.id)
        const nodes = ['edit', 'extend'].map((mode, index) => ({
          id: `video-controls-${mode}`, type: 'video_generation', position: { x: 450 + index * 400, y: 430 },
          data: {
            label: `Video controls ${mode}`, labelMode: 'custom', generationMode: mode,
            prompt: '辅助素材测试正文', modelConfigId: setup.videoModel.id,
            duration: mode === 'edit' ? -1 : 5, resolution: '720p', ratio: 'adaptive',
            generateAudio: false, watermark: false, enableWebSearch: false, returnLastFrame: false,
            outputFormat: 'mp4',
          },
        }))
        const receipt = await api.applyCanvasCommand({
          commandId: 'video-controls-empty-nodes', workflowId: graph.id, expectedGraphRevision: graph.revision,
          operations: [{ type: 'add_nodes', nodes }],
        })
        if (!receipt.ok) throw Error(JSON.stringify(receipt))
        const saved = await api.getWorkflowForCanvasItem(setup.canvas.id)
        return Object.fromEntries(nodes.map(node => [node.data.generationMode,
          saved.nodes.find(candidate => candidate.data.label === node.data.label).id]))
      }, setup)
      report.emptyOperationNodeIds = added
      await driver.main(id => globalThis.__mediaInAppAudit.electron.BrowserWindow.fromId(id).webContents.reload(),
        report.runtime.windowId)
      await wait(() => ev(() => !!document.querySelector('.react-flow__node') && !!document.querySelector('.api-pill.ready')),
        'Canvas reloaded for new controls')
      const activate = async id => {
        if (await driver.find('.react-flow__controls-fitview')) await click('.react-flow__controls-fitview')
        const selector = `.react-flow__node[data-id="${id}"] .workflow-node-keyboard-activation`
        let found = false
        for (let attempt = 0; attempt < 160; attempt++) {
          if (await ev(selector => document.activeElement?.matches(selector), selector)) { found = true; break }
          await key('Tab', ['shift'])
        }
        assert(found, 'New video node keyboard activator')
        await key('Enter')
        await wait(() => ev(() => !!document.querySelector('.canvas-node-composer [aria-label="选择主视频"]')),
          'empty operation composer')
      }
      await activate(added.edit)
      await click('.canvas-node-composer [aria-label="视频模式"]')
      report.canvasModeOptions = await ev(() =>
        [...document.querySelectorAll('[role="option"]')].map(option => ({
          value: option.dataset.value, label: option.textContent.trim(), disabled: option.disabled,
        })))
      check('canvas-production-mode-labels-and-order',
        report.canvasModeOptions.map(option => option.label).join('|') ===
          '文生视频|全能参考|首帧参考|尾帧参考|首尾帧参考|视频编辑|视频延长', report.canvasModeOptions)
      await driver.capture('canvas-video-mode-order')
      await key('Escape')
      const controls = await ev(() => {
        const composer = document.querySelector('.canvas-node-composer'),
          primary = composer.querySelector('[aria-label="选择主视频"]'),
          aux = composer.querySelector('[aria-label="添加辅助素材"]')
        return {
          label: primary?.textContent.trim(), plus: !!primary?.querySelector('.lucide-plus'),
          primary: primary?.getBoundingClientRect().toJSON(), auxiliary: aux?.getBoundingClientRect().toJSON(),
          disabled: aux?.disabled, rebindText: composer.innerText.includes('重新绑定来源'),
        }
      })
      check('canvas-empty-edit-primary-and-auxiliary-controls',
        controls.label === '主视频' && controls.plus && !controls.disabled && !controls.rebindText &&
        controls.primary.width === 72 && controls.auxiliary.width === 32 &&
        controls.auxiliary.left >= controls.primary.right + 6, controls)
      await driver.capture('canvas-empty-edit-primary-and-auxiliary')
      const graphBefore = await ev(async id => window.videoTool.getWorkflowForCanvasItem(id), setup.canvas.id)
      await click('.canvas-node-composer [aria-label="添加辅助素材"]')
      await wait(() => ev(() => !!document.querySelector('[data-canvas-node-picking="true"]')), 'auxiliary node-pick mode')
      if (detailFollowup) {
        for (const [theme, width, height, zoom] of [
          ['light', 1266, 813, 1], ['dark', 1266, 813, 1.25], ['light', 996, 660, 1.5],
        ]) {
          // Change the ordinary App theme; the active picker remains bound to its target.
          await driver.surface(1266, 813, 1)
          if (await ev(theme => document.documentElement.dataset.theme !== theme, theme)) {
            // Settings persistence can repaint the previous trigger after a pointer click.
            for (let attempt = 0; attempt < 3; attempt++) {
              await click('.topbar-actions .topbar-select')
              await driver.delay(180)
              if (await driver.find('[role="option"]', theme === 'light' ? ['浅色', 'Light'] : ['深色', 'Dark'])) break
            }
            await click('[role="option"]', theme === 'light' ? ['浅色', 'Light'] : ['深色', 'Dark'])
          }
          await wait(() => ev(theme => document.documentElement.dataset.theme === theme, theme), 'node-pick theme')
          await driver.surface(width, height, zoom)
          const focus = await ev(() => {
            const stage = document.querySelector('.canvas-stage'),
              flow = stage.querySelector(':scope > .react-flow'),
              style = getComputedStyle(flow, '::after'), rect = flow.getBoundingClientRect()
            const brand = document.createElement('i')
            brand.style.color = 'var(--brand-solid)'
            stage.append(brand)
            const color = getComputedStyle(brand).color
            brand.remove()
            return {
              stage: rect.toJSON(), color, borderColor: style.borderTopColor,
              border: style.borderTopWidth, background: style.backgroundImage, pointerEvents: style.pointerEvents,
              inset: [style.top, style.right, style.bottom, style.left], transform: style.transform,
              selecting: stage.dataset.nodePicking, statusBar: !!document.querySelector('.canvas-node-picking__bar'),
              cornerHit: document.elementFromPoint(rect.left + 3, rect.top + 3)?.className,
            }
          })
          check(`canvas-node-pick-green-focus-${theme}-${zoom}`, focus.selecting === 'true' &&
            focus.statusBar && focus.borderColor === focus.color && parseFloat(focus.border) > 0 &&
            focus.background.includes('linear-gradient') && focus.pointerEvents === 'none' &&
            focus.inset.every(value => value === '0px') && focus.transform === 'none', focus)
          await driver.capture(`canvas-node-pick-green-focus-${theme}-${zoom}`)
        }
        await driver.surface(1266, 813, 1)
      }
      await click(`.react-flow__node[data-id="${setup.nodeIds.image}"]`)
      await wait(() => ev(async (itemId, targetId, assetId) => {
        const graph = await window.videoTool.getWorkflowForCanvasItem(itemId)
        return graph.edges.some(edge => edge.targetNodeId === targetId && edge.binding?.assetId === assetId)
      }, setup.canvas.id, added.edit, setup.assets.image.id), 'Main persisted auxiliary edge')
      check('canvas-auxiliary-picking-does-not-set-primary',
        await ev(async (itemId, targetId, count) => {
          const graph = await window.videoTool.getWorkflowForCanvasItem(itemId),
            node = graph.nodes.find(node => node.id === targetId)
          return graph.nodes.length === count && !node.data.primarySource && node.data.prompt === '辅助素材测试正文'
        }, setup.canvas.id, added.edit, graphBefore.nodes.length))
      await driver.capture('canvas-native-auxiliary-pick')
      // The theme/zoom audit leaves focus in the App topbar. Return keyboard
      // ownership to the Canvas before testing its native Escape shortcut.
      await ev(() => document.querySelector('.canvas-stage').focus({ preventScroll: true }))
      await key('Escape')
      await wait(() => ev(() => !document.querySelector('[data-canvas-node-picking="true"]')), 'exit auxiliary mode')
      if (detailFollowup) check('canvas-node-pick-focus-exit-cleans-up', await ev(() => {
        const stage = document.querySelector('.canvas-stage'),
          style = getComputedStyle(stage.querySelector(':scope > .react-flow'), '::after')
        return !stage.dataset.nodePicking && !document.querySelector('.canvas-node-picking__bar') &&
          ['none', 'normal'].includes(style.content)
      }))
      await click('.canvas-node-composer [aria-label="选择主视频"]')
      await wait(() => ev(() => !!document.querySelector('[data-canvas-node-picking="true"]')), 'primary node-pick mode')
      await click(`.react-flow__node[data-id="${setup.nodeIds.video}"]`)
      await wait(() => ev(async (itemId, targetId, assetId) =>
        (await window.videoTool.getWorkflowForCanvasItem(itemId)).nodes.find(node => node.id === targetId)
          ?.data.primarySource?.assetId === assetId, setup.canvas.id, added.edit, setup.assets.video.id),
        'Main persisted primary video')
      await wait(() => ev(() => !document.querySelector('[data-canvas-node-picking="true"]')), 'primary picker automatically closes')
      check('canvas-main-primary-and-auxiliary-identities',
        await ev(async (itemId, targetId, setup) => {
          const graph = await window.videoTool.getWorkflowForCanvasItem(itemId),
            node = graph.nodes.find(node => node.id === targetId),
            edges = graph.edges.filter(edge => edge.targetNodeId === targetId)
          return node.data.primarySource.assetId === setup.assets.video.id &&
            edges.some(edge => edge.targetHandle === 'referenceImages' && edge.binding.assetId === setup.assets.image.id) &&
            edges.some(edge => edge.targetHandle === 'referenceVideos' && edge.binding.assetId === setup.assets.video.id)
        }, setup.canvas.id, added.edit, setup))
      await driver.capture('canvas-bound-primary-and-auxiliary')
      if (twoDetails) check('canvas-ordinary-auxiliary-plus-at-first-prompt-line', await ev(() => {
        const composer = document.querySelector('.canvas-node-composer'),
          add = composer.querySelector('[aria-label="添加辅助素材"]').getBoundingClientRect(),
          prompt = composer.querySelector('.unified-video-prompt-editor__body').getBoundingClientRect()
        return Math.abs(add.top - prompt.top) < 1 &&
          prompt.left >= add.right && prompt.left - add.right <= 16 &&
          !composer.querySelector('[data-video-frame-reference]')
      }))
      await wait(() => ev(() => {
        const send = document.querySelector('.canvas-node-composer .media-composer__send')
        return send && !send.disabled
      }), 'picked references ready for real Main generation')
      await click('.canvas-node-composer .media-composer__send')
      const pickedRequest = await wait(() => {
        const posts = fs.readFileSync(config.requestLog, 'utf8').split(/\r?\n/u).filter(Boolean)
          .map(row => JSON.parse(row))
          .filter(row => row.method === 'POST' && row.path?.includes('generations/tasks'))
        return posts.length >= 4 ? posts.at(-1) : false
      }, 'node-picked materials reach native adapter request', 45_000)
      const pickedContent = pickedRequest.nativeBody?.content ?? []
      check('canvas-node-picked-materials-native-request',
        pickedContent.filter(item => item.type === 'image_url' && item.role === 'reference_image').length === 1 &&
        pickedContent.filter(item => item.type === 'video_url' && item.role === 'reference_video').length === 1 &&
        pickedContent.some(item => item.type === 'text' && item.text.includes('辅助素材测试正文')),
        pickedContent)
      report.nodePickedRequest = pickedRequest
      await wait(() => ev(async (workflowId, nodeId) =>
        (await window.videoTool.getVideoGenerationNodeView({ workflowId, nodeId })).activeArtifact?.availability === 'available',
        setup.workflowId, added.edit), 'node-picked simulated result saved', 60_000)
      check('canvas-node-picked-simulated-job-completed', true)
      await driver.capture('canvas-node-picked-result')
      await key('Escape')
      await activate(added.extend)
      check('canvas-empty-extend-primary-only',
        await ev(() => {
          const composer = document.querySelector('.canvas-node-composer')
          return composer.querySelector('[aria-label="选择主视频"]')?.textContent === '主视频' &&
            !composer.querySelector('[aria-label="添加辅助素材"]') &&
            !composer.innerText.includes('重新绑定来源')
        }))
      await driver.capture('canvas-empty-extend-primary-only')
      if (twoDetails) {
        await click('.canvas-node-composer [aria-label="选择主视频"]')
        await wait(() => ev(() => !!document.querySelector('[data-canvas-node-picking="true"]')),
          'extension primary picker')
        await click(`.react-flow__node[data-id="${setup.nodeIds.video}"]`)
        await wait(() => ev(async (itemId, nodeId, assetId) =>
          (await window.videoTool.getWorkflowForCanvasItem(itemId)).nodes.find(node => node.id === nodeId)
            ?.data.primarySource?.assetId === assetId, setup.canvas.id, added.extend, setup.assets.video.id),
          'extension primary source saved')
        // The fixture uses a fixed extension node, matching the user's source preview.
        await ev(async (itemId, nodeId) => {
          const api = window.videoTool, graph = await api.getWorkflowForCanvasItem(itemId)
          await api.saveWorkflow({ expectedRevision: graph.revision, workflow: {
            ...graph, nodes: graph.nodes.map(node => node.id === nodeId
              ? { ...node, data: { ...node.data, functionMode: 'video_extender' } } : node),
          } })
        }, setup.canvas.id, added.extend)
        const previewButton = `.react-flow__node[data-id="${added.extend}"] [data-media-viewer-trigger="video"]`
        await wait(() => ev(selector => !!document.querySelector(selector), previewButton), 'extension source preview ready')
        await click(previewButton)
        await wait(() => ev(() => !!document.querySelector('.media-workspace-dialog .media-preview')),
          'extension preview workspace')
        const previewControls = await ev(() => {
          const preview = document.querySelector('.media-workspace-dialog .media-preview'),
            buttons = [...preview.querySelectorAll('button')]
          return {
            noEdit: !buttons.some(button => button.textContent.trim() === '编辑视频'),
            download: buttons.some(button => button.textContent.trim() === '下载视频'),
            close: !!preview.querySelector('[aria-label="关闭预览"]'),
            video: !!preview.querySelector('video'),
          }
        })
        check('canvas-extension-preview-has-no-edit-entry',
          Object.values(previewControls).every(Boolean), previewControls)
        await click('.media-workspace-dialog [data-media-workspace-video-controls] [aria-label="播放视频"]')
        await wait(() => ev(() => {
          const video = document.querySelector('.media-workspace-dialog .media-preview video')
          return video?.readyState >= 2 && !video.paused && video.currentTime > 0
        }), 'extension preview plays through the real Main session')
        check('canvas-extension-preview-playback', true)
        await click('.media-workspace-dialog [data-media-workspace-video-controls] [aria-label="暂停视频"]')
        await driver.capture('canvas-extension-preview-without-edit-entry')
        await click('.media-workspace-dialog .media-preview__actions [aria-label="关闭预览"]')
        await wait(() => ev(() => !document.querySelector('.media-workspace-dialog')), 'extension preview closed')
      }
    }
    report.requests = fs
      .readFileSync(config.requestLog, 'utf8')
      .split(/\r?\n/u)
      .filter(Boolean)
      .map((row) => JSON.parse(row))
    check('same-main-window', (await driver.windows()).length === 1)
    if (config.packaged) report.packaging = 'Passed'
    report.status = 'Passed'
  } catch (error) {
    report.status = 'Failed'
    report.error = String(error.stack || error)
    if (driver) {
      await driver.capture('production-app-failure').catch(() => {})
      report.failureDom = await driver.evaluate(() => document.body.innerText).catch(() => null)
    }
  } finally {
    clearTimeout(timer)
    if (driver) report.ipc = await driver.main(() => globalThis.__mediaInAppAudit.promptAuditIpc).catch(() => [])
    if (driver)
      report.rendererConsole = await driver.main(() => globalThis.__mediaInAppAudit.promptConsole).catch(() => [])
    if (driver)
      await driver.finish().catch((error) => {
        report.cleanupError = String(error)
      })
    if (child?.exitCode === null) child.kill()
    if (hash(entry) !== entryHash) {
      report.status = 'Blocked'
      report.error = 'Build changed during acceptance'
    }
    if (packagedArchive && hash(packagedArchive) !== packagedArchiveHash) {
      report.status = 'Blocked'
      report.error = 'Packaged application changed during acceptance'
    }
    if (report.network?.length) {
      report.status = 'Failed'
      report.unexpectedNetwork = report.network
    }
    report.finishedAt = new Date().toISOString()
    fs.writeFileSync(path.join(output, 'electron-process.log'), processLog)
    publish()
    console.log(`Production App ${report.status}: ${output}`)
  }
  if (report.status !== 'Passed') process.exitCode = 1
}
run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
