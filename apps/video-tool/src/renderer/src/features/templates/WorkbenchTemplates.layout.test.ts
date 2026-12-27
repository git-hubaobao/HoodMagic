import { cp, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// This is the actual App, including AppSidebar and AppWorkspace content.
// Only the bridge is in memory: no normal profile, supplier calls or file writes.
const auditFixture = `
import {createElement as h, StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from '/src/renderer/src/App.tsx';
import {createDefaultVideoToolSettings} from '@hoodmagic/storage';
import {auditBridge,assertAudit as check,waitForAudit as wait,visibleAuditElement as visible,auditButton as button,setAuditValue as setValue,nextPaint as paint,assertWithinViewport,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
const clone=value=>structuredClone(value),settings=createDefaultVideoToolSettings(),listeners=new Set(),rows=new Map(),receipts=new Map(),calls={imports:[],exports:[],promptExports:[],mutations:[]},matrix=[];
let revision=1,zoom=1;
const longText=('宽屏与窄屏都保留完整提示词。 Literal {{subject}} <script>not executable</script>\\n').repeat(80);
const version=(n)=>({templateId:'canvas-0',title:'Canvas blueprint',version:n,createdAt:'2026-10-01T00:00:00.000Z',nodeCount:n+2,edgeCount:1,outputCount:n,originalBytes:0,includesExamples:n===2,requiredSlots:[{id:'required-1',nodeId:'node-1',field:'prompt',label:'主体输入',required:true,reason:'rebind_model'}],externalDependencies:[],runtimeBindingHints:[]});
for(const kind of ['prompt','canvas'])for(let i=0;i<8;i++){const id=kind+'-'+i,title=(kind==='prompt'?'镜头灯光 ':'分镜结构 ')+i;rows.set(id,{template:{id,kind,title,description:'说明与真实目标身份分别保留',tags:['灯光','测试'],favorite:false,folderId:null,revision:1,version:kind==='canvas'?2:0,nodeCount:4,outputCount:2,requiredSlotCount:1,createdAt:'2026-10-01T00:00:00.000Z',updatedAt:'2026-10-01T00:00:00.000Z',legacyCompatibility:false,previewText:longText.slice(0,160)},...(kind==='prompt'?{prompt:longText,versions:[]}:{canvas:version(2),versions:[version(2),version(1)]})});}
const changed=()=>{revision++;for(const listener of listeners)listener();};
const api=new Proxy({
  getSettings:async()=>clone(settings),getSessionState:async()=>({projects:[],conversations:[],folders:[],workspaceItems:[]}),
  listProviderRuntimeCatalog:async()=>({schemaVersion:1,models:[],retiredModels:[],defaults:{}}),
  listAssets:async()=>({items:[],rejectedItems:[],pageNumber:1,pageSize:60,totalCount:0}),listAssetGroups:async()=>({groups:[]}),
  getWorkbenchLibraryStatus:async()=>({connections:[],interruptedBatchCount:0,publicationWarnings:0,searchScope:'known-library'}),
  patchUserPreferences:async request=>{Object.assign(settings,request.patch);return{operationId:request.operationId,revision:++revision,preferences:{appearanceTheme:settings.appearanceTheme,interfaceLanguage:settings.interfaceLanguage}};},
  onWorkbenchTemplatesChanged:listener=>{listeners.add(listener);return()=>listeners.delete(listener);},
  queryWorkbenchTemplates:async q=>{const items=[...rows.values()].map(d=>d.template).filter(t=>t.kind===(q.kind||'prompt')&&Boolean(t.deletedAt)===Boolean(q.trash)&&(!q.favorite||t.favorite)&&(!q.search||(t.title+' '+t.previewText).includes(q.search))&&(!q.tag||t.tags.includes(q.tag)));return clone({revision,items,folders:[],total:items.length});},
  getWorkbenchTemplate:async(id,n)=>{const detail=clone(rows.get(id));if(n)detail.canvas=detail.versions.find(v=>v.version===n);return detail;},
  mutateWorkbenchTemplates:async r=>{calls.mutations.push(clone(r));if(receipts.has(r.operationId))return clone(receipts.get(r.operationId));let id=r.id;if(r.type==='save_prompt'){id??='saved-prompt';const existing=rows.get(id);rows.set(id,{template:{...(existing?.template??rows.get('prompt-0').template),id,...clone(r.metadata),revision:(existing?.template.revision??0)+1,previewText:r.prompt.slice(0,160)},prompt:r.prompt,versions:[]});}else if(r.type==='metadata'){const d=rows.get(r.id);check(d.template.revision===r.expectedRevision,'Lost template revision');Object.assign(d.template,clone(r.metadata),{revision:d.template.revision+1});}else throw Error('Unexpected mutation '+r.type);changed();const receipt={operationId:r.operationId,revision,templateIds:[id]};receipts.set(r.operationId,receipt);return clone(receipt);},
  createBlankCanvasTemplate:async request=>{calls.mutations.push(clone(request));const d=clone(rows.get('canvas-0'));d.template={...d.template,id:'blank-canvas',...request.metadata,version:1};rows.set('blank-canvas',d);changed();return d.template;},
  exportPromptTemplates:async r=>{calls.promptExports.push(clone(r));return{cancelled:true};},
  getCanvasTemplateSave:async()=>undefined,inspectCanvasTemplateImport:async r=>{calls.imports.push(clone(r));return undefined;},
  getCanvasProjectExport:async()=>undefined,prepareCanvasTemplateExport:async r=>{calls.exports.push(clone(r));return{operationId:r.operationId,workspaceItemId:'template:'+r.templateId,graphRevision:r.version,title:'Frozen blueprint',format:r.format,snapshotCreatedAt:'2026-10-01T00:00:00.000Z',state:'captured',nodeCount:3,outputCount:1,fileCount:0,originalBytes:0,totalBytes:0,offlineComplete:true,externalDependencies:[],runtimeBindingHints:[]};},
},{
  get(target,key){if(key in target)return target[key];if(typeof key==='string'&&key.startsWith('on'))return()=>()=>{};if(typeof key==='string'&&key.startsWith('list'))return async()=>[];return async()=>{throw Error('Unimplemented test bridge: '+String(key));};}
});
Object.assign(window,{videoTool:api});
const host=document.createElement('div');host.id='root';document.body.append(host);createRoot(host).render(h(StrictMode,null,h(App)));
const nativeClick=async element=>{element.scrollIntoView({block:'nearest'});await paint();const r=element.getBoundingClientRect();let left=Math.max(0,r.left),right=Math.min(innerWidth,r.right),top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom);for(let parent=element.parentElement;parent;parent=parent.parentElement){const style=getComputedStyle(parent),box=parent.getBoundingClientRect();if(/auto|scroll|hidden|clip/.test(style.overflowX)){left=Math.max(left,box.left);right=Math.min(right,box.right);}if(/auto|scroll|hidden|clip/.test(style.overflowY)){top=Math.max(top,box.top);bottom=Math.min(bottom,box.bottom);}}check(right>left&&bottom>top,'Click target has no visible intersection');const x=(left+right)/2,y=(top+bottom)/2;check(x>=0&&y>=0&&x<innerWidth&&y<innerHeight,'Click outside viewport');check(element.contains(document.elementFromPoint(x,y)),'Click occluded: '+element.textContent);let delivered=false;const receive=event=>{if(element.contains(event.target))delivered=true;};document.addEventListener('click',receive,true);try{for(const type of ['mouseMove','mouseDown','mouseUp'])await auditBridge().input({type,x:x*zoom,y:y*zoom,...(type==='mouseMove'?{}:{button:'left'})});await paint();check(delivered,'Native click was not delivered to its hit-tested target');}finally{document.removeEventListener('click',receive,true);}};
const rect=element=>{const r=element.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};};
const preview=()=>visible('.template-preview-dialog'),editor=()=>visible('.template-editor-dialog');
const closePreview=async()=>{await nativeClick(button(settings.interfaceLanguage==='zh'?'关闭':'Close',preview()));await wait(()=>!preview(),'preview close');};
const dismissedNotifications=[];
const dismissNotifications=async()=>{
 await paint();
 for(const card of document.querySelectorAll('.notification-host .notification-card')){
  const dismiss=card.querySelector('.notification-dismiss');
  check(dismiss&&!dismiss.closest('[inert]'),'Preference notification has no interactive dismiss action');
  const message=card.textContent;await nativeClick(dismiss);
  await wait(()=>!card.isConnected,'native notification dismissal');
  dismissedNotifications.push(message);
 }
};
const card=id=>document.querySelector('[data-template-id="'+id+'"] .template-card-content');
const checkPanel=panel=>{assertWithinViewport(panel,'Template modal');const r=panel.getBoundingClientRect();check(r.left>=8&&r.top>=8&&r.right<=innerWidth-8&&r.bottom<=innerHeight-8,'Modal lacks viewport margins');check(panel.scrollWidth<=panel.clientWidth+1,'Modal horizontally overflows');assertWithinViewport(panel.querySelector('.template-dialog-header'),'Modal header');if(panel.querySelector('.template-dialog-footer'))assertWithinViewport(panel.querySelector('.template-dialog-footer'),'Modal footer');};
const inspectPageLayout=()=>{
 const page=visible('.workbench-templates[data-template-mode="page"]'),body=page.querySelector(':scope > .templates-body'),nav=body.querySelector(':scope > .templates-navigation'),main=body.querySelector(':scope > .templates-main'),header=main.querySelector(':scope > .templates-header');
 check(page.children.length===1&&body.children.length===2,'Page must partition its full height into navigation and content');
 check(nav.contains(visible('.workspace-page-heading h1'))&&nav.contains(visible('.templates-tabs'))&&nav.contains(visible('.templates-sidebar')),'Heading, type tabs and folders must share the left navigation');
 check(!nav.matches('.templates-header')&&!nav.querySelector('.templates-header'),'Full-height navigation must not become a notification topbar');
 check(header&&header.contains(visible('.templates-search'))&&header.contains(visible('.templates-sort'))&&header.contains(button(settings.interfaceLanguage==='zh'?'新建模板':'New template',header)),'Search, sort and actions must belong to the right header');
 const n=rect(nav),m=rect(main),p=rect(page),bar=rect(header);check(Math.abs(n.y-p.y)<1&&Math.abs(m.y-p.y)<1&&Math.abs(n.height-p.height)<1&&Math.abs(m.height-p.height)<1,'Navigation and content do not span the whole page height');
 check(Math.abs(n.x+n.width-m.x)<1&&bar.x>=m.x&&bar.width<=m.width+1&&bar.height<m.height/2,'Page retains a gap, spanning header or full-height notification topbar');
 const background=getComputedStyle(page).backgroundColor,navigationBackground=document.documentElement.dataset.theme==='light'?'rgb(255, 255, 255)':'rgb(25, 25, 25)';
 check(navigationBackground!==background,'Navigation surface must differ slightly from the workspace');
 for(const [element,expected] of [[nav,navigationBackground],[nav.querySelector('.templates-sidebar'),navigationBackground],[main,background],[header,background]]){const s=getComputedStyle(element);check(s.backgroundColor===expected,'Page partition covers its navigation or app surface');check(s.borderRadius==='0px'&&s.boxShadow==='none'&&[s.borderTopWidth,s.borderRightWidth,s.borderBottomWidth,s.borderLeftWidth].every(width=>width==='0px'),'Page partitions must remain flat and borderless');}
 const tabsBackground=getComputedStyle(nav.querySelector('.templates-tabs')).backgroundColor;check(tabsBackground==='rgba(0, 0, 0, 0)'||tabsBackground===navigationBackground,'Type tabs cover the navigation surface');
 const heading=nav.querySelector('.workspace-page-heading'),title=heading.querySelector('h1'),icon=heading.querySelector('svg');check(getComputedStyle(heading).display==='flex'&&getComputedStyle(heading).gap==='8px'&&rect(icon).width===20&&rect(icon).height===20,'Page heading must use shared icon and spacing');
 const titleStyle=getComputedStyle(title);
 check(titleStyle.fontSize==='24px'&&titleStyle.lineHeight==='32px'&&titleStyle.fontWeight==='600',
   'Template page title should use the shared workspace typography: '+JSON.stringify({size:titleStyle.fontSize,line:titleStyle.lineHeight,weight:titleStyle.fontWeight}));
 check(Math.abs(rect(heading).x-p.x-20)<1&&Math.abs(rect(heading).y-p.y-16)<1,'Template heading must align 20px from the work surface and 16px from the top');
 for(const element of [nav,header,header.querySelector('input'),header.querySelector('.templates-sort button'),...header.querySelectorAll('.templates-actions button')])assertWithinViewport(element,'Template navigation / toolbar');
 check(header.scrollWidth<=header.clientWidth+1&&nav.scrollWidth<=nav.clientWidth+1,'Template navigation or toolbar overflows horizontally');
};
const setViewport=async size=>{zoom=size.zoom;await auditBridge().viewport(size);await paint();inspectPageLayout();};
const inspectGrid=()=>{const list=visible('.template-list'),cards=[...list.querySelectorAll('.template-card')],columns=getComputedStyle(list).gridTemplateColumns.split(' ').length;const style=getComputedStyle(list),gap=parseFloat(style.columnGap)||0,available=list.clientWidth-(parseFloat(style.paddingLeft)||0)-(parseFloat(style.paddingRight)||0),expected=available<=600?1:Math.max(1,Math.floor((available+gap)/(240+gap)));check(columns===expected,'Expected responsive '+expected+' columns, got '+columns);check(cards.length>=3,'Not enough real template cards');const a=rect(cards[0]),b=rect(cards[1]),c=rect(cards[2]);check(expected>1?Math.abs(a.y-b.y)<1&&b.x>a.x:b.y>a.y&&Math.abs(a.x-b.x)<1,'Template cards do not follow their grid');check(a.width>=Math.min(240,available)-1,'Template cards lost readable minimum width');for(let i=1;i<cards.length;i++){const previous=rect(cards[i-1]),next=rect(cards[i]);check(next.x>=previous.x+previous.width-1||next.y>=previous.y+previous.height-1,'Cards overlap');}check(list.scrollWidth<=list.clientWidth+1,'Template grid overflows');check(!document.querySelector('.templates-body .templates-detail'),'Persistent detail survived');check(document.body.scrollWidth<=innerWidth+1&&document.body.scrollHeight<=innerHeight+1,'App body overflows');return{columns,viewport:[innerWidth,innerHeight],list:rect(list),first:a,second:b};};
const keyboard={trustedKeyDowns:0,tab:0,shiftTab:0,escape:0,cycles:[],focusRestored:false,locksBalanced:false};
const nativeKey=async(keyCode,panel,shift=false)=>{
  let delivered=false;
  const receive=event=>{
    if(event.key!==keyCode)return;
    check(event.isTrusted,'Keyboard input must originate from Electron sendInputEvent');
    check(panel.contains(event.target),'Native keyboard event escaped the top modal');
    check(event.shiftKey===shift,'Native keyboard modifier was not delivered');
    keyboard.trustedKeyDowns++;delivered=true;
  };
  document.addEventListener('keydown',receive,true);
  try{
    for(const type of ['keyDown','keyUp'])await auditBridge().input({type,keyCode,...(shift?{modifiers:['shift']}:{})});
    await paint();check(delivered,'Native keyboard event was not delivered');
    if(keyCode==='Escape')keyboard.escape++;else if(shift)keyboard.shiftTab++;else keyboard.tab++;
  }finally{document.removeEventListener('keydown',receive,true);}
};
const checkPreferenceClosed=async()=>{
 await wait(()=>!visible('[role=listbox]'),'Single selection closes its list');
};
const checkTopLock=panel=>{
  check(panel.closest('.modal-surface-backdrop').dataset.modalTop==='true','Expected modal is not the top lock owner');
  check(document.querySelectorAll('.modal-surface-backdrop[data-modal-top="true"]').length===1,'More than one modal is topmost');
  check(!panel.closest('[inert]'),'Top modal was locked');
  check(document.querySelector('.app-shell').closest('[inert]'),'Background AppShell became interactive');
  check(document.body.style.overflow==='hidden','Background scroll lock was released early');
};
const checkEditorField=input=>{
  const style=getComputedStyle(input);
  check(style.borderWidth==='0px'&&style.boxShadow==='none','Field gained an extra boundary');
  if(!input.matches(':focus-visible')){
    check(style.outlineStyle==='none','Inactive editor field retained the focus ring');
    return;
  }
  const probe=document.createElement('span');
  probe.style.cssText='position:absolute;visibility:hidden;outline:2px solid var(--focus-ring);outline-offset:2px';
  input.parentElement.append(probe);
  const expected=getComputedStyle(probe);
  check(style.outline===expected.outline&&style.outlineOffset===expected.outlineOffset,
    'Template editor field needs a visible focus ring: '+JSON.stringify({field:input.parentElement.innerText,outline:style.outline,offset:style.outlineOffset}));
  probe.remove();
};
const keyboardCycle=async(panel,name)=>{
  const controls=[...panel.querySelectorAll('button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])')].filter(element=>element.tabIndex>=0&&element.getClientRects().length&&!element.closest('[hidden],[inert],[aria-hidden="true"]'));
  check(controls.length>1&&controls.includes(document.activeElement),'Modal did not establish initial focus');
  let index=controls.indexOf(document.activeElement),forwardWrap=false,backwardWrap=false;
  for(const shift of [false,true])for(let step=0;step<controls.length;step++){
    const expected=(index+(shift?-1:1)+controls.length)%controls.length;
    await nativeKey('Tab',panel,shift);
    check(document.activeElement===controls[expected],'Native '+(shift?'Shift+Tab':'Tab')+' order/wrap failed in '+name+'; expected='+controls[expected].tagName+'.'+controls[expected].className+'; actual='+document.activeElement?.tagName+'.'+document.activeElement?.className);
    check(panel.contains(document.activeElement),'Native Tab focused another modal or background');
    if(shift&&index===0)backwardWrap=true;if(!shift&&index===controls.length-1)forwardWrap=true;
    if(panel.matches('.template-editor-dialog')&&document.activeElement.matches('input:not([type=checkbox]),textarea')){
      check(document.activeElement.matches(':focus-visible'),'Native Tab did not show keyboard focus');
      checkEditorField(document.activeElement);
    }
    index=expected;checkTopLock(panel);
  }
  check(forwardWrap&&backwardWrap,'Both focus-trap boundaries were not exercised');
  keyboard.cycles.push({name,controls:controls.length,forwardWrap,backwardWrap});
};
`
const auditModule = `${auditFixture}
runRendererAudit(async()=>{
 await wait(()=>visible('.app-shell .app-workspace > .workspace-content')&&!visible('.loading-pane'),'complete AppShell');check(visible('.sidebar')&&visible('.workspace .view-stage'),'Missing real application shell');
 await nativeClick(button('模板库',visible('.nav-list')));await wait(()=>card('prompt-0'),'prompt page');
 for(const width of [1266,1329,1600]){await setViewport({width,height:813,zoom:1});matrix.push({width,kind:'prompt',theme:'dark',language:'zh',zoom,...inspectGrid()});}
 const promptHeader={tabs:rect(visible('.templates-tabs')),create:rect(button('新建模板',visible('.templates-header')))};
 await nativeClick(button('画板',visible('.templates-tabs')));await wait(()=>card('canvas-0'),'Canvas page');const canvasHeader={tabs:rect(visible('.templates-tabs')),create:rect(button('新建模板',visible('.templates-header')))};for(const key of ['tabs','create'])for(const axis of ['x','y','width','height'])check(Math.abs(promptHeader[key][axis]-canvasHeader[key][axis])<=1,'Template type moved header '+key+' '+axis);matrix.push({kind:'canvas',theme:'dark',language:'zh',zoom,...inspectGrid()});check(!visible('.templates-main select')&&!visible('.templates-main .template-checkbox'),'Low-frequency transfer settings remain on the page');
 await auditBridge().capture('templates-canvas-two-columns');
 await setViewport({width:980,height:640,zoom:1.25});matrix.push({kind:'canvas',theme:'dark',language:'zh',zoom,...inspectGrid()});await auditBridge().capture('templates-canvas-narrow');
 const opener=card('canvas-0'),before=rect(visible('.workspace')),body=[document.body.scrollWidth,document.body.scrollHeight];await nativeClick(opener);await wait(preview,'Canvas preview');checkPanel(preview());check(document.querySelector('.app-shell').closest('[inert]'),'Modal did not block background interaction');check(JSON.stringify(before)===JSON.stringify(rect(visible('.workspace'))),'Preview shifted AppShell');check(JSON.stringify(body)===JSON.stringify([document.body.scrollWidth,document.body.scrollHeight]),'Preview grew body');
 await setValue(preview().querySelector('.select-menu-button'),'1');await wait(()=>preview()?.querySelector('.select-menu-button')?.dataset.value==='1','immutable preview version');
 await nativeClick(button('导出',preview()));await wait(()=>visible('.template-transfer-options-dialog'),'export options');await setValue(visible('.template-transfer-options-dialog .select-menu-button'),'folder');check(calls.exports.length===0,'Opening export options admitted a Main operation');await nativeClick(button('导出',visible('.template-transfer-options-dialog')));await wait(()=>visible('[data-project-export]'),'frozen export');check(calls.exports.length===1&&calls.exports[0].templateId==='canvas-0'&&calls.exports[0].version===1&&calls.exports[0].format==='folder','Export ignored selected identity, immutable version or format');await nativeClick(button('关闭',visible('.template-transfer-dialog')));await wait(()=>!visible('.template-transfer-dialog'),'export close');await closePreview();await wait(()=>document.activeElement===opener,'Canvas preview focus restored');
 await nativeClick(button('导入',visible('.templates-header')));await wait(()=>visible('.template-transfer-options-dialog'),'import options');const options=visible('.template-transfer-options-dialog');checkPanel(options);check(options.querySelector('input[type=checkbox]').checked,'Full project import is not the default');await setValue(options.querySelector('.select-menu-button'),'zip');check(calls.imports.length===0,'Opening import options admitted a Main operation');await nativeClick(button('导入',options));await wait(()=>visible('.template-transfer-dialog')?.textContent.includes('已取消'),'native import cancellation');check(calls.imports.length===1&&calls.imports[0].includeExamples===true&&calls.imports[0].format==='zip','Import options were not frozen');await nativeClick(button('关闭',visible('.template-transfer-dialog')));
 await setViewport({width:1329,height:781,zoom:1});await nativeClick(button('提示词',visible('.templates-tabs')));await wait(()=>card('prompt-0'),'prompt cards');
 const checkbox=document.querySelector('[data-template-id="prompt-0"] input[type=checkbox]');check(rect(checkbox).width<=18&&rect(checkbox).height<=18,'Template checkbox inherited text input dimensions');await nativeClick(checkbox);check(!preview()&&checkbox.checked,'Selection also opened a preview');await nativeClick(document.querySelector('[data-template-id="prompt-1"] input[type=checkbox]'));await nativeClick(button('导出',visible('.templates-selection')));await wait(()=>calls.promptExports.length===1,'multiselect export');check(JSON.stringify(calls.promptExports[0].templateIds)===JSON.stringify(['prompt-0','prompt-1']),'Batch export changed selected IDs');await nativeClick(button('关闭',visible('.template-transfer-dialog')));
 await nativeClick(button('收藏此模板 镜头灯光 0'));await wait(()=>rows.get('prompt-0').template.favorite,'favorite acknowledgement');check(!preview(),'Favorite also opened preview');await nativeClick(button('收藏',visible('.templates-sidebar')));await wait(()=>document.querySelectorAll('.template-card').length===1,'favorite query');await nativeClick(button('全部模板',visible('.templates-sidebar')));await wait(()=>document.querySelectorAll('.template-card').length===8,'all prompt cards');
 // Clean nested editing must close one layer per native Escape, not dismiss both.
 const keyboardOpener=card('prompt-0'),overflowBefore=document.body.style.overflow;
 await nativeClick(keyboardOpener);const parentPreview=await wait(preview,'keyboard preview');
 checkTopLock(parentPreview);await keyboardCycle(parentPreview,'preview-before-editor');
 const editOpener=button('编辑',parentPreview);await nativeClick(editOpener);const nestedEditor=await wait(editor,'nested keyboard editor');
 await wait(()=>document.activeElement===nestedEditor.querySelector('input[required]'),'editor initial name focus');
 checkTopLock(nestedEditor);check(parentPreview.closest('[inert]'),'Underlying preview remains interactive while editor is open');
 await keyboardCycle(nestedEditor,'nested-editor');await auditBridge().capture('templates-nested-editor-keyboard');
 await nativeKey('Escape',nestedEditor);await wait(()=>!editor()&&preview()===parentPreview&&document.activeElement===editOpener,'Escape restores only parent preview and its edit opener');
 checkTopLock(parentPreview);check(!parentPreview.closest('[inert]'),'Parent preview was not unlocked after editor closed');
 await keyboardCycle(parentPreview,'preview-after-editor');await auditBridge().capture('templates-restored-preview-keyboard');
 await nativeKey('Escape',parentPreview);await wait(()=>!preview()&&document.activeElement===keyboardOpener,'Escape restores originating template card');
 check(!document.querySelector('.app-shell').closest('[inert]'),'Final modal close left AppShell inert');
 check(document.body.style.overflow===overflowBefore,'Final modal close did not restore original body overflow');
 check(!document.querySelector('.modal-surface-backdrop'),'A nested backdrop survived final close');
 keyboard.focusRestored=true;keyboard.locksBalanced=true;await auditBridge().capture('templates-keyboard-returned-page');
 await nativeClick(card('prompt-0'));await wait(preview,'long prompt preview');checkPanel(preview());check(preview().querySelector('pre').textContent===longText,'Preview truncated original text');check(!preview().textContent.includes('替换全文'),'Standalone browsing pretends to have an editor target');const scroll=preview().querySelector('.templates-detail');check(scroll.scrollHeight>scroll.clientHeight,'Long prompt does not scroll internally');const footer=rect(preview().querySelector('footer'));scroll.scrollTop=scroll.scrollHeight;await paint();check(JSON.stringify(footer)===JSON.stringify(rect(preview().querySelector('footer'))),'Scrolling preview moved actions');await nativeClick(button('编辑',preview()));await wait(editor,'prompt editor');checkPanel(editor());
 const label=editor().querySelector('.template-checkbox'),control=label.querySelector('input');check(rect(control).width===16&&rect(control).height===16,'Favorite checkbox not compact');check(rect(label.querySelector('span')).x>rect(control).x&&rect(label.querySelector('span')).width>=50&&rect(label.querySelector('span')).height<28,'Favorite text squeezed into a vertical column');
 const editorFooter=rect(editor().querySelector('footer')),fields=editor().querySelector('.template-editor-scroll');fields.scrollTop=fields.scrollHeight;await paint();check(JSON.stringify(editorFooter)===JSON.stringify(rect(editor().querySelector('footer'))),'Editor footer scrolls with fields');
 await setValue(editor().querySelector('textarea'),longText+'edited');await nativeClick(button('保存',editor()));await wait(()=>!editor(),'save acknowledged');check(rows.get('prompt-0').prompt===longText+'edited','Save lost full text');await closePreview();await auditBridge().capture('templates-prompt-two-columns');
 await nativeClick(button('新建模板'));await wait(editor,'new prompt editor');await setValue(editor().querySelector('input[required]'),'new prompt');await setValue(editor().querySelector('textarea'),longText);await setViewport({width:980,height:640,zoom:1.5});checkPanel(editor());const bodyRect=rect(editor().querySelector('textarea')),footerRect=rect(editor().querySelector('footer'));check(bodyRect.y+96<=footerRect.y&&bodyRect.height>=96,'Template body needs visible editing space at 150%');const inputs=[...editor().querySelectorAll('input:not([type=checkbox]),textarea')];for(const input of inputs){const style=getComputedStyle(input);check(style.backgroundColor!==getComputedStyle(editor()).backgroundColor&&style.backgroundColor!=='rgba(0, 0, 0, 0)','Editable field needs a stable visible surface');checkEditorField(input);}await auditBridge().capture('templates-long-editor-150');await nativeClick(button('保存',editor()));await wait(()=>!editor(),'new prompt save');check(rows.has('saved-prompt'),'New prompt identity missing');
 await setViewport({width:1329,height:781,zoom:1});await nativeClick(button('设置'));await wait(()=>visible('.general-settings-panel'),'General settings');await nativeClick(button('选择界面主题'));await nativeClick(button('浅色',visible('[role=listbox]')));await wait(()=>document.documentElement.dataset.theme==='light','light theme');await checkPreferenceClosed();await nativeClick(button('选择界面语言'));await nativeClick(button('English',visible('[role=listbox]')));await checkPreferenceClosed();await nativeClick(button('Close',visible('.settings-modal')));await wait(()=>visible('.templates-navigation h1')?.textContent==='Templates','English templates');inspectPageLayout();matrix.push({kind:'prompt',theme:'light',language:'en',zoom,...inspectGrid()});
 await nativeClick(card('prompt-0'));await wait(preview,'English preview');checkPanel(preview());await auditBridge().capture('templates-preview-light-en');await closePreview();
 await nativeClick(button('Canvases',visible('.templates-tabs')));await wait(()=>card('canvas-0'),'English Canvas');check(button('New template',visible('.templates-header')),'Canvas creation label differs');check(!editor(),'Canvas type switch opened an empty template editor');await auditBridge().capture('templates-canvas-light-en');
 // Preference saves intentionally remain visible over the App. At 150% the
 // bottom notification covers the first card's center. Dismiss through its
 // actual owned pointer action; never bypass nativeClick's occlusion check.
 await dismissNotifications();
 for(const zoomValue of [1.25,1.5]){await setViewport({width:980,height:640,zoom:zoomValue});matrix.push({kind:'canvas',theme:'light',language:'en',zoom,...inspectGrid()});await nativeClick(card('canvas-0'));await wait(preview,'scaled Canvas preview');checkPanel(preview());await closePreview();}
 return{matrix,calls,keyboard,dismissedNotifications,nativeClicks:true,completeAppShell:true,originalTextPreserved:true,paidRequests:0};
});
`

describe('template layout inside the complete AppShell', () => {
  it('keeps per-kind queries, scroll and sorting while the full-height navigation fits narrow windows', async () => {
    const { result } = await runElectronRendererAudit<{
      queryAndScrollRetained: boolean
      sortRetained: boolean
      narrowToolbarReachable: boolean
    }>({
      label: 'templates-navigation-memory',
      width: 980,
      height: 640,
      zoom: 1.25,
      module: `${auditFixture}
runRendererAudit(async()=>{
 await wait(()=>visible('.app-shell .app-workspace > .workspace-content')&&!visible('.loading-pane'),'AppShell');
 await nativeClick(button('模板库',visible('.nav-list')));await wait(()=>card('prompt-0'),'prompt page');inspectPageLayout();
 const search=()=>visible('.templates-search input'),tag=()=>visible('.template-tag-filter input'),list=()=>visible('.template-list'),sort=()=>visible('.templates-sort button'),ids=()=>[...list().querySelectorAll('.template-card')].map(el=>el.dataset.templateId);
 await setValue(search(),'镜头');await setValue(tag(),'灯光');await wait(()=>!list().matches('[aria-busy="true"]'),'prompt filtered');
 // Distinct title order proves sorting changes presentation without changing identity.
 rows.get('prompt-7').template.title='阿尔法镜头';changed();await wait(()=>card('prompt-7')?.textContent.includes('阿尔法'),'title refreshed');
 const before=ids();await nativeClick(sort());await nativeClick(button('按名称',visible('[role=listbox]')));check(sort().getAttribute('aria-expanded')==='false'&&document.activeElement===sort(),'Sort should close and return focus');await checkPreferenceClosed();
 const expected=[...rows.values()].filter(d=>d.template.kind==='prompt').map(d=>d.template).sort((a,b)=>a.title.localeCompare(b.title,'zh')).map(t=>t.id);check(JSON.stringify(ids())===JSON.stringify(expected)&&JSON.stringify(ids())!==JSON.stringify(before),'Name sort did not reorder the loaded template identities');
 list().scrollTop=240;await paint();const promptScroll=list().scrollTop;check(promptScroll>0,'Prompt fixture must scroll');
 await nativeClick(button('画板',visible('.templates-tabs')));await wait(()=>card('canvas-0')&&!list().matches('[aria-busy="true"]'),'canvas page');
 check(search().value===''&&tag().value===''&&sort().dataset.value==='updated','Prompt query or sort leaked into Canvas');
 await setValue(search(),'分镜');await setValue(tag(),'测试');await wait(()=>!list().matches('[aria-busy="true"]'),'canvas filtered');list().scrollTop=160;await paint();const canvasScroll=list().scrollTop;check(canvasScroll>0,'Canvas fixture must scroll');
 await nativeClick(button('提示词',visible('.templates-tabs')));await wait(()=>card('prompt-0')&&!list().matches('[aria-busy="true"]'),'prompt restored');await paint();
 check(search().value==='镜头'&&tag().value==='灯光'&&Math.abs(list().scrollTop-promptScroll)<1&&sort().dataset.value==='title','Prompt query, scroll or sort was lost');
 await nativeClick(button('画板',visible('.templates-tabs')));await wait(()=>card('canvas-0')&&!list().matches('[aria-busy="true"]'),'Canvas restored');await paint();
 check(search().value==='分镜'&&tag().value==='测试'&&Math.abs(list().scrollTop-canvasScroll)<1&&sort().dataset.value==='updated','Canvas query, scroll or sort was lost');
 for(const size of [{width:640,height:600,zoom:1},{width:980,height:640,zoom:1.5}]){await setViewport(size);inspectGrid();await nativeClick(sort());await nativeClick(button('最近更新',visible('[role=listbox]')));await checkPreferenceClosed();}
 await auditBridge().capture('templates-navigation-narrow');
 return{queryAndScrollRetained:true,sortRetained:true,narrowToolbarReachable:true};
});`,
    })
    expect(result).toEqual({ queryAndScrollRetained: true, sortRetained: true, narrowToolbarReachable: true })
  }, 90_000)

  it('keeps prompt and Canvas cards in responsive readable columns at 1600×900 with native preview clicks', async () => {
    const { result } = await runElectronRendererAudit<{
      matrix: { kind: string; columns: number; viewport: number[] }[]
      nativeClicks: boolean
      completeAppShell: boolean
      paidRequests: number
    }>({
      label: 'ui-optimization-template-large',
      width: 1600,
      height: 900,
      zoom: 1,
      evidenceDirectory: 'ui-optimization',
      module: `${auditFixture}
runRendererAudit(async()=>{
 await wait(()=>visible('.app-shell .app-workspace > .workspace-content')&&!visible('.loading-pane'),'complete large AppShell');
 check(visible('.sidebar')&&visible('.workspace .view-stage'),'Missing real application shell');
 check(innerWidth===1600&&innerHeight===900,'Large-window content viewport was not 1600×900');
 await nativeClick(button('模板库',visible('.nav-list')));await wait(()=>card('prompt-0'),'large prompt page');inspectPageLayout();
 matrix.push({kind:'prompt',...inspectGrid()});await auditBridge().capture('templates-prompt-1600x900');
 const background=rect(visible('.workspace'));
 await nativeClick(card('prompt-0'));await wait(preview,'large prompt preview');checkPanel(preview());
 check(preview().querySelector('pre').textContent===longText,'Large preview lost literal prompt text');
 check(JSON.stringify(background)===JSON.stringify(rect(visible('.workspace'))),'Large preview moved the AppShell');
 await closePreview();
 await nativeClick(button('画板',visible('.templates-tabs')));await wait(()=>card('canvas-0'),'large Canvas page');
 matrix.push({kind:'canvas',...inspectGrid()});await auditBridge().capture('templates-canvas-1600x900');
 await nativeClick(card('canvas-0'));await wait(preview,'large Canvas preview');checkPanel(preview());
 check(preview().querySelector('.select-menu-button')?.dataset.value==='2','Large Canvas preview lost immutable version');
 await closePreview();check(!document.querySelector('.app-shell').closest('[inert]'),'Large preview left background locked');
 return{matrix,nativeClicks:true,completeAppShell:true,paidRequests:0};
});`,
    })
    expect(result).toMatchObject({ nativeClicks: true, completeAppShell: true, paidRequests: 0 })
    expect(result.matrix).toEqual([
      expect.objectContaining({ kind: 'prompt', columns: 5, viewport: [1600, 900] }),
      expect.objectContaining({ kind: 'canvas', columns: 5, viewport: [1600, 900] }),
    ])
  }, 90_000)

  it('uses responsive cards and independent reachable previews/editors in standard, narrow, scaled and localized windows', async () => {
    const { result, directory } = await runElectronRendererAudit<{
      nativeClicks: boolean
      completeAppShell: boolean
      originalTextPreserved: boolean
      paidRequests: number
      keyboard: {
        trustedKeyDowns: number
        tab: number
        shiftTab: number
        escape: number
        cycles: { name: string; controls: number; forwardWrap: boolean; backwardWrap: boolean }[]
        focusRestored: boolean
        locksBalanced: boolean
      }
      matrix: unknown[]
      calls: { imports: unknown[]; exports: unknown[]; promptExports: unknown[] }
    }>({
      label: 'ui-optimization-template-appshell',
      module: auditModule,
      width: 1329,
      height: 781,
      timeoutMs: 120_000,
      evidenceDirectory: 'ui-optimization',
    })
    const evidence = resolve('../../output/ui-optimization/templates-appshell')
    await mkdir(evidence, { recursive: true })
    await cp(resolve('../..', directory), evidence, { recursive: true })
    expect(result).toMatchObject({
      nativeClicks: true,
      completeAppShell: true,
      originalTextPreserved: true,
      paidRequests: 0,
    })
    expect(result.calls.imports).toHaveLength(1)
    expect(result.calls.exports).toHaveLength(1)
    expect(result.calls.promptExports).toHaveLength(1)
    expect(result.matrix).toHaveLength(8)
    expect(result.keyboard).toMatchObject({ escape: 2, focusRestored: true, locksBalanced: true })
    expect(result.keyboard.cycles.map(({ name }) => name)).toEqual([
      'preview-before-editor',
      'nested-editor',
      'preview-after-editor',
    ])
    expect(result.keyboard.cycles.every(({ forwardWrap, backwardWrap }) => forwardWrap && backwardWrap)).toBe(true)
    expect(result.keyboard.tab).toBeGreaterThan(0)
    expect(result.keyboard.shiftTab).toBe(result.keyboard.tab)
    expect(result.keyboard.trustedKeyDowns).toBe(
      result.keyboard.tab + result.keyboard.shiftTab + result.keyboard.escape,
    )
  }, 150_000)
})
