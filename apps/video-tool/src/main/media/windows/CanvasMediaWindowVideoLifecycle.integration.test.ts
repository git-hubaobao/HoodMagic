import { trackOpenedMediaSessions } from './MediaSessionTestSupport'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve, toNamespacedPath } from 'node:path'
import { promisify } from 'node:util'
import { createPrimaryWorkflow, getReviewedVideoModelCapabilities } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { VideoGenerationExecutor } from '../../features/generation/video/VideoGenerationExecutor'
import { VideoGenerationRequestPreparer } from '../../features/generation/video/VideoGenerationRequestPreparer'
import { VideoArtifactMaterializer } from '../../features/generation/video/VideoArtifactMaterializer'
import { VideoResultStore } from '../../videos/videoResultStore'
import { inspectVideoInputFile } from '../../assets/VideoInputMediaFacts'
import { bundledVideoTranscoder } from '../../videos/videoPreviewProxy'
import { WorkflowRepository } from '../../workflows/workflowRepository'
import { createCanvasMediaGeneration } from './CanvasMediaWindowGeneration'
import { CanvasMediaWindowService, type CanvasMediaWindowJournal } from './CanvasMediaWindowService'

it.each(['original-canvas', 'legacy-original-owner'])('recovers a pre-migration simulated edit to its original Canvas after switching and closing the local-only annotation window (owner=%s)', async workflowOwnerId => {
  const directory = resolve(process.cwd(), '../../tmp/video-edit-lifecycle', randomUUID())
  await mkdir(directory, { recursive: true })
  const originalFile = resolve(directory, 'source.mp4')
  await promisify(execFile)(
    bundledVideoTranscoder(),
    [
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=1280x720:r=24:d=4',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      toNamespacedPath(originalFile),
    ],
    { windowsHide: true },
  )
  const bytes = await readFile(originalFile),
    hash = createHash('sha256').update(bytes).digest('hex')
  const outputFile = resolve(directory, 'output.mp4')
  await promisify(execFile)(
    bundledVideoTranscoder(),
    [
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=orange:s=1280x720:r=24:d=4',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      toNamespacedPath(outputFile),
    ],
    { windowsHide: true },
  )
  const outputBytes = await readFile(outputFile)
  const sourceFacts = await inspectVideoInputFile(originalFile, 'Video')
  const repository = new WorkflowRepository({ dataDirectory: directory, generationRuntimeV2: true })
  const original = await repository.getPrimaryWorkflow(workflowOwnerId, (id, time) => ({
    ...createPrimaryWorkflow(id, time),
    nodes: [],
    edges: [],
  }))
  const other = await repository.getPrimaryWorkflow('other-canvas', (id, time) => ({
    ...createPrimaryWorkflow(id, time),
    nodes: [],
    edges: [],
  }))
  const model = 'doubao-seedance-2-5-260628'
  const seeded = await repository.applyCanvasCommand({
    commandId: 'seed',
    workflowId: original.id,
    expectedGraphRevision: original.revision,
    operations: [
      {
        type: 'add_nodes',
        nodes: [
          {
            id: 'source',
            type: 'video_generation',
            position: { x: 0, y: 0 },
            data: {
              label: 'Original',
              modelConfigId: 'model',
              prompt: 'old original',
              resolution: '720p',
              ratio: '16:9',
              duration: 4,
              generateAudio: false,
              watermark: false,
              enableWebSearch: false,
              returnLastFrame: false,
            },
          },
        ],
      },
    ],
  })
  const sourceNode = seeded.nodeIdentityAssignments[0]!.permanentNodeId
  const asset = {
    id: 'source-asset',
    assetType: 'Video',
    name: 'Original',
    status: 'Active',
    namespace: 'hoodmagic',
    libraryKind: 'local',
    contentHash: hash,
    localFilePath: originalFile,
  }
  const binding = {
    modelConfigId: 'model',
    providerProfileId: 'profile',
    providerConnectionId: 'fixture-account',
    providerDefinitionId: 'volcengine',
    adapterId: 'volcengine.seedance',
    contractVersion: 1,
    mediaKind: 'video',
    upstreamModel: model,
    endpointSchemaId: 'endpoint.volcengine-ark.v1',
    endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com', region: 'cn-beijing' },
    credentials: { apiKey: 'synthetic-only' },
    capabilitySchemaId: 'capability.volcengine.seedance.v1',
    capabilityValues: getReviewedVideoModelCapabilities(model)!,
  }
  const host = new GenerationRuntimeHost({ dataDirectory: directory, getWorkflow: (id) => repository.getWorkflow(id) })
  let release!: () => void
  const gate = new Promise<void>((r) => {
    release = r
  })
  let captured: any
  const create = vi.fn(async (input: any) => {
    captured = input
    await gate
    return { provider: 'volcengine' as const, providerTaskId: 'simulated-task', status: 'running' as const, model }
  })
  const reconcile = vi.fn(async () => ({
    provider: 'volcengine' as const,
    providerTaskId: 'simulated-task',
    status: 'succeeded' as const,
    model,
    videoUrl: 'https://fixture.example.test/result.mp4',
  }))
  const fetch = vi.fn(
    async () =>
      new Response(outputBytes, {
        status: 200,
        headers: { 'content-type': 'video/mp4', 'content-length': String(outputBytes.length) },
      }),
  )
  const artifactDirectory = resolve(directory, 'artifacts')
  const materializer = new VideoArtifactMaterializer({
    directory: artifactDirectory,
    resultStore: new VideoResultStore({
      directory: artifactDirectory,
      fetchImpl: fetch,
      lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    }),
  })
  const preparer = new VideoGenerationRequestPreparer({
    resolveMediaModel: vi.fn(),
    getMediaProviderCredential: vi.fn(),
    resolveRuntimeBinding: async () => binding as never,
    references: {
      resolve: async ({ reference }) =>
        reference.kind === 'asset' && reference.assetId === asset.id
          ? {
              kind: 'asset',
              origin: 'uploaded_asset',
              assetId: asset.id,
              contentIdentity: 'sha256:' + hash,
              contentHash: hash,
              mediaKind: 'video',
              availability: 'available',
              url: 'https://fixture.example.test/source.mp4',
              mediaFacts: sourceFacts,
            }
          : undefined,
    },
  })
  host.registerExecutor(
    new VideoGenerationExecutor({
      requestPreparer: preparer,
      boundTaskPreparer: {
        prepare: async () => ({ binding: captured.binding, providerTaskId: 'simulated-task', model }),
      },
      gateway: { create, reconcile, cancel: vi.fn() },
      materializer,
      getRun: (id) => host.queries.getRun(id),
    }),
  )
  const core: any = {
    readVideoToolData: async () => ({
      workspaceItems: [
        { kind: 'canvas', id: 'original-canvas', workflowOwnerId: original.projectId },
        { kind: 'canvas', id: 'other-canvas', workflowOwnerId: other.projectId },
      ],
      assetCache: { items: [asset] },
    }),
    getMediaConfigurationV5Service: () => ({
      listRendererGenerationRuntimeCatalog: async () => ({
        models: [
          {
            modelConfigId: 'model',
            mediaKind: 'video',
            readiness: 'ready',
            surfaces: { canvas: 'ready' },
            capabilities: {
              operations: { edit: 'ready' },
              annotationEditing: true,
              supportedResolutions: ['720p'],
              supportedRatios: ['adaptive'],
              outputFormats: ['mp4'],
              durationMin: 4,
              durationMax: 30,
              inputRules: { editDurationFollowsSource: true, operationRatioFollowsSource: { edit: true } },
            },
          },
        ],
      }),
    }),
  }
  const workflows: any = { getWorkflowRepository: () => repository, getGenerationRuntimeHost: () => host }
  const primarySource = { kind: 'asset' as const, assetId: asset.id }
  const resolveSource = async (request: any) => ({
    kind: 'video' as const,
    mediaUrl: 'hoodmagic-media://artifact/original-task',
    title: 'Pinned original',
    revision: hash,
    availability: 'available' as const,
    workflowRevision: (await repository.getWorkflow(request.workflowId)).revision,
    primarySource,
    width: 1280,
    height: 720,
    durationSeconds: 4,
  })
  const generation = createCanvasMediaGeneration({
    core,
    workflows,
    resolveSource,
    resolveCapability: async () => ({
      providerId: 'profile',
      modelId: model,
      modelConfigId: 'model',
      outputMediaKind: 'video',
      acceptedInputMediaKinds: ['video', 'image'], videoOperations: { reference: 'ready', edit: 'ready' },
      annotationEditing: true,
    }),
  })
  const journals = new Map<string, CanvasMediaWindowJournal>(),
    events: any[] = []
  let tail = Promise.resolve()
  const service = new CanvasMediaWindowService({
    ...generation,
    resolveSource,
    readEnvironment: async () => ({ theme: 'dark', language: 'en', models: [] }),
    loadJournal: async (key) => journals.get(key),
    mutateJournal: (key, update) => {
      const next = tail.then(() => {
        const value = update(journals.get(key))
        journals.set(key, structuredClone(value))
        return structuredClone(value)
      })
      tail = next.then(() => {})
      return next
    },
    publish: (id, session) => events.push({ id, session }),
    exportOriginal: async () => ({ cancelled: true }),
    captureAnnotation: vi.fn(),
    loadAnnotation: vi.fn(),
    saveAnnotation: vi.fn(),
  })
  const sessions = trackOpenedMediaSessions(service)
  const intent = {
    workspaceItemId: 'original-canvas',
    workflowId: original.id,
    nodeId: sourceNode,
    source: { kind: 'video_task', taskId: 'original-task' },
    target: { kind: 'derived' },
    initialMode: 'edit',
  }
  const draft = {
    kind: 'video',
    operationDraft: {
      source: primarySource,
      modelConfigId: 'model',
      prompt: 'Edit the source to make the sky orange',
      duration: -1,
      resolution: '720p',
      aspectRatio: 'adaptive',
      direction: 'forward',
      outputFormat: 'mp4',
    },
  }
  try {
    await service.open(1, intent)
    await expect(service.submit(sessions[0]!.owner, sessions[0]!.sessionId, { commandId: 'blocked-window-submit', draft })).rejects.toThrow('Canvas video editor node')
    // Seed a pre-migration accepted task through the retained Main adapter.
    const historicalCommand = { commandId: 'edit-once', graphCommandId: 'historical-edit-graph', targetNodeId: 'historical-editor' }
    const admitted = await generation.submit(intent as import('../../../shared/ipc/canvasMediaWindow').OpenCanvasMediaWindowRequest, await resolveSource(intent), draft as import('../../../shared/ipc/canvasMediaWindow').CanvasMediaWindowDraft, historicalCommand)
    const [journalKey, openedJournal] = [...journals.entries()][0]!
    journals.set(journalKey, { ...openedJournal, targetNodeId: admitted.nodeId, commandId: 'edit-once', submission: admitted,
      commands: { 'edit-once': { fingerprint: 'historical-draft', command: { ...historicalCommand, targetNodeId: admitted.nodeId!, targetMustExist: true }, submission: admitted } } })
    expect(admitted.status).toBe('accepted')
    await vi.waitFor(async () =>
      expect(create, JSON.stringify(await host.queries.getRun(admitted.runId!))).toHaveBeenCalledTimes(1),
    )
    expect(captured.request).toMatchObject({ model, mode: 'edit', ratio: 'adaptive', duration: -1, resolution: '720p' })
    expect(captured.request.content).toContainEqual(
      expect.objectContaining({ type: 'video_url', role: 'reference_video' }),
    )
    expect(captured.request.annotationDocument).toBeUndefined()
    await service.open(1, { ...intent, workspaceItemId: 'other-canvas', workflowId: other.id, nodeId: 'other-source' })
    const otherBefore = await service.read(sessions[1]!.owner, sessions[1]!.sessionId)
    service.close(sessions[0]!.owner, sessions[0]!.sessionId)
    const closedEvents = events.filter((event) => event.session.sessionId === sessions[0]!.sessionId).length
    release()
    await host.waitForRun(admitted.runId!)
    const finished = await host.queries.requireRun(admitted.runId!)
    expect((await repository.getWorkflow(original.id)).projectId).toBe(workflowOwnerId)
    expect(finished).toMatchObject({
      status: 'succeeded',
      workflowId: original.id,
      nodeId: admitted.nodeId,
      owner: { kind: 'canvas', workspaceItemId: 'original-canvas', workflowId: original.id, nodeId: admitted.nodeId },
    })
    const artifacts = await host.queries.getArtifacts(finished.id)
    expect(artifacts).toHaveLength(1)
    const artifact = artifacts[0]!
    expect(artifact).toMatchObject({
      workflowId: original.id,
      nodeId: admitted.nodeId,
      runId: finished.id,
      availability: 'available',
      locator: { kind: 'controlled_local' },
    })
    const stored = await materializer.resolveArtifact(artifact.id, artifact.contentIdentity)
    expect(stored).toBeDefined()
    expect(await readFile(stored!.filePath)).toEqual(outputBytes)
    expect(stored!.sha256).not.toBe(hash)
    expect(stored!.filePath).not.toBe(originalFile)
    expect(await readFile(originalFile)).toEqual(bytes)
    expect(JSON.stringify(await host.queries.getSelection(original.id, admitted.nodeId!))).toContain(artifact.id)
    expect(await host.queries.getSelection(other.id, 'other-source')).toBeUndefined()
    await service.synchronize()
    expect(events.filter((event) => event.session.sessionId === sessions[0]!.sessionId)).toHaveLength(closedEvents)
    expect((await service.read(sessions[1]!.owner, sessions[1]!.sessionId)).submission).toEqual(otherBefore.submission)
    expect(await repository.getWorkflow(other.id)).toEqual(other)
    await service.open(1, intent)
    expect(await service.read(sessions[2]!.owner, sessions[2]!.sessionId)).toMatchObject({
      targetNodeId: admitted.nodeId,
      submission: { runId: finished.id, nodeId: admitted.nodeId, runStatus: 'succeeded' },
    })
    expect(create).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  } finally {
    release()
    await host.dispose()
  }
}, 30000)
