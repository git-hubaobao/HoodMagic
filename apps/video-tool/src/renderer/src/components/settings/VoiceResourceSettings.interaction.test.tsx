import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const browserModule = `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { VoiceResourceSettings } from '/src/renderer/src/components/settings/VoiceResourceSettings.tsx';
import '/src/renderer/src/styles/renderer.css';
const wait=async(check)=>{for(let i=0;i<200;i++){if(check())return;await new Promise(r=>setTimeout(r,10))}throw new Error('UI timeout')};
let voices=[{providerConnectionId:'account',voiceId:'male-qn-qingse',label:'青涩青年',kind:'system',state:'ready',enabled:true}];
let calls=[];
const api={getVoiceCloneRequirements:async()=>({acceptedMimeTypes:['audio/wav'],minDurationSeconds:10,maxDurationSeconds:300,maxBytes:20000000,consentText:'我有权使用此声音',requiresPrepaidSpeakerId:false,requiresPreviewText:false,notes:[]}),
 getVoiceResourceScope:async()=> 'fixture-account-scope',listVoiceResources:async()=>voices,syncVoiceResources:async(req)=>{calls.push(['sync',req]);voices=[...voices,{providerConnectionId:'account',voiceId:'custom-voice',label:'我的旁白',kind:'cloned',state:'ready',enabled:true}];return voices},setVoiceResourceEnabled:async(req)=>{calls.push(['enable',req]);voices=voices.map(v=>v.voiceId===req.voiceId?{...v,enabled:req.enabled}:v);return voices},cloneVoiceResource:async(req)=>{calls.push(['clone',req]);voices=[...voices,{providerConnectionId:'account',voiceId:req.voiceId,label:req.label,kind:'cloned',state:'ready',enabled:true}];return voices}};
const root=createRoot(document.getElementById('root')); root.render(React.createElement(VoiceResourceSettings,{api,models:[{id:'model',label:'MiniMax · Speech 2.8 HD',supportsVoiceClone:true}]}));
window.audit=async()=>{
 await wait(()=>document.body.textContent.includes('青涩青年'));
 const button=t=>[...document.querySelectorAll('button')].find(x=>x.textContent===t);
 button('同步音色').click(); await wait(()=>document.body.textContent.includes('我的旁白'));
 button('停用').click(); await wait(()=>Boolean(button('启用')));
 const field=document.querySelector('[aria-label="新音色名称"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'演示音色');field.dispatchEvent(new Event('input',{bubbles:true}));
 document.querySelector('[aria-label="确认拥有声音授权并同意提交样本"]').click();
 await wait(()=>!button('选择音频并创建音色').disabled);button('选择音频并创建音色').click();await wait(()=>document.body.textContent.includes('演示音色 · 复刻音色'));
 return {sync:calls[0][1].modelConfigId==='model',disabled:calls[1][1].enabled===false,cloned:calls[2][1].label==='演示音色',safe:!document.body.textContent.includes('fixture-key'),overflow:document.documentElement.scrollWidth<=window.innerWidth};
};`

it('runs voice synchronization, disable and clone controls in Windows Electron and captures the actual layout', async () => {
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  const output = join(appRoot, '..', '..', 'output', 'provider-expansion')
  await mkdir(temporaryRoot, { recursive: true })
  await mkdir(output, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'voice-settings-'))
  const moduleId = 'virtual:voice-settings.tsx'
  const server = await createServer({
    configFile: false,
    root: appRoot,
    cacheDir: join(directory, 'cache'),
    logLevel: 'silent',
    // A cold dependency optimization can reload the hidden page while Electron
    // awaits executeJavaScript, abandoning that promise. This fixed audit never
    // edits modules, so hot reload must not replace its document mid-scenario.
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [
      {
        name: 'voice-settings-audit',
        enforce: 'pre',
        resolveId: (id) => (id === moduleId ? `\0${moduleId}` : undefined),
        load: (id) => (id === `\0${moduleId}` ? browserModule : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (request, response, next) => {
            if (request.url !== '/voice-audit') return next()
            response.setHeader('content-type', 'text/html; charset=utf-8')
            response.end(
              await vite.transformIndexHtml(
                '/voice-audit',
                `<!doctype html><html><body style="padding:24px"><div id="root"></div><script type="module" src="/@id/${moduleId}"></script></body></html>`,
              ),
            )
          })
        },
      },
    ],
  })
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Missing port')
    const script = join(directory, 'main.cjs')
    await writeFile(
      script,
      `const {app,BrowserWindow}=require('electron');const fs=require('node:fs');app.setPath('userData',process.env.VOICE_PROFILE);app.commandLine.appendSwitch('disable-gpu');app.whenReady().then(async()=>{const w=new BrowserWindow({show:false,width:1040,height:840,webPreferences:{backgroundThrottling:false,offscreen:true}});await w.loadURL(process.env.VOICE_URL);for(let i=0;i<200;i++){if(await w.webContents.executeJavaScript('typeof window.audit')==='function')break;await new Promise(r=>setTimeout(r,25))}const result=await w.webContents.executeJavaScript('window.audit()');await new Promise(r=>setTimeout(r,250));fs.writeFileSync(process.env.VOICE_SCREENSHOT,(await w.webContents.capturePage()).toPNG());console.log('VOICE_AUDIT:'+JSON.stringify(result));app.exit(0)}).catch(e=>{console.error(e);app.exit(1)});`,
    )
    const result = await new Promise<string>((resolve, reject) => {
      const child = spawn(createRequire(import.meta.url)('electron') as string, [script], {
        cwd: appRoot,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          VOICE_URL: `http://127.0.0.1:${address.port}/voice-audit`,
          VOICE_PROFILE: join(directory, 'profile'),
          VOICE_SCREENSHOT: join(output, 'voice-settings.png'),
        },
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Voice UI timeout: ${stderr}`))
      }, 30000)
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk)
      })
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.once('error', reject)
      child.once('close', (code) => {
        clearTimeout(timeout)
        code === 0 ? resolve(stdout) : reject(new Error(stderr))
      })
    })
    const line = result.split(/\r?\n/u).find((value) => value.startsWith('VOICE_AUDIT:'))
    expect(line).toBeDefined()
    if (!line) throw new Error('Voice UI result is missing')
    expect(JSON.parse(line.slice('VOICE_AUDIT:'.length))).toEqual({
      sync: true,
      disabled: true,
      cloned: true,
      safe: true,
      overflow: true,
    })
  } finally {
    await server.close()
  }
}, 60000)
