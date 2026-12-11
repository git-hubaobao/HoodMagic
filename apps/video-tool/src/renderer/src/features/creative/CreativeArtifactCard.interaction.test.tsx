import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('reads managed image, audio and video originals with native controls and distinguishes incomplete results', async () => {
  const parent = fileURLToPath(new URL('../../../../../../../tmp/renderer-tests/', import.meta.url))
  await mkdir(parent, { recursive: true })
  const temporary = await mkdtemp(join(parent, 'assistant-artifacts-'))
  try {
    const video = join(temporary, 'result.mp4')
    await promisify(execFile)(createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24',
      '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100', '-t', '3', '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', video,
    ], { windowsHide: true })
    const { result } = await runElectronRendererAudit({
      label: 'assistant-artifact-original-preview', evidenceDirectory: 'creative-assistant-ux-2026-11-09',
      width: 1180, height: 820, graphics: 'warp', timeoutMs: 60_000,
      mediaFixtures: { 'hoodmagic-media://artifact/assistant-video': { filePath: video, mimeType: 'video/mp4' } },
      module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeArtifactCard,creativeArtifactMediaUrl} from '/src/renderer/src/features/creative/CreativeArtifactCard.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const rows=[{id:'image',mediaKind:'image',mediaUrl:'hoodmagic-image://artifact/ui-image-0'},{id:'audio',mediaKind:'audio',mediaUrl:'hoodmagic-media://artifact/ui-audio-0'},{id:'video',mediaKind:'video',mediaUrl:'hoodmagic-media://artifact/assistant-video'},{id:'processing',state:'processing',reasonCode:'not_completed'},{id:'unknown',state:'outcome_unknown'},{id:'missing',state:'unavailable',reasonCode:'original_missing'},{id:'trash',state:'trashed',reasonCode:'recycled'},{id:'adopted',readOnly:true,mediaKind:'text',text:'Adopted source remains readable'}];
const requests=[],opened=[],api={creative:async request=>{requests.push(request);const row=rows.find(row=>row.id===request.refs[0].id);return{result:[{ref:request.refs[0],title:'Result '+row.id,state:'available',readOnly:false,openable:['image','audio','video','adopted'].includes(row.id),sourceRevision:7,...row}]}}};
const host=document.body.appendChild(document.createElement('main'));host.style.cssText='display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;padding:20px;max-height:100vh;overflow:auto';const root=createRoot(host);const card=id=>host.querySelector('[data-object-id="'+id+'"]');
runRendererAudit(async()=>{
 for(const url of ['file:///private/file.mp4','https://example.com/private?key=secret','data:image/png;base64,eA==','javascript:alert(1)','hoodmagic-media://user:secret@artifact/a'])check(!creativeArtifactMediaUrl(url),'Unmanaged/credential URL accepted: '+url);
 flushSync(()=>root.render(rows.map(row=>h(CreativeArtifactCard,{key:row.id,api,language:'en',projectId:'P',target:{kind:row.id==='trash'?'animation':'library_entry',id:row.id,revision:7},onOpen:(...args)=>opened.push(args)}))));
 await wait(()=>requests.length===rows.length&&rows.every(row=>card(row.id)?.dataset.artifactState),'Main card projection');
 const image=card('image').querySelector('img'),audio=card('audio').querySelector('audio'),video=card('video').querySelector('video');
 await wait(()=>image.complete&&image.naturalWidth>0&&Number.isFinite(audio.duration)&&audio.duration>0&&video.videoWidth===320&&video.duration>=3,'managed originals decoded');check(audio.controls&&video.controls,'Native audio/video controls unavailable');
 const playback=[];for(const media of [audio,video]){media.muted=true;await media.play();await wait(()=>media.currentTime>.15&&!media.paused,'actual '+media.tagName+' playback');media.pause();const time=media.currentTime;await paint();check(media.paused,'Pause did not stop '+media.tagName);playback.push({kind:media.tagName,duration:media.duration,currentTime:time,controls:media.controls});}
 for(const id of ['processing','unknown','missing','trash'])check(button('Open to edit',card(id)).disabled&&!card(id).querySelector('img,video,audio'),'Unavailable state displayed as successful preview: '+id);
 check(card('processing').textContent.includes('not completed')&&card('unknown').textContent.includes('reconciliation')&&card('missing').textContent.includes('unavailable')&&card('trash').textContent.includes('trash'),'Product state labels do not distinguish result stages');
 await click(button('Open to edit',card('video')));await click(button('Open to view',card('adopted')));check(JSON.stringify(opened)===JSON.stringify([['library_entry','video','P',{kind:'library_entry',id:'video',revision:7}],['library_entry','adopted','P',{kind:'library_entry',id:'adopted',revision:7}]]),'Native open loses original object identity');
 await auditBridge().capture('assistant-native-media-cards');root.unmount();return{imageDecoded:true,imageWidth:image.naturalWidth,audioDecoded:true,videoDecoded:true,playback,missingStatesDisabled:true,readOnlyOriginal:true,nativeOpenIdentity:true,managedUrlsOnly:true};
});`,
    })
    expect(result).toMatchObject({ imageDecoded: true, audioDecoded: true, videoDecoded: true, missingStatesDisabled: true, readOnlyOriginal: true, nativeOpenIdentity: true, managedUrlsOnly: true })
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}, 80_000)

it('never plays or displays stale originals from incomplete or mismatched presentation results', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-chat-image-preview-authority', evidenceDirectory: 'creative-assistant-result-delivery',
    width: 1000, height: 800, timeoutMs: 55_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeArtifactCard} from '/src/renderer/src/features/creative/CreativeArtifactCard.tsx';
import {assertAudit as check,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const rows=[['pending','processing'],['unknown','outcome_unknown'],['missing','unavailable'],['wrong-parent','available'],['wrong-revision','available'],['broken-original','available']];
const api={creative:async ({refs})=>({result:refs.map(ref=>{
 const state=rows.find(([id])=>id===ref.id)[1];return {ref:{...ref,...(ref.id==='wrong-parent'?{parentId:'different-chat'}:ref.id==='wrong-revision'?{revision:8}:{})},state,title:'Title '+ref.id,openable:state==='available',readOnly:true,mediaKind:'image',mediaUrl:ref.id==='broken-original'?'hoodmagic-image://artifact/nonexistent-local-file':'hoodmagic-image://artifact/ui-image-0'};
})})};
const host=document.body.appendChild(document.createElement('main'));const root=createRoot(host);
runRendererAudit(async()=>{
 flushSync(()=>root.render(rows.map(([id])=>h(CreativeArtifactCard,{key:id,api,projectId:'P',target:{kind:'image_task',id,parentId:'real-chat',revision:7},language:'en',onOpen:()=>{throw new Error('Unverified result may not open')}}))));
 const card=id=>host.querySelector('[data-object-id="'+id+'"]');
 await wait(()=>['pending','unknown','missing','broken-original'].every(id=>card(id)?.dataset.artifactState),'Main states');
 const leaked=['pending','unknown','missing','wrong-parent','wrong-revision'].filter(id=>card(id).querySelector('img,video,audio'));
 check(!leaked.length,'Stale original displayed under unverified state/identity: '+leaked.join(', '));
 check(card('wrong-parent').querySelector('button').disabled&&card('wrong-revision').querySelector('button').disabled,'A mismatched Main projection may not unlock navigation');
 await wait(()=>!card('broken-original').querySelector('img')&&card('broken-original').textContent.includes('original unavailable'),'original removed after protocol/decode failure');
 return {hidden:5, originalErrorDisplayed:true};
});`,
  })
  expect(result).toEqual({ hidden: 5, originalErrorDisplayed: true })
}, 65_000)

it('keeps verified Chat image candidates in formal order and reports only the available subset', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-chat-image-partial-delivery', evidenceDirectory: 'creative-assistant-result-delivery',
    width: 900, height: 800, timeoutMs: 55_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeArtifactCard} from '/src/renderer/src/features/creative/CreativeArtifactCard.tsx';
import {auditBridge,assertAudit as check,waitForAudit as wait,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const target={kind:'image_task',id:'original-task',parentId:'same-chat'},images=[{id:'first',outputIndex:0,mediaUrl:'hoodmagic-image://artifact/ui-image-0'},{id:'third',outputIndex:2,mediaUrl:'hoodmagic-image://artifact/ui-image-2'}];
const api={creative:async ({refs})=>({result:[{ref:refs[0],state:'available',title:'Black Shiba Inu',openable:true,readOnly:true,mediaKind:'image',mediaUrl:images[0].mediaUrl,imageDelivery:{requestedCount:3,originals:images}}]})};
const host=document.body.appendChild(document.createElement('main'));host.style.cssText='height:100vh;overflow:auto';const root=createRoot(host);
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(CreativeArtifactCard,{api,projectId:'P',target,language:'en',onOpen(){}})));
 const card=host.querySelector('[data-object-id=original-task]');await wait(()=>card.dataset.artifactState==='available','Main verified the available subset');
 const actual=[...card.querySelectorAll('img')];
 check(actual.length===2&&actual.every((image,index)=>image.getAttribute('src')===images[index].mediaUrl),'Only the verified first and third candidates appear, without rendering the legacy alias twice');
 await wait(()=>actual.every(image=>image.complete&&image.naturalWidth>0),'both verified originals decode');
 check(card.textContent.includes('2 of 3')&&!card.textContent.includes('Completed'),'Show the shortfall, not full turn completion');
 const fixed=actual.map(image=>image.alt);
 check(fixed[0].endsWith('Image 1')&&fixed[1].endsWith('Image 3'),'Accessible labels preserve formal candidate numbering with the hole');
 await paint();await auditBridge().capture('chat-image-partial');return {displayed:actual.length,requestCount:3};
});`,
  })
  expect(result).toEqual({ displayed: 2, requestCount: 3 })
}, 65_000)
