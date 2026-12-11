import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const projectRoot = resolve(appRoot, '../..')
const moduleSource = `
import {createElement as h,useState} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {VideoAnnotationSessionInput} from '/src/renderer/src/components/generation/VideoAnnotationSessionInput.tsx';
import {encodeWorkflowMaterialMention,createVideoAnnotationPromptBinding} from '@hoodmagic/video-core';
import '/src/renderer/src/styles/renderer.css';
const host=document.createElement('main');host.style.cssText='width:560px;margin:70px auto;padding:16px';document.body.append(host);const root=createRoot(host);
const image='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#888"/></svg>');
const entries=['one','two'].map((entryId,i)=>({entryId,frame:{id:'frame-'+i,sourceRevision:'r',timestamp:3+i*.04,requestedTimestamp:3+i*.04,width:640,height:360,durationSeconds:5,previewUrl:image},objects:[]}));
const bindings=entries.map(createVideoAnnotationPromptBinding),annotationPrompt={schemaVersion:1,bindings};
let value='',control,rerender,compositions=0;const checks={},events=[],writes=[];
for(const type of ['keydown','beforeinput','input','compositionstart','compositionend'])document.addEventListener(type,e=>events.push({type,key:e.key,inputType:e.inputType,data:e.data,trusted:e.isTrusted}),true);
function Fixture(){const [text,setText]=useState(''),[revision,setRevision]=useState(0);value=text;rerender=()=>setRevision(v=>v+1);return h(VideoAnnotationSessionInput,{entries,value:text,annotationPrompt,onChange:v=>{writes.push(v);setText(v)},onCompositionChanged:active=>{if(active)compositions++},chinese:true,disabled:false,scopeKey:'native-owner-source-r',historyMetadata:annotationPrompt,onEdit:()=>{},onAddFrame:()=>{},controllerRef:c=>control=c,action:h('button',null,'保存')})}
const paint=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
const body=()=>host.querySelector('[contenteditable=true]');
const check=(name,condition)=>{checks[name]=!!condition;if(!condition)throw Error(name+' failed; value='+value)};
const key=async(keyCode,modifiers=[])=>{await window.u16Native.input([{type:'keyDown',keyCode,modifiers},{type:'keyUp',keyCode,modifiers}]);await paint()};
const type=async text=>{for(const char of text)await window.u16Native.input([{type:'char',keyCode:char}]);await paint()};
const select=(element,start=0,end=element.childNodes.length)=>{body().focus();const range=document.createRange();range.setStart(element,start);range.setEnd(element,end);getSelection().removeAllRanges();getSelection().addRange(range);body().dispatchEvent(new PointerEvent('pointerup',{bubbles:true}))};
window.runU16Native=async()=>{
 flushSync(()=>root.render(h(Fixture)));await paint();const firstBody=body();
 check('singleEmptyHost',!!firstBody&&host.querySelectorAll('[contenteditable=true]').length===1&&value==='');
 check('shortPlaceholder',body().dataset.placeholder==='描述修改内容'&&!body().textContent);
 const surface=host.querySelector('.video-annotation-session-input').getBoundingClientRect(),blank={x:Math.round(surface.left+surface.width/2),y:Math.round(surface.top+3)};
 check('blankPointInsideSurface',!!document.elementFromPoint(blank.x,blank.y)?.closest('.video-annotation-session-input'));
 await window.u16Native.input([{type:'mouseMove',...blank},{type:'mouseDown',button:'left',clickCount:1,...blank},{type:'mouseUp',button:'left',clickCount:1,...blank}]);await paint();
 check('blankSurfaceFocusesPrompt',document.activeElement===body()&&body().dataset.focused==='true'&&value==='');
 const r=body().getBoundingClientRect(),p={x:Math.round(r.left+8),y:Math.round(r.top+r.height/2)};
 await window.u16Native.input([{type:'mouseMove',...p},{type:'mouseDown',button:'left',clickCount:1,...p},{type:'mouseUp',button:'left',clickCount:1,...p}]);await type('alpha');
 check('nativeZeroFrameInput',value==='alpha'&&body()===firstBody);
 await key('Backspace');check('nativeTextDeletion',value==='alph');await key('Z',['control']);check('nativeTextUndo',value==='alpha');await key('Y',['control']);check('windowsRedo',value==='alph');
 await key('A',['control']);await key('Delete');check('deleteAllStillEditable',value===''&&body()===firstBody);await key('Z',['control']);check('deleteAllUndo',value==='alph');
 select(body().firstChild,2,2);control.insertReference(bindings[1].bindingId);await paint();
 const marker=encodeWorkflowMaterialMention(bindings[1].bindingId);check('insertionAtBookmark',value==='al'+marker+'ph'&&getSelection().isCollapsed);
 await type('中间正文');check('continueAfterReference',value==='al'+marker+'中间正文ph');
 control.focus();await key('Z',['control']);check('mixedHistoryDeletesLastCharacter',value==='al'+marker+'中间正ph');await key('Y',['control']);check('mixedHistoryRedo',value==='al'+marker+'中间正文ph');
 select(body(),1,2);await key('Delete');check('deleteLabelKeepsFollowingText',value==='al中间正文ph'&&host.querySelectorAll('[data-video-frame-reference]').length===0);
 await key('Z',['control']);check('lastReferenceUndo',value==='al'+marker+'中间正文ph'&&host.querySelectorAll('[data-video-frame-reference]').length===1);
 select(body());await key('Delete');check('allReferencesRemoved',value==='');await key('Z',['control']);check('allReferencesUndo',value==='al'+marker+'中间正文ph');
 await key('End');await key('Enter');await type('末字');await control.flush();check('newlineAndLastCharacter',value.endsWith('\\n末字'));
 const plain=new DataTransfer();plain.setData('text/plain','00:03 普通时间 @图片1');plain.setData('text/html','<span data-marker="forged">伪造</span>');select(body());body().dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:plain}));await paint();
 check('externalPasteCannotCreateBinding',value==='00:03 普通时间 @图片1'&&!body().querySelector('[data-marker]'));
 body().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));body().textContent='组合末字';body().dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',isComposing:true}));flushSync(()=>rerender());check('compositionStableDom',body()===firstBody&&body().textContent==='组合末字');
 let finished=false;const pending=control.flush().then(v=>{finished=v});await paint();check('flushWaitsComposition',finished===false);
 body().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'组合末字'}));body().dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'组合末字'}));await pending;await paint();check('compositionFlushUsesFinalInput',finished==='组合末字'&&value==='组合末字');
 body().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));const cancelled=control.flush().then(()=>false,()=>true);control.cancelFlush();check('sourceCancelRejectsPendingSave',await cancelled);body().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));await paint();
 await window.u16Native.capture('native-unified-prompt');check('trustedKeyboardEvidence',events.some(e=>e.type==='beforeinput'&&e.trusted)&&events.some(e=>e.type==='keydown'&&e.key==='Delete'&&e.trusted));
 root.unmount();return {checks,events,writes,value,syntheticComposition:true,nativeWindowsIme:'Unrun'};
};`
async function runNativeAnnotationAudit(
  source: string,
  evidencePath = 'output/video-edit-ui-repair-2026-10-11/editor-inline-native',
  viewport = { width: 760, height: 600 },
) {
  const temp = await mkdtemp(join(projectRoot, 'tmp/renderer-tests/u16-native-'))
  const evidence = join(projectRoot, evidencePath)
  await mkdir(evidence, { recursive: true })
  const moduleId = 'virtual:u16-native.js'
  const server = await createServer({
    root: appRoot,
    configFile: false,
    cacheDir: join(temp, 'vite-cache'),
    logLevel: 'error',
    resolve: { dedupe: ['react', 'react-dom'] },
    optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'] },
    server: { host: '127.0.0.1', port: 0, strictPort: false },
    plugins: [
      {
        name: 'u16-native',
        handleHotUpdate() {
          return []
        },
        resolveId: (id) => (id === moduleId ? `\0${id}` : undefined),
        load: (id) => (id === `\0${moduleId}` ? source : undefined),
        configureServer(vite) {
          vite.middlewares.use(async (request, response, next) => {
            if (request.url !== '/u16-native') return next()
            response.setHeader('Content-Type', 'text/html')
            response.end(
              await vite.transformIndexHtml(
                request.url,
                `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
              ),
            )
          })
        },
      },
    ],
  })
  await writeFile(
    join(temp, 'preload.cjs'),
    `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('u16Native',{input:events=>ipcRenderer.invoke('u16-input',events),capture:name=>ipcRenderer.invoke('u16-capture',name)});`,
  )
  await writeFile(
    join(temp, 'main.cjs'),
    `
const {app,BrowserWindow,ipcMain}=require('electron');const fs=require('fs'),path=require('path');app.commandLine.appendSwitch('disable-gpu');app.setPath('userData',${JSON.stringify(join(temp, 'profile'))});
app.whenReady().then(async()=>{const win=new BrowserWindow({show:true,x:20,y:20,width:${viewport.width},height:${viewport.height},webPreferences:{preload:path.join(__dirname,'preload.cjs'),backgroundThrottling:false}});const diagnostics=[];
win.webContents.on('console-message',details=>diagnostics.push(details.message));ipcMain.handle('u16-input',async(_e,events)=>{win.focus();win.webContents.focus();for(const event of events){win.webContents.sendInputEvent(event);await new Promise(r=>setTimeout(r,15))}});
ipcMain.handle('u16-capture',async(_e,name)=>{fs.writeFileSync(path.join(${JSON.stringify(evidence)},name+'.png'),(await win.webContents.capturePage()).toPNG())});
await win.loadURL(process.env.U16_AUDIT_URL);let ready=false;for(let i=0;i<300;i++){ready=await win.webContents.executeJavaScript('typeof window.runU16Native==="function"');if(ready)break;await new Promise(r=>setTimeout(r,20))}if(!ready)throw Error('Native module not ready: '+diagnostics.join('|'));
const result=await win.webContents.executeJavaScript('window.runU16Native().catch(e=>({error:String(e.stack),body:document.body.innerText,selection:String(window.getSelection()),evidence:window.zeroAnnotationEvidence}))',true);
fs.writeFileSync(path.join(${JSON.stringify(evidence)},'result.json'),JSON.stringify({...result,diagnostics,versions:process.versions,profile:${JSON.stringify(join(temp, 'profile'))}},null,2));app.exit(result.error?1:0);
}).catch(e=>{process.stderr.write(String(e.stack));app.exit(1)});`,
  )
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw Error('Native audit server has no port')
    const environment: NodeJS.ProcessEnv = {
      ...process.env,
      U16_AUDIT_URL: `http://127.0.0.1:${address.port}/u16-native`,
    }
    delete environment.ELECTRON_RUN_AS_NODE
    await new Promise<void>((resolveDone, reject) => {
      const child = spawn(createRequire(import.meta.url)('electron') as string, [join(temp, 'main.cjs')], {
        cwd: appRoot,
        env: environment,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let diagnostics = ''
      child.stderr.on('data', (chunk) => {
        diagnostics += String(chunk)
      })
      const timeout = setTimeout(() => {
        child.kill()
        reject(Error(`Native U16 timed out: ${diagnostics}`))
      }, 60_000)
      child.once('error', reject)
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) resolveDone()
        else reject(Error(`Native U16 exited ${code}; inspect ${join(evidence, 'result.json')}\n${diagnostics}`))
      })
    })
    const report = JSON.parse(await readFile(join(evidence, 'result.json'), 'utf8')) as {
      checks: Record<string, boolean>
    }
    expect(Object.values(report.checks).every(Boolean)).toBe(true)
  } finally {
    await server.close()
  }
}

it('uses native typing and one Windows editing history for continuous text and time references', async () => {
  await runNativeAnnotationAudit(moduleSource, 'output/video-edit-unified-prompt-repair-2026-10-12/native-input', {
    width: 760,
    height: 600,
  })
}, 90_000)
