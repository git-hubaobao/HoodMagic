import type { ImageArtifact, ImageTask, StagedImageReferencePublicDto } from '@hoodmagic/image-core'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PROVIDER_INSTALLATION_IPC_CHANNELS } from '../../shared/providerInstallationContracts'
import { IMAGE_IPC_CHANNELS, MEDIA_IPC_CHANNELS } from '../../shared/video'
import {
  type ImageIpcDependencies,
  type ImageIpcHandler,
  ImageIpcValidationError,
  registerImageIpc,
} from './registerImageIpc'

const staged = (referenceId = 'reference-1'): StagedImageReferencePublicDto => ({
  source: 'staged_file',
  referenceId,
  name: 'input.png',
  mimeType: 'image/png',
  size: 8,
  width: 1,
  height: 1,
  expiresAt: '2026-09-04T01:00:00.000Z',
})

const task = (): ImageTask => ({
  id: 'task-1',
  type: 'image_generation',
  status: 'queued',
  request: {
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    upstreamModelSnapshot: 'opaque/model',
    configurationFingerprint: 'fingerprint',
    prompt: 'prompt',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'chat-1' },
  },
  createdAt: '2026-09-04T00:00:00.000Z',
  updatedAt: '2026-09-04T00:00:00.000Z',
})

const artifact = (): ImageArtifact => ({
  id: 'artifact-1',
  taskId: 'task-1',
  outputId: 'output-1',
  outputIndex: 0,
  filePath: 'C:\\private\\artifact-1.png',
  fileUrl: 'file:///C:/private/artifact-1.png',
  mimeType: 'image/png',
  width: 1,
  height: 1,
  sizeBytes: 8,
  source: 'provider_base64',
  contentHash: 'a'.repeat(64),
  contentIdentity: 'identity-1',
  promotions: [],
  createdAt: '2026-09-04T00:00:00.000Z',
})

const manifest = {
  manifestVersion: 1,
  registryFingerprint: 'registry-fingerprint',
  providerDefinitions: [],
  adapters: [],
  credentialSchemas: [],
  endpointSchemas: [],
  capabilitySchemas: [],
  modelPresets: [],
}

const runtimeCatalog = {
  version: 5,
  providerProfiles: [],
  providerConnections: [],
  mediaModelConfigs: [],
  retiredModelBindings: [],
  defaults: {},
}

const rendererRuntimeCatalog = {
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'model-safe',
      mediaKind: 'image' as const,
      display: { groupLabel: 'Provider', modelLabel: 'Safe image' },
      capabilities: {
        textToImage: true,
        referenceImage: false,
        maskedEdit: false,
        maxReferenceImages: 0,
        supportedSizes: ['1024x1024'],
        supportedQualities: ['auto'] as const,
        supportedFormats: ['png'] as const,
        maxOutputCount: 1,
      },
      readiness: 'ready' as const,
      surfaces: { chat: 'ready' as const, canvas: 'ready' as const },
    },
  ],
  retiredModels: [],
  defaults: { image: 'model-safe' },
}

const assertNoInternalRuntimeTopology = (value: unknown): void => {
  if (!value || typeof value !== 'object') return
  for (const [key, entry] of Object.entries(value)) {
    expect([
      'providerProfiles',
      'providerConnections',
      'providerProfileId',
      'providerConnectionId',
      'providerDefinitionId',
      'slotId',
      'adapterId',
      'contractVersion',
      'capabilitySchemaId',
      'upstreamModel',
      'endpoint',
      'credential',
      'configurationStatus',
    ]).not.toContain(key)
    assertNoInternalRuntimeTopology(entry)
  }
}

const createDependencies = () => ({
  mediaConfigurationV5Service: {
    listProviderCapabilityManifest: vi.fn(async () => manifest),
    listRuntimeCatalog: vi.fn(async () => runtimeCatalog),
    listRendererGenerationRuntimeCatalog: vi.fn(async () => rendererRuntimeCatalog),
    createProviderProfile: vi.fn(async () => ({
      id: 'provider-v5',
      providerDefinitionId: 'volcengine',
      name: 'Provider',
      enabled: true,
    })),
    createProviderConnection: vi.fn(async () => ({
      id: 'connection-v5',
      providerProfileId: 'provider-v5',
      slotId: 'audio-generation',
      enabled: true,
      endpoint: { status: 'configured' as const },
      credential: { fields: [], complete: false, usable: false },
      configurationStatus: { state: 'incomplete' as const, missingFieldKeys: ['credential.apiKey'] },
    })),
    replaceProviderConnectionCredentials: vi.fn(async () => ({
      id: 'connection-v5',
      providerProfileId: 'provider-v5',
      slotId: 'audio-generation',
      enabled: true,
      endpoint: { status: 'configured' as const },
      credential: { fields: [{ fieldKey: 'apiKey', configured: true }], complete: true, usable: true },
      configurationStatus: { state: 'complete' as const },
    })),
    createMediaModelFromPreset: vi.fn(async () => ({
      id: 'model-v5',
      providerConnectionId: 'connection-v5',
      mediaKind: 'audio' as const,
      label: 'Seed Audio',
      upstreamModel: 'seed-audio-1.0',
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1 as const,
      capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
      capabilityValues: {},
      enabled: true,
      buildStatus: { state: 'supported' as const },
      configurationStatus: { state: 'complete' as const },
      connectionTestSupport: { mode: 'unsupported' as const, reasonCode: 'connection_test_not_supported' },
      runtimeReadiness: { state: 'ready' as const },
    })),
    createMediaModel: vi.fn(async () => ({
      id: 'model-v5-custom',
      providerConnectionId: 'connection-v5',
      mediaKind: 'image' as const,
      label: 'Custom Image',
      upstreamModel: 'custom-image-model',
      adapterId: 'openai.images',
      contractVersion: 1 as const,
      capabilitySchemaId: 'capability.openai.images.v1',
      capabilityValues: { textToImage: true },
      enabled: true,
      buildStatus: { state: 'supported' as const },
      configurationStatus: { state: 'complete' as const },
      connectionTestSupport: { mode: 'billable_confirmation' as const, confirmationCopyKey: 'test.confirm' },
      runtimeReadiness: { state: 'ready' as const },
    })),
    setMediaModelEnabled: vi.fn(async () => ({
      id: 'model-v5',
      providerConnectionId: 'connection-v5',
      mediaKind: 'audio' as const,
      label: 'Seed Audio',
      upstreamModel: 'seed-audio-1.0',
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1 as const,
      capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
      capabilityValues: {},
      enabled: false,
      buildStatus: { state: 'supported' as const },
      configurationStatus: { state: 'complete' as const },
      connectionTestSupport: { mode: 'unsupported' as const, reasonCode: 'connection_test_not_supported' },
      runtimeReadiness: { state: 'unavailable' as const, reasonCode: 'model_disabled' },
    })),
    setDefaultMediaModel: vi.fn(async () => ({ defaultAudioModelId: 'model-v5' })),
    executeProviderConnectionTest: vi.fn(async () => ({
      state: 'unsupported' as const,
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1 as const,
      mediaKind: 'audio' as const,
      reasonCode: 'connection_test_not_supported',
    })),
  },
  stagingService: {
    stageBytes: vi.fn(async () => staged()),
    stagePaths: vi.fn(async () => [staged()]),
    stageArtifact: vi.fn(async () => staged('artifact-reference')),
    release: vi.fn(async () => undefined),
  },
  taskCoordinator: {
    create: vi.fn(async () => task()),
    cancel: vi.fn(async () => task()),
    delete: vi.fn(async () => undefined),
    list: vi.fn(async () => [task()]),
  },
  readArtifacts: vi.fn(async () => [artifact()]),
  showOpenDialog: vi.fn(async () => ({ canceled: false, filePaths: ['C:\\picked\\one.png'] })),
  showSaveDialog: vi.fn(async () => ({ canceled: true })),
  fetchControlledArtifact: vi.fn(),
  writeDownloadFile: vi.fn(async () => undefined),
  showItemInFolder: vi.fn(),
})

type MockedDependencies = ReturnType<typeof createDependencies>

describe('registerImageIpc', () => {
  let dependencies: MockedDependencies
  let handlers: Map<string, ImageIpcHandler>

  beforeEach(() => {
    dependencies = createDependencies()
    handlers = new Map()
    registerImageIpc(
      {
        handle: (channel, handler) => {
          if (handlers.has(channel)) throw new Error(`duplicate ${channel}`)
          handlers.set(channel, handler)
        },
      },
      dependencies as unknown as ImageIpcDependencies,
    )
  })

  const invoke = (channel: string, ...args: unknown[]): Promise<unknown> => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`missing registered handler: ${channel}`)
    return Promise.resolve(handler({}, ...args))
  }

  it('registers only V5 provider configuration and retained image workflow channels', () => {
    const expected = [
      ...Object.values(MEDIA_IPC_CHANNELS).filter(
        (channel) => channel !== MEDIA_IPC_CHANNELS.provisionCanvasAcceptanceFixture,
      ),
      ...Object.values(PROVIDER_INSTALLATION_IPC_CHANNELS),
      ...Object.values(IMAGE_IPC_CHANNELS).filter((channel) => channel !== IMAGE_IPC_CHANNELS.taskEvent),
    ].sort()
    expect([...handlers.keys()].sort()).toEqual(expected)

    for (const retiredChannel of [
      'video-tool:list-media-catalog',
      'video-tool:create-media-provider',
      'video-tool:update-media-provider',
      'video-tool:delete-media-provider',
      'video-tool:create-media-model',
      'video-tool:update-media-model',
      'video-tool:set-media-model-enabled',
      'video-tool:delete-media-model',
      'video-tool:set-media-provider-credential',
      'video-tool:delete-media-provider-credential',
      'video-tool:get-media-provider-credential-status',
      'video-tool:plan-media-connection-test',
      'video-tool:confirm-media-connection-test',
      'video-tool:set-default-media-model',
      'video-tool:list-image-provider-profiles',
      'video-tool:create-image-provider-profile',
      'video-tool:update-image-provider-profile',
      'video-tool:set-image-provider-enabled',
      'video-tool:delete-image-provider-profile',
      'video-tool:create-image-model-config',
      'video-tool:update-image-model-config',
      'video-tool:set-image-model-enabled',
      'video-tool:delete-image-model-config',
      'video-tool:set-image-provider-credential',
      'video-tool:delete-image-provider-credential',
      'video-tool:get-image-provider-credential-status',
      'video-tool:plan-image-connection-test',
      'video-tool:confirm-image-connection-test',
    ]) {
      expect(handlers.has(retiredChannel)).toBe(false)
    }
  })

  it('routes all V5 provider configuration requests through the V5 service', async () => {
    await expect(invoke(MEDIA_IPC_CHANNELS.listProviderCapabilityManifest)).resolves.toEqual(manifest)
    await expect(invoke(MEDIA_IPC_CHANNELS.listProviderRuntimeCatalog)).resolves.toEqual(rendererRuntimeCatalog)
    expect(dependencies.mediaConfigurationV5Service.listRendererGenerationRuntimeCatalog).toHaveBeenCalledOnce()
    assertNoInternalRuntimeTopology(await invoke(MEDIA_IPC_CHANNELS.listProviderRuntimeCatalog))
    await invoke(MEDIA_IPC_CHANNELS.createProviderProfile, {
      registryFingerprint: 'registry-fingerprint',
      providerDefinitionId: 'volcengine',
      name: ' Provider ',
    })
    await invoke(MEDIA_IPC_CHANNELS.configureProviderConnectionEndpoint, {
      registryFingerprint: 'registry-fingerprint',
      providerProfileId: 'provider-v5',
      slotId: 'audio-generation',
      endpointConfig: { region: 'cn-beijing' },
    })
    dependencies.mediaConfigurationV5Service.listRuntimeCatalog.mockResolvedValueOnce({
      ...runtimeCatalog,
      providerConnections: [{ id: 'connection-v5', providerProfileId: 'provider-v5' }],
    } as never)
    await invoke(MEDIA_IPC_CHANNELS.setProviderConnectionCredentials, {
      registryFingerprint: 'registry-fingerprint',
      providerConnectionId: 'connection-v5',
      credentialValues: { apiKey: 'secret-value' },
    })
    await invoke(MEDIA_IPC_CHANNELS.createMediaModelFromPreset, {
      registryFingerprint: 'registry-fingerprint',
      providerConnectionId: 'connection-v5',
      modelPresetId: 'preset.volcengine.seed-audio.v1',
    })
    await invoke(MEDIA_IPC_CHANNELS.createProviderModel, {
      registryFingerprint: 'registry-fingerprint',
      providerProfileId: 'provider-v5',
      providerConnectionId: 'connection-v5',
      adapterId: 'openai.images',
      upstreamModel: 'custom-image-model',
      capabilityValues: { textToImage: true },
    })
    await invoke(MEDIA_IPC_CHANNELS.setProviderModelEnabled, {
      registryFingerprint: 'registry-fingerprint',
      providerProfileId: 'provider-v5',
      modelConfigId: 'model-v5',
      enabled: false,
    })
    await invoke(MEDIA_IPC_CHANNELS.setProviderModelDefault, {
      registryFingerprint: 'registry-fingerprint',
      mediaKind: 'audio',
      modelConfigId: 'model-v5',
    })
    await invoke(MEDIA_IPC_CHANNELS.executeProviderConnectionTest, {
      registryFingerprint: 'registry-fingerprint',
      providerProfileId: 'provider-v5',
      providerConnectionId: 'connection-v5',
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1,
    })

    expect(dependencies.mediaConfigurationV5Service.createProviderProfile).toHaveBeenCalledWith({
      providerDefinitionId: 'volcengine',
      name: 'Provider',
      registryFingerprint: 'registry-fingerprint',
    })
    expect(dependencies.mediaConfigurationV5Service.createProviderConnection).toHaveBeenCalledWith({
      providerProfileId: 'provider-v5',
      slotId: 'audio-generation',
      endpointConfig: { region: 'cn-beijing' },
      registryFingerprint: 'registry-fingerprint',
    })
    expect(dependencies.mediaConfigurationV5Service.replaceProviderConnectionCredentials).toHaveBeenCalledWith(
      'provider-v5',
      'connection-v5',
      { apiKey: 'secret-value' },
      'registry-fingerprint',
    )
    expect(dependencies.mediaConfigurationV5Service.createMediaModelFromPreset).toHaveBeenCalledWith(
      'connection-v5',
      'preset.volcengine.seed-audio.v1',
      true,
      'registry-fingerprint',
    )
    expect(dependencies.mediaConfigurationV5Service.createMediaModel).toHaveBeenCalledWith({
      providerProfileId: 'provider-v5',
      providerConnectionId: 'connection-v5',
      adapterId: 'openai.images',
      upstreamModel: 'custom-image-model',
      capabilityValues: { textToImage: true },
      registryFingerprint: 'registry-fingerprint',
    })
    expect(dependencies.mediaConfigurationV5Service.setMediaModelEnabled).toHaveBeenCalledWith(
      'provider-v5',
      'model-v5',
      false,
      'registry-fingerprint',
    )
    expect(dependencies.mediaConfigurationV5Service.setDefaultMediaModel).toHaveBeenCalledWith(
      'audio',
      'model-v5',
      'registry-fingerprint',
    )
    expect(dependencies.mediaConfigurationV5Service.executeProviderConnectionTest).toHaveBeenCalledWith({
      providerProfileId: 'provider-v5',
      providerConnectionId: 'connection-v5',
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1,
      registryFingerprint: 'registry-fingerprint',
    })
  })

  it('rejects stale V5 mutations before a configuration service method runs', async () => {
    await expect(
      invoke(MEDIA_IPC_CHANNELS.createProviderProfile, {
        registryFingerprint: 'stale',
        providerDefinitionId: 'volcengine',
        name: 'Provider',
      }),
    ).rejects.toEqual(expect.any(ImageIpcValidationError))
    expect(dependencies.mediaConfigurationV5Service.createProviderProfile).not.toHaveBeenCalled()
  })

  it('retains image staging, workflow task, and artifact operations', async () => {
    await expect(
      invoke(IMAGE_IPC_CHANNELS.stageReferences, {
        entries: [{ name: 'input.png', declaredMimeType: 'image/png', bytes: new Uint8Array([1, 2, 3]).buffer }],
      }),
    ).resolves.toEqual([staged()])
    await expect(
      invoke(IMAGE_IPC_CHANNELS.createTask, {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        prompt: 'Make an image',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        origin: { kind: 'chat', workspaceItemId: 'chat-1' },
      }),
    ).resolves.toMatchObject({ id: 'task-1', type: 'image_generation' })
    await expect(invoke(IMAGE_IPC_CHANNELS.listArtifacts, { taskId: 'task-1' })).resolves.toEqual([
      expect.objectContaining({ id: 'artifact-1', taskId: 'task-1' }),
    ])
    expect(dependencies.stagingService.stageBytes).toHaveBeenCalledOnce()
    expect(dependencies.taskCoordinator.create).toHaveBeenCalledOnce()
  })
})
