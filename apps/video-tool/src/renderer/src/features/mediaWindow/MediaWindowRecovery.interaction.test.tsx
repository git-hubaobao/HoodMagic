import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const repository = resolve(appRoot, '../..')
type Audit = Record<string, boolean>
const browserModule = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {MediaWindowApp} from '/src/renderer/src/features/mediaWindow/MediaWindowApp.tsx';
import {getVideoModelInputRules} from '@hoodmagic/video-core';
import '/src/renderer/src/styles/tokens.css';import '/src/renderer/src/styles/base/reset.css';import '/src/renderer/src/styles/base/interaction.css';import '/src/renderer/src/app-design-system.css';
window.__mediaRecoveryAudit=async()=>{
 const checks={},source={kind:'video_task',taskId:'recovery-original'},originalUrl='hoodmagic-media://artifact/recovery-original',url=originalUrl+'?recovery=11111111-1111-4111-8111-111111111111';
 const model={modelConfigId:'edit-model',mediaKind:'video',display:{groupLabel:'Original provider',modelLabel:'Original edit model'},readiness:'ready',surfaces:{chat:'ready',canvas:'ready'},capabilities:{operations:{edit:'ready'},annotationEditing:true,outputFormats:['mp4'],inputRules:getVideoModelInputRules('doubao-seedance-2-5-260628'),supportedResolutions:['720p'],supportedRatios:['adaptive'],durationMin:4,durationMax:30,allowSmartDuration:true,supportsAudio:true,supportsWebSearch:false,supportsLastFrame:false}};
 const draft={kind:'video',operationDraft:{source,modelConfigId:'edit-model',prompt:'Keep my authored recovery instructions',duration:-1,resolution:'720p',aspectRatio:'adaptive',outputFormat:'mp4',direction:'forward',annotationDocument:{id:'preserved-annotation',version:7,sourceRevision:'saved-revision'}}};
 const session={sessionId:'recovery-session',workspaceItemId:'recovery-chat',source,primarySource:source,kind:'video',mediaUrl:url,title:'Recover this exact video',mode:'preview',theme:'dark',language:'en',models:[model],originalModelConfigId:model.modelConfigId,availability:'local_save_failed',draft,submission:{status:'acceptance_unknown',taskId:'uncertain-task'},savedDraftSourceChanged:true};
 let listener,saves=0,submits=0,recoveries=0;const clone=value=>JSON.parse(JSON.stringify(value)),publish=()=>listener?.(clone(session)),freshResource=()=>{const digit=String(++recoveries+1);session.mediaUrl=originalUrl+'?recovery='+digit.repeat(8)+'-'+digit.repeat(4)+'-4'+digit.repeat(3)+'-8'+digit.repeat(3)+'-'+digit.repeat(12)};
 Object.defineProperty(window,'videoTool',{configurable:true,get(){throw Error('Recovery must not use the complete VideoToolApi')}});
 const frameCanvas=document.createElement('canvas');frameCanvas.width=160;frameCanvas.height=288;frameCanvas.getContext('2d').fillRect(0,0,160,288);const frameImage=frameCanvas.toDataURL();
 const api={readSession:async()=>clone(session),setMode:async({mode})=>{session.mode=mode;publish();return clone(session)},saveDraft:async()=>{saves++;throw Error('Recovery must not save or replace a draft')},submit:async()=>{submits++;throw Error('Recovery must not generate')},download:async()=>{await window.mediaRecoverySource(true);session.availability='available';freshResource();publish();return {cancelled:false}},close:async()=>{},onSessionChanged:callback=>{listener=callback;return()=>{listener=undefined}},notifyPlayback:async()=>{},onPlaybackChanged:()=>()=>{},listAssets:async()=>[],importVideoDocument:async()=>({cancelled:true}),markDraftChanged:async()=>{},captureVideoAnnotationFrame:async()=>{throw Error('Recovery must not capture new annotations')},loadVideoAnnotationDocument:async()=>({schemaVersion:1,reference:draft.operationDraft.annotationDocument,source,keyframes:[{entryId:'preserved-frame',frame:{id:'recovery-frame',sourceRevision:'saved-revision',timestamp:0,requestedTimestamp:0,width:160,height:288,durationSeconds:3,previewUrl:frameImage},objects:[],description:'Preserved frame description'}]}),saveVideoAnnotationTarget:async()=>{saves++;throw Error('Recovery must not replace target annotations')},saveVideoAnnotationDocument:async()=>{throw Error('Recovery must not replace annotations')}};
 const host=document.createElement('div');host.style.height='100%';document.body.append(host);const root=createRoot(host);
 const settle=()=>new Promise(resolve=>setTimeout(resolve,60));
 let loads=0;const originalLoad=HTMLMediaElement.prototype.load;HTMLMediaElement.prototype.load=function(){loads++;return originalLoad.call(this)};
 const wait=async(test,label)=>{for(let i=0;i<100;i++){if(test())return;await settle()}const video=document.querySelector('video');throw Error(label+'; '+JSON.stringify({availability:session.availability,url:video?.getAttribute('src'),loads,readyState:video?.readyState,networkState:video?.networkState,error:video?.error?.code,width:video?.videoWidth,height:video?.videoHeight}))};
 const click=async label=>{const el=[...document.querySelectorAll('button')].find(button=>button.textContent.trim()===label);if(!el||el.disabled)throw Error('Missing enabled '+label);el.click();await settle()};
 const decoded=video=>video?.readyState>=2&&video.videoWidth===160&&video.videoHeight===288&&!video.error;
 const preserved=JSON.stringify(draft);
 try{
  flushSync(()=>root.render(h(MediaWindowApp,{api})));await wait(()=>document.querySelector('video')?.error,'Initial controlled video must really fail decoding');
  const preview=document.querySelector('video');checks.previewFailureReproduced=preview.error.code!==0&&preview.readyState===0;
  await click('Download video');await wait(()=>decoded(document.querySelector('video')),'Same-source preview must decode after Main refreshes its resource cache key');
  const recoveredPreview=document.querySelector('video');
  await recoveredPreview.play();await wait(()=>recoveredPreview.currentTime>.1,'Recovered preview must actually play');recoveredPreview.pause();
  checks.previewReloadsOnlyFailedPlayer=recoveredPreview!==preview&&recoveredPreview.getAttribute('src')===session.mediaUrl&&recoveredPreview.getAttribute('src').startsWith(originalUrl+'?recovery=')&&session.source.taskId===source.taskId&&decoded(recoveredPreview);
  checks.previewKeepsAuthoredState=JSON.stringify(session.draft)===preserved&&session.source.taskId===source.taskId&&saves===0&&submits===0&&session.submission.status==='acceptance_unknown'&&session.savedDraftSourceChanged===true;
  checks.successClearsOnlyPreviewError=!document.body.textContent.includes('Preview could not be loaded')&&document.body.textContent.includes('Acceptance unknown')&&document.body.textContent.includes('Your previous draft is preserved');
  await window.mediaRecoveryScreenshot('preview-recovered');
  await click('Edit video');await wait(()=>decoded(document.querySelector('video')),'Editor must decode its bound source');
  const editorSurface=document.querySelector('.video-advanced-editor'),editorPrompt=document.querySelector('.unified-video-prompt-editor__body');await window.mediaRecoverySource(false);session.availability='missing';freshResource();publish();await settle();
  const editor=document.querySelector('video');
  await wait(()=>editor.error,'Existing editor must really fail decoding');
  checks.editorFailureReproduced=editor.readyState===0&&editor.error.code!==0;
  document.querySelector('button[aria-label="Video actions"]').click();await settle();
  await click('Download video');await wait(()=>decoded(document.querySelector('video')),'Same-source editor must decode after Main refreshes its resource cache key');
  const recoveredEditor=document.querySelector('video');
  checks.editorReloadsWithoutReset=recoveredEditor!==editor&&recoveredEditor.getAttribute('src')===session.mediaUrl&&recoveredEditor.getAttribute('src').startsWith(originalUrl+'?recovery=')&&document.querySelector('.video-advanced-editor')===editorSurface&&document.querySelector('.unified-video-prompt-editor__body')===editorPrompt&&editorPrompt.textContent?.includes('Preserved frame description')===true&&JSON.stringify(session.draft)===preserved&&saves===0&&submits===0;
  await recoveredEditor.play();await wait(()=>recoveredEditor.currentTime>.1,'Recovered editor must actually play');recoveredEditor.pause();await settle();
  checks.recoveryKeepsUnknownBarrier=![...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Generate')&&session.submission.status==='acceptance_unknown'&&session.savedDraftSourceChanged===true;
  await window.mediaRecoveryScreenshot('editor-recovered');return checks;
 }catch(error){await window.mediaRecoveryScreenshot('failure');throw error}finally{HTMLMediaElement.prototype.load=originalLoad;root.unmount();host.remove();delete window.videoTool}
};
`

async function runAudit(): Promise<Audit> {
  const temporaryRoot = join(repository, 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporary = await mkdtemp(join(temporaryRoot, 'media-recovery-'))
  const cleanupTarget = resolve(temporary)
  if (!cleanupTarget.startsWith(`${resolve(temporaryRoot)}${process.platform === 'win32' ? '\\' : '/'}`))
    throw Error('Unexpected recovery audit cleanup target')
  const output = join(repository, 'output', 'media-window-recovery')
  await mkdir(output, { recursive: true })
  const videoPath = join(temporary, 'source.mp4')
  const ffmpeg = join(appRoot, 'node_modules', '@ffmpeg-installer', 'win32-x64', 'ffmpeg.exe')
  const clip = spawnSync(
    ffmpeg,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x527484:s=160x288:r=12',
      '-t',
      '3',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      videoPath,
    ],
    { windowsHide: true },
  )
  if (clip.status !== 0) throw Error(`Recovery video fixture failed: ${clip.stderr?.toString()}`)
  const moduleId = 'virtual:hoodmagic-media-window-recovery.tsx'
  const server = await createServer({
    configFile: false,
    root: appRoot,
    cacheDir: join(temporary, 'vite-cache'),
    logLevel: 'silent',
    plugins: [
      {
        name: 'media-window-recovery',
        resolveId: (id) => (id === moduleId ? `\0${moduleId}` : undefined),
        load: (id) => (id === `\0${moduleId}` ? browserModule : undefined),
        configureServer(dev) {
          dev.middlewares.use(async (request, response, next) => {
            if (request.url !== '/__media-window-recovery') return next()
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
  const resultPath = join(output, 'audit.json')
  await writeFile(
    join(temporary, 'preload.cjs'),
    `const{contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('mediaRecoverySource',available=>ipcRenderer.invoke('source',available));contextBridge.exposeInMainWorld('mediaRecoveryScreenshot',name=>ipcRenderer.invoke('screenshot',name));`,
    'utf8',
  )
  const mainPath = join(temporary, 'main.cjs')
  await writeFile(
    mainPath,
    `
const{app,BrowserWindow,ipcMain,protocol}=require('electron'),fs=require('node:fs'),path=require('node:path');
app.setPath('userData',path.join(__dirname,'profile'));app.commandLine.appendSwitch('disable-gpu');
protocol.registerSchemesAsPrivileged([{scheme:'hoodmagic-media',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
let available=false;
app.whenReady().then(async()=>{
 protocol.handle('hoodmagic-media',request=>{
  process.stderr.write('[Recovery source request] '+request.url+' available='+available+' range='+request.headers.get('range')+'\\n');
  if(!available)return new Response('Missing original',{status:404,headers:{'Cache-Control':'no-store'}});
  const bytes=fs.readFileSync(${JSON.stringify(videoPath)}),range=request.headers.get('range')?.match(/^bytes=(\\d+)-(\\d*)$/);
  let start=0,end=bytes.length-1,status=200;
  const headers={'Content-Type':'video/mp4','Cache-Control':'no-store','Accept-Ranges':'bytes'};
  if(range){start=Number(range[1]);end=range[2]?Math.min(Number(range[2]),end):end;status=206;headers['Content-Range']='bytes '+start+'-'+end+'/'+bytes.length;}
  if(start> end)return new Response(null,{status:416});
  headers['Content-Length']=String(end-start+1);return new Response(new Uint8Array(bytes.subarray(start,end+1)),{status,headers});
 });
 ipcMain.handle('source',(_,value)=>{available=value===true;});
 const win=new BrowserWindow({show:false,width:1000,height:800,webPreferences:{preload:path.join(__dirname,'preload.cjs'),backgroundThrottling:false}});
 ipcMain.handle('screenshot',async(_,name)=>fs.writeFileSync(path.join(${JSON.stringify(output)},name+'.png'),(await win.webContents.capturePage()).toPNG()));
 await win.loadURL(process.env.MEDIA_RECOVERY_URL);
 for(let i=0;i<200;i++){if(await win.webContents.executeJavaScript('typeof window.__mediaRecoveryAudit==="function"'))break;await new Promise(resolve=>setTimeout(resolve,25))}
 const result=await win.webContents.executeJavaScript('window.__mediaRecoveryAudit()',true);
 fs.writeFileSync(${JSON.stringify(resultPath)},JSON.stringify(result,null,2));app.exit(0);
}).catch(error=>{process.stderr.write(String(error?.stack??error));app.exit(1)});
`,
    'utf8',
  )
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw Error('Recovery audit server unavailable')
    await new Promise<void>((accept, reject) => {
      const child = spawn(createRequire(import.meta.url)('electron') as string, [mainPath], {
        cwd: appRoot,
        env: { ...process.env, MEDIA_RECOVERY_URL: `http://127.0.0.1:${address.port}/__media-window-recovery` },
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
        reject(Error(`Recovery audit timed out: ${diagnostics}`))
      }, 40_000)
      child.once('error', (error) => {
        clearTimeout(timeout)
        reject(error)
      })
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) accept()
        else reject(Error(`Recovery audit exited ${String(code)}: ${diagnostics}`))
      })
    })
    return JSON.parse(await readFile(resultPath, 'utf8')) as Audit
  } finally {
    await server.close()
    await rm(cleanupTarget, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

it('reloads a recovered controlled resource without changing source, drafts, annotations or the unknown barrier', async () => {
  expect(await runAudit()).toEqual({
    previewFailureReproduced: true,
    previewReloadsOnlyFailedPlayer: true,
    previewKeepsAuthoredState: true,
    successClearsOnlyPreviewError: true,
    editorFailureReproduced: true,
    editorReloadsWithoutReset: true,
    recoveryKeepsUnknownBarrier: true,
  })
}, 60_000)
