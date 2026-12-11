import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { createAcceptedGenerationRun, type GenerationArtifact, type GenerationRun } from '@hoodmagic/generation-core'
import { createDefaultVideoToolData, type ProviderModelDiscoveryV1, type V5ProviderCatalog } from '@hoodmagic/storage'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'

import { createMainCoreProviderRuntimeServices } from '../../../bootstrap/MainCoreProviderRuntimeServices'
import { VideoToolDataStore } from '../../../videoToolDataStore'
import { JsonGenerationStore } from '../JsonGenerationStore'
import { initializeGenerationStorage } from './GenerationStorageRuntime'

const workerBundle = vi.hoisted(() => ({ directory: '' }))
const sqliteWorkerBundle = vi.hoisted(() => ({ directory: '' }))

vi.mock('./GenerationStorageBootstrapWorker?nodeWorker', async () => {
  const [{ mkdirSync, mkdtempSync }, { join: joinPath, resolve: resolvePath }, { Worker }, { build }] =
    await Promise.all([import('node:fs'), import('node:path'), import('node:worker_threads'), import('vite')])
  const temporaryDirectory = resolvePath(process.cwd(), '..', '..', 'tmp')
  mkdirSync(temporaryDirectory, { recursive: true })
  workerBundle.directory = mkdtempSync(joinPath(temporaryDirectory, 'hoodmagic-sd2-fast-bootstrap-worker-'))
  // Keep the native loader at its installed package path, even though the
  // temporary worker bundle lives outside this app's node_modules ancestry.
  const sharpModuleUrl = pathToFileURL(createRequire(import.meta.url).resolve('sharp')).href
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      emptyOutDir: true,
      outDir: workerBundle.directory,
      rollupOptions: {
        input: resolve(__dirname, 'GenerationStorageBootstrapWorker.ts'),
        external: ['sharp'],
        output: { entryFileNames: 'worker.mjs', paths: { sharp: sharpModuleUrl } },
      },
      ssr: true,
      target: 'node24',
    },
    ssr: { noExternal: true, target: 'node' },
  })
  const workerUrl = pathToFileURL(joinPath(workerBundle.directory, 'worker.mjs'))
  return {
    default: (options: ConstructorParameters<typeof Worker>[1]) => new Worker(workerUrl, options),
  }
})

vi.mock('./SqliteGenerationWorker?nodeWorker', async () => {
  const [{ mkdirSync, mkdtempSync }, { join: joinPath, resolve: resolvePath }, { Worker }, { build }] =
    await Promise.all([import('node:fs'), import('node:path'), import('node:worker_threads'), import('vite')])
  const temporaryDirectory = resolvePath(process.cwd(), '..', '..', 'tmp')
  mkdirSync(temporaryDirectory, { recursive: true })
  sqliteWorkerBundle.directory = mkdtempSync(joinPath(temporaryDirectory, 'hoodmagic-sd2-fast-sqlite-worker-'))
  // Keep the native loader at its installed package path, even though the
  // temporary worker bundle lives outside this app's node_modules ancestry.
  const sharpModuleUrl = pathToFileURL(createRequire(import.meta.url).resolve('sharp')).href
  await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      emptyOutDir: true,
      outDir: sqliteWorkerBundle.directory,
      rollupOptions: {
        input: resolve(__dirname, 'SqliteGenerationWorker.ts'),
        external: ['sharp'],
        output: { entryFileNames: 'worker.mjs', paths: { sharp: sharpModuleUrl } },
      },
      ssr: true,
      target: 'node24',
    },
    ssr: { noExternal: true, target: 'node' },
  })
  const workerUrl = pathToFileURL(joinPath(sqliteWorkerBundle.directory, 'worker.mjs'))
  return {
    default: (options: ConstructorParameters<typeof Worker>[1]) => new Worker(workerUrl, options),
  }
})

const projectRoot = resolve(process.cwd(), '..', '..')
const temporaryRoot = join(projectRoot, 'tmp')
const temporaryDirectories: string[] = []

afterAll(async () => {
  await Promise.all(
    [workerBundle.directory, sqliteWorkerBundle.directory]
      .filter(Boolean)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  )
})

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

const MODEL_CONFIG_ID = 'hoodmagic-fast-model-config-retained'
const PROFILE_ID = 'v5-profile:hoodmagic-profile-retained:hoodmagic'
const CONNECTION_ID = 'v5-connection:hoodmagic-profile-retained:hoodmagic:video-generation'
const WORKFLOW_ID = 'workflow-retained'
const legacyFastCapabilities = {
  supportedResolutions: ['720p'],
  supportedRatios: ['adaptive'],
  durationMin: 5,
  durationMax: 5,
  supportsAudio: false,
  supportsWebSearch: false,
  supportsLastFrame: false,
  supportsOmniReference: true,
  supportsFirstFrame: false,
  supportsFirstLastFrame: false,
} as const satisfies V5ProviderCatalog['mediaModelConfigs'][number]['capabilityValues']

const customFastCapabilities = {
  ...legacyFastCapabilities,
  supportedRatios: ['adaptive', '1:1'],
} as const satisfies V5ProviderCatalog['mediaModelConfigs'][number]['capabilityValues']

const createLegacyCatalog = (): V5ProviderCatalog => ({
  version: 5,
  providerProfiles: [
    {
      id: PROFILE_ID,
      providerDefinitionId: 'hoodmagic',
      name: 'Retained HoodMagic profile',
      enabled: true,
    },
    {
      id: 'custom-profile',
      providerDefinitionId: 'hoodmagic',
      name: 'Custom HoodMagic profile',
      enabled: true,
    },
  ],
  providerConnections: [
    {
      id: CONNECTION_ID,
      providerProfileId: PROFILE_ID,
      slotId: 'video-generation',
      endpointSchemaId: 'endpoint.hoodmagic-seedance.v1',
      endpointConfig: { baseUrl: 'https://fixture-provider.example.test/v1' },
      credentialSchemaId: 'credential.hoodmagic-bearer.v1',
      credentialBindingId: `v5-credential-binding:${CONNECTION_ID}`,
      enabled: true,
    },
    {
      id: 'custom-connection',
      providerProfileId: 'custom-profile',
      slotId: 'video-generation',
      endpointSchemaId: 'endpoint.hoodmagic-seedance.v1',
      endpointConfig: { baseUrl: 'https://custom-fixture-provider.example.test/v1' },
      credentialSchemaId: 'credential.hoodmagic-bearer.v1',
      credentialBindingId: 'custom-credential-binding',
      enabled: true,
    },
  ],
  mediaModelConfigs: [
    {
      id: MODEL_CONFIG_ID,
      providerConnectionId: CONNECTION_ID,
      mediaKind: 'video',
      label: 'My preferred Seedance Fast label',
      upstreamModel: 'doubao-seedance-2-0-fast-260128',
      adapterId: 'hoodmagic.seedance',
      contractVersion: 1,
      capabilitySchemaId: 'capability.hoodmagic.seedance.v1',
      capabilityValues: legacyFastCapabilities,
      enabled: true,
    },
    {
      id: 'custom-fast-model-config',
      providerConnectionId: 'custom-connection',
      mediaKind: 'video',
      label: 'Do not overwrite this custom Fast label',
      upstreamModel: 'doubao-seedance-2-0-fast-260128',
      adapterId: 'hoodmagic.seedance',
      contractVersion: 1,
      capabilitySchemaId: 'capability.hoodmagic.seedance.v1',
      capabilityValues: customFastCapabilities,
      enabled: false,
    },
  ],
  retiredModelBindings: [],
  defaults: { defaultVideoModelId: MODEL_CONFIG_ID },
})

const createDiscoveryState = (): ProviderModelDiscoveryV1 => ({
  version: 1,
  providers: [
    {
      providerInstallationId: PROFILE_ID,
      strategy: 'builtin',
      lastSyncState: 'succeeded',
      completedAt: '2026-09-08T00:00:00.000Z',
      reasonCodes: [],
    },
  ],
  models: [
    {
      providerInstallationId: PROFILE_ID,
      providerConnectionId: CONNECTION_ID,
      adapterId: 'hoodmagic.seedance',
      contractVersion: 1,
      upstreamModel: 'doubao-seedance-2-0-fast-260128',
      displayLabel: 'My preferred Seedance Fast label',
      strategy: 'builtin',
      remoteState: 'present',
      missingConfirmationCount: 0,
      supported: true,
      supportDescriptorId: 'support.preset.hoodmagic.seedance-2.0-fast.260128.v1',
      contractEvidenceRevision: '2026-07-28',
      modelConfigId: MODEL_CONFIG_ID,
    },
  ],
})

const createVideoTaskSnapshot = (status: 'queued' | 'submitted' | 'running', runId: string) => ({
  id: `video-task-${status}`,
  provider: 'hoodmagic',
  providerProfileId: PROFILE_ID,
  providerConnectionId: CONNECTION_ID,
  adapterId: 'hoodmagic.seedance',
  contractVersion: 1,
  upstreamModel: 'doubao-seedance-2-0-fast-260128',
  modelConfigId: MODEL_CONFIG_ID,
  status,
  model: 'doubao-seedance-2-0-fast-260128',
  origin: {
    kind: 'workflow' as const,
    projectId: 'project-retained',
    workflowId: WORKFLOW_ID,
    nodeId: 'video-node-retained',
    runId,
  },
  request: {
    modelConfigId: MODEL_CONFIG_ID,
    providerConnectionId: CONNECTION_ID,
    configurationFingerprint: `frozen-${status}-configuration`,
    capabilitySnapshot: legacyFastCapabilities,
    selectedArtifactId: 'historical-image-artifact',
    downstreamNodeIds: ['video-node-downstream'],
  },
  createdAt: '2026-09-08T00:00:00.000Z',
  updatedAt: '2026-09-08T00:00:00.000Z',
})

const createHistoricalGenerationProjection = (
  contentHash: string,
  sizeBytes: number,
): Readonly<{
  run: GenerationRun
  artifact: GenerationArtifact
}> => {
  const accepted = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: 'command-historical-generation',
      workflowId: WORKFLOW_ID,
      nodeId: 'text-node-retained',
      mediaKind: 'text',
      inputSnapshot: { prompt: 'Historical generated text' },
      configurationSnapshot: { modelConfigId: MODEL_CONFIG_ID },
      submittedBy: 'recovery',
      expectedNodeRevision: 1,
    },
    1,
    {
      clock: { now: () => '2026-09-08T00:00:00.000Z' },
      ids: { nextId: () => 'historical-generation-run' },
    },
  )
  const run: GenerationRun = Object.freeze({
    ...accepted,
    status: 'succeeded',
    revision: 1,
    artifactIds: Object.freeze(['historical-generation-artifact']),
    updatedAt: '2026-09-08T00:00:01.000Z',
    completedAt: '2026-09-08T00:00:01.000Z',
  })
  const artifact: GenerationArtifact = Object.freeze({
    id: 'historical-generation-artifact',
    runId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    mediaKind: 'text',
    role: 'primary',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: Object.freeze({ kind: 'controlled_local' as const, url: `hoodmagic-text://content/${contentHash}` }),
    contentIdentity: contentHash,
    metadata: Object.freeze({ sizeBytes, sha256: contentHash }),
    createdAt: '2026-09-08T00:00:01.000Z',
    remoteAssetLinks: Object.freeze([]),
  })
  return { run, artifact }
}

const createLegacyDataDocument = (dataDirectory: string) => {
  const defaults = createDefaultVideoToolData()
  return {
    ...defaults,
    settings: {
      ...defaults.settings,
      defaultVideoModelId: MODEL_CONFIG_ID,
    },
    folders: [
      {
        id: 'project-retained',
        name: 'Retained project',
        createdAt: '2026-09-08T00:00:00.000Z',
        updatedAt: '2026-09-08T00:00:00.000Z',
        sortOrder: 0,
      },
    ],
    workspaceItems: [
      {
        id: 'canvas-retained',
        kind: 'canvas' as const,
        title: 'Retained Canvas',
        folderId: 'project-retained',
        workflowOwnerId: WORKFLOW_ID,
        createdAt: '2026-09-08T00:00:00.000Z',
        updatedAt: '2026-09-08T00:00:00.000Z',
        sortOrder: 0,
      },
    ],
    activeWorkspaceItem: { id: 'canvas-retained', kind: 'canvas' as const },
    tasks: [
      createVideoTaskSnapshot('queued', 'run-queued'),
      createVideoTaskSnapshot('submitted', 'run-submitted'),
      createVideoTaskSnapshot('running', 'run-running'),
    ],
    providerConfigurationV5: createLegacyCatalog(),
    providerModelDiscoveryV1: createDiscoveryState(),
    imageTasks: [
      {
        id: 'historical-image-task',
        type: 'image_generation' as const,
        status: 'succeeded' as const,
        request: {
          providerProfileId: PROFILE_ID,
          modelConfigId: 'historical-image-model',
          upstreamModelSnapshot: 'historical-image-model',
          configurationFingerprint: 'historical-image-fingerprint',
          prompt: 'Historical image output',
          size: '1024x1024',
          quality: 'high',
          outputFormat: 'png',
          count: 1,
          origin: {
            kind: 'workflow' as const,
            workflowId: WORKFLOW_ID,
            nodeId: 'image-node-retained',
            runId: 'image-run-retained',
          },
        },
        result: { artifactIds: ['historical-image-artifact'], outputCount: 1, failedOutputCount: 0 },
        createdAt: '2026-09-08T00:00:00.000Z',
        updatedAt: '2026-09-08T00:00:01.000Z',
        finishedAt: '2026-09-08T00:00:01.000Z',
      },
    ],
    imageArtifacts: [
      {
        id: 'historical-image-artifact',
        taskId: 'historical-image-task',
        outputId: 'historical-image-output',
        outputIndex: 0,
        filePath: join(dataDirectory, 'generated-results', 'images', 'historical-image.png'),
        fileUrl: 'hoodmagic-image://artifact/historical-image-artifact',
        mimeType: 'image/png',
        width: 1024,
        height: 1024,
        sizeBytes: 1_024,
        source: 'provider_base64' as const,
        contentHash: 'fixture-historical-image',
        contentIdentity: 'sha256:fixture-historical-image',
        promotions: [],
        createdAt: '2026-09-08T00:00:01.000Z',
      },
    ],
  }
}

const createStartupSynchronizer = (store: VideoToolDataStore) => {
  const providerFetch = vi.fn(async () => new Response('unused'))
  const services = createMainCoreProviderRuntimeServices({
    createDefaultCatalog: createLegacyCatalog,
    getDataStore: () => store,
    getMediaConfigurationV5Service: () => ({}) as never,
    getWorkflowRepository: () => ({}) as never,
    providerFetch,
  })
  return { providerFetch, synchronizeExistingProviderModels: services.synchronizeExistingProviderModels }
}

const readActiveCatalog = async (store: VideoToolDataStore) => {
  const data = await store.readStrict()
  const catalog = data.providerConfigurationV5
  if (!catalog) throw new Error('expected_provider_configuration_v5')
  return { data, catalog }
}

describe('Removed SD2 provider cleanup during SQLite startup', () => {
  it('removes SD2 configuration without restoring it on reopen or changing historical outputs', async () => {
    await mkdir(temporaryRoot, { recursive: true })
    const root = await mkdtemp(join(temporaryRoot, 'sd2-fast-legacy-bootstrap-profile-'))
    temporaryDirectories.push(root)
    const dataDirectory = join(root, 'profile', 'video-tool')
    const dataPath = join(dataDirectory, 'data.json')
    const historicalText = Buffer.from('historical text artifact', 'utf8')
    const contentHash = createHash('sha256').update(historicalText).digest('hex')
    const { run, artifact } = createHistoricalGenerationProjection(contentHash, historicalText.byteLength)
    await Promise.all([
      mkdir(join(dataDirectory, 'generation-v2', 'text-content'), { recursive: true }),
      mkdir(join(dataDirectory, 'generated-results', 'images'), { recursive: true }),
    ])
    await Promise.all([
      writeFile(dataPath, `${JSON.stringify(createLegacyDataDocument(dataDirectory), null, 2)}\n`, 'utf8'),
      writeFile(join(dataDirectory, 'generation-v2', 'text-content', `${contentHash}.txt`), historicalText),
      writeFile(join(dataDirectory, 'generated-results', 'images', 'historical-image.png'), Buffer.from([0x89, 0x50])),
    ])
    await new JsonGenerationStore(dataDirectory).adoptReadOnlyProjection(run, [artifact])

    const firstRuntime = await initializeGenerationStorage(dataDirectory)
    try {
      expect(firstRuntime).toMatchObject({ mode: 'sqlite', writable: true })
      expect((await stat(join(dataDirectory, 'generation-storage', 'generation-runtime.sqlite'))).isFile()).toBe(true)
      await expect(firstRuntime.readModel.readAtomicProjection(WORKFLOW_ID)).resolves.toMatchObject({
        runs: [expect.objectContaining({ id: run.id })],
        artifacts: [expect.objectContaining({ id: artifact.id, contentIdentity: artifact.contentIdentity })],
      })

      const firstStore = new VideoToolDataStore(dataPath)
      const beforeStartup = await readActiveCatalog(firstStore)
      expect(beforeStartup.catalog).toEqual({
        version: 5,
        providerProfiles: [],
        providerConnections: [],
        mediaModelConfigs: [],
        retiredModelBindings: [],
        defaults: {},
      })
      expect(beforeStartup.data.settings.defaultVideoModelId).toBeUndefined()
      expect(beforeStartup.data.providerModelDiscoveryV1).toEqual({ version: 1, providers: [], models: [] })
      expect(beforeStartup.data.tasks.map((task) => task.id)).toEqual([
        'video-task-queued',
        'video-task-submitted',
        'video-task-running',
      ])
      expect(beforeStartup.data.imageTasks).toEqual([
        expect.objectContaining({ id: 'historical-image-task', status: 'succeeded' }),
      ])
      expect(beforeStartup.data.imageArtifacts).toEqual([expect.objectContaining({ id: 'historical-image-artifact' })])

      const firstStartup = createStartupSynchronizer(firstStore)
      await firstStartup.synchronizeExistingProviderModels()
      expect(firstStartup.providerFetch).not.toHaveBeenCalled()

      const cleaned = await readActiveCatalog(firstStore)
      expect(cleaned.data).toEqual(beforeStartup.data)
      expect(await readFile(join(dataDirectory, 'generation-v2', 'text-content', `${contentHash}.txt`))).toEqual(
        historicalText,
      )
      expect(await readFile(join(dataDirectory, 'generated-results', 'images', 'historical-image.png'))).toEqual(
        Buffer.from([0x89, 0x50]),
      )

      const persistedAfterFirstStartup = await readFile(dataPath)
      expect(JSON.parse(persistedAfterFirstStartup.toString('utf8')).providerConfigurationV5).toEqual(cleaned.catalog)
      await firstRuntime.dispose()

      const reopenedRuntime = await initializeGenerationStorage(dataDirectory)
      try {
        expect(reopenedRuntime).toMatchObject({ mode: 'sqlite', writable: true })
        await expect(reopenedRuntime.readModel.readAtomicProjection(WORKFLOW_ID)).resolves.toMatchObject({
          runs: [expect.objectContaining({ id: run.id })],
          artifacts: [expect.objectContaining({ id: artifact.id, contentIdentity: artifact.contentIdentity })],
        })

        const reopenedStore = new VideoToolDataStore(dataPath)
        const reopenedStartup = createStartupSynchronizer(reopenedStore)
        await reopenedStartup.synchronizeExistingProviderModels()
        expect(reopenedStartup.providerFetch).not.toHaveBeenCalled()

        const reopened = await readActiveCatalog(reopenedStore)
        expect(reopened.data).toEqual(cleaned.data)
        expect(await readFile(dataPath)).toEqual(persistedAfterFirstStartup)
      } finally {
        await reopenedRuntime.dispose()
      }
    } finally {
      await firstRuntime.dispose()
    }
  })
})
