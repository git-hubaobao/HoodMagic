import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {GoogleImageVideoPicker} from '/src/renderer/src/components/generation/GoogleImageVideoPicker.tsx';
import {runRendererAudit,assertAudit as check,nextPaint as paint,clickAudit,auditButton,setAuditValue,waitForAudit,auditBridge} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');document.body.append(host);host.style.cssText='padding:16px;max-width:600px;max-height:100vh;overflow:auto';const root=createRoot(host);
const receipt='37f8e64e-0121-43d1-adef-427e912f02ed',file={receiptId:receipt,kind:'file',label:'Isolated local video',status:'ready',expiresAt:'2099-01-01T00:00:00Z'};
let selected,current='model',complete;const state={reads:0,attach:0,upload:0,uploadIds:[],query:0,deletes:0,selected:[],checks:{}};
const api={listGoogleImageVideoInputs:async()=>{state.reads++;return [file]},attachGoogleImageYoutube:async input=>{state.attach++;check(input.confirmed&&input.url.includes('youtube'),'Explicit source missing');return {receiptId:receipt,kind:'youtube',label:'YouTube fixture',status:'ready'}},uploadGoogleImageVideo:async input=>{state.upload++;state.uploadIds.push(input.requestId);return {...file,status:'submission_unknown'}},queryGoogleImageVideoInput:async()=>{state.query++;return await new Promise(resolve=>{complete=resolve})},deleteGoogleImageVideoInput:async()=>{state.deletes++},cancelGoogleImageVideoUpload:async()=>{}};
const render=()=>flushSync(()=>root.render(h(GoogleImageVideoPicker,{api,modelConfigId:current,value:selected,chinese:false,onChange:value=>{selected=value;state.selected.push(value);render()}})));
runRendererAudit(async()=>{
 render();await paint();check(state.reads+state.attach+state.upload+state.query===0,'Mount triggered I/O');state.checks.explicitOnly=true;
 await setAuditValue(host.querySelector('input[type=url]'),'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
 check(auditButton('Save this YouTube reference (offline)').disabled,'Missing source consent');
 await clickAudit(host.querySelector('input[type=checkbox]'));await clickAudit(auditButton('Save this YouTube reference (offline)'));
 await waitForAudit(()=>selected===receipt,'opaque video selection');check(state.attach===1&&state.upload===0,'Unexpected upload');state.checks.opaqueSelection=true;
 await clickAudit(auditButton('Read local receipts (offline)'));await waitForAudit(()=>host.textContent.includes('Isolated local video'),'local receipt');
 const panel=host.querySelector('.native-video-source');check(getComputedStyle(panel).color==='rgb(245, 245, 245)','Application theme contrast missing');check(panel.scrollWidth<=panel.clientWidth+1,'Video controls overflow their panel');state.checks.themedLayout=true;
 await auditBridge().capture('google-native-video-input-explicit-source');
 host.style.maxWidth='360px';await paint();check(panel.scrollWidth<=panel.clientWidth+1,'Narrow video controls overflow');await auditBridge().capture('google-native-video-input-narrow');
 const fileInput=host.querySelector('input[type=file]'),transfer=new DataTransfer();transfer.items.add(new File(['isolated fixture'], 'fixture.mp4',{type:'video/mp4'}));fileInput.files=transfer.files;fileInput.dispatchEvent(new Event('change',{bubbles:true}));await paint();
 await clickAudit(auditButton('Upload selected video to Google (online)'));await waitForAudit(()=>state.upload===1&&!auditButton('Upload selected video to Google (online)').disabled,'first unknown upload receipt');
 check(selected===undefined,'Unknown file remained selected as ready');
 await clickAudit(auditButton('Upload selected video to Google (online)'));await waitForAudit(()=>state.upload===2,'same file receipt reuse');check(state.uploadIds[0]===state.uploadIds[1],'Unknown upload created a new submission identity');state.checks.unknownReusesReceipt=true;
 await clickAudit(auditButton('Query receipt (online, never resubmit)'));await waitForAudit(()=>complete,'delayed query');
 const count=state.selected.length;current='other-model';render();complete(file);await paint();await paint();
 check(state.selected.length===count&&!host.textContent.includes('Isolated local video'),'Late account result changed the new model');state.checks.staleIgnored=true;
 root.unmount();return state;
});
`
it('requires explicit source actions and ignores late model-scoped video receipts in Electron', async () => {
  const { result } = await runElectronRendererAudit<{
    checks: Record<string, boolean>
    upload: number
    deletes: number
  }>({ label: 'google-native-video-input', module, width: 1100, height: 1150, timeoutMs: 30000 })
  expect(result.checks).toEqual({
    explicitOnly: true,
    opaqueSelection: true,
    themedLayout: true,
    unknownReusesReceipt: true,
    staleIgnored: true,
  })
  expect(result.upload).toBe(2)
  expect(result.deletes).toBe(0)
}, 45000)
