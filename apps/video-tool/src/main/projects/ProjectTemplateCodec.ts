import { exampleLibrary, verifiedExamples } from './ProjectTemplateExamples'
import {assertTemplatePlugins} from './files/ProjectTemplatePluginValidation'
import {randomUUID} from 'node:crypto'
import {creativeFingerprint} from '../creative/CreativeStore'
import type {CreativeArchivePayload} from '../creative/CreativeArchiveModel'
import {assemblePortableProject} from '../workbench/projects/PortableProjectAssembly'
import {readStagedProjectJson, type StagedProjectContainer} from '../workbench/projects/ProjectContainerReader'
import type {ProjectWriteEntry} from '../workbench/projects/ProjectContainerWriter'
import {assembleCheckpoint, jsonEntry, subContainer, verifyProject, type ProjectCapture, type ProjectFileManifest} from './files/ProjectFileModel'
import {assertTemplateBoard,projectTemplateBoards} from './files/ProjectTemplateBoards'
import {projectTemplatePlugins} from './files/ProjectTemplatePlugins'
import type {ProjectTemplateSummary} from '../../shared/creative/projectTemplate'

// A template is not a renamed project. Only the nested, verified v2 document
// uses the project codec. Nothing from the source runtime is resumable.
const invalid = () => new Error('Invalid or unsafe project template.')
export const templateLimits = {totalBytes:128*1024**2,archiveBytes:140*1024**2}
function templateText(value:string) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || /\p{Cc}/u.test(value)) throw invalid()
  return value.trim()
}
function assertPortable(value: unknown, depth=0) {
  if (depth>100) throw invalid()
  if (typeof value==='string' && /(?:\bBearer\s+\S{8,}|\bsk-[a-z0-9_-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:api[_-]?key|access_token|authorization|password)\s*[:=]\s*\S+|^(?:file:\/\/|[a-z]:[\\/]|\\\\))/iu.test(value)) throw invalid()
  if (!value || typeof value!=='object') return
  for (const [key,item] of Object.entries(value)) {
    if (item==='' && ['providerProfileId','modelConfigId','voiceId'].includes(key)) continue
    if (/^(?:__proto__|constructor|prototype|api_?key|credentials?|token|accessToken|refreshToken|privateKey|secret|password|authorization|runtimeSessionId|profileDirectory|filePath|baseUrl|providerConnectionId|grants?|permissions|commandId|operationId|providerProfileId|voiceId|modelConfigId|queue|lease)$/iu.test(key)) throw invalid()
    assertPortable(item, depth+1)
  }
}
function structure(p:CreativeArchivePayload,title:string,createdAt:string,storyboards:CreativeArchivePayload['storyboards']):CreativeArchivePayload {
  const projectId=p.project.sourceId
  return {version:1,project:{sourceId:projectId,title:templateText(title),brief:p.project.brief,creationMode:'canvas'},
    sessions:p.sessions.map(({id,value})=>({id,kind:'session',projectId,revision:1,createdAt,updatedAt:createdAt,
      value:{title:templateText(value.title),workspaceId:value.workspaceId,role:'primary',draft:'',messages:[]}})),
    tasks:p.tasks.map(t=>{
      const sessionId=(t as {sessionId?:string}).sessionId
      return {id:t.id,workspaceItemId:t.workspaceItemId,kind:'canvas',title:templateText(t.title),sortOrder:t.sortOrder,
        canvasPath:t.canvasPath!,sourceWorkflowId:t.sourceWorkflowId!,...(sessionId?{sessionId}:{})}
    }),
    library:{entries:[],placements:[],folders:[]},storyboards,links:[],documents:[],workHistory:[],animations:[],directors:[],originals:[]}
}
export async function freshTemplateProject(capture:ProjectCapture) {
  const result = await assembleCheckpoint(capture,true,async()=>{throw invalid()})
  const manifest:ProjectFileManifest={format:'hoodmagic-creative',version:2,projectSchema:1,projectId:result.payload.project.sourceId,
    generation:1,fileId:randomUUID(),packageId:randomUUID(),createdAt:new Date().toISOString(),
    files:result.entries.map(({path,sizeBytes,sha256})=>({path,sizeBytes,sha256}))}
  return [...result.entries,jsonEntry('manifest.json',manifest)]
}
export async function templateEntries(source:ProjectCapture,title:string,examples:Parameters<typeof exampleLibrary>[0]=[]) {
  const plugins=await projectTemplatePlugins(source)
  const plan=await projectTemplateBoards(source,plugins)
  const createdAt=new Date().toISOString()
  const samples=exampleLibrary(examples,createdAt)
  const payload={...structure(source.payload,title,createdAt,plugins.storyboards),...samples.payload}
  const capture:ProjectCapture={payload,boards:plan.boards,entries:samples.entries,directors:plugins.directors,animations:plugins.animations,edits:plugins.edits}
  const entries=await freshTemplateProject(capture)
  const meta={format:'hoodmagic-template',version:1,createdAt,missing:[...plugins.missing,...plan.missing],project:entries.at(-1)!.sha256}
  return [jsonEntry('manifest.json',meta),...entries.map(e=>({...e,path:`project/${e.path}`}))]
}

export async function verifyTemplate(stage:StagedProjectContainer) {
  if (stage.format!=='zip') throw invalid()
  const meta=await readStagedProjectJson(stage,'manifest.json') as {format:string;version:number;createdAt:string;missing:string[];project:string}
  const project=subContainer(stage,'project')
  if (!meta || meta.format!=='hoodmagic-template'||meta.version!==1||Object.keys(meta).length!==5||
      typeof meta.createdAt!=='string'||new Date(meta.createdAt).toISOString()!==meta.createdAt||
      !Array.isArray(meta.missing)||meta.missing.length>10000||meta.missing.some(item=>typeof item!=='string'||item.length>1000)||
      project.files.size+1!==stage.files.size||project.files.get('manifest.json')?.sha256!==meta.project) throw invalid()
  for (const file of stage.files.values()) {
    if (/^project\/blobs\/[a-f0-9]{64}\.png$/u.test(file.path)) continue
    if (!file.path.endsWith('.json')) throw invalid()
    assertPortable(await readStagedProjectJson(stage,file.path))
  }
  const {payload,boards,edits,animations,directors}=await verifyProject(project)
  assertTemplatePlugins({storyboards:payload.storyboards,edits,directors,animations})
  const samples=await verifiedExamples(project,payload,meta.createdAt)
  const rebuilt={...structure(payload,payload.project.title,meta.createdAt,payload.storyboards),...samples.payload}
  if (creativeFingerprint(rebuilt)!==creativeFingerprint(payload)||animations.renders.length||animations.tombstones.length||
      animations.documents.some(d=>d.revision!==1||d.deletedAt)||directors.outputs.length||
      directors.scenes.some(d=>d.scene.revision!==1||d.scene.deletedAt||d.recoveries.length||d.preview)||
      edits.projects.some(e=>e.operations.length||e.undo.length||e.redo.length)||edits.backups.length) throw invalid()
  const capture:ProjectCapture={payload:rebuilt,entries:samples.entries,edits,animations,directors,boards:new Map()}
  for (const [id,bundle] of boards) {
    assertTemplateBoard(id,bundle,{edits,storyboards:payload.storyboards})
    capture.boards.set(id,assemblePortableProject(bundle,[]))
  }
  const summary:ProjectTemplateSummary={id:stage.files.get('manifest.json')!.sha256,title:payload.project.title,createdAt:meta.createdAt,
    ...(samples.entries.length?{examples:samples.entries.length}:{}),boards:boards.size,documents:payload.storyboards.books.length+directors.scenes.length+animations.documents.length+edits.projects.length,missing:meta.missing}
  const entries:ProjectWriteEntry[]=[...stage.files.values()].map(({path,sizeBytes,sha256,filePath})=>({path,sizeBytes,sha256,source:{kind:'file',filePath}}))
  return {capture,summary,entries}
}
