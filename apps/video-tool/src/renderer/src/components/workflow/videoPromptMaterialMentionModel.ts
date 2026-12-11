import {
  parseWorkflowMaterialMentions,
  WORKFLOW_MATERIAL_MENTION_PREFIX,
  type WorkflowMaterialMentionSegment,
} from '@hoodmagic/video-core'

import {
  CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
  type VideoPromptMaterialMentionCandidate,
} from '../../../../shared/ipc/canvasMaterialMention'
import { findPromptMentionQuery, type PromptMentionQuery } from '../../workflow/promptMentionQuery'
import type { VideoPromptMentionSelectionResult } from './videoPromptMentionEditorContracts'

const MARKER_SUFFIX = '}}'

export const VIDEO_PROMPT_MATERIAL_MENTION_PLACEHOLDER = CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER

export type VideoPromptMaterialKind = 'image' | 'video' | 'audio'
export type VideoPromptMaterialCandidateGroup = 'connected' | 'canvas'

export type { VideoPromptMaterialMentionCandidate }

export type VideoPromptMaterialRenderSegment =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'material'; bindingId?: string; marker: string }>

export const insertVideoPromptMaterialMention = (
  value: string,
  query: PromptMentionQuery,
): Readonly<{ caretOffset: number; value: string }> => {
  if (value.slice(query.start, query.end) !== `@${query.text}`) {
    throw new Error('Video prompt material mention query no longer matches the serialized prompt.')
  }
  const marker = VIDEO_PROMPT_MATERIAL_MENTION_PLACEHOLDER
  return {
    value: `${value.slice(0, query.start)}${marker}${value.slice(query.end)}`,
    caretOffset: query.start + marker.length,
  }
}

export const selectedVideoPromptMaterialValue = (
  result: VideoPromptMentionSelectionResult,
  fallback: string,
): Readonly<{ persisted: boolean; value: string }> | undefined =>
  typeof result === 'boolean'
    ? result
      ? { value: fallback, persisted: false }
      : undefined
    : result.ok
      ? { value: result.serializedPrompt ?? fallback, persisted: result.persisted === true }
      : undefined

export const queryVideoPromptMaterialCandidates = (
  candidates: readonly VideoPromptMaterialMentionCandidate[],
  query: string,
): VideoPromptMaterialMentionCandidate[] => {
  const normalized = query.toLocaleLowerCase()
  return candidates
    .filter((candidate) =>
      [candidate.name, candidate.bindingId, candidate.sourceNodeId, candidate.assetId]
        .filter((value): value is string => Boolean(value))
        .some((value) => value.toLocaleLowerCase().includes(normalized)),
    )
    .sort(
      (left, right) =>
        Number(right.connected) - Number(left.connected) ||
        left.name.localeCompare(right.name) ||
        (left.bindingId ?? left.sourceNodeId ?? '').localeCompare(right.bindingId ?? right.sourceNodeId ?? ''),
    )
}

const parseMarker = (marker: string): VideoPromptMaterialRenderSegment => {
  try {
    const parsed = parseWorkflowMaterialMentions(marker)
    const segment = parsed[0]
    if (parsed.length === 1 && segment?.type === 'material' && segment.marker === marker) {
      return segment
    }
  } catch {
    // Render one broken chip and continue recovering adjacent valid markers.
  }
  return { type: 'material', marker }
}

export const parseVideoPromptMaterialMentionSegments = (value: string): VideoPromptMaterialRenderSegment[] => {
  const segments: VideoPromptMaterialRenderSegment[] = []
  let cursor = 0
  while (cursor < value.length) {
    const markerStart = value.indexOf(WORKFLOW_MATERIAL_MENTION_PREFIX, cursor)
    if (markerStart === -1) {
      segments.push({ type: 'text', text: value.slice(cursor) })
      break
    }
    if (markerStart > cursor) segments.push({ type: 'text', text: value.slice(cursor, markerStart) })
    const bodyStart = markerStart + WORKFLOW_MATERIAL_MENTION_PREFIX.length
    const markerEnd = value.indexOf(MARKER_SUFFIX, bodyStart)
    const nestedStart = value.indexOf('{{hoodmagic:', bodyStart)
    if (markerEnd === -1 || (nestedStart !== -1 && nestedStart < markerEnd)) {
      segments.push({ type: 'material', marker: value.slice(markerStart) })
      break
    }
    const marker = value.slice(markerStart, markerEnd + MARKER_SUFFIX.length)
    segments.push(parseMarker(marker))
    cursor = markerEnd + MARKER_SUFFIX.length
  }
  return segments
}

export const videoPromptMaterialMarkerRanges = (value: string): readonly Readonly<{ end: number; start: number }>[] => {
  let offset = 0
  return parseVideoPromptMaterialMentionSegments(value).flatMap((segment) => {
    const length = segment.type === 'text' ? segment.text.length : segment.marker.length
    const range = segment.type === 'material' ? { start: offset, end: offset + length } : undefined
    offset += length
    return range ? [range] : []
  })
}

export const videoPromptMaterialDeletionRange = (
  value: string,
  selection: Readonly<{ start: number; end: number }>,
  direction: 'backward' | 'forward',
): Readonly<{ start: number; end: number }> | undefined => {
  const ranges = videoPromptMaterialMarkerRanges(value)
  if (selection.start === selection.end) {
    return ranges.find((range) =>
      direction === 'backward' ? range.end === selection.start : range.start === selection.end,
    )
  }
  let start = selection.start
  let end = selection.end
  let includesMarker = false
  for (const range of ranges) {
    if (range.start < end && range.end > start) {
      includesMarker = true
      start = Math.min(start, range.start)
      end = Math.max(end, range.end)
    }
  }
  return includesMarker ? { start, end } : undefined
}

export const videoPromptMaterialQuery = (value: string, caret: number): PromptMentionQuery | undefined =>
  findPromptMentionQuery(value, caret)

export const videoPromptMaterialGroup = (
  candidate: VideoPromptMaterialMentionCandidate,
): VideoPromptMaterialCandidateGroup => candidate.group ?? (candidate.connected ? 'connected' : 'canvas')

export const videoPromptMaterialSegments = (
  value: string,
): readonly (WorkflowMaterialMentionSegment | Readonly<{ type: 'material'; bindingId?: string; marker: string }>)[] =>
  parseVideoPromptMaterialMentionSegments(value)
