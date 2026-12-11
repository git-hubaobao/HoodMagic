import { describe, expect, it } from 'vitest'
import {
  hasVideoAnnotationUserRequirement,
  isVideoAnnotationDescription,
  isVideoAnnotationEntryId,
  VIDEO_ANNOTATION_DESCRIPTION_MAX_LENGTH,
} from './videoAnnotation'

describe('shared video annotation contracts', () => {
  it('uses explicit description bounds and preserves multiline Chinese instructions', () => {
    expect(isVideoAnnotationDescription('第一帧改成赤色\n保留背景\t与镜头。')).toBe(true)
    expect(isVideoAnnotationDescription('x'.repeat(VIDEO_ANNOTATION_DESCRIPTION_MAX_LENGTH))).toBe(true)
    expect(isVideoAnnotationDescription('x'.repeat(VIDEO_ANNOTATION_DESCRIPTION_MAX_LENGTH + 1))).toBe(false)
    for (const value of ['bad\u0000text', 'bad\u001btext', 'bad\u007ftext', 12, null])
      expect(isVideoAnnotationDescription(value)).toBe(false)
  })
  it('validates stable entry identity without accepting paths or duplicate protocol identifiers', () => {
    expect(isVideoAnnotationEntryId('frame-123_abc')).toBe(true)
    for (const id of ['', '../../frame', 'frame/1', 'x'.repeat(101), undefined])
      expect(isVideoAnnotationEntryId(id)).toBe(false)
  })
  it('requires authored overall text or a frame description; empty mark-only data is not intent', () => {
    expect(hasVideoAnnotationUserRequirement(' ', [{ description: '' }])).toBe(false)
    expect(hasVideoAnnotationUserRequirement('', [{ description: '替换对象' }])).toBe(true)
    expect(hasVideoAnnotationUserRequirement('保留运动', [{ description: '' }])).toBe(true)
  })
})
