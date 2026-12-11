import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { build } from 'vite'

describe('real Electron sandboxed template contextBridge', () => {
  it('keeps catch(e => e.code) and only public DTO fields; Error negative control loses code', async () => {
    const repo = resolve(process.cwd(), '../..'), parent = join(repo, 'tmp')
    const evidence = join(repo, 'output/template-purge-2026-10-04')
    await mkdir(parent, { recursive: true }); await mkdir(evidence, { recursive: true })
    const root = await mkdtemp(join(parent, 'template-context-bridge-'))
    const source = join(root, 'preload.ts'), resultPath = join(root, 'result.json')
    try {
      await writeFile(source, `
        import { contextBridge, ipcRenderer } from 'electron';
        import { createWorkbenchTemplatesApi } from ${JSON.stringify(resolve(__dirname, 'workbenchTemplatesApi.ts').replaceAll('\\', '/'))};
        contextBridge.exposeInMainWorld('videoTool', createWorkbenchTemplatesApi(ipcRenderer));
        contextBridge.exposeInMainWorld('baselineError', () => Promise.reject(Object.assign(new Error('baseline'), { code: 'template_operation_in_progress' })));
        contextBridge.exposeInMainWorld('report', value => ipcRenderer.send('report', value));
      `)
      await build({ configFile: false, logLevel: 'silent',
        build: { ssr: true, target: 'node24', outDir: join(root, 'bundle'), emptyOutDir: true,
          rollupOptions: { input: source, external: ['electron'], output: { format: 'cjs', entryFileNames: 'preload.cjs' } } },
        ssr: { noExternal: true, external: ['electron'] },
      })
      await writeFile(join(root, 'main.cjs'), `
        const { app, BrowserWindow, ipcMain } = require('electron'), fs = require('node:fs');
        app.setPath('userData', ${JSON.stringify(join(root, 'profile'))}); app.disableHardwareAcceleration();
        let win;
        ipcMain.handle('hoodmagic:templates:mutate', (event, request) => {
          if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw Error('untrusted');
          if (request.operationId === 'transport') throw Error('PRIVATE_PATH_AND_STACK');
          return request.operationId === 'busy'
            ? {ok:false,error:{code:'template_operation_in_progress',message:'Finish or cancel the operation.',stack:'PRIVATE_STACK',details:'PRIVATE_BUNDLE'}}
            : {ok:false,error:{code:'template_operation_failed',message:'The operation did not finish.'}};
        });
        ipcMain.on('report', (event, value) => {
          if (event.sender !== win.webContents) return;
          fs.writeFileSync(${JSON.stringify(resultPath)}, JSON.stringify(value)); app.exit(0);
        });
        app.whenReady().then(async () => {
          win = new BrowserWindow({show:false, webPreferences:{preload:${JSON.stringify(join(root, 'bundle/preload.cjs'))},contextIsolation:true,sandbox:true,nodeIntegration:false}});
          win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
          await win.loadURL('data:text/html,<html><body>owned-context-bridge</body></html>');
          await win.webContents.executeJavaScript(\`(async () => {
            const inspect = async action => { try { await action(); return {unexpectedSuccess:true}; } catch(e) { return {code:e.code,message:e.message,keys:Object.keys(e),stack:e.stack}; } };
            const baseline = await inspect(() => window.baselineError());
            const busy = await inspect(() => window.videoTool.mutateWorkbenchTemplates({operationId:'busy'}));
            const generic = await inspect(() => window.videoTool.mutateWorkbenchTemplates({operationId:'generic'}));
            const transport = await inspect(() => window.videoTool.mutateWorkbenchTemplates({operationId:'transport'}));
            window.report({baseline:{message:baseline.message,codePresent:typeof baseline.code==='string'},busy,generic,transport});
          })()\`);
        }).catch(error => { fs.writeFileSync(${JSON.stringify(resultPath)},JSON.stringify({failure:String(error)})); app.exit(1); });
      `)
      const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
      const child = spawn(createRequire(import.meta.url)('electron') as string, [join(root, 'main.cjs')], { cwd: process.cwd(), env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let messages = ''
      child.stderr.on('data', bytes => { messages = (messages + bytes).slice(-6000) })
      await new Promise<void>((yes, no) => {
        const timer = setTimeout(() => { child.kill(); no(new Error(`Context bridge deadline: ${messages}`)) }, 30000)
        child.once('error', error => { clearTimeout(timer); no(error) })
        child.once('exit', code => { clearTimeout(timer); code === 0 ? yes() : no(new Error(`Electron exited ${code}: ${messages}`)) })
      })
      const text = await readFile(resultPath, 'utf8'), report = JSON.parse(text)
      await writeFile(join(evidence, 'actual-context-bridge.json'), text)
      expect(report.baseline).toMatchObject({ codePresent: false })
      expect(report.busy.code).toBe('template_operation_in_progress')
      expect(report.busy.keys.sort()).toEqual(['code', 'message', 'name'])
      expect(report.generic.code).toBe('template_operation_failed')
      expect(report.transport.code).toBe('template_response_unknown')
      expect(text).not.toMatch(/PRIVATE|stack":/u)
    } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
  }, 45000)
})
