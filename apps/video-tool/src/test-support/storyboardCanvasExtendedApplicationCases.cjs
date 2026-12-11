'use strict'
// Real built Main/preload/renderer acceptance. Fixtures use only the isolated audit profile.
const assert = require('node:assert/strict')
const {randomUUID} = require('node:crypto')

function inspectNativeTarget(selector, scale = 1) {
  const element = document.querySelector(selector)
  if (!element) return {selector, point:null, reason:'missing'}
  const r = element.getBoundingClientRect(), style = getComputedStyle(element)
  const describe = hit => hit ? {tag:hit.tagName, className:hit.getAttribute('class'), nodeId:hit.closest('.react-flow__node')?.dataset.id, handleId:hit.dataset?.handleid} : null
  const rect = {left:r.left, top:r.top, right:r.right, bottom:r.bottom, width:r.width, height:r.height}
  const computed = {display:style.display, visibility:style.visibility, opacity:style.opacity, pointerEvents:style.pointerEvents}
  const visible = r.width > 0 && r.height > 0 && style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0 && style.pointerEvents !== 'none'
  const samples = [], seen = new Set()
  let point = null
  // A 6px boundary handle can be partly covered by a later-painted preview. Use
  // only real exposed pixels inside its rect, never force hidden DOM or bypass hit testing.
  for (const [fx,fy] of [[.5,.5],[.25,.5],[.75,.5],[.5,.25],[.5,.75],[.25,.25],[.25,.75],[.75,.25],[.75,.75]]) {
    const x = Math.round((r.left+r.width*fx)*scale)/scale, y = Math.round((r.top+r.height*fy)*scale)/scale
    const identity = x+':'+y
    if (seen.has(identity)) continue
    seen.add(identity)
    const inBounds = x >= r.left && x < r.right && y >= r.top && y < r.bottom && x >= 0 && y >= 0 && x < innerWidth && y < innerHeight
    const hit = inBounds ? document.elementFromPoint(x,y) : null
    const matches = Boolean(hit && (hit === element || element.contains(hit)))
    samples.push({x,y,inBounds,matches,hit:describe(hit)})
    if (!point && visible && inBounds && matches) point = {x,y}
  }
  return {selector, point, rect, computed, element:describe(element), samples}
}

function inspectNativeView(view, selector) {
  const workspace = document.querySelector('.app-workspace'), element = document.querySelector(selector)
  const blocker = element?.closest('[hidden], [inert]')
  const rect = element?.getBoundingClientRect(), style = element ? getComputedStyle(element) : null
  const ready = workspace?.dataset.view === view && Boolean(element && !blocker && rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility === 'visible' && Number(style.opacity) > 0)
  return {ready, requestedView:view, actualView:workspace?.dataset.view, selector, blocker:blocker?.className,
    rect:rect ? {width:rect.width,height:rect.height} : null,
    nav:document.querySelector('.nav-list button[aria-current="page"]')?.getAttribute('aria-label')}
}

module.exports = async function extendedCanvasCases(context) {
  const {ev, check, get, apply, wait, requests, bookId, result, config, click, capture, window, delay} = context
  const posts = () => requests().filter(request => request.method === 'POST').length
  const startingPosts = posts()
  assert.equal(startingPosts, 5)
  const nodeSelector = id => '.react-flow__node[data-id=' + JSON.stringify(id) + ']'
  const rowSelector = (id, rowId) => nodeSelector(id) + ' [data-row-id=' + JSON.stringify(rowId) + ']'
  const handleSelector = (id, rowId) => nodeSelector(id) + ' .react-flow__handle[data-handleid=' + JSON.stringify('shot:' + rowId) + ']'
  const key = async keyCode => {
    for (const type of ['keyDown', 'keyUp']) window.webContents.sendInputEvent({type, keyCode})
    result.uiActions.push({type:'native-key', key:keyCode})
    await delay(100)
  }
  const reload = async () => {
    await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.webContents.reload() })
    await wait(() => ev(() => Boolean(window.videoTool && document.querySelector('.nav-list'))), 'reloaded production renderer')
    await delay(300)
  }
  const point = async (selector, role) => {
    let observed
    try {
      const selected = await wait(async () => {
        observed = await ev(inspectNativeTarget, selector, window.webContents.getZoomFactor())
        return observed.point
      }, 'visible native drag ' + role + ' ' + selector)
      ;(result.canvasPointerTargets ??= []).push({role,...observed})
      return selected
    } catch (error) {
      ;(result.canvasPointerTargets ??= []).push({role,...observed})
      throw Error(error.message + '; target diagnostics: ' + JSON.stringify(observed))
    }
  }
  const drag = async (from, destination, button = 'left') => {
    const start = typeof from === 'string' ? await point(from, 'origin') : from
    const end = typeof destination === 'string' ? await point(destination, 'target') : destination
    const scale = window.webContents.getZoomFactor()
    const input = (type, position, extra = {}) => window.webContents.sendInputEvent({type, x:Math.round(position.x * scale), y:Math.round(position.y * scale), ...extra})
    input('mouseMove', start); await delay(60); input('mouseDown', start, {button, clickCount:1})
    for (let step = 1; step <= 16; step++) {
      input('mouseMove', {x:start.x + (end.x-start.x)*step/16, y:start.y + (end.y-start.y)*step/16}, {modifiers:[button === 'middle' ? 'middleButtonDown' : 'leftButtonDown']})
      await delay(12)
    }
    input('mouseUp', end, {button, clickCount:1})
    result.uiActions.push({type:'native-drag', from, to:destination, start, end, button})
    await delay(200)
  }
  const waitView = async (view, selector, label) => {
    let observed
    try {
      await wait(async () => { observed = await ev(inspectNativeView,view,selector); return observed.ready }, label)
      ;(result.canvasViewTransitions ??= []).push(observed)
    } catch (error) {
      ;(result.canvasViewTransitions ??= []).push(observed)
      throw Error(error.message + '; navigation diagnostics: ' + JSON.stringify(observed))
    }
  }
  const workspaceTitle = 'Synthetic storyboard native Canvas'
  let workspaceItemId, workflowId, allSourceId, selectedSourceId, existingTargetId, droppedTargetId, rowIds
  const graph = () => ev(id => window.videoTool.getWorkflowForCanvasItem(id), workspaceItemId)
  const command = async operations => {
    const current = await graph()
    const response = await ev(request => window.videoTool.applyCanvasCommand(request), {commandId:randomUUID(), workflowId, expectedGraphRevision:current.revision, operations})
    assert.equal(response.ok, true, JSON.stringify(response))
    return response.result
  }
  const canvasOwner = async () => {
    const owner = await ev(() => window.videoTool.getSessionState()), current = await graph()
    assert.equal(owner.activeWorkspaceItem?.id,workspaceItemId,'Expected Canvas must remain active')
    assert.equal(current.id,workflowId); assert.equal(current.projectId,workspaceItemId)
    return current
  }
  const saved = async () => {
    await waitView('workspace','.canvas-stage','active visible Canvas before journal check')
    await wait(() => ev(() => document.querySelector('.canvas-save-indicator')?.dataset.status === 'idle'), 'Canvas journal acknowledged')
  }
  const geometry = id => ev(id => {
    const source = document.querySelector('.react-flow__node[data-id=' + JSON.stringify(id) + '] .storyboard-source-node')
    if (!source) return null
    const rows = [...source.querySelectorAll('[data-row-id]')]
    return {
      rows:rows.map(row => row.dataset.rowId),
      handles:rows.map(row => {
        const handle = row.querySelector('.react-flow__handle'), r = row.getBoundingClientRect(), h = handle?.getBoundingClientRect()
        return {rowId:row.dataset.rowId, handleId:handle?.dataset.handleid, width:h?.width, height:h?.height, centerError:h ? Math.abs(h.y+h.height/2-r.y-r.height/2) : null}
      }),
      overflow:getComputedStyle(source.querySelector('.storyboard-shot-rows')).overflowY,
      transform:document.querySelector('.react-flow__viewport')?.getAttribute('style'),
    }
  }, id)
  const assertGeometry = async (id, expected) => {
    const value = await wait(async () => { const value = await geometry(id); return value?.rows.length === expected.length ? value : null }, 'all stable handles mounted')
    assert.deepEqual(value.rows, expected)
    assert.equal(value.overflow, 'visible')
    for (const handle of value.handles) {
      assert.equal(handle.handleId, 'shot:' + handle.rowId)
      assert(handle.width > 0 && handle.height > 0 && handle.centerError < 1.1, JSON.stringify(handle))
    }
    return value
  }

  await check('native-canvas-100-handle-geometry-and-two-source-scopes', async () => {
    let document = await get()
    assert(document.rows.length >= 2 && document.rows.length < 100)
    await apply({kind:'insertRows', count:100-document.rows.length}, {structureRevision:document.book.structureRevision})
    document = await get(); rowIds = document.rows.map(row => row.rowId)
    assert.equal(rowIds.length, 100)
    const title = workspaceTitle
    const owner = await ev(async title => {
      const api = window.videoTool, state = await api.createWorkspaceItem({kind:'canvas', title}), item = state.workspaceItems.find(item => item.title === title)
      await api.setActiveWorkspaceItem(item.id)
      return {itemId:item.id, workflow:await api.getWorkflowForCanvasItem(item.id)}
    }, title)
    workspaceItemId = owner.itemId; workflowId = owner.workflow.id
    const all = await ev(request => window.videoTool.addStoryboardToCanvas(request), {commandId:randomUUID(), bookId, workspaceItemId, expectedGraphRevision:owner.workflow.revision})
    allSourceId = all.nodeId
    const selected = await ev(request => window.videoTool.addStoryboardToCanvas(request), {commandId:randomUUID(), bookId, workspaceItemId, expectedGraphRevision:(await graph()).revision, rowIds:rowIds.slice(0,3)})
    selectedSourceId = selected.nodeId
    const current = await graph()
    const nodes = current.nodes.map(node => ({...node, position:node.id === allSourceId ? {x:20,y:60} : {x:480,y:60}}))
    await command([
      {type:'replace_nodes', nodes},
      {type:'add_nodes', nodes:[{id:randomUUID(), type:'video_generation', position:{x:960,y:440}, data:{
        label:'Existing native target', labelMode:'custom', prompt:'Preserved local Canvas prompt', resolution:'720p', ratio:'16:9', duration:5,
        generateAudio:false, enableWebSearch:false, watermark:false, returnLastFrame:false, generationMode:'text_only'
      }}]},
    ])
    const prepared = await graph(); existingTargetId = prepared.nodes.find(node => node.data.label === 'Existing native target').id
    await ev(async request => { const api = window.videoTool, workflow = await api.getWorkflowForCanvasItem(request.workspaceItemId); await api.saveWorkflow({workflow:{...workflow, viewport:{x:0,y:0,zoom:0.75}}, expectedRevision:workflow.revision}) }, {workspaceItemId})
    await reload()
    if (!(await ev(inspectNativeView,'workspace','.canvas-stage')).ready) await click('.nav-list button', '工作台|Workbench')
    await waitView('workspace',nodeSelector(allSourceId)+' .storyboard-source-node','actual visible Canvas source')
    await canvasOwner()
    const before = await assertGeometry(allSourceId, rowIds)
    await assertGeometry(selectedSourceId, rowIds.slice(0,3))
    await click('.react-flow__controls-zoomout')
    await assertGeometry(allSourceId, rowIds)
    await click('.react-flow__controls-zoomin')
    const stage = await ev(() => { const r = document.querySelector('.canvas-stage').getBoundingClientRect(); return {x:r.right-100,y:r.bottom-130} })
    await drag(stage, {x:stage.x-45,y:stage.y-30}, 'middle')
    await assertGeometry(allSourceId, rowIds)
    await drag({x:stage.x-45,y:stage.y-30}, stage, 'middle')
    await assertGeometry(allSourceId, rowIds)
    assert.equal(posts(), startingPosts)
    await capture('native-canvas-100-handles')
    return {evidence:'Production built Canvas: Main-created fixture, 100 individually mounted XYFlow handles with row-centered geometry; native zoom/pan and all-vs-selected scopes; no provider submission', workspaceItemId, workflowId, allSourceId, selectedSourceId, rows:100, initialTransform:before.transform}
  })

  await check('native-canvas-multiple-source-sync-and-view-isolation', async () => {
    let document = await get()
    const row = document.rows.find(row => row.rowId === rowIds[0]), renamedTitle = 'Synchronized stable shot'
    await apply({kind:'renameRow', rowId:row.rowId, title:renamedTitle, shotNumber:row.shotNumber}, {rows:[{rowId:row.rowId, expectedRevision:row.revision}]})
    await wait(() => ev((ids, rowId, title) => ids.every(id => document.querySelector('.react-flow__node[data-id=' + JSON.stringify(id) + '] [data-row-id=' + JSON.stringify(rowId) + '] strong')?.textContent.includes(title)), [allSourceId,selectedSourceId], row.rowId, renamedTitle), 'both source nodes reflect same Main row')
    const prefRequest = {bookId, hostId:'storyboard-main'}, preferences = await ev(request => window.videoTool.getStoryboardViewPreferences(request), prefRequest)
    await ev(request => window.videoTool.saveStoryboardViewPreferences(request), {...prefRequest, preferences:{...preferences, search:'filter excludes all actual shots', sort:'shot_descending'}})
    await assertGeometry(allSourceId,rowIds); await assertGeometry(selectedSourceId,rowIds.slice(0,3))
    await ev(request => window.videoTool.saveStoryboardViewPreferences(request), {...prefRequest, preferences})
    document = await get()
    const inserted = await apply({kind:'insertRows',count:1}, {structureRevision:document.book.structureRevision})
    const addedRows = (await get()).rows.map(row => row.rowId)
    await assertGeometry(allSourceId,addedRows); await assertGeometry(selectedSourceId,rowIds.slice(0,3))
    await ev(request => window.videoTool.undoStoryboardCommand(request), {commandId:randomUUID(),bookId,targetCommandId:inserted.request.commandId})
    await assertGeometry(allSourceId,rowIds); await assertGeometry(selectedSourceId,rowIds.slice(0,3))
    assert.equal(posts(),startingPosts)
    return {evidence:'Two real source nodes receive committed row changes; saved editor sort/filter cannot redefine semantic source scope; inserted row appears only in all scope and undo removes it'}
  })

  await check('native-canvas-drop-create-existing-target-and-conflict', async () => {
    await saved()
    const before = await graph()
    const empty = await ev(() => {
      const r = document.querySelector('.canvas-stage').getBoundingClientRect()
      for (const dx of [220,320,120]) {
        const x = Math.round(r.right-dx), y = Math.round(r.bottom-180), hit = document.elementFromPoint(x,y)
        if (hit?.classList.contains('react-flow__pane')) return {x,y}
      }
      throw Error('No empty production Canvas drop point')
    })
    await drag(handleSelector(allSourceId,rowIds[0]),empty)
    await wait(() => ev(() => Boolean(document.querySelector('.canvas-port-create-menu'))), 'native port drop creation menu')
    await click('.canvas-port-create-menu button','视频|Video')
    const dropped = await wait(async () => { const current = await graph(); return current.nodes.length === before.nodes.length+1 ? current : null }, 'atomic native drop-create persisted')
    droppedTargetId = dropped.nodes.find(node => !before.nodes.some(previous => previous.id === node.id)).id
    assert.equal(dropped.edges.length,before.edges.length+1)
    assert.equal(dropped.edges.find(edge => edge.targetNodeId === droppedTargetId).binding.rowId,rowIds[0])
    await saved()
    const source = nodeSelector(selectedSourceId)
    await click(source + ' button[aria-label="Existing video target"],' + source + ' button[aria-label="已有目标视频"]')
    await click('.select-menu-popover [role="option"]','^Existing native target$')
    await key('Escape')
    await click(rowSelector(selectedSourceId,rowIds[0]) + ' button','^连接$|^Connect$')
    const connected = await wait(async () => { const current = await graph(); return current.edges.some(edge => edge.targetNodeId === existingTargetId) ? current : null }, 'native existing target selection persisted')
    assert.equal(connected.nodes.find(node => node.id === existingTargetId).data.storyboardInput.localDraft.prompt,'Preserved local Canvas prompt')
    assert.equal(connected.edges.find(edge => edge.targetNodeId === existingTargetId).binding.rowId,rowIds[0])
    const preview = await ev(target => window.videoTool.previewCanvasStoryboardInput(target), {workflowId,nodeId:existingTargetId})
    assert(!preview.prompt.includes('Preserved local Canvas prompt'), 'Local prompt must not merge silently')
    await saved()
    const beforeConflict = await graph()
    await drag(handleSelector(selectedSourceId,rowIds[1]),nodeSelector(existingTargetId) + ' .react-flow__handle[data-handleid="shotInput"]')
    await delay(300)
    assert.deepEqual(await graph(),beforeConflict,'Rejected second row cannot remove/replace existing edge or mutate local recipe')
    assert(await ev(() => /分镜|镜头|storyboard|shot/i.test([...document.querySelectorAll('[role="alert"],.toast')].map(element => element.textContent).join(' '))), 'Native conflict must be visible')
    await key('Escape')
    assert.equal(posts(),startingPosts)
    await capture('native-canvas-connection-conflict')
    return {evidence:'Native XYFlow drag into empty space and actual port menu create one target plus edge; native existing-video picker links same row without local merge; second-row native drag rejects without partial graph',droppedTargetId,existingTargetId}
  })

  await check('native-canvas-ready-only-batch-and-whole-batch-undo', async () => {
    await saved()
    const selected = rowIds.slice(0,3)
    const previews = await Promise.all(selected.map(rowId => ev(request => window.videoTool.previewStoryboardShot(request),{bookId,rowId})))
    const readyIds = previews.filter(preview => preview.state === 'ready').map(preview => preview.rowId)
    assert.equal(readyIds.length,2)
    for (const rowId of selected) await click(rowSelector(selectedSourceId,rowId) + ' input[type="checkbox"]')
    await wait(() => ev(selector => [...document.querySelectorAll(selector)].some(button => !button.disabled && /仅创建已就绪项|Create ready shots only/.test(button.textContent)),nodeSelector(selectedSourceId)+' .storyboard-source-actions button'), 'explicit ready-only batch')
    const before = await graph()
    await click(nodeSelector(selectedSourceId)+' .storyboard-source-actions button','仅创建已就绪项|Create ready shots only')
    const after = await wait(async () => { const current = await graph(); return current.nodes.length === before.nodes.length+readyIds.length ? current : null }, 'ready subset journal persisted')
    const createdIds = after.nodes.filter(node => !before.nodes.some(previous => previous.id === node.id)).map(node => node.id)
    const newEdges = after.edges.filter(edge => createdIds.includes(edge.targetNodeId))
    assert.deepEqual(newEdges.map(edge => edge.binding.rowId).sort(),readyIds.slice().sort())
    assert.equal(newEdges.length,2)
    await saved()
    await click('.canvas-toolbar button[aria-label="撤销"],.canvas-toolbar button[aria-label="Undo"]')
    const undone = await wait(async () => { const current = await graph(); return current.nodes.length === before.nodes.length ? current : null }, 'one native undo removes whole batch')
    assert.deepEqual(undone.nodes,before.nodes);assert.deepEqual(undone.edges,before.edges)
    assert.equal(posts(),startingPosts)
    await capture('native-ready-batch-undone')
    return {evidence:'Explicit native ready-only action excludes the non-ready selected row; two targets and edges persist together; one actual Canvas undo restores the entire prior graph without generation',readyRowIds:readyIds,createdNodeIds:createdIds}
  })

  await check('native-canvas-100-associated-targets-and-navigation-timing', async () => {
    await saved()
    await click(nodeSelector(allSourceId)+' .storyboard-source-actions button','选择全部镜头|Select all shots')
    const before = await graph(), begin = Date.now()
    await click(nodeSelector(allSourceId)+' .storyboard-source-actions button','选行批建视频|Create videos from selection')
    const after = await wait(async () => { const current = await graph(); return current.nodes.length === before.nodes.length+100 ? current : null }, '100 associated targets journal persisted')
    const batch100Ms = Date.now()-begin
    const newNodes = after.nodes.filter(node => !before.nodes.some(previous => previous.id === node.id))
    assert.equal(newNodes.length,100)
    assert.deepEqual(after.edges.filter(edge => newNodes.some(node => node.id === edge.targetNodeId)).map(edge => edge.binding.rowId).sort(),rowIds.slice().sort())
    await assertGeometry(allSourceId,rowIds)
    await saved()
    const frames = await ev(async () => {
      const samples = []
      for(let index=0; index<30; index++) { const start=performance.now(); await new Promise(requestAnimationFrame); samples.push(performance.now()-start) }
      samples.sort((a,b)=>a-b)
      return {p95Ms:samples[Math.floor(samples.length*.95)],maxMs:samples.at(-1),over50Ms:samples.filter(ms=>ms>50).length}
    })
    result.canvasScaleMeasurement = {batch100Ms,frames,associatedTargets:100}
    await click('.react-flow__controls-zoomout')
    await assertGeometry(allSourceId,rowIds)
    await click('.react-flow__controls-zoomin')
    await assertGeometry(allSourceId,rowIds)
    await capture('native-100-associated-video-targets')
    // Open the real editor from a stable source row and return through native navigation.
    const editorBegin = Date.now()
    await click(rowSelector(allSourceId,rowIds[0])+' .storyboard-shot-title')
    await waitView('storyboard','.storyboard-sheet [data-grid-address='+JSON.stringify('row:'+rowIds[0])+']','source opens visible stable-row editor after navigation barrier')
    const editorOpenMs = Date.now()-editorBegin
    result.canvasScaleMeasurement.editorOpenMs = editorOpenMs
    const returnBegin = Date.now()
    await click('.nav-list button','工作台|Workbench')
    await waitView('workspace','.workbench-editor-pane','Workbench navigation barrier settled')
    const active = await ev(() => window.videoTool.getSessionState())
    if (active.activeWorkspaceItem?.id !== workspaceItemId) {
      if (!await ev(() => document.querySelector('.nav-list button[aria-controls]')?.getAttribute('aria-expanded') === 'true')) await click('.nav-list button','工作台|Workbench')
      await click('.workbench-task-panel:not([hidden]) .workspace-item-select[aria-label='+JSON.stringify(workspaceTitle)+']')
    }
    await waitView('workspace',nodeSelector(allSourceId)+' .storyboard-source-node','100-target Canvas visibly reopened')
    const returned = await canvasOwner()
    await assertGeometry(allSourceId,rowIds)
    assert.deepEqual(returned.nodes,after.nodes); assert.deepEqual(returned.edges,after.edges)
    const canvasReturnMs = Date.now()-returnBegin
    result.canvasScaleMeasurement.canvasReturnMs = canvasReturnMs
    // The separate ready-only case proves native whole-batch undo. Keep this scale graph
    // persisted across navigation and restart rather than assume cross-mount undo history.
    assert.equal(posts(),startingPosts)
    return {evidence:'Native explicit 100-row batch creates 100 associated targets/edges in the built App; mounted source geometry survives native zoom and opening/returning from real editor; no implicit generation',batch100Ms,frames,editorOpenMs,canvasReturnMs,associatedTargets:100,rendererMode:'built Electron, d3d11-warp; 1440x1000',timingNote:'Frame samples measure settled renderer scheduling, not physical Windows DPI or claimed pointer latency. Suggested budgets are reported as measured, not inferred.'}
  })

  await check('canvas-deleted-active-target-not-resurrected-by-late-result', async () => {
    await saved()
    const before = await canvasOwner(), target = {workflowId,nodeId:existingTargetId}
    const preflight = await ev(request => window.videoTool.preflightCanvasNodeGeneration(request), {...target,expectedWorkflowRevision:before.revision})
    assert.equal(preflight.ok,true,JSON.stringify(preflight))
    const accepted = await ev(request => window.videoTool.startCanvasNodeGeneration(request), {commandId:randomUUID(),...target,expectedWorkflowRevision:before.revision})
    await wait(() => requests().some(request => request.method === 'GET' && request.path === '/api/v1/tasks/storyboard-video-3'), 'delayed task query entered')
    const runningView = await ev(target => window.videoTool.getVideoGenerationNodeView(target),target)
    assert(!['succeeded','failed','cancelled'].includes(runningView.runs.find(run => run.id === accepted.id)?.status),'Delete must happen before delayed completion')
    await command([{type:'remove_nodes',nodeIds:[existingTargetId]}])
    const removed = await graph()
    assert(!removed.nodes.some(node => node.id === existingTargetId))
    assert.equal((await get()).rows.length,100,'Deleting Canvas target must not delete storyboard')
    const completed = await wait(async () => {
      const view = await ev(target => window.videoTool.getVideoGenerationNodeView(target),target), run = view.runs.find(run => run.id === accepted.id)
      if (run && ['failed','cancelled','interrupted','submission_unknown'].includes(run.status)) throw Error(JSON.stringify(run))
      return run?.status === 'succeeded' && view.artifacts.some(artifact => artifact.runId === run.id && artifact.availability === 'available') ? {run,view} : null
    },'late isolated video result retained independently of deleted node')
    const final = await graph()
    assert(!final.nodes.some(node => node.id === existingTargetId));assert.deepEqual(final.nodes,removed.nodes);assert.deepEqual(final.edges,removed.edges)
    assert(completed.view.artifacts.some(artifact => artifact.contentIdentity === 'sha256:' + config.syntheticMedia.videoSha256))
    assert.equal(posts(),startingPosts+1)
    result.extendedCanvasState = {workspaceItemId,workflowId,deletedTargetId:existingTargetId,runId:accepted.id,allSourceId,selectedSourceId,rowIds,graph:final}
    await capture('deleted-target-late-result-not-resurrected')
    return {evidence:'Real Main generation accepted and synthetic provider GET held; semantic journal deletes active target before response; completed managed artifact remains readable without recreating deleted node/edges or deleting source book',runId:accepted.id,deletedTargetId:existingTargetId,providerPostCount:1}
  })

  // Return to the original book for the editor persistence and package cases.
  await click('.nav-list button','分镜|Storyboard')
  await waitView('storyboard','.storyboard-sheet,.storyboard-workspace','Storyboard navigation settled')
  if (!await ev(() => Boolean(document.querySelector('.storyboard-sheet')))) {
    const page = await ev(() => window.videoTool.listStoryboardBooks({limit:100})), index = page.items.findIndex(book => book.bookId === bookId)
    assert(index >= 0)
    await click('.storyboard-book:nth-child('+(index+1)+') .storyboard-book-open')
  }
  await waitView('storyboard','.storyboard-sheet [data-grid-address='+JSON.stringify('row:'+rowIds[0])+']','original stable-row editor visibly restored')
}

module.exports.inspectNativeTarget = inspectNativeTarget
module.exports.inspectNativeView = inspectNativeView

module.exports.verifyRestart = async ({ev,check,expected}) => {
  const state = expected.extendedCanvasState
  assert(state, 'Extended Canvas current-phase evidence is required')
  await check('canvas-100-targets-and-deleted-result-survive-restart', async () => {
    const graph = await ev(id => window.videoTool.getWorkflowForCanvasItem(id),state.workspaceItemId)
    assert.deepEqual(graph.nodes,state.graph.nodes);assert.deepEqual(graph.edges,state.graph.edges)
    assert(!graph.nodes.some(node => node.id===state.deletedTargetId))
    assert.equal(graph.edges.filter(edge=>edge.sourceNodeId===state.allSourceId).length,101)
    const view = await ev(target=>window.videoTool.getVideoGenerationNodeView(target),{workflowId:state.workflowId,nodeId:state.deletedTargetId})
    assert.equal(view.runs.find(run=>run.id===state.runId)?.status,'succeeded')
    assert(view.artifacts.some(artifact=>artifact.runId===state.runId&&artifact.availability==='available'))
    return {evidence:'Same real SQLite profile reopened: exact 100-target scale graph remains durable, deleted active target stays absent and completed run/artifact remains readable without resubmission',workflowId:state.workflowId,runId:state.runId}
  })
}
