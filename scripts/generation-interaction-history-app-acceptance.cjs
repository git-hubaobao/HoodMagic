'use strict'

// Full App verification with an isolated profile and locally generated originals.
// Only the OS chooser result is replaced; Main still registers/hashes every file.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const { spawnSync } = require('node:child_process')
const { prepareSession } = require('./text-generation-app-support/session.cjs')
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
async function wait(read, label, timeout = 25000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) { const value = await read(); if (value) return value; await delay(100) }
  throw Error('Timeout: ' + label)
}

async function runGenerationInteractionHistoryAppAcceptance(electron, options = {}) {
  const session = await prepareSession('generation-interaction-history', { modelId: 'gpt-6.1-sol' })
  const executable = path.join(session.appRoot, 'release/win-unpacked/HoodMagic.exe')
  const asar = path.join(session.appRoot, 'release/win-unpacked/resources/app.asar')
  if (options.packaged) session.launch = { ...session.launch, executablePath: executable, args: session.launch.args.filter(value => value !== session.appRoot) }
  const output = path.join(session.root, 'output/generation-interaction-2026-10-29', path.basename(session.temporary))
  fs.mkdirSync(output, { recursive: true })
  const packageIdentity = options.packaged ? { executable, executableSha256: hash(executable), asar, asarSha256: hash(asar) } : undefined
  if (options.expectedAsarSha256) assert.equal(packageIdentity?.asarSha256, options.expectedAsarSha256)
  const report = { status: 'Running', startedAt: new Date().toISOString(), output, profile: session.profile, temporary: session.temporary,
    evidenceClass: 'Actual Electron App + production Main/preload/SQLite + native mouse/keyboard + real local media decoding',
    preparationBoundary: 'Public APIs create book/history; OS chooser returns generated local files. No generation action is used.',
    packageIdentity, checks: [], captures: [], actions: [], realSupplierCalls: 0, generationRequests: 0 }
  const reportFile = path.join(output, 'history-app-report.json')
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const req = createRequire(path.join(session.appRoot, 'package.json'))
  let app, page, identity, beforeRestart
  const book = () => page.evaluate(bookId => window.videoTool.getStoryboardBook(bookId), identity.bookId)
  const versions = target => page.evaluate(target => window.videoTool.listStoryboardCellVersions(target), target)
  const targetCell = (document, target) => document.cells.find(cell => cell.cellId === target.cellId)
  const panel = () => page.locator('.storyboard-cell-composer')
  const capture = async label => { const file = path.join(output, label + '.png'); await page.screenshot({ path: file, scale: 'css' }); report.captures.push(file); save() }
  const check = async (id, operation) => {
    const record = { id, status: 'Running' }; report.checks.push(record); report.phase = id; save()
    try { record.result = await operation(); record.status = 'Passed' }
    catch (error) { record.status = 'Failed'; record.error = String(error.stack || error); throw error }
    finally { save() }
  }
  const click = async (locator, label, double = false) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const hit = await locator.evaluate(element => { const r = element.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)), inert: Boolean(element.closest('[inert]')), disabled: Boolean(element.disabled) } })
    assert.equal(hit.clear, true, 'Native hit target covered: ' + label); assert.equal(hit.inert, false); assert.equal(hit.disabled, false)
    if (double) await page.mouse.dblclick(hit.x, hit.y); else await page.mouse.click(hit.x, hit.y)
    report.actions.push({ via: double ? 'native-mouse-double-click' : 'native-mouse', label }); save()
  }
  const nativeMediaPlayback = async (locator, label) => {
    await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded()
    const read = () => locator.evaluate(element => ({ kind: element.tagName.toLowerCase(), controls: element.controls, paused: element.paused, ended: element.ended, time: element.currentTime, duration: Number.isFinite(element.duration) ? element.duration : null, readyState: element.readyState, source: element.currentSrc || element.getAttribute('src') }))
    const before = await read(); assert.equal(before.controls, true, label + ' must retain native controls')
    const evidence = { label, status: 'Running', via: 'native Chromium media control mouse input', before, controlActions: [], directMediaMethodCalls: false }
    ;(report.nativeMediaPlayback ??= []).push(evidence); save()
    const control = async action => {
      // The actual 320x180 Chromium video controls have a play/volume row
      // above the timeline. In IuNvDL/failure.png the play centre is bottom-48;
      // bottom-27 lands on the timeline and cannot prove native pause. Audio
      // uses the independently observed single-row control centre.
      const point = await locator.evaluate(element => { const r = element.getBoundingClientRect(), audio = element.tagName === 'AUDIO', x = r.left + Math.min(audio ? 27 : 24, r.width / 4), y = audio ? r.top + r.height / 2 : r.bottom - 48;
        return { x, y, clear: element.contains(document.elementFromPoint(x, y)), bounds: r.toJSON(), controlLayout: audio ? 'single-row audio play/pause centre' : 'video play/pause row above timeline', controlOffset: audio ? { left: 27, top: r.height / 2 } : { left: 24, bottom: 48 } } })
      assert.equal(point.clear, true, label + ' native media control is covered')
      await page.mouse.move(point.x, point.y); await delay(100)
      const attempt = { action, point, before: await read() }; evidence.controlActions.push(attempt); save()
      await page.mouse.click(point.x, point.y); attempt.after = await read()
      report.actions.push({ via: 'native-media-control-mouse', label: label + ' ' + action, point }); save(); return point
    }
    try {
      evidence.playPoint = await control('play')
      evidence.playing = await wait(async () => { const state = await read(); assert.equal(state.ended, false, label + ' ended before native playback was verified'); return !state.paused && state.time > .1 ? state : undefined }, label + ' native play advances the real decoder', 3000); save()
      evidence.pausePoint = await control('pause')
      evidence.paused = await wait(async () => { const state = await read(); assert.equal(state.ended, false, label + ' natural end cannot count as native pause'); return state.paused ? state : undefined }, label + ' native pause before end', 1500); save()
      await delay(120); evidence.retained = await read()
      assert.equal(evidence.retained.paused, true); assert.equal(evidence.retained.ended, false); assert(Math.abs(evidence.retained.time - evidence.paused.time) < .05, label + ' native pause retains progress')
      evidence.status = 'Passed'; return evidence
    } catch (error) { evidence.status = 'Failed'; evidence.error = String(error.stack || error); evidence.finalDecoderState = await read().catch(failure => ({ readError: String(failure) })); throw error }
    finally { save() }
  }
  const closeCell = async label => {
    if (await panel().count()) { await click(panel().getByRole('button', { name: /^(关闭单元格编辑器|Close cell editor)$/u }), label); await panel().waitFor({ state: 'detached' }) }
  }
  const setAdoptedValue = async (target, value) => {
    const priorVersions = await versions(target), startedAt = Date.now()
    const mutation = await page.evaluate(async ({ target, value }) => {
      const api = window.videoTool, document = await api.getStoryboardBook(target.bookId), before = document.cells.find(cell => cell.cellId === target.cellId), commandId = crypto.randomUUID()
      const receipt = await api.applyStoryboardCommand({ commandId, clientId: 'history-app-state-fixture', bookId: target.bookId, guard: { cells: [{ cellId: target.cellId, expectedValueRevision: before.valueRevision }] }, operation: { kind: 'setCellValue', cellId: target.cellId, value } })
      const after = (await api.getStoryboardBook(target.bookId)).cells.find(cell => cell.cellId === target.cellId)
      return { commandId, receipt, before, after }
    }, { target, value })
    const nextVersions = await versions(target), previousIds = new Set(priorVersions.map(version => version.versionId)), added = nextVersions.filter(version => !previousIds.has(version.versionId))
    assert.equal(new Set(nextVersions.map(version => version.versionId)).size, nextVersions.length, 'history version identities remain unique')
    assert.deepEqual(nextVersions.filter(version => previousIds.has(version.versionId)), priorVersions, 'controlled value fixture preserves every prior history identity, order and full content')
    assert.equal(added.length, 1, 'formal setCellValue creates exactly one manual value version')
    const created = added[0]
    assert.deepEqual(Object.keys(created).sort(), ['cellId', 'createdAt', 'origin', 'value', 'versionId'], 'fixture adds only a manual value snapshot, never a generated or imported original')
    assert.equal(created.cellId, target.cellId); assert.equal(created.origin, 'manual'); assert.deepEqual(created.value, value)
    assert.equal(mutation.after.currentValueVersionId, created.versionId); assert.equal(mutation.after.valueRevision, mutation.before.valueRevision + 1)
    assert.deepEqual(mutation.after.value, value); assert.deepEqual(mutation.after.draft, mutation.before.draft)
    assert(Date.parse(created.createdAt) >= startedAt - 1000 && Date.parse(created.createdAt) <= Date.now() + 1000, 'manual fixture version timestamp belongs to this explicit command')
    for (const slot of value.slots) { const original = priorVersions.find(version => version.versionId === slot.selectedVersionId); assert(original?.mediaSource && original.cellId === target.cellId, 'fixture reuses an immutable original of the same target cell') }
    return { versions: nextVersions, evidence: { commandId: mutation.commandId, receipt: mutation.receipt, createdVersion: created, priorVersionCount: priorVersions.length, versionCount: nextVersions.length, previousCurrentVersionId: mutation.before.currentValueVersionId, currentValueVersionId: mutation.after.currentValueVersionId, valueRevisionBefore: mutation.before.valueRevision, valueRevisionAfter: mutation.after.valueRevision, allPriorVersionsUnchanged: true, draftPreserved: true } }
  }
  const launch = async () => {
    if (packageIdentity) assert.equal(hash(asar), packageIdentity.asarSha256)
    app = await electron.launch(session.launch)
    page = await wait(async () => (await app.windows()).find(window => window.url().includes('/renderer/index.html')), 'production renderer', 60000)
    page.setDefaultTimeout(15000)
    await page.locator('.nav-list').waitFor()
    const runtime = await app.evaluate(({ app, BrowserWindow }) => { const window = BrowserWindow.getAllWindows().find(w => !w.isDestroyed()); window.setSize(1480, 1000); window.webContents.setZoomFactor(1);
      return { packaged: app.isPackaged, profile: app.getPath('userData'), executable: process.execPath, appPath: app.getAppPath() } })
    assert.equal(runtime.packaged, options.packaged === true); assert.equal(path.resolve(runtime.profile).toLowerCase(), session.profile.toLowerCase())
    report.runtime = runtime; report.launches = (report.launches || 0) + 1; save()
  }
  const close = async () => { if (app) { const owned = app; app = undefined; await owned.close() } }
  const chooser = files => app.evaluate(({ dialog }, files) => { const original = dialog.showOpenDialog;
    const tracker = { calls: 0, restored: false, original }; globalThis.__hoodmagicHistoryChooserAudit = tracker
    dialog.showOpenDialog = async () => { tracker.calls++; dialog.showOpenDialog = original; tracker.restored = true; return { canceled: false, filePaths: files } } }, files)
  const openBook = async () => {
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape')
    if (!await page.locator('.storyboard-table-main:visible,.storyboard-workspace:visible').count())
      await click(page.locator('.nav-list').getByRole('button', { name: /^(分镜本|Storyboards)$/u }), 'open Storyboards')
    if (await page.locator('.storyboard-table-main:visible').count())
      await click(page.getByRole('button', { name: /^(返回分镜列表|Back to storyboards)$/u }), 'return to catalog')
    await click(page.locator('.storyboard-book-open').filter({ hasText: identity.title }), 'open isolated fixture book')
    await page.locator('.storyboard-table-main').waitFor()
  }
  const openCell = async target => {
    if (await panel().count()) await click(panel().getByRole('button', { name: /^(关闭单元格编辑器|Close cell editor)$/u }), 'close previous cell')
    const grid = page.locator('[data-grid-address=' + JSON.stringify(target.cellId) + ']')
    await grid.scrollIntoViewIfNeeded()
    // Cell padding remains an unambiguous surface even when seven originals form a stack.
    const hit = await grid.evaluate(element => { const r = element.getBoundingClientRect(), x = r.x + 5, y = r.y + 5;
      return { x, y, clear: element.contains(document.elementFromPoint(x, y)) } })
    assert.equal(hit.clear, true); await page.mouse.click(hit.x, hit.y); await panel().waitFor()
  }
  const history = async () => { await click(panel().getByRole('button', { name: /^(历史|History)$/u }), 'open History'); await panel().locator('.storyboard-version-history').waitFor() }
  const back = async () => { await click(panel().getByRole('button', { name: /^(返回生成|Back to generation)$/u }), 'return to generation'); await panel().locator('textarea').first().waitFor() }
  const geometry = () => panel().evaluate(async element => {
    // The shared 620px contract belongs to the PopoverSurface outer frame.
    // A media history may scroll there and reduce its inner composer by the
    // native scrollbar width without changing that frame or its anchor.
    const outer = element.closest('.storyboard-cell-popover')
    if (!outer) throw Error('Missing actual Storyboard PopoverSurface')
    const read = () => {
      const r = outer.getBoundingClientRect(), content = element.getBoundingClientRect(), style = getComputedStyle(outer)
      return { left: r.left, top: r.top, width: r.width, height: r.height,
        content: { left:content.left, top:content.top, width:content.width, height:content.height },
        scroll: { offsetWidth:outer.offsetWidth, clientWidth:outer.clientWidth, scrollHeight:outer.scrollHeight, clientHeight:outer.clientHeight, overflowY:style.overflowY },
        transform:style.transform, viewport:{width:innerWidth,height:innerHeight} }
    }
    let previous = read()
    for (let frame = 0; frame < 120; frame++) {
      await new Promise(resolve => requestAnimationFrame(resolve))
      const current = read()
      if (['left','top','width','height'].every(key => Math.abs(current[key]-previous[key]) < .01) && !outer.getAnimations().some(animation => animation.playState === 'running')) return current
      previous = current
    }
    throw Error('Storyboard outer frame did not settle: '+JSON.stringify(previous))
  })
  const setPreferences = async (theme, language) => {
    if (await panel().count()) await click(panel().getByRole('button', { name: /^(关闭单元格编辑器|Close cell editor)$/u }), 'close cell before settings')
    await click(page.locator('.app-settings-button'), 'open actual Settings')
    await click(page.locator('.settings-nav').getByRole('button', { name: /^(通用|General)$/u }), 'open General settings')
    const themeTrigger=page.getByRole('button',{name:/^(选择界面主题|Select appearance theme)$/u})
    if(await themeTrigger.getAttribute('data-value')!==theme){await click(themeTrigger,'select actual appearance');await click(page.locator('[role=option][data-value='+JSON.stringify(theme)+']'),'choose '+theme);await page.keyboard.press('Escape');await page.locator('.select-menu-popover').waitFor({state:'detached'})}
    const languageTrigger=page.getByRole('button',{name:/^(选择界面语言|Select interface language)$/u})
    if(await languageTrigger.getAttribute('data-value')!==language){await click(languageTrigger,'select actual language');await click(page.locator('[role=option][data-value='+JSON.stringify(language)+']'),'choose '+language);await page.keyboard.press('Escape');await page.locator('.select-menu-popover').waitFor({state:'detached'})}
    await wait(async()=>{const value=await page.evaluate(()=>window.videoTool.getSettings());return value.appearanceTheme===theme&&value.interfaceLanguage===language},'preferences persisted')
    await delay(250);await click(page.locator('.settings-modal-header .modal-close-button'),'close actual Settings');await page.locator('.settings-modal').waitFor({state:'detached'})
  }
  const pairedColors=async(locator,theme)=>{
    const colors=await locator.evaluate(element=>{const style=getComputedStyle(element),label=element.querySelector('.action-label'),svg=element.querySelector('svg'),sample=document.createElement('i');sample.style.backgroundColor='var(--brand-solid)';sample.style.color='var(--brand-on-solid)';element.append(sample);const expected=getComputedStyle(sample);const value={foreground:style.color,background:style.backgroundColor,expectedForeground:expected.color,expectedBackground:expected.backgroundColor,label:label?getComputedStyle(label).color:null,icon:svg?getComputedStyle(svg).color:null};sample.remove();return value})
    assert.equal(colors.foreground,colors.expectedForeground);assert.equal(colors.background,colors.expectedBackground)
    if(colors.label)assert.equal(colors.label,colors.expectedForeground);if(colors.icon)assert.equal(colors.icon,colors.expectedForeground)
    assert.equal(colors.foreground,theme==='light'?'rgb(255, 255, 255)':'rgb(7, 27, 13)');return colors
  }
  const readback = async () => ({ document: await book(), viewPreferences:await page.evaluate(bookId=>window.videoTool.getStoryboardViewPreferences({bookId,hostId:'storyboard-main'}),identity.bookId), histories: Object.fromEntries(await Promise.all(Object.entries(identity.targets).map(async ([kind, target]) => [kind, await versions(target)]))) })
  try {
    save()
    const media = { image: [], audio: [], video: [], motion: [] }
    for (let i = 0; i < 7; i++) { const file = path.join(session.temporary, 'image-' + i + '.png'), [width, height] = [[320,180],[180,320],[640,64],[64,640],[240,240],[480,270],[270,480]][i];
      await req('sharp')({ create: { width, height, channels: 3, background: { r: 25 + i * 20, g: 110, b: 130 } } }).png().toFile(file); media.image.push(file) }
    for (const [kind, extension, parameters] of [['video','mp4',['-f','lavfi','-i','testsrc2=s=320x180:r=24','-t','4','-c:v','libx264','-pix_fmt','yuv420p']],['audio','wav',['-f','lavfi','-i','sine=frequency=330:duration=4','-c:a','pcm_s16le']]]) {
      const original = path.join(session.temporary, kind + '-0.' + extension)
      const encoded = spawnSync(req.resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), ['-nostdin','-hide_banner','-loglevel','error',...parameters,'-n',original], { windowsHide: true, timeout: 30000 })
      assert.equal(encoded.status, 0, 'local ' + kind + ' fixture encoding')
      for (let i = 0; i < 7; i++) { const file = path.join(session.temporary, kind + '-' + i + '.' + extension); if (i) fs.copyFileSync(original, file); media[kind].push(file) }
    }
    media.motion = media.video
    await launch()
    await check('H01-formal-all-type-history-originals-and-drafts', async () => {
      identity = await page.evaluate(async () => {
        const api = window.videoTool, title = '生成交互全类型历史 1029', { registryFingerprint } = await api.listProviderInstallationDefinitions()
        const connection = await api.upsertProviderInstallation({ registryFingerprint, providerDefinitionId: 'openai-compatible', connectionKind: 'custom', displayName: 'Local history fixture', url: 'https://text-repair-app.invalid/v1', apiKey: 'test-provider-chain-synthetic-history' })
        const model = await api.addManagedProviderModel({ registryFingerprint, providerInstallationId: connection.id, upstreamModel: 'gpt-6.1-sol' })
        let document = await api.createStoryboardBook({ commandId: crypto.randomUUID(), title })
        if (!document.columns.some(column => column.kind === 'video')) {
          await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'history-app-fixture', bookId: document.book.bookId, guard: { structureRevision: document.book.structureRevision }, operation: { kind: 'insertColumn', column: { title: '视频参考', kind: 'video', binding: { kind: 'reference', role: 'reference_video', semanticOrder: 250 }, options: [] } } })
          document = await api.getStoryboardBook(document.book.bookId)
        }
        const bookId = document.book.bookId, rowId = document.rows[0].rowId, targets = {}
        for (const kind of ['text','image','audio','video','motion']) {
          const column = document.columns.find(column => column.kind === kind), cell = document.cells.find(cell => cell.columnId === column.columnId && cell.rowId === rowId)
          targets[kind] = { bookId, rowId, columnId: column.columnId, cellId: cell.cellId }
          const draft = { prompt: '保留草稿 ' + kind + ' 光标与引用 1029', modelConfigId: kind === 'text' ? model.id : undefined, parameters: kind === 'text' ? { temperature: .7, maxTokens: 4096 } : {}, contextSelections: [], mediaSelections: [] }
          await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'history-app-fixture', bookId, guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: cell.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: cell.cellId, draft } })
          for (const text of ['短正文 ' + kind + ' 318', Array.from({ length: 60 }, (_,i) => '完整正文 ' + kind + ' 第 ' + i + ' 行，可独立滚动。').join('\n') + '\nEND 927']) {
            if (kind !== 'text' && kind !== 'motion') break
            const current = (await api.getStoryboardBook(bookId)).cells.find(c => c.cellId === cell.cellId)
            await api.applyStoryboardCommand({ commandId: crypto.randomUUID(), clientId: 'history-app-fixture', bookId, guard: { cells: [{ cellId: cell.cellId, expectedValueRevision: current.valueRevision }] }, operation: { kind: 'setCellValue', cellId: cell.cellId, value: kind === 'motion' ? { kind:'motion', text, slots:[] } : { kind:'text', text } } })
          }
        }
        document = await api.getStoryboardBook(bookId)
        await api.saveStoryboardViewPreferences({ bookId, hostId: 'storyboard-main', preferences: { columns: document.columns.map(column => ({ columnId: column.columnId, width: 230, hidden: !Object.values(targets).some(target => target.columnId === column.columnId) })), rowHeight: 'media', rowHeights:{}, search:'', sort:'manual' } })
        await api.createWorkspaceItem({kind:'canvas',title:'主按钮正文保存验收 1029'})
        const state=await api.getSessionState(),item=state.workspaceItems.find(item=>item.title==='主按钮正文保存验收 1029'),graph=await api.getWorkflowForCanvasItem(item.id)
        const receipt=await api.applyCanvasCommand({commandId:crypto.randomUUID(),workflowId:graph.id,expectedGraphRevision:graph.revision,operations:[{type:'add_nodes',nodes:[{id:'paired-document',type:'text_generation',position:{x:160,y:140},data:{label:'Paired document',prompt:'Preserved generation prompt',generationPrompt:'Preserved generation prompt',documentText:'Original UI document',modelConfigId:model.id,model:'gpt-6.1-sol',temperature:0.7,maxTokens:4096}}]}]})
        if(!receipt.ok)throw Error(JSON.stringify(receipt))
        const savedGraph=await api.getWorkflowForCanvasItem(item.id),node=savedGraph.nodes.find(node=>node.data.label==='Paired document')
        return { bookId, title, targets, modelConfigId: model.id,canvas:{itemId:item.id,nodeId:node.id,workflowId:savedGraph.id} }
      })
      for (const kind of ['image','audio','video','motion']) {
        await chooser(media[kind])
        await page.evaluate(async ({ target, kind }) => { const api=window.videoTool,document = await api.getStoryboardBook(target.bookId), cell = document.cells.find(cell => cell.cellId === target.cellId);
          await api.importStoryboardCellMedia({ commandId: crypto.randomUUID(), target, expectedValueRevision: cell.valueRevision, role: kind === 'image' ? 'reference_image' : kind === 'audio' ? 'reference_audio' : 'reference_video' })
          const latest=(await api.getStoryboardBook(target.bookId)).cells.find(cell=>cell.cellId===target.cellId)
          // Keep a genuine three-original stack while the other four remain
          // available in immutable history for explicit native adoption.
          await api.applyStoryboardCommand({commandId:crypto.randomUUID(),clientId:'history-app-fixture',bookId:target.bookId,guard:{cells:[{cellId:target.cellId,expectedValueRevision:latest.valueRevision}]},operation:{kind:'setCellValue',cellId:target.cellId,value:{...latest.value,slots:latest.value.slots.slice(0,3)}}})
        }, { target: identity.targets[kind], kind })
      }
      await chooser([media.image[1]])
      await page.evaluate(async target => { const document = await window.videoTool.getStoryboardBook(target.bookId), cell = document.cells.find(c => c.cellId === target.cellId);
        await window.videoTool.importStoryboardDraftReference({ commandId: crypto.randomUUID(), target, expectedDraftRevision: cell.draftRevision, mediaKind: 'image' }) }, identity.targets.text)
      report.prepared = await readback(); report.identity = identity
      for (const kind of ['image','audio','video','motion']) assert.equal(report.prepared.histories[kind].filter(version => version.mediaSource).length, 7)
      assert.equal(report.prepared.histories.text.filter(v => v.value?.kind === 'text').length, 2)
      assert.equal(session.requests.length, 0); return { originalCounts: { image:7, audio:7, video:7, motion:7 }, textVersions:2, draftReferenceCount: targetCell(report.prepared.document, identity.targets.text).draft.references.length }
    })
    await page.reload()
    await page.locator('.app-settings-button').waitFor()
    await openBook()
    await check('generation-content-height-all-five-kinds-and-themes', async () => {
      const layouts = []
      const inspect = async (kind, theme, phase) => {
        await geometry()
        const layout = await panel().evaluate(element => {
          const content = element.querySelector(':scope > section'), box = element.getBoundingClientRect(), body = content.getBoundingClientRect()
          return { height: box.height, bottomSpace: box.bottom - body.bottom, paddingBottom: Number.parseFloat(getComputedStyle(element).paddingBottom), outerWidth: element.closest('.storyboard-cell-popover').getBoundingClientRect().width }
        })
        layouts.push({ kind, theme, phase, ...layout }); report.generationContentLayouts = layouts; save()
        if (phase === 'opened') await capture('generation-content-height-' + theme + '-' + kind)
        assert(Math.abs(layout.bottomSpace - layout.paddingBottom) <= 1, 'No reserved history height below generation controls: ' + JSON.stringify(layouts.at(-1)))
        assert(Math.abs(layout.outerWidth - 620) <= 1, 'Shared generation width is retained')
      }
      for (const theme of ['light', 'dark']) {
        await setPreferences(theme, 'zh')
        for (const kind of ['text', 'image', 'audio', 'video', 'motion']) {
          const target = identity.targets[kind], draft = targetCell(await book(), target).draft
          await openCell(target); await inspect(kind, theme, 'opened')
          await history(); await back(); await inspect(kind, theme, 'returned-from-history')
          assert.deepEqual(targetCell(await book(), target).draft, draft, 'Height/history switch keeps the exact draft ' + kind)
        }
      }
      return layouts
    })
    await check('H01-H03-all-type-wide-history-native-preview-and-adoption', async () => {
      const results = []
      for (const kind of ['text','image','audio','video','motion']) {
        const target = identity.targets[kind], draft = targetCell(await book(), target).draft
        await openCell(target); const generation = await geometry()
        const prompt = panel().locator('textarea[aria-label="单元格生成提示词"],textarea[aria-label="Cell generation prompt"]')
        await prompt.focus(); await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight')
        const selection = await prompt.evaluate(e => ({ start:e.selectionStart, end:e.selectionEnd }))
        await history(); const historical = await geometry()
        report.historyGeometry = [...(report.historyGeometry ?? []), {kind,generation,historical}]; save()
        assert(Math.abs(historical.width - 620) <= 1); assert(Math.abs(historical.width - generation.width) <= 1)
        assert(Math.abs(historical.left - generation.left) <= 1, 'shared horizontal anchor')
        const cards = panel().locator('.storyboard-version')
        await wait(async () => await cards.count() >= (kind === 'text' ? 2 : 7), 'all actual history cards ' + kind)
        if (kind !== 'text') {
          const positions = await cards.locator(':scope[data-generation-version-card="' + (kind === 'motion' ? 'video' : kind) + '"]').evaluateAll(elements => elements.slice(0,3).map(e => { const r=e.getBoundingClientRect();return { top:r.top,left:r.left,width:r.width } }))
          // locator(':scope') is browser-engine specific; query explicit media cards if needed.
          const mediaCards = panel().locator('.storyboard-version[data-generation-version-card="' + (kind === 'motion' ? 'video' : kind) + '"]')
          const boxes = positions.length === 3 ? positions : await mediaCards.evaluateAll(es=>es.slice(0,3).map(e=>{const r=e.getBoundingClientRect();return{top:r.top,left:r.left,width:r.width}}))
          assert.equal(await mediaCards.count(),7); assert.equal(boxes.length,3); assert(Math.abs(boxes[0].top-boxes[1].top)<1&&Math.abs(boxes[1].top-boxes[2].top)<1,'three media cards in one row '+kind)
          await click(mediaCards.first().getByRole('button',{name:/^(预览 |Preview )/u}), 'preview actual '+kind+' original')
          const actualKind = kind==='motion'?'video':kind, mediaElement=page.locator('.storyboard-history-preview '+(actualKind==='image'?'img':actualKind))
          await mediaElement.waitFor()
          if(actualKind==='image') assert.equal(await wait(()=>mediaElement.evaluate(e=>e.complete&&e.naturalWidth>0&&e.naturalHeight>0),'image original decoded'),true)
          else await nativeMediaPlayback(mediaElement, 'history ' + kind + ' original')
          await capture('history-'+kind+'-real-original-preview'); await click(page.getByRole('button',{name:/^(关闭预览|Close preview)$/u}),'close '+kind+' preview')
          const first=mediaCards.filter({has:page.getByRole('button',{name:/^(采用|Adopt)$/u})}).first(), versionId=await first.getAttribute('data-version-id')
          await click(first.getByRole('button',{name:/^(采用|Adopt)$/u}),'adopt exact '+kind+' original')
          await wait(async()=>targetCell(await book(),target).value.slots.some(slot=>slot.selectedVersionId===versionId),'adopted exact media original')
        }
        const texts=panel().locator('.storyboard-version[data-generation-version-card=text]')
        if(await texts.count()) { const widths=await texts.evaluateAll(es=>es.map(e=>e.getBoundingClientRect().width));assert(widths.every(width=>width>570),'every text history card full width '+kind)
          const long=panel().locator('.storyboard-version-text').filter({hasText:'END 927'}).first();await click(long,'focus long '+kind+' text');await page.keyboard.press('End');await wait(()=>long.evaluate(e=>e.scrollTop>0),'long text native keyboard scroll')
          if(kind==='text'){const candidate=texts.filter({has:page.getByRole('button',{name:/^(采用|Adopt)$/u})}).first(),versionId=await candidate.getAttribute('data-version-id'),expected=(await versions(target)).find(version=>version.versionId===versionId).value.text;await click(candidate.getByRole('button',{name:/^(采用|Adopt)$/u}),'adopt exact historical text');await wait(async()=>targetCell(await book(),target).value.text===expected,'exact older text adopted into original cell')}
        }
        await capture('history-'+kind+'-three-column-or-full-text'); await back()
        assert.deepEqual(targetCell(await book(),target).draft,draft,'draft/model/parameters/references preserved '+kind)
        assert.deepEqual(await prompt.evaluate(e=>({start:e.selectionStart,end:e.selectionEnd})),selection,'prompt selection restored '+kind)
        results.push({kind,generation,historical,draftPreserved:true,promptSelectionPreserved:true})
      }
      return results
    })
    await check('H01-responsive-history-and-M01-adopted-cell-original-ratios',async()=>{
      await openCell(identity.targets.image);await history()
      const host=page.locator('.storyboard-cell-popover')
      const columns=()=>panel().locator('.storyboard-version-grid').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length)
      await host.evaluate(e=>e.style.width='450px');await wait(async()=>await columns()===2,'450px two columns');await capture('history-narrow-two-columns')
      await host.evaluate(e=>e.style.width='320px');await wait(async()=>await columns()===1,'320px one column');await capture('history-narrow-one-column')
      await host.evaluate(e=>e.style.removeProperty('width'));await wait(async()=>await columns()===3,'normal three columns restored')
      // The width probes above test container breakpoints. Separately exercise
      // the actual product minimum window and its edge-constrained anchoring.
      const nativeWindow=await app.evaluate(({BrowserWindow})=>{const window=BrowserWindow.getAllWindows().find(w=>!w.isDestroyed());const minimum=window.getMinimumSize();window.setSize(minimum[0],720);return{minimum,nativeBounds:window.getBounds(),contentBounds:window.getContentBounds()}})
      await delay(250);await openCell(identity.targets.audio);await history()
      const narrowBounds=await geometry()
      assert(narrowBounds.left>=0&&narrowBounds.top>=0&&narrowBounds.left+narrowBounds.width<=narrowBounds.viewport.width+.5&&narrowBounds.top+narrowBounds.height<=narrowBounds.viewport.height+.5,'history stays inside actual minimum window')
      await capture('history-native-minimum-window-edge-anchor')
      report.nativeMinimumHistory={...nativeWindow,geometry:narrowBounds,columns:await columns()};save()
      await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()).setSize(1480,1000));await delay(250)
      await click(panel().getByRole('button',{name:/^(关闭单元格编辑器|Close cell editor)$/u}),'close history')
      const grid=page.locator('[data-grid-address='+JSON.stringify(identity.targets.image.cellId)+']')
      const adoptedGeometry=await grid.evaluate(element=>{const media=element.querySelector('img'),preview=element.querySelector('.composer-material-stack__trigger,.composer-material__preview'),r=preview.getBoundingClientRect();return{width:r.width,height:r.height,fit:getComputedStyle(media).objectFit,background:getComputedStyle(preview).backgroundColor,intrinsic:[media.naturalWidth,media.naturalHeight]}})
      assert.equal(adoptedGeometry.fit,'contain');assert(adoptedGeometry.width>72&&adoptedGeometry.height>0);assert.deepEqual(adoptedGeometry.intrinsic.every(x=>x>0),true)
      await capture('adopted-image-stack-responsive-transparent');return{containerWidthProbeColumns:[3,2,1],nativeMinimumWindow:report.nativeMinimumHistory,adoptedCell:adoptedGeometry}
    })
    await check('M02-M03-native-cell-resize-stack-preview-remove-and-compact-draft',async()=>{
      const target=identity.targets.image,grid=page.locator('[data-grid-address='+JSON.stringify(target.cellId)+']'),trigger=grid.locator('.composer-material-stack__trigger')
      const bounds=()=>trigger.evaluate(e=>{const r=e.getBoundingClientRect();return{width:r.width,height:r.height}}),before=await bounds()
      const drag=async(locator,dx,dy)=>{await locator.scrollIntoViewIfNeeded();const p=await locator.evaluate(e=>{const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return{x,y,clear:e.contains(document.elementFromPoint(x,y))}});assert.equal(p.clear,true,'native resize edge hit');await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x+dx,p.y+dy,{steps:8});await page.mouse.up();report.actions.push({via:'native-pointer-drag',label:'resize adopted media',dx,dy});save()}
      await drag(page.locator('[data-grid-address='+JSON.stringify('column:'+target.columnId)+'] [data-storyboard-resize=column]'),120,0)
      await wait(async()=>(await bounds()).width>before.width+80,'thumbnail follows native column expansion')
      await drag(grid.locator('..').locator('[data-storyboard-resize=row]'),0,90)
      const after=await wait(async()=>{const value=await bounds();return value.height>before.height+50?value:undefined},'thumbnail follows native row expansion')
      const preference=await wait(async()=>{const value=await page.evaluate(bookId=>window.videoTool.getStoryboardViewPreferences({bookId,hostId:'storyboard-main'}),identity.bookId);return value.rowHeights[target.rowId]>0&&value.columns.find(c=>c.columnId===target.columnId).width>300?value:undefined},'native geometry persisted')
      await capture('M02-native-column-row-resize-contains-originals')
      await click(trigger,'expand real adopted media stack');const popover=page.locator('.composer-material-popover');await popover.waitFor()
      const originalSlots=targetCell(await book(),target).value.slots.length
      await click(popover.locator('.composer-material__preview').first(),'preview actual adopted stack original');const modal=page.locator('.storyboard-reference-preview');await modal.waitFor()
      await wait(()=>modal.locator('img').evaluate(e=>e.complete&&e.naturalWidth>0),'adopted stack original decodes');await capture('M03-real-stack-original-preview')
      await click(modal.getByRole('button',{name:/^(关闭|Close)$/u}),'close actual stack preview');await modal.waitFor({state:'detached'})
      if(!await popover.isVisible())await click(trigger,'reopen stack after preview')
      await click(popover.getByRole('button',{name:/^(移除素材 |Remove material )/u}).first(),'remove one selected slot preserving originals')
      await wait(async()=>targetCell(await book(),target).value.slots.length===originalSlots-1,'exact stack slot removed');assert.equal((await versions(target)).filter(v=>v.mediaSource).length,7)
      await page.keyboard.press('Escape');if(await panel().count())await click(panel().getByRole('button',{name:/^(关闭单元格编辑器|Close cell editor)$/u}),'close stack generation panel')
      await openCell(identity.targets.text);const compact=panel().locator('.composer-material-single').first();await compact.waitFor();const compactWidth=await compact.evaluate(e=>e.getBoundingClientRect().width);assert(Math.abs(compactWidth-72)<1,'generation reference retains compact72px width')
      await capture('M03-compact-draft-reference-remains72px');return{before,after,persistedRowHeight:preference.rowHeights[target.rowId],persistedColumnWidth:preference.columns.find(c=>c.columnId===target.columnId).width,slotsBefore:originalSlots,slotsAfter:originalSlots-1,immutableOriginalHistoryCount:7,compactDraftReferenceWidth:compactWidth}
    })
    await check('M01-all-media-single-stack-and-expanded-native-states',async()=>{
      const preferences=await page.evaluate(()=>window.videoTool.getSettings()),samples=[],restoration=[],historyIsolation=[]
      report.materialStateMatrix={samples,restoration,historyIsolation,focusContract:'Adopted single and outer stack use native grid-owner focus and Enter. Expanded preview buttons use native toolbar ArrowRight/ArrowLeft and Enter.',historyContract:'Explicit single/stack fixture commands create one legitimate manual value version each. UI preview/focus actions create none; every prior version and original remains immutable.'};save()
      const state=locator=>locator.evaluate(element=>{const style=getComputedStyle(element),r=element.getBoundingClientRect();return{label:element.getAttribute('aria-label'),role:element.getAttribute('role'),cellId:element.getAttribute('data-grid-address'),background:style.backgroundColor,backgroundImage:style.backgroundImage,color:style.color,hover:element.matches(':hover'),active:element.matches(':active'),focused:element===document.activeElement,focusVisible:element.matches(':focus-visible'),width:r.width,height:r.height}})
      const pointerStates=async(button,label)=>{
        await button.scrollIntoViewIfNeeded();await page.mouse.move(24,24);await delay(120);const states={default:await state(button)}
        const hit=await button.evaluate(element=>{const r=element.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;return{x,y,clear:element.contains(document.elementFromPoint(x,y))}})
        assert.equal(hit.clear,true,label+' native state target covered');await page.mouse.move(hit.x,hit.y);await delay(120);states.hover=await state(button);assert.equal(states.hover.hover,true)
        await page.mouse.down();try{states.pressed=await state(button);assert.equal(states.pressed.active,true)}finally{await page.mouse.move(24,24);await page.mouse.up()}
        return states
      }
      const transparent=(sample)=>{for(const[name,value]of Object.entries(sample.states)){assert.equal(value.background,'rgba(0, 0, 0, 0)',sample.kind+' '+sample.shape+' '+name+' retains no preselected fill');assert.equal(value.backgroundImage,'none');assert(value.color&&value.color!=='rgba(0, 0, 0, 0)','visible material foreground retained')}}
      const ownerFocus=async cell=>{
        const columnIndex=Number(await cell.getAttribute('aria-colindex')),keys=['Home'];assert(Number.isInteger(columnIndex)&&columnIndex>1)
        await page.keyboard.press('Home');await wait(()=>cell.evaluate(element=>document.activeElement?.getAttribute('role')==='rowheader'&&document.activeElement.closest('[role=row]')===element.closest('[role=row]')),'native Home focuses material row owner')
        for(let index=2;index<=columnIndex;index++){await page.keyboard.press('ArrowRight');keys.push('ArrowRight');await wait(()=>cell.evaluate((element,index)=>document.activeElement?.getAttribute('aria-colindex')===String(index)&&document.activeElement.closest('[role=row]')===element.closest('[role=row]'),index),'native material grid column '+index)}
        const focused=await state(cell);assert(focused.focused&&focused.focusVisible);assert.equal(focused.role,'gridcell');assert.equal(await cell.getAttribute('aria-selected'),'true');return{via:'native-keyboard',keys,owner:focused}
      }
      try{
        for(const theme of ['light','dark']){
          await setPreferences(theme,'zh');await openBook()
          for(const kind of ['image','audio','video','motion']){
            await closeCell('close before material state fixture')
            const target=identity.targets[kind],document=await book(),original=targetCell(document,target),originalVersions=await versions(target),column=document.columns.find(column=>column.columnId===target.columnId),baselineSources=await page.evaluate(target=>window.videoTool.getStoryboardCellPreviews(target),target)
            assert(original.value.slots.length>=2,kind+' baseline must be a genuine stack')
            let expectedVersions=originalVersions
            const historyAudit={theme,kind,target,baselineVersions:originalVersions,controlledUpdates:[],uiActionChecks:[],uiActionsCreateNoVersions:'Unrun'};historyIsolation.push(historyAudit);save()
            const changeFixture=async(value,reason)=>{
              assert.deepEqual(await versions(target),expectedVersions,'UI actions before '+reason+' do not create or alter versions')
              const mutation=await setAdoptedValue(target,value);expectedVersions=mutation.versions;historyAudit.controlledUpdates.push({reason,...mutation.evidence});save()
            }
            try{
              for(const shape of ['stack','single']){
                await closeCell('close previous material state panel');await page.keyboard.press('Escape')
                const expected={...original.value,slots:shape==='single'?original.value.slots.slice(0,1):original.value.slots}
                if(JSON.stringify(targetCell(await book(),target).value)!==JSON.stringify(expected))await changeFixture(expected,'prepare '+shape+' adopted media fixture')
                const cell=page.locator('[data-grid-address='+JSON.stringify(target.cellId)+']'),button=cell.locator(shape==='stack'?'.composer-material-stack__trigger':'.composer-material-single .composer-material__preview')
                await cell.scrollIntoViewIfNeeded();await button.waitFor({state:'visible'})
                const sources=await wait(async()=>{const sources=await page.evaluate(target=>window.videoTool.getStoryboardCellPreviews(target),target);return sources.length===expected.slots.length&&sources.every(source=>source.source.availability==='available')?sources:undefined},kind+' '+shape+' formal original receipt')
                const actualKind=kind==='motion'?'video':kind;assert(sources.every(source=>source.source.mediaKind===actualKind));assert.deepEqual(sources.map(source=>[source.slotId,source.versionId]),baselineSources.slice(0,expected.slots.length).map(source=>[source.slotId,source.versionId]))
                const decoded=await wait(()=>button.evaluate((element,kind)=>{const media=[...element.querySelectorAll('img,video')];if(kind==='audio')return element.querySelector('svg')?{kind,icon:true}:undefined;if(!media.length||media.some(item=>item instanceof HTMLImageElement?!item.complete||!item.naturalWidth:item.readyState<2||!item.videoWidth))return undefined;return{kind,media:media.map(item=>({tag:item.tagName,fit:getComputedStyle(item).objectFit,intrinsic:item instanceof HTMLImageElement?[item.naturalWidth,item.naturalHeight]:[item.videoWidth,item.videoHeight],source:item.currentSrc||item.getAttribute('src')}))}},actualKind),kind+' '+shape+' actual body thumbnail')
                if(decoded.media)assert(decoded.media.every(media=>media.fit==='contain'),'original aspect ratio uses contain '+kind+' '+shape)
                const sample={theme,kind,shape,cellId:target.cellId,sources,decoded,states:await pointerStates(button,kind+' '+shape)};samples.push(sample);save()
                sample.keyboardFocus=await ownerFocus(cell);sample.states.focus=await state(button);sample.focusMeaning='Material appearance while its native grid owner has keyboard focus';transparent(sample);await capture('M01-'+theme+'-'+kind+'-'+shape+'-owner-focus')
                await page.keyboard.press('Enter');await panel().waitFor({state:'visible'});assert.equal(await panel().locator(':scope > header strong').innerText(),column.title);assert.equal(await cell.getAttribute('aria-selected'),'true');sample.keyboardGeneration={keys:[...sample.keyboardFocus.keys,'Enter'],columnTitle:column.title,cellId:target.cellId};save()
                await closeCell('close material keyboard generation panel')
                if(shape==='stack'){
                  await click(button,'expand '+kind+' material stack for independent native controls');const popover=page.locator('.composer-material-popover');await popover.waitFor({state:'visible'});const preview=popover.locator('.composer-material__preview').first()
                  const expanded={theme,kind,shape:'expanded-preview',cellId:target.cellId,states:await pointerStates(preview,kind+' expanded original preview')};samples.push(expanded);save()
                  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowLeft');expanded.states.focus=await state(preview);expanded.keyboardFocus={via:'native-keyboard',keys:['ArrowRight','ArrowLeft'],owner:expanded.states.focus};assert(expanded.states.focus.focused&&expanded.states.focus.focusVisible,kind+' expanded preview must receive actual native keyboard focus');transparent(expanded)
                  await page.keyboard.press('Enter');const modal=page.locator('.storyboard-reference-preview');await modal.waitFor({state:'visible'});assert.equal(await modal.locator('h3').innerText(),sources[0].source.name)
                  const originalMedia=modal.locator(actualKind==='image'?'img':actualKind);assert.equal(await originalMedia.getAttribute('src'),sources[0].source.previewUrl)
                  if(actualKind==='image')assert.equal(await wait(()=>originalMedia.evaluate(element=>element.complete&&element.naturalWidth>0),'expanded image original decoded'),true)
                  else expanded.nativePlayback=await nativeMediaPlayback(originalMedia,'expanded '+theme+' '+kind+' original')
                  expanded.originalPreview={via:'native-keyboard Enter',slotId:sources[0].slotId,versionId:sources[0].versionId,contentId:sources[0].source.contentId,kind:actualKind,decoded:true};await capture('M01-'+theme+'-'+kind+'-expanded-native-original')
                  await click(modal.getByRole('button',{name:/^(关闭|Close)$/u}),'close '+kind+' original');await modal.waitFor({state:'detached'});await page.keyboard.press('Escape');await closeCell('close expanded material generation panel');save()
                }
                assert.deepEqual(targetCell(await book(),target).draft,original.draft,kind+' '+shape+' preserves draft/model/parameters/references');assert.deepEqual(await versions(target),expectedVersions,kind+' '+shape+' UI actions do not create or alter history')
                historyAudit.uiActionChecks.push({shape,status:'Passed',historyUnchanged:true,draftPreserved:true});if(historyAudit.uiActionChecks.length===2)historyAudit.uiActionsCreateNoVersions='Passed';save()
              }
            }finally{
              await page.keyboard.press('Escape');await closeCell('close before restoring material shape')
              if(JSON.stringify(targetCell(await book(),target).value)!==JSON.stringify(original.value))await changeFixture(original.value,'restore exact original adopted value')
              const restored=targetCell(await book(),target),sources=await page.evaluate(target=>window.videoTool.getStoryboardCellPreviews(target),target)
              const finalVersions=await versions(target),priorIds=new Set(originalVersions.map(version=>version.versionId))
              assert.deepEqual(restored.value,original.value);assert.deepEqual(restored.draft,original.draft);assert.deepEqual(finalVersions,expectedVersions);assert.deepEqual(finalVersions.filter(version=>priorIds.has(version.versionId)),originalVersions);assert.deepEqual(finalVersions.filter(version=>version.mediaSource),originalVersions.filter(version=>version.mediaSource));assert.deepEqual(sources,baselineSources)
              assert.equal(finalVersions.length,originalVersions.length+historyAudit.controlledUpdates.length);assert.deepEqual(finalVersions.filter(version=>!priorIds.has(version.versionId)).map(version=>version.versionId).sort(),historyAudit.controlledUpdates.map(update=>update.createdVersion.versionId).sort())
              historyAudit.finalVersionCount=finalVersions.length;historyAudit.originalVersionsPreserved=true;restoration.push({theme,kind,adoptedValueRestored:true,draftPreserved:true,immutableHistoryPreserved:true,originalReceiptsPreserved:true,controlledManualVersionIds:historyAudit.controlledUpdates.map(update=>update.createdVersion.versionId)});save()
            }
          }
        }
      }finally{await page.keyboard.press('Escape');await closeCell('close material state verification');await setPreferences(preferences.appearanceTheme,preferences.interfaceLanguage)}
      assert.equal(samples.length,24);assert.equal(restoration.length,8);return report.materialStateMatrix
    })
    await check('N04-native-reference-import-Main-kind-rejection-and-actual-timeout',async()=>{
      await openBook();const target=identity.targets.image;await openCell(target)
      const before=targetCell(await book(),target),historyBefore=await versions(target),sourcesBefore=await page.evaluate(target=>window.videoTool.getStoryboardCellPreviews(target),target),wavHash=hash(media.audio[0])
      const result={boundary:'Three explicit native Add reference → Local image operations on the same original cell; only each OS picker result supplies a valid WAV. Production Main rejects the media kind. Two independent cards naturally expire after their own actual 3000ms display; the third verifies header reachability and intentional local-owner closure. This does not test the operating-system file window.',inputWavSha256:wavHash,target,actualGenerationRequestsBefore:session.requests.length,feedbackEvents:[],chooserEvents:[]};report.importErrorAcceptance=result;save()
      const card=page.locator('.notification-card[data-notification-kind=error]').filter({hasText:'storyboard_cell_type_mismatch'})
      const startNotificationObservation=async label=>page.evaluate(label=>{
        window.__historyImportNotificationProbe?.observer.disconnect()
        const owner=document.querySelector('.storyboard-cell-composer'),audit={label,mountedAt:null,removedAt:null,message:null,events:[]};window.__historyImportNotificationAudit=audit
        const snapshot=()=>{const current=[...document.querySelectorAll('.notification-card[data-notification-kind=error]')].find(element=>element.textContent.includes('storyboard_cell_type_mismatch')),host=current?.closest('[data-notification-host]'),r=current?.getBoundingClientRect(),style=current?getComputedStyle(current):null;return{at:performance.now(),cardInDom:!!current,cardVisible:!!(current&&r.width&&r.height&&style.visibility!=='hidden'&&style.display!=='none'&&host?.matches(':popover-open')),hostInDom:!!host,hostPopoverOpen:host?.matches(':popover-open')??false,hostSource:host?.getAttribute('data-notification-source')??null,ownerConnected:owner?.isConnected??false,composerInDom:!!document.querySelector('.storyboard-cell-composer'),exportMenuInDom:!!document.querySelector('.storyboard-menu'),modalRoots:[...document.querySelectorAll('[aria-modal=true],dialog[open]')].filter(element=>element.getClientRects().length).map(element=>({tag:element.tagName,className:element.className,owner:element.getAttribute('data-notification-owner-id'),inert:!!element.closest('[inert]')}))}}
        let previous='';const observe=()=>{const state=snapshot(),identity=JSON.stringify({...state,at:0});if(identity!==previous){audit.events.push(state);previous=identity}if(state.cardVisible&&audit.mountedAt===null){audit.mountedAt=state.at;audit.message=[...document.querySelectorAll('.notification-card')].find(element=>element.textContent.includes('storyboard_cell_type_mismatch'))?.textContent}if(!state.cardInDom&&audit.mountedAt!==null&&audit.removedAt===null)audit.removedAt=state.at}
        const observer=new MutationObserver(observe);observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['class','style','hidden','inert','aria-hidden','data-modal-top']});window.__historyImportNotificationProbe={observer,snapshot};observe()
      },label)
      const notificationSnapshot=()=>page.evaluate(()=>window.__historyImportNotificationProbe.snapshot())
      const finishNotificationObservation=async()=>page.evaluate(()=>{window.__historyImportNotificationProbe.observer.disconnect();return structuredClone(window.__historyImportNotificationAudit)})
      const triggerImportFailure=async label=>{
        await startNotificationObservation(label);await chooser([media.audio[0]]);await click(panel().getByRole('button',{name:/^(添加参考|Add reference)$/u}),label+' open actual draft reference importer');await click(page.locator('.action-menu-popover').getByRole('menuitem',{name:/^(本地图片|Local image)$/u}),label+' choose Local image with incompatible original at picker boundary');await card.waitFor({state:'visible'})
        const picker=await app.evaluate(()=>{const tracker=globalThis.__hoodmagicHistoryChooserAudit;return{calls:tracker.calls,restored:tracker.restored}});assert.deepEqual(picker,{calls:1,restored:true});result.chooserEvents.push({label,...picker});save()
      }
      const completeActualLifetime=async label=>{
        const until2800=await page.evaluate(()=>Math.max(0,2800-(performance.now()-window.__historyImportNotificationAudit.mountedAt)));await delay(until2800);assert.equal(await card.isVisible(),true,label+' remains visible at 2800ms after actual display')
        await card.waitFor({state:'detached',timeout:2500});const timing=await finishNotificationObservation();timing.visibleDurationMs=timing.removedAt-timing.mountedAt;assert(timing.visibleDurationMs>=2950&&timing.visibleDurationMs<=3500,label+' expires near 3000ms: '+JSON.stringify(timing));assert(timing.events.every(event=>event.ownerConnected&&event.modalRoots.length===0),'natural lifetime must not count an owner close or modal-hidden interval');result.feedbackEvents.push({label,termination:'natural-3000ms-timeout',timing});save();return timing
      }
      try{
        await triggerImportFailure('first-explicit-failure')
        result.appearance=await card.evaluate(element=>{const style=getComputedStyle(element),sample=document.createElement('i');sample.style.color='var(--status-danger)';element.append(sample);const expected=getComputedStyle(sample).color;sample.remove();return{message:element.textContent,role:element.getAttribute('role'),kind:element.getAttribute('data-notification-kind'),color:style.color,expectedColor:expected,closeButton:!!element.querySelector('.notification-dismiss')}})
        assert.equal(result.appearance.role,'alert');assert.equal(result.appearance.kind,'error');assert.equal(result.appearance.color,result.appearance.expectedColor);assert.equal(result.appearance.closeButton,true);assert(!result.appearance.message.includes(session.temporary)&&!result.appearance.message.includes(session.profile),'safe error does not expose local paths')
        await capture('N04-formal-Main-incompatible-reference-error');result.timing=await completeActualLifetime('first-explicit-failure')
        await triggerImportFailure('second-same-cell-same-message-explicit-failure');assert.equal(await card.getAttribute('role'),'alert','same message from a new operation has a new announcement event');await capture('N04-same-cell-second-explicit-error');result.repeatedExplicitFailure={target,message:await card.textContent(),timing:await completeActualLifetime('second-same-cell-same-message-explicit-failure')};assert.equal(result.repeatedExplicitFailure.message,result.appearance.message)
        await triggerImportFailure('third-explicit-failure-header-owner-check');result.headerInteraction={before:await notificationSnapshot()}
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
        result.headerClearance=await card.evaluate(element=>{const box=node=>{const r=node.getBoundingClientRect();return{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}},bars=[...document.querySelectorAll('.storyboard-header,.storyboard-toolbar')].filter(node=>node.getClientRects().length&&getComputedStyle(node).visibility!=='hidden'),controls=['.storyboard-filter','.storyboard-export-button'].map(selector=>{const node=document.querySelector(selector);if(!node)throw Error('Missing production header control: '+selector);const bounds=box(node),x=bounds.left+bounds.width/2,y=bounds.top+bounds.height/2;return{selector,bounds,hit:node.contains(document.elementFromPoint(x,y)),inert:!!node.closest('[inert]'),disabled:!!node.disabled}});return{notification:box(element),bars:bars.map(box),safeBottom:Math.max(...bars.map(node=>node.getBoundingClientRect().bottom)),controls}})
        assert(result.headerClearance.bars.length>0);assert(result.headerClearance.notification.top>=result.headerClearance.safeBottom+11.5,'actual Main error must stay at least 12px below visible Storyboard bars: '+JSON.stringify(result.headerClearance))
        for(const control of result.headerClearance.controls){assert.equal(control.hit,true,'actual notification covers header '+control.selector);assert.equal(control.inert,false);assert.equal(control.disabled,false)}
        await capture('N04-third-explicit-error-header-clearance')
        const filter=page.locator('.storyboard-filter'),exportButton=page.locator('.storyboard-export-button')
        await click(filter,'focus actual shot search while Main error is visible');assert.equal(await filter.evaluate(element=>document.activeElement===element),true);await panel().waitFor({state:'detached'});await card.waitFor({state:'detached'});result.headerInteraction.afterSearch=await notificationSnapshot();assert.equal(result.headerInteraction.afterSearch.ownerConnected,false);assert.equal(result.headerInteraction.afterSearch.hostInDom,false);assert.equal(result.headerInteraction.afterSearch.cardInDom,false);assert.equal(result.headerInteraction.afterSearch.modalRoots.length,0)
        await click(exportButton,'open actual export menu after search closes local cell owner');await page.locator('.storyboard-menu').waitFor({state:'visible'});assert.equal(await exportButton.getAttribute('aria-expanded'),'true');result.headerInteraction.menuOpen=await notificationSnapshot();await capture('N04-native-export-after-local-owner-close');await page.keyboard.press('Escape');await page.locator('.storyboard-menu').waitFor({state:'detached'});result.headerInteraction.afterEscape=await notificationSnapshot();assert.equal(result.headerInteraction.afterEscape.ownerConnected,false);assert.equal(result.headerInteraction.afterEscape.cardInDom,false)
        result.headerClearance.nativeSearchFocused=true;result.headerClearance.nativeExportOpenedAndClosed=true;result.headerInteraction.termination='Native search pointerdown is outside the production cell PopoverSurface: owner/host/card unmount together. It is not a timeout or modal hide and does not restore after the independent export menu closes.';result.feedbackEvents.push({label:'third-explicit-failure-header-owner-check',termination:'local-owner-unmounted-by-explicit-header-action',timing:await finishNotificationObservation()});save()
        const after=targetCell(await book(),target);assert.deepEqual(after.value,before.value);assert.deepEqual(after.draft,before.draft);assert.deepEqual(await versions(target),historyBefore);assert.deepEqual(await page.evaluate(target=>window.videoTool.getStoryboardCellPreviews(target),target),sourcesBefore);assert.equal(hash(media.audio[0]),wavHash);assert.equal(session.requests.length,0)
        result.preserved={adoptedValue:true,draftAndReferences:true,immutableHistory:true,registeredOriginalReceipts:true,inputWavHash:true};result.chooser={calls:result.chooserEvents.reduce((sum,event)=>sum+event.calls,0),restored:result.chooserEvents.every(event=>event.restored)};assert.deepEqual(result.chooser,{calls:3,restored:true});save();return result
      }finally{
        result.currentFeedbackOnCleanup=await page.evaluate(()=>window.__historyImportNotificationProbe?{snapshot:window.__historyImportNotificationProbe.snapshot(),audit:structuredClone(window.__historyImportNotificationAudit)}:null).catch(error=>({readError:String(error)}));save()
        await page.evaluate(()=>{window.__historyImportNotificationProbe?.observer.disconnect();delete window.__historyImportNotificationProbe}).catch(()=>{})
        result.cleanup=await app.evaluate(({dialog})=>{const tracker=globalThis.__hoodmagicHistoryChooserAudit;if(tracker&&!tracker.restored){dialog.showOpenDialog=tracker.original;tracker.restored=true}return{pickerRestored:tracker?.restored===true,calls:tracker?.calls}});save();await closeCell('close formal import error verification')
      }
    })
    await check('X01-native-theme-language-and-App-zoom',async()=>{
      const original=await page.evaluate(()=>window.videoTool.getSettings()),results=[]
      for(const theme of ['light','dark'])for(const language of ['zh','en']){
        await setPreferences(theme,language);await openBook()
        await page.mouse.move(10,10);const colors=await pairedColors(page.locator('.storyboard-export-button'),theme)
        await openCell(identity.targets.image);await history()
        for(const zoom of [1,1.25]){
          await app.evaluate(({BrowserWindow},zoom)=>BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()).webContents.setZoomFactor(zoom),zoom);await delay(250)
          const bounds=await panel().evaluate(element=>{const outer=element.closest('.storyboard-cell-popover'),r=outer.getBoundingClientRect();return{left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height,viewport:{width:innerWidth,height:innerHeight},cards:element.querySelectorAll('[data-generation-version-card=image]').length}})
          assert(bounds.left>=-.5&&bounds.top>=-.5&&bounds.right<=bounds.viewport.width+.5&&bounds.bottom<=bounds.viewport.height+.5,'history within actual viewport '+JSON.stringify({theme,language,zoom,bounds}));assert.equal(bounds.cards,7)
          await capture('X01-'+theme+'-'+language+'-zoom-'+zoom);results.push({theme,language,appZoom:zoom,systemDpi:'Unrun',bounds,colors})
        }
        await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().find(w=>!w.isDestroyed()).webContents.setZoomFactor(1));await delay(100)
      }
      await setPreferences(original.appearanceTheme,original.interfaceLanguage);return results
    })
    await check('U02-actual-native-document-save-and-paired-primary-foreground',async()=>{
      const original=await page.evaluate(()=>window.videoTool.getSettings()),results=[]
      for(const theme of ['light','dark']){
        await setPreferences(theme,'zh')
        await page.evaluate(itemId=>window.videoTool.setActiveWorkspaceItem(itemId),identity.canvas.itemId);await page.reload();await page.locator('.nav-list').waitFor()
        await click(page.locator('.nav-list').getByRole('button',{name:/^(工作台|Workspace)$/u}),'open actual Canvas workspace')
        const node=page.locator('.react-flow__node[data-id='+JSON.stringify(identity.canvas.nodeId)+']')
        await node.waitFor();await click(page.getByRole('button',{name:'Fit View',exact:true}),'fit actual Canvas')
        await click(node.locator('.workflow-generator-preview'),'open exact native text document',true)
        const dialog=page.locator('dialog[open].workflow-text-document-dialog'),editor=dialog.locator('textarea'),saveButton=dialog.getByRole('button',{name:/^(保存并关闭|Save and close)$/u})
        await editor.waitFor();assert.equal(await dialog.evaluate(element=>element.matches(':modal')),true)
        await click(editor,'focus actual document');await page.keyboard.press('Control+A');const body='实际保存 '+theme+' 1029';await page.keyboard.insertText(body)
        await page.mouse.move(10,10);await delay(200);const colors=await pairedColors(saveButton,theme)
        await capture('U02-'+theme+'-actual-save-and-close');await click(saveButton,'native Save and close '+theme);await dialog.waitFor({state:'detached'})
        const persisted=await wait(async()=>{const graph=await page.evaluate(itemId=>window.videoTool.getWorkflowForCanvasItem(itemId),identity.canvas.itemId),node=graph.nodes.find(node=>node.id===identity.canvas.nodeId);return node.data.documentText===body?node:undefined},'body saved to original node')
        assert.equal(persisted.data.generationPrompt,'Preserved generation prompt');results.push({theme,colors,savedBody:body,promptPreserved:true})
      }
      await setPreferences(original.appearanceTheme,original.interfaceLanguage);return results
    })
    await check('H03-cold-restart-preserves-exact-drafts-history-originals-and-adoption',async()=>{
      beforeRestart=await readback();await close();await launch();await openBook();const after=await readback();assert.deepEqual(after,beforeRestart)
      await openCell(identity.targets.image);await history();assert.equal(await panel().locator('.storyboard-version[data-generation-version-card=image]').count(),7)
      await capture('cold-restart-seven-originals-adoption');return{launches:report.launches,fullDocumentAndHistoriesEqual:true}
    })
    assert.equal(session.requests.length,0);report.status='Passed'
  } catch(error) { report.status='Failed';report.error=String(error.stack||error);if(page){await capture('failure').catch(()=>{});await page.locator('body').innerText().then(text=>fs.writeFileSync(path.join(output,'failure-dom.txt'),text)).catch(()=>{})} }
  finally { await close().catch(error=>{report.cleanupError=String(error)});await session.close();report.requests=session.requests;report.generationRequests=session.requests.filter(r=>r.method==='POST').length;
    if(packageIdentity){report.packageAfterSha256=hash(asar);if(report.packageAfterSha256!==packageIdentity.asarSha256){report.status='Failed';report.integrityError='Package changed during audit'}}
    if(session.requests.length){report.status='Failed';report.integrityError='Unexpected generation requests'}report.finishedAt=new Date().toISOString();save() }
  return{status:report.status,report:reportFile,output,checks:report.checks.map(({id,status})=>({id,status})),generationRequests:report.generationRequests,error:report.error||report.integrityError}
}

module.exports={runGenerationInteractionHistoryAppAcceptance}
if(require.main===module){const playwright=process.env.HOODMAGIC_PLAYWRIGHT_MODULE||'playwright';runGenerationInteractionHistoryAppAcceptance(require(playwright)._electron,{packaged:process.argv.includes('--packaged'),expectedAsarSha256:process.argv.find(v=>v.startsWith('--expected-asar='))?.slice('--expected-asar='.length)}).then(result=>{process.stdout.write(JSON.stringify(result,null,2)+'\n');if(result.status!=='Passed')process.exitCode=1},error=>{process.stderr.write(String(error.stack||error)+'\n');process.exitCode=1})}
