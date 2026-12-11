import { describe, expect, it } from 'vitest'
import { createDirectorSceneContent } from './directorDefaults'
import { directorCurrentPose, stageDirectorCameraPose, recordDirectorCameraPose, discardDirectorCameraPose, requireDirectorRecordedPose } from './directorInteraction'
import { parseDirectorSceneContent } from './directorValidation'
import { evaluateDirectorCamera, applyDirectorMotionPreset } from './directorMath'
import { sampleDirectorTrajectory, directorKeyframeName } from './directorTrajectory'
import { freezeDirectorRender } from '../../main/workbench/director/DirectorSnapshots'
const fixture = () => { let sequence = 0; return createDirectorSceneContent('Scene', () => 'id-' + ++sequence) }
describe('direct camera recording and actual trajectory', () => {
  it('preserves an unrecorded pose across save/reload and blocks playback/export until resolved', () => {
    const scene = fixture(), edited = stageDirectorCameraPose(scene, 60, { position: [3, 3, 5] })
    expect(edited.cameras[0]!.keyframes).toEqual(scene.cameras[0]!.keyframes)
    const loaded = parseDirectorSceneContent(JSON.parse(JSON.stringify(edited)))
    expect(directorCurrentPose(loaded, 60).position).toEqual([3, 3, 5])
    expect(() => requireDirectorRecordedPose(loaded)).toThrowError(/Record or discard/)
    expect(() => freezeDirectorRender({ id: 'scene', revision: 1, content: loaded, createdAt: '', updatedAt: '' }, { operationId: 'export', sceneId: 'scene', expectedRevision: 1, shotId: scene.activeShotId, kind: 'video', spec: { resolution: '720p', aspect: '16:9', fps: 24 } })).toThrowError(/Record or discard/)
    const recorded = recordDirectorCameraPose(loaded, 60)
    expect(recorded.pendingCameraPose).toBeUndefined()
    expect(recorded.cameras[0]!.keyframes.find((key) => key.frame === 60)?.position).toEqual([3, 3, 5])
    expect(discardDirectorCameraPose(loaded)).toEqual(scene)
  })
  it('updates an existing key rather than adding a duplicate', () => {
    const scene = fixture(), edited = stageDirectorCameraPose(scene, 0, { position: [2, 3, 6] })
    expect(edited.pendingCameraPose).toBeUndefined()
    expect(edited.cameras[0]!.keyframes).toHaveLength(2)
    expect(edited.cameras[0]!.keyframes[0]!.position).toEqual([2, 3, 6])
  })
  it('samples smoothed and followed poses from the same evaluator as movie output', () => {
    const scene = fixture(), moved = applyDirectorMotionPreset(scene, scene.cameras[0]!.id, 'orbit')
    const object = { ...moved.objects[2]!, positionKeys: [{ frame: 0, position: [0, 0, 0] as const }, { frame: 119, position: [4, 0, 0] as const }] }
    const followed = { ...moved, objects: moved.objects.map((item) => item.id === object.id ? object : item), cameras: [{ ...moved.cameras[0]!, targetObjectId: object.id, targetOffset: [0, 1, 0] as const }] }
    const samples = sampleDirectorTrajectory(followed, followed.activeShotId)
    expect(samples).toHaveLength(120)
    for (let frame = 0; frame < 120; frame++) expect(samples[frame]).toEqual(evaluateDirectorCamera(followed.cameras[0]!, frame, followed))
    expect(samples[20]!.target).not.toEqual(samples[80]!.target)
    expect(directorKeyframeName(120, 24)).toBe('keyframe-00120-5_000s.png')
  })
  it('freezes trajectory orientation without changing scene provenance', () => {
    const content = fixture(), scene = { id: 'scene', revision: 4, content, createdAt: '', updatedAt: '' }
    const request = { operationId: 'trajectory', sceneId: scene.id, expectedRevision: 4, shotId: content.activeShotId, kind: 'image' as const, spec: { resolution: '720p' as const, aspect: '16:9' as const, fps: 24 as const }, trajectory: { kind: 'top' as const } }
    expect(freezeDirectorRender(scene, request).trajectory).toEqual({ kind: 'top' })
    expect(freezeDirectorRender(scene, request).scene).toEqual(content)
  })
})
