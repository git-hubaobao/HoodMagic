import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rename } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

const projectRoot = fileURLToPath(new URL('../../../../../../../', import.meta.url))
const outputRoot = join(projectRoot, 'output')
const evidenceRoot = join(outputRoot, 'node-upload-refinement-2026-10-19')

async function collectEvidence(ownedLabel: string) {
  const sourceRoot = join(outputRoot, 'renderer-audits')
  await mkdir(evidenceRoot, { recursive: true })
  for (const name of await readdir(sourceRoot)) {
    if (!name.startsWith(`${ownedLabel}-`)) continue
    const source = resolve(sourceRoot, name)
    const destination = resolve(evidenceRoot, name)
    if (relative(sourceRoot, source).startsWith('..') || relative(evidenceRoot, destination).startsWith('..'))
      throw new Error('Upload evidence path escaped its owned output directory')
    await rename(source, destination)
    console.info(`[upload evidence] ${relative(projectRoot, destination)}`)
  }
}

// Keep this suite's evidence in the requested folder without changing the
// shared audit runner or moving another suite's output.
async function audit(label: string, operation: string) {
  const ownedLabel = `upload-${label}-${randomUUID().slice(0, 8)}`
  try {
    return await runElectronRendererAudit({
      label: ownedLabel,
      module: fixture + operation,
      width: 1264,
      height: 781,
      graphics: 'warp',
      timeoutMs: 80000,
    })
  } finally {
    await collectEvidence(ownedLabel)
  }
}

const fixture = `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/components/generation/video-composer.css';
import {createElement as h,useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createPrimaryWorkflow,getVideoModelInputRules} from '@hoodmagic/video-core';
import {getCopy} from '/src/renderer/src/i18n/index.ts';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {AudioWorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx';
import {NodeUploadControl} from '/src/renderer/src/components/workflow/WorkflowNodeMediaControls.tsx';
import {TextGenerationAttachmentControls} from '/src/renderer/src/components/workflow/TextGenerationAttachmentControls.tsx';
import {useTextDocumentImport} from '/src/renderer/src/components/workflow/useTextDocumentImport.ts';
import {PopoverBoundaryProvider} from '/src/renderer/src/components/PopoverBoundaryContext.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit,clickAudit,setAuditValue,escapeAudit,auditButton} from '/src/test-support/rendererAuditClient.ts';
const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
const base=createPrimaryWorkflow('upload-compact-fixture');
const image={id:'image',type:'image_generation',position:{x:0,y:0},data:{label:'Image',prompt:'Test',functionMode:'image_generation',modelConfigId:'image-model',providerProfileId:'provider',size:'1024x1024'}};
const video={...base.nodes.find(n=>n.type==='video_generation'),id:'video',data:{...base.nodes.find(n=>n.type==='video_generation').data,generationMode:'reference',modelConfigId:'video-model'}};
const audio={id:'audio',type:'audio_generation',position:{x:0,y:0},data:{label:'Audio'}};
const asset={id:'asset',type:'audio_asset',position:{x:0,y:0},data:{label:'Audio asset'}};
const text={id:'text',type:'text_generation',position:{x:0,y:0},data:{label:'Text',prompt:'Test',providerId:'provider',model:'text-model',temperature:0.5,maxTokens:512,attachments:[]}};
const records={files:[],pickers:[],updates:[],imports:[],documents:[],director:[],adoptions:[],previews:[],background:0,documentCalls:0};
let current,language='en',stageInset=80,anchorCorner='bottom-right',zoomFactor=1;
let pendingDocument,pendingText,textFailure=false,pendingDirector;
const libraryText={entry:{id:'text-entry',title:'完整文本素材',revision:3,contentKind:'text',availability:'available',mimeType:'text/plain'},placement:{id:'text-placement',scope:{kind:'local'},deletedAt:undefined}};
const sourceText='完整素材正文\\n第二行与中文输入保留';
window.videoTool={
  listWorkbenchLibrary:async()=>({items:[libraryText],total:1}),
  previewWorkbenchLibrary:async(entryId,placementId)=>{records.previews.push({entryId,placementId});return {entry:libraryText.entry,kind:'text',text:sourceText}},
  listDirectorExports:async()=>[{id:'director-render:image',title:'关键帧原件',kind:'image',state:'completed',sceneRevision:2,width:1280,height:720},{id:'director-render:video',title:'运镜视频原件',kind:'video',state:'completed',sceneRevision:2,width:1280,height:720,durationSeconds:1},{id:'director-render:failed',title:'不可用原件',kind:'image',state:'failed'}],
  prepareDirectorCanvasAsset:(id)=>{records.director.push(id);return new Promise(resolve=>{pendingDirector=()=>resolve({assetId:'asset-'+id})})},
  bindAndAdoptCanvasAsset:async(command)=>{records.adoptions.push(command);return {ok:true,...command,workflowRevision:base.revision+1}},
  getWorkflowForCanvasItem:async()=>base,
  importVideoDocument:()=>{records.documentCalls++;return new Promise(resolve=>{pendingDocument=resolve})},
  importTextGenerationInput:(request)=>{records.imports.push({kind:request.kind,name:request.name,text:new TextDecoder().decode(request.bytes)});if(textFailure){textFailure=false;return Promise.reject(new Error('Fixture import failed'))}return new Promise(resolve=>{pendingText=resolve})}
};
const model={id:'video-model',label:'Fixture video model',model:'wan3.0-video',inputRules:getVideoModelInputRules('wan3.0-video'),supportsFirstFrame:true,supportsFirstLastFrame:true,supportsOmniReference:true,supportedResolutions:['720p'],supportedRatios:['16:9'],durationMin:2,durationMax:30,allowSmartDuration:true,supportsAudio:true,supportsWebSearch:false};
function DocumentImportTarget({workflow,node,disabled}){
 const importer=useTextDocumentImport({workflowId:workflow.id,nodeId:node.id,context:JSON.stringify([workflow.projectId,workflow.id,node.id,disabled]),disabled,base:{documentText:'Original document',selection:{revision:2},importedSelection:null},onImport:(document,base,original)=>records.documents.push({id:node.id,document,base,original})});
 return h('div',null,h('input',{type:'file',accept:'.md,text/markdown',hidden:true,ref:importer.inputRef,onChange:importer.onChange}),importer.error?h('p',{role:'alert'},importer.error):null);
}
function Fixture({node,overrides={},textControls=false,uploadOnly=false,triggerVariant}){
  const stage=useRef(null);
  const workflow={...base,projectId:overrides.projectId??'project',nodes:[node]};
  const actions={language,workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),videoModelOptions:[model],
    textModelOptions:[{id:'text-model',label:'Text model',providerId:'provider',model:'text-model',supportsImageInput:true}],
    getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined,
    onUploadContextFiles:(id,files,library,target)=>records.files.push({id,library,target,names:files.map(f=>f.name)}),
    onUploadAssetFiles:(id,type,files,library)=>records.files.push({id,type,library,names:files.map(f=>f.name)}),
    onOpenContextPicker:(id,handle,type,anchor,target)=>records.pickers.push({id,handle,type,target,anchorConnected:anchor.isConnected}),
    onOpenAssetPicker:(id,type)=>records.pickers.push({id,type}),
    onUpdateVideo:(id,patch)=>records.updates.push({id,patch}),
    onUpdateText:(id,patch)=>records.updates.push({id,patch}),...overrides};
  const position=anchorCorner==='top-left'?{left:0,top:0}:{right:0,bottom:0};
  return h('main',{className:'canvas-workbench'},
    h('button',{id:'outside',style:{position:'fixed',left:8,top:8},onClick:()=>records.background++},'Outside'),
    h('section',{ref:stage,id:'stage',className:'canvas-stage',style:{position:'fixed',inset:stageInset,background:'var(--surface-1)'}},
      h(PopoverBoundaryProvider,{boundaryRef:stage},
        h(WorkflowNodeActionsProvider,{value:actions},
          h('div',{id:'anchor-host',className:uploadOnly||!textControls?'canvas-node-top-tools':'canvas-node-composer',style:{position:'absolute',...position}},
            textControls?h('div',null,uploadOnly?h(DocumentImportTarget,{workflow,node,disabled:Boolean(overrides.mutationsDisabled)}):null,h(TextGenerationAttachmentControls,{node,disabled:Boolean(overrides.mutationsDisabled),uploadOnly})):
              h(NodeUploadControl,{nodeId:node.id,triggerVariant,mediaType:node.type==='image_generation'?'Image':node.type==='video_generation'?'Video':'Audio'}))))));
}
async function render(node,overrides={},options={}){
  current={node,overrides,options};
  flushSync(()=>root.render(h(AudioWorkflowNodeActionsProvider,{value:{views:overrides.audioViews??new Map(),enabled:true,modelOptions:[],onUpdate:()=>{},onCancel:()=>{},onRetry:()=>{}}},h(Fixture,{node,overrides,...options}))));await paint();
}
const trigger=()=>host.querySelector('.node-upload-trigger');
const panel=()=>document.querySelector('.node-upload-menu');
async function open(){await clickAudit(trigger());return await wait(()=>panel(),'upload dialog')}
async function key(keyCode,modifiers){await auditBridge().input({type:'keyDown',keyCode,modifiers});await auditBridge().input({type:'keyUp',keyCode,modifiers});await paint()}
async function nativeClick(element){
  const box=element.getBoundingClientRect(),x=(box.x+box.width/2)*zoomFactor,y=(box.y+box.height/2)*zoomFactor;
  await auditBridge().input({type:'mouseMove',x,y});await auditBridge().input({type:'mouseDown',x,y,button:'left'});await auditBridge().input({type:'mouseUp',x,y,button:'left'});await paint();
}
const commands=()=>[...panel().querySelectorAll('button')].filter(b=>b.getAttribute('aria-haspopup')!=='listbox'&&b.getClientRects().length);
const fileInput=()=>host.querySelector('input[type=file]');
function chooseFiles(input,name,type='image/png'){
  Object.defineProperty(input,'files',{configurable:true,value:[new File(['fixture'],name,{type})]});
  flushSync(()=>input.dispatchEvent(new Event('change',{bubbles:true})));
}
async function fileCommand(label='Local file'){
  const input=fileInput();input.click=()=>{};await clickAudit(auditButton(label,panel()));return input;
}
function bounded(element,label){
  const box=element.getBoundingClientRect(),stage=document.querySelector('#stage').getBoundingClientRect();
  check(box.width>0&&box.height>0&&box.left>=stage.left+11.5&&box.right<=stage.right-11.5&&box.top>=stage.top+11.5&&box.bottom<=stage.bottom-11.5,label+' crosses actual stage boundary: '+JSON.stringify({box:box.toJSON(),stage:stage.toJSON()}));
  return box.toJSON();
}
function measure(button){
  const css=getComputedStyle(button),icon=button.querySelector('svg'),box=button.getBoundingClientRect();
  return {label:button.textContent.trim(),height:box.height,width:box.width,boxSizing:css.boxSizing,padding:[css.paddingTop,css.paddingRight,css.paddingBottom,css.paddingLeft],gap:css.gap,radius:css.borderRadius,background:css.backgroundColor,color:css.color,border:css.borderWidth,outline:css.outlineWidth,icon:icon?[icon.getBoundingClientRect().width,icon.getBoundingClientRect().height]:[]};
}
function tokenColor(name){
  const swatch=document.createElement('span');swatch.style.color='var('+name+')';document.body.append(swatch);
  const color=getComputedStyle(swatch).color;swatch.remove();return color;
}
`

describe('compact upload menus in the real Electron renderer', () => {
  it('fills text bodies from the shared library and adopts exact Director kinds into the captured existing node', async () => {
    const { result } = await audit('body-source-adoption', `
runRendererAudit(async()=>{
 language='zh';
 await render(text,{textModelOptions:[]},{textControls:true,uploadOnly:true});
 await open();await clickAudit(auditButton('素材库',panel()));
 await wait(()=>document.querySelector('.asset-selection-drawer .asset-selection-content__item'),'text sources');
 check(document.querySelector('.asset-selection-content__text-thumbnail'),'Text thumbnail missing');
 await clickAudit(auditButton('完整文本素材',document.querySelector('.asset-selection-drawer')));
 await wait(()=>pendingText,'Main text original import');
 check(records.imports.at(-1).text===sourceText&&records.updates.length===0,'Library selection changed prompt references or truncated body');
 const hash='b'.repeat(64);pendingText({kind:'markdown',inputId:hash,contentHash:hash,contentIdentity:'sha256:'+hash,name:'完整文本素材.md',sizeBytes:99,characterCount:sourceText.length});
 await wait(()=>records.documents.length===1&&!document.querySelector('.asset-selection-drawer'),'body staged');
 check(records.documents[0].document===sourceText&&records.documents[0].base.documentText==='Original document'&&records.documents[0].base.selection.revision===2,'Text body import did not preserve original editor guard');
 check(records.updates.length===0&&records.pickers.length===0,'Body selection became prompt context');
 await auditBridge().capture('text-library-body-staged');
 for(const [node,label,source] of [[image,'导演台关键帧','关键帧原件'],[video,'导演台运镜','运镜视频原件']]){
  await render(node);await open();await clickAudit(auditButton(label,panel()));
  await wait(()=>document.querySelector('.asset-selection-drawer .asset-selection-content__item'),'director sources');
  const items=document.querySelectorAll('.asset-selection-drawer .asset-selection-content__item');check(items.length===1&&items[0].textContent.includes(source),'Director picker mixed image/video or failed sources');
  await auditBridge().capture(node.id+'-director-body-picker');
  await clickAudit(items[0]);await wait(()=>pendingDirector,'prepared Director');
  check(records.adoptions.length===(node===image?0:1),'Adoption submitted before original preparation');pendingDirector();pendingDirector=undefined;
  await wait(()=>!document.querySelector('.asset-selection-drawer'),'Director adopted');
  const adopted=records.adoptions.at(-1);check(adopted.nodeId===node.id&&adopted.workflowId===base.id&&adopted.expectedWorkflowRevision===base.revision&&adopted.assetId==='asset-director-render:'+node.id,'Director adoption lost captured target identity');
 }
 const before=records.adoptions.length;
 await render(image);await open();await clickAudit(auditButton('导演台关键帧',panel()));await wait(()=>document.querySelector('.asset-selection-content__item'),'stale picker');
 await clickAudit(document.querySelector('.asset-selection-content__item'));await wait(()=>pendingDirector,'stale source preparation');
 await render(image,{projectId:'other'});pendingDirector();await paint();check(records.adoptions.length===before&&!document.querySelector('.asset-selection-drawer'),'Late Director original crossed projects');
 await render(image);await open();await clickAudit(auditButton('导演台关键帧',panel()));await wait(()=>document.querySelector('.asset-selection-content__item'),'disabled guard picker');
 await clickAudit(document.querySelector('.asset-selection-content__item'));await wait(()=>pendingDirector,'disabled source preparation');
 await render(image,{mutationsDisabled:true});pendingDirector();await paint();check(records.adoptions.length===before&&!document.querySelector('.asset-selection-drawer'),'Late Director preparation ignored disabled mutations');
 return {textBody:true,promptReferencesUntouched:true,directorKinds:['image','video'],adoptedNodeIds:records.adoptions.map(item=>item.nodeId),staleTargetRejected:true};
});`)
    expect(result).toEqual({ textBody: true, promptReferencesUntouched: true, directorKinds: ['image', 'video'], adoptedNodeIds: ['image', 'video'], staleTargetRejected: true })
  }, 100000)
  it('revokes an already-open file intent when a durable generated result arrives for each media kind', async () => {
    const { result } = await audit('generated-result-guard', `
runRendererAudit(async()=>{
 const protectedKinds=[];
 for(const node of [image,video,audio]){
  await render(node);await open();await fileCommand();
  const prior=records.files.length;
  const view={runtimeV2Enabled:true,runs:[{id:'completed-run',status:'succeeded',purpose:'generation',artifactIds:['result']}],artifacts:[{id:'result',origin:'provider_generation',availability:'missing'}]};
  const overrides=node===image?{imageGenerationViews:new Map([[node.id,view]])}:node===video?{videoGenerationViews:new Map([[node.id,view]])}:{audioViews:new Map([[node.id,view]])};
  await render(node,overrides);
  await wait(()=>!trigger()&&!panel(),'upload hidden after '+node.type+' result');
  check(records.files.length===prior,'Result arrival uploaded or converted a node');
  await auditBridge().capture(node.type.replaceAll('_','-')+'-existing-result-no-upload');
  // Return through the same mounted component. A late OS file choice from the
  // previous generation must not become a fresh upload when controls reappear.
  await render(node);await wait(()=>trigger(),'empty-node fixture reset');
  chooseFiles(fileInput(),node.id+'.'+(node===image?'png':node===video?'mp4':'wav'),node===image?'image/png':node===video?'video/mp4':'audio/wav');
  check(records.files.length===prior,'Old file intent revived after result transition');
  await open();const input=await fileCommand();
  chooseFiles(input,node.id+'.'+(node===image?'png':node===video?'mp4':'wav'),node===image?'image/png':node===video?'video/mp4':'audio/wav');
  check(records.files.length===prior+1,'Explicit fresh upload stopped working for an empty node');
  protectedKinds.push(node.type);
 }
 await render({...text,data:{...text.data,documentText:'Retained body'}},{},{textControls:true,uploadOnly:true});
 check(fileInput()?.accept==='.md,text/markdown'&&trigger()&&!panel(),'Text Markdown document import was changed by media-result guard');
 return {protectedKinds,lateIntentInert:true,newIntentWorks:true,markdownUnchanged:true};
});
`)
    expect(result).toEqual({ protectedKinds: ['image_generation', 'video_generation', 'audio_generation'], lateIntentInert: true, newIntentWorks: true, markdownUnchanged: true })
  }, 100000)
  it('unifies every command including library/document/web actions using computed styles, not class names', async () => {
    const { result } = await audit(
      'command-styles',
      `
runRendererAudit(async()=>{
  const snapshots=[];
  for(const theme of ['dark','light']){
    document.documentElement.dataset.theme=theme;language=theme==='dark'?'zh':'en';
    for(const node of [image,video,audio,asset]){
      await render(node);await open();await paint();
      check(getComputedStyle(document.querySelector('#anchor-host')).backgroundColor==='rgba(0, 0, 0, 0)'&&getComputedStyle(document.querySelector('#anchor-host')).boxShadow==='none','Upload layout must not add a second surface');
      check(trigger().textContent.trim()===(node===asset?(language==='zh'?'替换':'Replace'):getCopy(language).canvas.upload),'Top upload / replace must remain labelled');
      const summary=panel().querySelector('summary');if(summary){summary.click();await paint()}
      await auditBridge().input({type:'mouseMove',x:5,y:window.innerHeight-5});document.querySelector('#outside').focus();await paint();
      await wait(()=>commands().every(button=>measure(button).background==='rgba(0, 0, 0, 0)'),'settled resting command surfaces');
      const rows=commands().map(measure);
      check(rows.length===((node===image||node===video)?5:4),'Source commands missing');
      for(const row of rows){
        check(row.height===32,'Command must be 32 CSS px: '+JSON.stringify(row));
        check(row.boxSizing==='border-box'&&row.padding[1]==='8px'&&row.padding[3]==='8px'&&row.gap==='8px'&&row.radius==='6px','Command geometry differs: '+JSON.stringify(row));
        check(row.background==='rgba(0, 0, 0, 0)'&&row.border==='0px'&&row.outline==='0px','Command has a persistent bar/border: '+JSON.stringify(row));
        check(row.icon[0]===16&&row.icon[1]===16,'Command icon must be 16 CSS px: '+JSON.stringify(row));
      }
      const sources=commands();
      const names=language==='zh'?['本地文件','云端素材','本地人像分类','素材库',...(node===image?['导演台关键帧']:node===video?['导演台运镜']:[])]:['Local file','Cloud assets','Local portraits','Library',...(node===image?['Director keyframes']:node===video?['Director camera videos']:[])];
      check(sources.map(b=>b.textContent.trim()).join('|')===names.join('|'),'Source names/order changed');
      const states=[];
      for(const button of sources){
        const rect=button.getBoundingClientRect();await auditBridge().input({type:'mouseMove',x:rect.x+20,y:rect.y+16});await paint();
        const expected=tokenColor('--surface-hover');
        await wait(()=>measure(button).background===expected,'settled hover for '+button.textContent+' expected '+expected);
        states.push({label:button.textContent.trim(),hover:measure(button).background});
      }
      await auditBridge().input({type:'mouseMove',x:5,y:window.innerHeight-5});
      for(const [index,button] of sources.entries()){
        button.focus();await key('Tab',['shift']);button.focus();await paint();
        await wait(()=>measure(button).background===tokenColor('--focus-bg'),'settled keyboard focus for '+button.textContent);
        states[index].focus=measure(button).background;
      }
      document.querySelector('#outside').focus();await wait(()=>commands().every(button=>measure(button).background==='rgba(0, 0, 0, 0)'),'resting commands after keyboard focus');
      snapshots.push({theme,node:node.type,viewport:[innerWidth,innerHeight],rows,states,box:bounded(panel(),'Upload dialog')});
      if(node===video)await auditBridge().capture(theme+'-video-commands');
      await escapeAudit();check(!panel(),'Escape did not close upload dialog');
    }
  }
  return {snapshots};
});
`,
    )
    expect(result).toHaveProperty('snapshots')
  }, 100000)

  it('converts only the current same-type node and keeps cancelled or stale file intents inert', async () => {
    const { result } = await audit('in-place-intent', `
runRendererAudit(async()=>{
 for(const node of [image,video,audio,{...video,data:{...video.data,generationMode:'first_last_frame'}}]){
  await render(node);await open();check(!panel().querySelector('[aria-haspopup=listbox]'),'Top upload must not ask role or media type');
  const type=node.type==='image_generation'?'Image':node.type==='video_generation'?'Video':'Audio';
  await clickAudit(auditButton('Library',panel()));check(records.pickers.at(-1).id===node.id&&records.pickers.at(-1).type===type&&!records.pickers.at(-1).target,'Top library must bind current node');
  await open();const input=await fileCommand();check(!input.multiple&&input.accept===type.toLowerCase()+'/*','Top upload accepts exactly one same-type file');
  chooseFiles(input,type==='Image'?'current.png':type==='Video'?'current.mp4':'current.mp3',type.toLowerCase()+'/*');await paint();check(records.files.at(-1).id===node.id&&records.files.at(-1).type===type&&!records.files.at(-1).target,'Upload unexpectedly called reference insertion');
 }
 for(const node of [{...image,data:{...image.data,functionMode:'image_editor'}},{...video,data:{...video.data,functionMode:'video_editor',generationMode:'edit'}},{...video,data:{...video.data,functionMode:'video_extender',generationMode:'extend'}}]){
  await render(node);check(!trigger()&&!panel(),'Derived nodes must not expose material conversion upload controls');
 }
 await render(image);await open();let input=await fileCommand();const before=records.files.length;
 input.dispatchEvent(new Event('cancel'));chooseFiles(input,'cancelled.png');await paint();check(records.files.length===before,'Cancel did not invalidate intent');
 await open();input=await fileCommand();await render(image,{projectId:'other'});await render(image);chooseFiles(input,'stale.png');await paint();check(records.files.length===before,'Stale file crossed project');
 await open();input=await fileCommand('Local portraits');chooseFiles(input,'retry.png');await paint();check(records.files.length===before+1&&records.files.at(-1).library==='portrait','Retry failed');
 return {inPlace:true,files:records.files};
});`)
    expect(result).toHaveProperty('inPlace', true)
  }, 100000)

  it('uses real Portal bounds and dialog Tab focus, nested Escape, outside closure and focus return at scaled window edges', async () => {
    const { result } = await audit(
      'portal-focus',
      `
runRendererAudit(async()=>{
  const geometry=[];
  for(const [width,height,zoom,corner] of [[1440,900,1,'top-left'],[1264,781,1,'bottom-right'],[1264,781,1.25,'bottom-right'],[1264,781,1.5,'top-left']]){
    await auditBridge().viewport({width,height,zoom});zoomFactor=zoom;anchorCorner=corner;language=zoom===1.5?'en':'zh';document.documentElement.dataset.theme=zoom===1.25?'light':'dark';
    await render(image);await nativeClick(trigger());await wait(()=>panel(),'upload Portal');await paint();
    check(panel().parentElement===document.body&&panel().getAttribute('role')==='dialog'&&panel().getAttribute('aria-modal')!=='true','Upload must use a nonmodal body-portal dialog');
    check(panel().contains(document.activeElement),'Opening dialog did not focus an enabled field/command');
    geometry.push({width,height,zoom,viewport:[innerWidth,innerHeight],corner,box:bounded(panel(),'Upload dialog')});
    const first=commands()[0];first.focus();await key('Tab');check(document.activeElement===commands()[1],'Tab must traverse upload commands');
    const before=records.background;await key('Escape');check(!panel()&&document.activeElement===trigger(),'Parent Escape did not return focus to upload trigger');check(records.background===before,'Escape activated background');
    await nativeClick(trigger());await paint();const outside=document.querySelector('#stage');const box=outside.getBoundingClientRect();
    await auditBridge().input({type:'mouseDown',x:(box.x+box.width/2)*zoomFactor,y:(box.y+box.height/2)*zoomFactor,button:'left'});await auditBridge().input({type:'mouseUp',x:(box.x+box.width/2)*zoomFactor,y:(box.y+box.height/2)*zoomFactor,button:'left'});await paint();
    check(!panel()&&document.activeElement===trigger(),'Outside canvas click did not close and restore trigger focus');
    await nativeClick(trigger());await nativeClick(document.querySelector('#outside'));check(!panel()&&records.background===before+1&&document.activeElement===document.querySelector('#outside'),'Outside focusable action must not have its focus stolen');
    await nativeClick(trigger());await auditBridge().capture('portal-'+String(zoom).replace('.','-')+'-'+corner);await key('Escape');
  }
  await render(image);await nativeClick(trigger());const anchor=document.querySelector('#anchor-host');anchor.style.left='-1000px';anchor.style.right='auto';
  await wait(()=>!panel(),'out-of-stage anchor closure');
  return {geometry,anchorInvalidClosed:true};
});
`,
    )
    expect(result).toHaveProperty('anchorInvalidClosed', true)
  }, 100000)

  it('opens text + directly in Canvas selection and imports header .md as a guarded document with failure/cancel/stale retry', async () => {
    const { result } = await audit(
      'text-attachments',
      `
runRendererAudit(async()=>{
  await render(text,{}, {textControls:true});check(trigger().textContent.trim()===''&&trigger().querySelector('svg').getBoundingClientRect().width===16,'Prompt-panel add must remain icon-only');
  await nativeClick(trigger());check(!panel()&&records.pickers.length===1&&records.pickers[0].handle==='referenceImages'&&records.pickers[0].anchorConnected,'Text plus must directly invoke existing Canvas picking');
  await auditBridge().capture('text-add-direct-pick');
  await render(text,{textModelOptions:[{id:'text-model',providerId:'provider',model:'text-model',supportsImageInput:false}]},{textControls:true,uploadOnly:true});
  check(trigger().textContent.trim()==='Upload','Header upload must remain labelled on text-only models');
  const importsBefore=records.imports.length,input=host.querySelector('input[accept=".md,text/markdown"]');input.click=()=>{};await nativeClick(trigger());check(commands().map(b=>b.textContent.trim()).join('|')==='Local file|Library','Text body menu must offer local file and library');await clickAudit(auditButton('Local file',panel()));check(!panel()&&input.isConnected&&!input.multiple,'Local text command lost input');
  input.dispatchEvent(new Event('cancel'));chooseFiles(input,'cancel.md','text/markdown');await paint();check(records.imports.length===importsBefore,'Cancelled text upload executed');
  await open();await clickAudit(auditButton('Local file',panel()));textFailure=true;chooseFiles(input,'fail.md','text/markdown');await wait(()=>host.querySelector('[role=alert]'),'import error');
  check(host.querySelector('[role=alert]').textContent==='Fixture import failed'&&!trigger().disabled,'Failed import cannot be retried');
  await open();await clickAudit(auditButton('Local file',panel()));chooseFiles(input,'stale.md','text/markdown');await wait(()=>pendingText,'pending text import');
  await render({...text,id:'other-text'}, {},{textControls:true,uploadOnly:true});pendingText({kind:'markdown',inputId:'stale',name:'stale.md',sizeBytes:1,characterCount:1});await paint();
  check(records.documents.length===0&&records.updates.length===0,'Stale text import bound to a new node');check(!host.querySelector('[role=alert]'),'Old error survived context change');
  const retryInput=host.querySelector('input[accept=".md,text/markdown"]');retryInput.click=()=>{};pendingText=undefined;
  await open();await clickAudit(auditButton('Local file',panel()));chooseFiles(retryInput,'retry.md','text/markdown');await wait(()=>pendingText,'retry import');
  const retryHash='a'.repeat(64);pendingText({kind:'markdown',inputId:retryHash,contentHash:retryHash,contentIdentity:'sha256:'+retryHash,name:'retry.md',sizeBytes:7,characterCount:7});await wait(()=>records.documents.length===1,'retry document staged');
  check(records.documents[0].id==='other-text'&&records.documents[0].original.inputId===retryHash&&records.documents[0].document==='fixture'&&records.documents[0].base.selection.revision===2,'Retry lost document/original/base identity');
  check(records.updates.length===0,'Header imported a generation attachment');
  await render({...text,id:'other-text'},{mutationsDisabled:true},{textControls:true,uploadOnly:true});check(!panel()&&trigger().disabled,'Disabled header accepts upload');
  return {imports:records.imports,documents:records.documents,updates:records.updates,directPick:true};
});
`,
    )
    expect(result).toHaveProperty('imports')
  }, 100000)
})
