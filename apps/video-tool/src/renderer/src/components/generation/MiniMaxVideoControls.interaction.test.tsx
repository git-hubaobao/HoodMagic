import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import { officialVideoParameterPolicy } from '../../../../main/media/registry/officialVideoManifests'

it.each([['en', 'light'], ['zh', 'dark']] as const)('preserves explicit MiniMax Chat intent in Electron: %s %s', async (language, theme) => {
  const policies = Object.fromEntries(['text_only', 'first_frame', 'first_last_frame', 'last_frame'].map(mode => [mode, officialVideoParameterPolicy('MiniMax-Hailuo-02', mode)]))
  const { result } = await runElectronRendererAudit<{ modes: string[]; reopened: boolean; restored: boolean; removed: boolean; calls: number; resolutions: Record<string, string[]> }>({
    label: 'minimax-chat-controls-' + language, graphics: 'warp', width: 1000, height: 760, timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {VideoSpecializedControls} from '/src/renderer/src/components/generation/VideoSpecializedControls.tsx';
import {useVideoComposerState} from '/src/renderer/src/views/generation/useVideoComposerState.ts';
import {chatVideoDraftCache} from '/src/renderer/src/views/generation/ChatVideoDraftCache.ts';
import {buildGenerationDerivedState} from '/src/renderer/src/views/generation/generationDerivedState.ts';
import {flattenReadyRuntimeCatalogModels} from '/src/renderer/src/media/mediaCatalogModel.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue,clickAudit,auditButton} from '/src/test-support/rendererAuditClient.ts';
document.documentElement.dataset.theme='${theme}';document.documentElement.lang='${language}';
const expansionPolicy=${JSON.stringify(officialVideoParameterPolicy('MiniMax-H3-Max', 'text_only'))};
const hailuoPolicies=${JSON.stringify(policies)};
const caps={supportedResolutions:['512p','720p','768p','1080p'],supportedRatios:['16:9'],durationMin:6,durationMax:10,allowSmartDuration:false,supportsAudio:false,supportsWebSearch:false,supportsLastFrame:false,supportsOmniReference:true,supportsFirstFrame:true,supportsFirstLastFrame:true};
const row=(id,parameterPolicies)=>({modelConfigId:id,mediaKind:'video',display:{groupLabel:'Isolated fixture',modelLabel:id},readiness:'ready',surfaces:{chat:'ready',canvas:'ready'},capabilities:{...caps,parameterPolicies,operations:Object.fromEntries(Object.keys(parameterPolicies).map(mode=>[mode,'ready']))}});
const catalog={schemaVersion:1,models:[row('MiniMax-H3-Max',{text_only:expansionPolicy}),row('MiniMax-H3',{text_only:{...expansionPolicy,minimaxParameters:[]}})],retiredModels:[],defaults:{video:'MiniMax-H3-Max'}};
const runtimeVideoModels=flattenReadyRuntimeCatalogModels(catalog,'video','chat');
let state,derived,saved,calls=0,initial,serial=0;const snapshots=[];
const derive=(video,selectedRuntimeVideoModel)=>buildGenerationDerivedState({...video,prompt:'A tracking shot',imagePrompt:'',imageModelConfigId:'',imageSubmitting:false,enabledImageModels:[],imageSelectionInvalid:true,imageReferences:[],selectedRuntimeVideoModel,videoSelectionInvalid:false,runtimeVideoModels});
function Composer(){
 state=useVideoComposerState({workspaceItemId:'minimax-chat',initialVideoDraft:initial,providerRuntimeCatalog:catalog,runtimeVideoModels,onVideoDraftChange:d=>{saved=JSON.parse(JSON.stringify(d))}});
 derived=derive(state,runtimeVideoModels.find(r=>r.model.modelConfigId===state.videoModelConfigId));
 return h('section',null,h('label',null,'Model',h('select',{'aria-label':'Model',value:state.videoModelConfigId,onChange:e=>state.setVideoModelConfigId(e.target.value)},catalog.models.map(m=>h('option',{key:m.modelConfigId,value:m.modelConfigId},m.modelConfigId)))),
 h(VideoSpecializedControls,{mode:state.videoGenerationMode,value:state.specializedVideoParameters,onChange:state.setSpecializedVideoParameters,chinese:${language === 'zh'},context:state.videoModelConfigId,policy:derived.selectedVideoCapabilities?.parameterPolicies?.[state.videoGenerationMode]}),
 h('button',{disabled:!derived.canSubmit,onClick:()=>calls++},'Run fixture'),h('output',{'data-readiness':true},derived.videoReadinessIssue??'ready'));
}
function Harness(){const [open,setOpen]=useState(true),[version,setVersion]=useState(0);return h('main',null,h('button',{onClick:()=>setOpen(v=>!v)},'Toggle Chat'),h('button',{onClick:()=>{initial=JSON.parse(JSON.stringify(saved));chatVideoDraftCache.delete('minimax-chat');setVersion(++serial)}},'Restore serialized draft'),open?h(Composer,{key:version}):null)}
const host=document.createElement('div');host.style.padding='24px';document.body.append(host);createRoot(host).render(h(Harness));
const expansion=()=>document.querySelector('select[aria-label="${language === 'zh' ? '提示词扩展' : 'Prompt expansion'}"]');
runRendererAudit(async()=>{
 await wait(expansion,'MiniMax controls');await paint();
 check(expansion().value===''&&!state.specializedVideoParameters.minimax,'opening manufactured a default');
 for(const mode of ['disabled','balanced','quality']){await setAuditValue(expansion(),mode);check(state.specializedVideoParameters.minimax?.promptExpansionMode===mode,'explicit mode not stored');check(saved.minimax?.promptExpansionMode===mode,'Chat draft omitted mode');snapshots.push(mode)}
 await clickAudit(auditButton('Toggle Chat'));await clickAudit(auditButton('Toggle Chat'));check(expansion().value==='quality','Chat cache reopen lost explicit mode');
 await clickAudit(auditButton('Restore serialized draft'));check(expansion().value==='quality','serialized Chat draft restore lost mode');
 await setAuditValue(document.querySelector('select[aria-label=Model]'),'MiniMax-H3');
 check(!expansion()&&state.specializedVideoParameters.minimax?.promptExpansionMode==='quality','unsupported model erased saved intent');
 check(derived.videoReadinessIssue==='minimax_unsupported'&&auditButton('Run fixture').disabled,'unsupported retained mode did not prevent run');
 await auditBridge().capture('retained-unsupported-minimax');
 await clickAudit(auditButton('${language === 'zh' ? '移除不支持的 MiniMax 参数' : 'Remove unsupported MiniMax settings'}'));
 check(!state.specializedVideoParameters.minimax&&!saved.minimax,'explicit removal not persisted');
 check(derived.canSubmit&&!auditButton('Run fixture').disabled,'explicit removal did not unblock valid draft');
 await setAuditValue(document.querySelector('select[aria-label=Model]'),'MiniMax-H3-Max');check(expansion().value==='','removed setting came back');
 const resolutions={};
 for(const mode of ['text_only','first_frame','first_last_frame','last_frame']){
  const selected={model:row('MiniMax-Hailuo-02',hailuoPolicies)};
  const media=mode==='text_only'?[]:mode==='first_last_frame'?[{id:'first',type:'Image',role:'first_frame'},{id:'last',type:'Image',role:'last_frame'}]:[{id:'frame',type:'Image',role:mode}];
  const draft={...state,videoGenerationMode:mode,resolution:'512p',duration:'6',selectedMedia:media,specializedVideoParameters:{}};
  const consumption=derive(draft,selected);resolutions[mode]=consumption.videoResolutionOptions;
  check(consumption.videoResolutionOptions.includes('512p')===(mode==='first_frame'),'512p options not mode-scoped');
  check((consumption.videoReadinessIssue==='parameters')===(mode!=='first_frame'),'512p readiness did not follow exact operation policy: '+mode+': '+consumption.videoReadinessIssue);
 }
 check(calls===0,'editing or reopening submitted a generation');
 await auditBridge().capture('minimax-explicitly-removed');
 return {modes:snapshots,reopened:true,restored:true,removed:true,calls,resolutions};
});
`,
  })
  expect(result).toEqual({ modes: ['disabled', 'balanced', 'quality'], reopened: true, restored: true, removed: true, calls: 0, resolutions: { text_only: ['768p', '1080p'], first_frame: ['512p', '768p', '1080p'], first_last_frame: ['768p', '1080p'], last_frame: ['768p', '1080p'] } })
}, 90000)


it.each([['en', 'light'], ['zh', 'dark']] as const)('keeps explicit Video Agent template intent through mode and catalog changes: %s', async (language, theme) => {
  const { result } = await runElectronRendererAudit<{ noImplicitCalls: boolean; retained: boolean; restored: boolean; invalidBlocked: boolean }>({
    label: 'minimax-video-agent-controls-' + language, graphics: 'warp', width: 1000, height: 760, timeoutMs: 60000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';
import {MINIMAX_VIDEO_AGENT_CN_TEMPLATES,MINIMAX_VIDEO_AGENT_GLOBAL_TEMPLATES} from '@hoodmagic/video-core';
import {MiniMaxVideoControls} from '/src/renderer/src/components/generation/MiniMaxVideoControls.tsx';
import {specializedVideoIssue} from '/src/renderer/src/components/generation/specializedVideoReadiness.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,setAuditValue,clickAudit,auditButton} from '/src/test-support/rendererAuditClient.ts';
document.documentElement.dataset.theme='${theme}';document.documentElement.lang='${language}';
let current,issue,saved,calls=0;
function Harness(){
 const [value,setValue]=useState(),[mode,setMode]=useState('text_only'),[region,setRegion]=useState('cn');
 current=value;const all=region==='cn'?MINIMAX_VIDEO_AGENT_CN_TEMPLATES:MINIMAX_VIDEO_AGENT_GLOBAL_TEMPLATES;
 const templates=all.filter(t=>mode==='first_frame'?t.requiresImage:!t.requiresImage);
 const policy={specializedParameters:[],minimaxParameters:['videoAgent'],videoAgentTemplates:templates};
 issue=specializedVideoIssue(mode,{minimax:value},policy);
 const change=v=>{saved=JSON.stringify(v??null);setValue(v)};
 return h('main',{style:{padding:24}},h('select',{'aria-label':'Mode',value:mode,onChange:e=>setMode(e.target.value)},h('option',{value:'text_only'},'Text'),h('option',{value:'first_frame'},'Image')),
 h('select',{'aria-label':'Region',value:region,onChange:e=>setRegion(e.target.value)},h('option',{value:'cn'},'CN'),h('option',{value:'global'},'Global')),
 h(MiniMaxVideoControls,{value,policy,onChange:change,chinese:${language === 'zh'}}),
 h('button',{onClick:()=>setValue(JSON.parse(saved)??undefined)},'Restore serialized intent'),
 h('button',{disabled:!!issue,onClick:()=>calls++},'Run fixture'));
}
const host=document.createElement('div');document.body.append(host);createRoot(host).render(h(Harness));
const template=()=>document.querySelector('select[aria-label="${language === 'zh' ? '视频模板' : 'Video template'}"]');
runRendererAudit(async()=>{
 await wait(template,'Agent template selector');await paint();
 check(!current&&template().value===''&&auditButton('Run fixture').disabled,'opening manufactured a template or allowed empty selection');
 const textId=MINIMAX_VIDEO_AGENT_CN_TEMPLATES.find(t=>!t.requiresImage).id;
 await setAuditValue(template(),textId);check(current.videoAgent.templateId===textId&&!issue,'explicit text template missing');
 await clickAudit(auditButton('Restore serialized intent'));check(current.videoAgent.templateId===textId,'serialized restoration lost template');
 await setAuditValue(document.querySelector('select[aria-label=Mode]'),'first_frame');
 check(current.videoAgent.templateId===textId&&template().value===textId&&issue==='minimax_invalid'&&auditButton('Run fixture').disabled,'mode change erased or accepted unavailable template');
 const imageId=MINIMAX_VIDEO_AGENT_CN_TEMPLATES.find(t=>t.requiresImage&&!MINIMAX_VIDEO_AGENT_GLOBAL_TEMPLATES.some(g=>g.id===t.id)).id;
 await setAuditValue(template(),imageId);check(!issue&&current.videoAgent.templateId===imageId,'explicit image template missing');
 await setAuditValue(document.querySelector('select[aria-label=Region]'),'global');
 check(current.videoAgent.templateId===imageId&&issue==='minimax_invalid'&&auditButton('Run fixture').disabled,'catalog change silently substituted a regional template');
 await auditBridge().capture('retained-regional-template');
 await clickAudit(auditButton('${language === 'zh' ? '移除不支持的 MiniMax 参数' : 'Remove unsupported MiniMax settings'}'));
 check(current===undefined&&template().value===''&&auditButton('Run fixture').disabled,'explicit removal manufactured another template');
 check(calls===0,'controls implicitly submitted a provider call');
 return {noImplicitCalls:true,retained:true,restored:true,invalidBlocked:true};
});`,
  })
  expect(result).toEqual({ noImplicitCalls: true, retained: true, restored: true, invalidBlocked: true })
}, 90000)
