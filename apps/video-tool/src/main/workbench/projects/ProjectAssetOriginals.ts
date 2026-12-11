import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { VideoToolData } from '@hoodmagic/storage'
import {
  type AssetItem,
  createPrimaryWorkflow,
  parseWorkflowPromptMentions,
  type WorkflowDocument,
} from '@hoodmagic/video-core'
import sharp from 'sharp'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import { parseManagedContentLocator } from '../../../shared/workbench/managedContentLocator'
import { resolveAssetOriginal } from '../../assets/AssetOriginalResolver'
import { decodeAudioWaveform } from '../../features/generation/audio/AudioWaveformService'
import type { AtomicGenerationRuntimeProjection } from '../../features/generation/GenerationRuntimeReadModel'
import { createControlledGenerationArtifactPathResolver } from '../../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { readBoundedRegularFile } from '../../images/readBoundedRegularFile'
import { downloadSafeRemoteImage } from '../../images/safeRemoteImageDownload'
import { withContentPublication } from '../../persistence/ContentPublicationGate'
import { inspectVideoDisplayFacts } from '../../videos/videoDisplayFacts'
import { MAX_WORKBENCH_FILE_BYTES, type ManagedContentStore } from '../library/ManagedContentStore'
import { isMissingLibraryContent } from '../library/WorkbenchLibrarySources'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ManagedWorkbenchContent } from '../WorkbenchStoreContracts'
import type { ProjectOriginalSource } from './CanvasProjectCollector'

const sourceIdentity = (asset: AssetItem): string =>
  workbenchFingerprint({
    id: asset.id,
    kind: asset.assetType,
    urls: [asset.assetUrl ?? null, asset.url ?? null],
    hash: asset.contentHash ?? null,
    size: asset.sizeBytes ?? null,
    mime: asset.mimeType ?? null,
  })
const originalReference = (asset: AssetItem) => `asset-original:${sourceIdentity(asset)}`
const assertOriginalIdentity = (asset: AssetItem, content: ManagedWorkbenchContent): void => {
  if (
    content.contentKind !== asset.assetType.toLowerCase() ||
    (asset.contentHash && content.sha256 !== asset.contentHash) ||
    (asset.sizeBytes !== undefined && asset.sizeBytes !== content.sizeBytes) ||
    (asset.mimeType && asset.mimeType !== content.mimeType)
  )
    throw new WorkbenchInputError(
      'project_source_identity_changed',
      'The original does not match the recorded material.',
    )
}

/** Main-only original resolution. Remote preparation precedes the frozen collector. */
export class ProjectAssetOriginals {
  private readonly prepared = new Map<string, { contentId: string; identity: string }>()
  private readonly readable = new Set<string>()
  constructor(
    private readonly d: {
      dataDirectory: string
      managed: ManagedContentStore
      readData(): Promise<VideoToolData>
      getWorkflow(id: string): Promise<WorkflowDocument>
      getProjection(id: string): Promise<AtomicGenerationRuntimeProjection>
      download?: typeof downloadSafeRemoteImage
    },
  ) {}

  resolve(assetId: string, operationId?: string): Promise<ProjectOriginalSource | undefined> {
    // Resolution plus retention is atomic with respect to managed-content GC.
    return operationId
      ? withContentPublication(this.d.dataDirectory, () => this.resolveOriginal(assetId, operationId))
      : this.resolveOriginal(assetId)
  }

  private async resolveOriginal(assetId: string, operationId?: string): Promise<ProjectOriginalSource | undefined> {
    const data = await this.d.readData(),
      asset = data.assetCache.items.find((item) => item.id === assetId)
    if (!asset) return undefined
    const expectedHash = asset.contentHash ? { expectedHash: asset.contentHash } : {}
    try {
      const original = await resolveAssetOriginal(asset, {
        managed: this.d.managed,
        resolveControlledLocator: async (url) => {
          const image = data.imageArtifacts.find((item) => item.fileUrl === url)
          if (image) return { filePath: image.filePath, mimeType: image.mimeType }
          const task = data.tasks.find((item) => item.localFileUrl === url)
          if (task?.localFilePath) return { filePath: task.localFilePath, mimeType: 'video/mp4' }
          // Exact persisted locators, never guessed filenames or Renderer paths.
          for (const item of data.workspaceItems.filter((item) => item.kind === 'canvas')) {
            const projection = await this.d.getProjection(createPrimaryWorkflow(item.workflowOwnerId).id)
            const artifact = projection.artifacts.find(
              (item) => item.locator.kind === 'controlled_local' && item.locator.url === url,
            )
            if (!artifact) continue
            const filePath = await createControlledGenerationArtifactPathResolver(this.d.dataDirectory)(artifact)
            if (filePath)
              return {
                filePath,
                mimeType:
                  typeof artifact.metadata.mimeType === 'string'
                    ? artifact.metadata.mimeType
                    : 'application/octet-stream',
              }
          }
          return undefined
        },
      })
      const managedLocator =
        parseManagedContentLocator(asset.assetUrl) ?? (asset.url ? parseManagedContentLocator(asset.url) : undefined)
      const verifiedHash = await this.assertReadableOriginal(asset, original.filePath, asset.contentHash)
      if (
        operationId &&
        managedLocator &&
        original.filePath === join(this.d.managed.directory, 'blobs', managedLocator.id)
      )
        await this.retain(operationId, asset, managedLocator.id)
      return {
        kind: 'file',
        filePath: original.filePath,
        name: original.originalName,
        expectedHash: asset.contentHash ?? verifiedHash,
      }
    } catch (error) {
      if (!isMissingLibraryContent(error)) throw error
    }
    let cached = this.prepared.get(asset.id)
    if (cached?.identity !== sourceIdentity(asset)) {
      this.prepared.delete(asset.id)
      cached = undefined
    }
    if (!cached && operationId) {
      // A durable operation root lets an interrupted capture resume after restart
      // even if its remote URL has expired. The key includes the exact source identity.
      const retained = await this.d.managed.store.workbench({
        type: 'getManagedRoot',
        input: { ownerKind: 'operation', ownerId: operationId, referenceId: originalReference(asset) },
      })
      if (retained) cached = { contentId: retained.id, identity: sourceIdentity(asset) }
      else if (asset.contentHash && /^[a-f0-9]{64}$/u.test(asset.contentHash)) {
        // A strongly identified original retained by an earlier export/template
        // can outlive this process and its remote URL. Only recorded managed
        // contents are considered; URL, filename and preview similarity are not identities.
        const rooted = await this.d.managed.store.workbench({ type: 'listManagedRoots', input: {} })
        const original = rooted.find(
          (content) => content.sha256 === asset.contentHash && content.contentKind === asset.assetType.toLowerCase(),
        )
        if (original) cached = { contentId: original.id, identity: sourceIdentity(asset) }
      }
    }
    if (cached) {
      try {
        const original = await this.d.managed.resolve(cached.contentId)
        assertOriginalIdentity(asset, original.content)
        await this.assertReadableOriginal(asset, original.filePath, original.content.sha256)
        if (operationId) await this.retain(operationId, asset, original.content.id)
        this.prepared.set(asset.id, cached)
        return { kind: 'file', filePath: original.filePath, name: asset.fileName || asset.name, ...expectedHash }
      } catch (error) {
        if (!isMissingLibraryContent(error)) throw error
        this.prepared.delete(asset.id)
      }
    }
    return undefined
  }

  async prepare(
    workspaceItemId: string,
    operationId: string,
    signal: AbortSignal,
    snapshot?: { workflow: WorkflowDocument; projection: AtomicGenerationRuntimeProjection },
  ): Promise<void> {
    const owner = (await this.d.readData()).workspaceItems.find(item => item.id === workspaceItemId && item.kind === 'canvas')
    if (!owner || owner.kind !== 'canvas') throw new WorkbenchInputError('project_owner_missing', 'The Canvas no longer exists.')
    const workflow = snapshot?.workflow ?? (await this.d.getWorkflow(createPrimaryWorkflow(owner.workflowOwnerId).id))
    if (workflow.projectId !== owner.workflowOwnerId) throw new WorkbenchInputError('project_snapshot_changed', 'The Canvas owner changed before preparing its originals.')
    const projection = snapshot?.projection ?? (await this.d.getProjection(workflow.id))
    const referenced = new Set<string>()
    let visited = 0
    const visit = (value: unknown, depth = 0): void => {
      if (++visited > 200_000 || depth > 64)
        throw new WorkbenchInputError(
          'project_snapshot_limit',
          'The project input dependency snapshot exceeds the safety limit.',
        )
      if (Array.isArray(value)) {
        for (const item of value) visit(item, depth + 1)
        return
      }
      if (typeof value === 'string') {
        for (const part of parseWorkflowPromptMentions(value)) if (part.type === 'asset') referenced.add(part.assetId)
        return
      }
      if (!value || typeof value !== 'object') return
      for (const [key, child] of Object.entries(value)) {
        if (key === 'assetId' && typeof child === 'string') referenced.add(child)
        else visit(child, depth + 1)
      }
    }
    visit(workflow)
    visit(projection.runs.map((run) => ({ input: run.inputSnapshot, configuration: run.configurationSnapshot })))
    const data = await this.d.readData()
    for (const assetId of referenced) {
      signal.throwIfAborted()
      if (await this.resolve(assetId, operationId)) continue
      const asset = data.assetCache.items.find((item) => item.id === assetId)
      if (!asset || asset.libraryKind === 'virtual_human') continue
      const url = [asset.assetUrl, asset.url].find((url) => url?.startsWith('https://'))
      if (!url) continue
      const directory = join(this.d.managed.directory, 'staging')
      await mkdir(directory, { recursive: true })
      const temporary = join(directory, `${randomUUID()}.remote-original.part`)
      try {
        const downloaded = await (this.d.download ?? downloadSafeRemoteImage)(url, {
          signal,
          maxBytes: MAX_WORKBENCH_FILE_BYTES,
        })
        signal.throwIfAborted()
        await writeFile(temporary, downloaded.bytes, { flag: 'wx', mode: 0o600 })
        const { content } = await this.d.managed.importFile(temporary, {
          signal,
          ownerOperationId: operationId,
          originalName: asset.fileName || asset.name,
        })
        assertOriginalIdentity(asset, content)
        const original = await this.d.managed.resolve(content.id)
        await this.assertReadableOriginal(asset, original.filePath, content.sha256, signal)
        signal.throwIfAborted()
        const current = (await this.d.readData()).assetCache.items.find((item) => item.id === assetId)
        if (!current || sourceIdentity(current) !== sourceIdentity(asset))
          throw new WorkbenchInputError(
            'project_source_identity_changed',
            'The material changed while preparing its original. Capture the current Canvas again.',
          )
        await withContentPublication(this.d.dataDirectory, () => this.retain(operationId, asset, content.id))
        this.prepared.set(assetId, { contentId: content.id, identity: sourceIdentity(asset) })
      } catch (error) {
        signal.throwIfAborted()
        if ((error as { code?: string }).code === 'project_source_identity_changed') throw error
        // Archive the unavailable original as an explicit missing dependency,
        // never as a thumbnail or as a successfully prepared original.
        if (!String((error as { code?: string }).code ?? '').startsWith('remote_') && !isMissingLibraryContent(error))
          throw error
      } finally {
        await unlink(temporary).catch((error) => {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        })
      }
    }
  }

  private async assertReadableOriginal(
    asset: AssetItem,
    filePath: string,
    sha256?: string,
    signal?: AbortSignal,
  ): Promise<string> {
    signal?.throwIfAborted()
    // Legacy local files may have no recorded hash. Hash their actual bytes on
    // every resolution, never cache readability by assetId or mutable path.
    let verifiedHash = sha256
    if (!verifiedHash || !/^[a-f0-9]{64}$/u.test(verifiedHash)) {
      const hash = createHash('sha256')
      for await (const bytes of createReadStream(filePath, signal ? { signal } : {})) hash.update(bytes as Buffer)
      verifiedHash = hash.digest('hex')
    }
    const identity = `${asset.assetType}:${verifiedHash}`
    if (this.readable.has(identity)) return verifiedHash
    let readable = false
    try {
      if (asset.assetType === 'Image') {
        // Decode bytes rather than a mutable file-path loader cache.
        await sharp(await readBoundedRegularFile(filePath, 64 * 1024 ** 2), {
          limitInputPixels: 100_000_000,
          failOn: 'error',
        }).stats()
        readable = true
      } else if (asset.assetType === 'Video') readable = !!(await inspectVideoDisplayFacts(filePath, verifiedHash))
      else if (asset.assetType === 'Audio')
        readable =
          (await decodeAudioWaveform({ filePath }, { sampleSeconds: 1, ...(signal ? { signal } : {}) })).status ===
          'ready'
    } catch {
      // Decoder details can include local paths; only the safe capture error crosses IPC.
    }
    signal?.throwIfAborted()
    if (!readable)
      throw new WorkbenchInputError(
        'project_source_media_invalid',
        'The original cannot be decoded. Rebind a readable original before saving the template or project.',
      )
    this.readable.add(identity)
    return verifiedHash
  }

  private retain(operationId: string, asset: AssetItem, contentId: string): Promise<void> {
    return this.d.managed.store.workbench({
      type: 'retainContentRoot',
      input: { ownerKind: 'operation', ownerId: operationId, referenceId: originalReference(asset), contentId },
    })
  }
}
