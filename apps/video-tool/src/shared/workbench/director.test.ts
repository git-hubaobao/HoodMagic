import { describe, expect, it } from 'vitest'
import type { DirectorCamera, DirectorRenderSnapshot, DirectorSceneContent } from './director'
import { createDirectorObject, createDirectorSceneContent, resizeDirectorTimeline } from './directorDefaults'
import { applyDirectorMotionPreset, directorDistance, directorExportDimensions, directorExportFrameCount, directorLens, directorLookAt, directorRotateVector, directorSlerp, evaluateDirectorCamera, evaluateDirectorExportFrame } from './directorMath'
import { directorQuaternion, parseDirectorAssetReference, parseDirectorExportRequest, parseDirectorSceneContent, parseDirectorSceneQuery } from './directorValidation'

export function directorTestScene(): DirectorSceneContent { let id = 0; return createDirectorSceneContent('前景与运镜', () => `fixture-${++id}`) }
function camera(): DirectorCamera { return { id: 'camera', name: 'Camera', sensorWidthMm: 36, orientation: 'quaternion', keyframes: [
  { frame: 0, position: [0, 1, 8], target: [0, 1, 0], quaternion: [0, 0, 0, 1], focalLengthMm: 24 },
  { frame: 60, position: [6, 3, 8], target: [0, 1, 0], quaternion: [0, Math.SQRT1_2, 0, Math.SQRT1_2], focalLengthMm: 48 },
  { frame: 119, position: [6, 5, 2], target: [0, 1, 0], quaternion: [0, 1, 0, 0], focalLengthMm: 72 },
] } }

describe('strict independent director scene documents', () => {
  it('round-trips the default five-second scene without changing quaternion values or authored IDs', () => {
    const scene = directorTestScene(), raw = JSON.stringify(scene)
    expect(JSON.stringify(parseDirectorSceneContent(JSON.parse(raw)))).toBe(raw)
    expect(scene.timeline).toEqual({ fps: 24, frameCount: 120 })
    expect(scene.objects.map((object) => object.kind)).toEqual(['floor', 'wall', 'person'])
    expect(scene.cameras[0]!.keyframes.at(-1)!.frame).toBe(119)
  })
  it.each(['script', 'url', 'filePath', 'onFrame', 'credentials'])('rejects an unsupported scene field: %s', (field) => {
    expect(() => parseDirectorSceneContent({ ...directorTestScene(), [field]: 'not allowed' })).toThrow('unsupported fields')
  })
  it.each([NaN, Infinity, -Infinity, -1, 0, 1801, 1.5])('rejects an invalid timeline frame count: %s', (frameCount) => {
    expect(() => parseDirectorSceneContent({ ...directorTestScene(), timeline: { fps: 30, frameCount } })).toThrow()
  })
  it('rejects missing camera references, duplicate object IDs and unknown object kinds', () => {
    const scene = directorTestScene()
    expect(() => parseDirectorSceneContent({ ...scene, shots: [{ ...scene.shots[0], cameraId: 'unknown' }] })).toThrow('missing')
    expect(() => parseDirectorSceneContent({ ...scene, objects: [...scene.objects, scene.objects[0]] })).toThrow('duplicated')
    expect(() => parseDirectorSceneContent({ ...scene, objects: [{ ...scene.objects[0], kind: 'executable-model' }] })).toThrow('unsupported')
  })
  it('rejects target collisions between keyframes instead of producing an undefined camera rotation', () => {
    const scene = directorTestScene(), first = scene.cameras[0]!.keyframes[0]!
    const badCamera = { ...scene.cameras[0], keyframes: [{ ...first, frame: 0, position: [-1, 0, 0], target: [0, 0, 0] }, { ...first, frame: 119, position: [1, 0, 0], target: [0, 0, 0] }] }
    expect(() => parseDirectorSceneContent({ ...scene, cameras: [badCamera] })).toThrow('pass through its target')
  })
  it('requires an immutable managed original for a textured plane and matches its MIME identity', () => {
    const scene = directorTestScene(), id = 'a'.repeat(64)
    expect(() => parseDirectorSceneContent({ ...scene, objects: [createDirectorObject('image_plane', 'plane')] })).toThrow('texture original')
    const texture = { id: 'texture', contentId: `${id}.png`, sha256: id, mimeType: 'image/png', sizeBytes: 42, name: 'Picture' }
    expect(() => parseDirectorSceneContent({ ...scene, assetReferences: [texture], objects: [{ ...createDirectorObject('image_plane', 'plane'), textureAssetId: 'texture' }] })).not.toThrow()
    expect(() => parseDirectorAssetReference({ ...texture, mimeType: 'image/jpeg' })).toThrow('does not match')
    expect(() => parseDirectorAssetReference({ ...texture, contentId: '../../secret.png' })).toThrow()
  })
  it('rejects non-normalized and non-finite quaternion values, not silently correcting corrupted input', () => {
    expect(() => directorQuaternion([0, 0, 0, 0])).toThrow()
    expect(() => directorQuaternion([0, 0, 0, 2])).toThrow()
    expect(() => directorQuaternion([NaN, 0, 0, 1])).toThrow()
    const q = [0, 0.12345, 0, Math.sqrt(1 - 0.12345 ** 2)]
    expect(directorQuaternion(q)).toEqual(q)
  })
  it('bounds queries and export choices and rejects arbitrary sizes or still frames on video jobs', () => {
    expect(parseDirectorSceneQuery({})).toEqual({ limit: 40 })
    expect(() => parseDirectorSceneQuery({ limit: 1000 })).toThrow()
    const request = { operationId: 'export-A', sceneId: 'scene', expectedRevision: 1, shotId: 'shot', spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'video' }
    expect(parseDirectorExportRequest(request)).toEqual(request)
    expect(() => parseDirectorExportRequest({ ...request, imageFrame: 0 })).toThrow()
    expect(() => parseDirectorExportRequest({ ...request, spec: { ...request.spec, width: 99999 } })).toThrow()
  })
})

describe('deterministic frame evaluation, lens and quaternion conventions', () => {
  it('uses exact first, middle and last frames independently of seek order or a preview clock', () => {
    const track = camera()
    const middle = evaluateDirectorCamera(track, 30)
    expect(middle.position).toEqual([3, 2, 8]); expect(middle.focalLengthMm).toBe(36)
    expect(middle.quaternion[1]).toBeCloseTo(Math.sin(Math.PI / 8), 12)
    for (const frame of [119, 0, 60, 30, 10, 30, 119, 0]) evaluateDirectorCamera(track, frame)
    expect(evaluateDirectorCamera(track, 30)).toEqual(middle)
    expect(evaluateDirectorCamera(track, 0)).toEqual(track.keyframes[0])
    expect(evaluateDirectorCamera(track, 119)).toEqual(track.keyframes[2])
    expect(evaluateDirectorCamera(track, 1799).position).toEqual(track.keyframes[2]!.position)
  })
  it('takes the shortest rotation path even when the equivalent end quaternion has the opposite sign', () => {
    expect(directorSlerp([0, 0, 0, 1], [0, 0, 0, -1], 0.5)).toEqual([0, 0, 0, 1])
    const angle = 170 * Math.PI / 180, other = -170 * Math.PI / 180
    const q = directorSlerp([0, Math.sin(angle / 2), 0, Math.cos(angle / 2)], [0, Math.sin(other / 2), 0, Math.cos(other / 2)], 0.5)
    expect(Math.abs(q[1])).toBeCloseTo(1); expect(q[3]).toBeCloseTo(0)
  })
  it('applies smoothstep to position, focal length and rotation using the same normalized segment time', () => {
    const track = { ...camera(), interpolation: 'smooth' as const }, pose = evaluateDirectorCamera(track, 15)
    expect(pose.position).toEqual([0.9375, 1.3125, 8]); expect(pose.focalLengthMm).toBe(27.75)
    expect(pose.quaternion[1]).toBeCloseTo(Math.sin(Math.PI / 4 * 0.15625))
  })
  it.each([[0, 1, 8], [8, 1, 0], [0, 10, 0], [0, -10, 0]] as const)('points local -Z toward the target at position %j without NaNs', (x, y, z) => {
    const position = [x, y, z] as const, target = [0, 0, 0] as const
    const q = directorLookAt(position, target), forward = directorRotateVector([0, 0, -1], q), length = Math.hypot(...position)
    expect(forward[0]).toBeCloseTo(-x / length); expect(forward[1]).toBeCloseTo(-y / length); expect(forward[2]).toBeCloseTo(-z / length)
  })
  it('derives vertical FoV from the physical horizontal sensor rather than changing focal length with aspect', () => {
    expect(directorLens(18, 36, 1)).toEqual({ horizontalFovDegrees: 90, verticalFovDegrees: 90 })
    const portrait = directorLens(35, 36, 9 / 16), landscape = directorLens(35, 36, 16 / 9)
    expect(portrait.horizontalFovDegrees).toBe(landscape.horizontalFovDegrees)
    expect(portrait.verticalFovDegrees).toBeGreaterThan(landscape.verticalFovDegrees)
  })
  it.each(['16:9', '9:16', '1:1'] as const)('keeps output dimensions even for %s at each export resolution', (aspect) => {
    for (const resolution of ['720p', '1080p'] as const) { const size = directorExportDimensions({ resolution, aspect, fps: 24 }); expect(size.width % 2).toBe(0); expect(size.height % 2).toBe(0) }
  })
  it('exports exactly N frames, with no extra end frame, including a different output FPS', () => {
    const scene = directorTestScene(), track = camera(), cameraId = scene.cameras[0]!.id
    const frozen: DirectorRenderSnapshot = { version: 1, sceneId: 'scene', sceneRevision: 1, scene: { ...scene, cameras: [{ ...track, id: cameraId }] }, sceneHash: 'a'.repeat(64), shotId: scene.activeShotId, cameraId, firstFrame: 0, lastFrame: 119, spec: { fps: 24, resolution: '720p', aspect: '16:9' }, width: 1280, height: 720, frameCount: 120, kind: 'video' }
    expect(directorExportFrameCount(scene, 0, 119, 24)).toBe(120)
    expect(directorExportFrameCount(scene, 0, 119, 30)).toBe(150)
    expect(evaluateDirectorExportFrame(frozen, 119).frame).toBe(119)
    expect(() => evaluateDirectorExportFrame(frozen, 120)).toThrow()
    expect(evaluateDirectorExportFrame({ ...frozen, spec: { ...frozen.spec, fps: 30 }, frameCount: 150 }, 75).frame).toBe(60)
    expect(evaluateDirectorExportFrame({ ...frozen, kind: 'image', frameCount: 1, imageFrame: 42 }, 0).frame).toBe(42)
  })
  it.each(['fixed', 'push', 'track', 'rise', 'orbit'] as const)('creates editable and repeatable %s keyframes without changing the original camera', (preset) => {
    const scene = directorTestScene(), before = JSON.stringify(scene), result = applyDirectorMotionPreset(scene, scene.cameras[0]!.id, preset)
    expect(JSON.stringify(scene)).toBe(before)
    expect(() => parseDirectorSceneContent(result)).not.toThrow()
    const track = result.cameras[0]!, end = evaluateDirectorCamera(track, 119)
    expect(track.keyframes[0]!.frame).toBe(0); expect(track.keyframes.at(-1)!.frame).toBe(119)
    expect(evaluateDirectorCamera(track, 119)).toEqual(end)
    if (preset === 'push') expect(directorDistance(end.position, end.target)).toBeLessThan(directorDistance(track.keyframes[0]!.position, end.target))
    if (preset === 'fixed') expect(end.position).toEqual(track.keyframes[0]!.position)
  })
  it('rescales authored frame times and keeps all shots and keys inside a resized timeline', () => {
    const scene = directorTestScene(), resized = resizeDirectorTimeline(scene, 30, 5)
    expect(resized.timeline).toEqual({ fps: 30, frameCount: 150 }); expect(resized.shots[0]!.lastFrame).toBe(149)
    expect(resized.cameras[0]!.keyframes.at(-1)!.frame).toBe(149)
    const short = resizeDirectorTimeline(resized, 24, 1)
    expect(short.timeline.frameCount).toBe(24); expect(short.cameras[0]!.keyframes.at(-1)!.frame).toBe(23)
    expect(() => resizeDirectorTimeline(scene, 24, 61)).toThrow()
  })
})
