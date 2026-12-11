import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const workspaceRoot = join(appRoot, '..', '..')
const evidenceRoot = join(workspaceRoot, 'output', 'video-edit-ui-repair-2026-10-11', 'text-canvas')
const moduleId = 'virtual:hoodmagic-annotation-text-behavior.tsx'
const browserAuditModule = `
import {createElement as h, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {VideoAnnotationCanvas} from '/src/renderer/src/components/generation/VideoAnnotationCanvas.tsx';
import {VideoAnnotationThumbnail} from '/src/renderer/src/components/generation/VideoAnnotationObjects.tsx';
import {commitAnnotationHistory, undoAnnotationHistory, redoAnnotationHistory} from '/src/renderer/src/components/generation/videoAnnotationModel.ts';
import '/src/renderer/src/styles/renderer.css';
import '/src/renderer/src/components/generation/video-annotation-editor.css';

window.__runTextCanvasAudit = async () => {
  const report = {checks:{}, measurements:[], commits:[], events:[], nativeIme:'Unrun', nativeDpi:'Unrun'};
  window.__textCanvasReport = report;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const image = color => 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="' + color + '"/></svg>');
  const baseFrame = {id:'text-frame', sourceRevision:'text-revision', timestamp:1.25, requestedTimestamp:1.25,
    width:1280, height:720, durationSeconds:5, previewUrl:image('#fafafa')};
  let latest;
  const Harness = () => {
    const controller = useRef(null);
    const historyRef = useRef({past:[], present:[{entryId:'text-entry', frame:baseFrame, objects:[], description:''}], future:[]});
    const [history, setHistory] = useState(historyRef.current);
    const [tool, setTool] = useState('text');
    const [background, setBackground] = useState('#fafafa');
    const [chinese, setChinese] = useState(true);
    const [interaction, setInteraction] = useState('idle');
    const setCurrent = value => {historyRef.current = value; setHistory(value)};
    const chooseTool = async next => {if(await controller.current.commit())setTool(next)};
    latest = {controller, chooseTool, setTool, setBackground, setChinese,
      objects:() => historyRef.current.present[0].objects,
      undo:() => setCurrent(undoAnnotationHistory(historyRef.current)),
      redo:() => setCurrent(redoAnnotationHistory(historyRef.current))};
    const frame = {...baseFrame, previewUrl:image(background)};
    return h('main', {style:{padding:16, color:'var(--text-primary)'}},
      h('div', {style:{display:'flex', gap:8, alignItems:'center', marginBottom:12}},
        ...['select','text','arrow','rectangle'].map(value => h('button', {key:value, type:'button',
          'data-test-tool':value, 'aria-pressed':tool===value, onClick:() => void chooseTool(value)}, value)),
        h('button', {type:'button', 'data-test-action':'undo', onClick:latest.undo}, 'Undo'),
        h('button', {type:'button', 'data-test-action':'redo', onClick:latest.redo}, 'Redo'),
        h('span', {'data-test-interaction':true}, interaction)),
      h('div', {style:{position:'relative', width:'100%', height:'min(58vh,440px)', display:'flex',
        alignItems:'center', justifyContent:'center', background:'var(--media-canvas-bg)'}},
        h(VideoAnnotationCanvas, {frame, objects:history.present[0].objects, tool, color:'#ff4d5e',
          width:.006, fontSize:.045, disabled:false, chinese, controllerRef:controller,
          onEditingChange:() => {}, onInteractionChange:setInteraction, onToolChange:setTool,
          onChange:objects => {
            report.commits.push(JSON.parse(JSON.stringify(objects)));
            setCurrent(commitAnnotationHistory(historyRef.current, [{...historyRef.current.present[0], objects}]));
          }})),
      h('div', {style:{width:140, marginTop:12}}, h(VideoAnnotationThumbnail, {frame, objects:history.present[0].objects, chinese})));
  };
  flushSync(() => root.render(h(Harness)));
  const settle = () => new Promise(resolve => setTimeout(resolve,45));
  await settle();
  for (const type of ['pointerdown','click','dblclick','keydown','input'])
    document.addEventListener(type, event => report.events.push({type, trusted:event.isTrusted, target:event.target.tagName}), true);
  let leakedKeys = 0;
  host.addEventListener('keydown', () => {leakedKeys++});
  const input = () => host.querySelector('.video-annotation-text-edit textarea');
  const svg = () => host.querySelector('.video-annotation-canvas');
  const text = () => svg().querySelector('text');
  const toolButton = name => host.querySelector('[data-test-tool="' + name + '"]');
  const done = () => host.querySelector('.video-annotation-text-edit button');
  const value = async (element, value) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(element, value);
    element.dispatchEvent(new Event('input', {bubbles:true}));
    await settle();
  };
  const pointer = async (element, count=1) => {
    const rect = element.getBoundingClientRect(), x = Math.round(rect.left+rect.width/2), y = Math.round(rect.top+rect.height/2);
    if (!rect.width || !rect.height) throw Error('Pointer target has no area');
    await window.textAuditInput([{type:'mouseMove', x, y},
      {type:'mouseDown', button:'left', clickCount:count, x, y},
      {type:'mouseUp', button:'left', clickCount:count, x, y}]);
    await settle();
  };
  const clickAt = async (xRatio, yRatio) => {
    const rect = svg().getBoundingClientRect(), x=Math.round(rect.left+rect.width*xRatio), y=Math.round(rect.top+rect.height*yRatio);
    await window.textAuditInput([{type:'mouseMove',x,y}, {type:'mouseDown',button:'left',clickCount:1,x,y},
      {type:'mouseUp',button:'left',clickCount:1,x,y}]);
    await settle();
  };
  const doubleClick = async element => {
    const rect = element.getBoundingClientRect(), x=Math.round(rect.left+rect.width/2), y=Math.round(rect.top+rect.height/2);
    await window.textAuditInput([{type:'mouseMove',x,y}, {type:'mouseDown',button:'left',clickCount:1,x,y},
      {type:'mouseUp',button:'left',clickCount:1,x,y}, {type:'mouseDown',button:'left',clickCount:2,x,y},
      {type:'mouseUp',button:'left',clickCount:2,x,y}]);
    await settle();
  };
  const key = async (keyCode, modifiers=[]) => {
    await window.textAuditInput([{type:'keyDown',keyCode,modifiers},
      ...(keyCode==='Enter' && !modifiers.length ? [{type:'char',keyCode:'\\r'}] : []),
      {type:'keyUp',keyCode,modifiers}]);
    await settle();
  };
  const objects = () => latest.objects();
  const begin = async (x=.5,y=.5) => {await pointer(toolButton('text')); await clickAt(x,y)};

  await begin(.2,.22);
  const anchor = input().getBoundingClientRect(), media = svg().getBoundingClientRect();
  report.checks.newTextIsEmpty = input().value==='' && input().placeholder==='输入文字' && objects().length===0;
  report.checks.focusedAtClick = document.activeElement===input() &&
    Math.abs(anchor.left-(media.left+media.width*.2))<2 && Math.abs(anchor.top-(media.top+media.height*.22))<2;
  await value(input(),'原对象中文');
  const beforeSwitch = report.commits.length;
  await pointer(toolButton('arrow'));
  const identity = objects()[0].id;
  report.checks.toolSwitchCommitsOnce = !input() && report.commits.length===beforeSwitch+1 &&
    objects().length===1 && objects()[0].text==='原对象中文' && toolButton('arrow').getAttribute('aria-pressed')==='true';
  await pointer(host.querySelector('[data-test-action="undo"]'));
  report.checks.undoCreation = objects().length===0 && !text();
  await pointer(host.querySelector('[data-test-action="redo"]'));
  report.checks.redoCreation = objects()[0].id===identity && text().textContent==='原对象中文';
  await pointer(toolButton('text'));
  await pointer(text());
  report.checks.textClickReopensOriginal = input().value==='原对象中文' && objects().length===1;
  await value(input(),'取消的内容');
  const beforeCancel = report.commits.length;
  await key('Escape');
  report.checks.escapeRestoresOriginal = !input() && objects()[0].id===identity &&
    objects()[0].text==='原对象中文' && report.commits.length===beforeCancel;
  await pointer(toolButton('select'));
  await pointer(text());
  report.checks.selectClickOnlySelects = !input() && objects().length===1 && report.commits.length===beforeCancel;
  const beforeDoubleClick = report.events.length;
  await doubleClick(text());
  report.checks.selectDoubleClickReopens = input().value==='原对象中文' && objects().length===1 &&
    report.events.slice(beforeDoubleClick).some(event => event.type==='dblclick' && event.trusted);
  await value(input(),'第一行');
  await key('Enter');
  await window.textAuditInput([{type:'char',keyCode:'Z'}]);
  await settle();
  report.checks.enterAddsNewline = input().value==='第一行\\nZ' && objects()[0].text==='原对象中文';
  await key('Enter',['control']);
  report.checks.ctrlEnterCompletes = !input() && objects()[0].text==='第一行\\nZ' &&
    text().querySelectorAll('tspan').length===2 && objects().length===1;
  await pointer(toolButton('text'));
  await doubleClick(text());
  report.checks.textDoubleClickKeepsIdentity = !!input() && objects().length===1 && objects()[0].id===identity;
  await value(input(),'按钮完成');
  await pointer(done());
  report.checks.doneCompletesOriginal = !input() && objects()[0].id===identity &&
    objects()[0].text==='按钮完成' && toolButton('select').getAttribute('aria-pressed')==='true';
  await pointer(host.querySelector('[data-test-action="undo"]'));
  report.checks.undoTextEdit = objects()[0].text==='第一行\\nZ' && objects()[0].id===identity;
  await pointer(host.querySelector('[data-test-action="redo"]'));
  report.checks.redoTextEdit = objects()[0].text==='按钮完成' && objects()[0].id===identity;

  await pointer(toolButton('text'));
  await pointer(text());
  await value(input(),'组合中');
  input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  await key('Backspace');
  await key('Enter',['control']);
  await key('Escape');
  report.checks.compositionKeysDoNotCommitOrEscape = !!input() && objects()[0].text==='按钮完成';
  report.checks.compositionCancelKeepsSession = !latest.controller.current.cancel() && !!input() &&
    objects()[0].text==='按钮完成';
  await value(input(),'组合中');
  const beforeComposition = report.commits.length;
  toolButton('arrow').click();
  await settle();
  report.checks.compositionDefersTool = !!input() && report.commits.length===beforeComposition &&
    toolButton('arrow').getAttribute('aria-pressed')!=='true';
  // This is a simulated composition event sequence, not native Windows IME evidence.
  input().dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'最后字'}));
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input(),'组合最后字');
  input().dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertCompositionText',data:'最后字'}));
  await settle();
  await settle();
  report.checks.compositionEndFinalInputOnce = !input() && report.commits.length===beforeComposition+1 &&
    objects()[0].text==='组合最后字' && toolButton('arrow').getAttribute('aria-pressed')==='true';

  await pointer(toolButton('text'));
  await pointer(text());
  await value(input(),'保存末尾');
  await window.textAuditInput([{type:'char',keyCode:'X'}]);
  // commit reads the current DOM value before any delayed React update can lose the last character.
  const committed = await latest.controller.current.commit();
  await settle();
  report.checks.controllerKeepsLastCharacter = committed && objects()[0].text==='保存末尾X' && !input();
  report.checks.controllerDoesNotChooseTool = toolButton('text').getAttribute('aria-pressed')==='true';
  report.checks.inputKeysContained = leakedKeys===0;
  report.checks.thumbnailContainsOnlyText = host.querySelector('.video-annotation-thumbnail text').textContent==='保存末尾X' &&
    !host.querySelector('.video-annotation-thumbnail [data-handle]') &&
    !host.querySelector('.video-annotation-thumbnail [data-annotation-id]');
  await begin();
  const beforeEmpty = report.commits.length;
  await pointer(done());
  report.checks.emptyNewTextDoesNotCommit = objects().length===1 && report.commits.length===beforeEmpty && !input();
  await begin();
  await value(input(),' \\n ');
  await pointer(toolButton('rectangle'));
  report.checks.whitespaceTextDoesNotCreateObject = objects().length===1 &&
    report.commits.length===beforeEmpty && toolButton('rectangle').getAttribute('aria-pressed')==='true';
  await begin();
  await value(input(),'不保留的新对象');
  await key('Escape');
  report.checks.cancelNewTextDoesNotCommit = !input() && objects().length===1 && report.commits.length===beforeEmpty;

  await pointer(toolButton('text'));
  await pointer(text());
  await value(input(),'');
  await pointer(done());
  report.checks.emptyExistingTextDeletes = objects().length===0 &&
    !host.querySelector('.video-annotation-thumbnail text') && !svg().querySelector('text');
  await pointer(host.querySelector('[data-test-action="undo"]'));
  report.checks.undoEmptyDeletion = objects().length===1 && objects()[0].id===identity && objects()[0].text==='保存末尾X';

  // Verify the existing caret and backplate against both extreme media luminances.
  const channels = color => color.match(/[\\d.]+/g).map(Number);
  const luminance = rgb => rgb.slice(0,3).map(value => {
    const s = value/255; return s<=.04045?s/12.92:Math.pow((s+.055)/1.055,2.4);
  }).reduce((sum,value,index) => sum+value*[.2126,.7152,.0722][index],0);
  const fits = rect => rect.left>=-1 && rect.top>=-1 && rect.right<=innerWidth+1 && rect.bottom<=innerHeight+1;
  report.checks.caretAndPlaceholderContrast = true;
  report.checks.narrowWideZoomReachable = true;
  report.checks.mediaGeometryPreserved = true;
  for (const surface of [
    {width:1100,height:800,zoom:1,theme:'dark',background:'#fafafa',name:'dark-bright-media'},
    {width:1100,height:800,zoom:1,theme:'light',background:'#080808',name:'light-dark-media'},
    {width:650,height:600,zoom:1,theme:'dark',background:'#080808',name:'narrow-dark'},
    {width:1100,height:800,zoom:1.25,theme:'light',background:'#fafafa',name:'light-zoom-125'},
    {width:900,height:700,zoom:1.5,theme:'dark',background:'#fafafa',name:'dark-zoom-150'},
  ]) {
    document.documentElement.dataset.theme=surface.theme;
    latest.setBackground(surface.background);
    latest.setChinese(surface.theme==='dark');
    await window.textAuditSurface(surface);
    await settle();
    await pointer(toolButton('text'));
    await clickAt(.78,.86);
    const caretStyle = getComputedStyle(input()), backplateStyle=getComputedStyle(input().parentElement),
      placeholderStyle=getComputedStyle(input(),'::placeholder'), plate=channels(backplateStyle.backgroundColor);
    const mediaColor=surface.background==='#080808'?[8,8,8]:[250,250,250],
      combined=plate.slice(0,3).map((channel,index)=>channel*(plate[3]??1)+mediaColor[index]*(1-(plate[3]??1))),
      backgroundLuminance=luminance(combined), caretLuminance=luminance(channels(caretStyle.caretColor));
    const caretContrast=(Math.max(backgroundLuminance,caretLuminance)+.05)/(Math.min(backgroundLuminance,caretLuminance)+.05);
    const placeholderColor=channels(placeholderStyle.color), opacity=Number(placeholderStyle.opacity),
      placeholderLuminance=luminance(placeholderColor.slice(0,3).map((channel,index)=>channel*opacity+combined[index]*(1-opacity))),
      placeholderContrast=(Math.max(backgroundLuminance,placeholderLuminance)+.05)/(Math.min(backgroundLuminance,placeholderLuminance)+.05);
    const mediaRect=svg().getBoundingClientRect(), frameRect=host.querySelector('.video-annotation-frame > img').getBoundingClientRect(),
      inputRect=input().getBoundingClientRect(), doneRect=done().getBoundingClientRect();
    report.measurements.push({...surface, viewport:{width:innerWidth,height:innerHeight},
      caretContrast,placeholderContrast, mediaRect:mediaRect.toJSON(), frameRect:frameRect.toJSON(),
      inputRect:inputRect.toJSON(), doneRect:doneRect.toJSON(), caretColor:caretStyle.caretColor,
      backplateColor:backplateStyle.backgroundColor, border:caretStyle.borderWidth,outline:caretStyle.outlineWidth});
    report.checks.caretAndPlaceholderContrast &&= caretContrast>=4.5 && placeholderContrast>=4.5 &&
      caretStyle.borderWidth==='0px' && caretStyle.outlineWidth==='0px' && input().value==='';
    report.checks.narrowWideZoomReachable &&= fits(inputRect) && fits(doneRect) && inputRect.width>=99 &&
      input().placeholder===(surface.theme==='dark'?'输入文字':'Enter text');
    report.checks.mediaGeometryPreserved &&= Math.abs(mediaRect.width/mediaRect.height-1280/720)<.001 &&
      Math.abs(mediaRect.left-frameRect.left)<1 && Math.abs(mediaRect.top-frameRect.top)<1 &&
      Math.abs(mediaRect.width-frameRect.width)<1 && Math.abs(mediaRect.height-frameRect.height)<1;
    await window.textAuditSurface({...surface,capture:true});
    await key('Escape');
  }
  await pointer(toolButton('text'));
  await pointer(text());
  await value(input(),'过长'.repeat(251));
  const tooLongCommitted = await latest.controller.current.commit();
  await settle();
  report.checks.overLimitRetainsInput = !tooLongCommitted && !!input() &&
    !!host.querySelector('[role="alert"]') && objects()[0].text==='保存末尾X';
  await value(input(),'有效长度');
  report.checks.retryAfterValidation = await latest.controller.current.commit();
  await settle();
  report.checks.retryAfterValidation &&= objects()[0].text==='有效长度' && !input();
  await pointer(toolButton('text'));
  await pointer(text());
  input().dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
  const pending = latest.controller.current.commit();
  flushSync(() => root.unmount());
  report.checks.unmountResolvesWaitingCommit = (await pending)===false;
  host.remove();
  return report;
};
`

type CanvasAudit = {
  checks: Record<string, boolean>
  measurements: unknown[]
  error?: string
}

async function runCanvasAudit(): Promise<CanvasAudit> {
  const temporaryRoot = join(workspaceRoot, 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  await mkdir(evidenceRoot, { recursive: true })
  const directory = await mkdtemp(join(temporaryRoot, 'annotation-text-behavior-'))
  const cleanupTarget = resolve(directory)
  const cleanupRelativePath = relative(resolve(temporaryRoot), cleanupTarget)
  if (!cleanupRelativePath || cleanupRelativePath.startsWith('..') || isAbsolute(cleanupRelativePath))
    throw new Error('Canvas audit cleanup path escaped tmp/renderer-tests')
  const resolvedModuleId = `\0${moduleId}`
  const server = await createServer({
    configFile: false,
    root: appRoot,
    cacheDir: join(directory, 'vite-cache'),
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-annotation-text-behavior',
        enforce: 'pre',
        resolveId: (id) => (id === moduleId ? resolvedModuleId : undefined),
        load: (id) => (id === resolvedModuleId ? browserAuditModule : undefined),
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url !== '/__annotation-text-behavior') return next()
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
    server: { host: '127.0.0.1', port: 0 },
  })
  const mainPath = join(directory, 'main.cjs')
  const mainSource = `
const {app, BrowserWindow, ipcMain} = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
app.commandLine.appendSwitch('disable-gpu');
app.setPath('userData', path.join(__dirname,'user-data'));
app.whenReady().then(async () => {
  const window = new BrowserWindow({show:true,x:20,y:20,width:1100,height:800,
    webPreferences:{backgroundThrottling:false,preload:path.join(__dirname,'preload.cjs')}});
  ipcMain.handle('text-audit-input', async (_event,events) => {
    window.focus();
    window.webContents.focus();
    for (const event of events) {
      const zoom=window.webContents.getZoomFactor();
      window.webContents.sendInputEvent({...event,
        ...(typeof event.x==='number'?{x:Math.round(event.x*zoom),y:Math.round(event.y*zoom)}:{})});
      await new Promise(resolve=>setTimeout(resolve,10));
    }
  });
  ipcMain.handle('text-audit-surface', async (_event,surface) => {
    window.setContentSize(surface.width,surface.height);
    window.webContents.setZoomFactor(surface.zoom);
    await new Promise(resolve=>setTimeout(resolve,80));
    if(surface.capture) await fs.writeFile(path.join(${JSON.stringify(evidenceRoot)},surface.name+'.png'),
      (await window.webContents.capturePage()).toPNG());
  });
  const diagnostics=[];
  window.webContents.on('console-message', details=>diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_TEXT_CANVAS_AUDIT_URL);
  let ready=false;
  for(let attempt=0;attempt<200;attempt++){
    if(await window.webContents.executeJavaScript("typeof window.__runTextCanvasAudit==='function'")){
      ready=true;break;
    }
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  if(!ready)throw Error('Canvas audit did not initialize: '+diagnostics.join(' | '));
  const result=await window.webContents.executeJavaScript(
    "window.__runTextCanvasAudit().catch(error=>({...window.__textCanvasReport,error:String(error),stack:error.stack,body:document.body.innerText}))",true);
  await fs.writeFile(path.join(${JSON.stringify(evidenceRoot)},'result.json'),JSON.stringify({
    ...result,diagnostics,
    verificationKind:'source components in an isolated Electron window',
    runtime:{electron:process.versions.electron,chromium:process.versions.chrome,node:process.versions.node}
  },null,2));
  app.exit(0);
}).catch(error=>{process.stderr.write(String(error.stack||error));app.exit(1)});
`
  try {
    await writeFile(mainPath, mainSource)
    await writeFile(
      join(directory, 'preload.cjs'),
      `const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('textAuditInput',events=>ipcRenderer.invoke('text-audit-input',events));
contextBridge.exposeInMainWorld('textAuditSurface',surface=>ipcRenderer.invoke('text-audit-surface',surface));`,
    )
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Canvas audit port unavailable')
    await new Promise<void>((resolve, reject) => {
      const child = spawn(createRequire(import.meta.url)('electron') as string, [mainPath], {
        cwd: appRoot,
        windowsHide: true,
        env: {
          ...process.env,
          HOODMAGIC_TEXT_CANVAS_AUDIT_URL: `http://127.0.0.1:${address.port}/__annotation-text-behavior`,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stderr = ''
      const timer = setTimeout(() => {
        child.kill()
        reject(new Error(`Canvas audit timed out: ${stderr}`))
      }, 60_000)
      child.stderr.on('data', (data) => {
        stderr += String(data)
      })
      child.once('error', (error) => {
        clearTimeout(timer)
        reject(error)
      })
      child.once('close', (code) => {
        clearTimeout(timer)
        if (code === 0) resolve()
        else reject(new Error(`Canvas audit exited ${String(code)}: ${stderr}`))
      })
    })
    return JSON.parse(await readFile(join(evidenceRoot, 'result.json'), 'utf8')) as CanvasAudit
  } finally {
    await server.close()
    await rm(cleanupTarget, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

it('preserves existing text editing, composition, undo and media-local input behavior in Electron', async () => {
  const audit = await runCanvasAudit()
  const diagnostic = JSON.stringify({ checks: audit.checks, error: audit.error, measurements: audit.measurements })
  expect(audit.error, diagnostic).toBeUndefined()
  const expected = [
    'newTextIsEmpty',
    'focusedAtClick',
    'toolSwitchCommitsOnce',
    'undoCreation',
    'redoCreation',
    'textClickReopensOriginal',
    'escapeRestoresOriginal',
    'selectClickOnlySelects',
    'selectDoubleClickReopens',
    'enterAddsNewline',
    'ctrlEnterCompletes',
    'textDoubleClickKeepsIdentity',
    'doneCompletesOriginal',
    'undoTextEdit',
    'redoTextEdit',
    'compositionKeysDoNotCommitOrEscape',
    'compositionCancelKeepsSession',
    'compositionDefersTool',
    'compositionEndFinalInputOnce',
    'controllerKeepsLastCharacter',
    'controllerDoesNotChooseTool',
    'inputKeysContained',
    'thumbnailContainsOnlyText',
    'emptyNewTextDoesNotCommit',
    'whitespaceTextDoesNotCreateObject',
    'cancelNewTextDoesNotCommit',
    'emptyExistingTextDeletes',
    'undoEmptyDeletion',
    'caretAndPlaceholderContrast',
    'narrowWideZoomReachable',
    'mediaGeometryPreserved',
    'overLimitRetainsInput',
    'retryAfterValidation',
    'unmountResolvesWaitingCommit',
  ]
  expect(audit.checks, diagnostic).toEqual(Object.fromEntries(expected.map((key) => [key, true])))
  expect(audit.measurements).toHaveLength(5)
}, 90_000)
