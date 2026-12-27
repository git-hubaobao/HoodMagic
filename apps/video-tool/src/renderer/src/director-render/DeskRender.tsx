import { createRoot, extend, flushSync } from '@react-three/fiber'
import * as THREE from 'three'
import type { DirectorRenderSnapshot } from '../../../shared/workbench/director'
import type { DirectorRenderBridge } from '../../../shared/ipc/directorRender'
import { GeometryPrimitiveModel, SolidProp } from '../features/director/agentic/editor/canvas/GeometryPrimitiveModel'
import { CharacterModel } from '../features/director/agentic/editor/runtime/CharacterModel'
import { applyTimelineToCamera, applyTimelineToObject, timelineCameraId } from '../features/director/agentic/editor/timeline/animationTimeline'
import { getCameraViewSnapshotFromShot } from '../features/director/agentic/editor/schema/cameraGeometry'
import { createDirectorWebGLRenderer,readDirectorPixels } from '../features/director/three/DirectorThreeScene'

/** Isolated, fixed-time render. No editor state or wall-clock driver participates. */
export async function prepareDeskRender(canvas:HTMLCanvasElement,snapshot:DirectorRenderSnapshot,api:DirectorRenderBridge,fail:(error:unknown)=>void) {
  const p=snapshot.scene.desk!.project,scene=p.scene
  const {width,height}=snapshot
  extend(THREE as unknown as Parameters<typeof extend>[0])
  const gl=createDirectorWebGLRenderer(canvas),camera=new THREE.PerspectiveCamera(50,width/height,.1,1000)
  const root=createRoot(canvas)
  await root.configure({gl,camera,frameloop:'never',dpr:1,size:{width,height,top:0,left:0}})
  const draw=(index:number)=>{
    const time=snapshot.kind==='image'?(snapshot.imageFrame??0)/(p.timeline?.fps??24):index/snapshot.spec.fps
    const id=snapshot.shotId==='timeline'?timelineCameraId(p.timeline,time,snapshot.cameraId):snapshot.cameraId
    const shot=p.cameras.find(c=>c.id===id)!
    const pose=getCameraViewSnapshotFromShot(applyTimelineToCamera(shot,p.objects.find(o=>o.linkedCameraId===id),p.timeline,time,p.objects))
    const objects=p.objects.filter(o=>o.visible && o.kind!=='camera').map(o=>applyTimelineToObject(o,p.timeline,time))
    const store=flushSync(()=>root.render(<>
      <color attach="background" args={[scene.backgroundColor]}/>
      <ambientLight intensity={1.15}/><directionalLight intensity={1.2} position={[8,10,6]}/>
      <group position={scene.position} rotation={scene.rotation} scale={scene.scale}>
        {scene.showGround&&<mesh position={[0,scene.groundHeight,0]} rotation={[-Math.PI/2,0,0]}>
          <planeGeometry args={[200,200]}/><meshBasicMaterial color="#303640" transparent opacity={scene.groundOpacity} polygonOffset polygonOffsetFactor={1} polygonOffsetUnits={1}/>
        </mesh>}
        {objects.map(o=><group key={o.id} {...o.transform}>
          {o.kind==='character'?<CharacterModel bodyType={o.bodyType} color={o.color} rigState={o.characterRig}/>:
            o.kind==='prop'&&o.solid?<SolidProp triangles={o.solid.triangles} colors={o.solid.colors} color={o.color}/>:
            o.kind==='prop'&&o.geometryType?<GeometryPrimitiveModel geometryType={o.geometryType} color={o.color}/>:null}
        </group>)}
      </group>
    </>))
    camera.position.set(...pose.position);camera.lookAt(...pose.target);camera.fov=pose.fov;camera.updateProjectionMatrix()
    gl.render(store.getState().scene,camera)
  }
  draw(0)
  let next=0
  const unsubscribe=api.onFrame(({index})=>{
    try {
      if(index!==next++||index>=snapshot.frameCount)throw new Error('Unexpected desk frame index.')
      draw(index)
      api.submitFrame({index,width,height,pixels:readDirectorPixels(gl,width,height)})
    }catch(error){fail(error)}
  })
  window.addEventListener('unload',()=>{unsubscribe();root.unmount();gl.dispose()},{once:true})
  api.ready()
}
