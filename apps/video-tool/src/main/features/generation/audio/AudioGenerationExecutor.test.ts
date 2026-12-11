import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { ProviderTransportError } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { toSafeRunError } from '../GenerationRuntimeHostSupport'
import { AudioArtifactStore } from './AudioArtifactStore'
import { audioPreparationError } from './AudioGenerationError'
import { AudioGenerationExecutor } from './AudioGenerationExecutor'
import { AudioGenerationInvocationCompiler, audioCapabilityFingerprint } from './AudioGenerationInvocation'
import {
  type AudioAdapterModelConfig,
  AudioProviderAdapterRegistry,
  audioAdapterModelFromRuntimeBinding,
  VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
} from './AudioProviderAdapter'

const binding = (
  overrides: Partial<MainOnlyResolvedProviderRuntimeBinding> = {},
): MainOnlyResolvedProviderRuntimeBinding => ({
  modelConfigId: 'model-1',
  providerProfileId: 'profile-1',
  providerConnectionId: 'connection-1',
  adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
  contractVersion: 1,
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

const model = (): AudioAdapterModelConfig => audioAdapterModelFromRuntimeBinding(binding())
const identity = (configured = model()) => ({
  modelConfigId: configured.id,
  providerConnectionId: configured.providerConnectionId,
  adapterId: configured.adapterId,
  contractVersion: configured.contractVersion,
  upstreamModel: configured.upstreamModel,
})
const parameterState = {
  schemaId: 'volcengine_seed_audio_v1',
  values: {
    format: 'mp3',
    sampleRate: 44100,
    speechRate: 0,
    loudnessRate: 0,
    pitchRate: 0,
    enableSubtitle: false,
  },
}
const temporaryDirectory = async (prefix: string): Promise<string> => {
  const root = join(process.cwd(), '..', '..', 'tmp')
  await mkdir(root, { recursive: true })
  return mkdtemp(join(root, prefix))
}
const fingerprintFor = (configured = model()): string =>
  audioCapabilityFingerprint(identity(configured), configured.capabilities, parameterState.schemaId)

const run = (fingerprint = fingerprintFor()) =>
  createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: 'command-1',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      mediaKind: 'audio',
      inputSnapshot: {
        version: 2,
        prompt: 'Compose.',
        ...identity(),
        capabilityFingerprint: fingerprint,
        parameterState,
        references: [],
      },
      configurationSnapshot: {
        ...identity(),
        capabilityFingerprint: fingerprint,
        parameterSchemaId: parameterState.schemaId,
        parameterState,
        capabilities: model().capabilities,
      },
      submittedBy: 'user',
      expectedNodeRevision: 1,
    },
    1,
    { clock: { now: () => '2026-01-01T00:00:00.000Z' }, ids: { nextId: () => 'run-1' } },
  )

const referencedRun = (assetId = 'asset-1') => {
  const fingerprint = fingerprintFor()
  const reference = {
    sourceNodeId: 'image-1',
    sourcePortId: 'image',
    targetPortId: 'referenceImages',
    source: { kind: 'asset' as const, assetId: 'asset-1' },
    origin: 'uploaded_asset' as const,
    mediaKind: 'image' as const,
    contentIdentity: `sha256:${'a'.repeat(64)}`,
    contentHash: 'a'.repeat(64),
    role: 'uploaded_asset',
    order: 0,
    edgeId: 'edge-1',
  }
  return {
    run: createAcceptedGenerationRun(
      {
        type: 'start_generation',
        commandId: 'command-reference',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        mediaKind: 'audio',
        inputSnapshot: {
          version: 2,
          prompt: 'Compose from the reference.',
          ...identity(),
          capabilityFingerprint: fingerprint,
          parameterState,
          references: [
            {
              source: { kind: 'asset', assetId },
              origin: 'uploaded_asset',
              mediaKind: 'image',
              order: 0,
            },
          ],
        },
        configurationSnapshot: {
          ...identity(),
          capabilityFingerprint: fingerprint,
          parameterSchemaId: parameterState.schemaId,
          parameterState,
          capabilities: model().capabilities,
        },
        graphSnapshot: {
          workflowId: 'workflow-1',
          targetNodeId: 'node-1',
          outputMediaKind: 'audio',
          references: [reference],
        },
        submittedBy: 'user',
        expectedNodeRevision: 1,
      },
      1,
      { clock: { now: () => '2026-01-01T00:00:00.000Z' }, ids: { nextId: () => 'run-reference' } },
    ),
    reference,
  }
}

describe('AudioGenerationExecutor', () => {
  it('persists a generated result before materialization and reconciles it after restart without submitting', async () => {
    const root = await temporaryDirectory('audio-receipt-regression-')
    try {
      const execute = vi.fn(async () => ({
        mode: 'immediate' as const,
        audio: new Uint8Array([1, 2]),
        contentType: 'audio/mpeg',
        format: 'mp3' as const,
        subtitleAvailable: false,
      }))
      const adapters = new AudioProviderAdapterRegistry(
        [{ adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID, contractVersion: 1, execute }],
        [model()],
      )
      const make = () =>
        new AudioGenerationExecutor({
          adapters,
          invocationCompiler: new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => binding() }),
          artifactStore: new AudioArtifactStore(root),
        })
      // The durable receipt has a seven-day retention window measured against real time.
      const receivedAt = new Date().toISOString()
      const context = {
        cancellation: { aborted: false, signal: new AbortController().signal, throwIfAborted() {} },
        ids: { nextId: () => 'artifact-1' },
        clock: { now: () => receivedAt },
      }
      const executor = make()
      const prepared = await executor.prepare({ ...context, run: run() })
      const submitted = await executor.submit(prepared, { ...context, run: run() })
      expect(submitted).toMatchObject({ disposition: 'completed' })
      expect(submitted.artifacts).toBeUndefined()
      expect(await make().reconcile(run(), context)).toEqual({ status: 'provider_succeeded' })
      expect(execute).toHaveBeenCalledTimes(1)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
  it('hydrates compact command references from the matching immutable Main graph snapshot', async () => {
    const compiler = new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => binding() })
    const source = referencedRun()

    await expect(compiler.compile(source.run)).resolves.toMatchObject({
      references: [source.reference],
    })
    await expect(compiler.compile(referencedRun('other-asset').run)).rejects.toThrow(
      'do not match the immutable graph snapshot',
    )
  })

  it('keeps snapshots URL and credential free and rejects a fingerprint mismatch before provider execution', async () => {
    const root = await temporaryDirectory('hoodmagic-audio-executor-')
    try {
      let called = false
      const adapters = new AudioProviderAdapterRegistry([
        {
          adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
          contractVersion: 1,
          execute: async () => {
            called = true
            throw new Error('unreachable')
          },
        },
      ])
      const executor = new AudioGenerationExecutor({
        adapters,
        invocationCompiler: new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => binding() }),
        artifactStore: new AudioArtifactStore(root),
      })
      const context = {
        cancellation: { aborted: false, signal: new AbortController().signal, throwIfAborted: () => undefined },
        ids: { nextId: () => 'artifact-1' },
        clock: { now: () => '2026-01-01T00:00:00.000Z' },
      }
      const preparedRun = run('0'.repeat(64))
      expect(JSON.stringify(preparedRun)).not.toContain('test-secret')
      expect(JSON.stringify(preparedRun)).not.toContain('https://')
      await expect(executor.prepare({ ...context, run: preparedRun })).rejects.toMatchObject({
        code: 'audio_preparation_failed',
        cause: expect.objectContaining({ message: expect.stringContaining('fingerprint') }),
      })
      expect(called).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('rejects a retired snapshot before Main-only binding resolution or provider execution', async () => {
    const root = await temporaryDirectory('hoodmagic-audio-executor-')
    try {
      let resolved = false
      const executor = new AudioGenerationExecutor({
        adapters: new AudioProviderAdapterRegistry(),
        invocationCompiler: new AudioGenerationInvocationCompiler({
          resolveRuntimeBinding: async () => {
            resolved = true
            return binding()
          },
        }),
        artifactStore: new AudioArtifactStore(root),
      })
      const retired = createAcceptedGenerationRun(
        {
          type: 'start_generation',
          commandId: 'retired-command',
          workflowId: 'workflow-1',
          nodeId: 'node-1',
          mediaKind: 'audio',
          inputSnapshot: { text: 'Legacy.' },
          configurationSnapshot: { protocol: 'openai-speech' },
          submittedBy: 'user',
          expectedNodeRevision: 1,
        },
        1,
        { clock: { now: () => '2026-01-01T00:00:00.000Z' }, ids: { nextId: () => 'run-retired' } },
      )
      const context = {
        cancellation: { aborted: false, signal: new AbortController().signal, throwIfAborted: () => undefined },
        ids: { nextId: () => 'artifact-1' },
        clock: { now: () => '2026-01-01T00:00:00.000Z' },
      }
      await expect(executor.prepare({ ...context, run: retired })).rejects.toMatchObject({
        code: 'model_protocol_retired',
      })
      expect(resolved).toBe(false)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('Audio failure stages', () => {
  it.each([
    ['AUTH_INVALID', 'failed', 'audio_provider_auth_invalid', 'do-not-project-secret'],
    ['RATE_LIMITED', 'failed', 'audio_provider_rate_limited', 'do-not-project-secret'],
    ['INVALID_INPUT', 'failed', 'audio_provider_rejected', 'do-not-project-secret'],
    ['PROVIDER_PROTOCOL_ERROR', 'failed', 'audio_result_invalid', 'do-not-project-secret'],
    ['PROVIDER_TIMEOUT', 'submission_unknown', undefined, 'do-not-project-secret'],
    ['PROVIDER_UNAVAILABLE', 'submission_unknown', undefined, 'do-not-project-secret'],
    ['AUTH_INVALID', 'failed', 'audio_provider_auth_invalid', 'audio_provider_rejected'],
    ['RATE_LIMITED', 'failed', 'audio_provider_rate_limited', 'audio_provider_rejected'],
    ['INVALID_INPUT', 'failed', 'audio_provider_balance_insufficient', 'audio_provider_balance_insufficient'],
    ['INVALID_INPUT', 'failed', 'audio_parameters_invalid', 'audio_parameters_invalid'],
    ['PROVIDER_PROTOCOL_ERROR', 'failed', 'audio_provider_rejected', 'audio_provider_rejected'],
  ] as const)('preserves %s safely and never resubmits', async (code, disposition, expectedCode, messageKey) => {
    const root = await temporaryDirectory('audio-error-')
    try {
      const execute = vi.fn(async () => {
        throw new ProviderTransportError({
          code,
          messageKey,
          retryable: true,
          correlationId: 'fixture',
        })
      })
      const executor = new AudioGenerationExecutor({
        adapters: new AudioProviderAdapterRegistry(
          [{ adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID, contractVersion: 1, execute }],
          [model()],
        ),
        invocationCompiler: new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => binding() }),
        artifactStore: new AudioArtifactStore(root),
      })
      const context = {
        run: run(),
        cancellation: { aborted: false, signal: new AbortController().signal, throwIfAborted() {} },
        ids: { nextId: () => 'artifact-error' },
        clock: { now: () => '2026-09-21T00:00:00.000Z' },
      }
      const result = await executor.submit(await executor.prepare(context), context)
      expect(result.disposition).toBe(disposition)
      if (expectedCode) expect(result).toMatchObject({ error: { code: expectedCode, retryable: false } })
      expect(execute).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(result)).not.toContain('do-not-project-secret')
      expect(await new AudioArtifactStore(root).resolve('artifact-error')).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('distinguishes a successful response followed by local save failure', async () => {
    const root = await temporaryDirectory('audio-save-error-')
    try {
      const store = new AudioArtifactStore(root)
      vi.spyOn(store, 'createStagedSink').mockRejectedValue(new Error('private-local-path'))
      const execute = vi.fn(async () => ({
        mode: 'immediate' as const,
        audio: new Uint8Array([1]),
        contentType: 'audio/mpeg',
        format: 'mp3' as const,
        subtitleAvailable: false,
      }))
      const executor = new AudioGenerationExecutor({
        adapters: new AudioProviderAdapterRegistry(
          [{ adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID, contractVersion: 1, execute }],
          [model()],
        ),
        invocationCompiler: new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => binding() }),
        artifactStore: store,
      })
      const context = {
        run: run(),
        cancellation: { aborted: false, signal: new AbortController().signal, throwIfAborted() {} },
        ids: { nextId: () => 'artifact-error' },
        clock: { now: () => new Date().toISOString() },
      }
      const result = await executor.submit(await executor.prepare(context), context)
      expect(result).toMatchObject({ disposition: 'completed' })
      await expect(executor.materialize(context.run, context)).rejects.toMatchObject({
        audioRunError: { code: 'audio_result_save_failed', retryable: false, recoveryAvailable: true },
      })
      expect(JSON.stringify(result)).not.toContain('private-local-path')
      expect(execute).toHaveBeenCalledTimes(1)
      expect(await new AudioArtifactStore(root).resolve('artifact-error')).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

it.each(['audio_configuration_invalid', 'audio_parameters_invalid', 'audio_preparation_failed'] as const)(
  'persists safe preparation code %s without leaking its cause',
  (code) => {
    const failure = toSafeRunError(audioPreparationError(code, new Error('secret-local-url')), 'prepare')
    expect(failure).toMatchObject({ code, retryable: false })
    expect(JSON.stringify(failure)).not.toContain('secret-local-url')
  },
)

it.each([
  [new TypeError('private input'), 'audio_parameters_invalid'],
  [new RangeError('private parameter'), 'audio_parameters_invalid'],
  [new Error('private local failure'), 'audio_preparation_failed'],
])('classifies local request construction failures without blaming a provider (%s)', async (failure, code) => {
  const root = await temporaryDirectory('audio-request-errors-')
  try {
    const executor = new AudioGenerationExecutor({
      adapters: new AudioProviderAdapterRegistry([{
        adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID, contractVersion: 1,
        execute: async () => { throw failure },
      }], [model()]),
      invocationCompiler: new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => binding() }),
      artifactStore: new AudioArtifactStore(root),
    })
    const context = {
      cancellation: {aborted: false, signal: new AbortController().signal, throwIfAborted() {}},
      ids: {nextId: () => 'unused'}, clock: {now: () => new Date().toISOString()}, run: run(),
    }
    const prepared = await executor.prepare(context)
    const result = await executor.submit(prepared, context)
    expect(result).toMatchObject({disposition: 'failed', error: {code, audioDiagnostic: {stage: 'request'}}})
    expect(JSON.stringify(result)).not.toContain('private')
  } finally { await rm(root, {recursive: true, force: true}) }
})
