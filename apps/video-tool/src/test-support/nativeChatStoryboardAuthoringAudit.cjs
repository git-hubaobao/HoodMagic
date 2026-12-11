'use strict'
// Built Electron, real Renderer/preload/Main/SQLite. No assistant model in this audit.
const { app, BrowserWindow, dialog, ipcMain, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { pathToFileURL } = require('node:url')
const { root, applicationRoot, profile, output, temp, phase } = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))
const within = (base, target) => {
  const rel = path.relative(base, target)
  return !!rel && !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep)
}
assert(within(path.join(root, 'tmp'), profile) && within(path.join(root, 'tmp'), temp) && within(path.join(root, 'output'), output))
assert.equal(app.getPath('userData'), profile)
app.setAppPath(applicationRoot)
app.setName('HoodMagic')
app.commandLine.appendSwitch('use-angle', 'd3d11-warp')
const result = { phase, checks: [], mediaSubmissions: 0, screenshots: [], assistantModel: 'Not used' }
const generationChannels = new Set(['hoodmagic:chat-text:submit', 'hoodmagic:storyboard:startStoryboardCellGeneration', 'video-tool:canvas-node-generation-start'])
const originalHandle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, handler) => originalHandle(channel, generationChannels.has(channel) ? () => {
  result.mediaSubmissions++
  throw Error('Generation is forbidden in this audit')
} : handler)
let finished = false, win
const finish = async error => {
  if (finished) return
  finished = true
  result.status = error || result.mediaSubmissions ? 'Failed' : 'Passed'
  if (error) {
    result.error = error.stack ?? (typeof error === 'object' ? JSON.stringify(error) : String(error))
    if (win && !win.isDestroyed()) result.failureUi = await win.webContents.executeJavaScript('document.body.innerText.slice(0,3500)').catch(() => null)
  }
  fs.writeFileSync(path.join(output, `${phase}-result.json`), JSON.stringify(result, null, 2))
  if (result.status === 'Passed') app.quit()
  else app.exit(1)
}
process.on('uncaughtException', finish)
process.on('unhandledRejection', finish)
let auditEndpoint
require('node:diagnostics_channel').channel('undici:request:create').subscribe(({ request }) => {
  if (!auditEndpoint || `${request.origin}${request.path}` !== auditEndpoint) void finish(Error('Unexpected Main HTTP request'))
})
const pause = (ms = 180) => new Promise(resolve => setTimeout(resolve, ms))
const wait = async (read, label) => {
  const start = Date.now()
  while (Date.now() - start < 13000) {
    const value = await read()
    if (value) return value
    await pause(60)
  }
  throw Error(`Timed out: ${label}`)
}
const evidence = (name, data) => result.checks.push({ name, status: 'Passed', ...data })

app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_, reply) => reply({ cancel: true }))
  win = await wait(() => BrowserWindow.getAllWindows().find(w => /\/renderer\/index.html/.test(w.webContents.getURL()) && !w.webContents.isLoading()), 'production window')
  win.setSize(1500, 900)
  win.show(); win.restore(); win.focus()
  win.webContents.setBackgroundThrottling(false)
  const ev = (fn, ...args) => win.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true)
  const capture = async label => {
    await pause()
    const file = `${phase}-${label}.png`
    fs.writeFileSync(path.join(output, file), (await win.webContents.capturePage()).toPNG())
    result.screenshots.push(file)
  }
  const click = async (selector, pattern = '') => {
    await wait(() => ev((selector, pattern) => {
      const e = [...document.querySelectorAll(selector)].find(x => x.getClientRects().length && !x.disabled && (!pattern || [x.getAttribute('aria-label'), x.textContent.trim()].some(label => label && new RegExp(pattern).test(label))))
      if (!e) return false
      e.click()
      return true
    }, selector, pattern), `${selector} ${pattern}`)
    await pause()
  }
  const type = (selector, text) => ev((selector, text) => {
    const e = document.querySelector(selector)
    if (!e || e.readOnly) throw Error('Missing editable input: ' + selector)
    e.focus()
    Object.getOwnPropertyDescriptor(e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(e, text)
    e.dispatchEvent(new Event('input', { bubbles: true }))
  }, selector, text)
  const field = selector => ev(selector => document.querySelector(selector)?.value, selector)
  const item = () => ev(async () => (await window.videoTool.getSessionState()).workspaceItems.find(i => i.title === 'Synthetic Chat authoring'))
  const navigate = async (label, selector) => {
    await wait(async () => {
      if (await ev(css => [...document.querySelectorAll(css)].some(x => x.getClientRects().length), selector)) return true
      await click('.nav-list button', `^${label}$`)
      return false
    }, `${label} workspace`)
  }
  const closeTextRecords = async () => {
    if (await ev(() => Boolean(document.querySelector('.chat-text-records-dialog')))) {
      await click('.chat-text-toolbar button', '^关闭文字记录$')
      await wait(() => ev(() => !document.querySelector('.chat-text-records-dialog')), 'closed Chat text records')
    }
  }
  const openChat = async () => {
    await navigate('工作台', '.app-workspace[data-view=workspace]')
    if (!await ev(() => Boolean(document.querySelector('.chat-text-records-dialog')))) {
      const chat = await wait(item, 'native Chat workspace item')
      const row = `.workspace-item-row:has([data-workspace-item-id="${chat.id}"])`
      await click(`${row} .workspace-item-select`)
      await click(`${row} .action-menu-trigger`)
      await click('[role=menuitem]', '^文字记录…$')
    }
    await wait(() => field('.chat-text-composer textarea').then(v => typeof v === 'string'), 'native Chat text records')
  }
  const getChat = ({ id, workspaceItemId }) => ev(r => window.videoTool.getChatTextMessage(r), { messageId: id, workspaceItemId })
  const draft = workspaceItemId => ev(id => window.videoTool.getChatTextDraft(id), workspaceItemId)
  const versions = ({ id, workspaceItemId }) => ev(r => window.videoTool.listChatTextVersions(r), { messageId: id, workspaceItemId })
  const messageField = id => `[data-message-id="${id}"] textarea`
  const getBook = id => ev(id => window.videoTool.getStoryboardBook(id), id)
  const cell = (doc, id) => doc.cells.find(c => c.cellId === id)
  const cellSelector = id => `[data-grid-address="${id}"]`
  const beginText = async id => {
    const css = cellSelector(id)
    await wait(() => ev(css => {
      const e = document.querySelector(css)
      if (!e) return false
      e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); e.focus()
      ;(e.querySelector('textarea') ?? e).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      return true
    }, css), `cell ${id}`)
    await wait(() => field(`${css} textarea:not([readonly])`).then(v => typeof v === 'string'), `editable cell ${id}`)
    return `${css} textarea`
  }
  const editCell = async (bookId, id, text) => {
    await type(await beginText(id), text)
    await wait(async () => cell(await getBook(bookId), id).value.text === text, `saved cell ${id}`)
    await ev(() => document.activeElement.blur())
  }
  const canvasTitle = 'Synthetic adopted Chat version'
  const graph = id => ev(id => window.videoTool.getWorkflowForCanvasItem(id), id)
  const creative = request => ev(request => window.videoTool.creative(request), request).then(x => x.result)
  const workspace = () => navigate('工作台', '.app-workspace[data-view=workspace]')
  const openCanvas = async () => {
    await closeTextRecords()
    await workspace()
    await click('.workspace-item-select', `^${canvasTitle}$`)
    await wait(() => ev(() => Boolean(document.querySelector('.canvas-stage'))), 'native adopted Canvas')
  }
  const openText = async id => {
    const node = `.react-flow__node[data-id="${id}"] [data-canvas-node-interaction-region=content]`
    const editor = `textarea[data-text-document-node-id="${id}"]`
    await wait(() => ev(css => {
      const e = document.querySelector(css)
      if (!e?.getClientRects().length) return false
      e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      return true
    }, node), 'native adopted text node')
    await wait(() => field(editor).then(v => typeof v === 'string'), 'native adopted text editor')
    return editor
  }
  const stateFile = path.join(temp, 'audit-state.json')
  if (phase === 'restart') {
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'))
    await openCanvas()
    const graphAfterRestart = await graph(saved.adoption.canvasId)
    assert.equal(graphAfterRestart.id, saved.adoption.workflowId)
    const reopenedText = await openText(saved.adoption.targetNodeId)
    assert.equal(await field(reopenedText), saved.adoption.body)
    await capture('adopted-canvas')
    await click('dialog[open] button', '^保存并关闭$')
    evidence('Chat → Canvas: same adopted node and human-edited body reopen in the native editor', saved.adoption)
    await openChat()
    const actual = await getChat(saved.message)
    assert.deepEqual(actual, saved.message)
    await wait(async () => await field(messageField(actual.id)) === actual.text, 'reopened original Chat textarea')
    assert.deepEqual(await draft(actual.workspaceItemId), saved.draft)
    evidence('Chat: original message ID, draft and saved revision survive restart', { itemId: actual.workspaceItemId, messageId: actual.id, revision: actual.revision })
    await capture('chat')
    await navigate('分镜本', '.storyboard-workspace, .storyboard-sheet')
    if (!await ev(() => Boolean(document.querySelector('.storyboard-sheet')))) await click('.storyboard-book-open')
    const reopened = await getBook(saved.bookId)
    for (const expected of saved.cells) assert.deepEqual(cell(reopened, expected.cellId), expected)
    const selector = await beginText(saved.motionId)
    assert.equal(await field(selector), cell(reopened, saved.motionId).value.text)
    evidence('Storyboard: same third-shot cells and exact saved values after restarting Electron', { bookId: saved.bookId, cells: saved.cells.map(c => c.cellId) })
    await capture('storyboard')
    await finish()
    return
  }

  await ev(() => window.videoTool.getSessionState())
  await pause(680)
  await navigate('工作台', '.app-workspace[data-view=workspace][data-view] .workspace-tree:not([hidden])')
  await click('button', '^新建任务$')
  await wait(() => ev(() => Boolean(document.querySelector('.new-task-dialog input:not([type=radio])'))), 'new workspace modal')
  await type('.new-task-dialog input:not([type=radio])', 'Synthetic Chat authoring')
  await click('.workspace-kind-card input[value=chat]')
  await click('.new-task-dialog button', '^创建$')
  const chat = await wait(item, 'native Chat workspace item')
  await openChat()
  const composer = '.chat-text-composer textarea', list = () => ev(workspaceItemId => window.videoTool.listChatTextMessages({ workspaceItemId }), chat.id)
  const original = 'Synthetic native Chat dialogue, revision one.'
  await type(composer, original)
  await click('.chat-text-toolbar button', '^保存修改$')
  await wait(async () => (await draft(chat.id)).text === original, 'draft saved')
  assert.equal((await list()).items.length, 0)
  await click('.chat-text-composer button', '^保存为消息$')
  const message = await wait(async () => (await list()).items.find(m => m.text === original), 'formal Chat message')
  await type(messageField(message.id), 'Synthetic native Chat dialogue, manual revision two.')
  await click('.chat-text-toolbar button', '^保存修改$')
  const edited = await wait(async () => { const m = await getChat(message); return m.revision > message.revision && m }, 'manual Chat edit saved')
  await click(`[data-message-id="${message.id}"] button`, '^历史版本$')
  await wait(() => ev(original => [...document.querySelectorAll('.chat-text-history pre')].some(e => e.textContent === original), original), 'immutable historical version shown')
  await capture('chat-history')
  await ev(original => {
    const revision = [...document.querySelectorAll('.chat-text-history pre')].find(e => e.textContent === original)
    revision.parentElement.querySelector('button').click()
  }, original)
  const restored = await wait(async () => { const m = await getChat(message); return m.revision > edited.revision && m }, 'Chat revision restored in place')
  assert.equal(restored.text, original)
  assert((await versions(message)).some(v => v.revision === edited.revision && v.text === edited.text))
  await type(composer, 'A separate unsent draft.')
  await click('.chat-text-toolbar button', '^保存修改$')
  const savedDraft = await wait(async () => { const d = await draft(chat.id); return d.text === 'A separate unsent draft.' && d }, 'new draft not published')
  assert.deepEqual((await list()).items, [restored])
  evidence('Chat: native input draft, formal message, same-ID edit and version restore', { workspaceItemId: chat.id, messageId: message.id, revisions: [message.revision, edited.revision, restored.revision], canvasAdoption: 'Separate checks below' })

  await closeTextRecords()
  await click('button', '^新建任务$')
  await wait(() => ev(() => Boolean(document.querySelector('.new-task-dialog input:not([type=radio])'))), 'new Canvas dialog')
  await type('.new-task-dialog input:not([type=radio])', canvasTitle)
  await click('.workspace-kind-card input[value=canvas]')
  await click('.new-task-dialog button', '^创建$')
  const canvas = await wait(() => ev(async title => (await window.videoTool.getSessionState()).workspaceItems.find(i => i.title === title), canvasTitle), 'new Canvas task')
  const target = await graph(canvas.id)
  const project = await creative({ type: 'createProject', operationId: randomUUID(), title: 'Isolated native adoption project', creationMode: 'mixed' })
  for (const id of [canvas.id, chat.id]) await creative({ type: 'moveTask', operationId: randomUUID(), projectId: project.projectId, workspaceItemId: id, expectedRevision: 0 })
  const config = await creative({ type: 'localMcpConfigure', operationId: randomUUID(), enabled: true, port: 0, expectedRevision: 0 })
  const endpoint = new URL(config.endpoint)
  assert.equal(endpoint.hostname, '127.0.0.1')
  assert.equal(endpoint.protocol, 'http:')
  auditEndpoint = endpoint.href
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
  const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
  const client = new Client({ name: 'isolated-native-adoption-audit', version: '1.0.0' })
  let grant, adoption
  try {
    grant = await creative({ type: 'localMcpCreateClient', operationId: randomUUID(), name: 'Ephemeral native adoption audit', projectId: project.projectId })
    await client.connect(new StreamableHTTPClientTransport(endpoint, { requestInit: { headers: { Authorization: `Bearer ${grant.token}` } } }))
    const call = async (name, args) => {
      const rpc = await client.callTool({ name, arguments: args, _meta: { 'hoodmagic/operationToken': randomUUID() } })
      assert(!rpc.isError, `${name} rejected: ${JSON.stringify(rpc.structuredContent ?? rpc.content)}`)
      return rpc.structuredContent.result
    }
    const { targetNodeId, sourceMessageId, sourceMessageRevision } = await call('chat_text_to_canvas', {
      workspaceItemId: chat.id, messageId: message.id, expectedMessageRevision: restored.revision,
      sourceRevision: edited.revision, targetWorkspaceItemId: canvas.id, expectedGraphRevision: target.revision,
    })
    assert.equal(sourceMessageId, message.id)
    assert.equal(sourceMessageRevision, edited.revision)
    assert.notEqual(edited.text, restored.text)
    assert(!target.nodes.some(n => n.id === targetNodeId))
    await openChat()
    await openCanvas()
    const editor = await openText(targetNodeId)
    assert.equal(await field(editor), edited.text)
    await capture('adopted-historical-chat-text')
    const body = 'Synthetic Canvas takeover of adopted Chat text.'
    await type(editor, body)
    await click('dialog[open] button', '^保存并关闭$')
    await wait(async () => (await graph(canvas.id)).nodes.find(n => n.id === targetNodeId)?.data.documentText === body, 'Canvas human edit persisted')
    const readBack = await call('canvas_read', { workflowId: target.id })
    assert.equal(readBack.nodes.find(n => n.id === targetNodeId).data.documentText, body)
    assert.deepEqual(await getChat(message), restored)
    assert.deepEqual(await draft(chat.id), savedDraft)
    adoption = { canvasId: canvas.id, workflowId: target.id, targetNodeId, sourceMessageId, sourceMessageRevision, body }
    evidence('Chat → Canvas: exact historical version selected via production local MCP, edited in native editor and read back via canvas_read', { ...adoption, nativeChatDraftAndMessageUnchanged: true, modelRequests: 0 })
  } finally {
    await client.close()
    if (grant) await creative({ type: 'localMcpRevokeClient', operationId: randomUUID(), id: grant.client.clientId, expectedRevision: grant.client.revision })
    await creative({ type: 'localMcpConfigure', operationId: randomUUID(), enabled: false, port: 0, expectedRevision: config.revision })
    auditEndpoint = undefined
  }
  await navigate('分镜本', '.storyboard-workspace')
  await click('.storyboard-actions button', '^新建分镜本$')
  await wait(() => ev(() => Boolean(document.querySelector('.storyboard-sheet'))), 'native storyboard sheet')
  const book = await wait(async () => (await ev(() => window.videoTool.listStoryboardBooks({ limit: 100 }))).items.find(i => i.title === '新分镜本'), 'new storyboard')
  const bookId = book.bookId
  const apply = (operation, guard = {}) => ev(req => window.videoTool.applyStoryboardCommand(req), { commandId: randomUUID(), clientId: 'isolated-second-editor', bookId, operation, guard })
  let board = await getBook(bookId)
  if (board.rows.length < 3) await apply({ kind: 'insertRows', count: 3 - board.rows.length }, { structureRevision: board.book.structureRevision })
  board = await getBook(bookId)
  const third = board.rows.find(r => Number(r.shotNumber) === 3)
  assert(third)
  const motionColumn = board.columns.find(c => c.binding.kind === 'prompt' && c.binding.role === 'camera')
  const imageColumn = board.columns.find(c => c.kind === 'image')
  const dialogueColumn = board.columns.find(c => c.binding.kind === 'prompt' && c.binding.role === 'dialogue')
  // Templates without a spoken-dialogue column can have a dedicated, real text cell.
  if (!dialogueColumn) await apply({ kind: 'insertColumn', column: { title: 'Synthetic dialogue', kind: 'text', binding: { kind: 'prompt', role: 'dialogue', semanticOrder: 710 }, options: [] } }, { structureRevision: board.book.structureRevision })
  board = await getBook(bookId)
  const selected = col => board.cells.find(c => c.rowId === third.rowId && c.columnId === col.columnId)
  const motion = selected(motionColumn), image = selected(imageColumn), dialogue = selected(dialogueColumn ?? board.columns.find(c => c.title === 'Synthetic dialogue'))
  assert(motion && image && dialogue)
  const originalPath = path.join(temp, 'synthetic-third-shot.png')
  await require('sharp')({ create: { width: 320, height: 240, channels: 3, background: '#244f69' } }).png().toFile(originalPath)
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [originalPath] })
  const { cellId, columnId, rowId, valueRevision } = image
  await ev(r => window.videoTool.importStoryboardCellMedia(r), { commandId: randomUUID(), target: { cellId, bookId, columnId, rowId }, expectedValueRevision: valueRevision, role: imageColumn.binding.role ?? 'reference_image' })
  await editCell(bookId, dialogue.cellId, 'Synthetic spoken line: the pier is quiet.')
  await editCell(bookId, motion.cellId, 'Synthetic manual camera push.')
  const before = await getBook(bookId)
  const cameraPatch = text => ({ kind: 'setCameraMotionText', cellId: motion.cellId, text })
  const guard = { cells: [{ cellId: motion.cellId, expectedValueRevision: cell(before, motion.cellId).valueRevision }] }
  await apply(cameraPatch('Synthetic selected shot: gentle tilt.'), guard)
  const patched = await getBook(bookId)
  for (const c of before.cells.filter(c => c.cellId !== motion.cellId)) assert.deepEqual(cell(patched, c.cellId), c)
  assert(cell(patched, image.cellId).value.slots.length > 0)
  assert(cell(patched, dialogue.cellId).value.text.length > 0)
  const motionField = await beginText(motion.cellId)
  await wait(async () => await field(motionField) === 'Synthetic selected shot: gentle tilt.', 'same third-shot editor reads command result')
  await capture('storyboard-command-takeover')
  await editCell(bookId, motion.cellId, 'Synthetic human takeover: pull back.')
  await assert.rejects(() => apply(cameraPatch('Attempted stale overwrite.'), guard))
  assert.equal(cell(await getBook(bookId), motion.cellId).value.text, 'Synthetic human takeover: pull back.')
  await click('.storyboard-sheet button', '^撤销$')
  await wait(async () => cell(await getBook(bookId), motion.cellId).value.text === 'Synthetic selected shot: gentle tilt.', 'native Undo')
  await click('.storyboard-sheet button', '^重做$')
  await wait(async () => cell(await getBook(bookId), motion.cellId).value.text === 'Synthetic human takeover: pull back.', 'native Redo')
  const final = await getBook(bookId)
  for (const c of before.cells.filter(c => c.cellId !== motion.cellId)) assert.deepEqual(cell(final, c.cellId), c)
  evidence('Storyboard: real guarded command, original editor takeover, same-field refusal, undo and redo', { bookId, rowId, motionCellId: motion.cellId, originalImageCellId: image.cellId, dialogueCellId: dialogue.cellId, unchangedOtherCells: before.cells.length - 1, source: 'Guarded production command via trusted preload, not natural-language Agent' })
  await capture('storyboard-after-redo')
  fs.writeFileSync(stateFile, JSON.stringify({ message: restored, draft: savedDraft, adoption, bookId, motionId: motion.cellId, cells: [motion, dialogue, image].map(c => cell(final, c.cellId)) }))
  await finish()
}).catch(finish)
setTimeout(() => finish(Error('Audit timeout')), 120000).unref()
import(pathToFileURL(path.join(applicationRoot, 'out/main/index.js')).href).catch(finish)
