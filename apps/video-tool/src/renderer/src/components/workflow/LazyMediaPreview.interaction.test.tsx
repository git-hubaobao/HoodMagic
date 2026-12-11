import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer as createNetServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'

type MediaLifecycleAudit = Readonly<{
  fallbackImageSrc: string | null
  fallbackVideoSrc: string | null
  initialImageHasSrc: boolean
  initialVideoHasSrc: boolean
  offscreenImageHasSrc: boolean
  offscreenVideoHasSrc: boolean
  pauseCallsAfterOffscreen: number
  pauseCallsAfterUnmount: number
  loadCallsAfterOffscreen: number
  loadCallsAfterUnmount: number
  restoredImageSrcAfterOffscreen: string | null
  restoredImageSrc: string | null
  restoredVideoSrcAfterOffscreen: string | null
  restoredVideoSrc: string | null
}>

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const moduleId = 'virtual:hoodmagic-lazy-media-audit'
const resolvedModuleId = `\0${moduleId}`

const reserveLoopbackPort = async () =>
  new Promise<number>((resolve, reject) => {
    const portServer = createNetServer()
    portServer.once('error', reject)
    portServer.listen(0, '127.0.0.1', () => {
      const address = portServer.address()
      if (!address || typeof address === 'string') {
        portServer.close(() => reject(new Error('Could not reserve a loopback port.')))
        return
      }
      portServer.close((error) => (error ? reject(error) : resolve(address.port)))
    })
  })

const browserAuditModule = `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { LazyImagePreview, LazyVideoPreview } from "/src/renderer/src/components/workflow/LazyMediaPreview.tsx";

const observers = new Map();
class TestIntersectionObserver {
  constructor(callback) {
    this.callback = callback;
  }
  observe(element) {
    observers.set(element, this);
  }
  disconnect() {
    for (const [element, observer] of observers) {
      if (observer === this) observers.delete(element);
    }
  }
}
window.IntersectionObserver = TestIntersectionObserver;

let pauseCalls = 0;
let loadCalls = 0;
HTMLMediaElement.prototype.pause = function () {
  pauseCalls += 1;
};
HTMLMediaElement.prototype.load = function () {
  loadCalls += 1;
};

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const setVisible = async (element, isIntersecting) => {
  const observer = observers.get(element);
  if (!observer) throw new Error("Media element was not observed.");
  flushSync(() => observer.callback([{ isIntersecting, target: element }], observer));
  await settle();
};

window.__runLazyMediaAudit = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(createElement("div", null,
    createElement(LazyImagePreview, { alt: "Preview image", src: "https://media.invalid/image.png" }),
    createElement(LazyVideoPreview, {
      "aria-label": "Preview video",
      controls: true,
      src: "https://media.invalid/video.mp4",
    }),
  )));
  await settle();

  const image = host.querySelector("img");
  const video = host.querySelector("video");
  const initialImageHasSrc = image.hasAttribute("src");
  const initialVideoHasSrc = video.hasAttribute("src");

  await setVisible(image, true);
  await setVisible(video, true);
  const restoredImageSrc = image.getAttribute("src");
  const restoredVideoSrc = video.getAttribute("src");

  const pausesBeforeOffscreen = pauseCalls;
  const loadsBeforeOffscreen = loadCalls;
  await setVisible(image, false);
  await setVisible(video, false);
  const offscreenImageHasSrc = image.hasAttribute("src");
  const offscreenVideoHasSrc = video.hasAttribute("src");
  const pauseCallsAfterOffscreen = pauseCalls - pausesBeforeOffscreen;
  const loadCallsAfterOffscreen = loadCalls - loadsBeforeOffscreen;

  await setVisible(image, true);
  await setVisible(video, true);
  const restoredImageSrcAfterOffscreen = image.getAttribute("src");
  const restoredVideoSrcAfterOffscreen = video.getAttribute("src");
  const pausesBeforeUnmount = pauseCalls;
  const loadsBeforeUnmount = loadCalls;
  flushSync(() => root.unmount());
  const pauseCallsAfterUnmount = pauseCalls - pausesBeforeUnmount;
  const loadCallsAfterUnmount = loadCalls - loadsBeforeUnmount;

  delete window.IntersectionObserver;
  const fallbackHost = document.createElement("div");
  document.body.append(fallbackHost);
  const fallbackRoot = createRoot(fallbackHost);
  flushSync(() => fallbackRoot.render(createElement("div", null,
    createElement(LazyImagePreview, { alt: "Fallback image", src: "fallback-image.png" }),
    createElement(LazyVideoPreview, { "aria-label": "Fallback video", src: "fallback-video.mp4" }),
  )));
  await settle();
  const fallbackImageSrc = fallbackHost.querySelector("img").getAttribute("src");
  const fallbackVideoSrc = fallbackHost.querySelector("video").getAttribute("src");
  flushSync(() => fallbackRoot.unmount());

  return {
    fallbackImageSrc,
    fallbackVideoSrc,
    initialImageHasSrc,
    initialVideoHasSrc,
    offscreenImageHasSrc,
    offscreenVideoHasSrc,
    pauseCallsAfterOffscreen,
    pauseCallsAfterUnmount,
    loadCallsAfterOffscreen,
    loadCallsAfterUnmount,
    restoredImageSrcAfterOffscreen,
    restoredImageSrc,
    restoredVideoSrcAfterOffscreen,
    restoredVideoSrc,
  };
};
`

const runBrowserAudit = async (): Promise<MediaLifecycleAudit> => {
  const temporaryDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-lazy-media-audit-'))
  const port = await reserveLoopbackPort()
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-lazy-media-audit',
        resolveId: (id) => (id === moduleId ? resolvedModuleId : undefined),
        load: (id) => (id === resolvedModuleId ? browserAuditModule : undefined),
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__lazy-media-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__lazy-media-audit',
              `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
            )
            response.statusCode = 200
            response.setHeader('Content-Type', 'text/html; charset=utf-8')
            response.end(html)
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port, strictPort: true },
  })
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const mainSource = `
const { app, BrowserWindow } = require("electron");
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_LAZY_MEDIA_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  await window.loadURL(process.env.HOODMAGIC_LAZY_MEDIA_URL);
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await window.webContents.executeJavaScript("typeof window.__runLazyMediaAudit", true) === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const result = await window.webContents.executeJavaScript("window.__runLazyMediaAudit()", true);
  process.stdout.write("HOODMAGIC_LAZY_MEDIA_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Lazy media audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_LAZY_MEDIA_URL: `http://127.0.0.1:${address.port}/__lazy-media-audit`,
          HOODMAGIC_LAZY_MEDIA_USER_DATA: join(temporaryDirectory, 'user-data'),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Lazy media audit timed out: ${stderr}`))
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
        else reject(new Error(`Lazy media audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_LAZY_MEDIA_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Lazy media audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as MediaLifecycleAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('LazyMediaPreview browser lifecycle', () => {
  let audit: MediaLifecycleAudit

  beforeAll(async () => {
    audit = await runBrowserAudit()
  }, 60_000)

  it('offloads media outside the viewport and restores the real sources when visible', () => {
    expect(audit.initialImageHasSrc).toBe(false)
    expect(audit.initialVideoHasSrc).toBe(false)
    expect(audit.restoredImageSrc).toBe('https://media.invalid/image.png')
    expect(audit.restoredVideoSrc).toBe('https://media.invalid/video.mp4')
    expect(audit.offscreenImageHasSrc).toBe(false)
    expect(audit.offscreenVideoHasSrc).toBe(false)
    expect(audit.restoredImageSrcAfterOffscreen).toBe('https://media.invalid/image.png')
    expect(audit.restoredVideoSrcAfterOffscreen).toBe('https://media.invalid/video.mp4')
  })

  it('pauses and resets video decoding offscreen and during unmount', () => {
    expect(audit.pauseCallsAfterOffscreen).toBeGreaterThanOrEqual(1)
    expect(audit.loadCallsAfterOffscreen).toBeGreaterThanOrEqual(1)
    expect(audit.pauseCallsAfterUnmount).toBeGreaterThanOrEqual(1)
    expect(audit.loadCallsAfterUnmount).toBeGreaterThanOrEqual(1)
  })

  it('loads sources when IntersectionObserver is unavailable', () => {
    expect(audit.fallbackImageSrc).toBe('fallback-image.png')
    expect(audit.fallbackVideoSrc).toBe('fallback-video.mp4')
  })
})
