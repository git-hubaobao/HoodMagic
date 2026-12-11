import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/canvas.css';
import '/src/renderer/src/components/generation/video-composer.css';
import '/src/renderer/src/components/generation/composer-materials.css';
import {createElement as h,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';
import {createPrimaryWorkflow,reduceCanvasOperations} from '@hoodmagic/video-core';
import {CanvasComposerReferences} from '/src/renderer/src/features/canvas/components/CanvasComposerReferences.tsx';
import {CanvasNodePickingLayer} from '/src/renderer/src/features/canvas/components/CanvasNodePickingLayer.tsx';
import {CanvasReferenceRemovalContext} from '/src/renderer/src/features/canvas/components/CanvasReferenceRemovalContext.ts';
import {useCanvasReferencePickerActions} from '/src/renderer/src/features/canvas/hooks/useCanvasReferencePickerActions.ts';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {createHistory} from '/src/renderer/src/workflow/history.ts';

import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit,escapeAudit} from '/src/test-support/rendererAuditClient.ts';
const noop=()=>{},seed=createPrimaryWorkflow('video-reference-controls');
const source=(id,type)=>({id,type,position:{x:0,y:0},data:{namespace:'hoodmagic',name:id,assetId:id,assetUrl:'asset://'+id,status:'Active'}});
const baseVideo=seed.nodes.find(n=>n.type==='video_generation');
seed.nodes=[{...baseVideo,id:'editor',position:{x:0,y:0},data:{...baseVideo.data,label:'Video',generationMode:'edit',modelConfigId:'edit-model',provider:'volcengine',model:'fixture-video',prompt:'保留正文'}},source('primary','video_asset'),source('replacement','video_asset'),source('image','image_asset'),source('aux-video','video_asset'),source('aux-audio','audio_asset')];seed.edges=[];
const assets=seed.nodes.slice(1).map(n=>({id:n.id,name:n.id,assetType:n.type==='image_asset'?'Image':n.type==='video_asset'?'Video':'Audio',assetUrl:n.data.assetUrl,url:n.type==='image_asset'?'hoodmagic-image://artifact/ui-image-0':undefined,status:'Active',sourceType:'local_file'}));
const model={id:'edit-model',model:'fixture-video',provider:'volcengine',supportsFirstFrame:true,supportsLastFrame:true,supportsFirstLastFrame:true,supportsOmniReference:true,operations:{edit:'ready',extend:'ready'},inputRules:{imageMax:2,videoMax:3,audioMax:1}};
let inspect,picker,flushed=0,commands=[];
function App(){
 const history=useRef(createHistory(seed)),[workflow,setWorkflow]=useState(seed),stage=useRef(null),[language,setLanguage]=useState('zh'),[disabled,setDisabled]=useState(false),[ready,setReady]=useState(true);
 const models=[{...model,operations:{edit:ready?'ready':'unintegrated',extend:'ready'}}];
 const pick=useCanvasReferencePickerActions({api:{applyCanvasCommand:async envelope=>{commands.push(envelope);const next={...reduceCanvasOperations(history.current.present,envelope.operations).workflow,revision:history.current.present.revision+1};return {ok:true,result:{commandId:envelope.commandId,graphRevision:next.revision,workflow:next,changedNodeIds:[],changedEdgeIds:[],duplicate:false}}}},publishHistory:value=>{history.current=value;setWorkflow(value.present)},synchronizeAuthoritativeWorkflow:noop,assetsRef:useRef(assets),canvasElementRef:stage,closeCanvasMenu:noop,commitDocument:()=>{throw Error('Unexpected optimistic commit')},historyRef:history,languageRef:useRef(language),mutationsDisabled:disabled,onError:message=>{throw Error(message)},persistenceRef:useRef({status:'idle'}),workflow,videoModelOptions:models,imageModelOptions:[],flushWorkflow:async()=>history.current.present});
 picker=pick;inspect={get graph(){return history.current.present},setLanguage,setDisabled,setReady,mode:mode=>{const next={...history.current.present,nodes:history.current.present.nodes.map(n=>n.id==='editor'?{...n,data:{...n.data,generationMode:mode}}:n)};history.current={...history.current,present:next};setWorkflow(next)},annotate:()=>{const next={...history.current.present,nodes:history.current.present.nodes.map(n=>n.id==='editor'?{...n,data:{...n.data,annotationDocument:{id:'a'.repeat(64),version:1,sourceRevision:'b'.repeat(64)},annotationPrompt:{schemaVersion:1,bindings:[]}}}:n)};history.current={...history.current,present:next};setWorkflow(next)}};
 const actions={workflow,language,mutationsDisabled:disabled,runningNodeIds:new Set(),modifiedNodeIds:new Set(),runsByNodeId:new Map(),videoModelOptions:models,getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:noop,onPromptMentionSelect:()=>false,onRunNode:noop,getRunDisabledReason:()=>undefined,onOpenContextPicker:pick.openContextPickerForNode};
 return h('div',{ref:stage,tabIndex:-1,className:'canvas-workbench',style:{padding:32,display:'block'}},
 h(WorkflowNodeActionsProvider,{value:actions},h(CanvasReferenceRemovalContext.Provider,{value:pick.removeCanvasReference},h('div',{className:'media-composer',style:{width:650}},h(CanvasComposerReferences,{node:workflow.nodes[0],assets,beforeRebind:async()=>{flushed++}})))),
 h('div',{style:{display:'flex',gap:16,marginTop:24}},...workflow.nodes.slice(1).map(n=>h('div',{key:n.id,'data-id':n.id,className:'react-flow__node',style:{position:'relative',padding:16,background:'var(--surface-raised)'}},n.id))),
 h(CanvasNodePickingLayer,{actions:pick,stageRef:stage,workflow}));
}
const root=document.createElement('div');document.body.append(root);createRoot(root).render(h(App));
const find=label=>document.querySelector('[aria-label="'+label+'"]');
const node=()=>inspect.graph.nodes.find(n=>n.id==='editor');
const pickNode=async id=>{const element=document.querySelector('.react-flow__node[data-id="'+id+'"]'),r=element.getBoundingClientRect(),point={x:r.left+r.width/2,y:r.top+r.height/2};await auditBridge().input({type:'mouseMove',...point});await auditBridge().input({type:'mouseDown',...point,button:'left'});await auditBridge().input({type:'mouseUp',...point,button:'left'});await paint();await wait(()=>!picker.nodePickPending,'confirmed node pick');check(!picker.nodePickError,picker.nodePickError)};
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('.canvas-composer-pick-materials'),'reference controls');
 const primary=find('选择主视频'),aux=find('添加辅助素材');
 check(primary&&aux,'Empty video edit needs distinct primary and auxiliary plus buttons');
 check(primary.textContent.trim()==='主视频'&&primary.querySelector('.lucide-plus'),'Primary tile must show plus and 主视频');
 check(!document.querySelector('.canvas-composer-pick-materials').textContent.includes('重新绑定来源'),'Empty primary cannot remain a rebind text action');
 check(primary.getBoundingClientRect().width===72&&primary.getBoundingClientRect().height===72,'Primary tile must reuse composer geometry');
 check(aux.getBoundingClientRect().width===32&&aux.getBoundingClientRect().height===32,'Auxiliary plus must remain compact');
 await auditBridge().capture('empty-video-edit-source-and-auxiliary');
 await clickAudit(aux);await wait(()=>picker.referencePickerIntent,'auxiliary node picker');
 check(picker.referencePickerIntent.purpose==='reference'&&picker.referencePickerIntent.targetNodeId==='editor','Auxiliary action captured the primary role');
 await pickNode('image');check(inspect.graph.edges[0]?.targetHandle==='referenceImages','Image auxiliary was not bound');
 check(!node().data.primarySource&&node().data.prompt==='保留正文','Auxiliary changed source or prompt');
 picker.closeReferencePicker();await paint();
 await clickAudit(find('选择主视频'));await wait(()=>picker.referencePickerIntent?.purpose==='primary_video','primary node picker');await pickNode('primary');
 await wait(()=>!picker.referencePickerIntent,'primary picking closes');
 check(node().data.primarySource.assetId==='primary'&&inspect.graph.edges.some(e=>e.sourceNodeId==='image'),'Primary binding lost auxiliary image');
 inspect.annotate();await paint();check(find('添加辅助素材')&&!find('添加辅助素材').disabled,'Annotations must not suppress auxiliary plus');
 await clickAudit(find('添加辅助素材'));await wait(()=>picker.referencePickerIntent,'annotated auxiliary picking');
 await pickNode('aux-video');await pickNode('aux-audio');picker.closeReferencePicker();await paint();
 check(inspect.graph.edges.map(e=>e.targetHandle).join(',')==='referenceImages,referenceVideos,referenceVideos,referenceAudios','Edit mixed references lost actual media roles');
 const savedAnnotation=JSON.stringify(node().data.annotationDocument);
 await clickAudit(document.querySelector('.composer-material-stack__trigger'));await wait(()=>find('移除引用 aux-video'),'auxiliary material actions');
 await clickAudit(find('移除引用 aux-video'));await wait(()=>!inspect.graph.edges.some(e=>e.sourceNodeId==='aux-video'),'remove auxiliary video');
 check(node().data.primarySource.assetId==='primary'&&JSON.stringify(node().data.annotationDocument)===savedAnnotation,'Removing auxiliary video cleared primary source or annotations');
 await escapeAudit();
 await clickAudit(find('添加辅助素材'));await wait(()=>picker.referencePickerIntent,'auxiliary picking again');await pickNode('aux-video');picker.closeReferencePicker();await paint();
 await clickAudit(document.querySelector('.composer-material-single .composer-material__preview'));await wait(()=>document.querySelector('.video-parameter-popover'),'bound primary menu');
 await clickAudit([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='重新绑定来源'));await wait(()=>picker.referencePickerIntent?.purpose==='primary_video','rebind primary picking');await pickNode('replacement');await wait(()=>!picker.referencePickerIntent,'rebind closes');
 check(node().data.primarySource.assetId==='replacement'&&inspect.graph.edges.some(e=>e.sourceNodeId==='aux-video')&&inspect.graph.edges.some(e=>e.sourceNodeId==='aux-audio'),'Rebinding discarded auxiliary references');
 check(inspect.graph.nodes.length===seed.nodes.length&&node().data.prompt==='保留正文','Picking created nodes or erased free text');
 inspect.setReady(false);await paint();check(find('添加辅助素材').disabled,'Unavailable edit adapter must disable auxiliary add');inspect.setReady(true);await paint();
 inspect.setDisabled(true);await paint();check(find('添加辅助素材').disabled,'Disabled composer still admits auxiliary picking');inspect.setDisabled(false);await paint();
 inspect.mode('extend');await paint();check(!find('添加辅助素材'),'Extend must not invent an auxiliary entry');
 await clickAudit(find('移除引用 replacement'));await wait(()=>!node().data.primarySource,'remove primary');
 check(find('选择主视频')&&!find('添加辅助素材'),'Empty extension must expose only primary tile');
 await auditBridge().capture('empty-video-extend-source-only');
 check(flushed>=5,'Prompt must flush before primary and auxiliary picking');
 return {passed:true,flushed,commands:commands.length,existingNodeCount:inspect.graph.nodes.length,roles:['primary_video','reference'],mixedMedia:['Image','Video','Audio']};
});
`

it('keeps Canvas edit auxiliary picking separate from the primary source before and after annotations', async () => {
  const audit = await runElectronRendererAudit<{ passed: boolean }>({
    label: 'video-reference-controls',
    module,
    width: 1050,
    height: 680,
    timeoutMs: 40_000,
  })
  expect(audit.result.passed).toBe(true)
}, 50_000)

const layoutModule = `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/canvas.css';
import '/src/renderer/src/app-design-system.css';
import '/src/renderer/src/features/canvas/components/canvas-node-picking.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasVideoOperationComposer} from '/src/renderer/src/features/canvas/components/CanvasVideoOperationComposer.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {auditBridge,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit} from '/src/test-support/rendererAuditClient.ts';
const noop=()=>{},checks={},layouts=[],picks=[];
const preview='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#777"/></svg>');
const assets=['primary','ordinary-a','ordinary-b'].map((id,index)=>({id,name:id,assetType:index?'Image':'Video',status:'Active',assetUrl:'asset://'+id,url:index?'hoodmagic-image://artifact/'+id:undefined}));
const materials=[1,2].map(index=>({entryId:'entry-'+index,frameId:'frame-'+index,timestamp:index+0.35,imageAssetId:'annotation-'+index,previewUrl:preview,description:''}));
const bindings=materials.map(item=>({bindingId:'annotation-'+item.entryId,entryId:item.entryId,frameId:item.frameId,timestamp:item.timestamp,sourceRevision:'b'.repeat(64)}));
window.videoTool={listAssets:async()=>({items:assets}),projectVideoAnnotationDocument:async()=>materials};
const model={id:'edit-model',model:'fixture-video',label:'Fixture video',provider:'volcengine',supportedResolutions:['720p'],supportedRatios:['16:9'],durationMin:4,durationMax:12,allowSmartDuration:false,supportsAudio:false,supportsWebSearch:false,supportsOmniReference:true,supportsFirstFrame:true,supportsFirstLastFrame:true,annotationEditing:true,operations:{edit:'ready',extend:'ready'},inputRules:{imageMax:3,videoMax:2,audioMax:1}};
const seed=createPrimaryWorkflow('canvas-video-reference-layout','2026-10-13T00:00:00.000Z');
const original=seed.nodes.find(item=>item.type==='video_generation');
let workflow={...seed,nodes:[{...original,id:'editor',data:{...original.data,modelConfigId:model.id,provider:model.provider,model:model.model,functionMode:'video_editor',generationMode:'edit',prompt:'保留正文'}}],edges:[]},disabled=false,revise=noop;
const host=document.createElement('main');host.style.cssText='width:700px;margin:32px auto';document.body.append(host);
function App(){
 const [,tick]=useState(0);revise=()=>tick(value=>value+1);
 const actions={language:'zh',workflow,mutationsDisabled:disabled,runningNodeIds:new Set(),modifiedNodeIds:new Set(),runsByNodeId:new Map(),videoModelOptions:[model],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:noop,onPromptMentionSelect:()=>false,onRunNode:noop,getRunDisabledReason:()=>undefined,
 onUpdateVideo:(id,patch)=>{workflow={...workflow,nodes:workflow.nodes.map(item=>item.id===id?{...item,data:{...item.data,...patch}}:item)};revise()},
 onOpenContextPicker:(...args)=>picks.push({target:args[0],handle:args[1],media:args[2],purpose:args[4]})};
 return h(WorkflowNodeActionsProvider,{value:actions},h(CanvasVideoOperationComposer,{node:workflow.nodes[0],disabled,onError:message=>{throw Error(message)}}));
}
const root=createRoot(host);
const render=async()=>{flushSync(()=>root.render(h(App)));flushSync(()=>revise());await paint()};
const record=(name,condition)=>{checks[name]=!!condition};
const before=(left,right)=>!!left&&!!right&&!!(left.compareDocumentPosition(right)&Node.DOCUMENT_POSITION_FOLLOWING);
function iconCenter(button){
 const bounds=button.getBoundingClientRect(),icon=button.querySelector('.lucide-plus').getBoundingClientRect();
 return {dx:icon.x+icon.width/2-bounds.x-bounds.width/2,dy:icon.y+icon.height/2-bounds.y-bounds.height/2,width:bounds.width,height:bounds.height};
}
runRendererAudit(async()=>{
 await render();await wait(()=>host.querySelector('[aria-label="选择主视频"]'),'empty primary');
 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;await paint();
  const primary=host.querySelector('[aria-label="选择主视频"]'),aux=host.querySelector('[aria-label="添加辅助素材"]');
  const primaryCenter=iconCenter(primary),auxCenter=iconCenter(aux);
  layouts.push({stage:'empty',theme,primaryCenter,auxCenter});
  record(theme+'PrimaryIconCentered',Math.abs(primaryCenter.dx)<=0.5&&Math.abs(primaryCenter.dy)<=0.5);
  record(theme+'AuxiliaryIconCentered',Math.abs(auxCenter.dx)<=0.5&&Math.abs(auxCenter.dy)<=0.5);
  record(theme+'ControlSizes',primaryCenter.width===72&&primaryCenter.height===72&&auxCenter.width===32&&auxCenter.height===32);
  await auditBridge().capture('empty-'+theme+'-icon-centers');
 }
 await clickAudit(host.querySelector('[aria-label="选择主视频"]'));await wait(()=>picks.length===1,'primary intent');
 record('PrimaryPurposeUnchanged',picks[0].target==='editor'&&picks[0].handle==='referenceVideos'&&picks[0].purpose==='primary_video');
 const embedded=(id,name,mediaType)=>({assetId:id,assetUrl:'asset://'+id,name,namespace:'hoodmagic',status:'Active',mediaType});
 workflow={...workflow,nodes:workflow.nodes.map(item=>({...item,data:{...item.data,
  primarySource:{kind:'asset',assetId:'primary'},sourceAsset:embedded('primary','primary','Video'),
  operationReferenceAssets:[embedded('ordinary-a','ordinary-a','Image')],prompt:'',
 }}))};
 await render();
 for(const theme of ['light','dark'])for(const prompt of ['','连续正文\\n第二行描述']){
  document.documentElement.dataset.theme=theme;
  workflow={...workflow,nodes:workflow.nodes.map(item=>({...item,data:{...item.data,prompt}}))};
  await render();
  const add=host.querySelector('[aria-label="添加辅助素材"]'),body=host.querySelector('.unified-video-prompt-editor__body');
  const a=add.getBoundingClientRect(),p=body.getBoundingClientRect(),center=iconCenter(add);
  record(theme+(prompt?'Typed':'Empty')+'AuxiliaryOnlyAlignedWithFirstPromptLine',Math.abs(a.top-p.top)<=0.5&&p.left>=a.right&&p.left-a.right<=16);
  record(theme+(prompt?'Typed':'Empty')+'AlignedPlusIconRemainsCentered',Math.abs(center.dx)<=0.5&&Math.abs(center.dy)<=0.5);
  layouts.push({stage:'ordinary-auxiliary',theme,promptEmpty:!prompt,add:a.toJSON(),prompt:p.toJSON(),center});
  await auditBridge().capture('ordinary-auxiliary-'+theme+'-'+(prompt?'typed':'empty')+'-first-line');
 }
 workflow={...workflow,nodes:workflow.nodes.map(item=>({...item,data:{...item.data,
  primarySource:{kind:'asset',assetId:'primary'},sourceAsset:embedded('primary','primary','Video'),
  operationReferenceAssets:[embedded('ordinary-a','ordinary-a','Image'),embedded('ordinary-b','ordinary-b','Image')],
  annotationDocument:{id:'a'.repeat(64),version:1,sourceRevision:'b'.repeat(64)},annotationPrompt:{schemaVersion:1,bindings},
  prompt:'保留正文 '+bindings.map(binding=>'{{hoodmagic:material-ref:'+binding.bindingId+'}}继续修改').join('，'),
 }}))};
 await render();await wait(()=>host.querySelectorAll('[data-video-frame-reference]').length===2,'saved annotations');
 for(const theme of ['dark','light'])for(const width of [700,420]){
  document.documentElement.dataset.theme=theme;host.style.width=width+'px';await paint();
  await wait(()=>(host.querySelector('.media-composer__content').dataset.materialsAbove==='true')===(width===420),'responsive material rail');
  const rail=host.querySelector('.media-composer__references'),primary=rail.querySelector('.composer-material-single'),merged=rail.querySelector('.composer-material-stack'),aux=rail.querySelector('[aria-label="添加辅助素材"]'),prompt=host.querySelector('.unified-video-prompt-editor__body');
  const key=theme+width,center=iconCenter(aux),a=aux.getBoundingClientRect(),p=prompt.getBoundingClientRect(),m=merged.getBoundingClientRect();
  const annotationSlot=rail.querySelector('.video-annotation-stack');
  record(key+'OneSharedAuxiliaryAndAnnotationSlot',rail.querySelectorAll('.composer-material-stack').length===1&&rail.querySelectorAll('.composer-material-single').length===1&&rail.querySelectorAll('.video-annotation-stack').length===1&&annotationSlot?.querySelector('.composer-material-stack')===merged);
  record(key+'MergedSlotGeometryUnchanged',annotationSlot?.getBoundingClientRect().width===72&&annotationSlot?.getBoundingClientRect().height===72&&m.width===72&&m.height===72);
  record(key+'MergedCountIncludesBothKinds',merged.querySelector('.composer-material-stack__count').textContent==='4');
  record(key+'AnnotationAtFrontOfMergedStack',merged.querySelector('.composer-material-stack__trigger').title.split('\\n').map(line=>line.split(' · ')[0]).join(',')==='00:01.350,00:02.350,ordinary-a,ordinary-b');
  record(key+'PrimaryThenMergedThenAuxiliaryThenPrompt',before(primary,merged)&&before(merged,aux)&&before(aux,prompt));
  record(key+'NoDuplicateAdd',rail.querySelectorAll('.canvas-composer-pick-materials__add').length===1&&!merged.querySelector('.lucide-plus'));
  record(key+'AuxiliaryIconCentered',Math.abs(center.dx)<=0.5&&Math.abs(center.dy)<=0.5);
  if(width===700)record(key+'AuxiliaryAdjacentToFirstPromptLine',a.x>=m.right-0.5&&p.x>=a.right&&p.x-a.right<=16&&Math.abs(a.top-p.top)<=0.5);
  layouts.push({stage:'saved',theme,width,center,annotation:{x:m.x,right:m.right},auxiliary:{x:a.x,right:a.right},prompt:{x:p.x},materialsAbove:host.querySelector('.media-composer__content').dataset.materialsAbove==='true'});
  await auditBridge().capture('saved-'+theme+'-'+width+'-reference-order');
 }
 host.style.width='700px';await paint();
 const saved=JSON.stringify(workflow.nodes[0].data);
 await clickAudit(host.querySelector('[aria-label="添加辅助素材"]'));await wait(()=>picks.length===2,'auxiliary intent');
 record('AuxiliaryPurposeUnchanged',picks[1].target==='editor'&&picks[1].handle==='referenceImages'&&picks[1].purpose==='reference');
 record('PickingPreservesSavedPromptAndAnnotation',JSON.stringify(workflow.nodes[0].data)===saved);
 await clickAudit(host.querySelector('.video-annotation-stack .composer-material-stack__trigger'));
 await wait(()=>document.querySelector('.composer-material-popover__list'),'merged item expansion');
 const list=document.querySelector('.composer-material-popover__list');
 const previews=[...list.querySelectorAll('.composer-material__preview')];
 record('MixedExpansionKeepsPerItemIdentity',previews.map(item=>item.getAttribute('aria-label')).join(',')==='继续编辑 00:01.350,继续编辑 00:02.350,ordinary-a,ordinary-b');
 record('OnlyAnnotationsHaveAnnotationActions',list.querySelectorAll('.video-annotation-stack__actions').length===2);
 const firstActions=list.querySelector('.video-annotation-stack__actions'),preview=previews[0].getBoundingClientRect(),actionsBounds=firstActions.getBoundingClientRect();
 record('AnnotationActionsStayWithinTheirTile',Math.abs(actionsBounds.right-preview.right)<=0.5&&Math.abs(actionsBounds.top-preview.top)<=0.5);
 await auditBridge().capture('merged-expanded-item-actions');
 await clickAudit(firstActions);await wait(()=>[...document.querySelectorAll('button')].some(button=>button.textContent==='移除标注图片'),'annotation removal action');
 await clickAudit([...document.querySelectorAll('button')].find(button=>button.textContent==='移除标注图片'));
 await wait(()=>!workflow.nodes[0].data.prompt.includes('{{hoodmagic:material-ref:annotation-entry-1}}'),'exact annotation removed');
 record('AnnotationRemovalPreservesOrdinaryInputs',JSON.stringify(workflow.nodes[0].data.operationReferenceAssets)===JSON.stringify(JSON.parse(saved).operationReferenceAssets));
 record('AnnotationRemovalPreservesOtherAnnotationAndText',workflow.nodes[0].data.prompt.includes('{{hoodmagic:material-ref:annotation-entry-2}}')&&workflow.nodes[0].data.prompt.includes('保留正文')&&workflow.nodes[0].data.prompt.split('继续修改').length===3);
 record('MixedStackUpdatesAfterAnnotationRemoval',host.querySelector('.video-annotation-stack .composer-material-stack__count').textContent==='3');
 disabled=true;await render();
 record('DisabledAuxiliaryStillBlocked',host.querySelector('[aria-label="添加辅助素材"]').disabled);
 const previous=picks.length;host.querySelector('[aria-label="添加辅助素材"]').click();await paint();
 record('DisabledAuxiliaryDoesNotPick',picks.length===previous);
 root.unmount();
 return {checks,layouts,picks,classification:'real Electron components and measured DOM; synthetic narrow asset and annotation bridge'};
});
`

it('merges saved annotations and auxiliary references before the plus and centers both video plus icons', async () => {
  const audit = await runElectronRendererAudit<{ checks: Record<string, boolean> }>({
    label: 'canvas-video-reference-layout',
    module: layoutModule,
    graphics: 'warp',
    width: 1050,
    height: 700,
    timeoutMs: 40_000,
  })
  expect(Object.entries(audit.result.checks).filter(([, passed]) => !passed)).toEqual([])
}, 50_000)
