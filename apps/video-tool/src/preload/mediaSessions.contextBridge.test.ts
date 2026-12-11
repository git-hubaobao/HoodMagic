import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { build } from 'vite'

describe('real Electron sandboxed Main-owner media session bridge', () => {
  it('runs actual Service/IPC/Preload across contextBridge, rejects foreign owner/scope/expired ids and keeps the App open', async () => {
    const repo = resolve(process.cwd(), '../..'), parent = join(repo, 'tmp')
    const evidence = join(repo, 'output/media-in-app-main')
    await mkdir(parent, { recursive: true }); await mkdir(evidence, { recursive: true })
    const root = await mkdtemp(join(parent, 'media-session-context-'))
    const resultPath = join(root, 'result.json')
    const modulePath = (name: string) => JSON.stringify(resolve(__dirname, name).replaceAll('\\', '/'))
    const preload = join(root, 'preload.ts'), main = join(root, 'main.ts')
    await writeFile(preload, `
      import ${modulePath('index.ts')};
      import { contextBridge, ipcRenderer } from 'electron';
      contextBridge.exposeInMainWorld('mediaTestReport', value => ipcRenderer.send('media-test-report', value));
    `)
    await writeFile(join(root, 'index.html'), '<!doctype html><html><body>isolated-media-session-bridge</body></html>')
    await writeFile(main, `
      import { app, BrowserWindow, ipcMain } from 'electron';
      import { writeFileSync } from 'node:fs';
      import { ChatMediaWindowService } from ${modulePath('../main/media/windows/ChatMediaWindowService.ts')};
      import { CanvasMediaWindowService } from ${modulePath('../main/media/windows/CanvasMediaWindowService.ts')};
      import { registerChatMediaWindowIpc } from ${modulePath('../main/media/windows/registerChatMediaWindowIpc.ts')};
      import { registerCanvasMediaWindowIpc } from ${modulePath('../main/media/windows/registerCanvasMediaWindowIpc.ts')};
      import { createMediaSessionMainSenderTrust } from ${modulePath('../main/media/windows/MediaSessionSenderTrust.ts')};
      import { CHAT_MEDIA_WINDOW_CHANNELS as Chat } from ${modulePath('../shared/ipc/chatMediaWindow.ts')};
      import { CANVAS_MEDIA_WINDOW_CHANNELS as Canvas } from ${modulePath('../shared/ipc/canvasMediaWindow.ts')};
      app.setPath('userData', ${JSON.stringify(join(root, 'profile'))}); app.disableHardwareAcceleration();
      const journals = { chat:new Map(), canvas:new Map() }, windows = [];
      const trusted = createMediaSessionMainSenderTrust({
        packagedRendererPath:${JSON.stringify(join(root, 'index.html'))},
        isApplicationWebContents: sender => windows.some(w => !w.isDestroyed() && w.webContents.id === sender.id),
      });
      const model = {modelConfigId:'image-editor',mediaKind:'image',display:{groupLabel:'Fixture',modelLabel:'Editor'},
        readiness:'ready',surfaces:{chat:'ready',canvas:'ready'},capabilities:{referenceImage:true,maskedEdit:true,maxReferenceImages:4,maxOutputCount:1,supportedSizes:['1024x1024'],supportedQualities:['auto'],supportedFormats:['png']}};
      function dependencies(scope, channel) {
        return {
          assertOwnerActive: owner => {
            const window = windows.find(w => w.webContents.id === owner);
            if (!window || !trusted({sender:window.webContents,senderFrame:window.webContents.mainFrame})) throw Error('untrusted owner');
          },
          resolveSource: async () => ({kind:'image',revision:'bytes-v1',mediaUrl:'hoodmagic-image://artifact/image-v1',title:'Fixture',availability:'available',workflowRevision:1}),
          readEnvironment: async () => ({theme:'dark',language:'en',models:[model]}),
          loadJournal: async key => journals[scope].get(key),
          mutateJournal: async (key, update) => {const journal=update(journals[scope].get(key)); journals[scope].set(key,journal); return journal;},
          publish:(owner, view) => windows.find(w => w.webContents.id === owner)?.webContents.send(channel,view),
          exportOriginal:async () => ({cancelled:true}), findSubmission:async () => undefined,
          submit:async (_workspace,_source,_draft,taskId) => ({taskId}), cancelSubmission:async () => {throw Error('no implicit cancel');},
          validateDraft:async (_request,_source,draft) => structuredClone(draft),
          captureAnnotation:async () => {throw Error('unused');},loadAnnotation:async () => {throw Error('unused');},saveAnnotation:async () => {throw Error('unused');},
        };
      }
      const chat = new ChatMediaWindowService(dependencies('chat',Chat.changed));
      const canvas = new CanvasMediaWindowService(dependencies('canvas',Canvas.changed));
      const ancillary={isMain:trusted,playback:()=>{},listAssets:async()=>[],importDocument:async()=>({cancelled:true}),importLocalAssets:async()=>({cancelled:true,items:[]})};
      registerChatMediaWindowIpc(ipcMain,{...ancillary,service:chat});
      registerCanvasMediaWindowIpc(ipcMain,{...ancillary,service:canvas});
      ipcMain.on('media-test-report',(event,value)=>{
        if(event.sender!==windows[0]?.webContents || event.senderFrame!==event.sender.mainFrame)return;
        writeFileSync(${JSON.stringify(resultPath)},JSON.stringify({...value,journals:{chat:[...journals.chat.values()],canvas:[...journals.canvas.values()]},nativeWindowCount:BrowserWindow.getAllWindows().length}));
        app.exit(0);
      });
      app.whenReady().then(async()=>{
        for(let i=0;i<2;i++){
          const w=new BrowserWindow({show:false,webPreferences:{preload:${JSON.stringify(join(root, 'preload/preload.cjs'))},contextIsolation:true,sandbox:true,nodeIntegration:false}});
          windows.push(w);
          w.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
          await w.loadFile(${JSON.stringify(join(root, 'index.html'))});
        }
        const opened=await windows[0].webContents.executeJavaScript(\`(async()=>{
          const a=await videoTool.openChatMediaWindow({workspaceItemId:'chat-a',source:{kind:'image_artifact',artifactId:'image-v1'},initialMode:'edit'});
          const b=await videoTool.openCanvasMediaWindow({workspaceItemId:'canvas-a',workflowId:'workflow-a',nodeId:'source-a',source:{kind:'image_artifact',artifactId:'image-v1'},target:{kind:'derived'},initialMode:'edit'});
          return {a,b};
        })()\`);
        const foreign=await windows[1].webContents.executeJavaScript(\`videoTool.chatMediaSessions.readSession(\${JSON.stringify(opened.a.sessionId)}).then(()=>false,()=>true)\`);
        await windows[0].webContents.executeJavaScript(\`(async()=>{
          const opened=\${JSON.stringify(opened)}, chat=videoTool.chatMediaSessions, canvas=videoTool.canvasMediaSessions;
          const latest=await chat.readSession(opened.a.sessionId), canvasRead=await canvas.readSession(opened.b.sessionId);
          const draft={kind:'image',modelConfigId:'image-editor',prompt:'last char 中文末',size:'1024x1024',quality:'auto',outputFormat:'png'};
          const saved=await chat.saveDraft(opened.a.sessionId,{draft,expectedDraftRevision:latest.draftRevision});
          const stale=await chat.saveDraft(opened.a.sessionId,{draft:{...draft,prompt:'stale'},expectedDraftRevision:latest.draftRevision}).then(()=>false,()=>true);
          const crossScope=await chat.readSession(opened.b.sessionId).then(()=>false,()=>true);
          const canvasSaved=await canvas.saveDraft(opened.b.sessionId,{draft,expectedDraftRevision:canvasRead.draftRevision});
          const downloaded=await chat.download(opened.a.sessionId);
          await chat.close(opened.a.sessionId);
          const expired=await chat.readSession(opened.a.sessionId).then(()=>false,()=>true);
          const reopened=await videoTool.openChatMediaWindow({workspaceItemId:'chat-a',source:{kind:'image_artifact',artifactId:'image-v1'},initialMode:'edit'});
          const readback=await chat.readSession(reopened.sessionId);
          mediaTestReport({saved,canvasSaved,readback,stale,crossScope,expired,foreign:\${foreign},downloaded,newSession:reopened.sessionId!==opened.a.sessionId,mainStillRunning:true});
        })()\`);
      }).catch(error=>{writeFileSync(${JSON.stringify(resultPath)},JSON.stringify({failure:String(error)}));app.exit(1);});
    `)
    for (const [source, outDir, name] of [[preload, join(root, 'preload'), 'preload.cjs'], [main, join(root, 'main'), 'main.cjs']] as const) {
      await build({ configFile: false, logLevel: 'silent',
        build: { ssr: true, target: 'node24', outDir, emptyOutDir: true,
          rollupOptions: { input: source, external: ['electron'], output: { format: 'cjs', entryFileNames: name } } },
        ssr: { noExternal: true, external: ['electron'] },
      })
    }
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(createRequire(import.meta.url)('electron') as string, [join(root, 'main/main.cjs')],
      { cwd: process.cwd(), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let messages = ''
    child.stderr.on('data', bytes => { messages = (messages + bytes).slice(-8000) })
    await new Promise<void>((yes, no) => {
      const timer = setTimeout(() => { child.kill(); no(new Error(`Media contextBridge deadline: ${messages}`)) }, 30_000)
      child.once('error', error => { clearTimeout(timer); no(error) })
      child.once('exit', code => { clearTimeout(timer); code === 0 ? yes() : no(new Error(`Electron exited ${code}: ${messages}`)) })
    })
    const text = await readFile(resultPath, 'utf8'), report = JSON.parse(text)
    await writeFile(join(evidence, 'actual-context-bridge.json'), text)
    expect(report).toMatchObject({ stale: true, crossScope: true, expired: true, foreign: true,
      newSession: true, mainStillRunning: true, nativeWindowCount: 2, downloaded: { cancelled: true } })
    expect(report.saved).toMatchObject({ draftRevision: 1, draft: { prompt: 'last char 中文末' } })
    expect(report.readback).toMatchObject({ draftRevision: 1, draft: { prompt: 'last char 中文末' } })
    expect(report.canvasSaved).toMatchObject({ target: { kind: 'derived' }, draftRevision: 1 })
    expect(report.canvasSaved).not.toHaveProperty('targetNodeId')
    expect(report.journals.chat).toHaveLength(1)
    expect(report.journals.canvas).toHaveLength(1)
  }, 60_000)
})
