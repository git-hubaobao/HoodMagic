import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'

type VideoPromptMentionEditorAudit = Readonly<{
  brokenChipLabel: string
  chipHasSecondaryStatus: boolean
  compositionKeepsMenuClosed: boolean
  externalTriggerCount: number
  failedSelectionKeepsMenuAndPrompt: boolean
  externalReplacementClosesOldMenu: boolean
  shortenedPromptKeepsMentionAndCaretValid: boolean
  shortenedPromptState: unknown
  keyboardInsertedMaterialMarker: boolean
  libraryActionCount: number
  libraryPromptUsesAtomicPlaceholder: boolean
  menuInDocumentBody: boolean
  menuSizeAtHalfZoom: Readonly<{ height: number; width: number }>
  menuSizeAtOneZoom: Readonly<{ height: number; width: number }>
  menuSizeAtTwoZoom: Readonly<{ height: number; width: number }>
  menuStaysInsideViewport: boolean
  menuViewportBounds: Readonly<{
    bottom: number
    height: number
    left: number
    right: number
    top: number
    width: number
  }>
  menuViaAt: boolean
  keyboardWithoutTrigger: boolean
  menuViaButton: boolean
  removedChipMarker: boolean
  sectionOrder: readonly string[]
  surfaceTriggerCount: number
}>

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

const browserAuditModule = `
import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { encodeWorkflowMaterialMention } from "@hoodmagic/video-core";
import { VideoPromptMentionEditorSurface } from "/src/renderer/src/components/workflow/VideoPromptMentionEditorSurface.tsx";
import { VideoPromptMentionMenu } from "/src/renderer/src/components/workflow/VideoPromptMentionMenu.tsx";
import { VideoPromptMentionTrigger } from "/src/renderer/src/components/workflow/VideoPromptMentionTrigger.tsx";
import { useVideoPromptMentionEditorController } from "/src/renderer/src/components/workflow/useVideoPromptMentionEditorController.ts";
import { getPromptMentionSerializedSelection, serializePromptMentionEditor } from "/src/renderer/src/components/workflow/promptMentionEditorDom.ts";
import "/src/renderer/src/canvas.css";

const candidates = [
  {
    bindingId: "edge:image-connected",
    sourceNodeId: "image-connected",
    mediaKind: "image",
    targetHandle: "referenceImages",
    name: "Character portrait",
    connected: true,
    bindingMode: "follow_active",
    selectionOrigin: "provider_generation",
    available: true,
    ordinal: 1,
  },
  {
    bindingId: "edge:video-canvas",
    sourceNodeId: "video-canvas",
    mediaKind: "video",
    targetHandle: "referenceVideos",
    name: "Camera move",
    connected: false,
    bindingMode: "pinned",
    selectionOrigin: "uploaded_asset",
    available: true,
    ordinal: 1,
  },
  {
    bindingId: "edge:audio-broken",
    sourceNodeId: "audio-broken",
    mediaKind: "audio",
    targetHandle: "referenceAudios",
    name: "Unavailable ambience",
    connected: true,
    available: false,
    disabledReason: "material_mention_selection_missing",
    ordinal: 1,
  },
];

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => requestAnimationFrame(resolve));
};

const setCaretAtEnd = (element) => {
  const range = document.createRange();
  range.selectNodeContents(element);
  range.collapse(false);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
};

const setContent = (element, value) => {
  element.textContent = value;
  setCaretAtEnd(element);
  element.dispatchEvent(new InputEvent("input", { bubbles: true, data: value.slice(-1), inputType: "insertText" }));
};

const key = (element, value) => element.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: value }));

const menu = () => document.querySelector('[data-video-prompt-material-menu="true"]');

const MentionEditor = ({ report, value, setValue, hideTrigger }) => {
  const controller = useVideoPromptMentionEditorController({
    ariaLabel: "Video prompt",
    candidates,
    language: "en",
    onChange: setValue,
    onMentionSelect: (candidate, next) => {
      if (report.rejectNextSelection) {
        report.rejectNextSelection = false;
        return { ok: false };
      }
      return { ok: true, persisted: false, serializedPrompt: next.replace("{{hoodmagic:material-mention-placeholder}}", encodeWorkflowMaterialMention(candidate.bindingId)) };
    },
    onOpenLibrary: (next) => { report.libraryActionCount += 1; report.libraryPrompts.push(next); },
    placeholder: "Describe the video",
    value,
  });
  return createElement("div", { className: "canvas-node-composer nodrag nopan nowheel", "data-node-type": "video_generation" },
    createElement(VideoPromptMentionEditorSurface, controller.surfaceProps),
    createElement("div", { className: "canvas-node-composer__bottom-bar" },
      createElement("div", { className: "canvas-node-composer__controls" },
        createElement("div", { className: "workflow-node-parameter-row workflow-node-parameter-row--video" },
          createElement("button", { type: "button" }, "Video settings"),
          hideTrigger ? null : createElement(VideoPromptMentionTrigger, controller.triggerProps),
        ),
      ),
      createElement("footer", { className: "canvas-node-composer__footer" }, createElement("button", { "data-action": "run", type: "button" }, "Run")),
    ),
    controller.open ? createElement(VideoPromptMentionMenu, controller.menuProps) : null,
  );
};

const Harness = ({ report, hideTrigger = false }) => {
  const [value, setValue] = useState("");
  report.setValue = setValue;
  return createElement("div", { id: "canvas-zoom-shell", style: { transformOrigin: "0 0" } },
    createElement("div", { className: "canvas-workbench" }, createElement(MentionEditor, { report, setValue, value, hideTrigger })),
  );
};

window.__runVideoPromptMentionEditorAudit = async () => {
  const report = { libraryActionCount: 0, libraryPrompts: [], rejectNextSelection: false };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(createElement(Harness, { report })));
  await settle();

  let editor = document.querySelector('[aria-label="Video prompt"]');
  if (!(editor instanceof HTMLElement)) throw new Error("Video prompt contentEditable missing");
  const surfaceTriggerCount = editor.querySelectorAll('[data-video-prompt-material-trigger="true"]').length;
  const externalTriggerCount = document.querySelectorAll('[data-video-prompt-material-trigger="true"]').length;
  editor.focus();

  setContent(editor, "@");
  await settle();
  editor = document.querySelector('[aria-label="Video prompt"]');
  if (!(editor instanceof HTMLElement)) throw new Error("Video prompt contentEditable disappeared after input");
  const openedViaAt = menu();
  if (!(openedViaAt instanceof HTMLElement)) throw new Error("Typing @ did not open the material menu");
  const menuInDocumentBody = openedViaAt.parentElement === document.body;
  const sectionOrder = [...openedViaAt.querySelectorAll('[data-video-prompt-material-group]')].map((item) => item.getAttribute('data-video-prompt-material-group') ?? "");
  const menuSizeAtOneZoom = { width: openedViaAt.getBoundingClientRect().width, height: openedViaAt.getBoundingClientRect().height };
  document.getElementById("canvas-zoom-shell").style.transform = "scale(0.5)";
  await settle();
  const menuSizeAtHalfZoom = { width: openedViaAt.getBoundingClientRect().width, height: openedViaAt.getBoundingClientRect().height };
  document.getElementById("canvas-zoom-shell").style.transform = "scale(2)";
  await settle();
  const menuSizeAtTwoZoom = { width: openedViaAt.getBoundingClientRect().width, height: openedViaAt.getBoundingClientRect().height };
  const menuRect = openedViaAt.getBoundingClientRect();
  const menuStaysInsideViewport = menuRect.left >= 8 && menuRect.right <= window.innerWidth - 8 && menuRect.top >= 8 && menuRect.bottom <= window.innerHeight - 8;
  document.getElementById("canvas-zoom-shell").style.transform = "scale(1)";

  key(editor, "Escape");
  await settle();
  const button = document.querySelector('[aria-label="Reference material"]');
  if (!(button instanceof HTMLButtonElement)) throw new Error("@ material button missing");
  button.click();
  await settle();
  editor = document.querySelector('[aria-label="Video prompt"]');
  if (!(editor instanceof HTMLElement)) throw new Error("Video prompt contentEditable disappeared after button trigger");
  const menuViaButton = menu() instanceof HTMLElement;

  const menuAfterButton = menu();
  if (!(menuAfterButton instanceof HTMLElement)) throw new Error("Button did not open material menu");
  const library = menuAfterButton.querySelector('[data-video-prompt-material-library="true"]');
  if (!(library instanceof HTMLButtonElement)) throw new Error("Library menu action missing");
  library.click();
  await settle();

  button.click();
  await settle();
  editor.focus();
  key(editor, "ArrowDown");
  await settle();
  key(editor, "Enter");
  await settle();
  editor = document.querySelector('[aria-label="Video prompt"]');
  if (!(editor instanceof HTMLElement)) throw new Error("Video prompt contentEditable disappeared after keyboard selection");
  const keyboardInsertedMaterialMarker = editor.querySelector('[data-binding-id="edge:video-canvas"]') instanceof HTMLElement;

  const chip = editor.querySelector('[data-binding-id="edge:video-canvas"]');
  if (!(chip instanceof HTMLElement)) throw new Error("Keyboard selection did not render expected material chip: " + editor.innerHTML);
  const chipHasSecondaryStatus = chip.querySelector("small") instanceof HTMLElement;
  const range = document.createRange();
  range.setStartBefore(chip);
  range.collapse(true);
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  key(editor, "Delete");
  await settle();
  editor = document.querySelector('[aria-label="Video prompt"]');
  if (!(editor instanceof HTMLElement)) throw new Error("Video prompt contentEditable disappeared after chip deletion");
  const removedChipMarker = !(editor.querySelector('[data-binding-id="edge:video-canvas"]') instanceof HTMLElement);

  button.click();
  await settle();
  const promptBeforeFailedSelection = editor.textContent;
  report.rejectNextSelection = true;
  const failedOption = menu()?.querySelector('[data-binding-id="edge:image-connected"]');
  if (!(failedOption instanceof HTMLButtonElement)) throw new Error("Candidate missing for failed selection");
  failedOption.click();
  await settle();
  editor = document.querySelector('[aria-label="Video prompt"]');
  if (!(editor instanceof HTMLElement)) throw new Error("Video prompt contentEditable disappeared after failed selection");
  const failedSelectionKeepsMenuAndPrompt = menu() instanceof HTMLElement && editor.textContent === promptBeforeFailedSelection;

  key(editor, "Escape");
  await settle();

  editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
  setContent(editor, "@图");
  await settle();
  const compositionKeepsMenuClosed = !(menu() instanceof HTMLElement);
  editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "图" }));
  await settle();
  editor = document.querySelector('[aria-label="Video prompt"]');
  if (!(editor instanceof HTMLElement)) throw new Error("Video prompt contentEditable disappeared after composition");
  setContent(editor, "@");
  await settle();
  const brokenOption = menu()?.querySelector('[data-binding-id="edge:audio-broken"]');
  if (!(brokenOption instanceof HTMLButtonElement)) throw new Error("Unavailable material option missing");
  const brokenChipLabel = brokenOption.getAttribute("aria-label") ?? "";

  key(editor, "Escape"); await settle();
  setContent(editor, "A much longer prompt @"); await settle();
  flushSync(() => report.setValue("短")); await settle();
  editor = document.querySelector('[aria-label="Video prompt"]');
  const externalReplacementClosesOldMenu = !menu() && editor.textContent === "短";
  editor.focus(); setCaretAtEnd(editor); editor.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  button.click(); await settle();
  const shortenedOption = menu()?.querySelector('[data-binding-id="edge:image-connected"]');
  if (!(shortenedOption instanceof HTMLButtonElement)) throw new Error("Material selection missing after external shortened prompt");
  shortenedOption.click(); await settle();
  editor = document.querySelector('[aria-label="Video prompt"]');
  const shortenedValue = serializePromptMentionEditor(editor);
  const shortenedSelection = getPromptMentionSerializedSelection(editor);
  const shortenedPromptKeepsMentionAndCaretValid =
    shortenedValue.startsWith("短{{hoodmagic:") &&
    editor.querySelector('[data-binding-id="edge:image-connected"]') instanceof HTMLElement &&
    shortenedSelection?.start === shortenedSelection?.end &&
    shortenedSelection?.end === shortenedValue.length;

  key(editor, "Escape");await settle();
  flushSync(() => root.render(createElement(Harness, { report, hideTrigger: true })));
  await settle();editor=document.querySelector('[aria-label="Video prompt"]');
  editor.focus();setContent(editor, "");await settle();editor=document.querySelector('[aria-label="Video prompt"]');editor.focus();setContent(editor,"@");await settle();
  const withoutTriggerMenu=menu();
  const keyboardWithoutTrigger=!document.querySelector('[data-video-prompt-material-trigger="true"]') && withoutTriggerMenu instanceof HTMLElement && withoutTriggerMenu.getBoundingClientRect().top>=0;
  key(editor,"Escape");await settle();
  root.unmount();
  host.remove();
  menu()?.remove();
  return {
    brokenChipLabel,
    chipHasSecondaryStatus,
    compositionKeepsMenuClosed,
    externalTriggerCount,
    failedSelectionKeepsMenuAndPrompt,
    externalReplacementClosesOldMenu,
    shortenedPromptKeepsMentionAndCaretValid,
    shortenedPromptState: { value: shortenedValue, selection: shortenedSelection, text: editor.textContent },
    keyboardInsertedMaterialMarker,
    libraryActionCount: report.libraryActionCount,
    libraryPromptUsesAtomicPlaceholder: report.libraryPrompts.length === 1 && report.libraryPrompts[0].split("{{hoodmagic:material-mention-placeholder}}").length === 2,
    menuInDocumentBody,
    menuSizeAtHalfZoom,
    menuSizeAtOneZoom,
    menuSizeAtTwoZoom,
    menuStaysInsideViewport,
    menuViewportBounds: { bottom: menuRect.bottom, height: window.innerHeight, left: menuRect.left, right: menuRect.right, top: menuRect.top, width: window.innerWidth },
    menuViaAt: openedViaAt instanceof HTMLElement,
    keyboardWithoutTrigger,
    menuViaButton,
    removedChipMarker,
    sectionOrder,
    surfaceTriggerCount,
  };
};
`

const runBrowserAudit = async (): Promise<VideoPromptMentionEditorAudit> => {
  const moduleId = 'virtual:hoodmagic-video-prompt-mention-editor-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'video-prompt-mention-editor-audit-'))
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-video-prompt-mention-editor-audit',
        enforce: 'pre',
        resolveId: (id) => (id === moduleId ? resolvedModuleId : undefined),
        load: (id) => (id === resolvedModuleId ? browserAuditModule : undefined),
        configureServer: (devServer) => {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__video-prompt-mention-editor-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__video-prompt-mention-editor-audit',
              `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
            )
            response.statusCode = 200
            response.setHeader('Content-Type', 'text/html; charset=utf-8')
            response.end(html)
          })
        },
      },
    ],
    root: appRoot,
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  const mainSource = `
const { app, BrowserWindow } = require("electron");
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_VIDEO_PROMPT_MENTION_USER_DATA);
app.whenReady().then(async () => {
  // The fixture waits for real animation frames; a hidden audit window must not
  // inherit background animation throttling from a minimized desktop session.
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_VIDEO_PROMPT_MENTION_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runVideoPromptMentionEditorAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Video prompt mention audit did not initialize: " + diagnostics.join(" | "));
  const result = await window.webContents.executeJavaScript("window.__runVideoPromptMentionEditorAudit()", true);
  process.stdout.write("HOODMAGIC_VIDEO_PROMPT_MENTION_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Video prompt mention audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_VIDEO_PROMPT_MENTION_URL: `http://127.0.0.1:${address.port}/__video-prompt-mention-editor-audit`,
          HOODMAGIC_VIDEO_PROMPT_MENTION_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Video prompt mention audit timed out: ${stderr}`))
      }, 30_000)
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk)
      })
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.once('error', (error) => { clearTimeout(timeout); reject(error) })
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) resolve(stdout)
        else reject(new Error(`Video prompt mention audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_VIDEO_PROMPT_MENTION_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Video prompt mention audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as VideoPromptMentionEditorAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { force: true, maxRetries: 10, recursive: true, retryDelay: 100 })
  }
}

describe('VideoPromptMentionEditor browser interaction', () => {
  let audit: VideoPromptMentionEditorAudit

  beforeAll(async () => {
    audit = await runBrowserAudit()
  }, 60_000)

  it('keeps one external trigger and one Portal menu stable across canvas zoom levels', () => {
    expect(audit.surfaceTriggerCount).toBe(0)
    expect(audit.externalTriggerCount).toBe(1)
    expect(audit.menuViaAt).toBe(true)
    expect(audit.keyboardWithoutTrigger).toBe(true)
    expect(audit.menuViaButton).toBe(true)
    expect(audit.menuInDocumentBody).toBe(true)
    expect(audit.menuSizeAtHalfZoom).toEqual(audit.menuSizeAtOneZoom)
    expect(audit.menuSizeAtTwoZoom).toEqual(audit.menuSizeAtOneZoom)
    expect(audit.menuStaysInsideViewport, JSON.stringify(audit.menuViewportBounds)).toBe(true)
  })

  it('groups connected, canvas, and library choices while exposing unavailable material state', () => {
    expect(audit.sectionOrder).toEqual(['connected', 'canvas', 'library'])
    expect(audit.libraryActionCount).toBe(1)
    expect(audit.libraryPromptUsesAtomicPlaceholder).toBe(true)
    expect(audit.brokenChipLabel).toContain('Unavailable ambience')
    expect(audit.brokenChipLabel).toContain('available selected version')
  })

  it('keeps IME composition out of the query loop and supports keyboard selection and whole-chip deletion', () => {
    expect(audit.compositionKeepsMenuClosed).toBe(true)
    expect(audit.keyboardInsertedMaterialMarker).toBe(true)
    expect(audit.removedChipMarker).toBe(true)
    expect(audit.chipHasSecondaryStatus).toBe(false)
    expect(audit.failedSelectionKeepsMenuAndPrompt).toBe(true)
  })

  it('discards an old query and restores a valid caret after an external shortened prompt', () => {
    expect(audit.externalReplacementClosesOldMenu).toBe(true)
    expect(audit.shortenedPromptKeepsMentionAndCaretValid, JSON.stringify(audit.shortenedPromptState)).toBe(true)
  })
})
