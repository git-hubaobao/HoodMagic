import { musicCreationContract, musicDescriptionIsDormant } from '../../../../shared/musicCreationFields'
import type { WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import { type AudioAdapterId, type AudioIntent, audioIntentForAdapter } from './AudioProviderAdapter'

export type FrozenAudioCreation = Readonly<{
  intent: AudioIntent
  lyrics?: string
  instrumental?: boolean
  musicInputMode?: 'description' | 'lyrics' | 'auto_lyrics'
  bgmPrompt?: string
  speechInstruction?: string
}>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Only active-mode writing enters the immutable run; dormant drafts stay in the workflow. */
export const freezeAudioCreation = (
  data: Pick<WorkflowAudioGenerationNode['data'], 'audioIntent' | 'audioContent'>,
  adapterId: AudioAdapterId,
  prompt: string,
  upstreamModel?: string,
): FrozenAudioCreation => {
  const intent = audioIntentForAdapter(adapterId)
  if (data.audioIntent !== undefined && data.audioIntent !== intent)
    throw new TypeError('The selected audio model does not support the selected creation mode.')
  if (typeof prompt !== 'string' || prompt.length > 9_999)
    throw new TypeError('Audio creation prompt is invalid.')
  const content = data.audioContent
  if (content !== undefined &&
      (typeof content.lyrics !== 'string' || content.lyrics.length > 12_000 ||
        typeof content.instrumental !== 'boolean' ||
        !['description', 'lyrics', 'auto_lyrics'].includes(content.musicInputMode) ||
        (content.speechInstruction !== undefined &&
          (typeof content.speechInstruction !== 'string' || content.speechInstruction.length > 2_000))))
    throw new TypeError('Audio creation content is invalid.')
  if (intent === 'video_to_sound' || intent === 'text_to_sound') {
    if (prompt.length > 200 || (intent === 'text_to_sound' && !prompt.trim())) throw new TypeError('Sound-effect prompt must be at most 200 characters.')
    const bgmPrompt = (content as { bgmPrompt?: unknown } | undefined)?.bgmPrompt
    if (bgmPrompt !== undefined && (typeof bgmPrompt !== 'string' || bgmPrompt.length > 200)) throw new TypeError('Background music prompt is invalid.')
    return Object.freeze({ intent, ...(intent === 'video_to_sound' && typeof bgmPrompt === 'string' && bgmPrompt.trim() ? { bgmPrompt } : {}) })
  }
  if (intent === 'speech') {
    if (!prompt.trim()) throw new TypeError('Speech generation requires text.')
    if (content?.speechInstruction?.trim() && adapterId !== 'google.tts')
      throw new TypeError('The selected speech model does not support instruction text.')
    return Object.freeze({ intent, ...(adapterId === 'google.tts' && content?.speechInstruction?.trim() ? { speechInstruction: content.speechInstruction } : {}) })
  }
  const mode = content?.musicInputMode ?? 'description'
  const instrumental = content?.instrumental ?? false
  const lyrics = content?.lyrics ?? ''
  if (adapterId === 'google.lyria') {
    if (mode === 'auto_lyrics') throw new TypeError('Lyria lyrics must be generated as part of the requested song.')
    if ((mode === 'lyrics' && !instrumental && !lyrics.trim()) || !prompt.trim()) throw new TypeError('Lyria requires a music description.')
    return Object.freeze({ intent, instrumental, musicInputMode: mode, ...(mode === 'lyrics' && !instrumental ? { lyrics } : {}) })
  }

  const contract = musicCreationContract(adapterId, upstreamModel)
  if (upstreamModel && (!contract || !contract.musicInputModes.includes(mode) || (instrumental && !contract.supportsInstrumental)))
    throw new TypeError('The selected music model does not support this creation mode.')
  if (adapterId === 'minimax.music' && prompt.length > 2_000)
    throw new RangeError('MiniMax music description exceeds its limit.')
  if (adapterId === 'bailian.fun-music' && !musicDescriptionIsDormant('bailian_fun_music_v1', upstreamModel, content) && prompt.length > 2_000)
    throw new RangeError('Fun-Music description exceeds its non-streaming limit.')
  if (adapterId === 'bailian.fun-music' && mode === 'auto_lyrics')
    throw new TypeError('Fun-Music does not provide automatic lyric writing.')
  if (adapterId === 'bailian.fun-music' && mode === 'lyrics' && !instrumental &&
      (lyrics.length < 5 || lyrics.length > (/\p{Script=Han}/u.test(lyrics) ? 350 : 2_000)))
    throw new RangeError('Fun-Music lyrics exceed the non-streaming input limit.')
  if (upstreamModel === 'fun-music-preview' && !prompt.trim())
    throw new TypeError('Fun-Music preview requires a description.')
  if (upstreamModel === 'music-cover' &&
      (prompt.trim().length < 10 || prompt.length > 300 || instrumental || mode === 'auto_lyrics'))
    throw new TypeError('MiniMax cover requires a description and a vocal reference.')
  if (upstreamModel === 'music-cover' && mode === 'lyrics' &&
      (lyrics.length < 10 || lyrics.length > 1_000))
    throw new RangeError('MiniMax cover lyrics must be 10–1000 characters.')
  if (mode === 'lyrics' && !instrumental && !lyrics.trim())
    throw new TypeError('Lyrics mode requires lyrics.')
  if ((mode !== 'lyrics' || instrumental) && !prompt.trim())
    throw new TypeError('Music description is required.')
  if (adapterId === 'minimax.music' && mode === 'lyrics' && !instrumental &&
      (lyrics.length < 1 || lyrics.length > 3_500))
    throw new RangeError('MiniMax music lyrics must be 1–3500 characters.')
  return Object.freeze({
    intent, instrumental, musicInputMode: mode,
    ...(mode === 'lyrics' && !instrumental ? { lyrics } : {}),
  })
}

export const parseFrozenAudioCreation = (
  value: unknown,
  adapterId: AudioAdapterId,
  prompt: string,
  upstreamModel?: string,
): FrozenAudioCreation => {
  // Frozen pre-consolidation runs retain their persisted bytes and identity.
  // Only these two reviewed adapters used the old sound mode.
  if (isRecord(value) && value.intent === 'sound' &&
      (adapterId === 'volcengine.seed-audio' || adapterId === 'bailian.qwen-audio')) {
    if (Object.keys(value).length !== 1 || !prompt.trim())
      throw new TypeError('Audio creation snapshot contains incompatible or unused fields.')
    return Object.freeze({ intent: 'speech' })
  }
  if (!isRecord(value) ||
      Object.keys(value).some((key) => !['intent', 'lyrics', 'instrumental', 'musicInputMode', 'speechInstruction', 'bgmPrompt'].includes(key)) ||
      value.intent !== audioIntentForAdapter(adapterId))
    throw new TypeError('Audio creation snapshot is invalid.')
  const content = {
    ...(value.lyrics === undefined ? {} : { lyrics: value.lyrics }),
    ...(value.instrumental === undefined ? {} : { instrumental: value.instrumental }),
    ...(value.musicInputMode === undefined ? {} : { musicInputMode: value.musicInputMode }),
    ...(value.speechInstruction === undefined ? {} : { speechInstruction: value.speechInstruction }),
  }
  if (value.intent === 'music' &&
      (!Object.hasOwn(content, 'lyrics') || !Object.hasOwn(content, 'instrumental') ||
        !Object.hasOwn(content, 'musicInputMode'))) {
    // A missing lyrics string is fine in description/instrumental modes.
    if (value.instrumental === undefined || value.musicInputMode === undefined)
      throw new TypeError('Music creation snapshot is incomplete.')
  }
  if (value.intent === 'video_to_sound' || value.intent === 'text_to_sound') {
    if (Object.keys(value).some(key => !['intent', 'bgmPrompt'].includes(key)) || (value.intent === 'text_to_sound' && value.bgmPrompt !== undefined) || (value.bgmPrompt !== undefined && (typeof value.bgmPrompt !== 'string' || value.bgmPrompt.length > 200))) throw new TypeError('Sound-effect snapshot is invalid.')
    if (prompt.length > 200 || (value.intent === 'text_to_sound' && !prompt.trim())) throw new TypeError('Sound-effect prompt is invalid.')
    return Object.freeze({ intent: value.intent, ...(typeof value.bgmPrompt === 'string' ? { bgmPrompt: value.bgmPrompt } : {}) })
  }
  const result = freezeAudioCreation({
    audioIntent: value.intent as AudioIntent,
    ...(value.intent === 'music'
      ? { audioContent: { lyrics: value.lyrics as string ?? '', instrumental: value.instrumental as boolean,
          musicInputMode: value.musicInputMode as 'description' | 'lyrics' | 'auto_lyrics' } }
      : value.intent === 'speech' && value.speechInstruction !== undefined
        ? { audioContent: { lyrics: '', instrumental: false, musicInputMode: 'description',
            speechInstruction: value.speechInstruction as string } }
        : {}),
  }, adapterId, prompt, upstreamModel)
  if (JSON.stringify(result) !== JSON.stringify(value))
    throw new TypeError('Audio creation snapshot contains incompatible or unused fields.')
  return result
}
