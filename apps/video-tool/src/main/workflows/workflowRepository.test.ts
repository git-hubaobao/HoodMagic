import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  createDocumentTextSnapshotIdentity,
  validateWorkflowDocument,
  createCanvasPrimaryWorkflow,
  createPrimaryWorkflow,
  type WorkflowDocument,
  type WorkflowImageNodeRun,
  type WorkflowNodeRun,
  type WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'
import { afterEach, describe, expect, test, vi } from 'vitest'

import * as atomicJson from '../persistence/atomicJson'
import {
  StaleWorkflowRevisionError,
  WorkflowRepository,
  WorkflowRunAlreadyExistsError,
  WorkflowValidationError,
} from './workflowRepository'
import { getWorkflowFilePath } from './workflowRepositorySupport'

const temporaryDirectories: string[] = []

const createDeferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

const createTemporaryDirectory = async (): Promise<string> => {
  const directory = await mkdtemp(join(tmpdir(), 'hoodmagic-workflow-repository-'))
  temporaryDirectories.push(directory)
  return directory
}

const createProjectTemporaryDirectory = async (): Promise<string> => {
  const root = join(process.cwd(), 'tmp', 'workflow-repository-tests')
  await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'repository-'))
  temporaryDirectories.push(directory)
  return directory
}

const createRun = (workflowId: string, id: string, nodeId: string, createdAt: string): WorkflowVideoNodeRun => ({
  mediaKind: 'video',
  id,
  commandId: `command-${id}`,
  workflowId,
  nodeId,
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: `Prompt for ${id}`,
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: 'profile-1',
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
    prompt: `Prompt for ${id}`,
    mode: 'text_only',
    content: [{ type: 'text', text: `Prompt for ${id}` }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  output: {
    availability: 'available',
    videoUrl: `https://example.com/${id}.mp4`,
    createdAt,
  },
  createdAt,
  updatedAt: createdAt,
  completedAt: createdAt,
})

const getVideoNode = (workflow: WorkflowDocument) => {
  const node = workflow.nodes.find((item) => item.id === 'video-1')
  if (!node || node.type !== 'video_generation') {
    throw new Error('Expected the starter video node.')
  }
  return node
}

const withImageNode = (workflow: WorkflowDocument): WorkflowDocument => ({
  ...workflow,
  nodes: [
    ...workflow.nodes,
    {
      id: 'image-1',
      type: 'image_generation',
      position: { x: 720, y: 320 },
      data: {
        label: 'Image generation',
        providerProfileId: 'profile-image',
        modelConfigId: 'model-image',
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

const createImageRun = (
  workflowId: string,
  id: string,
  outputId = `output-${id}`,
  artifactId = `artifact-${id}`,
): WorkflowImageNodeRun => ({
  mediaKind: 'image',
  id,
  commandId: `command-${id}`,
  workflowId,
  nodeId: 'image-1',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'Render the exact image.',
    references: [],
    providerProfileId: 'profile-image',
    modelConfigId: 'model-image',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
  },
  inputFingerprint: `fingerprint-${id}`,
  taskId: `task-${id}`,
  output: {
    artifacts: [
      {
        source: {
          kind: 'image_node_run',
          workflowId,
          runId: id,
          outputId,
          artifactId,
        },
        outputIndex: 0,
        contentHash: `sha256:${artifactId}`,
        snapshot: {
          id: artifactId,
          taskId: `task-${id}`,
          outputId,
          outputIndex: 0,
          fileUrl: `hoodmagic-image://artifact/${encodeURIComponent(artifactId)}`,
          mimeType: 'image/png',
          sizeBytes: 128,
          source: 'provider_base64',
          contentHash: `sha256:${artifactId}`,
          contentIdentity: `sha256:${artifactId}`,
          promotions: [],
          createdAt: '2026-07-17T10:00:00.000Z',
        },
      },
    ],
    outputCount: 1,
    failedOutputCount: 0,
    createdAt: '2026-07-17T10:00:00.000Z',
  },
  createdAt: '2026-07-17T10:00:00.000Z',
  updatedAt: '2026-07-17T10:00:00.000Z',
  completedAt: '2026-07-17T10:00:00.000Z',
})

const savePendingRun = async (repository: WorkflowRepository, run: WorkflowNodeRun) => {
  const { output: _output, completedAt: _completedAt, ...pending } = run
  await repository.saveRun({ ...pending, status: 'running' } as WorkflowNodeRun)
}

const completeRun = async (repository: WorkflowRepository, run: WorkflowNodeRun) => {
  await savePendingRun(repository, run)
  return repository.updateRun(run.workflowId, run.id, () => run)
}

const withImageToVideoEdge = (workflow: WorkflowDocument): WorkflowDocument => {
  const withImage = withImageNode(workflow)
  return {
    ...withImage,
    edges: [
      ...withImage.edges,
      {
        id: 'edge-image-video-1',
        sourceNodeId: 'image-1',
        sourceHandle: 'image',
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
        order: 0,
      },
    ],
  }
}

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('WorkflowRepository', () => {
  test('serializes concurrent first reads of a legacy text node to one durable Main guard', async () => {
    const dataDirectory = await createProjectTemporaryDirectory()
    const first = new WorkflowRepository({ dataDirectory }), second = new WorkflowRepository({ dataDirectory })
    const initial = await first.getPrimaryWorkflow('legacy-text-concurrent')
    const legacy = { ...initial, nodes: [{ id: 'text', type: 'text_generation', position: { x: 0, y: 0 }, data: { label: 'Text', prompt: '', documentText: 'Legacy body', providerId: 'fixture', model: 'fixture', maxTokens: 64, temperature: 0.4 } }], edges: [] }
    const path = getWorkflowFilePath(join(dataDirectory, 'workflows'), initial.id)
    await writeFile(path, JSON.stringify(legacy), 'utf8')
    const reads = await Promise.all(Array.from({ length: 12 }, (_, index) => (index % 2 ? first : second).getWorkflow(initial.id)))
    const guard = reads[0]!.nodes[0]
    expect(guard).toMatchObject({ data: { documentGuard: { bodyRevision: 0, instanceId: expect.any(String) } } })
    for (const workflow of reads) expect(workflow).toEqual(reads[0])
    const saved = await readFile(path, 'utf8')
    await expect(first.getWorkflow(initial.id)).resolves.toEqual(reads[0])
    await expect(readFile(path, 'utf8')).resolves.toBe(saved)
  })

  test('atomically commits generated text only for the submitted workflow revision and document identity', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const onWorkflowUpdated = vi.fn()
    const repository = new WorkflowRepository({
      dataDirectory,
      now: () => '2026-08-07T10:30:00.000Z',
      onWorkflowUpdated,
    })
    const initial = await repository.getPrimaryWorkflow('project-generated-text', createCanvasPrimaryWorkflow)
    const draft = await repository.saveWorkflow({
      workflow: {
        ...initial,
        nodes: [
          {
            id: 'text-commit-1',
            type: 'text_generation',
            position: { x: 0, y: 0 },
            data: {
              label: 'Text',
              prompt: 'Create the approved document.',
              generationPrompt: 'Create the approved document.',
              providerId: 'provider-1',
              model: 'model-1',
              temperature: 0.4,
              maxTokens: 300,
              documentText: 'Approved draft before generation',
            },
          },
        ],
      },
      expectedRevision: initial.revision,
    })
    onWorkflowUpdated.mockClear()

    await expect(
      repository.commitGeneratedTextDocument({
        workflowId: draft.id,
        nodeId: 'text-commit-1',
        expectedWorkflowRevision: draft.revision,
        expectedDocumentTextIdentity: createDocumentTextSnapshotIdentity('Approved draft before generation'),
        documentText: 'Committed generated document',
      }),
    ).resolves.toBe('applied')

    const committed = await repository.getWorkflow(draft.id)
    expect(committed.revision).toBe(draft.revision + 1)
    expect(committed.updatedAt).toBe('2026-08-07T10:30:00.000Z')
    expect(committed.nodes).toEqual([
      expect.objectContaining({
        id: 'text-commit-1',
        data: expect.objectContaining({ documentText: 'Committed generated document' }),
      }),
    ])
    expect(onWorkflowUpdated).toHaveBeenCalledExactlyOnceWith(committed)

    const write = vi.spyOn(atomicJson, 'atomicWriteJson')
    await expect(
      repository.commitGeneratedTextDocument({
        workflowId: committed.id,
        nodeId: 'text-commit-1',
        expectedWorkflowRevision: committed.revision,
        expectedDocumentTextIdentity: createDocumentTextSnapshotIdentity('Approved draft before generation'),
        documentText: 'Identity-conflicted candidate must not overwrite the document',
      }),
    ).resolves.toBe('user_edited')
    await expect(
      repository.commitGeneratedTextDocument({
        workflowId: committed.id,
        nodeId: 'text-commit-1',
        expectedWorkflowRevision: draft.revision,
        expectedDocumentTextIdentity: createDocumentTextSnapshotIdentity('Committed generated document'),
        documentText: 'Revision-conflicted candidate must not overwrite the document',
      }),
    ).resolves.toBe('user_edited')
    expect(write).not.toHaveBeenCalled()
    await expect(repository.getWorkflow(committed.id)).resolves.toEqual(committed)
  })

  test('creates one deterministic primary workflow for concurrent project loads', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const firstRepository = new WorkflowRepository({ dataDirectory })
    const secondRepository = new WorkflowRepository({ dataDirectory })

    const [first, second] = await Promise.all([
      firstRepository.getPrimaryWorkflow('project-42'),
      secondRepository.getPrimaryWorkflow('project-42'),
    ])

    expect(first.id).toBe('workflow-project-42-primary')
    expect(second).toEqual(first)
    expect(await readdir(join(dataDirectory, 'workflows'))).toEqual(['workflow-project-42-primary.json'])
  })

  test('creates an empty Canvas workflow without changing legacy workflows', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory, now: () => '2026-08-06T00:00:00.000Z' })

    const canvasWorkflow = await repository.getPrimaryWorkflow('canvas-starter', createCanvasPrimaryWorkflow)
    const legacyWorkflow = await repository.getPrimaryWorkflow('legacy-starter')

    expect(canvasWorkflow.nodes).toEqual([])
    expect(canvasWorkflow.edges).toEqual([])
    expect(legacyWorkflow.nodes.map((node) => node.type)).toEqual(['prompt', 'video_generation'])
  })

  test('strictly normalizes persisted legacy generation labels at the Main read boundary and writes the canonical result once', async () => {
    const dataDirectory = await createProjectTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('legacy-label-read-boundary')
    const workflowPath = getWorkflowFilePath(join(dataDirectory, 'workflows'), workflow.id)
    const imageWorkflow = withImageNode(workflow)
    const legacy = {
      ...imageWorkflow,
      nodes: imageWorkflow.nodes.map((node) => {
        if (node.id === 'video-1' && node.type === 'video_generation') {
          return { ...node, data: { ...node.data, label: 'Video 1' } }
        }
        if (node.id === 'image-1' && node.type === 'image_generation') {
          return { ...node, id: 'image-7', data: { ...node.data, label: 'Image 2' } }
        }
        return node
      }),
      edges: imageWorkflow.edges.map((edge) =>
        edge.targetNodeId === 'image-1' ? { ...edge, targetNodeId: 'image-7' } : edge,
      ),
    }
    await writeFile(workflowPath, JSON.stringify(legacy), 'utf8')

    const normalized = await repository.getWorkflow(workflow.id)
    expect(normalized.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 'video-1', data: expect.objectContaining({ label: 'Video', labelMode: 'default' }) }),
        expect.objectContaining({ id: 'image-7', data: expect.objectContaining({ label: 'Image 2', labelMode: 'custom' }) }),
      ]),
    )
    const persistedOnce = await readFile(workflowPath, 'utf8')

    await expect(repository.getWorkflow(workflow.id)).resolves.toEqual(normalized)
    await expect(readFile(workflowPath, 'utf8')).resolves.toBe(persistedOnce)
  })

  test('atomically reloads a saved workflow and increments its persisted revision', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({
      dataDirectory,
      now: () => '2026-07-12T10:00:00.000Z',
    })
    const initial = await repository.getPrimaryWorkflow('project-reload')
    const draft: WorkflowDocument = {
      ...initial,
      nodes: initial.nodes.map((node) =>
        node.type === 'prompt' ? { ...node, data: { ...node.data, text: 'Persist this prompt' } } : node,
      ),
    }

    const saved = await repository.saveWorkflow({ workflow: draft, expectedRevision: 0 })
    const reloaded = await new WorkflowRepository({ dataDirectory }).getPrimaryWorkflow('project-reload')

    expect(saved.revision).toBe(1)
    expect(reloaded).toEqual(saved)
    expect(reloaded.nodes.find((node) => node.type === 'prompt')?.data.text).toBe('Persist this prompt')
  })

  test('rejects a stale save with the latest persisted workflow', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const initial = await repository.getPrimaryWorkflow('project-stale')
    const saved = await repository.saveWorkflow({
      workflow: { ...initial, name: 'First save' },
      expectedRevision: initial.revision,
    })

    const staleSave = repository.saveWorkflow({
      workflow: { ...initial, name: 'Stale overwrite' },
      expectedRevision: initial.revision,
    })

    await expect(staleSave).rejects.toMatchObject({
      name: StaleWorkflowRevisionError.name,
      expectedRevision: 0,
      actualRevision: 1,
      latestWorkflow: saved,
    })
    await expect(new WorkflowRepository({ dataDirectory }).getPrimaryWorkflow('project-stale')).resolves.toEqual(saved)
  })

  test('rejects a save that changes deterministic project identity or misstates its base revision', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const initial = await repository.getPrimaryWorkflow('project-identity')

    await expect(
      repository.saveWorkflow({
        workflow: { ...initial, projectId: 'different-project' },
        expectedRevision: initial.revision,
      }),
    ).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ code: 'workflow_identity_mismatch' })]),
    })
    await expect(
      repository.saveWorkflow({
        workflow: { ...initial, revision: initial.revision + 99 },
        expectedRevision: initial.revision,
      }),
    ).rejects.toMatchObject({
      issues: expect.arrayContaining([expect.objectContaining({ code: 'workflow_revision_mismatch' })]),
    })
    await expect(repository.getWorkflow(initial.id)).resolves.toEqual(initial)
  })

  test('lists runs newest first with a deterministic tie break and optional node filtering', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-runs')
    const runs = [
      createRun(workflow.id, 'run-b', 'video-1', '2026-07-12T10:00:00.000Z'),
      createRun(workflow.id, 'run-c', 'video-2', '2026-07-12T11:00:00.000Z'),
      createRun(workflow.id, 'run-a', 'video-1', '2026-07-12T10:00:00.000Z'),
    ]
    await Promise.all(runs.map((run) => repository.saveRun(run)))

    expect((await repository.listRuns(workflow.id)).map((run) => run.id)).toEqual(['run-c', 'run-a', 'run-b'])
    expect((await repository.listRuns(workflow.id, 'video-1')).map((run) => run.id)).toEqual(['run-a', 'run-b'])
  })

  test('persists and reloads all valid mixed-media snapshot reference pairs', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-mixed-run')
    const base = createRun(workflow.id, 'run-mixed', 'video-1', '2026-07-14T00:00:00.000Z')
    const references = [
      {
        nodeId: 'image-node',
        assetId: 'image-asset',
        contentIdentity: 'asset://image-asset',
        resolvedUrl: 'https://cdn.example/image.png',
        order: 0,
        mediaType: 'Image' as const,
        role: 'reference_image' as const,
      },
      {
        nodeId: 'video-node',
        assetId: 'video-asset',
        contentIdentity: 'asset://video-asset',
        resolvedUrl: 'https://cdn.example/video.mp4',
        order: 0,
        mediaType: 'Video' as const,
        role: 'reference_video' as const,
      },
      {
        nodeId: 'audio-node',
        assetId: 'audio-asset',
        contentIdentity: 'asset://audio-asset',
        resolvedUrl: 'https://cdn.example/audio.mp3',
        order: 0,
        mediaType: 'Audio' as const,
        role: 'reference_audio' as const,
      },
    ]
    const run: WorkflowNodeRun = {
      ...base,
      inputSnapshot: { ...base.inputSnapshot, references },
      request: {
        ...base.request,
        mode: 'reference',
        content: [
          base.request.content[0]!,
          {
            type: 'image_url',
            image_url: { url: references[0]!.resolvedUrl },
            role: 'reference_image',
          },
          {
            type: 'video_url',
            video_url: { url: references[1]!.resolvedUrl },
            role: 'reference_video',
          },
          {
            type: 'audio_url',
            audio_url: { url: references[2]!.resolvedUrl },
            role: 'reference_audio',
          },
        ],
      },
    }

    await expect(repository.saveRun(run)).resolves.toEqual(run)
    await expect(new WorkflowRepository({ dataDirectory }).getRun(workflow.id, run.id)).resolves.toEqual(run)
  })

  test('stores command metadata in a private envelope and returns exact public run objects', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-private-run')
    const terminal = createRun(workflow.id, 'run-private', 'video-1', '2026-07-12T10:00:00.000Z')
    const { output: _output, completedAt: _completedAt, ...withoutTerminalFields } = terminal
    const run: WorkflowNodeRun = { ...withoutTerminalFields, status: 'running' }
    const commandSignature = '{"kind":"run_node","workflowId":"workflow-private"}'
    const saveRun = repository.saveRun.bind(repository) as (
      run: WorkflowNodeRun,
      metadata?: { commandSignature?: string },
    ) => Promise<WorkflowNodeRun>

    const saved = await saveRun(run, { commandSignature })
    const runPath = join(
      repository.workflowRunsDirectory,
      encodeURIComponent(workflow.id),
      `${encodeURIComponent(run.id)}.json`,
    )

    expect(saved).toEqual(run)
    expect(Object.keys(saved).sort()).toEqual([
      'commandId',
      'createdAt',
      'id',
      'inputFingerprint',
      'inputSnapshot',
      'mediaKind',
      'nodeId',
      'request',
      'status',
      'updatedAt',
      'workflowId',
    ])
    await expect(readFile(runPath, 'utf8').then(JSON.parse)).resolves.toEqual({
      version: 1,
      run,
      private: { commandSignature },
    })

    const findDelivery = (
      repository as WorkflowRepository & {
        findCommandDeliveryById?: (
          workflowId: string,
          commandId: string,
        ) => Promise<{ run: WorkflowNodeRun; commandSignature?: string } | undefined>
      }
    ).findCommandDeliveryById
    expect(findDelivery).toBeTypeOf('function')
    await expect(findDelivery?.call(repository, workflow.id, run.commandId)).resolves.toEqual({
      run,
      commandSignature,
    })

    const updated = await repository.updateRun(workflow.id, run.id, (current) => ({
      ...current,
      status: 'queued',
      updatedAt: '2026-07-12T10:01:00.000Z',
    }))
    expect(updated).not.toHaveProperty('commandSignature')
    await expect(readFile(runPath, 'utf8').then(JSON.parse)).resolves.toMatchObject({
      version: 1,
      run: { status: 'queued' },
      private: { commandSignature },
    })
  })

  test('keeps workflow-run JSON unread in SQLite mode while rollback mode retains a read-only compatibility path', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const writer = new WorkflowRepository({ dataDirectory })
    const workflow = await writer.getPrimaryWorkflow('project-indexed-legacy-read')
    const run = createRun(workflow.id, 'run-indexed-legacy-read', 'video-1', '2026-07-12T10:00:00.000Z')
    await writer.saveRun(run)
    const runPath = join(
      writer.workflowRunsDirectory,
      encodeURIComponent(workflow.id),
      `${encodeURIComponent(run.id)}.json`,
    )
    const before = await readFile(runPath, 'utf8')
    const sqliteMode = new WorkflowRepository({
      dataDirectory,
      generationRuntimeV2: true,
      legacyWorkflowRunReadEnabled: false,
    })

    await expect(sqliteMode.listRuns(workflow.id)).resolves.toEqual([])
    await expect(sqliteMode.listAllRuns()).resolves.toEqual([])
    await expect(sqliteMode.findCommandDeliveryById(workflow.id, run.commandId)).resolves.toBeUndefined()
    await expect(sqliteMode.getRun(workflow.id, run.id)).rejects.toThrow(
      'Legacy workflow-run JSON is unavailable after SQLite cutover.',
    )
    await expect(sqliteMode.saveRun({ ...run, id: 'run-indexed-legacy-write' })).rejects.toThrow(
      'Legacy workflow-run JSON is unavailable after SQLite cutover.',
    )
    await expect(sqliteMode.updateRun(workflow.id, run.id, (current) => current)).rejects.toThrow(
      'Legacy workflow-run JSON is unavailable after SQLite cutover.',
    )
    await expect(
      sqliteMode.selectRun({
        workflowId: workflow.id,
        nodeId: run.nodeId,
        runId: run.id,
        expectedRevision: workflow.revision,
      }),
    ).rejects.toThrow('Legacy workflow-run JSON is unavailable after SQLite cutover.')
    await expect(sqliteMode.applyAutomaticSelection(run)).rejects.toThrow(
      'Legacy workflow-run JSON is unavailable after SQLite cutover.',
    )
    await expect(
      sqliteMode.markSelectionArtifactMissing({
        workflowId: workflow.id,
        nodeId: run.nodeId,
        artifactId: `video:${run.id}`,
      }),
    ).rejects.toThrow('Legacy workflow-run JSON is unavailable after SQLite cutover.')
    await expect(sqliteMode.enrichTerminalRunOutput(workflow.id, run.id, 'task-id', {})).rejects.toThrow(
      'Legacy workflow-run JSON is unavailable after SQLite cutover.',
    )
    expect(sqliteMode.getGenerationCompatibilityShadow(workflow.id)).toBeUndefined()
    expect(await readFile(runPath, 'utf8')).toBe(before)

    const rollback = new WorkflowRepository({ dataDirectory, generationRuntimeV2: true })
    await expect(rollback.listRuns(workflow.id)).resolves.toEqual([run])
    expect(await readFile(runPath, 'utf8')).toBe(before)
  })

  test('strips and migrates legacy inline command metadata without exposing it publicly', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-legacy-run')
    const run = createRun(workflow.id, 'run-legacy', 'video-1', '2026-07-12T10:00:00.000Z')
    const commandSignature = '{"kind":"retry_run"}'
    const runsDirectory = join(repository.workflowRunsDirectory, encodeURIComponent(workflow.id))
    const runPath = join(runsDirectory, `${encodeURIComponent(run.id)}.json`)
    await mkdir(runsDirectory, { recursive: true })
    await writeFile(runPath, JSON.stringify({ ...run, commandSignature }, null, 2), 'utf8')

    const loaded = await repository.getRun(workflow.id, run.id)

    expect(loaded).toEqual(run)
    expect(loaded).not.toHaveProperty('commandSignature')
    await expect(readFile(runPath, 'utf8').then(JSON.parse)).resolves.toEqual({
      version: 1,
      run,
      private: { commandSignature },
    })
  })

  test('serializes legacy migration writes with concurrent run updates', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-legacy-race')
    const terminal = createRun(workflow.id, 'run-legacy-race', 'video-1', '2026-07-12T10:00:00.000Z')
    const { output: _output, completedAt: _completedAt, ...withoutTerminalFields } = terminal
    const legacyRun: WorkflowNodeRun = { ...withoutTerminalFields, status: 'submitting' }
    const commandSignature = '{"kind":"run_node","workflowId":"legacy-race"}'
    const runsDirectory = join(repository.workflowRunsDirectory, encodeURIComponent(workflow.id))
    const runPath = join(runsDirectory, `${encodeURIComponent(legacyRun.id)}.json`)
    await mkdir(runsDirectory, { recursive: true })
    await writeFile(runPath, JSON.stringify({ ...legacyRun, commandSignature }, null, 2), 'utf8')

    const migrationStarted = createDeferred<void>()
    const releaseMigration = createDeferred<void>()
    const originalAtomicWrite = atomicJson.atomicWriteJson.bind(atomicJson)
    let matchingWriteCount = 0
    vi.spyOn(atomicJson, 'atomicWriteJson').mockImplementation(async (targetPath, value) => {
      const record = value as { version?: number; run?: { status?: string } }
      if (targetPath === runPath && record.version === 1 && record.run?.status === 'submitting') {
        matchingWriteCount += 1
        if (matchingWriteCount === 1) {
          migrationStarted.resolve()
          await releaseMigration.promise
        }
      }
      return originalAtomicWrite(targetPath, value)
    })

    const listing = repository.listRuns(workflow.id)
    await migrationStarted.promise
    let updateCompleted = false
    const update = repository
      .updateRun(workflow.id, legacyRun.id, (current) => ({
        ...current,
        status: 'queued',
        taskId: 'task-new-binding',
        updatedAt: '2026-07-12T10:01:00.000Z',
      }))
      .then((updated) => {
        updateCompleted = true
        return updated
      })
    await Promise.resolve()
    await Promise.resolve()
    const completedBeforeMigrationRelease = updateCompleted

    releaseMigration.resolve()
    const [, updated] = await Promise.all([listing, update])

    expect(completedBeforeMigrationRelease).toBe(false)
    expect(updated).toMatchObject({ status: 'queued', taskId: 'task-new-binding' })
    const finalRun = await repository.getRun(workflow.id, legacyRun.id)
    expect(finalRun).toMatchObject({ status: 'queued', taskId: 'task-new-binding' })
    expect(finalRun).not.toHaveProperty('commandSignature')
  })

  test('rejects a persisted run envelope whose public run has undeclared fields', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-invalid-run')
    const run = createRun(workflow.id, 'run-invalid', 'video-1', '2026-07-12T10:00:00.000Z')
    const runsDirectory = join(repository.workflowRunsDirectory, encodeURIComponent(workflow.id))
    await mkdir(runsDirectory, { recursive: true })
    await writeFile(
      join(runsDirectory, `${encodeURIComponent(run.id)}.json`),
      JSON.stringify({
        version: 1,
        run: { ...run, commandSignature: 'must-not-be-public' },
        private: { commandSignature: 'private-signature' },
      }),
      'utf8',
    )

    await expect(repository.getRun(workflow.id, run.id)).rejects.toMatchObject({
      name: 'WorkflowRunValidationError',
    })
  })

  test('persists a selected run on its video node', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-selection')
    const run = createRun(workflow.id, 'run-selected', 'video-1', '2026-07-12T10:00:00.000Z')
    await repository.saveRun(run)

    const selected = await repository.selectRun({
      workflowId: workflow.id,
      nodeId: 'video-1',
      runId: run.id,
      expectedRevision: workflow.revision,
    })
    const reloaded = await new WorkflowRepository({ dataDirectory }).getPrimaryWorkflow('project-selection')

    expect(getVideoNode(selected).data.selectedRunId).toBe(run.id)
    expect(selected.revision).toBe(workflow.revision + 1)
    expect(reloaded).toEqual(selected)
  })

  test('auto-selects a successful video output once, publishes once, and preserves submission order', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const onWorkflowUpdated = vi.fn()
    const onSelectionUpdated = vi.fn()
    const repository = new WorkflowRepository({
      dataDirectory,
      now: () => '2026-07-17T10:01:00.000Z',
      onWorkflowUpdated,
      onSelectionUpdated,
    })
    const workflow = await repository.getPrimaryWorkflow('project-video-auto-selection')
    const run = {
      ...createRun(workflow.id, 'video-run-auto', 'video-1', '2026-07-17T10:00:00.000Z'),
      submissionSequence: 4,
    }

    await completeRun(repository, run)

    const selected = await repository.getWorkflow(workflow.id)
    expect(getVideoNode(selected).data.selection).toEqual({
      policy: 'auto_latest_success',
      runId: run.id,
      artifactId: `video:${run.id}`,
      acceptedAt: run.createdAt,
      submissionSequence: 4,
      availability: 'available',
      hasNewerVersion: false,
    })
    expect(selected.revision).toBe(workflow.revision + 1)
    expect(onWorkflowUpdated).toHaveBeenCalledTimes(1)
    expect(onWorkflowUpdated).toHaveBeenCalledWith(selected)
    expect(onSelectionUpdated).toHaveBeenCalledExactlyOnceWith({
      type: 'selection_updated',
      workflowId: workflow.id,
      nodeId: 'video-1',
      revision: selected.revision,
      selection: getVideoNode(selected).data.selection,
      occurredAt: selected.updatedAt,
      source: 'auto',
      selectedRunId: run.id,
    })
    await expect(new WorkflowRepository({ dataDirectory }).getWorkflow(workflow.id)).resolves.toEqual(selected)
    await expect(repository.getRun(workflow.id, run.id)).resolves.toMatchObject({ submissionSequence: 4 })
  })

  test('auto-selects stable image output index zero and marks direct downstream generation stale', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const initial = await repository.getPrimaryWorkflow('project-image-auto-selection')
    const workflow = await repository.saveWorkflow({
      workflow: withImageToVideoEdge(initial),
      expectedRevision: initial.revision,
    })
    const first = createImageRun(workflow.id, 'image-run-multi', 'output-zero', 'artifact-zero')
    const firstOutput = first.output
    const firstArtifact = firstOutput?.artifacts[0]
    if (!firstOutput || !firstArtifact) throw new Error('Expected the image fixture to contain one output artifact.')
    const secondArtifact = {
      ...firstArtifact,
      source: {
        ...firstArtifact.source,
        outputId: 'output-one',
        artifactId: 'artifact-one',
      },
      outputIndex: 1,
      contentHash: 'sha256:artifact-one',
      snapshot: {
        ...firstArtifact.snapshot,
        id: 'artifact-one',
        outputId: 'output-one',
        outputIndex: 1,
        fileUrl: 'hoodmagic-image://artifact/artifact-one',
        contentHash: 'sha256:artifact-one',
        contentIdentity: 'sha256:artifact-one',
      },
    }
    const run = {
      ...first,
      submissionSequence: 0,
      inputSnapshot: { ...first.inputSnapshot, count: 2 },
      output: { ...firstOutput, artifacts: [firstArtifact, secondArtifact], outputCount: 2 },
    } as WorkflowImageNodeRun

    await completeRun(repository, run)

    const selected = await repository.getWorkflow(workflow.id)
    const imageNode = selected.nodes.find((node) => node.id === 'image-1')
    expect(imageNode).toMatchObject({
      type: 'image_generation',
      data: {
        selectedRunId: run.id,
        selectedOutputId: 'output-zero',
        selection: { artifactId: 'artifact-zero', submissionSequence: 0 },
      },
    })
    expect(getVideoNode(selected).data.stale).toBe(true)
  })

  test('persists a missing selected image artifact, clears newer-version state, and marks downstream stale', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const onWorkflowUpdated = vi.fn()
    const onSelectionUpdated = vi.fn()
    const repository = new WorkflowRepository({
      dataDirectory,
      now: () => '2026-07-17T10:05:00.000Z',
      onWorkflowUpdated,
      onSelectionUpdated,
    })
    const initial = await repository.getPrimaryWorkflow('project-image-selection-missing')
    const workflow = await repository.saveWorkflow({
      workflow: withImageToVideoEdge(initial),
      expectedRevision: initial.revision,
    })
    const selectedRun = {
      ...createImageRun(workflow.id, 'image-run-selected', 'output-selected', 'artifact-selected'),
      submissionSequence: 0,
    }
    await completeRun(repository, selectedRun)
    const automaticallySelected = await repository.getWorkflow(workflow.id)
    const pinned = await repository.selectRun({
      workflowId: workflow.id,
      nodeId: 'image-1',
      runId: selectedRun.id,
      outputId: 'output-selected',
      expectedRevision: automaticallySelected.revision,
    })
    const newerRun = {
      ...createImageRun(workflow.id, 'image-run-newer', 'output-newer', 'artifact-newer'),
      submissionSequence: 1,
    }
    await completeRun(repository, newerRun)
    const withNewerVersion = await repository.getWorkflow(workflow.id)
    const videoRun = {
      ...createRun(workflow.id, 'video-run-after-image', 'video-1', '2026-07-17T10:04:00.000Z'),
      submissionSequence: 2,
    }
    await completeRun(repository, videoRun)
    const beforeMissing = await repository.getWorkflow(workflow.id)
    expect(beforeMissing.revision).toBeGreaterThan(withNewerVersion.revision)
    expect(beforeMissing.nodes.find((node) => node.id === 'image-1')).toMatchObject({
      data: {
        selection: {
          policy: 'pinned',
          runId: selectedRun.id,
          artifactId: 'artifact-selected',
          acceptedAt: selectedRun.createdAt,
          availability: 'available',
          hasNewerVersion: true,
        },
      },
    })
    expect(getVideoNode(beforeMissing).data.stale).toBe(false)
    onWorkflowUpdated.mockClear()
    onSelectionUpdated.mockClear()

    const missing = await repository.markSelectionArtifactMissing({
      workflowId: workflow.id,
      nodeId: 'image-1',
      artifactId: 'artifact-selected',
    })

    expect(missing.revision).toBe(beforeMissing.revision + 1)
    expect(missing.updatedAt).toBe('2026-07-17T10:05:00.000Z')
    const missingImage = missing.nodes.find((node) => node.id === 'image-1')
    expect(missingImage).toMatchObject({
      type: 'image_generation',
      data: {
        selectedRunId: selectedRun.id,
        selectedOutputId: 'output-selected',
        selection: {
          policy: 'pinned',
          runId: selectedRun.id,
          artifactId: 'artifact-selected',
          acceptedAt: selectedRun.createdAt,
          submissionSequence: 0,
          availability: 'missing',
          hasNewerVersion: false,
        },
      },
    })
    expect(getVideoNode(missing).data.stale).toBe(true)
    expect(onWorkflowUpdated).toHaveBeenCalledExactlyOnceWith(missing)
    expect(onSelectionUpdated).toHaveBeenCalledExactlyOnceWith({
      type: 'selection_updated',
      workflowId: workflow.id,
      nodeId: 'image-1',
      revision: missing.revision,
      selection: missingImage?.type === 'image_generation' ? missingImage.data.selection : undefined,
      occurredAt: missing.updatedAt,
      source: 'auto',
      selectedRunId: selectedRun.id,
      selectedOutputId: 'output-selected',
    })
    await expect(new WorkflowRepository({ dataDirectory }).getWorkflow(workflow.id)).resolves.toEqual(missing)
    expect(pinned.nodes.find((node) => node.id === 'image-1')).toMatchObject({
      data: { selection: { artifactId: 'artifact-selected' } },
    })
  })

  test('marks a selected video artifact missing once and performs no write for mismatch or repeated loss', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const onWorkflowUpdated = vi.fn()
    const onSelectionUpdated = vi.fn()
    const repository = new WorkflowRepository({
      dataDirectory,
      now: () => '2026-07-17T10:06:00.000Z',
      onWorkflowUpdated,
      onSelectionUpdated,
    })
    const workflow = await repository.getPrimaryWorkflow('project-video-selection-missing')
    const run = {
      ...createRun(workflow.id, 'video-run-selected', 'video-1', '2026-07-17T10:00:00.000Z'),
      submissionSequence: 7,
    }
    await completeRun(repository, run)
    const selected = await repository.getWorkflow(workflow.id)
    onWorkflowUpdated.mockClear()
    onSelectionUpdated.mockClear()
    const write = vi.spyOn(atomicJson, 'atomicWriteJson')

    const mismatch = await repository.markSelectionArtifactMissing({
      workflowId: workflow.id,
      nodeId: 'video-1',
      artifactId: 'video:another-run',
    })
    const missing = await repository.markSelectionArtifactMissing({
      workflowId: workflow.id,
      nodeId: 'video-1',
      artifactId: `video:${run.id}`,
    })
    const repeated = await repository.markSelectionArtifactMissing({
      workflowId: workflow.id,
      nodeId: 'video-1',
      artifactId: `video:${run.id}`,
    })

    expect(mismatch).toEqual(selected)
    expect(missing.revision).toBe(selected.revision + 1)
    expect(repeated).toEqual(missing)
    expect(write).toHaveBeenCalledTimes(1)
    expect(getVideoNode(missing).data).toMatchObject({
      selectedRunId: run.id,
      selection: {
        policy: 'auto_latest_success',
        runId: run.id,
        artifactId: `video:${run.id}`,
        acceptedAt: run.createdAt,
        submissionSequence: 7,
        availability: 'missing',
        hasNewerVersion: false,
      },
    })
    expect(onWorkflowUpdated).toHaveBeenCalledExactlyOnceWith(missing)
    expect(onSelectionUpdated).toHaveBeenCalledExactlyOnceWith({
      type: 'selection_updated',
      workflowId: workflow.id,
      nodeId: 'video-1',
      revision: missing.revision,
      selection: getVideoNode(missing).data.selection,
      occurredAt: missing.updatedAt,
      source: 'auto',
      selectedRunId: run.id,
    })
    await expect(new WorkflowRepository({ dataDirectory }).getWorkflow(workflow.id)).resolves.toEqual(missing)
  })

  test('keeps the later-submitted run active when runs finish in reverse submission order', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-submission-order')
    const earlier = {
      ...createRun(workflow.id, 'run-submitted-first', 'video-1', '2026-07-17T10:00:00.000Z'),
      submissionSequence: 0,
    }
    const later = {
      ...createRun(workflow.id, 'run-submitted-second', 'video-1', '2026-07-17T09:59:00.000Z'),
      submissionSequence: 1,
    }
    await savePendingRun(repository, earlier)
    await savePendingRun(repository, later)

    await repository.updateRun(workflow.id, later.id, () => later)
    await repository.updateRun(workflow.id, earlier.id, () => earlier)

    expect(getVideoNode(await repository.getWorkflow(workflow.id)).data.selection).toMatchObject({
      runId: later.id,
      submissionSequence: 1,
      hasNewerVersion: false,
    })
  })

  test('migrates an owned legacy image selection to its artifact and only flags a newer pinned version', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const initial = await repository.getPrimaryWorkflow('project-legacy-image-selection')
    const legacy = {
      ...createImageRun(initial.id, 'legacy-image-run', 'legacy-output', 'legacy-artifact'),
      submissionSequence: 0,
    }
    const withLegacy = withImageToVideoEdge(initial)
    const imageNode = withLegacy.nodes.find((node) => node.id === 'image-1')
    if (!imageNode || imageNode.type !== 'image_generation') throw new Error('Expected image node.')
    const saved = await repository.saveWorkflow({
      workflow: withLegacy,
      expectedRevision: initial.revision,
    })
    const workflow: WorkflowDocument = {
      ...saved,
      nodes: saved.nodes.map((node) =>
        node.id === imageNode.id && node.type === 'image_generation'
          ? { ...node, data: { ...node.data, selectedRunId: legacy.id, selectedOutputId: 'legacy-output' } }
          : node,
      ),
    }
    await writeFile(
      join(repository.workflowsDirectory, `${encodeURIComponent(workflow.id)}.json`),
      JSON.stringify(workflow),
      'utf8',
    )
    await repository.saveRun(legacy)
    const newer = {
      ...createImageRun(workflow.id, 'newer-image-run', 'newer-output', 'newer-artifact'),
      submissionSequence: 1,
    }

    await completeRun(repository, newer)

    const selected = await repository.getWorkflow(workflow.id)
    const selectedImage = selected.nodes.find((node) => node.id === 'image-1')
    expect(selectedImage).toMatchObject({
      type: 'image_generation',
      data: {
        selectedRunId: legacy.id,
        selectedOutputId: 'legacy-output',
        selection: {
          policy: 'pinned',
          runId: legacy.id,
          artifactId: 'legacy-artifact',
          availability: 'available',
          hasNewerVersion: true,
        },
      },
    })
    expect(getVideoNode(selected).data.stale).not.toBe(true)
  })

  test('preserves an unverifiable legacy image pin without fabricating selection identity or blocking completion', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const initial = await repository.getPrimaryWorkflow('project-missing-legacy-image-selection')
    const withImage = withImageNode(initial)
    const saved = await repository.saveWorkflow({
      workflow: withImage,
      expectedRevision: initial.revision,
    })
    const workflow: WorkflowDocument = {
      ...saved,
      nodes: saved.nodes.map((node) =>
        node.type === 'image_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                selectedRunId: 'missing-legacy-run',
                selectedOutputId: 'missing-legacy-output',
              },
            }
          : node,
      ),
    }
    await writeFile(
      join(repository.workflowsDirectory, `${encodeURIComponent(workflow.id)}.json`),
      JSON.stringify(workflow),
      'utf8',
    )
    const completed = {
      ...createImageRun(workflow.id, 'new-image-run', 'new-output', 'new-artifact'),
      submissionSequence: 1,
    }

    await completeRun(repository, completed)

    const reloaded = await new WorkflowRepository({ dataDirectory }).getWorkflow(workflow.id)
    const image = reloaded.nodes.find((node) => node.type === 'image_generation')
    expect(image).toMatchObject({
      data: {
        selectedRunId: 'missing-legacy-run',
        selectedOutputId: 'missing-legacy-output',
      },
    })
    expect(image?.type === 'image_generation' ? image.data.selection : undefined).toBeUndefined()
    expect(reloaded.revision).toBe(workflow.revision)
  })

  test('ignores renderer attempts to forge server-owned selection state on existing or new nodes', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const initial = await repository.getPrimaryWorkflow('project-server-owned-selection')
    const run = {
      ...createRun(initial.id, 'authoritative-run', 'video-1', '2026-07-17T10:00:00.000Z'),
      submissionSequence: 0,
    }
    await completeRun(repository, run)
    const authoritative = await repository.getWorkflow(initial.id)
    const authoritativeVideo = getVideoNode(authoritative)
    const withImage = withImageNode(authoritative)
    const forged: WorkflowDocument = {
      ...withImage,
      nodes: withImage.nodes.map((node) => {
        if (node.type === 'video_generation') {
          return {
            ...node,
            data: {
              ...node.data,
              selectedRunId: 'forged-video-run',
              selection: {
                policy: 'pinned',
                runId: 'forged-video-run',
                artifactId: 'video:forged-video-run',
                acceptedAt: '2026-07-17T10:02:00.000Z',
                availability: 'available',
                hasNewerVersion: false,
              },
              stale: true,
            },
          }
        }
        if (node.type === 'image_generation') {
          return {
            ...node,
            data: {
              ...node.data,
              selectedRunId: 'forged-image-run',
              selectedOutputId: 'forged-image-output',
              selection: {
                policy: 'pinned',
                runId: 'forged-image-run',
                artifactId: 'forged-image-artifact',
                acceptedAt: '2026-07-17T10:02:00.000Z',
                availability: 'available',
                hasNewerVersion: false,
              },
              stale: true,
            },
          }
        }
        return node
      }),
    }

    const saved = await repository.saveWorkflow({ workflow: forged, expectedRevision: authoritative.revision })

    expect(getVideoNode(saved).data).toMatchObject({
      selectedRunId: authoritativeVideo.data.selectedRunId,
      selection: authoritativeVideo.data.selection,
    })
    expect(getVideoNode(saved).data.stale).toBe(authoritativeVideo.data.stale)
    const image = saved.nodes.find((node) => node.type === 'image_generation')
    expect(image?.type === 'image_generation' ? image.data.selectedRunId : undefined).toBeUndefined()
    expect(image?.type === 'image_generation' ? image.data.selection : undefined).toBeUndefined()
    expect(image?.type === 'image_generation' ? image.data.stale : undefined).toBeUndefined()
  })

  test('atomically selects one succeeded image run output with one revision increment', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({
      dataDirectory,
      now: () => '2026-07-17T10:01:00.000Z',
    })
    const initial = await repository.getPrimaryWorkflow('project-image-selection')
    const workflow = await repository.saveWorkflow({
      workflow: withImageNode(initial),
      expectedRevision: initial.revision,
    })
    const run = createImageRun(workflow.id, 'image-run-selected')
    await repository.saveRun(run)

    const selected = await repository.selectRun({
      workflowId: workflow.id,
      nodeId: 'image-1',
      runId: run.id,
      outputId: run.output!.artifacts[0]!.source.outputId,
      expectedRevision: workflow.revision,
    })

    const node = selected.nodes.find((candidate) => candidate.id === 'image-1')
    expect(node).toMatchObject({
      type: 'image_generation',
      data: {
        selectedRunId: run.id,
        selectedOutputId: run.output!.artifacts[0]!.source.outputId,
      },
    })
    expect(selected.revision).toBe(workflow.revision + 1)
    expect(selected.updatedAt).toBe('2026-07-17T10:01:00.000Z')
    await expect(repository.getWorkflow(workflow.id)).resolves.toEqual(selected)
  })

  test('blocks legacy image selection writes under V2 and restores them through the rollback gate', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const guardedRepository = new WorkflowRepository({
      dataDirectory,
      generationRuntimeV2: true,
    })
    const initial = await guardedRepository.getPrimaryWorkflow('project-image-selection-v2-gate')
    const workflow = await guardedRepository.saveWorkflow({
      workflow: withImageNode(initial),
      expectedRevision: initial.revision,
    })
    const run = createImageRun(workflow.id, 'image-run-gated')
    await guardedRepository.saveRun(run)
    const output = run.output?.artifacts[0]
    if (!output) throw new Error('Expected the gated image run fixture to contain one output.')

    const request = {
      workflowId: workflow.id,
      nodeId: 'image-1',
      runId: run.id,
      outputId: output.source.outputId,
      expectedRevision: workflow.revision,
    }
    await expect(guardedRepository.selectRun(request)).rejects.toThrow('read-only while image generation V2 is enabled')
    await expect(guardedRepository.getWorkflow(workflow.id)).resolves.toEqual(workflow)

    const rollbackRepository = new WorkflowRepository({
      dataDirectory,
      generationRuntimeV2: false,
    })
    await expect(rollbackRepository.selectRun(request)).resolves.toMatchObject({
      revision: workflow.revision + 1,
    })
  })

  test('rejects stale or invalid image output selection without writing selection or revision', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const initial = await repository.getPrimaryWorkflow('project-image-selection-invalid')
    const workflow = await repository.saveWorkflow({
      workflow: withImageNode(initial),
      expectedRevision: initial.revision,
    })
    const run = createImageRun(workflow.id, 'image-run-valid')
    const otherRun = createImageRun(workflow.id, 'image-run-other')
    const videoRun = createRun(workflow.id, 'video-run-wrong-media', 'image-1', '2026-07-17T10:00:00.000Z')
    await repository.saveRun(run)
    await repository.saveRun(otherRun)
    await repository.saveRun(videoRun)
    const workflowPath = join(repository.workflowsDirectory, `${encodeURIComponent(workflow.id)}.json`)
    const originalBytes = await readFile(workflowPath)

    const invalidRequests = [
      {
        workflowId: workflow.id,
        nodeId: 'image-1',
        runId: run.id,
        outputId: run.output!.artifacts[0]!.source.outputId,
        expectedRevision: workflow.revision - 1,
      },
      {
        workflowId: workflow.id,
        nodeId: 'image-1',
        runId: run.id,
        outputId: 'missing-output',
        expectedRevision: workflow.revision,
      },
      {
        workflowId: workflow.id,
        nodeId: 'image-1',
        runId: run.id,
        outputId: otherRun.output!.artifacts[0]!.source.outputId,
        expectedRevision: workflow.revision,
      },
      {
        workflowId: workflow.id,
        nodeId: 'image-1',
        runId: videoRun.id,
        outputId: 'video-output-forbidden',
        expectedRevision: workflow.revision,
      },
    ]

    for (const request of invalidRequests) {
      await expect(repository.selectRun(request)).rejects.toThrow()
      await expect(readFile(workflowPath)).resolves.toEqual(originalBytes)
      await expect(repository.getWorkflow(workflow.id)).resolves.toEqual(workflow)
    }
  })

  test('keeps video selection revision-safe and forbids image output IDs', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-video-selection-revision')
    const run = createRun(workflow.id, 'video-run-selected', 'video-1', '2026-07-17T10:00:00.000Z')
    await repository.saveRun(run)

    await expect(
      repository.selectRun({
        workflowId: workflow.id,
        nodeId: 'video-1',
        runId: run.id,
        expectedRevision: workflow.revision,
        outputId: 'forbidden-output',
      }),
    ).rejects.toThrow()
    await expect(repository.getWorkflow(workflow.id)).resolves.toEqual(workflow)
  })

  test('never overwrites an existing terminal run record', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-terminal-run')
    const terminal = createRun(workflow.id, 'run-terminal', 'video-1', '2026-07-12T10:00:00.000Z')
    await repository.saveRun(terminal)

    await expect(
      repository.saveRun({
        ...terminal,
        status: 'failed',
        error: { message: 'Do not replace the successful snapshot.' },
      }),
    ).rejects.toBeInstanceOf(WorkflowRunAlreadyExistsError)
    const updateResult = await repository.updateRun(workflow.id, terminal.id, (current) => ({
      ...current,
      status: 'running',
    }))

    expect(updateResult).toEqual(terminal)
    await expect(repository.getRun(workflow.id, terminal.id)).resolves.toEqual(terminal)
  })

  test('notifies legacy run changes without polling and suppresses no-op notifications', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const onRunUpdated = vi.fn()
    const repository = new WorkflowRepository({ dataDirectory, onRunUpdated })
    const workflow = await repository.getPrimaryWorkflow('project-run-events')
    const terminal = createRun(workflow.id, 'run-events', 'video-1', '2026-07-12T10:00:00.000Z')
    const { output: _output, completedAt: _completedAt, ...pendingFields } = terminal
    const pending: WorkflowNodeRun = { ...pendingFields, status: 'running' }
    await repository.saveRun(pending)

    expect(onRunUpdated).not.toHaveBeenCalled()
    await repository.updateRun(workflow.id, pending.id, (current) => ({
      ...current,
      status: 'queued',
      updatedAt: '2026-07-12T10:01:00.000Z',
    }))
    expect(onRunUpdated).toHaveBeenCalledTimes(1)
    expect(onRunUpdated).toHaveBeenLastCalledWith(expect.objectContaining({ id: pending.id, status: 'queued' }))

    await repository.updateRun(workflow.id, pending.id, (current) => current)
    expect(onRunUpdated).toHaveBeenCalledTimes(1)

    await repository.updateRun(workflow.id, pending.id, () => terminal)
    expect(onRunUpdated).toHaveBeenCalledTimes(2)
    expect(onRunUpdated).toHaveBeenLastCalledWith(terminal)

    await repository.updateRun(workflow.id, pending.id, (current) => ({
      ...current,
      status: 'failed',
    }))
    expect(onRunUpdated).toHaveBeenCalledTimes(2)
  })

  test('keeps a persisted legacy run update successful when its observer throws', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const observerError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const repository = new WorkflowRepository({
      dataDirectory,
      onRunUpdated: () => {
        throw new Error('renderer sender is gone')
      },
    })
    const workflow = await repository.getPrimaryWorkflow('project-run-observer-failure')
    const terminal = createRun(workflow.id, 'run-observer-failure', 'video-1', '2026-07-12T10:00:00.000Z')
    const { output: _output, completedAt: _completedAt, ...pendingFields } = terminal
    const pending: WorkflowNodeRun = { ...pendingFields, status: 'running' }
    await repository.saveRun(pending)

    await expect(repository.updateRun(workflow.id, pending.id, () => terminal)).resolves.toEqual(terminal)
    await expect(repository.getRun(workflow.id, pending.id)).resolves.toEqual(terminal)
    expect(observerError).toHaveBeenCalledWith(`[workflow repository] run update observer failed: ${pending.id}`)
  })

  test('uses the same starter shape as the shared deterministic workflow factory', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const createdAt = '2026-07-12T12:00:00.000Z'
    const repository = new WorkflowRepository({ dataDirectory, now: () => createdAt })

    await expect(repository.getPrimaryWorkflow('project-shape')).resolves.toEqual(
      createPrimaryWorkflow('project-shape', createdAt),
    )
  })

  test('idempotently deletes only one project primary workflow and its run metadata', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const deletedWorkflow = await repository.getPrimaryWorkflow('project-delete')
    const keptWorkflow = await repository.getPrimaryWorkflow('project-keep')
    const deletedRun = createRun(deletedWorkflow.id, 'run-delete', 'video-1', '2026-07-12T10:00:00.000Z')
    const keptRun = createRun(keptWorkflow.id, 'run-keep', 'video-1', '2026-07-12T10:01:00.000Z')
    await repository.saveRun(deletedRun)
    await repository.saveRun(keptRun)
    const downloadPath = join(dataDirectory, 'downloads', 'paid-result.mp4')
    await mkdir(join(dataDirectory, 'downloads'), { recursive: true })
    await writeFile(downloadPath, 'download remains untouched', 'utf8')

    await repository.deletePrimaryWorkflow('project-delete')
    await expect(repository.deletePrimaryWorkflow('project-delete')).resolves.toBeUndefined()

    await expect(repository.getWorkflow(deletedWorkflow.id)).rejects.toMatchObject({
      name: 'WorkflowNotFoundError',
    })
    await expect(repository.listRuns(deletedWorkflow.id)).resolves.toEqual([])
    await expect(repository.getWorkflow(keptWorkflow.id)).resolves.toEqual(keptWorkflow)
    await expect(repository.getRun(keptWorkflow.id, keptRun.id)).resolves.toEqual(keptRun)
    await expect(readFile(downloadPath, 'utf8')).resolves.toBe('download remains untouched')
  })

  test('blocks stale lazy workflow creation during and after project deletion', async () => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const workflow = await repository.getPrimaryWorkflow('project-no-orphan')
    const workflowPath = join(repository.workflowsDirectory, `${encodeURIComponent(workflow.id)}.json`)
    const workflowRemoved = createDeferred<void>()
    const releaseDeletion = createDeferred<void>()

    const deletion = repository.withWorkflowDeletion(workflow.id, async () => {
      await repository.deletePrimaryWorkflow(workflow.projectId)
      workflowRemoved.resolve()
      await releaseDeletion.promise
    })
    await workflowRemoved.promise

    const duringDeletion = repository.getPrimaryWorkflow(workflow.projectId).then(
      (value) => ({ value }),
      (error) => ({ error }),
    )
    releaseDeletion.resolve()
    await deletion
    const afterDeletion = await repository.getPrimaryWorkflow(workflow.projectId).then(
      (value) => ({ value }),
      (error) => ({ error }),
    )

    expect(await duringDeletion).toMatchObject({
      error: { name: 'WorkflowLifecycleClosedError' },
    })
    expect(afterDeletion).toMatchObject({
      error: { name: 'WorkflowLifecycleClosedError' },
    })
    await expect(readFile(workflowPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
  })

  test.each([
    {
      name: 'unsupported document version',
      issueCode: 'unsupported_version',
      mutate: (workflow: WorkflowDocument): WorkflowDocument =>
        ({ ...workflow, version: 2 }) as unknown as WorkflowDocument,
    },
    {
      name: 'duplicate node IDs',
      issueCode: 'duplicate_node_id',
      mutate: (workflow: WorkflowDocument): WorkflowDocument => ({
        ...workflow,
        nodes: [...workflow.nodes, { ...workflow.nodes[0]! }],
      }),
    },
    {
      name: 'non-finite node positions',
      issueCode: 'invalid_node',
      mutate: (workflow: WorkflowDocument): WorkflowDocument => ({
        ...workflow,
        nodes: workflow.nodes.map((node, index) =>
          index === 0 ? { ...node, position: { ...node.position, x: Number.NaN } } : node,
        ),
      }),
    },
    {
      name: 'viewport values outside the accepted range',
      issueCode: 'invalid_viewport',
      mutate: (workflow: WorkflowDocument): WorkflowDocument => ({
        ...workflow,
        viewport: { ...workflow.viewport, zoom: 2.1 },
      }),
    },
    {
      name: 'missing edge endpoints',
      issueCode: 'missing_edge_endpoint',
      mutate: (workflow: WorkflowDocument): WorkflowDocument => ({
        ...workflow,
        edges: workflow.edges.map((edge, index) =>
          index === 0
            ? {
                ...edge,
                sourceNodeId: 'missing-node',
                binding: { mode: 'follow_active', sourceNodeId: 'missing-node' },
              }
            : edge,
        ),
      }),
    },
    {
      name: 'invalid node discriminants',
      issueCode: 'invalid_node',
      mutate: (workflow: WorkflowDocument): WorkflowDocument => ({
        ...workflow,
        nodes: workflow.nodes.map((node, index) =>
          index === 0 ? ({ ...node, type: 'unsupported_node' } as unknown as typeof node) : node,
        ),
      }),
    },
    {
      name: 'cyclic graph edges',
      issueCode: 'cycle',
      mutate: (workflow: WorkflowDocument): WorkflowDocument => ({
        ...workflow,
        edges: [
          ...workflow.edges,
          {
            id: 'edge-video-prompt-cycle',
            sourceNodeId: 'video-1',
            sourceHandle: 'text',
            targetNodeId: 'prompt-1',
            targetHandle: 'prompt',
            order: 0,
          },
        ],
      }),
    },
    {
      name: 'the node count limit',
      issueCode: 'too_many_nodes',
      mutate: (workflow: WorkflowDocument): WorkflowDocument => ({
        ...workflow,
        nodes: [
          ...workflow.nodes,
          ...Array.from({ length: 499 }, (_, index) => ({
            id: `extra-prompt-${index}`,
            type: 'prompt' as const,
            position: { x: index, y: index },
            data: { label: `Prompt ${index}`, text: '' },
          })),
        ],
      }),
    },
    {
      name: 'the edge count limit',
      issueCode: 'too_many_edges',
      mutate: (workflow: WorkflowDocument): WorkflowDocument => ({
        ...workflow,
        edges: Array.from({ length: 1_001 }, (_, index) => ({
          ...workflow.edges[0]!,
          id: `extra-edge-${index}`,
        })),
      }),
    },
  ])('enforces the archival boundary for $name before replacing the persisted workflow', async ({ name, issueCode, mutate }) => {
    const dataDirectory = await createTemporaryDirectory()
    const repository = new WorkflowRepository({ dataDirectory })
    const initial = await repository.getPrimaryWorkflow(`project-invalid-${issueCode}`)

    const save = repository.saveWorkflow({
      workflow: mutate(initial),
      expectedRevision: initial.revision,
    })

    if (['missing edge endpoints', 'invalid node discriminants', 'cyclic graph edges'].includes(name)) {
      const archived = await save
      expect(archived.revision).toBe(initial.revision + 1)
      if (name === 'missing edge endpoints') {
        expect(archived.edges).toEqual([])
        expect(archived.archivedEdges).toEqual(mutate(initial).edges)
      } else if (name === 'invalid node discriminants') {
        expect(archived.nodes[0]).toMatchObject({ type: 'compatibility', data: { archive: {
          originalType: 'unsupported_node', payload: { data: initial.nodes[0]!.data },
        } } })
        expect(validateWorkflowDocument(archived).ok).toBe(false)
      } else {
        expect(archived.edges).toEqual(mutate(initial).edges.map(edge => ({ ...edge, binding: edge.binding ?? { mode: 'follow_active', sourceNodeId: edge.sourceNodeId } })))
        expect(validateWorkflowDocument(archived).ok).toBe(false)
      }
      expect(archived.nodes).toHaveLength(initial.nodes.length)
      expect(await new WorkflowRepository({ dataDirectory }).getWorkflow(initial.id)).toEqual(archived)
    } else {
      await expect(save).rejects.toBeInstanceOf(WorkflowValidationError)
      await expect(save).rejects.toMatchObject({
        issues: expect.arrayContaining([expect.objectContaining({ code: issueCode })]),
      })
      await expect(repository.getWorkflow(initial.id)).resolves.toEqual(initial)
    }
  })
})
