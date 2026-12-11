import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/canvas.css';
import {createElement as h,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';
import {createPrimaryWorkflow,reduceCanvasOperations} from '@hoodmagic/video-core';
import {CanvasComposerReferences} from '/src/renderer/src/features/canvas/components/CanvasComposerReferences.tsx';
import {CanvasReferenceRemovalContext} from '/src/renderer/src/features/canvas/components/CanvasReferenceRemovalContext.ts';
import {useCanvasReferencePickerActions} from '/src/renderer/src/features/canvas/hooks/useCanvasReferencePickerActions.ts';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {createHistory} from '/src/renderer/src/workflow/history.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit} from '/src/test-support/rendererAuditClient.ts';
const noop=()=>{},seed=createPrimaryWorkflow('reference-composer');
seed.nodes=[{id:'target',type:'image_generation',position:{x:0,y:0},data:{label:'Image',modelConfigId:'vision',providerProfileId:'',prompt:'Describe',size:'1024x1024',quality:'high',outputFormat:'png',count:1}},...['a','b'].map(id=>({id,type:'image_asset',position:{x:0,y:0},data:{namespace:'hoodmagic',name:id,assetId:id,assetUrl:'asset://'+id,status:'Active'}}))];seed.edges=[];
const assets=['a','b'].map((id,i)=>({id,name:'Image '+id,assetType:'Image',assetUrl:'asset://'+id,url:'hoodmagic-image://artifact/ui-image-'+i,status:'Active',sourceType:'local_file'}));
let inspect,actions,unsupported=false;
function App(){const history=useRef(createHistory(seed)),[workflow,setWorkflow]=useState(seed),[allowed,setAllowed]=useState(true),stage=useRef(null);const textModels=[{id:'vision',model:'Vision',providerId:'',supportsImageInput:true}],imageModels=[{id:'vision',providerProfileId:'',supportsReferenceImages:allowed,maxReferenceImages:4}];
const pick=useCanvasReferencePickerActions({api:{applyCanvasCommand:async envelope=>{const next={...reduceCanvasOperations(history.current.present,envelope.operations).workflow,revision:history.current.present.revision+1};return{ok:true,result:{commandId:envelope.commandId,graphRevision:next.revision,workflow:next,changedNodeIds:[],changedEdgeIds:[],duplicate:false}}}},publishHistory:value=>{history.current=value;setWorkflow(value.present)},synchronizeAuthoritativeWorkflow:noop,assetsRef:useRef(assets),canvasElementRef:stage,closeCanvasMenu:noop,commitDocument:()=>{throw Error('Unexpected optimistic commit')},historyRef:history,languageRef:useRef('en'),mutationsDisabled:false,onError:message=>{throw Error(message)},persistenceRef:useRef({status:'idle'}),workflow,textModelOptions:textModels,imageModelOptions:imageModels});
actions=pick;inspect={get workflow(){return history.current.present},setAllowed,textTarget:()=>{const next={...seed,nodes:[{id:'target',type:'text_generation',position:{x:0,y:0},data:{label:'Writing',modelConfigId:'vision',providerId:'',model:'Vision',prompt:'Describe',temperature:0.7,maxTokens:100}},...seed.nodes.slice(1)]};history.current=createHistory(next);setWorkflow(next)}};
const value={workflow,language:'en',mutationsDisabled:false,runningNodeIds:new Set(),modifiedNodeIds:new Set(),runsByNodeId:new Map(),textModelOptions:textModels,imageModelOptions:imageModels,getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:noop,onPromptMentionSelect:()=>false,onRunNode:noop,getRunDisabledReason:()=>undefined,onOpenContextPicker:pick.openContextPickerForNode};
return h('div',{ref:stage,tabIndex:-1,className:'canvas-workbench',style:{padding:32,display:'block'}},h(WorkflowNodeActionsProvider,{value},h(CanvasReferenceRemovalContext.Provider,{value:pick.removeCanvasReference},h('div',{className:'media-composer',style:{width:650}},h(CanvasComposerReferences,{node:workflow.nodes[0],assets})))));}
const root=document.createElement('div');document.body.append(root);createRoot(root).render(h(App));
const find=label=>document.querySelector('[aria-label="'+label+'"]');
runRendererAudit(async()=>{
 await wait(()=>find('Add material'),'reference entry');
 check(!document.querySelector('.composer-material-stack'),'Empty inputs reserved a stack');
 check(!find('Add material').disabled,'Image model must enable image references');
 await clickAudit(find('Add material'));check(actions.referencePickerIntent?.targetNodeId==='target','Capture image target');
 await actions.handleCanvasNodePick('a');await paint();
 const single=document.querySelector('.composer-material-single');
 check(single&&!document.querySelector('.composer-material-stack__count'),'One input must be a complete single tile without a count');
 check(single.getBoundingClientRect().width===72&&single.getBoundingClientRect().height===72,'Single input has incomplete geometry');
 check(Boolean(find('Remove reference Image a')),'Single reference has no direct removal');
 await actions.handleCanvasNodePick('b');await paint();check(!actions.nodePickError,'Reference failed: '+actions.nodePickError);actions.closeReferencePicker();await paint();
 check(inspect.workflow.nodes.length===3&&inspect.workflow.edges.length===2,'Only existing nodes are connected');
 const b=structuredClone(inspect.workflow.edges[1]),sourceNodes=JSON.stringify(inspect.workflow.nodes);
 check(inspect.workflow.edges.map(e=>e.binding.assetId).join(',')==='a,b','Click order and exact identity');
 await clickAudit(find('Browse 2 inputs'));await paint();
 check(document.querySelectorAll('.composer-material-popover .composer-material').length===2,'Horizontal two material previews');
 check(getComputedStyle(document.querySelector('.composer-material-popover__list')).overflowX==='auto','Horizontal scroll retained');
 await clickAudit(find('Remove reference Image a'));await wait(()=>inspect.workflow.edges.length===1,'confirmed removal');await paint();
 check(JSON.stringify(inspect.workflow.nodes)===sourceNodes,'Removal changed source nodes: '+JSON.stringify(inspect.workflow.nodes));
 const remaining=inspect.workflow.edges[0];
 check(remaining.id===b.id&&remaining.sourceNodeId===b.sourceNodeId&&JSON.stringify(remaining.binding)===JSON.stringify(b.binding),'Removal changed another fixed identity: '+JSON.stringify({before:b,after:remaining}));
 check(document.querySelector('.composer-material-single')&&!document.querySelector('.composer-material-popover')&&!document.querySelector('.composer-material-stack__count'),'2 to 1 retained stack or stale dialog');
 await wait(()=>document.activeElement===find('Remove reference Image b'),'focus on remaining single reference');
 const image=document.querySelector('.composer-material-single img');check(getComputedStyle(image).objectFit==='contain','Single image was cropped');
 image.dispatchEvent(new Event('error'));await paint();check(Boolean(find('Remove reference Image b')),'Preview failure removed recovery action');
 await auditBridge().capture('reference-single-after-remove');
 await clickAudit(find('Remove reference Image b'));await wait(()=>inspect.workflow.edges.length===0,'last reference removed');
 await wait(()=>document.activeElement===find('Add material'),'empty input focus returns to add');
 check(!document.querySelector('.composer-material-single,.composer-material-stack')&&JSON.stringify(inspect.workflow.nodes)===sourceNodes,'1 to 0 changed sources or left empty material geometry');
 inspect.setAllowed(false);await paint();check(find('Add material').disabled,'Unsupported model cannot enter picking');
 inspect.textTarget();await paint();check(find('Add material')&&!find('Add material').disabled,'Text context picker must accept reviewed visual input');
 await clickAudit(find('Add material'));await paint();
 check(!document.querySelector('.node-upload-menu')&&actions.referencePickerIntent?.targetNodeId==='target','Text plus must directly enter Canvas selection with exact target');
 await actions.handleCanvasNodePick('a');await paint();check(inspect.workflow.nodes[0].type==='text_generation'&&inspect.workflow.edges.length===1,'Text selection must add reference and preserve text node');
 check(inspect.workflow.edges[0].binding.assetId==='a','Text context lost exact source identity');
 return {passed:true,nodeCount:inspect.workflow.nodes.length,transitions:[0,1,2,1,0],removedAssetIds:['a','b']};
});
`
it('keeps exact model admission and Canvas stack removal bound to existing exact edges', async () => {
  const audit = await runElectronRendererAudit<{ passed: boolean }>({
    label: 'round-two-reference-composer',
    module,
    width: 980,
    height: 640,
    timeoutMs: 30_000,
  })
  expect(audit.result.passed).toBe(true)
}, 40_000)
