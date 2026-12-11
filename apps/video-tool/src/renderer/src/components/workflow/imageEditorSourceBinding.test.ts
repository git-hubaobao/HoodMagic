import type { ImageArtifactPublicDto } from '@hoodmagic/image-core'
import type { WorkflowDocument, WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'

import { resolveImageEditorSourceBinding } from './imageEditorSourceBinding'

const sourceArtifact = {
  id: 'source-artifact',
  fileUrl: 'hoodmagic-image://artifact/source-artifact',
  contentHash: 'a'.repeat(64),
  contentIdentity: 'sha256:source-artifact',
} as ImageArtifactPublicDto

const sourceRun = {
  id: 'source-run',
  mediaKind: 'image',
  nodeId: 'source-image',
  status: 'succeeded',
  output: {
    artifacts: [
      {
        source: {
          kind: 'image_node_run',
          workflowId: 'workflow-1',
          runId: 'source-run',
          outputId: 'source-output',
          artifactId: 'source-artifact',
        },
        snapshot: sourceArtifact,
      },
    ],
  },
} as unknown as WorkflowNodeRun

const editorArtifact = {
  ...sourceArtifact,
  id: 'editor-artifact',
  fileUrl: 'hoodmagic-image://artifact/editor-artifact',
  contentIdentity: 'sha256:editor-artifact',
} as ImageArtifactPublicDto

const editorRun = {
  ...sourceRun,
  id: 'editor-run',
  nodeId: 'image-editor',
  output: {
    artifacts: [
      {
        source: {
          kind: 'image_node_run',
          workflowId: 'workflow-1',
          runId: 'editor-run',
          outputId: 'editor-output',
          artifactId: 'editor-artifact',
        },
        snapshot: editorArtifact,
      },
    ],
  },
} as unknown as WorkflowNodeRun

const uploadedSourceArtifact = {
  id: 'upstream-upload-artifact',
  runId: 'upstream-upload-run',
  workflowId: 'workflow-1',
  nodeId: 'source-image',
  mediaKind: 'image',
  origin: 'uploaded_asset',
  role: 'source',
  outputIndex: 0,
  isPrimary: true,
  availability: 'available',
  locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/upstream-upload-artifact' },
  contentIdentity: 'sha256:upstream-upload',
  metadata: { contentHash: 'c'.repeat(64), assetId: 'upstream-upload' },
  createdAt: '2026-08-26T00:00:00.000Z',
} as const

const workflow = (edges: WorkflowDocument['edges']): WorkflowDocument => ({
  id: 'workflow-1',
  projectId: 'project-1',
  name: 'Image editor source binding',
  version: 1,
  revision: 7,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [
    {
      id: 'source-image',
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Same label',
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        selectedRunId: 'source-run',
        selectedOutputId: 'source-output',
      },
    },
    {
      id: 'image-editor',
      type: 'image_generation',
      position: { x: 320, y: 0 },
      data: {
        label: 'Same label',
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'auto',
        outputFormat: 'png',
        count: 1,
        functionMode: 'image_editor',
      },
    },
  ],
  edges,
  createdAt: '2026-08-26T00:00:00.000Z',
  updatedAt: '2026-08-26T00:00:00.000Z',
})

const sourceEdge = {
  id: 'source-edge',
  sourceNodeId: 'source-image',
  sourceHandle: 'image',
  targetNodeId: 'image-editor',
  targetHandle: 'referenceImages',
  order: 0,
} as const

describe('image editor source binding', () => {
  it.each(['hoodmagic-image://artifact/local-source', 'https://example.test/source.png'])(
    'opens an adopted source through its supported preview transport: %s',
    (previewUrl) => {
      const graph = workflow([])
      graph.nodes = graph.nodes.map((node) =>
        node.id === 'image-editor' && node.type === 'image_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                sourceAsset: {
                  assetId: 'local-source',
                  assetUrl: 'asset://local-source',
                  previewUrl,
                  name: 'Local source',
                  status: 'Active',
                  namespace: 'hoodmagic',
                },
              },
            }
          : node,
      )
      expect(
        resolveImageEditorSourceBinding(
          { workflow: graph, imageArtifacts: [], imageGenerationViews: new Map(), runsByNodeId: new Map() },
          'image-editor',
        ),
      ).toMatchObject({
        ok: true,
        binding: {
          preview: { kind: 'url', url: previewUrl },
          maskSource: { kind: 'local_asset', assetId: 'local-source' },
        },
      })
    },
  )
  it.each([
    'file:///C:/private/source.png',
    'hoodmagic-image://unregistered/source',
    'hoodmagic-image://artifact/%2e%2e/secret.png',
  ])('does not render untrusted adopted preview transport: %s', (previewUrl) => {
    const graph = workflow([])
    graph.nodes = graph.nodes.map((node) =>
      node.id === 'image-editor' && node.type === 'image_generation'
        ? {
            ...node,
            data: {
              ...node.data,
              sourceAsset: {
                assetId: 'local-source',
                assetUrl: 'asset://local-source',
                previewUrl,
                name: 'Local source',
                status: 'Active',
                namespace: 'hoodmagic',
              },
            },
          }
        : node,
    )
    expect(
      resolveImageEditorSourceBinding(
        { workflow: graph, imageArtifacts: [], imageGenerationViews: new Map(), runsByNodeId: new Map() },
        'image-editor',
      ),
    ).toMatchObject({ ok: true, binding: { preview: { kind: 'unavailable' } } })
  })
  it('keeps a verified adopted identity editable when its thumbnail is absent', () => {
    const graph = workflow([sourceEdge])
    const source = graph.nodes[0]
    if (source?.type !== 'image_generation') throw Error('fixture')
    source.data.sourceAsset = { assetId: 'local-source', assetUrl: 'asset://local-source', name: 'Source', status: 'Active', namespace: 'hoodmagic' }
    expect(resolveImageEditorSourceBinding({ workflow: graph, imageArtifacts: [], imageGenerationViews: new Map(), runsByNodeId: new Map() }, 'image-editor')).toMatchObject({ ok: true, binding: { sourceNodeId: 'source-image', assetId: 'local-source', preview: { kind: 'unavailable' } } })
  })

  it('binds the editor to the exact upstream node and edge, with one preview and mask source', () => {
    const result = resolveImageEditorSourceBinding(
      {
        workflow: workflow([sourceEdge]),
        imageArtifacts: [sourceArtifact],
        imageGenerationViews: new Map(),
        runsByNodeId: new Map([['source-image', [sourceRun]]]),
      },
      'image-editor',
    )

    expect(result).toMatchObject({
      ok: true,
      binding: {
        editorNodeId: 'image-editor',
        sourceNodeId: 'source-image',
        edgeId: 'source-edge',
        artifactId: 'source-artifact',
        runId: 'source-run',
        preview: {
          kind: 'url',
          url: 'hoodmagic-image://artifact/source-artifact',
        },
        maskSource: {
          kind: 'binding',
          binding: {
            kind: 'legacy_artifact',
            legacyArtifactId: 'source-artifact',
          },
        },
      },
    })
  })

  it('rejects a second baseline image edge instead of silently selecting the first one', () => {
    const result = resolveImageEditorSourceBinding(
      {
        workflow: workflow([
          sourceEdge,
          { ...sourceEdge, id: 'second-edge', order: 1, sourceNodeId: 'different-source' },
        ]),
        imageArtifacts: [sourceArtifact],
        imageGenerationViews: new Map(),
        runsByNodeId: new Map([['source-image', [sourceRun]]]),
      },
      'image-editor',
    )

    expect(result).toEqual({ ok: false, code: 'image_editor_source_ambiguous' })
  })

  it('keeps the incoming editing source independent of the editor output selection', () => {
    const current = workflow([sourceEdge])
    const result = resolveImageEditorSourceBinding(
      {
        workflow: {
          ...current,
          nodes: current.nodes.map((node) =>
            node.id === 'image-editor' && node.type === 'image_generation'
              ? {
                  ...node,
                  data: { ...node.data, selectedRunId: 'editor-run', selectedOutputId: 'editor-output' },
                }
              : node,
          ),
        },
        imageArtifacts: [sourceArtifact, editorArtifact],
        imageGenerationViews: new Map(),
        runsByNodeId: new Map([
          ['source-image', [sourceRun]],
          ['image-editor', [editorRun]],
        ]),
      },
      'image-editor',
    )

    expect(result).toMatchObject({
      ok: true,
      binding: {
        editorNodeId: 'image-editor',
        origin: 'incoming_edge',
        sourceNodeId: 'source-image',
        runId: 'source-run',
        artifactId: 'source-artifact',
      },
    })
    if (result.ok) expect(result.binding.edgeId).toBe('source-edge')
  })

  it('uses the exact upstream adopted asset selection only when no owned result is selected', () => {
    const result = resolveImageEditorSourceBinding(
      {
        workflow: workflow([sourceEdge]),
        imageArtifacts: [],
        imageGenerationViews: new Map([
          [
            'source-image',
            {
              runtimeV2Enabled: true,
              runs: [],
              artifacts: [uploadedSourceArtifact],
              selection: {
                id: 'source-selection',
                workflowId: 'workflow-1',
                nodeId: 'source-image',
                policy: 'auto_latest_success',
                availability: 'available',
                revision: 1,
                hasNewerVersion: false,
                runId: 'upstream-upload-run',
                artifactId: 'upstream-upload-artifact',
                updatedAt: '2026-08-26T00:00:00.000Z',
              },
              activeArtifact: uploadedSourceArtifact,
            },
          ],
        ]) as never,
        runsByNodeId: new Map(),
      },
      'image-editor',
    )

    expect(result).toMatchObject({
      ok: true,
      binding: {
        editorNodeId: 'image-editor',
        origin: 'incoming_edge',
        sourceNodeId: 'source-image',
        edgeId: 'source-edge',
        runId: 'upstream-upload-run',
        artifactId: 'upstream-upload-artifact',
        maskSource: {
          kind: 'binding',
          binding: {
            kind: 'generation_artifact',
            runId: 'upstream-upload-run',
            artifactId: 'upstream-upload-artifact',
          },
        },
      },
    })
  })

  it.each([
    ['missing baseline edge', workflow([]), 'image_editor_source_missing'],
    ['stale upstream result', workflow([sourceEdge]), 'image_editor_source_stale'],
  ] as const)('reports %s without selecting another image', (_label, current, code) => {
    const result = resolveImageEditorSourceBinding(
      {
        workflow: current,
        imageArtifacts: [],
        imageGenerationViews: new Map(),
        runsByNodeId: new Map(),
      },
      'image-editor',
    )

    expect(result).toEqual({ ok: false, code })
  })
})
