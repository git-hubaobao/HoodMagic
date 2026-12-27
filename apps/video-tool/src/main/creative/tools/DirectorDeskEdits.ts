import { z } from 'zod'
import type { SolidModelRequest } from '../../../shared/workbench/director'
import { solidSource } from '../../workbench/director/SolidModel'
import { readDeskProject, type DeskProject } from '../../../shared/workbench/agenticProject'
import { DirectorInputError } from '../../../shared/workbench/directorValidation'
import { workbenchFingerprint } from '../../workbench/SqliteWorkbenchRecords'

const id=z.string().min(1).max(200), sec=z.number().min(0).max(600)
const vector=z.array(z.number().min(-1000).max(1000)).length(3),fov=z.number().min(5).max(140)
const common={name:z.string().min(1).max(240).optional(),position:vector.optional(),rotation:vector.optional(),
  scale:z.array(z.number().min(.001).max(500)).length(3).optional(),color:z.string().regex(/^#[a-f0-9A-F]{6}$/).optional(),
  visible:z.boolean().optional(),fov:fov.optional(),target:vector.optional()}
const schema=z.discriminatedUnion('type',[
  z.strictObject({type:z.literal('desk_add'),key:id,kind:z.enum(['character','camera','box','sphere','cone','torus','cylinder','pyramid','extrude','revolve','sweep','program']),source:z.string().trim().min(1).max(65536).optional(),
    profile:z.array(z.array(z.number().min(-1).max(1)).length(2)).min(3).max(64).optional(),
    rail:z.array(z.array(z.number().min(-1).max(1)).length(3)).min(2).max(48).optional(),solid:z.boolean().optional(),bevel:z.number().min(0).max(25).optional(),holeRadius:z.number().min(0).max(25).optional(),...common}),
  z.strictObject({type:z.literal('desk_update'),objectId:id,source:z.string().trim().min(1).max(65536).optional(),...common}),
  z.strictObject({type:z.literal('desk_delete'),objectId:id}),
  z.strictObject({type:z.literal('desk_move'),objectId:id,motion:z.enum(['none','walk','run']).optional(),orientToPath:z.boolean().optional(),
    points:z.array(z.strictObject({timeSec:sec,position:vector,rotation:vector.optional(),target:vector.optional(),fov:fov.optional(),interpolation:z.enum(['linear','smooth','hold']).optional()})).min(2).max(256)}),
  z.strictObject({type:z.literal('desk_shot'),objectId:id,subjectId:id.optional(),target:vector.optional(),
    move:z.enum(['push','pull','truck','orbit','follow']),startSec:sec,endSec:sec,degrees:z.number().min(-720).max(720).optional(),
    distance:z.number().min(-100).max(100).optional(),easing:z.enum(['linear','smooth']).optional(),fov:fov.optional()}),
  z.strictObject({type:z.literal('desk_timeline'),durationSec:z.number().min(.5).max(600),fps:z.union([z.literal(24),z.literal(30)]).optional(),
    cuts:z.array(z.strictObject({objectId:id,firstFrame:z.int().min(0).max(72000)})).max(128).optional()})
])
export type DeskEdit=z.infer<typeof schema>
export const deskVariants=schema.options.map(item=>{
  const {$schema,...json}=z.toJSONSchema(item,{target:'draft-7'})
  return json
})
type Item=DeskProject['objects'][number]
type Vec=Item['transform']['position']
type Track=NonNullable<DeskProject['timeline']>['tracks'][number]
function bad(message:string):never {throw new DirectorInputError('director_edit_invalid',message)}
const vec=(a:number[]):Vec=>[a[0]!,a[1]!,a[2]!]
const plus=(a:Vec,b:Vec,k=1):Vec=>[a[0]+b[0]*k,a[1]+b[1]*k,a[2]+b[2]*k]

/** Resolve batch keys locally. Publish one validated project after all edits. */
export function editDeskProject(source:DeskProject,edits:readonly unknown[],operationId:string,shapes:{objectId:string;request:SolidModelRequest}[]=[]):DeskProject {
  const p=structuredClone(source)
  const t:NonNullable<DeskProject['timeline']>=p.timeline??={durationSec:10,fps:24,loop:false,tracks:[]}
  const keys=new Map<string,string>()
  const find=(id:string)=>p.objects.find(o=>o.id===(keys.get(id)??id))??bad('Use an existing object ID or a preceding desk_add key.')
  const shotFor=(o:Item)=>p.cameras.find(c=>c.id===o.linkedCameraId)??bad('Select a camera object, not its settings ID.')
  for (const [index,raw] of edits.entries()) {
    const parsed=schema.safeParse(raw)
    if(!parsed.success)bad('Use valid desk_add, desk_update, desk_delete, desk_timeline, desk_move or desk_shot operations.')
    const e=parsed.data
    const make=(kind:string)=>kind+'-'+workbenchFingerprint([operationId,index,kind]).slice(0,26)
    if(e.type==='desk_timeline') {
      t.durationSec=e.durationSec
      if(e.fps)t.fps=e.fps
      if(e.cuts){
        t.cuts=e.cuts.map(c=>({cameraId:shotFor(find(c.objectId)).id,firstFrame:c.firstFrame}))
        if(t.cuts.length)p.activeCameraId=t.cuts[0]!.cameraId
      }
      continue
    }
    if(e.type==='desk_add') {
      if(keys.has(e.key)||p.objects.some(o=>o.id===e.key))bad('Use a unique local key.')
      const id=make('object'),kind=e.kind==='camera'||e.kind==='character'?e.kind:'prop'
      const transform:Item['transform']={position:kind==='camera'?[0,1.6,6]:[0,0,0],rotation:[0,0,0],scale:[1,1,1]}
      const item:Item={id,kind,transform,name:e.name??e.key,visible:true,locked:false}
      if(e.kind==='camera') {
        item.linkedCameraId=make('camera')
        p.cameras.push({id:item.linkedCameraId,name:item.name,transform,targetMode:'manual',target:[0,1,0],fov:50})
        p.activeCameraId=item.linkedCameraId
      } else if(e.kind==='character') {
        item.bodyType='mannequin';item.characterRig={rigType:'mannequin',posePresetId:'stand',controls:{}}
      } else if (e.kind==='program') {
        if (!e.source || shapes.length>=4 || e.profile || e.rail || e.holeRadius || e.bevel)
          bad('Supply source for a program, up to four models per edit.')
        shapes.push({objectId:id,request:{shape:'program',source:e.source!,dimensions:[1,1,1]}})
      } else if (e.kind!=='extrude' && e.kind!=='revolve' && e.kind!=='sweep') item.geometryType=e.kind
      if(e.source && e.kind!=='program') bad('Use kind program for source.')
      if(e.kind!=='program' && (e.solid || e.bevel || e.holeRadius || e.profile || e.rail || e.kind==='extrude' || e.kind==='revolve' || e.kind==='sweep')){
        if ((e.kind!=='box' && e.kind!=='cylinder' && e.kind!=='sphere' && e.kind!=='cone' && e.kind!=='extrude' && e.kind!=='revolve' && e.kind!=='sweep') || shapes.length>=4 || !e.scale)
          bad('Use up to four native solids with scale [width,height,depth].')
        const request: SolidModelRequest = {shape:e.kind,dimensions:vec(e.scale),...(e.profile ? {profile:e.profile} : {}),...(e.rail ? {rail:e.rail} : {}),bevel:e.bevel ?? 0,holeRadius:e.holeRadius ?? 0}
        try { solidSource(request) } catch { bad('Check dimensions, bevel, hole or profile. Use distinct points, ascending height for revolve, and a 3D rail only with sweep.') }
        shapes.push({objectId:id,request})
        delete e.scale
      }
      p.objects.push(item);keys.set(e.key,id)
    }
    const o=find(e.type==='desk_add'?e.key:e.objectId)
    if(o.locked||o.crowdId&&p.objects.some(a=>a.crowdId===o.crowdId&&a.locked))throw new DirectorInputError('director_object_locked','Unlock this object first.')
    if(e.type==='desk_delete') {
      if(p.cameras.some(c=>c.targetObjectId===o.id)||t.tracks.some(a=>a.follow?.objectId===o.id)||t.cuts?.some(c=>c.cameraId===o.linkedCameraId))bad('Remove shot dependencies before deleting the object.')
      if(o.linkedCameraId){
        if(p.cameras.length===1)bad('Keep one camera.')
        p.cameras=p.cameras.filter(c=>c.id!==o.linkedCameraId)
        if(p.activeCameraId===o.linkedCameraId)p.activeCameraId=p.cameras[0]!.id
      }
      p.objects=p.objects.filter(a=>a.id!==o.id);t.tracks=t.tracks.filter(a=>a.objectId!==o.id)
      continue
    }
    const camera=o.kind==='camera'?shotFor(o):undefined
    if(e.type==='desk_add'||e.type==='desk_update') {
      if (e.type==='desk_update' && e.source) {
        if (!o.solid || o.kind!=='prop' || shapes.length>=4) bad('Update the source of an existing solid prop only.')
        shapes.push({objectId:o.id,request:{shape:'program',source:e.source,dimensions:[1,1,1]}})
      }
      if(e.name)o.name=e.name
      if(e.color)o.color=e.color
      if(e.visible!==undefined)o.visible=e.visible
      for(const key of ['position','rotation','scale'] as const)if(e[key])o.transform[key]=vec(e[key])
      if(camera){
        camera.name=o.name;camera.transform=structuredClone(o.transform)
        if(e.target){camera.target=vec(e.target);camera.targetMode='manual';camera.targetObjectId=null}
        if(e.fov)camera.fov=e.fov
      } else if(e.target||e.fov)bad('Only cameras take target or fov.')
      continue
    }
    if(t.tracks.some(a=>a.objectId===o.id&&a.source!=='agent'))bad('Preserve manual tracks. Add another camera or object.')
    const track:Track={id:make('track'),objectId:o.id,source:'agent',enabled:true,preset:'custom',motion:'none',color:'#18c7e6',orientToPath:false,keyframes:[]}
    if(e.type==='desk_move') {
      if(e.motion&&e.motion!=='none'&&o.kind!=='character')bad('Walk and run require a character.')
      track.motion=e.motion??'none';track.orientToPath=e.orientToPath??(track.motion!=='none')
      track.keyframes=e.points.map((a,i)=>{
        if((a.target||a.fov)&&!camera||i&&a.timeSec<=e.points[i-1]!.timeSec)bad('Use increasing times. Only cameras take target or fov.')
        return {id:track.id+'-'+i,timeSec:a.timeSec,interpolation:a.interpolation??'linear',
          transform:{...o.transform,position:vec(a.position),rotation:a.rotation?vec(a.rotation):o.transform.rotation},
          ...(camera?{target:a.target?vec(a.target):camera.target,fov:a.fov??camera.fov}:{})}
      })
    } else {
      if(!camera||e.startSec>=e.endSec)bad('Select a camera and a positive time interval.')
      const subject=e.subjectId?find(e.subjectId):undefined
      if(subject?.kind==='camera'||e.move==='follow'&&!subject)bad('Select a character or prop to follow.')
      const target=e.target?vec(e.target):subject?plus(subject.transform.position,[0,subject.kind==='character'?1.05:0,0]):camera.target
      if(subject)track.follow={objectId:subject.id,origin:[...subject.transform.position],travel:true}
      const offset=plus(o.transform.position,target,-1),radius=Math.hypot(...offset),distance=e.distance??radius*.35
      if(radius<.05||e.move==='push'&&distance>=radius-.01)bad('Keep the camera away from its target.')
      const n=e.move==='orbit'?Math.max(32,Math.ceil(Math.abs(e.degrees??180)/3)):1
      for(let i=0;i<=n;i++){
        const u=i/n,k=n>1&&e.easing!=='linear'?u*u*(3-2*u):u
        const angle=(e.degrees??180)*Math.PI/180*k,c=Math.cos(angle),s=Math.sin(angle)
        const [x,y,z]=offset
        const position=e.move==='orbit'?plus(target,[x*c-z*s,y,x*s+z*c]):
          e.move==='truck'?plus(o.transform.position,[z,0,-x],distance*k/Math.max(.001,Math.hypot(x,z))):
          plus(o.transform.position,offset,(e.move==='follow'?0:e.move==='push'?-1:1)*distance*k/radius)
        track.keyframes.push({id:track.id+'-'+i,timeSec:e.startSec+u*(e.endSec-e.startSec),transform:{...o.transform,position},
          target,fov:camera.fov+((e.fov??camera.fov)-camera.fov)*k,interpolation:n>1?'linear':e.easing??'smooth'})
      }
    }
    t.tracks=t.tracks.filter(a=>a.objectId!==o.id)
    t.tracks.push(track)
  }
  if(t.tracks.some(a=>a.keyframes.some(k=>k.timeSec>t.durationSec+.000001)))bad('Extend the timeline to cover all keyframes.')
  try{return readDeskProject(p)}catch{bad('Check scene limits and camera cuts. Cuts start at zero and must increase within the timeline.')}
}
