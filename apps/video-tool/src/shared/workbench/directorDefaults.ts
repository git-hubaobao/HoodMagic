import { DIRECTOR_STAGE, DEFAULT_ACTOR } from './director'
import type { DirectorObject, DirectorObjectKind, DirectorSceneContent, DirectorVector3 } from './director'
import { directorLookAt } from './directorMath'
import { parseDirectorSceneContent } from './directorValidation'

export const DIRECTOR_OBJECT_NAMES: Readonly<Record<DirectorObjectKind, readonly [string, string]>> = {
  floor: ['地面', 'Floor'], wall: ['墙体', 'Wall'], door: ['门框', 'Door'], window: ['窗框', 'Window'], box: ['方体', 'Box'], sphere: ['球体', 'Sphere'], cylinder: ['圆柱', 'Cylinder'], person: ['角色', 'Person'], chair: ['椅子', 'Chair'], table: ['桌子', 'Table'], image_plane: ['图片背景', 'Image plane'],
}
export function createDirectorObject(kind: DirectorObjectKind, id: string, language: 'zh' | 'en' = 'zh'): DirectorObject {
  const scales: Partial<Record<DirectorObjectKind, DirectorVector3>> = { floor: [8, 1, 8], wall: [5, 2.8, 1], image_plane: [3.5, 2, 1] }
  const heights: Partial<Record<DirectorObjectKind, number>> = { wall: 1.4, box: 0.5, sphere: 0.5, cylinder: 0.5, image_plane: 1.5 }
  return { id, name: DIRECTOR_OBJECT_NAMES[kind][language === 'zh' ? 0 : 1], kind, position: [0, heights[kind] ?? 0, 0], quaternion: [0, 0, 0, 1], scale: scales[kind] ?? [1, 1, 1], color: kind === 'person' ? '#cd8159' : kind === 'floor' ? '#b4bdc5' : kind === 'wall' ? '#d1d6d9' : '#72868b', visible: true, locked: false }
}
/** A usable five-second starting scene, not a pre-rendered image or screen capture. */
export function createDirectorSceneContent(title: string, nextId: () => string): DirectorSceneContent {
  const cameraId = nextId(), shotId = nextId()
  const position: DirectorVector3 = [6, 3.2, 6], target: DirectorVector3 = [0, 0.9, 0]
  const first = { frame: 0, position, target, quaternion: directorLookAt(position, target), focalLengthMm: 35 }
  return parseDirectorSceneContent({
    stage: DIRECTOR_STAGE, version: 1, title, unit: 'meter', upAxis: 'Y',
    objects: [
      { ...createDirectorObject('floor', nextId()), locked: true },
      { ...createDirectorObject('wall', nextId()), position: [0, 1.4, -4] },
      { ...createDirectorObject('person', nextId()), actor: DEFAULT_ACTOR },
    ],
    cameras: [{ id: cameraId, name: 'Camera 01', sensorWidthMm: 36, orientation: 'target', interpolation: 'smooth', keyframes: [first, { ...first, frame: 119 }] }],
    shots: [{ id: shotId, name: 'Shot 01', cameraId, firstFrame: 0, lastFrame: 119 }], activeShotId: shotId,
    timeline: { fps: 24, frameCount: 120 },
    environment: { background: '#e2e7ea', ambientIntensity: 1.4, keyLightIntensity: 2.4, keyLightPosition: [5, 8, 4], shadows: true },
    assetReferences: [],
  })
}

/** Keeps authored times when changing timeline FPS; frame indices remain integers. */
export function resizeDirectorTimeline(scene: DirectorSceneContent, fps: 24 | 30, durationSeconds: number): DirectorSceneContent {
  if (scene.pendingCameraPose) throw Object.assign(new Error('Record or discard the pending camera pose first.'), { code: 'director_pose_pending' })
  const frameCount = Math.round(durationSeconds * fps)
  const last = frameCount - 1
  const mapFrame = (frame: number) => Math.max(0, Math.min(last, Math.round(frame * fps / scene.timeline.fps)))
  return parseDirectorSceneContent({ ...scene, timeline: { fps, frameCount },
    objects: scene.objects.map((object) => {
      if (!object.positionKeys) return object
      const keys = new Map<number, typeof object.positionKeys[number]>()
      for (const key of object.positionKeys) { const frame = mapFrame(key.frame); keys.set(frame, { ...key, frame }) }
      return { ...object, positionKeys: [...keys.values()].sort((a, b) => a.frame - b.frame) }
    }),
    cameras: scene.cameras.map((camera) => {
      const keys = new Map<number, typeof camera.keyframes[number]>()
      for (const key of camera.keyframes) { const frame = mapFrame(key.frame); keys.set(frame, { ...key, frame }) }
      return { ...camera, keyframes: [...keys.values()].sort((a, b) => a.frame - b.frame) }
    }),
    shots: scene.shots.map((shot) => ({ ...shot, firstFrame: mapFrame(shot.firstFrame), lastFrame: Math.max(mapFrame(shot.firstFrame), shot.lastFrame === scene.timeline.frameCount - 1 ? last : mapFrame(shot.lastFrame)) })),
  })
}
