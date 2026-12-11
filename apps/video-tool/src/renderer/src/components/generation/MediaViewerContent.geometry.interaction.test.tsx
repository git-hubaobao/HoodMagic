import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number }
type FitAudit = {
  host: 'window' | 'canvas'
  source: [number, number]
  natural: [number, number]
  viewport: [number, number]
  stage: Rect
  image: Rect
  available: { width: number; height: number }
  inset: { top: number; right: number; bottom: number; left: number }
  scaleLabel: string
  edges: { top: number[] | null; bottom: number[] | null }
}
type Audit = {
  fits: FitAudit[]
  zoomIn: boolean
  resetButton: boolean
  doubleClickReset: boolean
  windowBlankDoesNotClose: boolean
  canvasImageDoesNotClose: boolean
  canvasBlankCloses: boolean
}

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const repository = resolve(appRoot, '../..')
const browserModule = `
import {createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {MediaViewerContent} from '/src/renderer/src/components/generation/MediaViewerContent.tsx';
import {MediaViewer} from '/src/renderer/src/components/generation/MediaViewer.tsx';
import '/src/renderer/src/styles/tokens.css';
import '/src/renderer/src/styles/base/reset.css';
import '/src/renderer/src/styles/base/interaction.css';
import '/src/renderer/src/app-design-system.css';
import '/src/renderer/src/features/mediaWindow/mediaWindow.css';

window.__mediaFitAudit=async()=>{
 const fits=[],host=document.createElement('div');host.style.height='100%';document.body.append(host);
 const root=createRoot(host),settle=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 const button=name=>document.querySelector('button[aria-label="'+name+'"]');
 let closes=0;
 const close=()=>{closes++;flushSync(()=>root.render(null))};
 const imageSource=(width,height)=>{
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const context=canvas.getContext('2d');context.fillStyle='#1b6170';context.fillRect(0,0,width,height);
  context.strokeStyle='#ffffff';context.lineWidth=8;context.strokeRect(8,8,width-16,height-16);
  context.fillStyle='#ffffff';context.font=Math.max(20,width/18)+'px sans-serif';context.fillText('TOP / '+width+'×'+height,24,60);
  context.fillText('BOTTOM EDGE',24,height-32);return canvas.toDataURL('image/png');
 };
 const measure=async(surface,width,height)=>{
  const image=document.querySelector('.media-preview__image');await image.decode();await settle();
  const stage=image.parentElement,bounds=stage.getBoundingClientRect(),imageBounds=image.getBoundingClientRect(),style=getComputedStyle(stage);
  const inset={top:parseFloat(style.paddingTop),right:parseFloat(style.paddingRight),bottom:parseFloat(style.paddingBottom),left:parseFloat(style.paddingLeft)};
  const scale=imageBounds.height/image.naturalHeight;
  const samples={top:{x:imageBounds.left+imageBounds.width/2,y:imageBounds.top+8*scale},bottom:{x:imageBounds.left+imageBounds.width/2,y:imageBounds.bottom-8*scale}};
  const edges=await window.mediaFitCapture({name:surface+'-'+width+'x'+height,viewport:{width:innerWidth,height:innerHeight},samples});
  fits.push({host:surface,source:[width,height],natural:[image.naturalWidth,image.naturalHeight],viewport:[innerWidth,innerHeight],stage:bounds.toJSON(),image:imageBounds.toJSON(),inset,available:{width:bounds.width-inset.left-inset.right,height:bounds.height-inset.top-inset.bottom},scaleLabel:document.querySelector('.media-preview__heading output').textContent,edges});
 };
 try{
  for(const [width,height] of [[576,1024],[1024,576],[1024,1024],[240,1600]]){
   flushSync(()=>root.render(h('main',{className:'media-window'},h(MediaViewerContent,{item:{kind:'image',src:imageSource(width,height),alt:'Real source-edge geometry fixture'},language:'en',onClose:close,onDownload:()=>{}}))));
   await measure('window',width,height);
  }
  button('Zoom in').click();await settle();const zoomIn=document.querySelector('output').textContent==='125%';
  button('Reset image').click();await settle();const resetButton=document.querySelector('output').textContent==='100%';
  button('Zoom in').click();await settle();
  document.querySelector('.media-preview__stage').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));
  await settle();const doubleClickReset=document.querySelector('output').textContent==='100%';
  document.querySelector('.media-preview__stage').click();const windowBlankDoesNotClose=closes===0;
  flushSync(()=>root.render(h(MediaViewer,{item:{kind:'image',src:imageSource(576,1024),alt:'Canvas portrait geometry'},language:'en',onClose:close})));
  await measure('canvas',576,1024);
  document.querySelector('.media-preview__image').click();const canvasImageDoesNotClose=closes===0;
  document.querySelector('.media-preview__stage').click();await settle();const canvasBlankCloses=closes===1&&!document.querySelector('[role=dialog]')&&!host.inert;
  return {fits,zoomIn,resetButton,doubleClickReset,windowBlankDoesNotClose,canvasImageDoesNotClose,canvasBlankCloses};
 }finally{root.unmount();host.remove()}
};
`

async function runAudit(): Promise<Audit> {
  const temporaryRoot = join(repository, 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporary = await mkdtemp(join(temporaryRoot, 'media-viewer-fit-'))
  const baseline = process.env.HOODMAGIC_MEDIA_VIEWER_CSS_BASELINE
  const output = join(repository, 'output', 'media-viewer-fit-regression', baseline ? 'baseline' : 'fixed')
  await mkdir(output, { recursive: true })
  const moduleId = 'virtual:hoodmagic-media-viewer-fit.tsx'
  const componentCss = join(appRoot, 'src/renderer/src/components/generation/MediaViewer.css').replaceAll('\\', '/')
  const server = await createServer({
    configFile: false,
    root: appRoot,
    cacheDir: join(temporary, 'vite-cache'),
    logLevel: 'silent',
    plugins: [
      {
        name: 'media-viewer-fit-regression',
        enforce: 'pre',
        resolveId: (id) => (id === moduleId ? `\0${moduleId}` : undefined),
        load(id) {
          if (id === `\0${moduleId}`) return browserModule
          // Red verification is isolated to this fixture's bundler. Never replace
          // the shared working-tree CSS or the running production application's CSS.
          if (baseline && id.split('?', 1)[0]?.replaceAll('\\', '/') === componentCss)
            return readFileSync(baseline, 'utf8')
          return undefined
        },
        configureServer(dev) {
          dev.middlewares.use(async (request, response, next) => {
            if (request.url !== '/__media-viewer-fit') return next()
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
    `const{contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('mediaFitCapture',request=>ipcRenderer.invoke('capture',request));`,
    'utf8',
  )
  const mainPath = join(temporary, 'main.cjs')
  await writeFile(
    mainPath,
    `
const{app,BrowserWindow,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path');
app.setPath('userData',path.join(__dirname,'profile'));app.commandLine.appendSwitch('disable-gpu');
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,frame:false,width:600,height:737,webPreferences:{preload:path.join(__dirname,'preload.cjs'),backgroundThrottling:false}});
 ipcMain.handle('capture',async(_,request)=>{
  const image=await win.webContents.capturePage(),size=image.getSize(),pixels=image.toBitmap(),samples={};
  fs.writeFileSync(path.join(${JSON.stringify(output)},request.name+'.png'),image.toPNG());
  for(const[key,point]of Object.entries(request.samples)){
   const x=Math.round(point.x*size.width/request.viewport.width),y=Math.round(point.y*size.height/request.viewport.height),offset=(y*size.width+x)*4;
   samples[key]=x>=0&&x<size.width&&y>=0&&y<size.height?Array.from(pixels.subarray(offset,offset+3)):null;
  }
  return samples;
 });
 await win.loadURL(process.env.MEDIA_VIEWER_FIT_URL);
 for(let i=0;i<200;i++){if(await win.webContents.executeJavaScript('typeof window.__mediaFitAudit==="function"'))break;await new Promise(resolve=>setTimeout(resolve,25))}
 for(let i=0;i<3;i++){
  const actual=await win.webContents.executeJavaScript('({width:innerWidth,height:innerHeight})');
  if(actual.width===600&&actual.height===737)break;
  const[width,height]=win.getSize();win.setSize(width+600-actual.width,height+737-actual.height);
  await new Promise(resolve=>setTimeout(resolve,50));
 }
 const result=await win.webContents.executeJavaScript('window.__mediaFitAudit()');
 fs.writeFileSync(${JSON.stringify(resultPath)},JSON.stringify(result,null,2));app.exit(0);
}).catch(error=>{process.stderr.write(String(error?.stack??error));app.exit(1)});
`,
    'utf8',
  )
  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw Error('Media viewer geometry server unavailable')
    await new Promise<void>((accept, reject) => {
      const child = spawn(createRequire(import.meta.url)('electron') as string, [mainPath], {
        cwd: appRoot,
        env: { ...process.env, MEDIA_VIEWER_FIT_URL: `http://127.0.0.1:${address.port}/__media-viewer-fit` },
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
        reject(Error(`Media viewer fit audit timed out: ${diagnostics}`))
      }, 35_000)
      child.once('error', (error) => {
        clearTimeout(timeout)
        reject(error)
      })
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) accept()
        else reject(Error(`Media viewer fit audit exited ${String(code)}: ${diagnostics}`))
      })
    })
    return JSON.parse(await readFile(resultPath, 'utf8')) as Audit
  } finally {
    await server.close()
    await rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

it('fits decoded tall images inside the real stage at 100% without clipping source edges or changing their aspect', async () => {
  const { fits, ...gestures } = await runAudit()
  expect(fits).toHaveLength(5)
  for (const fit of fits) {
    const evidence = JSON.stringify(fit)
    expect(fit.viewport, evidence).toEqual([600, 737])
    expect(fit.natural, evidence).toEqual(fit.source)
    expect(fit.scaleLabel, evidence).toBe('100%')
    expect(fit.image.left, evidence).toBeGreaterThanOrEqual(fit.stage.left + fit.inset.left - 1)
    expect(fit.image.right, evidence).toBeLessThanOrEqual(fit.stage.right - fit.inset.right + 1)
    expect(fit.image.top, evidence).toBeGreaterThanOrEqual(fit.stage.top + fit.inset.top - 1)
    expect(fit.image.bottom, evidence).toBeLessThanOrEqual(fit.stage.bottom - fit.inset.bottom + 1)
    const scale = Math.min(1, fit.available.width / fit.source[0], fit.available.height / fit.source[1])
    expect(Math.abs(fit.image.width - fit.source[0] * scale), evidence).toBeLessThanOrEqual(1)
    expect(Math.abs(fit.image.height - fit.source[1] * scale), evidence).toBeLessThanOrEqual(1)
    expect(Math.abs(fit.image.width / fit.image.height - fit.source[0] / fit.source[1]), evidence).toBeLessThan(0.002)
    expect(fit.edges.top, evidence).toEqual([255, 255, 255])
    expect(fit.edges.bottom, evidence).toEqual([255, 255, 255])
  }
  expect(gestures).toEqual({
    zoomIn: true,
    resetButton: true,
    doubleClickReset: true,
    windowBlankDoesNotClose: true,
    canvasImageDoesNotClose: true,
    canvasBlankCloses: true,
  })
}, 60_000)
