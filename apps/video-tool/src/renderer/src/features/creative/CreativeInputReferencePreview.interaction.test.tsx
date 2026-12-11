import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('previews frozen references with readable local media, scoped native navigation and read-only asynchronous ownership', async () => {
  const parent = fileURLToPath(new URL('../../../../../../../tmp/renderer-tests/', import.meta.url))
  await mkdir(parent, { recursive: true })
  const temporary = await mkdtemp(join(parent, 'creative-input-preview-media-'))
  try {
    const video = join(temporary, 'original.mp4')
    await promisify(execFile)(createRequire(import.meta.url).resolve('@ffmpeg-installer/win32-x64/ffmpeg.exe'), [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=12',
      '-t', '1', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', video,
    ], { windowsHide: true })
    const { result } = await runElectronRendererAudit({
      label: 'creative-input-reference-preview', evidenceDirectory: 'creative-assistant-ux-2026-11-09/feedback-2026-11-12',
      graphics: 'warp', width: 1180, height: 820, timeoutMs: 65_000,
      mediaFixtures: { 'hoodmagic-media://artifact/input-reference-video': { filePath: video, mimeType: 'video/mp4' } },
      module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeComposer} from '/src/renderer/src/features/creative/CreativeComposer.tsx';
import {CreativeInputReferencePreview} from '/src/renderer/src/features/creative/CreativeInputReferencePreview.tsx';
import {creativeBridgeError} from '/src/shared/creative/errorBridge.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,escapeAudit as escape,setAuditValue as value,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';

const host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';host.style.cssText='display:block;width:100vw;height:100vh;overflow:hidden';const root=createRoot(host);
const at='2026-11-12T00:00:00Z',ready={runtime:{state:'ready'},effectiveModel:{modelConfigId:'local-model',label:'Existing local model',source:'settings'},model:{state:'ready'},models:[{modelConfigId:'local-model',label:'Existing local model',providerLabel:'Local fixture',state:'ready'}],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]};
const file=(id,contentKind)=>({kind:'library_entry',id,label:id,revision:8,placementId:'placement-'+id,placementRevision:4,contentHash:'a'.repeat(64),contentKind,inputSupport:contentKind==='text'?'text':'tool_reference'});
const text=file('text-original','text'),image=file('image-original','image'),video=file('video-original','video'),audio=file('audio-original','audio');
const native={kind:'object',id:'native-node-reference',label:'Editable canvas node',revision:7,objectKind:'canvas_node'},target={kind:'canvas_node',id:'native-node-exact',parentId:'native-workflow-exact',revision:11};
const unsupported={...file('unsupported-original','binary'),inputSupport:'unsupported'},invalid=file('changed-original','text'),failed=file('read-failure-original','text');
const unsupportedReason={code:'input_preview_unsupported',messageZh:'此文件类型暂不支持预览。',messageEn:'This file type cannot be previewed yet.',scope:'input',retryable:false};
const invalidReason={code:'input_reference_changed',messageZh:'此引用的版本或权限已改变，请重新选择。',messageEn:'The reference version or permission changed. Choose it again.',scope:'permission',retryable:false};
const readFailure={code:'input_original_missing',messageZh:'原件已缺失，请检查本地文件。',messageEn:'The original is missing. Check the local file.',scope:'input',retryable:true};
const responses=new Map([
 [text.id,{reference:text,title:'Local text original',kind:'text',state:'available',text:'Exact original text\\n中文正文 <not HTML> & unmodified',truncated:true}],
 [image.id,{reference:image,title:'Local image original',kind:'image',state:'available',mediaUrl:'hoodmagic-image://artifact/ui-image-0'}],
 [video.id,{reference:video,title:'Local video original',kind:'video',state:'available',mediaUrl:'hoodmagic-media://artifact/input-reference-video'}],
 [audio.id,{reference:audio,title:'Local audio original',kind:'audio',state:'available',mediaUrl:'hoodmagic-media://artifact/ui-audio-0'}],
 [native.id,{reference:native,title:'Native canvas node',kind:'object',state:'available',target}],
 [unsupported.id,{reference:unsupported,title:'Unsupported file',kind:'file',state:'unavailable',reason:unsupportedReason}],
]);
const failures=new Map([[invalid.id,invalidReason],[failed.id,readFailure]]),requests=[],pending=[],opened=[],effects=[];let deferred=false;
const api={creative:async request=>{requests.push(structuredClone(request));check(request.type==='inputReferencePreview','Preview attempted a non-read request');if(deferred)return new Promise((resolve,reject)=>pending.push({request:structuredClone(request),resolve,reject}));if(failures.has(request.reference.id))throw creativeBridgeError(failures.get(request.reference.id));check(responses.has(request.reference.id),'Missing owned preview fixture '+request.reference.id);return{result:structuredClone(responses.get(request.reference.id))}}};
let projectId='P',sessionId='A',language='en',draft='Initial stored draft',context=[text],activeReference;const openerRef={current:null};
const c=(zh,en)=>language==='zh'?zh:en;
const session=()=>({id:sessionId,projectId,kind:'session',revision:7,createdAt:at,updatedAt:at,value:{title:'Chat '+sessionId,workspaceId:'workspace-'+sessionId,role:'primary',lifecycle:'active',draft:'',messages:[]}});
const close=()=>{activeReference=undefined;render()};
const render=()=>flushSync(()=>root.render(h('section',{className:'creative-conversation',style:{height:'100%',display:'flex',flexDirection:'column',justifyContent:'end'}},
 h(CreativeComposer,{session:session(),readiness:ready,draft,language,busy:false,submitting:false,context,onDraft:text=>{draft=text;render()},onSend:async()=>{effects.push('send')},onModel:()=>effects.push('model'),onAdd:()=>effects.push('add'),onRemoveContext:()=>effects.push('remove'),onPreviewReference:reference=>{openerRef.current=document.activeElement;activeReference=reference;render()},onControl:()=>effects.push('control'),onOpenSettings:()=>effects.push('settings'),onComposition(){}}),
 activeReference?h(CreativeInputReferencePreview,{api,projectId,sessionId,reference:activeReference,language,openerRef,onClose:close,onOpen:(...args)=>opened.push(structuredClone(args))}):null)));
const body=()=>document.querySelector('[data-testid=creative-reference-preview]'),dialog=()=>document.querySelector('[aria-modal=true]'),prompt=()=>host.querySelector('textarea');
const open=async reference=>{check(!activeReference,'Close the previous preview before opening another');context=[reference];render();await paint();const trigger=button(c('预览引用','Preview reference')+': '+reference.label,host);await click(trigger);await wait(()=>body(),'preview mounted');return trigger};
const loaded=async()=>wait(()=>body()?.getAttribute('aria-busy')==='false','preview read settled');
const dismiss=async trigger=>{await escape();await wait(()=>!dialog(),'Escape closes preview');check(document.activeElement===trigger,'Escape must restore the exact reference opener');check(prompt().value===draft&&!host.inert,'Closing preview restores the unchanged editable draft');};
const assertDraft=()=>check(prompt().value===draft&&draft==='An unsent draft that must survive every preview'&&effects.length===0,'Preview changed draft or invoked a composer action');

runRendererAudit(async()=>{
 render();await paint();await value(prompt(),'An unsent draft that must survive every preview');const layouts=[];
 for(const theme of ['light','dark'])for(const locale of ['zh','en'])for(const width of [1180,420]){
  language=locale;document.documentElement.dataset.theme=theme;await auditBridge().viewport({width,height:820,zoom:1});const trigger=await open(text);await loaded();
  check(body().querySelector('pre').textContent===responses.get(text.id).text&&!body().querySelector('img,video,audio'),'Text is displayed as the exact original, without HTML interpretation or a media player');
  check(dialog().textContent.includes(c('预览已截取部分内容。','The preview shows part of the content.')),'Truncated original has a localized notice');check(document.activeElement===button(c('关闭预览','Close preview'),dialog()),'Preview initially focuses its close control');assertWithinViewport(dialog(),'Input reference preview');check(document.documentElement.scrollWidth<=innerWidth+1,'Preview creates no whole-window horizontal overflow');assertDraft();layouts.push({theme,locale,width});if(width===420&&locale==='en')await auditBridge().capture('text-preview-'+theme+'-'+width);await dismiss(trigger);
 }
 language='en';await auditBridge().viewport({width:1180,height:820,zoom:1});const media=[];
 for(const reference of [image,video,audio]){
  const trigger=await open(reference);await loaded();const expected=reference.contentKind,element=body().querySelector(expected==='image'?'img':expected);check(element&&body().querySelectorAll('img,video,audio').length===1,'Each local media reference mounts only its correct native preview');
  await wait(()=>expected==='image'?element.complete&&element.naturalWidth>0:element.readyState>=1&&Number.isFinite(element.duration)&&element.duration>0,'local '+expected+' original decoded');
  if(expected==='image'){check(element.naturalWidth===240,'Image bytes are the owned local original');media.push({kind:expected,width:element.naturalWidth,height:element.naturalHeight});}
  else{check(element.controls&&!element.autoplay&&!element.hasAttribute('autoplay')&&element.paused&&element.currentTime===0,'Local '+expected+' has native controls and does not autoplay');if(expected==='video')check(element.videoWidth===320&&element.videoHeight===180&&element.playsInline,'Video metadata and inline playback are preserved');media.push({kind:expected,duration:element.duration,controls:element.controls,paused:element.paused,autoplay:element.autoplay});}
  check(requests.at(-1).reference.id===reference.id&&requests.at(-1).reference.revision===8&&requests.at(-1).reference.placementRevision===4&&requests.at(-1).reference.contentHash===reference.contentHash,'Preview read keeps the original hash, entry revision and placement revision');assertDraft();await auditBridge().capture('local-'+expected+'-preview');await dismiss(trigger);
 }
 await open(native);await loaded();await click(button('Open original',dialog()));await wait(()=>!dialog(),'native open closes preview');check(JSON.stringify(opened.at(-1))===JSON.stringify([target.kind,target.id,'P',target]),'Native navigation retains actual object ID, parent and source revision');assertDraft();

 for(const reference of [unsupported,invalid,failed]){
  const trigger=await open(reference);await loaded();const detail=reference===unsupported?unsupportedReason:reference===invalid?invalidReason:readFailure,count=requests.length;
  for(const locale of ['en','zh']){language=locale;render();await paint();check(body().querySelector('[role=alert]')?.textContent.includes(locale==='zh'?detail.messageZh:detail.messageEn),'Unavailable/invalid preview keeps its structured localized reason: '+reference.id+' '+locale);check(button(c('重试预览','Retry preview'),dialog())&&!body().querySelector('img,video,audio,pre'),'Unavailable references expose an explicit read retry without showing a successful original');}
  check(requests.length===count,'Changing language relocalizes the existing read failure without requesting it again');assertDraft();await dismiss(trigger);
 }
 language='en';const retryTrigger=await open(failed);await loaded();failures.delete(failed.id);responses.set(failed.id,{reference:failed,title:'Recovered local text',kind:'text',state:'available',text:'Explicitly reread original'});const beforeRetry=requests.length;await click(button('Retry preview',dialog()));await wait(()=>body()?.querySelector('pre')?.textContent==='Explicitly reread original','explicit read retry');check(requests.length===beforeRetry+1&&requests.at(-1).reference.id===failed.id&&!body().querySelector('[role=alert]'),'Retry performs one read for the same original and retires its error');await dismiss(retryTrigger);

 for(const kind of ['image','video','audio']){
  const reference=file('missing-media-'+kind,kind);responses.set(reference.id,{reference,title:'Missing '+kind,kind,state:'available',mediaUrl:(kind==='image'?'hoodmagic-image':'hoodmagic-media')+'://artifact/does-not-exist-'+kind});const trigger=await open(reference);await wait(()=>body()?.querySelector('[role=alert]'),'actual '+kind+' protocol load failure');
  for(const locale of ['en','zh']){language=locale;render();await paint();check(body().querySelector('[role=alert]').textContent.includes(c('原件暂不可读','The original cannot be read'))&&!body().querySelector('img,video,audio'),'Actual '+kind+' decode/load failure is localized and removes the failed player');}assertDraft();await dismiss(trigger);
 }
 const unsafeUrls=['http://example.invalid/private.png','https://example.invalid/private.png?token=secret','file:///private/original.png','data:image/png;base64,eA==','javascript:alert(1)','blob:https://example.invalid/private','hoodmagic-image://user:secret@artifact/original'];
 language='en';for(let index=0;index<unsafeUrls.length;index++){
  const reference=file('unsafe-'+index,'image');responses.set(reference.id,{reference,title:'Unsafe preview response',kind:'image',state:'available',mediaUrl:unsafeUrls[index]});const trigger=await open(reference);await loaded();check(body().querySelector('[role=alert]')&&!body().querySelector('[src]')&&!dialog().textContent.includes(unsafeUrls[index]),'Unsafe or remote response URL must never be assigned to an element or rendered: '+index);assertDraft();await dismiss(trigger);
 }

 deferred=true;const oldReference=file('late-old-reference','text'),newReference=file('late-new-reference','text');await open(oldReference);await wait(()=>pending.length===1,'first reference read pending');activeReference=newReference;context=[newReference];render();await wait(()=>pending.length===2,'replacement reference read pending');check(body().getAttribute('aria-busy')==='true'&&!body().querySelector('pre'),'Replacing a reference removes its previous content while the new read waits');pending[1].resolve({result:{reference:newReference,title:'New reference',kind:'text',state:'available',text:'Newest reference text'}});await wait(()=>body()?.querySelector('pre')?.textContent==='Newest reference text','new reference accepted');pending[0].resolve({result:{reference:oldReference,title:'Stale reference',kind:'text',state:'available',text:'Stale reference must not appear'}});await paint();await paint();check(body().querySelector('pre').textContent==='Newest reference text'&&!dialog().textContent.includes('Stale reference'),'Late previous-reference result cannot replace the selected original');close();await paint();assertDraft();

 const scoped=file('late-session-original','text');await open(scoped);await wait(()=>pending.length===3,'session A read pending');sessionId='B';render();await wait(()=>pending.length===4,'session B read pending');check(pending[2].request.sessionId==='A'&&pending[3].request.sessionId==='B'&&pending[3].request.projectId==='P','Each preview read captures its actual project and session');pending[3].resolve({result:{reference:scoped,title:'Session B original',kind:'text',state:'available',text:'Session B text'}});await wait(()=>body()?.querySelector('pre')?.textContent==='Session B text','session B response accepted');pending[2].reject(creativeBridgeError(readFailure));await paint();await paint();check(body().querySelector('pre').textContent==='Session B text'&&!body().querySelector('[role=alert]'),'Late prior-session error cannot obscure the current original');const scopedTrigger=button('Preview reference: '+scoped.label,host);await dismiss(scopedTrigger);

 const closing=file('late-after-close','text'),closeTrigger=await open(closing);await wait(()=>pending.length===5,'closing read pending');await dismiss(closeTrigger);pending[4].resolve({result:{reference:closing,title:'Closed original',kind:'text',state:'available',text:'Closed late read'}});await paint();await paint();check(!dialog()&&prompt().value===draft,'Closing owns its pending read; a late result neither reopens nor changes the draft');
 check(requests.every(request=>request.type==='inputReferencePreview'&&Object.keys(request).sort().join(',')==='projectId,reference,sessionId,type'),'Every request is the exact public read API, without send/install/provider/paid operations');check(effects.length===0&&opened.length===1,'Preview never submits, installs, changes models, removes references or manufactures extra native opens');
 await auditBridge().capture('preview-closed-draft-preserved');root.unmount();return{exactText:true,layoutCases:layouts.length,decodedLocalMedia:media,nativePlayersWithoutAutoplay:true,nativeTargetParentAndRevision:true,localizedUnavailableAndInvalid:true,explicitReadRetry:true,actualMediaLoadFailures:true,unsafeUrlsRejected:unsafeUrls.length,escapeFocusAndDraft:true,lateReferenceIsolated:true,lateSessionIsolated:true,lateCloseIgnored:true,readOnlyRequests:true,requestCount:requests.length,boundary:'Actual production Composer/reference-chip/preview React and shared styles in isolated Electron with controlled read-only public API replies. Synthetic local PNG/WAV and generated local MP4 decode; no production Main, live runtime/provider, paid request, packaged App or physical IME claim.'};
});`,
    })
    expect(result).toMatchObject({ exactText: true, layoutCases: 8, nativePlayersWithoutAutoplay: true, nativeTargetParentAndRevision: true, localizedUnavailableAndInvalid: true, explicitReadRetry: true, actualMediaLoadFailures: true, unsafeUrlsRejected: 7, escapeFocusAndDraft: true, lateReferenceIsolated: true, lateSessionIsolated: true, lateCloseIgnored: true, readOnlyRequests: true })
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}, 80_000)
