import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { lstat, mkdir, mkdtemp, realpath, rmdir, unlink } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { BrowserWindow, OpenDialogOptions } from 'electron'
import { getAssetLibraryKind, type AssetItem, type EditSequence, type EditSequenceSource } from '@hoodmagic/video-core'
import { hasExactKeys, isRecord } from '@hoodmagic/video-core/src/workflowSanitizerPrimitives'
import { EDIT_PROJECT_ASSET_BATCH_LIMIT, type EditProjectAssetKind, type EditProjectAssetPreview, type EditProjectAssetReference } from '../../shared/ipc/editProjectAssets'
import { managedContentPreviewUrl, parseManagedContentLocator } from '../../shared/workbench/managedContentLocator'
import { libraryIdentity, libraryName, libraryRevision } from '../../shared/workbench/libraryValidation'
import { resolveAssetOriginal } from '../assets/AssetOriginalResolver'
import { inspectMp4Video } from '../assets/VideoInputMediaFacts'
import { readBoundedRegularFile } from '../images/readBoundedRegularFile'
import { withContentPublication } from '../persistence/ContentPublicationGate'
import { isLocalAbsolutePath } from '../videos/localVideoFfmpeg'
import { probeLocalVideoFile } from '../videos/LocalVideoMediaService'
import type { ManagedWorkbenchContent } from '../workbench/WorkbenchStoreContracts'
import { MAX_WORKBENCH_FILE_BYTES } from '../workbench/library/ManagedContentStore'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { isMissingLibraryContent } from '../workbench/library/WorkbenchLibrarySources'

const STILL_DURATION_MS = 86_400_000
const MP4_INSPECTION_LIMIT = 200 * 1024 ** 2
const MEDIA_EXTENSIONS = {
  png: 'image', jpg: 'image', webp: 'image', mp4: 'video', webm: 'video',
  wav: 'audio', mp3: 'audio', m4a: 'audio', ogg: 'audio',
} as const satisfies Record<string, EditProjectAssetKind>
const assetIdPattern = new RegExp(`^([a-f0-9]{64})\\.(${Object.keys(MEDIA_EXTENSIONS).join('|')})$`, 'u')
const parseAssetId = (value: unknown) => {
  if (typeof value !== 'string') return undefined
  const match = assetIdPattern.exec(value)
  if (!match) return undefined
  return { hash: match[1]!, kind: MEDIA_EXTENSIONS[match[2] as keyof typeof MEDIA_EXTENSIONS] }
}
const nodeIdFor = (assetId: string) => `edit-asset-${createHash('sha256').update(assetId).digest('hex')}`
const error = (code: string) => new Error(`edit_project_asset_${code}`)
const noAuthorizationCheck: () => void = () => undefined
const localFile = (value: unknown): value is string => typeof value === 'string' && value.length <= 32767 && !value.includes('\0') && isLocalAbsolutePath(value)
const assetIo = async <T>(action: () => Promise<T>): Promise<T> => {
  try { return await action() } catch (cause) {
    // Raw Node errors carry absolute paths; only stable domain codes cross IPC.
    if (isMissingLibraryContent(cause)) throw error('unavailable')
    const code = (cause as { code?: string })?.code
    if (code === 'content_integrity_failed' || code === 'content_identity_conflict') throw error('integrity_failed')
    if (code === 'library_selection_changed' || code === 'entry_missing') throw error('library_selection_changed')
    if (code === 'ENOSPC' || code === 'storage_full') throw error('storage_full')
    if (cause instanceof Error && /^edit_project_[a-z0-9_]+$/u.test(cause.message)) throw cause
    throw error('unreadable')
  }
}

export function sanitizeEditProjectAssetReference(value: unknown): EditProjectAssetReference | undefined {
  if (!isRecord(value) || !hasExactKeys(value, ['id', 'name', 'kind', 'source'], ['hasAudio']) || !isRecord(value.source) ||
      !hasExactKeys(value.source, ['nodeId', 'assetId', 'contentHash', 'durationMs'])) return undefined
  const identity = parseAssetId(value.id)
  if (!identity || typeof value.id !== 'string' || typeof value.name !== 'string' || value.kind !== identity.kind ||
      value.source.assetId !== value.id || value.source.nodeId !== nodeIdFor(value.id) || value.source.contentHash !== identity.hash ||
      typeof value.source.durationMs !== 'number' || !Number.isSafeInteger(value.source.durationMs) || value.source.durationMs < 1 || value.source.durationMs > STILL_DURATION_MS ||
      (value.kind === 'image' && value.source.durationMs !== STILL_DURATION_MS) ||
      (Object.hasOwn(value, 'hasAudio') && (value.kind !== 'video' || typeof value.hasAudio !== 'boolean'))) return undefined
  try { if (libraryName(value.name) !== value.name) return undefined } catch { return undefined }
  return value as EditProjectAssetReference
}

const exactContent = (content: ManagedWorkbenchContent, id: string): boolean => {
  const identity = parseAssetId(id)
  return Boolean(identity && content.id === id && content.sha256 === identity.hash && content.contentKind === identity.kind)
}

export type EditProjectAssetLibrary = Readonly<{
  managed: Pick<WorkbenchLibraryService['managed'], 'importFile' | 'resolve' | 'store'>
  sources: Pick<WorkbenchLibraryService['sources'], 'requireSelection' | 'resolveLocal'>
}>

type Dependencies = Readonly<{
  directory: string
  library(): Promise<EditProjectAssetLibrary>
  chooseFiles(options: OpenDialogOptions, owner?: BrowserWindow): Promise<readonly string[] | undefined>
  findLibraryAsset?(assetId: string): Promise<AssetItem | undefined>
}>

/** Prepares verified originals for EditProjectService. It never writes project state or owns another history. */
export class EditProjectAssets {
  constructor(private readonly deps: Dependencies) {}

  async importFiles(input: unknown, authorize = noAuthorizationCheck, owner?: BrowserWindow): Promise<readonly EditProjectAssetReference[] | undefined> {
    if (!isRecord(input) || !hasExactKeys(input, [], ['files'])) throw error('request_invalid')
    const files = Object.hasOwn(input, 'files') ? input.files : await this.pick(true, authorize, owner)
    if (files === undefined && !Object.hasOwn(input, 'files')) return undefined
    if (!Array.isArray(files) || files.length < 1 || files.length > EDIT_PROJECT_ASSET_BATCH_LIMIT || !files.every(localFile)) throw error('batch_invalid')
    authorize()
    const library = await assetIo(() => this.deps.library())
    return assetIo(() => withContentPublication(this.deps.directory, async () => {
      const references = new Map<string, EditProjectAssetReference>()
      for (const file of new Set<string>(files)) {
        authorize()
        if (!localFile(await realpath(file))) throw error('file_invalid')
        const { content } = await library.managed.importFile(file)
        if (!references.has(content.id)) references.set(content.id, await this.prepare(library, content, basename(file)))
      }
      authorize()
      for (const asset of references.values()) await this.retain(library, asset.id)
      authorize()
      return [...references.values()]
    }))
  }

  async referenceLibrary(input: unknown, authorize = noAuthorizationCheck): Promise<EditProjectAssetReference> {
    if (!isRecord(input)) throw error('request_invalid')
    const assetId = hasExactKeys(input, ['assetId']) ? libraryIdentity(input.assetId) : undefined
    const selection = hasExactKeys(input, ['selection']) ? input.selection : undefined
    if (!assetId && (!isRecord(selection) || !hasExactKeys(selection, ['entryId', 'placementId', 'expectedEntryRevision', 'expectedPlacementRevision']))) throw error('request_invalid')
    authorize()
    const library = await assetIo(() => this.deps.library())
    return assetIo(() => withContentPublication(this.deps.directory, async () => {
      let reference: EditProjectAssetReference
      if (assetId) reference = await this.prepareLegacyLibraryAsset(library, assetId)
      else {
        const value = selection as Record<string, unknown>
        const entryId = libraryIdentity(value.entryId), placementId = libraryIdentity(value.placementId)
        const entryRevision = libraryRevision(value.expectedEntryRevision), placementRevision = libraryRevision(value.expectedPlacementRevision)
        const { stored, placement } = await library.sources.requireSelection(entryId, placementId, entryRevision, placementRevision)
        if (placement.scope.kind !== 'local') throw error('library_requires_local')
        const entry = stored.entry
        if (entry.contentKind !== 'video' && entry.contentKind !== 'image' && entry.contentKind !== 'audio') throw error('unsupported_kind')
        const content = entry.source.kind === 'managed_file' ? (await library.managed.resolve(entry.source.fileId)).content : await (async () => {
          const original = await library.sources.resolveLocal(entry)
          if (!('filePath' in original) || !localFile(original.filePath)) throw error('library_requires_local')
          authorize()
          const { content } = await library.managed.importFile(original.filePath, { originalName: original.originalName })
          if (content.sizeBytes !== original.sizeBytes) throw error('identity_mismatch')
          return content
        })()
        if (content.contentKind !== entry.contentKind) throw error('identity_mismatch')
        reference = await this.prepare(library, content, entry.title)
        await library.sources.requireSelection(entryId, placementId, entryRevision, placementRevision)
      }
      authorize()
      await this.retain(library, reference.id)
      authorize()
      return reference
    }))
  }

  async preview(asset: EditProjectAssetReference): Promise<EditProjectAssetPreview> {
    this.checkReference(asset)
    const original = await assetIo(() => this.resolveOriginal(asset.source))
    return original ? { assetId: asset.id, missing: false, url: original.url } : { assetId: asset.id, missing: true }
  }

  assertUnused(asset: EditProjectAssetReference, sequence: EditSequence): void {
    this.checkReference(asset)
    if (sequence.tracks.some(track => track.clips.some(clip => clip.source.assetId === asset.id))) throw error('in_use')
  }

  async relink(asset: EditProjectAssetReference, input: unknown, authorize = noAuthorizationCheck, owner?: BrowserWindow): Promise<EditProjectAssetPreview | undefined> {
    this.checkReference(asset)
    if (!isRecord(input) || !hasExactKeys(input, [], ['file'])) throw error('request_invalid')
    const file = Object.hasOwn(input, 'file') ? input.file : (await this.pick(false, authorize, owner))?.[0]
    if (file === undefined && !Object.hasOwn(input, 'file')) return undefined
    if (!localFile(file)) throw error('file_invalid')
    authorize()
    const library = await assetIo(() => this.deps.library())
    return assetIo(() => withContentPublication(this.deps.directory, async () => {
      const registered = await library.managed.store.workbench({ type: 'getManagedContent', input: { id: asset.id } })
      if (registered && !exactContent(registered, asset.id)) throw error('identity_mismatch')
      await this.withExactFile(file, asset.source.contentHash, registered?.sizeBytes, async staged => {
        authorize()
        const { content } = await library.managed.importFile(staged, { originalName: registered?.originalName ?? basename(file) })
        if (!exactContent(content, asset.id)) throw error('identity_mismatch')
        await library.managed.resolve(asset.id)
        authorize()
        await this.retain(library, asset.id)
      })
      authorize()
      return { assetId: asset.id, missing: false, url: managedContentPreviewUrl(asset.id) }
    }))
  }

  async resolveForClip(asset: EditProjectAssetReference, sourceNodeId?: string): Promise<Pick<EditProjectAssetReference, 'kind' | 'source' | 'hasAudio'>> {
    this.checkReference(asset)
    const original = await assetIo(() => this.resolveOriginal(asset.source))
    if (!original) throw error('unavailable')
    const hasAudio = asset.kind === 'video' ? asset.hasAudio ?? (await assetIo(() => probeLocalVideoFile(original.filePath))).hasAudio : undefined
    return { kind: asset.kind, source: sourceNodeId === undefined ? asset.source : { ...asset.source, nodeId: sourceNodeId },
      ...(hasAudio === undefined ? {} : { hasAudio }) }
  }

  /** Shared by source monitor and timeline playback/export. A missing blob never resolves to a lookalike or a remote URL. */
  async resolveOriginal(source: EditSequenceSource): Promise<{ filePath: string; url: string } | undefined> {
    const identity = parseAssetId(source.assetId)
    if (source.output || !identity || source.contentHash !== identity.hash) return undefined
    const library = await this.deps.library()
    try {
      const { content, filePath } = await library.managed.resolve(source.assetId)
      if (!exactContent(content, source.assetId)) throw error('identity_mismatch')
      return { filePath, url: managedContentPreviewUrl(content.id) }
    } catch (cause) { if (isMissingLibraryContent(cause)) return undefined; throw cause }
  }

  private checkReference(asset: EditProjectAssetReference): void {
    if (!sanitizeEditProjectAssetReference(asset)) throw error('reference_invalid')
  }

  private async pick(multiple: boolean, authorize: () => void, owner?: BrowserWindow) {
    authorize()
    const paths = await assetIo(() => this.deps.chooseFiles({
      title: multiple ? '导入剪辑素材' : '重连原件',
      properties: multiple ? ['openFile', 'multiSelections', 'dontAddToRecent'] : ['openFile', 'dontAddToRecent'],
      filters: multiple ? [{ name: '视频 / 图片 / 音频', extensions: [...Object.keys(MEDIA_EXTENSIONS), 'jpeg', 'mov'] }] : [{ name: '所有文件', extensions: ['*'] }],
    }, owner))
    authorize()
    return paths
  }

  private async prepareLegacyLibraryAsset(library: EditProjectAssetLibrary, id: string): Promise<EditProjectAssetReference> {
    const item = await this.deps.findLibraryAsset?.(id)
    if (!item || item.id !== id || item.status !== 'Active' || getAssetLibraryKind(item) !== 'local' || item.sourceType === 'remote' ||
        item.libraryOrigin === 'cloud' || item.librarySelection?.origin === 'cloud' || item.pendingProjectImportId) throw error('library_requires_local')
    const kind = item.assetType === 'Video' ? 'video' : item.assetType === 'Image' ? 'image' : item.assetType === 'Audio' ? 'audio' : undefined
    if (!kind) throw error('unsupported_kind')
    const locator = parseManagedContentLocator(item.assetUrl) ?? (item.url ? parseManagedContentLocator(item.url) : undefined)
    const original = await resolveAssetOriginal(item, library)
    if (!localFile(original.filePath)) throw error('library_requires_local')
    const ingest = async (file: string) => (await library.managed.importFile(file, { originalName: original.originalName })).content
    const content = locator ? (await library.managed.resolve(locator.id)).content : item.contentHash
      ? await this.withExactFile(original.filePath, item.contentHash, original.sizeBytes, ingest) : await ingest(original.filePath)
    if (content.contentKind !== kind || content.sizeBytes !== original.sizeBytes || (item.contentHash && item.contentHash !== content.sha256)) throw error('identity_mismatch')
    const current = await this.deps.findLibraryAsset?.(id)
    if (!current || current.updatedAt !== item.updatedAt || current.contentHash !== item.contentHash || current.status !== item.status || current.assetUrl !== item.assetUrl || current.localFilePath !== item.localFilePath) throw error('library_selection_changed')
    return this.prepare(library, content, item.name)
  }

  private async prepare(library: EditProjectAssetLibrary, content: ManagedWorkbenchContent, displayName: string): Promise<EditProjectAssetReference> {
    const identity = parseAssetId(content.id)
    if (!identity || !exactContent(content, content.id)) throw error('unsupported_kind')
    const { filePath } = await library.managed.resolve(content.id)
    const facts = await probeLocalVideoFile(filePath)
    if (facts.kind !== identity.kind) throw error('unsupported_kind')
    // Prefer true video-track duration over ffmpeg's rounded container header when available.
    const precise = identity.kind === 'video' && content.id.endsWith('.mp4') && content.sizeBytes <= MP4_INSPECTION_LIMIT
      ? await (async () => {
        const bytes = await readBoundedRegularFile(filePath, MP4_INSPECTION_LIMIT)
        if (createHash('sha256').update(bytes).digest('hex') !== identity.hash) throw error('identity_mismatch')
        try { return inspectMp4Video(bytes).durationSeconds } catch { return undefined }
      })() : undefined
    await library.managed.resolve(content.id)
    // A mathematically integral track duration such as 30 frames at 30000/1001 can be 1000.9999999999999 in IEEE-754.
    const durationMs = identity.kind === 'image' ? STILL_DURATION_MS : precise === undefined ? facts.durationMs : Math.floor(precise * 1000 + 1e-8)
    if (!durationMs || !Number.isSafeInteger(durationMs) || durationMs > STILL_DURATION_MS) throw error('timing_unavailable')
    return { id: content.id, name: libraryName(displayName), kind: identity.kind,
      ...(identity.kind === 'video' ? { hasAudio: facts.hasAudio } : {}), source: { assetId: content.id, contentHash: identity.hash, nodeId: nodeIdFor(content.id), durationMs } }
  }

  private async retain(library: EditProjectAssetLibrary, contentId: string): Promise<void> {
    // Reference removal is reversible; do not drop blobs that an older project revision or undo still needs.
    await library.managed.store.workbench({ type: 'retainContentRoot', input: {
      ownerKind: 'operation', ownerId: 'edit-project-managed-originals', referenceId: contentId, contentId,
    } })
  }

  /** Validate the staged snapshot, not a path hashed and subsequently reopened for replacement. */
  private async withExactFile<T>(file: string, expectedHash: string, expectedSize: number | undefined, use: (staged: string) => Promise<T>): Promise<T> {
    const before = await lstat(file), canonical = await realpath(file)
    if (!before.isFile() || before.isSymbolicLink() || !localFile(canonical) || before.size < 1 || before.size > MAX_WORKBENCH_FILE_BYTES) throw error('file_invalid')
    if (expectedSize !== undefined && before.size !== expectedSize) throw error('identity_mismatch')
    const root = join(this.deps.directory, 'edit-projects')
    await mkdir(root, { recursive: true })
    const folder = await mkdtemp(join(root, '.relink-'))
    const staged = join(folder, 'original.part')
    const hash = createHash('sha256')
    let size = 0
    const meter = new Transform({ transform(bytes: Buffer, _encoding, done) {
      size += bytes.length
      if (size > before.size) return done(error('identity_mismatch'))
      hash.update(bytes)
      done(null, bytes)
    } })
    try {
      await pipeline(createReadStream(canonical), meter, createWriteStream(staged, { flags: 'wx', mode: 0o600 }))
      const after = await lstat(file)
      if (!after.isFile() || after.isSymbolicLink() || before.dev !== after.dev || before.ino !== after.ino ||
          before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs || await realpath(file) !== canonical ||
          size !== before.size || hash.digest('hex') !== expectedHash) throw error('identity_mismatch')
      return await use(staged)
    } finally {
      await unlink(staged).catch(() => undefined)
      await rmdir(folder).catch(() => undefined)
    }
  }
}
