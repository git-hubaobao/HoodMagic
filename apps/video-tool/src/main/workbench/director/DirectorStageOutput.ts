import { link, lstat, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { VideoToolData } from '@hoodmagic/storage'
import type { AssetItem, WorkflowDocument, WorkflowNode } from '@hoodmagic/video-core'
import type { DirectorStageRequest, DirectorStageReceipt } from '../../../shared/workbench/director'
import { directorOperationId, directorRecord, directorRevision, DirectorInputError } from '../../../shared/workbench/directorValidation'
import { libraryIdentity } from '../../../shared/workbench/libraryValidation'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { DirectorReferenceDependencies } from './DirectorReferenceService'

function reject(): never {
  throw new DirectorInputError('director_target_invalid', 'The stage, output or Canvas no longer matches the captured command.')
}
export function parseStageRequest(input: DirectorStageRequest) {
  const v = directorRecord(input, ['action','workspaceItemId','stageId','exportId','port','expectedGraphRevision'])
  if (!['lookup','publish'].includes(input.action) || !['motion_video','camera_frame'].includes(input.port)) reject()
  const scope = {workspaceItemId: libraryIdentity(v.workspaceItemId), stageId: libraryIdentity(v.stageId),
    exportId: directorOperationId(v.exportId)}
  return {...scope, action: input.action, port: input.port, expectedGraphRevision:directorRevision(v.expectedGraphRevision),
    commandId:'director-stage:' + workbenchFingerprint(scope)}
}

// Canvas requires flat local-assets paths. Link the verified file without copying or overwriting any bytes.
async function linkOriginal(root: string, name: string, source: string) {
  const dir = join(root,'local-assets')
  await mkdir(dir,{recursive:true})
  const parent = await lstat(dir)
  if (!parent.isDirectory() || parent.isSymbolicLink()) reject()
  const path = join(dir,name)
  try { await link(source,path) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const [a,b] = await Promise.all([lstat(source,{bigint:true}),lstat(path,{bigint:true})])
  if (!a.isFile() || !b.isFile() || a.dev !== b.dev || !a.ino || a.ino !== b.ino) reject()
  return path
}

export async function publishDirectorStage(d: DirectorReferenceDependencies, req: ReturnType<typeof parseStageRequest>,
  graph: WorkflowDocument, register: (data:VideoToolData, asset:AssetItem)=>VideoToolData): Promise<DirectorStageReceipt|null> {
  const {workspaceItemId,stageId,exportId,port,commandId,expectedGraphRevision} = req
  const stage = graph.nodes.find(n=>n.id===stageId)
  if (stage?.type !== 'director_stage') return reject()
  const output = await d.store.workbench({type:'getDirectorOutput',input:{exportId}})
  const s = output?.snapshot
  if (!output || !s || s.sceneId !== stage.data.documentId || s.kind !== (port==='motion_video'?'video':'image')) return reject()
  const fingerprint = workbenchFingerprint({workspaceItemId,stageId,exportId,port,workflowId:graph.id,contentId:output.contentId})
  const previous = await d.store.workbench({type:'getOperation',input:{id:commandId}})
  const draftId = 'stage-output-'+fingerprint.slice(0,32)
  const assetId = 'artifact-'+workbenchFingerprint({exportId,contentId:output.contentId}).slice(0,32)
  const receipt = (nodeId:string,graphRevision:number) => ({operationId:commandId,workspaceItemId,stageId,exportId,nodeId,assetId,graphRevision})
  if (previous) {
    if (previous.kind !== 'director_reference' || previous.fingerprint !== fingerprint) reject()
    if (previous.state === 'stage_done') {
      const r = previous.publicResult as DirectorStageReceipt
      if (!r?.nodeId || workbenchFingerprint(r)!==workbenchFingerprint(receipt(r.nodeId,r.graphRevision))) reject()
      return r
    }
    const applied = graph.appliedCanvasCommands?.find(c=>c.commandId===commandId)
    const nodeId = applied?.nodeIdentityAssignments?.find(n=>n.draftNodeId===draftId)?.permanentNodeId
    if (applied && nodeId) return receipt(nodeId,applied.graphRevision)
    if (previous.state!=='stage_pending' || (previous.privateData as {revision:number}).revision!==expectedGraphRevision) reject()
  }
  if (req.action==='lookup') return null
  if (graph.revision!==expectedGraphRevision) throw new DirectorInputError('director_target_revision_conflict','Canvas changed.')
  await d.library.initialize()
  const original = await d.library.managed.resolve(output.contentId)
  if (original.content.contentKind!==s.kind || original.content.id!==output.contentId) reject()
  const video = s.kind==='video'
  const fileName = assetId+(video?'.mp4':'.png')
  const url = (video?'hoodmagic-media':'hoodmagic-image')+'://artifact/'+assetId
  const localFilePath = await linkOriginal(d.dataDirectory,fileName,original.filePath)
  const {width,height,sceneId,shotId,cameraId} = s
  const durationSeconds = video?s.frameCount/s.spec.fps:0
  const {sha256:contentHash,sizeBytes,mimeType} = original.content
  const name = s.scene.title
  const asset: AssetItem = {id:assetId,name,assetType:video?'Video':'Image',sourceType:'local_file',libraryKind:'local',
    status:'Active',assetUrl:url,url,localFilePath,fileName,mimeType,contentHash,sizeBytes,width,height,directorExportId:exportId,
    createdAt:output.createdAt,updatedAt:output.createdAt,
    directorStage:{sourceKind:'director_stage',sceneId,shotId,cameraId,sourceRevision:s.sceneRevision,exportId,
      contentId:output.contentId,mediaType:s.kind,width,height,durationSeconds,contentHash,previewUrl:url},
    videoInputMediaFacts:{mimeType,sizeBytes,width,height,...(video?{durationSeconds,framesPerSecond:s.spec.fps,codec:'avc1'}:{})}}
  const op = previous ?? await d.store.workbench({type:'beginOperation',input:{id:commandId,kind:'director_reference',
    fingerprint,state:'stage_pending',privateData:{revision:expectedGraphRevision},publicResult:{}}})
  await d.transactData(data=>{
    if (!data.workspaceItems.some(i=>i.kind==='canvas' && i.id===workspaceItemId && i.workflowOwnerId===graph.projectId)) reject()
    return register(data,asset)
  })
  const node:WorkflowNode = {id:draftId,type:video?'video_asset':'image_asset',
    position:{x:stage.position.x+420,y:stage.position.y+graph.nodes.filter(n=>n.position.x===stage.position.x+420).length*360},
    data:{assetId,assetUrl:url,previewUrl:url,name,status:'Active',namespace:'hoodmagic',width,height}}
  const result = await d.applyCommand({workflowId:graph.id,commandId,expectedGraphRevision,operations:[{type:'add_nodes',nodes:[node]}]})
  const nodeId = result.nodeIdentityAssignments.find(a=>a.draftNodeId===draftId)?.permanentNodeId
  if (!nodeId || result.commandId!==commandId || result.workflow.id!==graph.id ||
      !result.workflow.nodes.some(n=>n.id===nodeId && n.type===node.type && 'assetId' in n.data && n.data.assetId===assetId)) return reject()
  const saved = receipt(nodeId,result.graphRevision)
  await d.store.workbench({type:'updateOperation',input:{id:commandId,expectedRevision:op.revision,state:'stage_done',
    privateData:op.privateData,publicResult:saved}})
  d.library.notifyContentPublished()
  return saved
}
