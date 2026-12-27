import { createHash } from 'node:crypto'
import { copyFile, lstat, mkdir, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import type { AnimationContent } from '../../shared/animation/contracts'
import { AnimationError } from '../../shared/animation/model'
import type { AnimationFrameProducer } from './AnimationRenderWindow'
import { blenderScene } from './MotionScene'
import { motionScratch, runBlender } from './MotionRunner'

// Only this fixed, application-authored script is executed. The scene never
// opens a supplied blend file, script, URL or asset path.
const blenderScript = String.raw`
import bpy, json, math
from mathutils import Vector
with open("scene.json", encoding="utf8") as stream:
    spec=json.load(stream)
scene=bpy.context.scene
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
scene.render.engine='CYCLES'
scene.cycles.samples=4
scene.cycles.use_denoising=False
scene.render.resolution_percentage=100
scene.render.resolution_x=spec['width']
scene.render.resolution_y=spec['height']
scene.render.fps=spec['fps']
scene.render.image_settings.file_format='PNG'
scene.render.image_settings.color_mode='RGB'
scene.frame_start=1
scene.frame_end=spec['frameCount']
def rgb(s):
    return tuple((int(s[i:i+2],16)/255)**2.2 for i in (1,3,5))+(1.0,)
scene.world.use_nodes=False
scene.world.color=rgb(spec['background'])[:3]
if spec['shape']=='cube':
    bpy.ops.mesh.primitive_cube_add(size=1.6)
    bevel=bpy.context.object.modifiers.new('Soft edges','BEVEL')
    bevel.width=.08
    bevel.segments=4
elif spec['shape']=='torus':
    bpy.ops.mesh.primitive_torus_add(major_radius=.8,minor_radius=.3)
else:
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2,radius=1.12)
hero=bpy.context.object
material=bpy.data.materials.new("Hero")
material.diffuse_color=rgb(spec['color'])
hero.data.materials.append(material)
for x,y,z,power in [(-3,-4,5,650),(4,2,3,500)]:
    bpy.ops.object.light_add(type='AREA',location=(x,y,z))
    lamp=bpy.context.object
    lamp.rotation_euler=(-lamp.location).to_track_quat('-Z','Y').to_euler()
    lamp.data.energy=power
    lamp.data.shape='DISK'
    lamp.data.size=4
bpy.ops.object.camera_add()
camera=bpy.context.object
scene.camera=camera
camera.data.lens=38
for i in range(spec['frameCount']):
    t=i/max(1,spec['frameCount']-1)
    u=t*t*(3-2*t)
    r=spec['cameraDistance']+(spec['endDistance']-spec['cameraDistance'])*u
    a=math.radians(22+spec['orbitDegrees']*u)
    e=math.radians(spec['elevationDegrees'])
    camera.location=(r*math.sin(a)*math.cos(e),-r*math.cos(a)*math.cos(e),r*math.sin(e))
    camera.rotation_euler=(-camera.location).to_track_quat('-Z','Y').to_euler()
    hero.rotation_euler=(.35,.15,t*spec['turns']*math.tau)
    for item,field in ((camera,'location'),(camera,'rotation_euler'),(hero,'rotation_euler')):
        item.keyframe_insert(data_path=field,frame=i+1)
scene.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=bpy.path.abspath("scene.blend"),compress=False)
for i in spec['frames']:
    scene.frame_set(i+1)
    scene.render.filepath='//frame-'+str(i)+'.png'
    bpy.ops.render.render(write_still=True)
print("HOODMAGIC_RENDER_COMPLETE")
`

export async function blenderFrames(parent:string,content:AnimationContent,signal:AbortSignal,still?:number): Promise<AnimationFrameProducer> {
  const scene = blenderScene(content)
  const frames = still===undefined ? Array.from({length:content.frameCount},(_,i)=>i) : [still]
  if (!scene || frames.some(i=>!Number.isSafeInteger(i)||i<0||i>=content.frameCount) ||
      content.width*content.height*frames.length>128_000_000)
    throw new AnimationError('animation_motion_limit','Use a shorter Blender shot, a lower resolution, or a single frame.')
  const dir = await motionScratch(parent)
  const path = (i:number) => join(dir,'frame-'+i+'.png')
  const blend = join(dir,'scene.blend'),script = join(dir,'scene.py'),params = join(dir,'scene.json')
  const dispose = async () => {
    for (const file of [script,params,blend,...frames.map(path)]) await unlink(file).catch(()=>{})
    await rmdir(dir).catch(()=>{})
  }
  try {
    const spec = {width:content.width,height:content.height,fps:content.fps,frameCount:content.frameCount,background:content.background,
      color:scene.color??'#e6fe15',shape:scene.shape??'cube',turns:scene.turns??.2,orbitDegrees:scene.orbitDegrees??110,
      elevationDegrees:scene.elevationDegrees??18,cameraDistance:scene.cameraDistance??5,endDistance:scene.endDistance??scene.cameraDistance??5}
    await writeFile(script,blenderScript,{flag:'wx',signal})
    await writeFile(params,JSON.stringify({...spec,frames}),{flag:'wx',signal})
    await runBlender(dir,signal)
    signal.throwIfAborted()
    const info = await lstat(blend)
    if (!info.isFile()||info.isSymbolicLink()||info.size>32*1024**2||info.size<64)
      throw new AnimationError('animation_motion_invalid','The generated Blender source is invalid.')
    // Keep a locally reopenable immutable source for full renders. A preview
    // does not implicitly publish source or footage.
    if (still===undefined) {
      const sources = join(parent,'blender-sources')
      await mkdir(sources,{recursive:true})
      if ((await lstat(sources)).isSymbolicLink()) throw new AnimationError('animation_motion_invalid','Unsafe scene storage.')
      const digest = createHash('sha256').update(await readFile(blend)).digest('hex')
      const dest = join(sources,digest+'.blend')
      await copyFile(blend,dest,constants.COPYFILE_EXCL).catch(async (err:NodeJS.ErrnoException)=>{
        if (err.code!=='EEXIST'||createHash('sha256').update(await readFile(dest)).digest('hex')!==digest) throw err
      })
    }
    return {dispose,async frame(i) {
      signal.throwIfAborted()
      if (!frames.includes(i)) throw new AnimationError('animation_frame_invalid','This frame was not rendered.')
      const file = path(i), stat = await lstat(file)
      if (!stat.isFile() || stat.size>16*1024**2) throw new AnimationError('animation_output_invalid','Invalid Blender frame.')
      const png = await readFile(file)
      const {data,info} = await sharp(png,{limitInputPixels:content.width*content.height}).ensureAlpha().raw().toBuffer({resolveWithObject:true})
      if (info.width!==content.width||info.height!==content.height||info.channels!==4)
        throw new AnimationError('animation_output_invalid','Blender returned a different frame size.')
      return {rgba:data,png}
    }}
  } catch(error) { await dispose(); throw error }
}
