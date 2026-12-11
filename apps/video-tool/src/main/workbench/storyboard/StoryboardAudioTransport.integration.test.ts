import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { FetchProviderHttpClient } from '@hoodmagic/provider-adapters'
import { expect, it } from 'vitest'
import type { StoryboardCellDraft, StoryboardCommandEnvelope } from '../../../shared/workbench/storyboardContracts'
import { createAudioGenerationComposition } from '../../features/generation/audio/audioGenerationComposition'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type {
  MainOnlyResolvedProviderRuntimeBinding,
  ProviderConfigurationV5RuntimeCatalogPublicDto,
} from '../../media/mediaConfigurationV5Contracts'
import { ManagedContentStore } from '../library/ManagedContentStore'
import { StoryboardCellGenerationService } from './StoryboardCellGenerationService'
import {
  StoryboardCellInvocationFactory,
  type StoryboardInvocationDependencies,
} from './StoryboardCellInvocationFactory'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { StoryboardResultMaterializer } from './StoryboardResultMaterializer'

it.each([
  { upstreamModel: 'speech-2.8-hd', fields: 'legacy-speech' },
  { upstreamModel: 'speech-2.8-turbo', fields: 'legacy-speech' },
  { upstreamModel: 'speech-2.8-hd', fields: 'structured-speech' },
  { upstreamModel: 'music-3.0', fields: 'structured-lyrics' },
  { upstreamModel: 'music-2.6', fields: 'structured-instrumental' },
  { upstreamModel: 'music-3.0', fields: 'structured-auto-lyrics' },
  { upstreamModel: 'music-3.0', fields: 'legacy-lyrics' },
] as const)(
  'serializes storyboard $upstreamModel $fields through actual audio adapter and preserves owned managed output',
  async ({ upstreamModel, fields }) => {
    const root = join(process.cwd(), 'tmp', 'main-tests')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'storyboard-audio-transport-'))
    const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
    const music = upstreamModel.startsWith('music-'), structuredSpeech = fields === 'structured-speech'
    const format = structuredSpeech ? 'wav' : 'mp3', instrumental = fields === 'structured-instrumental'
    const musicInputMode = fields === 'structured-auto-lyrics' ? 'auto_lyrics' : instrumental ? 'description' : 'lyrics'
    const lyrics = '[Verse]\n故事从这里开始\nEvery frame becomes a song'
    const binding: MainOnlyResolvedProviderRuntimeBinding = {
      modelConfigId: 'speech-model',
      providerProfileId: 'speech-profile',
      providerConnectionId: 'storyboard-audio-fixture',
      adapterId: music ? 'minimax.music' : 'minimax.speech',
      contractVersion: 1,
      mediaKind: 'audio',
      upstreamModel,
      endpointSchemaId: 'endpoint.minimax-h3.v1',
      endpointConfig: { baseUrl: music ? 'https://api.minimax.cn' : 'https://fixture.invalid' },
      credentials: { apiKey: 'synthetic-fixture' },
      capabilitySchemaId: music ? 'capability.minimax.music.v1' : 'capability.minimax.speech.v1',
      capabilityValues: {
        operation: 'audio_generation',
        maxInputChars: music ? 2000 : 9999,
        maxOutputDurationSeconds: music ? 600 : 1800,
        maxImageReferences: 0,
        maxAudioReferences: 0,
        allowsMixedReferences: false,
      },
    }
    const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
      version: 5,
      providerProfiles: [
        { id: binding.providerProfileId, providerDefinitionId: 'minimax', name: 'Fixture', enabled: true },
      ],
      providerConnections: [
        {
          id: binding.providerConnectionId,
          providerProfileId: binding.providerProfileId,
          slotId: 'audio-generation',
          enabled: true,
          endpoint: { status: 'configured' },
          credential: { complete: true, usable: true, fields: [] },
          configurationStatus: { state: 'complete' },
        },
      ],
      mediaModelConfigs: [
        {
          id: binding.modelConfigId,
          providerConnectionId: binding.providerConnectionId,
          mediaKind: 'audio',
          label: 'Fixture',
          upstreamModel,
          adapterId: binding.adapterId,
          contractVersion: 1,
          capabilitySchemaId: binding.capabilitySchemaId,
          capabilityValues: binding.capabilityValues,
          enabled: true,
          buildStatus: { state: 'supported' },
          configurationStatus: { state: 'complete' },
          runtimeReadiness: { state: 'ready' },
          connectionTestSupport: { mode: 'unsupported', reasonCode: 'fixture' },
          surfaceAvailability: { chat: { state: 'ready' }, canvas: { state: 'ready' } },
        },
      ],
      retiredModelBindings: [],
      defaults: {},
    }
    const submitted: { url: string; body: Record<string, unknown> }[] = []
    const outputBytes = structuredSpeech ? Buffer.alloc(44 + 24000 * 2) : Buffer.from([0xff, 0xfb, 0x90, 0x64, ...Array(413).fill(0)])
    if (structuredSpeech) {
      outputBytes.write('RIFF', 0); outputBytes.writeUInt32LE(outputBytes.length - 8, 4); outputBytes.write('WAVEfmt ', 8)
      outputBytes.writeUInt32LE(16, 16); outputBytes.writeUInt16LE(1, 20); outputBytes.writeUInt16LE(1, 22)
      outputBytes.writeUInt32LE(24000, 24); outputBytes.writeUInt32LE(48000, 28); outputBytes.writeUInt16LE(2, 32); outputBytes.writeUInt16LE(16, 34)
      outputBytes.write('data', 36); outputBytes.writeUInt32LE(outputBytes.length - 44, 40)
    }
    const client = new FetchProviderHttpClient({
      fetch: async (url, init) => {
        submitted.push({ url: String(url), body: JSON.parse(String(init?.body)) })
        return Response.json({ base_resp: { status_code: 0 }, data: { status: 2, audio: outputBytes.toString('hex') } })
      },
    })
    const noCanvas = async (): Promise<never> => {
      throw Error('Storyboard must not invent a Canvas')
    }
    const host = new GenerationRuntimeHost({
      dataDirectory: directory,
      store,
      getWorkflow: noCanvas,
      getRuntimeCatalog: async () => catalog,
      reconcileDelayMs: 0,
    })
    const owners = new StoryboardGenerationOwnerGuard(store)
    const composition = createAudioGenerationComposition({
      dataDirectory: directory,
      getHost: () => host,
      getWorkflow: noCanvas,
      resolveActiveText: async () => undefined,
      readLegacyMediaData: async () => ({ tasks: [], assetCache: { items: [] } }),
      resolveRuntimeBinding: async () => binding,
      providerHttpClient: client,
      assertStoryboardRunAvailable: async (run) => {
        const valid = await owners.validateRun(run)
        if (!valid.ok) throw Error('Invalid storyboard owner')
      },
    })
    const audio = composition.getSharedExecutionServices().artifactStore
    const managed = new ManagedContentStore(directory, store)
    const library = {
      managed,
      initialize: async () => {
        await managed.recoverPublications()
      },
    } as StoryboardInvocationDependencies['library']
    let service: StoryboardCellGenerationService | undefined
    try {
      host.registerStoryboardOwnerGuard(owners)
      composition.getRuntime()
      const doc = await store.workbench({
        type: 'createStoryboardBook',
        input: { commandId: 'create', title: 'Audio fixture' },
      })
      const cell = doc.cells.find(
        (item) => doc.columns.find((column) => column.columnId === item.columnId)?.kind === 'audio',
      )
      const context = doc.cells.find(
        (item) => doc.columns.find((column) => column.columnId === item.columnId)?.kind === 'text',
      )
      if (!cell || !context) throw Error('Missing default fixture cells')
      const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
      const draft: StoryboardCellDraft = {
        modelConfigId: binding.modelConfigId, mode: music ? 'music' : 'speech', prompt: 'Read this exact line.',
        parameters: music ? fields === 'legacy-lyrics' ? { format: 'mp3', lyrics, instrumental: false, musicInputMode: 'lyrics' } : {} : { speed: structuredSpeech ? 0.8 : 1.2, pitch: 0 },
        contextSelections: [context.cellId], mediaSelections: [],
        ...(structuredSpeech ? { audioParameterState: { schemaId: 'minimax_speech_v1', values: { voiceId: 'female-shaonv', format, sampleRate: 24000, speed: 1.4, volume: 0.8, pitch: 2, delivery: 'sync' } } } : {}),
        ...(music && fields !== 'legacy-lyrics' ? {
          audioContent: { lyrics, instrumental, musicInputMode },
          audioParameterState: { schemaId: 'minimax_music_v1', values: { format } },
        } : {}),
      }
      await store.workbench({
        type: 'applyStoryboardCommand',
        input: {
          commandId: 'visual-guidance', clientId: 'fixture', bookId: cell.bookId,
          guard: { defaultsRevision: doc.book.defaultsRevision },
          operation: { kind: 'setDefaults', defaults: doc.book.defaults, globalContext: 'VISUAL ONLY: monochrome film and dramatic framing.' },
        },
      })
      await store.workbench({
        type: 'applyStoryboardCommand',
        input: {
          commandId: 'context',
          clientId: 'fixture',
          bookId: cell.bookId,
          guard: { cells: [{ cellId: context.cellId, expectedValueRevision: 0 }] },
          operation: {
            kind: 'setCellValue',
            cellId: context.cellId,
            value: { kind: 'text', text: 'Adopted narration context.' },
          },
        },
      })
      await store.workbench({
        type: 'applyStoryboardCommand',
        input: {
          commandId: 'draft',
          clientId: 'fixture',
          bookId: cell.bookId,
          guard: { cells: [{ cellId: cell.cellId, expectedDraftRevision: 0 }] },
          operation: {
            kind: 'saveCellDraft',
            cellId: cell.cellId,
            draft,
          },
        },
      })
      const dependencies = {
        store,
        library,
        catalog: async () => catalog,
        resolveAudioBinding: async () => binding,
        validateAudioReferences: async () => [],
        text: {},
        image: {},
      } as unknown as StoryboardInvocationDependencies
      const factory = new StoryboardCellInvocationFactory(dependencies)
      const frozen = await factory.prepare(target)
      const expectedCreation = music ? { intent: 'music', instrumental, musicInputMode, ...(musicInputMode === 'lyrics' ? { lyrics } : {}) } : { intent: 'speech' }
      const expectedParameters = { format, ...(structuredSpeech ? { voiceId: 'female-shaonv', sampleRate: 24000, speed: 1.4, volume: 0.8, pitch: 2 } : music ? {} : { speed: 1.2, pitch: 0 }) }
      expect(frozen.inputSnapshot).toMatchObject({ creation: expectedCreation, parameterState: { values: expectedParameters } })
      expect(frozen.configurationSnapshot).toMatchObject({ parameterState: { values: expectedParameters } })
      const materializer = new StoryboardResultMaterializer({
        host,
        library,
        audio,
        readImage: async () => {
          throw Error('No image')
        },
      })
      service = new StoryboardCellGenerationService({
        store,
        host,
        prepare: (target) => factory.prepare(target),
        changed: () => {},
        adopted: () => {},
        materialize: (run, artifact) => materializer.materialize(run, artifact),
      })
      const preview = await service.preview(target)
      expect(preview.diagnostics).toEqual([])
      expect(submitted).toHaveLength(0)
      const saved = await store.workbench({ type: 'getStoryboardCell', input: { target } })
      const request = {
        commandId: 'audio-command',
        target,
        expectedValueRevision: saved.valueRevision,
        expectedDraftRevision: saved.draftRevision,
        expectedContextToken: preview.contextToken,
      }
      const view = await service.start(request)
      await host.waitForIdle()
      const completed = await service.get({ commandId: request.commandId, target })
      const completedRun = view.runId ? await host.queries.getRun(view.runId) : undefined
      expect(completed, JSON.stringify(completedRun?.error)).toMatchObject({ state: 'succeeded' })
      expect(completed?.versionIds).toHaveLength(1)
      expect(submitted).toHaveLength(1)
      expect(submitted[0]).toMatchObject({
        url: music ? 'https://api.minimax.cn/v1/music_generation' : 'https://fixture.invalid/v1/t2a_v2',
        body: {
          model: upstreamModel,
          ...(music ? { prompt: 'Adopted narration context.\n\nRead this exact line.', is_instrumental: instrumental, ...(musicInputMode === 'lyrics' ? { lyrics } : instrumental ? {} : { lyrics_optimizer: true }) } : { text: 'Adopted narration context.\n\nRead this exact line.' }),
          stream: false,
          ...(!music ? { voice_setting: structuredSpeech ? { voice_id: 'female-shaonv', speed: 1.4, vol: 0.8, pitch: 2 } : { speed: 1.2, pitch: 0 } } : {}),
          audio_setting: { format, ...(structuredSpeech ? { sample_rate: 24000 } : {}) },
        },
      })
      if (music && musicInputMode !== 'lyrics') expect(submitted[0]!.body.lyrics).toBeUndefined()
      const run = view.runId ? await host.queries.getRun(view.runId) : undefined
      expect(run?.owner).toEqual({ kind: 'storyboard', ...target })
      expect(run?.inputSnapshot).toMatchObject({ creation: expectedCreation, parameterState: { values: expectedParameters } })
      const artifacts = await host.queries.getArtifacts(view.runId!)
      expect(artifacts).toHaveLength(1)
      const original = await audio.get(artifacts[0]!.id)
      expect(original).toBeDefined()
      expect(await readFile(original!.filePath)).toEqual(outputBytes)
      const generated = await store.workbench({ type: 'getStoryboardCell', input: { target } })
      expect(generated.value).toMatchObject({ kind: 'media', slots: [{ role: 'reference_audio', selectedVersionId: completed!.versionIds[0] }] })
      if (generated.value.kind !== 'media') throw Error('Generated audio slot missing')
      expect(generated.value.slots).toHaveLength(1)
      expect(generated.valueRevision).toBe(saved.valueRevision + 1)
      expect(generated.draft).toEqual(saved.draft)
      expect(generated.draftRevision).toBe(saved.draftRevision)
      const candidates = await store.workbench({ type: 'listStoryboardCellVersions', input: target })
      expect(candidates).toHaveLength(2)
      const candidate = candidates.find((version) => version.versionId === completed!.versionIds[0])!
      expect(candidate).toMatchObject({
        versionId: completed!.versionIds[0],
        cellId: target.cellId,
        origin: 'generation',
        sourceRunId: view.runId,
        sourceArtifactId: artifacts[0]!.id,
        frozenInputId: request.commandId,
        mediaSource: { mediaKind: 'audio', availability: 'available' },
      })
      expect(candidate.value).toBeUndefined()
      expect(candidates.find((version) => version.versionId === generated.currentValueVersionId)).toMatchObject({
        origin: 'generation', value: generated.value, sourceRunId: view.runId, frozenInputId: request.commandId,
      })
      const ownedOriginal = await managed.resolve(candidate.mediaSource!.contentId)
      expect(await readFile(ownedOriginal.filePath)).toEqual(outputBytes)
      const adoptRequest: StoryboardCommandEnvelope = {
        commandId: 'adopt-audio-candidate',
        clientId: 'fixture',
        bookId: target.bookId,
        guard: { cells: [{ cellId: target.cellId, expectedValueRevision: generated.valueRevision }] },
        operation: { kind: 'adoptCellVersion', cellId: target.cellId, versionId: candidate.versionId, slotId: generated.value.slots[0]!.slotId },
      }
      const adoption = await store.workbench({ type: 'applyStoryboardCommand', input: adoptRequest })
      const current = await store.workbench({ type: 'getStoryboardCell', input: { target } })
      expect(current.value).toMatchObject({ kind: 'media', slots: [{ selectedVersionId: candidate.versionId }] })
      expect(current.value).toEqual(generated.value)
      expect(current.valueRevision).toBe(saved.valueRevision + 2)
      expect(current.draft).toEqual(saved.draft)
      expect(current.draftRevision).toBe(saved.draftRevision)
      const adoptedVersions = await store.workbench({ type: 'listStoryboardCellVersions', input: target })
      expect(adoptedVersions).toHaveLength(3)
      expect(adoptedVersions.find((version) => version.versionId === current.currentValueVersionId)).toMatchObject({
        origin: 'restore', value: current.value, sourceRunId: view.runId, frozenInputId: request.commandId,
      })
      expect(await store.workbench({ type: 'applyStoryboardCommand', input: adoptRequest })).toEqual(adoption)
      await service.start(request)
      await host.waitForIdle()
      expect(submitted).toHaveLength(1)
      expect(await store.workbench({ type: 'getStoryboardCell', input: { target } })).toEqual(current)
      expect(await store.workbench({ type: 'listStoryboardCellVersions', input: target })).toEqual(adoptedVersions)
      expect(await readFile((await managed.resolve(candidate.mediaSource!.contentId)).filePath)).toEqual(outputBytes)
    } finally {
      await service?.dispose()
      await host.dispose()
      await store.close()
      await rm(directory, { recursive: true, force: true })
    }
  },
  30000,
)
