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
import "/src/renderer/src/styles/renderer.css";
import "/src/renderer/src/management.css";
import "/src/renderer/src/app-design-system.css";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { MediaCatalogSettings } from "/src/renderer/src/components/settings/MediaCatalogSettings.tsx";
window.__auditErrors=[];
window.addEventListener('error',event=>window.__auditErrors.push(String(event.error?.stack??event.message)));
window.addEventListener('unhandledrejection',event=>window.__auditErrors.push(String(event.reason?.stack??event.reason)));
const waitFor = async (predicate, description) => { for(let attempt=0;attempt<2000;attempt++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}throw new Error('Timed out: '+description); };
const click = element => { if(!element)throw new Error('Missing element: '+document.body.innerText);flushSync(()=>element.click()); };
const fill = (input,value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);flushSync(()=>input.dispatchEvent(new Event('input',{bubbles:true}))); };
window.__runMediaCatalogSettingsLoadAudit = async () => {
 const host=document.createElement('div');host.className='settings-modal';document.body.append(host);const root=createRoot(host);
 const requests=[];let providers=[];let models=[];const editorValues=new Map();
 const definition={id:'volcengine',displayNameKey:'provider.volcengine.label',vendorGroupId:'volcengine',vendorGroupLabelKey:'provider.volcengine.label',classification:'official',officialUrlPreset:'https://ark.cn-beijing.volces.com/api/v3',mediaKinds:['text','image','video','audio'],setupFields:[{key:'baseUrl',labelKey:'endpoint.baseUrl',control:'text',required:true},{key:'apiKey',labelKey:'credential.apiKey',control:'secret_text',required:true}],connectionScopes:[{id:'volcengine.ark-language-image-video',labelKey:'provider.connection.volcengineArk',mediaKinds:['text','image','video'],officialUrlPreset:'https://ark.cn-beijing.volces.com/api/v3'},{id:'volcengine.seed-audio',labelKey:'provider.connection.volcengineSeedAudio',mediaKinds:['audio'],officialUrlPreset:'https://openspeech.bytedance.com'}]};
 const api={
 listProviderInstallationDefinitions:async()=>({registryFingerprint:'revision',definitions:[definition],setupTemplates:[{id:'volcengine',officialUrlPreset:definition.officialUrlPreset}],protocolOptions:[]}),
 listProviderInstallations:async()=>providers,listManagedProviderModels:async()=>models,
 getProviderInstallationEditorData:async({providerInstallationId:id})=>({id,displayName:id,editableValues:editorValues.get(id),fieldStatuses:providers.find(p=>p.id===id).fieldStatuses}),
 upsertProviderInstallation:async request=>{requests.push(request);const seed=request.providerInstallationId==='seed'||request.connectionScope==='volcengine.seed-audio';const provider={id:seed?'seed':'ark',providerDefinitionId:'volcengine',connectionKind:'official',vendorGroupId:'volcengine',displayName:seed?'Seed Audio':'Ark',enabled:true,mediaKinds:seed?['audio']:['text','image','video'],modelCount:0,fieldStatuses:[{key:'apiKey',configured:true},{key:'baseUrl',configured:true}],configurationStatus:{state:'ready'}};providers=[...providers.filter(p=>p.id!==provider.id),provider];editorValues.set(provider.id,{baseUrl:request.url});return provider;},
 previewProviderModels:async({providerInstallationId:id})=>({providerInstallationId:id,previewToken:'preview',state:'succeeded',items:id==='seed'?[{id:'seed-model',upstreamModel:'seed-audio-1.0',displayName:'Seed Audio 1.0',mediaKind:'audio',supportState:'supported',catalogSource:'builtin',alreadyAdded:models.length>0}]:[{id:'ark-model',upstreamModel:'doubao-seedance',displayName:'Seedance',mediaKind:'video',supportState:'supported',catalogSource:'builtin',alreadyAdded:false}],reasonCodes:[],completedAt:'2026-09-22'}),
 cancelProviderModelPreview:async()=>{},
 addSelectedProviderModels:async request=>{requests.push(request);models=[{id:'seed-model',providerInstallationId:'seed',displayName:'Seed Audio 1.0',upstreamModel:'seed-audio-1.0',mediaKind:'audio',enabled:true,isDefault:false,supportState:'supported',catalogSource:'builtin',lifecycle:'managed',availability:'available',runtimeReadiness:'ready'}];return {addedCount:1,models};},
 setDefaultManagedProviderModel:async request=>{requests.push(request);models=models.map(m=>({...m,isDefault:m.id===request.modelConfigId}));},
 };
 const mount=language=>flushSync(()=>root.render(createElement(MediaCatalogSettings,{api,language,section:'providers',onError:()=>{},onToast:()=>{}})));
 const button=(text,scope=host)=>[...scope.querySelectorAll('button')].find(e=>e.textContent.trim()===text);
 const dialog=()=>document.querySelector('[role=dialog]');
 const selectOption=option=>{if(!option)throw new Error('Missing selection option: '+document.body.innerText);option.focus();click(option);flushSync(()=>option.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));};
 const choose=(scope,label)=>{const trigger=scope.querySelector('button[aria-label="选择服务"]')??scope.querySelector('button[aria-label="Select service"]');click(trigger);selectOption([...document.querySelectorAll('[role=option]')].find(e=>e.textContent.includes(label)));if(trigger.getAttribute('aria-expanded')!=='false')throw new Error('Escape did not close the service choices');};
 const capture=async(name)=>{if(!window.__seedCaptureEnabled)return;if([...document.querySelectorAll('input[name=apiKey]')].some(input=>input.type!=='password'))throw new Error('Unmasked key');window.__seedCaptureDone=false;console.log('SEED_CAPTURE:'+name);await waitFor(()=>window.__seedCaptureDone,'capture');};
 const audit={};mount('zh');await waitFor(()=>host.querySelector('input[name=apiKey]'),'initial');
 const scopeButton=host.querySelector('button[aria-label="选择服务"]');audit.serviceAboveCredentials=!!scopeButton && scopeButton.getBoundingClientRect().top<host.querySelector('input[name=apiKey]').getBoundingClientRect().top;
 fill(host.querySelector('input[name=apiKey]'),'synthetic-ark-draft');choose(host,'Seed Audio');
 audit.seedDefaultUrl=host.querySelector('input[name=baseUrl]').value==='https://openspeech.bytedance.com';audit.noArkKeyCopied=host.querySelector('input[name=apiKey]').value==='';await capture('seed-settings-zh');
 fill(host.querySelector('input[name=apiKey]'),'synthetic-seed-draft');choose(host,'Ark');audit.initialArkDraftRestored=host.querySelector('input[name=apiKey]').value==='synthetic-ark-draft';fill(host.querySelector('input[name=apiKey]'),'synthetic-ark-explicit');choose(host,'Seed Audio');audit.seedDraftRestored=host.querySelector('input[name=apiKey]').value==='synthetic-seed-draft';choose(host,'Ark');audit.arkDraftRestored=host.querySelector('input[name=apiKey]').value==='synthetic-ark-explicit';
 host.querySelector('form').requestSubmit();await waitFor(()=>providers.length===1 && button('拉取模型'),'Ark saved');
 click(button('拉取模型'));await waitFor(()=>dialog()?.querySelector('button[aria-label="媒体类型"]'),'preview');click(dialog().querySelector('button[aria-label="媒体类型"]'));selectOption([...document.querySelectorAll('[role=option]')].find(e=>e.textContent.trim()==='音频'));
 audit.arkAudioEmptyExplained=dialog().textContent.includes('当前连接为 Ark')&&!!button('配置音频服务',dialog());click(button('配置音频服务',dialog()));await waitFor(()=>dialog()?.querySelector('input[name=baseUrl]'),'Seed form');
 audit.entryPreselectsSeed=dialog().querySelector('input[name=baseUrl]').value==='https://openspeech.bytedance.com'&&dialog().querySelector('input[name=apiKey]').value==='';
 fill(dialog().querySelector('input[name=apiKey]'),'synthetic-seed-saved');dialog().querySelector('form').requestSubmit();await waitFor(()=>providers.length===2&&!dialog(),'Seed saved');
 audit.independentInstallation=requests[1].connectionScope==='volcengine.seed-audio'&&!requests[1].providerInstallationId&&!requests[1].addService&&editorValues.get('ark').baseUrl==='https://ark.cn-beijing.volces.com/api/v3';
 click(button('拉取模型'));await waitFor(()=>dialog()?.textContent.includes('Seed Audio 1.0'),'seed preview');audit.previewOnly=models.length===0&&dialog().textContent.includes('内置目录');click(dialog().querySelector('input[type=checkbox][aria-label]'));click(button('添加所选模型',dialog()));await waitFor(()=>models.length===1&&!dialog(),'selection added');
 audit.selectedOnly=requests[2].selectedModelIds.join(',')==='seed-model';
 await waitFor(()=>host.querySelector('button[aria-label="设为默认模型"]'),'default action');click(host.querySelector('button[aria-label="设为默认模型"]'));await waitFor(()=>models[0].isDefault,'default saved');audit.defaultSelected=requests[3].mediaKind==='audio'&&requests[3].modelConfigId==='seed-model';
 fill(host.querySelector('input[name=apiKey]'),'synthetic-seed-rotated');host.querySelector('form').requestSubmit();await waitFor(()=>requests.length===5,'Seed rotation');audit.seedEditRetainsScope=!requests[4].connectionScope&&requests[4].providerInstallationId==='seed';
 mount('en');await waitFor(()=>button('Fetch models'),'English').catch(error=>{throw new Error(error.message+'; buttons='+[...host.querySelectorAll('button')].map(element=>element.textContent.trim()).join('|')+'; text='+host.textContent.slice(0,600)+'; errors='+JSON.stringify(window.__auditErrors));});audit.englishNoChineseService=host.textContent.includes('Seed Audio');
 if(window.__seedCaptureEnabled){click(button('Ark'));await waitFor(()=>button('Configure Seed Audio service'),'English Ark');click(button('Fetch models'));await waitFor(()=>dialog()?.querySelector('button[aria-label="Media type"]'),'English preview');click(dialog().querySelector('button[aria-label="Media type"]'));selectOption([...document.querySelectorAll('[role=option]')].find(e=>e.textContent.trim()==='Audio'));await capture('seed-settings-en');}
 root.unmount();host.remove();return audit;
};
`
const runBrowserAudit = async (): Promise<SettingsLoadAudit> => {
  const moduleId = 'virtual:hoodmagic-seed-audio-settings-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'seed-audio-settings-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-seed-audio-settings-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__seed-audio-settings-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__seed-audio-settings-audit',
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
app.setPath("userData", process.env.HOODMAGIC_SETTINGS_LOAD_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width:1264, height:780, useContentSize:true, webPreferences:{offscreen:true,backgroundThrottling:false} });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_SETTINGS_LOAD_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript(
      "typeof window.__runMediaCatalogSettingsLoadAudit",
      true,
    );
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") {
    throw new Error("Settings load audit did not initialize: " + diagnostics.join(" | "));
  }
  if(process.env.HOODMAGIC_SEED_CAPTURE_DIR){
    await fs.mkdir(process.env.HOODMAGIC_SEED_CAPTURE_DIR,{recursive:true});
    await window.webContents.executeJavaScript("window.__seedCaptureEnabled=true;document.documentElement.dataset.theme='dark';document.body.style.cssText='margin:0;padding:28px;background:#171819';");
    window.webContents.on('console-message',async(details)=>{if(!details.message.startsWith('SEED_CAPTURE:'))return;const name=details.message.slice(13);window.webContents.invalidate();await new Promise(resolve=>setTimeout(resolve,300));const image=await window.webContents.capturePage({stayHidden:true,stayAwake:true});await fs.writeFile(path.join(process.env.HOODMAGIC_SEED_CAPTURE_DIR,name+'.png'),image.toPNG());await window.webContents.executeJavaScript('window.__seedCaptureDone=true');});
  }
  const result = await window.webContents.executeJavaScript(
    "window.__runMediaCatalogSettingsLoadAudit()",
    true,
  );
  process.stdout.write("HOODMAGIC_SETTINGS_LOAD_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + "\\n");
  app.exit(1);
});
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Settings load audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_SETTINGS_LOAD_AUDIT_URL: `http://127.0.0.1:${address.port}/__seed-audio-settings-audit`,
          HOODMAGIC_SETTINGS_LOAD_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Settings load audit timed out: ${stderr}`))
      }, 45_000)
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
    const marker = 'HOODMAGIC_SETTINGS_LOAD_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Settings load audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as SettingsLoadAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('Seed Audio service settings', () => {
  it('separates service drafts, exposes Ark audio entry and keeps preview/select distinct in Electron DOM', async () => {
    const audit = await runBrowserAudit()
    for (const [scenario, passed] of Object.entries(audit)) expect(passed, scenario).toBe(true)
    expect(Object.keys(audit).length).toBeGreaterThanOrEqual(10)
  }, 60_000)
})
