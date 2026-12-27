import type { DirectorCamera, DirectorCameraKeyframe, DirectorObject, DirectorObjectKind, DirectorVector3 } from '../../../shared/workbench/director'
import { addDirectorCamera, addDirectorObject, bindDirectorTarget, changeDirectorCamera, changeDirectorObject, deleteDirectorCamera, deleteDirectorKeyframe, deleteDirectorObject, deleteDirectorPositionKey, duplicateDirectorObject, moveDirectorKeyframe, setDirectorPositionKey, upsertDirectorKeyframe } from '../../../shared/workbench/directorEdits'
import { DIRECTOR_OBJECT_KINDS } from '../../../shared/workbench/director'
import { DirectorInputError, directorIdentity, directorOperationId, directorRecord, directorNumber, parseDirectorSceneContent } from '../../../shared/workbench/directorValidation'
import type { DirectorSceneService } from '../../workbench/director/DirectorSceneService'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'
import { nativeDomainPreflight } from '../../persistence/NativeDomainPreflight'
import type { DirectorTextureService } from '../../workbench/director/DirectorTextures'
import type { DirectorAddTexture } from '../../../shared/workbench/director'
import sharp from 'sharp'
import { KnownToolRejectionError } from '../CreativeToolRejection'
import { SolidDiagnostic } from '../../workbench/director/SolidFiles'
import { buildSolidModel } from '../../workbench/director/SolidModel'
import { editDeskProject, type DeskEdit } from './DirectorDeskEdits'

export type DirectorEdit =
  | { type: 'add_object'; kind: Exclude<DirectorObjectKind, 'image_plane'>; language?: 'zh' | 'en' }
  | { type: 'change_object'; objectId: string; patch: Partial<Omit<DirectorObject, 'id' | 'kind' | 'textureAssetId'>>; frame?: number }
  | { type: 'delete_object' | 'duplicate_object'; objectId: string }
  | { type: 'add_camera' }
  | { type: 'delete_camera'; cameraId: string }
  | { type: 'change_camera'; cameraId: string; patch: Partial<Pick<DirectorCamera, 'name' | 'sensorWidthMm' | 'orientation' | 'interpolation'>> }
  | { type: 'set_camera_keyframe'; cameraId: string; frame: number; patch: Partial<Omit<DirectorCameraKeyframe, 'frame'>> }
  | { type: 'move_camera_keyframe'; cameraId: string; from: number; to: number }
  | { type: 'delete_camera_keyframe'; cameraId: string; frame: number }
  | { type: 'set_position_keyframe'; objectId: string; frame: number; position?: DirectorVector3 }
  | { type: 'delete_position_keyframe'; objectId: string; frame: number }
  | { type: 'bind_target'; cameraId: string; objectId?: string; frame: number; offset?: DirectorVector3; travelWithTarget?: boolean }
  | { type: 'slow_push_in'; shotId: string }
export type DirectorEditRequest = { operationId: string; sceneId: string; expectedRevision: number; edits: readonly (DirectorEdit | DeskEdit)[] }
export type DirectorImagePlaneRequest = DirectorAddTexture & Readonly<{ operationId: string; expectedRevision: number; expectedPlacementRevision: number; language?: 'zh' | 'en' }>

/** Human and Agent edits use the same pure operations; Main checks the revision. */
export class DirectorSceneEditingService {
  constructor(private readonly scenes: Pick<DirectorSceneService, 'get' | 'save'> & Partial<Pick<DirectorSceneService, 'pushInShot'>>, private readonly textures?: Pick<DirectorTextureService, 'import' | 'read'>) {}
  /** Import and verify the selected managed original through the native texture
   * service before adding the same pure image-plane structure used by the UI. */
  async addImagePlane(request: DirectorImagePlaneRequest) {
    nativeDomainPreflight('director', () => {
      directorRecord(request, ['operationId', 'sceneId', 'expectedRevision', 'entryId', 'placementId', 'expectedEntryRevision', 'expectedPlacementRevision', 'language'])
      directorOperationId(request.operationId); directorIdentity(request.sceneId); directorIdentity(request.entryId); directorIdentity(request.placementId)
      directorNumber(request.expectedRevision, 0, Number.MAX_SAFE_INTEGER, true); directorNumber(request.expectedEntryRevision, 0, Number.MAX_SAFE_INTEGER, true); directorNumber(request.expectedPlacementRevision, 0, Number.MAX_SAFE_INTEGER, true)
      if (request.language !== undefined && !['zh', 'en'].includes(request.language)) throw new DirectorInputError('director_edit_invalid', 'Choose a supported language.')
    })
    const current = await this.scenes.get(request.sceneId)
    if (current.content.desk) throw new DirectorInputError('director_scene_version_unsupported','This command requires a classic shot scene.')
    nativeDomainPreflight('director', () => { if (current.revision !== request.expectedRevision) throw new DirectorInputError('director_scene_conflict', 'This scene changed. Reread it before importing a texture.') })
    if (!this.textures) throw new DirectorInputError('director_texture_unavailable', 'Managed image import is unavailable.')
    const asset = await this.textures.import({ sceneId: request.sceneId, entryId: request.entryId, placementId: request.placementId, expectedEntryRevision: request.expectedEntryRevision, expectedPlacementRevision: request.expectedPlacementRevision })
    // The import may already retain managed content. Failures from this point
    // are deliberately not labelled as no-effect preflight refusals.
    const original = await this.textures.read(asset), dimensions = await sharp(original.bytes).metadata()
    if (!dimensions.width || !dimensions.height) throw new DirectorInputError('director_asset_invalid', 'The imported texture has no readable dimensions.')
    const content = addDirectorObject(current.content, 'image_plane', `object-${workbenchFingerprint([request.operationId, 'image-plane']).slice(0, 32)}`, request.language ?? 'zh', asset, { width: dimensions.width, height: dimensions.height })
    try { return await this.scenes.save({ operationId: request.operationId, sceneId: current.id, expectedRevision: request.expectedRevision, content }) }
    catch (error) { throw new Error(error instanceof Error ? error.message : 'The imported image could not be saved into the scene.', { cause: error }) }
  }
  async apply(request: DirectorEditRequest) {
    nativeDomainPreflight('director', () => {
      directorIdentity(request.sceneId); directorOperationId(request.operationId)
      directorNumber(request.expectedRevision, 0, Number.MAX_SAFE_INTEGER, true)
      if (!Array.isArray(request.edits) || !request.edits.length || request.edits.length > 200) throw new DirectorInputError('director_edit_invalid', 'Use between one and 200 semantic edits.')
    })
    const current = await this.scenes.get(request.sceneId)
    if (current.content.desk) {
      const desk = current.content.desk
      const shapes:Required<Parameters<typeof editDeskProject>>[3]=[]
      const project = nativeDomainPreflight('director', () => {
        if (current.revision!==request.expectedRevision) throw new DirectorInputError('director_scene_conflict','Reread the current project before editing.')
        return editDeskProject(desk.project, request.edits, request.operationId, shapes)
      }, '$.edits')
      for(const shape of shapes){
        const item=project.objects.find(o=>o.id===shape.objectId)
        if (!item) continue
        try {
          item.solid = await buildSolidModel(shape.request)
        } catch (error) {
          if (error instanceof SolidDiagnostic) throw new KnownToolRejectionError('director_model_invalid',error.message.slice(0,1000))
          throw error
        }
      }
      return this.scenes.save({operationId:request.operationId,sceneId:current.id,expectedRevision:current.revision,content:{...current.content,desk:{...desk,project}}})
    }
    const push = request.edits.find(edit => edit?.type === 'slow_push_in')
    if (push) {
      const shotId = nativeDomainPreflight('director', () => {
        if (request.edits.length !== 1 || !this.scenes.pushInShot) throw new DirectorInputError('director_edit_invalid', 'Slow push-in must be a single supported native edit.')
        directorRecord(push, ['type', 'shotId'])
        return directorIdentity(push.shotId)
      }, '$.edits[0].shotId')
      return this.scenes.pushInShot!({ operationId: request.operationId, sceneId: request.sceneId, expectedRevision: request.expectedRevision, shotId })
    }
    const content = nativeDomainPreflight('director', () => {
    if (current.revision !== request.expectedRevision) throw new DirectorInputError('director_scene_conflict', 'This scene changed. Reread it before preparing a merge.')
    let content = current.content
    for (const [index, rawEdit] of request.edits.entries()) {
      const edit = rawEdit as DirectorEdit
      const fields: Record<DirectorEdit['type'], readonly string[]> = {
        add_object: ['type', 'kind', 'language'], change_object: ['type', 'objectId', 'patch', 'frame'], delete_object: ['type', 'objectId'], duplicate_object: ['type', 'objectId'],
        add_camera: ['type'], delete_camera: ['type', 'cameraId'], change_camera: ['type', 'cameraId', 'patch'], set_camera_keyframe: ['type', 'cameraId', 'frame', 'patch'], move_camera_keyframe: ['type', 'cameraId', 'from', 'to'], delete_camera_keyframe: ['type', 'cameraId', 'frame'],
        set_position_keyframe: ['type', 'objectId', 'frame', 'position'], delete_position_keyframe: ['type', 'objectId', 'frame'], bind_target: ['type', 'cameraId', 'objectId', 'frame', 'offset', 'travelWithTarget'], slow_push_in: ['type', 'shotId'],
      }
      directorRecord(edit, fields[edit?.type] ?? [])
      if ('objectId' in edit && edit.objectId !== undefined && !content.objects.some(object => object.id === directorIdentity(edit.objectId))) throw new DirectorInputError('director_object_missing', 'The edited object is unavailable.')
      if ('cameraId' in edit && !content.cameras.some(camera => camera.id === directorIdentity(edit.cameraId))) throw new DirectorInputError('director_camera_missing', 'The edited camera is unavailable.')
      if ('frame' in edit && edit.frame !== undefined) directorNumber(edit.frame, 0, content.timeline.frameCount - 1, true)
      if ('from' in edit) { directorNumber(edit.from, 0, content.timeline.frameCount - 1, true); directorNumber(edit.to, 0, content.timeline.frameCount - 1, true) }
      if (edit.type === 'change_object') directorRecord(edit.patch, ['name', 'position', 'quaternion', 'scale', 'color', 'visible', 'locked', 'positionKeys', 'actor', 'groupId'])
      if (edit.type === 'change_object' && content.objects.find(item => item.id === edit.objectId)?.locked) throw new DirectorInputError('director_object_locked', 'A human must unlock the object first.')
      if (edit.type === 'change_camera') directorRecord(edit.patch, ['name', 'sensorWidthMm', 'orientation', 'interpolation'])
      if (edit.type === 'set_camera_keyframe') directorRecord(edit.patch, ['position', 'quaternion', 'target', 'focalLengthMm', 'aspectRatio'])
      if (edit.type === 'add_object' && (!(DIRECTOR_OBJECT_KINDS as readonly string[]).includes(edit.kind) || (edit.kind as string) === 'image_plane' || edit.language !== undefined && !['zh', 'en'].includes(edit.language))) throw new DirectorInputError('director_edit_invalid', 'Unsupported object kind or language; textured planes require a managed image selection.')
      const identity = (kind: string) => `${kind}-${workbenchFingerprint([request.operationId, index, kind]).slice(0, 32)}`
      switch (edit.type) {
        case 'add_object': content = addDirectorObject(content, edit.kind, identity('object'), edit.language ?? 'zh'); break
        case 'change_object': content = changeDirectorObject(content, edit.objectId, edit.patch, edit.frame); break
        case 'delete_object': content = deleteDirectorObject(content, edit.objectId); break
        case 'duplicate_object': content = duplicateDirectorObject(content, edit.objectId, identity('object')); break
        case 'add_camera': content = addDirectorCamera(content, identity('camera'), identity('shot')); break
        case 'delete_camera': content = deleteDirectorCamera(content, edit.cameraId); break
        case 'change_camera': content = changeDirectorCamera(content, edit.cameraId, edit.patch); break
        case 'set_camera_keyframe': content = upsertDirectorKeyframe(content, edit.cameraId, edit.frame, edit.patch); break
        case 'move_camera_keyframe': content = moveDirectorKeyframe(content, edit.cameraId, edit.from, edit.to); break
        case 'delete_camera_keyframe': content = deleteDirectorKeyframe(content, edit.cameraId, edit.frame); break
        case 'set_position_keyframe': content = setDirectorPositionKey(content, edit.objectId, edit.frame, edit.position); break
        case 'delete_position_keyframe': content = deleteDirectorPositionKey(content, edit.objectId, edit.frame); break
        case 'bind_target': content = bindDirectorTarget(content, edit.cameraId, edit.objectId, edit.frame, edit.offset)
          if (edit.travelWithTarget !== undefined) content = parseDirectorSceneContent({ ...content, cameras: content.cameras.map(c => c.id === edit.cameraId ? { ...c, travelWithTarget: edit.travelWithTarget } : c) })
          break
        default: throw new DirectorInputError('director_edit_invalid', 'Unknown Director edit.')
      }
    }
    return parseDirectorSceneContent(content)
    })
    return this.scenes.save({ operationId: request.operationId, sceneId: current.id, expectedRevision: request.expectedRevision, content })
  }
}
