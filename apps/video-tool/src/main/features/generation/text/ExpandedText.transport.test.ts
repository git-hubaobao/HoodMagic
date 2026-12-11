import { describe, expect, it } from 'vitest'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { OpenAiTextProviderGateway } from './TextProviderGateway'
import type { TextRuntimeAdapterId } from './TextRequestMapper'

describe('reviewed official text transport', () => {
  it.each([
    ['minimax.chat-completions', 'MiniMax-M3', 'https://api.minimax.cn/v1'],
    ['minimax.chat-completions', 'MiniMax-M3', 'https://api.minimaxi.com/v1'],
    ['minimax.chat-completions', 'MiniMax-M3', 'https://api.minimax.io/v1'],
    ['bailian.chat-completions', 'qwen3.8-max', 'https://workspace.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'],
    ['deepseek.chat-completions', 'deepseek-v4-pro', 'https://api.deepseek.com/v1'],
    ['deepseek.chat-completions', 'deepseek-flash', 'https://api.deepseek.com/v1'],
  ] as const)('submits exact %s/%s and incrementally decodes UTF-8 SSE', async (adapterId, model, baseUrl) => {
    const calls: { url: string; body: Record<string, unknown> }[] = []
    const bytes = new TextEncoder().encode(`data: ${JSON.stringify({ model, choices: [{ index: 0, delta: { reasoning_content: 'private reasoning' } }] })}\n\ndata: ${JSON.stringify({ model, choices: [{ index: 0, delta: { content: '你好' } }] })}\n\ndata: [DONE]\n\n`)
    const gateway = new OpenAiTextProviderGateway({
      httpClient: new FetchProviderHttpClient({ fetch: async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) })
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture-only')
        return new Response(new ReadableStream({ start(controller) { for (let i = 0; i < bytes.length; i += 3) controller.enqueue(bytes.slice(i, i + 3)); controller.close() } }), { headers: { 'content-type': 'text/event-stream' } })
      } }),
      resolveBinding: async () => ({ baseUrl, apiKey: 'fixture-only', accountScope: 'connection', capabilities: { tokenParameter: 'max_tokens', supportsTemperature: false } }),
    })
    const result = await gateway.generate({ runId: 'text-run', providerId: 'profile', model,
      runtimeBinding: { modelConfigId: 'model', providerProfileId: 'profile', providerConnectionId: 'connection', adapterId: adapterId as TextRuntimeAdapterId, contractVersion: 1, upstreamModel: model },
      messages: [{ role: 'user', content: 'Write greeting' }], maxTokens: 200, effectiveConfiguration: {},
    }, new AbortController().signal)
    expect(result.text).toBe('你好')
    expect(JSON.stringify(result)).not.toContain('private reasoning')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ url: `${baseUrl}/chat/completions`, body: { model, stream: true, max_tokens: 200 } })
  })
})

