import { describe, expect, it } from 'vitest'
import { bailianResponse, execution, fakeClient } from './AudioProtocolTestFixtures'
import { BailianQwenAudioAdapter } from './BailianQwenAudioAdapter'

const request = () =>
  execution('bailian.qwen-audio', 'qwen-audio-3.1-tts-next', 'bailian_qwen_audio_v1', {
    prompt: '@voice1 says hello',
    creation: { intent: 'speech' },
  })

describe('Bailian Qwen Audio native HTTP contract', () => {
  it('submits text_prompt and returns a private receipt without downloading', async () => {
    const fixture = fakeClient(bailianResponse)
    const result = await new BailianQwenAudioAdapter({
      httpClient: fixture.httpClient,
      downloadClient: fixture.httpClient,
    }).execute(request())
    expect(fixture.requests.map((r) => [r.method, r.url.pathname])).toEqual([
      ['POST', '/api/v1/services/audio/tts/SpeechSynthesizer'],
    ])
    expect(JSON.parse(fixture.requests[0]?.body as string)).toEqual({
      model: 'qwen-audio-3.1-tts-next',
      input: { text_prompt: '@voice1 says hello', format: 'mp3' },
    })
    expect(fixture.requests[0]?.headers?.Authorization).toBe('Bearer fixture-key')
    expect(result).toMatchObject({ mode: 'remote_audio', providerDurationMs: 1250 })
  })

  it('resolves ordered references and rejects image material', async () => {
    const fixture = fakeClient(bailianResponse)
    const input = { ...request(), input: { ...request().input, references: [{ id: 'ref1' }] } }
    const adapter = new BailianQwenAudioAdapter({
      httpClient: fixture.httpClient,
      downloadClient: fixture.httpClient,
      resolveReferences: async () => [
        {
          id: 'ref1',
          mediaKind: 'audio',
          format: 'wav',
          mimeType: 'audio/wav',
          sizeBytes: 123,
          durationMs: 1000,
          transport: { kind: 'base64', data: 'AA==' },
        },
      ],
    })
    await adapter.execute(input)
    expect(JSON.parse(fixture.requests[0]?.body as string).input.references).toEqual([
      { audio_data: 'data:audio/wav;base64,AA==' },
    ])
    expect(JSON.parse(fixture.requests[0]?.body as string).input.text_prompt)
      .toBe('@voice1 says hello\n@voice1')
    fixture.requests.splice(0)
    await adapter.execute({
      ...input,
      input: { ...input.input, mentionedAudioOrdinals: [1] },
    })
    expect(JSON.parse(fixture.requests[0]?.body as string).input.text_prompt).toBe('@voice1 says hello')
    const unsafe = new BailianQwenAudioAdapter({
      httpClient: fixture.httpClient,
      downloadClient: fixture.httpClient,
      resolveReferences: async () => [
        {
          id: 'ref1',
          mediaKind: 'image',
          mimeType: 'image/png',
          sizeBytes: 123,
          transport: { kind: 'url', url: 'https://example.com/image.png' },
        },
      ],
    })
    await expect(unsafe.execute(input)).rejects.toThrow(/audio references/)
  })

  it('rejects forged model and unsafe result URL without downloading', async () => {
    const fixture = fakeClient({
      ...bailianResponse,
      output: {
        finish_reason: 'stop',
        audio: { url: 'https://127.0.0.1/private.mp3' },
      },
    })
    await expect(
      new BailianQwenAudioAdapter({ httpClient: fixture.httpClient }).execute(request()),
    ).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL_ERROR' })
    expect(fixture.requests).toHaveLength(1)
    await expect(
      new BailianQwenAudioAdapter({ httpClient: fixture.httpClient }).execute({
        ...request(),
        model: { ...request().model, upstreamModel: 'music-3.0' },
      }),
    ).rejects.toThrow(/binding/)
  })
})
