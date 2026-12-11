import type {WorkflowDocument} from '@hoodmagic/video-core'
import type {H3ContextSource} from '../../../../../shared/ipc/miniMaxContext'

const semanticKey=(workflow:WorkflowDocument)=>JSON.stringify([workflow.id,workflow.nodes,workflow.edges])
export const captureCanvasVideoContext=async(options:Readonly<{
 nodeId:string
 read:()=>WorkflowDocument
 flush:(workflow:WorkflowDocument)=>Promise<WorkflowDocument>
 assertAvailable:()=>void
}>):Promise<Extract<H3ContextSource,{kind:'canvas'}>>=>{
 options.assertAvailable()
 const current=options.read(),key=semanticKey(current)
 const node=current.nodes.find(item=>item.id===options.nodeId)
 if(node?.type!=='video_generation')throw Error('The original video node is unavailable.')
 if(node.data.storyboardInput?.retainedSnapshotId||current.edges.some(edge=>edge.targetNodeId===node.id&&(edge.targetHandle==='shotInput'||edge.binding?.mode==='storyboard_row')))throw Error('Context interpretation does not support storyboard-bound nodes.')
 const acknowledged=await options.flush(current)
 options.assertAvailable()
 if(semanticKey(options.read())!==key||semanticKey(acknowledged)!==key)throw Error('The video inputs changed while saving.')
 if(!Number.isSafeInteger(acknowledged.revision)||acknowledged.revision<0)throw Error('The saved revision is unavailable.')
 return{kind:'canvas',workflowId:acknowledged.id,nodeId:node.id,expectedNodeRevision:acknowledged.revision}
}
