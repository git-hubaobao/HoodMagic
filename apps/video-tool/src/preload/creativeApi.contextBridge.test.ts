import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { build } from 'vite'

/** Production preload + shared safe-error DTO + real Renderer cursor hook, across an actual
 * sandboxed Electron contextBridge. Main IPC data and timing are controlled
 * fixtures; no claim about production Harness/SQLite, packaged UI or providers. */
describe('Creative API real sandboxed contextBridge', () => {
  it('preserves exact native identities and bilingual safe errors, then isolates duplicate and late conversation cursor responses', async () => {
    const repo = resolve(process.cwd(), '../..'), parent = join(repo, 'tmp')
    const evidence = join(repo, 'output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/preload/creative-context-bridge')
    await mkdir(parent, { recursive: true }); await mkdir(evidence, { recursive: true })
    const root = await mkdtemp(join(parent, 'creative-context-')), resultPath = join(root, 'result.json')
    const appSource = (name: string) => JSON.stringify(resolve(process.cwd(), 'src', name).replaceAll('\\', '/'))
    const preload = join(root, 'preload.ts'), main = join(root, 'main.ts'), renderer = join(root, 'renderer.tsx')
    await writeFile(preload, `
      import{contextBridge,ipcRenderer}from'electron';
      import{createCreativeApi}from${appSource('preload/creativeApi.ts')};
      contextBridge.exposeInMainWorld('videoTool',createCreativeApi(ipcRenderer));
      contextBridge.exposeInMainWorld('creativeBridgeFixture',{control:value=>ipcRenderer.invoke('creative-bridge-fixture-control',value)});
    `)
    await writeFile(renderer, `
      import{createElement as h}from'react';import{createRoot}from'react-dom/client';import{flushSync}from'react-dom';
      import{useCreativeConversationEvents}from${appSource('renderer/src/features/creative/useCreativeConversationEvents.ts')};
      import{creativeErrorMessage}from${appSource('renderer/src/features/creative/creativeErrorMessage.ts')};
      import{readCreativeBridgeError}from${appSource('shared/creative/errorBridge.ts')};
      const check=(condition,message)=>{if(!condition)throw Error(message)},pause=()=>new Promise(resolve=>setTimeout(resolve,15));
      async function wait(read,label){const deadline=Date.now()+15000;while(!await read()){if(Date.now()>deadline)throw Error('Bridge fixture deadline: '+label);await pause()}}
      const api=window.videoTool,control=window.creativeBridgeFixture.control,root=createRoot(document.querySelector('main'));let current='A',seen=[],settled=0;
      function View(){const events=useCreativeConversationEvents(api,current,()=>settled++);seen=events;return h('section',{'data-session':current},events.map(event=>h('p',{key:event.sequence,'data-sequence':event.sequence,'data-owner':event.sessionId},event.text??'')))}
      const render=()=>flushSync(()=>root.render(h(View)));
      const body=()=>document.querySelector('main').textContent;
      (async()=>{
        const errors=[];
        for(const action of ['check_update','repair']){
          const error=await api.creative({type:'runtimeCheck',action}).then(()=>{throw Error('Expected safe Main failure')},error=>error);
          const detail=readCreativeBridgeError(error);check(detail,'Safe detail survives actual bridge');
          check(!Object.hasOwn(error,'assistantError'),'Electron really copied Error without its custom field');
          check(!error.message.includes('PRIVATE_'),'Underlying payload is not in Error.message');
          errors.push({detail,messageZh:creativeErrorMessage(error,'zh'),messageEn:creativeErrorMessage(error,'en'),customFieldDropped:!Object.hasOwn(error,'assistantError')});
        }
        check(errors[0].detail.code==='runtime_bundle_corrupt'&&errors[0].messageZh==='助手环境校验失败，草稿已保留。'&&errors[0].messageEn==='Assistant verification failed. Your draft is preserved.','Exact safe bilingual message survives bridge');
        check(errors[1].detail.code==='assistant_operation_failed','Malformed error DTO becomes safe fallback without invented lifecycle status');
        const focusRequest={type:'resolveCurrentInput',operationId:'focus-exact-operation',projectId:'P',sessionId:'A',objectKind:'task',objectId:'native-chat'};
        const focus=(await api.creative(focusRequest)).result;
        check(focus.id==='native-chat'&&focus.revision===8&&focus.focusId==='native-focus-original'&&focus.focusRevision===1&&focus.contentHash==='a'.repeat(64),'Exact Main-fixed focus version and original hash survive bridge');
        const reconcile={type:'reconcileNativeContinuation',projectId:'P',sessionId:'A',continuationId:'original-continuation',expectedRevision:7,runtimeInputOperationId:'continue-original-input',dispatchClaimId:'original-dispatch-claim'};
        const recovered=(await api.creative(reconcile)).result;
        check(recovered.runtimeInputOperationId===reconcile.runtimeInputOperationId&&recovered.sourceOperationId==='original-source'&&recovered.state==='reconciliation_required','Original unknown remains unknown through the exact bridge request');
        const notifications=[],remove=api.onCreativeConversation(value=>notifications.push(value));
        await control({action:'notify',sessionId:'A'});await wait(()=>notifications.length===1,'safe session notification');
        check(JSON.stringify(notifications)==='[{"sessionId":"A"}]','Preload projects only session ID from real IPC notification');remove();
        await control({action:'notify',sessionId:'A'});await pause();check(notifications.length===1,'Removed real bridge listener does not receive more events');

        render();await wait(()=>seen.length===2,'A initial actual cursor read');
        check(seen.every(event=>event.sessionId==='A')&&seen[0].sequence===1&&seen[1].sequence===2,'Foreign event rejected and repeated sequence deduplicated/sorted');
        check(body()==='A openingA final','Actual hook renders only exact A bodies once');
        await control({action:'hold-a'});await control({action:'notify',sessionId:'A'});await wait(async()=>(await control({action:'status'})).held,'A read is actually pending in Main fixture');
        current='B';render();await wait(()=>seen.length===1&&seen[0].sessionId==='B','B independent cursor');
        await control({action:'release-a'});await pause();await pause();
        check(body()==='B final'&&seen.length===1&&seen[0].messageId==='B-answer','Late A result cannot enter B');
        await control({action:'notify',sessionId:'B'});await wait(async()=>(await control({action:'status'})).requests.filter(request=>request.type==='conversationEvents'&&request.sessionId==='B').length>=2,'duplicate B catch-up happened');
        await pause();check(seen.length===1&&body()==='B final','Duplicate late B page never duplicates or replaces visible body');
        root.unmount();const before=(await control({action:'status'})).requests.length;await control({action:'notify',sessionId:'B'});await pause();
        const status=await control({action:'status'});check(status.requests.length===before,'Unmount removes actual notification listener and causes no further cursor read');
        check(status.requests.every(request=>['runtimeCheck','resolveCurrentInput','reconcileNativeContinuation','conversationEvents'].includes(request.type)),'Bridge recovery never sends, resumes, retries, generates or creates task');
        check(status.requests.filter(request=>request.type==='resolveCurrentInput').length===1&&status.requests.filter(request=>request.type==='reconcileNativeContinuation').length===1,'Exact deliberate native reads have no automatic replay');
        check(JSON.stringify(status.requests.find(request=>request.type==='resolveCurrentInput'))===JSON.stringify(focusRequest),'Exact focus request reaches Main unchanged');
        check(JSON.stringify(status.requests.find(request=>request.type==='reconcileNativeContinuation'))===JSON.stringify(reconcile),'All six original reconciliation identities reach Main unchanged');
        const answerContinuation={type:'continueAnswer',operationId:'append-segment-once',sessionId:'A',sourceAnswerId:'A-answer'};
        const continuationReceipt=(await api.creative(answerContinuation)).result;
        const afterContinuation=await control({action:'status'});
        check(continuationReceipt.accepted===true&&continuationReceipt.operationId===answerContinuation.operationId&&continuationReceipt.turnId===answerContinuation.operationId,'Exact continuation admission receipt crossed the real IPC bridge');
        check(afterContinuation.requests.length===status.requests.length+1&&JSON.stringify(afterContinuation.requests.at(-1))===JSON.stringify(answerContinuation),'One deliberately requested answer continuation reached Main with exact identity');
        const impactRequest={type:'sessionDeletionImpact',projectId:'P',sessionId:'ARCHIVED'};
        const impact=(await api.creative(impactRequest)).result;
        check(impact.projectId==='P'&&impact.sessionId==='ARCHIVED'&&impact.sessionRevision===9&&impact.impactFingerprint==='b'.repeat(64)&&impact.canDelete,'Reviewed archive identity crosses the real bridge');
        const deleteRequest={type:'deleteSession',operationId:'delete-once',projectId:impact.projectId,sessionId:impact.sessionId,expectedSessionRevision:impact.sessionRevision,impactFingerprint:impact.impactFingerprint,confirmation:'PERMANENTLY_DELETE_SESSION'};
        const first=await api.creative(deleteRequest).then(()=>null,error=>readCreativeBridgeError(error));
        check(first?.code==='session_deletion_outcome_unknown'&&first.retryable,'Lost acknowledgement did not become success across the bridge');
        const deleted=(await api.creative(deleteRequest)).result,afterDelete=await control({action:'status'});
        check(deleted.deleted&&deleted.operationId===deleteRequest.operationId&&deleted.sessionId===deleteRequest.sessionId,'The same request returned the exact archive deletion receipt');
        check(JSON.stringify(afterDelete.requests.slice(-3))===JSON.stringify([impactRequest,deleteRequest,deleteRequest]),'Preview, explicit confirmation and deliberate original retry reached Main unchanged');
        const changedProject=await api.creative({type:'deleteProject',projectId:'TRASHED',operationId:'project-race',expectedProjectRevision:1,impactFingerprint:'c'.repeat(64),confirmation:'PERMANENTLY_DELETE_PROJECT'}).then(()=>null,error=>readCreativeBridgeError(error));
        check(changedProject?.code==='project_deletion_impact_conflict'&&changedProject.messageEn.includes('Refresh the list'),'A definite project refusal keeps its domain code across the real bridge');
        await control({action:'report',report:{status:'Passed',exactSessionDeletionRoundTrip:true,errors,focus,recovered,notifications,cursorEvents:seen,settled,requests:afterContinuation.requests,answerContinuation,continuationReceipt,exactAnswerContinuationRoundTrip:true,actualSandboxedContextBridge:true,customErrorFieldsReallyDropped:true,exactNativeIdentities:true,bilingualSafeErrors:true,notificationPayloadProjected:true,lateCursorIsolated:true,duplicateCursorDeduplicated:true,listenerRemoved:true,noInputCreationOrReplay:true,boundary:'Production Creative preload/shared safe DTO and production Renderer cursor hook across actual sandboxed Electron contextBridge. Controlled Main IPC data/timing; no production Harness/SQLite, packaged UI, model or media supplier.'}});
      })().catch(async error=>{await control({action:'report',report:{status:'Failed',failure:String(error),stack:error.stack}})});
    `)
    await writeFile(join(root, 'index.html'), '<!doctype html><html><body><main></main><script type="module" src="./renderer.tsx"></script></body></html>')
    await writeFile(main, `
      import{app,BrowserWindow,ipcMain}from'electron';import{writeFileSync}from'node:fs';
      import{CREATIVE_CHANNEL}from${appSource('shared/creative/contracts.ts')};
      import{classifyAssistantError,projectAssistantError}from${appSource('main/creative/CreativeAssistantErrors.ts')};
      app.setPath('userData',${JSON.stringify(join(root, 'profile'))});app.disableHardwareAcceleration();
      let window,holdA=false,releaseA,deleteSeen=false;const requests=[];
      const event=(sessionId,sequence,text)=>({projectId:'P',sessionId,turnId:sessionId+'-turn',sequence,type:'assistant_text',messageId:sessionId+'-answer',text,final:sequence!==1});
      const trusted=event=>window&&event.sender===window.webContents&&event.senderFrame===window.webContents.mainFrame;
      ipcMain.handle(CREATIVE_CHANNEL,async(eventSource,request)=>{
        if(!trusted(eventSource))throw Error('untrusted fixture sender');requests.push(structuredClone(request));
        if(request.type==='runtimeCheck')return request.action==='repair'?{error:{code:'PRIVATE_INVALID/CODE',messageZh:'PRIVATE_ZH',messageEn:'PRIVATE_EN',scope:'input',retryable:false}}:{error:projectAssistantError({code:'runtime_bundle_corrupt',messageZh:'助手环境校验失败，草稿已保留。',messageEn:'Assistant verification failed. Your draft is preserved.',scope:'runtime',retryable:false,action:'install_runtime',payload:'PRIVATE_PAYLOAD',stack:'PRIVATE_STACK',apiKey:'PRIVATE_KEY'})};
        if(request.type==='resolveCurrentInput')return{result:{kind:'object',objectKind:'task',id:'native-chat',revision:8,contentHash:'a'.repeat(64),focusId:'native-focus-original',focusRevision:1,inputSupport:'text'}};
        if(request.type==='reconcileNativeContinuation')return{result:{state:'reconciliation_required',runtimeInputOperationId:'continue-original-input',sourceOperationId:'original-source'}};
        if(request.type==='continueAnswer')return{result:{accepted:true,operationId:request.operationId,turnId:request.operationId,queued:false}};
        if(request.type==='deleteProject')return{error:classifyAssistantError(Object.assign(new Error('private impact has changed'),{code:'project_deletion_impact_conflict'}))};
        if(request.type==='sessionDeletionImpact')return{result:{projectId:'P',sessionId:'ARCHIVED',sessionTitle:'Archive fixture',sessionRevision:9,impactFingerprint:'b'.repeat(64),canDelete:true,counts:{messages:1},blockers:[],retainedObjects:[]}};
        if(request.type==='deleteSession'){
          if(!deleteSeen){deleteSeen=true;return{error:{code:'session_deletion_outcome_unknown',messageZh:'尚未收到删除回执，请重试原操作核对结果。',messageEn:'The delete operation was not acknowledged. Retry the original operation to check its outcome.',scope:'input',retryable:true}}}
          return{result:{operationId:'delete-once',projectId:'P',sessionId:'ARCHIVED',deleted:true,deletedAt:'2026-12-10T00:00:00.000Z',counts:{messages:1}}};
        }
        if(request.type==='conversationEvents'){
          if(request.sessionId==='A'&&holdA)return new Promise(resolve=>{releaseA=()=>resolve({result:{events:[event('A',5,'LATE A MUST NOT ENTER B')],lastSequence:5}})});
          return{result:{events:request.sessionId==='A'?[event('A',2,'A final'),event('A',1,'A opening'),event('A',2,'A final'),event('B',3,'FOREIGN B MUST NOT ENTER A')]:[event('B',4,'B final'),event('B',4,'B final')],lastSequence:request.sessionId==='A'?3:4}};
        }
        throw Error('Unexpected Creative request '+request.type);
      });
      ipcMain.handle('creative-bridge-fixture-control',(event,input)=>{
        if(!trusted(event))throw Error('untrusted fixture control');
        if(input.action==='notify'){window.webContents.send('hoodmagic:creative:conversation',{sessionId:input.sessionId,payload:{apiKey:'PRIVATE_NOTIFICATION'},sequence:999});return true}
        if(input.action==='hold-a'){holdA=true;return true}
        if(input.action==='release-a'){releaseA?.();holdA=false;return true}
        if(input.action==='status')return{held:!!releaseA,requests};
        if(input.action==='report'){writeFileSync(${JSON.stringify(resultPath)},JSON.stringify(input.report));setTimeout(()=>app.exit(input.report.status==='Passed'?0:1),20);return true}
        throw Error('Unexpected fixture control');
      });
      app.whenReady().then(async()=>{
        window=new BrowserWindow({show:false,webPreferences:{preload:${JSON.stringify(join(root, 'preload/preload.cjs'))},contextIsolation:true,sandbox:true,nodeIntegration:false}});
        window.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_request,callback)=>callback({cancel:true}));
        await window.loadFile(${JSON.stringify(join(root, 'renderer/index.html'))});
      }).catch(error=>{writeFileSync(${JSON.stringify(resultPath)},JSON.stringify({status:'Failed',failure:String(error)}));app.exit(1)});
    `)
    for (const [source, outDir, name] of [[preload, join(root, 'preload'), 'preload.cjs'], [main, join(root, 'main'), 'main.cjs']] as const) {
      await build({ configFile: false, logLevel: 'silent', build: { ssr: true, target: 'node24', outDir, emptyOutDir: true, rollupOptions: { input: source, external: ['electron'], output: { format: 'cjs', entryFileNames: name } } }, ssr: { noExternal: true, external: ['electron'] } })
    }
    const localRequire = createRequire(import.meta.url)
    await build({ configFile: false, root, base: './', logLevel: 'silent', resolve: { alias: [
      { find: /^react$/u, replacement: localRequire.resolve('react') },
      { find: /^react-dom$/u, replacement: localRequire.resolve('react-dom') },
      { find: /^react-dom\/client$/u, replacement: localRequire.resolve('react-dom/client') },
    ] }, build: { outDir: join(root, 'renderer'), emptyOutDir: true, rollupOptions: { input: join(root, 'index.html') } } })
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(createRequire(import.meta.url)('electron') as string, [join(root, 'main/main.cjs')], { cwd: process.cwd(), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', bytes => { stderr = (stderr + bytes).slice(-8000) })
    let exitCode: number | null = null
    await new Promise<void>((resolveRun, rejectRun) => {
      const timer = setTimeout(() => { child.kill(); rejectRun(new Error(`Creative contextBridge deadline: ${stderr}`)) }, 45_000)
      child.once('error', error => { clearTimeout(timer); rejectRun(error) })
      child.once('exit', code => { clearTimeout(timer); exitCode = code; resolveRun() })
    })
    const text = await readFile(resultPath, 'utf8'), report = JSON.parse(text)
    await writeFile(join(evidence, `bridge-${process.pid}-${Date.now()}.json`), text)
    expect(exitCode, JSON.stringify(report)).toBe(0)
    expect(report).toMatchObject({ status: 'Passed', exactSessionDeletionRoundTrip: true, actualSandboxedContextBridge: true, exactAnswerContinuationRoundTrip: true, customErrorFieldsReallyDropped: true, exactNativeIdentities: true, bilingualSafeErrors: true, notificationPayloadProjected: true, lateCursorIsolated: true, duplicateCursorDeduplicated: true, listenerRemoved: true, noInputCreationOrReplay: true })
    expect(text).not.toMatch(/PRIVATE_|LATE A MUST NOT ENTER B|FOREIGN B MUST NOT ENTER A/u)
  }, 90_000)
})
