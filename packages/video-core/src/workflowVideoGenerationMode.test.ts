import { describe, expect, it } from 'vitest'
import type { VideoGenerationMode, VideoGenerationRequest } from './shared/types/videoGeneration'
import type {
  ResolvedWorkflowTransportReference,
  WorkflowDocument,
  WorkflowInputSnapshot,
  WorkflowVideoGenerationNode,
  WorkflowVideoNodeRun,
} from './shared/types/workflow'
import {
  buildWorkflowVideoRequestWithGeneratedImages,
  compileWorkflowVideoRequest,
  getWorkflowInputFingerprint,
  sanitizeWorkflowDocument,
  sanitizeWorkflowNodeRun,
  validateWorkflowDocument,
  type WorkflowVideoGenerationModeError,
} from './workflow'

const now = '2026-07-25T00:00:00.000Z'

const buildWorkflow = (
  generationMode: VideoGenerationMode | undefined,
  media: readonly ('image' | 'video' | 'audio')[],
): WorkflowDocument => {
  const videoNode: WorkflowVideoGenerationNode = {
    id: 'video-1',
    type: 'video_generation',
    position: { x: 400, y: 80 },
    data: {
      label: 'Video',
      labelMode: 'default',
      prompt: 'Animate the scene.',
      provider: 'hoodmagic',
      model: 'doubao-seedance-2-0-260128',
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
      ...(generationMode ? { generationMode } : {}),
    },
  }
  const counts = { image: 0, video: 0, audio: 0 }
  const nodes: WorkflowDocument['nodes'] = [videoNode]
  const edges: WorkflowDocument['edges'] = []
  for (const kind of media) {
    const order = counts[kind]++
    const nodeId = `${kind}-${order}`
    const sourceHandle = kind
    const targetHandle = kind === 'image' ? 'referenceImages' : kind === 'video' ? 'referenceVideos' : 'referenceAudios'
    nodes.push({
      id: nodeId,
      type: `${kind}_asset` as 'image_asset' | 'video_asset' | 'audio_asset',
      position: { x: 20, y: 80 + nodes.length * 100 },
      data: {
        assetId: `asset-${nodeId}`,
        assetUrl: `asset://${nodeId}`,
        name: nodeId,
        status: 'Active',
        namespace: 'hoodmagic',
      },
    })
    edges.push({
      id: `edge-${nodeId}`,
      sourceNodeId: nodeId,
      sourceHandle,
      targetNodeId: videoNode.id,
      targetHandle,
      order,
      binding: { mode: 'follow_active', sourceNodeId: nodeId },
    })
  }
  return {
    id: 'workflow-mode-test',
    projectId: 'project-mode-test',
    name: 'Mode test',
    version: 1,
    revision: 0,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes,
    edges,
    createdAt: now,
    updatedAt: now,
  }
}

const compile = (mode: VideoGenerationMode | undefined, media: readonly ('image' | 'video' | 'audio')[]) =>
  compileWorkflowVideoRequest(buildWorkflow(mode, media), 'video-1', { conversationId: 'mode-test' })

describe('workflow video generation modes', () => {
  it('preserves explicit reverse-order roles and accepts one asset in distinct frame slots', () => {
    const workflow = buildWorkflow('first_last_frame', ['image', 'image'])
    workflow.edges[0]!.inputRole = 'last_frame'
    workflow.edges[1]!.inputRole = 'first_frame'
    const first = compileWorkflowVideoRequest(workflow, 'video-1', { conversationId: 'frame-role' })
    expect(first.request.content.filter((item) => item.type === 'image_url').map((item) => item.role)).toEqual([
      'last_frame',
      'first_frame',
    ])
    const sourceA = workflow.nodes.find((node) => node.id === 'image-0')!
    const sourceB = workflow.nodes.find((node) => node.id === 'image-1')!
    if (sourceA.type !== 'image_asset' || sourceB.type !== 'image_asset') throw Error('fixture')
    sourceB.data = { ...sourceA.data }
    expect(validateWorkflowDocument(workflow).ok).toBe(true)
    expect(
      compileWorkflowVideoRequest(workflow, 'video-1', { conversationId: 'frame-role' }).request.content.filter(
        (item) => item.type === 'image_url',
      ),
    ).toHaveLength(2)
    const swapped = structuredClone(first.snapshot)
    swapped.references = swapped.references.map((reference) =>
      reference.mediaType === 'Image'
        ? { ...reference, role: reference.role === 'first_frame' ? 'last_frame' : 'first_frame' }
        : reference,
    )
    expect(getWorkflowInputFingerprint(swapped)).not.toBe(getWorkflowInputFingerprint(first.snapshot))
  })
  it('keeps legacy nodes compatible while persisting explicit modes', () => {
    const legacy = buildWorkflow(undefined, ['image'])
    expect(sanitizeWorkflowDocument(legacy)).toEqual(legacy)
    expect(compile(undefined, ['image']).request.mode).toBe('reference')
    expect(compile(undefined, []).request.mode).toBe('text_only')

    const explicit = buildWorkflow('first_frame', ['image'])
    expect(sanitizeWorkflowDocument(explicit)).toEqual(explicit)
    const invalid = structuredClone(explicit) as unknown as {
      nodes: Array<{ type: string; data: Record<string, unknown> }>
    }
    invalid.nodes[0]!.data.generationMode = 'unknown_mode'
    expect(sanitizeWorkflowDocument(invalid)).toBeUndefined()
  })

  it('maps one ordered image to the first-frame API role', () => {
    const compiled = compile('first_frame', ['image'])
    expect(compiled.request.mode).toBe('first_frame')
    expect(compiled.request.content).toEqual([
      { type: 'text', text: 'Animate the scene.' },
      expect.objectContaining({ type: 'image_url', role: 'first_frame' }),
    ])
    expect(compiled.snapshot.generationMode).toBe('first_frame')
    expect(compiled.snapshot.references.map((reference) => reference.role)).toEqual(['first_frame'])
  })

  it('maps two ordered images to first-frame and last-frame roles', () => {
    const compiled = compile('first_last_frame', ['image', 'image'])
    expect(compiled.request.mode).toBe('first_last_frame')
    expect(compiled.request.content.slice(1).map((item) => ('role' in item ? item.role : undefined))).toEqual([
      'first_frame',
      'last_frame',
    ])
    expect(compiled.snapshot.references.map((reference) => reference.role)).toEqual(['first_frame', 'last_frame'])
  })

  it('keeps universal references in reference roles', () => {
    const compiled = compile('reference', ['image', 'video', 'audio'])
    expect(compiled.request.mode).toBe('reference')
    expect(compiled.request.content.slice(1).map((item) => ('role' in item ? item.role : undefined))).toEqual([
      'reference_image',
      'reference_video',
      'reference_audio',
    ])
  })

  it.each([
    ['text_only', ['image'], 'text_only_has_media'],
    ['first_frame', [], 'invalid_first_frame_mode'],
    ['first_frame', ['image', 'image'], 'invalid_first_frame_mode'],
    ['first_frame', ['video'], 'invalid_first_frame_mode'],
    ['first_last_frame', ['image'], 'invalid_first_last_frame_mode'],
    ['first_last_frame', ['image', 'image', 'video'], 'invalid_first_last_frame_mode'],
    ['reference', [], 'reference_media_required'],
  ] as const)('rejects invalid %s media structure', (mode, media, code) => {
    expect(() => compile(mode, media)).toThrowError(
      expect.objectContaining<Partial<WorkflowVideoGenerationModeError>>({ code }),
    )
  })

  it('rejects incompatible connections before compilation', () => {
    const textOnly = validateWorkflowDocument(buildWorkflow('text_only', ['image']))
    const frameWithVideo = validateWorkflowDocument(buildWorkflow('first_last_frame', ['image', 'image', 'video']))
    expect(textOnly.ok ? [] : textOnly.issues.map((issue) => issue.code)).toContain('text_only_has_media')
    expect(frameWithVideo.ok ? [] : frameWithVideo.issues.map((issue) => issue.code)).toContain(
      'invalid_first_last_frame_mode',
    )
  })

  it('preserves generated image frame roles during transport resolution', () => {
    const hashA = 'a'.repeat(64)
    const hashB = 'b'.repeat(64)
    const snapshot: WorkflowInputSnapshot = {
      promptNodeId: 'video-1',
      prompt: 'Animate the scene.',
      references: [
        {
          nodeId: 'image-a',
          source: {
            kind: 'image_node_run',
            workflowId: 'workflow-mode-test',
            runId: 'run-a',
            outputId: 'output-a',
            artifactId: 'artifact-a',
          },
          contentHash: hashA,
          order: 0,
          mediaType: 'Image',
          role: 'first_frame',
        },
        {
          nodeId: 'image-b',
          source: {
            kind: 'image_node_run',
            workflowId: 'workflow-mode-test',
            runId: 'run-b',
            outputId: 'output-b',
            artifactId: 'artifact-b',
          },
          contentHash: hashB,
          order: 1,
          mediaType: 'Image',
          role: 'last_frame',
        },
      ],
      provider: 'hoodmagic',
      providerProfileFingerprint: '',
      model: 'doubao-seedance-2-0-260128',
      generationMode: 'first_last_frame',
      resolution: '720p',
      ratio: '16:9',
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
    }
    const skeleton: VideoGenerationRequest = {
      provider: 'hoodmagic',
      model: snapshot.model,
      prompt: snapshot.prompt,
      mode: 'first_last_frame',
      content: [{ type: 'text', text: snapshot.prompt }],
      resolution: snapshot.resolution,
      ratio: snapshot.ratio,
      duration: snapshot.duration,
      generateAudio: false,
    }
    const transports: ResolvedWorkflowTransportReference[] = [
      {
        source: {
          kind: 'image_node_run',
          workflowId: 'workflow-mode-test',
          runId: 'run-a',
          outputId: 'output-a',
          artifactId: 'artifact-a',
        },
        contentHash: hashA,
        resolvedUrl: 'https://example.com/frame-0.png',
      },
      {
        source: {
          kind: 'image_node_run',
          workflowId: 'workflow-mode-test',
          runId: 'run-b',
          outputId: 'output-b',
          artifactId: 'artifact-b',
        },
        contentHash: hashB,
        resolvedUrl: 'https://example.com/frame-1.png',
      },
    ]

    const preparingRun: WorkflowVideoNodeRun = {
      id: 'run-generated',
      commandId: 'command-generated',
      workflowId: 'workflow-mode-test',
      nodeId: 'video-1',
      status: 'preparing',
      inputSnapshot: snapshot,
      inputFingerprint: getWorkflowInputFingerprint(snapshot),
      request: skeleton,
      createdAt: now,
      updatedAt: now,
    }
    expect(sanitizeWorkflowNodeRun(preparingRun)).toEqual(preparingRun)

    const request = buildWorkflowVideoRequestWithGeneratedImages(skeleton, snapshot, transports)
    expect(request.mode).toBe('first_last_frame')
    expect(request.content.slice(1).map((item) => ('role' in item ? item.role : undefined))).toEqual([
      'first_frame',
      'last_frame',
    ])
  })

  it('rejects persisted runs whose snapshot or request roles contradict the mode', () => {
    const compiled = compile('first_frame', ['image'])
    const run: WorkflowVideoNodeRun = {
      id: 'run-1',
      commandId: 'command-1',
      workflowId: 'workflow-mode-test',
      nodeId: 'video-1',
      status: 'preparing',
      inputSnapshot: compiled.snapshot,
      inputFingerprint: getWorkflowInputFingerprint(compiled.snapshot),
      request: compiled.request,
      createdAt: now,
      updatedAt: now,
    }
    expect(sanitizeWorkflowNodeRun(run)).toEqual(run)

    const requestMismatch = structuredClone(run)
    const requestImage = requestMismatch.request.content.find((item) => item.type === 'image_url')
    if (requestImage?.type === 'image_url') requestImage.role = 'reference_image'
    expect(sanitizeWorkflowNodeRun(requestMismatch)).toBeUndefined()

    const snapshotMismatch = structuredClone(run)
    ;(snapshotMismatch.inputSnapshot.references[0] as { role: string }).role = 'reference_image'
    expect(sanitizeWorkflowNodeRun(snapshotMismatch)).toBeUndefined()
  })
})

it('roundtrips video annotation reference through node sanitizer, compiler and fingerprint without vectors',()=>{
 const workflow=buildWorkflow('edit',['video'])
 const node=workflow.nodes.find(n=>n.type==='video_generation') as WorkflowVideoGenerationNode
 const reference={id:'annotation-document',version:2,sourceRevision:'source-hash'}
 node.data.annotationDocument=reference
 node.data.primarySource={kind:'asset',assetId:'asset-video-0'}
 node.data.duration=-1
 node.data.model='doubao-seedance-2-5-260628'
 const sanitized=sanitizeWorkflowDocument(JSON.parse(JSON.stringify(workflow)))!
 expect(sanitized.nodes.find(n=>n.type==='video_generation')?.data).toMatchObject({annotationDocument:reference})
 const compiled=compileWorkflowVideoRequest(sanitized,'video-1',{conversationId:'annotation'})
 expect(compiled.request.annotationDocument).toEqual(reference)
 expect(compiled.snapshot.annotationDocument).toEqual(reference)
 const changed={...compiled.snapshot,annotationDocument:{...reference,version:3}}
 expect(getWorkflowInputFingerprint(changed)).not.toBe(getWorkflowInputFingerprint(compiled.snapshot))
 const invalid=structuredClone(workflow)
 ;(invalid.nodes.find(n=>n.type==='video_generation')!.data as Record<string,unknown>).annotationDocument={...reference,vectors:[]}
 expect(sanitizeWorkflowDocument(invalid)).toBeUndefined()
})
