import { createHash } from 'node:crypto'
import type { ObjectStorageConfig } from '@hoodmagic/video-core'
import type { LibraryEntry, LibraryImportTarget, LibraryPlacement, LibrarySourceRef } from '../../../shared/workbench/libraryContracts'
import { libraryRecord, libraryScopeKey, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { buildPublicUrl, type ObjectStorageService } from '../../services/objectStorage/objectStorageService'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ManagedWorkbenchContent, WorkbenchCloudObject, WorkbenchOperation, WorkbenchSourceProjection, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { LibraryBatchProcessor, LibraryBatchSource } from './DurableLibraryBatches'
import { ManagedContentStore, managedContentUrl } from './ManagedContentStore'
import type { WorkbenchLibrarySources } from './WorkbenchLibrarySources'

/** Credentials are deliberately excluded: rotation is allowed, silently changing buckets is not. */
export const libraryConnectionFingerprint = (config: ObjectStorageConfig): string => workbenchFingerprint({ connectionId: config.connectionId, vendor: config.vendor, region: config.region, bucket: config.bucket, endpoint: config.endpoint ?? '', publicDomain: config.publicDomain ?? '', keyPrefix: config.keyPrefix ?? '', generatePublicUrl: config.generatePublicUrl })
export type LibraryItemDependencies = Readonly<{ store: WorkbenchStorePort; managed: ManagedContentStore; sources: WorkbenchLibrarySources; cloud: Pick<ObjectStorageService, 'headObject' | 'uploadFile'>; listConnections(): Promise<readonly ObjectStorageConfig[]> }>
type ItemIntent = Readonly<{ version: 1; contentId: string; source: LibrarySourceRef; title: string; target: LibraryImportTarget; connectionFingerprint?: string; objectKey?: string }>
type ProcessorContext = Parameters<LibraryBatchProcessor>[2]
const sha = (value: string) => createHash('sha256').update(value).digest('hex')

/** One durable child operation per item. Provider completion and catalog publication are separate. */
export class WorkbenchLibraryItemProcessor {
  constructor(private readonly dependencies: LibraryItemDependencies) {}
  readonly process: LibraryBatchProcessor = async (source, target, context) => {
    const d = this.dependencies
    const id = `library-item:${sha(JSON.stringify([context.operationId, source.id]))}`
    let operation = await d.store.workbench({ type: 'getOperation', input: { id } })
    if (!operation) operation = await this.prepare(id, source, target, context)
    if (operation.kind !== 'library_item') throw new WorkbenchInputError('item_operation_invalid', 'The accepted import item is invalid.')
    const intent = this.parseIntent(operation.privateData)
    if (workbenchFingerprint(intent.target) !== workbenchFingerprint(target) || intent.connectionFingerprint !== context.connectionFingerprint) throw new WorkbenchInputError('connection_target_changed', 'The accepted import target changed. Start a new import instead.')
    if (operation.state === 'completed' && libraryRecord(operation.publicResult) && typeof operation.publicResult.entryId === 'string') {
      const existing = await d.sources.requireEntry(operation.publicResult.entryId)
      const result = operation.publicResult
      // Preserve the accepted version on replay. A later rename, move or deletion
      // must not turn a lost reply into a selection of the current library row.
      if (result.placementId !== undefined || result.entryRevision !== undefined) {
        if (typeof result.placementId !== 'string' || !result.placementId || typeof result.entryRevision !== 'number' || !Number.isSafeInteger(result.entryRevision) || result.entryRevision < 0)
          throw new WorkbenchInputError('item_operation_invalid', 'The accepted import receipt is damaged.')
        return { entry: existing.entry, reused: true, placementId: result.placementId, entryRevision: result.entryRevision }
      }
      // Older receipts did not carry a placement. Resolve their own entry in the
      // accepted target once; never substitute an unrelated recent item.
      const receipt = this.receipt(existing.entry, existing.placements, target)
      await this.update(operation, 'completed', receipt)
      return { entry: existing.entry, reused: true, ...receipt }
    }
    const { content, filePath } = await d.managed.resolve(intent.contentId)
    let cloudObject: WorkbenchCloudObject | undefined
    if (target.scope.kind === 'cloud') {
      const config = await this.connection(target.scope.connectionId, intent.connectionFingerprint)
      if (!intent.objectKey) throw new WorkbenchInputError('item_operation_invalid', 'The accepted cloud object identity is missing.')
      context.signal.throwIfAborted()
      const head = await d.cloud.headObject(intent.objectKey, config)
      if (head.exists) {
        if (head.size !== content.sizeBytes || head.contentHash !== content.sha256) throw new WorkbenchInputError('cloud_content_mismatch', 'The remote object does not match the accepted original. No upload was repeated.')
        cloudObject = this.cloudObject(config, intent.objectKey, content)
      } else if (operation.state === 'submitting' || operation.state === 'submission_unknown' || operation.state === 'uploaded') {
        // A negative HEAD can race the completion of the original PUT. There is no
        // evidence that it is safe to submit again. Retry only re-queries that object.
        throw new WorkbenchInputError('upload_status_unknown', 'The original upload is not yet verified. Retry checks its status without uploading again.')
      } else {
        await context.onPhase('uploading')
        context.signal.throwIfAborted()
        operation = await this.update(operation, 'submitting', {})
        try {
          const receipt = await d.cloud.uploadFile({ filePath, fileName: content.originalName, mimeType: content.mimeType, size: content.sizeBytes, contentHash: content.sha256, objectKey: intent.objectKey, signal: context.signal }, config)
          if (receipt.key !== intent.objectKey || receipt.bucket !== config.bucket || receipt.vendor !== config.vendor) throw new WorkbenchInputError('cloud_receipt_mismatch', 'The upload receipt did not match the accepted storage target.')
          const verified = await d.cloud.headObject(intent.objectKey, config)
          if (!verified.exists || verified.size !== content.sizeBytes || verified.contentHash !== content.sha256) throw new WorkbenchInputError('upload_status_unknown', 'The original upload is not yet verified.')
          cloudObject = this.cloudObject(config, intent.objectKey, content)
          operation = await this.update(operation, 'uploaded', { verified: true })
        } catch (error) {
          // The write-ahead 'submitting' record is sufficient even if this acknowledgement fails.
          try { operation = await this.update(operation, 'submission_unknown', {}) } catch { /* Preserve original error; recovery consults the preceding submitting record. */ }
          throw error
        }
      }
    } else context.signal.throwIfAborted()
    await context.onPhase('registering')
    const previous = await d.store.workbench({ type: 'findSource', input: { source: intent.source } })
    const metadata: WorkbenchSourceProjection['metadata'] = intent.source.kind === 'managed_file'
      ? { availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes, previewUrl: managedContentUrl(content.id) }
      : previous?.entry ?? { availability: 'available', mimeType: content.mimeType, sizeBytes: content.sizeBytes }
    let [saved] = await d.store.workbench({ type: 'syncSources', input: { sources: [{ source: intent.source, title: intent.title, contentKind: content.contentKind, createdAt: content.createdAt, metadata, placements: [{ scope: target.scope, folderId: target.folderId, ...(cloudObject ? { cloudObject } : {}) }] }] } })
    if (!saved) throw new WorkbenchInputError('library_publication_failed', 'The imported original was not registered.')
    if (target.category && !saved.entry.categories?.includes(target.category)) {
      await d.store.workbench({ type: 'mutate', input: { type: 'set_entry_category', operationId: `${id}:category`, entryId: saved.entry.id, expectedRevision: saved.entry.revision, category: target.category, included: true } })
      saved = (await d.store.workbench({ type: 'getEntry', input: { entryId: saved.entry.id } }))!
    }
    // A cloud placement of a legacy source also retains its frozen original locally.
    // This is a content root, not a fabricated provider AssetItem or task/history row.
    await d.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'library', ownerId: saved.entry.id, referenceId: `original:${target.scope.kind === 'local' ? 'local' : target.scope.connectionId}`, contentId: content.id } })
    const receipt = this.receipt(saved.entry, saved.placements, target)
    await this.update(operation, 'completed', receipt)
    await d.store.workbench({ type: 'replaceRoots', input: { ownerKind: 'operation', ownerId: id, roots: [] } })
    return { entry: saved.entry, reused: Boolean(previous), ...receipt }
  }

  private receipt(entry: LibraryEntry, placements: readonly LibraryPlacement[], target: LibraryImportTarget) {
    const matches = placements.filter((placement) => placement.entryId === entry.id && !placement.deletedAt &&
      libraryScopeKey(placement.scope) === libraryScopeKey(target.scope) && placement.folderId === target.folderId)
    if (matches.length !== 1) throw new WorkbenchInputError('library_publication_failed', 'The imported original has no exact placement in its accepted destination.')
    return { entryId: entry.id, placementId: matches[0]!.id, entryRevision: entry.revision }
  }

  private async prepare(id: string, source: LibraryBatchSource, target: LibraryImportTarget, context: ProcessorContext): Promise<WorkbenchOperation> {
    const d = this.dependencies
    if (target.scope.kind === 'cloud') await this.connection(target.scope.connectionId, context.connectionFingerprint)
    let content: ManagedWorkbenchContent, entrySource: LibrarySourceRef, title: string
    if (source.entryId) {
      const stored = await d.sources.requireEntry(source.entryId)
      if (!stored.placements.some((placement) => placement.scope.kind === 'local' && !placement.deletedAt)) throw new WorkbenchInputError('local_content_missing', 'Choose an available local library item to upload.')
      const local = await d.sources.resolveLocal(stored.entry)
      content = 'text' in local
        ? await d.managed.importText(stored.entry.title, local.text, local.mimeType === 'text/markdown' ? 'markdown' : 'plain', id)
        : (await d.managed.importFile(local.filePath, { ownerOperationId: id, signal: context.signal, originalName: local.originalName })).content
      entrySource = stored.entry.source; title = stored.entry.title
    } else {
      if (!source.filePath) throw new WorkbenchInputError('source_unavailable', 'Choose the source file again.')
      content = (await d.managed.importFile(source.filePath, { ownerOperationId: id, signal: context.signal, originalName: source.name })).content
      entrySource = { kind: 'managed_file', fileId: content.id }; title = source.name
    }
    if (source.expectedContentHash && content.sha256 !== source.expectedContentHash) throw new WorkbenchInputError('source_changed', 'The selected clipboard original changed before import. Paste it again to start a new import.')
    const connection = target.scope.kind === 'cloud' ? await this.connection(target.scope.connectionId, context.connectionFingerprint) : undefined
    const prefix = connection?.keyPrefix?.replace(/^\/+|\/+$/gu, '')
    if (prefix && prefix.split('/').some((part) => !part || part === '.' || part === '..' || /[\\?#*]/u.test(part))) throw new WorkbenchInputError('invalid_cloud_prefix', 'Choose a valid storage key prefix.')
    const objectKey = connection ? `${prefix ? `${prefix}/` : ''}hoodmagic-originals/${content.id}` : undefined
    const intent: ItemIntent = { version: 1, contentId: content.id, source: entrySource, title, target, ...(connection && objectKey && context.connectionFingerprint ? { connectionFingerprint: context.connectionFingerprint, objectKey } : {}) }
    return d.store.workbench({ type: 'beginOperation', input: { id, kind: 'library_item', fingerprint: workbenchFingerprint(intent), state: 'prepared', privateData: intent, publicResult: {} } })
  }
  private async connection(id: string, fingerprint?: string): Promise<ObjectStorageConfig> {
    const matches = (await this.dependencies.listConnections()).filter((item) => item.connectionId === id)
    if (matches.length !== 1 || !matches[0]!.enabled || matches[0]!.archived) throw new WorkbenchInputError('storage_connection_unavailable', 'The original storage connection is unavailable.')
    const config = { ...matches[0]! }
    if (!fingerprint || libraryConnectionFingerprint(config) !== fingerprint) throw new WorkbenchInputError('connection_target_changed', 'The storage target changed after import was accepted. Start a new import.')
    if (!await this.dependencies.store.workbench({ type: 'publicUploadConsent', input: { connectionId: id, endpointFingerprint: fingerprint } })) throw new WorkbenchInputError('public_upload_consent_required', 'Confirm public storage access before uploading.')
    return config
  }
  private cloudObject(config: ObjectStorageConfig, key: string, content: ManagedWorkbenchContent): WorkbenchCloudObject {
    const publicUrl = buildPublicUrl(config, key)
    const url = new URL(publicUrl)
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new WorkbenchInputError('invalid_public_url', 'A public HTTPS storage URL is required.')
    return { connectionId: config.connectionId!, vendor: config.vendor, bucket: config.bucket, key, publicUrl, contentHash: content.sha256 }
  }
  private update(operation: WorkbenchOperation, state: string, result: unknown): Promise<WorkbenchOperation> {
    return this.dependencies.store.workbench({ type: 'updateOperation', input: { id: operation.id, expectedRevision: operation.revision, state, privateData: operation.privateData, publicResult: result } })
  }
  private parseIntent(value: unknown): ItemIntent {
    if (!libraryRecord(value) || value.version !== 1 || typeof value.contentId !== 'string' || !/^[a-f0-9]{64}\.[a-z0-9]{1,12}$/u.test(value.contentId) || !libraryRecord(value.source) || !libraryRecord(value.target) || typeof value.title !== 'string') throw new WorkbenchInputError('item_operation_invalid', 'The accepted import record is damaged. The original files are preserved.')
    return value as unknown as ItemIntent
  }
}
