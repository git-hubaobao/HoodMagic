import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

type ModeAudit = { modes: string[]; writes: string[]; errors: string[]; sizingPreserved: boolean }
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const browserAuditModule = `
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useVideoComposerState } from '/src/renderer/src/views/generation/useVideoComposerState.ts';
import { useImageComposerState } from '/src/renderer/src/views/generation/useImageComposerState.ts';
import { flattenReadyRuntimeCatalogModels } from '/src/renderer/src/media/mediaCatalogModel.ts';
window.__runChatModeAudit = async () => {
 const report={modes:[],writes:[],errors:[],sizingPreserved:false}; let controls;
 const capabilities={supportedResolutions:['480p','720p','1080p','4k'],supportedRatios:['adaptive','16:9','9:16'],durationMin:4,durationMax:30,allowSmartDuration:true,supportsAudio:true,supportsWebSearch:true,supportsLastFrame:true,supportsOmniReference:true,supportsFirstFrame:true,supportsFirstLastFrame:true};
 const catalog={schemaVersion:1,models:[{modelConfigId:'sd2',mediaKind:'video',display:{groupLabel:'Synthetic',modelLabel:'SD2'},readiness:'ready',surfaces:{chat:'ready',canvas:'ready'},capabilities}],retiredModels:[],defaults:{video:'sd2'}};
 const Composer=({id,revision})=>{ const nextCatalog=revision===1?{...catalog,models:[]}:structuredClone(catalog);if(id==='restored-C')nextCatalog.models[0].capabilities.inputRules={frameRatioAdaptive:true,textRatioAdaptive:false};const state=useVideoComposerState({workspaceItemId:id,initialVideoDraft:id==='restored-C'?{videoGenerationMode:'first_frame',modelConfigId:'sd2',resolution:'2k',ratio:'3:4',duration:31,generateAudio:false,useWebSearch:false,returnLastFrame:false,watermark:false,seed:''}:undefined,providerRuntimeCatalog:nextCatalog,runtimeVideoModels:flattenReadyRuntimeCatalogModels(nextCatalog,'video','chat'),onVideoDraftChange:d=>report.writes.push(id+':'+d.videoGenerationMode+':'+d.duration)}); controls.state=state;return h('output',null,state.videoGenerationMode+':'+state.resolution+':'+state.duration); };
 const Harness=()=>{const [active,setActive]=useState('video-A');const [revision,setRevision]=useState(0);controls={...controls,setActive,setRevision};return h(Composer,{key:active,id:active,revision});};
 const host=document.createElement('div');document.body.append(host);const root=createRoot(host);const settle=async()=>{await new Promise(r=>setTimeout(r,0));await new Promise(r=>requestAnimationFrame(r));};const perform=async f=>{flushSync(f);await settle();};
 await perform(()=>root.render(h(Harness)));
 await perform(()=>{controls.state.setVideoGenerationMode('first_last_frame');controls.state.setResolution('4k');controls.state.setRatio('9:16');controls.state.setDuration('14');controls.state.setSelectedMedia([{id:'first',type:'Image',name:'First',url:'asset://first',role:'first_frame'}]);});report.modes.push(host.textContent);
 await perform(()=>controls.setRevision(1));report.modes.push(host.textContent);
 await perform(()=>controls.setRevision(2));report.modes.push(host.textContent);
 for(const duration of ['11','13','14','30','-1']){await perform(()=>controls.state.setDuration(duration));if(controls.state.duration!==duration)report.errors.push('duration rebound');}
 await perform(()=>controls.setActive('video-B'));report.modes.push(host.textContent);
 await perform(()=>{controls.state.setDuration('11');controls.state.setVideoGenerationMode('reference');});
 await perform(()=>controls.setActive('video-A'));report.modes.push(host.textContent);report.sizingPreserved=controls.state.ratio==='9:16'&&controls.state.selectedMedia[0]?.id==='first';
 const selectionBefore={...controls.state.frameSelectionRef.current};
 await perform(()=>controls.state.setVideoModelConfigId('another-exact-model'));
 if(controls.state.frameSelectionRef.current.epoch<=selectionBefore.epoch||controls.state.frameSelectionRef.current.context===selectionBefore.context)report.errors.push('model switch accepted stale frame context');
 await perform(()=>controls.state.setVideoModelConfigId('sd2'));
 if(controls.state.frameSelectionRef.current.epoch<=selectionBefore.epoch)report.errors.push('model roundtrip reused stale epoch');
 await perform(()=>controls.setActive('restored-C'));report.modes.push(host.textContent);if(controls.state.ratio!=='3:4')report.errors.push('restored ratio rebound');
 let saved;const durableAsset={id:'durable-video-reference',name:'Restored reference',assetType:'Image',assetUrl:'asset://managed',url:'hoodmagic-media://managed'};
 const Durable=({id,initial})=>{const image=useImageComposerState({providerRuntimeCatalog:catalog,initialComposerDraft:initial?.composer,workspaceItemId:id});const composer={videoPrompt:image.prompt,videoReferences:[],imagePrompt:image.imagePrompt,image:{modelConfigId:image.imageModelConfigId,providerProfileId:image.imageProviderProfileId,size:image.imageSize,aspectRatio:image.aspectRatio,resolutionTier:image.resolutionTier,explicitPixels:image.imageExplicitPixels,quality:image.imageQuality,outputFormat:image.imageOutputFormat,count:image.imageOutputCount,references:image.imageReferences}};const video=useVideoComposerState({workspaceItemId:id,initialVideoDraft:initial,composerDraft:composer,assets:[durableAsset],providerRuntimeCatalog:catalog,runtimeVideoModels:flattenReadyRuntimeCatalogModels(catalog,'video','chat'),onVideoDraftChange:d=>{saved=d}});controls={image,video};return null;};
 await perform(()=>root.render(h(Durable,{key:'durable-A',id:'durable-A'})));
 await perform(()=>{controls.image.setPrompt('Video intent');controls.image.setImagePrompt('Image intent');controls.image.setImageReferences([{source:'staged_file',referenceId:'managed-image-ref',name:'Image ref',mimeType:'image/png',size:42,width:8,height:8,expiresAt:'2099-01-01T00:00:00.000Z'}]);controls.video.setVideoGenerationMode('reference');controls.video.setSelectedMedia([{id:durableAsset.id,name:durableAsset.name,url:durableAsset.assetUrl,type:'Image',role:'reference_image'}]);});
 await perform(()=>window.dispatchEvent(new CustomEvent('hoodmagic-chat-draft-saved',{detail:{itemId:'durable-A',references:[{...controls.image.imageReferences[0],expiresAt:'2000-01-01T00:00:00.000Z',retention:'chat_draft'}]}})));
 if(controls.image.imageReferences[0]?.retention!=='chat_draft'||controls.image.imageReferences[0]?.expiresAt!=='2000-01-01T00:00:00.000Z')report.errors.push('retention must come from Main without changing expiry');
 const durable=JSON.parse(JSON.stringify(saved));
 await perform(()=>root.render(h(Durable,{key:'durable-B',id:'durable-B'})));if(controls.image.prompt||controls.image.imagePrompt||controls.video.selectedMedia.length)report.errors.push('draft crossed conversations');
 await perform(()=>root.render(h(Durable,{key:'restarted-A',id:'restarted-A',initial:durable})));
 if(controls.image.prompt!=='Video intent'||controls.image.imagePrompt!=='Image intent'||controls.image.imageReferences[0]?.referenceId!=='managed-image-ref'||controls.video.selectedMedia[0]?.id!==durableAsset.id||controls.video.videoGenerationMode!=='reference')report.errors.push('durable composer intent not restored');
 root.unmount();host.remove();return report;
};
`
const runBrowserAudit = async (): Promise<ModeAudit> => {
  const moduleId = 'virtual:hoodmagic-chat-mode-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'chat-mode-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-chat-mode-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__chat-mode-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__chat-mode-audit',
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
app.setPath("userData", process.env.HOODMAGIC_CHAT_MODE_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_CHAT_MODE_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runChatModeAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Chat mode audit did not initialize: " + diagnostics.join(" | "));
  const result = await window.webContents.executeJavaScript("window.__runChatModeAudit()", true);
  process.stdout.write("HOODMAGIC_CHAT_MODE_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Chat mode audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_CHAT_MODE_AUDIT_URL: `http://127.0.0.1:${address.port}/__chat-mode-audit`,
          HOODMAGIC_CHAT_MODE_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Chat mode audit timed out: ${stderr}`))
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
        else reject(new Error(`Chat mode audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_CHAT_MODE_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Chat mode audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as ModeAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

it('preserves video mode, full duration choices, 4K and material drafts across catalog refreshes and Chat A/B remounts', async () => {
  const audit = await runBrowserAudit()
  expect(audit.modes).toEqual([
    'first_last_frame:4k:14',
    'first_last_frame:4k:14',
    'first_last_frame:4k:14',
    'text_only:720p:5',
    'first_last_frame:4k:-1',
    'first_frame:2k:31',
  ])
  expect(audit.errors).toEqual([])
  expect(audit.sizingPreserved).toBe(true)
  expect(audit.writes).toContain('video-A:first_last_frame:-1')
  expect(audit.writes).toContain('video-B:reference:11')
  expect(audit.writes).toContain('video-A:first_last_frame:30')
  expect(audit.writes).toContain('restored-C:first_frame:31')
}, 60_000)
