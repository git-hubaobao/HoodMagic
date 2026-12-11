import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { createServer } from 'vite'
import { expect, it } from 'vitest'
import { ImageReferenceStagingService } from '../../../../main/images/imageReferenceStagingService'
import {
  type ImageArtifactProtocolHandler,
  registerImageArtifactProtocol,
} from '../../../../main/images/registerImageArtifactProtocol'
import { projectStagedReference } from '../../../../main/images/registerImageIpcProjection'

// Formal React composers + actual Main staging/projection/protocol modules.
// OS file-dialog selection is injected; no supplier, production profile or user files.
const module = `
import {createElement as h,useRef,useState} from 'react'; import{createRoot}from'react-dom/client'; import{flushSync}from'react-dom';
import{ImageGenerationComposer}from'/src/renderer/src/views/generation/ImageGenerationComposer.tsx';
import{VideoGenerationComposer}from'/src/renderer/src/views/generation/VideoGenerationComposer.tsx';
import{ChatComposerShell}from'/src/renderer/src/components/generation/ChatComposerShell.tsx';
import{TemplateTextButton}from'/src/renderer/src/features/templates/TemplateTextButton.tsx';
import{useTemplateTextTarget}from'/src/renderer/src/features/templates/useTemplateTextTarget.ts';
import{getCopy}from'/src/renderer/src/i18n/index.ts';
import{serializePromptMentionEditor}from'/src/renderer/src/components/workflow/promptMentionEditorDom.ts';
import '/src/renderer/src/styles/renderer.css'; import '/src/renderer/src/features/templates/templates.css';
const bridge=window.__chatChain;
const settle=()=>new Promise(r=>setTimeout(r,60));
const check=(v,m)=>{if(!v)throw Error(m)};
const wait=async(fn,m)=>{for(let i=0;i<160;i++){const value=fn();if(value)return value;await settle()}throw Error(m)};
const host=document.createElement('div');host.className='dream-generate-shell';host.style.cssText='width: min(996px,calc(100vw - 48px));margin:24px auto;height:auto';document.body.append(host);
const root=createRoot(host);let latest,request,setOwner,setKind,setLang;let generations=0;
const cap={operations:{edit:'ready',extend:'ready',text_only:'ready',reference:'ready'},supportedResolutions:['720p'],supportedRatios:['16:9','adaptive'],durationMin:4,durationMax:30,supportedDurations:[5],inputRules:{imageMax:4,videoMax:1,audioMax:1}};
const Harness=()=>{const[owner,ownerUpdate]=useState('A'),[kind,kindUpdate]=useState('image'),[language,langUpdate]=useState('en');
 const[prompt,setPrompt]=useState('abcdef'),[refs,setRefs]=useState([]),[operation,setOperation]=useState('text_only');const input=useRef(null),videoInput=useRef(null),frameSelection=useRef({role:undefined});
 setOwner=ownerUpdate;setKind=kindUpdate;setLang=langUpdate;
 const imageTarget=useTemplateTextTarget({kind:'chat',workspaceItemId:owner,field:'imagePrompt'},prompt,setPrompt);
 const videoTarget=useTemplateTextTarget({kind:'chat',workspaceItemId:owner,field:'videoPrompt'},prompt,setPrompt);
 const api={pickAndStageImageReferences:()=>bridge.rpc('pick'),stageImageReferences:r=>bridge.rpc('stage',{entries:r.entries.map(e=>({...e,bytes:[...new Uint8Array(e.bytes)]}))}),
 releaseImageReferences:r=>bridge.rpc('release',r),listAssets:async()=>({items:[]})};
 const c={language,workspaceItemId:owner,api,imageSubmitting:false,imageReferences:refs,maxReferenceImages:4,replaceImageReferences:setRefs,
 stageImageReferenceReplacement:fn=>fn(),releaseImageReferences:ids=>api.releaseImageReferences({referenceIds:ids}),text:getCopy(language).generate,
 imagePrompt:prompt,setImagePrompt:setPrompt,setImageValidationError:()=>{},handleImageKeyDown:()=>{},imagePromptRef:input,imageTemplateTarget:imageTarget,
 imageModelOptions:[{}],imageModelSelectionValue:'model',imageModelSelectOptions:[{value:'model',label:'Local fixture model'}],selectImageModel:()=>{},
 aspectRatio:'1:1',imageSize:'1024x1024',resolutionTier:'2k',setImageSizing:()=>{},
 selectedImageModel:{id:'model',label:'Local fixture',supportedSizes:['1024x1024'],supportedQualities:['auto'],supportedFormats:['png'],maxOutputCount:1,maxReferenceImages:4},
 imageQuality:'auto',imageOutputFormat:'png',imageOutputCount:1,setImageQuality:()=>{},setImageOutputFormat:()=>{},setImageOutputCount:()=>{},
 canSubmitImage:true,submitImage:()=>{generations++},setMediaKind:kindUpdate,
 prompt,handlePromptChange:setPrompt,handleKeyDown:()=>{},handlePaste:()=>{},videoPromptRef:videoInput,videoTemplateTarget:videoTarget,onOpenPromptTemplates:r=>{request=r},
 videoGenerationMode:operation,setVideoGenerationMode:setOperation,selectedVideoCapabilities:cap,selectedMedia:[],assets:[],tasks:[],
 frameSelectionRef:frameSelection,selectFrameTarget:role=>{frameSelection.current.role=role},openFrameSlot:async()=>{},swapVideoFrames:()=>{},removeMedia:()=>{},uploadFilesToAssetLibrary:async()=>{},
 videoModelConfigId:'model',videoModelSelectionValue:'model',videoModelOptions:[{}],videoModelSelectOptions:[{value:'model',label:'Local fixture video model'}],
 runtimeVideoModels:[{model:{modelConfigId:'model',mediaKind:'video',readiness:'ready',capabilities:cap}}],chatVideoOperation:{revision:0},
 duration:'5',ratio:'16:9',resolution:'720p',videoRatioOptions:['16:9','adaptive'],generateAudio:false,watermark:false,seed:'',useWebSearch:false,returnLastFrame:false,
 setRatio:()=>{},setResolution:()=>{},setDuration:()=>{},setGenerateAudio:()=>{},setWatermark:()=>{},setSeed:()=>{},setUseWebSearch:()=>{},setReturnLastFrame:()=>{},
 selectVideoModel:()=>{},canSubmit:true,submitVideo:()=>{generations++},onRefreshTasks:async()=>{},openAssetLibrary:async()=>{},onError:m=>{throw Error(m)}};
 latest={...c,setRefs,setPrompt,setOperation};return h(ChatComposerShell,{mediaKind:kind},kind==='image'?h(ImageGenerationComposer,{controller:c,secondaryActions:h(TemplateTextButton,{variant:'canvas',target:imageTarget,label:'Image prompt',language,inputRef:input,onOpen:c.onOpenPromptTemplates})}):h(VideoGenerationComposer,{controller:c}));};
const button=label=>[...document.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label);
const click=async target=>{check(target,'Missing click target');check(!target.disabled,'Disabled click target: '+target.getAttribute('aria-label'));const r=target.getBoundingClientRect();check(r.width>0&&r.height>0,'Empty click target');const x=r.x+r.width/2,y=r.y+r.height/2;check(target.contains(document.elementFromPoint(x,y)),'Occluded click target: '+target.getAttribute('aria-label'));await bridge.pointer({x,y});await settle()};
const capture=async label=>{await settle();await bridge.capture(label)};
const input=()=>host.querySelector('textarea');
async function run(){
 const checks={};flushSync(()=>root.render(h(Harness)));await settle();
 const zero=button('Add references').getBoundingClientRect();check(zero.width===32&&zero.height===32,'Zero material add action is not 32x32');checks.addArea=true;
 await click(button('Add references'));
 // References remain empty while cancellation is still pending; wait for the controller's
 // real ready state instead of using that empty array or the click's fixed settle as completion.
 await wait(()=>host.querySelector('.image-reference-tray')?.getAttribute('aria-busy')==='false'&&!button('Add references').disabled,'Cancelled picker did not become ready');
 check(latest.imageReferences.length===0,'Cancelled picker changed draft');
 await click(button('Add references'));await wait(()=>latest.imageReferences.length===1,'Picker did not stage');
 await wait(()=>host.querySelector('.chat-material-tray img')?.naturalWidth>0,'Controlled picked thumbnail did not decode');
 check(host.querySelector('img').src.startsWith('hoodmagic-image://staged-reference/'),'Renderer did not use controlled staged route');checks.pickPreview=true;
 await click(button('Preview picked.png'));await wait(()=>document.querySelector('.chat-material-preview img')?.naturalWidth>0,'Preview did not decode');
 await capture('single-preview-en');await click(button('Close preview'));checks.previewPointer=true;
 const bytes=await bridge.rpc('bytes');const file=()=>new File([new Uint8Array(bytes)],'pasted.png',{type:'image/png'});
 const paste=new DataTransfer();paste.items.add(file());input().dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:paste}));
 await wait(()=>latest.imageReferences.length===2,'Prompt paste did not stage');checks.pastePreview=true;
 const drop=new DataTransfer();drop.items.add(new File([new Uint8Array(bytes)],'dropped.png',{type:'image/png'}));
 host.querySelector('.chat-composer-material-scope').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer:drop}));
 await wait(()=>latest.imageReferences.length===3,'Drop did not stage');checks.dropPreview=true;
 input().focus();input().setSelectionRange(2,4);
 await click(button('Browse 3 inputs'));await wait(()=>document.querySelector('.composer-material-popover'),'Multi-image browser not open');
 await wait(()=>[...document.querySelectorAll('.composer-material-popover img')].every(img=>img.naturalWidth>0),'Stack images did not load');
 await capture('three-inputs-en');
 const middle=latest.imageReferences[1].referenceId;
 await click(button('Remove pasted.png'));await wait(()=>latest.imageReferences.length===2,'Middle image not removed');
 check(latest.imageReferences.every(r=>r.referenceId!==middle),'Wrong reference removed');
 check(input().selectionStart===2&&input().selectionEnd===4,'Material removal changed prompt selection');
 document.querySelector('.composer-material-popover').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
 await settle();check(!document.querySelector('.composer-material-popover'),'Escape failed to close material browser');checks.multiIdentityAndSelection=true;
 const template=button('Prompts · Image prompt');check(template?.closest('.media-composer__parameters'),'Image template is not in parameter row');
 await click(template);request.target.apply('X','insert');await wait(()=>input().value==='abXef','Template insert ignored captured selection');
 check(generations===0,'Template insertion generated');checks.imageTemplateSelection=true;
 await bridge.rpc('save',{items:latest.imageReferences});flushSync(()=>latest.setRefs([]));await settle();
 const restored=await bridge.rpc('restore');flushSync(()=>latest.setRefs(restored));await wait(()=>host.querySelector('img')?.naturalWidth>0,'Restored draft preview did not load');checks.restorePreview=true;
 const unavailable={...restored[0],referenceId:'22222222-2222-4222-8222-222222222222',name:'missing.png',previewUrl:'hoodmagic-image://staged-reference/22222222-2222-4222-8222-222222222222'};
 flushSync(()=>latest.setRefs([unavailable]));await wait(()=>host.textContent.includes('Preview unavailable; add again'),'Broken preview has no recoverable local fallback');check(button('Preview missing.png')?.title.includes('missing.png'),'Broken preview lost the name tooltip');checks.unavailablePreview=true;
 flushSync(()=>latest.setRefs(restored));await settle();
 await bridge.viewport({width:1264,height:781,zoom:1.25});document.documentElement.dataset.theme='light';flushSync(()=>setLang('zh'));await capture('chat-narrow-zh-125');
 await bridge.viewport({width:1264,height:781,zoom:1.5});await capture('chat-narrow-zh-150');
 check(input().getBoundingClientRect().width>300,'Prompt squeezed into a narrow column');const send=button(getCopy('zh').generate.image.composer.submit).getBoundingClientRect();check(send.right<=innerWidth&&send.bottom<=innerHeight,'Send inaccessible at 150%');checks.narrowGeometry=true;
 await bridge.viewport({width:1920,height:1080,zoom:1});document.documentElement.dataset.theme='dark';flushSync(()=>setLang('en'));await capture('chat-wide-en');
 request=undefined;await click(button('Prompts · Image prompt'));const stale=request;flushSync(()=>setOwner('B'));await settle();
 let rejected=false;try{stale.target.apply('STALE','replace')}catch{rejected=true}check(rejected&&input().value==='abXef','Template applied to different project');checks.staleTemplateRejected=true;
 await bridge.rpc('expire');flushSync(()=>latest.setRefs(latest.imageReferences.map(r=>{const{retention,...rest}=r;return{...rest,expiresAt:'2000-01-01T00:00:00Z'}})));await settle();
 check(!host.querySelector('.chat-material-tray img')&&host.textContent.includes('Expired')===false,'Expired images still loaded');
 await click(button('Browse 2 inputs'));await wait(()=>document.querySelector('.composer-material-popover'),'Expired browser missing');check(document.querySelector('.composer-material-popover').textContent.includes('Expired; add again'),'Expiry not communicated');
 await capture('expired-reference');document.querySelector('.composer-material-popover').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await settle();checks.expirySafe=true;
 flushSync(()=>{setKind('video');latest.setOperation('text_only')});await settle();
 const video=button('Prompts · Video prompt');check(video?.closest('.media-composer__parameters'),'Video template not in parameter row');await click(video);check(request.target.owner.field==='videoPrompt','Video template wrong target');checks.videoTemplate=true;
 for(const operation of ['edit','extend']){flushSync(()=>latest.setOperation(operation));await settle();const instructions=host.querySelector('.unified-video-prompt-editor__body')??host.querySelector('textarea');check(instructions,'Missing operation editor');
  if(instructions.isContentEditable){instructions.textContent='abcdef';instructions.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:'abcdef'}))}
  else{const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(instructions,'abcdef');instructions.dispatchEvent(new Event('input',{bubbles:true}))}
  await settle();instructions.focus();if(instructions.isContentEditable){const range=document.createRange();range.setStart(instructions.firstChild,2);range.setEnd(instructions.firstChild,4);const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range)}else instructions.setSelectionRange(2,4);
  const label=operation==='edit'?'Video edit instructions':'Video extension instructions';const trigger=button('Prompts · '+label);check(trigger?.closest('.media-composer__parameters'),'Operation template not in parameter row');await click(trigger);check(request.target.owner.field.startsWith('video:'+operation+':')&&request.target.owner.field.endsWith(':prompt'),'Operation template wrong target');check(request.target.selection.start===2&&request.target.selection.end===4,'Operation target failed to capture the editor selection');request.target.apply('X','insert');await wait(()=>{const editor=host.querySelector('.unified-video-prompt-editor__body')??host.querySelector('textarea');return(editor.isContentEditable?serializePromptMentionEditor(editor):editor.value)==='abXef'},'Operation selection lost');await capture('video-'+operation+'-toolbar');}
 check(generations===0,'Browsing or templates generated a task');checks.editExtendTemplates=true;
 for(const [mode,count] of [['first_frame',1],['last_frame',1],['first_last_frame',2]]){flushSync(()=>latest.setOperation(mode));await settle();check(host.querySelectorAll('[data-frame-role]').length===count,'Single-frame mode forced dual slots');check(host.querySelector('.chat-frame-slot').getBoundingClientRect().width===64,'Frame card width incorrect')}
 check(host.querySelector('.chat-frame-slots__swap').getBoundingClientRect().width>=32,'Swap hit area too small');await capture('chat-frame-slots');checks.frameGeometryAndModes=true;
 root.unmount();return{checks,generations,viewport:{width:innerWidth,height:innerHeight}};
}
run().then(result=>bridge.report({ok:true,result})).catch(error=>bridge.report({ok:false,error:String(error.stack||error)}));
`

it('loads Main-staged images through pick/drop/paste/restore and interacts with formal Chat composers in isolated Electron', async () => {
  const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
  const root = resolve(appRoot, '../..')
  const output = join(root, 'output/ui-compact-correction-2026-10-06/material-chat-composers')
  const tmp = join(root, 'tmp/chat-composer-tests')
  await Promise.all([mkdir(output, { recursive: true }), mkdir(tmp, { recursive: true })])
  const directory = await mkdtemp(join(tmp, 'chain-'))
  const evidence = await mkdtemp(join(output, 'composers-'))
  const png = await sharp({ create: { width: 320, height: 240, channels: 3, background: '#548899' } })
    .png()
    .toBuffer()
  const fixturePath = join(directory, 'picked.png')
  await writeFile(fixturePath, png)
  let now = Date.now(),
    retained: string[] = [],
    draft: unknown[] = [],
    cancelPick = true
  const releases: string[][] = []
  const rpcEvents: { action: string; phase: string; at: number }[] = []
  const service = new ImageReferenceStagingService({
    directory: join(directory, 'staging'),
    now: () => now,
    readDraftReferenceIds: () => retained,
  })
  let protocolHandler!: ImageArtifactProtocolHandler
  registerImageArtifactProtocol(
    {
      rootDirectory: directory,
      handle: (_scheme, handler) => {
        protocolHandler = handler
      },
    },
    () => undefined,
    {
      lookupStagedPreview: (id) => service.readPreview(id),
    },
  )
  const server = await createServer({
    configFile: false,
    root: appRoot,
    cacheDir: join(directory, 'vite-cache'),
    logLevel: 'error',
    resolve: { dedupe: ['react', 'react-dom'] },
    // The HTML entry is virtual, so the cold-cache scanner cannot discover its graph.
    // Prebundle CJS and shared React dependencies together: late discovery previously
    // replaced React chunks mid-load (504 Outdated Optimize Dep) before any RPC ran.
    optimizeDeps: {
      noDiscovery: true,
      include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'lucide-react'],
    },
    plugins: [
      {
        name: 'owned-chat-chain',
        handleHotUpdate: () => [],
        resolveId: (id) => (id === 'virtual:chat-chain' ? '\0virtual:chat-chain' : undefined),
        load: (id) => (id === '\0virtual:chat-chain' ? module : undefined),
        configureServer(dev) {
          dev.middlewares.use(async (req, res, next) => {
            if (req.url === '/__chat') {
              res.setHeader('content-type', 'text/html')
              res.end(
                await dev.transformIndexHtml(
                  '/__chat',
                  `<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><script>
                    const fail = error => window.__chatChain.report({ok:false,error:String(error?.stack || error)});
                    window.addEventListener('error', event => fail(event.error || event.message));
                    window.addEventListener('unhandledrejection', event => fail(event.reason));
                  </script></head><body><script type="module" src="/@id/virtual:chat-chain"></script></body></html>`,
                ),
              )
            } else if (req.url?.startsWith('/__preview/')) {
              const response = await protocolHandler(
                new Request(`hoodmagic-image://staged-reference/${req.url.slice('/__preview/'.length)}`),
              )
              res.statusCode = response.status
              response.headers.forEach((value, key) => {
                res.setHeader(key, value)
              })
              res.end(Buffer.from(await response.arrayBuffer()))
            } else if (req.url?.startsWith('/__rpc/')) {
              try {
                const chunks: Buffer[] = []
                for await (const chunk of req) chunks.push(Buffer.from(chunk))
                const request = JSON.parse(Buffer.concat(chunks).toString() || '{}')
                const action = req.url.slice('/__rpc/'.length)
                rpcEvents.push({ action, phase: 'start', at: Date.now() })
                let result: unknown
                switch (action) {
                  case 'pick':
                    if (cancelPick) {
                      // Real IPC cancellation is asynchronous. Deliberately exceed the renderer's old 60ms
                      // settle so the next pointer cannot silently land on the still-disabled add button.
                      await new Promise((resolve) => setTimeout(resolve, 350))
                      cancelPick = false
                      result = []
                    } else result = (await service.stagePaths([fixturePath])).map(projectStagedReference)
                    break
                  case 'stage':
                    result = await Promise.all(
                      request.entries.map(async (entry: { name: string; declaredMimeType: string; bytes: number[] }) =>
                        projectStagedReference(
                          await service.stageBytes({
                            name: entry.name,
                            mimeType: entry.declaredMimeType,
                            bytes: Uint8Array.from(entry.bytes),
                          }),
                        ),
                      ),
                    )
                    break
                  case 'release':
                    releases.push(request.referenceIds)
                    await service.release(request.referenceIds)
                    result = null
                    break
                  case 'bytes':
                    result = [...png]
                    break
                  case 'save':
                    draft = request.items.map(({ previewUrl: _preview, ...item }: { previewUrl?: string }) => item)
                    retained = request.items.map((item: { referenceId: string }) => item.referenceId)
                    result = null
                    break
                  case 'restore':
                    result = await service.projectChatDraftReferences(draft as never)
                    break
                  case 'expire':
                    retained = []
                    now += 3_600_000
                    result = null
                    break
                  default:
                    throw Error('Unknown fixture operation')
                }
                rpcEvents.push({ action, phase: 'complete', at: Date.now() })
                res.setHeader('content-type', 'application/json')
                res.end(JSON.stringify(result))
              } catch (error) {
                res.statusCode = 500
                res.end(JSON.stringify({ error: String(error) }))
              }
            } else next()
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
  })
  const preload = join(directory, 'preload.cjs'),
    main = join(directory, 'main.cjs')
  await writeFile(
    preload,
    `const{contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('__chatChain',{rpc:(action,request)=>ipcRenderer.invoke('rpc',action,request),pointer:value=>ipcRenderer.invoke('pointer',value),capture:name=>ipcRenderer.invoke('capture',name),viewport:value=>ipcRenderer.invoke('viewport',value),report:value=>ipcRenderer.invoke('report',value)});`,
  )
  await server.listen()
  const address = server.httpServer?.address()
  if (!address || typeof address === 'string') throw Error('No owned server')
  const origin = `http://127.0.0.1:${address.port}`
  await writeFile(
    main,
    `
const{app,BrowserWindow,ipcMain,protocol,net}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=${JSON.stringify(directory)},output=${JSON.stringify(evidence)},origin=${JSON.stringify(origin)};
app.setPath('userData',path.join(root,'profile'));app.commandLine.appendSwitch('use-angle','d3d11-warp');
protocol.registerSchemesAsPrivileged([{scheme:'hoodmagic-image',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);
app.whenReady().then(async()=>{let w=new BrowserWindow({width:1264,height:781,show:false,webPreferences:{preload:${JSON.stringify(preload)},sandbox:true,contextIsolation:true,backgroundThrottling:false}});
 const messages=[];w.webContents.session.webRequest.onCompleted(d=>fs.appendFileSync(path.join(output,'network.jsonl'),JSON.stringify({event:'complete',url:d.url,status:d.statusCode})+'\\n'));w.webContents.session.webRequest.onErrorOccurred(d=>fs.appendFileSync(path.join(output,'network.jsonl'),JSON.stringify({event:'error',url:d.url,error:d.error})+'\\n'));w.webContents.on('did-finish-load',async()=>{fs.writeFileSync(path.join(output,'loaded-dom.html'),await w.webContents.executeJavaScript('document.documentElement.outerHTML'))});w.webContents.on('console-message',(_e,_l,m)=>{messages.push(m);fs.appendFileSync(path.join(output,'renderer-live.log'),String(m)+'\\n')});w.webContents.on('render-process-gone',(_e,details)=>{fs.writeFileSync(path.join(output,'render-process-gone.json'),JSON.stringify(details));app.exit(1)});w.webContents.session.webRequest.onBeforeRequest((d,cb)=>{const allowed=d.url.startsWith(origin)||d.url.startsWith('hoodmagic-image:')||d.url.startsWith('devtools:');if(!allowed)messages.push('DENIED '+d.url);cb({cancel:!allowed})});
 protocol.handle('hoodmagic-image',req=>{const u=new URL(req.url);return net.fetch(origin+'/__preview/'+u.pathname.slice(1))});
 const own=e=>{if(e.sender!==w.webContents)throw Error('Unowned fixture sender')};
 ipcMain.handle('rpc',async(e,action,value)=>{own(e);const response=await net.fetch(origin+'/__rpc/'+action,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(value||{})});if(!response.ok)throw Error(await response.text());return response.json()});
 ipcMain.handle('pointer',async(e,{x,y})=>{own(e);for(const type of ['mouseMove','mouseDown','mouseUp'])w.webContents.sendInputEvent({type,x:Math.round(x),y:Math.round(y),button:'left',clickCount:1});return true});
 ipcMain.handle('viewport',async(e,v)=>{own(e);w.setSize(v.width,v.height);w.webContents.setZoomFactor(v.zoom);return true});
 ipcMain.handle('capture',async(e,name)=>{own(e);if(!/^[a-z0-9-]+$/.test(name))throw Error('Bad screenshot name');await w.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');fs.writeFileSync(path.join(output,name+'.png'),(await w.webContents.capturePage()).toPNG());return true});
 ipcMain.handle('report',(e,result)=>{own(e);fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({...result,messages},null,2));app.exit(result.ok?0:1)});
 await w.loadURL(origin+'/__chat');
}).catch(e=>{console.error(e);app.exit(1)});
`,
  )
  try {
    const electron = createRequire(import.meta.url)('electron') as string
    const log = await new Promise<string>((yes, no) => {
      const env = { ...process.env }
      delete env.ELECTRON_RUN_AS_NODE
      const child = spawn(electron, [main], { cwd: appRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let text = ''
      child.stdout.on('data', (chunk) => {
        text += String(chunk)
      })
      child.stderr.on('data', (chunk) => {
        text += String(chunk)
      })
      const timeout = setTimeout(() => {
        child.kill()
        no(Error(`Chat composer audit timeout: ${evidence}\n${text}`))
      }, 90_000)
      child.once('error', no)
      child.once('close', () => {
        clearTimeout(timeout)
        yes(text)
      })
    })
    await writeFile(join(evidence, 'process.log'), log)
    const report = JSON.parse(await readFile(join(evidence, 'result.json'), 'utf8'))
    expect(report.error, evidence).toBeUndefined()
    expect(report.ok).toBe(true)
    expect(Object.values(report.result.checks)).toEqual(Array(15).fill(true))
    expect(report.result.generations).toBe(0)
    expect(rpcEvents.filter((event) => event.action === 'pick' && event.phase === 'complete')).toHaveLength(2)
    const pickEvents = rpcEvents.filter((event) => event.action === 'pick')
    expect(pickEvents.map((event) => event.phase)).toEqual(['start', 'complete', 'start', 'complete'])
    const pickTimes = pickEvents.map((event) => event.at)
    expect(pickTimes).toEqual([...pickTimes].sort((left, right) => left - right))
    expect(releases).toHaveLength(1)
    expect(releases[0]).toHaveLength(1)
    expect(JSON.stringify(draft)).not.toContain('previewUrl')
    console.info(`[Chat chain evidence] ${evidence}`)
  } finally {
    await writeFile(join(evidence, 'rpc-events.json'), JSON.stringify(rpcEvents, null, 2))
    await server.close()
    // Test-owned profile and staging files remain under tmp for diagnosis; never touch user data.
  }
}, 120_000)
