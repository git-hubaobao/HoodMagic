import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/canvas.css';
import {createElement as h,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';
import {ReactFlowProvider} from '@xyflow/react';
import {createPrimaryWorkflow,reduceCanvasOperations} from '@hoodmagic/video-core';
import {CanvasComposerReferences} from '/src/renderer/src/features/canvas/components/CanvasComposerReferences.tsx';
import {CanvasNodePickingLayer} from '/src/renderer/src/features/canvas/components/CanvasNodePickingLayer.tsx';
import {CanvasNodeTopTools} from '/src/renderer/src/features/canvas/components/CanvasNodeTopTools.tsx';
import {CanvasReferenceRemovalContext} from '/src/renderer/src/features/canvas/components/CanvasReferenceRemovalContext.ts';
import {TextGenerationWorkflowNode} from '/src/renderer/src/components/workflow/TextGenerationWorkflowNode.tsx';
import {CanvasNodeComposer} from '/src/renderer/src/features/canvas/components/CanvasNodeComposer.tsx';
import {CanvasWorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx';
import {useCanvasReferencePickerActions} from '/src/renderer/src/features/canvas/hooks/useCanvasReferencePickerActions.ts';
import {createHistory,commitHistory,undoHistory,redoHistory} from '/src/renderer/src/workflow/history.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit} from '/src/test-support/rendererAuditClient.ts';
let inspect,lateResolve,cancelResolve,rejectSave=false,status='succeeded',legacy=false,details=0,cancellations=0;
const imports=[],writes=[],commands=[],noop=()=>{},hash='a'.repeat(64);
window.videoTool={listAssets:async()=>({items:[]}),importTextGenerationInput:async input=>{
 imports.push({kind:input.kind,name:input.name,bytes:[...input.bytes]});
 if(input.name==='late.md')await new Promise(resolve=>lateResolve=resolve);
 return {kind:'markdown',inputId:hash,contentHash:hash,contentIdentity:'sha256:'+hash,name:input.name,sizeBytes:input.bytes.length,characterCount:input.bytes.length};
}};
const seed=createPrimaryWorkflow('text-entry');
const writer={id:'writer',type:'text_generation',position:{x:0,y:0},data:{label:'Writer',prompt:'Keep prompt',generationPrompt:'Keep prompt',documentText:'Original body',modelConfigId:'vision',providerId:'',model:'Vision',temperature:0.7,maxTokens:128,attachments:[]}};
seed.nodes=[writer,{...writer,id:'text-source',data:{...writer.data,label:'Markdown body',documentText:'# Markdown source'}},
 {id:'image',type:'image_asset',position:{x:0,y:0},data:{name:'Original image',namespace:'hoodmagic',assetId:'original-image',assetUrl:'hoodmagic-image://asset/original-image',status:'Active'}},
 {id:'audio',type:'audio_asset',position:{x:0,y:0},data:{name:'Original audio',namespace:'hoodmagic',assetId:'original-audio',assetUrl:'hoodmagic-media://asset/original-audio',status:'Active'}}];seed.edges=[];
const models=[{id:'vision',providerId:'',model:'Vision',label:'Vision',supportsImageInput:true},{id:'blind',providerId:'',model:'Text only',label:'Text only',supportsImageInput:false}];
function App(){
 const hist=useRef(createHistory(seed)),[workflow,setWorkflow]=useState(seed),stage=useRef(null),tools=useRef(null),[refresh,setRefresh]=useState(0),[showComposer,setShowComposer]=useState(false);
 const publish=value=>{hist.current=value;setWorkflow(value.present)};
 const update=(id,patch,selection,base,imported)=>{writes.push({id,patch,selection,base,imported});if(rejectSave)return Promise.reject(Error('Controlled document conflict'));const current=hist.current.present;publish(commitHistory(hist.current,{...current,nodes:current.nodes.map(node=>node.id===id?{...node,data:{...node.data,...patch}}:node)},[{type:'replace_nodes',nodes:[{...current.nodes.find(n=>n.id===id),data:{...current.nodes.find(n=>n.id===id).data,...patch}}]}]));};
 const pick=useCanvasReferencePickerActions({api:{applyCanvasCommand:async envelope=>{commands.push(envelope);const next={...reduceCanvasOperations(hist.current.present,envelope.operations).workflow,revision:hist.current.present.revision+1};return{ok:true,result:{commandId:envelope.commandId,graphRevision:next.revision,workflow:next,changedNodeIds:[],changedEdgeIds:[],duplicate:false}}}},publishHistory:publish,synchronizeAuthoritativeWorkflow:noop,assetsRef:useRef([]),canvasElementRef:stage,closeCanvasMenu:noop,commitDocument:noop,historyRef:hist,languageRef:useRef('zh'),mutationsDisabled:false,onError:message=>{throw Error(message)},persistenceRef:useRef({status:'idle'}),workflow,textModelOptions:models,imageModelOptions:[],videoModelOptions:[]});
 const node=workflow.nodes[0];
 const value={workflow,language:'zh',mutationsDisabled:false,runsByNodeId:new Map(legacy?[['writer',[{id:'legacy-current',status}]]]:[]),runningNodeIds:new Set(['expired','submission_unknown'].includes(status)?['writer']:[]),modifiedNodeIds:new Set(),textModelOptions:models,textGenerationViews:new Map([['writer',{runtimeV2Enabled:true,runs:legacy?[]:[{id:'current',status},{id:'old-failed',status:'failed'}],artifacts:[],selection:{revision:3,runId:'run-A',artifactId:'artifact-A',availability:'available'},activeText:'Original body'}]]),getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:noop,onPromptMentionSelect:()=>false,onRunNode:()=>{throw Error('No generation authorized')},onRetryTextGeneration:()=>{throw Error('No retry authorized')},getRunDisabledReason:()=>undefined,onUpdateText:update,onCloseNodeComposer:()=>setShowComposer(false),onOpenNodeDetails:()=>details++,onCancelTextGeneration:async()=>{cancellations++;await new Promise(resolve=>cancelResolve=resolve);status='cancelled';setRefresh(value=>value+1)},onOpenContextPicker:pick.openContextPickerForNode};
 inspect={get workflow(){return hist.current.present},pick,update:patch=>update('writer',patch),undo:()=>publish(undoHistory(hist.current)),redo:()=>publish(redoHistory(hist.current)),switchTask:()=>{const next={...hist.current.present,projectId:hist.current.present.projectId+'-new'};hist.current=createHistory(next);setWorkflow(next)},setStatus:next=>{status=next;setRefresh(value=>value+1)},setLegacy:next=>{legacy=next;setRefresh(value=>value+1)},showComposer:setShowComposer};
 return h(CanvasWorkflowNodeActionsProvider,{value:{workflow:value,audio:{enabled:true,views:new Map(),modelOptions:[],onUpdate:noop,onCancel:noop,onRetry:noop}}},h(CanvasReferenceRemovalContext.Provider,{value:pick.removeCanvasReference},
  h('main',{ref:stage,tabIndex:-1,className:'canvas-stage',style:{height:'100vh',position:'relative',padding:24,display:'block',overflow:'auto'}},
   h('div',{className:'react-flow__node','data-id':'writer',style:{position:'relative',width:280}},h(TextGenerationWorkflowNode,{id:'writer',data:node.data,selected:true})),
   h('div',{className:'media-composer',style:{width:650,marginTop:40}},h(CanvasComposerReferences,{node,assets:[]})),
   ...workflow.nodes.slice(1).map(source=>h('div',{key:source.id,className:'react-flow__node','data-id':source.id,style:{position:'relative',display:'inline-block',margin:12}},h('button',{id:'source-'+source.id},source.data.name||source.data.label))),
   h(CanvasNodePickingLayer,{actions:pick,stageRef:stage,workflow}),
   h(CanvasNodeTopTools,{node,position:{left:350,top:24,placement:'below'},repositionToken:'qa',stageSize:{width:1280,height:820},topToolsRef:tools}),
   showComposer?h(CanvasNodeComposer,{node,stageRef:stage,onClose:()=>setShowComposer(false),onError:noop,onToast:noop}):null
  )));
}
createRoot(document.body.appendChild(document.createElement('div'))).render(h(ReactFlowProvider,null,h(App)));
const named=name=>document.querySelector('[aria-label="'+name+'"]');
const native=async element=>{check(element,'Native target missing');const box=element.getBoundingClientRect();const p={x:box.x+box.width/2,y:box.y+box.height/2};await auditBridge().input({type:'mouseMove',...p});await auditBridge().input({type:'mouseDown',...p,button:'left'});await auditBridge().input({type:'mouseUp',...p,button:'left'});await paint()};
const leave=async()=>{await native(named('退出素材点选'));await wait(()=>!document.querySelector('[data-canvas-node-picking]'),'picker exit')};
const upload=async(name,content,type='text/markdown')=>{
 const input=named('导入 Markdown 正文');check(input&&input.accept==='.md,text/markdown'&&!input.multiple,'Header is not .md-only');
 input.click=()=>{};
 await native(document.querySelector('.canvas-node-top-tools .node-upload-trigger'));
 await native([...document.querySelectorAll('.node-upload-menu button')].find(button=>button.textContent.trim()==='本地文件'));
 check(!document.querySelector('.node-upload-menu'),'Local document selection did not close its source menu');
 Object.defineProperty(input,'files',{configurable:true,value:[new File([content],name,{type})]});
 input.dispatchEvent(new Event('change',{bubbles:true}));await paint();
};
runRendererAudit(async()=>{
 await wait(()=>named('添加素材'),'actual text +');
 const sourceSnapshot=JSON.stringify(inspect.workflow.nodes.slice(1));
 await native(named('添加素材'));check(document.querySelector('[data-canvas-node-picking]')&&!document.querySelector('.node-upload-menu'),'Plus did not directly enter Canvas picking');
 await native(document.getElementById('source-image'));await wait(()=>inspect.workflow.edges.length===1,'image semantic edge');
 check(inspect.workflow.edges[0].binding.assetId==='original-image'&&commands[0].operations[0].type==='connect_edges','Image pick lost canonical asset/semantic command');
 await native(document.getElementById('source-text-source'));await wait(()=>inspect.workflow.edges.length===2,'text prompt edge');
 check(inspect.workflow.edges[1].sourceHandle==='text'&&inspect.workflow.edges[1].targetHandle==='prompt','Text/Markdown source not wired as text context');
 check(inspect.pick.referencePickerCurrentCount===2,'Text context omitted from selected count');await leave();
 await auditBridge().capture('text-plus-direct-pick-image-and-markdown');
 await native(named('浏览 2 项输入素材')||named('Browse 2 inputs'));
 const remove=[...document.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')?.includes('移除引用')&&button.getAttribute('aria-label')?.includes('Original image'));
 await native(remove);await wait(()=>inspect.workflow.edges.length===1,'remove edge only');
 check(JSON.stringify(inspect.workflow.nodes.slice(1))===sourceSnapshot,'Removing reference deleted source/original');
 inspect.undo();await paint();check(inspect.workflow.edges.length===2,'Undo lost exact reference');inspect.redo();await paint();check(inspect.workflow.edges.length===1,'Redo reference removal failed');inspect.undo();await paint();
 inspect.update({modelConfigId:'blind',model:'Text only'});await paint();check(inspect.workflow.edges.length===2,'Switching model silently dropped materials');
 await native(named('添加素材'));await native(document.getElementById('source-image'));check(inspect.workflow.edges.length===2,'Duplicate source changed edges');await leave();
 inspect.undo();await paint();
 await upload('brief.md','# Imported body');
 const editor=await wait(()=>document.querySelector('dialog[open] textarea'),'Markdown document editor');
 check(editor.value==='# Imported body','Markdown did not enter body editor');
 check(writes.every(write=>!write.patch.attachments),'Header wrote generation attachment');
 check(inspect.workflow.nodes[0].data.documentText==='Original body'&&inspect.workflow.nodes[0].data.generationPrompt==='Keep prompt','Import prematurely wrote body or prompt');
 check(document.querySelector('dialog').dataset.importedOriginalIdentity==='sha256:'+hash,'Verified original identity missing from document edit');
 rejectSave=true;await native([...document.querySelectorAll('dialog button')].find(button=>button.textContent.includes('保存并关闭')));
 check(editor.isConnected&&editor.value==='# Imported body'&&document.querySelector('dialog [role=alert]'),'Conflict discarded document draft');
 check(writes.at(-1).selection.artifactId==='artifact-A'&&writes.at(-1).selection.revision===3&&writes.at(-1).base==='Original body','Import bypassed original selection/base conflict intent');
 rejectSave=false;await native([...document.querySelectorAll('dialog button')].find(button=>button.textContent.includes('保存并关闭')));
 await wait(()=>!document.querySelector('dialog[open]'),'explicit document save');
 check(inspect.workflow.nodes[0].data.documentText==='# Imported body'&&!inspect.workflow.nodes[0].data.attachments.length,'Document save created attachment');
 await upload('wrong.png','not markdown','image/png');check(!document.querySelector('dialog[open]')&&imports.every(input=>input.name!=='wrong.png'),'Non-md header import executed');
 await upload('late.md','# Stale');await wait(()=>lateResolve,'pending Main import');inspect.switchTask();await paint();lateResolve();await paint();check(!document.querySelector('dialog[open]'),'Late file receipt reopened a different task');
 check(JSON.stringify(inspect.workflow.nodes.slice(1))===sourceSnapshot,'Document import changed source nodes');
 inspect.showComposer(true);await paint();
 const footer=document.querySelector('.canvas-node-composer .media-composer__submit'),bodyToggle=footer?.querySelector('input[type=checkbox]'),bodyLabel=bodyToggle?.closest('label'),save=footer?.querySelector('[data-text-document-action=library]');
 check(bodyToggle&&save&&bodyLabel.nextElementSibling?.contains(save),'Node-body context is not immediately before save actions');
 const toggleBox=bodyLabel.getBoundingClientRect(),saveBox=save.getBoundingClientRect();
 check(Math.abs(toggleBox.top+toggleBox.height/2-saveBox.top-saveBox.height/2)<2&&toggleBox.right<=saveBox.left,'Node-body toggle and save do not share the right-hand footer row');
 check(document.querySelectorAll('.canvas-node-composer input[type=checkbox]').length===1&&!document.querySelector('.canvas-node-composer__candidate'),'Duplicate body control or result remained in prompt panel');
 check(document.querySelector('.react-flow__node[data-id=writer]').textContent.includes('Original body'),'Node output disappeared with composer candidate removal');
 await native(bodyLabel);check(inspect.workflow.nodes[0].data.includeDocumentContext===true,'Relocated node-body toggle lost its persisted callback');
 bodyToggle.focus();await auditBridge().input({type:'keyDown',keyCode:'Space'});await auditBridge().input({type:'keyUp',keyCode:'Space'});await paint();
 check(inspect.workflow.nodes[0].data.includeDocumentContext===false,'Relocated toggle no longer supports keyboard Space');
 await auditBridge().capture('text-composer-body-context-footer-no-duplicate-result');
 inspect.showComposer(false);await paint();
 inspect.setStatus('expired');await paint();check(!document.querySelector('.workflow-text-preview__loading-surface,.workflow-node-generation-status'),'Expired run still shows running progress');
 inspect.setStatus('submission_unknown');await paint();check(!document.querySelector('article.workflow-node').textContent.includes('提交结果待确认')&&!document.querySelector('.workflow-text-preview__loading-surface'),'Unknown acceptance must not add a node banner or spinner');
 check(!document.querySelector('article.workflow-node').textContent.includes('查看任务详情'),'Task recovery stays in history and generation controls');
 inspect.showComposer(true);await paint();let send=document.querySelector('.canvas-node-composer .media-composer__send');check(send&&!send.disabled&&send.getAttribute('aria-label')!=='提交结果待确认','Historical uncertainty must allow an explicit new command');
 check(!document.querySelector('.canvas-node-composer .media-composer__model button')?.disabled,'Inactive unknown must not lock model parameters');
 check(![...document.querySelectorAll('.canvas-node-composer button')].some(button=>button.textContent.trim()==='停止本地等待'),'Inactive unknown must not expose fake cancellation');
 await auditBridge().capture('text-inactive-unknown-new-generation-available');
 inspect.setStatus('submitting');await paint();send=document.querySelector('.canvas-node-composer .media-composer__send');check(!send.disabled&&send.getAttribute('aria-label')==='停止本地等待','Active transport exposes local stop');
 await native(send);await wait(()=>cancelResolve,'cancel callback');check(cancellations===1&&status==='submitting','Cancellation receipt remains asynchronous');cancelResolve();await wait(()=>status==='cancelled','cancel receipt releases controls');
 inspect.setLegacy(true);inspect.setStatus('submission_unknown');await paint();check(!document.querySelector('.canvas-node-composer .media-composer__send')?.disabled,'Legacy unknown must not hold a fake active lock');
 check(![...document.querySelectorAll('article.workflow-node button')].some(button=>button.textContent.trim()==='停止本地等待'),'Recovery controls must not expand the node');
 await auditBridge().capture('text-after-local-waiting-cancelled');
 return {passed:true,plusNoMenu:true,textAndImageEdges:true,mdDocumentOnly:true,sourceNodesPreserved:true,lateReceiptGuard:true,unknownNewCommandEnabled:true,legacyUnknownUnlocked:true,localWaitingCancelled:true,keyboardNodeCancellation:false,cancellations,imports,commands:commands.length};
});
`

it('directly picks text/image context and imports header .md only into a guarded document editor with terminal run states', async () => {
  const audit = await runElectronRendererAudit<{ passed: boolean; unknownNewCommandEnabled: boolean }>({
    label: 'text-input-entry',
    module,
    width: 1280,
    height: 820,
    timeoutMs: 60_000,
  })
  expect(audit.result.passed).toBe(true)
  expect(audit.result.unknownNewCommandEnabled).toBe(true)
}, 70_000)
