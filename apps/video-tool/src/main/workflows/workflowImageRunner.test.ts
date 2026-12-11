import { Buffer } from 'node:buffer'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  CreateImageTaskRequest,
  ImageArtifact,
  ImageTask,
  ImageTaskEvent,
  MediaProviderProfile,
  StagedImageReferencePublicDto,
} from '@hoodmagic/image-core'
import { createDefaultLegacyVideoToolSettings } from '@hoodmagic/storage'
import {
  type AssetItem,
  type AssetProviderConfig,
  createPrimaryWorkflow,
  type VideoProviderConfig,
  type WorkflowDocument,
  type WorkflowEmbeddedAsset,
  type WorkflowImageGenerationNode,
  type WorkflowImageNodeRun,
} from '@hoodmagic/video-core'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { ImageTaskCoordinatorError } from '../images/imageTaskCoordinator'
import { toControlledImageArtifactUrl } from '../images/registerImageArtifactProtocol'
import { validateImageBinary } from '../images/validateImageBinary'
import { TaskEventBus } from '../taskEventBus'
import type { ResolvedVideoGenerationConfig } from '../videoTaskCoordinator'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkflowRepository } from './workflowRepository'
import { WorkflowRunner, type WorkflowTaskCoordinator } from './workflowRunner'

const temporaryDirectories: string[] = []
const activeRunners: WorkflowRunner[] = []
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADUlEQVQImWP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
)

const IDS = {
  artifactA: '11111111-1111-4111-8111-111111111111',
  artifactB: '22222222-2222-4222-8222-222222222222',
  artifactForeign: '33333333-3333-4333-8333-333333333333',
  taskA: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  taskB: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  outputA: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  outputB: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
  outputForeign: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
} as const

const legacyVideoDefaults = createDefaultLegacyVideoToolSettings()
const testVideoConfig: VideoProviderConfig = {
  ...legacyVideoDefaults.providers.hoodmagic,
  baseUrl: 'https://video-provider.example.com',
  apiKey: 'existing-video-test-key',
}
const testVideoResolution: ResolvedVideoGenerationConfig = {
  providerProfileId: 'video-provider-test',
  providerBaseUrl: testVideoConfig.baseUrl,
  protocol: 'volcengine-seedance',
  upstreamModel: testVideoConfig.defaultModel,
  legacyProvider: 'hoodmagic',
  config: testVideoConfig,
}
const testVideoProfile: MediaProviderProfile = {
  id: 'video-provider-test',
  name: 'Test video provider',
  baseUrl: testVideoConfig.baseUrl,
  credentialId: 'video-provider-test-credential',
  enabled: true,
  modelConfigs: [
    {
      id: 'video-model-test',
      providerId: 'video-provider-test',
      mediaKind: 'video',
      label: 'Test video model',
      upstreamModel: testVideoConfig.defaultModel,
      protocol: 'volcengine-seedance',
      enabled: true,
      capabilities: {
        supportedResolutions: ['480p', '720p', '1080p'],
        supportedRatios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        durationMin: 1,
        durationMax: 30,
        supportsAudio: testVideoConfig.generateAudio,
        supportsWebSearch: false,
        supportsLastFrame: true,
        allowSmartDuration: false,
      },
    },
  ],
}

const createTemporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-image-workflow-runner-'))
  temporaryDirectories.push(directory)
  return directory
}

const deferred = (): Readonly<{ promise: Promise<void>; resolve(): void }> => {
  let resolvePromise = (): void => undefined
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve
  })
  return { promise, resolve: resolvePromise }
}

const imageArtifact = (
  id: string,
  taskId: string,
  outputId: string,
  outputIndex: number,
  overrides: Partial<ImageArtifact> = {},
): ImageArtifact => ({
  id,
  taskId,
  outputId,
  outputIndex,
  filePath: `C:\\private\\image-artifacts\\${id}.png`,
  fileUrl: `file:///private/image-artifacts/${id}.png`,
  mimeType: 'image/png',
  width: 1024,
  height: 1024,
  sizeBytes: 4096 + outputIndex,
  source: 'provider_base64',
  contentHash: `sha256:${id}`,
  contentIdentity: `sha256:${id}`,
  promotions: [],
  createdAt: `2026-07-17T10:00:0${Math.min(outputIndex, 9)}.000Z`,
  ...overrides,
})

const artifactA = imageArtifact(IDS.artifactA, IDS.taskA, IDS.outputA, 3, {
  revisedPrompt: 'Revised first output.',
})
const artifactB = imageArtifact(IDS.artifactB, IDS.taskA, IDS.outputB, 7, {
  mimeType: 'image/webp',
  source: 'provider_url',
  revisedPrompt: 'Revised second output.',
})

const publicSnapshot = (artifact: ImageArtifact) => ({
  id: artifact.id,
  taskId: artifact.taskId,
  outputId: artifact.outputId,
  outputIndex: artifact.outputIndex,
  fileUrl: `hoodmagic-image://artifact/${encodeURIComponent(artifact.id)}` as const,
  mimeType: artifact.mimeType,
  ...(artifact.width === undefined ? {} : { width: artifact.width }),
  ...(artifact.height === undefined ? {} : { height: artifact.height }),
  sizeBytes: artifact.sizeBytes,
  source: artifact.source,
  contentHash: artifact.contentHash,
  contentIdentity: artifact.contentIdentity,
  ...(artifact.revisedPrompt === undefined ? {} : { revisedPrompt: artifact.revisedPrompt }),
  promotions: [],
  createdAt: artifact.createdAt,
})

const staged = (referenceId: string): StagedImageReferencePublicDto => ({
  source: 'staged_file',
  referenceId,
  name: `${referenceId}.png`,
  mimeType: 'image/png',
  size: PNG_1X1.byteLength,
  width: 1,
  height: 1,
  expiresAt: '2026-07-17T10:30:00.000Z',
})

const imageTask = (
  request: CreateImageTaskRequest,
  status: ImageTask['status'],
  overrides: Partial<ImageTask> = {},
): ImageTask => ({
  id: IDS.taskA,
  type: request.referenceImages?.length ? 'image_edit' : 'image_generation',
  status,
  request: {
    providerProfileId: request.providerProfileId,
    modelConfigId: request.modelConfigId,
    upstreamModelSnapshot: 'opaque-model-snapshot',
    configurationFingerprint: 'foundation-configuration-fingerprint',
    prompt: request.prompt,
    size: request.size,
    quality: request.quality,
    outputFormat: request.outputFormat,
    count: request.count,
    origin: request.origin,
    ...(request.referenceImages?.length
      ? {
          editMode: 'reference' as const,
          referenceImageCount: request.referenceImages.length,
          referenceImages: request.referenceImages.map((reference) => {
            const descriptor = staged(reference.referenceId)
            return {
              source: descriptor.source,
              referenceId: descriptor.referenceId,
              name: descriptor.name,
              mimeType: descriptor.mimeType,
              size: descriptor.size,
              width: descriptor.width,
              height: descriptor.height,
            }
          }),
        }
      : {}),
  },
  createdAt: '2026-07-17T10:00:00.000Z',
  updatedAt: '2026-07-17T10:00:01.000Z',
  ...overrides,
})

const withImageGeneration = (workflow: WorkflowDocument): WorkflowDocument => ({
  ...workflow,
  nodes: [
    ...workflow.nodes.map((node) =>
      node.type === 'prompt' ? { ...node, data: { ...node.data, text: 'Render a moonlit glass city.' } } : node,
    ),
    {
      id: 'image-1',
      type: 'image_generation',
      position: { x: 720, y: 360 },
      data: {
        label: 'Image generation',
        providerProfileId: 'image-profile-1',
        modelConfigId: 'image-model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 2,
      },
    },
  ],
  edges: [
    ...workflow.edges,
    {
      id: 'edge-prompt-image-1',
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'image-1',
      targetHandle: 'prompt',
      order: 0,
    },
  ],
})

const withArtifactReference = (
  workflow: WorkflowDocument,
  nodeId: string,
  artifact: ImageArtifact,
  order: number,
): WorkflowDocument => ({
  ...workflow,
  nodes: [
    ...workflow.nodes,
    {
      id: nodeId,
      type: 'image_result',
      position: { x: 100, y: 480 + order * 80 },
      data: {
        name: nodeId,
        source: { kind: 'image_artifact', artifactId: artifact.id },
        snapshot: publicSnapshot(artifact),
      },
    },
  ],
  edges: [
    ...workflow.edges,
    {
      id: `edge-${nodeId}-image-1`,
      sourceNodeId: nodeId,
      sourceHandle: 'image',
      targetNodeId: 'image-1',
      targetHandle: 'referenceImages',
      order,
    },
  ],
})

const activeImageAsset = (id = 'remote-image-asset-1', overrides: Partial<AssetItem> = {}): AssetItem => ({
  id,
  name: 'Remote image asset',
  assetUrl: `asset://${id}`,
  url: `https://cdn.example.com/${id}.png`,
  assetType: 'Image',
  status: 'Active',
  ...overrides,
})

const withAssetReference = (workflow: WorkflowDocument, asset: AssetItem, order: number): WorkflowDocument => ({
  ...workflow,
  nodes: [
    ...workflow.nodes,
    {
      id: `image-asset-${asset.id}`,
      type: 'image_asset',
      position: { x: 80, y: 560 + order * 80 },
      data: {
        assetId: asset.id,
        assetUrl: asset.assetUrl,
        ...(asset.url === undefined ? {} : { publicUrl: asset.url, previewUrl: asset.url }),
        name: asset.name,
        status: asset.status,
        namespace: 'hoodmagic',
      },
    },
  ],
  edges: [
    ...workflow.edges,
    {
      id: `edge-image-asset-${asset.id}-image-1`,
      sourceNodeId: `image-asset-${asset.id}`,
      sourceHandle: 'image',
      targetNodeId: 'image-1',
      targetHandle: 'referenceImages',
      order,
    },
  ],
})

class ImageEventBusDouble {
  readonly subscribe = vi.fn((callback: (event: ImageTaskEvent) => void) => {
    this.callback = callback
    return this.unsubscribe
  })
  readonly unsubscribe = vi.fn()
  callback: ((event: ImageTaskEvent) => void) | undefined

  emit(event: ImageTaskEvent): void {
    this.callback?.(structuredClone(event))
  }
}

type ImageCoordinatorDouble = {
  create: ReturnType<typeof vi.fn<(request: CreateImageTaskRequest) => Promise<ImageTask>>>
  cancel: ReturnType<typeof vi.fn<(taskId: string) => Promise<ImageTask | undefined>>>
  list: ReturnType<typeof vi.fn<() => Promise<ImageTask[]>>>
}

type ImageStagingDouble = {
  stageArtifact: ReturnType<typeof vi.fn<(artifact: ImageArtifact) => Promise<StagedImageReferencePublicDto>>>
  stageBytes: ReturnType<
    typeof vi.fn<
      (input: { name: string; mimeType: string; bytes: Uint8Array }) => Promise<StagedImageReferencePublicDto>
    >
  >
  release: ReturnType<typeof vi.fn<(referenceIds: readonly string[]) => Promise<void>>>
}

type Fixture = {
  workflow: WorkflowDocument
  repository: WorkflowRepository
  dataStore: VideoToolDataStore
  videoCoordinator: WorkflowTaskCoordinator
  videoCreate: ReturnType<typeof vi.fn<WorkflowTaskCoordinator['createTask']>>
  imageCoordinator: ImageCoordinatorDouble
  imageEventBus: ImageEventBusDouble
  staging: ImageStagingDouble
  getAsset: ReturnType<typeof vi.fn<(config: AssetProviderConfig, id: string) => Promise<AssetItem>>>
  download: ReturnType<typeof vi.fn<(url: string) => Promise<{ bytes: Uint8Array; finalUrl: string }>>>
  createRunner(
    runIds?: string[],
    runnerOptions?: Partial<ConstructorParameters<typeof WorkflowRunner>[0]>,
  ): WorkflowRunner
}

const createFixture = async (): Promise<Fixture> => {
  const directory = await createTemporaryDirectory()
  const repository = new WorkflowRepository({
    dataDirectory: directory,
    now: () => '2026-07-17T09:00:00.000Z',
  })
  const initial = await repository.getPrimaryWorkflow('project-image-runner')
  const workflow = await repository.saveWorkflow({
    workflow: withImageGeneration(initial),
    expectedRevision: initial.revision,
  })
  const dataStore = new VideoToolDataStore(join(directory, 'data.json'))
  await dataStore.transact((data) => ({
    ...data,
    settings: {
      ...data.settings,
      defaultVideoModelId: 'video-model-test',
    },
    mediaProviderProfiles: [testVideoProfile],
  }))
  const imageEventBus = new ImageEventBusDouble()
  const staging: ImageStagingDouble = {
    stageArtifact: vi.fn(async (artifact) => staged(`staged-${artifact.id}`)),
    stageBytes: vi.fn(async () => staged('staged-remote-asset')),
    release: vi.fn(async () => undefined),
  }
  const createImplementation = async (request: CreateImageTaskRequest) => imageTask(request, 'queued')
  const imageCoordinator: ImageCoordinatorDouble = {
    create: vi.fn((request) => createImplementation(request)),
    cancel: vi.fn(async (taskId) =>
      imageTask(
        {
          providerProfileId: 'image-profile-1',
          modelConfigId: 'image-model-1',
          prompt: 'Render a moonlit glass city.',
          size: '1024x1024',
          quality: 'high',
          outputFormat: 'png',
          count: 2,
          origin: { kind: 'workflow', workflowId: workflow.id, nodeId: 'image-1', runId: 'image-run-1' },
        },
        'cancelled',
        { id: taskId, finishedAt: '2026-07-17T10:00:02.000Z' },
      ),
    ),
    list: vi.fn(async () => []),
  }
  const videoCreate = vi.fn<WorkflowTaskCoordinator['createTask']>(async (_request, origin) => ({
    id: 'video-task-1',
    providerTaskId: 'provider-video-task-1',
    provider: 'hoodmagic',
    status: 'queued',
    model: 'doubao-seedance-2-0-260128',
    prompt: 'Render a moonlit glass city.',
    origin,
    createdAt: '2026-07-17T10:00:00.000Z',
    updatedAt: '2026-07-17T10:00:00.000Z',
  }))
  const videoCoordinator: WorkflowTaskCoordinator = {
    createTask: videoCreate,
    cancelTask: vi.fn(async () => undefined),
  }
  const getAsset = vi.fn(async (_config: AssetProviderConfig, id: string) => activeImageAsset(id))
  const download = vi.fn(async (url: string) => ({ bytes: new Uint8Array(PNG_1X1), finalUrl: url }))

  const createRunner = (
    runIds = ['image-run-1', 'image-run-2', 'image-run-3'],
    runnerOptions: Partial<ConstructorParameters<typeof WorkflowRunner>[0]> = {},
  ): WorkflowRunner => {
    let runIndex = 0
    let timeIndex = 0
    const runner = new WorkflowRunner({
      repository,
      dataStore,
      coordinator: videoCoordinator,
      taskEventBus: new TaskEventBus(),
      getLocalAsset: id => getAsset({baseUrl: '', apiKey: ''}, id),
      createRunId: () => runIds[runIndex++] ?? `image-run-${runIndex}`,
      now: () => `2026-07-17T10:00:${String(timeIndex++).padStart(2, '0')}.000Z`,
      imageCoordinator,
      imageTaskEventBus: imageEventBus,
      imageStagingService: staging,
      resolveDefaultVideoGenerationConfig: async () => ({
        modelConfigId: 'video-model-test',
        config: testVideoResolution,
      }),
      resolveVideoGenerationConfig: async () => testVideoResolution,
      resolveLegacyVideoConfig: async () => testVideoConfig,
      getImageArtifact: async (artifactId: string) =>
        (await dataStore.read()).imageArtifacts.find((artifact) => artifact.id === artifactId),
      downloadSafeRemoteImage: download,
      validateImageBinary,
      // Legacy execution exists only to seed compatibility projections in this
      // isolated fixture. Main composition always supplies the frozen policy.
      legacyImageWritesEnabled: true,
      legacyVideoWritesEnabled: true,
      ...runnerOptions,
    } as ConstructorParameters<typeof WorkflowRunner>[0] & Record<string, unknown>)
    activeRunners.push(runner)
    return runner
  }

  return {
    workflow,
    repository,
    dataStore,
    videoCoordinator,
    videoCreate,
    imageCoordinator,
    imageEventBus,
    staging,
    getAsset,
    download,
    createRunner,
  }
}

const saveWorkflow = async (fixture: Fixture, workflow: WorkflowDocument): Promise<WorkflowDocument> =>
  fixture.repository.saveWorkflow({
    workflow,
    expectedRevision: fixture.workflow.revision,
  })

const insertArtifacts = async (fixture: Fixture, artifacts: readonly ImageArtifact[]): Promise<void> => {
  await fixture.dataStore.transact((data) => ({ ...data, imageArtifacts: [...data.imageArtifacts, ...artifacts] }))
}

const runImage = (
  fixture: Fixture,
  runner: WorkflowRunner,
  workflow = fixture.workflow,
  commandId = 'image-command-1',
) =>
  runner.runNode({
    workflowId: workflow.id,
    nodeId: 'image-1',
    expectedRevision: workflow.revision,
    commandId,
  })

afterEach(async () => {
  await Promise.all(activeRunners.splice(0).map((runner) => runner.dispose()))
  vi.restoreAllMocks()
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('WorkflowRunner image execution', () => {
  test('keeps legacy image execution fail-closed outside an explicit migration test harness', async () => {
    const fixture = await createFixture()
    const blocked = fixture.createRunner(['image-run-blocked'], { legacyImageWritesEnabled: false })

    await expect(runImage(fixture, blocked, fixture.workflow, 'image-command-blocked')).rejects.toThrow(
      'read-only while image generation V2 is enabled',
    )
    expect(fixture.imageCoordinator.create).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(fixture.workflow.id, 'image-1')).resolves.toEqual([])

    const migrationHarness = fixture.createRunner(['image-run-harness'], { legacyImageWritesEnabled: true })
    await expect(runImage(fixture, migrationHarness, fixture.workflow, 'image-command-harness')).resolves.toMatchObject(
      {
        mediaKind: 'image',
        id: 'image-run-harness',
        status: 'queued',
      },
    )
    expect(fixture.imageCoordinator.create).toHaveBeenCalledOnce()
  })

  test('persists preparing before exact text-to-image coordinator dispatch', async () => {
    const fixture = await createFixture()
    let observedPreparing: WorkflowImageNodeRun | undefined
    fixture.imageCoordinator.create.mockImplementationOnce(async (request) => {
      observedPreparing = (await fixture.repository.listRuns(fixture.workflow.id, 'image-1'))[0] as WorkflowImageNodeRun
      return imageTask(request, 'queued')
    })
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner)

    expect(observedPreparing).toMatchObject({
      mediaKind: 'image',
      id: 'image-run-1',
      status: 'preparing',
      inputSnapshot: {
        promptNodeId: 'prompt-1',
        prompt: 'Render a moonlit glass city.',
        references: [],
        providerProfileId: 'image-profile-1',
        modelConfigId: 'image-model-1',
      },
    })
    expect(observedPreparing).not.toHaveProperty('taskId')
    expect(fixture.imageCoordinator.create).toHaveBeenCalledExactlyOnceWith({
      providerProfileId: 'image-profile-1',
      modelConfigId: 'image-model-1',
      prompt: 'Render a moonlit glass city.',
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 2,
      origin: {
        kind: 'workflow',
        workflowId: fixture.workflow.id,
        nodeId: 'image-1',
        runId: 'image-run-1',
      },
    })
    expect(run).toMatchObject({ mediaKind: 'image', status: 'queued', taskId: IDS.taskA })
    expect(fixture.videoCreate).not.toHaveBeenCalled()
    expect(JSON.stringify(run)).not.toMatch(/upstreamModel|configurationFingerprint|credentialId|resolvedUrl|filePath/)
  })

  test('runs an uploaded unified image node as an in-place reference edit', async () => {
    const fixture = await createFixture()
    const uploaded = activeImageAsset('uploaded-unified-image')
    fixture.getAsset.mockResolvedValueOnce(uploaded)
    const workflow = await saveWorkflow(fixture, {
      ...fixture.workflow,
      nodes: fixture.workflow.nodes.map((node) =>
        node.id === 'image-1' && node.type === 'image_generation'
          ? (() => {
              const { selectedRunId: _selectedRunId, selectedOutputId: _selectedOutputId, ...data } = node.data
              const sourceAsset = {
                assetId: uploaded.id,
                assetUrl: uploaded.assetUrl,
                ...(uploaded.url ? { publicUrl: uploaded.url, previewUrl: uploaded.url } : {}),
                name: uploaded.name,
                status: 'Active',
                namespace: 'hoodmagic',
              } satisfies WorkflowEmbeddedAsset

              return {
                ...node,
                data: {
                  ...data,
                  functionMode: 'image_editor',
                  sourceAsset,
                },
              } satisfies WorkflowImageGenerationNode
            })()
          : node,
      ),
    })
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner, workflow, 'image-command-uploaded-unified')

    expect(fixture.getAsset).toHaveBeenCalledWith(expect.anything(), uploaded.id)
    expect(fixture.download).toHaveBeenCalledWith(uploaded.url)
    expect(fixture.staging.stageBytes).toHaveBeenCalledTimes(1)
    expect(fixture.imageCoordinator.create).toHaveBeenCalledWith(
      expect.objectContaining({
        editMode: 'reference',
        referenceImages: [{ source: 'staged_file', referenceId: 'staged-remote-asset' }],
      }),
    )
    expect((run as WorkflowImageNodeRun).inputSnapshot.references).toEqual([
      expect.objectContaining({ nodeId: 'image-1', order: 0 }),
    ])
  })

  test('routes controlled local or generated image sources through artifact staging without remote asset lookup', async () => {
    const fixture = await createFixture()
    await insertArtifacts(fixture, [artifactA])
    const workflow = await saveWorkflow(fixture, {
      ...fixture.workflow,
      nodes: fixture.workflow.nodes.map((node) =>
        node.id === 'image-1' && node.type === 'image_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                functionMode: 'image_editor',
                sourceAsset: {
                  assetId: artifactA.id,
                  assetUrl: toControlledImageArtifactUrl(artifactA.id),
                  previewUrl: toControlledImageArtifactUrl(artifactA.id),
                  publicUrl: toControlledImageArtifactUrl(artifactA.id),
                  name: 'Controlled local image',
                  status: 'Active',
                  namespace: 'hoodmagic',
                },
              },
            }
          : node,
      ),
    })
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner, workflow, 'image-command-controlled-source')

    expect(fixture.getAsset).not.toHaveBeenCalled()
    expect(fixture.download).not.toHaveBeenCalled()
    expect(fixture.staging.stageArtifact).toHaveBeenCalledExactlyOnceWith(artifactA)
    expect(fixture.staging.stageBytes).not.toHaveBeenCalled()
    expect(fixture.imageCoordinator.create).toHaveBeenCalledWith(
      expect.objectContaining({
        editMode: 'reference',
        referenceImages: [{ source: 'staged_file', referenceId: `staged-${artifactA.id}` }],
      }),
    )
    expect((run as WorkflowImageNodeRun).inputSnapshot.references).toEqual([
      {
        nodeId: 'image-1',
        source: { kind: 'image_artifact', artifactId: artifactA.id },
        contentHash: artifactA.contentHash,
        order: 0,
      },
    ])
    expect(fixture.videoCreate).not.toHaveBeenCalled()
  })

  test('uses generated text output as the exact image prompt', async () => {
    const fixture = await createFixture()
    const generatedPrompt = 'Turn the glass city into a warm editorial illustration.'
    const workflow = await saveWorkflow(fixture, {
      ...fixture.workflow,
      nodes: [
        ...fixture.workflow.nodes,
        {
          id: 'text-generation-image-prompt',
          type: 'text_generation',
          position: { x: 360, y: 120 },
          data: {
            label: 'Text prompt',
            prompt: 'Write an image prompt.',
            providerId: 'provider-openai',
            model: 'gpt-compatible',
            temperature: 0.7,
            maxTokens: 2048,
            output: generatedPrompt,
          },
        },
      ],
      edges: [
        ...fixture.workflow.edges.filter(
          (edge) => !(edge.targetNodeId === 'image-1' && edge.targetHandle === 'prompt'),
        ),
        {
          id: 'edge-generated-text-image-1',
          sourceNodeId: 'text-generation-image-prompt',
          sourceHandle: 'text',
          targetNodeId: 'image-1',
          targetHandle: 'prompt',
          order: 0,
        },
      ],
    })
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner, workflow, 'image-command-generated-text')

    expect((run as WorkflowImageNodeRun).inputSnapshot).toMatchObject({
      promptNodeId: 'text-generation-image-prompt',
      prompt: generatedPrompt,
    })
    expect(fixture.imageCoordinator.create).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: generatedPrompt,
      }),
    )
  })

  test('stages V3 artifacts in canonical edge order and transfers lease ownership without early release', async () => {
    const fixture = await createFixture()
    await insertArtifacts(fixture, [artifactA, artifactB])
    const workflow = await saveWorkflow(
      fixture,
      withArtifactReference(
        withArtifactReference(fixture.workflow, 'image-result-b', artifactB, 1),
        'image-result-a',
        artifactA,
        0,
      ),
    )
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner, workflow)

    expect(fixture.staging.stageArtifact.mock.calls.map(([artifact]) => artifact.id)).toEqual([
      IDS.artifactA,
      IDS.artifactB,
    ])
    expect(fixture.imageCoordinator.create).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceImages: [
          { source: 'staged_file', referenceId: `staged-${IDS.artifactA}` },
          { source: 'staged_file', referenceId: `staged-${IDS.artifactB}` },
        ],
        editMode: 'reference',
      }),
    )
    expect((run as WorkflowImageNodeRun).inputSnapshot.references.map((reference) => reference.order)).toEqual([0, 1])
    expect(fixture.staging.release).not.toHaveBeenCalled()
  })

  test('keeps a coordinator-owned lease and recoverable preparing run when the first binding write fails', async () => {
    const fixture = await createFixture()
    await insertArtifacts(fixture, [artifactA])
    const workflow = await saveWorkflow(
      fixture,
      withArtifactReference(fixture.workflow, 'image-result-a', artifactA, 0),
    )
    let createdTask: ImageTask | undefined
    fixture.imageCoordinator.create.mockImplementationOnce(async (request) => {
      vi.spyOn(fixture.repository, 'updateRun').mockRejectedValueOnce(
        new Error('Injected image task binding write failure.'),
      )
      createdTask = imageTask(request, 'queued')
      return createdTask
    })
    const runner = fixture.createRunner()

    await expect(runImage(fixture, runner, workflow)).rejects.toThrow('Injected image task binding write failure.')

    expect(fixture.imageCoordinator.create).toHaveBeenCalledOnce()
    expect(fixture.staging.release).not.toHaveBeenCalled()
    await expect(fixture.repository.getRun(workflow.id, 'image-run-1')).resolves.toMatchObject({
      mediaKind: 'image',
      status: 'preparing',
    })

    if (!createdTask) throw new Error('Image coordinator did not create a recovery task.')
    fixture.imageCoordinator.list.mockResolvedValueOnce([createdTask])
    const recovered = await fixture.createRunner().recoverPersistedRuns()
    expect(recovered).toEqual([expect.objectContaining({ id: 'image-run-1', status: 'queued', taskId: IDS.taskA })])
    expect(fixture.staging.release).not.toHaveBeenCalled()
  })

  test('uses safe download, real binary validation, then stageBytes for a mixed artifact/image_asset batch', async () => {
    const fixture = await createFixture()
    await insertArtifacts(fixture, [artifactA])
    const asset = activeImageAsset()
    fixture.getAsset.mockResolvedValueOnce(asset)
    const workflow = await saveWorkflow(
      fixture,
      withAssetReference(withArtifactReference(fixture.workflow, 'image-result-a', artifactA, 0), asset, 1),
    )
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner, workflow)

    expect(fixture.getAsset).toHaveBeenCalledWith(expect.any(Object), asset.id)
    expect(fixture.download).toHaveBeenCalledExactlyOnceWith(asset.url)
    expect(fixture.staging.stageBytes).toHaveBeenCalledExactlyOnceWith({
      name: asset.name,
      mimeType: 'image/png',
      bytes: expect.any(Uint8Array),
    })
    expect(fixture.imageCoordinator.create).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceImages: [
          { source: 'staged_file', referenceId: `staged-${IDS.artifactA}` },
          { source: 'staged_file', referenceId: 'staged-remote-asset' },
        ],
      }),
    )
    const serialized = JSON.stringify(run)
    expect(serialized).toContain('sha256:')
    expect(serialized).not.toContain(asset.url)
    expect(serialized).not.toContain('asset://')
    expect(serialized).not.toContain('iVBOR')
  })

  test('rolls back only staged handles from a failed mixed batch and never submits automatically', async () => {
    const fixture = await createFixture()
    await insertArtifacts(fixture, [artifactA])
    const asset = activeImageAsset()
    const workflow = await saveWorkflow(
      fixture,
      withAssetReference(withArtifactReference(fixture.workflow, 'image-result-a', artifactA, 0), asset, 1),
    )
    fixture.staging.stageBytes.mockRejectedValueOnce(new Error('private C:\\download\\asset.png'))
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner, workflow)

    expect(run).toMatchObject({ mediaKind: 'image', status: 'failed' })
    expect(JSON.stringify(run)).not.toContain('C:\\download')
    expect(fixture.staging.release).toHaveBeenCalledExactlyOnceWith([`staged-${IDS.artifactA}`])
    expect(fixture.imageCoordinator.create).not.toHaveBeenCalled()
  })

  test.each([
    ['mismatched asset ID', activeImageAsset('wrong-id')],
    ['non-image asset', activeImageAsset('remote-image-asset-1', { assetType: 'Video' })],
    ['inactive asset', activeImageAsset('remote-image-asset-1', { status: 'Failed' })],
    ['asset-only URL', activeImageAsset('remote-image-asset-1', { url: 'asset://remote-image-asset-1' })],
  ] as const)('rejects %s before download or coordinator create', async (_name, returnedAsset) => {
    const fixture = await createFixture()
    const requested = activeImageAsset()
    const workflow = await saveWorkflow(fixture, withAssetReference(fixture.workflow, requested, 0))
    fixture.getAsset.mockResolvedValueOnce(returnedAsset)
    const runner = fixture.createRunner()

    await expect(runImage(fixture, runner, workflow)).rejects.toThrow()

    await expect(fixture.repository.listRuns(workflow.id, 'image-1')).resolves.toEqual([])
    expect(fixture.download).not.toHaveBeenCalled()
    expect(fixture.imageCoordinator.create).not.toHaveBeenCalled()
  })

  test('maps running then partial success in task artifactIds order without appending retained artifacts', async () => {
    const fixture = await createFixture()
    const runner = fixture.createRunner()
    const queued = await runImage(fixture, runner)
    await insertArtifacts(fixture, [
      artifactB,
      artifactA,
      imageArtifact(IDS.artifactForeign, IDS.taskA, IDS.outputForeign, 0),
    ])
    const request = fixture.imageCoordinator.create.mock.calls[0]![0]
    fixture.imageEventBus.emit({ type: 'updated', task: imageTask(request, 'running') })
    await vi.waitFor(async () => {
      expect((await fixture.repository.getRun(fixture.workflow.id, queued.id)).status).toBe('running')
    })
    fixture.imageEventBus.emit({
      type: 'succeeded',
      task: imageTask(request, 'succeeded', {
        result: {
          artifactIds: [IDS.artifactA, IDS.artifactB],
          outputCount: 2,
          failedOutputCount: 1,
          warnings: [{ code: 'image_output_failed', message: 'source-warning-sentinel' }],
        },
        finishedAt: '2026-07-17T10:00:08.000Z',
      }),
    })

    await vi.waitFor(async () => {
      const succeeded = (await fixture.repository.getRun(fixture.workflow.id, queued.id)) as WorkflowImageNodeRun
      expect(succeeded.status).toBe('succeeded')
      expect(succeeded.output?.artifacts.map((output) => output.source.artifactId)).toEqual([
        IDS.artifactA,
        IDS.artifactB,
      ])
      expect(succeeded.output).toMatchObject({
        outputCount: 2,
        failedOutputCount: 1,
        warnings: [
          {
            code: 'image_partial_output_failed',
            message: 'One or more requested image outputs could not be completed.',
          },
        ],
      })
      const serialized = JSON.stringify(succeeded)
      expect(serialized).not.toContain('source-warning-sentinel')
      expect(serialized).not.toContain(IDS.artifactForeign)
      expect(serialized).not.toMatch(/filePath|file:\/\/|provider_url.*https|targetKey|credentialId/)
      expect(succeeded.output?.artifacts[0]).not.toHaveProperty('contentHash')
      expect(succeeded.output?.artifacts[0]?.snapshot).not.toHaveProperty('contentHash')
      expect(succeeded.output?.artifacts[0]?.snapshot).not.toHaveProperty('contentIdentity')
    })
  })

  test('keeps a size-mismatch warning as safe Canvas facts when a sibling output remains usable', async () => {
    const fixture = await createFixture()
    const runner = fixture.createRunner()
    const queued = await runImage(fixture, runner)
    await insertArtifacts(fixture, [artifactA])
    const request = fixture.imageCoordinator.create.mock.calls[0]![0]
    const sentinel = 'https://provider.example/private-output.png?signature=SECRET'

    fixture.imageEventBus.emit({
      type: 'succeeded',
      task: imageTask(request, 'succeeded', {
        result: {
          artifactIds: [IDS.artifactA],
          outputCount: 1,
          failedOutputCount: 1,
          warnings: [
            Object.assign(
              {
                code: 'image_output_size_mismatch',
                message: sentinel,
                outputSize: {
                  expectedWidth: 1536,
                  expectedHeight: 2048,
                  actualWidth: 1536,
                  actualHeight: 1024,
                },
              },
              {
                endpoint: sentinel,
                filePath: 'C:\\private\\output.png',
                contentHash: 'f'.repeat(64),
              },
            ),
          ],
        },
        finishedAt: '2026-07-17T10:00:08.000Z',
      }),
    })

    await vi.waitFor(async () => {
      const succeeded = (await fixture.repository.getRun(fixture.workflow.id, queued.id)) as WorkflowImageNodeRun
      expect(succeeded).toMatchObject({
        status: 'succeeded',
        output: {
          artifacts: [{ source: { artifactId: IDS.artifactA } }],
          outputCount: 1,
          failedOutputCount: 1,
          warnings: [
            {
              code: 'image_output_size_mismatch',
              message: 'Image output dimensions do not match the requested output size.',
              outputSize: {
                expectedWidth: 1536,
                expectedHeight: 2048,
                actualWidth: 1536,
                actualHeight: 1024,
              },
            },
          ],
        },
      })
      const serialized = JSON.stringify(succeeded)
      expect(serialized).not.toContain(sentinel)
      expect(serialized).not.toContain('C:\\private\\output.png')
      expect(serialized).not.toContain('f'.repeat(64))
    })
  })

  test('caps ordinary task warnings while retaining a later safe size-mismatch warning', async () => {
    const fixture = await createFixture()
    const runner = fixture.createRunner()
    const queued = await runImage(fixture, runner)
    await insertArtifacts(fixture, [artifactA])
    const request = fixture.imageCoordinator.create.mock.calls[0]![0]
    const warnings = Array.from({ length: 16 }, (_, index) =>
      Object.freeze({
        code: `unknown_warning_${index}`,
        message: `private-warning-sentinel-${index}`,
      }),
    )
    const sourceWarnings = [
      ...warnings,
      {
        code: 'image_output_size_mismatch',
        message: 'https://provider.example/private-output.png?signature=SECRET',
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
      },
    ]
    fixture.imageCoordinator.list.mockResolvedValueOnce([
      imageTask(request, 'succeeded', {
        result: {
          artifactIds: [IDS.artifactA],
          outputCount: 1,
          failedOutputCount: 17,
          warnings: sourceWarnings,
        },
        finishedAt: '2026-07-17T10:00:08.000Z',
      }),
    ])

    const recovered = await fixture.createRunner().recoverPersistedRuns()
    const succeeded = recovered.find((run) => run.id === queued.id) as WorkflowImageNodeRun

    expect(succeeded.output?.warnings).toEqual([
      {
        code: 'image_partial_output_failed',
        message: 'One or more requested image outputs could not be completed.',
      },
      {
        code: 'image_output_size_mismatch',
        message: 'Image output dimensions do not match the requested output size.',
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
      },
    ])
    expect(warnings.map((warning) => warning.message)).toEqual(
      Array.from({ length: 16 }, (_, index) => `private-warning-sentinel-${index}`),
    )
    expect(JSON.stringify(succeeded)).not.toContain('private-warning-sentinel')
  })

  test('maps all successful outputs in task order with distinct prompts and gapped provider indices', async () => {
    const fixture = await createFixture()
    const runner = fixture.createRunner()
    const queued = await runImage(fixture, runner)
    await insertArtifacts(fixture, [artifactB, artifactA])
    const request = fixture.imageCoordinator.create.mock.calls[0]![0]

    fixture.imageEventBus.emit({
      type: 'succeeded',
      task: imageTask(request, 'succeeded', {
        result: {
          artifactIds: [IDS.artifactA, IDS.artifactB],
          outputCount: 2,
          failedOutputCount: 0,
        },
        finishedAt: '2026-07-17T10:00:08.000Z',
      }),
    })

    await vi.waitFor(async () => {
      const succeeded = (await fixture.repository.getRun(fixture.workflow.id, queued.id)) as WorkflowImageNodeRun
      expect(succeeded.status).toBe('succeeded')
      expect(
        succeeded.output?.artifacts.map((output) => ({
          artifactId: output.source.artifactId,
          outputIndex: output.outputIndex,
          revisedPrompt: output.snapshot.revisedPrompt,
        })),
      ).toEqual([
        {
          artifactId: IDS.artifactA,
          outputIndex: 3,
          revisedPrompt: 'Revised first output.',
        },
        {
          artifactId: IDS.artifactB,
          outputIndex: 7,
          revisedPrompt: 'Revised second output.',
        },
      ])
    })
  })

  test('fails zero-output and ownership-mismatched success safely without exposing artifacts or retrying', async () => {
    const fixture = await createFixture()
    const runner = fixture.createRunner(['image-run-zero', 'image-run-owner'])
    const zero = await runImage(fixture, runner, fixture.workflow, 'command-zero')
    const zeroRequest = fixture.imageCoordinator.create.mock.calls[0]![0]
    fixture.imageEventBus.emit({
      type: 'succeeded',
      task: imageTask(zeroRequest, 'succeeded', {
        result: { artifactIds: [], outputCount: 0, failedOutputCount: 2 },
        finishedAt: '2026-07-17T10:00:05.000Z',
      }),
    })
    await vi.waitFor(async () => {
      expect(await fixture.repository.getRun(fixture.workflow.id, zero.id)).toMatchObject({ status: 'failed' })
    })

    const owner = await runImage(fixture, runner, fixture.workflow, 'command-owner')
    const ownerRequest = fixture.imageCoordinator.create.mock.calls[1]![0]
    await insertArtifacts(fixture, [imageArtifact(IDS.artifactForeign, IDS.taskB, IDS.outputForeign, 0)])
    fixture.imageEventBus.emit({
      type: 'succeeded',
      task: imageTask(ownerRequest, 'succeeded', {
        id: IDS.taskA,
        result: { artifactIds: [IDS.artifactForeign], outputCount: 1 },
        finishedAt: '2026-07-17T10:00:06.000Z',
      }),
    })
    await vi.waitFor(async () => {
      const failed = (await fixture.repository.getRun(fixture.workflow.id, owner.id)) as WorkflowImageNodeRun
      expect(failed.status).toBe('failed')
      expect(failed.output).toBeUndefined()
      expect(JSON.stringify(failed)).not.toContain('C:\\private')
    })
    expect(fixture.imageCoordinator.create).toHaveBeenCalledTimes(2)
  })

  test('does not regress running to queued and protects local terminal state from foreign or late events', async () => {
    const fixture = await createFixture()
    const runner = fixture.createRunner()
    const run = await runImage(fixture, runner)
    const request = fixture.imageCoordinator.create.mock.calls[0]![0]
    fixture.imageEventBus.emit({ type: 'updated', task: imageTask(request, 'running') })
    await vi.waitFor(async () => {
      expect((await fixture.repository.getRun(fixture.workflow.id, run.id)).status).toBe('running')
    })
    fixture.imageEventBus.emit({ type: 'created', task: imageTask(request, 'queued') })
    if (request.origin.kind !== 'workflow') {
      throw new Error('Expected workflow image task origin.')
    }
    fixture.imageEventBus.emit({
      type: 'failed',
      task: imageTask(
        {
          ...request,
          origin: { ...request.origin, runId: 'foreign-run' },
        },
        'failed',
        { error: { code: 'private', message: 'foreign' } },
      ),
    })
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    expect(await fixture.repository.getRun(fixture.workflow.id, run.id)).toMatchObject({ status: 'running' })

    fixture.imageEventBus.emit({
      type: 'cancelled',
      task: imageTask(request, 'cancelled', { finishedAt: '2026-07-17T10:00:04.000Z' }),
    })
    await vi.waitFor(async () => {
      expect((await fixture.repository.getRun(fixture.workflow.id, run.id)).status).toBe('cancelled')
    })
    await insertArtifacts(fixture, [artifactA])
    fixture.imageEventBus.emit({
      type: 'succeeded',
      task: imageTask(request, 'succeeded', {
        result: { artifactIds: [IDS.artifactA], outputCount: 1 },
        finishedAt: '2026-07-17T10:00:05.000Z',
      }),
    })
    await new Promise<void>((resolve) => queueMicrotask(resolve))
    expect(await fixture.repository.getRun(fixture.workflow.id, run.id)).toMatchObject({ status: 'cancelled' })
  })

  test.each([
    [
      'known task code with a tampered message',
      {
        code: 'image_task_configuration_changed',
        message: 'https://provider.example/private/known-task-sentinel',
      },
      {
        code: 'image_task_configuration_changed',
        message: 'Image task configuration changed before execution.',
      },
    ],
    [
      'unknown task code and message',
      {
        code: 'api_key=secret',
        message: 'https://provider.example/private/unknown-task-sentinel',
      },
      {
        code: 'image_task_failed',
        message: 'Image workflow task failed.',
      },
    ],
  ] as const)(
    'projects a %s to the local task catalog without leaving the run stuck',
    async (_name, error, expected) => {
      const fixture = await createFixture()
      const runner = fixture.createRunner()
      const queued = await runImage(fixture, runner)
      const request = fixture.imageCoordinator.create.mock.calls[0]![0]
      fixture.imageCoordinator.list.mockResolvedValueOnce([
        imageTask(request, 'failed', {
          error,
          finishedAt: '2026-07-17T10:00:04.000Z',
        }),
      ])

      const recovered = await fixture.createRunner().recoverPersistedRuns()

      expect(recovered).toEqual([
        expect.objectContaining({
          id: queued.id,
          status: 'failed',
          error: expected,
        }),
      ])
      await expect(fixture.repository.getRun(fixture.workflow.id, queued.id)).resolves.toMatchObject({
        status: 'failed',
        error: expected,
      })
      expect(JSON.stringify(recovered)).not.toMatch(/known-task-sentinel|unknown-task-sentinel/)
    },
  )

  test('persists only safe output dimensions for a rejected Canvas image run', async () => {
    const fixture = await createFixture()
    const runner = fixture.createRunner()
    const queued = await runImage(fixture, runner)
    const request = fixture.imageCoordinator.create.mock.calls[0]![0]
    fixture.imageCoordinator.list.mockResolvedValueOnce([
      imageTask(request, 'failed', {
        error: {
          code: 'image_output_size_mismatch',
          message: 'https://provider.example/private?fixture=task-message-sentinel',
          outputSize: {
            expectedWidth: 1536,
            expectedHeight: 2048,
            actualWidth: 1536,
            actualHeight: 1024,
          },
          endpoint: 'https://provider.example/private?fixture=endpoint-sentinel',
          rawResponse: '{"body":"response-sentinel"}',
          filePath: 'C:\\private\\output.png',
          contentHash: 'f'.repeat(64),
        } as unknown as NonNullable<ImageTask['error']>,
        finishedAt: '2026-07-17T10:00:04.000Z',
      }),
    ])

    const recovered = await fixture.createRunner().recoverPersistedRuns()

    await expect(fixture.repository.getRun(fixture.workflow.id, queued.id)).resolves.toEqual(
      expect.objectContaining({
        id: queued.id,
        status: 'failed',
        error: {
          code: 'image_output_size_mismatch',
          message: 'Image output dimensions do not match the requested output size.',
          outputSize: {
            expectedWidth: 1536,
            expectedHeight: 2048,
            actualWidth: 1536,
            actualHeight: 1024,
          },
        },
      }),
    )
    expect(JSON.stringify(recovered)).not.toMatch(
      /provider\.example|task-message-sentinel|endpoint-sentinel|response-sentinel|C:\\private|f{64}/u,
    )
  })

  test('keeps the prior selected image and downstream binding unchanged when a newer batch has one valid and one mismatch output', async () => {
    const fixture = await createFixture()
    const source = fixture.workflow.nodes.find(
      (node): node is WorkflowImageGenerationNode => node.id === 'image-1' && node.type === 'image_generation',
    )
    if (!source) throw new Error('Missing image source node.')
    const workflow = await saveWorkflow(fixture, {
      ...fixture.workflow,
      nodes: [
        ...fixture.workflow.nodes,
        {
          ...source,
          id: 'image-downstream',
          position: { x: source.position.x + 360, y: source.position.y },
          data: {
            ...source.data,
            label: 'Downstream image',
          },
        },
      ],
      edges: [
        ...fixture.workflow.edges,
        {
          id: 'edge-image-1-image-downstream',
          sourceNodeId: source.id,
          sourceHandle: 'image',
          targetNodeId: 'image-downstream',
          targetHandle: 'referenceImages',
          order: 0,
          binding: { mode: 'follow_active', sourceNodeId: source.id },
        },
      ],
    })
    const priorRunner = fixture.createRunner(['prior-image-run'])
    const prior = await runImage(fixture, priorRunner, workflow, 'image-command-prior-selection')
    await insertArtifacts(fixture, [artifactA])
    const priorRequest = fixture.imageCoordinator.create.mock.calls[0]?.[0]
    if (!priorRequest) throw new Error('Prior image request was not created.')
    fixture.imageEventBus.emit({
      type: 'succeeded',
      task: imageTask(priorRequest, 'succeeded', {
        result: { artifactIds: [artifactA.id], outputCount: 1, failedOutputCount: 0 },
        finishedAt: '2026-07-17T10:00:03.000Z',
      }),
    })
    await vi.waitFor(async () => {
      expect(await fixture.repository.getRun(workflow.id, prior.id)).toMatchObject({ status: 'succeeded' })
    })
    const currentWorkflow = await fixture.repository.getWorkflow(workflow.id)
    const selected = await fixture.repository.selectRun({
      workflowId: workflow.id,
      nodeId: source.id,
      runId: prior.id,
      outputId: artifactA.outputId,
      expectedRevision: currentWorkflow.revision,
    })
    const before = structuredClone({ nodes: selected.nodes, edges: selected.edges })
    const runner = fixture.createRunner(['new-image-run'])
    const queued = await runImage(fixture, runner, selected, 'image-command-mismatch-selection')
    const request = fixture.imageCoordinator.create.mock.calls.at(-1)?.[0]
    if (!request) throw new Error('Mismatch image request was not created.')
    await insertArtifacts(fixture, [artifactB])
    fixture.imageCoordinator.list.mockResolvedValueOnce([
      imageTask(request, 'succeeded', {
        result: {
          artifactIds: [artifactB.id],
          outputCount: 1,
          failedOutputCount: 1,
          warnings: [
            {
              code: 'image_output_size_mismatch',
              message: 'Image output dimensions do not match the requested output size.',
              outputSize: {
                expectedWidth: 1536,
                expectedHeight: 2048,
                actualWidth: 1536,
                actualHeight: 1024,
              },
            },
          ],
        },
        finishedAt: '2026-07-17T10:00:04.000Z',
      }),
    ])

    await fixture.createRunner().recoverPersistedRuns()

    await expect(fixture.repository.getRun(selected.id, queued.id)).resolves.toMatchObject({
      status: 'succeeded',
      output: {
        artifacts: [{ source: { artifactId: artifactB.id } }],
        warnings: [
          {
            code: 'image_output_size_mismatch',
            outputSize: {
              expectedWidth: 1536,
              expectedHeight: 2048,
              actualWidth: 1536,
              actualHeight: 1024,
            },
          },
        ],
      },
    })
    const reloaded = await fixture.repository.getWorkflow(selected.id)
    const reloadedSource = reloaded.nodes.find((node) => node.id === source.id)
    expect(reloadedSource?.type === 'image_generation' ? reloadedSource.data : undefined).toMatchObject({
      selectedRunId: prior.id,
      selectedOutputId: artifactA.outputId,
      selection: {
        policy: 'pinned',
        runId: prior.id,
        artifactId: artifactA.id,
        hasNewerVersion: true,
      },
    })
    expect(reloaded.edges).toEqual(before.edges)
  })

  test('delegates image cancellation exactly once and disposes both event subscriptions idempotently', async () => {
    const fixture = await createFixture()
    const videoEventBus = new TaskEventBus()
    const videoUnsubscribe = vi.spyOn(videoEventBus, 'subscribe')
    const runner = new WorkflowRunner({
      repository: fixture.repository,
      dataStore: fixture.dataStore,
      coordinator: fixture.videoCoordinator,
      taskEventBus: videoEventBus,
      getLocalAsset: id => fixture.getAsset({baseUrl: '', apiKey: ''}, id),
      createRunId: () => 'image-run-1',
      imageCoordinator: fixture.imageCoordinator,
      imageTaskEventBus: fixture.imageEventBus,
      imageStagingService: fixture.staging,
      getImageArtifact: async () => undefined,
      downloadSafeRemoteImage: fixture.download,
      validateImageBinary,
      legacyImageWritesEnabled: true,
      legacyVideoWritesEnabled: true,
    } as ConstructorParameters<typeof WorkflowRunner>[0] & Record<string, unknown>)
    activeRunners.push(runner)
    const run = await runImage(fixture, runner)

    const cancelled = await runner.cancelRun({ workflowId: fixture.workflow.id, runId: run.id })
    expect(fixture.imageCoordinator.cancel).toHaveBeenCalledExactlyOnceWith(IDS.taskA)
    expect(cancelled.status).toBe('cancelled')
    runner.dispose()
    runner.dispose()
    expect(videoUnsubscribe).toHaveBeenCalledOnce()
    expect(fixture.imageEventBus.subscribe).toHaveBeenCalledOnce()
    expect(fixture.imageEventBus.unsubscribe).toHaveBeenCalledOnce()
  })

  test('waits for an in-flight image event persistence before disposal completes', async () => {
    const fixture = await createFixture()
    const runner = fixture.createRunner()
    const run = await runImage(fixture, runner)
    const request = fixture.imageCoordinator.create.mock.calls[0]?.[0]
    if (!request) throw new Error('Expected an image coordinator request')
    const updateStarted = deferred()
    const allowUpdate = deferred()
    const updateRun = fixture.repository.updateRun.bind(fixture.repository)
    vi.spyOn(fixture.repository, 'updateRun').mockImplementation(async (workflowId, runId, update) => {
      updateStarted.resolve()
      await allowUpdate.promise
      return updateRun(workflowId, runId, update)
    })

    fixture.imageEventBus.emit({ type: 'updated', task: imageTask(request, 'running') })
    await updateStarted.promise
    let disposed = false
    const disposal = runner.dispose().then(() => {
      disposed = true
    })
    await Promise.resolve()
    expect(disposed).toBe(false)

    allowUpdate.resolve()
    await disposal
    await expect(fixture.repository.getRun(fixture.workflow.id, run.id)).resolves.toMatchObject({
      status: 'running',
    })
  })

  test('recovers preparing crash windows by exact origin without resubmission and interrupts missing tasks', async () => {
    const fixture = await createFixture()
    const preparing: WorkflowImageNodeRun = {
      mediaKind: 'image',
      id: 'image-run-recover-found',
      commandId: 'image-command-recover-found',
      workflowId: fixture.workflow.id,
      nodeId: 'image-1',
      status: 'preparing',
      inputSnapshot: {
        promptNodeId: 'prompt-1',
        prompt: 'Render a moonlit glass city.',
        references: [],
        providerProfileId: 'image-profile-1',
        modelConfigId: 'image-model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 2,
      },
      inputFingerprint: 'recovery-fingerprint-found',
      createdAt: '2026-07-17T09:59:00.000Z',
      updatedAt: '2026-07-17T09:59:00.000Z',
    }
    const missing = {
      ...preparing,
      id: 'image-run-recover-missing',
      commandId: 'image-command-recover-missing',
      inputFingerprint: 'recovery-fingerprint-missing',
    }
    await fixture.repository.saveRun(preparing, { commandSignature: 'recover-found' })
    await fixture.repository.saveRun(missing, { commandSignature: 'recover-missing' })
    const recoveredRequest: CreateImageTaskRequest = {
      providerProfileId: 'image-profile-1',
      modelConfigId: 'image-model-1',
      prompt: preparing.inputSnapshot.prompt,
      size: '1024x1024',
      quality: 'high',
      outputFormat: 'png',
      count: 2,
      origin: {
        kind: 'workflow',
        workflowId: fixture.workflow.id,
        nodeId: 'image-1',
        runId: preparing.id,
      },
    }
    fixture.imageCoordinator.list.mockResolvedValueOnce([imageTask(recoveredRequest, 'running')])
    const runner = fixture.createRunner()

    const recovered = await runner.recoverPersistedRuns()

    expect(recovered).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: preparing.id, status: 'running', taskId: IDS.taskA }),
        expect.objectContaining({ id: missing.id, status: 'interrupted' }),
      ]),
    )
    expect(fixture.imageCoordinator.create).not.toHaveBeenCalled()
    expect(fixture.staging.stageArtifact).not.toHaveBeenCalled()
  })

  test('explicit retry creates new run/task/command identities and preserves the immutable source snapshot', async () => {
    const fixture = await createFixture()
    fixture.imageCoordinator.create
      .mockImplementationOnce(async (request) => imageTask(request, 'queued', { id: IDS.taskA }))
      .mockImplementationOnce(async (request) => imageTask(request, 'queued', { id: IDS.taskB }))
    const runner = fixture.createRunner(['image-run-source', 'image-run-retry'])
    const queuedSource = await runImage(fixture, runner, fixture.workflow, 'image-command-source')
    const sourceRequest = fixture.imageCoordinator.create.mock.calls[0]?.[0]
    if (!sourceRequest) throw new Error('Expected the source image request before retrying it.')
    fixture.imageEventBus.emit({
      type: 'failed',
      task: imageTask(sourceRequest, 'failed', {
        id: IDS.taskA,
        error: { code: 'image_provider_failed', message: 'The image request failed.' },
        finishedAt: '2026-07-17T10:00:05.000Z',
      }),
    })
    await vi.waitFor(async () => {
      expect((await fixture.repository.getRun(fixture.workflow.id, queuedSource.id)).status).toBe('failed')
    })
    const source = await fixture.repository.getRun(fixture.workflow.id, queuedSource.id)
    const sourceBefore = structuredClone(source)

    const retry = await runner.retryRun({
      workflowId: fixture.workflow.id,
      runId: source.id,
      expectedRevision: fixture.workflow.revision,
      commandId: 'image-command-retry',
    })

    expect(retry).toMatchObject({
      mediaKind: 'image',
      id: 'image-run-retry',
      commandId: 'image-command-retry',
      status: 'queued',
    })
    expect(retry.id).not.toBe(source.id)
    expect(retry.taskId).toBe(IDS.taskB)
    expect(retry.taskId).not.toBe(source.taskId)
    expect(fixture.imageCoordinator.create).toHaveBeenCalledTimes(2)
    expect(await fixture.repository.getRun(fixture.workflow.id, source.id)).toEqual(sourceBefore)
    expect((retry as WorkflowImageNodeRun).inputSnapshot).toEqual((source as WorkflowImageNodeRun).inputSnapshot)
  })

  test('blocks legacy image retry while V2 is enabled without mutating the existing failed run', async () => {
    const fixture = await createFixture()
    fixture.imageCoordinator.create.mockImplementationOnce(async (request) =>
      imageTask(request, 'failed', {
        id: IDS.taskA,
        error: { code: 'image_provider_failed', message: 'The image request failed.' },
        finishedAt: '2026-07-17T10:00:05.000Z',
      }),
    )
    const legacyRunner = fixture.createRunner(['image-run-source'])
    const source = await runImage(fixture, legacyRunner, fixture.workflow, 'image-command-source')
    const sourceBefore = await fixture.repository.getRun(fixture.workflow.id, source.id)
    fixture.imageCoordinator.create.mockClear()
    const guardedRunner = fixture.createRunner(['image-run-must-not-exist'], {
      legacyImageWritesEnabled: false,
    })

    await expect(
      guardedRunner.retryRun({
        workflowId: fixture.workflow.id,
        runId: source.id,
        expectedRevision: fixture.workflow.revision,
        commandId: 'image-command-blocked-retry',
      }),
    ).rejects.toThrow('read-only while image generation V2 is enabled')

    expect(fixture.imageCoordinator.create).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(fixture.workflow.id, 'image-1')).resolves.toEqual([sourceBefore])
  })

  test('rejects retry when an authoritative asset content identity drifted before creating or staging a new run', async () => {
    const fixture = await createFixture()
    const asset = activeImageAsset()
    const workflow = await saveWorkflow(fixture, withAssetReference(fixture.workflow, asset, 0))
    const runner = fixture.createRunner(['image-run-asset-source', 'image-run-asset-retry'])
    const queuedSource = await runImage(fixture, runner, workflow, 'image-command-asset-source')
    const sourceRequest = fixture.imageCoordinator.create.mock.calls[0]![0]
    fixture.imageEventBus.emit({
      type: 'failed',
      task: imageTask(sourceRequest, 'failed', {
        error: { code: 'image_provider_failed', message: 'The image request failed.' },
        finishedAt: '2026-07-17T10:00:05.000Z',
      }),
    })
    await vi.waitFor(async () => {
      expect((await fixture.repository.getRun(workflow.id, queuedSource.id)).status).toBe('failed')
    })
    const sourceBefore = await fixture.repository.getRun(workflow.id, queuedSource.id)
    fixture.getAsset.mockResolvedValueOnce(
      activeImageAsset(asset.id, {
        assetUrl: 'asset://remote-image-asset-1-revised-content',
      }),
    )
    fixture.download.mockClear()
    fixture.staging.stageBytes.mockClear()
    fixture.staging.stageArtifact.mockClear()
    fixture.imageCoordinator.create.mockClear()

    await expect(
      runner.retryRun({
        workflowId: workflow.id,
        runId: queuedSource.id,
        expectedRevision: workflow.revision,
        commandId: 'image-command-asset-retry',
      }),
    ).rejects.toThrow(/identity/i)

    expect(await fixture.repository.listRuns(workflow.id, 'image-1')).toEqual([sourceBefore])
    expect(fixture.download).not.toHaveBeenCalled()
    expect(fixture.staging.stageBytes).not.toHaveBeenCalled()
    expect(fixture.staging.stageArtifact).not.toHaveBeenCalled()
    expect(fixture.imageCoordinator.create).not.toHaveBeenCalled()
    expect(await fixture.repository.getRun(workflow.id, queuedSource.id)).toEqual(sourceBefore)
  })

  test('rejects retry when the exact current artifact content hash drifted before creating or staging a new run', async () => {
    const fixture = await createFixture()
    await insertArtifacts(fixture, [artifactA])
    const workflow = await saveWorkflow(
      fixture,
      withArtifactReference(fixture.workflow, 'image-result-a', artifactA, 0),
    )
    const runner = fixture.createRunner(['image-run-artifact-source', 'image-run-artifact-retry'])
    const queuedSource = await runImage(fixture, runner, workflow, 'image-command-artifact-source')
    const sourceRequest = fixture.imageCoordinator.create.mock.calls[0]![0]
    fixture.imageEventBus.emit({
      type: 'failed',
      task: imageTask(sourceRequest, 'failed', {
        error: { code: 'image_provider_failed', message: 'The image request failed.' },
        finishedAt: '2026-07-17T10:00:05.000Z',
      }),
    })
    await vi.waitFor(async () => {
      expect((await fixture.repository.getRun(workflow.id, queuedSource.id)).status).toBe('failed')
    })
    const sourceBefore = await fixture.repository.getRun(workflow.id, queuedSource.id)
    await fixture.dataStore.transact((data) => ({
      ...data,
      imageArtifacts: data.imageArtifacts.map((artifact) =>
        artifact.id === IDS.artifactA ? { ...artifact, contentHash: 'sha256:revised-artifact-content' } : artifact,
      ),
    }))
    fixture.download.mockClear()
    fixture.staging.stageBytes.mockClear()
    fixture.staging.stageArtifact.mockClear()
    fixture.imageCoordinator.create.mockClear()

    await expect(
      runner.retryRun({
        workflowId: workflow.id,
        runId: queuedSource.id,
        expectedRevision: workflow.revision,
        commandId: 'image-command-artifact-retry',
      }),
    ).rejects.toThrow(/content hash/i)

    expect(await fixture.repository.listRuns(workflow.id, 'image-1')).toEqual([sourceBefore])
    expect(fixture.download).not.toHaveBeenCalled()
    expect(fixture.staging.stageBytes).not.toHaveBeenCalled()
    expect(fixture.staging.stageArtifact).not.toHaveBeenCalled()
    expect(fixture.imageCoordinator.create).not.toHaveBeenCalled()
    expect(await fixture.repository.getRun(workflow.id, queuedSource.id)).toEqual(sourceBefore)
  })

  test('maps current-model coordinator rejection after preparing persistence with no automatic retry', async () => {
    const fixture = await createFixture()
    fixture.imageCoordinator.create.mockImplementationOnce(async () => {
      const saved = await fixture.repository.listRuns(fixture.workflow.id, 'image-1')
      expect(saved).toEqual([expect.objectContaining({ status: 'preparing' })])
      throw Object.assign(new Error('private provider configuration detail'), {
        code: 'image_model_capability_mismatch',
        credentialId: 'must-not-leak',
      })
    })
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner)

    expect(run).toMatchObject({
      mediaKind: 'image',
      status: 'failed',
      error: {
        code: 'image_task_create_failed',
        message: 'Image workflow task preparation failed.',
      },
    })
    expect(JSON.stringify(run)).not.toMatch(/credentialId|private provider/)
    expect(fixture.imageCoordinator.create).toHaveBeenCalledOnce()
  })

  test('maps a real typed coordinator create error and ignores its mutable source message', async () => {
    const fixture = await createFixture()
    const sourceError = new ImageTaskCoordinatorError('image_task_prepare_failed')
    sourceError.message = 'https://provider.example/private/typed-create-sentinel'
    fixture.imageCoordinator.create.mockRejectedValueOnce(sourceError)
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner)

    expect(run).toMatchObject({
      mediaKind: 'image',
      status: 'failed',
      error: {
        code: 'image_task_prepare_failed',
        message: 'Image task preparation failed.',
      },
    })
    expect(JSON.stringify(run)).not.toContain('typed-create-sentinel')
    await expect(fixture.repository.getRun(fixture.workflow.id, run.id)).resolves.toEqual(run)
  })

  test.each([
    ['overlong image-prefixed code', `image_${'x'.repeat(300)}`, 'Safe coordinator failure.'],
    ['unsafe image-prefixed code', 'image_api_key=secret', 'Safe coordinator failure.'],
    [
      'unsafe message with an otherwise safe code',
      'image_model_capability_mismatch',
      'https\\u003A\\u002F\\u002Fprovider\\u002Eexample\\u002Fprivate',
    ],
  ] as const)('falls back safely for a %s and completes the preparing run', async (_name, code, message) => {
    const fixture = await createFixture()
    fixture.imageCoordinator.create.mockRejectedValueOnce(Object.assign(new Error(message), { code }))
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner)

    expect(run).toMatchObject({
      mediaKind: 'image',
      status: 'failed',
      error: {
        code: 'image_task_create_failed',
        message: 'Image workflow task preparation failed.',
      },
    })
    await expect(fixture.repository.getRun(fixture.workflow.id, run.id)).resolves.toEqual(run)
    expect(fixture.staging.release).toHaveBeenCalledExactlyOnceWith([])
    expect(fixture.imageCoordinator.create).toHaveBeenCalledOnce()
  })

  test('preserves all sixteen ordered references and falls back for an untyped cap rejection', async () => {
    const fixture = await createFixture()
    const assets = Array.from({ length: 16 }, (_, index) => {
      const id = `cap-image-${String(index).padStart(2, '0')}`
      return activeImageAsset(id, { name: id })
    })
    const assetsById = new Map(assets.map((asset) => [asset.id, asset]))
    fixture.getAsset.mockImplementation(async (_config, assetId) => {
      const asset = assetsById.get(assetId)
      if (!asset) throw new Error(`Unexpected asset lookup: ${assetId}`)
      return asset
    })
    fixture.staging.stageBytes.mockImplementation(async ({ name }) => staged(`staged-${name}`))
    let draft = fixture.workflow
    for (const [order, asset] of assets.entries()) {
      draft = withAssetReference(draft, asset, order)
    }
    const workflow = await saveWorkflow(fixture, draft)
    fixture.imageCoordinator.create.mockImplementationOnce(async () => {
      const saved = await fixture.repository.listRuns(workflow.id, 'image-1')
      expect(saved).toEqual([expect.objectContaining({ status: 'preparing' })])
      throw Object.assign(new Error('Current model accepts fewer references.'), {
        code: 'image_reference_limit_exceeded',
      })
    })
    const runner = fixture.createRunner()

    const run = await runImage(fixture, runner, workflow)

    const stagedIds = assets.map((asset) => `staged-${asset.name}`)
    expect(run).toMatchObject({
      mediaKind: 'image',
      status: 'failed',
      error: {
        code: 'image_task_create_failed',
        message: 'Image workflow task preparation failed.',
      },
    })
    expect((run as WorkflowImageNodeRun).inputSnapshot.references.map((reference) => reference.order)).toEqual(
      Array.from({ length: 16 }, (_, index) => index),
    )
    expect(fixture.download).toHaveBeenCalledTimes(16)
    expect(fixture.imageCoordinator.create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        referenceImages: stagedIds.map((referenceId) => ({ source: 'staged_file', referenceId })),
      }),
    )
    expect(fixture.staging.release).toHaveBeenCalledExactlyOnceWith(stagedIds)
  })

  test('preserves unchanged video dispatch through the existing coordinator', async () => {
    const fixture = await createFixture()
    const runner = fixture.createRunner(['video-run-1'])

    const run = await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'video-command-1',
    })

    expect(run).toMatchObject({ mediaKind: 'video', id: 'video-run-1', status: 'queued' })
    expect(fixture.videoCreate).toHaveBeenCalledOnce()
    expect(fixture.imageCoordinator.create).not.toHaveBeenCalled()
  })
})
