import { describe, expect, it, vi } from 'vitest'

import { createDefaultVideoToolData, migrateProviderConfigurationV4ToV5, type VideoToolData } from '@hoodmagic/storage'

import { createBuiltInProviderCapabilityRegistry } from './registry/builtInProviderCapabilityRegistry'
import { createProviderConfigurationV5CredentialMigration } from './providerConfigurationV5CredentialMigration'

const createV4Catalog = () => {
  const legacyProfile: VideoToolData['mediaProviderProfiles'][number] = {
    id: 'legacy-profile',
    name: 'Legacy profile',
    baseUrl: 'https://example.test',
    credentialId: 'legacy-credential',
    enabled: true,
    modelConfigs: [
      {
        id: 'text-model',
        providerId: 'legacy-profile',
        mediaKind: 'text',
        label: 'Legacy text model',
        upstreamModel: 'gpt-compatible',
        protocol: 'openai-llm',
        enabled: true,
        capabilities: { textToText: true },
      },
      {
        id: 'video-model',
        providerId: 'legacy-profile',
        mediaKind: 'video',
        label: 'Legacy video model',
        upstreamModel: 'seedance-compatible',
        protocol: 'volcengine-seedance',
        enabled: true,
        capabilities: {
          supportedResolutions: ['720p'],
          supportedRatios: ['16:9'],
          durationMin: 4,
          durationMax: 12,
          supportsAudio: true,
          supportsWebSearch: true,
          supportsLastFrame: true,
        },
      },
    ],
  }
  return {
    version: 4,
    settings: {},
    mediaProviderProfiles: [legacyProfile],
  } as const
}

const migrationData = (): VideoToolData => {
  const data = createDefaultVideoToolData()
  const v4Catalog = createV4Catalog()
  const providerConfigurationV5 = migrateProviderConfigurationV4ToV5(v4Catalog).mainOnly.catalog
  return {
    ...data,
    settings: { ...data.settings, ...v4Catalog.settings },
    mediaProviderProfiles: [...v4Catalog.mediaProviderProfiles],
    providerConfigurationV5,
  }
}

const providerConnections = (data: VideoToolData) => {
  const catalog = data.providerConfigurationV5
  if (!catalog) throw new Error('Test data must include a V5 provider configuration.')
  return catalog.providerConnections
}

describe('provider configuration V5 credential migration', () => {
  it('fans out a real mixed V4 profile credential to every derived V5 connection before catalog publication', async () => {
    const data = migrationData()
    const connections = providerConnections(data)
    const bindings = new Map<string, string>()
    const credentialStore = {
      get: vi.fn(async () => 'legacy-secret'),
      bindingStatus: vi.fn(async (bindingId: string) => ({
        schemaId: 'credential.openai-bearer.v1',
        fields: [{ fieldKey: 'apiKey', configured: bindings.has(bindingId) }],
        complete: bindings.has(bindingId),
        usable: true,
      })),
      replaceBinding: vi.fn(async (bindingId: string, _schema, values: { apiKey?: string }) => {
        bindings.set(bindingId, values.apiKey ?? '')
      }),
      deleteBinding: vi.fn(async (bindingId: string) => {
        bindings.delete(bindingId)
      }),
    }
    const migration = createProviderConfigurationV5CredentialMigration(
      credentialStore,
      createBuiltInProviderCapabilityRegistry(),
    )

    const prepared = await migration.prepare(data)

    expect(
      connections.every((connection) => connection.providerProfileId.startsWith('v5-profile:legacy-profile:')),
    ).toBe(true)
    expect(credentialStore.get).toHaveBeenCalledWith('legacy-credential')
    expect(credentialStore.replaceBinding).toHaveBeenCalledTimes(connections.length)
    expect(connections.every((connection) => bindings.get(connection.credentialBindingId) === 'legacy-secret')).toBe(
      true,
    )
    await prepared.rollback()
    expect(connections.every((connection) => !bindings.has(connection.credentialBindingId))).toBe(true)
  })

  it('deletes every newly-created binding when a later fan-out step fails', async () => {
    const data = migrationData()
    const connections = providerConnections(data)
    const [firstConnection] = connections
    if (!firstConnection) throw new Error('Test data must include a provider connection.')
    const deleted: string[] = []
    const credentialStore = {
      get: vi.fn(async () => 'legacy-secret'),
      bindingStatus: vi.fn(async () => ({
        schemaId: 'credential.openai-bearer.v1',
        fields: [{ fieldKey: 'apiKey', configured: false }],
        complete: false,
        usable: true,
      })),
      replaceBinding: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('write failed')),
      deleteBinding: vi.fn(async (bindingId: string) => {
        deleted.push(bindingId)
      }),
    }
    const migration = createProviderConfigurationV5CredentialMigration(
      credentialStore,
      createBuiltInProviderCapabilityRegistry(),
    )

    await expect(migration.prepare(data)).rejects.toThrow('write failed')
    expect(deleted).toEqual([firstConnection.credentialBindingId])
  })

  it('reports an aggregate migration failure when credential rollback cannot remove a created binding', async () => {
    const data = migrationData()
    const credentialStore = {
      get: vi.fn(async () => 'legacy-secret'),
      bindingStatus: vi.fn(async () => ({
        schemaId: 'credential.openai-bearer.v1',
        fields: [{ fieldKey: 'apiKey', configured: false }],
        complete: false,
        usable: true,
      })),
      replaceBinding: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('write failed')),
      deleteBinding: vi.fn(async () => {
        throw new Error('rollback delete failed')
      }),
    }
    const migration = createProviderConfigurationV5CredentialMigration(
      credentialStore,
      createBuiltInProviderCapabilityRegistry(),
    )

    await expect(migration.prepare(data)).rejects.toMatchObject({
      name: 'AggregateError',
      message: 'V5 provider credential fan-out and rollback both failed.',
    })
  })
})
