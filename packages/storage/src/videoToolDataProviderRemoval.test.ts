import type { ImageTask } from '@hoodmagic/image-core'
import { describe, expect, it } from 'vitest'

import type { MediaModelConfig, ProviderConnection, V5ProviderCatalog } from './providerConfigurationV5'
import {
  type ModelDiscoveryState,
  type ProviderModelDiscoveryV1,
  providerModelDiscoveryIdentity,
  providerModelDiscoveryRemovalIdentity,
} from './providerModelDiscoveryV1'
import { sanitizeVideoToolData, toPersistedVideoToolData } from './videoToolData'
import { createDefaultVideoToolData } from './videoToolDataDefaults'

const timestamp = '2026-09-09T01:00:00.000Z'
// Actual public identity fixtures from ProviderInstallationProjection's v1
// one-way mapping, deliberately different from each catalog profile id.
const installationIds: Readonly<Record<string, string>> = {
  sd2: 'installation_d5f64f92f5b4882ab0024f39920b07a4',
  mini: 'installation_710e696c854409fec191e6bf33d5b99b',
  openai: 'installation_11a46ccff0af5aa5ef827d69a5677230',
  ark: 'installation_4d12e858cc0f7d1930dcefdaa0329e0b',
}
const connection = (
  id: string,
  providerProfileId: string,
  slotId: ProviderConnection['slotId'],
  endpointSchemaId: ProviderConnection['endpointSchemaId'],
  credentialSchemaId: ProviderConnection['credentialSchemaId'],
): ProviderConnection => ({
  id,
  providerProfileId,
  slotId,
  endpointSchemaId,
  endpointConfig: { baseUrl: 'https://provider.example.test' },
  credentialSchemaId,
  credentialBindingId: `${id}-credential-binding`,
  enabled: true,
})

const model = (
  id: string,
  providerConnectionId: string,
  mediaKind: MediaModelConfig['mediaKind'],
  adapterId: MediaModelConfig['adapterId'],
  capabilitySchemaId: MediaModelConfig['capabilitySchemaId'],
): MediaModelConfig => ({
  id,
  providerConnectionId,
  mediaKind,
  adapterId,
  capabilitySchemaId,
  upstreamModel: `${id}-upstream`,
  label: `${id} retained label`,
  contractVersion: 1,
  capabilityValues: {},
  enabled: true,
})

const mixedCatalog = (): V5ProviderCatalog => ({
  version: 5,
  providerProfiles: [
    { id: 'sd2', providerDefinitionId: 'hoodmagic', name: 'HoodMagic-SD2', enabled: true },
    { id: 'mini', providerDefinitionId: 'minimax', name: 'My MiniMax account', enabled: true },
    { id: 'openai', providerDefinitionId: 'openai-compatible', name: 'My image account', enabled: true },
    { id: 'ark', providerDefinitionId: 'volcengine', name: 'Official video account', enabled: true },
  ],
  providerConnections: [
    connection(
      'sd2-video',
      'sd2',
      'video-generation',
      'endpoint.hoodmagic-seedance.v1',
      'credential.hoodmagic-bearer.v1',
    ),
    connection('mini-video', 'mini', 'video-generation', 'endpoint.minimax-h3.v1', 'credential.minimax-bearer.v1'),
    connection('mini-text', 'mini', 'text-generation', 'endpoint.minimax-h3.v1', 'credential.minimax-bearer.v1'),
    connection('mini-image', 'mini', 'image-generation', 'endpoint.minimax-h3.v1', 'credential.minimax-bearer.v1'),
    connection(
      'openai-image',
      'openai',
      'image-generation',
      'endpoint.openai-compatible.v1',
      'credential.openai-bearer.v1',
    ),
    connection(
      'ark-video',
      'ark',
      'video-generation',
      'endpoint.volcengine-seedance-url.v1',
      'credential.volcengine-ark.v1',
    ),
  ],
  mediaModelConfigs: [
    model('sd2-model', 'sd2-video', 'video', 'hoodmagic.seedance', 'capability.hoodmagic.seedance.v1'),
    model('mini-video-model', 'mini-video', 'video', 'minimax.h3', 'capability.minimax.h3.v1'),
    model('mini-text-model', 'mini-text', 'text', 'minimax.chat-completions', 'capability.minimax.chat-completions.v1'),
    model('mini-image-model', 'mini-image', 'image', 'minimax.images', 'capability.minimax.images.v1'),
    model('openai-image-model', 'openai-image', 'image', 'openai.images', 'capability.openai.images.v1'),
    model('ark-video-model', 'ark-video', 'video', 'volcengine.seedance', 'capability.volcengine.seedance.v1'),
  ],
  retiredModelBindings: [
    {
      modelConfigId: 'old-sd2-video',
      mediaKind: 'video',
      retiredProtocol: 'hoodmagic-openai-video',
      label: 'Old SD2 video',
      retiredAtDataVersion: 5,
      reasonCode: 'model_protocol_retired',
    },
    {
      modelConfigId: 'old-hoodmagic-audio',
      mediaKind: 'audio',
      retiredProtocol: 'hoodmagic-speech',
      label: 'Old HoodMagic audio',
      retiredAtDataVersion: 5,
      reasonCode: 'model_protocol_retired',
    },
    {
      modelConfigId: 'old-openai-audio',
      mediaKind: 'audio',
      retiredProtocol: 'openai-speech',
      label: 'Retained legacy OpenAI audio',
      retiredAtDataVersion: 5,
      reasonCode: 'model_protocol_retired',
    },
  ],
  defaults: {
    defaultTextModelId: 'mini-text-model',
    defaultImageModelId: 'openai-image-model',
    defaultVideoModelId: 'sd2-model',
  },
})

const discoveryFor = (catalog: V5ProviderCatalog): ProviderModelDiscoveryV1 => {
  const models: readonly ModelDiscoveryState[] = catalog.mediaModelConfigs.map((entry) => ({
    providerInstallationId:
      installationIds[
        catalog.providerConnections.find((candidate) => candidate.id === entry.providerConnectionId)
          ?.providerProfileId ?? ''
      ] ?? '',
    providerConnectionId: entry.providerConnectionId,
    adapterId: entry.adapterId,
    contractVersion: 1,
    upstreamModel: entry.upstreamModel,
    displayLabel: entry.label,
    modelConfigId: entry.id,
    strategy: 'builtin',
    remoteState: 'present',
    missingConfirmationCount: 0,
    supported: true,
    supportDescriptorId: `support.${entry.id}`,
    contractEvidenceRevision: 'contract-v1',
  }))
  return {
    version: 1,
    providers: catalog.providerProfiles.map((profile) => ({
      providerInstallationId: installationIds[profile.id] ?? profile.id,
      strategy: 'builtin',
      lastSyncState: 'succeeded',
      completedAt: timestamp,
      reasonCodes: [],
    })),
    models,
    removedModels: models.flatMap((entry) => [
      { identity: providerModelDiscoveryRemovalIdentity(entry), removedAt: timestamp },
      { identity: providerModelDiscoveryIdentity(entry), removedAt: timestamp },
    ]),
  }
}

const imageTask: ImageTask = {
  id: 'retained-image-task',
  type: 'image_generation',
  status: 'failed',
  createdAt: timestamp,
  updatedAt: timestamp,
  request: {
    providerProfileId: 'openai',
    modelConfigId: 'openai-image-model',
    upstreamModelSnapshot: 'openai-image-model-upstream',
    configurationFingerprint: 'configuration-fingerprint',
    prompt: 'Fixture image',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    origin: { kind: 'chat', workspaceItemId: 'retained-chat' },
  },
  error: { code: 'image2_upstream_error', message: 'Image provider rejected the request with HTTP 503.', status: 503 },
}

describe('VideoToolData retired video provider cleanup', () => {
  it('removes only retired SD2 while preserving MiniMax video, credential identities and deletion intent', () => {
    const catalog = mixedCatalog()
    const source = {
      ...createDefaultVideoToolData(),
      providerConfigurationV5: catalog,
      providerModelDiscoveryV1: discoveryFor(catalog),
      imageTasks: [imageTask],
      workspaceItems: [
        {
          id: 'retained-chat',
          kind: 'chat',
          title: 'Retained chat',
          createdAt: timestamp,
          updatedAt: timestamp,
          sortOrder: 0,
          taskIds: [],
        },
      ],
    }
    const sourceSnapshot = structuredClone(source)
    const result = sanitizeVideoToolData(source)
    const actual = result.providerConfigurationV5

    expect(actual.providerProfiles).toEqual(catalog.providerProfiles.filter(({ id }) => id !== 'sd2'))
    expect(actual.providerConnections).toEqual(
      catalog.providerConnections.filter(({ id }) => id !== 'sd2-video'),
    )
    expect(actual.mediaModelConfigs.map(({ id }) => id)).toEqual([
      'mini-video-model',
      'mini-text-model',
      'mini-image-model',
      'openai-image-model',
      'ark-video-model',
    ])
    expect(actual.mediaModelConfigs.filter(({ mediaKind }) => mediaKind !== 'video')).toEqual(
      catalog.mediaModelConfigs.filter(({ mediaKind }) => mediaKind !== 'video'),
    )
    expect(actual.retiredModelBindings).toEqual(
      catalog.retiredModelBindings.filter(({ retiredProtocol }) => retiredProtocol === 'openai-speech'),
    )
    expect(actual.defaults).toEqual({
      defaultTextModelId: 'mini-text-model',
      defaultImageModelId: 'openai-image-model',
    })
    expect(result.settings).not.toHaveProperty('defaultVideoModelId')
    expect(result.settings.defaultImageModelId).toBe('openai-image-model')
    expect(result.imageTasks).toEqual([imageTask])
    expect(result.workspaceItems).toEqual(source.workspaceItems)
    expect(source).toEqual(sourceSnapshot)

    expect(
      result.providerModelDiscoveryV1.providers.map(({ providerInstallationId }) => providerInstallationId).sort(),
    ).toEqual([installationIds.ark, installationIds.mini, installationIds.openai].sort())
    expect(result.providerModelDiscoveryV1.models).toHaveLength(5)
    expect(result.providerModelDiscoveryV1.removedModels).toHaveLength(10)
    expect(JSON.stringify(result.providerModelDiscoveryV1)).not.toContain('sd2')
    expect(JSON.stringify(result.providerModelDiscoveryV1)).not.toContain(installationIds.sd2)
    expect(result.providerModelDiscoveryV1.models).toContainEqual(discoveryFor(catalog).models.find(entry => entry.providerConnectionId === 'mini-video'))
    expect(result.providerModelDiscoveryV1.removedModels).toEqual(expect.arrayContaining(
      discoveryFor(catalog).removedModels!.filter(entry => entry.identity.includes('mini-video')),
    ))
  })

  it.each(['ark-video-model', 'mini-video-model'])('keeps official default %s after persistence and restart', (defaultVideoModelId) => {
    const catalog = mixedCatalog()
    const first = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      providerConfigurationV5: {
        ...catalog,
        defaults: { ...catalog.defaults, defaultVideoModelId },
      },
      providerModelDiscoveryV1: discoveryFor(catalog),
    })
    const second = sanitizeVideoToolData(JSON.parse(JSON.stringify(toPersistedVideoToolData(first))))

    expect(first.providerConfigurationV5.defaults.defaultVideoModelId).toBe(defaultVideoModelId)
    expect(first.settings.defaultVideoModelId).toBe(defaultVideoModelId)
    expect(second).toEqual(first)
  })

  it('does not let discovery metadata remove a retained text connection', () => {
    const catalog = mixedCatalog()
    const discovery = discoveryFor(catalog)
    const result = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      providerConfigurationV5: catalog,
      providerModelDiscoveryV1: {
        ...discovery,
        models: discovery.models.map((entry) =>
          entry.providerConnectionId === 'mini-text' ? { ...entry, adapterId: 'minimax.h3' } : entry,
        ),
      },
    })

    expect(result.providerConfigurationV5.providerConnections.some(({ id }) => id === 'mini-text')).toBe(true)
    expect(result.providerConfigurationV5.mediaModelConfigs.some(({ id }) => id === 'mini-text-model')).toBe(true)
    expect(result.providerModelDiscoveryV1.models.filter(({ adapterId }) => adapterId === 'minimax.h3')).toHaveLength(2)
  })

  it('preserves an empty configuration without creating defaults, profiles or tombstones', () => {
    const result = sanitizeVideoToolData(createDefaultVideoToolData())

    expect(result.providerConfigurationV5).toEqual(createDefaultVideoToolData().providerConfigurationV5)
    expect(result.providerModelDiscoveryV1).toEqual({ version: 1, providers: [], models: [] })
    expect(sanitizeVideoToolData(JSON.parse(JSON.stringify(toPersistedVideoToolData(result))))).toEqual(result)
  })

  it('also removes discovery summaries and orphaned removals using historical raw installation ids', () => {
    const catalog = mixedCatalog()
    const discovery = discoveryFor(catalog)
    const result = sanitizeVideoToolData({
      ...createDefaultVideoToolData(),
      providerConfigurationV5: catalog,
      providerModelDiscoveryV1: {
        ...discovery,
        providers: [
          ...discovery.providers,
          {
            providerInstallationId: 'sd2',
            strategy: 'builtin',
            lastSyncState: 'succeeded',
            completedAt: timestamp,
            reasonCodes: [],
          },
        ],
        removedModels: [
          ...(discovery.removedModels ?? []),
          { identity: JSON.stringify(['sd2', 'previously-removed-connection', 'old-model']), removedAt: timestamp },
          {
            identity: JSON.stringify([installationIds.sd2, 'previously-removed-connection', 'old-model']),
            removedAt: timestamp,
          },
        ],
      },
    })

    expect(result.providerModelDiscoveryV1.providers).toHaveLength(3)
    expect(result.providerModelDiscoveryV1.removedModels).toHaveLength(10)
    expect(JSON.stringify(result.providerModelDiscoveryV1)).not.toContain('previously-removed-connection')
  })
})
