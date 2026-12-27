import type { DirectorSceneContent, DirectorVector3 } from './director'
import { bindDirectorTarget, changeDirectorObject, directorActiveCamera, directorActiveShot } from './directorEdits'
import { directorAdd, directorDistance, directorLerpVector, evaluateDirectorObjectPosition } from './directorMath'
import { requireDirectorRecordedPose } from './directorInteraction'
import { DirectorInputError, parseDirectorSceneContent } from './directorValidation'
import { presetWaypoints } from './directorStage/motion'

export type StagePath = 'arc' | 'line' | 'circle' | 'rectangle' | readonly DirectorVector3[]
export function stagePath(scene: DirectorSceneContent, id: string, path: StagePath, length = 3) {
  const object = scene.objects.find(o => o.id === id)
  if (!object) throw new DirectorInputError('director_reference_missing','Object missing.')
  const { firstFrame, lastFrame } = directorActiveShot(scene)
  const origin = evaluateDirectorObjectPosition(object,firstFrame)
  const points = typeof path === 'string'
    ? presetWaypoints([...origin],path,(lastFrame-firstFrame)/scene.timeline.fps,length/2,length,length*.6).map(p=>p.position)
    : path.map(point => directorAdd(origin,point))
  const distance = [0]
  for (let i = 1; i < points.length; ++i) distance.push(distance[i-1]! + directorDistance(points[i-1]!, points[i]!))
  const total = distance.at(-1)!
  if (total < .01 || lastFrame <= firstFrame) throw new DirectorInputError('director_path_invalid','Use a longer path or shot.')
  const count = Math.min(lastFrame-firstFrame, 119, Math.max(1,points.length-1))
  const keys = Array.from({length: count+1}, (_,i) => {
    const frame = firstFrame + Math.round(i*(lastFrame-firstFrame)/count)
    const d = total*((frame-firstFrame)/(lastFrame-firstFrame))
    const j = distance.findIndex((v,j)=>j>0 && v>=d)
    return { frame, position: directorLerpVector(points[j-1]!,points[j]!, (d-distance[j-1]!)/(distance[j]!-distance[j-1]! || 1)) }
  })
  const outside = object.positionKeys?.filter(k => k.frame < firstFrame || k.frame > lastFrame) ?? []
  return changeDirectorObject(scene,id,{ positionKeys: [...outside,...keys],
    ...(object.actor && object.actor.gait === 'still' ? {actor: {...object.actor,gait:'walk'}} : {}) })
}
export function travelWithActor(scene: DirectorSceneContent, id: string, frame: number, active: boolean) {
  requireDirectorRecordedPose(scene)
  const camera = directorActiveCamera(scene)
  const next = bindDirectorTarget(scene,camera.id,active ? id : undefined,frame,[0, .95, 0])
  if (!active) return next
  return parseDirectorSceneContent({...next,cameras:next.cameras.map(c=>c.id === camera.id ? {...c,travelWithTarget:true} : c)})
}
