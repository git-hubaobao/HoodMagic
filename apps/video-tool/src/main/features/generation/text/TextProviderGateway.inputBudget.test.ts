import {
  type ProviderHttpClient,
  type ProviderHttpResponse,
  type ProviderStreamingHttpClient,
  textGenerationInputLimits,
} from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Contracts'
import {
  buildChatCompletionRequest,
  buildResponsesRequest,
  type OpenAiLlmContentPart,
  type OpenAiLlmProtocol,
} from '../../../media/openAiLlm'
import { resolveTextExecutionBinding } from './TextExecutionBinding'
import { OpenAiTextProviderGateway } from './TextProviderGateway'
import type { PreparedTextGenerationRequest } from './TextRequestMapper'

const MAX_BODY_BYTES = 32 * 1024 * 1024
const imagePart = (base64: string): OpenAiLlmContentPart => ({
  type: 'image_url',
  image_url: { url: `data:image/png;base64,${base64}` },
})
const finalText = [
  'Prompt: 分析素材并保留原文。',
  '正文上下文：本次任务的实际正文。',
  'Markdown: # 标题\n引用 "文字" 与 \\ 路径。',
  'Video frame analysis only; sampled 00:00–02:00, max 8 frames; audio was not analyzed. Frame 00:15.',
]
const finalParts = (): readonly OpenAiLlmContentPart[] => [
  ...finalText.map((text) => ({ type: 'text' as const, text })),
  imagePart('AAAA'),
]

const fixture = (protocol: OpenAiLlmProtocol, maxInputChars?: number, streaming = true) => {
  const binding: MainOnlyResolvedProviderRuntimeBinding = {
    providerDefinitionId: 'openai-compatible',
    modelConfigId: 'budget-model',
    providerProfileId: 'budget-profile',
    providerConnectionId: 'budget-connection',
    upstreamModel: 'Org/Budget.Text',
    adapterId: 'openai.chat-completions',
    contractVersion: 1,
    mediaKind: 'text',
    endpointSchemaId: 'endpoint.openai-compatible.v1',
    endpointConfig: { baseUrl: 'https://budget.example.test/v1', textProtocol: protocol },
    credentialBindingId: 'budget-credential-v1',
    credentials: { apiKey: 'fixture-only' },
    capabilitySchemaId: 'capability.openai.chat-completions.v1',
    capabilityValues: {
      textToText: true,
      tokenParameter: 'max_completion_tokens',
      supportsImageInput: true,
      supportsTemperature: false,
      ...(maxInputChars === undefined ? {} : { maxInputChars }),
    },
  }
  const execution = resolveTextExecutionBinding(binding)
  const response: ProviderHttpResponse = {
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: new TextEncoder().encode(
      JSON.stringify(
        protocol === 'responses'
          ? { status: 'completed', output_text: 'ok' }
          : { model: binding.upstreamModel, choices: [{ message: { content: 'ok' } }] },
      ),
    ),
    elapsedMs: 1,
  }
  const request = vi.fn<ProviderHttpClient['request']>(async () => response)
  const stream = vi.fn<ProviderStreamingHttpClient['stream']>(async (_request, sink) => {
    await sink.start?.({ status: response.status, headers: response.headers })
    await sink.write(response.body)
    await sink.close()
    return { ...response, streamedBytes: response.body.byteLength }
  })
  const recordExecution = vi.fn(async () => {})
  const httpClient: ProviderHttpClient = streaming
    ? ({ request, stream } as ProviderStreamingHttpClient)
    : { request }
  const gateway = new OpenAiTextProviderGateway({
    httpClient,
    resolveBinding: async () => ({
      ...execution.snapshot,
      executionScope: execution.executionScope,
      capabilities: execution.capabilities,
      baseUrl: execution.baseUrl,
      apiKey: 'fixture-only',
      accountScope: 'budget-account',
    }),
    recordExecution,
  })
  const prepared: PreparedTextGenerationRequest = {
    runId: 'budget-run',
    providerId: binding.providerProfileId,
    model: binding.upstreamModel,
    runtimeBinding: execution.snapshot,
    messages: [{ role: 'user', content: 'Original prompt superseded by compiled content.' }],
    maxTokens: 31,
    effectiveConfiguration: {},
  }
  const wireBody = (content: readonly OpenAiLlmContentPart[]) => {
    const input = {
      model: prepared.model,
      input: content,
      maxOutputTokens: prepared.maxTokens,
      capabilities: execution.capabilities,
    }
    const body =
      protocol === 'responses' ? buildResponsesRequest(input).body : buildChatCompletionRequest(input).body
    return JSON.stringify({ ...body, ...(streaming ? { stream: true } : {}) })
  }
  return { gateway, request, stream, recordExecution, prepared, wireBody }
}

const expectNoSubmission = (test: ReturnType<typeof fixture>) => {
  expect(test.request).not.toHaveBeenCalled()
  expect(test.stream).not.toHaveBeenCalled()
  expect(test.recordExecution).not.toHaveBeenCalled()
}

describe.each(['chat-completions', 'responses'] as const)('%s final text input budgets', (protocol) => {
  it('rejects the combined prompt/body/Markdown/video text before either HTTP path or execution recording', async () => {
    const combinedCharacters = finalText.reduce((sum, text) => sum + text.length, 0)
    const test = fixture(protocol, combinedCharacters - 1)
    expect(finalText.every((text) => text.length < combinedCharacters - 1)).toBe(true)
    await expect(
      test.gateway.generate({ ...test.prepared, content: finalParts() }, new AbortController().signal),
    ).rejects.toMatchObject({ code: 'text_context_limit_exceeded' })
    expectNoSubmission(test)
  })

  it('accepts the exact text boundary once, preserving all final parts and excluding image URLs from character count', async () => {
    const test = fixture(protocol, finalText.reduce((sum, text) => sum + text.length, 0))
    const content = finalParts()
    await expect(
      test.gateway.generate({ ...test.prepared, content }, new AbortController().signal),
    ).resolves.toMatchObject({ text: 'ok' })
    const submitted = test.stream
    expect(submitted).toHaveBeenCalledTimes(1)
    const body = JSON.parse(String(submitted.mock.calls[0]?.[0].body))
    if (protocol === 'responses') {
      expect(body.input[0].content).toEqual([
        ...finalText.map((text) => ({ type: 'input_text', text })),
        { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
      ])
    } else {
      expect(body.messages[0].content).toEqual(content)
    }
    expect(test.request).not.toHaveBeenCalled()
    expect(test.stream).toHaveBeenCalledTimes(1)
    expect(test.recordExecution).toHaveBeenCalledTimes(1)
  })

  it('sums all final messages, including system and prior assistant context', async () => {
    const test = fixture(protocol, 11)
    await expect(
      test.gateway.generate(
        {
          ...test.prepared,
          messages: [
            { role: 'system', content: '1234' },
            { role: 'assistant', content: '5678' },
            { role: 'user', content: '9012' },
          ],
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'text_context_limit_exceeded' })
    expectNoSubmission(test)
  })

  it('applies the public character ceiling when the fixed model has no smaller limit', async () => {
    const test = fixture(protocol)
    await expect(
      test.gateway.generate(
        {
          ...test.prepared,
          content: [{ type: 'text', text: 'x'.repeat(textGenerationInputLimits.maxTotalInputCharacters + 1) }],
        },
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ code: 'text_context_limit_exceeded' })
    expectNoSubmission(test)
  })

  it.each([0, 1])(
    'checks the entire UTF-8 JSON body at 32 MiB plus %s bytes, including envelope and stream flag',
    async (overflowBytes) => {
      const test = fixture(protocol, 1_000_000)
      // Keep each decoded image below the per-image ceiling. The two URLs
      // together leave room for the actual protocol envelope.
      const initial = [{ type: 'text' as const, text: '原文' }, imagePart(''), imagePart('')]
      const overhead = Buffer.byteLength(test.wireBody(initial), 'utf8')
      const availableBytes = MAX_BODY_BYTES + overflowBytes - overhead
      const base64Bytes = Math.floor(availableBytes / 4) * 4
      const firstImageBytes = Math.floor(base64Bytes / 8) * 4
      const content: readonly OpenAiLlmContentPart[] = [
        { type: 'text', text: `原文${'x'.repeat(availableBytes - base64Bytes)}` },
        imagePart('A'.repeat(firstImageBytes)),
        imagePart('A'.repeat(base64Bytes - firstImageBytes)),
      ]
      const expectedBody = test.wireBody(content)
      expect(Buffer.byteLength(expectedBody, 'utf8')).toBe(MAX_BODY_BYTES + overflowBytes)
      const rawContentBytes = content.reduce(
        (sum, part) => sum + Buffer.byteLength(part.type === 'text' ? part.text : part.image_url.url, 'utf8'),
        0,
      )
      expect(rawContentBytes).toBeLessThan(MAX_BODY_BYTES)

      const result = test.gateway.generate({ ...test.prepared, content }, new AbortController().signal)
      if (overflowBytes) {
        await expect(result).rejects.toMatchObject({ code: 'text_context_limit_exceeded' })
        expectNoSubmission(test)
      } else {
        await expect(result).resolves.toMatchObject({ text: 'ok' })
        const submitted = test.stream
        expect(submitted).toHaveBeenCalledTimes(1)
        // Comparing the wire body proves acceptance did not truncate or
        // silently replace a selected image or final text part.
        expect(submitted.mock.calls[0]?.[0].body === expectedBody).toBe(true)
        expect(test.request).not.toHaveBeenCalled()
        expect(test.stream).toHaveBeenCalledTimes(1)
        expect(test.recordExecution).toHaveBeenCalledTimes(1)
      }
    },
  )
})

it('applies the Responses final-part budget even when the HTTP client cannot stream', async () => {
  const test = fixture('responses', 3, false)
  await expect(
    test.gateway.generate(
      { ...test.prepared, content: [{ type: 'text', text: '1234' }] },
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ code: 'text_context_limit_exceeded' })
  expectNoSubmission(test)
})
