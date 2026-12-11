import { encodeWorkflowMaterialMention } from '@hoodmagic/video-core'

import {
  CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
  type CanvasVideoMaterialMentionFailureCode,
} from '../../shared/ipc/canvasMaterialMention'
import { CanvasVideoMaterialMentionError } from './CanvasVideoMaterialMentionError'

export const replacementPrompt = (prompt: string, bindingId: string): string => {
  if (typeof prompt !== 'string' || prompt.length > 128 * 1024) {
    throw new CanvasVideoMaterialMentionError('material_mention_invalid')
  }
  const first = prompt.indexOf(CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER)
  if (
    first === -1 ||
    prompt.indexOf(
      CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
      first + CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER.length,
    ) !== -1
  ) {
    throw new CanvasVideoMaterialMentionError('material_mention_invalid')
  }
  return `${prompt.slice(0, first)}${encodeWorkflowMaterialMention(bindingId)}${prompt.slice(
    first + CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER.length,
  )}`
}

export const translatedFailure = (error: unknown): CanvasVideoMaterialMentionFailureCode | undefined => {
  if (error instanceof CanvasVideoMaterialMentionError) return error.code
  const code = (error as { code?: unknown } | undefined)?.code
  if (code === 'workflow_revision_conflict' || /stale.*revision|revision.*stale/iu.test(String(error))) {
    return 'workflow_revision_conflict'
  }
  return undefined
}
