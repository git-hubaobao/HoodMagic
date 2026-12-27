import { describe, expect, it } from 'vitest'
import { createDirectorSceneContent, resizeDirectorTimeline } from './directorDefaults'
import { parseDirectorSceneContent } from './directorValidation'
import { directorCompositionRect, directorExportSourceFrame, directorRotateVector, evaluateDirectorCamera, evaluateDirectorExportFrame, evaluateDirectorObjectPosition } from './directorMath'
import { freezeDirectorRender, parseDirectorRenderSnapshot } from '../../main/workbench/director/DirectorSnapshots'
import { copyDirectorSceneIdentities } from '../../main/workbench/director/DirectorSceneService'
import { bindDirectorTarget, changeDirectorCamera, changeDirectorObject, deleteDirectorObject, deleteDirectorPositionKey, duplicateDirectorObject, setDirectorPositionKey, upsertDirectorKeyframe } from '../../renderer/src/features/director/directorEditorActions'

function motionScene() {
  let id = 0
  let scene = createDirectorSceneContent('Motion', () => `id-${++id}`)
  // This compatibility fixture is an explicitly linear saved scene. New scenes default to smooth.
  scene = { ...scene, cameras: scene.cameras.map((camera) => ({ ...camera, interpolation: 'linear' as const })) }
  const objectId = scene.objects[2]!.id, cameraId = scene.cameras[0]!.id
  scene = setDirectorPositionKey(scene, objectId, 0, [0, 0, 0])
  scene = setDirectorPositionKey(scene, objectId, 119, [4, 0, 0])
  scene = bindDirectorTarget(scene, cameraId, objectId, 0, [0, 0.9, 0])
  scene = upsertDirectorKeyframe(scene, cameraId, 0, { aspectRatio: 16 / 9 })
  scene = upsertDirectorKeyframe(scene, cameraId, 119, { aspectRatio: 9 / 16 })
  return { scene, objectId, cameraId }
}

describe('M4 motion authoring compatibility', () => {
  it('preserves optional object tracks, bound target and composition aspect through JSON', () => {
    let id = 0
    const scene = createDirectorSceneContent('Motion', () => `id-${++id}`)
    const authored = { ...scene,
      objects: scene.objects.map((object, index) => index === 2 ? { ...object, positionKeys: [{ frame: 0, position: [0, 0, 0] }, { frame: 119, position: [4, 0, 0] }] } : object),
      cameras: scene.cameras.map((camera) => ({ ...camera, targetObjectId: scene.objects[2]!.id, targetOffset: [0, 0.9, 0], keyframes: camera.keyframes.map((key, index) => ({ ...key, aspectRatio: index ? 1 : 16 / 9 })) })),
    }
    expect(parseDirectorSceneContent(JSON.parse(JSON.stringify(authored)))).toEqual(authored)
  })
  it('does not add optional fields or change old saved scene hashes', () => {
    let id = 0
    const fresh = createDirectorSceneContent('Legacy', () => `old-${++id}`)
    const scene = { ...fresh, cameras: fresh.cameras.map(({ interpolation: _interpolation, ...camera }) => camera) }
    expect(JSON.stringify(parseDirectorSceneContent(scene))).toBe(JSON.stringify(scene))
    expect(evaluateDirectorCamera(scene.cameras[0]!, 60, scene).aspectRatio).toBeUndefined()
  })
  it('evaluates moving targets and composition repeatedly at first, middle and last fractional source frames', () => {
    const { scene } = motionScene(), camera = scene.cameras[0]!, object = scene.objects[2]!
    const before = JSON.stringify(scene)
    for (const frame of [119, 0, 59.5, 10.25, 59.5, 0, 119]) {
      const pose = evaluateDirectorCamera(camera, frame, scene), x = 4 * frame / 119
      expect(evaluateDirectorObjectPosition(object, frame)).toEqual([x, 0, 0])
      expect(pose.target).toEqual([x, 0.9, 0])
      expect(pose.aspectRatio).toBeCloseTo(16 / 9 + (9 / 16 - 16 / 9) * frame / 119)
      const forward = directorRotateVector([0, 0, -1], pose.quaternion), delta = pose.target.map((v, i) => v - pose.position[i]!), length = Math.hypot(...delta)
      forward.forEach((v, i) => expect(v).toBeCloseTo(delta[i]! / length))
    }
    expect(JSON.stringify(scene)).toBe(before)
  })
  it('uses the same fractional source time for preview, 30 fps export and object position', () => {
    const { scene } = motionScene(), snapshot = freezeDirectorRender({ id: 'scene', revision: 1, content: scene, createdAt: '', updatedAt: '' }, { operationId: 'export', sceneId: 'scene', expectedRevision: 1, shotId: scene.activeShotId, kind: 'video', spec: { resolution: '720p', aspect: '16:9', fps: 30 } })
    expect(snapshot).toMatchObject({ width: 1280, height: 720, frameCount: 150 })
    expect(parseDirectorRenderSnapshot(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot)
    for (const index of [0, 75, 149, 1, 75]) {
      const frame = directorExportSourceFrame(snapshot, index)
      expect(evaluateDirectorExportFrame(snapshot, index)).toEqual(evaluateDirectorCamera(scene.cameras[0]!, frame, scene, 16 / 9))
    }
  })
  it('fits portrait and square compositions within a fixed landscape raster without stretching', () => {
    expect(directorCompositionRect(1280, 720, 1)).toEqual({ x: 280, y: 0, width: 720, height: 720 })
    const portrait = directorCompositionRect(1280, 720, 9 / 16)
    expect(portrait.width).toBe(405); expect(portrait.x).toBe(437.5); expect(portrait.height).toBe(720)
    expect(directorCompositionRect(720, 1280, 16 / 9)).toEqual({ x: 0, y: 437.5, width: 720, height: 405 })
  })
  it('remaps a copied scene target and keeps its positions/aspects without dangling identities', () => {
    const { scene, objectId } = motionScene(), copy = copyDirectorSceneIdentities(scene, 'fresh-profile')
    expect(copy.cameras[0]!.targetObjectId).not.toBe(objectId)
    expect(copy.cameras[0]!.targetObjectId).toBe(copy.objects[2]!.id)
    expect(parseDirectorSceneContent(copy)).toEqual(copy)
    expect(evaluateDirectorCamera(copy.cameras[0]!, 60, copy)).toEqual(evaluateDirectorCamera(scene.cameras[0]!, 60, scene))
  })
  it('rejects deleting a bound target and allows explicit unbind then deletion', () => {
    const { scene, objectId, cameraId } = motionScene()
    expect(() => deleteDirectorObject(scene, objectId)).toThrow('Unbind')
    const unbound = bindDirectorTarget(scene, cameraId, undefined, 59.5)
    expect(unbound.cameras[0]!.targetObjectId).toBeUndefined()
    const deleted = deleteDirectorObject(unbound, objectId)
    expect(evaluateDirectorCamera(deleted.cameras[0]!, 60, deleted).target).toEqual([2, 0.9, 0])
    expect(changeDirectorCamera(scene, cameraId, { orientation: 'quaternion' }).cameras[0]!.targetObjectId).toBeUndefined()
  })
  it('duplicates the whole object trajectory with a spatial offset but does not retarget existing cameras', () => {
    const { scene, objectId } = motionScene(), copy = duplicateDirectorObject(scene, objectId, 'duplicate')
    for (const frame of [0, 59.5, 119]) {
      const original = evaluateDirectorObjectPosition(scene.objects.find(o => o.id === objectId)!, frame)
      const moved = evaluateDirectorObjectPosition(copy.objects.at(-1)!, frame)
      expect(moved[0] - original[0]).toBeCloseTo(0.35)
      expect(moved[1]).toBe(original[1])
      expect(moved[2] - original[2]).toBeCloseTo(-1.15)
    }
    expect(copy.cameras[0]!.targetObjectId).toBe(objectId)
  })
  it('edits animated positions at the current frame and freezes the final key when the track is removed', () => {
    const { scene, objectId } = motionScene()
    const edited = changeDirectorObject(scene, objectId, { position: [8, 2, 1] }, 60)
    expect(evaluateDirectorObjectPosition(edited.objects[2]!, 60)).toEqual([8, 2, 1])
    expect(evaluateDirectorObjectPosition(edited.objects[2]!, 0)).toEqual([0, 0, 0])
    let removed = deleteDirectorPositionKey(edited, objectId, 0)
    removed = deleteDirectorPositionKey(removed, objectId, 119)
    removed = deleteDirectorPositionKey(removed, objectId, 60)
    expect(removed.objects[2]!.positionKeys).toBeUndefined()
    expect(removed.objects[2]!.position).toEqual([8, 2, 1])
  })
  it('retimes and bounds object position keys alongside camera composition keys', () => {
    const { scene } = motionScene(), resized = resizeDirectorTimeline(scene, 30, 2)
    expect(resized.objects[2]!.positionKeys!.map((key) => key.frame)).toEqual([0, 59])
    expect(resized.cameras[0]!.keyframes.map((key) => key.frame)).toEqual([0, 59])
    expect(resized.cameras[0]!.keyframes[1]!.aspectRatio).toBe(9 / 16)
  })
  it('rejects missing bound targets, unsupported properties, duplicate/out-of-range object keys and invalid aspects', () => {
    const { scene } = motionScene(), camera = scene.cameras[0]!, object = scene.objects[2]!
    for (const bad of [
      { ...scene, cameras: [{ ...camera, targetObjectId: 'missing' }] },
      { ...scene, cameras: [{ ...camera, orientation: 'quaternion' }] },
      { ...scene, cameras: [{ ...camera, keyframes: [{ ...camera.keyframes[0], aspectRatio: 0 }] }] },
      { ...scene, objects: [...scene.objects.slice(0, 2), { ...object, positionKeys: [{ frame: 120, position: [0, 0, 0] }] }] },
      { ...scene, objects: [...scene.objects.slice(0, 2), { ...object, positionKeys: [object.positionKeys![0], object.positionKeys![0]] }] },
      { ...scene, objects: [...scene.objects.slice(0, 2), { ...object, positionKeys: [{ frame: 0, position: [0, 0, 0], script: 'no' }] }] },
    ]) expect(() => parseDirectorSceneContent(bad)).toThrow()
  })
})
