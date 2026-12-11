import { musicDescriptionIsDormant } from '../../../../shared/musicCreationFields'
import type { ChatAudioModeDraft, ChatAudioModel } from '../../../../shared/workbench/chatAudio'
import { audioDisplayDefaults } from '../../components/generation/audioParameterPresentation'

export function chatAudioCreationControls(model: ChatAudioModel) {
  return model.creation ?? { promptMax: model.maxInputChars, promptMin: model.mode === 'speech' ? 1 : 0, lyricsMax: 12000, lyricsMin: 1, musicInputModes: model.mode === 'music' ? ['description', 'lyrics'] as const : [], supportsInstrumental: model.mode === 'music' && !model.supportsCoverPreparation, supportsSpeechInstruction: false, vocalLyricsRequired: false }
}
export function chatAudioDefaultParameters(model: ChatAudioModel): NonNullable<ChatAudioModeDraft['parameterState']> {
  return { schemaId: model.parameters.schemaId, values: audioDisplayDefaults(model.parameters) }
}
export function validateChatAudioEditor(model: ChatAudioModel | undefined, draft: ChatAudioModeDraft): string | undefined {
  if (!model || draft.modelConfigId !== model.id) return 'chat_audio_model_required'
  const content = chatAudioCreationControls(model)
  if (!musicDescriptionIsDormant(model.parameters.schemaId, model.upstreamModel, draft) && (draft.prompt.length > content.promptMax || draft.prompt.trim().length < content.promptMin)) return 'chat_audio_prompt_length'
  if (model.mode === 'speech' && (!draft.prompt.trim() || !content.supportsSpeechInstruction && draft.speechInstruction.trim())) return 'chat_audio_speech_text_required'
  if (model.mode === 'music') {
    if (!content.musicInputModes.includes(draft.musicInputMode)) return 'chat_audio_music_mode_unsupported'
    if (draft.instrumental && !content.supportsInstrumental) return 'chat_audio_instrumental_unsupported'
    if (draft.musicInputMode !== 'lyrics' || draft.instrumental) { if (!draft.prompt.trim()) return 'chat_audio_description_required' }
    if (!draft.instrumental && draft.musicInputMode === 'description' && content.vocalLyricsRequired) return 'chat_audio_vocal_lyrics_required'
    if (!draft.instrumental && draft.musicInputMode === 'lyrics') {
      const maximum = 'hanLyricsMax' in content && content.hanLyricsMax && /\p{Script=Han}/u.test(draft.lyrics) ? content.hanLyricsMax : content.lyricsMax
      if (!draft.lyrics.trim() || draft.lyrics.length < content.lyricsMin || draft.lyrics.length > maximum) return 'chat_audio_lyrics_length'
    }
  }
  if (model.mode === 'video_to_sound' && draft.references.length !== 1) return 'chat_audio_reference_invalid'
  if (model.mode === 'text_to_sound' && !draft.prompt.trim()) return 'chat_audio_prompt_length'
  if (draft.references.length > model.references.maxTotal) return 'chat_audio_reference_invalid'
  if (model.supportsCoverPreparation && draft.references.length !== 1) return 'chat_audio_cover_reference_required'
  if (draft.parameterState && draft.parameterState.schemaId !== model.parameters.schemaId) return 'chat_audio_parameters_changed'
  const values = draft.parameterState?.values ?? {}
  const known = new Set(model.parameters.controls.map((control) => control.key))
  if (Object.keys(values).some((key) => !known.has(key))) return 'chat_audio_parameters_changed'
  for (const control of model.parameters.controls) {
    const value = values[control.key] ?? control.defaultValue
    if (control.kind === 'select' && (value === '__voice_unavailable__' || !control.options.some((option) => option.value === value))) return 'chat_audio_parameter_invalid'
    if (control.kind === 'slider' && (typeof value !== 'number' || !Number.isFinite(value) || value < control.min || value > control.max)) return 'chat_audio_parameter_invalid'
    if (control.kind === 'toggle' && typeof value !== 'boolean') return 'chat_audio_parameter_invalid'
  }
  return undefined
}
