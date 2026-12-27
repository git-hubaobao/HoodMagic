import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeToolReceipt } from '../../shared/creative/tools'
import type { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { createControlledGenerationArtifactPathResolver } from '../features/generation/sqlite/ControlledGenerationArtifactPathResolver'
import { withContentPublication } from '../persistence/ContentPublicationGate'
import { readDirectorExportSnapshot } from '../workbench/director/readDirectorExportSnapshot'
import { managedContentUrl } from '../workbench/library/ManagedContentStore'
import type { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import type { CanvasProductionJob, CanvasProductionOutput } from '../workflows/CanvasProductionPlan'
import type { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { KnownToolRejectionError } from './CreativeToolRejection'
import type { CreativeDeliveryProof } from './tools/CreativeDeliveryVerifier'

type Ports = {
  library: WorkbenchLibraryService; projects: CreativeProjectService
  host: Pick<GenerationRuntimeHost,'getArtifact'> & {queries: Pick<GenerationRuntimeHost['queries'],'requireRun'>}
  animation: Pick<AnimationApi,'renders'>
}
function invalid(): never {
  throw new KnownToolRejectionError('production_input_changed', 'The approved source or original changed. Read the upstream delivery before retrying.')
}

/** Resolve each collected original by its producing operation, never a URL or a
 * filename supplied by a worker. Only consuming image/edit nodes need a local placement. */
export function createProductionMediaAdapter({library, projects, host, animation}: Ports) {
  const directory = library.managed.dataDirectory
  const resolvePath = createControlledGenerationArtifactPathResolver(directory)
  const store = projects.store
  async function prepare(job: CanvasProductionJob, input: CanvasProductionOutput): Promise<CanvasProductionOutput> {
    const {ref,port,artifactId,contentHash,workId} = input
    if (port !== 'image' && port !== 'video' && port !== 'audio') return input
    if (!artifactId || !contentHash || !/^[a-f0-9]{64}$/u.test(contentHash) || !workId ||
        library.managed.store !== store || job.role === 'photocraft' && port !== 'image') invalid()
    const operation = async (key:string) => {
      const row = await projects.get('operation',key)
      const receipt = row?.value.receipt as CreativeToolReceipt|undefined
      if (row?.projectId!==job.projectId || row.value.phase!=='completed' || !receipt || receipt.operationId!==key ||
          receipt.sessionId!==job.sessionId || receipt.projectId!==job.projectId || receipt.workItemId!==workId) invalid()
      return receipt
    }
    const collected = await operation(input.operationId)
    if (collected.phase !== 'completed' || !collected.artifacts.some(item => creativeFingerprint(item)===creativeFingerprint(ref))) invalid()
    if (ref.kind==='library_entry') {
      const result = collected.result as Record<string,unknown>
      if (!['photocraft_publish','editing_render'].includes(collected.tool) || result.entryId!==ref.id || result.placementId!==ref.parentId ||
          result.contentId!==artifactId || result.sha256!==contentHash || !ref.parentId || ref.revision===undefined || input.placementRevision===undefined) invalid()
      const {stored} = await library.sources.requireSelection(ref.id,ref.parentId,ref.revision,input.placementRevision)
      if (stored.entry.source.kind!=='managed_file' || stored.entry.source.fileId!==artifactId) invalid()
      const {content}=await library.managed.resolve(artifactId)
      if (content.sha256!==contentHash || content.contentKind!==port) invalid()
      return input
    }
    const proof = collected.result as {sourceOperationId:string; sourceTool:string; proofs:CreativeDeliveryProof[]}
    if (collected.tool!=='delivery_collect' || !proof.proofs.some(p=>p.state==='completed' &&
        creativeFingerprint(p.ref)===creativeFingerprint(ref) && p.originals?.some(o=>o.id===artifactId && o.sha256===contentHash))) invalid()
    const source = await operation(proof.sourceOperationId)
    if (source.tool!==proof.sourceTool || !['accepted','completed','waiting'].includes(source.phase)) invalid()
    const result = source.result as Record<string,unknown>
    let contentId: string
    if (ref.kind==='generation_run' && source.tool==='canvas_generate') {
      const run = await host.queries.requireRun(ref.id)
      if (run.status!=='succeeded' || run.id!==ref.id || run.commandId!==source.operationId || run.workflowId!==job.workflowId ||
          run.nodeId!==input.nodeId || run.mediaKind!==port || !run.artifactIds.includes(artifactId)) invalid()
      const artifact = await host.getArtifact(job.workflowId, run.id, artifactId)
      if (!artifact || artifact.id!==artifactId || artifact.workflowId!==job.workflowId || artifact.runId!==run.id ||
          artifact.nodeId!==input.nodeId || artifact.mediaKind!==port || artifact.availability!=='available' ||
          artifact.contentIdentity.replace(/^sha256:/u,'')!==contentHash) invalid()
      const path = await resolvePath(artifact)
      if (!path) invalid()
      const extension = /[.]([a-z0-9]{1,12})$/iu.exec(path)?.[1]?.toLowerCase()
      if (!extension) invalid()
      const {content}=await library.managed.importFile(path,{expectedKind:port,
        expectedId:contentHash+'.'+(extension==='jpeg'?'jpg':extension),ownerOperationId:'canvas-original-'+creativeFingerprint(input),
        originalName:'Canvas '+input.nodeId.slice(0,48).replace(/[^a-z0-9_-]/giu,'-')+'.'+extension})
      contentId=content.id
    } else if (ref.kind==='director_export' && source.tool==='director_render') {
      const output = (await readDirectorExportSnapshot(store,ref.id)).export
      if (result.id!==ref.id || output.state!=='completed' || output.sceneId!==result.sceneId || output.contentId!==artifactId) invalid()
      contentId=artifactId
    } else if (ref.kind==='animation' && source.tool==='animation_render') {
      const render = (await animation.renders(ref.id)).find(r=>r.id===result.id)
      if (!render || render.state!=='succeeded' || render.animationId!==ref.id || render.sourceRevision!==ref.revision ||
          !render.entryId || render.contentId!==artifactId) invalid()
      contentId=artifactId
    } else return invalid()
    const {content} = await library.managed.resolve(contentId)
    if (content.sha256!==contentHash || content.contentKind!==port) invalid()
    const sourceRef={kind:'managed_file' as const,fileId:content.id}
    let stored=await store.workbench({type:'findSource',input:{source:sourceRef}})
    if (!stored) {
      const entries=await store.workbench({type:'syncSources',input:{sources:[{
        creativeOutput:true,source:sourceRef,contentKind:port,title:content.originalName,createdAt:content.createdAt,
        metadata:{availability:'available',mimeType:content.mimeType,sizeBytes:content.sizeBytes,previewUrl:managedContentUrl(content.id)},
        placements:[{scope:{kind:'local'},folderId:null}],
      }]}})
      stored=entries[0]
      library.notifyContentPublished()
    }
    const local=stored?.placements.find(p=>p.scope.kind==='local' && !p.deletedAt)
    if (!stored || !local || stored.entry.source.kind!=='managed_file' || stored.entry.source.fileId!==contentId) invalid()
    return {...input,artifactId:contentId,placementRevision:local.revision,
      ref:{kind:'library_entry',id:stored.entry.id,parentId:local.id,revision:stored.entry.revision}}
  }
  return async (job:CanvasProductionJob):Promise<CanvasProductionJob> => {
    if (!['editing','photocraft'].includes(job.role) || !job.inputs.some(i=>['image','video','audio'].includes(i.port))) return job
    await projects.requireProject(job.projectId)
    await projects.assertTask(job.projectId,job.boardId)
    if ((await projects.session(job.sessionId)).projectId!==job.projectId) invalid()
    await library.initialize()
    return withContentPublication(directory,async()=>{
      const inputs:CanvasProductionOutput[]=[]
      for (const input of job.inputs) inputs.push(await prepare(job,input))
      return {...job,inputs}
    })
  }
}
