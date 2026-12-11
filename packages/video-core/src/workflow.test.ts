import { describe, expect, it } from 'vitest'
import { VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY } from './models'
import { createVideoTokenEstimateSnapshot } from './shared/types/videoGeneration'
import type {
  WorkflowDocument,
  WorkflowEdge,
  WorkflowInputSnapshot,
  WorkflowNode,
  WorkflowVideoGenerationNode,
  WorkflowVideoNodeRun,
} from './shared/types/workflow'
import {
  compileWorkflowVideoRequest,
  createCanvasPrimaryWorkflow,
  createPrimaryWorkflow,
  getWorkflowInputFingerprint,
  sanitizeWorkflowDocument,
  sanitizeWorkflowNodeRun,
  validateWorkflowConnection,
  validateWorkflowDocument,
  workflowRunMediaKind,
} from './workflow'
import {
  isWorkflowRunInputReference,
  type ResolvedWorkflowGeneratedAudioReference,
  type ResolvedWorkflowGeneratedVideoReference,
  WorkflowGeneratedReferenceError,
} from './workflowGeneratedReference'
import { normalizeWorkflowGenerationNodeLabels } from './workflowGenerationNodeLabel'
import { encodeWorkflowAssetMention, WorkflowAssetMentionError } from './workflowMention'

const now = '2026-07-12T00:00:00.000Z'

const withMigratedEdgeBindings = (workflow: WorkflowDocument): WorkflowDocument => ({
  ...normalizeWorkflowGenerationNodeLabels(workflow),
  edges: workflow.edges.map((edge) => ({
    ...edge,
    binding: edge.binding ?? { mode: 'follow_active', sourceNodeId: edge.sourceNodeId },
  })),
})

const document: WorkflowDocument = {
  id: 'workflow-project-1-primary',
  projectId: 'project-1',
  name: 'Magic Canvas',
  version: 1,
  revision: 0,
  viewport: { x: 0, y: 0, zoom: 1 },
  nodes: [
    {
      id: 'prompt-1',
      type: 'prompt',
      position: { x: 0, y: 0 },
      data: { label: 'Prompt', text: 'A fox crosses a snowy field.' },
    },
    {
      id: 'asset-a-node',
      type: 'image_asset',
      position: { x: 0, y: 160 },
      data: {
        assetId: 'asset-a',
        assetUrl: 'asset://asset-a',
        name: 'A',
        status: 'Active',
        namespace: 'hoodmagic',
      },
    },
    {
      id: 'asset-b-node',
      type: 'image_asset',
      position: { x: 0, y: 320 },
      data: {
        assetId: 'asset-b',
        assetUrl: 'asset://asset-b',
        name: 'B',
        status: 'Active',
        namespace: 'hoodmagic',
      },
    },
    {
      id: 'video-1',
      type: 'video_generation',
      position: { x: 400, y: 100 },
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
  edges: [
    {
      id: 'edge-prompt',
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'video-1',
      targetHandle: 'prompt',
      order: 0,
    },
    {
      id: 'edge-image-b',
      sourceNodeId: 'asset-b-node',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
      order: 1,
    },
    {
      id: 'edge-image-a',
      sourceNodeId: 'asset-a-node',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
      order: 0,
    },
  ],
  createdAt: now,
  updatedAt: now,
}

const workflowWithPrompt = (text: string, workflow: WorkflowDocument = document): WorkflowDocument => ({
  ...workflow,
  nodes: workflow.nodes.map((node) =>
    node.type === 'prompt' && node.id === 'prompt-1' ? { ...node, data: { ...node.data, text } } : node,
  ),
})

describe('workflow graph', () => {
  it('creates a deterministic primary workflow with a starter prompt chain', () => {
    const workflow = createPrimaryWorkflow('project-1', now)

    expect(workflow.id).toBe('workflow-project-1-primary')
    expect(workflow.nodes.map((node) => node.type)).toEqual(['prompt', 'video_generation'])
    const starter = workflow.nodes.find((node) => node.type === 'video_generation')
    expect(starter?.data).toMatchObject({ requiredCapability: 'text-to-video' })
    expect(starter?.data).not.toHaveProperty('provider')
    expect(starter?.data).not.toHaveProperty('model')
    expect(starter?.data).not.toHaveProperty('modelConfigId')
    expect(workflow.edges).toEqual([
      expect.objectContaining({
        sourceHandle: 'text',
        targetHandle: 'prompt',
        order: 0,
      }),
    ])
    expect(JSON.parse(JSON.stringify(workflow))).toEqual(workflow)
  })

  it('creates an empty Canvas workflow without changing legacy primary workflows', () => {
    const workflow = createCanvasPrimaryWorkflow('canvas-1', now)

    expect(workflow.id).toBe('workflow-canvas-1-primary')
    expect(workflow.nodes).toEqual([])
    expect(workflow.edges).toEqual([])
  })

  it('compiles ordered image references and one prompt', () => {
    const result = compileWorkflowVideoRequest(document, 'video-1', { conversationId: 'canvas-chat' })

    expect(result.request.mode).toBe('reference')
    expect(result.request.content.map((item) => item.type)).toEqual(['text', 'image_url', 'image_url'])
    expect(result.request.content.filter((item) => item.type === 'image_url').map((item) => item.role)).toEqual([
      'reference_image',
      'reference_image',
    ])
    expect(result.snapshot.references.map((item) => ('assetId' in item ? item.assetId : undefined))).toEqual([
      'asset-a',
      'asset-b',
    ])
  })

  it('compiles repeated mentions to canonical reference ordinals without duplicating media', () => {
    const marker = encodeWorkflowAssetMention('asset-b')
    const result = compileWorkflowVideoRequest(workflowWithPrompt(`${marker} then ${marker}`), 'video-1', {
      conversationId: '',
    })

    expect(result.request.prompt).toBe('Reference image 2 then Reference image 2')
    expect(result.snapshot.prompt).toBe('Reference image 2 then Reference image 2')
    expect(result.request.content[0]).toEqual({
      type: 'text',
      text: 'Reference image 2 then Reference image 2',
    })
    expect(result.request.content).toHaveLength(3)
    expect(JSON.stringify(result.request)).not.toContain('hoodmagic:asset')
  })

  it('binds same-name assets by stable id instead of display name', () => {
    const marker = encodeWorkflowAssetMention('asset-b')
    const sameNameDocument = workflowWithPrompt(`Follow ${marker}`, {
      ...document,
      nodes: document.nodes.map((node) =>
        node.type === 'image_asset' ? { ...node, data: { ...node.data, name: 'Shared display name' } } : node,
      ),
    })

    const result = compileWorkflowVideoRequest(sameNameDocument, 'video-1', {
      conversationId: 'canvas-chat',
    })

    expect(result.request.prompt).toBe('Follow Reference image 2')
    expect(
      result.snapshot.references.map((reference) => ('assetId' in reference ? reference.assetId : undefined)),
    ).toEqual(['asset-a', 'asset-b'])
  })

  it('recompiles ordinals and media order after reference edges are reordered', () => {
    const prompt = `${encodeWorkflowAssetMention('asset-a')} then ${encodeWorkflowAssetMention('asset-b')}`
    const original = compileWorkflowVideoRequest(workflowWithPrompt(prompt), 'video-1', {
      conversationId: 'canvas-chat',
    })
    const reorderedDocument = workflowWithPrompt(prompt, {
      ...document,
      edges: document.edges.map((edge) => {
        if (edge.id === 'edge-image-a') return { ...edge, order: 1 }
        if (edge.id === 'edge-image-b') return { ...edge, order: 0 }
        return edge
      }),
    })

    const reordered = compileWorkflowVideoRequest(reorderedDocument, 'video-1', {
      conversationId: 'canvas-chat',
    })

    expect(original.request.prompt).toBe('Reference image 1 then Reference image 2')
    expect(reordered.request.prompt).toBe('Reference image 2 then Reference image 1')
    expect(
      reordered.snapshot.references.map((reference) => ('assetId' in reference ? reference.assetId : undefined)),
    ).toEqual(['asset-b', 'asset-a'])
    expect(reordered.inputFingerprint).not.toBe(original.inputFingerprint)
  })

  it('rejects duplicate asset references even when they use different nodes', () => {
    const duplicateAssetDocument: WorkflowDocument = {
      ...document,
      nodes: document.nodes.map((node) =>
        node.id === 'asset-b-node' && node.type === 'image_asset'
          ? { ...node, data: { ...node.data, assetId: 'asset-a' } }
          : node,
      ),
    }

    expect(() =>
      compileWorkflowVideoRequest(duplicateAssetDocument, 'video-1', {
        conversationId: 'canvas-chat',
      }),
    ).toThrowError(new WorkflowAssetMentionError('duplicate_asset_reference', 'asset-a'))
  })

  it.each(['Processing', 'Failed', 'Unknown'] as const)('rejects a %s image reference snapshot', (status) => {
    const inactiveDocument: WorkflowDocument = {
      ...document,
      nodes: document.nodes.map((node) =>
        node.id === 'asset-a-node' && node.type === 'image_asset' ? { ...node, data: { ...node.data, status } } : node,
      ),
    }

    expect(() =>
      compileWorkflowVideoRequest(inactiveDocument, 'video-1', {
        conversationId: 'canvas-chat',
      }),
    ).toThrowError(new WorkflowAssetMentionError('inactive_asset_reference', 'asset-a'))
  })

  it('rejects malformed mention text during request compilation', () => {
    expect(() =>
      compileWorkflowVideoRequest(workflowWithPrompt('{{hoodmagic:asset:%ZZ}}'), 'video-1', {
        conversationId: 'canvas-chat',
      }),
    ).toThrowError(expect.objectContaining({ code: 'invalid_asset_mention' }))
  })

  it('rejects a valid mention whose asset is not connected to the video node', () => {
    expect(() =>
      compileWorkflowVideoRequest(workflowWithPrompt(encodeWorkflowAssetMention('asset-c')), 'video-1', {
        conversationId: 'canvas-chat',
      }),
    ).toThrowError(new WorkflowAssetMentionError('unbound_asset_mention', 'asset-c'))
  })

  it('preserves legacy plain-text prompts unchanged', () => {
    const result = compileWorkflowVideoRequest(document, 'video-1', {
      conversationId: 'canvas-chat',
    })

    expect(result.request.prompt).toBe('A fox crosses a snowy field.')
    expect(result.snapshot.prompt).toBe('A fox crosses a snowy field.')
    expect(result.request.content[0]).toEqual({
      type: 'text',
      text: 'A fox crosses a snowy field.',
    })
  })

  it('rejects serialized prompt text over 20,000 characters before trimming', () => {
    const overLimitPrompt = ` ${'a'.repeat(20_000)} `

    expect(() =>
      compileWorkflowVideoRequest(workflowWithPrompt(overLimitPrompt), 'video-1', {
        conversationId: 'canvas-chat',
      }),
    ).toThrow(/Workflow prompt exceeds 20000 characters/)
  })

  it('keeps fingerprints stable under asset name and preview URL changes', () => {
    const prompt = `Use ${encodeWorkflowAssetMention('asset-a')}`
    const original = compileWorkflowVideoRequest(workflowWithPrompt(prompt), 'video-1', {
      conversationId: 'canvas-chat',
    })
    const presentationOnlyDocument = workflowWithPrompt(prompt, {
      ...document,
      nodes: document.nodes.map((node) =>
        node.type === 'image_asset'
          ? {
              ...node,
              data: {
                ...node.data,
                name: `Renamed ${node.data.assetId}`,
                previewUrl: `https://preview.example/${node.data.assetId}?version=2`,
              },
            }
          : node,
      ),
    })

    const presentationOnly = compileWorkflowVideoRequest(presentationOnlyDocument, 'video-1', {
      conversationId: 'canvas-chat',
    })

    expect(presentationOnly.request.prompt).toBe('Use Reference image 1')
    expect(presentationOnly.inputFingerprint).toBe(original.inputFingerprint)
  })

  it('rejects equal reference order even though the comparator has a deterministic tie break', () => {
    const equalOrderDocument: WorkflowDocument = {
      ...document,
      edges: document.edges.map((edge) => {
        if (edge.id === 'edge-image-a') {
          return { ...edge, id: 'Z-edge', order: 0 }
        }
        if (edge.id === 'edge-image-b') {
          return { ...edge, id: 'a-edge', order: 0 }
        }
        return edge
      }),
    }

    expect(() =>
      compileWorkflowVideoRequest(equalOrderDocument, 'video-1', {
        conversationId: 'canvas-chat',
      }),
    ).toThrowError(expect.objectContaining({ code: 'invalid_reference_order' }))
  })

  it('compiles a prompt without images as text-only video', () => {
    const textOnlyDocument: WorkflowDocument = {
      ...document,
      edges: document.edges.filter((edge) => edge.targetHandle !== 'referenceImages'),
    }

    const result = compileWorkflowVideoRequest(textOnlyDocument, 'video-1', { conversationId: 'canvas-chat' })

    expect(result.request.mode).toBe('text_only')
    expect(result.request.content.map((item) => item.type)).toEqual(['text'])
    expect(result.snapshot.references).toEqual([])
  })

  it('rejects multiple prompt edges during compilation', () => {
    const multiplePromptDocument: WorkflowDocument = {
      ...document,
      nodes: [
        ...document.nodes,
        {
          id: 'prompt-2',
          type: 'prompt',
          position: { x: 0, y: 480 },
          data: { label: 'Alternate prompt', text: 'A wolf crosses a snowy field.' },
        },
      ],
      edges: [
        ...document.edges,
        {
          id: 'edge-prompt-2',
          sourceNodeId: 'prompt-2',
          sourceHandle: 'text',
          targetNodeId: 'video-1',
          targetHandle: 'prompt',
          order: 0,
        },
      ],
    }

    expect(() =>
      compileWorkflowVideoRequest(multiplePromptDocument, 'video-1', { conversationId: 'canvas-chat' }),
    ).toThrow(/exactly one prompt edge/)
  })

  it('rejects a prompt edge with a non-text source handle during compilation', () => {
    const invalidPromptHandleDocument: WorkflowDocument = {
      ...document,
      edges: document.edges.map((edge) => (edge.id === 'edge-prompt' ? { ...edge, sourceHandle: 'image' } : edge)),
    }

    expect(() =>
      compileWorkflowVideoRequest(invalidPromptHandleDocument, 'video-1', { conversationId: 'canvas-chat' }),
    ).toThrow(/text source handle/)
  })

  it('fingerprints semantic inputs while excluding resolved URLs and presentation state', () => {
    const compiled = compileWorkflowVideoRequest(document, 'video-1', { conversationId: 'canvas-chat' })
    const presentationOnlyChange = {
      ...compiled.snapshot,
      providerProfileFingerprint: 'rotated-credentials',
      references: compiled.snapshot.references.map((reference) => ({
        ...reference,
        ...('assetId' in reference ? { resolvedUrl: `https://signed.example/${reference.assetId}?token=next` } : {}),
      })),
    }

    expect(compiled.inputFingerprint).not.toBe('')
    expect(getWorkflowInputFingerprint(presentationOnlyChange)).toBe(compiled.inputFingerprint)
    expect(
      getWorkflowInputFingerprint({
        ...compiled.snapshot,
        prompt: 'A fox crosses a windy field.',
      }),
    ).not.toBe(compiled.inputFingerprint)
  })

  it('clones an injected immutable Token snapshot and includes it in the semantic fingerprint', () => {
    const legacy = compileWorkflowVideoRequest(document, 'video-1', {
      conversationId: 'canvas-chat',
    })
    const tokenEstimateSnapshot = createVideoTokenEstimateSnapshot({
      policy: VOLCENGINE_SEEDANCE_2_0_TOKEN_ESTIMATE_POLICY,
      resolution: '720p',
      ratio: '16:9',
      outputDurationSeconds: 5,
      hasInputVideo: false,
    })
    const compiled = compileWorkflowVideoRequest(document, 'video-1', {
      conversationId: 'canvas-chat',
      tokenEstimateSnapshot,
    })

    expect(legacy.snapshot).not.toHaveProperty('tokenEstimateSnapshot')
    expect(compiled.snapshot.tokenEstimateSnapshot).toEqual(tokenEstimateSnapshot)
    expect(compiled.snapshot.tokenEstimateSnapshot).not.toBe(tokenEstimateSnapshot)
    expect(compiled.inputFingerprint).not.toBe(legacy.inputFingerprint)
    tokenEstimateSnapshot.outputWidth = 1
    expect(compiled.snapshot.tokenEstimateSnapshot?.outputWidth).toBe(1280)
    expect(getWorkflowInputFingerprint(compiled.snapshot)).toBe(compiled.inputFingerprint)
  })

  it('preserves the literal legacy image fingerprint and defaults missing mediaType to Image', () => {
    const compiled = compileWorkflowVideoRequest(document, 'video-1', {
      conversationId: 'canvas-chat',
    })
    const legacySnapshot = {
      ...compiled.snapshot,
      references: compiled.snapshot.references.map(({ mediaType: _mediaType, role: _role, ...reference }) => reference),
    }

    expect(compiled.inputFingerprint).toBe('workflow-input-v1-f2f11508')
    expect(getWorkflowInputFingerprint(legacySnapshot as typeof compiled.snapshot)).toBe('workflow-input-v1-f2f11508')
  })

  it('includes normalized media type when any non-image reference exists', () => {
    const compiled = compileWorkflowVideoRequest(document, 'video-1', {
      conversationId: 'canvas-chat',
    })
    const videoSnapshot = {
      ...compiled.snapshot,
      references: compiled.snapshot.references.map((reference) => ({
        ...reference,
        mediaType: 'Video' as const,
        role: 'reference_video' as const,
        ...(!('resolvedUrl' in reference)
          ? { contentIdentity: reference.contentHash, resolvedUrl: 'https://example.test/reference' }
          : {}),
      })),
    }

    expect(getWorkflowInputFingerprint(videoSnapshot as WorkflowInputSnapshot)).not.toBe(compiled.inputFingerprint)
  })

  it('rejects a connection that creates a cycle', () => {
    const cycleDocument: WorkflowDocument = {
      ...document,
      edges: [
        ...document.edges.filter((edge) => edge.id !== 'edge-prompt'),
        {
          id: 'edge-existing-back-reference',
          sourceNodeId: 'video-1',
          sourceHandle: 'text',
          targetNodeId: 'prompt-1',
          targetHandle: 'prompt',
          order: 0,
        },
      ],
    }
    const cycleConnection: WorkflowEdge = {
      id: 'edge-cycle',
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'video-1',
      targetHandle: 'prompt',
      order: 0,
    }

    const result = validateWorkflowConnection(cycleDocument, cycleConnection)

    expect(result.ok).toBe(false)
    expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toEqual(['cycle'])
  })

  it('validates document structure, limits, and contiguous reference order', () => {
    expect(validateWorkflowDocument(document)).toEqual({ ok: true })

    expect(
      validateWorkflowDocument({
        ...document,
        nodes: [...document.nodes, document.nodes[0]],
      }).ok,
    ).toBe(false)
    expect(
      validateWorkflowDocument({
        ...document,
        viewport: { ...document.viewport, zoom: 3 },
      }).ok,
    ).toBe(false)
    expect(
      validateWorkflowDocument({
        ...document,
        edges: document.edges.map((edge) => (edge.id === 'edge-image-b' ? { ...edge, order: 2 } : edge)),
      }).ok,
    ).toBe(false)
  })
})

const testMediaDefinitions = {
  Image: {
    nodeType: 'image_asset',
    sourceHandle: 'image',
    targetHandle: 'referenceImages',
    extension: 'png',
  },
  Video: {
    nodeType: 'video_asset',
    sourceHandle: 'video',
    targetHandle: 'referenceVideos',
    extension: 'mp4',
  },
  Audio: {
    nodeType: 'audio_asset',
    sourceHandle: 'audio',
    targetHandle: 'referenceAudios',
    extension: 'mp3',
  },
} as const

type TestMediaType = keyof typeof testMediaDefinitions

const withTestVideoRoute = (workflow: WorkflowDocument): WorkflowDocument => ({
  ...workflow,
  nodes: workflow.nodes.map((node) =>
    node.type === 'video_generation'
      ? {
          ...node,
          data: {
            ...node.data,
            provider: 'hoodmagic',
            model: 'doubao-seedance-2-0-260128',
          },
        }
      : node,
  ),
})

const buildMixedMediaWorkflow = (
  counts: Partial<Record<TestMediaType, number>> = { Image: 1, Video: 1, Audio: 1 },
  prompt = 'A mixed-media prompt.',
): WorkflowDocument => {
  const workflow = withTestVideoRoute(createPrimaryWorkflow('project-mixed', now))
  const nodes: unknown[] = workflow.nodes.map((node) =>
    node.type === 'prompt' ? { ...node, data: { ...node.data, text: prompt } } : node,
  )
  const edges: unknown[] = [...workflow.edges]

  for (const mediaType of ['Image', 'Video', 'Audio'] as const) {
    const definition = testMediaDefinitions[mediaType]
    const count = counts[mediaType] ?? 0
    for (let index = 0; index < count; index += 1) {
      const ordinal = index + 1
      const assetId = `asset-${mediaType.toLowerCase()}-${ordinal}`
      const nodeId = `${assetId}-node`
      nodes.push({
        id: nodeId,
        type: definition.nodeType,
        position: { x: index * 20, y: 200 + index * 20 },
        data: {
          assetId,
          assetUrl: `asset://${assetId}`,
          publicUrl: `https://cdn.example/${assetId}.${definition.extension}`,
          previewUrl: `https://preview.example/${assetId}`,
          name: `${mediaType} ${ordinal}`,
          status: 'Active',
          namespace: 'hoodmagic',
        },
      })
      edges.push({
        id: `edge-${assetId}-video-1`,
        sourceNodeId: nodeId,
        sourceHandle: definition.sourceHandle,
        targetNodeId: 'video-1',
        targetHandle: definition.targetHandle,
        order: index,
      })
    }
  }

  return { ...workflow, nodes, edges } as unknown as WorkflowDocument
}

const workflowIssueCodes = (workflow: WorkflowDocument): string[] => {
  const validation = validateWorkflowDocument(workflow)
  return validation.ok ? [] : validation.issues.map((issue) => issue.code)
}

describe('mixed-media workflow schema and handles', () => {
  it('accepts only the exact prompt and typed-media handle pairs', () => {
    const workflow = buildMixedMediaWorkflow()
    const withoutConnections = { ...workflow, edges: [] }
    const legalEdges = [
      {
        id: 'legal-prompt',
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'video-1',
        targetHandle: 'prompt',
        order: 0,
      },
      ...(['Image', 'Video', 'Audio'] as const).map((mediaType) => {
        const definition = testMediaDefinitions[mediaType]
        return {
          id: `legal-${mediaType}`,
          sourceNodeId: `asset-${mediaType.toLowerCase()}-1-node`,
          sourceHandle: definition.sourceHandle,
          targetNodeId: 'video-1',
          targetHandle: definition.targetHandle,
          order: 0,
        }
      }),
    ] as unknown as WorkflowEdge[]

    expect(legalEdges.map((edge) => validateWorkflowConnection(withoutConnections, edge))).toEqual(
      legalEdges.map(() => ({ ok: true })),
    )
  })

  it.each([
    ['image node on video handles', 'asset-image-1-node', 'video', 'referenceVideos'],
    ['video node on image target', 'asset-video-1-node', 'video', 'referenceImages'],
    ['audio node on video target', 'asset-audio-1-node', 'audio', 'referenceVideos'],
    ['video node using image source handle', 'asset-video-1-node', 'image', 'referenceImages'],
  ] as const)('rejects %s', (_name, sourceNodeId, sourceHandle, targetHandle) => {
    const workflow = buildMixedMediaWorkflow()
    const result = validateWorkflowConnection({ ...workflow, edges: [] }, {
      id: `invalid-${sourceNodeId}-${sourceHandle}-${targetHandle}`,
      sourceNodeId,
      sourceHandle,
      targetNodeId: 'video-1',
      targetHandle,
      order: 0,
    } as WorkflowEdge)

    expect(result.ok).toBe(false)
    expect(result.ok ? [] : result.issues.map((issue) => issue.code)).toEqual(['incompatible_handles'])
  })

  it('validates contiguous order independently for each media target handle', () => {
    const workflow = buildMixedMediaWorkflow()
    expect(validateWorkflowDocument(workflow)).toEqual({ ok: true })

    for (const mediaType of ['Image', 'Video', 'Audio'] as const) {
      const definition = testMediaDefinitions[mediaType]
      const gapped = {
        ...workflow,
        edges: workflow.edges.map((edge) =>
          edge.targetHandle === definition.targetHandle ? { ...edge, order: 1 } : edge,
        ),
      }
      const gappedValidation = validateWorkflowDocument(gapped)
      expect(gappedValidation.ok).toBe(false)
      expect(
        gappedValidation.ok
          ? undefined
          : gappedValidation.issues.find((issue) => issue.code === 'invalid_reference_order')?.message,
      ).toBe(`Reference-${mediaType.toLowerCase()} order must be unique and contiguous from zero.`)

      const duplicate = buildMixedMediaWorkflow({ [mediaType]: 2 })
      duplicate.edges = duplicate.edges.map((edge) =>
        edge.targetHandle === definition.targetHandle ? { ...edge, order: 0 } : edge,
      )
      expect(workflowIssueCodes(duplicate)).toContain('invalid_reference_order')
    }
  })
})

describe('unified generated text prompt connections', () => {
  it.each([
    ['text generation', 'text_generation'],
    ['audio generation', 'audio_generation'],
  ] as const)('connects generated text into %s nodes', (_label, targetType) => {
    const workflow = buildMixedMediaWorkflow()
    const source = {
      id: 'text-generation-source',
      type: 'text_generation' as const,
      position: { x: 0, y: 0 },
      data: {
        label: 'Text source',
        prompt: 'Draft the next prompt.',
        providerId: 'provider-openai',
        model: 'gpt-compatible',
        temperature: 0.7,
        maxTokens: 2048,
        output: 'A concise generated prompt.',
      },
    }
    const target =
      targetType === 'text_generation'
        ? {
            id: 'generated-target',
            type: 'text_generation' as const,
            position: { x: 300, y: 0 },
            data: {
              label: 'Text target',
              prompt: '',
              providerId: 'provider-openai',
              model: 'gpt-compatible',
              temperature: 0.7,
              maxTokens: 2048,
            },
          }
        : {
            id: 'generated-target',
            type: 'audio_generation' as const,
            position: { x: 300, y: 0 },
            data: {
              label: 'Audio target',
              prompt: '',
              providerId: 'provider-openai',
              model: 'tts-compatible',
              voice: 'alloy',
              responseFormat: 'mp3' as const,
            },
          }
    const candidate = { ...workflow, nodes: [...workflow.nodes, source, target], edges: [] } as WorkflowDocument
    expect(
      validateWorkflowConnection(candidate, {
        id: 'edge-generated-prompt',
        sourceNodeId: source.id,
        sourceHandle: 'text',
        targetNodeId: target.id,
        targetHandle: 'prompt',
        order: 0,
      }),
    ).toEqual({ ok: true })
  })

  it('keeps prompt inputs single and rejects generated-text cycles', () => {
    const workflow = buildMixedMediaWorkflow()
    const nodes = [
      {
        id: 'text-a',
        type: 'text_generation' as const,
        position: { x: 0, y: 0 },
        data: {
          label: 'A',
          prompt: 'A',
          providerId: 'provider-openai',
          model: 'gpt-compatible',
          temperature: 0.7,
          maxTokens: 2048,
          output: 'A output',
        },
      },
      {
        id: 'text-b',
        type: 'text_generation' as const,
        position: { x: 300, y: 0 },
        data: {
          label: 'B',
          prompt: '',
          providerId: 'provider-openai',
          model: 'gpt-compatible',
          temperature: 0.7,
          maxTokens: 2048,
          output: 'B output',
        },
      },
    ]
    const connected = {
      ...workflow,
      nodes: [...workflow.nodes, ...nodes],
      edges: [
        {
          id: 'edge-a-b',
          sourceNodeId: 'text-a',
          sourceHandle: 'text',
          targetNodeId: 'text-b',
          targetHandle: 'prompt',
          order: 0,
        },
      ],
    } as WorkflowDocument
    const duplicate = validateWorkflowConnection(connected, {
      id: 'edge-prompt-b',
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'text-b',
      targetHandle: 'prompt',
      order: 0,
    })
    expect(duplicate.ok ? undefined : duplicate.issues[0]?.code).toBe('prompt_already_connected')
    const cycle = validateWorkflowConnection(connected, {
      id: 'edge-b-a',
      sourceNodeId: 'text-b',
      sourceHandle: 'text',
      targetNodeId: 'text-a',
      targetHandle: 'prompt',
      order: 0,
    })
    expect(cycle.ok ? undefined : cycle.issues[0]?.code).toBe('cycle')
  })
})

describe('provider-neutral audio generation connections', () => {
  const audioTarget = (): WorkflowNode => ({
    id: 'audio-target',
    type: 'audio_generation',
    position: { x: 300, y: 0 },
    data: {
      label: 'Audio target',
      prompt: 'Compose a soundscape.',
      providerId: 'provider-audio',
      model: 'model-audio',
      parameterState: { schemaId: 'generic_audio_v1', values: { format: 'mp3' } },
    },
  })

  const audioResult = (): WorkflowNode => ({
    id: 'audio-result',
    type: 'audio_result',
    position: { x: 0, y: 0 },
    data: {
      name: 'Pinned audio',
      binding: {
        mode: 'pinned',
        sourceNodeId: 'audio-generation',
        runId: 'run-audio',
        artifactId: 'artifact-audio',
      },
    },
  })

  it.each([
    [
      'image asset',
      {
        id: 'image-asset',
        type: 'image_asset',
        position: { x: 0, y: 0 },
        data: {
          assetId: 'image-asset',
          assetUrl: 'asset://image-asset',
          name: 'Image',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
      'image',
      'referenceImages',
    ],
    [
      'image generation',
      {
        id: 'image-generation',
        type: 'image_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Image',
          prompt: 'Create an image.',
          providerProfileId: 'provider-image',
          modelConfigId: 'model-image',
          size: '1024x1024',
          quality: 'auto',
          outputFormat: 'png',
          count: 1,
        },
      },
      'image',
      'referenceImages',
    ],
    [
      'image result',
      {
        id: 'image-result',
        type: 'image_result',
        position: { x: 0, y: 0 },
        data: {
          name: 'Pinned image',
          binding: {
            mode: 'pinned',
            sourceNodeId: 'image-generation',
            runId: 'run-image',
            artifactId: 'artifact-image',
          },
        },
      },
      'image',
      'referenceImages',
    ],
    [
      'audio asset',
      {
        id: 'audio-asset',
        type: 'audio_asset',
        position: { x: 0, y: 0 },
        data: {
          assetId: 'audio-asset',
          assetUrl: 'asset://audio-asset',
          name: 'Audio',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
      'audio',
      'referenceAudios',
    ],
    [
      'audio generation',
      {
        id: 'audio-generation',
        type: 'audio_generation',
        position: { x: 0, y: 0 },
        data: {
          label: 'Audio source',
          prompt: 'Create an ambient loop.',
          providerId: 'provider-audio',
          model: 'model-audio',
          parameterState: { schemaId: 'generic_audio_v1', values: { format: 'mp3' } },
        },
      },
      'audio',
      'referenceAudios',
    ],
    ['audio result', audioResult(), 'audio', 'referenceAudios'],
  ] as const)('accepts %s -> Audio on its typed reference port', (_label, source, sourceHandle, targetHandle) => {
    const target = audioTarget()
    const workflow = createCanvasPrimaryWorkflow('audio-connection', now)
    const candidate = { ...workflow, nodes: [source, target], edges: [] } as WorkflowDocument

    expect(
      validateWorkflowConnection(candidate, {
        id: `edge-${source.id}-audio`,
        sourceNodeId: source.id,
        sourceHandle,
        targetNodeId: target.id,
        targetHandle,
        order: 0,
      }),
    ).toEqual({ ok: true })
  })

  it('retains Audio -> Video and rejects Video -> Audio', () => {
    const workflow = withTestVideoRoute(createPrimaryWorkflow('audio-video-compatibility', now))
    const source = {
      id: 'audio-generation',
      type: 'audio_generation' as const,
      position: { x: 0, y: 0 },
      data: {
        label: 'Audio source',
        prompt: 'Create an ambient loop.',
        providerId: 'provider-audio',
        model: 'model-audio',
        parameterState: { schemaId: 'generic_audio_v1', values: { format: 'mp3' } },
      },
    }
    const target = audioTarget()
    const withAudio = { ...workflow, nodes: [...workflow.nodes, source, target], edges: [] } as WorkflowDocument

    expect(
      validateWorkflowConnection(withAudio, {
        id: 'edge-audio-video',
        sourceNodeId: source.id,
        sourceHandle: 'audio',
        targetNodeId: 'video-1',
        targetHandle: 'referenceAudios',
        order: 0,
      }),
    ).toEqual({ ok: true })
    const rejected = validateWorkflowConnection(withAudio, {
      id: 'edge-video-audio',
      sourceNodeId: 'video-1',
      sourceHandle: 'video',
      targetNodeId: target.id,
      targetHandle: 'referenceVideos',
      order: 0,
    })
    expect(rejected.ok ? [] : rejected.issues.map((issue) => issue.code)).toEqual(['incompatible_handles'])
  })

  it('does not apply a provider-specific reference count to Audio graph structure', () => {
    const target = audioTarget()
    const workflow = createCanvasPrimaryWorkflow('audio-reference-count', now)
    const sources = Array.from(
      { length: 4 },
      (_value, index): WorkflowNode => ({
        id: `audio-asset-${index}`,
        type: 'audio_asset',
        position: { x: index * 20, y: 0 },
        data: {
          assetId: `audio-asset-${index}`,
          assetUrl: `asset://audio-asset-${index}`,
          name: `Audio ${index}`,
          status: 'Active',
          namespace: 'hoodmagic',
        },
      }),
    )
    const edges = sources.slice(0, 3).map(
      (source, index): WorkflowEdge => ({
        id: `edge-${source.id}`,
        sourceNodeId: source.id,
        sourceHandle: 'audio',
        targetNodeId: target.id,
        targetHandle: 'referenceAudios',
        order: index,
      }),
    )
    const candidate = { ...workflow, nodes: [...sources, target], edges } as WorkflowDocument
    const fourthSource = sources[3]
    if (!fourthSource) throw new Error('Expected a fourth audio source for the over-limit connection test.')

    expect(
      validateWorkflowConnection(candidate, {
        id: 'edge-audio-fourth',
        sourceNodeId: fourthSource.id,
        sourceHandle: 'audio',
        targetNodeId: target.id,
        targetHandle: 'referenceAudios',
        order: 3,
      }),
    ).toEqual({ ok: true })
  })
})

describe('mixed-media workflow compilation', () => {
  it('compiles canonical mixed content, snapshots, and per-media prompt ordinals', () => {
    const prompt = `Use ${encodeWorkflowAssetMention('asset-image-1')}, ${encodeWorkflowAssetMention('asset-video-1')}, and ${encodeWorkflowAssetMention('asset-audio-1')}.`
    const workflow = buildMixedMediaWorkflow(undefined, prompt)

    const result = compileWorkflowVideoRequest(workflow, 'video-1', {
      conversationId: 'mixed-canvas',
    })

    expect(result.request.content.map((item) => item.type)).toEqual(['text', 'image_url', 'video_url', 'audio_url'])
    expect(result.request.prompt).toBe('Use Reference image 1, Reference video 1, and Reference audio 1.')
    expect(result.request.content.slice(1)).toEqual([
      {
        type: 'image_url',
        image_url: { url: 'https://cdn.example/asset-image-1.png' },
        role: 'reference_image',
        assetType: 'Image',
      },
      {
        type: 'video_url',
        video_url: { url: 'https://cdn.example/asset-video-1.mp4' },
        role: 'reference_video',
        assetType: 'Video',
      },
      {
        type: 'audio_url',
        audio_url: { url: 'https://cdn.example/asset-audio-1.mp3' },
        role: 'reference_audio',
        assetType: 'Audio',
      },
    ])
    expect(result.snapshot.references).toEqual([
      {
        nodeId: 'asset-image-1-node',
        assetId: 'asset-image-1',
        contentIdentity: 'asset://asset-image-1',
        resolvedUrl: 'https://cdn.example/asset-image-1.png',
        order: 0,
        mediaType: 'Image',
        role: 'reference_image',
      },
      {
        nodeId: 'asset-video-1-node',
        assetId: 'asset-video-1',
        contentIdentity: 'asset://asset-video-1',
        resolvedUrl: 'https://cdn.example/asset-video-1.mp4',
        order: 0,
        mediaType: 'Video',
        role: 'reference_video',
      },
      {
        nodeId: 'asset-audio-1-node',
        assetId: 'asset-audio-1',
        contentIdentity: 'asset://asset-audio-1',
        resolvedUrl: 'https://cdn.example/asset-audio-1.mp3',
        order: 0,
        mediaType: 'Audio',
        role: 'reference_audio',
      },
    ])
  })

  it('rechecks exact reference handles and source node kinds during direct compilation', () => {
    const workflow = buildMixedMediaWorkflow()
    const invalid = {
      ...workflow,
      edges: workflow.edges.map((edge) =>
        edge.targetHandle === 'referenceVideos' ? { ...edge, sourceNodeId: 'asset-image-1-node' } : edge,
      ),
    }

    expect(() => compileWorkflowVideoRequest(invalid, 'video-1', { conversationId: 'mixed-canvas' })).toThrowError(
      expect.objectContaining({ code: 'incompatible_handles' }),
    )
  })

  it.each(['Image', 'Video', 'Audio'] as const)(
    'rejects gapped and duplicate %s order during direct compilation',
    (mediaType) => {
      const definition = testMediaDefinitions[mediaType]
      const workflow = buildMixedMediaWorkflow({ [mediaType]: 2 })
      const matchingEdges = workflow.edges.filter((edge) => edge.targetHandle === definition.targetHandle)
      const secondEdgeId = matchingEdges[1]!.id
      const gapped = {
        ...workflow,
        edges: workflow.edges.map((edge) => (edge.id === secondEdgeId ? { ...edge, order: 2 } : edge)),
      }
      const duplicate = {
        ...workflow,
        edges: workflow.edges.map((edge) => (edge.id === secondEdgeId ? { ...edge, order: 0 } : edge)),
      }

      expect(() => compileWorkflowVideoRequest(gapped, 'video-1', { conversationId: 'mixed-canvas' })).toThrowError(
        expect.objectContaining({ code: 'invalid_reference_order' }),
      )
      expect(() =>
        compileWorkflowVideoRequest(duplicate, 'video-1', {
          conversationId: 'mixed-canvas',
        }),
      ).toThrowError(expect.objectContaining({ code: 'invalid_reference_order' }))
    },
  )

  it('accepts the independent 9+3+3 boundary without an aggregate limit', () => {
    const workflow = buildMixedMediaWorkflow({ Image: 9, Video: 3, Audio: 3 })

    expect(validateWorkflowDocument(workflow)).toEqual({ ok: true })
    expect(
      compileWorkflowVideoRequest(workflow, 'video-1', { conversationId: 'mixed-canvas' }).request.content,
    ).toHaveLength(16)
  })

  it.each([
    ['Image', 10, 'too_many_reference_images'],
    ['Video', 4, 'too_many_reference_videos'],
    ['Audio', 4, 'too_many_reference_audios'],
  ] as const)('rejects %s over its independent connection and compiler limit', (mediaType, count, code) => {
    const definition = testMediaDefinitions[mediaType]
    const overLimit = buildMixedMediaWorkflow({ [mediaType]: count })
    const candidate = overLimit.edges.find(
      (edge) => edge.targetHandle === definition.targetHandle && edge.order === count - 1,
    )!
    const atLimit = {
      ...overLimit,
      edges: overLimit.edges.filter((edge) => edge.id !== candidate.id),
    }

    const connection = validateWorkflowConnection(atLimit, candidate)
    expect(connection.ok).toBe(false)
    expect(connection.ok ? [] : connection.issues.map((issue) => issue.code)).toEqual([code])
    expect(() =>
      compileWorkflowVideoRequest(overLimit, 'video-1', {
        conversationId: 'mixed-canvas',
      }),
    ).toThrowError(expect.objectContaining({ code }))
  })

  it('rejects audio-only compilation with its dedicated stable code', () => {
    const audioOnly = buildMixedMediaWorkflow({ Audio: 1 })

    expect(() => compileWorkflowVideoRequest(audioOnly, 'video-1', { conversationId: 'mixed-canvas' })).toThrowError(
      expect.objectContaining({ code: 'audio_requires_visual_reference' }),
    )

    expect(() =>
      compileWorkflowVideoRequest(buildMixedMediaWorkflow({ Image: 1, Audio: 1 }), 'video-1', {
        conversationId: 'mixed-canvas',
      }),
    ).not.toThrow()
    expect(() =>
      compileWorkflowVideoRequest(buildMixedMediaWorkflow({ Video: 1, Audio: 1 }), 'video-1', {
        conversationId: 'mixed-canvas',
      }),
    ).not.toThrow()
  })

  it('rejects a duplicate stable asset ID across media for one target', () => {
    const workflow = buildMixedMediaWorkflow()
    const duplicate = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === 'asset-audio-1-node' && node.type === 'audio_asset'
          ? { ...node, data: { ...node.data, assetId: 'asset-image-1' } }
          : node,
      ),
    }

    expect(workflowIssueCodes(duplicate)).toContain('duplicate_asset_reference')
    expect(() => compileWorkflowVideoRequest(duplicate, 'video-1', { conversationId: 'mixed-canvas' })).toThrowError(
      new WorkflowAssetMentionError('duplicate_asset_reference', 'asset-image-1'),
    )
  })

  it('allows the same stable asset to fan out to a different target video', () => {
    const workflow = buildMixedMediaWorkflow({ Image: 1 })
    const videoNode = workflow.nodes.find((node) => node.id === 'video-1')!
    const fanOut = {
      ...workflow,
      nodes: [...workflow.nodes, { ...videoNode, id: 'video-2' }],
      edges: [
        ...workflow.edges,
        {
          id: 'edge-image-video-2',
          sourceNodeId: 'asset-image-1-node',
          sourceHandle: 'image' as const,
          targetNodeId: 'video-2',
          targetHandle: 'referenceImages' as const,
          order: 0,
        },
      ],
    }

    expect(validateWorkflowDocument(fanOut)).toEqual({ ok: true })
  })

  it.each(['Image', 'Video', 'Audio'] as const)('gates an inactive %s reference during compilation', (mediaType) => {
    const workflow = buildMixedMediaWorkflow(mediaType === 'Audio' ? { Image: 1, Audio: 1 } : { [mediaType]: 1 })
    const inactive = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === `asset-${mediaType.toLowerCase()}-1-node`
          ? { ...node, data: { ...node.data, status: 'Processing' as const } }
          : node,
      ),
    } as WorkflowDocument

    expect(validateWorkflowDocument(inactive)).toEqual({ ok: true })
    expect(() => compileWorkflowVideoRequest(inactive, 'video-1', { conversationId: 'mixed-canvas' })).toThrowError(
      new WorkflowAssetMentionError('inactive_asset_reference', `asset-${mediaType.toLowerCase()}-1`),
    )
  })

  it('rejects an empty resolved reference URL during direct compilation', () => {
    const workflow = buildMixedMediaWorkflow({ Video: 1 })
    const emptyUrl = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === 'asset-video-1-node' && node.type === 'video_asset'
          ? { ...node, data: { ...node.data, publicUrl: '' } }
          : node,
      ),
    }

    expect(() => compileWorkflowVideoRequest(emptyUrl, 'video-1', { conversationId: 'mixed-canvas' })).toThrowError(
      expect.objectContaining({ code: 'reference_url_required' }),
    )
  })
})

const getVideoGenerationNode = (workflow: WorkflowDocument, nodeId: string): WorkflowVideoGenerationNode => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  if (node?.type !== 'video_generation') {
    throw new Error(`Missing test video generation node: ${nodeId}`)
  }
  return node
}

const buildGeneratedVideoWorkflow = (): WorkflowDocument => {
  const workflow = withTestVideoRoute(createPrimaryWorkflow('generated-video', now))
  const source = getVideoGenerationNode(workflow, 'video-1')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes.map((node) =>
        node.type === 'prompt' ? { ...node, data: { ...node.data, text: 'Use the generated reference.' } } : node,
      ),
      {
        ...source,
        id: 'video-2',
        position: { x: 760, y: 120 },
        data: { ...source.data, label: 'Downstream video' },
      },
    ],
    edges: [
      ...workflow.edges,
      {
        id: 'edge-prompt-video-2',
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'video-2',
        targetHandle: 'prompt',
        order: 0,
      },
      {
        id: 'edge-generated-video-1-video-2',
        sourceNodeId: 'video-1',
        sourceHandle: 'video',
        targetNodeId: 'video-2',
        targetHandle: 'referenceVideos',
        order: 0,
      },
    ],
  }
}

const generatedReferenceFor = (
  workflow: WorkflowDocument,
  sourceNodeId = 'video-1',
  runId = 'run-upstream',
): ResolvedWorkflowGeneratedVideoReference => ({
  sourceNodeId,
  workflowId: workflow.id,
  runId,
  contentIdentity: `workflow-run:${workflow.id}:${runId}`,
  resolvedUrl: `https://cdn.example/${runId}.mp4`,
})

describe('generated-video workflow connections', () => {
  it('accepts only video_generation.video to video_generation.referenceVideos', () => {
    const workflow = buildGeneratedVideoWorkflow()
    const generatedEdge = workflow.edges.find((edge) => edge.id === 'edge-generated-video-1-video-2')!
    const withoutGenerated = {
      ...workflow,
      edges: workflow.edges.filter((edge) => edge.id !== generatedEdge.id),
    }

    expect(validateWorkflowConnection(withoutGenerated, generatedEdge)).toEqual({ ok: true })
    const wrongTarget = validateWorkflowConnection(withoutGenerated, {
      ...generatedEdge,
      id: 'edge-generated-wrong-target',
      targetHandle: 'referenceImages',
    })
    const wrongSource = validateWorkflowConnection(withoutGenerated, {
      ...generatedEdge,
      id: 'edge-generated-wrong-source',
      sourceHandle: 'text',
    })
    const nonGeneratorTarget: WorkflowDocument = {
      ...withoutGenerated,
      nodes: [
        ...withoutGenerated.nodes,
        {
          id: 'asset-target-node',
          type: 'video_asset',
          position: { x: 980, y: 420 },
          data: {
            assetId: 'asset-target',
            assetUrl: 'asset://asset-target',
            name: 'Non-generator target',
            status: 'Active',
            namespace: 'hoodmagic',
          },
        },
      ],
    }
    const wrongTargetNode = validateWorkflowConnection(nonGeneratorTarget, {
      ...generatedEdge,
      id: 'edge-generated-wrong-target-node',
      targetNodeId: 'asset-target-node',
    })
    expect(wrongTarget.ok).toBe(false)
    expect(wrongTarget.ok ? [] : wrongTarget.issues.map((issue) => issue.code)).toEqual(['incompatible_handles'])
    expect(wrongSource.ok ? [] : wrongSource.issues.map((issue) => issue.code)).toEqual(['incompatible_handles'])
    expect(wrongTargetNode.ok ? [] : wrongTargetNode.issues.map((issue) => issue.code)).toEqual([
      'incompatible_handles',
    ])
  })

  it('rejects generator self-connections and a two-generator dependency cycle', () => {
    const workflow = buildGeneratedVideoWorkflow()
    const withoutGenerated = {
      ...workflow,
      edges: workflow.edges.filter((edge) => edge.id !== 'edge-generated-video-1-video-2'),
    }
    const self = validateWorkflowConnection(withoutGenerated, {
      id: 'edge-generator-self',
      sourceNodeId: 'video-1',
      sourceHandle: 'video',
      targetNodeId: 'video-1',
      targetHandle: 'referenceVideos',
      order: 0,
    })
    const reverse = validateWorkflowConnection(workflow, {
      id: 'edge-generated-video-2-video-1',
      sourceNodeId: 'video-2',
      sourceHandle: 'video',
      targetNodeId: 'video-1',
      targetHandle: 'referenceVideos',
      order: 0,
    })

    expect(self.ok ? [] : self.issues.map((issue) => issue.code)).toEqual(['cycle'])
    expect(reverse.ok ? [] : reverse.issues.map((issue) => issue.code)).toEqual(['cycle'])
  })

  it('rejects the same generated upstream node twice for one target', () => {
    const workflow = buildGeneratedVideoWorkflow()
    const duplicate = validateWorkflowConnection(workflow, {
      id: 'edge-generated-duplicate',
      sourceNodeId: 'video-1',
      sourceHandle: 'video',
      targetNodeId: 'video-2',
      targetHandle: 'referenceVideos',
      order: 1,
    })

    expect(duplicate.ok).toBe(false)
    expect(duplicate.ok ? [] : duplicate.issues.map((issue) => issue.code)).toEqual(['duplicate_generated_reference'])
  })

  it('counts generated and asset video references against the same limit of three', () => {
    const workflow = buildMixedMediaWorkflow({ Video: 3 })
    const source = getVideoGenerationNode(workflow, 'video-1')
    const withGenerator = {
      ...workflow,
      nodes: [
        ...workflow.nodes,
        {
          ...source,
          id: 'video-generator-source',
          position: { x: 80, y: 720 },
          data: { ...source.data, label: 'Generated source' },
        },
      ],
    }
    const fourth = validateWorkflowConnection(withGenerator, {
      id: 'edge-generated-fourth-video',
      sourceNodeId: 'video-generator-source',
      sourceHandle: 'video',
      targetNodeId: 'video-1',
      targetHandle: 'referenceVideos',
      order: 3,
    })

    expect(fourth.ok).toBe(false)
    expect(fourth.ok ? [] : fourth.issues.map((issue) => issue.code)).toEqual(['too_many_reference_videos'])
  })
})

describe('generated-video workflow compilation', () => {
  it('fails closed when a manually corrupted workflow contains a generated dependency cycle', () => {
    const workflow = buildGeneratedVideoWorkflow()
    const corrupted: WorkflowDocument = {
      ...workflow,
      edges: [
        ...workflow.edges,
        {
          id: 'edge-generated-video-2-video-1',
          sourceNodeId: 'video-2',
          sourceHandle: 'video',
          targetNodeId: 'video-1',
          targetHandle: 'referenceVideos',
          order: 0,
        },
      ],
    }
    const generatedVideoReferences = new Map([
      ['video-1', generatedReferenceFor(workflow, 'video-1', 'run-video-1')],
      ['video-2', generatedReferenceFor(workflow, 'video-2', 'run-video-2')],
    ])

    expect(() =>
      compileWorkflowVideoRequest(corrupted, 'video-2', {
        conversationId: 'generated-cycle',
        generatedVideoReferences,
      }),
    ).toThrow(/cycle/i)
  })

  it('mixes generated and stable videos in edge order while preserving asset mention ordinals', () => {
    const workflow = buildGeneratedVideoWorkflow()
    const prompt = `Use ${encodeWorkflowAssetMention('asset-stable-video')}.`
    const mixed: WorkflowDocument = {
      ...workflow,
      nodes: [
        ...workflow.nodes.map((node) =>
          node.id === 'prompt-1' && node.type === 'prompt' ? { ...node, data: { ...node.data, text: prompt } } : node,
        ),
        {
          id: 'asset-stable-video-node',
          type: 'video_asset',
          position: { x: 360, y: 460 },
          data: {
            assetId: 'asset-stable-video',
            assetUrl: 'asset://asset-stable-video',
            publicUrl: 'https://cdn.example/asset-stable-video.mp4',
            name: 'Stable video',
            status: 'Active',
            namespace: 'hoodmagic',
          },
        },
      ],
      edges: [
        {
          id: 'edge-stable-video-video-2',
          sourceNodeId: 'asset-stable-video-node',
          sourceHandle: 'video',
          targetNodeId: 'video-2',
          targetHandle: 'referenceVideos',
          order: 1,
        },
        ...workflow.edges,
      ],
    }
    const generated = generatedReferenceFor(mixed)
    const result = compileWorkflowVideoRequest(mixed, 'video-2', {
      conversationId: 'generated-mixed',
      generatedVideoReferences: new Map([['video-1', generated]]),
    })

    expect(result.request.prompt).toBe('Use Reference video 2.')
    expect(result.snapshot.references).toEqual([
      {
        nodeId: 'video-1',
        source: {
          kind: 'node_run',
          workflowId: mixed.id,
          runId: 'run-upstream',
        },
        contentIdentity: `workflow-run:${mixed.id}:run-upstream`,
        resolvedUrl: 'https://cdn.example/run-upstream.mp4',
        order: 0,
        mediaType: 'Video',
        role: 'reference_video',
      },
      {
        nodeId: 'asset-stable-video-node',
        assetId: 'asset-stable-video',
        contentIdentity: 'asset://asset-stable-video',
        resolvedUrl: 'https://cdn.example/asset-stable-video.mp4',
        order: 1,
        mediaType: 'Video',
        role: 'reference_video',
      },
    ])
    expect(result.request.content).toEqual([
      { type: 'text', text: 'Use Reference video 2.' },
      {
        type: 'video_url',
        video_url: { url: 'https://cdn.example/run-upstream.mp4' },
        role: 'reference_video',
        assetType: 'Video',
      },
      {
        type: 'video_url',
        video_url: { url: 'https://cdn.example/asset-stable-video.mp4' },
        role: 'reference_video',
        assetType: 'Video',
      },
    ])
  })

  it('requires a resolved generated reference for every generated source edge', () => {
    const workflow = buildGeneratedVideoWorkflow()

    expect(() =>
      compileWorkflowVideoRequest(workflow, 'video-2', {
        conversationId: 'generated-missing',
      }),
    ).toThrowError(new WorkflowGeneratedReferenceError('upstream_run_required'))
  })

  it('fails closed when the generated-reference map uses the wrong key', () => {
    const workflow = buildGeneratedVideoWorkflow()

    expect(() =>
      compileWorkflowVideoRequest(workflow, 'video-2', {
        conversationId: 'generated-wrong-key',
        generatedVideoReferences: new Map([['video-wrong', generatedReferenceFor(workflow)]]),
      }),
    ).toThrowError(new WorkflowGeneratedReferenceError('upstream_run_required'))
  })

  it('fails closed when a generated-reference entry names the wrong source node', () => {
    const workflow = buildGeneratedVideoWorkflow()

    expect(() =>
      compileWorkflowVideoRequest(workflow, 'video-2', {
        conversationId: 'generated-wrong-source',
        generatedVideoReferences: new Map([['video-1', generatedReferenceFor(workflow, 'video-other')]]),
      }),
    ).toThrowError(new WorkflowGeneratedReferenceError('upstream_run_required'))
  })

  it('fails closed when a generated-reference entry belongs to another workflow', () => {
    const workflow = buildGeneratedVideoWorkflow()
    const wrongWorkflow = {
      ...generatedReferenceFor(workflow),
      workflowId: 'workflow-other',
    }

    expect(() =>
      compileWorkflowVideoRequest(workflow, 'video-2', {
        conversationId: 'generated-wrong-workflow',
        generatedVideoReferences: new Map([['video-1', wrongWorkflow]]),
      }),
    ).toThrowError(new WorkflowGeneratedReferenceError('upstream_run_required'))
  })

  it('fingerprints node-run identity but excludes its resolved URL', () => {
    const workflow = buildGeneratedVideoWorkflow()
    const compiled = compileWorkflowVideoRequest(workflow, 'video-2', {
      conversationId: 'generated-fingerprint',
      generatedVideoReferences: new Map([['video-1', generatedReferenceFor(workflow)]]),
    })
    const refreshedUrl = {
      ...compiled.snapshot,
      references: compiled.snapshot.references.map((reference) =>
        isWorkflowRunInputReference(reference) && reference.mediaType === 'Video'
          ? { ...reference, resolvedUrl: 'https://cdn.example/refreshed-url.mp4' }
          : reference,
      ),
    }
    const replacementRun = {
      ...compiled.snapshot,
      references: compiled.snapshot.references.map((reference) =>
        isWorkflowRunInputReference(reference) && reference.mediaType === 'Video'
          ? {
              ...reference,
              source: { ...reference.source, runId: 'run-replacement' },
              contentIdentity: `workflow-run:${workflow.id}:run-replacement`,
            }
          : reference,
      ),
    }

    expect(getWorkflowInputFingerprint(refreshedUrl)).toBe(compiled.inputFingerprint)
    expect(getWorkflowInputFingerprint(replacementRun)).not.toBe(compiled.inputFingerprint)
  })

  it('preserves the existing V3 mixed-media fingerprint golden', () => {
    const compiled = compileWorkflowVideoRequest(buildMixedMediaWorkflow(), 'video-1', {
      conversationId: 'mixed-canvas',
    })

    expect(compiled.inputFingerprint).toBe('workflow-input-v1-c1f45224')
  })
})

describe('image-union compatibility regressions', () => {
  it('keeps the primary workflow at version 1 and video-only by default', () => {
    const primary = createPrimaryWorkflow('compatibility-primary', now)

    expect(primary.version).toBe(1)
    expect(primary.nodes.map((node) => node.type)).toEqual(['prompt', 'video_generation'])
    expect(primary.nodes.some((node) => node.type === 'image_generation' || node.type === 'image_result')).toBe(false)
  })

  it('strictly sanitizes current video documents unchanged by value into isolated objects', () => {
    const sanitized = sanitizeWorkflowDocument(document)

    expect(sanitized).toEqual(withMigratedEdgeBindings(document))
    expect(sanitized).not.toBe(document)
    expect(sanitized?.viewport).not.toBe(document.viewport)
    expect(sanitized?.nodes).not.toBe(document.nodes)
    expect(sanitized?.nodes[0]?.position).not.toBe(document.nodes[0]?.position)
    expect(sanitized?.nodes[0]?.data).not.toBe(document.nodes[0]?.data)
    expect(sanitized?.edges).not.toBe(document.edges)
  })

  it('sanitizes empty media placeholder nodes but rejects malformed placeholder payloads', () => {
    const placeholderWorkflow: WorkflowDocument = {
      ...document,
      nodes: [
        ...document.nodes,
        {
          id: 'audio-asset-empty',
          type: 'audio_asset',
          position: { x: 80, y: 520 },
          data: {
            placeholder: true,
            assetId: 'placeholder:audio-asset-empty',
            assetUrl: '',
            name: 'Audio 1',
            status: 'Unknown',
            namespace: 'hoodmagic',
          },
        },
      ],
    }
    expect(sanitizeWorkflowDocument(placeholderWorkflow)).toEqual(withMigratedEdgeBindings(placeholderWorkflow))
    expect(
      sanitizeWorkflowDocument({
        ...placeholderWorkflow,
        nodes: placeholderWorkflow.nodes.map((node) =>
          node.id === 'audio-asset-empty' ? { ...node, data: { ...node.data, status: 'Active' } } : node,
        ),
      }),
    ).toBeUndefined()
  })

  it('round-trips text/audio generators and compiles their outputs through the unified handles', () => {
    const generatedWorkflow: WorkflowDocument = {
      ...document,
      nodes: [
        ...document.nodes.filter((node) => node.type !== 'prompt'),
        {
          id: 'text-generation-1',
          type: 'text_generation',
          groupId: 'group-generators',
          position: { x: 0, y: 0 },
          data: {
            label: 'Text 1',
            prompt: 'Write a concise cinematic prompt.',
            providerId: 'provider-openai',
            model: 'gpt-compatible',
            temperature: 0.7,
            maxTokens: 2048,
            output: 'A fox crosses a snowy field at blue hour.',
          },
        },
        {
          id: 'audio-generation-1',
          type: 'audio_generation',
          groupId: 'group-generators',
          position: { x: 0, y: 160 },
          data: {
            label: 'Audio 1',
            prompt: 'Soft winter wind.',
            providerId: 'provider-openai',
            model: 'tts-compatible',
            voice: 'alloy',
            responseFormat: 'mp3',
            speed: 1.25,
            outputAssetId: 'audio-generated-1',
            outputUrl: 'https://cdn.example.com/audio-generated-1.mp3',
          },
        },
      ],
      edges: [
        ...document.edges.filter((edge) => edge.targetHandle !== 'prompt'),
        {
          id: 'edge-text-generated',
          sourceNodeId: 'text-generation-1',
          sourceHandle: 'text',
          targetNodeId: 'video-1',
          targetHandle: 'prompt',
          order: 0,
        },
        {
          id: 'edge-audio-generated',
          sourceNodeId: 'audio-generation-1',
          sourceHandle: 'audio',
          targetNodeId: 'video-1',
          targetHandle: 'referenceAudios',
          order: 0,
        },
      ],
    }

    expect(sanitizeWorkflowDocument(generatedWorkflow)).toEqual(withMigratedEdgeBindings(generatedWorkflow))
    const compiled = compileWorkflowVideoRequest(generatedWorkflow, 'video-1', {
      conversationId: 'generated-text-audio',
    })
    expect(compiled.snapshot.prompt).toBe('A fox crosses a snowy field at blue hour.')
    expect(compiled.snapshot.references).toContainEqual(
      expect.objectContaining({
        mediaType: 'Audio',
        resolvedUrl: 'https://cdn.example.com/audio-generated-1.mp3',
      }),
    )
  })

  it('round-trips pinned audio results and requires their exact authoritative artifact binding', () => {
    const audioResult = {
      id: 'audio-result-1',
      type: 'audio_result' as const,
      position: { x: 0, y: 160 },
      data: {
        name: 'Pinned narration',
        binding: {
          mode: 'pinned' as const,
          sourceNodeId: 'audio-generation-1',
          runId: 'audio-run-1',
          artifactId: 'audio-artifact-1',
        },
      },
    }
    const workflow: WorkflowDocument = {
      ...document,
      nodes: [...document.nodes, audioResult],
      edges: [
        ...document.edges,
        {
          id: 'edge-audio-result',
          sourceNodeId: audioResult.id,
          sourceHandle: 'audio',
          targetNodeId: 'video-1',
          targetHandle: 'referenceAudios',
          order: 0,
        },
      ],
    }
    const reference: ResolvedWorkflowGeneratedAudioReference = {
      sourceNodeId: audioResult.id,
      workflowId: workflow.id,
      runId: audioResult.data.binding.runId,
      artifactId: audioResult.data.binding.artifactId,
      contentIdentity: 'sha256:audio-content',
      resolvedUrl: 'hoodmagic-audio://artifact/audio-artifact-1',
    }

    expect(sanitizeWorkflowDocument(workflow)).toEqual(withMigratedEdgeBindings(workflow))
    const compiled = compileWorkflowVideoRequest(workflow, 'video-1', {
      conversationId: 'generated-audio-result',
      generatedAudioReferences: new Map([[audioResult.id, reference]]),
    })
    expect(compiled.snapshot.references).toContainEqual(
      expect.objectContaining({
        nodeId: audioResult.id,
        source: {
          kind: 'node_run',
          workflowId: workflow.id,
          runId: reference.runId,
          ownerNodeId: audioResult.data.binding.sourceNodeId,
          artifactId: reference.artifactId,
        },
        mediaType: 'Audio',
        contentIdentity: reference.contentIdentity,
        resolvedUrl: reference.resolvedUrl,
      }),
    )
    const persisted: WorkflowVideoNodeRun = {
      id: 'audio-downstream-run',
      commandId: 'audio-downstream-command',
      workflowId: workflow.id,
      nodeId: 'video-1',
      status: 'submitting',
      inputSnapshot: compiled.snapshot,
      inputFingerprint: compiled.inputFingerprint,
      request: compiled.request,
      createdAt: now,
      updatedAt: now,
    }
    expect(sanitizeWorkflowNodeRun(persisted)).toEqual(persisted)
    expect(() =>
      compileWorkflowVideoRequest(workflow, 'video-1', {
        conversationId: 'generated-audio-result-mismatch',
        generatedAudioReferences: new Map([[audioResult.id, { ...reference, artifactId: 'another-audio-artifact' }]]),
      }),
    ).toThrowError(WorkflowGeneratedReferenceError)
  })

  it('keeps legacy and explicit-video runs video-compatible while rejecting unknown run kinds', () => {
    const compiled = compileWorkflowVideoRequest(document, 'video-1', {
      conversationId: 'compatibility-run',
    })
    const legacy: WorkflowVideoNodeRun = {
      id: 'compatibility-run-1',
      commandId: 'compatibility-command-1',
      workflowId: document.id,
      nodeId: 'video-1',
      status: 'succeeded',
      inputSnapshot: compiled.snapshot,
      inputFingerprint: compiled.inputFingerprint,
      request: compiled.request,
      output: {
        availability: 'available',
        videoUrl: 'https://cdn.example/compatibility.mp4',
        createdAt: now,
      },
      createdAt: now,
      updatedAt: now,
    }

    expect(sanitizeWorkflowNodeRun(legacy)).toEqual(legacy)
    expect(workflowRunMediaKind(legacy)).toBe('video')
    expect(sanitizeWorkflowNodeRun({ ...legacy, mediaKind: 'video' })).toEqual({
      ...legacy,
      mediaKind: 'video',
    })
    expect(sanitizeWorkflowNodeRun({ ...legacy, mediaKind: 'audio' })).toBeUndefined()
  })

  it('uses a generation node inline prompt when no legacy prompt edge is connected', () => {
    const inline = 'Describe a quiet cinematic morning in Shanghai.'
    const workflow: WorkflowDocument = {
      ...document,
      nodes: document.nodes
        .filter((node) => node.type !== 'prompt')
        .map((node) => (node.type === 'video_generation' ? { ...node, data: { ...node.data, prompt: inline } } : node)),
      edges: document.edges.filter((edge) => edge.targetHandle !== 'prompt'),
    }
    const compiled = compileWorkflowVideoRequest(workflow, 'video-1', {
      conversationId: 'inline-prompt',
    })
    expect(compiled.snapshot.promptNodeId).toBe('video-1')
    expect(compiled.snapshot.prompt).toBe(inline)
    expect(compiled.request.prompt).toBe(inline)
  })

  it('preserves both legacy fingerprint goldens and rejects unknown document node kinds', () => {
    expect(compileWorkflowVideoRequest(document, 'video-1', { conversationId: 'compatibility' }).inputFingerprint).toBe(
      'workflow-input-v1-f2f11508',
    )
    expect(
      compileWorkflowVideoRequest(buildMixedMediaWorkflow(), 'video-1', {
        conversationId: 'compatibility',
      }).inputFingerprint,
    ).toBe('workflow-input-v1-c1f45224')

    const unknownNode = {
      ...document,
      nodes: [
        ...document.nodes,
        {
          id: 'future-node',
          type: 'future_image_kind',
          position: { x: 0, y: 0 },
          data: {},
        },
      ],
    }
    expect(sanitizeWorkflowDocument(unknownNode)).toBeUndefined()
    const validation = validateWorkflowDocument(unknownNode)
    expect(validation.ok ? [] : validation.issues.map((issue) => issue.code)).toContain('invalid_node')
  })
})

describe('catalog-backed video workflow compatibility', () => {
  it('sanitizes a catalog video node that uses smart duration', () => {
    const smartDurationWorkflow: WorkflowDocument = {
      ...document,
      nodes: document.nodes.map((node) =>
        node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                modelConfigId: 'catalog-video-model-a',
                duration: -1,
              },
            }
          : node,
      ),
    }

    expect(sanitizeWorkflowDocument(smartDurationWorkflow)).toEqual(withMigratedEdgeBindings(smartDurationWorkflow))
  })

  it('sanitizes a catalog video run that uses smart duration', () => {
    const smartDurationWorkflow: WorkflowDocument = {
      ...document,
      nodes: document.nodes.map((node) =>
        node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                modelConfigId: 'catalog-video-model-a',
                duration: -1,
              },
            }
          : node,
      ),
    }
    const compiled = compileWorkflowVideoRequest(smartDurationWorkflow, 'video-1', {
      conversationId: 'smart-duration',
      providerProfileFingerprint: 'workflow-catalog-provider-v1-fingerprint',
    })
    const run: WorkflowVideoNodeRun = {
      mediaKind: 'video',
      id: 'smart-duration-run',
      commandId: 'smart-duration-command',
      workflowId: smartDurationWorkflow.id,
      nodeId: 'video-1',
      status: 'queued',
      inputSnapshot: compiled.snapshot,
      inputFingerprint: compiled.inputFingerprint,
      request: compiled.request,
      createdAt: now,
      updatedAt: now,
    }

    expect(sanitizeWorkflowNodeRun(run)).toEqual(run)
  })

  it('preserves a video model configuration identity in compiled request and snapshot', () => {
    const catalogWorkflow: WorkflowDocument = {
      ...document,
      nodes: document.nodes.map((node) =>
        node.type === 'video_generation'
          ? { ...node, data: { ...node.data, modelConfigId: 'catalog-video-model-a' } }
          : node,
      ),
    }

    const compiled = compileWorkflowVideoRequest(catalogWorkflow, 'video-1', { conversationId: 'catalog' })

    expect(compiled.request).toMatchObject({ modelConfigId: 'catalog-video-model-a' })
    expect(compiled.snapshot).toMatchObject({ modelConfigId: 'catalog-video-model-a' })
    expect(sanitizeWorkflowDocument(catalogWorkflow)).toMatchObject({
      nodes: expect.arrayContaining([
        expect.objectContaining({
          id: 'video-1',
          data: expect.objectContaining({ modelConfigId: 'catalog-video-model-a' }),
        }),
      ]),
    })
  })

  it('sanitizes an explicit video run with catalog identity and credential-free routing', () => {
    const catalogWorkflow: WorkflowDocument = {
      ...document,
      nodes: document.nodes.map((node) =>
        node.type === 'video_generation'
          ? { ...node, data: { ...node.data, modelConfigId: 'catalog-video-model-a' } }
          : node,
      ),
    }
    const compiled = compileWorkflowVideoRequest(catalogWorkflow, 'video-1', {
      conversationId: 'catalog',
      providerProfileFingerprint: 'workflow-catalog-provider-v1-fingerprint',
    })
    const inputSnapshot: WorkflowInputSnapshot = {
      ...compiled.snapshot,
      routingSnapshot: {
        providerProfileId: 'provider-a',
        providerBaseUrl: 'https://provider-a.example.test/v1',
        protocol: 'volcengine-seedance',
        upstreamModel: compiled.request.model,
        legacyProvider: 'hoodmagic',
      },
    }
    const run: WorkflowVideoNodeRun = {
      mediaKind: 'video',
      id: 'catalog-run-1',
      commandId: 'catalog-command-1',
      workflowId: catalogWorkflow.id,
      nodeId: 'video-1',
      status: 'queued',
      inputSnapshot,
      inputFingerprint: getWorkflowInputFingerprint(inputSnapshot),
      request: compiled.request,
      createdAt: now,
      updatedAt: now,
    }

    expect(sanitizeWorkflowNodeRun(run)).toEqual(run)
  })
})
