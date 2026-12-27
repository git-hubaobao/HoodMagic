import { randomUUID } from 'node:crypto'
import { lstat, readdir, realpath } from 'node:fs/promises'
import { basename, isAbsolute, relative, resolve, sep } from 'node:path'
import type { CreativeProjectService } from './CreativeProjectService'

export const isWithinDirectory=(root:string,path:string):boolean=>{const r=relative(root,path);return !r||!isAbsolute(r)&&r!=='..'&&!r.startsWith(`..${sep}`)}
/** Paths are granted by the native picker, never by model text or imported history. */
export class CreativeDirectoryGrants {
  constructor(private projects:CreativeProjectService, private readonly protectedRoots: readonly string[] = []){}
  private protected(path: string) { return this.protectedRoots.some(root => isWithinDirectory(root, path)) }
  async grant(input:{operationId:string;projectId:string;directory:string}){
    await this.projects.requireProject(input.projectId)
    const replay=await this.projects.replay(input.operationId,input);if(replay)return replay.result
    const directory=await realpath(input.directory),stat=await lstat(input.directory)
    if(this.protected(directory)||!stat.isDirectory()||stat.isSymbolicLink())throw new Error('Choose an ordinary local directory.')
    const grantId=`directory-grant-${randomUUID()}`,name=basename(directory)
    return this.projects.commit(input.operationId,input,[{kind:'settings',id:grantId,projectId:input.projectId,expectedRevision:0,value:{kind:'directory_grant',active:true,directory,name}}],{grantId,name})
  }
  async list(projectId:string){await this.projects.requireProject(projectId,false);return(await this.projects.list('settings',projectId)).filter(r=>r.value.kind==='directory_grant').map(r=>({id:r.id,revision:r.revision,name:String(r.value.name),active:r.value.active===true}))}
  async revoke(input:{operationId:string;projectId:string;grantId:string;expectedRevision:number}){
    const grant=await this.projects.get('settings',input.grantId)
    if(!grant||grant.projectId!==input.projectId||grant.value.kind!=='directory_grant')throw new Error('Directory permission not found.')
    return this.projects.commit(input.operationId,input,[{kind:'settings',id:grant.id,projectId:input.projectId,expectedRevision:input.expectedRevision,value:{...grant.value,active:false}}],{grantId:grant.id,active:false})
  }
  async resolve(projectId:string,grantId:string,relativePath:string){
    await this.projects.requireProject(projectId)
    const grant=await this.projects.get('settings',grantId)
    if(!grant||grant.projectId!==projectId||grant.value.kind!=='directory_grant'||grant.value.active!==true)throw new Error('Directory permission is unavailable.')
    if(typeof relativePath!=='string'||relativePath.includes('\0')||isAbsolute(relativePath))throw new Error('Only granted relative paths are accepted.')
    const root=await realpath(String(grant.value.directory)),path=resolve(root,relativePath)
    const canonical=await realpath(path)
    if(this.protected(canonical)||this.protected(path)||!isWithinDirectory(root,path)||!isWithinDirectory(root,canonical)||(await lstat(path)).isSymbolicLink())throw new Error('Path is outside the granted directory.')
    return path
  }
  async entries(input:{projectId:string;grantId:string;directory?:string;after?:string;limit?:number}){
    const directory=input.directory??'',path=await this.resolve(input.projectId,input.grantId,directory)
    if(!(await lstat(path)).isDirectory())throw new Error('The requested path is not a directory.')
    const limit=Math.max(1,Math.min(100,input.limit??50)),all=(await readdir(path,{withFileTypes:true})).filter(e=>!this.protected(resolve(path,e.name))&&!e.isSymbolicLink()&&(e.isFile()||e.isDirectory())&&(!input.after||e.name.localeCompare(input.after)>0)).sort((a,b)=>a.name.localeCompare(b.name))
    const entries=[]
    for(const entry of all.slice(0,limit)){const rel=[directory.replaceAll('\\','/').replace(/\/$/,''),entry.name].filter(Boolean).join('/');await this.resolve(input.projectId,input.grantId,rel);const stat=await lstat(resolve(path,entry.name));entries.push({name:entry.name,relativePath:rel,kind:entry.isDirectory()?'directory':'file',sizeBytes:stat.size})}
    return {grantId:input.grantId,directory,entries,...(all.length>limit?{next:entries.at(-1)!.name}:{})}
  }
}
