import { describe, expect, it, vi } from 'vitest'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { chatAudioFixtureBinding, CHAT_AUDIO_FIXTURE_MP3 } from '../../../workbench/chatAudio/ChatAudioTestFixture'
import { audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'
import { execution } from './AudioProtocolTestFixtures'
import { MiniMaxMusicAdapter } from './MiniMaxMusicAdapter'
import { MiniMaxSpeechAdapter } from './MiniMaxSpeechAdapter'

const response = (payload: unknown) => ({ status: 200, elapsedMs: 1, headers: {}, body: Buffer.from(JSON.stringify(payload)) })
const speechRequest = () => {
  const binding = chatAudioFixtureBinding()
  return { binding, model: audioAdapterModelFromRuntimeBinding(binding), requestId: 'accepted-audio-run', workflowId: 'independent-partition', signal: new AbortController().signal, input: { prompt: 'Hello', parameterState: { schemaId: 'minimax_speech_v1', values: {} }, references: [] } }
}

describe('provider-confirmed audio usage precedes decoding and materialization', () => {
  it.each([0, 17])('preserves reported speech characters %s and rejects unsupported counters', async (characters) => {
    const request = vi.fn<ProviderHttpClient['request']>(async () => response({ base_resp: { status_code: 0 }, data: { status: 2, audio: CHAT_AUDIO_FIXTURE_MP3.toString('hex') }, extra_info: { usage_characters: characters, audio_length: 26, total_tokens: 999, cost: 100 } }))
    const recordUsage = vi.fn(async () => {})
    await new MiniMaxSpeechAdapter({ request }).execute({ ...speechRequest(), recordUsage })
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith([
      { name: 'characters', value: characters, completeness: 'complete', evidence: { kind: 'reported', sourcePath: 'extra_info.usage_characters', receiptRevision: 'accepted-audio-run' } },
      { name: 'audio_duration_ms', value: 26, completeness: 'complete', evidence: { kind: 'reported', sourcePath: 'extra_info.audio_length', receiptRevision: 'accepted-audio-run' } },
    ])
  })
  it('awaits durable usage before returning a successful response', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const request = vi.fn<ProviderHttpClient['request']>(async () => response({ base_resp: { status_code: 0 }, data: { status: 2, audio: CHAT_AUDIO_FIXTURE_MP3.toString('hex') }, extra_info: { usage_characters: 17 } }))
    const recordUsage = vi.fn(() => gate)
    let finished = false
    const pending = new MiniMaxSpeechAdapter({ request }).execute({ ...speechRequest(), recordUsage }).then(() => { finished = true })
    await vi.waitFor(() => expect(recordUsage).toHaveBeenCalledOnce())
    expect(finished).toBe(false)
    release(); await pending
    expect(finished).toBe(true)
  })
  it('does not invent native units or Tokens for missing or invalid provider usage', async () => {
    const request = vi.fn<ProviderHttpClient['request']>(async () => response({ base_resp: { status_code: 0 }, data: { status: 2, audio: CHAT_AUDIO_FIXTURE_MP3.toString('hex') }, extra_info: { usage_characters: -1, audio_length: '26', total_tokens: 999 } }))
    const recordUsage = vi.fn(async () => {})
    await new MiniMaxSpeechAdapter({ request }).execute({ ...speechRequest(), recordUsage })
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith([])
  })
  it.each([true, false])('records music duration using its own protocol even when audio is valid=%s', async (valid) => {
    const httpClient = { request: vi.fn<ProviderHttpClient['request']>(async () => response({ base_resp: { status_code: 0 }, data: { status: 2, audio: valid ? CHAT_AUDIO_FIXTURE_MP3.toString('hex') : 'invalid' }, extra_info: { music_duration: 25364, usage_characters: 999 } })) }
    const recordUsage = vi.fn(async () => {})
    const operation = new MiniMaxMusicAdapter({ httpClient }).execute({ ...execution('minimax.music', 'music-3.0', 'minimax_music_v1', { prompt: 'Instrumental music', creation: { intent: 'music', instrumental: true, musicInputMode: 'description' } }), recordUsage })
    if (valid) await expect(operation).resolves.toMatchObject({ mode: 'immediate' })
    else await expect(operation).rejects.toMatchObject({ code: 'PROVIDER_PROTOCOL_ERROR' })
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith([{ name: 'audio_duration_ms', value: null, completeness: 'unknown', evidence: { kind: 'unavailable', reason: 'music_duration_unit_not_verified' } }])
  })
})
