'use strict'

// Full packaged App, isolated profile, real Main persistence, no providers.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const net = require('node:net')
const { spawn } = require('node:child_process')

const root = path.resolve(__dirname, '..')
const executable = path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
async function until(read, label, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await read()
    if (value) return value
    await pause(100)
  }
  throw Error('Timed out: ' + label)
}

async function launch(profile, output, phase) {
  const server = net.createServer()
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const port = server.address().port
  await new Promise(resolve => server.close(resolve))
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  const child = spawn(executable, ['--user-data-dir=' + profile, '--remote-debugging-port=' + port,
    '--remote-debugging-address=127.0.0.1', '--use-angle=d3d11-warp'],
  { cwd: path.dirname(executable), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = '', socket
  child.stdout.on('data', data => { log += data })
  child.stderr.on('data', data => { log += data })
  try {
    const target = await until(async () => {
      try { return (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json())
        .find(value => value.type === 'page' && value.url.includes('/renderer/index.html')) }
      catch { return undefined }
    }, 'packaged renderer')
    socket = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true })
      socket.addEventListener('error', reject, { once: true })
    })
    let sequence = 0
    const pending = new Map()
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data), entry = pending.get(message.id)
      if (!entry) return
      pending.delete(message.id)
      clearTimeout(entry.timer)
      message.error ? entry.reject(Error(JSON.stringify(message.error))) : entry.resolve(message.result)
    })
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = ++sequence, timer = setTimeout(() => { pending.delete(id); reject(Error('CDP timeout: ' + method)) }, 30000)
      pending.set(id, { resolve, reject, timer })
      socket.send(JSON.stringify({ id, method, params }))
    })
    const evaluate = async (fn, ...args) => {
      const value = await send('Runtime.evaluate', { expression: '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')', awaitPromise: true, returnByValue: true })
      if (value.exceptionDetails) throw Error(JSON.stringify(value.exceptionDetails))
      return value.result.value
    }
    const ready = () => until(() => evaluate(() => !!window.videoTool && !!document.querySelector('.nav-list')), 'App ready')
    const reload = async () => { await send('Page.reload'); await ready() }
    const capture = async name => {
      const shot = await send('Page.captureScreenshot', { format: 'png' })
      await fs.writeFile(path.join(output, name + '.png'), Buffer.from(shot.data, 'base64'))
    }
    const close = async () => {
      await evaluate(() => { setTimeout(() => window.close(), 50) })
      await until(() => child.exitCode !== null, 'App close through save barrier', 15000)
      socket.close()
      await fs.writeFile(path.join(output, phase + '-process.log'), log)
    }
    await ready()
    return { evaluate, send, reload, capture, close }
  } catch (error) {
    socket?.close()
    if (child.exitCode === null) child.kill()
    await fs.writeFile(path.join(output, phase + '-process.log'), log)
    throw error
  }
}

async function main() {
  await fs.mkdir(path.join(root, 'tmp/canvas-floating-toolbar'), { recursive: true })
  const profile = await fs.mkdtemp(path.join(root, 'tmp/canvas-floating-toolbar/profile-'))
  const output = path.join(root, 'output/canvas-floating-toolbar-2026-11-02/packaged-' + path.basename(profile))
  await fs.mkdir(output, { recursive: true })
  const report = { status: 'Unrun', profile, executable, realProviderCalls: 0, cloudUploads: 0, cases: [] }
  const persist = () => fs.writeFile(path.join(output, 'result.json'), JSON.stringify(report, null, 2))
  let app, identity
  try {
    app = await launch(profile, output, 'launch')
    identity = await app.evaluate(async () => {
      const api = window.videoTool
      const session = await api.createWorkspaceItem({ kind: 'canvas', title: '悬浮操作组隔离验收' })
      const item = session.workspaceItems.find(value => value.title === '悬浮操作组隔离验收')
      const graph = await api.getWorkflowForCanvasItem(item.id)
      const result = await api.applyCanvasCommand({ commandId: crypto.randomUUID(), workflowId: graph.id, expectedGraphRevision: graph.revision,
        operations: [{ type: 'add_nodes', nodes: [{ id: 'toolbar-underlay', type: 'text_generation', position: { x: 0, y: 0 },
          data: { label: '经过工具条下方的节点', prompt: '', generationPrompt: '',
            documentText: '节点经过操作区，按钮仍保持清晰。只验证本地界面，不执行生成。',
            providerId: '', model: '', temperature: 0.7, maxTokens: 4096 } }] }] })
      if (!result.ok) throw Error(JSON.stringify(result))
      await api.setActiveWorkspaceItem(item.id)
      return { itemId: item.id, workflowId: graph.id }
    })
    report.identity = identity
    for (const [index, theme] of ['dark', 'light'].entries()) {
      await app.evaluate(async (theme, sequence) => window.videoTool.patchUserPreferences({ operationId: crypto.randomUUID(),
        clientId: 'floating-toolbar-audit', sequence, patch: { appearanceTheme: theme, interfaceLanguage: 'zh' } }), theme, index + 1)
      await app.reload()
      await until(() => app.evaluate(() => !!document.querySelector('.canvas-operations-island') && !!document.querySelector('.react-flow__node')), 'Canvas and real node')
      const state = await app.evaluate(() => {
        const island = document.querySelector('.canvas-operations-island'), style = getComputedStyle(island), box = island.getBoundingClientRect(),
          stage = document.querySelector('.canvas-stage'), bar = document.querySelector('.canvas-toolbar').getBoundingClientRect(),
          spacer = document.querySelector('.canvas-toolbar-spacer').getBoundingClientRect(), node = document.querySelector('.react-flow__node').getBoundingClientRect(),
          hit = document.elementFromPoint(box.left + 2, box.top + box.height / 2)
        return { theme: document.documentElement.dataset.theme, background: style.backgroundColor, shadow: style.boxShadow, radius: style.borderRadius,
          overlapsNode: node.left < box.right && node.right > box.left && node.top < box.bottom && node.bottom > box.top,
          islandReceivesInput: island.contains(hit), blankPassesThrough: stage.contains(document.elementFromPoint(spacer.x + spacer.width / 2, bar.y + bar.height / 2)),
          controls: [...island.querySelectorAll('button')].map(button => ({ label: button.getAttribute('aria-label') || button.textContent, disabled: button.disabled })),
          menu: !!island.querySelector('.canvas-project-menu>button'), saveTemplate: !!island.querySelector('.canvas-project-action') }
      })
      assert.equal(state.theme, theme)
      assert.match(state.background, /^rgb\(/)
      assert.equal(state.radius, '12px')
      assert.notEqual(state.shadow, 'none')
      assert(state.overlapsNode && state.islandReceivesInput && state.blankPassesThrough && state.menu && state.saveTemplate, JSON.stringify(state))
      await app.capture(theme + '-node-under-toolbar')
      const menuPoint = await app.evaluate(() => {
        const box = document.querySelector('.canvas-project-menu>button').getBoundingClientRect()
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
      })
      await app.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...menuPoint, button: 'left', clickCount: 1 })
      await app.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...menuPoint, button: 'left', clickCount: 1 })
      await until(() => app.evaluate(() => !!document.querySelector('.project-command-menu:not([hidden])')), 'Project menu opens over real node')
      await app.capture(theme + '-project-menu')
      await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
      try {
        await until(() => app.evaluate(() => !document.querySelector('.project-command-menu:not([hidden])') && document.activeElement === document.querySelector('.canvas-operations-island .canvas-project-menu>button')), 'Menu closes and returns focus', 3000)
      } catch (error) {
        report.focusDiagnostic = await app.evaluate(() => ({ focus: document.activeElement?.outerHTML,
          focused: document.hasFocus(), menuOpen: !!document.querySelector('.project-command-menu:not([hidden])'),
          triggers: [...document.querySelectorAll('.canvas-project-menu>button')].map(element => element.outerHTML) }))
        throw error
      }
      report.cases.push({ name: theme + '-floating-toolbar-and-project-menu', status: 'Passed', ...state })
      await persist()
    }
    await app.close(); app = undefined
    app = await launch(profile, output, 'restart')
    await until(() => app.evaluate(() => !!document.querySelector('.canvas-operations-island')), 'Canvas retained on restart')
    const retained = await app.evaluate(async ({ itemId, workflowId }) => {
      const session = await window.videoTool.getSessionState(), graph = await window.videoTool.getWorkflowForCanvasItem(itemId)
      return session.activeWorkspaceItem.id === itemId && graph.id === workflowId && graph.nodes.length === 1 && document.documentElement.dataset.theme === 'light'
    }, identity)
    assert(retained)
    await app.capture('restart-light-toolbar')
    report.cases.push({ name: 'restart-retains-canvas-node-theme', status: 'Passed' })
    await app.close(); app = undefined
    report.status = 'Passed'
    report.asarSha256 = crypto.createHash('sha256').update(await fs.readFile(path.join(path.dirname(executable), 'resources/app.asar'))).digest('hex')
    report.finishedAt = new Date().toISOString()
    await persist()
    console.log('FLOATING_TOOLBAR_PACKAGE_PASSED ' + path.relative(root, output))
  } catch (error) {
    report.status = 'Failed'; report.error = String(error.stack || error)
    if (app) { try { await app.capture('failure'); await app.close() } catch {} }
    await persist(); throw error
  }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
