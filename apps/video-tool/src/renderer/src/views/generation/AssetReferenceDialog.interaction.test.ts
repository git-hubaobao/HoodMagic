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
import{AssetReferenceDialog}from'/src/renderer/src/views/generation/AssetReferenceDialog.tsx';
import{getCopy}from'/src/renderer/src/i18n/index.ts';
import '/src/renderer/src/styles/renderer.css';
window.__runChatModeAudit=async()=>{
 const report={checks:{},requests:[]};const host=document.createElement('div');document.body.append(host);const root=createRoot(host);let latest;
 const Harness=()=>{const[tab,setTab]=useState('library');const[role,setRole]=useState('first_frame');const[open,setOpen]=useState(true);const[mode,setMode]=useState('first_last_frame');const intent=useRef({role:'first_frame',context:'chat:video:first_last_frame:model',epoch:1,alive:true});const initialFocus=useRef(null);const input=useRef(null);const trigger=useRef(null);latest={mentionInitialFocusRef:initialFocus,mentionDialogTriggerRef:trigger,closeReferenceDialog:()=>setOpen(false),mentionOpen:open,text:getCopy('zh').generate,language:'zh',mentionTab:tab,setMentionTab:setTab,setAssetSearch:()=>{},assetSearch:'',referenceAssets:[],addAsset:()=>{},uploadingLocal:false,uploadFilesToAssetLibrary:async()=>{},localAssetInputRef:input,videoGenerationMode:mode,frameSelectionRef:intent,captureVideoReferenceSelection:()=>({...intent.current}),selectFrameTarget:next=>{intent.current={...intent.current,role:next,epoch:intent.current.epoch+1};setRole(next)},setMode};return h(AssetReferenceDialog,{controller:latest})};
 const settle=()=>new Promise(r=>setTimeout(r,40));const click=async(label)=>{const target=[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label||b.textContent.trim()===label);if(!target)throw Error('missing '+label);flushSync(()=>target.click());await settle()};
 flushSync(()=>root.render(h(Harness)));await settle();
 const groups=()=>[...document.querySelectorAll('.asset-reference-tabs')];const boxes=groups().map(el=>el.getBoundingClientRect());report.checks.sameRow=boxes.length===2&&Math.abs(boxes[0].top-boxes[1].top)<=1;
 report.checks.namedIndependentGroups=groups().every(el=>(el.tagName==='FIELDSET'||el.getAttribute('role')==='group')&&!!el.getAttribute('aria-label'));
 await click('尾帧');await click(getCopy('zh').generate.localFiles);report.checks.localKeepsTail=latest.frameSelectionRef.current.role==='last_frame'&&latest.mentionTab==='local';await click(getCopy('zh').generate.assetLibrary);report.checks.libraryKeepsTail=latest.frameSelectionRef.current.role==='last_frame'&&latest.mentionTab==='library';
 report.checks.independentSelection=groups().every(el=>el.querySelectorAll('button[aria-pressed="true"]').length===1);
 flushSync(()=>latest.setMode('first_frame'));await settle();report.checks.singleFrameOnly=groups()[0].querySelectorAll('button').length===1;
 flushSync(()=>latest.setMode('reference'));await settle();report.checks.referenceOnlySource=groups().length===1;
 root.unmount();host.remove();return report;
};
`

const runBrowserAudit = async (): Promise<ModeAudit> => {
  const moduleId = 'virtual:hoodmagic-asset-reference-toolbar-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'asset-reference-toolbar-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-asset-reference-toolbar-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__asset-reference-toolbar-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__asset-reference-toolbar-audit',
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
app.setPath("userData", process.env.HOODMAGIC_ASSET_REFERENCE_TOOLBAR_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_ASSET_REFERENCE_TOOLBAR_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runChatModeAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Asset reference toolbar audit did not initialize: " + diagnostics.join(" | "));
  const result = await window.webContents.executeJavaScript("window.__runChatModeAudit()", true);
  process.stdout.write("HOODMAGIC_ASSET_REFERENCE_TOOLBAR_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Asset reference toolbar audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_ASSET_REFERENCE_TOOLBAR_AUDIT_URL: `http://127.0.0.1:${address.port}/__asset-reference-toolbar-audit`,
          HOODMAGIC_ASSET_REFERENCE_TOOLBAR_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Asset reference toolbar audit timed out: ${stderr}`))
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
        else reject(new Error(`Asset reference toolbar audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_ASSET_REFERENCE_TOOLBAR_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Asset reference toolbar audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as ModeAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

it('keeps frame target and material source independently selected on one compact row', async () => {
  const report = await runBrowserAudit()
  expect(report.checks).toEqual({
    sameRow: true,
    namedIndependentGroups: true,
    localKeepsTail: true,
    libraryKeepsTail: true,
    independentSelection: true,
    singleFrameOnly: true,
    referenceOnlySource: true,
  })
}, 60_000)
