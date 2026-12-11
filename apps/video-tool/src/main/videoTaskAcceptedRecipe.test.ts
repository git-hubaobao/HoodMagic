import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { createWorkspaceItem } from '@hoodmagic/storage'
import { getReviewedVideoModelConfig, type AssetItem, type VideoGenerationRequest, type VideoTask } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskEventBus } from './taskEventBus'
import { VideoTaskCoordinator, type ActiveResolvedVideoGenerationConfig, type VideoTaskCoordinatorOptions } from './videoTaskCoordinator'
import { VideoToolDataStore } from './videoToolDataStore'
import { captureAcceptedVideoReference, readAcceptedVideoOperationFromTask } from './videoTaskAcceptedRecipe'
import { ChatResultRecipeMapper } from './workbench/canvasTransfer/ChatResultRecipeMapper'

type MutableVideoGenerationRequest = { -readonly [Key in keyof VideoGenerationRequest]: VideoGenerationRequest[Key] }

const parent = resolve(process.cwd(), '../../tmp/video-task-accepted-recipe')
const directories: string[] = []
afterEach(async () => {
  for (const directory of directories.splice(0)) {
    if (!resolve(directory).startsWith(parent + sep)) throw Error('Unsafe test cleanup')
    await rm(directory, { recursive: true, force: true })
  }
})
const model = 'doubao-seedance-2-5-260628'
const binding: ActiveResolvedVideoGenerationConfig = {
  providerProfileId: 'accepted-profile', providerConnectionId: 'accepted-connection',
  adapterId: 'volcengine.seedance', contractVersion: 1, upstreamModel: model, legacyProvider: 'volcengine',
  config: { provider: 'volcengine', baseUrl: 'https://ark.cn-beijing.volces.com', apiKey: 'synthetic-only',
    defaultModel: model, defaultResolution: '720p', defaultRatio: 'adaptive', defaultDuration: 5,
    generateAudio: false, enableWebSearch: false, models: [getReviewedVideoModelConfig(model)!] },
}
const asset = (id: string, kind: AssetItem['assetType'], hash: string): AssetItem => ({
  id, name: `${id}.${kind === 'Image' ? 'png' : 'mp4'}`, assetType: kind, status: 'Active', libraryKind: 'local',
  assetUrl: `hoodmagic-workbench://content/${hash}.${kind === 'Image' ? 'png' : 'mp4'}`,
  localFilePath: `C:\\controlled\\${id}`, contentHash: hash,
  videoInputMediaFacts: { mimeType: kind === 'Image' ? 'image/png' : 'video/mp4', sizeBytes: 1024, width: 1280, height: 720,
    ...(kind === 'Video' ? { durationSeconds: 5, framesPerSecond: 24, codec: 'avc1' } : {}) },
})
const fixture = async (overrides: Partial<VideoTaskCoordinatorOptions> = {}) => {
  await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'case-')); directories.push(directory)
  const dataPath = join(directory, 'data.json'), dataStore = new VideoToolDataStore(dataPath)
  let chatId = ''
  const inputs = [asset('first', 'Image', 'a'.repeat(64)), asset('last', 'Image', 'b'.repeat(64)), asset('primary', 'Video', 'c'.repeat(64))]
  await dataStore.transact(data => {
    const created = createWorkspaceItem(data, { kind: 'chat', title: 'Accepted inputs' }); chatId = created.item.id
    return { ...created.data, assetCache: { ...created.data.assetCache, items: inputs } }
  })
  const eventBus = new TaskEventBus(), events: VideoTask[] = []
  eventBus.subscribe(event => events.push(event.task))
  const service = {
    createTask: vi.fn(async (submitted: VideoGenerationRequest): Promise<VideoTask> => ({
      id: 'upstream-task', provider: 'volcengine', status: 'queued', model: submitted.model,
      createdAt: '2026-10-04T00:00:00Z', updatedAt: '2026-10-04T00:00:00Z',
    })), refreshTask: vi.fn(), cancelTask: vi.fn(),
  }
  const coordinator = new VideoTaskCoordinator({
    dataStore, eventBus, createProviderService: () => service, resolveVideoGenerationConfig: async () => binding,
    resolveLocalReference: async input => ({
      identity: { kind: 'asset', assetId: input.id }, url: `https://oss.test/video-operation-sources/${input.contentHash}/${input.name}`,
      contentHash: input.contentHash, facts: input.videoInputMediaFacts,
    }),
    ...overrides,
  })
  const request: MutableVideoGenerationRequest = {
    modelConfigId: 'accepted-model', model, prompt: 'Full original prompt\n细节', mode: 'first_last_frame',
    content: [{ type: 'text', text: 'Full original prompt\n细节' },
      { type: 'image_url', image_url: { url: inputs[1]!.assetUrl }, role: 'last_frame' },
      { type: 'image_url', image_url: { url: inputs[0]!.assetUrl }, role: 'first_frame' }],
    ratio: '9:16', resolution: '1080p', duration: -1, generateAudio: false, watermark: false, returnLastFrame: false, seed: 0, tools: [],
  }
  return { coordinator, service, request, dataStore, dataPath, chatId, inputs, events }
}

describe('accepted video input identities survive transient OSS transport', () => {
  it('round-trips H3 Max prompt expansion through Chat admission, durable restart and accepted-result transfer', async () => {
    const h3Model='MiniMax-H3-Max'
    const h3Binding:ActiveResolvedVideoGenerationConfig={...binding,adapterId:'minimax.h3',legacyProvider:'minimax',upstreamModel:h3Model,
      config:{...binding.config,provider:'minimax',baseUrl:'https://api.minimax.io',defaultModel:h3Model,defaultResolution:'768p',defaultRatio:'16:9',models:[getReviewedVideoModelConfig(h3Model)!]}}
    const f=await fixture({resolveVideoGenerationConfig:async()=>h3Binding})
    f.service.createTask.mockImplementation(async submitted=>({id:'h3-upstream',providerTaskId:'h3-upstream',provider:'minimax',model:submitted.model,status:'queued',createdAt:'2026-10-16T12:00:00Z',updatedAt:'2026-10-16T12:00:00Z'}))
    const request:VideoGenerationRequest={modelConfigId:'accepted-model',provider:'minimax',model:h3Model,mode:'text_only',prompt:'Frozen H3 request',content:[{type:'text',text:'Frozen H3 request'}],duration:5,ratio:'16:9',resolution:'768p',generateAudio:false,minimax:{promptExpansionMode:'quality'}}
    await f.coordinator.createTask(request,{kind:'quick_generate',conversationId:f.chatId})
    expect(f.service.createTask.mock.calls[0]![0].minimax).toEqual({promptExpansionMode:'quality'})
    const saved=(await new VideoToolDataStore(f.dataPath).read()).tasks[0]!
    expect(saved.acceptedRecipe?.configurationSnapshot.minimax).toEqual({promptExpansionMode:'quality'})
    expect((await readAcceptedVideoOperationFromTask(saved))?.configurationSnapshot.minimax).toEqual({promptExpansionMode:'quality'})
    expect(ChatResultRecipeMapper.video(saved).configurationSnapshot.minimax).toEqual({promptExpansionMode:'quality'})
  })
  it('persists the exact local first/last identities and order before provider submission and after restart', async () => {
    const f = await fixture()
    let savedBeforeDispatch: VideoTask | undefined
    f.service.createTask.mockImplementation(async submitted => {
      savedBeforeDispatch = (await f.dataStore.read()).tasks[0]!
      return { id: 'upstream-task', provider: 'volcengine', status: 'queued', model: submitted.model,
        createdAt: '2026-10-04T00:00:00Z', updatedAt: '2026-10-04T00:00:00Z' }
    })
    const visible = await f.coordinator.createTask(f.request, { kind: 'quick_generate', conversationId: f.chatId })
    expect(savedBeforeDispatch).toHaveProperty('acceptedRecipe', {
        version: 1, inputSnapshot: { prompt: f.request.prompt, references: [
          { source: { kind: 'asset', assetId: 'last' }, mediaKind: 'image', role: 'last_frame', order: 0, name: 'last.png', contentHash: 'b'.repeat(64) },
          { source: { kind: 'asset', assetId: 'first' }, mediaKind: 'image', role: 'first_frame', order: 1, name: 'first.png', contentHash: 'a'.repeat(64) },
        ] },
        configurationSnapshot: { modelConfigId: 'accepted-model', model, provider: 'volcengine', generationMode: 'first_last_frame',
          resolution: '1080p', ratio: '9:16', duration: -1, generateAudio: false, watermark: false, returnLastFrame: false, seed: 0, enableWebSearch: false },
      })
    expect(JSON.stringify(savedBeforeDispatch!.request?.content)).toContain('video-operation-sources')
    expect(JSON.stringify((savedBeforeDispatch as unknown as Record<string, unknown>).acceptedRecipe)).not.toMatch(/https?:|hoodmagic-|C:\\\\/u)
    const saved = (await new VideoToolDataStore(f.dataPath).read()).tasks[0]!
    expect(saved).toHaveProperty('acceptedRecipe')
    expect(visible).not.toHaveProperty('acceptedRecipe')
    expect(f.events.every(event => !Object.hasOwn(event, 'acceptedRecipe'))).toBe(true)
    expect((await f.dataStore.read()).assetCache.items.map(item => item.assetUrl)).toEqual(f.inputs.map(item => item.assetUrl))
    const exact = await readAcceptedVideoOperationFromTask(saved)
    expect(exact?.inputSnapshot).toEqual(saved.acceptedRecipe!.inputSnapshot)
    expect(ChatResultRecipeMapper.video(saved).dependencies.map(item => item.source)).toEqual(saved.acceptedRecipe!.inputSnapshot.references)
  })
  it.each(['edit', 'extend'] as const)('freezes %s original primary identity/hash/position and reads it without a hook or URL lookup', async mode => {
    const originalSource = { kind: 'video_task' as const, taskId: 'original-NOT-clicked-output' }
    const f = await fixture({ resolveOperationSource: async () => ({
      identity: originalSource, url: 'https://oss.test/video-operation-sources/source/original.mp4',
      contentHash: 'c'.repeat(64), facts: asset('primary', 'Video', 'c'.repeat(64)).videoInputMediaFacts,
    }) })
    const request: VideoGenerationRequest = { ...f.request, mode, primarySource: originalSource, outputFormat: 'mov',
      ...(mode === 'extend' ? { extendDirection: 'backward' } : {}),
      content: [{ type: 'video_url', video_url: { url: `hoodmagic-media://artifact/${originalSource.taskId}` }, role: 'reference_video' },
        { type: 'image_url', image_url: { url: f.inputs[1]!.assetUrl }, role: 'reference_image' }] }
    await f.coordinator.createTask(request, { kind: 'quick_generate', conversationId: f.chatId })
    const saved = (await new VideoToolDataStore(f.dataPath).read()).tasks[0]!
    expect(saved.acceptedRecipe!.inputSnapshot.references).toMatchObject([
      { source: originalSource, contentHash: 'c'.repeat(64), mediaKind: 'video', order: 0, role: 'reference_video' },
      { source: { kind: 'asset', assetId: 'last' }, mediaKind: 'image', order: 1 },
    ])
    const recipe = ChatResultRecipeMapper.video(saved)
    expect(recipe.dependencies.map(item => [item.key, item.order])).toEqual([['video:reference:1', 1], ['video:primary', 0]])
    expect(recipe.dependencies[1]).toMatchObject({ source: { ...originalSource, contentHash: 'c'.repeat(64) },
      rewrite: { inputPaths: [['references', 0]] } })
    expect(recipe.node.data).not.toHaveProperty('sourceAsset')
    expect(recipe.configurationSnapshot).toMatchObject({ generationMode: mode, primarySource: originalSource, duration: -1, seed: 0, generateAudio: false })
  })
  it.each([true, false])('records native annotation identity and the external range (enabled=%s), not stale annotation metadata or transport references', async rangeEnabled => {
    const frameHash = 'd'.repeat(64), frameAsset = asset(`video-annotation-${frameHash}`, 'Image', frameHash)
    const annotationDocument = { id: 'historical-doc', version: 2, sourceRevision: 'c'.repeat(64) }
    const f = await fixture({
      resolveOperationSource: async () => ({
        identity: { kind: 'asset', assetId: 'primary' }, url: 'https://oss.test/primary.mp4', contentHash: 'c'.repeat(64),
        facts: asset('primary', 'Video', 'c'.repeat(64)).videoInputMediaFacts,
      }),
      resolveAnnotation: async () => ({ frames: [{ assetId: frameAsset.id, contentHash: frameHash, timestamp: 1, frameId: 'frame-A' }],
        editRange: { startSeconds: 0, endSeconds: 4 } }),
      resolveAnnotationAsset: async () => frameAsset,
    })
    await f.coordinator.createTask({ ...f.request, mode: 'edit', primarySource: { kind: 'asset', assetId: 'primary' },
      annotationDocument, ...(rangeEnabled ? { editRange: { startSeconds: 0, endSeconds: 4 } } : {}),
      content: [{ type: 'image_url', image_url: { url: f.inputs[0]!.assetUrl }, role: 'reference_image' }] },
    { kind: 'quick_generate', conversationId: f.chatId })
    const saved = (await new VideoToolDataStore(f.dataPath).read()).tasks[0]!
    expect(saved.request!.content.filter(item => item.type === 'image_url')).toHaveLength(2)
    expect(saved.acceptedRecipe!.inputSnapshot.references.map(item => item.source)).toEqual([
      { kind: 'asset', assetId: 'first' }, { kind: 'asset', assetId: 'primary' },
    ])
    expect(saved.acceptedRecipe!.configurationSnapshot).toMatchObject({ annotationDocument })
    expect(saved.acceptedRecipe!.configurationSnapshot.editRange).toEqual(rangeEnabled ? { startSeconds: 0, endSeconds: 4 } : undefined)
    expect(ChatResultRecipeMapper.video(saved).dependencies.map(item => item.key)).toEqual(['video:reference:0', 'video:primary', 'video:annotation'])
  })
  it('keeps repeated same-file first and last roles distinct', async () => {
    const f = await fixture()
    const request: MutableVideoGenerationRequest = { ...f.request, content: [
      { type: 'image_url', image_url: { url: f.inputs[0]!.assetUrl }, role: 'first_frame' },
      { type: 'image_url', image_url: { url: f.inputs[0]!.assetUrl }, role: 'last_frame' },
    ] }
    await f.coordinator.createTask(request, { kind: 'quick_generate', conversationId: f.chatId })
    const saved = (await f.dataStore.read()).tasks[0]!
    expect(saved.acceptedRecipe!.inputSnapshot.references.map(item => [item.source, item.role, item.order])).toEqual([
      [{ kind: 'asset', assetId: 'first' }, 'first_frame', 0], [{ kind: 'asset', assetId: 'first' }, 'last_frame', 1],
    ])
  })
  it('detaches the accepted request before asynchronous routing can race a new caller draft', async () => {
    let release: () => void = () => {}
    const gate = new Promise<void>(resolve => { release = resolve })
    const f = await fixture({ resolveVideoGenerationConfig: async () => { await gate; return binding } })
    // The caller's mutable draft is not the readonly accepted-request contract.
    const request: MutableVideoGenerationRequest = { ...f.request, content: [...f.request.content] }
    const originalPrompt = request.prompt
    const pending = f.coordinator.createTask(request, { kind: 'quick_generate', conversationId: f.chatId })
    request.prompt = 'new unaccepted draft'; request.content = []; request.generateAudio = true
    release(); await pending
    const saved = (await f.dataStore.read()).tasks[0]!
    expect(saved.acceptedRecipe!.inputSnapshot.prompt).toBe(originalPrompt)
    expect(saved.acceptedRecipe!.inputSnapshot.references).toHaveLength(2)
    expect(saved.acceptedRecipe!.configurationSnapshot.generateAudio).toBe(false)
  })
  it('keeps remote-only and ambiguously bound references explicitly unresolved, without inventing an asset', () => {
    const reference = { type: 'image_url' as const, image_url: { url: 'https://external.test/original.png' }, role: 'first_frame' as const, name: 'original.png' }
    expect(captureAcceptedVideoReference(reference, 0, [], [])).toEqual({
      source: { kind: 'unresolved' }, mediaKind: 'image', order: 0, role: 'first_frame', name: 'original.png',
    })
    const first = { ...asset('A', 'Image', 'a'.repeat(64)), assetUrl: reference.image_url.url }
    const second = { ...first, id: 'B' }
    expect(captureAcceptedVideoReference(reference, 0, [first, second], []).source).toEqual({ kind: 'unresolved' })
  })
  it('does not backfill legacy history from drafts/defaults or mutate it while reading', async () => {
    const f = await fixture()
    await f.coordinator.createTask(f.request, { kind: 'quick_generate', conversationId: f.chatId })
    const saved = (await f.dataStore.read()).tasks[0]!
    delete saved.acceptedRecipe
    const before = JSON.stringify(saved)
    expect(await readAcceptedVideoOperationFromTask(saved)).toBeUndefined()
    expect(ChatResultRecipeMapper.video(saved).dependencies.every(item => item.status === 'missing')).toBe(true)
    expect(JSON.stringify(saved)).toBe(before)
  })
})
