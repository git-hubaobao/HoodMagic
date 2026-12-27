import { BAILIAN_SYSTEM_VOICES } from './BailianSystemVoices'
import { describe, expect, it } from 'vitest'
import { bailianResponse, execution, fakeClient } from './AudioProtocolTestFixtures'
import { BailianSpeechSynthesizerAdapter } from './BailianSpeechSynthesizerAdapter'

describe('Bailian SpeechSynthesizer preset voice contract', () => {
  it.each(['Cherry', '__none__'])('rejects %s for Qwen 3.1 Flash before POST', async voiceId => {
    const fixture = fakeClient(bailianResponse)
    const request = execution('bailian.speech-synthesizer', 'qwen-audio-3.1-tts-flash', 'bailian_speech_v1', {
      prompt: '今天阳光很好。', creation: { intent: 'speech' },
      parameterState: { schemaId: 'bailian_speech_v1', values: { voiceId, format: 'mp3' } },
    })
    const adapter = new BailianSpeechSynthesizerAdapter({ httpClient: fixture.httpClient, downloadClient: fixture.httpClient })
    await expect(adapter.execute(request)).rejects.toThrow(/voice/i)
    expect(fixture.requests).toHaveLength(0)
  })

  it.each(['qwen-audio-3.0-tts-plus', 'qwen-audio-3.1-tts-flash', 'qwen-audio-3.0-tts-flash'] as const)(
    'accepts exact model %s and maps text/voice',
    async (model) => {
      const voiceId = BAILIAN_SYSTEM_VOICES[model]![0]!.value
      const fixture = fakeClient(bailianResponse)
      const request = execution('bailian.speech-synthesizer', model, 'bailian_speech_v1', {
        prompt: 'Please read this.',
        creation: { intent: 'speech' },
        parameterState: { schemaId: 'bailian_speech_v1', values: { voiceId, format: 'wav' } },
      })
      const result = await new BailianSpeechSynthesizerAdapter({
        httpClient: fixture.httpClient,
        downloadClient: fixture.httpClient,
      }).execute(request)
      expect(JSON.parse(fixture.requests[0]?.body as string)).toEqual({
        model,
        input: { text: 'Please read this.', voice: voiceId, format: 'wav' },
      })
      expect(result).toMatchObject({ mode: 'remote_audio', format: 'wav', artifactMetadata: { voice: voiceId } })
    },
  )

  it('does not substitute a default voice or leak a speech instruction', async () => {
    const fixture = fakeClient(bailianResponse)
    const adapter = new BailianSpeechSynthesizerAdapter({ httpClient: fixture.httpClient })
    const request = execution('bailian.speech-synthesizer', 'qwen-audio-3.0-tts-plus', 'bailian_speech_v1', {
      prompt: 'Read',
      creation: { intent: 'speech' },
    })
    await expect(adapter.execute(request)).rejects.toThrow(/voice/)
    await expect(
      adapter.execute({
        ...request,
        input: {
          ...request.input,
          creation: { intent: 'speech', speechInstruction: 'Do something else' },
        },
      }),
    ).rejects.toThrow(/instruction/)
    expect(fixture.requests).toHaveLength(0)
  })
})

it('accepts the saved default DashScope endpoint and rejects a voice from another exact model before POST', async () => {
  const fixture = fakeClient(bailianResponse)
  const request = execution('bailian.speech-synthesizer', 'qwen-audio-3.0-tts-plus', 'bailian_speech_v1', {
    prompt: 'Read', creation: { intent: 'speech' },
    parameterState: { schemaId: 'bailian_speech_v1', values: { voiceId: 'longanlingxin', format: 'mp3' } },
  })
  const adapter = new BailianSpeechSynthesizerAdapter({ httpClient: fixture.httpClient, downloadClient: fixture.httpClient })
  await adapter.execute({ ...request, binding: { ...request.binding, endpointConfig: { baseUrl: 'https://dashscope.aliyuncs.com/api/v1' } } })
  expect(fixture.requests[0]?.url.toString()).toBe('https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer')
  const count = fixture.requests.length
  await expect(adapter.execute({ ...request, input: { ...request.input, parameterState: {
    schemaId: 'bailian_speech_v1', values: { voiceId: 'longanhuan_v3.6', format: 'mp3' },
  } } })).rejects.toThrow('voice')
  expect(fixture.requests).toHaveLength(count)
})
