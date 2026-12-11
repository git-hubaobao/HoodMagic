import { createImageComposerActionController } from '../../../renderer/src/views/generation/imageComposerActions'
import { getInitialImageDraft } from '../../../renderer/src/views/generation/imageGenerationModel'
import { projectReadyRuntimeImageProfiles } from '../../../renderer/src/app/AppImageState'
import type { ProviderRuntimeCatalogPublicDto, RendererSafeImageCapabilities } from '../../../shared/providerConfigurationV5Contracts'
import { describe, expect, it, vi } from 'vitest'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import { buildVideoGenerationRequest } from '../../../shared/nativeTools/chatVideoRequest'
import { NativeChatMediaPreparation } from './NativeChatMediaPreparation'

function fixture(overrides: Partial<RendererSafeImageCapabilities> = {}) {
  const ready = { readiness: 'ready', surfaces: { chat: 'ready', canvas: 'unsupported' }, display: { groupLabel: 'Fixture', modelLabel: 'Fixture' } }
  const catalog = { schemaVersion: 1, defaults: { image: 'image', video: 'video' }, retiredModels: [], models: [
    { ...ready, modelConfigId: 'image', mediaKind: 'image', capabilities: { textToImage: true, referenceImage: true, maskedEdit: true, maxReferenceImages: 1, supportedSizes: ['1536x2048'], defaultSize2k: '1536x2048', supportedQualities: ['high'], supportedFormats: ['webp'], maxOutputCount: 2, ...overrides } },
    { ...ready, modelConfigId: 'video', mediaKind: 'video', capabilities: { supportedResolutions: ['720p'], supportedRatios: ['16:9'], durationMin: 4, durationMax: 10, supportsAudio: false, supportsWebSearch: false } },
  ] }
  const asset = { id: 'image-asset', name: 'Native image', status: 'Active', assetType: 'Image', contentHash: 'a'.repeat(64), assetUrl: 'hoodmagic-image://artifact/image-asset' }
  const resolveRuntimeBinding = vi.fn(async (modelConfigId: string) => ({ modelConfigId, upstreamModel: `native-${modelConfigId}`, providerProfileId: 'main-profile' }))
  const core = { readVideoToolData: async () => ({ assetCache: { items: [asset] } }), getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => catalog, resolveRuntimeBinding }) } as unknown as MainCoreRuntime
  return { service: new NativeChatMediaPreparation(core), asset, resolveRuntimeBinding, catalog: catalog as unknown as ProviderRuntimeCatalogPublicDto }
}

describe('Main native Chat media preparation', () => {
  it('resolves the actual default image model and reviewed output parameters in Main', async () => {
    const f = fixture(), result = await f.service.image('chat-owner', { prompt: 'A watercolor bird' })
    expect(result).toEqual({ providerProfileId: 'main-profile', modelConfigId: 'image', prompt: 'A watercolor bird', size: '1536x2048', quality: 'high', outputFormat: 'webp', count: 1, origin: { kind: 'chat', workspaceItemId: 'chat-owner' } })
    expect(f.resolveRuntimeBinding).toHaveBeenCalledWith('image', 'image')
  })
  it('uses the exact human native video constructor with Main-owned model and frozen media identity', async () => {
    const f = fixture(), result = await f.service.video('chat-owner', { prompt: 'A slow camera move', mode: 'first_frame', references: [{ assetId: f.asset.id, role: 'first_frame', expectedContentHash: f.asset.contentHash }] })
    const manual = buildVideoGenerationRequest({ workspaceItemId: 'chat-owner', modelConfigId: 'video', model: 'native-video', prompt: 'A slow camera move', videoGenerationMode: 'first_frame', selectedMedia: [{ id: 'manual', assetId: f.asset.id, name: f.asset.name, url: f.asset.assetUrl, type: 'Image', role: 'first_frame' }], resolution: '720p', ratio: '16:9', duration: '5', generateAudio: false, seed: '', watermark: false, returnLastFrame: false, useWebSearch: false })
    expect(result).toEqual(manual)
    expect(result.content[1]).toMatchObject({ type: 'image_url', image_url: { url: f.asset.assetUrl } })
  })
  it('refuses changed content and incompatible roles before native submission', async () => {
    const f = fixture()
    await expect(f.service.video('chat', { prompt: 'Shot', mode: 'first_frame', references: [{ assetId: f.asset.id, role: 'first_frame', expectedContentHash: 'b'.repeat(64) }] })).rejects.toMatchObject({ diagnostics: [{ path: '$.request.references[0].expectedContentHash', effect: 'none' }] })
    await expect(f.service.video('chat', { prompt: 'Shot', mode: 'reference', references: [{ assetId: f.asset.id, role: 'reference_video', expectedContentHash: f.asset.contentHash }] })).rejects.toMatchObject({ diagnostics: [{ path: '$.request.references[0].role', effect: 'none' }] })
    await expect(f.service.video('chat', { prompt: 'Shot', references: [{ assetId: f.asset.id, role: 'first_frame', expectedContentHash: f.asset.contentHash }] })).rejects.toMatchObject({ diagnostics: [{ path: '$.request.references', effect: 'none' }] })
  })
  it('cannot override provider, model name, ownership or media URLs', async () => {
    const f = fixture()
    await expect(f.service.image('owner', { prompt: 'Image', providerProfileId: 'forged' })).rejects.toThrow('$.request')
    await expect(f.service.video('owner', { prompt: 'Shot', content: [] })).rejects.toThrow('$.request.content')
    expect(f.resolveRuntimeBinding).not.toHaveBeenCalled()
  })
  it.each(['image', 'video'] as const)('classifies a changed %s binding as a known refusal before native submission', async mediaKind => {
    const f = fixture()
    f.resolveRuntimeBinding.mockRejectedValue(new Error('fixture binding was removed after catalog read'))
    await expect(f.service[mediaKind]('chat-owner', { prompt: 'An explicit native intent' })).rejects.toMatchObject({ code: 'chat_media_preflight_rejected', outcome: 'not_executed', diagnostics: [{ path: '$.request.modelConfigId', effect: 'none' }] })
  })
})

async function submitManual(catalog: ProviderRuntimeCatalogPublicDto, intent: { prompt: string; size?: string; count?: number }) {
  const providerProfiles = projectReadyRuntimeImageProfiles(catalog)
  const createImageTask = vi.fn(async (_request: import('@hoodmagic/image-core').CreateImageTaskRequest) => ({}) as never)
  const controller = createImageComposerActionController({ createImageTask, stageArtifactReference: vi.fn(), releaseReferences: vi.fn(), getMaxReferenceImages: () => 1, onReferencesChange: vi.fn(), onPromptChange: vi.fn(), onTaskCreated: vi.fn(), onSubmittingChange: vi.fn() })
  const result = await controller.submit({ workspaceItemId: 'chat-owner', state: { ...getInitialImageDraft(providerProfiles, catalog.defaults.image), ...intent, providerProfiles, referenceImages: [] } })
  return { result, request: createImageTask.mock.calls[0]?.[0], createImageTask }
}

describe('manual and assistant Chat image submission parity', () => {
  it.each([
    { supportedQualities: ['high'], supportedFormats: ['webp'] },
    { supportedQualities: [], supportedFormats: ['webp'] },
    { supportedQualities: [], supportedFormats: [] },
  ] as const)('admits the same input with reviewed menus %j', async overrides => {
    const f = fixture(overrides), intent = { prompt: 'Centered black Shiba Inu avatar' }
    const manual = await submitManual(f.catalog, intent)
    expect(manual.result?.ok).toBe(true)
    expect(await f.service.image('chat-owner', intent)).toEqual({ ...manual.request, providerProfileId: 'main-profile' })
  })

  it.each([
    [{ supportedSizes: [] }, {}, 'size'],
    [{ maxOutputCount: 1 }, { count: 2 }, 'count'],
    [{ textToImage: false }, {}, 'referenceImages'],
    [{}, { size: '1024x1024' }, 'size'],
  ] as const)('rejects unsupported image intent without creating a task (%j, %j)', async (overrides, fields, path) => {
    const f = fixture(overrides), intent = { prompt: 'Centered black Shiba Inu avatar', ...fields }
    const manual = await submitManual(f.catalog, intent)
    expect(manual.result?.ok).toBe(false)
    expect(manual.createImageTask).not.toHaveBeenCalled()
    await expect(f.service.image('chat-owner', intent)).rejects.toMatchObject({ outcome: 'not_executed', diagnostics: [{ path: `$.request.${path}`, effect: 'none' }] })
  })

  it('does not reinterpret an unsupported explicit menu choice as a DTO placeholder', async () => {
    const f = fixture({ supportedQualities: [], supportedFormats: [] })
    await expect(f.service.image('chat-owner', { prompt: 'Image', quality: 'high' })).rejects.toMatchObject({ diagnostics: [{ path: '$.request.quality' }] })
    await expect(f.service.image('chat-owner', { prompt: 'Image', outputFormat: 'webp' })).rejects.toMatchObject({ diagnostics: [{ path: '$.request.outputFormat' }] })
  })
})
