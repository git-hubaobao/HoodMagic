import { describe, expect, it } from 'vitest'

import { canvasNodeDisplayLabel } from './canvasNodeDisplayLabel'

const defaultNode = (
  type: 'text_generation' | 'image_generation' | 'video_generation' | 'audio_generation',
  label: string,
) => ({
  type,
  data: { label, labelMode: 'default' as const },
})

describe('canvasNodeDisplayLabel', () => {
  it('projects canonical defaults into the active interface language without their identity ordinal', () => {
    expect(canvasNodeDisplayLabel(defaultNode('text_generation', 'Text'), 'zh')).toBe('\u6587\u672c\u8282\u70b9')
    expect(canvasNodeDisplayLabel(defaultNode('image_generation', 'Image'), 'zh')).toBe('\u56fe\u7247\u8282\u70b9')
    expect(canvasNodeDisplayLabel(defaultNode('video_generation', 'Video'), 'zh')).toBe('\u89c6\u9891\u8282\u70b9')
    expect(canvasNodeDisplayLabel(defaultNode('audio_generation', 'Audio'), 'zh')).toBe('\u97f3\u9891\u8282\u70b9')
    expect(canvasNodeDisplayLabel(defaultNode('image_generation', 'Image'), 'en')).toBe('Image')
  })

  it('preserves custom and legacy labels verbatim across language changes', () => {
    const customNode = {
      type: 'image_generation' as const,
      data: { label: 'Poster exploration', labelMode: 'custom' as const },
    }
    const legacyNode = {
      type: 'image_generation' as const,
      data: { label: 'Image 7' },
    }

    expect(canvasNodeDisplayLabel(customNode, 'zh')).toBe('Poster exploration')
    expect(canvasNodeDisplayLabel(customNode, 'en')).toBe('Poster exploration')
    expect(canvasNodeDisplayLabel(legacyNode, 'zh')).toBe('Image 7')
  })
})
