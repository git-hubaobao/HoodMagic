import { defaultDeskProject, readDeskProject, deskFormat } from '../../../shared/workbench/agenticProject'
import { DIRECTOR_STAGE, DEFAULT_ACTOR } from '../../../shared/workbench/director'
import type { DirectorRecoveryChoice, DirectorRecoverySave, DirectorScene, DirectorSceneContent, DirectorSceneCreate, DirectorSceneQuery, DirectorSceneSave } from '../../../shared/workbench/director'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { DirectorInputError, directorIdentity, directorName, directorOperationId, directorRecord, directorRevision, parseDirectorSceneContent, parseDirectorScenePreview } from '../../../shared/workbench/directorValidation'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { nativeDomainPreflight } from '../../persistence/NativeDomainPreflight'
import { notifyAfterLocalPublication } from '../../creative/CreativeLocalCasRejection'
import type { DirectorStoreCalls } from './DirectorStoreContracts'

/** The frontend may describe edits, but Main creates identities and the worker
 * owns revision checks, receipts, recovery choices and immutable version history. */
export class DirectorSceneService {
  constructor(private readonly store: WorkbenchStorePort, private readonly changed: (sceneId: string) => void) {}
  list(query: DirectorSceneQuery) { return this.store.workbench({ type: 'listDirectorScenes', input: query }) }
  async pushInShot(input: DirectorStoreCalls['pushInDirectorShot']['input']): Promise<DirectorScene> {
    const scene = await this.store.workbench({ type: 'pushInDirectorShot', input })
    notifyAfterLocalPublication(() => this.changed(scene.id)); return scene
  }
  async get(sceneId: string): Promise<DirectorScene> {
    const scene = await this.store.workbench({ type: 'getDirectorScene', input: { sceneId: directorIdentity(sceneId) } })
    if (!scene || scene.deletedAt) throw new DirectorInputError('director_scene_unavailable', 'The scene is missing or in the recycle bin.')
    return scene
  }
  async create(input: DirectorSceneCreate): Promise<DirectorScene> {
    const { operationId, title } = nativeDomainPreflight('director', () => { directorRecord(input, ['operationId', 'title', 'copy', 'editor', 'project']); return { operationId: directorOperationId(input.operationId), title: directorName(input.title) } }), prefix = workbenchFingerprint(['create-director-scene', operationId]).slice(0, 32)
    if (input.editor !== undefined && (input.editor !== 'agentic' || input.copy) || input.project && !input.editor) throw new DirectorInputError('director_model_invalid','Invalid editor.')
    let sequence = 0
    if (input.copy) {
      directorRecord(input.copy, ['sceneId', 'expectedRevision'])
      const source = await this.get(input.copy.sceneId)
      if (source.revision !== directorRevision(input.copy.expectedRevision)) throw new DirectorInputError('director_revision_conflict', 'The source changed.')
      const content = parseDirectorSceneContent({ ...source.content, title, stage: DIRECTOR_STAGE,
        objects: source.content.objects.map(o => o.kind === 'person' && !o.actor ? { ...o, actor: DEFAULT_ACTOR } : o) })
      const scene = await this.store.workbench({ type: 'createDirectorScene', input: { operationId, sceneId: `scene-${prefix}`, content } })
      notifyAfterLocalPublication(() => this.changed(scene.id))
      return scene
    }
    const scene = await this.store.workbench({ type: 'createDirectorScene', input: { operationId, sceneId: `scene-${prefix}`, content: {
      ...createDirectorSceneContent(title, () => prefix + '-' + (++sequence)),
      ...(input.editor === 'agentic' ? {desk:{format:deskFormat, project:input.project ? readDeskProject(input.project) : defaultDeskProject()}} : {})
    } } })
    notifyAfterLocalPublication(() => this.changed(scene.id)); return scene
  }
  async save(request: DirectorSceneSave): Promise<DirectorScene> {
    const input = nativeDomainPreflight('director', () => {
      directorRecord(request, ['operationId', 'sceneId', 'expectedRevision', 'content', 'recovery', 'preview'])
      if (request.recovery) { directorRecord(request.recovery, ['id', 'expectedRevision']); directorIdentity(request.recovery.id); directorRevision(request.recovery.expectedRevision) }
      return { operationId: directorOperationId(request.operationId), sceneId: directorIdentity(request.sceneId), expectedRevision: directorRevision(request.expectedRevision), content: parseDirectorSceneContent(request.content), ...(request.recovery ? { recovery: request.recovery } : {}), ...(request.preview ? { preview: parseDirectorScenePreview(request.preview) } : {}) }
    })
    const saved = await this.store.workbench({ type: 'saveDirectorScene', input }); notifyAfterLocalPublication(() => this.changed(saved.id)); return saved
  }
  async trash(request: { operationId: string; sceneId: string; expectedRevision: number; restore: boolean }): Promise<DirectorScene> { const saved = await this.store.workbench({ type: 'trashDirectorScene', input: request }); notifyAfterLocalPublication(() => this.changed(saved.id)); return saved }
  recoveries(sceneId: string) { return this.store.workbench({ type: 'listDirectorRecoveries', input: { sceneId: directorIdentity(sceneId) } }) }
  checkpoint(request: DirectorRecoverySave) { return this.store.workbench({ type: 'checkpointDirectorScene', input: request }) }
  async restoreRecovery(request: DirectorRecoveryChoice): Promise<DirectorScene> { const scene = await this.store.workbench({ type: 'restoreDirectorRecovery', input: request }); notifyAfterLocalPublication(() => this.changed(scene.id)); return scene }
  async discardRecovery(request: DirectorRecoveryChoice): Promise<void> { await this.store.workbench({ type: 'discardDirectorRecovery', input: request }); notifyAfterLocalPublication(() => this.changed(request.sceneId)) }
  versions(sceneId: string) { return this.store.workbench({ type: 'listDirectorVersions', input: { sceneId: directorIdentity(sceneId) } }) }
  async restoreVersion(request: { operationId: string; sceneId: string; expectedRevision: number; sourceRevision: number }): Promise<DirectorScene> { const scene = await this.store.workbench({ type: 'restoreDirectorVersion', input: request }); notifyAfterLocalPublication(() => this.changed(scene.id)); return scene }
  async openExportSource(exportId: string): Promise<DirectorScene> {
    const output = await this.store.workbench({ type: 'getDirectorOutput', input: { exportId: directorOperationId(exportId) } })
    if (!output) throw new DirectorInputError('director_source_unavailable', 'The export source snapshot is unavailable.')
    return this.get(output.snapshot.sceneId)
  }
  async copyExportSource(request: { operationId: string; exportId: string }): Promise<DirectorScene> {
    directorRecord(request, ['operationId', 'exportId'])
    const operationId = directorOperationId(request.operationId), exportId = directorOperationId(request.exportId)
    const output = await this.store.workbench({ type: 'getDirectorOutput', input: { exportId } })
    if (!output) throw new DirectorInputError('director_source_unavailable', 'The original export snapshot is unavailable.')
    const prefix = workbenchFingerprint(['copy-export-scene', operationId, exportId]).slice(0, 32)
    const content = copyDirectorSceneIdentities(output.snapshot.scene, prefix)
    const scene = await this.store.workbench({ type: 'createDirectorScene', input: { operationId, sceneId: `scene-${prefix}`, content, derivedFrom: { sceneId: output.snapshot.sceneId, sceneRevision: output.snapshot.sceneRevision, exportId } } })
    notifyAfterLocalPublication(() => this.changed(scene.id)); return scene
  }
}

/** Typed structural remapping only. User names and arbitrary literal text are never
 * searched/replaced just because they happen to equal an old entity identity. */
export function copyDirectorSceneIdentities(scene: DirectorSceneContent, namespace: string): DirectorSceneContent {
  const map = (kind: string, id: string): string => `${kind}-${workbenchFingerprint([namespace, kind, id]).slice(0, 32)}`
  return {
    ...scene,
    ...(scene.panoramaId ? { panoramaId: map('texture', scene.panoramaId) } : {}),
    ...(scene.pendingCameraPose ? { pendingCameraPose: { ...scene.pendingCameraPose, cameraId: map('camera', scene.pendingCameraPose.cameraId) } } : {}),
    objects: scene.objects.map((object) => ({ ...object, id: map('object', object.id), ...(object.textureAssetId ? { textureAssetId: map('texture', object.textureAssetId) } : {}) })),
    cameras: scene.cameras.map((camera) => ({ ...camera, id: map('camera', camera.id), ...(camera.targetObjectId ? { targetObjectId: map('object', camera.targetObjectId) } : {}), keyframes: camera.keyframes.map((key) => ({ ...key, position: [...key.position], target: [...key.target], quaternion: [...key.quaternion] })) })),
    shots: scene.shots.map((shot) => ({ ...shot, id: map('shot', shot.id), cameraId: map('camera', shot.cameraId) })),
    activeShotId: map('shot', scene.activeShotId),
    assetReferences: scene.assetReferences.map((asset) => ({ ...asset, id: map('texture', asset.id) })),
  }
}
