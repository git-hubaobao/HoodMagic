import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import type { ProviderHttpRequest, ProviderStreamingHttpClient } from '@hoodmagic/video-core'
import { GOOGLE_TEXT_MODELS } from '../../../media/registry/googleNativeTextContract'
import { bailianTextModels } from '../../../media/registry/bailianAlternateTextContract'
import { bailianNativeVideo } from '../../../media/bailianTextMediaContract'
import { nativeTextMediaContract } from '../../../media/nativeTextMediaContract'
import { OpenAiTextProviderGateway, type TextProviderBinding } from './TextProviderGateway'
import type { PreparedTextGenerationRequest, TextRuntimeAdapterId } from './TextRequestMapper'

type Case = Readonly<{ adapter: TextRuntimeAdapterId; model: string; input: 'text' | 'image' | 'audio' | 'video' }>
const adapters = ['google.gemini-text', 'bailian.chat-completions', 'bailian.responses', 'bailian.anthropic', 'bailian.dashscope'] as const
const cases: Case[] = adapters.flatMap(adapter => {
  const models: readonly string[] = adapter === 'google.gemini-text' ? GOOGLE_TEXT_MODELS : bailianTextModels(adapter)
  return models.flatMap(model => {
    const native = nativeTextMediaContract(adapter, model)
    const modes: Case['input'][] = model.startsWith('qwen-audio-') ? [] : ['text']
    if (adapter === 'google.gemini-text' || bailianNativeVideo(model)) modes.push('image')
    if (native.audio) modes.push('audio')
    if (native.video) modes.push('video')
    return modes.map(input => ({ adapter, model, input }))
  })
})
const bytes = new Uint8Array([1, 2, 3])
const contentHash = createHash('sha256').update(bytes).digest('hex')

describe('every exact Google/Bailian model and admitted original-media operation through production gateway', () => {
  it.each(cases)('$adapter / $model / $input compiles, submits once and decodes its own protocol', async ({ adapter, model, input }) => {
    const nativeGoogle = adapter === 'google.gemini-text'
    const responses = adapter === 'bailian.responses'
    const binding: TextProviderBinding = {
      modelConfigId: 'model', providerProfileId: 'profile', providerConnectionId: 'connection',
      adapterId: adapter, contractVersion: 1, upstreamModel: model,
      baseUrl: nativeGoogle ? 'https://generativelanguage.googleapis.com/v1beta' : model === 'qwen-plus-character-ja' ? 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' : 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      apiKey: 'synthetic-only', accountScope: 'fixture-account',
      capabilities: { protocol: responses ? 'responses' : 'chat-completions',
        tokenParameter: responses ? 'max_output_tokens' : 'max_tokens', supportsTemperature: true, supportsImageInput: true },
    }
    const request: PreparedTextGenerationRequest = {
      runId: 'synthetic-' + adapter + '-' + model + '-' + input, providerId: 'profile', model, maxTokens: 128,
      messages: [{ role: 'system', content: 'Describe only.' }, { role: 'user', content: 'Describe this original.' }], effectiveConfiguration: {},
      runtimeBinding: { modelConfigId: 'model', providerProfileId: 'profile', providerConnectionId: 'connection',
        adapterId: adapter, contractVersion: 1, upstreamModel: model },
      ...(input === 'image' ? { content: [{ type: 'text' as const, text: 'Describe this original.' }, { type: 'image_url' as const, image_url: { url: 'data:image/png;base64,AQID' } }] } : {}),
      ...(input === 'text' || input === 'image' ? {} : { nativeMedia: [{ kind: input, mimeType: input === 'audio' ? 'audio/wav' : 'video/mp4',
        bytes, contentHash, durationSeconds: 3 }] }),
    }
    const wires: ProviderHttpRequest[] = []
    const payload = nativeGoogle ? { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'Visible result' }] } }] } :
      adapter === 'bailian.anthropic' ? { model, stop_reason: 'end_turn', content: [{ type: 'text', text: 'Visible result' }] } :
      { model, output: { choices: [{ finish_reason: 'stop', message: { content: [{ text: 'Visible result' }] } }] } }
    const invoke = vi.fn(async (wire: ProviderHttpRequest) => {
      wires.push(wire)
      return { status: 200, elapsedMs: 1, headers: {}, body: Buffer.from(JSON.stringify(payload)) }
    })
    const stream: ProviderStreamingHttpClient['stream'] = async (wire, sink) => {
      wires.push(wire)
      const head = { status: 200, headers: { 'content-type': 'text/event-stream' } }
      await sink.start?.(head)
      const frames = responses ? [
        { type: 'response.output_text.delta', delta: 'Visible result' },
        { type: 'response.completed', response: { model, status: 'completed' } },
      ] : [
        { model, choices: [{ index: 0, delta: { content: 'Visible result' }, finish_reason: null }] },
        { model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
      ]
      const encoded = Buffer.from(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('') + 'data: [DONE]\n\n')
      let streamedBytes = 0
      for (let i = 0; i < encoded.length; i += 7) {
        const chunk = encoded.subarray(i, i + 7)
        streamedBytes += chunk.byteLength
        if ((await sink.write(chunk))?.stop) break
      }
      await sink.close()
      return { ...head, elapsedMs: 1, streamedBytes, body: new Uint8Array() }
    }
    const httpClient: ProviderStreamingHttpClient = { request: invoke, stream }
    const gateway = new OpenAiTextProviderGateway({ resolveBinding: async () => binding, httpClient })
    const result = await gateway.generate(request, new AbortController().signal)
    expect(result).toMatchObject({ text: 'Visible result', model })
    expect(wires).toHaveLength(1)
    const wire = wires[0]!
    expect(wire.method).toBe('POST')
    expect(wire.url.hostname).toBe(new URL(binding.baseUrl).hostname)
    const body = JSON.parse(String(wire.body))
    if (nativeGoogle) {
      expect(wire.url.pathname).toBe('/v1beta/models/' + model + ':generateContent')
      expect(body).not.toHaveProperty('messages')
    } else {
      expect(body.model).toBe(model)
      expect(wire.url.pathname).toBe(adapter === 'bailian.responses' ? '/compatible-mode/v1/responses' :
        adapter === 'bailian.anthropic' ? '/apps/anthropic/v1/messages' :
        adapter === 'bailian.dashscope' ? '/api/v1/services/aigc/' +
          (nativeTextMediaContract(adapter, model).video || model.startsWith('qwen-audio-') ? 'multimodal-generation' : 'text-generation') + '/generation' :
          '/compatible-mode/v1/chat/completions')
    }
    if (input !== 'text') expect(String(wire.body)).toContain('AQID')
    expect(String(wire.body)).not.toContain('synthetic-only')
    expect(String(wire.body)).not.toContain('contentHash')
  })
})
