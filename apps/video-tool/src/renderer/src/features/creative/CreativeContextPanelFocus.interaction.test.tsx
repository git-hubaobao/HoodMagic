import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

type PanelFocusCase = Readonly<{ language: 'zh' | 'en'; theme: 'dark' | 'light'; width: number; height: number; zoom: 1 | 1.25 }>

const auditModule = ({ language, theme, width, height, zoom }: PanelFocusCase) => `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {flushWorkspaceNavigation,navigateWorkspace} from '/src/renderer/src/app/workspaceNavigation.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const language=${JSON.stringify(language)},theme=${JSON.stringify(theme)},zh=language==='zh',c=(a,b)=>zh?a:b;
const viewport=${JSON.stringify({ width, height, zoom })};
const at='2026-11-13T00:00:00.000Z',base={revision:1,createdAt:at,updatedAt:at};
const state={projects:[{...base,kind:'project',id:'focus-project',value:{title:'Focus project',creationMode:'mixed',brief:'',lifecycle:'active'}}],sessions:[{...base,kind:'session',id:'focus-session',projectId:'focus-project',value:{title:'Focus conversation',workspaceId:'focus-workspace',role:'primary',draft:'',draftContext:[],messages:[]}}],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
state.documents.push({...base,kind:'document',id:'focus-document',projectId:'focus-project',value:{title:'Requested native document',text:'The original requested document remains editable in its native materials host.'}});
state.sessions.push({...base,kind:'session',id:'focus-session-next',projectId:'focus-project',value:{title:'Next owning conversation',workspaceId:'focus-workspace-next',role:'primary',draft:'',draftContext:[],messages:[]}});
const calls=[],errors=[],barriers=[];let hold=false,rejectNext=false,release;
const unregister=workspaceLeaveBarrier.register({id:'context-focus-delayed-save-fixture',prepare:async()=>{
 barriers.push('prepare');if(hold){hold=false;await new Promise(resolve=>release=()=>{release=undefined;resolve()});}
 if(rejectNext){rejectNext=false;barriers.push('refused');throw Error('Fixture save refused before navigation');}
 barriers.push('saved');
}});
const api={onCreativeConversation:()=>()=>{},animation:{listCatalog:async()=>({items:[],total:0})},listStoryboardBooks:async()=>({items:[],total:0}),listDirectorScenes:async()=>({items:[]}),creative:async request=>{
 calls.push(structuredClone(request));
 if(request.type==='sessionTools')return{result:[]};
 if(request.type==='snapshot')return{snapshot:structuredClone(state)};
 if(request.type==='conversationEvents')return{result:{events:[],lastSequence:0}};
 if(['effectGates','toolApprovals','nativeContinuations','extensions','directoryGrants'].includes(request.type))return{result:[]};
 if(request.type==='readiness')return{result:{runtime:{state:'ready',version:'1.19.5'},effectiveModel:{modelConfigId:'local-fixture',label:'Local model',source:'settings'},model:{state:'ready'},models:[{modelConfigId:'local-fixture',label:'Local model',providerLabel:'Fixture',state:'ready'}],canSubmit:true,blockers:[],run:{state:'idle'},queue:[]}};
 throw Error('Unexpected context-focus fixture request '+request.type);
}};
sessionStorage.clear();localStorage.clear();sessionStorage.setItem('creative-project','focus-project');sessionStorage.setItem('creative-session','focus-session');
document.documentElement.dataset.theme=theme;document.documentElement.lang=language;
const host=document.createElement('main');host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';document.body.append(host);
const root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language,items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(){}})));
const panel=()=>host.querySelector('[data-context-kind]'),header=()=>host.querySelector('.creative-header');
const resultTrigger=()=>button(c('任务面板','Task panel'),header()),materialTrigger=()=>{const tree=host.querySelector('.creative-tree-container');if(tree.getBoundingClientRect().width===0||getComputedStyle(tree).display==='none')return null;return tree.querySelector('[data-project-drag-id=focus-project] .action-menu-trigger')},openMaterials=async()=>{if(window.innerWidth<=860&&host.querySelector('.creative-tree-container').dataset.open!=='true')await click(header().querySelector('.creative-tree-toggle'));const trigger=host.querySelector('[data-project-drag-id=focus-project] .action-menu-trigger');await click(trigger);await wait(()=>document.querySelector('[role=menu]'),'project menu');await click(button(c('项目资料','Project materials'),document.querySelector('[role=menu]')));return trigger};
const key=async(keyCode,modifiers=[])=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode,modifiers});await paint()};
const focused=()=>({tag:document.activeElement?.tagName,label:document.activeElement?.getAttribute('aria-label'),text:document.activeElement?.textContent?.trim().slice(0,90)});
const settle=async()=>{await flushWorkspaceNavigation();await paint();};
const finishSave=async()=>{check(release,'A pending save barrier must exist');release();await settle()};
const expectDialog=()=>{check(panel()?.getAttribute('role')==='dialog'&&panel()?.getAttribute('aria-modal')==='true','Container width activates the actual modal context panel');check(panel().contains(document.activeElement),'Focus belongs to the open context panel: '+JSON.stringify(focused()));};
runRendererAudit(async()=>{
 // The initial about:blank zoom is not an observed loaded-page geometry. Apply
 // the requested viewport through the existing loaded-page readiness bridge.
 await auditBridge().viewport(viewport);await paint();
 const geometry={requested:viewport,innerWidth:window.innerWidth,innerHeight:window.innerHeight,workspaceWidth:host.querySelector('.creative-workspace').getBoundingClientRect().width,devicePixelRatio:window.devicePixelRatio};
 check(Math.abs(geometry.innerWidth-viewport.width/viewport.zoom)<=1&&Math.abs(geometry.innerHeight-viewport.height/viewport.zoom)<=1,'Loaded-page CSS viewport matches the requested native size and zoom: '+JSON.stringify(geometry));
 check(geometry.workspaceWidth<=1050,'The measured workspace activates the production context-overlay breakpoint: '+JSON.stringify(geometry));
 await wait(()=>host.querySelector('.creative-composer')?.dataset.sessionId==='focus-session'&&resultTrigger(),'owning conversation is ready');await paint();
 const results=resultTrigger();hold=true;await click(results);await wait(()=>release,'delayed results opening barrier');
 check(host.inert&&!panel(),'Results stays closed while the actual workspace save barrier is pending');
 await finishSave();await wait(()=>panel()&&!host.inert,'results opens only after navigation unlock');expectDialog();
 check(results.getAttribute('aria-expanded')==='true','The original results control owns the open state');
 await key('Tab');expectDialog();await key('Tab',['shift']);expectDialog();
 hold=true;await click(button(c('关闭','Close'),panel()));await wait(()=>release,'delayed results closing barrier');
 check(host.inert&&panel()?.dataset.contextKind==='tools','Results remains mounted while its closing save barrier is pending');
 await finishSave();await wait(()=>!panel()&&!host.inert,'results closes after navigation unlock');await paint();
 check(document.activeElement===results,'Closing results returns to its exact original control: '+JSON.stringify(focused()));
 await auditBridge().capture('context-results-focus-return-'+theme+'-'+language);

 const materials=await openMaterials();await settle();await wait(()=>panel()?.dataset.contextKind==='materials'&&!host.inert,'materials opens');expectDialog();
 const beforeComposition=barriers.length,close=button(c('关闭','Close'),panel());close.focus();
 flushSync(()=>close.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true,keyCode:229,bubbles:true,cancelable:true})));await paint();
 check(panel()&&barriers.length===beforeComposition&&document.activeElement===close,'Composing Escape neither closes the panel nor starts a save or moves focus');
 hold=true;await key('Escape');await wait(()=>release,'delayed materials Escape barrier');check(host.inert&&panel(),'Escape retains the panel until its save completes');
 await finishSave();await wait(()=>!panel()&&!host.inert,'materials Escape after navigation unlock');await paint();
 check(document.activeElement===materials,'Escape returns to the actual materials control: '+JSON.stringify(focused()));

 await openMaterials();await settle();await wait(()=>panel()&&!host.inert,'materials reopened');expectDialog();
 const refusedClose=button(c('关闭','Close'),panel());rejectNext=true;hold=true;await click(refusedClose);await wait(()=>release,'held refused closing save');
 await finishSave();await wait(()=>host.querySelector('.creative-error[role=alert]')&&!host.inert,'save refusal remains in the owning workspace');
 check(panel()?.dataset.contextKind==='materials'&&document.activeElement===refusedClose,'Refused save preserves the panel and restores its actual focused control: '+JSON.stringify(focused()));
 await click(refusedClose);await settle();await wait(()=>!panel()&&!host.inert,'explicit close after save recovery');await paint();
 check(document.activeElement===materials,'Explicit retry retains the original materials opener');
 await auditBridge().capture('context-materials-save-refusal-focus-'+theme+'-'+language);

 if(host.querySelector('.creative-tree-container').dataset.open==='true'){await key('Escape');await wait(()=>host.querySelector('.creative-tree-container').dataset.open==='false','project drawer closes independently')};
 // A later already-dispatched navigation may queue while the save is pending.
 // Use the real row handler to invalidate the old context scope; this is an
 // adversarial serialized event, not a physical click through an inert stage.
 hold=true;await click(resultTrigger());await wait(()=>release,'held opening before a queued conversation change');
 const nextScope=document.createElement('button');nextScope.textContent='New scope focus';document.body.append(nextScope);nextScope.focus();
 flushSync(()=>host.querySelector('[data-testid="creative-session-row"][data-session-id="focus-session-next"]').click());
 await finishSave();await wait(()=>host.querySelector('.creative-composer')?.dataset.sessionId==='focus-session-next'&&!host.inert,'queued next conversation owns the workspace');await paint();
 check(!panel()&&document.activeElement===nextScope,'An old-scope context request cannot open or steal focus after a queued conversation change');
 nextScope.remove();flushSync(()=>host.querySelector('[data-testid="creative-session-row"][data-session-id="focus-session"]').click());await settle();await wait(()=>host.querySelector('.creative-composer')?.dataset.sessionId==='focus-session'&&!host.inert,'original conversation restored explicitly');

 // A queued obsolete panel request may not reclaim focus after this workspace
 // leaves. The external control belongs to the next host, outside view-stage.
 hold=true;await click(resultTrigger());await wait(()=>release,'held opening before workspace leaves');
 flushSync(()=>root.unmount());const next=document.createElement('button');next.textContent='Next workspace focus';document.body.append(next);next.focus();
 await finishSave();await paint();check(!panel()&&document.activeElement===next,'An unmounted context request cannot reopen or steal the next workspace focus');
 check(!calls.some(request=>['send','saveDocument','createSession','createProject','control'].includes(request.type)),'Panel focus and save-barrier checks do not create, send or take over native work');
 next.remove();
 // Initial native document navigation can mount while an outer navigation still
 // owns the inert stage, and resolves its fallback session after the snapshot.
 const locatedRoot=createRoot(host);await navigateWorkspace(()=>flushSync(()=>locatedRoot.render(h(CreativeAssistantWorkspace,{api,language,items:[],initialLocation:{projectId:'focus-project',documentId:'focus-document'},onOpenTask:async()=>{},onOpenSettings(){},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(){}}))));
 await settle();await wait(()=>panel()?.dataset.contextKind==='materials'&&!host.inert,'initial native document after fallback session and navigation unlock');expectDialog();
 check(panel().querySelector('[data-document-id="focus-document"]'),'Initial native location reveals its exact document');
 const locatedMaterials=host.querySelector('.creative-header > div');await click(button(c('关闭','Close'),panel()));await settle();await wait(()=>!panel()&&!host.inert,'initial native context close');await paint();
 check(document.activeElement===locatedMaterials,'Initial native document context returns to the owning materials control');
 flushSync(()=>locatedRoot.unmount());unregister();host.remove();
 return{language,theme,geometry,resultsWaitsForSave:true,closeWaitsForSave:true,resultsReturnsToExactTrigger:true,materialsEscapeReturnsToExactTrigger:true,focusTrapped:true,compositionEscapeIgnored:true,failedSaveKeepsPanelAndFocus:true,changedSessionCannotOpenOrStealFocus:true,unmountedRequestCannotStealFocus:true,initialLocationWaitsForFallbackSessionAndUnlock:true,barriers,evidence:'Production React workspace, shared navigation/save barrier and modal focus hook in isolated offscreen Electron with a delayed/refused save participant and read-only API fixture; native Tab/Escape, synthetic composing and queued navigation events. Packaged UI, production Main, physical IME and real suppliers are separate evidence.'};
});
`

it.each<PanelFocusCase>([
  { language: 'zh', theme: 'dark', width: 1280, height: 820, zoom: 1.25 },
  { language: 'en', theme: 'light', width: 800, height: 640, zoom: 1 },
])('preserves modal context focus across the workspace save barrier ($theme/$language, zoom $zoom)', async (variant) => {
  const { result } = await runElectronRendererAudit({
    label: `creative-context-panel-focus-${variant.theme}-${variant.language}`,
    evidenceDirectory: 'creative-assistant-ux-2026-11-09/native-tools-2026-11-12/package-ui',
    width: variant.width, height: variant.height, zoom: variant.zoom, graphics: 'software', timeoutMs: 55_000,
    module: auditModule(variant),
  })
  expect(result).toMatchObject({ language: variant.language, theme: variant.theme, resultsWaitsForSave: true, closeWaitsForSave: true, resultsReturnsToExactTrigger: true, materialsEscapeReturnsToExactTrigger: true, focusTrapped: true, compositionEscapeIgnored: true,failedSaveKeepsPanelAndFocus: true, changedSessionCannotOpenOrStealFocus: true, unmountedRequestCannotStealFocus: true, initialLocationWaitsForFallbackSessionAndUnlock: true })
}, 65_000)
