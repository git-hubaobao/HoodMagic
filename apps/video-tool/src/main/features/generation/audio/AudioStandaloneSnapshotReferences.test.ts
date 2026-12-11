import { createAcceptedGenerationRun, type GenerationOwner, immutableJsonSnapshot } from '@hoodmagic/generation-core'
import { expect, it } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../../media/mediaConfigurationV5Contracts'
import { authoritativeChatAudioReferences, authoritativeStoryboardAudioReferences } from './AudioChatSnapshotReferences'
import { freezeAudioCreation } from './AudioCreationContent'
import { AudioGenerationInvocationCompiler, audioCapabilityFingerprint } from './AudioGenerationInvocation'
import { createAudioParameterSchemaRegistry } from './AudioParameterSchema'
import { audioAdapterModelFromRuntimeBinding } from './AudioProviderAdapter'

const hash = 'a'.repeat(64)
const reference = {
  source: { kind: 'workbench_content', contentId: hash + '.mp4' },
  origin: 'uploaded_asset',
  mediaKind: 'video',
  contentIdentity: 'sha256:' + hash,
  contentHash: hash,
  order: 0,
}
const owners: GenerationOwner[] = [
  { kind: 'chat', workspaceItemId: 'chat', messageId: 'cell' },
  { kind: 'storyboard', bookId: 'book', rowId: 'row', columnId: 'column', cellId: 'cell' },
]
function fixture(owner: GenerationOwner, speech = false) {
  const binding: MainOnlyResolvedProviderRuntimeBinding = {
    modelConfigId: 'model',
    providerProfileId: 'profile',
    providerConnectionId: 'connection',
    adapterId: speech ? 'minimax.speech' : 'kling.video-to-audio',
    contractVersion: 1,
    mediaKind: 'audio',
    upstreamModel: speech ? 'speech-2.8-hd' : 'kling-video-to-audio',
    endpointSchemaId: speech ? 'endpoint.minimax-h3.v1' : 'endpoint.kling.v1',
    endpointConfig: { baseUrl: 'https://fixture.invalid' },
    credentials: { apiKey: 'fixture' },
    capabilitySchemaId: speech ? 'capability.minimax.speech.v1' : 'capability.kling.video-to-audio.v1',
    capabilityValues: {
      operation: 'audio_generation',
      maxInputChars: 200,
      maxOutputDurationSeconds: 20,
      maxImageReferences: 0,
      maxAudioReferences: 0,
      ...(speech ? {} : { maxVideoReferences: 1 }),
      allowsMixedReferences: false,
    },
  }
  const model = audioAdapterModelFromRuntimeBinding(binding)
  const identity = {
    modelConfigId: model.id,
    providerConnectionId: model.providerConnectionId,
    adapterId: model.adapterId,
    contractVersion: model.contractVersion,
    upstreamModel: model.upstreamModel,
  }
  const parameterState = createAudioParameterSchemaRegistry().validateForModel(
    { schemaId: model.capabilities.parameterSchemaId, values: {} },
    model,
  )
  const capabilityFingerprint = audioCapabilityFingerprint(identity, model.capabilities, parameterState.schemaId)
  const creation = freezeAudioCreation(
    { audioIntent: speech ? 'speech' : 'video_to_sound' },
    model.adapterId,
    'Sound.',
    model.upstreamModel,
  )
  const run = createAcceptedGenerationRun(
    {
      type: 'start_generation',
      commandId: 'command',
      workflowId: 'execution-partition',
      nodeId: 'cell',
      owner,
      mediaKind: 'audio',
      submittedBy: 'user',
      expectedNodeRevision: 1,
      inputSnapshot: immutableJsonSnapshot({
        version: 4,
        prompt: 'Sound.',
        creation,
        ...identity,
        capabilityFingerprint,
        parameterState,
        references: [reference],
      }),
      configurationSnapshot: immutableJsonSnapshot({
        ...identity,
        capabilityFingerprint,
        parameterSchemaId: parameterState.schemaId,
        parameterState,
        capabilities: model.capabilities,
      }),
    },
    1,
    { clock: { now: () => new Date().toISOString() }, ids: { nextId: () => 'run' } },
  )
  return { run, compiler: new AudioGenerationInvocationCompiler({ resolveRuntimeBinding: async () => binding }) }
}
it.each(owners)('accepts exact $kind V4 video-to-sound identity without fabricating a graph', async (owner) => {
  const { run, compiler } = fixture(owner)
  const prepared = await compiler.compile(run)
  expect(prepared.creation.intent).toBe('video_to_sound')
  expect(prepared.references).toEqual([reference])
  expect(run.graphSnapshot).toBeUndefined()
  const wrong = owner.kind === 'chat' ? authoritativeStoryboardAudioReferences : authoritativeChatAudioReferences
  expect(() => wrong(run)).toThrow('exact owner')
  const read = owner.kind === 'chat' ? authoritativeChatAudioReferences : authoritativeStoryboardAudioReferences
  expect(() =>
    read({
      ...run,
      inputSnapshot: { ...run.inputSnapshot, references: [{ ...reference, contentHash: 'b'.repeat(64) }] },
    }),
  ).toThrow()
  expect(() => read({ ...run, graphSnapshot: {} })).toThrow()
})
it.each(owners)('rejects video in exact $kind speech despite valid standalone identity', async (owner) => {
  const { run, compiler } = fixture(owner, true)
  await expect(compiler.compile(run)).rejects.toThrow('unsupported by this exact model')
})
