import { describe, expect, it } from 'vitest'
import { getVideoModelInputRules } from '@hoodmagic/video-core'
import { videoGenerationModePatchForSelection } from '../components/workflow/workflowNodeModels'
import { videoMaterialIssue, type SelectedMedia } from '../views/generation/videoGenerationModel'

describe('safe input rules do not depend on display labels', () => {
  it('keeps renamed Seedance 2.5 frame mode adaptive', () => {
    const model = { supportsFirstFrame: true, supportsFirstLastFrame: true, supportsOmniReference: true, inputRules: getVideoModelInputRules('doubao-seedance-2-5-260628') }
    expect(videoGenerationModePatchForSelection('first_frame', model)).toEqual({ generationMode: 'first_frame', ratio: 'adaptive' })
  })
  it('normalizes H3 text mode away from frame adaptive', () => {
    const model = { supportsFirstFrame: true, supportsFirstLastFrame: true, supportsOmniReference: true, inputRules: getVideoModelInputRules('MiniMax-H3') }
    expect(videoGenerationModePatchForSelection('text_only', model)).toEqual({ generationMode: 'text_only', ratio: '16:9' })
  })
  it('accepts audio-only references only with projected permission', () => {
    const audio: SelectedMedia = { id: 'audio', type: 'Audio', role: 'reference_audio', name: 'voice', url: 'https://media.example/audio.mp3' }
    const media = [audio]
    expect(videoMaterialIssue('reference', media, 'test', false, getVideoModelInputRules('wan3.0-video'))).toBeUndefined()
    const projected = getVideoModelInputRules('MiniMax-H3')
    expect(videoMaterialIssue('reference', media, 'test', false, projected)).toBeUndefined()
    expect(videoMaterialIssue('reference', media, 'test', false, { ...projected, audioRequiresVisualReference: true })).toBe('visual')
    expect(videoMaterialIssue('reference', Array.from({ length: projected.audioMax + 1 }, () => audio), 'test', false, projected)).toBe('limit')
  })
})
