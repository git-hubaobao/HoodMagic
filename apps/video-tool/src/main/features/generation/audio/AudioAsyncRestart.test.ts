import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { createAcceptedGenerationRun } from '@hoodmagic/generation-core'
import { ProviderTransportError } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Service'
import { publishScopedVoiceResources } from './VoiceResourceCatalog'
import { AudioArtifactStore } from './AudioArtifactStore'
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

describe('durable accepted audio tasks', () => {
  const context = () => ({ cancellation: { aborted: false, signal: new AbortController().signal, throwIfAborted() {} }, ids: { nextId: () => 'artifact-1' }, clock: { now: () => new Date().toISOString() } })
  it('persists acceptance and restarts with polling only, then retains the result without another POST', async () => {
    const root = await temporaryDirectory('audio-async-restart-')
    const execute = vi.fn(async () => ({ mode: 'polling' as const, pollToken: 'task-original' }))
    const poll = vi.fn(async () => ({ mode: 'immediate' as const, audio: new Uint8Array([1,2]), contentType: 'audio/mpeg', format: 'mp3' as const, subtitleAvailable: false }))
    const adapters = new AudioProviderAdapterRegistry([{ adapterId: VOLCENGINE_SEED_AUDIO_ADAPTER_ID, contractVersion: 1, execute, poll }], [model()])
    const make = () => new AudioGenerationExecutor({ adapters, invocationCompiler: new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => binding() }), artifactStore: new AudioArtifactStore(root) })
    const c = context(); const first = make()
    expect(await first.submit(await first.prepare({ ...c, run: run() }), { ...c, run: run() })).toMatchObject({ disposition: 'provider_accepted', providerTaskId: 'task-original' })
    expect(await make().reconcile(run(), c)).toEqual({ status: 'provider_succeeded' })
    expect(await make().reconcile(run(), c)).toEqual({ status: 'provider_succeeded' })
    expect(execute).toHaveBeenCalledTimes(1); expect(poll).toHaveBeenCalledTimes(1)
    expect(poll).toHaveBeenCalledWith(expect.any(Object), 'task-original')
  })
  it.each([{credentials:{apiKey:'changed'}},{endpointConfig:{baseUrl:'https://changed.example'}}])('blocks task polling when original key/root changes', async change => {
    const root = await temporaryDirectory('audio-async-scope-'); let current = binding()
    const execute = vi.fn(async () => ({ mode:'polling' as const, pollToken:'stable-task' })); const poll = vi.fn()
    const make = () => new AudioGenerationExecutor({ adapters: new AudioProviderAdapterRegistry([{adapterId:VOLCENGINE_SEED_AUDIO_ADAPTER_ID,contractVersion:1,execute,poll}], [model()]), invocationCompiler:new AudioGenerationInvocationCompiler({resolveRuntimeBinding:async()=>current}), artifactStore:new AudioArtifactStore(root)})
    const c=context(); const first=make()
    await first.submit(await first.prepare({...c,run:run()}),{...c,run:run()})
    current=binding(change)
    expect(await make().reconcile(run(),c)).toMatchObject({status:'failed',error:{code:'audio_task_scope_changed'}})
    expect(poll).not.toHaveBeenCalled(); expect(execute).toHaveBeenCalledTimes(1)
  })
  it('continues only task polling after a frozen voice is locally disabled, while new submissions remain blocked',async()=>{
    const root=await temporaryDirectory('audio-disabled-task-');const current=binding()
    const frozen={...parameterState,values:{...parameterState.values,speaker:'S_FrozenVoice1'}}
    const original=run(); const captured={...original,inputSnapshot:{...original.inputSnapshot as Record<string,unknown>,parameterState:frozen},configurationSnapshot:{...original.configurationSnapshot as Record<string,unknown>,parameterState:frozen}}
    publishScopedVoiceResources(current,[{providerConnectionId:current.providerConnectionId,voiceId:'S_FrozenVoice1',label:'Frozen',kind:'cloned',state:'ready',enabled:true}])
    const execute=vi.fn(async()=>({mode:'polling' as const,pollToken:'stable-task'}));const poll=vi.fn(async()=>({mode:'polling' as const,pollToken:'stable-task'}))
    const make=()=>new AudioGenerationExecutor({adapters:new AudioProviderAdapterRegistry([{adapterId:VOLCENGINE_SEED_AUDIO_ADAPTER_ID,contractVersion:1,execute,poll}],[model()]),invocationCompiler:new AudioGenerationInvocationCompiler({resolveRuntimeBinding:async()=>current}),artifactStore:new AudioArtifactStore(root)})
    const c=context();const first=make()
    await first.submit(await first.prepare({...c,run:captured}),{...c,run:captured})
    publishScopedVoiceResources(current,[{providerConnectionId:current.providerConnectionId,voiceId:'S_FrozenVoice1',label:'Frozen',kind:'cloned',state:'ready',enabled:false}])
    await expect(make().prepare({...c,run:captured})).rejects.toThrow()
    expect(await make().reconcile(captured,c)).toEqual({status:'running'})
    expect(execute).toHaveBeenCalledTimes(1);expect(poll).toHaveBeenCalledTimes(1)
  })
  it('never resubmits a lost acceptance and does not claim remote cancellation', async () => {
    const root=await temporaryDirectory('audio-unknown-restart-')
    const execute=vi.fn(async()=>{throw new ProviderTransportError({code:'PROVIDER_UNAVAILABLE',messageKey:'lost_response',retryable:false,correlationId:'run-1'})})
    const poll=vi.fn(); const make=()=>new AudioGenerationExecutor({adapters:new AudioProviderAdapterRegistry([{adapterId:VOLCENGINE_SEED_AUDIO_ADAPTER_ID,contractVersion:1,execute,poll}], [model()]),invocationCompiler:new AudioGenerationInvocationCompiler({resolveRuntimeBinding:async()=>binding()}),artifactStore:new AudioArtifactStore(root)})
    const c=context(); const first=make()
    expect(await first.submit(await first.prepare({...c,run:run()}),{...c,run:run()})).toEqual({disposition:'submission_unknown'})
    expect(await make().reconcile(run(),c)).toEqual({status:'unknown'})
    expect(execute).toHaveBeenCalledTimes(1);expect(poll).not.toHaveBeenCalled()
    expect(await make().cancel({...run(),status:'submission_unknown'},c)).toMatchObject({disposition:'unknown'})
  })
})
