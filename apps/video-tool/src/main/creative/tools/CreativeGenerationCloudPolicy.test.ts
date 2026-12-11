import { describe, expect, it, vi } from 'vitest'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import type { CreativeProjectService } from '../CreativeProjectService'
import { CreativeGenerationCloudPolicy, requiresCreativeCloudUpload } from './CreativeGenerationCloudPolicy'
import { CreativeBusinessTools } from './CreativeBusinessTools'
import { createProductionBusinessPorts } from './createProductionBusinessPorts'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import type { ChatTextService } from '../../workbench/chatText/ChatTextService'

const scope = { projectId: 'parent', sessionId: 'assistant', operationId: 'submit-once' }
describe('Main project cloud transfer admission', () => {
  it.each(['image', 'video'] as const)('checks the actual default %s model and semantic reference intent before calling its native submit port', async kind => {
    const resolveRuntimeBinding = vi.fn(async () => ({ adapterId: kind === 'video' ? 'volcengine.seedance' : 'volcengine.ark-images', endpointSchemaId: 'endpoint.openai-compatible.v1', upstreamModel: 'native-default' }))
    const core = { getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => ({ defaults: { [kind]: `default-${kind}` } }), resolveRuntimeBinding }) } as unknown as MainCoreRuntime
    const policy = new CreativeGenerationCloudPolicy({ core, workflows: {} as MainWorkflowRuntime, projects: { get: async () => null } as unknown as CreativeProjectService })
    const submit = vi.fn(async () => { throw new Error('Denied references must not admit a native task.') })
    const tools = new CreativeBusinessTools({ ports: { authorizeGenerationCloudTransfer: policy.authorize.bind(policy), ...(kind === 'image' ? { submitChatImage: submit } : { submitChatVideo: submit }) }, authorize: async () => {}, journal: { run: async (_, execute) => execute() } })
    const request = kind === 'image' ? { prompt: 'Reference image', referenceImages: [{ source: 'staged_file', referenceId: 'staged-original' }] }
      : { prompt: 'First frame', mode: 'first_frame', references: [{ assetId: 'managed-frame', role: 'first_frame', expectedContentHash: 'a'.repeat(64) }] }
    await expect(tools.execute(`chat_${kind}_generate`, { workspaceItemId: 'chat', request }, scope)).rejects.toMatchObject({ code: 'creative_cloud_upload_denied', outcome: 'not_executed' })
    expect(resolveRuntimeBinding).toHaveBeenCalledWith(`default-${kind}`, kind)
    expect(submit).not.toHaveBeenCalled()
  })
  it('rechecks the native prepared video request if the selected default changes after initial authorization', async () => {
    const resolveRuntimeBinding = vi.fn(async (model: string) => ({ adapterId: model === 'binary-default' ? 'google.veo' : 'volcengine.seedance', endpointSchemaId: 'native', upstreamModel: model }))
    const core = { getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => ({ defaults: { video: 'binary-default' } }), resolveRuntimeBinding }) } as unknown as MainCoreRuntime
    const policy = new CreativeGenerationCloudPolicy({ core, workflows: {} as MainWorkflowRuntime, projects: { get: async () => null } as unknown as CreativeProjectService })
    const admitTask = vi.fn(), authorize = vi.fn(async () => {})
    const tools = new CreativeBusinessTools({ ports: { authorizeGenerationCloudTransfer: policy.authorize.bind(policy), submitChatVideo: async (_input, check) => {
      await check!({ modelConfigId: 'cloud-default', content: [{ type: 'image_url', image_url: { url: 'hoodmagic-image://artifact/managed-frame' }, role: 'first_frame' }] })
      admitTask()
      throw new Error('The changed transfer must be rejected first.')
    } }, authorize, journal: { run: async (_, execute) => execute() } })
    await expect(tools.execute('chat_video_generate', { workspaceItemId: 'chat', request: { prompt: 'First frame', mode: 'first_frame', references: [{ assetId: 'managed-frame', role: 'first_frame', expectedContentHash: 'a'.repeat(64) }] } }, scope)).rejects.toMatchObject({ code: 'creative_cloud_upload_denied', outcome: 'not_executed' })
    expect(resolveRuntimeBinding.mock.calls).toEqual([['binary-default', 'video'], ['cloud-default', 'video']])
    expect(authorize).toHaveBeenCalledTimes(2)
    expect(admitTask).not.toHaveBeenCalled()
  })
  it.each(['image', 'video'] as const)('the production %s port presents Main-prepared defaults to the guard before admitting a coordinator task', async kind => {
    const admitTask = vi.fn(async () => { throw new Error('The guard must reject before native task admission.') })
    const ready = { readiness: 'ready', surfaces: { chat: 'ready', canvas: 'unsupported' }, display: { groupLabel: 'Local', modelLabel: 'Local' } }
    const catalog = { schemaVersion: 1, defaults: { image: 'image', video: 'video' }, retiredModels: [], models: [
      { ...ready, modelConfigId: 'image', mediaKind: 'image', capabilities: { textToImage: true, referenceImage: true, maskedEdit: true, maxReferenceImages: 1, supportedSizes: ['1024x1024'], defaultSize2k: '1024x1024', supportedQualities: ['auto'], supportedFormats: ['png'], maxOutputCount: 1 } },
      { ...ready, modelConfigId: 'video', mediaKind: 'video', capabilities: { supportedResolutions: ['720p'], supportedRatios: ['16:9'], durationMin: 4, durationMax: 10, supportsAudio: false, supportsWebSearch: false } },
    ] }
    const listVideoTasks = vi.fn(async (): Promise<never> => { throw new Error('Video preparation must not list or implicitly recover other tasks.') })
    const core = {
      readVideoToolData: async () => ({ workspaceItems: [{ id: 'chat', kind: 'chat' }], assetCache: { items: [] }, tasks: [] }),
      getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => catalog, resolveRuntimeBinding: async (model: string) => ({ upstreamModel: `native-${model}`, providerProfileId: 'main-profile' }) }),
      getImageTaskCoordinator: () => ({ list: async () => [], create: admitTask }),
      getVideoTaskCoordinator: () => ({ listTasks: listVideoTasks, createTask: admitTask }),
    } as unknown as MainCoreRuntime
    const ports = createProductionBusinessPorts({ core, workflows: { getWorkflowRepository: () => ({}) } as unknown as MainWorkflowRuntime, projects: {} as CreativeProjectService, chatText: {} as ChatTextService })
    const check = vi.fn(async (prepared: object) => {
      expect(prepared).toMatchObject({ modelConfigId: kind, ...(kind === 'image' ? { origin: { kind: 'chat', workspaceItemId: 'chat' }, providerProfileId: 'main-profile', size: '1024x1024' } : { conversationId: 'chat', model: 'native-video', resolution: '720p', content: [{ type: 'text', text: 'A native output' }] }) })
      throw new KnownToolRejectionError('fixture_permission_revoked', 'The project permission changed during native preparation.')
    })
    await expect(ports[kind === 'image' ? 'submitChatImage' : 'submitChatVideo']!({ workspaceItemId: 'chat', commandId: `guard-${kind}`, request: { prompt: 'A native output' } }, check)).rejects.toMatchObject({ code: 'fixture_permission_revoked', outcome: 'not_executed' })
    expect(check).toHaveBeenCalledOnce()
    expect(admitTask).not.toHaveBeenCalled()
    expect(listVideoTasks).not.toHaveBeenCalled()
  })
  it('checks the effective compiled snapshot, allowing text-only rows and empty frame slots while protecting real retained media', async () => {
    const getGrant = vi.fn(async () => null)
    const resolveRuntimeBinding = vi.fn(async () => ({ adapterId: 'volcengine.seedance', endpointSchemaId: 'endpoint.volcengine-ark.v1', upstreamModel: 'seedance' }))
    const policy = new CreativeGenerationCloudPolicy({
      core: { getMediaConfigurationV5Service: () => ({ resolveRuntimeBinding }) } as unknown as MainCoreRuntime,
      workflows: { getWorkflowRepository: () => { throw Error('Raw graph containers are not execution references.') } } as unknown as MainWorkflowRuntime,
      projects: { get: getGrant } as unknown as CreativeProjectService,
    })
    const effective = { kind: 'video' as const, modelConfigId: 'native-effective-model', hasReferences: false, hasVideoReferences: false }
    await expect(policy.authorizePrepared(effective, scope)).resolves.toBeUndefined()
    expect(resolveRuntimeBinding).not.toHaveBeenCalled()
    expect(getGrant).not.toHaveBeenCalled()
    await expect(policy.authorizePrepared({ ...effective, hasReferences: true }, scope)).rejects.toMatchObject({ code: 'creative_cloud_upload_denied' })
    expect(resolveRuntimeBinding).toHaveBeenLastCalledWith('native-effective-model', 'video')
    // Canvas admission is intentionally deferred until native start has compiled
    // its exact snapshot. The raw request cannot declare its own references.
    await expect(policy.authorize('canvas_generate', { workflowId: 'canvas', nodeId: 'shot', expectedWorkflowRevision: 12 }, scope)).resolves.toBeUndefined()
    expect(getGrant).toHaveBeenCalledTimes(1)
  })
  it('distinguishes native binary protocols from real object-storage upload paths', () => {
    const candidate = { kind: 'image' as const, modelConfigId: 'model', hasReferences: true, hasVideoReferences: false }
    const binding = { adapterId: 'openai.images', endpointSchemaId: 'endpoint.openai-compatible.v1', upstreamModel: 'gpt-image-2' }
    expect(requiresCreativeCloudUpload(candidate, binding)).toBe(false)
    expect(requiresCreativeCloudUpload(candidate, { ...binding, adapterId: 'google.gemini-images' })).toBe(false)
    expect(requiresCreativeCloudUpload(candidate, { ...binding, adapterId: 'volcengine.ark-images' })).toBe(true)
    expect(requiresCreativeCloudUpload(candidate, { ...binding, adapterId: 'volcengine.ark-images', endpointSchemaId: 'endpoint.volcengine-ark.v1' })).toBe(false)
    expect(requiresCreativeCloudUpload({ ...candidate, kind: 'video' }, { ...binding, adapterId: 'google.veo' })).toBe(false)
    expect(requiresCreativeCloudUpload({ ...candidate, kind: 'video' }, { ...binding, adapterId: 'volcengine.seedance' })).toBe(true)
    expect(requiresCreativeCloudUpload({ ...candidate, kind: 'audio' }, binding)).toBe(false)
    expect(requiresCreativeCloudUpload({ ...candidate, kind: 'audio', hasVideoReferences: true }, binding)).toBe(true)
    expect(requiresCreativeCloudUpload({ ...candidate, kind: 'video', hasReferences: false }, binding)).toBe(false)
  })
  it('blocks the actual generation port before submit and admits pure generation and a separate same-project grant', async () => {
    let allowed = false
    const resolveRuntimeBinding = vi.fn(async () => ({ adapterId: 'volcengine.ark-images', endpointSchemaId: 'endpoint.openai-compatible.v1', upstreamModel: 'doubao-seedream-5-0-260128' }))
    const projects = { get: vi.fn(async () => allowed ? { projectId: 'parent', value: { enabled: true } } : null) } as unknown as CreativeProjectService
    const core = { getMediaConfigurationV5Service: () => ({ resolveRuntimeBinding }) } as unknown as MainCoreRuntime
    const policy = new CreativeGenerationCloudPolicy({ core, projects, workflows: {} as MainWorkflowRuntime })
    const submit = vi.fn(async (input: Record<string, unknown>) => ({
      workspaceItemId: input.workspaceItemId, taskId: 'fixture-native-task', state: 'queued',
      task: { id: 'fixture-native-task', type: 'image_generation', status: 'queued',
        createdAt: '2026-11-12T00:00:00Z', updatedAt: '2026-11-12T00:00:00Z',
        request: { modelConfigId: 'relay-seedream', origin: { kind: 'chat', workspaceItemId: input.workspaceItemId },
          prompt: (input.request as { prompt: string }).prompt, quality: 'auto', outputFormat: 'png', size: '1024x1024',
          providerProfileId: 'fixture-deny-network', upstreamModelSnapshot: 'doubao-seedream-5-0-260128',
          configurationFingerprint: 'fixture-frozen-configuration', count: 1 } },
    }))
    const tools = new CreativeBusinessTools({ ports: { authorizeGenerationCloudTransfer: policy.authorize.bind(policy), submitChatImage: submit }, authorize: async () => {}, journal: { run: async (_, execute) => execute() } })
    const request = { workspaceItemId: 'chat', request: { modelConfigId: 'relay-seedream', prompt: 'Use the granted reference', referenceImages: [{ source: 'staged_file', referenceId: 'real-managed-stage' }] } }
    await expect(tools.execute('chat_image_generate', request, scope)).rejects.toMatchObject({ code: 'creative_cloud_upload_denied', outcome: 'not_executed' })
    expect(submit).not.toHaveBeenCalled()
    allowed = true
    expect(await tools.execute('chat_image_generate', request, scope)).toMatchObject({ phase: 'accepted', result: { state: 'queued' } })
    expect(submit).toHaveBeenCalledTimes(1)
    expect(projects.get).toHaveBeenCalledWith('settings', 'cloud-upload-parent')
    await tools.execute('chat_image_generate', { workspaceItemId: 'chat', request: { modelConfigId: 'relay-seedream', prompt: 'no references' } }, { ...scope, operationId: 'pure' })
    expect(submit).toHaveBeenCalledTimes(2)
  })
  it('reads the saved native audio draft and protects local video references, without restricting local adoption', async () => {
    const submit = vi.fn(async () => { throw new Error('The rejected transfer must never reach the native submit port.') })
    const core = { getChatAudioService: () => ({ draft: async () => ({ draft: { mode: 'video_to_sound', video_to_sound: { modelConfigId: 'audio-model', references: [{ entryId: 'video' }] } } }) }), getMediaConfigurationV5Service: () => ({ resolveRuntimeBinding: async () => ({ adapterId: 'audio.video-sound', endpointSchemaId: 'native', upstreamModel: 'sound' }) }) } as unknown as MainCoreRuntime
    const policy = new CreativeGenerationCloudPolicy({ core, projects: { get: async () => null } as unknown as CreativeProjectService, workflows: {} as MainWorkflowRuntime })
    const tools = new CreativeBusinessTools({ ports: { authorizeGenerationCloudTransfer: policy.authorize.bind(policy), submitChatAudio: submit }, authorize: async () => {}, journal: { run: async (_, execute) => execute() } })
    await expect(tools.execute('chat_audio_generate', { workspaceItemId: 'chat', expectedDraftRevision: 1 }, scope)).rejects.toMatchObject({ code: 'creative_cloud_upload_denied' })
    expect(submit).not.toHaveBeenCalled()
    await expect(policy.authorize('canvas_bind_asset', { assetId: 'local' }, scope)).resolves.toBeUndefined()
  })
})
