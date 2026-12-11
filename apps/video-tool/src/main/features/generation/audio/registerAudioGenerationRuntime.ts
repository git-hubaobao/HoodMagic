import { AsyncSpeechProtocol } from './AsyncSpeechProtocol'
import { assertVoiceResourceScope } from './VoiceResourceCatalog'
import { KlingAudioAdapter } from './KlingAudioAdapter'
import { GoogleAudioAdapter } from './GoogleAudioAdapter'
import { BailianHostedMiniMaxSpeechAdapter } from './BailianHostedMiniMaxSpeechAdapter'
import type { SafeStorageLike } from '../../../credentials/credentialStore'
import type { GenerationExecutor, GenerationRun } from '@hoodmagic/generation-core'
import { randomUUID } from 'node:crypto'
import type { ProviderHttpClient, ProviderStreamingHttpClient } from '@hoodmagic/video-core'
import type { AudioArtifactStore } from './AudioArtifactStore'
import { AudioGenerationExecutor } from './AudioGenerationExecutor'
import { AudioGenerationInvocationCompiler } from './AudioGenerationInvocation'
import type { ProviderAudioReferenceResolver } from './AudioProviderAdapter'
import {
  AudioProviderAdapterRegistry,
  type AudioRuntimeBindingResolver,
  audioAdapterModelFromRuntimeBinding,
  VOLCENGINE_SEED_AUDIO_ADAPTER_ID,
  VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION,
} from './AudioProviderAdapter'
import { DoubaoSeedAudioAdapter } from './AudioProviderGateway'
import { MiniMaxSpeechAdapter } from './MiniMaxSpeechAdapter'
import { BailianSpeechSynthesizerAdapter } from './BailianSpeechSynthesizerAdapter'
import { BailianQwenAudioAdapter } from './BailianQwenAudioAdapter'
import { BailianFunMusicAdapter } from './BailianFunMusicAdapter'
import { MiniMaxMusicAdapter } from './MiniMaxMusicAdapter'
import type { MiniMaxCoverSession } from './MiniMaxCoverSession'
import { VolcengineTtsAdapter } from './VolcengineTtsAdapter'
import type { AudioProviderAdapter, AudioProviderExecutionInput } from './AudioProviderAdapter'

const volcengineTtsRuntimeAdapter = (client: ProviderHttpClient): AudioProviderAdapter => ({
  adapterId: 'volcengine.seed-tts',
  contractVersion: 1,
  poll: (request, token) => new AsyncSpeechProtocol(client).poll(request, token),
  execute: async (request: AudioProviderExecutionInput) => {
    const creation = request.input.creation as { intent?: unknown; speechInstruction?: unknown } | undefined
    const parameters = request.input.parameterState as { values?: Record<string, unknown> } | undefined
    const references = request.input.references
    if (
      creation?.intent !== 'speech' ||
      creation.speechInstruction !== undefined ||
      !Array.isArray(references) ||
      references.length ||
      parameters?.values?.format !== 'mp3' ||
      typeof parameters?.values?.voiceId !== 'string' ||
      typeof request.input.prompt !== 'string'
    )
      throw new TypeError('Volcengine TTS creation input is invalid.')
    assertVoiceResourceScope(request.binding, parameters?.values?.voiceId)
    if (parameters?.values?.delivery === 'async') return new AsyncSpeechProtocol(client).execute(request)
    if (typeof (client as ProviderStreamingHttpClient).stream !== 'function')
      throw new TypeError('Volcengine TTS requires a Main streaming HTTP client.')
    const providerRequestId = randomUUID()
    return new VolcengineTtsAdapter({ httpClient: client as ProviderStreamingHttpClient }).execute({
      model: {
        id: request.model.id,
        providerConnectionId: request.model.providerConnectionId,
        upstreamModel: 'seed-tts-2.0',
      },
      binding: request.binding,
      requestId: providerRequestId,
      input: {
        text: request.input.prompt,
        voiceId: parameters.values.voiceId as string,
        format: 'mp3',
        sampleRate: 24000,
      },
      signal: request.signal,
    })
  },
})

export type AudioGenerationRuntimeRegistrationHost = Readonly<{
  registerExecutor(executor: GenerationExecutor<unknown>): void
  registerPreRecoveryHook(hook: () => Promise<void>): void
  registerRunUpdatedListener?(listener: (run: GenerationRun) => void): () => void
  queries?: Readonly<{ getRun(runId: string): Promise<GenerationRun | undefined> }>
}>
export type AudioGenerationRuntimeRegistrationDependencies = Readonly<{
  host: AudioGenerationRuntimeRegistrationHost
  httpClient: ProviderHttpClient
  /** Main no-redirect result downloader; never forwards provider credentials. */
  downloadHttpClient?: ProviderHttpClient
  receiptCipher?: SafeStorageLike
  assertRunAvailable?: (run: GenerationRun) => Promise<void>
  artifactStore: AudioArtifactStore
  /**
   * Main-only V5 resolver. Missing composition wiring fails closed; the
   * runtime never falls back to the public catalog or provider credential API.
   */
  resolveRuntimeBinding?: AudioRuntimeBindingResolver
  resolveReferences?: ProviderAudioReferenceResolver
  doubaoEndpoint?: string
  timeoutMs?: number
  maxResponseBytes?: number
  coverSessions?: MiniMaxCoverSession
}>

const unavailableV5BindingResolver: AudioRuntimeBindingResolver = async () => {
  throw Object.assign(new Error('Audio generation requires a V5 Main-only runtime binding resolver.'), {
    code: 'model_runtime_unavailable',
  })
}

export const registerAudioGenerationRuntime = (
  dependencies: AudioGenerationRuntimeRegistrationDependencies,
): AudioGenerationExecutor => {
  const activeAdapter = Object.freeze({
    adapterId: 'volcengine.seed-audio' as const,
    contractVersion: 1 as const,
  })
  if (
    activeAdapter.adapterId !== VOLCENGINE_SEED_AUDIO_ADAPTER_ID ||
    activeAdapter.contractVersion !== VOLCENGINE_SEED_AUDIO_CONTRACT_VERSION
  ) {
    throw new TypeError('Audio runtime registration is not the active V5 Seed Audio contract.')
  }
  const adapters = new AudioProviderAdapterRegistry([
    new KlingAudioAdapter('kling.text-to-audio', dependencies),
    new KlingAudioAdapter('kling.video-to-audio', dependencies),
    new GoogleAudioAdapter('google.tts', dependencies),
    new GoogleAudioAdapter('google.lyria', dependencies),
    new MiniMaxSpeechAdapter(dependencies.httpClient),
    new BailianHostedMiniMaxSpeechAdapter(dependencies.httpClient),
    new DoubaoSeedAudioAdapter({
      httpClient: dependencies.httpClient,
      ...(dependencies.resolveReferences === undefined ? {} : { resolveReferences: dependencies.resolveReferences }),
      ...(dependencies.doubaoEndpoint === undefined ? {} : { fixtureEndpoint: dependencies.doubaoEndpoint }),
      ...(dependencies.timeoutMs === undefined ? {} : { timeoutMs: dependencies.timeoutMs }),
      ...(dependencies.maxResponseBytes === undefined ? {} : { maxResponseBytes: dependencies.maxResponseBytes }),
    }),
    volcengineTtsRuntimeAdapter(dependencies.httpClient),
    new BailianSpeechSynthesizerAdapter({
      httpClient: dependencies.httpClient,
      ...(dependencies.downloadHttpClient ? { downloadClient: dependencies.downloadHttpClient } : {}),
    }),
    new BailianQwenAudioAdapter({
      httpClient: dependencies.httpClient,
      ...(dependencies.downloadHttpClient ? { downloadClient: dependencies.downloadHttpClient } : {}),
      ...(dependencies.resolveReferences ? { resolveReferences: dependencies.resolveReferences } : {}),
    }),
    new BailianFunMusicAdapter({
      httpClient: dependencies.httpClient,
      ...(dependencies.downloadHttpClient ? { downloadClient: dependencies.downloadHttpClient } : {}),
    }),
    new MiniMaxMusicAdapter({
      httpClient: dependencies.httpClient,
      ...(dependencies.resolveReferences ? { resolveReferences: dependencies.resolveReferences } : {}),
      ...(dependencies.coverSessions ? { coverSessions: dependencies.coverSessions } : {}),
    }),
  ])
  const resolveRuntimeBinding = dependencies.resolveRuntimeBinding ?? unavailableV5BindingResolver
  const executor = new AudioGenerationExecutor({
    adapters,
    invocationCompiler: new AudioGenerationInvocationCompiler({
      resolveRuntimeBinding: async (modelConfigId) => {
        const binding = await resolveRuntimeBinding(modelConfigId)
        adapters.registerCatalogModel(audioAdapterModelFromRuntimeBinding(binding))
        return binding
      },
    }),
    artifactStore: dependencies.artifactStore,
    downloadHttpClient: dependencies.downloadHttpClient ?? dependencies.httpClient,
    ...(dependencies.receiptCipher ? { receiptCipher: dependencies.receiptCipher } : {}),
    ...(dependencies.assertRunAvailable ? { assertRunAvailable: dependencies.assertRunAvailable } : {}),
  })
  dependencies.host.registerExecutor(executor)
  dependencies.host.registerRunUpdatedListener?.((run) => executor.releaseCompletedReceipt(run))
  dependencies.host.registerPreRecoveryHook(async () => {
    executor.pruneReceipts()
    if (dependencies.host.queries)
      await executor.pruneOrphanReceipts(async (runId) => Boolean(await dependencies.host.queries!.getRun(runId)))
    await dependencies.artifactStore.reconcile()
  })
  return executor
}
