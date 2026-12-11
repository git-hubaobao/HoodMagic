import { describe, expect, it } from 'vitest'
import type { WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'
import { applyStoryboardTextProcessing } from './StoryboardTextProcessing'
const video = { kind: 'video', inputId: 'video', name: 'original', mimeType: 'video/mp4', sizeBytes: 100, contentHash: 'a'.repeat(64), durationSeconds: 240, processing: { mode: 'frame-analysis', startSeconds: 0, endSeconds: 120, maxFrames: 8 } } as WorkflowTextGenerationAttachment
describe('Storyboard acknowledged text media processing', () => {
  it('never silently selects frame analysis', () => { expect(() => applyStoryboardTextProcessing(video, {})).toThrowError(expect.objectContaining({ code: 'storyboard_processing_required' })) })
  it('preserves the complete native video, without truncation or sampling', () => {
    expect(applyStoryboardTextProcessing(video, { videoProcessing: 'native' })).toMatchObject({ inputId: 'video', contentHash: 'a'.repeat(64), processing: { mode: 'native', startSeconds: 0, endSeconds: 240 } })
  })
  it('preserves explicit frame bounds and rejects invalid ones', () => {
    expect(applyStoryboardTextProcessing(video, { videoProcessing: 'frame-analysis', videoStartSeconds: 10, videoEndSeconds: 20, videoMaxFrames: 2 })).toMatchObject({ processing: { mode: 'frame-analysis', startSeconds: 10, endSeconds: 20, maxFrames: 2 } })
    expect(() => applyStoryboardTextProcessing(video, { videoProcessing: 'frame-analysis', videoEndSeconds: 241 })).toThrow()
  })
  it('does not pretend audio transcription is native understanding', () => {
    const audio = { ...video, kind: 'audio', processing: { mode: 'transcription-required' } } as WorkflowTextGenerationAttachment
    expect(() => applyStoryboardTextProcessing(audio, {})).toThrow()
    expect(applyStoryboardTextProcessing(audio, { audioProcessing: 'native' })).toMatchObject({ processing: { mode: 'native' } })
    expect(applyStoryboardTextProcessing(audio, { audioProcessing: 'transcription-required' })).toMatchObject({ processing: { mode: 'transcription-required' } })
  })
})
