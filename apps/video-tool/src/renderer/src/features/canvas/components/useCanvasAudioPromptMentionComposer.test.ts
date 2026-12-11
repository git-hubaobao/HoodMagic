import { describe, expect, it } from 'vitest'

import {
  CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER,
  CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER,
} from '../../../../../shared/ipc/canvasMaterialMention'
import { audioPromptWithPlaceholder } from './useCanvasAudioPromptMentionComposer'

describe('Canvas audio prompt placeholder boundary', () => {
  it('keeps the reference role in place while converting the shared editor token', () => {
    expect(audioPromptWithPlaceholder(`Before ${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER} after`)).toBe(
      `Before ${CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER} after`,
    )
  })

  it('refuses missing, duplicate or mixed placeholders', () => {
    expect(audioPromptWithPlaceholder('No material')).toBeUndefined()
    expect(audioPromptWithPlaceholder(CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER.repeat(2))).toBeUndefined()
    expect(
      audioPromptWithPlaceholder(
        `${CANVAS_VIDEO_MATERIAL_MENTION_PLACEHOLDER}${CANVAS_AUDIO_MATERIAL_MENTION_PLACEHOLDER}`,
      ),
    ).toBeUndefined()
  })
})
