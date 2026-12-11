import { expect,it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
const module=`
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {GoogleGroundedImagePanel} from '/src/renderer/src/components/settings/GoogleGroundedImagePanel.tsx';
import {runRendererAudit,assertAudit as check,nextPaint as paint,clickAudit,auditButton,setAuditValue,waitForAudit,auditBridge} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');document.body.append(host);host.style.cssText='padding:16px;font-family:sans-serif;max-width:900px';const root=createRoot(host);
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aNGQAAAAASUVORK5CYII=';
const result={resultId:'result-1',expiresAt:Date.now()+900000,imageDataUrl:'data:image/png;base64,'+png,text:'Original grounded result',suggestionsHtml:'<div><a href="https://www.google.com/search?q=bird">Google Search: bird</a></div>',citations:[{url:'https://example.com/bird',title:'Source bird'}]};
const state={remote:0,reads:0,ack:0,saves:0,release:0,opened:[],checks:{}};
let complete;const api={
 listGoogleGroundedImageModels:async()=>{state.reads++;return [{id:'model',label:'Gemini reviewed fixture'}]},
 prepareGoogleGroundedImage:async()=>({contextId:'context'}),
 generateGoogleGroundedImage:async input=>{state.remote++;check(input.confirmed&&input.prompt==='Only this prompt','Missing explicit prompt consent');if(state.remote===2)return await new Promise(resolve=>{complete=resolve});return result},
 acknowledgeGoogleGroundedImage:async()=>{state.ack++},
 saveGoogleGroundedImage:async()=>{state.saves++;check(state.ack>0,'Saved before image display');return {saved:true}},
 releaseGoogleGroundedImage:async()=>{state.release++},
 openGoogleGroundedImageSource:async input=>{state.opened.push(input.url)},
};
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(GoogleGroundedImagePanel,{api,chinese:false})));await paint();host.querySelector('details').open=true;await paint();
 check(state.remote===0&&state.reads===0,'Opening preview triggered a request');state.checks.explicitOnly=true;
 await clickAudit(auditButton('Read eligible connections'));await waitForAudit(()=>host.querySelector('option[value=model]'),'models');
 await setAuditValue(host.querySelector('select'),'model');await setAuditValue(host.querySelector('textarea'),'Only this prompt');
 check(auditButton('Request one transient image').disabled,'Consent missing');await clickAudit(host.querySelector('input[type=checkbox]'));await clickAudit(auditButton('Request one transient image'));
 await waitForAudit(()=>state.ack>0&&host.querySelector('img'),'displayed result');
 const suggestions=host.querySelector('[aria-label="Google Search suggestions"]');
 check(suggestions.shadowRoot.textContent.includes('Google Search: bird')&&host.textContent.includes('Original grounded result'),'Original attribution absent');state.checks.attributionPaired=true;
 check(state.saves===0&&state.opened.length===0,'Automatic save or link request');state.checks.noAutomaticPersistence=true;
 await clickAudit(suggestions.shadowRoot.querySelector('a'));await waitForAudit(()=>state.opened.length===1,'explicit source open');
 check(state.opened[0]==='https://www.google.com/search?q=bird','Source changed');
 await clickAudit(auditButton('Manually save this image file'));await waitForAudit(()=>auditButton('Manually save this image file').disabled,'single save');check(state.saves===1,'Repeated save');state.checks.manualSingleFile=true;
 await auditBridge().capture('google-grounded-transient-attributed-result');
 await clickAudit(auditButton('Close transient result'));await waitForAudit(()=>!host.querySelector('img'),'released preview');check(state.release===1,'Content handle not released');
 await setAuditValue(host.querySelector('textarea'),'Only this prompt');await clickAudit(host.querySelector('input[type=checkbox]'));await clickAudit(auditButton('Request one transient image'));
 await waitForAudit(()=>complete,'late response fixture');await clickAudit(auditButton('Close transient result'));complete(result);await paint();await paint();
 check(!host.querySelector('img'),'Late result repopulated a closed preview');state.checks.staleResultIgnored=true;
 return state;
});
`
it('keeps grounded images transient and preserves original attribution in isolated Electron',async()=>{
 const {result}=await runElectronRendererAudit<{checks:Record<string,boolean>;remote:number;saves:number}>({label:'google-grounded-transient',module,width:1100,height:1250,timeoutMs:30000})
 expect(result.checks).toEqual({explicitOnly:true,attributionPaired:true,noAutomaticPersistence:true,manualSingleFile:true,staleResultIgnored:true});expect(result.remote).toBe(2);expect(result.saves).toBe(1)
},45000)
