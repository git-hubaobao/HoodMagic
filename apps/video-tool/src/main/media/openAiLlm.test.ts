import { describe, expect, it } from 'vitest'

import {
  buildChatCompletionRequest,
  buildResponsesRequest,
  openAiLlmEndpoint,
  openAiLlmRequestBody,
  openAiResponsesEndpoint,
  openAiResponsesRequestBody,
  parseOpenAiLlmResponse,
  parseOpenAiResponsesResponse,
} from './openAiLlm'

describe('OpenAI-compatible LLM Chat Completions API', () => {
  it('uses one model-agnostic Chat Completions endpoint and request schema', () => {
    expect(openAiLlmEndpoint('https://api.example.test')).toBe('https://api.example.test/v1/chat/completions')
    expect(openAiLlmEndpoint('https://api.example.test/v1///')).toBe('https://api.example.test/v1/chat/completions')
    expect(openAiLlmEndpoint('https://api.example.test/proxy/openai')).toBe(
      'https://api.example.test/proxy/openai/v1/chat/completions',
    )
    expect(
      openAiLlmRequestBody({
        model: ' gpt-5.5 ',
        input: ' Write a short title. ',
        maxOutputTokens: 128,
      }),
    ).toEqual({
      model: 'gpt-5.5',
      messages: [{ role: 'user', content: 'Write a short title.' }],
      max_completion_tokens: 128,
    })
  })

  it('parses standard Chat Completions text without exposing non-text items', () => {
    expect(
      parseOpenAiLlmResponse({
        model: 'gpt-5.5-2026-07-01',
        choices: [
          {
            message: {
              content: [
                { type: 'text', text: 'Hello ' },
                { type: 'refusal', refusal: 'hidden' },
                { type: 'text', text: 'world' },
              ],
            },
          },
        ],
      }),
    ).toEqual({
      text: 'Hello world',
      model: 'gpt-5.5-2026-07-01',
    })
    expect(
      parseOpenAiLlmResponse({
        model: 'gpt-5.6-sol',
        choices: [{ message: { content: 'Future model output' } }],
      }),
    ).toEqual({
      text: 'Future model output',
      model: 'gpt-5.6-sol',
    })
    expect(parseOpenAiLlmResponse({ choices: [{ message: { content: null } }] })).toBeUndefined()
  })

  it('builds token and temperature fields from explicit model capabilities', () => {
    expect(
      buildChatCompletionRequest({
        model: 'gpt-compatible',
        input: 'Write a title.',
        maxOutputTokens: 64,
        temperature: 0.25,
        capabilities: {
          tokenParameter: 'max_tokens',
          supportsTemperature: true,
        },
      }),
    ).toEqual({
      body: {
        model: 'gpt-compatible',
        messages: [{ role: 'user', content: 'Write a title.' }],
        max_tokens: 64,
        temperature: 0.25,
      },
      warnings: [],
    })

    expect(
      buildChatCompletionRequest({
        model: 'reasoning-model',
        input: 'Reason.',
        maxOutputTokens: 64,
        temperature: 0.25,
        capabilities: {
          tokenParameter: 'max_completion_tokens',
          supportsTemperature: false,
        },
      }),
    ).toMatchObject({
      body: { max_completion_tokens: 64 },
      warnings: [{ code: 'temperature_omitted' }],
    })
  })

  it('preserves Main-authored multimodal content parts without coercing them into a string', () => {
    const input = [
      { type: 'text' as const, text: 'Use this image as context.' },
      { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,AA==' } },
    ]

    expect(
      openAiLlmRequestBody({
        model: 'multimodal-text',
        input,
        maxOutputTokens: 128,
      }),
    ).toEqual({
      model: 'multimodal-text',
      messages: [{ role: 'user', content: input }],
      max_completion_tokens: 128,
    })
  })

  it('maps Responses input messages and sends only max_output_tokens', () => {
    expect(openAiResponsesEndpoint('https://api.example.test/v1///')).toBe('https://api.example.test/v1/responses')
    expect(
      openAiResponsesRequestBody({
        model: ' responses-model ',
        messages: [
          { role: 'system', content: 'You are concise.' },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Describe this image.' },
              { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } },
            ],
          },
        ],
        input: 'unused when messages are supplied',
        maxOutputTokens: 128,
        temperature: 0.2,
        capabilities: {
          protocol: 'responses',
          tokenParameter: 'max_output_tokens',
          supportsTemperature: true,
        },
      }),
    ).toEqual({
      model: 'responses-model',
      store: false,
      input: [
        {
          role: 'system',
          content: [{ type: 'input_text', text: 'You are concise.' }],
        },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'Describe this image.' },
            { type: 'input_image', image_url: 'data:image/png;base64,AA==' },
          ],
        },
      ],
      max_output_tokens: 128,
      temperature: 0.2,
    })
    expect(
      buildResponsesRequest({
        model: 'responses-model',
        input: 'Write.',
        maxOutputTokens: 32,
        capabilities: {
          protocol: 'responses',
          tokenParameter: 'max_output_tokens',
          supportsTemperature: false,
        },
      }).body,
    ).not.toHaveProperty('max_tokens')
    expect(() =>
      buildResponsesRequest({
        model: 'responses-model',
        input: 'Write.',
        maxOutputTokens: 32,
        capabilities: {
          protocol: 'responses',
          tokenParameter: 'max_completion_tokens',
          supportsTemperature: false,
        },
      }),
    ).toThrowError(expect.objectContaining({ code: 'responses_token_parameter_invalid' }))
  })
})

describe('OpenAI-compatible Responses API', () => {
  it('preserves message roles and the user output budget in each protocol without advanced parameters', () => {
    const messages = [
      { role: 'system' as const, content: 'Be concise.' },
      { role: 'user' as const, content: 'A question.' },
      { role: 'assistant' as const, content: 'An earlier answer.' },
      { role: 'user' as const, content: 'Continue.' },
    ]
    for (const maxOutputTokens of [1, 97, 32768]) {
      const responses = buildResponsesRequest({
        model: 'Fixture/Future-Text-2026',
        messages,
        input: 'ignored',
        maxOutputTokens,
      }).body
      expect(responses.input.map((message) => message.role)).toEqual(messages.map((message) => message.role))
      expect(responses.max_output_tokens).toBe(maxOutputTokens)
      expect(responses).not.toHaveProperty('temperature')
      expect(responses).not.toHaveProperty('tools')
      expect(responses).not.toHaveProperty('max_tokens')
      expect(responses).not.toHaveProperty('max_completion_tokens')
      for (const tokenParameter of ['max_tokens', 'max_completion_tokens'] as const) {
        const chat = buildChatCompletionRequest({
          model: 'Fixture/Future-Text-2026',
          messages,
          input: 'ignored',
          maxOutputTokens,
          capabilities: { tokenParameter, supportsTemperature: false },
        }).body
        expect(chat.messages).toEqual(messages)
        expect(chat[tokenParameter]).toBe(maxOutputTokens)
        expect(chat.model).toBe(responses.model)
        expect(chat).not.toHaveProperty(tokenParameter === 'max_tokens' ? 'max_completion_tokens' : 'max_tokens')
        expect(chat).not.toHaveProperty('max_output_tokens')
      }
    }
    expect(() =>
      buildChatCompletionRequest({
        model: 'fixture',
        input: 'text',
        maxOutputTokens: 97,
        capabilities: { protocol: 'responses', tokenParameter: 'max_output_tokens', supportsTemperature: false },
      }),
    ).toThrowError(expect.objectContaining({ code: 'text_protocol_mismatch' }))
  })

  it.each([
    [{ status: 'failed', error: { message: 'private' } }, 'responses_provider_error'],
    [{ status: 'completed', error: 'private' }, 'responses_provider_error'],
    [{ status: 'in_progress', output_text: 'partial' }, 'responses_status_unknown'],
    [
      {
        status: 'completed',
        output_text: 'one',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'two' }] }],
      },
      'responses_payload_invalid',
    ],
    [
      {
        status: 'completed',
        output: [{ type: 'message', status: 'incomplete', content: [{ type: 'output_text', text: 'partial' }] }],
      },
      'responses_incomplete',
    ],
    [{ status: 'completed', output_text: 'fallback', output: 'invalid' }, 'responses_payload_invalid'],
  ])('requires a valid completed JSON result independently of visible partial text', (payload, code) => {
    expect(() => parseOpenAiResponsesResponse(payload)).toThrowError(expect.objectContaining({ code }))
  })
  it('requires a completed status and keeps reasoning/tool output out of visible text', () => {
    expect(
      parseOpenAiResponsesResponse({
        id: 'resp_1',
        model: 'responses-model',
        status: 'completed',
        output: [
          { type: 'reasoning', summary: [] },
          {
            type: 'message',
            role: 'assistant',
            content: [
              { type: 'output_text', text: 'Hello ' },
              { type: 'refusal', refusal: 'private' },
              { type: 'output_text', text: 'world' },
            ],
          },
          { type: 'function_call', name: 'private_tool', arguments: '{}' },
        ],
        usage: { input_tokens: 4, output_tokens: 7, total_tokens: 11 },
      }),
    ).toEqual({ text: 'Hello world', model: 'responses-model' })
    expect(() =>
      parseOpenAiResponsesResponse({
        status: 'incomplete',
        output_text: 'Partial',
      }),
    ).toThrowError(expect.objectContaining({ code: 'responses_incomplete' }))
    expect(() =>
      parseOpenAiResponsesResponse({
        status: 'completed',
        output: [{ type: 'function_call', name: 'private_tool', arguments: '{}' }],
      }),
    ).toThrowError(expect.objectContaining({ code: 'responses_no_visible_content' }))
  })
})

describe('text operation output isolation', () => {
  it.each(['image_url', 'image', 'audio', 'video'])(
    'rejects a mixed %s output instead of saving partial text',
    (type) => {
      expect(
        parseOpenAiLlmResponse({
          choices: [
            {
              message: {
                content: [
                  { type: 'text', text: 'Generated media' },
                  { type, text: 'not a text part' },
                ],
              },
            },
          ],
        }),
      ).toBeUndefined()
    },
  )
  it.each(['images', 'audio'])('rejects message-level %s outputs', (key) => {
    expect(parseOpenAiLlmResponse({ choices: [{ message: { content: 'Generated', [key]: {} } }] })).toBeUndefined()
  })
})
