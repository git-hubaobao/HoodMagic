import { describe, expect, it } from 'vitest'
import type { WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import { audioModeSwitchPatch } from './AudioGenerationComposerControls'
import { applyAudioGenerationNodePatch } from './audioGenerationController'
import { parseChatAudioDraft, createChatAudioDraft } from '../../../../shared/workbench/chatAudioValidation'

describe('independent provider workspace audio drafts', () => {
  it('upgrades old speech/music drafts additively without interpreting old sound as video sound', () => {
    const draft = createChatAudioDraft()
    const old = { version: 1, mode: 'speech', speech: { ...draft.speech, prompt: 'old speech' }, music: { ...draft.music, lyrics: 'old lyrics' } }
    const parsed = parseChatAudioDraft(old)
    expect(parsed.version).toBe(2)
    expect(parsed.speech.prompt).toBe('old speech')
    expect(parsed.music.lyrics).toBe('old lyrics')
    expect(parsed.video_to_sound.references).toEqual([])
    expect(parsed.text_to_sound.prompt).toBe('')
    expect(() => parseChatAudioDraft({ ...old, mode: 'video_to_sound' })).toThrow()
    expect(() => parseChatAudioDraft({ ...old, version: '1' })).toThrow()
  })
  it('restores model, schema values and prompt independently for all four Canvas modes', () => {
    let node: WorkflowAudioGenerationNode = { id: 'n', type: 'audio_generation', position: { x: 0, y: 0 },
      data: { label: 'Audio', prompt: 'spoken words', providerId: 'connection-A', model: 'speech',
        modelConfigId: 'speech-A', audioIntent: 'speech', parameterState: { schemaId: 'speech', values: { voiceId: 'voice-A', speed: 1.2 } } } }
    const switchTo = (mode: 'speech' | 'music' | 'video_to_sound' | 'text_to_sound') => {
      node = { ...node, data: applyAudioGenerationNodePatch(node.data, audioModeSwitchPatch(node, [], mode)) }
    }
    switchTo('video_to_sound')
    node = { ...node, data: { ...node.data, prompt: 'footsteps', modelConfigId: 'video-sfx', model: 'sfx', providerId: 'connection-B', parameterState: { schemaId: 'sfx', values: { volume: 0.7 } } } }
    switchTo('text_to_sound')
    node = { ...node, data: { ...node.data, prompt: 'wind', modelConfigId: 'text-sfx', model: 'text-sfx', providerId: 'connection-B' } }
    switchTo('music'); switchTo('speech')
    expect(node.data).toMatchObject({ prompt: 'spoken words', modelConfigId: 'speech-A', parameterState: { values: { voiceId: 'voice-A', speed: 1.2 } } })
    switchTo('video_to_sound')
    expect(node.data).toMatchObject({ prompt: 'footsteps', modelConfigId: 'video-sfx', parameterState: { values: { volume: 0.7 } } })
    expect(node.data.audioModeDrafts?.speech?.modelConfigId).toBe('speech-A')
    expect(node.data.audioModeDrafts?.text_to_sound?.prompt).toBe('wind')
  })
})
