import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'
import { prepareAuditModule } from '../../../../test-support/prepareAuditModule'

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

it('keeps audio parameters inside compact viewports and above the upload toolbar', async () => {
  const tempRoot = join(appRoot, '../../tmp/audio-popup-layout')
  await mkdir(tempRoot, { recursive: true })
  const runRoot = await mkdtemp(join(tempRoot, 'run-'))
  const evidenceRoot = join(appRoot, '../../output/ui-interaction-2026-10-06')
  await mkdir(evidenceRoot, { recursive: true })
  const evidence = join(evidenceRoot, `audio-parameter-layout-${basename(runRoot)}.json`)
  const processLog = join(evidenceRoot, `audio-parameter-layout-${basename(runRoot)}.log`)
  let diagnostics = ''
  let auditFailed = false
  let cleanupFailure: PromiseRejectedResult | undefined
  let modulePreparation: Awaited<ReturnType<typeof prepareAuditModule>> | undefined
  const moduleId = 'virtual:audio-popup-audit'
  const browserModule = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { WorkflowParameterPanel, WorkflowParameterOptionGroup } from '/src/renderer/src/components/workflow/WorkflowParameterControls.tsx';
    import '/src/renderer/src/styles.css';
    import '/src/renderer/src/canvas.css';
    import '/src/renderer/src/polish.css';
    window.__submitted = 0;
    const h=React.createElement;
    window.__uploaded = 0;
    const fields=h('div',{className:'audio-parameter-fields'},h('strong',{},'Speech synthesis'),...['Voice','Format','Sample rate','Speed','Volume','Pitch'].map(label=>h('label',{key:label},h('span',{},label),h('input',{'aria-label':label,defaultValue:label,onClick:()=>window.__submitted++}))));
    const panel=h(WorkflowParameterPanel,{label:'Audio settings',summary:'Youthful Man · MP3 · 1×',variant:'audio'},fields);
    const composer=h('section',{className:'canvas-node-composer',style:{left:20,top:190}},panel);
    const tools=h('div',{className:'canvas-node-top-tools',style:{left:20,top:140}},h('button',{id:'upload',onClick:()=>window.__uploaded++},'Upload'));
    createRoot(document.getElementById('root')).render(h('div',{className:'canvas-workbench',style:{position:'relative',height:'100vh'}},composer,tools));

  `
  const server = await createServer({
    root: appRoot,
    cacheDir: join(runRoot, 'vite-cache'),
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'audio-popup-audit',
        handleHotUpdate() { return [] },
        resolveId: (id) => (id === moduleId ? `\0${moduleId}` : undefined),
        load: (id) => (id === `\0${moduleId}` ? browserModule : undefined),
        configureServer(server) {
          server.middlewares.use(async (request, response, next) => {
            if (request.url !== '/audit') return next()
            response.setHeader('Content-Type', 'text/html')
            response.end(
              await server.transformIndexHtml(
                '/audit',
                '<html><body><div id="root"></div><script type="module" src="/@id/virtual:audio-popup-audit"></script></body></html>',
              ),
            )
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0 },
  })
  try {
    // A cold optimizer can reload after loadURL resolves and race the first CDP
    // focus command. Prepare its complete graph before creating any renderer.
    // Preparation shares, rather than extends, the original 30s execution budget.
    const deadline = Date.now() + 30_000
    await server.listen()
    modulePreparation = await prepareAuditModule(server, `/@id/${moduleId}`, deadline)
    const address = server.httpServer?.address() as { port: number }
    const mainPath = join(runRoot, 'main.cjs')
    await writeFile(
      mainPath,
      `
      const {app,BrowserWindow}=require('electron');
      const started=Date.now();let stage='boot';
      const record=(label,detail={})=>process.stderr.write('AUDIO_HOST:'+JSON.stringify({...detail,label,stage,elapsedMs:Date.now()-started})+String.fromCharCode(10));
      const mark=(label,detail={})=>{stage=label;record(label,detail)};
      app.on('child-process-gone',(_event,details)=>record('child-process-gone',details));
      mark('boot');
      app.setPath('userData',${JSON.stringify(join(runRoot, 'profile'))});
      app.whenReady().then(async()=>{
        mark('app-ready');
        const win=new BrowserWindow({show:false,width:1920,height:1080,webPreferences:{backgroundThrottling:false}});
        mark('window-created');
        for(const event of ['did-start-loading','dom-ready','did-finish-load','did-stop-loading','unresponsive','responsive'])win.webContents.on(event,()=>record(event,{url:win.webContents.getURL()}));
        win.webContents.on('did-start-navigation',(_event,url,isInPlace,isMainFrame)=>record('did-start-navigation',{url,isInPlace,isMainFrame}));
        win.webContents.on('did-navigate',(_event,url)=>record('did-navigate',{url}));
        win.webContents.on('did-fail-load',(_event,errorCode,errorDescription,validatedURL,isMainFrame)=>record('did-fail-load',{errorCode,errorDescription,validatedURL,isMainFrame}));
        win.webContents.on('render-process-gone',(_event,details)=>{record('render-process-gone',details);app.exit(1)});
        win.webContents.debugger.on('detach',(_event,reason)=>record('debugger-detach',{reason}));
        win.webContents.on('console-message', details=>process.stderr.write(details.message+String.fromCharCode(10)));
        mark('load-url:start');
        await win.loadURL('http://127.0.0.1:${address.port}/audit');
        mark('load-url:done');
        // This hidden layout fixture needs a running page clock, not physical
        // desktop foreground. Keep all geometry and focus-return checks real.
        mark('debugger-attach:start');
        win.webContents.debugger.attach('1.3');
        mark('debugger-attach:done');
        mark('focus-emulation:start');
        await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
        mark('focus-emulation:done');
        const pageState=async label=>{mark('page-state:start',{waitLabel:label});process.stderr.write('AUDIO_STAGE:'+JSON.stringify({label,nativeVisible:win.isVisible(),nativeFocused:win.isFocused(),page:await win.webContents.executeJavaScript('({visibility:document.visibilityState,focus:document.hasFocus()})')})+String.fromCharCode(10));mark('page-state:done',{waitLabel:label})};
        const waitFor=async expression=>{await pageState('wait:'+expression);for(let i=0;i<400;i++){if(await win.webContents.executeJavaScript(expression))return;await new Promise(r=>setTimeout(r,25))}throw Error('UI wait failed: '+expression)};
        await waitFor("!!document.querySelector('.workflow-parameter-control__trigger')");
        const results=[];
        for(const [width,height,left,top] of [[1264,780],[1440,900],[640,480]].flatMap(([w,h])=>[[w,h,8,8],[w,h,w-348,8],[w,h,8,h-200],[w,h,w-348,h-200]])) {
          mark('layout:start',{width,height,left,top});
          win.setContentSize(width,height);
          await win.webContents.executeJavaScript("Object.assign(document.querySelector('.canvas-node-composer').style,{left:'"+left+"px',top:'"+top+"px',width:'328px'});Object.assign(document.querySelector('.canvas-node-top-tools').style,{left:'"+left+"px',top:'"+(top+40)+"px'})");
          await new Promise(r=>setTimeout(r,70));
          await win.webContents.executeJavaScript("document.querySelector('.workflow-parameter-control__trigger').click()");
          await waitFor("!!document.querySelector('.workflow-parameter-panel')?.style.top");
          const result=await win.webContents.executeJavaScript(\`(()=>{
            const panel=document.querySelector('.workflow-parameter-panel');
            const r=panel.getBoundingClientRect();
            const input=panel.querySelector('input');const b=input.getBoundingClientRect();
            const hit=document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2);
            hit.click();
            input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
            return {bounds:{top:r.top,bottom:r.bottom,left:r.left,right:r.right},hit:hit.getAttribute('aria-label'),width:innerWidth,height:innerHeight,submitted:window.__submitted,auditPage:{visibility:document.visibilityState,focus:document.hasFocus()}};
          })()\`);
          await waitFor("!document.querySelector('.workflow-parameter-panel') && document.activeElement.classList.contains('workflow-parameter-control__trigger')");
          const closed=await win.webContents.executeJavaScript(\`(()=>{const u=document.querySelector('#upload');const r=u.getBoundingClientRect();const hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);hit.click();return {closed:!document.querySelector('.workflow-parameter-panel'),focus:document.activeElement.className,uploadHit:hit.id,uploaded:window.__uploaded}})()\`);
          Object.assign(result,closed);
          await win.webContents.executeJavaScript("document.querySelector('.workflow-parameter-control__trigger').click()");
          await waitFor("!!document.querySelector('.workflow-parameter-panel')?.style.top");
          await win.webContents.executeJavaScript("document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
          await waitFor("!document.querySelector('.workflow-parameter-panel')");
          result.outsideClosed=true;
          results.push(result);
          mark('layout:done',{count:results.length});
        }
        process.stdout.write('AUDIO_AUDIT:'+JSON.stringify(results)+String.fromCharCode(10));app.exit(0);
      }).catch(e=>{mark('error',{at:stage,error:String(e),stack:e?.stack});app.exit(1)});
    `,
    )
    const electron = createRequire(import.meta.url)('electron') as string
    if (Date.now() >= deadline) throw new Error('Audio popup preparation exhausted its 30s execution deadline')
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electron, [mainPath], { cwd: appRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let output = ''
      let errors = ''
      let timedOut = false
      const timeout = setTimeout(() => {
        timedOut = true
        child.kill()
      }, Math.max(1, deadline - Date.now()))
      child.stdout.on('data', (c) => {
        output = (output + String(c)).slice(-65536)
      })
      child.stderr.on('data', (c) => {
        errors = (errors + String(c)).slice(-65536)
        diagnostics = errors
      })
      child.once('error', (error) => { clearTimeout(timeout); reject(error) })
      // close drains stderr and confirms the test-owned process has stopped.
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (timedOut) reject(new Error(`Audio popup audit timeout (30s)\n${errors}`))
        else if (code === 0) resolve(output)
        else reject(new Error(`Audio popup Electron exit ${code}\n${errors}`))
      })
    })
    const results = JSON.parse(output.split('AUDIO_AUDIT:')[1]?.trim() ?? 'null') as Array<{
      bounds: { top: number; bottom: number; left: number; right: number }
      width: number
      height: number
      hit: string
      submitted: number
      outsideClosed: boolean
      closed: boolean
      focus: string
      uploadHit: string
      uploaded: number
      auditPage: { visibility: string; focus: boolean }
    }>
    expect(results).toHaveLength(12)
    results.forEach((result, index) => {
      expect(result.bounds.top).toBeGreaterThanOrEqual(8)
      expect(result.bounds.bottom).toBeLessThanOrEqual(result.height - 8)
      expect(result.bounds.left).toBeGreaterThanOrEqual(8)
      expect(result.bounds.right).toBeLessThanOrEqual(result.width - 8)
      expect(result.hit).toBe('Voice')
      expect(result.submitted).toBe(index + 1)
      expect(result.closed).toBe(true)
      expect(result.outsideClosed).toBe(true)
      expect(result.focus).toBe('workflow-parameter-control__trigger')
      expect(result.uploadHit).toBe('upload')
      expect(result.uploaded).toBe(index + 1)
      expect(result.auditPage).toEqual({ visibility: 'visible', focus: true })
    })
    await writeFile(evidence, JSON.stringify({
      status: 'Passed', kind: 'custom hidden Electron layout fixture', profile: join(runRoot, 'profile'),
      input: 'Legacy DOM dispatch; not the notification native-pointer acceptance', modulePreparation, processLog, results,
    }, null, 2))
    console.info(`[audio layout audit] ${evidence}`)
  } catch (error) {
    auditFailed = true
    await writeFile(evidence, JSON.stringify({
      status: 'Failed', kind: 'custom hidden Electron layout fixture',
      modulePreparation, processLog, error: error instanceof Error ? error.stack : String(error),
    }, null, 2)).catch((evidenceError: unknown) => console.error('Audio popup failure evidence write failed', evidenceError))
    throw error
  } finally {
    const cleanup = await Promise.allSettled([writeFile(processLog, diagnostics), server.close()])
    for (const result of cleanup) {
      if (result.status !== 'rejected') continue
      if (!auditFailed) cleanupFailure ??= result
      else console.error('Audio popup cleanup failed after audit failure', result.reason)
    }
  }
  if (cleanupFailure) throw cleanupFailure.reason
}, 45000)
