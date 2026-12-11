import { describe, expect, it } from 'vitest'
import type { ChatAudioModel } from '../../../../shared/workbench/chatAudio'
import { createChatAudioDraft } from '../../../../shared/workbench/chatAudioValidation'
import { validateChatAudioEditor } from './audioDraftValidation'

const model = (upstreamModel: string) =>
  ({
    id: 'music',
    mode: 'music',
    upstreamModel,
    maxInputChars: 2000,
    parameters: { schemaId: 'bailian_fun_music_v1', controls: [] },
    references: { maxTotal: 0 },
    creation: {
      promptMax: 2000,
      promptMin: upstreamModel === 'fun-music-preview' ? 1 : 0,
      lyricsMax: 2000,
      lyricsMin: 5,
      musicInputModes: ['description', 'lyrics'],
      supportsInstrumental: true,
      supportsSpeechInstruction: false,
      vocalLyricsRequired: false,
    },
  }) as unknown as ChatAudioModel

describe('active music field validation', () => {
  it('does not block lyrics-only music on a dormant description while retaining the draft', () => {
    const draft = {
      ...createChatAudioDraft().music,
      modelConfigId: 'music',
      prompt: 'old '.repeat(600),
      lyrics: 'A song verse',
      instrumental: false,
      musicInputMode: 'lyrics' as const,
    }
    expect(validateChatAudioEditor(model('fun-music-v1'), draft)).toBeUndefined()
    expect(draft.prompt.length).toBe(2400)
    expect(validateChatAudioEditor(model('fun-music-preview'), draft)).toBe('chat_audio_prompt_length')
    expect(validateChatAudioEditor(model('fun-music-v1'), { ...draft, instrumental: true })).toBe(
      'chat_audio_prompt_length',
    )
  })
})

describe('video-to-sound submission remains separate from draft admission', () => {
  const videoModel: ChatAudioModel = { ...model('renderer-only-fixture'), id: 'video-sound', mode: 'video_to_sound', parameters: { modelConfigId: 'video-sound', schemaId: 'video-sound-fixture', controls: [], legacyDisplayBindings: [] }, references: { acceptedMedia: ['video'], maxAudio: 0, maxImage: 0, maxVideo: 1, maxTotal: 1, allowsMixed: false }, creation: { promptMax: 2000, promptMin: 0, lyricsMax: 0, lyricsMin: 0, musicInputModes: [], supportsInstrumental: false, supportsSpeechInstruction: false, vocalLyricsRequired: false } }
  const reference = { entryId: 'video-original', placementId: 'placement', expectedRevision: 1 }
  it('keeps an editable one-video draft unsubmitted without an explicit model choice', () => {
    const draft = { ...createChatAudioDraft().video_to_sound, references: [reference] }
    expect(validateChatAudioEditor(undefined, draft)).toBe('chat_audio_model_required')
    expect(validateChatAudioEditor(videoModel, draft)).toBe('chat_audio_model_required')
    expect(draft.modelConfigId).toBeNull()
    expect(draft.references).toEqual([reference])
  })
  it.each([0, 1, 2])('admits execution presentation only for exactly one selected input (%s)', (count) => {
    const draft = { ...createChatAudioDraft().video_to_sound, modelConfigId: videoModel.id, references: Array.from({ length: count }, (_, index) => ({ ...reference, entryId: `${reference.entryId}:${index}` })) }
    expect(validateChatAudioEditor(videoModel, draft)).toBe(count === 1 ? undefined : 'chat_audio_reference_invalid')
  })
})
