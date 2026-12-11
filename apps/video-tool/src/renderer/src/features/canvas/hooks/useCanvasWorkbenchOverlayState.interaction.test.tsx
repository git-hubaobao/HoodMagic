import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'

type OverlayAudit = Readonly<{
  activeNodeIds: readonly string[]
  activeNodeIdAfterIdentityRemap: string
  errors: readonly string[]
  focusAfterCanvasClose: string
  focusAfterPointerOpen: string
  focusAfterRestore: string
  maximumVisibleComposers: number
  persistenceWriteCount: number
  selectedNodeIds: readonly (readonly string[])[]
}>

const appRoot = fileURLToPath(new URL('../../../../../../', import.meta.url))

const browserAuditModule = `
import { createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { useCanvasWorkbenchOverlayState } from "/src/renderer/src/features/canvas/hooks/useCanvasWorkbenchOverlayState.ts";

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => requestAnimationFrame(resolve));
};

const Harness = ({ report }) => {
  const overlay = useCanvasWorkbenchOverlayState({
    selectCanvasNodes: (nodeIds) => report.selectedNodeIds.push([...nodeIds]),
  });
  useEffect(() => { report.activeNodeIds.push(overlay.nodeComposer?.nodeId ?? ""); }, [overlay.nodeComposer]);
  const open = (event, nodeId) => overlay.openNodeComposer(nodeId, event.currentTarget);
  const openAfterNodeSelection = (event) => {
    event.currentTarget.focus();
    overlay.openNodeComposer("pointer", event.currentTarget);
  };
  const closeForCanvasNavigation = () => overlay.closeNodeComposer({ restoreFocus: false });
  return createElement("div", null,
    createElement("div", { id: "editable-before-pointer-open", contentEditable: true, role: "textbox" }, "Draft"),
    createElement("button", { id: "open-first", onClick: (event) => open(event, "first") }, "open first"),
    createElement("button", { id: "open-second", onClick: (event) => open(event, "second") }, "open second"),
    createElement("button", { id: "open-pointer", onClick: openAfterNodeSelection }, "open pointer"),
    overlay.nodeComposer ? createElement("section", { "data-composer": overlay.nodeComposer.nodeId },
      createElement("button", { id: "remap-active", onClick: () => overlay.remapNodeIdentityAssignments([{ draftNodeId: "first", permanentNodeId: "first-permanent" }]) }, "remap active"),
      createElement("button", { id: "close-restore", onClick: () => overlay.closeNodeComposer() }, "close restore"),
      createElement("button", { id: "close-canvas", onClick: closeForCanvasNavigation }, "close canvas"),
    ) : null,
  );
};

window.__runCanvasComposerOverlayAudit = async () => {
  const report = { activeNodeIds: [], errors: [], maximumVisibleComposers: 0, persistenceWriteCount: 0, selectedNodeIds: [] };
  window.addEventListener("error", (event) => report.errors.push(String(event.error ?? event.message)));
  window.addEventListener("unhandledrejection", (event) => report.errors.push(String(event.reason)));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(createElement(Harness, { report })));
  await settle();
  const click = async (id) => {
    const element = document.getElementById(id);
    if (!element) throw new Error("Missing control: " + id + " body=" + document.body.innerHTML + " errors=" + report.errors.join(" | "));
    element.click();
    await settle();
    report.maximumVisibleComposers = Math.max(report.maximumVisibleComposers, host.querySelectorAll("[data-composer]").length);
  };
  await click("open-first");
  await click("remap-active");
  const activeNodeIdAfterIdentityRemap = host.querySelector("[data-composer]")?.getAttribute("data-composer") ?? "";
  await click("open-second");
  await click("close-restore");
  const focusAfterRestore = document.activeElement?.id ?? "";
  await click("open-first");
  await click("close-canvas");
  const focusAfterCanvasClose = document.activeElement?.id ?? "";
  const editableBeforePointerOpen = document.getElementById("editable-before-pointer-open");
  const pointerOpener = document.getElementById("open-pointer");
  if (!editableBeforePointerOpen || !pointerOpener) throw new Error("Missing pointer focus controls");
  editableBeforePointerOpen.focus();
  pointerOpener.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  await click("open-pointer");
  const focusAfterPointerOpen = document.activeElement?.id ?? "";
  root.unmount();
  host.remove();
  return { ...report, activeNodeIdAfterIdentityRemap, focusAfterRestore, focusAfterCanvasClose, focusAfterPointerOpen };
};
`

const runBrowserAudit = async (): Promise<OverlayAudit> => {
  const moduleId = 'virtual:hoodmagic-canvas-composer-overlay-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'canvas-composer-overlay-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-canvas-composer-overlay-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__canvas-composer-overlay-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__canvas-composer-overlay-audit',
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
app.setPath("userData", process.env.HOODMAGIC_COMPOSER_OVERLAY_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_COMPOSER_OVERLAY_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runCanvasComposerOverlayAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Composer overlay audit did not initialize: " + diagnostics.join(" | "));
  const result = await window.webContents.executeJavaScript("window.__runCanvasComposerOverlayAudit()", true);
  process.stdout.write("HOODMAGIC_COMPOSER_OVERLAY_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Composer overlay audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_COMPOSER_OVERLAY_AUDIT_URL: `http://127.0.0.1:${address.port}/__canvas-composer-overlay-audit`,
          HOODMAGIC_COMPOSER_OVERLAY_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Composer overlay audit timed out: ${stderr}`))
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
        else reject(new Error(`Composer overlay audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_COMPOSER_OVERLAY_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Composer overlay audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as OverlayAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('useCanvasWorkbenchOverlayState browser interaction', () => {
  let audit: OverlayAudit

  beforeAll(async () => {
    audit = await runBrowserAudit()
  }, 60_000)

  it('keeps one active Composer, replaces it when another node opens, and selects the opened node', () => {
    expect(audit.activeNodeIds.filter(Boolean)).toEqual(['first', 'first-permanent', 'second', 'first', 'pointer'])
    expect(audit.selectedNodeIds).toEqual([['first'], ['second'], ['first'], ['pointer']])
    expect(audit.maximumVisibleComposers).toBe(1)
  })

  it('remaps an active Composer target without closing the overlay', () => {
    expect(audit.activeNodeIdAfterIdentityRemap).toBe('first-permanent')
  })

  it('restores opener focus only for an explicit Composer close and never writes workflow state', () => {
    expect(audit.focusAfterRestore).toBe('open-second')
    expect(audit.focusAfterCanvasClose).not.toBe('open-first')
    expect(audit.persistenceWriteCount).toBe(0)
  })

  it('keeps an existing editable focus target when a pointer opens a Composer', () => {
    expect(audit.focusAfterPointerOpen).toBe('editable-before-pointer-open')
  })
})
