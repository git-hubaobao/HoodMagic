import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

type ModeAudit = { checks: Record<string, boolean>; requests: unknown[] }
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const browserAuditModule = `
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import '/src/renderer/src/styles/renderer.css';import '@xyflow/react/dist/style.css';
import {ReactFlowProvider} from '@xyflow/react';
import {ImageGenerationWorkflowNode} from '/src/renderer/src/components/workflow/ImageGenerationWorkflowNode.tsx';
import {useCanvasBranchActions} from '/src/renderer/src/features/canvas/hooks/useCanvasBranchActions.ts';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {CanvasMediaWindowEntryProvider} from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
window.__runCanvasModeAudit=async()=>{
 const report={checks:{},requests:[]};const host=document.createElement('div');host.className='canvas-workbench';host.style.cssText='padding:50px;display:block';document.body.append(host);const root=createRoot(host);
 const source={id:'source-node',type:'image_generation',position:{x:0,y:0},data:{label:'Image source',providerProfileId:'',modelConfigId:'',size:'1024x1024',quality:'auto',outputFormat:'png',count:1,prompt:'Original prompt',sourceAsset:{assetId:'source',assetUrl:'asset://source',name:'Source',namespace:'hoodmagic',status:'Active'}}};
 let workflow={...createPrimaryWorkflow('mask-opening'),nodes:[source],edges:[]},node,views=new Map(),fail=false,openComposers=0,flushes=0;
 const historyRef={current:{present:workflow}};
 const api={openCanvasMediaWindow:async request=>{if(fail)throw Error('fixture original missing');report.requests.push(request);return {sessionId:'native-canvas',mode:'edit'}}};
 window.videoTool={listAssets:async()=>({items:[]})};
 function Harness(){const [,update]=useState(0);const branch=useCanvasBranchActions({commitDocument:next=>{workflow=next;historyRef.current.present=next;node=next.nodes.find(n=>n.data.functionMode==='image_editor');update(x=>x+1);return true},historicalRunNodeIds:new Set(),historyRef,languageRef:{current:'en'},onError:message=>{throw Error(message)},persistenceRef:{current:{status:'saved'}},selectCanvasNodes:()=>{},selectedEdgeIdsRef:{current:new Set()},setSelectedEdgeIds:()=>{}});const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),imageGenerationViews:views,runningNodeIds:new Set(),modifiedNodeIds:new Set(),imageModelOptions:[],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,getRunDisabledReason:()=>undefined,onRunNode:()=>{throw Error('Unexpected generation')},onOpenNodeComposer:()=>{openComposers++}};return h(CanvasMediaWindowEntryProvider,{api,workflow,readWorkflow:()=>workflow,flushWorkflow:async()=>{flushes++;return workflow},language:'en'},h(ReactFlowProvider,null,h(WorkflowNodeActionsProvider,{value:actions},!node?h('button',{id:'create-editor',onClick:()=>branch.createEditBranch(source.id,{x:380,y:0})},'Create image edit branch'):h('div',{style:{position:'relative'}},h(ImageGenerationWorkflowNode,{id:node.id,data:node.data,selected:true,type:'image_generation'}),null))))}
 const settle=()=>new Promise(r=>setTimeout(r,100));const render=async()=>{flushSync(()=>root.render(h(Harness)));await settle()};
 const nativeClick=async el=>{if(!el||el.disabled)throw Error('Missing or disabled image editor control');const r=el.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(!el.contains(document.elementFromPoint(x,y)))throw Error('Covered image editor control');await window.imagePointer([{type:'mouseDown',button:'left',clickCount:1,x,y},{type:'mouseUp',button:'left',clickCount:1,x,y}]);await settle()};
 await render();await nativeClick(host.querySelector('#create-editor'));
 report.checks.realBranchConnectsSource=workflow.edges.some(e=>e.sourceNodeId===source.id&&e.targetNodeId===node.id&&e.targetHandle==='referenceImages');
 report.checks.noOrdinaryComposer=!host.querySelector('.media-composer');
 report.checks.absentThumbnailStillEditable=!host.querySelector('.workflow-image-editor-trigger').disabled;
 report.checks.selectionDoesNotOpen=report.requests.length===0&&flushes===0;
 views=new Map([[node.id,{runtimeV2Enabled:true,runs:[],artifacts:[]}]]);await render();report.checks.emptyV2StillEditable=!host.querySelector('.workflow-image-editor-trigger').disabled;
 await nativeClick(host.querySelector('.workflow-image-editor-trigger'));
 report.checks.cardOpensNative=report.requests.length===1;
 report.checks.exactExistingIdentity=report.requests[0].nodeId===source.id&&report.requests[0].source.assetId==='source'&&report.requests[0].target.nodeId===node.id&&report.requests[0].initialMode==='edit';
 const artifact={id:'editor-output-V2',runId:'editor-run-V2',nodeId:node.id,workflowId:workflow.id,mediaKind:'image',availability:'available',locator:{kind:'controlled_local',url:'hoodmagic-image://artifact/editor-output-V2'},metadata:{width:320,height:200},contentIdentity:'sha256:'+'a'.repeat(64)};
 node.data.invocationInputs=[{kind:'asset',assetId:'source',role:'image',order:0,contentIdentity:'source'}];node.data.imageEditorSource={sourceNodeId:source.id};
 views=new Map([[node.id,{runs:[],artifacts:[artifact],activeArtifact:artifact,selection:{nodeId:node.id,runId:artifact.runId,artifactId:artifact.id,availability:'available'}}]]);
 await render();report.checks.outputSeparateFromSource=host.querySelector('img')?.getAttribute('src')==='hoodmagic-image://artifact/editor-output-V2';
 await nativeClick(host.querySelector('.workflow-image-editor-trigger'));report.checks.outputSelectionDoesNotRebindSource=report.requests.at(-1).source.assetId==='source';
 await nativeClick(host.querySelector('[data-media-viewer-trigger=image]'));report.checks.outputPreviewUsesOutput=report.requests.at(-1).source.artifactId===artifact.id&&report.requests.at(-1).nodeId===node.id&&report.requests.at(-1).initialMode==='preview';
 await settle();await window.imageScreenshot('image-editor-output-en-dark');
 fail=true;await nativeClick(host.querySelector('.workflow-image-editor-trigger'));report.checks.openFailureVisible=host.textContent.includes('Could not open image editing');
 fail=false;host.querySelector('.workflow-image-editor-trigger').focus();await window.imageKey('Enter');await settle();report.checks.keyboardOpens=report.requests.length===4;
 report.checks.noOrdinaryComposerAfterClick=openComposers===0&&!host.querySelector('.media-composer');
 delete node.data.invocationInputs;delete node.data.imageEditorSource;source.importedSelection={mode:'pinned',snapshotId:'imported-V1',outputId:'imported-image'};await render();await nativeClick(host.querySelector('.workflow-image-editor-trigger'));report.checks.importedBranchUsesPinnedIdentity=report.requests.at(-1).source.kind==='imported_result'&&report.requests.at(-1).source.snapshotId==='imported-V1'&&report.requests.at(-1).target.nodeId===node.id;
 node.data.invocationInputs=[{kind:'managed_input',role:'image',order:0,inputId:'retained-managed',contentHash:'a'.repeat(64),contentIdentity:'managed'}];await render();await nativeClick(host.querySelector('.workflow-image-editor-trigger'));report.checks.managedSourceOwnsEditor=report.requests.at(-1).source.inputId==='retained-managed'&&report.requests.at(-1).nodeId===node.id;
 await window.imageScreenshot('image-editor-retry');root.unmount();host.remove();return report;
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
    logLevel: 'warn',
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
              `<!doctype html><html><body><script>window.addEventListener("error",e=>console.error(e.message));</script><script type="module" src="/@id/${moduleId}"></script></body></html>`,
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
  const outputDirectory = join(appRoot, '..', '..', 'output', 'ui-repair-2026-10-08', 'image-editor')
  await mkdir(outputDirectory, { recursive: true })
  await writeFile(join(temporaryDirectory, 'preload.cjs'), `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('imagePointer',x=>ipcRenderer.invoke('pointer',x));contextBridge.exposeInMainWorld('imageKey',x=>ipcRenderer.invoke('key',x));contextBridge.exposeInMainWorld('imageScreenshot',x=>ipcRenderer.invoke('screenshot',x));`)
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const mainSource = `
const { app, BrowserWindow, ipcMain, protocol } = require("electron"), fs=require("fs").promises,path=require("path");
protocol.registerSchemesAsPrivileged([{scheme:'hoodmagic-image',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_CANVAS_OPERATION_UI_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  protocol.handle('hoodmagic-image',()=>new Response('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#ca7c47"/><rect x="70" y="35" width="150" height="120" fill="#1c3339"/></svg>',{headers:{'Content-Type':'image/svg+xml'}}));
  const window = new BrowserWindow({ show: true, x:-10000,y:-10000,width:1000,height:800,webPreferences: {preload:path.join(__dirname,'preload.cjs'),backgroundThrottling: false } });
  ipcMain.handle('pointer',async(_,events)=>{for(const e of events){window.webContents.sendInputEvent({...e,x:Math.round(e.x),y:Math.round(e.y)});await new Promise(r=>setTimeout(r,15))}});
  ipcMain.handle('key',(_,key)=>{window.focus();window.webContents.focus();window.webContents.sendInputEvent({type:'keyDown',keyCode:key});window.webContents.sendInputEvent({type:'char',keyCode:key==='Enter'?'\\r':' '});window.webContents.sendInputEvent({type:'keyUp',keyCode:key})});
  ipcMain.handle('screenshot',async(_,name)=>fs.writeFile(path.join(${JSON.stringify(outputDirectory)},name+'.png'),(await window.webContents.capturePage()).toPNG()));
  const diagnostics = [];
  window.webContents.on("console-message", (details) => { diagnostics.push(details.message); process.stderr.write(details.message+"\\n"); });
  await window.loadURL(process.env.HOODMAGIC_CANVAS_OPERATION_UI_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runCanvasModeAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Chat mode audit did not initialize: " + diagnostics.join(" | "));
  const result = await window.webContents.executeJavaScript("window.__runCanvasModeAudit()", true);
  await fs.writeFile(path.join(${JSON.stringify(outputDirectory)},"audit.json"),JSON.stringify(result,null,2));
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

it('opens the real linked image editor brush with independent input and output identities', async () => {
  const audit = await runBrowserAudit()
  expect(audit.checks).toEqual({
    realBranchConnectsSource: true, noOrdinaryComposer: true, absentThumbnailStillEditable: true,
    selectionDoesNotOpen: true, emptyV2StillEditable: true, cardOpensNative: true, exactExistingIdentity: true,
    outputSeparateFromSource: true, outputSelectionDoesNotRebindSource: true, outputPreviewUsesOutput: true,
    openFailureVisible: true, keyboardOpens: true, noOrdinaryComposerAfterClick: true, importedBranchUsesPinnedIdentity: true, managedSourceOwnsEditor: true,
  })
  expect(audit.requests).toHaveLength(6)
}, 60000)
