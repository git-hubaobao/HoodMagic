import { assertNativeTextMedia } from '../../../media/nativeTextMediaContract'
import { bailianNativeAudio, bailianOfficialTextEndpoint } from '../../../media/bailianTextMediaContract'
import type { PreparedTextGenerationRequest } from './TextRequestMapper'

/** Pure compiler: all media is already resolved and validated by Main. */
export const compileBailianChatBody = (
  body: Readonly<Record<string, unknown>>,
  request: PreparedTextGenerationRequest,
  binding: Readonly<{ baseUrl: string; upstreamModel: string }>,
  streaming: boolean,
): Readonly<Record<string, unknown>> => {
  bailianOfficialTextEndpoint(binding.baseUrl, 'chat-completions')
  assertNativeTextMedia('bailian.chat-completions', binding.upstreamModel, request.nativeMedia ?? [])
  const omni = bailianNativeAudio(binding.upstreamModel)
  if (body.temperature !== undefined && (typeof body.temperature !== 'number' ||
    !Number.isFinite(body.temperature) || body.temperature < 0 || body.temperature >= 2)) {
    throw new Error('bailian_text_temperature_invalid')
  }
  if (omni && binding.upstreamModel !== 'qwen3.8-omni-flash' && !streaming) {
    throw new Error('bailian_omni_stream_required')
  }
  const messages = body.messages
  if (!Array.isArray(messages)) throw new Error('bailian_text_messages_required')
  let hasImage = false
  for (const message of messages) {
    if (!message || typeof message !== 'object' || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      if (part?.type !== 'image_url') continue
      hasImage = true
      const url = part.image_url?.url
      if (typeof url !== 'string' || !url.startsWith('data:image/')) throw new Error('bailian_text_inline_image_required')
      if (url.length >= 10 * 1024 * 1024) throw new Error('bailian_text_image_too_large')
    }
  }
  const media = request.nativeMedia ?? []
  if (binding.upstreamModel === 'qwen3-omni-flash' &&
    new Set([...media.map(part => part.kind), ...(hasImage ? ['image'] : [])]).size > 1) {
    throw new Error('bailian_omni_mixed_media_unsupported')
  }
  const textOnlyOutput = omni ? { modalities: ['text'] } : {}
  if (media.length === 0) return { ...body, ...textOnlyOutput }
  let lastUser = -1
  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index]?.role === 'user') { lastUser = index; break }
  }
  if (lastUser < 0) throw new Error('bailian_text_user_message_required')
  const parts = media.map(part => {
    const data = `data:${part.mimeType};base64,${Buffer.from(part.bytes).toString('base64')}`
    if (part.kind === 'video') return { type: 'video_url', video_url: { url: data } }
    const format = part.mimeType === 'audio/mpeg' ? 'mp3' : part.mimeType === 'audio/wav' || part.mimeType === 'audio/x-wav' ? 'wav' : 'aac'
    return { type: 'input_audio', input_audio: { data, format } }
  })
  return { ...body, ...textOnlyOutput, messages: messages.map((message, index) => index !== lastUser ? message : {
    ...message,
    content: [...(typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content ?? []), ...parts],
  }) }
}
