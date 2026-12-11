import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AUDIO_GENERATION_V2_IPC_CHANNELS } from '../shared/ipc/audioGeneration'
import { CANVAS_NODE_GENERATION_IPC_CHANNELS } from '../shared/ipc/canvasNodeGeneration'
import { CANVAS_GENERATION_IPC_CHANNELS, type VideoToolApi } from '../shared/video'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../main/media/mediaConfigurationV5Service'

const canvasRegistration = vi.hoisted(() => ({
  registerLegacyText: vi.fn(),
  registerNodeGeneration: vi.fn(),
  registerRuntimeViews: vi.fn(),
}))

const electron = vi.hoisted(() => {
  const exposed = new Map<string, unknown>()
  return {
    exposed,
    contextBridge: {
      exposeInMainWorld: vi.fn((name: string, value: unknown) => exposed.set(name, value)),
    },
    ipcRenderer: {
      invoke: vi.fn(async (_channel: string, ..._args: unknown[]) => undefined),
      on: vi.fn(),
      removeListener: vi.fn(),
      removeAllListeners: vi.fn(),
    },
  }
})

vi.mock('electron', () => ({
  contextBridge: electron.contextBridge,
  ipcRenderer: electron.ipcRenderer,
  webUtils: { getPathForFile: vi.fn(() => '') },
}))

vi.mock('../main/media/registerCanvasGenerationIpc', () => ({
  registerCanvasGenerationIpc: canvasRegistration.registerLegacyText,
  registerImageGenerationIpc: vi.fn(),
  registerTextGenerationIpc: vi.fn(),
}))

vi.mock('../main/media/registerCanvasNodeGenerationComposition', () => ({
  registerMainCanvasNodeGenerationIpc: canvasRegistration.registerNodeGeneration,
  registerMainCanvasRuntimeViewsIpc: canvasRegistration.registerRuntimeViews,
}))

await import('./index')
const { registerMainCanvasGenerationIpc } = await import('../main/media/registerMainCanvasGenerationIpcComposition')

type HasCanvasSpeech = 'generateCanvasSpeech' extends keyof VideoToolApi ? true : false
const sharedApiHasCanvasSpeech: HasCanvasSpeech = false
type HasRendererControlledAudioStart = 'startAudioGeneration' extends keyof VideoToolApi ? true : false
const sharedApiHasRendererControlledAudioStart: HasRendererControlledAudioStart = false
type CanvasGenerationIpcDependencies = Parameters<typeof registerMainCanvasGenerationIpc>[0]
type HasV4MediaCatalog = 'getMediaCatalog' extends keyof CanvasGenerationIpcDependencies ? true : false
const canvasGenerationIpcHasV4MediaCatalog: HasV4MediaCatalog = false

const api = (): VideoToolApi => electron.exposed.get('videoTool') as VideoToolApi
const runtimeCatalog: ProviderConfigurationV5RuntimeCatalogPublicDto = Object.freeze({
  version: 5,
  providerProfiles: [],
  providerConnections: [],
  mediaModelConfigs: [],
  retiredModelBindings: [],
  defaults: {},
})

describe('audio generation disabled preload boundary', () => {
  it('forwards waveform asset identities without exposing file-path resolution', async () => {
    await api().getAudioWaveform({ kind: 'asset', assetId: 'audio-asset-one' })
    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith(AUDIO_GENERATION_V2_IPC_CHANNELS.getWaveform, { kind: 'asset', assetId: 'audio-asset-one' })
  })
  beforeEach(() => {
    electron.ipcRenderer.invoke.mockClear()
    canvasRegistration.registerLegacyText.mockClear()
    canvasRegistration.registerNodeGeneration.mockClear()
    canvasRegistration.registerRuntimeViews.mockClear()
  })

  it('omits the retired speech method from both the shared type and exposed runtime API', () => {
    expect(sharedApiHasCanvasSpeech).toBe(false)
    expect(api()).not.toHaveProperty('generateCanvasSpeech')
    expect(Object.keys(api()).filter((key) => key.toLowerCase().includes('speech'))).toEqual([])
  })

  it('keeps provider-shaped audio submission out of the shared and runtime APIs', () => {
    expect(sharedApiHasRendererControlledAudioStart).toBe(false)
    expect(api()).not.toHaveProperty('startAudioGeneration')
    expect(AUDIO_GENERATION_V2_IPC_CHANNELS).not.toHaveProperty('start')
  })

  it('makes the old speech entry uncallable without sending any IPC', () => {
    const legacyApi = api() as unknown as Record<string, unknown>

    expect(() => {
      const generateCanvasSpeech = legacyApi.generateCanvasSpeech as (request: unknown) => unknown
      generateCanvasSpeech({ prompt: 'must not leave the renderer' })
    }).toThrow(TypeError)
    expect(electron.ipcRenderer.invoke).not.toHaveBeenCalled()
  })

  it('composes legacy text and identity-only node registration without restoring direct speech IPC', () => {
    const dependencies = {
      audioRuntime: {} as never,
      textRuntime: {} as never,
      imageRuntime: {} as never,
      videoRuntime: {} as never,
      onDeprecatedInvocation: vi.fn(),
      getGenerationRuntimeHost: vi.fn(),
      getWorkflow: vi.fn(),
      getAsset: vi.fn(),
      resolveImageAsset: vi.fn(),
      resolveManagedImageInput: vi.fn(),
      getLegacyImageArtifact: vi.fn(),
      getLegacyImageRun: vi.fn(),
      workflows: {} as never,
      canvasAssetFacts: { persistVerifiedFacts: vi.fn() } as never,
      canvasAssetIntegrityResolver: { resolveAndPersist: vi.fn() } as never,
      audioAssetAdoptionMaterializer: { materialize: vi.fn(), getMaterialized: vi.fn() } as never,
      getRuntimeCatalog: vi.fn(async () => runtimeCatalog),
      isTrustedRenderer: vi.fn(() => true),
    } as CanvasGenerationIpcDependencies

    registerMainCanvasGenerationIpc(dependencies)

    expect(canvasGenerationIpcHasV4MediaCatalog).toBe(false)
    expect(dependencies).not.toHaveProperty('getMediaCatalog')
    expect(dependencies.getRuntimeCatalog).toBeTypeOf('function')
    expect(canvasRegistration.registerLegacyText).toHaveBeenCalledExactlyOnceWith({
      textRuntime: dependencies.textRuntime,
      onDeprecatedInvocation: dependencies.onDeprecatedInvocation,
    })
    expect(canvasRegistration.registerNodeGeneration).toHaveBeenCalledExactlyOnceWith({
      audioRuntime: dependencies.audioRuntime,
      textRuntime: dependencies.textRuntime,
      getGenerationRuntimeHost: dependencies.getGenerationRuntimeHost,
      getWorkflow: dependencies.getWorkflow,
      getAsset: dependencies.getAsset,
      resolveImageAsset: dependencies.resolveImageAsset,
      resolveManagedImageInput: dependencies.resolveManagedImageInput,
      getLegacyImageArtifact: dependencies.getLegacyImageArtifact,
      getLegacyImageRun: dependencies.getLegacyImageRun,
      workflows: dependencies.workflows,
      canvasAssetFacts: dependencies.canvasAssetFacts,
      canvasAssetIntegrityResolver: dependencies.canvasAssetIntegrityResolver,
      audioAssetAdoptionMaterializer: dependencies.audioAssetAdoptionMaterializer,
      getRuntimeCatalog: dependencies.getRuntimeCatalog,
      isTrustedRenderer: dependencies.isTrustedRenderer,
    })
    expect(canvasRegistration.registerNodeGeneration.mock.calls[0]?.[0]).not.toHaveProperty('getMediaCatalog')
    expect(canvasRegistration.registerRuntimeViews).toHaveBeenCalledExactlyOnceWith({
      textRuntime: dependencies.textRuntime,
      imageRuntime: dependencies.imageRuntime,
      videoRuntime: dependencies.videoRuntime,
      isTrustedRenderer: dependencies.isTrustedRenderer,
    })
    expect(CANVAS_GENERATION_IPC_CHANNELS).toEqual({
      generateText: 'video-tool:generate-canvas-text',
    })
    expect(CANVAS_NODE_GENERATION_IPC_CHANNELS).toEqual({
      preflight: 'video-tool:canvas-node-generation-preflight',
      start: 'video-tool:canvas-node-generation-start',
      bindAndAdoptAsset: 'video-tool:canvas-node-generation-bind-and-adopt-asset',
      detachAsset: 'video-tool:canvas-node-generation-detach-asset',
    })
    expect(CANVAS_GENERATION_IPC_CHANNELS).not.toHaveProperty('generateSpeech')
    expect(CANVAS_NODE_GENERATION_IPC_CHANNELS).not.toHaveProperty('generateSpeech')
  })

  it('preserves audio material upload on the existing local-asset bridge', async () => {
    const request = {
      assetType: 'Audio' as const,
      targetLibrary: 'local' as const,
      filePath: 'C:\\fixtures\\voice.wav',
      fileName: 'voice.wav',
      mimeType: 'audio/wav',
    }

    await api().uploadLocalAssetFile(request)

    expect(electron.ipcRenderer.invoke).toHaveBeenCalledExactlyOnceWith('video-tool:upload-local-asset-file', request)
  })
})
