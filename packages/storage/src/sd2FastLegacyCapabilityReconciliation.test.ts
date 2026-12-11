import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ImageTask } from '@hoodmagic/image-core'
import { describe, expect, it, vi } from 'vitest'

import * as atomicJson from '../../../apps/video-tool/src/main/persistence/atomicJson'
import { VideoToolDataStore } from '../../../apps/video-tool/src/main/videoToolDataStore'
import type { V5ProviderCatalog } from './providerConfigurationV5'
import { sanitizeVideoToolData } from './videoToolData'
import { createDefaultVideoToolData } from './videoToolDataDefaults'

const timestamp = '2026-09-09T01:00:00.000Z'
const isolatedFixtureRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../tmp')

const createLegacyDocument = () => {
  const providerConfigurationV5: V5ProviderCatalog = {
    version: 5,
    providerProfiles: [
      { id: 'sd2', providerDefinitionId: 'hoodmagic', name: 'HoodMagic-SD2', enabled: true },
      { id: 'image-profile', providerDefinitionId: 'openai-compatible', name: 'Retained image account', enabled: true },
    ],
    providerConnections: [
      {
        id: 'sd2-video',
        providerProfileId: 'sd2',
        slotId: 'video-generation',
        endpointSchemaId: 'endpoint.hoodmagic-seedance.v1',
        endpointConfig: { baseUrl: 'https://fixture.example.test' },
        credentialSchemaId: 'credential.hoodmagic-bearer.v1',
        credentialBindingId: 'sd2-binding',
        enabled: true,
      },
      {
        id: 'image-connection',
        providerProfileId: 'image-profile',
        slotId: 'image-generation',
        endpointSchemaId: 'endpoint.openai-compatible.v1',
        endpointConfig: { baseUrl: 'https://images.example.test' },
        credentialSchemaId: 'credential.openai-bearer.v1',
        credentialBindingId: 'retained-image-binding',
        enabled: true,
      },
    ],
    mediaModelConfigs: [
      {
        id: 'sd2-model',
        providerConnectionId: 'sd2-video',
        mediaKind: 'video',
        label: 'My SD2 Fast',
        upstreamModel: 'doubao-seedance-2-0-fast-260128',
        adapterId: 'hoodmagic.seedance',
        contractVersion: 1,
        capabilitySchemaId: 'capability.hoodmagic.seedance.v1',
        capabilityValues: {
          supportedResolutions: ['720p'],
          supportedRatios: ['adaptive'],
          durationMin: 5,
          durationMax: 5,
        },
        enabled: false,
      },
      {
        id: 'image-model',
        providerConnectionId: 'image-connection',
        mediaKind: 'image',
        label: 'My image model',
        upstreamModel: 'gpt-image-2',
        adapterId: 'openai.images',
        contractVersion: 1,
        capabilitySchemaId: 'capability.openai.images.v1',
        capabilityValues: { textToImage: true, supportedSizes: ['1024x1024'] },
        enabled: true,
      },
    ],
    retiredModelBindings: [],
    defaults: { defaultImageModelId: 'image-model', defaultVideoModelId: 'sd2-model' },
  }
  const imageTask: ImageTask = {
    id: 'image-task',
    type: 'image_generation',
    status: 'failed',
    createdAt: timestamp,
    updatedAt: timestamp,
    request: {
      providerProfileId: 'image-profile',
      modelConfigId: 'image-model',
      upstreamModelSnapshot: 'gpt-image-2',
      configurationFingerprint: 'retained-fingerprint',
      prompt: 'Retained fixture request',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 1,
      origin: { kind: 'chat', workspaceItemId: 'chat-retained' },
    },
    error: {
      code: 'image2_upstream_error',
      message: 'Image provider rejected the request with HTTP 503.',
      status: 503,
    },
  }
  return {
    ...createDefaultVideoToolData(),
    settings: {
      ...createDefaultVideoToolData().settings,
      defaultImageModelId: 'image-model',
      defaultVideoModelId: 'sd2-model',
    },
    workspaceItems: [
      {
        id: 'chat-retained',
        kind: 'chat',
        title: 'Retained chat',
        createdAt: timestamp,
        updatedAt: timestamp,
        sortOrder: 0,
        taskIds: [],
      },
    ],
    activeWorkspaceItem: { kind: 'chat', id: 'chat-retained' },
    providerConfigurationV5,
    providerModelDiscoveryV1: {
      version: 1,
      providers: [
        {
          providerInstallationId: 'installation_d5f64f92f5b4882ab0024f39920b07a4',
          strategy: 'builtin',
          lastSyncState: 'succeeded',
          completedAt: timestamp,
          reasonCodes: [],
        },
      ],
      models: [],
    },
    imageTasks: [imageTask],
  }
}

const withLegacyDocument = async (run: (dataPath: string, source: string) => Promise<void>): Promise<void> => {
  await mkdir(isolatedFixtureRoot, { recursive: true })
  const directory = await mkdtemp(join(isolatedFixtureRoot, 'sd2-provider-removal-'))
  const withinRoot = relative(isolatedFixtureRoot, directory)
  if (!withinRoot || withinRoot.startsWith('..') || isAbsolute(withinRoot)) throw new Error('invalid_fixture_cleanup')
  const dataPath = join(directory, 'data.json')
  const source = `${JSON.stringify(createLegacyDocument(), null, 2)}\n`
  try {
    await writeFile(dataPath, source, 'utf8')
    await run(dataPath, source)
  } finally {
    vi.restoreAllMocks()
    await rm(directory, { recursive: true, force: true })
  }
}

describe('SD2 provider removal at the persistent storage boundary', () => {
  it('publishes the cleaned catalog before consumers read it and preserves the other account and image history', async () => {
    await withLegacyDocument(async (dataPath) => {
      const source = createLegacyDocument()
      const result = await new VideoToolDataStore(dataPath).readStrict()
      const catalog = result.providerConfigurationV5

      expect(catalog?.providerProfiles).toEqual(source.providerConfigurationV5.providerProfiles.slice(1))
      expect(catalog?.providerConnections).toEqual(source.providerConfigurationV5.providerConnections.slice(1))
      expect(catalog?.mediaModelConfigs).toEqual(source.providerConfigurationV5.mediaModelConfigs.slice(1))
      expect(catalog?.defaults).toEqual({ defaultImageModelId: 'image-model' })
      expect(result.settings).not.toHaveProperty('defaultVideoModelId')
      expect(result.imageTasks).toEqual(source.imageTasks)
      expect(result.workspaceItems).toEqual(source.workspaceItems)
      expect(result.activeWorkspaceItem).toEqual(source.activeWorkspaceItem)
      expect(result.providerModelDiscoveryV1).toEqual({ version: 1, providers: [], models: [] })
      expect(JSON.parse(await readFile(dataPath, 'utf8')).providerConfigurationV5).toEqual(catalog)
    })
  })

  it('remains removed after a restart without another canonical write or capability reconciliation', async () => {
    await withLegacyDocument(async (dataPath) => {
      const first = await new VideoToolDataStore(dataPath).readStrict()
      const persisted = await readFile(dataPath, 'utf8')
      const writeSpy = vi.spyOn(atomicJson, 'atomicWriteJson')
      const reopened = await new VideoToolDataStore(dataPath).readStrict()

      expect(reopened).toEqual(first)
      expect(await readFile(dataPath, 'utf8')).toBe(persisted)
      expect(writeSpy).not.toHaveBeenCalled()
    })
  })

  it('preserves the original bytes when cleanup publication fails and completes on the next read', async () => {
    await withLegacyDocument(async (dataPath, source) => {
      const writeSpy = vi.spyOn(atomicJson, 'atomicWriteJson').mockRejectedValueOnce(new Error('fixture_commit_failed'))
      await expect(new VideoToolDataStore(dataPath).readStrict()).rejects.toThrow('fixture_commit_failed')

      expect(await readFile(dataPath, 'utf8')).toBe(source)
      writeSpy.mockRestore()
      const retried = await new VideoToolDataStore(dataPath).readStrict()
      expect(retried).toEqual(sanitizeVideoToolData(createLegacyDocument()))
      expect(retried.providerConfigurationV5?.providerProfiles.map(({ id }) => id)).toEqual(['image-profile'])
    })
  })

  it('also removes an old provider reintroduced by a transaction while saving unrelated settings', async () => {
    await withLegacyDocument(async (dataPath) => {
      const store = new VideoToolDataStore(dataPath)
      const before = await store.readStrict()
      const saved = await store.transact((current) => ({
        ...current,
        settings: { ...current.settings, appearanceTheme: 'light' },
        providerConfigurationV5: createLegacyDocument().providerConfigurationV5,
      }))
      const reopened = await new VideoToolDataStore(dataPath).readStrict()

      expect(saved.providerConfigurationV5).toEqual(before.providerConfigurationV5)
      expect(saved.settings.appearanceTheme).toBe('light')
      expect(saved.imageTasks).toEqual(before.imageTasks)
      expect(reopened).toEqual(saved)
    })
  })
})
