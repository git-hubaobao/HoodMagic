import * as admission from '../../features/generation/video/CanvasVideoCreationAdmission'
import { CanvasGenerationPreflightService } from '../../features/generation/canvas/CanvasGenerationPreflightService'
import { CanvasGenerationBindingResolver } from '../../features/generation/canvas/CanvasGenerationBindingResolver'
import { createLegacyCanvasPickBinding, ownsRetainedLegacyPick } from './CanvasLegacyPickBinding'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { createAcceptedGenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type CanvasCatalogModelCapability, type VideoTask, type WorkflowDocument, type WorkflowVideoNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasMediaWindowDraft, OpenCanvasMediaWindowRequest } from '../../../shared/ipc/canvasMediaWindow'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createLocalAssetUploadService } from '../../assets/LocalAssetUploadService'
import { subscribeVideoToolDataCommitted } from '../../persistence/VideoToolDataEvents'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { VideoAnnotationService } from '../../videos/VideoAnnotationService'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { validateCanvasReferenceChanges } from '../../workflows/CanvasReferenceValidation'
import type { CanvasFrameInputValidationDependencies } from '../../workflows/CanvasFrameInputValidation'
import { createCanvasMediaSourceResolver } from './CanvasMediaWindowSource'
import { createCanvasMediaGeneration } from './CanvasMediaWindowGeneration'

describe('pure legacy Canvas video task to retained native editing input', () => {
  it.each(['canvas', 'legacy-video-owner'])('uses actual managed bytes/local persistence/annotations and Canvas compilation, without a Chat submit or an invented native source run (owner=%s)', async workflowOwnerId => {
    const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/canvas-legacy-video-input', randomUUID())
    const generated = resolve(directory, 'generated-results/videos')
    const local = resolve(directory, 'local-assets')
    await mkdir(generated, { recursive: true })
    const originalFile = resolve(generated, 'legacy-original.mp4')
    await promisify(execFile)(bundledVideoTranscoder(), [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
      'color=c=blue:s=1280x720:r=24:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', originalFile,
    ], { windowsHide: true })
    const originalBytes = await readFile(originalFile)
    const originalHash = createHash('sha256').update(originalBytes).digest('hex')
    const dataStore = new VideoToolDataStore(resolve(directory, 'data.json'))
    const legacyRepository = new WorkflowRepository({ dataDirectory: directory, generationRuntimeV2: false })
    const original = await legacyRepository.getPrimaryWorkflow(workflowOwnerId, (id, time) => ({ ...createPrimaryWorkflow(id, time), nodes: [], edges: [] }))
    const seeded = await legacyRepository.applyCanvasCommand({
      commandId: 'seed', workflowId: original.id, expectedGraphRevision: original.revision,
      operations: [{ type: 'add_nodes', nodes: [{ id: 'source', type: 'video_generation', position: { x: 0, y: 0 },
        data: { label: 'Legacy original', modelConfigId: 'model', prompt: 'old original', resolution: '720p', ratio: '16:9', duration: 4, generateAudio: false, watermark: false, enableWebSearch: false, returnLastFrame: false } }] }],
    })
    const sourceNode = seeded.nodeIdentityAssignments[0]?.permanentNodeId
    if (!sourceNode) throw new Error('Source was not persisted.')
    const time = '2026-10-06T00:00:00.000Z', model = 'doubao-seedance-2-5-260628'
    const task: VideoTask = { id: 'pure-legacy-task', provider: 'volcengine', model, modelConfigId: 'model', status: 'succeeded',
      origin: { kind: 'workflow', projectId: workflowOwnerId, workflowId: original.id, nodeId: sourceNode, runId: 'pure-legacy-run' },
      prompt: 'old original', localFilePath: originalFile, createdAt: time, updatedAt: time, completedAt: time }
    const legacyRun: WorkflowVideoNodeRun = { mediaKind: 'video', id: 'pure-legacy-run', commandId: 'legacy-command', workflowId: original.id, nodeId: sourceNode,
      status: 'succeeded', taskId: task.id, inputFingerprint: 'legacy-fingerprint',
      inputSnapshot: { promptNodeId: sourceNode, prompt: 'old original', references: [], provider: 'volcengine', providerProfileFingerprint: 'legacy-profile', model,
        resolution: '720p', ratio: '16:9', duration: 4, generateAudio: false, watermark: false, enableWebSearch: false, returnLastFrame: false },
      request: { provider: 'volcengine', model, prompt: 'old original', mode: 'text_only', content: [{ type: 'text', text: 'old original' }], duration: 4, resolution: '720p', ratio: '16:9', generateAudio: false },
      output: { availability: 'available', localFileUrl: `hoodmagic-media://artifact/${task.id}`, createdAt: time },
      createdAt: time, updatedAt: time, completedAt: time }
    await legacyRepository.saveRun(legacyRun)
    await dataStore.transact(data => ({ ...data, workspaceItems: [{ id: 'canvas', kind: 'canvas', workflowOwnerId, title: 'Synthetic Canvas', createdAt: time, updatedAt: time, sortOrder: 0 }], tasks: [task] }))
    const repository = new WorkflowRepository({ dataDirectory: directory, generationRuntimeV2: true, legacyWorkflowRunReadEnabled: true })
    const localAssets = createLocalAssetUploadService({
      dataStore, readData: () => dataStore.readStrict(), localAssetResultsDir: local,
      dialog: { showOpenDialog: vi.fn() }, objectStorageService: {}, assetService: {}, assetLibraryRuntime: {}, resolveAssetProviderContext: vi.fn(),
    } as unknown as Parameters<typeof createLocalAssetUploadService>[0])
    const annotations = new VideoAnnotationService({ directory: resolve(local, 'video-annotations'), allowedRoots: [local, generated],
      resolveSource: async source => {
        const data = await dataStore.readStrict()
        if (source.kind === 'asset') {
          const asset = data.assetCache.items.find(item => item.id === source.assetId)
          return asset?.localFilePath && asset.contentHash ? { filePath: asset.localFilePath, contentHash: asset.contentHash } : undefined
        }
        return undefined
      },
    })
    const startCanvas = vi.fn(async (command: StartGenerationCommand) => createAcceptedGenerationRun(command, 0, {
      clock: { now: () => time }, ids: { nextId: scope => `${scope}-${randomUUID()}` },
    }))
    const nativeQueries = { getRun: vi.fn(), getArtifacts: vi.fn(async () => []), getSelection: vi.fn(), listNodeRuns: vi.fn(async () => ({ items: [] })) }
    const core = {
      readVideoToolData: () => dataStore.readStrict(), getVideoToolDataDir: () => directory,
      getLocalAssetResultsDir: () => local, getGeneratedVideoResultsDir: () => generated,
      getLocalAssetUploadService: () => localAssets, getVideoAnnotationService: () => annotations,
      getMediaConfigurationV5Service: () => ({
        listRendererGenerationRuntimeCatalog: async () => ({ models: [{ modelConfigId: 'model', mediaKind: 'video', readiness: 'ready', surfaces: { canvas: 'ready' },
          capabilities: { operations: { edit: 'ready' }, annotationEditing: true, supportedResolutions: ['720p'], supportedRatios: ['adaptive'], outputFormats: ['mp4'], durationMin: 4, durationMax: 15, inputRules: { editDurationFollowsSource: true } } }] }),
      }),
    } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => repository, getGenerationRuntimeHost: () => ({ queries: nativeQueries, startCanvas }) } as unknown as MainWorkflowRuntime
    const resolveSource = createCanvasMediaSourceResolver({ core, workflows })
    const request: OpenCanvasMediaWindowRequest = { workspaceItemId: 'canvas', workflowId: original.id, nodeId: sourceNode,
      source: { kind: 'video_task', taskId: task.id }, target: { kind: 'derived' }, initialMode: 'edit' }
    const source = await resolveSource(request)
    expect(source.primarySource?.kind).toBe('asset')
    if (source.primarySource?.kind !== 'asset') throw new Error('Legacy source was not retained as a legal native input.')
    const retained = (await dataStore.readStrict()).assetCache.items.find(item => item.id === (source.primarySource as { assetId: string }).assetId)
    expect(retained).toMatchObject({ assetType: 'Video', libraryKind: 'local', contentHash: originalHash, localAssetOwner: { kind: 'canvas_input', workspaceItemId: 'canvas' },
      videoInputMediaFacts: { width: 1280, height: 720, durationSeconds: 4, framesPerSecond: 24 } })
    expect(await readFile(retained!.localFilePath!)).toEqual(originalBytes)
    expect(await repository.getWorkflow(original.id)).toEqual(seeded.workflow)
    expect(nativeQueries.getArtifacts).not.toHaveBeenCalled()
    // The Runtime synchronizes open sessions when the real data store commits.
    // Bound the observer to expose re-entrant no-op writes without leaving a loop
    // running after a red assertion. These are real store/materializer/resolver
    // calls, not a mocked persistence counter.
    let commits = 0
    const observed = new Set<Promise<unknown>>()
    const unsubscribe = subscribeVideoToolDataCommitted(path => {
      if (path !== dataStore.dataPath) return
      commits++
      if (commits >= 3) return
      const synchronization = resolveSource(request)
      observed.add(synchronization)
      void synchronization.finally(() => observed.delete(synchronization))
    })
    try {
      const again = await resolveSource(request)
      while (observed.size) await Promise.all([...observed])
      expect(again.primarySource).toEqual(source.primarySource)
      expect(commits, 'already retained legacy input must not self-trigger Runtime synchronization').toBe(0)
    } finally {
      unsubscribe()
      await Promise.all([...observed])
    }
    const frame = await annotations.capture({ source: source.primarySource, timestamp: 1 })
    const annotation = await annotations.save({ source: source.primarySource, keyframes: [{ frameId: frame.id,
      objects: [{ id: 'mark', type: 'rectangle', color: '#ff0000', width: 0.01, points: [{ x: 0.1, y: 0.1 }, { x: 0.8, y: 0.8 }] }] }], editRange: { startSeconds: 1, endSeconds: 3 } })
    const draft: CanvasMediaWindowDraft = { kind: 'video', operationDraft: { source: source.primarySource, modelConfigId: 'model', prompt: 'edit exact legacy pixels',
      duration: -1, resolution: '720p', aspectRatio: 'adaptive', direction: 'forward', outputFormat: 'mp4', annotationDocument: annotation, editRange: { startSeconds: 1, endSeconds: 3 } } }
    const capability: CanvasCatalogModelCapability = { providerId: 'profile', modelId: model, modelConfigId: 'model', outputMediaKind: 'video', acceptedInputMediaKinds: ['video', 'image'], videoOperations: { reference: 'ready', edit: 'ready' }, annotationEditing: true }
    const generation = createCanvasMediaGeneration({ core, workflows, resolveSource, resolveCapability: async () => capability })
    const result = await generation.submit(request, source, draft, { commandId: 'edit-run', graphCommandId: 'edit-graph', targetNodeId: 'derived' })
    const command = startCanvas.mock.calls[0]?.[0]
    expect(command?.owner).toEqual({ kind: 'canvas', workspaceItemId: 'canvas', workflowId: original.id, nodeId: result.nodeId })
    expect(command?.configurationSnapshot).toMatchObject({ primarySource: source.primarySource, annotationDocument: annotation, generationMode: 'edit' })
    expect(command?.inputSnapshot.references).toEqual([expect.objectContaining({ kind: 'asset', assetId: retained!.id, contentIdentity: `sha256:${originalHash}`, contentHash: originalHash, mediaKind: 'video' })])
    expect((await annotations.prepare(annotation, source.primarySource)).frames).toHaveLength(1)
    const existing = await resolveSource({ ...request, target: { kind: 'existing', nodeId: result.nodeId! } })
    expect(existing.initialDraft).toMatchObject({ kind: 'video', operationDraft: { source: source.primarySource, annotationDocument: annotation } })
    expect((await dataStore.readStrict()).tasks).toEqual([task])
    expect((await dataStore.readStrict()).assetCache.items).toHaveLength(1)
    await dataStore.transact(data => ({ ...data, assetCache: { ...data.assetCache,
      items: data.assetCache.items.map(asset => asset.id === retained!.id
        ? { ...asset, localAssetOwner: { ...asset.localAssetOwner!, workspaceItemId: 'foreign-canvas' } } : asset),
    } }))
    await expect(resolveSource(request)).rejects.toThrow(/retained.*pinned owner/i)
    expect((await dataStore.readStrict()).assetCache.items[0]?.localAssetOwner?.workspaceItemId).toBe('foreign-canvas')
    await dataStore.transact(data => ({ ...data, assetCache: { ...data.assetCache, items: [retained!] } }))
    const changedRetained = Buffer.from(originalBytes)
    changedRetained[changedRetained.length - 1] = changedRetained[changedRetained.length - 1]! ^ 0xff
    await writeFile(retained!.localFilePath!, changedRetained)
    try {
      await expect(resolveSource(request)).rejects.toThrow(/retained.*pinned owner/i)
      expect(await readFile(retained!.localFilePath!)).toEqual(changedRetained)
    } finally {
      await writeFile(retained!.localFilePath!, originalBytes)
    }
    const beforePick = await repository.getWorkflow(original.id)
    const pickedGraph = await repository.applyCanvasCommand({commandId:'legacy-result-proxy',workflowId:original.id,expectedGraphRevision:beforePick.revision,operations:[{type:'add_nodes',nodes:[{id:'legacy-result',type:'video_result',position:{x:400,y:200},data:{name:'Legacy fixed video',source:{kind:'video_task',taskId:task.id},snapshot:{availability:'available',localFileUrl:`hoodmagic-media://artifact/${task.id}`,createdAt:time}}}]}]})
    const proxyId=pickedGraph.nodeIdentityAssignments[0]!.permanentNodeId
    const preparePick=createLegacyCanvasPickBinding(core,workflows)
    const pickRequest={workspaceItemId:'canvas',workflowId:original.id,nodeId:proxyId,expectedGraphRevision:pickedGraph.workflow.revision}
    const picked=await preparePick(pickRequest)
    expect(picked.mode).toBe('asset')
    if(picked.mode!=='asset')throw Error('Expected retained asset')
    const pickedAsset=(await dataStore.readStrict()).assetCache.items.find(asset=>asset.id===picked.assetId)!
    expect(ownsRetainedLegacyPick(pickedGraph.workflow,pickedGraph.workflow.nodes.find(node=>node.id===proxyId)!,pickedAsset,'canvas')).toBe(true)
    expect(pickedGraph.workflow.projectId).toBe(workflowOwnerId)
    expect(await readFile(pickedAsset.localFilePath!)).toEqual(originalBytes)
    expect(await preparePick(pickRequest)).toEqual(picked)
    expect(await repository.getWorkflow(original.id)).toEqual(pickedGraph.workflow)
    await expect(preparePick({...pickRequest,expectedGraphRevision:0})).rejects.toThrow('changed')
    const connected: WorkflowDocument = {
      ...pickedGraph.workflow,
      nodes: pickedGraph.workflow.nodes.map(node => {
        if (node.id !== result.nodeId || node.type !== 'video_generation') return node
        const { primarySource: _source, sourceAsset: _asset, annotationDocument: _annotation, editRange: _range, ...data } = node.data
        return { ...node, data: { ...data, functionMode: 'video_extender', generationMode: 'extend', extendDirection: 'forward', duration: 5 } }
      }),
      edges: [{ id: 'legacy-pick', sourceNodeId: proxyId, sourceHandle: 'video', targetNodeId: result.nodeId!, targetHandle: 'referenceVideos', order: 0, binding: picked }],
    }
    const resolveWorkspace = vi.fn(async () => 'canvas' as string | undefined)
    const validation: CanvasFrameInputValidationDependencies = {
      resolveCanvasWorkspaceItemId: resolveWorkspace,
      getRun: async () => undefined, getArtifacts: async () => [],
      getAsset: async id => (await dataStore.readStrict()).assetCache.items.find(asset => asset.id === id),
      verifyAssetIdentity: async (_workflowId, id) => id === picked.assetId ? `sha256:${originalHash}` : undefined,
      verifyArtifactIdentity: async () => undefined,
    }
    await expect(validateCanvasReferenceChanges(pickedGraph.workflow, connected, validation)).resolves.toBeUndefined()
    expect(resolveWorkspace).toHaveBeenCalledWith(workflowOwnerId)
    resolveWorkspace.mockResolvedValueOnce(undefined)
    await expect(validateCanvasReferenceChanges(pickedGraph.workflow, connected, validation)).rejects.toThrow('belong')
    resolveWorkspace.mockResolvedValueOnce('foreign-canvas')
    await expect(validateCanvasReferenceChanges(pickedGraph.workflow, connected, validation)).rejects.toThrow('belong')
    const preflight=new CanvasGenerationPreflightService({getWorkflow:async()=>JSON.parse(JSON.stringify(connected)),resolveCatalogCapability:async()=>capability,bindings:new CanvasGenerationBindingResolver({queries:nativeQueries as never}),resolveStaticAssetContentIdentity:async({assetId})=>assetId===picked.assetId?`sha256:${originalHash}`:undefined,resolveAssetMediaKind:async()=> 'video'})
    const identity = {workflowId:original.id,nodeId:result.nodeId!,expectedWorkflowRevision:connected.revision}
    expect(await preflight.preflight(identity)).toMatchObject({ok:false,diagnostics:[{code:'invalid_request'}]})
    // The old extension graph must still resolve its original pinned bytes below product admission.
    const historical = vi.spyOn(admission,'canvasVideoCreationDenial').mockReturnValueOnce(undefined)
    const checked = await preflight.preflight(identity)
    historical.mockRestore()
    expect(checked.diagnostics).toEqual([])
    expect(checked.snapshot?.references).toEqual([expect.objectContaining({source:{kind:'asset',assetId:picked.assetId},bindingMode:'pinned',contentIdentity:`sha256:${originalHash}`})])
    const beforeInvalid = await repository.getWorkflow(original.id)
    await dataStore.transact(data => ({ ...data, tasks: data.tasks.map(item => ({ ...item, origin: { kind: 'quick_generate' as const, conversationId: 'chat-other' } })) }))
    await expect(generation.submit(request, source, draft, { commandId: 'forged-run', graphCommandId: 'forged-graph', targetNodeId: 'unrelated' })).rejects.toThrow(/belong/i)
    expect(await repository.getWorkflow(original.id)).toEqual(beforeInvalid)
    expect(startCanvas).toHaveBeenCalledTimes(1)
  }, 20000)
})
