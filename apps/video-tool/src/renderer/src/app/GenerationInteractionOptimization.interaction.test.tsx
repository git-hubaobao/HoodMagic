import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../test-support/runElectronRendererAudit'

it('expires displayed notification events after three seconds and preserves button and material semantics', async () => {
  const { result } = await runElectronRendererAudit<{ passed: boolean; lifecycleEntries: { entry: string; status: string }[] }>({
    label: 'generation-interaction-20261029', evidenceDirectory: 'generation-interaction-2026-10-29',
    width: 1200, height: 820, graphics: 'warp', timeoutMs: 100000,
    module: `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/storyboard/storyboard.css';import '/src/renderer/src/features/storyboard/storyboard-media-cell.css';
import {createElement as h,useState,useRef} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {createDefaultVideoToolSettings} from '@hoodmagic/storage';
import {NotificationCard,NotificationHost} from '/src/renderer/src/app/NotificationHost.tsx';
import {AppOverlays} from '/src/renderer/src/app/AppOverlays.tsx';
import {useAppNotifications} from '/src/renderer/src/app/useAppNotifications.ts';
import {UserPreferenceSaveNotice} from '/src/renderer/src/app/UserPreferenceSaveNotice.tsx';
import {ComposerMaterialStack} from '/src/renderer/src/components/generation/ComposerMaterialStack.tsx';
import {DirectorEditor} from '/src/renderer/src/features/director/DirectorEditor.tsx';
import '/src/renderer/src/features/director/director.css';
import {createDirectorSceneContent} from '/src/shared/workbench/directorDefaults.ts';
import {StoryboardCellComposer} from '/src/renderer/src/features/storyboard/StoryboardCellComposer.tsx';
import {StoryboardEditorController} from '/src/renderer/src/features/storyboard/StoryboardEditorController.ts';
import {ModalSurface} from '/src/renderer/src/components/ModalSurface.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const primaryScopes=['canvas-workbench','storyboard-dialog','storyboard-confirm','settings-modal','director-dialog','asset-upload-actions'];
let update,show;const root=createRoot(document.body.appendChild(document.createElement('main'))),sleep=ms=>new Promise(r=>setTimeout(r,ms));
function App(){const[n,setN]=useState(),[visible,setVisible]=useState(true);update=setN;show=setVisible;return h('div',null,
h(NotificationHost,{visible},n?h(NotificationCard,{message:n.message,kind:n.kind,announcementId:n.id,closeLabel:'Close notification',onDismiss:()=>setN(current=>current?.id===n.id?undefined:current)}):null),
...primaryScopes.map((scope,i)=>h('div',{className:scope,style:{display:'inline-flex',position:'relative',width:180,height:70,padding:8,margin:4,overflow:'visible'},key:scope},h('button',{className:'primary-button',id:'primary-'+i},h('span',{className:'action-label'},h('svg',{width:12,height:12},h('path',{d:'M0 0L12 12',stroke:'currentColor'})),'保存并关闭')),h('button',{className:'primary-button',disabled:true,style:{display:'none'}},'Disabled'))),
h('div',{className:'storyboard-sheet',style:{height:220,display:'flex',flexDirection:'row',gap:24,marginTop:24}},
h('div',{id:'cell-small',className:'storyboard-media-cell storyboard-media-stack',style:{width:120,height:100}},h(ComposerMaterialStack,{items:[{id:'a',kind:'Image',label:'Portrait',previewUrl:'hoodmagic-image://artifact/ui-image-0'}]})),
h('div',{id:'cell-large',className:'storyboard-media-cell storyboard-media-stack',style:{width:360,height:200}},h(ComposerMaterialStack,{items:[{id:'a',kind:'Image',label:'Portrait',previewUrl:'hoodmagic-image://artifact/ui-image-0'},{id:'b',kind:'Image',label:'Landscape',previewUrl:'hoodmagic-image://artifact/ui-image-1'}]}))),
h('div',{className:'media-composer',id:'compact-reference'},h(ComposerMaterialStack,{items:[{id:'c',kind:'Image',label:'Compact',previewUrl:'hoodmagic-image://artifact/ui-image-1'}]})))}
runRendererAudit(async()=>{
flushSync(()=>root.render(h(App)));await paint();
for(const theme of ['light','dark']){document.documentElement.dataset.theme=theme;await sleep(250);await paint();const expected='rgb(26, 26, 26)';for(let i=0;i<primaryScopes.length;i++){const button=document.getElementById('primary-'+i);button.focus();await sleep(200);await paint();check(getComputedStyle(button).backgroundColor==='rgb(230, 254, 21)','lemon primary background in '+theme+' scope '+i);check(getComputedStyle(button).color===expected,'paired primary text in '+theme+' scope '+i+': '+getComputedStyle(button).color);check(getComputedStyle(button.querySelector('svg')).color===expected,'primary icon follows foreground');check(getComputedStyle(button.querySelector('.action-label')).color===expected,'action-label preserves foreground');button.blur();const r=button.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;for(const state of ['hover','active']){await auditBridge().input({type:state==='hover'?'mouseMove':'mouseDown',x,y,...(state==='active'?{button:'left'}:{})});await sleep(200);const sample=document.createElement('i');sample.style.backgroundColor=state==='hover'?'var(--brand-hover)':'var(--brand-pressed)';sample.style.display='none';document.body.append(sample);check(getComputedStyle(button).backgroundColor===getComputedStyle(sample).backgroundColor,'primary '+state+' background '+theme+' scope '+i);sample.remove();check(getComputedStyle(button).color===expected,'primary '+state+' foreground');}await auditBridge().input({type:'mouseUp',x,y,button:'left'});await auditBridge().input({type:'mouseMove',x:10,y:700});const disabled=button.parentElement.querySelector('button:disabled');check(disabled.disabled&&getComputedStyle(disabled).color!==expected,'disabled primary uses disabled foreground');}}
await wait(()=>[...document.querySelectorAll('#cell-small img,#cell-large img')].every(x=>x.complete&&x.naturalWidth>0),'real thumbnails decoded');
const small=document.querySelector('#cell-small .composer-material__preview'),large=document.querySelector('#cell-large .composer-material-stack__layer');check(small.getBoundingClientRect().width>72&&large.getBoundingClientRect().width>200,'single and stacked thumbnails use cell geometry');for(const image of document.querySelectorAll('#cell-small img,#cell-large img'))check(getComputedStyle(image).objectFit==='contain','complete aspect preserved');check(document.querySelector('#compact-reference .composer-material-single').getBoundingClientRect().width===72,'draft references retain compact size');
for(const node of [small,document.querySelector('#cell-large .composer-material-stack__trigger')]){node.focus();check(getComputedStyle(node).backgroundColor==='rgba(0, 0, 0, 0)','no preselection background');}
for(const kind of ['info','success','error']){flushSync(()=>update({id:kind,message:'Event '+kind,kind}));await paint();const card=document.querySelector('.notification-card');check(card?.dataset.notificationKind===kind,'explicit notification kind');const expected=getComputedStyle(document.documentElement).getPropertyValue(kind==='error'?'--status-danger':kind==='success'?'--status-success':'--text-primary').trim();const sample=document.createElement('span');sample.style.color=expected;document.body.append(sample);check(getComputedStyle(card).color===getComputedStyle(sample).color,'semantic notification foreground');sample.remove();await sleep(2800);check(document.querySelector('.notification-card'),'notice lasts until 3 seconds');await wait(()=>!document.querySelector('.notification-card'),'notification expires',1000);}
flushSync(()=>show(false));flushSync(()=>update({id:'hidden',message:'Hidden event',kind:'error'}));await sleep(3150);check(!document.querySelector('.notification-card'),'hidden event remains hidden');flushSync(()=>show(true));await paint();check(document.querySelector('.notification-card')?.textContent.includes('Hidden event'),'lifetime starts on actual display');await sleep(2300);flushSync(()=>update({id:'new-event',message:'Same content',kind:'success'}));await sleep(900);check(document.querySelector('.notification-card')?.textContent.includes('Same content'),'old timer cannot close new event');await wait(()=>!document.querySelector('.notification-card'),'new event expires',2500);flushSync(()=>update({id:'new-identical-event',message:'Same content',kind:'success'}));await paint();check(document.querySelector('.notification-card'),'same content with new event ID displays');
await auditBridge().capture('notification-primary-thumbnails-dark');root.unmount();
// Exercise each production rendering entry. These are component-level lifetimes,
// with synthetic callbacks; the separate packaged-App script owns full-App evidence.
const lifecycleEntries=[];
const cardWith=text=>[...document.querySelectorAll('.notification-card')].find(card=>!text||card.textContent.includes(text));
async function expiry(entry,trigger,text,kind='info'){
 const started=performance.now();await trigger();await wait(()=>cardWith(text),entry+' actual production notice');
 check(cardWith(text).dataset.notificationKind===kind,entry+' explicit semantic kind');
 const displayed=performance.now();
 if(entry==='DirectorEditor export Card'){
  check(cardWith(text).closest('[data-notification-source=workspace]'),'Export acceptance belongs to the scene');
  await auditBridge().capture('director-accepted-after-job-list');
 }
 await sleep(Math.max(0,2800-(performance.now()-displayed)));check(cardWith(text),entry+' still visible after 2800ms');
 await wait(()=>!cardWith(text),entry+' expires after displayed three seconds',1000);lifecycleEntries.push({entry,status:'Passed',kind,observedElapsedMs:Math.round(performance.now()-started),visibleAtMs:2800});
}
async function nativeClick(element){check(element&&!element.disabled,'enabled lifecycle trigger');element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(element.contains(document.elementFromPoint(x,y)),'uncovered lifecycle trigger');for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x,y,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
const byLabel=(label,parent=document)=>[...parent.querySelectorAll('button')].find(button=>button.textContent.trim()===label||button.getAttribute('aria-label')===label);
let overlayControl;const overlayApi={listProviderInstallationDefinitions:async()=>({registryFingerprint:'notification-fixture',definitions:[]}),listProviderInstallations:async()=>[],listManagedProviderModels:async()=>[]};
function OverlayEntries(){const notices=useAppNotifications(),[settingsOpen,setSettingsOpen]=useState(false),[nested,setNested]=useState(false),[settings,setSettings]=useState(createDefaultVideoToolSettings),settingsInitialFocusRef=useRef(null),settingsDialogTriggerRef=useRef(null),newTaskDialogTriggerRef=useRef(null);const source={kind:'workspace',itemId:'lifecycle-canvas',sessionId:'visit-1'};overlayControl={...notices,setSettingsOpen,setNested,source};
 const runtime={api:overlayApi,session:{folders:[],workspaceItems:[]},language:'en',newTaskDialogOpen:false,newTaskDialogTriggerRef,closeNewTaskDialog(){},setPromptTemplateRequest(){},settingsInitialFocusRef,settingsDialogTriggerRef,closeSettingsDialog:()=>setSettingsOpen(false),settingsOpen,settingsInitialSection:'general',settings,setSettings,...notices,workspaceNotificationSource:source,t:{apiSettings:'Settings',close:'Close'}};
 const actions={createWorkspaceTask:async()=>{},saveSettings:async()=>{},failedPreferences:{},retryingPreferences:false,dismissPreferenceNotice(){},retryPreferences:async()=>{},locateGenerationSource:async()=>{}};
 return h('div',null,h(AppOverlays,{runtime,actions}),nested?h(ModalSurface,{open:true,portal:true,labelledBy:'lifecycle-child-title',notificationOwnerId:'lifecycle-child',surfaceClassName:'dialog-card lifecycle-child-dialog',backdropClassName:'modal-backdrop',onClose:()=>setNested(false)},h('h2',{id:'lifecycle-child-title'},'Confirmation stays open'),h('button',{onClick:()=>setNested(false)},'Keep editing')):null);
}
const overlayRoot=createRoot(document.body.appendChild(document.createElement('main')));flushSync(()=>overlayRoot.render(h(OverlayEntries)));await paint();
await expiry('AppOverlays app Card',()=>flushSync(()=>overlayControl.showToast('App lifecycle',undefined,'success')),'App lifecycle','success');
await expiry('AppOverlays workspace Card',()=>flushSync(()=>overlayControl.bindNotifications(overlayControl.source).showError('Canvas lifecycle')),'Canvas lifecycle','error');
flushSync(()=>overlayControl.setSettingsOpen(true));await wait(()=>document.querySelector('.settings-modal'),'actual AppOverlays Settings modal');
await expiry('AppOverlays Settings modal Card',()=>flushSync(()=>overlayControl.captureNotificationOperation().showError('Settings lifecycle')),'Settings lifecycle','error');
flushSync(()=>overlayControl.setNested(true));await wait(()=>document.querySelector('.lifecycle-child-dialog'),'actual owned child modal');
await expiry('AppOverlays child modal group Card',()=>flushSync(()=>overlayControl.captureNotificationOperation().showError('Child lifecycle')),'Child lifecycle','error');check(document.querySelector('.lifecycle-child-dialog'),'confirmation dialog is not an auto-closing notice');
flushSync(()=>overlayControl.setNested(false));flushSync(()=>overlayControl.setSettingsOpen(false));overlayRoot.unmount();await paint();
let preferenceControl,retries=0;function PreferenceEntry(){const[visible,setVisible]=useState(false),[failed,setFailed]=useState({appearanceTheme:'light'}),[dismissed,setDismissed]=useState();preferenceControl={setVisible,setFailed,failed,dismissed};return h(NotificationHost,{visible},h(UserPreferenceSaveNotice,{failed,retrying:false,language:'en',dismissedFingerprint:dismissed,onDismiss:setDismissed,onRetry:async()=>{retries++}}))}
const preferenceRoot=createRoot(document.body.appendChild(document.createElement('main')));flushSync(()=>preferenceRoot.render(h(PreferenceEntry)));await sleep(3150);check(!cardWith()&&!preferenceControl.dismissed,'preference failure does not consume lifetime before its Host displays');flushSync(()=>preferenceControl.setVisible(true));await wait(()=>cardWith('Theme'),'preference failure actually mounted');await nativeClick(byLabel('Retry saving'));check(retries===1&&preferenceControl.failed.appearanceTheme==='light','retry remains actionable and preserves failed settings');await sleep(2100);flushSync(()=>preferenceControl.setFailed({interfaceLanguage:'zh'}));
await expiry('UserPreferenceSaveNotice independent timer',async()=>{},'Language','error');check(preferenceControl.failed.interfaceLanguage==='zh'&&preferenceControl.dismissed,'new fingerprint expires without clearing failed preferences');preferenceRoot.unmount();await paint();
let directorSequence=0,directorExports=0;const scene={id:'notification-scene',revision:1,createdAt:'2026-10-29T00:00:00Z',updatedAt:'2026-10-29T00:00:00Z',content:createDirectorSceneContent('Notification scene',()=> 'notification-object-'+directorSequence++)};
const jobs=[];
const directorApi={
 onDirectorChanged:()=>()=>{},listDirectorExports:async()=>structuredClone(jobs),
 startDirectorExport:async request=>{
  check(request.kind==='image'&&Number.isInteger(request.imageFrame)&&request.sceneId===scene.id&&request.expectedRevision===scene.revision,'Current keyframe export identity');
  const job={id:'fixture-still',sceneId:scene.id,sceneRevision:scene.revision,title:scene.content.title,kind:'image',state:'queued',completedFrames:0,frameCount:1,fps:30,durationSeconds:1/30,width:1080,height:1920,createdAt:scene.createdAt,updatedAt:scene.updatedAt};
  jobs.push(job);return structuredClone(job);
 },
 getDirectorScene:async()=>structuredClone(scene),listDirectorRecoveries:async()=>[],exportDirectorKeyframes:async request=>{check(request.sceneId===scene.id&&request.expectedRevision===scene.revision&&request.shotId===scene.content.activeShotId&&!('imageFrame' in request),'Keyframe ZIP export identity');directorExports++;return{cancelled:false,count:2}},readDirectorTexture:async()=>{throw Error('No texture lookup expected')},saveDirectorScene:async request=>{scene.revision++;scene.content=structuredClone(request.content);return structuredClone(scene)},checkpointDirectorScene:async request=>({...request,id:'notification-recovery',revision:request.expectedRevision+1,updatedAt:'2026-10-29T00:00:00Z'})};
const directorHost=document.body.appendChild(document.createElement('main'));directorHost.style.height='100vh';
const directorRoot=createRoot(directorHost);flushSync(()=>directorRoot.render(h(DirectorEditor,{api:directorApi,sceneId:scene.id,language:'en',onBack:async()=>{},onPublished:async()=>{},onOpenScene:async()=>{},onOpenTarget:async()=>{}})));await wait(()=>document.querySelector('.director-editor[data-phase=ready]'),'actual DirectorEditor ready');
async function confirmExport(label){
 const count=directorExports+jobs.length;
 await nativeClick(byLabel('Export',document.querySelector('.director-editor')));
 await nativeClick(await wait(()=>byLabel(label),'actual director export menu'));
 const confirmation=await wait(()=>document.querySelector('.director-export-confirm'),'export confirmation');
 check(count===directorExports+jobs.length,'Export submitted before confirmation');
 await nativeClick(byLabel('Confirm export',confirmation));
}
await confirmExport('All keyframes');
const receipt=await wait(()=>document.querySelector('.director-zip-result[role=status]'),'keyframe ZIP receipt');
check(receipt.textContent.includes('Keyframe PNGs exported · 2')&&directorExports===1,'ZIP count and export identity');
await sleep(3100);check(receipt.isConnected,'ZIP receipt remains until dismissed');
await auditBridge().capture('director-zip-receipt');
await nativeClick(byLabel('Dismiss notification',receipt));check(!receipt.isConnected,'ZIP receipt dismissed');
await confirmExport('Current keyframe');
await wait(()=>document.querySelector('.director-job-card[data-export-id=fixture-still]'),'accepted local export');
check(!cardWith('Export accepted'),'Workspace toast entered the jobs modal');
await expiry('DirectorEditor export Card',()=>nativeClick(byLabel('Close',document.querySelector('.director-jobs-dialog'))),'Export accepted · 1080 × 1920','success');
check(directorExports===1&&jobs.length===1&&scene.content.title==='Notification scene','Each simulated export ran once and preserved the scene');
directorRoot.unmount();directorHost.remove();await paint();
const storyboardBookId='notification-book',draft={prompt:'Preserved notification draft',parameters:{},contextSelections:[],mediaSelections:[]},column={bookId:storyboardBookId,columnId:'text',kind:'text',title:'Description',revision:1,options:[],binding:{kind:'prompt',role:'visual',semanticOrder:0}},cell={bookId:storyboardBookId,rowId:'row',columnId:'text',cellId:'notification-cell',valueRevision:1,draftRevision:1,draft,value:{kind:'text',text:'Original adopted body'}};
const storyboardDocument={book:{bookId:storyboardBookId,title:'Notice book',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'now',updatedAt:'now'},columns:[column],rows:[{bookId:storyboardBookId,rowId:'row',shotNumber:'1',orderKey:0,title:'',revision:1}],cells:[cell]},storyboardApi={listStoryboardCellVersions:async()=>[],listStoryboardCellGenerations:async()=>[],onStoryboardGenerationChanged:()=>()=>{},onStoryboardChanged:()=>()=>{},getStoryboardDraftReferencePreviews:async()=>[]},controller=new StoryboardEditorController(storyboardApi,storyboardBookId,'notice-host');
const storyboardRoot=createRoot(document.body.appendChild(document.createElement('main')));flushSync(()=>storyboardRoot.render(h(StoryboardCellComposer,{api:storyboardApi,controller,cell,column,document:storyboardDocument,catalog:{schemaVersion:1,models:[],defaults:{},retiredModels:[]},language:'en',onClose:async()=>{throw Error('Simulated local close failure')}})));await wait(()=>byLabel('Close cell editor'),'actual StoryboardCellComposer ready');
await expiry('StoryboardCellComposer failure Card',()=>nativeClick(byLabel('Close cell editor')),undefined,'error');check(document.querySelector('textarea[aria-label="Cell generation prompt"]').value===draft.prompt&&cell.value.text==='Original adopted body','notification expiry preserves original cell and generation draft');
await auditBridge().capture('storyboard-draft-after-failure-notice');storyboardRoot.unmount();controller.dispose();
return{passed:true,lifecycleEntries};
});`,
  })
  expect(result.passed).toBe(true)
  expect(result.lifecycleEntries.map(entry => entry.entry)).toEqual([
    'AppOverlays app Card', 'AppOverlays workspace Card',
    'AppOverlays Settings modal Card', 'AppOverlays child modal group Card', 'UserPreferenceSaveNotice independent timer',
    'DirectorEditor export Card', 'StoryboardCellComposer failure Card',
  ])
  expect(result.lifecycleEntries.every(entry => entry.status === 'Passed')).toBe(true)
}, 140000)
