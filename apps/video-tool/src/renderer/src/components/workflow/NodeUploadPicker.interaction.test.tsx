import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rename } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const projectRoot = fileURLToPath(new URL('../../../../../../../', import.meta.url))
const sourceRoot = join(projectRoot, 'output', 'renderer-audits')
const evidenceRoot = join(projectRoot, 'output', 'node-upload-refinement-2026-10-19')

async function collectEvidence(ownedLabel: string) {
  await mkdir(evidenceRoot, { recursive: true })
  for (const name of await readdir(sourceRoot)) {
    if (!name.startsWith(`${ownedLabel}-`)) continue
    const source = resolve(sourceRoot, name)
    const destination = resolve(evidenceRoot, name)
    if (relative(sourceRoot, source).startsWith('..') || relative(evidenceRoot, destination).startsWith('..'))
      throw new Error('Upload picker evidence escaped its owned directory')
    await rename(source, destination)
    console.info(`[upload picker evidence] ${destination}`)
  }
}

async function audit(label: string, operation: string) {
  const ownedLabel = `upload-picker-${label}-${randomUUID().slice(0, 8)}`
  try {
    return await runElectronRendererAudit({
      label: ownedLabel,
      module: fixture + operation,
      graphics: 'warp',
      width: 1264,
      height: 781,
      timeoutMs: 70000,
    })
  } finally {
    await collectEvidence(ownedLabel)
  }
}

// Top upload/library uses the production in-place binding hook. The catalogue
// and Main reply below are fixtures; production Main is audited separately.
const fixture = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {createHistory} from '/src/renderer/src/workflow/history.ts';
import {useCanvasAssetBindingActions} from '/src/renderer/src/features/canvas/hooks/useCanvasAssetBindingActions.ts';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {NodeUploadControl} from '/src/renderer/src/components/workflow/WorkflowNodeMediaControls.tsx';
import {PopoverBoundaryProvider} from '/src/renderer/src/components/PopoverBoundaryContext.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit,auditButton} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
const image={id:'image',type:'image_generation',position:{x:350,y:100},data:{label:'Image',prompt:'Fixture',modelConfigId:'image-model',providerProfileId:'provider',size:'1024x1024'}};
const base={...createPrimaryWorkflow('upload-picker'),id:'workflow-a',projectId:'project-a',nodes:[image],edges:[]};
const candidate={id:'asset-a',name:'Candidate',assetType:'Image',status:'Active',libraryKind:'local',assetUrl:'hoodmagic-media://asset/a',originalAvailability:'available'};
let actions,history,targetRef,settle,open=false,current=base;
const records={commands:[],errors:[],focus:[],toasts:[]};
const api={bindAndAdoptCanvasAsset:command=>{records.commands.push(command);return new Promise(resolve=>settle=resolve)}};
function Harness(){
 const stage=useRef(null),historyRef=useRef(createHistory(current)),target=useRef(),assets=useRef([candidate]),language=useRef('en');
 const [,refresh]=useState(0);historyRef.current={...historyRef.current,present:current};history=historyRef;targetRef=target;
 actions=useCanvasAssetBindingActions({api,assetBindingTargetRef:target,assetsRef:assets,historyRef,languageRef:language,
  onError:v=>records.errors.push(v),onToast:v=>records.toasts.push(v),selectCanvasNodes:()=>{},scheduleCanvasNodeFocus:id=>records.focus.push(id),
  setAssetBindingTarget:v=>{target.current=typeof v==='function'?v(target.current):v;refresh(n=>n+1)},
  setAssetDrawerVisibility:v=>{open=v;refresh(n=>n+1)},setAssetFilter:()=>{},setAssetSearch:()=>{},labels:{assetBound:'Bound',assetDetached:'Detached',assetTypeMismatch:'Wrong type'}});
 const value={language:'en',workflow:current,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),videoModelOptions:[],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined,onOpenAssetPicker:actions.openAssetPickerForNode};
 return h('main',{className:'canvas-workbench'},h('section',{ref:stage,className:'canvas-stage',style:{position:'fixed',inset:70}},
  h(PopoverBoundaryProvider,{boundaryRef:stage},h(WorkflowNodeActionsProvider,{value},h('div',{className:'canvas-node-top-tools',style:{position:'absolute',left:300,top:80}},h(NodeUploadControl,{nodeId:'image',mediaType:'Image'})))),
  open?h('div',{role:'dialog','data-picker':true},h('button',{onClick:()=>actions.bindAsset('image',candidate.id)},'Candidate'),h('button',{onClick:actions.cancelAssetPicker},'Cancel')):null));
}
async function render(workflow=base){current=workflow;flushSync(()=>root.render(h(Harness)));await paint()}
async function openPicker(){await clickAudit(host.querySelector('.node-upload-trigger'));await wait(()=>document.querySelector('.node-upload-menu'),'upload');check(!document.querySelector('[aria-label="Input role"]'),'Old role picker survived');await clickAudit(auditButton('Library',document.querySelector('.node-upload-menu')));await wait(()=>open,'library');}
`;

describe('top upload library in-place handoff',()=>{
 it('captures the same node and revision without creating a source node or reference edge',async()=>{
  const {result}=await audit('in-place',`
runRendererAudit(async()=>{await render();await openPicker();await clickAudit(auditButton('Candidate'));await paint();check(records.commands.length===1,'one binding command required');const command=records.commands[0];check(command.nodeId==='image'&&command.assetId==='asset-a'&&command.workflowId===base.id&&command.expectedWorkflowRevision===base.revision,'captured identity/revision lost');check(command.commandId.startsWith('canvas-material:'),'conversion history identity missing');check(history.current.present.nodes.length===1&&history.current.present.edges.length===0,'renderer created intermediate nodes or edges');await render({...base,revision:base.revision+1,appliedCanvasCommands:[{commandId:command.commandId}],nodes:[{id:'image',type:'image_asset',position:image.position,data:{assetId:'asset-a',name:'Image',assetUrl:candidate.assetUrl,status:'Active',namespace:'public'}}]});settle({ok:true,workflowId:base.id,workflowRevision:base.revision+1,nodeId:'image',assetId:'asset-a'});await paint();check(!open&&records.toasts.length===1,'success did not close library');await auditBridge().capture('in-place-library');return {commands:records.commands};});`);
  expect(result).toHaveProperty('commands');
 },100000)
 it('cancels without changes and discards late replies after the project changes',async()=>{
  const {result}=await audit('ownership',`
runRendererAudit(async()=>{await render();await openPicker();await clickAudit(auditButton('Cancel'));await paint();check(!open&&records.commands.length===0,'cancel changed graph');await openPicker();await clickAudit(auditButton('Candidate'));await paint();await render({...base,id:'workflow-b',projectId:'project-b'});settle({ok:true,workflowId:base.id,workflowRevision:base.revision+1,nodeId:'image',assetId:'asset-a'});await paint();check(records.toasts.length===0&&history.current.present.id==='workflow-b','late reply changed new target');await auditBridge().capture('late-reply');return {commands:records.commands.length,toasts:records.toasts.length};});`);
  expect(result).toHaveProperty('toasts',0);
 },100000)
 it('retains the target and reports Main binding failure without an empty node',async()=>{
  const {result}=await audit('failure',`
runRendererAudit(async()=>{await render();await openPicker();await clickAudit(auditButton('Candidate'));await paint();settle({ok:false,code:'asset_content_unreadable'});await paint();check(records.errors.length===1&&open,'failure must preserve retry context');check(history.current.present.nodes.length===1&&history.current.present.edges.length===0,'failed bind polluted graph');return {errors:records.errors};});`);
  expect(result).toHaveProperty('errors');
 },100000)
})
