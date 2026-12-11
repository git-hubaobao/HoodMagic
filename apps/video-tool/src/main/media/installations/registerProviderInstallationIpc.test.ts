import { describe, expect, it, vi } from 'vitest'

import { PROVIDER_INSTALLATION_IPC_CHANNELS } from '../../../shared/providerInstallationContracts'
import { MEDIA_IPC_CHANNELS } from '../../../shared/videoIpcChannels'
import { type ImageIpcHandler, ImageIpcValidationError } from '../../images/registerImageIpcContracts'
import type { ProviderInstallationRemovalService } from './ProviderInstallationRemovalService'
import { type ProviderInstallationService, ProviderInstallationServiceError } from './ProviderInstallationService'
import { registerProviderInstallationIpc } from './registerProviderInstallationIpc'
import { resolveTextInputPolicy } from '../textModelCapabilities'

const fingerprint = 'a'.repeat(64)
const privateEndpoint = 'https://private.provider.example.test/v1/models'
const privateCredential = 'private-credential-must-not-reach-renderer'
const privateProviderProfileId = 'internal-provider-profile-id'
const privateProviderConnectionId = 'internal-provider-connection-id'
const privatePath = 'C:\\private\\provider-response.json'
const privateHash = 'f'.repeat(64)
const privateBase64 = 'cHJpdmF0ZS1wcm92aWRlci1ib2R5'
const privateProviderErrorBody = '{"error":"private provider diagnostic"}'

const createFacade = () =>
  ({
    listProviderDefinitions: vi.fn(async () => ({ registryFingerprint: fingerprint, definitions: [] })),
    listProviderInstallations: vi.fn(async () => []),
    upsertProviderInstallation: vi.fn(async () => ({
      id: 'installation_00000000000000000000000000000000',
      providerDefinitionId: 'volcengine',
      displayName: 'Volcengine',
      enabled: true,
      mediaKinds: ['video', 'audio'],
      fieldStatuses: [],
      configurationStatus: { state: 'ready' as const },
    })),
    setProviderInstallationEnabled: vi.fn(async () => ({
      id: 'installation_00000000000000000000000000000000',
      providerDefinitionId: 'volcengine',
      displayName: 'Volcengine',
      enabled: true,
      mediaKinds: ['video', 'audio'],
      fieldStatuses: [],
      configurationStatus: { state: 'ready' as const },
    })),
    testProviderInstallation: vi.fn(async () => ({ state: 'confirmation_required' as const })),
    addManagedModel: vi.fn(async () => ({
      id: 'model-1',
      providerInstallationId: 'installation_00000000000000000000000000000000',
      mediaKind: 'text' as const,
      displayName: 'Reviewed model',
      upstreamModel: 'gpt-5.5',
      enabled: false,
      runtimeReadiness: 'ready' as const,
      availability: 'disabled' as const,
      catalogSource: 'manual' as const,
      supportState: 'supported' as const,
      lifecycle: 'managed' as const,
      isDefault: false,
    })),
    listManagedModels: vi.fn(async () => []),
    setManagedModelEnabled: vi.fn(async () => ({
      id: 'model-1',
      providerInstallationId: 'installation_00000000000000000000000000000000',
      mediaKind: 'video' as const,
      displayName: 'Video model',
      upstreamModel: 'model',
      enabled: true,
      runtimeReadiness: 'ready' as const,
    })),
    setDefaultManagedModel: vi.fn(async () => ({ mediaKind: 'video' as const, modelConfigId: 'model-1' })),
  }) as unknown as ProviderInstallationService

describe('registerProviderInstallationIpc', () => {
  it.each([
    'model_support_evidence_missing',
    'model_support_evidence_conflict',
    'configuration_incomplete',
    'official_video_service_required',
    'model_protocol_retired',
  ])('keeps the public readiness reason %s for actionable settings feedback', async reasonCode => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    const model = await facade.addManagedModel({} as never)
    facade.listManagedModels = vi.fn(async () => [{
      ...model, runtimeReadiness: 'unavailable' as const, reasonCode,
    }])
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade },
    )
    const list = handlers.get(MEDIA_IPC_CHANNELS.listManagedProviderModels)
    if (!list) throw new Error('Managed model list was not registered.')
    expect(await list({})).toMatchObject([{ runtimeReadiness: 'unavailable', reasonCode }])
  })

  it('replaces unreviewed diagnostic reasons with a public unavailable code and omits stale reasons on ready models', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    const model = await facade.addManagedModel({} as never)
    facade.listManagedModels = vi.fn(async () => [
      { ...model, id: 'unavailable-model', runtimeReadiness: 'unavailable' as const,
        reasonCode: privateEndpoint + ' ' + privateCredential + ' ' + privateProviderErrorBody },
      { ...model, id: 'ready-model', reasonCode: 'model_support_evidence_conflict' },
    ])
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade },
    )
    const list = handlers.get(MEDIA_IPC_CHANNELS.listManagedProviderModels)
    if (!list) throw new Error('Managed model list was not registered.')
    const result = await list({}) as { id: string; reasonCode?: string }[]
    expect(result[0]).toMatchObject({ id: 'unavailable-model', reasonCode: 'model_runtime_unavailable' })
    expect(result[1]).not.toHaveProperty('reasonCode')
    for (const value of [privateEndpoint, privateCredential, privateProviderErrorBody])
      expect(JSON.stringify(result)).not.toContain(value)
  })

  it('retains the safe text input policy while text success never promotes media verification', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    const model = await facade.addManagedModel({} as never)
    const policy = resolveTextInputPolicy('gpt-6-astra', { textToText: true, supportsImageInput: true })
    facade.listManagedModels = vi.fn(async () => [{
      ...model,
      textInputPolicy: {
        ...policy, rawEndpoint: privateEndpoint, apiKey: privateCredential,
        image: { ...policy.image, localPath: privatePath },
        audio: { ...policy.audio, credential: privateCredential },
      },
    }])
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade, resolveTextModelExecution: async () => ({
        protocol: 'chat-completions', tokenParameter: 'max_completion_tokens', verification: 'succeeded',
        lastExecution: { state: 'succeeded', completedAt: '2026-10-15T00:00:00.000Z' },
      }) },
    )
    const result = await handlers.get(MEDIA_IPC_CHANNELS.listManagedProviderModels)?.({})
    expect(result).toMatchObject([{
      textExecution: { verificationScope: 'text-protocol-execution', verification: 'succeeded' },
      textInputPolicy: { accountValidation: 'unverified', image: { mode: 'native' },
        video: { mode: 'frame-analysis', includesAudio: false }, audio: { mode: 'transcription-required' } },
    }])
    expect((result as { textInputPolicy: unknown }[])[0]!.textInputPolicy).toEqual(policy)
    for (const secret of [privateCredential, privateEndpoint, privatePath])
      expect(JSON.stringify(result)).not.toContain(secret)
  })
  it('projects current scoped execution evidence without publishing scope, endpoint, credential or upstream output', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    const model = await facade.addManagedModel({} as never)
    facade.listManagedModels = vi.fn(async () => [model])
    const resolveTextModelExecution = vi.fn(async () => ({
      protocol: 'responses' as const, tokenParameter: 'max_output_tokens' as const, verification: 'succeeded' as const,
      lastExecution: { state: 'succeeded' as const, completedAt: '2026-10-14T00:00:00.000Z', rawResponse: privateProviderErrorBody },
      evidenceScope: privateHash, endpoint: privateEndpoint, apiKey: privateCredential,
    }))
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade, resolveTextModelExecution },
    )
    const result = await handlers.get(MEDIA_IPC_CHANNELS.listManagedProviderModels)?.({})
    expect(resolveTextModelExecution).toHaveBeenCalledExactlyOnceWith(model.id)
    expect(result).toEqual([{
      ...model, textExecution: {
        verificationScope: 'text-protocol-execution',
        protocol: 'responses', tokenParameter: 'max_output_tokens', verification: 'succeeded',
        lastExecution: { state: 'succeeded', completedAt: '2026-10-14T00:00:00.000Z' },
      },
    }])
    expect(JSON.stringify(result)).not.toContain(privateEndpoint)
    expect(JSON.stringify(result)).not.toContain(privateCredential)
    expect(JSON.stringify(result)).not.toContain(privateHash)
    expect(JSON.stringify(result)).not.toContain(privateProviderErrorBody)
  })
  it('keeps unverified basic text and Canvas availability across the defensive IPC projection', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    const model = {
      id: 'future-text',
      providerInstallationId: 'installation_00000000000000000000000000000000',
      mediaKind: 'text' as const,
      displayName: 'Future text',
      upstreamModel: 'Org/Future-Custom.v2026+beta',
      enabled: true,
      runtimeReadiness: 'ready' as const,
      availability: 'available' as const,
      catalogSource: 'remote' as const,
      supportState: 'supported' as const,
      lifecycle: 'managed' as const,
      isDefault: true,
      textCompatibility: 'unverified' as const,
      surfaces: ['canvas'] as const,
    }
    facade.listManagedModels = vi.fn(async () => [{
      ...model, endpoint: privateEndpoint, credential: privateCredential,
    }])
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade },
    )
    const list = handlers.get(MEDIA_IPC_CHANNELS.listManagedProviderModels)
    if (!list) throw new Error('Managed model list was not registered.')
    const result = await list({})
    expect(result).toEqual([model])
    expect(JSON.stringify(result)).not.toContain(privateEndpoint)
    expect(JSON.stringify(result)).not.toContain(privateCredential)
  })

  it('accepts only the narrow manual-model request and never forwards topology or credentials', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade },
    )
    const add = handlers.get(PROVIDER_INSTALLATION_IPC_CHANNELS.addManagedProviderModel)
    if (!add) throw new Error('Manual-model handler was not registered.')
    const request = {
      registryFingerprint: fingerprint,
      providerInstallationId: 'installation_00000000000000000000000000000000',
      upstreamModel: 'gpt-5.5',
    }
    await expect(add({}, request)).resolves.toMatchObject({
      upstreamModel: 'gpt-5.5',
      enabled: false,
      catalogSource: 'manual',
    })
    expect(facade.addManagedModel).toHaveBeenCalledExactlyOnceWith(request)
    await expect(
      add({}, { ...request, adapterId: 'openai.chat-completions', apiKey: privateCredential }),
    ).rejects.toMatchObject({
      name: 'ImageIpcValidationError',
      message: expect.stringContaining('provider_installation_invalid'),
    })
    expect(facade.addManagedModel).toHaveBeenCalledTimes(1)
  })

  it('routes removal to the transactional service and rejects extra arguments', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const removal = {
      inspectProviderInstallationRemoval: vi.fn(async () => ({ providerInstallationId: 'installation_1', state: 'historical_unknown', historicalUnknownCount: 1, activeTaskCount: 0, confirmationToken: 'opaque-confirmation' })),
      removeProviderInstallation: vi.fn(async () => {}),
      removeManagedModel: vi.fn(async () => {}),
      removeManagedModels: vi.fn(async () => {}),
      restoreManagedModel: vi.fn(async () => ({ state: 'restored_disabled' as const, modelConfigId: 'model-1' })),
      setManagedModelsEnabled: vi.fn(async () => {}),
    }
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      {
        providerInstallationService: createFacade(),
        providerInstallationRemovalService: removal as unknown as ProviderInstallationRemovalService,
      },
    )
    const inspectProvider = handlers.get(PROVIDER_INSTALLATION_IPC_CHANNELS.inspectProviderInstallationRemoval)
    const removeProvider = handlers.get(MEDIA_IPC_CHANNELS.removeProviderInstallation)
    const removeModel = handlers.get(MEDIA_IPC_CHANNELS.removeManagedProviderModel)
    const removeModels = handlers.get(MEDIA_IPC_CHANNELS.removeManagedProviderModels)
    const restoreModel = handlers.get(PROVIDER_INSTALLATION_IPC_CHANNELS.restoreManagedProviderModel)
    if (!inspectProvider || !removeProvider || !removeModel || !removeModels || !restoreModel) {
      throw new Error('Removal handlers were not registered.')
    }
    const providerRequest = { registryFingerprint: fingerprint, providerInstallationId: 'installation_1' }
    const modelRequest = { registryFingerprint: fingerprint, modelConfigId: 'model-1' }
    const batchModelRequest = { registryFingerprint: fingerprint, modelConfigIds: ['model-1', 'model-2'] }
    await expect(inspectProvider({}, providerRequest)).resolves.toMatchObject({ state: 'historical_unknown', confirmationToken: 'opaque-confirmation' })
    await expect(inspectProvider({}, providerRequest, 'extra')).rejects.toBeInstanceOf(ImageIpcValidationError)
    await removeProvider({}, providerRequest)
    await removeModel({}, modelRequest)
    await removeModels({}, batchModelRequest)
    await expect(restoreModel({}, modelRequest)).resolves.toEqual({
      state: 'restored_disabled',
      modelConfigId: 'model-1',
    })
    expect(removal.removeProviderInstallation).toHaveBeenCalledWith(providerRequest)
    expect(removal.removeManagedModel).toHaveBeenCalledWith(modelRequest)
    expect(removal.removeManagedModels).toHaveBeenCalledExactlyOnceWith(batchModelRequest)
    expect(removal.restoreManagedModel).toHaveBeenCalledWith(modelRequest)
    await expect(removeModel({}, modelRequest, 'extra')).rejects.toBeInstanceOf(ImageIpcValidationError)
    expect(removal.removeManagedModel).toHaveBeenCalledTimes(1)
    await expect(removeModels({}, { ...batchModelRequest, modelConfigId: 'model-1' })).rejects.toBeInstanceOf(
      ImageIpcValidationError,
    )
    expect(removal.removeManagedModels).toHaveBeenCalledTimes(1)
  })

  it('routes an atomic batch enable request through the transactional service and returns a redacted first model', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    facade.listManagedModels = vi.fn(async () => [
      {
        id: 'model-1',
        providerInstallationId: 'installation_00000000000000000000000000000000',
        mediaKind: 'text' as const,
        displayName: 'First model',
        upstreamModel: 'first-upstream-model',
        enabled: false,
        runtimeReadiness: 'ready' as const,
        availability: 'disabled' as const,
        catalogSource: 'remote' as const,
        supportState: 'supported' as const,
        lifecycle: 'managed' as const,
        isDefault: false,
        endpoint: privateEndpoint,
      } as never,
    ])
    const removal = {
      removeProviderInstallation: vi.fn(async () => {}),
      removeManagedModel: vi.fn(async () => {}),
      removeManagedModels: vi.fn(async () => {}),
      restoreManagedModel: vi.fn(async () => ({ state: 'restored_disabled' as const, modelConfigId: 'model-1' })),
      setManagedModelsEnabled: vi.fn(async () => {}),
    }
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      {
        providerInstallationService: facade,
        providerInstallationRemovalService: removal as unknown as ProviderInstallationRemovalService,
      },
    )
    const setManagedModelEnabled = handlers.get(MEDIA_IPC_CHANNELS.setManagedProviderModelEnabled)
    if (!setManagedModelEnabled) throw new Error('Managed-model enable handler was not registered.')
    const request = {
      registryFingerprint: fingerprint,
      modelConfigIds: ['model-1', 'model-2'],
      enabled: false,
    } as const

    const result = await setManagedModelEnabled({}, request)
    expect(result).toEqual({
      id: 'model-1',
      providerInstallationId: 'installation_00000000000000000000000000000000',
      mediaKind: 'text',
      displayName: 'First model',
      upstreamModel: 'first-upstream-model',
      enabled: false,
      runtimeReadiness: 'ready',
      availability: 'disabled',
      catalogSource: 'remote',
      supportState: 'supported',
      lifecycle: 'managed',
      isDefault: false,
    })
    expect(removal.setManagedModelsEnabled).toHaveBeenCalledExactlyOnceWith(request)
    expect(JSON.stringify(result)).not.toContain(privateEndpoint)
  })

  it('registers only façade commands and passes a bounded write-only request to Main', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade },
    )

    expect(handlers.has(MEDIA_IPC_CHANNELS.upsertProviderInstallation)).toBe(true)
    expect(handlers.has(MEDIA_IPC_CHANNELS.listProviderInstallations)).toBe(true)
    const upsert = handlers.get(MEDIA_IPC_CHANNELS.upsertProviderInstallation)
    if (!upsert) throw new Error('Facade upsert handler was not registered.')
    await expect(
      upsert(
        {},
        {
          registryFingerprint: fingerprint,
          providerDefinitionId: 'volcengine',
          displayName: 'Volcengine',
          endpointValues: { region: 'cn-beijing' },
          writeOnlySecretValues: { apiKey: 'not-returned' },
        },
      ),
    ).resolves.toMatchObject({
      id: 'installation_00000000000000000000000000000000',
      configurationStatus: { state: 'ready' },
    })
    expect(facade.upsertProviderInstallation).toHaveBeenCalledWith(
      expect.objectContaining({
        writeOnlySecretValues: { apiKey: 'not-returned' },
      }),
    )
    const setDefault = handlers.get(MEDIA_IPC_CHANNELS.setDefaultManagedProviderModel)
    if (!setDefault) throw new Error('Facade default-model handler was not registered.')
    await expect(
      setDefault(
        {},
        {
          registryFingerprint: fingerprint,
          mediaKind: 'video',
          modelConfigId: 'model-1',
        },
      ),
    ).resolves.toEqual({ mediaKind: 'video', modelConfigId: 'model-1' })
  })

  it('rejects malformed requests and maps façade failures to a safe IPC validation error', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    facade.testProviderInstallation = vi.fn(async () => {
      throw new ProviderInstallationServiceError('provider_installation_not_found')
    })
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade },
    )
    const testInstallation = handlers.get(MEDIA_IPC_CHANNELS.testProviderInstallation)
    if (!testInstallation) throw new Error('Facade test handler was not registered.')

    await expect(testInstallation({}, { providerInstallationId: 'bad' }, 'extra')).rejects.toBeInstanceOf(
      ImageIpcValidationError,
    )
    await expect(
      testInstallation({}, { registryFingerprint: fingerprint, providerInstallationId: 'installation_1' }),
    ).rejects.toMatchObject({
      name: 'ImageIpcValidationError',
      message: expect.stringContaining('provider_installation_not_found'),
    })
  })

  it('returns a whitelist-only managed-model DTO and redacts Main transport topology through IPC', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    facade.listManagedModels = vi.fn(async () => [
      {
        id: 'model-safe',
        providerInstallationId: 'installation_00000000000000000000000000000000',
        mediaKind: 'video',
        displayName: 'Safe model',
        upstreamModel: 'safe-upstream-model',
        enabled: true,
        runtimeReadiness: 'ready',
        availability: 'available',
        catalogSource: 'builtin',
        supportState: 'supported',
        lifecycle: 'managed',
        isDefault: true,
        endpoint: privateEndpoint,
        credential: privateCredential,
        providerProfileId: privateProviderProfileId,
        providerConnectionId: privateProviderConnectionId,
        providerDefinitionId: 'internal-provider-definition',
        path: privatePath,
        url: privateEndpoint,
        hash: privateHash,
        base64: privateBase64,
        providerErrorBody: privateProviderErrorBody,
      } as never,
    ])
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade },
    )
    const listModels = handlers.get(MEDIA_IPC_CHANNELS.listManagedProviderModels)
    if (!listModels) throw new Error('Managed-model facade handler was not registered.')

    const result = await listModels({})
    const serialized = JSON.stringify(result)

    expect(result).toEqual([
      {
        id: 'model-safe',
        providerInstallationId: 'installation_00000000000000000000000000000000',
        mediaKind: 'video',
        displayName: 'Safe model',
        upstreamModel: 'safe-upstream-model',
        enabled: true,
        runtimeReadiness: 'ready',
        availability: 'available',
        catalogSource: 'builtin',
        supportState: 'supported',
        lifecycle: 'managed',
        isDefault: true,
      },
    ])
    for (const privateValue of [
      privateEndpoint,
      privateCredential,
      privateProviderProfileId,
      privateProviderConnectionId,
      privatePath,
      privateHash,
      privateBase64,
      privateProviderErrorBody,
    ]) {
      expect(serialized).not.toContain(privateValue)
    }
  })

  it('projects reviewed audio intent through the managed-model IPC whitelist', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    facade.listManagedModels = vi.fn(async () => [{
      id: 'sound-model', providerInstallationId: 'installation_00000000000000000000000000000000',
      mediaKind: 'audio', audioIntent: 'sound', displayName: 'Sound',
      upstreamModel: 'qwen-audio-3.1-tts-next', enabled: true,
      runtimeReadiness: 'ready', availability: 'available', catalogSource: 'builtin',
      supportState: 'supported', lifecycle: 'managed', isDefault: true,
      endpoint: privateEndpoint,
    } as never])
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade },
    )
    const list = handlers.get(MEDIA_IPC_CHANNELS.listManagedProviderModels)
    if (!list) throw new Error('Managed-model handler missing.')
    const result = await list({})
    expect(result).toMatchObject([{ mediaKind: 'audio', audioIntent: 'sound', isDefault: true }])
    expect(JSON.stringify(result)).not.toContain(privateEndpoint)
  })

  it('does not expose an unexpected provider error body through a façade IPC failure', async () => {
    const handlers = new Map<string, ImageIpcHandler>()
    const facade = createFacade()
    facade.testProviderInstallation = vi.fn(async () => {
      throw new Error(`${privateEndpoint} ${privateCredential} ${privateProviderErrorBody}`)
    })
    registerProviderInstallationIpc(
      { handle: (channel, handler) => handlers.set(channel, handler) },
      { providerInstallationService: facade },
    )
    const testInstallation = handlers.get(MEDIA_IPC_CHANNELS.testProviderInstallation)
    if (!testInstallation) throw new Error('Provider installation test handler was not registered.')

    let error: unknown
    try {
      await testInstallation({}, { registryFingerprint: fingerprint, providerInstallationId: 'installation_1' })
    } catch (caught) {
      error = caught
    }
    const serialized = JSON.stringify({
      name: error instanceof Error ? error.name : undefined,
      message: error instanceof Error ? error.message : undefined,
    })
    expect(serialized).toContain('Image operation failed.')
    for (const privateValue of [privateEndpoint, privateCredential, privateProviderErrorBody]) {
      expect(serialized).not.toContain(privateValue)
    }
  })
})
