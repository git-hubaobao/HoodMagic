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
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { CanvasPortCreateMenu } from "/src/renderer/src/components/workflow/CanvasPortCreateMenu.tsx";
import { portCreateOptionsFor,portCreateDisabledReasonsFor } from "/src/renderer/src/workflow/canvasCommandModel.ts";
import { getCopy } from "/src/renderer/src/i18n/index.ts";
const wait=()=>new Promise(resolve=>setTimeout(resolve,35));
window.__runCanvasAudioPortsAudit = async () => {
 const host=document.createElement('div');host.className='canvas-workbench';host.style.cssText='position:fixed;inset:0';document.body.append(host);const root=createRoot(host);const audit={};let selected=[];let closed=0;
 const policy={acceptedMedia:['audio','image'],maxByMedia:{audio:3,image:1},maxBytesPerReference:10485760,maxAudioDurationSeconds:30,imageMimeTypes:['image/png'],audioFormats:['wav'],allowsMixedMedia:false};
 const catalog={schemaVersion:1,models:[{modelConfigId:'seed',mediaKind:'audio',display:{groupLabel:'Fixture',modelLabel:'Seed Audio'},readiness:'ready',surfaces:{canvas:'ready',chat:'not_applicable'},capabilities:{audioIntent:'speech',referencePolicy:policy}},{modelConfigId:'speech',mediaKind:'audio',display:{groupLabel:'Fixture',modelLabel:'Speech'},readiness:'ready',surfaces:{canvas:'ready',chat:'not_applicable'},capabilities:{audioIntent:'speech'}}],defaults:{audio:'speech'},retiredModels:[]};
 const seed={id:'seed-node',type:'audio_generation',position:{x:0,y:0},data:{modelConfigId:'seed',audioIntent:'speech'}};
 const speech={...seed,id:'speech-node',data:{modelConfigId:'speech',audioIntent:'speech'}};
 const image={id:'image',type:'image_asset',position:{x:0,y:0},data:{}};
 const audio={id:'audio',type:'audio_asset',position:{x:0,y:0},data:{}};
 const cases=[['seed-target',seed,'target',['text','audio','image']],['speech-target',speech,'target',['text']],['audio-source',audio,'source',['video','audio']],['image-source',image,'source',['image','image_editor','video','text']]];
 for(const language of ['zh','en']) for(const [name,node,handleType,expected] of cases){
  const options=portCreateOptionsFor(node,handleType,{catalog,workflow:{nodes:[seed,speech,image,audio],edges:[]}});
  const state={originNodeId:node.id,handleType,clientPoint:{x:innerWidth-8,y:innerHeight-8},flowPoint:{x:300,y:300}};
  const disabledReasons=portCreateDisabledReasonsFor(node,handleType,{catalog},language);
  flushSync(()=>root.render(createElement(CanvasPortCreateMenu,{language,options,disabledReasons,state,stageElement:host,onSelect:kind=>selected.push(kind),onClose:()=>closed++})));await wait();
  const buttons=[...host.querySelectorAll('[role=menuitem]')];const labels=expected.map(kind=>getCopy(language).canvas.portCreateOptions[kind].label);
  audit[language+name+'capabilityOptions']=JSON.stringify(options)===JSON.stringify(expected);
  audit[language+name+'localizedLabels']=buttons.map(button=>button.querySelector('strong').textContent).join('|')===labels.join('|');
  const before=selected.length;for(const button of buttons) button.click();audit[language+name+'clickDispatch']=selected.slice(before).join('|')===expected.filter(kind=>!disabledReasons[kind]).join('|');
  if(name==='image-source')audit[language+'imageTextDisabledReason']=buttons.at(-1).disabled&&buttons.at(-1).title===disabledReasons.text;
  const bounds=host.querySelector('[role=menu]').getBoundingClientRect();audit[language+name+'edgePosition']=bounds.top>=0&&bounds.left>=0&&bounds.bottom<=innerHeight&&bounds.right<=innerWidth;
 }
 const context={catalog,workflow:{nodes:[seed,audio,image],edges:[{sourceNodeId:'audio',targetNodeId:seed.id,sourceHandle:'audio',targetHandle:'referenceAudios'}]}};
 const options=portCreateOptionsFor(seed,'target',context);audit.excludesImageAfterAudioReference=options.join('|')==='text|audio';
 context.workflow.edges=Array.from({length:3},()=>({sourceNodeId:'audio',targetNodeId:seed.id,sourceHandle:'audio',targetHandle:'referenceAudios'}));audit.referenceLimitHidesAdditional=portCreateOptionsFor(seed,'target',context).join('|')==='text';
 audit.noCatalogNoInventedReference=portCreateOptionsFor(seed,'target',{catalog:{...catalog,models:[]}}).join('|')==='text';
 document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));audit.escapeCloses=closed===1;
 return audit;
};
`

const runBrowserAudit = async (): Promise<SettingsLoadAudit> => {
  const moduleId = 'virtual:hoodmagic-canvas-audio-ports-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'canvas-audio-ports-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-canvas-audio-ports-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__canvas-audio-ports-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__canvas-audio-ports-audit',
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
const fs = require("node:fs/promises");
const path = require("node:path");
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_CANVAS_AUDIO_PORTS_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: true, width: 1264, height: 781, webPreferences: { backgroundThrottling: false } });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_CANVAS_AUDIO_PORTS_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript(
      "typeof window.__runCanvasAudioPortsAudit",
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
    const audit=await window.webContents.executeJavaScript("window.__runCanvasAudioPortsAudit()",true).catch(error => { throw new Error(String(error) + diagnostics.join(" | ")); });
    for(const [key,value] of Object.entries(audit)) result[width+"x"+height+"@"+zoom+":"+key]=value;
    // Windows Viz can briefly reject a capture while concurrent Electron windows resize.
    // Retry only that transport error; behavioral assertions and missing images still fail.
    let screenshot;
    for(let attempt=0;attempt<3;attempt++) {
      try { screenshot=await window.webContents.capturePage(); break; }
      catch(error) { if(attempt===2 || !String(error).includes('UnknownVizError')) throw error; await new Promise(resolve=>setTimeout(resolve,100)); }
    }
    if(!screenshot || screenshot.isEmpty()) throw new Error('Audio port screenshot unavailable');
    await fs.writeFile(path.join(process.env.HOODMAGIC_CANVAS_AUDIO_PORTS_EVIDENCE, "audio-ports-"+width+"-"+zoom+".png"), screenshot.toPNG());
    await window.webContents.executeJavaScript("document.querySelectorAll('.canvas-workbench').forEach(el=>el.remove())",true);
  }
  process.stdout.write("HOODMAGIC_CANVAS_AUDIO_PORTS_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + "\\n");
  app.exit(1);
});
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    const evidenceDirectory = join(appRoot, '..', '..', 'output', 'audio-speech-music-optimization', 'ports-ui')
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
          HOODMAGIC_CANVAS_AUDIO_PORTS_EVIDENCE: evidenceDirectory,
          HOODMAGIC_CANVAS_AUDIO_PORTS_AUDIT_URL: `http://127.0.0.1:${address.port}/__canvas-audio-ports-audit`,
          HOODMAGIC_CANVAS_AUDIO_PORTS_AUDIT_USER_DATA: userDataPath,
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
    const marker = 'HOODMAGIC_CANVAS_AUDIO_PORTS_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Settings load audit result missing: ${output}`)
    const audit = JSON.parse(line.slice(marker.length)) as SettingsLoadAudit
    await writeFile(join(evidenceDirectory, 'audio-ports-audit.json'), JSON.stringify(audit, null, 2), 'utf8')
    return audit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('Canvas audio port menu browser interaction', () => {
  it('renders capability-bound source and target options and dispatches their localized actions', async () => {
    const audit = await runBrowserAudit()
    for (const [scenario, passed] of Object.entries(audit)) expect(passed, scenario).toBe(true)
    expect(Object.keys(audit).length).toBeGreaterThanOrEqual(60)
  }, 60_000)
})
