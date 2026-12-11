import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps clone source identity across reorder but requires fresh consent after source loss or account changes', async () => {
  const { result } = await runElectronRendererAudit<{ calls: number; identity: boolean; consentInvalidated: boolean }>({
    label: 'voice-clone-source-identity', width: 1000, height: 900, graphics: 'warp', timeoutMs: 60_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {VoiceCloneForm} from '/src/renderer/src/components/settings/VoiceCloneForm.tsx';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const a={label:'Sample A',source:{kind:'asset',assetId:'A',contentHash:'a'.repeat(64)}};
const b={label:'Sample B',source:{kind:'asset',assetId:'B',contentHash:'b'.repeat(64)}};
let calls=0,last,scope='account-A',sources=[a,b];
const api={
 getVoiceCloneRequirements:async()=>({acceptedMimeTypes:['audio/wav'],minDurationSeconds:10,maxDurationSeconds:300,maxBytes:20000000,consentText:'中文授权',notes:['中文说明'],localizedText:{en:{consentText:'English consent',notes:['English notes']}},requiresPrepaidSpeakerId:false,requiresPreviewText:false}),
 cloneVoiceResource:async request=>{calls++;last=request;return [];}
};
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const show=()=>root.render(h(VoiceCloneForm,{api,modelId:'model',scope,busy:false,language:'en',sources,perform:async operation=>{await operation();}}));
const select=()=>document.querySelector('[aria-label="Voice sample source"]');
const consent=()=>document.querySelector('[aria-label="Confirm voice rights and sample submission"]');
const button=()=>[...document.querySelectorAll('.voice-clone-form button')].find(el=>el.textContent.includes('create voice')||el.textContent.includes('Create voice'));
show();
runRendererAudit(async()=>{
 await wait(()=>consent(),'clone requirements');
 check(document.body.textContent.includes('Formats: WAV')&&document.body.textContent.includes('I have permission to use this voice')&&!document.body.textContent.includes('English notes')&&!document.body.textContent.includes('中文说明'),'compact localized format and consent without tutorial notes');
 await fill(document.querySelector('[aria-label="New voice name"]'),'Narrator');
 select().click();await paint();const option=[...document.querySelectorAll('[role="option"]')].find(el=>el.textContent.includes('Sample A'));check(option,'sample option');option.click();await paint();
 consent().click();await paint();check(!button().disabled,'explicit consent enables clone');
 sources=[b,a];show();await paint();
 check(select().textContent.includes('Sample A')&&!button().disabled,'reorder changed selected identity');
 button().click();await wait(()=>calls===1,'one clone');
 check(last.source.assetId==='A'&&last.source.contentHash===a.source.contentHash,'clone source identity');
 sources=[b];show();await paint();
 check(button().disabled&&document.body.textContent.includes('Selected sample unavailable'),'missing source remains unavailable');
 sources=[b,a];show();await paint();
 check(!consent().checked&&button().disabled,'source restoration must not restore consent');
 consent().click();await paint();check(!button().disabled,'fresh consent enables clone');
 scope='account-B';show();await paint();
 check(!consent().checked&&button().disabled,'account scope change must invalidate consent');
 check(calls===1,'rerender must never create');
 root.unmount();return {calls,identity:true,consentInvalidated:true};
});`,
  })
  expect(result).toEqual({ calls: 1, identity: true, consentInvalidated: true })
}, 90_000)
