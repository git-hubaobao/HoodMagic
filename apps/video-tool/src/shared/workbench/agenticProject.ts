import { z } from 'zod'
import { POSE_PRESET_IDS } from './directorStage/poses'

const id = z.string().min(1).max(200)
const text = z.string().max(512)
const n = z.number().min(-1e6).max(1e6)
const v = z.tuple([n,n,n])
const transform = z.strictObject({position:v,rotation:v,scale:v})
const color = z.string().regex(/^#[a-f0-9]{6}$/i)
const image = z.string().regex(/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+=*$/i)
// SQLite stores object keys in sorted order. Match that order for the two
// free-form maps so scene comparisons survive a checkpoint round trip.
// Arrays (including keyframes) retain their authored order.
function orderedMap<T>(values: Record<string,T>): Record<string,T> {
  return Object.fromEntries(Object.keys(values).sort().map(key => [key, values[key]!]))
}
const object = z.strictObject({
  id,name:text,kind:z.enum(['character','camera','scene','prop','panorama']),visible:z.boolean(),locked:z.boolean(),transform,
  bodyType:z.enum(['mannequin','female','broad','muscular','slim','teen','child','chibi']).optional(),
  color:color.optional(),assetRefId:id.optional(),geometryType:z.enum(['box','sphere','cylinder','torus','cone','pyramid']).optional(),
  solid:z.strictObject({colors:z.array(z.int().min(0).max(0x1000000)).max(300000).optional(),diagnostics:z.string().max(4096).optional(),source:z.string().max(65536),version:text,sha256:z.string().regex(/^[a-f0-9]{64}$/),triangles:z.array(z.number().min(-100).max(100)).min(9).max(900000).refine(a=>!(a.length%9))}).optional(),
  crowdId:id.optional(),crowdLabel:text.optional(),linkedCameraId:id.nullish(),
  characterRig:z.strictObject({rigType:z.enum(['mannequin','ue4-mannequin']),posePresetId:z.enum(POSE_PRESET_IDS).nullable(),controls:z.record(id,n).transform(orderedMap<number>)}).optional()
})
const camera = z.strictObject({
  id,name:text,fov:n,transform,targetMode:z.enum(['manual','object']),targetObjectId:id.nullish(),target:v,
  lastCaptureUrl:image.nullish(),captures:z.array(z.strictObject({id,index:n,name:text,dataUrl:image})).max(128).optional()
})
const asset = z.strictObject({
  id,kind:z.enum(['character','scene','prop','panorama']),sourceType:z.enum(['model','image']),fileName:text,name:text.optional(),
  url:z.string(),assetSource:z.enum(['local','library']).optional(),projectionMode:z.enum(['equirectangular','backdrop']).optional(),
  textures:z.record(z.string().regex(/^[^\\/:]{1,240}$/),image).transform(orderedMap<string>).optional()
}).refine(item => item.sourceType === 'image' ? image.safeParse(item.url).success :
  /\.(fbx|obj)$/i.test(item.fileName) && /^data:[\w.+/-]*;base64,[a-z0-9+/]+=*$/i.test(item.url))
const track = z.strictObject({
  id,objectId:id,enabled:z.boolean(),preset:z.enum(['line','circle','rectangle','custom']),color,orientToPath:z.boolean(),
  motion:z.union([z.literal('none'),z.enum(POSE_PRESET_IDS)]),source:z.enum(['manual','preset','agent']),
  follow:z.strictObject({objectId:id,origin:v,travel:z.boolean()}).optional(),
  circle:z.strictObject({center:v,radius:n,startAngle:n,clockwise:z.boolean()}).optional(),
  keyframes:z.array(z.strictObject({id,timeSec:n,transform,target:v.optional(),fov:n.optional(),interpolation:z.enum(['hold','linear','smooth'])})).max(4096)
})
const project = z.strictObject({
  version:z.literal(1),scene:z.strictObject({scale:n,position:v,rotation:v,backgroundColor:color,panoramaYaw:n,panoramaRadius:n,
    showLabels:z.boolean(),snapToGrid:z.boolean(),showGround:z.boolean(),groundOpacity:n,groundHeight:n}),
  objects:z.array(object).max(512),assets:z.array(asset).max(128),cameras:z.array(camera).min(1).max(128),
  activeCameraId:id.nullable(),panoramaAssetId:id.nullable(),
  timeline:z.strictObject({durationSec:z.number().positive().max(600),fps:z.number().int().min(1).max(120),loop:z.boolean(),cuts:z.array(z.strictObject({cameraId:id,firstFrame:z.int().nonnegative()})).max(128).optional(),tracks:z.array(track).max(512)}).optional()
})
export type DeskProject = z.infer<typeof project>
export const deskFormat = 'agentic-3d-director/v1'
export function readDeskProject(input:unknown): DeskProject {
  if ((JSON.stringify(input)?.length ?? Infinity) > 48 * 1024 ** 2) throw new Error('3D project exceeds 48 MiB')
  // Normalize a v1 prop without modifying the original snapshot.
  if (input && typeof input === 'object' && 'objects' in input && Array.isArray(input.objects)) {
    input = {...input, objects: input.objects.map(item => {
      if (!item || typeof item !== 'object' || !Object.hasOwn(item, 'sculta') || 'solid' in item) return item
      const {sculta, ...rest} = item
      return {...rest, solid:sculta}
    })}
  }
  const parsed = project.safeParse(input)
  if (!parsed.success) throw new Error('Unsupported 3D project')
  const p = parsed.data
  function ids(rows:{id:string}[]) {
    const set = new Set(rows.map(row=>row.id))
    if (set.size !== rows.length) throw new Error('Duplicate 3D identity')
    return set
  }
  const objects=ids(p.objects), cameras=ids(p.cameras), assets=ids(p.assets)
  ids(p.timeline?.tracks ?? [])
  if (p.activeCameraId && !cameras.has(p.activeCameraId) || p.panoramaAssetId && !p.assets.some(x=>x.id===p.panoramaAssetId && x.sourceType==='image') ||
    p.objects.some(x=>x.linkedCameraId && !cameras.has(x.linkedCameraId) || x.assetRefId && !assets.has(x.assetRefId)) ||
    p.cameras.some(x=>x.targetMode==='object' && (!x.targetObjectId || !objects.has(x.targetObjectId))) ||
    p.timeline?.cuts?.some((cut,i,cuts)=>!cameras.has(cut.cameraId) || (i===0 ? cut.firstFrame!==0 : cut.firstFrame<=cuts[i-1]!.firstFrame) || cut.firstFrame>=Math.round(p.timeline!.durationSec*p.timeline!.fps)) ||
    p.timeline?.tracks.some(x=>!objects.has(x.objectId) && !cameras.has(x.objectId) || x.follow && !p.objects.some(o=>o.id===x.follow!.objectId && o.kind!=='camera'))) throw new Error('Missing 3D reference')
  return p
}

export function defaultDeskProject(): DeskProject {
  const transform = {position:[0,1.7178,7.21225],rotation:[0,0,0],scale:[1,1,1]}
  return readDeskProject({
    version:1,scene:{scale:1,position:[0,0,0],rotation:[0,0,0],backgroundColor:'#000000',panoramaYaw:0,panoramaRadius:60,
      showLabels:true,snapToGrid:false,showGround:true,groundOpacity:0.4,groundHeight:0},
    assets:[],objects:[
      {id:'char_default_a',name:'角色 01',kind:'character',visible:true,locked:false,bodyType:'mannequin',color:'#4F8EF7',
       transform:{...transform,position:[0,0,0]},characterRig:{rigType:'mannequin',posePresetId:'stand',controls:{}}},
      {id:'cam_object_1',name:'机位 01',kind:'camera',visible:true,locked:false,linkedCameraId:'cam_1',transform}],
    cameras:[{id:'cam_1',name:'机位 01',fov:50,transform,targetMode:'manual',target:[0,1.05,0],lastCaptureUrl:null,captures:[]}],
    activeCameraId:'cam_1',panoramaAssetId:null,timeline:{durationSec:10,fps:24,loop:true,tracks:[]}
  })
}
