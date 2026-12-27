import type { StoryboardPlanChoices, StoryboardPlanRequest } from '../../shared/creative/storyboardPlan'
import { readyCanvasModel } from '../../shared/nativeTools/canvasDefaults'
import { resolveCanvasIntentScope } from '../workflows/CanvasIntentScope'
import { resolveGenerationCatalogCapabilityForIdentity } from '../features/generation/GenerationCatalogCapabilityResolver'
import type { CreativeProjectService } from '../creative/CreativeProjectService'
import { pendingStoryboardSource, createStoryboardShotPlan, undoStoryboardShotPlan, type StoryboardShotPlanPorts } from './StoryboardShotPlan'

const invalid=()=>new Error('Storyboard plan scope or revision changed.')
type Ports=StoryboardShotPlanPorts & {projects: CreativeProjectService}

/** Offer only live local sources on the parent conversation's current board.
 * This route does not create a generation command or grant upload authority. */
export async function storyboardPlan(r:Exclude<StoryboardPlanRequest,{action:'delegate'}>,d:Ports){
  const fields=['type','action','projectId','sessionId','boardId','selectionRevision',...(r.action==='list'?[]:['command'])]
  if(r.type!=='storyboardPlan'||!['list','create','undo'].includes(r.action)||r.projectId!==d.projectId||
    !Number.isSafeInteger(r.selectionRevision)||Object.keys(r).some(k=>!fields.includes(k)))throw invalid()
  const resolve=()=>resolveCanvasIntentScope(d.projects,d.workflows,r)
  const graph=await resolve()
  if(r.action!=='list'){
    if(r.command?.boardId!==r.boardId)throw invalid()
    // Publication is inside the workflow write gate. Re-use its CAS snapshot
    // while re-reading the live conversation, board owner and selection.
    const verifySelection=async()=>{await resolveCanvasIntentScope(d.projects,{getWorkflow:async()=>graph},r)}
    const guarded={...d,verifySelection}
    return r.action==='create'?createStoryboardShotPlan(r.command,guarded):undoStoryboardShotPlan(r.command,guarded)
  }
  const media=d.core.getMediaConfigurationV5Service()
  const catalog=await media.listRuntimeCatalog({persistUpgrades:false})
  const publicCatalog=await media.listRendererGenerationRuntimeCatalog()
  const models=catalog.mediaModelConfigs.flatMap(model=>{
    if(model.mediaKind!=='video')return []
    const visible=readyCanvasModel(publicCatalog,'video',model.id)
    const connection=catalog.providerConnections.find(c=>c.id===model.providerConnectionId)
    if(!visible||!connection)return []
    const capability=resolveGenerationCatalogCapabilityForIdentity({mediaKind:'video',modelConfigId:model.id,
      modelId:model.upstreamModel,providerId:connection.providerProfileId},catalog)
    return capability?.videoProductPolicy&&capability.videoOperations?.reference==='ready'
      ?[{id:model.id,label:visible.display.modelLabel}]:[]
  })
  const sources:StoryboardPlanChoices['sources'][number][]=[], references:StoryboardPlanChoices['references'][number][]=[]
  for(const node of graph.nodes){
    const nodeId=node.id
    if(node.type==='storyboard_source'){
      const {bookId,rowScope}=node.data
      const document=await d.core.getStoryboardRuntime().documents.get(bookId).catch(()=>undefined)
      if(!document||document.book.deletedAt||document.book.bookId!==bookId)continue
      const {book,rows}=document
      const rowIds=rows.filter(row=>!row.deletedAt&&row.bookId===bookId&&(rowScope.kind==='all'||rowScope.rowIds.includes(row.rowId)))
        .sort((a,b)=>a.orderKey-b.orderKey).map(row=>row.rowId)
      sources.push({bookId,sourceNodeId:nodeId,title:book.title,revision:book.revision,rowIds})
    }else if(node.type==='image_asset'&&!node.data.placeholder&&!node.importedSelection&&['Unknown','Active'].includes(node.data.status)){
      references.push({nodeId,label:node.data.name,kind:'image'})
    }else if(node.type==='imported_result'&&(node.data.mediaKind==='image'||node.data.mediaKind==='video')){
      const original=await d.core.getWorkbenchProjectRuntime().results.originalFromWorkflow(graph,node.data.reference).catch(()=>undefined)
      if(!original)continue
      const {snapshot,output}=original
      if(snapshot.id!==node.data.reference.snapshotId||snapshot.workflowId!==graph.id||output.id!==node.data.reference.outputId||
         output.mediaKind!==node.data.mediaKind||snapshot.mediaKind!==node.data.mediaKind)continue
      if(output.content.kind==='managed'&&snapshot.sourceNodeId===nodeId&&snapshot.workspaceItemId===r.boardId&&
        (node.data.mediaKind==='image'||(snapshot.directorExportId&&output.role==='original'&&snapshot.selectedOutputId===output.id)))
        references.push({nodeId,label:nodeId,kind:node.data.mediaKind})
    }else if(node.type==='image_generation'){
      const selected=await d.host.queries.getSelection(graph.id,nodeId)
      if(node.importedSelection||selected?.availability==='available')references.push({nodeId,label:node.data.label,kind:'image'})
    }
  }
  // Only a single-project sandbox owns the whole book catalog. In legacy
  // shared stores, even the titles of unrelated originals are private.
  const root=await d.projects.get('settings','project-file-root-v2')
  if (root?.value.projectId===d.projectId && (await d.projects.list('project')).length===1) {
    const runtime=d.core.getStoryboardRuntime()
    const attached=new Set(graph.nodes.flatMap(n=>n.type==='storyboard_source'?[n.data.bookId]:[]))
    for(let offset=0;;){
      const page=await runtime.api.listStoryboardBooks({offset,limit:50})
      for(const {bookId,deletedAt} of page.items){
        if(deletedAt||attached.has(bookId))continue
        const doc=await runtime.documents.get(bookId).catch(()=>undefined)
        if(!doc||doc.book.deletedAt||doc.book.bookId!==bookId)continue
        const rowIds=doc.rows.filter(r=>!r.deletedAt&&r.bookId===bookId).sort((a,b)=>a.orderKey-b.orderKey).map(r=>r.rowId)
        sources.push({sourceNodeId:pendingStoryboardSource(bookId),attachSource:true,bookId,title:doc.book.title,revision:doc.book.revision,rowIds})
      }
      offset+=page.items.length
      if(!page.items.length||offset>=page.total)break
    }
  }
  const current=await resolve()
  if(current.id!==graph.id||current.revision!==graph.revision)throw invalid()
  return {boardId:r.boardId,workflowRevision:graph.revision,sources,references,models} satisfies StoryboardPlanChoices
}
