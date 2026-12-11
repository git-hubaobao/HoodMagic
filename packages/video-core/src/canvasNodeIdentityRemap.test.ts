import { describe, expect, it } from 'vitest'

import type { CanvasOperation } from './canvasOperations'
import {
  CanvasNodeIdentityRemapError,
  remapCanvasOperationNodeIdentities,
  remapCanvasWorkflowNodeIdentities,
} from './canvasNodeIdentityRemap'
import type { WorkflowDocument, WorkflowNode } from './shared/types/workflow'
import { encodeWorkflowMaterialMention } from './workflowMention'
import { sanitizeWorkflowDocument } from './workflowDocumentSanitizer'

const imageNode = (id: string, prompt = ''): Extract<WorkflowNode, { type: 'image_generation' }> => ({
  id,
  type: 'image_generation',
  position: { x: 0, y: 0 },
  data: {
    label: 'Image',
    labelMode: 'default',
    prompt,
    providerProfileId: 'provider-image',
    modelConfigId: 'model-image',
    size: '1024x1024',
    quality: 'auto',
    outputFormat: 'png',
    count: 1,
  },
})

const workflow = (): WorkflowDocument => {
  const imageSource = imageNode(
    'image-draft',
    `Keep the literal image-draft. ${encodeWorkflowMaterialMention('direct:image-draft')}`,
  )
  const imageEditor = {
    ...imageNode('image-editor-draft'),
    data: {
      ...imageNode('image-editor-draft').data,
      functionMode: 'image_editor' as const,
      imageEditorSource: {
        sourceNodeId: 'image-draft',
        edgeId: 'edge-image-draft-audio-draft',
        runId: 'run-image-draft',
        artifactId: 'artifact-image-draft',
        assetId: 'asset-image-draft',
      },
    },
  }
  const audio = {
    id: 'audio-draft',
    type: 'audio_generation' as const,
    position: { x: 240, y: 0 },
    data: {
      label: 'Audio',
      labelMode: 'default' as const,
      prompt: encodeWorkflowMaterialMention('direct:image-draft'),
      providerId: 'provider-audio',
      model: 'model-audio',
    },
  }
  const imageResult = {
    id: 'image-result-draft',
    type: 'image_result' as const,
    position: { x: 0, y: 180 },
    data: {
      name: 'Image result',
      binding: {
        mode: 'pinned' as const,
        sourceNodeId: 'image-draft',
        runId: 'run-image-draft',
        artifactId: 'artifact-image-draft',
      },
    },
  }
  const audioResult = {
    id: 'audio-result-draft',
    type: 'audio_result' as const,
    position: { x: 240, y: 180 },
    data: {
      name: 'Audio result',
      binding: {
        mode: 'pinned' as const,
        sourceNodeId: 'audio-draft',
        runId: 'run-audio-draft',
        artifactId: 'artifact-audio-draft',
      },
    },
  }
  return {
    id: 'workflow-remap',
    projectId: 'project-remap',
    name: 'Identity remap',
    version: 1,
    revision: 1,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [imageSource, imageEditor, audio, imageResult, audioResult],
    edges: [
      {
        id: 'edge-image-draft-audio-draft',
        sourceNodeId: 'image-draft',
        sourceHandle: 'image',
        targetNodeId: 'audio-draft',
        targetHandle: 'referenceImages',
        order: 0,
        binding: {
          mode: 'pinned',
          sourceNodeId: 'image-draft',
          runId: 'run-image-draft',
          artifactId: 'artifact-image-draft',
        },
      },
    ],
    groups: [{ id: 'group-image-draft', name: 'Group image-draft' }],
    appliedCanvasCommands: [
      {
        commandId: 'command-draft',
        graphRevision: 1,
        changedNodeIds: ['image-draft', 'audio-draft'],
        changedEdgeIds: ['edge-image-draft-audio-draft'],
        nodeIdentityAssignments: [
          { draftNodeId: 'image-draft', permanentNodeId: 'image-1' },
          { draftNodeId: 'audio-draft', permanentNodeId: 'audio-1' },
        ],
        appliedAt: '2026-09-03T00:00:00.000Z',
      },
    ],
    createdAt: '2026-09-03T00:00:00.000Z',
    updatedAt: '2026-09-03T00:00:00.000Z',
  }
}

const assignments = [
  { draftNodeId: 'image-draft', permanentNodeId: 'image-1' },
  { draftNodeId: 'image-editor-draft', permanentNodeId: 'image-editor-1' },
  { draftNodeId: 'audio-draft', permanentNodeId: 'audio-1' },
  { draftNodeId: 'image-result-draft', permanentNodeId: 'image-result-1' },
  { draftNodeId: 'audio-result-draft', permanentNodeId: 'audio-result-1' },
] as const

describe('Canvas node identity remapping', () => {
  it('remaps declared node identities without rewriting unrelated durable identities or prose', () => {
    const remapped = remapCanvasWorkflowNodeIdentities(workflow(), assignments)
    const imageEditor = remapped.nodes.find((node) => node.id === 'image-editor-1')
    const imageResult = remapped.nodes.find((node) => node.id === 'image-result-1')
    const audioResult = remapped.nodes.find((node) => node.id === 'audio-result-1')

    expect(remapped.nodes.map((node) => node.id)).toEqual([
      'image-1',
      'image-editor-1',
      'audio-1',
      'image-result-1',
      'audio-result-1',
    ])
    expect(remapped.edges).toEqual([
      expect.objectContaining({
        id: 'edge-image-draft-audio-draft',
        sourceNodeId: 'image-1',
        targetNodeId: 'audio-1',
        binding: expect.objectContaining({
          sourceNodeId: 'image-1',
          runId: 'run-image-draft',
          artifactId: 'artifact-image-draft',
        }),
      }),
    ])
    expect(imageEditor?.data).toMatchObject({
      imageEditorSource: {
        sourceNodeId: 'image-1',
        edgeId: 'edge-image-draft-audio-draft',
        runId: 'run-image-draft',
        artifactId: 'artifact-image-draft',
        assetId: 'asset-image-draft',
      },
    })
    expect(imageResult?.data).toMatchObject({
      binding: { sourceNodeId: 'image-1', runId: 'run-image-draft', artifactId: 'artifact-image-draft' },
    })
    expect(audioResult?.data).toMatchObject({
      binding: { sourceNodeId: 'audio-1', runId: 'run-audio-draft', artifactId: 'artifact-audio-draft' },
    })
    expect(remapped.nodes[0]?.data).toMatchObject({
      prompt: `Keep the literal image-draft. ${encodeWorkflowMaterialMention('direct:image-1')}`,
    })
    expect(remapped.nodes[2]?.data).toMatchObject({
      prompt: encodeWorkflowMaterialMention('direct:image-1'),
    })
    expect(remapped.groups).toEqual([{ id: 'group-image-draft', name: 'Group image-draft' }])
    expect(remapped.appliedCanvasCommands?.[0]).toMatchObject({
      changedNodeIds: ['image-1', 'audio-1'],
      changedEdgeIds: ['edge-image-draft-audio-draft'],
      nodeIdentityAssignments: [
        { draftNodeId: 'image-draft', permanentNodeId: 'image-1' },
        { draftNodeId: 'audio-draft', permanentNodeId: 'audio-1' },
      ],
    })
  })

  it('remaps every CanvasOperation node reference while preserving edge and group IDs', () => {
    const operations: readonly CanvasOperation[] = [
      { type: 'add_nodes', nodes: [imageNode('image-draft')] },
      { type: 'restore_nodes', nodes: [imageNode('image-editor-draft')] },
      { type: 'remove_nodes', nodeIds: ['image-draft'] },
      { type: 'move_nodes', positions: { 'image-draft': { x: 12, y: 34 } } },
      { type: 'replace_nodes', nodes: [imageNode('image-editor-draft')] },
      {
        type: 'connect_edges',
        edges: [
          {
            id: 'edge-image-draft-audio-draft',
            sourceNodeId: 'image-draft',
            sourceHandle: 'image',
            targetNodeId: 'audio-draft',
            targetHandle: 'referenceImages',
            order: 0,
            binding: { mode: 'follow_active', sourceNodeId: 'image-draft' },
          },
        ],
      },
      {
        type: 'replace_edges',
        edges: [
          {
            id: 'edge-image-draft-audio-draft',
            sourceNodeId: 'image-draft',
            sourceHandle: 'image',
            targetNodeId: 'audio-draft',
            targetHandle: 'referenceImages',
            order: 0,
            binding: { mode: 'follow_active', sourceNodeId: 'image-draft' },
          },
        ],
      },
      { type: 'disconnect_edges', edgeIds: ['edge-image-draft-audio-draft'] },
      { type: 'replace_groups', groups: [{ id: 'group-image-draft', name: 'Group image-draft' }] },
    ]

    const remapped = remapCanvasOperationNodeIdentities(operations, assignments)

    expect(remapped[0]).toMatchObject({ type: 'add_nodes', nodes: [{ id: 'image-1' }] })
    expect(remapped[1]).toMatchObject({ type: 'restore_nodes', nodes: [{ id: 'image-editor-1' }] })
    expect(remapped[2]).toEqual({ type: 'remove_nodes', nodeIds: ['image-1'] })
    expect(remapped[3]).toEqual({ type: 'move_nodes', positions: { 'image-1': { x: 12, y: 34 } } })
    expect(remapped[5]).toMatchObject({
      type: 'connect_edges',
      edges: [
        {
          id: 'edge-image-draft-audio-draft',
          sourceNodeId: 'image-1',
          targetNodeId: 'audio-1',
          binding: { sourceNodeId: 'image-1' },
        },
      ],
    })
    expect(remapped[7]).toEqual({ type: 'disconnect_edges', edgeIds: ['edge-image-draft-audio-draft'] })
    expect(remapped[8]).toEqual({
      type: 'replace_groups',
      groups: [{ id: 'group-image-draft', name: 'Group image-draft' }],
    })
  })

  it('rejects invalid assignments and collisions while retaining pre-existing disconnected references', () => {
    expect(() =>
      remapCanvasWorkflowNodeIdentities(workflow(), [
        { draftNodeId: 'image-draft', permanentNodeId: 'image-1' },
        { draftNodeId: 'audio-draft', permanentNodeId: 'image-1' },
      ]),
    ).toThrow(CanvasNodeIdentityRemapError)

    const collision = workflow()
    collision.nodes.push(imageNode('image-1'))
    expect(() => remapCanvasWorkflowNodeIdentities(collision, assignments)).toThrow(CanvasNodeIdentityRemapError)

    const unknownDirectReference = workflow()
    const source = unknownDirectReference.nodes[0]
    if (!source || source.type !== 'image_generation') throw new Error('Expected image generation source.')
    source.data.prompt = encodeWorkflowMaterialMention('direct:missing-node')
    const remapped = remapCanvasWorkflowNodeIdentities(unknownDirectReference, assignments)
    const preserved = remapped.nodes[0]
    expect(preserved?.id).toBe('image-1')
    expect(preserved?.type === 'image_generation' && preserved.data.prompt).toBe(encodeWorkflowMaterialMention('direct:missing-node'))
    expect(remapped.nodes.some(node => node.id === 'missing-node')).toBe(false)
  })

  it('remaps dormant audio mode prompt references without touching lyrics', () => {
    const document = workflow()
    const audio = document.nodes.find((node) => node.type === 'audio_generation')
    if (!audio || audio.type !== 'audio_generation') throw new Error('Audio fixture missing.')
    audio.data.audioIntent = 'music'
    audio.data.audioContent = {
      lyrics: '[Verse]\nDo not rewrite direct:image-draft inside lyrics',
      instrumental: false,
      musicInputMode: 'lyrics',
      modePrompts: { sound: encodeWorkflowMaterialMention('direct:image-draft'), music: 'jazz' },
    }
    const remapped = remapCanvasWorkflowNodeIdentities(document, assignments)
    const result = remapped.nodes.find((node) => node.id === 'audio-1')
    if (!result || result.type !== 'audio_generation') throw new Error('Remapped audio missing.')
    expect(result.data.audioContent?.modePrompts?.sound).toBe(encodeWorkflowMaterialMention('direct:image-1'))
    expect(result.data.audioContent?.lyrics).toContain('direct:image-draft')
  })

  it('preserves journaled assignments, including an unchanged draft identity, through document sanitization', () => {
    const document: WorkflowDocument = {
      id: 'workflow-journal',
      projectId: 'project-journal',
      name: 'Journal',
      version: 1,
      revision: 1,
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [imageNode('image-1')],
      edges: [],
      appliedCanvasCommands: [
        {
          commandId: 'command-accepted-add',
          graphRevision: 1,
          changedNodeIds: ['image-1'],
          changedEdgeIds: [],
          nodeIdentityAssignments: [{ draftNodeId: 'image-1', permanentNodeId: 'image-1' }],
          appliedAt: '2026-09-03T00:00:00.000Z',
        },
      ],
      createdAt: '2026-09-03T00:00:00.000Z',
      updatedAt: '2026-09-03T00:00:00.000Z',
    }

    expect(sanitizeWorkflowDocument(document)).toEqual(document)

    const duplicatePermanent = structuredClone(document) as WorkflowDocument
    duplicatePermanent.appliedCanvasCommands?.[0]?.nodeIdentityAssignments?.push({
      draftNodeId: 'image-draft',
      permanentNodeId: 'image-1',
    })
    expect(sanitizeWorkflowDocument(duplicatePermanent)).toBeUndefined()
  })
})
