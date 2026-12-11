import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { compileBailianChatBody } from './BailianTextProvider'
import { bailianOfficialTextEndpoint } from '../../../media/bailianTextMediaContract'
import { nativeTextMediaContract } from '../../../media/nativeTextMediaContract'
import type { PreparedTextGenerationRequest } from './TextRequestMapper'
const bytes = new Uint8Array([1, 2, 3])
const contentHash = createHash('sha256').update(bytes).digest('hex')
const request = (kind: 'audio' | 'video', extra = {}): PreparedTextGenerationRequest => ({
  runId: 'run', providerId: 'profile', model: 'qwen3.8-omni-flash', messages: [{ role: 'user', content: 'Describe' }],
  maxTokens: 256, effectiveConfiguration: {},
  nativeMedia: [{ kind, bytes, contentHash, mimeType: kind === 'video' ? 'video/mp4' : 'audio/wav', durationSeconds: 3, ...extra }],
})
const binding = { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', upstreamModel: 'qwen3.8-omni-flash' }
const body = { model: binding.upstreamModel, messages: [{ role: 'user', content: 'Describe' }] }
describe('official Bailian native text contract', () => {
  it.each(['audio', 'video'] as const)('compiles %s with the service-specific inline shape and text-only output', kind => {
    const result = compileBailianChatBody(body, request(kind), binding, true) as any
    expect(result.modalities).toEqual(['text'])
    const part = result.messages[0].content[1]
    expect(part).toEqual(kind === 'video' ? { type: 'video_url', video_url: { url: 'data:video/mp4;base64,AQID' } } :
      { type: 'input_audio', input_audio: { data: 'data:audio/wav;base64,AQID', format: 'wav' } })
    expect(body.messages[0]!.content).toBe('Describe')
  })
  it.each(['https://dashscope-intl.aliyuncs.com', 'https://dashscope-us.aliyuncs.com',
    'https://workspace-123.eu-central-1.maas.aliyuncs.com/compatible-mode/v1'])('preserves the original official regional root %s', root => {
    expect(bailianOfficialTextEndpoint(root).host).toBe(new URL(root).host)
    expect(bailianOfficialTextEndpoint(root).pathname).toBe('/compatible-mode/v1/chat/completions')
  })
  it.each(['http://dashscope.aliyuncs.com','https://relay.test/v1','https://dashscope.aliyuncs.com/evil',
    'https://dashscope.aliyuncs.com/?token=x'])('rejects changed routes before compilation %s', root => {
    expect(() => compileBailianChatBody(body, request('audio'), { ...binding, baseUrl: root }, true)).toThrow()
  })
  it('never grants native media to unknown Qwen names or a compatible relay adapter', () => {
    expect(nativeTextMediaContract('bailian.chat-completions', 'qwen-unknown').video).toBe(false)
    expect(nativeTextMediaContract('openai.chat-completions', binding.upstreamModel).audio).toBe(false)
    expect(() => compileBailianChatBody(body, request('audio'), { ...binding, upstreamModel: 'qwen3.8-max' }, true)).toThrow()
  })
  it('rejects changed bytes and non-original duration metadata', () => {
    expect(() => compileBailianChatBody(body, request('video', { contentHash: '0'.repeat(64) }), binding, true)).toThrow()
    expect(() => compileBailianChatBody(body, request('video', { durationSeconds: 0 }), binding, true)).toThrow()
    expect(() => compileBailianChatBody(body, request('video', { mimeType: 'video/webm' }), binding, true)).toThrow()
  })
  it('enforces legacy Omni stream and single non-text modality without silently dropping inputs', () => {
    const legacy = { ...binding, upstreamModel: 'qwen3-omni-flash' }
    expect(() => compileBailianChatBody(body, request('audio'), legacy, false)).toThrow(/stream_required/)
    const imageBody = { ...body, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } }] }] }
    expect(() => compileBailianChatBody(imageBody, request('audio'), legacy, true)).toThrow(/mixed_media/)
    expect(() => compileBailianChatBody(body, request('video', { durationSeconds: 151 }), legacy, true)).toThrow()
  })
  it('preserves ordinary text and refuses out-of-contract temperature', () => {
    const plain = { ...request('audio'), nativeMedia: [] }
    expect(compileBailianChatBody(body, plain, { ...binding, upstreamModel: 'qwen3.8-max' }, false)).toEqual(body)
    expect(() => compileBailianChatBody({ ...body, temperature: 2 }, plain, binding, true)).toThrow(/temperature/)
  })
})
