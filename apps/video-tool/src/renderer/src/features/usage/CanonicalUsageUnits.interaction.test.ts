import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CanonicalUsagePanel} from '/src/renderer/src/features/usage/CanonicalUsagePanel.tsx';
import {resolveSettingsSection} from '/src/renderer/src/views/SettingsView.tsx';
import {usageFixtureRecord as row,usageFixtureMetric as metric} from '/src/shared/usage/canonicalUsageFixtures.ts';
import {summarizeCanonicalUsage} from '/src/shared/usage/canonicalUsage.ts';
import {auditBridge,assertAudit as check,waitForAudit as wait,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const records=[
row('images',{mediaKind:'image',outputs:[0,1].map(outputIndex=>({outputIndex,state:'saved',width:1536,height:2048,format:'png'})),metrics:[metric('total_tokens',99999)]}),
row('video',{mediaKind:'video',outputs:[{outputIndex:0,state:'saved',width:720,height:1280,durationSeconds:5.04,format:'mp4'}]}),
row('audio',{mediaKind:'audio',outputs:[{outputIndex:0,state:'saved',durationSeconds:12,format:'mp3'}]}),
row('failed',{mediaKind:'image',status:'failed',outputs:[]}),
row('pending',{mediaKind:'video',status:'running',outputs:[]})];
const host=document.createElement('main');host.className='canonical-usage-page';document.body.append(host);const root=createRoot(host);
const api={async queryGenerationHistory(){return{items:records,summary:summarizeCanonicalUsage(records.map(({outputs,...record})=>record)),revision:1}},onCanonicalUsageChanged(){return()=>{}}};
runRendererAudit(async()=>{check(resolveSettingsSection('usage')==='tasks','Legacy usage route remains reachable');const captures=[];
for(const state of [{language:'zh',theme:'dark',width:1440,height:900,zoom:1},{language:'en',theme:'light',width:1024,height:768,zoom:1.25},{language:'zh',theme:'light',width:1024,height:768,zoom:1.5}]){
await auditBridge().viewport(state);document.documentElement.dataset.theme=state.theme;flushSync(()=>root.render(h(CanonicalUsagePanel,{api,language:state.language,mode:'usage'})));
await wait(()=>host.querySelectorAll('[data-attempt-id]').length===5,'Task rows');await paint();
check(host.querySelector('h2').textContent===(state.language==='zh'?'任务':'Tasks'),'Legacy intent exposed usage page');
check(!/Token|计量|Measurement|99,999/.test(host.textContent),'Metering remains visible');
check(!host.querySelector('.canonical-usage-scorecards')&&!host.querySelector('[data-evidence]'),'Usage-specific UI remains');
const summary=id=>host.querySelector('[data-attempt-id="'+id+'"] .canonical-task-output-summary').textContent;
check(summary('images').includes('1536×2048 · PNG')&&summary('images').startsWith('2 '),'Actual image output missing');
check(summary('video').includes('5.04')&&summary('video').includes('720×1280 · MP4'),'Actual video output missing');
check(summary('audio').includes('12')&&summary('audio').includes('MP3'),'Actual audio output missing');
check(!summary('failed').includes('0')&&!summary('pending').includes('0'),'Absent result became fake zero');
check(document.documentElement.scrollWidth<=innerWidth+1,'Task page horizontal overflow');
captures.push(await auditBridge().capture('tasks-output-'+state.language+'-'+state.theme+'-'+Math.round(state.zoom*100)));
}
root.unmount();return {states:3,legacyRedirect:true,actualOutputs:true,noMetering:true,captures};});
`
describe('task page replaces usage UI',()=>{
  it('shows actual outputs with legacy redirect across bilingual themes and 125/150 percent application zoom',async()=>{
    const {result}=await runElectronRendererAudit({label:'tasks-output-summary',module,width:1440,height:900,graphics:'warp'})
    expect(result).toMatchObject({states:3,legacyRedirect:true,actualOutputs:true,noMetering:true})
  },90000)
})
