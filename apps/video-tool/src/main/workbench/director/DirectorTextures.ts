import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import type { DirectorAddTexture, DirectorAssetReference, DirectorRenderSnapshot } from '../../../shared/workbench/director'
import { DIRECTOR_LIMITS, DirectorInputError, directorIdentity, directorRecord, directorRevision } from '../../../shared/workbench/directorValidation'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import type { WorkbenchLibrarySources } from '../library/WorkbenchLibrarySources'
import { directorRetentionOwner } from './SqliteDirectorScenes'
import { nativeDomainPreflight } from '../../persistence/NativeDomainPreflight'

/** Every texture is a verified local raster original. Neither the scene document
 * nor the renderer can supply a filesystem locator or a remote image endpoint. */
export class DirectorTextureService {
  constructor(private readonly store: WorkbenchStorePort, private readonly managed: ManagedContentStore, private readonly sources: WorkbenchLibrarySources) {}
  async import(input: DirectorAddTexture & { expectedPlacementRevision?: number }): Promise<DirectorAssetReference> {
    nativeDomainPreflight('director',()=>{directorRecord(input, ['sceneId', 'entryId', 'placementId', 'expectedEntryRevision', 'expectedPlacementRevision']);directorIdentity(input.sceneId);directorIdentity(input.entryId);directorIdentity(input.placementId);directorRevision(input.expectedEntryRevision);if(input.expectedPlacementRevision!==undefined)directorRevision(input.expectedPlacementRevision)})
    const sceneId = directorIdentity(input.sceneId), scene = await this.store.workbench({ type: 'getDirectorScene', input: { sceneId } })
    nativeDomainPreflight('director',()=>{if (!scene || scene.deletedAt) throw new DirectorInputError('director_scene_unavailable', 'The texture destination scene is unavailable.')})
    const stored = await this.sources.requireEntry(directorIdentity(input.entryId))
    const placement = stored.placements.find((placement) => placement.id === directorIdentity(input.placementId) && !placement.deletedAt && placement.scope.kind === 'local')
    nativeDomainPreflight('director',()=>{if (!placement || stored.entry.revision !== input.expectedEntryRevision || input.expectedPlacementRevision !== undefined && placement.revision !== input.expectedPlacementRevision || stored.entry.contentKind !== 'image') throw new DirectorInputError('director_texture_selection_changed', 'Select the current local image original again.')})
    const original = await this.sources.resolveLocal(stored.entry)
    const local=nativeDomainPreflight('director',()=>{if (!('filePath' in original) || !['image/png', 'image/jpeg', 'image/webp'].includes(original.mimeType) || original.sizeBytes > DIRECTOR_LIMITS.assetBytes) throw new DirectorInputError('director_asset_invalid', 'Scene textures require a local PNG, JPEG or WebP original smaller than 16 MiB.');return original})
    await this.dimensions(local.filePath)
    const owner = directorRetentionOwner('texture-import', sceneId)
    const { content } = await this.managed.importFile(local.filePath, { ownerOperationId: owner, originalName: local.originalName })
    if (content.contentKind !== 'image' || !['image/png', 'image/jpeg', 'image/webp'].includes(content.mimeType)) throw new DirectorInputError('director_asset_invalid', 'The image bytes do not match a supported raster format.')
    const reference: DirectorAssetReference = { id: `texture-${content.sha256.slice(0, 32)}`, name: stored.entry.title.slice(0, 120), contentId: content.id, sha256: content.sha256, mimeType: content.mimeType as DirectorAssetReference['mimeType'], sizeBytes: content.sizeBytes }
    await this.store.workbench({ type: 'retainContentRoot', input: { ownerKind: 'scene', ownerId: owner, referenceId: reference.id, contentId: content.id } })
    return reference
  }
  async verify(snapshot: DirectorRenderSnapshot): Promise<void> {
    let pixels = 0
    for (const asset of snapshot.scene.assetReferences) {
      const { filePath } = await this.original(asset)
      const size = await this.dimensions(filePath)
      pixels += size.width * size.height
      if (pixels > 32 * 1024 * 1024) throw new DirectorInputError('director_texture_memory_limit', 'The scene textures exceed the decoded image memory limit.')
    }
  }
  async read(asset: DirectorAssetReference): Promise<{ bytes: Uint8Array; mimeType: string }> {
    const { content, filePath } = await this.original(asset)
    await this.dimensions(filePath)
    // ManagedContentStore checks containment, file identity and SHA before this read.
    const bytes = await readFile(filePath)
    if (bytes.byteLength !== asset.sizeBytes) throw new DirectorInputError('director_asset_unavailable', 'The texture original changed during rendering.')
    return { bytes, mimeType: content.mimeType }
  }
  private async original(asset: DirectorAssetReference) {
    directorRecord(asset, ['id', 'name', 'contentId', 'sha256', 'mimeType', 'sizeBytes'])
    directorIdentity(asset.id)
    if (typeof asset.name !== 'string' || asset.name.length > 120 || !/^[a-f0-9]{64}\.(png|jpg|webp)$/u.test(asset.contentId) || !/^[a-f0-9]{64}$/u.test(asset.sha256) || !['image/png', 'image/jpeg', 'image/webp'].includes(asset.mimeType) || !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 1 || asset.sizeBytes > DIRECTOR_LIMITS.assetBytes) throw new DirectorInputError('director_asset_invalid', 'Only a bounded, verified managed raster texture may be read.')
    const resolved = await this.managed.resolve(asset.contentId)
    const content = resolved.content
    if (content.contentKind !== 'image' || content.sha256 !== asset.sha256 || content.sizeBytes !== asset.sizeBytes || content.mimeType !== asset.mimeType || content.sizeBytes > DIRECTOR_LIMITS.assetBytes) throw new DirectorInputError('director_asset_unavailable', 'The frozen texture original no longer matches its accepted identity.')
    return resolved
  }
  private async dimensions(filePath: string): Promise<{ width: number; height: number }> {
    try {
      const image = sharp(filePath, { failOn: 'error', limitInputPixels: 4096 * 4096 })
      const metadata = await image.metadata()
      if (!metadata.width || !metadata.height || metadata.width > 4096 || metadata.height > 4096 || metadata.pages && metadata.pages > 1) throw new DirectorInputError('director_texture_memory_limit', 'Use a single-frame texture no larger than 4096 pixels on either side.')
      // Header inspection does not decode compressed image data. Force a bounded
      // full raster decode before a corrupt original can become a scene texture.
      await image.stats()
      return { width: metadata.width, height: metadata.height }
    } catch (error) {
      if (error instanceof DirectorInputError) throw error
      throw new DirectorInputError('director_asset_invalid', 'The texture original could not be fully decoded. Choose an intact PNG, JPEG or WebP file.')
    }
  }
}
