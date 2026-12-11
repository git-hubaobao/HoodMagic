import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const fixture = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {useVideoAnnotations} from '/src/renderer/src/components/generation/useVideoAnnotations.ts';
import {assertAudit as check,nextPaint as paint,runRendererAudit,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts';
const source={kind:'asset',assetId:'source'},reference={id:'document',version:1,sourceRevision:'revision'};
const frame=(id,time)=>({id,sourceRevision:'revision',timestamp:time,requestedTimestamp:time,width:640,height:360,durationSeconds:10,previewUrl:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>')});
const object={id:'rectangle',type:'rectangle',color:'#ff0000',width:.01,points:[{x:.1,y:.1},{x:.4,y:.4}]};
const requests=[],errors=[],captures=[],pending=[];let state,fail=false,loaded=false,activeSource=source,context='target',delayCapture=false,descriptionOnly=false;
const api={
 loadVideoAnnotationDocument:async()=>({schemaVersion:2,reference,source,keyframes:[{entryId:'entry-original',frame:frame('original',1),objects:descriptionOnly?[]:[object],description:'用户原说明'}]}),
 captureVideoAnnotationFrame:({timestamp})=>{captures.push(timestamp);return delayCapture?new Promise(resolve=>pending.push({timestamp,resolve})):Promise.resolve(frame('captured-'+timestamp,timestamp))},
 saveVideoAnnotationDocument:async request=>{requests.push(structuredClone(request));if(fail)throw Error('disk failure');return {id:'saved',version:requests.length,sourceRevision:'revision'}}
};
function Fixture(){state=useVideoAnnotations({source:activeSource,reference:loaded?reference:undefined,contextKey:context,api,onError:m=>errors.push(m),twoLevelConfirmation:true});return h('output',null,state.history.present.length);}
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
async function mount(useSaved=false){loaded=useSaved;flushSync(()=>root.render(h(Fixture)));await wait(()=>state&&!state.busy,'session ready');await paint();}
`

const scenarios = [
  {
    name: 'binds a temporary description to the explicitly added current frame and preserves other stable entries',
    label: 'annotation-session-confirm-description',
    body: `
await mount(true);await state.capture(2);await paint();
check(state.history.present.length===1&&state.frame.description==='','Capture created a staged entry or inherited unrelated text');
const firstId=state.frame.entryId;const added=state.addWorking('先写说明\\n明确绑定当前帧');await paint();
check(added.entryId===firstId&&state.history.present.length===2&&state.history.present[0].description==='用户原说明'&&state.history.present[1].description==='先写说明\\n明确绑定当前帧','Explicit Add changed another description or entry identity');
state.select(added.entryId);state.change([object]);const updated=state.addWorking();await paint();
check(updated.entryId===firstId&&updated.description==='先写说明\\n明确绑定当前帧'&&state.history.present.length===2,'Re-add replaced the confirmed description or entry identity');
await state.capture(3);await paint();let invalid=false;try{state.addWorking('invalid\\u0000description')}catch(e){invalid=String(e).includes('annotation_description_invalid')}
check(invalid&&state.history.present.length===2&&state.frame.frame.timestamp===3,'Invalid Add lost the current frame or created a staged entry');
state.cancelWorking();await state.save(undefined);check(requests[0].keyframes[1].entryId===firstId&&requests[0].keyframes[1].description==='先写说明\\n明确绑定当前帧','Save did not read the explicitly confirmed description');
return {addOnly:true,stableEntry:true,reAddPreservesDescription:true,invalidRetained:true,saveSnapshot:true};`,
  },
  {
    name: 'clears a previously saved description-only entry without removing its frame and rejects a brand-new empty frame',
    label: 'annotation-session-clear-description-only',
    body: `
descriptionOnly=true;await mount(true);state.describe('','entry-original');await paint();
await state.save(undefined);check(requests.at(-1).keyframes.length===1&&requests.at(-1).keyframes[0].description===''&&requests.at(-1).keyframes[0].entryId==='entry-original','Clearing a saved description-only frame deleted it');
await state.capture(3);const newEmpty=state.addWorking();let rejected=false;try{await state.save(undefined)}catch(e){rejected=String(e).includes('annotation_entry_empty')}
check(rejected&&requests.length===1,'Brand-new empty confirmed entry bypassed validation');state.remove(newEmpty.entryId);state.remove('entry-original');const cleared=await state.save(undefined);
check(cleared===undefined&&requests.at(-1).keyframes.length===0,'Explicit final frame deletion was not persisted');
return {clearedKeepsFrame:true,newEmptyBlocked:true,explicitDeletion:true};`,
  },
  {
    name: 'applies cross-entry deletion as one staged history transaction with complete undo preimages',
    label: 'annotation-session-batch-delete',
    body: `
await mount(true);await state.capture(3);state.change([object]);const second=state.addWorking();state.describe('第二帧完整说明',second.entryId);await paint();
const before=structuredClone(state.history.present),steps=state.history.past.length;
state.replaceStagedEntries([]);await paint();
check(state.history.present.length===0&&state.history.past.length===steps+1,'Selected entries were deleted in multiple staged transactions');
state.undo();await paint();check(JSON.stringify(state.history.present)===JSON.stringify(before),'One owner undo did not restore every frame, object and description');
state.replaceStagedEntries(state.history.present.map(item=>({...item,description:''})));await paint();
check(state.history.present.length===2&&state.history.present.every(item=>item.objects.length===1),'Batch description clearing removed a frame image');
state.undo();await paint();check(JSON.stringify(state.history.present)===JSON.stringify(before),'Description undo did not restore both fields');
await state.capture(4);state.change([{...object,color:'#ffffff'}]);await paint();const working=structuredClone(state.frame);
state.replaceStagedEntries([]);await paint();check(JSON.stringify(state.frame)===JSON.stringify(working),'Inline batch transaction changed an unconfirmed working frame');
return {oneHistoryStep:true,restoreFullEntries:true,clearKeepsImages:true,workingSeparate:true};`,
  },
  {
    name: 'keeps captured and drawn frames outside the added list and blocks Save until Add',
    label: 'annotation-session-working',
    body: `
await mount();await state.capture(2);await paint();
check(state.frame.description==='','New frame inherited a description');
state.change([object]);await paint();
check(state.history.present.length===0,'Unconfirmed drawing entered the added list');
let rejected=false;try{await state.save(undefined)}catch(e){rejected=String(e).includes('annotation_working_unconfirmed')}
check(rejected&&requests.length===0,'Save persisted unconfirmed working content');
const added=state.addWorking();await paint();
check(added&&state.history.present.length===1&&!state.frame&&requests.length===0,'Add was not a local confirmation');
check(state.history.present[0].description==='','Add inserted a placeholder');
await state.save(undefined);check(requests.length===1&&requests[0].keyframes[0].description==='','Save injected default text');
return {workingExcluded:true,saveBlocked:true,addLocal:true,emptyDescription:true};`,
  },
  {
    name: 'cancels only the current copy, and re-adds into the original stable entry',
    label: 'annotation-session-cancel',
    body: `
await mount(true);state.select('original');await paint();state.change([{...object,color:'#ffffff'}]);
state.cancelWorking();await paint();
check(state.history.present[0].objects[0].color==='#ff0000'&&!state.frame,'Cancel changed the added baseline');
await state.capture(3);state.change([object]);const second=state.addWorking();state.describe('第二帧自己的说明',second.entryId);await paint();
state.select('original');state.change([{...object,color:'#00ff00'}]);state.cancelWorking();await paint();
check(state.history.present.length===2&&state.history.present[1].description==='第二帧自己的说明','Cancel discarded another added frame');
state.select('original');state.change([{...object,color:'#00ff00'}]);state.addWorking();await paint();
check(state.history.present.length===2&&state.history.present[0].entryId==='entry-original'&&state.history.present[0].objects[0].color==='#00ff00','Re-add duplicated an entry or changed its identity');
state.undo();await paint();check(state.history.present[0].objects[0].color==='#ff0000','Session undo did not restore the prior added entry');
return {cancelLocal:true,otherFramesPreserved:true,stableUpsert:true,sessionUndo:true};`,
  },
  {
    name: 'preserves added input on failure, retains last characters, and saves final deletion',
    label: 'annotation-session-retry',
    body: `
await mount(true);state.describe('说明最后字','entry-original');fail=true;
let rejected=false;try{await state.save(undefined)}catch{rejected=true}await paint();
check(rejected&&state.dirty&&state.history.present[0].description==='说明最后字','Failure discarded added input');
fail=false;await state.save(undefined);check(requests.at(-1).keyframes[0].description==='说明最后字','Retry lost the final character');
state.select('original');state.change([{...object,color:'#00ff00'}]);state.cancelWorking();state.remove('entry-original');state.undo();await paint();
check(state.history.present.length===1,'Undo did not restore the deleted entry');
state.redo();const result=await state.save(undefined);check(result===undefined&&requests.at(-1).keyframes.length===0,'Deleting the final entry did not clear the document');
return {retryPreserves:true,lastCharacter:true,deletion:true};`,
  },
  {
    name: 'keeps Add and Save idempotent and resets descriptions for a new source',
    label: 'annotation-session-source',
    body: `
await mount();await state.capture(2);state.change([object]);const first=state.addWorking();const duplicate=state.addWorking();await paint();
check(first&&!duplicate&&state.history.present.length===1,'Repeated Add duplicated the same working entry');
state.describe('仅属于旧来源',first.entryId);await Promise.all([state.save(undefined),state.save(undefined)]);check(requests.length===1,'Concurrent Save wrote two versions');
activeSource={kind:'asset',assetId:'different-source'};context='different-target';flushSync(()=>root.render(h(Fixture)));await paint();
check(state.history.present.length===0&&!state.frame&&!state.dirty,'Source switch retained another source session');
await state.capture(1);await paint();check(state.frame.description===''&&state.frame.entryId!==first.entryId,'New source inherited the previous description or identity');
state.change([object]);state.addWorking();await state.save(undefined);check(requests.at(-1).source.assetId==='different-source'&&requests.at(-1).keyframes[0].description==='','New source save used the old source or instructions');
flushSync(()=>root.render(h(Fixture,{key:'empty-baseline'})));await paint();await state.capture(3);state.change([object]);const temporary=state.addWorking();state.select(temporary.frame.id);state.change([{...object,color:'#00ff00'}]);state.remove(temporary.entryId);await paint();
check(!state.dirty&&!state.frame&&!state.history.present.length,'Deleting an unsaved last entry retained a dirty working copy');
return {duplicateAdd:true,concurrentSave:true,sourceIsolation:true,cleanFinalRemoval:true};`,
  },
  {
    name: 'ignores stale capture completion after a newer frame or source takes ownership',
    label: 'annotation-session-races',
    body: `
await mount();delayCapture=true;const stale=state.capture(4),latest=state.capture(5);pending[1].resolve(frame('latest',5));await latest;pending[0].resolve(frame('stale',4));await stale;await paint();
check(state.frame.frame.id==='latest'&&state.history.present.length===0,'Late capture took ownership or entered added entries');
state.cancelWorking();const oldSourceCapture=state.capture(6);activeSource={kind:'asset',assetId:'new-source'};context='new-source-target';flushSync(()=>root.render(h(Fixture)));await paint();pending[2].resolve(frame('old-source',6));await oldSourceCapture;await paint();
check(!state.frame&&state.history.present.length===0&&!state.busy,'A stale source result contaminated the new session');
return {latestFrameWins:true,sourceOwnership:true};`,
  },
  {
    name: 'does not silently drop an explicitly added empty frame',
    label: 'annotation-session-empty',
    body: `
await mount();await state.capture(2);state.addWorking();await paint();
check(state.history.present.length===1&&state.history.present[0].description==='','Explicit original-frame Add disappeared');
let rejected=false;try{await state.save(undefined)}catch(e){rejected=String(e).includes('annotation_entry_empty')}
check(rejected&&requests.length===0,'Empty staged frame was silently saved or filtered');
state.describe('仅修改这一帧的背景',state.history.present[0].entryId);await state.save(undefined);
check(requests[0].keyframes[0].objects.length===0&&requests[0].keyframes[0].description==='仅修改这一帧的背景','Description-only original frame could not be saved');
return {emptyLocated:true,descriptionOnly:true};`,
  },
]

for (const scenario of scenarios) {
  it(scenario.name, async () => {
    const { result } = await runElectronRendererAudit<Record<string, boolean>>({
      label: scenario.label,
      module: `${fixture}\nrunRendererAudit(async()=>{${scenario.body}});`,
    })
    expect(Object.values(result).every(Boolean)).toBe(true)
  }, 60000)
}
