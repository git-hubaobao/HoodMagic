import { describe, expect, it } from 'vitest'
import {
  compileCanvasGraphGenerationInput,
  createCanvasPrimaryWorkflow,
  reduceCanvasOperations,
  sanitizeTextAttachments,
  sanitizeTextVideoProcessing,
  sanitizeWorkflowDocument,
  textGenerationInputLimits,
  validateWorkflowConnection,
  type WorkflowDocument,
  type WorkflowNode,
  type WorkflowTextGenerationAttachment,
  type WorkflowTextGenerationNode,
} from './index'

const identity = (letter: string) => ({
  inputId: letter.repeat(64),
  contentHash: letter.repeat(64),
  contentIdentity: `sha256:${letter.repeat(64)}`,
})
const video: WorkflowTextGenerationAttachment = {
  kind: 'video',
  ...identity('a'),
  name: 'scene.mp4',
  mimeType: 'video/mp4',
  sizeBytes: 128,
  durationSeconds: 180,
  processing: { mode: 'frame-analysis', startSeconds: 10, endSeconds: 80, maxFrames: 8 },
}
const audio: WorkflowTextGenerationAttachment = {
  kind: 'audio',
  ...identity('b'),
  name: 'voice.wav',
  mimeType: 'audio/wav',
  sizeBytes: 64,
  processing: { mode: 'transcription-required' },
}
const node: WorkflowTextGenerationNode = {
  id: 'writer',
  type: 'text_generation',
  position: { x: 300, y: 0 },
  data: {
    label: 'Writer',
    prompt: 'Describe the context',
    modelConfigId: 'vision',
    providerId: '',
    model: 'Vision',
    temperature: 0.4,
    maxTokens: 1000,
    documentText: 'Keep body',
    attachments: [video, audio],
    videoContextProcessing: { mode: 'frame-analysis', startSeconds: 0, endSeconds: 100, maxFrames: 8 },
  },
}
const graph = (): WorkflowDocument => ({
  ...createCanvasPrimaryWorkflow('text-media', '2026-10-15T00:00:00.000Z'),
  nodes: [structuredClone(node)],
  edges: [],
})

describe('text multimodal durable context', () => {
  it('roundtrips the body instance, semantic revision and acknowledged generation receipt', () => {
    const value = graph()
    const guarded = { ...node, data: { ...node.data, documentGuard: { instanceId: 'instance-1', bodyRevision: 4, appliedGeneration: { runId: 'run-1', artifactId: 'artifact-1' } } } }
    const saved = sanitizeWorkflowDocument(JSON.parse(JSON.stringify({ ...value, nodes: [guarded] })))
    expect(saved?.nodes[0]).toMatchObject({ data: { documentGuard: guarded.data.documentGuard } })
  })

  it.each([
    { instanceId: 'instance-1', bodyRevision: -1 },
    { instanceId: 'https://private.invalid', bodyRevision: 0 },
    { instanceId: 'instance-1', bodyRevision: 0, raw: 'private' },
    { instanceId: 'instance-1', bodyRevision: 0, appliedGeneration: { runId: 'run-1', artifactId: 'artifact-1', raw: 'private' } },
  ])('rejects malformed durable body guards', documentGuard => {
    expect(sanitizeWorkflowDocument({ ...graph(), nodes: [{ ...node, data: { ...node.data, documentGuard } }] })).toBeUndefined()
  })
  it('roundtrips video/audio, source hashes, sampling, and existing body without requiring audio duration', () => {
    expect(sanitizeTextAttachments([video, audio])).toEqual([video, audio])
    const saved = sanitizeWorkflowDocument(JSON.parse(JSON.stringify(graph())))
    expect(saved?.nodes[0]).toEqual({ ...node, data: { ...node.data, labelMode: 'custom' } })
    expect(textGenerationInputLimits.maxVideoSampleSeconds).toBe(120)
  })
  it.each([
    { ...video, path: 'C:/private.mp4' },
    { ...video, contentHash: 'c'.repeat(64) },
    { ...video, processing: { ...video.processing, maxFrames: 9 } },
    { ...video, processing: { ...video.processing, startSeconds: 100, endSeconds: 10 } },
    { ...video, processing: { ...video.processing, endSeconds: 181 } },
    { ...audio, mimeType: 'video/mp4' },
    { ...audio, processing: { mode: 'unsupported-native-mode' } },
    { ...audio, durationSeconds: 0 },
  ])('rejects invalid locators, identities, media and processing (%j)', (candidate) => {
    expect(sanitizeTextAttachments([candidate])).toBeUndefined()
  })
  it('roundtrips explicitly selected native media without changing legacy processing modes', () => {
    const nativeAudio = { ...audio, processing: { mode: 'native' as const } }
    const nativeVideo = { ...video, processing: { mode: 'native' as const, startSeconds: 0, endSeconds: 180, maxFrames: 8 } }
    expect(sanitizeTextAttachments(JSON.parse(JSON.stringify([nativeAudio, nativeVideo])))).toEqual([nativeAudio, nativeVideo])
    expect(sanitizeTextAttachments([video, audio])).toEqual([video, audio])
    const nativeNode = { ...node, data: { ...node.data, attachments: [nativeAudio, nativeVideo], audioContextProcessing: { mode: 'native' as const }, videoContextProcessing: nativeVideo.processing } }
    const saved = sanitizeWorkflowDocument(JSON.parse(JSON.stringify({ ...graph(), nodes: [nativeNode] })))
    expect(saved?.nodes[0]).toEqual({ ...nativeNode, data: { ...nativeNode.data, labelMode: 'custom' } })
  })
  it('retains long-video original ranges for explicit correction without silent truncation', () => {
    const longVideo = {
      ...video,
      processing: { mode: 'frame-analysis' as const, startSeconds: 0, endSeconds: 180, maxFrames: 8 },
    }
    expect(sanitizeTextAttachments([longVideo])?.[0]).toEqual(longVideo)
    expect(
      sanitizeTextVideoProcessing({ mode: 'frame-analysis', startSeconds: 0, endSeconds: 1, maxFrames: 8 }),
    ).toBeDefined()
  })
  it('removes and restores an attachment in one semantic edit without deleting the original or body', () => {
    const current = graph()
    const changed = { ...node, data: { ...node.data, attachments: [video] } }
    const next = reduceCanvasOperations(current, [{ type: 'replace_nodes', nodes: [changed] }]).workflow
    const restored = reduceCanvasOperations(next, [{ type: 'replace_nodes', nodes: [node] }]).workflow
    expect(restored.nodes).toEqual(current.nodes)
    expect(restored.nodes[0]?.type).toBe('text_generation')
  })
  it('accepts media context ports and compiles real immutable asset references in one total order', () => {
    const current = graph()
    current.nodes = [
      node,
      ...(['image', 'video', 'audio'] as const).map(
        (kind) =>
          ({
            id: `${kind}-source`,
            type: `${kind}_asset`,
            position: { x: 0, y: 0 },
            data: {
              assetId: `${kind}-asset`,
              name: kind,
              assetUrl: `hoodmagic-media://asset/${kind}`,
              status: 'Active',
              namespace: 'hoodmagic',
            },
          }) as WorkflowNode,
      ),
    ]
    current.edges = (['image', 'video', 'audio'] as const).map((kind, order) => ({
      id: `edge-${order}`,
      sourceNodeId: `${kind}-source`,
      sourceHandle: kind,
      targetNodeId: node.id,
      targetHandle: kind === 'image' ? 'referenceImages' : kind === 'video' ? 'referenceVideos' : 'referenceAudios',
      order: 0,
      binding: { mode: 'asset', sourceNodeId: `${kind}-source`, assetId: `${kind}-asset` },
    }))
    for (const edge of current.edges) expect(validateWorkflowConnection({ ...current, edges: [] }, edge).ok).toBe(true)
    expect(sanitizeWorkflowDocument(current)).toBeDefined() // legacy per-port order remains readable.
    expect(
      sanitizeWorkflowDocument({ ...current, edges: current.edges.map((edge, order) => ({ ...edge, order })) }),
    ).toBeDefined()
    const result = compileCanvasGraphGenerationInput({
      workflow: current,
      targetNodeId: node.id,
      selections: {},
      candidates: {},
      artifacts: {},
      staticAssetContentIdentities: {
        'image-asset': `sha256:${'1'.repeat(64)}`,
        'video-asset': `sha256:${'2'.repeat(64)}`,
        'audio-asset': `sha256:${'3'.repeat(64)}`,
      },
      catalog: () => ({
        providerId: 'fixture',
        modelId: 'Vision',
        outputMediaKind: 'text',
        acceptedInputMediaKinds: ['image', 'video', 'audio'],
      }),
    })
    if (!result.ok) throw Error(JSON.stringify(result.diagnostics))
    expect(result.snapshot.references.map((item) => item.order)).toEqual([0, 1, 2])
    expect(result.snapshot.references.map((item) => item.source)).toEqual([
      { kind: 'asset', assetId: 'image-asset' },
      { kind: 'asset', assetId: 'video-asset' },
      { kind: 'asset', assetId: 'audio-asset' },
    ])
    expect(result.snapshot.configuration.videoContextProcessing).toEqual(node.data.videoContextProcessing)
    expect(JSON.stringify(result.snapshot.references)).not.toContain('hoodmagic-media')
  })
})
