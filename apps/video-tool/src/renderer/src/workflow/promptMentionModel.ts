import type { InterfaceLanguage } from '@hoodmagic/storage'
import {
  type AssetType,
  compareWorkflowReferenceEdges,
  getReferenceMediaLimit,
  parseWorkflowPromptMentions,
  validateWorkflowConnection,
  type WorkflowDocument,
  type WorkflowEdge,
  type WorkflowReferenceAssetNode,
  type WorkflowSourceHandle,
  type WorkflowTargetHandle,
} from '@hoodmagic/video-core'

import { formatMessage, formatNumber, getCopy, workflowConnectionIssueLabel } from '../i18n'
import { compareBinary, comparePromptMentionCandidates as compareCandidates } from './promptMentionQuery'
import { WORKFLOW_CAPACITY } from './workflowCapacity'

export const MAX_VIDEO_REFERENCE_IMAGES = getReferenceMediaLimit('Image')

const MAX_PROMPT_LENGTH = 20_000

export type PromptMentionConsumerReference = Readonly<{
  videoNodeId: string
  edgeId: string
  referenceNumber: number
  mediaType?: AssetType
}>

export type PromptMentionCandidate = Readonly<{
  assetNodeId: string
  assetId: string
  imageNodeId?: string
  mediaType: AssetType
  targetHandle: 'referenceImages' | 'referenceVideos' | 'referenceAudios'
  name: string
  thumbnailUrl?: string
  connected: boolean
  consumerCount: number
  consumerReferences: readonly PromptMentionConsumerReference[]
}>

const REFERENCE_MEDIA = {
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
    nodeType: WorkflowReferenceAssetNode['type']
    sourceHandle: WorkflowSourceHandle
    targetHandle: Exclude<WorkflowTargetHandle, 'prompt'>
  }>
>

const referenceMediaForNode = (node: WorkflowReferenceAssetNode): AssetType =>
  node.type === 'image_asset' ? 'Image' : node.type === 'video_asset' ? 'Video' : 'Audio'

const isReferenceAssetNode = (
  node: WorkflowDocument['nodes'][number] | undefined,
): node is WorkflowReferenceAssetNode =>
  node?.type === 'image_asset' || node?.type === 'video_asset' || node?.type === 'audio_asset'

export type PromptMentionBindingState = 'bound' | 'partial' | 'broken'

export {
  findPromptMentionQuery,
  insertPromptMention,
  type PromptMentionQuery,
  queryPromptMentionCandidates,
} from './promptMentionQuery'

const getDownstreamVideoIds = (workflow: WorkflowDocument, promptNodeId: string): string[] => {
  const videoIds = new Set<string>()
  for (const edge of workflow.edges) {
    if (edge.sourceNodeId !== promptNodeId || edge.sourceHandle !== 'text' || edge.targetHandle !== 'prompt') {
      continue
    }
    const target = workflow.nodes.find((node) => node.id === edge.targetNodeId)
    if (target?.type === 'video_generation') {
      videoIds.add(target.id)
    }
  }
  return [...videoIds].sort(compareBinary)
}

export const getPromptMentionConsumerCount = (workflow: WorkflowDocument, promptNodeId: string): number =>
  getDownstreamVideoIds(workflow, promptNodeId).length

export const getPromptMentionBindingState = (candidate: PromptMentionCandidate): PromptMentionBindingState => {
  const connectedConsumerCount = new Set(candidate.consumerReferences.map((reference) => reference.videoNodeId)).size
  if (candidate.consumerCount <= 0 || connectedConsumerCount === 0) {
    return 'broken'
  }
  return connectedConsumerCount < candidate.consumerCount ? 'partial' : 'bound'
}

export const getPromptDisplayText = (
  serializedValue: string,
  candidates: readonly PromptMentionCandidate[],
  language: InterfaceLanguage,
): string => {
  const brokenLabel = getCopy(language).mention.brokenMention
  const candidatesByAssetId = new Map(candidates.map((candidate) => [candidate.assetId, candidate]))
  try {
    return parseWorkflowPromptMentions(serializedValue)
      .map((segment) => {
        if (segment.type === 'text') return segment.text
        const candidate = candidatesByAssetId.get(segment.assetId)
        return candidate ? `@${candidate.name}` : brokenLabel
      })
      .join('')
  } catch {
    return brokenLabel
  }
}

type CandidateOccurrence = Readonly<{
  assetId: string
  videoNodeId: string
  edge: WorkflowEdge
  assetNode: WorkflowReferenceAssetNode
  mediaType: AssetType
  referenceNumber: number
}>

const compareOccurrences = (left: CandidateOccurrence, right: CandidateOccurrence): number =>
  compareBinary(left.videoNodeId, right.videoNodeId) ||
  compareWorkflowReferenceEdges(left.edge, right.edge) ||
  compareBinary(left.assetNode.id, right.assetNode.id)

export const getPromptMentionCandidates = (
  workflow: WorkflowDocument,
  promptNodeId: string,
): PromptMentionCandidate[] => {
  const prompt = workflow.nodes.find((node) => node.id === promptNodeId)
  if (prompt?.type !== 'prompt') {
    return []
  }

  const videoNodeIds = getDownstreamVideoIds(workflow, promptNodeId)
  const occurrences: CandidateOccurrence[] = []
  for (const videoNodeId of videoNodeIds) {
    for (const mediaType of ['Image', 'Video', 'Audio'] as const) {
      const definition = REFERENCE_MEDIA[mediaType]
      const referenceEdges = workflow.edges
        .filter((edge) => edge.targetNodeId === videoNodeId && edge.targetHandle === definition.targetHandle)
        .sort(compareWorkflowReferenceEdges)

      referenceEdges.forEach((edge, index) => {
        if (edge.sourceHandle !== definition.sourceHandle) {
          return
        }
        const assetNode = workflow.nodes.find((node) => node.id === edge.sourceNodeId)
        if (
          !isReferenceAssetNode(assetNode) ||
          assetNode.type !== definition.nodeType ||
          assetNode.data.status !== 'Active' ||
          !assetNode.data.assetId
        ) {
          return
        }
        occurrences.push({
          assetId: assetNode.data.assetId,
          videoNodeId,
          edge,
          assetNode,
          mediaType,
          referenceNumber: index + 1,
        })
      })
    }
  }

  occurrences.sort(compareOccurrences)
  const byAssetId = new Map<string, CandidateOccurrence[]>()
  for (const occurrence of occurrences) {
    const current = byAssetId.get(occurrence.assetId) ?? []
    current.push(occurrence)
    byAssetId.set(occurrence.assetId, current)
  }

  return [...byAssetId.entries()]
    .flatMap(([assetId, assetOccurrences]): PromptMentionCandidate[] => {
      const mediaTypes = new Set(assetOccurrences.map((occurrence) => occurrence.mediaType))
      if (mediaTypes.size !== 1) {
        return []
      }
      const canonical = assetOccurrences[0]
      if (!canonical) return []
      const targetHandle = REFERENCE_MEDIA[canonical.mediaType].targetHandle
      const connectedConsumerCount = new Set(assetOccurrences.map((occurrence) => occurrence.videoNodeId)).size
      return [
        {
          assetNodeId: canonical.assetNode.id,
          assetId,
          ...(canonical.mediaType === 'Image' ? { imageNodeId: canonical.assetNode.id } : {}),
          mediaType: canonical.mediaType,
          targetHandle,
          name: canonical.assetNode.data.name,
          ...(canonical.assetNode.data.placeholder
            ? {}
            : {
                thumbnailUrl:
                  canonical.assetNode.data.previewUrl ??
                  canonical.assetNode.data.publicUrl ??
                  canonical.assetNode.data.assetUrl,
              }),
          connected: connectedConsumerCount === videoNodeIds.length,
          consumerCount: videoNodeIds.length,
          consumerReferences: assetOccurrences.map((occurrence) => ({
            videoNodeId: occurrence.videoNodeId,
            edgeId: occurrence.edge.id,
            referenceNumber: occurrence.referenceNumber,
            mediaType: occurrence.mediaType,
          })),
        },
      ]
    })
    .sort(compareCandidates)
}

const nextEdgeId = (usedIds: Set<string>): string => {
  let index = 1
  while (usedIds.has(`edge-${index}`)) {
    index += 1
  }
  const id = `edge-${index}`
  usedIds.add(id)
  return id
}

const isReferenceTargetHandle = (handle: WorkflowTargetHandle): handle is Exclude<WorkflowTargetHandle, 'prompt'> =>
  handle === 'referenceImages' || handle === 'referenceVideos' || handle === 'referenceAudios'

const referenceAssetForEdge = (
  workflow: WorkflowDocument,
  edge: WorkflowEdge,
): WorkflowReferenceAssetNode | undefined => {
  const node = workflow.nodes.find((candidate) => candidate.id === edge.sourceNodeId)
  return isReferenceAssetNode(node) ? node : undefined
}

export const bindPromptAssetMention = (
  workflow: WorkflowDocument,
  promptNodeId: string,
  candidate: PromptMentionCandidate,
  nextSerializedText: string,
  language: InterfaceLanguage = 'en',
): WorkflowDocument => {
  const t = getCopy(language).mention
  const prompt = workflow.nodes.find((node) => node.id === promptNodeId)
  if (prompt?.type !== 'prompt') {
    throw new Error(formatMessage(t.errors.promptMissing, { id: promptNodeId }))
  }
  const candidateMediaType = candidate.mediaType ?? 'Image'
  const definition = REFERENCE_MEDIA[candidateMediaType]
  const candidateTargetHandle = candidate.targetHandle ?? definition.targetHandle
  const candidateAssetNodeId = candidate.assetNodeId ?? candidate.imageNodeId
  const source = workflow.nodes.find((node) => node.id === candidateAssetNodeId)
  if (
    !isReferenceAssetNode(source) ||
    source.type !== definition.nodeType ||
    source.data.assetId !== candidate.assetId ||
    source.data.status !== 'Active' ||
    candidateTargetHandle !== definition.targetHandle
  ) {
    throw new Error(formatMessage(t.errors.sourceMismatch, { id: candidate.assetId }))
  }
  const currentCandidate = getPromptMentionCandidates(workflow, promptNodeId).find(
    (item) =>
      item.assetId === candidate.assetId &&
      item.assetNodeId === candidateAssetNodeId &&
      item.mediaType === candidateMediaType &&
      item.targetHandle === candidateTargetHandle,
  )
  if (!currentCandidate) {
    throw new Error(formatMessage(t.errors.candidateMissing, { id: candidate.assetId }))
  }

  if (nextSerializedText.length > MAX_PROMPT_LENGTH) {
    throw new Error(
      formatMessage(t.limit, {
        count: formatNumber(MAX_PROMPT_LENGTH, language),
      }),
    )
  }
  const segments = parseWorkflowPromptMentions(nextSerializedText)
  if (!segments.some((segment) => segment.type === 'asset' && segment.assetId === candidate.assetId)) {
    throw new Error(formatMessage(t.errors.textMissingMention, { id: candidate.assetId }))
  }

  const videoNodeIds = getDownstreamVideoIds(workflow, promptNodeId)
  if (videoNodeIds.length === 0) {
    throw new Error(t.errors.downstreamRequired)
  }

  const plannedEdges: WorkflowEdge[] = []
  const usedEdgeIds = new Set(workflow.edges.map((edge) => edge.id))
  for (const videoNodeId of videoNodeIds) {
    const references = workflow.edges.filter(
      (edge) => edge.targetNodeId === videoNodeId && edge.targetHandle === candidateTargetHandle,
    )
    const matchingAssetEdges = workflow.edges.filter(
      (edge) =>
        edge.targetNodeId === videoNodeId &&
        isReferenceTargetHandle(edge.targetHandle) &&
        referenceAssetForEdge(workflow, edge)?.data.assetId === candidate.assetId,
    )
    if (matchingAssetEdges.length > 1) {
      throw new Error(
        formatMessage(t.errors.duplicateReference, {
          videoNodeId,
          assetId: candidate.assetId,
        }),
      )
    }
    if (matchingAssetEdges.length === 1) {
      const existing = matchingAssetEdges[0]
      if (existing) {
        const existingNode = referenceAssetForEdge(workflow, existing)
        if (
          existing.targetHandle !== candidateTargetHandle ||
          existing.sourceHandle !== definition.sourceHandle ||
          !existingNode ||
          referenceMediaForNode(existingNode) !== candidateMediaType
        ) {
          throw new Error(formatMessage(t.errors.sourceMismatch, { id: candidate.assetId }))
        }
        continue
      }
    }
    const videoNode = workflow.nodes.find(node => node.id === videoNodeId)
    const referenceLimit = getReferenceMediaLimit(candidateMediaType, videoNode?.type === 'video_generation' ? videoNode.data.model : undefined)
    if (references.length >= referenceLimit) {
      const referenceLimitTemplate = {
        Image: t.errors.referenceLimitImage,
        Video: t.errors.referenceLimitVideo,
        Audio: t.errors.referenceLimitAudio,
      }[candidateMediaType]
      throw new Error(
        formatMessage(referenceLimitTemplate, {
          count: formatNumber(referenceLimit, language),
        }),
      )
    }

    plannedEdges.push({
      id: nextEdgeId(usedEdgeIds),
      sourceNodeId: source.id,
      sourceHandle: definition.sourceHandle,
      targetNodeId: videoNodeId,
      targetHandle: candidateTargetHandle,
      order: references.length,
    })
  }

  WORKFLOW_CAPACITY.assert(workflow, { edges: plannedEdges.length })

  let preflightWorkflow = workflow
  for (const edge of plannedEdges) {
    const validation = validateWorkflowConnection(preflightWorkflow, edge)
    if (!validation.ok) {
      throw new Error(validation.issues.map((issue) => workflowConnectionIssueLabel(issue.code, language)).join(' '))
    }
    preflightWorkflow = {
      ...preflightWorkflow,
      edges: [...preflightWorkflow.edges, edge],
    }
  }

  return {
    ...workflow,
    nodes: workflow.nodes.map((node) =>
      node.id === promptNodeId && node.type === 'prompt'
        ? { ...node, data: { ...node.data, text: nextSerializedText } }
        : node,
    ),
    edges: [...workflow.edges, ...plannedEdges],
  }
}
