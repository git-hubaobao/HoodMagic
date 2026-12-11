import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {frameFixture} from '@hoodmagic/video-core/src/test-support/frameInputsFixture';
import {CanvasFrameSourcePicker} from '/src/renderer/src/features/canvas/components/CanvasFrameSourcePicker.tsx';
import {canvasFrameCandidates} from '/src/renderer/src/features/canvas/components/canvasFrameSources.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const workflow=frameFixture(),selected=[],retried=[];let api;
const image=(node,version,index,url)=>({id:node+'-V'+version+'-'+index,runId:node+'-V'+version,nodeId:node,outputIndex:index,
 mediaKind:'image',availability:'available',locator:{kind:'controlled_local',url}});
const views=new Map(['A','B','C'].map(id=>[id,{runs:[1,2].map(v=>({id:id+'-V'+v,submissionSequence:v,status:'succeeded'})),
 artifacts:id==='C'?[image(id,1,0,'hoodmagic-image://artifact/ui-image-2')]:
 [image(id,2,0,'hoodmagic-image://artifact/ui-image-1'),image(id,1,1,'hoodmagic-image://artifact/broken-preview'),image(id,1,0,'hoodmagic-image://artifact/ui-image-0')],
 selection:{availability:'available',runId:id+'-V2',artifactId:id+'-V2-0'}}]));
function App(){
 const [revision,setRevision]=useState(0);
 api={repair:()=>{views.get('A').artifacts[1]={...views.get('A').artifacts[1],locator:{kind:'controlled_local',url:'hoodmagic-image://artifact/ui-image-0'}};setRevision(value=>value+1)}};
 return h('main',{'data-revision':revision},h(CanvasFrameSourcePicker,{role:'last_frame',chinese:false,occupiedNodeId:'B',
  candidates:canvasFrameCandidates(workflow,'video','last_frame',false,{imageGenerationViews:views}),
  onSelect:selection=>selected.push(selection),onRetryPreview:choice=>retried.push(choice.selection),onClose:()=>{}}));
}
const root=document.createElement('div');document.body.append(root);createRoot(root).render(h(App));
const candidate=id=>[...document.querySelectorAll('.canvas-frame-picker__cover')].find(button=>button.querySelector('strong').textContent===id);
const button=label=>[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label||b.textContent.trim()===label);
const versions=()=>[...document.querySelectorAll('.canvas-frame-picker__version-item > button:first-child')];
const pointer=async element=>{check(element&&!element.disabled,'Pointer target unavailable');const box=element.getBoundingClientRect(),p={x:box.x+box.width/2,y:box.y+box.height/2};
 check(element.contains(document.elementFromPoint(p.x,p.y)),'Pointer target obscured');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,...p,button:'left'});await paint()};
runRendererAudit(async()=>{
 await wait(()=>candidate('A')?.querySelector('img')?.naturalWidth>0&&candidate('B')?.querySelector('img')?.naturalWidth>0&&candidate('C')?.querySelector('img')?.naturalWidth>0,'three decoded first-layer covers');
 check(candidate('A').querySelector('img').getAttribute('src')==='hoodmagic-image://artifact/ui-image-1','Current available A/V2 must be the cover, not the stable fallback');
 check(candidate('B').disabled,'Occupied node cover must remain visible but unselectable');
 await pointer(button('Browse versions: B'));check(versions().length===3&&versions().every(b=>b.disabled),'Occupied node versions may be browsed but not selected');
 versions()[0].click();check(selected.length===0,'Disabled version must not emit a repeated source');
 await pointer(candidate('A'));await wait(()=>document.querySelector('[role=dialog]').textContent.includes('Preview failed'),'decoder failure feedback');
 const broken=versions().find(b=>b.querySelector('.canvas-frame-picker__version').textContent==='V1 · 2');
 check(broken&&!broken.disabled,'Preview decode failure must not disable a Main-available original');
 check(!document.querySelector('[role=dialog]').textContent.includes('Original unavailable'),'Decode failure must not claim missing original');
 await pointer(broken);check(selected[0].source.artifactId==='A-V1-1'&&selected[0].role==='last_frame','Broken thumbnail selection must still carry its exact available artifact and role');
 await pointer(button('Retry preview: A · V1 · 2'));check(retried.length===1&&retried[0].source.artifactId==='A-V1-1','Retry must bind the clicked version, never the cover');
 api.repair();await wait(()=>versions().find(b=>b.querySelector('.canvas-frame-picker__version').textContent==='V1 · 2')?.querySelector('img')?.naturalWidth>0,'repaired decoder preview');
 check(!candidate('A').textContent.includes('Preview failed'),'A healthy current cover must not inherit a different version failure');
 await pointer(candidate('C'));check(selected.length===2&&selected[1].sourceNodeId==='C'&&selected[1].source.artifactId==='C-V1-0','Single-version cover must select directly without expansion');
 check(views.get('A').selection.artifactId==='A-V2-0','Browsing and retry must not retarget the upstream selection');
 await auditBridge().capture('first-layer-current-and-occupied');
 return {threeRealCovers:true,currentCover:true,occupiedBrowseOnly:true,decodeFailureSelectable:true,exactRetry:true,singleClick:true,upstreamSelectionUnchanged:true,selected,retried};
});
`

it('shows current real covers immediately, selects one-version nodes directly, and keeps preview failures independent of originals', async () => {
  const audit = await runElectronRendererAudit<{
    threeRealCovers: boolean
    currentCover: boolean
    occupiedBrowseOnly: boolean
    decodeFailureSelectable: boolean
    exactRetry: boolean
    singleClick: boolean
    upstreamSelectionUnchanged: boolean
  }>({ label: 'frames-real-candidate-covers', module, width: 1264, height: 781, timeoutMs: 45_000 })
  expect(audit.result).toMatchObject({
    threeRealCovers: true,
    currentCover: true,
    occupiedBrowseOnly: true,
    decodeFailureSelectable: true,
    exactRetry: true,
    singleClick: true,
    upstreamSelectionUnchanged: true,
  })
}, 55_000)
