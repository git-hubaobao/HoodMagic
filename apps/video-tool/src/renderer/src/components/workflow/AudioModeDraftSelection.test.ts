import type { WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { audioModelSwitchPatch, audioModeSwitchPatch } from './AudioGenerationComposerControls'
import { applyAudioGenerationNodePatch, type WorkflowAudioModelOption } from './audioGenerationController'

const node: WorkflowAudioGenerationNode = { id: 'audio', type: 'audio_generation', position: { x: 0, y: 0 }, data: { label: 'Audio', prompt: 'speech draft', providerId: 'speech-provider', model: 'Speech', modelConfigId: 'speech-model', audioIntent: 'speech' } }
const options: WorkflowAudioModelOption[] = [{ id: 'video-model', label: 'Video sound', providerId: 'sound-provider', model: 'Sound', parameterSchemaId: 'sound-schema', parameterControls: [], legacyDisplayBindings: [], maxInputChars: 9999, legacyOpenAiSpeech: false, audioIntent: 'video_to_sound', isIntentDefault: true }]

describe('audio mode draft selections', () => {
  it('persists the exact selected model intent for draft admission and generation', () => {
    const selected = audioModelSwitchPatch(options[0]!)
    expect(selected).toMatchObject({ audioIntent: 'video_to_sound', modelConfigId: 'video-model' })
    const { audioIntent: _legacyIntent, ...legacyNode } = node.data
    expect(applyAudioGenerationNodePatch(legacyNode, selected!)).toMatchObject({ audioIntent: 'video_to_sound', modelConfigId: 'video-model' })
    expect(audioModelSwitchPatch({ ...options[0]!, audioIntent: 'sound' })).toMatchObject({ audioIntent: 'speech' })
    const { audioIntent: _selectedIntent, ...optionWithoutIntent } = options[0]!
    expect(audioModelSwitchPatch(optionWithoutIntent)).toMatchObject({ audioIntent: 'speech' })
  })
  it('does not select the first or intent-default model on first entry', () => {
    const patch = audioModeSwitchPatch(node, options, 'video_to_sound')
    expect(patch).toMatchObject({ audioIntent: 'video_to_sound', modelConfigId: null, providerId: '', model: '', prompt: '' })
    expect(patch.audioModeDrafts?.speech).toMatchObject({ modelConfigId: 'speech-model', prompt: 'speech draft' })
  })
  it('restores an explicit saved model even when it is no longer available', () => {
    const saved = { ...node, data: { ...node.data, audioModeDrafts: { video_to_sound: { prompt: 'saved sound', providerId: 'old-provider', model: 'Old sound', modelConfigId: 'old-model' } } } }
    const patch = audioModeSwitchPatch(saved, options, 'video_to_sound')
    expect(patch).toMatchObject({ modelConfigId: 'old-model', model: 'Old sound', prompt: 'saved sound' })
  })
  it('restores a saved unselected mode without inheriting the current model', () => {
    const entered = { ...node, data: applyAudioGenerationNodePatch(node.data, audioModeSwitchPatch(node, options, 'video_to_sound')) }
    const speech = { ...entered, data: applyAudioGenerationNodePatch(entered.data, audioModeSwitchPatch(entered, options, 'speech')) }
    expect(speech.data.modelConfigId).toBe('speech-model')
    const returned = applyAudioGenerationNodePatch(speech.data, audioModeSwitchPatch(speech, options, 'video_to_sound'))
    expect(returned.modelConfigId).toBeUndefined()
    expect(returned.audioIntent).toBe('video_to_sound')
  })
})
