import { requireDirectorRecordedPose } from '../../../shared/workbench/directorInteraction'
import type { DirectorExportRequest, DirectorRenderSnapshot, DirectorScene } from '../../../shared/workbench/director'
import { directorExportDimensions, directorExportFrameCount } from '../../../shared/workbench/directorMath'
import { DirectorInputError, directorIdentity, directorRecord, directorRevision, parseDirectorExportRequest, parseDirectorSceneContent } from '../../../shared/workbench/directorValidation'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'

/** Captured once before the job is admitted. Later scene edits cannot change any
 * camera, texture identity, frame range or export setting in this value. */
export function freezeDirectorRender(scene: DirectorScene, input: DirectorExportRequest): DirectorRenderSnapshot {
  const request = parseDirectorExportRequest(input)
  if (scene.id !== request.sceneId || scene.deletedAt || scene.revision !== request.expectedRevision) throw new DirectorInputError('director_revision_conflict', 'Save and confirm the current scene before exporting it.')
  const content = parseDirectorSceneContent(scene.content)
  if(content.desk) {
    const p=content.desk.project
    if(request.trajectory || p.panoramaAssetId || p.objects.some(o=>o.visible && o.assetRefId))
      throw new DirectorInputError('director_scene_version_unsupported','Managed desk rendering supports native geometry and characters only.')
    const timeline=p.timeline
    const cameraId=request.shotId==='timeline' ? (timeline?.cuts?.[0]?.cameraId??p.activeCameraId) : request.shotId
    if(!cameraId || !p.cameras.some(c=>c.id===cameraId))throw new DirectorInputError('director_reference_missing','Use timeline or a valid camera settings ID.')
    const fps=timeline?.fps??24,frames=Math.max(1,Math.round((timeline?.durationSec??10)*fps))
    const count=request.kind==='image'?1:Math.max(1,Math.round(frames*request.spec.fps/fps))
    if(count>1800)throw new DirectorInputError('director_frame_outside_shot','Render at most 1800 frames in one export.')
    const imageFrame=request.kind==='image'?request.imageFrame??0:undefined
    if(imageFrame!==undefined && imageFrame>=frames)throw new DirectorInputError('director_frame_outside_shot','Choose a frame inside the timeline.')
    return {version:1,sceneId:scene.id,sceneRevision:scene.revision,scene:content,sceneHash:workbenchFingerprint(content),
      shotId:request.shotId,cameraId,firstFrame:0,lastFrame:frames-1,spec:request.spec,...directorExportDimensions(request.spec),
      kind:request.kind,frameCount:count,...(imageFrame===undefined?{}:{imageFrame})}
  }
  requireDirectorRecordedPose(content)
  const shot = content.shots.find((shot) => shot.id === request.shotId)
  if (!shot) throw new DirectorInputError('director_reference_missing', 'The selected shot no longer exists.')
  const imageFrame = request.kind === 'image' ? request.imageFrame ?? shot.firstFrame : undefined
  if (imageFrame !== undefined && (imageFrame < shot.firstFrame || imageFrame > shot.lastFrame)) throw new DirectorInputError('director_frame_outside_shot', 'Choose a still frame inside the selected shot.')
  return {
    version: 1, sceneId: scene.id, sceneRevision: scene.revision, scene: content, sceneHash: workbenchFingerprint(content),
    shotId: shot.id, cameraId: shot.cameraId, firstFrame: shot.firstFrame, lastFrame: shot.lastFrame,
    spec: request.spec, ...directorExportDimensions(request.spec), kind: request.kind,
    frameCount: request.kind === 'image' ? 1 : directorExportFrameCount(content, shot.firstFrame, shot.lastFrame, request.spec.fps),
    ...(imageFrame === undefined ? {} : { imageFrame }),
    ...(request.trajectory ? { trajectory: request.trajectory } : {}),
  }
}

/** Validate a persisted/exported snapshot against the same authoring invariants.
 * A hash mismatch is corruption, not a reason to silently rewrite old provenance. */
export function parseDirectorRenderSnapshot(input: unknown): DirectorRenderSnapshot {
  const value = directorRecord(input, ['version', 'sceneId', 'sceneRevision', 'scene', 'sceneHash', 'shotId', 'cameraId', 'firstFrame', 'lastFrame', 'spec', 'width', 'height', 'frameCount', 'imageFrame', 'kind', 'trajectory'])
  if (value.version !== 1) throw new DirectorInputError('director_scene_version_unsupported', 'The render snapshot version is unsupported.')
  const scene: DirectorScene = { id: directorIdentity(value.sceneId), revision: directorRevision(value.sceneRevision), content: parseDirectorSceneContent(value.scene), createdAt: '1970-01-01T00:00:00.000Z', updatedAt: '1970-01-01T00:00:00.000Z' }
  const request = parseDirectorExportRequest({ operationId: 'validate-snapshot', sceneId: scene.id, expectedRevision: scene.revision, shotId: value.shotId, spec: value.spec, kind: value.kind, ...(value.trajectory === undefined ? {} : { trajectory: value.trajectory }), ...(value.imageFrame === undefined ? {} : { imageFrame: value.imageFrame }) })
  const expected = freezeDirectorRender(scene, request)
  for (const field of ['sceneHash', 'cameraId', 'firstFrame', 'lastFrame', 'width', 'height', 'frameCount'] as const) if (value[field] !== expected[field]) throw new DirectorInputError('director_snapshot_invalid', 'The frozen render snapshot failed its identity or frame-range check.')
  return expected
}
