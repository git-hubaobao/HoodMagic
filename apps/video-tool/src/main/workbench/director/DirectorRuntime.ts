import { SolidFiles } from './SolidFiles'
import { buildSolidModel } from './SolidModel'
import { chooseDirectorProp, chooseDeskFiles, saveDeskMedia } from './DirectorPropPicker'
import { exportDirectorKeyframeSet } from './DirectorKeyframeExport'
import { randomUUID } from 'node:crypto'
import type { DirectorApi, DirectorReferenceTarget } from '../../../shared/workbench/director'
import { DirectorInputError, directorOperationId } from '../../../shared/workbench/directorValidation'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { DirectorExportCoordinator, directorExportOperationId } from './DirectorExportCoordinator'
import { DirectorSceneService } from './DirectorSceneService'
import { DirectorTextureService } from './DirectorTextures'
import { DirectorRenderWindow } from './DirectorRenderWindow'
import { createDirectorRenderExecution, type DirectorRenderExecution } from './DirectorRenderPipeline'

export type DirectorRuntimeDependencies = Readonly<{
  dataDirectory: string; mainModuleDirectory: string; developmentRendererUrl?: string
  store: WorkbenchStorePort; library: WorkbenchLibraryService
  attach(request: DirectorReferenceTarget): ReturnType<DirectorApi['attachDirectorExport']>
  stageOutput?: DirectorApi['directorStageOutput']
  prepareCanvasAsset?(exportId: string): Promise<{ assetId: string }>
  guardPurge?<T>(id: string, action: () => Promise<T>): Promise<T>
  libraryChanged(): void
  recoverReferences?(): Promise<void>
  reportFailure?(code: string): void
  render?: DirectorRenderExecution
}>

export class DirectorRuntime {
  readonly scenes: DirectorSceneService
  readonly textures: DirectorTextureService
  readonly exports: DirectorExportCoordinator
  readonly api: DirectorApi
  private readonly listeners = new Set<(sceneId: string) => void>()
  private readonly pending = new Set<Promise<unknown>>()
  private initialization: Promise<void> | undefined
  private closing = false
  private readonly keyframeAbort = new AbortController()
  private readonly keyframeRequests = new Map<string, { fingerprint: string; promise: Promise<{ cancelled: boolean; count: number }> }>()
  constructor(private readonly dependencies: DirectorRuntimeDependencies) {
    const changed = (sceneId: string) => { for (const listener of this.listeners) { try { listener(sceneId) } catch { dependencies.reportFailure?.('director_listener_failed') } } }
    this.scenes = new DirectorSceneService(dependencies.store, changed)
    this.textures = new DirectorTextureService(dependencies.store, dependencies.library.managed, dependencies.library.sources)
    const rawRender = dependencies.render ?? createDirectorRenderExecution({ createFrames: (snapshot, signal) => DirectorRenderWindow.open({
      jobId: `render-${randomUUID()}`, snapshot, mainModuleDirectory: dependencies.mainModuleDirectory,
      ...(dependencies.developmentRendererUrl ? { developmentRendererUrl: dependencies.developmentRendererUrl } : {}),
      readTexture: (asset) => this.textures.read(asset), signal,
    }) })
    let renderGate: Promise<unknown> = Promise.resolve()
    const render: DirectorRenderExecution = (...args) => { const task = renderGate.catch(() => {}).then(() => rawRender(...args)); renderGate = task; return task }
    this.exports = new DirectorExportCoordinator({ dataDirectory: dependencies.dataDirectory, store: dependencies.store, managed: dependencies.library.managed, render,
      verifyTextures: (snapshot) => this.textures.verify(snapshot), changed, libraryChanged: dependencies.libraryChanged,
      ...(dependencies.reportFailure ? { reportFailure: dependencies.reportFailure } : {}),
    })
    const exportKeyframes: DirectorApi['exportDirectorKeyframes'] = (request) => this.call(async () => {
      const fingerprint = JSON.stringify(request), previous = this.keyframeRequests.get(request.operationId)
      if (previous) { if (previous.fingerprint !== fingerprint) throw new DirectorInputError('director_operation_conflict', 'The keyframe operation has different input.'); return previous.promise }
      const task = this.scenes.get(request.sceneId).then((scene) => exportDirectorKeyframeSet({ scene, request, render, dataDirectory: dependencies.dataDirectory, signal: this.keyframeAbort.signal }))
      this.keyframeRequests.set(request.operationId, { fingerprint, promise: task }); return task
    })
    const solids = new SolidFiles(dependencies.dataDirectory)
    this.api = Object.freeze<DirectorApi>({
      listDirectorScenes: (request) => this.call(() => this.scenes.list(request)),
      getDirectorScene: (sceneId) => this.call(() => this.scenes.get(sceneId)),
      createDirectorScene: (request) => this.call(() => this.scenes.create(request)),
      saveDirectorScene: (request) => this.call(() => this.scenes.save(request)),
      purgeDirectorScene: request => this.call(async () => {
        if (!dependencies.guardPurge) throw new DirectorInputError('director_purge_unverified', 'Canvas unavailable.')
        return dependencies.guardPurge(request.sceneId, async () => {
          const result = await dependencies.store.workbench({ type:'purgeDirectorScene', input: request })
          changed(result.sceneId)
          return result
        })
      }),
      trashDirectorScene: (request) => this.call(() => this.scenes.trash(request)),
      listDirectorRecoveries: (sceneId) => this.call(() => this.scenes.recoveries(sceneId)),
      checkpointDirectorScene: (request) => this.call(() => this.scenes.checkpoint(request)),
      restoreDirectorRecovery: (request) => this.call(() => this.scenes.restoreRecovery(request)),
      discardDirectorRecovery: (request) => this.call(() => this.scenes.discardRecovery(request)),
      listDirectorVersions: (sceneId) => this.call(() => this.scenes.versions(sceneId)),
      restoreDirectorVersion: (request) => this.call(() => this.scenes.restoreVersion(request)),
      saveDeskMedia:input=>this.call(()=>saveDeskMedia(this.scenes,input)),
      pickSolidAsset: () => this.call(() => solids.pick()),
      exportSolid: request => this.call(() => solids.export(request)),
      buildSolidModel: request => this.call(() => buildSolidModel(request, solids)),
      chooseDeskFiles: request => this.call(() => chooseDeskFiles(this.scenes,request)),
      chooseDirectorProp: request => this.call(() => chooseDirectorProp(this.scenes,request)),
      importDirectorTexture: (request) => this.call(() => this.textures.import(request)),
      readDirectorTexture: (asset) => this.call(() => this.textures.read(asset)),
      exportDirectorKeyframes: exportKeyframes,
      startDirectorExport: (request) => this.call(() => this.exports.start(request)),
      getDirectorExport: (id) => this.call(() => this.exports.get(id)),
      listDirectorExports: (sceneId) => this.call(() => this.exports.list(sceneId)),
      cancelDirectorExport: (id) => this.call(() => this.exports.cancel(id)),
      retryDirectorExport: (request) => this.call(() => this.exports.retry(request)),
      exportDirectorOriginal: (id) => this.call(() => this.exportOriginal(id)),
      openDirectorExportScene: (id) => this.call(() => this.scenes.openExportSource(id)),
      copyDirectorExportScene: (request) => this.call(() => this.scenes.copyExportSource(request)),
      attachDirectorExport: (request) => this.call(() => dependencies.attach(request)),
      lookupDirectorRender: id => this.call(() => this.exports.get(directorExportOperationId(id))),
      directorStageOutput: request => this.call(async () => {
        if (!dependencies.stageOutput) throw new DirectorInputError('director_target_missing', 'Canvas unavailable.')
        return dependencies.stageOutput(request)
      }),
      prepareDirectorCanvasAsset: (id) => this.call(() => {
        if (!dependencies.prepareCanvasAsset) throw new DirectorInputError('director_output_unavailable', 'Canvas body import is unavailable.')
        return dependencies.prepareCanvasAsset(id)
      }),
      onDirectorChanged: (listener) => this.subscribe(listener),
    })
  }
  initialize(): Promise<void> {
    if (this.closing) return Promise.reject(new DirectorInputError('director_runtime_closing', 'The director is closing.'))
    this.initialization ??= this.dependencies.library.initialize()
      .then(() => this.dependencies.store.workbench({ type: 'recoverDirectorTextureImports', input: {} }))
      .then(() => this.exports.initialize()).then(() => this.dependencies.recoverReferences?.())
    return this.initialization
  }
  subscribe(listener: (sceneId: string) => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  async dispose(): Promise<void> {
    this.closing = true; this.keyframeAbort.abort()
    await this.initialization?.catch(() => {})
    await this.exports.dispose()
    await Promise.allSettled([...this.pending])
    this.listeners.clear()
  }
  private call<T>(action: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new DirectorInputError('director_runtime_closing', 'The director is closing.'))
    const task = this.initialize().then(() => { if (this.closing) throw new DirectorInputError('director_runtime_closing', 'The director is closing.'); return action() })
    this.pending.add(task)
    void task.finally(() => { this.pending.delete(task) }).catch(() => {})
    return task
  }
  private async exportOriginal(exportId: string): Promise<{ cancelled: boolean }> {
    directorOperationId(exportId)
    const entry = await this.dependencies.store.workbench({ type: 'findSource', input: { source: { kind: 'director_export', exportId } } })
    const placement = entry?.placements.find((placement) => placement.scope.kind === 'local' && !placement.deletedAt)
    if (!entry || !placement) throw new DirectorInputError('director_output_unavailable', 'The original export is unavailable in the library.')
    return this.dependencies.library.exportOriginal(entry.entry.id, placement.id)
  }
}
