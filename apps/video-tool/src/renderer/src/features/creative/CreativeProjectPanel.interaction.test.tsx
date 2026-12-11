import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

it('uses shared material fields and explicit native links while preserving document IME, save barriers and project permission identities', async () => {
  const audit = await runElectronRendererAudit<{
    explicitLink: boolean; documentBarrier: boolean; failedDraftRetained: boolean; exactPermissionIdentities: boolean; layouts: number; evidence: string
  }>({
    label: 'creative-project-material-panel', evidenceDirectory: 'creative-assistant-ux-2026-11-09', width: 800, height: 800, graphics: 'warp', timeoutMs: 65_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeProjectDocument,CreativeProjectPermissions} from '/src/renderer/src/features/creative/CreativeProjectDocuments.tsx';
import {CreativeProjectObjectLinks} from '/src/renderer/src/features/creative/CreativeProjectObjectLinks.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,escapeAudit as escape,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const at='2026-11-11T00:00:00Z',record={revision:7,createdAt:at,updatedAt:at},calls=[],links=[],grants=[{id:'main-grant-real',revision:4,name:'Project material directory with a long human-readable label',active:true}];
let documentRecord={...record,kind:'document',id:'main-document-real',projectId:'project-real',value:{title:'Working script / 项目脚本',text:'First paragraph.\\n\\n'+('Readable project notes with native IDs retained. '.repeat(35))}},language='en',failSave=false,linkedRefresh=0;
const api={animation:{listCatalog:async()=>({items:[{id:'native-animation-real',title:'A complete existing animation with a long descriptive title',revision:12}],total:1})},listStoryboardBooks:async()=>({items:[],total:0}),listDirectorScenes:async()=>({items:[]}),creative:async request=>{calls.push(structuredClone(request));
 if(request.type==='snapshot')return{snapshot:{projects:[],sessions:[],documents:[],tasks:[],work:[],links:structuredClone(links),events:[],lastSequence:0}};
 if(request.type==='linkObject'){check(request.projectId==='project-real'&&request.objectId==='native-animation-real'&&!('access' in request),'Link retains native identity and leaves permission to Main');links.push({...record,id:'main-link-real',kind:'link',projectId:'project-real',value:{objectKind:request.objectKind,objectId:request.objectId,relation:'reference',access:'read'}});return{result:{linkId:'main-link-real'}};}
 if(request.type==='control'){check(request.projectId==='project-real'&&request.scope==='object'&&request.targetId==='main-document-real','Human control retains exact project/document');return{result:{accepted:true}};}
 if(request.type==='saveDocument'){check(request.projectId==='project-real'&&request.documentId==='main-document-real'&&request.expectedRevision===documentRecord.revision,'Save uses exact Main document identity/revision');if(failSave)throw Error('local-save-failed');documentRecord={...documentRecord,revision:documentRecord.revision+1,value:{title:request.title,text:request.text}};return{result:{documentId:documentRecord.id,revision:documentRecord.revision}};}
 if(request.type==='directoryGrants')return{result:structuredClone(grants)};
 if(request.type==='directoryEntries'){check(request.projectId==='project-real'&&request.grantId==='main-grant-real','Browse is scoped to the actual permission');return{result:{directory:request.directory,entries:request.after?[{name:'second.png',relativePath:'actual/second.png',kind:'file'}]:[{name:'nested',relativePath:'actual/nested',kind:'directory'},{name:'first.png',relativePath:'actual/first.png',kind:'file'}],...(!request.after?{next:'opaque-page-token'}:{})}};}
 if(request.type==='grantDirectory'||request.type==='cloudUploadPermission')return{result:{accepted:true}};
 if(request.type==='importDirectoryFiles'){check(request.projectId==='project-real'&&request.grantId==='main-grant-real'&&request.relativePaths.join(',')==='actual/first.png','Import uses selected actual grant/path');return{result:{accepted:true}};}
 if(request.type==='revokeDirectory'){check(request.projectId==='project-real'&&request.grantId==='main-grant-real'&&request.expectedRevision===4,'Revoke retains grant CAS');grants[0].active=false;return{result:{accepted:true}};}
 throw Error('Unexpected panel fixture request '+request.type);
}};
const host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';host.style.cssText='height:100vh;width:100vw;display:flex;align-items:flex-start;justify-content:flex-end;min-width:0';
const panel=host.appendChild(document.createElement('aside'));panel.style.cssText='box-sizing:border-box;width:300px;height:100vh;min-width:0;overflow:auto;padding:16px;background:var(--surface-1)';
const root=createRoot(panel),onSaved=async()=>{render()},onLinked=async()=>{linkedRefresh++};
function render(){flushSync(()=>root.render(h('div',{className:'creative-project-panel-section',style:{gap:20}},h(CreativeProjectObjectLinks,{api,projectId:'project-real',language,onLinked}),h(CreativeProjectDocument,{api,document:documentRecord,language,onSaved}),h(CreativeProjectPermissions,{api,projectId:'project-real',language}))))}
const doc=()=>panel.querySelector('[data-document-id="main-document-real"]'),permissions=()=>panel.querySelector('.creative-permissions'),editor=()=>doc().querySelector('textarea');
runRendererAudit(async()=>{
 render();await paint();await wait(()=>calls.some(call=>call.type==='snapshot')&&!button('Choose existing work',panel).disabled,'native choices loaded');
 check(button('Link to project',panel).disabled&&!calls.some(call=>call.type==='linkObject'),'Opening material panel performs no association');
 for(const label of panel.querySelectorAll('.creative-project-panel-field>label'))check(label.htmlFor&&document.getElementById(label.htmlFor),'Visible field labels resolve actual shared controls');
 check(panel.querySelector('.form-select .select-menu-button'),'Work type reuses the shared form selection control');
 await click(button('Choose existing work',panel));await wait(()=>document.querySelector('input[aria-label="Search work"]'),'shared searchable native catalog');await value(document.querySelector('input[aria-label="Search work"]'),'long descriptive');
 const nativeOption=document.querySelector('[role=option][data-value="native-animation-real"]');check(nativeOption,'Search exposes real native object identity');await click(nativeOption);await escape();
 check(!calls.some(call=>call.type==='linkObject')&&!button('Link to project',panel).disabled,'Selecting work remains read-only until explicit Link');
 await click(button('Link to project',panel));await wait(()=>panel.querySelector('[data-link-id="main-link-real"]')?.textContent.includes('read-only reference'),'Main authority projected in panel');
 check(linkedRefresh===1&&calls.filter(call=>call.type==='linkObject').length===1&&button('Link to project',panel).disabled,'Accepted association refreshes actual project once and prevents duplicate click');
 await click(button('Edit manually',doc()));await wait(()=>editor(),'document editor after real takeover');check(doc().querySelector('label[for="'+editor().id+'"]'),'Document content has a visible field label');
 await value(editor(),'Unsaved IME draft');flushSync(()=>editor().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中'})));
 const writesBeforeIme=calls.filter(call=>call.type==='saveDocument').length;let imeBlocked=false;try{await workspaceLeaveBarrier.prepare('navigation')}catch(error){imeBlocked=error.message.includes('Finish composing first')}
 check(imeBlocked&&calls.filter(call=>call.type==='saveDocument').length===writesBeforeIme&&editor().value==='Unsaved IME draft','Active IME blocks navigation without submitting or losing text');
 flushSync(()=>editor().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中'})));await value(editor(),'Human draft retained after storage failure');failSave=true;await click(button('Save document',doc()));await wait(()=>doc().querySelector('[role=alert]'),'save error feedback');
 check(editor().value==='Human draft retained after storage failure','Failed save preserves editable document draft');check(!calls.some(call=>call.type==='control'&&call.action==='release'),'Failure never releases human control');
 failSave=false;await workspaceLeaveBarrier.prepare('navigation');await paint();check(documentRecord.value.text==='Human draft retained after storage failure'&&documentRecord.revision===8,'Save barrier durably saves exact human draft before navigation');
 await value(editor(),'Final human draft');await click(button('Release to assistant',doc()));await wait(()=>!editor(),'release acknowledged after save');
 const releaseAt=calls.findIndex(call=>call.type==='control'&&call.action==='release'),savedAt=calls.findLastIndex(call=>call.type==='saveDocument');check(savedAt<releaseAt&&documentRecord.value.text==='Final human draft'&&documentRecord.revision===9,'Release follows saved real revision');
 await click(button('Grant local directory',permissions()));check(calls.some(call=>call.type==='grantDirectory'&&call.projectId==='project-real'),'Directory chooser retains current project');
 await click(button(grants[0].name,permissions()));await wait(()=>permissions().querySelector('.creative-files'),'actual granted directory listing');await click(button('Import first.png',permissions()));
 await click(button('Next page',permissions()));check(calls.some(call=>call.type==='directoryEntries'&&call.after==='opaque-page-token'),'File pagination uses opaque Main cursor');await click(button('Directory root',permissions()));
 const cloud=permissions().querySelector('details');check(!cloud.open&&!calls.some(call=>call.type==='cloudUploadPermission'),'Cloud permission is collapsed and never implicitly enabled');await click(cloud.querySelector('summary'));await click(button('Allow project upload',cloud));await click(button('Revoke upload grant',cloud));
 check(calls.filter(call=>call.type==='cloudUploadPermission').map(call=>call.enabled).join(',')==='true,false','Cloud permission remains explicit and revocable');
 // A long document preview and directory page share the parent's one scroll body.
 documentRecord={...documentRecord,value:{...documentRecord.value,text:'Project notes / 项目资料。'.repeat(110)}};let layouts=0;
 for(const nextLanguage of ['en','zh'])for(const theme of ['light','dark'])for(const width of [300,360]){
  language=nextLanguage;document.documentElement.dataset.theme=theme;panel.style.width=width+'px';render();await paint();await paint();
  check(panel.scrollWidth<=panel.clientWidth+1,'Material panel fits '+JSON.stringify({language,theme,width}));
  for(const element of panel.querySelectorAll('.creative-project-panel-section,.creative-document-text,.creative-files')){const css=getComputedStyle(element);check(!['auto','scroll'].includes(css.overflowY),'Project material subsection must not create a nested scroll surface');check(parseFloat(css.borderTopWidth)===0&&parseFloat(css.borderLeftWidth)===0,'Material section adds no decorative outline');}
  for(const field of panel.querySelectorAll('.creative-project-panel-field')){const control=field.querySelector('.select-menu-button');if(control){const outer=field.getBoundingClientRect(),inner=control.getBoundingClientRect();check(inner.width>0&&Math.abs(outer.left-inner.left)<1&&inner.right<=outer.right+1,'Shared material controls align with their visible field label');}}
  panel.scrollTop=0;await auditBridge().capture('materials-'+language+'-'+theme+'-'+width);layouts++;
 }
 language='en';render();await paint();await click(button('Revoke',permissions()));await wait(()=>!permissions().querySelector('.creative-files'),'revoked grant clears listing');check(!grants[0].active,'Revocation applied to exact grant');
 root.unmount();return{explicitLink:true,documentBarrier:true,failedDraftRetained:true,exactPermissionIdentities:true,layouts,evidence:'Production React project material subcomponents and shared UI in isolated Electron with API fixture. This does not verify production Main, packaged App or real supplier calls.'};
});`,
  })
  expect(audit.result).toMatchObject({ explicitLink: true, documentBarrier: true, failedDraftRetained: true, exactPermissionIdentities: true, layouts: 8 })
}, 80_000)

it('keeps a manually edited document read-only throughout save and release receipts and restores editing after a refused release', async () => {
  const { result } = await runElectronRendererAudit({
    label: 'creative-document-release-receipts', evidenceDirectory: 'creative-assistant-ux-2026-11-09', width: 800, height: 720, graphics: 'warp', timeoutMs: 45_000,
    module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeProjectDocument} from '/src/renderer/src/features/creative/CreativeProjectDocuments.tsx';
import {workspaceLeaveBarrier} from '/src/renderer/src/app/WorkspaceLeaveBarrier.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/features/creative/creative.css';
const at='2026-11-11T00:00:00Z',calls=[];let documentRecord={id:'release-document-real',kind:'document',projectId:'release-project-real',revision:7,createdAt:at,updatedAt:at,value:{title:'Editable script',text:'Original saved text'}},holdSave=true,holdRelease=true,refuseRelease=true,completeSave,completeRelease;
const api={creative:async request=>{calls.push(structuredClone(request));
 if(request.type==='saveDocument'){check(request.documentId===documentRecord.id&&request.projectId===documentRecord.projectId&&request.expectedRevision===documentRecord.revision,'Save preserves exact project/document/CAS through delayed receipt');if(holdSave)await new Promise(resolve=>completeSave=resolve);documentRecord={...documentRecord,revision:documentRecord.revision+1,value:{title:request.title,text:request.text}};return{result:{documentId:documentRecord.id,revision:documentRecord.revision}};}
 if(request.type==='control'){check(request.targetId===documentRecord.id&&request.projectId===documentRecord.projectId&&request.scope==='object','Control retains exact original target');if(request.action==='release'){if(holdRelease)await new Promise(resolve=>completeRelease=resolve);if(refuseRelease)throw Error('Fixture release refused before commit');}return{result:{accepted:true}};}
 throw Error('Unexpected document receipt fixture '+request.type);
}};
const host=document.body.appendChild(document.createElement('main'));host.className='creative-workspace';host.style.cssText='width:100vw;height:100vh;display:block;padding:24px;box-sizing:border-box';const root=createRoot(host);
const render=()=>flushSync(()=>root.render(h(CreativeProjectDocument,{api,document:documentRecord,language:'en',onSaved:async()=>render()}))),editor=()=>host.querySelector('textarea');
const nativeKey=async key=>{await auditBridge().input({type:'keyDown',keyCode:key});await auditBridge().input({type:'keyUp',keyCode:key});await paint()};
runRendererAudit(async()=>{
 render();await click(button('Edit manually',host));await wait(()=>editor(),'human editor');await value(editor(),'Human release draft');await click(button('Release to assistant',host));await wait(()=>completeSave,'held original save');
 check(editor().readOnly&&editor().getAttribute('aria-busy')==='true'&&button('Releasing…',host).disabled,'The whole handover locks the editable source while save is pending');
 editor().focus();await nativeKey('End');await nativeKey('Backspace');check(editor().value==='Human release draft','Native typing cannot change a source that is being saved for handover');check(!calls.some(call=>call.type==='control'&&call.action==='release'),'Release waits for save receipt');
 const concurrentBarrier=workspaceLeaveBarrier.prepare('navigation');check(calls.filter(call=>call.type==='saveDocument').length===1,'Navigation joins the current save without a second CAS write');await auditBridge().capture('document-release-save-pending');
 completeSave();await concurrentBarrier;await wait(()=>completeRelease,'held release acknowledgement');await wait(()=>host.querySelector('.primary-button')?.textContent==='Save document','save feedback settled while release remains pending');check(documentRecord.revision===8&&documentRecord.value.text==='Human release draft','Original human source is saved before release');
 check(editor().readOnly&&button('Save document',host).disabled,'Read-only remains active after save while the release receipt is pending');editor().focus();await nativeKey('End');await nativeKey('Backspace');check(editor().value==='Human release draft','Native typing cannot change a source while release is pending');await auditBridge().capture('document-release-control-pending');
 completeRelease();await wait(()=>host.querySelector('[role=alert]')&&!editor().readOnly,'refused release restores editing');check(editor().value==='Human release draft','A refused release preserves the complete human draft');
 editor().focus();await nativeKey('End');await nativeKey('Backspace');check(editor().value==='Human release draf','The same native keyboard becomes editable again after refusal');
 holdSave=false;holdRelease=false;refuseRelease=false;await value(editor(),'Final corrected human draft');await click(button('Release to assistant',host));await wait(()=>!editor(),'successful explicit release after correction');check(documentRecord.revision===9&&documentRecord.value.text==='Final corrected human draft','Retry saves the corrected draft using the next authoritative revision');
 check(calls.filter(call=>call.type==='saveDocument').length===2&&calls.filter(call=>call.type==='control'&&call.action==='release').length===2,'Each explicit handover has one save/control identity without background replay');
 await click(button('Edit manually',host));flushSync(()=>editor().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true,data:'中'})));const beforeIme=calls.length;await click(button('Release to assistant',host));await wait(()=>host.querySelector('[role=alert]'),'unchanged active IME refusal');check(editor()&&!editor().readOnly&&calls.length===beforeIme,'Active IME blocks release even before the controlled text changes');
 flushSync(()=>editor().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'中'})));await click(button('Release to assistant',host));await wait(()=>!editor(),'explicit release after IME finishes');check(calls.filter(call=>call.type==='saveDocument').length===2,'Unchanged completed composition does not invent a save');
 root.unmount();return{readOnlyAcrossBothReceipts:true,joinsPendingSave:true,refusedReleaseRetainsDraft:true,nativeEditingRestored:true,unchangedImeBlocksRelease:true,boundary:'Production React document component with delayed public API fixture receipts and native Electron key input. Production Main, package and real provider are separate evidence.'};
});`,
  })
  expect(result).toMatchObject({ readOnlyAcrossBothReceipts: true, joinsPendingSave: true, refusedReleaseRetainsDraft: true, nativeEditingRestored: true, unchangedImeBlocksRelease: true })
}, 60_000)
