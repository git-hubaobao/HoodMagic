import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('keeps animation filters read-only and lifecycle menus usable across themes, languages, narrow windows and lost association receipts', async () => {
  const audit = await runElectronRendererAudit<{ readOnlyFilters: boolean; cancelledCreate: boolean; sameCreateAfterAssociationFailure: boolean; lifecycle: boolean; conciseEmptyStates: boolean; layouts: number }>({
    label: 'animation-catalog-lifecycle-ux', evidenceDirectory: 'creative-assistant-ux-2026-11-09', width: 1280, height: 820, graphics: 'warp', timeoutMs: 65_000,
    module: `
import {createElement as h} from 'react'; import {createRoot} from 'react-dom/client'; import {flushSync} from 'react-dom';
import {AnimationCatalog} from '/src/renderer/src/features/animation/AnimationCatalog.tsx';
import {createAnimationContent} from '/src/shared/animation/model.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,escapeAudit as escape,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css'; import '/src/renderer/src/features/animation/animation.css';
let items=[{id:'animation-one',revision:1,title:'Existing animation',width:640,height:360,fps:30,frameCount:120,updatedAt:'2026-11-09T00:00:00Z',projectIds:[]}],queryCalls=[],mutations=[],createCalls=[],associationCalls=[],opened=[],associationFail=true;
const docs=new Map(),at='2026-11-09T00:00:00Z';
const api={listCatalog:async q=>{queryCalls.push(q);return{items:items.filter(i=>!!i.deletedAt===!!q.trash&&(!q.search||i.title.toLowerCase().includes(q.search.toLowerCase()))&&(q.projectId==='all'||q.projectId==='independent'?!i.projectIds.length||q.projectId==='all':i.projectIds.includes(q.projectId))),total:items.filter(i=>!!i.deletedAt===!!q.trash).length}},
create:async r=>{createCalls.push({...r});if(docs.has(r.operationId))return docs.get(r.operationId);const doc={id:'animation-created',revision:1,content:createAnimationContent(r.title,r.template,k=>k),createdAt:at,updatedAt:at};docs.set(r.operationId,doc);items.push({id:doc.id,revision:1,title:r.title,width:640,height:360,fps:30,frameCount:120,updatedAt:at,projectIds:[]});return doc},
setProjects:async r=>{associationCalls.push({...r});mutations.push('associate');if(associationFail){associationFail=false;throw Error('association_reply_lost')}const item=items.find(i=>i.id===r.animationId);item.projectIds=[...r.projectIds];item.revision++;return{...docs.values().next().value,revision:item.revision}},
rename:async r=>{mutations.push('rename');const item=items.find(i=>i.id===r.animationId);item.title=r.title;item.revision++;return item},duplicate:async r=>{mutations.push('duplicate');const source=items.find(i=>i.id===r.animationId);items.push({...source,id:'copy-one',revision:1,title:r.title,projectIds:[]});return source},
deletionImpact:async id=>{const item=items.find(i=>i.id===id);return{animationId:id,title:item.title,revision:item.revision,canTrash:true,canPurge:!!item.deletedAt,impactFingerprint:'a'.repeat(64),blockers:[],projectLinks:[],retainedRenders:[{id:'retained-render-actual',state:'succeeded',entryId:'retained-entry-actual',contentId:'retained-content-actual'}],retainedContentIds:['retained-content-actual','retained-shared-original'],versionCount:1}},
trash:async r=>{mutations.push('trash');const item=items.find(i=>i.id===r.animationId);item.deletedAt=at;item.revision++;return item},restoreTrashed:async r=>{mutations.push('restore');const item=items.find(i=>i.id===r.animationId);delete item.deletedAt;item.revision++;return item},purge:async r=>{check(r.confirmation==='PERMANENTLY_DELETE_ANIMATION'&&r.impactFingerprint==='a'.repeat(64),'Purge sends reviewed impact and explicit confirmation');mutations.push('purge');items=items.filter(i=>i.id!==r.animationId);return{animationId:r.animationId}}};
const host=document.createElement('main');host.style.cssText='width:100vw;height:100vh;min-width:0;overflow:hidden';document.body.append(host);let root=createRoot(host);
const render=language=>flushSync(()=>root.render(h(AnimationCatalog,{api,language,projects:[{id:'project-a',title:'Project A',lifecycle:'active'}],onOpen:async id=>opened.push(id)})));
const modal=()=>document.querySelector('.animation-catalog-dialog'),choose=async(label,option)=>{await click(document.querySelector('button[aria-label="'+label+'"]'));await click([...document.querySelectorAll('[role=option]')].find(e=>e.textContent===option));await escape();await paint()};
const menu=async(title,label)=>{await click(document.querySelector('button[aria-label="Animation actions '+title+'"]'));await click([...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent===label));await wait(()=>modal(),'operation dialog')};
runRendererAudit(async()=>{
 render('en');await wait(()=>host.querySelector('[data-animation-id="animation-one"]'),'initial catalog');
 check(!host.querySelector('.workbench-project-context'),'No injected independent-animation strip');
 await choose('Filter by project','Project A');await wait(()=>queryCalls.at(-1).projectId==='project-a'&&host.querySelector('.animation-empty h2')?.textContent==='No matching animations','project filter query');check(mutations.length===0,'Filtering cannot change ownership');check(!host.querySelector('.animation-empty p'),'Filtered empty state has no tutorial paragraph');
 await choose('Filter by project','All projects');await value(host.querySelector('input[aria-label="Search animations"]'),'Existing');await wait(()=>queryCalls.at(-1).search==='Existing','search query');check(mutations.length===0,'Search remains read-only');await value(host.querySelector('input[aria-label="Search animations"]'),'');
 await click(button('New animation',host));await wait(()=>modal(),'create dialog');await value(modal().querySelector('input[type=number]'),'1919');check(button('New animation',modal()).disabled,'Invalid odd dimensions cannot submit a request');await value(modal().querySelector('input[type=number]'),'1280');await auditBridge().capture('create-animation-dialog');await click(button('Cancel',modal()));check(createCalls.length===0,'Cancelling create does not leave an empty document');
 await click(button('New animation',host));await wait(()=>modal(),'second create dialog');await value(modal().querySelector('input:not([type=checkbox]):not([type=number])'),'Created by user');await click(modal().querySelector('input[type=checkbox]'));await click(button('New animation',modal()));await wait(()=>modal()?.querySelector('[role=alert]'),'association error retained');
 check(createCalls.length===1&&items.filter(i=>i.id==='animation-created').length===1,'One source created despite association failure');check(modal().textContent.includes('The animation has been created'),'Partial creation explained');
 await click(button('Review later',modal()));root.unmount();root=createRoot(host);render('en');await wait(()=>button('Review last operation',host),'pending request survives renderer restart');check(createCalls.length===1&&associationCalls.length===1,'Restoring UI does not automatically retry unknown submissions');await auditBridge().capture('pending-operation-recovery');await click(button('Review last operation',host));await wait(()=>modal(),'restored operation draft');check(modal().querySelector('input:not([type=checkbox]):not([type=number])').value==='Created by user','Original name survives restart');await click(button('Retry this operation',modal()));await wait(()=>!modal(),'recovered association');check(createCalls.length===2&&createCalls[0].operationId===createCalls[1].operationId&&items.filter(i=>i.id==='animation-created').length===1,'Receipt replay keeps a single source after renderer restart');check(associationCalls[0].operationId===associationCalls[1].operationId,'Association retries reuse operation identity');check(opened.includes('animation-created'),'Recovered source opens native editor');
 await wait(()=>host.querySelector('[data-animation-id="animation-one"]'),'existing card');await menu('Existing animation','Rename');await value(modal().querySelector('input'),'Renamed animation');await click(button('Rename animation',modal()));await wait(()=>!modal()&&host.textContent.includes('Renamed animation'),'rename confirmed');
 await menu('Renamed animation','Duplicate');await click(button('Duplicate animation',modal()));await wait(()=>!modal()&&items.some(i=>i.id==='copy-one'),'duplicate confirmed');
 await menu('Renamed animation','Move to trash');check(!modal().querySelector('.animation-retained-media').open,'Exact retained list starts collapsed');await click(modal().querySelector('.animation-retained-media summary'));check(modal().querySelector('[data-retained-render-id=retained-render-actual]')?.textContent.includes('retained-entry-actual')&&modal().querySelector('[data-retained-content-id=retained-shared-original]'),'Deletion impact expands exact adopted/exported render and shared original identities');check(!modal().querySelector('.animation-retained-media button,a'),'Retained IDs do not become invented navigation paths');await click(button('Move to trash',modal()));await wait(()=>!modal()&&!host.querySelector('[data-animation-id="animation-one"]'),'trash hides normal item');
 await click(button('Trash',host));await wait(()=>host.querySelector('[data-animation-id="animation-one"]'),'trash list');await click(document.querySelector('button[aria-label="Animation actions Renamed animation"]'));await click([...document.querySelectorAll('[role=menuitem]')].find(e=>e.textContent==='Restore from trash'));await wait(()=>!host.querySelector('[data-animation-id="animation-one"]'),'recycle restore removes trash row');
 await click(button('All',host));await wait(()=>host.querySelector('[data-animation-id="animation-one"]'),'normal restored');await menu('Renamed animation','Move to trash');await click(button('Move to trash',modal()));await wait(()=>!modal(),'retrash done');await click(button('Trash',host));await wait(()=>host.querySelector('[data-animation-id="animation-one"]'),'second trash row');await menu('Renamed animation','Permanently delete');await click(button('Permanently delete animation',modal()));await wait(()=>!modal()&&!items.some(i=>i.id==='animation-one'),'purge completed');
 await click(button('All',host));await wait(()=>host.querySelector('[data-animation-id="copy-one"]'),'cards for visual inspection');let layouts=0;for(const language of ['zh','en'])for(const theme of ['dark','light'])for(const state of [{width:1280,height:820,zoom:1},{width:1024,height:768,zoom:1.25},{width:800,height:768,zoom:1}]){document.documentElement.dataset.theme=theme;render(language);await auditBridge().viewport(state);await paint();await paint();const catalog=host.querySelector('.animation-workspace');check(host.scrollWidth<=host.clientWidth+1&&catalog.scrollWidth<=catalog.clientWidth+1,'Catalog and its internal scroll surface must not overflow at '+JSON.stringify({language,theme,...state}));await auditBridge().capture('catalog-'+language+'-'+theme+'-'+state.width+'-'+String(state.zoom).replace('.','-'));layouts++}
 items=[];root.unmount();root=createRoot(host);render('en');await wait(()=>host.querySelector('.animation-empty h2')?.textContent==='No animations yet','factual empty catalog');check(!host.querySelector('.animation-empty p'),'Empty catalog has no promotional paragraph');
 await click(button('Trash',host));await wait(()=>host.querySelector('.animation-empty h2')?.textContent==='Trash is empty','factual empty trash');check(!host.querySelector('.animation-empty p'),'Empty trash has no restoration tutorial');render('zh');await paint();check(host.querySelector('.animation-empty h2')?.textContent==='回收站为空'&&!host.querySelector('.animation-empty p'),'Chinese empty trash stays concise');await click(button('全部',host));await wait(()=>host.querySelector('.animation-empty h2')?.textContent==='暂无动画','Chinese factual empty catalog');check(!host.querySelector('.animation-empty p'),'Chinese empty catalog has no tutorial');await auditBridge().capture('catalog-concise-empty-zh');
 root.unmount();return{exactRetainedMediaList:true,readOnlyFilters:true,cancelledCreate:true,sameCreateAfterAssociationFailure:true,lifecycle:true,conciseEmptyStates:true,layouts,evidence:'Production React catalog in isolated Electron with API fixture. This is not production Main, packaged App or real supplier evidence.'};
});`,
  })
  expect(audit.result).toMatchObject({ readOnlyFilters: true, cancelledCreate: true, sameCreateAfterAssociationFailure: true, lifecycle: true, conciseEmptyStates: true, layouts: 12 })
}, 90_000)

it('loads canonical MP4 and PNG catalog previews under the real media policy without nested playback controls or autoplay', async () => {
  const parent = fileURLToPath(new URL('../../../../../../../tmp/renderer-tests/', import.meta.url))
  await mkdir(parent, { recursive: true })
  const temporary = await mkdtemp(join(parent, 'animation-catalog-media-'))
  const videoPath = join(temporary, 'preview.mp4'), imagePath = join(temporary, 'preview.png')
  try {
    await Promise.all([
      promisify(execFile)(createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), [
        '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=12',
        '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', videoPath,
      ], { windowsHide: true }),
      sharp({ create: { width: 320, height: 180, channels: 3, background: '#3478b6' } }).png().toFile(imagePath),
    ])
    const [videoBytes, imageBytes] = await Promise.all([readFile(videoPath), readFile(imagePath)])
    const videoUrl = `hoodmagic-media://workbench/${createHash('sha256').update(videoBytes).digest('hex')}.mp4`
    const imageUrl = `hoodmagic-image://workbench/${createHash('sha256').update(imageBytes).digest('hex')}.png`
    const { result, messages } = await runElectronRendererAudit<{ video: { width: number; height: number; duration: number; paused: boolean; muted: boolean; controls: boolean; autoplay: boolean; preload: string }; image: { width: number; height: number }; metadataEvents: number; cspViolations: unknown[]; layouts: number; opened: string[] }>({
      label: 'animation-catalog-managed-media', evidenceDirectory: 'creative-assistant-ux-2026-11-09', width: 1280, height: 820, graphics: 'warp', timeoutMs: 45_000,
      mediaFixtures: { [videoUrl]: { filePath: videoPath, mimeType: 'video/mp4' }, [imageUrl]: { filePath: imagePath, mimeType: 'image/png' } },
      module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {AnimationCatalog} from '/src/renderer/src/features/animation/AnimationCatalog.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/animation/animation.css';
const videoUrl=${JSON.stringify(videoUrl)},imageUrl=${JSON.stringify(imageUrl)},cspViolations=[],metadata=[],opened=[];
document.addEventListener('securitypolicyviolation',event=>cspViolations.push({directive:event.effectiveDirective,blockedURI:event.blockedURI}));
document.addEventListener('loadedmetadata',event=>{if(event.target instanceof HTMLVideoElement)metadata.push(event.target.currentSrc)},true);
const item=(id,title,previewUrl)=>({id,title,previewUrl,revision:1,width:320,height:180,fps:12,frameCount:12,updatedAt:'2026-11-11T00:00:00Z',projectIds:[]});
const api={listCatalog:async()=>({items:[item('video-preview','Rendered animation',videoUrl),item('image-preview','Poster animation',imageUrl)],total:2})};
const host=document.body.appendChild(document.createElement('main')),root=createRoot(host);host.style.cssText='width:100vw;min-width:0';
const render=language=>flushSync(()=>root.render(h(AnimationCatalog,{api,language,onOpen:async id=>opened.push(id)})));
runRendererAudit(async()=>{
render('en');await wait(()=>host.querySelector('[data-animation-id="video-preview"]'),'managed preview cards');
const videoCard=host.querySelector('[data-animation-id="video-preview"]'),imageCard=host.querySelector('[data-animation-id="image-preview"]'),video=videoCard.querySelector('.animation-project-preview video'),image=imageCard.querySelector('.animation-project-preview img');
check(video instanceof HTMLVideoElement&&!videoCard.querySelector('.animation-project-preview img'),'Canonical MP4 uses a video element instead of an image');
check(image instanceof HTMLImageElement&&!imageCard.querySelector('.animation-project-preview video'),'Canonical PNG remains an image');
await wait(()=>video.readyState>=1&&video.videoWidth===320&&video.videoHeight===180&&Number.isFinite(video.duration),'real managed MP4 metadata');
await wait(()=>image.complete&&image.naturalWidth===320&&image.naturalHeight===180,'real managed PNG decode');
check(metadata.includes(videoUrl),'The actual video decoder emitted loadedmetadata for the canonical locator');
check(video.currentSrc===videoUrl&&image.currentSrc===imageUrl,'Previews preserve Main content locators');
check(video.muted&&video.playsInline&&video.preload==='metadata'&&video.paused&&!video.autoplay&&!video.controls,'Catalog videos stay muted and paused with metadata loading and no nested controls');
check(!videoCard.querySelector('.animation-project-open button,.animation-project-open a,.animation-project-open input,.animation-project-open [tabindex]'),'The card button has no nested interactive controls');
let layouts=0;for(const language of ['zh','en'])for(const theme of ['light','dark']){document.documentElement.dataset.theme=theme;render(language);await auditBridge().viewport({width:800,height:768,zoom:1});await paint();check([video,image].every(element=>getComputedStyle(element).objectFit==='contain'&&element.getBoundingClientRect().width>0&&element.getBoundingClientRect().height>0),'Images and videos share visible contain sizing');check(video.paused&&video.currentTime===0,'Catalog rendering and theme changes never start video playback');check(host.scrollWidth<=host.clientWidth+1,'Preview cards fit the narrow catalog');await auditBridge().capture('managed-media-'+language+'-'+theme);layouts++}
await click(video);await click(image);check(opened.join(',')==='video-preview,image-preview','Both preview surfaces retain the native card open action');
await paint();check(cspViolations.length===0,'Managed PNG and MP4 load without media or image CSP violations');
const result={video:{width:video.videoWidth,height:video.videoHeight,duration:video.duration,paused:video.paused,muted:video.muted,controls:video.controls,autoplay:video.autoplay,preload:video.preload},image:{width:image.naturalWidth,height:image.naturalHeight},metadataEvents:metadata.length,cspViolations,layouts,opened,evidence:'Production React catalog with newly generated local media in isolated Electron. API fixture; not packaged App, production Main or real supplier evidence.'};root.unmount();return result;
});`,
    })
    expect(result).toMatchObject({ video: { width: 320, height: 180, duration: 1, paused: true, muted: true, controls: false, autoplay: false, preload: 'metadata' }, image: { width: 320, height: 180 }, metadataEvents: 1, cspViolations: [], layouts: 4, opened: ['video-preview', 'image-preview'] })
    expect(messages.filter(message => /Content Security Policy|violates.*(?:img-src|media-src)/iu.test(message))).toEqual([])
  } finally {
    if (!resolve(temporary).startsWith(`${resolve(parent)}\\`)) throw new Error('Fixture cleanup escaped its test-owned temporary parent')
    await rm(temporary, { recursive: true, force: true })
  }
}, 65_000)
