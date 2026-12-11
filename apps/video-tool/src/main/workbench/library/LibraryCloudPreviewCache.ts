import { randomUUID } from 'node:crypto'
import { lstat, mkdir, realpath, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { VideoToolData } from '@hoodmagic/storage'
import type { LibraryEntry } from '../../../shared/workbench/libraryContracts'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { downloadSafeRemoteImage } from '../../images/safeRemoteImageDownload'
import { safeLibraryPreviewUrl, workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ManagedWorkbenchContent, WorkbenchStoredEntry, WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { ManagedContentStore } from './ManagedContentStore'
import type { ResolvedLibraryContent } from './WorkbenchLibrarySources'

type CloudPlacement = WorkbenchStoredEntry['placements'][number]
type Original = Readonly<{ content: ManagedWorkbenchContent; filePath: string }>
type LegacyProof = Readonly<{ contentHash: string | undefined; sizeBytes: number | undefined; url: string | undefined }>

/** Only captured, registered cloud objects may be prepared. Listing never calls this class. */
export class LibraryCloudPreviewCache {
  private readonly pending = new Map<string, Promise<Original>>()
  private readonly aborts = new Set<AbortController>()
  private readonly lanes: Promise<unknown>[] = [Promise.resolve(), Promise.resolve()]
  private lane = 0
  private stopped = false
  constructor(
    private readonly dependencies: Readonly<{
      managed: ManagedContentStore
      store: WorkbenchStorePort
      resolveLocal(entry: LibraryEntry): Promise<ResolvedLibraryContent>
      requireEntry(id: string): Promise<WorkbenchStoredEntry>
      readData(): Promise<VideoToolData>
      downloadOriginal?: typeof downloadSafeRemoteImage
    }>,
  ) {}

  async original(stored: WorkbenchStoredEntry, placement: CloudPlacement): Promise<Original> {
    const proof = await this.legacyProof(stored.entry, placement)
    const key = this.identity(stored.entry, placement, proof)
    const previous = this.pending.get(key)
    if (previous) return previous
    const lane = this.lane++ % this.lanes.length
    const task = (this.lanes[lane] ?? Promise.resolve())
      .catch(() => {})
      .then(() => this.prepare(stored, placement, key, proof))
    this.lanes[lane] = task
    this.pending.set(key, task)
    void task
      .finally(() => {
        if (this.pending.get(key) === task) this.pending.delete(key)
      })
      .catch(() => {})
    return task
  }

  async dispose(): Promise<void> {
    this.stopped = true
    for (const abort of this.aborts) abort.abort()
    await Promise.allSettled([...this.pending.values()])
  }

  private async legacyProof(entry: LibraryEntry, placement: CloudPlacement): Promise<LegacyProof | undefined> {
    if (entry.source.kind !== 'legacy_asset') return undefined
    const assetId = entry.source.assetId
    const asset = (await this.dependencies.readData()).assetCache.items.find((item) => item.id === assetId)
    if (!asset) return undefined
    if (
      placement.scope.kind !== 'cloud' ||
      (asset.objectStorageConnectionId && asset.objectStorageConnectionId !== placement.scope.connectionId)
    )
      throw new WorkbenchInputError('preview_identity_changed', 'The cloud material belongs to a different connection.')
    const url = [asset.url, asset.assetUrl].find((value) => safeLibraryPreviewUrl(value)?.startsWith('https://'))
    return { contentHash: asset.contentHash, sizeBytes: asset.sizeBytes, url }
  }
  private identity(entry: LibraryEntry, placement: CloudPlacement, proof?: LegacyProof): string {
    return workbenchFingerprint({
      entryId: entry.id,
      source: entry.source,
      revision: entry.revision,
      contentKind: entry.contentKind,
      sizeBytes: entry.sizeBytes,
      mimeType: entry.mimeType,
      placementId: placement.id,
      placementRevision: placement.revision,
      scope: placement.scope,
      cloudObject: placement.cloudObject,
      legacyUrl: placement.cloudObject ? undefined : entry.previewUrl,
      legacyProof: proof,
    })
  }
  private async assertCurrent(entry: LibraryEntry, placement: CloudPlacement, key: string): Promise<void> {
    const current = await this.dependencies.requireEntry(entry.id)
    const selected = current.placements.find(
      (item) => item.id === placement.id && !item.deletedAt && item.scope.kind === 'cloud',
    )
    if (!selected || this.identity(current.entry, selected, await this.legacyProof(current.entry, selected)) !== key)
      throw new WorkbenchInputError(
        'preview_identity_changed',
        'The cloud placement changed while its preview was being prepared.',
      )
  }
  private assertContent(
    entry: LibraryEntry,
    placement: CloudPlacement,
    content: ManagedWorkbenchContent,
    proof?: LegacyProof,
  ): void {
    if (
      content.contentKind !== entry.contentKind ||
      (entry.sizeBytes !== undefined && entry.sizeBytes !== content.sizeBytes) ||
      (entry.mimeType && entry.mimeType !== content.mimeType) ||
      (placement.cloudObject?.contentHash && placement.cloudObject.contentHash !== content.sha256) ||
      (proof?.contentHash && proof.contentHash !== content.sha256) ||
      (proof?.sizeBytes !== undefined && proof.sizeBytes !== content.sizeBytes)
    )
      throw new WorkbenchInputError('cloud_content_mismatch', 'The cloud preview does not match its recorded original.')
  }
  private async prepare(
    stored: WorkbenchStoredEntry,
    placement: CloudPlacement,
    key: string,
    proof?: LegacyProof,
  ): Promise<Original> {
    if (this.stopped) throw new WorkbenchInputError('runtime_closing', 'The library is closing.')
    if (
      placement.scope.kind !== 'cloud' ||
      placement.deletedAt ||
      !['image', 'video', 'audio'].includes(stored.entry.contentKind)
    )
      throw new WorkbenchInputError('preview_unavailable', 'This placement has no media preview.')
    const { managed, store } = this.dependencies,
      entry = stored.entry,
      ownerId = `cloud-preview:${key}`
    await this.assertCurrent(entry, placement, key)
    const cached = await store.workbench({
      type: 'getManagedRoot',
      input: { ownerKind: 'library', ownerId, referenceId: 'original' },
    })
    if (cached) {
      try {
        const original = await managed.resolve(cached.id)
        this.assertContent(entry, placement, original.content, proof)
        await this.assertCurrent(entry, placement, key)
        return original
      } catch (error) {
        if ((error as { code?: string }).code === 'preview_identity_changed') throw error
      }
    }
    const abort = new AbortController()
    this.aborts.add(abort)
    let temporary: string | undefined
    try {
      let original: Original | undefined
      try {
        const local = await this.dependencies.resolveLocal(entry)
        if ('filePath' in local) {
          if (entry.source.kind === 'managed_file') {
            const retained = await managed.resolve(entry.source.fileId)
            this.assertContent(entry, placement, retained.content, proof)
            original = retained
          } else {
            const imported = await managed.importFile(local.filePath, {
              signal: abort.signal,
              originalName: local.originalName,
            })
            this.assertContent(entry, placement, imported.content, proof)
            original = await managed.resolve(imported.content.id)
          }
        }
      } catch {
        /* A cloud placement can still be read when its old local copy is absent or damaged. */
      }
      if (!original) {
        const url = placement.cloudObject?.publicUrl ?? proof?.url ?? entry.previewUrl
        if (!url || !safeLibraryPreviewUrl(url)?.startsWith('https://'))
          throw new WorkbenchInputError(
            'remote_preview_unavailable',
            'The cloud placement has no recorded public HTTPS original.',
          )
        const maxBytes = entry.contentKind === 'image' ? 64 * 1024 ** 2 : 256 * 1024 ** 2
        if (entry.sizeBytes !== undefined && entry.sizeBytes > maxBytes)
          throw new WorkbenchInputError(
            'remote_preview_too_large',
            'This original exceeds the bounded preview cache. Export it to open externally.',
          )
        const downloaded = await (this.dependencies.downloadOriginal ?? downloadSafeRemoteImage)(url, {
          maxBytes,
          timeoutMs: 20_000,
          signal: abort.signal,
        })
        abort.signal.throwIfAborted()
        if (downloaded.bytes.byteLength > maxBytes)
          throw new WorkbenchInputError(
            'remote_preview_too_large',
            'The cloud original exceeds the bounded preview cache.',
          )
        const directory = join(managed.directory, 'staging')
        await mkdir(directory, { recursive: true })
        for (const path of [managed.directory, directory]) {
          const info = await lstat(path)
          if (!info.isDirectory() || info.isSymbolicLink() || (await realpath(path)) !== resolve(path))
            throw new WorkbenchInputError(
              'unsafe_content_directory',
              'The preview cache is not a regular managed directory.',
            )
        }
        temporary = join(directory, `cloud-preview-${randomUUID()}.part`)
        await writeFile(temporary, downloaded.bytes, { flag: 'wx', mode: 0o600 })
        const imported = await managed.importFile(temporary, {
          signal: abort.signal,
          originalName: new URL(url).pathname.split('/').pop() || entry.title,
        })
        this.assertContent(entry, placement, imported.content, proof)
        original = await managed.resolve(imported.content.id)
      }
      abort.signal.throwIfAborted()
      await this.assertCurrent(entry, placement, key)
      await store.workbench({
        type: 'retainContentRoot',
        input: { ownerKind: 'library', ownerId, referenceId: 'original', contentId: original.content.id },
      })
      return managed.resolve(original.content.id)
    } finally {
      this.aborts.delete(abort)
      if (temporary) await unlink(temporary).catch(() => undefined)
    }
  }
}
