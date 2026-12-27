import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { MotionToolsStatus } from '../../shared/animation/contracts'
import { blenderRelease, ChecksumError, downloadBlender } from './BlenderRelease'
import { engineVersion, managedEngine, motionToolsRoot, probeMotionFile, regularEngineFile } from './MotionRunner'

const extract=promisify(execFile)
type Job=Omit<MotionToolsStatus,'blender'|'managed'|'python'>
let job:Job={phase:'idle'}
let active:AbortController|undefined
let installed={python:'',blender:'',managed:false}

export async function motionTools():Promise<MotionToolsStatus> {
  if (active?.signal.aborted) return {...installed,phase:'cancelling'}
  if (active && ['ready','failed','cancelled'].includes(job.phase)) return {...installed,phase:'extracting'}
  if (!active) {
    const [python,blender,managed]=await Promise.all([engineVersion('python'),engineVersion('blender'),managedEngine('blender')])
    if (!active) installed={python:python.version,blender:blender.version,managed:!!managed}
  }
  return {...installed,...job}
}

export async function installBlender():Promise<MotionToolsStatus> {
  if (active) return motionTools()
  active=new AbortController()
  job={phase:'checking'}
  void install(active.signal).finally(()=>{active=undefined})
  return {...installed,...job}
}

export async function cancelBlenderInstall():Promise<MotionToolsStatus> {
  if (active && (job.phase==='checking'||job.phase==='downloading')) {
    active.abort()
    return {...installed,phase:'cancelling'}
  }
  return motionTools()
}

async function install(signal:AbortSignal) {
  let temp:string|undefined
  let failure:MotionToolsStatus['failure']='network'
  try {
    if (process.platform!=='win32'||process.arch!=='x64') throw new Error('Windows x64 required')
    const release=await blenderRelease(signal)
    const target=release.version
    const existing=await engineVersion('blender')
    signal.throwIfAborted()
    if (existing.available && existing.version.localeCompare(target,'en',{numeric:true})>=0) {
      job={phase:'ready',target:existing.version}
      return
    }
    failure='disk'
    const root=motionToolsRoot()
    await mkdir(root,{recursive:true})
    if ((await realpath(root)).toLowerCase()!==root.toLowerCase()) throw new Error('Invalid tool directory')
    temp=await mkdtemp(join(root,'.install-'))
    signal.throwIfAborted()
    const file=join(temp,'release.zip')
    failure='network'
    job={phase:'downloading',target}
    await downloadBlender(release,file,signal,progress=>{
      job={phase:'downloading',target,...(progress===undefined?{}:{progress})}
    })
    signal.throwIfAborted()
    job={phase:'extracting',target}
    failure='disk'
    const tar=join(process.env.SystemRoot??'C:\\Windows','System32','tar.exe')
    await extract(tar,['-xf',file,'-C',temp],{windowsHide:true,timeout:600000})
    const folder=join(temp,release.name)
    const exe=join(folder,'blender.exe')
    failure='runtime'
    if (!await regularEngineFile(exe)||(await probeMotionFile('blender',exe)).version!==target)
      throw new Error('Unexpected Blender binary')
    failure='disk'
    await rename(folder,join(root,'blender-'+target))
    job={phase:'ready',target}
  } catch (error) {
    if (error instanceof ChecksumError) failure='integrity'
    if ((error as NodeJS.ErrnoException)?.code==='ENOSPC') failure='disk'
    job=signal.aborted?{phase:'cancelled'}:{phase:'failed',failure}
  } finally {
    if (temp) await rm(temp,{recursive:true,force:true,maxRetries:3}).catch(()=>{})
  }
}
