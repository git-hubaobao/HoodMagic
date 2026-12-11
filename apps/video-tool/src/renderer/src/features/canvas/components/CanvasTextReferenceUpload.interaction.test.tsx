import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

it('keeps reference upload transparent and aligned while saving original file references before generation is enabled', async () => {
  const { result } = await runElectronRendererAudit<{
    files: string[]; errors: string[]; saveBeforeFlush: boolean; busyPreserved: boolean; themes: string[]
  }>({
    label: 'ui-simplification-2026-10-23-text-upload', width: 1000, height: 680, graphics: 'warp', timeoutMs: 60_000,
    module: `
import '/src/renderer/src/styles/renderer.css';
import {createElement as h,useCallback,useState} from 'react';import {createRoot} from 'react-dom/client';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {GenerationComposerContent,TextGenerationComposerControlsContent} from '/src/renderer/src/components/generation/GenerationComposerContent.tsx';
import {CanvasTextReferenceUpload} from '/src/renderer/src/features/canvas/components/CanvasTextReferenceUpload.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit} from '/src/test-support/rendererAuditClient.ts';
let snapshot, releaseImport, releaseSave, setTarget, imported=[], errors=[], events=[], busyValues=[];
const initial={id:'text-A',type:'text_generation',position:{x:0,y:0},data:{label:'Text',prompt:'Latest prompt',generationPrompt:'Latest prompt',documentText:'Keep body',modelConfigId:'m',providerId:'p',model:'exact',temperature:0.5,maxTokens:200}};
window.videoTool={importTextGenerationInput:async input=>{
 imported.push({kind:input.kind,name:input.name,bytes:[...input.bytes],mimeType:input.mimeType});
 if(input.name==='original.png')await new Promise(resolve=>releaseImport=resolve);
 if(input.name==='failure.md')throw Error('Controlled import failure');
 const hash=String(imported.length%10).repeat(64),base={kind:input.kind,inputId:hash,contentHash:hash,contentIdentity:'sha256:'+hash,name:input.name,sizeBytes:input.bytes.length};
 if(input.kind==='image')return {...base,mimeType:input.mimeType,width:1,height:1};
 if(input.kind==='markdown')return {...base,characterCount:input.bytes.length};
 if(input.kind==='document')return {...base,format:input.name.split('.').at(-1),mimeType:input.mimeType,characterCount:input.bytes.length,processing:input.name.endsWith('.pdf')?'pdf-pages':'text-extraction',...(input.name.endsWith('.pdf')?{pageCount:1}:{})};
 if(input.kind==='video')return {...base,mimeType:input.mimeType,durationSeconds:2,processing:{mode:'frame-analysis',startSeconds:0,endSeconds:2,maxFrames:2}};
 return {...base,mimeType:input.mimeType,durationSeconds:2,processing:{mode:'transcription-required'}};
}};
function App(){
 const [node,setNode]=useState(initial),[busy,setBusy]=useState(false),[message,setMessage]=useState('');snapshot=node;setTarget=setNode;
 const onBusy=useCallback(value=>{busyValues.push(value);setBusy(value)},[]);
 const workflow={...createPrimaryWorkflow('reference-upload-ui'),nodes:[node]};
 const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),textModelOptions:[],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined,
  onUpdateText:async(id,patch)=>{events.push('save-start');await new Promise(resolve=>releaseSave=resolve);setNode(current=>({...current,data:{...current.data,...patch}}));events.push('save-complete')}};
 return h('main',{className:'canvas-workbench',style:{padding:40,display:'block'}},h(WorkflowNodeActionsProvider,{value:actions},h('section',{className:'canvas-node-composer',style:{position:'relative',width:620}},
 h(GenerationComposerContent,{hasReferences:true,references:h('span',null,(node.data.attachments??[]).map(item=>item.name).join(', ')),prompt:h('textarea',{value:node.data.generationPrompt,readOnly:true}),
  identity:h(TextGenerationComposerControlsContent,{language:'en',disabled:false,model:{value:'m',options:[{value:'m',label:'Text model'}],label:'Model',onChange:()=>{}},parameters:h('span',null,'Text parameters')}),
  toolbarExtras:h('span',{style:{display:'contents'}},h('button',{id:'template',className:'template-text-trigger template-text-trigger--canvas','data-focus-surface':'content'},'Prompt'),h(CanvasTextReferenceUpload,{node,disabled:false,onBusy,onError:message=>{errors.push(message);setMessage(message)},flushWorkflow:async()=>{events.push('flush')}})),
  submit:h('button',{id:'generate',disabled:busy},'Generate')})),h('output',{'data-notification':true},message)));
}
createRoot(document.body.appendChild(document.createElement('div'))).render(h(App));
const upload=()=>document.querySelector('button.canvas-text-reference-upload');
const choose=files=>{const input=document.querySelector('input[type=file]'),transfer=new DataTransfer();for(const file of files)transfer.items.add(file);input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));};
const parserControls=()=>document.querySelectorAll('.canvas-text-video-sampling,.canvas-text-audio-processing,[aria-label="Video processing"],[aria-label="Audio processing"]').length;
const isTransparent=color=>color==='transparent'||color.startsWith('rgba(')&&Number(color.slice(5,-1).split(',')[3])===0;
runRendererAudit(async()=>{
 await wait(()=>upload(),'reference upload');
 const themes=[];
 for(const theme of ['dark','light']){
  document.documentElement.dataset.theme=theme;await paint();const button=upload();button.blur();await wait(()=>isTransparent(getComputedStyle(button).backgroundColor),'Upload default transparent surface');const style=getComputedStyle(button),r=button.getBoundingClientRect(),template=document.getElementById('template').getBoundingClientRect(),model=document.querySelector('[aria-label="Model"]').getBoundingClientRect();
  check(isTransparent(style.backgroundColor)&&style.boxShadow==='none','Upload default surface is not transparent in '+theme+': '+style.backgroundColor);
  check(r.width===32&&r.height===32,'Upload hit area changed');
  check(Math.abs(r.y+r.height/2-template.y-template.height/2)<=1&&Math.abs(r.y+r.height/2-model.y-model.height/2)<=1,'Upload is not aligned with peer controls');
  button.focus();await wait(()=>!isTransparent(getComputedStyle(button).backgroundColor),'Upload keyboard focus feedback');check(document.activeElement===button,'Upload keyboard focus was lost');button.blur();
  await auditBridge().capture('reference-upload-'+theme);themes.push(theme);
 }
 const fileInput=document.querySelector('input[type=file]');
 for(const extension of ['.md','.doc','.docx','.pdf','.xlsx','.csv','.tsv'])check(fileInput.accept.includes(extension),'Original upload format removed: '+extension);
 choose([new File([new Uint8Array([137,80,78,71])],'original.png',{type:'image/png'}),new File(['# md'],'brief.md',{type:'text/markdown'}),new File(['word'],'brief.docx',{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}),new File(['pdf'],'brief.pdf',{type:'application/pdf'}),new File(['sheet'],'brief.xlsx',{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),new File([new Uint8Array([1,2])],'clip.mp4',{type:'video/mp4'}),new File([new Uint8Array([3,4])],'voice.wav',{type:'audio/wav'})]);
 await wait(()=>releaseImport&&document.getElementById('generate').disabled,'import disables generation');check(upload().disabled,'Upload remained enabled while importing');
 releaseImport();await wait(()=>releaseSave,'draft save started');check(document.getElementById('generate').disabled&&!events.includes('flush'),'Generation enabled before draft save');releaseSave();
 await wait(()=>snapshot.data.attachments?.length===7&&!document.getElementById('generate').disabled,'saved upload references');
 check(events.join(',')==='save-start,save-complete,flush','Save did not finish before flush');
 check(imported[0].bytes.join(',')==='137,80,78,71'&&imported[5].bytes.join(',')==='1,2'&&imported[6].bytes.join(',')==='3,4','Original media bytes lost');
 check(snapshot.data.documentText==='Keep body'&&snapshot.data.generationPrompt==='Latest prompt','Reference upload changed body or prompt');
 check(parserControls()===0,'Uploaded video/audio introduced settings');
 const retained=JSON.stringify(snapshot);choose([new File(['failure'],'failure.md',{type:'text/markdown'})]);
 await wait(()=>errors.length===1&&!upload().disabled,'host notified and upload recovered');
 check(errors[0]==='Controlled import failure'&&document.querySelector('[data-notification]').textContent===errors[0],'Import error missed host notification');
 check(!document.querySelector('.canvas-text-attachments__error')&&JSON.stringify(snapshot)===retained,'Failure added inline error or damaged references');
 await auditBridge().capture('references-saved-without-media-settings');
 return {files:snapshot.data.attachments.map(item=>item.name),errors,saveBeforeFlush:events.join(',')==='save-start,save-complete,flush',busyPreserved:busyValues.includes(true)&&busyValues.at(-1)===false,themes};
});`,
  })
  expect(result.files).toEqual(['original.png', 'brief.md', 'brief.docx', 'brief.pdf', 'brief.xlsx', 'clip.mp4', 'voice.wav'])
  expect(result.errors).toEqual(['Controlled import failure'])
  expect(result.saveBeforeFlush).toBe(true)
  expect(result.busyPreserved).toBe(true)
  expect(result.themes).toEqual(['dark', 'light'])
}, 90_000)
