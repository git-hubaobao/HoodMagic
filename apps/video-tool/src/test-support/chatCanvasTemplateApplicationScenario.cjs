'use strict'
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')

module.exports = async ({ window, config, openFiles, saveFiles, choices, emit, capture }) => {
  const evaluate = (fn, ...args) => window.webContents.executeJavaScript(`(${fn.toString()})(...${JSON.stringify(args)})`, true)
  const api = (name, ...args) => evaluate((name, args) => window.videoTool[name](...args), name, args)
  const install = () => evaluate(async () => {
    const wait = async (predicate, label, timeout = 30000) => {
      const start = Date.now()
      for (;;) {
        const result = await predicate()
        if (result) return result
        if (Date.now() - start > timeout) throw new Error(`Timed out: ${label}\n${document.body.innerText.slice(0, 3500)}`)
        await new Promise(resolve => setTimeout(resolve, 25))
      }
    }
    const visible = selector => [...document.querySelectorAll(selector)].find(element => element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden')
    const button = (text, scope) => [...(scope ? document.querySelector(scope) || document.createElement('div') : document).querySelectorAll('button')].find(element => element.getClientRects().length && !element.disabled && (element.textContent.trim() === text || element.getAttribute('aria-label') === text))
    const paint = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const click = async (text, scope) => { const element = await wait(() => button(text, scope), `button ${text}`); element.click(); await paint() }
    const set = async (selector, value, enter = false) => {
      const element = await wait(() => visible(selector), `field ${selector}`)
      if (element.disabled || element.readOnly) throw new Error(`The field is not editable: ${selector}`)
      element.focus()
      const prototype = element.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : element.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value)
      element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      await paint()
      if (enter) element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      element.blur(); await paint()
    }
    window.__hmAcceptance = { wait, visible, button, paint, click, set }
    await wait(() => window.videoTool && document.querySelectorAll('.nav-list button').length === 4 && !visible('.loading-pane[aria-busy="true"]'), 'real application loaded')
    return [...document.querySelectorAll('.nav-list button')].map(element => element.textContent.trim())
  })
  const click = (text, scope) => evaluate((text, scope) => window.__hmAcceptance.click(text, scope), text, scope)
  const set = (selector, value, enter = false) => evaluate((selector, value, enter) => window.__hmAcceptance.set(selector, value, enter), selector, value, enter)
  const ready = (selector) => evaluate(selector => window.__hmAcceptance.wait(() => window.__hmAcceptance.visible(selector), selector).then(() => true), selector)
  const layoutChecks = []
  const checkLayout = async (label, controls) => {
    const originalSize = window.getSize(), originalZoom = window.webContents.getZoomFactor()
    try {
      window.setSize(980, 640)
      for (const zoom of [1.25, 1.5]) {
        window.webContents.setZoomFactor(zoom)
        await evaluate(() => window.__hmAcceptance.paint())
        // Native resize / zoom notifications and container-query layout can land
        // after the first animation frame. Wait for stable geometry before scrolling.
        await evaluate(async () => {
          let last = '', stableSince = Date.now()
          await window.__hmAcceptance.wait(async () => {
            const next = JSON.stringify([innerWidth, innerHeight, document.querySelector('.settings-content')?.getBoundingClientRect().toJSON(), document.querySelector('.settings-retained-section:not([hidden])')?.getBoundingClientRect().toJSON()])
            if (next !== last) { last = next; stableSince = Date.now() }
            return Date.now() - stableSince >= 250
          }, 'settled native window and container geometry')
        })
        const dimensions = await evaluate(async controls => {
          const checks = []
          for (const control of controls) {
            const element = await window.__hmAcceptance.wait(() => window.__hmAcceptance.button(control.text, control.scope), `layout control ${control.text}`)
            element.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
            await window.__hmAcceptance.paint()
            const rect = element.getBoundingClientRect()
            const x = Math.min(innerWidth - 1, rect.right - 1, Math.max(1, rect.left + rect.width / 2))
            const y = Math.min(innerHeight - 1, rect.bottom - 1, Math.max(1, rect.top + rect.height / 2))
            const hit = document.elementFromPoint(x, y)
            const ancestors = []; for (let parent = element.parentElement; parent; parent = parent.parentElement) ancestors.push({ name: parent.className, scrollTop: parent.scrollTop, height: parent.clientHeight, scrollHeight: parent.scrollHeight, overflow: getComputedStyle(parent).overflow, rect: parent.getBoundingClientRect().toJSON() })
            if (rect.width <= 0 || rect.height <= 0 || rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight || !hit || !element.contains(hit)) throw new Error(`Control is clipped or covered at minimum window: ${control.text} ${JSON.stringify({ rect: rect.toJSON(), viewport: [innerWidth, innerHeight], hit: hit?.outerHTML.slice(0, 500), ancestors })}`)
            checks.push(control.text)
          }
          return { width: innerWidth, height: innerHeight, checks }
        }, controls)
        layoutChecks.push({ label, zoom, ...dimensions })
        await capture(`${label}-minimum-${Math.round(zoom * 100)}`)
      }
    } catch (error) {
      await capture(`${label}-layout-failure`)
      throw error
    } finally { window.setSize(...originalSize); window.webContents.setZoomFactor(originalZoom); await evaluate(() => window.__hmAcceptance.paint()) }
  }
  const reload = async () => { await new Promise(resolve => { window.webContents.once('did-finish-load', resolve); window.webContents.reload() }); await install() }
  await install()
  const settings = await api('getSettings')
  if (config.phase === 'C') {
    assert.equal(settings.interfaceLanguage, 'zh')
  }
  if (settings.interfaceLanguage !== 'zh') { await api('patchUserPreferences', { operationId: crypto.randomUUID(), clientId: 'workbench-acceptance', sequence: 1, patch: { interfaceLanguage: 'zh' } }); await reload() }
  const nav = await install()
  assert.deepEqual(nav, ['工作区', '素材库', '模板库', '导演台'])
  emit('production navigation and all four owned Main APIs are ready')
  const readGraph = id => api('getPrimaryWorkflow', id)
  const showCanvas = async (id, title) => { await api('setActiveWorkspaceItem', id); await reload(); await ready('.canvas-workbench'); if (title) assert.ok((await evaluate(() => document.body.innerText)).includes(title)); await capture(`canvas-${config.phase.toLowerCase()}`) }
  const importProject = async (source, format, title) => {
    openFiles.push(source)
    await evaluate(() => document.querySelector('.canvas-project-menu>summary').click()); await click('导入画板工程', '.canvas-project-menu'); await click(format === 'folder' ? '选择工程文件夹' : '选择工程包', '.project-transfer-panel')
    await ready('.project-transfer-panel input')
    await set('.project-transfer-panel input', title)
    await click('导入新画板', '.project-transfer-panel')
    await evaluate(() => window.__hmAcceptance.wait(() => !document.querySelector('.project-transfer-panel'), 'automatic import navigation'))
    await ready('.canvas-workbench')
    const session = await api('getSessionState'), item = session.workspaceItems.find(item => item.kind === 'canvas' && item.title === title)
    assert.ok(item, 'The actual import was not published in the workspace')
    emit(`native ${format} imported through UI: ${item.id}`)
    return { item, workflow: await readGraph(item.id) }
  }
  const validateGraph = async (id, expectedCount = config.expected.nodeCount) => {
    const workflow = await readGraph(id)
    assert.ok(workflow.nodes.length >= expectedCount)
    assert.equal(workflow.edges.length, config.expected.edgeCount)
    assert.ok(workflow.nodes.every(node => !config.expected.sourceCanvas.nodes.some(old => old.id === node.id)))
    const text = workflow.nodes.find(node => node.type === 'text_generation')
    assert.equal(text.data.documentText, config.expected.body)
    const image = workflow.nodes.find(node => node.type === 'image_generation'), pinned = workflow.edges.find(edge => edge.binding?.mode === 'imported')
    assert.ok(image && pinned)
    assert.notEqual(image.importedSelection.snapshotId, pinned.binding.snapshotId, 'The older fixed output was replaced by the current image')
    assert.equal(workflow.groups[0].name, config.expected.sourceCanvas.groups[0].name)
    return workflow
  }
  const validateOutputs = async (id) => {
    const workflow = await readGraph(id), outputs = await api('listImportedCanvasResults', workflow.id)
    assert.ok(['text', 'image', 'video', 'audio'].every(kind => outputs.some(output => output.mediaKind === kind)))
    const facts = []
    for (const snapshot of outputs) for (const output of snapshot.outputs) {
      const preview = await api('previewImportedCanvasResult', workflow.id, { snapshotId: snapshot.id, outputId: output.id })
      assert.equal(preview.availability, 'available', `Missing original ${output.name}`)
      if (preview.text !== undefined) { assert.ok(preview.text.includes('Historical source text')); facts.push({ kind: 'text', length: preview.text.length }); continue }
      // Exercise the actual controlled original-export API for byte integrity.
      // Renderer previews use image/media elements; fetch is intentionally denied
      // by production connect-src and is not the application's playback path.
      const exported = path.join(config.output, `${config.phase}-original-${facts.length}${path.extname(output.name) || '.bin'}`)
      saveFiles.push(exported)
      assert.equal((await api('exportImportedCanvasResult', workflow.id, { snapshotId: snapshot.id, outputId: output.id })).cancelled, false)
      const bytes = fs.readFileSync(exported), sha256 = createHash('sha256').update(bytes).digest('hex')
      assert.equal(bytes.length, preview.sizeBytes, 'The exported original byte count changed')
      const fact = await evaluate(async (preview) => {
        if (preview.mediaKind === 'image') {
          const image = new Image(); image.src = preview.mediaUrl; await image.decode()
          return { kind: 'image', width: image.naturalWidth, height: image.naturalHeight }
        }
        const player = document.createElement(preview.mediaKind); player.controls = true; player.muted = true; player.preload = 'auto'; player.src = preview.mediaUrl
        player.style.cssText = 'position:fixed;right:8px;bottom:8px;max-width:240px;max-height:150px;z-index:99999'
        document.body.append(player)
        try {
          await window.__hmAcceptance.wait(() => { if (player.error) throw new Error(`Original playback failed: ${player.error.code} ${player.error.message}`); return player.readyState >= 2 }, 'original media decoded')
          await player.play()
          await window.__hmAcceptance.wait(() => player.currentTime > .15, 'original player advanced')
          player.pause()
          return { kind: preview.mediaKind, duration: player.duration, width: player.videoWidth || 0, height: player.videoHeight || 0 }
        } finally { player.pause(); player.removeAttribute('src'); player.load(); player.remove() }
      }, preview)
      facts.push({ ...fact, bytes: bytes.length, sha256 })
    }
    const known = new Set(config.expected.originals.map(file => file.sha256))
    assert.ok(facts.filter(fact => fact.kind !== 'text').some(fact => known.has(fact.sha256)))
    assert.ok(facts.some(fact => fact.kind === 'video' && Math.abs(fact.duration - 1) < .05 && fact.width === 320))
    assert.ok(facts.some(fact => fact.kind === 'audio' && Math.abs(fact.duration - 1) < .05))
    emit(`all ${facts.length} imported outputs read and decoded by the real renderer`)
    return facts
  }
  const exportProject = async (id, name, format = 'zip') => {
    const graph = await readGraph(id), request = { operationId: crypto.randomUUID(), workspaceItemId: id, expectedRevision: graph.revision, format }
    const inspection = await api('prepareCanvasProjectExport', request)
    assert.equal(inspection.offlineComplete, true)
    const destination = path.join(config.output, name)
    if (format === 'zip') saveFiles.push(destination); else openFiles.push(config.output)
    const result = await api('exportCanvasProject', request)
    assert.equal(result.cancelled, false)
    assert.ok(result.files >= 5)
    return { destination: format === 'zip' ? destination : path.join(config.output, `${inspection.title}.hoodproject`), inspection }
  }
  const summaryZero = async () => { const usage = (await api('queryGenerationHistory', { timezone: 'UTC', limit: 1 })).summary; assert.equal(usage.totalAttempts, 0, 'Import, local rendering or template actions manufactured model usage'); return usage }


  const metadata = title => ({title,description:'Isolated application acceptance',tags:['offline'],favorite:false,folderId:null});
  const makeCanvas = async title => {
    const next=await api('createWorkspaceItem',{kind:'canvas',title});
    const item=next.workspaceItems.find(item=>item.title===title&&item.kind==='canvas');assert.ok(item);await showCanvas(item.id);return item;
  };
  const trashAndPurge=async template=>{
    await api('mutateWorkbenchTemplates',{operationId:crypto.randomUUID(),type:'trash',ids:[template.id],expectedRevisions:[template.revision]});
    const detail=await api('getWorkbenchTemplate',template.id),request={operationId:crypto.randomUUID(),type:'purge',ids:[template.id],expectedRevisions:[detail.template.revision]};
    const first=await api('mutateWorkbenchTemplates',request),second=await api('mutateWorkbenchTemplates',request);assert.deepEqual(first,second);
    await assert.rejects(api('getWorkbenchTemplate',template.id));return request;
  };
  if(config.phase==='A'){
    assert.equal(await evaluate(()=>Boolean(document.querySelector('.topbar-actions .canvas-project-menu'))),false);
    await click('模板库','.nav-list');await ready('.workbench-templates');await click('画板','.templates-tabs');
    const before=await api('queryWorkbenchTemplates',{kind:'canvas',limit:100});
    await click('新建模板','.templates-header');await ready('.canvas-workbench');
    let session=await api('getSessionState');const draft=session.workspaceItems.find(item=>item.id===session.activeWorkspaceItemId)||session.workspaceItems.filter(item=>item.kind==='canvas').at(-1);assert.ok(draft);
    const context=await api('getCanvasTemplateEditContext',draft.id);assert.ok(context&&!context.templateId);
    assert.equal((await api('queryWorkbenchTemplates',{kind:'canvas',limit:100})).total,before.total);
    assert.equal(await evaluate(()=>Boolean(document.querySelector('.canvas-recovery-notice'))),false);
    await capture('new-template-real-canvas');
    // Create and edit a real text node through the authoritative command bridge.
    let graph=await readGraph(draft.id);
    const source=config.expected.sourceCanvas.nodes.find(node=>node.type==='text_generation');
    const text={...source,id:crypto.randomUUID(),position:{x:80,y:80},data:{...source.data,documentText:'Draft remains editable after restart'},importedSelection:undefined};
    const changed=await api('applyCanvasCommand',{commandId:crypto.randomUUID(),workflowId:graph.id,expectedGraphRevision:graph.revision,operations:[{type:'add_nodes',nodes:[text]}]});assert.equal(changed.ok,true);
    await reload();await ready('.canvas-workbench');await click('保存模板','.canvas-toolbar');await ready('.template-editor-dialog');
    await set('.template-editor-dialog input','真实工程存档');await click('冻结当前画板','.template-editor-dialog');try { await ready('[data-template-save]') } catch(error) { const ops=await api('listWorkbenchTemplateOperations'); const op=ops.find(o=>o.resume.kind==='canvas_save'); if(op){try{await api('prepareCanvasTemplate',op.resume.request)}catch(detail){throw new Error(String(error)+' CAPTURE '+String(detail?.stack||detail))}}throw error }
    const approved=await evaluate(()=>{const e=document.querySelector('[data-template-save] input[type="checkbox"]');if(e&&!e.checked)e.click();return Boolean(e)});
    await click('确认保存模板','[data-template-save]');await evaluate(()=>window.__hmAcceptance.wait(()=>document.querySelector('[data-template-save]')?.innerText.includes('已保存'),'template committed'));
    await click('关闭','.template-transfer-dialog');
    const savedContext=await api('getCanvasTemplateEditContext',draft.id);assert.ok(savedContext.templateId);
    const savedTemplate=(await api('getWorkbenchTemplate',savedContext.templateId)).template;assert.equal(savedTemplate.title,'真实工程存档');
    const reopened=await api('openCanvasTemplateEditor',{operationId:crypto.randomUUID(),templateId:savedTemplate.id,version:savedTemplate.version,title:savedTemplate.title});assert.equal(reopened.workspaceItemId,draft.id);
    await capture('template-saved-workspace');
    const sourceProject=await importProject(config.expected.folder,'folder','完整工程 A');await validateGraph(sourceProject.item.id);const media=await validateOutputs(sourceProject.item.id);await capture('import-four-media');
    graph=await readGraph(sourceProject.item.id);const op=crypto.randomUUID();const inspection=await api('prepareCanvasTemplate',{operationId:op,workspaceItemId:sourceProject.item.id,expectedGraphRevision:graph.revision,metadata:metadata('含全部历史的存档'),includeExamples:true});
    assert.ok(inspection.outputCount>=5);const fullTemplate=await api('commitCanvasTemplateSave',op);
    const independentOp=crypto.randomUUID();await api('prepareCanvasTemplateInstance',{operationId:independentOp,templateId:fullTemplate.id,version:fullTemplate.version,title:'独立画板'});const independent=await api('publishCanvasProject',{operationId:independentOp,title:'独立画板'});
    assert.equal(await api('getCanvasTemplateEditContext',independent.workspaceItemId),undefined);
    await trashAndPurge(fullTemplate);await validateGraph(independent.workspaceItemId);const independentMedia=await validateOutputs(independent.workspaceItemId);
    const project=await exportProject(independent.workspaceItemId,'A-complete-project.zip');
    await showCanvas(draft.id);graph=await readGraph(draft.id);
    await api('checkpointCanvasRecovery',{sessionId:'acceptance-pending',draftRevision:1,baseRevision:graph.revision,workflow:{...graph,nodes:graph.nodes.map(node=>node.type==='text_generation'?{...node,data:{...node.data,documentText:'Recovered unsaved text'}}:node)}});
    await reload();await ready('.canvas-workbench');
    assert.equal(await evaluate(()=>Boolean(document.querySelector('.canvas-recovery-notice,.canvas-recovery-toolbar-button'))),false);
    assert.deepEqual((await readGraph(draft.id)).nodes,graph.nodes,'Current saved Canvas changed to a recovery copy');
    const recovery=await api('listCanvasRecovery',graph.id);assert.ok(recovery.some(item=>item.sessionId==='acceptance-pending'));
    assert.equal(recovery.some(item=>item.kind==='restore_backup'),false);
    await capture('current-canvas-with-pending-copy');
    await checkLayout('canvas-toolbar',[{text:'保存模板',scope:'.canvas-toolbar'}]);
    return {draftId:draft.id,savedTemplateId:savedTemplate.id,independentId:independent.workspaceItemId,project,media,independentMedia,layoutChecks,usage:await summaryZero()};
  }
  if(config.phase==='B'){
    await makeCanvas('导入前画板');const imported=await importProject(config.previousA.project.destination,'zip','隔离配置导入工程');await validateGraph(imported.item.id);const media=await validateOutputs(imported.item.id);
    let graph=await readGraph(imported.item.id);const node=graph.nodes.find(node=>node.type==='text_generation');
    const changed=await api('applyCanvasCommand',{commandId:crypto.randomUUID(),workflowId:graph.id,expectedGraphRevision:graph.revision,operations:[{type:'replace_nodes',nodes:[{...node,data:{...node.data,documentText:'Restart proof: independent edited text'}}]}]});assert.equal(changed.ok,true);
    await reload();await ready('.canvas-workbench');await capture('independent-edit-before-restart');
    const project=await exportProject(imported.item.id,'B-reexport.zip');
    return {canvasId:imported.item.id,project,media,usage:await summaryZero()};
  }
  const id=config.previousB.canvasId;await showCanvas(id);const restarted=await readGraph(id);assert.ok(restarted.nodes.some(node=>node.data?.documentText==='Restart proof: independent edited text'));
  assert.equal(await evaluate(()=>Boolean(document.querySelector('.canvas-recovery-notice'))),false);
  const repeated=await importProject(config.previousB.project.destination,'zip','再次导入独立工程');assert.notEqual(repeated.item.id,id);assert.ok(repeated.workflow.nodes.every(n=>!restarted.nodes.some(old=>old.id===n.id)));
  await validateOutputs(repeated.item.id);await capture('restart-and-reimport');return {restartPersisted:true,reimportId:repeated.item.id,usage:await summaryZero()};
}
