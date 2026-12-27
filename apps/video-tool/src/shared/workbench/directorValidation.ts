import { readDeskProject, deskFormat } from './agenticProject'
import { DIRECTOR_STAGE, type DirectorActor, type DirectorMesh } from './director'
import { BODY_TYPE_OPTIONS } from './directorStage/bodyTypes'
import { POSE_PRESET_IDS } from './directorStage/poses'
import { DIRECTOR_OBJECT_KINDS, type DirectorAssetReference, type DirectorCamera, type DirectorCameraKeyframe, type DirectorExportRequest, type DirectorExportSpec, type DirectorObject, type DirectorQuaternion, type DirectorSceneContent, type DirectorSceneQuery, type DirectorShot, type DirectorVector3 } from './director'
import { WorkbenchInputError } from './libraryValidation'

export const DIRECTOR_LIMITS = Object.freeze({ objects: 256, cameras: 24, shots: 64, keysPerCamera: 240, assets: 16, seconds: 60, assetBytes: 16 * 1024 ** 2, allAssetBytes: 64 * 1024 ** 2, coordinate: 1000 })
export class DirectorInputError extends WorkbenchInputError {
  constructor(code: string, message: string) { super(code, message); this.name = 'DirectorInputError' }
}
export function directorRecord(value: unknown, keys?: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || keys && Object.keys(value).some((key) => !keys.includes(key))) throw new DirectorInputError('director_input_invalid', 'The scene request contains unsupported fields.')
  return value as Record<string, unknown>
}
export function directorIdentity(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/u.test(value)) throw new DirectorInputError('director_identity_invalid', 'The scene identity is invalid.')
  return value
}
export function directorOperationId(value: unknown): string {
  if (typeof value !== 'string' || value.length < 1 || value.length > 200 || /[\u0000-\u001f\u007f]/u.test(value)) throw new DirectorInputError('director_identity_invalid', 'The operation identity is invalid.')
  return value
}
export function directorName(value: unknown): string {
  if (typeof value !== 'string') throw new DirectorInputError('director_name_invalid', 'A scene label is required.')
  const name = value.trim().normalize('NFC')
  if (!name || name.length > 240 || /[\u0000-\u001f\u007f]/u.test(name)) throw new DirectorInputError('director_name_invalid', 'Scene labels must contain 1–240 characters without control characters.')
  return name
}
export function directorNumber(value: unknown, minimum: number, maximum: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum || integer && !Number.isSafeInteger(value)) throw new DirectorInputError('director_number_invalid', 'A scene number is outside its supported range.')
  return value === 0 ? 0 : value
}
export const directorRevision = (value: unknown): number => directorNumber(value, 0, Number.MAX_SAFE_INTEGER, true)
function boolean(value: unknown): boolean { if (typeof value !== 'boolean') throw new DirectorInputError('director_input_invalid', 'A scene flag must be true or false.'); return value }
export function directorColor(value: unknown): string { if (typeof value !== 'string' || !/^#[a-f0-9]{6}$/iu.test(value)) throw new DirectorInputError('director_color_invalid', 'Use a six-digit sRGB color.'); return value.toLowerCase() }
export function directorVector(value: unknown, min: number = -DIRECTOR_LIMITS.coordinate, max: number = DIRECTOR_LIMITS.coordinate): DirectorVector3 {
  if (!Array.isArray(value) || value.length !== 3) throw new DirectorInputError('director_transform_invalid', 'A scene vector requires three finite coordinates.')
  return [directorNumber(value[0], min, max), directorNumber(value[1], min, max), directorNumber(value[2], min, max)]
}
export function directorQuaternion(value: unknown): DirectorQuaternion {
  if (!Array.isArray(value) || value.length !== 4) throw new DirectorInputError('director_transform_invalid', 'A rotation requires a normalized quaternion.')
  const q = value.map((component) => directorNumber(component, -1.000001, 1.000001))
  const length = Math.hypot(...q)
  if (Math.abs(length - 1) > 0.00001) throw new DirectorInputError('director_transform_invalid', 'The scene rotation is not normalized.')
  // Do not renormalize an already-valid stored quaternion on every parse: that
  // would change the exact export snapshot hash after JSON round-tripping.
  return [q[0]!, q[1]!, q[2]!, q[3]!]
}
function array(value: unknown, maximum: number, minimum = 0): unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) throw new DirectorInputError('director_scene_limit', 'The scene exceeds its supported content limit.')
  return value
}
function unique<T extends { id: string }>(values: readonly T[]): readonly T[] {
  if (new Set(values.map((value) => value.id)).size !== values.length) throw new DirectorInputError('director_duplicate_identity', 'A scene object identity is duplicated.')
  return values
}
function actorTrack(input: unknown): DirectorActor {
  const a = directorRecord(input, ['version', 'body', 'pose', 'gait', 'joints'])
  if (a.version !== 1 || !BODY_TYPE_OPTIONS.some(({bodyType}) => bodyType === a.body) || !POSE_PRESET_IDS.some(id => id === a.pose) || !['still','walk','run'].some(id => id === a.gait)) throw new DirectorInputError('director_track_unsupported', 'Unknown actor track or preset.')
  const joints: Record<string, number> = {}
  for (const [name, angle] of Object.entries(directorRecord(a.joints))) {
    if (!/^(?:(?:body|torso|head)\.(?:pitch|yaw|roll)|(?:left|right)(?:(?:Hip|Shoulder)\.(?:pitch|spread|twist)|(?:Elbow|Knee)\.bend|(?:Foot|Hand)\.(?:pitch|roll|twist)))$/u.test(name)) throw new DirectorInputError('director_track_unsupported', 'Unknown joint.')
    joints[name] = directorNumber(angle, -160, 160)
  }
  return { version: 1, body: a.body as DirectorActor['body'], pose: a.pose as DirectorActor['pose'], gait: a.gait as DirectorActor['gait'], joints }
}
export function parseDirectorMesh(input: unknown): DirectorMesh {
  const mesh = directorRecord(input, ['version','source','triangles'])
  if (mesh.source === 'sculta') return parseDirectorMesh({...mesh,source:'solid'})
  const triangles = array(mesh.triangles, mesh.source === 'solid' ? 900000 : 90000, 9)
  if (mesh.version !== 1 || mesh.source !== 'obj' && mesh.source !== 'fbx' && mesh.source !== 'solid' || triangles.length % 9) throw new DirectorInputError('director_model_invalid', 'Invalid prop mesh.')
  const bound = mesh.source === 'solid' ? 100 : 10
  return { version: 1, source: mesh.source, triangles: Array.from(triangles, v => directorNumber(v,-bound,bound)) }
}
export function parseDirectorObject(input: unknown, frameCount = 1800): DirectorObject {
  const value = directorRecord(input, ['id', 'name', 'kind', 'position', 'quaternion', 'scale', 'color', 'visible', 'locked', 'textureAssetId', 'positionKeys', 'actor', 'groupId', 'mesh'])
  if (!DIRECTOR_OBJECT_KINDS.includes(value.kind as DirectorObject['kind'])) throw new DirectorInputError('director_object_unsupported', 'The scene object kind is unsupported.')
  if (value.actor !== undefined && value.kind !== 'person' || value.mesh !== undefined && value.kind !== 'box') throw new DirectorInputError('director_track_unsupported', 'Wrong object kind.')
  const positionKeys = value.positionKeys === undefined ? undefined : array(value.positionKeys, DIRECTOR_LIMITS.keysPerCamera, 1).map((input) => {
    const key = directorRecord(input, ['frame', 'position'])
    return { frame: directorNumber(key.frame, 0, frameCount - 1, true), position: directorVector(key.position) }
  }).sort((a, b) => a.frame - b.frame)
  if (positionKeys && new Set(positionKeys.map((key) => key.frame)).size !== positionKeys.length) throw new DirectorInputError('director_duplicate_frame', 'Only one object position keyframe is allowed at each frame.')
  return {
    id: directorIdentity(value.id), name: directorName(value.name), kind: value.kind as DirectorObject['kind'],
    position: directorVector(value.position), quaternion: directorQuaternion(value.quaternion), scale: directorVector(value.scale, 0.02, 100),
    color: directorColor(value.color), visible: boolean(value.visible), locked: boolean(value.locked),
    ...(value.textureAssetId === undefined ? {} : { textureAssetId: directorIdentity(value.textureAssetId) }),
    ...(value.actor === undefined ? {} : { actor: actorTrack(value.actor) }),
    ...(value.groupId === undefined ? {} : { groupId: directorIdentity(value.groupId) }),
    ...(value.mesh === undefined ? {} : { mesh: parseDirectorMesh(value.mesh) }),
    ...(positionKeys === undefined ? {} : { positionKeys }),
  }
}
function keyframe(input: unknown, frameCount: number): DirectorCameraKeyframe {
  const value = directorRecord(input, ['frame', 'position', 'quaternion', 'target', 'focalLengthMm', 'aspectRatio'])
  return { frame: directorNumber(value.frame, 0, frameCount - 1, true), position: directorVector(value.position), quaternion: directorQuaternion(value.quaternion), target: directorVector(value.target), focalLengthMm: directorNumber(value.focalLengthMm, 12, 200), ...(value.aspectRatio === undefined ? {} : { aspectRatio: directorNumber(value.aspectRatio, 0.5, 2) }) }
}
function camera(input: unknown, frameCount: number): DirectorCamera {
  const value = directorRecord(input, ['id', 'name', 'sensorWidthMm', 'orientation', 'interpolation', 'keyframes', 'targetObjectId', 'targetOffset', 'travelWithTarget'])
  if ((value.travelWithTarget !== undefined || value.targetOffset !== undefined) && value.targetObjectId === undefined) throw new DirectorInputError('director_reference_missing', 'A target offset requires an object binding.')
  if (value.targetObjectId !== undefined && value.orientation !== 'target') throw new DirectorInputError('director_camera_invalid', 'An object target requires target orientation.')
  if (value.interpolation !== undefined && value.interpolation !== 'linear' && value.interpolation !== 'smooth') throw new DirectorInputError('director_camera_invalid', 'Choose linear or smooth camera interpolation.')
  if (value.orientation !== 'target' && value.orientation !== 'quaternion') throw new DirectorInputError('director_camera_invalid', 'Choose target-point or explicit quaternion camera orientation.')
  const keyframes = array(value.keyframes, DIRECTOR_LIMITS.keysPerCamera, 1).map((key) => keyframe(key, frameCount)).sort((a, b) => a.frame - b.frame)
  if (new Set(keyframes.map((key) => key.frame)).size !== keyframes.length) throw new DirectorInputError('director_duplicate_frame', 'Only one camera keyframe is allowed at each integer frame.')
  if (value.orientation === 'target' && value.targetObjectId === undefined) {
    for (let index = 0; index < keyframes.length; index += 1) {
      const left = keyframes[index]!, right = keyframes[index + 1] ?? left
      const relative = left.position.map((position, axis) => position - left.target[axis]!)
      const delta = right.position.map((position, axis) => position - right.target[axis]! - relative[axis]!)
      const denominator = delta.reduce((sum, component) => sum + component ** 2, 0)
      const t = denominator ? Math.max(0, Math.min(1, -relative.reduce((sum, component, axis) => sum + component * delta[axis]!, 0) / denominator)) : 0
      if (Math.hypot(...relative.map((component, axis) => component + t * delta[axis]!)) < 0.001) throw new DirectorInputError('director_camera_degenerate', 'The camera would pass through its target. Move the target or use explicit rotation.')
    }
  }
  return { id: directorIdentity(value.id), name: directorName(value.name), sensorWidthMm: directorNumber(value.sensorWidthMm, 12, 70), orientation: value.orientation, keyframes, ...(value.travelWithTarget === undefined ? {} : { travelWithTarget: boolean(value.travelWithTarget) }), ...(value.interpolation === undefined ? {} : { interpolation: value.interpolation }), ...(value.targetObjectId === undefined ? {} : { targetObjectId: directorIdentity(value.targetObjectId) }), ...(value.targetOffset === undefined ? {} : { targetOffset: directorVector(value.targetOffset) }) }
}
function shot(input: unknown, frameCount: number): DirectorShot {
  const value = directorRecord(input, ['id', 'name', 'cameraId', 'firstFrame', 'lastFrame'])
  const firstFrame = directorNumber(value.firstFrame, 0, frameCount - 1, true), lastFrame = directorNumber(value.lastFrame, firstFrame, frameCount - 1, true)
  return { id: directorIdentity(value.id), name: directorName(value.name), cameraId: directorIdentity(value.cameraId), firstFrame, lastFrame }
}
export function parseDirectorAssetReference(input: unknown): DirectorAssetReference {
  const value = directorRecord(input, ['id', 'contentId', 'sha256', 'mimeType', 'sizeBytes', 'name'])
  if (typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(value.sha256) || typeof value.contentId !== 'string' || !new RegExp(`^${value.sha256}\\.(png|jpg|webp)$`, 'u').test(value.contentId) || !['image/png', 'image/jpeg', 'image/webp'].includes(String(value.mimeType))) throw new DirectorInputError('director_asset_invalid', 'Only verified managed image identities can be attached to a scene.')
  const expectedExtension = value.mimeType === 'image/jpeg' ? 'jpg' : value.mimeType === 'image/png' ? 'png' : 'webp'
  if (value.contentId !== `${value.sha256}.${expectedExtension}`) throw new DirectorInputError('director_asset_invalid', 'The scene texture MIME type does not match its managed content identity.')
  return { id: directorIdentity(value.id), name: directorName(value.name), contentId: value.contentId, sha256: value.sha256, mimeType: value.mimeType as DirectorAssetReference['mimeType'], sizeBytes: directorNumber(value.sizeBytes, 1, DIRECTOR_LIMITS.assetBytes, true) }
}
export function parseDirectorSceneContent(input: unknown): DirectorSceneContent {
  const value = directorRecord(input, ['version', 'title', 'unit', 'upAxis', 'objects', 'cameras', 'shots', 'activeShotId', 'timeline', 'environment', 'assetReferences', 'exportPreset', 'pendingCameraPose', 'stage', 'panoramaId', 'desk'])
  if (value.version !== 1 || value.unit !== 'meter' || value.upAxis !== 'Y') throw new DirectorInputError('director_scene_version_unsupported', 'The scene uses an unsupported version or coordinate system.')
  const stage = value.stage === undefined ? undefined : directorRecord(value.stage, ['format', 'version'])
  if (stage && (stage.format !== DIRECTOR_STAGE.format || stage.version !== DIRECTOR_STAGE.version)) throw new DirectorInputError('director_scene_version_unsupported', 'Unknown stage format.')
  const timeline = directorRecord(value.timeline, ['fps', 'frameCount'])
  if (timeline.fps !== 24 && timeline.fps !== 30) throw new DirectorInputError('director_frame_rate_invalid', 'The scene timeline supports 24 or 30 frames per second.')
  const frameCount = directorNumber(timeline.frameCount, 1, timeline.fps * DIRECTOR_LIMITS.seconds, true)
  const objects = unique(array(value.objects, DIRECTOR_LIMITS.objects).map((input) => parseDirectorObject(input, frameCount)))
  const cameras = unique(array(value.cameras, DIRECTOR_LIMITS.cameras, 1).map((input) => camera(input, frameCount)))
  const shots = unique(array(value.shots, DIRECTOR_LIMITS.shots, 1).map((input) => shot(input, frameCount)))
  const assetReferences = unique(array(value.assetReferences, DIRECTOR_LIMITS.assets).map(parseDirectorAssetReference))
  if (assetReferences.reduce((bytes, item) => bytes + item.sizeBytes, 0) > DIRECTOR_LIMITS.allAssetBytes) throw new DirectorInputError('director_scene_limit', 'Scene texture originals exceed 64 MiB in total.')
  const cameraIds = new Set(cameras.map((camera) => camera.id)), assetIds = new Set(assetReferences.map((asset) => asset.id))
  if (cameras.some((camera) => camera.targetObjectId && !objects.some((object) => object.id === camera.targetObjectId))) throw new DirectorInputError('director_reference_missing', 'The bound camera target object is missing.')
  if (shots.some((shot) => !cameraIds.has(shot.cameraId)) || objects.some((object) => object.textureAssetId && !assetIds.has(object.textureAssetId))) throw new DirectorInputError('director_reference_missing', 'A shot camera or image material is missing.')
  if (objects.some((object) => object.kind === 'image_plane' && !object.textureAssetId)) throw new DirectorInputError('director_reference_missing', 'An image plane requires its managed texture original.')
  if (!stage && (objects.some(o => o.actor || o.groupId || o.mesh) || cameras.some(c => c.travelWithTarget !== undefined) || value.panoramaId !== undefined)) throw new DirectorInputError('director_scene_version_unsupported', 'Copy the legacy scene before enabling stage features.')
  if (objects.reduce((sum,o) => sum + (o.mesh?.triangles.length ?? 0),0) > 900000) throw new DirectorInputError('director_scene_limit', 'Too many prop triangles.')
  if (value.panoramaId !== undefined && !assetIds.has(directorIdentity(value.panoramaId))) throw new DirectorInputError('director_reference_missing', 'Missing panorama.')
  const desk = value.desk === undefined ? undefined : directorRecord(value.desk, ['format','project'])
  if (desk && (!stage || desk.format !== deskFormat)) throw new DirectorInputError('director_scene_version_unsupported','Invalid director format.')
  const activeShotId = directorIdentity(value.activeShotId)
  if (!shots.some((shot) => shot.id === activeShotId)) throw new DirectorInputError('director_reference_missing', 'The active shot does not exist.')
  const pending = value.pendingCameraPose === undefined ? undefined : directorRecord(value.pendingCameraPose, ['cameraId', 'pose'])
  const pendingCameraPose = pending ? { cameraId: directorIdentity(pending.cameraId), pose: keyframe(pending.pose, frameCount) } : undefined
  if (pendingCameraPose && !cameras.some((camera) => camera.id === pendingCameraPose.cameraId)) throw new DirectorInputError('director_reference_missing', 'The pending camera no longer exists.')
  const environment = directorRecord(value.environment, ['background', 'ambientIntensity', 'keyLightIntensity', 'keyLightPosition', 'shadows'])
  return {
    ...(stage ? { stage: DIRECTOR_STAGE } : {}),
    ...(desk ? { desk: { format: deskFormat, project: readDeskProject(desk.project) } } : {}),
    ...(value.panoramaId === undefined ? {} : { panoramaId: directorIdentity(value.panoramaId) }),
    version: 1, title: directorName(value.title), unit: 'meter', upAxis: 'Y', objects, cameras, shots, activeShotId,
    timeline: { fps: timeline.fps, frameCount },
    environment: { background: directorColor(environment.background), ambientIntensity: directorNumber(environment.ambientIntensity, 0, 4), keyLightIntensity: directorNumber(environment.keyLightIntensity, 0, 8), keyLightPosition: directorVector(environment.keyLightPosition), shadows: boolean(environment.shadows) },
    assetReferences,
    ...(value.exportPreset === undefined ? {} : { exportPreset: parseDirectorExportSpec(value.exportPreset) }),
    ...(pendingCameraPose ? { pendingCameraPose } : {}),
  }
}
export function parseDirectorExportSpec(input: unknown): DirectorExportSpec {
  const value = directorRecord(input, ['resolution', 'aspect', 'fps'])
  if (!['720p', '1080p'].includes(String(value.resolution)) || !['16:9', '9:16', '1:1'].includes(String(value.aspect)) || value.fps !== 24 && value.fps !== 30) throw new DirectorInputError('director_export_spec_invalid', 'Choose a supported resolution, aspect ratio and frame rate.')
  return { resolution: value.resolution as DirectorExportSpec['resolution'], aspect: value.aspect as DirectorExportSpec['aspect'], fps: value.fps }
}
export function parseDirectorExportRequest(input: unknown): DirectorExportRequest {
  const value = directorRecord(input, ['operationId', 'sceneId', 'expectedRevision', 'shotId', 'spec', 'kind', 'imageFrame', 'trajectory'])
  if (value.kind !== 'video' && value.kind !== 'image') throw new DirectorInputError('director_export_spec_invalid', 'Choose a video or still-image export.')
  if (value.kind === 'video' && value.imageFrame !== undefined) throw new DirectorInputError('director_export_spec_invalid', 'Video export cannot specify a still-image frame.')
  if (value.trajectory !== undefined && value.kind !== 'image') throw new DirectorInputError('director_export_spec_invalid', 'A trajectory is a still-image export.')
  return { ...(value.trajectory === undefined ? {} : { trajectory: parseDirectorTrajectory(value.trajectory) }), operationId: directorOperationId(value.operationId), sceneId: directorIdentity(value.sceneId), expectedRevision: directorRevision(value.expectedRevision), shotId: directorIdentity(value.shotId), spec: parseDirectorExportSpec(value.spec), kind: value.kind, ...(value.imageFrame === undefined ? {} : { imageFrame: directorNumber(value.imageFrame, 0, 1800, true) }) }
}
export function parseDirectorSceneQuery(input: unknown): DirectorSceneQuery {
  const value = directorRecord(input, ['search', 'trash', 'cursor', 'limit'])
  if (value.search !== undefined && (typeof value.search !== 'string' || value.search.length > 500) || value.cursor !== undefined && (typeof value.cursor !== 'string' || value.cursor.length > 2048)) throw new DirectorInputError('director_query_invalid', 'The scene search or page cursor is invalid.')
  return { ...(value.search === undefined ? {} : { search: value.search as string }), ...(value.trash === undefined ? {} : { trash: boolean(value.trash) }), ...(value.cursor === undefined ? {} : { cursor: value.cursor as string }), limit: value.limit === undefined ? 40 : directorNumber(value.limit, 1, 100, true) }
}

export function parseDirectorTrajectory(input: unknown): import('./director').DirectorTrajectoryView {
  const value = directorRecord(input, ['kind', 'position', 'target'])
  if (value.kind === 'top' || value.kind === 'side') {
    if (value.position !== undefined || value.target !== undefined) throw new DirectorInputError('director_export_spec_invalid', 'Preset trajectory views do not accept camera coordinates.')
    return { kind: value.kind }
  }
  if (value.kind !== 'editor') throw new DirectorInputError('director_export_spec_invalid', 'Choose a trajectory view.')
  const position = directorVector(value.position), target = directorVector(value.target)
  if (Math.hypot(...position.map((axis, index) => axis - target[index]!)) < 0.001) throw new DirectorInputError('director_camera_degenerate', 'The trajectory view has no direction.')
  return { kind: 'editor', position, target }
}
export function parseDirectorScenePreview(input: unknown): import('./director').DirectorScenePreview {
  const value = directorRecord(input, ['frame', 'dataUrl'])
  if (typeof value.dataUrl !== 'string' || value.dataUrl.length > 350_000 || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/u.test(value.dataUrl)) throw new DirectorInputError('director_preview_invalid', 'The scene preview must be a bounded PNG.')
  return { frame: directorNumber(value.frame, 0, 1799, true), dataUrl: value.dataUrl }
}
