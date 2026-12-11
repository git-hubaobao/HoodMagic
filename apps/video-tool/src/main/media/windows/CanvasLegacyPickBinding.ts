import { lstat } from 'node:fs/promises'
import { sha256LocalFile } from '../../assets/LocalAssetUploadByteVerification'
import { createHash } from 'node:crypto'
import type { AssetItem, WorkflowDocument, WorkflowNode, WorkflowEdgeBinding } from '@hoodmagic/video-core'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { createCanvasMediaSourceResolver } from './CanvasMediaWindowSource'
import { canvasMediaFail as fail } from './CanvasMediaWindowService'
import { canvasMediaIdentifier, type CanvasNodePickBindingRequest, type CanvasMediaSource } from '../../../shared/ipc/canvasMediaWindow'

const legacyIdentity = (workflow: WorkflowDocument, node: WorkflowNode, hash: string) => `canvas-result-${createHash('sha256').update(JSON.stringify([workflow.projectId, workflow.id, node.id, node.type, 'source' in node.data ? node.data.source : null, hash])).digest('hex')}`
export const ownsRetainedLegacyPick = (workflow: WorkflowDocument, node: WorkflowNode, asset: AssetItem, workspaceItemId = workflow.projectId): boolean =>
  (node.type === 'video_result' || node.type === 'image_result' && 'snapshot' in node.data) &&
  !!asset.contentHash && asset.id === legacyIdentity(workflow, node, asset.contentHash) &&
  asset.localAssetOwner?.kind === 'canvas_input' && asset.localAssetOwner.workspaceItemId === workspaceItemId &&
  asset.localAssetOwner.operationId === asset.id && asset.localAssetOwner.dependencyKey === `sha256:${asset.contentHash}`

/** Converts verified legacy identity to retained input; does not mutate any graph. */
export function createLegacyCanvasPickBinding(core: MainCoreRuntime, workflows: MainWorkflowRuntime) {
 const resolve = createCanvasMediaSourceResolver({core,workflows})
 return async (raw: unknown): Promise<WorkflowEdgeBinding> => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('Invalid Canvas media pick request.')
  const request=raw as CanvasNodePickBindingRequest
  if (Object.keys(request).some(key=>!['workspaceItemId','workflowId','nodeId','expectedGraphRevision'].includes(key)) ||
    ![request.workspaceItemId,request.workflowId,request.nodeId].every(canvasMediaIdentifier) || !Number.isSafeInteger(request.expectedGraphRevision)) return fail('Invalid Canvas media pick request.')
  const repository=workflows.getWorkflowRepository(),workflow=await repository.getWorkflow(request.workflowId)
  const initialData=await core.readVideoToolData(),items=initialData.workspaceItems.filter(item=>item.id===request.workspaceItemId),item=items[0]
  if(items.length!==1||item?.kind!=='canvas'||item.workflowOwnerId!==workflow.projectId||initialData.workspaceItems.filter(candidate=>candidate.kind==='canvas'&&candidate.workflowOwnerId===workflow.projectId).length!==1||workflow.revision!==request.expectedGraphRevision)return fail('The Canvas changed. Select the source again.')
  const node=workflow.nodes.find(item=>item.id===request.nodeId)
  let source: CanvasMediaSource
  if(node?.type==='image_result' && 'snapshot' in node.data)source={kind:'image_artifact',artifactId:node.data.snapshot.id}
  else if(node?.type==='video_result') {
   const identity=node.data.source
   const taskId=identity.kind==='video_task'?identity.taskId:(await repository.getRun(workflow.id,identity.runId)).taskId
   if(!taskId)return fail('The legacy video original is unavailable.')
   source={kind:'video_task',taskId}
  } else return fail('The selected node is not a legacy result.')
  const original=await resolve({...request,source,target:{kind:'derived'},initialMode:'preview'})
  const id=legacyIdentity(workflow,node,original.revision),data=await core.readVideoToolData()
  let asset=data.assetCache.items.find(item=>item.id===id)
  if(!asset){
   const retainedId=original.primarySource?.kind==='asset'?original.primarySource.assetId:undefined
   const retained=retainedId?data.assetCache.items.find(item=>item.id===retainedId):undefined
   let filePath=original.filePath
   if(original.kind==='image') {
    const binding=await core.getImageGenerationRuntime().persistInput({kind:'bytes',bytes:original.bytes!,expectedMimeType:original.mimeType!})
    filePath=(await core.resolveManagedImageInput(binding.inputId)).filePath
   }
   if(!filePath)return fail('The retained original is unavailable.')
   const now=new Date().toISOString()
   asset=await core.getLocalAssetUploadService().materializePromotedGenerationAsset({
    ...(retained??{}),id,name:original.title||'Canvas result',assetType:original.kind==='image'?'Image':'Video',status:'Active',libraryKind:'local',sourceType:'local_file',
    localAssetOwner:{kind:'canvas_input',workspaceItemId:request.workspaceItemId,operationId:id,dependencyKey:`sha256:${original.revision}`},
    localFilePath:filePath,assetUrl:`hoodmagic-media://artifact/${id}`,contentHash:original.revision,
    ...(original.mimeType?{mimeType:original.mimeType}:{}),...(original.bytes?{sizeBytes:original.bytes.byteLength}:{}),...(original.width?{width:original.width}:{}),...(original.height?{height:original.height}:{}),createdAt:now,updatedAt:now,
   })
  }
  const current=await repository.getWorkflow(workflow.id)
  if(current.revision!==workflow.revision || !current.nodes.some(item=>item.id===node.id && JSON.stringify(item)===JSON.stringify(node)))return fail('The Canvas changed. Select the source again.')
  if(!ownsRetainedLegacyPick(current,node,asset,request.workspaceItemId)||asset.status!=='Active'||!asset.localFilePath)return fail('The retained original identity is invalid.')
  const stored=await lstat(asset.localFilePath)
  if(!stored.isFile()||stored.isSymbolicLink()||await sha256LocalFile(asset.localFilePath,stored.size)!==original.revision)return fail('The retained original bytes changed.')
  return {mode:'asset',sourceNodeId:node.id,assetId:asset.id}
 }
}
