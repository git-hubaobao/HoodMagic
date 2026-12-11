import { describe, expect, it } from 'vitest'

import type {
  ResolvedWorkflowTransportReference,
  WorkflowDocument,
  WorkflowEdge,
  WorkflowEvent,
  WorkflowImageArtifactPublicSnapshot,
  WorkflowImageArtifactSource,
  WorkflowImageGenerationNode,
  WorkflowImageNodeRun,
  WorkflowImageNodeRunArtifactSource,
  WorkflowImageResultNode,
  WorkflowImageRunOutput,
  WorkflowNode,
  WorkflowNodeRunStatus,
  WorkflowVideoNodeRun,
} from './index'
import * as packageExports from './index'
import {
  buildWorkflowVideoRequestWithGeneratedImages,
  clearWorkflowNodeRunSelectionForClone,
  compileWorkflowVideoRequest,
  createPrimaryWorkflow,
  MAX_WORKFLOW_IMAGE_GENERATION_REFERENCES,
  removeWorkflowNodeAndEdges,
  sanitizeWorkflowDocument,
  sanitizeWorkflowNodeRun,
  validateWorkflowConnection,
  validateWorkflowDocument,
  validateWorkflowImageReferenceLimit,
  workflowRunMediaKind,
} from './workflow'
import {
  createWorkflowImageDiagnostic,
  createWorkflowImageDiagnosticCatalog,
  projectWorkflowImageCreateDiagnostic,
  projectWorkflowImageTaskDiagnostic,
} from './workflowImageDiagnostic'

const snapshot = (
  artifactId = 'artifact-1',
  outputId = 'output-1',
  outputIndex = 0,
  taskId = 'task-1',
): WorkflowImageArtifactPublicSnapshot => ({
  id: artifactId,
  taskId,
  outputId,
  outputIndex,
  fileUrl: `hoodmagic-image://artifact/${encodeURIComponent(artifactId)}`,
  mimeType: 'image/png',
  sizeBytes: 128,
  source: 'provider_url',
  contentHash: `sha256:${artifactId}`,
  contentIdentity: `image:${artifactId}`,
  promotions: [],
  createdAt: '2026-07-17T00:00:00.000Z',
})

const imageGenerationNode = (): WorkflowImageGenerationNode => ({
  id: 'image-generation-1',
  type: 'image_generation',
  position: { x: 100, y: 100 },
  data: {
    label: 'Image generation',
    labelMode: 'custom',
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    selectedRunId: 'run-1',
    selectedOutputId: 'output-1',
  },
})

type LegacyImageResultNode = WorkflowImageResultNode & {
  data: {
    name: string
    source: WorkflowImageArtifactSource
    snapshot: WorkflowImageArtifactPublicSnapshot
  }
}

const imageResultNode = (): LegacyImageResultNode => ({
  id: 'image-result-1',
  type: 'image_result',
  position: { x: 300, y: 100 },
  data: {
    name: 'Generated image',
    source: {
      kind: 'image_node_run',
      workflowId: 'workflow-1',
      runId: 'run-1',
      outputId: 'output-1',
      artifactId: 'artifact-1',
    },
    snapshot: snapshot(),
  },
})

const workflow = (): WorkflowDocument => ({
  id: 'workflow-1',
  projectId: 'project-1',
  name: 'Image chain',
  version: 1,
  revision: 0,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [
    {
      id: 'prompt-1',
      type: 'prompt',
      position: { x: 0, y: 0 },
      data: { label: 'Prompt', text: 'A red paper kite' },
    },
    imageGenerationNode(),
    imageResultNode(),
  ],
  edges: [
    {
      id: 'edge-prompt',
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'image-generation-1',
      targetHandle: 'prompt',
      order: 0,
      binding: { mode: 'follow_active', sourceNodeId: 'prompt-1' },
    },
  ],
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:00.000Z',
})

const imageRun = (): WorkflowImageNodeRun => ({
  mediaKind: 'image',
  id: 'run-1',
  commandId: 'command-1',
  workflowId: 'workflow-1',
  nodeId: 'image-generation-1',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'A red paper kite',
    references: [],
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
  },
  inputFingerprint: 'workflow-image-input-v1',
  taskId: 'task-1',
  output: {
    artifacts: [
      {
        source: {
          kind: 'image_node_run',
          workflowId: 'workflow-1',
          runId: 'run-1',
          outputId: 'output-1',
          artifactId: 'artifact-1',
        },
        outputIndex: 0,
        contentHash: 'sha256:artifact-1',
        snapshot: snapshot(),
      },
    ],
    createdAt: '2026-07-17T00:00:00.000Z',
  },
  createdAt: '2026-07-17T00:00:00.000Z',
  updatedAt: '2026-07-17T00:00:01.000Z',
  completedAt: '2026-07-17T00:00:01.000Z',
})

describe('workflow image generation domain', () => {
  it('sanitizes mixed image documents with canonical artifact identity', () => {
    const input = workflow()
    const sanitized = sanitizeWorkflowDocument(input)

    expect(sanitized).toEqual(input)
    expect(sanitized).not.toBe(input)
    expect(sanitized?.nodes).not.toBe(input.nodes)

    const unsafe = structuredClone(input) as WorkflowDocument & { apiKey: string }
    unsafe.apiKey = 'must-not-cross-domain-boundary'
    expect(sanitizeWorkflowDocument(unsafe)).toBeUndefined()
  })

  it('accepts image prompt/reference connections and enforces the separate model limit', () => {
    const input = workflow()
    expect(validateWorkflowConnection(input, input.edges[0]!)).toEqual({ ok: true })
    expect(MAX_WORKFLOW_IMAGE_GENERATION_REFERENCES).toBe(16)
    expect(validateWorkflowImageReferenceLimit(input, 'image-generation-1', 0)).toEqual({
      ok: true,
      count: 0,
      maxReferenceImages: 0,
    })
  })

  it('sanitizes image runs while preserving legacy and explicit video media kinds', () => {
    const run = imageRun()
    const sanitized = sanitizeWorkflowNodeRun(run)
    expect(sanitized).toEqual(run)
    expect(sanitized).not.toBe(run)
    expect(workflowRunMediaKind(run)).toBe('image')

    const legacyVideo = { mediaKind: undefined } as unknown as WorkflowVideoNodeRun
    const explicitVideo = { mediaKind: 'video' } as unknown as WorkflowVideoNodeRun
    expect(workflowRunMediaKind(legacyVideo)).toBe('video')
    expect(workflowRunMediaKind(explicitVideo)).toBe('video')
  })

  it('deep-clones cleanup results and clears both image selection keys for cloning', () => {
    const input = workflow()
    const removed = removeWorkflowNodeAndEdges(input, 'missing-node')
    expect(removed).toEqual(input)
    expect(removed).not.toBe(input)
    expect(removed.viewport).not.toBe(input.viewport)
    expect(removed.nodes[1]).not.toBe(input.nodes[1])

    const clone = clearWorkflowNodeRunSelectionForClone(imageGenerationNode())
    expect(clone).toMatchObject({
      type: 'image_generation',
      data: {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
      },
    })
    expect(clone.data).not.toHaveProperty('selectedRunId')
    expect(clone.data).not.toHaveProperty('selectedOutputId')
  })
})

const validationIssue = (value: WorkflowDocument): { code: string; message: string } => {
  const result = validateWorkflowDocument(value)
  if (result.ok) {
    throw new Error('Expected workflow validation to fail.')
  }
  return result.issues[0]!
}

const replaceNode = (input: WorkflowDocument, replacement: unknown): WorkflowDocument => ({
  ...input,
  nodes: input.nodes.map((node) =>
    node.id === (replacement as { id?: string }).id ? (replacement as WorkflowNode) : node,
  ),
})

const expectNoSharedObjects = (input: unknown, clone: unknown): void => {
  if (typeof input !== 'object' || input === null || typeof clone !== 'object' || clone === null) {
    return
  }
  expect(clone).not.toBe(input)
  if (Array.isArray(input) && Array.isArray(clone)) {
    input.forEach((value, index) => expectNoSharedObjects(value, clone[index]))
    return
  }
  for (const key of Object.keys(input as Record<string, unknown>)) {
    expectNoSharedObjects((input as Record<string, unknown>)[key], (clone as Record<string, unknown>)[key])
  }
}

const graphWorkflow = (): WorkflowDocument => {
  const input = workflow()
  const secondGeneration = {
    ...imageGenerationNode(),
    id: 'image-generation-2',
    data: {
      ...imageGenerationNode().data,
      selectedRunId: 'run-2',
      selectedOutputId: 'output-2',
    },
  } satisfies WorkflowImageGenerationNode
  return {
    ...input,
    nodes: [
      ...input.nodes,
      secondGeneration,
      {
        id: 'asset-1-node',
        type: 'image_asset',
        position: { x: 20, y: 240 },
        data: {
          assetId: 'asset-1',
          assetUrl: 'asset://asset-1',
          name: 'Asset 1',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
      {
        id: 'video-asset-1-node',
        type: 'video_asset',
        position: { x: 40, y: 260 },
        data: {
          assetId: 'video-asset-1',
          assetUrl: 'asset://video-asset-1',
          name: 'Video asset 1',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
      {
        id: 'audio-asset-1-node',
        type: 'audio_asset',
        position: { x: 60, y: 280 },
        data: {
          assetId: 'audio-asset-1',
          assetUrl: 'asset://audio-asset-1',
          name: 'Audio asset 1',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
      {
        ...imageResultNode(),
        id: 'image-result-2',
        position: { x: 340, y: 220 },
        data: {
          name: 'Generic image artifact',
          source: { kind: 'image_artifact', artifactId: 'artifact-2' },
          snapshot: snapshot('artifact-2', 'output-2', 0, 'task-2'),
        },
      },
      {
        id: 'video-1',
        type: 'video_generation',
        position: { x: 600, y: 100 },
        data: {
          label: 'Video',
          provider: 'hoodmagic',
          model: 'doubao-seedance-2-0-260128',
          resolution: '720p',
          ratio: '16:9',
          duration: 5,
          generateAudio: false,
          enableWebSearch: false,
          watermark: false,
          returnLastFrame: false,
        },
      },
    ],
    edges: [],
  }
}

const imageReferenceEdge = (
  id: string,
  sourceNodeId: string,
  targetNodeId = 'image-generation-1',
  order = 0,
): WorkflowEdge => ({
  id,
  sourceNodeId,
  sourceHandle: 'image',
  targetNodeId,
  targetHandle: 'referenceImages',
  order,
})

describe('strict image node and artifact identity', () => {
  it('accepts count boundaries and exactly the absent-or-complete selection states', () => {
    const selected = workflow()
    const withoutSelectionNode = imageGenerationNode()
    const {
      selectedRunId: _selectedRunId,
      selectedOutputId: _selectedOutputId,
      ...configuration
    } = withoutSelectionNode.data
    const withoutSelection = replaceNode(selected, {
      ...withoutSelectionNode,
      data: { ...configuration, count: 16 },
    })

    expect(sanitizeWorkflowDocument(selected)).toEqual(selected)
    expect(sanitizeWorkflowDocument(withoutSelection)).toEqual(withoutSelection)

    const invalidData = [
      { ...configuration, selectedRunId: 'run-1' },
      { ...configuration, selectedOutputId: 'output-1' },
      { ...configuration, selectedRunId: undefined, selectedOutputId: undefined },
      { ...configuration, selectedRunId: ' ', selectedOutputId: 'output-1' },
      { ...configuration, selectedRunId: 'run-1', selectedOutputId: '' },
      { ...configuration, count: 0 },
      { ...configuration, count: 17 },
      { ...configuration, count: 1.5 },
      { ...configuration, count: Number.MAX_SAFE_INTEGER + 1 },
      { ...configuration, providerProfileId: ' ' },
      { ...configuration, modelConfigId: '' },
      { ...configuration, size: ' ' },
      { ...configuration, quality: 'ultra' },
      { ...configuration, outputFormat: 'gif' },
      { ...configuration, upstreamModel: 'secret-provider-model' },
      { ...configuration, maxReferenceImages: 99 },
      { ...configuration, apiKey: 'secret' },
    ]
    for (const data of invalidData) {
      const invalid = replaceNode(selected, { ...withoutSelectionNode, data })
      expect(sanitizeWorkflowDocument(invalid)).toBeUndefined()
      expect(validationIssue(invalid)).toEqual({
        code: 'invalid_image_node',
        message: 'Workflow contains an invalid image node.',
        nodeId: 'image-generation-1',
      })
    }
  })

  it('accepts both artifact source branches and rejects malformed four-ID sources first', () => {
    const generic = workflow()
    generic.nodes = generic.nodes.map((node) =>
      node.type === 'image_result' && 'snapshot' in node.data
        ? {
            ...node,
            data: {
              ...node.data,
              source: { kind: 'image_artifact', artifactId: node.data.snapshot.id },
            },
          }
        : node,
    )
    expect(sanitizeWorkflowDocument(generic)).toEqual(generic)

    const result = imageResultNode()
    const malformedSources = [
      { kind: 'image_node_run', runId: 'run-1', outputId: 'output-1', artifactId: 'artifact-1' },
      { kind: 'image_node_run', workflowId: 'workflow-1', outputId: 'output-1', artifactId: 'artifact-1' },
      { kind: 'image_node_run', workflowId: 'workflow-1', runId: 'run-1', artifactId: 'artifact-1' },
      { kind: 'image_node_run', workflowId: 'workflow-1', runId: 'run-1', outputId: 'output-1' },
      { ...result.data.source, outputIndex: 0 },
      { ...result.data.source, resolvedUrl: 'https://provider.example/signed?token=secret' },
      { ...result.data.source, path: 'C:\\private\\artifact.png' },
    ]
    for (const source of malformedSources) {
      const invalid = replaceNode(workflow(), { ...result, data: { ...result.data, source } })
      expect(sanitizeWorkflowDocument(invalid)).toBeUndefined()
      expect(validationIssue(invalid)).toEqual({
        code: 'invalid_image_artifact_source',
        message: 'Workflow contains an invalid image artifact source.',
        nodeId: 'image-result-1',
      })
    }

    const sourcePriority = replaceNode(workflow(), {
      ...result,
      data: {
        ...result.data,
        source: { kind: 'image_node_run', workflowId: 'workflow-1' },
        unknownProviderPayload: true,
      },
    })
    expect(validationIssue(sourcePriority).code).toBe('invalid_image_artifact_source')

    const mismatchPriority = replaceNode(workflow(), {
      ...result,
      data: {
        ...result.data,
        source: { ...result.data.source, outputId: 'output-mismatch' },
        unknownProviderPayload: true,
      },
    })
    expect(validationIssue(mismatchPriority)).toEqual({
      code: 'invalid_image_artifact_source',
      message: 'Workflow contains an invalid image artifact source.',
      nodeId: 'image-result-1',
    })
  })

  it('accepts a V2 image result as a pinned artifact binding without a copied URL snapshot', () => {
    const document = workflow()
    document.nodes = document.nodes.map((node) =>
      node.type === 'image_result'
        ? {
            id: node.id,
            type: node.type,
            position: node.position,
            data: {
              name: node.data.name,
              binding: {
                mode: 'pinned' as const,
                sourceNodeId: 'image-generation-1',
                runId: 'run-v2-1',
                artifactId: 'artifact-v2-1',
              },
            },
          }
        : node,
    )

    expect(sanitizeWorkflowDocument(document)).toEqual(document)
    const result = document.nodes.find((node) => node.type === 'image_result')
    expect(result?.type === 'image_result' ? result.data : undefined).not.toHaveProperty('snapshot')

    const mixed = structuredClone(document)
    mixed.nodes = mixed.nodes.map((node) =>
      node.type === 'image_result' ? { ...node, data: { ...node.data, snapshot: snapshot('artifact-v2-1') } } : node,
    )
    expect(sanitizeWorkflowDocument(mixed)).toBeUndefined()
  })

  it.each([
    ['signed HTTPS URL', 'https://cdn.example/artifact.png?X-Amz-Signature=secret'],
    ['file URL', 'file:///C:/private/artifact.png'],
    ['UNC path', '\\\\server\\share\\artifact.png'],
    ['drive path', 'C:\\private\\artifact.png'],
    ['asset transport', 'asset://temporary-upstream-handle'],
    ['data URL', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'],
    ['raw Base64', 'QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFB'],
    ['file scheme without authority', 'file:C:/private/artifact.png'],
    ['single-slash HTTPS', 'https:/cdn.example/artifact.png'],
    ['relative forward-slash path', 'folder/private/artifact.png'],
    ['encoded file scheme without authority', 'file%3AC%3A%2Fprivate%2Fartifact.png'],
    ['encoded single-slash HTTPS', 'https%3A%2Fcdn.example%2Fartifact.png'],
    ['encoded relative forward-slash path', 'folder%2Fprivate%2Fartifact.png'],
  ])('rejects %s values from every image identity/hash slot', (_label, unsafeValue) => {
    const artifactIdentity = workflow()
    artifactIdentity.nodes = artifactIdentity.nodes.map((node) =>
      node.type === 'image_result' && 'snapshot' in node.data
        ? {
            ...node,
            data: {
              ...node.data,
              source: { kind: 'image_artifact', artifactId: unsafeValue },
              snapshot: {
                ...node.data.snapshot,
                id: unsafeValue,
                fileUrl: `hoodmagic-image://artifact/${encodeURIComponent(unsafeValue)}`,
              },
            },
          }
        : node,
    )
    expect(sanitizeWorkflowDocument(artifactIdentity)).toBeUndefined()

    const contentIdentity = workflow()
    contentIdentity.nodes = contentIdentity.nodes.map((node) =>
      node.type === 'image_result' && 'snapshot' in node.data
        ? { ...node, data: { ...node.data, snapshot: { ...node.data.snapshot, contentIdentity: unsafeValue } } }
        : node,
    )
    expect(sanitizeWorkflowDocument(contentIdentity)).toBeUndefined()

    const contentHash = workflow()
    contentHash.nodes = contentHash.nodes.map((node) =>
      node.type === 'image_result' && 'snapshot' in node.data
        ? { ...node, data: { ...node.data, snapshot: { ...node.data.snapshot, contentHash: unsafeValue } } }
        : node,
    )
    expect(sanitizeWorkflowDocument(contentHash)).toBeUndefined()

    const assetReferenceRun = imageRun()
    const assetReference = {
      ...assetReferenceRun,
      inputSnapshot: {
        ...assetReferenceRun.inputSnapshot,
        references: [
          {
            nodeId: 'asset-node',
            source: { kind: 'asset', assetId: unsafeValue },
            contentIdentity: unsafeValue,
            order: 0,
          },
        ],
      },
    }
    expect(sanitizeWorkflowNodeRun(assetReference)).toBeUndefined()

    const artifactReferenceRun = imageRun()
    const artifactReferenceSource = artifactReferenceRun.output?.artifacts[0]?.source
    if (!artifactReferenceSource) throw new Error('Expected an artifact source in the image-run fixture.')
    const artifactReference = {
      ...artifactReferenceRun,
      inputSnapshot: {
        ...artifactReferenceRun.inputSnapshot,
        references: [
          {
            nodeId: 'image-result-1',
            source: artifactReferenceSource,
            contentHash: unsafeValue,
            order: 0,
          },
        ],
      },
    }
    expect(sanitizeWorkflowNodeRun(artifactReference)).toBeUndefined()
  })

  it('binds the controlled preview and source identities and fails closed on lone surrogates', () => {
    const result = imageResultNode()
    const mismatchedSource = replaceNode(workflow(), {
      ...result,
      data: {
        ...result.data,
        source: { ...result.data.source, outputId: 'output-other' },
      },
    })
    expect(validationIssue(mismatchedSource).code).toBe('invalid_image_artifact_source')

    const wrongUrl = replaceNode(workflow(), {
      ...result,
      data: {
        ...result.data,
        snapshot: { ...result.data.snapshot, fileUrl: 'file:///C:/private/artifact-1.png' },
      },
    })
    expect(validationIssue(wrongUrl).code).toBe('invalid_image_node')

    const unsafeId = `artifact-${String.fromCharCode(0xd800)}`
    const loneSurrogate = replaceNode(workflow(), {
      ...result,
      data: {
        ...result.data,
        source: { kind: 'image_artifact', artifactId: unsafeId },
        snapshot: {
          ...result.data.snapshot,
          id: unsafeId,
          fileUrl: 'hoodmagic-image://artifact/invalid-surrogate',
        },
      },
    })
    expect(() => sanitizeWorkflowDocument(loneSurrogate)).not.toThrow()
    expect(sanitizeWorkflowDocument(loneSurrogate)).toBeUndefined()

    const promoted = workflow()
    promoted.nodes = promoted.nodes.map((node) =>
      node.type === 'image_result' && 'snapshot' in node.data
        ? {
            ...node,
            data: {
              ...node.data,
              snapshot: {
                ...node.data.snapshot,
                promotions: [
                  {
                    targetKind: 'public_url',
                    status: 'ready',
                    updatedAt: '2026-07-17T00:00:01.000Z',
                    userMessage: 'Ready',
                  },
                ],
              },
            },
          }
        : node,
    )
    expect(sanitizeWorkflowDocument(promoted)).toEqual(promoted)
    const internalPromotion = structuredClone(promoted) as unknown as Record<string, unknown>
    const nodes = internalPromotion.nodes as Array<Record<string, unknown>>
    const resultNode = nodes.find((node) => node.type === 'image_result')!
    const data = resultNode.data as Record<string, unknown>
    const publicSnapshot = data.snapshot as Record<string, unknown>
    const promotions = publicSnapshot.promotions as Array<Record<string, unknown>>
    promotions[0]!.targetId = 'internal-object-key'
    expect(sanitizeWorkflowDocument(internalPromotion)).toBeUndefined()
  })
})

describe('image connection matrix and graph invariants', () => {
  it('accepts every new prompt/reference pair and rejects invalid media pairs', () => {
    const input = graphWorkflow()
    const allowed: WorkflowEdge[] = [
      {
        id: 'prompt-image',
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'image-generation-1',
        targetHandle: 'prompt',
        order: 0,
      },
      imageReferenceEdge('asset-image', 'asset-1-node'),
      imageReferenceEdge('generated-image', 'image-generation-2'),
      imageReferenceEdge('result-image', 'image-result-1'),
      imageReferenceEdge('generated-video-image', 'image-generation-1', 'video-1'),
      imageReferenceEdge('result-video-image', 'image-result-1', 'video-1'),
    ]
    expect(allowed.map((edge) => validateWorkflowConnection(input, edge))).toEqual(allowed.map(() => ({ ok: true })))

    const invalid: WorkflowEdge[] = []
    for (const sourceNodeId of ['image-generation-2', 'image-result-1']) {
      for (const targetHandle of ['prompt', 'referenceVideos', 'referenceAudios'] as const) {
        invalid.push({
          id: `image-${sourceNodeId}-${targetHandle}`,
          sourceNodeId,
          sourceHandle: 'image',
          targetNodeId: 'image-generation-1',
          targetHandle,
          order: 0,
        })
      }
    }
    invalid.push(
      {
        id: 'video-generation-to-image-reference',
        sourceNodeId: 'video-1',
        sourceHandle: 'video',
        targetNodeId: 'image-generation-1',
        targetHandle: 'referenceImages',
        order: 0,
      },
      {
        id: 'video-asset-to-image-reference',
        sourceNodeId: 'video-asset-1-node',
        sourceHandle: 'video',
        targetNodeId: 'image-generation-1',
        targetHandle: 'referenceImages',
        order: 0,
      },
      {
        id: 'audio-asset-to-image-reference',
        sourceNodeId: 'audio-asset-1-node',
        sourceHandle: 'audio',
        targetNodeId: 'image-generation-1',
        targetHandle: 'referenceImages',
        order: 0,
      },
      {
        id: 'text-to-image-reference',
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'image-generation-1',
        targetHandle: 'referenceImages',
        order: 0,
      },
    )
    const everySourceIntoResult: WorkflowEdge[] = [
      ['prompt-1', 'text', 'prompt'],
      ['asset-1-node', 'image', 'referenceImages'],
      ['video-asset-1-node', 'video', 'referenceVideos'],
      ['audio-asset-1-node', 'audio', 'referenceAudios'],
      ['image-generation-1', 'image', 'referenceImages'],
      ['image-result-1', 'image', 'referenceImages'],
      ['video-1', 'video', 'referenceVideos'],
    ].map(([sourceNodeId, sourceHandle, targetHandle], index) => ({
      id: `input-${index}-to-image-result`,
      sourceNodeId: sourceNodeId!,
      sourceHandle: sourceHandle as WorkflowEdge['sourceHandle'],
      targetNodeId: 'image-result-2',
      targetHandle: targetHandle as WorkflowEdge['targetHandle'],
      order: 0,
    }))
    invalid.push(...everySourceIntoResult)
    for (const edge of invalid) {
      const result = validateWorkflowConnection(input, edge)
      expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toEqual(['incompatible_handles'])
    }
  })

  it('enforces image 16 separately from video 9 and preserves fan-out', () => {
    const input = graphWorkflow()
    const assets = Array.from({ length: 17 }, (_, index) => ({
      id: `capacity-asset-${index}`,
      type: 'image_asset' as const,
      position: { x: index, y: 500 },
      data: {
        assetId: `capacity-asset-${index}`,
        assetUrl: `asset://capacity-${index}`,
        name: `Capacity ${index}`,
        status: 'Active' as const,
        namespace: 'hoodmagic' as const,
      },
    }))
    const edges = assets
      .slice(0, 16)
      .map((node, index) => imageReferenceEdge(`capacity-edge-${index}`, node.id, 'image-generation-1', index))
    const atLimit = { ...input, nodes: [...input.nodes, ...assets], edges }
    const overflow = imageReferenceEdge('capacity-edge-16', assets[16]!.id, 'image-generation-1', 16)
    const result = validateWorkflowConnection(atLimit, overflow)
    expect(result.ok ? [] : result.issues).toEqual([
      {
        code: 'too_many_image_generation_references',
        message: 'Image generation nodes support at most 16 image references.',
        edgeId: 'capacity-edge-16',
      },
    ])

    const videoEdges = assets
      .slice(0, 9)
      .map((node, index) => imageReferenceEdge(`video-capacity-${index}`, node.id, 'video-1', index))
    const videoAtLimit = { ...input, nodes: [...input.nodes, ...assets], edges: videoEdges }
    const videoOverflow = validateWorkflowConnection(
      videoAtLimit,
      imageReferenceEdge('video-capacity-9', assets[9]!.id, 'video-1', 9),
    )
    expect(videoOverflow.ok ? [] : videoOverflow.issues.map((issue) => issue.code)).toEqual([
      'too_many_reference_images',
    ])

    expect(
      validateWorkflowConnection(
        { ...input, edges: [imageReferenceEdge('fanout-one', 'image-result-1')] },
        imageReferenceEdge('fanout-two', 'image-result-1', 'image-generation-2'),
      ),
    ).toEqual({ ok: true })
  })

  it('detects each stable duplicate class, non-contiguous order, and image cycles', () => {
    const input = graphWorkflow()
    const duplicateAssetNode = {
      ...(input.nodes.find((node) => node.id === 'asset-1-node') as Extract<WorkflowNode, { type: 'image_asset' }>),
      id: 'asset-duplicate-node',
      data: {
        ...(input.nodes.find((node) => node.id === 'asset-1-node') as Extract<WorkflowNode, { type: 'image_asset' }>)
          .data,
        name: 'Duplicate stable asset',
      },
    }
    const duplicateAsset = validateWorkflowConnection(
      {
        ...input,
        nodes: [...input.nodes, duplicateAssetNode],
        edges: [imageReferenceEdge('asset-original', 'asset-1-node')],
      },
      imageReferenceEdge('asset-duplicate', 'asset-duplicate-node', 'image-generation-1', 1),
    )
    expect(duplicateAsset.ok ? [] : duplicateAsset.issues).toEqual([
      {
        code: 'duplicate_asset_reference',
        message: 'Asset asset-1 is already connected to this image generation node.',
        edgeId: 'asset-duplicate',
      },
    ])

    const duplicateGeneration = validateWorkflowConnection(
      { ...input, edges: [imageReferenceEdge('generation-one', 'image-generation-2')] },
      imageReferenceEdge('generation-two', 'image-generation-2', 'image-generation-1', 1),
    )
    expect(duplicateGeneration.ok ? [] : duplicateGeneration.issues.map((issue) => issue.code)).toEqual([
      'duplicate_image_generation_reference',
    ])

    const duplicateResultNode = { ...imageResultNode(), id: 'image-result-duplicate-node' }
    const duplicateArtifact = validateWorkflowConnection(
      {
        ...input,
        nodes: [...input.nodes, duplicateResultNode],
        edges: [imageReferenceEdge('result-one', 'image-result-1')],
      },
      imageReferenceEdge('result-two', 'image-result-duplicate-node', 'image-generation-1', 1),
    )
    expect(duplicateArtifact.ok ? [] : duplicateArtifact.issues.map((issue) => issue.code)).toEqual([
      'duplicate_image_artifact_reference',
    ])

    const genericResult = input.nodes.find((node) => node.id === 'image-result-2') as WorkflowImageResultNode
    const genericDuplicate = { ...genericResult, id: 'image-result-3' }
    const duplicateGenericArtifact = validateWorkflowConnection(
      {
        ...input,
        nodes: [...input.nodes, genericDuplicate],
        edges: [imageReferenceEdge('generic-result-one', 'image-result-2')],
      },
      imageReferenceEdge('generic-result-two', 'image-result-3', 'image-generation-1', 1),
    )
    expect(duplicateGenericArtifact.ok ? [] : duplicateGenericArtifact.issues.map((issue) => issue.code)).toEqual([
      'duplicate_image_artifact_reference',
    ])

    const cycleBase = {
      ...input,
      edges: [imageReferenceEdge('image-one-two', 'image-generation-1', 'image-generation-2')],
    }
    const cycle = validateWorkflowConnection(
      cycleBase,
      imageReferenceEdge('image-two-one', 'image-generation-2', 'image-generation-1'),
    )
    expect(cycle.ok ? [] : cycle.issues.map((issue) => issue.code)).toEqual(['cycle'])
    const selfCycle = validateWorkflowConnection(
      input,
      imageReferenceEdge('image-self-cycle', 'image-generation-1', 'image-generation-1'),
    )
    expect(selfCycle.ok ? [] : selfCycle.issues.map((issue) => issue.code)).toEqual(['cycle'])

    const mixedCycleBase = {
      ...input,
      edges: [imageReferenceEdge('image-to-video', 'image-generation-1', 'video-1')],
    }
    const mixedCycle = validateWorkflowConnection(mixedCycleBase, {
      id: 'video-to-image-cycle',
      sourceNodeId: 'video-1',
      sourceHandle: 'video',
      targetNodeId: 'image-generation-1',
      targetHandle: 'referenceImages',
      order: 0,
    })
    expect(mixedCycle.ok ? [] : mixedCycle.issues.map((issue) => issue.code)).toEqual(['cycle'])
    expect(
      validationIssue({
        ...cycleBase,
        edges: [...cycleBase.edges, imageReferenceEdge('image-two-one', 'image-generation-2')],
      }).code,
    ).toBe('cycle')

    const gapped = {
      ...input,
      edges: [
        imageReferenceEdge('gap-zero', 'asset-1-node', 'image-generation-1', 0),
        imageReferenceEdge('gap-two', 'image-result-1', 'image-generation-1', 2),
      ],
    }
    expect(validationIssue(gapped).code).toBe('invalid_reference_order')
  })

  it('allows ordered video context prompts and keeps the image single-prompt restriction', () => {
    const input = graphWorkflow()
    const videoPrompt: WorkflowEdge = {
      id: 'video-prompt-one',
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'video-1',
      targetHandle: 'prompt',
      order: 0,
    }
    const imagePrompt = { ...videoPrompt, id: 'image-prompt-one', targetNodeId: 'image-generation-1' }
    const videoDuplicate = validateWorkflowConnection(
      { ...input, edges: [videoPrompt] },
      { ...videoPrompt, id: 'video-prompt-two' },
    )
    const imageDuplicate = validateWorkflowConnection(
      { ...input, edges: [imagePrompt] },
      { ...imagePrompt, id: 'image-prompt-two' },
    )

    expect(videoDuplicate).toEqual({ ok: true })
    expect(imageDuplicate.ok ? [] : imageDuplicate.issues).toEqual([
      {
        code: 'prompt_already_connected',
        message: 'An image generation node accepts at most one prompt connection.',
        edgeId: 'image-prompt-two',
      },
    ])
  })
})

const imageArtifactOutput = (
  artifactId: string,
  outputId: string,
  outputIndex: number,
  taskId = 'task-1',
): NonNullable<WorkflowImageNodeRun['output']>['artifacts'][number] => ({
  source: {
    kind: 'image_node_run',
    workflowId: 'workflow-1',
    runId: 'run-1',
    outputId,
    artifactId,
  },
  outputIndex,
  contentHash: `sha256:${artifactId}`,
  snapshot: { ...snapshot(artifactId, outputId, outputIndex, taskId), revisedPrompt: `Prompt ${outputId}` },
})

describe('strict image and legacy video run sanitizers', () => {
  it.each([
    'preparing',
    'submitting',
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'expired',
    'interrupted',
    'unknown',
  ] satisfies WorkflowNodeRunStatus[])('accepts image run status %s', (status) => {
    expect(sanitizeWorkflowNodeRun({ ...imageRun(), status })).toEqual({ ...imageRun(), status })
  })

  it('accepts ordered partial outputs with gaps and rejects ownership/order mismatches', () => {
    const valid = {
      ...imageRun(),
      taskId: 'task-1',
      output: {
        artifacts: [imageArtifactOutput('artifact-1', 'output-1', 0), imageArtifactOutput('artifact-3', 'output-3', 2)],
        createdAt: '2026-07-17T00:00:00.000Z',
      },
    } satisfies WorkflowImageNodeRun
    expect(sanitizeWorkflowNodeRun(valid)).toEqual(valid)
    expect(valid.output.artifacts.map((artifact) => artifact.snapshot.revisedPrompt)).toEqual([
      'Prompt output-1',
      'Prompt output-3',
    ])

    const invalidRuns = [
      { ...valid, taskId: ' ', output: { artifacts: [], createdAt: valid.output.createdAt } },
      { ...valid, output: { ...valid.output, artifacts: [valid.output.artifacts[1]!, valid.output.artifacts[0]!] } },
      {
        ...valid,
        output: {
          ...valid.output,
          artifacts: [
            valid.output.artifacts[0]!,
            {
              ...valid.output.artifacts[1]!,
              outputIndex: 0,
              snapshot: { ...valid.output.artifacts[1]!.snapshot, outputIndex: 0 },
            },
          ],
        },
      },
      {
        ...valid,
        output: {
          ...valid.output,
          artifacts: [
            {
              ...valid.output.artifacts[0]!,
              source: { ...valid.output.artifacts[0]!.source, workflowId: 'workflow-other' },
            },
          ],
        },
      },
      {
        ...valid,
        output: {
          ...valid.output,
          artifacts: [
            { ...valid.output.artifacts[0]!, source: { ...valid.output.artifacts[0]!.source, runId: 'run-other' } },
          ],
        },
      },
      {
        ...valid,
        output: {
          ...valid.output,
          artifacts: [
            {
              ...valid.output.artifacts[0]!,
              source: { ...valid.output.artifacts[0]!.source, outputId: 'output-other' },
            },
          ],
        },
      },
      {
        ...valid,
        output: {
          ...valid.output,
          artifacts: [
            {
              ...valid.output.artifacts[0]!,
              source: { ...valid.output.artifacts[0]!.source, artifactId: 'artifact-other' },
            },
          ],
        },
      },
      {
        ...valid,
        output: { ...valid.output, artifacts: [{ ...valid.output.artifacts[0]!, contentHash: 'sha256:other' }] },
      },
      { ...valid, output: { ...valid.output, artifacts: [{ ...valid.output.artifacts[0]!, outputIndex: 1 }] } },
      {
        ...valid,
        output: {
          ...valid.output,
          artifacts: [
            { ...valid.output.artifacts[0]!, snapshot: { ...valid.output.artifacts[0]!.snapshot, outputIndex: 1 } },
          ],
        },
      },
      {
        ...valid,
        output: {
          ...valid.output,
          artifacts: [
            {
              ...valid.output.artifacts[0]!,
              snapshot: { ...valid.output.artifacts[0]!.snapshot, taskId: 'task-other' },
            },
          ],
        },
      },
      { ...valid, output: { ...valid.output, artifacts: [{ ...valid.output.artifacts[0]!, bytes: 'base64-secret' }] } },
      { ...valid, error: { message: 'safe', cause: { Authorization: 'Bearer secret' } } },
    ]
    for (const invalid of invalidRuns) {
      expect(sanitizeWorkflowNodeRun(invalid)).toBeUndefined()
    }
    const { taskId: _taskId, ...withoutTask } = valid
    expect(sanitizeWorkflowNodeRun(withoutTask)).toBeUndefined()
  })

  it.each(['outputId', 'artifactId'] as const)(
    'rejects a duplicate stable image output %s across distinct increasing output indices',
    (identity) => {
      const duplicate = {
        ...imageRun(),
        taskId: 'task-1',
        output: {
          artifacts: [
            imageArtifactOutput('artifact-1', 'output-1', 0),
            imageArtifactOutput('artifact-3', 'output-3', 2),
          ],
          createdAt: '2026-07-17T00:00:00.000Z',
        },
      } satisfies WorkflowImageNodeRun
      const [first, second] = duplicate.output.artifacts as unknown as Array<{
        source: Record<string, unknown>
        snapshot: Record<string, unknown>
      }>
      if (identity === 'outputId') {
        second!.source.outputId = first!.source.outputId
        second!.snapshot.outputId = first!.snapshot.outputId
      } else {
        second!.source.artifactId = first!.source.artifactId
        second!.snapshot.id = first!.snapshot.id
        second!.snapshot.fileUrl = first!.snapshot.fileUrl
      }

      expect(duplicate.output.artifacts.map((artifact) => artifact.outputIndex)).toEqual([0, 2])
      expect(sanitizeWorkflowNodeRun(duplicate)).toBeUndefined()
    },
  )

  const taskFallback = {
    code: 'image_task_failed',
    message: 'Image workflow task failed.',
  } as const
  const warningFallback = {
    code: 'image_partial_output_failed',
    message: 'One or more requested image outputs could not be completed.',
  } as const

  it.each([
    ['submission_outcome_unknown', 'The app restarted before image task submission could be confirmed.'],
    ['image_task_create_failed', 'Image workflow task preparation failed.'],
    ['image_reference_limit_exceeded', 'The current image model accepts fewer reference images.'],
    ['image_task_origin_invalid', 'Image workflow task ownership validation failed.'],
    ['image_reference_preparation_failed', 'Image workflow reference preparation failed.'],
    ['image_task_failed', 'Image workflow task failed.'],
    ['image_task_output_invalid', 'Image task outputs failed ownership validation.'],
    ['image_task_prepare_failed', 'Image task preparation failed.'],
    ['image_task_configuration_changed', 'Image task configuration changed before execution.'],
    [
      'image_provider_request_failed',
      'Image provider request failed; upstream acceptance and charging may be unknown.',
    ],
    ['image_no_successful_outputs', 'The image provider returned no output that could be persisted.'],
    ['interrupted_ambiguous', 'Image generation was interrupted; upstream acceptance and charging are unknown.'],
    ['image_partial_output_failed', 'One or more requested image outputs could not be completed.'],
  ] as const)('constructs the locally owned %s catalog diagnostic', (kind, message) => {
    expect(createWorkflowImageDiagnostic({ kind })).toEqual({ code: kind, message })
  })

  it('constructs controlled ordinal templates only for output ordinals 1 through 16', () => {
    expect(
      createWorkflowImageDiagnostic({
        kind: 'image_output_persist_failed',
        outputOrdinal: 1,
      }),
    ).toEqual({
      code: 'image_output_persist_failed',
      message: 'Image output 1 could not be persisted.',
    })
    expect(
      createWorkflowImageDiagnostic({
        kind: 'image_output_missing',
        outputOrdinal: 16,
      }),
    ).toEqual({
      code: 'image_output_missing',
      message: 'Image output 16 was not returned by the provider.',
    })
    for (const outputOrdinal of [0, 17, 1.5, Number.NaN]) {
      expect(
        createWorkflowImageDiagnostic({
          kind: 'image_output_missing',
          outputOrdinal,
        }),
      ).toEqual(warningFallback)
    }
  })

  it('fails closed for hostile runtime factory inputs before considering an ordinal', () => {
    const createRuntimeDiagnostic = createWorkflowImageDiagnostic as unknown as (
      value: unknown,
    ) => ReturnType<typeof createWorkflowImageDiagnostic>
    const hostileInputs = [null, undefined, {}, [], { kind: 'api_key=runtime-factory-sentinel', outputOrdinal: 1 }]

    for (const input of hostileInputs) {
      expect(() => createRuntimeDiagnostic(input)).not.toThrow()
      const diagnostic = createRuntimeDiagnostic(input)
      expect(diagnostic).toEqual(taskFallback)
      expect(JSON.stringify(diagnostic)).not.toContain('runtime-factory-sentinel')
    }
    expect(
      createRuntimeDiagnostic({
        kind: 'image_output_missing',
        outputOrdinal: 1,
      }),
    ).toEqual({
      code: 'image_output_missing',
      message: 'Image output 1 was not returned by the provider.',
    })
  })

  it('projects create and Foundation task values without returning their source messages', () => {
    expect(projectWorkflowImageCreateDiagnostic(new Error('private generic create sentinel'))).toEqual({
      code: 'image_task_create_failed',
      message: 'Image workflow task preparation failed.',
    })
    expect(
      projectWorkflowImageCreateDiagnostic({
        kind: 'image_task_prepare_failed',
      }),
    ).toEqual({
      code: 'image_task_prepare_failed',
      message: 'Image task preparation failed.',
    })
    expect(
      projectWorkflowImageTaskDiagnostic(
        {
          code: 'image_task_configuration_changed',
          message: 'private known task sentinel',
        },
        'task_error',
      ),
    ).toEqual({
      code: 'image_task_configuration_changed',
      message: 'Image task configuration changed before execution.',
    })
    expect(
      projectWorkflowImageTaskDiagnostic(
        {
          code: 'unknown_task_code',
          message: 'private unknown task sentinel',
        },
        'task_error',
      ),
    ).toEqual(taskFallback)
    const mismatchDiagnostic = projectWorkflowImageTaskDiagnostic(
      {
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
      },
      'task_error',
    )
    expect(mismatchDiagnostic).toEqual({
      code: 'image_output_size_mismatch',
      message: 'Image output dimensions do not match the requested output size.',
      outputSize: {
        expectedWidth: 1536,
        expectedHeight: 2048,
        actualWidth: 1536,
        actualHeight: 1024,
      },
    })
    expect(JSON.stringify(mismatchDiagnostic)).not.toMatch(
      /provider\.example|task-message-sentinel|endpoint-sentinel|response-sentinel|C:\\private|f{64}/u,
    )
    const mismatchWarning = projectWorkflowImageTaskDiagnostic(
      {
        code: 'image_output_size_mismatch',
        message: 'https://provider.example/private?fixture=warning-message-sentinel',
        outputSize: {
          expectedWidth: 1536,
          expectedHeight: 2048,
          actualWidth: 1536,
          actualHeight: 1024,
        },
        endpoint: 'https://provider.example/private',
        filePath: 'C:\\private\\output.png',
        contentHash: 'f'.repeat(64),
      },
      'task_warning',
    )
    expect(mismatchWarning).toEqual({
      code: 'image_output_size_mismatch',
      message: 'Image output dimensions do not match the requested output size.',
      outputSize: {
        expectedWidth: 1536,
        expectedHeight: 2048,
        actualWidth: 1536,
        actualHeight: 1024,
      },
    })
    expect(JSON.stringify(mismatchWarning)).not.toMatch(/provider\.example|warning-message-sentinel|C:\\private|f{64}/u)
    expect(
      projectWorkflowImageTaskDiagnostic(
        {
          code: 'image_output_missing',
          message: 'Image output 1 was not returned by the provider.',
        },
        'task_warning',
      ),
    ).toEqual(warningFallback)
  })

  it('keeps finite catalog fixture text including Chinese, ratios, slashes, placeholders, and versions', () => {
    const fixtureDiagnostic = createWorkflowImageDiagnosticCatalog({
      fixture_chinese: '图像输出已准备好。',
      fixture_ratio: '已保留 1/3 个 input/output 项。',
      fixture_placeholder: 'Use {count} placeholders.',
      fixture_version: 'Version 1.2.3 remains supported.',
    } as const)

    expect(fixtureDiagnostic('fixture_chinese')).toEqual({
      code: 'fixture_chinese',
      message: '图像输出已准备好。',
    })
    expect(fixtureDiagnostic('fixture_ratio')).toEqual({
      code: 'fixture_ratio',
      message: '已保留 1/3 个 input/output 项。',
    })
    expect(fixtureDiagnostic('fixture_placeholder')).toEqual({
      code: 'fixture_placeholder',
      message: 'Use {count} placeholders.',
    })
    expect(fixtureDiagnostic('fixture_version')).toEqual({
      code: 'fixture_version',
      message: 'Version 1.2.3 remains supported.',
    })
  })

  it('regenerates known fixed diagnostics and discards supplied messages', () => {
    const source = {
      code: 'image_provider_request_failed',
      message: 'https://provider.example/private?fixture=source-message-sentinel',
    }
    const input = { ...imageRun(), status: 'failed' as const, error: source }
    const sanitized = sanitizeWorkflowNodeRun(input)
    const sanitizedError = sanitized?.mediaKind === 'image' ? sanitized.error : undefined

    expect(sanitizedError).toEqual({
      code: 'image_provider_request_failed',
      message: 'Image provider request failed; upstream acceptance and charging may be unknown.',
    })
    expect(sanitizedError).not.toBe(source)
    expect(JSON.stringify(sanitized)).not.toContain('source-message-sentinel')
    expect(source).toEqual({
      code: 'image_provider_request_failed',
      message: 'https://provider.example/private?fixture=source-message-sentinel',
    })
  })

  it('persists only a valid bounded output-size mismatch tuple for failed and partial-success image runs', () => {
    const sentinel = 'https://provider.example/private?fixture=output-size-sentinel'
    const source = {
      code: 'image_output_size_mismatch',
      message: sentinel,
      outputSize: {
        expectedWidth: 1536,
        expectedHeight: 2048,
        actualWidth: 1536,
        actualHeight: 1024,
      },
      endpoint: sentinel,
      rawResponse: '{"body":"response-sentinel"}',
      filePath: 'C:\\private\\output.png',
      contentHash: 'f'.repeat(64),
    }
    const sanitized = sanitizeWorkflowNodeRun({
      ...imageRun(),
      status: 'failed',
      error: source,
    })

    expect(sanitized?.error).toEqual({
      code: 'image_output_size_mismatch',
      message: 'Image output dimensions do not match the requested output size.',
      outputSize: {
        expectedWidth: 1536,
        expectedHeight: 2048,
        actualWidth: 1536,
        actualHeight: 1024,
      },
    })
    expect(JSON.stringify(sanitized)).not.toMatch(/output-size-sentinel|response-sentinel|C:\\private|f{64}/u)
    const partialSuccess = sanitizeWorkflowNodeRun({
      ...imageRun(),
      output: {
        ...imageRun().output!,
        outputCount: 1,
        failedOutputCount: 1,
        warnings: [
          {
            code: 'image_output_size_mismatch',
            message: sentinel,
            outputSize: source.outputSize,
          },
        ],
      },
    })
    expect(partialSuccess?.mediaKind === 'image' ? partialSuccess.output?.warnings : undefined).toEqual([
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
    expect(JSON.stringify(partialSuccess)).not.toContain(sentinel)
    expect(
      projectWorkflowImageTaskDiagnostic(
        {
          ...source,
          outputSize: {
            ...source.outputSize,
            unexpectedNestedValue: sentinel,
          },
        },
        'task_warning',
      ),
    ).toEqual(warningFallback)

    for (const outputSize of [
      { ...source.outputSize, actualHeight: 0 },
      { ...source.outputSize, expectedWidth: Number.MAX_SAFE_INTEGER },
      { ...source.outputSize, unexpectedNestedValue: sentinel },
    ]) {
      const invalid = sanitizeWorkflowNodeRun({
        ...imageRun(),
        status: 'failed',
        error: { ...source, outputSize },
      })
      expect(invalid).toMatchObject({ error: taskFallback })
      expect(invalid).not.toHaveProperty('error.outputSize')
      expect(JSON.stringify(invalid)).not.toContain(sentinel)
    }

    const nonMismatch = projectWorkflowImageTaskDiagnostic(
      {
        code: 'image_task_configuration_changed',
        message: sentinel,
        outputSize: source.outputSize,
      },
      'task_error',
    )
    expect(nonMismatch).toEqual({
      code: 'image_task_configuration_changed',
      message: 'Image task configuration changed before execution.',
    })
    expect(nonMismatch).not.toHaveProperty('outputSize')
  })

  it.each([
    ['unknown code', { code: 'provider_private_code', message: 'Ordinary English prose.' }],
    ['code-less English', { message: 'Successful outputs remain available.' }],
    ['code-less Chinese', { message: '图像生成失败，请重试。' }],
    ['ratio', { message: '1/3 outputs failed.' }],
    ['input/output', { message: 'Retry input/output selection.' }],
    ['placeholder', { message: 'Use {count} placeholders.' }],
    ['version', { message: 'Version 1.2.3 remains supported.' }],
    ['blank strings', { code: '', message: '' }],
  ])('canonicalizes legacy image run errors to the task fallback: %s', (_label, error) => {
    expect(sanitizeWorkflowNodeRun({ ...imageRun(), status: 'failed', error })).toMatchObject({
      error: taskFallback,
    })
  })

  it('canonicalizes exact and overlong arbitrary text without scanning or round-tripping it', () => {
    const exactMessage = 'x'.repeat(8_192)
    const run = imageRun()
    const sanitized = sanitizeWorkflowNodeRun({
      ...run,
      status: 'failed',
      error: { code: 'legacy_code', message: exactMessage },
      output: {
        ...run.output!,
        outputCount: run.output!.artifacts.length,
        failedOutputCount: 1,
        warnings: [
          { message: exactMessage },
          { message: `${exactMessage}x` },
          { code: 'x'.repeat(257), message: 'short' },
        ],
      },
    })
    const sanitizedOutput = sanitized?.mediaKind === 'image' ? sanitized.output : undefined

    expect(sanitized?.error).toEqual(taskFallback)
    expect(sanitizedOutput?.warnings).toEqual([warningFallback, warningFallback, warningFallback])
    expect(JSON.stringify(sanitized)).not.toContain(exactMessage)
  })

  it.each([
    [
      'warning-only fixed kind',
      {
        code: 'image_partial_output_failed',
        message: 'One or more requested image outputs could not be completed.',
      },
    ],
    [
      'warning-only ordinal kind',
      {
        code: 'image_output_missing',
        message: 'Image output 1 was not returned by the provider.',
      },
    ],
  ])('canonicalizes an error-context %s to the error fallback', (_label, error) => {
    expect(
      sanitizeWorkflowNodeRun({
        ...imageRun(),
        status: 'failed',
        error,
      }),
    ).toMatchObject({ error: taskFallback })
  })

  it('canonicalizes error-only fixed kinds in warning context to the warning fallback', () => {
    const run = imageRun()
    const sanitized = sanitizeWorkflowNodeRun({
      ...run,
      output: {
        ...run.output!,
        outputCount: run.output!.artifacts.length,
        failedOutputCount: 1,
        warnings: [
          {
            code: 'image_provider_request_failed',
            message: 'Image provider request failed; upstream acceptance and charging may be unknown.',
          },
          {
            code: 'image_task_failed',
            message: 'Image workflow task failed.',
          },
          {
            code: 'image_partial_output_failed',
            message: 'tampered warning-only message',
          },
        ],
      },
    })
    const sanitizedOutput = sanitized?.mediaKind === 'image' ? sanitized.output : undefined

    expect(sanitizedOutput?.warnings).toEqual([warningFallback, warningFallback, warningFallback])
  })

  it('regenerates exact ordinal warnings and falls back for malformed or out-of-range templates', () => {
    const run = imageRun()
    const warnings = [
      { code: 'image_output_persist_failed', message: 'Image output 1 could not be persisted.' },
      { code: 'image_output_missing', message: 'Image output 16 was not returned by the provider.' },
      {
        code: 'image_output_persist_failed',
        message: 'Image output 2 could not be persisted. source-template-sentinel',
      },
      {
        code: 'image_output_missing',
        message: 'Image output 17 was not returned by the provider.',
      },
    ]
    const sanitized = sanitizeWorkflowNodeRun({
      ...run,
      output: {
        ...run.output!,
        outputCount: run.output!.artifacts.length,
        failedOutputCount: 1,
        warnings,
      },
    })
    const sanitizedOutput = sanitized?.mediaKind === 'image' ? sanitized.output : undefined

    expect(sanitizedOutput?.warnings).toEqual([
      { code: 'image_output_persist_failed', message: 'Image output 1 could not be persisted.' },
      { code: 'image_output_missing', message: 'Image output 16 was not returned by the provider.' },
      warningFallback,
      warningFallback,
    ])
    expect(JSON.stringify(sanitized)).not.toContain('source-template-sentinel')
  })

  it('deep-clones canonical partial-success warnings', () => {
    const warnings = [
      { code: 'image_provider_request_failed', message: 'tampered provider message' },
      { code: 'image_output_missing', message: 'Image output 3 was not returned by the provider.' },
    ]
    const output = {
      artifacts: [imageArtifactOutput('artifact-1', 'output-1', 0), imageArtifactOutput('artifact-3', 'output-3', 2)],
      outputCount: 2,
      failedOutputCount: 1,
      warnings,
      createdAt: '2026-07-17T00:00:00.000Z',
    } satisfies WorkflowImageRunOutput
    const input = {
      ...imageRun(),
      inputSnapshot: { ...imageRun().inputSnapshot, count: 3 },
      taskId: 'task-1',
      output,
    } satisfies WorkflowImageNodeRun

    const sanitized = sanitizeWorkflowNodeRun(input)
    const sanitizedOutput = sanitized?.mediaKind === 'image' ? sanitized.output : undefined

    expect(sanitizedOutput).not.toBe(output)
    expect(sanitizedOutput?.warnings).not.toBe(warnings)
    expect(sanitizedOutput?.warnings).toEqual([
      warningFallback,
      { code: 'image_output_missing', message: 'Image output 3 was not returned by the provider.' },
    ])
    warnings[0]!.message = 'Caller-owned mutation.'
    expect(sanitizedOutput?.warnings?.[0]?.message).toBe('One or more requested image outputs could not be completed.')
  })

  it('keeps old Task 1 image run outputs readable when partial-success metadata is omitted', () => {
    const input = imageRun()
    const sanitized = sanitizeWorkflowNodeRun(input)
    const sanitizedOutput = sanitized?.mediaKind === 'image' ? sanitized.output : undefined

    expect(sanitized).toEqual(input)
    expect(sanitizedOutput).not.toHaveProperty('outputCount')
    expect(sanitizedOutput).not.toHaveProperty('failedOutputCount')
    expect(sanitizedOutput).not.toHaveProperty('warnings')
  })

  it.each([
    ['outputCount mismatch', { outputCount: 1 }],
    ['negative outputCount', { outputCount: -1 }],
    ['fractional outputCount', { outputCount: 1.5 }],
    ['unsafe outputCount', { outputCount: Number.MAX_SAFE_INTEGER + 1 }],
    ['negative failedOutputCount', { failedOutputCount: -1 }],
    ['fractional failedOutputCount', { failedOutputCount: 0.5 }],
    ['unsafe failedOutputCount', { failedOutputCount: Number.MAX_SAFE_INTEGER + 1 }],
    ['unknown output key', { providerResponse: 'internal' }],
    ['own undefined outputCount', { outputCount: undefined }],
    ['own undefined failedOutputCount', { failedOutputCount: undefined }],
    ['own undefined warnings', { warnings: undefined }],
  ])('rejects invalid partial-success output metadata: %s', (_label, replacement) => {
    const run = imageRun()
    const artifacts = [
      imageArtifactOutput('artifact-1', 'output-1', 0),
      imageArtifactOutput('artifact-3', 'output-3', 2),
    ]
    const output = {
      artifacts,
      outputCount: artifacts.length,
      failedOutputCount: 1,
      warnings: [{ message: 'One requested image could not be generated.' }],
      createdAt: run.output!.createdAt,
      ...replacement,
    }

    expect(sanitizeWorkflowNodeRun({ ...run, output })).toBeUndefined()
  })

  it.each([
    ['missing message', { code: 'image_task_failed' }],
    ['own undefined message', { message: undefined }],
    ['non-string message', { message: 7 }],
    ['own undefined code', { code: undefined, message: 'legacy' }],
    ['non-string code', { code: 7, message: 'legacy' }],
    ['unknown key', { message: 'legacy', providerResponse: 'private' }],
  ])('rejects structurally corrupt image run errors: %s', (_label, error) => {
    expect(sanitizeWorkflowNodeRun({ ...imageRun(), status: 'failed', error })).toBeUndefined()
  })

  it.each([
    ['non-array warnings', { warnings: 'warning' }],
    ['non-record warning', { warnings: ['warning'] }],
    ['missing message', { warnings: [{ code: 'image_output_missing' }] }],
    ['own undefined message', { warnings: [{ message: undefined }] }],
    ['non-string message', { warnings: [{ message: 7 }] }],
    ['own undefined code', { warnings: [{ code: undefined, message: 'legacy' }] }],
    ['non-string code', { warnings: [{ code: 7, message: 'legacy' }] }],
    ['unknown warning key', { warnings: [{ message: 'legacy', endpoint: 'internal' }] }],
  ])('rejects structurally corrupt image warning metadata: %s', (_label, replacement) => {
    const run = imageRun()
    const output = {
      ...run.output!,
      outputCount: run.output!.artifacts.length,
      failedOutputCount: 1,
      ...replacement,
    }

    expect(sanitizeWorkflowNodeRun({ ...run, output })).toBeUndefined()
  })

  it('canonicalizes a bounded deterministic hostile mutation corpus without mutating inputs', () => {
    const hostileSeeds = [
      ['https://provider.example/private-sentinel-url', 'private-sentinel-url'],
      ['{"body":"private-sentinel-json"}', 'private-sentinel-json'],
      ['C:\\private\\private-sentinel-path.json', 'private-sentinel-path'],
      ['api_key=private-sentinel-credential', 'private-sentinel-credential'],
      ['opaque_private-sentinel-token_4fL8kP', 'private-sentinel-token'],
      ['https%3A%2F%2Fprovider.example%2Fprivate-sentinel-percent', 'private-sentinel-percent'],
      ['https\\u003A\\u002F\\u002Fprovider.example\\u002Fprivate-sentinel-js', 'private-sentinel-js'],
      ['Bearer private-sentinel-bearer', 'private-sentinel-bearer'],
      ['Basic private-sentinel-basic', 'private-sentinel-basic'],
      ['folder/private-sentinel-relative', 'private-sentinel-relative'],
      ['payload=QUFBQUFBprivate-sentinel-base64', 'private-sentinel-base64'],
      ['eyJhbGciOiJub25lIn0.private-sentinel-jwt.signature', 'private-sentinel-jwt'],
      ['api\u0000_key=private-sentinel-control', 'private-sentinel-control'],
      ['ａｐｉ＿ｋｅｙ＝private-sentinel-unicode', 'private-sentinel-unicode'],
      ['输入/输出 private-sentinel-chinese', 'private-sentinel-chinese'],
      ['blob:private-sentinel-blob', 'private-sentinel-blob'],
    ] as const
    const wrappers = [
      (value: string) => value,
      (value: string) => `prefix ${value}`,
      (value: string) => `${value} suffix`,
      (value: string) => `{"error":"${value.replaceAll('"', '\\"')}"}`,
      (value: string) => `[${value}]`,
      (value: string) => encodeURIComponent(value),
      (value: string) => `message=${value}`,
      (value: string) => value.repeat(600),
    ] as const
    const candidates = new Set<string>()
    for (const [seed] of hostileSeeds) {
      for (const wrap of wrappers) {
        if (candidates.size >= 256) break
        candidates.add(wrap(seed).slice(0, 8_193))
      }
    }
    const contexts = ['error', 'warning'] as const
    expect(candidates.size * contexts.length).toBeLessThanOrEqual(512)

    for (const candidate of candidates) {
      for (const context of contexts) {
        const diagnostic = { code: 'unknown_source_code', message: candidate }
        const before = structuredClone(diagnostic)
        const sourceRun =
          context === 'error'
            ? { ...imageRun(), status: 'failed' as const, error: diagnostic }
            : {
                ...imageRun(),
                output: {
                  ...imageRun().output!,
                  outputCount: imageRun().output!.artifacts.length,
                  failedOutputCount: 1,
                  warnings: [diagnostic],
                },
              }
        const sanitized = sanitizeWorkflowNodeRun(sourceRun)
        const projected =
          context === 'error'
            ? sanitized?.error
            : sanitized?.mediaKind === 'image'
              ? sanitized.output?.warnings?.[0]
              : undefined

        expect(projected).toEqual(context === 'error' ? taskFallback : warningFallback)
        expect(diagnostic).toEqual(before)
        const serialized = JSON.stringify(sanitized)
        for (const [, sentinel] of hostileSeeds) {
          expect(serialized).not.toContain(sentinel)
        }
      }
    }
  })

  it('keeps stable image input references transport-free and rejects unknown nested fields', () => {
    const run = imageRun()
    const withReferences = {
      ...run,
      inputSnapshot: {
        ...run.inputSnapshot,
        references: [
          {
            nodeId: 'asset-node',
            source: { kind: 'asset', assetId: 'asset-1' },
            contentIdentity: 'asset-content-1',
            order: 0,
          },
          {
            nodeId: 'image-result-1',
            source: run.output!.artifacts[0]!.source,
            contentHash: run.output!.artifacts[0]!.contentHash,
            order: 1,
          },
        ],
      },
    }
    const sanitized = sanitizeWorkflowNodeRun(withReferences)
    expect(sanitized).toEqual(withReferences)
    expect(JSON.stringify(sanitized)).not.toContain('resolvedUrl')

    const unsafe = structuredClone(withReferences) as unknown as Record<string, unknown>
    const inputSnapshot = unsafe.inputSnapshot as Record<string, unknown>
    const references = inputSnapshot.references as Array<Record<string, unknown>>
    references[0]!.resolvedUrl = 'https://provider.example/private'
    expect(sanitizeWorkflowNodeRun(unsafe)).toBeUndefined()
  })

  it('reconstructs generated-image transport in canonical mixed-media order without mutating the skeleton', () => {
    const hash = 'a'.repeat(64)
    const source = {
      kind: 'image_node_run' as const,
      workflowId: 'workflow-1',
      runId: 'run-1',
      outputId: 'output-1',
      artifactId: 'artifact-1',
    }
    const skeleton = {
      provider: 'volcengine' as const,
      model: 'model',
      prompt: 'prompt',
      mode: 'reference' as const,
      content: [
        { type: 'text' as const, text: 'prompt' },
        {
          type: 'video_url' as const,
          video_url: { url: 'https://cdn.example/video.mp4' },
          role: 'reference_video' as const,
          assetType: 'Video' as const,
        },
      ],
      resolution: '720p' as const,
      ratio: '16:9' as const,
      duration: 5,
      generateAudio: false,
    }
    const snapshot = {
      promptNodeId: 'prompt-1',
      prompt: 'prompt',
      provider: 'volcengine' as const,
      providerProfileFingerprint: 'profile',
      model: 'model',
      resolution: '720p' as const,
      ratio: '16:9' as const,
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
      references: [
        {
          nodeId: 'image-1',
          source,
          contentHash: hash,
          order: 0,
          mediaType: 'Image' as const,
          role: 'reference_image' as const,
        },
        {
          nodeId: 'video-1',
          source: { kind: 'node_run' as const, workflowId: 'workflow-1', runId: 'video-run' },
          contentIdentity: 'workflow-run:workflow-1:video-run',
          resolvedUrl: 'https://cdn.example/video.mp4',
          order: 0,
          mediaType: 'Video' as const,
          role: 'reference_video' as const,
        },
      ],
    }
    const finalRequest = buildWorkflowVideoRequestWithGeneratedImages(skeleton, snapshot, [
      { source, contentHash: hash, resolvedUrl: 'https://cdn.example/image.png' },
    ])
    expect(finalRequest.content.map((item) => item.type)).toEqual(['text', 'image_url', 'video_url'])
    expect(skeleton.content.map((item) => item.type)).toEqual(['text', 'video_url'])
  })

  it('recursively reconstructs legacy video runs and rejects nested unknown usage keys', () => {
    const videoWorkflow = createPrimaryWorkflow('legacy-video', '2026-07-17T00:00:00.000Z')
    videoWorkflow.nodes = videoWorkflow.nodes.map((node) => {
      if (node.type === 'prompt') return { ...node, data: { ...node.data, text: 'Legacy video' } }
      return node.type === 'video_generation'
        ? { ...node, data: { ...node.data, provider: 'hoodmagic', model: 'test-video-model' } }
        : node
    })
    const compiled = compileWorkflowVideoRequest(videoWorkflow, 'video-1', { conversationId: 'legacy' })
    const legacy: WorkflowVideoNodeRun = {
      id: 'video-run-1',
      commandId: 'video-command-1',
      workflowId: videoWorkflow.id,
      nodeId: 'video-1',
      status: 'succeeded',
      inputSnapshot: compiled.snapshot,
      inputFingerprint: compiled.inputFingerprint,
      request: compiled.request,
      taskId: 'video-task-1',
      output: {
        availability: 'available',
        videoUrl: 'https://cdn.example/video.mp4',
        usage: { totalTokens: 4, completionTokens: 3, toolUsage: { webSearch: 1 } },
        createdAt: '2026-07-17T00:00:00.000Z',
      },
      error: { code: 'historical', message: 'Historical safe message', type: 'provider' },
      createdAt: '2026-07-17T00:00:00.000Z',
      updatedAt: '2026-07-17T00:00:01.000Z',
      completedAt: '2026-07-17T00:00:01.000Z',
    }
    const sanitized = sanitizeWorkflowNodeRun(legacy)
    expect(sanitized).toEqual(legacy)
    expectNoSharedObjects(legacy, sanitized)
    expect(sanitizeWorkflowNodeRun({ ...legacy, mediaKind: 'video' })).toEqual({
      ...legacy,
      mediaKind: 'video',
    })

    const fullLegacy = structuredClone(legacy) as unknown as Record<string, unknown>
    const fullInput = fullLegacy.inputSnapshot as Record<string, unknown>
    fullInput.references = [
      {
        nodeId: 'legacy-image-node',
        assetId: 'legacy-image',
        contentIdentity: 'asset://legacy-image',
        resolvedUrl: 'https://cdn.example/legacy-image.png',
        order: 0,
      },
      {
        nodeId: 'legacy-video-node',
        assetId: 'legacy-video',
        contentIdentity: 'asset://legacy-video',
        resolvedUrl: 'https://cdn.example/legacy-video.mp4',
        order: 1,
        mediaType: 'Video',
        role: 'reference_video',
      },
      {
        nodeId: 'legacy-audio-node',
        assetId: 'legacy-audio',
        contentIdentity: 'asset://legacy-audio',
        resolvedUrl: 'https://cdn.example/legacy-audio.mp3',
        order: 2,
        mediaType: 'Audio',
        role: 'reference_audio',
      },
      {
        nodeId: 'legacy-generated-node',
        source: {
          kind: 'node_run',
          workflowId: videoWorkflow.id,
          runId: 'legacy-upstream-run',
        },
        contentIdentity: `workflow-run:${videoWorkflow.id}:legacy-upstream-run`,
        resolvedUrl: 'https://cdn.example/legacy-upstream.mp4',
        order: 3,
        mediaType: 'Video',
        role: 'reference_video',
      },
    ]
    const fullRequest = fullLegacy.request as Record<string, unknown>
    fullRequest.mode = 'reference'
    fullRequest.seed = 42
    fullRequest.watermark = true
    fullRequest.returnLastFrame = true
    fullRequest.callbackUrl = 'https://callback.example/video'
    fullRequest.tools = [{ type: 'web_search' }]
    fullRequest.content = [
      { type: 'text', text: 'Legacy video' },
      {
        type: 'image_url',
        image_url: { url: 'https://cdn.example/legacy-image.png' },
        role: 'reference_image',
        assetType: 'Image',
        name: 'Legacy image',
      },
      {
        type: 'video_url',
        video_url: { url: 'https://cdn.example/legacy-video.mp4' },
        role: 'reference_video',
        assetType: 'Video',
        name: 'Legacy video',
      },
      {
        type: 'audio_url',
        audio_url: { url: 'https://cdn.example/legacy-audio.mp3' },
        role: 'reference_audio',
        assetType: 'Audio',
        name: 'Legacy audio',
      },
    ]
    const fullOutput = fullLegacy.output as Record<string, unknown>
    fullOutput.localFilePath = 'C:\\legacy\\video.mp4'
    fullOutput.localFileUrl = 'file:///C:/legacy/video.mp4'
    fullOutput.lastFrameUrl = 'https://cdn.example/legacy-last.png'
    const sanitizedFull = sanitizeWorkflowNodeRun(fullLegacy)
    if (!sanitizedFull || sanitizedFull.mediaKind === 'image') {
      throw new Error('Expected a sanitized legacy video run.')
    }
    expect(sanitizedFull.inputSnapshot.references[0]).toEqual({
      nodeId: 'legacy-image-node',
      assetId: 'legacy-image',
      contentIdentity: 'asset://legacy-image',
      resolvedUrl: 'https://cdn.example/legacy-image.png',
      order: 0,
      mediaType: 'Image',
      role: 'reference_image',
    })
    expect(sanitizedFull.request.tools).toEqual([{ type: 'web_search' }])
    expect(sanitizedFull.output).toEqual(
      expect.objectContaining({
        localFilePath: 'C:\\legacy\\video.mp4',
        localFileUrl: 'file:///C:/legacy/video.mp4',
      }),
    )

    const strictMutations: Array<[string, (candidate: Record<string, unknown>) => void]> = [
      [
        'run',
        (candidate) => {
          candidate.providerPayload = true
        },
      ],
      [
        'input snapshot',
        (candidate) => {
          ;(candidate.inputSnapshot as Record<string, unknown>).providerPayload = true
        },
      ],
      [
        'asset reference',
        (candidate) => {
          const input = candidate.inputSnapshot as Record<string, unknown>
          ;(input.references as Array<Record<string, unknown>>)[0]!.providerPayload = true
        },
      ],
      [
        'generated reference',
        (candidate) => {
          const input = candidate.inputSnapshot as Record<string, unknown>
          ;(input.references as Array<Record<string, unknown>>)[3]!.providerPayload = true
        },
      ],
      [
        'generated reference source',
        (candidate) => {
          const input = candidate.inputSnapshot as Record<string, unknown>
          const reference = (input.references as Array<Record<string, unknown>>)[3]!
          ;(reference.source as Record<string, unknown>).providerPayload = true
        },
      ],
      [
        'request',
        (candidate) => {
          ;(candidate.request as Record<string, unknown>).providerPayload = true
        },
      ],
      [
        'content item',
        (candidate) => {
          const requestValue = candidate.request as Record<string, unknown>
          ;(requestValue.content as Array<Record<string, unknown>>)[1]!.providerPayload = true
        },
      ],
      [
        'nested media URL',
        (candidate) => {
          const requestValue = candidate.request as Record<string, unknown>
          const item = (requestValue.content as Array<Record<string, unknown>>)[1]!
          ;(item.image_url as Record<string, unknown>).providerPayload = true
        },
      ],
      [
        'tool',
        (candidate) => {
          const requestValue = candidate.request as Record<string, unknown>
          ;(requestValue.tools as Array<Record<string, unknown>>)[0]!.providerPayload = true
        },
      ],
      [
        'output',
        (candidate) => {
          ;(candidate.output as Record<string, unknown>).providerPayload = true
        },
      ],
      [
        'usage',
        (candidate) => {
          const outputValue = candidate.output as Record<string, unknown>
          ;(outputValue.usage as Record<string, unknown>).providerPayload = true
        },
      ],
      [
        'tool usage',
        (candidate) => {
          const outputValue = candidate.output as Record<string, unknown>
          const usageValue = outputValue.usage as Record<string, unknown>
          ;(usageValue.toolUsage as Record<string, unknown>).providerPayload = true
        },
      ],
      [
        'error',
        (candidate) => {
          ;(candidate.error as Record<string, unknown>).providerPayload = true
        },
      ],
    ]
    for (const [layer, mutate] of strictMutations) {
      const corrupted = structuredClone(fullLegacy) as Record<string, unknown>
      mutate(corrupted)
      expect(sanitizeWorkflowNodeRun(corrupted), layer).toBeUndefined()
    }

    const unknownUsage = structuredClone(legacy) as unknown as Record<string, unknown>
    const output = unknownUsage.output as Record<string, unknown>
    const usage = output.usage as Record<string, unknown>
    usage.providerCost = 99
    expect(sanitizeWorkflowNodeRun(unknownUsage)).toBeUndefined()

    const unknownUrl = structuredClone(legacy) as unknown as Record<string, unknown>
    const request = unknownUrl.request as Record<string, unknown>
    const content = request.content as Array<Record<string, unknown>>
    content[0]!.authorization = 'Bearer secret'
    expect(sanitizeWorkflowNodeRun(unknownUrl)).toBeUndefined()
  })
})

describe('cleanup, current-model limit, and barrel contracts', () => {
  it('removes incident edges, normalizes only remaining reference groups, and fully deep-clones', () => {
    const input = graphWorkflow()
    input.edges = [
      imageReferenceEdge('remove-zero', 'asset-1-node', 'image-generation-1', 0),
      imageReferenceEdge('keep-one', 'image-result-1', 'image-generation-1', 1),
      imageReferenceEdge('other-target', 'image-result-1', 'image-generation-2', 0),
    ]
    const removed = removeWorkflowNodeAndEdges(input, 'asset-1-node')
    expect(removed.edges).toEqual([{ ...input.edges[1]!, order: 0 }, input.edges[2]])
    expect(input.edges[1]!.order).toBe(1)

    const missing = removeWorkflowNodeAndEdges(input, 'missing-node')
    expect(missing).toEqual(input)
    expectNoSharedObjects(input, missing)

    const targetInput = graphWorkflow()
    targetInput.edges = [
      imageReferenceEdge('target-incoming-zero', 'asset-1-node', 'image-generation-1', 0),
      imageReferenceEdge('target-incoming-one', 'image-result-1', 'image-generation-1', 1),
      imageReferenceEdge('target-outgoing', 'image-generation-1', 'video-1', 0),
      imageReferenceEdge('target-unrelated', 'image-result-2', 'image-generation-2', 0),
    ]
    const targetRemoved = removeWorkflowNodeAndEdges(targetInput, 'image-generation-1')
    expect(targetRemoved.nodes.some((node) => node.id === 'image-generation-1')).toBe(false)
    expect(targetRemoved.edges).toEqual([targetInput.edges[3]])
    expect(targetInput.edges).toHaveLength(4)
  })

  it('clears video/image selections while preserving pinned result configuration', () => {
    const imageClone = clearWorkflowNodeRunSelectionForClone(imageGenerationNode())
    const video = graphWorkflow().nodes.find((node) => node.type === 'video_generation')!
    const selectedVideo = {
      ...video,
      data: {
        ...video.data,
        selectedRunId: 'video-run-1',
        selection: {
          policy: 'pinned' as const,
          runId: 'video-run-1',
          artifactId: 'video:video-run-1',
          acceptedAt: '2026-07-28T00:00:00.000Z',
          availability: 'available' as const,
          hasNewerVersion: false,
        },
        stale: true,
      },
    }
    const videoClone = clearWorkflowNodeRunSelectionForClone(selectedVideo)
    const result = imageResultNode()
    const resultClone = clearWorkflowNodeRunSelectionForClone(result)

    expect(imageClone.data).not.toHaveProperty('selectedRunId')
    expect(imageClone.data).not.toHaveProperty('selectedOutputId')
    expect(videoClone.data).not.toHaveProperty('selectedRunId')
    expect(videoClone.data).not.toHaveProperty('selection')
    expect(videoClone.data).not.toHaveProperty('stale')
    expect(resultClone).toEqual(result)
    expectNoSharedObjects(result, resultClone)
  })

  it('uses only the supplied current-model limit and never mutates overflow edges', () => {
    const input = graphWorkflow()
    input.edges = [
      imageReferenceEdge('limit-zero', 'asset-1-node', 'image-generation-1', 0),
      imageReferenceEdge('limit-one', 'image-result-1', 'image-generation-1', 1),
    ]
    const before = structuredClone(input)
    expect(validateWorkflowImageReferenceLimit(input, 'image-generation-1', 2)).toEqual({
      ok: true,
      count: 2,
      maxReferenceImages: 2,
    })
    expect(validateWorkflowImageReferenceLimit(input, 'image-generation-1', 1)).toEqual({
      ok: false,
      code: 'current_model_reference_limit',
      count: 2,
      maxReferenceImages: 1,
    })
    expect(input).toEqual(before)
    expect(() => validateWorkflowImageReferenceLimit(input, 'missing', -1)).toThrowError(
      new TypeError('Workflow image generation node not found.'),
    )
    expect(() => validateWorkflowImageReferenceLimit(input, 'video-1', 1)).toThrowError(
      new TypeError('Workflow image generation node not found.'),
    )
    for (const limit of [-1, 1.5, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => validateWorkflowImageReferenceLimit(input, 'image-generation-1', limit)).toThrowError(
        new RangeError('maxReferenceImages must be a non-negative safe integer.'),
      )
    }
  })

  it('exports every runtime symbol through the unchanged package barrel without insertion APIs', () => {
    expect(packageExports).toMatchObject({
      MAX_WORKFLOW_IMAGE_GENERATION_REFERENCES: 16,
      clearWorkflowNodeRunSelectionForClone,
      removeWorkflowNodeAndEdges,
      sanitizeWorkflowDocument,
      sanitizeWorkflowNodeRun,
      validateWorkflowImageReferenceLimit,
      createWorkflowImageDiagnostic,
      projectWorkflowImageCreateDiagnostic,
      projectWorkflowImageTaskDiagnostic,
      workflowRunMediaKind,
    })
    expect(packageExports).not.toHaveProperty('addImageArtifactToCanvas')
    expect(packageExports).not.toHaveProperty('executeImageGeneration')
  })
})

const acceptImageNode = (_value: WorkflowImageGenerationNode): void => undefined
const acceptImageSource = (_value: WorkflowImageNodeRunArtifactSource): void => undefined
const acceptImageRun = (_value: WorkflowImageNodeRun): void => undefined

// @ts-expect-error selectedRunId and selectedOutputId are an atomic pair.
acceptImageNode({ ...imageGenerationNode(), data: { ...imageGenerationNode().data, selectedOutputId: undefined } })
acceptImageNode({
  ...imageGenerationNode(),
  // @ts-expect-error own undefined selection keys are not the absent state.
  data: { ...imageGenerationNode().data, selectedRunId: undefined, selectedOutputId: undefined },
})
// @ts-expect-error image_node_run always pins outputId.
acceptImageSource({ kind: 'image_node_run', workflowId: 'workflow-1', runId: 'run-1', artifactId: 'artifact-1' })
acceptImageSource({
  kind: 'image_node_run',
  workflowId: 'workflow-1',
  runId: 'run-1',
  outputId: 'output-1',
  artifactId: 'artifact-1',
  // @ts-expect-error outputIndex is display order, not source identity.
  outputIndex: 0,
})

const runWithOutput = imageRun()
// @ts-expect-error an image run with output requires a parent taskId.
acceptImageRun({ ...runWithOutput, taskId: undefined } as const)

const artifactSource: WorkflowImageArtifactSource = {
  kind: 'image_artifact',
  artifactId: 'artifact-1',
}
const resolvedTransport: ResolvedWorkflowTransportReference = {
  source: {
    kind: 'image_node_run',
    workflowId: 'workflow-1',
    runId: 'run-1',
    outputId: 'output-1',
    artifactId: 'artifact-1',
  },
  contentHash: 'a'.repeat(64),
  resolvedUrl: 'https://provider.example/ephemeral',
}
const selectionEvent: WorkflowEvent = {
  type: 'selection_updated',
  workflowId: 'workflow-1',
  nodeId: 'image-generation-1',
  revision: 2,
  selection: {
    policy: 'pinned',
    runId: 'run-1',
    artifactId: 'artifact-1',
    acceptedAt: '2026-07-28T00:00:00.000Z',
    availability: 'available',
    hasNewerVersion: false,
  },
  occurredAt: '2026-07-28T00:00:01.000Z',
  source: 'user',
  selectedRunId: 'run-1',
  selectedOutputId: 'output-1',
}
expect(resolvedTransport.source.artifactId).toBe(artifactSource.artifactId)
expect(selectionEvent.selectedOutputId).toBe('output-1')
