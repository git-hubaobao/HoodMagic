import { describe, expect, it } from 'vitest'
import { compileVideoOperationPrompt } from '../../../../main/features/generation/video/VideoOperationCompiler'
import { formatAnnotationTimestamp } from './VideoAnnotationMaterials'
import { formatAnnotationTime } from './videoAnnotationModel'

describe('visible video annotation timestamps', () => {
  it.each([
    [0, '00:00'],
    [1.125, '00:01'],
    [1.875, '00:01'],
    [1.9999, '00:01'],
    [59.9999, '00:59'],
    [60, '01:00'],
    [61.007, '01:01'],
    [3600.125, '60:00'],
    [-1, '00:00'],
  ])('shows %s seconds as %s without changing the frame time', (seconds, label) => {
    expect(formatAnnotationTimestamp(seconds)).toBe(label)
  })

  it('retains millisecond precision in the existing exact-time formatter', () => {
    expect(formatAnnotationTime(1.125)).toBe('00:01.125')
    expect(formatAnnotationTime(1.875)).toBe('00:01.875')
    expect(formatAnnotationTime(59.9999)).toBe('01:00.000')
  })

  it('compiles same-second frame references with their precise original times and image ordinals', () => {
    const bindings = [1.125, 1.875, 1.1250001].map((timestamp, index) => ({
      bindingId: `annotation-entry-${index}`,
      entryId: `entry-${index}`,
      frameId: `frame-${index}`,
      sourceRevision: 'original-source',
      timestamp,
    }))
    const snapshot = JSON.stringify(bindings)
    expect(bindings.map((binding) => formatAnnotationTimestamp(binding.timestamp))).toEqual(['00:01', '00:01', '00:01'])
    const compiled = compileVideoOperationPrompt(
      {
        mode: 'edit',
        model: 'doubao-seedance-2-5-260628',
        prompt:
          '前文{{hoodmagic:material-ref:annotation-entry-1}}第二帧{{hoodmagic:material-ref:annotation-entry-0}}第一帧{{hoodmagic:material-ref:annotation-entry-2}}第三帧',
        annotationPrompt: { schemaVersion: 1, bindings },
      },
      1,
      bindings.map((binding, index) => ({ ...binding, imageOrdinal: index + 1 })),
    )
    expect(compiled).toContain(
      '前文@图片2 对应主源@视频1第 1.875 秒第二帧@图片1 对应主源@视频1第 1.125 秒第一帧@图片3 对应主源@视频1第 1.1250001 秒第三帧',
    )
    expect(JSON.stringify(bindings)).toBe(snapshot)
  })
})
