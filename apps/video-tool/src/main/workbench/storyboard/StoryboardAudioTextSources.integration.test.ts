import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { createDefaultVideoToolData } from '@hoodmagic/storage/repository'
import type { ProviderHttpClient, WorkflowTextGenerationAttachment } from '@hoodmagic/video-core'
import { expect, it, vi } from 'vitest'
import { createMainProviderGenerationAdapterRegistry } from '../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainWorkflowTextGenerationRuntime } from '../../bootstrap/MainWorkflowTextGenerationRuntime'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { MainOnlyResolvedProviderRuntimeBinding, ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Contracts'
import { WorkbenchLibraryService, type WorkbenchLibraryDependencies } from '../library/WorkbenchLibraryService'
import { StoryboardCellGenerationService } from './StoryboardCellGenerationService'
import { StoryboardCellInvocationFactory, type StoryboardInvocationDependencies } from './StoryboardCellInvocationFactory'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { StoryboardMediaService } from './StoryboardMediaService'
import { StoryboardResultMaterializer } from './StoryboardResultMaterializer'
import type { StoryboardCell, StoryboardCellAddress, StoryboardDraftReference } from '../../../shared/workbench/storyboardContracts'

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const address = (cell: StoryboardCell): StoryboardCellAddress => ({ bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId })
const wav = () => {
  const bytes = Buffer.alloc(44 + 24000 * 2)
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(24000, 24); bytes.writeUInt32LE(48000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36); bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}

it('sends verified audio originals from upload, library and adopted Storyboard sources through native or explicit speech dependencies', async () => {
  const root = resolve('../../tmp/main-tests'); await mkdir(root, { recursive: true })
  const directory = await mkdtemp(join(root, 'storyboard-audio-text-'))
  const bytes = wav(), contentHash = hash(bytes), originalPath = join(directory, 'speech-original.wav')
  await writeFile(originalPath, bytes)
  const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
  const forbidden = vi.fn(async () => { throw Error('No real provider, cloud upload or hidden source download is authorized') })
  const picker = vi.fn(async () => ({ canceled: false, filePaths: [originalPath] }))
  const library = new WorkbenchLibraryService({
    dataDirectory: directory, store, readData: async () => createDefaultVideoToolData(), listCloudConnections: async () => [],
    listControlledArtifacts: async () => [], getTextItem: async () => undefined,
    dialog: { showOpenDialog: picker, showSaveDialog: forbidden, showMessageBox: forbidden } as unknown as WorkbenchLibraryDependencies['dialog'],
    cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden,
  })
  const modelDefinitions = [
    { id: 'native-config', profile: 'google-profile', connection: 'google-connection', provider: 'google', model: 'gemini-3.1-pro-preview', adapter: 'google.gemini-text', endpointSchema: 'endpoint.google-gemini.v1', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', protocol: 'chat-completions', tokenParameter: 'max_tokens' },
    { id: 'speech-target', profile: 'gpt-profile', connection: 'gpt-connection', provider: 'openai-compatible', model: 'gpt-6.1-sol', adapter: 'openai.chat-completions', endpointSchema: 'endpoint.openai-compatible.v1', baseUrl: 'https://fixture.invalid/v1', protocol: 'responses', tokenParameter: 'max_output_tokens' },
  ] as const
  const capabilities = (item: typeof modelDefinitions[number]) => ({ textToText: true, supportsImageInput: true, supportsTemperature: false, protocol: item.protocol, tokenParameter: item.tokenParameter })
  const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
    version: 5, retiredModelBindings: [], defaults: { defaultTextModelId: 'native-config' },
    providerProfiles: modelDefinitions.map(item => ({ id: item.profile, providerDefinitionId: item.provider, name: 'Isolated ' + item.provider, enabled: true })),
    providerConnections: modelDefinitions.map(item => ({ id: item.connection, providerProfileId: item.profile, slotId: 'text-generation', enabled: true, endpoint: { status: 'configured' }, credential: { complete: true, usable: true, fields: [] }, configurationStatus: { state: 'complete' } })),
    mediaModelConfigs: modelDefinitions.map(item => ({ id: item.id, providerConnectionId: item.connection, mediaKind: 'text', label: item.model, upstreamModel: item.model, adapterId: item.adapter, contractVersion: 1, capabilitySchemaId: 'capability.openai.chat-completions.v1', capabilityValues: capabilities(item), enabled: true, buildStatus: { state: 'supported' }, configurationStatus: { state: 'complete' }, runtimeReadiness: { state: 'ready' }, connectionTestSupport: { mode: 'unsupported', reasonCode: 'fixture' }, surfaceAvailability: { chat: { state: 'not_applicable' }, canvas: { state: 'ready' } } })),
  }
  const bindings = new Map<string, MainOnlyResolvedProviderRuntimeBinding>(modelDefinitions.map(item => [item.id, {
    modelConfigId: item.id, providerProfileId: item.profile, providerConnectionId: item.connection, providerDefinitionId: item.provider,
    mediaKind: 'text', adapterId: item.adapter, contractVersion: 1, upstreamModel: item.model,
    endpointSchemaId: item.endpointSchema, endpointConfig: { baseUrl: item.baseUrl, textProtocol: item.protocol },
    credentialBindingId: 'isolated-audio-fixture-v1', credentials: { apiKey: 'test-synthetic-audio-fixture' },
    capabilitySchemaId: 'capability.openai.chat-completions.v1', capabilityValues: capabilities(item),
  } satisfies MainOnlyResolvedProviderRuntimeBinding]))
  const submissions: { url: string; body: Record<string, unknown> }[] = []
  const speech = 'SPEECH-ONLY-SENTINEL: the birch tree.'
  const client: ProviderHttpClient = { request: vi.fn(async request => {
    const url = String(request.url), body = JSON.parse(String(request.body)) as Record<string, unknown>
    submissions.push({ url, body })
    const transcript = JSON.stringify(body).includes('Transcribe only the spoken words')
    const response = url.includes('generativelanguage.googleapis.com')
      ? { candidates: [{ finishReason: 'STOP', content: { role: 'model', parts: [{ text: transcript ? speech : 'Native original understood.' }] } }] }
      : { status: 'completed', model: 'gpt-6.1-sol', output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: 'Generated only from speech.' }] }] }
    return { status: 200, elapsedMs: 0, headers: { 'content-type': 'application/json' }, body: new TextEncoder().encode(JSON.stringify(response)) }
  }) }
  const noCanvas = async (): Promise<never> => { throw Error('Storyboard must not invent a Canvas') }
  const host = new GenerationRuntimeHost({ dataDirectory: directory, store, getWorkflow: noCanvas, getRuntimeCatalog: async () => catalog, reconcileDelayMs: 0 })
  let service: StoryboardCellGenerationService | undefined
  try {
    host.registerStoryboardOwnerGuard(new StoryboardGenerationOwnerGuard(store))
    const core = {
      getVideoToolDataDir: () => directory, getTextProviderHttpClient: () => client,
      getProviderGenerationAdapterRegistry: () => createMainProviderGenerationAdapterRegistry(),
      getMediaConfigurationV5Service: () => ({ resolveRuntimeBinding: async (id: string) => bindings.get(id), listRuntimeCatalog: async () => catalog }),
      getCanvasExecutionWorkflow: noCanvas, getWorkflowWithModelConfigMigration: noCanvas,
    } as unknown as Parameters<typeof createMainWorkflowTextGenerationRuntime>[0]['core']
    const text = createMainWorkflowTextGenerationRuntime({ core, getGenerationRuntimeHost: () => host, getWorkflowRepository: () => ({ commitGeneratedTextDocument: noCanvas }) as never })
    const media = new StoryboardMediaService(store, library, () => {})
    const document = await store.workbench({ type: 'createStoryboardBook', input: { commandId: 'audio-text-book', title: 'Audio text sources' } })
    const cell = document.cells.find(item => document.columns.some(column => column.columnId === item.columnId && column.binding.kind === 'prompt' && column.binding.role === 'subject_prompt'))!
    const audio = document.cells.find(item => document.columns.find(column => column.columnId === item.columnId)?.kind === 'audio')!
    const target = address(cell)
    await media.import({ commandId: 'adopted-audio', target: address(audio), expectedValueRevision: audio.valueRevision, role: 'reference_audio' })
    const adopted = await store.workbench({ type: 'getStoryboardCell', input: { target: address(audio) } })
    if (adopted.value.kind !== 'media' || !adopted.value.slots[0]) throw Error('Audio source was not adopted')
    await media.importDraftReference({ commandId: 'direct-audio', target, expectedDraftRevision: cell.draftRevision, mediaKind: 'audio' })
    const direct = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    const directReference = direct.draft.references![0]!
    expect(directReference.source.kind).toBe('managed')
    const batch = await library.importGranted({ operationId: 'library-audio', target: { scope: { kind: 'local' }, folderId: null } }, [{ kind: 'path', path: originalPath }])
    expect(batch).toBeDefined()
    await vi.waitFor(async () => expect((await library.batches.get(batch!.id)).state).toBe('completed'))
    const selected = (await library.list({ scope: { kind: 'local' } })).items.find(item => item.entry.contentKind === 'audio')!
    await media.attachDraftLibrary({ commandId: 'library-reference', target, expectedDraftRevision: direct.draftRevision, entryId: selected.entry.id, placementId: selected.placement.id, expectedEntryRevision: selected.entry.revision, expectedPlacementRevision: selected.placement.revision })
    const withLibrary = await store.workbench({ type: 'getStoryboardCell', input: { target } })
    const libraryReference = withLibrary.draft.references!.find(reference => reference.source.kind === 'library')!
    expect(libraryReference.source).toMatchObject({ kind: 'library', entryId: selected.entry.id, placementId: selected.placement.id })
    const adoptedReference: StoryboardDraftReference = { referenceId: 'adopted-reference', order: 0, role: 'reference_audio', source: { kind: 'storyboard_media', cellId: audio.cellId, slotId: adopted.value.slots[0].slotId } }
    const dependencies = { store, library, text, catalog: async () => catalog, image: {}, resolveAudioBinding: forbidden, validateAudioReferences: async () => [] } as unknown as StoryboardInvocationDependencies
    const factory = new StoryboardCellInvocationFactory(dependencies)
    const materializer = new StoryboardResultMaterializer({ host, library, audio: {} as ConstructorParameters<typeof StoryboardResultMaterializer>[0]['audio'], readImage: forbidden })
    service = new StoryboardCellGenerationService({ store, host, prepare: target => factory.prepare(target), changed: () => {}, adopted: () => {}, materialize: (run, artifact) => materializer.materialize(run, artifact) })
    const receipts: { source: string; mode: string; runId: string; versionId: string }[] = []
    for (const [source, reference] of [['upload', directReference], ['library', libraryReference], ['storyboard', adoptedReference]] as const) {
      for (const mode of ['native', 'transcription-required'] as const) {
        const commandId = source + '-' + mode
        const saved = await store.workbench({ type: 'getStoryboardCell', input: { target } })
        await store.workbench({ type: 'applyStoryboardCommand', input: { commandId: commandId + '-draft', clientId: 'fixture', bookId: target.bookId, guard: { cells: [{ cellId: target.cellId, expectedDraftRevision: saved.draftRevision }] }, operation: { kind: 'saveCellDraft', cellId: target.cellId, draft: { ...saved.draft, prompt: 'Summarize this accepted original: ' + commandId, modelConfigId: mode === 'native' ? 'native-config' : 'speech-target', references: [{ ...reference, order: 0 }], mediaSelections: [], contextSelections: [], parameters: { maxTokens: 4096, audioProcessing: mode, ...(mode === 'transcription-required' ? { transcriptionModelConfigId: 'native-config' } : {}) } } } } })
        const prepared = await factory.prepare(target)
        const attachments = prepared.inputSnapshot.attachments as unknown as WorkflowTextGenerationAttachment[]
        expect(attachments).toEqual([expect.objectContaining({ kind: 'audio', contentHash, sizeBytes: bytes.length, processing: expect.objectContaining({ mode }) })])
        if (mode === 'transcription-required') expect(prepared.inputSnapshot.transcriptionDependencies).toEqual([expect.objectContaining({ inputId: attachments[0]!.inputId, runtimeBinding: expect.objectContaining({ modelConfigId: 'native-config', upstreamModel: 'gemini-3.1-pro-preview' }) })])
        const preview = await service.preview(target)
        expect(preview.diagnostics).toEqual([])
        const current = await store.workbench({ type: 'getStoryboardCell', input: { target } })
        const request = { commandId, target, expectedValueRevision: current.valueRevision, expectedDraftRevision: current.draftRevision, expectedContextToken: preview.contextToken }
        const started = await service.start(request); await host.waitForIdle()
        const result = await service.get({ commandId, target })
        expect(result, JSON.stringify(result)).toMatchObject({ state: 'succeeded', target })
        expect(result!.versionIds).toHaveLength(1)
        const run = await host.queries.requireRun(started.runId!)
        expect(run.owner).toEqual({ kind: 'storyboard', ...target })
        const version = await store.workbench({ type: 'getStoryboardVersion', input: { versionId: result!.versionIds[0]!, cellId: target.cellId } })
        expect(version?.text).toBe(mode === 'native' ? 'Native original understood.' : 'Generated only from speech.')
        const beforeReplay = submissions.length
        await service.start(request); await host.waitForIdle(); expect(submissions).toHaveLength(beforeReplay)
        receipts.push({ source, mode, runId: run.id, versionId: version!.versionId })
      }
    }
    const native = submissions.filter(submission => submission.url.includes('generativelanguage.googleapis.com'))
    const targetRequests = submissions.filter(submission => submission.url === 'https://fixture.invalid/v1/responses')
    expect(native).toHaveLength(4); expect(targetRequests).toHaveLength(3)
    for (const submission of native) {
      expect(submission.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-pro-preview:generateContent')
      const parts = submission.body.contents as { parts: { inline_data?: { mime_type: string; data: string } }[] }[]
      const originals = parts.flatMap(content => content.parts.flatMap(part => part.inline_data ? [part.inline_data] : []))
      expect(originals).toHaveLength(1); expect(originals[0]!.mime_type).toBe('audio/wav')
      const serializedBytes = Buffer.from(originals[0]!.data, 'base64')
      expect(serializedBytes.length).toBe(bytes.length); expect(hash(serializedBytes)).toBe(contentHash)
      expect(JSON.stringify(submission.body)).not.toContain(originalPath)
    }
    for (const submission of targetRequests) {
      expect(JSON.stringify(submission.body)).toContain(speech)
      expect(JSON.stringify(submission.body)).not.toContain(bytes.toString('base64'))
      expect(JSON.stringify(submission.body)).not.toContain('input_audio')
      expect(submission.body).not.toHaveProperty('temperature')
      expect(submission.body.max_output_tokens).toBe(4096)
    }
    const receiptDirectory = join(directory, 'generation-v2', 'audio-transcription-dependencies')
    const dependencyFiles = await readdir(receiptDirectory)
    expect(dependencyFiles).toHaveLength(1)
    expect(JSON.parse(await readFile(join(receiptDirectory, dependencyFiles[0]!), 'utf8'))).toMatchObject({ status: 'succeeded', modelConfigId: 'native-config', text: speech })
    expect(await store.workbench({ type: 'getStoryboardCell', input: { target: address(audio) } })).toEqual(adopted)
    expect(forbidden).not.toHaveBeenCalled()
    const output = resolve('../../output/generation-interaction-2026-10-29/text-audio'); await mkdir(output, { recursive: true })
    await writeFile(join(output, 'audio-sources-main-evidence.json'), JSON.stringify({ fixture: 'Main + SQLite + managed originals + native protocol serializer, simulated HTTP transport', originalSha256: contentHash, originalSizeBytes: bytes.length, nativeOriginalCalls: 3, transcriptionCalls: 1, dependentTextCalls: 3, sources: receipts, reusedDependency: true, cloudCalls: 0 }, null, 2))
  } finally {
    await service?.dispose(); await host.dispose(); await library.dispose(); await store.close()
    if (!resolve(directory).startsWith(root + sep)) throw Error('Unsafe fixture cleanup')
    await rm(directory, { recursive: true, force: true })
  }
}, 30_000)
