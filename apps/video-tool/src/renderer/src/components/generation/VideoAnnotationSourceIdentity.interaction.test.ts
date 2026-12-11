import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('loads the same pinned run/artifact after Main normalizes key order and rejects a different artifact', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'video-annotation-source-identity',
    width: 900,
    height: 700,
    module: `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {useVideoAnnotations} from '/src/renderer/src/components/generation/useVideoAnnotations.ts';
import {prepareMediaWindowVideoDraft,videoWindowIssues} from '/src/renderer/src/features/mediaWindow/MediaWindowEditorModel.ts';
import {assertAudit as check,waitForAudit as wait,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const source={kind:'generation_artifact',runId:'run-pinned',artifactId:'artifact-pinned'};
const reordered={kind:'generation_artifact',artifactId:'artifact-pinned',runId:'run-pinned'};
const frame={id:'frame',sourceRevision:'sha256:original',timestamp:0,requestedTimestamp:0,width:1280,height:720,durationSeconds:4,previewUrl:'hoodmagic-image://fixture'};
const object={id:'rectangle',type:'rectangle',x:.1,y:.1,width:.3,height:.3,color:'#ff0000',lineWidth:.01};
let documentSource=reordered,loads=0,state,errors=[];
const api={loadVideoAnnotationDocument:async()=>{loads++;return {schemaVersion:1,source:documentSource,keyframes:[{frame,objects:[object]}]}}};
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
function Fixture({source,reference}){state=useVideoAnnotations({source,reference,contextKey:'canvas-pinned',api,chinese:false,onError:value=>errors.push(value)});return h('output',null,JSON.stringify({busy:state.busy,loadFailed:state.loadFailed,count:state.history.present.length,dirty:state.dirty}));}
const reference={id:'document',version:1,sourceRevision:'sha256:original'};
async function render(source,reference){flushSync(()=>root.render(h(Fixture,{source,reference})));await paint();await wait(()=>loads>0&&!state.busy,'annotation document read');}
runRendererAudit(async()=>{
 await render(source,reference);
 check(!state.loadFailed&&state.history.present.length===1&&errors.length===0,'Same run/artifact was rejected because Main reordered keys');
 const draft={source:reordered,modelConfigId:'',prompt:'Edit the pinned result',duration:-1,resolution:'720p',outputFormat:'mp4',direction:'forward'};
 const snapshot={surface:'canvas',kind:'video',primarySource:source,models:[],language:'en',availability:'available'};
 check(!videoWindowIssues(snapshot,draft,[]).some(i=>i.code==='source_invalid'),'Window validation rejected equivalent identity');
 check(prepareMediaWindowVideoDraft(snapshot,draft).source.artifactId==='artifact-pinned','Window preparation rejected equivalent identity');
 state.select('frame');await paint();state.change([{...object,x:.2}]);await paint();
 const before=loads;await render(reordered,reference);
 check(loads===before&&state.dirty&&state.history.present[0].objects[0].x===.2,'Reordered source reset unsaved annotation history');
 documentSource={kind:'generation_artifact',artifactId:'foreign-artifact',runId:'run-pinned'};
 await render(source,{...reference,version:2});
 check(state.loadFailed&&state.history.present.length===0&&errors.length===1,'Different artifact was admitted or old annotations were replaced');
 return {sameIdentity:true,windowPreparation:true,unsavedHistory:true,foreignArtifactRejected:true};
});`,
  })
  expect(result).toEqual({
    sameIdentity: true,
    windowPreparation: true,
    unsavedHistory: true,
    foreignArtifactRejected: true,
  })
}, 60000)
