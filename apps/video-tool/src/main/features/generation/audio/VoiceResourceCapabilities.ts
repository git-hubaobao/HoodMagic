/** Exact supported consumption targets; no provider-wide inferred creation support. */
export const MINIMAX_SPEECH_MODELS = ['speech-2.8-hd','speech-2.8-turbo','speech-2.6-hd','speech-2.6-turbo','speech-02-hd','speech-02-turbo','speech-01-hd','speech-01-turbo'] as const
export const BAILIAN_SPEECH_MODELS = ['qwen-audio-3.0-tts-plus','qwen-audio-3.1-tts-flash','qwen-audio-3.0-tts-flash','cosyvoice-v3.5-plus','cosyvoice-v3.5-flash','cosyvoice-v3-plus','cosyvoice-v3-flash','cosyvoice-v2'] as const
const targets: Readonly<Record<string, readonly string[]>> = {
  'google.tts': ['gemini-3.8-flash-tts','gemini-3.8-flash-lite-tts'],
  'minimax.speech': MINIMAX_SPEECH_MODELS,
  'bailian.minimax-speech': ['MiniMax/speech-2.8-hd','MiniMax/speech-2.8-turbo','MiniMax/speech-02-hd','MiniMax/speech-02-turbo'],
  'volcengine.seed-tts': ['seed-tts-2.0'],
  'volcengine.seed-audio': ['seed-audio-1.0'],
  'bailian.speech-synthesizer': BAILIAN_SPEECH_MODELS,
}
export const supportsAudioVoiceClone = (adapterId: string, upstreamModel?: string): boolean =>
  upstreamModel !== undefined && (targets[adapterId]?.includes(upstreamModel) ?? false)
export const supportsAudioVoiceDesign = (adapterId: string, upstreamModel?: string, endpointSchemaId?: string): boolean =>
  adapterId !== 'bailian.minimax-speech' && endpointSchemaId !== 'endpoint.openai-compatible.v1' && supportsAudioVoiceClone(adapterId, upstreamModel)
export const canListAudioVoices = (adapterId: string, upstreamModel?: string): boolean =>
  supportsAudioVoiceClone(adapterId, upstreamModel) || (adapterId === 'google.tts' && ['gemini-3.8-flash-tts','gemini-3.8-flash-lite-tts','gemini-3.1-flash-tts-preview','gemini-2.5-pro-preview-tts'].includes(upstreamModel ?? ''))
