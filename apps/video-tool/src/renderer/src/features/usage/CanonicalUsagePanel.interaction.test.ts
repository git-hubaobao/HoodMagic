import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// Production tasks panel + safe read DTO fixtures. Run serially with the appointed UI auditor.
const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {CanonicalUsagePanel} from '/src/renderer/src/features/usage/CanonicalUsagePanel.tsx';
import {usageFixtureRecord as makeRecord} from '/src/shared/usage/canonicalUsageFixtures.ts';
import {emptyCanonicalUsageSummary} from '/src/shared/usage/canonicalUsage.ts';
import {auditBridge,assertAudit as check,waitForAudit as wait,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('main');host.className='canonical-usage-page';document.body.append(host);const root=createRoot(host);
const owner={kind:'chat',workspaceItemId:'chat-A',messageId:'message-A'};
const make=(attemptId,runId,status='succeeded')=>makeRecord(attemptId,{owner,runId,logicalTaskId:'message-A',mediaKind:'audio',status});
const current=make('attempt-A','run-A'),older=make('attempt-old','run-old','failed'),late=make('attempt-late','run-late');
const other=makeRecord('other-page-record',{owner:{...owner,messageId:'other-message'},logicalTaskId:'other-message'});
const reads=[],queries=[],listeners=new Set(),sourceLocations=[];let releaseLate,revision=1;
const detail=record=>({record:{...record,observationSequence:revision},prompt:'Historical '+record.runId,parameters:[{key:'duration',value:5},{key:'speed',value:1.25},{key:'format',value:'mp3'}],outputs:[{outputIndex:0,state:record.status==='failed'?'save_failed':'saved',durationSeconds:4.75,sampleRate:24000}],error:record.status==='failed'?{code:'audio_result_save_failed',recoveryAvailable:true}:undefined,attempts:[current,older],attemptsTruncated:false});
const api={
 async queryGenerationHistory(query){queries.push(query);return{revision,items:[other],summary:{...emptyCanonicalUsageSummary(),totalAttempts:40}};},
 async locateGenerationSource(id){sourceLocations.push(id);return{available:true,owner,runId:id==='attempt-old'?'run-old':'run-A'};},
 async readGenerationTaskDetails(target){reads.push(target);if(target.runId==='run-late')await new Promise(resolve=>releaseLate=resolve);
  const record=target.runId==='run-late'?late:target.runId==='run-A'||target.attemptId==='attempt-A'?current:target.runId==='run-old'||target.attemptId==='attempt-old'?older:undefined;
  if(!record||target.workspaceItemId!=='chat-A')throw new Error('Exact source unavailable');return detail(record);},
 onCanonicalUsageChanged(listener){listeners.add(listener);return()=>listeners.delete(listener);}
};
const render=(target,language='en')=>flushSync(()=>root.render(h(CanonicalUsagePanel,{api,mode:'tasks',language,initialTarget:target,workspaceItems:[{id:'chat-A',title:'Original Chat',kind:'chat'}],onLocateSource:async id=>{await api.locateGenerationSource(id);}})));
const click=async element=>{check(element,'Missing historical control');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'History control occluded');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint();};
const route=target=>window.dispatchEvent(new CustomEvent('hoodmagic:open-task-history',{detail:target}));
const shown=id=>host.querySelector('[data-task-details-attempt="'+id+'"]');
runRendererAudit(async()=>{
 document.documentElement.dataset.theme='dark';
 render({workspaceItemId:'chat-A',runId:'run-A',requestId:'first'});
 const initial=await wait(()=>shown('attempt-A'),'out-of-page exact task');
 await wait(()=>document.activeElement?.dataset.attemptId==='attempt-A','history focus');
 check(!host.querySelector('.canonical-task-location'),'Task location displayed a success notice');
 check(initial.textContent.includes('Historical run-A')&&initial.textContent.includes('Requested duration')&&initial.textContent.includes('Actual duration')&&initial.textContent.includes('4.75 s'),'Removed message details are not readable in actual tasks mode');
 check(queries.some(q=>q.workspaceItemId==='chat-A')&&reads[0].runId==='run-A','Task route did not apply source owner/run');
 await auditBridge().capture('canonical-history-exact-run-and-readonly-facts');
 await click([...initial.querySelectorAll('.canonical-task-attempts button')].find(button=>!button.hasAttribute('aria-current')));
 const old=await wait(()=>shown('attempt-old'),'selected older attempt');
 check(old.textContent.includes('Historical run-old')&&old.textContent.includes('Local saving failed'),'Older attempt retargeted or saving error hidden');
 const locate=[...host.querySelectorAll('[data-attempt-id="attempt-old"] button')].find(button=>button.textContent==='Return to source');
 await click(locate);check(sourceLocations.join(',')==='attempt-old','Source location used a different attempt');
 route({workspaceItemId:'chat-A',runId:'run-late'});await wait(()=>releaseLate,'deferred detail request');
 route({workspaceItemId:'chat-A',runId:'run-A'});await wait(()=>shown('attempt-A'),'new route before stale response');releaseLate();await paint();await paint();
 check(shown('attempt-A')&&!shown('attempt-late'),'Old async detail overwrote new route');
 const before=reads.length;revision++;for(const listener of listeners)listener();
 await wait(()=>reads.length>before&&shown('attempt-A'),'refresh reads exact target');
 render({workspaceItemId:'chat-A',runId:'run-A',requestId:'chinese'},'zh');document.documentElement.dataset.theme='light';
 await wait(()=>shown('attempt-A')?.textContent.includes('请求参数'),'Chinese details');await auditBridge().capture('canonical-history-zh-light');
 route({workspaceItemId:'chat-A',runId:'missing-old-run'});
 await wait(()=>host.querySelector('.canonical-task-location')?.textContent.includes('无法读取指定任务记录'),'missing exact source feedback');
 check(!shown('attempt-A')&&!shown('attempt-old'),'Missing route silently displayed another task');
 flushSync(()=>root.unmount());await paint();check(listeners.size===0,'Canonical usage subscription leaked');
 return{exactOutOfPage:true,olderAttempt:true,staleIgnored:true,missingDoesNotSubstitute:true,listenerCount:listeners.size,readCount:reads.length,sourceLocations};
});
`

describe('actual Canonical tasks history exact target and read-only details', () => {
  it('locates pagination-external runs, switches precise attempts, ignores old callbacks and cleans subscriptions', async () => {
    const { result } = await runElectronRendererAudit<{
      exactOutOfPage: boolean
      olderAttempt: boolean
      staleIgnored: boolean
      missingDoesNotSubstitute: boolean
      listenerCount: number
    }>({
      label: 'canonical-history-target-details',
      module,
      width: 1264,
      height: 781,
      graphics: 'warp',
      evidenceDirectory: 'ui-optimization',
    })
    expect(result).toMatchObject({
      exactOutOfPage: true,
      olderAttempt: true,
      staleIgnored: true,
      missingDoesNotSubstitute: true,
      listenerCount: 0,
    })
  }, 75_000)
})
