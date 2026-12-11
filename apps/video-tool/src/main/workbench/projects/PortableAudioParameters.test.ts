import { describe, expect, it } from 'vitest'
import { portableAudioParameters } from './PortableAudioParameters'
import { portableHistorySnapshot } from './PortableTransferredHistory'

describe('portable audio binding intent', () => {
  it('removes connection-owned voices from values and keeps speed and format', () => {
    expect(portableAudioParameters({ parameterState: { schemaId: 'minimax_speech_v1', values: { voiceId: 'cloned-account-voice', voiceResourceId: 'private-resource', speed: 1.2, format: 'wav' } } })).toEqual({ parameterState: { schemaId: 'minimax_speech_v1', values: { speed: 1.2, format: 'wav' } }, requiresVoiceBinding: true })
  })
  it('retains a catalogued system enum without inventing an account voice dependency', () => {
    expect(portableAudioParameters({ parameterState: { schemaId: 'minimax_speech_v1', values: { voiceId: 'male-qn-qingse', speed: 1.2 } } })).toMatchObject({ parameterState: { values: { voiceId: 'male-qn-qingse', speed: 1.2 } }, requiresVoiceBinding: false })
  })
  it('does not require a voice for music parameters', () => {
    expect(portableAudioParameters({ parameterState: { schemaId: 'minimax_music_v1', values: { format: 'mp3' } } }).requiresVoiceBinding).toBe(false)
  })
  it('sanitizes historical bindings without replacing ID-like user text', () => {
    const result = portableHistorySnapshot({ prompt: 'Keep providerConnectionId and cloned-account-voice literally.', providerConnectionId: 'private-connection', credentialRef: 'private-ref', parameterState: { schemaId: 'minimax_speech_v1', values: { voiceId: 'cloned-account-voice', speed: 1.2 } } })
    expect(result).toEqual({ prompt: 'Keep providerConnectionId and cloned-account-voice literally.', parameterState: { schemaId: 'minimax_speech_v1', values: { speed: 1.2 } } })
  })
})
