import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'

type TextNodeInteractionAudit = Readonly<{
  documentEditorBehavior: Readonly<{ blurPreservedDraft: boolean; toolbarPreservedDraft: boolean; imeEscapePreservedDraft: boolean; cancelDiscardedDraft: boolean; failedSaveRetainsDraft: boolean; immutableSelectionIntent: boolean; dialogWidthAtHalfZoom: number; dialogHeightAtHalfZoom: number }>
  detailsButtonCount: number
  composerCloseRestoreFocusValues: readonly (boolean | null)[]
  documentDoubleClickComposerCloseRestoreFocusValues: readonly (boolean | null)[]
  documentUpdates: readonly string[]
  keyboardActivatorOpenedDocumentEditor: boolean
  modifierClickOpenedComposer: boolean
  nodeClickOpenedComposer: boolean
  staticRuntimeControlCount: number
  composerUpdates: readonly unknown[]
  importedInputs: readonly Readonly<{ kind: string; name: string; bytes: readonly number[] }>[]
  keyboardF2OpenedDocumentEditor: boolean
  passiveComposerFocusedPrompt: boolean
  candidateControlsAbsent: boolean
  composerPromptPointerStayedOpen: boolean
  composerParameterControlWorked: boolean
  composerModelSelectionWorked: boolean
  composerExternalPointerClosed: boolean
  nodeToolsUploadOpened: boolean
  nodeToolsUploadUsesPortal: boolean
  nodeToolsPortalOptionKeepsComposerOpen: boolean
  nodeToolsPointerStayedOpen: boolean
}>

const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

const browserAuditModule = `
import "/src/renderer/src/canvas.css";
import { createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createPrimaryWorkflow } from "@hoodmagic/video-core";
import {
  WorkflowNodeActionsProvider,
} from "/src/renderer/src/components/workflow/WorkflowNodes.tsx";
import { CanvasWorkflowNodeActionsProvider } from "/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx";
import { TextGenerationWorkflowNode } from "/src/renderer/src/components/workflow/TextGenerationWorkflowNode.tsx";
import { CanvasNodeComposerLayer } from "/src/renderer/src/features/canvas/components/CanvasNodeComposerLayer.tsx";
import { CanvasNodeTopToolsLayer } from "/src/renderer/src/features/canvas/components/CanvasNodeTopToolsLayer.tsx";

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};
window.__runTextNodeActionAudit = async () => {
  const workflow = createPrimaryWorkflow("text-node-action-audit", "2026-07-28T00:00:00.000Z");
  const data = {
    label: "Text",
    prompt: "Write a scene",
    providerId: "provider-1",
    modelConfigId: "model-1",
    model: "model-1",
    temperature: 0.5,
    maxTokens: 256,
    documentText: "Initial document",
  };
  const documentUpdates = [];
  const documentSelectionIntents = [];
  let rejectDocumentSave = false;
  const documentDoubleClickComposerCloseRestoreFocusValues = [];
  const openedComposerNodeIds = [];
  const host = document.createElement("div");
  host.className = "canvas-workbench";
  document.body.append(host);
  const root = createRoot(host, { onUncaughtError: error => { window.__auditError = String(error.stack || error); } });
  const baseActions = {
    language: "en",
    workflow,
    runsByNodeId: new Map(),
    runningNodeIds: new Set(),
    modifiedNodeIds: new Set(),
    mutationsDisabled: false,
    textModelOptions: [{ id: "model-1", label: "model-1", providerId: "provider-1", model: "model-1" }],
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onRunNode: () => undefined,
    getRunDisabledReason: () => undefined,
    onOpenNodeComposer: (nodeId) => openedComposerNodeIds.push(nodeId),
    onOpenNodeDetails: () => undefined,
    onCloseNodeComposer: (options) => documentDoubleClickComposerCloseRestoreFocusValues.push(options?.restoreFocus ?? null),
    onUpdateText: (_nodeId, patch, selection) => { if (rejectDocumentSave) return Promise.reject(new Error("Synthetic save failure")); if (typeof patch.documentText === "string") documentUpdates.push(patch.documentText); documentSelectionIntents.push(selection); },
  };
  const render = (runs, selection) => flushSync(() => root.render(createElement(
    WorkflowNodeActionsProvider,
    {
      value: {
        ...baseActions,
        textGenerationViews: new Map([["text-1", {
          activeText: "Artifact-backed text",
          runtimeV2Enabled: true,
          selection,
          artifacts: [],
          runs,
        }]]),
      },
      children: createElement(TextGenerationWorkflowNode, {
        id: "text-1",
        data,
        selected: false,
      }),
    },
  )));

  render([]);
  const detailsButtonCount = host.querySelectorAll("button.workflow-node-details-button").length;
  const staticRuntimeControlCount = host.querySelectorAll(
    'button[aria-label="Copy"], button[aria-label="Retry"], button[aria-label="Cancel"], button[aria-label="Run"]',
  ).length;
  const node = host.querySelector("article");
  if (!node) throw new Error("Missing text node");
  node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true }));
  await settle();
  const modifierClickOpenedComposer = openedComposerNodeIds.includes("text-1");
  if (modifierClickOpenedComposer) throw new Error("Modified text node click opened the Composer");
  node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  await settle();
  const nodeClickOpenedComposer = openedComposerNodeIds.includes("text-1");
  if (!nodeClickOpenedComposer) throw new Error("Text node click did not open the Composer");
  const keyboardActivator = host.querySelector("button.workflow-node-keyboard-activation");
  if (!keyboardActivator) throw new Error("Missing Text node keyboard activator");
  keyboardActivator.click();
  await settle();
  const keyboardActivatorEditor = host.querySelector('textarea[data-text-document-node-id="text-1"]');
  const keyboardActivatorOpenedDocumentEditor = Boolean(keyboardActivatorEditor);
  if (!keyboardActivatorEditor) throw new Error("Keyboard activator did not open the document editor");
  keyboardActivatorEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await settle();
  node.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
  await settle();
  const editor = host.querySelector("textarea");
  if (!editor) throw new Error("Double-click did not open the document editor");
  const setValue = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
  setValue.call(editor, "Revised document");
  editor.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  editor.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  await settle();
  const documentEditorBehavior = {
    blurPreservedDraft: documentUpdates.length === 0 && editor.isConnected,
    toolbarPreservedDraft: false,
    imeEscapePreservedDraft: false,
    cancelDiscardedDraft: false,
    failedSaveRetainsDraft: false,
    immutableSelectionIntent: false,
    dialogWidthAtHalfZoom: 0,
    dialogHeightAtHalfZoom: 0,
  };
  const heading = host.querySelector('button[aria-label="Heading 1"]');
  if (!heading) throw new Error("Missing document format control");
  editor.setSelectionRange(0, editor.value.length);
  heading.click();
  await settle();
  documentEditorBehavior.toolbarPreservedDraft = editor.isConnected && documentUpdates.length === 0 && editor.value === "# Revised document";
  setValue.call(editor, "Revised document");
  editor.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  host.style.transform = "scale(0.5)";
  const bounds = host.querySelector("dialog").getBoundingClientRect();
  documentEditorBehavior.dialogWidthAtHalfZoom = bounds.width;
  documentEditorBehavior.dialogHeightAtHalfZoom = bounds.height;
  host.style.transform = "";
  editor.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true, cancelable: true }));
  await settle();
  documentEditorBehavior.imeEscapePreservedDraft = editor.isConnected;
  editor.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  const save = [...host.querySelectorAll("dialog button")].find(button => button.textContent === "Save and close");
  if (!save) throw new Error("Missing explicit document save");
  rejectDocumentSave = true;
  save.click();
  await settle();
  documentEditorBehavior.failedSaveRetainsDraft = editor.isConnected && editor.value === "Revised document" && Boolean(host.querySelector('dialog [role=alert]')) && documentUpdates.length === 0;
  rejectDocumentSave = false;
  save.click();
  await settle();
  let keyboardF2OpenedDocumentEditor = false;
  let passiveComposerFocusedPrompt = false;
  let candidateControlsAbsent = false;
  let composerPromptPointerStayedOpen = false;
  let composerParameterControlWorked = false;
  let composerModelSelectionWorked = false;
  let composerExternalPointerClosed = false;
  let nodeToolsUploadOpened = false;
  let nodeToolsPointerStayedOpen = false;
  node.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }));
  await settle();
  keyboardF2OpenedDocumentEditor = Boolean(host.querySelector('textarea[data-text-document-node-id="text-1"]'));
  if (!keyboardF2OpenedDocumentEditor) throw new Error("F2 did not open the document editor");
  const cancelledEditor = host.querySelector('textarea[data-text-document-node-id="text-1"]');
  setValue.call(cancelledEditor, "Unsaved cancellation");
  cancelledEditor.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  cancelledEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await settle();
  documentEditorBehavior.cancelDiscardedDraft = !cancelledEditor.isConnected && documentUpdates.length === 1;

  const originalSelection={revision: 3, runId: "generated-run", artifactId: "generated-artifact", availability:"available"};
  render([],originalSelection);
  node.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }));
  await settle();
  const versionEditor=host.querySelector('textarea[data-text-document-node-id="text-1"]');
  const openedVisibleVersion=versionEditor.value === "Artifact-backed text";
  setValue.call(versionEditor, "Edited generated version");
  versionEditor.dispatchEvent(new Event("input", {bubbles:true}));
  await settle();
  render([],{...originalSelection,revision:4,runId:"new-run",artifactId:"new-artifact"});
  await settle();
  [...host.querySelectorAll("dialog button")].find(button=>button.textContent === "Save and close").click();
  await settle();
  documentEditorBehavior.immutableSelectionIntent=openedVisibleVersion && documentSelectionIntents.at(-1)?.artifactId === "generated-artifact" && documentSelectionIntents.at(-1)?.revision === 3;

  const composerUpdates = [];
  const composerCloseRestoreFocusValues = [];
  const importedInputs = [];
  const composerNode = {
    id: "text-composer",
    type: "text_generation",
    position: { x: 0, y: 0 },
    data: {
      label: "Text Composer",
      prompt: "Draft a brief",
      generationPrompt: "Draft a brief",
      documentText: "Existing document",
      providerId: "provider-1",
      modelConfigId: "model-1",
      model: "model-1",
      temperature: 0.5,
      maxTokens: 256,
    },
  };
  const composerWorkflow = { ...workflow, nodes: [...workflow.nodes, composerNode] };
  window.videoTool = {
    listAssets: async () => ({ items: [] }),
    importTextGenerationInput: async (input) => {
      importedInputs.push({ kind: input.kind, name: input.name, bytes: [...input.bytes] });
      return {
        kind: "markdown",
        inputId: "b".repeat(64),
        contentHash: "b".repeat(64),
        contentIdentity: "sha256:" + "b".repeat(64),
        name: input.name,
        sizeBytes: input.bytes.byteLength,
        characterCount: "# Context".length,
      };
    },
  };
  host.className = "canvas-workbench";
  host.style.width = "640px";
  host.style.height = "480px";
  host.style.position = "relative";
  flushSync(() => root.render(createElement(
    CanvasWorkflowNodeActionsProvider,
    {
      value: {
        workflow: {
          ...baseActions,
          workflow: composerWorkflow,
          textModelOptions: [
            { id: "model-1", label: "model-1", providerId: "provider-1", model: "model-1", supportsImageInput: true },
            { id: "model-2", label: "model-2", providerId: "provider-2", model: "model-2", supportsImageInput: false },
          ],
          textGenerationViews: new Map([[composerNode.id, {
            activeText: "Candidate document",
            runtimeV2Enabled: true,
            artifacts: [],
            runs: [],
          }]]),
          onUpdateText: (nodeId, patch) => composerUpdates.push({ nodeId, patch: structuredClone(patch) }),
          onCloseNodeComposer: (options) => composerCloseRestoreFocusValues.push(options?.restoreFocus ?? null),
        },
        audio: {
          enabled: true,
          views: new Map(),
          modelOptions: [],
          onUpdate: () => undefined,
          onCancel: () => undefined,
          onRetry: () => undefined,
        },
      },
    },
    createElement("div", null,
      createElement(TextGenerationWorkflowNode, { id: "text-composer", data, selected: false }),
      createElement(CanvasNodeTopToolsLayer, {
        activeComposerNodeId: composerNode.id, selectedNodeCount: 1, selectedNodeId: composerNode.id,
        selectionGestureActive: false, stageRef: { current: host }, topToolsRef: { current: null }, workflow: composerWorkflow,
      }),
      createElement(CanvasNodeComposerLayer, {
        activeComposer: { nodeId: composerNode.id, opener: host },
        onClose: (options) => composerCloseRestoreFocusValues.push(options?.restoreFocus ?? null),
        stageRef: { current: host },
        workflow: composerWorkflow,
      }),
    ),
  )));
  const composerPrompt = host.querySelector('.canvas-node-composer textarea[aria-label="Prompt"]');
  if (!composerPrompt) throw new Error("Missing Composer prompt");
  passiveComposerFocusedPrompt = document.activeElement === composerPrompt;
  candidateControlsAbsent = ["Apply to node", "Insert at cursor", "Replace selection"].every(
    (label) => !host.querySelector('button[aria-label="' + label + '"]') && ![...host.querySelectorAll("button")].some((button) => button.textContent.includes(label)),
  );
  setValue.call(composerPrompt, "Rewrite in a factual tone");
  composerPrompt.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  const documentContextToggle = host.querySelector('.canvas-text-attachments__document-context input[type="checkbox"]');
  if (!documentContextToggle) throw new Error("Missing document-context toggle");
  documentContextToggle.click();
  await settle();
  const markdownInput = host.querySelector('input[aria-label="Import Markdown document"]');
  if (!markdownInput || markdownInput.accept !== '.md,text/markdown') throw new Error("Missing .md document input");
  // Stub only the OS dialog; the production header command captures the document intent.
  markdownInput.click = () => undefined;
  const textUploadTrigger = host.querySelector('.canvas-node-top-tools .node-upload-trigger');
  if (!textUploadTrigger) throw new Error("Missing Text upload trigger");
  textUploadTrigger.click();
  await settle();
  const documentSourceMenu = document.querySelector('.node-upload-menu');
  const documentSourceActions = [...(documentSourceMenu?.querySelectorAll('button') ?? [])];
  if (documentSourceActions.length !== 2 || documentSourceActions.map(button => button.textContent.trim()).join('|') !== 'Local file|Library')
    throw new Error("Text header must expose only document sources, never generation attachment import actions");
  documentSourceActions[0].click();
  await settle();
  if (document.querySelector('.node-upload-menu')) throw new Error("Document source menu must close after choosing its local file action");
  Object.defineProperty(markdownInput, "files", {
    configurable: true,
    value: [new File(["# Context"], "brief.md", { type: "text/markdown" })],
  });
  markdownInput.dispatchEvent(new Event("change", { bubbles: true }));
  await settle();
  const importedDocument = host.querySelector('dialog[open] textarea');
  if (!importedDocument || importedDocument.value !== '# Context') throw new Error("Header .md did not stage document editor");
  if (composerUpdates.some(update => update.patch.attachments || update.patch.documentText)) throw new Error("Header import prematurely wrote an attachment/document");
  [...host.querySelectorAll('dialog button')].find(button => button.textContent === 'Cancel').click();
  await settle();
  // Header drops/pastes must not create generation attachments.
  const attachmentArea = host.querySelector(".canvas-node-top-tools");
  if (!attachmentArea || attachmentArea.querySelector('.canvas-text-attachments')) throw new Error("Header still owns generation attachment imports");
  const droppedMarkdown = new File(["# Dropped"], "dropped.md", { type: "text/markdown" });
  const dropEvent = new Event("drop", { bubbles: true, cancelable: true });
  Object.defineProperty(dropEvent, "dataTransfer", { configurable: true, value: { files: [droppedMarkdown] } });
  attachmentArea.dispatchEvent(dropEvent);
  await settle();
  const pastedImage = new File(["image-bytes"], "reference.png", { type: "image/png" });
  const pasteEvent = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(pasteEvent, "clipboardData", { configurable: true, value: { files: [pastedImage] } });
  attachmentArea.dispatchEvent(pasteEvent);
  await settle();
  const composerCloseCountBeforeInternalPointer = composerCloseRestoreFocusValues.length;
  composerPrompt.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
  const textSettingsTrigger = host.querySelector('button[aria-label="Text settings"]');
  if (!textSettingsTrigger) throw new Error("Missing Composer text settings trigger");
  textSettingsTrigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
  textSettingsTrigger.click();
  await settle();
  const textSettingsPanel = document.querySelector('.text-parameter-popover');
  const temperatureInput = textSettingsPanel?.querySelector('input[type="number"]');
  if (!temperatureInput) throw new Error("Missing Composer temperature input");
  const setInputValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setInputValue.call(temperatureInput, "1.1");
  temperatureInput.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  composerPromptPointerStayedOpen = composerCloseRestoreFocusValues.length === composerCloseCountBeforeInternalPointer;
  composerParameterControlWorked = Boolean(
    textSettingsPanel && composerUpdates.some((update) => update.patch.temperature === 1.1),
  );
  const modelTrigger = host.querySelector(".media-composer__model button");
  if (!modelTrigger) throw new Error("Missing Composer model trigger");
  const composerCloseCountBeforeModelSelection = composerCloseRestoreFocusValues.length;
  modelTrigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
  modelTrigger.click();
  await settle();
  const modelMenu = document.querySelector('[role="listbox"][aria-label="Model"]');
  const alternateModel = [...(modelMenu?.querySelectorAll("button") ?? [])].find((button) => button.textContent.includes("model-2"));
  if (!alternateModel) throw new Error("Missing alternate Composer model option");
  alternateModel.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
  alternateModel.click();
  await settle();
  composerModelSelectionWorked = !modelMenu.isConnected && document.activeElement === modelTrigger &&
    modelTrigger.getAttribute("aria-expanded") === "false" &&
    composerCloseRestoreFocusValues.length === composerCloseCountBeforeModelSelection &&
    composerUpdates.some((update) => update.patch.model === "model-2" && update.patch.providerId === "provider-2");
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
  await settle();
  composerExternalPointerClosed = composerCloseRestoreFocusValues.at(-1) === false;

  composerPrompt.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await settle();

  const imageComposerNode = {
    id: "image-composer",
    type: "image_generation",
    position: { x: 160, y: 120 },
    data: {
      label: "Image Composer",
      prompt: "A paper-cut forest",
      providerProfileId: "image-provider",
      modelConfigId: "image-model",
      size: "1024x1024",
      quality: "auto",
      outputFormat: "png",
      count: 1,
    },
  };
  const imageComposerWorkflow = { ...workflow, nodes: [...workflow.nodes, imageComposerNode] };
  const imageUploadRequests = [];
  let nodeToolsUploadUsesPortal = false;
  let nodeToolsPortalOptionKeepsComposerOpen = false;
  const ImageComposerOverlays = () => {
    const topToolsRef = useRef(null);
    return createElement("div", null,
      createElement(CanvasNodeTopToolsLayer, {
        activeComposerNodeId: imageComposerNode.id,
        editingImageNodeId: undefined,
        selectedNodeCount: 1,
        selectedNodeId: imageComposerNode.id,
        selectionGestureActive: false,
        stageRef: { current: host },
        topToolsRef,
        workflow: imageComposerWorkflow,
      }),
      createElement(CanvasNodeComposerLayer, {
        activeComposer: { nodeId: imageComposerNode.id, opener: host },
        nodeTopToolsRef: topToolsRef,
        onClose: (options) => composerCloseRestoreFocusValues.push(options?.restoreFocus ?? null),
        stageRef: { current: host },
        workflow: imageComposerWorkflow,
      }),
    );
  };
  flushSync(() => root.render(createElement(
    CanvasWorkflowNodeActionsProvider,
    {
      value: {
        workflow: {
          ...baseActions,
          workflow: imageComposerWorkflow,
          onOpenAssetPicker: (nodeId, mediaType) => imageUploadRequests.push({ nodeId, mediaType }),
          onUploadAssetFiles: async () => undefined,
        },
        audio: {
          enabled: true,
          views: new Map(),
          modelOptions: [],
          onUpdate: () => undefined,
          onCancel: () => undefined,
          onRetry: () => undefined,
        },
      },
    },
    createElement(ImageComposerOverlays),
  )));
  await settle();
  const nodeTools = host.querySelector('fieldset[aria-label="Node tools"]');
  const uploadTrigger = nodeTools?.querySelector('button[aria-haspopup="dialog"]');
  if (!uploadTrigger) throw new Error("Missing node tools upload trigger " + window.__auditError + host.innerHTML);
  const composerCloseCountBeforeNodeToolsPointer = composerCloseRestoreFocusValues.length;
  uploadTrigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
  uploadTrigger.click();
  await settle();
  const uploadMenu = document.querySelector('.workflow-node-upload-menu[aria-label="Upload"]');
  const assetLibraryButton = [...(uploadMenu?.querySelectorAll("button") ?? [])].find((button) => button.textContent.trim() === "Library");
  if (!assetLibraryButton) throw new Error("Missing node tools asset-library action");
  nodeToolsUploadUsesPortal = uploadMenu?.classList.contains("popover-surface") === true &&
    uploadMenu?.dataset.canvasComposerPortal === "true";
  assetLibraryButton.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
  assetLibraryButton.click();
  await settle();
  nodeToolsPointerStayedOpen = composerCloseRestoreFocusValues.length === composerCloseCountBeforeNodeToolsPointer;
  nodeToolsPortalOptionKeepsComposerOpen = nodeToolsPointerStayedOpen;
  nodeToolsUploadOpened = imageUploadRequests.some(
    (request) => request.nodeId === imageComposerNode.id && request.mediaType === "Image",
  );

  flushSync(() => root.unmount());
  host.remove();
  return {
    documentEditorBehavior,
    detailsButtonCount,
    documentUpdates,
    keyboardActivatorOpenedDocumentEditor,
    modifierClickOpenedComposer,
    nodeClickOpenedComposer,
    documentDoubleClickComposerCloseRestoreFocusValues,
    composerCloseRestoreFocusValues,
    staticRuntimeControlCount,
    composerUpdates,
    importedInputs,
    keyboardF2OpenedDocumentEditor,
    passiveComposerFocusedPrompt,
    candidateControlsAbsent,
    composerPromptPointerStayedOpen,
    composerParameterControlWorked,
    composerModelSelectionWorked,
    composerExternalPointerClosed,
    nodeToolsUploadOpened,
    nodeToolsUploadUsesPortal,
    nodeToolsPortalOptionKeepsComposerOpen,
    nodeToolsPointerStayedOpen,
  };
};
`

const xyflowMockModule = `
import { createElement } from "react";
export const Position = { Left: "left", Right: "right" };
export const Handle = (props) => createElement("span", props);
export const useReactFlow = () => ({ screenToFlowPosition: point => point });
export const useInternalNode = () => undefined;
export const useStoreApi = () => ({ getState: () => ({ updateNodeInternals: () => undefined }) });
export const useUpdateNodeInternals = () => () => undefined;
export const useViewport = () => ({ x: 0, y: 0, zoom: 1 });
`

const runBrowserAudit = async (): Promise<TextNodeInteractionAudit> => {
  const moduleId = 'virtual:hoodmagic-text-node-action-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const xyflowId = '\0virtual:hoodmagic-xyflow-mock'
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'text-node-action-audit-'))
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-text-node-action-audit',
        enforce: 'pre',
        resolveId(id) {
          if (id === moduleId) return resolvedModuleId
          if (id === '@xyflow/react') return xyflowId
          return undefined
        },
        load(id) {
          if (id === resolvedModuleId) return browserAuditModule
          if (id === xyflowId) return xyflowMockModule
          return undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__text-node-action-audit') {
              next()
              return
            }
            const html = await devServer.transformIndexHtml(
              request.url ?? '/__text-node-action-audit',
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
app.setPath("userData", process.env.HOODMAGIC_TEXT_NODE_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => { diagnostics.push(details.message); process.stderr.write(details.message + "\\n"); });
  window.webContents.on("did-fail-load", (_event, code, description, url) => diagnostics.push(code + " " + description + " " + url));
  await window.loadURL(process.env.HOODMAGIC_TEXT_NODE_AUDIT_URL);
  let ready = "undefined";
  for (let attempt = 0; attempt < 200; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runTextNodeActionAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") {
    const body = await window.webContents.executeJavaScript("document.body.innerHTML", true);
    throw new Error("Text node action audit did not initialize. body=" + body + " diagnostics=" + diagnostics.join(" | "));
  }
  const result = await window.webContents.executeJavaScript("window.__runTextNodeActionAudit()", true);
  process.stdout.write("HOODMAGIC_TEXT_NODE_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Text node audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_TEXT_NODE_AUDIT_URL: `http://127.0.0.1:${address.port}/__text-node-action-audit`,
          HOODMAGIC_TEXT_NODE_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Text node action audit timed out: ${stderr}`))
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
        else reject(new Error(`Text node action audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_TEXT_NODE_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Text node action audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as TextNodeInteractionAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('TextGenerationWorkflowNode browser interaction', () => {
  let audit: TextNodeInteractionAudit

  beforeAll(async () => {
    audit = await runBrowserAudit()
  }, 60_000)

  it('keeps generation controls separate and commits document editing only on explicit save', () => {
    expect(audit.staticRuntimeControlCount).toBe(0)
    expect(audit.documentUpdates).toEqual(['Revised document', 'Edited generated version'])
    expect(audit.documentEditorBehavior).toMatchObject({
      blurPreservedDraft: true, toolbarPreservedDraft: true,
      imeEscapePreservedDraft: true, cancelDiscardedDraft: true, failedSaveRetainsDraft: true, immutableSelectionIntent: true,
    })
    expect(audit.documentEditorBehavior.dialogWidthAtHalfZoom).toBeGreaterThan(600)
    expect(audit.documentEditorBehavior.dialogHeightAtHalfZoom).toBeGreaterThan(400)
    expect(audit.documentDoubleClickComposerCloseRestoreFocusValues).toEqual([false])
  })

  it('lets Escape reach the Composer close contract so the opener regains focus', () => {
    expect(audit.composerCloseRestoreFocusValues).toEqual([false, false, null])
  })

  it('keeps prompt and header Markdown document separate while preserving parameter and model interactions', () => {
    expect(audit.composerUpdates.slice(0, 2)).toEqual([
      {
        nodeId: 'text-composer',
        patch: { generationPrompt: 'Rewrite in a factual tone', prompt: 'Rewrite in a factual tone' },
      },
      { nodeId: 'text-composer', patch: { includeDocumentContext: true } },
    ])
    expect(audit.composerUpdates).toHaveLength(4)
    expect(audit.composerUpdates[2]).toEqual({ nodeId: 'text-composer', patch: { temperature: 1.1 } })
    expect(audit.composerUpdates[3]).toMatchObject({ patch: { model: 'model-2', providerId: 'provider-2' } })
    expect(audit.composerPromptPointerStayedOpen).toBe(true)
    expect(audit.composerParameterControlWorked).toBe(true)
    expect(audit.composerModelSelectionWorked).toBe(true)
    expect(audit.composerExternalPointerClosed).toBe(true)
    expect(audit.nodeToolsPointerStayedOpen).toBe(true)
    expect(audit.nodeToolsUploadOpened).toBe(true)
    expect(audit.nodeToolsUploadUsesPortal).toBe(true)
    expect(audit.nodeToolsPortalOptionKeepsComposerOpen).toBe(true)
    expect(audit.importedInputs).toEqual([
      {
        kind: 'markdown',
        name: 'brief.md',
        bytes: [35, 32, 67, 111, 110, 116, 101, 120, 116],
      },
    ])
  })
  it('keeps Composer and document activation while removing the legacy details entry', () => {
    expect(audit.detailsButtonCount).toBe(0)
    expect(audit.nodeClickOpenedComposer).toBe(true)
    expect(audit.modifierClickOpenedComposer).toBe(false)
    expect(audit.keyboardActivatorOpenedDocumentEditor).toBe(true)
    expect(audit.keyboardF2OpenedDocumentEditor).toBe(true)
    expect(audit.passiveComposerFocusedPrompt).toBe(false)
    expect(audit.candidateControlsAbsent).toBe(true)
  })
})
