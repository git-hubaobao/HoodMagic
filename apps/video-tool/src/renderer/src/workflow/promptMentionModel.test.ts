import { describe, expect, it, vi } from 'vitest'

import {
  compareWorkflowReferenceEdges,
  createPrimaryWorkflow,
  encodeWorkflowAssetMention,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowImageAssetNode,
  type WorkflowReferenceAssetNode,
  type WorkflowVideoGenerationNode,
} from '@hoodmagic/video-core'

import {
  bindPromptAssetMention,
  findPromptMentionQuery,
  getPromptMentionCandidates,
  insertPromptMention,
  queryPromptMentionCandidates,
  type PromptMentionCandidate,
} from './promptMentionModel'
import * as promptMentionModel from './promptMentionModel'
import { WORKFLOW_CAPACITY } from './workflowCapacity'

const createdAt = '2026-07-13T00:00:00.000Z'

const imageNode = (id: string, assetId: string, name = assetId): WorkflowImageAssetNode => ({
  id,
  type: 'image_asset',
  position: { x: 0, y: 0 },
  data: {
    assetId,
    assetUrl: `asset://${assetId}`,
    publicUrl: `https://cdn.example.com/${id}.png`,
    previewUrl: `https://preview.example.com/${id}.png`,
    name,
    status: 'Active',
    namespace: 'hoodmagic',
  },
})

const assetNode = (
  id: string,
  assetId: string,
  mediaType: 'Image' | 'Video' | 'Audio',
  name = assetId,
  status: WorkflowReferenceAssetNode['data']['status'] = 'Active',
): WorkflowReferenceAssetNode => ({
  id,
  type: mediaType === 'Image' ? 'image_asset' : mediaType === 'Video' ? 'video_asset' : 'audio_asset',
  position: { x: 0, y: 0 },
  data: {
    assetId,
    assetUrl: `asset://${assetId}`,
    publicUrl: `https://cdn.example.com/${id}`,
    previewUrl: `https://preview.example.com/${id}`,
    name,
    status,
    namespace: 'hoodmagic',
  },
})

const videoNode = (id: string): WorkflowVideoGenerationNode => {
  const workflow = createPrimaryWorkflow('mention-fixture', createdAt)
  const starter = workflow.nodes.find((node) => node.type === 'video_generation')
  if (!starter || starter.type !== 'video_generation') {
    throw new Error('Missing starter video fixture.')
  }
  return {
    ...structuredClone(starter),
    id,
    position: { x: id === 'video-1' ? 400 : 800, y: 120 },
  }
}

const promptEdge = (videoNodeId: string): WorkflowEdge => ({
  id: `edge-prompt-1-${videoNodeId}`,
  sourceNodeId: 'prompt-1',
  sourceHandle: 'text',
  targetNodeId: videoNodeId,
  targetHandle: 'prompt',
  order: 0,
})

const referenceEdge = (id: string, imageNodeId: string, videoNodeId: string, order: number): WorkflowEdge => ({
  id,
  sourceNodeId: imageNodeId,
  sourceHandle: 'image',
  targetNodeId: videoNodeId,
  targetHandle: 'referenceImages',
  order,
})

const mediaReferenceEdge = (
  id: string,
  assetNodeId: string,
  videoNodeId: string,
  order: number,
  mediaType: 'Image' | 'Video' | 'Audio',
): WorkflowEdge => ({
  id,
  sourceNodeId: assetNodeId,
  sourceHandle: mediaType === 'Image' ? 'image' : mediaType === 'Video' ? 'video' : 'audio',
  targetNodeId: videoNodeId,
  targetHandle:
    mediaType === 'Image' ? 'referenceImages' : mediaType === 'Video' ? 'referenceVideos' : 'referenceAudios',
  order,
})

const workflowWith = (nodes: WorkflowDocument['nodes'], edges: WorkflowDocument['edges']): WorkflowDocument => {
  const base = createPrimaryWorkflow('mention-fixture', createdAt)
  const prompt = base.nodes.find((node) => node.type === 'prompt')
  if (!prompt || prompt.type !== 'prompt') {
    throw new Error('Missing starter prompt fixture.')
  }
  return {
    ...base,
    nodes: [structuredClone(prompt), ...nodes],
    edges,
  }
}

const duplicateNameCandidates: PromptMentionCandidate[] = [
  {
    assetId: 'asset-a',
    assetNodeId: 'image-1',
    imageNodeId: 'image-1',
    mediaType: 'Image',
    targetHandle: 'referenceImages',
    connected: false,
    name: 'Alice',
    thumbnailUrl: 'https://preview.example.com/image-1.png',
    consumerCount: 1,
    consumerReferences: [],
  },
  {
    assetId: 'asset-b',
    assetNodeId: 'image-2',
    imageNodeId: 'image-2',
    mediaType: 'Image',
    targetHandle: 'referenceImages',
    connected: false,
    name: 'Alice',
    thumbnailUrl: 'https://preview.example.com/image-2.png',
    consumerCount: 1,
    consumerReferences: [],
  },
]

describe('prompt mention model', () => {
  it('returns precise Image, Video, and Audio candidates with stable node ids and handles', () => {
    const workflow = workflowWith(
      [
        videoNode('video-1'),
        videoNode('video-2'),
        assetNode('image-1', 'asset-image', 'Image', 'Image ref'),
        assetNode('video-ref-1', 'asset-video', 'Video', 'Video ref'),
        assetNode('audio-1', 'asset-audio', 'Audio', 'Audio ref'),
      ],
      [
        promptEdge('video-1'),
        promptEdge('video-2'),
        mediaReferenceEdge('edge-image-1', 'image-1', 'video-1', 0, 'Image'),
        mediaReferenceEdge('edge-image-2', 'image-1', 'video-2', 0, 'Image'),
        mediaReferenceEdge('edge-video-1', 'video-ref-1', 'video-1', 0, 'Video'),
        mediaReferenceEdge('edge-audio-1', 'audio-1', 'video-1', 0, 'Audio'),
      ],
    )

    expect(
      getPromptMentionCandidates(workflow, 'prompt-1').map((candidate) => ({
        assetNodeId: candidate.assetNodeId,
        assetId: candidate.assetId,
        mediaType: candidate.mediaType,
        targetHandle: candidate.targetHandle,
        connected: candidate.connected,
        references: candidate.consumerReferences.map((reference) => reference.referenceNumber),
      })),
    ).toEqual([
      {
        assetNodeId: 'audio-1',
        assetId: 'asset-audio',
        mediaType: 'Audio',
        targetHandle: 'referenceAudios',
        connected: false,
        references: [1],
      },
      {
        assetNodeId: 'image-1',
        assetId: 'asset-image',
        mediaType: 'Image',
        targetHandle: 'referenceImages',
        connected: true,
        references: [1, 1],
      },
      {
        assetNodeId: 'video-ref-1',
        assetId: 'asset-video',
        mediaType: 'Video',
        targetHandle: 'referenceVideos',
        connected: false,
        references: [1],
      },
    ])
  })

  it.each([
    ['Image', 'referenceImages', 'image'],
    ['Video', 'referenceVideos', 'video'],
    ['Audio', 'referenceAudios', 'audio'],
  ] as const)(
    'binds one stable %s marker and fans out the exact media edge atomically',
    (mediaType, targetHandle, sourceHandle) => {
      const source = assetNode(`${mediaType.toLowerCase()}-source`, `asset-${mediaType.toLowerCase()}`, mediaType)
      const workflow = workflowWith(
        [videoNode('video-1'), videoNode('video-2'), source],
        [
          promptEdge('video-1'),
          promptEdge('video-2'),
          mediaReferenceEdge('edge-source-video-1', source.id, 'video-1', 0, mediaType),
        ],
      )
      const candidate = getPromptMentionCandidates(workflow, 'prompt-1')[0]!
      const marker = encodeWorkflowAssetMention(source.data.assetId)
      const result = bindPromptAssetMention(workflow, 'prompt-1', candidate, `Use ${marker} twice ${marker}`)
      const matching = result.edges.filter(
        (edge) => edge.sourceNodeId === source.id && edge.targetHandle === targetHandle,
      )

      expect(matching).toHaveLength(2)
      expect(matching.map((edge) => [edge.targetNodeId, edge.sourceHandle, edge.order])).toEqual([
        ['video-1', sourceHandle, 0],
        ['video-2', sourceHandle, 0],
      ])
      expect(matching.filter((edge) => edge.targetNodeId === 'video-1')).toHaveLength(1)
      expect(matching.filter((edge) => edge.targetNodeId === 'video-2')).toHaveLength(1)
      expect(promptText(result, 'prompt-1')).toBe(`Use ${marker} twice ${marker}`)
    },
  )

  it('finds the active @ query at a serialized caret offset', () => {
    expect(findPromptMentionQuery('让 @角色', 5)).toEqual({ start: 2, end: 5, text: '角色' })
    expect(findPromptMentionQuery('ordinary @Alice text', 20)).toBeUndefined()
  })

  it('inserts only a stable marker and returns the next caret offset', () => {
    const query = { start: 2, end: 5, text: '角色' }
    const result = insertPromptMention('让 @角色 走路', query, 'asset:/角色 A')
    const marker = encodeWorkflowAssetMention('asset:/角色 A')

    expect(result.value).toBe(`让 ${marker} 走路`)
    expect(result.caretOffset).toBe(2 + marker.length)
  })

  it('filters duplicate display names without collapsing stable ids', () => {
    const result = queryPromptMentionCandidates(duplicateNameCandidates, 'alice')

    expect(result.map((item) => item.assetId)).toEqual(['asset-a', 'asset-b'])
    expect(queryPromptMentionCandidates(duplicateNameCandidates, 'ASSET-B').map((item) => item.assetId)).toEqual([
      'asset-b',
    ])
  })

  it('chooses one deterministic canonical image node for duplicate asset ids', () => {
    const duplicateAssetNodeWorkflow = workflowWith(
      [
        videoNode('video-2'),
        videoNode('video-1'),
        imageNode('image-1', 'asset-a', 'Alice later'),
        imageNode('image-2', 'asset-a', 'Alice canonical'),
      ],
      [
        promptEdge('video-2'),
        promptEdge('video-1'),
        referenceEdge('edge-image-1-video-2', 'image-1', 'video-2', 0),
        referenceEdge('edge-image-2-video-1', 'image-2', 'video-1', 4),
      ],
    )

    const [candidate] = getPromptMentionCandidates(duplicateAssetNodeWorkflow, 'prompt-1')

    expect(candidate).toMatchObject({
      assetId: 'asset-a',
      imageNodeId: 'image-2',
      name: 'Alice canonical',
      thumbnailUrl: 'https://preview.example.com/image-2.png',
      consumerCount: 2,
    })
    expect(
      candidate?.consumerReferences.map((reference) => [
        reference.videoNodeId,
        reference.edgeId,
        reference.referenceNumber,
      ]),
    ).toEqual([
      ['video-1', 'edge-image-2-video-1', 1],
      ['video-2', 'edge-image-1-video-2', 1],
    ])
  })

  it('marks a candidate connected to only some prompt consumers as partial', () => {
    type GetBindingState = (
      candidate: PromptMentionCandidate & { consumerCount: number },
    ) => 'bound' | 'partial' | 'broken'
    const getBindingState = (
      promptMentionModel as typeof promptMentionModel & {
        getPromptMentionBindingState?: GetBindingState
      }
    ).getPromptMentionBindingState
    expect(getBindingState).toBeTypeOf('function')
    if (!getBindingState) {
      return
    }

    const partial = {
      ...duplicateNameCandidates[0]!,
      consumerCount: 2,
      consumerReferences: [
        { videoNodeId: 'video-1', edgeId: 'edge-image-1', referenceNumber: 1 },
        { videoNodeId: 'video-1', edgeId: 'edge-image-1-duplicate', referenceNumber: 2 },
      ],
    }
    const disconnected = { ...partial, consumerReferences: [] }

    expect(getBindingState(partial)).toBe('partial')
    expect(getBindingState(disconnected)).toBe('broken')
  })

  it('renders prompt markers as current labels without exposing missing stable markers', () => {
    type GetDisplayText = (
      value: string,
      candidates: readonly (PromptMentionCandidate & { consumerCount: number })[],
      language: 'zh' | 'en',
    ) => string
    const getDisplayText = (
      promptMentionModel as typeof promptMentionModel & {
        getPromptDisplayText?: GetDisplayText
      }
    ).getPromptDisplayText
    expect(getDisplayText).toBeTypeOf('function')
    if (!getDisplayText) {
      return
    }

    const value = `Use ${encodeWorkflowAssetMention('asset-a')} then ${encodeWorkflowAssetMention('missing')}`
    const display = getDisplayText(value, duplicateNameCandidates, 'en')

    expect(display).toBe('Use @Alice then @asset-…')
    expect(display).not.toContain('hoodmagic:asset')
  })

  it.each([
    [
      'disconnected',
      (workflow: WorkflowDocument) => ({
        ...workflow,
        edges: workflow.edges.filter((edge) => edge.sourceNodeId !== 'video-source'),
      }),
    ],
    [
      'inactive',
      (workflow: WorkflowDocument) => ({
        ...workflow,
        nodes: workflow.nodes.map((node) =>
          node.id === 'video-source' && node.type === 'video_asset'
            ? { ...node, data: { ...node.data, status: 'Failed' as const } }
            : node,
        ),
      }),
    ],
    [
      'deleted',
      (workflow: WorkflowDocument) => ({
        ...workflow,
        nodes: workflow.nodes.filter((node) => node.id !== 'video-source'),
        edges: workflow.edges.filter((edge) => edge.sourceNodeId !== 'video-source'),
      }),
    ],
  ] as const)(
    'keeps a %s stable-id mention visibly broken without substituting a same-name asset',
    (_state, breakReference) => {
      const source = assetNode('video-source', 'asset-original', 'Video', 'Same name')
      const replacement = assetNode('video-replacement', 'asset-replacement', 'Video', 'Same name')
      const healthy = workflowWith(
        [videoNode('video-1'), source, replacement],
        [
          promptEdge('video-1'),
          mediaReferenceEdge('edge-original', source.id, 'video-1', 0, 'Video'),
          mediaReferenceEdge('edge-replacement', replacement.id, 'video-1', 1, 'Video'),
        ],
      )
      const staleCandidate = getPromptMentionCandidates(healthy, 'prompt-1').find(
        (candidate) => candidate.assetId === source.data.assetId,
      )!
      const marker = encodeWorkflowAssetMention(source.data.assetId)
      const withMention: WorkflowDocument = {
        ...healthy,
        nodes: healthy.nodes.map((node) =>
          node.id === 'prompt-1' && node.type === 'prompt'
            ? { ...node, data: { ...node.data, text: `Use ${marker}` } }
            : node,
        ),
      }
      const broken = breakReference(withMention)
      const before = structuredClone(broken)
      const candidates = getPromptMentionCandidates(broken, 'prompt-1')

      expect(candidates.some((candidate) => candidate.assetId === source.data.assetId)).toBe(false)
      expect(candidates.some((candidate) => candidate.assetId === replacement.data.assetId)).toBe(true)
      expect(promptText(broken, 'prompt-1')).toBe(`Use ${marker}`)
      expect(promptMentionModel.getPromptDisplayText(`Use ${marker}`, candidates, 'en')).toBe('Use @asset-…')
      expect(() => bindPromptAssetMention(broken, 'prompt-1', staleCandidate, `Use ${marker}`, 'en')).toThrow()
      expect(broken).toEqual(before)
    },
  )

  it('binds one selected candidate to every current prompt consumer in one document', () => {
    const twoConsumerWorkflow = workflowWith(
      [videoNode('video-1'), videoNode('video-2'), imageNode('image-1', 'asset-a', 'Alice')],
      [promptEdge('video-1'), promptEdge('video-2'), referenceEdge('edge-image-1-video-1', 'image-1', 'video-1', 0)],
    )
    const before = structuredClone(twoConsumerWorkflow)
    const candidate = getPromptMentionCandidates(twoConsumerWorkflow, 'prompt-1')[0]!
    const nextText = `Use ${encodeWorkflowAssetMention(candidate.assetId)}`

    const result = bindPromptAssetMention(twoConsumerWorkflow, 'prompt-1', candidate, nextText)

    expect(referenceAssetIds(result, 'video-1')).toEqual(['asset-a'])
    expect(referenceAssetIds(result, 'video-2')).toEqual(['asset-a'])
    expect(promptText(result, 'prompt-1')).toBe(nextText)
    expect(twoConsumerWorkflow).toEqual(before)
  })

  it('routes mention fan-out capacity through the neutral workflow authority', () => {
    const workflow = workflowWith(
      [videoNode('video-1'), videoNode('video-2'), imageNode('image-1', 'asset-a', 'Alice')],
      [promptEdge('video-1'), promptEdge('video-2'), referenceEdge('edge-image-1-video-1', 'image-1', 'video-1', 0)],
    )
    const candidate = getPromptMentionCandidates(workflow, 'prompt-1')[0]!
    const sentinel = new Error('neutral mention capacity sentinel')
    const assert = vi.spyOn(WORKFLOW_CAPACITY, 'assert').mockImplementation(() => {
      throw sentinel
    })

    expect(() =>
      bindPromptAssetMention(workflow, 'prompt-1', candidate, `Use ${encodeWorkflowAssetMention(candidate.assetId)}`),
    ).toThrow(sentinel)
    assert.mockRestore()
  })

  it('fails atomically when one fan-out consumer is already at nine references', () => {
    const fullBranchImages = Array.from({ length: 9 }, (_, index) =>
      imageNode(`image-full-${index}`, `asset-full-${index}`),
    )
    const fullBranchWorkflow = workflowWith(
      [videoNode('video-1'), videoNode('video-2'), imageNode('image-1', 'asset-a', 'Alice'), ...fullBranchImages],
      [
        promptEdge('video-1'),
        promptEdge('video-2'),
        referenceEdge('edge-image-1-video-1', 'image-1', 'video-1', 0),
        ...fullBranchImages.map((node, index) => referenceEdge(`edge-full-${index}`, node.id, 'video-2', index)),
      ],
    )
    const before = structuredClone(fullBranchWorkflow)
    const candidate = getPromptMentionCandidates(fullBranchWorkflow, 'prompt-1')[0]!

    expect(() =>
      bindPromptAssetMention(
        fullBranchWorkflow,
        'prompt-1',
        candidate,
        `Use ${encodeWorkflowAssetMention(candidate.assetId)}`,
      ),
    ).toThrow(/9/)
    expect(fullBranchWorkflow).toEqual(before)
  })

  it.each([
    ['Video', 'video', /3 reference videos/i],
    ['Audio', 'audio', /3 reference audio clips/i],
  ] as const)(
    'fails %s fan-out atomically with a type-specific limit when one consumer is already at three',
    (mediaType, idPrefix, expectedMessage) => {
      const candidateNode = assetNode(
        `${idPrefix}-candidate`,
        `asset-${idPrefix}-candidate`,
        mediaType,
        `Candidate ${idPrefix}`,
      )
      const fullAssets = Array.from({ length: 3 }, (_, index) =>
        assetNode(`${idPrefix}-full-${index}`, `asset-${idPrefix}-full-${index}`, mediaType),
      )
      const workflow = workflowWith(
        [videoNode('video-1'), videoNode('video-2'), candidateNode, ...fullAssets],
        [
          promptEdge('video-1'),
          promptEdge('video-2'),
          mediaReferenceEdge('edge-candidate-video-1', candidateNode.id, 'video-1', 0, mediaType),
          ...fullAssets.map((node, index) =>
            mediaReferenceEdge(`edge-full-${idPrefix}-${index}`, node.id, 'video-2', index, mediaType),
          ),
        ],
      )
      const before = structuredClone(workflow)
      const candidate = getPromptMentionCandidates(workflow, 'prompt-1').find(
        (item) => item.assetId === candidateNode.data.assetId,
      )!

      expect(() =>
        bindPromptAssetMention(
          workflow,
          'prompt-1',
          candidate,
          `Use ${encodeWorkflowAssetMention(candidate.assetId)}`,
          'en',
        ),
      ).toThrow(expectedMessage)
      expect(workflow).toEqual(before)
    },
  )

  it('rejects a duplicate stable-id fan-out atomically before changing prompt text or edges', () => {
    const source = assetNode('video-source', 'asset-video-shared', 'Video', 'Candidate video')
    const duplicateA = assetNode('video-duplicate-a', source.data.assetId, 'Video', 'Duplicate A')
    const duplicateB = assetNode('video-duplicate-b', source.data.assetId, 'Video', 'Duplicate B')
    const workflow = workflowWith(
      [videoNode('video-1'), videoNode('video-2'), source, duplicateA, duplicateB],
      [
        promptEdge('video-1'),
        promptEdge('video-2'),
        mediaReferenceEdge('edge-source-video-1', source.id, 'video-1', 0, 'Video'),
        mediaReferenceEdge('edge-duplicate-a', duplicateA.id, 'video-2', 0, 'Video'),
        mediaReferenceEdge('edge-duplicate-b', duplicateB.id, 'video-2', 1, 'Video'),
      ],
    )
    const before = structuredClone(workflow)
    const candidate = getPromptMentionCandidates(workflow, 'prompt-1').find((item) => item.assetNodeId === source.id)!
    const marker = encodeWorkflowAssetMention(source.data.assetId)

    expect(() => bindPromptAssetMention(workflow, 'prompt-1', candidate, `Use ${marker}`, 'en')).toThrow(
      /duplicate references/i,
    )
    expect(workflow).toEqual(before)
    expect(promptText(workflow, 'prompt-1')).not.toContain(marker)
  })
})

const referenceAssetIds = (workflow: WorkflowDocument, videoNodeId: string): string[] =>
  workflow.edges
    .filter((edge) => edge.targetNodeId === videoNodeId && edge.targetHandle === 'referenceImages')
    .sort(compareWorkflowReferenceEdges)
    .map((edge) => {
      const node = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
      if (!node || node.type !== 'image_asset') {
        throw new Error(`Missing image fixture for ${edge.id}.`)
      }
      return node.data.assetId
    })

const promptText = (workflow: WorkflowDocument, promptNodeId: string): string | undefined => {
  const node = workflow.nodes.find((candidate) => candidate.id === promptNodeId)
  return node?.type === 'prompt' ? node.data.text : undefined
}
