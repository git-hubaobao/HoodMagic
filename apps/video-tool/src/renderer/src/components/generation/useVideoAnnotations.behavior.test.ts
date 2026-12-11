import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps synchronous frame edits, target-save retries and capture races independent of React render timing', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'video-annotation-hook-state',
    width: 900,
    height: 700,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {useVideoAnnotations} from '/src/renderer/src/components/generation/useVideoAnnotations.ts';
import {assertAudit as check,nextPaint as paint,runRendererAudit,waitForAudit as wait} from '/src/test-support/rendererAuditClient.ts';
const source={kind:'asset',assetId:'fixed-source'},reference={id:'legacy-document',version:1,sourceRevision:'revision'};
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"/>');
const frame=(id,time)=>({id,sourceRevision:'revision',timestamp:time,requestedTimestamp:time,width:640,height:360,durationSeconds:10,previewUrl:image});
const object={id:'rectangle',type:'rectangle',color:'#ff0000',width:.01,points:[{x:.1,y:.1},{x:.4,y:.4}]};
const requests=[],captures=[],errors=[];let state,fail=false,captureMode='normal',pending=[];
const api={
 loadVideoAnnotationDocument:async()=>({schemaVersion:1,reference,source,keyframes:[{frame:frame('old-frame',1.25),objects:[object]}]}),
 saveVideoAnnotationDocument:async request=>{requests.push(JSON.parse(JSON.stringify(request)));if(fail)throw Error('disk failure');return {id:'saved',version:requests.length,sourceRevision:'revision'}},
 captureVideoAnnotationFrame:request=>{captures.push(request);if(captureMode==='fail')return Promise.reject(Error('source unavailable'));if(captureMode==='delay')return new Promise(resolve=>pending.push({request,resolve}));return Promise.resolve({...frame('captured-'+captures.length,Math.round(request.timestamp*10)/10),requestedTimestamp:request.timestamp})}
};
function Fixture({documentRef}){state=useVideoAnnotations({source,reference:documentRef,contextKey:'fixed-target',api,chinese:false,onError:m=>errors.push(m)});return h('output',null,state.history.present.length);}
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(Fixture,{documentRef:reference})));await wait(()=>state&&!state.busy&&state.history.present.length===1,'legacy load');
 check(requests.length===0&&captures.length===0,'Opening a legacy document wrote data');
 check(state.frame.description===''&&state.frame.entryId==='frame-old-frame','Legacy identity and description projection mismatch');
 await state.save(undefined);
 check(requests.length===1&&requests[0].keyframes[0].entryId==='frame-old-frame','Explicit first Save did not publish the loaded document to its target');
 const entryId=state.frame.entryId;
 state.describe('last description character');
 state.change([{...object,color:'#00ff00'}]);
 await state.save(undefined);
 check(requests.at(-1).keyframes[0].description==='last description character'&&requests.at(-1).keyframes[0].objects[0].color==='#00ff00','Same-event Save lost committed input');
 check(requests.at(-1).keyframes[0].entryId===entryId,'Entry identity changed during edits');
 const count=requests.length;await state.save(undefined);
 check(requests.length===count,'Unchanged retry created another document version');
 fail=true;state.describe('retry content');let rejected=false;try{await state.save(undefined)}catch{rejected=true}
 check(rejected,'Save failure was treated as success');await paint();check(state.dirty,'Save failure discarded dirty input');fail=false;await state.save(undefined);
 check(requests.at(-1).keyframes[0].description==='retry content','Retry discarded current text');
 state.remove('old-frame');state.undo();await paint();check(state.frame?.frame.id==='old-frame','Undo of final deletion did not restore the active frame');state.redo();const empty=await state.save(undefined);
 check(empty===undefined&&requests.at(-1).keyframes.length===0,'Last-frame deletion did not save or clear the ref');
 await state.capture(2.341);await paint();const existing=state.frame.frame.id;state.describe('description only');
 const same=await state.capture(2.349);await paint();
 check(same.id===existing&&state.history.present.length===1&&state.frame.description==='description only','Actual decoded frame did not reuse its stable entry');
 await state.save(undefined);check(requests.at(-1).keyframes[0].objects.length===0,'Pure description was not saved as an original frame');
 captureMode='delay';const stale=state.capture(4),latest=state.capture(5);
 pending[1].resolve(frame('latest',5));await latest;pending[0].resolve(frame('stale',4));await stale;await paint();
 check(state.frame.frame.id==='latest'&&!state.history.present.some(item=>item.frame.id==='stale'),'Late capture replaced a newer frame');
 state.describe('latest frame');
 captureMode='fail';await state.capture(6);await paint();
 check(state.frame.frame.id==='latest'&&state.frame.description==='latest frame'&&!state.busy,'Capture failure lost the prior frame');
 state.describe('x'.repeat(4001));let invalid=false;const beforeInvalid=requests.length;try{await state.save(undefined)}catch{invalid=true}
 await paint();check(invalid&&requests.length===beforeInvalid&&state.history.present.at(-1).description.length===4001,'Invalid description was truncated or reached Main');
 state.describe('fixed');await state.save(undefined);
 const beforeEmpty=requests.length;flushSync(()=>root.render(h(Fixture,{key:'empty'})));await paint();await state.save(undefined);check(requests.length===beforeEmpty,'Empty extension draft unexpectedly saved an annotation document');
 root.unmount();host.remove();
 return {legacyReadOnly:true,explicitSavePublishes:true,sameTickInput:true,stableIds:true,retryReusesVersion:true,failurePreservesInput:true,lastDeletion:true,actualFrameReuse:true,descriptionOnly:true,latestCaptureWins:true,captureFailurePreserves:true,descriptionValidation:true,emptyDraftNoWrite:true};
});`,
  })
  expect(result).toEqual({
    legacyReadOnly: true,
    explicitSavePublishes: true,
    sameTickInput: true,
    stableIds: true,
    retryReusesVersion: true,
    failurePreservesInput: true,
    lastDeletion: true,
    actualFrameReuse: true,
    descriptionOnly: true,
    latestCaptureWins: true,
    captureFailurePreserves: true,
    descriptionValidation: true,
    emptyDraftNoWrite: true,
  })
}, 60000)
