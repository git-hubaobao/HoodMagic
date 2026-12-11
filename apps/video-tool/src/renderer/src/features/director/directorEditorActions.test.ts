import { describe, expect, it } from 'vitest'
import { DIRECTOR_OBJECT_KINDS, type DirectorAssetReference } from '../../../../shared/workbench/director'
import { createDirectorSceneContent } from '../../../../shared/workbench/directorDefaults'
import { evaluateDirectorCamera } from '../../../../shared/workbench/directorMath'
import { parseDirectorSceneContent } from '../../../../shared/workbench/directorValidation'
import { addDirectorCamera, addDirectorObject, changeDirectorCamera, changeDirectorObject, deleteDirectorCamera, deleteDirectorKeyframe, deleteDirectorObject, directorActiveCamera, directorActiveShot, directorEulerDegrees, directorPreset, directorQuaternionFromDegrees, duplicateDirectorObject, moveDirectorKeyframe, snapDirectorObject, upsertDirectorKeyframe } from './directorEditorActions'
import { fitDirectorViewport } from './three/DirectorEditorViewport'

function scene() { let id = 0; return createDirectorSceneContent('Original scene', () => `original-${++id}`) }
const texture: DirectorAssetReference = { id: 'texture-A', name: 'Texture original', contentId: `${'a'.repeat(64)}.png`, sha256: 'a'.repeat(64), mimeType: 'image/png', sizeBytes: 100 }
describe('typed director frontend edits and preserved source identities', () => {
  it.each(DIRECTOR_OBJECT_KINDS)('creates a real editable %s without modifying existing objects or camera keys', (kind) => {
    const before = scene(), snapshot = JSON.stringify(before), next = addDirectorObject(before, kind, 'new-object', 'zh', kind === 'image_plane' ? texture : undefined)
    expect(next.objects).toHaveLength(before.objects.length + 1); expect(next.objects.at(-1)).toMatchObject({ id: 'new-object', kind })
    expect(next.cameras).toEqual(before.cameras); expect(JSON.stringify(before)).toBe(snapshot)
    expect(() => parseDirectorSceneContent(next)).not.toThrow()
  })
  it('rejects a texture-less image plane and invalid transforms without changing the input document', () => {
    const before = scene(), original = JSON.stringify(before), object = before.objects.find((object) => !object.locked)!
    expect(() => addDirectorObject(before, 'image_plane', 'plane', 'en')).toThrow()
    expect(() => changeDirectorObject(before, object.id, { scale: [-1, 1, 1] })).toThrow()
    expect(() => changeDirectorObject(before, object.id, { position: [Infinity, 0, 0] })).toThrow()
    expect(JSON.stringify(before)).toBe(original)
  })
  it('enforces object locks for transforms and deletion while allowing an explicit unlock and visibility change', () => {
    const before = scene(), floor = before.objects.find((object) => object.kind === 'floor')!
    expect(floor.locked).toBe(true)
    expect(() => changeDirectorObject(before, floor.id, { position: [1, 0, 0] })).toThrow('Unlock')
    expect(() => deleteDirectorObject(before, floor.id)).toThrow('Unlock')
    const hidden = changeDirectorObject(before, floor.id, { visible: false }), unlocked = changeDirectorObject(hidden, floor.id, { locked: false })
    expect(deleteDirectorObject(unlocked, floor.id).objects.some((object) => object.id === floor.id)).toBe(false)
    expect(before.objects[0]).toEqual(floor)
  })
  it('duplicates an object under a new identity, preserves its texture original, and snaps only the selected transform', () => {
    const before = addDirectorObject(scene(), 'image_plane', 'plane-A', 'en', texture), copy = duplicateDirectorObject(before, 'plane-A', 'plane-B')
    expect(copy.objects.find((object) => object.id === 'plane-B')).toMatchObject({ textureAssetId: texture.id, locked: false })
    expect(copy.assetReferences).toHaveLength(1)
    const moved = changeDirectorObject(copy, 'plane-B', { position: [0.13, 1.12, -0.14] }), snapped = snapDirectorObject(moved, 'plane-B')
    expect(snapped.objects.find((object) => object.id === 'plane-B')!.position).toEqual([0.25, 1, -0.25])
    expect(snapped.objects.find((object) => object.id === 'plane-A')).toEqual(before.objects.find((object) => object.id === 'plane-A'))
  })
  it('creates an editable key at the exact seek frame, refuses collisions, and never deletes the last key', () => {
    const before = scene(), camera = directorActiveCamera(before)
    const next = upsertDirectorKeyframe(before, camera.id, 40, { focalLengthMm: 50, position: [7, 4, 6] })
    expect(directorActiveCamera(next).keyframes.map((key) => key.frame)).toEqual([0, 40, 119])
    expect(evaluateDirectorCamera(directorActiveCamera(next), 40).focalLengthMm).toBe(50)
    const shifted = moveDirectorKeyframe(next, camera.id, 40, 44)
    expect(directorActiveCamera(shifted).keyframes.map((key) => key.frame)).toEqual([0, 44, 119])
    expect(() => moveDirectorKeyframe(shifted, camera.id, 44, 119)).toThrow('already')
    const two = deleteDirectorKeyframe(shifted, camera.id, 44), one = deleteDirectorKeyframe(two, camera.id, 119)
    expect(() => deleteDirectorKeyframe(one, camera.id, 0)).toThrow('at least')
    expect(() => upsertDirectorKeyframe(before, camera.id, 120)).toThrow()
    expect(() => upsertDirectorKeyframe(before, camera.id, 1.1)).toThrow()
  })
  it('changes target/quaternion orientation using the actual previous pose rather than a stale default quaternion', () => {
    const before = scene(), camera = directorActiveCamera(before), pose = evaluateDirectorCamera(camera, 0)
    const next = changeDirectorCamera(before, camera.id, { orientation: 'quaternion' })
    expect(directorActiveCamera(next).keyframes[0]!.quaternion).toEqual(pose.quaternion)
    const degrees = directorEulerDegrees(pose.quaternion), roundTrip = directorQuaternionFromDegrees(degrees)
    expect(Math.abs(roundTrip.reduce((sum, value, index) => sum + value * pose.quaternion[index]!, 0))).toBeCloseTo(1, 8)
  })
  it('allocates a second camera and shot without aliasing the first, selects it, and forbids deleting every output', () => {
    const before = scene(), next = addDirectorCamera(before, 'camera-B', 'shot-B')
    expect(directorActiveShot(next)).toMatchObject({ id: 'shot-B', cameraId: 'camera-B' })
    expect(directorActiveCamera(next).id).toBe('camera-B')
    const changed = upsertDirectorKeyframe(next, 'camera-B', 50, { focalLengthMm: 80 })
    expect(changed.cameras[0]).toEqual(before.cameras[0])
    const remaining = deleteDirectorCamera(changed, 'camera-B')
    expect(remaining.activeShotId).toBe(before.activeShotId)
    expect(() => deleteDirectorCamera(remaining, remaining.cameras[0]!.id)).toThrow('at least')
  })
  it('round-trips output intent without changing the serialized content of old scenes', () => {
    const before = scene(), serialized = JSON.stringify(before)
    expect(directorPreset(before)).toEqual({ resolution: '720p', aspect: '16:9', fps: 24 })
    expect(JSON.stringify(parseDirectorSceneContent(before))).toBe(serialized)
    const next = parseDirectorSceneContent({ ...before, exportPreset: { resolution: '1080p', aspect: '9:16', fps: 30 } })
    expect(directorPreset(next)).toEqual({ resolution: '1080p', aspect: '9:16', fps: 30 })
    expect(() => parseDirectorSceneContent({ ...before, exportPreset: { resolution: '4k', aspect: '16:9', fps: 24 } })).toThrow()
  })
  it.each([16 / 9, 9 / 16, 1])('fits a %s camera frame inside the viewport without cropping or changing aspect', (aspect) => {
    for (const [width, height] of [[900, 600], [320, 800], [1000, 300]]) {
      const rect = fitDirectorViewport(width!, height!, aspect)
      expect(rect.width / rect.height).toBeCloseTo(aspect, 10)
      expect(rect.x).toBeGreaterThanOrEqual(0); expect(rect.y).toBeGreaterThanOrEqual(0)
      expect(rect.x + rect.width).toBeLessThanOrEqual(width! + 1e-9); expect(rect.y + rect.height).toBeLessThanOrEqual(height! + 1e-9)
    }
  })
})
