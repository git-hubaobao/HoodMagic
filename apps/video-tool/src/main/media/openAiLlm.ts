export type OpenAiLlmContentPart =
  | Readonly<{ type: 'text'; text: string }>
  | Readonly<{ type: 'image_url'; image_url: Readonly<{ url: string }> }>

export type OpenAiLlmInput = string | readonly OpenAiLlmContentPart[]

export type OpenAiLlmProtocol = 'chat-completions' | 'responses'
export type OpenAiLlmTokenParameter = 'max_tokens' | 'max_completion_tokens' | 'max_output_tokens'

export type OpenAiLlmMessage = Readonly<{
  role: 'assistant' | 'system' | 'user'
  content: OpenAiLlmInput
}>

export type OpenAiLlmRequest = Readonly<{
  model: string
  input: OpenAiLlmInput
  messages?: readonly OpenAiLlmMessage[]
  maxOutputTokens: number
  temperature?: number
  capabilities?: OpenAiLlmCapabilities
}>

export type OpenAiLlmCapabilities = Readonly<{
  protocol?: OpenAiLlmProtocol
  tokenParameter: OpenAiLlmTokenParameter
  supportsTemperature: boolean
  supportsImageInput?: boolean
  maxInputChars?: number
  maxOutputTokens?: number
  connectionMaxOutputTokens?: number
}>

export type OpenAiLlmNormalizationWarning = Readonly<{
  code: 'capabilities_defaulted' | 'temperature_omitted'
  message: string
}>

export type OpenAiLlmResult = Readonly<{
  text: string
  model: string
  warnings: readonly OpenAiLlmNormalizationWarning[]
}>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const normalizeInput = (input: OpenAiLlmInput): OpenAiLlmInput => {
  if (typeof input === 'string') return input.trim()
  if (input.length === 0) throw new Error('OpenAI LLM input content is required.')
  return Object.freeze(
    input.map((part) => {
      if (part.type === 'text') {
        if (!part.text.trim()) throw new Error('OpenAI LLM text content is required.')
        return Object.freeze({ type: 'text' as const, text: part.text })
      }
      if (part.type === 'image_url' && part.image_url.url.trim()) {
        return Object.freeze({ type: 'image_url' as const, image_url: Object.freeze({ url: part.image_url.url }) })
      }
      throw new Error('OpenAI LLM content part is invalid.')
    }),
  )
}

const responsesInputContent = (
  input: OpenAiLlmInput,
): readonly (
  | Readonly<{ type: 'input_text'; text: string }>
  | Readonly<{ type: 'input_image'; image_url: string }>
)[] => {
  const normalized = normalizeInput(input)
  if (typeof normalized === 'string') {
    return Object.freeze([{ type: 'input_text' as const, text: normalized }])
  }
  return Object.freeze(
    normalized.map((part) =>
      part.type === 'text'
        ? Object.freeze({ type: 'input_text' as const, text: part.text })
        : Object.freeze({ type: 'input_image' as const, image_url: part.image_url.url }),
    ),
  )
}

export const openAiLlmEndpoint = (baseUrl: string): string => {
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/u, '')
  const apiRoot = /\/v1$/iu.test(normalizedBaseUrl) ? normalizedBaseUrl : `${normalizedBaseUrl}/v1`
  return `${apiRoot}/chat/completions`
}

export const openAiResponsesEndpoint = (baseUrl: string): string => {
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/u, '')
  const apiRoot = /\/v1$/iu.test(normalizedBaseUrl) ? normalizedBaseUrl : `${normalizedBaseUrl}/v1`
  return `${apiRoot}/responses`
}

export const buildChatCompletionRequest = (
  request: OpenAiLlmRequest,
): Readonly<{
  body: Readonly<{
    model: string
    messages: readonly OpenAiLlmMessage[]
    temperature?: number
    max_tokens?: number
    max_completion_tokens?: number
  }>
  warnings: readonly OpenAiLlmNormalizationWarning[]
}> => {
  const warnings: OpenAiLlmNormalizationWarning[] = []
  const capabilities = request.capabilities ?? {
    protocol: 'chat-completions' as const,
    tokenParameter: 'max_completion_tokens' as const,
    supportsTemperature: false,
  }
  if (!request.capabilities) {
    warnings.push({
      code: 'capabilities_defaulted',
      message: 'Text model capabilities were missing; conservative request parameters were used.',
    })
  }
  if (capabilities.protocol === 'responses' || capabilities.tokenParameter === 'max_output_tokens') {
    throw Object.assign(new Error('Responses capabilities cannot be used for a Chat Completions request.'), {
      code: 'text_protocol_mismatch',
    })
  }
  const body = {
    model: request.model.trim(),
    messages: (request.messages ?? [{ role: 'user' as const, content: request.input }]).map((message) => ({
      role: message.role,
      content: normalizeInput(message.content),
    })),
    ...(capabilities.tokenParameter === 'max_tokens'
      ? { max_tokens: request.maxOutputTokens }
      : { max_completion_tokens: request.maxOutputTokens }),
  }
  if (request.temperature === undefined) return { body, warnings }
  if (!capabilities.supportsTemperature) {
    warnings.push({
      code: 'temperature_omitted',
      message: 'The selected text model does not support temperature; the parameter was omitted.',
    })
    return { body, warnings }
  }
  return { body: { ...body, temperature: request.temperature }, warnings }
}

export const openAiLlmRequestBody = (
  request: OpenAiLlmRequest,
): ReturnType<typeof buildChatCompletionRequest>['body'] => buildChatCompletionRequest(request).body

export type OpenAiResponsesRequestBody = Readonly<{
  model: string
  store: false
  input: readonly Readonly<{
    role: 'assistant' | 'system' | 'user'
    content: readonly (
      | Readonly<{ type: 'input_text'; text: string }>
      | Readonly<{ type: 'input_image'; image_url: string }>
    )[]
  }>[]
  max_output_tokens: number
  temperature?: number
}>

export const buildResponsesRequest = (
  request: OpenAiLlmRequest,
): Readonly<{
  body: OpenAiResponsesRequestBody
  warnings: readonly OpenAiLlmNormalizationWarning[]
}> => {
  const warnings: OpenAiLlmNormalizationWarning[] = []
  const capabilities = request.capabilities ?? {
    protocol: 'responses' as const,
    tokenParameter: 'max_output_tokens' as const,
    supportsTemperature: false,
  }
  if (!request.capabilities) {
    warnings.push({
      code: 'capabilities_defaulted',
      message: 'Text model capabilities were missing; conservative Responses parameters were used.',
    })
  }
  if (capabilities.protocol === 'chat-completions') {
    throw Object.assign(new Error('Chat Completions capabilities cannot be used for a Responses request.'), {
      code: 'text_protocol_mismatch',
    })
  }
  if (capabilities.tokenParameter !== 'max_output_tokens') {
    throw Object.assign(new Error('Responses requires the max_output_tokens parameter.'), {
      code: 'responses_token_parameter_invalid',
    })
  }
  const messages = request.messages ?? [{ role: 'user' as const, content: request.input }]
  const body: OpenAiResponsesRequestBody = {
    model: request.model.trim(),
    store: false,
    input: Object.freeze(
      messages.map((message) =>
        Object.freeze({
          role: message.role,
          content: responsesInputContent(message.content),
        }),
      ),
    ),
    max_output_tokens: request.maxOutputTokens,
  }
  if (request.temperature === undefined) return { body, warnings }
  if (!capabilities.supportsTemperature) {
    warnings.push({
      code: 'temperature_omitted',
      message: 'The selected text model does not support temperature; the parameter was omitted.',
    })
    return { body, warnings }
  }
  return { body: { ...body, temperature: request.temperature }, warnings }
}

export const openAiResponsesRequestBody = (request: OpenAiLlmRequest): OpenAiResponsesRequestBody =>
  buildResponsesRequest(request).body

/** Output parts must belong to the text operation; input image understanding is independent. */
export const hasNonTextGenerationOutput = (message: unknown): boolean => {
  if (!isRecord(message)) return false
  if (['images', 'image', 'audio', 'video'].some((key) => message[key] != null)) return true
  return (
    Array.isArray(message.content) &&
    message.content.some((part) => !isRecord(part) || (part.type !== 'text' && part.type !== 'refusal'))
  )
}

/** Omitted reasons remain compatible; an explicit non-success reason never publishes partial text. */
export const assertChatCompletionFinishReason = (value: unknown): void => {
  if (value === undefined || value === null || value === 'stop') return
  const code = value === 'length' ? 'chat_finish_incomplete' : 'chat_finish_unsupported'
  throw Object.assign(new Error(code), { code })
}

export const parseOpenAiLlmResponse = (payload: unknown): Pick<OpenAiLlmResult, 'text' | 'model'> | undefined => {
  if (!isRecord(payload)) return undefined
  if (payload.error != null) {
    throw Object.assign(new Error('Chat provider returned an error.'), { code: 'chat_provider_error' })
  }
  const model = typeof payload.model === 'string' ? payload.model.trim() : ''
  if (!Array.isArray(payload.choices)) return undefined
  const firstChoice = payload.choices[0]
  if (isRecord(firstChoice)) assertChatCompletionFinishReason(firstChoice.finish_reason)
  if (!isRecord(firstChoice) || !isRecord(firstChoice.message)) return undefined
  if (hasNonTextGenerationOutput(firstChoice.message)) return undefined
  const content = firstChoice.message.content
  const text =
    typeof content === 'string'
      ? content.trim()
      : Array.isArray(content)
        ? content
            .flatMap((part) =>
              isRecord(part) && part.type === 'text' && typeof part.text === 'string' ? [part.text] : [],
            )
            .join('')
            .trim()
        : ''

  return text ? { text, model } : undefined
}

type ResponsesDecodeErrorCode =
  | 'responses_payload_invalid'
  | 'responses_provider_error'
  | 'responses_status_unknown'
  | 'responses_incomplete'
  | 'responses_output_unsupported'
  | 'responses_no_visible_content'

const responsesDecodeError = (code: ResponsesDecodeErrorCode, message: string): Error =>
  Object.assign(new Error(message), { code })

const responseTextParts = (output: unknown): string[] => {
  if (output === undefined) return []
  if (!Array.isArray(output)) {
    throw responsesDecodeError('responses_payload_invalid', 'Responses output is invalid.')
  }
  const visible: string[] = []
  for (const item of output) {
    if (!isRecord(item) || typeof item.type !== 'string') {
      throw responsesDecodeError('responses_payload_invalid', 'Responses output item is invalid.')
    }
    if (item.type !== 'message') {
      // These payloads are never executed or converted to visible text.
      if (
        ['reasoning', 'function_call', 'custom_tool_call', 'file_search_call', 'web_search_call'].includes(item.type)
      ) {
        continue
      }
      throw responsesDecodeError('responses_output_unsupported', 'Responses returned an unsupported output item.')
    }
    if (item.role !== undefined && item.role !== 'assistant') {
      throw responsesDecodeError('responses_output_unsupported', 'Responses output message role is unsupported.')
    }
    if (!Array.isArray(item.content)) {
      throw responsesDecodeError('responses_payload_invalid', 'Responses output message content is invalid.')
    }
    if (item.status !== undefined && item.status !== 'completed') {
      throw responsesDecodeError('responses_incomplete', 'Responses output message is incomplete.')
    }
    if (['images', 'image', 'audio', 'video'].some((key) => item[key] != null)) {
      throw responsesDecodeError('responses_output_unsupported', 'Responses returned a non-text message output.')
    }
    for (const part of item.content) {
      if (!isRecord(part))
        throw responsesDecodeError('responses_output_unsupported', 'Responses output part is invalid.')
      if (part.type === 'output_text') {
        if (typeof part.text !== 'string') {
          throw responsesDecodeError('responses_payload_invalid', 'Responses output text is invalid.')
        }
        visible.push(part.text)
        continue
      }
      if (part.type === 'refusal') continue
      throw responsesDecodeError('responses_output_unsupported', 'Responses returned a non-text message part.')
    }
  }
  return visible
}

/**
 * Decodes the Responses object contract. A completed status is required even
 * when output text is present; an incomplete or unknown result is never
 * published as a successful Canvas document.
 */
export const parseOpenAiResponsesResponse = (payload: unknown): Pick<OpenAiLlmResult, 'text' | 'model'> | undefined => {
  if (!isRecord(payload)) throw responsesDecodeError('responses_payload_invalid', 'Responses payload is invalid.')
  if (payload.error != null) {
    throw responsesDecodeError('responses_provider_error', 'Responses provider returned an error.')
  }
  if (payload.status !== 'completed') {
    if (payload.status === 'incomplete') {
      throw responsesDecodeError('responses_incomplete', 'Responses provider returned an incomplete result.')
    }
    if (payload.status === 'failed') {
      throw responsesDecodeError('responses_provider_error', 'Responses provider failed the request.')
    }
    throw responsesDecodeError('responses_status_unknown', 'Responses provider returned an unknown terminal status.')
  }
  const model = typeof payload.model === 'string' ? payload.model.trim() : ''
  const topLevelText = typeof payload.output_text === 'string' ? payload.output_text : ''
  const outputText = responseTextParts(payload.output).join('')
  if (topLevelText && outputText && topLevelText.trim() !== outputText.trim()) {
    throw responsesDecodeError('responses_payload_invalid', 'Responses visible text fields disagree.')
  }
  const text = (outputText || topLevelText).trim()
  if (!text) throw responsesDecodeError('responses_no_visible_content', 'Responses provider returned no visible text.')
  return { text, model }
}
