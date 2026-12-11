import { describe, expect, it, vi } from 'vitest'

import { createProviderInstallationSettingsApi } from './ProviderInstallationSettingsContracts'

const fingerprint = 'a'.repeat(64)

describe('ProviderInstallationSettingsContracts', () => {
  it('renders schema-projected advanced selects and forwards connection defaults alongside scoped URL/key', async () => {
    const definition = {
      id: 'openai-compatible', displayNameKey: 'provider.openaiCompatible.label', vendorGroupId: 'openai',
      vendorGroupLabelKey: 'provider.openaiCompatible.label', classification: 'custom', mediaKinds: ['text'],
      setupFields: [
        { key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true },
        { key: 'apiKey', labelKey: 'credential.apiKey', control: 'secret_text', required: true },
        { key: 'textOutputTokenLimit', labelKey: 'endpoint.textOutputTokenLimit', control: 'text', required: false, advanced: true },
        { key: 'textProtocol', labelKey: 'endpoint.textProtocol', control: 'select', required: false, advanced: true, defaultValue: 'chat-completions',
          options: [{ value: 'responses', labelKey: 'capability.protocol.responses' }] },
        { key: 'chatTokenParameter', labelKey: 'endpoint.chatTokenParameter', control: 'select', required: false, advanced: true, defaultValue: 'max_completion_tokens',
          options: [{ value: 'max_tokens', labelKey: 'capability.tokenParameter.maxTokens' }] },
      ],
      connectionScopes: [{ id: 'text-scope', labelKey: 'provider.connection.textGeneration', mediaKinds: ['text'] }],
    }
    const upsertProviderInstallation = vi.fn(async () => ({
      id: 'fixture', providerDefinitionId: definition.id, vendorGroupId: 'openai', displayName: 'Fixture',
      enabled: true, mediaKinds: ['text'], modelCount: 0, fieldStatuses: [], configurationStatus: { state: 'ready' },
    }))
    const api = createProviderInstallationSettingsApi({
      listProviderInstallationDefinitions: async () => ({ registryFingerprint: fingerprint, definitions: [definition] }),
      upsertProviderInstallation,
    }, 'zh')
    expect((await api.listProviderDefinitions())[0]?.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'textProtocol', control: 'select', advanced: true, label: '默认文本协议' }),
      expect.objectContaining({ key: 'chatTokenParameter', control: 'select', defaultValue: 'max_completion_tokens' }),
      expect.objectContaining({ key: 'textOutputTokenLimit', control: 'text', advanced: true, label: '连接输出上限（tokens，可留空）' }),
    ]))
    await api.upsertProviderInstallation({
      providerDefinitionId: definition.id, configurationValues: {
        baseUrl: 'https://fixture.example.test/v1', apiKey: 'fixture-key',
        textProtocol: 'responses', chatTokenParameter: 'max_tokens', textOutputTokenLimit: '9000',
      },
    })
    expect(upsertProviderInstallation).toHaveBeenCalledExactlyOnceWith({
      registryFingerprint: fingerprint, providerDefinitionId: definition.id,
      url: 'https://fixture.example.test/v1', apiKey: 'fixture-key',
      endpointValues: { textProtocol: 'responses', chatTokenParameter: 'max_tokens', textOutputTokenLimit: '9000' },
    })
    await api.upsertProviderInstallation({ providerInstallationId: 'fixture', providerDefinitionId: definition.id, configurationValues: { textOutputTokenLimit: '' } })
    expect(upsertProviderInstallation).toHaveBeenLastCalledWith({ registryFingerprint: fingerprint, providerInstallationId: 'fixture', providerDefinitionId: definition.id, endpointValues: { textOutputTokenLimit: '' } })
  })
  it('forwards removal inspection and its opaque confirmation to the same installation', async () => {
    const inspection = { providerInstallationId: 'instance', state: 'historical_unknown' as const, historicalUnknownCount: 1, activeTaskCount: 0, confirmationToken: 'opaque-confirmation' }
    const inspectProviderInstallationRemoval = vi.fn(async () => inspection)
    const removeProviderInstallation = vi.fn(async () => undefined)
    const api = createProviderInstallationSettingsApi({
      listProviderInstallationDefinitions: async () => ({ registryFingerprint: fingerprint, definitions: [] }),
      inspectProviderInstallationRemoval,
      removeProviderInstallation,
    }, 'zh')
    await expect(api.inspectProviderInstallationRemoval({ installationId: 'instance' })).resolves.toEqual(inspection)
    expect(inspectProviderInstallationRemoval).toHaveBeenCalledExactlyOnceWith({ registryFingerprint: fingerprint, providerInstallationId: 'instance' })
    expect(removeProviderInstallation).not.toHaveBeenCalled()
    await api.removeProviderInstallation({ installationId: 'instance', confirmationToken: inspection.confirmationToken })
    expect(removeProviderInstallation).toHaveBeenCalledExactlyOnceWith({ registryFingerprint: fingerprint, providerInstallationId: 'instance', confirmationToken: 'opaque-confirmation' })
  })

  it('uses one Main batch request for each bulk enabled-state and removal mutation', async () => {
    const setManagedProviderModelEnabled = vi.fn(async () => undefined)
    const removeManagedProviderModel = vi.fn(async () => undefined)
    const removeManagedProviderModels = vi.fn(async () => undefined)
    const api = createProviderInstallationSettingsApi(
      {
        listProviderInstallationDefinitions: vi.fn(async () => ({
          registryFingerprint: fingerprint,
          definitions: [],
        })),
        setManagedProviderModelEnabled,
        removeManagedProviderModel,
        removeManagedProviderModels,
      },
      'zh',
    )

    await api.setManagedModelsEnabled({
      modelConfigIds: ['model-1', 'model-2'],
      enabled: false,
    })
    await api.removeManagedModels({
      modelConfigIds: ['model-1', 'model-2'],
    })

    expect(setManagedProviderModelEnabled).toHaveBeenCalledExactlyOnceWith({
      registryFingerprint: fingerprint,
      modelConfigIds: ['model-1', 'model-2'],
      enabled: false,
    })
    expect(removeManagedProviderModels).toHaveBeenCalledExactlyOnceWith({
      registryFingerprint: fingerprint,
      modelConfigIds: ['model-1', 'model-2'],
    })
    expect(removeManagedProviderModel).not.toHaveBeenCalled()
  })

  it('forwards a manual model add through the narrow Main-owned bridge', async () => {
    const addManagedProviderModel = vi.fn(async () => ({ id: 'model-opaque' }))
    const api = createProviderInstallationSettingsApi(
      {
        listProviderInstallationDefinitions: vi.fn(async () => ({
          registryFingerprint: fingerprint,
          definitions: [],
        })),
        addManagedProviderModel,
      },
      'en',
    )

    await expect(
      api.addManagedModel({
        installationId: 'installation-opaque',
        upstreamModel: 'reviewed-model',
      }),
    ).resolves.toEqual({ id: 'model-opaque' })

    expect(addManagedProviderModel).toHaveBeenCalledExactlyOnceWith({
      registryFingerprint: fingerprint,
      providerInstallationId: 'installation-opaque',
      upstreamModel: 'reviewed-model',
    })
  })
  it('keeps preview, cancellation and atomic selected submission separate and forwards explicit templates', async () => {
    const previewProviderModels = vi.fn(async () => ({ previewToken: 'preview' }))
    const cancelProviderModelPreview = vi.fn(async () => undefined)
    const addSelectedProviderModels = vi.fn(async () => ({ addedCount: 1, models: [] }))
    const syncProviderModels = vi.fn()
    const api = createProviderInstallationSettingsApi(
      {
        listProviderInstallationDefinitions: async () => ({ registryFingerprint: fingerprint, definitions: [] }),
        previewProviderModels,
        cancelProviderModelPreview,
        addSelectedProviderModels,
        syncProviderModels,
      },
      'zh',
    )
    await api.previewProviderModels({ installationId: 'instance' })
    expect(addSelectedProviderModels).not.toHaveBeenCalled()
    await api.cancelProviderModelPreview({ providerInstallationId: 'instance', previewToken: 'preview' })
    expect(addSelectedProviderModels).not.toHaveBeenCalled()
    await api.addSelectedProviderModels({
      providerInstallationId: 'instance',
      previewToken: 'next',
      selectedModelIds: ['one'],
      selectedTemplates: { one: 'openai-compatible-text-v1' },
    })
    expect(addSelectedProviderModels).toHaveBeenCalledExactlyOnceWith({
      registryFingerprint: fingerprint,
      providerInstallationId: 'instance',
      previewToken: 'next',
      selectedModelIds: ['one'],
      selectedTemplates: { one: 'openai-compatible-text-v1' },
    })
    expect(syncProviderModels).not.toHaveBeenCalled()
  })
  it('projects official templates independently of legacy classification and forwards explicit setup kind and image contract', async () => {
    const definition = {
      id: 'openai-compatible',
      displayNameKey: 'provider.openaiCompatible.label',
      vendorGroupId: 'openai',
      vendorGroupLabelKey: 'provider.openaiCompatible.label',
      classification: 'custom',
      mediaKinds: ['text', 'image'],
      setupFields: [
        { key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text', required: true },
        { key: 'apiKey', labelKey: 'credential.apiKey', control: 'secret_text', required: true },
      ],
      connectionScopes: [
        { id: 'language-image', labelKey: 'provider.connection.languageImage', mediaKinds: ['text', 'image'] },
      ],
    }
    const upsertProviderInstallation = vi.fn(async (request: { connectionKind?: string }) => ({
      id: 'official-instance',
      providerDefinitionId: definition.id,
      vendorGroupId: 'openai',
      connectionKind: request.connectionKind,
      displayName: 'Official',
      enabled: true,
      mediaKinds: ['text', 'image'],
      modelCount: 0,
      fieldStatuses: [],
      configurationStatus: { state: 'ready' },
    }))
    const addManagedProviderModel = vi.fn(async () => ({ id: 'image-instance' }))
    const api = createProviderInstallationSettingsApi(
      {
        listProviderInstallationDefinitions: async () => ({
          registryFingerprint: fingerprint,
          definitions: [definition],
          setupTemplates: [{ id: definition.id, officialUrlPreset: 'https://api.openai.com/v1' }],
          protocolOptions: [{ id: definition.id }],
        }),
        upsertProviderInstallation,
        addManagedProviderModel,
      },
      'zh',
    )
    const projected = await api.listProviderDefinitions()
    expect(projected[0]).toMatchObject({
      officialSetup: true,
      compatibleProtocol: true,
      officialUrlPreset: 'https://api.openai.com/v1',
    })
    await api.upsertProviderInstallation({
      providerDefinitionId: definition.id,
      connectionKind: 'official',
      configurationValues: { baseUrl: 'https://api.openai.com/v1', apiKey: 'test-fixture-credential' },
    })
    expect(upsertProviderInstallation.mock.calls[0]?.[0]).toMatchObject({
      connectionKind: 'official',
      url: 'https://api.openai.com/v1',
    })
    await api.addManagedModel({
      installationId: 'custom-instance',
      upstreamModel: 'Image/Alias',
      templateId: 'preset:reviewed-image',
    })
    expect(addManagedProviderModel).toHaveBeenCalledExactlyOnceWith({
      registryFingerprint: fingerprint,
      providerInstallationId: 'custom-instance',
      upstreamModel: 'Image/Alias',
      templateId: 'preset:reviewed-image',
    })
  })
})

it('uses an explicit service mutation without sending saved keys back from Main', async () => {
  const upsertProviderInstallation = vi.fn(async () => ({
    id: 'installation',
    providerDefinitionId: 'minimax',
    vendorGroupId: 'minimax',
    displayName: 'MiniMax',
    enabled: true,
    mediaKinds: ['text', 'image', 'video'] as const,
    modelCount: 0,
    fieldStatuses: [],
    configurationStatus: { state: 'ready' as const },
  }))
  const api = createProviderInstallationSettingsApi(
    {
      listProviderInstallationDefinitions: async () => ({
        registryFingerprint: fingerprint,
        definitions: [
          {
            id: 'minimax',
            displayNameKey: 'provider.minimax.label',
            classification: 'official',
            vendorGroupId: 'minimax',
            vendorGroupLabelKey: 'provider.minimax.label',
            mediaKinds: ['text', 'image', 'video', 'audio'],
            setupFields: [],
          },
        ],
      }),
      upsertProviderInstallation,
    },
    'zh',
  )
  await api.addProviderService?.({ installationId: 'installation', mediaKind: 'video' })
  expect(upsertProviderInstallation).toHaveBeenCalledExactlyOnceWith({
    registryFingerprint: fingerprint,
    providerInstallationId: 'installation',
    addService: 'video',
  })
})
