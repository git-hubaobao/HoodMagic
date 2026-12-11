import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('opens a saved Canvas video editor by durable identity without a display URL and preserves its draft on failure', async () => {
  const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasVideoEditorHost} from '/src/renderer/src/features/canvas/components/CanvasVideoEditorHost.tsx';
import {CanvasMediaWindowEntryProvider} from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {VideoGenerationWorkflowNode} from '/src/renderer/src/components/workflow/VideoGenerationWorkflowNode.tsx';
import {composerInputsForNode,primaryVideoComposerInput} from '/src/renderer/src/features/canvas/components/canvasNodeComposerInputs.ts';
import {parseOpenCanvasMediaWindow} from '/src/shared/ipc/canvasMediaWindow.ts';
import {auditBridge,runRendererAudit,assertAudit as check,nextPaint as paint,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts';
import {realClick} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';

const checks={},requests=[],errors=[],callOrder=[],snapshots=[];
const counts={flush:0,commit:0,generation:0,assetList:0,composer:0,fetch:0,xhr:0};
const source={kind:'asset',assetId:'legacy-video'};
const annotationDocument={id:'b'.repeat(64),version:4,sourceRevision:'a'.repeat(64)};
const sourceAsset={assetId:source.assetId,assetUrl:'asset://legacy-video',name:'Saved original',namespace:'local',status:'Active'};
const savedTarget={
  id:'saved-video-editor',type:'video_generation',position:{x:400,y:0},
  data:{
    label:'Saved video edit',functionMode:'video_editor',generationMode:'edit',
    prompt:'Keep the saved annotation explanation.',provider:'hoodmagic',model:'saved-video-model',
    resolution:'720p',ratio:'16:9',duration:5,generateAudio:false,enableWebSearch:false,
    watermark:false,returnLastFrame:false,primarySource:source,primarySourceNodeId:'source-node',
    sourceAsset,annotationDocument,
  },
};
const savedWorkflow={
  ...createPrimaryWorkflow('saved-video-target-regression','2026-10-12T00:00:00.000Z'),
  projectId:'saved-video-target-regression',revision:17,
  nodes:[{id:'source-node',type:'video_asset',position:{x:0,y:0},data:sourceAsset},savedTarget],
  edges:[],
};
let workflow=savedWorkflow,mutationsDisabled=false,bridgeAvailable=true,rejectOpen=false;
const originalDocument=JSON.stringify(savedWorkflow);
const api={
  openCanvasMediaWindow:async request=>{
    callOrder.push('open');
    requests.push(parseOpenCanvasMediaWindow(request));
    if(rejectOpen)throw Error('Original asset is missing');
    return{sessionId:'saved-video-session-'+requests.length};
  },
};
const hostApi={listAssets:async()=>{counts.assetList++;return[]}};
const props={deletable:true,draggable:true,dragging:false,isConnectable:true,positionAbsoluteX:0,positionAbsoluteY:0,selected:true,selectable:true,zIndex:0};
const host=document.createElement('main');
host.style.padding='48px';
document.body.append(host);
const root=createRoot(host);
async function flushWorkflow(){
  counts.flush++;
  callOrder.push('flush');
  return workflow;
}
function render(){
  const node=workflow.nodes.find(node=>node.id===savedTarget.id);
  const actions={
    language:'en',workflow,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),
    mutationsDisabled,videoModelOptions:[],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,
    onPromptChange:()=>counts.commit++,onPromptMentionSelect:()=>false,
    onRunNode:()=>counts.generation++,getRunDisabledReason:()=>undefined,
    onOpenNodeComposer:()=>counts.composer++,
  };
  flushSync(()=>root.render(
    h(ReactFlowProvider,null,
      h(CanvasMediaWindowEntryProvider,{
        api:bridgeAvailable?api:{},workflow,readWorkflow:()=>workflow,flushWorkflow,language:'en',
        onError:message=>errors.push(message),
      },h(CanvasVideoEditorHost,{
        workflow,assets:[],api:hostApi,commitDocument:()=>counts.commit++,flushWorkflow,
        readHistory:()=>({past:[],pastOperations:[],present:workflow,future:[],futureOperations:[]}),
      },h(WorkflowNodeActionsProvider,{value:actions},
        h(VideoGenerationWorkflowNode,{...props,id:node.id,type:node.type,data:node.data}),
      ))),
    ),
  ));
}
const trigger=()=>host.querySelector('button[aria-label="Advanced edit"]');
const record=(name,condition)=>{checks[name]=!!condition;check(condition,name)};
function unchanged(name){
  record(name,JSON.stringify(workflow)===originalDocument&&
    workflow.nodes.find(node=>node.id===savedTarget.id).data.annotationDocument===annotationDocument);
  snapshots.push({name,workflow:structuredClone(workflow)});
}
const nativeFetch=window.fetch,nativeSend=XMLHttpRequest.prototype.send;
window.fetch=()=>{counts.fetch++;throw Error('Direct recovery attempted a network request')};
XMLHttpRequest.prototype.send=function(){counts.xhr++;throw Error('Direct recovery attempted XMLHttpRequest')};
render();

runRendererAudit(async()=>{
  await paint();
  const input=primaryVideoComposerInput(composerInputsForNode(workflow,savedTarget.id,'en'),savedTarget);
  record('AssetOnlyFixtureHasNoDisplayPreview',input?.identity==='asset:legacy-video'&&!input.previewUrl&&!host.querySelector('video'));
  record('SavedTargetDirectEditEnabledWithoutDisplayUrl',trigger()&&!trigger().disabled);
  await auditBridge().capture('saved-target-no-preview');
  await realClick(trigger());
  await wait(()=>requests.length===1,'saved target open');
  record('AcknowledgedExistingMainEntry',JSON.stringify(requests[0])===JSON.stringify({
    workspaceItemId:workflow.projectId,workflowId:workflow.id,nodeId:'source-node',
    source,target:{kind:'existing',nodeId:savedTarget.id},initialMode:'edit',
  }));
  record('FlushPrecedesOpen',JSON.stringify(callOrder)===JSON.stringify(['flush','open']));
  record('DirectEditDidNotOpenNodeComposer',counts.composer===0);
  unchanged('OpenPreservesSavedGraphAndAnnotationReference');

  workflow={...savedWorkflow,nodes:savedWorkflow.nodes.map(node=>node.id===savedTarget.id
    ?{...node,data:{...node.data,primarySource:undefined}}:node)};
  render();await paint();
  record('MissingDurableIdentityDisabled',trigger().disabled);
  await realClick(trigger());
  record('MissingIdentityDoesNotOpenMain',requests.length===1&&counts.flush===1);

  workflow=savedWorkflow;mutationsDisabled=true;render();await paint();
  record('MutationsDisabledBlocksDirectEdit',trigger().disabled);
  await realClick(trigger());
  record('MutationBarrierDoesNotOpenMain',requests.length===1&&counts.flush===1);

  mutationsDisabled=false;bridgeAvailable=false;render();await paint();
  record('MissingMainBridgeDisabled',trigger().disabled);
  await realClick(trigger());
  record('MissingBridgeDoesNotOpenMain',requests.length===1&&counts.flush===1);

  bridgeAvailable=true;rejectOpen=true;render();await paint();
  record('MissingOriginalStillReachesMainValidation',!trigger().disabled);
  await realClick(trigger());
  await wait(()=>errors.length===1,'Main missing-original error');
  record('MainFailureReported',errors[0]==='Could not open the Canvas media window. Check the original and node, then retry.');
  record('RejectedEntryKeepsOriginalSourceAndExistingTarget',JSON.stringify(requests[1])===JSON.stringify(requests[0]));
  unchanged('MainRejectionPreservesSavedDraftAndAnnotationReference');
  await auditBridge().capture('saved-target-main-rejected');

  rejectOpen=false;await realClick(trigger());
  await wait(()=>requests.length===3,'retry saved target');
  record('RetryUsesSameDurableEntry',JSON.stringify(requests[2])===JSON.stringify(requests[0]));
  unchanged('RetryPreservesSavedGraphAndAnnotationReference');
  record('OpenRejectRetryUseOnlyFlushAndOpen',JSON.stringify(callOrder)===JSON.stringify(['flush','open','flush','open','flush','open']));
  record('NoGenerationPersistenceAssetLookupOrNetwork',counts.commit===0&&counts.generation===0&&counts.assetList===0&&counts.fetch===0&&counts.xhr===0);
  root.unmount();
  window.fetch=nativeFetch;XMLHttpRequest.prototype.send=nativeSend;
  return{checks,requests,errors,callOrder,counts,snapshots,
    classification:'real Electron component and native pointer; synthetic narrow Main entry with real intent parser',
    actualAppMainResolutionAndPersistenceReadback:'Unrun'};
});
`
  const audit = await runElectronRendererAudit<{ checks: Record<string, boolean> }>({
    label: 'canvas-saved-video-target',
    module,
    graphics: 'warp',
    width: 980,
    height: 640,
    timeoutMs: 90_000,
  })
  expect(Object.entries(audit.result.checks).filter(([, passed]) => !passed)).toEqual([])
}, 120_000)
