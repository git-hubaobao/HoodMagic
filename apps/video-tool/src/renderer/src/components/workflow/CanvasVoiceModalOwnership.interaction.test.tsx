import type { WorkflowAudioGenerationNode } from '@hoodmagic/video-core'
import { createAudioParameterSchemaRegistry } from '../../../../main/features/generation/audio/AudioParameterSchema'
import { audioAdapterModelFromRuntimeBinding } from '../../../../main/features/generation/audio/AudioProviderAdapter'
import { MiniMaxSpeechAdapter } from '../../../../main/features/generation/audio/MiniMaxSpeechAdapter'
import { assertVoiceResourceScope, publishScopedVoiceResources } from '../../../../main/features/generation/audio/VoiceResourceCatalog'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('owns Canvas voice portals without exempting unrelated dialogs or outside clicks', async () => {
  const { result } = await runElectronRendererAudit<{
    composerCloses: number
    providerCalls: number
    selectionPreserved: boolean
  }>({
    label: 'canvas-voice-modal-ownership',
    width: 1200,
    height: 1000,
    graphics: 'warp',
    timeoutMs: 60_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {AudioGenerationComposerControls} from '/src/renderer/src/components/workflow/AudioGenerationComposerControls.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {useCanvasNodeComposerInteraction} from '/src/renderer/src/features/canvas/components/canvasNodeComposerInteraction.ts';
import {ChatAudioVoiceDialog} from '/src/renderer/src/features/chatAudio/ChatAudioVoiceDialog.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let composerCloses=0,providerCalls=0;
const forbidden=async()=>{providerCalls++;throw Error('Unexpected provider operation');};
const api={
 getVoiceResourceScope:async()=> 'fixture-scope',
 getVoiceCloneRequirements:async()=>({acceptedMimeTypes:['audio/wav'],minDurationSeconds:10,maxDurationSeconds:300,maxBytes:20000000,consentText:'Fixture consent',requiresPrepaidSpeakerId:false,requiresPreviewText:false,notes:[]}),
 listVoiceResources:async()=>[{providerConnectionId:'fixture',voiceId:'existing',label:'Existing fixture',kind:'cloned',state:'ready',enabled:true,canDeleteRemote:true}],
 syncVoiceResources:forbidden,cloneVoiceResource:forbidden,designVoiceResource:forbidden,previewVoiceResource:forbidden,deleteRemoteVoiceResource:forbidden,setVoiceResourceEnabled:forbidden,
};
window.videoTool=api;
const node={id:'voice-node',type:'audio_generation',position:{x:0,y:0},data:{label:'Voice',prompt:'Fixture',modelConfigId:'fixture-model',providerId:'fixture',model:'fixture',audioIntent:'speech'}};
const model={id:'fixture-model',label:'Fixture voice',providerId:'fixture',model:'fixture',audioIntent:'speech',supportsVoiceClone:true,parameterSchemaId:'fixture',parameterControls:[],legacyDisplayBindings:[],legacyOpenAiSpeech:false};
const context={language:'zh',runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),workflow:{id:'fixture-workflow',projectId:'fixture-project',nodes:[node],edges:[]}};
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const button=text=>[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===text);
const dialog=()=>document.querySelector('.chat-audio-voice-dialog');
async function click(element){check(element&&!element.disabled,'click target unavailable');element.scrollIntoView({block:'nearest'});await paint();const box=element.getBoundingClientRect();check(element.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)),'click occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:box.x+box.width/2,y:box.y+box.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
function GuardedComposer({close}){
 const composerRef=useRef(null),nodeTopToolsRef=useRef(null),promptRef=useRef(null),stageRef=useRef(host);
 useCanvasNodeComposerInteraction({composerRef,nodeTopToolsRef,promptRef,stageRef,nodeId:node.id,focusPrimaryControl:false,onClose:()=>{composerCloses++;close();}});
 return h('div',{ref:composerRef,'data-test-composer':true,style:{padding:24}},h(AudioGenerationComposerControls,{node,actions:{modelOptions:[model],onUpdate:()=>{}},disabled:false}));
}
function Harness(){
 const [open,setOpen]=useState(true);
 return h(WorkflowNodeActionsProvider,{value:context},open?h(GuardedComposer,{close:()=>setOpen(false)}):null,h('button',{'data-test-outside':true,style:{position:'fixed',left:20,bottom:20}},'Outside'));
}
const show=key=>root.render(h(Harness,{key}));
async function open(){await click(button('管理音色'));await wait(()=>dialog()?.querySelector('[aria-label="新音色名称"]')&&!dialog()?.querySelector('.voice-resource-settings')?.getAttribute('aria-busy').includes('true'),'voice dialog ready');}
show('first');
runRendererAudit(async()=>{
 await wait(()=>button('管理音色'),'composer ready');await open();
 check(dialog().closest('[data-canvas-composer-portal="true"]'),'Canvas ownership missing');
 const input=dialog().querySelector('[aria-label="新音色名称"]');await click(input);
 check(composerCloses===0&&document.activeElement===input,'name click dismissed composer');
 await fill(input,'Name');
 await paint();check(input.value==='Name','name editing failed');
 for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Home'});
 for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'End',modifiers:['shift']});
 await paint();check(document.activeElement===input&&input.selectionStart===0&&input.selectionEnd===4,'Native selection escaped name field');
 check(['','Name'].includes(window.getSelection()?.toString()??''),'page selected instead of name');
 await click(button('删除服务端音色…'));await click(button('取消删除'));
 check(!document.querySelector('.voice-resource-delete-confirm')&&dialog()&&composerCloses===0,'Cancel leaked into composer');
 await auditBridge().capture('canvas-voice-name-and-cancel');
 await click(dialog().querySelector('button[aria-label="关闭"]'));
 check(!dialog()&&document.querySelector('[data-test-composer]')&&composerCloses===0,'Close dismissed composer');
 await open();await click(dialog().querySelector('footer button'));
 check(!dialog()&&composerCloses===0,'footer Close dismissed composer');
 await open();for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode:'Escape'});await paint();
 check(!dialog()&&composerCloses===0,'Escape cancellation leaked into composer');
 await click(document.querySelector('[data-test-outside]'));
 check(composerCloses===1&&!document.querySelector('[data-test-composer]'),'outside no longer dismisses composer');
 show('unrelated');await wait(()=>button('管理音色'),'fresh composer');
 const unrelated=document.createElement('section');unrelated.setAttribute('role','dialog');unrelated.style.cssText='position:fixed;left:500px;top:500px;width:100px;height:100px;background:white';document.body.append(unrelated);
 await click(unrelated);check(composerCloses===2&&!document.querySelector('[data-test-composer]'),'unrelated dialog incorrectly exempted');unrelated.remove();
 root.render(h(ChatAudioVoiceDialog,{api,model:{id:model.id,name:model.label,supportsVoiceClone:true},language:'zh',onClose:()=>root.render(null),onChanged:async()=>{}}));
 await wait(dialog,'standalone dialog');check(!dialog().closest('[data-canvas-composer-portal]'),'Chat dialog claimed Canvas ownership');
 check(providerCalls===0,'opening, editing or cancellation invoked provider');
 root.unmount();return {composerCloses,providerCalls,selectionPreserved:true};
});`,
  })
  expect(result).toEqual({ composerCloses: 2, providerCalls: 0, selectionPreserved: true })
}, 90_000)

it('refreshes a committed clone after native Close, then persists and submits only its explicit selection', async () => {
  const { result } = await runElectronRendererAudit<{
    persisted: WorkflowAudioGenerationNode
    voiceId: string
    creates: number
    updates: number
  }>({
    label: 'canvas-cloned-voice-selection',
    graphics: 'warp',
    width: 1200,
    height: 1000,
    timeoutMs: 60_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {AudioGenerationComposerControls} from '/src/renderer/src/components/workflow/AudioGenerationComposerControls.tsx';
import {applyAudioGenerationNodePatch} from '/src/renderer/src/components/workflow/audioGenerationController.ts';
import {audioDisplayParameterChange} from '/src/renderer/src/components/generation/audioParameterPresentation.ts';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {useCanvasNodeComposerInteraction} from '/src/renderer/src/features/canvas/components/canvasNodeComposerInteraction.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let scope='account-A',voices=[],creates=0,updates=0,unexpected=0,createdId,persisted,releaseClone;
const forbidden=async()=>{unexpected++;throw Error('Unexpected automatic provider operation');};
const api={
 getVoiceResourceScope:async()=>scope,
 getVoiceCloneRequirements:async()=>({acceptedMimeTypes:['audio/wav'],minDurationSeconds:10,maxDurationSeconds:300,maxBytes:20000000,consentText:'Fixture rights',requiresPrepaidSpeakerId:false,requiresPreviewText:false,notes:[]}),
 listVoiceResources:async()=>voices,
 cloneVoiceResource:async request=>{check(request.expectedScope===scope&&request.consentConfirmed,'clone scope/consent');creates++;createdId=request.voiceId;voices=[{providerConnectionId:'canvas-clone-connection',voiceId:createdId,label:request.label,kind:'cloned',state:'ready',enabled:true}];await new Promise(resolve=>{releaseClone=resolve;});return voices;},
 syncVoiceResources:forbidden,designVoiceResource:forbidden,previewVoiceResource:forbidden,deleteRemoteVoiceResource:forbidden,setVoiceResourceEnabled:forbidden,
};
window.videoTool=api;
const model={id:'canvas-clone-model',label:'Fixture speech',providerId:'minimax-profile',model:'speech-2.8-hd',audioIntent:'speech',supportsVoiceClone:true,parameterSchemaId:'minimax_speech_v1',legacyDisplayBindings:[],legacyOpenAiSpeech:false,parameterControls:[
 {key:'voiceId',label:'Voice',kind:'select',defaultValue:'male-qn-qingse',options:[{value:'male-qn-qingse',label:'Default voice'}]},
 {key:'format',label:'Format',kind:'select',defaultValue:'mp3',options:[{value:'mp3',label:'MP3'}]},
]};
const original={id:'clone-node',type:'audio_generation',position:{x:0,y:0},data:{label:'Clone test',prompt:'A fixture sentence.',providerId:'minimax-profile',model:'speech-2.8-hd',modelConfigId:model.id,audioIntent:'speech',parameterState:{schemaId:model.parameterSchemaId,values:{voiceId:'male-qn-qingse',format:'mp3'}}}};
persisted=JSON.stringify(original);
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
function Harness(){
 const [node,setNode]=useState(original),composerRef=useRef(null),nodeTopToolsRef=useRef(null),promptRef=useRef(null),stageRef=useRef(host);
 useCanvasNodeComposerInteraction({composerRef,nodeTopToolsRef,promptRef,stageRef,nodeId:node.id,focusPrimaryControl:false,onClose:()=>{throw Error('Composer dismissed during clone flow');}});
 const context={language:'zh',runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),workflow:{id:'clone-workflow',projectId:'clone-project',nodes:[node],edges:[]}};
 const onUpdate=(id,patch)=>{check(id===node.id,'wrong node');updates++;const next={...node,data:applyAudioGenerationNodePatch(node.data,patch)};persisted=JSON.stringify(next);setNode(JSON.parse(persisted));};
 return h(WorkflowNodeActionsProvider,{value:context},h('div',{ref:composerRef,style:{padding:24}},h(AudioGenerationComposerControls,{node,actions:{modelOptions:[model],onUpdate},disabled:false})));
}
const button=text=>[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===text);
async function click(el){check(el&&!el.disabled,'missing click target');el.scrollIntoView({block:'nearest'});await paint();const r=el.getBoundingClientRect();check(el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),'occluded target');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
const selectVoice=async()=>{const option=()=>[...document.querySelectorAll('[role="option"]')].find(el=>el.dataset.value===createdId);if(!option())await click(document.querySelector('.audio-voice-control button'));await click(await wait(option,'new voice option'));};
root.render(h(Harness));
runRendererAudit(async()=>{
 await wait(()=>button('管理音色'),'composer');await click(button('管理音色'));
 await wait(()=>document.querySelector('[aria-label="新音色名称"]')&&!document.querySelector('[aria-label="新音色名称"]').disabled,'name');
 check(creates===0&&unexpected===0,'opening called provider');
 await fill(document.querySelector('[aria-label="新音色名称"]'),'Cloned narrator');
 await click(document.querySelector('[aria-label="确认拥有声音授权并同意提交样本"]'));
 await click(button('选择音频并创建音色'));
 await wait(()=>releaseClone,'clone committed with response held');
 check(document.querySelector('.voice-resource-settings').getAttribute('aria-busy')==='true','clone response was not delayed');
 check(creates===1&&updates===0&&JSON.parse(persisted).data.parameterState.values.voiceId==='male-qn-qingse','clone auto-selected new voice');
 await click(document.querySelector('.chat-audio-voice-dialog footer button'));
 check(!document.querySelector('.chat-audio-voice-dialog')&&updates===0,'native Close must unmount only the modal before response');
 releaseClone();
 await selectVoice();await wait(()=>JSON.parse(persisted).data.parameterState.values.voiceId===createdId,'new voice persisted');
 check(updates===1&&unexpected===0,'selection generated or duplicated');
 const accepted=persisted;
 voices=voices.map(voice=>({...voice,enabled:false}));await selectVoice();
 await wait(()=>document.body.textContent.includes('音色或服务连接已变化'),'disabled voice rejected');
 check(persisted===accepted&&updates===1,'disabled voice changed persisted choice');
 voices=voices.map(voice=>({...voice,enabled:true}));scope='account-B';await selectVoice();await paint();
 check(persisted===accepted&&updates===1,'stale scope replaced persisted choice');
 const strict=audioDisplayParameterChange({schemaId:model.parameterSchemaId,controls:model.parameterControls},{format:'mp3'},'format','invented');
 check(strict.format==='mp3','other select enum became permissive');
 await auditBridge().capture('cloned-voice-explicit-selection');
 root.unmount();return {persisted:JSON.parse(persisted),voiceId:createdId,creates,updates};
});`,
  })
  expect(result.creates).toBe(1)
  expect(result.updates).toBe(1)
  expect(result.persisted.data.parameterState?.values.voiceId).toBe(result.voiceId)
  const binding = {
    modelConfigId: 'canvas-clone-model', providerProfileId: 'minimax-profile',
    providerConnectionId: 'canvas-clone-connection', adapterId: 'minimax.speech',
    contractVersion: 1, mediaKind: 'audio', upstreamModel: 'speech-2.8-hd',
    endpointSchemaId: 'endpoint.minimax-h3.v1',
    endpointConfig: { baseUrl: 'https://api.minimax.cn' },
    credentials: { apiKey: 'synthetic-unused' },
    capabilitySchemaId: 'capability.minimax.speech.v1',
    capabilityValues: {
      operation: 'audio_generation', maxInputChars: 9999, maxOutputDurationSeconds: 1800,
      maxImageReferences: 0, maxAudioReferences: 0, allowsMixedReferences: false,
    },
  } as const
  const resource = {
    providerConnectionId: binding.providerConnectionId, voiceId: result.voiceId,
    label: 'Cloned narrator', kind: 'cloned' as const, state: 'ready' as const, enabled: true,
  }
  publishScopedVoiceResources(binding, [resource])
  const model = audioAdapterModelFromRuntimeBinding(binding)
  const state = result.persisted.data.parameterState
  expect(createAudioParameterSchemaRegistry().validateForModel(state, model).values.voiceId).toBe(result.voiceId)
  assertVoiceResourceScope(binding, result.voiceId)
  const requests: Record<string, unknown>[] = []
  const adapter = new MiniMaxSpeechAdapter({ request: async request => {
    expect(request.method).toBe('POST')
    expect(request.url.pathname).toBe('/v1/t2a_v2')
    requests.push(JSON.parse(String(request.body)))
    return { status: 200, elapsedMs: 1, headers: { 'content-type': 'application/json' },
      body: new TextEncoder().encode(JSON.stringify({ base_resp: { status_code: 0 },
        data: { status: 2, audio: '00010203' }, extra_info: { audio_length: 1000 } })) }
  } })
  await adapter.execute({
    binding, model, requestId: 'clone-regression', workflowId: 'clone-workflow',
    signal: new AbortController().signal,
    input: { prompt: result.persisted.data.prompt, references: [], parameterState: state },
  })
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ voice_setting: { voice_id: result.voiceId } })
  const persistedBefore = JSON.stringify(state)
  expect(() => assertVoiceResourceScope({ ...binding, credentials: { apiKey: 'test-other-key' } }, result.voiceId)).toThrow(/scope/u)
  publishScopedVoiceResources(binding, [{ ...resource, enabled: false }])
  expect(() => createAudioParameterSchemaRegistry().validateForModel(state, model)).toThrow()
  expect(JSON.stringify(state)).toBe(persistedBefore)
  expect(requests).toHaveLength(1)
}, 90_000)
