import { createHash, randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import type { Dialog } from 'electron'
import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import type { CreateLibraryTextRequest, LibraryEntry, LibraryImportBatch, LibraryImportFilesRequest, LibraryImportRequest, LibraryImportTarget, LibraryListQuery, LibraryMutation, LibraryRuntimeStatus, LibraryScope } from '../../../shared/workbench/libraryContracts'
import { libraryIdentity, libraryName, libraryRecord, libraryScope, libraryScopeKey, parseLibraryListQuery, parseLibraryMutation, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { ObjectStorageService } from '../../services/objectStorage/objectStorageService'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchOperation, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { DurableLibraryBatches } from './DurableLibraryBatches'
import { LibrarySelectionAdmission, type GrantedLibraryFile } from './LibrarySelectionAdmission'
import { ManagedContentStore, managedContentUrl, MAX_WORKBENCH_TEXT_BYTES } from './ManagedContentStore'
import { libraryConnectionFingerprint, WorkbenchLibraryItemProcessor } from './WorkbenchLibraryItemProcessor'
import { WorkbenchLibrarySources, type LibrarySourceDependencies } from './WorkbenchLibrarySources'
import { exportWorkbenchOriginal, type OriginalExportSource } from './WorkbenchOriginalExport'
import type { LibraryThumbnailLocator } from '../../../shared/workbench/libraryThumbnailLocator'
import { prepareLibraryAsset } from './WorkbenchLibraryAssetSelection'
import type { VideoToolData } from '@hoodmagic/storage'
import type { LibraryOriginalSelection } from '../../../shared/workbench/libraryContracts'
import { withContentPublication } from '../../persistence/ContentPublicationGate'

export type WorkbenchLibraryDependencies = Omit<LibrarySourceDependencies, 'managed'> & Readonly<{
  dialog: Pick<Dialog, 'showOpenDialog' | 'showSaveDialog' | 'showMessageBox'>
  cloud: Pick<ObjectStorageService, 'headObject' | 'uploadFile'>
  fetchImpl: typeof fetch
  watchSources?(changed: () => void): () => void
  reportFailure?(code: string): void
  transactData?(update: (data: VideoToolData) => VideoToolData): Promise<unknown>
}>

/** Main owns selection, immutable originals, connections, operation receipts, and all I/O. */
export class WorkbenchLibraryService {
  readonly managed: ManagedContentStore
  readonly sources: WorkbenchLibrarySources
  readonly batches: DurableLibraryBatches
  private readonly admission: LibrarySelectionAdmission
  private readonly listeners = new Set<() => void>()
  private readonly pending = new Set<Promise<unknown>>()
  private readonly stopWatching: (() => void) | undefined
  private ready: Promise<void> | undefined
  private mutations: Promise<unknown> = Promise.resolve()
  private publicationWarnings = 0
  private disposed = false
  private readonly exports = new Set<AbortController>()

  constructor(readonly dependencies: WorkbenchLibraryDependencies) {
    this.managed = new ManagedContentStore(dependencies.dataDirectory, dependencies.store)
    this.sources = new WorkbenchLibrarySources({ ...dependencies, managed: this.managed })
    const items = new WorkbenchLibraryItemProcessor({ store: dependencies.store, managed: this.managed, sources: this.sources, cloud: dependencies.cloud, listConnections: dependencies.listCloudConnections })
    this.batches = new DurableLibraryBatches(dependencies.store, items.process, (batch) => {
      this.changed()
      if (batch?.state === 'completed') this.track(this.admission.cleanupCompleted(batch), 'library_selection_cleanup_failed')
    })
    this.admission = new LibrarySelectionAdmission(dependencies.dataDirectory, dependencies.store, this.batches)
    this.stopWatching = dependencies.watchSources?.(() => {
      if (!this.ready || this.disposed) return
      this.track(this.ready.then(() => this.sources.sync(true)).then(() => this.changed()), 'library_source_refresh_failed')
    })
  }

  initialize(): Promise<void> {
    if (this.disposed) return Promise.reject(new WorkbenchInputError('runtime_closing', 'The library is closing.'))
    if (!this.ready) {
      const task = this.initializeOnce()
      this.ready = task
      void task.catch(() => { if (this.ready === task) this.ready = undefined })
    }
    return this.ready
  }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  /** Main-only acknowledgement from another verified original publisher, never an IPC mutation. */
  notifyContentPublished(): void { this.changed() }
  private project?: () => Promise<{ id: string; title: string }>
  bindProject(identity: () => Promise<{ id: string; title: string }>, sync: () => Promise<void>) {
    this.sources.bindProject(sync)
    this.project = identity
  }
  projectChanged() {
    if (!this.disposed && this.project) {
      this.track(this.initialize().then(() => this.sources.sync(true)).then(() => this.changed()), 'library_project_refresh_failed')
    }
  }
  async status(): Promise<LibraryRuntimeStatus> {
    await this.initialize()
    const [connections, batches] = await Promise.all([this.dependencies.listCloudConnections(), this.batches.list()])
    return {
      ...(this.project ? { project: await this.project() } : {}),
      connections: connections.filter((item) => item.connectionId).map((item) => ({ id: item.connectionId!, name: item.name?.trim() || item.bucket, bucket: item.bucket, enabled: item.enabled, archived: Boolean(item.archived) })),
      interruptedBatchCount: batches.filter((batch) => batch.state === 'interrupted').length,
      publicationWarnings: this.publicationWarnings,
      searchScope: 'known-library',
    }
  }
  async list(input: LibraryListQuery) {
    const query = parseLibraryListQuery(input)
    await this.initialize(); await this.sources.sync()
    const page = await this.dependencies.store.workbench({ type: 'list', input: query })
    return { ...page, items: await this.sources.projectPage(page.items) }
  }
  prepareAsset(input: LibraryOriginalSelection) {
    return this.catalogMutation(() => withContentPublication(this.dependencies.dataDirectory, () => prepareLibraryAsset(this, input, this.dependencies.transactData)))
  }
  /** Resolve persisted local identity and aliases in Main, independent of paginated UI projections. */
  async classifyAsset(input: { assetId: string; category: 'portrait' }): Promise<void> {
    if (!libraryRecord(input) || input.category !== 'portrait' || Object.keys(input).some(key => key !== 'assetId' && key !== 'category')) throw new WorkbenchInputError('invalid_request', 'Choose a local asset to classify.')
    const assetId = libraryIdentity(input.assetId)
    await this.initialize()
    await this.catalogMutation(async () => {
      const asset = (await this.dependencies.readData()).assetCache.items.find(item => item.id === assetId)
      if (!asset?.localFilePath || asset.libraryKind !== 'local') throw new WorkbenchInputError('local_content_missing', 'Only a saved local asset can be classified.')
      await this.sources.sync(true)
      const stored = await this.dependencies.store.workbench({ type: 'findSource', input: { source: { kind: 'legacy_asset', assetId } } })
      if (!stored || !stored.placements.some(item => item.scope.kind === 'local' && !item.deletedAt)) throw new WorkbenchInputError('content_missing', 'The saved local asset is not in the library.')
      if (stored.entry.categories?.includes('portrait')) return
      await this.dependencies.store.workbench({ type: 'mutate', input: {
        operationId: randomUUID(), type: 'set_entry_category', entryId: stored.entry.id,
        expectedRevision: stored.entry.revision, category: 'portrait', included: true,
      } })
      this.changed()
    })
  }
  async mutate(input: LibraryMutation, authorize?: () => Promise<void>) {
    const mutation = parseLibraryMutation(input)
    await this.initialize()
    return this.catalogMutation(async () => {
      if (mutation.type === 'delete_folder') await this.assertFolderNotImporting(mutation.folderId)
      // Pure destination reads can await a running import. Recheck the Main
      // authority after those reads, immediately before native mutation.
      await authorize?.()
      const receipt = await this.dependencies.store.workbench({ type: 'mutate', input: mutation })
      this.changed(); return receipt
    })
  }
  /** Main composition only: serialize a legacy local publisher with folder edits. */
  withCatalogAuthorization<T>(authorize: () => Promise<void>, publish: () => Promise<T>): Promise<T> {
    return this.catalogMutation(async () => { await authorize(); return publish() })
  }
  async folderImpact(folderId: string) { await this.initialize(); return this.dependencies.store.workbench({ type: 'folderImpact', input: { folderId: libraryIdentity(folderId) } }) }
  async usage(input:{entryId:string;placementId:string}) {
    await this.initialize()
    return this.dependencies.store.workbench({type:'libraryUsage',input})
  }
  async changeOriginal(input:import('../../../shared/workbench/libraryContracts').LibraryChange) {
    if (!libraryRecord(input) || !['replace','relink'].includes(input.action)) throw new WorkbenchInputError('invalid_library_selection','Select an original.')
    const {selection,writable,fingerprint}=await this.usage(input)
    if (!writable || input.fingerprint!==fingerprint || input.expectedEntryRevision!==selection.expectedEntryRevision || input.expectedPlacementRevision!==selection.expectedPlacementRevision)
      throw new WorkbenchInputError('library_revision_conflict','Refresh the library.')
    const choice=await this.dependencies.dialog.showOpenDialog({title:input.action==='relink'?'重新关联相同原件 / Relink identical original':'替换库中原件 / Replace library original',properties:['openFile']})
    if(choice.canceled || !choice.filePaths[0]) return {cancelled:true}
    return this.catalogMutation(async()=>{
      const check=await this.usage(input)
      if(check.fingerprint!==fingerprint || !check.writable) throw new WorkbenchInputError('library_revision_conflict','Refresh the library.')
      const current=await this.dependencies.store.workbench({type:'getEntry',input:{entryId:selection.entryId}})
      if (!current || current.entry.source.kind!=='managed_file' || current.entry.revision!==selection.expectedEntryRevision)
        throw new WorkbenchInputError('library_revision_conflict','Refresh the library.')
      const {content}=await this.managed.importFile(choice.filePaths[0]!,{
        expectedKind:current.entry.contentKind,...(input.action==='relink'?{expectedId:current.entry.source.fileId}:{})
      })
      await this.dependencies.store.workbench({type:'changeLibraryOriginal',input:{request:input,contentId:content.id}})
      this.changed()
      return {cancelled:false}
    })
  }
  async preview(entryId: string, placementId: string) { await this.initialize(); return this.sources.preview(libraryIdentity(entryId), libraryIdentity(placementId)) }
  /** Main protocol entry only; no URL, path or network authority crosses IPC. */
  async thumbnail(capture: LibraryThumbnailLocator) { await this.initialize(); return this.sources.cloudThumbnail(capture) }
  async imports() { await this.initialize(); return this.batches.list() }
  async cancelImport(batchId: string) { await this.initialize(); return this.batches.cancel(libraryIdentity(batchId)) }
  async retryImport(batchId: string) {
    await this.initialize()
    return this.catalogMutation(async () => {
      const previous = await this.batches.get(libraryIdentity(batchId))
      await this.validateTarget({ scope: previous.scope, folderId: previous.folderId })
      return this.batches.retry(batchId)
    })
  }

  async importNative(input: LibraryImportRequest): Promise<LibraryImportBatch | undefined> {
    const request = this.importRequest(input)
    if (!libraryRecord(input.source) || input.source.kind !== 'native_picker' || Object.keys(input.source).some((key) => key !== 'kind')) throw new WorkbenchInputError('native_selection_required', 'Select files using the native picker or actual dropped File objects.')
    await this.initialize()
    const previous = await this.existingImport(request)
    if (previous) return previous
    const fingerprint = await this.authorizeTarget(request.target)
    if (fingerprint === false) return undefined
    const chosen = await this.dependencies.dialog.showOpenDialog({ title: '导入素材 / Import originals', properties: ['openFile', 'multiSelections'], filters: [{ name: '所有文件 / All files', extensions: ['*'] }] })
    if (chosen.canceled || !chosen.filePaths.length) return undefined
    return this.catalogMutation(async () => {
      await this.validateTarget(request.target)
      return this.admission.accept(request.operationId, request.target, chosen.filePaths.map((path) => ({ kind: 'path', path })), fingerprint)
    })
  }
  async importGranted(input: LibraryImportFilesRequest, files: readonly GrantedLibraryFile[]): Promise<LibraryImportBatch | undefined> {
    const request = this.importRequest(input)
    await this.initialize()
    const fingerprint = await this.authorizeTarget(request.target)
    if (fingerprint === false) return undefined
    return this.catalogMutation(async () => {
      await this.validateTarget(request.target)
      return this.admission.accept(request.operationId, request.target, files, fingerprint)
    })
  }
  async upload(input: { operationId: string; entryIds: readonly string[]; connectionId: string; folderId: string | null }, authorize?: () => Promise<void>): Promise<LibraryImportBatch> {
    if (!libraryRecord(input) || !Array.isArray(input.entryIds) || input.entryIds.length < 1 || input.entryIds.length > 500) throw new WorkbenchInputError('batch_size_limit', 'Choose between 1 and 500 library entries.')
    const request = this.importRequest({ operationId: input.operationId, target: { scope: { kind: 'cloud', connectionId: input.connectionId }, folderId: input.folderId } })
    const ids = [...new Set(input.entryIds.map((id) => libraryIdentity(id)))]
    await this.initialize()
    const fingerprint = await this.authorizeTarget(request.target)
    if (fingerprint === false) throw new WorkbenchInputError('upload_cancelled', 'The upload was cancelled before any file was sent.')
    return this.catalogMutation(async () => {
      await authorize?.()
      await this.validateTarget(request.target)
      const entries = await Promise.all(ids.map((id) => this.sources.requireEntry(id)))
      if (entries.some((stored) => !stored.placements.some((placement) => placement.scope.kind === 'local' && !placement.deletedAt))) throw new WorkbenchInputError('local_content_missing', 'Only available local placements can be uploaded.')
      return this.batches.start(request.operationId, request.target, entries.map(({ entry }) => ({ entryId: entry.id, name: entry.title })), 'upload', fingerprint)
    })
  }

  async createText(input: CreateLibraryTextRequest, authorize?: () => Promise<void>): Promise<LibraryEntry> {
    if (!libraryRecord(input) || typeof input.content !== 'string' || !['plain', 'markdown'].includes(String(input.format)) || Buffer.byteLength(input.content, 'utf8') > MAX_WORKBENCH_TEXT_BYTES || input.content.includes('\u0000')) throw new WorkbenchInputError('invalid_text', 'Use plain UTF-8 text or Markdown smaller than 10 MiB.')
    const request: CreateLibraryTextRequest = { operationId: libraryIdentity(input.operationId), title: libraryName(input.title), content: input.content, format: input.format, folderId: input.folderId === null ? null : libraryIdentity(input.folderId), ...(input.copiedFromEntryId === undefined ? {} : { copiedFromEntryId: libraryIdentity(input.copiedFromEntryId) }) }
    await this.initialize()
    return this.catalogMutation(async () => {
      await authorize?.()
      await this.validateTarget({ scope: { kind: 'local' }, folderId: request.folderId })
      if (request.copiedFromEntryId) await this.sources.requireEntry(request.copiedFromEntryId)
      const id = `library-text:${createHash('sha256').update(request.operationId).digest('hex')}`
      const operation = await this.dependencies.store.workbench({ type: 'beginOperation', input: { id, kind: 'library_text', fingerprint: workbenchFingerprint(request), state: 'prepared', privateData: request, publicResult: {} } })
      if (operation.state === 'completed' && libraryRecord(operation.publicResult) && typeof operation.publicResult.entryId === 'string') return (await this.sources.requireEntry(operation.publicResult.entryId)).entry
      const content = await this.managed.importText(request.title, request.content, request.format, id)
      const [saved] = await this.dependencies.store.workbench({ type: 'syncSources', input: { sources: [{ source: { kind: 'managed_file', fileId: content.id }, title: request.title, contentKind: 'text', createdAt: content.createdAt, metadata: { availability: 'available', sizeBytes: content.sizeBytes, mimeType: content.mimeType, previewUrl: managedContentUrl(content.id) }, placements: [{ scope: { kind: 'local' }, folderId: request.folderId }] }] } })
      if (!saved) throw new WorkbenchInputError('library_publication_failed', 'The text original could not be registered.')
      await this.update(operation, 'completed', { entryId: saved.entry.id })
      await this.dependencies.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: id, roots: [] } })
      this.changed(); return saved.entry
    })
  }

  async copy(entryId: string, placementId: string): Promise<{ kind: 'text' | 'link'; value: string }> {
    await this.initialize()
    const stored = await this.sources.requireEntry(libraryIdentity(entryId))
    const placement = stored.placements.find((item) => item.id === libraryIdentity(placementId) && !item.deletedAt)
    if (!placement) throw new WorkbenchInputError('placement_missing', 'The selected library placement is unavailable.')
    if (stored.entry.contentKind === 'text' && placement.scope.kind === 'local') {
      const preview = await this.sources.preview(entryId, placementId)
      if (preview.text === undefined) throw new WorkbenchInputError('content_missing', 'The original text is unavailable.')
      return { kind: 'text', value: preview.text }
    }
    if (placement.scope.kind !== 'cloud') throw new WorkbenchInputError('public_link_unavailable', 'This local original has no public link. Upload it to a cloud connection first.')
    const value = placement.cloudObject?.publicUrl ?? stored.entry.previewUrl
    if (!value || !this.publicUrl(value)) throw new WorkbenchInputError('public_link_unavailable', 'This placement has no usable public original URL.')
    return { kind: 'link', value }
  }
  async exportOriginal(entryId: string, placementId: string): Promise<{ cancelled: boolean }> {
    await this.initialize()
    const stored = await this.sources.requireEntry(libraryIdentity(entryId))
    const placement = stored.placements.find((item) => item.id === libraryIdentity(placementId) && !item.deletedAt)
    if (!placement) throw new WorkbenchInputError('placement_missing', 'The selected library placement is unavailable.')
    let source: OriginalExportSource, name: string
    try {
      const original = await this.sources.resolveLocal(stored.entry)
      name = basename(original.originalName)
      source = 'text' in original ? { text: original.text } : { filePath: original.filePath, expectedBytes: original.sizeBytes }
      if (stored.entry.source.kind === 'managed_file') source = { ...source, expectedHash: (await this.managed.resolve(stored.entry.source.fileId)).content.sha256 }
    } catch (error) {
      if (placement.scope.kind !== 'cloud') throw error
      const url = placement.cloudObject?.publicUrl ?? stored.entry.previewUrl
      if (!url || !this.publicUrl(url)) throw error
      source = { remoteUrl: url, ...(stored.entry.sizeBytes === undefined ? {} : { expectedBytes: stored.entry.sizeBytes }), ...(placement.cloudObject?.contentHash ? { expectedHash: placement.cloudObject.contentHash } : {}) }
      name = basename(new URL(url).pathname) || stored.entry.title
    }
    const selected = await this.dependencies.dialog.showSaveDialog({ title: '导出原件 / Export original', defaultPath: name, properties: ['showOverwriteConfirmation', 'createDirectory'] })
    if (selected.canceled || !selected.filePath) return { cancelled: true }
    const abort = new AbortController(); this.exports.add(abort)
    const work = exportWorkbenchOriginal({ source, targetPath: selected.filePath, dataDirectory: this.dependencies.dataDirectory, fetchImpl: this.dependencies.fetchImpl, signal: abort.signal })
    this.track(work, 'library_original_export_failed')
    try { await work; return { cancelled: false } }
    finally { this.exports.delete(abort) }
  }

  async dispose(): Promise<void> {
    this.disposed = true; this.stopWatching?.()
    for (const controller of this.exports) controller.abort()
    await this.sources.dispose()
    await this.ready?.catch(() => {})
    await this.mutations.catch(() => {})
    await this.batches.dispose()
    await Promise.allSettled([...this.pending])
    this.listeners.clear()
  }
  private async initializeOnce(): Promise<void> {
    const recovered = await this.managed.recoverPublications()
    this.publicationWarnings = recovered.failed.length
    if (recovered.failed.length) this.dependencies.reportFailure?.('library_publication_recovery_requires_attention')
    await this.batches.recoverInterrupted()
    await this.admission.recover()
    await this.sources.sync(true)
  }
  private importRequest(input: unknown): LibraryImportFilesRequest {
    if (!libraryRecord(input) || !libraryRecord(input.target)) throw new WorkbenchInputError('invalid_import_request', 'Choose an import destination.')
    const target = input.target
    if (target.category !== undefined && target.category !== 'portrait') throw new WorkbenchInputError('invalid_category', 'Unknown library category.')
    return { operationId: libraryIdentity(input.operationId), target: { scope: libraryScope(target.scope), folderId: target.folderId === null ? null : libraryIdentity(target.folderId), ...(target.category === 'portrait' ? { category: 'portrait' as const } : {}) } }
  }
  private async existingImport(request: LibraryImportFilesRequest): Promise<LibraryImportBatch | undefined> {
    const previous = await this.dependencies.store.workbench({ type: 'getOperation', input: { id: request.operationId } })
    if (!previous) return undefined
    const batch = await this.batches.get(request.operationId)
    if (libraryScopeKey(batch.scope) !== libraryScopeKey(request.target.scope) || batch.folderId !== request.target.folderId || batch.category !== request.target.category) throw new WorkbenchInputError('operation_conflict', 'This operation was accepted for another destination.')
    return batch
  }
  private async validateTarget(target: LibraryImportTarget): Promise<void> {
    await this.dependencies.store.workbench({ type: 'list', input: { scope: target.scope, folderId: target.folderId, limit: 1 } })
    if (target.scope.kind === 'cloud') await this.connection(target.scope.connectionId)
  }
  private async connection(id: string): Promise<ObjectStorageConfig> {
    const matches = (await this.dependencies.listCloudConnections()).filter((item) => item.connectionId === id)
    if (matches.length !== 1 || !matches[0]!.enabled || matches[0]!.archived) throw new WorkbenchInputError('storage_connection_unavailable', 'Choose an enabled, non-archived storage connection.')
    return { ...matches[0]! }
  }
  private async authorizeTarget(target: LibraryImportTarget): Promise<string | undefined | false> {
    await this.validateTarget(target)
    if (target.scope.kind === 'local') return undefined
    const config = await this.connection(target.scope.connectionId), fingerprint = libraryConnectionFingerprint(config)
    if (!await this.dependencies.store.workbench({ type: 'publicUploadConsent', input: { connectionId: target.scope.connectionId, endpointFingerprint: fingerprint } })) {
      const confirm = await this.dependencies.dialog.showMessageBox({ type: 'warning', title: '公开存储 / Public storage', message: `上传原件至 ${config.name?.trim() || config.bucket}？`, detail: '此连接使用公开 HTTPS 访问模式。上传后的文件可能被持有链接的人访问。取消不会上传任何文件。\nThis destination uses public HTTPS links. Anyone with a link may access the uploaded original.', buttons: ['取消 / Cancel', '确认上传 / Upload'], defaultId: 0, cancelId: 0, noLink: true })
      if (confirm.response !== 1) return false
      if (libraryConnectionFingerprint(await this.connection(target.scope.connectionId)) !== fingerprint) throw new WorkbenchInputError('connection_target_changed', 'The storage destination changed while confirmation was open.')
      await this.dependencies.store.workbench({ type: 'publicUploadConsent', input: { connectionId: target.scope.connectionId, endpointFingerprint: fingerprint, accept: true } })
    }
    return fingerprint
  }
  private async assertFolderNotImporting(folderId: string): Promise<void> {
    for (const target of this.batches.activeTargets()) {
      if (!target.folderId) continue
      const page = await this.dependencies.store.workbench({ type: 'list', input: { scope: target.scope, limit: 1 } })
      let current: string | null = target.folderId
      const seen = new Set<string>()
      while (current && !seen.has(current)) {
        if (current === folderId) throw new WorkbenchInputError('folder_import_in_progress', 'Cancel or finish the import before deleting its destination folder.')
        seen.add(current); current = page.folders.find((folder) => folder.id === current)?.parentId ?? null
      }
    }
  }
  private publicUrl(value: string): boolean { try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash } catch { return false } }
  private update(operation: WorkbenchOperation, state: string, publicResult: unknown): Promise<WorkbenchOperation> { return this.dependencies.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData: operation.privateData, publicResult } }) }
  private catalogMutation<T>(action: () => Promise<T>): Promise<T> {
    const task = this.mutations.catch(() => {}).then(() => { if (this.disposed) throw new WorkbenchInputError('runtime_closing', 'The library is closing.'); return action() })
    this.mutations = task; return task
  }
  private changed(): void { if (!this.disposed) for (const listener of this.listeners) { try { listener() } catch { this.dependencies.reportFailure?.('library_listener_failed') } } }
  private track(task: Promise<unknown>, code: string): void {
    const guarded = task.catch(() => { this.dependencies.reportFailure?.(code) }).finally(() => { this.pending.delete(guarded) })
    this.pending.add(guarded)
  }
}
