import { spawn } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

type ModeAudit = { checks: Record<string, boolean>; requests: unknown[] }
const appRoot = fileURLToPath(new URL('../../../../../../', import.meta.url))
const browserAuditModule = `
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/app-design-system.css';
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CanvasVideoEditorHost} from '/src/renderer/src/features/canvas/components/CanvasVideoEditorHost.tsx';
import {CanvasVideoOperationComposer} from '/src/renderer/src/features/canvas/components/CanvasVideoOperationComposer.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {CanvasMediaWindowEntryProvider} from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx';
import {useCanvasNodeUpdateActions} from '/src/renderer/src/features/canvas/hooks/useCanvasNodeUpdateActions.ts';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';import {serializePromptMentionEditor} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';import {createHistory} from '/src/renderer/src/workflow/history.ts';
window.__runCanvasModeAudit=async()=>{
 const report={checks:{},requests:[]};const host=document.createElement('div');host.style.cssText='width:700px;max-width:calc(100vw - 48px);margin:24px auto';document.body.append(host);const root=createRoot(host);
 const asset={id:'source',name:'Source',assetType:'Video',status:'Active',assetUrl:'asset://source',url:''};
 const material={entryId:'entry-one',frameId:'frame-two',timestamp:2.35,imageAssetId:'image',previewUrl:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#777"/></svg>'),description:'Change this frame'};
 const opens=[];window.videoTool={listAssets:async()=>({items:[asset]}),importLocalAssets:async()=>({items:[asset]}),projectVideoAnnotationDocument:async()=>[material],loadVideoAnnotationDocument:async reference=>({schemaVersion:2,reference,source:{kind:'asset',assetId:'source'},keyframes:[{entryId:'entry-one',description:'Change this frame',objects:[],frame:{id:'frame-two',sourceRevision:'source-v1',timestamp:2.35,requestedTimestamp:2.35,width:640,height:360,durationSeconds:8,previewUrl:material.previewUrl}}]}),openCanvasMediaWindow:async request=>{opens.push(request);return {sessionId:'native-video-editor',mode:'edit'}}};
 const model={id:'m',model:'m',label:'Video model',supportedResolutions:['720p'],supportedRatios:['adaptive'],durationMin:4,durationMax:12,allowSmartDuration:true,supportsAudio:true,supportsWebSearch:false,supportsOmniReference:true,supportsFirstFrame:true,supportsFirstLastFrame:true,operations:{edit:'ready',extend:'ready'},outputFormats:['mp4','mov'],inputRules:{editDurationFollowsSource:true,imageMax:3,videoMax:2,audioMax:1}};
 let seed=createPrimaryWorkflow('canvas-audit');let base=seed.nodes.find(n=>n.type==='video_generation');seed={...seed,nodes:[{...base,data:{...base.data,modelConfigId:'m',functionMode:'video_editor',generationMode:'edit'}}],edges:[]};const historyRef={current:createHistory(seed)};
 let revision=()=>{};
 const Harness=()=>{const [,tick]=useState(0);revision=()=>tick(n=>n+1);const updates=useCanvasNodeUpdateActions({historyRef,persistenceRef:{current:{status:'idle'}},imageModelOptions:[],videoModelOptions:[model],commitDocument:next=>{historyRef.current=createHistory(next);revision();return true}});const node=historyRef.current.present.nodes[0];const actions={language:'zh',workflow:historyRef.current.present,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),videoModelOptions:[model],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,getRunDisabledReason:()=>undefined,onRunNode:()=>report.requests.push(node.data),onUpdateVideo:updates.updateVideo};window.__update=updates.updateVideo;return h(CanvasMediaWindowEntryProvider,{api:window.videoTool,workflow:historyRef.current.present,readWorkflow:()=>historyRef.current.present,flushWorkflow:async()=>historyRef.current.present,language:'zh'},h(WorkflowNodeActionsProvider,{value:actions},h(CanvasVideoEditorHost,{selectedNodeId:"other-selected-node",workflow:historyRef.current.present,assets:[asset],api:window.videoTool,readHistory:()=>historyRef.current,flushWorkflow:async()=>historyRef.current.present,commitDocument:next=>{historyRef.current=createHistory(next);revision();return true}},h(CanvasVideoOperationComposer,{node,disabled:false,onError:message=>{throw Error(message)}}))))};
 const settle=async()=>{await new Promise(r=>setTimeout(r,30));};const click=async label=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===label||b.getAttribute('aria-label')===label||(label==='视频参数'&&b.getAttribute('aria-label')?.startsWith('视频参数：')));if(!button)throw Error(label);flushSync(()=>button.click());await settle()};
 const promptValue=()=>serializePromptMentionEditor(host.querySelector('.unified-video-prompt-editor__body'));const enter=async(selector,value)=>{const input=document.querySelector(selector==='textarea'?'.unified-video-prompt-editor__body':selector);if(input?.isContentEditable){input.focus();input.textContent=value;input.dispatchEvent(new InputEvent('input',{bubbles:true}));await settle();return}if(!input)throw Error('Missing field '+selector+' '+document.body.innerText);Object.getOwnPropertyDescriptor(input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));await settle()};
 flushSync(()=>root.render(h(Harness)));await settle();report.checks.noAutomaticDialog=!document.querySelector('[role=dialog]');await enter('textarea','Draft');report.checks.noInternalAdd=!document.querySelector('.media-composer__add');flushSync(()=>window.__update(base.id,{primarySource:{kind:'asset',assetId:'source'},sourceAsset:{assetId:'source',assetUrl:'asset://source',name:'Source',namespace:'hoodmagic',status:'Active'}}));await settle();report.checks.sourceBound=historyRef.current.present.nodes[0].data.primarySource.assetId==='source';
 const beforeOpen=JSON.stringify(historyRef.current);await click('高级编辑');report.checks.advancedNative=opens.length===1&&!document.querySelector('[role=dialog]')&&opens[0].target.kind==='existing'&&opens[0].target.nodeId===base.id&&opens[0].source.kind==='asset'&&opens[0].source.assetId==='source'&&opens[0].initialMode==='edit';
 report.checks.openPreservesDraft=promptValue()==='Draft'&&JSON.stringify(historyRef.current)===beforeOpen&&report.requests.length===0;
 await enter('textarea','Saved');flushSync(()=>window.__update(base.id,{outputFormat:'mov'}));await settle();report.checks.mainDraftStillIndependent=report.requests.length===0&&historyRef.current.present.nodes[0].data.outputFormat==='mov'&&promptValue().endsWith('Saved');
 flushSync(()=>window.__update(base.id,{prompt:'{{hoodmagic:material-ref:annotation-entry-one}}Change this frame\\nSaved',annotationPrompt:{schemaVersion:1,bindings:[{bindingId:'annotation-entry-one',entryId:'entry-one',frameId:'frame-two',timestamp:2.35,sourceRevision:'source-v1'}]},editRange:{startSeconds:1,endSeconds:4},annotationDocument:{id:'doc',version:1,sourceRevision:'source-v1'}}));await settle();
 report.checks.externalRangeHidden=!host.querySelector('.video-operation-extra-settings');
 await click('视频参数');report.checks.externalRangeVisible=document.querySelector('.video-operation-extra-settings input').value==='1';
 await click('清除范围');report.checks.externalRangeClearsOnlyRange=!historyRef.current.present.nodes[0].data.editRange&&historyRef.current.present.nodes[0].data.annotationDocument.id==='doc'&&promptValue().endsWith('Saved');
 await click('视频参数');await window.__annotationScreenshot('canvas-annotation-saved-dark');
 report.checks.savedMaterialProjected=promptValue().includes('Change this frame')&&host.querySelector('[data-video-frame-reference]').textContent==='00:02';
 await click('继续编辑 00:02.350');report.checks.thumbnailPinsFrame=opens.at(-1).initialFrameId==='frame-two'&&opens.at(-1).target.nodeId===base.id;
 flushSync(()=>window.__update(base.id,{generationMode:'extend'}));await settle();report.checks.existingEditorModeFixed=historyRef.current.present.nodes[0].data.generationMode==='edit';
 // Ordinary operation nodes still maintain independent edit/extend drafts; a fixed editor cannot be converted by a mode change.
 const generic={...historyRef.current.present,nodes:historyRef.current.present.nodes.map(node=>({...node,data:{...node.data,functionMode:'generate'}}))};historyRef.current=createHistory(generic);flushSync(()=>revision());await settle();
 flushSync(()=>window.__update(base.id,{generationMode:'extend'}));await settle();report.checks.modeNoDialog=!document.querySelector('[role=dialog]');report.checks.formatIsolated=historyRef.current.present.nodes[0].data.outputFormat==='mp4'&&historyRef.current.present.nodes[0].data.extendDirection==='forward';host.querySelector('.video-duration-trigger').click();await settle();const automatic=document.querySelector('.video-duration-controls__auto input');if(automatic?.checked){automatic.click();await settle()}await enter('input[type=number]','8');report.checks.singleDuration=document.querySelectorAll('input[type=range]').length===1&&historyRef.current.present.nodes[0].data.duration===8;
 flushSync(()=>window.__update(base.id,{generationMode:'edit'}));await settle();report.checks.editRestored=promptValue().endsWith('Saved')&&historyRef.current.present.nodes[0].data.outputFormat==='mov';root.unmount();host.remove();return report;
};
`

const runBrowserAudit = async (): Promise<ModeAudit> => {
  const moduleId = 'virtual:hoodmagic-canvas-operation-ui-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'canvas-operation-ui-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-canvas-operation-ui-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__canvas-operation-ui-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__canvas-operation-ui-audit',
              `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
            )
            response.statusCode = 200
            response.setHeader('Content-Type', 'text/html; charset=utf-8')
            response.end(html)
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  const screenshotRoot = join(
    appRoot,
    '..',
    '..',
    'output',
    'video-edit-unified-prompt-repair-2026-10-12',
    'canvas-modes',
  )
  await mkdir(screenshotRoot, { recursive: true })
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const mainSource = `
const { app, BrowserWindow } = require("electron");
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_CANVAS_OPERATION_UI_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: true, width: 1100, height: 850, x: 20, y: 20, webPreferences: { backgroundThrottling: false } });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_CANVAS_OPERATION_UI_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runCanvasModeAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Chat mode audit did not initialize: " + diagnostics.join(" | "));
  await window.webContents.executeJavaScript("window.__annotationScreenshot = name => new Promise(resolve => { window.__annotationScreenshotResolve = resolve; console.info('ANNOTATION_CAPTURE:' + name) }); undefined", true);
  window.webContents.on("console-message", async (details) => {
    if (!details.message.startsWith("ANNOTATION_CAPTURE:")) return;
    const name = details.message.slice("ANNOTATION_CAPTURE:".length);
    await window.webContents.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))", true);
    await new Promise(resolve => setTimeout(resolve, 150));
    require('node:fs').writeFileSync(require('node:path').join(process.env.HOODMAGIC_CANVAS_SCREENSHOTS, name + '.png'), (await window.webContents.capturePage()).toPNG());
    await window.webContents.executeJavaScript("window.__annotationScreenshotResolve()", true);
  });
  const result = await window.webContents.executeJavaScript("window.__runCanvasModeAudit()", true);
  process.stdout.write("HOODMAGIC_CANVAS_OPERATION_UI_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Chat mode audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_CANVAS_SCREENSHOTS: screenshotRoot,
          HOODMAGIC_CANVAS_OPERATION_UI_AUDIT_URL: `http://127.0.0.1:${address.port}/__canvas-operation-ui-audit`,
          HOODMAGIC_CANVAS_OPERATION_UI_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Chat mode audit timed out: ${stderr}`))
      }, 30_000)
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk)
      })
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.once('error', reject)
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) resolve(stdout)
        else reject(new Error(`Chat mode audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_CANVAS_OPERATION_UI_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Chat mode audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as ModeAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

it('keeps main Canvas operation drafts and duration independent while advanced edit opens a pinned native session', async () => {
  const audit = await runBrowserAudit()
  expect(audit.checks).toEqual({
    noInternalAdd: true,
    advancedNative: true,
    noAutomaticDialog: true,
    sourceBound: true,
    externalRangeVisible: true,
    externalRangeHidden: true,
    externalRangeClearsOnlyRange: true,
    savedMaterialProjected: true,
    thumbnailPinsFrame: true,
    openPreservesDraft: true,
    mainDraftStillIndependent: true,
    existingEditorModeFixed: true,
    modeNoDialog: true,
    formatIsolated: true,
    singleDuration: true,
    editRestored: true,
  })
  expect(audit.requests).toEqual([])
}, 60000)

const sourceRoundTripModule = `
import '/src/renderer/src/styles/renderer.css';import '/src/renderer/src/app-design-system.css';import '/src/renderer/src/canvas.css';
import {createElement as h,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {createPrimaryWorkflow,reduceCanvasOperations,validateWorkflowDocument} from '@hoodmagic/video-core';
import {createHistory} from '/src/renderer/src/workflow/history.ts';
import {useCanvasNodeUpdateActions} from '/src/renderer/src/features/canvas/hooks/useCanvasNodeUpdateActions.ts';
import {pickCanvasNode} from '/src/renderer/src/features/canvas/application/canvasNodePicking.ts';
import {CanvasVideoOperationComposer} from '/src/renderer/src/features/canvas/components/CanvasVideoOperationComposer.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {serializePromptMentionEditor,setPromptMentionSerializedCaret} from '/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
const revision='a'.repeat(64),documentRef={id:'b'.repeat(64),version:1,sourceRevision:revision};
const binding={bindingId:'annotation-entry-A',entryId:'entry-A',frameId:'frame-A',sourceRevision:revision,timestamp:2};
const image={assetId:'ordinary-image',name:'普通参考图',assetUrl:'asset://ordinary-image',status:'Active',namespace:'hoodmagic',mediaType:'Image'};
const material={entryId:'entry-A',frameId:'frame-A',imageAssetId:'annotated-image-A',previewUrl:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#777"/></svg>'),timestamp:2};
const assets=['A','B'].map(id=>({id,name:'原视频 '+id,assetType:'Video',assetUrl:'asset://'+id,status:'Active',url:''}));
const seed=createPrimaryWorkflow('source-round-trip'),base=seed.nodes.find(n=>n.type==='video_generation');
seed.nodes=[{...base,id:'editor',data:{...base.data,functionMode:'video_editor',generationMode:'edit',modelConfigId:'fixture-model',primarySource:{kind:'asset',assetId:'A'},sourceAsset:{assetId:'A',name:'原视频 A',assetUrl:'asset://A',namespace:'hoodmagic',status:'Active'},prompt:'前文{{hoodmagic:material-ref:annotation-entry-A}}后文',annotationPrompt:{schemaVersion:1,bindings:[binding]},annotationDocument:documentRef,editRange:{startSeconds:1,endSeconds:3},operationReferenceAssets:[image]}},
 ...assets.map(a=>({id:'node-'+a.id,type:'video_asset',position:{x:0,y:0},data:{assetId:a.id,name:a.name,assetUrl:a.assetUrl,namespace:'hoodmagic',status:'Active'}}))];seed.edges=[];
const historyRef={current:createHistory(seed)},checks={},projected=[];
let updates,refresh,remount,root;const model={id:'fixture-model',model:'fixture',label:'模型',operations:{edit:'ready',extend:'ready'},annotationEditing:true,supportedResolutions:['720p'],supportedRatios:['adaptive'],durationMin:4,durationMax:12,allowSmartDuration:true,outputFormats:['mp4'],inputRules:{imageMax:3,videoMax:1,audioMax:0,editDurationFollowsSource:true}};
window.videoTool={listAssets:async()=>({items:assets}),getCanvasVideoInputMediaFacts:async()=>({inputs:[]}),projectVideoAnnotationDocument:async reference=>{projected.push(structuredClone(reference));return [material]}};
const host=document.createElement('main');host.style.cssText='width:700px;max-width:calc(100vw - 32px);margin:36px auto';document.body.append(host);root=createRoot(host);
const serialized=()=>{const value=JSON.parse(JSON.stringify(historyRef.current.present));check(validateWorkflowDocument(value).ok,'Source archive cannot be serialized as a strict WorkflowDocument');return value};
function Harness(){const [,tick]=useState(0),[picker,setPicker]=useState(false);refresh=()=>tick(n=>n+1);
 const commit=(next,operations)=>{check(validateWorkflowDocument(next).ok,'Source update rejected by strict WorkflowDocument validation');const reduced=reduceCanvasOperations(historyRef.current.present,operations);check(JSON.stringify(reduced.workflow.nodes)===JSON.stringify(next.nodes)&&JSON.stringify(reduced.workflow.edges)===JSON.stringify(next.edges),'Source archive differs from semantic operation persistence');historyRef.current=createHistory({...next,revision:next.revision+1});refresh();return true};
 updates=useCanvasNodeUpdateActions({historyRef,persistenceRef:{current:{status:'idle',acknowledgedRevision:0}},commitDocument:commit,imageModelOptions:[],videoModelOptions:[model]});
 const node=historyRef.current.present.nodes.find(n=>n.id==='editor'),actions={language:'zh',workflow:historyRef.current.present,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),videoModelOptions:[model],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,getRunDisabledReason:()=>undefined,onRunNode:()=>{},onUpdateVideo:updates.updateVideo,onOpenContextPicker:()=>setPicker(true)};
 return h(WorkflowNodeActionsProvider,{value:actions},h(CanvasVideoOperationComposer,{node,disabled:false,onError:message=>{throw Error(message)}}),picker?h('div',{role:'dialog','aria-label':'来源夹具'},...assets.map(asset=>h('button',{id:'pick-source-'+asset.id,key:asset.id,onClick:()=>{const picked=pickCanvasNode(historyRef.current.present,{targetNodeId:'editor',sourceNodeId:'node-'+asset.id,targetHandle:'referenceVideos',mediaType:'Video',purpose:'primary_video'});commit(picked.workflow,picked.operations);setPicker(false)}},asset.name))):null)}
const field=()=>host.querySelector('.unified-video-prompt-editor__body'),value=()=>serializePromptMentionEditor(field()),node=()=>historyRef.current.present.nodes.find(n=>n.id==='editor');
const click=async element=>{check(element,'Missing source action');const r=element.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);await auditBridge().input({type:'mouseDown',button:'left',x,y});await auditBridge().input({type:'mouseUp',button:'left',x,y});await paint()};
const switchSource=async id=>{const trigger=await wait(()=>host.querySelector('.canvas-composer-pick-materials .composer-material__preview[aria-haspopup="dialog"]'),'resolved primary source trigger');await click(trigger);await wait(()=>document.querySelector('.video-parameter-popover'),'source menu');await click([...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='重新绑定来源'));await wait(()=>document.querySelector('#pick-source-'+id),'source picker');await click(document.querySelector('#pick-source-'+id));await wait(()=>node().data.primarySource.assetId===id,'source switched');await paint()};
runRendererAudit(async()=>{
 flushSync(()=>root.render(h(Harness)));await wait(()=>field()?.querySelector('[data-entry-id="entry-A"]'),'initial source annotation');await wait(()=>host.querySelector('.video-annotation-stack img'),'initial source image projection');
 field().focus();setPromptMentionSerializedCaret(field(),value().length);document.execCommand('insertText',false,'最后文字');const sourceAPrompt=value();
 await switchSource('B');check(value()==='前文后文最后文字'&&!host.querySelector('[data-video-frame-reference]')&&!host.querySelector('.video-annotation-stack'),'Source switch deleted free text or retained active frame assets');checks.newSourceRetainsFreeText=true;
 field().focus();setPromptMentionSerializedCaret(field(),value().length);document.execCommand('insertText',false,' B独有文字');await paint();const sourceBPrompt=value();flushSync(()=>updates.updateVideo('editor',{watermark:true}));const savedB=serialized();check(savedB.nodes[0].data.operationReferenceAssets[0].assetId==='ordinary-image','Ordinary image identity changed');checks.strictSerializationWithArchivedSource=true;
 historyRef.current=createHistory(savedB);root.unmount();root=createRoot(host);flushSync(()=>root.render(h(Harness)));await wait(()=>field()&&value()===sourceBPrompt,'serialized workflow reopened');checks.reopenPreservesSourceB=true;
 await switchSource('A');await wait(()=>host.querySelector('.video-annotation-stack img'),'restored source image');check(value()===sourceAPrompt&&JSON.stringify(node().data.annotationPrompt.bindings[0])===JSON.stringify(binding)&&JSON.stringify(node().data.annotationDocument)===JSON.stringify(documentRef),'A prompt or frame identity not restored');check(node().data.watermark===true&&node().data.operationReferenceAssets[0].assetId==='ordinary-image'&&projected.at(-1).id===documentRef.id,'Source restore rolled back parameters or image/document identity');check(host.querySelector('.video-annotation-stack img').src===material.previewUrl,'Restored annotation image identity differs');checks.sourceARestoresAtomicPromptAndImage=true;
 await auditBridge().capture('source-a-restored');await switchSource('B');check(value()===sourceBPrompt&&node().data.watermark===true,'B draft not preserved through A return');const result=serialized();checks.sourceBRoundTrip=true;root.unmount();host.remove();return{checks,workflow:result,projected,scope:'Electron renderer plus real source picker transaction and strict core serializer; Main portable covered separately'};
});`

it('switches A → B → A through source UI and preserves serialized prompt/frame/image identity', async () => {
  const result = await runElectronRendererAudit<{ checks: Record<string, boolean> }>({
    label: 'video-edit-source-round-trip',
    module: sourceRoundTripModule,
    graphics: 'warp',
    width: 1000,
    height: 750,
    timeoutMs: 45_000,
  })
  const projectRoot = resolve(appRoot, '../..')
  const evidenceRoot = resolve(projectRoot, 'output/video-edit-unified-prompt-repair-2026-10-12/source-round-trip')
  await mkdir(evidenceRoot, { recursive: true })
  await cp(resolve(projectRoot, result.directory), resolve(evidenceRoot, basename(result.directory)), {
    recursive: true,
  })
  await writeFile(resolve(evidenceRoot, 'source-round-trip-results.json'), JSON.stringify(result.result, null, 2))
  expect(Object.values(result.result.checks).every(Boolean)).toBe(true)
  expect(Object.keys(result.result.checks)).toHaveLength(5)
}, 60_000)
