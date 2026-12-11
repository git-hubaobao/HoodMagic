import { createHash } from 'node:crypto'
import { isGoogleTextModel } from './registry/googleNativeTextContract'
import { bailianNativeVideo, bailianNativeAudio } from './bailianTextMediaContract'

/**
 * Exact native-input contracts from each service's supplied API documents.
 * Never grant these capabilities to an unknown compatible relay or model prefix.
 */
const arkVideoModels = new Set([
  'doubao-seed-2-1-pro-260915', 'doubao-seed-2-1-lite-260915',
  'doubao-seed-2-1-turbo-260628', 'doubao-seed-2-1-pro-260628',
  'doubao-seed-2-0-lite-260428', 'doubao-seed-2-0-mini-260428',
  'doubao-seed-2-0-pro-260215', 'doubao-seed-2-0-lite-260215',
  'doubao-seed-2-0-mini-260215', 'doubao-seed-2-0-code-preview-260215',
])
const arkAudioModels = new Set([
  'doubao-seed-2-1-lite-260915', 'doubao-seed-2-0-lite-260428', 'doubao-seed-2-0-mini-260428',
])
export type NativeTextMediaPart = Readonly<{
  kind: 'video' | 'audio'
  mimeType: string
  bytes: Uint8Array
  contentHash: string
  durationSeconds?: number
}>
export const nativeTextMediaContract = (adapterId: string | undefined, model: string) => ({
  video: adapterId === 'google.gemini-text' && isGoogleTextModel(model) || ['bailian.chat-completions','bailian.anthropic','bailian.dashscope'].includes(adapterId ?? '') && bailianNativeVideo(model) || adapterId === 'volcengine.ark-chat-completions' && arkVideoModels.has(model) ||
    (adapterId === 'minimax.anthropic' || adapterId === 'minimax.responses') && ['MiniMax-M3', 'MiniMax-M3.1-Flash-Preview'].includes(model),
  audio: adapterId === 'google.gemini-text' && isGoogleTextModel(model) || adapterId === 'bailian.dashscope' && ['qwen-audio-turbo','qwen-audio-turbo-latest'].includes(model) || adapterId === 'bailian.chat-completions' && bailianNativeAudio(model) || adapterId === 'volcengine.ark-chat-completions' && arkAudioModels.has(model),
  // Conservative client envelope beneath the provider and serialized-body limits.
  maxBytes: adapterId === 'google.gemini-text' ? 12 * 1024 * 1024 : adapterId?.startsWith('bailian.') ? 7 * 1024 * 1024 : 20 * 1024 * 1024,
  maxReferences: adapterId?.startsWith('bailian.') && (model === 'qwen3-omni-flash' || ['qwen-audio-turbo','qwen-audio-turbo-latest'].includes(model)) ? 1 : 4,
})
export const assertNativeTextMedia = (adapterId: string | undefined, model: string, parts: readonly NativeTextMediaPart[]): void => {
  const contract = nativeTextMediaContract(adapterId, model)
  if (parts.length > contract.maxReferences || parts.reduce((n, p) => n + p.bytes.byteLength, 0) > contract.maxBytes)
    throw new Error('Native text media exceeds the reviewed client envelope.')
  for (const part of parts) {
    if (adapterId?.startsWith('bailian.') && ((!Number.isFinite(part.durationSeconds) || part.durationSeconds! <= 0) || part.kind === 'video' && (!['video/mp4','video/quicktime'].includes(part.mimeType) || part.durationSeconds! < (bailianNativeAudio(model) ? 0 : 2) || part.durationSeconds! > (model === 'qwen3-omni-flash' ? 150 : model.startsWith('qwen3.5-omni') ? 3600 : model === 'qwen3-vl-plus' ? 3600 : 7200)) || part.kind === 'audio' && part.durationSeconds! > (['qwen-audio-turbo','qwen-audio-turbo-latest'].includes(model) ? 30 : model === 'qwen3-omni-flash' ? 1200 : 10800))) throw new Error('Bailian native media exceeds the exact format/duration contract.')
    if (!contract[part.kind] || !(part.bytes instanceof Uint8Array) || !part.bytes.byteLength ||
      !/^[a-f0-9]{64}$/u.test(part.contentHash) || createHash('sha256').update(part.bytes).digest('hex') !== part.contentHash ||
      !(part.kind === 'video' ? ['video/mp4', 'video/webm', 'video/quicktime'] : ['audio/mpeg', 'audio/wav', 'audio/aac']).includes(part.mimeType))
      throw new Error('The exact text service does not admit this native media input.')
  }
}

export const appendArkNativeMedia = (
  body: Readonly<Record<string, unknown>>, adapterId: string, model: string,
  protocol: 'chat-completions' | 'responses', parts: readonly NativeTextMediaPart[],
): Readonly<Record<string, unknown>> => {
  if (!parts.length) return body
  assertNativeTextMedia(adapterId, model, parts)
  if (adapterId !== 'volcengine.ark-chat-completions' && !(adapterId === 'minimax.responses' && protocol === 'responses')) throw new Error('Native input is not declared for this official service.')
  const wireParts = parts.map(part => {
    const data = Buffer.from(part.bytes).toString('base64')
    const mimeType = adapterId === 'minimax.responses' && part.mimeType === 'video/quicktime' ? 'video/mov' : part.mimeType
    const url = `data:${mimeType};base64,${data}`
    if (protocol === 'responses') return part.kind === 'video'
      ? { type: 'input_video', video_url: url } : { type: 'input_audio', audio_url: url }
    if (part.kind === 'video') return { type: 'video_url', video_url: { url } }
    const format = ({ 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/flac': 'flac', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac' } as Record<string, string>)[part.mimeType]
    return { type: 'input_audio', input_audio: { data, format } }
  })
  const key = protocol === 'responses' ? 'input' : 'messages'
  const messages = body[key]
  if (!Array.isArray(messages)) throw new Error('Native media requires structured messages.')
  let target = -1
  for (let i = 0; i < messages.length; i++) if (messages[i]?.role === 'user') target = i
  if (target < 0) throw new Error('Native media requires a user message.')
  return { ...body, [key]: messages.map((message, index) => index !== target ? message : {
    ...message, content: [...(typeof message.content === 'string'
      ? [{ type: protocol === 'responses' ? 'input_text' : 'text', text: message.content }]
      : message.content), ...wireParts],
  }) }
}
