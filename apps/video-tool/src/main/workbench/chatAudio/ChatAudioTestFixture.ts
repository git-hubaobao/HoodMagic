import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import type { ProviderHttpClient } from '@hoodmagic/video-core'
import { vi } from 'vitest'
import type { MainOnlyResolvedProviderRuntimeBinding } from '../../media/mediaConfigurationV5Service'
import { AudioArtifactStore } from '../../features/generation/audio/AudioArtifactStore'
import { audioAdapterModelFromRuntimeBinding } from '../../features/generation/audio/AudioProviderAdapter'
import { createAudioReferenceResolver } from '../../features/generation/audio/AudioReferenceResolver'
import { registerAudioGenerationRuntime } from '../../features/generation/audio/registerAudioGenerationRuntime'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { ChatAudioInvocationFactory } from './ChatAudioInvocationFactory'
import { ChatAudioService } from './ChatAudioService'
import { ChatAudioAuxiliaryService } from './ChatAudioAuxiliaryService'
import { MiniMaxCoverSession } from '../../features/generation/audio/MiniMaxCoverSession'

export const chatAudioFixtureBinding = (modelConfigId = 'speech-model-A', connection = 'connection-A'): MainOnlyResolvedProviderRuntimeBinding => ({
  modelConfigId, providerProfileId: 'speech-profile', providerConnectionId: connection,
  adapterId: 'minimax.speech', contractVersion: 1, mediaKind: 'audio', upstreamModel: 'speech-2.8-hd',
  endpointSchemaId: 'endpoint.minimax-h3.v1', endpointConfig: { baseUrl: 'https://api.minimax.cn' }, credentials: { apiKey: 'test-chat-audio-fixture-only' },
  capabilitySchemaId: 'capability.minimax.speech.v1', capabilityValues: { operation: 'audio_generation', maxInputChars: 9999, maxOutputDurationSeconds: 1800, maxImageReferences: 0, maxAudioReferences: 0, allowsMixedReferences: false },
})
export const CHAT_AUDIO_FIXTURE_MP3 = Buffer.from([0xff, 0xfb, 0x90, 0x64, ...Array(413).fill(0)])

/** Entirely synthetic profile; no user settings, remote host or installed credential is consulted. */
export async function chatAudioFixture(options: Readonly<{ temporaryDirectory?: string }> = {}) {
  const temporaryDirectory = options.temporaryDirectory ?? tmpdir()
  await mkdir(temporaryDirectory, { recursive: true })
  const root = await mkdtemp(join(temporaryDirectory, 'hoodmagic-standalone-chat-audio-'))
  const data = createDefaultVideoToolData()
  data.workspaceItems = ['chat-A', 'chat-B'].map((id) => ({ id, kind: 'chat' as const, title: id, taskIds: [], createdAt: '2026-09-30T00:00:00.000Z', updatedAt: '2026-09-30T00:00:00.000Z', sortOrder: 0 }))
  const bindings = new Map(['A', 'B'].map((id) => [`speech-model-${id}`, chatAudioFixtureBinding(`speech-model-${id}`, `connection-${id}`)]))
  let gate: Promise<void> | undefined, providerStatus = 200, enabled = true
  const request = vi.fn<ProviderHttpClient['request']>(async (input) => {
    await gate
    return { status: providerStatus, headers: {}, elapsedMs: 1, body: Buffer.from(JSON.stringify(providerStatus === 200
      ? { base_resp: { status_code: 0 }, data: { status: 2, audio: CHAT_AUDIO_FIXTURE_MP3.toString('hex') }, extra_info: { usage_characters: 17, audio_length: 26 } }
      : { base_resp: { status_code: 1004 } })) }
  })
  const getWorkflow = vi.fn(async (): Promise<never> => { throw new Error('A standalone Chat must never request a WorkflowDocument') })
  const resolveBinding = vi.fn(async (id: string) => { const binding = bindings.get(id); if (!binding) throw new Error('Unknown fixture binding'); return binding })
  let failCompletedJournal = false
  const build = () => {
    const db = new SqliteGenerationRepository(join(root, 'generation.sqlite'))
    const originalWorkbench = db.workbench.bind(db)
    db.workbench = async (input) => {
      if (failCompletedJournal && input.type === 'updateOperation' && 'state' in input.input && input.input.state === 'completed') { failCompletedJournal = false; throw new Error('Injected acceptance auxiliary journal failure') }
      return originalWorkbench(input)
    }
    const host = new GenerationRuntimeHost({ dataDirectory: root, store: db, getWorkflow, shutdownDrainMs: 3000 })
    const artifactStore = new AudioArtifactStore(join(root, 'generated-results', 'audio'), root)
    const library = new WorkbenchLibraryService({ dataDirectory: root, store: db, readData: async () => data, getTextItem: async (id) => data.textLibraryItems?.find((item) => item.id === id), listCloudConnections: async () => [], listControlledArtifacts: async () => [...await db.listControlledArtifacts()],
      cloud: { headObject: async () => { throw new Error('Unexpected cloud operation') }, uploadFile: async () => { throw new Error('Unexpected cloud operation') } },
      dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true, filePath: '' }), showMessageBox: async () => ({ response: 0, checkboxChecked: false }) },
      fetchImpl: async () => { throw new Error('Unexpected network access') },
    })
    const resolveReferences = createAudioReferenceResolver({ audioArtifactStore: artifactStore, resolveLocalAsset: async () => undefined, resolveWorkbenchContent: async (id) => {
      const resolved = await library.managed.resolve(id)
      if (resolved.content.contentKind !== 'image' && resolved.content.contentKind !== 'audio') return undefined
      return { mediaKind: resolved.content.contentKind, filePath: resolved.filePath, mimeType: resolved.content.mimeType, contentHash: resolved.content.sha256, sizeBytes: resolved.content.sizeBytes }
    } })
    const factory = new ChatAudioInvocationFactory({ resolveBinding, getLibrary: () => library, validateReferences: resolveReferences })
    const reportFailure = vi.fn()
    const shared = { artifactStore, httpClient: { request }, resolveRuntimeBinding: resolveBinding, resolveReferences, coverSessions: new MiniMaxCoverSession() }
    const service: ChatAudioService = new ChatAudioService({ store: db, host, factory, chatExists: async (id) => data.workspaceItems.some((item) => item.kind === 'chat' && item.id === id), listModelIdentities: async () => [...bindings.values()].map((binding) => ({ id: binding.modelConfigId, name: binding.upstreamModel })), enabled: () => enabled, reportFailure, beforeSubmit: (command) => auxiliary.bindForSubmission(command), beforeRetry: (run) => auxiliary.bindForRetry(run), beforeRecovery: () => auxiliary.initialize() })
    const auxiliary: ChatAudioAuxiliaryService = new ChatAudioAuxiliaryService({ audio: service, shared, store: db, reportFailure })
    registerAudioGenerationRuntime({ host, ...shared, assertRunAvailable: (run) => service.owners.assertRunAvailable(run) })
    const save = async (id = 'chat-A', prompt = 'Speak the original draft', modelConfigId = 'speech-model-A') => {
      const current = await service.draft(id)
      return service.saveDraft({ operationId: `save-${id}-${current.revision}`, workspaceItemId: id, expectedRevision: current.revision, draft: { ...current.draft, speech: { ...current.draft.speech, prompt, modelConfigId, parameterState: { schemaId: 'minimax_speech_v1', values: {} } } } })
    }
    const close = async () => { await host.waitForIdle(); await auxiliary.dispose(); await service.dispose(); await library.dispose(); await host.dispose() }
    return { db, host, library, artifactStore, factory, service, auxiliary, shared, save, close, reportFailure }
  }
  let active = build()
  return { root, data, bindings, request, getWorkflow, resolveBinding, current: () => active,
    setGate: (value: Promise<void> | undefined) => { gate = value }, setProviderStatus: (status: number) => { providerStatus = status }, setEnabled: (value: boolean) => { enabled = value },
    failNextAcceptanceJournal: () => { failCompletedJournal = true },
    restart: async () => { await active.close(); active = build(); return active },
    close: async () => { await active.close(); await rm(root, { recursive: true, force: true }) },
    describeModel: (id: string) => audioAdapterModelFromRuntimeBinding(bindings.get(id)!),
  }
}
