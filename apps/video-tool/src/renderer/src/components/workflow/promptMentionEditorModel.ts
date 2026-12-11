import {
  parseWorkflowPromptMentions,
  WORKFLOW_ASSET_MENTION_PREFIX,
  type WorkflowPromptSegment,
} from '@hoodmagic/video-core'

import { assetTypeLabel, formatMessage, formatNumber, getCopy } from '../../i18n'
import type { PromptMentionCandidate } from '../../workflow/promptMentionModel'
import type {
  DismissedPromptMentionQuery,
  PromptEditorSerializationTree,
  PromptMentionRenderSegment,
  PromptMentionSerializedSelection,
} from './promptMentionEditorContracts'

export const MAX_PROMPT_LENGTH = 20_000
const WORKFLOW_ASSET_MENTION_SUFFIX = '}}'

export const getPromptEditorRenderKey = (value: string, revision = 0): string => `${revision}:${value}`

export const isPromptMentionQueryDismissed = (
  dismissed: DismissedPromptMentionQuery,
  serializedValue: string,
  selection: PromptMentionSerializedSelection,
): boolean =>
  dismissed.serializedValue === serializedValue &&
  dismissed.selection.start === selection.start &&
  dismissed.selection.end === selection.end

export const getPromptMentionSelectionOutcome = (
  succeeded: boolean,
): {
  close: boolean
  restoreCaret: boolean
  announcement: 'selected' | 'failed'
} =>
  succeeded
    ? { close: true, restoreCaret: true, announcement: 'selected' }
    : { close: false, restoreCaret: false, announcement: 'failed' }

export const resolvePromptMentionMarkerEndpoint = (
  markerStart: number,
  markerEnd: number,
  descendantOffset: number,
  boundary: 'caret' | 'selection-start' | 'selection-end' = 'caret',
): number => {
  if (boundary === 'selection-start') return markerStart
  if (boundary === 'selection-end') return markerEnd
  return descendantOffset <= 0 ? markerStart : markerEnd
}

export const clampPromptMentionActiveIndex = (activeIndex: number, candidateCount: number): number =>
  candidateCount <= 0 ? 0 : Math.max(0, Math.min(activeIndex, candidateCount - 1))

export const getPromptMentionEmptyMessage = (language: 'zh' | 'en', hasDownstreamConsumers: boolean): string => {
  const t = getCopy(language).mention
  return hasDownstreamConsumers ? t.noMatches : t.connectVideoFirst
}

export const getPromptMentionCandidatePresentation = (
  candidate: Pick<PromptMentionCandidate, 'assetId' | 'mediaType' | 'consumerCount' | 'consumerReferences'>,
  language: 'zh' | 'en',
): {
  mediaLabel: string
  assetIdSuffix: string
  summary: string
  references: string[]
} => {
  const t = getCopy(language).mention
  const mediaLabel = assetTypeLabel(candidate.mediaType, language)
  const suffix = candidate.assetId.slice(-8)
  const connectedConsumerCount = new Set(candidate.consumerReferences.map((reference) => reference.videoNodeId)).size
  const references = [...candidate.consumerReferences]
    .sort(
      (left, right) =>
        (left.videoNodeId < right.videoNodeId ? -1 : left.videoNodeId > right.videoNodeId ? 1 : 0) ||
        left.referenceNumber - right.referenceNumber ||
        (left.edgeId < right.edgeId ? -1 : left.edgeId > right.edgeId ? 1 : 0),
    )
    .map((reference) =>
      formatMessage(t.reference, {
        videoNodeId: reference.videoNodeId,
        number: formatNumber(reference.referenceNumber, language),
      }),
    )
  return {
    mediaLabel,
    assetIdSuffix: formatMessage(t.assetIdSuffix, { suffix }),
    summary: formatMessage(t.connected, {
      connected: formatNumber(connectedConsumerCount, language),
      total: formatNumber(candidate.consumerCount, language),
    }),
    references,
  }
}

const recoverPromptSegments = (value: string): PromptMentionRenderSegment[] => {
  const segments: PromptMentionRenderSegment[] = []
  let cursor = 0
  while (cursor < value.length) {
    const markerStart = value.indexOf(WORKFLOW_ASSET_MENTION_PREFIX, cursor)
    if (markerStart === -1) {
      segments.push({ type: 'text', text: value.slice(cursor) })
      break
    }
    if (markerStart > cursor) {
      segments.push({ type: 'text', text: value.slice(cursor, markerStart) })
    }
    const bodyStart = markerStart + WORKFLOW_ASSET_MENTION_PREFIX.length
    const markerEnd = value.indexOf(WORKFLOW_ASSET_MENTION_SUFFIX, bodyStart)
    const nestedMarkerStart = value.indexOf(WORKFLOW_ASSET_MENTION_PREFIX, bodyStart)
    if (nestedMarkerStart !== -1 && (markerEnd === -1 || nestedMarkerStart < markerEnd)) {
      segments.push({
        type: 'asset',
        assetId: undefined,
        marker: value.slice(markerStart, nestedMarkerStart),
      })
      cursor = nestedMarkerStart
      continue
    }
    const end = markerEnd === -1 ? value.length : markerEnd + WORKFLOW_ASSET_MENTION_SUFFIX.length
    const marker = value.slice(markerStart, end)
    let parsed: WorkflowPromptSegment | undefined
    try {
      const parsedSegments = parseWorkflowPromptMentions(marker)
      if (parsedSegments.length === 1 && parsedSegments[0]?.type === 'asset' && parsedSegments[0].marker === marker) {
        parsed = parsedSegments[0]
      }
    } catch {
      // Keep only this malformed marker broken so adjacent valid mentions recover.
    }
    segments.push(parsed ?? { type: 'asset', assetId: undefined, marker })
    cursor = end
  }
  return segments
}

export const promptMentionSegments = (value: string): PromptMentionRenderSegment[] => recoverPromptSegments(value)

const serializationLeaves = (
  tree: PromptEditorSerializationTree,
): Array<Extract<PromptEditorSerializationTree, { type: 'text' | 'marker' | 'break' }>> => {
  if (tree.type === 'element') return tree.children.flatMap(serializationLeaves)
  return tree.type === 'text' && tree.text.length === 0 ? [] : [tree]
}

const serializeTreeNode = (tree: PromptEditorSerializationTree, placeholderBreak: boolean): string => {
  switch (tree.type) {
    case 'text':
      return tree.text
    case 'marker':
      return tree.marker
    case 'break':
      return placeholderBreak ? '' : '\n'
    case 'element':
      return tree.children.map((child) => serializeTreeNode(child, placeholderBreak)).join('')
  }
}

export const serializePromptEditorTree = (tree: PromptEditorSerializationTree): string => {
  const leaves = serializationLeaves(tree)
  const placeholderBreak = leaves.length === 1 && leaves[0]?.type === 'break'
  return serializeTreeNode(tree, placeholderBreak)
}

export const getPromptEditorSerializedLength = (tree: PromptEditorSerializationTree): number =>
  serializePromptEditorTree(tree).length

const assetMarkerRanges = (value: string): Array<{ start: number; end: number }> => {
  const ranges: Array<{ start: number; end: number }> = []
  let offset = 0
  for (const segment of promptMentionSegments(value)) {
    const length = segment.type === 'text' ? segment.text.length : segment.marker.length
    if (segment.type === 'asset') ranges.push({ start: offset, end: offset + length })
    offset += length
  }
  return ranges
}

export const getPromptMarkerDeletionRange = (
  value: string,
  selection: PromptMentionSerializedSelection,
  direction: 'backward' | 'forward',
): { start: number; end: number } | undefined => {
  const markerRanges = assetMarkerRanges(value)
  if (selection.start === selection.end) {
    return markerRanges.find((range) =>
      direction === 'backward' ? range.end === selection.start : range.start === selection.end,
    )
  }
  let deletionStart = selection.start
  let deletionEnd = selection.end
  let intersectsMarker = false
  for (const range of markerRanges) {
    if (range.start < deletionEnd && range.end > deletionStart) {
      intersectsMarker = true
      deletionStart = Math.min(deletionStart, range.start)
      deletionEnd = Math.max(deletionEnd, range.end)
    }
  }
  return intersectsMarker ? { start: deletionStart, end: deletionEnd } : undefined
}
