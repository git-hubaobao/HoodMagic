import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// Actual App, sidebar and workspace content. In-memory bridge only; WebGL and mouse input
// are real. The separate workspace suite exercises the real gizmo drag path.
const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import App from '/src/renderer/src/App.tsx';
import {createDefaultVideoToolSettings} from '@hoodmagic/storage';
import {createDirectorSceneContent} from '/src/shared/workbench/directorDefaults.ts';
import {DirectorEditorViewport} from '/src/renderer/src/features/director/three/DirectorEditorViewport.ts';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,auditCheckpoint as checkpoint,assertAudit as check,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,setAuditValue as setValue,nextPaint as paint,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
let settings=createDefaultVideoToolSettings(),sequence=0,engine,scene={id:'scene-compact',revision:5,createdAt:'2026-10-01T00:00:00Z',updatedAt:'2026-10-01T00:00:00Z',content:{...createDirectorSceneContent('Compact scene',()=> 'entity-'+sequence++),exportPreset:{resolution:'1080p',aspect:'9:16',fps:30}}},copies=[],exportCalls=0,zoomFactor=1;
const listeners=new Set(),copy=value=>structuredClone(value),session={projects:[],conversations:[],folders:[],workspaceItems:[]};
const longTitle='Long scene title with readable wrapping and a retained original name · '.repeat(2),longCamera='CameraWithAnUnbrokenNameThatMustWrapWithoutClippingItsSavedSceneVersion'.repeat(2);
const fixtureJob=(id,state,title)=>({id,sceneId:scene.id,sceneRevision:scene.revision,title,kind:'video',state,completedFrames:state==='completed'?150:0,frameCount:150,fps:30,durationSeconds:5,width:1080,height:1920,createdAt:scene.createdAt,updatedAt:scene.updatedAt,...(state==='failed'?{errorCode:'director_export_unavailable'}:{})});
const jobs=[fixtureJob('completed-normal','completed','Compact scene'),fixtureJob('failed-long','failed',longTitle),fixtureJob('completed-long','completed',longTitle)];
const exportRequests=[],keyframeRequests=[],dialogLayouts=[],menuOrders=[];
const known={
 projectFileWindow:false,
 async listCanvasPlugins(){return {plugins:[],statuses:[]}},
 async creative(request){
   const doc={pluginId:'director',id:scene.id,title:scene.content.title,revision:scene.revision,attachable:true}
   if(request.action==='list')return {result:{available:['director'],documents:[doc],boards:[]}}
   if(request.action==='read')return {result:doc}
   throw new Error('Unhandled action '+request.action)
 },
 async getSettings(){return settings},async getSessionState(){return session},async listProviderRuntimeCatalog(){return {schemaVersion:1,models:[],retiredModels:[],defaults:{}}},
 async listAssets(){return {items:[],rejectedItems:[],pageNumber:1,pageSize:60,totalCount:0}},async listAssetGroups(){return {groups:[]}},
 async getWorkbenchLibraryStatus(){return {connections:[],interruptedBatchCount:0,publicationWarnings:0,searchScope:'known-library'}},
 async listDirectorScenes(){return {revision:scene.revision,items:[{id:scene.id,title:scene.content.title,revision:scene.revision,objectCount:scene.content.objects.length,cameraCount:scene.content.cameras.length,shotCount:scene.content.shots.length,durationSeconds:5,createdAt:scene.createdAt,updatedAt:scene.updatedAt}],total:1}},
 async getDirectorScene(){return copy(scene)},async listDirectorRecoveries(){return copy(copies)},
 async checkpointDirectorScene(request){const recovery={id:'checkpoint',sceneId:scene.id,clientId:request.clientId,revision:request.expectedRevision+1,baseRevision:request.baseRevision,content:copy(request.content),updatedAt:scene.updatedAt};copies=[recovery];return copy(recovery)},
 async saveDirectorScene(request){check(request.expectedRevision===scene.revision,'Save lost captured revision');scene={...scene,revision:scene.revision+1,content:copy(request.content)};copies=[];for(const listener of listeners)listener(scene.id);return copy(scene)},
 onDirectorChanged(listener){listeners.add(listener);return()=>listeners.delete(listener)},async listDirectorVersions(){return [0,1,2].map(index=>({sceneId:scene.id,revision:scene.revision-index,content:{...copy(scene.content),...(index?{title:longTitle,cameras:scene.content.cameras.map(camera=>({...copy(camera),name:longCamera}))}:{})},savedAt:scene.updatedAt}))},
 async listDirectorExports(){return copy(jobs)},async getDirectorExport(id){return copy(jobs.find(job=>job.id===id))},
 async startDirectorExport(request){exportCalls++;exportRequests.push(copy(request));check(request.sceneId===scene.id&&request.expectedRevision===scene.revision,'Export crossed scene or revision');check(request.shotId===scene.content.activeShotId,'Export lost its captured shot');check(JSON.stringify(request.spec)===JSON.stringify(scene.content.exportPreset),'Export replaced authored request spec');const job={...fixtureJob('export-fixture-'+exportCalls,'queued',scene.content.title),kind:request.kind,frameCount:request.kind==='image'?1:150};jobs.push(job);return copy(job)},
 async exportDirectorKeyframes(request){keyframeRequests.push(copy(request));check(request.sceneId===scene.id&&request.expectedRevision===scene.revision&&request.shotId===scene.content.activeShotId,'Keyframe export crossed scene, revision or shot');check(JSON.stringify(request.spec)===JSON.stringify(scene.content.exportPreset),'Keyframe export replaced authored request spec');return {cancelled:false,count:scene.content.cameras[0].keyframes.length}},
};
const api=new Proxy(known,{get(target,key){if(key in target)return target[key];if(typeof key==='string'&&key.startsWith('on'))return()=>()=>{};if(typeof key==='string'&&key.startsWith('list'))return async()=>[];return async()=>{throw new Error('Unimplemented fixture: '+String(key))}}});
Object.assign(window,{videoTool:api});const host=document.createElement('div');host.id='root';document.body.append(host);const root=createRoot(host);
const update=DirectorEditorViewport.prototype.update;DirectorEditorViewport.prototype.update=function(...args){engine=this;return update.apply(this,args)};
async function click(element){element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(r.width>0&&r.height>0&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight,'Director control outside viewport');check(element.contains(document.elementFromPoint(x,y)),'Director control occluded: '+element.textContent);for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*zoomFactor,y:y*zoomFactor,...(type==='mouseMove'?{}:{button:'left'})});await paint()}
const ready=()=>wait(()=>visible('.director-editor[data-phase=ready]')&&engine&&!engine.closed&&engine.renderer.info.render.calls>0,'full App director WebGL',15000);
const geometries=[],inspectorLayouts=[];
const labels=language=>language==='zh'?['运镜视频','当前关键帧','全部关键帧','侧式轨迹图','俯视轨迹图','当前视角轨迹图']:['Camera motion video','Current keyframe','All keyframes','Side trajectory image','Top trajectory image','Current view trajectory image'];
const menu=async trigger=>{await click(trigger);return wait(()=>document.getElementById(trigger.getAttribute('aria-controls')),'owned topbar menu')};
const command=async(trigger,label)=>{const panel=await menu(trigger);await click(button(label,panel));await wait(()=>trigger.getAttribute('aria-expanded')==='false','menu closes after selection')};
const closeDialog=async(language,selector)=>{const dialog=visible(selector);await click(button(language==='zh'?'关闭':'Close',dialog));await wait(()=>!visible(selector),'dialog closed')};
const triggerColors=[];
const assertTopbar=async language=>{const trigger=visible('.director-export-menu > button'),more=visible('.director-more-actions > button');check(trigger?.textContent.trim()===(language==='zh'?'导出':'Export')&&!trigger.querySelector('svg')&&trigger.dataset.appearance==='primary','Export trigger is not a text-only primary action');check(more?.textContent.trim()===''&&more.querySelector('svg')&&more.getAttribute('aria-label')===(language==='zh'?'更多场景操作':'More scene actions')&&more.title===more.getAttribute('aria-label'),'More trigger lost icon-only accessibility');check(!document.querySelector('.director-editor-footer,.director-save-state,.director-editor-header output'),'Removed footer or save/version output returned');check(!document.querySelector('.director-editor-error'),'Unexpected editor error');await Promise.all(trigger.getAnimations().filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})));const state={hover:trigger.matches(':hover'),pressed:trigger.matches(':active'),focus:trigger.matches(':focus-visible')},probe=document.createElement('span');probe.style.background='var(--brand-'+(state.pressed?'pressed':state.hover?'hover':'solid')+')';trigger.append(probe);const actual=getComputedStyle(trigger).backgroundColor,expected=getComputedStyle(probe).backgroundColor;probe.remove();triggerColors.push({language,theme:document.documentElement.dataset.theme,...state,actual,expected});check(actual===expected,'Export primary color mismatch: '+JSON.stringify(triggerColors.at(-1)))};
const wrapLines=element=>{const range=document.createRange();range.selectNodeContents(element);return range.getClientRects().length};
const inspectDialog=async(language,kind,standard,name)=>{
 const selector=kind==='versions'?'.director-versions-dialog':'.director-jobs-dialog',trigger=visible('.director-more-actions > button');
 await command(trigger,kind==='versions'?(language==='zh'?'场景版本':'Scene versions'):(language==='zh'?'导出任务':'Exports'));
 const dialog=await wait(()=>visible(selector),'loaded '+kind+' dialog');await wait(()=>dialog.querySelectorAll(kind==='versions'?'.director-recovery-card':'.director-job-card').length>=3,'three populated '+kind+' cards');await Promise.all(dialog.getAnimations({subtree:true}).filter(animation=>animation.effect?.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})));await paint();
 const bounds=dialog.getBoundingClientRect(),body=dialog.querySelector('.director-dialog-body'),cards=[...dialog.querySelectorAll(kind==='versions'?'.director-recovery-card':'.director-job-card')];
 check(bounds.left>=-1&&bounds.top>=-1&&bounds.right<=innerWidth+1&&bounds.bottom<=innerHeight+1,'Dialog outside viewport');
 if(standard){check(bounds.width<=(kind==='versions'?680:720)+1&&bounds.height<=(kind==='versions'?580:600)+1,'Standard '+kind+' dialog exceeded compact bounds: '+JSON.stringify({width:bounds.width,height:bounds.height,maxHeight:getComputedStyle(dialog).maxHeight}));if(kind==='versions')check(cards[0].getBoundingClientRect().height<=155,'Ordinary version card exceeds 155px')}
 check(body.scrollWidth<=body.clientWidth+1,'Dialog body has horizontal overflow');
 const long=cards[1].querySelector(kind==='versions'?'.director-recovery-facts strong':'h3');check(wrapLines(long)>1&&long.scrollWidth<=long.clientWidth+1,'Long scene title did not wrap');
 if(kind==='versions'){const camera=cards[1].querySelector('.director-recovery-facts small');check(wrapLines(camera)>1&&camera.scrollWidth<=camera.clientWidth+1,'Long camera name clipped')}
 else for(const card of cards){const children=[...card.children].filter(child=>child.getClientRects().length),rects=children.map(child=>child.getBoundingClientRect()),used=Math.max(...rects.map(rect=>rect.bottom))-Math.min(...rects.map(rect=>rect.top));check(card.getBoundingClientRect().height-used<=36,'Job card contains a repeated empty block')}
 body.scrollTop=body.scrollHeight;await paint();const last=cards.at(-1).querySelector('button:last-child'),lastBounds=last.getBoundingClientRect(),scrollBounds=body.getBoundingClientRect();check(lastBounds.bottom<=scrollBounds.bottom+1&&lastBounds.top>=scrollBounds.top-1,'Last card action cannot be reached by scrolling');
 dialogLayouts.push({name,language,kind,width:bounds.width,height:bounds.height,ordinaryCardHeight:cards[0].getBoundingClientRect().height,scrollable:body.scrollHeight>body.clientHeight,wrappedTitleLines:wrapLines(long)});
 await auditBridge().capture('director-'+name+'-'+kind);await closeDialog(language,selector);await wait(()=>document.activeElement===trigger,'dialog focus returns to More trigger');
};
const assertViewportFocus=()=>{const viewport=visible('.director-viewport');check(viewport&&viewport.clientWidth>0&&viewport.clientHeight>0,'Viewport is unavailable');const focused=document.activeElement;if(focused?.matches('.director-editor button:focus-visible'))check(parseFloat(getComputedStyle(focused).outlineWidth)>=1||getComputedStyle(focused).boxShadow!=='none','No visible keyboard focus')};
const measure=(name,standard=false)=>{assertViewportFocus();const viewport=visible('.director-viewport').getBoundingClientRect(),timeline=visible('.director-timeline').getBoundingClientRect(),header=visible('.director-editor-header').getBoundingClientRect();check(document.querySelector('.app-shell .sidebar')&&document.querySelector('.app-shell .app-workspace > .workspace-content'),'Missing full AppShell');check(document.body.scrollWidth<=innerWidth+1,'Director widened AppShell');if(standard){check(viewport.height>=300,'Standard viewport below 400: '+viewport.height);check(timeline.height>=112&&timeline.height<=260,'Timeline budget: '+timeline.height);check(header.height<=50,'Scene toolbar is not one compact row: '+header.height)}check(Math.abs(engine.editorCamera.aspect-viewport.width/viewport.height)<.015,'Resize did not update editor projection');geometries.push({name,innerWidth,innerHeight,viewportHeight:viewport.height,viewportWidth:viewport.width,timelineHeight:timeline.height,headerHeight:header.height})};
runRendererAudit(async()=>{
 await wait(()=>document.visibilityState==='visible','owned Director audit page activation');
 for(const language of ['zh','en']){
  checkpoint(language+' mount');settings={...settings,interfaceLanguage:language};flushSync(()=>root.render(h(App)));await wait(()=>visible('.app-shell .app-workspace > .workspace-content')&&!visible('.loading-pane'),'full app initialized');checkpoint(language+' workspace ready');await paint();checkpoint(language+' initial paint');await Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{})));checkpoint(language+' finite animations finished');
  await click(button(language==='zh'?'工具箱':'Toolbox',visible('.sidebar')));await click(await wait(()=>visible('[data-return="dir:director"]'),'Director directory'));checkpoint(language+' Director navigation');await wait(()=>visible('.director-scene-open'),'scene catalog');await click(visible('.director-scene-open'));await ready();checkpoint(language+' scene WebGL ready');
  for(const [width,height] of [[1264,781],[1329,781],[1600,900]]){await auditBridge().viewport({width,height,zoom:1});zoomFactor=1;await paint();await paint();measure(language+'-'+width,true);await auditBridge().capture('director-fullapp-'+language+'-'+width)}
  await click(button(language==='zh'?'放大拍摄预览':'Enlarge camera preview'));check(visible('.director-viewport').dataset.view==='camera','Preview did not enlarge actual shooting view');await click(button(language==='zh'?'观察场景':'Observe scene'));check(visible('.director-composition-frame')&&engine.state.preview===true,'Fixed inset preview did not return');
  await click(button(scene.content.objects[2].name,visible('.director-object-list')));const checkbox=visible('.director-checkbox input');const box=checkbox.getBoundingClientRect();check(box.width<=18&&box.height<=18,'Locked checkbox still text sized');await click(checkbox);await workspaceLeaveBarrier.prepare('navigation');check(scene.content.objects[2].locked,'Actual lock checkbox did not persist');await click(checkbox);await workspaceLeaveBarrier.prepare('navigation');
  await click(button(language==='zh'?'记录机位':'Record camera pose',visible('.director-timeline')));await workspaceLeaveBarrier.prepare('navigation');check(scene.content.cameras[0].keyframes.some(key=>key.frame===0),'Timeline key did not persist');
  for(const theme of ['dark','light']){
   document.documentElement.dataset.theme=theme;
   await auditBridge().viewport({width:1329,height:781,zoom:1});zoomFactor=1;await paint();await assertTopbar(language);
   for(const kind of ['versions','jobs'])await inspectDialog(language,kind,true,language+'-'+theme+'-standard');
   for(const zoom of [1,1.25,1.5]){
    await auditBridge().viewport({width:980,height:640,zoom});zoomFactor=zoom;await paint();await paint();measure(language+'-'+theme+'-'+zoom);
    const toggle=visible('.director-inspector-toggle');
    // The 56px rail gives Director its full function space. The inspector's
    // actual container breakpoint determines whether it is docked or a drawer.
    if(toggle)await click(button(language==='zh'?'属性':'Inspector',visible('.director-stage-toolbar')));
    else check(visible('.director-inspector-pane'),'Wide function space lost its docked inspector');
    const pane=await wait(()=>visible('.director-inspector-pane'),'reachable inspector');
    check(pane.getBoundingClientRect().right<=innerWidth+1,'Inspector outside viewport');
    const scroll=visible('.director-inspector-scroll');for(const detail of scroll.querySelectorAll('details'))detail.open=true;
    await paint();scroll.scrollTop=scroll.scrollHeight;await paint();check(scroll.scrollTop>0,'Inspector details cannot scroll');
    inspectorLayouts.push(toggle?'drawer':'docked');
    if(toggle){await click(button(language==='zh'?'关闭属性面板':'Close inspector'));check(!visible('.director-inspector-pane'),'Inspector did not close');}
    else check(!visible('.director-inspector-pane .director-mobile-close'),'Docked inspector exposed a drawer-only close action');
    await auditBridge().capture('director-fullapp-'+language+'-'+theme+'-'+Math.round(zoom*100));
    await assertTopbar(language);for(const kind of ['versions','jobs'])await inspectDialog(language,kind,false,language+'-'+theme+'-narrow-'+Math.round(zoom*100));
   }
  }
  await auditBridge().viewport({width:1329,height:781,zoom:1});zoomFactor=1;await paint();
  for(const [selector,expected] of [['.director-more-actions',language==='zh'?['场景版本','导出任务']:['Scene versions','Exports']],['.director-export-menu',labels(language)]]){
   const trigger=visible(selector+' > button'),panel=await menu(trigger),actual=[...panel.querySelectorAll('[role=menuitem]')].map(item=>item.textContent.trim());check(JSON.stringify(actual)===JSON.stringify(expected),'Topbar menu labels or order changed: '+JSON.stringify(actual));menuOrders.push({language,selector,actual});await auditBridge().capture('director-'+language+(selector.includes('export')?'-export-menu':'-more-menu'));
   await auditBridge().input({type:'keyDown',keyCode:'Escape'});await auditBridge().input({type:'keyUp',keyCode:'Escape'});await paint();check(trigger.getAttribute('aria-expanded')==='false'&&document.activeElement===trigger,'Menu Escape did not restore its trigger');
  }
  await click(button(language==='zh'?'保存':'Save',visible('.director-header-tools')));await workspaceLeaveBarrier.prepare('navigation');check(!document.querySelector('.notification-card'),'Saving produced an unwanted success notice');await click(visible('.director-editor-header .director-back'));await wait(()=>visible('.director-scene-open'),'saved scene catalog');await click(visible('.director-scene-open'));await ready();check(engine.state.content.title===scene.content.title,'Save/reopen changed scene');
  await setValue(visible('input[aria-label="'+(language==='zh'?'时间轴帧':'Timeline frame')+'"]'),'37');await wait(()=>engine.state.frame===37,'selected export frame');
  for(const [index,label] of labels(language).entries()){
   const trigger=visible('.director-export-menu > button'),before=exportRequests.length,keyBefore=keyframeRequests.length,view=engine.captureView();
   await command(trigger,label);check(exportRequests.length===before && keyframeRequests.length===keyBefore,'Export before confirmation');await click(button(language==='zh'?'确认导出':'Confirm export',visible('.director-export-confirm')));
   if(index===2){
    await wait(()=>keyframeRequests.length===keyBefore+1,'all keyframe export request');const request=keyframeRequests.at(-1);check(request.kind==='image'&&!('trajectory' in request)&&!('imageFrame' in request),'All-keyframes request changed protocol');
    await wait(()=>visible('.director-zip-result[role=status]')?.textContent.includes(language==='zh'?'关键帧 PNG 已导出':'Keyframe PNGs exported'),'visible keyframe ZIP success receipt');
    check(visible('.director-zip-result').closest('.director-editor').dataset.sceneId===scene.id,'ZIP receipt lost captured scene owner');await auditBridge().capture('director-'+language+'-keyframes-receipt');
   }else{
    await wait(()=>visible('.director-jobs-dialog')&&exportRequests.length===before+1,'captured export request');check(!visible('.notification-host'),'Scene notification entered unrelated jobs modal');const request=exportRequests.at(-1);
    check(request.kind===(index===0?'video':'image'),'Export kind changed');check(index===0?!('imageFrame' in request):request.imageFrame===37,'Export lost selected frame');check(index<3?!('trajectory' in request):request.trajectory?.kind===['side','top','editor'][index-3],'Trajectory request mapping changed');
    if(index===5)check(JSON.stringify(request.trajectory)===JSON.stringify({kind:'editor',position:view.position,target:view.target}),'Current-view trajectory lost observed camera pose');
    await wait(()=>visible('.director-job-card[data-export-id="export-fixture-'+exportCalls+'"]'),'accepted job with matching identity');await closeDialog(language,'.director-jobs-dialog');
   }
   if(visible('.director-zip-result'))await click(visible('.director-zip-result button'));if(visible('.notification-card'))await click(button(language==='zh'?'关闭通知':'Dismiss notification',visible('.notification-card')));check(!visible('.notification-card'),'Export receipt did not dismiss');
  }
  flushSync(()=>root.render(null));await paint();await paint();
 }
 check(listeners.size===0,'Director listeners leaked after full App cleanup');
 check(inspectorLayouts.includes('drawer')&&inspectorLayouts.includes('docked'),'Responsive matrix missed a real inspector layout');
 check(dialogLayouts.some(layout=>layout.kind==='versions'&&layout.scrollable)&&dialogLayouts.some(layout=>layout.kind==='jobs'&&layout.scrollable),'Dialog matrix missed scrollable content');
 return{geometries,dialogLayouts,menuOrders,triggerColors,exportRequests,keyframeRequests,realMouse:true,fullApp:true,previewExpanded:true,lockPersisted:true,saveReopen:true,exportEntry:true,exportCalls,providerCalls:0};
});
`
describe('compact director inside the complete AppShell', () => {
  it('meets standard viewport budgets and retains reachable controls under narrow windows and scale', async () => {
    const { result } = await runElectronRendererAudit<{
      exportRequests: Record<string, unknown>[]
      keyframeRequests: Record<string, unknown>[]
    }>({
      // Native WARP audits may start inactive/hidden on the desktop. Page
      // activation is test-owned; geometry, real RAF and input assertions stay.
      label: 'director-compact-fullapp', module, width: 1264, height: 781, graphics: 'warp', focusIsolation: true, evidenceDirectory: 'ux-20261216/C', timeoutMs: 240_000,
    })
    expect(result).toMatchObject({ fullApp: true, realMouse: true, previewExpanded: true, lockPersisted: true, saveReopen: true, exportCalls: 10, providerCalls: 0 })
    expect(result.exportRequests).toHaveLength(10)
    expect(result.keyframeRequests).toHaveLength(2)
    for (const request of [...result.exportRequests, ...result.keyframeRequests]) {
      expect(request).toMatchObject({ operationId: expect.any(String), sceneId: 'scene-compact', expectedRevision: expect.any(Number), shotId: 'entity-1', spec: { resolution: '1080p', aspect: '9:16', fps: 30 } })
    }
  }, 270_000)
})
