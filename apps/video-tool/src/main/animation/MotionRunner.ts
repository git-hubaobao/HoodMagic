import { spawn } from 'node:child_process'
import { lstat, mkdir, mkdtemp, readdir, realpath } from 'node:fs/promises'
import { join, resolve, parse } from 'node:path'
import { AnimationError } from '../../shared/animation/model'

type Engine = 'python' | 'blender'
const childError = (code: string, message: string) => new AnimationError('animation_motion_'+code,message)
const system = process.env.SystemRoot ?? 'C:\\Windows'
const programs = process.env.ProgramFiles ?? 'C:\\Program Files'
let managedRoot: string | undefined
let pythonRoot: string | undefined

export function configureMotionPaths(profile: string, resources: string) {
  managedRoot = join(profile,'motion-tools')
  pythonRoot = join(resources,'python-runtime')
}

export function motionToolsRoot() {
  if (!managedRoot) throw new Error('Motion tools are not initialized.')
  return managedRoot
}

export async function regularEngineFile(file:string) {
  return (await realpath(file).catch(()=>'' )).toLowerCase() === file.toLowerCase() && (await lstat(file).catch(()=>undefined))?.isFile()
}

export async function managedEngine(engine:Engine) {
  if (engine==='python' && pythonRoot) {
    const file=join(pythonRoot,'python.exe')
    if (await regularEngineFile(file)) return file
  }
  if (engine==='blender' && managedRoot) {
    const folders=await readdir(managedRoot).catch(()=>[] as string[])
    for (const name of folders.filter(x=>/^blender-\d+\.\d+\.\d+$/u.test(x)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))) {
      const file=join(managedRoot,name,'blender.exe')
      if (await regularEngineFile(file)) return file
    }
  }
  return undefined
}

// Do not search PATH or use a project-selected binary. Limit discovery to
// standard installation locations and reject redirects out of those locations.
export async function findEngine(engine: Engine): Promise<string | undefined> {
  if (process.platform !== 'win32') return undefined
  const managed=await managedEngine(engine)
  if (managed) return managed
  const roots = engine === 'python' ? [programs,parse(system).root,...(process.env.LOCALAPPDATA?[join(process.env.LOCALAPPDATA,'Programs','Python')]:[])]
    : [join(programs,'Blender Foundation')]
  for (const root of roots) {
    const folders = await readdir(root).catch(()=>[] as string[])
    const pattern = engine === 'python' ? /^Python3(1[0-9])$/iu : /^Blender (?:[4-9]|\d{2})\.\d+$/iu
    for (const folder of folders.filter(x=>pattern.test(x)).sort((a,b)=>b.localeCompare(a,'en',{numeric:true}))) {
      const file = resolve(root,folder,engine+'.exe')
      if (await regularEngineFile(file)) return file
    }
  }
  return undefined
}

export async function motionScratch(parent: string) {
  await mkdir(parent,{recursive:true})
  const info = await lstat(parent)
  if (!info.isDirectory() || info.isSymbolicLink()) throw childError('unsafe','Choose a safe local rendering directory.')
  return mkdtemp(join(parent,'motion-'))
}

function limitedProcess(file: string, args: string[], cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted()
  return new Promise((ok,fail)=>{
    const child = spawn(file,args,{cwd,windowsHide:true,shell:false,stdio:['ignore','pipe','pipe'],
      env:{SystemRoot:system,WINDIR:system,PATH:join(system,'System32'),TEMP:cwd,TMP:cwd,
        BLENDER_USER_CONFIG:join(cwd,'config'),BLENDER_USER_SCRIPTS:join(cwd,'scripts'),BLENDER_USER_EXTENSIONS:join(cwd,'extensions')}})
    let output = '', failure: Error | undefined
    const stop = (error: Error) => {
      if (failure || child.exitCode !== null) return
      failure = error
      if (process.platform === 'win32' && child.pid) {
        const kill = spawn(join(system,'System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],
          {windowsHide:true,shell:false,stdio:'ignore',timeout:5000})
        kill.on('error',()=>child.kill()).on('close',()=>{if (child.exitCode===null) child.kill()})
      } else child.kill()
    }
    const abort = () => stop(childError('cancelled','The motion job was cancelled.'))
    const timer = setTimeout(()=>stop(childError('timeout','The motion engine exceeded its time budget.')),timeoutMs)
    signal?.addEventListener('abort',abort,{once:true})
    child.stdout.on('data',(chunk:Buffer)=>{ output += chunk.toString('utf8'); if (output.length>256*1024) output=output.slice(-256*1024) })
    child.stderr.resume()
    child.on('error',()=>{ failure ??= childError('unavailable','The motion engine could not start.') })
    child.once('close',code=>{
      clearTimeout(timer); signal?.removeEventListener('abort',abort)
      if (failure) fail(failure)
      else if (code !== 0) fail(childError('failed','The installed engine could not complete this template.'))
      else ok(output)
    })
  })
}

export async function engineVersion(engine: Engine) {
  const file = await findEngine(engine)
  if (!file) return {available:false,version:''}
  return probeMotionFile(engine,file)
}

export async function probeMotionFile(engine:Engine,file:string) {
  const args = engine==='python' ? ['-I','-S','-B','--version'] : ['--version']
  const output = await limitedProcess(file,args,system,6000).catch(()=>'')
  const version = (engine==='python' ? /^Python (3\.\d+\.\d+)/u : /^Blender ((?:[4-9]|\d{2})\.\d+\.\d+)/u).exec(output.trim())?.[1]
  return {available:!!version,version:version??''}
}

// No generic command or Python source parameter is exposed to the model.
const pathScript = String.raw`
import json, math, sys
n, turns = int(sys.argv[1]), float(sys.argv[2])
def point(i):
    t = i / max(1, n-1)
    a = math.tau * (t * turns + .125)
    return [round(.5 + .35 * math.cos(a), 6),round(.5 + .29 * math.sin(2*a), 6)]
print(json.dumps([point(i) for i in range(n)]))
`
export async function pythonPath(frames:number,turns:number,signal?:AbortSignal) {
  const file = await findEngine('python')
  if (!file) throw childError('unavailable','Install a local Python 3 runtime before creating this curve.')
  if (!Number.isSafeInteger(frames)||frames<1||frames>1800||!Number.isFinite(turns)||Math.abs(turns)>8)
    throw childError('invalid','Invalid motion curve limits.')
  const result = JSON.parse(await limitedProcess(file,['-I','-S','-B','-c',pathScript,String(frames),String(turns)],system,10000,signal)) as unknown
  if (!Array.isArray(result)||result.length!==frames||!result.every(point=>Array.isArray(point)&&point.length===2&&point.every(x=>Number.isFinite(x)&&x>=0&&x<=1)))
    throw childError('invalid','The curve does not match the requested frame count.')
  return result as [number,number][]
}

export async function runBlender(directory:string, signal:AbortSignal) {
  const file = await findEngine('blender')
  if (!file) throw childError('unavailable','Install Blender in Settings > Extensions before rendering this scene.')
  const output = await limitedProcess(file,['--background','--factory-startup','--disable-autoexec','--offline-mode',
    '--threads','4','--python-exit-code','1','--python',join(directory,'scene.py')],directory,300_000,signal)
  if (!output.includes('HOODMAGIC_RENDER_COMPLETE')) throw childError('failed','Blender did not finish the shot.')
}
