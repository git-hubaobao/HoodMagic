import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import type { PortableProjectBundle, PortableProjectInput } from '../../../shared/workbench/portableProject'
import { directorOperationId } from '../../../shared/workbench/directorValidation'
import { WorkbenchInputError } from '../../../shared/workbench/libraryValidation'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { canonicalWorkbenchJson, workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { ManagedContentStore } from '../library/ManagedContentStore'
import type { ProjectAttachmentCapture } from '../projects/CanvasProjectCollector'
import { copyDirectorSceneIdentities } from './DirectorSceneService'
import { freezeDirectorRender } from './DirectorSnapshots'
import { DIRECTOR_PORTABLE_SOURCE_FORMAT, MAX_DIRECTOR_SOURCE_BYTES, validatePortableDirectorSource, type DirectorPortableSource } from './DirectorPortableSourceValidation'

/** Uses the existing portable input/material format for a closed frozen scene +
 * raster-original dependency graph. No new containers, providers or live runs. */
export class DirectorPortableSources {
  constructor(private readonly store: WorkbenchStorePort, private readonly managed: ManagedContentStore) {}
  async capture(exportId: string): Promise<ProjectAttachmentCapture> {
    directorOperationId(exportId)
    const output = await this.store.workbench({ type: 'getDirectorOutput', input: { exportId } })
    if (!output) throw new WorkbenchInputError('project_scene_source_missing', 'The director output source snapshot is unavailable.')
    const original = await this.managed.resolve(output.contentId)
    if (original.content.contentKind !== output.snapshot.kind || !['image/png', 'video/mp4'].includes(original.content.mimeType)) throw new WorkbenchInputError('project_scene_source_invalid', 'The scene output original has a different content identity.')
    const source: DirectorPortableSource = { format: DIRECTOR_PORTABLE_SOURCE_FORMAT, exportId, snapshot: output.snapshot, original: { contentId: original.content.id, sha256: original.content.sha256, mimeType: original.content.mimeType as 'image/png' | 'video/mp4', sizeBytes: original.content.sizeBytes } }
    const text = canonicalWorkbenchJson(source)
    if (Buffer.byteLength(text, 'utf8') > MAX_DIRECTOR_SOURCE_BYTES) throw new WorkbenchInputError('project_scene_size_limit', 'The frozen director source exceeds the portable scene limit.')
    const additional: NonNullable<ProjectAttachmentCapture['additional']>[number][] = []
    for (const texture of output.snapshot.scene.assetReferences) {
      const resolved = await this.managed.resolve(texture.contentId)
      if (resolved.content.contentKind !== 'image' || resolved.content.sha256 !== texture.sha256 || resolved.content.sizeBytes !== texture.sizeBytes || resolved.content.mimeType !== texture.mimeType) throw new WorkbenchInputError('project_scene_texture_missing', 'A frozen scene texture no longer matches its original.')
      const metadata = await sharp(resolved.filePath, { limitInputPixels: 4096 * 4096, failOn: 'error' }).metadata()
      if (!metadata.width || !metadata.height) throw new WorkbenchInputError('project_scene_texture_invalid', 'A scene texture could not be decoded.')
      additional.push({ inputId: texture.sha256, name: texture.name, source: { kind: 'file', filePath: resolved.filePath, name: resolved.content.originalName, expectedHash: texture.sha256 }, descriptor: { inputId: texture.sha256, contentHash: texture.sha256, contentIdentity: `sha256:${texture.sha256}`, mimeType: texture.mimeType, width: metadata.width, height: metadata.height, sizeBytes: texture.sizeBytes, sourceKind: 'director_texture' } })
    }
    return { source: { kind: 'text', text, name: `${output.snapshot.scene.title} · Scene source`.slice(0, 240), format: 'plain' }, descriptor: { inputId: exportId, name: output.snapshot.scene.title, sourceKind: 'director_scene', schemaVersion: 1 }, additional }
  }
  async install(input: PortableProjectInput, newExportId: string, bundle: PortableProjectBundle): Promise<void> {
    directorOperationId(newExportId)
    if (input.content.kind !== 'managed' || input.content.sizeBytes > MAX_DIRECTOR_SOURCE_BYTES) throw new WorkbenchInputError('project_scene_source_missing', 'The included scene source is unavailable or too large.')
    const content = await this.managed.resolve(input.content.contentId)
    const source = validatePortableDirectorSource(bundle, input, JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(content.filePath))))
    // Validate all original bytes again immediately before publishing an imported
    // scene. Existing unrelated content in this profile cannot satisfy a missing file.
    for (const original of [source.original, ...source.snapshot.scene.assetReferences]) {
      const actual = await this.managed.resolve(original.contentId)
      if (actual.content.sha256 !== original.sha256 || actual.content.mimeType !== original.mimeType || actual.content.sizeBytes !== original.sizeBytes) throw new WorkbenchInputError('project_scene_content_changed', 'An included scene original changed after project inspection.')
    }
    const namespace = workbenchFingerprint(['portable-director', newExportId]), sceneId = `scene-${namespace.slice(0, 32)}`
    const sceneContent = copyDirectorSceneIdentities(source.snapshot.scene, namespace)
    const scene = await this.store.workbench({ type: 'createDirectorScene', input: { operationId: `director-project:${namespace}`, sceneId, content: sceneContent, derivedFrom: { sceneId: source.snapshot.sceneId, sceneRevision: source.snapshot.sceneRevision, exportId: source.exportId } } })
    const oldShot = source.snapshot.scene.shots.findIndex((shot) => shot.id === source.snapshot.shotId)
    const shot = sceneContent.shots[oldShot]
    if (!shot) throw new WorkbenchInputError('project_scene_shot_missing', 'The imported scene shot identity could not be remapped.')
    const snapshot = freezeDirectorRender(scene, { operationId: 'portable-source', sceneId, expectedRevision: scene.revision, shotId: shot.id, kind: source.snapshot.kind, spec: source.snapshot.spec, ...(source.snapshot.imageFrame === undefined ? {} : { imageFrame: source.snapshot.imageFrame }) })
    await this.store.workbench({ type: 'publishDirectorOutput', input: { exportId: newExportId, contentId: source.original.contentId, snapshot } })
  }
}
