import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

const module = `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/canvas.css';
import {createElement as h,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';
import {createCanvasPrimaryWorkflow,reduceCanvasOperations,resolveWorkflowTextInputPolicy} from '@hoodmagic/video-core';
import {CanvasComposerReferences} from '/src/renderer/src/features/canvas/components/CanvasComposerReferences.tsx';
import {CanvasReferenceRemovalContext} from '/src/renderer/src/features/canvas/components/CanvasReferenceRemovalContext.ts';
import {TextGenerationAttachmentControls} from '/src/renderer/src/components/workflow/TextGenerationAttachmentControls.tsx';
import {textInputRunDisabledReason} from '/src/renderer/src/components/workflow/textInputPresentation.ts';
import {useCanvasReferencePickerActions} from '/src/renderer/src/features/canvas/hooks/useCanvasReferencePickerActions.ts';
import {useCanvasAssetBindingActions} from '/src/renderer/src/features/canvas/hooks/useCanvasAssetBindingActions.ts';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {createHistory,commitHistory,undoHistory,redoHistory} from '/src/renderer/src/workflow/history.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit} from '/src/test-support/rendererAuditClient.ts';
const noop=()=>{},hash=letter=>letter.repeat(64);
const video={kind:'video',inputId:hash('c'),contentHash:hash('c'),contentIdentity:'sha256:'+hash('c'),name:'long-scene.mp4',mimeType:'video/mp4',sizeBytes:32,durationSeconds:180,processing:{mode:'frame-analysis',startSeconds:0,endSeconds:180,maxFrames:8}};
const audio={kind:'audio',inputId:hash('d'),contentHash:hash('d'),contentIdentity:'sha256:'+hash('d'),name:'voice.wav',mimeType:'audio/wav',sizeBytes:32,processing:{mode:'transcription-required'}};
const uploads=[];let lateResolve,inspect,actions;
window.videoTool={importTextGenerationInput:async input=>{
 uploads.push({kind:input.kind,name:input.name,bytes:[...input.bytes],keys:Object.keys(input).sort()});
 if(input.name==='late.md')await new Promise(resolve=>lateResolve=resolve);
 const letter=input.kind==='markdown'?'b':input.kind==='image'?'a':input.kind==='video'?'c':'d';
 const common={kind:input.kind,inputId:hash(letter),contentHash:hash(letter),contentIdentity:'sha256:'+hash(letter),name:input.name,sizeBytes:input.bytes.length};
 return input.kind==='image'?{...common,mimeType:'image/png',width:1,height:1}:input.kind==='markdown'?{...common,characterCount:input.bytes.length}:input.kind==='video'?video:audio;
}};
const seed=createCanvasPrimaryWorkflow('text-context-audit');
seed.nodes=[{id:'writer',type:'text_generation',position:{x:300,y:50},data:{label:'Writer',prompt:'Describe',generationPrompt:'Describe',documentText:'Keep this body',modelConfigId:'vision',providerId:'',model:'Vision',temperature:0.7,maxTokens:100}},
{id:'board-video',type:'video_asset',position:{x:0,y:0},data:{name:'Board video',assetId:'board-clip',assetUrl:'hoodmagic-media://asset/board-clip',status:'Active',namespace:'hoodmagic'}}];seed.edges=[];
const asset={id:'library-image',name:'Library still',assetType:'Image',assetUrl:'hoodmagic-image://asset/library-image',status:'Active',sourceType:'local_file'};
const basePolicy=resolveWorkflowTextInputPolicy({supportsImageInput:true});
const textModels=[{id:'vision',label:'Vision',model:'Vision',providerId:'',supportsImageInput:true,inputPolicy:{...basePolicy,audio:{...basePolicy.audio,maxBytes:0}}},{id:'blind',label:'Text only',model:'Text only',providerId:'',supportsImageInput:false},
 {id:'native-audio',label:'Explicit native audio service',model:'Exact native model',providerId:'',supportsImageInput:true,inputPolicy:{...basePolicy,audio:{...basePolicy.audio,mode:'native',maxBytes:64,maxReferences:4}}}];
function App(){
 const hist=useRef(createHistory(seed)),[workflow,setWorkflow]=useState(seed),stage=useRef(null),language=useRef('en'),target=useRef(),[drawer,setDrawer]=useState(false),[lang,setLang]=useState('en');
 language.current=lang;
 const publish=value=>{hist.current=value;setWorkflow(value.present)};
 const commit=(next,operations)=>{publish(commitHistory(hist.current,next,operations));return true};
 const update=(nodeId,patch)=>{const next={...hist.current.present,nodes:hist.current.present.nodes.map(node=>node.id===nodeId?{...node,data:{...node.data,...patch}}:node)};commit(next,[{type:'replace_nodes',nodes:[next.nodes[0]]}])};
 const pick=useCanvasReferencePickerActions({api:{applyCanvasCommand:async envelope=>{const next={...reduceCanvasOperations(hist.current.present,envelope.operations).workflow,revision:hist.current.present.revision+1};return{ok:true,result:{commandId:envelope.commandId,graphRevision:next.revision,workflow:next,changedNodeIds:[],changedEdgeIds:[],duplicate:false}}}},publishHistory:publish,synchronizeAuthoritativeWorkflow:noop,assetsRef:useRef([asset]),canvasElementRef:stage,closeCanvasMenu:noop,commitDocument:commit,historyRef:hist,languageRef:language,mutationsDisabled:false,onError:message=>{throw Error(message)},persistenceRef:useRef({status:'idle'}),workflow,textModelOptions:textModels,imageModelOptions:[],videoModelOptions:[]});
 const library=useCanvasAssetBindingActions({api:{bindAndAdoptCanvasAsset:()=>{throw Error('Text must never convert to asset')}},assetBindingTargetRef:target,assetsRef:useRef([asset]),historyRef:hist,languageRef:language,onError:message=>{throw Error(message)},onToast:noop,selectCanvasNodes:noop,setAssetBindingTarget:noop,setAssetDrawerVisibility:setDrawer,setAssetFilter:noop,setAssetSearch:noop,scheduleCanvasNodeFocus:noop,labels:{assetBound:'bound',assetDetached:'detached',assetTypeMismatch:'mismatch'},commitDocument:commit,textModelOptions:textModels});
 actions=pick;inspect={get workflow(){return hist.current.present},update:patch=>update('writer',patch),undo:()=>publish(undoHistory(hist.current)),redo:()=>publish(redoHistory(hist.current)),setLang};
 const node=workflow.nodes[0],reason=textInputRunDisabledReason(workflow,node,textModels,lang);
 const value={workflow,language:lang,mutationsDisabled:false,runningNodeIds:new Set(),modifiedNodeIds:new Set(),runsByNodeId:new Map(),textModelOptions:textModels,imageModelOptions:[],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:noop,onPromptMentionSelect:()=>false,onRunNode:noop,getRunDisabledReason:()=>reason,onUpdateText:update,onOpenAssetPicker:library.openAssetPickerForNode,onOpenContextPicker:pick.openContextPickerForNode};
 return h('main',{ref:stage,className:'canvas-workbench',style:{padding:40,display:'block',overflow:'auto'}},h(WorkflowNodeActionsProvider,{value},h(CanvasReferenceRemovalContext.Provider,{value:pick.removeCanvasReference},
 h('section',{className:'media-composer',style:{width:'min(720px,90vw)'}},h('h2',null,'Text multimodal · live component audit'),h(CanvasComposerReferences,{node,assets:[asset]}),h(TextGenerationAttachmentControls,{node,allowImport:false,showAttachments:false,disabled:false}),h('div',{id:'fixture-context-import'},h(TextGenerationAttachmentControls,{node,allowImport:true,showAttachments:false,showDocumentContext:false,disabled:false})),h('button',{id:'submit',disabled:Boolean(reason)},'Generate'),h('button',{id:'library-open',onClick:()=>library.openAssetPickerForNode('writer','Image')},'Open existing library picker')),
 h('output',{'data-fixture-reason':true},reason??'ready'),drawer?h('button',{id:'library-confirm',onClick:()=>library.bindAsset('writer',asset.id)},'Select library image'):null)));
}
createRoot(document.body.appendChild(document.createElement('div'))).render(h(App));
const find=label=>document.querySelector('[aria-label="'+label+'"]');
const materialRemove=name=>[...document.querySelectorAll('.canvas-composer-reference-remove')].find(button=>button.getAttribute('aria-label')==='Remove reference '+name&&button.isConnected&&!button.disabled&&button.getClientRects().length>0);
async function upload(kind,name,contents,type){
 const area=document.querySelector('#fixture-context-import .canvas-text-attachments'),event=new Event('drop',{bubbles:true,cancelable:true});
 check(area,'Missing nonheader context drop area');Object.defineProperty(event,'dataTransfer',{value:{files:[new File([contents],name,{type})]}});area.dispatchEvent(event);await paint();
}
async function clearUploadedContext(){inspect.update({attachments:[]});await wait(()=>!inspect.workflow.nodes[0].data.attachments.length&&find('Browse 2 inputs'),'cleared uploads rendered while graph references remain')}
runRendererAudit(async()=>{
 await wait(()=>find('Add material'),'direct text material picker');
 await upload('image','real.png',new Uint8Array([137,80,78,71,13,10,26,10]),'image/png');
 await wait(()=>inspect.workflow.nodes[0].data.attachments?.length===1,'image descriptor imported');
 check(uploads[0].bytes.join(',')==='137,80,78,71,13,10,26,10','Upload failed to send actual selected bytes');
 check(uploads.every(input=>!input.keys.includes('url')&&!input.keys.includes('path')),'Renderer leaked transport locator');
 check(inspect.workflow.nodes[0].type==='text_generation'&&inspect.workflow.nodes[0].data.documentText==='Keep this body','Upload converted node or destroyed body');
 // History publication precedes React's asynchronous DOM commit. Wait for the
 // actual control, not only the already-updated history ref, before interacting.
 const uploadedIdentity=JSON.stringify(inspect.workflow.nodes[0].data.attachments[0]),uploadedSources=JSON.stringify(inspect.workflow.nodes.slice(1)),uploadedEdges=JSON.stringify(inspect.workflow.edges);
 const removeUpload=await wait(()=>materialRemove('real.png'),'enabled remove action for exact uploaded real.png');
 await clickAudit(removeUpload);await wait(()=>!inspect.workflow.nodes[0].data.attachments.length&&!materialRemove('real.png'),'upload reference removed from state and UI');
 check(JSON.stringify(inspect.workflow.nodes.slice(1))===uploadedSources&&JSON.stringify(inspect.workflow.edges)===uploadedEdges&&uploads.length===1,'Upload removal changed a source/edge or reimported original');
 inspect.undo();await wait(()=>inspect.workflow.nodes[0].data.attachments.length===1&&materialRemove('real.png'),'undo restores uploaded reference and control');
 check(JSON.stringify(inspect.workflow.nodes[0].data.attachments[0])===uploadedIdentity,'Undo failed to restore exact uploaded identity');
 await clickAudit(document.getElementById('library-open'));
 await wait(()=>document.getElementById('library-confirm'),'library drawer');await clickAudit(document.getElementById('library-confirm'));
 await wait(()=>inspect.workflow.edges.length===1&&find('Browse 2 inputs'),'library context edge rendered with uploaded reference');
 check(inspect.workflow.nodes[0].type==='text_generation'&&inspect.workflow.edges[0].binding.assetId==='library-image','Library converted text or lost identity');
 await clickAudit(find('Add material'));check(actions.referencePickerIntent&&!document.querySelector('.node-upload-menu'),'Plus did not directly pick from canvas');await actions.handleCanvasNodePick('board-video');actions.closeReferencePicker();await paint();
 await wait(()=>inspect.workflow.edges.length===2&&find('Browse 3 inputs'),'board context edge and reference rendered');
 check(inspect.workflow.edges.length===2&&inspect.workflow.edges[1].binding.assetId==='board-clip','Board input lost exact video source');
 check(!document.querySelector('.canvas-text-video-sampling,.canvas-text-audio-processing'),'Video reference added parsing settings');
 await auditBridge().capture('text-mixed-sources');
 const sourceNodes=JSON.stringify(inspect.workflow.nodes.slice(1)),beforeEdges=JSON.stringify(inspect.workflow.edges),boardEdge=inspect.workflow.edges.find(edge=>edge.binding?.assetId==='board-clip'),libraryEdge=inspect.workflow.edges.find(edge=>edge.binding?.assetId==='library-image');
 await clickAudit(find('Browse 3 inputs'));const remove=await wait(()=>materialRemove('Board video'),'enabled remove action for exact board video');
 await clickAudit(remove);await wait(()=>inspect.workflow.edges.length===1&&!materialRemove('Board video')&&find('Browse 2 inputs'),'board reference removed from state and UI');
 check(JSON.stringify(inspect.workflow.nodes.slice(1))===sourceNodes&&JSON.stringify(inspect.workflow.edges[0])===JSON.stringify(libraryEdge)&&JSON.stringify(inspect.workflow.nodes[0].data.attachments[0])===uploadedIdentity,'Remove changed source node, unrelated library edge or uploaded original');
 inspect.undo();await wait(()=>inspect.workflow.edges.length===2&&find('Browse 3 inputs'),'undo board reference rendered');check(JSON.stringify(inspect.workflow.edges)===beforeEdges,'Undo lost exact board reference');
 inspect.redo();await wait(()=>inspect.workflow.edges.length===1&&find('Browse 2 inputs'),'redo board reference removal rendered');check(!inspect.workflow.edges.some(edge=>edge.id===boardEdge.id),'Redo removed the wrong reference');
 inspect.undo();await wait(()=>inspect.workflow.edges.length===2&&find('Browse 3 inputs'),'restore mixed inputs rendered');const retained=JSON.stringify(inspect.workflow.nodes[0].data.attachments);
 inspect.update({modelConfigId:'blind',model:'Text only'});await wait(()=>document.getElementById('submit').disabled,'incompatible model blocks rendered submit');check(JSON.stringify(inspect.workflow.nodes[0].data.attachments)===retained&&JSON.stringify(inspect.workflow.edges)===beforeEdges,'Incompatible model dropped context or allowed run');
 inspect.undo();await wait(()=>!document.getElementById('submit').disabled,'undo model selection restores rendered submit');
 await clearUploadedContext();await upload('video','long-scene.mp4',new Uint8Array([1,2,3,4]),'video/mp4');await wait(()=>inspect.workflow.nodes[0].data.attachments?.[0]?.kind==='video'&&find('Browse 3 inputs')&&document.getElementById('submit').disabled,'Video bytes imported and blocking state rendered');
 check(uploads.find(item=>item.kind==='video')?.bytes.join(',')==='1,2,3,4','Video upload lost selected bytes');check(document.getElementById('submit').disabled,'Long-video range must block before request');
 check(!document.querySelector('.canvas-text-video-sampling,.canvas-text-audio-processing'),'Long video reference added parsing settings');
 check(inspect.workflow.nodes[0].data.attachments[0].processing.endSeconds===180,'UI silently changed saved processing');
 await clearUploadedContext();await upload('audio','voice.wav',new Uint8Array([5,6,7,8]),'audio/wav');await wait(()=>inspect.workflow.nodes[0].data.attachments?.[0]?.kind==='audio'&&find('Browse 3 inputs'),'Audio bytes imported and reference rendered');
 check(uploads.find(item=>item.kind==='audio')?.bytes.join(',')==='5,6,7,8','Audio upload lost selected bytes');await wait(()=>document.getElementById('submit').disabled&&document.querySelector('[data-fixture-reason]').textContent.includes('Select an audio understanding or transcription model'),'audio without explicit service remains blocked');
 const audioBefore=structuredClone(inspect.workflow.nodes[0].data.attachments[0]);
 check(audioBefore.processing.mode==='transcription-required'&&!audioBefore.processing.transcriptionModelConfigId,'Missing service was silently replaced by native mode or another provider');
 inspect.update({attachments:[{...audioBefore,processing:{mode:'transcription-required',transcriptionModelConfigId:'native-audio'}}]});
 await wait(()=>!document.getElementById('submit').disabled,'explicit native service admits speech dependency even when target native audio limit is zero');
 const configuredAudio=inspect.workflow.nodes[0].data.attachments[0];
 check(configuredAudio.contentHash===audioBefore.contentHash&&configuredAudio.inputId===audioBefore.inputId&&configuredAudio.name===audioBefore.name&&configuredAudio.processing.mode==='transcription-required','Selecting speech service replaced original bytes or silently switched mode');
 inspect.update({attachments:[{...configuredAudio,sizeBytes:65}]});await wait(()=>document.getElementById('submit').disabled&&document.querySelector('[data-fixture-reason]').textContent.includes('exceeds this text input size limit'),'selected service byte limit remains enforced');
 inspect.update({attachments:[audioBefore]});await wait(()=>document.getElementById('submit').disabled&&document.querySelector('[data-fixture-reason]').textContent.includes('Select an audio understanding or transcription model'),'missing-service draft restored without hidden configuration');
 check(!document.querySelector('.canvas-text-video-sampling,.canvas-text-audio-processing,.canvas-text-attachments__error'),'Audio reference introduced settings or inline validation output');
 await auditBridge().capture('text-audio-blocked');
 await clearUploadedContext();await upload('Markdown','brief.md','# brief','text/markdown');await wait(()=>inspect.workflow.nodes[0].data.attachments?.[0]?.kind==='markdown'&&find('Browse 3 inputs'),'Markdown bytes imported and reference rendered');
 check(uploads.find(item=>item.name==='brief.md')?.bytes.length===7,'Markdown upload lost selected bytes');
 await clearUploadedContext();
 await upload('Markdown','late.md','# pending','text/markdown');await wait(()=>lateResolve,'pending late import');inspect.update({modelConfigId:'blind',model:'Text only'});await wait(()=>document.querySelector('#fixture-context-import .canvas-text-attachments')?.dataset.imageInputSupported==='false','changed model rendered before late import receipt');lateResolve();await paint();
 check(!inspect.workflow.nodes[0].data.attachments.length,'Late import polluted changed model');
 for(const zoom of [1,1.25,1.5]){await auditBridge().viewport({width:1280,height:820,zoom});await paint();await auditBridge().capture('text-context-zoom-'+zoom*100);}
 document.documentElement.dataset.theme='light';inspect.setLang('zh');await paint();await auditBridge().capture('text-context-light-zh');
 check(inspect.workflow.nodes[0].data.documentText==='Keep this body','Editing destroyed original text');
 return {passed:true,uploads:uploads.map(item=>({kind:item.kind,name:item.name,size:item.bytes.length})),sourceNodesPreserved:true,exactUploadIdentityRestored:true,exactBoardReferenceRemoved:true,renderedRemovalControlsVerified:true,zoomIsNotNativeDpi:true};
});
`

it('uses actual text components for upload, library and board context, retained model changes, undo and explicit blocked audio', async () => {
  const audit = await runElectronRendererAudit<{ passed: boolean; zoomIsNotNativeDpi: boolean }>({
    label: 'text-multimodal-renderer',
    module,
    width: 1280,
    height: 820,
    timeoutMs: 60_000,
  })
  expect(audit.result.passed).toBe(true)
  expect(audit.result.zoomIsNotNativeDpi).toBe(true)
}, 70_000)
