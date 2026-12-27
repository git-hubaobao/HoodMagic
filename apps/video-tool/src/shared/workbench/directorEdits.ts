import { DEFAULT_ACTOR } from './director'
import { requireDirectorRecordedPose } from './directorInteraction'
import { Euler, Quaternion } from 'three'
import type { DirectorAssetReference, DirectorCamera, DirectorCameraKeyframe, DirectorExportSpec, DirectorObject, DirectorObjectKind, DirectorQuaternion, DirectorSceneContent, DirectorVector3 } from './director'
import { createDirectorObject } from './directorDefaults'
import { directorAdd, directorSubtract, directorLookAt, evaluateDirectorCamera, evaluateDirectorObjectPosition } from './directorMath'
import { DirectorInputError, directorNumber, parseDirectorSceneContent } from './directorValidation'

export type DirectorTransformMode = 'translate' | 'rotate' | 'scale'
export const directorPreset = (scene: DirectorSceneContent): DirectorExportSpec => scene.exportPreset ?? { resolution: '720p', aspect: '16:9', fps: scene.timeline.fps }
export const directorAspect = (aspect: DirectorExportSpec['aspect']): number => aspect === '16:9' ? 16 / 9 : aspect === '9:16' ? 9 / 16 : 1
export const directorActiveShot = (scene: DirectorSceneContent) => scene.shots.find((shot) => shot.id === scene.activeShotId)!
export const directorActiveCamera = (scene: DirectorSceneContent) => scene.cameras.find((camera) => camera.id === directorActiveShot(scene).cameraId)!
const missing = () => new DirectorInputError('director_reference_missing', 'The selected scene object or camera no longer exists.')
const validate = parseDirectorSceneContent

export function changeDirectorObject(scene: DirectorSceneContent, id: string, patch: Partial<Omit<DirectorObject, 'id' | 'kind'>>, frame?: number): DirectorSceneContent {
  const object = scene.objects.find((object) => object.id === id)
  if (!object) throw missing()
  if (object.locked && ['position', 'quaternion', 'scale', 'textureAssetId', 'positionKeys', 'actor', 'groupId', 'mesh', 'color'].some((key) => Object.hasOwn(patch, key))) throw new DirectorInputError('director_object_locked', 'Unlock the object before transforming it.')
  if (object.groupId && patch.position) {
    const delta = directorSubtract(patch.position, evaluateDirectorObjectPosition(object, frame ?? 0))
    const { position, ...rest } = patch
    return validate({ ...scene, objects: scene.objects.map(item => {
      if (item.groupId !== object.groupId) return item
      if (item.locked) throw new DirectorInputError('director_object_locked', 'Unlock every group member before moving.')
      return { ...item, ...(item.id === id ? rest : {}), position: directorAdd(item.position, delta),
        ...(item.positionKeys ? { positionKeys: item.positionKeys.map(k => ({ ...k, position: directorAdd(k.position, delta) })) } : {}) }
    }) })
  }
  if (patch.position && object.positionKeys && frame !== undefined) {
    directorNumber(frame, 0, scene.timeline.frameCount - 1, true)
    const { position, ...rest } = patch
    patch = { ...rest, positionKeys: [...object.positionKeys.filter((key) => key.frame !== frame), { frame, position }].sort((a, b) => a.frame - b.frame) }
  }
  return validate({ ...scene, objects: scene.objects.map((object) => object.id === id ? { ...object, ...patch } : object) })
}
export function directorImagePlaneScale(dimensions?: Readonly<{ width: number; height: number }>): DirectorVector3 {
  if (!dimensions) return [3.5, 2, 1]
  directorNumber(dimensions.width, 1, 4096, true); directorNumber(dimensions.height, 1, 4096, true)
  const aspect = dimensions.width / dimensions.height
  const width = aspect >= 1 ? Math.max(3.5, 0.02 * aspect) : Math.max(0.02, 2 * aspect)
  return [width, width / aspect, 1]
}
export function addDirectorObject(scene: DirectorSceneContent, kind: DirectorObjectKind, id: string, language: 'zh' | 'en', texture?: DirectorAssetReference, dimensions?: Readonly<{ width: number; height: number }>): DirectorSceneContent {
  if (kind === 'image_plane' && !texture) throw new DirectorInputError('director_reference_missing', 'Choose a local image original for the image plane.')
  const object = { ...createDirectorObject(kind, id, language), ...(kind === 'person' && scene.stage ? { actor: DEFAULT_ACTOR } : {}), ...(texture ? { textureAssetId: texture.id, scale: directorImagePlaneScale(dimensions) } : {}) }
  return validate({ ...scene, objects: [...scene.objects, object], assetReferences: texture && !scene.assetReferences.some((item) => item.id === texture.id) ? [...scene.assetReferences, texture] : scene.assetReferences })
}
export function duplicateDirectorObject(scene: DirectorSceneContent, id: string, newId: string): DirectorSceneContent {
  const object = scene.objects.find((object) => object.id === id)
  if (!object) throw missing()
  const offset: [number, number, number] = object.actor ? [0.35, 0, -1.15] : [0.5, 0, 0.5]
  return validate({ ...scene, objects: [...scene.objects, {
    ...object, id: newId, name: `${object.name.slice(0, 230)} · 2`, locked: false,
    position: directorAdd(object.position, offset),
    ...(object.positionKeys ? { positionKeys: object.positionKeys.map(key => ({
      ...key, position: directorAdd(key.position, offset),
    })) } : {}),
  }] })
}
export function deleteDirectorObject(scene: DirectorSceneContent, id: string): DirectorSceneContent {
  const object = scene.objects.find((object) => object.id === id)
  if (!object) throw missing()
  if (object.locked) throw new DirectorInputError('director_object_locked', 'Unlock the object before deleting it.')
  // Unused textures stay attached to the saved scene until an explicit texture
  // removal. Undo and old export snapshots never depend on a deleted temporary URL.
  // A bound target cannot be silently removed: the editor offers an explicit
  // unbind action which freezes the currently observed target point first.
  if (scene.cameras.some((camera) => camera.targetObjectId === id)) throw new DirectorInputError('director_target_in_use', 'Unbind cameras following this object before deleting it.')
  return validate({ ...scene, objects: scene.objects.filter((object) => object.id !== id) })
}
export function snapDirectorObject(scene: DirectorSceneContent, id: string, step = 0.25, frame = 0): DirectorSceneContent {
  directorNumber(step, 0.01, 10)
  const object = scene.objects.find((object) => object.id === id)
  if (!object) throw missing()
  return changeDirectorObject(scene, id, { position: evaluateDirectorObjectPosition(object, frame).map((axis) => Math.round(axis / step) * step) as unknown as DirectorVector3 }, frame)
}
export function changeDirectorCamera(scene: DirectorSceneContent, id: string, patch: Partial<Pick<DirectorCamera, 'name' | 'sensorWidthMm' | 'orientation' | 'interpolation'>>): DirectorSceneContent {
  const camera = scene.cameras.find((camera) => camera.id === id)
  if (!camera) throw missing()
  const keys = patch.orientation && patch.orientation !== camera.orientation ? camera.keyframes.map((key) => evaluateDirectorCamera(camera, key.frame, scene)) : camera.keyframes
  return validate({ ...scene, cameras: scene.cameras.map((item) => {
    if (item.id !== id) return item
    const { targetObjectId, targetOffset, travelWithTarget: _travel, ...unbound } = item
    return { ...(patch.orientation === 'quaternion' ? unbound : item), ...patch, keyframes: keys }
  }) })
}
export function upsertDirectorKeyframe(scene: DirectorSceneContent, cameraId: string, frame: number, patch: Partial<Omit<DirectorCameraKeyframe, 'frame'>> = {}): DirectorSceneContent {
  directorNumber(frame, 0, scene.timeline.frameCount - 1, true)
  const camera = scene.cameras.find((camera) => camera.id === cameraId)
  if (!camera) throw missing()
  const { targetObjectId: _targetId, targetOffset: _offset, travelWithTarget: _travel, ...unbound } = camera
  const key = { ...evaluateDirectorCamera({ ...unbound, orientation: 'quaternion' }, frame, scene), ...patch, frame }
  if (camera.targetObjectId) {
    const object = scene.objects.find((item) => item.id === camera.targetObjectId)
    if (!object) throw missing()
    if (camera.travelWithTarget && patch.position) key.position = directorSubtract(patch.position, directorSubtract(evaluateDirectorObjectPosition(object, frame), evaluateDirectorObjectPosition(object, 0)))
    key.target = directorAdd(evaluateDirectorObjectPosition(object, frame), camera.targetOffset ?? [0, 0, 0])
  }
  if (camera.orientation === 'target') key.quaternion = directorLookAt(key.position, key.target)
  return validate({ ...scene, cameras: scene.cameras.map((item) => item.id === cameraId ? { ...item, keyframes: [...item.keyframes.filter((key) => key.frame !== frame), key].sort((a, b) => a.frame - b.frame) } : item) })
}
/** A bounded semantic edit: never replace a complex trajectory with a preset. */
export function pushInSelectedDirectorShot(base: DirectorSceneContent, scene: DirectorSceneContent, shotId: string): DirectorSceneContent {
  const shot = scene.shots.find(item => item.id === shotId)
  const source = base.shots.find(item => item.id === shotId)
  const camera = scene.cameras.find(item => item.id === shot?.cameraId)
  const sourceCamera = base.cameras.find(item => item.id === source?.cameraId)
  if (!shot || !source || !camera || !sourceCamera || base.activeShotId !== shotId || scene.activeShotId !== shotId
    || base.timeline.fps !== scene.timeline.fps || source.cameraId !== shot.cameraId || source.firstFrame !== shot.firstFrame || source.lastFrame !== shot.lastFrame
    || JSON.stringify(camera) !== JSON.stringify(sourceCamera) || scene.pendingCameraPose?.cameraId === camera.id) {
    throw new DirectorInputError('director_scene_conflict', 'The selected shot or its camera changed. Read the current scene and resolve the change before retrying.')
  }
  if (scene.shots.some(other => other.id !== shotId && other.cameraId === camera.id) || camera.targetObjectId
    || shot.firstFrame >= shot.lastFrame || camera.keyframes.some(key => key.frame !== shot.firstFrame && key.frame !== shot.lastFrame)) {
    throw new DirectorInputError('director_edit_invalid', 'Slow push-in needs an exclusive, unbound camera with no intermediate or out-of-range keys. Use the timeline for complex tracks.')
  }
  const first = evaluateDirectorCamera(camera, shot.firstFrame, scene), last = evaluateDirectorCamera(camera, shot.lastFrame, scene)
  const offset = first.target.map((value, index) => value - first.position[index]!)
  if (JSON.stringify(first.position) !== JSON.stringify(last.position) || JSON.stringify(first.target) !== JSON.stringify(last.target) || Math.hypot(...offset) < 0.01) {
    throw new DirectorInputError('director_edit_invalid', 'Slow push-in needs a stationary camera with a distinct target. Use the timeline to merge an existing movement.')
  }
  const position = first.position.map((value, index) => value + offset[index]! * 0.15) as unknown as DirectorVector3
  return upsertDirectorKeyframe(upsertDirectorKeyframe(scene, camera.id, shot.firstFrame), camera.id, shot.lastFrame, { position })
}
export function bindDirectorTarget(scene: DirectorSceneContent, cameraId: string, objectId: string | undefined, frame: number, offset: DirectorVector3 = [0, 0, 0]): DirectorSceneContent {
  const camera = scene.cameras.find((item) => item.id === cameraId)
  if (!camera || objectId && !scene.objects.some((object) => object.id === objectId)) throw missing()
  const bound = scene.objects.find((object) => object.id === camera.targetObjectId)
  const target = bound ? directorAdd(evaluateDirectorObjectPosition(bound, frame), camera.targetOffset ?? [0, 0, 0]) : evaluateDirectorCamera(camera, frame, scene).target
  const { targetObjectId: _id, targetOffset: _offset, travelWithTarget: _travel, ...unbound } = camera
  return validate({ ...scene, cameras: scene.cameras.map((item) => item.id !== cameraId ? item : objectId
    ? { ...unbound, orientation: 'target', targetObjectId: objectId, targetOffset: offset }
    : { ...unbound, keyframes: camera.keyframes.map((key) => ({ ...key, position: evaluateDirectorCamera(camera, key.frame, scene).position, target })) }) })
}
export function setDirectorPositionKey(scene: DirectorSceneContent, id: string, frame: number, position?: DirectorVector3): DirectorSceneContent {
  directorNumber(frame, 0, scene.timeline.frameCount - 1, true)
  const object = scene.objects.find((item) => item.id === id)
  if (!object) throw missing()
  return changeDirectorObject(scene, id, { positionKeys: [...(object.positionKeys ?? []).filter((key) => key.frame !== frame), { frame, position: position ?? evaluateDirectorObjectPosition(object, frame) }].sort((a, b) => a.frame - b.frame) })
}
export function deleteDirectorPositionKey(scene: DirectorSceneContent, id: string, frame: number): DirectorSceneContent {
  const object = scene.objects.find((item) => item.id === id)
  if (!object) throw missing()
  if (object.locked) throw new DirectorInputError('director_object_locked', 'Unlock the object before editing its track.')
  const keys = object.positionKeys?.filter((key) => key.frame !== frame)
  const { positionKeys: _keys, ...staticObject } = object
  return validate({ ...scene, objects: scene.objects.map((item) => item.id !== id ? item : keys?.length ? { ...object, positionKeys: keys } : { ...staticObject, position: evaluateDirectorObjectPosition(object, frame) }) })
}
export function moveDirectorKeyframe(scene: DirectorSceneContent, cameraId: string, from: number, to: number): DirectorSceneContent {
  requireDirectorRecordedPose(scene)
  directorNumber(to, 0, scene.timeline.frameCount - 1, true)
  if (from === to) return scene
  const camera = scene.cameras.find((camera) => camera.id === cameraId)
  if (!camera?.keyframes.some((key) => key.frame === from)) throw missing()
  if (camera.keyframes.some((key) => key.frame === to)) throw new DirectorInputError('director_duplicate_frame', 'Another keyframe already occupies this frame.')
  return validate({ ...scene, cameras: scene.cameras.map((item) => item.id === cameraId ? { ...item, keyframes: item.keyframes.map((key) => key.frame === from ? { ...key, frame: to } : key).sort((a, b) => a.frame - b.frame) } : item) })
}
export function deleteDirectorKeyframe(scene: DirectorSceneContent, cameraId: string, frame: number): DirectorSceneContent {
  requireDirectorRecordedPose(scene)
  const camera = scene.cameras.find((camera) => camera.id === cameraId)
  if (!camera) throw missing()
  if (camera.keyframes.length === 1) throw new DirectorInputError('director_camera_invalid', 'A camera must retain at least one keyframe.')
  return validate({ ...scene, cameras: scene.cameras.map((item) => item.id === cameraId ? { ...item, keyframes: item.keyframes.filter((key) => key.frame !== frame) } : item) })
}
export function addDirectorCamera(scene: DirectorSceneContent, cameraId: string, shotId: string): DirectorSceneContent {
  requireDirectorRecordedPose(scene)
  const current = directorActiveCamera(scene), index = scene.cameras.length + 1
  return validate({ ...scene, cameras: [...scene.cameras, { ...current, id: cameraId, name: `Camera ${String(index).padStart(2, '0')}`, keyframes: current.keyframes.map((key) => ({ ...key })) }], shots: [...scene.shots, { ...directorActiveShot(scene), id: shotId, cameraId, name: `Shot ${String(index).padStart(2, '0')}` }], activeShotId: shotId })
}
export function deleteDirectorCamera(scene: DirectorSceneContent, cameraId: string): DirectorSceneContent {
  requireDirectorRecordedPose(scene)
  if (scene.cameras.length <= 1) throw new DirectorInputError('director_camera_invalid', 'The scene must retain at least one output camera.')
  const cameras = scene.cameras.filter((camera) => camera.id !== cameraId)
  if (cameras.length === scene.cameras.length) throw missing()
  const shots = scene.shots.filter((shot) => shot.cameraId !== cameraId)
  if (!shots.length) throw new DirectorInputError('director_camera_invalid', 'Choose a different output shot before deleting this camera.')
  return validate({ ...scene, cameras, shots, activeShotId: shots.some((shot) => shot.id === scene.activeShotId) ? scene.activeShotId : shots[0]!.id })
}
export function directorEulerDegrees(q: DirectorQuaternion): DirectorVector3 {
  const euler = new Euler().setFromQuaternion(new Quaternion(...q), 'YXZ')
  return [euler.x * 180 / Math.PI, euler.y * 180 / Math.PI, euler.z * 180 / Math.PI]
}
export function directorQuaternionFromDegrees(value: DirectorVector3): DirectorQuaternion {
  const q = new Quaternion().setFromEuler(new Euler(value[0] * Math.PI / 180, value[1] * Math.PI / 180, value[2] * Math.PI / 180, 'YXZ')).normalize()
  return [q.x, q.y, q.z, q.w]
}
