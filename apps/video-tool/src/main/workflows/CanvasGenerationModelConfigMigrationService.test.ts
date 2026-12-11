import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { WorkflowDocument, WorkflowVideoGenerationNode } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../media/mediaConfigurationV5Service'
import * as atomicJson from '../persistence/atomicJson'
import {
  CanvasGenerationModelConfigMigrationService,
  createCanvasModelConfigMigrationAwareRepository,
} from './CanvasGenerationModelConfigMigrationService'
import { WorkflowRepository } from './workflowRepository'

const temporaryDirectories: string[] = []
const projectRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

const createTemporaryDirectory = async (): Promise<string> => {
  const root = join(projectRoot, 'tmp', 'canvas-model-config-migration-service-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'repository-'))
  temporaryDirectories.push(directory)
  return directory
}

const catalog = (): ProviderConfigurationV5RuntimeCatalogPublicDto => ({
  version: 5,
  providerProfiles: [
    {
      id: 'profile-1',
      providerDefinitionId: 'volcengine',
      name: 'Volcengine',
      enabled: true,
    },
  ],
  providerConnections: [
    {
      id: 'connection-1',
      providerProfileId: 'profile-1',
      slotId: 'generation',
      enabled: true,
      endpoint: { status: 'configured' },
      credential: { fields: [], complete: true, usable: true },
      configurationStatus: { state: 'complete' },
    },
  ],
  mediaModelConfigs: [
    {
      id: 'model-video',
      providerConnectionId: 'connection-1',
      mediaKind: 'video',
      label: 'Seedance',
      upstreamModel: 'seedance-reviewed',
      adapterId: 'volcengine.seedance',
      contractVersion: 1,
      capabilitySchemaId: 'capability.volcengine.seedance.v1',
      capabilityValues: {
        textToVideo: true,
        imageToVideo: true,
        supportedResolutions: ['720p'],
        supportedRatios: ['16:9'],
        durationMin: 5,
        durationMax: 5,
        supportsAudio: false,
        supportsWebSearch: false,
        supportsLastFrame: false,
      },
      enabled: true,
      buildStatus: { state: 'supported' },
      configurationStatus: { state: 'complete' },
      connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' },
      runtimeReadiness: { state: 'ready' },
      surfaceAvailability: { chat: { state: 'ready' }, canvas: { state: 'ready' } },
    },
  ],
  retiredModelBindings: [],
  defaults: {},
})

const withLegacyVideo = (workflow: WorkflowDocument): WorkflowDocument => ({
  ...workflow,
  nodes: workflow.nodes.map((node) =>
    node.type === 'video_generation'
      ? ({
          ...node,
          data: {
            ...node.data,
            provider: 'volcengine',
            model: 'seedance-reviewed',
          },
        } satisfies WorkflowVideoGenerationNode)
      : node,
  ),
})

const createFixture = async () => {
  const dataDirectory = await createTemporaryDirectory()
  const onWorkflowUpdated = vi.fn()
  const repository = new WorkflowRepository({
    dataDirectory,
    now: () => '2026-09-05T01:00:00.000Z',
    onWorkflowUpdated,
  })
  const initial = await repository.getPrimaryWorkflow('model-config-migration')
  const legacy = await repository.saveWorkflow({
    workflow: withLegacyVideo(initial),
    expectedRevision: initial.revision,
  })
  onWorkflowUpdated.mockClear()
  const listRuntimeCatalog = vi.fn(async () => catalog())
  const service = new CanvasGenerationModelConfigMigrationService({
    repository,
    listRuntimeCatalog,
  })
  return { legacy, listRuntimeCatalog, onWorkflowUpdated, repository, service }
}

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('CanvasGenerationModelConfigMigrationService', () => {
  it('persists one revision and notification, then performs an idempotent no-op', async () => {
    const fixture = await createFixture()

    const migrated = await fixture.service.migrateWorkflow(fixture.legacy.id)

    expect(fixture.listRuntimeCatalog).toHaveBeenCalledTimes(1)
    expect(migrated.revision).toBe(fixture.legacy.revision + 1)
    expect(migrated.updatedAt).toBe('2026-09-05T01:00:00.000Z')
    expect(migrated.nodes.find((node) => node.type === 'video_generation')).toMatchObject({
      data: {
        modelConfigId: 'model-video',
        provider: 'volcengine',
        model: 'seedance-reviewed',
      },
    })
    expect(fixture.onWorkflowUpdated).toHaveBeenCalledExactlyOnceWith(migrated)
    await expect(fixture.repository.getWorkflow(fixture.legacy.id)).resolves.toEqual(migrated)

    fixture.onWorkflowUpdated.mockClear()
    const repeated = await fixture.service.migrateWorkflow(fixture.legacy.id)

    expect(fixture.listRuntimeCatalog).toHaveBeenCalledTimes(2)
    expect(repeated).toEqual(migrated)
    expect(repeated.revision).toBe(migrated.revision)
    expect(repeated.updatedAt).toBe(migrated.updatedAt)
    expect(fixture.onWorkflowUpdated).not.toHaveBeenCalled()
  })

  it('keeps the persisted workflow and notification state unchanged when the atomic write fails', async () => {
    const fixture = await createFixture()
    const writeFailure = new Error('simulated atomic write failure')
    vi.spyOn(atomicJson, 'atomicWriteJson').mockRejectedValue(writeFailure)

    await expect(fixture.service.migrateWorkflow(fixture.legacy.id)).rejects.toBe(writeFailure)
    await expect(fixture.repository.getWorkflow(fixture.legacy.id)).resolves.toEqual(fixture.legacy)
    expect(fixture.onWorkflowUpdated).not.toHaveBeenCalled()
  })

  it('does not enter repository migration when runtime catalog loading fails', async () => {
    const catalogFailure = new Error('catalog unavailable')
    const repository = {
      migrateCanvasGenerationModelConfigIds: vi.fn(),
    }
    const service = new CanvasGenerationModelConfigMigrationService({
      repository,
      listRuntimeCatalog: vi.fn().mockRejectedValue(catalogFailure),
    })

    await expect(service.migrateWorkflow('workflow-1')).rejects.toBe(catalogFailure)
    expect(repository.migrateCanvasGenerationModelConfigIds).not.toHaveBeenCalled()
  })

  it('keeps zero and multiple matches unchanged without a save or notification', async () => {
    const fixture = await createFixture()
    const duplicate = catalog().mediaModelConfigs[0]
    if (!duplicate) throw new Error('Expected the catalog fixture model.')
    fixture.listRuntimeCatalog.mockResolvedValue({
      ...catalog(),
      mediaModelConfigs: [
        duplicate,
        {
          ...duplicate,
          id: 'model-video-duplicate',
        },
      ],
    })

    const unresolved = await fixture.service.migrateWorkflow(fixture.legacy.id)

    expect(unresolved).toEqual(fixture.legacy)
    expect(unresolved.revision).toBe(fixture.legacy.revision)
    expect(unresolved.nodes.find((node) => node.type === 'video_generation')?.data).not.toHaveProperty('modelConfigId')
    expect(fixture.onWorkflowUpdated).not.toHaveBeenCalled()
  })

  it('wraps primary workflow reads with the same Main-owned migration service', async () => {
    const fixture = await createFixture()
    const migrationAwareRepository = createCanvasModelConfigMigrationAwareRepository(
      fixture.repository,
      fixture.service,
    )

    const migrated = await migrationAwareRepository.getPrimaryWorkflowWithModelConfigMigration('model-config-migration')

    expect(migrated.revision).toBe(fixture.legacy.revision + 1)
    expect(migrated.nodes.find((node) => node.type === 'video_generation')).toMatchObject({
      data: { modelConfigId: 'model-video' },
    })
    expect(fixture.listRuntimeCatalog).toHaveBeenCalledOnce()
  })
})
