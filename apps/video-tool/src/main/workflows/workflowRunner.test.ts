import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { MediaProviderProfile, MediaVideoModelConfig } from '@hoodmagic/image-core'
import { createDefaultLegacyVideoToolSettings } from '@hoodmagic/storage'
import type {
  AssetItem,
  AssetProviderConfig,
  AssetType,
  VideoProviderConfig,
  VideoTask,
  VideoTaskOrigin,
  WorkflowDocument,
  WorkflowImageNodeRun,
  WorkflowRunOutput,
  WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'
import {
  compileWorkflowVideoRequest,
  getWorkflowInputFingerprint,
  isWorkflowRunInputReference,
} from '@hoodmagic/video-core'
import { afterEach, describe, expect, test, vi } from 'vitest'

import { TaskEventBus } from '../taskEventBus'
import { VideoToolDataStore } from '../videoToolDataStore'
import { type RemoteVideoReferenceProbe, WorkflowRemoteReferenceProbeError } from './workflowRemoteReferenceProbe'
import { StaleWorkflowRevisionError, WorkflowRepository, WorkflowRunNotFoundError } from './workflowRepository'
import {
  ActiveWorkflowRunError,
  CommandIdConflictError,
  WorkflowRunner,
  type WorkflowTaskCoordinator,
} from './workflowRunner'

type WorkflowNodeRun = WorkflowVideoNodeRun
type ImageArtifactResolver = NonNullable<
  ConstructorParameters<typeof WorkflowRunner>[0]['imageArtifactReferenceResolver']
>

type VideoWorkflowRunner = Omit<
  WorkflowRunner,
  'runNode' | 'retryRun' | 'cancelRun' | 'reconcileTask' | 'recoverPersistedRuns'
> & {
  runNode(request: Parameters<WorkflowRunner['runNode']>[0]): Promise<WorkflowVideoNodeRun>
  retryRun(request: Parameters<WorkflowRunner['retryRun']>[0]): Promise<WorkflowVideoNodeRun>
  cancelRun(request: Parameters<WorkflowRunner['cancelRun']>[0]): Promise<WorkflowVideoNodeRun>
  reconcileTask(task: Parameters<WorkflowRunner['reconcileTask']>[0]): Promise<WorkflowVideoNodeRun | undefined>
  recoverPersistedRuns(): Promise<WorkflowVideoNodeRun[]>
}

const temporaryDirectories: string[] = []

const TEST_VIDEO_PROVIDER_ID = 'workflow-video-provider'
const TEST_VIDEO_MODEL_ID = 'workflow-video-model'
const TEST_VIDEO_CREDENTIAL_ID = 'workflow-video-credential'
const CURRENT_LOOKUP_CREDENTIAL_ID = 'workflow-current-lookup-credential'
const CURRENT_RETRY_CREDENTIAL_ID = 'workflow-current-retry-credential'
const testCredentialValues: Readonly<Record<string, string>> = {
  [TEST_VIDEO_CREDENTIAL_ID]: 'secret-profile-key',
  [CURRENT_LOOKUP_CREDENTIAL_ID]: 'current-lookup-key',
  [CURRENT_RETRY_CREDENTIAL_ID]: 'current-retry-provider-key',
}
const legacyVideoDefaults = createDefaultLegacyVideoToolSettings().providers.hoodmagic
const legacyVideoModel =
  legacyVideoDefaults.models.find((model) => model.id === legacyVideoDefaults.defaultModel) ??
  legacyVideoDefaults.models[0]
if (!legacyVideoModel) throw new Error('Workflow test video model fixture is missing.')

const createTestVideoProfile = (overrides: Partial<MediaProviderProfile> = {}): MediaProviderProfile => ({
  id: TEST_VIDEO_PROVIDER_ID,
  name: 'Workflow video provider',
  baseUrl: 'https://api.example.com',
  credentialId: TEST_VIDEO_CREDENTIAL_ID,
  enabled: true,
  modelConfigs: [
    {
      id: TEST_VIDEO_MODEL_ID,
      providerId: TEST_VIDEO_PROVIDER_ID,
      mediaKind: 'video',
      label: 'Workflow video model',
      upstreamModel: legacyVideoDefaults.defaultModel,
      protocol: 'volcengine-seedance',
      enabled: true,
      capabilities: {
        supportedResolutions: legacyVideoModel.supports1080p ? ['480p', '720p', '1080p'] : ['480p', '720p'],
        supportedRatios: ['adaptive', '16:9', '9:16', '1:1', '4:3', '3:4', '21:9'],
        durationMin: legacyVideoModel.durationMin,
        durationMax: legacyVideoModel.durationMax,
        supportsAudio: legacyVideoDefaults.generateAudio,
        supportsWebSearch: legacyVideoModel.supportsWebSearch,
        supportsLastFrame: legacyVideoModel.supportsReturnLastFrame,
        allowSmartDuration: legacyVideoModel.allowSmartDuration,
      },
    },
  ],
  ...overrides,
})

const toTestVideoProviderConfig = (profile: MediaProviderProfile): VideoProviderConfig => {
  const model = profile.modelConfigs.find(
    (candidate): candidate is MediaVideoModelConfig => candidate.mediaKind === 'video',
  )
  if (!model) throw new Error('Workflow test video model is missing.')
  return {
    ...legacyVideoDefaults,
    baseUrl: profile.baseUrl,
    apiKey: testCredentialValues[profile.credentialId] ?? '',
    defaultModel: model.upstreamModel,
    models: [
      {
        ...legacyVideoModel,
        id: model.upstreamModel,
        provider: 'hoodmagic',
        supports1080p: model.capabilities.supportedResolutions.includes('1080p'),
        supportsWebSearch: model.capabilities.supportsWebSearch,
        supportsReturnLastFrame: model.capabilities.supportsLastFrame,
        durationMin: model.capabilities.durationMin,
        durationMax: model.capabilities.durationMax,
        allowSmartDuration: model.capabilities.allowSmartDuration ?? false,
      },
    ],
  }
}

const resolveTestVideoProviderConfig = async (dataStore: VideoToolDataStore): Promise<VideoProviderConfig> => {
  const data = await dataStore.read()
  const profile = data.mediaProviderProfiles.find((candidate) => candidate.id === TEST_VIDEO_PROVIDER_ID)
  if (!profile) throw new Error('Workflow test video provider is missing.')
  return toTestVideoProviderConfig(profile)
}

const createTemporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-workflow-runner-'))
  temporaryDirectories.push(directory)
  return directory
}

const createTask = (id: string, status: VideoTask['status'], overrides: Partial<VideoTask> = {}): VideoTask => ({
  id,
  providerTaskId: `provider-${id}`,
  provider: 'hoodmagic',
  status,
  model: 'doubao-seedance-2-0-260128',
  prompt: 'First prompt',
  createdAt: '2026-07-12T10:00:00.000Z',
  updatedAt: '2026-07-12T10:00:01.000Z',
  ...overrides,
})

const withPrompt = (workflow: WorkflowDocument, prompt: string): WorkflowDocument => ({
  ...workflow,
  nodes: workflow.nodes.map((node) =>
    node.type === 'prompt' ? { ...node, data: { ...node.data, text: prompt } } : node,
  ),
})

const withExplicitTestVideoConfig = (workflow: WorkflowDocument): WorkflowDocument => ({
  ...workflow,
  nodes: workflow.nodes.map((node) =>
    node.type === 'video_generation'
      ? {
          ...node,
          data: {
            ...node.data,
            provider: 'hoodmagic',
            model: legacyVideoDefaults.defaultModel,
          },
        }
      : node,
  ),
})

const activeAsset = (id: string, url: string, overrides: Partial<AssetItem> = {}): AssetItem => ({
  id,
  name: `Asset ${id}`,
  assetUrl: `asset://${id}`,
  url,
  assetType: 'Image',
  status: 'Active',
  ...overrides,
})

const referenceMapping = (assetType: AssetType) => {
  if (assetType === 'Image') {
    return {
      nodeType: 'image_asset' as const,
      nodePrefix: 'image',
      sourceHandle: 'image' as const,
      targetHandle: 'referenceImages' as const,
    }
  }
  if (assetType === 'Video') {
    return {
      nodeType: 'video_asset' as const,
      nodePrefix: 'video',
      sourceHandle: 'video' as const,
      targetHandle: 'referenceVideos' as const,
    }
  }
  return {
    nodeType: 'audio_asset' as const,
    nodePrefix: 'audio',
    sourceHandle: 'audio' as const,
    targetHandle: 'referenceAudios' as const,
  }
}

const withReferenceAsset = (
  workflow: WorkflowDocument,
  asset: AssetItem,
  resolvedUrl: string,
  order = 0,
): WorkflowDocument => {
  const mapping = referenceMapping(asset.assetType)
  const nodeId = `${mapping.nodePrefix}-${asset.id}`
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id: nodeId,
        type: mapping.nodeType,
        position: { x: -240, y: 280 + workflow.nodes.length * 40 },
        data: {
          assetId: asset.id,
          assetUrl: asset.assetUrl,
          publicUrl: resolvedUrl,
          previewUrl: resolvedUrl,
          name: asset.name,
          status: asset.status,
          namespace: 'hoodmagic',
        },
      },
    ],
    edges: [
      ...workflow.edges,
      {
        id: `edge-${asset.id}`,
        sourceNodeId: nodeId,
        sourceHandle: mapping.sourceHandle,
        targetNodeId: 'video-1',
        targetHandle: mapping.targetHandle,
        order,
      },
    ],
  }
}

const withReferenceImage = (workflow: WorkflowDocument, asset: AssetItem, resolvedUrl: string): WorkflowDocument =>
  withReferenceAsset(workflow, asset, resolvedUrl)

const withOrderedReferenceImages = (
  workflow: WorkflowDocument,
  references: readonly { asset: AssetItem; resolvedUrl: string }[],
): WorkflowDocument =>
  references.reduce((current, reference, order) => {
    const next = withReferenceImage(current, reference.asset, reference.resolvedUrl)
    return {
      ...next,
      edges: next.edges.map((edge) => (edge.id === `edge-${reference.asset.id}` ? { ...edge, order } : edge)),
    }
  }, workflow)

const withGeneratedVideoReference = (workflow: WorkflowDocument, selectedRunId?: string): WorkflowDocument => {
  const source = workflow.nodes.find((node) => node.id === 'video-1' && node.type === 'video_generation')
  if (!source || source.type !== 'video_generation') {
    throw new Error('Missing source video generation node.')
  }

  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        ...source,
        id: 'video-2',
        position: { x: 760, y: 120 },
        data: { ...source.data, label: 'Downstream video' },
      },
    ],
    edges: [
      ...workflow.edges,
      {
        id: 'edge-prompt-video-2',
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'video-2',
        targetHandle: 'prompt',
        order: 0,
      },
      {
        id: 'edge-generated-video-1-video-2',
        sourceNodeId: 'video-1',
        sourceHandle: 'video',
        targetNodeId: 'video-2',
        targetHandle: 'referenceVideos',
        order: 0,
        binding:
          selectedRunId === undefined
            ? { mode: 'follow_active' as const, sourceNodeId: 'video-1' }
            : {
                mode: 'pinned' as const,
                sourceNodeId: 'video-1',
                runId: selectedRunId,
                artifactId: `video:${selectedRunId}`,
              },
      },
    ],
  }
}

const withStableVideoReferenceToDownstream = (
  workflow: WorkflowDocument,
  asset: AssetItem,
  resolvedUrl: string,
  order: number,
): WorkflowDocument => ({
  ...workflow,
  nodes: [
    ...workflow.nodes,
    {
      id: `video-${asset.id}`,
      type: 'video_asset',
      position: { x: 360, y: 460 },
      data: {
        assetId: asset.id,
        assetUrl: asset.assetUrl,
        publicUrl: resolvedUrl,
        previewUrl: resolvedUrl,
        name: asset.name,
        status: asset.status,
        namespace: 'hoodmagic',
      },
    },
  ],
  edges: [
    ...workflow.edges,
    {
      id: `edge-${asset.id}-video-2`,
      sourceNodeId: `video-${asset.id}`,
      sourceHandle: 'video',
      targetNodeId: 'video-2',
      targetHandle: 'referenceVideos',
      order,
    },
  ],
})

const imageUrls = (request: WorkflowNodeRun['request']): string[] =>
  request.content.filter((item) => item.type === 'image_url').map((item) => item.image_url.url)

const referenceUrls = (request: WorkflowNodeRun['request']): string[] =>
  request.content.flatMap((item) => {
    if (item.type === 'image_url' && item.role === 'reference_image') {
      return [item.image_url.url]
    }
    if (item.type === 'video_url' && item.role === 'reference_video') {
      return [item.video_url.url]
    }
    if (item.type === 'audio_url' && item.role === 'reference_audio') {
      return [item.audio_url.url]
    }
    return []
  })

const createSucceededRunFromWorkflow = (workflow: WorkflowDocument, id: string): WorkflowNodeRun => {
  const compiled = compileWorkflowVideoRequest(workflow, 'video-1', {
    conversationId: '',
    providerProfileFingerprint: 'provider-profile',
  })
  return {
    id,
    commandId: `command-${id}`,
    workflowId: workflow.id,
    nodeId: 'video-1',
    status: 'succeeded',
    inputSnapshot: compiled.snapshot,
    inputFingerprint: compiled.inputFingerprint,
    request: compiled.request,
    createdAt: '2026-07-12T10:00:00.000Z',
    updatedAt: '2026-07-12T10:00:01.000Z',
    completedAt: '2026-07-12T10:00:01.000Z',
  }
}

const createGeneratedUpstreamRun = (
  workflow: WorkflowDocument,
  id: string,
  videoUrl: string,
  createdAt = '2026-07-12T10:00:00.000Z',
  outputOverrides: Partial<WorkflowRunOutput> = {},
): WorkflowNodeRun => ({
  ...createSucceededRunFromWorkflow(workflow, id),
  createdAt,
  updatedAt: createdAt,
  completedAt: createdAt,
  output: {
    availability: 'available',
    videoUrl,
    createdAt,
    ...outputOverrides,
  },
})

const createGeneratedDownstreamSourceRun = (
  workflow: WorkflowDocument,
  id: string,
  upstream: WorkflowNodeRun,
): WorkflowNodeRun => {
  const upstreamUrl = upstream.output?.videoUrl
  if (!upstreamUrl) {
    throw new Error('Generated downstream source requires an upstream remote URL.')
  }
  const compiled = compileWorkflowVideoRequest(workflow, 'video-2', {
    conversationId: '',
    providerProfileFingerprint: 'provider-profile',
    generatedVideoReferences: new Map([
      [
        upstream.nodeId,
        {
          sourceNodeId: upstream.nodeId,
          workflowId: workflow.id,
          runId: upstream.id,
          contentIdentity: `workflow-run:${workflow.id}:${upstream.id}`,
          resolvedUrl: upstreamUrl,
        },
      ],
    ]),
  })
  return {
    id,
    commandId: `command-${id}`,
    workflowId: workflow.id,
    nodeId: 'video-2',
    status: 'succeeded',
    inputSnapshot: compiled.snapshot,
    inputFingerprint: compiled.inputFingerprint,
    request: compiled.request,
    output: {
      availability: 'available',
      videoUrl: `https://cdn.example.com/${id}.mp4`,
      createdAt: '2026-07-12T10:02:00.000Z',
    },
    createdAt: '2026-07-12T10:02:00.000Z',
    updatedAt: '2026-07-12T10:02:00.000Z',
    completedAt: '2026-07-12T10:02:00.000Z',
  }
}

const createSubmittingRun = (workflow: WorkflowDocument, id: string, commandId: string): WorkflowNodeRun => ({
  id,
  commandId,
  workflowId: workflow.id,
  nodeId: 'video-1',
  status: 'submitting',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'First prompt',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: 'provider-v1',
    model: 'doubao-seedance-2-0-260128',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
  inputFingerprint: `fingerprint-${id}`,
  request: {
    provider: 'hoodmagic',
    model: 'doubao-seedance-2-0-260128',
    prompt: 'First prompt',
    mode: 'text_only',
    content: [{ type: 'text', text: 'First prompt' }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  createdAt: '2026-07-12T10:00:00.000Z',
  updatedAt: '2026-07-12T10:00:01.000Z',
})

const createDeferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

type RunnerFixture = {
  workflow: WorkflowDocument
  repository: WorkflowRepository
  dataStore: VideoToolDataStore
  eventBus: TaskEventBus
  coordinator: WorkflowTaskCoordinator
  createTaskMock: ReturnType<typeof vi.fn<WorkflowTaskCoordinator['createTask']>>
  cancelTaskMock: ReturnType<typeof vi.fn<WorkflowTaskCoordinator['cancelTask']>>
  getAssetMock: ReturnType<typeof vi.fn<(config: AssetProviderConfig, assetId: string) => Promise<AssetItem>>>
  probeMock: ReturnType<typeof vi.fn<RemoteVideoReferenceProbe>>
  createRunner: (
    runIds?: string[],
    imageArtifactReferenceResolver?: ImageArtifactResolver,
    runnerOptions?: Partial<ConstructorParameters<typeof WorkflowRunner>[0]>,
  ) => VideoWorkflowRunner
}

const createFixture = async (
  taskFactory: WorkflowTaskCoordinator['createTask'] = async () => createTask('task-1', 'queued'),
): Promise<RunnerFixture> => {
  const dataDirectory = await createTemporaryDirectory()
  const repository = new WorkflowRepository({
    dataDirectory,
    now: () => '2026-07-12T09:00:00.000Z',
  })
  const initial = await repository.getPrimaryWorkflow('project-runner')
  const configuredInitial = withExplicitTestVideoConfig(initial)
  const workflow = await repository.saveWorkflow({
    workflow: withPrompt(configuredInitial, 'First prompt'),
    expectedRevision: initial.revision,
  })
  const dataStore = new VideoToolDataStore(join(dataDirectory, 'data.json'))
  await dataStore.transact((data) => ({
    ...data,
    settings: {
      ...data.settings,
      defaultVideoModelId: TEST_VIDEO_MODEL_ID,
    },
    mediaProviderProfiles: [createTestVideoProfile()],
  }))
  const eventBus = new TaskEventBus()
  const createTaskMock = vi.fn<WorkflowTaskCoordinator['createTask']>(taskFactory)
  const cancelTaskMock = vi.fn<WorkflowTaskCoordinator['cancelTask']>(async () =>
    createTask('task-1', 'cancelled', { completedAt: '2026-07-12T10:00:02.000Z' }),
  )
  const getAssetMock = vi.fn(
    async (_config: AssetProviderConfig, assetId: string): Promise<AssetItem> => ({
      id: assetId,
      name: `Asset ${assetId}`,
      assetUrl: `asset://${assetId}`,
      url: `https://fresh.example.com/${assetId}.png`,
      assetType: 'Image',
      status: 'Active',
    }),
  )
  const probeMock = vi.fn<RemoteVideoReferenceProbe>(async () => undefined)
  const coordinator: WorkflowTaskCoordinator = {
    createTask: createTaskMock,
    cancelTask: cancelTaskMock,
  }
  const createRunner = (
    runIds = ['run-1', 'run-2', 'run-3'],
    imageArtifactReferenceResolver?: ImageArtifactResolver,
    runnerOptions: Partial<ConstructorParameters<typeof WorkflowRunner>[0]> = {},
  ): VideoWorkflowRunner => {
    let runIndex = 0
    let timeIndex = 0
    return new WorkflowRunner({
      repository,
      dataStore,
      coordinator,
      taskEventBus: eventBus,
      getLocalAsset: id => getAssetMock({baseUrl: '', apiKey: ''}, id),
      resolveLegacyVideoConfig: async () => resolveTestVideoProviderConfig(dataStore),
      remoteVideoReferenceProbe: probeMock,
      imageArtifactReferenceResolver,
      createRunId: () => runIds[runIndex++] ?? `run-${runIndex}`,
      now: () => `2026-07-12T10:00:0${timeIndex++}.000Z`,
      // Legacy execution exists only to seed compatibility projections in this
      // isolated fixture. Main composition always supplies the frozen policy.
      legacyImageWritesEnabled: true,
      legacyVideoWritesEnabled: true,
      ...runnerOptions,
    } as ConstructorParameters<typeof WorkflowRunner>[0] & {
      getAsset: (config: AssetProviderConfig, assetId: string) => Promise<AssetItem>
      remoteVideoReferenceProbe: RemoteVideoReferenceProbe
    }) as VideoWorkflowRunner
  }

  return {
    workflow,
    repository,
    dataStore,
    eventBus,
    coordinator,
    createTaskMock,
    cancelTaskMock,
    getAssetMock,
    probeMock,
    createRunner,
  }
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('WorkflowRunner', () => {
  test('keeps legacy video mutations fail-closed outside an explicit migration test harness', async () => {
    const fixture = await createFixture(async (_request, origin) => createTask('task-v2-gate', 'queued', { origin }))
    const migrationHarnessRunner = fixture.createRunner(['legacy-video-source'])
    const source = await migrationHarnessRunner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'legacy-video-source-command',
    })
    await migrationHarnessRunner.dispose()
    const sourceBefore = await fixture.repository.getRun(fixture.workflow.id, source.id)
    const recoveryRun = createSubmittingRun(fixture.workflow, 'legacy-video-recovery', 'legacy-video-recovery-command')
    await fixture.repository.saveRun(recoveryRun)
    const recoveryBefore = await fixture.repository.getRun(fixture.workflow.id, recoveryRun.id)
    fixture.createTaskMock.mockClear()
    fixture.cancelTaskMock.mockClear()
    const subscribe = vi.spyOn(fixture.eventBus, 'subscribe')
    const commandLookup = vi.spyOn(fixture.repository, 'findCommandDeliveryById')
    const guarded = fixture.createRunner(['legacy-video-must-not-exist'], undefined, {
      legacyVideoWritesEnabled: false,
    })
    const taskUpdate = createTask(source.taskId ?? 'task-v2-gate', 'failed', {
      error: { code: 'provider_failed', message: 'The provider rejected the request.' },
      completedAt: '2026-07-12T10:00:05.000Z',
    })

    try {
      expect(subscribe).not.toHaveBeenCalled()
      await expect(
        guarded.runNode({
          workflowId: fixture.workflow.id,
          nodeId: 'video-1',
          expectedRevision: fixture.workflow.revision,
          commandId: 'legacy-video-blocked-command',
        }),
      ).rejects.toThrow('Legacy video workflow execution is read-only while video generation V2 is enabled.')
      await expect(
        guarded.retryRun({
          workflowId: fixture.workflow.id,
          runId: source.id,
          expectedRevision: fixture.workflow.revision,
          commandId: 'legacy-video-blocked-retry',
        }),
      ).rejects.toThrow('Legacy video workflow retry is read-only while video generation V2 is enabled.')
      await expect(guarded.cancelRun({ workflowId: fixture.workflow.id, runId: source.id })).rejects.toThrow(
        'Legacy video workflow cancellation is read-only while video generation V2 is enabled.',
      )
      await expect(guarded.reconcileTask(taskUpdate)).resolves.toBeUndefined()
      fixture.eventBus.emit({ type: 'updated', task: taskUpdate })
      await Promise.resolve()
      await expect(guarded.recoverPersistedRuns()).resolves.toEqual([])

      expect(fixture.createTaskMock).not.toHaveBeenCalled()
      expect(fixture.cancelTaskMock).not.toHaveBeenCalled()
      expect(commandLookup).not.toHaveBeenCalled()
      await expect(fixture.repository.getRun(fixture.workflow.id, source.id)).resolves.toEqual(sourceBefore)
      await expect(fixture.repository.getRun(fixture.workflow.id, recoveryRun.id)).resolves.toEqual(recoveryBefore)

      await fixture.repository.updateRun(fixture.workflow.id, recoveryRun.id, (current) => ({
        ...current,
        status: 'interrupted',
        error: { code: 'test_cleanup', message: 'Clear the isolated recovery fixture before test-harness execution.' },
        updatedAt: '2026-07-12T10:00:06.000Z',
        completedAt: '2026-07-12T10:00:06.000Z',
      }))
      await fixture.repository.updateRun(fixture.workflow.id, source.id, (current) => ({
        ...current,
        status: 'interrupted',
        error: { code: 'test_cleanup', message: 'Clear the isolated source fixture before test-harness execution.' },
        updatedAt: '2026-07-12T10:00:06.000Z',
        completedAt: '2026-07-12T10:00:06.000Z',
      }))

      const migrationHarness = fixture.createRunner(['legacy-video-harness'], undefined, {
        legacyVideoWritesEnabled: true,
      })
      try {
        await expect(
          migrationHarness.runNode({
            workflowId: fixture.workflow.id,
            nodeId: 'video-1',
            expectedRevision: fixture.workflow.revision,
            commandId: 'legacy-video-harness-command',
          }),
        ).resolves.toMatchObject({
          id: 'legacy-video-harness',
          mediaKind: 'video',
          status: 'queued',
        })
      } finally {
        await migrationHarness.dispose()
      }
      expect(fixture.createTaskMock).toHaveBeenCalledOnce()
    } finally {
      subscribe.mockRestore()
      await guarded.dispose()
    }
  })

  const setupGeneratedImageReference = async (fixture: RunnerFixture, kind: 'image_generation' | 'image_result') => {
    const hash = 'c'.repeat(64)
    const source = {
      kind: 'image_node_run' as const,
      workflowId: fixture.workflow.id,
      runId: 'image-run-1',
      outputId: 'image-output-1',
      artifactId: 'image-artifact-1',
    }
    const snapshot = {
      id: source.artifactId,
      taskId: 'image-task-1',
      outputId: source.outputId,
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/image-artifact-1' as const,
      mimeType: 'image/png' as const,
      sizeBytes: 3,
      source: 'provider_base64' as const,
      contentHash: hash,
      contentIdentity: 'image-content-1',
      promotions: [],
      createdAt: '2026-07-12T09:30:00.000Z',
    }
    const imageNode = {
      id: 'image-generation-1',
      type: 'image_generation' as const,
      position: { x: 0, y: 300 },
      data: {
        label: 'Generated image',
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high' as const,
        outputFormat: 'png' as const,
        count: 1,
        selectedRunId: source.runId,
        selectedOutputId: source.outputId,
      },
    }
    const resultNode = {
      id: 'image-result-1',
      type: 'image_result' as const,
      position: { x: 200, y: 300 },
      data: { name: 'Generated result', source, snapshot },
    }
    const referenceNode = kind === 'image_generation' ? imageNode : resultNode
    const workflow = await fixture.repository.saveWorkflow({
      workflow: {
        ...fixture.workflow,
        nodes: [...fixture.workflow.nodes, imageNode, ...(kind === 'image_result' ? [resultNode] : [])],
        edges: [
          ...fixture.workflow.edges,
          {
            id: 'edge-generated-image-video',
            sourceNodeId: referenceNode.id,
            sourceHandle: 'image',
            targetNodeId: 'video-1',
            targetHandle: 'referenceImages',
            order: 0,
          },
        ],
      },
      expectedRevision: fixture.workflow.revision,
    })
    const imageRun = {
      mediaKind: 'image',
      id: source.runId,
      commandId: 'image-command-1',
      workflowId: workflow.id,
      nodeId: imageNode.id,
      status: 'succeeded',
      taskId: snapshot.taskId,
      inputSnapshot: {
        promptNodeId: 'prompt-1',
        prompt: 'image',
        references: [],
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
      inputFingerprint: 'image-fingerprint',
      output: { artifacts: [{ source, outputIndex: 0, contentHash: hash, snapshot }], createdAt: snapshot.createdAt },
      createdAt: snapshot.createdAt,
      updatedAt: snapshot.createdAt,
      completedAt: snapshot.createdAt,
    } as const satisfies WorkflowImageNodeRun
    await fixture.repository.saveRun(imageRun)
    const selectedWorkflow = await fixture.repository.selectRun({
      workflowId: workflow.id,
      nodeId: imageNode.id,
      runId: imageRun.id,
      outputId: source.outputId,
      expectedRevision: workflow.revision,
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      imageArtifacts: [...data.imageArtifacts, { ...snapshot, filePath: 'C:/controlled/image-artifact-1.png' }],
    }))
    return { workflow: selectedWorkflow, source, hash }
  }

  test('promotes generated audio by exact identity before submission', async () => {
    const fixture = await createFixture()
    const visualUrl = 'https://fresh.example.com/generated-audio-visual.png'
    const visual = activeAsset('generated-audio-visual', visualUrl)
    const generatorNodeId = 'deleted-audio-generator'
    const audioArtifactId = 'generation-audio-artifact-1'
    const audioRun: GenerationRun = {
      id: 'generation-audio-run-1',
      commandId: 'generation-audio-command-1',
      commandFingerprint: 'generation-audio-fingerprint-1',
      workflowId: fixture.workflow.id,
      nodeId: generatorNodeId,
      mediaKind: 'audio',
      status: 'succeeded',
      revision: 4,
      submissionSequence: 1,
      inputSnapshot: { text: 'Narrate the scene.' },
      configurationSnapshot: { model: 'tts-1' },
      submittedBy: 'user',
      expectedNodeRevision: fixture.workflow.revision,
      artifactIds: [audioArtifactId],
      acceptedAt: '2026-07-12T09:50:00.000Z',
      updatedAt: '2026-07-12T09:50:01.000Z',
      completedAt: '2026-07-12T09:50:01.000Z',
    }
    const audioArtifact: GenerationArtifact = {
      id: audioArtifactId,
      runId: audioRun.id,
      workflowId: audioRun.workflowId,
      nodeId: audioRun.nodeId,
      mediaKind: 'audio',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: {
        kind: 'controlled_local',
        url: `hoodmagic-media://artifact/${audioRun.artifactIds[0]}`,
      },
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      metadata: { mimeType: 'audio/mpeg' },
      createdAt: '2026-07-12T09:50:01.000Z',
    }
    const audioResult = {
      id: 'generated-audio-result-1',
      type: 'audio_result' as const,
      position: { x: -80, y: 520 },
      data: {
        name: 'Pinned narration',
        binding: {
          mode: 'pinned' as const,
          sourceNodeId: generatorNodeId,
          runId: audioRun.id,
          artifactId: audioArtifact.id,
        },
      },
    }
    const withVisual = withReferenceImage(await fixture.repository.getWorkflow(fixture.workflow.id), visual, visualUrl)
    const saved = await fixture.repository.saveWorkflow({
      workflow: {
        ...withVisual,
        nodes: [...withVisual.nodes, audioResult],
        edges: [
          ...withVisual.edges,
          {
            id: 'edge-generated-audio-result',
            sourceNodeId: audioResult.id,
            sourceHandle: 'audio',
            targetNodeId: 'video-1',
            targetHandle: 'referenceAudios',
            order: 0,
          },
        ],
      },
      expectedRevision: fixture.workflow.revision,
    })
    const generationAudioQueries = {
      getRun: vi.fn(async (runId: string) => (runId === audioRun.id ? audioRun : undefined)),
      getArtifacts: vi.fn(async (runId: string) => (runId === audioRun.id ? [audioArtifact] : [])),
      getSelection: vi.fn(async () => undefined),
    }
    const generationArtifactTransport = {
      resolveLegacyVideoSource: vi.fn(),
      promote: vi.fn(async () => 'asset://promoted-audio-1'),
    }
    const runner = fixture.createRunner(['run-generated-audio-result'], undefined, {
      generationAudioQueries,
      generationArtifactTransport,
    })

    await expect(
      runner.runNode({
        workflowId: saved.id,
        nodeId: 'video-1',
        expectedRevision: saved.revision,
        commandId: 'command-generated-audio-result',
      }),
    ).resolves.toMatchObject({ status: 'queued' })

    expect(fixture.getAssetMock.mock.calls.map((call) => call[1])).not.toContain(undefined)
    expect(fixture.probeMock).not.toHaveBeenCalled()
    const submittedRequest = fixture.createTaskMock.mock.calls[0]?.[0]
    if (!submittedRequest) throw new Error('Expected the promoted audio request to be submitted.')
    expect(referenceUrls(submittedRequest)).toContain('asset://promoted-audio-1')
    expect(generationAudioQueries.getRun).toHaveBeenCalledWith(audioRun.id)
    expect(generationAudioQueries.getArtifacts).toHaveBeenCalledWith(audioRun.id)
    expect(generationAudioQueries.getSelection).not.toHaveBeenCalled()
    expect(generationArtifactTransport.promote).toHaveBeenCalledWith({
      source: {
        workflowId: audioArtifact.workflowId,
        runId: audioArtifact.runId,
        nodeId: audioArtifact.nodeId,
        artifactId: audioArtifact.id,
        mediaKind: 'audio',
        contentIdentity: audioArtifact.contentIdentity,
      },
      target: 'public_url',
      name: `Generated audio ${audioArtifact.id}`,
    })
  })

  test('persists a transport-free preparing run before promoting a generated image and submits only the ephemeral URL', async () => {
    const fixture = await createFixture()
    const { workflow, source, hash } = await setupGeneratedImageReference(fixture, 'image_generation')
    const deferred = createDeferred<{ source: typeof source; contentHash: string; resolvedUrl: string }>()
    const resolver = { resolveImageArtifactReference: vi.fn(() => deferred.promise) }
    const runner = fixture.createRunner(['run-generated-image'], resolver)
    const pending = runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-1',
      expectedRevision: workflow.revision,
      commandId: 'command-generated-image',
    })
    await vi.waitFor(() => expect(resolver.resolveImageArtifactReference).toHaveBeenCalledTimes(1))
    const preparing = await fixture.repository.getRun(workflow.id, 'run-generated-image')
    expect(preparing.status).toBe('preparing')
    expect(JSON.stringify(preparing)).not.toContain('promoted.example.com')
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    deferred.resolve({ source, contentHash: hash, resolvedUrl: 'https://promoted.example.com/image.png' })
    await pending
    expect(imageUrls(fixture.createTaskMock.mock.calls[0]![0])).toEqual(['https://promoted.example.com/image.png'])
    expect(JSON.stringify(await fixture.repository.getRun(workflow.id, 'run-generated-image'))).not.toContain(
      'promoted.example.com',
    )
  })

  test.each(['image_generation', 'image_result'] as const)(
    'resolves a V2 %s reference once and keeps the submitted video snapshot immutable',
    async (referenceKind) => {
      const fixture = await createFixture()
      const sourceNodeId = 'image-v2-source'
      const referenceNodeId = referenceKind === 'image_result' ? 'image-v2-result' : sourceNodeId
      const hash = 'e'.repeat(64)
      const source = {
        kind: 'image_node_run' as const,
        workflowId: fixture.workflow.id,
        runId: 'image-v2-run-1',
        outputId: 'image-v2-output-1',
        artifactId: 'image-v2-artifact-1',
      }
      const workflow = await fixture.repository.saveWorkflow({
        workflow: {
          ...fixture.workflow,
          nodes: [
            ...fixture.workflow.nodes,
            {
              id: sourceNodeId,
              type: 'image_generation',
              position: { x: 0, y: 320 },
              data: {
                label: 'V2 image',
                providerProfileId: 'profile-1',
                modelConfigId: 'model-1',
                size: '1024x1024',
                quality: 'high',
                outputFormat: 'png',
                count: 1,
              },
            },
            ...(referenceKind === 'image_result'
              ? [
                  {
                    id: referenceNodeId,
                    type: 'image_result' as const,
                    position: { x: 260, y: 320 },
                    data: {
                      name: 'Pinned V2 image',
                      binding: {
                        mode: 'pinned' as const,
                        sourceNodeId,
                        runId: source.runId,
                        artifactId: source.artifactId,
                      },
                    },
                  },
                ]
              : []),
          ],
          edges: [
            ...fixture.workflow.edges,
            {
              id: 'edge-v2-image-video',
              sourceNodeId: referenceNodeId,
              sourceHandle: 'image',
              targetNodeId: 'video-1',
              targetHandle: 'referenceImages',
              order: 0,
              binding:
                referenceKind === 'image_result'
                  ? {
                      mode: 'pinned' as const,
                      sourceNodeId: referenceNodeId,
                      runId: source.runId,
                      artifactId: source.artifactId,
                    }
                  : { mode: 'follow_active' as const, sourceNodeId },
            },
          ],
        },
        expectedRevision: fixture.workflow.revision,
      })
      const generationRun = {
        id: source.runId,
        commandId: 'command-image-v2',
        commandFingerprint: 'fingerprint-image-v2',
        workflowId: workflow.id,
        nodeId: sourceNodeId,
        mediaKind: 'image' as const,
        status: 'succeeded' as const,
        revision: 4,
        submissionSequence: 1,
        inputSnapshot: {},
        configurationSnapshot: {},
        submittedBy: 'user' as const,
        expectedNodeRevision: 1,
        artifactIds: [source.artifactId],
        acceptedAt: '2026-07-12T09:00:00.000Z',
        updatedAt: '2026-07-12T09:01:00.000Z',
        completedAt: '2026-07-12T09:01:00.000Z',
      }
      const generationArtifact = {
        id: source.artifactId,
        runId: source.runId,
        workflowId: workflow.id,
        nodeId: sourceNodeId,
        mediaKind: 'image' as const,
        role: 'primary',
        outputIndex: 0,
        isPrimary: true,
        availability: 'available' as const,
        locator: { kind: 'controlled_local' as const, url: `hoodmagic-image://artifact/${source.artifactId}` },
        contentIdentity: `sha256:${hash}`,
        metadata: {
          outputId: source.outputId,
          contentHash: hash,
          legacyArtifactId: source.artifactId,
          legacyTaskId: 'image-v2-task-1',
        },
        createdAt: '2026-07-12T09:01:00.000Z',
        legacyProjection: true,
      }
      await fixture.dataStore.transact((data) => ({
        ...data,
        imageArtifacts: [
          ...data.imageArtifacts,
          {
            id: source.artifactId,
            taskId: 'image-v2-task-1',
            outputId: source.outputId,
            outputIndex: 0,
            filePath: 'C:/controlled/image-v2-artifact-1.png',
            fileUrl: `hoodmagic-image://artifact/${source.artifactId}`,
            mimeType: 'image/png',
            sizeBytes: 3,
            source: 'provider_base64',
            contentHash: hash,
            contentIdentity: generationArtifact.contentIdentity,
            promotions: [],
            createdAt: generationArtifact.createdAt,
          },
        ],
      }))
      let active = { runId: source.runId, artifactId: source.artifactId }
      const generationImageQueries = {
        getRun: vi.fn(async (runId: string) => (runId === generationRun.id ? generationRun : undefined)),
        getArtifacts: vi.fn(async (runId: string) => (runId === generationRun.id ? [generationArtifact] : [])),
        getSelection: vi.fn(async () => ({
          id: 'selection-v2',
          workflowId: workflow.id,
          nodeId: sourceNodeId,
          policy: 'auto_latest_success' as const,
          availability: 'available' as const,
          ...active,
          submissionSequence: 1,
          acceptedAt: generationRun.acceptedAt,
          revision: 1,
          hasNewerVersion: false,
          updatedAt: generationRun.updatedAt,
        })),
      }
      const deferred = createDeferred<string>()
      const resolver = {
        resolveImageArtifactReference: vi.fn(async () => {
          throw new Error('V2 artifacts must use the generation transport.')
        }),
      }
      const generationArtifactTransport = {
        resolveLegacyVideoSource: vi.fn(),
        promote: vi.fn(() => deferred.promise),
      }
      const runner = fixture.createRunner([`run-video-from-v2-${referenceKind}`], resolver, {
        generationImageQueries,
        generationArtifactTransport,
      })
      const pending = runner.runNode({
        workflowId: workflow.id,
        nodeId: 'video-1',
        expectedRevision: workflow.revision,
        commandId: `command-video-from-v2-${referenceKind}`,
      })
      await vi.waitFor(() => expect(generationArtifactTransport.promote).toHaveBeenCalledTimes(1))
      active = { runId: 'image-v2-run-2', artifactId: 'image-v2-artifact-2' }
      deferred.resolve('https://promoted.example.test/v2-image.png')
      const submitted = await pending

      expect(submitted.inputSnapshot.references).toContainEqual(expect.objectContaining({ source, contentHash: hash }))
      const submittedRequest = fixture.createTaskMock.mock.calls[0]?.[0]
      if (!submittedRequest) throw new Error('Expected the immutable V2 video request to be submitted.')
      expect(imageUrls(submittedRequest)).toEqual(['https://promoted.example.test/v2-image.png'])
      expect(generationImageQueries.getSelection).toHaveBeenCalledTimes(referenceKind === 'image_generation' ? 1 : 0)
      expect(resolver.resolveImageArtifactReference).not.toHaveBeenCalled()
      expect(generationArtifactTransport.promote).toHaveBeenCalledWith({
        source: {
          workflowId: generationArtifact.workflowId,
          runId: generationArtifact.runId,
          nodeId: generationArtifact.nodeId,
          artifactId: generationArtifact.id,
          mediaKind: 'image',
          contentIdentity: generationArtifact.contentIdentity,
        },
        target: 'public_url',
        name: `Generated image ${generationArtifact.id}`,
      })
    },
  )

  test('marks the active image selection missing when its materialized artifact is lost', async () => {
    const fixture = await createFixture()
    const { workflow, source } = await setupGeneratedImageReference(fixture, 'image_generation')
    await fixture.dataStore.transact((data) => ({
      ...data,
      imageArtifacts: data.imageArtifacts.filter((artifact) => artifact.id !== source.artifactId),
    }))
    const runner = fixture.createRunner(['run-missing-image-artifact'], {
      resolveImageArtifactReference: vi.fn(async () => {
        throw new Error('resolver must not receive a missing artifact')
      }),
    })

    await expect(
      runner.runNode({
        workflowId: workflow.id,
        nodeId: 'video-1',
        expectedRevision: workflow.revision,
        commandId: 'command-missing-image-artifact',
      }),
    ).resolves.toMatchObject({ status: 'failed', error: { code: 'workflow_reference_preparation_failed' } })

    const reloaded = await fixture.repository.getWorkflow(workflow.id)
    const sourceNode = reloaded.nodes.find((node) => node.id === 'image-generation-1')
    const downstream = reloaded.nodes.find((node) => node.id === 'video-1')
    expect(sourceNode?.type === 'image_generation' ? sourceNode.data.selection : undefined).toMatchObject({
      runId: source.runId,
      artifactId: source.artifactId,
      availability: 'missing',
    })
    expect(downstream?.type === 'video_generation' ? downstream.data.stale : undefined).toBe(true)
  })

  test('promotes an image_result through its exact upstream image generation run', async () => {
    const fixture = await createFixture()
    const { workflow, source, hash } = await setupGeneratedImageReference(fixture, 'image_result')
    const resolver = {
      resolveImageArtifactReference: vi.fn(async () => ({
        source,
        contentHash: hash,
        resolvedUrl: 'https://promoted.example.com/result.png',
      })),
    }
    const runner = fixture.createRunner(['run-image-result'], resolver)
    await runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-1',
      expectedRevision: workflow.revision,
      commandId: 'command-image-result',
    })
    expect(imageUrls(fixture.createTaskMock.mock.calls[0]![0])).toEqual(['https://promoted.example.com/result.png'])
  })

  test('fails a prepared run when final generated-image request reconstruction rejects the transport', async () => {
    const fixture = await createFixture()
    const { workflow, source } = await setupGeneratedImageReference(fixture, 'image_generation')
    const resolver = {
      resolveImageArtifactReference: vi.fn(async () => ({
        source,
        contentHash: 'd'.repeat(64),
        resolvedUrl: 'https://promoted.example.com/wrong.png',
      })),
    }
    const runner = fixture.createRunner(['run-final-build-failure'], resolver)
    await expect(
      runner.runNode({
        workflowId: workflow.id,
        nodeId: 'video-1',
        expectedRevision: workflow.revision,
        commandId: 'command-final-build-failure',
      }),
    ).resolves.toMatchObject({ status: 'failed', error: { code: 'workflow_reference_preparation_failed' } })
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
  })

  test('keeps a pinned edge on its immutable video run after the source active selection changes', async () => {
    const fixture = await createFixture()
    const graph = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, 'run-upstream-explicit'),
      expectedRevision: fixture.workflow.revision,
    })
    const selectedUrl = 'https://cdn.example.com/upstream-explicit.mp4'
    await fixture.repository.saveRun(createGeneratedUpstreamRun(graph, 'run-upstream-explicit', selectedUrl))
    await fixture.repository.saveRun(
      createGeneratedUpstreamRun(
        graph,
        'run-upstream-newer',
        'https://cdn.example.com/upstream-newer.mp4',
        '2026-07-12T10:01:00.000Z',
      ),
    )
    const workflow = await fixture.repository.selectRun({
      workflowId: graph.id,
      nodeId: 'video-1',
      runId: 'run-upstream-newer',
      expectedRevision: graph.revision,
    })
    const runner = fixture.createRunner(['run-downstream-explicit'])

    const run = await runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-2',
      expectedRevision: workflow.revision,
      commandId: 'command-downstream-explicit',
    })

    expect(run.inputSnapshot.references).toEqual([
      {
        nodeId: 'video-1',
        source: {
          kind: 'node_run',
          workflowId: workflow.id,
          runId: 'run-upstream-explicit',
        },
        contentIdentity: `workflow-run:${workflow.id}:run-upstream-explicit`,
        resolvedUrl: selectedUrl,
        order: 0,
        mediaType: 'Video',
        role: 'reference_video',
      },
    ])
    expect(referenceUrls(run.request)).toEqual([selectedUrl])
    expect(referenceUrls(fixture.createTaskMock.mock.calls[0]![0])).toEqual([selectedUrl])
    expect(fixture.probeMock).toHaveBeenCalledExactlyOnceWith(selectedUrl)
  })

  test('promotes an exact legacy generated video to a public URL and probes it', async () => {
    const fixture = await createFixture()
    const upstreamRunId = 'run-upstream-provider-asset'
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, upstreamRunId),
      expectedRevision: fixture.workflow.revision,
    })
    await fixture.repository.saveRun(
      createGeneratedUpstreamRun(workflow, upstreamRunId, 'https://expired.example.com/upstream-provider-asset.mp4'),
    )
    const source = {
      workflowId: workflow.id,
      runId: upstreamRunId,
      nodeId: 'video-1',
      artifactId: 'legacy-video-artifact-provider-asset',
      mediaKind: 'video' as const,
      contentIdentity: `sha256:${'b'.repeat(64)}`,
    }
    const generationArtifactTransport = {
      resolveLegacyVideoSource: vi.fn(async () => source),
      promote: vi.fn(async () => 'https://promoted.example.test/legacy-video.mp4'),
    }
    const runner = fixture.createRunner(['run-downstream-provider-asset'], undefined, {
      generationArtifactTransport,
    })

    const run = await runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-2',
      expectedRevision: workflow.revision,
      commandId: 'command-downstream-provider-asset',
    })

    expect(generationArtifactTransport.resolveLegacyVideoSource).toHaveBeenCalledExactlyOnceWith({
      workflowId: workflow.id,
      runId: upstreamRunId,
      nodeId: 'video-1',
    })
    expect(generationArtifactTransport.promote).toHaveBeenCalledExactlyOnceWith({
      source,
      target: 'public_url',
      name: `Generated video ${source.artifactId}`,
    })
    expect(referenceUrls(run.request)).toEqual(['https://promoted.example.test/legacy-video.mp4'])
    const submittedRequest = fixture.createTaskMock.mock.calls[0]?.[0]
    if (!submittedRequest) throw new Error('Expected the promoted provider-asset video request to be submitted.')
    expect(referenceUrls(submittedRequest)).toEqual(['https://promoted.example.test/legacy-video.mp4'])
    expect(fixture.probeMock).toHaveBeenCalledWith('https://promoted.example.test/legacy-video.mp4')
  })

  test('promotes a legacy generated video to a stable public URL for Volcengine', async () => {
    const fixture = await createFixture()
    const volcengineDefaults = createDefaultLegacyVideoToolSettings().providers.volcengine
    const volcengineModel =
      volcengineDefaults.models.find((model) => model.id === volcengineDefaults.defaultModel) ??
      volcengineDefaults.models[0]
    if (!volcengineModel) throw new Error('Workflow test Volcengine model fixture is missing.')
    const volcengineConfig: VideoProviderConfig = {
      ...volcengineDefaults,
      baseUrl: 'https://volcengine.example.com',
      apiKey: 'volcengine-test-key',
    }
    const resolvedConfig = {
      providerProfileId: 'volcengine-provider-profile',
      providerBaseUrl: volcengineConfig.baseUrl,
      protocol: 'volcengine-seedance' as const,
      upstreamModel: volcengineModel.id,
      legacyProvider: 'volcengine' as const,
      config: volcengineConfig,
    }
    const upstreamRunId = 'run-upstream-public-url'
    const graph = withGeneratedVideoReference(fixture.workflow, upstreamRunId)
    const workflow = await fixture.repository.saveWorkflow({
      workflow: {
        ...graph,
        nodes: graph.nodes.map((node) =>
          node.id === 'video-2' && node.type === 'video_generation'
            ? {
                ...node,
                data: {
                  ...node.data,
                  provider: 'volcengine' as const,
                  model: volcengineModel.id,
                  modelConfigId: 'volcengine-catalog-model',
                },
              }
            : node,
        ),
      },
      expectedRevision: fixture.workflow.revision,
    })
    await fixture.repository.saveRun(
      createGeneratedUpstreamRun(workflow, upstreamRunId, 'https://expired.example.com/upstream-public-url.mp4'),
    )
    const source = {
      workflowId: workflow.id,
      runId: upstreamRunId,
      nodeId: 'video-1',
      artifactId: 'legacy-video-artifact-public-url',
      mediaKind: 'video' as const,
      contentIdentity: `sha256:${'c'.repeat(64)}`,
    }
    const publicUrl = 'https://stable.example.com/promoted-legacy-video.mp4'
    const generationArtifactTransport = {
      resolveLegacyVideoSource: vi.fn(async () => source),
      promote: vi.fn(async () => publicUrl),
    }
    const runner = fixture.createRunner(['run-downstream-public-url'], undefined, {
      generationArtifactTransport,
      resolveVideoGenerationConfig: vi.fn(async () => resolvedConfig),
    })

    const run = await runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-2',
      expectedRevision: workflow.revision,
      commandId: 'command-downstream-public-url',
    })

    expect(generationArtifactTransport.promote).toHaveBeenCalledExactlyOnceWith({
      source,
      target: 'public_url',
      name: `Generated video ${source.artifactId}`,
    })
    expect(referenceUrls(run.request)).toEqual([publicUrl])
    const submittedRequest = fixture.createTaskMock.mock.calls[0]?.[0]
    if (!submittedRequest) throw new Error('Expected the promoted public-URL video request to be submitted.')
    expect(referenceUrls(submittedRequest)).toEqual([publicUrl])
    expect(fixture.probeMock).toHaveBeenCalledExactlyOnceWith(publicUrl)
  })

  test('fails closed when a legacy video projection resolves to a different owner identity', async () => {
    const fixture = await createFixture()
    const upstreamRunId = 'run-upstream-wrong-owner'
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, upstreamRunId),
      expectedRevision: fixture.workflow.revision,
    })
    await fixture.repository.saveRun(
      createGeneratedUpstreamRun(workflow, upstreamRunId, 'https://expired.example.com/upstream-wrong-owner.mp4'),
    )
    const generationArtifactTransport = {
      resolveLegacyVideoSource: vi.fn(async () => ({
        workflowId: 'different-workflow-owner',
        runId: upstreamRunId,
        nodeId: 'video-1',
        artifactId: 'legacy-video-artifact-wrong-owner',
        mediaKind: 'video' as const,
        contentIdentity: `sha256:${'d'.repeat(64)}`,
      })),
      promote: vi.fn(async () => 'asset://must-not-be-used'),
    }
    const runner = fixture.createRunner(['run-downstream-wrong-owner'], undefined, {
      generationArtifactTransport,
    })

    await expect(
      runner.runNode({
        workflowId: workflow.id,
        nodeId: 'video-2',
        expectedRevision: workflow.revision,
        commandId: 'command-downstream-wrong-owner',
      }),
    ).rejects.toThrow(`Workflow generated run ${upstreamRunId} could not be resolved by exact identity.`)

    expect(generationArtifactTransport.resolveLegacyVideoSource).toHaveBeenCalledExactlyOnceWith({
      workflowId: workflow.id,
      runId: upstreamRunId,
      nodeId: 'video-1',
    })
    expect(generationArtifactTransport.promote).not.toHaveBeenCalled()
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    expect(fixture.probeMock).not.toHaveBeenCalled()
  })

  test('marks the active video selection missing when its refreshed output becomes unavailable', async () => {
    const fixture = await createFixture()
    const graph = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow),
      expectedRevision: fixture.workflow.revision,
    })
    const upstream = createGeneratedUpstreamRun(
      graph,
      'run-upstream-lost-output',
      'https://cdn.example.com/upstream-before-loss.mp4',
    )
    await fixture.repository.saveRun(upstream)
    const workflow = await fixture.repository.selectRun({
      workflowId: graph.id,
      nodeId: 'video-1',
      runId: upstream.id,
      expectedRevision: graph.revision,
    })
    const getRun = fixture.repository.getRun.bind(fixture.repository)
    vi.spyOn(fixture.repository, 'getRun').mockImplementation(async (workflowId, runId) => {
      const run = await getRun(workflowId, runId)
      return runId === upstream.id && run.mediaKind !== 'image'
        ? { ...run, output: { ...run.output!, availability: 'remote_expired' as const } }
        : run
    })
    const runner = fixture.createRunner(['run-downstream-lost-output'])

    await expect(
      runner.runNode({
        workflowId: workflow.id,
        nodeId: 'video-2',
        expectedRevision: workflow.revision,
        commandId: 'command-downstream-lost-output',
      }),
    ).rejects.toThrow('output is unavailable')

    const reloaded = await fixture.repository.getWorkflow(workflow.id)
    const sourceNode = reloaded.nodes.find((node) => node.id === 'video-1')
    const downstream = reloaded.nodes.find((node) => node.id === 'video-2')
    expect(sourceNode?.type === 'video_generation' ? sourceNode.data.selection : undefined).toMatchObject({
      runId: upstream.id,
      artifactId: `video:${upstream.id}`,
      availability: 'missing',
    })
    expect(downstream?.type === 'video_generation' ? downstream.data.stale : undefined).toBe(true)
  })

  test('submits uploaded unified image, video, and audio sources through an independent video editor node', async () => {
    const fixture = await createFixture()
    fixture.getAssetMock.mockImplementation(async (_config, assetId) => {
      const assetType = assetId.includes('video') ? 'Video' : assetId.includes('audio') ? 'Audio' : 'Image'
      const extension = assetType === 'Video' ? 'mp4' : assetType === 'Audio' ? 'mp3' : 'png'
      return {
        id: assetId,
        name: `Asset ${assetId}`,
        assetUrl: `asset://${assetId}`,
        url: `https://fresh.example.com/${assetId}.${extension}`,
        assetType,
        status: 'Active',
      }
    })
    const prompt = 'Extend the uploaded clip and preserve the supplied atmosphere.'
    const base = withGeneratedVideoReference(fixture.workflow)
    const workflow = await fixture.repository.saveWorkflow({
      workflow: {
        ...base,
        nodes: [
          ...base.nodes.map((node) => {
            if (node.id === 'video-1' && node.type === 'video_generation') {
              return {
                ...node,
                data: {
                  ...node.data,
                  sourceAsset: {
                    assetId: 'uploaded-video-source',
                    assetUrl: 'asset://uploaded-video-source',
                    publicUrl: 'https://cdn.example.com/uploaded-video-source.mp4',
                    previewUrl: 'https://cdn.example.com/uploaded-video-source.mp4',
                    name: 'Uploaded video source',
                    status: 'Active' as const,
                    namespace: 'hoodmagic' as const,
                  },
                },
              }
            }
            if (node.id === 'video-2' && node.type === 'video_generation') {
              return { ...node, data: { ...node.data, functionMode: 'video_editor' as const } }
            }
            return node
          }),
          {
            id: 'image-unified-source',
            type: 'image_generation',
            position: { x: 120, y: 440 },
            data: {
              label: 'Uploaded image source',
              providerProfileId: 'image-profile-1',
              modelConfigId: 'image-model-1',
              size: '1024x1024',
              quality: 'high' as const,
              outputFormat: 'png' as const,
              count: 1,
              sourceAsset: {
                assetId: 'uploaded-image-source',
                assetUrl: 'asset://uploaded-image-source',
                publicUrl: 'https://cdn.example.com/uploaded-image-source.png',
                previewUrl: 'https://cdn.example.com/uploaded-image-source.png',
                name: 'Uploaded image source',
                status: 'Active' as const,
                namespace: 'hoodmagic' as const,
              },
            },
          },
          {
            id: 'audio-unified-source',
            type: 'audio_generation',
            position: { x: 120, y: 600 },
            data: {
              label: 'Uploaded audio source',
              prompt: '',
              providerId: 'provider-openai',
              model: 'tts-compatible',
              voice: 'alloy',
              responseFormat: 'mp3' as const,
              sourceAsset: {
                assetId: 'uploaded-audio-source',
                assetUrl: 'asset://uploaded-audio-source',
                publicUrl: 'https://cdn.example.com/uploaded-audio-source.mp3',
                previewUrl: 'https://cdn.example.com/uploaded-audio-source.mp3',
                name: 'Uploaded audio source',
                status: 'Active' as const,
                namespace: 'hoodmagic' as const,
              },
            },
          },
          {
            id: 'text-editor-prompt',
            type: 'text_generation',
            position: { x: 380, y: 20 },
            data: {
              label: 'Editor prompt',
              prompt: 'Write a video edit instruction.',
              providerId: 'provider-openai',
              model: 'gpt-compatible',
              temperature: 0.7,
              maxTokens: 2048,
              output: prompt,
            },
          },
        ],
        edges: [
          ...base.edges.filter((edge) => !(edge.targetNodeId === 'video-2' && edge.targetHandle === 'prompt')),
          {
            id: 'edge-image-unified-video-editor',
            sourceNodeId: 'image-unified-source',
            sourceHandle: 'image',
            targetNodeId: 'video-2',
            targetHandle: 'referenceImages',
            order: 0,
          },
          {
            id: 'edge-audio-unified-video-editor',
            sourceNodeId: 'audio-unified-source',
            sourceHandle: 'audio',
            targetNodeId: 'video-2',
            targetHandle: 'referenceAudios',
            order: 0,
          },
          {
            id: 'edge-text-video-editor',
            sourceNodeId: 'text-editor-prompt',
            sourceHandle: 'text',
            targetNodeId: 'video-2',
            targetHandle: 'prompt',
            order: 0,
          },
        ],
      },
      expectedRevision: fixture.workflow.revision,
    })
    const runner = fixture.createRunner(['run-video-editor-uploaded-sources'])

    const run = await runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-2',
      expectedRevision: workflow.revision,
      commandId: 'command-video-editor-uploaded-sources',
    })

    expect(run.inputSnapshot.prompt).toBe(prompt)
    expect(run.inputSnapshot.references.map((reference) => reference.mediaType)).toEqual(['Image', 'Video', 'Audio'])
    expect(referenceUrls(run.request)).toEqual([
      'https://fresh.example.com/uploaded-image-source.png',
      'https://fresh.example.com/uploaded-video-source.mp4',
      'https://fresh.example.com/uploaded-audio-source.mp3',
    ])
    expect(fixture.createTaskMock).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        prompt,
        content: expect.arrayContaining([expect.objectContaining({ type: 'video_url', role: 'reference_video' })]),
      }),
      expect.objectContaining({ kind: 'workflow', nodeId: 'video-2' }),
      expect.objectContaining({ tokenEstimateSnapshot: expect.any(Object) }),
    )
    expect(fixture.getAssetMock.mock.calls.map(([, assetId]) => assetId)).toEqual([
      'uploaded-image-source',
      'uploaded-video-source',
      'uploaded-audio-source',
    ])
  })

  test('binds the newest generated video run when the source has no explicit selection', async () => {
    const fixture = await createFixture()
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow),
      expectedRevision: fixture.workflow.revision,
    })
    await fixture.repository.saveRun(
      createGeneratedUpstreamRun(
        workflow,
        'run-upstream-older',
        'https://cdn.example.com/upstream-older.mp4',
        '2026-07-12T10:00:00.000Z',
      ),
    )
    const newestUrl = 'https://cdn.example.com/upstream-newest.mp4'
    await fixture.repository.saveRun(
      createGeneratedUpstreamRun(workflow, 'run-upstream-newest', newestUrl, '2026-07-12T10:01:00.000Z'),
    )
    const runner = fixture.createRunner(['run-downstream-newest'])

    const run = await runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-2',
      expectedRevision: workflow.revision,
      commandId: 'command-downstream-newest',
    })

    expect(run.inputSnapshot.references[0]).toMatchObject({
      source: { runId: 'run-upstream-newest' },
      contentIdentity: `workflow-run:${workflow.id}:run-upstream-newest`,
      resolvedUrl: newestUrl,
    })
    expect(referenceUrls(run.request)).toEqual([newestUrl])
    expect(referenceUrls(fixture.createTaskMock.mock.calls[0]![0])).toEqual([newestUrl])
    expect(fixture.probeMock).toHaveBeenCalledExactlyOnceWith(newestUrl)
  })

  test('preserves mixed generated and stable Video edge order through First Run resolution', async () => {
    const fixture = await createFixture()
    const stableAsset = activeAsset('stable-video', 'https://expired.example.com/stable-video.mp4', {
      assetType: 'Video',
    })
    const generated = withGeneratedVideoReference(fixture.workflow, 'run-upstream-mixed')
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withStableVideoReferenceToDownstream(generated, stableAsset, stableAsset.url!, 1),
      expectedRevision: fixture.workflow.revision,
    })
    const generatedUrl = 'https://cdn.example.com/upstream-mixed.mp4'
    const stableUrl = 'https://fresh.example.com/stable-video.mp4'
    await fixture.repository.saveRun(createGeneratedUpstreamRun(workflow, 'run-upstream-mixed', generatedUrl))
    fixture.getAssetMock.mockResolvedValue(activeAsset('stable-video', stableUrl, { assetType: 'Video' }))
    const runner = fixture.createRunner(['run-downstream-mixed'])

    const run = await runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-2',
      expectedRevision: workflow.revision,
      commandId: 'command-downstream-mixed',
    })

    expect(
      run.inputSnapshot.references.map((reference) => ('resolvedUrl' in reference ? reference.resolvedUrl : undefined)),
    ).toEqual([generatedUrl, stableUrl])
    expect(referenceUrls(run.request)).toEqual([generatedUrl, stableUrl])
    expect(referenceUrls(fixture.createTaskMock.mock.calls[0]![0])).toEqual([generatedUrl, stableUrl])
    expect(fixture.probeMock).toHaveBeenCalledExactlyOnceWith(generatedUrl)
  })

  test('keeps generated selection, exact refresh, probe, persistence, and submission in their required lock phases', async () => {
    const fixture = await createFixture()
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, 'run-upstream-lock-phases'),
      expectedRevision: fixture.workflow.revision,
    })
    const upstreamUrl = 'https://cdn.example.com/upstream-lock-phases.mp4'
    const upstream = createGeneratedUpstreamRun(workflow, 'run-upstream-lock-phases', upstreamUrl)
    await fixture.repository.saveRun(upstream)

    const events: string[] = []
    let activeLock: string | undefined
    let lockIndex = 0
    const originalWithWorkflowLock = fixture.repository.withWorkflowLock.bind(fixture.repository)
    vi.spyOn(fixture.repository, 'withWorkflowLock').mockImplementation((workflowId, operation) =>
      originalWithWorkflowLock(workflowId, async (lockedWorkflow) => {
        const lock = `lock-${++lockIndex}`
        events.push(`${lock}:enter`)
        activeLock = lock
        try {
          return await operation(lockedWorkflow)
        } finally {
          events.push(`${lock}:exit`)
          activeLock = undefined
        }
      }),
    )
    const originalListRuns = fixture.repository.listRuns.bind(fixture.repository)
    vi.spyOn(fixture.repository, 'listRuns').mockImplementation(async (workflowId, nodeId) => {
      events.push(`listRuns:${nodeId ?? '*'}:${activeLock ?? 'outside'}`)
      return originalListRuns(workflowId, nodeId)
    })
    const originalGetRun = fixture.repository.getRun.bind(fixture.repository)
    vi.spyOn(fixture.repository, 'getRun').mockImplementation(async (workflowId, runId) => {
      events.push(`getRun:${runId}:${activeLock ?? 'outside'}`)
      return originalGetRun(workflowId, runId)
    })
    const originalSaveRun = fixture.repository.saveRun.bind(fixture.repository)
    vi.spyOn(fixture.repository, 'saveRun').mockImplementation(async (run, metadata) => {
      events.push(`saveRun:${run.status}:${activeLock ?? 'outside'}`)
      return metadata === undefined ? originalSaveRun(run) : originalSaveRun(run, metadata)
    })
    fixture.probeMock.mockImplementation(async (url) => {
      events.push(`probe:${url}:${activeLock ?? 'outside'}`)
    })
    fixture.createTaskMock.mockImplementation(async () => {
      events.push(`createTask:${activeLock ?? 'outside'}`)
      return createTask('task-lock-phases', 'queued')
    })
    const runner = fixture.createRunner(['run-downstream-lock-phases'])

    await runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-2',
      expectedRevision: workflow.revision,
      commandId: 'command-downstream-lock-phases',
    })

    expect(events).toEqual([
      'lock-1:enter',
      'listRuns:video-2:lock-1',
      'listRuns:video-1:lock-1',
      'lock-1:exit',
      `getRun:${upstream.id}:outside`,
      `probe:${upstreamUrl}:outside`,
      'lock-2:enter',
      'listRuns:video-2:lock-2',
      'saveRun:preparing:lock-2',
      'lock-2:exit',
      'createTask:outside',
    ])
  })

  test.each([
    {
      label: 'has no upstream run',
      selectedRunId: undefined,
      makeRun: undefined,
      code: 'upstream_run_required',
    },
    {
      label: 'selects a failed upstream run',
      selectedRunId: 'run-upstream-unavailable',
      makeRun: (workflow: WorkflowDocument) => {
        const { output: _output, ...run } = createGeneratedUpstreamRun(
          workflow,
          'run-upstream-unavailable',
          'https://cdn.example.com/failed.mp4',
        )
        return { ...run, status: 'failed' as const }
      },
      code: 'upstream_run_not_succeeded',
    },
    {
      label: 'selects a remote-expired upstream run',
      selectedRunId: 'run-upstream-unavailable',
      makeRun: (workflow: WorkflowDocument) => ({
        ...createGeneratedUpstreamRun(workflow, 'run-upstream-unavailable', 'https://cdn.example.com/expired.mp4'),
        output: {
          availability: 'remote_expired' as const,
          videoUrl: 'https://cdn.example.com/expired.mp4',
          createdAt: '2026-07-12T10:00:00.000Z',
        },
      }),
      code: 'upstream_output_unavailable',
    },
    {
      label: 'selects a local-only upstream run',
      selectedRunId: 'run-upstream-unavailable',
      makeRun: (workflow: WorkflowDocument) => ({
        ...createGeneratedUpstreamRun(workflow, 'run-upstream-unavailable', 'https://cdn.example.com/unused.mp4'),
        output: {
          availability: 'available' as const,
          localFilePath: 'C:\\video\\local-only.mp4',
          localFileUrl: 'file:///C:/video/local-only.mp4',
          createdAt: '2026-07-12T10:00:00.000Z',
        },
      }),
      code: 'upstream_output_unavailable',
    },
    {
      label: 'loses its explicit selection without falling back to the latest run',
      selectedRunId: 'run-upstream-disappeared',
      makeRun: (workflow: WorkflowDocument) =>
        createGeneratedUpstreamRun(
          workflow,
          'run-upstream-latest',
          'https://cdn.example.com/latest-must-not-fallback.mp4',
        ),
      code: 'selected_run_missing',
    },
  ] as const)('rejects a downstream First Run when it $label', async ({ selectedRunId, makeRun, code }) => {
    const fixture = await createFixture()
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, selectedRunId),
      expectedRevision: fixture.workflow.revision,
    })
    if (makeRun) {
      await fixture.repository.saveRun(makeRun(workflow))
    }
    const baselineRuns = await fixture.repository.listRuns(workflow.id)
    const runner = fixture.createRunner(['run-downstream-must-not-exist'])

    await expect(
      runner.runNode({
        workflowId: workflow.id,
        nodeId: 'video-2',
        expectedRevision: workflow.revision,
        commandId: `command-first-run-unavailable-${code}`,
      }),
    ).rejects.toMatchObject({ code })

    await expect(fixture.repository.listRuns(workflow.id)).resolves.toEqual(baselineRuns)
    await expect(fixture.repository.listRuns(workflow.id, 'video-2')).resolves.toEqual([])
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    expect(fixture.probeMock).not.toHaveBeenCalled()
  })

  test.each([
    {
      label: 'is missing',
      reread: (run: WorkflowNodeRun) => new WorkflowRunNotFoundError(run.workflowId, run.id),
    },
    {
      label: 'has no output',
      reread: (run: WorkflowNodeRun) => {
        const { output: _output, ...withoutOutput } = run
        return withoutOutput as WorkflowNodeRun
      },
    },
    {
      label: 'has unavailable output',
      reread: (run: WorkflowNodeRun) => ({
        ...run,
        output: {
          availability: 'missing' as const,
          videoUrl: run.output!.videoUrl!,
          createdAt: run.output?.createdAt ?? run.updatedAt,
        },
      }),
    },
    {
      label: 'is returned from the wrong workflow',
      reread: (run: WorkflowNodeRun) => ({ ...run, workflowId: 'workflow-other' }),
    },
    {
      label: 'is returned for the wrong node',
      reread: (run: WorkflowNodeRun) => ({ ...run, nodeId: 'video-other' }),
    },
    {
      label: 'is returned under the wrong run ID',
      reread: (run: WorkflowNodeRun) => ({ ...run, id: 'run-upstream-other' }),
    },
    {
      label: 'is no longer succeeded',
      reread: (run: WorkflowNodeRun) => ({ ...run, status: 'failed' as const }),
    },
    {
      label: 'becomes local-only',
      reread: (run: WorkflowNodeRun) => ({
        ...run,
        output: {
          availability: 'available' as const,
          localFilePath: 'C:\\video\\local-only.mp4',
          localFileUrl: 'file:///C:/video/local-only.mp4',
          createdAt: run.output?.createdAt ?? run.updatedAt,
        },
      }),
    },
    {
      label: 'refreshes to a relative path',
      reread: (run: WorkflowNodeRun) => ({
        ...run,
        output: {
          availability: 'available' as const,
          videoUrl: './relative/upstream.mp4',
          createdAt: run.output?.createdAt ?? run.updatedAt,
        },
      }),
    },
    {
      label: 'refreshes to a local file URL',
      reread: (run: WorkflowNodeRun) => ({
        ...run,
        output: {
          availability: 'available' as const,
          videoUrl: 'file:///C:/video/upstream.mp4',
          createdAt: run.output?.createdAt ?? run.updatedAt,
        },
      }),
    },
  ])(
    'rejects a downstream First Run before persistence when its bound upstream run $label',
    async ({ label, reread }) => {
      const fixture = await createFixture()
      const workflow = await fixture.repository.saveWorkflow({
        workflow: withGeneratedVideoReference(fixture.workflow, 'run-upstream-bound'),
        expectedRevision: fixture.workflow.revision,
      })
      const upstream = createGeneratedUpstreamRun(
        workflow,
        'run-upstream-bound',
        'https://cdn.example.com/upstream-bound.mp4',
      )
      await fixture.repository.saveRun(upstream)
      const baselineRuns = await fixture.repository.listRuns(workflow.id)
      const originalGetRun = fixture.repository.getRun.bind(fixture.repository)
      const getRunSpy = vi.spyOn(fixture.repository, 'getRun').mockImplementation(async (workflowId, runId) => {
        if (workflowId === workflow.id && runId === upstream.id) {
          const result = reread(upstream)
          if (result instanceof Error) {
            throw result
          }
          return result
        }
        return originalGetRun(workflowId, runId)
      })
      const listRunsSpy = vi.spyOn(fixture.repository, 'listRuns')
      const runner = fixture.createRunner([`run-downstream-must-not-exist-${label}`])

      await expect(
        runner.runNode({
          workflowId: workflow.id,
          nodeId: 'video-2',
          expectedRevision: workflow.revision,
          commandId: `command-first-reread-${label}`,
        }),
      ).rejects.toBeInstanceOf(Error)

      expect(getRunSpy).toHaveBeenCalledExactlyOnceWith(workflow.id, upstream.id)
      expect(listRunsSpy.mock.calls.filter(([, nodeId]) => nodeId === 'video-1')).toHaveLength(1)
      await expect(fixture.repository.listRuns(workflow.id)).resolves.toEqual(baselineRuns)
      await expect(fixture.repository.listRuns(workflow.id, 'video-2')).resolves.toEqual([])
      expect(fixture.createTaskMock).not.toHaveBeenCalled()
      expect(fixture.probeMock).not.toHaveBeenCalled()
    },
  )

  test('refreshes only the bound generated run URL before First Run persistence', async () => {
    const fixture = await createFixture()
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, 'run-upstream-refresh'),
      expectedRevision: fixture.workflow.revision,
    })
    const upstream = createGeneratedUpstreamRun(
      workflow,
      'run-upstream-refresh',
      'https://cdn.example.com/upstream-stale.mp4',
    )
    await fixture.repository.saveRun(upstream)
    const refreshedUrl = 'https://cdn.example.com/upstream-refreshed.mp4'
    const originalGetRun = fixture.repository.getRun.bind(fixture.repository)
    const getRunSpy = vi.spyOn(fixture.repository, 'getRun').mockImplementation(async (workflowId, runId) =>
      workflowId === workflow.id && runId === upstream.id
        ? {
            ...upstream,
            output: { ...upstream.output!, videoUrl: refreshedUrl },
          }
        : originalGetRun(workflowId, runId),
    )
    const listRunsSpy = vi.spyOn(fixture.repository, 'listRuns')
    const runner = fixture.createRunner(['run-downstream-refreshed'])
    const boundReference = {
      nodeId: 'video-1',
      source: {
        kind: 'node_run' as const,
        workflowId: workflow.id,
        runId: upstream.id,
      },
      contentIdentity: `workflow-run:${workflow.id}:${upstream.id}`,
      resolvedUrl: upstream.output!.videoUrl!,
      order: 0,
      mediaType: 'Video' as const,
      role: 'reference_video' as const,
    }

    const run = await runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-2',
      expectedRevision: workflow.revision,
      commandId: 'command-first-reread-refreshed',
    })

    expect(getRunSpy).toHaveBeenCalledExactlyOnceWith(workflow.id, upstream.id)
    expect(listRunsSpy.mock.calls.filter(([, nodeId]) => nodeId === 'video-1')).toHaveLength(1)
    const refreshedReference = run.inputSnapshot.references[0]!
    expect(refreshedReference).toEqual({ ...boundReference, resolvedUrl: refreshedUrl })
    const { resolvedUrl: _refreshedUrl, ...refreshedIdentity } = refreshedReference as typeof refreshedReference & {
      resolvedUrl: string
    }
    const { resolvedUrl: _boundUrl, ...boundIdentity } = boundReference
    expect(refreshedIdentity).toEqual(boundIdentity)
    expect(referenceUrls(run.request)).toEqual([refreshedUrl])
    expect(referenceUrls(fixture.createTaskMock.mock.calls[0]![0])).toEqual([refreshedUrl])
    expect(fixture.probeMock).toHaveBeenCalledExactlyOnceWith(refreshedUrl)
  })

  test('rejects a generated First Run when its exact refreshed URL fails the remote probe', async () => {
    const fixture = await createFixture()
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, 'run-upstream-probe'),
      expectedRevision: fixture.workflow.revision,
    })
    const upstream = createGeneratedUpstreamRun(
      workflow,
      'run-upstream-probe',
      'https://cdn.example.com/upstream-probe.mp4',
    )
    await fixture.repository.saveRun(upstream)
    const baselineRuns = await fixture.repository.listRuns(workflow.id)
    const probeError = new WorkflowRemoteReferenceProbeError('remote_probe_rejected')
    fixture.probeMock.mockRejectedValue(probeError)
    const runner = fixture.createRunner(['run-downstream-probe-must-not-exist'])

    await expect(
      runner.runNode({
        workflowId: workflow.id,
        nodeId: 'video-2',
        expectedRevision: workflow.revision,
        commandId: 'command-first-probe-failure',
      }),
    ).rejects.toBe(probeError)

    expect(fixture.probeMock).toHaveBeenCalledExactlyOnceWith(upstream.output!.videoUrl!)
    await expect(fixture.repository.listRuns(workflow.id)).resolves.toEqual(baselineRuns)
    await expect(fixture.repository.listRuns(workflow.id, 'video-2')).resolves.toEqual([])
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
  })

  test('does not probe generated media during workflow edits or run selection', async () => {
    const fixture = await createFixture()
    const upstream = createGeneratedUpstreamRun(
      fixture.workflow,
      'run-selection-only',
      'https://cdn.example.com/selection-only.mp4',
    )
    await fixture.repository.saveRun(upstream)
    const edited = await fixture.repository.saveWorkflow({
      workflow: withPrompt(fixture.workflow, 'Edited without running'),
      expectedRevision: fixture.workflow.revision,
    })

    await fixture.repository.selectRun({
      workflowId: edited.id,
      nodeId: 'video-1',
      runId: upstream.id,
      expectedRevision: edited.revision,
    })

    expect(fixture.probeMock).not.toHaveBeenCalled()
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
  })

  test('rejects a stale revision before coordinator submission or run creation', async () => {
    const fixture = await createFixture()
    const runner = fixture.createRunner()

    await expect(
      runner.runNode({
        workflowId: fixture.workflow.id,
        nodeId: 'video-1',
        expectedRevision: fixture.workflow.revision - 1,
        commandId: 'command-stale',
      }),
    ).rejects.toBeInstanceOf(StaleWorkflowRevisionError)

    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(fixture.workflow.id)).resolves.toEqual([])
  })

  test('deduplicates concurrent and later redelivery of the same command ID', async () => {
    const submission = createDeferred<VideoTask>()
    const fixture = await createFixture(async () => submission.promise)
    const runner = fixture.createRunner()
    const request = {
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-delivery-1',
    }

    const first = runner.runNode(request)
    const duplicate = runner.runNode(request)
    await vi.waitFor(() => expect(fixture.createTaskMock).toHaveBeenCalledTimes(1))
    submission.resolve(createTask('task-1', 'succeeded', { completedAt: '2026-07-12T10:00:03.000Z' }))

    const [firstRun, duplicateRun] = await Promise.all([first, duplicate])
    const laterRedelivery = await runner.runNode(request)

    expect(duplicateRun).toEqual(firstRun)
    expect(laterRedelivery).toEqual(firstRun)
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
    await expect(fixture.repository.listRuns(fixture.workflow.id)).resolves.toHaveLength(1)
  })

  test('deduplicates persisted command delivery after runner restart and rejects conflicting reuse', async () => {
    const fixture = await createFixture(async () =>
      createTask('task-restart', 'succeeded', { completedAt: '2026-07-12T10:00:03.000Z' }),
    )
    const request = {
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-restart-delivery',
    }
    const firstRunner = fixture.createRunner(['run-before-restart'])
    const firstRun = await firstRunner.runNode(request)
    firstRunner.dispose()

    const restartedRunner = fixture.createRunner(['run-must-not-be-created'])
    const redeliveredRun = await restartedRunner.runNode(request)
    restartedRunner.dispose()

    expect(firstRun.commandId).toBe(request.commandId)
    expect(redeliveredRun).toEqual(firstRun)
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
    await expect(fixture.repository.listRuns(fixture.workflow.id)).resolves.toHaveLength(1)

    const conflictingRunner = fixture.createRunner(['run-conflict-must-not-be-created'])
    await expect(conflictingRunner.runNode({ ...request, nodeId: 'different-node' })).rejects.toBeInstanceOf(
      CommandIdConflictError,
    )
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
  })

  test('returns the exact public run shape while keeping its command signature private', async () => {
    const fixture = await createFixture(async () => createTask('task-public-shape', 'queued'))
    const runner = fixture.createRunner(['run-public-shape'])

    const run = await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-public-shape',
    })

    expect(Object.keys(run).sort()).toEqual([
      'commandId',
      'createdAt',
      'id',
      'inputFingerprint',
      'inputSnapshot',
      'mediaKind',
      'nodeId',
      'request',
      'status',
      'submissionSequence',
      'taskId',
      'updatedAt',
      'workflowId',
    ])
    expect(run).not.toHaveProperty('commandSignature')
    const persisted = JSON.parse(
      await readFile(
        join(
          fixture.repository.workflowRunsDirectory,
          encodeURIComponent(fixture.workflow.id),
          'run-public-shape.json',
        ),
        'utf8',
      ),
    ) as Record<string, unknown>
    expect(persisted).toMatchObject({
      version: 1,
      private: { commandSignature: expect.any(String) },
    })
  })

  test('creates a new version for a later explicit command even when inputs are unchanged', async () => {
    let taskIndex = 0
    const fixture = await createFixture(async () => {
      taskIndex += 1
      return createTask(`task-${taskIndex}`, 'succeeded', {
        completedAt: `2026-07-12T10:00:0${taskIndex}.000Z`,
      })
    })
    const runner = fixture.createRunner(['run-1', 'run-2'])

    const first = await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-explicit-1',
    })
    const second = await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-explicit-2',
    })

    expect(first.id).toBe('run-1')
    expect(second.id).toBe('run-2')
    expect(second.inputFingerprint).toBe(first.inputFingerprint)
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(2)
    await expect(fixture.repository.listRuns(fixture.workflow.id, 'video-1')).resolves.toHaveLength(2)
  })

  test('snapshots the latest persisted inputs inside the execution lock and keeps them immutable', async () => {
    const submission = createDeferred<VideoTask>()
    const fixture = await createFixture(async () => submission.promise)
    const runner = fixture.createRunner()
    const runPromise = runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-snapshot',
    })

    await vi.waitFor(async () => {
      const [persisted] = await fixture.repository.listRuns(fixture.workflow.id)
      expect(persisted?.status).toBe('submitting')
    })
    const latest = await fixture.repository.getWorkflow(fixture.workflow.id)
    await fixture.repository.saveWorkflow({
      workflow: withPrompt(latest, 'Edited after submission'),
      expectedRevision: latest.revision,
    })
    submission.resolve(createTask('task-1', 'queued'))

    const run = await runPromise
    expect(run.inputSnapshot.prompt).toBe('First prompt')
    expect(run.request.prompt).toBe('First prompt')
    expect(
      (await fixture.repository.getWorkflow(fixture.workflow.id)).nodes.find((node) => node.type === 'prompt')?.data
        .text,
    ).toBe('Edited after submission')
  })

  test('authoritatively refreshes a cached first-run reference by stable ID before saving or submitting', async () => {
    const fixture = await createFixture(async (request) => {
      expect(imageUrls(request)).toEqual(['https://fresh.example.com/asset-1.png'])
      return createTask('task-first-run-refresh', 'queued')
    })
    const cachedAsset = activeAsset('asset-1', 'https://expired.example.com/cached-asset-1.png', {
      assetUrl: 'asset://asset-1/cached-content',
    })
    const currentAsset = activeAsset('asset-1', 'https://fresh.example.com/asset-1.png', {
      assetUrl: 'asset://asset-1/current-content',
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      assetCache: { ...data.assetCache, items: [cachedAsset] },
    }))
    fixture.getAssetMock.mockResolvedValueOnce(currentAsset)
    const draft = withReferenceImage(
      await fixture.repository.getWorkflow(fixture.workflow.id),
      activeAsset('asset-1', 'https://expired.example.com/asset-1.png', {
        assetUrl: 'asset://asset-1/stale-content',
      }),
      'https://expired.example.com/asset-1.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    const runner = fixture.createRunner(['run-first-run-refresh'])

    const run = await runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-first-run-refresh',
    })

    expect(run.inputSnapshot.references).toEqual([
      expect.objectContaining({
        assetId: currentAsset.id,
        contentIdentity: currentAsset.assetUrl,
        resolvedUrl: currentAsset.url,
      }),
    ])
    expect(imageUrls(run.request)).toEqual([currentAsset.url])
    await expect(fixture.repository.getRun(saved.id, run.id)).resolves.toEqual(run)
    expect(fixture.getAssetMock).toHaveBeenCalledOnce()
    expect(fixture.getAssetMock).toHaveBeenCalledWith(
      { baseUrl: '', apiKey: '' },
      currentAsset.id,
    )
    expect(fixture.createTaskMock).toHaveBeenCalledOnce()
  })

  test('resolves a mixed first run in canonical order when authoritative lookups finish in reverse', async () => {
    const submittedRequests: WorkflowNodeRun['request'][] = []
    const fixture = await createFixture(async (request) => {
      submittedRequests.push(structuredClone(request))
      return createTask('task-mixed-first-run', 'succeeded', {
        completedAt: '2026-07-12T10:00:05.000Z',
      })
    })
    const draftAssets = [
      activeAsset('mixed-image-a', 'https://expired.example.com/image-a.png'),
      activeAsset('mixed-image-b', 'https://expired.example.com/image-b.png'),
      activeAsset('mixed-video', 'https://expired.example.com/video.mp4', {
        assetType: 'Video',
      }),
      activeAsset('mixed-audio', 'https://expired.example.com/audio.mp3', {
        assetType: 'Audio',
      }),
    ] as const
    let workflow = await fixture.repository.getWorkflow(fixture.workflow.id)
    workflow = withReferenceAsset(workflow, draftAssets[0], draftAssets[0].url!, 0)
    workflow = withReferenceAsset(workflow, draftAssets[1], draftAssets[1].url!, 1)
    workflow = withReferenceAsset(workflow, draftAssets[2], draftAssets[2].url!, 0)
    workflow = withReferenceAsset(workflow, draftAssets[3], draftAssets[3].url!, 0)
    const saved = await fixture.repository.saveWorkflow({
      workflow,
      expectedRevision: fixture.workflow.revision,
    })
    const currentAssets = draftAssets.map((asset) =>
      activeAsset(asset.id, `https://fresh.example.com/${asset.id}`, {
        assetType: asset.assetType,
        assetUrl: `asset://${asset.id}/current-content`,
      }),
    )
    const lookups = new Map(currentAssets.map((asset) => [asset.id, createDeferred<AssetItem>()]))
    fixture.getAssetMock.mockImplementation((_config, assetId) => {
      const lookup = lookups.get(assetId)
      if (!lookup) throw new Error(`Unexpected asset lookup: ${assetId}`)
      return lookup.promise
    })
    const runner = fixture.createRunner(['run-mixed-first-run'])

    const pending = runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-mixed-first-run',
    })
    await vi.waitFor(() => expect(fixture.getAssetMock).toHaveBeenCalledTimes(4))
    for (const asset of [...currentAssets].reverse()) {
      lookups.get(asset.id)!.resolve(asset)
      await Promise.resolve()
    }

    const run = await pending
    expect(fixture.getAssetMock.mock.calls.map((call) => call[1])).toEqual(currentAssets.map((asset) => asset.id))
    expect(
      run.inputSnapshot.references
        .map((reference) => ({
          mediaType: reference.mediaType,
          role: reference.role,
          order: reference.order,
          resolvedUrl: 'resolvedUrl' in reference ? reference.resolvedUrl : undefined,
        }))
        .map(({ mediaType, role, order, resolvedUrl }) => ({
          mediaType,
          role,
          order,
          resolvedUrl,
        })),
    ).toEqual([
      { mediaType: 'Image', role: 'reference_image', order: 0, resolvedUrl: currentAssets[0]!.url },
      { mediaType: 'Image', role: 'reference_image', order: 1, resolvedUrl: currentAssets[1]!.url },
      { mediaType: 'Video', role: 'reference_video', order: 0, resolvedUrl: currentAssets[2]!.url },
      { mediaType: 'Audio', role: 'reference_audio', order: 0, resolvedUrl: currentAssets[3]!.url },
    ])
    expect(run.request.content.map((item) => item.type)).toEqual([
      'text',
      'image_url',
      'image_url',
      'video_url',
      'audio_url',
    ])
    expect(referenceUrls(run.request)).toEqual(currentAssets.map((asset) => asset.url))
    expect(submittedRequests).toEqual([run.request])
  })

  test.each([
    ['missing', undefined],
    [
      'Processing',
      activeAsset('unavailable-first-run-asset', 'https://fresh.example.com/processing.png', {
        status: 'Processing',
      }),
    ],
    [
      'Failed',
      activeAsset('unavailable-first-run-asset', 'https://fresh.example.com/failed.png', {
        status: 'Failed',
      }),
    ],
    [
      'Unknown',
      activeAsset('unavailable-first-run-asset', 'https://fresh.example.com/unknown.png', {
        status: 'Unknown',
      }),
    ],
    [
      'wrong media type',
      activeAsset('unavailable-first-run-asset', 'https://fresh.example.com/video.mp4', {
        assetType: 'Video',
      }),
    ],
    ['URL-less', activeAsset('unavailable-first-run-asset', '', { assetUrl: '' })],
  ] as const)('does not submit a first-run reference that is %s', async (_state, currentAsset) => {
    const fixture = await createFixture()
    const draft = withReferenceImage(
      await fixture.repository.getWorkflow(fixture.workflow.id),
      activeAsset('unavailable-first-run-asset', 'https://expired.example.com/unavailable.png'),
      'https://expired.example.com/unavailable.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      assetCache: { ...data.assetCache, items: currentAsset ? [currentAsset] : [] },
    }))
    if (!currentAsset) {
      fixture.getAssetMock.mockRejectedValueOnce(new Error('asset_get_failed'))
    } else {
      fixture.getAssetMock.mockResolvedValueOnce(currentAsset)
    }
    const runner = fixture.createRunner(['run-unavailable-first-run'])

    await expect(
      runner.runNode({
        workflowId: saved.id,
        nodeId: 'video-1',
        expectedRevision: saved.revision,
        commandId: `command-unavailable-first-run-${_state}`,
      }),
    ).rejects.toThrow(/Workflow asset/i)

    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(saved.id)).resolves.toEqual([])
  })

  for (const expectedMediaType of ['Image', 'Video', 'Audio'] as const) {
    test.each([
      {
        failure: 'type',
        current: (asset: AssetItem): AssetItem => ({
          ...asset,
          assetType: expectedMediaType === 'Image' ? 'Video' : expectedMediaType === 'Video' ? 'Audio' : 'Image',
        }),
        message: new RegExp(`an? ${expectedMediaType} is required`, 'i'),
      },
      {
        failure: 'status',
        current: (asset: AssetItem): AssetItem => ({ ...asset, status: 'Failed' }),
        message: /is Failed/i,
      },
      {
        failure: 'stable ID',
        current: (asset: AssetItem): AssetItem => ({ ...asset, id: `${asset.id}-different` }),
        message: /stable identity/i,
      },
      {
        failure: 'URL',
        current: (asset: AssetItem): AssetItem => ({ ...asset, assetUrl: '', url: '' }),
        message: /current content identity/i,
      },
    ])(
      `rejects an authoritative ${expectedMediaType} reference with an invalid $failure before creating a run`,
      async ({ failure, current, message }) => {
        const fixture = await createFixture()
        const target = activeAsset(
          `invalid-${expectedMediaType.toLowerCase()}-${failure.replace(/\s+/g, '-')}`,
          `https://draft.example.com/${expectedMediaType.toLowerCase()}`,
          { assetType: expectedMediaType },
        )
        let workflow = await fixture.repository.getWorkflow(fixture.workflow.id)
        let supportingImage: AssetItem | undefined
        if (expectedMediaType === 'Audio') {
          supportingImage = activeAsset(
            `supporting-image-${failure.replace(/\s+/g, '-')}`,
            'https://fresh.example.com/supporting-image.png',
          )
          workflow = withReferenceAsset(workflow, supportingImage, supportingImage.url!, 0)
        }
        workflow = withReferenceAsset(workflow, target, target.url!, 0)
        const saved = await fixture.repository.saveWorkflow({
          workflow,
          expectedRevision: fixture.workflow.revision,
        })
        fixture.getAssetMock.mockImplementation(async (_config, assetId) => {
          if (supportingImage && assetId === supportingImage.id) return supportingImage
          if (assetId === target.id) return current(target)
          throw new Error(`Unexpected asset lookup: ${assetId}`)
        })
        const runner = fixture.createRunner([`run-invalid-${expectedMediaType}-${failure}`])

        await expect(
          runner.runNode({
            workflowId: saved.id,
            nodeId: 'video-1',
            expectedRevision: saved.revision,
            commandId: `command-invalid-${expectedMediaType}-${failure}`,
          }),
        ).rejects.toThrow(message)

        expect(fixture.createTaskMock).not.toHaveBeenCalled()
        await expect(fixture.repository.listRuns(saved.id)).resolves.toEqual([])
      },
    )
  }

  test('resolves cache misses through the Main local-asset seam without provider credentials and checks exact returned ID', async () => {
    const fixture = await createFixture()
    const stableAsset = activeAsset('remote-first-run-asset', 'https://fresh.example.com/remote-first-run-asset.png', {
      assetUrl: 'asset://remote-first-run-asset/current-content',
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      assetCache: { ...data.assetCache, items: [] },
      mediaProviderProfiles: data.mediaProviderProfiles.map((profile) =>
        profile.id === TEST_VIDEO_PROVIDER_ID
          ? {
              ...profile,
              baseUrl: 'https://current-lookup.example.com',
              credentialId: CURRENT_LOOKUP_CREDENTIAL_ID,
            }
          : profile,
      ),
    }))
    const draft = withReferenceImage(
      await fixture.repository.getWorkflow(fixture.workflow.id),
      activeAsset('remote-first-run-asset', 'https://expired.example.com/remote.png'),
      'https://expired.example.com/remote.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    fixture.getAssetMock.mockResolvedValueOnce(stableAsset)
    const runner = fixture.createRunner(['run-remote-first-run'])

    const run = await runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-remote-first-run',
    })

    expect(fixture.getAssetMock).toHaveBeenCalledWith(
      { baseUrl: '', apiKey: '' },
      stableAsset.id,
    )
    expect(run.inputSnapshot.references[0]).toMatchObject({
      assetId: stableAsset.id,
      contentIdentity: stableAsset.assetUrl,
      resolvedUrl: stableAsset.url,
    })
    expect(imageUrls(run.request)).toEqual([stableAsset.url])
  })

  test('rejects a cache miss returned under a different stable asset ID', async () => {
    const fixture = await createFixture()
    const draft = withReferenceImage(
      await fixture.repository.getWorkflow(fixture.workflow.id),
      activeAsset('expected-first-run-asset', 'https://expired.example.com/expected.png'),
      'https://expired.example.com/expected.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    fixture.getAssetMock.mockResolvedValueOnce(
      activeAsset('different-returned-asset', 'https://fresh.example.com/different.png'),
    )
    const runner = fixture.createRunner(['run-mismatched-first-run-asset'])

    await expect(
      runner.runNode({
        workflowId: saved.id,
        nodeId: 'video-1',
        expectedRevision: saved.revision,
        commandId: 'command-mismatched-first-run-asset',
      }),
    ).rejects.toThrow(/Workflow asset.*stable identity/i)

    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(saved.id)).resolves.toEqual([])
  })

  test('preserves canonical reference order when remote lookups finish in reverse', async () => {
    const fixture = await createFixture()
    const draft = withOrderedReferenceImages(await fixture.repository.getWorkflow(fixture.workflow.id), [
      {
        asset: activeAsset('asset-a', 'https://expired.example.com/a.png'),
        resolvedUrl: 'https://expired.example.com/a.png',
      },
      {
        asset: activeAsset('asset-b', 'https://expired.example.com/b.png'),
        resolvedUrl: 'https://expired.example.com/b.png',
      },
    ])
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    const lookupA = createDeferred<AssetItem>()
    const lookupB = createDeferred<AssetItem>()
    fixture.getAssetMock.mockImplementation((_config, assetId) => {
      if (assetId === 'asset-a') return lookupA.promise
      if (assetId === 'asset-b') return lookupB.promise
      throw new Error(`Unexpected asset lookup: ${assetId}`)
    })
    const runner = fixture.createRunner(['run-reverse-lookup-order'])

    const pending = runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-reverse-lookup-order',
    })
    await vi.waitFor(() => expect(fixture.getAssetMock).toHaveBeenCalledTimes(2))
    lookupB.resolve(activeAsset('asset-b', 'https://fresh.example.com/b.png'))
    await Promise.resolve()
    lookupA.resolve(activeAsset('asset-a', 'https://fresh.example.com/a.png'))

    const run = await pending
    expect(
      run.inputSnapshot.references.map((reference) => ('assetId' in reference ? reference.assetId : undefined)),
    ).toEqual(['asset-a', 'asset-b'])
    expect(imageUrls(run.request)).toEqual(['https://fresh.example.com/a.png', 'https://fresh.example.com/b.png'])
    expect(imageUrls(fixture.createTaskMock.mock.calls[0]![0])).toEqual(imageUrls(run.request))
  })

  test('rechecks the workflow revision after first-run asset lookup', async () => {
    const fixture = await createFixture()
    const draft = withReferenceImage(
      await fixture.repository.getWorkflow(fixture.workflow.id),
      activeAsset('revision-lookup-asset', 'https://expired.example.com/revision.png'),
      'https://expired.example.com/revision.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    const lookup = createDeferred<AssetItem>()
    fixture.getAssetMock.mockImplementationOnce(() => lookup.promise)
    const runner = fixture.createRunner(['run-first-revision-recheck'])

    const pending = runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-first-revision-recheck',
    })
    await vi.waitFor(() => expect(fixture.getAssetMock).toHaveBeenCalledOnce())
    const latest = await fixture.repository.getWorkflow(saved.id)
    await fixture.repository.saveWorkflow({
      workflow: withPrompt(latest, 'Changed while first-run lookup was in flight'),
      expectedRevision: latest.revision,
    })
    lookup.resolve(activeAsset('revision-lookup-asset', 'https://fresh.example.com/revision.png'))

    await expect(pending).rejects.toBeInstanceOf(StaleWorkflowRevisionError)
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(saved.id)).resolves.toEqual([])
  })

  test('rechecks active-run admission after first-run asset lookup', async () => {
    const fixture = await createFixture()
    const draft = withReferenceImage(
      await fixture.repository.getWorkflow(fixture.workflow.id),
      activeAsset('active-first-lookup-asset', 'https://expired.example.com/active.png'),
      'https://expired.example.com/active.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    const lookup = createDeferred<AssetItem>()
    fixture.getAssetMock.mockImplementationOnce(() => lookup.promise)
    const runner = fixture.createRunner(['run-first-active-recheck'])
    const pending = runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-first-active-recheck',
    })
    await vi.waitFor(() => expect(fixture.getAssetMock).toHaveBeenCalledOnce())
    const competing = createSubmittingRun(
      saved,
      'run-created-during-first-lookup',
      'command-created-during-first-lookup',
    )
    await fixture.repository.saveRun(competing)
    lookup.resolve(activeAsset('active-first-lookup-asset', 'https://fresh.example.com/active.png'))

    await expect(pending).rejects.toBeInstanceOf(ActiveWorkflowRunError)
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(saved.id)).resolves.toEqual([competing])
  })

  test('reuses a matching persisted command delivery created during first-run asset lookup', async () => {
    const fixture = await createFixture()
    const draft = withReferenceImage(
      await fixture.repository.getWorkflow(fixture.workflow.id),
      activeAsset('delivery-lookup-asset', 'https://expired.example.com/delivery.png'),
      'https://expired.example.com/delivery.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    const lookup = createDeferred<AssetItem>()
    fixture.getAssetMock.mockImplementationOnce(() => lookup.promise)
    const runner = fixture.createRunner(['run-must-not-be-created-after-delivery'])
    const request = {
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-delivered-during-first-lookup',
    }
    const pending = runner.runNode(request)
    await vi.waitFor(() => expect(fixture.getAssetMock).toHaveBeenCalledOnce())
    const delivered: WorkflowNodeRun = {
      ...createSubmittingRun(saved, 'run-delivered-during-first-lookup', request.commandId),
      status: 'failed',
      error: { message: 'Delivered elsewhere while lookup was in flight.' },
      completedAt: '2026-07-12T10:00:02.000Z',
    }
    const signature = JSON.stringify({
      kind: 'run_node',
      workflowId: saved.id,
      nodeId: request.nodeId,
      expectedRevision: saved.revision,
    })
    await fixture.repository.saveRun(delivered, { commandSignature: signature })
    lookup.resolve(activeAsset('delivery-lookup-asset', 'https://fresh.example.com/delivery.png'))

    await expect(pending).resolves.toEqual(delivered)
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(saved.id)).resolves.toEqual([delivered])
  })

  test('rejects a mismatched persisted command delivery created during first-run asset lookup', async () => {
    const fixture = await createFixture()
    const draft = withReferenceImage(
      await fixture.repository.getWorkflow(fixture.workflow.id),
      activeAsset('conflict-lookup-asset', 'https://expired.example.com/conflict.png'),
      'https://expired.example.com/conflict.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    const lookup = createDeferred<AssetItem>()
    fixture.getAssetMock.mockImplementationOnce(() => lookup.promise)
    const runner = fixture.createRunner(['run-must-not-be-created-after-conflict'])
    const request = {
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-conflicted-during-first-lookup',
    }
    const pending = runner.runNode(request)
    await vi.waitFor(() => expect(fixture.getAssetMock).toHaveBeenCalledOnce())
    const conflicting = {
      ...createSubmittingRun(saved, 'run-conflicted-during-first-lookup', request.commandId),
      status: 'failed' as const,
      completedAt: '2026-07-12T10:00:02.000Z',
    }
    await fixture.repository.saveRun(conflicting, {
      commandSignature: JSON.stringify({
        kind: 'run_node',
        workflowId: saved.id,
        nodeId: 'different-node',
        expectedRevision: saved.revision,
      }),
    })
    lookup.resolve(activeAsset('conflict-lookup-asset', 'https://fresh.example.com/conflict.png'))

    await expect(pending).rejects.toBeInstanceOf(CommandIdConflictError)
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(saved.id)).resolves.toEqual([conflicting])
  })

  test('does not deadlock a run reading project data with a concurrent primary workflow load', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const dataStore = new VideoToolDataStore(join(dataDirectory, 'data.json'))
    await dataStore.transact((data) => ({
      ...data,
      workspaceItems: [
        {
          id: 'canvas-lock-order',
          kind: 'canvas' as const,
          title: 'Lock order',
          workflowOwnerId: 'project-lock-order',
          createdAt: '2026-07-12T09:00:00.000Z',
          updatedAt: '2026-07-12T09:00:00.000Z',
          sortOrder: 0,
        },
      ],
      activeWorkspaceItem: { id: 'canvas-lock-order', kind: 'canvas' as const },
      settings: {
        ...data.settings,
        defaultVideoModelId: TEST_VIDEO_MODEL_ID,
      },
      mediaProviderProfiles: [createTestVideoProfile()],
    }))
    const bootstrapRepository = new WorkflowRepository({ dataDirectory })
    const initial = await bootstrapRepository.getPrimaryWorkflow('project-lock-order')
    const workflow = await bootstrapRepository.saveWorkflow({
      workflow: withPrompt(withExplicitTestVideoConfig(initial), 'Lock-order prompt'),
      expectedRevision: initial.revision,
    })

    const projectAdmissionEntered = createDeferred<void>()
    let projectAssertionCalls = 0
    const assertedProjectIds: string[] = []
    const repositoryOptions = {
      dataDirectory,
      assertProjectExists: async (projectId: string): Promise<void> => {
        projectAssertionCalls += 1
        assertedProjectIds.push(projectId)
        await dataStore.assertExistingWorkflowOwner(projectId)
        projectAdmissionEntered.resolve()
      },
    }
    const repository = new WorkflowRepository(repositoryOptions)
    const eventBus = new TaskEventBus()
    const createTaskMock = vi.fn<WorkflowTaskCoordinator['createTask']>(async () =>
      createTask('task-lock-order', 'queued'),
    )
    const runner = new WorkflowRunner({
      repository,
      dataStore,
      coordinator: {
        createTask: createTaskMock,
        cancelTask: async () => undefined,
      },
      taskEventBus: eventBus,
      resolveLegacyVideoConfig: async () => resolveTestVideoProviderConfig(dataStore),
      createRunId: () => 'run-lock-order',
      now: () => '2026-07-12T10:00:00.000Z',
      legacyVideoWritesEnabled: true,
    })
    const runReachedDataRead = createDeferred<void>()
    const releaseRunDataRead = createDeferred<void>()
    const originalRead = dataStore.read.bind(dataStore)
    let interceptRunRead = true
    vi.spyOn(dataStore, 'read').mockImplementation(async () => {
      if (interceptRunRead) {
        interceptRunRead = false
        runReachedDataRead.resolve()
        await releaseRunDataRead.promise
      }
      return originalRead()
    })
    let runSettled = false
    let loadSettled = false
    const runPromise = runner
      .runNode({
        workflowId: workflow.id,
        nodeId: 'video-1',
        expectedRevision: workflow.revision,
        commandId: 'command-lock-order',
      })
      .finally(() => {
        runSettled = true
      })
    await runReachedDataRead.promise
    const loadPromise = repository.getPrimaryWorkflow(workflow.projectId).finally(() => {
      loadSettled = true
    })
    await projectAdmissionEntered.promise

    try {
      releaseRunDataRead.resolve()
      await vi.waitFor(
        () => {
          expect({ runSettled, loadSettled }).toEqual({
            runSettled: true,
            loadSettled: true,
          })
        },
        { timeout: 250, interval: 10 },
      )
      await expect(runPromise).resolves.toMatchObject({
        id: 'run-lock-order',
        taskId: 'task-lock-order',
        status: 'queued',
      })
      await expect(loadPromise).resolves.toEqual(workflow)
      expect(createTaskMock).toHaveBeenCalledOnce()
      // Primary loading plus the run's three authoritative graph reads each check
      // the owner. All must share the correct owner without reversing lock order.
      expect(projectAssertionCalls).toBe(4)
      expect(assertedProjectIds).toEqual(Array(4).fill(workflow.projectId))
    } finally {
      runner.dispose()
    }
  })

  test('serializes project deletion across paid submission and task binding and blocks later commands', async () => {
    const submission = createDeferred<VideoTask>()
    const fixture = await createFixture(async () => submission.promise)
    const runner = fixture.createRunner(['run-before-delete', 'run-after-delete'])
    const firstRunPromise = runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-before-delete',
    })

    await vi.waitFor(() => expect(fixture.createTaskMock).toHaveBeenCalledTimes(1))

    let deletionCompleted = false
    const deletion = fixture.repository
      .withWorkflowLifecycle(fixture.workflow.id, () =>
        fixture.repository.deletePrimaryWorkflow(fixture.workflow.projectId),
      )
      .then(() => {
        deletionCompleted = true
      })
    const laterCommand = runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-after-delete-started',
    })

    await expect(laterCommand).rejects.toMatchObject({ name: 'WorkflowLifecycleClosedError' })
    await Promise.resolve()
    await Promise.resolve()
    expect(deletionCompleted).toBe(false)
    await expect(fixture.repository.getWorkflow(fixture.workflow.id)).resolves.toEqual(fixture.workflow)
    await expect(fixture.repository.getRun(fixture.workflow.id, 'run-before-delete')).resolves.toMatchObject({
      status: 'submitting',
    })

    submission.resolve(
      createTask('task-before-delete', 'succeeded', {
        completedAt: '2026-07-12T10:00:03.000Z',
      }),
    )

    await expect(firstRunPromise).resolves.toMatchObject({
      taskId: 'task-before-delete',
      status: 'succeeded',
    })
    await deletion
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
    await expect(fixture.repository.listRuns(fixture.workflow.id)).resolves.toEqual([])
  })

  test('keeps provider submissions concurrent for different nodes while holding shared lifecycle leases', async () => {
    const submissions = [createDeferred<VideoTask>(), createDeferred<VideoTask>()]
    let submissionIndex = 0
    const fixture = await createFixture(async () => submissions[submissionIndex++]!.promise)
    const current = await fixture.repository.getWorkflow(fixture.workflow.id)
    const sourceVideo = current.nodes.find((node) => node.id === 'video-1')
    const promptEdge = current.edges.find((edge) => edge.targetNodeId === 'video-1' && edge.targetHandle === 'prompt')
    if (!sourceVideo || sourceVideo.type !== 'video_generation' || !promptEdge) {
      throw new Error('Expected the starter prompt and video branch.')
    }
    const workflow = await fixture.repository.saveWorkflow({
      workflow: {
        ...current,
        nodes: [
          ...current.nodes,
          {
            ...sourceVideo,
            id: 'video-2',
            position: { x: sourceVideo.position.x, y: sourceVideo.position.y + 280 },
          },
        ],
        edges: [...current.edges, { ...promptEdge, id: 'edge-prompt-video-2', targetNodeId: 'video-2' }],
      },
      expectedRevision: current.revision,
    })
    const runner = fixture.createRunner(['run-node-1', 'run-node-2'])

    const first = runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-1',
      expectedRevision: workflow.revision,
      commandId: 'command-node-1',
    })
    const second = runner.runNode({
      workflowId: workflow.id,
      nodeId: 'video-2',
      expectedRevision: workflow.revision,
      commandId: 'command-node-2',
    })

    await vi.waitFor(() => expect(fixture.createTaskMock).toHaveBeenCalledTimes(2))
    submissions[0]!.resolve(createTask('task-node-1', 'queued'))
    submissions[1]!.resolve(createTask('task-node-2', 'queued'))

    await expect(Promise.all([first, second])).resolves.toHaveLength(2)
  })

  test('retries from the immutable source snapshot without changing the source run or current draft', async () => {
    let taskIndex = 0
    const fixture = await createFixture(async (request) => {
      taskIndex += 1
      return createTask(`task-retry-snapshot-${taskIndex}`, 'succeeded', {
        prompt: request.prompt,
        completedAt: `2026-07-12T10:00:0${taskIndex}.000Z`,
      })
    })
    const runner = fixture.createRunner(['run-source-snapshot', 'run-retry-snapshot'])
    const source = await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-source-snapshot',
    })
    const latest = await fixture.repository.getWorkflow(fixture.workflow.id)
    const editedDraft = await fixture.repository.saveWorkflow({
      workflow: withPrompt(latest, 'Current draft changed after the source run'),
      expectedRevision: latest.revision,
    })
    const sourceBeforeRetry = await fixture.repository.getRun(fixture.workflow.id, source.id)

    const retried = await runner.retryRun({
      workflowId: fixture.workflow.id,
      runId: source.id,
      expectedRevision: editedDraft.revision,
      commandId: 'command-retry-snapshot',
    })

    expect(retried).toMatchObject({
      id: 'run-retry-snapshot',
      commandId: 'command-retry-snapshot',
      workflowId: source.workflowId,
      nodeId: source.nodeId,
    })
    expect(retried.request).toEqual(source.request)
    expect(retried.inputSnapshot).toEqual(source.inputSnapshot)
    expect(retried.inputFingerprint).toBe(source.inputFingerprint)
    expect(retried.legacySourceFingerprint).toBeUndefined()
    expect(fixture.createTaskMock.mock.calls[1]?.[0]).toEqual(source.request)
    await expect(fixture.repository.getRun(fixture.workflow.id, source.id)).resolves.toEqual(sourceBeforeRetry)
    await expect(fixture.repository.getWorkflow(fixture.workflow.id)).resolves.toEqual(editedDraft)
  })

  test('retries a mixed source through the shared resolver without mutating the source or current draft', async () => {
    const fixture = await createFixture(async (request) =>
      createTask('task-mixed-retry', 'succeeded', {
        prompt: request.prompt,
        completedAt: '2026-07-12T10:00:08.000Z',
      }),
    )
    const sourceAssets = [
      activeAsset('retry-image-a', 'https://expired.example.com/retry-image-a.png'),
      activeAsset('retry-image-b', 'https://expired.example.com/retry-image-b.png'),
      activeAsset('retry-video', 'https://expired.example.com/retry-video.mp4', {
        assetType: 'Video',
      }),
      activeAsset('retry-audio', 'https://expired.example.com/retry-audio.mp3', {
        assetType: 'Audio',
      }),
    ] as const
    let workflow = await fixture.repository.getWorkflow(fixture.workflow.id)
    workflow = withReferenceAsset(workflow, sourceAssets[0], sourceAssets[0].url!, 0)
    workflow = withReferenceAsset(workflow, sourceAssets[1], sourceAssets[1].url!, 1)
    workflow = withReferenceAsset(workflow, sourceAssets[2], sourceAssets[2].url!, 0)
    workflow = withReferenceAsset(workflow, sourceAssets[3], sourceAssets[3].url!, 0)
    const saved = await fixture.repository.saveWorkflow({
      workflow,
      expectedRevision: fixture.workflow.revision,
    })
    const source = createSucceededRunFromWorkflow(saved, 'run-mixed-retry-source')
    await fixture.repository.saveRun(source)
    const editedDraft = await fixture.repository.saveWorkflow({
      workflow: withPrompt(saved, 'Current draft must remain untouched by mixed Retry'),
      expectedRevision: saved.revision,
    })
    const currentAssets = sourceAssets.map((asset) =>
      activeAsset(asset.id, `https://fresh.example.com/${asset.id}`, {
        assetType: asset.assetType,
        assetUrl: asset.assetUrl,
      }),
    )
    await fixture.dataStore.transact((data) => ({
      ...data,
      assetCache: {
        ...data.assetCache,
        items: sourceAssets.map((asset) => ({
          ...asset,
          url: `https://expired-cache.example.com/${asset.id}`,
        })),
      },
    }))
    const lookups = new Map(currentAssets.map((asset) => [asset.id, createDeferred<AssetItem>()]))
    fixture.getAssetMock.mockImplementation((_config, assetId) => {
      const lookup = lookups.get(assetId)
      if (!lookup) throw new Error(`Unexpected asset lookup: ${assetId}`)
      return lookup.promise
    })
    const runner = fixture.createRunner(['run-mixed-retry-next'])

    const pending = runner.retryRun({
      workflowId: saved.id,
      runId: source.id,
      expectedRevision: editedDraft.revision,
      commandId: 'command-mixed-retry-next',
    })
    const outcome = pending.then(
      (run) => ({ run }),
      (error: unknown) => ({ error }),
    )
    await vi.waitFor(() => expect(fixture.getAssetMock).toHaveBeenCalledTimes(4))
    for (const asset of [...currentAssets].reverse()) {
      lookups.get(asset.id)!.resolve(asset)
      await Promise.resolve()
    }

    const settled = await outcome
    if ('error' in settled) throw settled.error
    const retried = settled.run
    expect(referenceUrls(retried.request)).toEqual(currentAssets.map((asset) => asset.url))
    expect(
      retried.inputSnapshot.references.map((reference) => ({
        assetId: 'assetId' in reference ? reference.assetId : undefined,
        mediaType: reference.mediaType,
        role: reference.role,
        order: reference.order,
      })),
    ).toEqual(
      source.inputSnapshot.references.map((reference) => ({
        assetId: 'assetId' in reference ? reference.assetId : undefined,
        mediaType: reference.mediaType,
        role: reference.role,
        order: reference.order,
      })),
    )
    expect(retried.inputFingerprint).not.toBe(source.inputFingerprint)
    expect(retried.legacySourceFingerprint).toBe(source.inputFingerprint)
    await expect(fixture.repository.getRun(saved.id, source.id)).resolves.toEqual(source)
    await expect(fixture.repository.getRun(saved.id, retried.id)).resolves.toEqual(retried)
    await expect(fixture.repository.getWorkflow(saved.id)).resolves.toEqual(editedDraft)
    expect(fixture.createTaskMock).toHaveBeenCalledOnce()
  })

  test('retries the exact historical generated run with its refreshed URL after current selection changes', async () => {
    const fixture = await createFixture()
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, 'run-upstream-old'),
      expectedRevision: fixture.workflow.revision,
    })
    const staleOldUrl = 'https://expired.example.com/upstream-old.mp4'
    const historicalOldUpstream = createGeneratedUpstreamRun(workflow, 'run-upstream-old', staleOldUrl)
    const source = createGeneratedDownstreamSourceRun(workflow, 'run-downstream-source', historicalOldUpstream)
    const refreshedOldUrl = 'https://cdn.example.com/upstream-old-refreshed.mp4'
    const oldUpstream = {
      ...historicalOldUpstream,
      output: { ...historicalOldUpstream.output!, videoUrl: refreshedOldUrl },
    }
    const newUrl = 'https://cdn.example.com/upstream-new.mp4'
    const newUpstream = createGeneratedUpstreamRun(workflow, 'run-upstream-new', newUrl, '2026-07-12T10:03:00.000Z')
    await fixture.repository.saveRun(oldUpstream)
    await fixture.repository.saveRun(source)
    await fixture.repository.saveRun(newUpstream)
    const selected = await fixture.repository.selectRun({
      workflowId: workflow.id,
      nodeId: 'video-1',
      runId: newUpstream.id,
      expectedRevision: workflow.revision,
    })
    const getRunSpy = vi.spyOn(fixture.repository, 'getRun')
    const listRunsSpy = vi.spyOn(fixture.repository, 'listRuns')
    const runner = fixture.createRunner(['run-downstream-retry-old'])
    const historicalReference = source.inputSnapshot.references[0]!
    if (!isWorkflowRunInputReference(historicalReference)) {
      throw new Error('Expected a historical generated-run reference.')
    }
    expect(historicalReference.resolvedUrl).toBe(staleOldUrl)

    const retried = await runner.retryRun({
      workflowId: selected.id,
      runId: source.id,
      expectedRevision: selected.revision,
      commandId: 'command-retry-exact-old',
    })

    const retriedReference = retried.inputSnapshot.references[0]!
    expect(retriedReference).toEqual({
      ...historicalReference,
      resolvedUrl: refreshedOldUrl,
    })
    const { resolvedUrl: _retriedUrl, ...retriedIdentity } = retriedReference as typeof retriedReference & {
      resolvedUrl: string
    }
    const { resolvedUrl: _historicalUrl, ...historicalIdentity } = historicalReference
    expect(retriedIdentity).toEqual(historicalIdentity)
    expect(referenceUrls(retried.request)).toEqual([refreshedOldUrl])
    expect(referenceUrls(fixture.createTaskMock.mock.calls[0]![0])).toEqual([refreshedOldUrl])
    expect(getRunSpy).toHaveBeenCalledWith(workflow.id, oldUpstream.id)
    expect(getRunSpy).not.toHaveBeenCalledWith(workflow.id, newUpstream.id)
    expect(listRunsSpy.mock.calls.filter(([, nodeId]) => nodeId === 'video-1')).toEqual([])
    expect(fixture.probeMock).toHaveBeenCalledExactlyOnceWith(refreshedOldUrl)
    const persistedRetry = await fixture.repository.getRun(workflow.id, retried.id)
    if (persistedRetry.mediaKind === 'image') {
      throw new Error('Expected persisted video retry.')
    }
    expect(persistedRetry.inputSnapshot.references[0]).toEqual({
      ...historicalReference,
      resolvedUrl: refreshedOldUrl,
    })
    expect(referenceUrls(persistedRetry.request)).toEqual([refreshedOldUrl])
    expect(fixture.createTaskMock).toHaveBeenCalledOnce()
  })

  test('retries a historical generated run after its upstream workflow node is deleted', async () => {
    const fixture = await createFixture()
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, 'run-upstream-deleted-node'),
      expectedRevision: fixture.workflow.revision,
    })
    const upstreamUrl = 'https://cdn.example.com/upstream-deleted-node.mp4'
    const upstream = createGeneratedUpstreamRun(workflow, 'run-upstream-deleted-node', upstreamUrl)
    const source = createGeneratedDownstreamSourceRun(workflow, 'run-downstream-before-node-delete', upstream)
    await fixture.repository.saveRun(upstream)
    await fixture.repository.saveRun(source)
    const withoutUpstream = await fixture.repository.saveWorkflow({
      workflow: {
        ...workflow,
        nodes: workflow.nodes.filter((node) => node.id !== 'video-1'),
        edges: workflow.edges.filter((edge) => edge.sourceNodeId !== 'video-1' && edge.targetNodeId !== 'video-1'),
      },
      expectedRevision: workflow.revision,
    })
    const runner = fixture.createRunner(['run-downstream-after-node-delete'])

    const retried = await runner.retryRun({
      workflowId: withoutUpstream.id,
      runId: source.id,
      expectedRevision: withoutUpstream.revision,
      commandId: 'command-retry-after-upstream-node-delete',
    })

    expect(referenceUrls(retried.request)).toEqual([upstreamUrl])
    expect(retried.inputSnapshot.references[0]).toMatchObject({
      nodeId: 'video-1',
      source: { workflowId: workflow.id, runId: upstream.id },
      resolvedUrl: upstreamUrl,
    })
    expect(referenceUrls(fixture.createTaskMock.mock.calls[0]![0])).toEqual([upstreamUrl])
    expect(fixture.probeMock).toHaveBeenCalledExactlyOnceWith(upstreamUrl)
    expect(fixture.createTaskMock).toHaveBeenCalledOnce()
  })

  test('preserves historical mixed generated and stable Video order during Retry', async () => {
    const fixture = await createFixture()
    const stableAsset = activeAsset('retry-stable-video', 'https://expired.example.com/retry-stable-video.mp4', {
      assetType: 'Video',
    })
    const generated = withGeneratedVideoReference(fixture.workflow, 'run-upstream-retry-mixed')
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withStableVideoReferenceToDownstream(generated, stableAsset, stableAsset.url!, 1),
      expectedRevision: fixture.workflow.revision,
    })
    const generatedUrl = 'https://cdn.example.com/upstream-retry-mixed.mp4'
    const upstream = createGeneratedUpstreamRun(workflow, 'run-upstream-retry-mixed', generatedUrl)
    const source = createGeneratedDownstreamSourceRun(workflow, 'run-downstream-retry-mixed-source', upstream)
    await fixture.repository.saveRun(upstream)
    await fixture.repository.saveRun(source)
    const stableUrl = 'https://fresh.example.com/retry-stable-video.mp4'
    fixture.getAssetMock.mockResolvedValue(activeAsset('retry-stable-video', stableUrl, { assetType: 'Video' }))
    const runner = fixture.createRunner(['run-downstream-retry-mixed-next'])

    const retried = await runner.retryRun({
      workflowId: workflow.id,
      runId: source.id,
      expectedRevision: workflow.revision,
      commandId: 'command-retry-generated-stable-order',
    })

    expect(
      retried.inputSnapshot.references.map((reference) =>
        'resolvedUrl' in reference ? reference.resolvedUrl : undefined,
      ),
    ).toEqual([generatedUrl, stableUrl])
    expect(referenceUrls(retried.request)).toEqual([generatedUrl, stableUrl])
    expect(referenceUrls(fixture.createTaskMock.mock.calls[0]![0])).toEqual([generatedUrl, stableUrl])
    expect(fixture.probeMock).toHaveBeenCalledExactlyOnceWith(generatedUrl)
    expect(fixture.createTaskMock).toHaveBeenCalledOnce()
  })

  test.each([
    { failure: 'missing upstream run' },
    { failure: 'wrong upstream workflow' },
    { failure: 'wrong upstream node' },
    { failure: 'mismatched historical content identity' },
    { failure: 'failed upstream run' },
    { failure: 'local-only upstream output' },
    { failure: 'remote-expired upstream output' },
    { failure: 'relative upstream URL' },
    { failure: 'local path upstream URL' },
  ])('rejects generated Retry with $failure before creating a new run', async ({ failure }) => {
    const fixture = await createFixture()
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, 'run-upstream-retry-failure'),
      expectedRevision: fixture.workflow.revision,
    })
    const upstream = createGeneratedUpstreamRun(
      workflow,
      'run-upstream-retry-failure',
      'https://cdn.example.com/upstream-retry-failure.mp4',
    )
    const cleanSource = createGeneratedDownstreamSourceRun(workflow, 'run-downstream-retry-failure-source', upstream)
    let persistedUpstream: WorkflowNodeRun | undefined = upstream
    let source = cleanSource

    if (failure === 'missing upstream run') {
      persistedUpstream = undefined
    } else if (failure === 'wrong upstream workflow') {
      source = {
        ...source,
        inputSnapshot: {
          ...source.inputSnapshot,
          references: source.inputSnapshot.references.map((reference) =>
            isWorkflowRunInputReference(reference) && reference.mediaType === 'Video'
              ? {
                  ...reference,
                  source: { ...reference.source, workflowId: 'workflow-other' },
                }
              : reference,
          ),
        },
      }
    } else if (failure === 'wrong upstream node') {
      persistedUpstream = { ...upstream, nodeId: 'video-other' }
    } else if (failure === 'mismatched historical content identity') {
      const mismatchedInputSnapshot = {
        ...source.inputSnapshot,
        references: source.inputSnapshot.references.map((reference) =>
          isWorkflowRunInputReference(reference)
            ? { ...reference, contentIdentity: 'workflow-run:malformed:identity' }
            : reference,
        ),
      }
      source = {
        ...source,
        inputSnapshot: mismatchedInputSnapshot,
        inputFingerprint: getWorkflowInputFingerprint(mismatchedInputSnapshot),
      }
    } else if (failure === 'failed upstream run') {
      persistedUpstream = { ...upstream, status: 'failed' }
    } else if (failure === 'local-only upstream output') {
      persistedUpstream = {
        ...upstream,
        output: {
          availability: 'available',
          localFilePath: 'C:\\video\\retry-local-only.mp4',
          localFileUrl: 'file:///C:/video/retry-local-only.mp4',
          createdAt: upstream.output!.createdAt,
        },
      }
    } else if (failure === 'remote-expired upstream output') {
      persistedUpstream = {
        ...upstream,
        output: { ...upstream.output!, availability: 'remote_expired' },
      }
    } else if (failure === 'relative upstream URL') {
      persistedUpstream = {
        ...upstream,
        output: { ...upstream.output!, videoUrl: './relative/retry.mp4' },
      }
    } else if (failure === 'local path upstream URL') {
      persistedUpstream = {
        ...upstream,
        output: { ...upstream.output!, videoUrl: 'C:\\video\\retry.mp4' },
      }
    }

    if (persistedUpstream) {
      await fixture.repository.saveRun(persistedUpstream)
    }
    if (failure === 'wrong upstream workflow') {
      await fixture.repository.saveRun(cleanSource)
    } else {
      await fixture.repository.saveRun(source)
    }
    const originalGetRun = fixture.repository.getRun.bind(fixture.repository)
    const getRunSpy =
      failure === 'wrong upstream workflow'
        ? vi
            .spyOn(fixture.repository, 'getRun')
            .mockImplementation(async (workflowId, runId) =>
              workflowId === workflow.id && runId === cleanSource.id ? source : originalGetRun(workflowId, runId),
            )
        : vi.spyOn(fixture.repository, 'getRun')
    const baselineRuns = await fixture.repository.listRuns(workflow.id)
    const runner = fixture.createRunner(['run-retry-failure-must-not-exist'])

    await expect(
      runner.retryRun({
        workflowId: workflow.id,
        runId: cleanSource.id,
        expectedRevision: workflow.revision,
        commandId: `command-retry-failure-${failure}`,
      }),
    ).rejects.toBeInstanceOf(Error)

    const upstreamReads = getRunSpy.mock.calls.filter(([, runId]) => runId === upstream.id)
    if (failure === 'wrong upstream workflow') {
      expect(upstreamReads).toEqual([])
    } else {
      expect(upstreamReads).toEqual([[workflow.id, upstream.id]])
    }
    await expect(fixture.repository.listRuns(workflow.id)).resolves.toEqual(baselineRuns)
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    expect(fixture.probeMock).not.toHaveBeenCalled()
  })

  test('rejects generated Retry before persistence when its historical URL fails the probe', async () => {
    const fixture = await createFixture()
    const workflow = await fixture.repository.saveWorkflow({
      workflow: withGeneratedVideoReference(fixture.workflow, 'run-upstream-retry-probe'),
      expectedRevision: fixture.workflow.revision,
    })
    const upstream = createGeneratedUpstreamRun(
      workflow,
      'run-upstream-retry-probe',
      'https://cdn.example.com/upstream-retry-probe.mp4',
    )
    const source = createGeneratedDownstreamSourceRun(workflow, 'run-downstream-retry-probe-source', upstream)
    await fixture.repository.saveRun(upstream)
    await fixture.repository.saveRun(source)
    const baselineRuns = await fixture.repository.listRuns(workflow.id)
    const probeError = new WorkflowRemoteReferenceProbeError('remote_probe_unreachable')
    fixture.probeMock.mockRejectedValue(probeError)
    const runner = fixture.createRunner(['run-retry-probe-must-not-exist'])

    await expect(
      runner.retryRun({
        workflowId: workflow.id,
        runId: source.id,
        expectedRevision: workflow.revision,
        commandId: 'command-retry-probe-failure',
      }),
    ).rejects.toBe(probeError)

    expect(fixture.probeMock).toHaveBeenCalledExactlyOnceWith(upstream.output!.videoUrl!)
    await expect(fixture.repository.listRuns(workflow.id)).resolves.toEqual(baselineRuns)
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
  })

  test.each([
    {
      corruption: 'per-role count mismatch',
      mutate: (source: WorkflowNodeRun): WorkflowNodeRun => ({
        ...source,
        request: {
          ...source.request,
          content: source.request.content.filter((item) => item.type !== 'video_url'),
        },
      }),
    },
    {
      corruption: 'wrong request type and role',
      mutate: (source: WorkflowNodeRun): WorkflowNodeRun => ({
        ...source,
        request: {
          ...source.request,
          content: source.request.content.map((item) =>
            item.type === 'video_url'
              ? {
                  type: 'image_url' as const,
                  image_url: { url: item.video_url.url },
                  role: 'reference_image' as const,
                  assetType: 'Image' as const,
                }
              : item,
          ),
        },
      }),
    },
    {
      corruption: 'extra request item',
      mutate: (source: WorkflowNodeRun): WorkflowNodeRun => ({
        ...source,
        request: {
          ...source.request,
          content: [
            ...source.request.content,
            {
              type: 'image_url' as const,
              image_url: { url: 'https://unexpected.example.com/extra.png' },
              role: 'reference_image' as const,
              assetType: 'Image' as const,
            },
          ],
        },
      }),
    },
    {
      corruption: 'wrong request assetType',
      mutate: (source: WorkflowNodeRun): WorkflowNodeRun => ({
        ...source,
        request: {
          ...source.request,
          content: source.request.content.map((item) =>
            item.type === 'video_url' ? ({ ...item, assetType: 'Image' } as unknown as typeof item) : item,
          ),
        },
      }),
    },
  ])('rejects historical Retry with $corruption before coordinator submission', async ({ corruption, mutate }) => {
    const fixture = await createFixture()
    const assets = [
      activeAsset('alignment-image', 'https://fresh.example.com/alignment-image.png'),
      activeAsset('alignment-video', 'https://fresh.example.com/alignment-video.mp4', {
        assetType: 'Video',
      }),
      activeAsset('alignment-audio', 'https://fresh.example.com/alignment-audio.mp3', {
        assetType: 'Audio',
      }),
    ] as const
    let workflow = await fixture.repository.getWorkflow(fixture.workflow.id)
    workflow = withReferenceAsset(workflow, assets[0], assets[0].url!, 0)
    workflow = withReferenceAsset(workflow, assets[1], assets[1].url!, 0)
    workflow = withReferenceAsset(workflow, assets[2], assets[2].url!, 0)
    const saved = await fixture.repository.saveWorkflow({
      workflow,
      expectedRevision: fixture.workflow.revision,
    })
    const corruptSource = mutate(
      createSucceededRunFromWorkflow(saved, `run-corrupt-${corruption.replace(/\s+/g, '-')}`),
    )
    await fixture.repository.saveRun(corruptSource)
    const assetsById = new Map(assets.map((asset) => [asset.id, asset]))
    fixture.getAssetMock.mockImplementation(async (_config, assetId) => {
      const asset = assetsById.get(assetId)
      if (!asset) throw new Error(`Unexpected asset lookup: ${assetId}`)
      return asset
    })
    const runner = fixture.createRunner(['run-corrupt-retry-must-not-be-created'])

    await expect(
      runner.retryRun({
        workflowId: saved.id,
        runId: corruptSource.id,
        expectedRevision: saved.revision,
        commandId: `retry-${corruptSource.commandId}`,
      }),
    ).rejects.toThrow(/snapshot\/request reference alignment/i)

    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(saved.id)).resolves.toHaveLength(1)
  })

  test('rejects an audio-only First Run before lookup, run creation, or coordinator submission', async () => {
    const fixture = await createFixture()
    const audio = activeAsset('audio-only-first-run', 'https://fresh.example.com/audio-only.mp3', {
      assetType: 'Audio',
    })
    const draft = withReferenceAsset(await fixture.repository.getWorkflow(fixture.workflow.id), audio, audio.url!, 0)
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    const runner = fixture.createRunner(['run-audio-only-must-not-exist'])

    await expect(
      runner.runNode({
        workflowId: saved.id,
        nodeId: 'video-1',
        expectedRevision: saved.revision,
        commandId: 'command-audio-only-first-run',
      }),
    ).rejects.toMatchObject({ code: 'audio_requires_visual_reference' })

    expect(fixture.getAssetMock).not.toHaveBeenCalled()
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    await expect(fixture.repository.listRuns(saved.id)).resolves.toEqual([])
  })

  test('rejects a historical audio-only Retry with the stable validation code and creates no run', async () => {
    const fixture = await createFixture()
    const historical: WorkflowNodeRun = {
      ...createSubmittingRun(fixture.workflow, 'run-historical-audio-only', 'command-historical-audio-only'),
      status: 'failed',
      inputSnapshot: {
        ...createSubmittingRun(fixture.workflow, 'unused-audio-only-snapshot', 'unused-audio-only-snapshot')
          .inputSnapshot,
        references: [
          {
            nodeId: 'audio-historical',
            assetId: 'historical-audio',
            contentIdentity: 'asset://historical-audio',
            resolvedUrl: 'https://expired.example.com/historical-audio.mp3',
            order: 0,
            mediaType: 'Audio',
            role: 'reference_audio',
          },
        ],
      },
      request: {
        ...createSubmittingRun(fixture.workflow, 'unused-audio-only-request', 'unused-audio-only-request').request,
        mode: 'reference',
        content: [
          { type: 'text', text: 'First prompt' },
          {
            type: 'audio_url',
            audio_url: { url: 'https://expired.example.com/historical-audio.mp3' },
            role: 'reference_audio',
            assetType: 'Audio',
          },
        ],
      },
      completedAt: '2026-07-12T10:00:02.000Z',
    }
    const runsDirectory = join(fixture.repository.workflowRunsDirectory, encodeURIComponent(fixture.workflow.id))
    await mkdir(runsDirectory, { recursive: true })
    await writeFile(
      join(runsDirectory, `${encodeURIComponent(historical.id)}.json`),
      JSON.stringify({ version: 1, run: historical, private: {} }, null, 2),
      'utf8',
    )
    const filesBefore = await readdir(runsDirectory)
    const runner = fixture.createRunner(['run-historical-audio-only-retry-must-not-exist'])

    await expect(
      runner.retryRun({
        workflowId: fixture.workflow.id,
        runId: historical.id,
        expectedRevision: fixture.workflow.revision,
        commandId: 'command-retry-historical-audio-only',
      }),
    ).rejects.toThrow(/audio_requires_visual_reference/)

    expect(fixture.getAssetMock).not.toHaveBeenCalled()
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
    await expect(readdir(runsDirectory)).resolves.toEqual(filesBefore)
  })

  test('refreshes retry identity, URL, provider fingerprint, request, snapshot, and input fingerprint together', async () => {
    const submittedRequests: WorkflowNodeRun['request'][] = []
    const fixture = await createFixture(async (request) => {
      submittedRequests.push(structuredClone(request))
      return createTask(`task-shared-resolver-${submittedRequests.length}`, 'succeeded', {
        completedAt: `2026-07-12T10:00:0${submittedRequests.length}.000Z`,
      })
    })
    const initialAsset = activeAsset('shared-resolver-asset', 'https://fresh.example.com/shared-resolver-v1.png', {
      assetUrl: 'asset://shared-resolver-asset/content-v1',
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      assetCache: { ...data.assetCache, items: [initialAsset] },
    }))
    const draft = withReferenceImage(
      await fixture.repository.getWorkflow(fixture.workflow.id),
      activeAsset('shared-resolver-asset', 'https://expired.example.com/shared-resolver.png', {
        assetUrl: 'asset://shared-resolver-asset/stale-draft-content',
      }),
      'https://expired.example.com/shared-resolver.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow: draft,
      expectedRevision: fixture.workflow.revision,
    })
    const runner = fixture.createRunner(['run-shared-resolver-source', 'run-shared-resolver-retry'])
    fixture.getAssetMock.mockResolvedValueOnce(initialAsset)
    const source = await runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-shared-resolver-source',
    })
    const refreshedAsset = activeAsset(initialAsset.id, 'https://fresh.example.com/shared-resolver-v2.png', {
      assetUrl: 'asset://shared-resolver-asset/content-v2',
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      assetCache: { ...data.assetCache, items: [refreshedAsset] },
      mediaProviderProfiles: data.mediaProviderProfiles.map((profile) =>
        profile.id === TEST_VIDEO_PROVIDER_ID
          ? {
              ...profile,
              baseUrl: 'https://current-retry-provider.example.com',
              credentialId: CURRENT_RETRY_CREDENTIAL_ID,
            }
          : profile,
      ),
    }))
    fixture.getAssetMock.mockResolvedValueOnce(refreshedAsset)

    const retried = await runner.retryRun({
      workflowId: saved.id,
      runId: source.id,
      expectedRevision: saved.revision,
      commandId: 'command-shared-resolver-retry',
    })

    expect(source.inputSnapshot.references[0]).toMatchObject({
      contentIdentity: initialAsset.assetUrl,
      resolvedUrl: initialAsset.url,
    })
    expect(retried.inputSnapshot.references[0]).toMatchObject({
      assetId: refreshedAsset.id,
      contentIdentity: refreshedAsset.assetUrl,
      resolvedUrl: refreshedAsset.url,
    })
    expect(retried.inputSnapshot.providerProfileFingerprint).not.toBe(source.inputSnapshot.providerProfileFingerprint)
    expect(retried.inputFingerprint).not.toBe(source.inputFingerprint)
    expect(imageUrls(retried.request)).toEqual([refreshedAsset.url])
    expect(submittedRequests[1]).toEqual(retried.request)
    await expect(fixture.repository.getRun(saved.id, retried.id)).resolves.toEqual(retried)
    expect(fixture.getAssetMock).toHaveBeenCalledTimes(2)
    expect(fixture.getAssetMock.mock.calls.map((call) => call[1])).toEqual([initialAsset.id, refreshedAsset.id])
  })

  test('authoritatively re-resolves every first-run and retry reference even when cache has an old URL', async () => {
    const submittedRequests: WorkflowNodeRun['request'][] = []
    const fixture = await createFixture(async (request) => {
      submittedRequests.push(structuredClone(request))
      return createTask(`task-retry-assets-${submittedRequests.length}`, 'succeeded', {
        completedAt: `2026-07-12T10:00:0${submittedRequests.length}.000Z`,
      })
    })
    const cached = activeAsset('cached-asset', 'https://expired.example.com/cached.png')
    const currentCached = activeAsset('cached-asset', 'https://fresh.example.com/cached.png')
    const uncached = activeAsset('uncached-asset', 'https://fresh.example.com/uncached.png')
    await fixture.dataStore.transact((data) => ({
      ...data,
      assetCache: { ...data.assetCache, items: [cached] },
    }))
    let workflow = await fixture.repository.getWorkflow(fixture.workflow.id)
    workflow = withReferenceImage(
      withReferenceImage(workflow, cached, 'https://expired.example.com/cached.png'),
      uncached,
      'https://expired.example.com/uncached.png',
    )
    const secondEdge = workflow.edges.find((edge) => edge.id === 'edge-uncached-asset')
    workflow = {
      ...workflow,
      edges: workflow.edges.map((edge) => (edge === secondEdge ? { ...edge, order: 1 } : edge)),
    }
    const saved = await fixture.repository.saveWorkflow({
      workflow,
      expectedRevision: fixture.workflow.revision,
    })
    fixture.getAssetMock.mockImplementation(async (_config, assetId) => {
      if (assetId === currentCached.id) return currentCached
      if (assetId === uncached.id) return uncached
      throw new Error(`Unexpected asset lookup: ${assetId}`)
    })
    const runner = fixture.createRunner(['run-retry-assets-source', 'run-retry-assets-next'])
    const source = await runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-retry-assets-source',
    })

    const retried = await runner.retryRun({
      workflowId: saved.id,
      runId: source.id,
      expectedRevision: saved.revision,
      commandId: 'command-retry-assets-next',
    })

    expect(imageUrls(source.request)).toEqual([
      'https://fresh.example.com/cached.png',
      'https://fresh.example.com/uncached.png',
    ])
    expect(imageUrls(retried.request)).toEqual([
      'https://fresh.example.com/cached.png',
      'https://fresh.example.com/uncached.png',
    ])
    expect(
      retried.inputSnapshot.references.map((reference) => ('assetId' in reference ? reference.assetId : undefined)),
    ).toEqual(['cached-asset', 'uncached-asset'])
    expect(
      retried.inputSnapshot.references.map((reference) =>
        'resolvedUrl' in reference ? reference.resolvedUrl : undefined,
      ),
    ).toEqual(imageUrls(retried.request))
    expect(retried.inputFingerprint).toBe(source.inputFingerprint)
    expect(fixture.getAssetMock).toHaveBeenCalledTimes(4)
    expect(fixture.getAssetMock).toHaveBeenNthCalledWith(
      1,
      { baseUrl: '', apiKey: '' },
      'cached-asset',
    )
    expect(fixture.getAssetMock).toHaveBeenNthCalledWith(
      2,
      { baseUrl: '', apiKey: '' },
      'uncached-asset',
    )
    expect(fixture.getAssetMock).toHaveBeenNthCalledWith(
      3,
      { baseUrl: '', apiKey: '' },
      'cached-asset',
    )
    expect(fixture.getAssetMock).toHaveBeenNthCalledWith(
      4,
      { baseUrl: '', apiKey: '' },
      'uncached-asset',
    )
    expect(imageUrls(submittedRequests[1]!)).toEqual(imageUrls(retried.request))
  })

  test.each([
    ['missing', undefined],
    ['inactive', activeAsset('unavailable-asset', 'https://fresh.example.com/inactive.png', { status: 'Failed' })],
    ['wrong type', activeAsset('unavailable-asset', 'https://fresh.example.com/video.mp4', { assetType: 'Video' })],
  ])('blocks retry when the stable asset is %s before coordinator submission', async (_case, resolvedAsset) => {
    const fixture = await createFixture(async () =>
      createTask('task-retry-unavailable-source', 'succeeded', {
        completedAt: '2026-07-12T10:00:03.000Z',
      }),
    )
    let workflow = await fixture.repository.getWorkflow(fixture.workflow.id)
    workflow = withReferenceImage(
      workflow,
      activeAsset('unavailable-asset', 'https://expired.example.com/reference.png'),
      'https://expired.example.com/reference.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow,
      expectedRevision: fixture.workflow.revision,
    })
    const runner = fixture.createRunner(['run-retry-unavailable-source', 'run-retry-unavailable-next'])
    const source = await runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-retry-unavailable-source',
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      assetCache: { ...data.assetCache, items: [] },
    }))
    if (resolvedAsset) {
      fixture.getAssetMock.mockResolvedValueOnce(resolvedAsset)
    } else {
      fixture.getAssetMock.mockRejectedValueOnce(new Error('asset_get_failed'))
    }

    await expect(
      runner.retryRun({
        workflowId: saved.id,
        runId: source.id,
        expectedRevision: saved.revision,
        commandId: `command-retry-unavailable-${_case}`,
      }),
    ).rejects.toThrow(/asset|素材/i)

    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
    await expect(fixture.repository.listRuns(saved.id)).resolves.toHaveLength(1)
  })

  test('rechecks the workflow revision after retry asset lookup', async () => {
    const fixture = await createFixture(async () =>
      createTask('task-retry-recheck-source', 'succeeded', {
        completedAt: '2026-07-12T10:00:03.000Z',
      }),
    )
    let workflow = await fixture.repository.getWorkflow(fixture.workflow.id)
    workflow = withReferenceImage(
      workflow,
      activeAsset('lookup-asset', 'https://expired.example.com/reference.png'),
      'https://expired.example.com/reference.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow,
      expectedRevision: fixture.workflow.revision,
    })
    const runner = fixture.createRunner(['run-retry-recheck-source', 'run-retry-recheck-next'])
    const source = await runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-retry-recheck-source',
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      assetCache: { ...data.assetCache, items: [] },
    }))
    const lookup = createDeferred<AssetItem>()
    fixture.getAssetMock.mockImplementationOnce(() => lookup.promise)
    const retry = runner.retryRun({
      workflowId: saved.id,
      runId: source.id,
      expectedRevision: saved.revision,
      commandId: 'command-retry-recheck-next',
    })
    await vi.waitFor(() => expect(fixture.getAssetMock).toHaveBeenCalledTimes(2))
    const latest = await fixture.repository.getWorkflow(saved.id)
    await fixture.repository.saveWorkflow({
      workflow: withPrompt(latest, 'Changed while retry asset lookup was in flight'),
      expectedRevision: latest.revision,
    })
    lookup.resolve(activeAsset('lookup-asset', 'https://fresh.example.com/reference.png'))

    await expect(retry).rejects.toBeInstanceOf(StaleWorkflowRevisionError)
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
    await expect(fixture.repository.listRuns(saved.id)).resolves.toHaveLength(1)
  })

  test('rechecks active-run admission after retry asset lookup', async () => {
    const fixture = await createFixture(async () =>
      createTask('task-retry-active-lookup-source', 'succeeded', {
        completedAt: '2026-07-12T10:00:03.000Z',
      }),
    )
    let workflow = await fixture.repository.getWorkflow(fixture.workflow.id)
    workflow = withReferenceImage(
      workflow,
      activeAsset('active-lookup-asset', 'https://expired.example.com/reference.png'),
      'https://expired.example.com/reference.png',
    )
    const saved = await fixture.repository.saveWorkflow({
      workflow,
      expectedRevision: fixture.workflow.revision,
    })
    const runner = fixture.createRunner(['run-retry-active-lookup-source', 'run-retry-active-lookup-next'])
    const source = await runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-retry-active-lookup-source',
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      assetCache: { ...data.assetCache, items: [] },
    }))
    fixture.getAssetMock.mockImplementationOnce(async () => {
      await fixture.repository.saveRun(
        createSubmittingRun(saved, 'run-created-during-asset-lookup', 'command-created-during-lookup'),
      )
      return activeAsset('active-lookup-asset', 'https://fresh.example.com/reference.png')
    })

    await expect(
      runner.retryRun({
        workflowId: saved.id,
        runId: source.id,
        expectedRevision: saved.revision,
        commandId: 'command-retry-active-lookup-next',
      }),
    ).rejects.toBeInstanceOf(ActiveWorkflowRunError)

    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
    await expect(fixture.repository.listRuns(saved.id)).resolves.toHaveLength(2)
  })

  test('revalidates retry settings against the current provider model configuration', async () => {
    const fixture = await createFixture(async () =>
      createTask('task-retry-provider-source', 'succeeded', {
        completedAt: '2026-07-12T10:00:03.000Z',
      }),
    )
    const latest = await fixture.repository.getWorkflow(fixture.workflow.id)
    const saved = await fixture.repository.saveWorkflow({
      workflow: {
        ...latest,
        nodes: latest.nodes.map((node) =>
          node.type === 'video_generation' ? { ...node, data: { ...node.data, resolution: '1080p' } } : node,
        ),
      },
      expectedRevision: latest.revision,
    })
    const runner = fixture.createRunner(['run-retry-provider-source', 'run-retry-provider-next'])
    const source = await runner.runNode({
      workflowId: saved.id,
      nodeId: 'video-1',
      expectedRevision: saved.revision,
      commandId: 'command-retry-provider-source',
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      mediaProviderProfiles: data.mediaProviderProfiles.map((profile) =>
        profile.id === TEST_VIDEO_PROVIDER_ID
          ? {
              ...profile,
              modelConfigs: profile.modelConfigs.map((model) =>
                model.mediaKind === 'video' && model.upstreamModel === source.request.model
                  ? {
                      ...model,
                      capabilities: {
                        ...model.capabilities,
                        supportedResolutions: ['480p', '720p'],
                      },
                    }
                  : model,
              ),
            }
          : profile,
      ),
    }))

    await expect(
      runner.retryRun({
        workflowId: saved.id,
        runId: source.id,
        expectedRevision: saved.revision,
        commandId: 'command-retry-provider-next',
      }),
    ).rejects.toThrow(/does not support 1080p/i)

    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
    await expect(fixture.repository.listRuns(saved.id)).resolves.toHaveLength(1)
  })

  test('deduplicates snapshot retry delivery across restart and rejects command reuse for another source', async () => {
    let taskIndex = 0
    const fixture = await createFixture(async () => {
      taskIndex += 1
      return createTask(`task-retry-command-${taskIndex}`, 'succeeded', {
        completedAt: `2026-07-12T10:00:0${taskIndex}.000Z`,
      })
    })
    const firstRunner = fixture.createRunner(['run-source-a', 'run-source-b', 'run-retry-a'])
    const sourceA = await firstRunner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-source-a',
    })
    const sourceB = await firstRunner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-source-b',
    })
    const request = {
      workflowId: fixture.workflow.id,
      runId: sourceA.id,
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-retry-delivery',
    }

    const first = await firstRunner.retryRun(request)
    const duplicate = await firstRunner.retryRun(request)
    expect(duplicate).toEqual(first)
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(3)
    firstRunner.dispose()

    const restartedRunner = fixture.createRunner(['run-must-not-be-created'])
    await expect(restartedRunner.retryRun(request)).resolves.toEqual(first)
    await expect(restartedRunner.retryRun({ ...request, runId: sourceB.id })).rejects.toBeInstanceOf(
      CommandIdConflictError,
    )
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(3)
    await expect(fixture.repository.listRuns(fixture.workflow.id)).resolves.toHaveLength(3)
    restartedRunner.dispose()
  })

  test('rejects snapshot retry at a stale workflow revision before task submission', async () => {
    const fixture = await createFixture(async () =>
      createTask('task-retry-stale', 'succeeded', {
        completedAt: '2026-07-12T10:00:03.000Z',
      }),
    )
    const runner = fixture.createRunner(['run-source-stale', 'run-retry-stale'])
    const source = await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-source-stale',
    })

    await expect(
      runner.retryRun({
        workflowId: fixture.workflow.id,
        runId: source.id,
        expectedRevision: fixture.workflow.revision - 1,
        commandId: 'command-retry-stale',
      }),
    ).rejects.toBeInstanceOf(StaleWorkflowRevisionError)

    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
    await expect(fixture.repository.listRuns(fixture.workflow.id)).resolves.toHaveLength(1)
  })

  test('blocks snapshot retry while the source node has a non-terminal run', async () => {
    let taskIndex = 0
    const fixture = await createFixture(async () => {
      taskIndex += 1
      return createTask(
        `task-retry-active-${taskIndex}`,
        taskIndex === 1 ? 'succeeded' : 'queued',
        taskIndex === 1 ? { completedAt: '2026-07-12T10:00:03.000Z' } : {},
      )
    })
    const runner = fixture.createRunner(['run-source-active', 'run-current-active', 'run-retry-blocked'])
    const source = await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-source-active',
    })
    await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-current-active',
    })

    await expect(
      runner.retryRun({
        workflowId: fixture.workflow.id,
        runId: source.id,
        expectedRevision: fixture.workflow.revision,
        commandId: 'command-retry-blocked',
      }),
    ).rejects.toBeInstanceOf(ActiveWorkflowRunError)

    expect(fixture.createTaskMock).toHaveBeenCalledTimes(2)
    await expect(fixture.repository.listRuns(fixture.workflow.id)).resolves.toHaveLength(2)
  })

  test('submits a workflow origin containing project, workflow, node, and run IDs', async () => {
    const fixture = await createFixture(async (_request, origin) => createTask('task-origin', 'queued', { origin }))
    const runner = fixture.createRunner(['run-origin'])

    await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-origin',
    })

    expect(fixture.createTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({ prompt: 'First prompt' }),
      {
        kind: 'workflow',
        projectId: fixture.workflow.projectId,
        workflowId: fixture.workflow.id,
        nodeId: 'video-1',
        runId: 'run-origin',
      } satisfies VideoTaskOrigin,
      {
        tokenEstimateSnapshot: expect.objectContaining({
          draftMode: 'off',
        }),
      },
    )
  })

  test('keeps a paid task recoverable when its first local binding write fails', async () => {
    let submittedTask: VideoTask | undefined
    const fixture = await createFixture(async (_request, origin) => {
      submittedTask = createTask('task-repair', 'queued', { origin })
      return submittedTask
    })
    const runner = fixture.createRunner(['run-repair'])
    const bindingError = new Error('simulated binding write failure')
    const updateRun = fixture.repository.updateRun.bind(fixture.repository)
    let updateCount = 0
    const updateRunSpy = vi
      .spyOn(fixture.repository, 'updateRun')
      .mockImplementation(async (workflowId, runId, update) => {
        updateCount += 1
        if (updateCount === 2) {
          throw bindingError
        }
        return updateRun(workflowId, runId, update)
      })

    await expect(
      runner.runNode({
        workflowId: fixture.workflow.id,
        nodeId: 'video-1',
        expectedRevision: fixture.workflow.revision,
        commandId: 'command-repair',
      }),
    ).rejects.toBe(bindingError)

    const recoverableRun = await fixture.repository.getRun(fixture.workflow.id, 'run-repair')
    expect(recoverableRun.status).toBe('submitting')
    expect(recoverableRun).not.toHaveProperty('taskId')
    updateRunSpy.mockRestore()
    expect(submittedTask).toBeDefined()
    await expect(runner.reconcileTask(submittedTask!)).resolves.toMatchObject({
      status: 'queued',
      taskId: 'task-repair',
    })
  })

  test('recovers a crash-window submitting run without resubmitting its paid command', async () => {
    const fixture = await createFixture()
    const commandId = 'command-crash-window'
    const signature = JSON.stringify({
      kind: 'run_node',
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
    })
    await fixture.repository.saveRun(createSubmittingRun(fixture.workflow, 'run-crash-window', commandId), {
      commandSignature: signature,
    })
    const runner = fixture.createRunner(['run-after-recovery'])

    await runner.recoverPersistedRuns()

    const interrupted = await fixture.repository.getRun(fixture.workflow.id, 'run-crash-window')
    expect(interrupted).toMatchObject({
      status: 'interrupted',
      error: { code: 'submission_outcome_unknown' },
    })
    await expect(
      runner.runNode({
        workflowId: fixture.workflow.id,
        nodeId: 'video-1',
        expectedRevision: fixture.workflow.revision,
        commandId,
      }),
    ).resolves.toEqual(interrupted)
    expect(fixture.createTaskMock).not.toHaveBeenCalled()

    await expect(
      runner.runNode({
        workflowId: fixture.workflow.id,
        nodeId: 'video-1',
        expectedRevision: fixture.workflow.revision,
        commandId: 'command-explicit-after-recovery',
      }),
    ).resolves.toMatchObject({ status: 'queued', taskId: 'task-1' })
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
  })

  test('marks a preparing run as preparation interrupted rather than submission ambiguous', async () => {
    const fixture = await createFixture()
    const run = {
      ...createSubmittingRun(fixture.workflow, 'run-preparing-recovery', 'command-preparing-recovery'),
      status: 'preparing' as const,
    }
    await fixture.repository.saveRun(run)
    const runner = fixture.createRunner()
    await runner.recoverPersistedRuns()
    await expect(fixture.repository.getRun(fixture.workflow.id, run.id)).resolves.toMatchObject({
      status: 'interrupted',
      error: { code: 'workflow_preparation_interrupted' },
    })
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
  })

  test('binds a persisted origin task instead of interrupting its crash-window run', async () => {
    const fixture = await createFixture()
    const run = createSubmittingRun(fixture.workflow, 'run-origin-recovery', 'command-origin-recovery')
    await fixture.repository.saveRun(run)
    const persistedTask = createTask('task-origin-recovery', 'queued', {
      origin: {
        kind: 'workflow',
        projectId: fixture.workflow.projectId,
        workflowId: fixture.workflow.id,
        nodeId: run.nodeId,
        runId: run.id,
      },
    })
    await fixture.dataStore.transact((data) => ({
      ...data,
      tasks: [persistedTask],
    }))
    const runner = fixture.createRunner()

    await runner.recoverPersistedRuns()

    await expect(fixture.repository.getRun(fixture.workflow.id, run.id)).resolves.toMatchObject({
      status: 'queued',
      taskId: persistedTask.id,
    })
    expect(fixture.createTaskMock).not.toHaveBeenCalled()
  })

  test('resolves the same failed run for createTask failure before and after restart', async () => {
    const providerFailure = new Error('provider create failed')
    const fixture = await createFixture(async () => {
      throw providerFailure
    })
    const request = {
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-provider-failure',
    }
    const firstRunner = fixture.createRunner(['run-provider-failure'])

    const failed = await firstRunner.runNode(request)
    expect(failed).toMatchObject({
      status: 'failed',
      error: { message: providerFailure.message, type: providerFailure.name },
    })
    firstRunner.dispose()

    const restartedRunner = fixture.createRunner(['run-must-not-submit'])
    await expect(restartedRunner.runNode(request)).resolves.toEqual(failed)
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
  })

  test('copies terminal task output into an immutable run snapshot', async () => {
    const fixture = await createFixture(async () => createTask('task-output', 'running'))
    const runner = fixture.createRunner(['run-output'])
    await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-output',
    })
    const terminalTask = createTask('task-output', 'succeeded', {
      videoUrl: 'https://cdn.example.com/video.mp4',
      localFilePath: 'C:\\videos\\video.mp4',
      localFileUrl: 'file:///C:/videos/video.mp4',
      lastFrameUrl: 'https://cdn.example.com/last-frame.png',
      usage: { totalTokens: 99, completionTokens: 42 },
      completedAt: '2026-07-12T10:00:05.000Z',
    })

    const reconciled = await runner.reconcileTask(terminalTask)

    expect(reconciled).toMatchObject({
      id: 'run-output',
      status: 'succeeded',
      taskId: 'task-output',
      completedAt: terminalTask.completedAt,
      output: {
        availability: 'available',
        videoUrl: terminalTask.videoUrl,
        localFilePath: terminalTask.localFilePath,
        localFileUrl: terminalTask.localFileUrl,
        lastFrameUrl: terminalTask.lastFrameUrl,
        usage: terminalTask.usage,
        createdAt: terminalTask.completedAt,
      },
    })
  })

  test('enriches only terminal output media when a later local-cache event arrives', async () => {
    const fixture = await createFixture(async () => createTask('task-output-enrichment', 'running'))
    const runner = fixture.createRunner(['run-output-enrichment'])
    await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-output-enrichment',
    })
    const remoteOnlyTask = createTask('task-output-enrichment', 'succeeded', {
      videoUrl: 'https://cdn.example.com/terminal.mp4',
      completedAt: '2026-07-12T10:00:05.000Z',
    })
    const terminal = await runner.reconcileTask(remoteOnlyTask)
    const enrichedTask = createTask('task-output-enrichment', 'succeeded', {
      videoUrl: 'https://mutated.example.com/must-not-replace-terminal.mp4',
      localFilePath: 'C:\\videos\\terminal.mp4',
      localFileUrl: 'file:///C:/videos/terminal.mp4',
      lastFrameUrl: 'https://mutated.example.com/must-not-append.png',
      usage: { totalTokens: 999 },
      error: { message: 'must not append terminal error' },
      completedAt: '2026-07-12T11:00:00.000Z',
      updatedAt: '2026-07-12T11:00:01.000Z',
    })

    const enriched = await runner.reconcileTask(enrichedTask)

    expect(terminal).toBeDefined()
    expect(enriched).toBeDefined()
    const terminalRun = terminal!
    const enrichedRun = enriched!
    expect(enrichedRun).toEqual({
      ...terminalRun,
      output: {
        ...terminalRun.output,
        localFilePath: enrichedTask.localFilePath,
        localFileUrl: enrichedTask.localFileUrl,
        availability: 'available',
      },
    })
    expect(enrichedRun.status).toBe('succeeded')
    expect(enrichedRun.completedAt).toBe(remoteOnlyTask.completedAt)
    expect(enrichedRun.updatedAt).toBe(terminalRun.updatedAt)
    expect(enrichedRun.output?.videoUrl).toBe(remoteOnlyTask.videoUrl)
    expect(enrichedRun.output?.lastFrameUrl).toBeUndefined()
    expect(enrichedRun.output?.usage).toBeUndefined()
    expect(enrichedRun.error).toBeUndefined()
  })

  test('copies terminal task errors and reconciles TaskEventBus updates', async () => {
    const fixture = await createFixture(async () => createTask('task-error', 'running'))
    const runner = fixture.createRunner(['run-error'])
    await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-error',
    })
    const failedTask = createTask('task-error', 'failed', {
      error: { code: 'provider_failed', message: 'Provider rejected the request.', type: 'provider' },
      completedAt: '2026-07-12T10:00:06.000Z',
    })

    fixture.eventBus.emit({ type: 'updated', task: failedTask })

    await vi.waitFor(async () => {
      await expect(fixture.repository.getRun(fixture.workflow.id, 'run-error')).resolves.toMatchObject({
        status: 'failed',
        error: failedTask.error,
        completedAt: failedTask.completedAt,
      })
    })
    runner.dispose()
  })

  test('ignores origin repair from a different task after a run is already bound', async () => {
    const fixture = await createFixture(async (_request, origin) => createTask('task-bound', 'running', { origin }))
    const runner = fixture.createRunner(['run-bound'])
    const boundRun = await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-bound',
    })
    const origin: VideoTaskOrigin = {
      kind: 'workflow',
      projectId: fixture.workflow.projectId,
      workflowId: fixture.workflow.id,
      nodeId: boundRun.nodeId,
      runId: boundRun.id,
    }

    const mismatchedResult = await runner.reconcileTask(
      createTask('task-mismatch', 'succeeded', {
        origin,
        videoUrl: 'https://example.com/wrong-task.mp4',
        completedAt: '2026-07-12T10:00:08.000Z',
      }),
    )

    expect(mismatchedResult).toEqual(boundRun)
    await expect(fixture.repository.getRun(fixture.workflow.id, boundRun.id)).resolves.toEqual(boundRun)

    const matchingResult = await runner.reconcileTask(
      createTask('task-bound', 'succeeded', {
        origin,
        videoUrl: 'https://example.com/matching-task.mp4',
        completedAt: '2026-07-12T10:00:09.000Z',
      }),
    )
    expect(matchingResult).toMatchObject({
      id: boundRun.id,
      taskId: 'task-bound',
      status: 'succeeded',
      output: { videoUrl: 'https://example.com/matching-task.mp4' },
    })
  })

  test('delegates cancellation from workflow and run IDs to the bound coordinator task', async () => {
    const fixture = await createFixture(async () => createTask('task-cancel', 'queued'))
    fixture.cancelTaskMock.mockResolvedValue(
      createTask('task-cancel', 'cancelled', { completedAt: '2026-07-12T10:00:07.000Z' }),
    )
    const runner = fixture.createRunner(['run-cancel'])
    await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-cancel',
    })
    const inFlight = (runner as unknown as { inFlight: { diagnostics(): { taskBindingCount: number } } }).inFlight
    expect(inFlight.diagnostics().taskBindingCount).toBe(1)

    const cancelled = await runner.cancelRun({
      workflowId: fixture.workflow.id,
      runId: 'run-cancel',
    })

    expect(fixture.cancelTaskMock).toHaveBeenCalledOnce()
    expect(fixture.cancelTaskMock).toHaveBeenCalledWith('task-cancel')
    expect(cancelled.status).toBe('cancelled')
    expect(inFlight.diagnostics().taskBindingCount).toBe(0)
  })

  test('blocks a different command while the same video node has a non-terminal run', async () => {
    const fixture = await createFixture(async () => createTask('task-active', 'queued'))
    const runner = fixture.createRunner(['run-active', 'run-blocked'])
    await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-active',
    })

    await expect(
      runner.runNode({
        workflowId: fixture.workflow.id,
        nodeId: 'video-1',
        expectedRevision: fixture.workflow.revision,
        commandId: 'command-blocked',
      }),
    ).rejects.toBeInstanceOf(ActiveWorkflowRunError)
    expect(fixture.createTaskMock).toHaveBeenCalledTimes(1)
  })

  test('rejects reuse of a command ID for a different delivery', async () => {
    const fixture = await createFixture(async () => createTask('task-command', 'succeeded'))
    const runner = fixture.createRunner(['run-command'])
    await runner.runNode({
      workflowId: fixture.workflow.id,
      nodeId: 'video-1',
      expectedRevision: fixture.workflow.revision,
      commandId: 'command-reused',
    })

    await expect(
      runner.runNode({
        workflowId: fixture.workflow.id,
        nodeId: 'different-node',
        expectedRevision: fixture.workflow.revision,
        commandId: 'command-reused',
      }),
    ).rejects.toBeInstanceOf(CommandIdConflictError)
  })
})
