import { describe, expect, it } from 'vitest'
import { assertVideoModelMediaFacts, assertVideoReferenceDurations } from './VideoModelMediaFacts'
import type { VideoInputMediaFacts } from '../../../assets/VideoInputMediaFacts'

const video: VideoInputMediaFacts = { mimeType: 'video/mp4', sizeBytes: 1024, width: 614, height: 664, codec: 'avc1', framesPerSecond: 24, durationSeconds: 30 }
describe('Main exact-model media facts and duration budgets', () => {
  it('accepts the Seedance 2.5 original-doc lower pixel boundary and real 30 seconds', () => {
    expect(() => assertVideoModelMediaFacts(video, 'video', 'doubao-seedance-2-5-260628')).not.toThrow()
    expect(() => assertVideoModelMediaFacts({ ...video, durationSeconds: 30.01 }, 'video', 'doubao-seedance-2-5-260628')).toThrow()
    expect(() => assertVideoModelMediaFacts({ ...video, width: 613 }, 'video', 'doubao-seedance-2-5-260628')).toThrow()
  })
  it.each(['wan3.0-video', 'wan3.0-video-prime'])('%s enforces input-plus-output duration before HTTP', model => {
    const items = [{ kind: 'video' as const, facts: { ...video, durationSeconds: 8 } }, { kind: 'video' as const, facts: { ...video, durationSeconds: 7 } }]
    expect(() => assertVideoReferenceDurations(items, model, 15)).not.toThrow()
    expect(() => assertVideoReferenceDurations(items, model, 16)).toThrow()
    expect(() => assertVideoReferenceDurations(items, model, -1)).not.toThrow()
    expect(() => assertVideoReferenceDurations([...items, { kind: 'video', facts: { ...video, durationSeconds: 1 } }], model, -1)).toThrow()
  })
  it('checks audio and video budgets separately without clamping true metadata', () => {
    const items = [{ kind: 'video' as const, facts: video }, { kind: 'audio' as const, facts: { ...video, mimeType: 'audio/wav' } }]
    expect(() => assertVideoReferenceDurations(items, 'doubao-seedance-2-5-260628', 30)).not.toThrow()
    expect(() => assertVideoReferenceDurations([...items, { kind: 'audio', facts: { ...video, durationSeconds: 2 } }], 'doubao-seedance-2-5-260628', 30)).toThrow()
  })
})

it.each(['wan3.0-video', 'wan3.0-video-prime'])('%s floors the output budget without rounding input facts', model => {
  const items = [{kind: 'video' as const, facts: {...video, durationSeconds: 14.25}}]
  expect(() => assertVideoReferenceDurations(items, model, 15)).not.toThrow()
  expect(() => assertVideoReferenceDurations(items, model, 16)).toThrow()
})
