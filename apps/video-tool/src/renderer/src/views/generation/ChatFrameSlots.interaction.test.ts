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
import {createElement as h,useState,useRef} from 'react';import{createRoot}from'react-dom/client';import{flushSync}from'react-dom';
import{useVideoComposerState}from'/src/renderer/src/views/generation/useVideoComposerState.ts';
import{createVideoGenerationActions}from'/src/renderer/src/views/generation/videoGenerationActions.ts';
import{ChatFrameSlots}from'/src/renderer/src/views/generation/ChatFrameSlots.tsx';
import{AssetReferenceDialog}from'/src/renderer/src/views/generation/AssetReferenceDialog.tsx';
import{getCopy}from'/src/renderer/src/i18n/index.ts';
import{videoMaterialIssue}from'/src/renderer/src/views/generation/videoGenerationModel.ts';
window.__runChatModeAudit=async()=>{
 const report={checks:{},requests:[]};const host=document.createElement('div');document.body.append(host);const root=createRoot(host);let latest;
 const assets=['A','B','C'].map(id=>({id,name:id,assetType:'Image',status:'Active',assetUrl:'https://fixture.invalid/'+id+'.png',url:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="64"><rect width="48" height="64" fill="'+(id==='A'?'red':'blue')+'"/></svg>')}));
 const Harness=()=>{const state=useVideoComposerState({workspaceItemId:'frame-test',initialVideoDraft:{videoGenerationMode:'first_last_frame',modelConfigId:'model',resolution:'720p',ratio:'16:9',duration:5,generateAudio:false,watermark:false,returnLastFrame:false,useWebSearch:false,seed:''},providerRuntimeCatalog:{schemaVersion:1,models:[],retiredModels:[],defaults:{}},runtimeVideoModels:[]});const[prompt,setPrompt]=useState('A to B');const input=useRef(null);const base={...state,api:{createVideoTask:async request=>{report.requests.push(request)}},workspaceItemId:'frame-test',prompt,setPrompt,language:'zh',text:getCopy('zh').generate,onRefreshAssets:async()=>{},onRefreshTasks:async()=>{},onToast:()=>{},onError:message=>{throw Error(message)},selectedRuntimeVideoModel:{},selectedVideoCapabilities:{},videoReadinessIssue:videoMaterialIssue(state.videoGenerationMode,state.selectedMedia,prompt,false)};const actions=createVideoGenerationActions(base);latest={...base,...actions,referenceAssets:assets,localAssetInputRef:input};return h('div',null,h(ChatFrameSlots,{controller:latest}),h(AssetReferenceDialog,{controller:latest}),h('button',{onClick:()=>latest.submitVideo()},'发送'));};
 const settle=()=>new Promise(r=>setTimeout(r,35));const click=async(label)=>{const target=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label||b.textContent.trim()===label);if(!target)throw Error('missing '+label);flushSync(()=>target.click());await settle()};const pick=async(id)=>{const target=[...document.querySelectorAll('.asset-reference-card')].find(b=>b.querySelector('strong')?.textContent===id);flushSync(()=>target.click());await settle()};
 flushSync(()=>root.render(h(Harness)));await settle();report.checks.fixedSlots=host.querySelectorAll('[data-frame-role]').length===2&&!host.querySelector('.media-composer__add');
 await click('尾帧');await pick('B');await click('首帧');await pick('A');report.checks.reverseSelection=latest.selectedMedia.find(i=>i.role==='first_frame').name==='A'&&latest.selectedMedia.find(i=>i.role==='last_frame').name==='B';
 await click('尾帧');flushSync(()=>latest.closeReferenceDialog());await settle();report.checks.cancelPreserves=latest.selectedMedia.find(i=>i.role==='last_frame').name==='B';
 await click('移除首帧');await click('首帧');await pick('C');await click('交换首尾帧');await click('发送');report.checks.actualRequest=report.requests[0].content.filter(i=>i.image_url).every(i=>i.image_url.url.endsWith(i.role==='first_frame'?'/B.png':'/C.png'));root.unmount();host.remove();return report;
};
`

const runBrowserAudit = async (): Promise<ModeAudit> => {
  const moduleId = 'virtual:hoodmagic-chat-frame-slot-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'chat-frame-slot-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-chat-frame-slot-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__chat-frame-slot-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__chat-frame-slot-audit',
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
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const mainSource = `
const { app, BrowserWindow } = require("electron");
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_CHAT_FRAME_SLOT_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_CHAT_FRAME_SLOT_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runChatModeAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Chat mode audit did not initialize: " + diagnostics.join(" | "));
  const result = await window.webContents.executeJavaScript("window.__runChatModeAudit()", true);
  process.stdout.write("HOODMAGIC_CHAT_FRAME_SLOT_AUDIT:" + JSON.stringify(result) + "\\n");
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
          HOODMAGIC_CHAT_FRAME_SLOT_AUDIT_URL: `http://127.0.0.1:${address.port}/__chat-frame-slot-audit`,
          HOODMAGIC_CHAT_FRAME_SLOT_AUDIT_USER_DATA: userDataPath,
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
    const marker = 'HOODMAGIC_CHAT_FRAME_SLOT_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Chat mode audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as ModeAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

it('selects explicit Chat frame slots and sends their exact roles after cancel, replace and swap', async () => {
  const report = await runBrowserAudit()
  expect(report.checks).toEqual({
    fixedSlots: true,
    reverseSelection: true,
    cancelPreserves: true,
    actualRequest: true,
  })
  expect(report.requests).toHaveLength(1)
}, 60_000)
