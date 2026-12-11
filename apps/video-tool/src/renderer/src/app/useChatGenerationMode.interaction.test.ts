import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'
type ModeAudit = { modes: string[]; writes: string[]; errors: string[]; sizingPreserved: boolean; nativeMediaBeforeAck: boolean; nativeMediaAfterStaleSnapshot: boolean }
const appRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const browserAuditModule = `
import { createElement as h, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useChatDraftPersistence } from '/src/renderer/src/app/useChatDraftPersistence.ts';
import { useChatGenerationMode } from '/src/renderer/src/app/useChatGenerationMode.ts';
import { useImageComposerState } from '/src/renderer/src/views/generation/useImageComposerState.ts';
window.__runChatModeAudit = async () => {
  const report = { modes: [], writes: [], errors: [], sizingPreserved: false, nativeMediaBeforeAck: false, nativeMediaAfterStaleSnapshot: false };
  const deferred = [];
  const api = { setChatGenerationMode: (id, mode) => { report.writes.push(id+':'+mode); return new Promise((resolve,reject)=>deferred.push({resolve,reject})); } };
  const chat = id => ({id, kind:'chat', title:id, taskIds:[], generationMode:'video'});
  const catalog = {schemaVersion:1,models:[{modelConfigId:'model',mediaKind:'image',display:{groupLabel:'Synthetic',modelLabel:'Image'},readiness:'ready',surfaces:{chat:'ready',canvas:'ready'},capabilities:{textToImage:true,referenceImage:true,maskedEdit:true,supportedSizes:['1024x1024','1024x1536'],defaultSize2k:'1024x1024',supportedQualities:['auto','high'],supportedFormats:['png','webp'],maxOutputCount:1,maxReferenceImages:1}}],retiredModels:[],defaults:{image:'model'}};
  let controls;
  const Composer = ({initialGenerationMode,onGenerationModeChange}) => {
    const state = useImageComposerState({providerRuntimeCatalog: {...catalog}, initialGenerationMode,onGenerationModeChange});
    controls.composer = state;
    return h('output',null,state.mediaKind);
  };
  const Harness = () => {
    const mode=useChatGenerationMode(api,message=>report.errors.push(message));
    const [active,setActive]=useState('A');
    const [revision,refresh]=useState(0);
    controls={...controls,setActive,refresh,revision,mode};
    return active === 'Canvas' || active === 'Assets' ? h('span',null,active) : h(Composer,{key:active,initialGenerationMode:mode.forChat(chat(active)),onGenerationModeChange:value=>mode.select(active,value)});
  };
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  const settle=async()=>{await new Promise(r=>setTimeout(r,0));await new Promise(r=>requestAnimationFrame(r));};
  const perform=async f=>{flushSync(f);await settle();};
  await perform(()=>root.render(h(Harness)));
  await perform(()=>controls.composer.setMediaKind('image')); report.modes.push(host.textContent);
  await perform(()=>controls.composer.setImageSizing({size:'1024x1536',aspectRatio:'2:3',resolutionTier:'2k',explicitPixels:true}));
  await perform(()=>controls.composer.setImageQuality('high'));
  await perform(()=>controls.composer.setImageOutputFormat('webp'));
  await perform(()=>controls.composer.setMediaKind('video'));
  await perform(()=>controls.composer.setMediaKind('image'));
  await perform(()=>controls.refresh(1));
  report.sizingPreserved=controls.composer.imageSize==='1024x1536' && controls.composer.imageQuality==='high' && controls.composer.imageOutputFormat==='webp';
  await perform(()=>controls.setActive('B'));
  await perform(()=>controls.composer.setMediaKind('video')); report.modes.push(host.textContent);
  await perform(()=>controls.setActive('Canvas'));
  await perform(()=>controls.setActive('A')); report.modes.push(host.textContent);
  await perform(()=>controls.setActive('Assets'));
  await perform(()=>controls.setActive('B')); report.modes.push(host.textContent);
  await perform(()=>controls.setActive('A')); report.modes.push(host.textContent);
  // Return writes in an adversarial order; neither a saved old mode nor a
  // stale workspace/model snapshot is allowed to replace the latest choice.
  deferred[1].resolve(); await settle();
  deferred[0].resolve(); await settle();
  deferred[2].resolve(); await settle();
  deferred[3].resolve(); await settle();
  await perform(()=>controls.refresh(2));report.modes.push(host.textContent);
  // Native navigation already selected the task and rendered its old persisted
  // video mode. Selecting the Main-owned image result must notify the parent
  // without another navigation, session refresh or save acknowledgement.
  let nativeMode, nativeRefresh, acknowledgeMode;
  const nativeApi={setChatGenerationMode:()=>new Promise(resolve=>{acknowledgeMode=resolve;})};
  const NativeModeHarness=()=>{
    nativeMode=useChatGenerationMode(nativeApi,message=>report.errors.push(message));
    const [revision,refresh]=useState(0);nativeRefresh=refresh;
    const selected=nativeMode.forChat(chat('native-target'));
    return h('section',{className:'native-media-editor'},selected);
  };
  await perform(()=>root.render(h(NativeModeHarness)));
  nativeMode.select('native-target','image');await settle();
  report.nativeMediaBeforeAck=host.querySelector('.native-media-editor')?.textContent==='image';
  await perform(()=>nativeRefresh(1));
  report.nativeMediaAfterStaleSnapshot=host.querySelector('.native-media-editor')?.textContent==='image';
  acknowledgeMode();await settle();
  const draftWrites=[],draftDeferred=[],savedEvents=[];window.addEventListener('hoodmagic-chat-draft-saved',event=>savedEvents.push(event.detail));let persist;
  const DraftHarness=()=>{persist=useChatDraftPersistence({setChatVideoDraft:(id,draft)=>{draftWrites.push(id+':'+draft.composer.videoPrompt);return new Promise((resolve,reject)=>draftDeferred.push({resolve,reject}));}},message=>report.errors.push(message),'en');return null;};
  await perform(()=>root.render(h(DraftHarness)));
  persist('A',{composer:{videoPrompt:'old'}});persist('A',{composer:{videoPrompt:'latest'}});persist('B',{composer:{videoPrompt:'other'}});await settle();
  if(draftWrites.join('|')!=='A:old|B:other')report.errors.push('draft writes overlapped for same chat');
  draftDeferred[1].resolve();draftDeferred[0].reject(new Error('superseded write'));await settle();
  if(draftWrites.join('|')!=='A:old|B:other|A:latest')report.errors.push('draft write order lost');draftDeferred[2].resolve({composer:{image:{references:[{referenceId:'retained',retention:'chat_draft'}]}}});await settle();if(savedEvents.length!==1||savedEvents[0].itemId!=='A'||savedEvents[0].references[0].retention!=='chat_draft')report.errors.push('Main retention acknowledgement missing');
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

it('isolates chat modes through view remounts and stale snapshots, serializes writes, and preserves image parameters', async () => {
  const audit = await runBrowserAudit()
  expect(audit.modes).toEqual(['image', 'video', 'image', 'video', 'image', 'image'])
  expect(audit.writes).toEqual(['A:image', 'B:video', 'A:video', 'A:image'])
  expect(audit.errors).toEqual([])
  expect(audit.sizingPreserved).toBe(true)
  expect(audit.nativeMediaBeforeAck).toBe(true)
  expect(audit.nativeMediaAfterStaleSnapshot).toBe(true)
}, 60_000)
