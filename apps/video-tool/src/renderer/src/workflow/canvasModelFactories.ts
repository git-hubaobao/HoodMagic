import type {
  AssetItem,
  AssetType,
  VideoProviderType,
  VideoRatio,
  VideoResolution,
  WorkflowAudioGenerationNode,
  WorkflowDocument,
  WorkflowImageGenerationNode,
  WorkflowVideoGenerationNode,
  WorkflowPosition,
} from '@hoodmagic/video-core'

import { canvasAudioData, canvasImageData, canvasTextData, canvasVideoData } from '../../../shared/nativeTools/canvasDefaults'
import { rendererError } from '../i18n'
import { inferImageParameterSelection } from '../image/imageGenerationParameters'
import { referenceAssetNodeData } from './canvasAssetBindings'
import { assertWorkflowCapacityFor } from './canvasCapacityModel'
import { cloneCanvasModelValue as clone, createCanvasSequentialId as createSequentialId } from './canvasModelInternals'

export type VideoGenerationDefaults = Readonly<{
  provider?: VideoProviderType
  model?: string
  /** Unified media catalog identity. Legacy provider/model fields remain as a
   * compatibility snapshot for older workflow documents. */
  modelConfigId: string
  resolution: VideoResolution
  ratio: VideoRatio
  duration: number
  generateAudio: boolean
  enableWebSearch: boolean
  watermark?: boolean
  returnLastFrame?: boolean
  functionMode?: 'generate' | 'video_editor' | 'video_extender'
  generationMode?: WorkflowVideoGenerationNode['data']['generationMode']
  primarySource?: WorkflowVideoGenerationNode['data']['primarySource']
  primarySourceNodeId?: WorkflowVideoGenerationNode['data']['primarySourceNodeId']
  sourceAsset?: WorkflowVideoGenerationNode['data']['sourceAsset']
  outputFormat?: WorkflowVideoGenerationNode['data']['outputFormat']
}>

export type ImageGenerationDefaults = Readonly<{
  providerProfileId: string
  modelConfigId: string
  aspectRatio?: WorkflowImageGenerationNode['data']['aspectRatio']
  resolutionTier?: WorkflowImageGenerationNode['data']['resolutionTier']
  size: string
  quality: WorkflowImageGenerationNode['data']['quality']
  outputFormat: WorkflowImageGenerationNode['data']['outputFormat']
  count: number
  functionMode?: 'generate' | 'image_editor'
}>

export type TextGenerationDefaults = Readonly<{
  modelConfigId: string
  providerId: string
  model: string
}>

export type AudioGenerationDefaults = Readonly<{
  modelConfigId: string
  providerId: string
  model: string
  parameterState?: WorkflowAudioGenerationNode['data']['parameterState']
  voice?: string
  responseFormat?: NonNullable<WorkflowAudioGenerationNode['data']['responseFormat']>
  speed?: number
}>

export type CanvasGenerationDraftFamily = 'audio' | 'image' | 'text' | 'video'

/**
 * Renderer-created generators must never share the permanent family namespace.
 * Main replaces this transient identity once it accepts the add_nodes command.
 */
export const createCanvasGenerationDraftId = (
  workflow: WorkflowDocument,
  family: CanvasGenerationDraftFamily,
): string => createSequentialId(workflow, `draft-${family}`)

export const addVideoGenerationNode = (
  workflow: WorkflowDocument,
  position: WorkflowPosition,
  defaults: VideoGenerationDefaults,
  _historicalRunNodeIds: ReadonlySet<string> = new Set(),
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  const id = createCanvasGenerationDraftId(workflow, 'video')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: 'video_generation',
        position: clone(position),
        data: canvasVideoData(defaults),
      },
    ],
  }
}

const assertImageDefaults = (defaults: ImageGenerationDefaults): void => {
  const hasAspectRatio = defaults.aspectRatio !== undefined
  const hasResolutionTier = defaults.resolutionTier !== undefined
  if (
    !defaults.size.trim() ||
    hasAspectRatio !== hasResolutionTier ||
    (hasAspectRatio &&
      !['smart', '21:9', '16:9', '3:2', '4:3', '1:1', '3:4', '2:3', '9:16', '1:4', '1:8', '4:1', '4:5', '5:4', '8:1'].includes(defaults.aspectRatio ?? '')) ||
    (hasResolutionTier && !['512px', '1k', '2k', '4k'].includes(defaults.resolutionTier ?? '')) ||
    !['auto', 'low', 'medium', 'high', 'xhigh', 'max'].includes(defaults.quality) ||
    !['png', 'jpeg', 'webp'].includes(defaults.outputFormat) ||
    !Number.isSafeInteger(defaults.count) ||
    defaults.count < 1
  ) {
    throw rendererError('canvasOperationFailed')
  }
}

export const addImageGenerationNode = (
  workflow: WorkflowDocument,
  position: WorkflowPosition,
  defaults: ImageGenerationDefaults,
  _historicalRunNodeIds: ReadonlySet<string> = new Set(),
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  assertImageDefaults(defaults)
  const id = createCanvasGenerationDraftId(workflow, 'image')
  const inferredIntent = inferImageParameterSelection(defaults.size)
  const aspectRatio = defaults.aspectRatio ?? inferredIntent.ratio
  const resolutionTier = defaults.resolutionTier ?? inferredIntent.resolution
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: 'image_generation',
        position: clone(position),
        data: canvasImageData({ ...defaults, aspectRatio, resolutionTier }),
      },
    ],
  }
}

export const addAssetNode = (
  workflow: WorkflowDocument,
  asset: AssetItem,
  position: WorkflowPosition,
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  if (
    asset.status !== 'Active' ||
    (asset.assetType !== 'Image' && asset.assetType !== 'Video' && asset.assetType !== 'Audio')
  ) {
    throw rendererError('activeAssetOnly')
  }

  const nodeType =
    asset.assetType === 'Image' ? 'image_asset' : asset.assetType === 'Video' ? 'video_asset' : 'audio_asset'
  const id = createSequentialId(workflow, `${asset.assetType.toLowerCase()}-asset`)
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: nodeType,
        position: clone(position),
        data: referenceAssetNodeData(asset),
      },
    ],
  }
}

export const addTextGenerationNode = (
  workflow: WorkflowDocument,
  position: WorkflowPosition,
  defaults: TextGenerationDefaults,
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  const id = createCanvasGenerationDraftId(workflow, 'text')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: 'text_generation',
        position: clone(position),
        data: canvasTextData(defaults),
      },
    ],
  }
}

export const addAudioGenerationNode = (
  workflow: WorkflowDocument,
  position: WorkflowPosition,
  defaults: AudioGenerationDefaults,
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  const id = createCanvasGenerationDraftId(workflow, 'audio')
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: 'audio_generation',
        position: clone(position),
        data: canvasAudioData(defaults),
      },
    ],
  }
}

export const addEmptyAssetNode = (
  workflow: WorkflowDocument,
  mediaType: AssetType,
  position: WorkflowPosition,
): WorkflowDocument => {
  assertWorkflowCapacityFor(workflow, { type: 'add-node' })
  const nodeType = mediaType === 'Image' ? 'image_asset' : mediaType === 'Video' ? 'video_asset' : 'audio_asset'
  const prefix = `${mediaType.toLowerCase()}-asset`
  const id = createSequentialId(workflow, prefix)
  return {
    ...workflow,
    nodes: [
      ...workflow.nodes,
      {
        id,
        type: nodeType,
        position: clone(position),
        data: {
          placeholder: true,
          assetId: `placeholder:${id}`,
          assetUrl: '',
          name: `${mediaType} ${id.slice(prefix.length + 1)}`,
          status: 'Unknown',
          namespace: 'hoodmagic',
        },
      },
    ],
  }
}

export const addImageAssetNode = (
  workflow: WorkflowDocument,
  asset: AssetItem,
  position: WorkflowPosition,
): WorkflowDocument => {
  if (asset.assetType !== 'Image' || asset.status !== 'Active') {
    throw rendererError('activeImageOnly')
  }
  return addAssetNode(workflow, asset, position)
}
