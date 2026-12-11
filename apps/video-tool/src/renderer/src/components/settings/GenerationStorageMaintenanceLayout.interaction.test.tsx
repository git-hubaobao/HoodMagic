import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {GenerationStorageMaintenanceSettingsPanel} from '/src/renderer/src/components/settings/GenerationStorageMaintenanceSettingsPanel.tsx';
import {getCopy} from '/src/renderer/src/i18n/index.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,setAuditValue as fill,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
let calls=[],toasts=[],errors=[],failVerify=false;const snapshot={available:true,storage:{schemaVersion:1,databaseBytes:2048,counts:{runs:1}},backups:[{backupId:'backup',bytes:2048,createdAt:'2026-10-10T00:00:00Z'}],orphanPlans:[{planId:'plan',root:'generated_results',candidateCount:2}]};
const api={async getGenerationStorageMaintenanceSnapshot(){return snapshot},async createGenerationStorageBackup(request){calls.push(['backup',request]);return{backupId:'backup'}},async verifyActiveGenerationStorage(){calls.push(['verify']);if(failVerify)throw Error('fixture failure');return{bytes:2048,schemaVersion:1}},async importGenerationStorageBackup(request){calls.push(['import',request])},async markGenerationStorageOrphans(request){calls.push(['mark',request]);return{planId:'plan'}},async sweepGenerationStorageOrphans(request){calls.push(['sweep',request])}};
window.confirm=()=>true;const host=document.createElement('main');host.className='settings-content';host.style.cssText='width:min(760px,calc(100vw - 64px));margin:24px auto';document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{
 for(const entry of [{language:'zh',theme:'dark',width:1440,zoom:1},{language:'en',theme:'light',width:1024,zoom:1.25}]){
 await auditBridge().viewport({width:entry.width,height:entry.width===1440?900:768,zoom:entry.zoom});document.documentElement.dataset.theme=entry.theme;
 const t=getCopy(entry.language).storage.generationMaintenance;flushSync(()=>root.render(h(GenerationStorageMaintenanceSettingsPanel,{api,language:entry.language,onError:error=>errors.push(error),onToast:message=>toasts.push(message)})));await wait(()=>[...host.querySelectorAll('button')].some(item=>item.textContent.includes(t.verify)&&!item.disabled),'maintenance ready');
 const actionGroups=host.querySelectorAll('.generation-maintenance-actions');check(actionGroups.length===4,'Maintenance business layouts are absent');
 const initial=[...actionGroups[0].querySelectorAll('button')].map(item=>item.getBoundingClientRect());check(initial[1].left-initial[0].right>=8||initial[1].top-initial[0].bottom>=8,'Maintenance buttons touch');
 check(host.scrollWidth<=host.clientWidth+1,'Maintenance layout overflows');
 for(const group of actionGroups){const style=getComputedStyle(group);check(parseFloat(style.columnGap)>=8&&parseFloat(style.rowGap)>=8,'Action spacing too small')}
 const buttons=[...host.querySelectorAll('button')];await click(buttons.find(item=>item.textContent.includes(t.createBackup)));await click(buttons.find(item=>item.textContent.includes(t.verify)));
 check(host.querySelector('dl[aria-label] dd')?.textContent.includes('2'),'Verification result data was discarded');
 await fill(host.querySelectorAll('[aria-haspopup=listbox]')[0],'backup');await click(buttons.find(item=>item.textContent.includes(t.importBackup)));
 await fill(host.querySelectorAll('[aria-haspopup=listbox]')[1],'local_assets');await click(buttons.find(item=>item.textContent.includes(t.markOrphans)));
 await fill(host.querySelectorAll('[aria-haspopup=listbox]')[2],'plan');await click(buttons.find(item=>item.textContent.includes(t.sweepOrphans)));await paint();
 await auditBridge().capture('maintenance-'+entry.language+'-'+entry.theme+'-'+Math.round(entry.zoom*100));
 }
 check(calls.filter(item=>item[0]==='mark').every(item=>item[1].root==='local_assets'),'Wrong maintenance root');check(calls.filter(item=>item[0]==='sweep').every(item=>item[1].planId==='plan'),'Wrong maintenance plan');
 failVerify=true;await click([...host.querySelectorAll('button')].find(item=>item.textContent.includes(getCopy('en').storage.generationMaintenance.verify)));check(toasts.length===0&&errors.length===1,'Maintenance failure-only notifications broken');
 return {layouts:2,actions:calls.length,scope:true,failureOnlyFeedback:true};
});
`

it('spaces maintenance fields and actions at normal/narrow sizes without changing operation targets', async () => {
  const { result } = await runElectronRendererAudit({ label: 'maintenance-layout-repair', module, graphics: 'warp' })
  expect(result).toEqual({ layouts: 2, actions: 11, scope: true, failureOnlyFeedback: true })
}, 90_000)
