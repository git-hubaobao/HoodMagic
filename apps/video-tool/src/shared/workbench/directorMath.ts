import type { DirectorCamera, DirectorCameraKeyframe, DirectorExportSpec, DirectorObject, DirectorQuaternion, DirectorRenderSnapshot, DirectorSceneContent, DirectorVector3 } from './director'
import { DirectorInputError, directorNumber } from './directorValidation'

export const directorAdd = (a: DirectorVector3, b: DirectorVector3): DirectorVector3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const directorSubtract = (a: DirectorVector3, b: DirectorVector3): DirectorVector3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const directorScaleVector = (v: DirectorVector3, scalar: number): DirectorVector3 => [v[0] * scalar, v[1] * scalar, v[2] * scalar]
export const directorLerpVector = (a: DirectorVector3, b: DirectorVector3, t: number): DirectorVector3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
export const directorDistance = (a: DirectorVector3, b: DirectorVector3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const dot = (a: DirectorVector3, b: DirectorVector3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: DirectorVector3, b: DirectorVector3): DirectorVector3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export function directorNormalizeVector(value: DirectorVector3): DirectorVector3 {
  const length = Math.hypot(...value)
  if (!Number.isFinite(length) || length < 1e-10) throw new DirectorInputError('director_camera_degenerate', 'The camera orientation is undefined at this frame.')
  return directorScaleVector(value, 1 / length)
}
export function directorNormalizeQuaternion(value: DirectorQuaternion): DirectorQuaternion {
  const length = Math.hypot(...value)
  if (!Number.isFinite(length) || length < 1e-10) throw new DirectorInputError('director_transform_invalid', 'The rotation is undefined.')
  return [value[0] / length, value[1] / length, value[2] / length, value[3] / length]
}
export function directorSlerp(a: DirectorQuaternion, b: DirectorQuaternion, t: number): DirectorQuaternion {
  const left = directorNormalizeQuaternion(a), normalizedRight = directorNormalizeQuaternion(b)
  let cosine = left.reduce((sum, value, index) => sum + value * normalizedRight[index]!, 0)
  const right: DirectorQuaternion = cosine < 0 ? [-normalizedRight[0], -normalizedRight[1], -normalizedRight[2], -normalizedRight[3]] : normalizedRight
  cosine = Math.min(1, Math.abs(cosine))
  if (cosine > 0.9995) return directorNormalizeQuaternion([left[0] + (right[0] - left[0]) * t, left[1] + (right[1] - left[1]) * t, left[2] + (right[2] - left[2]) * t, left[3] + (right[3] - left[3]) * t])
  const angle = Math.acos(cosine), denominator = Math.sin(angle)
  const l = Math.sin((1 - t) * angle) / denominator, r = Math.sin(t * angle) / denominator
  return directorNormalizeQuaternion([left[0] * l + right[0] * r, left[1] * l + right[1] * r, left[2] * l + right[2] * r, left[3] * l + right[3] * r])
}
/** Right-handed, meters, world up +Y, camera forward -Z. Roll is intentionally zero
 * in target-point mode; explicit-quaternion mode retains the authored roll. */
export function directorLookAt(position: DirectorVector3, target: DirectorVector3): DirectorQuaternion {
  const z = directorNormalizeVector(directorSubtract(position, target))
  const up: DirectorVector3 = Math.abs(dot(z, [0, 1, 0])) > 0.999999 ? [0, 0, 1] : [0, 1, 0]
  const x = directorNormalizeVector(cross(up, z)), y = cross(z, x)
  const m11 = x[0], m12 = y[0], m13 = z[0], m21 = x[1], m22 = y[1], m23 = z[1], m31 = x[2], m32 = y[2], m33 = z[2]
  const trace = m11 + m22 + m33
  let q: DirectorQuaternion
  if (trace > 0) { const s = Math.sqrt(trace + 1) * 2; q = [(m32 - m23) / s, (m13 - m31) / s, (m21 - m12) / s, s / 4] }
  else if (m11 > m22 && m11 > m33) { const s = Math.sqrt(1 + m11 - m22 - m33) * 2; q = [s / 4, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s] }
  else if (m22 > m33) { const s = Math.sqrt(1 + m22 - m11 - m33) * 2; q = [(m12 + m21) / s, s / 4, (m23 + m32) / s, (m13 - m31) / s] }
  else { const s = Math.sqrt(1 + m33 - m11 - m22) * 2; q = [(m13 + m31) / s, (m23 + m32) / s, s / 4, (m21 - m12) / s] }
  return directorNormalizeQuaternion(q)
}
export function directorRotateVector(value: DirectorVector3, quaternion: DirectorQuaternion): DirectorVector3 {
  const [qx, qy, qz, qw] = directorNormalizeQuaternion(quaternion), q: DirectorVector3 = [qx, qy, qz]
  const twiceCross = directorScaleVector(cross(q, value), 2)
  return directorAdd(value, directorAdd(directorScaleVector(twiceCross, qw), cross(q, twiceCross)))
}
export function directorLens(focalLengthMm: number, sensorWidthMm: number, aspect: number): Readonly<{ horizontalFovDegrees: number; verticalFovDegrees: number }> {
  directorNumber(focalLengthMm, 12, 200); directorNumber(sensorWidthMm, 12, 70); directorNumber(aspect, 0.1, 10)
  const horizontal = 2 * Math.atan(sensorWidthMm / (2 * focalLengthMm)), vertical = 2 * Math.atan(Math.tan(horizontal / 2) / aspect)
  return { horizontalFovDegrees: horizontal * 180 / Math.PI, verticalFovDegrees: vertical * 180 / Math.PI }
}
/** No wall clock or accumulated delta enters this function. Calling frames in any
 * order returns the same pose for the same source frame and camera document. */
export function evaluateDirectorObjectPosition(object: DirectorObject, sourceFrame: number): DirectorVector3 {
  directorNumber(sourceFrame, 0, 1800)
  const keys = object.positionKeys
  if (!keys?.length) return object.position
  if (sourceFrame <= keys[0]!.frame) return keys[0]!.position
  for (let index = 1; index < keys.length; index += 1) {
    const left = keys[index - 1]!, right = keys[index]!
    if (sourceFrame <= right.frame) return directorLerpVector(left.position, right.position, (sourceFrame - left.frame) / (right.frame - left.frame))
  }
  return keys.at(-1)!.position
}
export function evaluateDirectorCamera(camera: DirectorCamera, sourceFrame: number, scene?: DirectorSceneContent, outputAspect?: number): DirectorCameraKeyframe {
  directorNumber(sourceFrame, 0, 1800)
  if (!camera.keyframes.length) throw new DirectorInputError('director_camera_invalid', 'The camera has no keyframes.')
  const first = camera.keyframes[0]!, last = camera.keyframes.at(-1)!
  let left = first, right = first
  if (sourceFrame >= last.frame) left = right = last
  else if (sourceFrame > first.frame) {
    for (let index = 1; index < camera.keyframes.length; index += 1) {
      if (camera.keyframes[index]!.frame >= sourceFrame) { left = camera.keyframes[index - 1]!; right = camera.keyframes[index]!; break }
    }
  }
  const linear = right.frame === left.frame ? 0 : (sourceFrame - left.frame) / (right.frame - left.frame)
  const t = camera.interpolation === 'smooth' ? linear * linear * (3 - 2 * linear) : linear
  let position = directorLerpVector(left.position, right.position, t)
  let target = directorLerpVector(left.target, right.target, t)
  if (camera.targetObjectId) {
    const object = scene?.objects.find((item) => item.id === camera.targetObjectId)
    if (!object) throw new DirectorInputError('director_reference_missing', 'The bound camera target object is missing.')
    const at = evaluateDirectorObjectPosition(object, sourceFrame)
    if (camera.travelWithTarget) position = directorAdd(position, directorSubtract(at, evaluateDirectorObjectPosition(object, 0)))
    target = directorAdd(at, camera.targetOffset ?? [0, 0, 0])
  }
  const fallback = outputAspect ?? directorAspectRatio(scene?.exportPreset?.aspect ?? '16:9')
  const aspectRatio = left.aspectRatio === undefined && right.aspectRatio === undefined ? undefined : (left.aspectRatio ?? fallback) + ((right.aspectRatio ?? fallback) - (left.aspectRatio ?? fallback)) * t
  return { frame: sourceFrame, position, target, focalLengthMm: left.focalLengthMm + (right.focalLengthMm - left.focalLengthMm) * t, quaternion: camera.orientation === 'target' ? directorLookAt(position, target) : directorSlerp(left.quaternion, right.quaternion, t), ...(aspectRatio === undefined ? {} : { aspectRatio }) }
}
export const directorAspectRatio = (aspect: DirectorExportSpec['aspect']): number => aspect === '16:9' ? 16 / 9 : aspect === '9:16' ? 9 / 16 : 1
/** Centered composition within a fixed raster. Bars are opaque black; never resize the encoder. */
export function directorCompositionRect(width: number, height: number, aspect: number): Readonly<{ x: number; y: number; width: number; height: number }> {
  const w = Math.max(1, Math.min(width, height * aspect)), h = w / aspect
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h }
}
export function directorExportDimensions(spec: DirectorExportSpec): Readonly<{ width: number; height: number }> {
  const short = spec.resolution === '1080p' ? 1080 : 720, long = spec.resolution === '1080p' ? 1920 : 1280
  return spec.aspect === '16:9' ? { width: long, height: short } : spec.aspect === '9:16' ? { width: short, height: long } : { width: short, height: short }
}
export function directorExportFrameCount(scene: DirectorSceneContent, firstFrame: number, lastFrame: number, fps: 24 | 30): number {
  directorNumber(firstFrame, 0, scene.timeline.frameCount - 1, true); directorNumber(lastFrame, firstFrame, scene.timeline.frameCount - 1, true)
  return Math.max(1, Math.round((lastFrame - firstFrame + 1) * fps / scene.timeline.fps))
}
export function evaluateDirectorExportFrame(snapshot: DirectorRenderSnapshot, frameIndex: number): DirectorCameraKeyframe {
  directorNumber(frameIndex, 0, snapshot.frameCount - 1, true)
  const camera = snapshot.scene.cameras.find((camera) => camera.id === snapshot.cameraId)
  if (!camera) throw new DirectorInputError('director_reference_missing', 'The export camera is missing from its frozen scene.')
  return evaluateDirectorCamera(camera, directorExportSourceFrame(snapshot, frameIndex), snapshot.scene, snapshot.width / snapshot.height)
}
export function directorExportSourceFrame(snapshot: DirectorRenderSnapshot, frameIndex: number): number {
  directorNumber(frameIndex, 0, snapshot.frameCount - 1, true)
  return snapshot.kind === 'image' ? snapshot.imageFrame ?? snapshot.firstFrame : Math.min(snapshot.lastFrame, snapshot.firstFrame + frameIndex * snapshot.scene.timeline.fps / snapshot.spec.fps)
}
export type DirectorMotionPreset = 'fixed' | 'push' | 'pull' | 'track' | 'rise' | 'orbit'
export function applyDirectorMotionPreset(scene: DirectorSceneContent, cameraId: string, preset: DirectorMotionPreset, amplitude = 1, direction: 1 | -1 = 1): DirectorSceneContent {
  const camera = scene.cameras.find((camera) => camera.id === cameraId)
  if (!camera) throw new DirectorInputError('director_reference_missing', 'Select a scene camera first.')
  if (scene.pendingCameraPose) throw new DirectorInputError('director_pose_pending', 'Record or discard the pending camera pose first.')
  directorNumber(amplitude, 0.1, 3)
  const initial = evaluateDirectorCamera(camera, 0, scene), lastFrame = scene.timeline.frameCount - 1
  const distance = directorDistance(initial.position, initial.target)
  const target = camera.orientation === 'target' ? initial.target : directorAdd(initial.position, directorScaleVector(directorRotateVector([0, 0, -1], initial.quaternion), Math.max(2, distance)))
  let keys: DirectorCameraKeyframe[]
  if (preset === 'orbit') {
    const offset = directorSubtract(initial.position, target), radius = Math.hypot(offset[0], offset[2]) || 3, start = Math.atan2(offset[0], offset[2])
    // Authored positions are explicit keyframes; preview and export both evaluate
    // the same piecewise-linear path, not separate trigonometric render loops.
    const keyCount = Math.min(9, scene.timeline.frameCount)
    keys = Array.from({ length: keyCount }, (_, index) => {
      const t = keyCount > 1 ? index / (keyCount - 1) : 0, angle = start + t * Math.PI / 2 * amplitude * direction
      const position: DirectorVector3 = [target[0] + Math.sin(angle) * radius, initial.position[1], target[2] + Math.cos(angle) * radius]
      return { ...initial, frame: Math.round(t * lastFrame), target, position, quaternion: directorLookAt(position, target) }
    })
  } else {
    const forward = directorNormalizeVector(directorSubtract(target, initial.position))
    const right = directorRotateVector([1, 0, 0], initial.quaternion)
    const end = preset === 'push' ? directorAdd(initial.position, directorScaleVector(forward, Math.min(2.5 * amplitude, distance * 0.8))) : preset === 'pull' ? directorAdd(initial.position, directorScaleVector(forward, -2.5 * amplitude)) : preset === 'track' ? directorAdd(initial.position, directorScaleVector(right, 3 * amplitude * direction)) : preset === 'rise' ? directorAdd(initial.position, [0, 3 * amplitude * direction, 0]) : initial.position
    const first = { ...initial, frame: 0, target, quaternion: directorLookAt(initial.position, target) }
    keys = lastFrame === 0 ? [first] : [first, { ...first, frame: lastFrame, position: end, quaternion: directorLookAt(end, target) }]
  }
  return { ...scene, cameras: scene.cameras.map((item) => item.id === cameraId ? { ...item, orientation: 'target', keyframes: keys } : item) }
}
