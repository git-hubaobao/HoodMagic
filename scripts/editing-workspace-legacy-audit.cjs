const {randomUUID}=require('node:crypto')
const assert=require('node:assert/strict')

// Build historical graph shapes through production IPC; all migration and navigation are then UI actions.
module.exports=async function legacy({ev,wait,click,has,step,capture,changeFor,importBytes}) {
  const names={canvas:'Isolated legacy timeline Canvas',adoptable:'Legacy opening cut',blocked:'Legacy recipe cut'}
  const {itemId,workflowId,nodeId,blockedId}=await ev(async ({names,base64,ids})=>{
    const api=window.videoTool
    const {asset}=await api.uploadLocalAssetFile({targetLibrary:'local',assetType:'Video',fileName:'A-red.mp4',name:'Legacy camera A',mimeType:'video/mp4',
      bytes:Uint8Array.from(atob(base64),c=>c.charCodeAt(0)).buffer})
    if(!asset?.id)throw Error('Local Canvas fixture upload failed')
    const session=await api.createWorkspaceItem({kind:'canvas',title:names.canvas})
    const {id:itemId}=session.workspaceItems.find(item=>item.kind==='canvas'&&item.title===names.canvas)
    const graph=()=>api.getWorkflowForCanvasItem(itemId)
    const initial=await graph()
    const apply=async (revision,commandId,operations)=>{
      const result=await api.applyCanvasCommand({workflowId:initial.id,expectedGraphRevision:revision,commandId,operations})
      if(!result.ok)throw Error(JSON.stringify(result))
      return result
    }
    const sourceId='draft-legacy-camera',nodeId='draft-adoptable-cut',blockedId='draft-recipe-cut',renderId='draft-render-recipe'
    const sequence=(id,name,y)=>({id,type:'edit_sequence',position:{x:440,y},data:{name,sequence:{id:`${id}-sequence`,revision:1,tracks:[{id:'picture',kind:'video',clips:[]}]}}})
    await apply(initial.revision,ids[0],[{type:'add_nodes',nodes:[
      {id:sourceId,type:'video_asset',position:{x:70,y:90},data:{name:asset.name,assetId:asset.id,assetUrl:asset.assetUrl,status:'Active',namespace:'public'}},
      sequence(nodeId,names.adoptable,90),sequence(blockedId,names.blocked,310),
      {id:renderId,type:'local_media_recipe',position:{x:770,y:310},data:{name:'Legacy render recipe',recipe:{kind:'render_sequence',width:640,height:360,frameRate:{numerator:30,denominator:1}}}},
    ]},{type:'connect_edges',edges:[
      {id:'legacy-camera-link',sourceNodeId:sourceId,sourceHandle:'video',targetNodeId:nodeId,targetHandle:'sequenceMedia',order:0},
      {id:'legacy-render-link',sourceNodeId:blockedId,sourceHandle:'sequence',targetNodeId:renderId,targetHandle:'localMedia',order:0},
    ]}])
    const staged=await graph()
    const node=staged.nodes.find(n=>n.data.name===names.adoptable),blocked=staged.nodes.find(n=>n.data.name===names.blocked)
    const video=staged.nodes.find(n=>n.type==='video_asset'&&n.data.assetId===asset.id)
    const source=await api.getCanvasSequenceSource({workflowId:initial.id,nodeId:video.id,sequenceNodeId:node.id,expectedGraphRevision:staged.revision})
    await apply(staged.revision,ids[1],[{type:'sequence_patch',nodeId:node.id,expectedSequenceRevision:node.data.sequence.revision,
      edits:[{trackId:'picture',trackKind:'video',insertClip:{id:'legacy-clip-one',source,startMs:0,inMs:0,outMs:3000,muted:false}}]}])
    await api.setActiveWorkspaceItem(itemId)
    return {itemId,workflowId:initial.id,nodeId:node.id,blockedId:blocked.id}
  },{names,base64:importBytes,ids:[randomUUID(),randomUUID()]})
  const graph=()=>ev(id=>window.videoTool.getWorkflowForCanvasItem(id),itemId)
  const projects=()=>ev(()=>window.videoTool.listEditProjects())
  const before=await graph(),original=before.nodes.find(n=>n.id===nodeId),blocked=before.nodes.find(n=>n.id===blockedId)
  assert.equal(original.data.editProjectId,undefined)
  assert.equal(original.data.sequence.tracks[0].clips.length,1)
  assert.equal(blocked.data.editProjectId,undefined)
  const nodeSelector=id=>`.react-flow__node[data-id="${id}"]`
  const opener=id=>`${nodeSelector(id)} button.canvas-sequence-action`
  await click('.nav-list button','^Workbench$|^工作台$')
  // Canvas fixture activation is persisted by Main. Reload to bootstrap the actual Canvas session from disk.
  await ev(()=>{setTimeout(()=>location.reload(),40)})
  await wait(()=>has(opener(nodeId)),'adoptable fixture visible in production Canvas',20000)
  await click(opener(nodeId),'^(Open Video editing:|打开视频剪辑：)')
  await wait(()=>has('.ve-editor h2',names.adoptable),'adopted standalone editor')
  const adopted=await wait(async()=>(await projects()).find(p=>p.canvas?.nodeId===nodeId),'native adopted project')
  assert.equal(adopted.canvas.workflowId,workflowId)
  assert.equal(adopted.canvas.legacySequenceRevision,original.data.sequence.revision)
  assert.deepEqual(adopted.sequence.tracks,original.data.sequence.tracks)
  const linked=await graph()
  assert.equal(linked.nodes.find(n=>n.id===nodeId).data.editProjectId,adopted.id)
  assert.deepEqual(linked.edges,before.edges)
  step('Canvas adoption retains native identities and graph connections',{itemId,workflowId,nodeId,projectId:adopted.id,revision:adopted.revision})

  const project=()=>ev(id=>window.videoTool.getEditProject(id),adopted.id)
  await click('.ve-clip-body','Legacy camera A')
  await click('.sequence-monitor button','^Next frame$|^下一帧$')
  await wait(()=>ev(()=>Number(document.querySelector('.ve-ruler').getAttribute('aria-valuenow'))===34),'project playhead advances a single frame')
  const edited=await changeFor(project,()=>click('.ve-time-tools button','^Split at playhead$|^在播放头处分割$'),'native split in adopted project')
  assert.equal(edited.revision,adopted.revision+1)
  assert.deepEqual(edited.sequence.tracks[0].clips.map(c=>[c.startMs,c.inMs,c.outMs]),[[0,0,33],[33,33,3000]])
  await click('.ve-topbar button','^Back to canvas$|^返回画板$|^返回画布$')
  const returned=await wait(()=>ev(id=>{
    const node=document.querySelector(`.react-flow__node[data-id="${id}"]`), active=document.activeElement
    return node?.classList.contains('selected')&&node.contains(active)&&{selected:true,focused:true}
  },nodeId),'Canvas returns focus/selection to the very same node')
  assert.ok(!await has('.ve-editor'))
  const after=await graph()
  assert.deepEqual(after.nodes.find(n=>n.id===nodeId).data.sequence,original.data.sequence,'Canvas recovery snapshot stays historical')
  assert.deepEqual(after.edges,before.edges)
  await capture('legacy-returned-node')
  step('Edit and return to same Canvas node; only the authoritative project is edited',{...returned,nodeId,projectId:edited.id,revision:edited.revision})

  await click('.nav-list button','^Video editing$|^视频剪辑$')
  const card=`.edit-directory-card[data-project-id="${edited.id}"]`
  const covers=await wait(()=>ev(card=>{
    const cards=[...document.querySelectorAll('.edit-directory-card')],adopted=document.querySelector(card)
    const images=cards.map(card=>card.querySelector('img[src^="data:image/jpeg"]'))
    if(!adopted||cards.length<1||images.some(image=>!image?.complete||!image.naturalWidth))return false
    return images.map((image,i)=>({projectId:cards[i].dataset.projectId,width:image.naturalWidth,height:image.naturalHeight}))
  },card),'decoded thumbnail for each populated directory card')
  await capture('legacy-directory-card')
  step('Populated directory shows decoded source covers',covers)
  await click(`${card} button`,`^${names.adoptable}$`)
  await wait(()=>has('.ve-editor h2',names.adoptable),'directory card opens adopted editor')
  await wait(()=>ev(()=>document.querySelectorAll('.ve-clip-body').length===2),'both saved clips visible through the directory card')
  assert.deepEqual(await project(),edited)
  assert.equal((await projects()).filter(p=>p.canvas?.nodeId===nodeId).length,1)
  step('Directory card reopens same project and saved cut',{projectId:edited.id,nodeId,revision:edited.revision})

  await click('.nav-list button','^Workbench$|^工作台$')
  await click(opener(blockedId),'^(Open timeline:|打开时间轴：)')
  await wait(()=>has('.canvas-sequence-editor h2',names.blocked),'nonadoptable timeline remains in legacy drawer')
  assert.ok(!await has('.ve-editor'))
  assert.deepEqual((await graph()).nodes.find(n=>n.id===blockedId).data,blocked.data)
  assert.equal((await projects()).some(p=>p.canvas?.nodeId===blockedId),false)
  await capture('legacy-nonadoptable-drawer')
  await click('.canvas-sequence-editor button','^Close timeline$|^关闭时间轴$')
  await wait(async()=>!await has('.canvas-sequence-editor'),'legacy drawer closes without changing route')
  assert.deepEqual((await graph()).edges,before.edges)
  step('Legacy render-recipe timeline stays in Canvas drawer without adoption',{workflowId,nodeId:blockedId,edgeId:before.edges.find(e=>e.sourceNodeId===blockedId).id})
}
