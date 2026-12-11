import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { build } from 'vite'

describe('Storyboard real sandboxed contextBridge failures', () => {
  it('preserves definitive Main codes, keeps edits, and never rebases unknown outcomes or duplicates accepted writes', async () => {
    const repo = resolve(process.cwd(), '../..')
    const parent = join(repo, 'tmp')
    const evidence = join(repo, 'output/storyboard-context-bridge')
    await mkdir(parent, { recursive: true }); await mkdir(evidence, { recursive: true })
    const root = await mkdtemp(join(parent, 'storyboard-context-'))
    const resultPath = join(root, 'result.json')
    const modulePath = (name: string) => JSON.stringify(resolve(__dirname, name).replaceAll('\\', '/'))
    try {
      await writeFile(join(root, 'preload.ts'), `
        import { contextBridge, ipcRenderer } from 'electron';
        import { createStoryboardApi } from ${modulePath('storyboardApi.ts')};
        contextBridge.exposeInMainWorld('videoTool', createStoryboardApi(ipcRenderer));
        contextBridge.exposeInMainWorld('baselineError', () => Promise.reject(Object.assign(new Error('storyboard_revision_conflict'), { code: 'storyboard_revision_conflict' })));
      `)
      await writeFile(join(root, 'renderer.ts'), `
        import { StoryboardEditorController } from ${modulePath('../renderer/src/features/storyboard/StoryboardEditorController.ts')};
        window.runStoryboardBridgeRegression = async () => {
          const inspect = async action => { try { await action(); return {success:true}; } catch(e) { return {code:e.code,message:e.message,keys:Object.keys(e),retryable:e.retryable}; } };
          const make = async bookId => {
            let sequence = 0;
            const controller = new StoryboardEditorController(window.videoTool,bookId,'fixture-client',()=>bookId+'-'+ ++sequence);
            await controller.load(); controller.editValue('cell',{kind:'text',text:'local '+bookId});
            return controller;
          };
          const baseline = await inspect(()=>window.baselineError());
          const conflict = await make('conflict');
          const rejection = await inspect(()=>conflict.flush());
          const retained = JSON.parse(conflict.exportUnsavedEdits());
          const before = {error:conflict.state.error,dirty:conflict.state.dirty,local:conflict.getCell('cell').value};
          const barrier = await inspect(()=>conflict.flush());
          await conflict.resolveConflict(true);
          const after = {error:conflict.state.error,dirty:conflict.state.dirty,local:conflict.getCell('cell').value};
          conflict.dispose();

          const invalid = await make('input');
          const inputRejection = await inspect(()=>invalid.flush());
          const inputBefore = {error:invalid.state.error,uncertain:invalid.state.uncertainCommandId,dirty:invalid.state.dirty};
          invalid.editValue('cell',{kind:'text',text:'corrected'});
          await invalid.flush(); invalid.dispose();

          const unknown = {};
          for(const bookId of ['transport','message','malformed','invalid-code']){
            const controller = await make(bookId);
            const error = await inspect(()=>controller.flush());
            const retained = JSON.parse(controller.exportUnsavedEdits());
            const decision = await inspect(()=>controller.resolveConflict(true));
            const barrier = await inspect(()=>controller.flush());
            await new Promise(resolve=>setTimeout(resolve,350));
            unknown[bookId]={error,decision,barrier,retained,state:{error:controller.state.error,dirty:controller.state.dirty,uncertain:controller.state.uncertainCommandId},local:controller.getCell('cell').value};
            controller.dispose();
          }
          const lost = await make('lost');
          const lostError = await inspect(()=>lost.flush());
          const lostRetained = JSON.parse(lost.exportUnsavedEdits());
          const lostDecision = await inspect(()=>lost.resolveConflict(true));
          await lost.reconcile();
          const lostAfter = {dirty:lost.state.dirty,value:lost.getCell('cell').value,valueRevision:lost.getCell('cell').valueRevision};
          lost.dispose();
          const publicFailure = await inspect(()=>window.videoTool.applyStoryboardCommand({bookId:'public-fields'}));
          return {baseline,rejection,retained,before,barrier,after,inputRejection,inputBefore,unknown,lostError,lostRetained,lostDecision,lostAfter,publicFailure};
        };
      `)
      await writeFile(join(root, 'main.ts'), `
        import { app, BrowserWindow, ipcMain } from 'electron';
        import { readFileSync,writeFileSync } from 'node:fs';
        import { registerStoryboardIpc } from ${modulePath('../main/workbench/storyboard/registerStoryboardIpc.ts')};
        import { STORYBOARD_IPC } from ${modulePath('../shared/ipc/storyboard.ts')};
        app.setPath('userData',${JSON.stringify(join(root, 'profile'))}); app.disableHardwareAcceleration();
        let win;
        const documents=new Map(),received=[],receipts=new Map(),writes={};
        const document = bookId => {
          if(!documents.has(bookId))documents.set(bookId,{book:{bookId,title:'Fixture',schemaVersion:1,revision:1,structureRevision:1,defaultsRevision:1,defaults:{configuration:{}},globalContext:'',createdAt:'now',updatedAt:'now'},columns:[],rows:[{bookId,rowId:'row',orderKey:1,shotNumber:'1',title:'',revision:1}],cells:[{bookId,cellId:'cell',rowId:'row',columnId:'column',value:{kind:'text',text:''},valueRevision:1,draftRevision:1,revision:1,draft:{prompt:'',parameters:{},contextSelections:[],mediaSelections:[]}}]});
          return documents.get(bookId);
        };
        const runtime={initialize:async()=>{},api:{
          onStoryboardChanged:()=>()=>{},onStoryboardGenerationChanged:()=>()=>{},
          getStoryboardBook:async bookId=>document(bookId),
          applyStoryboardCommand:async request=>{
            const doc=document(request.bookId);
            if(receipts.has(request.commandId))return receipts.get(request.commandId);
            if(request.bookId==='message')throw Error('storyboard_revision_conflict PRIVATE_PROVIDER_TEXT');
            if(request.bookId==='input'&&request.operation.value.text!=='corrected')throw Object.assign(Error('PRIVATE_VALIDATION'),{code:'storyboard_input_invalid'});
            if(request.bookId==='conflict'&&doc.book.revision===1){doc.book.revision=2;doc.cells[0].valueRevision=2;doc.cells[0].value={kind:'text',text:'remote'};}
            if(request.guard.cells[0].expectedValueRevision!==doc.cells[0].valueRevision)throw Object.assign(Error('PRIVATE_CONFLICT'),{code:'storyboard_revision_conflict'});
            doc.cells[0].value=request.operation.value;doc.cells[0].valueRevision++;doc.book.revision++;
            writes[request.bookId]=(writes[request.bookId]||0)+1;
            const receipt={bookId:request.bookId,commandId:request.commandId,sequence:doc.book.revision};receipts.set(request.commandId,receipt);return receipt;
          }
        }};
        const registrar={removeHandler:channel=>ipcMain.removeHandler(channel),handle:(channel,handler)=>ipcMain.handle(channel,async(event,request,...extra)=>{
          if(event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame)throw Error('untrusted fixture');
          if(channel===STORYBOARD_IPC.applyStoryboardCommand){
            received.push(structuredClone(request));
            if(request.bookId==='transport')throw Error('storyboard_revision_conflict');
            if(request.bookId==='malformed')return {ok:false,error:{code:'storyboard_revision_conflict',retryable:'false'}};
            if(request.bookId==='invalid-code')return {ok:false,error:{code:'PRIVATE/provider/response',retryable:false}};
            if(request.bookId==='public-fields')return {ok:false,error:{code:'storyboard_revision_conflict',retryable:false,message:'PRIVATE_MESSAGE',details:'PRIVATE_DETAILS',stack:'PRIVATE_STACK'}};
          }
          const reply=await handler(event,request,...extra);
          if(channel===STORYBOARD_IPC.applyStoryboardCommand&&request.bookId==='lost'&&received.filter(r=>r.bookId==='lost').length===1)throw Error('response lost');
          return reply;
        })};
        registerStoryboardIpc(registrar,()=>runtime,event=>event.sender===win?.webContents&&event.senderFrame===win?.webContents.mainFrame);
        app.whenReady().then(async()=>{
          win=new BrowserWindow({show:false,webPreferences:{preload:${JSON.stringify(join(root, 'preload/preload.cjs'))},contextIsolation:true,sandbox:true,nodeIntegration:false}});
          win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
          await win.loadURL('data:text/html,<html><body>owned-storyboard-bridge</body></html>');
          await win.webContents.executeJavaScript(readFileSync(${JSON.stringify(join(root, 'renderer/renderer.js'))},'utf8'));
          const result=await win.webContents.executeJavaScript('window.runStoryboardBridgeRegression()');
          writeFileSync(${JSON.stringify(resultPath)},JSON.stringify({...result,received,writes}));app.exit(0);
        }).catch(error=>{writeFileSync(${JSON.stringify(resultPath)},JSON.stringify({failure:String(error)}));app.exit(1);});
      `)
      for (const name of ['preload', 'main', 'renderer'] as const) {
        await build({ configFile: false, logLevel: 'silent',
          build: { ssr: name !== 'renderer', target: 'es2022', outDir: join(root, name), emptyOutDir: true, minify: false,
            rollupOptions: { input: join(root, name + '.ts'), external: ['electron'], output: { format: name === 'renderer' ? 'iife' : 'cjs', entryFileNames: name === 'renderer' ? 'renderer.js' : name + '.cjs' } } },
          ssr: { noExternal: true, external: ['electron'] },
        })
      }
      const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
      const child = spawn(createRequire(import.meta.url)('electron') as string, [join(root, 'main/main.cjs')],
        { cwd: process.cwd(), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let messages = ''
      child.stderr.on('data', bytes => { messages = (messages + bytes).slice(-6000) })
      await new Promise<void>((yes, no) => {
        const timer = setTimeout(() => { child.kill(); no(new Error('Storyboard bridge deadline: ' + messages)) }, 30000)
        child.once('error', error => { clearTimeout(timer); no(error) })
        child.once('exit', code => { clearTimeout(timer); code === 0 ? yes() : no(new Error('Electron exited ' + code + ': ' + messages)) })
      })
      const text = await readFile(resultPath, 'utf8'), report = JSON.parse(text)
      await writeFile(join(evidence, 'actual-context-bridge.json'), text)
      expect(report.baseline.code).toBeUndefined()
      expect(report.baseline.message).toBe('storyboard_revision_conflict')
      expect(report.rejection).toMatchObject({code:'storyboard_revision_conflict',message:'storyboard_revision_conflict',retryable:false})
      expect(report.rejection.keys.sort()).toEqual(['code','message','name','retryable'])
      expect(report.before).toEqual({error:'storyboard_revision_conflict',dirty:true,local:{kind:'text',text:'local conflict'}})
      expect(report.retained.uncertain.guard.cells[0].expectedValueRevision).toBe(1)
      expect(report.barrier.message).toBe('storyboard_save_unconfirmed')
      expect(report.after).toEqual({dirty:false,local:{kind:'text',text:'local conflict'}})
      const calls = (bookId: string) => report.received.filter((request: { bookId: string }) => request.bookId === bookId)
      expect(calls('conflict')).toHaveLength(2)
      expect(calls('conflict')[1].guard.cells[0].expectedValueRevision).toBe(2)
      expect(calls('conflict')[1].commandId).not.toBe(calls('conflict')[0].commandId)
      expect(report.inputRejection.code).toBe('storyboard_input_invalid')
      expect(report.inputBefore).toEqual({error:'storyboard_input_invalid',dirty:true})
      expect(calls('input')).toHaveLength(2)
      for (const bookId of ['transport','message','malformed','invalid-code']) {
        const result = report.unknown[bookId]
        expect(result.decision.message).toBe('storyboard_conflict_resolution_unavailable')
        expect(result.barrier.message).toBe('storyboard_save_unconfirmed')
        expect(result.state).toMatchObject({dirty:true,uncertain:bookId+'-1'})
        expect(result.local).toEqual({kind:'text',text:'local '+bookId})
        expect(result.retained.uncertain).toEqual(calls(bookId)[0])
        expect(calls(bookId)).toHaveLength(1)
        expect(report.writes[bookId]).toBeUndefined()
      }
      expect(report.unknown.transport.state.error).toBe('storyboard_save_unconfirmed')
      expect(report.unknown.message.state.error).toBe('storyboard_operation_failed')
      expect(report.unknown.malformed.state.error).toBe('storyboard_reply_invalid')
      expect(report.unknown['invalid-code'].state.error).toBe('storyboard_reply_invalid')
      expect(report.lostError.code).toBeUndefined()
      expect(report.lostDecision.message).toBe('storyboard_conflict_resolution_unavailable')
      expect(calls('lost')).toHaveLength(2)
      expect(calls('lost')[1]).toEqual(calls('lost')[0])
      expect(report.lostRetained.uncertain).toEqual(calls('lost')[0])
      expect(report.lostAfter).toEqual({dirty:false,value:{kind:'text',text:'local lost'},valueRevision:2})
      expect(report.writes).toEqual({conflict:1,input:1,lost:1})
      expect(report.publicFailure).toMatchObject({code:'storyboard_revision_conflict',message:'storyboard_revision_conflict',retryable:false})
      expect(report.publicFailure.keys.sort()).toEqual(['code','message','name','retryable'])
      expect(text).not.toContain('PRIVATE')
    } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
  }, 45000)
})
