import { readFileSync } from 'node:fs'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { ImageProviderProfilePublicDto } from '@hoodmagic/image-core'

import {
  type AssetItem,
  createPrimaryWorkflow,
  encodeWorkflowAssetMention,
  getReferenceMediaLimit,
  isWorkflowRunInputReference,
  reduceCanvasOperations,
  type CanvasOperation,
  type WorkflowDocument,
  type WorkflowImageNodeRun,
  type WorkflowNodeRun,
  type WorkflowVideoNodeRun,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/video'
import * as canvasCommandModel from './canvasCommandModel'
import * as canvasModel from './canvasModel'
import {
  addAssetNode,
  addAudioGenerationNode,
  addEmptyAssetNode,
  addImageAssetNode,
  addImageGenerationNode,
  addTextGenerationNode,
  addVideoGenerationNode,
  bindAssetToNode,
  canConnectWorkflowNodes,
  connectWorkflowNodes,
  createAudioResultNodeFromGenerationArtifact,
  createImageResultNodeFromGenerationArtifact,
  createVideoResultNode,
  duplicateVideoBranch,
  getRetryRunDisabledReason,
  insertAndConnectReferenceAsset,
  removeWorkflowNode,
  cleanupWorkflowGroupIds,
  reorderWorkflowReference,
  setWorkflowEdgeBinding,
  WorkflowAutosaveQueue,
} from './canvasModel'
import { commitHistory, createHistory, redoHistory, undoHistory } from './history'
import { WORKFLOW_CAPACITY } from './workflowCapacity'

const createdAt = '2026-07-12T00:00:00.000Z'
const canvasModelSource = readFileSync(new URL('./canvasModel.ts', import.meta.url), 'utf8')
const canvasRuntimeModelSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfaceRuntimeModel.ts', import.meta.url),
  'utf8',
)
const canvasPresentationSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasSurfacePresentation.ts', import.meta.url),
  'utf8',
)
const canvasCommandDispatcherSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasCommandDispatcher.ts', import.meta.url),
  'utf8',
)
const canvasStageKeyboardActionsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasStageKeyboardActions.ts', import.meta.url),
  'utf8',
)
const canvasFlowStageSource = readFileSync(
  new URL('../features/canvas/components/CanvasFlowStage.tsx', import.meta.url),
  'utf8',
)
const canvasFlowStagePropsSource = readFileSync(
  new URL('../features/canvas/hooks/useCanvasFlowStageProps.ts', import.meta.url),
  'utf8',
)

const createWorkflow = (): WorkflowDocument => createPrimaryWorkflow('project-1', createdAt)

const configuredVideoCatalog = (): ProviderRuntimeCatalogPublicDto => ({
  schemaVersion: 1,
  models: [
    {
      modelConfigId: 'configured-text-to-video-route',
      mediaKind: 'video',
      display: { groupLabel: 'Configured video provider', modelLabel: 'Configured text-to-video model' },
      capabilities: {
        supportedResolutions: ['720p'],
        supportedRatios: ['16:9'],
        durationMin: 5,
        durationMax: 10,
        allowSmartDuration: false,
        supportsAudio: true,
        supportsWebSearch: false,
        supportsLastFrame: false,
        supportsOmniReference: false,
        supportsFirstFrame: false,
        supportsFirstLastFrame: false,
      },
      readiness: 'ready',
      surfaces: { chat: 'ready', canvas: 'ready' },
    },
  ],
  retiredModels: [],
  defaults: { video: 'configured-text-to-video-route' },
})

const createConfiguredWorkflow = (): WorkflowDocument => {
  const catalog = configuredVideoCatalog()
  const configuredModel = catalog.models[0]
  const workflow = createWorkflow()
  if (!configuredModel || configuredModel.mediaKind !== 'video') {
    throw new Error('Configured video test catalog is invalid.')
  }
  return {
    ...workflow,
    nodes: workflow.nodes.map((node) =>
      node.type === 'video_generation'
        ? {
            ...node,
            data: {
              ...node.data,
              model: configuredModel.display.modelLabel,
              modelConfigId: configuredModel.modelConfigId,
              resolution: configuredModel.capabilities.supportedResolutions[0] ?? node.data.resolution,
              ratio: configuredModel.capabilities.supportedRatios[0] ?? node.data.ratio,
              duration: configuredModel.capabilities.durationMin,
              generateAudio: configuredModel.capabilities.supportsAudio,
              enableWebSearch: configuredModel.capabilities.supportsWebSearch,
            },
          }
        : node,
    ),
  }
}

const activeImage = (id: string): AssetItem => ({
  id,
  name: `Reference ${id}`,
  assetUrl: `asset://${id}`,
  url: `https://cdn.example.com/${id}.png`,
  assetType: 'Image',
  status: 'Active',
  sourceType: 'remote',
})

const activeAsset = (
  id: string,
  assetType: AssetItem['assetType'],
  status: AssetItem['status'] = 'Active',
): AssetItem => ({
  id,
  name: `${assetType} ${id}`,
  assetUrl: `asset://${id}`,
  url: `https://cdn.example.com/${id}`,
  assetType,
  status,
  sourceType: 'remote',
})

const fillStarterPrompt = (workflow: WorkflowDocument, text = 'A quiet city at dawn'): WorkflowDocument => ({
  ...workflow,
  nodes: workflow.nodes.map((node) =>
    node.id === 'prompt-1' && node.type === 'prompt' ? { ...node, data: { ...node.data, text } } : node,
  ),
})

const pinnedSelection = (runId: string, artifactId: string, submissionSequence = 0) => ({
  policy: 'pinned' as const,
  runId,
  artifactId,
  acceptedAt: '2026-07-12T00:00:01.000Z',
  submissionSequence,
  availability: 'available' as const,
  hasNewerVersion: false,
})

const referenceHandles = {
  Image: { sourceHandle: 'image', targetHandle: 'referenceImages' },
  Video: { sourceHandle: 'video', targetHandle: 'referenceVideos' },
  Audio: { sourceHandle: 'audio', targetHandle: 'referenceAudios' },
} as const

const addConnectedReference = (
  workflow: WorkflowDocument,
  mediaType: keyof typeof referenceHandles,
  assetId: string,
): { workflow: WorkflowDocument; nodeId: string } => {
  const withAsset = addAssetNode(workflow, activeAsset(assetId, mediaType), { x: 20, y: 300 })
  const node = withAsset.nodes[withAsset.nodes.length - 1]
  if (!node) {
    throw new Error(`Missing ${mediaType} test node.`)
  }
  const handles = referenceHandles[mediaType]
  return {
    workflow: connectWorkflowNodes(withAsset, {
      sourceNodeId: node.id,
      sourceHandle: handles.sourceHandle,
      targetNodeId: 'video-1',
      targetHandle: handles.targetHandle,
    }),
    nodeId: node.id,
  }
}

const referenceAssetIds = (workflow: WorkflowDocument, videoNodeId: string): string[] =>
  workflow.edges
    .filter((edge) => edge.targetNodeId === videoNodeId && edge.targetHandle === 'referenceImages')
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
    .map((edge) => {
      const node = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
      if (!node || node.type !== 'image_asset') {
        throw new Error(`Missing image fixture for ${edge.id}.`)
      }
      return node.data.assetId
    })

const referenceAssetIdsForMedia = (
  workflow: WorkflowDocument,
  videoNodeId: string,
  mediaType: keyof typeof referenceHandles,
): string[] => {
  const { targetHandle } = referenceHandles[mediaType]
  return workflow.edges
    .filter((edge) => edge.targetNodeId === videoNodeId && edge.targetHandle === targetHandle)
    .sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
    .map((edge) => {
      const node = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
      if (!node || (node.type !== 'image_asset' && node.type !== 'video_asset' && node.type !== 'audio_asset')) {
        throw new Error(`Missing ${mediaType} fixture for ${edge.id}.`)
      }
      return node.data.assetId
    })
}

const successfulRun = (): WorkflowVideoNodeRun => ({
  id: 'run-1',
  commandId: 'command-1',
  workflowId: 'workflow-project-1-primary',
  nodeId: 'video-1',
  status: 'succeeded',
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'A quiet city at dawn',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: 'provider-v1',
    model: 'doubao-seedance-2-0-260128',
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
    enableWebSearch: false,
    watermark: false,
    returnLastFrame: false,
  },
  inputFingerprint: 'input-v1',
  request: {
    provider: 'hoodmagic',
    model: 'doubao-seedance-2-0-260128',
    prompt: 'A quiet city at dawn',
    mode: 'text_only',
    content: [{ type: 'text', text: 'A quiet city at dawn' }],
    resolution: '720p',
    ratio: '16:9',
    duration: 5,
    generateAudio: false,
  },
  taskId: 'task-1',
  output: {
    availability: 'available',
    videoUrl: 'https://cdn.example.com/run-1.mp4',
    localFilePath: 'C:\\videos\\run-1.mp4',
    localFileUrl: 'file:///videos/run-1.mp4',
    createdAt,
  },
  createdAt,
  updatedAt: createdAt,
  completedAt: createdAt,
})

const generatedUpstreamRun = (
  id: string,
  status: WorkflowNodeRun['status'] = 'succeeded',
  runCreatedAt = createdAt,
  videoUrl = `https://cdn.example.com/${id}.mp4`,
): WorkflowVideoNodeRun => ({
  ...successfulRun(),
  id,
  commandId: `command-${id}`,
  status,
  output: {
    availability: 'available',
    videoUrl,
    createdAt: runCreatedAt,
  },
  createdAt: runCreatedAt,
  updatedAt: runCreatedAt,
  completedAt: runCreatedAt,
})

const imageProfile = (overrides: Partial<ImageProviderProfilePublicDto> = {}): ImageProviderProfilePublicDto => ({
  id: 'profile-1',
  name: 'Images',
  adapterKind: 'openai-images-compatible',
  baseUrl: 'https://images.example.com/v1',
  defaultModelConfigId: 'model-1',
  modelConfigs: [
    {
      id: 'model-1',
      label: 'Image model',
      upstreamModel: 'opaque-image-model',
      enabled: true,
      capabilities: { textToImage: true, referenceImage: true, maskedEdit: false },
      supportedSizes: ['1024x1024'],
      supportedQualities: ['high'],
      supportedFormats: ['png'],
      maxOutputCount: 2,
      maxReferenceImages: 2,
    },
  ],
  timeoutMs: 30_000,
  concurrency: 1,
  sendOutputFormat: true,
  sendResponseFormat: true,
  responseFormat: 'url',
  enabled: true,
  hasApiKey: true,
  ...overrides,
})

const imageRun = (
  nodeId: string,
  status: WorkflowImageNodeRun['status'] = 'succeeded',
  inputOverrides: Partial<WorkflowImageNodeRun['inputSnapshot']> = {},
): WorkflowImageNodeRun => ({
  mediaKind: 'image',
  id: `run-${nodeId}`,
  commandId: `command-${nodeId}`,
  workflowId: 'workflow-project-1-primary',
  nodeId,
  status,
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'A quiet city at dawn',
    references: [],
    providerProfileId: 'profile-1',
    modelConfigId: 'model-1',
    size: '1024x1024',
    quality: 'high',
    outputFormat: 'png',
    count: 1,
    ...inputOverrides,
  },
  inputFingerprint: `input-${nodeId}`,
  createdAt,
  updatedAt: createdAt,
  ...(status === 'succeeded' ? { completedAt: createdAt } : {}),
})

describe('canvas workflow model', () => {
  it('cleans a persisted group when deletion leaves one member', () => {
    const workflow = createWorkflow()
    const grouped = {
      ...workflow,
      nodes: workflow.nodes.map((node) => ({ ...node, groupId: 'group-singleton' })),
    }
    const cleaned = cleanupWorkflowGroupIds(grouped.nodes.slice(0, 1))
    expect(cleaned[0]).not.toHaveProperty('groupId')
    const removedId = grouped.nodes[1]?.id
    if (!removedId) throw new Error('Expected a grouped node to remove.')
    expect(removeWorkflowNode(grouped, removedId).nodes[0]).not.toHaveProperty('groupId')
  })
  it('persists the supplied text modelConfigId without inventing a fallback model', () => {
    const withText = addTextGenerationNode(
      createWorkflow(),
      { x: 40, y: 80 },
      {
        modelConfigId: 'text-config',
        providerId: 'provider-openai',
        model: '',
      },
    )
    const text = withText.nodes.find((node) => node.type === 'text_generation')

    expect(text).toMatchObject({
      type: 'text_generation',
      data: {
        prompt: '',
        modelConfigId: 'text-config',
        providerId: 'provider-openai',
        model: '',
        temperature: 0.7,
        maxTokens: 4096,
      },
    })
  })

  it('creates new audio entries as upload-only audio assets and binds matching assets in place', () => {
    let workflow = createWorkflow()
    for (const mediaType of ['Image', 'Video', 'Audio'] as const) {
      workflow = addEmptyAssetNode(workflow, mediaType, { x: 100, y: 200 })
    }
    const placeholders = workflow.nodes.filter(
      (node) => node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset',
    )
    expect(
      placeholders.map((node) => ({
        type: node.type,
        placeholder: node.data.placeholder,
        status: node.data.status,
        assetUrl: node.data.assetUrl,
      })),
    ).toEqual([
      { type: 'image_asset', placeholder: true, status: 'Unknown', assetUrl: '' },
      { type: 'video_asset', placeholder: true, status: 'Unknown', assetUrl: '' },
      { type: 'audio_asset', placeholder: true, status: 'Unknown', assetUrl: '' },
    ])
    expect(workflow.nodes.some((node) => node.type === 'audio_generation')).toBe(false)

    const videoPlaceholder = placeholders.find((node) => node.type === 'video_asset')
    expect(videoPlaceholder).toBeDefined()
    const bound = bindAssetToNode(workflow, videoPlaceholder!.id, activeAsset('bound-video', 'Video'))
    const boundVideo = bound.nodes.find((node) => node.id === videoPlaceholder!.id)
    expect(boundVideo).toMatchObject({
      id: videoPlaceholder!.id,
      type: 'video_asset',
      data: { assetId: 'bound-video', status: 'Active' },
    })
    expect(boundVideo?.data).not.toHaveProperty('placeholder')
    expect(() => bindAssetToNode(workflow, videoPlaceholder!.id, activeAsset('wrong-image', 'Image'))).toThrow()
  })

  it('rebinds unified generation nodes in place without retaining stale output selections', () => {
    let workflow = canvasModel.addImageGenerationNode(
      createWorkflow(),
      { x: 140, y: 220 },
      {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    workflow = addAudioGenerationNode(
      workflow,
      { x: 140, y: 520 },
      {
        modelConfigId: 'audio-config',
        providerId: 'provider-openai',
        model: 'tts-compatible',
        voice: 'voice-one',
        responseFormat: 'mp3',
        speed: 1,
      },
    )
    workflow = {
      ...workflow,
      nodes: workflow.nodes.map((node) => {
        if (node.type === 'image_generation') {
          return {
            ...node,
            data: {
              ...node.data,
              selectedRunId: 'old-image-run',
              selectedOutputId: 'old-image-output',
              selection: pinnedSelection('old-image-run', 'old-image-artifact'),
              stale: true,
            },
          }
        }
        if (node.type === 'video_generation') {
          return {
            ...node,
            data: {
              ...node.data,
              selectedRunId: 'old-video-run',
              selection: pinnedSelection('old-video-run', 'video:old-video-run'),
              stale: true,
            },
          }
        }
        if (node.type === 'audio_generation') {
          return {
            ...node,
            data: { ...node.data, outputAssetId: 'old-audio-output', outputUrl: 'https://old.example.com/audio.mp3' },
          }
        }
        return node
      }),
    }
    const imageNode = workflow.nodes.find((node) => node.type === 'image_generation')
    const audioNode = workflow.nodes.find((node) => node.type === 'audio_generation')
    expect(imageNode).toBeDefined()
    expect(audioNode).toBeDefined()
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: imageNode!.id,
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })
    const originalPositions = new Map(workflow.nodes.map((node) => [node.id, node.position]))
    const originalEdges = structuredClone(workflow.edges)

    workflow = bindAssetToNode(workflow, imageNode!.id, activeAsset('uploaded-image', 'Image'))
    workflow = bindAssetToNode(workflow, 'video-1', activeAsset('uploaded-video', 'Video'))
    workflow = bindAssetToNode(workflow, audioNode!.id, activeAsset('uploaded-audio', 'Audio'))

    const reboundImage = workflow.nodes.find((node) => node.id === imageNode!.id)
    const reboundVideo = workflow.nodes.find((node) => node.id === 'video-1')
    const reboundAudio = workflow.nodes.find((node) => node.id === audioNode!.id)
    expect(reboundImage).toMatchObject({ data: { sourceAsset: { assetId: 'uploaded-image' } } })
    expect(reboundImage?.data).not.toHaveProperty('selectedRunId')
    expect(reboundImage?.data).not.toHaveProperty('selectedOutputId')
    expect(reboundImage?.data).not.toHaveProperty('selection')
    expect(reboundImage?.data).not.toHaveProperty('stale')
    expect(reboundVideo).toMatchObject({
      data: { generationMode: 'reference', sourceAsset: { assetId: 'uploaded-video' } },
    })
    expect(reboundVideo?.data).not.toHaveProperty('selectedRunId')
    expect(reboundVideo?.data).not.toHaveProperty('selection')
    expect(reboundVideo?.data).not.toHaveProperty('stale')
    expect(reboundAudio).toMatchObject({ data: { sourceAsset: { assetId: 'uploaded-audio' } } })
    expect(reboundAudio?.data).not.toHaveProperty('outputAssetId')
    expect(reboundAudio?.data).not.toHaveProperty('outputUrl')
    expect(workflow.nodes.map((node) => node.id)).toEqual([...originalPositions.keys()])
    expect(workflow.nodes.map((node) => node.position)).toEqual(
      workflow.nodes.map((node) => originalPositions.get(node.id)),
    )
    expect(workflow.edges).toEqual(originalEdges)
  })

  it('accepts an uploaded unified image source and generated text output in an image draft', () => {
    let workflow = addTextGenerationNode(
      createWorkflow(),
      { x: 40, y: 80 },
      {
        modelConfigId: 'text-config',
        providerId: 'provider-openai',
        model: 'gpt-compatible',
      },
    )
    workflow = canvasModel.addImageGenerationNode(
      workflow,
      { x: 320, y: 180 },
      {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    workflow = canvasModel.addImageGenerationNode(
      workflow,
      { x: 700, y: 180 },
      {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    const textNode = workflow.nodes.find((node) => node.type === 'text_generation')
    const imageNodes = workflow.nodes.filter((node) => node.type === 'image_generation')
    const source = imageNodes[0]
    const target = imageNodes[1]
    expect(textNode).toBeDefined()
    expect(source).toBeDefined()
    expect(target).toBeDefined()
    workflow = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === textNode!.id && node.type === 'text_generation'
          ? { ...node, data: { ...node.data, documentText: 'Restyle the portrait with soft window light.' } }
          : node,
      ),
    }
    workflow = bindAssetToNode(workflow, source!.id, activeAsset('uploaded-source-image', 'Image'))
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: textNode!.id,
      sourceHandle: 'text',
      targetNodeId: target!.id,
      targetHandle: 'prompt',
    })
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: source!.id,
      sourceHandle: 'image',
      targetNodeId: target!.id,
      targetHandle: 'referenceImages',
    })

    const validation = canvasModel.validateImageGenerationDraft(workflow, target!.id, [], [imageProfile()])
    expect(validation).toEqual(expect.objectContaining({ ok: true, issues: [] }))
    expect(validation.orderedReferenceEdgeIds).toHaveLength(1)
  })

  it('keeps Renderer-created generators outside permanent image and video identity families', () => {
    const videoDefaults = {
      provider: 'hoodmagic' as const,
      modelConfigId: 'test-video-config',
      model: 'video-model',
      resolution: '720p' as const,
      ratio: '16:9' as const,
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
    }
    const imageDefaults = {
      providerProfileId: 'profile-1',
      modelConfigId: 'image-model',
      size: '1024x1024',
      quality: 'auto' as const,
      outputFormat: 'png' as const,
      count: 1,
    }

    let workflow = addVideoGenerationNode(createWorkflow(), { x: 200, y: 100 }, videoDefaults)
    const historicalVideoId = workflow.nodes.at(-1)?.id
    expect(historicalVideoId).toBe('draft-video-1')
    workflow = removeWorkflowNode(workflow, historicalVideoId!)
    workflow = canvasModel.addImageGenerationNode(workflow, { x: 400, y: 100 }, imageDefaults)
    const historicalImageId = workflow.nodes.at(-1)?.id
    expect(historicalImageId).toBe('draft-image-1')
    workflow = removeWorkflowNode(workflow, historicalImageId!)

    const historicalRunNodeIds = new Set([historicalVideoId!, historicalImageId!])
    workflow = addVideoGenerationNode(workflow, { x: 200, y: 240 }, videoDefaults, historicalRunNodeIds)
    const newVideo = workflow.nodes.at(-1)
    workflow = canvasModel.addImageGenerationNode(workflow, { x: 400, y: 240 }, imageDefaults, historicalRunNodeIds)
    const newImage = workflow.nodes.at(-1)
    expect(newVideo?.id).toBe('draft-video-1')
    expect(newImage?.id).toBe('draft-image-1')
    expect(newVideo?.data).not.toHaveProperty('selectedRunId')
    expect(newImage?.data).not.toHaveProperty('selectedRunId')
    expect(newImage?.data).not.toHaveProperty('selectedOutputId')

    const withVideoDuplicate = duplicateVideoBranch(workflow, newVideo!.id, undefined, historicalRunNodeIds)
    const withBothDuplicates = canvasModel.duplicateImageBranch(
      withVideoDuplicate,
      newImage!.id,
      undefined,
      historicalRunNodeIds,
    )
    expect(withBothDuplicates.nodes.some((node) => node.id === 'draft-video-2')).toBe(true)
    expect(withBothDuplicates.nodes.some((node) => node.id === 'draft-image-2')).toBe(true)
  })

  it('creates, duplicates, selects, and pins image-generation output without mutating the source graph', () => {
    const api = canvasModel as typeof canvasModel & {
      addImageGenerationNode?: (...args: any[]) => WorkflowDocument
      duplicateImageBranch?: (...args: any[]) => WorkflowDocument
      selectImageNodeRunOutput?: (...args: any[]) => WorkflowDocument
      createImageResultNodeFromArtifact?: (...args: any[]) => WorkflowDocument
    }
    expect(api.addImageGenerationNode).toBeTypeOf('function')
    expect(api.duplicateImageBranch).toBeTypeOf('function')
    expect(api.selectImageNodeRunOutput).toBeTypeOf('function')
    expect(api.createImageResultNodeFromArtifact).toBeTypeOf('function')
    if (
      !api.addImageGenerationNode ||
      !api.duplicateImageBranch ||
      !api.selectImageNodeRunOutput ||
      !api.createImageResultNodeFromArtifact
    )
      return

    const source = fillStarterPrompt(createWorkflow())
    const withImage = api.addImageGenerationNode(
      source,
      { x: 400, y: 120 },
      {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    const imageNode = withImage.nodes.find((node) => node.type === 'image_generation')
    expect(imageNode).toMatchObject({
      type: 'image_generation',
      position: { x: 400, y: 120 },
      data: { providerProfileId: 'profile-1', modelConfigId: 'model-1', count: 1 },
    })
    expect(source.nodes.some((node) => node.type === 'image_generation')).toBe(false)
    if (!imageNode || imageNode.type !== 'image_generation') return

    const selected: WorkflowDocument = {
      ...withImage,
      nodes: withImage.nodes.map((node) =>
        node.id === imageNode.id && node.type === 'image_generation'
          ? { ...node, data: { ...node.data, selectedRunId: 'image-run-1', selectedOutputId: 'output-1' } }
          : node,
      ),
    }
    const duplicated = api.duplicateImageBranch(selected, imageNode.id)
    const duplicate = duplicated.nodes.at(-1)
    expect(duplicate?.type).toBe('image_generation')
    expect(duplicate?.data).not.toHaveProperty('selectedRunId')
    expect(duplicate?.data).not.toHaveProperty('selectedOutputId')

    const artifact = {
      id: 'artifact-1',
      taskId: 'image-task-1',
      outputId: 'output-1',
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/artifact-1',
      mimeType: 'image/png',
      sizeBytes: 3,
      source: 'provider_base64',
      contentHash: 'a'.repeat(64),
      contentIdentity: 'identity-1',
      promotions: [],
      createdAt,
    } as const
    const run = {
      mediaKind: 'image',
      id: 'image-run-1',
      commandId: 'command-image-1',
      workflowId: withImage.id,
      nodeId: imageNode.id,
      status: 'succeeded',
      taskId: artifact.taskId,
      inputSnapshot: {
        promptNodeId: 'prompt-1',
        prompt: 'A quiet city at dawn',
        references: [],
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
      inputFingerprint: 'image-input-1',
      output: {
        artifacts: [
          {
            source: {
              kind: 'image_node_run',
              workflowId: withImage.id,
              runId: 'image-run-1',
              outputId: artifact.outputId,
              artifactId: artifact.id,
            },
            outputIndex: 0,
            contentHash: artifact.contentHash,
            snapshot: artifact,
          },
        ],
        createdAt,
      },
      createdAt,
      updatedAt: createdAt,
      completedAt: createdAt,
    } as const
    const runSelected = api.selectImageNodeRunOutput(withImage, imageNode.id, run.id, artifact.outputId, [run])
    expect(runSelected.nodes.find((node) => node.id === imageNode.id)?.data).toMatchObject({
      selectedRunId: run.id,
      selectedOutputId: artifact.outputId,
    })
    const pinned = api.createImageResultNodeFromArtifact(withImage, artifact, { x: 720, y: 120 })
    expect(pinned.nodes.at(-1)).toMatchObject({
      type: 'image_result',
      data: { source: { kind: 'image_artifact', artifactId: artifact.id }, snapshot: artifact },
    })
  })

  it('validates the current image draft against the exact model and retains every ordered reference on overflow', () => {
    type ValidateDraft = (
      workflow: WorkflowDocument,
      nodeId: string,
      runs: readonly WorkflowNodeRun[],
      profiles: readonly ImageProviderProfilePublicDto[],
    ) => {
      ok: boolean
      issues: readonly { code: string; current?: number; maximum?: number }[]
      orderedReferenceEdgeIds: readonly string[]
    }
    const validateDraft = (
      canvasModel as typeof canvasModel & {
        validateImageGenerationDraft?: ValidateDraft
      }
    ).validateImageGenerationDraft
    expect(validateDraft).toBeTypeOf('function')
    if (!validateDraft) return

    let workflow = fillStarterPrompt(createWorkflow())
    workflow = canvasModel.addImageGenerationNode(
      workflow,
      { x: 400, y: 320 },
      {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 2,
      },
    )
    const imageNode = workflow.nodes.find((node) => node.type === 'image_generation')
    expect(imageNode?.type).toBe('image_generation')
    if (!imageNode || imageNode.type !== 'image_generation') return

    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: imageNode.id,
      targetHandle: 'prompt',
    })
    for (const assetId of ['draft-ref-a', 'draft-ref-b']) {
      workflow = addImageAssetNode(workflow, activeImage(assetId), { x: 40, y: 320 })
      const source = workflow.nodes.at(-1)
      if (!source) throw new Error('Missing image reference fixture.')
      workflow = connectWorkflowNodes(workflow, {
        sourceNodeId: source.id,
        sourceHandle: 'image',
        targetNodeId: imageNode.id,
        targetHandle: 'referenceImages',
      })
    }
    const referenceEdges = workflow.edges.filter(
      (edge) => edge.targetNodeId === imageNode.id && edge.targetHandle === 'referenceImages',
    )
    const [firstReference, secondReference] = referenceEdges
    if (!firstReference || !secondReference) throw new Error('Missing ordered reference fixtures.')
    workflow = {
      ...workflow,
      edges: workflow.edges.map((edge) =>
        edge.id === firstReference.id
          ? { ...edge, order: 5 }
          : edge.id === secondReference.id
            ? { ...edge, order: 1 }
            : edge,
      ),
    }

    const workflowBefore = structuredClone(workflow)
    const profiles = [imageProfile()]
    const profilesBefore = structuredClone(profiles)
    expect(validateDraft(workflow, imageNode.id, [], profiles)).toEqual({
      ok: true,
      issues: [],
      orderedReferenceEdgeIds: [secondReference.id, firstReference.id],
    })

    const limitedProfile = imageProfile({
      modelConfigs: [{ ...imageProfile().modelConfigs[0]!, maxReferenceImages: 1 }],
    })
    expect(validateDraft(workflow, imageNode.id, [], [limitedProfile])).toEqual({
      ok: false,
      issues: [{ code: 'image_reference_limit', current: 2, maximum: 1 }],
      orderedReferenceEdgeIds: [secondReference.id, firstReference.id],
    })
    expect(workflow).toEqual(workflowBefore)
    expect(profiles).toEqual(profilesBefore)
  })

  it('reports stable fail-closed image draft issues without profile or model fallback', () => {
    type ValidateDraft = NonNullable<
      (typeof canvasModel & {
        validateImageGenerationDraft?: (...args: any[]) => any
      })['validateImageGenerationDraft']
    >
    const validateDraft = (
      canvasModel as typeof canvasModel & {
        validateImageGenerationDraft?: ValidateDraft
      }
    ).validateImageGenerationDraft
    expect(validateDraft).toBeTypeOf('function')
    if (!validateDraft) return

    let workflow = canvasModel.addImageGenerationNode(
      createWorkflow(),
      { x: 400, y: 320 },
      {
        providerProfileId: 'profile-missing',
        modelConfigId: 'model-1',
        size: '2048x2048',
        quality: 'low',
        outputFormat: 'webp',
        count: 3,
      },
    )
    const imageNode = workflow.nodes.find((node) => node.type === 'image_generation')
    if (!imageNode || imageNode.type !== 'image_generation') throw new Error('Missing image node fixture.')

    expect(validateDraft(workflow, imageNode.id, [], [imageProfile()]).issues).toEqual([
      { code: 'image_profile_missing' },
      { code: 'image_prompt_required' },
    ])

    workflow = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === imageNode.id && node.type === 'image_generation'
          ? { ...node, data: { ...node.data, providerProfileId: 'profile-1' } }
          : node,
      ),
    }
    const unavailableProfile = imageProfile({
      enabled: false,
      hasApiKey: false,
      modelConfigs: [
        {
          ...imageProfile().modelConfigs[0]!,
          enabled: false,
          capabilities: { textToImage: true, referenceImage: false, maskedEdit: false },
          maxOutputCount: 2,
          maxReferenceImages: 0,
        },
      ],
    })
    expect(
      validateDraft(workflow, imageNode.id, [imageRun(imageNode.id, 'running')], [unavailableProfile]).issues,
    ).toEqual([
      { code: 'image_profile_disabled' },
      { code: 'image_profile_unconfigured' },
      { code: 'image_model_disabled' },
      { code: 'image_prompt_required' },
      { code: 'image_size_unsupported' },
      { code: 'image_quality_unsupported' },
      { code: 'image_format_unsupported' },
      { code: 'image_count_unsupported', current: 3, maximum: 2 },
      { code: 'image_active_run' },
    ])

    const modelMissing = imageProfile({ modelConfigs: [] })
    expect(
      validateDraft(workflow, imageNode.id, [], [modelMissing]).issues.map((issue: { code: string }) => issue.code),
    ).toEqual(['image_model_missing', 'image_prompt_required'])
  })

  it('validates Retry only from the immutable image run snapshot and exact current profile catalog', () => {
    type ValidateRetry = (
      run: WorkflowImageNodeRun,
      profiles: readonly ImageProviderProfilePublicDto[],
    ) => {
      ok: boolean
      issues: readonly { code: string; current?: number; maximum?: number }[]
    }
    const validateRetry = (
      canvasModel as typeof canvasModel & {
        validateImageRunRetryConfiguration?: ValidateRetry
      }
    ).validateImageRunRetryConfiguration
    expect(validateRetry).toBeTypeOf('function')
    expect(validateRetry?.length).toBe(2)
    if (!validateRetry) return

    const validSourceRun = imageRun('image-1')
    expect(validateRetry(validSourceRun, [imageProfile()])).toEqual({ ok: true, issues: [] })
    expect(validateRetry(validSourceRun, [])).toEqual({
      ok: false,
      issues: [{ code: 'image_profile_missing' }],
    })
    expect(validateRetry(validSourceRun, [imageProfile({ modelConfigs: [] })])).toEqual({
      ok: false,
      issues: [{ code: 'image_model_missing' }],
    })

    const historicalReferences = [
      {
        nodeId: 'image-asset-1',
        source: { kind: 'asset' as const, assetId: 'asset-1' },
        contentIdentity: 'identity-1',
        order: 0,
      },
      {
        nodeId: 'image-asset-2',
        source: { kind: 'asset' as const, assetId: 'asset-2' },
        contentIdentity: 'identity-2',
        order: 1,
      },
    ]
    const invalidSourceRun = imageRun('image-1', 'failed', {
      prompt: '   ',
      references: historicalReferences,
      size: '2048x2048',
      quality: 'low',
      outputFormat: 'webp',
      count: 3,
    })
    const changedProfile = imageProfile({
      enabled: false,
      hasApiKey: false,
      modelConfigs: [
        {
          ...imageProfile().modelConfigs[0]!,
          enabled: false,
          capabilities: { textToImage: true, referenceImage: false, maskedEdit: false },
          maxOutputCount: 2,
          maxReferenceImages: 1,
        },
      ],
    })
    expect(validateRetry(invalidSourceRun, [changedProfile])).toEqual({
      ok: false,
      issues: [
        { code: 'image_profile_disabled' },
        { code: 'image_profile_unconfigured' },
        { code: 'image_model_disabled' },
        { code: 'image_prompt_required' },
        { code: 'image_reference_unsupported' },
        { code: 'image_reference_limit', current: 2, maximum: 1 },
        { code: 'image_size_unsupported' },
        { code: 'image_quality_unsupported' },
        { code: 'image_format_unsupported' },
        { code: 'image_count_unsupported', current: 3, maximum: 2 },
      ],
    })
  })

  it.each([
    ['Image', 'image_asset', 'image', 'referenceImages'],
    ['Video', 'video_asset', 'video', 'referenceVideos'],
    ['Audio', 'audio_asset', 'audio', 'referenceAudios'],
  ] as const)(
    'atomically inserts and connects one active %s reference',
    (mediaType, nodeType, sourceHandle, targetHandle) => {
      const workflow = createWorkflow()
      const position = { x: 44, y: 188 }
      const asset = activeAsset(`atomic-${mediaType.toLowerCase()}`, mediaType)

      const result = insertAndConnectReferenceAsset(workflow, asset, position, {
        targetNodeId: 'video-1',
        targetHandle,
      })

      expect(result.nodes).toHaveLength(workflow.nodes.length + 1)
      expect(result.edges).toHaveLength(workflow.edges.length + 1)
      const source = result.nodes.find((node) => !workflow.nodes.some((item) => item.id === node.id))
      expect(source).toMatchObject({
        type: nodeType,
        position,
        data: { assetId: asset.id, status: 'Active' },
      })
      expect(result.edges.at(-1)).toMatchObject({
        sourceNodeId: source?.id,
        sourceHandle,
        targetNodeId: 'video-1',
        targetHandle,
        order: 0,
      })
      expect(workflow).toEqual(createWorkflow())
    },
  )

  it('undoes and redoes the picker node-plus-edge as one history entry', () => {
    const before = createWorkflow()
    const inserted = insertAndConnectReferenceAsset(
      before,
      activeAsset('atomic-history-image', 'Image'),
      { x: 24, y: 180 },
      { targetNodeId: 'video-1', targetHandle: 'referenceImages' },
    )
    const committed = commitHistory(createHistory(before), inserted)

    const undone = undoHistory(committed)
    expect(undone.present.nodes).toEqual(before.nodes)
    expect(undone.present.edges).toEqual(before.edges)

    const redone = redoHistory(undone)
    expect(redone.present.nodes).toEqual(inserted.nodes)
    expect(redone.present.edges).toEqual(inserted.edges)
  })

  it('reuses the lexically first existing stable asset node and adds only one edge', () => {
    const asset = activeAsset('atomic-existing', 'Image')
    let workflow = addAssetNode(createWorkflow(), asset, { x: 10, y: 10 })
    workflow = addAssetNode(workflow, asset, { x: 20, y: 20 })
    workflow = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === 'image-asset-1'
          ? { ...node, id: 'z-existing-node' }
          : node.id === 'image-asset-2'
            ? { ...node, id: 'a-existing-node' }
            : node,
      ),
    }
    const originalNodeCount = workflow.nodes.length

    const result = insertAndConnectReferenceAsset(
      workflow,
      asset,
      { x: 999, y: 999 },
      {
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
      },
    )

    expect(result.nodes).toHaveLength(originalNodeCount)
    expect(result.edges).toHaveLength(workflow.edges.length + 1)
    expect(result.edges.at(-1)).toMatchObject({
      sourceNodeId: 'a-existing-node',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
      order: 0,
    })
  })

  it.each(['Processing', 'Unknown'] as const)(
    'reuses and reconciles a stale stored %s node from the latest Active asset',
    (storedStatus) => {
      const stableId = `atomic-stale-${storedStatus.toLowerCase()}`
      const storedAsset = {
        ...activeAsset(stableId, 'Image'),
        name: 'Stored stale name',
        assetUrl: `asset://stored-${stableId}`,
        url: `https://old.example.com/${stableId}.png`,
      }
      const latestAsset = {
        ...activeAsset(stableId, 'Image'),
        name: 'Latest active name',
        assetUrl: `asset://latest-${stableId}`,
        url: `https://cdn.example.com/latest-${stableId}.png`,
      }
      const withNode = addAssetNode(createWorkflow(), storedAsset, { x: 31, y: 47 })
      const workflow: WorkflowDocument = {
        ...withNode,
        nodes: withNode.nodes.map((node) =>
          node.type === 'image_asset' && node.data.assetId === stableId
            ? { ...node, data: { ...node.data, status: storedStatus } }
            : node,
        ),
      }
      const before = structuredClone(workflow)
      const existing = workflow.nodes.find((node) => node.type === 'image_asset' && node.data.assetId === stableId)!

      const result = insertAndConnectReferenceAsset(
        workflow,
        latestAsset,
        { x: 999, y: 999 },
        {
          targetNodeId: 'video-1',
          targetHandle: 'referenceImages',
        },
      )
      const reused = result.nodes.find((node) => node.id === existing.id)

      expect(result.nodes).toHaveLength(workflow.nodes.length)
      expect(result.edges).toHaveLength(workflow.edges.length + 1)
      expect(result.edges.at(-1)).toMatchObject({
        sourceNodeId: existing.id,
        sourceHandle: 'image',
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
      })
      expect(reused).toEqual({
        ...existing,
        position: existing.position,
        data: {
          assetId: latestAsset.id,
          assetUrl: latestAsset.assetUrl,
          publicUrl: latestAsset.url,
          previewUrl: latestAsset.url,
          name: latestAsset.name,
          status: 'Active',
          namespace: 'hoodmagic',
        },
      })
      expect(result.nodes.filter((node) => node.id !== existing.id)).toEqual(
        workflow.nodes.filter((node) => node.id !== existing.id),
      )
      expect(workflow).toEqual(before)
    },
  )

  it('chooses the lexically first matching node across different stored statuses', () => {
    const asset = activeAsset('atomic-mixed-status-existing', 'Image')
    let workflow = addAssetNode(createWorkflow(), asset, { x: 10, y: 20 })
    workflow = addAssetNode(workflow, asset, { x: 30, y: 40 })
    workflow = {
      ...workflow,
      nodes: workflow.nodes.map((node) => {
        if (node.id === 'image-asset-1' && node.type === 'image_asset') {
          return { ...node, id: 'z-active-node' }
        }
        if (node.id === 'image-asset-2' && node.type === 'image_asset') {
          return {
            ...node,
            id: 'a-unknown-node',
            data: { ...node.data, status: 'Unknown' as const },
          }
        }
        return node
      }),
    }
    const before = structuredClone(workflow)

    const result = insertAndConnectReferenceAsset(
      workflow,
      asset,
      { x: 999, y: 999 },
      {
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
      },
    )

    expect(result.nodes).toHaveLength(workflow.nodes.length)
    expect(result.edges).toHaveLength(workflow.edges.length + 1)
    expect(result.edges.at(-1)?.sourceNodeId).toBe('a-unknown-node')
    expect(result.nodes.find((node) => node.id === 'a-unknown-node')).toMatchObject({
      position: { x: 30, y: 40 },
      data: { status: 'Active' },
    })
    expect(result.nodes.find((node) => node.id === 'z-active-node')).toEqual(
      workflow.nodes.find((node) => node.id === 'z-active-node'),
    )
    expect(workflow).toEqual(before)
  })

  it('rejects the same stable asset id stored across different media node types', () => {
    const stableId = 'atomic-cross-media-existing'
    let workflow = addAssetNode(createWorkflow(), activeAsset(stableId, 'Image'), { x: 10, y: 20 })
    workflow = addAssetNode(workflow, activeAsset(stableId, 'Video'), { x: 30, y: 40 })
    const before = structuredClone(workflow)

    expect(() =>
      insertAndConnectReferenceAsset(
        workflow,
        activeAsset(stableId, 'Image'),
        { x: 50, y: 60 },
        { targetNodeId: 'video-1', targetHandle: 'referenceImages' },
      ),
    ).toThrow()
    expect(workflow).toEqual(before)
  })

  it.each([
    [
      'wrong media type',
      () => createWorkflow(),
      activeAsset('atomic-wrong-type', 'Video'),
      { targetNodeId: 'video-1', targetHandle: 'referenceImages' as const },
    ],
    [
      'inactive asset',
      () => createWorkflow(),
      activeAsset('atomic-processing', 'Image', 'Processing'),
      { targetNodeId: 'video-1', targetHandle: 'referenceImages' as const },
    ],
    [
      'deleted target',
      () => ({
        ...createWorkflow(),
        nodes: createWorkflow().nodes.filter((node) => node.id !== 'video-1'),
        edges: createWorkflow().edges.filter((edge) => edge.targetNodeId !== 'video-1'),
      }),
      activeAsset('atomic-deleted-target', 'Image'),
      { targetNodeId: 'video-1', targetHandle: 'referenceImages' as const },
    ],
  ] as const)('leaves its input unchanged after %s rejection', (_label, makeWorkflow, asset, target) => {
    const workflow = makeWorkflow()
    const before = structuredClone(workflow)

    expect(() => insertAndConnectReferenceAsset(workflow, asset, { x: 0, y: 0 }, target)).toThrow()
    expect(workflow).toEqual(before)
  })

  it('leaves its input unchanged when the stable asset is already connected to the target', () => {
    const asset = activeAsset('atomic-duplicate', 'Image')
    const { workflow } = addConnectedReference(createWorkflow(), 'Image', asset.id)
    const before = structuredClone(workflow)

    expect(() =>
      insertAndConnectReferenceAsset(
        workflow,
        asset,
        { x: 0, y: 0 },
        {
          targetNodeId: 'video-1',
          targetHandle: 'referenceImages',
        },
      ),
    ).toThrow()
    expect(workflow).toEqual(before)
  })

  it.each(['Image', 'Video', 'Audio'] as const)('leaves its input unchanged at the %s reference limit', (mediaType) => {
    let workflow = createWorkflow()
    for (let index = 0; index < getReferenceMediaLimit(mediaType); index += 1) {
      workflow = addConnectedReference(workflow, mediaType, `atomic-limit-${mediaType}-${index}`).workflow
    }
    const before = structuredClone(workflow)
    const { targetHandle } = referenceHandles[mediaType]

    expect(() =>
      insertAndConnectReferenceAsset(
        workflow,
        activeAsset(`atomic-limit-${mediaType}-overflow`, mediaType),
        { x: 0, y: 0 },
        { targetNodeId: 'video-1', targetHandle },
      ),
    ).toThrow()
    expect(workflow).toEqual(before)
  })

  it('leaves its input unchanged at the 500-node capacity', () => {
    const workflow: WorkflowDocument = {
      ...createWorkflow(),
      nodes: [
        ...createWorkflow().nodes,
        ...Array.from({ length: 498 }, (_, index) => ({
          id: `atomic-capacity-node-${index}`,
          type: 'prompt' as const,
          position: { x: index, y: index },
          data: { label: `Prompt ${index}`, text: '' },
        })),
      ],
    }
    const before = structuredClone(workflow)

    expect(() =>
      insertAndConnectReferenceAsset(
        workflow,
        activeAsset('atomic-node-capacity', 'Image'),
        { x: 0, y: 0 },
        { targetNodeId: 'video-1', targetHandle: 'referenceImages' },
      ),
    ).toThrow(/500/)
    expect(workflow).toEqual(before)
  })

  it('leaves its input unchanged at the 1000-edge capacity', () => {
    const workflow: WorkflowDocument = {
      ...createWorkflow(),
      edges: Array.from({ length: 1_000 }, (_, index) => ({
        id: `atomic-capacity-edge-${index}`,
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text' as const,
        targetNodeId: 'video-1',
        targetHandle: 'prompt' as const,
        order: 0,
      })),
    }
    const before = structuredClone(workflow)

    expect(() =>
      insertAndConnectReferenceAsset(
        workflow,
        activeAsset('atomic-edge-capacity', 'Image'),
        { x: 0, y: 0 },
        { targetNodeId: 'video-1', targetHandle: 'referenceImages' },
      ),
    ).toThrow(/1,000/)
    expect(workflow).toEqual(before)
  })

  it('inserts exact active Image, Video, and Audio asset node kinds with stable asset ids', () => {
    const addAssetNode = (
      canvasModel as typeof canvasModel & {
        addAssetNode?: (
          workflow: WorkflowDocument,
          asset: AssetItem,
          position: { x: number; y: number },
        ) => WorkflowDocument
      }
    ).addAssetNode

    expect(addAssetNode).toBeTypeOf('function')
    if (!addAssetNode) {
      return
    }

    let workflow = createWorkflow()
    workflow = addAssetNode(workflow, activeAsset('stable-image', 'Image'), { x: 20, y: 260 })
    workflow = addAssetNode(workflow, activeAsset('stable-video', 'Video'), { x: 40, y: 300 })
    workflow = addAssetNode(workflow, activeAsset('stable-audio', 'Audio'), { x: 60, y: 340 })

    expect(
      workflow.nodes.slice(-3).map((node) => ({
        id: node.id,
        type: node.type,
        assetId: 'assetId' in node.data ? node.data.assetId : undefined,
      })),
    ).toEqual([
      { id: 'image-asset-1', type: 'image_asset', assetId: 'stable-image' },
      { id: 'video-asset-1', type: 'video_asset', assetId: 'stable-video' },
      { id: 'audio-asset-1', type: 'audio_asset', assetId: 'stable-audio' },
    ])
    expect(JSON.parse(JSON.stringify(workflow))).toEqual(workflow)
  })

  it('rejects non-Active and unsupported assets before inserting a node', () => {
    const addAssetNode = (
      canvasModel as typeof canvasModel & {
        addAssetNode?: (
          workflow: WorkflowDocument,
          asset: AssetItem,
          position: { x: number; y: number },
        ) => WorkflowDocument
      }
    ).addAssetNode

    expect(addAssetNode).toBeTypeOf('function')
    if (!addAssetNode) {
      return
    }

    for (const asset of [
      activeAsset('processing-video', 'Video', 'Processing'),
      activeAsset('failed-audio', 'Audio', 'Failed'),
      { ...activeAsset('unknown-kind', 'Image'), assetType: 'Document' as AssetItem['assetType'] },
    ]) {
      expect(() => addAssetNode(createWorkflow(), asset, { x: 0, y: 0 })).toThrow()
    }
  })

  it('uses generic mixed-media recovery copy for rejected generic asset insertion', () => {
    expect(() =>
      addAssetNode(createWorkflow(), activeAsset('failed-video', 'Video', 'Failed'), { x: 0, y: 0 }),
    ).toThrow('Only active Image, Video, or Audio assets can be added to Magic Canvas.')
  })

  it('filters the Canvas drawer to Active assets for All, Image, Video, and Audio', () => {
    const filterCanvasAssets = (
      canvasModel as typeof canvasModel & {
        filterCanvasAssets?: (
          assets: readonly AssetItem[],
          filter: 'All' | AssetItem['assetType'],
          search?: string,
        ) => AssetItem[]
      }
    ).filterCanvasAssets
    expect(filterCanvasAssets).toBeTypeOf('function')
    if (!filterCanvasAssets) {
      return
    }

    const assets = [
      activeAsset('image-active', 'Image'),
      activeAsset('video-active', 'Video'),
      activeAsset('audio-active', 'Audio'),
      activeAsset('image-processing', 'Image', 'Processing'),
      activeAsset('video-failed', 'Video', 'Failed'),
    ]

    expect(filterCanvasAssets(assets, 'All').map((asset) => asset.id)).toEqual([
      'image-active',
      'video-active',
      'audio-active',
    ])
    expect(filterCanvasAssets(assets, 'Image').map((asset) => asset.id)).toEqual(['image-active'])
    expect(filterCanvasAssets(assets, 'Video').map((asset) => asset.id)).toEqual(['video-active'])
    expect(filterCanvasAssets(assets, 'Audio').map((asset) => asset.id)).toEqual(['audio-active'])
    expect(filterCanvasAssets(assets, 'All', 'VIDEO-ACTIVE').map((asset) => asset.id)).toEqual(['video-active'])
  })

  it('reconciles existing asset-node status by stable id before mention and Run decisions', () => {
    type ReconcileAssetStatuses = (workflow: WorkflowDocument, assets: readonly AssetItem[]) => WorkflowDocument
    const reconcileAssetStatuses = (
      canvasModel as typeof canvasModel & {
        reconcileCanvasAssetStatuses?: ReconcileAssetStatuses
      }
    ).reconcileCanvasAssetStatuses

    expect(reconcileAssetStatuses).toBeTypeOf('function')
    if (!reconcileAssetStatuses) return

    const connected = addConnectedReference(
      fillStarterPrompt(createConfiguredWorkflow()),
      'Image',
      'asset-status-change',
    ).workflow
    const unchanged = reconcileAssetStatuses(connected, [activeAsset('asset-status-change', 'Image')])
    expect(unchanged).toBe(connected)

    for (const { assets, expectedStatus } of [
      {
        assets: [activeAsset('asset-status-change', 'Image', 'Failed')],
        expectedStatus: 'Failed',
      },
      { assets: [], expectedStatus: 'Unknown' },
    ] as const) {
      const reconciled = reconcileAssetStatuses(connected, assets)
      const reference = reconciled.nodes.find(
        (node) => node.type === 'image_asset' && node.data.assetId === 'asset-status-change',
      )
      expect(reference?.type === 'image_asset' ? reference.data.status : undefined).toBe(expectedStatus)
    }

    expect(canvasRuntimeModelSource).toContain('reconcileCanvasAssetStatuses(history.present, assets)')
    expect(canvasRuntimeModelSource).toContain('reconcileCanvasAssetStatuses(historyRef.current.present, assets)')
  })

  it('derives every connection limit issue from the shared media profile', () => {
    const limitForIssue = (
      canvasModel as typeof canvasModel & {
        getReferenceMediaLimitForIssue?: (code: string) => number | undefined
      }
    ).getReferenceMediaLimitForIssue

    expect(limitForIssue).toBeTypeOf('function')
    if (!limitForIssue) {
      return
    }
    expect([
      limitForIssue('too_many_reference_images'),
      limitForIssue('too_many_reference_videos'),
      limitForIssue('too_many_reference_audios'),
    ]).toEqual([getReferenceMediaLimit('Image'), getReferenceMediaLimit('Video'), getReferenceMediaLimit('Audio')])
    expect(limitForIssue('incompatible_handles')).toBeUndefined()
  })

  it('applies snapshot retry preflight independently from current-draft validation', () => {
    type RetryDisabledReason = (input: {
      sourceRun: WorkflowNodeRun
      runs: readonly WorkflowNodeRun[]
      persistence: { status: 'idle' | 'dirty' | 'saving' | 'error' | 'conflict'; acknowledgedRevision: number }
      providerConfigs: {
        hoodmagic: { apiKey: string; baseUrl: string }
        volcengine: { apiKey: string; baseUrl: string }
      }
      selectionInFlight: boolean
      locallySubmitting: boolean
      language?: 'zh' | 'en'
    }) => string | undefined
    const retryDisabledReason = (
      canvasModel as typeof canvasModel & {
        getRetryRunDisabledReason?: RetryDisabledReason
      }
    ).getRetryRunDisabledReason
    expect(retryDisabledReason).toBeTypeOf('function')
    if (!retryDisabledReason) {
      return
    }

    const sourceRun: WorkflowVideoNodeRun = {
      ...successfulRun(),
      inputSnapshot: { ...successfulRun().inputSnapshot, provider: 'volcengine' },
    }
    const base = {
      sourceRun,
      runs: [sourceRun],
      persistence: { status: 'idle' as const, acknowledgedRevision: 4 },
      providerReady: true,
      selectionInFlight: false,
      locallySubmitting: false,
      language: 'en' as const,
    }
    const { completedAt: _sourceCompletedAt, ...nonTerminalSource } = sourceRun

    expect(retryDisabledReason(base)).toBeUndefined()
    expect(
      retryDisabledReason({
        ...base,
        sourceRun: { ...nonTerminalSource, status: 'running' },
      }),
    ).toMatch(/terminal|finish/i)
    expect(
      retryDisabledReason({
        ...base,
        runs: [{ ...nonTerminalSource, id: 'active-run', status: 'queued' }],
      }),
    ).toMatch(/active|progress/i)
    expect(
      retryDisabledReason({
        ...base,
        providerReady: false,
      }),
    ).toMatch(/provider|api/i)
    expect(
      retryDisabledReason({
        ...base,
        persistence: { status: 'conflict', acknowledgedRevision: 4 },
      }),
    ).toMatch(/conflict|reload/i)
    expect(retryDisabledReason({ ...base, selectionInFlight: true })).toMatch(/selection|version/i)
    expect(retryDisabledReason({ ...base, locallySubmitting: true })).toMatch(/submit|progress/i)
  })

  it.each([
    [
      'missing',
      (sourceRun: WorkflowVideoNodeRun, upstream: WorkflowVideoNodeRun) => ({ sourceRun, runs: [sourceRun] }),
    ],
    [
      'wrong-owner',
      (sourceRun: WorkflowVideoNodeRun, upstream: WorkflowVideoNodeRun) => ({
        sourceRun: {
          ...sourceRun,
          inputSnapshot: {
            ...sourceRun.inputSnapshot,
            references: sourceRun.inputSnapshot.references.map((reference) =>
              isWorkflowRunInputReference(reference) && reference.mediaType === 'Video'
                ? {
                    ...reference,
                    source: {
                      kind: 'node_run' as const,
                      workflowId: 'workflow-other',
                      runId: upstream.id,
                    },
                  }
                : reference,
            ),
          },
        },
        runs: [sourceRun, upstream],
      }),
    ],
    [
      'failed',
      (sourceRun: WorkflowVideoNodeRun, upstream: WorkflowVideoNodeRun) => ({
        sourceRun,
        runs: [sourceRun, { ...upstream, status: 'failed' as const }],
      }),
    ],
    [
      'unavailable',
      (sourceRun: WorkflowVideoNodeRun, upstream: WorkflowVideoNodeRun) => ({
        sourceRun,
        runs: [
          sourceRun,
          {
            ...upstream,
            output: { ...upstream.output!, availability: 'remote_expired' as const },
          },
        ],
      }),
    ],
    [
      'local-only',
      (sourceRun: WorkflowVideoNodeRun, upstream: WorkflowVideoNodeRun) => ({
        sourceRun,
        runs: [
          sourceRun,
          {
            ...upstream,
            output: {
              availability: 'available' as const,
              localFilePath: 'C:\\videos\\upstream.mp4',
              localFileUrl: 'file:///videos/upstream.mp4',
              createdAt: upstream.output!.createdAt,
            },
          },
        ],
      }),
    ],
  ] as const)('blocks Retry when a historical generated reference is %s', (_case, arrange) => {
    const upstream = generatedUpstreamRun('run-upstream-history')
    const reference = {
      nodeId: upstream.nodeId,
      source: {
        kind: 'node_run' as const,
        workflowId: upstream.workflowId,
        runId: upstream.id,
      },
      contentIdentity: `workflow-run:${upstream.workflowId}:${upstream.id}`,
      resolvedUrl: upstream.output!.videoUrl!,
      order: 0,
      mediaType: 'Video' as const,
      role: 'reference_video' as const,
    }
    const sourceRun: WorkflowVideoNodeRun = {
      ...successfulRun(),
      id: 'run-downstream-history',
      commandId: 'command-downstream-history',
      nodeId: 'video-2',
      inputSnapshot: {
        ...successfulRun().inputSnapshot,
        references: [reference],
      },
    }
    const arranged = arrange(sourceRun, upstream)
    const reason = getRetryRunDisabledReason({
      ...arranged,
      persistence: { status: 'idle', acknowledgedRevision: 4 },
      selectionInFlight: false,
      locallySubmitting: false,
      language: 'en',
    })

    expect(reason).toBe('Select an available successful upstream video version before running.')
  })

  it('allows Retry when every historical generated reference resolves by exact run identity', () => {
    const upstream = generatedUpstreamRun('run-upstream-history-ok')
    const sourceRun: WorkflowVideoNodeRun = {
      ...successfulRun(),
      id: 'run-downstream-history-ok',
      commandId: 'command-downstream-history-ok',
      nodeId: 'video-2',
      inputSnapshot: {
        ...successfulRun().inputSnapshot,
        references: [
          {
            nodeId: upstream.nodeId,
            source: {
              kind: 'node_run',
              workflowId: upstream.workflowId,
              runId: upstream.id,
            },
            contentIdentity: `workflow-run:${upstream.workflowId}:${upstream.id}`,
            resolvedUrl: upstream.output!.videoUrl!,
            order: 0,
            mediaType: 'Video',
            role: 'reference_video',
          },
        ],
      },
    }

    expect(
      getRetryRunDisabledReason({
        sourceRun,
        runs: [sourceRun, upstream],
        persistence: { status: 'idle', acknowledgedRevision: 4 },
        selectionInFlight: false,
        locallySubmitting: false,
        language: 'en',
      }),
    ).toBeUndefined()
  })

  it('keeps legacy Prompt nodes while new factories add only supported node types', () => {
    const legacyWorkflow = createWorkflow()
    const legacyPrompt = legacyWorkflow.nodes.find((node) => node.type === 'prompt')
    expect(legacyPrompt).toMatchObject({ id: 'prompt-1', data: { label: 'Prompt', text: '' } })
    expect(canvasModel).not.toHaveProperty('addPromptNode')

    let workflow = addVideoGenerationNode(
      legacyWorkflow,
      { x: 600, y: 40 },
      {
        provider: 'volcengine',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-fast-260128',
        resolution: '720p',
        ratio: '9:16',
        duration: 6,
        generateAudio: true,
        enableWebSearch: false,
      },
    )
    workflow = addImageAssetNode(workflow, activeImage('image-1'), { x: 20, y: 300 })
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'image-asset-1',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })
    expect(workflow.edges.at(-1)?.binding).toEqual({
      mode: 'follow_active',
      sourceNodeId: 'image-asset-1',
    })

    expect(workflow.nodes.map((node) => node.id)).toEqual(['prompt-1', 'video-1', 'draft-video-1', 'image-asset-1'])
    expect(workflow.nodes.filter((node) => node.type === 'prompt')).toEqual([legacyPrompt])
    expect(JSON.parse(JSON.stringify(workflow))).toEqual(workflow)

    const removed = removeWorkflowNode(workflow, 'image-asset-1')
    expect(removed.nodes.some((node) => node.id === 'image-asset-1')).toBe(false)
    expect(removed.edges.some((edge) => edge.sourceNodeId === 'image-asset-1')).toBe(false)
  })

  it('accepts typed stable handles, supports fan-out, and rejects incompatible connections', () => {
    let workflow = addVideoGenerationNode(
      createWorkflow(),
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'draft-video-1',
      targetHandle: 'prompt',
    })

    expect(workflow.edges.filter((edge) => edge.sourceNodeId === 'prompt-1')).toHaveLength(2)
    expect(() =>
      connectWorkflowNodes(workflow, {
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'draft-video-1',
        targetHandle: 'referenceImages',
      }),
    ).toThrow(/compatible/i)
  })

  it('accepts one generated Video reference and rejects duplicate, cyclic, and fourth combined Video edges', () => {
    let workflow = addVideoGenerationNode(
      createWorkflow(),
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    const generatedConnection = {
      sourceNodeId: 'video-1',
      sourceHandle: 'video' as const,
      targetNodeId: 'draft-video-1',
      targetHandle: 'referenceVideos' as const,
    }
    expect(canConnectWorkflowNodes(workflow, generatedConnection)).toBe(true)
    workflow = connectWorkflowNodes(workflow, generatedConnection)
    expect(() => connectWorkflowNodes(workflow, generatedConnection)).toThrow(/already exists/i)
    expect(() =>
      connectWorkflowNodes(workflow, {
        sourceNodeId: 'draft-video-1',
        sourceHandle: 'video',
        targetNodeId: 'video-1',
        targetHandle: 'referenceVideos',
      }),
    ).toThrow(/cycle/i)

    for (const assetId of ['combined-a', 'combined-b', 'combined-c']) {
      workflow = addAssetNode(workflow, activeAsset(assetId, 'Video'), { x: 20, y: 320 })
    }
    for (const nodeId of ['video-asset-1', 'video-asset-2']) {
      workflow = connectWorkflowNodes(workflow, {
        sourceNodeId: nodeId,
        sourceHandle: 'video',
        targetNodeId: 'draft-video-1',
        targetHandle: 'referenceVideos',
      })
    }
    const fourth = {
      sourceNodeId: 'video-asset-3',
      sourceHandle: 'video' as const,
      targetNodeId: 'draft-video-1',
      targetHandle: 'referenceVideos' as const,
    }
    expect(canConnectWorkflowNodes(workflow, fourth)).toBe(false)
    expect(() => connectWorkflowNodes(workflow, fourth)).toThrow(/at most 3 reference videos/i)
  })

  it('rejects a second reference edge for the same target asset id', () => {
    let workflow = addImageAssetNode(createWorkflow(), activeImage('asset-a'), { x: 20, y: 260 })
    workflow = addImageAssetNode(workflow, activeImage('asset-a'), { x: 20, y: 440 })
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'image-asset-1',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })
    const duplicateAssetConnection = {
      sourceNodeId: 'image-asset-2',
      sourceHandle: 'image' as const,
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages' as const,
    }

    expect(canConnectWorkflowNodes(workflow, duplicateAssetConnection)).toBe(false)
    expect(() => connectWorkflowNodes(workflow, duplicateAssetConnection)).toThrow()
  })

  it('rejects a tenth manual reference image connection', () => {
    let workflow = createWorkflow()
    for (let index = 0; index < 10; index += 1) {
      workflow = addImageAssetNode(workflow, activeImage(`capacity-${index}`), { x: 20, y: 260 + index * 40 })
    }
    for (let index = 1; index <= 9; index += 1) {
      workflow = connectWorkflowNodes(workflow, {
        sourceNodeId: `image-asset-${index}`,
        sourceHandle: 'image',
        targetNodeId: 'video-1',
        targetHandle: 'referenceImages',
      })
    }
    const tenthConnection = {
      sourceNodeId: 'image-asset-10',
      sourceHandle: 'image' as const,
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages' as const,
    }

    expect(canConnectWorkflowNodes(workflow, tenthConnection)).toBe(false)
    expect(() => connectWorkflowNodes(workflow, tenthConnection)).toThrow(/9/)
  })

  it('orders and limits Image, Video, and Audio references independently per target', () => {
    const definitions = {
      Image: { sourceHandle: 'image', targetHandle: 'referenceImages' },
      Video: { sourceHandle: 'video', targetHandle: 'referenceVideos' },
      Audio: { sourceHandle: 'audio', targetHandle: 'referenceAudios' },
    } as const
    let workflow = createWorkflow()

    for (const mediaType of ['Image', 'Video', 'Audio'] as const) {
      const limit = getReferenceMediaLimit(mediaType)
      for (let index = 0; index <= limit; index += 1) {
        workflow = addAssetNode(workflow, activeAsset(`${mediaType.toLowerCase()}-${index}`, mediaType), {
          x: index * 20,
          y: 260,
        })
      }
      const nodePrefix = `${mediaType.toLowerCase()}-asset`
      for (let index = 1; index <= limit; index += 1) {
        workflow = connectWorkflowNodes(workflow, {
          sourceNodeId: `${nodePrefix}-${index}`,
          sourceHandle: definitions[mediaType].sourceHandle,
          targetNodeId: 'video-1',
          targetHandle: definitions[mediaType].targetHandle,
        })
      }

      expect(
        workflow.edges
          .filter(
            (edge) => edge.targetNodeId === 'video-1' && edge.targetHandle === definitions[mediaType].targetHandle,
          )
          .map((edge) => edge.order),
      ).toEqual(Array.from({ length: limit }, (_value, index) => index))
      expect(() =>
        connectWorkflowNodes(workflow, {
          sourceNodeId: `${nodePrefix}-${limit + 1}`,
          sourceHandle: definitions[mediaType].sourceHandle,
          targetNodeId: 'video-1',
          targetHandle: definitions[mediaType].targetHandle,
        }),
      ).toThrow(new RegExp(String(limit)))
    }

    expect(workflow.edges.filter((edge) => edge.targetHandle === 'referenceImages')).toHaveLength(9)
    expect(workflow.edges.filter((edge) => edge.targetHandle === 'referenceVideos')).toHaveLength(3)
    expect(workflow.edges.filter((edge) => edge.targetHandle === 'referenceAudios')).toHaveLength(3)
  })

  it.each([
    ['Image', 'referenceLimitImage', /at most 9 reference images/i],
    ['Video', 'referenceLimitVideo', /at most 3 reference videos/i],
    ['Audio', 'referenceLimitAudio', /at most 3 reference audio clips/i],
  ] as const)(
    'uses the type-specific localized error for an over-limit %s connection',
    (mediaType, errorCode, expectedMessage) => {
      const handles = referenceHandles[mediaType]
      const limit = getReferenceMediaLimit(mediaType)
      let workflow = createWorkflow()
      for (let index = 0; index <= limit; index += 1) {
        workflow = addAssetNode(workflow, activeAsset(`${mediaType.toLowerCase()}-localized-${index}`, mediaType), {
          x: 20,
          y: 260 + index * 40,
        })
      }
      for (let index = 1; index <= limit; index += 1) {
        workflow = connectWorkflowNodes(workflow, {
          sourceNodeId: `${mediaType.toLowerCase()}-asset-${index}`,
          sourceHandle: handles.sourceHandle,
          targetNodeId: 'video-1',
          targetHandle: handles.targetHandle,
        })
      }

      expect(() =>
        connectWorkflowNodes(workflow, {
          sourceNodeId: `${mediaType.toLowerCase()}-asset-${limit + 1}`,
          sourceHandle: handles.sourceHandle,
          targetNodeId: 'video-1',
          targetHandle: handles.targetHandle,
        }),
      ).toThrow(
        expect.objectContaining({
          code: errorCode,
          message: expect.stringMatching(expectedMessage),
        }),
      )
    },
  )

  it('rejects one stable asset id twice for a target but allows the same node to fan out', () => {
    let workflow = addAssetNode(createWorkflow(), activeAsset('shared-id', 'Image'), { x: 20, y: 260 })
    workflow = addAssetNode(workflow, activeAsset('shared-id', 'Video'), { x: 20, y: 360 })
    workflow = addVideoGenerationNode(
      workflow,
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'image-asset-1',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })

    expect(() =>
      connectWorkflowNodes(workflow, {
        sourceNodeId: 'video-asset-1',
        sourceHandle: 'video',
        targetNodeId: 'video-1',
        targetHandle: 'referenceVideos',
      }),
    ).toThrow()
    expect(() =>
      connectWorkflowNodes(workflow, {
        sourceNodeId: 'image-asset-1',
        sourceHandle: 'image',
        targetNodeId: 'draft-video-1',
        targetHandle: 'referenceImages',
      }),
    ).not.toThrow()
  })

  it('reorders only the selected reference media type', () => {
    let workflow = createWorkflow()
    for (const [mediaType, handle] of [
      ['Image', 'referenceImages'],
      ['Video', 'referenceVideos'],
      ['Audio', 'referenceAudios'],
    ] as const) {
      for (let index = 0; index < 2; index += 1) {
        workflow = addAssetNode(workflow, activeAsset(`${mediaType}-${index}`, mediaType), { x: 20, y: 260 })
        workflow = connectWorkflowNodes(workflow, {
          sourceNodeId: `${mediaType.toLowerCase()}-asset-${index + 1}`,
          sourceHandle: mediaType === 'Image' ? 'image' : mediaType === 'Video' ? 'video' : 'audio',
          targetNodeId: 'video-1',
          targetHandle: handle,
        })
      }
    }

    const beforeImages = workflow.edges.filter((edge) => edge.targetHandle === 'referenceImages')
    const beforeAudios = workflow.edges.filter((edge) => edge.targetHandle === 'referenceAudios')
    const reordered = reorderWorkflowReference(workflow, 'video-1', 0, 1, 'referenceVideos')

    expect(reordered.edges.filter((edge) => edge.targetHandle === 'referenceVideos').map((edge) => edge.order)).toEqual(
      [1, 0],
    )
    expect(reordered.edges.filter((edge) => edge.targetHandle === 'referenceImages')).toEqual(beforeImages)
    expect(reordered.edges.filter((edge) => edge.targetHandle === 'referenceAudios')).toEqual(beforeAudios)
  })

  it('hydrates existing prompt mentions when connecting that prompt to a new video', () => {
    const prompt = `Use ${encodeWorkflowAssetMention('asset-a')} and ${encodeWorkflowAssetMention('asset-b')}`
    let mentionedPromptWorkflow = fillStarterPrompt(createWorkflow(), prompt)
    mentionedPromptWorkflow = addVideoGenerationNode(
      mentionedPromptWorkflow,
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    mentionedPromptWorkflow = addImageAssetNode(mentionedPromptWorkflow, activeImage('asset-a'), { x: 20, y: 260 })
    mentionedPromptWorkflow = addImageAssetNode(mentionedPromptWorkflow, activeImage('asset-b'), { x: 20, y: 440 })
    mentionedPromptWorkflow = connectWorkflowNodes(mentionedPromptWorkflow, {
      sourceNodeId: 'image-asset-1',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })
    mentionedPromptWorkflow = connectWorkflowNodes(mentionedPromptWorkflow, {
      sourceNodeId: 'image-asset-2',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })
    const result = connectWorkflowNodes(mentionedPromptWorkflow, {
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'draft-video-1',
      targetHandle: 'prompt',
    })

    expect(referenceAssetIds(result, 'draft-video-1')).toEqual(['asset-a', 'asset-b'])
  })

  it('hydrates mixed-media markers with exact handles and independent per-media order', () => {
    const prompt = [
      encodeWorkflowAssetMention('mentioned-image'),
      encodeWorkflowAssetMention('mentioned-video'),
      encodeWorkflowAssetMention('mentioned-audio'),
    ].join(' + ')
    let workflow = fillStarterPrompt(createWorkflow(), prompt)
    workflow = addVideoGenerationNode(
      workflow,
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )

    for (const mediaType of ['Image', 'Video', 'Audio'] as const) {
      workflow = addAssetNode(workflow, activeAsset(`base-${mediaType.toLowerCase()}`, mediaType), { x: 20, y: 260 })
      workflow = addAssetNode(workflow, activeAsset(`mentioned-${mediaType.toLowerCase()}`, mediaType), {
        x: 20,
        y: 440,
      })
      const handles = referenceHandles[mediaType]
      const nodePrefix = `${mediaType.toLowerCase()}-asset`
      workflow = connectWorkflowNodes(workflow, {
        sourceNodeId: `${nodePrefix}-2`,
        sourceHandle: handles.sourceHandle,
        targetNodeId: 'video-1',
        targetHandle: handles.targetHandle,
      })
      workflow = connectWorkflowNodes(workflow, {
        sourceNodeId: `${nodePrefix}-1`,
        sourceHandle: handles.sourceHandle,
        targetNodeId: 'draft-video-1',
        targetHandle: handles.targetHandle,
      })
    }

    const result = connectWorkflowNodes(workflow, {
      sourceNodeId: 'prompt-1',
      sourceHandle: 'text',
      targetNodeId: 'draft-video-1',
      targetHandle: 'prompt',
    })

    for (const mediaType of ['Image', 'Video', 'Audio'] as const) {
      const handles = referenceHandles[mediaType]
      const nodePrefix = `${mediaType.toLowerCase()}-asset`
      expect(referenceAssetIdsForMedia(result, 'draft-video-1', mediaType)).toEqual([
        `base-${mediaType.toLowerCase()}`,
        `mentioned-${mediaType.toLowerCase()}`,
      ])
      expect(result.edges).toContainEqual(
        expect.objectContaining({
          sourceNodeId: `${nodePrefix}-2`,
          sourceHandle: handles.sourceHandle,
          targetNodeId: 'draft-video-1',
          targetHandle: handles.targetHandle,
          order: 1,
        }),
      )
    }
  })

  it('uses generic asset recovery copy when prompt-edge hydration cannot resolve a stable id', () => {
    let workflow = fillStarterPrompt(createWorkflow(), `Use ${encodeWorkflowAssetMention('missing-media-asset')}`)
    workflow = addVideoGenerationNode(
      workflow,
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )

    expect(() =>
      connectWorkflowNodes(workflow, {
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'draft-video-1',
        targetHandle: 'prompt',
      }),
    ).toThrow('No active asset node exists for mentioned asset missing-media-asset.')
  })

  it('fails prompt-edge hydration closed when one stable id has multiple media types', () => {
    let workflow = fillStarterPrompt(createWorkflow(), `Use ${encodeWorkflowAssetMention('ambiguous-asset')}`)
    workflow = addVideoGenerationNode(
      workflow,
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    workflow = addAssetNode(workflow, activeAsset('ambiguous-asset', 'Image'), { x: 20, y: 260 })
    workflow = addAssetNode(workflow, activeAsset('ambiguous-asset', 'Video'), { x: 20, y: 440 })
    const before = structuredClone(workflow)

    expect(() =>
      connectWorkflowNodes(workflow, {
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'draft-video-1',
        targetHandle: 'prompt',
      }),
    ).toThrow(/canvas operation failed/i)
    expect(workflow).toEqual(before)
  })

  it.each(['Image', 'Video', 'Audio'] as const)(
    'hydrates a %s marker from the Active canonical node when a lower-id same-media node is Failed',
    (mediaType) => {
      let workflow = fillStarterPrompt(createWorkflow(), `Use ${encodeWorkflowAssetMention('shared-canonical')}`)
      workflow = addVideoGenerationNode(
        workflow,
        { x: 760, y: 320 },
        {
          provider: 'hoodmagic',
          modelConfigId: 'test-video-config',
          model: 'doubao-seedance-2-0-260128',
          resolution: '720p',
          ratio: '16:9',
          duration: 5,
          generateAudio: false,
          enableWebSearch: false,
        },
      )
      workflow = addAssetNode(workflow, activeAsset('shared-canonical', mediaType), { x: 20, y: 260 })
      workflow = addAssetNode(workflow, activeAsset('shared-canonical', mediaType), { x: 20, y: 440 })
      const nodePrefix = `${mediaType.toLowerCase()}-asset`
      workflow = {
        ...workflow,
        nodes: workflow.nodes.map((node) =>
          node.id === `${nodePrefix}-1` &&
          (node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset')
            ? { ...node, data: { ...node.data, status: 'Failed' } }
            : node,
        ),
      }
      const handles = referenceHandles[mediaType]

      const result = connectWorkflowNodes(workflow, {
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'draft-video-1',
        targetHandle: 'prompt',
      })

      expect(result.edges).toContainEqual(
        expect.objectContaining({
          sourceNodeId: `${nodePrefix}-2`,
          sourceHandle: handles.sourceHandle,
          targetNodeId: 'draft-video-1',
          targetHandle: handles.targetHandle,
        }),
      )
      expect(result.edges).not.toContainEqual(
        expect.objectContaining({
          sourceNodeId: `${nodePrefix}-1`,
          targetNodeId: 'draft-video-1',
        }),
      )
    },
  )

  it('fails prompt-edge hydration closed and atomically when a marker has no Active canonical node', () => {
    let workflow = fillStarterPrompt(createWorkflow(), `Use ${encodeWorkflowAssetMention('failed-canonical')}`)
    workflow = addVideoGenerationNode(
      workflow,
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    workflow = addAssetNode(workflow, activeAsset('failed-canonical', 'Video'), { x: 20, y: 260 })
    workflow = {
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === 'video-asset-1' && node.type === 'video_asset'
          ? { ...node, data: { ...node.data, status: 'Failed' } }
          : node,
      ),
    }
    const before = structuredClone(workflow)

    expect(() =>
      connectWorkflowNodes(workflow, {
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'draft-video-1',
        targetHandle: 'prompt',
      }),
    ).toThrow(/mention|asset/i)
    expect(workflow).toEqual(before)
  })

  it.each([
    ['Video', /at most 3 reference videos/i],
    ['Audio', /at most 3 reference audio clips/i],
  ] as const)('fails %s prompt-edge hydration atomically at that media limit', (mediaType, expectedMessage) => {
    const prompt = [
      encodeWorkflowAssetMention('planned-image'),
      encodeWorkflowAssetMention(`planned-${mediaType.toLowerCase()}`),
    ].join(' + ')
    let workflow = fillStarterPrompt(createWorkflow(), prompt)
    workflow = addVideoGenerationNode(
      workflow,
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    workflow = addAssetNode(workflow, activeAsset('planned-image', 'Image'), { x: 20, y: 260 })
    workflow = addAssetNode(workflow, activeAsset(`planned-${mediaType.toLowerCase()}`, mediaType), { x: 20, y: 440 })
    const handles = referenceHandles[mediaType]
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'image-asset-1',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: `${mediaType.toLowerCase()}-asset-1`,
      sourceHandle: handles.sourceHandle,
      targetNodeId: 'video-1',
      targetHandle: handles.targetHandle,
    })
    const limit = getReferenceMediaLimit(mediaType)
    for (let index = 0; index < limit; index += 1) {
      workflow = addAssetNode(workflow, activeAsset(`full-${mediaType.toLowerCase()}-${index}`, mediaType), {
        x: 260,
        y: 260 + index * 40,
      })
      workflow = connectWorkflowNodes(workflow, {
        sourceNodeId: `${mediaType.toLowerCase()}-asset-${index + 2}`,
        sourceHandle: handles.sourceHandle,
        targetNodeId: 'draft-video-1',
        targetHandle: handles.targetHandle,
      })
    }
    const before = structuredClone(workflow)

    expect(() =>
      connectWorkflowNodes(workflow, {
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'draft-video-1',
        targetHandle: 'prompt',
      }),
    ).toThrow(expectedMessage)
    expect(workflow).toEqual(before)
  })

  it('fails prompt mention hydration atomically when the target has insufficient capacity', () => {
    const prompt = `Use ${encodeWorkflowAssetMention('asset-a')} and ${encodeWorkflowAssetMention('asset-b')}`
    let workflow = fillStarterPrompt(createWorkflow(), prompt)
    workflow = addVideoGenerationNode(
      workflow,
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'doubao-seedance-2-0-260128',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    for (const assetId of ['asset-a', 'asset-b', ...Array.from({ length: 8 }, (_, index) => `full-${index}`)]) {
      workflow = addImageAssetNode(workflow, activeImage(assetId), { x: 20, y: 260 })
    }
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'image-asset-1',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'image-asset-2',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })
    for (let index = 3; index <= 10; index += 1) {
      workflow = connectWorkflowNodes(workflow, {
        sourceNodeId: `image-asset-${index}`,
        sourceHandle: 'image',
        targetNodeId: 'draft-video-1',
        targetHandle: 'referenceImages',
      })
    }
    const before = structuredClone(workflow)

    expect(() =>
      connectWorkflowNodes(workflow, {
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'draft-video-1',
        targetHandle: 'prompt',
      }),
    ).toThrow(/9/)
    expect(workflow).toEqual(before)
  })

  it('duplicates a video branch with shared inputs but without selected run history', () => {
    const withSelection: WorkflowDocument = {
      ...fillStarterPrompt(createWorkflow()),
      nodes: fillStarterPrompt(createWorkflow()).nodes.map((node) =>
        node.id === 'video-1' && node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                selectedRunId: 'run-1',
                selection: pinnedSelection('run-1', 'video:run-1'),
                stale: true,
              },
            }
          : node,
      ),
    }

    const duplicated = duplicateVideoBranch(withSelection, 'video-1', { x: 80, y: 80 })
    const clone = duplicated.nodes.find((node) => node.id === 'draft-video-1')

    expect(clone?.type).toBe('video_generation')
    expect(clone?.type === 'video_generation' ? clone.data.selectedRunId : undefined).toBeUndefined()
    expect(clone?.type === 'video_generation' ? clone.data.selection : undefined).toBeUndefined()
    expect(clone?.type === 'video_generation' ? clone.data.stale : undefined).toBeUndefined()
    expect(duplicated.edges).toContainEqual(
      expect.objectContaining({ sourceNodeId: 'prompt-1', targetNodeId: 'draft-video-1', targetHandle: 'prompt' }),
    )
    expect(Object.hasOwn(clone?.data ?? {}, 'runs')).toBe(false)
  })

  it('reorders reference edges into a deterministic contiguous order', () => {
    let workflow = addImageAssetNode(createWorkflow(), activeImage('image-a'), { x: 20, y: 260 })
    workflow = addImageAssetNode(workflow, activeImage('image-b'), { x: 20, y: 440 })
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'image-asset-1',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'image-asset-2',
      sourceHandle: 'image',
      targetNodeId: 'video-1',
      targetHandle: 'referenceImages',
    })

    const reordered = reorderWorkflowReference(workflow, 'video-1', 1, 0)
    const references = reordered.edges
      .filter((edge) => edge.targetNodeId === 'video-1' && edge.targetHandle === 'referenceImages')
      .sort((left, right) => left.order - right.order)

    expect(references.map((edge) => [edge.sourceNodeId, edge.order])).toEqual([
      ['image-asset-2', 0],
      ['image-asset-1', 1],
    ])
  })

  it('creates an immutable standalone result node from a successful run', () => {
    const run = successfulRun()
    const workflow = createVideoResultNode(createWorkflow(), run, { x: 880, y: 120 })
    const result = workflow.nodes.find((node) => node.id === 'video-result-1')

    expect(result).toEqual({
      id: 'video-result-1',
      type: 'video_result',
      position: { x: 880, y: 120 },
      data: {
        name: 'Video result 1',
        source: { kind: 'node_run', workflowId: workflow.id, runId: run.id },
        snapshot: run.output,
      },
    })
    run.output!.videoUrl = 'https://mutated.example.com/video.mp4'
    run.output!.localFilePath = 'C:\\mutated\\video.mp4'
    expect(result?.type === 'video_result' ? result.data.snapshot.videoUrl : undefined).toBe(
      'https://cdn.example.com/run-1.mp4',
    )
    expect(result?.type === 'video_result' ? result.data.snapshot.localFilePath : undefined).toBe(
      'C:\\videos\\run-1.mp4',
    )
  })

  it('rejects every supported node-producing mutation at the 500 node limit', () => {
    const base = createWorkflow()
    const prompt = base.nodes.find((node) => node.type === 'prompt')!
    const full: WorkflowDocument = {
      ...base,
      nodes: [
        ...base.nodes,
        ...Array.from({ length: 498 }, (_, index) => ({
          ...structuredClone(prompt),
          id: `limit-prompt-${index}`,
        })),
      ],
    }

    const mutations = [
      () =>
        addVideoGenerationNode(
          full,
          { x: 0, y: 0 },
          {
            provider: 'hoodmagic',
            modelConfigId: 'test-video-config',
            model: 'doubao-seedance-2-0-260128',
            resolution: '720p',
            ratio: '16:9',
            duration: 5,
            generateAudio: false,
            enableWebSearch: false,
          },
        ),
      () => addImageAssetNode(full, activeImage('limit-image'), { x: 0, y: 0 }),
      () => createVideoResultNode(full, successfulRun(), { x: 0, y: 0 }),
      () => duplicateVideoBranch(full, 'video-1'),
    ]

    const history = createHistory(full)
    for (const mutate of mutations) {
      expect(mutate).toThrow(/500/)
    }
    expect(full.nodes).toHaveLength(500)
    expect(history).toEqual(createHistory(full))
    expect(history.past).toEqual([])
  })

  it('uses one shared capacity decision for add-node and duplicate-branch mutations', () => {
    type HasCapacity = (
      workflow: WorkflowDocument,
      mutation: Readonly<{ type: 'add-node' }> | Readonly<{ type: 'duplicate-video-branch'; nodeId: string }>,
    ) => boolean
    const hasCapacity = (
      canvasModel as typeof canvasModel & {
        hasWorkflowCapacityFor?: HasCapacity
      }
    ).hasWorkflowCapacityFor
    expect(hasCapacity).toBeTypeOf('function')
    if (!hasCapacity) {
      return
    }

    const base = createWorkflow()
    const prompt = base.nodes.find((node) => node.type === 'prompt')!
    const fullNodes: WorkflowDocument = {
      ...base,
      nodes: [
        ...base.nodes,
        ...Array.from({ length: 498 }, (_, index) => ({
          ...structuredClone(prompt),
          id: `capacity-prompt-${index}`,
        })),
      ],
    }
    const starter = base.edges[0]!
    const fullDuplicateEdges: WorkflowDocument = {
      ...base,
      edges: Array.from({ length: 1_000 }, (_, index) => ({
        ...starter,
        id: `capacity-edge-${index}`,
      })),
    }

    expect(hasCapacity(base, { type: 'add-node' })).toBe(true)
    expect(hasCapacity(fullNodes, { type: 'add-node' })).toBe(false)
    expect(hasCapacity(base, { type: 'duplicate-video-branch', nodeId: 'video-1' })).toBe(true)
    expect(hasCapacity(fullDuplicateEdges, { type: 'duplicate-video-branch', nodeId: 'video-1' })).toBe(false)
  })

  it('routes every canvas capacity decision through the neutral authority', () => {
    const base = createWorkflow()
    const has = vi.spyOn(WORKFLOW_CAPACITY, 'has').mockReturnValue(false)
    expect(canvasModel.hasWorkflowCapacityFor(base, { type: 'add-node' })).toBe(false)
    expect(
      canvasModel.hasWorkflowCapacityFor(base, {
        type: 'duplicate-video-branch',
        nodeId: 'video-1',
      }),
    ).toBe(false)
    has.mockRestore()

    const sentinel = new Error('neutral capacity sentinel')
    const assert = vi.spyOn(WORKFLOW_CAPACITY, 'assert').mockImplementation(() => {
      throw sentinel
    })
    const mutations = [
      () =>
        addVideoGenerationNode(
          base,
          { x: 0, y: 0 },
          {
            provider: 'hoodmagic',
            modelConfigId: 'test-video-config',
            model: 'doubao-seedance-2-0-260128',
            resolution: '720p',
            ratio: '16:9',
            duration: 5,
            generateAudio: false,
            enableWebSearch: false,
          },
        ),
      () => addImageAssetNode(base, activeImage('neutral-capacity'), { x: 0, y: 0 }),
      () => createVideoResultNode(base, successfulRun(), { x: 0, y: 0 }),
      () => duplicateVideoBranch(base, 'video-1'),
      () =>
        connectWorkflowNodes(base, {
          sourceNodeId: 'prompt-1',
          sourceHandle: 'text',
          targetNodeId: 'video-1',
          targetHandle: 'prompt',
        }),
    ]

    for (const mutate of mutations) {
      expect(mutate).toThrow(sentinel)
    }
    assert.mockRestore()
    expect(canvasModelSource).not.toContain('MAX_WORKFLOW_NODES')
    expect(canvasModelSource).not.toContain('MAX_WORKFLOW_EDGES')
  })

  it('routes one stage Delete command through one commit while React Flow owns no delete key', () => {
    type ExecuteDelete = (
      workflow: WorkflowDocument,
      command: Readonly<
        { type: 'delete-selection' } | { type: 'delete-node'; nodeId: string } | { type: 'delete-edge'; edgeId: string }
      >,
      selection: Readonly<{ nodeId?: string; edgeIds: ReadonlySet<string> }>,
      commit: (next: WorkflowDocument) => void,
    ) => boolean
    const commandForKeydown = (
      canvasCommandModel as typeof canvasCommandModel & {
        commandForCanvasKeydown?: typeof canvasCommandModel.commandForCanvasKeydown
      }
    ).commandForCanvasKeydown
    const executeDelete = (
      canvasCommandModel as typeof canvasCommandModel & {
        executeCanvasDeleteCommand?: ExecuteDelete
      }
    ).executeCanvasDeleteCommand
    const reactFlowDeleteKeyCode = (
      canvasCommandModel as typeof canvasCommandModel & {
        CANVAS_REACT_FLOW_DELETE_KEY_CODE?: null
      }
    ).CANVAS_REACT_FLOW_DELETE_KEY_CODE
    const deleteOwnership = (
      canvasCommandModel as typeof canvasCommandModel & {
        CANVAS_DELETE_OWNERSHIP?: Readonly<{
          reactFlowDeleteKeyCode: null
          execute: ExecuteDelete
        }>
      }
    ).CANVAS_DELETE_OWNERSHIP
    type DispatchStageCommand = (
      command: ReturnType<typeof canvasCommandModel.commandForCanvasKeydown>,
      execute: (command: Readonly<{ type: 'delete-selection' | 'undo' | 'redo' }>) => void,
    ) => boolean
    const dispatchStageCommand = (
      canvasCommandModel as typeof canvasCommandModel & {
        dispatchCanvasStageCommand?: DispatchStageCommand
      }
    ).dispatchCanvasStageCommand

    const mappedCommand = commandForKeydown({
      key: 'Delete',
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
    })
    expect(mappedCommand).toBe('delete-selection')
    expect(reactFlowDeleteKeyCode).toBeNull()
    expect(deleteOwnership).toBeTypeOf('object')
    expect(deleteOwnership?.execute).toBe(executeDelete)
    expect(dispatchStageCommand).toBeTypeOf('function')
    if (!deleteOwnership || !dispatchStageCommand) {
      return
    }

    const workflow = createWorkflow()
    let history = createHistory(workflow)
    let commitCalls = 0
    const executedCommands: string[] = []
    const handled = dispatchStageCommand(mappedCommand, (command) => {
      executedCommands.push(command.type)
      expect(command.type).toBe('delete-selection')
      if (command.type !== 'delete-selection') {
        throw new Error(`Unexpected stage command: ${command.type}`)
      }
      deleteOwnership.execute(history.present, command, { nodeId: 'prompt-1', edgeIds: new Set() }, (next) => {
        commitCalls += 1
        history = commitHistory(history, next)
      })
    })

    expect(handled).toBe(true)
    expect(executedCommands).toEqual(['delete-selection'])
    expect(commitCalls).toBe(1)
    expect(history.past).toHaveLength(1)
    expect(history.present.nodes.some((node) => node.id === 'prompt-1')).toBe(false)
    expect(history.future).toEqual([])
    expect(canvasCommandDispatcherSource).toContain('executeCanvasSemanticDelete({')
    expect(canvasStageKeyboardActionsSource).toContain('dispatchCanvasStageCommand(command, executeCanvasCommand)')
    expect(canvasPresentationSource).toContain('stageOnKeyDown: handleStageKeyDown')
    expect(canvasFlowStageSource).toContain('onKeyDown={stageOnKeyDown}')
    expect(canvasFlowStagePropsSource).toContain('deleteKeyCode: CANVAS_DELETE_OWNERSHIP.reactFlowDeleteKeyCode')
  })

  it('rejects connect and branch duplication before they can exceed 1,000 edges', () => {
    const base = createWorkflow()
    const starter = base.edges[0]!
    const fullEdges: WorkflowDocument = {
      ...base,
      edges: Array.from({ length: 1_000 }, (_, index) => ({
        ...starter,
        id: `limit-edge-${index}`,
      })),
    }
    const branchOverflow: WorkflowDocument = {
      ...base,
      edges: Array.from({ length: 999 }, (_, index) => ({
        ...starter,
        id: `branch-edge-${index}`,
      })),
    }

    expect(() =>
      connectWorkflowNodes(fullEdges, {
        sourceNodeId: 'prompt-1',
        sourceHandle: 'text',
        targetNodeId: 'video-1',
        targetHandle: 'prompt',
      }),
    ).toThrow(/1,?000/)
    expect(() => duplicateVideoBranch(branchOverflow, 'video-1')).toThrow(/1,?000/)
    expect(fullEdges.edges).toHaveLength(1_000)
    expect(branchOverflow.edges).toHaveLength(999)
  })

  it('reports a conflict when server and local editable content both change during selection', () => {
    type ReconcileSelection = (
      base: WorkflowDocument,
      local: WorkflowDocument,
      response: WorkflowDocument,
      nodeId: string,
    ) => { kind: string; workflow: WorkflowDocument; shouldSave?: boolean }
    const reconcileSelection = (
      canvasModel as typeof canvasModel & {
        reconcileWorkflowSelectionResponse?: ReconcileSelection
      }
    ).reconcileWorkflowSelectionResponse
    expect(reconcileSelection).toBeTypeOf('function')
    if (!reconcileSelection) {
      return
    }

    const base = fillStarterPrompt(createWorkflow(), 'base prompt')
    const local = fillStarterPrompt(base, 'local edit during selection')
    const response: WorkflowDocument = {
      ...fillStarterPrompt(base, 'server edit during selection'),
      revision: 4,
      updatedAt: '2026-07-12T00:00:04.000Z',
      nodes: fillStarterPrompt(base, 'server edit during selection').nodes.map((node) =>
        node.id === 'video-1' && node.type === 'video_generation'
          ? { ...node, data: { ...node.data, selectedRunId: 'run-1' } }
          : node,
      ),
    }

    const result = reconcileSelection(base, local, response, 'video-1')
    const prompt = result.workflow.nodes.find((node) => node.id === 'prompt-1')

    expect(result.kind).toBe('conflict')
    expect(prompt?.type === 'prompt' ? prompt.data.text : undefined).toBe('local edit during selection')
  })

  it('accepts the complete response when only the server editable content changes', () => {
    type ReconcileSelection = (
      base: WorkflowDocument,
      local: WorkflowDocument,
      response: WorkflowDocument,
      nodeId: string,
    ) => { kind: string; workflow: WorkflowDocument; shouldSave?: boolean }
    const reconcileSelection = (
      canvasModel as typeof canvasModel & {
        reconcileWorkflowSelectionResponse?: ReconcileSelection
      }
    ).reconcileWorkflowSelectionResponse
    expect(reconcileSelection).toBeTypeOf('function')
    if (!reconcileSelection) {
      return
    }

    const base = fillStarterPrompt(createWorkflow(), 'base prompt')
    const local: WorkflowDocument = {
      ...base,
      revision: 3,
      nodes: base.nodes.map((node) =>
        node.id === 'video-1' && node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                selectedRunId: 'run-1',
                selection: pinnedSelection('run-1', 'video:run-1'),
                stale: false,
              },
            }
          : node,
      ),
    }
    const response: WorkflowDocument = {
      ...fillStarterPrompt(base, 'server edit during selection'),
      revision: 4,
      updatedAt: '2026-07-12T00:00:04.000Z',
      nodes: fillStarterPrompt(base, 'server edit during selection').nodes.map((node) =>
        node.id === 'video-1' && node.type === 'video_generation'
          ? { ...node, data: { ...node.data, selectedRunId: 'run-1' } }
          : node,
      ),
    }

    const result = reconcileSelection(base, local, response, 'video-1')
    const prompt = result.workflow.nodes.find((node) => node.id === 'prompt-1')

    expect(result.kind).toBe('resolved')
    if (result.kind !== 'resolved') {
      throw new Error('Expected a resolved server-only selection response.')
    }
    expect(result.shouldSave).toBe(false)
    expect(prompt?.type === 'prompt' ? prompt.data.text : undefined).toBe('server edit during selection')
    expect(result.workflow).toEqual(response)
  })

  it('merges response metadata and selection into local content when only local edits change', () => {
    type ReconcileSelection = (
      base: WorkflowDocument,
      local: WorkflowDocument,
      response: WorkflowDocument,
      nodeId: string,
    ) => { kind: string; workflow: WorkflowDocument; shouldSave?: boolean }
    const reconcileSelection = (
      canvasModel as typeof canvasModel & {
        reconcileWorkflowSelectionResponse?: ReconcileSelection
      }
    ).reconcileWorkflowSelectionResponse
    expect(reconcileSelection).toBeTypeOf('function')
    if (!reconcileSelection) {
      return
    }

    const base = fillStarterPrompt(createWorkflow(), 'base prompt')
    const local = fillStarterPrompt(base, 'local edit during selection')
    const response: WorkflowDocument = {
      ...base,
      revision: 4,
      updatedAt: '2026-07-12T00:00:04.000Z',
      nodes: base.nodes.map((node) =>
        node.id === 'video-1' && node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                selectedRunId: 'run-1',
                selection: pinnedSelection('run-1', 'video:run-1'),
                stale: false,
              },
            }
          : node,
      ),
    }

    const result = reconcileSelection(base, local, response, 'video-1')
    const prompt = result.workflow.nodes.find((node) => node.id === 'prompt-1')
    const video = result.workflow.nodes.find((node) => node.id === 'video-1')

    expect(result.kind).toBe('resolved')
    if (result.kind !== 'resolved') {
      throw new Error('Expected a resolved local-only selection response.')
    }
    expect(result.shouldSave).toBe(true)
    expect(prompt?.type === 'prompt' ? prompt.data.text : undefined).toBe('local edit during selection')
    expect(video?.type === 'video_generation' ? video.data.selectedRunId : undefined).toBe('run-1')
    expect(video?.type === 'video_generation' ? video.data.selection : undefined).toEqual(
      pinnedSelection('run-1', 'video:run-1'),
    )
    expect(video?.type === 'video_generation' ? video.data.stale : undefined).toBe(false)
    expect(result.workflow.revision).toBe(4)
  })

  it('does not report a conflict when an image selection event arrives before its response', () => {
    type ReconcileSelection = (
      base: WorkflowDocument,
      local: WorkflowDocument,
      response: WorkflowDocument,
      nodeId: string,
    ) => { kind: string; workflow: WorkflowDocument; shouldSave?: boolean }
    const reconcileSelection = (
      canvasModel as typeof canvasModel & {
        reconcileWorkflowSelectionResponse?: ReconcileSelection
      }
    ).reconcileWorkflowSelectionResponse
    expect(reconcileSelection).toBeTypeOf('function')
    if (!reconcileSelection) {
      return
    }

    const base = canvasModel.addImageGenerationNode(
      createWorkflow(),
      { x: 400, y: 120 },
      {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    const imageNode = base.nodes.find((node) => node.type === 'image_generation')
    expect(imageNode).toBeDefined()
    if (!imageNode || imageNode.type !== 'image_generation') {
      return
    }

    const withSelection = (workflow: WorkflowDocument): WorkflowDocument => ({
      ...workflow,
      nodes: workflow.nodes.map((node) =>
        node.id === imageNode.id && node.type === 'image_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                selectedRunId: 'image-run-1',
                selectedOutputId: 'image-output-1',
                selection: pinnedSelection('image-run-1', 'image-artifact-1'),
              },
            }
          : node,
      ),
    })
    const local = withSelection(base)
    const response: WorkflowDocument = {
      ...withSelection(base),
      revision: base.revision + 1,
      updatedAt: '2026-07-12T00:00:04.000Z',
    }

    const result = reconcileSelection(base, local, response, imageNode.id)

    expect(result.kind).toBe('resolved')
    if (result.kind !== 'resolved') {
      throw new Error('Expected the echoed image selection to resolve without conflict.')
    }
    expect(result.shouldSave).toBe(false)
    expect(result.workflow).toEqual(response)
  })

  it('creates a V2 image result with only a pinned artifact binding', () => {
    const base = addImageGenerationNode(
      createWorkflow(),
      { x: 200, y: 200 },
      {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    const source = base.nodes.find((node) => node.type === 'image_generation')
    if (!source) throw new Error('Expected the V2 result fixture to contain an image generator.')
    const artifact: GenerationArtifact = {
      id: 'artifact-v2-1',
      runId: 'run-v2-1',
      workflowId: base.id,
      nodeId: source.id,
      mediaKind: 'image',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-v2-1' },
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      metadata: { contentHash: 'a'.repeat(64) },
      createdAt: '2026-07-28T00:00:00.000Z',
    }

    const updated = createImageResultNodeFromGenerationArtifact(base, artifact, { x: 600, y: 200 })
    const result = updated.nodes.at(-1)

    expect(result).toMatchObject({
      type: 'image_result',
      data: {
        binding: {
          mode: 'pinned',
          sourceNodeId: source.id,
          runId: artifact.runId,
          artifactId: artifact.id,
        },
      },
    })
    expect(result?.data).not.toHaveProperty('snapshot')
    expect(result?.data).not.toHaveProperty('source')
  })

  it('creates an audio result only from an available controlled-local artifact', () => {
    const base = addAudioGenerationNode(
      createWorkflow(),
      { x: 200, y: 200 },
      {
        modelConfigId: 'audio-config',
        providerId: 'speech-provider',
        model: 'tts-1',
        voice: 'nova',
        responseFormat: 'mp3',
        speed: 1,
      },
    )
    const source = base.nodes.find((node) => node.type === 'audio_generation')
    if (!source) throw new Error('Expected the fixture to contain an audio generator.')
    const artifact: GenerationArtifact = {
      id: 'audio-artifact-1',
      runId: 'audio-run-1',
      workflowId: base.id,
      nodeId: source.id,
      mediaKind: 'audio',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-audio://artifact/audio-artifact-1' },
      contentIdentity: `sha256:${'b'.repeat(64)}`,
      metadata: { mimeType: 'audio/mpeg' },
      createdAt: '2026-07-28T00:00:00.000Z',
    }

    const updated = createAudioResultNodeFromGenerationArtifact(base, artifact, { x: 600, y: 200 })
    expect(updated.nodes.at(-1)).toMatchObject({
      type: 'audio_result',
      data: {
        binding: {
          mode: 'pinned',
          sourceNodeId: source.id,
          runId: artifact.runId,
          artifactId: artifact.id,
        },
      },
    })
    expect(() =>
      createAudioResultNodeFromGenerationArtifact(
        base,
        { ...artifact, locator: { kind: 'remote_reference', url: 'https://example.test/temporary.mp3' } },
        { x: 600, y: 200 },
      ),
    ).toThrow()
  })

  it('switches a generated reference edge between immutable pinning and following the active output', () => {
    let workflow = addVideoGenerationNode(
      fillStarterPrompt(createWorkflow()),
      { x: 760, y: 320 },
      {
        provider: 'hoodmagic',
        modelConfigId: 'test-video-config',
        model: 'contract-backed-video-model',
        resolution: '720p',
        ratio: '16:9',
        duration: 5,
        generateAudio: false,
        enableWebSearch: false,
      },
    )
    workflow = connectWorkflowNodes(workflow, {
      sourceNodeId: 'video-1',
      sourceHandle: 'video',
      targetNodeId: 'draft-video-1',
      targetHandle: 'referenceVideos',
    })
    const edge = workflow.edges.find((candidate) => candidate.targetHandle === 'referenceVideos')
    expect(edge).toBeDefined()
    if (!edge) throw new Error('generated reference edge missing')

    const pinned = setWorkflowEdgeBinding(workflow, edge.id, {
      mode: 'pinned',
      runId: 'run-old',
      artifactId: 'video:run-old',
    })
    expect(pinned.edges.find((candidate) => candidate.id === edge.id)?.binding).toEqual({
      mode: 'pinned',
      sourceNodeId: 'video-1',
      runId: 'run-old',
      artifactId: 'video:run-old',
    })

    const following = setWorkflowEdgeBinding(pinned, edge.id, { mode: 'follow_active' })
    expect(following.edges.find((candidate) => candidate.id === edge.id)?.binding).toEqual({
      mode: 'follow_active',
      sourceNodeId: 'video-1',
    })
  })

  it('atomically merges selected image state and downstream stale state while preserving a local prompt edit', () => {
    const baseWithImage = canvasModel.addImageGenerationNode(
      createWorkflow(),
      { x: 400, y: 120 },
      {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    const imageNode = baseWithImage.nodes.find((node) => node.type === 'image_generation')
    if (!imageNode || imageNode.type !== 'image_generation') throw new Error('Expected image node.')
    const base: WorkflowDocument = {
      ...baseWithImage,
      nodes: baseWithImage.nodes.map((node) =>
        node.id === 'video-1' && node.type === 'video_generation'
          ? { ...node, data: { ...node.data, stale: false } }
          : node,
      ),
    }
    const local = fillStarterPrompt(base, 'local edit during image selection')
    const response: WorkflowDocument = {
      ...base,
      revision: base.revision + 1,
      updatedAt: '2026-07-12T00:00:04.000Z',
      nodes: base.nodes.map((node) => {
        if (node.id === imageNode.id && node.type === 'image_generation') {
          return {
            ...node,
            data: {
              ...node.data,
              selectedRunId: 'image-run-2',
              selectedOutputId: 'image-output-2',
              selection: pinnedSelection('image-run-2', 'image-artifact-2'),
            },
          }
        }
        return node.id === 'video-1' && node.type === 'video_generation'
          ? { ...node, data: { ...node.data, stale: true } }
          : node
      }),
    }

    const result = canvasModel.reconcileWorkflowSelectionResponse(base, local, response, imageNode.id)

    expect(result.kind).toBe('resolved')
    if (result.kind !== 'resolved') throw new Error('Expected resolved selection response.')
    expect(result.shouldSave).toBe(true)
    const prompt = result.workflow.nodes.find((node) => node.id === 'prompt-1')
    const image = result.workflow.nodes.find((node) => node.id === imageNode.id)
    const video = result.workflow.nodes.find((node) => node.id === 'video-1')
    expect(prompt?.type === 'prompt' ? prompt.data.text : undefined).toBe('local edit during image selection')
    expect(image?.type === 'image_generation' ? image.data.selection : undefined).toEqual(
      pinnedSelection('image-run-2', 'image-artifact-2'),
    )
    expect(video?.type === 'video_generation' ? video.data.stale : undefined).toBe(true)
  })

  it('does not let an older selection response overwrite a newer document event', () => {
    const base = createWorkflow()
    const response: WorkflowDocument = {
      ...base,
      revision: 2,
      nodes: base.nodes.map((node) =>
        node.id === 'video-1' && node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                selectedRunId: 'run-first',
                selection: pinnedSelection('run-first', 'video:run-first', 0),
              },
            }
          : node,
      ),
    }
    const newerEvent: WorkflowDocument = {
      ...response,
      revision: 3,
      updatedAt: '2026-07-12T00:00:03.000Z',
      nodes: response.nodes.map((node) =>
        node.id === 'video-1' && node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                selectedRunId: 'run-second',
                selection: pinnedSelection('run-second', 'video:run-second', 1),
              },
            }
          : node,
      ),
    }

    const result = canvasModel.reconcileWorkflowSelectionResponse(base, newerEvent, response, 'video-1')

    expect(result.kind).toBe('resolved')
    if (result.kind !== 'resolved') throw new Error('Expected newer event to resolve.')
    expect(result.shouldSave).toBe(false)
    expect(result.workflow).toEqual(newerEvent)
  })

  it('keeps image and video selection state outside undo and redo history', () => {
    const withImage = canvasModel.addImageGenerationNode(
      createWorkflow(),
      { x: 420, y: 160 },
      {
        providerProfileId: 'profile-1',
        modelConfigId: 'model-1',
        size: '1024x1024',
        quality: 'high',
        outputFormat: 'png',
        count: 1,
      },
    )
    const edited = fillStarterPrompt(withImage, 'undoable prompt edit')
    let history = commitHistory(createHistory(withImage), edited)
    const selected: WorkflowDocument = {
      ...edited,
      revision: 2,
      nodes: edited.nodes.map((node) => {
        if (node.type === 'video_generation') {
          return {
            ...node,
            data: {
              ...node.data,
              selectedRunId: 'video-run-selected',
              selection: pinnedSelection('video-run-selected', 'video:video-run-selected'),
              stale: true,
            },
          }
        }
        if (node.type === 'image_generation') {
          return {
            ...node,
            data: {
              ...node.data,
              selectedRunId: 'image-run-selected',
              selectedOutputId: 'image-output-selected',
              selection: pinnedSelection('image-run-selected', 'image-artifact-selected'),
              stale: false,
            },
          }
        }
        return node
      }),
    }
    history = commitHistory(history, selected)
    expect(history.past).toHaveLength(1)

    const undone = undoHistory(history)
    const redone = redoHistory(undone)
    for (const document of [undone.present, redone.present]) {
      const video = document.nodes.find((node) => node.type === 'video_generation')
      const image = document.nodes.find((node) => node.type === 'image_generation')
      expect(video?.type === 'video_generation' ? video.data.selection : undefined).toEqual(
        pinnedSelection('video-run-selected', 'video:video-run-selected'),
      )
      expect(video?.type === 'video_generation' ? video.data.stale : undefined).toBe(true)
      expect(image?.type === 'image_generation' ? image.data.selection : undefined).toEqual(
        pinnedSelection('image-run-selected', 'image-artifact-selected'),
      )
      expect(image?.type === 'image_generation' ? image.data.selectedOutputId : undefined).toBe('image-output-selected')
    }
    expect(undone.present.nodes.find((node) => node.type === 'prompt')).toMatchObject({ data: { text: '' } })
    expect(redone.present.nodes.find((node) => node.type === 'prompt')).toMatchObject({
      data: { text: 'undoable prompt edit' },
    })
  })
})

describe('workflow autosave queue', () => {
  it('keeps viewport-only changes out of graph autosave and document-event conflicts', async () => {
    const initial = createWorkflow()
    const save = vi.fn(async (workflow: WorkflowDocument) => workflow)
    const queue = new WorkflowAutosaveQueue(initial, save)
    const localViewportOnly = {
      ...initial,
      viewport: { x: 450, y: -220, zoom: 1.3 },
    }

    queue.enqueue(localViewportOnly)
    await expect(queue.flush()).resolves.toEqual(initial)
    expect(save).not.toHaveBeenCalled()

    const serverViewportOnly = {
      ...initial,
      revision: 1,
      viewport: { x: -900, y: 300, zoom: 0.7 },
    }
    expect(canvasModel.reconcileWorkflowDocumentEvent(initial, localViewportOnly, serverViewportOnly)).toEqual({
      kind: 'resolved',
      workflow: serverViewportOnly,
      shouldSave: false,
    })
  })

  it('accepts an own-save document event echo without reporting a false conflict', () => {
    const base = createWorkflow()
    const local = fillStarterPrompt(base, 'saved prompt')
    const echoed: WorkflowDocument = {
      ...local,
      revision: 1,
      updatedAt: '2026-07-12T00:00:01.000Z',
      edges: local.edges.map((edge) => ({
        ...edge,
        binding: { mode: 'follow_active' as const, sourceNodeId: edge.sourceNodeId },
      })),
      appliedCanvasCommands: [
        {
          commandId: 'command-own-save-echo',
          graphRevision: 1,
          changedNodeIds: [local.nodes[0]?.id ?? 'starter-prompt'],
          changedEdgeIds: [],
          appliedAt: '2026-07-12T00:00:01.000Z',
        },
      ],
    }

    expect(canvasModel.reconcileWorkflowDocumentEvent(base, local, echoed)).toEqual({
      kind: 'resolved',
      workflow: echoed,
      shouldSave: false,
    })
  })

  it('ignores an out-of-order document event older than the autosave baseline', () => {
    const base: WorkflowDocument = { ...createWorkflow(), revision: 3 }
    const local = fillStarterPrompt(base, 'newest local projection')
    const delayed: WorkflowDocument = {
      ...fillStarterPrompt(base, 'obsolete server projection'),
      revision: 2,
    }

    expect(canvasModel.reconcileWorkflowDocumentEvent(base, local, delayed)).toEqual({
      kind: 'resolved',
      workflow: local,
      shouldSave: false,
    })
  })

  it('rebases a dirty edit on a newer document event and ignores the invalidated stale save', async () => {
    const initial = createWorkflow()
    let rejectFirst!: (reason: unknown) => void
    const firstSave = new Promise<WorkflowDocument>((_resolve, reject) => {
      rejectFirst = reject
    })
    const saves: Array<{ workflow: WorkflowDocument; expectedRevision: number }> = []
    const queue = new WorkflowAutosaveQueue(initial, async (workflow, expectedRevision) => {
      saves.push({ workflow, expectedRevision })
      if (saves.length === 1) return firstSave
      return { ...workflow, revision: expectedRevision + 1, updatedAt: '2026-07-12T00:00:03.000Z' }
    })
    const local = fillStarterPrompt(initial, 'local edit while generation completed')
    queue.enqueue(local)
    await Promise.resolve()
    expect(saves).toHaveLength(1)

    const server: WorkflowDocument = {
      ...initial,
      revision: 1,
      updatedAt: '2026-07-12T00:00:02.000Z',
      nodes: initial.nodes.map((node) =>
        node.type === 'video_generation'
          ? {
              ...node,
              data: {
                ...node.data,
                selectedRunId: 'auto-run-1',
                selection: {
                  policy: 'auto_latest_success',
                  runId: 'auto-run-1',
                  artifactId: 'video:auto-run-1',
                  acceptedAt: '2026-07-12T00:00:01.000Z',
                  submissionSequence: 0,
                  availability: 'available',
                  hasNewerVersion: false,
                },
              },
            }
          : node,
      ),
    }
    const resolution = canvasModel.reconcileWorkflowDocumentEvent(queue.getAcknowledgedWorkflow(), local, server)
    expect(resolution.kind).toBe('resolved')
    if (resolution.kind !== 'resolved') throw new Error('Expected event rebase to resolve.')
    expect(resolution.shouldSave).toBe(true)
    queue.acceptRemote(server)
    queue.enqueue(resolution.workflow)
    rejectFirst(Object.assign(new Error('stale revision'), { name: 'StaleWorkflowRevisionError' }))

    const acknowledged = await queue.flush()

    expect(saves).toHaveLength(2)
    expect(saves[1]?.expectedRevision).toBe(1)
    const savedPrompt = saves[1]?.workflow.nodes.find((node) => node.type === 'prompt')
    const savedVideo = saves[1]?.workflow.nodes.find((node) => node.type === 'video_generation')
    expect(savedPrompt?.type === 'prompt' ? savedPrompt.data.text : undefined).toBe(
      'local edit while generation completed',
    )
    expect(savedVideo?.type === 'video_generation' ? savedVideo.data.selection : undefined).toEqual(
      server.nodes.find((node) => node.type === 'video_generation')?.data.selection,
    )
    expect(acknowledged.revision).toBe(2)
    expect(queue.getSnapshot()).toMatchObject({ status: 'idle', acknowledgedRevision: 2 })
  })

  it('rechecks retry preflight after awaited work and immediately before submission', async () => {
    type SubmitRetryWithPreflight = <Acknowledged, Result>(options: {
      getDisabledReason: () => string | undefined
      waitForSelection: () => Promise<unknown>
      flush: () => Promise<Acknowledged>
      submit: (acknowledged: Acknowledged) => Promise<Result>
    }) => Promise<Result>
    const submitRetryWithPreflight = (
      canvasModel as typeof canvasModel & {
        submitRetryWithPreflight?: SubmitRetryWithPreflight
      }
    ).submitRetryWithPreflight
    expect(submitRetryWithPreflight).toBeTypeOf('function')
    if (!submitRetryWithPreflight) {
      return
    }

    let selectionInFlight = false
    let finishFlush: ((value: { revision: number }) => void) | undefined
    let markFlushStarted: (() => void) | undefined
    const flushStarted = new Promise<void>((resolve) => {
      markFlushStarted = resolve
    })
    const flush = new Promise<{ revision: number }>((resolve) => {
      finishFlush = resolve
    })
    let submitCount = 0
    let guardCount = 0

    const submission = submitRetryWithPreflight({
      getDisabledReason: () => {
        guardCount += 1
        return selectionInFlight ? 'Version selection is in progress.' : undefined
      },
      waitForSelection: async () => undefined,
      flush: async () => {
        markFlushStarted?.()
        return flush
      },
      submit: async () => {
        submitCount += 1
        return 'submitted'
      },
    })

    await flushStarted
    selectionInFlight = true
    finishFlush?.({ revision: 7 })

    await expect(submission).rejects.toThrow(/selection/i)
    expect(guardCount).toBe(2)
    expect(submitCount).toBe(0)
  })

  it.each(['successful selection', 'recoverable selection failure'])(
    'queues the latest edit immediately after %s clears without another edit, flush, or unmount',
    async () => {
      type SelectionAutosaveGate = {
        begin: () => void
        defer: (workflow: WorkflowDocument) => boolean
        finish: (schedule: (workflow: WorkflowDocument) => void) => void
      }
      type SelectionAutosaveGateConstructor = new () => SelectionAutosaveGate
      const Gate = (
        canvasModel as typeof canvasModel & {
          WorkflowSelectionAutosaveGate?: SelectionAutosaveGateConstructor
        }
      ).WorkflowSelectionAutosaveGate
      expect(Gate).toBeTypeOf('function')
      if (!Gate) {
        return
      }

      let savedPrompt = ''
      let markSaved: (() => void) | undefined
      const saved = new Promise<void>((resolve) => {
        markSaved = resolve
      })
      const queue = new WorkflowAutosaveQueue(createWorkflow(), async (workflow, expectedRevision) => {
        const prompt = workflow.nodes.find((node) => node.id === 'prompt-1')
        savedPrompt = prompt?.type === 'prompt' ? prompt.data.text : ''
        markSaved?.()
        return { ...workflow, revision: expectedRevision + 1 }
      })
      const gate = new Gate()

      gate.begin()
      expect(gate.defer(fillStarterPrompt(createWorkflow(), 'first edit during selection'))).toBe(true)
      expect(gate.defer(fillStarterPrompt(createWorkflow(), 'latest edit during selection'))).toBe(true)
      gate.finish((workflow) => queue.enqueue(workflow))

      await saved
      expect(savedPrompt).toBe('latest edit during selection')
    },
  )

  it('preserves and composes semantic operation envelopes while selection is active', () => {
    type SelectionAutosaveGate = {
      begin: () => void
      defer: (
        workflow: WorkflowDocument,
        operations?: readonly CanvasOperation[],
        operationBase?: WorkflowDocument,
      ) => boolean
      rebase: (operationBase: WorkflowDocument, workflow: WorkflowDocument) => boolean
      finish: (
        schedule: (
          workflow: WorkflowDocument,
          operations?: readonly CanvasOperation[],
          operationBase?: WorkflowDocument,
        ) => void,
      ) => void
    }
    type SelectionAutosaveGateConstructor = new () => SelectionAutosaveGate
    const Gate = (
      canvasModel as typeof canvasModel & {
        WorkflowSelectionAutosaveGate?: SelectionAutosaveGateConstructor
      }
    ).WorkflowSelectionAutosaveGate
    expect(Gate).toBeTypeOf('function')
    if (!Gate) return

    const base = createWorkflow()
    const first = fillStarterPrompt(base, 'first semantic edit')
    const second = {
      ...structuredClone(first),
      nodes: first.nodes.map((node) =>
        node.id === 'prompt-1' ? { ...structuredClone(node), position: { x: 280, y: 160 } } : structuredClone(node),
      ),
    }
    const prompt = first.nodes.find((node) => node.id === 'prompt-1')
    const updatedPrompt = first.nodes.find((node) => node.id === 'prompt-1')
    if (!prompt || !updatedPrompt) throw new Error('Expected starter prompt.')
    const firstOperations: readonly CanvasOperation[] = [{ type: 'replace_nodes', nodes: [updatedPrompt] }]
    const secondOperations: readonly CanvasOperation[] = [
      { type: 'move_nodes', positions: { [prompt.id]: { x: 280, y: 160 } } },
    ]
    const scheduled: Array<{
      workflow: WorkflowDocument
      operations?: readonly CanvasOperation[]
      operationBase?: WorkflowDocument
    }> = []
    const gate = new Gate()

    gate.begin()
    expect(gate.defer(first, firstOperations, base)).toBe(true)
    expect(gate.defer(second, secondOperations, first)).toBe(true)
    const authoritative = {
      ...structuredClone(base),
      revision: base.revision + 1,
      nodes: base.nodes.map((node) =>
        node.type === 'video_generation'
          ? { ...structuredClone(node), data: { ...node.data, selectedRunId: 'run-selected' } }
          : structuredClone(node),
      ),
    }
    const target = {
      ...structuredClone(second),
      revision: authoritative.revision,
      nodes: second.nodes.map((node) => {
        const authoritativeNode = authoritative.nodes.find((candidate) => candidate.id === node.id)
        return node.type === 'video_generation' && authoritativeNode?.type === 'video_generation'
          ? {
              ...structuredClone(node),
              data: { ...node.data, selectedRunId: authoritativeNode.data.selectedRunId },
            }
          : structuredClone(node)
      }),
    }
    expect(gate.rebase(authoritative, target)).toBe(true)
    gate.finish((workflow, operations, operationBase) => {
      scheduled.push({
        workflow,
        ...(operations ? { operations } : {}),
        ...(operationBase ? { operationBase } : {}),
      })
    })

    expect(scheduled).toHaveLength(1)
    expect(scheduled[0]?.operationBase).toEqual(authoritative)
    expect(reduceCanvasOperations(authoritative, scheduled[0]?.operations ?? []).workflow.nodes).toEqual(target.nodes)
  })

  it('waits for the selection barrier then flushes the getter latest draft on disposal', async () => {
    type FlushOnDispose = (
      queue: WorkflowAutosaveQueue,
      getWorkflow: () => WorkflowDocument,
      barrier?: Promise<unknown>,
    ) => void
    const flushOnDispose = (
      canvasModel as typeof canvasModel & {
        flushWorkflowOnDispose?: FlushOnDispose
      }
    ).flushWorkflowOnDispose
    expect(flushOnDispose).toBeTypeOf('function')
    expect(flushOnDispose?.length).toBe(3)
    if (!flushOnDispose) {
      return
    }

    let releaseSelection: (() => void) | undefined
    const selectionBarrier = new Promise<void>((resolve) => {
      releaseSelection = resolve
    })
    let savedPrompt = ''
    let saveCount = 0
    let markSaved: (() => void) | undefined
    const saved = new Promise<void>((resolve) => {
      markSaved = resolve
    })
    const queue = new WorkflowAutosaveQueue(createWorkflow(), async (workflow, expectedRevision) => {
      saveCount += 1
      const prompt = workflow.nodes.find((node) => node.id === 'prompt-1')
      savedPrompt = prompt?.type === 'prompt' ? prompt.data.text : ''
      markSaved?.()
      return { ...workflow, revision: expectedRevision + 1 }
    })
    let latest = fillStarterPrompt(createWorkflow(), 'draft before selection settled')

    flushOnDispose(queue, () => latest, selectionBarrier)
    await Promise.resolve()
    await Promise.resolve()

    expect(saveCount).toBe(0)

    latest = fillStarterPrompt(createWorkflow(), 'latest draft after selection settled')
    releaseSelection?.()
    await saved

    expect(saveCount).toBe(1)
    expect(savedPrompt).toBe('latest draft after selection settled')
  })

  it('flushes an unchanged acknowledged document without creating a redundant revision', async () => {
    let saveCount = 0
    const workflow = createWorkflow()
    const queue = new WorkflowAutosaveQueue(workflow, async (candidate) => {
      saveCount += 1
      return candidate
    })

    const acknowledged = await queue.flush(structuredClone(workflow))

    expect(saveCount).toBe(0)
    expect(acknowledged.revision).toBe(0)
  })

  it('serializes saves, coalesces in-flight edits, and flushes the latest acknowledged revision', async () => {
    let releaseFirstSave: (() => void) | undefined
    const firstSaveGate = new Promise<void>((resolve) => {
      releaseFirstSave = resolve
    })
    const calls: Array<{ prompt: string; expectedRevision: number }> = []
    let activeSaves = 0
    let maximumActiveSaves = 0

    const queue = new WorkflowAutosaveQueue(createWorkflow(), async (workflow, expectedRevision) => {
      activeSaves += 1
      maximumActiveSaves = Math.max(maximumActiveSaves, activeSaves)
      const prompt = workflow.nodes.find((node) => node.id === 'prompt-1')
      calls.push({
        prompt: prompt?.type === 'prompt' ? prompt.data.text : '',
        expectedRevision,
      })
      if (calls.length === 1) {
        await firstSaveGate
      }
      activeSaves -= 1
      return { ...workflow, revision: expectedRevision + 1, updatedAt: `${createdAt}-${expectedRevision + 1}` }
    })

    queue.enqueue(fillStarterPrompt(createWorkflow(), 'draft one'))
    await Promise.resolve()
    queue.enqueue(fillStarterPrompt(createWorkflow(), 'draft two'))
    queue.enqueue(fillStarterPrompt(createWorkflow(), 'latest draft'))
    releaseFirstSave?.()

    const acknowledged = await queue.flush()

    expect(maximumActiveSaves).toBe(1)
    expect(calls).toEqual([
      { prompt: 'draft one', expectedRevision: 0 },
      { prompt: 'latest draft', expectedRevision: 1 },
    ])
    expect(acknowledged.revision).toBe(2)
  })

  it('pauses on a stale revision until the canvas is reloaded', async () => {
    const queue = new WorkflowAutosaveQueue(createWorkflow(), async () => {
      throw new Error('Workflow revision is stale: expected 0, current 1.')
    })
    const workflow = fillStarterPrompt(createWorkflow())

    queue.enqueue(workflow)
    await expect(queue.flush()).rejects.toThrow(/revision is stale/i)

    expect(queue.getSnapshot()).toEqual(expect.objectContaining({ status: 'conflict', acknowledgedRevision: 0 }))
  })

  it('keeps the atomic local reference pending and exposes conflict while the server stays unchanged', async () => {
    const server = createWorkflow()
    const local = insertAndConnectReferenceAsset(
      server,
      activeAsset('conflict-pending-image', 'Image'),
      { x: 20, y: 160 },
      { targetNodeId: 'video-1', targetHandle: 'referenceImages' },
    )
    const history = commitHistory(createHistory(server), local)
    const queue = new WorkflowAutosaveQueue(server, async () => {
      throw new Error('Workflow revision is stale: expected 0, current 1.')
    })

    queue.enqueue(history.present)
    await expect(queue.flush()).rejects.toThrow(/revision is stale/i)

    expect(server.nodes).toHaveLength(createWorkflow().nodes.length)
    expect(server.edges).toHaveLength(createWorkflow().edges.length)
    expect(history.present.nodes).toHaveLength(server.nodes.length + 1)
    expect(history.present.edges).toHaveLength(server.edges.length + 1)
    expect(queue.getSnapshot()).toEqual(
      expect.objectContaining({ status: 'conflict', acknowledgedRevision: server.revision }),
    )
  })

  it('also pauses autosave when the flushed Run command reports a stale revision', () => {
    const queue = new WorkflowAutosaveQueue(createWorkflow(), async (workflow) => workflow)

    queue.reportConflict(new Error('Workflow revision is stale: expected 1, current 2.'))

    expect(queue.getSnapshot()).toEqual(expect.objectContaining({ status: 'conflict', acknowledgedRevision: 0 }))
  })

  it('allows an image editor exactly one identity-bound baseline image edge', () => {
    const defaults = {
      providerProfileId: 'profile-1',
      modelConfigId: 'model-1',
      size: '1024x1024',
      quality: 'auto' as const,
      outputFormat: 'png' as const,
      count: 1,
    }
    let workflow = addImageGenerationNode(createWorkflow(), { x: 0, y: 0 }, defaults)
    workflow = addImageGenerationNode(workflow, { x: 320, y: 0 }, defaults)
    workflow = addImageGenerationNode(workflow, { x: 640, y: 0 }, { ...defaults, functionMode: 'image_editor' })
    const imageNodes = workflow.nodes.filter((node) => node.type === 'image_generation')
    const [source, otherSource] = imageNodes.filter((node) => node.data.functionMode !== 'image_editor')
    const editor = imageNodes.find((node) => node.data.functionMode === 'image_editor')
    if (!source || !otherSource || !editor) throw new Error('Image editor fixture is incomplete.')

    const connected = connectWorkflowNodes(workflow, {
      sourceNodeId: source.id,
      sourceHandle: 'image',
      targetNodeId: editor.id,
      targetHandle: 'referenceImages',
    })
    const baseline = connected.edges.filter(
      (edge) => edge.targetNodeId === editor.id && edge.targetHandle === 'referenceImages',
    )
    expect(baseline).toHaveLength(1)
    expect(baseline[0]).toMatchObject({
      sourceNodeId: source.id,
      targetNodeId: editor.id,
      sourceHandle: 'image',
      targetHandle: 'referenceImages',
    })

    const secondBaseline = {
      sourceNodeId: otherSource.id,
      sourceHandle: 'image' as const,
      targetNodeId: editor.id,
      targetHandle: 'referenceImages' as const,
    }
    expect(canConnectWorkflowNodes(connected, secondBaseline)).toBe(false)
    expect(() => connectWorkflowNodes(connected, secondBaseline)).toThrow()
    expect(
      connected.edges.filter((edge) => edge.targetNodeId === editor.id && edge.targetHandle === 'referenceImages'),
    ).toEqual(baseline)
  })
})
