import { execFileSync } from 'node:child_process'
import { cp, mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const module = `
import {createElement as h,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ChatVideoOperationComposer} from '/src/renderer/src/views/generation/ChatVideoOperationComposer.tsx';
import {CanvasVideoOperationComposer} from '/src/renderer/src/features/canvas/components/CanvasVideoOperationComposer.tsx';
import {useChatVideoOperationDraft} from '/src/renderer/src/views/generation/useChatVideoOperationDraft.ts';
import {ComposerSubmit} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {serializePromptMentionEditor,setPromptMentionSerializedCaret} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,auditBridge,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/app-design-system.css';
const clone=value=>structuredClone(value),source={kind:'asset',assetId:'fixture-video'},ref={id:'doc',version:1,sourceRevision:'source-v1'};
const preview='hoodmagic-media://artifact/external-portrait',image='hoodmagic-image://fixture/annotation';
const bindings=[{bindingId:'annotation-late',entryId:'late',frameId:'frame-late',sourceRevision:'source-v1',timestamp:1.875},{bindingId:'annotation-early',entryId:'early',frameId:'frame-early',sourceRevision:'source-v1',timestamp:1.125}];
const marker=id=>'{{hoodmagic:material-ref:annotation-'+id+'}}';
const initialPrompt='前文'+marker('late')+'改成蓝色，'+marker('early')+'保留镜头，末尾';
const materials=bindings.map(b=>({entryId:b.entryId,frameId:b.frameId,imageAssetId:'image-'+b.entryId,previewUrl:image,timestamp:b.timestamp,description:'旧说明不得再提交'}));
const initial={source,prompt:initialPrompt,annotationPrompt:{schemaVersion:1,bindings},annotationDocument:ref,modelConfigId:'fixture-model',duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward',attachments:[{kind:'web_link',url:'https://example.test/notes'}]};
const asset={id:'fixture-video',name:'主视频',assetType:'Video',assetUrl:'asset://fixture-video',url:preview,status:'Active',videoInputMediaFacts:{state:'measured',durationSeconds:4,displayWidth:360,displayHeight:640}};
const cap={operations:{edit:'ready',extend:'ready'},annotationEditing:true,outputFormats:['mp4','mov'],supportedResolutions:['720p'],supportedRatios:['adaptive'],durationMin:4,durationMax:12,allowSmartDuration:true,inputRules:{imageMax:2,videoMax:1,audioMax:0,editDurationFollowsSource:true,operationRatioFollowsSource:{edit:true}}};
let chat={revision:1,draft:clone(initial),materials:clone(materials)},workflow,rerender=()=>{},store,failWrite=false,releaseWrite,delayWrite=false;
const requests=[],writes=[],checks={},layouts=[],listeners=new Set();
const api={listAssets:async()=>({items:[asset]}),readChatVideoOperationDraft:async()=>clone(chat),
 writeChatVideoOperationDraft:async r=>{writes.push(clone(r));if(delayWrite)await new Promise(resolve=>releaseWrite=resolve);if(failWrite)throw Error('fixture persistence failure');if(r.expectedRevision!==chat.revision)throw Error('draft revision conflict');chat={...chat,revision:chat.revision+1,draft:clone(r.draft)};return clone(chat)},
 onChatVideoOperationDraftChanged:listener=>{listeners.add(listener);return()=>listeners.delete(listener)},
 projectVideoAnnotationDocument:async()=>clone(materials),createVideoTask:async r=>requests.push({surface:'chat',revision:chat.revision,request:clone(r)}),
 getCanvasVideoInputMediaFacts:async()=>({inputs:[]}),openChatMediaWindow:async()=>({sessionId:'fixture-session'})};window.videoTool=api;
const controller={language:'zh',workspaceItemId:'external-unified',assets:[asset],tasks:[],videoModelConfigId:'fixture-model',runtimeVideoModels:[{model:{mediaKind:'video',modelConfigId:'fixture-model',readiness:'ready',capabilities:cap}}],videoModelSelectOptions:[{value:'fixture-model',label:'本地协议夹具'}],setMediaKind:()=>{},setVideoGenerationMode:()=>{},api,onRefreshTasks:async()=>{},text:{submit:'生成'}};
const host=document.createElement('main');host.style.cssText='width:700px;max-width:calc(100vw - 32px);margin:60px auto';document.body.append(host);const root=createRoot(host);
const setupWorkflow=()=>workflow={...createPrimaryWorkflow('canvas-unified'),revision:1,nodes:[{id:'editor',type:'video_generation',position:{x:120,y:120},data:{label:'现有目标',functionMode:'video_editor',generationMode:'edit',primarySource:source,sourceAsset:{assetId:asset.id,name:asset.name,assetUrl:asset.assetUrl,status:'Active',namespace:'hoodmagic'},...clone(initial),ratio:'adaptive'}}],edges:[]};
function CanvasHarness(){const [,tick]=useState(0);rerender=()=>tick(x=>x+1);const node=workflow.nodes[0];const actions={language:'zh',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),videoModelOptions:[{...cap,id:'fixture-model',model:'fixture',label:'模型'}],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,getRunDisabledReason:()=>undefined,onRunNode:()=>{},onUpdateVideo:(id,patch)=>{workflow={...workflow,revision:workflow.revision+1,nodes:workflow.nodes.map(n=>({...n,data:{...n.data,...patch}}))};rerender()}};
 return h(WorkflowNodeActionsProvider,{value:actions},h(CanvasVideoOperationComposer,{node,disabled:false,onError:message=>{throw Error(message)},submit:h(ComposerSubmit,{label:'生成',onClick:()=>requests.push({surface:'canvas',revision:workflow.revision,node:clone(workflow.nodes[0])})})}));}
function HookHarness(){store=useChatVideoOperationDraft(api,'hook-unified','edit','fixture-model');return h('span',null,store.draft.prompt)}
const field=()=>host.querySelector('.unified-video-prompt-editor__body');const value=()=>serializePromptMentionEditor(field());
const current=owner=>owner==='chat'?chat.draft:workflow.nodes[0].data;
const key=async(name,mods=[])=>{await auditBridge().input({type:'keyDown',keyCode:name,modifiers:mods});await auditBridge().input({type:'keyUp',keyCode:name,modifiers:mods});await paint()};
const type=text=>{field().focus();setPromptMentionSerializedCaret(field(),value().length);document.execCommand('insertText',false,text)};
const selectChip=chip=>{field().focus();const range=document.createRange();range.selectNode(chip);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range)};
const button=label=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label||b.getAttribute('aria-label')===label);
const generate=()=>button('生成');
const mouseClick=async(x,y)=>{await auditBridge().input({type:'mouseDown',button:'left',x,y});await auditBridge().input({type:'mouseUp',button:'left',x,y});await paint()};
runRendererAudit(async()=>{
 for(const owner of ['chat','canvas']){
  await auditBridge().viewport({width:1000,height:750,zoom:1});
  setupWorkflow();chat={revision:1,draft:clone(initial),materials:clone(materials)};
  flushSync(()=>root.render(owner==='chat'?h(ChatVideoOperationComposer,{controller,operation:'edit'}):h(CanvasHarness)));
  await wait(()=>field()?.querySelectorAll('[data-video-frame-reference]').length===2,'one prompt with two frame references');await paint();
  const editor=field();check(host.querySelectorAll('[contenteditable=true]').length===1&&!host.querySelector('textarea'),'Multiple editable text sources');
  check(!host.querySelector('[data-annotation-description]')&&!host.textContent.includes('撤销删除'),'Legacy description input/undo still visible');
  const stack=host.querySelector(owner==='chat'?'.chat-material-tray':'.video-annotation-stack');
  check(stack?.querySelector('.composer-material-stack__count')?.textContent===(owner==='canvas'?'3':'2')&&!stack.querySelector('.lucide-plus')&&!host.querySelector('.video-annotation-stack__add'),'Mixed material count excludes annotations or overlaps an add button');checks[owner+'NoAnnotationAddOverlay']=true;
  const references=[...editor.querySelectorAll('[data-video-frame-reference]')];
  check(value()===initialPrompt&&references.map(chip=>chip.dataset.entryId).join(',')==='late,early','User ordering changed');checks[owner+'SingleOrderedHost']=true;
  check(references.every(chip=>chip.textContent==='00:01')&&references.map(chip=>chip.title).join(',')==='00:01.875,00:01.125','External time labels must show seconds and retain precise accessible times');checks[owner+'SecondLabelsExactBindings']=true;
  const chip=editor.querySelector('[data-video-frame-reference]'),chipStyle=getComputedStyle(chip),chipBox=chip.getBoundingClientRect(),editorBox=editor.getBoundingClientRect();
  check(chipStyle.display==='inline'&&chipStyle.width==='auto'&&parseFloat(chipStyle.minHeight)===0&&chipBox.width<editorBox.width/2&&chipBox.height<40,'Time reference inherited full-width editable body geometry');
  checks[owner+'InlineTimeReference']=true;
  editor.blur();const composer=host.querySelector('.media-composer'),blank=composer.getBoundingClientRect();
  await mouseClick(Math.round(blank.right-3),Math.round(blank.top+3));check(document.activeElement===editor,'Clicking video edit composer padding did not focus the prompt');checks[owner+'BlankFocus']=true;
  const parameter=[...host.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')?.startsWith('视频参数')),parameterBox=parameter.getBoundingClientRect();
  await mouseClick(Math.round(parameterBox.left+parameterBox.width/2),Math.round(parameterBox.top+parameterBox.height/2));
  await wait(()=>document.querySelector('.video-parameter-popover'),'parameter button remains operable');
  check(document.activeElement!==editor,'Composer blank focus intercepted a parameter button');flushSync(()=>parameter.click());await paint();checks[owner+'ParameterButtonPreserved']=true;
  type('最后字符');flushSync(()=>generate().click());await wait(()=>requests.at(-1)?.surface===owner,'generation after final input');
  const saved=current(owner),request=requests.at(-1);check((request.request??request.node.data).prompt===saved.prompt&&JSON.stringify((request.request??request.node.data).annotationPrompt)===JSON.stringify(saved.annotationPrompt),'Prompt and bindings came from different revisions');
  check(saved.prompt.endsWith('最后字符')&&!JSON.stringify(request).includes('旧说明不得再提交'),'Final text lost or descriptions recompiled');checks[owner+'FinalInputSnapshot']=true;
  check(JSON.stringify(saved.annotationPrompt)===JSON.stringify(initial.annotationPrompt)&&JSON.stringify((request.request??request.node.data).annotationDocument)===JSON.stringify(ref),'Time labels changed the exact request binding or document identity');checks[owner+'ExactRequestTime']=true;
  selectChip(editor.querySelector('[data-entry-id="early"]'));await key('Delete');await wait(()=>!field().querySelector('[data-entry-id="early"]'),'last reference deletion');
  check(value().includes('保留镜头，末尾最后字符'),'Deleting time reference deleted following free text');
  selectChip(editor.querySelector('[data-entry-id="late"]'));await key('Delete');await wait(()=>!field().querySelector('[data-video-frame-reference]'),'zero references');
  check(field()===editor,'Removing last reference unmounted editor');check(!host.querySelector('.video-annotation-stack,.chat-material-tray .composer-material-stack,.chat-material-tray .composer-material-single'),'Inactive historical images remained active');
  cap.annotationEditing=false;
  flushSync(()=>owner==='chat'?root.render(h(ChatVideoOperationComposer,{controller:{...controller},operation:'edit'})):rerender());
  await paint();check(!generate().disabled,'An undo-only historical document blocked a model with no active annotation references');
  checks[owner+'HistoricalAssetsNotActive']=true;
  cap.annotationEditing=true;
  flushSync(()=>owner==='chat'?root.render(h(ChatVideoOperationComposer,{controller:{...controller},operation:'edit'})):rerender());await paint();
  type('新文字');await paint();await key('Z',['control']);check(!value().endsWith('新文字')&&!field().querySelector('[data-video-frame-reference]'),'Undo did not restore latest text operation first');
  await key('Z',['control']);check(field().querySelector('[data-entry-id="late"]')&&value().includes('改成蓝色'),'Undo did not restore last frame binding and keep free text');
  await key('Z',['control','shift']);check(!field().querySelector('[data-video-frame-reference]'),'Redo did not remove reference');await key('Z',['control']);checks[owner+'DeleteTextReferenceHistory']=true;
  if(!host.querySelector('.video-annotation-stack__actions')){flushSync(()=>host.querySelector('.composer-material-stack__trigger').click());await paint();}
  const actions=document.querySelector('.video-annotation-stack__actions');check(actions,'Saved annotation has no item-specific action');flushSync(()=>actions.click());await paint();flushSync(()=>button('移除标注图片').click());await wait(()=>!field().querySelector('[data-video-frame-reference]'),'menu removal');
  check(document.activeElement===field()&&value().includes('改成蓝色'),'Menu deletion lost focus/text');await key('Z',['control']);check(field().querySelector('[data-entry-id="late"]'),'Menu delete outside unified undo');checks[owner+'MenuDeleteUndo']=true;
  const before=requests.length;field().focus();setPromptMentionSerializedCaret(field(),value().length);field().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  document.execCommand('insertText',false,'组合');flushSync(()=>generate().click());await paint();check(requests.length===before,'Generation submitted unfinished composition');
  field().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));document.execCommand('insertText',false,'末');await wait(()=>requests.length===before+1,'composition final input flush');
  check((requests.at(-1).request??requests.at(-1).node.data).prompt.endsWith('组合末'),'Composition final character lost');checks[owner+'SyntheticImeFlush']=true;
  if(owner==='chat'){
    failWrite=true;type('失败保留');flushSync(()=>generate().click());await wait(()=>host.querySelector('[role=alert]'),'persistence error');check(requests.length===before+1&&value().endsWith('失败保留'),'Failed save generated or discarded text');
    failWrite=false;flushSync(()=>button('重试保存').click());await wait(()=>!host.querySelector('[role=alert]'),'save retry');flushSync(()=>generate().click());await wait(()=>requests.length===before+2,'generation after retry');checks.chatPersistenceFailure=true;
  }
  for(const theme of ['dark','light'])for(const viewport of [{width:1000,height:750,zoom:1},{width:800,height:600,zoom:1.5}]){
    document.documentElement.dataset.theme=theme;await auditBridge().viewport(viewport);await paint();await auditBridge().capture(owner+'-'+theme+'-'+Math.round(viewport.zoom*100));const box=field().getBoundingClientRect(),reference=field().querySelector('[data-video-frame-reference]'),referenceStyle=getComputedStyle(reference),referenceBox=reference.getBoundingClientRect();check(box.width>0&&box.right<=innerWidth+1,'Prompt outside supported viewport');check(referenceStyle.display==='inline'&&referenceStyle.width==='auto'&&parseFloat(referenceStyle.minHeight)===0&&referenceBox.width<box.width/2&&referenceBox.height<40,'Time reference expanded after theme/window/zoom change');layouts.push({owner,theme,...viewport,referenceDisplay:referenceStyle.display,referenceWidth:referenceBox.width,referenceHeight:referenceBox.height});
  }
 }
 // Hook-only races exercise the actual renderer store with delayed Main acknowledgements.
 await auditBridge().viewport({width:1000,height:750,zoom:1});chat={revision:1,draft:clone(initial),materials:clone(materials)};flushSync(()=>root.render(h(HookHarness)));await wait(()=>store&&!store.loading,'hook loaded');
 delayWrite=true;flushSync(()=>store.setDraft(d=>({...d,prompt:'第一快照'})));const pending=store.flush();await wait(()=>releaseWrite,'write held');flushSync(()=>store.setDraft(d=>({...d,prompt:'最新快照',outputFormat:'mov'})));delayWrite=false;releaseWrite();await pending;
 check(chat.draft.prompt==='最新快照'&&chat.draft.outputFormat==='mov'&&store.getDraft().prompt==='最新快照','Late write overwrote new text or flush returned a stale snapshot');checks.chatConcurrentFlush=true;
 chat={...chat,revision:chat.revision+1,draft:{...chat.draft,prompt:'高级编辑保存的唯一正文',annotationPrompt:{schemaVersion:1,bindings:[bindings[0]]}}};await store.refresh();check(store.getDraft().prompt===chat.draft.prompt&&store.getDraft().annotationPrompt.bindings.length===1,'Annotation event refreshed document without prompt/bindings');checks.chatAtomicRefresh=true;
 flushSync(()=>store.setDraft(d=>({...d,watermark:true})));
 chat={...chat,revision:chat.revision+1,draft:{...chat.draft,modelConfigId:'remote-model',outputFormat:'mp4',attachments:[{kind:'web_link',url:'https://example.test/new-notes'}]}};
 await store.refresh();check(store.getDraft().modelConfigId==='remote-model'&&store.getDraft().outputFormat==='mp4'&&store.getDraft().watermark===true&&store.getDraft().attachments[0].url==='https://example.test/new-notes','Remote parameters or attachments were overwritten by unchanged local fields');
 await store.flush();check(chat.draft.modelConfigId==='remote-model'&&chat.draft.outputFormat==='mp4'&&chat.draft.watermark===true,'Automatic flush reverted Main parameters');checks.chatThreeWayParameters=true;
 flushSync(()=>store.setDraft(d=>({...d,returnLastFrame:true})));
 chat={...chat,revision:chat.revision+1,draft:{...chat.draft,prompt:'参数保存期间的远端正文'}};
 await store.retry();check(store.getDraft().prompt==='参数保存期间的远端正文'&&chat.draft.prompt==='参数保存期间的远端正文'&&chat.draft.returnLastFrame===true,'Retry overwrote a remote prompt with a parameter-only local draft');checks.chatRetryMergesRemotePrompt=true;
 const local='本地未保存正文';flushSync(()=>store.setDraft(d=>({...d,prompt:local})));chat={...chat,revision:chat.revision+1,draft:{...chat.draft,prompt:'远端正文'}};await store.refresh();check(store.getDraft().prompt===local,'Remote refresh overwrote dirty prompt');let blocked=false;try{await store.flush()}catch{blocked=true}check(blocked,'Conflicting body silently overwrote remote draft');checks.chatConflictPreserved=true;
 root.unmount();host.remove();return{checks,layouts,requests,writes,nativeIme:'Unrun',osDpi:'Unrun',supplier:'Unrun'};
});`
it('uses one continuous prompt in Chat/Canvas and persists the final same-version snapshot', async () => {
  const projectRoot = fileURLToPath(new URL('../../../../../../../', import.meta.url))
  const fixtureRoot = resolve(projectRoot, 'tmp/video-edit-external-fixtures')
  const evidenceRoot = resolve(projectRoot, 'output/video-edit-display-loading-followup-2026-10-12/renderer-hosts')
  await Promise.all([mkdir(fixtureRoot, { recursive: true }), mkdir(evidenceRoot, { recursive: true })])
  const require = createRequire(import.meta.url)
  const ffmpeg = resolve(require.resolve('@ffmpeg-installer/win32-x64/package.json'), '..', 'ffmpeg.exe')
  const video = resolve(fixtureRoot, 'portrait.mp4')
  const image = resolve(fixtureRoot, 'annotation.png')
  execFileSync(
    ffmpeg,
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=360x640:rate=12:duration=4',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      video,
    ],
    { windowsHide: true, stdio: 'pipe' },
  )
  execFileSync(
    ffmpeg,
    ['-y', '-i', video, '-vf', 'drawbox=x=36:y=128:w=144:h=224:color=red:thickness=4', '-frames:v', '1', image],
    { windowsHide: true, stdio: 'pipe' },
  )
  const result = await runElectronRendererAudit<{ checks: Record<string, boolean>; layouts: unknown[] }>({
    label: 'video-edit-external-hosts',
    module,
    graphics: 'warp',
    width: 1000,
    height: 750,
    timeoutMs: 90_000,
    mediaFixtures: {
      'hoodmagic-media://artifact/external-portrait': { filePath: video, mimeType: 'video/mp4' },
      'hoodmagic-image://fixture/annotation': { filePath: image, mimeType: 'image/png' },
    },
  })
  await cp(resolve(projectRoot, result.directory), resolve(evidenceRoot, basename(result.directory)), {
    recursive: true,
  })
  await writeFile(resolve(evidenceRoot, 'external-composer-results.json'), JSON.stringify(result.result, null, 2))
  expect(Object.values(result.result.checks).every(Boolean)).toBe(true)
  expect(result.result.layouts).toHaveLength(8)
}, 120_000)
