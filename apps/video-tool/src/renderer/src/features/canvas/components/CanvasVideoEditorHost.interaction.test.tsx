import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

const appRoot = fileURLToPath(new URL('../../../../../../', import.meta.url))
const repository = resolve(appRoot, '../..')
const browserModule = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {createPrimaryWorkflow,reduceCanvasOperations} from '@hoodmagic/video-core';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {CanvasVideoEditorHost,useCanvasVideoEditor} from '/src/renderer/src/features/canvas/components/CanvasVideoEditorHost.tsx';
import {CanvasMediaWindowEntryProvider} from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx';
import {createHistory,commitHistory,undoHistory,redoHistory} from '/src/renderer/src/workflow/history.ts';
import '/src/renderer/src/styles/renderer.css';

window.__canvasVideoEditorHostAudit=async()=>{
 const checks={},calls={commits:[],opens:[],flushes:0,lists:[],chat:0,generation:0,closes:0},errors=[];
 const base=createPrimaryWorkflow('canvas-owned-editor','2026-10-04T00:00:00.000Z');
 const node=base.nodes.find(item=>item.type==='video_generation');
 node.data={...node.data,functionMode:'video_editor',generationMode:'edit',prompt:'Canvas original prompt',modelConfigId:'canvas-model',primarySource:{kind:'asset',assetId:'canvas-source'},outputFormat:'mp4'};
 let history=createHistory({...base,nodes:[node],edges:[]}),selectedNodeId=node.id,failFlush=false;
 const original=JSON.stringify(history.present),chatDraft={prompt:'Unrelated Chat composer draft',source:{kind:'video_task',taskId:'chat-source'}},originalChat=JSON.stringify(chatDraft);
 const api={listAssets:async query=>{calls.lists.push(query);return {items:[],total:0}},openCanvasMediaWindow:async request=>{calls.opens.push(request);return {sessionId:'native-pinned-editor',mode:'edit'}},close:async()=>{calls.closes++}};
 window.videoTool={...api,startCanvasNodeGeneration:()=>{calls.generation++;throw Error('Saving must never generate')}};
 Object.defineProperty(window,'chatMediaWindow',{configurable:true,get(){calls.chat++;throw Error('Canvas must not access the Chat window API')}});
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
 const settle=()=>new Promise(resolve=>setTimeout(resolve,80));
 const button=label=>[...document.querySelectorAll('button')].find(el=>el.getAttribute('aria-label')===label||el.textContent.trim()===label);
 const click=async label=>{const el=button(label);if(!el||el.disabled)throw Error('Missing or disabled control '+label);el.click();await settle()};
 const write=async value=>{const el=document.querySelector('textarea');if(!el)throw Error('Missing prompt');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));await settle()};
 function OpenEditor(){const open=useCanvasVideoEditor();return h('button',{onClick:()=>open(node.id)},'Open Canvas editor')}
 const actions=()=>({language:'en',workflow:history.present,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),mutationsDisabled:false,imageArtifacts:[],imageGenerationViews:new Map(),videoGenerationViews:new Map(),imageModelOptions:[],videoModelOptions:[{id:'canvas-model',annotationEditing:false,outputFormats:['mp4','mov'],inputRules:{imageMax:0,videoMax:3,audioMax:0}}],getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{calls.generation++},getRunDisabledReason:()=>undefined});
 const render=()=>flushSync(()=>root.render(h(CanvasMediaWindowEntryProvider,{api,workflow:history.present,readWorkflow:()=>history.present,flushWorkflow:async()=>{calls.flushes++;if(failFlush)throw Error('private flush failure');return history.present},language:'en',onError:message=>errors.push(message)},h(WorkflowNodeActionsProvider,{value:actions()},
  h(CanvasVideoEditorHost,{workflow:history.present,assets:[],api,selectedNodeId,readHistory:()=>history,commitDocument:(next,operations)=>{calls.commits.push({before:history.present,next,operations});history=commitHistory(history,next,operations);return true},flushWorkflow:async()=>{calls.flushes++;if(failFlush)throw Error('Synthetic Canvas flush failure');return history.present}},h(OpenEditor))))));
 try{
  render();await click('Open Canvas editor');
  checks.nativeEntryWithoutModal=calls.opens.length===1&&!document.querySelector('[aria-modal=true]')&&!host.inert&&!document.querySelector('textarea');
  checks.pinnedExistingOwner=calls.opens[0].workspaceItemId===base.projectId&&calls.opens[0].workflowId===base.id&&calls.opens[0].nodeId===node.id&&calls.opens[0].source.kind==='asset'&&calls.opens[0].source.assetId==='canvas-source'&&calls.opens[0].target.kind==='existing'&&calls.opens[0].target.nodeId===node.id&&calls.opens[0].initialMode==='edit';
  checks.openDoesNotWriteHistory=JSON.stringify(history.present)===original&&calls.commits.length===0&&calls.flushes===1&&calls.lists.length===0;
  selectedNodeId='another-canvas-node';render();await settle();
  checks.selectionDoesNotCloseSession=calls.opens.length===1&&calls.closes===0&&JSON.stringify(history.present)===original;
  failFlush=true;await click('Open Canvas editor');
  checks.failedFlushDoesNotOpen=calls.opens.length===1&&errors.length===1&&!errors[0].includes('private')&&JSON.stringify(history.present)===original;
  failFlush=false;await click('Open Canvas editor');
  checks.retryKeepsExactOwner=calls.opens.length===2&&JSON.stringify(calls.opens[0])===JSON.stringify(calls.opens[1])&&calls.commits.length===0&&calls.flushes===3;
  root.unmount();await settle();checks.viewUnmountDoesNotCloseSession=calls.closes===0;
  checks.noChatOrGeneration=calls.chat===0&&calls.generation===0&&JSON.stringify(chatDraft)===originalChat;
  return checks;
 }finally{root.unmount();host.remove();delete window.videoTool;delete window.chatMediaWindow}
};
`

async function runAudit(): Promise<Record<string, boolean>> {
  const temporaryRoot = join(repository, 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporary = await mkdtemp(join(temporaryRoot, 'canvas-video-editor-host-'))
  const moduleId = 'virtual:hoodmagic-canvas-video-editor-host.tsx'
  const server = await createServer({
    configFile: false,
    root: appRoot,
    cacheDir: join(temporary, 'vite-cache'),
    logLevel: 'silent',
    plugins: [
      {
        name: 'canvas-video-editor-host-audit',
        resolveId: (id) => (id === moduleId ? `\0${moduleId}` : undefined),
        load: (id) => (id === `\0${moduleId}` ? browserModule : undefined),
        configureServer(dev) {
          dev.middlewares.use(async (request, response, next) => {
            if (request.url !== '/__canvas-video-editor-host') return next()
            try {
              const html = await dev.transformIndexHtml(
                request.url,
                `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
              )
              response.setHeader('Content-Type', 'text/html; charset=utf-8')
              response.end(html)
            } catch (error) {
              next(error)
            }
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  const mainPath = join(temporary, 'main.cjs')
  const resultPath = join(temporary, 'result.json')
  await writeFile(
    mainPath,
    `
const {app,BrowserWindow}=require('electron'),fs=require('node:fs');
app.setPath('userData',process.env.CANVAS_EDITOR_HOST_PROFILE);
app.commandLine.appendSwitch('disable-gpu');
app.whenReady().then(async()=>{
 const window=new BrowserWindow({show:false,width:1264,height:781,webPreferences:{backgroundThrottling:false}});
 const diagnostics=[];
 window.webContents.on('console-message',details=>diagnostics.push(details.message));
 await window.loadURL(process.env.CANVAS_EDITOR_HOST_URL);
 for(let attempt=0;attempt<200;attempt++){if(await window.webContents.executeJavaScript('typeof window.__canvasVideoEditorHostAudit==="function"'))break;await new Promise(resolve=>setTimeout(resolve,25))}
 const result=await window.webContents.executeJavaScript('window.__canvasVideoEditorHostAudit()');
 fs.writeFileSync(process.env.CANVAS_EDITOR_HOST_RESULT,JSON.stringify(result));
 app.exit(0);
}).catch(error=>{process.stderr.write(String(error?.stack??error));app.exit(1)});
`,
    'utf8',
  )
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw Error('Canvas editor audit port unavailable')
    const electron = createRequire(import.meta.url)('electron') as string
    await new Promise<void>((resolve, reject) => {
      const child = spawn(electron, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          CANVAS_EDITOR_HOST_PROFILE: join(temporary, 'profile'),
          CANVAS_EDITOR_HOST_URL: `http://127.0.0.1:${address.port}/__canvas-video-editor-host`,
          CANVAS_EDITOR_HOST_RESULT: resultPath,
        },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let diagnostics = ''
      child.stdout.on('data', (value) => {
        diagnostics += String(value)
      })
      child.stderr.on('data', (value) => {
        diagnostics += String(value)
      })
      const timeout = setTimeout(() => {
        child.kill()
        reject(Error(`Canvas editor audit timed out: ${diagnostics}`))
      }, 35_000)
      child.once('error', (error) => {
        clearTimeout(timeout)
        reject(error)
      })
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) resolve()
        else reject(Error(`Canvas editor audit exited ${String(code)}: ${diagnostics}`))
      })
    })
    return JSON.parse(await readFile(resultPath, 'utf8')) as Record<string, boolean>
  } finally {
    await server.close()
    await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

it('opens an existing Canvas editor with pinned ownership and never closes its native session on selection or view changes', async () => {
  expect(await runAudit()).toEqual({
    nativeEntryWithoutModal: true,
    pinnedExistingOwner: true,
    openDoesNotWriteHistory: true,
    selectionDoesNotCloseSession: true,
    failedFlushDoesNotOpen: true,
    retryKeepsExactOwner: true,
    viewUnmountDoesNotCloseSession: true,
    noChatOrGeneration: true,
  })
}, 60_000)
