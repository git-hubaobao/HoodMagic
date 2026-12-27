import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import { sanitizeStoryboardOverrides } from '@hoodmagic/video-core'
import type {
  StoryboardApi,
  StoryboardChangedEvent,
  StoryboardGenerationView,
} from '../../../shared/workbench/storyboardContracts'
import { StoryboardInputError, storyboardIdentity, storyboardRecord } from '../../../shared/workbench/storyboardValidation'
import { managedContentUrl } from '../library/ManagedContentStore'
import type { AudioArtifactStore } from '../../features/generation/audio/AudioArtifactStore'
import type { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { submitStoryboardCanvasIntent, type StoryboardCanvasIntentDependencies } from '../../workflows/StoryboardCanvasIntent'
import { prepareStoryboardCanvasReferences } from './StoryboardCanvasReferences'
import { StoryboardCellGenerationService } from './StoryboardCellGenerationService'
import { StoryboardCoverService } from './StoryboardCoverService'
import type { AudioSharedExecutionServices } from '../../features/generation/audio/audioGenerationComposition'
import {
  StoryboardCellInvocationFactory,
  type StoryboardInvocationDependencies,
} from './StoryboardCellInvocationFactory'
import { StoryboardDependencyIndex } from './StoryboardDependencyIndex'
import { StoryboardDocumentService } from './StoryboardDocumentService'
import { StoryboardGenerationOwnerGuard } from './StoryboardGenerationOwnerGuard'
import { StoryboardMediaService } from './StoryboardMediaService'
import { StoryboardPackageService } from './StoryboardPackageService'
import { StoryboardExcelExportService } from './StoryboardExcelExportService'
import { StoryboardResultMaterializer } from './StoryboardResultMaterializer'
import { StoryboardShotCompiler } from './StoryboardShotCompiler'
import { createStoryboardShotModelValidator } from './StoryboardShotModelValidator'
import { StoryboardVersionRetryService } from './StoryboardVersionRetryService'
import { freezeCanvasStoryboardReference } from './StoryboardCanvasReferenceOriginals'

export class StoryboardRuntime {
  private readonly cover: StoryboardCoverService | undefined
  readonly dependencies = new StoryboardDependencyIndex()
  async assertRunAvailable(run: GenerationRun): Promise<void> {
    const validation = await new StoryboardGenerationOwnerGuard(this.d.store, this.d.resolveVideoBinding).validateRun(run)
    if (!validation.ok) throw Object.assign(new Error(validation.error.message), { audioRunError: validation.error })
  }
  private readonly cleanup = new Set<() => void>()
  registerCleanup(cleanup: () => void): void {
    this.cleanup.add(cleanup)
  }
  readonly documents: StoryboardDocumentService
  readonly media: StoryboardMediaService
  readonly compiler: StoryboardShotCompiler
  readonly generations: StoryboardCellGenerationService
  readonly api: StoryboardApi
  private readonly changes = new Set<(event: StoryboardChangedEvent) => void>()
  private readonly generationChanges = new Set<(event: StoryboardGenerationView) => void>()
  private canvas:
    | Pick<
        StoryboardApi,
        | 'createStoryboardOnCanvas'
        | 'addStoryboardToCanvas'
        | 'detachStoryboardInput'
        | 'previewCanvasStoryboardInput'
        | 'listCanvasStoryboardSnapshots'
      >
    | undefined
  registerCanvasApi(
    api: Pick<
      StoryboardApi,
      | 'createStoryboardOnCanvas'
      | 'addStoryboardToCanvas'
      | 'detachStoryboardInput'
      | 'previewCanvasStoryboardInput'
      | 'listCanvasStoryboardSnapshots'
    >,
  ): void {
    this.canvas = api
  }
  private canvasIntents?: StoryboardCanvasIntentDependencies
  registerCanvasIntents(dependencies: StoryboardCanvasIntentDependencies): void {
    this.canvasIntents = dependencies
  }
  private canvasRecovery: (() => Promise<void>) | undefined
  registerCanvasRecovery(recover: () => Promise<void>): void { this.canvasRecovery = recover }
  private initialization: Promise<void> | undefined
  private canvasBookPurgeGuard: (<T>(bookId: string, action: () => Promise<T>) => Promise<T>) | undefined
  registerCanvasBookPurgeGuard(guard: <T>(bookId: string, action: () => Promise<T>) => Promise<T>): void { this.canvasBookPurgeGuard=guard }
  readStoryboardWorkspaceData() { return this.d.library.dependencies.readData() }
  freezeCanvasReference(reference: import('@hoodmagic/video-core').GenerationInputSnapshot['references'][number], asset?: import('@hoodmagic/video-core').AssetItem) {
    return freezeCanvasStoryboardReference(reference, asset, this.d.library, this.media)
  }
  constructor(
    private readonly d: StoryboardInvocationDependencies & {
      host: GenerationRuntimeHost
      audioArtifacts: AudioArtifactStore
      audioShared?: AudioSharedExecutionServices
      readImage(artifact: GenerationArtifact): Promise<Uint8Array>
      readVideo?(artifact: GenerationArtifact): Promise<import('../../features/generation/video/VideoArtifactMaterializer').MaterializedVideoArtifactFile | undefined>
      reportFailure?(code: string): void
    },
  ) {
    const changed = (event: StoryboardChangedEvent) => {
      const affectedCanvasTargets = this.dependencies
        .invalidate(event)
        .map(({ workflowId, nodeId }) => ({ workflowId, nodeId }))
      for (const listener of this.changes) listener({ ...event, affectedCanvasTargets })
    }
    this.documents = new StoryboardDocumentService(d.store, changed, {
      resolveCover: async source=>{
        try {
          const {content}=await d.library.managed.resolve(source.contentId)
          if((content.contentKind!=='image'&&content.contentKind!=='video')||content.contentKind!==source.mediaKind)return undefined
          return {...source,availability:'available',previewUrl:managedContentUrl(source.contentId)}
        } catch(error) { if(['content_missing','ENOENT'].includes((error as {code?:string}).code??''))return undefined;throw error }
      },
      withPurgeGuard: (bookId,action)=>{
        if(!this.canvasBookPurgeGuard)throw new StoryboardInputError('storyboard_purge_canvas_unverified','Canvas references cannot currently be checked. Retry after Canvas initialization.')
        return this.canvasBookPurgeGuard(bookId,action)
      },
    })
    this.media = new StoryboardMediaService(d.store, d.library, (receipt) => this.documents.publish(receipt))
    this.compiler = new StoryboardShotCompiler({
      getVersion: (versionId) => d.store.workbench({ type: 'getStoryboardVersion', input: { versionId } }),
      resolveOriginal: (contentId) => this.media.original(contentId),
      validateModel: createStoryboardShotModelValidator(d.catalog),
    })
    const factory = new StoryboardCellInvocationFactory(d),
      materializer = new StoryboardResultMaterializer({
        library: d.library,
        host: d.host,
        audio: d.audioArtifacts,
        readImage: d.readImage,
        ...(d.readVideo ? { readVideo: d.readVideo } : {}),
      })
    this.cover = d.audioShared ? new StoryboardCoverService({ store: d.store, factory, shared: d.audioShared, ...(d.reportFailure ? { reportFailure: d.reportFailure } : {}) }) : undefined
    d.host.registerStoryboardOwnerGuard(new StoryboardGenerationOwnerGuard(d.store, d.resolveVideoBinding))
    this.generations = new StoryboardCellGenerationService({
      store: d.store,
      host: d.host,
      prepare: (target) => factory.prepare(target),
      submitCanvas: submission => {
        if (!this.canvasIntents) throw new StoryboardInputError('storyboard_canvas_unavailable', 'No authoritative board is available for this cell.')
        return submitStoryboardCanvasIntent(this.canvasIntents, submission, recipe => prepareStoryboardCanvasReferences(d.library, recipe))
      },
      bindForSubmission: (command, canvas) => this.cover ? this.cover.bindForSubmission(command, canvas) : command.inputSnapshot.coverPreparationOperationId === undefined ? Promise.resolve() : Promise.reject(new StoryboardInputError('storyboard_cover_unavailable', 'Cover preprocessing is unavailable.')),
      materialize: (run, artifact, record) => materializer.materialize(run, artifact, record),
      changed: (event) => {
        for (const listener of this.generationChanges) listener(event)
      },
      adopted: (receipt) => this.documents.publish(receipt),
      ...(d.reportFailure ? { reportFailure: d.reportFailure } : {}),
    })
    const packages = new StoryboardPackageService(d.store, d.library)
    const excel = new StoryboardExcelExportService(d.store, d.library)
    const history = new StoryboardVersionRetryService(d, this.generations)
    this.api = {
      prepareStoryboardCover: request => this.cover ? this.cover.prepare(request) : Promise.reject(new StoryboardInputError('storyboard_cover_unavailable', 'Cover preprocessing is unavailable.')),
      importStoryboardPackage: packages.import,
      exportStoryboardPackage: packages.export,
      exportStoryboardExcel: excel.export,
      importStoryboardDraftReference: this.media.importDraftReference,
      attachStoryboardDraftLibrarySelection: this.media.attachDraftLibrary,
      getStoryboardDraftReferencePreviews: this.media.draftReferencePreviews,
      getStoryboardDocumentReferenceText: this.media.documentReferenceText,
      listCanvasStoryboardSnapshots: (input) => {
        if (!this.canvas) throw new Error('Storyboard Canvas service is unavailable.')
        return this.canvas.listCanvasStoryboardSnapshots(input)
      },
      previewCanvasStoryboardInput: (input) => {
        if (!this.canvas) throw new Error('Storyboard Canvas service is unavailable.')
        return this.canvas.previewCanvasStoryboardInput(input)
      },
      getStoryboardCellPreviews: this.media.previews,
      createStoryboardOnCanvas: (input) => {
        if (!this.canvas) throw new Error('Storyboard Canvas service is unavailable.')
        return this.canvas.createStoryboardOnCanvas(input)
      },
      addStoryboardToCanvas: (input) => {
        if (!this.canvas) throw new Error('Storyboard Canvas service is unavailable.')
        return this.canvas.addStoryboardToCanvas(input)
      },
      detachStoryboardInput: (input) => {
        if (!this.canvas) throw new Error('Storyboard Canvas service is unavailable.')
        return this.canvas.detachStoryboardInput(input)
      },
      listStoryboardBooks: this.documents.list,
      getStoryboardBook: this.documents.get,
      createStoryboardBook: this.documents.create,
      duplicateStoryboardBook: this.documents.duplicate,
      trashStoryboardBook: this.documents.trash,
      purgeStoryboardBook: this.documents.purge,
      applyStoryboardCommand: this.documents.apply,
      getStoryboardSheetWindow: (input) => d.store.workbench({ type: 'getStoryboardSheetWindow', input }),
      listStoryboardCellVersions: (input) => d.store.workbench({ type: 'listStoryboardCellVersions', input }),
      undoStoryboardCommand: this.documents.undo,
      redoStoryboardCommand: this.documents.redo,
      listStoryboardCheckpoints: (bookId) =>
        d.store.workbench({ type: 'listStoryboardCheckpoints', input: { bookId: storyboardIdentity(bookId) } }),
      restoreStoryboardCheckpoint: this.documents.restoreCheckpoint,
      getStoryboardViewPreferences: (input) => d.store.workbench({ type: 'getStoryboardViewPreferences', input }),
      saveStoryboardViewPreferences: (input) => d.store.workbench({ type: 'saveStoryboardViewPreferences', input }),
      previewStoryboardShot: async (input) => {
        storyboardRecord(input, ['bookId', 'rowId', 'overrides'])
        const overrides = input.overrides === undefined ? {} : sanitizeStoryboardOverrides(input.overrides)
        if (!overrides) throw new StoryboardInputError('storyboard_input_invalid', 'Shot overrides contain unsupported fields or values.')
        return this.compiler.previewShot(
          await this.documents.get(storyboardIdentity(input.bookId)),
          storyboardIdentity(input.rowId),
          overrides,
        )
      },
      previewStoryboardVersionRetry: history.preview,
      retryStoryboardCellVersion: history.retry,
      previewStoryboardCellGeneration: this.generations.preview,
      startStoryboardCellGeneration: this.generations.start,
      listStoryboardBookGenerations: this.generations.listBook,
      listStoryboardCellGenerations: this.generations.list,
      getStoryboardGeneration: this.generations.get,
      cancelStoryboardGeneration: this.generations.cancel,
      recoverStoryboardMaterialization: this.generations.recover,
      importStoryboardCellMedia: this.media.import,
      attachStoryboardLibrarySelection: this.media.attachLibrary,
      attachStoryboardDirectorExport: this.media.attachDirector,
      onStoryboardChanged: (listener) => {
        this.changes.add(listener)
        return () => {
          this.changes.delete(listener)
        }
      },
      onStoryboardGenerationChanged: (listener) => {
        this.generationChanges.add(listener)
        return () => {
          this.generationChanges.delete(listener)
        }
      },
    }
  }
  initialize(): Promise<void> {
    this.initialization ??= this.d.library
      .initialize()
      .then(() => this.canvasRecovery?.())
      .then(() => this.cover?.initialize())
      .then(() => this.generations.initialize())
      .catch((error: unknown) => {
        this.initialization = undefined
        throw error
      })
    return this.initialization
  }
  async dispose(): Promise<void> {
    await this.cover?.dispose()
    await this.generations.dispose()
    for (const cleanup of this.cleanup) cleanup()
    this.cleanup.clear()
    this.dependencies.clear()
    this.changes.clear()
    this.generationChanges.clear()
  }
}
