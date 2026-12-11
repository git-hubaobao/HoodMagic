import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { SqliteGenerationRepository } from '../sqlite/SqliteGenerationRepository'
import { CanonicalUsageReceiptJournal } from '../../../usage/CanonicalUsageReceiptJournal'
import { VoiceResourceService } from './VoiceResourceService'

const binding: MainOnlyResolvedProviderRuntimeBinding = {
  modelConfigId: 'clone-model',
  providerConnectionId: 'clone-connection',
  providerProfileId: 'clone-profile',
  adapterId: 'minimax.speech',
  contractVersion: 1,
  mediaKind: 'audio',
  upstreamModel: 'speech-2.8-hd',
  endpointSchemaId: 'endpoint.minimax-h3.v1',
  endpointConfig: { baseUrl: 'https://api.minimax.cn/v1' },
  credentials: { apiKey: 'fixture-key' },
  capabilitySchemaId: 'capability.minimax.speech.v1',
  capabilityValues: {},
}
const wav = (seconds: number): Buffer => {
  const dataLength = 16000 * 2 * seconds
  const buffer = Buffer.alloc(44 + dataLength)
  buffer.write('RIFF')
  buffer.writeUInt32LE(buffer.length - 8, 4)
  buffer.write('WAVEfmt ', 8)
  buffer.writeUInt32LE(16, 16)
  buffer.writeUInt16LE(1, 20)
  buffer.writeUInt16LE(1, 22)
  buffer.writeUInt32LE(16000, 24)
  buffer.writeUInt32LE(32000, 28)
  buffer.writeUInt16LE(2, 32)
  buffer.writeUInt16LE(16, 34)
  buffer.write('data', 36)
  buffer.writeUInt32LE(dataLength, 40)
  return buffer
}
const temporary = async () => {
  const root = join(process.cwd(), '..', '..', 'tmp')
  await mkdir(root, { recursive: true })
  return mkdtemp(join(root, 'voice-clone-'))
}
const response = (body: unknown) => ({
  status: 200,
  elapsedMs: 1,
  headers: { 'content-type': 'application/json' },
  body: new TextEncoder().encode(JSON.stringify(body)),
})

describe('MiniMax voice clone resource lifecycle', () => {
  it.each([false, true])('validates source metadata, creates once and restores voice identity (relay=%s)', async (relay) => {
    const prefix = relay ? '/proxy/v1/tts' : '/v1'
    const dataDirectory = await temporary()
    const path = join(dataDirectory, 'source.wav')
    const audio = wav(12)
    await writeFile(path, audio)
    const calls: string[] = []
    const request = vi.fn<ProviderHttpClient['request']>(async (input) => {
      calls.push(input.url.pathname)
      expect(input.headers?.Authorization).toBe('Bearer fixture-key')
      if (input.url.pathname === `${prefix}/files/upload`) {
        expect(input.headers?.['Content-Type']).toMatch(/^multipart\/form-data; boundary=hoodmagic-voice-/u)
        const body = Buffer.from(input.body as Uint8Array)
        expect(body.toString()).toContain('name="purpose"\r\n\r\nvoice_clone')
        expect(body.includes(audio)).toBe(true)
        expect(body.toString()).not.toContain(path)
        return response({ ...(!relay ? {base_resp: { status_code: 0 }} : {}), file: { file_id: 12345 } })
      }
      expect(JSON.parse(String(input.body))).toEqual({ file_id: 12345, voice_id: 'CustomVoice123' })
      return response(relay ? { demo_audio: '' } : { base_resp: { status_code: 0 }, input_sensitive: false })
    })
    const options = { dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => relay ? {...binding, endpointSchemaId:'endpoint.openai-compatible.v1', endpointConfig:{baseUrl:'https://relay.example/proxy/v1'}} : binding }
    const service = new VoiceResourceService(options)
    const resources = await service.clone('clone-model', 'CustomVoice123', '我的音色', path)
    expect(calls).toEqual([`${prefix}/files/upload`, `${prefix}/voice_clone`])
    expect(resources.find((voice) => voice.voiceId === 'CustomVoice123')).toMatchObject({
      state: 'ready',
      enabled: true,
      kind: 'cloned',
      providerConnectionId: 'clone-connection',
    })
    expect(
      (await new VoiceResourceService(options).list('clone-model')).find((voice) => voice.voiceId === 'CustomVoice123')
        ?.state,
    ).toBe('ready')
    await expect(service.clone('clone-model', 'CustomVoice123', 'Repeat', path)).rejects.toThrow('already exists')
    expect(request).toHaveBeenCalledTimes(2)
    const store = new SqliteGenerationRepository(join(dataDirectory, 'usage.sqlite'))
    try {
      const journal = new CanonicalUsageReceiptJournal(dataDirectory, store)
      await journal.reconcile(); await journal.reconcile()
      const page = await store.canonicalUsage({ type: 'query', input: { timezone: 'UTC' } })
      expect(page.items).toHaveLength(1)
      expect(page.items[0]).toMatchObject({ operation: 'voice_clone', connectionId: 'clone-connection', owner: null })
      expect(page.summary).toMatchObject({ totalAttempts: 1, unavailableAttempts: 1, confirmedTokens: 0 })
      expect(JSON.stringify(page)).not.toMatch(/fixture-key|source.wav|api.minimax|file_id/)
    } finally { await store.close() }
  })

  it('preserves ambiguous acceptance without recreating and rejects short media before uploading', async () => {
    const dataDirectory = await temporary()
    const short = join(dataDirectory, 'short.wav')
    const valid = join(dataDirectory, 'valid.wav')
    await writeFile(short, wav(1))
    await writeFile(valid, wav(12))
    const request = vi.fn<ProviderHttpClient['request']>(async (input) => {
      if (input.url.pathname === '/v1/files/upload')
        return response({ base_resp: { status_code: 0 }, file: { file_id: 6789 } })
      throw new Error('connection terminated after submission')
    })
    const options = { dataDirectory, httpClient: { request }, resolveRuntimeBinding: async () => binding }
    const service = new VoiceResourceService(options)
    await expect(service.clone('clone-model', 'ShortVoice1', 'Too short', short)).rejects.toThrow('10 seconds')
    expect(request).not.toHaveBeenCalled()
    await expect(service.clone('clone-model', 'UnknownVoice1', 'Unknown', valid)).rejects.toThrow('Synchronize')
    const restored = await new VoiceResourceService(options).list('clone-model')
    expect(restored.find((voice) => voice.voiceId === 'UnknownVoice1')).toMatchObject({
      state: 'submission_unknown',
      enabled: false,
    })
    await expect(service.clone('clone-model', 'UnknownVoice1', 'Repeat', valid)).rejects.toThrow('already exists')
    expect(request).toHaveBeenCalledTimes(2)
    const store = new SqliteGenerationRepository(join(dataDirectory, 'usage.sqlite'))
    try {
      const journal = new CanonicalUsageReceiptJournal(dataDirectory, store)
      await journal.reconcile(); await journal.reconcile()
      const page = await store.canonicalUsage({ type: 'query', input: { timezone: 'UTC' } })
      expect(page.items).toHaveLength(1)
      expect(page.items[0]).toMatchObject({ operation: 'voice_clone', connectionId: 'clone-connection', owner: null })
      expect(page.summary).toMatchObject({ totalAttempts: 1, unavailableAttempts: 1, confirmedTokens: 0 })
      expect(JSON.stringify(page)).not.toMatch(/fixture-key|source.wav|api.minimax|file_id/)
    } finally { await store.close() }
  })
})
