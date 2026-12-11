import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('delivers clone and design completion after native dismissal only for the captured successful connection', async () => {
  const { result } = await runElectronRendererAudit<{
    cases: string[]
    changes: { modelConfigId: string; scope: string }[]
    creates: number
    unexpected: number
  }>({
    label: 'voice-resource-completion-dismissal',
    graphics: 'warp',
    width: 1200,
    height: 1000,
    timeoutMs: 60_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {ChatAudioVoiceDialog} from '/src/renderer/src/features/chatAudio/ChatAudioVoiceDialog.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let scope='account-A',voices=[],pending,creates=0,unexpected=0,changes=[],cases=[];
const forbidden=async()=>{unexpected++;throw Error('Unexpected provider operation');};
const hold=async(kind,request)=>{
 check(request.expectedScope===scope,'operation scope changed before execution');creates++;
 voices=[{providerConnectionId:'fixture',voiceId:request.voiceId,label:request.label,kind,state:'ready',enabled:true}];
 return new Promise((resolve,reject)=>{pending={resolve:()=>resolve(voices),reject};});
};
const api={
 getVoiceResourceScope:async()=>scope,
 getVoiceCloneRequirements:async()=>({acceptedMimeTypes:['audio/wav'],minDurationSeconds:10,maxDurationSeconds:300,maxBytes:20000000,consentText:'Fixture rights',requiresPrepaidSpeakerId:false,requiresPreviewText:false,notes:[]}),
 listVoiceResources:async()=>voices,
 cloneVoiceResource:request=>hold('cloned',request),
 designVoiceResource:request=>hold('designed',request),
 syncVoiceResources:forbidden,previewVoiceResource:forbidden,deleteRemoteVoiceResource:forbidden,setVoiceResourceEnabled:forbidden,
};
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const dialog=()=>document.querySelector('.chat-audio-voice-dialog');
const button=text=>[...document.querySelectorAll('button')].find(el=>el.textContent.trim()===text);
async function click(el){check(el&&!el.disabled,'click target unavailable');el.scrollIntoView({block:'nearest'});await paint();const r=el.getBoundingClientRect();check(el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),'click occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:r.x+r.width/2,y:r.y+r.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
runRendererAudit(async()=>{
 for(const kind of ['clone','design'])for(const outcome of ['success','stale','failed','unknown']){
  scope='account-A';voices=[];pending=undefined;const before=changes.length;
  root.render(h(ChatAudioVoiceDialog,{key:kind+outcome,api,model:{id:'fixture-model',name:'Fixture speech',supportsVoiceClone:true,supportsVoiceDesign:true},language:'zh',onClose:()=>root.render(null),onChanged:async change=>{changes.push(change);}}));
  await wait(()=>dialog()?.querySelector('.voice-resource-settings')?.getAttribute('aria-busy')==='false'&&!dialog()?.querySelector('[aria-label="新音色名称"]')?.disabled,'dialog ready');
  if(kind==='clone'){
   await fill(dialog().querySelector('[aria-label="新音色名称"]'),kind+' '+outcome);
   await click(dialog().querySelector('[aria-label="确认拥有声音授权并同意提交样本"]'));
   await click(button('选择音频并创建音色'));
  }else{
   await click(dialog().querySelector('details summary'));
   await fill(dialog().querySelector('details input'),kind+' '+outcome);
   await fill(dialog().querySelectorAll('details textarea')[0],'A calm fixture narrator');
   await fill(dialog().querySelectorAll('details textarea')[1],'This text is only a local test.');
   await click(button('创建设计音色'));
  }
  await wait(()=>pending,'provider response held');
  check(changes.length===before,'completion arrived before held response');
  await click(dialog().querySelector('footer button'));
  check(!dialog(),'native Close must unmount before completing response');
  if(outcome==='stale')scope='account-B';
  if(outcome==='failed'||outcome==='unknown')pending.reject(new Error(outcome==='unknown'?'submission_unknown':'creation_failed'));
  else pending.resolve();
  await paint();
  check(changes.length===before+(outcome==='success'?1:0),'dismissed '+kind+' '+outcome+' completion count');
  if(outcome==='success')check(changes.at(-1).modelConfigId==='fixture-model'&&changes.at(-1).scope==='account-A','notification lost captured identity');
  check(!dialog(),'completion reopened dismissed dialog');cases.push(kind+':'+outcome);
 }
 check(unexpected===0,'completion submitted another operation');
 await auditBridge().capture('dismissed-completions-do-not-reopen-dialog');
 root.unmount();return {cases,changes,creates,unexpected};
});`,
  })
  expect(result.cases).toEqual(['clone:success', 'clone:stale', 'clone:failed', 'clone:unknown',
    'design:success', 'design:stale', 'design:failed', 'design:unknown'])
  expect(result.changes).toEqual([
    { modelConfigId: 'fixture-model', scope: 'account-A' },
    { modelConfigId: 'fixture-model', scope: 'account-A' },
  ])
  expect(result.creates).toBe(8)
  expect(result.unexpected).toBe(0)
}, 90_000)
