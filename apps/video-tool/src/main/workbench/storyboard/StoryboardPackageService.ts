import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { StoryboardApi } from '../../../shared/workbench/storyboardContracts'
import type { PortableStoryboardDocument } from '../../../shared/workbench/portableStoryboard'
import { storyboardBoolean, storyboardIdentity, storyboardRecord, StoryboardInputError } from '../../../shared/workbench/storyboardValidation'
import { parseImportedResultContent } from '../../../shared/workbench/importedResults'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import type { WorkbenchLibraryService } from '../library/WorkbenchLibraryService'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import { stageProjectContainer, readStagedProjectJson } from '../projects/ProjectContainerReader'
import { writeProjectContainer, type ProjectWriteEntry } from '../projects/ProjectContainerWriter'
import { allocateStoryboardIdentities, parsePortableStoryboard, remapPortableStoryboard, sanitizePortableStoryboard } from './StoryboardPortable'
import { StoryboardDirectorPackage } from './StoryboardDirectorPackage'
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const jsonEntry = (path: string, value: unknown): ProjectWriteEntry => { const bytes = Buffer.from(JSON.stringify(value), 'utf8'); return { path, sizeBytes: bytes.length, sha256: digest(bytes), source: {kind:'bytes',bytes} } }
function fail(): never { throw new StoryboardInputError('storyboard_package_invalid', 'The storyboard package is incomplete, modified or unsupported.') }
/** Native selection only. Renderer never supplies a path, archive payload or publication identity. */
export class StoryboardPackageService {
  private readonly pending = new Map<string, {fingerprint:string; task:Promise<unknown>}>()
  constructor(private readonly store: WorkbenchStorePort, private readonly library: WorkbenchLibraryService) {}
  readonly export: StoryboardApi['exportStoryboardPackage'] = request => {
    storyboardRecord(request,['commandId','bookId','includeHistory'])
    const commandId=storyboardIdentity(request.commandId),bookId=storyboardIdentity(request.bookId),includeHistory=storyboardBoolean(request.includeHistory)
    return this.once(commandId,workbenchFingerprint(request),async()=>{
      await this.library.initialize()
      const captured=await this.store.workbench({type:'captureStoryboardPortable',input:{bookIds:[bookId],includeHistory}})
      const directorPackage=new StoryboardDirectorPackage(this.store,this.library.managed)
      const packaged=await directorPackage.capture(sanitizePortableStoryboard(captured))
      let document=packaged.document
      const entries:ProjectWriteEntry[]=[...packaged.entries]
      for(const raw of document.contents) {
        const content=parseImportedResultContent(raw)
        if(content.kind==='missing') continue
        const capturedEntry=entries.find(entry=>entry.path==='originals/'+content.contentId)
        if(capturedEntry) { if(capturedEntry.sha256!==content.sha256||capturedEntry.sizeBytes!==content.sizeBytes)fail();continue }
        const original=await this.library.managed.resolve(content.contentId).catch((error:unknown)=>{
          const code=error && typeof error==='object' && 'code' in error ? error.code : undefined
          if(code!=='ENOENT'&&code!=='content_missing')throw error
          document={...document,contents:document.contents.map(item=>item.kind==='managed'&&item.contentId===content.contentId?{kind:'missing' as const,dependencyId:content.contentId,label:'Missing original '+content.contentId}:item)}
          return undefined
        })
        if(!original)continue
        if(original.content.sha256!==content.sha256 || original.content.sizeBytes!==content.sizeBytes || original.content.mimeType!==content.mimeType) fail()
        entries.push({path:'originals/'+content.contentId,sha256:content.sha256,sizeBytes:content.sizeBytes,source:{kind:'file',filePath:original.filePath}})
      }
      entries.push(jsonEntry('document.json',document))
      if(packaged.director.inputs.length)entries.push(jsonEntry('director.json',packaged.director))
      const manifest={format:'hoodmagic-storyboard',formatVersion:1,packageId:'sb-package-'+workbenchFingerprint(commandId),createdAt:new Date().toISOString(),files:entries.map(({path,sha256,sizeBytes})=>({path,sha256,sizeBytes}))}
      entries.push(jsonEntry('manifest.json',manifest))
      const selected=await this.library.dependencies.dialog.showSaveDialog({defaultPath:'Storyboard.hoodstoryboard',filters:[{name:'HoodMagic Storyboard',extensions:['hoodstoryboard']}]})
      if(selected.canceled||!selected.filePath)return undefined
      await writeProjectContainer({destination:selected.filePath,format:'zip',entries,protectedDataDirectory:this.library.dependencies.dataDirectory})
      return {exported:true as const}
    })
  }
  readonly import: StoryboardApi['importStoryboardPackage'] = request => {
    storyboardRecord(request,['commandId']); const commandId=storyboardIdentity(request.commandId)
    return this.once(commandId,workbenchFingerprint(request),async()=>{
      const previous=await this.store.workbench({type:'getStoryboardPortableImport',input:{operationId:commandId}})
      if(previous)return previous
      await this.library.initialize()
      const selected=await this.library.dependencies.dialog.showOpenDialog({properties:['openFile'],filters:[{name:'HoodMagic Storyboard',extensions:['hoodstoryboard']}]})
      if(selected.canceled||!selected.filePaths[0])return undefined
      const staged=await stageProjectContainer(selected.filePaths[0],join(this.library.dependencies.dataDirectory,'workbench','storyboard-import-staging'))
      try {
        const raw=await readStagedProjectJson(staged,'manifest.json')
        storyboardRecord(raw,['format','formatVersion','packageId','createdAt','files'])
        const manifest=raw as {format:unknown;formatVersion:unknown;packageId:unknown;createdAt:unknown;files:unknown}
        if(manifest.format!=='hoodmagic-storyboard'||manifest.formatVersion!==1||!Array.isArray(manifest.files)||manifest.files.length>10000)fail()
        storyboardIdentity(manifest.packageId)
        if(typeof manifest.createdAt!=='string'||!Number.isFinite(Date.parse(manifest.createdAt)))fail()
        const expected=new Set<string>()
        for(const rawFile of manifest.files) {
          storyboardRecord(rawFile,['path','sha256','sizeBytes'])
          const file=rawFile as {path:unknown;sha256:unknown;sizeBytes:unknown}
          if(typeof file.path!=='string'||(file.path!=='document.json'&&file.path!=='director.json'&&!/^originals\/[a-f0-9]{64}\.[a-z0-9]{1,12}$/.test(file.path))||expected.has(file.path))fail()
          const actual=staged.files.get(file.path)
          if(!actual||actual.sha256!==file.sha256||actual.sizeBytes!==file.sizeBytes)fail()
          expected.add(file.path)
        }
        if(!expected.has('document.json')||staged.files.size!==expected.size+1)fail()
        const document=parsePortableStoryboard(await readStagedProjectJson(staged,'document.json'))
        const directorPackage=new StoryboardDirectorPackage(this.store,this.library.managed)
        const director=expected.has('director.json')?await readStagedProjectJson(staged,'director.json'):{version:1,inputs:[]}
        const sourceBundle=await directorPackage.inspect(document,director,staged)
        const referenced=new Set(['document.json',...(expected.has('director.json')?['director.json']:[])])
        for(const rawContent of document.contents) {
          const content=parseImportedResultContent(rawContent)
          if(content.kind==='missing')continue
          const path='originals/'+content.contentId, file=staged.files.get(path)
          if(!expected.has(path)||!file||file.sha256!==content.sha256||file.sizeBytes!==content.sizeBytes)fail()
          referenced.add(path)
        }
        if(referenced.size!==expected.size)fail()
        // All archive and document validation precedes publishing any original.
        for(const content of document.contents)if(content.kind==='managed') {
          const file=staged.files.get('originals/'+content.contentId)!
          const imported=await this.library.managed.importFile(file.filePath,{ownerOperationId:'storyboard-package:'+workbenchFingerprint(commandId),originalName:content.contentId,preserveUndecodable:true})
          if(imported.content.id!==content.contentId||imported.content.sha256!==content.sha256||imported.content.sizeBytes!==content.sizeBytes||imported.content.mimeType!==content.mimeType)fail()
        }
        let sequence=0
        const identities=allocateStoryboardIdentities(document,()=> 'sb-import-'+createHash('sha256').update(commandId+':'+ ++sequence).digest('hex'))
        const remapped:PortableStoryboardDocument=remapPortableStoryboard(document,identities)
        await directorPackage.install(sourceBundle,identities)
        return await this.store.workbench({type:'importStoryboardPortable',input:{operationId:commandId,document:remapped}})
      } finally { await staged.dispose() }
    })
  }
  private once<T>(id:string,fingerprint:string,action:()=>Promise<T>):Promise<T> {
    const previous=this.pending.get(id)
    if(previous) { if(previous.fingerprint!==fingerprint)throw new StoryboardInputError('storyboard_command_conflict','The package command already has different input.');return previous.task as Promise<T> }
    const task=action();this.pending.set(id,{fingerprint,task})
    void task.catch(()=>{if(this.pending.get(id)?.task===task)this.pending.delete(id)})
    return task
  }
}
