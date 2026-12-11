import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'

type PromptDraftAudit = Readonly<{
  cancelCalls: number
  compositionValue: string
  longPromptLength: number
  maskedEditSubmissions: number
  nativeUndoWasPrevented: boolean
  selectionEnd: number
  selectionStart: number
  stalePropValue: string
}>

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

const browserAuditModule = `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ImageMaskEditor } from "/src/renderer/src/components/generation/ImageMaskEditor.tsx";

const copy = {
  toolbarLabel: "Image editor tools",
  brush: "Brush",
  eraser: "Eraser",
  brushSize: "Brush size",
  undo: "Undo",
  redo: "Redo",
  clear: "Clear",
  canvasLabel: "Image editing canvas",
  promptLabel: "Prompt",
  promptPlaceholder: "Describe the change",
  cancel: "Cancel",
  submit: "Submit",
  submitting: "Submitting",
  maskRequired: "Mask required",
  promptRequired: "Prompt required",
  imageLoadFailed: "Image load failed",
  maskTooLarge: "Mask too large",
  submitFailed: "Submit failed",
};

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const source = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL7WAAAAABJRU5ErkJggg==";

window.__runImageMaskPromptDraftAudit = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let cancelCalls = 0;
  let maskedEditSubmissions = 0;
  let currentInitialPrompt = "Initial prompt";
  const render = () => flushSync(() => root.render(createElement(ImageMaskEditor, {
    alt: "Source image",
    copy,
    initialParameters: {
      providerProfileId: "profile-1",
      modelConfigId: "model-1",
      size: "1024x1024",
      quality: "auto",
      outputFormat: "png",
    },
    initialPrompt: currentInitialPrompt,
    onCancel: () => { cancelCalls += 1; },
    onSubmit: async () => { maskedEditSubmissions += 1; },
    src: source,
  })));
  const setNativeValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  if (!setNativeValue) throw new Error("Textarea value setter unavailable");
  const setValue = async (textarea, value) => {
    setNativeValue.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true, cancelable: true }));
    await settle();
  };

  try {
    render();
    await settle();
    const textarea = document.querySelector("textarea");
    if (!(textarea instanceof HTMLTextAreaElement)) throw new Error("Image editor prompt textarea missing");

    textarea.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "zhong" }));
    await setValue(textarea, "编辑中的中文");
    textarea.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "中文" }));
    await settle();
    const compositionValue = textarea.value;

    const longPrompt = "中文 English 123, punctuation!\\nEmoji 😀 ".repeat(96);
    await setValue(textarea, longPrompt);
    if (textarea.value !== longPrompt) throw new Error("Long prompt was truncated or replaced");

    textarea.focus();
    const selectionStart = Math.floor(longPrompt.length / 3);
    const selectionEnd = selectionStart + 4;
    textarea.setSelectionRange(selectionStart, selectionEnd);
    const undo = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ctrlKey: true, key: "z" });
    textarea.dispatchEvent(undo);
    const nativeUndoWasPrevented = undo.defaultPrevented;

    currentInitialPrompt = "Stale workflow acknowledgement";
    render();
    await settle();
    const stalePropValue = textarea.value;

    const close = document.querySelector("button.image-mask-editor__close");
    if (!(close instanceof HTMLButtonElement)) throw new Error("Image editor cancel control missing");
    close.click();
    await settle();

    return {
      cancelCalls,
      compositionValue,
      longPromptLength: longPrompt.length,
      maskedEditSubmissions,
      nativeUndoWasPrevented,
      selectionEnd: textarea.selectionEnd,
      selectionStart: textarea.selectionStart,
      stalePropValue,
    };
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
};
`

const runBrowserAudit = async (): Promise<PromptDraftAudit> => {
  const moduleId = 'virtual:hoodmagic-image-mask-prompt-draft-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'image-mask-prompt-draft-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-image-mask-prompt-draft-audit',
        enforce: 'pre',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__image-mask-prompt-draft-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__image-mask-prompt-draft-audit',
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
app.setPath("userData", process.env.HOODMAGIC_IMAGE_MASK_PROMPT_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  window.webContents.on("did-fail-load", (_event, code, description, url) => diagnostics.push(code + " " + description + " " + url));
  await window.loadURL(process.env.HOODMAGIC_IMAGE_MASK_PROMPT_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runImageMaskPromptDraftAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") {
    const body = await window.webContents.executeJavaScript("document.body.innerHTML", true);
    const overlay = await window.webContents.executeJavaScript("document.querySelector('vite-error-overlay')?.shadowRoot?.textContent ?? ''", true);
    throw new Error("Image-mask prompt audit did not initialize. body=" + body + " overlay=" + overlay + " diagnostics=" + diagnostics.join(" | "));
  }
  const result = await window.webContents.executeJavaScript("window.__runImageMaskPromptDraftAudit()", true);
  process.stdout.write("HOODMAGIC_IMAGE_MASK_PROMPT_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Image-mask prompt audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_IMAGE_MASK_PROMPT_AUDIT_URL: `http://127.0.0.1:${address.port}/__image-mask-prompt-draft-audit`,
          HOODMAGIC_IMAGE_MASK_PROMPT_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Image-mask prompt audit timed out: ${stderr}`))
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
        else reject(new Error(`Image-mask prompt audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_IMAGE_MASK_PROMPT_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Image-mask prompt audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as PromptDraftAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('ImageMaskEditor prompt-draft browser interaction', () => {
  let audit: PromptDraftAudit

  beforeAll(async () => {
    audit = await runBrowserAudit()
  }, 60_000)

  it('keeps IME composition and a long mixed-language prompt in the editor-owned draft', () => {
    expect(audit.compositionValue).toBe('编辑中的中文')
    expect(audit.longPromptLength).toBeGreaterThanOrEqual(2_000)
    expect(audit.stalePropValue).toHaveLength(audit.longPromptLength)
    expect(audit.stalePropValue).toContain('Emoji 😀')
    expect(audit.stalePropValue).toContain('\n')
  })

  it('preserves browser text editing semantics and makes no durable call while typing or cancelling', () => {
    expect(audit.nativeUndoWasPrevented).toBe(false)
    expect(audit.selectionStart).toBeGreaterThan(0)
    expect(audit.selectionEnd).toBeGreaterThan(audit.selectionStart)
    expect(audit.maskedEditSubmissions).toBe(0)
    expect(audit.cancelCalls).toBe(1)
  })
})
