import type { OpenAiLlmCapabilities } from '../../../media/openAiLlm'

export type ResponsesStreamContract = 'standard-responses-v1' | 'openai-compatible-responses-v1' | 'ark-responses-v1'

/** Main resolves this from the bound connection protocol, never a model-name guess. */
export const resolveResponsesStreamContract = (
  adapterId: string,
  protocol: OpenAiLlmCapabilities['protocol'],
): ResponsesStreamContract => {
  if (protocol !== 'responses') return 'standard-responses-v1'
  if (adapterId === 'openai.chat-completions') return 'openai-compatible-responses-v1'
  if (adapterId === 'volcengine.ark-chat-completions') return 'ark-responses-v1'
  return 'standard-responses-v1'
}

export type ResponsesStreamLimits = Readonly<{
  maxFrameBytes: number
  maxTotalBytes: number
  maxEvents: number
}>

export const DEFAULT_RESPONSES_STREAM_LIMITS: ResponsesStreamLimits = Object.freeze({
  maxFrameBytes: 262_144,
  maxTotalBytes: 1_048_576,
  maxEvents: 16_384,
})

export type ResponsesSseDecoderOptions = Readonly<{
  contract: ResponsesStreamContract
  limits?: Partial<ResponsesStreamLimits>
}>
