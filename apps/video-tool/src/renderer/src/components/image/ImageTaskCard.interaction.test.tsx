import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'

type ImageCardAudit = {
  access: {
    nestedButtons: number
    hover: boolean
    focusWithin: boolean
    touchEvents: number
    touchPoints: number
    actionIds: string[]
    noClickThrough: boolean
    accessibleNames: boolean
  }
  actions: { reference: string[]; download: string[]; canvas: string[] }
  windows: Array<{ workspaceItemId: string; source: { kind: string; artifactId: string }; initialMode: string }>
  history: Array<{ workspaceItemId: string; taskId: string }>
  resultCounts: number[]
  missingOrder: string[]
  previewFailureAvailable: boolean
  isolatedPending: boolean
  windowDedupe: boolean
  regenerateDedupe: boolean
  unknownNoRegenerate: boolean
  openingFailureVisible: boolean
  reedited: string[]
  layouts: Array<{
    width: number
    zoom: number
    theme: string
    overflow: boolean
    alignment: number
    shortInline: boolean
    longWrapped: boolean
    actualExpansion: boolean
    finalActionHit: boolean
    measurements: Array<{
      ratioError: number
      whiteGap: number
      overlayWithin: boolean
      toolbarOverflow: boolean
      listStyle: string
    }>
  }>
}
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

const browserAuditModule = `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ImageTaskCard } from "/src/renderer/src/components/image/ImageTaskCard.tsx";
import "/src/renderer/src/styles/renderer.css";
const settle=async()=>{await new Promise(r=>setTimeout(r,30));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));};
const waitFor=async(read)=>{for(let i=0;i<180;i++){const result=read();if(result)return result;await settle();}throw Error('Image UI condition timed out');};
let auditZoom=1;
const nativeClick=async(element)=>{element.scrollIntoView({block:'nearest',inline:'nearest'});element.focus();await settle();const r=element.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!element.contains(document.elementFromPoint(x,y)))throw Error('Native action occluded: '+element.getAttribute('aria-label')+' '+element.textContent);for(const type of ['mouseMove','mouseDown','mouseUp'])await window.__imageAuditPointer({type,x:x*auditZoom,y:y*auditZoom,...(type==='mouseMove'?{}:{button:'left'})});await settle();};
const host=document.createElement('main');host.className='dream-generate-shell';host.style.cssText='width:calc(100vw - 48px);height:calc(100vh - 48px);margin:24px';host.innerHTML='<section class="dream-message-area"><section class="dream-results"></section></section><div class="dream-composer-dock"><div class="dream-composer-card" style="height:140px"><textarea style="height:72px;width:100%" aria-label="Untouched composer draft">Keep this draft</textarea></div></div>';document.body.append(host);
const results=host.querySelector('.dream-results'),root=createRoot(results);
const task={id:'source-task',type:'image_generation',status:'succeeded',request:{providerProfileId:'source-provider',modelConfigId:'source-model',upstreamModelSnapshot:'Image model',configurationFingerprint:'',prompt:'A quiet coast',size:'1536x1024',quality:'high',outputFormat:'png',count:4,parameterSelection:{aspectRatio:'3:4',resolutionTier:'2k'},origin:{kind:'chat',workspaceItemId:'chat-A'}},createdAt:'2026-10-04T00:00:00.000Z',updatedAt:'2026-10-04T00:00:00.000Z'};
const ids=['landscape','portrait','square','transparent'],dimensions=[[640,360],[360,640],[480,480],[300,400]];
const artifacts=ids.map((id,i)=>({id,taskId:task.id,outputId:id,outputIndex:i,fileUrl:'hoodmagic-image://artifact/'+id,mimeType:'image/png',width:dimensions[i][0],height:dimensions[i][1],sizeBytes:1024,source:'provider_url',promotions:[],createdAt:task.createdAt}));
const actions={reference:[],download:[],canvas:[]},windows=[],history=[],reedited=[],errors=[];
let visibleArtifacts=artifacts,holdDownload,releaseDownload,holdOpen=false,releaseOpen,failOpen=false,holdRegenerate=false,releaseRegenerate,regenerations=0;
window.videoTool={openChatMediaWindow:async(request)=>{windows.push(structuredClone(request));if(failOpen)throw Error('Synthetic window failure');if(holdOpen)await new Promise(resolve=>releaseOpen=resolve);return{sessionId:'test-session'};}};
window.addEventListener('hoodmagic:open-task-history',event=>history.push(event.detail));
const render=()=>flushSync(()=>root.render(createElement(ImageTaskCard,{task,artifacts:visibleArtifacts,language:'en',maskedEditEnabled:true,onCancel:async()=>{},onUsePromptAgain:()=>{},onEditPromptAndResend:prompt=>reedited.push(prompt),onRegenerate:async()=>{regenerations++;if(holdRegenerate)await new Promise(resolve=>releaseRegenerate=resolve);},onDownloadArtifact:async(id)=>{actions.download.push(id);if(holdDownload===id)await new Promise(resolve=>releaseDownload=resolve);return{cancelled:false};},onStageArtifactReference:async(id)=>actions.reference.push(id),onAddArtifactToCanvas:id=>actions.canvas.push(id),onToast:()=>{},onError:message=>errors.push(message)})));
const resultAction=async(figure,label)=>{if(label==='Download')return nativeClick(figure.querySelector('button[aria-label="Download"]'));await nativeClick(figure.querySelector('button[aria-label="More image actions"]'));await nativeClick([...document.querySelectorAll('[role=menuitem]')].find(item=>item.textContent===label));};
window.__runArtifactAccessAudit=async()=>{
 visibleArtifacts=[artifacts[2]];render();await waitFor(()=>results.querySelector('img')?.naturalWidth);
 const figure=results.querySelector('figure'),download=figure.querySelector('button[aria-label="Download"]'),more=figure.querySelector('button[aria-label="More image actions"]');
 const nestedButtons=host.querySelectorAll('button button').length,accessibleNames=[download,more].every(button=>button.getAttribute('aria-label')===button.title);
 const hit=element=>{const r=element.getBoundingClientRect();return element.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));};
 const r=download.getBoundingClientRect();await window.__imageAuditPointer({type:'mouseMove',x:r.x+r.width/2,y:r.y+r.height/2});await waitFor(()=>figure.matches(':hover')&&hit(download)&&hit(more));const hover=figure.matches(':hover')&&hit(download)&&hit(more);await window.__imageAuditCapture('v15-hover');
 await nativeClick(download);await resultAction(figure,'Use as reference');download.focus();await settle();const focusWithin=figure.matches(':focus-within')&&document.activeElement===download&&getComputedStyle(download).opacity==='1';await window.__imageAuditCapture('v15-focus-within');await nativeClick(download);await resultAction(figure,'Use as reference');
 let touchEvents=0;const count=()=>touchEvents++;document.addEventListener('touchstart',count);const touch=async(element)=>{const rect=element.getBoundingClientRect();await window.__imageAuditTouch({x:rect.x+rect.width/2,y:rect.y+rect.height/2});await settle();};
 await touch(download);await touch(more);await window.__imageAuditCapture('v15-touch-menu');await touch([...document.querySelectorAll('[role=menuitem]')].find(item=>item.textContent==='Use as reference'));document.removeEventListener('touchstart',count);
 const result={nestedButtons,hover,focusWithin,touchEvents,touchPoints:navigator.maxTouchPoints,actionIds:[...actions.download,...actions.reference],noClickThrough:windows.length===0&&!document.querySelector('.media-viewer,.image-mask-editor'),accessibleNames};actions.download.length=0;actions.reference.length=0;visibleArtifacts=artifacts;render();await settle();return result;
};
window.__runImageCardUsabilityAudit=async()=>{
 render();await waitFor(()=>[...results.querySelectorAll('img')].every(img=>img.complete&&img.naturalWidth));const resultCounts=[];
 for(const count of [1,2,4,10]){visibleArtifacts=Array.from({length:count},(_,index)=>({...artifacts[1],id:'count-'+index,outputId:'count-'+index,outputIndex:index,fileUrl:'hoodmagic-image://artifact/count-'+index}));render();await settle();resultCounts.push(results.querySelectorAll('figure').length);const track=results.querySelector('ul');track.scrollLeft=track.scrollWidth;await settle();if(document.documentElement.scrollWidth>innerWidth+1)throw Error('Page overflow');if(count===10&&track.scrollLeft===0)throw Error('Ten outputs are undiscoverable');}
 visibleArtifacts=artifacts;render();await settle();
 for(const index of [1,3]){const figure=results.querySelectorAll('figure')[index];for(const label of ['Download','Use as reference','Add to Canvas','Edit image'])await resultAction(figure,label);await nativeClick(figure.querySelector('.image-task-card__open-preview'));}
 const second=results.querySelectorAll('figure')[1];holdDownload='portrait';await resultAction(second,'Download');const isolatedPending=second.querySelector('button[aria-label="Download"]').disabled&&!results.querySelectorAll('figure')[3].querySelector('button[aria-label="Download"]').disabled;releaseDownload();holdDownload=undefined;await settle();
 holdOpen=true;const before=windows.length;await nativeClick(second.querySelector('.image-task-card__open-preview'));await nativeClick(second.querySelector('.image-task-card__open-preview'));const windowDedupe=windows.length===before+1;releaseOpen();holdOpen=false;await settle();
 failOpen=true;await nativeClick(second.querySelector('.image-task-card__open-preview'));failOpen=false;const openingFailureVisible=errors.some(text=>text.includes('Could not open'));
 holdRegenerate=true;const regenerate=[...results.querySelectorAll('footer button')].find(button=>button.textContent==='Generate again');regenerate.click();regenerate.click();await settle();const regenerateDedupe=regenerations===1&&regenerate.disabled;releaseRegenerate();holdRegenerate=false;await settle();
 await nativeClick([...results.querySelectorAll('footer button')].find(button=>button.textContent.includes('Re-edit')));await nativeClick(results.querySelector('button[aria-label="More message actions"]'));await nativeClick([...document.querySelectorAll('[role=menuitem]')].find(item=>item.textContent==='View in task history'));
 second.querySelector('img').dispatchEvent(new Event('error'));await settle();const previewFailureAvailable=!!second.querySelector('.image-task-card__preview-failure')&&!second.querySelector('button[aria-label="Download"]').disabled;
 task.status='failed';task.result={artifactIds:artifacts.map(a=>a.id),failedOutputCount:1};visibleArtifacts=artifacts.filter(a=>a.id!=='portrait');render();await settle();const missingOrder=[...results.querySelectorAll('ul > li')].map(li=>li.dataset.artifactId);if(!results.querySelector('.image-task-card__partial')?.textContent.includes('3 successful'))throw Error('Partial results hidden');
 task.status='submission_unknown';render();await settle();const unknownNoRegenerate=![...results.querySelectorAll('footer button')].some(button=>button.textContent==='Generate again');if(!results.querySelector('header').textContent.includes('Awaiting confirmation'))throw Error('Unknown acceptance hidden');
 task.status='succeeded';delete task.result;visibleArtifacts=artifacts;render();await settle();
 return{actions,windows,history,resultCounts,missingOrder,previewFailureAvailable,isolatedPending,windowDedupe,regenerateDedupe,unknownNoRegenerate,openingFailureVisible,reedited,layouts:[]};
};
window.__measureImageCardLayout=async(theme,zoom=1)=>{
 auditZoom=zoom;document.documentElement.dataset.theme=theme;task.status='succeeded';task.request.prompt='A quiet coast';visibleArtifacts=artifacts;render();await settle();
 const alignment=Math.abs(results.getBoundingClientRect().left-host.querySelector('.dream-composer-card').getBoundingClientRect().left);
 const p=results.querySelector('.generation-message-prompt').getBoundingClientRect(),m=results.querySelector('.generation-message-entry__metadata').getBoundingClientRect();const shortInline=Math.abs(p.top-m.top)<8;
 const measure=()=>[...results.querySelectorAll('figure')].map(figure=>{const preview=figure.querySelector('.image-task-card__preview'),img=preview.querySelector('img'),toolbar=figure.querySelector('.image-task-card__output-actions');const p=preview.getBoundingClientRect(),i=img.getBoundingClientRect(),t=toolbar.getBoundingClientRect();return{ratioError:Math.abs(i.width/i.height-img.naturalWidth/img.naturalHeight),whiteGap:Math.abs(p.width-i.width)+Math.abs(p.height-i.height),overlayWithin:t.top>=p.top-1&&t.bottom<=p.bottom+1,toolbarOverflow:t.right>p.right+1,listStyle:getComputedStyle(figure.closest('ul')).listStyleType};});
 const measurements=measure();
 for(const artifact of artifacts){visibleArtifacts=[artifact];render();await settle();measurements.push(...measure());}
 visibleArtifacts=[{...artifacts[1],width:undefined,height:undefined}];render();await settle();const decodedBox=results.querySelector('img').getBoundingClientRect();if(Math.abs(decodedBox.width/decodedBox.height-9/16)>.005)throw Error('Natural dimensions not used');
 task.request.prompt='A long accepted prompt with real wrapping and preserved line breaks. '.repeat(50);render();await settle();const expand=[...results.querySelectorAll('button')].find(button=>button.textContent==='Expand prompt');if(!expand)throw Error('Real prompt overflow has no expansion');const longP=results.querySelector('.generation-message-prompt').getBoundingClientRect(),longM=results.querySelector('.generation-message-entry__metadata').getBoundingClientRect();const longWrapped=longM.top>=longP.bottom-1;await nativeClick(expand);const expanded=results.querySelector('.generation-message-prompt').dataset.expanded==='true';await nativeClick([...results.querySelectorAll('button')].find(button=>button.textContent==='Collapse prompt'));const actualExpansion=expanded&&results.querySelector('.generation-message-prompt').dataset.expanded==='false';
 task.request.prompt='A quiet coast';visibleArtifacts=Array.from({length:4},(_,index)=>({...artifacts[3],id:'quad-'+index,outputId:'quad-'+index,outputIndex:index,fileUrl:'hoodmagic-image://artifact/quad-'+index,width:600,height:800}));render();await waitFor(()=>[...results.querySelectorAll('img')].every(img=>img.naturalWidth===600));measurements.push(...measure());
 const last=results.querySelectorAll('figure')[3];await resultAction(last,'Download');const finalActionHit=actions.download.at(-1)==='quad-3'&&host.querySelector('textarea').value==='Keep this draft';
 return{alignment,shortInline,longWrapped,actualExpansion,finalActionHit,measurements,overflow:document.documentElement.scrollWidth>innerWidth+1};
};
`
const runBrowserAudit = async (): Promise<ImageCardAudit> => {
  const moduleId = 'virtual:hoodmagic-image-card-usability-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'image-card-usability-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-image-card-usability-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__image-card-usability-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__image-card-usability-audit',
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
  const preloadPath = join(temporaryDirectory, 'pointer-preload.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const mainSource = `
const { app, BrowserWindow, protocol, ipcMain } = require("electron");
protocol.registerSchemesAsPrivileged([{ scheme: "hoodmagic-image", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.commandLine.appendSwitch("use-angle", "d3d11-warp");
app.setPath("userData", process.env.HOODMAGIC_IMAGE_CARD_USABILITY_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  protocol.handle("hoodmagic-image", async (request) => {
    const imageId = new URL(request.url).pathname.slice(1);
    const fixture = imageId.startsWith("quad-") ? [600, 800] : { landscape: [640, 360], portrait: [360, 640], square: [480, 480], transparent: [300, 400] }[imageId] || [360, 640];
    const sharp = require(${JSON.stringify(createRequire(import.meta.url).resolve('sharp'))});
    const bytes = await sharp({ create: { width: fixture[0], height: fixture[1], channels: 4, background: imageId === "transparent" ? {r: 20, g: 100, b: 150, alpha: 0.25} : {r: 90, g: 135, b: 180, alpha: 1} } }).png().toBuffer();
    return new Response(bytes, { headers: { "Content-Type": "image/png" } });
  });
  const window = new BrowserWindow({ show: false, width: 1264, height: 781, webPreferences: { backgroundThrottling: false, preload: ${JSON.stringify(preloadPath)} } });
  window.showInactive();
  ipcMain.handle('image-audit:pointer',async(event,input)=>{
    if(event.sender!==window.webContents||!['mouseMove','mouseDown','mouseUp'].includes(input?.type)||![input.x,input.y].every(Number.isFinite)||input.x<0||input.y<0||input.x>2560||input.y>1600)throw Error('Untrusted test pointer');
    // showInactive does not activate the native HWND. A preceding Electron audit
    // can own desktop focus; webContents.focus alone does not deliver its first hover.
    window.focus();window.webContents.focus();
    await window.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    window.webContents.sendInputEvent({...input,x:Math.round(input.x),y:Math.round(input.y),...(input.type==='mouseMove'?{}:{clickCount:1})});
    await window.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(resolve))');
  });
  ipcMain.handle('image-audit:touch',async(event,input)=>{
    if(event.sender!==window.webContents||![input?.x,input?.y].every(Number.isFinite)||input.x<0||input.y<0||input.x>2560||input.y>1600)throw Error('Untrusted test touch');
    if(!window.webContents.debugger.isAttached())window.webContents.debugger.attach('1.3');
    await window.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
    await window.webContents.debugger.sendCommand('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:input.x,y:input.y,radiusX:1,radiusY:1,force:1,id:1}]});
    await window.webContents.debugger.sendCommand('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  });
  ipcMain.handle('image-audit:capture',async(event,name)=>{
    if(event.sender!==window.webContents||!/^v15-[a-z-]+$/.test(name))throw Error('Untrusted test capture');
    const fs=require('node:fs'),path=require('node:path');fs.mkdirSync(process.env.HOODMAGIC_IMAGE_CARD_USABILITY_OUTPUT,{recursive:true});
    fs.writeFileSync(path.join(process.env.HOODMAGIC_IMAGE_CARD_USABILITY_OUTPUT,name+'.png'),(await window.webContents.capturePage()).toPNG());
  });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  window.webContents.on("did-fail-load", (_event, code, description, url) => diagnostics.push(code + " " + description + " " + url));
  await window.loadURL(process.env.HOODMAGIC_IMAGE_CARD_USABILITY_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runImageCardUsabilityAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") {
    const body = await window.webContents.executeJavaScript("document.body.innerHTML", true);
    const overlay = await window.webContents.executeJavaScript("document.querySelector('vite-error-overlay')?.shadowRoot?.textContent ?? ''", true);
    throw new Error("Image-mask prompt audit did not initialize. body=" + body + " overlay=" + overlay + " diagnostics=" + diagnostics.join(" | "));
  }
  const access = await window.webContents.executeJavaScript("window.__runArtifactAccessAudit()", true);
  if(window.webContents.debugger.isAttached()){await window.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled',{enabled:false});window.webContents.debugger.detach();}
  process.stderr.write("interaction-start\\n");
  const result = await window.webContents.executeJavaScript("window.__runImageCardUsabilityAudit()", true);
  process.stderr.write("interaction-done\\n");
  result.access = access;
  result.layouts = [];
  for (const [width, height, zoom, theme] of [[1264,781,1,"dark"],[1536,864,1,"light"],[1920,1080,1,"dark"],[1264,781,1.25,"dark"],[1264,781,1.5,"light"],[760,781,1,"light"]]) {
    window.setContentSize(width, height);
    window.webContents.setZoomFactor(zoom);
    const layout = await window.webContents.executeJavaScript("window.__measureImageCardLayout(" + JSON.stringify(theme) + "," + zoom + ")", true);
    result.layouts.push({width,height,zoom,theme,...layout});
    await window.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))');
    const png=await window.webContents.capturePage();
    require('node:fs').writeFileSync(require('node:path').join(process.env.HOODMAGIC_IMAGE_CARD_USABILITY_OUTPUT,'chat-message-'+theme+'-'+width+'-'+zoom+'.png'),png.toPNG());
  }
  require('node:fs').writeFileSync(require('node:path').join(process.env.HOODMAGIC_IMAGE_CARD_USABILITY_OUTPUT,'v15-access.json'),JSON.stringify(result.access,null,2));
  process.stdout.write("HOODMAGIC_IMAGE_CARD_USABILITY_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(
      preloadPath,
      "const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('__imageAuditPointer',input=>ipcRenderer.invoke('image-audit:pointer',input));contextBridge.exposeInMainWorld('__imageAuditTouch',input=>ipcRenderer.invoke('image-audit:touch',input));contextBridge.exposeInMainWorld('__imageAuditCapture',name=>ipcRenderer.invoke('image-audit:capture',name));",
      'utf8',
    )
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Image-mask prompt audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_IMAGE_CARD_USABILITY_OUTPUT: join(
            appRoot,
            '..',
            '..',
            'output',
            'ui-optimization',
            'image-card-usability',
          ),
          HOODMAGIC_IMAGE_CARD_USABILITY_AUDIT_URL: `http://127.0.0.1:${address.port}/__image-card-usability-audit`,
          HOODMAGIC_IMAGE_CARD_USABILITY_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Image-mask prompt audit timed out: ${stderr}`))
      }, 55_000)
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
        else reject(new Error(`Image-mask prompt audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_IMAGE_CARD_USABILITY_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Image-mask prompt audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as ImageCardAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('Chat image messages in actual Electron', () => {
  let audit: ImageCardAudit
  beforeAll(async () => {
    audit = await runBrowserAudit()
  }, 90_000)
  it('keeps exact artifact actions reachable by native hover, keyboard focus and touch without click-through', () => {
    expect(audit.access).toMatchObject({
      nestedButtons: 0,
      hover: true,
      focusWithin: true,
      noClickThrough: true,
      accessibleNames: true,
    })
    expect(audit.access.touchEvents).toBeGreaterThanOrEqual(3)
    expect(audit.access.touchPoints).toBe(1)
    expect(audit.access.actionIds).toEqual(Array(6).fill('square'))
  })
  it('opens the exact second and last artifacts by identity, never by preview URL or a global selection', () => {
    expect(audit.actions.reference).toEqual(['portrait', 'transparent'])
    expect(audit.actions.canvas).toEqual(['portrait', 'transparent'])
    expect(audit.actions.download.slice(0, 3)).toEqual(['portrait', 'transparent', 'portrait'])
    expect(audit.windows.slice(0, 4)).toEqual([
      { workspaceItemId: 'chat-A', source: { kind: 'image_artifact', artifactId: 'portrait' }, initialMode: 'edit' },
      { workspaceItemId: 'chat-A', source: { kind: 'image_artifact', artifactId: 'portrait' }, initialMode: 'preview' },
      { workspaceItemId: 'chat-A', source: { kind: 'image_artifact', artifactId: 'transparent' }, initialMode: 'edit' },
      {
        workspaceItemId: 'chat-A',
        source: { kind: 'image_artifact', artifactId: 'transparent' },
        initialMode: 'preview',
      },
    ])
    expect(audit.history).toEqual([{ workspaceItemId: 'chat-A', taskId: 'source-task' }])
    expect(audit.windows.every((intent) => !('src' in intent.source))).toBe(true)
    expect(audit.reedited).toEqual(['A quiet coast'])
  })
  it('retains all results, safe failure feedback, pending isolation and duplicate protection', () => {
    expect(audit.resultCounts).toEqual([1, 2, 4, 10])
    expect(audit.missingOrder).toEqual(['landscape', 'portrait', 'square', 'transparent'])
    expect(audit.previewFailureAvailable).toBe(true)
    expect(audit.isolatedPending).toBe(true)
    expect(audit.windowDedupe).toBe(true)
    expect(audit.regenerateDedupe).toBe(true)
    expect(audit.unknownNoRegenerate).toBe(true)
    expect(audit.openingFailureVisible).toBe(true)
  })
  it('shows natural-ratio boxes and in-media actions, real wrapping, and clickable final downloads at representative sizes and zoom', () => {
    expect(audit.layouts).toHaveLength(6)
    for (const layout of audit.layouts) {
      expect(layout.overflow, JSON.stringify(layout)).toBe(false)
      expect(layout.alignment, JSON.stringify(layout)).toBeLessThanOrEqual(2)
      expect(layout.shortInline, JSON.stringify(layout)).toBe(true)
      expect(layout.longWrapped, JSON.stringify(layout)).toBe(true)
      expect(layout.actualExpansion, JSON.stringify(layout)).toBe(true)
      expect(layout.finalActionHit, JSON.stringify(layout)).toBe(true)
      for (const measured of layout.measurements) {
        expect(measured.ratioError, JSON.stringify(layout)).toBeLessThan(0.005)
        expect(measured.whiteGap, JSON.stringify(layout)).toBeLessThan(1)
        expect(measured.overlayWithin, JSON.stringify(layout)).toBe(true)
        expect(measured.toolbarOverflow, JSON.stringify(layout)).toBe(false)
        expect(measured.listStyle).toBe('none')
      }
    }
  })
})
