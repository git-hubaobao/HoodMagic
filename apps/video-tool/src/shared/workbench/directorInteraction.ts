import type { DirectorCameraKeyframe, DirectorSceneContent } from './director'
import { directorAdd, directorSubtract, directorLookAt, evaluateDirectorCamera, evaluateDirectorObjectPosition } from './directorMath'
import { DirectorInputError, parseDirectorSceneContent } from './directorValidation'

function storedPose(scene: DirectorSceneContent, cameraId: string, pose: DirectorCameraKeyframe) {
  const camera = scene.cameras.find(item => item.id === cameraId)!
  if (!camera.travelWithTarget) return pose
  const object = scene.objects.find(item => item.id === camera.targetObjectId)!
  const movement = directorSubtract(evaluateDirectorObjectPosition(object, pose.frame), evaluateDirectorObjectPosition(object, 0))
  return { ...pose, position: directorSubtract(pose.position, movement) }
}
export function directorCurrentPose(scene: DirectorSceneContent, frame: number): DirectorCameraKeyframe {
  const shot = scene.shots.find((item) => item.id === scene.activeShotId)!
  const camera = scene.cameras.find((item) => item.id === shot.cameraId)!
  const pending = scene.pendingCameraPose
  const pose = pending?.cameraId === camera.id && pending.pose.frame === frame ? pending.pose : evaluateDirectorCamera(camera, frame, scene)
  if (!camera.targetObjectId) return pose
  const object = scene.objects.find((item) => item.id === camera.targetObjectId)!
  const target = directorAdd(evaluateDirectorObjectPosition(object, frame), camera.targetOffset ?? [0, 0, 0])
  return { ...pose, target, quaternion: directorLookAt(pose.position, target) }
}
export function requireDirectorRecordedPose(scene: DirectorSceneContent): void {
  if (scene.pendingCameraPose) throw new DirectorInputError('director_pose_pending', 'Record or discard the pending camera pose before changing time, playing or leaving.')
}
/** Drag previews stay in the viewport. One pointer release creates one history entry.
 * An unrecorded pose is saved separately so a crash does not lose it or turn it
 * into an unrequested keyframe. */
export function stageDirectorCameraPose(scene: DirectorSceneContent, frame: number, patch: Partial<DirectorCameraKeyframe>): DirectorSceneContent {
  const cameraId = scene.shots.find((item) => item.id === scene.activeShotId)!.cameraId
  const camera = scene.cameras.find((item) => item.id === cameraId)!
  if (scene.pendingCameraPose && (scene.pendingCameraPose.cameraId !== cameraId || scene.pendingCameraPose.pose.frame !== frame)) requireDirectorRecordedPose(scene)
  const pose = { ...directorCurrentPose(scene, frame), ...patch, frame }
  if (camera.orientation === 'target') pose.quaternion = directorLookAt(pose.position, pose.target)
  if (camera.keyframes.some((key) => key.frame === frame)) {
    return parseDirectorSceneContent({ ...scene, cameras: scene.cameras.map((item) => item.id === cameraId ? { ...item, keyframes: item.keyframes.map((key) => key.frame === frame ? storedPose(scene, cameraId, pose) : key) } : item) })
  }
  return parseDirectorSceneContent({ ...scene, pendingCameraPose: { cameraId, pose } })
}
export function recordDirectorCameraPose(scene: DirectorSceneContent, frame: number): DirectorSceneContent {
  const cameraId = scene.shots.find((item) => item.id === scene.activeShotId)!.cameraId
  if (scene.pendingCameraPose && (scene.pendingCameraPose.cameraId !== cameraId || scene.pendingCameraPose.pose.frame !== frame)) requireDirectorRecordedPose(scene)
  const pose = directorCurrentPose(scene, frame), { pendingCameraPose: _pending, ...recorded } = scene
  return parseDirectorSceneContent({ ...recorded, cameras: scene.cameras.map((item) => item.id === cameraId ? { ...item, keyframes: [...item.keyframes.filter((key) => key.frame !== frame), storedPose(scene, cameraId, pose)].sort((a, b) => a.frame - b.frame) } : item) })
}
export function discardDirectorCameraPose(scene: DirectorSceneContent): DirectorSceneContent {
  const { pendingCameraPose: _pending, ...recorded } = scene
  return recorded
}
