import type { GenerationSelection } from '@hoodmagic/generation-core'
import {
  reduceCanvasOperations,
  type CanvasCommandEnvelope,
  type CanvasCommandResult,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER } from '../../shared/ipc/canvasMaterialMention'
import { CanvasVideoMaterialMentionService } from './CanvasVideoMaterialMentionService'

const workflow = (): WorkflowDocument =>
  ({
    id: 'workflow-mention',
    projectId: 'project-mention',
    name: 'Mention fixture',
    version: 1,
    revision: 4,
    viewport: { x: 0, y: 0, zoom: 1 },
    createdAt: '2026-08-20T00:00:00.000Z',
    updatedAt: '2026-08-20T00:00:00.000Z',
    nodes: [
      {
        id: 'image-1',
        type: 'image_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Character',
          prompt: 'Character portrait',
          providerProfileId: 'image-provider',
          modelConfigId: 'image-model',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
      {
        id: 'video-source',
        type: 'video_generation',
        position: { x: 0, y: 240 },
        data: {
          label: 'Camera move',
          prompt: 'Camera move',
          modelConfigId: 'video-model',
          resolution: '720p',
          ratio: '16:9',
          duration: 5,
          generateAudio: false,
          enableWebSearch: false,
          watermark: false,
          returnLastFrame: false,
        },
      },
      {
        id: 'video-target',
        type: 'video_generation',
        position: { x: 420, y: 120 },
        data: {
          label: 'Target',
          prompt: `A scene ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
          modelConfigId: 'video-model',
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
    edges: [
      {
        id: 'edge-connected-image',
        sourceNodeId: 'image-1',
        sourceHandle: 'image',
        targetNodeId: 'video-target',
        targetHandle: 'referenceImages',
        order: 0,
        binding: { mode: 'follow_active', sourceNodeId: 'image-1' },
      },
    ],
  }) as WorkflowDocument

const selection = (nodeId: string): GenerationSelection =>
  ({
    id: `selection-${nodeId}`,
    workflowId: 'workflow-mention',
    nodeId,
    revision: 1,
    policy: 'auto_latest_success',
    availability: 'available',
    hasNewerVersion: false,
    runId: `run-${nodeId}`,
    artifactId: `artifact-${nodeId}`,
    acceptedAt: '2026-08-20T00:00:00.000Z',
    submissionSequence: 1,
    updatedAt: '2026-08-20T00:00:00.000Z',
  }) as GenerationSelection

const createFixture = (
  options: Readonly<{
    selectionMissing?: boolean
    connectedSelectionMissing?: boolean
    directSource?: boolean
    librarySelectionMissing?: boolean
    acceptedInputMediaKinds?: readonly ('image' | 'video' | 'audio')[]
    promptMaterialMentionDialect?: 'seedance_at_material' | 'generic_reference_label' | 'unsupported'
    generationMode?: 'text_only' | 'first_frame' | 'first_last_frame' | 'reference'
    cycle?: boolean
  }> = {},
) => {
  let current = workflow()
  const requestedGenerationMode = options.generationMode
  if (requestedGenerationMode) {
    current = {
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === 'video-target' && node.type === 'video_generation'
          ? { ...node, data: { ...node.data, generationMode: requestedGenerationMode } }
          : node,
      ),
    }
  }
  if (options.directSource) {
    current = {
      ...current,
      nodes: current.nodes.map((node) =>
        node.id === 'video-target' && node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                sourceAsset: {
                  assetId: 'asset-direct-image',
                  assetUrl: 'hoodmagic-media://asset/asset-direct-image',
                  name: 'Direct character',
                  status: 'Active' as const,
                  namespace: 'hoodmagic' as const,
                },
              },
            }
          : node,
      ),
    }
  }
  if (options.cycle) {
    current = {
      ...current,
      edges: [
        ...current.edges,
        {
          id: 'edge-target-back-to-source',
          sourceNodeId: 'video-target',
          sourceHandle: 'video',
          targetNodeId: 'video-source',
          targetHandle: 'referenceVideos',
          order: 0,
          binding: { mode: 'follow_active', sourceNodeId: 'video-target' },
        },
      ],
    }
  }
  const delivered = new Map<string, CanvasCommandResult>()
  const applyCanvasCommand = vi.fn(async (command: CanvasCommandEnvelope): Promise<CanvasCommandResult> => {
    const duplicate = delivered.get(command.commandId)
    if (duplicate) return { ...duplicate, workflow: current, duplicate: true }
    if (command.expectedGraphRevision !== current.revision)
      throw Object.assign(new Error('stale workflow revision'), { code: 'workflow_revision_conflict' })
    const reduced = reduceCanvasOperations(current, command.operations)
    current = {
      ...reduced.workflow,
      revision: current.revision + 1,
      updatedAt: '2026-08-20T00:00:01.000Z',
      appliedCanvasCommands: [
        ...(current.appliedCanvasCommands ?? []),
        {
          commandId: command.commandId,
          graphRevision: current.revision + 1,
          changedNodeIds: [...reduced.changedNodeIds],
          changedEdgeIds: [...reduced.changedEdgeIds],
          appliedAt: '2026-08-20T00:00:01.000Z',
        },
      ],
    }
    const result = {
      commandId: command.commandId,
      workflow: current,
      graphRevision: current.revision,
      changedNodeIds: reduced.changedNodeIds,
      changedEdgeIds: reduced.changedEdgeIds,
      nodeIdentityAssignments: [],
      duplicate: false,
    }
    delivered.set(command.commandId, result)
    return result
  })
  const getSelection = vi.fn(async (_workflowId: string, nodeId: string) =>
    (options.selectionMissing && nodeId === 'video-source') ||
    (options.connectedSelectionMissing && nodeId === 'image-1') ||
    (options.librarySelectionMissing && nodeId === 'image-library')
      ? undefined
      : selection(nodeId),
  )
  const createCanvasGenerationNodeFromMaterial = {
    create: vi.fn(async (request: { commandId: string; workflowId: string; expectedWorkflowRevision: number }) => {
      const node = {
        id: 'image-library',
        type: 'image_generation' as const,
        position: { x: 10, y: 20 },
        data: {
          label: 'Library image',
          prompt: '',
          providerProfileId: '',
          modelConfigId: '',
          size: '1024x1024',
          quality: 'auto' as const,
          outputFormat: 'png' as const,
          count: 1,
        },
      }
      const result = await applyCanvasCommand({
        commandId: request.commandId,
        workflowId: request.workflowId,
        expectedGraphRevision: request.expectedWorkflowRevision,
        operations: [{ type: 'add_nodes', nodes: [node] }],
      })
      return { workflow: result.workflow, nodeId: node.id }
    }),
  }
  const service = new CanvasVideoMaterialMentionService({
    getWorkflow: vi.fn(async () => current),
    applyCanvasCommand,
    getSelection,
    resolveCatalogCapability: vi.fn(async () => ({
      providerId: 'provider',
      modelId: 'seedance-2.0',
      outputMediaKind: 'video' as const,
      acceptedInputMediaKinds: options.acceptedInputMediaKinds ?? (['image', 'video', 'audio'] as const),
      ...(options.promptMaterialMentionDialect
        ? { promptMaterialMentionDialect: options.promptMaterialMentionDialect }
        : {}),
    })),
    resolveAssetMediaKind: vi.fn(async ({ assetId }: { assetId: string }) =>
      assetId === 'asset-direct-image' ? 'image' : undefined,
    ),
    createCanvasGenerationNodeFromMaterial,
    createEdgeId: () => 'edge-main-owned-video',
  })
  return { service, applyCanvasCommand, getSelection, createCanvasGenerationNodeFromMaterial, current: () => current }
}

describe('CanvasVideoMaterialMentionService', () => {
  it('projects only Main-derived connected and selected Canvas candidates with canonical bindings', async () => {
    const fixture = createFixture()

    const result = await fixture.service.listCandidates({
      workflowId: 'workflow-mention',
      targetVideoNodeId: 'video-target',
    })

    expect(result.workflowRevision).toBe(4)
    expect(result.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          bindingId: 'edge:edge-connected-image',
          sourceNodeId: 'image-1',
          mediaKind: 'image',
          targetHandle: 'referenceImages',
          connected: true,
          available: true,
          ordinal: 1,
        }),
        expect.objectContaining({
          sourceNodeId: 'video-source',
          mediaKind: 'video',
          targetHandle: 'referenceVideos',
          connected: false,
          available: true,
          ordinal: 1,
        }),
      ]),
    )
    expect(result.candidates.find((candidate) => candidate.sourceNodeId === 'video-target')).toBeUndefined()
  })

  it('atomically connects an unconnected selected node and persists a Main-authored marker', async () => {
    const fixture = createFixture()

    const result = await fixture.service.choose({
      commandId: 'mention-unconnected-video',
      workflowId: 'workflow-mention',
      expectedWorkflowRevision: 4,
      targetVideoNodeId: 'video-target',
      source: { kind: 'canvas_node', sourceNodeId: 'video-source' },
      serializedPromptWithPlaceholder: `Match the motion ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
    })

    expect(result).toMatchObject({
      ok: true,
      bindingId: 'edge:edge-main-owned-video',
      serializedPrompt: 'Match the motion {{hoodmagic:material-ref:edge%3Aedge-main-owned-video}}',
    })
    expect(fixture.applyCanvasCommand).toHaveBeenCalledTimes(1)
    expect(fixture.current().edges).toContainEqual(
      expect.objectContaining({
        id: 'edge-main-owned-video',
        sourceNodeId: 'video-source',
        targetNodeId: 'video-target',
        targetHandle: 'referenceVideos',
        order: 0,
        binding: { mode: 'follow_active', sourceNodeId: 'video-source' },
      }),
    )
    expect(fixture.current().nodes.find((node) => node.id === 'video-target')?.data).toMatchObject({
      prompt: 'Match the motion {{hoodmagic:material-ref:edge%3Aedge-main-owned-video}}',
    })
  })

  it('projects the target direct sourceAsset as a direct binding with the Main-resolved media kind', async () => {
    const fixture = createFixture({ directSource: true })

    const result = await fixture.service.listCandidates({
      workflowId: 'workflow-mention',
      targetVideoNodeId: 'video-target',
    })

    expect(result.candidates).toContainEqual(
      expect.objectContaining({
        bindingId: 'direct:video-target',
        assetId: 'asset-direct-image',
        mediaKind: 'image',
        targetHandle: 'referenceImages',
        bindingMode: 'direct',
        ordinal: 1,
        available: true,
      }),
    )
  })

  it('returns a revision conflict before mutating the prompt or graph', async () => {
    const fixture = createFixture()

    const result = await fixture.service.choose({
      commandId: 'mention-stale',
      workflowId: 'workflow-mention',
      expectedWorkflowRevision: 3,
      targetVideoNodeId: 'video-target',
      source: { kind: 'canvas_node', sourceNodeId: 'video-source' },
      serializedPromptWithPlaceholder: CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
    })

    expect(result).toEqual({ ok: false, code: 'workflow_revision_conflict' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
    expect(fixture.current().edges).toHaveLength(1)
    expect(fixture.current().nodes.find((node) => node.id === 'video-target')?.data).toMatchObject({
      prompt: `A scene ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
    })
  })

  it('reuses an existing edge and command acknowledgement without duplicating material state', async () => {
    const fixture = createFixture()
    const request = {
      commandId: 'mention-connected-image',
      workflowId: 'workflow-mention',
      expectedWorkflowRevision: 4,
      targetVideoNodeId: 'video-target',
      source: { kind: 'connected_edge' as const, edgeId: 'edge-connected-image' },
      serializedPromptWithPlaceholder: `Use ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
    }

    const first = await fixture.service.choose(request)
    const duplicate = await fixture.service.choose(request)

    expect(first).toMatchObject({ ok: true, bindingId: 'edge:edge-connected-image' })
    expect(duplicate).toMatchObject({ ok: true, bindingId: 'edge:edge-connected-image' })
    expect(fixture.current().edges).toHaveLength(1)
    expect(fixture.applyCanvasCommand).toHaveBeenCalledOnce()
  })

  it('treats a forged connected-edge selection as untrusted and revalidates its active Selection', async () => {
    const fixture = createFixture({ connectedSelectionMissing: true })

    const result = await fixture.service.choose({
      commandId: 'mention-connected-selection-missing',
      workflowId: 'workflow-mention',
      expectedWorkflowRevision: 4,
      targetVideoNodeId: 'video-target',
      source: { kind: 'connected_edge', edgeId: 'edge-connected-image' },
      serializedPromptWithPlaceholder: `Use ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
    })

    expect(result).toEqual({ ok: false, code: 'material_mention_selection_missing' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('rejects an unsupported prompt dialect for a forged connected-edge selection before mutation', async () => {
    const fixture = createFixture({ promptMaterialMentionDialect: 'unsupported' })

    const result = await fixture.service.choose({
      commandId: 'mention-connected-model-unsupported',
      workflowId: 'workflow-mention',
      expectedWorkflowRevision: 4,
      targetVideoNodeId: 'video-target',
      source: { kind: 'connected_edge', edgeId: 'edge-connected-image' },
      serializedPromptWithPlaceholder: CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
    })

    expect(result).toEqual({ ok: false, code: 'material_mention_model_unsupported' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('blocks first-frame mode before it can persist a material mention marker', async () => {
    const fixture = createFixture({ generationMode: 'first_frame' })

    const result = await fixture.service.choose({
      commandId: 'mention-first-frame-conflict',
      workflowId: 'workflow-mention',
      expectedWorkflowRevision: 4,
      targetVideoNodeId: 'video-target',
      source: { kind: 'connected_edge', edgeId: 'edge-connected-image' },
      serializedPromptWithPlaceholder: CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
    })

    expect(result).toEqual({ ok: false, code: 'material_mention_mode_conflict' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('fails closed when the unconnected source has no Main-selected material', async () => {
    const fixture = createFixture({ selectionMissing: true })

    const result = await fixture.service.choose({
      commandId: 'mention-missing-selection',
      workflowId: 'workflow-mention',
      expectedWorkflowRevision: 4,
      targetVideoNodeId: 'video-target',
      source: { kind: 'canvas_node', sourceNodeId: 'video-source' },
      serializedPromptWithPlaceholder: CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
    })

    expect(result).toEqual({ ok: false, code: 'material_mention_selection_missing' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('rejects a source that is incompatible with the Main catalog capability before graph mutation', async () => {
    const fixture = createFixture({ acceptedInputMediaKinds: ['image'] })

    const result = await fixture.service.choose({
      commandId: 'mention-model-unsupported',
      workflowId: 'workflow-mention',
      expectedWorkflowRevision: 4,
      targetVideoNodeId: 'video-target',
      source: { kind: 'canvas_node', sourceNodeId: 'video-source' },
      serializedPromptWithPlaceholder: CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
    })

    expect(result).toEqual({ ok: false, code: 'material_mention_model_unsupported' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('rejects a prospective reference edge that would close a Canvas cycle', async () => {
    const fixture = createFixture({ cycle: true })

    const result = await fixture.service.choose({
      commandId: 'mention-cycle',
      workflowId: 'workflow-mention',
      expectedWorkflowRevision: 4,
      targetVideoNodeId: 'video-target',
      source: { kind: 'canvas_node', sourceNodeId: 'video-source' },
      serializedPromptWithPlaceholder: CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
    })

    expect(result).toEqual({ ok: false, code: 'material_mention_cycle' })
    expect(fixture.applyCanvasCommand).not.toHaveBeenCalled()
  })

  it('compensates a material-library node when its selected material cannot be atomically connected and mentioned', async () => {
    const fixture = createFixture({ librarySelectionMissing: true })

    const result = await fixture.service.choose({
      commandId: 'mention-library-compensation',
      workflowId: 'workflow-mention',
      expectedWorkflowRevision: 4,
      targetVideoNodeId: 'video-target',
      source: { kind: 'library_asset', assetId: 'asset-library-image', position: { x: 10, y: 20 } },
      serializedPromptWithPlaceholder: `Use ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
    })

    expect(result).toEqual({ ok: false, code: 'material_mention_selection_missing' })
    expect(fixture.createCanvasGenerationNodeFromMaterial.create).toHaveBeenCalledOnce()
    expect(fixture.current().nodes.find((node) => node.id === 'image-library')).toBeUndefined()
    expect(fixture.current().edges).toEqual([
      expect.objectContaining({ id: 'edge-connected-image', targetNodeId: 'video-target' }),
    ])
    expect(fixture.current().nodes.find((node) => node.id === 'video-target')?.data).toMatchObject({
      prompt: `A scene ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}`,
    })
  })
})
