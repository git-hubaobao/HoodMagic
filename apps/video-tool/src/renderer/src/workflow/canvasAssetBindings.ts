import {
  type AssetItem,
  type AssetType,
  getReferenceMediaLimit,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowSourceHandle,
  type WorkflowTargetHandle,
} from '@hoodmagic/video-core'

import { rendererError } from '../i18n'

export type CanvasAssetFilter = 'All' | AssetType

export const filterCanvasAssets = (
  assets: readonly AssetItem[],
  filter: CanvasAssetFilter,
  search = '',
): AssetItem[] => {
  const normalizedSearch = search.trim().toLocaleLowerCase()
  return assets.filter(
    (asset) =>
      asset.status === 'Active' &&
      (asset.assetType === 'Image' || asset.assetType === 'Video' || asset.assetType === 'Audio') &&
      (filter === 'All' || asset.assetType === filter) &&
      (!normalizedSearch ||
        asset.name.toLocaleLowerCase().includes(normalizedSearch) ||
        asset.id.toLocaleLowerCase().includes(normalizedSearch) ||
        asset.assetUrl.toLocaleLowerCase().includes(normalizedSearch)),
  )
}

export const REFERENCE_MEDIA_BY_TARGET_HANDLE = {
  referenceImages: 'Image',
  referenceVideos: 'Video',
  referenceAudios: 'Audio',
} as const satisfies Record<Exclude<WorkflowTargetHandle, 'prompt' | 'shotInput' | 'sequenceMedia' | 'localMedia' | 'sequencePicture' | 'sequenceAudio'>, AssetType>

export const REFERENCE_CONNECTION_BY_MEDIA = {
  Image: {
    nodeType: 'image_asset',
    sourceHandle: 'image',
    targetHandle: 'referenceImages',
  },
  Video: {
    nodeType: 'video_asset',
    sourceHandle: 'video',
    targetHandle: 'referenceVideos',
  },
  Audio: {
    nodeType: 'audio_asset',
    sourceHandle: 'audio',
    targetHandle: 'referenceAudios',
  },
} as const satisfies Record<
  AssetType,
  Readonly<{
    nodeType: 'image_asset' | 'video_asset' | 'audio_asset'
    sourceHandle: WorkflowSourceHandle
    targetHandle: keyof typeof REFERENCE_MEDIA_BY_TARGET_HANDLE
  }>
>

const REFERENCE_LIMIT_ERROR_BY_MEDIA = {
  Image: 'referenceLimitImage',
  Video: 'referenceLimitVideo',
  Audio: 'referenceLimitAudio',
} as const

export const isReferenceTargetHandle = (
  handle: WorkflowTargetHandle,
): handle is keyof typeof REFERENCE_MEDIA_BY_TARGET_HANDLE =>
  handle === 'referenceImages' || handle === 'referenceVideos' || handle === 'referenceAudios'

export const referenceAssetIdForEdge = (workflow: WorkflowDocument, edge: WorkflowEdge): string | undefined => {
  const source = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
  return source?.type === 'image_asset' || source?.type === 'video_asset' || source?.type === 'audio_asset'
    ? source.data.assetId
    : undefined
}

export type WorkflowReferenceAssetNode = Extract<
  WorkflowDocument['nodes'][number],
  { type: 'image_asset' | 'video_asset' | 'audio_asset' }
>

export const isReferenceAssetNode = (node: WorkflowDocument['nodes'][number]): node is WorkflowReferenceAssetNode =>
  node.type === 'image_asset' || node.type === 'video_asset' || node.type === 'audio_asset'

/** Unknown can be a directory-refresh state. Only Main's explicit missing locator proves the original is absent. */
export const isMissingCanvasAssetOriginal = (data: Pick<WorkflowReferenceAssetNode['data'], 'assetUrl' | 'placeholder'>): boolean => {
  if (data.placeholder) return false
  try {
    const locator = new URL(data.assetUrl)
    return locator.protocol === 'hoodmagic-project:' && locator.hostname === 'missing' && locator.pathname.length > 1
  } catch {
    return false
  }
}

export const referenceMediaTypeForNode = (node: WorkflowReferenceAssetNode): AssetType =>
  node.type === 'image_asset' ? 'Image' : node.type === 'video_asset' ? 'Video' : 'Audio'

export const referenceAssetNodeData = (asset: AssetItem) => ({
  assetId: asset.id,
  assetUrl: asset.assetUrl,
  ...(asset.url ? { publicUrl: asset.url, previewUrl: asset.url } : {}),
  name: asset.name,
  status: asset.status,
  ...(asset.width ?? asset.videoInputMediaFacts?.width ? { width: (asset.width ?? asset.videoInputMediaFacts?.width)! } : {}),
    ...(asset.height ?? asset.videoInputMediaFacts?.height ? { height: (asset.height ?? asset.videoInputMediaFacts?.height)! } : {}),
    namespace: 'hoodmagic' as const,
})

const matchingReferenceNodesForAsset = (workflow: WorkflowDocument, assetId: string): WorkflowReferenceAssetNode[] => {
  const matchingNodes = workflow.nodes
    .filter(isReferenceAssetNode)
    .filter((node) => node.data.assetId === assetId)
    .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
  if (new Set(matchingNodes.map((node) => referenceMediaTypeForNode(node))).size > 1) {
    throw rendererError('canvasOperationFailed')
  }
  return matchingNodes
}

export const canonicalReferenceNodeForAsset = (
  workflow: WorkflowDocument,
  assetId: string,
): WorkflowReferenceAssetNode | undefined => matchingReferenceNodesForAsset(workflow, assetId)[0]

export const activeReferenceNodeForAsset = (
  workflow: WorkflowDocument,
  assetId: string,
): WorkflowReferenceAssetNode | undefined =>
  matchingReferenceNodesForAsset(workflow, assetId).find((node) => node.data.status === 'Active')

export const bindAssetToNode = (workflow: WorkflowDocument, nodeId: string, asset: AssetItem): WorkflowDocument => {
  const node = workflow.nodes.find((candidate) => candidate.id === nodeId)
  if (!node) {
    throw rendererError('canvasOperationFailed')
  }
  const expectedMediaType = isReferenceAssetNode(node)
    ? referenceMediaTypeForNode(node)
    : node.type === 'image_generation'
      ? 'Image'
      : node.type === 'video_generation'
        ? 'Video'
        : node.type === 'audio_generation'
          ? 'Audio'
          : undefined
  if (!expectedMediaType || expectedMediaType !== asset.assetType) {
    throw rendererError('canvasOperationFailed')
  }
  const embedded = referenceAssetNodeData(asset)
  return {
    ...workflow,
    nodes: workflow.nodes.map((candidate) => {
      if (candidate.id !== nodeId) return candidate
      if (isReferenceAssetNode(candidate)) {
        return { ...candidate, data: embedded }
      }
      if (candidate.type === 'image_generation') {
        const {
          selectedRunId: _selectedRunId,
          selectedOutputId: _selectedOutputId,
          selection: _selection,
          stale: _stale,
          ...data
        } = candidate.data
        return { ...candidate, data: { ...data, sourceAsset: embedded } }
      }
      if (candidate.type === 'video_generation') {
        const { selectedRunId: _selectedRunId, selection: _selection, stale: _stale, ...data } = candidate.data
        return {
          ...candidate,
          data: { ...data, generationMode: 'reference', sourceAsset: embedded },
        }
      }
      if (candidate.type === 'audio_generation') {
        const { outputAssetId: _outputAssetId, outputUrl: _outputUrl, ...data } = candidate.data
        return { ...candidate, data: { ...data, sourceAsset: embedded } }
      }
      return candidate
    }),
  }
}

export const reconcileCanvasAssetStatuses = (
  workflow: WorkflowDocument,
  assets: readonly AssetItem[],
): WorkflowDocument => {
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]))
  let changed = false
  const nodes = workflow.nodes.map((node) => {
    if (!isReferenceAssetNode(node)) {
      return node
    }
    if (node.data.placeholder) {
      return node
    }
    const asset = assetsById.get(node.data.assetId)
    const nextStatus = asset?.assetType === referenceMediaTypeForNode(node) ? asset.status : 'Unknown'
    if (node.data.status === nextStatus) {
      return node
    }
    changed = true
    return { ...node, data: { ...node.data, status: nextStatus } }
  })
  return changed ? { ...workflow, nodes } : workflow
}

export const referenceLimitError = (mediaType: AssetType) =>
  rendererError(REFERENCE_LIMIT_ERROR_BY_MEDIA[mediaType], {
    count: getReferenceMediaLimit(mediaType),
  })

export const referenceMediaTypeForIssue = (code: string | undefined): AssetType | undefined =>
  code === 'too_many_reference_images'
    ? 'Image'
    : code === 'too_many_reference_videos'
      ? 'Video'
      : code === 'too_many_reference_audios'
        ? 'Audio'
        : undefined

export const nextEdgeIdFrom = (usedIds: Set<string>): string => {
  let index = 1
  while (usedIds.has(`edge-${index}`)) {
    index += 1
  }
  const id = `edge-${index}`
  usedIds.add(id)
  return id
}

export const getReferenceMediaLimitForIssue = (code: string | undefined): number | undefined => {
  const mediaType = referenceMediaTypeForIssue(code)
  return mediaType ? getReferenceMediaLimit(mediaType) : undefined
}
