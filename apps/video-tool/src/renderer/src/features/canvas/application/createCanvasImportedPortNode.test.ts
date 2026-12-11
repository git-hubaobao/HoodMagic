import {
  createPrimaryWorkflow,
  reduceCanvasOperations,
  sanitizeWorkflowDocument,
  validateWorkflowConnection,
  type WorkflowDocument,
  type WorkflowImportedResultNode,
} from '@hoodmagic/video-core'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import type { CanvasFrameInputValidationDependencies } from '../../../../../main/workflows/CanvasFrameInputValidation'
import { validateCanvasReferenceChanges } from '../../../../../main/workflows/CanvasReferenceValidation'
import type { ProviderRuntimeCatalogPublicDto } from '../../../../../shared/video'
import { CanvasPortCreateMenu } from '../../../components/workflow/CanvasPortCreateMenu'
import { canvasSourceHandleForNode, portCreateOptionsFor } from '../../../workflow/canvasCommandModel'
import { connectWorkflowNodes } from '../../../workflow/canvasModel'
import { commitHistory, createHistory, redoHistory, undoHistory } from '../../../workflow/history'
import { canvasVideoDefaults } from '../CanvasVideoDefaults'
import { addedCanvasGraphBatch } from './canvasSemanticOperations'
import { createCanvasPortNode } from './createCanvasPortNode'

const at = '2026-10-14T00:00:00.000Z'
const hash = `sha256:${'a'.repeat(64)}`
const emptyCatalog: ProviderRuntimeCatalogPublicDto = {
  schemaVersion: 1,
  models: [],
  defaults: {},
  retiredModels: [],
}
const referenceAudioCatalog: ProviderRuntimeCatalogPublicDto = {
  ...emptyCatalog,
  models: [
    {
      modelConfigId: 'reference-speech',
      mediaKind: 'audio',
      display: { groupLabel: 'Fixture', modelLabel: 'Reference speech' },
      readiness: 'ready',
      surfaces: { canvas: 'ready', chat: 'not_applicable' },
      capabilities: {
        audioIntent: 'speech',
        maxInputChars: 3000,
        referencePolicy: {
          acceptedMedia: ['image', 'audio'],
          maxByMedia: { image: 1, audio: 1 },
          allowsMixedMedia: false,
        },
        parameterSchema: {
          modelConfigId: 'reference-speech',
          schemaId: 'volcengine_seed_audio_v1',
          controls: [],
          legacyDisplayBindings: [],
        },
      },
    },
  ],
}

const imported = (mediaKind: WorkflowImportedResultNode['data']['mediaKind']): WorkflowImportedResultNode => ({
  id: 'imported-source',
  type: 'imported_result',
  position: { x: 20, y: 30 },
  data: { name: 'Historical V1', mediaKind, reference: { snapshotId: 'snapshot-V1', outputId: 'output-V1' } },
})
const workflowFor = (mediaKind: WorkflowImportedResultNode['data']['mediaKind']): WorkflowDocument => ({
  ...createPrimaryWorkflow('imported-port-create', at),
  nodes: [imported(mediaKind)],
  edges: [],
})
const intent = { originNodeId: 'imported-source', handleType: 'source' as const, flowPoint: { x: 500, y: 400 } }
const create = (workflow: WorkflowDocument, kind: 'image' | 'video' | 'audio' | 'text') =>
  createCanvasPortNode({
    audioDefaults: undefined,
    historicalRunNodeIds: new Set(),
    intent,
    kind,
    language: 'zh',
    providerRuntimeCatalog: emptyCatalog,
    videoDefaults: canvasVideoDefaults,
    workflow,
  })

describe('imported-result output port creation', () => {
  it.each([
    ['image', ['image', 'image_editor', 'video', 'text']],
    ['video', ['video']],
  ] as const)('offers only the ordered %s destinations without a configured supplier', (mediaKind, expected) => {
    const source = imported(mediaKind)
    expect(canvasSourceHandleForNode(source)).toBe(mediaKind)
    expect(portCreateOptionsFor(source, 'source')).toEqual(expected)
    expect(portCreateOptionsFor(source, 'source', { catalog: emptyCatalog })).toEqual(expected)
    expect(portCreateOptionsFor(source, 'source', { catalog: referenceAudioCatalog })).toEqual(expected)
    expect(portCreateOptionsFor(source, 'target')).toEqual([])
  })

  it.each([
    ['image', ['图片生成', '视频生成']],
    ['video', ['视频生成']],
  ] as const)('renders enabled %s node commands in their requested order', (mediaKind, expected) => {
    const markup = renderToStaticMarkup(
      createElement(CanvasPortCreateMenu, {
        language: 'zh',
        options: mediaKind === 'image' ? ['image', 'video'] : ['video'],
        state: { ...intent, clientPoint: { x: 500, y: 400 } },
        onClose: vi.fn(),
        onSelect: vi.fn(),
      }),
    )
    expect([...markup.matchAll(/<strong>([^<]+)<\/strong>/gu)].map((match) => match[1])).toEqual(expected)
    expect(markup.match(/role="menuitem"/gu)).toHaveLength(expected.length)
    expect(markup).not.toContain('disabled=""')
  })

  it.each(['audio', 'text'] as const)('does not add blank-pane commands to imported %s ports', (mediaKind) => {
    const workflow = workflowFor(mediaKind)
    expect(portCreateOptionsFor(workflow.nodes[0], 'source', { catalog: referenceAudioCatalog })).toEqual([])
    for (const kind of ['image', 'video', 'audio', 'text'] as const) expect(create(workflow, kind)).toBeUndefined()
    expect(workflow.nodes).toEqual([imported(mediaKind)])
    expect(workflow.edges).toEqual([])
  })

  it('rejects image and audio destinations from imported video without modifying the source', () => {
    const workflow = workflowFor('video')
    expect(create(workflow, 'image')).toBeUndefined()
    expect(create(workflow, 'audio')).toBeUndefined()
    expect(workflow).toEqual(workflowFor('video'))
  })

  it.each([
    ['image', 'image', 'referenceImages'],
    ['image', 'video', 'referenceImages'],
    ['video', 'video', 'referenceVideos'],
  ] as const)('creates %s → %s as one undoable node/edge command fixed to V1', (mediaKind, kind, targetHandle) => {
    const current = workflowFor(mediaKind)
    const before = structuredClone(current)
    const created = create(current, kind)
    expect(created, 'An imported output must create a draft even without supplier configuration.').toBeDefined()
    if (!created) throw new Error('Expected the port node and its connection.')
    const target = created.workflow.nodes.find((node) => node.id === created.createdNodeId)
    expect(target).toMatchObject({ type: `${kind}_generation`, data: { modelConfigId: '' } })
    if (mediaKind === 'video')
      expect(target).toMatchObject({ data: { generationMode: 'reference', functionMode: 'generate' } })
    expect(created.workflow.nodes[0]).toEqual(imported(mediaKind))
    expect(created.workflow.edges).toEqual([
      expect.objectContaining({
        sourceNodeId: 'imported-source',
        sourceHandle: mediaKind,
        targetNodeId: created.createdNodeId,
        targetHandle,
        binding: {
          mode: 'imported',
          sourceNodeId: 'imported-source',
          snapshotId: 'snapshot-V1',
          outputId: 'output-V1',
        },
      }),
    ])
    const [edge] = created.workflow.edges
    if (!edge) throw new Error('Expected an imported connection.')
    expect(sanitizeWorkflowDocument(created.workflow)?.edges).toEqual(created.workflow.edges)
    const operations = addedCanvasGraphBatch(current, created.workflow, [created.createdNodeId], [edge.id])
    expect(operations.map((operation) => operation.type)).toEqual(['add_nodes', 'connect_edges'])
    expect(reduceCanvasOperations(current, operations).workflow).toEqual(created.workflow)
    const committed = commitHistory(createHistory(current), created.workflow, operations)
    expect(committed.past).toHaveLength(1)
    const [command] = committed.pastOperations
    if (!command) throw new Error('Expected one semantic history command.')
    const reversed = reduceCanvasOperations(committed.present, command.inverse).workflow
    expect(reversed.nodes).toEqual(current.nodes)
    expect(reversed.edges).toEqual(current.edges)
    const undone = undoHistory(committed)
    expect(undone.present.nodes).toEqual(current.nodes)
    expect(undone.present.edges).toEqual([])
    const redone = redoHistory(undone)
    expect(redone.present.nodes).toEqual(created.workflow.nodes)
    expect(redone.present.edges).toEqual(created.workflow.edges)
    expect(redone.pastOperations[0]?.forward).toEqual(operations)
    expect(current).toEqual(before)
  })

  it.each(['image', 'video'] as const)(
    'uses the same exact %s version when drawing to an existing node',
    (mediaKind) => {
      const current = { ...createPrimaryWorkflow('imported-existing-target', at), edges: [] }
      current.nodes.push(imported(mediaKind))
      const next = connectWorkflowNodes(current, {
        sourceNodeId: 'imported-source',
        sourceHandle: mediaKind,
        targetNodeId: 'video-1',
        targetHandle: mediaKind === 'image' ? 'referenceImages' : 'referenceVideos',
      })
      const [edge] = next.edges
      if (!edge) throw new Error('Expected an imported connection.')
      expect(edge.binding).toEqual({
        mode: 'imported',
        sourceNodeId: 'imported-source',
        snapshotId: 'snapshot-V1',
        outputId: 'output-V1',
      })
      if (edge.binding?.mode !== 'imported') throw new Error('Expected a fixed imported output.')
      expect(validateWorkflowConnection(next, edge).ok).toBe(true)
      expect(
        validateWorkflowConnection(next, { ...edge, binding: { ...edge.binding, outputId: 'foreign-output' } }).ok,
      ).toBe(false)
    },
  )
})

describe('imported port command Main admission', () => {
  it.each([
    ['image', 'image'],
    ['image', 'video'],
    ['video', 'video'],
  ] as const)('revalidates the exact %s original for its new %s destination', async (mediaKind, kind) => {
    const current = workflowFor(mediaKind)
    const created = create(current, kind)
    expect(created).toBeDefined()
    if (!created) throw new Error('Expected the port node and its connection.')
    const [edge] = created.workflow.edges
    if (!edge) throw new Error('Expected an imported connection.')
    const dependencies = {
      getRun: vi.fn(),
      getArtifacts: vi.fn(async () => []),
      getAsset: vi.fn(),
      verifyAssetIdentity: vi.fn(),
      verifyArtifactIdentity: vi.fn(),
      resolveImported: vi.fn(async (): Promise<string | undefined> => hash),
      validateTargetReferences: vi.fn(),
    } satisfies CanvasFrameInputValidationDependencies
    await expect(validateCanvasReferenceChanges(current, created.workflow, dependencies)).resolves.toBeUndefined()
    expect(dependencies.resolveImported).toHaveBeenCalledWith(
      created.workflow,
      { kind: 'imported', snapshotId: 'snapshot-V1', outputId: 'output-V1' },
      'imported-source',
      mediaKind,
      false,
    )
    expect(dependencies.validateTargetReferences).toHaveBeenCalledWith(created.workflow, [created.createdNodeId], {
      missingEdgeIds: [],
      missingAssetIds: [],
      includePrepared: false,
    })
    expect(dependencies.getRun).not.toHaveBeenCalled()
    expect(dependencies.getAsset).not.toHaveBeenCalled()
    dependencies.resolveImported.mockResolvedValueOnce(undefined)
    await expect(validateCanvasReferenceChanges(current, created.workflow, dependencies)).rejects.toMatchObject({
      code: 'canvas_reference_invalid',
      nodeId: created.createdNodeId,
      edgeId: edge.id,
      committed: false,
    })
    dependencies.resolveImported.mockResolvedValueOnce('unverified-original')
    await expect(validateCanvasReferenceChanges(current, created.workflow, dependencies)).rejects.toThrow(
      'unavailable or belongs to another source',
    )
  })
})
