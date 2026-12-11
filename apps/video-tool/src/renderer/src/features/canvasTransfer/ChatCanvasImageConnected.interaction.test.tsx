import { expect, it } from 'vitest'
import { ManagedImageInputStore } from '../../../../main/features/generation/image/ManagedImageInputStore'
import { createCanvasMediaSourceResolver } from '../../../../main/media/windows/CanvasMediaWindowSource'
import { createCanvasMediaGeneration } from '../../../../main/media/windows/CanvasMediaWindowGeneration'
import { CanvasMediaWindowService } from '../../../../main/media/windows/CanvasMediaWindowService'
import { createConnectedTransferFixture, disposeConnectedTransferFixture } from '../../../../test-support/connectedTransferFixture'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('connects exact Chat image through real Main transfer and fixed Canvas editor save and submit',async()=>{
 const f=await createConnectedTransferFixture();const inputStore=new ManagedImageInputStore(f.root)
 const starts:any[]=[];let receipt:any,editorId='',opened:any,sessionId=''
 const imageModel={modelConfigId:'fixture-image',mediaKind:'image',display:{groupLabel:'Local fixture',modelLabel:'Image edit'},readiness:'ready',surfaces:{canvas:'ready',chat:'ready'},capabilities:{maskedEdit:true,textToImage:true,referenceImage:true,maxReferenceImages:1,supportedSizes:['1024x1024'],supportedQualities:['auto'],supportedFormats:['png'],maxOutputCount:1}}
 Object.assign(f.core,{resolveManagedImageInput:(hash:string)=>inputStore.resolve(hash),lookupImageArtifact:async()=>undefined,resolveAuthoritativeImageAsset:async()=>undefined,getImageGenerationRuntime:()=>({persistInput:async(input:any)=>({kind:'managed_input',...await inputStore.put(input.bytes,{expectedMimeType:input.expectedMimeType})})}),getMediaConfigurationV5Service:()=>({resolveRuntimeBinding:async()=>({providerProfileId:'fixture'}),listRendererGenerationRuntimeCatalog:async()=>({models:[imageModel]})})})
 const realHost=f.host();const windowHost={queries:realHost.queries,normalizeUploadedAssetArtifact:realHost.normalizeUploadedAssetArtifact.bind(realHost),startCanvas:async(command:any)=>{starts.push(command);return{id:'fixture-accepted-run',...command,status:'accepted',artifactIds:[]}}}
 const windowWorkflows={...f.workflows,getGenerationRuntimeHost:()=>windowHost} as any
 const resolver=createCanvasMediaSourceResolver({core:f.core,workflows:f.workflows})
 const generation=createCanvasMediaGeneration({core:f.core,workflows:windowWorkflows,resolveSource:resolver,resolveCapability:async()=>({providerId:'fixture',modelId:'fixture-upstream',modelConfigId:'fixture-image',outputMediaKind:'image',acceptedInputMediaKinds:['image'],imageSizing:{supportedSizes:['1024x1024'],defaultSize2k:'1024x1024'},executionConfiguration:{capabilities:{text_to_image:true,image_to_image:true,edit:true,variation:false}}})})
 const journals=new Map<string,any>()
 const service=new CanvasMediaWindowService({...generation,resolveSource:resolver,readEnvironment:async()=>({theme:'dark',language:'en',models:[imageModel] as any}),loadJournal:async key=>journals.get(key),mutateJournal:async(key,update)=>{const value=update(journals.get(key));journals.set(key,value);return value},publish:()=>{},exportOriginal:async()=>({cancelled:true}),captureAnnotation:async()=>{throw Error('Unused')},loadAnnotation:async()=>{throw Error('Unused')},saveAnnotation:async()=>{throw Error('Unused')}})
 const view=async(nodeId:string)=>{const page=await realHost.queries.listNodeRuns(receipt.workflowId,nodeId);const runs=page.items;const artifacts=(await Promise.all(runs.map(run=>realHost.queries.getArtifacts(run.id)))).flat();const selection=await realHost.queries.getSelection(receipt.workflowId,nodeId);return{runtimeV2Enabled:true,runs,artifacts,selection,activeArtifact:artifacts.find(a=>a.id===selection?.artifactId)}}
 const bridge=async(raw:any)=>{
  const {method,input}=raw
  if(method==='targets')return[{workspaceItemId:'canvas-A',workflowId:(await f.repository.getPrimaryWorkflow('canvas-A')).id,title:'Target Canvas',graphRevision:0}]
  if(method==='transfer'){
   receipt=await f.service().add(input)
   const graph=await f.repository.getWorkflow(receipt.workflowId)
   const command=await f.repository.applyCanvasCommand({commandId:'existing-editor',workflowId:graph.id,expectedGraphRevision:graph.revision,operations:[{type:'add_nodes',nodes:[{id:'editor',type:'image_generation',position:{x:510,y:100},data:{label:'Existing image editor',functionMode:'image_editor',providerProfileId:'fixture',modelConfigId:'fixture-image',prompt:'',size:'1024x1024',quality:'auto',outputFormat:'png',count:1}}]}]})
   editorId=command.nodeIdentityAssignments[0]!.permanentNodeId
   await f.repository.applyCanvasCommand({commandId:'fixed-input',workflowId:graph.id,expectedGraphRevision:command.workflow.revision,operations:[{type:'connect_edges',edges:[{id:'pinned-source',sourceNodeId:receipt.nodeId,sourceHandle:'image',targetNodeId:editorId,targetHandle:'referenceImages',order:0,binding:{mode:'pinned',sourceNodeId:receipt.nodeId,runId:receipt.runId,artifactId:receipt.artifactId}}]}]})
   return receipt
  }
  if(method==='workflow')return f.repository.getPrimaryWorkflow('canvas-A')
  if(method==='views')return{workflowId:receipt.workflowId,workflowRuns:[],imageViews:await Promise.all([receipt.nodeId,editorId].map(async id=>[id,await view(id)])),videoViews:[],textViews:[]}
  if(method==='open'){opened=input;const result=await service.open(1,input);sessionId=result.sessionId;return result}
  if(method==='read')return service.read(1,sessionId)
  if(method==='save')return service.save(1,sessionId,input)
  if(method==='submit')return service.submit(1,sessionId,input)
  if(method==='mode')return service.setMode(1,sessionId,input)
  if(method==='dirty'){return undefined}
  if(method==='verify')return{receipt,editorId,opened,starts,graph:await f.repository.getWorkflow(receipt.workflowId),chatUnchanged:f.data.imageTasks[0]!.request.prompt===f.task.request.prompt}
  throw Error('Unmapped connected method '+method)
 }
 const originals=f.artifacts.map(({filePath,...artifact})=>artifact)
 const mediaFixtures=Object.fromEntries(f.artifacts.flatMap(a=>[[a.fileUrl,{filePath:a.filePath,mimeType:'image/png'}],[`hoodmagic-image://workbench/${a.contentHash}.png`,{filePath:a.filePath,mimeType:'image/png'}],[`hoodmagic-image://generation-content/${a.contentHash}`,{filePath:a.filePath,mimeType:'image/png'}]]))
 const module=`
import{createElement as h}from'react';import{createRoot}from'react-dom/client';import{flushSync}from'react-dom';import App from'/src/renderer/src/App.tsx';
import{CanvasMediaWindowApp}from'/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowApp.tsx';
import{fixtureApi,fixtureSession,fixtureSettings}from'/src/renderer/src/uiOptimizationFixtures.ts';import{realClick,reveal}from'/src/renderer/src/uiOptimizationAuditHelpers.ts';
import{auditBridge,assertAudit as check,waitForAudit as wait,auditButton as button,setAuditValue as setValue,nextPaint as paint,runRendererAudit}from'/src/test-support/rendererAuditClient.ts';import'/src/renderer/src/styles/renderer.css';import'@xyflow/react/dist/style.css';
const rpc=async(method,input)=>{const r=await(await fetch('/__owned-main',{method:'POST',headers:{'Content-Type':'application/json','x-hoodmagic-test-token':__ownedMainToken},body:JSON.stringify({method,input})})).json();if(!r.ok){console.error('BRIDGE '+method+': '+r.error);throw Error(r.error)};return r.result};
const task=${JSON.stringify(f.task)},artifacts=${JSON.stringify(originals)};fixtureSettings.interfaceLanguage='en';fixtureSettings.appearanceTheme='dark';fixtureSession.workspaceItems=${JSON.stringify(f.data.workspaceItems.slice(0,2))};fixtureSession.activeWorkspaceItem={id:'chat-A',kind:'chat'};const listeners=new Set();let childOpen=false;
const api=new Proxy(fixtureApi,{get(target,name){if(name==='listChatTimeline')return async()=>({workspaceItemId:'chat-A',items:[{kind:'image',id:task.id,createdAt:task.createdAt}],total:1,hasMore:false});if(name==='listImageTasks')return async()=>[task];if(name==='listImageArtifacts')return async()=>artifacts;
if(name==='listChatResultCanvasTargets')return()=>rpc('targets');if(name==='onChatResultCanvasTransferred')return fn=>{listeners.add(fn);return()=>listeners.delete(fn)};if(name==='addChatResultToCanvas')return async input=>{const receipt=await rpc('transfer',input);return receipt};
if(name==='getWorkflowForCanvasItem'||name==='getPrimaryWorkflow')return()=>rpc('workflow');if(name==='getCanvasRuntimeViews')return()=>rpc('views');if(name==='openCanvasMediaWindow')return async input=>{const r=await rpc('open',input);childOpen=true;return r};if(name==='listProviderRuntimeCatalog')return async()=>({schemaVersion:1,models:[${JSON.stringify(imageModel)}],retiredModels:[],defaults:{}});return target[name]}});window.videoTool=api;
const host=document.createElement('div');host.id='root';document.body.append(host);let root=createRoot(host);const report={};
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(App)));
 await wait(()=>document.querySelectorAll('[data-compact-message=image] figure').length===4,'four exact images');
 await wait(()=>[...document.querySelectorAll('[data-compact-message=image] img')].every(image=>image.complete&&image.naturalWidth>0),'four decoded original previews');
 const second=document.querySelectorAll('[data-compact-message=image] figure')[1],more=button('More image actions',second);
 await reveal(document.querySelector('.dream-message-area'),more);
 const gallery=second.closest('.generation-media-gallery');check(gallery,'Original image gallery missing');
 let nativeHorizontalScrollCount=0;
 // Native Windows work-area bounds can be narrower than the requested window.
 // Keep all four originals and scroll the real gallery, not the document or target.
 for(let attempt=0;attempt<12;attempt++){
  const g=gallery.getBoundingClientRect(),r=more.getBoundingClientRect(),left=Math.max(0,g.left),right=Math.min(innerWidth,g.right);
  if(r.left>=left+1&&r.right<=right-1)break;
  const before=gallery.scrollLeft,deltaY=r.right>right?-(r.right-right+24):left-r.left+24;
  await auditBridge().input({type:'mouseWheel',x:(left+right)/2,y:Math.max(1,Math.min(innerHeight-1,g.top+g.height/2)),deltaY,modifiers:['shift']});
  await wait(()=>gallery.scrollLeft!==before,'native image-row scroll');await paint();nativeHorizontalScrollCount++;
 }
 const g=gallery.getBoundingClientRect(),r=more.getBoundingClientRect();
 check(r.left>=Math.max(0,g.left)&&r.right<=Math.min(innerWidth,g.right),'Exact image action remains clipped by its gallery');
 report.sourceGeometry={nativeHorizontalScrollCount,scrollLeft:gallery.scrollLeft,viewport:[innerWidth,innerHeight],action:r.toJSON(),gallery:g.toJSON()};
 await auditBridge().capture('chat-before-exact-image-action');await realClick(more);
 await realClick(button('Add to Canvas',document.getElementById(more.getAttribute('aria-controls'))));
 const dialog=await wait(()=>document.querySelector('.canvas-transfer-dialog'),'transfer dialog');
 await realClick(button('Add to Canvas',dialog));await wait(()=>document.querySelector('.canvas-transfer-notice'),'real Main receipt');
 await auditBridge().capture('chat-exact-second-image-transferred');
 await realClick(button('Open Canvas',document.querySelector('.canvas-transfer-notice')));
 const fit=await wait(()=>document.querySelector('.react-flow__controls-fitview'),'Canvas fit control');
 // React Flow virtualizes the existing target when it starts outside the work area.
 // Reveal it through the user's real control before asking for its DOM action.
 await realClick(fit);await paint();await paint();
 const expectedTarget=await rpc('verify');
 const brush=await wait(()=>document.querySelector('.react-flow__node[data-id="'+expectedTarget.editorId+'"] .workflow-image-editor-trigger'),'exact existing target brush');
 await auditBridge().capture('canvas-fixed-image-existing-target');check(!brush.disabled,'transferred source editable');
 await realClick(brush);await wait(()=>childOpen,'Main native session');
 const before=await rpc('verify');check(before.opened.target.kind==='existing'&&before.opened.target.nodeId===before.editorId,'correct existing target');check(before.opened.source.artifactId===before.receipt.artifactId,'exact artifact');root.unmount();host.innerHTML='';
 let changed,lastSubmission;window.canvasMediaWindow={readSession:()=>rpc('read'),onSessionChanged:fn=>{changed=fn;return()=>{}},onPlaybackChanged:()=>()=>{},setMode:input=>rpc('mode',input),markDraftChanged:input=>rpc('dirty',input),saveDraft:async input=>{const r=await rpc('save',input);changed?.(r);return r},submit:async input=>{const r=await rpc('submit',input);lastSubmission=r;changed?.(await rpc('read'));return r},close:async()=>{},listAssets:async()=>[],notifyPlayback:async()=>{},download:async()=>({cancelled:true})};root=createRoot(host);root.render(h(CanvasMediaWindowApp,{api:window.canvasMediaWindow}));
 const text=await wait(()=>host.querySelector('textarea'),'independent editor');await setValue(text,'Edit exactly the second Chat image');await realClick(button('Paint',host));await paint();const draw=host.querySelector('.image-mask-editor__canvas').getBoundingClientRect();const sx=draw.left+draw.width*.2,sy=draw.top+draw.height*.25,ex=draw.left+draw.width*.65,ey=draw.top+draw.height*.58;for(const event of [{type:'mouseMove',x:sx,y:sy},{type:'mouseDown',button:'left',x:sx,y:sy},...Array.from({length:6},(_,i)=>({type:'mouseMove',button:'left',modifiers:['leftButtonDown'],x:sx+(ex-sx)*(i+1)/6,y:sy+(ey-sy)*(i+1)/6})),{type:'mouseUp',button:'left',x:ex,y:ey}])await auditBridge().input(event);await paint();await realClick(button('Save draft',host));await wait(async()=>false,'unused');
});`
 try{
 const result=await runElectronRendererAudit({label:'connected-chat-canvas-image',module:module.replace("await wait(async()=>false,'unused');",`await paint();check((await rpc('verify')).starts.length===0,'save must not generate');await auditBridge().capture('independent-editor-saved-original');await realClick(button('Generate',host));await wait(()=>lastSubmission,'submission');const final=await rpc('verify');check(final.starts.length===1&&final.starts[0].nodeId===final.editorId,'generation belongs to existing target');check(final.graph.nodes.length===2,'no extra node');return{editorId:final.editorId,artifactId:final.receipt.artifactId,nodeCount:final.graph.nodes.length,starts:final.starts.length,sourceGeometry:report.sourceGeometry};`),mainBridge:bridge,mediaFixtures,width:1264,height:781,graphics:'warp',timeoutMs:90000})
 expect((result.result as any).nodeCount).toBe(2);expect(starts).toHaveLength(1)
 }finally{await disposeConnectedTransferFixture()}
},100000)



