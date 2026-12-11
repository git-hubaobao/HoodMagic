import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { expect, it } from 'vitest'

type ModeAudit = { checks: Record<string, boolean> }
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const browserAuditModule = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {ComposerMaterialStack} from '/src/renderer/src/components/generation/ComposerMaterialStack.tsx';
window.__runChatModeAudit=async()=>{
 const checks={};const host=document.createElement('div');host.className='media-composer';host.style.cssText='position:fixed;left:90px;top:280px;width:500px;height:130px';document.body.append(host);const root=createRoot(host);const tick=()=>new Promise(r=>setTimeout(r,90));
 for(const count of [0,1,2,5,6,12]){
   flushSync(()=>root.render(h(ComposerMaterialStack,{items:Array.from({length:count},(_,i)=>({id:'item-'+i,kind:i%3===0?'Image':i%3===1?'Text':'Audio',label:'Material '+i})),chinese:false})));await tick();
   const trigger=host.querySelector('button');if(!count){checks.zeroEmpty=!trigger;continue}
   if(count===1){checks.singleComplete=Boolean(host.querySelector('.composer-material-single'))&&!host.querySelector('.composer-material-stack__count,.composer-material-stack__layer');checks.singleDirect=trigger.getAttribute('aria-label')==='Material 0'&&!trigger.hasAttribute('aria-haspopup');continue}
   checks['layers'+count]=host.querySelectorAll('.composer-material-stack__layer').length===Math.min(count,3);
   trigger.click();await tick();const panel=document.querySelector('.composer-material-popover');const list=panel.querySelector('.composer-material-popover__list');checks['complete'+count]=list.querySelectorAll('.composer-material').length===count;
   const before=host.getBoundingClientRect();checks['floating'+count]=panel.parentElement===document.body&&host.getBoundingClientRect().height===130;
   if(count>=5){const viewport=list.getBoundingClientRect();checks['fiveVisible'+count]=[...list.querySelectorAll('.composer-material')].slice(0,5).every(item=>{const bounds=item.getBoundingClientRect();return bounds.left>=viewport.left&&bounds.right<=viewport.right})}
   if(count===12){
     list.firstElementChild.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));await tick();checks.keyboardLast=document.activeElement===list.lastElementChild&&list.scrollLeft>0;
     document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}));await tick();checks.keyboardFirst=document.activeElement===list.firstElementChild;
     list.firstElementChild.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));await tick();checks.arrowNavigation=document.activeElement===list.children[1];
     panel.querySelector('[aria-label="Next materials"]').click();await new Promise(resolve=>setTimeout(resolve,450));checks.nextButton=list.scrollLeft>0;
     panel.querySelector('[aria-label="Previous materials"]').click();await new Promise(resolve=>setTimeout(resolve,450));checks.previousButton=list.scrollLeft===0;
     const panelBefore=panel.getBoundingClientRect();host.style.left='150px';host.style.top='220px';await tick();const panelAfter=panel.getBoundingClientRect();checks['tracksPosition '+panelBefore.left+','+panelBefore.top+' to '+panelAfter.left+','+panelAfter.top]=panelBefore.left!==panelAfter.left&&panelBefore.top!==panelAfter.top;checks.viewport=panelAfter.left>=0&&panelAfter.right<=innerWidth&&panelAfter.top>=0&&panelAfter.bottom<=innerHeight;
     list.dispatchEvent(new WheelEvent('wheel',{deltaY:170,bubbles:true}));await tick();checks.wheelScroll=list.scrollLeft>0;
   }
   panel.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await tick();checks['escape'+count]=!document.querySelector('.composer-material-popover')&&document.activeElement===trigger;
   trigger.click();await tick();trigger.click();await tick();checks['toggle'+count]=!document.querySelector('.composer-material-popover');
 }
 const trigger=host.querySelector('button');trigger.click();await tick();document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));await tick();checks.outsideClose=!document.querySelector('.composer-material-popover');checks.outsideFocus=document.activeElement===trigger;
 root.unmount();host.remove();return {checks};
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
  const window = new BrowserWindow({ show: true, x: -10000, y: -10000, webPreferences: { backgroundThrottling: false } });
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

it('browses every connected material with stable overlay geometry and keyboard focus', async () => {
  const result = await runBrowserAudit()
  for (const [name, passed] of Object.entries(result.checks)) expect(passed, name).toBe(true)
}, 60000)
