'use strict'

async function verifyColdInteractiveState({ driver, prior, report, wait, assert }) {
  const observe = driver.evaluate
  const visible = selector => observe(selector => [...document.querySelectorAll(selector)].some(element => element.getClientRects().length), selector)
  const record = (id, ux, detail) => report.observations.push({ id, ux, status: 'Passed',
    evidenceClass: 'New actual isolated App process + native UI + production Main/SQLite', ...detail })
  const session = await observe(() => window.videoTool.getSessionState())
  const activate = async itemId => {
    const item = session.workspaceItems.find(item => item.id === itemId)
    assert(item, 'Cold prior workspace identity is missing')
    await driver.key('Escape'); await driver.key('Escape')
    if (!await driver.find('.workspace-item-select', [item.title])) {
      await driver.click('.nav-list button', ['工作台', 'Workbench', 'Workspace'])
      await wait(() => driver.find('.workspace-item-select', [item.title]), 'Cold workspace navigation')
    }
    await driver.click('.workspace-item-select', [item.title])
    return item
  }
  const current = report.coldExpected
  assert(current && Object.values(current).some(value => Object.keys(value).length), 'Cold comparison must contain concrete owned data')

  if (prior.table?.expectedBooks && Object.keys(prior.table.expectedBooks).length) {
    const ids = Object.keys(prior.table.expectedBooks)
    for (const id of ids) assert(current.books[id], 'Cold result omitted a table book')
    for (const request of prior.table.coldPreferenceRequests || []) {
      const key = request.bookId + ':' + request.hostId
      assert(current.preferences[key], 'Cold result omitted a table host layout')
    }
    const book = current.books[ids[0]]
    const column = book.columns.find(column => !column.deletedAt && column.binding.kind === 'prompt' && column.binding.role === 'visual')
    const row = book.rows.filter(row => !row.deletedAt).sort((a,b) => a.orderKey-b.orderKey)[0]
    const cell = book.cells.find(cell => cell.rowId === row.rowId && cell.columnId === column.columnId)
    assert(cell && typeof cell.value.text === 'string', 'Cold table has no exact body cell to inspect')
    await driver.key('Escape'); await driver.key('Escape')
    await driver.click('.nav-list button', ['分镜本', 'Storyboards'])
    if (await visible('.storyboard-table-main')) {
      await driver.click('.storyboard-table-main > .storyboard-header button', ['返回分镜列表', 'Back to storyboards'])
    }
    const catalogueEntry = await wait(() => observe(title => {
      const buttons = [...document.querySelectorAll('.storyboard-book-open')].filter(element => element.getClientRects().length && !element.disabled)
      const matches = buttons.map((element, index) => ({ element, index })).filter(({ element }) => element.querySelector('h2')?.textContent?.trim() === title)
      if (matches.length > 1) throw Error('Cold book title is ambiguous; refusing to open another book')
      return matches.length === 1 ? { index: matches[0].index } : null
    }, book.book.title), 'Cold same-book catalogue item')
    await driver.click('.storyboard-book-open', undefined, catalogueEntry.index)
    const selector = '.storyboard-table-main [data-grid-address="' + cell.cellId + '"] textarea'
    await wait(() => visible(selector), 'Cold same body editor mounted')
    assert.equal(await observe(selector => document.querySelector(selector).value, selector), cell.value.text, 'Cold UI body differs from acknowledged Main content')
    await driver.click(selector)
    assert(await observe(selector => document.activeElement === document.querySelector(selector), selector), 'Cold native cell click lost body focus')
    const preferenceKey = book.book.bookId + ':storyboard-main'
    const preference = current.preferences[preferenceKey]?.value
    assert(preference, 'Cold table dimensions must not be an empty comparison')
    const geometry = await observe(() => {
      const grid = document.querySelector('.storyboard-table-main [role="grid"]')
      return { headers: [...grid.querySelectorAll('[data-grid-address^="column:"]')].map(element => ({
        id: element.getAttribute('data-grid-address').slice(7), width: element.getBoundingClientRect().width,
      })), mountedRows: grid.querySelectorAll('.storyboard-grid-row').length }
    })
    const expectedVisibleColumns = book.columns.filter(column => !column.deletedAt &&
      !preference.columns.find(saved => saved.columnId === column.columnId)?.hidden)
    assert.deepEqual(geometry.headers.map(header => header.id).sort(),
      expectedVisibleColumns.map(column => column.columnId).sort(), 'Cold UI visible column identity set differs from the saved book/layout')
    for (const header of geometry.headers) {
      const column = book.columns.find(column => column.columnId === header.id)
      assert(column && !column.deletedAt, 'Cold UI exposed an unknown or deleted column')
      const saved = preference.columns.find(column => column.columnId === header.id)
      assert(!saved || !saved.hidden, 'Cold UI exposed a hidden column')
      // Sheet preserves existing layouts and renders newly added, unsaved columns
      // at 220px (not the creative-layout/reset default for this column kind).
      const expectedWidth = saved ? saved.width : 220
      assert(Math.abs(header.width - expectedWidth) <= 1.5, 'Cold UI did not restore the saved or missing-preference default column width')
    }
    record('cold-table-body-layout-native-reopen', ['UX-05','UX-17','UX-19'], {
      reason: 'Nonempty table documents and every requested host layout were compared exactly; native catalogue open and body click restore the same text and actual persisted column widths.',
      bookId: book.book.bookId, cellId: cell.cellId, preferenceKeys: Object.keys(current.preferences), geometry,
      capture: await driver.capture('cold-table-body-and-layout') })
  }

  const persistedGraph = Object.values(current.canvases).find(graph => graph.nodes.some(node => node.type === 'storyboard_source') &&
    graph.edges.some(edge => edge.binding?.mode === 'storyboard_row'))
  if (persistedGraph) {
    await activate(persistedGraph.projectId)
    await wait(() => visible('.react-flow__pane'), 'Cold persisted Canvas mounted')
    if (await driver.find('.react-flow__controls-fitview')) await driver.click('.react-flow__controls-fitview')
    await driver.delay(400)
    const edge = persistedGraph.edges.find(edge => edge.binding?.mode === 'storyboard_row')
    const selector = '.react-flow__node[data-id="' + edge.targetNodeId + '"] .react-flow__handle.target'
    const hover = await observe(id => {
      const root = document.querySelector('.react-flow__node[data-id="' + id + '"] .workflow-node')
      const rect = root.getBoundingClientRect()
      return { x: Math.round(rect.left + Math.min(12, rect.width / 3)), y: Math.round(rect.top + rect.height / 2) }
    }, edge.targetNodeId)
    await driver.input([{ type: 'mouseMove', ...hover }]); await driver.paint()
    const count = await observe(selector => document.querySelectorAll(selector).length, selector)
    assert.equal(count, 1, 'Persisted bound video reintroduced a second input handle')
    const hit = await wait(async () => { const value = await driver.find(selector); return value?.point ? value : null }, 'Cold sole video input hit target')
    const graph = await observe(id => window.videoTool.getWorkflowForCanvasItem(id), persistedGraph.projectId)
    assert.deepEqual(graph.edges.find(item => item.id === edge.id), edge, 'Cold visible-port projection changed the canonical saved edge')
    record('cold-persisted-video-single-input-hit', ['UX-30','UX-31','UX-32'], {
      reason: 'A newly started actual App opens the persisted bound graph through native navigation; hover reveals exactly one hittable input, while Main retains the identical shotInput edge and book/row identity.',
      workflowId: graph.id, nodeId: edge.targetNodeId, edge, count, hit,
      capture: await driver.capture('cold-persisted-video-single-input') })
  }

  if (prior.audio?.setup && prior.audio.expectedChat && prior.audio.expectedCanvas) {
    const setup = prior.audio.setup, chat = current.audio[setup.chat.id], graph = current.canvases[setup.canvas.id]
    assert(chat?.draft.video_to_sound.references.length === 1, 'Audio cold proof requires a concrete saved Chat video reference')
    assert(chat.draft.video_to_sound.modelConfigId === null, 'Audio cold fixture must remain unconfigured')
    const target = graph?.nodes.find(node => node.id === setup.nodeId)
    const edges = graph?.edges.filter(edge => edge.targetNodeId === setup.nodeId && edge.sourceHandle !== 'text')
    assert(target?.type === 'audio_generation' && target.data.audioIntent === 'video_to_sound' && !target.data.modelConfigId && edges.length === 1,
      'Audio cold proof requires the same unconfigured audio node and one saved video edge')
    await activate(setup.chat.id)
    await wait(() => visible('[data-audio-editor-mode="video_to_sound"]'), 'Cold saved Chat audio mode')
    assert.equal(await observe(() => document.querySelectorAll('.chat-audio-reference-open').length), 1, 'Cold Chat did not restore one video chip')
    const chatAdd = await driver.find('.chat-audio-toolbar button', ['添加视频','Add video','替换视频','Replace video'])
    assert(chatAdd?.point, 'Cold no-model Chat video action is unavailable')
    const chatSubmit = await observe(() => [...document.querySelectorAll('.chat-audio-composer-dock .media-composer__send[data-action="run"]')]
      .filter(button => button.getClientRects().length).map(button => ({ disabled: button.disabled, label: button.getAttribute('aria-label') })))
    assert(chatSubmit.length === 1 && chatSubmit[0].disabled, 'Cold no-model Chat generation must remain disabled')
    await driver.click('.chat-audio-toolbar button', ['添加视频','Add video','替换视频','Replace video'])
    await wait(() => visible('[role="menu"]'), 'Cold Chat video actions opened')
    await driver.key('Escape')
    await driver.capture('cold-chat-one-video-draft')
    await activate(setup.canvas.id)
    if (await driver.find('.react-flow__controls-fitview')) await driver.click('.react-flow__controls-fitview')
    await driver.delay(350)
    await driver.click('.react-flow__node[data-id="' + setup.nodeId + '"] .workflow-node-audio-generator')
    const composer = '.canvas-node-composer[data-node-id="' + setup.nodeId + '"]'
    await wait(() => visible(composer + '[data-audio-intent="video_to_sound"]'), 'Cold saved Canvas audio mode')
    assert.equal(await observe(selector => document.querySelectorAll(selector + ' .composer-material__preview').length, composer), 1, 'Cold Canvas did not restore one video input')
    const canvasAdd = await driver.find(composer + ' .canvas-composer-audio-video-add button')
    assert(canvasAdd?.point, 'Cold no-model Canvas video action is unavailable')
    await driver.click(composer + ' .canvas-composer-audio-video-add button')
    await wait(() => visible('[role="menu"]'), 'Cold Canvas video actions opened')
    await driver.key('Escape')
    record('cold-audio-one-video-native-reopen', ['UX-41','UX-42'], {
      reason: 'Same-profile fresh process restores a concrete single-video draft in both hosts; native workspace/node clicks and video-action menus work, Chat generation remains disabled, and Canvas stays an unconfigured audio_generation node with its exact fixed edge.',
      chatId: setup.chat.id, canvasId: setup.canvas.id, nodeId: setup.nodeId, edge: edges[0], chatSubmit,
      capture: await driver.capture('cold-canvas-one-video-draft') })
  }
}

module.exports = { verifyColdInteractiveState }
