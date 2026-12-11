import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

import {
  createProviderInstallationSettingsApi,
  ProviderInstallationSettingsApiUnavailableError,
} from './ProviderInstallationSettingsContracts'

const contractsSource = readFileSync(new URL('./ProviderInstallationSettingsContracts.ts', import.meta.url), 'utf8')
const editorSource = readFileSync(new URL('./ProviderInstallationEditor.tsx', import.meta.url), 'utf8')
const modelManagerSource = [
  './MediaCatalogSettingsModelManagement.tsx',
  './MediaCatalogSettingsModelManagementActions.tsx',
  './MediaCatalogSettingsModelManagementFilters.tsx',
  './ProviderModelDialogs.tsx',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')

const definitions = [
  {
    id: 'openai-compatible',
    displayNameKey: 'provider.openaiCompatible.label',
    vendorGroupId: 'openai',
    vendorGroupLabelKey: 'provider.openaiCompatible.label',
    classification: 'official' as const,
    mediaKinds: ['text', 'image'] as const,
    setupFields: [
      { key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text' as const, required: true },
      { key: 'apiKey', labelKey: 'credential.apiKey', control: 'secret_text' as const, required: true },
    ],
    connectionScopes: [
      {
        id: 'openai.language-image',
        labelKey: 'provider.connection.languageImage',
        mediaKinds: ['text', 'image'] as const,
      },
    ],
  },
  {
    id: 'volcengine',
    displayNameKey: 'provider.volcengine.label',
    vendorGroupId: 'volcengine',
    vendorGroupLabelKey: 'provider.volcengine.label',
    classification: 'official' as const,
    mediaKinds: ['video', 'audio'] as const,
    setupFields: [
      { key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text' as const, required: true },
      { key: 'apiKey', labelKey: 'credential.apiKey', control: 'secret_text' as const, required: true },
    ],
    connectionScopes: [
      {
        id: 'volcengine.seedance-video',
        labelKey: 'provider.connection.videoGeneration',
        mediaKinds: ['video'] as const,
      },
      {
        id: 'volcengine.seed-audio',
        labelKey: 'provider.connection.audioGeneration',
        mediaKinds: ['audio'] as const,
      },
    ],
  },
]

const installation = {
  id: 'installation-opaque',
  providerDefinitionId: 'openai-compatible',
  vendorGroupId: 'openai',
  displayName: 'OpenAI 1',
  enabled: true,
  mediaKinds: ['text', 'image'] as const,
  modelCount: 3,
  configurationRevision: '4',
  fieldStatuses: [
    { key: 'baseUrl', configured: true },
    { key: 'apiKey', configured: true },
  ],
  configurationStatus: { state: 'ready' as const },
  lastSync: {
    state: 'partial' as const,
    completedAt: '2026-09-08T00:00:00.000Z',
    reasonCodes: ['provider_model_discovery_partial'],
  },
}

const facadeWithDefinitions = () => ({
  listProviderInstallationDefinitions: vi.fn(async () => ({
    registryFingerprint: 'registry-fixture',
    definitions,
  })),
})

describe('MediaCatalogSettings renderer provider/model management', () => {
  it('projects the current grouped installation DTO into a URL/key-only safe setup manifest', async () => {
    const api = createProviderInstallationSettingsApi(facadeWithDefinitions(), 'zh')
    const projectedDefinitions = await api.listProviderDefinitions()
    expect(projectedDefinitions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'openai-compatible',
          label: 'OpenAI',
          vendorGroupId: 'openai',
          vendorGroupLabel: 'OpenAI',
          mediaKinds: ['text', 'image'],
          fields: [
            { key: 'baseUrl', label: 'API 地址', control: 'text', required: true },
            { key: 'apiKey', label: 'API 密钥', control: 'secret', required: true },
          ],
        }),
        expect.objectContaining({
          id: 'volcengine',
          vendorGroupId: 'volcengine',
          fields: [
            { key: 'baseUrl', label: 'API 地址', control: 'text', required: true },
            { key: 'apiKey', label: 'API 密钥', control: 'secret', required: true },
          ],
        }),
      ]),
    )
    for (const definition of projectedDefinitions) {
      expect(definition).not.toHaveProperty('connectionScopes')
    }
    expect(editorSource).toContain('vendorGroupId')
    expect(editorSource).toContain('name={field.key}')
    expect(editorSource).toContain("field.control === 'secret' && !showDraft")
    expect(editorSource).toContain('configurationValues')
    expect(editorSource).not.toContain('connectionScopes')
    expect(editorSource).not.toContain('connectionScope')
    expect(editorSource).toContain('item.compatibleProtocol')
    expect(editorSource).not.toContain('seedance_video')
    expect(editorSource).not.toContain('region')
    expect(editorSource).not.toContain('project')
    expect(contractsSource).toContain('endpointValues')
    expect(contractsSource).toContain('writeOnlySecretValues')
    expect(contractsSource).toContain('configurationValues:')
  })

  it('forwards URL/key fields without exposing or submitting a connection scope', async () => {
    const upsertProviderInstallation = vi.fn(async () => installation)
    const api = createProviderInstallationSettingsApi(
      {
        ...facadeWithDefinitions(),
        upsertProviderInstallation,
      },
      'en',
    )

    await expect(
      api.upsertProviderInstallation({
        providerDefinitionId: 'openai-compatible',
        configurationValues: {
          apiKey: 'replacement-key',
          baseUrl: 'https://example.invalid/v1',
        },
      }),
    ).resolves.toMatchObject({
      id: 'installation-opaque',
      label: 'OpenAI 1',
      vendorGroupId: 'openai',
    })
    expect(upsertProviderInstallation).toHaveBeenCalledWith({
      registryFingerprint: 'registry-fixture',
      providerDefinitionId: 'openai-compatible',
      apiKey: 'replacement-key',
      url: 'https://example.invalid/v1',
    })
  })

  it('partitions non-scoped setup values and omits blank edits', async () => {
    const upsertProviderInstallation = vi.fn(async () => installation)
    const api = createProviderInstallationSettingsApi(
      {
        listProviderInstallationDefinitions: vi.fn(async () => ({
          registryFingerprint: 'registry-fixture',
          definitions: [
            {
              id: 'generic-provider',
              displayNameKey: 'provider.openaiCompatible.label',
              vendorGroupId: 'generic',
              vendorGroupLabelKey: 'provider.openaiCompatible.label',
              classification: 'custom' as const,
              mediaKinds: ['image'] as const,
              setupFields: [
                { key: 'baseUrl', labelKey: 'endpoint.baseUrl', control: 'text' as const, required: true },
                {
                  key: 'region',
                  labelKey: 'endpoint.region',
                  control: 'select' as const,
                  required: false,
                  options: [{ value: 'cn-beijing', labelKey: 'endpoint.region.cnBeijing' }],
                },
                { key: 'apiKey', labelKey: 'credential.apiKey', control: 'secret_text' as const, required: true },
              ],
            },
          ],
        })),
        upsertProviderInstallation,
      },
      'en',
    )

    await api.upsertProviderInstallation({
      providerInstallationId: 'installation-opaque',
      providerDefinitionId: 'generic-provider',
      configurationValues: {
        apiKey: '   ',
        baseUrl: '  ',
        region: 'cn-beijing',
      },
    })

    expect(upsertProviderInstallation).toHaveBeenCalledWith({
      registryFingerprint: 'registry-fixture',
      providerInstallationId: 'installation-opaque',
      providerDefinitionId: 'generic-provider',
      endpointValues: { region: 'cn-beijing' },
    })
  })

  it('preserves Main-projected group, redacted configuration, and synchronization state', async () => {
    const api = createProviderInstallationSettingsApi(
      {
        ...facadeWithDefinitions(),
        listProviderInstallations: async () => [installation],
      },
      'zh',
    )

    await expect(api.listProviderInstallations()).resolves.toEqual([
      expect.objectContaining({
        id: 'installation-opaque',
        providerLabel: 'OpenAI',
        credentialState: 'configured',
        modelCount: 3,
        lastSync: {
          state: 'partial',
          completedAt: '2026-09-08T00:00:00.000Z',
          reasonCodes: ['provider_model_discovery_partial'],
        },
      }),
    ])
  })

  it('uses the exposed recovery command and forwards atomic batch commands', async () => {
    const restoreManagedProviderModel = vi.fn(async () => {})
    const setManagedProviderModelEnabled = vi.fn(async () => {})
    const removeManagedProviderModels = vi.fn(async () => {})
    const api = createProviderInstallationSettingsApi(
      {
        ...facadeWithDefinitions(),
        restoreManagedProviderModel,
        setManagedProviderModelEnabled,
        removeManagedProviderModels,
      },
      'en',
    )

    await api.restoreManagedModel({ modelConfigId: 'removed-model' })
    await api.setManagedModelsEnabled({ modelConfigIds: ['model-a', 'model-b'], enabled: true })
    await api.removeManagedModels({ modelConfigIds: ['model-a', 'model-b'] })

    expect(restoreManagedProviderModel).toHaveBeenCalledWith({
      registryFingerprint: 'registry-fixture',
      modelConfigId: 'removed-model',
    })
    expect(setManagedProviderModelEnabled).toHaveBeenCalledOnce()
    expect(setManagedProviderModelEnabled).toHaveBeenCalledWith({
      registryFingerprint: 'registry-fixture',
      modelConfigIds: ['model-a', 'model-b'],
      enabled: true,
    })
    expect(removeManagedProviderModels).toHaveBeenCalledOnce()
    expect(removeManagedProviderModels).toHaveBeenCalledWith({
      registryFingerprint: 'registry-fixture',
      modelConfigIds: ['model-a', 'model-b'],
    })
  })

  it('renders model lifecycle, source, support, unclassified, recovery, default selection, and the narrow manual add path', () => {
    for (const value of [
      'catalogSource',
      'supportState',
      'lifecycle',
      'unclassified',
      'restoreManagedModel',
      'setManagedModelsEnabled',
      'removeManagedModels',
      'setDefaultManagedModel',
      'candidateActivationUnavailable',
      'addManagedModel',
      'providerId',
      'modelId',
      'media-model-manual-form',
    ]) {
      expect(modelManagerSource).toContain(value)
    }
    expect(modelManagerSource).not.toContain('manualAddUnavailable')
    expect(modelManagerSource).not.toContain('renameProviderInstallation')
  })

  it('fails closed when a required public bridge method is absent', async () => {
    const api = createProviderInstallationSettingsApi(facadeWithDefinitions(), 'zh')
    await expect(api.restoreManagedModel({ modelConfigId: 'removed-model' })).rejects.toBeInstanceOf(
      ProviderInstallationSettingsApiUnavailableError,
    )
  })
})
