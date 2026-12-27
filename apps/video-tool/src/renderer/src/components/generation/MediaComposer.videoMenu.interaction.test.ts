import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const browserAuditModule = `
import {createElement as h, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {ComposerSelect} from '/src/renderer/src/components/generation/MediaComposer.tsx';
import {VideoComposerSurface} from '/src/renderer/src/components/generation/VideoComposerSurface.tsx';
import '/src/renderer/src/styles.css';
const pause=()=>new Promise(resolve=>setTimeout(resolve,60));
const center=rect=>({x:rect.left+rect.width/2,y:rect.top+rect.height/2});
const close=(a,b)=>Math.abs(a.x-b.x)<0.6&&Math.abs(a.y-b.y)<0.6;
window.__auditVideoMenu=async()=>{
 const checks={};const host=document.createElement('div');host.style.cssText='width:520px;margin:180px auto';document.body.append(host);const root=createRoot(host);
 let changes=[];const options=[
  {value:'edit',label:'编辑视频',group:'视频处理'},
  {value:'extend',label:'延长视频',group:'视频处理'},
  {value:'coming',label:'尚未接入',disabled:true,disabledReason:'此操作暂未接入',group:'视频方式'}
 ];
 const choice={value:'edit',label:'视频操作',options,onChange:value=>changes.push(value)};
 const Choices=({model})=>{const[value,setValue]=useState(choice.value);return h(ComposerSelect,{choice:{...choice,value,onChange:next=>{changes.push(next);setValue(next)}},model})};
 const show=async(model=false)=>{flushSync(()=>root.render(h(Choices,{model})));await pause()};
 await show();const trigger=host.querySelector('button');trigger.click();await pause();
 let panel=document.querySelector('.media-composer__menu');let list=panel.querySelector('[role=listbox]');
 checks.compact=panel.getBoundingClientRect().width<=220&&panel.getBoundingClientRect().width>=184;
 checks.grouped=panel.querySelectorAll('.media-composer__option-group').length===2;
 const disabled=list.querySelector('[aria-disabled=true]');
 checks.reasonVisible=disabled.title==='此操作暂未接入'&&disabled.getAttribute('aria-label').includes('此操作暂未接入')&&disabled.querySelector('.select-menu-option__reason')?.innerText==='此操作暂未接入'&&disabled.querySelector('small').getBoundingClientRect().height>0;
 const before=panel.getBoundingClientRect().height;disabled.dispatchEvent(new MouseEvent('mouseover',{bubbles:true}));disabled.focus();await pause();
 checks.stableHover=panel.getBoundingClientRect().height===before;
 disabled.click();await pause();checks.disabledGuard=changes.length===0&&!!document.querySelector('[role=listbox]');
 disabled.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));await pause();
 checks.homeFocus=document.activeElement===list.querySelector('button');
 document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));await pause();
 checks.endFocus=document.activeElement===list.querySelectorAll('button')[1];
 document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}));await pause();
 checks.arrowFocus=document.activeElement===list.querySelector('button');
 document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await pause();
 checks.escapeFocus=!document.querySelector('[role=listbox]')&&document.activeElement===trigger;
 trigger.click();await pause();document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));await pause();
 checks.outsideClose=!document.querySelector('[role=listbox]');
 trigger.click();await pause();const selectedOption=document.querySelector('[role=option][data-value=extend]');selectedOption.focus();selectedOption.click();await pause();
 checks.selection=changes.join(',')==='extend'&&!document.querySelector('[role=listbox]')&&trigger.dataset.value==='extend'&&document.activeElement===trigger;
 trigger.click();await pause();
 checks.reopenedSelection=document.querySelector('[role=option][aria-selected=true]')?.dataset.value==='extend';
 document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await pause();
 checks.selectionEscape=!document.querySelector('[role=listbox]')&&document.activeElement===trigger&&changes.join(',')==='extend';
 await show(true);host.querySelector('button').click();await pause();
 checks.modelWider=document.querySelector('.media-composer__menu').getBoundingClientRect().width>220;
 document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await pause();
 const cap={supportedRatios:['adaptive'],supportedResolutions:['720p'],durationMin:4,durationMax:12,outputFormats:['mp4']};
 const draft={prompt:'',modelConfigId:'model',duration:5,resolution:'720p',outputFormat:'mp4',direction:'forward'};
 const renderSlot=async(chinese,loaded=false)=>{flushSync(()=>root.render(h(VideoComposerSurface,{
  draft,onChange:()=>{},operation:'edit',capabilities:cap,chinese,
  ...(loaded?{sourceLabel:'Example.mp4',previewUrl:'asset://example',onRemoveSource:()=>{}}:{}),
  onChooseSource:()=>{},onAddReference:()=>{},model:choice,mode:choice
 })));await pause()};
 for(const language of ['zh','en']){
  await renderSlot(language==='zh');
  const slot=host.querySelector('.media-composer__asset-main');
  const add=host.querySelector('.media-composer__add');
  const asset=slot.closest('.media-composer__asset').getBoundingClientRect();
  const plus=slot.querySelector('svg').getBoundingClientRect();
  const addPlus=add.querySelector('svg').getBoundingClientRect();
  checks['label_'+language]=slot.textContent.trim()===(language==='zh'?'主视频':'Primary video');
  checks['geometry_'+language]=asset.width===72&&asset.height===72&&plus.width===addPlus.width&&plus.height===addPlus.height&&close(center(asset),center(plus))&&close(center(add.getBoundingClientRect()),center(addPlus));
  checks['action_'+language]=slot.getAttribute('aria-label')===(language==='zh'?'选择主视频':'Choose primary video');
  await renderSlot(language==='zh',true);
  checks.loadedPreview=!!host.querySelector('.media-composer__asset video')&&!!host.querySelector('.media-composer__asset-remove')&&host.querySelector('.media-composer__asset').title==='Example.mp4';
 }
 root.unmount();host.remove();return checks;
};
window.__auditNarrowMenu=async()=>{
 const host=document.createElement('div');host.style.cssText='position:fixed;top:8px;right:0;width:80px';document.body.append(host);
 const root=createRoot(host);
 flushSync(()=>root.render(h(ComposerSelect,{choice:{value:'edit',label:'Video operation',options:[
  {value:'edit',label:'Edit video'},
  {value:'later',label:'A very long operation that is not available',disabled:true,disabledReason:'Not integrated yet'}
 ],onChange:()=>{}}})));
 await pause();host.querySelector('button').click();await pause();
 const panel=document.querySelector('.media-composer__menu').getBoundingClientRect();
 const bounds=panel.left>=8&&panel.right<=innerWidth-8&&panel.top>=8&&panel.bottom<=innerHeight-8;
 root.unmount();host.remove();return bounds;
};
`

it('keeps video choices compact, accessible and keyboard-safe, with a centered primary slot', async () => {
  const moduleId = 'virtual:hoodmagic-video-menu-audit.tsx'
  const resolvedId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'video-menu-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-video-menu-audit',
        resolveId: (id) => (id === moduleId ? resolvedId : undefined),
        load: (id) => (id === resolvedId ? browserAuditModule : undefined),
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__video-menu-audit') return next()
            const html = await devServer.transformIndexHtml(
              request.url,
              `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
            )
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
  try {
    await writeFile(
      mainPath,
      `
const {app,BrowserWindow}=require('electron');
app.commandLine.appendSwitch('disable-gpu');
app.setPath('userData',process.env.HOODMAGIC_AUDIT_USER_DATA);
app.whenReady().then(async()=>{
 const window=new BrowserWindow({show:false,width:800,height:640,webPreferences:{backgroundThrottling:false}});
 await window.loadURL(process.env.HOODMAGIC_AUDIT_URL);
 for(let i=0;i<200;i++){if(await window.webContents.executeJavaScript('typeof window.__auditVideoMenu')==='function')break;await new Promise(r=>setTimeout(r,25))}
 const checks=await window.webContents.executeJavaScript('window.__auditVideoMenu()',true);
 window.setContentSize(320,480);
 checks.narrowViewport=await window.webContents.executeJavaScript('window.__auditNarrowMenu()',true);
 process.stdout.write('HOODMAGIC_VIDEO_MENU_AUDIT:'+JSON.stringify(checks)+'\\n');app.exit(0);
}).catch(error=>{process.stderr.write(String(error?.stack??error)+'\\n');app.exit(1)});
`,
      'utf8',
    )
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Audit server port unavailable')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_AUDIT_USER_DATA: userDataPath,
          HOODMAGIC_AUDIT_URL: `http://127.0.0.1:${address.port}/__video-menu-audit`,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill()
        reject(new Error(`Audit timed out: ${stderr}`))
      }, 30_000)
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk)
      })
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.once('error', reject)
      child.once('close', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve(stdout)
        else reject(new Error(`Audit exited ${code}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_VIDEO_MENU_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Missing audit result: ${output}`)
    const checks = JSON.parse(line.slice(marker.length)) as Record<string, boolean>
    expect(checks).toEqual(Object.fromEntries(Object.keys(checks).map((key) => [key, true])))
    expect(Object.keys(checks).length).toBeGreaterThan(19)
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}, 60_000)
