import {selectedExamples} from './ProjectTemplateExamples'
import {lstat, mkdir, readdir, realpath} from 'node:fs/promises'
import {extname, join} from 'node:path'
import type {Dialog} from 'electron'
import type {ProjectTemplateRequest,ProjectTemplateResult,ProjectTemplateSummary} from '../../shared/creative/projectTemplate'
import type {CreativeProjectArchive} from '../creative/CreativeProjectArchive'
import {creativeFingerprint} from '../creative/CreativeStore'
import {stageProjectContainer} from '../workbench/projects/ProjectContainerReader'
import {writeProjectContainer,type ProjectWriteEntry} from '../workbench/projects/ProjectContainerWriter'
import {pathInside} from '../workbench/projects/ProjectContainerPaths'
import {verifyProject} from './files/ProjectFileModel'
import {freshTemplateProject, templateEntries, templateLimits, verifyTemplate} from './ProjectTemplateCodec'
import {chooseCopyDestination} from './ProjectDomain'

type Template = Awaited<ReturnType<typeof verifyTemplate>>
type Options = {
  host:string; directory:string; projectId?:string; archive:Pick<CreativeProjectArchive,'templateCapture'>
  dialog:Pick<Dialog,'showSaveDialog'|'showOpenDialog'>; launch(file:string):Promise<void>
}
const filters=[{name:'HoodMagic',extensions:['hoodtemplate']}]
const idPattern=/^[0-9a-f]{64}$/u
const invalid = () => new Error('Choose a valid HoodMagic project template.')
function validate(r:ProjectTemplateRequest){
  if (r.type!=='projectTemplate'||!['list','import','save','instantiate','export'].includes(r.action)) throw invalid()
  const fields=['type','action']
  if (r.action!=='list') {
    fields.push('operationId')
    if(typeof r.operationId!=='string'||!/^[a-zA-Z0-9_-]{1,96}$/u.test(r.operationId)) throw invalid()
  }
  if(r.action==='save') {
    fields.push('title','chooseExamples')
    if(r.chooseExamples!==undefined&&r.chooseExamples!==true)throw invalid()
    if(typeof r.title!=='string'||!r.title.trim()||r.title.length>200) throw invalid()
  }
  if(r.action==='instantiate'||r.action==='export') {
    fields.push('id')
    if(typeof r.id!=='string'||!idPattern.test(r.id)) throw invalid()
  }
  if(Object.keys(r).some(k=>!fields.includes(k))) throw invalid()
}
/** Only sanitized, immutable templates are shared across profiles. No profile
 * paths or caller-selected filesystem paths cross the IPC boundary. */
export class ProjectTemplateLibrary {
  private readonly pending=new Map<string,{key:string;job:Promise<ProjectTemplateResult>}>()
  constructor(private readonly d:Options){}
  private async folder(){
    const root=await realpath(this.d.host), path=join(root,'project-templates')
    await mkdir(path,{recursive:true})
    const info=await lstat(path)
    if(!info.isDirectory()||info.isSymbolicLink()||await realpath(path)!==path) throw invalid()
    return path
  }
  private async read<T>(path:string, use:(entry:Template)=>Promise<T>){
    const info=await lstat(path)
    if(!info.isFile()||info.isSymbolicLink()) throw invalid()
    const stage=await stageProjectContainer(path,join(this.d.directory,'creative','template-staging'),{limits:templateLimits})
    try {return await use(await verifyTemplate(stage))} finally {await stage.dispose()}
  }
  private async list(){
    const folder=await this.folder(), templates:ProjectTemplateSummary[]=[]
    for(const file of await readdir(folder,{withFileTypes:true})) {
      if(!file.isFile()||!/^([0-9a-f]{64})\.hoodtemplate$/u.test(file.name))continue
      const summary=await this.read(join(folder,file.name),async t=>t.summary)
      if(file.name!==`${summary.id}.hoodtemplate`)throw invalid()
      templates.push(summary)
    }
    return templates.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))
  }
  private async publish(entries:ProjectWriteEntry[],external?:string) {
    const id=entries.find(e=>e.path==='manifest.json')?.sha256
    if(!id || !idPattern.test(id))throw invalid()
    const folder=await this.folder(), destination=external??join(folder,`${id}.hoodtemplate`)
    if(!external && await lstat(destination).catch((error:NodeJS.ErrnoException)=>{if(error.code!=='ENOENT')throw error;return null})) {
      await this.read(destination,async t=>{if(t.summary.id!==id)throw invalid()});return
    }
    await writeProjectContainer({destination,entries,format:'zip',createOnly:true,forceZip64:true,limits:templateLimits,
      protectedDataDirectory:external?this.d.host:join(this.d.host,'project-domains'),
      beforePublish:part=>this.read(part,async t=>{if(t.summary.id!==id)throw invalid()})})
  }
  async execute(r:ProjectTemplateRequest):Promise<ProjectTemplateResult> {
    validate(r)
    if(r.action==='list')return {templates:await this.list()}
    const key=creativeFingerprint(r), prior=this.pending.get(r.operationId)
    if(prior){if(prior.key!==key)throw invalid();return prior.job}
    const job=this.apply(r).finally(()=>this.pending.delete(r.operationId))
    this.pending.set(r.operationId,{key,job});return job
  }
  private async apply(r:Exclude<ProjectTemplateRequest,{action:'list'}>):Promise<ProjectTemplateResult> {
    const {host,dialog,projectId,archive}=this.d
    const cancelled=async()=>({cancelled:true,templates:await this.list()})
    if(r.action==='save') {
      if(!projectId)throw invalid()
      const choice=r.chooseExamples?await dialog.showOpenDialog({title:'选择模板公开示例 / Select public template samples',
        filters:[{name:'PNG / JPEG',extensions:['png','jpg','jpeg']}],properties:['openFile','multiSelections']}):undefined
      if(choice?.canceled)return cancelled()
      const examples=choice?await selectedExamples(host,choice.filePaths):[]
      await this.publish(await templateEntries(await archive.templateCapture(projectId),r.title,examples))
    } else if(r.action==='import') {
      const choice=await dialog.showOpenDialog({filters,properties:['openFile']})
      if(choice.canceled||!choice.filePaths[0])return cancelled()
      const file=choice.filePaths[0]
      if(extname(file).toLowerCase()!=='.hoodtemplate'||pathInside(await realpath(host),await realpath(file))) throw invalid()
      await this.read(file,t=>this.publish(t.entries))
    } else {
      const source=join(await this.folder(),`${r.id}.hoodtemplate`)
      return this.read(source,async t=>{
        if(t.summary.id!==r.id)throw invalid()
        if(r.action==='export') {
          const choice=await dialog.showSaveDialog({filters,defaultPath:'HoodMagic.hoodtemplate'})
          if(choice.canceled||!choice.filePath)return cancelled()
          if(extname(choice.filePath).toLowerCase()!=='.hoodtemplate')throw invalid()
          await this.publish(t.entries,choice.filePath)
        } else {
          const destination=await chooseCopyDestination(dialog,host)
          if(!destination)return cancelled()
          await writeProjectContainer({destination,format:'zip',createOnly:true,forceZip64:true,protectedDataDirectory:host,
            entries:await freshTemplateProject(t.capture),beforePublish:async part=>{
              const stage=await stageProjectContainer(part,join(this.d.directory,'creative','template-staging'),{limits:templateLimits})
              try {await verifyProject(stage)} finally {await stage.dispose()}
            }})
          await this.d.launch(destination)
        }
        return {templates:await this.list(),...(r.action==='instantiate'?{launched:true}:{})}
      })
    }
    return {templates:await this.list()}
  }
}
