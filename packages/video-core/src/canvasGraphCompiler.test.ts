import { describe, expect, it } from 'vitest'
import {
  type CanvasCatalogCapabilityAdapter,
  type CanvasGenerationArtifact,
  type CanvasMediaKind,
  type CompileCanvasGraphInput,
  compileCanvasGraphGenerationInput,
} from './canvasGraphCompiler'
import { sanitizeGenerationInputSnapshot } from './generationInputSnapshot'
import type { WorkflowDocument, WorkflowEdge, WorkflowNode } from './shared/types/workflow'
import { encodeWorkflowMaterialMention } from './workflowMention'
import type { WorkflowOutputCandidate, WorkflowOutputSelection } from './workflowSelection'

const timestamp = '2026-07-29T00:00:00.000Z'

it('compiles all ordinary video text connections in stable order after a shot has been disconnected', () => {
  const target = generationNode('video')
  const sources: WorkflowNode[] = ['first', 'second'].map(id => ({ id, type: 'prompt', position: { x: 0, y: 0 }, data: { label: id, text: id + ' context' } }))
  const edges: WorkflowEdge[] = [{ id: 'a-second', sourceNodeId: 'second', sourceHandle: 'text', targetNodeId: target.id, targetHandle: 'prompt', order: 1 },
    { id: 'z-first', sourceNodeId: 'first', sourceHandle: 'text', targetNodeId: target.id, targetHandle: 'prompt', order: 0 }]
  const result = compile(documentWith([target, ...sources], edges), target.id)
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  expect(result.snapshot.prompt.text).toBe('first context\n\nsecond context')
  expect(sanitizeGenerationInputSnapshot(JSON.parse(JSON.stringify(result.snapshot)))?.prompt.text).toBe(result.snapshot.prompt.text)
})

it('compiles an annotation-only edit prompt into an intact snapshot for Main to verify descriptions', () => {
  const target = generationNode('video', 'annotated-edit', '') as Extract<WorkflowNode, { type: 'video_generation' }>
  target.data.generationMode = 'edit'
  target.data.model = 'doubao-seedance-2-5-260628'
  target.data.provider = 'volcengine'
  target.data.functionMode = 'video_editor'
  target.data.ratio = 'adaptive'
  target.data.duration = -1
  target.data.primarySource = { kind: 'asset', assetId: 'source-video' }
  target.data.annotationDocument = { id: 'a'.repeat(64), version: 1, sourceRevision: 'b'.repeat(64) }
  target.data.sourceAsset = {
    assetId: 'source-video',
    assetUrl: 'hoodmagic-media://asset/source-video',
    name: 'Original',
    status: 'Active',
    namespace: 'hoodmagic',
  }
  const result = compile(documentWith([target]), target.id, {
    staticAssetContentIdentities: { 'source-video': `sha256:${'b'.repeat(64)}` },
    assetMediaKinds: { 'source-video': 'video' },
  })
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  expect(result.ok).toBe(true)
  expect(result.snapshot.prompt.text).toBe('')
  expect(result.snapshot.configuration.annotationDocument).toEqual(target.data.annotationDocument)
  expect(sanitizeGenerationInputSnapshot(result.snapshot)?.prompt.text).toBe('')
})

it('retains only schema-bound frame markers for final Main compilation and roundtrips their configuration', () => {
  const target = generationNode('video', 'unified-edit', '') as Extract<WorkflowNode, { type: 'video_generation' }>
  Object.assign(target.data, {
    generationMode: 'edit',
    model: 'doubao-seedance-2-5-260628',
    provider: 'volcengine',
    functionMode: 'video_editor',
    ratio: 'adaptive',
    duration: -1,
    primarySource: { kind: 'asset', assetId: 'source-video' },
    annotationDocument: { id: 'a'.repeat(64), version: 1, sourceRevision: 'b'.repeat(64) },
    sourceAsset: {
      assetId: 'source-video',
      assetUrl: 'hoodmagic-media://asset/source-video',
      name: 'Original',
      status: 'Active',
      namespace: 'hoodmagic',
    },
    prompt: 'before {{hoodmagic:material-ref:annotation-frame}} after',
    annotationPrompt: {
      schemaVersion: 1,
      bindings: [
        {
          bindingId: 'annotation-frame',
          entryId: 'frame',
          frameId: 'frame-id',
          sourceRevision: 'b'.repeat(64),
          timestamp: 1.23456,
        },
      ],
    },
  })
  const options = {
    staticAssetContentIdentities: { 'source-video': `sha256:${'b'.repeat(64)}` },
    assetMediaKinds: { 'source-video': 'video' as const },
  }
  const result = compile(documentWith([target]), target.id, options)
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  expect(result.snapshot.prompt.text).toBe(target.data.prompt)
  expect(
    sanitizeGenerationInputSnapshot(JSON.parse(JSON.stringify(result.snapshot)))?.configuration.annotationPrompt,
  ).toEqual(target.data.annotationPrompt)
  target.data.prompt = 'unbound {{hoodmagic:material-ref:annotation-other}} text'
  expect(compile(documentWith([target]), target.id, options).ok).toBe(false)
})

it('isolates non-executable archival references to the affected generation branch', () => {
  const healthy = generationNode('image', 'healthy'),
    affected = generationNode('image', 'affected')
  const workflow = documentWith([healthy, affected], [])
  workflow.archivedEdges = [
    {
      ...edgeTo('missing-original', affected.id),
      id: 'archived-gap',
      sourceHandle: 'image',
      targetHandle: 'referenceImages',
    },
  ]
  expect(compile(workflow, healthy.id).ok).toBe(true)
  const rejected = compile(workflow, affected.id)
  expect(rejected.ok).toBe(false)
  if (!rejected.ok)
    expect(rejected.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'invalid_graph', edgeId: 'archived-gap', nodeId: affected.id }),
      ]),
    )
})

it('keeps an explicitly selected asset version when its source node is replaced', () => {
  const source: WorkflowNode = {
    id: 'source',
    type: 'image_asset',
    position: { x: 0, y: 0 },
    data: {
      assetId: 'new-asset',
      assetUrl: 'hoodmagic-media://asset/new-asset',
      name: 'Source',
      status: 'Active',
      namespace: 'hoodmagic',
    },
  }
  const target = generationNode('image')
  const edge = {
    ...edgeTo(source.id, target.id),
    sourceHandle: 'image' as const,
    targetHandle: 'referenceImages' as const,
    binding: { mode: 'asset' as const, sourceNodeId: source.id, assetId: 'original-asset' },
  }
  const result = compile(documentWith([source, target], [edge]), target.id, {
    staticAssetContentIdentities: { 'original-asset': `sha256:${'a'.repeat(64)}` },
  })
  expect(result.ok).toBe(true)
  if (result.ok)
    expect(result.snapshot.references[0]).toMatchObject({
      assetId: 'original-asset',
      source: { kind: 'asset', assetId: 'original-asset' },
    })
})

it('keeps explicit two-role edges but compiles their direct compatibility mirror only once', () => {
  const source: WorkflowNode = {
    id: 'frame-source',
    type: 'image_asset',
    position: { x: 0, y: 0 },
    data: {
      assetId: 'same-frame',
      assetUrl: 'https://fixture.invalid/frame.png',
      publicUrl: 'https://fixture.invalid/frame.png',
      name: 'Frame',
      status: 'Active',
      namespace: 'hoodmagic',
    },
  }
  const target = generationNode('video', 'frame-target') as Extract<WorkflowNode, { type: 'video_generation' }>
  target.data.generationMode = 'first_last_frame'
  target.data.sourceAsset = { ...source.data }
  const edges: WorkflowEdge[] = [
    { ...edgeTo(source.id, target.id), id: 'tail-edge', inputRole: 'last_frame', order: 0 },
    { ...edgeTo(source.id, target.id), id: 'first-edge', inputRole: 'first_frame', order: 1 },
  ]
  const result = compile(documentWith([source, target], edges), target.id, {
    staticAssetContentIdentities: { 'same-frame': `sha256:${'a'.repeat(64)}` },
    assetMediaKinds: { 'same-frame': 'image' },
  })
  expect(result.ok).toBe(true)
  if (!result.ok) return
  expect(result.snapshot.references.map((item) => [item.edgeId, item.role, item.order])).toEqual([
    ['tail-edge', 'last_frame', 0],
    ['first-edge', 'first_frame', 1],
  ])
})

const documentWith = (nodes: WorkflowNode[], edges: WorkflowEdge[] = []): WorkflowDocument => ({
  id: 'workflow-compiler',
  projectId: 'project-compiler',
  name: 'Compiler fixture',
  version: 1,
  revision: 7,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes,
  edges,
  createdAt: timestamp,
  updatedAt: timestamp,
})

const generationNode = (
  mediaKind: CanvasMediaKind,
  id = `target-${mediaKind}`,
  prompt = 'Create a clean result',
): Extract<
  WorkflowNode,
  { type: 'text_generation' | 'image_generation' | 'audio_generation' | 'video_generation' }
> => {
  if (mediaKind === 'text') {
    return {
      id,
      type: 'text_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Text',
        prompt,
        providerId: 'provider-text',
        model: 'model-text',
        temperature: 0.2,
        maxTokens: 512,
      },
    }
  }
  if (mediaKind === 'image') {
    return {
      id,
      type: 'image_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Image',
        prompt,
        providerProfileId: 'provider-image',
        modelConfigId: 'model-image',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    }
  }
  if (mediaKind === 'audio') {
    return {
      id,
      type: 'audio_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Audio',
        prompt,
        providerId: 'provider-audio',
        model: 'model-audio',
        voice: 'voice-1',
        responseFormat: 'mp3',
      },
    }
  }
  return {
    id,
    type: 'video_generation',
    position: { x: 0, y: 0 },
    data: {
      label: 'Video',
      prompt,
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
    },
  }
}

const catalog: CanvasCatalogCapabilityAdapter = (node) => ({
  providerId: `catalog-${node.type}`,
  modelId: `model-${node.type}`,
  modelConfigId: `config-${node.type}`,
  outputMediaKind: node.type.replace('_generation', '') as CanvasMediaKind,
  acceptedInputMediaKinds: ['image', 'video', 'audio'],
})

const compile = (
  workflow: WorkflowDocument,
  targetNodeId: string,
  patch: Partial<Omit<CompileCanvasGraphInput, 'workflow' | 'targetNodeId'>> = {},
) =>
  compileCanvasGraphGenerationInput({
    workflow,
    targetNodeId,
    selections: {},
    candidates: {},
    artifacts: {},
    catalog,
    ...patch,
  })

const edgeTo = (
  sourceNodeId: string,
  targetNodeId: string,
  binding: WorkflowEdge['binding'] = { mode: 'follow_active', sourceNodeId },
): WorkflowEdge => ({
  id: `edge-${sourceNodeId}-${targetNodeId}`,
  sourceNodeId,
  sourceHandle: 'image',
  targetNodeId,
  targetHandle: 'referenceImages',
  order: 0,
  binding,
})

const candidate = (runId: string, artifactId: string, submissionSequence: number): WorkflowOutputCandidate => ({
  runId,
  artifactId,
  status: 'succeeded',
  acceptedAt: timestamp,
  submissionSequence,
  outputIndex: 0,
  isPrimary: true,
  resolvable: true,
  contentIdentity: `hash-${artifactId}`,
})

const selection = (runId: string, artifactId: string, submissionSequence: number): WorkflowOutputSelection => ({
  policy: 'auto_latest_success',
  runId,
  artifactId,
  acceptedAt: timestamp,
  submissionSequence,
  availability: 'available',
  hasNewerVersion: false,
})

const artifact = (
  sourceNodeId: string,
  runId: string,
  artifactId: string,
  mediaKind: CanvasMediaKind = 'image',
): CanvasGenerationArtifact => ({
  sourceNodeId,
  runId,
  artifactId,
  mediaKind,
  origin: 'provider_generation',
  role: 'primary',
  availability: 'available',
  contentIdentity: `sha256:${'a'.repeat(64)}`,
  contentHash: 'a'.repeat(64),
  locatorKind: 'controlled_local',
  resolvedUrl: `https://cdn.example/${artifactId}`,
})

describe('canvas graph compiler', () => {
  it.each(['follow_active', 'pinned'] as const)(
    'keeps transferred V1 as a run/artifact identity through %s and serialization',
    (mode) => {
      const source = generationNode('image', 'transferred-source')
      const target = generationNode('image', 'downstream')
      const v1 = candidate('transferred-run', 'transferred-artifact', 0)
      const edge = edgeTo(
        source.id,
        target.id,
        mode === 'pinned'
          ? { mode, sourceNodeId: source.id, runId: v1.runId, artifactId: v1.artifactId }
          : { mode, sourceNodeId: source.id },
      )
      const result = compile(documentWith([source, target], [edge]), target.id, {
        selections: { [source.id]: selection(v1.runId, v1.artifactId, 0) },
        candidates: { [source.id]: [v1] },
        artifacts: {
          [v1.artifactId]: { ...artifact(source.id, v1.runId, v1.artifactId), origin: 'transferred_generation' },
        },
      })
      expect(result.ok).toBe(true)
      if (!result.ok) throw new Error('Transferred V1 failed graph compilation.')
      expect(result.snapshot.references[0]).toMatchObject({
        origin: 'transferred_generation',
        source: { kind: 'generation_artifact', runId: v1.runId, artifactId: v1.artifactId },
        runId: v1.runId,
        artifactId: v1.artifactId,
      })
      expect(result.snapshot.references[0]?.assetId).toBeUndefined()
      expect(sanitizeGenerationInputSnapshot(JSON.parse(JSON.stringify(result.snapshot)))).toEqual(result.snapshot)
    },
  )
  it('allows lyrics-only music without manufacturing a prompt, while speech still requires text', () => {
    const target = generationNode('audio', 'target-lyrics', '') as Extract<WorkflowNode, { type: 'audio_generation' }>
    target.data.audioIntent = 'music'
    target.data.audioContent = {
      lyrics: '[Verse]\nSing the chorus',
      instrumental: false,
      musicInputMode: 'lyrics',
    }
    const music = compile(documentWith([target]), target.id)
    expect(music.ok).toBe(true)
    if (music.ok) expect(music.snapshot.prompt.text).toBe('')
    target.data.audioIntent = 'speech'
    const speech = compile(documentWith([target]), target.id)
    expect(speech.ok).toBe(false)
    if (!speech.ok)
      expect(speech.diagnostics).toContainEqual(expect.objectContaining({ code: 'missing_input', portId: 'prompt' }))
  })
  it('compiles current-target material markers into the configured provider dialect and URL-free Mention snapshot', () => {
    const source = generationNode('image', 'source-image')
    const edge = edgeTo(source.id, 'target-video')
    const marker = encodeWorkflowMaterialMention(`edge:${edge.id}`)
    const target = {
      ...generationNode('video', 'target-video', `让 ${marker} 作为主体。`),
      data: {
        ...generationNode('video', 'target-video').data,
        prompt: `让 ${marker} 作为主体。`,
        generationMode: 'reference' as const,
      },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const active = candidate('run-image', 'artifact-image', 1)

    const result = compile(documentWith([source, target], [edge]), target.id, {
      catalog: (node) => {
        const base = catalog(node)
        return base ? { ...base, promptMaterialMentionDialect: 'seedance_at_material' as const } : undefined
      },
      selections: { [source.id]: selection(active.runId, active.artifactId, 1) },
      candidates: { [source.id]: [active] },
      artifacts: { [active.artifactId]: artifact(source.id, active.runId, active.artifactId) },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.prompt).toMatchObject({
      text: '让 @图片1 作为主体。',
      dialect: 'seedance_at_material',
      mentions: [
        {
          bindingId: `edge:${edge.id}`,
          mediaKind: 'image',
          ordinal: 1,
          sourceNodeId: source.id,
          contentIdentity: `sha256:${'a'.repeat(64)}`,
          contentHash: 'a'.repeat(64),
          bindingMode: 'follow_active',
        },
      ],
    })
    expect(result.snapshot.references[0]).toMatchObject({
      bindingId: `edge:${edge.id}`,
      bindingMode: 'follow_active',
    })
    expect(JSON.stringify(result.snapshot.prompt)).not.toContain('https://')
  })

  it('rejects an edge marker that belongs to another video target instead of silently rebinding it', () => {
    const source = generationNode('image', 'source-image')
    const firstTarget = {
      ...generationNode('video', 'first-video'),
      data: { ...generationNode('video').data, generationMode: 'reference' as const },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const foreignEdge = edgeTo(source.id, firstTarget.id)
    const secondTarget = generationNode(
      'video',
      'second-video',
      encodeWorkflowMaterialMention(`edge:${foreignEdge.id}`),
    )

    const result = compile(documentWith([source, firstTarget, secondTarget], [foreignEdge]), secondTarget.id)

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'material_mention_cross_target', nodeId: secondTarget.id, edgeId: foreignEdge.id }],
    })
  })

  it('blocks a material marker in first-frame mode before it can become a provider prompt token', () => {
    const source = generationNode('image', 'source-first-frame')
    const edge = edgeTo(source.id, 'target-first-frame')
    const marker = encodeWorkflowMaterialMention(`edge:${edge.id}`)
    const target = {
      ...generationNode('video', 'target-first-frame', marker),
      data: {
        ...generationNode('video', 'target-first-frame').data,
        prompt: marker,
        generationMode: 'first_frame' as const,
      },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const active = candidate('run-first-frame', 'artifact-first-frame', 1)

    const result = compile(documentWith([source, target], [edge]), target.id, {
      selections: { [source.id]: selection(active.runId, active.artifactId, 1) },
      candidates: { [source.id]: [active] },
      artifacts: { [active.artifactId]: artifact(source.id, active.runId, active.artifactId) },
    })

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'material_mention_mode_conflict' }] })
  })

  it('surfaces a deleted follow-active material binding as a material mention selection diagnostic', () => {
    const source = generationNode('image', 'source-selection-missing')
    const edge = edgeTo(source.id, 'target-selection-missing')
    const marker = encodeWorkflowMaterialMention(`edge:${edge.id}`)
    const target = {
      ...generationNode('video', 'target-selection-missing', marker),
      data: {
        ...generationNode('video', 'target-selection-missing').data,
        prompt: marker,
        generationMode: 'reference' as const,
      },
    } as Extract<WorkflowNode, { type: 'video_generation' }>

    const result = compile(documentWith([source, target], [edge]), target.id)

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'material_mention_selection_missing' }] })
  })

  it('freezes a connected audio marker as an ordered audio mention without provider prompt syntax', () => {
    const source = generationNode('audio', 'source-audio-mention')
    const edge: WorkflowEdge = {
      id: 'edge-audio-mention',
      sourceNodeId: source.id,
      sourceHandle: 'audio',
      targetNodeId: 'target-audio-mention',
      targetHandle: 'referenceAudios',
      order: 0,
      binding: { mode: 'follow_active', sourceNodeId: source.id },
    }
    const marker = encodeWorkflowMaterialMention(`edge:${edge.id}`)
    const target = {
      ...generationNode('audio', 'target-audio-mention', `Blend ${marker} into a variation.`),
      data: {
        ...generationNode('audio', 'target-audio-mention').data,
        prompt: `Blend ${marker} into a variation.`,
      },
    } as Extract<WorkflowNode, { type: 'audio_generation' }>
    const active = candidate('run-audio-mention', 'artifact-audio-mention', 1)

    const result = compile(documentWith([source, target], [edge]), target.id, {
      catalog: (node) => {
        const base = catalog(node)
        return node.type === 'audio_generation' && base
          ? { ...base, promptMaterialMentionDialect: 'ordered_audio_mentions' as const }
          : base
      },
      selections: { [source.id]: selection(active.runId, active.artifactId, 1) },
      candidates: { [source.id]: [active] },
      artifacts: { [active.artifactId]: artifact(source.id, active.runId, active.artifactId, 'audio') },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.prompt).toMatchObject({
      text: 'Blend  into a variation.',
      dialect: 'ordered_audio_mentions',
      mentions: [
        {
          bindingId: `edge:${edge.id}`,
          mediaKind: 'audio',
          ordinal: 1,
          sourceNodeId: source.id,
          bindingMode: 'follow_active',
        },
      ],
    })
    expect(result.snapshot.references).toEqual([
      expect.objectContaining({
        bindingId: `edge:${edge.id}`,
        bindingMode: 'follow_active',
        mediaKind: 'audio',
      }),
    ])
    expect(JSON.stringify(result.snapshot.prompt)).not.toContain('material-ref')
    expect(JSON.stringify(result.snapshot.prompt)).not.toContain('@音频')
    expect(JSON.stringify(result.snapshot.prompt)).not.toContain('https://')
  })

  it('rejects an ordered audio marker when its follow-active audio Selection is missing', () => {
    const source = generationNode('audio', 'source-audio-selection-missing')
    const edge: WorkflowEdge = {
      id: 'edge-audio-selection-missing',
      sourceNodeId: source.id,
      sourceHandle: 'audio',
      targetNodeId: 'target-audio-selection-missing',
      targetHandle: 'referenceAudios',
      order: 0,
      binding: { mode: 'follow_active', sourceNodeId: source.id },
    }
    const marker = encodeWorkflowMaterialMention(`edge:${edge.id}`)
    const target = generationNode('audio', 'target-audio-selection-missing', marker)

    const result = compile(documentWith([source, target], [edge]), target.id, {
      catalog: (node) => {
        const base = catalog(node)
        return node.type === 'audio_generation' && base
          ? { ...base, promptMaterialMentionDialect: 'ordered_audio_mentions' as const }
          : base
      },
    })

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'material_mention_selection_missing' }] })
  })

  it('rejects an audio-only reference video before a provider request can be prepared', () => {
    const source = generationNode('audio', 'source-audio-only-reference')
    const target = {
      ...generationNode('video', 'target-audio-only-reference'),
      data: {
        ...generationNode('video', 'target-audio-only-reference').data,
        generationMode: 'reference' as const,
      },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const edge: WorkflowEdge = {
      id: 'edge-audio-only-reference',
      sourceNodeId: source.id,
      sourceHandle: 'audio',
      targetNodeId: target.id,
      targetHandle: 'referenceAudios',
      order: 0,
      binding: { mode: 'follow_active', sourceNodeId: source.id },
    }
    const active = candidate('run-audio-only-reference', 'artifact-audio-only-reference', 1)

    const result = compile(documentWith([source, target], [edge]), target.id, {
      selections: { [source.id]: selection(active.runId, active.artifactId, 1) },
      candidates: { [source.id]: [active] },
      artifacts: {
        [active.artifactId]: artifact(source.id, active.runId, active.artifactId, 'audio'),
      },
    })

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'audio_requires_visual_reference', nodeId: target.id }],
    })
  })

  it('rejects an image marker for an ordered audio mention model', () => {
    const source = generationNode('image', 'source-image-audio-mention')
    const edge = edgeTo(source.id, 'target-image-audio-mention')
    const marker = encodeWorkflowMaterialMention(`edge:${edge.id}`)
    const target = generationNode('audio', 'target-image-audio-mention', marker)
    const active = candidate('run-image-audio-mention', 'artifact-image-audio-mention', 1)

    const result = compile(documentWith([source, target], [edge]), target.id, {
      catalog: (node) => {
        const base = catalog(node)
        return node.type === 'audio_generation' && base
          ? { ...base, promptMaterialMentionDialect: 'ordered_audio_mentions' as const }
          : base
      },
      selections: { [source.id]: selection(active.runId, active.artifactId, 1) },
      candidates: { [source.id]: [active] },
      artifacts: { [active.artifactId]: artifact(source.id, active.runId, active.artifactId, 'image') },
    })

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'material_mention_media_mismatch' }] })
  })

  it('compiles an image node sourceAsset as the first direct image-to-image material', () => {
    const sourceAsset = {
      assetId: 'asset-source-image',
      assetUrl: 'hoodmagic-media://asset/asset-source-image',
      name: 'Uploaded image',
      status: 'Active' as const,
      namespace: 'hoodmagic' as const,
    }
    const target = {
      ...generationNode('image', 'target-image'),
      data: { ...generationNode('image', 'target-image').data, sourceAsset },
    } as Extract<WorkflowNode, { type: 'image_generation' }>
    const contentHash = 'a'.repeat(64)

    const result = compile(documentWith([target]), target.id, {
      staticAssetContentIdentities: { [sourceAsset.assetId]: `sha256:${contentHash}` },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.references).toEqual([
      expect.objectContaining({
        source: { kind: 'asset', assetId: sourceAsset.assetId },
        origin: 'uploaded_asset',
        contentIdentity: `sha256:${contentHash}`,
        contentHash,
        mediaKind: 'image',
        role: 'source_asset',
        order: 0,
      }),
    ])
    expect(result.snapshot.invocationInputs).toEqual([])
  })

  it('compiles a video node direct-source marker into a Seedance video ordinal', () => {
    const contentHash = 'b'.repeat(64)
    const target = {
      ...generationNode('video', 'target-direct-video'),
      data: {
        ...generationNode('video', 'target-direct-video').data,
        generationMode: 'reference' as const,
        prompt: `参考 ${encodeWorkflowMaterialMention('direct:target-direct-video')} 的运镜。`,
        sourceAsset: {
          assetId: 'uploaded-video-direct',
          assetUrl: 'hoodmagic-media://asset/uploaded-video-direct',
          name: 'Uploaded direct video',
          status: 'Active' as const,
          namespace: 'hoodmagic' as const,
        },
      },
    } as Extract<WorkflowNode, { type: 'video_generation' }>

    const result = compile(documentWith([target]), target.id, {
      catalog: (node) => {
        const base = catalog(node)
        return base ? { ...base, promptMaterialMentionDialect: 'seedance_at_material' as const } : undefined
      },
      staticAssetContentIdentities: { 'uploaded-video-direct': `sha256:${contentHash}` },
      assetMediaKinds: { 'uploaded-video-direct': 'video' },
    })

    expect(result).toMatchObject({ ok: true })
    if (!result.ok) return
    expect(result.snapshot.prompt).toMatchObject({
      text: '参考 @视频1 的运镜。',
      mentions: [
        expect.objectContaining({
          bindingId: 'direct:target-direct-video',
          bindingMode: 'direct',
          mediaKind: 'video',
          ordinal: 1,
        }),
      ],
    })
  })

  it('keeps direct video and follow-active image material markers scoped to one video target', () => {
    const source = generationNode('image', 'source-follow-image')
    const edge = edgeTo(source.id, 'target-mixed-video')
    const contentHash = 'c'.repeat(64)
    const target = {
      ...generationNode('video', 'target-mixed-video'),
      data: {
        ...generationNode('video', 'target-mixed-video').data,
        generationMode: 'reference' as const,
        prompt: `${encodeWorkflowMaterialMention(`edge:${edge.id}`)} 与 ${encodeWorkflowMaterialMention('direct:target-mixed-video')}`,
        sourceAsset: {
          assetId: 'uploaded-video-mixed',
          assetUrl: 'hoodmagic-media://asset/uploaded-video-mixed',
          name: 'Uploaded mixed video',
          status: 'Active' as const,
          namespace: 'hoodmagic' as const,
        },
      },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const active = candidate('run-follow-image', 'artifact-follow-image', 1)

    const result = compile(documentWith([source, target], [edge]), target.id, {
      catalog: (node) => {
        const base = catalog(node)
        return base ? { ...base, promptMaterialMentionDialect: 'seedance_at_material' as const } : undefined
      },
      selections: { [source.id]: selection(active.runId, active.artifactId, 1) },
      candidates: { [source.id]: [active] },
      artifacts: { [active.artifactId]: artifact(source.id, active.runId, active.artifactId) },
      staticAssetContentIdentities: { 'uploaded-video-mixed': `sha256:${contentHash}` },
      assetMediaKinds: { 'uploaded-video-mixed': 'video' },
    })

    expect(result).toMatchObject({ ok: true })
    if (!result.ok) return
    expect(result.snapshot.prompt.text).toBe('@图片1 与 @视频1')
    expect(result.snapshot.prompt.mentions).toEqual([
      expect.objectContaining({ bindingId: 'direct:target-mixed-video', mediaKind: 'video', ordinal: 1 }),
      expect.objectContaining({ bindingId: `edge:${edge.id}`, mediaKind: 'image', ordinal: 1 }),
    ])
  })

  it('keeps edge image materials after a direct sourceAsset in stable order', () => {
    const sourceAsset = {
      assetId: 'asset-source-image',
      assetUrl: 'hoodmagic-media://asset/asset-source-image',
      name: 'Uploaded image',
      status: 'Active' as const,
      namespace: 'hoodmagic' as const,
    }
    const first = generationNode('image', 'first-image')
    const second = generationNode('image', 'second-image')
    const target = {
      ...generationNode('image', 'target-image'),
      data: { ...generationNode('image', 'target-image').data, sourceAsset },
    } as Extract<WorkflowNode, { type: 'image_generation' }>
    const firstEdge = edgeTo(first.id, target.id)
    const secondEdge = { ...edgeTo(second.id, target.id), id: 'edge-second-target', order: 1 }

    const result = compile(documentWith([first, second, target], [secondEdge, firstEdge]), target.id, {
      staticAssetContentIdentities: { [sourceAsset.assetId]: `sha256:${'a'.repeat(64)}` },
      selections: {
        [first.id]: selection('first-run', 'first-artifact', 1),
        [second.id]: selection('second-run', 'second-artifact', 2),
      },
      candidates: {
        [first.id]: [candidate('first-run', 'first-artifact', 1)],
        [second.id]: [candidate('second-run', 'second-artifact', 2)],
      },
      artifacts: {
        'first-artifact': artifact(first.id, 'first-run', 'first-artifact'),
        'second-artifact': artifact(second.id, 'second-run', 'second-artifact'),
      },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.references.map((reference) => reference.order)).toEqual([0, 1, 2])
    expect(result.snapshot.references.map((reference) => reference.source)).toEqual([
      { kind: 'asset', assetId: sourceAsset.assetId },
      { kind: 'generation_artifact', runId: 'first-run', artifactId: 'first-artifact' },
      { kind: 'generation_artifact', runId: 'second-run', artifactId: 'second-artifact' },
    ])
  })

  it('compiles an audio node sourceAsset as the first canonical audio reference without locators', () => {
    const directSourceAsset = {
      assetId: 'asset-direct-audio',
      assetUrl: 'hoodmagic-media://asset/asset-direct-audio',
      name: 'Uploaded audio',
      status: 'Active' as const,
      namespace: 'hoodmagic' as const,
    }
    const upstream = {
      id: 'audio-asset-upstream',
      type: 'audio_asset' as const,
      position: { x: 0, y: 0 },
      data: {
        assetId: 'asset-upstream-audio',
        assetUrl: 'asset://asset-upstream-audio',
        publicUrl: 'https://cdn.example/asset-upstream-audio.mp3',
        name: 'Upstream audio',
        status: 'Active' as const,
        namespace: 'hoodmagic' as const,
      },
    }
    const target = {
      ...generationNode('audio', 'target-audio-direct'),
      data: { ...generationNode('audio', 'target-audio-direct').data, sourceAsset: directSourceAsset },
    } as Extract<WorkflowNode, { type: 'audio_generation' }>
    const edge: WorkflowEdge = {
      id: 'edge-upstream-audio',
      sourceNodeId: upstream.id,
      sourceHandle: 'audio',
      targetNodeId: target.id,
      targetHandle: 'referenceAudios',
      order: 0,
    }
    const result = compile(documentWith([upstream, target], [edge]), target.id, {
      staticAssetContentIdentities: {
        [directSourceAsset.assetId]: `sha256:${'a'.repeat(64)}`,
        [upstream.data.assetId]: `sha256:${'b'.repeat(64)}`,
      },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.references).toEqual([
      expect.objectContaining({
        source: { kind: 'asset', assetId: directSourceAsset.assetId },
        origin: 'uploaded_asset',
        mediaKind: 'audio',
        sourcePortId: 'audio',
        targetPortId: 'referenceAudios',
        order: 0,
        bindingId: 'direct:target-audio-direct:asset:asset-direct-audio',
        bindingMode: 'direct',
      }),
      expect.objectContaining({
        source: { kind: 'asset', assetId: upstream.data.assetId },
        mediaKind: 'audio',
        targetPortId: 'referenceAudios',
        order: 1,
        bindingId: 'edge:edge-upstream-audio',
        bindingMode: 'follow_active',
      }),
    ])
    expect(JSON.stringify(result.snapshot.references)).not.toContain('hoodmagic-media://')
    expect(JSON.stringify(result.snapshot.references)).not.toContain('https://cdn.example')
  })

  it.each([
    ['image', 'referenceImages'],
    ['video', 'referenceVideos'],
    ['audio', 'referenceAudios'],
  ] as const)(
    'compiles a Main-authored %s video sourceAsset before edge materials',
    (sourceMediaKind, targetPortId) => {
      const sourceAsset = {
        assetId: `asset-source-${sourceMediaKind}`,
        assetUrl: `hoodmagic-media://asset/asset-source-${sourceMediaKind}`,
        name: `Uploaded ${sourceMediaKind}`,
        status: 'Active' as const,
        namespace: 'hoodmagic' as const,
      }
      const edgeSource = generationNode('image', 'edge-source-image')
      const target = {
        ...generationNode('video', 'target-video'),
        data: {
          ...generationNode('video', 'target-video').data,
          generationMode: 'reference' as const,
          sourceAsset,
        },
      } as Extract<WorkflowNode, { type: 'video_generation' }>
      const edge = edgeTo(edgeSource.id, target.id)
      const result = compile(documentWith([edgeSource, target], [edge]), target.id, {
        staticAssetContentIdentities: { [sourceAsset.assetId]: `sha256:${'d'.repeat(64)}` },
        assetMediaKinds: { [sourceAsset.assetId]: sourceMediaKind },
        selections: { [edgeSource.id]: selection('edge-run', 'edge-artifact', 1) },
        candidates: { [edgeSource.id]: [candidate('edge-run', 'edge-artifact', 1)] },
        artifacts: { 'edge-artifact': artifact(edgeSource.id, 'edge-run', 'edge-artifact') },
      })

      expect(result.ok).toBe(true)
      if (!result.ok) return
      expect(result.snapshot.references).toEqual([
        expect.objectContaining({
          source: { kind: 'asset', assetId: sourceAsset.assetId },
          origin: 'uploaded_asset',
          mediaKind: sourceMediaKind,
          sourcePortId: sourceMediaKind,
          targetPortId,
          order: 0,
        }),
        expect.objectContaining({
          source: { kind: 'generation_artifact', runId: 'edge-run', artifactId: 'edge-artifact' },
          order: 1,
        }),
      ])
    },
  )

  it('compiles saved operation references with Main identities and excludes inactive drafts from configuration', () => {
    const sourceAsset = {
      assetId: 'operation-source',
      assetUrl: 'hoodmagic-media://asset/operation-source',
      name: 'Source',
      status: 'Active' as const,
      namespace: 'hoodmagic' as const,
    }
    const reference = {
      ...sourceAsset,
      assetId: 'operation-image',
      assetUrl: 'hoodmagic-media://asset/operation-image',
      mediaType: 'Image' as const,
    }
    const base = generationNode('video', 'operation-target') as Extract<WorkflowNode, { type: 'video_generation' }>
    const target = {
      ...base,
      data: {
        ...base.data,
        generationMode: 'edit' as const,
        primarySource: { kind: 'asset' as const, assetId: sourceAsset.assetId },
        sourceAsset,
        operationReferenceAssets: [reference],
        videoOperationDrafts: { normal: { ...base.data, prompt: 'inactive private prompt' } },
      },
    }
    const result = compile(documentWith([target]), target.id, {
      staticAssetContentIdentities: {
        [sourceAsset.assetId]: `sha256:${'a'.repeat(64)}`,
        [reference.assetId]: `sha256:${'b'.repeat(64)}`,
      },
      assetMediaKinds: { [sourceAsset.assetId]: 'video', [reference.assetId]: 'image' },
    })
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true })
    if (!result.ok) return
    expect(result.snapshot.references.map((reference) => reference.source)).toEqual([
      { kind: 'asset', assetId: sourceAsset.assetId },
      { kind: 'asset', assetId: reference.assetId },
    ])
    expect(JSON.stringify(result.snapshot)).not.toContain('inactive private prompt')
    expect(JSON.stringify(result.snapshot)).not.toContain('hoodmagic-media://')
    expect(sanitizeGenerationInputSnapshot(result.snapshot)).toBeDefined()
    const auxiliary = result.snapshot.references[1]!
    expect(
      sanitizeGenerationInputSnapshot({
        ...result.snapshot,
        references: [
          result.snapshot.references[0],
          {
            ...auxiliary,
            bindingId: `direct:${target.id}:reference:another-asset`,
          },
        ],
      }),
    ).toBeUndefined()
  })

  it('rejects a video sourceAsset when Main did not verify its media kind', () => {
    const sourceAsset = {
      assetId: 'asset-unknown-media',
      assetUrl: 'hoodmagic-media://asset/asset-unknown-media',
      name: 'Unknown asset',
      status: 'Active' as const,
      namespace: 'hoodmagic' as const,
    }
    const target = {
      ...generationNode('video', 'target-video'),
      data: { ...generationNode('video', 'target-video').data, generationMode: 'reference' as const, sourceAsset },
    } as Extract<WorkflowNode, { type: 'video_generation' }>

    const result = compile(documentWith([target]), target.id, {
      staticAssetContentIdentities: { [sourceAsset.assetId]: `sha256:${'e'.repeat(64)}` },
    })

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'material_media_incompatible' }] })
  })

  it('normalizes an uploaded selection to its asset source while preserving a provider selection as an artifact', () => {
    const uploaded = generationNode('image', 'uploaded-image')
    const generated = generationNode('image', 'generated-image')
    const target = {
      ...generationNode('video', 'target-video'),
      data: { ...generationNode('video', 'target-video').data, generationMode: 'reference' as const },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const uploadedEdge = edgeTo(uploaded.id, target.id)
    const generatedEdge = { ...edgeTo(generated.id, target.id), id: 'edge-generated-target', order: 1 }
    const uploadedHash = 'b'.repeat(64)
    const generatedHash = 'c'.repeat(64)

    const result = compile(documentWith([uploaded, generated, target], [uploadedEdge, generatedEdge]), target.id, {
      selections: {
        [uploaded.id]: selection('uploaded-run', 'uploaded-artifact', 1),
        [generated.id]: selection('generated-run', 'generated-artifact', 2),
      },
      candidates: {
        [uploaded.id]: [candidate('uploaded-run', 'uploaded-artifact', 1)],
        [generated.id]: [candidate('generated-run', 'generated-artifact', 2)],
      },
      artifacts: {
        'uploaded-artifact': {
          ...artifact(uploaded.id, 'uploaded-run', 'uploaded-artifact'),
          origin: 'uploaded_asset',
          assetId: 'adopted-asset',
          contentIdentity: `sha256:${uploadedHash}`,
          contentHash: uploadedHash,
          locatorKind: 'remote_reference',
        },
        'generated-artifact': {
          ...artifact(generated.id, 'generated-run', 'generated-artifact'),
          origin: 'provider_generation',
          contentIdentity: `sha256:${generatedHash}`,
          contentHash: generatedHash,
          locatorKind: 'controlled_local',
        },
      },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.references).toEqual([
      expect.objectContaining({
        source: { kind: 'asset', assetId: 'adopted-asset' },
        origin: 'uploaded_asset',
        contentHash: uploadedHash,
        order: 0,
      }),
      expect.objectContaining({
        source: { kind: 'generation_artifact', runId: 'generated-run', artifactId: 'generated-artifact' },
        origin: 'provider_generation',
        contentHash: generatedHash,
        order: 1,
      }),
    ])
  })

  it.each(['text', 'image', 'audio', 'video'] as const)('compiles an immutable %s generation snapshot', (mediaKind) => {
    const target = generationNode(mediaKind)
    const workflow = documentWith([target])
    const before = structuredClone(workflow)

    const result = compile(workflow, target.id)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot).toMatchObject({
      workflowId: workflow.id,
      workflowRevision: workflow.revision,
      targetNodeId: target.id,
      outputMediaKind: mediaKind,
      prompt: { sourceNodeId: target.id, text: 'Create a clean result' },
    })
    expect(Object.isFrozen(result.snapshot)).toBe(true)
    expect(Object.isFrozen(result.snapshot.model)).toBe(true)
    expect(Object.isFrozen(result.snapshot.references)).toBe(true)
    expect(Object.isFrozen(result.snapshot.configuration)).toBe(true)
    expect(workflow).toEqual(before)
  })

  it('excludes legacy outputs, selections, and stale markers from the immutable configuration snapshot', () => {
    const target = {
      ...generationNode('text'),
      data: {
        ...generationNode('text').data,
        output: 'Legacy output must not enter a paid request snapshot.',
      },
    } as Extract<WorkflowNode, { type: 'text_generation' }>

    const result = compile(documentWith([target]), target.id)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.configuration).not.toHaveProperty('output')
    expect(JSON.stringify(result.snapshot)).not.toContain('Legacy output must not enter')
  })

  it('keeps image-editor source edges out of provider invocation inputs without mutating compiler input', () => {
    const source = generationNode('image', 'image-editor-source')
    const target = {
      ...generationNode('image', 'image-editor-target'),
      data: { ...generationNode('image', 'image-editor-target').data, functionMode: 'image_editor' as const },
    } as Extract<WorkflowNode, { type: 'image_generation' }>
    const edge = edgeTo(source.id, target.id)
    const active = candidate('image-editor-source-run', 'image-editor-source-artifact', 1)
    const inputId = 'a'.repeat(64)
    const maskInputId = 'b'.repeat(64)
    const invocationInputs = [
      {
        kind: 'managed_input' as const,
        role: 'image' as const,
        order: 0,
        inputId,
        contentHash: inputId,
        contentIdentity: `sha256:${inputId}`,
        mimeType: 'image/png' as const,
        width: 128,
        height: 96,
        sizeBytes: 4_096,
      },
      {
        kind: 'managed_input' as const,
        role: 'mask' as const,
        order: 1,
        inputId: maskInputId,
        contentHash: maskInputId,
        contentIdentity: `sha256:${maskInputId}`,
        mimeType: 'image/png' as const,
        width: 128,
        height: 96,
        sizeBytes: 4_096,
      },
    ]

    const result = compile(documentWith([source, target], [edge]), target.id, {
      invocationInputs,
      selections: { [source.id]: selection(active.runId, active.artifactId, 1) },
      candidates: { [source.id]: [active] },
      artifacts: { [active.artifactId]: artifact(source.id, active.runId, active.artifactId) },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.references).toEqual([])
    expect(result.snapshot.invocationInputs).toEqual(invocationInputs)
    expect(result.snapshot.invocationInputs[0]).not.toBe(invocationInputs[0])
    expect(Object.isFrozen(result.snapshot.invocationInputs[0])).toBe(true)
    expect(Object.isFrozen(result.snapshot.invocationInputs[1])).toBe(true)
    expect(Object.isFrozen(invocationInputs[0])).toBe(false)
  })

  it.each([
    ['image at order 1', 1, 1],
    ['mask at order 0', 0, 0],
    ['mask at order 2', 0, 2],
  ] as const)('rejects image-editor invocation ordering with %s', (_label, imageOrder, maskOrder) => {
    const target = {
      ...generationNode('image', 'image-editor-invalid-order'),
      data: {
        ...generationNode('image', 'image-editor-invalid-order').data,
        functionMode: 'image_editor' as const,
      },
    } as Extract<WorkflowNode, { type: 'image_generation' }>
    const imageInputId = 'a'.repeat(64)
    const maskInputId = 'b'.repeat(64)

    const result = compile(documentWith([target]), target.id, {
      invocationInputs: [
        {
          kind: 'managed_input',
          role: 'image',
          order: imageOrder,
          inputId: imageInputId,
          contentHash: imageInputId,
          contentIdentity: `sha256:${imageInputId}`,
          mimeType: 'image/png',
          width: 128,
          height: 96,
          sizeBytes: 4_096,
        },
        {
          kind: 'managed_input',
          role: 'mask',
          order: maskOrder,
          inputId: maskInputId,
          contentHash: maskInputId,
          contentIdentity: `sha256:${maskInputId}`,
          mimeType: 'image/png',
          width: 128,
          height: 96,
          sizeBytes: 4_096,
        },
      ],
    })

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [
        expect.objectContaining({
          code: 'invalid_graph',
          message: 'Image editor mode requires exactly one image input at order 0 and one mask input at order 1.',
        }),
      ],
    })
  })

  it('resolves a follow-active artifact binding', () => {
    const source = generationNode('image', 'source-image')
    const target = {
      ...generationNode('video', 'target-video'),
      data: { ...generationNode('video').data, generationMode: 'reference' as const },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const edge = edgeTo(source.id, target.id)
    const active = candidate('run-active', 'artifact-active', 2)

    const result = compile(documentWith([source, target], [edge]), target.id, {
      selections: { [source.id]: selection(active.runId, active.artifactId, 2) },
      candidates: { [source.id]: [active] },
      artifacts: { [active.artifactId]: artifact(source.id, active.runId, active.artifactId) },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.references[0]).toMatchObject({
      artifactId: active.artifactId,
      runId: active.runId,
      sourceNodeId: source.id,
      mediaKind: 'image',
    })
    expect(result.snapshot.references[0]).not.toHaveProperty('resolvedUrl')
    expect(JSON.stringify(result.snapshot)).not.toContain('cdn.example')
  })

  it('keeps a pinned edge on its artifact when the active selection is newer', () => {
    const source = generationNode('image', 'source-image')
    const target = {
      ...generationNode('video', 'target-video'),
      data: { ...generationNode('video').data, generationMode: 'reference' as const },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const old = candidate('run-old', 'artifact-old', 1)
    const active = candidate('run-active', 'artifact-active', 2)
    const edge = edgeTo(source.id, target.id, {
      mode: 'pinned',
      sourceNodeId: source.id,
      runId: old.runId,
      artifactId: old.artifactId,
    })

    const result = compile(documentWith([source, target], [edge]), target.id, {
      selections: { [source.id]: selection(active.runId, active.artifactId, 2) },
      candidates: { [source.id]: [old, active] },
      artifacts: {
        [old.artifactId]: artifact(source.id, old.runId, old.artifactId),
        [active.artifactId]: artifact(source.id, active.runId, active.artifactId),
      },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.references[0]?.artifactId).toBe(old.artifactId)
  })

  it('rejects a pinned artifact whose content identity is stale', () => {
    const source = generationNode('image', 'source-image')
    const target = {
      ...generationNode('video', 'target-video'),
      data: { ...generationNode('video').data, generationMode: 'reference' as const },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const output = candidate('run-old', 'artifact-old', 1)
    const edge = edgeTo(source.id, target.id, {
      mode: 'pinned',
      sourceNodeId: source.id,
      runId: output.runId,
      artifactId: output.artifactId,
      contentIdentity: 'sha256:expected-content',
    })
    const result = compile(documentWith([source, target], [edge]), target.id, {
      candidates: { [source.id]: [output] },
      artifacts: {
        [output.artifactId]: artifact(source.id, output.runId, output.artifactId),
      },
    })
    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'stale_artifact' }] })
  })

  it('combines an upstream prompt reference with the text target latest saved instructions', () => {
    const source: Extract<WorkflowNode, { type: 'prompt' }> = {
      id: 'source-prompt', type: 'prompt', position: { x: 0, y: 0 },
      data: { label: 'Reference', text: 'UPSTREAM-CODE: fir-826' },
    }
    const target = generationNode('text', 'target-text', 'Old compatibility prompt') as Extract<WorkflowNode, { type: 'text_generation' }>
    target.data.generationPrompt = 'LATEST-DRAFT: birch-214 explain the reference'
    const edge: WorkflowEdge = {
      id: 'text-reference', sourceNodeId: source.id, sourceHandle: 'text',
      targetNodeId: target.id, targetHandle: 'prompt', order: 0,
      binding: { mode: 'follow_active', sourceNodeId: source.id },
    }
    const document = documentWith([source, target], [edge]), result = compile(document, target.id)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.prompt).toMatchObject({
      sourceNodeId: source.id,
      text: 'Reference text:\nUPSTREAM-CODE: fir-826\n\nInstructions:\nLATEST-DRAFT: birch-214 explain the reference',
      textContext: { sourceContentIdentity: `prompt:${document.revision}:${source.id}`, sourceText: source.data.text, instructions: target.data.generationPrompt },
    })
    expect(result.snapshot.prompt.contentIdentity).toContain('text-context:prompt:' + document.revision + ':' + source.id)
    expect(result.snapshot.prompt.text).not.toContain('Old compatibility prompt')
    expect(sanitizeGenerationInputSnapshot(result.snapshot)?.prompt).toEqual(result.snapshot.prompt)
    target.data.generationPrompt = 'Newer instructions after the submitted snapshot'
    const next = compile(documentWith([source, target], [edge]), target.id)
    expect(next.ok).toBe(true)
    if (!next.ok) return
    expect(next.snapshot.prompt.contentIdentity).not.toBe(result.snapshot.prompt.contentIdentity)
    expect(result.snapshot.prompt.text).not.toContain(target.data.generationPrompt)
  })

  it('keeps generated reference identity and source version while combining text target instructions', () => {
    const source = generationNode('text', 'source-text')
    const target = generationNode('text', 'target-text', 'Summarize using the selected source')
    const active = candidate('run-text', 'artifact-text', 1)
    const edge: WorkflowEdge = {
      id: 'generated-reference', sourceNodeId: source.id, sourceHandle: 'text',
      targetNodeId: target.id, targetHandle: 'prompt', order: 0,
      binding: { mode: 'pinned', sourceNodeId: source.id, runId: active.runId, artifactId: active.artifactId, contentIdentity: 'sha256:source-text' },
    }
    const options = {
      candidates: { [source.id]: [active] },
      artifacts: { [active.artifactId]: { ...artifact(source.id, active.runId, active.artifactId, 'text'), contentIdentity: 'sha256:source-text', text: 'Selected upstream facts' } },
    }
    const first = documentWith([source, target], [edge]), result = compile(first, target.id, options)
    const afterUnrelatedRevision = compile({ ...first, revision: first.revision + 1 }, target.id, options)
    expect(result.ok).toBe(true); expect(afterUnrelatedRevision.ok).toBe(true)
    if (!result.ok || !afterUnrelatedRevision.ok) return
    expect(result.snapshot.prompt).toMatchObject({
      sourceNodeId: source.id, artifactId: active.artifactId, runId: active.runId,
      text: 'Reference text:\nSelected upstream facts\n\nInstructions:\nSummarize using the selected source',
      textContext: { sourceContentIdentity: 'sha256:source-text', sourceText: 'Selected upstream facts', instructions: 'Summarize using the selected source' },
    })
    expect(result.snapshot.prompt.contentIdentity).toContain('text-context:sha256:source-text:')
    expect(afterUnrelatedRevision.snapshot.prompt).toEqual(result.snapshot.prompt)
    expect(sanitizeGenerationInputSnapshot(result.snapshot)?.prompt).toEqual(result.snapshot.prompt)
    expect(Object.isFrozen(result.snapshot.prompt.textContext)).toBe(true)
    options.artifacts[active.artifactId]!.text = 'Changed after acceptance'
    if (target.type === 'text_generation') target.data.generationPrompt = 'Newer target instruction'
    expect(result.snapshot.prompt.textContext?.sourceText).toBe('Selected upstream facts')
    expect(result.snapshot.prompt.textContext?.instructions).toBe('Summarize using the selected source')
  })

  it('retains the upstream-only prompt when a text target has no local instructions', () => {
    const source: Extract<WorkflowNode, { type: 'prompt' }> = {
      id: 'source-prompt', type: 'prompt', position: { x: 0, y: 0 }, data: { label: 'Reference', text: 'Source instruction' },
    }
    const target = generationNode('text', 'empty-text', '')
    const edge: WorkflowEdge = { id: 'reference', sourceNodeId: source.id, sourceHandle: 'text', targetNodeId: target.id, targetHandle: 'prompt', order: 0 }
    const result = compile(documentWith([source, target], [edge]), target.id)
    expect(result.ok).toBe(true)
    if (result.ok) expect(result.snapshot.prompt.text).toBe('Source instruction')
  })

  it('resolves generated text through its selected GenerationArtifact', () => {
    const source = {
      ...generationNode('text', 'source-text'),
      data: {
        ...generationNode('text', 'source-text').data,
        documentText: 'A stale editable document must not win',
      },
    } as Extract<WorkflowNode, { type: 'text_generation' }>
    const target = generationNode('video', 'target-video', 'inline fallback')
    const edge: WorkflowEdge = {
      id: 'edge-generated-prompt',
      sourceNodeId: source.id,
      sourceHandle: 'text',
      targetNodeId: target.id,
      targetHandle: 'prompt',
      order: 0,
      binding: {
        mode: 'pinned',
        sourceNodeId: source.id,
        runId: 'text-run',
        artifactId: 'text-artifact',
        contentIdentity: 'hash-text-artifact',
      },
    }

    const result = compile(documentWith([source, target], [edge]), target.id, {
      candidates: { [source.id]: [candidate('text-run', 'text-artifact', 1)] },
      artifacts: {
        'text-artifact': {
          sourceNodeId: source.id,
          runId: 'text-run',
          artifactId: 'text-artifact',
          mediaKind: 'text',
          origin: 'provider_generation',
          role: 'primary',
          availability: 'available',
          contentIdentity: 'hash-text-artifact',
          contentHash: 'a'.repeat(64),
          locatorKind: 'inline_text',
          text: 'Use the selected generated narration',
        },
      },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.prompt).toEqual({
      sourceNodeId: source.id,
      contentIdentity: 'hash-text-artifact',
      text: 'Use the selected generated narration',
      artifactId: 'text-artifact',
      runId: 'text-run',
    })
  })

  it('keeps a generated-text Artifact prompt snapshot stable across unrelated workflow revisions', () => {
    const source = {
      ...generationNode('text', 'source-text'),
      data: {
        ...generationNode('text', 'source-text').data,
        documentText: 'Editable document text',
      },
    } as Extract<WorkflowNode, { type: 'text_generation' }>
    const target = generationNode('image', 'target-image')
    const edge: WorkflowEdge = {
      id: 'edge-generated-prompt',
      sourceNodeId: source.id,
      sourceHandle: 'text',
      targetNodeId: target.id,
      targetHandle: 'prompt',
      order: 0,
    }
    const first = documentWith([source, target], [edge])
    const second = { ...first, revision: first.revision + 1 }

    const candidates = { [source.id]: [candidate('text-run', 'text-artifact', 1)] }
    const artifacts = {
      'text-artifact': {
        sourceNodeId: source.id,
        runId: 'text-run',
        artifactId: 'text-artifact',
        mediaKind: 'text' as const,
        origin: 'provider_generation' as const,
        role: 'primary',
        availability: 'available' as const,
        contentIdentity: 'sha256:text-stable',
        contentHash: 'a'.repeat(64),
        locatorKind: 'inline_text' as const,
        text: 'Stable generated output',
      },
    }
    const firstResult = compile(first, target.id, {
      candidates,
      artifacts,
      selections: { [source.id]: selection('text-run', 'text-artifact', 1) },
    })
    const secondResult = compile(second, target.id, {
      candidates,
      artifacts,
      selections: { [source.id]: selection('text-run', 'text-artifact', 1) },
    })

    expect(firstResult.ok).toBe(true)
    expect(secondResult.ok).toBe(true)
    if (!firstResult.ok || !secondResult.ok) return
    expect(secondResult.snapshot.prompt).toEqual(firstResult.snapshot.prompt)
  })

  it('uses selected text Artifact even when documentText differs', () => {
    const source = { ...generationNode('text', 'source-text'), data: { ...generationNode('text', 'source-text').data, documentText: 'Different saved body' } } as Extract<WorkflowNode, { type: 'text_generation' }>
    const target = generationNode('audio', 'target-audio')
    const edge: WorkflowEdge = {
      id: 'edge-generated-prompt',
      sourceNodeId: source.id,
      sourceHandle: 'text',
      targetNodeId: target.id,
      targetHandle: 'prompt',
      order: 0,
      binding: { mode: 'follow_active', sourceNodeId: source.id },
    }
    const active = candidate('run-text', 'artifact-text', 1)
    const textArtifact: CanvasGenerationArtifact = {
      sourceNodeId: source.id,
      runId: active.runId,
      artifactId: active.artifactId,
      mediaKind: 'text',
      origin: 'provider_generation',
      role: 'primary',
      availability: 'available',
      contentIdentity: 'hash-artifact-text',
      contentHash: 'a'.repeat(64),
      locatorKind: 'inline_text',
      text: 'Selected artifact text',
    }

    const result = compile(documentWith([source, target], [edge]), target.id, {
      selections: { [source.id]: selection(active.runId, active.artifactId, 1) },
      candidates: { [source.id]: [active] },
      artifacts: { [active.artifactId]: textArtifact },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.prompt.text).toBe('Selected artifact text')
  })

  it('compiles editable documentText on an unselected follow-active text output', () => {
    const source = {
      ...generationNode('text', 'source-text'),
      data: { ...generationNode('text', 'source-text').data, documentText: 'Use this editable body', generationPrompt: 'Not document text' },
    } as Extract<WorkflowNode, { type: 'text_generation' }>
    const target = generationNode('image', 'target-image')
    const edge: WorkflowEdge = {
      id: 'edge-missing-text-selection',
      sourceNodeId: source.id,
      sourceHandle: 'text',
      targetNodeId: target.id,
      targetHandle: 'prompt',
      order: 0,
      binding: { mode: 'follow_active', sourceNodeId: source.id },
    }

    const result = compile(documentWith([source, target], [edge]), target.id)

    expect(result).toMatchObject({ ok: true, snapshot: { prompt: { text: 'Use this editable body' } } })
    const withoutBody = { ...source, data: { ...source.data, documentText: ' ' } }
    expect(compile(documentWith([withoutBody, target], [edge]), target.id)).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'upstream_selection_missing', edgeId: edge.id }],
    })
    const pinned: WorkflowEdge = { ...edge, binding: { mode: 'pinned', sourceNodeId: source.id, runId: 'unknown-run', artifactId: 'unknown-artifact' } }
    expect(compile(documentWith([source, target], [pinned]), target.id).ok).toBe(false)
    expect(compile(documentWith([source, target], [edge]), target.id, {
      selections: { [source.id]: selection('unknown-run', 'unknown-artifact', 1) },
    }).ok).toBe(false)
  })

  it('keeps legacy Prompt nodes readable as downstream prompt sources', () => {
    const source: Extract<WorkflowNode, { type: 'prompt' }> = {
      id: 'legacy-prompt',
      type: 'prompt',
      position: { x: 0, y: 0 },
      data: { label: 'Prompt', text: 'Legacy prompt stays compatible' },
    }
    const target = generationNode('audio', 'target-audio')
    const edge: WorkflowEdge = {
      id: 'edge-legacy-prompt',
      sourceNodeId: source.id,
      sourceHandle: 'text',
      targetNodeId: target.id,
      targetHandle: 'prompt',
      order: 0,
    }

    const result = compile(documentWith([source, target], [edge]), target.id)

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.prompt.text).toBe('Legacy prompt stays compatible')
  })

  it('binds an active image asset through its durable Main material identity', () => {
    const source: Extract<WorkflowNode, { type: 'image_asset' }> = {
      id: 'asset-image',
      type: 'image_asset',
      position: { x: 0, y: 0 },
      data: {
        assetId: 'asset-1',
        assetUrl: 'sha256:asset-1',
        publicUrl: 'https://cdn.example/asset-1.png',
        name: 'Reference',
        status: 'Active',
        namespace: 'hoodmagic',
      },
    }
    const target = generationNode('image', 'target-image')
    const result = compile(documentWith([source, target], [edgeTo(source.id, target.id)]), target.id, {
      staticAssetContentIdentities: { 'asset-1': `sha256:${'a'.repeat(64)}` },
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.snapshot.invocationInputs).toEqual([])
    expect(result.snapshot.references[0]).toMatchObject({
      source: { kind: 'asset', assetId: 'asset-1' },
      origin: 'legacy_static_asset',
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      contentHash: 'a'.repeat(64),
    })
  })

  it('requires Main identity for a local locator and never copies that locator to the snapshot', () => {
    const source: Extract<WorkflowNode, { type: 'video_asset' }> = {
      id: 'asset-video',
      type: 'video_asset',
      position: { x: 0, y: 0 },
      data: {
        assetId: 'asset-video-1',
        assetUrl: 'hoodmagic-asset://asset-video-1',
        name: 'Reference',
        status: 'Active',
        namespace: 'hoodmagic',
      },
    }
    const target = {
      ...generationNode('video', 'target-video'),
      data: { ...generationNode('video').data, generationMode: 'reference' as const },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const edge: WorkflowEdge = {
      id: 'edge-video-asset',
      sourceNodeId: source.id,
      sourceHandle: 'video',
      targetNodeId: target.id,
      targetHandle: 'referenceVideos',
      order: 0,
    }

    const result = compile(documentWith([source, target], [edge]), target.id)

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'material_hash_missing' }] })
    const verified = compile(documentWith([source, target], [edge]), target.id, {
      staticAssetContentIdentities: { 'asset-video-1': `sha256:${'b'.repeat(64)}` },
    })
    expect(verified.ok).toBe(true)
    expect(JSON.stringify(verified)).not.toContain('hoodmagic-asset://')
  })

  it('reports a cycle using a locatable graph diagnostic', () => {
    const left = generationNode('text', 'text-left')
    const right = generationNode('text', 'text-right')
    const promptEdge = (sourceNodeId: string, targetNodeId: string): WorkflowEdge => ({
      id: `edge-${sourceNodeId}-${targetNodeId}`,
      sourceNodeId,
      sourceHandle: 'text',
      targetNodeId,
      targetHandle: 'prompt',
      order: 0,
      binding: { mode: 'follow_active', sourceNodeId },
    })
    const result = compile(
      documentWith([left, right], [promptEdge(left.id, right.id), promptEdge(right.id, left.id)]),
      left.id,
    )

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.diagnostics.some((issue) => issue.code === 'cycle')).toBe(true)
  })

  it('reports a missing prompt input', () => {
    const target = generationNode('audio', 'target-audio', '  ')
    const result = compile(documentWith([target]), target.id)

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'missing_input', nodeId: target.id, portId: 'prompt' }],
    })
  })

  it('reports artifact media that differs from the connected source port', () => {
    const source = generationNode('image', 'source-image')
    const target = {
      ...generationNode('video', 'target-video'),
      data: { ...generationNode('video').data, generationMode: 'reference' as const },
    } as Extract<WorkflowNode, { type: 'video_generation' }>
    const edge = edgeTo(source.id, target.id)
    const active = candidate('run-1', 'artifact-1', 1)
    const result = compile(documentWith([source, target], [edge]), target.id, {
      selections: { [source.id]: selection(active.runId, active.artifactId, 1) },
      candidates: { [source.id]: [active] },
      artifacts: {
        [active.artifactId]: artifact(source.id, active.runId, active.artifactId, 'video'),
      },
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.diagnostics.some((issue) => issue.code === 'incompatible_media')).toBe(true)
  })

  it('rejects reference media excluded by the catalog capability', () => {
    const source: Extract<WorkflowNode, { type: 'image_asset' }> = {
      id: 'asset-image',
      type: 'image_asset',
      position: { x: 0, y: 0 },
      data: {
        assetId: 'asset-1',
        assetUrl: 'sha256:asset-1',
        publicUrl: 'https://cdn.example/asset-1.png',
        name: 'Reference',
        status: 'Active',
        namespace: 'hoodmagic',
      },
    }
    const target = generationNode('image', 'target-image')
    const result = compile(documentWith([source, target], [edgeTo(source.id, target.id)]), target.id, {
      staticAssetContentIdentities: { 'asset-1': `sha256:${'a'.repeat(64)}` },
      catalog: (node) => ({
        providerId: 'provider',
        modelId: 'model',
        outputMediaKind: node.type.replace('_generation', '') as CanvasMediaKind,
        acceptedInputMediaKinds: [],
      }),
    })

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.diagnostics.some((issue) => issue.code === 'incompatible_media')).toBe(true)
  })

  it('reports a selected candidate whose artifact record is missing', () => {
    const source = generationNode('image', 'source-image')
    const target = generationNode('image', 'target-image')
    const edge = edgeTo(source.id, target.id)
    const active = candidate('run-1', 'artifact-missing', 1)
    const result = compile(documentWith([source, target], [edge]), target.id, {
      selections: { [source.id]: selection(active.runId, active.artifactId, 1) },
      candidates: { [source.id]: [active] },
    })

    expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'missing_artifact' }] })
  })

  it('reports an unconfigured catalog model', () => {
    const target = generationNode('text')
    const result = compile(documentWith([target]), target.id, { catalog: () => undefined })

    expect(result).toMatchObject({
      ok: false,
      diagnostics: [{ code: 'model_unconfigured', nodeId: target.id, portId: 'model' }],
    })
  })

  it('puts nodeId, portId, and path on every diagnostic', () => {
    const target = generationNode('image', 'target-image', '')
    const result = compile(documentWith([target]), target.id)

    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.diagnostics.length).toBeGreaterThan(0)
    for (const issue of result.diagnostics) {
      expect(issue.nodeId).not.toBe('')
      expect(issue.portId).not.toBe('')
      expect(issue.path).not.toBe('')
    }
  })
})

describe('fixed V2 result card input bindings', () => {
  it.each(['image', 'audio'] as const)(
    'resolves %s through its exact owner and never follows owner selection',
    (mediaKind) => {
      const owner = generationNode(mediaKind, 'result-owner')
      const target = generationNode(mediaKind === 'audio' ? 'audio' : 'video', 'fixed-target')
      const resultNode: WorkflowNode = {
        id: 'fixed-result',
        type: mediaKind === 'image' ? 'image_result' : 'audio_result',
        position: { x: 0, y: 0 },
        data: {
          name: 'Pinned output',
          binding: { mode: 'pinned', sourceNodeId: owner.id, runId: 'old-run', artifactId: 'old-artifact' },
        },
      }
      const edge: WorkflowEdge = {
        ...edgeTo(resultNode.id, target.id),
        sourceHandle: mediaKind,
        targetHandle: mediaKind === 'image' ? 'referenceImages' : 'referenceAudios',
      }
      const document = documentWith([owner, resultNode, target], [edge])
      const state = {
        selections: { [owner.id]: selection('new-run', 'new-artifact', 2) },
        candidates: {
          [resultNode.id]: [candidate('old-run', 'old-artifact', 1), candidate('new-run', 'new-artifact', 2)],
        },
        artifacts: {
          'old-artifact': artifact(owner.id, 'old-run', 'old-artifact', mediaKind),
          'new-artifact': artifact(owner.id, 'new-run', 'new-artifact', mediaKind),
        },
      }
      const compiled = compile(document, target.id, state)
      expect(compiled.ok).toBe(true)
      if (!compiled.ok) return
      expect(compiled.snapshot.references).toHaveLength(1)
      expect(compiled.snapshot.references[0]).toMatchObject({
        sourceNodeId: owner.id,
        runId: 'old-run',
        artifactId: 'old-artifact',
        bindingMode: 'pinned',
        edgeId: edge.id,
      })
      const missing = compile(document, target.id, {
        ...state,
        artifacts: { 'new-artifact': state.artifacts['new-artifact'] },
      })
      expect(missing).toMatchObject({
        ok: false,
        diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'missing_artifact', edgeId: edge.id })]),
      })
      const wrongOwner = compile(document, target.id, {
        ...state,
        artifacts: {
          ...state.artifacts,
          'old-artifact': artifact('other-owner', 'old-run', 'old-artifact', mediaKind),
        },
      })
      expect(wrongOwner.ok).toBe(false)
    },
  )
})

describe('Main-owned image optional prompt capabilities', () => {
  const serviceDocument = (prompt = '') => {
    const target = generationNode('image', 'optional-image', prompt)
    if (target.type !== 'image_generation') throw new Error('image fixture')
    target.data.sourceAsset = { assetId: 'source-image', assetUrl: 'hoodmagic-media://asset/source-image', name: 'Source', status: 'Active', namespace: 'hoodmagic' }
    return { target, workflow: documentWith([target]) }
  }
  const sourceFacts = { staticAssetContentIdentities: { 'source-image': `sha256:${'a'.repeat(64)}` } }
  it.each(['optional', 'none'] as const)('accepts empty %s prompts only with one verified source', policy => {
    const { target, workflow } = serviceDocument()
    const capability: CanvasCatalogCapabilityAdapter = node => ({ ...catalog(node)!, imagePromptRequirement: policy, executionConfiguration: { adapterId: policy === 'none' ? 'kling.subject-completion' : 'kling.image-expand', upstreamModel: policy === 'none' ? 'subject-completion' : 'image-expand' } })
    const result = compile(workflow, target.id, { ...sourceFacts, catalog: capability })
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
    expect(result.snapshot.prompt.text).toBe('')
    expect(result.snapshot.references).toHaveLength(1)
    expect(sanitizeGenerationInputSnapshot(result.snapshot)?.prompt.text).toBe('')
    expect(compile(workflow, target.id, sourceFacts).ok).toBe(false)
    delete target.data.sourceAsset
    expect(compile(workflow, target.id, { ...sourceFacts, catalog: capability }).ok).toBe(false)
  })
  it('requires both the exact catalog layer capability and a layer operation option', () => {
    const { target, workflow } = serviceDocument()
    const capability: CanvasCatalogCapabilityAdapter = node => ({ ...catalog(node)!, imageLayerDecomposition: true })
    expect(compile(workflow, target.id, { ...sourceFacts, catalog: capability }).ok).toBe(false)
    target.data.advancedOptions = { layerDecomposition: true }
    expect(compile(workflow, target.id, { ...sourceFacts, catalog: capability }).ok).toBe(true)
    expect(compile(workflow, target.id, sourceFacts).ok).toBe(false)
  })
  it('does not discard text sent to a promptless service', () => {
    const { target, workflow } = serviceDocument('must not be silently ignored')
    const result = compile(workflow, target.id, { ...sourceFacts, catalog: node => ({ ...catalog(node)!, imagePromptRequirement: 'none' }) })
    expect(result.ok).toBe(false)
  })
})
