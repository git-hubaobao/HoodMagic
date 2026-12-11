import { describe, expect, it } from 'vitest'

import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import {
  type AudioAdapterModelConfig,
  type AudioProviderAdapter,
  AudioProviderAdapterRegistry,
  type AudioProviderExecutionInput,
  audioAdapterModelFromRuntimeBinding,
  VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
  VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION,
} from './AudioProviderAdapter'

const binding = (
  overrides: Partial<MainOnlyResolvedProviderRuntimeBinding> = {},
): MainOnlyResolvedProviderRuntimeBinding => ({
  modelConfigId: 'seed-audio-model',
  providerProfileId: 'volcengine-profile',
  providerConnectionId: 'seed-audio-connection',
  adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
  contractVersion: VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION,
  mediaKind: 'audio',
  upstreamModel: 'seed-audio-1.0',
  endpointSchemaId: 'endpoint.volcengine-seed-audio.v1',
  endpointConfig: {},
  credentials: { apiKey: 'test-secret' },
  capabilitySchemaId: 'capability.volcengine.seed-audio.v1',
  capabilityValues: {
    operation: 'audio_generation',
    maxInputChars: 3_000,
    maxOutputDurationSeconds: 120,
    maxImageReferences: 1,
    maxAudioReferences: 3,
    allowsMixedReferences: false,
  },
  ...overrides,
})

const model = (overrides: Partial<AudioAdapterModelConfig> = {}): AudioAdapterModelConfig => ({
  ...audioAdapterModelFromRuntimeBinding(binding()),
  ...overrides,
})

const adapter = (overrides: Partial<AudioProviderAdapter> = {}): AudioProviderAdapter => ({
  adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
  contractVersion: VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION,
  execute: async () => ({
    mode: 'immediate',
    audio: new Uint8Array([1, 2, 3]),
    contentType: 'audio/mpeg',
    format: 'mp3',
    subtitleAvailable: false,
  }),
  ...overrides,
})

const execution = (modelConfig = model()): AudioProviderExecutionInput => ({
  model: modelConfig,
  binding: binding({
    modelConfigId: modelConfig.id,
    providerConnectionId: modelConfig.providerConnectionId,
  }),
  requestId: 'run-123',
  workflowId: 'workflow-123',
  input: {},
  signal: new AbortController().signal,
})

describe('AudioProviderAdapterRegistry', () => {
  it('rejects retired Mureka bindings while preserving official music limits', () => {
    const musicBinding = (adapterId: string, upstreamModel: string, maxOutputDurationSeconds: number) => binding({
      adapterId, upstreamModel, capabilitySchemaId: 'capability.' + adapterId + '.v1',
      capabilityValues: { operation: 'audio_generation', maxInputChars: 1024, maxOutputDurationSeconds,
        maxImageReferences: 0, maxAudioReferences: 0, allowsMixedReferences: false },
    })
    for (const id of ['mureka-8', 'mureka-9']) {
      expect(() => audioAdapterModelFromRuntimeBinding(musicBinding('moyu.mureka', id, 1800))).toThrow('not the active')
      expect(() => audioAdapterModelFromRuntimeBinding(musicBinding('moyu.mureka', id, 1801))).toThrow('not the active')
    }
    expect(audioAdapterModelFromRuntimeBinding(musicBinding('minimax.music', 'music-3.0', 600)).capabilities.maxOutputDurationSeconds).toBe(600)
    expect(() => audioAdapterModelFromRuntimeBinding(musicBinding('minimax.music', 'music-3.0', 601))).toThrow('output duration')
    expect(() => audioAdapterModelFromRuntimeBinding(musicBinding('moyu.mureka', 'unknown-mureka', 1800))).toThrow('not the active')
  })

  it('dispatches only through the V5 Seed Audio adapter and connection identity', async () => {
    const execute = async () => ({
      mode: 'immediate' as const,
      audio: new Uint8Array([7]),
      contentType: 'audio/mpeg',
      format: 'mp3' as const,
      subtitleAvailable: false,
    })
    const registry = new AudioProviderAdapterRegistry([adapter({ execute })], [model()])

    await expect(registry.execute(execution())).resolves.toMatchObject({
      mode: 'immediate',
      contentType: 'audio/mpeg',
    })
    expect(registry.resolve(model()).execute).toBe(execute)
  })

  it('preserves future polling results without imposing a transport shape', async () => {
    const registry = new AudioProviderAdapterRegistry(
      [
        adapter({
          execute: async () => ({
            mode: 'polling',
            pollToken: 'provider-job-1',
            retryAfterMs: 1_000,
          }),
        }),
      ],
      [model()],
    )

    await expect(registry.execute(execution())).resolves.toEqual({
      mode: 'polling',
      pollToken: 'provider-job-1',
      retryAfterMs: 1_000,
    })
  })

  it('rejects non-V5 adapter contracts and conflicting prepared bindings', async () => {
    expect(
      () =>
        new AudioProviderAdapterRegistry([
          {
            ...adapter(),
            adapterId: 'not-volcengine.seed-audio' as never,
          },
        ]),
    ).toThrow('not an active Seed Audio contract')
    const registry = new AudioProviderAdapterRegistry([adapter()], [model()])
    await expect(
      registry.execute(
        execution(
          model({
            providerConnectionId: 'other-connection',
          }),
        ),
      ),
    ).rejects.toThrow('does not match its registered V5 binding')
  })

  it('requires a registered V5 model identity without model inference', () => {
    const registry = new AudioProviderAdapterRegistry([adapter()])

    expect(() => registry.resolve(model())).toThrow('selected audio catalog model identity is not registered')
    registry.registerCatalogModel(model())
    expect(() => registry.registerCatalogModel(model())).not.toThrow()
    expect(() => registry.resolve(model({ providerConnectionId: 'other-connection' }))).toThrow(
      'does not match its registered V5 binding',
    )
    expect(() => registry.registerCatalogModel(model({ providerConnectionId: 'other-connection' }))).toThrow(
      'conflicts with its registered V5 binding',
    )
  })

  it('derives the active model only from a validated Main-only V5 binding', () => {
    expect(audioAdapterModelFromRuntimeBinding(binding())).toMatchObject({
      adapterId: 'volcengine.seed-audio',
      contractVersion: 1,
      providerConnectionId: 'seed-audio-connection',
      capabilities: {
        operation: 'audio_generation',
        parameterSchemaId: 'volcengine_seed_audio_v1',
      },
    })
    expect(() =>
      audioAdapterModelFromRuntimeBinding(
        binding({
          adapterId: 'openai-speech' as never,
        }),
      ),
    ).toThrow('not the active Seed Audio contract')
  })
})
