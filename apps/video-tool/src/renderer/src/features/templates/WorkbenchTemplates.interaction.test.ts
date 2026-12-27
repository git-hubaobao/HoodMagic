import { cp, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const auditModule = `
import { createElement as h, StrictMode, useState, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { WorkbenchTemplatesView } from '/src/renderer/src/features/templates/WorkbenchTemplatesView.tsx';
import { CanvasTemplateSaveButton } from '/src/renderer/src/features/templates/CanvasTemplateSaveButton.tsx';
import { TemplateTransferDialog } from '/src/renderer/src/features/templates/TemplateTransferDialog.tsx';
import { TemplateTextButton } from '/src/renderer/src/features/templates/TemplateTextButton.tsx';
import { useTemplateTextTarget } from '/src/renderer/src/features/templates/useTemplateTextTarget.ts';
import { auditBridge, assertAudit as check, waitForAudit as wait, visibleAuditElement as visible, auditButton as button, setAuditValue as setValue, escapeAudit as escape, nextPaint as paint, assertWithinViewport, runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/components/generation/composer-parameters.css';
import legacyStyles from '/src/renderer/src/styles.css?raw';
// Production may emit legacy global focus rules after feature CSS; exercise that real cascade order.
const lateLegacyStyles=document.createElement('style');lateLegacyStyles.textContent=legacyStyles;


let currentZoom=1;const viewport=async size=>{currentZoom=size.zoom;return auditBridge().viewport(size);};
const click=async element=>{element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;check(x>=0&&y>=0&&x<innerWidth&&y<innerHeight,'Native click outside viewport');check(element.contains(document.elementFromPoint(x,y)),'Native click occluded: '+element.textContent);for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*currentZoom,y:y*currentZoom,...(type==='mouseMove'?{}:{button:'left'})});await paint();};
const host=document.createElement('main');host.style.cssText='height:100dvh;width:100%;min-width:0;background:var(--surface-app);color:var(--text-primary)';document.body.style.margin='0';document.body.append(host);
const root=createRoot(host), clone=value=>value===undefined?undefined:structuredClone(value);
const render=async component=>{flushSync(()=>root.render(h(StrictMode,null,component)));await paint();};
const clear=async()=>{flushSync(()=>root.render(null));await paint();};
const templates=new Map(), folders=[], listeners=new Set(), progressListeners=new Set(), projectListeners=new Set(), receipts=new Map(), captured=new Map(), projectImports=new Map();
const textsCopied=[];Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{textsCopied.push(text);}}});
let editContext,draftOperation;const prepareRequests=[];let draftCalls=0,editorCalls=0;const opened=[];let revision=1,sequence=0,mutationCalls=0,mutationWrites=0,dropMutationReply=false,prepareCalls=0,commitCalls=0,dropPrepareReply=true,dropCommitReply=true,instanceCalls=0,publishCalls=0,openCalls=0,inspectCalls=0,cancelCalls=0,blockPromptRead=false,releasePromptRead,selectedVersion;
const at=()=>new Date(Date.UTC(2026,8,30,0,0,sequence++)).toISOString();
const summary=(id,title,kind='prompt')=>({id,title,kind,description:'',tags:[],favorite:false,folderId:null,revision:1,version:kind==='canvas'?2:0,createdAt:at(),updatedAt:at(),legacyCompatibility:false});
const literal='柔和侧光，主体 {{subject}}。<script>window.templateExecuted=true</script>';
const p=summary('prompt-A','镜头灯光');templates.set(p.id,{template:{...p,previewText:literal},prompt:literal,versions:[]});
const canvas=summary('canvas-A','分镜结构 · 蓝图','canvas');
const version=n=>({version:n,createdAt:at(),nodeCount:n+1,edgeCount:1,outputCount:0,originalBytes:0,includesExamples:false,requiredSlots:[],externalDependencies:[],runtimeBindingHints:[]});
const versions=[version(2),version(1)];templates.set(canvas.id,{template:{...canvas,nodeCount:3,outputCount:0,requiredSlotCount:0},canvas:versions[0],versions});
const changed=()=>{revision++;for(const fn of listeners)fn();};
const error=code=>Object.assign(new Error(code),{code});
const api={
  async createCanvasTemplateDraft(r){draftCalls++;await new Promise(resolve=>setTimeout(resolve,50));if(!draftOperation){draftOperation=r.operationId;throw error('draft_reply_lost');}check(draftOperation===r.operationId,'Draft retry duplicated the accepted operation');return {workspaceItemId:'new-editing-canvas',title:r.title,folderId:r.folderId};},
  async openCanvasTemplateEditor(r){editorCalls++;return {workspaceItemId:'existing-editing-canvas',templateId:r.templateId,baseTemplateVersion:r.version,templateRevision:1,title:r.title,folderId:null};},
  onWorkbenchTemplatesChanged(fn){listeners.add(fn);return()=>listeners.delete(fn);},
  onWorkbenchTemplateProgress(fn){progressListeners.add(fn);return()=>progressListeners.delete(fn);},
  onProjectTransferProgress(fn){projectListeners.add(fn);return()=>projectListeners.delete(fn);},
  async listWorkbenchTemplateOperations(){return [...captured.values()].map(v=>({operationId:v.operationId,title:v.metadata.title,state:v.state,kind:'template_save',updatedAt:at(),running:false,resume:{kind:'canvas_save',request:v.request}}));},
  async queryWorkbenchTemplates(q){let rows=[...templates.values()].map(v=>v.template).filter(t=>t.kind===(q.kind||'prompt')&&Boolean(t.deletedAt)===Boolean(q.trash));if(q.favorite)rows=rows.filter(t=>t.favorite);if(Object.hasOwn(q,'folderId'))rows=rows.filter(t=>t.folderId===q.folderId);if(q.tag)rows=rows.filter(t=>t.tags.includes(q.tag));if(q.search)rows=rows.filter(t=>(t.title+' '+(templates.get(t.id).prompt||'')+' '+t.tags.join(' ')).includes(q.search));rows.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));return clone({revision,items:rows,folders,total:rows.length});},
  async getWorkbenchTemplate(id,v){const d=clone(templates.get(id));check(d,'Unknown template '+id);if(v)d.canvas=d.versions.find(item=>item.version===v);return d;},
  async mutateWorkbenchTemplates(r){mutationCalls++;const previous=receipts.get(r.operationId);if(previous){check(previous.request===JSON.stringify(r),'Retry changed its accepted payload');return clone(previous.receipt);}let ids=[],folderId;
    if(r.type==='create_folder'){folderId='folder-'+sequence;folders.push({id:folderId,name:r.name,parentId:r.parentId,position:folders.length,revision:1});}
    else if(r.type==='save_prompt'){const old=r.id?templates.get(r.id):undefined;if(old&&old.template.revision!==r.expectedRevision)throw error('template_revision_conflict');const id=r.id||'prompt-'+sequence;const t={...(old?.template||summary(id,r.metadata.title)),...clone(r.metadata),previewText:r.prompt.slice(0,200),revision:(old?.template.revision||0)+1,updatedAt:at()};templates.set(id,{template:t,prompt:r.prompt,versions:[]});ids=[id];}
    else if(r.type==='metadata'){const d=templates.get(r.id);if(d.template.revision!==r.expectedRevision)throw error('template_revision_conflict');d.template={...d.template,...clone(r.metadata),revision:d.template.revision+1,updatedAt:at()};ids=[r.id];}
    else if(r.type==='trash'||r.type==='restore'||r.type==='purge'){r.ids.forEach((id,i)=>{const d=templates.get(id);if(d.template.revision!==r.expectedRevisions[i])throw error('template_revision_conflict');});r.ids.forEach(id=>{const t=templates.get(id).template;if(r.type==='purge'){check(t.deletedAt,'Purged active template');templates.delete(id);}else {if(r.type==='trash')t.deletedAt=at();else delete t.deletedAt;t.revision++;}ids.push(id);});}
    else throw Error('Unexpected template mutation '+r.type);
    mutationWrites++;changed();const receipt={operationId:r.operationId,revision,templateIds:ids,...(folderId?{folderId}:{})};receipts.set(r.operationId,{request:JSON.stringify(r),receipt});if(dropMutationReply){dropMutationReply=false;throw error('template_operation_failed');}return clone(receipt);
  },
  async getCanvasTemplateEditContext(){return clone(editContext);},
  async getCanvasTemplateSave(id){return clone(captured.get(id));},
  async getCanvasTemplateSaveStatus(id){const inspection=clone(captured.get(id));return {operationId:id,state:inspection?.state??'not_found',running:false,canResume:!inspection,canCancel:inspection?.state!=='completed',...(inspection?{inspection}:{})};},
  async prepareCanvasTemplate(request){prepareCalls++;prepareRequests.push(clone(request));if(request.templateId&&request.expectedTemplateRevision!==templates.get(request.templateId).template.revision)throw error('template_revision_conflict');check(request.includeExamples===true,'New save discarded full results by default');check(request.expectedGraphRevision===7,'Capture used the latest graph instead of the accepted graph');const value={operationId:request.operationId,metadata:clone(request.metadata),graphRevision:7,sourceKind:'canvas',state:'captured',nodeCount:3,edgeCount:2,outputCount:0,originalBytes:0,includesExamples:request.includeExamples,requiredSlots:[],externalDependencies:[],runtimeBindingHints:[],request:clone(request)};captured.set(request.operationId,value);if(dropPrepareReply){dropPrepareReply=false;throw error('template_operation_failed');}return clone(value);},
  async commitCanvasTemplateSave(id){commitCalls++;const v=captured.get(id);if(v.state==='completed')return clone(v.savedTemplate);const t={...summary('saved-'+sequence,v.metadata.title,'canvas'),...v.metadata,version:1};templates.set(t.id,{template:t,canvas:version(1),versions:[version(1)]});v.state='completed';v.savedTemplate=t;changed();if(dropCommitReply){dropCommitReply=false;throw error('template_operation_failed');}return clone(t);},
  async getPromptTemplateImport(id){if(blockPromptRead){blockPromptRead=false;await new Promise(resolve=>releasePromptRead=resolve);}return undefined;},
  async inspectPromptTemplateImport(id){inspectCalls++;return undefined;},
  async cancelTemplateOperation(id){cancelCalls++;const v=captured.get(id);if(v&&v.state!=='completed')v.state='cancelled';return {operationId:id,state:v?.state==='completed'?'completed':v?'cancelled':'not_found'};},
  async getCanvasProjectImport(id){return clone(projectImports.get(id));},
  async prepareCanvasTemplateInstance(r){instanceCalls++;selectedVersion=r.version;const value={operationId:r.operationId,title:r.title,nodeCount:2,resultCount:0,outputCount:0,originalCount:0,originalBytes:0,externalDependencies:[],runtimeBindingHints:[],state:'inspected'};projectImports.set(r.operationId,value);return clone(value);},
  async publishCanvasProject(r){publishCalls++;const v=projectImports.get(r.operationId);v.state='published';v.published={workspaceItemId:'independent-template-instance',workflowId:'workflow-independent-template-instance-primary'};throw error('project_publish_reply_lost');},
  async cancelProjectTransfer(id){const value=projectImports.get(id);if(value&&value.state!=='published')value.state='cancelled';},
};
const findCard=title=>[...document.querySelectorAll('.template-card')].find(node=>node.querySelector('strong')?.textContent===title);
const preview=()=>visible('.template-preview-dialog');
const closePreview=async()=>{if(preview()){await click(button('关闭',preview()));await wait(()=>!preview(),'preview closed');}};
const openCard=async title=>{await closePreview();const card=await wait(()=>findCard(title),'template card '+title);await click(card.querySelector('.template-card-content'));await wait(()=>preview()?.querySelector('h2')?.textContent===title,'template detail '+title);};
const quietTrigger=async()=>{
  const el=visible('.template-text-trigger--canvas');
  await Promise.all(el.getAnimations().map(animation=>animation.finished.catch(()=>{})));
  await paint();
  const style=getComputedStyle(el),focused=el.matches(':focus-visible'),probe=document.createElement('span');
  probe.style.background=focused?'var(--focus-bg)':el.matches(':active')?'var(--surface-pressed)':el.matches(':hover')?'var(--surface-hover)':'transparent';
  if(focused){
    probe.style.outline='2px solid var(--focus-ring)';
    probe.style.outlineOffset='2px';
  }
  probe.style.position='absolute';
  el.append(probe);
  const expected=getComputedStyle(probe);
  check(style.backgroundColor===expected.backgroundColor&&style.boxShadow==='none',
    'Unexpected Canvas trigger surface: '+JSON.stringify({actual:style.backgroundColor,expected:expected.backgroundColor,shadow:style.boxShadow}));
  check(focused?style.outline===expected.outline&&style.outlineOffset===expected.outlineOffset:style.outlineStyle==='none',
    'Unexpected Canvas trigger focus indicator: '+JSON.stringify({focused,outline:style.outline,offset:style.outlineOffset,expected:expected.outline}));
  probe.remove();
  check(el.getBoundingClientRect().height>=32,'Canvas template trigger click area shrank');
};
const nativeKey=async keyCode=>{for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode});await paint();};
const dialog=()=>visible('.template-editor-dialog');
const createPrompt=async(title,text,drop=false)=>{await click(button('新建模板'));await wait(dialog,'prompt editor');await setValue(dialog().querySelector('input[required]'),title);await setValue(dialog().querySelector('textarea'),text);dropMutationReply=drop;await click(button('保存',dialog()));if(drop){await wait(()=>dialog()?.textContent.includes('上次保存的结果尚未确认'),'uncertain save');check(dialog().querySelector('textarea').readOnly,'Unacknowledged save allows payload to change');await click(button('查回并重试本次操作',dialog()));}await wait(()=>!dialog(),'saved editor close');await wait(()=>findCard(title),'saved prompt visible');};
const onPublished=async()=>{};
const onOpenCanvas=async id=>{opened.push(id);if(id==='independent-template-instance')openCalls++;};
let ownerControl,valueControl,getTargetState;
function TargetHarness(){const [owner,setOwner]=useState('chat-A'),[values,setValues]=useState({'chat-A':'prefix [middle] suffix','chat-B':'B must stay unchanged'}),[request,setRequest]=useState();const input=useRef(null);ownerControl=setOwner;valueControl=(v)=>setValues(x=>({...x,[owner]:v}));getTargetState=()=>({owner,values:clone(values)});const target=useTemplateTextTarget({kind:'chat',workspaceItemId:owner,field:'imagePrompt'},values[owner],text=>setValues(current=>({...current,[owner]:text})));return h('section',{className:'canvas-node-composer',style:{padding:24}},h('textarea',{ref:input,value:values[owner],onChange:e=>target.set(e.target.value),'aria-label':'Target prompt',style:{width:'90%',height:100}}),h(TemplateTextButton,{target,language:'zh',label:'精确的 Chat 提示词',variant:'canvas',inputRef:input,onOpen:setRequest}),request?h(WorkbenchTemplatesView,{api,language:'zh',mode:'picker',target:request.target,openerRef:request.openerRef,onClose:()=>setRequest(undefined)}):null);}

runRendererAudit(async()=>{
  await render(h(WorkbenchTemplatesView,{api,language:'zh',onPublished,onOpenCanvas}));await wait(()=>findCard('镜头灯光'),'initial catalog');
  const initialCard=findCard('镜头灯光');initialCard.querySelector('button').dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true,cancelable:true}));
  const actions=await wait(()=>visible('.action-menu-popover'),'keyboard card actions');check(initialCard.querySelector('.library-menu-trigger button').getAttribute('aria-controls')===actions.id,'Wrong template menu');await escape();await wait(()=>!visible('.action-menu-popover'),'close template actions');
  await openCard('镜头灯光');check(visible('.template-prompt-preview').textContent===literal,'Template preview changed literal text');check(!window.templateExecuted,'Template markup executed as HTML');await closePreview();
  await click(button('新建文件夹'));await wait(()=>visible('.template-action-dialog'),'new folder');await setValue(visible('.template-action-dialog input'),'拍摄素材');await click(button('保存',visible('.template-action-dialog')));await wait(()=>!visible('.template-action-dialog'),'folder saved');check(folders.length===1,'Folder creation was duplicated');
  await createPrompt('常用灯光','保留 {{subject}} 变量与完整正文。',true);
  const created=[...templates.values()].find(v=>v.template.title==='常用灯光');check(created,'Missing saved prompt');const createdId=created.template.id;
  check(mutationCalls===3&&mutationWrites===2,'Lost save response was not retried under one operation identity');
  await openCard('常用灯光');await click(button('复制一份',preview()));await wait(dialog,'copy editor');await click(button('保存',dialog()));await wait(()=>!dialog(),'copy saved');const copied=[...templates.values()].find(v=>v.template.title==='常用灯光 · 副本');check(copied&&copied.template.id!==createdId,'Copy shares identity with original');
  await openCard('常用灯光');await click(button('编辑',preview()));await wait(dialog,'editing prompt');await setValue(dialog().querySelector('textarea'),'暂不保存的文字');await escape();await wait(()=>dialog()?.textContent.includes('保留未保存的修改'),'dirty editor confirmation');await click(button('继续编辑',dialog()));check(dialog().querySelector('textarea').value==='暂不保存的文字','Keep editing lost the draft');await escape();await click(button('放弃修改',dialog()));await wait(()=>!dialog(),'explicit discard');check(templates.get(createdId).prompt==='保留 {{subject}} 变量与完整正文。','Discard changed the original');
  await closePreview();await click(button('收藏此模板 常用灯光'));await wait(()=>templates.get(createdId).template.favorite,'favorite acknowledgement');
  await click(button('收藏',visible('.templates-sidebar')));await wait(()=>document.querySelectorAll('.template-card').length===1,'favorite filter');
  await click(button('全部模板',visible('.templates-sidebar')));await wait(()=>document.querySelectorAll('.template-card').length===3,'all templates');
  await openCard('常用灯光 · 副本');await click(button('移入回收站',preview()));await wait(()=>visible('.template-action-dialog'),'trash confirmation');await click(button('保存',visible('.template-action-dialog')));await wait(()=>!visible('.template-action-dialog'),'trash acknowledgement');check(templates.get(copied.template.id).template.deletedAt,'Trash did not preserve tombstone');
  await click(button('回收站',visible('.templates-sidebar')));await openCard('常用灯光 · 副本');await click(button('恢复',preview()));await click(button('保存',visible('.template-action-dialog')));await wait(()=>!visible('.template-action-dialog'),'restore acknowledgement');check(!templates.get(copied.template.id).template.deletedAt,'Restore failed');
  await click(button('全部模板',visible('.templates-sidebar')));await openCard('常用灯光 · 副本');await click(button('移入回收站',preview()));await click(button('保存',visible('.template-action-dialog')));await wait(()=>!visible('.template-action-dialog'),'trash for purge');await click(button('回收站',visible('.templates-sidebar')));await openCard('常用灯光 · 副本');await click(button('彻底删除',preview()));await wait(()=>visible('.template-action-dialog'),'purge confirmation');await click(button('取消',visible('.template-action-dialog')));check(templates.has(copied.template.id),'Cancel purged template');await openCard('常用灯光 · 副本');await click(button('彻底删除',preview()));await click(button('彻底删除',visible('.template-action-dialog')));await wait(()=>!visible('.template-action-dialog'),'purge acknowledgement');check(!templates.has(copied.template.id),'Purge retained template');
  await click(button('全部模板',visible('.templates-sidebar')));await openCard('镜头灯光');
  for(const zoom of [1.25,1.5]){await viewport({width:1360,height:900,zoom});await paint();assertWithinViewport(visible('.templates-header'),'Template header '+zoom);assertWithinViewport(visible('.templates-main'),'Template list '+zoom);assertWithinViewport(preview(),'Template detail '+zoom);await auditBridge().capture(zoom===1.25?'template-library-125':'template-library-150');}
  await closePreview();await setValue(visible('input[aria-label="搜索标题、正文或标签"]'),'no-matching-template');await wait(()=>document.querySelectorAll('.template-card').length===0,'empty search');check(document.body.textContent.includes('没有匹配的模板'),'Search shows unexplained empty list');await setValue(visible('input[aria-label="搜索标题、正文或标签"]'),'镜头');await wait(()=>findCard('镜头灯光'),'prompt scoped search');await click(button('画板'));await wait(()=>findCard('分镜结构 · 蓝图'),'canvas independent search');await click(button('提示词',visible('.templates-tabs')));await wait(()=>visible('input[aria-label="搜索标题、正文或标签"]')?.value==='镜头','prompt search retained');await click(button('画板'));await wait(()=>findCard('分镜结构 · 蓝图'),'canvas before draft');const beforeDraft=templates.size;await click(button('新建模板'));await wait(()=>visible('.templates-main [role=alert]'),'lost draft acknowledgement');await click(button('新建模板'));await wait(()=>opened.includes('new-editing-canvas'),'new template navigated to real Canvas');check(draftCalls===2&&templates.size===beforeDraft&&!dialog(),'New template created an empty card or metadata editor');await openCard('分镜结构 · 蓝图');await click(button('打开画板',preview()));await wait(()=>opened.includes('existing-editing-canvas'),'template editing navigation');check(editorCalls===1&&instanceCalls===0,'Editing used an independent instance');await closePreview();await openCard('分镜结构 · 蓝图');await setValue(visible('.templates-detail .select-menu-button'),'1');await wait(()=>visible('.templates-detail .select-menu-button')?.dataset.value==='1','version selection');await click(button('新建独立画板',preview()));await wait(()=>visible('[data-project-import]'),'instance inspection');check(instanceCalls===1&&selectedVersion===1,'Instance ignored chosen immutable version');await click(button('打开',visible('[data-project-import]')));await wait(()=>visible('[data-project-import]')?.textContent.includes('独立画板已创建'),'lost instance publish receipt');check(publishCalls===1,'Lost instance acknowledgement created a duplicate');await wait(()=>openCalls===1,'instance navigation');await clear();check(listeners.size===0&&projectListeners.size===0,'Template or project listener leaked');

  await viewport({width:1180,height:820,zoom:1.25});await render(h(TargetHarness));const targetInput=visible('textarea[aria-label="Target prompt"]');targetInput.focus();targetInput.setSelectionRange(7,15);await quietTrigger();
  await nativeKey('Tab');check(document.activeElement===visible('.template-text-trigger--canvas'),'Canvas template trigger is not keyboard reachable');check(document.activeElement.matches(':focus-visible'),'Canvas trigger did not enter CSS keyboard focus');await quietTrigger();await nativeKey('Enter');await wait(()=>visible('.template-picker-dialog'),'keyboard picker open');document.head.append(lateLegacyStyles);check(document.activeElement===visible('.templates-search input'),'Search autofocus lost');await nativeKey('Escape');await wait(()=>!visible('.template-picker-dialog'),'keyboard picker close');check(document.activeElement===targetInput,'Keyboard cancellation lost editor focus');await quietTrigger();
  visible('.template-text-trigger--canvas').focus();await nativeKey('Space');await wait(()=>visible('.template-picker-dialog'),'Space picker open');await nativeKey('Escape');await wait(()=>!visible('.template-picker-dialog'),'Space picker close');
  targetInput.focus();targetInput.setSelectionRange(7,15);const trigger=visible('.template-text-trigger--canvas'),triggerRect=trigger.getBoundingClientRect();for(const type of ['mouseMove','mouseDown']){await auditBridge().input({type,x:(triggerRect.x+triggerRect.width/2)*currentZoom,y:(triggerRect.y+triggerRect.height/2)*currentZoom,...(type==='mouseDown'?{button:'left'}:{})});await paint();await quietTrigger();}await auditBridge().input({type:'mouseUp',button:'left',x:(triggerRect.x+triggerRect.width/2)*currentZoom,y:(triggerRect.y+triggerRect.height/2)*currentZoom});await wait(()=>visible('.template-picker-dialog'),'pointer picker open');await quietTrigger();
  for(const size of [{width:1266,height:813,zoom:1},{width:980,height:640,zoom:1.25},{width:640,height:600,zoom:1.5}]){
    await viewport(size);await paint();const panel=visible('.template-picker-dialog'),header=panel.querySelector('.templates-header'),close=panel.querySelector('.templates-picker-close'),title=header.querySelector('h1');
    const a=header.getBoundingClientRect(),b=close.getBoundingClientRect(),c=title.getBoundingClientRect();check(Math.abs(a.right-b.right-18)<=2,'Picker close right inset');check(Math.abs((b.top+b.bottom)-(c.top+c.bottom))<=2,'Picker close left title row');check(b.width>=32&&b.height>=32,'Picker close click area');
    for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;await paint();
      const picker=panel.querySelector('.workbench-templates[data-template-mode="picker"]')??panel,probe=document.createElement('span');probe.style.cssText='position:absolute;visibility:hidden;background:var(--surface-app)';picker.append(probe);const appBackground=getComputedStyle(probe).backgroundColor;probe.style.background='var(--surface-1)';const pickerBackground=getComputedStyle(probe).backgroundColor;probe.remove();
      check(getComputedStyle(picker).backgroundColor===pickerBackground&&!picker.querySelector('.templates-navigation'),'Picker inherited page navigation presentation');
      check(getComputedStyle(picker.querySelector('.templates-sidebar')).backgroundColor===appBackground,'Page navigation surface leaked into the picker');
      for(const control of [panel.querySelector('.templates-search input'),panel.querySelector('.template-tag-filter input')]){
      const ring=document.createElement('span');ring.style.outline='2px solid var(--focus-ring)';ring.style.position='absolute';panel.append(ring);const expectedRing=getComputedStyle(ring).outline;ring.remove();
      const quiet=()=>{for(const el of [control,control.parentElement]){const s=getComputedStyle(el);check(s.backgroundColor==='rgba(0, 0, 0, 0)'&&s.backgroundImage==='none','Search gained a surface');check(s.boxShadow==='none'&&parseFloat(s.borderTopWidth)===0,'Search gained a second boundary');if(el===control.parentElement&&control.matches(':focus-visible'))check(s.outline===expectedRing,'Search focus ring missing '+[el.className,s.outline,el.matches(':focus-within'),getComputedStyle(control).outline,control.closest('.workbench-templates')?.className].join('/'));}};
      control.blur();quiet();const r=control.getBoundingClientRect();for(const type of ['mouseMove','mouseDown','mouseUp']){await auditBridge().input({type,x:(r.x+r.width/2)*currentZoom,y:(r.y+r.height/2)*currentZoom,...(type==='mouseMove'?{}:{button:'left'})});await paint();quiet();}control.focus();check(control.matches(':focus'),'Native input did not enter CSS focus state');quiet();await setValue(control,'测试');quiet();control.setSelectionRange(0,2);check(control.selectionEnd===2,'Text selection lost');await setValue(control,'');
    }await auditBridge().capture('picker-quiet-'+size.width+'-'+theme);}
  }
  await viewport({width:1180,height:820,zoom:1.25});await paint();await openCard('镜头灯光');await click(button('插入选区'));await wait(()=>!visible('.template-picker-dialog'),'template application');check(getTargetState().values['chat-A']==='prefix '+literal+' suffix','Template did not replace exactly the captured selection');check(getTargetState().values['chat-B']==='B must stay unchanged','Template changed a different Chat');check(document.activeElement===targetInput,'Template did not restore target focus');check(targetInput.selectionStart===7+literal.length,'Template did not restore the insertion caret');
  await click(button('提示词 · 精确的 Chat 提示词'));await openCard('镜头灯光');flushSync(()=>valueControl('更晚输入的内容'));await paint();await click(button('替换全文'));check(getTargetState().values['chat-A']==='更晚输入的内容','Stale template overwrote a newer draft');check(visible('.template-picker-dialog'),'Invalid target dismissed template instead of retaining copy action');await click(button('复制正文'));check(textsCopied.at(-1)===literal,'Stale target lost text-copy access');await escape();check(visible('.template-picker-dialog')&&!preview(),'Escape did not return to the picker');await escape();
  await click(button('提示词 · 精确的 Chat 提示词'));await openCard('镜头灯光');flushSync(()=>ownerControl('chat-B'));await paint();await click(button('替换全文'));check(getTargetState().values['chat-B']==='B must stay unchanged','A template callback overwrote B after switching');await auditBridge().capture('template-stale-target-protection');await escape();await escape();await clear();check(listeners.size===0,'Picker leaked its source subscription');

  let graphRevision=7,flushCalls=0;const workflow=()=>({id:'workflow-canvas-current-primary',projectId:'canvas-current',name:'待保存画板',revision:graphRevision,nodes:[],edges:[]});const flushWorkflow=async()=>{flushCalls++;return workflow();};
  await render(h(CanvasTemplateSaveButton,{api,language:'zh',workspaceItemId:'canvas-current',title:'待保存画板',flushWorkflow}));check(!document.querySelector('.canvas-template-save-state'),'New Canvas displays permanent template state');const saveOpener=button('保存模板');await click(saveOpener);await wait(dialog,'Canvas metadata');check(!dialog().textContent.includes('冻结当前画板'),'Canvas exposes capture stage');await click(button('保存',dialog()));await wait(()=>!dialog(),'single Canvas save completed despite lost replies');graphRevision=8;check(flushCalls===1&&prepareCalls===1&&commitCalls===1,'Single save recaptured or recommitted after a lost reply');check(!visible('.template-transfer-dialog')&&[...captured.values()][0].graphRevision===7,'Extra save layer or changed snapshot');await auditBridge().capture('template-one-save-receipt');await clear();check(progressListeners.size===0,'Template save progress listener leaked');

  editContext={workspaceItemId:'canvas-current',templateId:'canvas-A',templateRevision:1,baseTemplateVersion:2,savedGraphRevision:6,title:'分镜结构 · 蓝图',folderId:null};templates.get('canvas-A').template.revision=9;graphRevision=7;
  await render(h(CanvasTemplateSaveButton,{api,language:'zh',workspaceItemId:'canvas-current',title:'待保存画板',graphRevision:7,flushWorkflow}));await click(button('保存模板'));await wait(dialog,'associated template metadata');check(!document.querySelector('.canvas-template-save-state'),'Linked Canvas displays permanent template state');check(dialog().textContent.includes('模板有未保存更改'),'Revision comparison removed from save dialog');check(dialog().querySelector('button[aria-label="保存为已有模板的新版本"]'),'Associated editor lost explicit update mode');await click(button('保存',dialog()));await wait(()=>dialog()?.textContent.includes('内容或版本已变化'),'concurrent template conflict');check(prepareRequests.at(-1).expectedTemplateRevision===1,'Editing silently adopted another writer revision');await click(button('另存为新模板',dialog()));await wait(()=>!dialog(),'conflict copy saved directly');check(!prepareRequests.at(-1).templateId&&!visible('.template-transfer-dialog'),'Conflict copy overwrote original template or opened a second layer');check(templates.get('canvas-A').template.revision===9,'Conflict changed original template');await clear();editContext=undefined;
  blockPromptRead=true;const beforeInspect=inspectCalls;await render(h(TemplateTransferDialog,{seed:{operationId:'cancel-preflight',title:'取消前置读取',resume:{kind:'prompt_import'}},api,language:'zh',onChanged:()=>{},onPublished,onOpenCanvas,onClose:()=>{}}));await wait(()=>releasePromptRead,'pending template receipt query');await click(button('取消'));releasePromptRead();await wait(()=>visible('.template-transfer-dialog')?.textContent.includes('已取消'),'cancelled preflight');check(inspectCalls===beforeInspect,'Cancelled template read opened a new picker');await clear();
  check(listeners.size===0&&progressListeners.size===0&&projectListeners.size===0,'A template listener survived final unmount');
  return{mutationCalls,mutationWrites,prepareCalls,commitCalls,instanceCalls,publishCalls,openCalls,cancelCalls,selectedVersion,templateCount:templates.size,listenerCount:listeners.size+progressListeners.size+projectListeners.size,zooms:[1.25,1.5],literalVariablesPreserved:!window.templateExecuted};
});
`

describe('template workspace in an isolated real Electron window', () => {
  it('edits, organizes, restores, applies captured text, resumes immutable transfers and fits scaled windows', async () => {
    const { result, directory } = await runElectronRendererAudit<{
      mutationCalls: number
      mutationWrites: number
      prepareCalls: number
      commitCalls: number
      instanceCalls: number
      publishCalls: number
      openCalls: number
      selectedVersion: number
      listenerCount: number
      literalVariablesPreserved: boolean
    }>({
      label: 'template-workbench-r6',
      // Hidden software windows do not activate CSS :focus; WARP plus native input validates the actual state.
      graphics: 'warp',
      module: auditModule,
      timeoutMs: 120_000,
      evidenceDirectory: 'ui-optimization',
    })
    const evidence = resolve('../../output/ui-optimization/templates-functional')
    await mkdir(evidence, { recursive: true })
    await cp(resolve('../..', directory), evidence, { recursive: true })
    expect(result).toMatchObject({
      prepareCalls: 3,
      commitCalls: 2,
      instanceCalls: 1,
      publishCalls: 1,
      openCalls: 1,
      selectedVersion: 1,
      listenerCount: 0,
      literalVariablesPreserved: true,
    })
    expect(result.mutationCalls).toBeGreaterThan(result.mutationWrites)
  }, 150_000)
})


const portalAuditModule = `${auditModule.slice(0, auditModule.indexOf('runRendererAudit(async()=>{'))}
import {useCanvasNodeComposerInteraction} from '/src/renderer/src/features/canvas/components/canvasNodeComposerInteraction.ts';
let composerCloses=0;
function GuardedTargetHarness(){
 const composerRef=useRef(null),topToolsRef=useRef(null),promptRef=useRef(null),stageRef=useRef(host);
 useCanvasNodeComposerInteraction({composerRef,nodeTopToolsRef:topToolsRef,promptRef,stageRef,focusPrimaryControl:false,nodeId:'original-node',onClose:()=>composerCloses++});
 return h('div',{ref:composerRef},h(TargetHarness));
}
runRendererAudit(async()=>{
 await render(h(GuardedTargetHarness));
 const input=visible('textarea');input.focus();input.setSelectionRange(7,15);
 await click(button('提示词 · 精确的 Chat 提示词'));await openCard('镜头灯光');
 check(composerCloses===0,'Opening preview closed original composer');
 await click(button('复制正文'));check(composerCloses===0,'Preview interaction closed original composer');
 await click(button('插入选区'));await wait(()=>!visible('.template-picker-dialog'),'template insertion');
 check(composerCloses===0,'Applying template closed original composer');check(input.value==='prefix '+literal+' suffix','Template insertion changed the wrong selection');check(document.activeElement===input,'Template insertion did not restore original editor');
 await click(button('提示词 · 精确的 Chat 提示词'));await openCard('镜头灯光');await escape();check(composerCloses===0&&visible('.template-picker-dialog')&&!preview(),'Preview Escape leaked into composer');
 await auditBridge().input({type:'mouseDown',button:'left',x:3,y:3});await auditBridge().input({type:'mouseUp',button:'left',x:3,y:3});await wait(()=>!visible('.template-picker-dialog'),'backdrop cancellation');check(composerCloses===0,'Picker backdrop closed original composer');
 await auditBridge().capture('template-composer-portal-return');
 await auditBridge().input({type:'mouseDown',button:'left',x:3,y:500});await auditBridge().input({type:'mouseUp',button:'left',x:3,y:500});await paint();check(composerCloses===1,'Genuine outside click stopped closing the composer');
 await clear();await render(h(WorkbenchTemplatesView,{api,language:'zh'}));await openCard('镜头灯光');check(!preview().closest('[data-canvas-composer-portal]'),'Standalone template page claimed Canvas ownership');await clear();return{composerCloses,originalSelection:true};
});`;

describe('template portals owned by a Canvas composer', () => {
  it('keeps preview actions and backdrop cancellation inside the original editing flow', async () => {
    const { result } = await runElectronRendererAudit<{composerCloses: number; originalSelection: boolean}>({
      label: 'template-composer-portals', module: portalAuditModule, evidenceDirectory: 'ui-optimization', timeoutMs: 40_000,
    })
    expect(result).toEqual({composerCloses: 1, originalSelection: true})
  }, 60_000)
})


const richAuditModule = `${auditModule.slice(0, auditModule.indexOf('runRendererAudit(async()=>{'))}
import {useVideoPromptMentionEditorController} from '/src/renderer/src/components/workflow/useVideoPromptMentionEditorController.ts';
import {VideoPromptMentionEditorSurface} from '/src/renderer/src/components/workflow/VideoPromptMentionEditorSurface.tsx';
import {getPromptMentionSerializedSelection} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
let switchOwnerOnApply=false,richValues,changeRichDraft;
function RichHarness(){
 const [owner,setOwner]=useState('node-A'),[values,setValues]=useState({'node-A':'ABCDE','node-B':literal}),[request,setRequest]=useState(),editorRef=useRef(null);
 richValues=values;
 const target=useTemplateTextTarget({kind:'canvas',workspaceItemId:'canvas',workflowId:'workflow',nodeId:owner,field:'prompt'},values[owner],text=>{setValues(current=>({...current,[owner]:text}));if(switchOwnerOnApply)setOwner('node-B');});
 changeRichDraft=target.set;
 const editor=useVideoPromptMentionEditorController({value:values[owner],candidates:[],language:'zh',ariaLabel:'Rich target',placeholder:'Prompt',editorRef,onChange:target.set,onMentionSelect:()=>({ok:false})});
 return h('section',{className:'canvas-node-composer',style:{padding:24},'data-owner':owner},h(VideoPromptMentionEditorSurface,editor.surfaceProps),h(TemplateTextButton,{target,language:'zh',label:'Rich prompt',variant:'canvas',richEditorRef:editorRef,onOpen:setRequest}),request?h(WorkbenchTemplatesView,{api,language:'zh',mode:'picker',target:request.target,openerRef:request.openerRef,onClose:()=>setRequest(undefined)}):null);
}
runRendererAudit(async()=>{
 await render(h(RichHarness));const initial=visible('[contenteditable=true]');initial.focus();const range=document.createRange();range.setStart(initial.firstChild,2);range.setEnd(initial.firstChild,3);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
 await click(button('提示词 · Rich prompt'));await escape();await wait(()=>!visible('.template-picker-dialog'),'rich cancel');await paint();await paint();check(document.activeElement===initial,'Rich cancel did not return editor');let cancelled=getPromptMentionSerializedSelection(initial);check(cancelled.start===2&&cancelled.end===3,'Rich cancel lost original selection');
 await click(button('提示词 · Rich prompt'));await openCard('镜头灯光');await click(button('插入选区'));await wait(()=>!visible('.template-picker-dialog'),'rich insert');await new Promise(resolve=>setTimeout(resolve,250));await paint();
 let current=visible('[contenteditable=true]');check(current!==initial,'Test did not replace the rich editor DOM');check(current.textContent==='AB'+literal+'DE','Rich insertion lost captured selection');check(document.activeElement===current,'Rich DOM replacement lost focus');let caret=getPromptMentionSerializedSelection(current);check(caret.start===2+literal.length&&caret.end===caret.start,'Rich insertion caret moved');
 await click(button('提示词 · Rich prompt'));await openCard('镜头灯光');await click(button('替换全文'));await wait(()=>!visible('.template-picker-dialog'),'rich replacement');await paint();await paint();current=visible('[contenteditable=true]');check(current.textContent===literal&&document.activeElement===current,'Rich replacement did not restore live editor');caret=getPromptMentionSerializedSelection(current);check(caret.start===literal.length&&caret.end===caret.start,'Rich replacement caret moved');await auditBridge().capture('rich-template-restored-caret');
 await click(button('提示词 · Rich prompt'));flushSync(()=>changeRichDraft('Changed draft'));await paint();await escape();await wait(()=>!visible('.template-picker-dialog'),'changed draft cancel');await paint();await paint();current=visible('[contenteditable=true]');check(current.textContent==='Changed draft'&&document.activeElement!==current,'Return stole focus into a changed draft');flushSync(()=>changeRichDraft(literal));await paint();
 switchOwnerOnApply=true;await click(button('提示词 · Rich prompt'));await openCard('镜头灯光');await click(button('替换全文'));await wait(()=>!visible('.template-picker-dialog'),'owner switch after apply');await paint();await paint();current=visible('[contenteditable=true]');check(current.closest('[data-owner]').dataset.owner==='node-B'&&current.textContent===literal,'Same-text destination was not exercised');check(document.activeElement!==current,'Restore stole focus into another node with identical text');check(richValues['node-B']===literal,'Restore mutated another node');await clear();return{insertCaret:true,replaceCaret:true,ownerIsolation:true};
});`;

describe('template application into controlled rich Canvas editors', () => {
  it('restores the remounted rich editor after modal cleanup and never follows the ref into another node', async () => {
    const { result } = await runElectronRendererAudit<{insertCaret: boolean; replaceCaret: boolean; ownerIsolation: boolean}>({
      label: 'template-rich-remount-caret', module: richAuditModule, graphics: 'warp', evidenceDirectory: 'ui-optimization', timeoutMs: 40_000,
    })
    expect(result).toEqual({insertCaret: true, replaceCaret: true, ownerIsolation: true})
  }, 60_000)
})
