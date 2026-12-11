import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps voice creation scoped and requires explicit preview and remote-delete actions', async () => {
  const { result } = await runElectronRendererAudit<{ scoped: boolean; created: number; previews: number; deletes: number }>({
    label: 'provider-workspace-voice-lifecycle',
    width: 1100, height: 900, graphics: 'warp', timeoutMs: 60_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {ChatAudioVoiceDialog} from '/src/renderer/src/features/chatAudio/ChatAudioVoiceDialog.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
let scope='account-A', created=0, previews=0, deletes=0, voices=[];
const api={
 getVoiceCloneRequirements:async()=>({acceptedMimeTypes:['audio/wav'],minDurationSeconds:10,maxDurationSeconds:300,maxBytes:20000000,consentText:'我有权使用此声音',requiresPrepaidSpeakerId:false,requiresPreviewText:false,notes:[]}),
 getVoiceResourceScope:async()=>scope,
 listVoiceResources:async()=>voices,
 syncVoiceResources:async()=>voices,
 setVoiceResourceEnabled:async()=>voices,
 cloneVoiceResource:async request=>{check(request.expectedScope===scope&&request.consentConfirmed===true,'scope or consent changed');created++;voices=[{providerConnectionId:'fixture',voiceId:request.voiceId,label:request.label,kind:'cloned',state:'ready',enabled:true,previewAvailable:true,canDeleteRemote:true}];return voices;},
 designVoiceResource:async()=>{throw new Error('Design must not run implicitly')},
 previewVoiceResource:async request=>{check(request.expectedScope===scope,'preview scope changed');previews++;return {mimeType:'audio/wav',dataBase64:'UklGRiQAAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQAAAAA='};},
 deleteRemoteVoiceResource:async request=>{check(request.expectedScope===scope&&request.confirmed===true,'deletion must capture scope and confirmation');deletes++;voices=[];return voices;}
};
const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
const show=key=>root.render(h(ChatAudioVoiceDialog,{key,api,model:{id:'model',name:'Fixture voice',supportsVoiceClone:true},language:'zh',onClose:()=>root.render(null),onChanged:async()=>{}}));
const button=text=>[...document.querySelectorAll('button')].find(item=>item.textContent===text);
async function click(element){check(element&&!element.disabled,'click target unavailable');element.scrollIntoView({block:'nearest'});await paint();const box=element.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:box.x+box.width/2,y:box.y+box.height/2,...(type==='mouseMove'?{}:{button:'left'})});await paint();}
show('first');
runRendererAudit(async()=>{
 await wait(()=>document.querySelector('[aria-label="新音色名称"]')&&!document.querySelector('.voice-resource-settings').getAttribute('aria-busy').includes('true'),'voice manager');
 check(created===0&&previews===0&&deletes===0,'opening must not create or audition');
 await fill(document.querySelector('[aria-label="新音色名称"]'),'Scoped narrator');
 await click(document.querySelector('[aria-label="确认拥有声音授权并同意提交样本"]'));
 scope='account-B';
 await click(button('选择音频并创建音色'));
 await wait(()=>document.body.textContent.includes('音色操作未完成'),'stale connection blocked');
 check(created===0,'stale connection must never create');
 show('second');
 await wait(()=>document.querySelector('[aria-label="新音色名称"]')?.value===''&&document.querySelector('.voice-resource-settings')?.getAttribute('aria-busy')==='false','fresh scope');
 await fill(document.querySelector('[aria-label="新音色名称"]'),'Scoped narrator');
 await click(document.querySelector('[aria-label="确认拥有声音授权并同意提交样本"]'));
 await click(button('选择音频并创建音色'));
 await wait(()=>document.body.textContent.includes('Scoped narrator · 复刻音色'),'clone created');
 check(created===1&&previews===0&&deletes===0,'clone must not trigger TTS or preview');
 await click(button('播放已有样本'));
 await wait(()=>Boolean(document.querySelector('audio[aria-label="已有音色样本"]')),'existing sample');
 check(previews===1&&document.querySelector('audio').src.startsWith('blob:'),'preview must use bounded existing sample');
 await click(button('删除服务端音色…'));check(deletes===0,'opening delete confirmation is not deletion');
 await click(button('取消删除'));check(deletes===0,'cancel must not delete');
 await click(button('删除服务端音色…'));await click(button('确认永久删除服务端音色'));
 await wait(()=>deletes===1&&!document.querySelector('.voice-resource-delete-confirm'),'confirmed deletion');
 await auditBridge().capture('scoped-lifecycle');
 return {scoped:created===1,created,previews,deletes};
});`,
  })
  expect(result).toEqual({ scoped: true, created: 1, previews: 1, deletes: 1 })
}, 90_000)
