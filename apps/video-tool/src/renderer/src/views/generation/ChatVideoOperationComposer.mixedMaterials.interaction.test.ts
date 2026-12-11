import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

type MixedMaterialsAudit = {
  checks: Record<string, boolean>
  layouts: Array<{ theme: string; width: number; zoom: number; count: number }>
}

const module = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ChatVideoOperationComposer} from '/src/renderer/src/views/generation/ChatVideoOperationComposer.tsx';
import {chatOperationDraftKey} from '/src/renderer/src/views/generation/ChatVideoComposerController.ts';
import {serializePromptMentionEditor} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
import {assertAudit as check,nextPaint as paint,waitForAudit as wait,auditBridge,runRendererAudit,clickAudit,escapeAudit,auditButton} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/app-design-system.css';

const clone=value=>structuredClone(value);
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120"><rect width="240" height="120" fill="#386"/><circle cx="60" cy="60" r="28" fill="#edb"/></svg>');
const source={kind:'asset',assetId:'fixture-video'},documentRef={id:'chat-document',version:7,sourceRevision:'source-v1'};
const bindings=[
 {bindingId:'annotation-late',entryId:'late',frameId:'frame-late',sourceRevision:'source-v1',timestamp:1.875},
 {bindingId:'annotation-early',entryId:'early',frameId:'frame-early',sourceRevision:'source-v1',timestamp:1.125},
];
const marker=id=>'{{hoodmagic:material-ref:annotation-'+id+'}}';
const prompt='前文'+marker('late')+'改成蓝色，'+marker('early')+'保留镜头，末尾';
const materials=bindings.map(b=>({entryId:b.entryId,frameId:b.frameId,imageAssetId:'image-'+b.entryId,previewUrl:image,timestamp:b.timestamp,description:'旧说明不得再提交'}));
// The ordinary asset deliberately shares an entryId with an annotation.
const ordinary={id:'early',name:'辅助参考',assetType:'Image',assetUrl:'asset://ordinary-early',url:image,status:'Active'};
const primary={id:'fixture-video',name:'主视频',assetType:'Video',assetUrl:'asset://fixture-video',url:'',status:'Active',videoInputMediaFacts:{state:'measured',durationSeconds:4,displayWidth:360,displayHeight:640}};
const assets=[primary,ordinary];
const initial={source,prompt,annotationPrompt:{schemaVersion:1,bindings},annotationDocument:documentRef,modelConfigId:'fixture-model',referenceAssetIds:[ordinary.id],duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward'};
const cap={operations:{edit:'ready',extend:'ready'},annotationEditing:true,outputFormats:['mp4'],supportedResolutions:['720p'],supportedRatios:['adaptive'],durationMin:4,durationMax:12,allowSmartDuration:true,inputRules:{imageMax:6,videoMax:2,audioMax:1,editDurationFollowsSource:true,operationRatioFollowsSource:{edit:true}}};
const slots=new Map(),listeners=new Set(),writes=[],opens=[],requests=[],checks={},layouts=[];
const api={
 listAssets:async()=>({items:assets}),
 readChatVideoOperationDraft:async r=>clone(slots.get(r.workspaceItemId)),
 writeChatVideoOperationDraft:async r=>{
  const current=slots.get(r.workspaceItemId);check(r.expectedRevision===current.revision,'Fixture draft revision mismatch');
  check(JSON.stringify(r.source)===JSON.stringify(current.draft.source),'Chat write changed its source');
  const next={...current,revision:current.revision+1,draft:clone(r.draft)};slots.set(r.workspaceItemId,next);writes.push(clone(r));return clone(next);
 },
 onChatVideoOperationDraftChanged:listener=>{listeners.add(listener);return()=>listeners.delete(listener)},
 projectVideoAnnotationDocument:async()=>clone(materials),
 createVideoTask:async r=>{requests.push(clone(r))},
 openChatMediaWindow:async r=>{opens.push(clone(r));return{sessionId:'fixture-session'}},
};window.videoTool=api;
const controller={language:'zh',workspaceItemId:'mixed',assets,tasks:[],videoModelConfigId:'fixture-model',runtimeVideoModels:[{model:{mediaKind:'video',modelConfigId:'fixture-model',readiness:'ready',capabilities:cap}}],videoModelSelectOptions:[{value:'fixture-model',label:'本地协议夹具'}],setMediaKind:()=>{},setVideoGenerationMode:()=>{},api,onRefreshTasks:async()=>{},text:{submit:'生成'}};
const host=document.createElement('main');host.style.cssText='width:700px;max-width:calc(100vw - 32px);margin:36px auto';document.body.append(host);const root=createRoot(host);
const field=()=>host.querySelector('.unified-video-prompt-editor__body');
const tray=()=>host.querySelector('.chat-material-tray');
const stack=()=>host.querySelector('.composer-material-stack__trigger');
const connected=()=>document.querySelector('[aria-label="已接入素材"]');
let workspaceId='mixed';
const saved=()=>slots.get(workspaceId).draft;
const openStack=async()=>{
 if(!connected())await clickAudit(stack());
 return await wait(()=>connected()?.querySelector('.composer-material-popover__list'),'mixed material list');
};
const mount=async(id,draft=initial,projected=materials,operation='edit')=>{
 workspaceId=id;slots.set(id,{revision:1,draft:clone(draft),materials:clone(projected)});
 if(operation==='extend')localStorage.setItem(chatOperationDraftKey(id,'extend'),JSON.stringify(draft));
 flushSync(()=>root.render(h(ChatVideoOperationComposer,{controller:{...controller,workspaceItemId:id},operation})));
 await wait(()=>operation==='edit'?field()&&serializePromptMentionEditor(field())===draft.prompt:host.querySelector('textarea')?.value===draft.prompt,'Chat draft loaded');
 await paint();
};
const assertSlot=(count,operation='edit')=>{
 const rail=host.querySelector('.media-composer__references');
 const add=rail?.querySelector('[aria-label="添加辅助参考"]');
 check(rail&&add,'Primary rail/add action missing');
 check(host.querySelectorAll('.chat-material-tray').length===(count?1:0),'Mixed tray mounted more than once or reserves an empty slot');
 check(!host.querySelector('.video-annotation-stack'),'Separate annotation stack still mounted');
 check(host.querySelectorAll('.composer-material-stack__trigger').length===(count>1?1:0),'Expected exactly one collapsed mixed stack');
 if(count){
  check(tray().dataset.materialCount===String(count),'Tray count does not include both material kinds');
  check(Boolean(tray().compareDocumentPosition(add)&(operation==='edit'?Node.DOCUMENT_POSITION_FOLLOWING:Node.DOCUMENT_POSITION_PRECEDING)),'Mixed tray on wrong side of auxiliary +');
 }
 if(count>1)check(stack().querySelector('.composer-material-stack__count')?.textContent===String(count),'Mixed stack count must be '+count+', actual '+stack()?.textContent);
 check(rail.children[0].classList.contains('media-composer__asset'),'Main video no longer has its independent slot');
 check(add.querySelectorAll('svg').length===1&&!tray()?.querySelector('.media-composer__add'),'Auxiliary add action duplicated');
};
runRendererAudit(async()=>{
 await mount('mixed');
 // First assertion is the before-fix regression: two annotations plus one ordinary reference.
 check(stack()?.querySelector('.composer-material-stack__count')?.textContent==='3','Expected one mixed stack count 3; actual '+stack()?.textContent);
 assertSlot(3);checks.oneMixedSlot=true;
 check(serializePromptMentionEditor(field())===prompt,'Stack sort reordered prompt markers');
 check([...field().querySelectorAll('[data-video-frame-reference]')].map(x=>x.dataset.entryId).join(',')==='late,early','Prompt binding order changed');
 check([...field().querySelectorAll('[data-video-frame-reference]')].every(x=>x.textContent==='00:01'),'Same-second visible labels changed');checks.promptOrderAndSeconds=true;

 for(const theme of ['dark','light'])for(const viewport of [{width:1000,height:750,zoom:1},{width:800,height:600,zoom:1.5}]){
  document.documentElement.dataset.theme=theme;await auditBridge().viewport(viewport);await paint();assertSlot(3);
  const add=host.querySelector('[aria-label="添加辅助参考"]'),a=tray().getBoundingClientRect(),b=add.getBoundingClientRect(),p=field().getBoundingClientRect();
  check(a.width<=73&&a.height<=73&&a.right<=b.left+1&&b.right<=p.left+1&&p.right<=innerWidth+1,'Mixed stack/add/prompt geometry changed');
  await auditBridge().capture('chat-mixed-'+theme+'-'+Math.round(viewport.zoom*100));layouts.push({theme,...viewport,count:3});
 }
 await auditBridge().viewport({width:1000,height:750,zoom:1});document.documentElement.dataset.theme='dark';await paint();
 let list=await openStack(),tiles=[...list.querySelectorAll('.composer-material')];
 check(tiles.length===3&&tiles[0].querySelector('[aria-label="继续编辑 00:01.125"]')&&tiles[1].querySelector('[aria-label="继续编辑 00:01.875"]')&&tiles[2].querySelector('[aria-label="预览 辅助参考"]'),'Mixed list order or exact frame action identities incorrect');
 checks.annotationFirstNamespacedIdentity=true;
 await clickAudit(tiles[0].querySelector('[aria-label="继续编辑 00:01.125"]'));
 await wait(()=>opens.length===1,'correct annotation opened');
 check(opens[0].initialFrameId==='frame-early'&&JSON.stringify(opens[0].source)===JSON.stringify(source)&&opens[0].workspaceItemId==='mixed','Annotation opened a wrong owner/source/frame');
 check(requests.length===0,'Opening annotation generated a task');checks.annotationOpenPinned=true;
 await clickAudit(auditButton('预览 辅助参考',list));
 await wait(()=>document.querySelector('.chat-material-preview'),'ordinary preview');
 check(document.querySelector('.chat-material-preview h2')?.textContent==='辅助参考'&&opens.length===1,'Ordinary preview opened annotation editor');
 await clickAudit(auditButton('关闭预览'));await escapeAudit();checks.ordinaryPreviewPreserved=true;

 await clickAudit(auditButton('生成',host));await wait(()=>requests.length===1,'exact combined submission');
 const request=requests[0];
 check(request.prompt===prompt&&JSON.stringify(request.annotationPrompt)===JSON.stringify(initial.annotationPrompt)&&JSON.stringify(request.annotationDocument)===JSON.stringify(documentRef),'Mixed presentation changed prompt, precise times or document');
 check(request.conversationId==='mixed'&&JSON.stringify(request.primarySource)===JSON.stringify(source),'Mixed presentation changed Chat ownership');
 check(request.content.filter(x=>x.type==='image_url').length===1&&request.content.find(x=>x.type==='image_url').image_url.url===ordinary.assetUrl&&!JSON.stringify(request).includes('annotation:early'),'Annotations entered ordinary reference content');
 check(saved().referenceAssetIds.join(',')==='early'&&!JSON.stringify(request).includes('旧说明不得再提交'),'Annotations changed referenceAssetIds or old description entered request');
 checks.exactSubmissionAndReferenceBoundary=true;

 list=await openStack();await clickAudit(list.querySelector('[aria-label="00:01.125 标注图片操作"]'));
 await clickAudit(auditButton('移除标注图片'));await wait(()=>!field().querySelector('[data-entry-id="early"]'),'annotation removal');
 check(serializePromptMentionEditor(field())===prompt.replace(marker('early'),'')&&saved().referenceAssetIds.join(',')==='early','Annotation removal changed free text or ordinary reference');
 assertSlot(2);field().focus();await auditBridge().input({type:'keyDown',keyCode:'Z',modifiers:['control']});await auditBridge().input({type:'keyUp',keyCode:'Z',modifiers:['control']});
 await wait(()=>field().querySelector('[data-entry-id="early"]'),'annotation undo');assertSlot(3);checks.annotationRemovalUndoBoundary=true;
 list=await openStack();await clickAudit(auditButton('移除 辅助参考',list));
 await wait(()=>tray()?.dataset.materialCount==='2','ordinary removal');assertSlot(2);
 await wait(()=>saved().referenceAssetIds.length===0,'ordinary removal persistence');
 check(serializePromptMentionEditor(field())===prompt&&JSON.stringify(saved().annotationPrompt)===JSON.stringify(initial.annotationPrompt),'Ordinary removal changed annotation bindings');
 checks.ordinaryRemovalBoundary=true;
 await escapeAudit();

 await mount('one-annotation-and-reference',{...initial,prompt:'前文'+marker('early')+'末尾'},[materials[1]]);assertSlot(2);
 list=await openStack();await clickAudit(auditButton('移除 辅助参考',list));await wait(()=>tray()?.dataset.materialCount==='1','last ordinary reference removed');
 assertSlot(1);await paint();
 check(tray().contains(document.activeElement)&&document.activeElement.getAttribute('aria-label')==='继续编辑 00:01.125','Removing last ordinary reference lost focus instead of returning to the remaining annotation');
 check(tray().querySelector('[aria-label="继续编辑 00:01.125"]')?.getBoundingClientRect().width===72,'Single annotation tile geometry changed');
 checks.mixedRemovalFocus=true;

 await mount('annotations-only',{...initial,referenceAssetIds:[]});assertSlot(2);checks.annotationsOnly=true;
 await mount('ordinary-only',{...initial,prompt:'普通编辑要求',annotationPrompt:{schemaVersion:1,bindings:[]}},[]);assertSlot(1);
 check(tray().querySelector('[aria-label="预览 辅助参考"]')&&!host.querySelector('.video-annotation-stack__actions'),'Ordinary single tile changed');checks.ordinaryOnly=true;
 await mount('empty',{...initial,prompt:'普通编辑要求',annotationPrompt:{schemaVersion:1,bindings:[]},referenceAssetIds:[]},[]);assertSlot(0);checks.emptyUnchanged=true;
 await mount('missing',{...initial,referenceAssetIds:['missing-reference']});assertSlot(3);
 list=await openStack();check(auditButton('预览 参考素材',list).disabled&&list.textContent.includes('素材缺失，请重新添加'),'Missing ordinary reference state lost');
 await clickAudit(auditButton('移除 参考素材',list));await wait(()=>tray()?.dataset.materialCount==='2','missing reference removal');assertSlot(2);checks.missingRemovalPreserved=true;await escapeAudit();
 await mount('failed-preview');list=await openStack();
 const ordinaryPreview=auditButton('预览 辅助参考',list);
 flushSync(()=>ordinaryPreview.querySelector('img').dispatchEvent(new Event('error')));await paint();
 check(auditButton('预览 辅助参考',list).disabled&&list.textContent.includes('预览不可用，请重新添加')&&!list.querySelector('[aria-label="继续编辑 00:01.125"]').disabled,'Ordinary failure leaked into annotation tiles');
 await clickAudit(auditButton('移除 辅助参考',list));await wait(()=>tray()?.dataset.materialCount==='2','failed reference removal');checks.previewFailurePreserved=true;await escapeAudit();
 await mount('extend',{...initial,prompt:'延长要求',annotationPrompt:{schemaVersion:1,bindings:[]},duration:4},[],'extend');assertSlot(1,'extend');checks.extendSingleTrayPreserved=true;
 root.unmount();host.remove();return{checks,layouts,requests,writes,opens,supplier:'Unrun'};
});
`

it('merges Chat annotations and auxiliary references into one slot without mixing their state or actions', async () => {
  const audit = await runElectronRendererAudit<MixedMaterialsAudit>({
    label: 'chat-video-mixed-materials',
    module,
    width: 1000,
    height: 750,
    timeoutMs: 90_000,
    graphics: 'warp',
  })
  expect(audit.result.checks).toEqual({
    oneMixedSlot: true,
    promptOrderAndSeconds: true,
    annotationFirstNamespacedIdentity: true,
    annotationOpenPinned: true,
    ordinaryPreviewPreserved: true,
    exactSubmissionAndReferenceBoundary: true,
    annotationRemovalUndoBoundary: true,
    ordinaryRemovalBoundary: true,
    mixedRemovalFocus: true,
    annotationsOnly: true,
    ordinaryOnly: true,
    emptyUnchanged: true,
    missingRemovalPreserved: true,
    previewFailurePreserved: true,
    extendSingleTrayPreserved: true,
  })
  expect(audit.result.layouts).toHaveLength(4)
}, 110_000)
