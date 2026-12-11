import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps music writing geometry stable under native hover and focus while both hosts retain editable scrollable lyrics', async () => {
  const { result } = await runElectronRendererAudit<{ scenarios: unknown[]; trustedHovers: number }>({
    label: 'music-writing-native-hover',
    evidenceDirectory: 'node-upload-refinement-2026-10-19',
    width: 1200,
    height: 850,
    graphics: 'warp',
    timeoutMs: 90000,
    module: `
import {createElement as h,useLayoutEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {ReactFlowProvider} from '@xyflow/react';import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {CanvasWorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx';
import {CanvasNodeComposer} from '/src/renderer/src/features/canvas/components/CanvasNodeComposer.tsx';
import {StoryboardGenerationContent} from '/src/renderer/src/features/storyboard/StoryboardGenerationParameters.tsx';
import {ComposerPrompt} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as setValue,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
// Like main.tsx, import the application surface after its component tree. This
// preserves the production cascade instead of making a late shared style mask it.
import '@xyflow/react/dist/style.css';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/features/storyboard/storyboard.css';
const lyrics='第一句歌词 Lyrics line one',longLyrics=Array.from({length:45},(_,i)=>'第'+i+'句歌词，保留长篇编辑与滚动 / Lyrics '+i).join('\\n');
const option={id:'cover',providerId:'fixture',model:'music-cover',label:'music-cover',audioIntent:'music',parameterSchemaId:'minimax_music_v1',parameterControls:[],legacyDisplayBindings:[],supportsCoverPreprocess:true,supportsInstrumental:false,musicInputModes:['lyrics'],lyricsUsesDescription:false};
const model={modelConfigId:'cover',mediaKind:'audio',readiness:'ready',display:{groupLabel:'Fixture',modelLabel:'music-cover'},surfaces:{chat:'ready',canvas:'ready'},capabilities:{audioIntent:'music',maxInputChars:12000,referencePolicy:{acceptedMedia:['audio'],maxTotal:1},supportsCoverPreprocess:true,supportsInstrumental:false,musicInputModes:['lyrics'],lyricsUsesDescription:false,parameterSchema:{modelConfigId:'cover',schemaId:'minimax_music_v1',controls:[],legacyDisplayBindings:[]}}};
const catalog={schemaVersion:1,models:[model],retiredModels:[],defaults:{music:'cover'}};
let setScenario,current,workflowNow,lastTrustedHoverTarget,trustedHovers=0,zoom=1;
document.addEventListener('mouseover',event=>{if(event.isTrusted&&event.target instanceof HTMLTextAreaElement){lastTrustedHoverTarget=event.target;trustedHovers++}},true);
function Harness(){
 const [scenario,changeScenario]=useState({host:'canvas',language:'en',long:false}),[revision,bump]=useState(0),stageRef=useRef(null),[ready,setReady]=useState(false);setScenario=value=>{current={prompt:'',mode:'music',modelConfigId:'cover',parameters:{},contextSelections:[],mediaSelections:[],audioContent:{lyrics:value.long?longLyrics:lyrics,instrumental:false,musicInputMode:'lyrics'}};changeScenario(value);bump(value=>value+1)};
 current??={prompt:'',mode:'music',modelConfigId:'cover',parameters:{},contextSelections:[],mediaSelections:[],audioContent:{lyrics,instrumental:false,musicInputMode:'lyrics'}};
 useLayoutEffect(()=>setReady(true),[]);
 const update=patch=>{current={...current,...patch};bump(value=>value+1)},node={id:'cover-node',type:'audio_generation',position:{x:200,y:80},data:{label:'Cover',labelMode:'custom',providerId:'fixture',model:'music-cover',modelConfigId:'cover',audioIntent:'music',prompt:current.prompt,audioContent:current.audioContent}};
 const workflow={...createPrimaryWorkflow('music-hover','2026-10-19T00:00:00.000Z'),revision:revision+1,nodes:[node],edges:[]};workflowNow=workflow;
 if(scenario.host==='storyboard')return h('div',{className:'storyboard-cell-composer',style:{position:'fixed',left:40,top:40,width:620}},h(StoryboardGenerationContent,{catalog,model,draft:current,contextKey:'book:cell:audio',language:scenario.language,disabled:false,onChange:value=>{current=value;bump(value=>value+1)},prompt:h(ComposerPrompt,{value:current.prompt,onChange:event=>update({prompt:event.currentTarget.value})}),references:h('button',{'aria-label':'Add reference'},'+'),submit:h('button',null,'Generate')}));
 const actions={language:scenario.language,workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),textModelOptions:[],imageModelOptions:[],videoModelOptions:[],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:(_,prompt)=>update({prompt}),onPromptMentionSelect:()=>false,onOpenAssetPicker:()=>{},onOpenContextPicker:()=>{},onUpdateVideo:()=>{},onUpdateImage:()=>{},onUpdateText:()=>{},onUpdateAudio:(_,patch)=>update(patch),onRunNode:()=>{throw Error('Generation is outside hover regression')},getRunDisabledReason:()=>undefined};
 const audio={enabled:true,views:new Map(),modelOptions:[option],onUpdate:(_,patch)=>update(patch),onCancel:()=>{},onRetry:()=>{}};
 return h(CanvasWorkflowNodeActionsProvider,{value:{workflow:actions,audio}},h('div',{className:'canvas-workbench',style:{display:'block',position:'fixed',inset:0}},h('div',{ref:stageRef,style:{height:'100%',width:'100%',position:'relative'}},ready?h(CanvasNodeComposer,{api:{},flushWorkflow:async()=>workflowNow,node,focusPrimaryControl:false,onClose:()=>{},onError:message=>{throw Error(message)},onTextLibraryChanged:async()=>{},onToast:()=>{},stageRef}):null)));
}
const root=createRoot(document.body.appendChild(document.createElement('main')));flushSync(()=>root.render(h(ReactFlowProvider,null,h(Harness))));
const snapshot=field=>{const r=field.getBoundingClientRect(),composer=field.closest('.media-composer').getBoundingClientRect(),toolbar=field.closest('.media-composer').querySelector('.media-composer__toolbar').getBoundingClientRect(),style=getComputedStyle(field);return {x:r.x,y:r.y,width:r.width,height:r.height,composerY:composer.y,composerHeight:composer.height,toolbarY:toolbar.y,padding:style.padding,minHeight:style.minHeight,maxHeight:style.maxHeight,borderRadius:style.borderRadius,background:style.backgroundColor,fontSize:style.fontSize,lineHeight:style.lineHeight,resize:style.resize,overflowY:style.overflowY}};
function same(before,after,label){for(const key of Object.keys(before))check(typeof before[key]==='number'?Math.abs(before[key]-after[key])<0.25:before[key]===after[key],label+' changed '+key+': '+JSON.stringify({before,after}));}
async function move(x,y,field,expectedHover){
 const hoversBefore=trustedHovers;let lastSample;
 await auditBridge().input({type:'mouseMove',x:x*zoom,y:y*zoom});await paint();
 try{
  // Native input completion and RAF do not acknowledge delivery to this textarea.
  await wait(()=>{
   lastSample={hovered:field.matches(':hover'),trustedHoverReceived:lastTrustedHoverTarget===field&&trustedHovers>hoversBefore,
    trustedHovers,hit:document.elementFromPoint(x,y)?.outerHTML.slice(0,300)};
   return lastSample.hovered===expectedHover&&(!expectedHover||lastSample.trustedHoverReceived);
  },'lyrics native '+(expectedHover?'hover':'pointer exit'),2000);
  await paint();
 }catch(error){
  throw Error(String(error instanceof Error?error.message:error)+'; pointer sample '+JSON.stringify({expectedHover,hoversBefore,lastSample,geometry:snapshot(field)}));
 }
}
async function click(field){const r=field.getBoundingClientRect(),x=(r.x+20)*zoom,y=(r.y+15)*zoom;for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
runRendererAudit(async()=>{
 const scenarios=[];
 for(const host of ['canvas','storyboard'])for(const theme of ['dark','light'])for(const language of ['en','zh']){
  document.documentElement.dataset.theme=theme;
  zoom=language==='en'?1:1.25;await auditBridge().viewport({width:1200,height:850,zoom});
  for(const long of [false,true]){
   flushSync(()=>setScenario({host,language,long}));await paint();await paint();
   const field=await wait(()=>document.querySelector('.audio-creation-editor textarea'),'lyrics textarea');
   document.activeElement?.blur();await move(5,5,field,false);const before=snapshot(field);
   check(before.width>200&&before.height>=64&&before.height<=132,'compact lyrics visible');
   const r=field.getBoundingClientRect();await move(r.x+r.width/2,r.y+20,field,true);check(field.matches(':hover'),'native pointer hovers lyrics '+JSON.stringify({before,after:snapshot(field),hit:document.elementFromPoint(r.x+r.width/2,r.y+20)?.outerHTML.slice(0,300),visibility:getComputedStyle(field).visibility,composer:field.closest('.canvas-node-composer')?.outerHTML.slice(0,300)}));const hovered=snapshot(field);console.info('music-hover-geometry '+JSON.stringify({host,theme,language,long,before,hovered}));same(before,hovered,host+' '+theme+' '+language+' hover');
   await click(field);check(document.activeElement===field,'native click focuses same lyrics editor');same(before,snapshot(field),host+' focus');
   const original=field;await setValue(field,(long?longLyrics:lyrics)+'\\n用户编辑 Edit retained');check(current.audioContent.lyrics===field.value,'host saved lyrics edit');check(original===document.querySelector('.audio-creation-editor textarea'),'editing retained the textarea DOM');same(before,snapshot(field),host+' edit');
   if(long){check(field.scrollHeight>field.clientHeight,'long lyrics internally overflow');field.scrollTop=0;await auditBridge().input({type:'mouseWheel',x:(r.x+r.width/2)*zoom,y:(r.y+20)*zoom,deltaY:-170});await wait(()=>field.scrollTop>0,'native wheel scrolls lyrics');const scrollTop=field.scrollTop;await move(5,5,field,false);check(field.scrollTop>=scrollTop,'leaving field retains scroll');same(before,snapshot(field),host+' scrolled');}
   else {await move(5,5,field,false);same(before,snapshot(field),host+' pointer exit');}
   check(getComputedStyle(field).resize==='vertical','manual vertical resizing remains enabled');
   scenarios.push({host,theme,language,long,before,hovered,scrollTop:field.scrollTop,scrollHeight:field.scrollHeight,clientHeight:field.clientHeight});
   if(long)await auditBridge().capture(host+'-'+theme+'-'+language+'-hover-stable');
  }
 }
 check(trustedHovers>=16,'hover events were trusted native input');return{scenarios,trustedHovers};
});
`,
  })
  expect(result.scenarios).toHaveLength(16)
  expect(result.trustedHovers).toBeGreaterThanOrEqual(16)
}, 110000)
