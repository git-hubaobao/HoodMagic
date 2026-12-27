import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, open, readFile, realpath } from 'node:fs/promises'
import { extname, join, relative, sep } from 'node:path'
import type { GenerationArtifact } from '@hoodmagic/generation-core'
import type { TextLibraryItem, VideoToolData } from '@hoodmagic/storage'
import type { AssetItem, ObjectStorageConfig } from '@hoodmagic/video-core'
import type { LibraryEntry, LibraryPlacement, LibraryPreview, LibrarySourceRef } from '../../../shared/workbench/libraryContracts'
import { libraryThumbnailUrl, type LibraryThumbnailLocator } from '../../../shared/workbench/libraryThumbnailLocator'
import { libraryName, WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import type { WorkbenchSourceProjection, WorkbenchStorePort, WorkbenchStoredEntry } from '../WorkbenchStoreContracts'
import { safeLibraryPreviewUrl } from '../SqliteWorkbenchRecords'
import { type ManagedContentStore, MAX_WORKBENCH_TEXT_BYTES, managedContentUrl } from './ManagedContentStore'
import { LibraryThumbnailCache } from './LibraryThumbnailCache'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { assetPreviewProjection } from '../../../shared/assetPreviewProjection'
import { resolveAssetOriginal } from '../../assets/AssetOriginalResolver'
import { LibraryCloudPreviewCache } from './LibraryCloudPreviewCache'
import type { downloadSafeRemoteImage } from '../../images/safeRemoteImageDownload'
import { originalFileExtension } from '../../../shared/assetMetadata'

export type ResolvedLibraryContent = Readonly<{ entry: LibraryEntry; filePath: string; mimeType: string; sizeBytes: number; originalName: string } | { entry: LibraryEntry; text: string; mimeType: string; originalName: string }>
export type LibrarySourceDependencies = Readonly<{
  dataDirectory: string
  store: WorkbenchStorePort
  managed: ManagedContentStore
  readData(): Promise<VideoToolData>
  listCloudConnections(): Promise<ObjectStorageConfig[]>
  listControlledArtifacts(): Promise<GenerationArtifact[]>
  getTextItem(id: string): Promise<TextLibraryItem | undefined>
  downloadOriginal?: typeof downloadSafeRemoteImage
}>
const timestamp = (value: unknown): string => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : '1970-01-01T00:00:00.000Z'
const kindOfAsset = (asset: AssetItem) => asset.assetType === 'Image' ? 'image' as const : asset.assetType === 'Video' ? 'video' as const : 'audio' as const
const sourceAliases = (source: LibrarySourceRef) => JSON.stringify(source)
/** Only the display name is projected; the accepted prompt and recipe remain unchanged. */
const videoSourceTitle = (prompt: string, fallback: string): string =>
  libraryName(prompt.replace(/[\p{Cc}\s]+/gu, ' ').trim().normalize('NFC').slice(0, 120) || fallback)
/** Only confirmed absence is missing; permissions, integrity and transient I/O are not absence. */
export const isMissingLibraryContent = (error: unknown): boolean => {
  const code = (error as { code?: string })?.code
  return ['ENOENT', 'ENOTDIR', 'content_missing', 'local_content_missing', 'director_source_unavailable'].includes(code ?? '')
}
const artifactHash = (artifact: GenerationArtifact): string | undefined => {
  const identity = /^(?:sha256:)?([a-f0-9]{64})$/iu.exec(artifact.contentIdentity)?.[1]
  if (identity) return identity.toLowerCase()
  const hash = artifact.metadata.sha256 ?? artifact.metadata.contentHash
  return typeof hash === 'string' && /^[a-f0-9]{64}$/iu.test(hash) ? hash.toLowerCase() : undefined
}
/** Artifact metadata is a JSON record, not an unvalidated renderer descriptor. */
export const libraryArtifactMetadata = (artifact: GenerationArtifact): WorkbenchSourceProjection['metadata'] => {
  const metadata = artifact.metadata
  const mimeType = typeof metadata.mimeType === 'string' && /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/iu.test(metadata.mimeType) ? metadata.mimeType : undefined
  const integer = (value: unknown, positive = false): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= (positive ? 1 : 0)
  const previewUrl = artifact.locator.kind === 'controlled_local' ? safeLibraryPreviewUrl(artifact.locator.url) : undefined
  return {
    availability: artifact.availability === 'available' ? 'available' : 'missing',
    ...(previewUrl ? { previewUrl } : {}), ...(mimeType ? { mimeType } : {}),
    ...(integer(metadata.sizeBytes) ? { sizeBytes: metadata.sizeBytes } : {}),
    ...(integer(metadata.width, true) ? { width: metadata.width } : {}),
    ...(integer(metadata.height, true) ? { height: metadata.height } : {}),
    ...(integer(metadata.durationMs) ? { durationMs: metadata.durationMs } : {}),
  }
}

export class WorkbenchLibrarySources {
  private syncing: Promise<void> | undefined
  private syncAgain = false
  private lastSynced = 0
  private readonly projectionHashes = new Map<string, string>()
  private readonly verifiedFiles = new Map<string, string>()
  private readonly thumbnails: LibraryThumbnailCache
  private readonly cloudPreviews: LibraryCloudPreviewCache
  constructor(readonly dependencies: LibrarySourceDependencies) {
    this.thumbnails = new LibraryThumbnailCache(dependencies.managed, dependencies.store)
    this.cloudPreviews = new LibraryCloudPreviewCache({ ...dependencies, resolveLocal: entry => this.resolveLocal(entry), requireEntry: id => this.requireEntry(id) })
  }

  dispose(): Promise<void> { return this.cloudPreviews.dispose() }

  /** Called only by the image protocol for a visible, captured cloud card. */
  async cloudThumbnail(capture: LibraryThumbnailLocator): Promise<string> {
    const stored = await this.requireEntry(capture.entryId)
    const placement = stored.placements.find(item => item.id === capture.placementId && !item.deletedAt && item.scope.kind === 'cloud' && item.scope.connectionId === capture.connectionId)
    if (!placement || placement.revision !== capture.placementRevision || stored.entry.revision !== capture.entryRevision || !['image', 'video'].includes(stored.entry.contentKind)) throw new WorkbenchInputError('preview_identity_changed', 'The selected cloud preview is no longer current.')
    const original = await this.cloudPreviews.original(stored, placement)
    const url = await this.thumbnails.thumbnail(stored.entry, original.filePath)
    const current = await this.requireEntry(capture.entryId)
    if (current.entry.revision !== capture.entryRevision || !current.placements.some(item => item.id === capture.placementId && !item.deletedAt && item.revision === capture.placementRevision && item.scope.kind === 'cloud' && item.scope.connectionId === capture.connectionId)) throw new WorkbenchInputError('preview_identity_changed', 'The selected cloud preview is no longer current.')
    return url
  }

  /** Compatibility bridge for Canvas/Chat AssetItem lists. Four local lanes, no remote I/O. */
  async projectAssets(assets: readonly AssetItem[]): Promise<AssetItem[]> {
    const result: AssetItem[] = new Array(assets.length)
    let index = 0
    await Promise.all(Array.from({ length: Math.min(4, assets.length) }, async () => {
      while (index < assets.length) {
        const current = index++, asset = assets[current]!
        if (asset.status !== 'Active' || (!asset.localFilePath &&
          !/^hoodmagic-/u.test(asset.assetUrl) && !/^hoodmagic-/u.test(asset.url ?? ''))) {
          result[current] = asset
          continue
        }
        const entry: LibraryEntry = {
          id: `asset-preview:${createHash('sha256').update(asset.id).digest('hex')}`,
          source: { kind: 'legacy_asset', assetId: asset.id }, contentKind: kindOfAsset(asset),
          title: asset.name, revision: 1, createdAt: timestamp(asset.createdAt), updatedAt: timestamp(asset.updatedAt),
          availability: 'unknown',
        }
        const checked = await this.inspectLocal(entry)
        const originalAvailability = checked.availability === 'remote' ? 'unknown' : checked.availability
        const scopedDirectorImage = asset.assetType === 'Image' && asset.id.startsWith('director-asset-') && asset.directorExportId
        const previewUrl = checked.availability !== 'available' ? undefined : scopedDirectorImage
          ? await this.directorImagePreview(asset, scopedDirectorImage)
          : assetPreviewProjection({ ...asset, originalAvailability }).previewUrl
        const { thumbnailUrl: _thumbnail, url: _url, previewState: _state, ...original } = asset
        const state = checked.previewState === 'remote-unavailable' ? 'failed' : checked.previewState
        result[current] = {
          ...original, originalAvailability,
          ...(state ? { previewState: state } : {}),
          ...(checked.thumbnailUrl ? { thumbnailUrl: checked.thumbnailUrl } : {}),
          ...(previewUrl ? { url: previewUrl } : {}),
        }
      }
    }))
    return result
  }

  /** Check only the requested page. Cloud images are lazy protocol captures, never list-time downloads. */
  async projectPage<T extends { entry: LibraryEntry; placement: LibraryPlacement }>(items: readonly T[]): Promise<T[]> {
    const result: T[] = new Array(items.length)
    const assets = items.some(row => row.entry.source.kind === 'legacy_asset') ? (await this.dependencies.readData()).assetCache.items : []
    let index = 0
    await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
      while (index < items.length) {
        const current = index++, row = items[current]!
        const source = row.entry.source
        const asset = source.kind === 'legacy_asset' ? assets.find(item => item.id === source.assetId) : undefined
        const projected = row.placement.scope.kind === 'cloud' ? { ...row.entry, availability: 'remote' as const, previewState: 'remote' as const, thumbnailUrl: libraryThumbnailUrl(row.entry, row.placement),
          originalFileExtension: originalFileExtension(asset?.fileName ?? asset?.objectStorageKey) } : await this.inspectLocal(row.entry)
        result[current] = { ...row, entry: { ...projected, ...(asset?.libraryOrigin ? { recordedOrigin: asset.libraryOrigin } : {}) } }
      }
    }))
    return result
  }

  async inspectLocal(entry: LibraryEntry): Promise<LibraryEntry> {
    let content: ResolvedLibraryContent
    try { content = await this.resolveLocal(entry) }
    catch (error) {
      const missing = isMissingLibraryContent(error)
      return { ...entry, availability: missing ? 'missing' : 'unknown', previewState: missing ? 'missing' : 'unreadable', thumbnailUrl: undefined }
    }
    const verified = { ...entry, availability: 'available' as const, originalFileExtension: 'filePath' in content ? originalFileExtension(content.filePath) : undefined }
    if (!['image', 'video'].includes(entry.contentKind) || !('filePath' in content)) return { ...verified, previewState: 'unsupported' }
    if (!/^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|quicktime))$/u.test(content.mimeType)) return { ...verified, previewState: 'unsupported' }
    try { return { ...verified, thumbnailUrl: await this.thumbnails.thumbnail(entry, content.filePath), previewState: 'ready' } }
    catch { return { ...verified, previewState: 'failed', thumbnailUrl: undefined } }
  }

  // Startup only: transferred artifacts and temporary asset views are not
  // independent library originals. Publish their mappings before the first scan.
  private projectSync?: () => Promise<void>
  bindProject(sync: () => Promise<void>) {
    if (this.projectSync) throw new Error('Library already bound to a project.')
    this.projectSync = sync
    this.lastSynced = 0
  }
  private restoringProject = false
  beginProjectRestore(): void {
    if (this.syncing || this.lastSynced) throw new Error('Library projection already started.')
    this.restoringProject = true
  }
  async finishProjectRestore(): Promise<void> {
    if (!this.restoringProject) throw new Error('No pending project restore.')
    this.restoringProject = false
    await this.sync(true)
  }
  sync(force = false): Promise<void> {
    if (this.restoringProject) return Promise.resolve()
    if (this.syncing) { if (force) this.syncAgain = true; return this.syncing }
    if (!force && Date.now() - this.lastSynced < 2500) return Promise.resolve()
    const task = (async () => {
      do { this.syncAgain = false; await this.syncNow() } while (this.syncAgain)
    })()
    this.syncing = task
    void task.finally(() => { if (this.syncing === task) this.syncing = undefined }).catch(() => {})
    return task
  }

  async preview(entryId: string, placementId: string): Promise<LibraryPreview> {
    const stored = await this.requireEntry(entryId)
    const placement = stored.placements.find((item) => item.id === placementId && !item.deletedAt)
    if (!placement) throw new WorkbenchInputError('placement_missing', 'This library placement is unavailable.')
    let base: { entry: LibraryEntry; kind: LibraryEntry['contentKind'] } = { entry: stored.entry, kind: stored.entry.contentKind }
    if (placement.scope.kind === 'cloud') {
      base = { ...base, entry: { ...stored.entry, availability: 'remote', previewState: 'remote' } }
      if (stored.entry.contentKind === 'file' || stored.entry.contentKind === 'text') return { ...base, warning: 'download-only' }
      try {
        const original = await this.cloudPreviews.original(stored, placement)
        return { ...base, mediaUrl: managedContentUrl(original.content.id), warning: 'remote-content' }
      } catch (error) {
        const code = (error as { code?: string }).code
        return { ...base, entry: { ...base.entry, previewState: 'remote-unavailable' }, warning: 'remote-unavailable',
          ...(['remote_preview_too_large', 'remote_image_too_large'].includes(code ?? '') ? { previewError: 'size-limit' as const } : code === 'cloud_content_mismatch' ? { previewError: 'content-mismatch' as const } : {}) }
      }
    }
    try {
      const content = await this.resolveLocal(stored.entry)
      base = { ...base, entry: { ...stored.entry, availability: 'available' } }
      if (stored.entry.contentKind === 'text') {
        try {
          const text = 'text' in content ? content.text : new TextDecoder('utf-8', { fatal: true }).decode(await readFile(content.filePath))
          if (Buffer.byteLength(text, 'utf8') > MAX_WORKBENCH_TEXT_BYTES) throw new Error('Text too large')
          return { ...base, text, format: content.mimeType === 'text/markdown' ? 'markdown' : 'plain' }
        } catch { return { ...base, warning: 'preview-unavailable' } }
      }
      if (stored.entry.contentKind === 'file' || !('filePath' in content)) return { ...base, warning: 'download-only' }
      if (!/^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|quicktime)|audio\/(mpeg|wav|flac|ogg))$/u.test(content.mimeType)) return { ...base, warning: 'download-only' }
      // Do not fall back to a remote URL for a local placement. Importing on explicit
      // preview uses the existing immutable cache/protocol; listing never copies originals.
      const source = stored.entry.source
      let mediaUrl = source.kind === 'managed_file' ? managedContentUrl(source.fileId) : source.kind === 'director_export' ? managedContentUrl((await this.dependencies.store.workbench({ type: 'getDirectorOutput', input: { exportId: source.exportId } }))!.contentId) : stored.entry.previewUrl
      const cached = mediaUrl ? parseManagedContentLocator(mediaUrl) : undefined
      if (cached) {
        try { await this.dependencies.managed.resolve(cached.id) }
        catch { mediaUrl = undefined }
      }
      if (!mediaUrl || !/^hoodmagic-(image|media|workbench):/u.test(mediaUrl)) {
        try {
          const imported = await this.dependencies.managed.importFile(content.filePath, { originalName: content.originalName })
          if (imported.content.contentKind !== stored.entry.contentKind) return { ...base, warning: 'preview-unavailable' }
          await this.dependencies.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'library', ownerId: stored.entry.id, referenceId: 'preview-original', contentId: imported.content.id } })
          mediaUrl = managedContentUrl(imported.content.id)
        } catch { return { ...base, warning: 'preview-unavailable' } }
      }
      return { ...base, mediaUrl }
    } catch (error) {
      const missing = isMissingLibraryContent(error)
      return { ...base, entry: { ...stored.entry, availability: missing ? 'missing' : 'unknown', previewState: missing ? 'missing' : 'unreadable' }, warning: missing ? 'missing-content' : 'unreadable-content' }
    }
  }

  async requireEntry(id: string): Promise<WorkbenchStoredEntry> {
    const entry = await this.dependencies.store.workbench({ type: 'getEntry', input: { entryId: id } })
    if (!entry) throw new WorkbenchInputError('entry_missing', 'The library entry no longer exists.')
    return entry
  }

  /** Explicit adoption keeps the selected placement authoritative even when bytes are cached locally. */
  async resolveSelection(entryId: string, placementId: string, expectedRevision: number, expectedPlacementRevision?: number): Promise<ResolvedLibraryContent> {
    const { stored, placement } = await this.requireSelection(entryId, placementId, expectedRevision, expectedPlacementRevision)
    const original = placement.scope.kind === 'local' ? await this.resolveLocal(stored.entry) : await this.cloudPreviews.original(stored, placement).then(value => ({ entry: stored.entry, filePath: value.filePath, mimeType: value.content.mimeType, sizeBytes: value.content.sizeBytes, originalName: value.content.originalName }))
    await this.requireSelection(entryId, placementId, expectedRevision, placement.revision)
    return original
  }

  /** Main-only guard reused immediately before publishing prepared selections. */
  async requireSelection(entryId: string, placementId: string, expectedRevision: number, expectedPlacementRevision?: number): Promise<{ stored: WorkbenchStoredEntry; placement: WorkbenchStoredEntry['placements'][number] }> {
    const stored = await this.requireEntry(entryId)
    const placement = stored.placements.find(item => item.id === placementId && !item.deletedAt)
    // Old local callers may omit the placement revision. Cloud selection always needs its captured identity.
    const capturedRevision = expectedPlacementRevision ?? (placement?.scope.kind === 'local' ? placement.revision : undefined)
    if (!placement || stored.entry.revision !== expectedRevision || typeof capturedRevision !== 'number' || !Number.isSafeInteger(capturedRevision) || capturedRevision < 0 || placement.revision !== capturedRevision) throw new WorkbenchInputError('library_selection_changed', 'Select the current library original again.')
    return { stored, placement }
  }

  async resolveLocal(entry: LibraryEntry): Promise<ResolvedLibraryContent> {
    const source = entry.source
    if (source.kind === 'managed_file' || source.kind === 'creative_text') {
      const resolved = await this.dependencies.managed.resolve(source.fileId)
      return { entry, filePath: resolved.filePath, mimeType: resolved.content.mimeType, sizeBytes: resolved.content.sizeBytes, originalName: resolved.content.originalName }
    }
    if (source.kind === 'director_export') {
      const output = await this.dependencies.store.workbench({ type: 'getDirectorOutput', input: { exportId: source.exportId } })
      if (!output) throw new WorkbenchInputError('director_source_unavailable', 'The original scene export record is unavailable.')
      const resolved = await this.dependencies.managed.resolve(output.contentId)
      if (resolved.content.contentKind !== entry.contentKind || resolved.content.contentKind !== output.snapshot.kind) throw new WorkbenchInputError('content_identity_conflict', 'The director original has a different media kind.')
      return { entry, filePath: resolved.filePath, mimeType: resolved.content.mimeType, sizeBytes: resolved.content.sizeBytes, originalName: resolved.content.originalName }
    }
    const retained = await this.dependencies.store.workbench({ type: 'getManagedRoot', input: { ownerKind: 'library', ownerId: entry.id, referenceId: 'retained-original' } })
    if (retained) {
      const resolved = await this.dependencies.managed.resolve(retained.id)
      if (resolved.content.contentKind !== entry.contentKind) throw new WorkbenchInputError('content_identity_conflict', 'The retained original has a different media kind.')
      return { entry, filePath: resolved.filePath, mimeType: resolved.content.mimeType, sizeBytes: resolved.content.sizeBytes, originalName: resolved.content.originalName }
    }
    if (source.kind === 'text_item') {
      const text = await this.dependencies.getTextItem(source.textItemId)
      if (!text) throw new WorkbenchInputError('content_missing', 'The source text item is missing.')
      return { entry, text: text.content, mimeType: text.format, originalName: `${entry.title}.${text.format === 'text/markdown' ? 'md' : 'txt'}` }
    }
    const data = await this.dependencies.readData()
    if (source.kind === 'legacy_asset') {
      const asset = data.assetCache.items.find((item) => item.id === source.assetId)
      if (!asset) throw new WorkbenchInputError('local_content_missing', 'This asset has no available local file.')
      return { entry, ...await resolveAssetOriginal(asset, {
        managed: this.dependencies.managed,
        resolveControlledLocator: async (url) => {
          const artifact = (await this.dependencies.listControlledArtifacts())
            .find((item) => item.locator.kind === 'controlled_local' && item.locator.url === url)
          if (artifact) {
            const path = await createControlledGenerationArtifactPathResolver(this.dependencies.dataDirectory)(artifact)
            if (path) {
              const resolved = await this.resolveRecordedFile(entry, path,
                libraryArtifactMetadata(artifact).mimeType ?? entry.mimeType ?? 'video/mp4', asset.fileName ?? asset.name, artifactHash(artifact))
              if ('filePath' in resolved) return resolved
            }
          }
          const id = /^hoodmagic-(image|media):\/\/artifact\/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$/u.exec(url)
          if (!id) return undefined
          const image = id[1] === 'image' ? data.imageArtifacts.find((item) => item.id === id[2]) : undefined
          const task = id[1] === 'media' ? data.tasks.find((item) => item.id === id[2]) : undefined
          const path = image?.filePath ?? task?.localFilePath
          if (!path) return undefined
          const resolved = await this.resolveRecordedFile(entry, path,
            image?.mimeType ?? 'video/mp4', asset.fileName ?? asset.name, image?.contentHash)
          return 'filePath' in resolved ? resolved : undefined
        },
      }) }
    }
    if (source.kind === 'legacy_image_artifact') {
      const artifact = data.imageArtifacts.find((item) => item.id === source.artifactId)
      if (!artifact) throw new WorkbenchInputError('content_missing', 'The image result is missing.')
      return this.resolveRecordedFile(entry, artifact.filePath, artifact.mimeType, `${entry.title}.${artifact.mimeType === 'image/jpeg' ? 'jpg' : artifact.mimeType.split('/')[1]}`, artifact.contentHash)
    }
    if (source.kind === 'legacy_video_task') {
      const task = data.tasks.find((item) => item.id === source.taskId)
      if (!task?.localFilePath) throw new WorkbenchInputError('local_content_missing', 'The video has no available local result.')
      return this.resolveRecordedFile(entry, task.localFilePath, entry.mimeType ?? 'video/mp4', `${entry.title}.mp4`)
    }
    if (source.kind === 'generation_artifact') {
      const artifact = (await this.dependencies.listControlledArtifacts()).find((item) => item.id === source.artifactId)
      if (!artifact) throw new WorkbenchInputError('content_missing', 'The generated result is missing.')
      const resolved = await createControlledGenerationArtifactPathResolver(this.dependencies.dataDirectory)(artifact)
      if (!resolved) throw new WorkbenchInputError('local_content_missing', 'The generated file could not be resolved.')
      const mimeType = libraryArtifactMetadata(artifact).mimeType ?? entry.mimeType ?? 'application/octet-stream'
      const extension = mimeType === 'text/markdown' ? 'md' : mimeType === 'video/quicktime' ? 'mov' : mimeType === 'audio/wav' ? 'wav' : entry.contentKind === 'text' ? 'txt' : entry.contentKind === 'video' ? 'mp4' : entry.contentKind === 'audio' ? 'mp3' : 'png'
      return this.resolveRecordedFile(entry, resolved, mimeType, `${entry.title}.${extension}`, artifactHash(artifact))
    }
    throw new WorkbenchInputError('local_content_missing', 'This imported snapshot has no resolved local content.')
  }

  private async resolveRecordedFile(entry: LibraryEntry, filePath: string, mimeType: string, originalName: string, expectedHash?: string): Promise<ResolvedLibraryContent> {
    // The path comes only from an exact Main-owned persisted source identity, never renderer input.
    const info = await lstat(filePath)
    if (!info.isFile() || info.isSymbolicLink()) throw new WorkbenchInputError('unsafe_content', 'The content is not a regular local file.')
    const canonical = await realpath(filePath)
    const handle = await open(canonical, 'r')
    await handle.close()
    const key = `${canonical}:${expectedHash ?? ''}`, signature = `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`
    if (expectedHash && /^[a-f0-9]{64}$/u.test(expectedHash) && this.verifiedFiles.get(key) !== signature) {
      const hash = createHash('sha256')
      for await (const bytes of createReadStream(canonical)) hash.update(bytes as Buffer)
      if (hash.digest('hex') !== expectedHash) throw new WorkbenchInputError('content_integrity_failed', 'The source content failed its integrity check.')
      if (this.verifiedFiles.size >= 512) this.verifiedFiles.delete(this.verifiedFiles.keys().next().value!)
      this.verifiedFiles.set(key, signature)
    }
    return { entry, filePath: canonical, mimeType, sizeBytes: info.size, originalName }
  }

  private async syncNow(): Promise<void> {
    await this.projectSync?.()
    const [data, connections, artifacts] = await Promise.all([this.dependencies.readData(), this.dependencies.listCloudConnections(), this.dependencies.listControlledArtifacts()])
    const visiblePortableOutputs = new Set<string>()
    if (artifacts.some(artifact => artifact.origin === 'transferred_generation' && typeof artifact.metadata.portableOutputId === 'string')) {
      let cursor: string | undefined
      do {
        // Default snapshot visibility excludes prepared imports and merges not yet indexed.
        // Registry artifacts remain intact for recovery and original-file maintenance.
        const page = await this.dependencies.store.workbench({ type: 'listImportedSnapshots', input: { limit: 100, ...(cursor ? { cursor } : {}) } })
        for (const snapshot of page.items) for (const output of snapshot.outputs) visiblePortableOutputs.add(output.id)
        cursor = page.nextCursor
      } while (cursor)
    }
    const projections: WorkbenchSourceProjection[] = []
    const byUrl = new Map<string, LibrarySourceRef[]>()
    const addUrl = (url: string | undefined, source: LibrarySourceRef) => { if (url) byUrl.set(url, [...(byUrl.get(url) ?? []), source]) }
    for (const asset of data.assetCache.items) {
      if (asset.pendingProjectImportId) continue
      // These are adopted views of existing placements, not new independent library originals.
      if (asset.librarySelection) continue
      // Retained Canvas dependencies belong to the native input catalog, not the library.
      // Their real version outputs are still projected independently in the artifact loop below.
      if (asset.localAssetOwner?.kind === 'canvas_input') continue
      const source: LibrarySourceRef = { kind: 'legacy_asset', assetId: asset.id }
      if (asset.directorExportId) {
        const directorSource: LibrarySourceRef = { kind: 'director_export', exportId: asset.directorExportId }
        const output = await this.dependencies.store.workbench({ type: 'getDirectorOutput', input: { exportId: asset.directorExportId } })
        const canonical = await this.dependencies.store.workbench({ type: 'findSource', input: { source: directorSource } })
        const original = output ? await this.dependencies.store.workbench({ type: 'getManagedContent', input: { id: output.contentId } }) : undefined
        if (!output || !canonical || !original || original.sha256 !== asset.contentHash || original.sizeBytes !== asset.sizeBytes || original.contentKind !== kindOfAsset(asset)) throw new WorkbenchInputError('director_source_unavailable', 'A director reference no longer matches its recorded original.')
        projections.push({ source: directorSource, aliases: [source], contentKind: canonical.entry.contentKind, title: canonical.entry.title, createdAt: canonical.entry.createdAt, metadata: canonical.entry, placements: [{ scope: { kind: 'local' } }] })
        addUrl(asset.url, directorSource); addUrl(asset.assetUrl, directorSource)
        continue
      }
      const placements: WorkbenchSourceProjection['placements'][number][] = []
      if (asset.localFilePath) placements.push({ scope: { kind: 'local' } })
      const connection = connections.find((item) => asset.objectStorageConnectionId ? item.connectionId === asset.objectStorageConnectionId : item.connectionId === 'legacy-oss' && item.bucket === asset.objectStorageBucket && item.vendor === asset.objectStorageVendor)
      const publicUrl = safeLibraryPreviewUrl(asset.url)
      const importedPreview = await this.importedImagePreview(asset)
      if (connection?.connectionId && publicUrl?.startsWith('https://')) placements.push({ scope: { kind: 'cloud', connectionId: connection.connectionId } })
      if (asset.libraryKind === 'virtual_human' && !placements.some(item => item.scope.kind === 'local')) placements.push({ scope: { kind: 'local' } })
      if (!placements.length) continue
      const group = data.assetCache.groups.find((item) => item.id === asset.groupId)
      const metadata: WorkbenchSourceProjection['metadata'] = {
        ...(asset.libraryKind === 'virtual_human' ? { legacyRegistrationUnavailable: true } : {}),
        availability: asset.localFilePath ? 'unknown' : 'remote', ...(importedPreview || publicUrl ? { previewUrl: importedPreview ?? publicUrl! } : {}),
        ...(asset.mimeType ? { mimeType: asset.mimeType } : {}), ...(asset.sizeBytes !== undefined ? { sizeBytes: asset.sizeBytes } : {}), ...(asset.width !== undefined ? { width: asset.width } : {}), ...(asset.height !== undefined ? { height: asset.height } : {}),
      }
      projections.push({ source, contentKind: kindOfAsset(asset), title: asset.name || asset.id, createdAt: timestamp(asset.createdAt), metadata, placements, ...(asset.libraryKind === 'virtual_human' ? { legacyPortrait: true } : {}), ...(group ? { legacyGroup: { id: String(group.id), name: group.name } } : {}) })
      addUrl(asset.url, source); addUrl(asset.assetUrl, source)
    }
    for (const image of data.imageArtifacts) {
      const source: LibrarySourceRef = { kind: 'legacy_image_artifact', artifactId: image.id }
      const aliases = byUrl.get(image.fileUrl)
      projections.push({ source, ...(aliases?.length ? { aliases } : {}), contentKind: 'image', title: `Image ${image.id.slice(-10)}`, createdAt: timestamp(image.createdAt), metadata: { availability: 'available', mimeType: image.mimeType, ...(image.width !== undefined ? { width: image.width } : {}), ...(image.height !== undefined ? { height: image.height } : {}), sizeBytes: image.sizeBytes, ...(safeLibraryPreviewUrl(image.fileUrl) ? { previewUrl: image.fileUrl } : {}) }, placements: [{ scope: { kind: 'local' } }] })
      addUrl(image.fileUrl, source)
    }
    for (const task of data.tasks) {
      if (!task.localFilePath) continue
      const source: LibrarySourceRef = { kind: 'legacy_video_task', taskId: task.id }
      projections.push({ source, contentKind: 'video', title: videoSourceTitle(task.prompt ?? '', `Video ${task.id.slice(-10)}`), createdAt: timestamp(task.createdAt), metadata: { availability: 'available', mimeType: 'video/mp4', ...(safeLibraryPreviewUrl(task.localFileUrl) ? { previewUrl: task.localFileUrl! } : {}) }, placements: [{ scope: { kind: 'local' } }] })
      addUrl(task.localFileUrl, source)
    }
    for (const item of data.textLibraryItems ?? []) projections.push({ source: { kind: 'text_item', textItemId: item.id }, contentKind: 'text', title: item.title, createdAt: timestamp(item.createdAt), metadata: { availability: 'available', mimeType: item.format, sizeBytes: Buffer.byteLength(item.content, 'utf8') }, placements: [{ scope: { kind: 'local' } }] })
    for (const artifact of artifacts) {
      if (artifact.locator.kind !== 'controlled_local' || !['text', 'image', 'video', 'audio'].includes(artifact.mediaKind)) continue
      const portableOutputId = artifact.origin === 'transferred_generation' && typeof artifact.metadata.portableOutputId === 'string' ? artifact.metadata.portableOutputId : undefined
      if (portableOutputId !== undefined && !visiblePortableOutputs.has(portableOutputId)) continue
      const source: LibrarySourceRef = { kind: 'generation_artifact', artifactId: artifact.id }
      // Portable history owners are independent instances. A managed content URL identifies
      // immutable bytes, not the mutable asset or generation owner, so it cannot prove aliasing.
      const aliases = portableOutputId !== undefined ? undefined : byUrl.get(artifact.locator.url)
      projections.push({ source, ...(aliases?.length ? { aliases } : {}), contentKind: artifact.mediaKind, title: `${artifact.mediaKind === 'text' ? 'Text' : artifact.mediaKind === 'audio' ? 'Audio' : artifact.mediaKind === 'video' ? 'Video' : 'Image'} ${artifact.id.slice(-10)}`, createdAt: timestamp(artifact.createdAt), metadata: libraryArtifactMetadata(artifact), placements: [{ scope: { kind: 'local' } }] })
    }
    const changed = projections.filter((projection) => this.projectionHashes.get(sourceAliases(projection.source)) !== createHash('sha256').update(JSON.stringify(projection)).digest('hex'))
    for (let index = 0; index < changed.length; index += 250) {
      const batch = changed.slice(index, index + 250)
      await this.dependencies.store.workbench({ type: 'syncSources', input: { sources: batch } })
      batch.forEach((projection) => {
        this.projectionHashes.set(sourceAliases(projection.source), createHash('sha256').update(JSON.stringify(projection)).digest('hex'))
      })
    }
    this.lastSynced = Date.now()
  }

  private async directorImagePreview(asset: AssetItem, exportId: string): Promise<string | undefined> {
    // Scoped director copies are outside the legacy flat image directory. Serve the
    // same verified bytes from their frozen export without changing the asset locator.
    try {
      const output = await this.dependencies.store.workbench({ type: 'getDirectorOutput', input: { exportId } })
      if (output?.snapshot.kind !== 'image') return undefined
      const { content } = await this.dependencies.managed.resolve(output.contentId)
      if (content.contentKind !== 'image' || content.sha256 !== asset.contentHash ||
          content.sizeBytes !== asset.sizeBytes || content.mimeType !== asset.mimeType) return undefined
      return managedContentUrl(content.id)
    } catch {
      return undefined
    }
  }

  /** Compatibility hint only: deriving URLs from exact recorded identities is cheap.
   * Requested-page inspection and the controlled protocol verify bytes; syncing
   * the catalog must not hash every imported image before returning its first page. */
  private async importedImagePreview(asset: AssetItem): Promise<string | undefined> {
    if (asset.assetType !== 'Image' || !asset.localFilePath || !asset.contentHash || !/^[a-f0-9]{64}$/u.test(asset.contentHash)) return undefined
    const parts = relative(join(this.dependencies.dataDirectory, 'local-assets', 'project-imports'), asset.localFilePath).split(sep)
    const extension = extname(asset.localFilePath)
    if (parts.length !== 2 || !/^[a-zA-Z0-9_-]+$/u.test(parts[0]!) || parts[1] !== `${asset.id}${extension}`) return undefined
    try {
      const original = await this.dependencies.store.workbench({ type: 'getManagedContent', input: { id: `${asset.contentHash}${extension}` } })
      if (original?.contentKind === 'image' && original.sha256 === asset.contentHash && original.sizeBytes === asset.sizeBytes && original.mimeType === asset.mimeType) return managedContentUrl(original.id)
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT' && !(error instanceof WorkbenchInputError)) throw error
    }
    return undefined
  }
}

