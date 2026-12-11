import { describe, expect, it } from 'vitest'

import type {
  WorkflowAssetInputReferenceSnapshot,
  WorkflowDocument,
  WorkflowImageNodeRun,
  WorkflowInputReferenceSnapshot,
  WorkflowNodeRun,
  WorkflowRunOutput,
  WorkflowRunInputReferenceSnapshot,
  WorkflowVideoNodeRun,
} from './shared/types/workflow'
import { compileWorkflowVideoRequest, createPrimaryWorkflow } from './workflow'
import {
  WorkflowGeneratedReferenceError,
  isWorkflowAssetInputReference,
  isWorkflowGeneratedImageInputReference,
  isWorkflowRunInputReference,
  resolveWorkflowGeneratedImageReference,
  resolveWorkflowGeneratedVideoReference,
  selectWorkflowNodeRunVersion,
} from './workflowGeneratedReference'

const now = '2026-07-14T00:00:00.000Z'

const createWorkflow = (selectedRunId?: string): WorkflowDocument => {
  const workflow = createPrimaryWorkflow('generated-reference', now)
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) => {
      if (node.type === 'prompt') {
        return { ...node, data: { ...node.data, text: 'Animate the reference.' } }
      }
      if (node.type === 'video_generation') {
        return {
          ...node,
          data: {
            ...node.data,
            provider: 'hoodmagic',
            model: 'contract-backed-video-model',
            ...(selectedRunId === undefined ? {} : { selectedRunId }),
          },
        }
      }
      return node
    }),
  }
}

const createRun = (
  workflow: WorkflowDocument,
  overrides: Omit<Partial<WorkflowVideoNodeRun>, 'id' | 'output'> &
    Pick<WorkflowVideoNodeRun, 'id'> & { output?: WorkflowRunOutput | null },
): WorkflowVideoNodeRun => {
  const compiled = compileWorkflowVideoRequest(workflow, 'video-1', {
    conversationId: 'generated-reference-test',
  })
  const createdAt = overrides.createdAt ?? now
  const { id, output, ...rest } = overrides
  return {
    id,
    commandId: `command-${id}`,
    workflowId: workflow.id,
    nodeId: 'video-1',
    status: 'succeeded',
    inputSnapshot: compiled.snapshot,
    inputFingerprint: compiled.inputFingerprint,
    request: compiled.request,
    createdAt,
    updatedAt: createdAt,
    completedAt: createdAt,
    ...rest,
    ...(output === null
      ? {}
      : {
          output:
            output ??
            ({
              availability: 'available',
              videoUrl: `https://cdn.example/${id}.mp4`,
              createdAt,
            } satisfies WorkflowRunOutput),
        }),
  }
}

const expectGeneratedError = (operation: () => unknown, code: WorkflowGeneratedReferenceError['code']): void => {
  expect(operation).toThrowError(
    expect.objectContaining({
      name: 'WorkflowGeneratedReferenceError',
      code,
    }),
  )
}

describe('workflow generated-reference selection', () => {
  it('resolves the exact selected image run/output four-ID identity and hash', () => {
    const workflow = createPrimaryWorkflow('generated-image-reference', now)
    const imageNode = {
      id: 'image-generation-1',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        promptNodeId: 'prompt-1',
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
        selectedRunId: 'image-run-1',
        selectedOutputId: 'output-1',
      },
    } as const
    const withImage = { ...workflow, nodes: [...workflow.nodes, imageNode] } as WorkflowDocument
    const source = {
      kind: 'image_node_run',
      workflowId: workflow.id,
      runId: 'image-run-1',
      outputId: 'output-1',
      artifactId: 'artifact-1',
    } as const
    const hash = 'a'.repeat(64)
    const run = {
      mediaKind: 'image',
      id: 'image-run-1',
      commandId: 'command-image-run-1',
      workflowId: workflow.id,
      nodeId: imageNode.id,
      status: 'succeeded',
      taskId: 'image-task-1',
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
      inputFingerprint: 'fingerprint',
      output: {
        artifacts: [
          {
            source,
            outputIndex: 0,
            contentHash: hash,
            snapshot: {
              id: 'artifact-1',
              taskId: 'image-task-1',
              outputId: 'output-1',
              outputIndex: 0,
              fileUrl: 'hoodmagic-image://artifact/artifact-1',
              mimeType: 'image/png',
              sizeBytes: 3,
              source: 'provider_base64',
              contentHash: hash,
              contentIdentity: 'identity',
              promotions: [],
              createdAt: now,
            },
          },
        ],
        createdAt: now,
      },
      createdAt: now,
      updatedAt: now,
      completedAt: now,
    } as const satisfies WorkflowImageNodeRun

    expect(resolveWorkflowGeneratedImageReference(withImage, imageNode.id, [run])).toEqual({
      sourceNodeId: imageNode.id,
      source,
      contentHash: hash,
    })
    expect(
      isWorkflowGeneratedImageInputReference({
        nodeId: imageNode.id,
        source,
        contentHash: hash,
        order: 0,
        mediaType: 'Image',
        role: 'reference_image',
      } as WorkflowInputReferenceSnapshot),
    ).toBe(true)
  })

  it('keeps a pinned image edge on its immutable artifact after active selection changes', () => {
    const workflow = createPrimaryWorkflow('generated-image-pinned-edge', now)
    const makeRun = (runId: string, artifactId: string, outputId: string, hash: string): WorkflowImageNodeRun => ({
      mediaKind: 'image',
      id: runId,
      commandId: `command-${runId}`,
      workflowId: workflow.id,
      nodeId: 'image-generation-1',
      status: 'succeeded',
      taskId: `task-${runId}`,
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
      inputFingerprint: `fingerprint-${runId}`,
      output: {
        artifacts: [
          {
            source: { kind: 'image_node_run', workflowId: workflow.id, runId, outputId, artifactId },
            outputIndex: 0,
            contentHash: hash,
            snapshot: {
              id: artifactId,
              taskId: `task-${runId}`,
              outputId,
              outputIndex: 0,
              fileUrl: `hoodmagic-image://artifact/${artifactId}`,
              mimeType: 'image/png',
              sizeBytes: 3,
              source: 'provider_base64',
              contentHash: hash,
              contentIdentity: `identity-${artifactId}`,
              promotions: [],
              createdAt: now,
            },
          },
        ],
        createdAt: now,
      },
      createdAt: now,
      updatedAt: now,
      completedAt: now,
    })
    const oldRun = makeRun('image-run-old', 'artifact-old', 'output-old', 'a'.repeat(64))
    const newRun = makeRun('image-run-new', 'artifact-new', 'output-new', 'b'.repeat(64))
    const imageNode = {
      id: 'image-generation-1',
      type: 'image_generation' as const,
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high' as const,
        outputFormat: 'png' as const,
        count: 1,
        selectedRunId: newRun.id,
        selectedOutputId: 'output-new',
        selection: {
          policy: 'pinned' as const,
          runId: newRun.id,
          artifactId: 'artifact-new',
          acceptedAt: now,
          availability: 'available' as const,
          hasNewerVersion: false,
        },
      },
    }
    const withImage: WorkflowDocument = { ...workflow, nodes: [...workflow.nodes, imageNode] }

    expect(
      resolveWorkflowGeneratedImageReference(withImage, imageNode.id, [oldRun, newRun], {
        mode: 'pinned',
        sourceNodeId: imageNode.id,
        runId: oldRun.id,
        artifactId: 'artifact-old',
      }),
    ).toMatchObject({ source: { runId: oldRun.id, artifactId: 'artifact-old' }, contentHash: 'a'.repeat(64) })
  })

  it('resolves an image result node through its exact upstream image generation run', () => {
    const workflow = createPrimaryWorkflow('generated-image-result-reference', now)
    const source = {
      kind: 'image_node_run',
      workflowId: workflow.id,
      runId: 'image-run-1',
      outputId: 'output-1',
      artifactId: 'artifact-1',
    } as const
    const hash = 'b'.repeat(64)
    const snapshot = {
      id: 'artifact-1',
      taskId: 'image-task-1',
      outputId: 'output-1',
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/artifact-1' as const,
      mimeType: 'image/png' as const,
      sizeBytes: 3,
      source: 'provider_base64' as const,
      contentHash: hash,
      contentIdentity: 'identity',
      promotions: [],
      createdAt: now,
    }
    const imageNode = {
      id: 'image-generation-1',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
        selectedRunId: 'image-run-1',
        selectedOutputId: 'output-1',
      },
    } as const
    const resultNode = {
      id: 'image-result-1',
      type: 'image_result',
      position: { x: 100, y: 0 },
      data: { name: 'Result', source, snapshot },
    } as const
    const withResult = { ...workflow, nodes: [...workflow.nodes, imageNode, resultNode] } as WorkflowDocument
    const run = {
      mediaKind: 'image',
      id: 'image-run-1',
      commandId: 'command-image-run-1',
      workflowId: workflow.id,
      nodeId: imageNode.id,
      status: 'succeeded',
      taskId: 'image-task-1',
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
      inputFingerprint: 'fingerprint',
      output: { artifacts: [{ source, outputIndex: 0, contentHash: hash, snapshot }], createdAt: now },
      createdAt: now,
      updatedAt: now,
      completedAt: now,
    } as const satisfies WorkflowImageNodeRun

    expect(resolveWorkflowGeneratedImageReference(withResult, resultNode.id, [run])).toEqual({
      sourceNodeId: resultNode.id,
      source,
      contentHash: hash,
    })
  })

  it('selects an explicit version even when it is failed and not the latest preview version', () => {
    const workflow = createWorkflow('run-explicit')
    const explicit = createRun(workflow, {
      id: 'run-explicit',
      status: 'failed',
      output: null,
      createdAt: '2026-07-14T00:01:00.000Z',
    })
    const latest = createRun(workflow, {
      id: 'run-latest',
      createdAt: '2026-07-14T00:02:00.000Z',
    })

    expect(selectWorkflowNodeRunVersion(workflow, 'video-1', [latest, explicit])).toBe(explicit)
    expectGeneratedError(
      () => resolveWorkflowGeneratedVideoReference(workflow, 'video-1', [latest, explicit]),
      'upstream_run_not_succeeded',
    )
  })

  it('selects newest createdAt and then the ID-descending tie winner without a selection', () => {
    const workflow = createWorkflow()
    const older = createRun(workflow, {
      id: 'run-zz-older',
      createdAt: '2026-07-14T00:01:00.000Z',
    })
    const tiedA = createRun(workflow, {
      id: 'run-a',
      createdAt: '2026-07-14T00:02:00.000Z',
    })
    const tiedZ = createRun(workflow, {
      id: 'run-z',
      createdAt: '2026-07-14T00:02:00.000Z',
    })

    expect(selectWorkflowNodeRunVersion(workflow, 'video-1', [tiedA, older, tiedZ])).toBe(tiedZ)
  })

  it('does not fall back when an explicit selected run is missing', () => {
    const workflow = createWorkflow('run-missing')
    const available = createRun(workflow, { id: 'run-available' })

    expectGeneratedError(() => selectWorkflowNodeRunVersion(workflow, 'video-1', [available]), 'selected_run_missing')
    expectGeneratedError(
      () => resolveWorkflowGeneratedVideoReference(workflow, 'video-1', [available]),
      'selected_run_missing',
    )
  })

  it('does not fall back when selectedRunId is present but empty', () => {
    const workflow = createWorkflow('')
    const available = createRun(workflow, { id: 'run-available' })

    expectGeneratedError(() => selectWorkflowNodeRunVersion(workflow, 'video-1', [available]), 'selected_run_missing')
    expectGeneratedError(
      () => resolveWorkflowGeneratedVideoReference(workflow, 'video-1', [available]),
      'selected_run_missing',
    )
  })

  it('rejects a missing or non-generator source node', () => {
    const workflow = createWorkflow()

    expectGeneratedError(() => selectWorkflowNodeRunVersion(workflow, 'missing-node', []), 'source_node_missing')
    expectGeneratedError(() => selectWorkflowNodeRunVersion(workflow, 'prompt-1', []), 'source_node_missing')
  })

  it('filters wrong-workflow and wrong-node runs before selecting a version', () => {
    const workflow = createWorkflow()
    const wrongWorkflow = createRun(workflow, {
      id: 'run-wrong-workflow',
      workflowId: 'workflow-other',
    })
    const wrongNode = createRun(workflow, {
      id: 'run-wrong-node',
      nodeId: 'video-other',
    })

    expectGeneratedError(
      () => selectWorkflowNodeRunVersion(workflow, 'video-1', [wrongWorkflow, wrongNode]),
      'upstream_run_required',
    )
  })

  it('accepts legacy and explicit video runs while excluding colliding image runs', () => {
    const workflow = createWorkflow()
    const legacy = createRun(workflow, {
      id: 'run-legacy',
      createdAt: '2026-07-14T00:01:00.000Z',
    })
    const explicit = createRun(workflow, {
      id: 'run-explicit-video',
      mediaKind: 'video',
      createdAt: '2026-07-14T00:02:00.000Z',
    })
    const image: WorkflowImageNodeRun = {
      mediaKind: 'image',
      id: 'run-image-newest',
      commandId: 'command-image',
      workflowId: workflow.id,
      nodeId: 'video-1',
      status: 'succeeded',
      inputSnapshot: {
        promptNodeId: 'prompt-1',
        prompt: 'Image collision',
        references: [],
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
      },
      inputFingerprint: 'image-collision',
      createdAt: '2026-07-14T00:03:00.000Z',
      updatedAt: '2026-07-14T00:03:00.000Z',
    }

    expect(selectWorkflowNodeRunVersion(workflow, 'video-1', [image, legacy, explicit])).toBe(explicit)
    expect(resolveWorkflowGeneratedVideoReference(workflow, 'video-1', [image, legacy])).toEqual(
      expect.objectContaining({ runId: 'run-legacy' }),
    )

    const selectedImageCollision = createWorkflow(image.id)
    expectGeneratedError(
      () => selectWorkflowNodeRunVersion(selectedImageCollision, 'video-1', [image, legacy]),
      'selected_run_missing',
    )
  })
})

describe('workflow generated-reference availability', () => {
  it.each([
    'http://localhost:4312/upstream.mp4',
    'http://127.0.0.1:4312/upstream.mp4',
    'https://cdn.example/upstream.mp4',
    'https://cdn.example/upstream.mp4?Expires=123&Signature=abc',
  ])('resolves an available succeeded remote URL: %s', (videoUrl) => {
    const workflow = createWorkflow()
    const run = createRun(workflow, {
      id: 'run-success',
      output: { availability: 'available', videoUrl, createdAt: now },
    })

    expect(resolveWorkflowGeneratedVideoReference(workflow, 'video-1', [run])).toEqual({
      sourceNodeId: 'video-1',
      workflowId: workflow.id,
      runId: 'run-success',
      contentIdentity: `workflow-run:${workflow.id}:run-success`,
      resolvedUrl: videoUrl,
    })
  })

  it.each(['preparing', 'queued', 'running', 'failed', 'cancelled', 'expired'] as const)(
    'rejects a %s run without falling back',
    (status) => {
      const workflow = createWorkflow()
      const run = createRun(workflow, { id: `run-${status}`, status })

      expectGeneratedError(
        () => resolveWorkflowGeneratedVideoReference(workflow, 'video-1', [run]),
        'upstream_run_not_succeeded',
      )
    },
  )

  it.each([
    ['missing output', null],
    [
      'remote-expired output',
      { availability: 'remote_expired', videoUrl: 'https://cdn.example/old.mp4', createdAt: now },
    ],
    [
      'missing availability output',
      { availability: 'missing', videoUrl: 'https://cdn.example/missing.mp4', createdAt: now },
    ],
    [
      'local-file-only output',
      {
        availability: 'available',
        localFilePath: 'C:\\video\\local.mp4',
        localFileUrl: 'file:///C:/video/local.mp4',
        createdAt: now,
      },
    ],
  ] as const)('rejects %s', (_label, output) => {
    const workflow = createWorkflow()
    const run = createRun(workflow, { id: 'run-unavailable', output })

    expectGeneratedError(
      () => resolveWorkflowGeneratedVideoReference(workflow, 'video-1', [run]),
      'upstream_output_unavailable',
    )
  })

  it.each([
    '',
    '   ',
    './relative/upstream.mp4',
    'C:\\video\\upstream.mp4',
    '\\\\server\\share\\upstream.mp4',
    'file:///C:/video/upstream.mp4',
  ])('rejects a non-remote video URL: %j', (videoUrl) => {
    const workflow = createWorkflow()
    const run = createRun(workflow, {
      id: 'run-invalid-url',
      output: { availability: 'available', videoUrl, createdAt: now },
    })

    expectGeneratedError(
      () => resolveWorkflowGeneratedVideoReference(workflow, 'video-1', [run]),
      'upstream_output_unavailable',
    )
  })
})

describe('workflow input reference type guards', () => {
  const assetReference: WorkflowAssetInputReferenceSnapshot = {
    nodeId: 'asset-video-node',
    assetId: 'asset-video',
    contentIdentity: 'asset://asset-video',
    resolvedUrl: 'https://cdn.example/asset-video.mp4',
    order: 0,
    mediaType: 'Video',
    role: 'reference_video',
  }
  const runReference: WorkflowRunInputReferenceSnapshot = {
    nodeId: 'video-upstream',
    source: {
      kind: 'node_run',
      workflowId: 'workflow-generated-reference-primary',
      runId: 'run-upstream',
    },
    contentIdentity: 'workflow-run:workflow-generated-reference-primary:run-upstream',
    resolvedUrl: 'https://cdn.example/run-upstream.mp4',
    order: 1,
    mediaType: 'Video',
    role: 'reference_video',
  }

  it('narrows asset and node-run snapshot branches without overlap', () => {
    const references: WorkflowInputReferenceSnapshot[] = [assetReference, runReference]

    expect(references.filter(isWorkflowAssetInputReference)).toEqual([assetReference])
    expect(references.filter(isWorkflowRunInputReference)).toEqual([runReference])
    expect(isWorkflowRunInputReference(assetReference)).toBe(false)
    expect(isWorkflowAssetInputReference(runReference)).toBe(false)
  })
})
