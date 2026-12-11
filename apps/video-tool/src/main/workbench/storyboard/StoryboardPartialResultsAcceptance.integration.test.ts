import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createDefaultProviderConfigurationV5, type VideoToolData } from '@hoodmagic/storage'
import sharp from 'sharp'
import { describe, expect, it, vi } from 'vitest'
import { createMainCoreImageProviderService } from '../../bootstrap/MainCoreImageProviderService'
import { activateImageProviderRuntimes } from '../../bootstrap/MainCoreImageRuntimeComposition'
import { createMainCoreModelDiscoveryReadinessResolver } from '../../bootstrap/MainCoreRuntimeSupport'
import { createMainProviderGenerationAdapterRegistry } from '../../bootstrap/MainProviderGenerationAdapterComposition'
import { createMainProviderModelDiscoveryService } from '../../bootstrap/MainProviderModelDiscoveryComposition'
import { CredentialStore } from '../../credentials/credentialStore'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { ImageArtifactMaterializer } from '../../features/generation/image/ImageArtifactMaterializer'
import { createMainImageExecutionConfiguration } from '../../features/generation/image/ImageGenerationRequestPreparerSnapshot'
import { ImageGenerationRuntime } from '../../features/generation/image/ImageGenerationRuntime'
import { ManagedImageInputStore } from '../../features/generation/image/ManagedImageInputStore'
import { registerImageGenerationRuntime } from '../../features/generation/image/registerImageGenerationRuntime'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ImageArtifactStore } from '../../images/imageArtifactStore'
import { ImageReferenceStagingService } from '../../images/imageReferenceStagingService'
import { ImageTaskCoordinator } from '../../images/imageTaskCoordinator'
import { ImageTaskEventBus } from '../../images/imageTaskEventBus'
import { createBuiltInModelSupportDescriptors, ModelSupportRegistry } from '../../media/discovery/ModelSupportRegistry'
import { ProviderInstallationService } from '../../media/installations/ProviderInstallationService'
import {
  MediaConfigurationV5Service,
  type ProviderConfigurationV5Catalog,
  type ProviderConfigurationV5CatalogStore,
} from '../../media/mediaConfigurationV5Service'
import { createBuiltInProviderCapabilityRegistryInput } from '../../media/registry/builtInProviderCapabilityRegistry'
import { createProviderCapabilityRegistry } from '../../media/registry/ProviderCapabilityRegistry'
import { VideoToolDataStore } from '../../videoToolDataStore'
import { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { StoryboardCellGenerationService } from './StoryboardCellGenerationService'
import {
  StoryboardCellInvocationFactory,
  type StoryboardInvocationDependencies,
} from './StoryboardCellInvocationFactory'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { StoryboardResultMaterializer } from './StoryboardResultMaterializer'
import type { StoryboardStoreCalls } from './StoryboardStoreContracts'

const required = <T>(value: T | undefined | null): T => {
  if (value === undefined || value === null) throw Error('Required fixture/result is missing')
  return value
}
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
describe('Storyboard SB18 actual image adapter partial materialization', () => {
  it('SB18 saves each valid image candidate, retains partial save failure and recovers without treating candidates as references', async () => {
    const root = join(process.cwd(), 'tmp', 'main-tests')
    await mkdir(root, { recursive: true })
    const directory = await mkdtemp(join(root, 'storyboard-image-transport-'))
    const upstreamModel = 'gpt-image-2'
    const dataPath = join(directory, 'data.json')
    const dataStore = new VideoToolDataStore(dataPath)
    const credentialStore = new CredentialStore({
      filePath: join(directory, 'credentials.json'),
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (value) => Buffer.from(`fixture:${value}`),
        decryptString: (value) => value.toString().replace(/^fixture:/u, ''),
      },
    })
    const catalogStore: ProviderConfigurationV5CatalogStore = {
      read: async () => (await dataStore.read()).providerConfigurationV5 ?? createDefaultProviderConfigurationV5(),
      transact: async (mutator) => {
        let next: ProviderConfigurationV5Catalog | undefined
        await dataStore.transact(async (data) => {
          next = await mutator(data.providerConfigurationV5 ?? createDefaultProviderConfigurationV5())
          return { ...data, providerConfigurationV5: next as NonNullable<VideoToolData['providerConfigurationV5']> }
        })
        if (!next) throw new Error('transaction did not commit')
        return next
      },
    }
    const runtimes = createMainProviderGenerationAdapterRegistry()
    const input = createBuiltInProviderCapabilityRegistryInput()
    const registry = createProviderCapabilityRegistry({
      ...input,
      runtimeAdapterRegistry: runtimes,
      runtimeAdapterRegistrations: runtimes.list(),
    })
    const modelSupports = createBuiltInModelSupportDescriptors(input.modelPresets)
    const configuration = new MediaConfigurationV5Service({
      catalogStore,
      credentialStore,
      registry,
      modelSupportDescriptors: modelSupports,
      modelDiscoveryReadinessResolver: createMainCoreModelDiscoveryReadinessResolver(dataStore),
    })

    const reference = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#cc4422' } })
      .png()
      .toBuffer()
    const output = await sharp({ create: { width: 1920, height: 1920, channels: 3, background: '#18a999' } })
      .png()
      .toBuffer()
    const output2 = await sharp({ create: { width: 1920, height: 1920, channels: 3, background: '#1822ee' } })
      .png()
      .toBuffer()
    const output3 = await sharp({ create: { width: 1920, height: 1920, channels: 3, background: '#cc22aa' } })
      .png()
      .toBuffer()
    const nextReference = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#4466cc' } })
      .png()
      .toBuffer()
    let releaseProvider = () => {}
    const providerPending = new Promise<void>((resolve) => {
      releaseProvider = resolve
    })
    let failThirdSave = true
    let materializationEntered = false
    let materializationPending: Promise<void> | undefined
    let releaseMaterialization = () => {}
    const holdMaterialization = () => {
      materializationEntered = false
      materializationPending = new Promise<void>((resolve) => {
        releaseMaterialization = () => { materializationPending = undefined; resolve() }
      })
    }
    const submissions: { url: string; form: FormData; authorization: string | null }[] = []
    // The sole provider boundary double: the concrete adapter constructs this HTTP request.
    const providerFetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
      if (!init?.method || init.method === 'GET') return Response.json({ data: [{ id: upstreamModel }] })
      expect(init.body).toBeInstanceOf(FormData)
      submissions.push({
        url: String(url),
        form: init.body as FormData,
        authorization: new Headers(init.headers).get('Authorization'),
      })
      await providerPending
      return Response.json({
        data: [output, output2, output3].map((bytes) => ({ b64_json: bytes.toString('base64') })),
      })
    })
    const provider = createMainCoreImageProviderService({
      dataStore,
      credentialStore,
      resolveRuntimeBinding: (id) => configuration.resolveRuntimeBinding(id, 'image'),
      generationAdapterRegistry: runtimes,
      providerFetch,
    })
    activateImageProviderRuntimes(runtimes, 'chat', provider)
    const discovery = createMainProviderModelDiscoveryService({
      getDataStore: () => dataStore,
      getMediaConfigurationV5Service: () => configuration,
      registry,
      modelSupportRegistry: new ModelSupportRegistry(modelSupports),
      createDefaultCatalog: createDefaultProviderConfigurationV5,
      providerFetch,
    })
    const facade = new ProviderInstallationService({
      mediaConfigurationV5Service: configuration,
      providerModelDiscoveryService: discovery,
    })
    const { registryFingerprint } = await facade.listProviderDefinitions()
    const installation = await facade.upsertProviderInstallation({
      registryFingerprint,
      providerDefinitionId: 'openai-compatible',
      connectionKind: 'official',
      displayName: 'Isolated image transport',
      url: 'https://api.openai.com/v1',
      apiKey: 'fixture-key',
    })
    const previewModels = await facade.previewProviderModels({ providerInstallationId: installation.id })
    const selected = previewModels.items.find((item) => item.upstreamModel === upstreamModel)
    if (!selected) throw Error('Reviewed image model missing')
    const added = await facade.addSelectedProviderModels({
      registryFingerprint,
      providerInstallationId: installation.id,
      previewToken: previewModels.previewToken,
      selectedModelIds: [selected.id],
    })
    const model = required(added.models[0])
    const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite'))
    const noCanvas = async (): Promise<never> => {
      throw Error('Storyboard must not invent a Canvas')
    }
    const host = new GenerationRuntimeHost({
      dataDirectory: directory,
      store,
      getWorkflow: noCanvas,
      getRuntimeCatalog: () => configuration.listRuntimeCatalog(),
      reconcileDelayMs: 0,
    })
    host.registerStoryboardOwnerGuard(new StoryboardGenerationOwnerGuard(store))
    const staging = new ImageReferenceStagingService({ directory: join(directory, 'references') })
    const coordinator = new ImageTaskCoordinator({
      dataStore,
      providerService: provider,
      stagingService: staging,
      artifactStore: new ImageArtifactStore({ directory: join(directory, 'artifacts') }),
      eventBus: new ImageTaskEventBus(),
    })
    const managed = new ManagedImageInputStore(directory)
    const imageMaterializer = new ImageArtifactMaterializer({ contentStore: managed })
    const resolveRuntimeBinding = async (id: string) =>
      createMainImageExecutionConfiguration(await configuration.resolveRuntimeBinding(id, 'image'))
    registerImageGenerationRuntime({
      host,
      coordinator,
      dataStore,
      readArtifact: (item) => readFile(item.filePath),
      staging,
      managedInputs: managed,
      artifactMaterializer: imageMaterializer,
      resolveRuntimeBinding,
    })
    const image = new ImageGenerationRuntime({
      host,
      getWorkflow: noCanvas,
      resolveRuntimeBinding,
      persistInput: async (input) => {
        if (input.kind !== 'bytes') throw Error('Only managed bytes are used in this fixture')
        return {
          kind: 'managed_input',
          ...(await managed.put(input.bytes, { expectedMimeType: input.expectedMimeType })),
        }
      },
    })
    activateImageProviderRuntimes(runtimes, 'canvas', image)
    const unavailable = async (): Promise<never> => {
      throw Error('No dialogs, cloud or other media are permitted')
    }
    const library = new WorkbenchLibraryService({
      dataDirectory: directory,
      store,
      readData: () => dataStore.read(),
      listCloudConnections: async () => [],
      listControlledArtifacts: async () => [],
      getTextItem: async () => undefined,
      dialog: { showOpenDialog: unavailable, showSaveDialog: unavailable, showMessageBox: unavailable },
      cloud: { headObject: unavailable, uploadFile: unavailable },
      fetchImpl: unavailable,
    })
    let service: StoryboardCellGenerationService | undefined
    try {
      const document = await store.workbench({
        type: 'createStoryboardBook',
        input: { commandId: 'create', title: 'Isolated image payload' },
      })
      const cell = document.cells.find(
        (item) => document.columns.find((column) => column.columnId === item.columnId)?.kind === 'image',
      )
      if (!cell) throw Error('Image fixture cell missing')
      const context = document.cells.find(
        (item) =>
          item.rowId === cell.rowId &&
          document.columns.find((column) => column.columnId === item.columnId)?.kind === 'text',
      )
      if (!context) throw Error('Text fixture cell missing')
      const target = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
      await library.initialize()
      const sourcePath = join(directory, 'reference.png')
      await writeFile(sourcePath, reference)
      const imported = await library.managed.importFile(sourcePath, { originalName: 'reference.png' })
      await store.workbench({
        type: 'attachStoryboardMedia',
        input: {
          commandId: 'attach',
          target,
          expectedValueRevision: 0,
          role: 'reference_image',
          version: {
            versionId: 'original-reference',
            cellId: cell.cellId,
            origin: 'import',
            createdAt: new Date().toISOString(),
            mediaSource: {
              contentId: imported.content.id,
              mediaKind: 'image',
              name: 'reference.png',
              availability: 'available',
              width: 64,
              height: 64,
            },
          },
        },
      })
      const attached = await store.workbench({ type: 'getStoryboardCell', input: { target } })
      if (attached.value.kind !== 'media') throw Error('Reference slot missing')
      const referenceSlotId = required(attached.value.slots[0]).slotId
      await store.workbench({
        type: 'applyStoryboardCommand',
        input: {
          commandId: 'defaults',
          clientId: 'fixture',
          bookId: cell.bookId,
          guard: { defaultsRevision: document.book.defaultsRevision },
          operation: {
            kind: 'setDefaults',
            defaults: { configuration: {}, imageModelConfigId: model.id },
            globalContext: 'Global atmosphere: rainy street.',
          },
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
            value: { kind: 'text', text: 'Adopted context: quiet footsteps.' },
          },
        },
      })
      await store.workbench({
        type: 'applyStoryboardCommand',
        input: {
          commandId: 'context-draft',
          clientId: 'fixture',
          bookId: cell.bookId,
          guard: { cells: [{ cellId: context.cellId, expectedDraftRevision: 0 }] },
          operation: {
            kind: 'saveCellDraft',
            cellId: context.cellId,
            draft: {
              prompt: 'UNADOPTED SECRET MUST NOT LEAK',
              parameters: {},
              contextSelections: [],
              mediaSelections: [],
            },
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
            draft: {
              modelConfigId: model.id,
              mode: 'image_to_image',
              prompt: 'Render the next shot.',
              parameters: { aspectRatio: '1:1', resolution: '2k', quality: 'high', outputFormat: 'png', count: 3 },
              contextSelections: [context.cellId],
              mediaSelections: [referenceSlotId],
            },
          },
        },
      })
      const dependencies = {
        store,
        library,
        image,
        text: {},
        catalog: () => configuration.listRuntimeCatalog(),
        resolveAudioBinding: unavailable,
        validateAudioReferences: unavailable,
      } as unknown as StoryboardInvocationDependencies
      const factory = new StoryboardCellInvocationFactory(dependencies)
      const materializer = new StoryboardResultMaterializer({
        host,
        library,
        audio: {} as ConstructorParameters<typeof StoryboardResultMaterializer>[0]['audio'],
        readImage: async (artifact) => {
          if (artifact.outputIndex === 0 && materializationPending) {
            materializationEntered = true
            await materializationPending
          }
          if (artifact.outputIndex === 2 && failThirdSave) throw Error('Isolated third-original save fault')
          return imageMaterializer.readArtifact(artifact)
        },
      })
      const storeCalls = vi.spyOn(store, 'workbench')
      service = new StoryboardCellGenerationService({
        store,
        host,
        prepare: (address) => factory.prepare(address),
        changed: () => {},
        adopted: () => {},
        materialize: (run, artifact) => materializer.materialize(run, artifact),
      })
      const preview = await service.preview(target)
      expect(preview.diagnostics).toEqual([])
      expect(submissions).toHaveLength(0)
      const before = await store.workbench({ type: 'getStoryboardCell', input: { target } })
      expect(before.value).toMatchObject({
        kind: 'media',
        slots: [{ role: 'reference_image', selectedVersionId: 'original-reference' }],
      })
      const request = {
        commandId: 'cell-image',
        target,
        expectedValueRevision: before.valueRevision,
        expectedDraftRevision: before.draftRevision,
        expectedContextToken: preview.contextToken,
      }
      const accepted = await service.start(request)
      await vi.waitFor(() => expect(submissions).toHaveLength(1), { timeout: 10000 })
      const nextSourcePath = join(directory, 'new-live-reference.png')
      await writeFile(nextSourcePath, nextReference)
      const nextImported = await library.managed.importFile(nextSourcePath, { originalName: 'new-live-reference.png' })
      await store.workbench({
        type: 'attachStoryboardMedia',
        input: {
          commandId: 'replace-media-while-generating',
          target,
          expectedValueRevision: before.valueRevision,
          role: 'reference_image',
          slotId: referenceSlotId,
          version: {
            versionId: 'new-live-reference',
            cellId: cell.cellId,
            origin: 'import',
            createdAt: new Date().toISOString(),
            mediaSource: {
              contentId: nextImported.content.id,
              mediaKind: 'image',
              name: 'new-live-reference.png',
              availability: 'available',
              width: 64,
              height: 64,
            },
          },
        },
      })
      await store.workbench({
        type: 'applyStoryboardCommand',
        input: {
          commandId: 'new-image-draft-while-generating',
          clientId: 'fixture',
          bookId: target.bookId,
          guard: { cells: [{ cellId: target.cellId, expectedDraftRevision: before.draftRevision }] },
          operation: {
            kind: 'saveCellDraft',
            cellId: target.cellId,
            draft: { ...before.draft, prompt: 'NEXT IMAGE PROMPT ONLY' },
          },
        },
      })
      const editedWhileRunning = await store.workbench({ type: 'getStoryboardCell', input: { target } })
      holdMaterialization()
      releaseProvider()
      await vi.waitFor(() => expect(materializationEntered).toBe(true), { timeout: 15000 })
      // Listing is deliberately passive: it must not drive or await the blocked local save.
      const blocked = await Promise.all(Array.from({ length: 3 }, () => required(service).list(target)))
      for (const views of blocked) expect(views).toMatchObject([{
        commandId: request.commandId, runId: accepted.runId, state: 'materialization_pending', versionIds: [],
      }])
      expect((await store.workbench({ type: 'getStoryboardGenerationRecord', input: { commandId: request.commandId, target } }))?.view.state).toBe('materialization_pending')
      expect(submissions).toHaveLength(1)
      releaseMaterialization()
      await vi.waitFor(
        async () => {
          await host.waitForIdle()
          expect((await required(service).get({ commandId: request.commandId, target }))?.state).toBe(
            'materialization_pending',
          )
        },
        { timeout: 15000 },
      )
      const result = await service.get({ commandId: request.commandId, target })
      const run = await host.queries.requireRun(required(accepted.runId))
      expect(run.owner).toEqual({ kind: 'storyboard', ...target })
      expect(run.inputSnapshot).toMatchObject({
        mode: {
          type: 'image_to_image',
          input: {
            kind: 'managed_input',
            contentHash: sha256(reference),
            contentIdentity: 'sha256:' + sha256(reference),
          },
        },
      })
      expect(submissions).toHaveLength(1)
      const sent = required(submissions[0])
      expect(new URL(sent.url).pathname).toBe('/v1/images/edits')
      expect(sent.authorization).toBe('Bearer fixture-key')
      expect(
        Object.fromEntries([...sent.form.entries()].filter(([, value]) => typeof value === 'string')),
      ).toMatchObject({
        model: upstreamModel,
        prompt: 'Global atmosphere: rainy street.\n\nAdopted context: quiet footsteps.\n\nRender the next shot.',
        size: '1920x1920',
        quality: 'high',
        output_format: 'png',
        n: '3',
      })
      const files = [...sent.form.entries()].filter(([, value]) => typeof value !== 'string')
      expect(files).toHaveLength(1)
      expect(required(files[0])[0]).toMatch(/^image(?:\[\])?$/)
      const sentBytes = Buffer.from(await (required(files[0])[1] as Blob).arrayBuffer())
      expect(sha256(sentBytes)).toBe(imported.content.sha256)
      expect(sentBytes).toEqual(reference)
      expect(result).toMatchObject({ state: 'materialization_pending', errorCode: 'storyboard_result_save_pending' })
      expect(result?.versionIds).toHaveLength(2)
      const artifacts = await host.queries.getArtifacts(run.id)
      expect(artifacts).toHaveLength(3)
      expect(new Set(artifacts.map((artifact) => artifact.contentIdentity)).size).toBe(3)
      const candidateBytes = []
      for (const id of required(result).versionIds) {
        const savedVersion = await store.workbench({
          type: 'getStoryboardVersion',
          input: { versionId: id, cellId: cell.cellId },
        })
        const savedOriginal = await library.managed.resolve(required(required(savedVersion).mediaSource).contentId)
        candidateBytes.push(sha256(await readFile(savedOriginal.filePath)))
      }
      expect(candidateBytes.sort()).toEqual([sha256(output), sha256(output2)].sort())
      const afterCandidates = await factory.prepare(target)
      expect(afterCandidates.inputSnapshot.mode).toMatchObject({ input: { contentHash: sha256(nextReference) } })
      expect(afterCandidates.inputSnapshot.mode).not.toHaveProperty('additionalInputs')
      expect(afterCandidates.contentIds).toEqual([nextImported.content.id])
      failThirdSave = false
      holdMaterialization()
      const recovery = service.recover({ commandId: request.commandId, target })
      await vi.waitFor(() => expect(materializationEntered).toBe(true))
      for (const views of await Promise.all(Array.from({ length: 3 }, () => required(service).list(target)))) {
        expect(views).toMatchObject([{
          commandId: request.commandId, runId: run.id, state: 'materialization_pending',
          errorCode: 'storyboard_result_save_pending', versionIds: required(result).versionIds,
        }])
      }
      expect(submissions).toHaveLength(1)
      releaseMaterialization()
      const recovered = await recovery
      expect(recovered).toMatchObject({ commandId: request.commandId, runId: run.id, state: 'succeeded' })
      expect(recovered).not.toHaveProperty('errorCode')
      expect(recovered.versionIds).toHaveLength(3)
      expect(recovered.versionIds.slice(0, 2)).toEqual(required(result).versionIds)
      const recoveredVersions = await Promise.all(recovered.versionIds.map((versionId) => store.workbench({
        type: 'getStoryboardVersion', input: { versionId, cellId: cell.cellId },
      })))
      expect(recoveredVersions.map((version) => required(version).sourceArtifactId).sort()).toEqual(artifacts.map((artifact) => artifact.id).sort())
      const recoveredHashes = []
      for (const version of recoveredVersions) {
        expect(version).toMatchObject({ cellId: cell.cellId, sourceRunId: run.id, frozenInputId: request.commandId })
        const original = await library.managed.resolve(required(required(version).mediaSource).contentId)
        const hash = sha256(await readFile(original.filePath))
        expect(artifacts.find((artifact) => artifact.id === version?.sourceArtifactId)?.contentIdentity).toBe(`sha256:${hash}`)
        recoveredHashes.push(hash)
      }
      expect(recoveredHashes.sort()).toEqual([output, output2, output3].map(sha256).sort())
      // Observe each candidate transaction receipt, including the interval before the service's follow-up update.
      let partialCommits = 0, completeCommits = 0
      for (const [index, call] of storeCalls.mock.calls.entries()) {
        if (call[0].type !== 'recordStoryboardCandidates') continue
        const returned = required(storeCalls.mock.results[index])
        expect(returned.type).toBe('return')
        // The checked command discriminator identifies this generic spy result's exact store contract.
        const saved = await returned.value as StoryboardStoreCalls['recordStoryboardCandidates']['result']
        if (saved.view.versionIds.length === 2) {
          partialCommits++
          expect(saved).toMatchObject({ view: { state: 'materialization_pending', errorCode: 'storyboard_result_save_pending', versionIds: required(result).versionIds } })
        } else {
          completeCommits++
          expect(saved).toMatchObject({ view: { state: 'succeeded', versionIds: recovered.versionIds } })
          expect(saved).not.toHaveProperty('view.errorCode')
        }
      }
      expect(partialCommits).toBeGreaterThan(0)
      expect(completeCommits).toBeGreaterThan(0)
      expect(submissions).toHaveLength(1)
      const version = await store.workbench({
        type: 'getStoryboardVersion',
        input: { versionId: required(required(result).versionIds[0]), cellId: cell.cellId },
      })
      expect(version).toMatchObject({
        cellId: cell.cellId,
        sourceRunId: run.id,
        frozenInputId: run.commandId,
        mediaSource: { mediaKind: 'image' },
      })
      const original = await library.managed.resolve(required(required(version).mediaSource).contentId)
      expect(await readFile(original.filePath)).toEqual(output)
      // The newer media and draft survive all late outputs and a later save recovery.
      const finalCell = await store.workbench({ type: 'getStoryboardCell', input: { target } })
      expect(finalCell.value).toEqual(editedWhileRunning.value)
      expect(finalCell.draft).toEqual(editedWhileRunning.draft)
      expect(finalCell.draft.prompt).toBe('NEXT IMAGE PROMPT ONLY')
      await service.start(request)
      await host.waitForIdle()
      expect(submissions).toHaveLength(1)
      expect(JSON.stringify(run)).not.toContain('fixture-key')
    } finally {
      releaseMaterialization()
      releaseProvider()
      await service?.dispose()
      await host.dispose()
      await coordinator.dispose()
      await library.dispose()
      await store.close()
      await rm(directory, { recursive: true, force: true })
    }
  }, 30000)
})
