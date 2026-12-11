import { cp, mkdir } from 'node:fs/promises'
import { basename, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { JsonObject } from '@hoodmagic/generation-core'
import { beforeAll, describe, expect, it } from 'vitest'
import { ChatResultRecipeMapper } from '../../../../../main/workbench/canvasTransfer/ChatResultRecipeMapper'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const complete: JsonObject = {
  modelConfigId: 'parameter-fixture',
  generationMode: 'text_only',
  ratio: '9:16',
  resolution: '720p',
  duration: 5,
  generateAudio: false,
  enableWebSearch: false,
  watermark: false,
  returnLastFrame: false,
}
const fixture = (omit: readonly string[] = [], patch: JsonObject = {}) =>
  ChatResultRecipeMapper.videoSnapshots(
    { prompt: 'Parameter regression fixture' },
    { ...Object.fromEntries(Object.entries(complete).filter(([key]) => !omit.includes(key))), ...patch },
  ).node
const fixtures = {
  complete: fixture(),
  generateAudioOnly: fixture(['generateAudio']),
  other: fixture(['generateAudio', 'watermark']),
  ratio: fixture(['ratio']),
  resolution: fixture(['resolution']),
  duration: fixture(['duration']),
  all: fixture(['ratio', 'resolution', 'duration']),
  automatic: fixture([], { ratio: 'adaptive', duration: -1 }),
  edit: fixture([], { generationMode: 'edit', ratio: 'adaptive', duration: -1 }),
  editMissing: fixture(['ratio', 'duration'], { generationMode: 'edit' }),
  editConflicting: fixture([], { generationMode: 'edit', ratio: '9:16', duration: 5 }),
  extend: fixture([], { generationMode: 'extend', ratio: 'adaptive', duration: 5 }),
  extendMissing: fixture(['duration'], { generationMode: 'extend', ratio: 'adaptive' }),
  extendInvalid: fixture([], { generationMode: 'extend', ratio: 'adaptive', duration: 20 }),
}

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createPrimaryWorkflow,compileCanvasGraphGenerationInput} from '@hoodmagic/video-core';
import {VideoParameterDurationPicker} from '/src/renderer/src/components/generation/VideoParameterPicker.tsx';
import {CanvasVideoOperationComposer} from '/src/renderer/src/features/canvas/components/CanvasVideoOperationComposer.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {useCanvasNodeUpdateActions} from '/src/renderer/src/features/canvas/hooks/useCanvasNodeUpdateActions.ts';
import {createHistory} from '/src/renderer/src/workflow/history.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as setValue,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const fixtures=${JSON.stringify(fixtures)};
const clone=value=>JSON.parse(JSON.stringify(value));
const model={id:'parameter-fixture',model:'fixture-video',label:'Video model',supportedResolutions:['720p','1080p'],supportedRatios:['adaptive','16:9','9:16'],durationMin:4,durationMax:12,allowSmartDuration:true,supportsAudio:true,supportsWebSearch:true,supportsLastFrame:true,supportsOmniReference:true,supportsFirstFrame:true,supportsFirstLastFrame:true,operations:{edit:'ready',extend:'ready'},annotationEditing:true,outputFormats:['mp4','mov'],inputRules:{editDurationFollowsSource:true,operationRatioFollowsSource:{edit:true,extend:true},imageMax:3,videoMax:2,audioMax:1}};
const host=document.createElement('main');host.style.cssText='padding:120px 32px;max-width:760px';document.body.append(host);
window.videoTool={listAssets:async()=>({items:[]})};
const workflow=createPrimaryWorkflow('parameter-audit');
const historyRef={current:createHistory({...workflow,nodes:[clone(fixtures.complete)],edges:[]})};
const report={checks:{},summaries:{},patches:[],requests:[],layouts:[]};
const root=createRoot(host);let revise=()=>{};let language='zh';let scenario='complete';let zoom=1;
const Harness=()=>{
 const [,tick]=useState(0);revise=()=>tick(n=>n+1);
 const updates=useCanvasNodeUpdateActions({historyRef,persistenceRef:{current:{status:'idle'}},imageModelOptions:[],videoModelOptions:[model],commitDocument:next=>{historyRef.current=createHistory(next);revise();return true}});
 const current=historyRef.current.present;const node=current.nodes[0];
 const actions={language,workflow:current,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),videoModelOptions:[model],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,getRunDisabledReason:()=>undefined,onRunNode:()=>report.requests.push(node.data),onUpdateVideo:(id,patch)=>{report.patches.push({scenario,patch:clone(patch)});updates.updateVideo(id,patch)}};
 return h(WorkflowNodeActionsProvider,{value:actions},h(CanvasVideoOperationComposer,{key:scenario,node,disabled:false,onError:message=>{throw Error(message)}}));
};
const node=()=>historyRef.current.present.nodes[0];
const summary=()=>host.querySelector('.video-parameter-picker>button:not(.video-duration-trigger)');
const label=()=>summary().textContent.trim().replace(/\\s+/g,' ');
const panel=()=>document.querySelector('.video-parameter-popover');
const realClick=async el=>{check(el,'Missing parameter control');el.scrollIntoView({block:'nearest'});await paint();const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(el.contains(document.elementFromPoint(x,y)),'Occluded parameter control '+el.textContent);for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*zoom,y:y*zoom,...(type==='mouseMove'?{}:{button:'left'})});await paint();};
const escape=async()=>{await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();};
const load=async name=>{scenario=name;historyRef.current=createHistory({...workflow,nodes:[clone(fixtures[name])],edges:[]});flushSync(()=>root.render(h(Harness)));flushSync(()=>revise());await paint();};
const compile=()=>compileCanvasGraphGenerationInput({workflow:historyRef.current.present,targetNodeId:node().id,artifacts:{},selections:{},candidates:{},catalog:()=>({providerId:'local-fixture',modelId:model.model,modelConfigId:model.id,outputMediaKind:'video',acceptedInputMediaKinds:['image','video','audio']})});
const choose=async text=>{await realClick([...panel().querySelectorAll('button')].find(b=>b.textContent.trim()===text));};
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(Harness)));await wait(()=>summary(),'parameter summary');await paint();
 for(const name of ['complete','generateAudioOnly','other','ratio','resolution','duration','all','automatic']){
  await load(name);report.summaries[name]=label();
  const unchanged=JSON.stringify(historyRef.current),before=report.patches.length;
  await realClick(summary());await wait(()=>panel(),'parameter panel');
  report.checks[name+'OpenUnchanged']=JSON.stringify(historyRef.current)===unchanged&&report.patches.length===before&&report.requests.length===0;
  if(name==='all'){
   const missingCompile=compile();report.checks.allMissingStillBlock=!missingCompile.ok&&['ratio','resolution','duration'].every(field=>missingCompile.diagnostics.some(d=>d.code==='missing_input'&&d.portId===field));
   report.checks.missingEnumsUnselected=panel().querySelectorAll('[aria-pressed=true]').length===0;
   report.checks.missingDurationBlank=panel().querySelector('input[type=number]')?.value==='';
   report.checks.missingDurationSlider=panel().querySelectorAll('input[type=range]').length===1;
   report.checks.missingDurationNotAutomatic=!panel().querySelector('.video-duration-controls__auto input')?.checked;
   await auditBridge().capture('parameters-all-missing-before-explicit-choice');
  }
  if(name==='complete'||name==='other'){
   report.checks[name+'SelectionsMatch']=!![...panel().querySelectorAll('[aria-pressed=true]')].find(b=>b.textContent.trim()==='9:16')&&!![...panel().querySelectorAll('[aria-pressed=true]')].find(b=>b.textContent.trim()==='720P')&&panel().querySelector('input[type=number]')?.value==='5';
  }
  await escape();report.checks[name+'CloseUnchanged']=!panel()&&JSON.stringify(historyRef.current)===unchanged&&report.patches.length===before;
 }
 await load('all');await realClick(summary());
 const otherMissing=node().data.transferRecipe.missingFields;
 await choose('9:16');
 report.checks.onlyRatioCompleted=JSON.stringify(node().data.transferRecipe.missingFields)===JSON.stringify(otherMissing.filter(k=>k!=='ratio'))&&label()==='9:16 · 分辨率待选 · 时长待选';
 report.checks.ratioPatchOnly=JSON.stringify(report.patches.at(-1).patch)==='{"ratio":"9:16"}';
 await choose('720P');
 report.checks.onlyResolutionCompleted=JSON.stringify(node().data.transferRecipe.missingFields)==='["duration"]'&&label()==='9:16 · 720P · 时长待选';
 report.checks.missingDurationRemainsBlank=panel().querySelector('input[type=number]')?.value==='';
 const invalidBefore=JSON.stringify(node().data);await setValue(panel().querySelector('input[type=number]'),'3');report.checks.invalidDurationDoesNotComplete=JSON.stringify(node().data)===invalidBefore&&panel().querySelector('input[type=number]').getAttribute('aria-invalid')==='true';
 const auto=panel().querySelector('.video-duration-controls__auto input');if(auto?.checked)await realClick(auto);
 await setValue(panel().querySelector('input[type=number]'),'5');
 report.checks.explicitDurationCompleted=node().data.duration===5&&node().data.transferRecipe.missingFields.length===0&&label()==='9:16 · 720P · 5秒';
 report.checks.durationPatchOnly=JSON.stringify(report.patches.at(-1).patch)==='{"duration":5}';
 const submitted=compile();report.checks.submissionMatches=submitted.ok&&submitted.snapshot.configuration.ratio==='9:16'&&submitted.snapshot.configuration.resolution==='720p'&&submitted.snapshot.configuration.duration===5;
 await escape();
 await load('other');const blocked=compile();report.checks.otherFieldsStillBlock=!blocked.ok&&blocked.diagnostics.some(d=>d.code==='missing_input'&&d.portId==='generateAudio')&&blocked.diagnostics.some(d=>d.code==='missing_input'&&d.portId==='watermark');
 await realClick(summary());await choose('16:9');report.checks.parameterEditDoesNotAcknowledgeOtherFields=JSON.stringify(node().data.transferRecipe.missingFields)==='["generateAudio","watermark"]';await escape();
 await load('duration');const toggleBefore=JSON.stringify(historyRef.current),togglePatches=report.patches.length;await realClick(summary());await realClick(summary());report.checks.triggerToggleDoesNotComplete=!panel()&&JSON.stringify(historyRef.current)===toggleBefore&&report.patches.length===togglePatches;await realClick(summary());await realClick(panel().querySelector('.video-duration-controls__auto input'));report.checks.explicitAutomaticDurationCompletes=node().data.duration===-1&&node().data.transferRecipe.missingFields.length===0&&label()==='9:16 · 720P · 自动';await escape();
 await load('edit');report.summaries.edit=label();await realClick(summary());report.checks.editSourceRulesPreserved=panel().textContent.includes('跟随原视频')&&panel().querySelectorAll('input[type=range]').length===0;await escape();
 await load('editMissing');const editBefore=JSON.stringify(historyRef.current);await realClick(summary());report.checks.editMissingOpenUnchanged=JSON.stringify(historyRef.current)===editBefore&&label()==='比例待选 · 720P';await choose('选择跟随原素材');report.checks.onlyEditRatioCompleted=JSON.stringify(node().data.transferRecipe.missingFields)==='["duration"]'&&node().data.ratio==='adaptive';await choose('选择跟随原视频时长');report.checks.onlyEditDurationCompleted=node().data.duration===-1&&node().data.transferRecipe.missingFields.length===0&&node().data.transferRecipe.inputs.length===1;await escape();
 await load('editConflicting');const conflictBefore=JSON.stringify(historyRef.current);report.checks.noFalseSourceFollowingSummary=label()==='比例待选 · 720P';await realClick(summary());report.checks.savedConflictExplained=panel().textContent.includes('当前值 9:16')&&panel().textContent.includes('当前值 5');await escape();report.checks.savedConflictNotNormalized=JSON.stringify(historyRef.current)===conflictBefore;
 await load('extend');report.summaries.extend=label();await realClick(summary());report.checks.extendHasNoDuplicateDuration=panel().querySelectorAll('input[type=range],input[type=number]').length===0;await escape();
 await realClick(host.querySelector('.video-duration-trigger'));await setValue(panel().querySelector('input[type=number]'),'8');report.checks.extendIndependentDuration=node().data.duration===8&&label()==='自动 · 720P'&&document.querySelectorAll('input[type=range]').length===1;await escape();
 await load('extendMissing');report.checks.extendMissingDurationPending=host.querySelector('.video-duration-trigger').textContent.includes('时长待选');const before=JSON.stringify(historyRef.current);await realClick(host.querySelector('.video-duration-trigger'));report.checks.extendMissingOpenUnchanged=JSON.stringify(historyRef.current)===before;report.checks.extendMissingDurationBlank=panel().querySelector('input[type=number]')?.value==='';await setValue(panel().querySelector('input[type=number]'),'7');report.checks.extendExplicitDurationCompletes=node().data.duration===7&&node().data.transferRecipe.missingFields.length===0&&!!panel()&&host.querySelector('.video-duration-trigger').textContent.includes('7秒');await escape();
 await load('extendInvalid');await realClick(host.querySelector('.video-duration-trigger'));report.checks.savedInvalidVisible=panel().querySelector('input[type=number]').value==='20'&&panel().querySelector('input[type=number]').getAttribute('aria-invalid')==='true'&&node().data.duration===20;await escape();
 await load('extendMissing');await realClick(host.querySelector('.video-duration-trigger'));const slider=panel().querySelector('input[type=range]');check(slider,'Missing extension slider');const br=slider.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:br.x+br.width*.6,y:br.y+br.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();report.checks.sliderPointerWrites=node().data.duration>=4&&node().data.duration<=12&&panel().querySelector('input[type=number]').value===String(node().data.duration);const pointerValue=node().data.duration;slider.focus();await auditBridge().input({type:'keyDown',keyCode:'Right'});await auditBridge().input({type:'keyUp',keyCode:'Right'});await paint();report.checks.sliderKeyboardWrites=node().data.duration===pointerValue+1;await auditBridge().capture('extension-duration-slider-explicit-choice');await escape();
 language='en';await load('ratio');report.summaries.english=label();
 language='zh';await load('complete');
 for(const layout of [{width:1264,height:781,zoom:1,theme:'dark'},{width:1440,height:900,zoom:1,theme:'light'},{width:1264,height:781,zoom:1.25,theme:'light'},{width:1264,height:781,zoom:1.5,theme:'dark'}]){
  await auditBridge().viewport(layout);zoom=layout.zoom;document.documentElement.dataset.theme=layout.theme;await paint();await realClick(summary());const visiblePanel=await wait(()=>panel(),'styled parameter panel');const p=visiblePanel.getBoundingClientRect();report.layouts.push({layout,viewport:[innerWidth,innerHeight],summary:label(),panel:[p.x,p.y,p.width,p.height],withinViewport:p.left>=0&&p.top>=0&&p.right<=innerWidth&&p.bottom<=innerHeight});await auditBridge().capture('parameters-'+layout.width+'-'+layout.theme+'-'+Math.round(layout.zoom*100));await escape();
 }
 let isolatedValue=undefined;let pointerEvents=0,keyEvents=0;
 const mountDuration=async(capabilities,duration=undefined)=>{flushSync(()=>root.render(h('div',{onPointerDown:()=>pointerEvents++,onKeyDown:()=>keyEvents++},h(VideoParameterDurationPicker,{inline:true,duration,capabilities,chinese:false,onChange:value=>{isolatedValue=value}}))));await paint();};
 await mountDuration({...model,inputFactsReady:false});report.checks.loadingSkeleton=host.querySelectorAll('input[type=range]').length===1&&host.querySelector('input[type=range]').disabled&&host.querySelector('input[type=number]').disabled&&host.textContent.includes('Reading source duration')&&isolatedValue===undefined;await auditBridge().capture('duration-source-facts-loading');
 await mountDuration({...model,durationMin:4,durationMax:2});report.checks.exhaustedRange=host.querySelector('input[type=range]').disabled&&host.textContent.includes('duration budget')&&isolatedValue===undefined;
 await mountDuration(model,-1);report.checks.autoSkeleton=host.querySelector('input[type=range]').disabled&&host.querySelector('input[type=number]').value===''&&host.querySelector('input[type=checkbox]').checked&&isolatedValue===undefined;
 await mountDuration(model);const isolatedSlider=host.querySelector('input[type=range]');await realClick(isolatedSlider);isolatedSlider.focus();await auditBridge().input({type:'keyDown',keyCode:'Right'});await auditBridge().input({type:'keyUp',keyCode:'Right'});await paint();report.checks.interactionsContained=pointerEvents===0&&keyEvents===0;
 root.unmount();host.remove();return report;
});
`

type Audit = {
  checks: Record<string, boolean>
  summaries: Record<string, string>
  layouts: { withinViewport: boolean }[]
  requests: unknown[]
}
let audit: Audit

describe('Canvas actual video parameters and explicit historical completion', () => {
  beforeAll(async () => {
    const projectRoot = fileURLToPath(new URL('../../../../../../../../', import.meta.url))
    const destination = resolve(projectRoot, 'output/ui-compact-correction-2026-10-06')
    await mkdir(destination, { recursive: true })
    const copyEvidence = async (source: string) => {
      const path = resolve(projectRoot, source)
      if (!path.startsWith(`${resolve(projectRoot, 'output/renderer-audits')}${sep}`))
        throw new Error('Unexpected parameter audit evidence path')
      await cp(path, resolve(destination, basename(path)), { recursive: true })
    }
    let source: string | undefined
    try {
      const result = await runElectronRendererAudit<Audit>({
        label: 'parameters-canvas',
        module,
        width: 1264,
        height: 781,
        graphics: 'warp',
      })
      source = result.directory
      audit = result.result
    } catch (error) {
      source = String(error).match(/Renderer audit failed: ([^\r\n]+)/u)?.[1]
      throw error
    } finally {
      if (source) await copyEvidence(source)
    }
  }, 90_000)

  it('renders complete recorded parameters even when other fields are missing', () => {
    expect(audit.summaries.complete).toBe('9:16 · 720P · 5秒')
    expect(audit.summaries.generateAudioOnly).toBe('9:16 · 720P · 5秒')
    expect(audit.summaries.other).toBe('9:16 · 720P · 5秒')
    expect(audit.checks.completeSelectionsMatch).toBe(true)
    expect(audit.checks.otherSelectionsMatch).toBe(true)
  })

  it('shows each missing field separately instead of the Main structural placeholders', () => {
    expect(audit.summaries.ratio).toBe('比例待选 · 720P · 5秒')
    expect(audit.summaries.resolution).toBe('9:16 · 分辨率待选 · 5秒')
    expect(audit.summaries.duration).toBe('9:16 · 720P · 时长待选')
    expect(audit.summaries.all).toBe('比例待选 · 分辨率待选 · 时长待选')
    expect(audit.checks.missingEnumsUnselected).toBe(true)
    expect(audit.checks.missingDurationBlank).toBe(true)
    expect(audit.checks.missingDurationSlider).toBe(true)
    expect(audit.checks.missingDurationNotAutomatic).toBe(true)
    expect(audit.checks.allMissingStillBlock).toBe(true)
  })

  it('does not acknowledge or submit missing parameters by opening, Escape or closing the panel', () => {
    for (const name of [
      'complete',
      'generateAudioOnly',
      'other',
      'ratio',
      'resolution',
      'duration',
      'all',
      'automatic',
    ]) {
      expect(audit.checks[`${name}OpenUnchanged`], `${name} open`).toBe(true)
      expect(audit.checks[`${name}CloseUnchanged`], `${name} close`).toBe(true)
    }
    expect(audit.requests).toEqual([])
  })

  it('completes only the explicitly chosen field and compiles the same values as the visible selections', () => {
    for (const name of [
      'onlyRatioCompleted',
      'ratioPatchOnly',
      'onlyResolutionCompleted',
      'missingDurationRemainsBlank',
      'invalidDurationDoesNotComplete',
      'explicitDurationCompleted',
      'durationPatchOnly',
      'submissionMatches',
      'otherFieldsStillBlock',
      'parameterEditDoesNotAcknowledgeOtherFields',
      'triggerToggleDoesNotComplete',
      'explicitAutomaticDurationCompletes',
    ])
      expect(audit.checks[name], name).toBe(true)
  })

  it('preserves legal automatic sentinels and edit/extend source rules with a separate extension duration', () => {
    expect(audit.summaries.automatic).toBe('自动 · 720P · 自动')
    expect(audit.summaries.edit).toBe('自动 · 720P')
    expect(audit.summaries.extend).toBe('自动 · 720P')
    for (const name of [
      'editSourceRulesPreserved',
      'editMissingOpenUnchanged',
      'onlyEditRatioCompleted',
      'onlyEditDurationCompleted',
      'noFalseSourceFollowingSummary',
      'savedConflictExplained',
      'savedConflictNotNormalized',
      'extendHasNoDuplicateDuration',
      'extendIndependentDuration',
      'extendMissingDurationPending',
      'extendMissingOpenUnchanged',
      'extendMissingDurationBlank',
      'extendExplicitDurationCompletes',
      'savedInvalidVisible',
      'sliderPointerWrites',
      'sliderKeyboardWrites',
      'loadingSkeleton',
      'exhaustedRange',
      'autoSkeleton',
      'interactionsContained',
    ])
      expect(audit.checks[name], name).toBe(true)
  })

  it('keeps translated field summaries and the styled Portal inside representative Electron viewports', () => {
    expect(audit.summaries.english).toBe('Aspect ratio pending · 720P · 5s')
    expect(audit.layouts).toHaveLength(4)
    expect(audit.layouts.every((layout) => layout.withinViewport)).toBe(true)
  })
})
