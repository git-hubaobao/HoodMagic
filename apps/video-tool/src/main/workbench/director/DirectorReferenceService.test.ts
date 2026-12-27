import { registerMediaArtifactProtocol, type MediaArtifactProtocolHandler } from '../../media/registerMediaArtifactProtocol'
import { undoPluginAdoption } from '../../plugins/UndoPluginAdoption'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { createDefaultVideoToolData, setChatVideoDraft, type ChatWorkspaceItem, type ChatVideoDraft, type VideoToolData } from '@hoodmagic/storage'
import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DirectorReferenceTarget } from '../../../shared/workbench/director'
import { createDirectorSceneContent, resizeDirectorTimeline } from '../../../shared/workbench/directorDefaults'
import { toVideoToolSessionState } from '../../registerWorkspaceIpc'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { AnyWorkbenchStoreRequest, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { createWorkbenchContentHandler } from '../library/WorkbenchContentProtocol'
import { freezeDirectorRender } from './DirectorSnapshots'
import { DirectorReferenceService, directorReferenceOperationId } from './DirectorReferenceService'
import { recoverRegisteredDirectorCanvasAsset } from './DirectorCanvasAssetRecovery'
import { DirectorSceneService } from './DirectorSceneService'
import { DirectorRawVideoEncoder } from './DirectorEncoder'
import { CanvasAssetAdoptionService } from '../../features/generation/canvas/CanvasAssetAdoptionService'
import { CanvasAssetIntegrityResolver } from '../../features/generation/canvas/CanvasAssetIntegrityResolver'
import { createMainCanvasAssetVerifiedFactsStore } from '../../features/generation/canvas/CanvasAssetVerifiedFacts'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { lookupImageArtifactInVideoToolData } from '../../bootstrap/MainCoreImageProviderService'
import { registerImageArtifactProtocol, type ImageArtifactProtocolHandler } from '../../images/registerImageArtifactProtocol'
import { schemaForNativeResult } from '../../creative/tools/NativeToolResultSchemas'
import { validateNativeDomainSchema } from '../../creative/tools/CreativeDomainToolContract'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const initialDraft = (): ChatVideoDraft => ({ videoGenerationMode: 'text_only', modelConfigId: 'configured-video-model', resolution: '720p', ratio: '16:9', duration: 5, generateAudio: false, useWebSearch: false, returnLastFrame: false, watermark: false, seed: '123', composer: { videoPrompt: 'Keep the original video prompt', videoReferences: [], imagePrompt: 'Keep image intent too', image: { modelConfigId: 'image-model', providerProfileId: 'image-profile', size: '1024x1024', aspectRatio: '1:1', resolutionTier: '1k', explicitPixels: false, quality: 'auto', outputFormat: 'png', count: 1, references: [] } } })
async function fixture(kind: 'image' | 'video' = 'image', distinctCanvasOwner = false) {
  const temporaryRoot = resolve(process.cwd(), '..', '..', 'tmp'); await mkdir(temporaryRoot, { recursive: true })
  const root = await mkdtemp(join(temporaryRoot, 'hoodmagic-director-reference-')); cleanup.push(() => rm(root, { recursive: true, force: true }))
  const dataPath = join(root, 'data.json'), dataStore = new VideoToolDataStore(dataPath), db = new SqliteGenerationRepository(join(root, 'generation.sqlite')); cleanup.push(() => db.close())
  const base = createDefaultVideoToolData(), time = '2026-09-30T00:00:00.000Z'
  base.workspaceItems = [
    ...['chat-A', 'chat-B'].map((id, index) => ({ id, kind: 'chat' as const, title: id, taskIds: [], sortOrder: index, createdAt: time, updatedAt: time, generationMode: 'audio' as const, videoDraft: initialDraft(), videoDraftRevision: 0 })),
    ...['canvas-A', 'canvas-B'].map((id, index) => ({ id, kind: 'canvas' as const, title: id, workflowOwnerId: distinctCanvasOwner ? `legacy-owner-${id}` : id, sortOrder: index + 2, createdAt: time, updatedAt: time })),
  ]
  base.activeWorkspaceItem = { kind: 'chat', id: 'chat-B' }
  await dataStore.transact(() => base)
  const repository = new WorkflowRepository({ dataDirectory: root, assertProjectExists: async (id) => { if (!(await dataStore.readStrict()).workspaceItems.some((item) => item.kind === 'canvas' && item.workflowOwnerId === id)) throw new Error('Deleted canvas') } })
  for (const id of ['canvas-A', 'canvas-B']) await repository.getPrimaryWorkflow(distinctCanvasOwner ? `legacy-owner-${id}` : id, (id, now) => ({ ...createPrimaryWorkflow(id, now), nodes: [], edges: [] }))
  let failAfterGraph = false, failImportCommit = false, failDraftAfterCommit = false, failPublishedAck = false
  const port: WorkbenchStorePort = { async workbench(request) {
    if (request.type === 'commitImportedPublication' && failImportCommit) { failImportCommit = false; throw new Error('Lost SQL publication') }
    const correlated = request as AnyWorkbenchStoreRequest
    if (correlated.type === 'updateOperation' && correlated.input.state === 'published' && correlated.input.id.startsWith('director-reference:') && failPublishedAck) { failPublishedAck = false; throw new Error('Lost draft SQL acknowledgement') }
    return db.workbench(request)
  } }
  const network = vi.fn(async () => { throw new Error('No provider or network may be called for a director reference') })
  const library = new WorkbenchLibraryService({ dataDirectory: root, store: port, readData: () => dataStore.readStrict(), listCloudConnections: async () => [], listControlledArtifacts: async () => [], getTextItem: async () => undefined, cloud: { uploadFile: network, headObject: network }, dialog: { showOpenDialog: network, showSaveDialog: network, showMessageBox: network }, fetchImpl: network })
  cleanup.push(() => library.dispose()); await library.initialize()
  let sequence = 0
  const created = createDirectorSceneContent('Frozen director source', () => `entity-${++sequence}`)
  const content = kind === 'video' ? resizeDirectorTimeline(created, 24, 1) : created
  const scene = await db.workbench({ type: 'createDirectorScene', input: { operationId: 'create-scene', sceneId: 'scene-A', content } })
  const snapshot = freezeDirectorRender(scene, { operationId: 'export-source', sceneId: scene.id, expectedRevision: 1, shotId: content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind, ...(kind === 'image' ? { imageFrame: 40 } : {}) })
  const sourcePath = join(root, kind === 'image' ? 'original.png' : 'original.mp4')
  if (kind === 'image') await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#a54725' } }).png().toFile(sourcePath)
  else {
    const encoder = new DirectorRawVideoEncoder({ width: 1280, height: 720, fps: 24, frameCount: 24 }, sourcePath)
    try { const pixels = new Uint8Array(1280 * 720 * 4); for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255; for (let frame = 0; frame < 24; frame++) await encoder.writeFrame(frame, pixels); await encoder.finish() } finally { await encoder.cancel() }
  }
  const original = await library.managed.importFile(sourcePath)
  const exportId = 'director-render:fixture-original', entry = await db.workbench({ type: 'publishDirectorOutput', input: { exportId, contentId: original.content.id, snapshot } })
  const getCanvas = vi.fn(async (id: string) => repository.getWorkflow(createPrimaryWorkflow(await dataStore.getCanvasWorkflowOwner(id)).id))
  const applyCommand = vi.fn(async (command: Parameters<WorkflowRepository['applyCanvasCommand']>[0]) => { const result = await repository.applyCanvasCommand(command); if (failAfterGraph) { failAfterGraph = false; throw new Error('Lost graph acknowledgement') } return result })
  const transactData = async (update: (data: VideoToolData) => VideoToolData) => {
    const result = await dataStore.transact(update)
    if (failDraftAfterCommit && result.workspaceItems.some((item) => item.kind === 'chat' && item.videoDraftReceipts?.length)) { failDraftAfterCommit = false; throw new Error('Lost JSON draft acknowledgement') }
    return result
  }
  const reportFailure = vi.fn()
  const make = () => { const service = new DirectorReferenceService({ dataDirectory: root, store: port, library, readData: () => dataStore.readStrict(), transactData, getCanvas, applyCommand, reportFailure }); cleanup.push(() => service.dispose()); return service }
  const service = make(), sceneService = new DirectorSceneService(port, () => {})
  const chat: DirectorReferenceTarget = { operationId: 'attach-chat', exportId, target: { kind: 'chat', workspaceItemId: 'chat-A', expectedDraftRevision: 0 } }
  const canvas: DirectorReferenceTarget = { operationId: 'attach-canvas', exportId, target: { kind: 'canvas', workspaceItemId: 'canvas-A', expectedGraphRevision: (await getCanvas('canvas-A')).revision } }
  getCanvas.mockClear()
  const item = async (id = 'chat-A') => (await dataStore.readStrict()).workspaceItems.find((item) => item.id === id) as ChatWorkspaceItem
  return { root, dataPath, dataStore, db, port, library, repository, scene, sceneService, snapshot, entry, original, exportId, sourcePath, service, make, chat, canvas, item, getCanvas, applyCommand, network, reportFailure,
    loseGraph: () => { failAfterGraph = true }, loseImportCommit: () => { failImportCommit = true }, loseDraft: () => { failDraftAfterCommit = true }, losePublishedAck: () => { failPublishedAck = true },
  }
}

describe('captured director original reference insertion and immutable source reopening', () => {
  it.each(['image','video'] as const)('publishes the same %s original once and recovers a lost acknowledgement by lookup', async kind => {
    const f = await fixture(kind,true)
    const graph = await f.getCanvas('canvas-A')
    const inserted = await f.repository.applyCanvasCommand({workflowId:graph.id,expectedGraphRevision:graph.revision,commandId:'insert-stage',
      operations:[{type:'add_nodes',nodes:[{id:'stage',type:'director_stage',position:{x:0,y:0},
        data:{label:'Director',documentId:f.snapshot.sceneId,sourceRevision:f.snapshot.sceneRevision}}]}]})
    const stageId = inserted.nodeIdentityAssignments[0]!.permanentNodeId
    const request = {workspaceItemId:'canvas-A',stageId,exportId:f.exportId,action:'publish',
      port:kind==='image'?'camera_frame':'motion_video',expectedGraphRevision:inserted.graphRevision} as const
    await expect(f.service.stageOutput({...request,workspaceItemId:'canvas-B'})).rejects.toThrow()
    await expect(f.service.stageOutput({...request,port:kind==='video'?'camera_frame':'motion_video'})).rejects.toThrow()
    expect(await f.service.stageOutput({...request,action:'lookup'})).toBeNull()
    if (kind==='video') {
      f.loseGraph()
      await expect(f.service.stageOutput(request)).rejects.toThrow('Lost graph')
    } else await f.service.stageOutput(request)
    const receipt = await f.make().stageOutput({...request,action:'lookup'})
    expect(receipt?.nodeId).toBeTruthy()
    expect(await f.service.stageOutput(request)).toEqual(receipt)
    const saved = await f.getCanvas('canvas-A')
    expect(saved.nodes).toHaveLength(2)
    expect(saved.nodes[1]).toMatchObject({id:receipt!.nodeId,type:kind+'_asset',data:{assetId:receipt!.assetId}})
    const original = (await f.dataStore.readStrict()).assetCache.items.find(a=>a.id===receipt!.assetId)!
    expect(original.directorStage).toMatchObject({sourceKind:'director_stage',contentId:f.original.content.id,
      exportId:f.exportId,contentHash:f.original.content.sha256,sourceRevision:f.snapshot.sceneRevision})
    const reopened = await new VideoToolDataStore(f.dataPath).readStrict()
    const cached = reopened.assetCache.items.find(a=>a.id===receipt!.assetId)!
    expect(cached.directorStage).toEqual(original.directorStage)
    const bytes = await readFile(f.sourcePath)
    expect(await readFile(cached.localFilePath!)).toEqual(bytes)
    if (kind==='image') {
      let handler!: ImageArtifactProtocolHandler
      registerImageArtifactProtocol({ rootDirectory:join(f.root,'local-assets'),handle:(_scheme,value)=>{handler=value} },
        async id=>lookupImageArtifactInVideoToolData(reopened,id))
      expect(Buffer.from(await (await handler(new Request(cached.assetUrl))).arrayBuffer())).toEqual(bytes)
    } else {
      let handler!: MediaArtifactProtocolHandler
      registerMediaArtifactProtocol({allowedRootDirectories:[join(f.root,'local-assets')],handle:(_scheme,value)=>{handler=value},
        resolve:id=>id===cached.id?{filePath:cached.localFilePath!,mimeType:cached.mimeType!}:undefined})
      const response=await handler(new Request(cached.assetUrl,{headers:{range:'bytes=0-511'}}))
      expect(response.status).toBe(206)
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes.subarray(0,512))
    }
    expect(f.applyCommand).toHaveBeenCalledTimes(1)
    expect(f.network).not.toHaveBeenCalled()
  })
  it('only reverses the exact published node, not the original or later user edits', async () => {
    const f = await fixture('image', true)
    const projects = new CreativeProjectService(f.port, f.dataStore)
    const undo = {type:'undoPluginAdoption',pluginId:'director',request:f.canvas} as const
    await expect(undoPluginAdoption(undo,projects,f.repository)).rejects.toThrow()
    const result = await f.service.attach(f.canvas)
    const receipt = await undoPluginAdoption(undo,projects,f.repository)
    expect(receipt.nodeId).toBe(result.nodeId)
    expect(await undoPluginAdoption(undo,projects,f.repository)).toEqual(receipt)
    const graph = await f.getCanvas('canvas-A')
    expect(graph.nodes).toHaveLength(0)
    expect(await f.service.attach(f.canvas)).toEqual(result)
    const next = {...f.canvas,operationId:'attach-again',target:{kind:'canvas' as const,workspaceItemId:'canvas-A',expectedGraphRevision:graph.revision}}
    const second = await f.service.attach(next)
    const moved = await f.repository.applyCanvasCommand({commandId:'manual',workflowId:graph.id,expectedGraphRevision:graph.revision+1,
      operations:[{type:'move_nodes',positions:{[second.nodeId!]:{x:333,y:123}}}]})
    await expect(undoPluginAdoption({...undo,request:next},projects,f.repository)).rejects.toThrow()
    expect((await f.getCanvas('canvas-A')).revision).toBe(moved.graphRevision)
  })
  it.each(['image', 'video'] as const)('recovers a registered scoped %s through Canvas integrity with the same identity and persisted original', async kind => {
    const f = await fixture(kind)
    await f.service.attach(f.canvas)
    const before = await f.dataStore.readStrict(), asset = before.assetCache.items[0]!
    const facts = createMainCanvasAssetVerifiedFactsStore(f.dataStore)
    const strict = new CanvasAssetIntegrityResolver({ assets: facts, localAssetDirectory: join(f.root, 'local-assets') })
    await expect(strict.resolveAndPersist(asset)).rejects.toMatchObject({ code: 'asset_identity_invalid' })
    const resolver = new CanvasAssetIntegrityResolver({ assets: facts, localAssetDirectory: join(f.root, 'local-assets'),
      prepareRegisteredLocalAsset: value => recoverRegisteredDirectorCanvasAsset(value, { library: f.library, dataStore: f.dataStore, localAssetDirectory: join(f.root, 'local-assets') }) })
    const repaired = await resolver.resolveAndPersist(asset)
    expect(repaired.id).toBe(asset.id)
    expect(repaired.localFilePath).toBe(join(f.root, 'local-assets', asset.fileName!))
    expect(await readFile(repaired.localFilePath!)).toEqual(await readFile(asset.localFilePath!))
    const reopened = await new VideoToolDataStore(f.dataPath).readStrict()
    expect(reopened.assetCache.items.find(item => item.id === asset.id)).toEqual(repaired)
    expect(reopened.workspaceItems).toEqual(before.workspaceItems)
    if (kind === 'image') {
      let handler!: ImageArtifactProtocolHandler
      registerImageArtifactProtocol({ rootDirectory: join(f.root, 'local-assets'), handle: (_scheme, value) => { handler = value } }, async id => lookupImageArtifactInVideoToolData(await f.dataStore.readStrict(), id))
      expect(Buffer.from(await (await handler(new Request(repaired.assetUrl))).arrayBuffer())).toEqual(await readFile(f.sourcePath))
    }
    expect(f.network).not.toHaveBeenCalled()
  })
  it('rejects tampered or forged scoped Director assets without repairing their identity', async () => {
    const f = await fixture()
    await f.service.attach(f.canvas)
    const asset = (await f.dataStore.readStrict()).assetCache.items[0]!
    const recover = (value: typeof asset) => recoverRegisteredDirectorCanvasAsset(value, { library: f.library, dataStore: f.dataStore, localAssetDirectory: join(f.root, 'local-assets') })
    await expect(recover({ ...asset, localFilePath: f.sourcePath })).rejects.toMatchObject({ code: 'asset_identity_invalid' })
    await expect(recover({ ...asset, directorExportId: 'forged-export' })).rejects.toMatchObject({ code: 'asset_identity_invalid' })
    await expect(recover({ ...asset, contentHash: 'a'.repeat(64) })).rejects.toMatchObject({ code: 'asset_identity_invalid' })
    await writeFile(asset.localFilePath!, Buffer.alloc(asset.sizeBytes!, 1))
    await expect(recover(asset)).rejects.toMatchObject({ code: 'asset_identity_invalid' })
    expect((await f.dataStore.readStrict()).assetCache.items[0]).toEqual(asset)
    expect(f.network).not.toHaveBeenCalled()
  })
  it('serves a prepared real image through the production local-asset projection and unchanged controlled image protocol', async () => {
    const f = await fixture(), prepared = await f.service.prepareCanvasAsset(f.exportId)
    expect(prepared.assetId).toMatch(/^artifact-[a-f0-9]{32}$/u)
    const asset = (await f.dataStore.readStrict()).assetCache.items.find(item => item.id === prepared.assetId)!
    let handler!: ImageArtifactProtocolHandler
    registerImageArtifactProtocol({ rootDirectory: join(f.root, 'local-assets'), handle: (_scheme, value) => { handler = value } }, async id => lookupImageArtifactInVideoToolData(await f.dataStore.readStrict(), id))
    const response = await handler(new Request(asset.assetUrl!))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    const bytes = Buffer.from(await response.arrayBuffer())
    expect(bytes).toEqual(await readFile(f.sourcePath))
    expect(await sharp(bytes).metadata()).toMatchObject({ width: 1280, height: 720, format: 'png' })
    const head = await handler(new Request(asset.assetUrl!, { method: 'HEAD' }))
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(bytes.length))
    expect((await head.arrayBuffer()).byteLength).toBe(0)
    await writeFile(asset.localFilePath!, 'changed outside the managed publication')
    expect((await handler(new Request(asset.assetUrl!))).status).toBe(404)
    expect(f.network).not.toHaveBeenCalled()
  })
  it('keeps earlier body-image cache identities and originals intact when preparing the same export with a valid local image identity', async () => {
    const f = await fixture()
    const oldId = `director-asset-${workbenchFingerprint({ purpose: 'canvas-body', exportId: f.exportId, contentId: f.original.content.id }).slice(0, 40)}`
    const oldPath = join(f.root, 'local-assets', `${oldId}.png`)
    await mkdir(join(oldPath, '..'), { recursive: true }); await copyFile(f.sourcePath, oldPath)
    const oldAsset = { id: oldId, name: 'Earlier adopted image', directorExportId: f.exportId, assetType: 'Image' as const, status: 'Active' as const, sourceType: 'local_file' as const, libraryKind: 'local' as const, assetUrl: `hoodmagic-image://artifact/${oldId}`, url: `hoodmagic-image://artifact/${oldId}`, localFilePath: oldPath, fileName: `${oldId}.png`, mimeType: 'image/png', sizeBytes: f.original.content.sizeBytes, contentHash: f.original.content.sha256, width: 1280, height: 720, createdAt: '2026-09-30T00:00:00.000Z', updatedAt: '2026-09-30T00:00:00.000Z' }
    await f.dataStore.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: [...data.assetCache.items, oldAsset] } }))
    const before = await f.dataStore.readStrict(), prepared = await f.service.prepareCanvasAsset(f.exportId)
    expect(prepared.assetId).not.toBe(oldId)
    expect(prepared.assetId).toMatch(/^artifact-[a-f0-9]{32}$/u)
    expect(await f.service.prepareCanvasAsset(f.exportId)).toEqual(prepared)
    const after = await f.dataStore.readStrict()
    expect(after.assetCache.items.find(item => item.id === oldId)).toEqual(before.assetCache.items.find(item => item.id === oldId))
    expect(after.assetCache.items.filter(item => item.id === prepared.assetId)).toHaveLength(1)
    expect(await readFile(oldPath)).toEqual(await readFile(f.sourcePath))
    expect(after.workspaceItems).toEqual(before.workspaceItems)
    expect(f.getCanvas).not.toHaveBeenCalled(); expect(f.applyCommand).not.toHaveBeenCalled()
  })
  it.each(['image', 'video'] as const)('adopts a prepared real %s through the production Canvas integrity boundary and retains the same draft after reopening', async kind => {
    const f = await fixture(kind), empty = await f.repository.getWorkflow(createPrimaryWorkflow('canvas-A').id)
    const draft = kind === 'video' ? { ...createPrimaryWorkflow('canvas-A').nodes.find(node => node.type === 'video_generation')!, id: 'body-target' } : { id: 'body-target', type: 'image_generation' as const, position: { x: 1, y: 2 }, data: { label: 'Original image draft', prompt: 'Keep this draft', modelConfigId: 'image-model', providerProfileId: 'image-provider', size: '1024x1024', quality: 'auto' as const, outputFormat: 'png' as const, count: 1 } }
    const added = await f.repository.applyCanvasCommand({ commandId: 'prepare-body-target', workflowId: empty.id, expectedGraphRevision: empty.revision, operations: [{ type: 'add_nodes', nodes: [draft] }] })
    const original = added.workflow.nodes[0]!, prepared = await f.service.prepareCanvasAsset(f.exportId)
    const facts = createMainCanvasAssetVerifiedFactsStore(f.dataStore)
    const generationHost = new GenerationRuntimeHost({ dataDirectory: f.root, getWorkflow: id => f.repository.getWorkflow(id), store: new SqliteGenerationRepository(join(f.root, 'body-runtime.sqlite')) })
    cleanup.push(() => generationHost.dispose())
    const adoption = new CanvasAssetAdoptionService({
      assets: { ...facts, getAsset: async id => { const asset = (await f.dataStore.readStrict()).assetCache.items.find(item => item.id === id); if (!asset) throw Error('Missing asset'); return asset } },
      assetIntegrityResolver: new CanvasAssetIntegrityResolver({ assets: facts, localAssetDirectory: join(f.root, 'local-assets') }),
      generationHost,
      workflows: { getWorkflow: id => f.repository.getWorkflow(id), applyCanvasCommand: (command, publication) => f.repository.applyCanvasCommand(command, publication), listRuns: id => f.repository.listRuns(id) },
    })
    const bound = await adoption.bindAsset({ commandId: 'adopt-director-body', workflowId: empty.id, nodeId: original.id, expectedWorkflowRevision: added.workflow.revision, assetId: prepared.assetId })
    expect(bound.workflow.nodes).toHaveLength(1)
    expect(bound.workflow.nodes[0]).toMatchObject({ id: original.id, type: kind === 'image' ? 'image_asset' : 'video_asset', data: { assetId: prepared.assetId }, materialOrigin: { node: original } })
    expect((await generationHost.queries.listNodeRuns(empty.id, original.id)).items).toEqual([])
    const reopened = await f.repository.getWorkflow(empty.id)
    expect(reopened.nodes).toEqual(bound.workflow.nodes)
    expect(reopened.nodes[0]).toHaveProperty('materialOrigin.node', original)
    expect(f.network).not.toHaveBeenCalled()
  })
  it('repairs only its previously prepared nested cache path while preserving identity, drafts and old bytes', async () => {
    const f = await fixture(), prepared = await f.service.prepareCanvasAsset(f.exportId)
    const asset = (await f.dataStore.readStrict()).assetCache.items.find(item => item.id === prepared.assetId)!
    const oldPath = join(f.root, 'local-assets', 'director', workbenchFingerprint('canvas-body'), asset.fileName!)
    await mkdir(join(oldPath, '..'), { recursive: true }); await copyFile(asset.localFilePath!, oldPath)
    await f.dataStore.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: data.assetCache.items.map(item => item.id === asset.id ? { ...item, localFilePath: oldPath } : item) } }))
    const before = (await f.dataStore.readStrict()).workspaceItems
    expect(await f.service.prepareCanvasAsset(f.exportId)).toEqual(prepared)
    const after = await f.dataStore.readStrict()
    expect(after.assetCache.items.find(item => item.id === asset.id)!.localFilePath).toBe(asset.localFilePath)
    expect(after.workspaceItems).toEqual(before)
    expect(await readFile(oldPath)).toEqual(await readFile(asset.localFilePath!))
    expect(after.assetCache.items.filter(item => item.id === asset.id)).toHaveLength(1)
  })
  it.each(['image', 'video'] as const)('prepares a verified %s body asset idempotently without changing either Canvas or any Chat draft', async kind => {
    const f = await fixture(kind), before = await f.dataStore.readStrict()
    const prepared = await f.service.prepareCanvasAsset(f.exportId)
    expect(await f.service.prepareCanvasAsset(f.exportId)).toEqual(prepared)
    const after = await f.dataStore.readStrict(), assets = after.assetCache.items.filter(item => item.id === prepared.assetId)
    expect(assets).toHaveLength(1)
    expect(assets[0]).toMatchObject({ directorExportId: f.exportId, assetType: kind === 'image' ? 'Image' : 'Video', contentHash: f.original.content.sha256, width: 1280, height: 720 })
    expect(await readFile(assets[0]!.localFilePath!)).toEqual(await readFile(f.sourcePath))
    expect(after.workspaceItems).toEqual(before.workspaceItems)
    expect(f.getCanvas).not.toHaveBeenCalled(); expect(f.applyCommand).not.toHaveBeenCalled(); expect(f.network).not.toHaveBeenCalled()
    expect((await f.repository.getWorkflow(createPrimaryWorkflow('canvas-A').id)).nodes).toEqual([])
    if (kind === 'video') expect(assets[0]!.videoInputMediaFacts).toMatchObject({ durationSeconds: 1, framesPerSecond: 24, mimeType: 'video/mp4' })
  })
  it('rejects an unavailable export or damaged original before publishing a body asset', async () => {
    const f = await fixture()
    await expect(f.service.prepareCanvasAsset('director-render:missing')).rejects.toMatchObject({ code: 'director_output_unavailable' })
    await writeFile((await f.library.managed.resolve(f.original.content.id)).filePath, 'damaged')
    await expect(f.service.prepareCanvasAsset(f.exportId)).rejects.toThrow()
    expect((await f.dataStore.readStrict()).assetCache.items).toEqual([])
    expect(f.getCanvas).not.toHaveBeenCalled(); expect(f.applyCommand).not.toHaveBeenCalled()
  })
  it('serves the verified frozen PNG for a scoped Canvas asset without widening the legacy protocol', async () => {
    const f = await fixture()
    await f.service.attach(f.canvas)
    const reference = { assetId:(await f.dataStore.readStrict()).assetCache.items[0]!.id }
    const asset = (await f.dataStore.readStrict()).assetCache.items.find(item => item.id === reference.assetId)!
    let legacyHandler!: ImageArtifactProtocolHandler
    registerImageArtifactProtocol({ rootDirectory: join(f.root, 'local-assets'), handle: (_scheme, handler) => { legacyHandler = handler } }, async id => lookupImageArtifactInVideoToolData(await f.dataStore.readStrict(), id))
    expect((await legacyHandler(new Request(asset.assetUrl))).status).toBe(404)
    const [projected] = await f.library.sources.projectAssets([asset])
    const previewUrl = `hoodmagic-image://workbench/${f.original.content.id}`
    expect(projected).toMatchObject({ id: reference.assetId, assetUrl: asset.assetUrl, url: previewUrl, originalAvailability: 'available' })
    const response = await createWorkbenchContentHandler(f.library.managed)(new Request(previewUrl))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    const bytes = Buffer.from(await response.arrayBuffer())
    expect(bytes).toEqual(await readFile(f.sourcePath))
    expect(await sharp(bytes).metadata()).toMatchObject({ width: 1280, height: 720, format: 'png' })
    expect((await f.item()).videoDraft!.composer!.videoReferences).toEqual([])
    expect((await f.dataStore.readStrict()).assetCache.items.find(item => item.id === asset.id)).toEqual(asset)
    expect(f.network).not.toHaveBeenCalled()
  })
  it('does not expose a managed preview for a mismatched or damaged director image original', async () => {
    const f = await fixture()
    await f.service.attach(f.canvas)
    const asset = (await f.dataStore.readStrict()).assetCache.items[0]!
    const mismatched = await f.library.sources.projectAssets([
      { ...asset, directorExportId: 'director-render:missing' },
      { ...asset, contentHash: 'a'.repeat(64) },
      { ...asset, mimeType: 'image/jpeg' },
      { ...asset, sizeBytes: asset.sizeBytes! + 1 },
    ])
    expect(mismatched.map(item => item.url)).toEqual([undefined, undefined, undefined, undefined])
    await writeFile((await f.library.managed.resolve(f.original.content.id)).filePath, Buffer.alloc(asset.sizeBytes!, 1))
    const [damaged] = await f.library.sources.projectAssets([asset])
    expect(damaged?.url).toBeUndefined()
    expect(f.network).not.toHaveBeenCalled()
  })
  it('rejects a retired destination before staging or mutating a legacy draft',async()=>{
    const f = await fixture(), before = await f.dataStore.readStrict()
    expect(()=>f.service.attach(f.chat)).toThrow()
    expect(await f.dataStore.readStrict()).toEqual(before)
    expect(f.network).not.toHaveBeenCalled()
  })
  it('inserts one true read-only Canvas result with the permanent assigned node ID and exact frozen source', async () => {
    const f = await fixture(), result = await f.service.attach(f.canvas)
    const workflow = await f.getCanvas('canvas-A'), node = workflow.nodes.find((node) => node.id === result.nodeId)!
    expect(node.type).toBe('imported_result'); expect(node.id).not.toMatch(/^director-node-/)
    if (node.type !== 'imported_result') throw new Error('Expected read-only imported result')
    const stored = await f.db.workbench({ type: 'getImportedSnapshot', input: { workflowId: workflow.id, snapshotId: node.data.reference.snapshotId } })
    expect(stored).toMatchObject({ sourceNodeId: node.id, directorExportId: f.exportId, mediaKind: 'image' })
    expect(stored!.outputs[0]!.content).toMatchObject({ contentId: f.original.content.id, sha256: f.original.content.sha256 })
    expect(await f.service.attach(f.canvas)).toEqual(result); expect((await f.getCanvas('canvas-A')).nodes).toHaveLength(1)
    expect((await f.getCanvas('canvas-B')).nodes).toEqual([]); expect(f.network).not.toHaveBeenCalled()
  })
  it.each([{ fault: 'loseGraph', distinctOwner: false }, { fault: 'loseImportCommit', distinctOwner: false }, { fault: 'loseGraph', distinctOwner: true }, { fault: 'loseImportCommit', distinctOwner: true }] as const)('recovers $fault with distinct owner=$distinctOwner without duplicating the Canvas node or its historical snapshot', async ({ fault, distinctOwner }) => {
    const f = await fixture('image', distinctOwner); f[fault]()
    await expect(f.service.attach(f.canvas)).rejects.toThrow('Lost')
    expect((await f.getCanvas('canvas-A')).nodes).toHaveLength(1)
    const fresh = f.make(); await fresh.recover(); const result = await fresh.attach(f.canvas)
    const workflow = await f.getCanvas('canvas-A')
    expect(workflow.nodes).toHaveLength(1); expect(workflow.nodes[0]!.id).toBe(result.nodeId)
    const snapshots = (await f.db.workbench({ type: 'listImportedSnapshots', input: { workflowId: workflow.id } })).items
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]).toMatchObject({ workflowId: workflow.id, workspaceItemId: 'canvas-A' })
    expect(workflow.projectId).toBe(distinctOwner ? 'legacy-owner-canvas-A' : 'canvas-A')
    expect(result.workspaceItemId).toBe('canvas-A')
    expect(f.reportFailure).not.toHaveBeenCalledWith('director_reference_acknowledgement_pending')
  })
  it('rejects a changed Canvas revision rather than overwriting or moving the insertion', async () => {
    const f = await fixture(), workflow = await f.getCanvas('canvas-A')
    await f.repository.applyCanvasCommand({ commandId: 'concurrent-edit', workflowId: workflow.id, expectedGraphRevision: workflow.revision, operations: [{ type: 'add_nodes', nodes: [{ id: 'draft-user-node', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Other prompt', text: 'Other edit' } }] }] })
    await expect(f.service.attach(f.canvas)).rejects.toMatchObject({ code: 'director_target_revision_conflict' })
    expect((await f.getCanvas('canvas-A')).nodes).toHaveLength(1)
  })
  it('rejects changing the destination under the same operation identity even after the original was published', async () => {
    const f = await fixture(); await f.service.attach(f.canvas)
    await expect(f.service.attach({ ...f.canvas, target: { kind: 'canvas', workspaceItemId: 'canvas-B', expectedGraphRevision: 0 } })).rejects.toMatchObject({ code: 'director_operation_conflict' })
    expect((await f.item('chat-B')).videoDraft!.composer!.videoReferences).toEqual([])
  })
  it('opens the latest existing source but makes a separately identified scene from the old export snapshot', async () => {
    const f = await fixture()
    await f.sceneService.save({ operationId: 'scene-later', sceneId: f.scene.id, expectedRevision: 1, content: { ...f.scene.content, title: 'Latest scene edits', objects: f.scene.content.objects.filter(item => item.locked) } })
    expect((await f.sceneService.openExportSource(f.exportId)).content.title).toBe('Latest scene edits')
    const copy = await f.sceneService.copyExportSource({ operationId: 'source-copy', exportId: f.exportId })
    expect(copy.content.title).toBe(f.scene.content.title); expect(copy.id).not.toBe(f.scene.id)
    expect(copy.content.objects).toHaveLength(3); expect(copy.content.objects[0]!.id).not.toBe(f.scene.content.objects[0]!.id)
    expect(copy.content.shots[0]!.cameraId).toBe(copy.content.cameras[0]!.id)
    expect(copy.derivedFrom).toEqual({ sceneId: f.scene.id, sceneRevision: 1, exportId: f.exportId })
    expect(await f.sceneService.copyExportSource({ operationId: 'source-copy', exportId: f.exportId })).toEqual(copy)
  })
  it('never silently recreates a deleted source scene; an explicit export-time copy remains available', async () => {
    const f = await fixture()
    await f.sceneService.trash({ operationId: 'trash-source', sceneId: f.scene.id, expectedRevision: 1, restore: false })
    await expect(f.sceneService.openExportSource(f.exportId)).rejects.toMatchObject({ code: 'director_scene_unavailable' })
    const copy = await f.sceneService.copyExportSource({ operationId: 'recover-export-scene', exportId: f.exportId })
    expect(copy.id).not.toBe(f.scene.id); expect(copy.deletedAt).toBeUndefined(); expect(copy.content.title).toBe('Frozen director source')
    expect((await f.db.workbench({ type: 'getDirectorScene', input: { sceneId: f.scene.id } }))!.deletedAt).toBeTruthy()
  })
})
