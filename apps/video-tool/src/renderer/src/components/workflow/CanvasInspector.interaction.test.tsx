import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'

type InteractionAudit = Readonly<{
  inspectorOpen: boolean
  historyVisible: boolean
  closeCount: number
  runCalls: readonly string[]
  retryCalls: readonly string[]
  cancelCalls: readonly string[]
  selections: readonly unknown[]
  bindingChanges: readonly unknown[]
  retryDisabledWhilePending: boolean
  retryCallsAfterRepeatClick: number
  safeError: string
  configurationPatches: Readonly<{
    text: readonly unknown[]
    image: readonly unknown[]
    video: readonly unknown[]
    audio: readonly unknown[]
  }>
  configurationMenuContained: boolean
  imageParameterPanelContained: boolean
  imageUploadMenuIsTopLevel: boolean
  videoParameterPanelContained: boolean
  videoSettingsUseCompactSwitches: boolean
  inlineVoiceVisible: boolean
  configurationAssetPickerCalls: readonly unknown[]
  configurationComposerPreserved: boolean
  imageUploadPortal: Readonly<{
    allSourcesVisible: boolean
    clampsHorizontally: boolean
    composerPreserved: boolean
    flipsAbove: boolean
    inputAccepts: readonly string[]
    scrollable: boolean
    uploadCalls: readonly unknown[]
  }>
}>

const componentUrl = new URL('./CanvasInspector.tsx', import.meta.url)
const appRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

const browserAuditModule = `
import { ReactFlowProvider } from "@xyflow/react";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createPrimaryWorkflow } from "@hoodmagic/video-core";
import { CanvasInspector } from "/src/renderer/src/components/workflow/CanvasInspector.tsx";
import { CanvasWorkflowNodeActionsProvider } from "/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx";
import { CanvasNodeComposerLayer } from "/src/renderer/src/features/canvas/components/CanvasNodeComposerLayer.tsx";
import { CanvasNodeTopTools } from "/src/renderer/src/features/canvas/components/CanvasNodeTopTools.tsx";
import "/src/renderer/src/canvas.css";

const deferred = () => {
  let resolve;
  const promise = new Promise((next) => { resolve = next; });
  return { promise, resolve };
};
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const settleGeometry = async () => {
  await settle();
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
};
const byText = (root, selector, text) => {
  const element = [...root.querySelectorAll(selector)].find((candidate) => candidate.textContent.trim().includes(text));
  if (!element) throw new Error("Missing " + selector + " containing " + text + " in " + root.innerHTML);
  return element;
};
const setControlValue = (element, value) => {
  if (!element) throw new Error("Missing control for value " + value);
  const setter = Object.getOwnPropertyDescriptor(element.constructor.prototype, "value")?.set;
  if (!setter) throw new Error("Missing value setter for " + element.tagName);
  setter.call(element, value);
  element.dispatchEvent(new Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
};
const containedBy = (container, element) => {
  const containerRect = container.getBoundingClientRect();
  const elementRect = element?.getBoundingClientRect();
  return Boolean(
    elementRect &&
      elementRect.left >= containerRect.left &&
      elementRect.right <= containerRect.right &&
      elementRect.top >= containerRect.top &&
      elementRect.bottom <= containerRect.bottom,
  );
};
const visiblyRendered = (element) =>
  Boolean(element && getComputedStyle(element).display !== "none" && getComputedStyle(element).visibility !== "hidden");

window.__runCanvasInspectorAudit = async () => {
  const workflow = createPrimaryWorkflow("canvas-inspector-interaction", "2026-07-28T00:00:00.000Z");
  const node = {
    id: "image-interaction",
    type: "image_generation",
    position: { x: 0, y: 0 },
    data: {
      label: "Interaction image",
      providerProfileId: "profile-1",
      modelConfigId: "model-1",
      size: "1024x1024",
      quality: "high",
      outputFormat: "png",
      count: 1,
    },
  };
  workflow.nodes.push(node);
  const followedReferenceNode = {
    ...node,
    id: "image-reference-followed",
    data: {
      ...node.data,
      label: "Followed reference",
      selection: { runId: "run-binding-exact", artifactId: "artifact-binding-exact", availability: "available" },
      selectedRunId: "run-binding-exact",
      selectedOutputId: "output-binding-exact",
    },
  };
  const pinnedReferenceNode = {
    ...node,
    id: "image-reference-pinned",
    data: {
      ...node.data,
      label: "Pinned reference",
      selection: { runId: "run-binding-current", artifactId: "artifact-binding-current", availability: "available" },
      selectedRunId: "run-binding-current",
      selectedOutputId: "output-binding-current",
    },
  };
  workflow.nodes.push(followedReferenceNode, pinnedReferenceNode);
  workflow.edges.push(
    {
      id: "edge-binding-followed",
      sourceNodeId: followedReferenceNode.id,
      sourceHandle: "image",
      targetNodeId: node.id,
      targetHandle: "referenceImages",
      order: 0,
      binding: { mode: "follow_active" },
    },
    {
      id: "edge-binding-pinned",
      sourceNodeId: pinnedReferenceNode.id,
      sourceHandle: "image",
      targetNodeId: node.id,
      targetHandle: "referenceImages",
      order: 1,
      binding: { mode: "pinned", runId: "run-binding-old", artifactId: "artifact-binding-old" },
    },
  );
  const artifact = {
    id: "artifact-interaction",
    taskId: "task-success",
    outputId: "output-interaction",
    outputIndex: 0,
    fileUrl: "hoodmagic-image://artifact/artifact-interaction",
    mimeType: "image/png",
    sizeBytes: 3,
    source: "provider_base64",
    contentHash: "a".repeat(64),
    contentIdentity: "sha256:" + "a".repeat(64),
    promptNodeId: "prompt-1",
    prompt: "portrait",
    references: [],
    providerProfileId: "profile-1",
    modelConfigId: "model-1",
    size: "1024x1024",
    quality: "high",
    outputFormat: "png",
    count: 1,
  };
  const inputSnapshot = {
    promptNodeId: "prompt-1",
    prompt: "portrait",
    references: [],
    providerProfileId: "profile-1",
    modelConfigId: "model-1",
    size: "1024x1024",
    quality: "high",
    outputFormat: "png",
    count: 1,
  };
  const succeeded = {
    mediaKind: "image",
    id: "run-success",
    commandId: "command-success",
    workflowId: workflow.id,
    nodeId: node.id,
    status: "succeeded",
    inputSnapshot,
    inputFingerprint: "success-fingerprint",
    taskId: artifact.taskId,
    output: {
      artifacts: [{
        source: {
          kind: "image_node_run",
          workflowId: workflow.id,
          runId: "run-success",
          outputId: artifact.outputId,
          artifactId: artifact.id,
        },
        outputIndex: 0,
        contentHash: artifact.contentHash,
        snapshot: artifact,
      }],
      createdAt: "2026-07-28T00:00:01.000Z",
    },
    createdAt: "2026-07-28T00:00:00.000Z",
    updatedAt: "2026-07-28T00:00:01.000Z",
  };
  const running = {
    mediaKind: "image",
    id: "run-running",
    commandId: "command-running",
    workflowId: workflow.id,
    nodeId: node.id,
    status: "running",
    inputSnapshot,
    inputFingerprint: "running-fingerprint",
    taskId: "task-running",
    createdAt: "2026-07-28T00:00:02.000Z",
    updatedAt: "2026-07-28T00:00:02.000Z",
  };
  const bindingRun = {
    ...succeeded,
    id: "run-binding-exact",
    commandId: "command-binding-exact",
    nodeId: followedReferenceNode.id,
    taskId: "task-binding-exact",
    output: {
      ...succeeded.output,
      artifacts: [{
        ...succeeded.output.artifacts[0],
        source: {
          ...succeeded.output.artifacts[0].source,
          runId: "run-binding-exact",
          outputId: "output-binding-exact",
          artifactId: "artifact-binding-exact",
        },
        snapshot: {
          ...artifact,
          id: "artifact-binding-exact",
          taskId: "task-binding-exact",
          outputId: "output-binding-exact",
        },
      }],
    },
  };
  const pinnedBindingRun = {
    ...bindingRun,
    id: "run-binding-current",
    commandId: "command-binding-current",
    nodeId: pinnedReferenceNode.id,
    taskId: "task-binding-current",
  };
  const calls = {
    close: 0,
    run: [],
    retry: [],
    cancel: [],
    selections: [],
    bindingChanges: [],
    downloads: [],
    reveals: [],
  };
  const pendingRetry = deferred();
  const ok = () => ({ ok: true, value: undefined });
  const actions = {
    run: async (nodeId) => { calls.run.push(nodeId); return ok(); },
    cancel: async (runId) => { calls.cancel.push(runId); return ok(); },
    retry: async (runId) => {
      calls.retry.push(runId);
      if (runId === running.id) return pendingRetry.promise;
      return ok();
    },
    selectOutput: async (command) => { calls.selections.push(structuredClone(command)); return ok(); },
    createResultNode: async () => ok(),
    downloadArtifact: async (artifactId) => {
      calls.downloads.push(artifactId);
      return artifactId === "audio-managed"
        ? { ok: false, error: { code: "download_denied", message: "Download blocked safely." } }
        : ok();
    },
    revealArtifact: async (artifactId) => { calls.reveals.push(artifactId); return ok(); },
  };
  const bindingActions = {
    addReference: async () => ok(),
    reorderReference: async () => ok(),
    disconnectReference: async () => ok(),
    setEdgeBinding: async (edgeId, binding) => {
      calls.bindingChanges.push({ edgeId, binding: structuredClone(binding) });
      return ok();
    },
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(createElement(CanvasInspector, {
    language: "en",
    workflow,
    node,
    runs: [succeeded, running],
    allRuns: [succeeded, running, bindingRun, pinnedBindingRun],
    disabled: false,
    running: false,
    nodeRunActions: actions,
    bindingActions,
    getRetryDisabledReason: () => undefined,
    onClose: () => { calls.close += 1; },
  })));

  const inspectorOpen = Boolean(host.querySelector('[aria-label="Node inspector"]'));
  const historyVisible = byText(host, "h3", "Run history").textContent.includes("Run history");
  byText(host, "button", "Output 1").click();
  host.querySelector('button[aria-label^="Pin version:"]')?.click();
  host.querySelector('button[aria-label^="Follow active version:"]')?.click();
  byText(host, "button", "Run current settings").click();
  const runningCard = [...host.querySelectorAll(".workflow-version-card")]
    .find((card) => card.textContent.includes("Running"));
  if (!runningCard) throw new Error("Running history card is missing.");
  const retry = byText(runningCard, "button", "Retry this version");
  const cancel = byText(runningCard, "button", "Cancel run");
  cancel.click();
  retry.click();
  retry.click();
  await settle();
  const retryDisabledWhilePending = retry.disabled && retry.getAttribute("aria-busy") === "true";
  const retryCallsAfterRepeatClick = calls.retry.length;
  pendingRetry.resolve({
    ok: false,
    error: { code: "retry_denied", message: "Retry blocked safely." },
  });
  await settle();
  const safeError = host.querySelector('[role="alert"]')?.textContent ?? "";
  host.querySelector('button[aria-label="Close inspector"]')?.click();
  await settle();

  const configurationCalls = { text: [], image: [], video: [], audio: [], assetPicker: [], uploads: [], composerCloseCount: 0 };
  const configurationActions = {
    language: "en",
    workflow,
    mutationsDisabled: false,
    runsByNodeId: new Map(),
    runningNodeIds: new Set(),
    modifiedNodeIds: new Set(),
    textModelOptions: [{ id: "text-model", label: "Writing model", providerId: "text-provider", model: "text-upstream" }],
    imageModelOptions: [{
      id: "image-model",
      label: "Image model",
      providerProfileId: "image-provider",
      supportedSizes: ["1024x1024"],
      supportedQualities: ["high"],
      supportedFormats: ["png", "webp"],
      maxOutputCount: 2,
    }, {
      id: "image-model-constrained",
      label: "Constrained image model",
      providerProfileId: "image-provider-constrained",
      supportedSizes: ["1536x1024"],
      defaultSize2k: "1536x1024",
      supportedQualities: ["low"],
      supportedFormats: ["jpeg"],
      maxOutputCount: 1,
    }],
    videoModelOptions: [{
      id: "video-model",
      label: "Video model",
      model: "video-upstream",
      provider: "hoodmagic",
      supportedResolutions: ["720p"],
      supportedRatios: ["16:9"],
      durationMin: 2,
      durationMax: 12,
      allowSmartDuration: false,
      supportsAudio: true,
      supportsWatermark: true,
      supportsWebSearch: true,
      supportsLastFrame: true,
      supportsOmniReference: true,
      supportsFirstFrame: false,
      supportsFirstLastFrame: false,
    }, {
      id: "video-model-constrained",
      label: "Constrained video model",
      model: "video-constrained",
      provider: "hoodmagic",
      supportedResolutions: ["480p"],
      supportedRatios: ["adaptive"],
      durationMin: 2,
      durationMax: 3,
      allowSmartDuration: false,
      supportsAudio: false,
      supportsWebSearch: false,
      supportsLastFrame: false,
      supportsOmniReference: false,
      supportsFirstFrame: false,
      supportsFirstLastFrame: false,
    }],
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onRunNode: () => undefined,
    onUpdateText: (nodeId, patch) => configurationCalls.text.push({ nodeId, patch: structuredClone(patch) }),
    onUpdateImage: (nodeId, patch) => configurationCalls.image.push({ nodeId, patch: structuredClone(patch) }),
    onUpdateVideo: (nodeId, patch) => configurationCalls.video.push({ nodeId, patch: structuredClone(patch) }),
    onOpenAssetPicker: (nodeId, mediaType) => configurationCalls.assetPicker.push({ nodeId, mediaType }),
    onUploadAssetFiles: (nodeId, mediaType, files, libraryKind) => configurationCalls.uploads.push({
      nodeId,
      mediaType: "Image",
      libraryKind,
      files: files.map((file) => ({ name: file.name, size: file.size, type: file.type })),
    }),
    getRunDisabledReason: () => undefined,
  };
  const audioConfigurationActions = {
    modelOptions: [{
      id: "audio-model",
      label: "Narrator",
      providerId: "audio-provider",
      model: "tts",
      voices: ["nova"],
      formats: ["wav"],
      supportsSpeed: true,
      speedMin: 0.5,
      speedMax: 2,
      parameterSchemaId: "openai_speech_v1",
      parameterControls: [
        {
          key: "voice",
          kind: "select",
          label: "Voice",
          defaultValue: "nova",
          options: [{ value: "nova", label: "nova" }, { value: "echo", label: "echo" }],
        },
        {
          key: "format",
          kind: "select",
          label: "Format",
          defaultValue: "wav",
          options: [{ value: "wav", label: "wav" }],
        },
        {
          key: "speed",
          kind: "slider",
          label: "Speed",
          defaultValue: 1,
          min: 0.5,
          max: 2,
          step: 0.01,
        },
      ],
      legacyDisplayBindings: [
        { legacyField: "voice", parameterKey: "voice" },
        { legacyField: "responseFormat", parameterKey: "format" },
        { legacyField: "speed", parameterKey: "speed" },
      ],
      legacyOpenAiSpeech: true,
      audioIntent: "speech",
      maxInputChars: 1000,
    }],
    onUpdate: (nodeId, patch) => configurationCalls.audio.push({ nodeId, patch: structuredClone(patch) }),
  };
  const renderConfiguration = (configurationNode) => {
    const configurationWorkflow = {
      ...workflow,
      nodes: [...workflow.nodes, configurationNode],
    };
    return flushSync(() => root.render(
      createElement(
        ReactFlowProvider,
        null,
        createElement(
          CanvasWorkflowNodeActionsProvider,
        {
          value: {
            workflow: { ...configurationActions, workflow: configurationWorkflow },
            audio: {
              ...audioConfigurationActions,
              views: new Map(),
              enabled: true,
              onCancel: () => undefined,
              onRetry: () => undefined,
            },
          },
        },
        createElement(CanvasNodeComposerLayer, {
          activeComposer: { nodeId: configurationNode.id, opener: host },
          api: {},
          onClose: () => { configurationCalls.composerCloseCount += 1; },
          onError: () => {},
          onTextLibraryChanged: async () => {},
          onToast: () => {},
          stageRef: { current: host },
          workflow: configurationWorkflow,
        }),
        configurationNode.type === "image_generation" || configurationNode.type === "video_generation"
          ? createElement(CanvasNodeTopTools, {
              node: configurationNode,
              position: { left: 12, placement: "top", top: 12 },
              repositionToken: "canvas-inspector-configuration",
              stageSize: { height: 500, width: 280 },
              topToolsRef: { current: null },
            })
          : null,
        ),
      ),
    ));
  };
  host.className = "canvas-workbench workflow-inspector-scroll";
  host.style.width = "280px";
  host.style.height = "500px";
  host.style.overflow = "auto";
  host.style.position = "relative";
  const textConfigurationNode = {
    id: "text-configuration",
    type: "text_generation",
    position: { x: 0, y: 0 },
    data: {
      label: "Text",
      prompt: "Draft",
      providerId: "text-provider",
      model: "text-upstream",
      temperature: 0.7,
      maxTokens: 256,
    },
  };
  renderConfiguration(textConfigurationNode);
  host.querySelector('button[aria-label="Text settings"]')?.click();
  await settle();
  const textNumbers = document.querySelectorAll('input[type="number"]');
  setControlValue(textNumbers[0], "1.2");
  setControlValue(textNumbers[1], "512");
  host.querySelector('button[aria-label="Text settings"]')?.click();
  host.querySelector(".media-composer__model button")?.click();
  await settle();
  const menu = document.querySelector(".select-menu-options");
  const configurationMenuContained = containedBy(document.documentElement, menu);

  const imageConfigurationNode = {
    ...node,
    id: "image-configuration",
    data: {
      ...node.data,
      providerProfileId: "image-provider",
      modelConfigId: "image-model",
      outputFormat: "png",
      count: 2,
    },
  };
  renderConfiguration(imageConfigurationNode);
  host.querySelector('.media-composer__model button')?.click();
  await settle();
  const imageModelOption = byText(document.body, "button", "Constrained image model");
  imageModelOption.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
  await settle();
  const imageModelPortalPreservesComposer = Boolean(host.querySelector(".canvas-node-composer"));
  imageModelOption.click();
  await settle();
  // Select value lists persist after selection in the current design contract.
  // Escape still closes only that list, never the Canvas composer.
  const imageModelMenuPersists = Boolean(document.querySelector(".select-menu-options"));
  imageModelOption.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  const imageModelMenuEscapes = !document.querySelector(".select-menu-options");
  host.querySelector('.image-parameter-picker__trigger')?.click();
  await settle();
  const imageParameterPanel = document.querySelector(".image-parameter-picker__popover");
  const imageParameterPanelContained = visiblyRendered(imageParameterPanel);
  byText(document.body, '.image-secondary-options__segments button', 'WEBP').click();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  byText(host, "button", "Upload").click();
  await settle();
  const imageUploadMenu = document.querySelector(".workflow-node-upload-menu");
  const imageUploadMenuIsTopLevel = imageUploadMenu?.parentElement === document.body &&
    imageUploadMenu?.dataset.canvasComposerPortal === "true";
  if (!imageUploadMenu) throw new Error("Image upload portal did not open");
  const expectedImageUploadSources = [
    "Local file",
    "Cloud assets",
    "Local portraits",
    "Library",
    "Director keyframes",
  ];
  const imageUploadAllSourcesVisible = expectedImageUploadSources.every((label) =>
    visiblyRendered(byText(imageUploadMenu, "label, button", label)),
  );
  const imageUploadInput = host.querySelector(".workflow-node-inline-upload input[type=file]");
  if (!imageUploadInput?.hidden || imageUploadMenu.contains(imageUploadInput))
    throw new Error("Upload requires a hidden, persistent input outside the transient menu");
  // Component audit only: fixture the native chooser; exercise each real menu
  // command before change so library/role identity comes from the captured intent.
  imageUploadInput.click = () => {};
  const imageUploadInputAccepts = [];
  const imageUploadScrollable = getComputedStyle(imageUploadMenu).overflowY === "auto";
  const uploadTrigger = host.querySelector(".canvas-node-top-tools .workflow-node-upload-trigger");
  if (!uploadTrigger) throw new Error("Image upload trigger did not render");
  const viewportWidth = document.documentElement.clientWidth;
  const viewportHeight = document.documentElement.clientHeight;
  const uploadMenuWidth = 210;
  let uploadMenuHeight = 200;
  imageUploadMenu.getBoundingClientRect = () => new DOMRect(0, 0, uploadMenuWidth, uploadMenuHeight);
  Object.defineProperty(imageUploadMenu, 'offsetWidth', { configurable: true, get: () => uploadMenuWidth });
  Object.defineProperty(imageUploadMenu, 'scrollHeight', { configurable: true, get: () => uploadMenuHeight });
  const topEdgeRect = new DOMRect(3, 12, 32, 32);
  uploadTrigger.getBoundingClientRect = () => topEdgeRect;
  window.dispatchEvent(new Event("resize"));
  await settleGeometry();
  const topEdgeLeft = Number.parseFloat(imageUploadMenu.style.left);
  const topEdgeTop = Number.parseFloat(imageUploadMenu.style.top);
  const imageUploadClampsHorizontally = Math.abs(topEdgeLeft - 12) < 0.1 &&
    Math.abs(topEdgeTop - (topEdgeRect.bottom + 6)) < 0.1;
  uploadMenuHeight = 1000;
  // Public Popover remeasures changed content, not every anchor movement.
  // Notify its real MutationObserver when changing this controlled geometry fixture.
  imageUploadMenu.append(document.createComment('long geometry fixture'));
  const bottomEdgeRect = new DOMRect(viewportWidth - 3, viewportHeight - 40, 32, 32);
  uploadTrigger.getBoundingClientRect = () => bottomEdgeRect;
  window.dispatchEvent(new Event("resize"));
  await settleGeometry();
  const availableAbove = bottomEdgeRect.top - 6 - 12;
  const bottomEdgeLeft = Number.parseFloat(imageUploadMenu.style.left);
  const bottomEdgeTop = Number.parseFloat(imageUploadMenu.style.top);
  const bottomEdgeHeightCap = Number.parseFloat(imageUploadMenu.style.maxHeight);
  // Assert the geometry contract, not the retired menu's 320px content budget.
  const imageUploadFlipsAbove = Math.abs(bottomEdgeLeft - (viewportWidth - uploadMenuWidth - 12)) < 0.1 &&
    bottomEdgeHeightCap > 0 && bottomEdgeHeightCap <= availableAbove &&
    bottomEdgeTop >= 12 &&
    Math.abs(bottomEdgeTop + bottomEdgeHeightCap + 6 - bottomEdgeRect.top) < 0.1;
  const uploadKinds = ["local", "public_url", "portrait"];
  for (const [index, libraryKind] of uploadKinds.entries()) {
    const activeUploadMenu = index === 0 ? imageUploadMenu : document.querySelector(".workflow-node-upload-menu");
    if (!activeUploadMenu) throw new Error("Image upload portal did not reopen");
    byText(activeUploadMenu, "button", expectedImageUploadSources[index]).click();
    await settle();
    const input = host.querySelector(".workflow-node-inline-upload input[type=file]");
    if (input !== imageUploadInput || !input.isConnected || document.querySelector(".workflow-node-upload-menu"))
      throw new Error("Upload command must close the menu without unmounting its persistent input");
    imageUploadInputAccepts.push(input.accept);
    Object.defineProperty(input, "files", {
      configurable: true,
      value: [new File([libraryKind], libraryKind + ".png", { type: "image/png" })],
    });
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await settle();
    if (index < uploadKinds.length - 1) {
      byText(host, "button", "Upload").click();
      await settle();
    }
  }
  byText(host, "button", "Upload").click();
  await settle();
  byText(document.body, "button", "Library").click();
  await settle();
  const imageUploadComposerPreserved = Boolean(host.querySelector(".canvas-node-composer"));

  const videoConfigurationNode = {
    id: "video-configuration",
    type: "video_generation",
    position: { x: 0, y: 0 },
    data: {
      label: "Video",
      prompt: "Scene",
      provider: "hoodmagic",
      modelConfigId: "video-model",
      model: "video-upstream",
      resolution: "720p",
      ratio: "16:9",
      duration: 5,
      generateAudio: true,
      enableWebSearch: true,
      watermark: false,
      returnLastFrame: true,
      generationMode: "reference",
    },
  };
  renderConfiguration(videoConfigurationNode);
  host.querySelector('.media-composer__model button')?.click();
  await settle();
  const videoModelOption = byText(document.body, "button", "Constrained video model");
  videoModelOption.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
  await settle();
  const videoModelPortalPreservesComposer = Boolean(host.querySelector(".canvas-node-composer"));
  videoModelOption.click();
  await settle();
  const videoModelMenuPersists = Boolean(document.querySelector(".select-menu-options"));
  videoModelOption.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await settle();
  const videoModelMenuEscapes = !document.querySelector(".select-menu-options");
  host.querySelector('button[aria-label="Video parameters"]')?.click();
  await settle();
  const videoParameterPanel = document.querySelector(".video-parameter-popover");
  const videoParameterPanelContained = visiblyRendered(videoParameterPanel);
  byText(document.body, '.video-secondary-options summary', 'Advanced settings').click();
  const videoToggleRows = [...document.querySelectorAll(".video-secondary-options__row")];
  const videoSettingsUseCompactSwitches = ["Web search", "Watermark", "Return last frame"].every((label) =>
    videoToggleRows.some((row) => row.textContent.includes(label) && row.querySelector('input[type="checkbox"]')),
  );
  for (const label of ["Web search", "Watermark", "Return last frame"]) {
    videoToggleRows.find((row) => row.textContent.includes(label))?.querySelector('input[type="checkbox"]')?.click();
  }

  const audioConfigurationNode = {
    id: "audio-configuration",
    type: "audio_generation",
    position: { x: 0, y: 0 },
    data: {
      label: "Audio",
      prompt: "Read",
      providerId: "audio-provider",
      modelConfigId: "audio-model",
      model: "tts",
      audioIntent: "speech",
      voice: "nova",
      responseFormat: "wav",
      speed: 1,
    },
  };
  renderConfiguration(audioConfigurationNode);
  const inlineVoice = host.querySelector('button[aria-label^="Voice:"]');
  const inlineVoiceVisible = visiblyRendered(inlineVoice);
  inlineVoice?.click();
  await settle();
  document.querySelector('[role="option"][aria-label="echo"]')?.click();
  await settle();
  host.querySelector(".workflow-parameter-control__trigger")?.click();
  await settle();
  const speedInput = document.querySelector('.workflow-parameter-panel input[type="number"]');
  setControlValue(speedInput, "2.5");
  setControlValue(speedInput, "");
  await settle();

  flushSync(() => root.unmount());
  host.remove();

  return {
    inspectorOpen,
    historyVisible,
    closeCount: calls.close,
    runCalls: calls.run,
    retryCalls: calls.retry,
    cancelCalls: calls.cancel,
    selections: calls.selections,
    bindingChanges: calls.bindingChanges,
    retryDisabledWhilePending,
    retryCallsAfterRepeatClick,
    safeError,
    configurationPatches: {
      text: configurationCalls.text,
      image: configurationCalls.image,
      video: configurationCalls.video,
      audio: configurationCalls.audio,
    },
    configurationMenuContained,
    imageParameterPanelContained,
    imageUploadMenuIsTopLevel,
    videoParameterPanelContained,
    videoSettingsUseCompactSwitches,
    inlineVoiceVisible,
    configurationAssetPickerCalls: configurationCalls.assetPicker,
    configurationComposerPreserved: imageModelPortalPreservesComposer && imageModelMenuPersists && imageModelMenuEscapes &&
      videoModelPortalPreservesComposer && videoModelMenuPersists && videoModelMenuEscapes && imageUploadComposerPreserved &&
      configurationCalls.composerCloseCount === 0,
    imageUploadPortal: {
      allSourcesVisible: imageUploadAllSourcesVisible,
      clampsHorizontally: imageUploadClampsHorizontally,
      composerPreserved: imageUploadComposerPreserved,
      flipsAbove: imageUploadFlipsAbove,
      inputAccepts: imageUploadInputAccepts,
      scrollable: imageUploadScrollable,
      uploadCalls: configurationCalls.uploads,
    },
  };
};
`

const runBrowserAudit = async (): Promise<InteractionAudit | undefined> => {
  if (!existsSync(componentUrl)) return undefined
  const moduleId = 'virtual:hoodmagic-canvas-inspector-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const tempDirectory = await mkdtemp(join(temporaryRoot, 'canvas-inspector-audit-'))
  const server = await createServer({
    cacheDir: join(tempDirectory, 'vite-cache'),
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-canvas-inspector-audit',
        resolveId: (id) => (id === moduleId ? resolvedModuleId : undefined),
        load: (id) => (id === resolvedModuleId ? browserAuditModule : undefined),
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__canvas-inspector-audit') {
              next()
              return
            }
            try {
              const html = await devServer.transformIndexHtml(
                request.url ?? '/__canvas-inspector-audit',
                `<!doctype html><html><body><script type="module" src="/@id/${moduleId}"></script></body></html>`,
              )
              response.statusCode = 200
              response.setHeader('Content-Type', 'text/html; charset=utf-8')
              response.end(html)
            } catch (error) {
              next(error)
            }
          })
        },
      },
    ],
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  const mainPath = join(tempDirectory, 'main.cjs')
  const userDataPath = join(tempDirectory, 'user-data')
  const mainSource = `
const { app, BrowserWindow } = require("electron");
const initializationTimeoutMs = 15_000;
const readinessPollIntervalMs = 50;
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_CANVAS_INSPECTOR_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => {
    diagnostics.push("console[" + details.level + "] " + details.message + " (" + details.sourceId + ":" + details.lineNumber + ")");
  });
  window.webContents.on("did-fail-load", (_event, code, description, url) => {
    diagnostics.push("did-fail-load " + code + " " + description + " " + url);
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    diagnostics.push("render-process-gone " + JSON.stringify(details));
  });
  await window.loadURL(process.env.HOODMAGIC_CANVAS_INSPECTOR_AUDIT_URL);
  let ready = "undefined";
  const readinessDeadline = Date.now() + initializationTimeoutMs;
  while (Date.now() < readinessDeadline) {
    ready = await window.webContents.executeJavaScript("typeof window.__runCanvasInspectorAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, readinessPollIntervalMs));
  }
  if (ready !== "function") {
    const pageState = await window.webContents.executeJavaScript(
      'JSON.stringify({ readyState: document.readyState, location: location.href, body: document.body.innerHTML, resources: performance.getEntriesByType("resource").map((entry) => ({ name: entry.name, duration: entry.duration, transferSize: entry.transferSize })) })',
      true,
    ).catch((error) => JSON.stringify({ probeError: String(error?.stack ?? error) }));
    throw new Error(
      "Canvas Inspector audit module did not initialize within " + initializationTimeoutMs + "ms.\\n" +
      "pageState=" + pageState + "\\n" + diagnostics.join("\\n"),
    );
  }
  const result = await window.webContents.executeJavaScript("window.__runCanvasInspectorAudit()", true);
  process.stdout.write("HOODMAGIC_CANVAS_INSPECTOR_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`

  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') throw new Error('Vite audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_CANVAS_INSPECTOR_AUDIT_URL: `http://127.0.0.1:${address.port}/__canvas-inspector-audit`,
          HOODMAGIC_CANVAS_INSPECTOR_AUDIT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Canvas Inspector browser audit timed out: ${stderr}`))
      }, 30_000)
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk)
      })
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk)
      })
      child.once('error', (error) => {
        clearTimeout(timeout)
        reject(error)
      })
      child.once('close', (code) => {
        clearTimeout(timeout)
        if (code === 0) resolve(stdout)
        else reject(new Error(`Canvas Inspector browser audit exited ${code}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_CANVAS_INSPECTOR_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Canvas Inspector audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as InteractionAudit
  } finally {
    await server.close()
    await rm(tempDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}

describe('CanvasInspector browser interaction', () => {
  let audit: InteractionAudit | undefined

  beforeAll(async () => {
    audit = await runBrowserAudit()
  }, 60_000)

  it('opens, shows history and routes selection, run, retry, cancel and close clicks', () => {
    expect(audit).toBeDefined()
    expect(audit?.inspectorOpen).toBe(true)
    expect(audit?.historyVisible).toBe(true)
    expect(audit?.closeCount).toBe(1)
    expect(audit?.runCalls).toEqual(['image-interaction'])
    expect(audit?.retryCalls).toEqual(['run-running'])
    expect(audit?.cancelCalls).toEqual(['run-running'])
    expect(audit?.selections).toEqual([
      { nodeId: 'image-interaction', runId: 'run-success', outputId: 'output-interaction' },
    ])
  })

  it('blocks duplicate async actions and renders only the typed safe error', () => {
    expect(audit?.retryDisabledWhilePending).toBe(true)
    expect(audit?.retryCallsAfterRepeatClick).toBe(1)
    expect(audit?.safeError).toContain('retry_denied')
    expect(audit?.safeError).toContain('Retry blocked safely.')
  })

  it('routes complete Composer edits and keeps Composer menus visible at minimum width', () => {
    expect(audit?.configurationPatches).toEqual({
      text: [
        { nodeId: 'text-configuration', patch: { temperature: 1.2 } },
        { nodeId: 'text-configuration', patch: { maxTokens: 512 } },
      ],
      image: [
        {
          nodeId: 'image-configuration',
          patch: {
            modelConfigId: 'image-model-constrained',
          },
        },
        { nodeId: 'image-configuration', patch: { outputFormat: 'webp' } },
      ],
      video: [
        {
          nodeId: 'video-configuration',
          patch: {
            modelConfigId: 'video-model-constrained',
          },
        },
        { nodeId: 'video-configuration', patch: { enableWebSearch: false } },
        { nodeId: 'video-configuration', patch: { watermark: true } },
        { nodeId: 'video-configuration', patch: { returnLastFrame: false } },
      ],
      audio: [
        { nodeId: 'audio-configuration', patch: { voice: 'echo' } },
        { nodeId: 'audio-configuration', patch: { speed: 2 } },
        { nodeId: 'audio-configuration', patch: { speed: null } },
      ],
    })
    expect(audit?.configurationMenuContained).toBe(true)
    expect(audit?.imageParameterPanelContained).toBe(true)
    expect(audit?.imageUploadMenuIsTopLevel).toBe(true)
    expect(audit?.videoParameterPanelContained).toBe(true)
    expect(audit?.videoSettingsUseCompactSwitches).toBe(true)
    expect(audit?.inlineVoiceVisible).toBe(true)
    expect(audit?.configurationAssetPickerCalls).toEqual([{ nodeId: 'image-configuration', mediaType: 'Image' }])
    expect(audit?.configurationComposerPreserved).toBe(true)
    expect(audit?.imageUploadPortal).toEqual({
      allSourcesVisible: true,
      clampsHorizontally: true,
      composerPreserved: true,
      flipsAbove: true,
      inputAccepts: ['image/*', 'image/*', 'image/*'],
      scrollable: true,
      uploadCalls: [
        {
          nodeId: 'image-configuration',
          mediaType: 'Image',
          libraryKind: 'local',
          files: [{ name: 'local.png', size: 5, type: 'image/png' }],
        },
        {
          nodeId: 'image-configuration',
          mediaType: 'Image',
          libraryKind: 'public_url',
          files: [{ name: 'public_url.png', size: 10, type: 'image/png' }],
        },
        {
          nodeId: 'image-configuration',
          mediaType: 'Image',
          libraryKind: 'portrait',
          files: [{ name: 'portrait.png', size: 8, type: 'image/png' }],
        },
      ],
    })
  })

  it('pins the exact selected run and artifact and restores follow-active binding', () => {
    expect(audit?.bindingChanges).toEqual([
      {
        edgeId: 'edge-binding-followed',
        binding: { mode: 'pinned', runId: 'run-binding-exact', artifactId: 'artifact-binding-exact' },
      },
      { edgeId: 'edge-binding-pinned', binding: { mode: 'follow_active' } },
    ])
  })
})
