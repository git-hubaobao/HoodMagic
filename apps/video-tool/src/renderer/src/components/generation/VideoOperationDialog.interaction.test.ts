import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

type ModeAudit = {
  cancelled: boolean
  saved: boolean
  noAutoDialog: boolean
  isolated: boolean
  focusContained: boolean
  singleDuration: boolean
  popoverContained: boolean
  keyboardRestore: boolean
  invalidDuration: boolean
  parameterNoDuration: boolean
  secondaryAction: boolean
  toolsOnlyIcons: boolean
}
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const browserAuditModule = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {VideoOperationDialogHost} from '/src/renderer/src/components/generation/VideoOperationDialog.tsx';
import {VideoAdvancedEditor} from '/src/renderer/src/components/generation/VideoAdvancedEditor.tsx';
import {VideoParameterPicker} from '/src/renderer/src/components/generation/VideoParameterPicker.tsx';
import {VideoDurationPicker} from '/src/renderer/src/components/generation/VideoDurationPicker.tsx';
import {openVideoOperation} from '/src/renderer/src/components/generation/videoOperationModel.ts';
window.__runChatModeAudit=async()=>{
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const tick=()=>new Promise(r=>setTimeout(r,80));
 const draft={prompt:'Original',modelConfigId:'m',source:{kind:'asset',assetId:'a'},duration:5,resolution:'720p',outputFormat:'mp4',direction:'forward'};
 let savedDraft;let closed=0;const close=()=>{closed++;flushSync(()=>root.render(null))};
 const show=(context='A')=>flushSync(()=>root.render(h(VideoAdvancedEditor,{mode:'extend',draft,contextKey:context,onClose:close,onSave:d=>{savedDraft=d},chinese:false,outputFormats:['mp4','mov']})));
 flushSync(()=>root.render(h(VideoOperationDialogHost)));openVideoOperation({context:{surface:'chat',conversationId:'A'},operation:'edit',chinese:false});await tick();const noAutoDialog=!document.querySelector('[role=dialog]');
 const setText=async(value)=>{const input=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));await tick()};
 show();await tick();const tools=[...document.querySelectorAll('.video-advanced-editor__tool')];const toolsOnlyIcons=tools.length===6&&tools.every(button=>!button.textContent.trim()&&button.disabled&&button.title&&button.querySelector('svg'));const focusContained=document.querySelector('[role=dialog]').contains(document.activeElement);await setText('Cancelled edit');[...document.querySelectorAll('button')].find(b=>b.textContent==='Cancel').click();await tick();const cancelled=draft.prompt==='Original'&&!savedDraft&&closed===1;
 show();await tick();await setText('Saved edit');const select=document.querySelector('.select-menu-button');select.click();await tick();document.querySelector('[role=option][data-value=mov]').click();await tick();[...document.querySelectorAll('button')].find(b=>b.textContent==='Save').click();await tick();const saved=savedDraft?.prompt==='Saved edit'&&savedDraft.outputFormat==='mov'&&draft.prompt==='Original';
 show();await tick();show('B');await tick();const isolated=!document.querySelector('[role=dialog]');
 const capabilities={supportedRatios:['adaptive','16:9'],supportedResolutions:['720p'],durationMin:4,durationMax:30,inputRules:{operationRatioFollowsSource:{extend:true}}};let advancedRequested=false;const durationChanges=[];
 flushSync(()=>root.render(h('div',null,h(VideoDurationPicker,{duration:5,onChange:value=>durationChanges.push(value),capabilities,chinese:false}),h(VideoParameterPicker,{aspectRatio:'adaptive',resolution:'720p',duration:5,onChange:()=>{},operation:'extend',capabilities,chinese:false,secondaryContent:h('button',{onClick:()=>{advancedRequested=true}},'Advanced edit')}))));
 [...document.querySelectorAll('button')].find(b=>b.textContent==='5s').click();await tick();const singleDuration=document.querySelectorAll('input[type=range]').length===1;const box=document.querySelector('.video-parameter-popover').getBoundingClientRect();const popoverContained=box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight;
 const numeric=document.querySelector('input[type=number]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(numeric,'180');numeric.dispatchEvent(new Event('input',{bubbles:true}));await tick();const invalidDuration=numeric.getAttribute('aria-invalid')==='true'&&document.querySelector('[role=alert]').textContent.includes('180s')&&numeric.value==='180'&&durationChanges.length===0;
 numeric.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await tick();const keyboardRestore=!document.querySelector('.video-parameter-popover')&&document.activeElement.textContent==='5s';
 document.querySelector('button[aria-label="Video parameters"]').click();await tick();const parameterNoDuration=document.querySelectorAll('input[type=range]').length===0;
 const secondaryHiddenFromToolbar=!host.textContent.includes('Advanced edit');[...document.querySelectorAll('.video-parameter-popover button')].find(button=>button.textContent==='Advanced edit').click();const secondaryAction=secondaryHiddenFromToolbar&&advancedRequested;
 root.unmount();host.remove();return{toolsOnlyIcons,secondaryAction,cancelled,saved,noAutoDialog,isolated,focusContained,singleDuration,popoverContained,keyboardRestore,invalidDuration,parameterNoDuration};
};
`
const runBrowserAudit = async (): Promise<ModeAudit> => {
  const moduleId = 'virtual:hoodmagic-chat-mode-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'chat-mode-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-chat-mode-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__chat-mode-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__chat-mode-audit',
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
app.setPath("userData", process.env.HOODMAGIC_CHAT_MODE_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_CHAT_MODE_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runChatModeAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Chat mode audit did not initialize: " + diagnostics.join(" | "));
  const result = await window.webContents.executeJavaScript("window.__runChatModeAudit()", true);
  process.stdout.write("HOODMAGIC_CHAT_MODE_AUDIT:" + JSON.stringify(result) + "\\n");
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
          HOODMAGIC_CHAT_MODE_AUDIT_URL: `http://127.0.0.1:${address.port}/__chat-mode-audit`,
          HOODMAGIC_CHAT_MODE_AUDIT_USER_DATA: userDataPath,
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
    const marker = 'HOODMAGIC_CHAT_MODE_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Chat mode audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as ModeAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

it('opens advanced editing explicitly, saves only its working copy, cancels without mutation and invalidates changed contexts', async () => {
  const result = await runBrowserAudit()
  expect(result).toEqual({
    cancelled: true,
    saved: true,
    noAutoDialog: true,
    isolated: true,
    focusContained: true,
    singleDuration: true,
    popoverContained: true,
    keyboardRestore: true,
    invalidDuration: true,
    parameterNoDuration: true,
    secondaryAction: true,
    toolsOnlyIcons: true,
  })
}, 60000)
