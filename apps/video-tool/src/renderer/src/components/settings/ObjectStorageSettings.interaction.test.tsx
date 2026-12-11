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
import '/src/renderer/src/styles/renderer.css';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { ObjectStorageSettings } from '/src/renderer/src/components/settings/ObjectStorageSettings.tsx';
const waitFor = async (predicate) => { for(let n=0;n<200;n++){ if(predicate())return; await new Promise(r=>setTimeout(r,10)); } throw new Error('storage UI wait timed out'); };
window.__runObjectStorageSettingsAudit = async () => {
 const host=document.createElement('div'); document.body.append(host); const root=createRoot(host);
 const base={enabled:true,vendor:'aliyun-oss',authMode:'long_term_key',region:'oss-cn-beijing',endpoint:'oss-cn-beijing.aliyuncs.com',bucket:'first',generatePublicUrl:true,credentialRefreshBeforeExpireSeconds:60,autoCreateSeedanceAsset:false,autoPollAssetActive:false};
 let connections=[{...base,connectionId:'first',name:'First'},{...base,vendor:'volcengine-tos',connectionId:'second',name:'Second',bucket:'second',endpoint:'tos-cn-beijing.volces.com',region:'cn-beijing'}]; let currentDefault=connections[0];
 const calls={save:[],test:[],archive:[],defaults:[],seedance:[]}; const errors=[]; const toasts=[];
 const api={listObjectStorageConnections:async()=>connections,getObjectStorageConfig:async()=>currentDefault,getSeedanceAssetRegistration:async()=>{calls.seedance.push('read');throw new Error('Retired registration API must not be called')},saveSeedanceAssetRegistration:async()=>{calls.seedance.push('write');throw new Error('Retired registration API must not be called')},saveObjectStorageConnection:async c=>{calls.save.push(c);const saved={...c,connectionId:c.connectionId??'third'};connections=[...connections.filter(x=>x.connectionId!==saved.connectionId),saved];return saved},testObjectStorageConnection:async c=>{calls.test.push(c);return {ok:true,message:'Read only'}},setDefaultObjectStorageConnection:async id=>{calls.defaults.push(id);currentDefault=connections.find(x=>x.connectionId===id);return currentDefault},archiveObjectStorageConnection:async id=>{calls.archive.push(id);connections=connections.map(x=>x.connectionId===id?{...x,archived:true}:x);return connections}};
 const mount=()=>flushSync(()=>root.render(createElement(ObjectStorageSettings,{api,initialConfig:currentDefault,language:'zh',onSaved:c=>{currentDefault=c},onToast:e=>toasts.push(e),onError:e=>errors.push(e)})));
 const button=text=>[...host.querySelectorAll('button')].find(x=>x.textContent.trim()===text);
 const click=text=>{const node=button(text);if(!node)throw new Error('Missing '+text);flushSync(()=>node.click())};
 mount(); await waitFor(()=>button('Second')); click('Second');
 const secondDisplayed=host.textContent.includes('火山');
 click('测试连接'); await waitFor(()=>calls.test.length===1); await waitFor(()=>!button('测试连接').disabled);
 const draftTestDoesNotSave=calls.save.length===0&&calls.test[0].connectionId==='second';
 const safeLocalizedTestResult=toasts.length===0&&!host.textContent.includes('只读连接检查成功')&&!host.textContent.includes('Read only');
 click('设为默认上传连接');await waitFor(()=>calls.defaults.length===1);await waitFor(()=>!button('设为默认上传连接').disabled);
 const selectedDefault=calls.defaults[0]==='second';
 click('删除连接（保留历史访问）');await waitFor(()=>calls.archive.length===1);await waitFor(()=>!button('新增连接').disabled);
 const deletionRetainsHistory=connections.some(x=>x.connectionId==='second'&&x.archived)&&!button('Second');
 click('新增连接');const nameInput=[...host.querySelectorAll('label')].find(x=>x.textContent.includes('连接名称')).querySelector('input');
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(nameInput,'Third');flushSync(()=>nameInput.dispatchEvent(new Event('input',{bubbles:true})));
 const saveButton=host.querySelector('.panel-heading button');flushSync(()=>saveButton.click());await waitFor(()=>calls.save.length===1);
 const newIdentity=calls.save[0].connectionId===undefined&&calls.save[0].name==='Third'&&!calls.save[0].accessKeySecret;
 const noRetiredRegistrationControls=!host.querySelector('.seedance-registration-panel')&&!button('保存注册设置')&&!host.querySelector('.settings-form-grid').textContent.includes('Seedance');
 const noImplicitRegistration=calls.seedance.length===0&&calls.save.every(c=>!c.autoCreateSeedanceAsset&&!c.autoPollAssetActive);
 await waitFor(()=>button('Third')); currentDefault=connections.find(x=>x.connectionId==='first'); mount(); await waitFor(()=>button('First · 默认')); host.style.padding='24px';
 return {secondDisplayed,draftTestDoesNotSave,safeLocalizedTestResult,selectedDefault,deletionRetainsHistory,newIdentity,noRetiredRegistrationControls,noImplicitRegistration,noErrors:errors.length===0,noSuccessNotifications:toasts.length===0&&!host.textContent.includes('设置已保存到本机。')&&!host.querySelector('.save-button-saved')};
};
`

const runBrowserAudit = async (): Promise<SettingsLoadAudit> => {
  const moduleId = 'virtual:hoodmagic-object-storage-settings-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'object-storage-settings-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-object-storage-settings-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__object-storage-settings-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__object-storage-settings-audit',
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
app.setPath("userData", process.env.HOODMAGIC_STORAGE_SETTINGS_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1200, height: 1100 });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_STORAGE_SETTINGS_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript(
      "typeof window.__runObjectStorageSettingsAudit",
      true,
    );
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") {
    throw new Error("Settings load audit did not initialize: " + diagnostics.join(" | "));
  }
  const result = await window.webContents.executeJavaScript(
    "window.__runObjectStorageSettingsAudit()",
    true,
  );
  window.setContentSize(1100, 1050);
  await new Promise(resolve => setTimeout(resolve, 400));
  require('node:fs').writeFileSync(process.env.HOODMAGIC_STORAGE_SETTINGS_AUDIT_SCREENSHOT, (await window.webContents.capturePage()).toPNG());
  process.stdout.write("HOODMAGIC_STORAGE_SETTINGS_AUDIT:" + JSON.stringify(result) + "\\n");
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
    const outputDirectory = join(appRoot, '..', '..', 'output', 'storage-expansion')
    await mkdir(outputDirectory, { recursive: true })
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_STORAGE_SETTINGS_AUDIT_URL: `http://127.0.0.1:${address.port}/__object-storage-settings-audit`,
          HOODMAGIC_STORAGE_SETTINGS_AUDIT_USER_DATA: userDataPath,
          HOODMAGIC_STORAGE_SETTINGS_AUDIT_SCREENSHOT: join(outputDirectory, 'object-storage-settings.png'),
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
    const marker = 'HOODMAGIC_STORAGE_SETTINGS_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Settings load audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as SettingsLoadAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('ObjectStorageSettings browser workflow', () => {
  it('keeps draft tests, connection identity, defaults and retirement without private registration controls or calls', async () => {
    const result = await runBrowserAudit()
    for (const [name, passed] of Object.entries(result)) expect(passed, name).toBe(true)
  }, 60_000)
})
