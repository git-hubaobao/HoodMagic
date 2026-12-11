import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ReactFlow,Handle,Position} from '@xyflow/react';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {ImageAssetWorkflowNode,VideoAssetWorkflowNode,AudioAssetWorkflowNode} from '/src/renderer/src/components/workflow/AssetWorkflowNodes.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {CanvasArchiveNotice} from '/src/renderer/src/features/canvas/components/CanvasArchiveNotice.tsx';
import {bindAssetToNode} from '/src/renderer/src/workflow/canvasAssetBindings.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,assertWithinViewport} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.className='canvas-workbench';host.style.cssText='position:fixed;inset:0';document.body.append(host);
const kinds=['image','video','audio'];
const initial={...createPrimaryWorkflow('missing-original-app'),nodes:kinds.map((kind,index)=>({
 id:'missing-'+kind,type:kind+'_asset',position:{x:30+index*300,y:160},
 data:{assetId:'absent-'+kind,assetUrl:'hoodmagic-project://missing/absent-'+kind,previewUrl:'https://unavailable.invalid/old-thumbnail',name:'Preserved '+kind,status:'Unknown',namespace:'hoodmagic',width:160,height:120}
})),edges:[],archivedEdges:[{id:'retained-edge',sourceNodeId:'missing-image',sourceHandle:'image',targetNodeId:'absent-consumer',targetHandle:'referenceImages',order:0}]};
let live,replace,flow,setLanguage,setDisabled,located,picked;
const nodeTypes={image_asset:ImageAssetWorkflowNode,video_asset:VideoAssetWorkflowNode,audio_asset:AudioAssetWorkflowNode};
function Graph(){
 const [workflow,setWorkflow]=useState(initial),[language,languageSetter]=useState('zh'),[disabled,disabledSetter]=useState(false);
 live=workflow;replace=setWorkflow;setLanguage=languageSetter;setDisabled=disabledSetter;
 const actions={language,workflow,mutationsDisabled:disabled,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{throw Error('Missing original ran')},getRunDisabledReason:()=>undefined,onOpenAssetPicker:(id,media)=>{picked={id,media}},onUploadAssetFiles:()=>{},onBindAsset:()=>{}};
 return h(WorkflowNodeActionsProvider,{value:actions},h('section',{className:'canvas-stage',style:{position:'absolute',inset:0}},
 h('div',{style:{position:'absolute',left:20,top:12,zIndex:20}},h(CanvasArchiveNotice,{workflow,language,onLocate:id=>{located=id}})),
 h(ReactFlow,{nodeTypes,nodes:workflow.nodes,edges:workflow.edges,onInit:api=>flow=api,defaultViewport:{x:0,y:0,zoom:1},panOnDrag:false})));
}
createRoot(host).render(h(Graph));
const card=id=>host.querySelector('.react-flow__node[data-id="'+id+'"]');
runRendererAudit(async()=>{
 await wait(()=>flow&&host.querySelectorAll('[data-original-missing=true]').length===3,'missing original placeholders');
 check(!host.querySelector('img,video,audio'),'No browser request for explicit missing originals or expired thumbnails');
 const before=JSON.stringify(live);
 const records=[];
 for(const theme of ['dark','light'])for(const language of ['zh','en']){
  document.documentElement.dataset.theme=theme;setLanguage(language);
  await auditBridge().viewport({width:1180,height:820,zoom:1.25});await flow.setViewport({x:0,y:0,zoom:0.8});await paint();
  for(const kind of kinds){
   const node=card('missing-'+kind),button=node.querySelector('.workflow-missing-asset button');
   check(node.textContent.includes(language==='zh'?'原件缺失':'Original missing'),'Bilingual missing explanation');
   check(button.textContent.includes(language==='zh'?'重新绑定原件':'Rebind original'),'Bilingual rebind button');
   assertWithinViewport(button,'Rebind '+kind);
   button.focus();await auditBridge().input({type:'keyDown',keyCode:'Enter'});await auditBridge().input({type:'keyUp',keyCode:'Enter'});await paint();
   check(picked?.id==='missing-'+kind&&picked.media===kind[0].toUpperCase()+kind.slice(1),'Keyboard rebind preserves exact node and media type');
   check(JSON.stringify(live)===before,'Opening picker preserves all domain metadata and connections');
  }
  const details=host.querySelector('details');details.open=true;await paint();
  check(details.textContent.includes(language==='zh'?'3 个素材原件缺失':'3 missing original'),'Missing original count is visible');
  const locate=Array.from(details.querySelectorAll('button')).find(button=>button.parentElement.textContent.includes('Preserved audio'));
  locate.click();check(located==='missing-audio','Missing notice locates exact original node');
  details.open=false;await paint();await auditBridge().capture('missing-original-'+theme+'-'+language+'-125');records.push({theme,language,zoom:1.25});
 }
 picked=undefined;setDisabled(true);await paint();
 const locked=card('missing-image').querySelector('.workflow-missing-asset button');check(locked.disabled,'Rebind locked during mutation freeze');locked.click();check(!picked,'Disabled button cannot reopen picker');
 setDisabled(false);await paint();
 const bound=bindAssetToNode(live,'missing-image',{id:'replacement',name:'Replacement image',assetType:'Image',status:'Active',assetUrl:'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',width:1,height:1});
 check(JSON.stringify(bound.archivedEdges)===JSON.stringify(initial.archivedEdges),'Rebinding retains disconnected reference records');
 check(JSON.stringify(bound.nodes[0].position)===JSON.stringify(initial.nodes[0].position),'Rebinding retains node position');
 replace(bound);await paint();
 await wait(()=>card('missing-image').querySelector('img')?.naturalWidth===1,'Rebound actual image decode');
 check(!card('missing-image').querySelector('[data-original-missing=true]'),'Rebound original replaces missing placeholder');
 replace({...bound,nodes:bound.nodes.map(node=>node.id==='missing-image'?{...node,data:{...node.data,status:'Unknown'}}:node)});await paint();
 check(card('missing-image').querySelector('img')?.naturalWidth===1,'Transient Unknown does not hide readable rebound material');
 check(!card('missing-image').textContent.includes('Original missing'),'Directory refresh cannot turn Unknown into permanent missing');
 return {records,reboundImageDecoded:true,preservedMetadata:true,pickerIdentity:true};
});
`

describe('missing original recovery in the actual Electron renderer', () => {
  it('keeps nodes and references, opens the exact rebind picker and decodes a rebound original', async () => {
    const { result } = await runElectronRendererAudit<{
      records: unknown[]
      reboundImageDecoded: boolean
      preservedMetadata: boolean
      pickerIdentity: boolean
    }>({ label: 'canvas-missing-original', module, width: 1180, height: 820, graphics: 'warp', timeoutMs: 80000 })
    expect(result.records).toHaveLength(4)
    expect(result).toMatchObject({ reboundImageDecoded: true, preservedMetadata: true, pickerIdentity: true })
  }, 90000)
})
