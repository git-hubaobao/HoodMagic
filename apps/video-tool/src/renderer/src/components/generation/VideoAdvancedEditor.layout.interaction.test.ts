import { spawnSync } from 'node:child_process'
import { cp, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const repository = resolve(appRoot, '../..')
const fixtures = join(repository, 'tmp', 'video-edit-ui-repair-fixtures')

it('fits decoded portrait, landscape and square video to the same annotation rectangle across themes and viewports', async () => {
  await mkdir(fixtures, { recursive: true })
  const mediaFixtures: Record<string, { filePath: string; mimeType: string }> = {}
  for (const [name, size] of [
    ['portrait', '360x640'],
    ['landscape', '640x360'],
    ['square', '480x480'],
  ]) {
    const video = join(fixtures, `${name}.mp4`)
    const image = join(fixtures, `${name}.png`)
    const ffmpeg = join(appRoot, 'node_modules', '@ffmpeg-installer', 'win32-x64', 'ffmpeg.exe')
    for (const args of [
      [
        '-f',
        'lavfi',
        '-i',
        `testsrc2=size=${size}:rate=12`,
        '-t',
        '4',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        video,
      ],
      ['-i', video, '-frames:v', '1', image],
    ]) {
      const result = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { windowsHide: true })
      if (result.status !== 0) throw Error(String(result.stderr))
    }
    mediaFixtures[`hoodmagic-media://artifact/editor-${name}`] = { filePath: video, mimeType: 'video/mp4' }
    mediaFixtures[`hoodmagic-image://artifact/editor-${name}`] = { filePath: image, mimeType: 'image/png' }
  }
  const audit = await runElectronRendererAudit<{
    checks: Record<string, boolean>
    geometry: unknown[]
    requests: unknown[]
  }>({
    label: 'video-editor-contain-layout',
    width: 900,
    height: 700,
    mediaFixtures,
    timeoutMs: 90000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoAdvancedEditor.tsx';
import '/src/renderer/src/styles/renderer.css';
import {auditBridge as bridge,assertAudit as check,clickAudit as click,auditButton as button,setAuditValue as value,nextPaint as paint,runRendererAudit,waitForAudit as wait,assertWithinViewport as inside} from '/src/test-support/rendererAuditClient.ts';
const sizes={portrait:[360,640],landscape:[640,360],square:[480,480]},geometry=[],requests=[],promptSnapshots=[],hostSaves=[],objectUrls={};let shape='portrait',captures=0,generations=0;
const draft={prompt:'用户总体要求',modelConfigId:'',source:{kind:'asset',assetId:'fixture-source'},duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward',referenceAssetIds:['ordinary']};
const api={captureVideoAnnotationFrame:async({timestamp})=>({id:'frame-'+(++captures),sourceRevision:'rev',timestamp,requestedTimestamp:timestamp,width:sizes[shape][0],height:sizes[shape][1],durationSeconds:4,previewUrl:'hoodmagic-image://artifact/editor-'+shape}),loadVideoAnnotationDocument:async()=>{throw Error('Unexpected load')},saveVideoAnnotationDocument:async()=>{throw Error('Unified editor must save its complete prompt snapshot')},saveVideoAnnotationSnapshot:async(request,snapshot)=>{requests.push(structuredClone(request));promptSnapshots.push(structuredClone(snapshot));return {id:'document',version:requests.length,sourceRevision:'rev'}}};
const host=document.createElement('main');document.body.append(host);const root=createRoot(host);
const render=async()=>{objectUrls[shape]??=URL.createObjectURL(await (await fetch('hoodmagic-media://artifact/editor-'+shape)).blob());flushSync(()=>root.render(h(VideoAdvancedEditor,{key:shape,draft,contextKey:shape,api,previewUrl:objectUrls[shape],onSave:value=>hostSaves.push(value),onGenerate:()=>{generations++},onClose:()=>{},closeOnSave:false})));await wait(()=>document.querySelector('video')?.readyState>=2&&document.querySelector('video')?.videoWidth===sizes[shape][0],'video decoded');await paint();};
const body=()=>document.querySelector('.unified-video-prompt-editor__body');
const describe=async text=>{const field=body();field.focus();field.append(document.createTextNode(text));flushSync(()=>field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text})));await paint();};
const draw=async()=>{const canvas=document.querySelector('.video-annotation-canvas'),r=canvas.getBoundingClientRect();for(const [type,x,y,buttons] of [['pointerdown',.25,.25,1],['pointermove',.65,.6,1],['pointerup',.65,.6,0]])canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,clientX:r.left+r.width*x,clientY:r.top+r.height*y,pointerId:1,buttons,button:0}));await paint();};
const measure=()=>{const stage=document.querySelector('.video-annotation-stage').getBoundingClientRect(),video=document.querySelector('video'),vr=video.getBoundingClientRect(),scale=Math.min(stage.width/video.videoWidth,stage.height/video.videoHeight),fit={width:video.videoWidth*scale,height:video.videoHeight*scale,left:stage.left+(stage.width-video.videoWidth*scale)/2,top:stage.top+(stage.height-video.videoHeight*scale)/2},canvas=document.querySelector('.video-annotation-canvas')?.getBoundingClientRect(),controls=document.querySelector('.video-annotation-timebar').getBoundingClientRect(),tools=document.querySelector('.video-advanced-editor__tools').getBoundingClientRect();
check(!video.controls,'Native controls duplicated the custom timebar');check(Math.abs(vr.height-stage.height)<1&&Math.abs(vr.width-stage.width)<1,'Video retains a separate maximum height');check(controls.top-stage.bottom<=12&&controls.top>=stage.bottom-1,'Dead space remains below stage');
if(canvas)for(const key of ['left','top','width','height'])check(Math.abs(canvas[key]-fit[key])<1.2,'Annotation and video content mismatch '+key);
inside(button('保存'),'Save');inside(document.querySelector('.video-advanced-editor__tools'),'Tools');if(document.querySelector('[data-video-editor-add]'))inside(document.querySelector('[data-video-editor-add]'),'Add');geometry.push({shape,theme:document.documentElement.dataset.theme,viewport:[innerWidth,innerHeight],stage:stage.toJSON(),video:vr.toJSON(),fit,annotation:canvas?.toJSON(),controls:controls.toJSON(),tools:tools.toJSON()});};
runRendererAudit(async()=>{
document.documentElement.dataset.theme='dark';await render();check(captures===0&&requests.length===0&&hostSaves.length===0&&!button('保存').disabled&&body().textContent===draft.prompt,'Zero-frame editor did not expose its existing authored prompt');measure();await bridge().capture('01-zero-frame-authored-prompt');
await click(button('保存'));
const zeroFrameSave={prompt:hostSaves[0]?.prompt,frames:requests[0]?.keyframes.length,bindings:hostSaves[0]?.annotationPrompt?.bindings.length,annotationDocument:!!hostSaves[0]?.annotationDocument,captures,generations};
check(requests.length===1&&hostSaves.length===1&&zeroFrameSave.prompt===draft.prompt&&zeroFrameSave.frames===0&&zeroFrameSave.bindings===0&&!zeroFrameSave.annotationDocument&&captures===0&&generations===0,'Zero-frame prompt Save fabricated annotations or generated media: '+JSON.stringify(zeroFrameSave));
await click(button('静音'));check(document.querySelector('video').muted&&!!button('取消静音'),'Custom mute does not work');
await click(button('矩形'));await wait(()=>document.querySelector('.video-annotation-canvas'),'working frame');await draw();measure();await bridge().capture('02-annotating');
await click(button('添加至输入框'));check(!document.querySelector('.video-annotation-canvas')&&document.activeElement===body()&&body().contains(getSelection()?.anchorNode)&&body().querySelectorAll('[data-video-frame-reference]').length===1&&requests.length===1&&hostSaves.length===1,'Add did not stay local or focus the real unified host and inline caret');
await describe('仅修改当前标记区域，保留其他画面。');measure();await bridge().capture('03-added-single');
await value(document.querySelector('[aria-label="视频时间定位"]'),'3');await wait(()=>Math.abs(document.querySelector('video').currentTime-3)<.05,'seek to second timestamp');await click(button('箭头'));await wait(()=>document.querySelector('.video-annotation-canvas'),'second working frame');await draw();await click(button('添加至输入框'));
await describe('第二个时间点保持光线，调整位置。');measure();await bridge().capture('04-added-multiple');
check(document.querySelectorAll('[data-entry-id]').length===2&&!document.querySelector('.video-annotation-description')&&!document.querySelector('.video-advanced-editor__session textarea'),'Multi-frame input became forms');
await click(button('保存'));check(requests.length===2&&requests[1].keyframes.length===2&&hostSaves.length===2&&generations===0,'Save did not send the added session once without generating');
check(requests[1].keyframes.every(e=>!Object.hasOwn(e,'description'))&&promptSnapshots[1].prompt.includes('仅修改当前标记区域，保留其他画面。')&&promptSnapshots[1].prompt.includes('第二个时间点保持光线，调整位置。')&&promptSnapshots[1].annotationPrompt.bindings.length===2&&promptSnapshots[1].annotationPrompt.bindings.every(binding=>requests[1].keyframes.some(frame=>frame.entryId===binding.entryId&&frame.frameId===binding.frameId)),'Unified Save lost authored text or precise frame bindings');await bridge().capture('05-saved-session');
for(shape of ['portrait','landscape','square']){
await render();await click(button('矩形'));await wait(()=>document.querySelector('.video-annotation-canvas'),'orientation canvas');
for(const surface of [{width:900,height:700,zoom:1},{width:640,height:800,zoom:1},{width:620,height:520,zoom:1.25},{width:900,height:700,zoom:1.5}]){
for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;await bridge().viewport(surface);await paint();measure();await bridge().capture(shape+'-'+surface.width+'-'+String(surface.zoom).replace('.','')+'-'+theme);}
}
}
root.unmount();host.remove();for(const url of Object.values(objectUrls))URL.revokeObjectURL(url);return {checks:{decodedVideo:true,geometry:true,zeroFramePromptSave:true,noFabricatedAnnotations:true,noGeneration:true,localAdd:true,continuousPrompt:true,customMute:true,saveConfirmed:true,themes:true,scaledViewports:true},geometry,requests,promptSnapshots,hostSaves,zeroFrameSave,generations};
});`,
  })
  await cp(
    resolve(repository, audit.directory),
    join(repository, 'output', 'video-edit-ui-repair-2026-10-11', 'editor-layout'),
    { recursive: true },
  )
  expect(Object.values(audit.result.checks).every(Boolean)).toBe(true)
  expect(audit.result.geometry).toHaveLength(28)
}, 120000)
