import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('uses second labels throughout advanced editing and saves distinct exact frame bindings', async () => {
  const audit = await runElectronRendererAudit<Record<string, boolean>>({
    label: 'video-annotation-second-labels',
    graphics: 'warp',
    width: 1000,
    height: 750,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {createVideoAnnotationPromptBinding,encodeWorkflowMaterialMention} from '@hoodmagic/video-core';
import {VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoAdvancedEditor.tsx';
import {assertAudit as check,nextPaint as paint,runRendererAudit,auditButton,waitForAudit as wait,auditBridge} from '/src/test-support/rendererAuditClient.ts';
import {serializePromptMentionEditor} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
import '/src/renderer/src/styles/renderer.css';
const source={kind:'asset',assetId:'exact-original'},reference={id:'exact-document',version:1,sourceRevision:'revision'};
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#7ba7b7"/></svg>');
const frames=[1.125,1.875].map((timestamp,i)=>({entryId:'entry-'+i,frame:{id:'frame-'+i,sourceRevision:'revision',timestamp,requestedTimestamp:timestamp,width:640,height:360,durationSeconds:8,previewUrl:image+'#'+i},objects:[],imageAssetId:'image-'+i}));
const annotationPrompt={schemaVersion:1,bindings:frames.map(createVideoAnnotationPromptBinding)};
const prompt='前文'+encodeWorkflowMaterialMention(annotationPrompt.bindings[0].bindingId)+'修改第一帧'+encodeWorkflowMaterialMention(annotationPrompt.bindings[1].bindingId)+'修改第二帧';
const documentSnapshot={schemaVersion:3,reference,source,keyframes:frames},original=JSON.stringify(documentSnapshot),saves=[],captures=[];
const api={loadVideoAnnotationDocument:async()=>documentSnapshot,captureVideoAnnotationFrame:async request=>{captures.push(request);throw Error('A label action must reuse the pinned frame')},saveVideoAnnotationDocument:async()=>reference};
runRendererAudit(async()=>{
 const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
 flushSync(()=>root.render(h(VideoAdvancedEditor,{draft:{source,prompt,annotationPrompt,annotationDocument:reference,referenceAssetIds:[]},contextKey:'exact-owner',presentation:'embedded',initialFrameId:'frame-0',api,closeOnSave:false,onSave:draft=>saves.push(structuredClone(draft)),onClose:()=>{}})));
 const body=()=>host.querySelector('.unified-video-prompt-editor__body');
 await wait(()=>body()?.querySelectorAll('[data-video-frame-reference]').length===2&&!auditButton('选择').disabled,'loaded exact frames');await paint();
 const chips=[...body().querySelectorAll('[data-video-frame-reference]')];
 check(chips.every(chip=>chip.textContent==='00:01'),'Advanced prompt exposes milliseconds for same-second frames');
 check(chips[0].title==='00:01.125'&&chips[1].title==='00:01.875','Exact accessible frame timestamps were lost');
 check(chips[0].dataset.bindingId!==chips[1].dataset.bindingId&&chips[0].dataset.entryId==='entry-0'&&chips[1].dataset.entryId==='entry-1','Same-second labels merged frame identities');
 await wait(()=>host.querySelector('.video-annotation-timebar output').title==='00:01.125','initial pinned frame position');
 check(host.querySelector('.video-annotation-timebar output').textContent==='00:01 / 00:08','Playback and prompt labels disagree: '+host.querySelector('.video-annotation-timebar output').textContent);
 flushSync(()=>auditButton('标注图片').click());await paint();
 const times=[...host.querySelectorAll('.video-annotation-session-input__list time')];
 check(times.length===2&&times.every(time=>time.textContent==='00:01'),'Advanced frame list exposes milliseconds');
 check(times[0].title==='00:01.125'&&times[1].title==='00:01.875','Frame list lost exact-time tooltips');
 flushSync(()=>times[1].closest('button').click());await wait(()=>host.querySelector('.video-annotation-timebar output').title==='00:01.875','second pinned frame');await paint();
 check(host.querySelector('.video-annotation-timebar input').value==='1.875','Frame list selected by displayed seconds');
 chips[0].dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true}));flushSync(()=>chips[0].click());
 await wait(()=>host.querySelector('.video-annotation-timebar output').title==='00:01.125','first pinned frame');await paint();
 check(host.querySelector('.video-annotation-timebar input').value==='1.125'&&serializePromptMentionEditor(body())===prompt,'Reference click changed precise time or prompt markers');
 flushSync(()=>auditButton('保存').click());await wait(()=>saves.length===1,'saved exact bindings');
 check(saves[0].prompt===prompt&&JSON.stringify(saves[0].annotationPrompt)===JSON.stringify(annotationPrompt),'Display formatting rewrote the saved bindings');
 check(JSON.stringify(saves[0].source)===JSON.stringify(source)&&JSON.stringify(saves[0].annotationDocument)===JSON.stringify(reference)&&JSON.stringify(documentSnapshot)===original&&captures.length===0,'Label changes altered source, image identity or extraction time');
 await auditBridge().capture('advanced-second-labels');root.unmount();host.remove();
 return {promptSeconds:true,frameListSeconds:true,playbackSeconds:true,exactAccessibleTime:true,distinctFrameIdentity:true,exactSavedSnapshot:true,noRecapture:true};
});`,
  })
  expect(Object.values(audit.result).every(Boolean)).toBe(true)
}, 60_000)
