import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const output = join(appRoot, '../../output/ui-interaction-2026-10-06/assets')
const browserModule = String.raw`
import {createElement as h} from 'react'; import {createRoot} from 'react-dom/client'; import {flushSync} from 'react-dom';
import {createPrimaryWorkflow} from '@hoodmagic/video-core';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
import {NodeUploadControl} from '/src/renderer/src/components/workflow/WorkflowNodeMediaControls.tsx';
import {TextGenerationAttachmentControls} from '/src/renderer/src/components/workflow/TextGenerationAttachmentControls.tsx';
import {TextGenerationWorkflowNode} from '/src/renderer/src/components/workflow/TextGenerationWorkflowNode.tsx';
import {ReactFlowProvider} from '@xyflow/react';
import {CanvasReferencePicker} from '/src/renderer/src/components/workflow/CanvasReferencePicker.tsx';
import {CanvasAssetDrawer} from '/src/renderer/src/features/canvas/components/CanvasAssetDrawer.tsx';
import {PopoverBoundaryProvider} from '/src/renderer/src/components/PopoverBoundaryContext.tsx';
import '/src/renderer/src/styles/renderer.css';
const settle=()=>new Promise(r=>setTimeout(r,60));
const host=document.getElementById('root'); const root=createRoot(host);
const checks={}; const calls=[]; let kind='upload'; let frame=0; let uploading=false; let mode='reference';
let seed=createPrimaryWorkflow('upload-ui'); const base=seed.nodes.find(n=>n.type==='video_generation');
const stageRef={current:null}; let pendingInput; let textFinish;
const originalClick=HTMLInputElement.prototype.click;
HTMLInputElement.prototype.click=function(){if(this.type==='file'){pendingInput=this;return} originalClick.call(this)};
const local={id:'local',name:'Local image.png',assetType:'Image',status:'Active',libraryKind:'local',assetUrl:'asset://local',url:'hoodmagic-image://artifact/local',originalAvailability:'available'};
const assets=[local,{...local,id:'cloud',name:'Cloud image.png',libraryKind:'public_url',url:'https://fixture.hoodmagic.test/cloud.png'},
 {...local,id:'generated',name:'Generated cinematic scene with a very long descriptive original filename that stays readable.png',url:'hoodmagic-image://artifact/generated'},
 {...local,id:'failed',name:'Preview fails.png',url:'hoodmagic-image://artifact/fail'},
 {...local,id:'missing',name:'Missing original.png',originalAvailability:'missing'},
 {...local,id:'processing',name:'Processing.png',status:'Processing'},
 {...local,id:'video',name:'Video with cover.mp4',assetType:'Video',url:'hoodmagic-media://artifact/video',thumbnailUrl:'hoodmagic-image://artifact/cover'},
 {...local,id:'audio',name:'Audio sample.wav',assetType:'Audio',url:'hoodmagic-media://artifact/audio',videoInputMediaFacts:{durationSeconds:12,mimeType:'audio/wav',sizeBytes:10}}];
let pickerProps={}; let selected=['cloud']; let queryError; let refreshing=false;
const labels={assets:'Assets',activeAssets:'Library assets',closeAssets:'Close assets',searchAssetsLabel:'Search assets',searchAssets:'Search assets',refreshAssets:'Refresh assets',assetFilterAll:'All',dragAsset:'Add or drag'};
const textNode={id:'text-1',type:'text_generation',position:{x:0,y:0},data:{providerId:'p',model:'m',label:'Text',prompt:'',temperature:0.4,maxTokens:256}};
window.videoTool={importTextGenerationInput:()=>new Promise(resolve=>{textFinish=resolve})};
function render(){
 const node={...base,data:{...base.data,generationMode:mode}};
 const workflow={...seed,id:frame?'other':'upload-ui',projectId:frame?'other-project':'upload-project',nodes:[node,textNode],edges:[]};
 const actions={language:'en',workflow,mutationsDisabled:false,runsByNodeId:new Map(),runningNodeIds:new Set(),modifiedNodeIds:new Set(),uploadingAssetNodeIds:new Set(uploading?[node.id]:[]),getMentionCandidates:()=>[],hasMentionConsumers:()=>false,onPromptChange:()=>{},onPromptMentionSelect:()=>false,onRunNode:()=>{},getRunDisabledReason:()=>undefined,
 onUploadContextFiles:(...args)=>calls.push(args),onUploadAssetFiles:(...args)=>calls.push(args),onOpenContextPicker:()=>{},onOpenAssetPicker:()=>{},
 videoModelOptions:[{id:node.data.modelConfigId,inputRules:{supportsDocumentAttachments:true}}],
 textModelOptions:[{id:'m',label:'Text',providerId:'p',model:'m',supportsImageInput:true}],onUpdateText:(...args)=>calls.push(args)};
 const content=kind==='upload'?h('div',{id:'anchor',style:{position:'absolute',left:'44px',top:'44px'}},h(NodeUploadControl,{nodeId:node.id,mediaType:'Video'}))
 :kind==='text'?h(ReactFlowProvider,null,h('div',{style:{position:'absolute',left:'44px',top:'44px'}},h(TextGenerationWorkflowNode,{id:textNode.id,data:textNode.data,selected:true}),h(TextGenerationAttachmentControls,{node:textNode,disabled:false,uploadOnly:true})))
 :kind==='picker'?h(CanvasReferencePicker,{language:'en',mediaType:'Image',assets,currentCount:0,position:{x:12,y:12},selectedAssetIds:selected,queryError,refreshing,onSelect:a=>calls.push(a.id),onClose:()=>{},onRefresh:()=>{},...pickerProps})
 :h(CanvasAssetDrawer,{labels,language:'en',drawerRef:null,search:'',filter:'All',counts:{All:8,Image:6,Video:1,Audio:1,Text:0},items:assets.map(asset=>({kind:'asset',asset})),emptyLabel:'No assets',refreshing,queryError,selectedAssetIds:selected,mutationsDisabled:false,nodeCapacityAvailable:true,resizeHandle:{label:'Resize',side:'end',value:340,minimum:220,maximum:640,onStart:()=>{},onKeyDown:()=>{}},onClose:()=>{},onSearchChange:()=>{},onRefresh:()=>{},onFilterChange:()=>{},onAddAsset:id=>calls.push(id),onAddText:()=>{}});
 flushSync(()=>root.render(h('div',{className:'canvas-workbench',style:{position:'relative',height:'100vh'}},h('div',{className:'canvas-stage',ref:el=>stageRef.current=el,style:{position:'absolute',inset:'0',transform:'none'}},h(PopoverBoundaryProvider,{boundaryRef:stageRef},h(WorkflowNodeActionsProvider,{value:actions},content))))));
}
async function click(selector){const el=document.querySelector(selector);if(!el)throw Error('Missing '+selector);flushSync(()=>el.click());await settle()}
function fileChange(name='same.png',type='image/png',content='fixture'){const dt=new DataTransfer();dt.items.add(new File([content],name,{type}));pendingInput.files=dt.files;flushSync(()=>pendingInput.dispatchEvent(new Event('change',{bubbles:true})))}
async function chooseUploadAction(){const button=document.querySelector('.node-upload-menu__action:has(svg.lucide-upload)');if(!button||button.disabled)throw Error('Missing enabled local-file upload command');pendingInput=undefined;flushSync(()=>button.click());await settle();if(!pendingInput)throw Error('Local-file upload did not capture its file input')}
async function chooseFile(){
 pendingInput=undefined;await click('.node-upload-trigger');
 if(kind==='text'){
  const menu=document.querySelector('.node-upload-menu'),commands=[...(menu?.querySelectorAll('.node-upload-menu__action')??[])];
  const labels=commands.map(command=>command.textContent.trim());
  if(pendingInput||menu?.getAttribute('role')!=='dialog'||JSON.stringify(labels)!==JSON.stringify(['Local file','Library']))throw Error('Text header must offer only local-file and library document sources before selection');
  flushSync(()=>commands[0].click());await settle();
  if(!pendingInput||pendingInput.accept!=='.md,text/markdown'||pendingInput.multiple||document.querySelector('.node-upload-menu'))throw Error('Local-file document source must select one Markdown file and close its menu');
 }else await chooseUploadAction()
}
window.__runAssetsAudit=async()=>{
 document.documentElement.dataset.theme='dark';render();await settle();await click('.node-upload-trigger');
 const panel=document.querySelector('.node-upload-menu');checks.compact=panel.getBoundingClientRect().width===240;checks.dialog=panel.getAttribute('role')==='dialog'&&document.querySelector('.node-upload-trigger').getAttribute('aria-haspopup')==='dialog';
 checks.hiddenFile=[...document.querySelectorAll('input[type=file]')].every(el=>el.hidden&&getComputedStyle(el).display==='none');
 checks.noRoleSelector=!panel.querySelector('.select-menu-button');checks.singleSameType=document.querySelector('.node-upload-menu__file-input').accept==='video/*'&&!document.querySelector('.node-upload-menu__file-input').multiple;
 await chooseUploadAction();checks.commandClosed=!document.querySelector('.node-upload-menu');
 pendingInput.dispatchEvent(new Event('cancel'));fileChange();checks.cancelNoUpload=calls.length===0;
 await chooseFile();frame=1;render();await settle();frame=0;render();await settle();fileChange();checks.roundTripInvalidated=calls.length===0;
 await chooseFile();mode='edit';render();await settle();mode='reference';render();await settle();fileChange();checks.modeInvalidated=calls.length===0;
 await chooseFile();fileChange();await settle();await chooseFile();fileChange();await settle();checks.sameFile=calls.length===2&&pendingInput.value==='';
 uploading=true;render();await settle();checks.busyDisabled=document.querySelector('.node-upload-trigger').disabled;uploading=false;
 render();await settle();const savedBridge=window.videoTool;window.videoTool=undefined;
 checks.noTopAttachmentSemantics=!document.querySelector('.node-upload-menu details');window.videoTool=savedBridge;
 kind='text';render();await settle();await chooseFile();checks.textHeaderDocumentOnly=pendingInput.accept==='.md,text/markdown'&&!pendingInput.multiple&&!document.querySelector('.node-upload-menu');
 pendingInput.dispatchEvent(new Event('cancel'));fileChange('cancel.md','text/markdown');await settle();checks.textCancelNoImport=!textFinish;
 await chooseFile();frame=1;render();await settle();frame=0;render();await settle();fileChange('stale.md','text/markdown');await settle();checks.textDialogInvalidated=!textFinish;
 await chooseFile();fileChange('same.md','text/markdown','# fixture');await settle();frame=1;render();await settle();frame=0;render();await settle();
 const original={kind:'markdown',inputId:'a'.repeat(64),contentHash:'a'.repeat(64),contentIdentity:'sha256:'+ 'a'.repeat(64),name:'same.md',sizeBytes:9,characterCount:9};
 textFinish(original);await settle();checks.textLateNoUpdate=calls.length===2&&!document.querySelector('dialog[open]');
 textFinish=undefined;await chooseFile();fileChange();await settle();checks.textRejectsNonMarkdown=!textFinish&&!document.querySelector('dialog[open]');
 await chooseFile();fileChange('same.md','text/markdown','# fixture');await settle();if(!textFinish)throw Error('Header Markdown import did not reach the input API');textFinish(original);await settle();
 const documentDialog=document.querySelector('dialog[open]'),documentDraft=documentDialog?.querySelector('textarea');checks.textStagesDocumentOnly=documentDraft?.value==='# fixture'&&calls.length===2&&documentDialog.dataset.importedOriginalIdentity===original.contentIdentity;
 if(!documentDialog)throw Error('Header Markdown import did not open document editor');const cancel=[...documentDialog.querySelectorAll('button')].find(button=>button.textContent==='Cancel');if(!cancel)throw Error('Document editor cancel missing');cancel.click();await settle();checks.textCancelPreservesDocument=calls.length===2&&!document.querySelector('dialog[open]');
 kind='picker';render();await settle();
 const rows=[...document.querySelectorAll('[role=option]')];checks.selectedNotActive=rows.filter(r=>r.getAttribute('aria-selected')==='true').length===1&&rows[1].getAttribute('aria-selected')==='true'&&rows[0].getAttribute('aria-selected')==='false';
 rows[2].dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));await settle();checks.hoverNotSelection=rows[2].getAttribute('aria-selected')==='false';
 const input=document.querySelector('[role=combobox]');flushSync(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true})));await settle();flushSync(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));await settle();checks.keyboardSelect=calls.at(-1)==='local';
 const before=calls.length;flushSync(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true})));await settle();flushSync(()=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));await settle();checks.missingBlocked=calls.length===before;
 for(let i=0;i<30&&rows.slice(0,4).some(row=>row.querySelector('[data-preview-state=loading]'));i++)await settle();
 checks.previewFailedSelectable=rows[3].querySelector('[data-preview-state=preview_failed]')!==null&&!rows[3].disabled;
 checks.realImagesLoaded=rows.slice(0,3).every(row=>row.querySelector('img')?.naturalWidth>0);
 checks.rawIdHidden=!rows.some(row=>row.querySelector('small')?.textContent===row.id);
 const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Cloud');input.dispatchEvent(new Event('input',{bubbles:true}));await settle();pickerProps={currentCount:1};queryError='Query failed';render();await settle();checks.refreshKeepsQuery=document.querySelector('[role=combobox]').value==='Cloud'&&document.body.innerText.includes('Showing previous data')&&!document.body.innerText.includes('No active Image');
 pickerProps={currentCount:9};queryError=undefined;render();await settle();checks.quotaBlocked=[...document.querySelectorAll('[role=option]')].every(row=>row.disabled);
 kind='drawer';queryError='Query failed';render();await settle();checks.drawerStale=!!document.querySelector('.canvas-assets-query-error')&&document.querySelectorAll('.canvas-asset-item').length===8;checks.noBackgroundPlayers=document.querySelectorAll('video,audio').length===0;checks.videoCover=!![...document.querySelectorAll('.canvas-asset-item')].find(el=>el.title.startsWith('Video')).querySelector('img');
 const audio=document.querySelector('.canvas-asset-item[data-selection-id="audio"]');checks.audioRealDuration=audio?.title==='Audio sample.wav · Add or drag · 0:12'&&audio.querySelector('.canvas-asset-item-copy small')?.textContent==='Audio·Local·wav';
 checks.drawerMissingDisabled=[...document.querySelectorAll('.canvas-asset-item')].find(el=>el.title.startsWith('Original missing')).disabled;
 window.__assetScreens=async(theme)=>{document.documentElement.dataset.theme=theme;kind='drawer';queryError='Query failed';render();await settle();return {viewport:{width:innerWidth,height:innerHeight},listScroll:document.querySelector('.canvas-asset-list').scrollHeight>document.querySelector('.canvas-asset-list').clientHeight}};
 window.__nativeAssetTarget=async()=>{document.documentElement.dataset.theme='dark';kind='picker';pickerProps={currentCount:0};queryError=undefined;render();await settle();const r=document.querySelector('[role=combobox]').getBoundingClientRect();return {x:r.left+20,y:r.top+r.height/2}};
 window.__nativeAssetResult=()=>({selected:calls.at(-1),active:document.activeElement?.getAttribute('role')});
 window.__uploadCorner=async(x,y,scale)=>{kind='upload';queryError=undefined;render();await settle();if(document.querySelector('.node-upload-menu'))await click('.node-upload-trigger');const anchor=document.getElementById('anchor');anchor.style.left=x+'px';anchor.style.top=y+'px';anchor.style.transform='scale('+scale+')';await click('.node-upload-trigger');await settle();const r=document.querySelector('.node-upload-menu').getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,inside:r.left>=11&&r.top>=11&&r.right<=innerWidth-11&&r.bottom<=innerHeight-11}};
 return {checks,calls:calls.map(call=>typeof call==='string'?call:call.slice(0,1))};
};`

it('exercises production upload/picker/drawer components in Electron with complete CSS and local-only previews', async () => {
  await mkdir(output, { recursive: true })
  const tmpRoot = join(appRoot, '../../tmp/renderer-tests')
  await mkdir(tmpRoot, { recursive: true })
  const tmp = await mkdtemp(join(tmpRoot, 'assets-'))
  const id = 'virtual:hoodmagic-assets-audit.js'
  const server = await createServer({
    root: appRoot,
    configFile: false,
    cacheDir: join(tmp, 'vite-cache'),
    logLevel: 'silent',
    plugins: [
      {
        name: 'assets-audit',
        resolveId: (value) => (value === id ? `\0${id}` : undefined),
        load: (value) => (value === `\0${id}` ? browserModule : undefined),
        configureServer(s) {
          s.middlewares.use(async (req, res, next) => {
            if (req.url !== '/__assets-audit') return next()
            res.setHeader('Content-Type', 'text/html')
            res.end(
              await s.transformIndexHtml(
                req.url,
                `<!doctype html><html><body style="margin:0"><div id="root"></div><script type="module" src="/@id/${id}"></script></body></html>`,
              ),
            )
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0 },
  })
  const main = String.raw`
const {app,BrowserWindow,protocol,session}=require('electron');const fs=require('node:fs/promises');const path=require('node:path');
app.setPath('userData',process.env.ASSET_PROFILE);app.commandLine.appendSwitch('disable-gpu');
protocol.registerSchemesAsPrivileged([{scheme:'hoodmagic-image',privileges:{standard:true,secure:true,supportFetchAPI:true}},{scheme:'hoodmagic-media',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100"><rect width="160" height="100" fill="#536b88"/><circle cx="100" cy="40" r="24" fill="#d1bd87"/></svg>';
app.whenReady().then(async()=>{
protocol.handle('hoodmagic-image',req=>new Response(req.url.endsWith('/fail')?'missing':svg,{status:req.url.endsWith('/fail')?404:200,headers:{'Content-Type':'image/svg+xml'}}));
session.defaultSession.webRequest.onBeforeRequest({urls:['https://*/*','http://*/*']},(d,cb)=>{
if(d.url.startsWith('https://fixture.hoodmagic.test/'))cb({redirectURL:'hoodmagic-image://artifact/cloud'});else if(d.url.startsWith(process.env.ASSET_URL.split('/__')[0]))cb({});else cb({cancel:true});
});
const win=new BrowserWindow({width:1264,height:781,show:false,webPreferences:{backgroundThrottling:false}});const errors=[];win.webContents.on('console-message',d=>{if(d.level==='error')errors.push(d.message)});
await win.loadURL(process.env.ASSET_URL);for(let i=0;i<240;i++){if(await win.webContents.executeJavaScript("typeof window.__runAssetsAudit")==='function')break;await new Promise(r=>setTimeout(r,50))}
const result=await win.webContents.executeJavaScript('window.__runAssetsAudit()',true);result.errors=errors;result.screens=[];
for(const sample of [{width:1264,height:781,zoom:1,theme:'dark'},{width:1264,height:781,zoom:1.25,theme:'light'},{width:1264,height:781,zoom:1.5,theme:'light'},{width:1920,height:1080,zoom:1,theme:'dark'}]){
win.setSize(sample.width,sample.height);win.webContents.setZoomFactor(sample.zoom);await new Promise(r=>setTimeout(r,100));
const facts=await win.webContents.executeJavaScript('window.__assetScreens('+JSON.stringify(sample.theme)+')',true);
await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');await new Promise(r=>setTimeout(r,250));
const name='assets-'+sample.width+'-'+sample.theme+'-'+sample.zoom+'.png';await fs.writeFile(path.join(process.env.ASSET_OUTPUT,name),(await win.webContents.capturePage()).toPNG());result.screens.push({...sample,...facts,name});
}
win.setSize(1264,781);win.webContents.setZoomFactor(1);result.corners=[];
const pointer=await win.webContents.executeJavaScript('window.__nativeAssetTarget()',true);win.webContents.focus();
for(const type of ['mouseMove','mouseDown','mouseUp'])win.webContents.sendInputEvent({type,x:Math.round(pointer.x),y:Math.round(pointer.y),button:'left',clickCount:1});
await new Promise(r=>setTimeout(r,100));
for(const key of ['Home','Return']){win.webContents.sendInputEvent({type:'keyDown',keyCode:key});win.webContents.sendInputEvent({type:'keyUp',keyCode:key});await new Promise(r=>setTimeout(r,100));}
const native=await win.webContents.executeJavaScript('window.__nativeAssetResult()');result.checks.nativePointerKeyboard=native.selected==='local'&&native.active==='combobox';
await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');await new Promise(r=>setTimeout(r,250));
await fs.writeFile(path.join(process.env.ASSET_OUTPUT,'reference-picker-dark.png'),(await win.webContents.capturePage()).toPNG());
for(const corner of [{x:14,y:14,scale:.6},{x:1120,y:14,scale:1.8},{x:14,y:620,scale:1.8},{x:1120,y:620,scale:.6}]){
const facts=await win.webContents.executeJavaScript('window.__uploadCorner('+[corner.x,corner.y,corner.scale].join(',')+')',true);result.corners.push({...corner,...facts});await new Promise(r=>setTimeout(r,250));await fs.writeFile(path.join(process.env.ASSET_OUTPUT,'upload-'+corner.x+'-'+corner.y+'.png'),(await win.webContents.capturePage()).toPNG());
}
await fs.writeFile(path.join(process.env.ASSET_OUTPUT,'electron-assets.json'),JSON.stringify(result,null,2));
console.log('ASSETS_AUDIT:'+JSON.stringify(result));app.exit(0);
}).catch(e=>{console.error(e.stack);app.exit(1)});`
  try {
    await writeFile(join(tmp, 'main.cjs'), main)
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw Error('No server port')
    const result = await new Promise<string>((resolve, reject) => {
      const child = spawn(createRequire(import.meta.url)('electron') as string, [join(tmp, 'main.cjs')], {
        cwd: appRoot,
        windowsHide: true,
        env: {
          ...process.env,
          ASSET_PROFILE: join(tmp, 'profile'),
          ASSET_OUTPUT: output,
          ASSET_URL: `http://127.0.0.1:${address.port}/__assets-audit`,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(Error(`Assets audit timeout ${stderr}`))
      }, 60_000)
      child.stdout.on('data', (chunk) => {
        stdout += chunk
      })
      child.stderr.on('data', (chunk) => {
        stderr += chunk
      })
      child.once('error', reject)
      child.once('close', (code) => {
        clearTimeout(timeout)
        code === 0 ? resolve(stdout) : reject(Error(`Assets audit exited ${code}: ${stdout} ${stderr}`))
      })
    })
    const line = result.split(/\r?\n/).find((value) => value.startsWith('ASSETS_AUDIT:'))
    if (!line) throw Error(result)
    const audit = JSON.parse(line.slice('ASSETS_AUDIT:'.length)) as {
      checks: Record<string, boolean>
      corners: { inside: boolean }[]
    }
    for (const [name, passed] of Object.entries(audit.checks)) expect(passed, name).toBe(true)
    expect(audit.corners.every((corner) => corner.inside)).toBe(true)
  } finally {
    await server.close()
  }
}, 90_000)
