import { describe, expect, it } from 'vitest'

import { buildChatCompletionRequest, type OpenAiLlmRequest } from './openAiLlm'

describe('G0 canvas text request propagation', () => {
  it('forwards temperature and the legacy max_tokens field for a compatible non-GPT-5 model', async () => {
    const request: OpenAiLlmRequest = {
      model: 'gpt-compatible',
      input: 'Write a scene',
      maxOutputTokens: 512,
      temperature: 0.35,
      capabilities: {
        tokenParameter: 'max_tokens',
        supportsTemperature: true,
      },
    }

    const { body } = buildChatCompletionRequest(request)
    expect(body).toMatchObject({
      model: 'gpt-compatible',
      temperature: 0.35,
      max_tokens: 512,
    })
    expect(body).not.toHaveProperty('max_completion_tokens')
  })
})
