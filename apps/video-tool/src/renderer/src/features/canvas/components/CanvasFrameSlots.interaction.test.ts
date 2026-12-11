import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {frameFixture} from '@hoodmagic/video-core/src/test-support/frameInputsFixture';
import {workflowExecutionInputEdges} from '@hoodmagic/video-core';
import {CanvasComposerReferences} from '/src/renderer/src/features/canvas/components/CanvasComposerReferences.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {setCanvasFrameInputs} from '/src/renderer/src/features/canvas/application/canvasSemanticOperations.ts';
import {createHistory,commitHistory,undoHistory,redoHistory} from '/src/renderer/src/workflow/history.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,assertWithinViewport as within,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const initial=frameFixture();initial.nodes.find(n=>n.type==='video_generation').data.frameInputs={version:1,slots:[]};
const artifacts=(id)=>[
 {id:id+'-V1-first',runId:id+'-V1',nodeId:id,outputIndex:0,mediaKind:'image',availability:'available',locator:{kind:'controlled_local',url:'hoodmagic-image://artifact/ui-image-0'}},
 {id:id+'-V1-image-2',runId:id+'-V1',nodeId:id,outputIndex:1,mediaKind:'image',availability:'available',locator:{kind:'controlled_local',url:'hoodmagic-image://artifact/ui-image-1'}},
 {id:id+'-V2-image',runId:id+'-V2',nodeId:id,outputIndex:0,mediaKind:'image',availability:'available',locator:{kind:'controlled_local',url:'hoodmagic-image://artifact/ui-image-2'}},
];
const views=new Map(['A','B'].map(id=>[id,{runtimeV2Enabled:true,runs:[1,2,3].map(v=>({id:id+'-V'+v,status:'succeeded',submissionSequence:v})),artifacts:artifacts(id),selection:{runId:id+'-V3',artifactId:id+'-V3-image'}}]));
let api,mutations=0,submissions=0,pick;
function App(){
 const history=useRef(createHistory(initial));const [workflow,setWorkflow]=useState(initial),[language,setLanguage]=useState('en');
 const apply=next=>{history.current=next;setWorkflow(next.present)};
 const update=(id,patch)=>{const edit=setCanvasFrameInputs(history.current.present,id,patch.frameInputs);check(edit.operations.length===1&&edit.operations[0].type==='replace_nodes','Frame edit must be one semantic operation');mutations++;apply(commitHistory(history.current,edit.workflow,edit.operations))};
 const node=workflow.nodes.find(n=>n.type==='video_generation');
 let eligible=true;try{workflowExecutionInputEdges(workflow,node.id)}catch{eligible=false}
 api={selectPicked:(id,artifactId,runId)=>update(node.id,{frameInputs:{version:1,slots:[...(history.current.present.nodes.find(n=>n.id===node.id).data.frameInputs?.slots??[]).filter(s=>s.role!==pick.role),{role:pick.role,edgeId:'edge-'+id,sourceNodeId:id,source:{kind:'generation_artifact',artifactId,runId}}]}}),get workflow(){return history.current.present},get history(){return history.current},setLanguage,undo:()=>apply(undoHistory(history.current)),redo:()=>apply(redoHistory(history.current)),
  setMode:mode=>{const next={...history.current.present,nodes:history.current.present.nodes.map(n=>n.id===node.id?{...n,data:{...n.data,generationMode:mode}}:n)};apply(commitHistory(history.current,next))},
  disconnect:()=>apply(commitHistory(history.current,{...history.current.present,edges:history.current.present.edges.filter(e=>e.sourceNodeId!=='A').map((e,order)=>({...e,order}))})),
  newer:()=>{views.get('A').runs.push({id:'A-V4',status:'succeeded',submissionSequence:4});views.get('A').artifacts.push({...artifacts('A')[0],id:'A-V4-image',runId:'A-V4'});setWorkflow({...history.current.present})}};
 const noop=()=>{};
 const value={workflow,language,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),imageGenerationViews:views,
 onOpenContextPicker:(id,handle,type,anchor,role)=>{pick={id,handle,type,anchor,role};check(handle==='referenceImages'&&type==='Image','wrong canvas picking media')},getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:noop,onPromptMentionSelect:()=>false,onRunNode:noop,getRunDisabledReason:()=>undefined,onUpdateVideo:update};
 return h(WorkflowNodeActionsProvider,{value},h('main',{style:{width:'min(600px,calc(100vw - 48px))',margin:'24px auto',padding:'16px',background:'var(--surface-1)',color:'var(--text-primary)',borderRadius:'12px'}},
  h('h1',{style:{fontSize:'18px',marginTop:0}},language==='zh'?'画板视频 · 固定帧':'Canvas video · Fixed frames'),
  h(CanvasComposerReferences,{node,assets:[]}),
  h('button',{id:'generate',disabled:!eligible,onClick:()=>submissions++},language==='zh'?'生成':'Generate')));
}
const root=document.createElement('div');document.body.append(root);createRoot(root).render(h(App));
const button=(label)=>[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label||b.textContent.trim()===label);
const pointer=async el=>{check(el&&!el.disabled,'Pointer target unavailable');const r=el.getBoundingClientRect(),p={x:r.x+r.width/2,y:r.y+r.height/2};check(el.contains(document.elementFromPoint(p.x,p.y)),'Pointer hit obscured');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,...p,button:'left'});await paint()};
const key=async code=>{await auditBridge().input({type:'keyDown',keyCode:code});await auditBridge().input({type:'keyUp',keyCode:code});await paint()};
const slot=role=>document.querySelector('[data-frame-role='+role+']');
const selection=()=>api.workflow.nodes.find(n=>n.id==='video').data.frameInputs.slots;
runRendererAudit(async()=>{
 await wait(()=>button('First frame: Add'),'frame slots');check(button('Generate').disabled,'New candidates must not auto-select');
 const emptyBox=slot('first_frame').getBoundingClientRect();
 check(Math.abs(emptyBox.width-64)<1&&Math.abs(emptyBox.height-72)<1,'Empty frame slot must be 64 by 72 CSS px');
 const previewBox=slot('first_frame').querySelector('.canvas-frame-slot__preview').getBoundingClientRect(),labelBox=slot('first_frame').querySelector('.canvas-frame-slot__label').getBoundingClientRect();
 check(previewBox.width===64&&previewBox.height===50&&labelBox.height===18&&Math.abs(labelBox.top-previewBox.bottom-4)<1,'Canvas preview, role and gap must be 64x50, 18 and 4 CSS px');
 const swapBox=button('Swap frames').getBoundingClientRect(),lastBox=slot('last_frame').getBoundingClientRect();
 check(swapBox.width===32&&swapBox.height===32&&swapBox.left>=emptyBox.right&&swapBox.right<=lastBox.left,'Swap must be a 32px inline icon between slots');
 await pointer(button('First frame: Add'));check(pick.role==='first_frame'&&pick.id==='video'&&!document.querySelector('[role=dialog]'),'frame add must enter captured canvas picking');
 // Simulate the acknowledged graph operation after a direct canvas node click.
 api.selectPicked('A','A-V1-image-2','A-V1');await paint();
 check(selection().length===1&&selection()[0].source.artifactId==='A-V1-image-2','V1 second artifact must pin exact ID');
 const filledBox=slot('first_frame').getBoundingClientRect();check(filledBox.width===emptyBox.width&&filledBox.height===emptyBox.height,'Selecting an image must not resize the slot');
 check(button('Generate').disabled,'First frame must not auto-populate last frame');
 await pointer(button('Last frame: Add'));check(pick.role==='last_frame','tail intent lost');api.selectPicked('B','B-V2-image','B-V2');await paint();
 check(!button('Generate').disabled,'Complete slots should be eligible');
 check(selection().find(s=>s.role==='last_frame').source.artifactId==='B-V2-image','B/V2 must pin exact ID');
 const pinned=JSON.stringify(selection());api.newer();await paint();check(JSON.stringify(selection())===pinned,'New A version retargeted fixed slot');
 await pointer(button('Swap frames'));check(selection().find(s=>s.role==='first_frame').sourceNodeId==='B','Swap failed');
 check(mutations===3&&api.history.past.length===3,'Swap must be one history edit');
 api.undo();await paint();check(JSON.stringify(selection())===pinned,'Undo must restore both exact identities');
 api.redo();await paint();check(selection().find(s=>s.role==='first_frame').sourceNodeId==='B','Redo swap failed');
 api.undo();await paint();
 const opener=button('First frame: Replace');await pointer(opener);check(pick.anchor===opener&&!document.querySelector('[role=dialog]'),'replacement must keep anchor for canvas focus restoration');
 api.disconnect();await paint();check(button('Generate').disabled&&slot('first_frame').parentElement.querySelector('output')?.textContent.includes('disconnected'),'Disconnect must preserve invalid record and block generation');
 api.undo();await paint();check(JSON.stringify(selection())===pinned&&!button('Generate').disabled,'Undo disconnect must recover pins');
 api.setMode('first_frame');await paint();check(document.querySelectorAll('[data-frame-role]').length===1&&!button('Generate').disabled,'Single frame mode should use only first slot');
 await pointer(button('First frame: Replace'));check(pick.role==='first_frame'&&!document.querySelector('[role=dialog]'),'single-frame must request its explicit canvas slot');
 api.setMode('last_frame');await paint();check(slot('last_frame')&&!slot('first_frame'),'Last-only mode must show one slot');
 api.setMode('reference');await paint();check(!document.querySelector('.canvas-frame-slots')&&JSON.stringify(selection())===pinned,'Reference mode must preserve inactive frame draft');
 api.setMode('first_last_frame');await paint();
 const evidence=[];
 for(const [theme,language,width,height,zoom] of [['dark','en',1264,781,1],['light','zh',1440,900,1],['dark','zh',1264,781,1.25],['light','en',1264,781,1.5]]){
  document.documentElement.dataset.theme=theme;api.setLanguage(language);await auditBridge().viewport({width,height,zoom});await paint();
  within(document.querySelector('.canvas-frame-slots'),'Frame slots');
  for(const el of document.querySelectorAll('.canvas-frame-slot button')){const s=getComputedStyle(el);check(s.outlineWidth==='0px'&&s.borderTopWidth==='0px','Frame controls must be borderless')}
  await wait(()=>[...document.querySelectorAll('.canvas-frame-slot img')].every(img=>img.complete&&img.naturalWidth>0),'real fixture thumbnails');
  const rect=document.querySelector('.canvas-frame-slots').getBoundingClientRect();
  evidence.push({theme,language,zoom,viewport:[innerWidth,innerHeight],rail:{x:rect.x,y:rect.y,width:rect.width,height:rect.height},screenshot:await auditBridge().capture(theme+'-'+language+'-'+Math.round(zoom*100))});
 }
 await auditBridge().viewport({width:1264,height:781,zoom:1});api.setLanguage('en');await paint();
 await pointer(button('Last frame: Replace'));check(pick.role==='last_frame'&&!document.querySelector('[role=dialog]'),'replacement must request canvas picking');await auditBridge().capture('canvas-slot-picking-intent');
 await pointer(slot('last_frame').querySelectorAll('button')[1]);check(button('Generate').disabled&&selection().length===1,'Remove must be explicit and undoable');
 api.undo();await paint();check(JSON.stringify(selection())===pinned,'Undo remove lost original');
 check(submissions===0,'Picker browsing must never submit generation');
 return {nativePointer:true,exactArtifact:true,capturedSlotIntent:true,atomicSwap:true,undoRedo:true,disconnectRecovery:true,singleModes:true,inactiveDraft:true,capturedFocusAnchor:true,geometry:{empty:{width:emptyBox.width,height:emptyBox.height},filled:{width:filledBox.width,height:filledBox.height},preview:{width:previewBox.width,height:previewBox.height},roleHeight:labelBox.height,gap:labelBox.top-previewBox.bottom},mutations,screenshots:evidence,submissions};
});
`

it('uses production frame controls in isolated Electron with native pointer, fixed versions, history and bilingual/theme geometry', async () => {
  const audit = await runElectronRendererAudit<{
    nativePointer: boolean
    exactArtifact: boolean
    atomicSwap: boolean
    submissions: number
    screenshots: readonly unknown[]
  }>({
    label: 'canvas-fixed-frame-picker',
    module,
    width: 1264,
    height: 781,
    evidenceDirectory: 'ui-interaction-2026-10-06/frame',
    timeoutMs: 90_000,
  })
  expect(audit.result).toMatchObject({ nativePointer: true, exactArtifact: true, atomicSwap: true, submissions: 0 })
  expect(audit.result.screenshots).toHaveLength(4)
}, 100_000)
