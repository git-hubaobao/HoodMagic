import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'
import { describe, expect, it } from 'vitest'

type SettingsLoadAudit = Record<string, boolean>
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const browserAuditModule = `
import "/src/renderer/src/app-design-system.css";
import "/src/renderer/src/canvas.css";
import "/src/renderer/src/components/generation/video-composer.css";
import { MediaComposer, ComposerSubmit } from "/src/renderer/src/components/generation/MediaComposer.tsx";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { AudioGenerationComposerControls } from "/src/renderer/src/components/workflow/AudioGenerationComposerControls.tsx";
import { WorkflowNodeActionsProvider } from "/src/renderer/src/components/workflow/WorkflowNodes.tsx";
const wait=async()=>{await new Promise(resolve=>setTimeout(resolve,35));await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));};
const check=(condition,message)=>{if(!condition)throw new Error(message);};
window.__runAudioComposerAudit = async () => {
 const host=document.createElement('div');host.className='canvas-workbench';document.body.append(host);const root=createRoot(host);const audit={};let updates=[];let runs=0;
 const voices=Array.from({length:120},(_,index)=>({value:'voice-'+index,label:'原厂长音色名称 Very long voice label '+index}));
 const models=['speech','sound','music'].map(intent=>({id:intent,providerId:'fixture',model:'fixture-'+intent,label:'Very long official model name 超长模型名称 '+intent,audioIntent:intent,parameterSchemaId:'fixture',legacyDisplayBindings:[],parameterControls:[...(intent==='speech'?[{key:'voiceId',kind:'select',label:'Voice',defaultValue:'voice-109',options:voices}]:[]),{key:'format',kind:'select',label:'Format',defaultValue:'mp3',options:[{value:'mp3',label:'MP3'}]}]}));
 models.push({...models[0],id:'speech-compatible',model:'compatible',label:'Compatible speech'});
 models.push({...models[0],id:'speech-other',model:'other',label:'Other speech',parameterControls:[{key:'voiceId',kind:'select',label:'Voice',defaultValue:'different-default',options:[{value:'different-default',label:'Default'}]}]});
 const mount=(language,intent,width)=>{const node={id:'audio',type:'audio_generation',position:{x:0,y:0},data:{label:'Audio',prompt:'Prompt',modelConfigId:intent,model:'fixture-'+intent,providerId:'fixture',audioIntent:intent}};flushSync(()=>root.render(createElement(WorkflowNodeActionsProvider,{value:{language,workflow:{nodes:[node],edges:[]},runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set()}},createElement('div',{className:'canvas-node-composer','data-node-type':'audio_generation',style:{position:'fixed',left:8,bottom:12,width}},createElement(MediaComposer,{variant:'canvas',toolbarExtras:createElement('button',{className:'template-text-trigger template-text-trigger--canvas'},'提示词'),prompt:'Prompt',parameters:null,identity:createElement(AudioGenerationComposerControls,{node,disabled:false,actions:{modelOptions:models,onUpdate:(_,patch)=>updates.push(patch)}}),submit:createElement(ComposerSubmit,{onClick:()=>runs++,label:'Generate'})})))));};
 for(const language of ['zh','en']) for(const intent of ['speech','sound','music']) for(const width of [360,520,720]){
  mount(language,intent,width);await wait();
  const triggers=[...host.querySelectorAll('.workflow-compact-control .select-menu-button,.workflow-parameter-control__trigger,.media-composer__send')];const bounds=triggers.map(el=>el.getBoundingClientRect());

  audit[language+intent+width+'withinPanel']=bounds.every(rect=>rect.width>20 && rect.left>=8 && rect.right<=width+9);
  audit[language+intent+width+'templateReachable']=host.querySelector('.template-text-trigger').getBoundingClientRect().right<=width+9;
  audit[language+intent+width+'noOverlap']=bounds.every((rect,index)=>bounds.slice(0,index).every(other=>rect.left>=other.right-1 || rect.right<=other.left+1 || rect.top>=other.bottom-1 || rect.bottom<=other.top+1));
  host.querySelector('.media-composer__send').click();
 }
 audit.runRemainsClickable=runs===18;
 mount('zh','speech',360);await wait();const voice=host.querySelectorAll('.workflow-compact-control .select-menu-button')[2];voice.click();await wait();
 let selectedVoice;for(let attempt=0;attempt<60;attempt++){selectedVoice=document.querySelector('.select-menu-popover [aria-selected=true]');if(selectedVoice)break;await wait()}check(selectedVoice,'Selected voice must mount before measuring its current-item visibility');const selectedRect=selectedVoice.getBoundingClientRect();const initialMenuRect=selectedVoice.closest('[role=listbox]').getBoundingClientRect();audit.largeCatalogCurrentVoiceVisible=selectedRect.top>=initialMenuRect.top-1 && selectedRect.bottom<=initialMenuRect.bottom+1;
 const search=document.querySelector('.select-menu-search');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'39');flushSync(()=>search.dispatchEvent(new Event('input',{bubbles:true})));await wait();
 const menu=document.querySelector('.select-menu-popover');const rect=menu.getBoundingClientRect();audit.voiceSearchFilters=menu.querySelectorAll('[role=option]').length===1;audit.menuStaysInViewport=rect.left>=0 && rect.right<=innerWidth && rect.top>=0 && rect.bottom<=innerHeight;
 search.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));audit.voiceKeyboardFocus=document.activeElement.getAttribute('role')==='option';const focusedVoice=document.activeElement;focusedVoice.click();await wait();audit.voiceSelection=updates.at(-1).parameterState.values.voiceId==='voice-39';audit.voiceMenuPersistsAfterSelection=menu.isConnected&&voice.getAttribute('aria-expanded')==='true';audit.voiceOptionFocusRetained=document.activeElement===focusedVoice;
 focusedVoice.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await wait();audit.voiceEscapeClosesAndRestoresTrigger=!document.querySelector('.select-menu-popover')&&document.activeElement===voice;
 host.querySelector('.workflow-parameter-control__trigger').click();await wait();audit.noDuplicateVoice=!document.querySelector('.audio-parameter-fields select[aria-label="音色"]') && !host.querySelector('.workflow-parameter-control__trigger').textContent.includes('voice');
 document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await wait();audit.escapeClosesParameters=!document.querySelector('.workflow-parameter-panel--portal');
 const modelTrigger=host.querySelectorAll('.workflow-compact-control .select-menu-button')[1];modelTrigger.click();await wait();const compatible=document.querySelector('[role=option][aria-label="Compatible speech"]');check(compatible,'Compatible speech option is missing');compatible.focus({preventScroll:true});compatible.click();await wait();audit.compatibleModelKeepsVoice=updates.at(-1).parameterState.values.voiceId==='voice-109';audit.modelMenuPersistsAfterFirstSelection=!!document.querySelector('.select-menu-popover')&&modelTrigger.getAttribute('aria-expanded')==='true';audit.compatibleOptionFocusRetained=document.activeElement===compatible;
 // Value selection keeps the menu open; do not toggle its trigger between choices.
 const other=document.querySelector('[role=option][aria-label="Other speech"]');check(other,'Other speech must remain available for continuous model selection: '+JSON.stringify({firstSelectionOpen:audit.modelMenuPersistsAfterFirstSelection,firstSelectionFocus:audit.compatibleOptionFocusRetained,menuOpen:!!document.querySelector('.select-menu-popover'),triggerExpanded:modelTrigger.getAttribute('aria-expanded')}));other.focus({preventScroll:true});other.click();await wait();audit.incompatibleModelUsesDefault=updates.at(-1).parameterState.values.voiceId==='different-default';audit.incompatibleVoiceAnnouncement=host.querySelector('.audio-voice-change-notice').textContent.includes('默认音色');audit.modelMenuPersistsAfterSecondSelection=!!document.querySelector('.select-menu-popover')&&modelTrigger.getAttribute('aria-expanded')==='true';audit.otherOptionFocusRetained=document.activeElement===other;
 other.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await wait();audit.modelEscapeClosesAndRestoresTrigger=!document.querySelector('.select-menu-popover')&&document.activeElement===modelTrigger;
 mount('en','speech',520);await wait();return audit;
};
`

const runBrowserAudit = async (): Promise<SettingsLoadAudit> => {
  const moduleId = 'virtual:hoodmagic-audio-composer-layout-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'audio-composer-layout-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    resolve: { dedupe: ['react', 'react-dom'] },
    optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'] },
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-audio-composer-layout-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__audio-composer-layout-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__audio-composer-layout-audit',
              `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
            )
            response.statusCode = 200
            response.setHeader('Content-Type', 'text/html; charset=utf-8')
            response.end(html)
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
  })
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const mainSource = `
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs/promises");
const path = require("node:path");
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_AUDIO_COMPOSER_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: true, width: 1264, height: 781, webPreferences: { backgroundThrottling: false } });
  window.webContents.setBackgroundThrottling(false);
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_AUDIO_COMPOSER_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript(
      "typeof window.__runAudioComposerAudit",
      true,
    );
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") {
    throw new Error("Settings load audit did not initialize: " + diagnostics.join(" | "));
  }
  const result = {};
  for (const [width,height,zoom] of [[1264,781,1],[1024,720,1.25]]) {
    window.setSize(width,height);
    window.webContents.setZoomFactor(zoom);
    const audit=await window.webContents.executeJavaScript("window.__runAudioComposerAudit()",true).catch(error => { throw new Error(String(error) + diagnostics.join(" | ")); });
    for(const [key,value] of Object.entries(audit)) result[width+"x"+height+"@"+zoom+":"+key]=value;
    const screenshot=await window.webContents.capturePage();
    await fs.writeFile(path.join(process.env.HOODMAGIC_AUDIO_COMPOSER_EVIDENCE, "audio-controls-"+width+"-"+zoom+".png"), screenshot.toPNG());
    await window.webContents.executeJavaScript("document.querySelectorAll('.canvas-workbench').forEach(el=>el.remove())",true);
  }
  process.stdout.write("HOODMAGIC_AUDIO_COMPOSER_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + "\\n");
  app.exit(1);
});
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    const evidenceDirectory = join(appRoot, '..', '..', 'output', 'audio-service-repair', 'ui')
    await mkdir(evidenceDirectory, { recursive: true })
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Settings load audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_AUDIO_COMPOSER_EVIDENCE: evidenceDirectory,
          HOODMAGIC_AUDIO_COMPOSER_AUDIT_URL: `http://127.0.0.1:${address.port}/__audio-composer-layout-audit`,
          HOODMAGIC_AUDIO_COMPOSER_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Settings load audit timed out: ${stderr}`))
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
        else reject(new Error(`Settings load audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_AUDIO_COMPOSER_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Settings load audit result missing: ${output}`)
    const audit = JSON.parse(line.slice(marker.length)) as SettingsLoadAudit
    await writeFile(join(evidenceDirectory, 'audio-controls-audit.json'), JSON.stringify(audit, null, 2), 'utf8')
    return audit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('Audio composer rendered compact controls', () => {
  it('wraps all modes and long labels without overlap or clipping and supports searchable keyboard voice selection', async () => {
    const audit = await runBrowserAudit()
    for (const [scenario, passed] of Object.entries(audit)) expect(passed, scenario).toBe(true)
    expect(Object.keys(audit).length).toBeGreaterThanOrEqual(40)
  }, 60_000)
})
