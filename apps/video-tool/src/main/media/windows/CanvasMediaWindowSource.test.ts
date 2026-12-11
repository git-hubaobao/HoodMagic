import { createLegacyCanvasPickBinding } from './CanvasLegacyPickBinding'
import { ManagedImageInputStore, ManagedImageInputStoreError } from '../../features/generation/image/ManagedImageInputStore'
import { describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { createHash } from 'node:crypto'
import { createCanvasMediaSourceResolver } from './CanvasMediaWindowSource'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { OpenCanvasMediaWindowRequest } from '../../../shared/ipc/canvasMediaWindow'
vi.mock('../../assets/VideoInputMediaFacts', () => ({ inspectVideoInputFile: vi.fn(async () => ({ mimeType: 'video/mp4', sizeBytes: 5, width: 12, height: 8, durationSeconds: 2 })) }))
vi.mock('../../assets/LocalAssetUploadByteVerification', () => ({ sha256LocalFile: vi.fn(async (file: string) => {
  const { readFile } = await import('node:fs/promises')
  return createHash('sha256').update(await readFile(file)).digest('hex')
}) }))
describe('Canvas source authority', () => {
  async function fixture(workflowOwnerId = 'canvas') {
    const bytes = await sharp({ create: { width: 8, height: 12, channels: 4, background: '#abcdef' } }).png().toBuffer()
    const hash = createHash('sha256').update(bytes).digest('hex')
    const workflow = { id: 'wf', projectId: workflowOwnerId, revision: 3, nodes: [{ id: 'source', type: 'image_generation', data: {} }], edges: [] }
    const run = { id: 'v1', workflowId: 'wf', nodeId: 'source', status: 'succeeded', mediaKind: 'image', owner: { kind: 'canvas', workspaceItemId: 'canvas', workflowId: 'wf', nodeId: 'source' }, artifactIds: ['artifact-v1'], inputSnapshot: { prompt: 'V1' }, configurationSnapshot: { modelConfigId: 'model' } }
    const artifact = { id: 'artifact-v1', workflowId: 'wf', runId: 'v1', nodeId: 'source', mediaKind: 'image', availability: 'available', contentIdentity: `sha256:${hash}`, metadata: { contentHash: hash } }
    const data = { workspaceItems: [{ id: 'canvas', kind: 'canvas', workflowOwnerId }], imageTasks: [], imageArtifacts: [], tasks: [], assetCache: { items: [] } }
    const legacyRuns = new Map<string, any>()
    const core = { readVideoToolData: async () => data, getVideoToolDataDir: () => 'tmp/not-used', getImageReferenceStagingService: () => ({ readOwnedArtifact: async () => bytes }) } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => ({ getWorkflow: async () => workflow, getRun: async (_workflow: string, id: string) => legacyRuns.get(id) }), getGenerationRuntimeHost: () => ({ queries: { getRun: async () => run, getArtifacts: async () => [artifact], getSelection: async () => ({ runId: 'v3', artifactId: 'artifact-v3' }) } }) } as unknown as MainWorkflowRuntime
    const resolve = createCanvasMediaSourceResolver({ core, workflows, readGenerationImage: async () => bytes })
    const request: OpenCanvasMediaWindowRequest = { workspaceItemId: 'canvas', workflowId: 'wf', nodeId: 'source', source: { kind: 'generation_artifact', runId: 'v1', artifactId: 'artifact-v1' }, target: { kind: 'derived' }, initialMode: 'preview' }
    return { resolve, request, workflow, run, artifact, data, hash, core, workflows, legacyRuns, bytes }
  }
  async function cloudFixture() {
    const f = await fixture()
    const asset = {
      id: 'cloud-original', name: 'Cloud image', assetType: 'Image', status: 'Active',
      libraryKind: 'public_url', sourceType: 'remote', contentHash: f.hash,
      assetUrl: 'https://cloud-original.invalid/image.png', mimeType: 'image/png', sizeBytes: f.bytes.length,
    }
    Object.assign(f.workflow.nodes[0]!, { type: 'image_asset', data: { assetId: asset.id } })
    f.data.assetCache.items.push(asset as never)
    const authoritative = { id: asset.id, name: asset.name, assetType: 'Image', status: 'Active',
      contentHash: f.hash, contentIdentity: `sha256:${f.hash}`, remoteUrl: asset.assetUrl,
      mimeType: 'image/png', sizeBytes: f.bytes.length }
    const descriptor = { inputId: f.hash, contentHash: f.hash, contentIdentity: `sha256:${f.hash}`,
      mimeType: 'image/png', width: 8, height: 12, sizeBytes: f.bytes.length }
    const read = vi.fn(async () => ({ descriptor, bytes: f.bytes }))
    const persist = vi.fn(async () => ({ inputId: f.hash }))
    const authority = vi.fn(async () => authoritative)
    Object.assign(f.core, { resolveManagedImageInput: read, resolveAuthoritativeImageAsset: authority,
      getImageGenerationRuntime: () => ({ persistInput: persist }) })
    const request = { ...f.request, source: { kind: 'asset' as const, assetId: asset.id } }
    return { ...f, asset, authoritative, descriptor, read, persist, authority, request,
      resolver: createCanvasMediaSourceResolver({ core: f.core, workflows: f.workflows }) }
  }
  it('read-only tool preparation never downloads or registers a cold cloud original', async () => {
    const f = await cloudFixture()
    f.read.mockRejectedValue(new ManagedImageInputStoreError('managed_image_input_missing'))
    const readOnly = createCanvasMediaSourceResolver({ core: f.core, workflows: f.workflows, allowInputPersistence: false })
    await expect(readOnly(f.request)).rejects.toThrow(/Retain the exact image original/)
    expect(f.persist).not.toHaveBeenCalled()
  })
  it('read-only tool preparation uses an already retained exact cloud original', async () => {
    const f = await cloudFixture()
    const readOnly = createCanvasMediaSourceResolver({ core: f.core, workflows: f.workflows, allowInputPersistence: false })
    expect(await readOnly(f.request)).toMatchObject({ revision: f.hash, width: 8, height: 12 })
    expect(f.persist).not.toHaveBeenCalled()
  })
  it('opens a transferred sha256-only image into the existing editor and verifies the original bytes', async () => {
    const f = await fixture()
    f.artifact.metadata = { sha256: f.hash } as never
    f.workflow.nodes.push({ id:'editor',type:'image_generation',data:{functionMode:'image_editor'} } as never)
    f.workflow.edges.push({id:'edge',sourceNodeId:'source',sourceHandle:'image',targetNodeId:'editor',targetHandle:'referenceImages',order:0,binding:{mode:'pinned',sourceNodeId:'source',runId:'v1',artifactId:'artifact-v1'}} as never)
    const request = {...f.request,target:{kind:'existing' as const,nodeId:'editor'}}
    expect(await f.resolve(request)).toMatchObject({revision:f.hash,width:8,height:12,initialDraft:{kind:'image'}})
    Object.assign(f.artifact.metadata,{contentHash:'b'.repeat(64)})
    await expect(f.resolve(request)).rejects.toThrow(/identity/i)
  })
  it('opens the old fixed asset after an in-place replacement without changing its existing target',async()=>{
    const f=await fixture()
    Object.assign(f.workflow.nodes[0]!,{type:'image_asset',data:{assetId:'new-upload'}})
    f.workflow.nodes.push({id:'editor',type:'image_generation',data:{functionMode:'image_editor'}} as never)
    f.workflow.edges.push({id:'edge',sourceNodeId:'source',sourceHandle:'image',targetNodeId:'editor',targetHandle:'referenceImages',order:0,binding:{mode:'asset',sourceNodeId:'source',assetId:'old-upload'}} as never)
    f.data.assetCache.items.push({id:'old-upload',status:'Active',assetType:'Image',contentHash:f.hash} as never)
    Object.assign(f.core,{getImageGenerationRuntime:()=>({persistInput:async()=>({inputId:f.hash})}),resolveManagedImageInput:async()=>({bytes:f.bytes})})
    expect(await f.resolve({...f.request,source:{kind:'asset',assetId:'old-upload'},target:{kind:'existing',nodeId:'editor'}})).toMatchObject({revision:f.hash,initialDraft:{kind:'image'}})
  })
  it('previews a local library image from its verified owned original without copying it into generation inputs', async () => {
    const f = await fixture()
    Object.assign(f.workflow.nodes[0]!, { type: 'image_asset', data: { assetId: 'local-image' } })
    f.data.assetCache.items.push({
      id: 'local-image', name: 'Uploaded image', assetType: 'Image', status: 'Active',
      libraryKind: 'local', sourceType: 'local_file', assetUrl: 'hoodmagic-image://artifact/local-image',
      contentHash: f.hash, mimeType: 'image/png',
      sizeBytes: f.bytes.length,
    } as never)
    const original = { id: 'local-image', contentHash: f.hash, contentIdentity: `sha256:${f.hash}`,
      mimeType: 'image/png', sizeBytes: f.bytes.length }
    const persistInput = vi.fn(async () => ({ inputId: f.hash }))
    const resolveManagedImageInput = vi.fn(async () => ({ bytes: f.bytes }))
    const readOwnedArtifact = vi.fn(async () => f.bytes)
    Object.assign(f.core, { lookupImageArtifact: vi.fn(async () => original),
      getImageReferenceStagingService: () => ({ readOwnedArtifact }),
      getImageGenerationRuntime: () => ({ persistInput }), resolveManagedImageInput })
    const request = { ...f.request, source: { kind: 'asset' as const, assetId: 'local-image' } }
    const resolver = createCanvasMediaSourceResolver({ core: f.core, workflows: f.workflows })
    for (let i = 0; i < 2; i++) {
      expect(await resolver(request)).toMatchObject({
        kind: 'image', revision: f.hash, width: 8, height: 12,
        mediaUrl: 'hoodmagic-image://artifact/local-image',
      })
    }
    expect(readOwnedArtifact).toHaveBeenCalledTimes(2)
    expect(persistInput).not.toHaveBeenCalled()
    expect(resolveManagedImageInput).not.toHaveBeenCalled()
    original.contentHash = 'b'.repeat(64)
    await expect(resolver(request)).rejects.toThrow(/identity/i)
    original.contentHash = f.hash
    readOwnedArtifact.mockResolvedValueOnce(Buffer.from('tampered'))
    await expect(resolver(request)).rejects.toThrow(/identity/i)
    Object.assign(f.data.assetCache.items[0]!, { status: 'Deleted' })
    await expect(resolver(request)).rejects.toThrow(/verified/i)
  })
  it('keeps imported local images on the managed protocol supported by their nested original storage', async () => {
    const f = await fixture()
    Object.assign(f.workflow.nodes[0]!, { type: 'image_asset', data: { assetId: 'imported-image' } })
    f.data.assetCache.items.push({
      id: 'imported-image', name: 'Imported image', assetType: 'Image', status: 'Active',
      libraryKind: 'local', sourceType: 'local_file', contentHash: f.hash,
      assetUrl: `hoodmagic-workbench://content/${f.hash}.png`,
    } as never)
    const persistInput = vi.fn(async () => ({ inputId: f.hash }))
    const lookupImageArtifact = vi.fn()
    Object.assign(f.core, { lookupImageArtifact, getImageGenerationRuntime: () => ({ persistInput }),
      resolveManagedImageInput: async () => ({ bytes: f.bytes }) })
    expect(await createCanvasMediaSourceResolver({ core: f.core, workflows: f.workflows })({
      ...f.request, source: { kind: 'asset', assetId: 'imported-image' },
    })).toMatchObject({ kind: 'image', mediaUrl: `hoodmagic-image://generation-content/${f.hash}` })
    expect(persistInput).toHaveBeenCalledExactlyOnceWith({ kind: 'asset', assetId: 'imported-image' })
    expect(lookupImageArtifact).not.toHaveBeenCalled()
  })
  it('opens an existing cloud image from its verified managed original while its download is unavailable', async () => {
    const f = await fixture()
    Object.assign(f.workflow.nodes[0]!, { type: 'image_asset', data: { assetId: 'cloud-image' } })
    const asset = {
      id: 'cloud-image', name: 'Existing cloud image', assetType: 'Image', status: 'Active',
      libraryKind: 'public_url', sourceType: 'remote', contentHash: f.hash,
      assetUrl: 'https://existing-cloud-image.invalid/original.png', mimeType: 'image/png', sizeBytes: f.bytes.length,
    }
    f.data.assetCache.items.push(asset as never)
    const authoritative = { id: asset.id, name: asset.name, assetType: 'Image', status: 'Active',
      remoteUrl: asset.assetUrl, contentHash: f.hash, contentIdentity: `sha256:${f.hash}`,
      mimeType: 'image/png', sizeBytes: f.bytes.length }
    const persistInput = vi.fn(async () => { throw Error('remote_download_failed') })
    const resolveManagedImageInput = vi.fn(async () => ({ bytes: f.bytes,
      descriptor: { inputId: f.hash, contentHash: f.hash, contentIdentity: `sha256:${f.hash}`,
        mimeType: 'image/png', width: 8, height: 12, sizeBytes: f.bytes.length } }))
    const resolveAuthoritativeImageAsset = vi.fn(async () => authoritative)
    Object.assign(f.core, { resolveAuthoritativeImageAsset,
      getImageGenerationRuntime: () => ({ persistInput }), resolveManagedImageInput })
    const request = { ...f.request, source: { kind: 'asset' as const, assetId: asset.id } }
    const resolver = createCanvasMediaSourceResolver({ core: f.core, workflows: f.workflows })
    for (let i = 0; i < 2; i++) {
      expect(await resolver(request)).toMatchObject({
        kind: 'image', revision: f.hash, width: 8, height: 12,
        mediaUrl: `hoodmagic-image://generation-content/${f.hash}`,
      })
    }
    expect(resolveAuthoritativeImageAsset).toHaveBeenCalledTimes(2)
    expect(resolveManagedImageInput).toHaveBeenCalledTimes(2)
    expect(persistInput).not.toHaveBeenCalled()
    Object.assign(authoritative, { contentHash: 'b'.repeat(64) })
    await expect(resolver(request)).rejects.toThrow(/identity/i)
    expect(persistInput).not.toHaveBeenCalled()
    Object.assign(authoritative, { contentHash: f.hash })
    resolveManagedImageInput.mockResolvedValueOnce({ bytes: Buffer.from('tampered'), descriptor: {} as never })
    await expect(resolver(request)).rejects.toThrow()
    expect(persistInput).not.toHaveBeenCalled()
    Object.assign(asset, { status: 'Deleted' })
    await expect(resolver(request)).rejects.toThrow(/verified/i)
  })
  it('downloads a cloud image only when its managed original is genuinely missing and pins the expected hash', async () => {
    const f = await cloudFixture()
    f.read.mockRejectedValueOnce(new ManagedImageInputStoreError('managed_image_input_missing'))
    expect(await f.resolver(f.request)).toMatchObject({ kind: 'image', revision: f.hash })
    expect(f.persist).toHaveBeenCalledExactlyOnceWith({ kind: 'asset', assetId: f.asset.id })
    expect(f.read).toHaveBeenNthCalledWith(1, f.hash)
    expect(f.read).toHaveBeenNthCalledWith(2, f.hash)
  })
  it('rejects changed cloud download bytes without resolving or rebinding a different content address', async () => {
    const f = await cloudFixture()
    f.read.mockRejectedValueOnce(new ManagedImageInputStoreError('managed_image_input_missing'))
    f.persist.mockResolvedValueOnce({ inputId: 'b'.repeat(64) })
    await expect(f.resolver(f.request)).rejects.toThrow(/identity/i)
    expect(f.read).toHaveBeenCalledExactlyOnceWith(f.hash)
  })
  it.each(['managed_image_input_tampered', 'managed_image_input_invalid'] as const)(
    'does not conceal %s behind a new cloud download',
    async code => {
      const f = await cloudFixture()
      f.read.mockRejectedValueOnce(new ManagedImageInputStoreError(code))
      await expect(f.resolver(f.request)).rejects.toThrow(code)
      expect(f.persist).not.toHaveBeenCalled()
    },
  )
  it.each(['mimeType', 'sizeBytes', 'contentIdentity', 'inputId'] as const)(
    'rejects retained cloud content with mismatched %s without downloading',
    async field => {
      const f = await cloudFixture()
      Object.assign(f.descriptor, { [field]: field === 'sizeBytes' ? f.bytes.length + 1 : 'invalid' })
      await expect(f.resolver(f.request)).rejects.toThrow(/identity/i)
      expect(f.persist).not.toHaveBeenCalled()
    },
  )
  it('rechecks cloud asset authority before reading retained bytes and rejects a changed URL or owner', async () => {
    const f = await cloudFixture()
    f.authoritative.remoteUrl = 'https://different-cloud-original.invalid/image.png'
    await expect(f.resolver(f.request)).rejects.toThrow(/identity/i)
    expect(f.read).not.toHaveBeenCalled()
    f.authoritative.remoteUrl = f.asset.assetUrl
    await expect(f.resolver({ ...f.request, workspaceItemId: 'another-canvas' })).rejects.toThrow()
    expect(f.read).not.toHaveBeenCalled()
  })
  it.each(['canvas', 'legacy-media-owner'])('resolves exact V1 while the active selection is V3, with independently validated image dimensions (owner=%s)', async workflowOwnerId => {
    const f = await fixture(workflowOwnerId), resolved = await f.resolve(f.request)
    expect(resolved.revision).toBe(f.hash); expect(resolved.width).toBe(8); expect(resolved.height).toBe(12)
    expect(resolved.mediaUrl).toContain('generation-content'); expect(resolved.kind).toBe('image')
  })
  it('rejects Chat-owned or cross-node/workflow artifacts before reading original bytes', async () => {
    const f = await fixture()
    f.run.owner = { kind: 'chat', workspaceItemId: 'canvas', messageId: 'source' } as never
    await expect(f.resolve(f.request)).rejects.toThrow(/belong/i)
    f.run.owner = { kind: 'canvas', workspaceItemId: 'canvas', workflowId: 'wf', nodeId: 'source' }
    f.artifact.nodeId = 'other'; await expect(f.resolve(f.request)).rejects.toThrow()
  })
  it.each(['canvas', 'legacy-media-owner'])('reads an older ownerless native Canvas run only with its authoritative graph execution identity (owner=%s)', async workflowOwnerId => {
    const f = await fixture(workflowOwnerId)
    Object.assign(f.run, { owner: undefined, graphSnapshot: { workflowId: 'wf', targetNodeId: 'source' } })
    expect((await f.resolve(f.request)).kind).toBe('image')
    Object.assign(f.run, { graphSnapshot: undefined })
    await expect(f.resolve(f.request)).rejects.toThrow()
  })
  it('rejects project membership spoofing and arbitrary unbound asset identities', async () => {
    const f = await fixture()
    await expect(f.resolve({ ...f.request, workspaceItemId: 'other' })).rejects.toThrow()
    await expect(f.resolve({ ...f.request, source: { kind: 'asset', assetId: 'unrelated' } })).rejects.toThrow()
  })
  it('rejects removed, changed and ambiguous native Canvas ownership before resolving originals', async () => {
    const f = await fixture('legacy-media-owner')
    const original = structuredClone(f.data.workspaceItems[0]!)
    f.data.workspaceItems.length = 0
    await expect(f.resolve(f.request)).rejects.toThrow()
    f.data.workspaceItems.push({ ...original, workflowOwnerId: 'foreign-owner' })
    await expect(f.resolve(f.request)).rejects.toThrow()
    f.data.workspaceItems.splice(0, 1, original, { ...original, id: 'another-task' })
    await expect(f.resolve(f.request)).rejects.toThrow()
  })
  it('rejects changed original bytes and existing target type/source mismatches', async () => {
    const f = await fixture(); f.artifact.contentIdentity = `sha256:${'b'.repeat(64)}`
    await expect(f.resolve(f.request)).rejects.toThrow()
    f.artifact.contentIdentity = `sha256:${f.hash}`
    await expect(f.resolve({ ...f.request, target: { kind: 'existing', nodeId: 'source' } })).rejects.toThrow(/target/i)
  })
  it('opens a positively pinned preexisting image_editor before its first durable image/mask invocation without mutating it', async () => {
    const f = await fixture()
    const target = { id: 'editor', type: 'image_generation', data: { functionMode: 'image_editor', modelConfigId: 'model', prompt: 'saved editor prompt', size: '1024x1024', quality: 'auto', outputFormat: 'png', imageEditorSource: { sourceNodeId: 'source', edgeId: 'input', runId: 'v1', artifactId: 'artifact-v1' } } }
    f.workflow.nodes.push(target as never)
    f.workflow.edges.push({ id: 'input', sourceNodeId: 'source', sourceHandle: 'image', targetNodeId: 'editor', targetHandle: 'referenceImages', order: 0, binding: { mode: 'pinned', sourceNodeId: 'source', runId: 'v1', artifactId: 'artifact-v1' } } as never)
    const before = structuredClone(f.workflow)
    const request = { ...f.request, target: { kind: 'existing' as const, nodeId: 'editor' } }
    expect(await f.resolve(request)).toMatchObject({ initialDraft: { kind: 'image', prompt: 'saved editor prompt' }, targetFingerprint: expect.any(String) })
    expect(f.workflow).toEqual(before)
    target.data.imageEditorSource.artifactId = 'another'
    await expect(f.resolve(request)).rejects.toThrow(/fixed source/i)
  })
  it('opens an adopted upload through the actual image-generation branch and rejects another source', async () => {
    const f = await fixture()
    Object.assign(f.workflow.nodes[0]!.data, { sourceAsset: { assetId: 'upload' } })
    f.workflow.nodes.push({ id: 'editor', type: 'image_generation', data: { functionMode: 'image_editor' } } as never)
    f.workflow.edges.push({ id: 'edge', sourceNodeId: 'source', sourceHandle: 'image', targetNodeId: 'editor', targetHandle: 'referenceImages', order: 0 } as never)
    f.data.assetCache.items.push({ id: 'upload', status: 'Active', assetType: 'Image', contentHash: f.hash } as never)
    Object.assign(f.core, { getImageGenerationRuntime: () => ({ persistInput: async () => ({ inputId: f.hash }) }), resolveManagedImageInput: async () => ({ bytes: f.bytes }) })
    const request = { ...f.request, source: { kind: 'asset' as const, assetId: 'upload' }, target: { kind: 'existing' as const, nodeId: 'editor' } }
    expect((await f.resolve(request)).revision).toBe(f.hash)
    ;(f.workflow.edges[0] as any).sourceNodeId = 'unrelated'
    await expect(f.resolve(request)).rejects.toThrow(/fixed source/i)
  })
  it('accepts only the pinned Canvas-owned legacy image_result artifact, never a Chat artifact snapshot', async () => {
    const f = await fixture()
    const origin = { kind: 'workflow', workflowId: 'wf', nodeId: 'source', runId: 'legacy-run' }
    f.data.imageTasks.push({ id: 'legacy-task', request: { origin, prompt: 'V1', modelConfigId: 'model' }, result: { artifactIds: ['legacy-image'] } } as never)
    f.data.imageArtifacts.push({ id: 'legacy-image', taskId: 'legacy-task', outputId: 'out-1', contentHash: f.hash } as never)
    f.legacyRuns.set('legacy-run', { id: 'legacy-run', workflowId: 'wf', nodeId: 'source', status: 'succeeded', mediaKind: 'image', output: { artifacts: [{ source: { artifactId: 'legacy-image', outputId: 'out-1' } }] } })
    const proxy = { id: 'result', type: 'image_result', data: { source: { kind: 'image_node_run', workflowId: 'wf', runId: 'legacy-run', artifactId: 'legacy-image', outputId: 'out-1' }, snapshot: { id: 'legacy-image', taskId: 'legacy-task', outputId: 'out-1' } } }
    f.workflow.nodes.push(proxy as never)
    const request = { ...f.request, nodeId: 'result', source: { kind: 'image_artifact' as const, artifactId: 'legacy-image' } }
    expect((await f.resolve(request)).revision).toBe(f.hash)
    Object.assign(f.workflow.nodes[0]!.data, { selectedRunId: 'legacy-run', selectedOutputId: 'out-1' })
    f.workflow.nodes.push({ id: 'editor', type: 'image_generation', data: { functionMode: 'image_editor' } } as never)
    f.workflow.edges.push({ id: 'edge', sourceNodeId: 'source', sourceHandle: 'image', targetNodeId: 'editor', targetHandle: 'referenceImages', order: 0 } as never)
    expect((await f.resolve({ ...request, nodeId: 'source', target: { kind: 'existing', nodeId: 'editor' } })).revision).toBe(f.hash)
    Object.assign(f.workflow.nodes[0]!.data, { selectedOutputId: 'different' })
    await expect(f.resolve({ ...request, nodeId: 'source', target: { kind: 'existing', nodeId: 'editor' } })).rejects.toThrow(/fixed source/i)
    proxy.data.source.outputId = 'other'
    await expect(f.resolve(request)).rejects.toThrow()
    proxy.data.source.outputId = 'out-1'
    const { resolve: resolvePath } = await import('node:path')
    const { randomUUID } = await import('node:crypto')
    const { materializePromotedGenerationAsset } = await import('../../assets/LocalAssetPromotionMaterializer')
    const directory=resolvePath(import.meta.dirname,'../../../../../..','tmp/legacy-image-pick',randomUUID())
    const store=new ManagedImageInputStore(directory)
    Object.assign(f.core,{getImageGenerationRuntime:()=>({persistInput:async(input:any)=>({kind:'managed_input',...await store.put(input.bytes,{expectedMimeType:input.expectedMimeType})})}),resolveManagedImageInput:(id:string)=>store.resolve(id),getLocalAssetUploadService:()=>({materializePromotedGenerationAsset:(asset:any)=>materializePromotedGenerationAsset({asset,localAssetResultsDir:directory,upsertManagedAsset:async retained=>{f.data.assetCache.items.push(retained as never);return retained},removeManagedFile:async()=>{}})})})
    const preparePick=createLegacyCanvasPickBinding(f.core,f.workflows)
    const picked=await preparePick({workspaceItemId:'canvas',workflowId:'wf',nodeId:'result',expectedGraphRevision:3})
    expect(picked).toMatchObject({mode:'asset',sourceNodeId:'result'})
    expect(f.data.assetCache.items).toHaveLength(1)
    expect(await preparePick({workspaceItemId:'canvas',workflowId:'wf',nodeId:'result',expectedGraphRevision:3})).toEqual(picked)
    expect(f.data.assetCache.items).toHaveLength(1)
    Object.assign(origin, { kind: 'chat', workspaceItemId: 'canvas' })
    await expect(f.resolve(request)).rejects.toThrow(/belong/i)
  })
  it('accepts a legacy video_result only through its pinned successful Canvas run/task', async () => {
    const f = await fixture()
    const { mkdir, writeFile } = await import('node:fs/promises')
    const { resolve } = await import('node:path')
    const { randomUUID } = await import('node:crypto')
    const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/canvas-media-source', randomUUID())
    await mkdir(directory, { recursive: true })
    const file = resolve(directory, 'original.mp4'); await writeFile(file, 'video')
    Object.assign(f.core, { getLocalAssetResultsDir: () => directory, getGeneratedVideoResultsDir: () => directory })
    const { materializePromotedGenerationAsset } = await import('../../assets/LocalAssetPromotionMaterializer')
    const materialize = vi.fn(async asset => materializePromotedGenerationAsset({
      asset, localAssetResultsDir: directory,
      upsertManagedAsset: async retained => { f.data.assetCache.items.push(retained as never); return retained },
      removeManagedFile: async () => {},
    }))
    Object.assign(f.core, { getLocalAssetUploadService: () => ({ materializePromotedGenerationAsset: materialize }) })
    const task = { id: 'vt', status: 'succeeded', origin: { kind: 'workflow', projectId: 'canvas', workflowId: 'wf', nodeId: 'source', runId: 'vr' }, localFilePath: file, updatedAt: '2026-10-06T00:00:00.000Z' }
    f.data.tasks.push(task as never)
    f.legacyRuns.set('vr', { id: 'vr', workflowId: 'wf', nodeId: 'source', mediaKind: 'video', status: 'succeeded', taskId: 'vt' })
    f.workflow.nodes[0]!.type = 'video_generation'
    const proxy = { id: 'result', type: 'video_result', data: { source: { kind: 'node_run', workflowId: 'wf', runId: 'vr' }, snapshot: { availability: 'available' } } }
    f.workflow.nodes.push(proxy as never)
    const request = { ...f.request, nodeId: 'result', source: { kind: 'video_task' as const, taskId: 'vt' } }
    expect((await f.resolve(request)).primarySource).toEqual({ kind: 'asset', assetId: expect.stringMatching(/^canvas-legacy-video-[a-f0-9]{64}$/u) })
    expect(materialize).toHaveBeenCalledWith(expect.objectContaining({ localAssetOwner: { kind: 'canvas_input', workspaceItemId: 'canvas', operationId: expect.any(String), dependencyKey: expect.stringMatching(/^sha256:/u) } }))
    proxy.data.source.runId = 'another'; await expect(f.resolve(request)).rejects.toThrow()
    proxy.data.source.runId = 'vr'
    Object.assign(task.origin, { kind: 'chat', workspaceItemId: 'canvas' })
    await expect(f.resolve(request)).rejects.toThrow(/belong/i)
  })
  it('resolves imported_result via retained snapshot/output identity rather than its thumbnail URL', async () => {
    const f = await fixture()
    const { mkdir, writeFile } = await import('node:fs/promises')
    const { resolve } = await import('node:path')
    const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/canvas-imported-source', f.hash)
    await mkdir(directory, { recursive: true })
    const filePath = resolve(directory, 'original.png'); await writeFile(filePath, f.bytes)
    const original = vi.fn(async () => ({ filePath, snapshot: { workspaceItemId: 'canvas', workflowId: 'wf', sourceNodeId: 'source' }, output: { mediaKind: 'image', name: 'Original', content: { kind: 'managed', contentId: `${f.hash}.png`, sha256: f.hash } } }))
    Object.assign(f.core, { getWorkbenchProjectRuntime: () => ({ results: { original } }) })
    f.workflow.nodes.push({ id: 'imported', type: 'imported_result', data: { reference: { snapshotId: 'snapshot', outputId: 'output' }, thumbnail: 'not-authority' } } as never)
    const request = { ...f.request, nodeId: 'imported', source: { kind: 'imported_result' as const, snapshotId: 'snapshot', outputId: 'output' } }
    expect((await f.resolve(request)).revision).toBe(f.hash)
    expect(original).toHaveBeenCalledWith('wf', { snapshotId: 'snapshot', outputId: 'output' })
    Object.assign(f.workflow.nodes[0]!, { importedSelection: { mode: 'pinned', snapshotId: 'snapshot', outputId: 'output' } })
    f.workflow.nodes.push({ id: 'editor', type: 'image_generation', data: { functionMode: 'image_editor' } } as never)
    f.workflow.edges.push({ id: 'edge', sourceNodeId: 'source', sourceHandle: 'image', targetNodeId: 'editor', targetHandle: 'referenceImages', order: 0 } as never)
    expect((await f.resolve({ ...request, nodeId: 'source', target: { kind: 'existing', nodeId: 'editor' } })).revision).toBe(f.hash)
    await expect(f.resolve({ ...request, nodeId: 'source', source: { ...request.source, outputId: 'not-selected' }, target: { kind: 'existing', nodeId: 'editor' } })).rejects.toThrow(/fixed source/i)

    await expect(f.resolve({ ...request, source: { ...request.source, outputId: 'wrong' } })).rejects.toThrow()
  })
  it('opens transferred Canvas video from its verified workbench locator even without a native video-result manifest', async () => {
    const f = await fixture()
    const { mkdir, writeFile } = await import('node:fs/promises')
    const { resolve } = await import('node:path')
    const { randomUUID } = await import('node:crypto')
    const directory = resolve(import.meta.dirname, '../../../../../..', 'tmp/canvas-transferred-source', randomUUID())
    const bytes = Buffer.from('video'), hash = createHash('sha256').update(bytes).digest('hex')
    const id = `${hash}.mp4`, url = `hoodmagic-media://workbench/${id}`
    await mkdir(resolve(directory, 'workbench/blobs'), { recursive: true })
    const filePath = resolve(directory, 'workbench/blobs', id)
    await writeFile(filePath, bytes)
    Object.assign(f.core, { getVideoToolDataDir: () => directory, resolveVideoGenerationArtifact: vi.fn(async () => undefined) })
    f.run.mediaKind = 'video'; f.workflow.nodes[0]!.type = 'video_generation'
    Object.assign(f.artifact, { mediaKind: 'video', contentIdentity: `sha256:${hash}`, locator: { kind: 'controlled_local', url }, metadata: { contentId: id, sha256: hash, mimeType: 'video/mp4', sizeBytes: bytes.length } })
    const resolver = createCanvasMediaSourceResolver({ core: f.core, workflows: { getWorkflowRepository: () => ({ getWorkflow: async () => f.workflow }), getGenerationRuntimeHost: () => ({ queries: { getRun: async () => f.run, getArtifacts: async () => [f.artifact] } }) } as unknown as MainWorkflowRuntime })
    expect(await resolver(f.request)).toMatchObject({ kind: 'video', filePath, mediaUrl: url, revision: hash, primarySource: f.request.source })
    await writeFile(filePath, 'wrong')
    await expect(resolver(f.request)).rejects.toThrow()
  })
})

