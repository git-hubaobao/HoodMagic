import { describe, expect, it } from 'vitest'
import { createDirectorSceneContent, resizeDirectorTimeline } from './directorDefaults'
import { stagePath, travelWithActor } from './directorStageEdits'
import { directorActiveCamera, changeDirectorObject, duplicateDirectorObject } from './directorEdits'
import { directorCurrentPose, recordDirectorCameraPose, stageDirectorCameraPose } from './directorInteraction'
import { parseDirectorSceneContent } from './directorValidation'
import { evaluateDirectorObjectPosition } from './directorMath'
import { DirectorThreeScene } from '../../renderer/src/features/director/three/DirectorThreeScene'
import { readDirectorProp } from '../../renderer/src/features/director/three/DirectorProp'

function fixture() {
  let id = 0
  const scene = createDirectorSceneContent('Blocking',()=> 'actor-'+ ++id)
  const actor = scene.objects[2]!
  const pair = duplicateDirectorObject(scene,actor.id,'second')
  const staged = changeDirectorObject(pair,'second',{locked:true})
  return {scene:travelWithActor(stagePath(staged,actor.id,'arc'),actor.id,0,true),id:actor.id}
}
describe('editable director stage',()=>{
  it.each([24,30] as const)('samples a locked pair and travelling camera at %i fps',fps=>{
    const {scene:initial,id} = fixture()
    const scene = parseDirectorSceneContent(JSON.parse(JSON.stringify(resizeDirectorTimeline(initial,fps,5))))
    const graph = new DirectorThreeScene()
    graph.update(scene)
    const actor = graph.objects.get(id)!, other = graph.objects.get('second')!
    const arm = actor.getObjectByName('leftShoulder')!
    const sample = (frame:number)=>{
      graph.sampleObjects(scene,frame)
      const pose = directorCurrentPose(scene,frame)
      graph.setCamera(pose,36,9/16)
      expect(other.position.toArray()).toEqual(scene.objects.find(o=>o.id==='second')!.position)
      expect(graph.camera.position.clone().sub(actor.position).toArray()).toEqual([6,3.2,6])
      return arm.rotation.x
    }
    const middle = sample(fps*2)
    expect(middle).not.toBe(0)
    expect(sample(fps*5-1)).toBeCloseTo(0)
    expect(sample(0)).toBeCloseTo(0)
    expect(sample(fps*2)).toBe(middle)
    expect(()=>stagePath(scene,'second','circle')).toThrow()
    const pending = stageDirectorCameraPose(scene,30,{focalLengthMm:55})
    expect(directorCurrentPose(recordDirectorCameraPose(pending,30),30).position).toEqual(directorCurrentPose(scene,30).position)
    expect(directorActiveCamera(scene).targetObjectId).toBe(id)
    graph.dispose()
  })
  it('rejects incompatible formats, versions, joint data and scene replacement',()=>{
    const {scene}=fixture()
    expect(()=>parseDirectorSceneContent({...scene,stage:{version:1,format:'directorProject'}})).toThrow()
    expect(()=>parseDirectorSceneContent({...scene,stage:undefined})).toThrow()
    for (const change of [{version:2},{body:'unknown'},{joints:{'hip.test':2}},{joints:{'leftKnee.bend':Infinity}}]) {
      const objects=scene.objects.map(o=>o.actor?{...o,actor:{...o.actor,...change}}:o)
      expect(()=>parseDirectorSceneContent({...scene,objects})).toThrow()
    }
  })
  it('applies freehand motion once and translates an entire group without losing keys',()=>{
    const {scene,id}=fixture()
    const path=stagePath(scene,id,[[0,0,0],[1,0,1],[2,0,0]])
    const grouped=changeDirectorObject(changeDirectorObject(path,id,{groupId:'pair'}),path.objects[1]!.id,{groupId:'pair'})
    const moved=changeDirectorObject(grouped,id,{position:[3,0,0]},0)
    expect(evaluateDirectorObjectPosition(moved.objects[2]!,119)).toEqual([5,0,0])
    expect(moved.objects[1]!.position[0]).toBe(3)
  })
  it('flattens OBJ geometry and rejects invalid FBX data',async()=>{
    const bytes = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n')
    const mesh=await readDirectorProp({source:'obj',bytes,name:'triangle.obj'})
    expect(mesh.triangles).toHaveLength(9)
    await expect(readDirectorProp({source:'fbx',bytes,name:'bad.fbx'})).rejects.toMatchObject({code:'director_model_invalid'})
  })
  it('normalizes connected FBX geometry to a floor-aligned static prop', async () => {
    const bytes = new TextEncoder().encode(`; FBX 7.4.0 project file
FBXHeaderExtension:  {
\tFBXVersion: 7400
}
Objects:  {
\tGeometry: 1, "Geometry::Triangle", "Mesh" {
\t\tVertices: *9 {
\t\t\ta: 0,0,0,2,0,0,0,2,0
\t\t}
\t\tPolygonVertexIndex: *3 {
\t\t\ta: 0,1,-3
\t\t}
\t}
\tModel: 2, "Model::Triangle", "Mesh" {
\t\tVersion: 232
\t}
}
Connections:  {
\tC: "OO",1,2
\tC: "OO",2,0
}
`)
    const mesh = await readDirectorProp({source:'fbx', bytes, name:'triangle.fbx'})
    expect(mesh).toEqual({ version: 1, source: 'fbx', triangles: [-0.5,0,0, 0.5,0,0, -0.5,1,0] })
  })
})
