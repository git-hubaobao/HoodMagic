import { BoxGeometry, IcosahedronGeometry, Matrix4, PerspectiveCamera, REVISION, TorusGeometry } from 'three'
import type { AnimationContent } from '../../shared/animation/contracts'
import { AnimationError, DEFAULT_TRANSFORM, parseAnimationContent } from '../../shared/animation/model'
import { validateNativeDomainSchema } from '../creative/tools/CreativeDomainToolContract'
import { motionSceneFields } from '../creative/tools/NativeMotionAgent'
import { engineVersion, pythonPath } from './MotionRunner'

export type MotionScene = Readonly<{
  engine: 'three'|'python'|'blender'
  shape?: 'cube'|'icosahedron'|'torus'
  color?: string; orbitDegrees?: number; elevationDegrees?: number; cameraDistance?: number
  endDistance?: number; turns?: number; imageAssetId?: string
}>
export async function motionProbe() {
  const [python,blender] = await Promise.all([engineVersion('python'),engineVersion('blender')])
  return {three:{available:true,version:REVISION},python,blender,remotion:{available:true,version:'4.0.544'}}
}

const prefix = '// HoodMagic Motion v1 '
const blenderStub = '\nfunction render(){ throw Error("Blender requires the native motion renderer") }'
const invalid = (message:string) => new AnimationError('animation_motion_invalid',message)
function validateScene(scene:MotionScene) {
  validateNativeDomainSchema({type:'object',properties:motionSceneFields,required:['engine'],additionalProperties:false},scene)
  if (scene.engine==='python' && Object.keys(scene).some(k=>!['engine','color','turns'].includes(k)))
    throw invalid('The Python curve accepts only a color and number of turns.')
  if (scene.engine!=='three' && scene.imageAssetId!==undefined) throw invalid('Only a Three.js scene accepts a backdrop.')
}

// Keep the renderer portable. Three computes the mesh and camera poses in
// Main. The isolated editor replays projected triangles without imports or IPC.
function threeSource(scene:MotionScene,c:AnimationContent) {
  const geometry = scene.shape==='torus' ? new TorusGeometry(.78,.26,10,32)
    : scene.shape==='icosahedron' ? new IcosahedronGeometry(1.18,1) : new BoxGeometry(1.55,1.55,1.55)
  const triangles = geometry.index ? geometry.toNonIndexed() : geometry
  const coords = Array.from(triangles.getAttribute('position').array, x=>Number(x.toFixed(5)))
  triangles.dispose()
  if (triangles!==geometry) geometry.dispose()
  const camera = new PerspectiveCamera(39,c.width/c.height,.1,100)
  const start = scene.cameraDistance ?? 5, end = scene.endDistance ?? start
  const elevation = (scene.elevationDegrees ?? 18)*Math.PI/180
  const matrices = Array.from({length:c.frameCount},(_,i)=>{
    const t = i/Math.max(1,c.frameCount-1), u = t*t*(3-2*t)
    const angle = (.12+(scene.orbitDegrees ?? 110)/180*u)*Math.PI, r = start+(end-start)*u
    camera.position.set(Math.sin(angle)*Math.cos(elevation)*r,Math.sin(elevation)*r,Math.cos(angle)*Math.cos(elevation)*r)
    camera.lookAt(0,0,0); camera.updateMatrixWorld()
    const model = new Matrix4().makeRotationY((scene.turns??.2)*Math.PI*2*t).multiply(new Matrix4().makeRotationX(-.28))
    return new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).multiply(model).elements.map(x=>Number(x.toFixed(6)))
  })
  return [
    'const mesh='+JSON.stringify(coords)+', poses='+JSON.stringify(matrices)+';',
    'const tint='+JSON.stringify((scene.color??'#e6fe15').slice(1).match(/../gu)!.map(x=>parseInt(x,16)))+';',
    'const backdrop='+JSON.stringify(scene.imageAssetId??'')+';',
    THREE_DRAW,
  ].join('\n')
}
const THREE_DRAW = String.raw`
function render({ctx,width,height,frame,assets}){
  const m=poses[frame], faces=[]
  if(!m) throw Error('Rebuild the camera after changing the frame count')
  if(backdrop) ctx.drawImage(assets.get(backdrop),0,0,width,height)
  const shade=ctx.createRadialGradient(width*.5,height*.78,0,width*.5,height*.78,width*.23)
  shade.addColorStop(0,'rgba(0,0,0,.6)');shade.addColorStop(1,'rgba(0,0,0,0)')
  ctx.save();ctx.translate(0,height*.78);ctx.scale(1,.18);ctx.translate(0,-height*.78)
  ctx.fillStyle=shade;ctx.fillRect(0,-height,width,height*3);ctx.restore()
  function point(i) {
    const x=mesh[i],y=mesh[i+1],z=mesh[i+2]
    const w=m[3]*x+m[7]*y+m[11]*z+m[15]
    return [(m[0]*x+m[4]*y+m[8]*z+m[12])/w,(m[1]*x+m[5]*y+m[9]*z+m[13])/w,w]
  }
  for(let i=0;i<mesh.length;i+=9) {
    const a=point(i),b=point(i+3),c=point(i+6)
    const vector=(p)=>[(p[0]*p[2]-a[0]*a[2])*width/height,p[1]*p[2]-a[1]*a[2],(a[2]-p[2])*2.82]
    const [x,y,z]=vector(b),[u,v,w]=vector(c)
    const nx=y*w-z*v,ny=z*u-x*w,nz=x*v-y*u
    const light=.28+.72*Math.max(0,(-.5*nx+.7*ny+.5*nz)/Math.max(.00001,Math.hypot(nx,ny,nz)))
    faces.push({vertices:[a,b,c],depth:a[2]+b[2]+c[2],light})
  }
  for(const face of faces.sort((a,b)=>b.depth-a.depth)){
    ctx.beginPath()
    for(const [x,y] of face.vertices)ctx.lineTo((1+x)*width/2,(1-y)*height/2)
    ctx.closePath()
    ctx.fillStyle=ctx.strokeStyle='rgb('+tint.map(v=>Math.round(v*face.light)).join(',')+')'
    ctx.lineWidth=.65;ctx.fill();ctx.stroke()
  }
}
`

async function curveSource(scene:MotionScene,c:AnimationContent) {
  const points = await pythonPath(c.frameCount,scene.turns??1)
  return 'const points='+JSON.stringify(points)+', color='+JSON.stringify(scene.color??'#e6fe15')+';\n'+String.raw`
function render({ctx,width,height,frame,fps}) {
  ctx.fillStyle=color
  const steps=Math.round(fps*.8)
  for(let i=Math.max(0,frame-steps);i<=frame;i++){
    const t=1-(frame-i)/(steps+1)
    const [x,y]=points[i]
    ctx.globalAlpha=t*t;ctx.beginPath()
    ctx.arc(x*width,y*height,Math.min(width,height)*(.004+.045*t*t),0,2*Math.PI)
    ctx.fill()
  }
}
`
}

/** Imported projects can contain arbitrary text. Only the entire canonical
 * built-in template is recognized. No project code is passed to Blender. */
export function blenderScene(c:AnimationContent): MotionScene | undefined {
  if (!c.source.startsWith(prefix) || !c.source.endsWith(blenderStub)) return undefined
  const recipe = JSON.parse(c.source.slice(prefix.length,-blenderStub.length)) as MotionScene
  validateScene(recipe)
  if (recipe.engine!=='blender'||c.source!==prefix+JSON.stringify(recipe)+blenderStub||
      c.layers.length!==1||c.layers[0]?.kind!=='code'||!c.layers[0].visible||c.layers[0].startFrame!==0||c.layers[0].endFrame!==c.frameCount)
    throw invalid('A Blender shot requires a single full-length visible code layer. Overlay other footage during editing.')
  return recipe
}

export async function prepareMotionScene(c:AnimationContent, scene:MotionScene) {
  validateScene(scene)
  if (c.source && !c.source.startsWith(prefix) || c.layers.some(l=>l.kind==='code' && l.id!=='motion-v1'))
    throw invalid('Choose a blank animation or an existing motion template. Existing source code is preserved.')
  const overlays = c.layers.filter(l=>l.id!=='motion-v1')
  if (scene.engine==='blender' && overlays.length) throw invalid('Start a Blender shot with a blank animation.')
  if (scene.imageAssetId && !c.assets.some(a=>a.id===scene.imageAssetId&&a.mimeType.startsWith('image/')))
    throw invalid('Import the selected image into this animation before using it as a backdrop.')
  if (scene.engine==='blender' && !(await engineVersion('blender')).available)
    throw new AnimationError('animation_motion_unavailable','Blender is unavailable. Choose Three.js or install Blender.')
  const source = prefix+JSON.stringify(scene)+(scene.engine==='blender' ? blenderStub :
    '\n'+(scene.engine==='three' ? threeSource(scene,c) : await curveSource(scene,c)))
  return parseAnimationContent({...c,source,layers:[{
    id:'motion-v1',name:scene.engine,kind:'code',visible:true,startFrame:0,endFrame:c.frameCount,
    transform:DEFAULT_TRANSFORM,text:'',color:scene.color??'#e6fe15',width:c.width,height:c.height,fontSize:24,keyframes:{},
  },...overlays]})
}
