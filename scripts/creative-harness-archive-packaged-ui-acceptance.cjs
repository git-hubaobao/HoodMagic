'use strict'

const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { randomUUID, createHash } = require('node:crypto')
const { createRequire } = require('node:module')
const { createCreativeHarnessPackagedSession } = require('./creative-harness-packaged-ui-acceptance.cjs')
const { captureNativeWindow } = require('./creative-harness-native-window-capture.cjs')
const root = path.resolve(__dirname, '..')
const appRequire = createRequire(path.join(root, 'apps/video-tool/package.json'))
const yauzl = appRequire('yauzl')
const wait = async (read, label) => { const end=Date.now()+90000;while(Date.now()<end){const value=await read();if(value)return value;await new Promise(resolve=>setTimeout(resolve,100))}throw Error('Timeout: '+label) }
const zipJson = file => new Promise((resolve,reject)=>yauzl.open(file,{lazyEntries:true},(error,zip)=>{if(error)return reject(error);const values={};zip.on('error',reject);zip.on('end',()=>resolve(values));zip.on('entry',entry=>{if(!entry.fileName.endsWith('.json'))return zip.readEntry();zip.openReadStream(entry,(error,stream)=>{if(error)return reject(error);const chunks=[];stream.on('data',chunk=>chunks.push(chunk));stream.on('error',reject);stream.on('end',()=>{try{values[entry.fileName]=JSON.parse(Buffer.concat(chunks).toString('utf8'));zip.readEntry()}catch(error){reject(error)}})})});zip.readEntry()}))
const strings = function*(value){if(typeof value==='string')yield value;else if(Array.isArray(value))for(const item of value)yield*strings(item);else if(value&&typeof value==='object')for(const [key,item]of Object.entries(value)){assert(!/^(?:apiKey|authorization|credentialValues|runtimeExecutable|token)$/iu.test(key),'credential field: '+key);yield*strings(item)}}
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const managedOriginalId = value => {
  if (typeof value !== 'string') return undefined
  const match = /^(?:hoodmagic-workbench:\/\/content\/|hoodmagic-(?:image|media):\/\/workbench\/)([a-f0-9]{64}\.[a-z0-9]{1,12})$/u.exec(value)
  return match?.[1]
}

function describeArchiveLibrary(payload) {
  assert(payload.library, 'The actual UI export must contain the native library closure.')
  const library = payload.library
  for (const key of ['entries', 'folders', 'placements']) assert(Array.isArray(library[key]), 'Missing native library collection: ' + key)
  assert(library.entries.length && library.placements.length, 'The mixed project must export actual library originals and placements.')
  const originals = new Map(payload.originals.map(original => [original.contentId, original]))
  for (const entry of library.entries) assert(originals.has(entry.contentId), 'Library original outside the declared blob closure: ' + entry.id)
  const permissions = payload.links.filter(link => ['library_entry', 'library_folder'].includes(link.value.objectKind)).map(link => ({ sourceLinkId: link.id, objectKind: link.value.objectKind, objectId: link.value.objectId, relation: link.value.relation, access: link.value.access }))
  for (const link of permissions) assert((link.objectKind === 'library_entry' ? library.entries : library.folders).some(item => item.id === link.objectId), 'Library link target must be a captured native entity: ' + link.objectId)
  assert(!/"(?:connectionId|cloudObject|bucket|publicUrl|filePath|relativePath|apiKey|token)"\s*:/u.test(JSON.stringify(library)), 'Library closure must omit cloud bindings, credentials and locators.')
  return { library, permissions, originals: library.entries.map(entry => originals.get(entry.contentId)), coverage: { entries: library.entries.length, folders: library.folders.length, placements: library.placements.length, ownedWrite: permissions.filter(link => link.relation === 'owned' && link.access === 'write').length, referenceRead: permissions.filter(link => link.relation === 'reference' && link.access === 'read').length } }
}

/** Pure assertions over public Main reads. Provenance provides the mapping only;
 * every mapped target is checked against the actual native catalog and bytes. */
function verifyImportedLibraryClosure(expected, snapshot, native, originalProofs) {
  const { library, permissions } = expected
  const provenance = snapshot.documents.find(document => document.value.documentKind === 'imported_library_provenance' && JSON.stringify(document.value.source) === JSON.stringify(library))?.value
  assert(provenance && provenance.foreignHistory === true && provenance.executable === false, 'The imported library must retain explicit read-only source provenance.')
  const folders = new Map(native.folders.map(folder => [folder.id, folder])), rows = new Map(native.items.map(row => [row.placement.id, row])), hashes = new Map(originalProofs.map(original => [original.contentId, original]))
  const mappedFolders = [], mappedPlacements = [], mappedPermissions = []
  for (const source of library.folders) {
    const id = provenance.folderIdentities[source.id], actual = folders.get(id)
    assert(actual, 'Mapped library folder is absent from the native catalog: ' + source.id); assert.notEqual(id, source.id); assert.equal(actual.scope.kind, 'local')
    assert.equal(actual.parentId, source.parentId === null ? null : provenance.folderIdentities[source.parentId], 'Native folder hierarchy must retain the source parent edge.')
    assert(actual.name === source.name || source.parentId === null && actual.name.startsWith(source.name.slice(0, 195) + ' (import-'), 'A native folder title changed without an import collision suffix.')
    mappedFolders.push({ sourceId: source.id, id, name: actual.name, parentId: actual.parentId, position: actual.position, origin: source.origin, revision: actual.revision })
  }
  for (const source of library.placements) {
    const mapping = provenance.placementIdentities[source.id], actual = rows.get(mapping?.placementId), entry = library.entries.find(entry => entry.id === source.entryId)
    assert(actual && entry, 'Mapped library placement/entry is absent from the actual native catalog: ' + source.id)
    assert.notEqual(actual.entry.id, entry.id); assert.notEqual(actual.placement.id, source.id); assert.equal(actual.entry.id, mapping.entryId); assert.equal(actual.placement.entryId, mapping.entryId); assert.equal(actual.placement.scope.kind, 'local')
    assert.equal(actual.placement.folderId, source.folderId === null ? null : provenance.folderIdentities[source.folderId]); assert.equal(!!actual.placement.deletedAt, !!source.deletedAt)
    assert.equal(actual.entry.title, entry.title); assert.equal(actual.entry.contentKind, entry.contentKind); assert.equal(actual.entry.availability, 'available')
    assert.deepEqual([...(actual.entry.categories ?? [])].sort(), [...entry.categories].sort())
    assert.equal(managedOriginalId(actual.entry.previewUrl), entry.contentId, 'The native entry must retain this exact managed original.')
    const proof = hashes.get(entry.contentId), declared = expected.originals.find(original => original.contentId === entry.contentId)
    assert(proof && declared, 'Every imported library original requires an actual public Main byte/hash read: ' + entry.contentId); assert.equal(proof.sha256, declared.sha256); assert.equal(proof.sizeBytes, declared.sizeBytes)
    mappedPlacements.push({ sourceId: source.id, sourceEntryId: entry.id, entryId: actual.entry.id, placementId: actual.placement.id, folderId: actual.placement.folderId, contentId: entry.contentId, origin: source.origin, deleted: !!actual.placement.deletedAt, entryRevision: actual.entry.revision, placementRevision: actual.placement.revision, sha256: proof.sha256, sizeBytes: proof.sizeBytes })
  }
  assert.equal(new Set(mappedPlacements.map(row => row.entryId)).size, library.placements.length, 'Each imported source placement must have its own local entry identity.')
  for (const source of library.entries) assert(mappedPlacements.some(row => row.sourceEntryId === source.id && row.entryId === provenance.entryIdentities[source.id]), 'Canonical entry mapping must resolve to a real native placement.')
  const usedLinks = new Set()
  for (const source of permissions) {
    const objectId = (source.objectKind === 'library_entry' ? provenance.entryIdentities : provenance.folderIdentities)[source.objectId]
    const actual = snapshot.links.find(link => !usedLinks.has(link.id) && link.value.objectKind === source.objectKind && link.value.objectId === objectId && link.value.relation === source.relation && link.value.access === source.access)
    assert(actual, 'Imported library link ownership/access changed: ' + source.sourceLinkId); assert.notEqual(actual.id, source.sourceLinkId); usedLinks.add(actual.id)
    mappedPermissions.push({ sourceLinkId: source.sourceLinkId, id: actual.id, objectKind: source.objectKind, sourceObjectId: source.objectId, objectId, relation: actual.value.relation, access: actual.value.access })
  }
  const permissionTargets = new Set(mappedPermissions.map(link => link.objectKind + ':' + link.objectId))
  const actualPermissions = snapshot.links.filter(link => permissionTargets.has(link.value.objectKind + ':' + link.value.objectId))
  assert.equal(actualPermissions.length, mappedPermissions.length, 'Import must not create additional authority links for an archived library target.')
  for (const parentId of new Set(library.folders.map(folder => folder.parentId))) {
    const siblings = library.folders.filter(folder => folder.parentId === parentId).sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    const positions = siblings.map(folder => folders.get(provenance.folderIdentities[folder.id]).position)
    assert(positions.every((position, index) => index === 0 || position > positions[index - 1]), 'Relative imported folder order must remain stable.')
  }
  return { entries: library.entries.length, folders: mappedFolders, placements: mappedPlacements, permissions: mappedPermissions, coverage: { ...expected.coverage, folderHierarchy: library.folders.length ? 'Passed' : 'Unrun: source project contains no folder closure', referenceRead: expected.coverage.referenceRead ? 'Passed' : 'Unrun: source project contains no reference/read library link', ownedWrite: expected.coverage.ownedWrite ? 'Passed' : 'Unrun: source project contains no owned/write library link' }, publicMainCatalogRead: true, exactOriginalHashesVerified: new Set(mappedPlacements.map(row => row.contentId)).size }
}

async function readImportedNativeLibrary(session) {
  return session.page.evaluate(async () => {
    const folders = new Map(), items = new Map(); let pages = 0
    for (const trash of [false, true]) {
      let cursor
      do { const page = await window.videoTool.listWorkbenchLibrary({ scope: { kind: 'local' }, trash, limit: 100, ...(cursor ? { cursor } : {}) }); pages++; for (const folder of page.folders) folders.set(folder.id, folder); for (const item of page.items) items.set(item.placement.id, item); cursor = page.nextCursor } while (cursor)
    }
    return { folders: [...folders.values()], items: [...items.values()], pages }
  })
}

/** Reuses and closes the sole source App, then starts the same exact package in
 * a second empty isolated profile. Choosers are deterministic test fixtures;
 * export/import mutations execute via visible controls and production Main. */
async function runCreativeHarnessArchivePackagedAcceptance(electronLauncher,s,options){
  const output=options.output??path.join(s.output,'archive');fs.mkdirSync(output,{recursive:true})
  const report={status:'Running',evidenceClass:'Packaged App / production Main archive / second empty profile',checks:[],sourceProfile:s.profile,package:s.report.packageIdentity}
  const save=()=>fs.writeFileSync(path.join(output,'archive-ui-report.json'),JSON.stringify(report,null,2))
  const check=async(id,run)=>{const row={id,status:'Running'};report.checks.push(row);save();try{Object.assign(row,await run());row.status='Passed'}catch(error){row.status='Failed';row.error=String(error.stack??error);throw error}finally{save()}}
  let imported, libraryExpected, originalProofs
  try{
    const before=await s.snapshot(),project=before.projects.find(p=>p.id===options.projectId);assert(project)
    const destination=path.join(output,'mixed-project.hoodcreative')
    await check('export-mixed-project-with-originals-and-no-secrets',async()=>{
      await s.page.locator('.app-navigation-rail').getByRole('button',{name:/^(创作助手|Creative Assistant)$/u,exact:true}).click()
      await s.page.waitForFunction(() => !!document.querySelector('.view-stage') && !document.querySelector('.view-stage').inert)
      const projectRow = s.page.locator('.creative-project-row').filter({hasText:project.value.title})
      await projectRow.waitFor({state:'attached'})
      if(await projectRow.getAttribute('aria-pressed')!=='true')await projectRow.click()
      await s.page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      if(!await s.page.locator('.creative-context').isVisible())await s.page.getByRole('button',{name:/^(项目上下文|Project context)$/u,exact:true}).click()
      await s.app.evaluate(({dialog},file)=>{globalThis.__creativeOriginalSaveDialog=dialog.showSaveDialog;dialog.showSaveDialog=async()=>({canceled:false,filePath:file})},destination)
      await s.page.getByRole('button',{name:/^(导出项目|Export project)$/u,exact:true}).click()
      await wait(()=>fs.existsSync(destination)&&fs.statSync(destination).size>0,'project archive written')
      await wait(async()=>!(await s.page.getByRole('button',{name:/^(导出项目|Export project)$/u,exact:true}).isDisabled()),'export receipt')
      await s.app.evaluate(({dialog})=>{dialog.showSaveDialog=globalThis.__creativeOriginalSaveDialog;delete globalThis.__creativeOriginalSaveDialog})
      const json=await zipJson(destination),payload=json['project.json'];assert(payload);assert(json['manifest.json'])
      for(const text of strings(payload))assert(!/^[a-z]:[\\/]|^file:\/\//iu.test(text),'absolute path leaked')
      assert(payload.tasks.some(task=>task.kind==='canvas'));assert(payload.tasks.some(task=>task.kind==='chat'));assert(payload.animations.length);assert(payload.storyboards.books.length);assert(payload.originals.length)
      libraryExpected=describeArchiveLibrary(payload)
      report.payload={tasks:payload.tasks.length,animations:payload.animations.length,storyboards:payload.storyboards.books.length,originals:payload.originals.length,sourceIds:payload.tasks.map(task=>task.workspaceItemId),sourceBookIds:payload.storyboards.books.map(book=>book.document?.book?.bookId??book.book?.bookId??book.bookId),originalIdentities:payload.originals.map(original=>({contentId:original.contentId,sha256:original.sha256,sizeBytes:original.sizeBytes,mimeType:original.mimeType})),library:libraryExpected.library,libraryPermissions:libraryExpected.permissions,libraryCoverage:libraryExpected.coverage}
      assert(report.payload.sourceBookIds.every(id=>typeof id==='string'&&id),'Exported formal book identities must use the actual document.book shape.')
      report.archive=destination;return report.payload
    })
    const requestCount=await s.modelRequestCount();await s.close()
    const profile=path.join(s.temporary,'imported-empty-profile')
    imported=await createCreativeHarnessPackagedSession(electronLauncher,{temporary:s.temporary,profile,output:path.join(output,'imported-app'),env:s.env})
    report.importedProfile=profile
    await check('import-empty-profile-remaps-identities-without-executing',async()=>{
      assert.equal((await imported.snapshot()).projects.length,0)
      await imported.app.evaluate(({dialog},file)=>{globalThis.__creativeOriginalOpenDialog=dialog.showOpenDialog;dialog.showOpenDialog=async()=>({canceled:false,filePaths:[file]})},destination)
      await imported.page.getByRole('button',{name:/^(导入项目|Import project)$/u,exact:true}).first().click()
      const restored=await wait(async()=>{const state=await imported.snapshot();return state.projects.length===1&&state.events.some(event=>event.type==='project_imported'&&event.projectId===state.projects[0].id)&&state},'final project import receipt')
      await imported.app.evaluate(({dialog})=>{dialog.showOpenDialog=globalThis.__creativeOriginalOpenDialog;delete globalThis.__creativeOriginalOpenDialog})
      const parent=restored.projects[0];assert.notEqual(parent.id,project.id)
      assert.equal(restored.tasks.length,report.payload.tasks);assert(restored.tasks.every(task=>!report.payload.sourceIds.includes(task.value.workspaceItemId)))
      assert.equal(await imported.modelRequestCount(),requestCount)
      assert(restored.work.every(work=>!['running','queued'].includes(work.value.state)))
      const canvases=await imported.page.evaluate(async()=>{const state=(await window.videoTool.creative({type:'snapshot'})).snapshot;const results=[];for(const task of state.tasks.filter(task=>task.value.taskKind==='canvas'))results.push(await window.videoTool.getWorkflowForCanvasItem(task.value.workspaceItemId));return results})
      assert(canvases.some(canvas=>canvas.edges.length>0))
      const bookReferences=canvases.flatMap(canvas=>canvas.nodes.map(node=>node.data?.bookId??node.data?.storyboardInput?.source?.bookId).filter(Boolean))
      assert(bookReferences.length>=6,'Shared formal book references must remain readable')
      assert(bookReferences.every(id=>!report.payload.sourceBookIds.includes(id)))
      const books=await imported.page.evaluate(async ids=>{const result=[];for(const id of new Set(ids))result.push(await window.videoTool.getStoryboardBook(id));return result},bookReferences)
      assert(books.some(book=>book.rows.filter(row=>!row.deletedAt).length===6))
      const chats=await imported.page.evaluate(async()=>{const state=(await window.videoTool.creative({type:'snapshot'})).snapshot;const results=[];for(const task of state.tasks.filter(task=>task.value.taskKind==='chat'))results.push({id:task.value.workspaceItemId,text:await window.videoTool.listChatTextMessages({workspaceItemId:task.value.workspaceItemId,limit:100}),media:(await window.videoTool.creative({type:'listImportedChatHistory',workspaceItemId:task.value.workspaceItemId})).result});return results})
      assert(chats.some(chat=>chat.text.items.length));assert(chats.some(chat=>chat.media.some(entry=>entry.outputs.some(output=>output.availability==='available'))))
      const animations=await imported.page.evaluate(()=>window.videoTool.animation.list());assert(animations.length)
      const animation=await imported.page.evaluate(id=>window.videoTool.animation.get(id),animations[0].id);assert.equal(typeof animation.content.source,'string');assert(animation.content.source.trim())
      const originals=await imported.app.evaluate(async ({net},identities)=>{const result=[];for(const original of identities){if(!/\.(?:png|jpe?g|webp|gif|mp4|webm|mp3|wav|flac|ogg|m4a|aac)$/iu.test(original.contentId))continue;const response=await net.fetch('hoodmagic-workbench://content/'+original.contentId);if(!response.ok)throw Error('Imported original unavailable: '+original.contentId+' '+response.status);const bytes=await response.arrayBuffer(),hash=await crypto.subtle.digest('SHA-256',bytes);result.push({contentId:original.contentId,sizeBytes:bytes.byteLength,sha256:[...new Uint8Array(hash)].map(value=>value.toString(16).padStart(2,'0')).join('')})}return result},report.payload.originalIdentities)
      assert(originals.length);for(const original of originals){const expected=report.payload.originalIdentities.find(item=>item.contentId===original.contentId);assert.equal(original.sha256,expected.sha256);assert.equal(original.sizeBytes,expected.sizeBytes)}
      originalProofs=originals
      await imported.capture('imported-project-and-tree')
      report.importedProjectId=parent.id
      return {projectId:parent.id,canvasIds:canvases.map(canvas=>canvas.id),chatIds:chats.map(chat=>chat.id),animationId:animation.id,bookReferences,bookIds:books.map(book=>book.book.bookId),originals,modelRequestsBefore:requestCount,modelRequestsAfter:await imported.modelRequestCount()}
    })
    await check('imported-native-library-entities-original-hashes-and-access',async()=>{
      const state=await imported.snapshot(),native=await readImportedNativeLibrary(imported),provenance=state.documents.find(document=>document.value.documentKind==='imported_library_provenance'&&JSON.stringify(document.value.source)===JSON.stringify(libraryExpected.library))?.value
      assert(provenance,'Imported native library provenance must exist before selecting an original.')
      const selections=[]
      for(const source of libraryExpected.library.placements){
        const identity=provenance.placementIdentities[source.id],actual=native.items.find(item=>item.placement.id===identity?.placementId),entry=libraryExpected.library.entries.find(entry=>entry.id===source.entryId)
        assert(actual&&entry,'Every source library placement must resolve in the native Main catalog.')
        if(actual.placement.deletedAt)continue
        const preview=await imported.page.evaluate(({entryId,placementId})=>window.videoTool.previewWorkbenchLibrary(entryId,placementId),identity)
        assert.equal(preview.entry.id,actual.entry.id);assert.equal(preview.kind,entry.contentKind)
        if(entry.contentKind==='text'){
          assert.equal(typeof preview.text,'string','Native text original must be readable through the public preview API.')
          const bytes=Buffer.from(preview.text,'utf8'),proof={contentId:entry.contentId,sha256:digest(bytes),sizeBytes:bytes.length,via:'public Main previewWorkbenchLibrary text'}
          const existing=originalProofs.find(original=>original.contentId===entry.contentId);if(existing)assert.deepEqual({sha256:proof.sha256,sizeBytes:proof.sizeBytes},{sha256:existing.sha256,sizeBytes:existing.sizeBytes});else originalProofs.push(proof)
        }else if(['image','video','audio'].includes(entry.contentKind))assert.equal(managedOriginalId(preview.mediaUrl),entry.contentId,'The exact native selection must preview this original, not a thumbnail or unrelated blob.')
        selections.push({sourcePlacementId:source.id,entryId:actual.entry.id,placementId:actual.placement.id,contentKind:entry.contentKind,originalPreviewVerified:true})
      }
      const result=verifyImportedLibraryClosure(libraryExpected,state,native,originalProofs)
      assert.equal(await imported.modelRequestCount(),requestCount,'Read-only library validation must not submit a model request.')
      report.libraryClosure={...result,nativeCatalogPages:native.pages,selections,modelRequestsUnchanged:true}
      return report.libraryClosure
    })
    if(options.prepareModels)await check('explicit-model-selection-and-new-native-agent-task',async()=>{
      const configuration=await options.prepareModels(imported),modelId=configuration.models.text
      await imported.page.reload();await imported.page.getByTestId('creative-assistant').waitFor()
      const row=imported.page.locator('.creative-project-row').first();if(await row.getAttribute('aria-pressed')!=='true')await row.click()
      await imported.page.waitForFunction(()=>!document.querySelector('.view-stage')?.inert)
      const sessionCount=(await imported.snapshot()).sessions.filter(item=>item.value.role==='primary').length
      await imported.page.getByRole('button',{name:/^(新会话|New chat)$/u,exact:true}).click()
      await wait(async()=>(await imported.snapshot()).sessions.filter(item=>item.value.role==='primary').length===sessionCount+1,'explicit new primary conversation')
      await imported.page.getByRole('button',{name:/^(Agent 模型|Agent model)$/u,exact:true}).click()
      await imported.page.locator(`[role="option"][data-value="${modelId}"]`).click()
      await wait(async()=>(await imported.snapshot()).projects[0].value.modelId===modelId,'explicit model choice persisted')
      const before=await imported.snapshot(),ids=new Set(before.work.map(work=>work.id)),count=await imported.modelRequestCount()
      const marker='CREATIVE_IMPORTED_NEW_TASK '+randomUUID()+': 请并行整理新的产品文案与素材说明，保留导入作品。'
      await imported.page.getByRole('textbox',{name:/^(创作需求|Creative request)$/u,exact:true}).fill(marker)
      await imported.page.locator('.creative-composer').getByRole('button',{name:/^(发送|Send)$/u,exact:true}).click()
      const completed=await wait(async()=>{const state=await imported.snapshot(),work=state.work.filter(work=>!ids.has(work.id));if(work.some(work=>['failed','reconciliation_required'].includes(work.value.state)))throw Error('New imported project work failed');return work.length===2&&work.every(work=>work.value.state==='succeeded')&&state},'explicit new runtime task in imported project')
      assert(completed.documents.length>=before.documents.length+2);assert(await imported.modelRequestCount()>count)
      await imported.capture('imported-project-explicit-new-task')
      return {modelId,marker,newWorkIds:completed.work.filter(work=>!ids.has(work.id)).map(work=>work.id),modelRequestsBefore:count,modelRequestsAfter:await imported.modelRequestCount(),priorWorksNotResubmitted:true}
    })
    report.status='Passed';report.finishedAt=new Date().toISOString();save();return {report,session:imported}
  }catch(error){report.status='Failed';report.error=String(error.stack??error);save();throw error}
}
/** Continue a completed real UI import after a validation-only failure. The
 * caller owns the already running sole App. This never exports/imports again,
 * launches/closes App, or repeats a submission with an uncertain outcome. */
async function resumeCreativeHarnessArchivePackagedAcceptance({ s, sourceFailedReport, output, prepareModels }) {
  assert(s?.app && s?.page && typeof s.snapshot === 'function' && typeof s.modelRequestCount === 'function')
  assert.equal(typeof sourceFailedReport, 'string'); assert.equal(typeof output, 'string')
  const within = (base, target) => { const relative = path.relative(path.resolve(base), path.resolve(target)); assert(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), 'Path must stay inside ' + base) }
  within(path.join(root, 'tmp'), s.profile); within(path.join(root, 'output/creative-harness'), output)
  const sourceBytes = fs.readFileSync(sourceFailedReport), sourceReport = JSON.parse(sourceBytes)
  assert(sourceReport.checks.some(check => check.id === 'export-mixed-project-with-originals-and-no-secrets' && check.status === 'Passed'))
  assert(sourceReport.importedProfile && sourceReport.archive, 'Requires the original successful export and imported-profile evidence.')
  assert.equal(path.resolve(s.profile).toLowerCase(), path.resolve(sourceReport.importedProfile).toLowerCase())
  const reportFile = path.join(output, 'archive-resumed-ui-report.json')
  assert.notEqual(path.resolve(reportFile).toLowerCase(), path.resolve(sourceFailedReport).toLowerCase())
  fs.mkdirSync(output, { recursive: true })
  const previous = fs.existsSync(reportFile) ? JSON.parse(fs.readFileSync(reportFile, 'utf8')) : undefined
  if (previous) assert.equal(previous.sourceFailedReportSha256, digest(sourceBytes), 'A checkpoint belongs to this exact original report.')
  const report = previous ?? { checks: [], actions: [], captures: [], sourceFailedReport, sourceFailedReportSha256: digest(sourceBytes), importedProfile: s.profile, archive: sourceReport.archive, evidenceClass: 'Resumed caller-owned packaged App / actual original archive ZIP / production Main reads / explicit new UI runtime request', reexports: 0, reimports: 0, realPaidRequests: 0, visualReview: 'Unrun' }
  report.status = 'Running'; report.attempts ??= []; report.attempts.push({ startedAt: new Date().toISOString() }); delete report.error
  const save = () => fs.writeFileSync(reportFile, JSON.stringify(report, null, 2))
  const check = async (id, run) => { const row = { id, status: 'Running', startedAt: new Date().toISOString() }; report.checks.push(row); save(); try { Object.assign(row, await run()); row.status = 'Passed' } catch (error) { row.status = 'Failed'; row.error = String(error.stack || error); throw error } finally { row.finishedAt = new Date().toISOString(); save() } }
  const click = async (locator, label) => { await locator.waitFor({ state: 'visible' }); await locator.scrollIntoViewIfNeeded(); await locator.click(); report.actions.push({ label, via: 'visible UI pointer', at: new Date().toISOString() }); save() }
  const capture = async name => { report.captures.push(await captureNativeWindow({ application: s.app, page: s.page, file: path.join(output, name + '.png') })); save() }
  const refs = nodes => nodes.flatMap((node, index) => [
    ...(typeof node.data?.bookId === 'string' ? [{ index, nodeId: node.id, nodeType: node.type, slot: 'data.bookId', bookId: node.data.bookId }] : []),
    ...(typeof node.data?.storyboardInput?.source?.bookId === 'string' ? [{ index, nodeId: node.id, nodeType: node.type, slot: 'data.storyboardInput.source.bookId', bookId: node.data.storyboardInput.source.bookId }] : []),
  ])
  let json, payload, importedProjectId, taskPairs, originalProofs, libraryExpected, readonlyCount
  try {
    save()
    await check('resume-original-archive-and-sole-existing-imported-profile', async () => {
      const owner = await s.app.browserWindow(s.page), senderId = await owner.evaluate(window => window.webContents.id)
      const runtime = await s.app.evaluate(({ app, BrowserWindow }, senderId) => {
        const windows = BrowserWindow.getAllWindows().filter(window => window.webContents.getURL().includes('/renderer/index.html'))
        if (windows.length !== 1 || windows[0].webContents.id !== senderId) throw Error('Requires the caller sole main App window.')
        return { packaged: app.isPackaged, executable: process.execPath, profile: app.getPath('userData'), asar: app.getAppPath() }
      }, senderId)
      assert(runtime.packaged); assert.equal(path.resolve(runtime.profile).toLowerCase(), path.resolve(s.profile).toLowerCase())
      assert.equal(path.resolve(runtime.executable).toLowerCase(), path.join(root, 'apps/video-tool/release/win-unpacked/HoodMagic.exe').toLowerCase())
      assert.equal(digest(fs.readFileSync(runtime.executable)), sourceReport.package.executableSha256); assert.equal(digest(fs.readFileSync(runtime.asar)), sourceReport.package.asarSha256)
      json = await zipJson(sourceReport.archive); payload = json['project.json']; assert(payload && json['manifest.json'])
      assert.equal(payload.project.sourceId.length > 0, true); assert.equal(payload.tasks.length, sourceReport.payload.tasks)
      assert.deepEqual(payload.originals.map(({ contentId, sha256, sizeBytes, mimeType }) => ({ contentId, sha256, sizeBytes, mimeType })), sourceReport.payload.originalIdentities)
      libraryExpected = describeArchiveLibrary(payload)
      const snapshot = await s.snapshot(); assert.equal(snapshot.projects.length, 1)
      const parent = snapshot.projects[0]; importedProjectId = parent.id
      assert.notEqual(parent.id, payload.project.sourceId); assert.equal(parent.value.title, payload.project.title)
      assert(snapshot.events.some(event => event.type === 'project_imported' && event.projectId === parent.id), 'The original final import receipt must already exist.')
      const native = await s.page.evaluate(() => window.videoTool.getSessionState())
      assert.equal(snapshot.tasks.length, payload.tasks.length)
      taskPairs = payload.tasks.map(source => {
        const candidates = snapshot.tasks.filter(task => task.projectId === parent.id && task.value.taskKind === source.kind && native.workspaceItems.some(item => item.id === task.value.workspaceItemId && item.kind === source.kind && item.title === source.title))
        assert.equal(candidates.length, 1, 'Source task must map uniquely through its real native kind/title: ' + source.title)
        const target = candidates[0]; assert.notEqual(source.id, target.id); assert.notEqual(source.workspaceItemId, target.value.workspaceItemId)
        return { source, target }
      })
      assert.equal(new Set(taskPairs.map(pair => pair.target.id)).size, payload.tasks.length)
      if (!report.newTaskCheckpoint) assert(snapshot.work.every(work => !['running', 'queued'].includes(work.value.state)), 'Imported history must not auto execute.')
      readonlyCount = await s.modelRequestCount()
      report.importedProjectId = importedProjectId
      return { runtime, originalArchiveSha256: digest(fs.readFileSync(sourceReport.archive)), sourceProjectId: payload.project.sourceId, importedProjectId, tasks: taskPairs.map(({ source, target }) => ({ sourceId: source.workspaceItemId, id: target.value.workspaceItemId, kind: source.kind, title: source.title })), modelRequests: readonlyCount }
    })
    await check('actual-ZIP-node-reference-count-sharing-and-six-row-book', async () => {
      const mappings = [], allSourceRefs = [], allActualRefs = [], bookMap = new Map()
      for (const { source, target } of taskPairs.filter(pair => pair.source.kind === 'canvas')) {
        const sourceCanvas = json[source.canvasPath + '/canvas/document.json']; assert(sourceCanvas)
        const actual = await s.page.evaluate(id => window.videoTool.getWorkflowForCanvasItem(id), target.value.workspaceItemId)
        assert.equal(actual.nodes.length, sourceCanvas.nodes.length); assert.equal(actual.edges.length, sourceCanvas.edges.length)
        for (let index = 0; index < sourceCanvas.nodes.length; index++) { assert.equal(actual.nodes[index].type, sourceCanvas.nodes[index].type); assert.deepEqual(actual.nodes[index].position, sourceCanvas.nodes[index].position); assert.notEqual(actual.nodes[index].id, sourceCanvas.nodes[index].id) }
        const expectedRefs = refs(sourceCanvas.nodes), actualRefs = refs(actual.nodes); assert.equal(actualRefs.length, expectedRefs.length, 'Every source node book reference must survive exactly once.')
        for (let index = 0; index < expectedRefs.length; index++) {
          const expected = expectedRefs[index], observed = actualRefs[index]
          assert.deepEqual([observed.index, observed.nodeType, observed.slot], [expected.index, expected.nodeType, expected.slot]); assert.notEqual(observed.bookId, expected.bookId)
          if (bookMap.has(expected.bookId)) assert.equal(observed.bookId, bookMap.get(expected.bookId), 'A shared source book was split during import.'); else bookMap.set(expected.bookId, observed.bookId)
        }
        mappings.push({ sourceCanvasId: source.workspaceItemId, canvasId: target.value.workspaceItemId, nodes: actual.nodes.length, edges: actual.edges.length, expectedRefs, actualRefs }); allSourceRefs.push(...expectedRefs); allActualRefs.push(...actualRefs)
      }
      assert(allSourceRefs.length >= 2 && [...new Set(allSourceRefs.map(ref => ref.bookId))].some(id => allSourceRefs.filter(ref => ref.bookId === id).length >= 2), 'The source archive must actually contain shared references.')
      assert.equal(new Set(bookMap.values()).size, bookMap.size, 'Distinct source books must not collapse into one imported book.')
      for (let a = 0; a < allSourceRefs.length; a++) for (let b = 0; b < allSourceRefs.length; b++) assert.equal(allActualRefs[a].bookId === allActualRefs[b].bookId, allSourceRefs[a].bookId === allSourceRefs[b].bookId, 'The complete source sharing relation must be preserved.')
      const books = []
      for (const [sourceBookId, bookId] of bookMap) {
        const source = payload.storyboards.books.find(item => (item.document?.book?.bookId ?? item.book?.bookId ?? item.bookId) === sourceBookId)?.document
        assert(source); const actual = await s.page.evaluate(id => window.videoTool.getStoryboardBook(id), bookId)
        assert.equal(actual.book.title, source.book.title); assert.equal(actual.rows.length, source.rows.length); assert.equal(actual.columns.length, source.columns.length)
        const sourceRows = [...source.rows].sort((a, b) => a.orderKey - b.orderKey), actualRows = [...actual.rows].sort((a, b) => a.orderKey - b.orderKey)
        assert.deepEqual(actualRows.map(row => [row.orderKey, row.shotNumber, row.title, !!row.deletedAt]), sourceRows.map(row => [row.orderKey, row.shotNumber, row.title, !!row.deletedAt]))
        const rowMap = new Map(sourceRows.map((row, index) => [row.rowId, actualRows[index].rowId])); for (const row of sourceRows) assert.notEqual(rowMap.get(row.rowId), row.rowId)
        const textValues = source.cells.filter(cell => cell.value.kind === 'text').map(cell => { const column = source.columns.find(column => column.columnId === cell.columnId), actualColumn = actual.columns.find(item => item.title === column.title && item.kind === column.kind), observed = actual.cells.find(item => item.rowId === rowMap.get(cell.rowId) && item.columnId === actualColumn?.columnId); assert(observed); assert.deepEqual(observed.value, cell.value); return { sourceCellId: cell.cellId, cellId: observed.cellId, textSha256: digest(cell.value.text) } })
        books.push({ sourceBookId, bookId, activeRows: actual.rows.filter(row => !row.deletedAt).length, rowIdentitiesRemapped: true, textValues })
      }
      assert(books.some(book => book.activeRows === 6), 'The actual six-row formal storyboard must remain readable.')
      return { sourceReferenceCount: allSourceRefs.length, importedReferenceCount: allActualRefs.length, completeSharingRelationPreserved: true, mappings, books }
    })
    await check('native-chat-text-immutable-history-media-and-editable-animation-source', async () => {
      const chats = []
      for (const { source, target } of taskPairs.filter(pair => pair.source.kind === 'chat')) {
        const actual = await s.page.evaluate(async workspaceItemId => { const items = []; let cursor; do { const page = await window.videoTool.listChatTextMessages({ workspaceItemId, limit: 100, ...(cursor ? { cursor } : {}) }); items.push(...page.items); cursor = page.nextCursor } while (cursor); const versions = {}; for (const item of items) versions[item.id] = await window.videoTool.listChatTextVersions({ workspaceItemId, messageId: item.id }); return { items, versions, media: (await window.videoTool.creative({ type: 'listImportedChatHistory', workspaceItemId })).result, draft: await window.videoTool.getChatTextDraft(workspaceItemId) } }, target.value.workspaceItemId)
        assert.equal(actual.items.length, (source.text ?? []).length); assert.equal(actual.media.length, (source.media ?? []).length); assert.equal(actual.draft.text, source.draft ?? '')
        const used = new Set(), textProof = []
        for (const entry of source.text ?? []) {
          const matches = actual.items.filter(item => !used.has(item.id) && item.role === entry.message.role && item.text === entry.message.text); assert.equal(matches.length, 1, 'Every exact native Chat text must resolve uniquely.'); const item = matches[0]; used.add(item.id); assert.notEqual(item.id, entry.message.id); assert.equal(item.workspaceItemId, target.value.workspaceItemId)
          const expectedVersions = entry.versions.length ? [...entry.versions].sort((a, b) => a.revision - b.revision) : [{ text: entry.message.text }], versions = [...actual.versions[item.id]].sort((a, b) => a.revision - b.revision)
          assert.deepEqual(versions.map(version => version.text), expectedVersions.map(version => version.text)); textProof.push({ sourceId: entry.message.id, id: item.id, versions: versions.length, textSha256: digest(item.text) })
        }
        const mediaShape = entry => ({ kind: entry.kind, prompt: entry.prompt, state: entry.state, outputs: entry.outputs.map(({ mediaKind, name, availability, contentId, sha256, mimeType, sizeBytes }) => ({ mediaKind, name, availability, contentId, sha256, mimeType, sizeBytes })) })
        assert.deepEqual(actual.media.map(mediaShape).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))), (source.media ?? []).map(mediaShape).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))
        for (const history of actual.media) { assert(history.foreignHistory); assert(!(source.media ?? []).some(item => item.id === history.id)); assert.equal(history.workspaceItemId, target.value.workspaceItemId) }
        chats.push({ sourceId: source.workspaceItemId, id: target.value.workspaceItemId, text: textProof, mediaCount: actual.media.length, availableOutputs: actual.media.flatMap(entry => entry.outputs).filter(item => item.availability === 'available').length })
      }
      assert(chats.some(chat => chat.text.length)); assert(chats.some(chat => chat.availableOutputs > 0))
      const catalog = await s.page.evaluate(() => window.videoTool.animation.list()), animations = []
      assert.equal(catalog.length, payload.animations.length)
      const omitObjectIds = value => Array.isArray(value) ? value.map(omitObjectIds) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).filter(([key]) => !['id', 'assetId'].includes(key)).map(([key, item]) => [key, omitObjectIds(item)])) : value
      for (const source of payload.animations) {
        const candidates = catalog.filter(item => item.content.title === source.current.title); assert.equal(candidates.length, 1); const actual = await s.page.evaluate(id => window.videoTool.animation.get(id), candidates[0].id); assert.notEqual(actual.id, source.id)
        assert.deepEqual(omitObjectIds(actual.content), omitObjectIds(source.current)); assert(actual.content.source.trim()); assert.equal(actual.content.source, source.current.source)
        const assetMap = new Map(source.current.assets.map((asset, index) => [asset.id, actual.content.assets[index].id]))
        for (const group of ['layers', 'assets', 'audio']) for (let index = 0; index < source.current[group].length; index++) { const old = source.current[group][index], mapped = actual.content[group][index]; assert.notEqual(mapped.id, old.id); if (old.assetId) assert.equal(mapped.assetId, assetMap.get(old.assetId), 'Animation layers and tracks must keep their exact remapped original asset.') }
        const versions = await s.page.evaluate(id => window.videoTool.animation.versions(id), actual.id), expected = [...source.versions].sort((a, b) => a.revision - b.revision)
        assert(versions.length >= expected.length); for (const version of expected) assert(versions.some(item => item.content.source === version.content.source), 'An immutable animation source version is missing.')
        animations.push({ sourceId: source.id, id: actual.id, revision: actual.revision, sourceSha256: digest(actual.content.source), versions: versions.length, layers: actual.content.layers.length, audioTracks: actual.content.audio.length })
      }
      return { chats, animations, nativeChatReadOnly: true }
    })
    await check('all-managed-original-exact-bytes-and-native-library-selection', async () => {
      originalProofs = await s.app.evaluate(async ({ net }, identities) => { const proofs = []; for (const original of identities) { const response = await net.fetch('hoodmagic-workbench://content/' + original.contentId); if (!response.ok) throw Error('Imported original unavailable: ' + original.contentId + ' ' + response.status); const bytes = await response.arrayBuffer(), hash = await crypto.subtle.digest('SHA-256', bytes); proofs.push({ contentId: original.contentId, sizeBytes: bytes.byteLength, sha256: [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2, '0')).join('') }) } return proofs }, payload.originals)
      assert.equal(originalProofs.length, payload.originals.length); for (const proof of originalProofs) { const source = payload.originals.find(item => item.contentId === proof.contentId); assert.equal(proof.sha256, source.sha256); assert.equal(proof.sizeBytes, source.sizeBytes) }
      const state = await s.snapshot(), native = await readImportedNativeLibrary(s), provenance = state.documents.find(document => document.value.documentKind === 'imported_library_provenance' && JSON.stringify(document.value.source) === JSON.stringify(libraryExpected.library))?.value; assert(provenance)
      const selections = []
      for (const source of libraryExpected.library.placements) {
        const identity = provenance.placementIdentities[source.id], actual = native.items.find(item => item.placement.id === identity?.placementId), entry = libraryExpected.library.entries.find(item => item.id === source.entryId); assert(actual && entry)
        if (actual.placement.deletedAt) continue
        const preview = await s.page.evaluate(identity => window.videoTool.previewWorkbenchLibrary(identity.entryId, identity.placementId), identity)
        assert.equal(preview.entry.id, actual.entry.id); assert.equal(preview.kind, entry.contentKind)
        if (entry.contentKind === 'text') { const bytes = Buffer.from(preview.text, 'utf8'), proof = originalProofs.find(item => item.contentId === entry.contentId); assert(proof); assert.equal(digest(bytes), proof.sha256); assert.equal(bytes.length, proof.sizeBytes) }
        else assert.equal(managedOriginalId(preview.mediaUrl), entry.contentId, 'Native entity selection must resolve the exact managed original.')
        selections.push({ sourcePlacementId: source.id, ...identity, contentId: entry.contentId, kind: preview.kind })
      }
      const closure = verifyImportedLibraryClosure(libraryExpected, state, native, originalProofs)
      assert.equal(await s.modelRequestCount(), readonlyCount, 'Read-only resume validation must not invoke a model.')
      await capture('01-imported-project-closure-retained')
      return { originals: originalProofs, library: closure, selections, nativeCatalogPages: native.pages, modelRequestsUnchanged: true }
    })
    if (prepareModels) await check('explicit-new-primary-model-and-one-checkpointed-runtime-submission', async () => {
      let checkpoint = report.newTaskCheckpoint
      if (!checkpoint) {
        const configuration = await prepareModels(s); assert(configuration?.models?.text); report.modelPreparation = { modelId: configuration.models.text, finishedAt: new Date().toISOString() }; save()
        await s.page.reload()
      }
      await click(s.page.locator('.app-navigation-rail').getByRole('button', { name: /^(创作助手|Creative Assistant)$/u, exact: true }), 'open imported Creative Assistant')
      await s.page.getByTestId('creative-assistant').waitFor(); await s.page.waitForFunction(() => !document.querySelector('.view-stage')?.inert)
      const projectRow = s.page.locator('.creative-project-row').filter({ hasText: payload.project.title }); assert.equal(await projectRow.count(), 1)
      if (await projectRow.getAttribute('aria-pressed') !== 'true') await click(projectRow, 'select exact imported project')
      const newChat = s.page.locator('.creative-header').getByRole('button', { name: /^(新会话|New chat)$/u, exact: true }), modelControl = s.page.locator('.creative-composer').getByRole('button', { name: /^(Agent 模型|Agent model)$/u, exact: true }), composer = s.page.locator('.creative-composer').getByRole('textbox', { name: /^(创作需求|Creative request)$/u, exact: true }), send = s.page.locator('.creative-composer').getByRole('button', { name: /^(发送|Send)$/u, exact: true })
      for (const locator of [newChat, modelControl, composer, send]) { assert.equal(await locator.count(), 1); await locator.waitFor({ state: 'visible' }) }
      assert(await newChat.isEnabled()); assert(await modelControl.isEnabled()); assert(await composer.isEditable())
      if (!checkpoint) { const state = await s.snapshot(); checkpoint = report.newTaskCheckpoint = { marker: 'CREATIVE_IMPORTED_NEW_TASK ' + randomUUID() + ': 请并行整理新的产品文案与素材说明，保留导入作品。', projectId: importedProjectId, modelId: report.modelPreparation.modelId, status: 'prepared', sessionIdsBefore: state.sessions.map(item => item.id), workIdsBefore: state.work.map(item => item.id), documentIdsBefore: state.documents.map(item => item.id), modelRequestsBefore: await s.modelRequestCount(), preparedAt: new Date().toISOString() }; save() }
      assert.equal(checkpoint.projectId, importedProjectId)
      if (!checkpoint.sessionId) {
        assert.equal(checkpoint.status, 'prepared'); const state = await s.snapshot(), created = state.sessions.filter(item => item.value.role === 'primary' && !checkpoint.sessionIdsBefore.includes(item.id))
        assert(created.length <= 1, 'Do not create another primary after an ambiguous prior click.')
        if (!created.length) { assert(!checkpoint.sessionCreateAttemptedAt, 'A prior new-primary click has no visible receipt; inspect before creating another.'); checkpoint.sessionCreateAttemptedAt = new Date().toISOString(); save(); await click(newChat, 'create explicit new primary for imported project') }
        const stateAfter = await wait(async () => { const state = await s.snapshot(), created = state.sessions.filter(item => item.projectId === importedProjectId && item.value.role === 'primary' && !checkpoint.sessionIdsBefore.includes(item.id)); assert(created.length <= 1); return created.length === 1 && created[0] }, 'one new explicit primary conversation')
        checkpoint.sessionId = stateAfter.id; save()
      }
      const state = await s.snapshot(), sessions = state.sessions.filter(item => item.projectId === importedProjectId && item.value.role === 'primary'), sessionIndex = sessions.findIndex(item => item.id === checkpoint.sessionId); assert(sessionIndex >= 0)
      const sessionButton = s.page.locator('.creative-children > button').nth(sessionIndex)
      if (await sessionButton.getAttribute('aria-pressed') !== 'true') await click(sessionButton, 'select retained new primary by actual session order')
      if (checkpoint.status === 'prepared') {
        await click(modelControl, 'explicitly open Agent model picker')
        // Match the opaque data-value without interpolating it into CSS.
        const options = s.page.locator('[role="option"]'); let selected
        for (let index = 0; index < await options.count(); index++) if (await options.nth(index).getAttribute('data-value') === checkpoint.modelId) selected = options.nth(index)
        assert(selected, 'Prepared model must be selectable in the actual visible UI.'); await click(selected, 'choose exact prepared local Agent model'); await s.page.keyboard.press('Escape')
        await wait(async () => (await s.snapshot()).projects.find(item => item.id === importedProjectId)?.value.modelId === checkpoint.modelId, 'explicit project model selection')
        await composer.fill(checkpoint.marker); assert.equal(await composer.inputValue(), checkpoint.marker); assert(await send.isEnabled()); await send.scrollIntoViewIfNeeded()
        const hit = await send.evaluate(element => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && box.top >= 0 && box.bottom <= innerHeight && element.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)) }); assert(hit, 'Formal Send must be visible and unobscured before one submission.')
        const latest = await s.snapshot(), already = latest.sessions.find(item => item.id === checkpoint.sessionId)?.value.messages.some(message => message.role === 'user' && message.text === checkpoint.marker)
        assert(!already, 'Prepared marker is already committed; refuse a duplicate Send.')
        checkpoint.status = 'send-attempted'; checkpoint.sendAttemptedAt = new Date().toISOString(); save()
        await click(send, 'submit the single retained new marker to official runtime')
      }
      const committed = await wait(async () => { const state = await s.snapshot(), session = state.sessions.find(item => item.id === checkpoint.sessionId); return session?.value.messages.some(message => message.role === 'user' && message.text === checkpoint.marker) && state }, 'retained marker committed; never automatically resubmit an unknown send')
      checkpoint.status = 'acknowledged'; checkpoint.acknowledgedAt ??= new Date().toISOString(); save()
      const completed = await wait(async () => { const state = await s.snapshot(), work = state.work.filter(item => !checkpoint.workIdsBefore.includes(item.id)); if (work.some(item => ['failed', 'reconciliation_required'].includes(item.value.state))) throw Error('New imported project worker failed: ' + JSON.stringify(work)); return work.length === 2 && work.every(item => item.value.state === 'succeeded') && state }, 'two new actual worker deliveries')
      const works = completed.work.filter(item => !checkpoint.workIdsBefore.includes(item.id)), documents = completed.documents.filter(item => !checkpoint.documentIdsBefore.includes(item.id))
      assert.equal(new Set(works.map(item => item.value.runtimeSessionId)).size, 2); assert(works.every(item => item.value.runtimeSessionId && documents.some(document => document.value.sourceWorkItemId === item.id && typeof document.value.text === 'string' && document.value.text.trim())))
      assert(Math.max(...works.map(item => Date.parse(item.value.startedAt))) < Math.min(...works.map(item => Date.parse(item.value.finishedAt))), 'The two new workers must actually overlap.')
      assert.equal(committed.sessions.find(item => item.id === checkpoint.sessionId).value.messages.filter(message => message.role === 'user' && message.text === checkpoint.marker).length, 1)
      assert(await s.modelRequestCount() > checkpoint.modelRequestsBefore); checkpoint.status = 'completed'; checkpoint.completedAt = new Date().toISOString(); checkpoint.workIds = works.map(item => item.id); save()
      await capture('02-imported-explicit-new-primary-two-worker-deliveries')
      return { ...checkpoint, modelRequestsAfter: await s.modelRequestCount(), independentRuntimeContexts: true, overlappingWorkers: true, documents: documents.filter(item => works.some(work => work.id === item.value.sourceWorkItemId)).map(item => ({ id: item.id, revision: item.revision, sourceWorkItemId: item.value.sourceWorkItemId, textSha256: digest(item.value.text) })), priorWorkNotResubmitted: true }
    })
    else report.checks.push({ id: 'explicit-new-primary-model-and-one-checkpointed-runtime-submission', status: 'Unrun', reason: 'Caller did not provide prepareModels.' })
    assert.equal(digest(fs.readFileSync(sourceFailedReport)), report.sourceFailedReportSha256, 'Original failed report must remain byte-for-byte unchanged.')
    report.status = prepareModels ? 'Passed' : 'Unrun'
  } catch (error) { report.status = 'Failed'; report.error = String(error.stack || error); await capture('failure').catch(failure => { report.captureError = String(failure.message) }) }
  finally { report.finishedAt = new Date().toISOString(); report.attempts.at(-1).finishedAt = report.finishedAt; report.attempts.at(-1).status = report.status; save() }
  return { report, reportFile, session: s }
}
module.exports={runCreativeHarnessArchivePackagedAcceptance,resumeCreativeHarnessArchivePackagedAcceptance,describeArchiveLibrary,verifyImportedLibraryClosure}
