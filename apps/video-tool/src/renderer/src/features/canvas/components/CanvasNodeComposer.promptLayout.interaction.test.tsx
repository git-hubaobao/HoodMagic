import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createServer } from 'vite'
import { beforeAll, describe, expect, it } from 'vitest'
import { prepareAuditModule } from '../../../../../test-support/prepareAuditModule'

type Rect = Readonly<{
  bottom: number
  height: number
  left: number
  right: number
  top: number
  width: number
}>

type FocusStyle = Readonly<{
  active: boolean
  boxShadow: string
  caretColor: string
  focusVisible: boolean
  color: string
  outlineColor: string
  outlineOffset: string
  outlineStyle: string
  outlineWidth: string
  backgroundColor: string
  expectedFocusRing: string
  expectedFocusBackground: string
  expectedPrimaryBackground: string
  expectedPrimaryForeground: string
}>

type ComposerAudit = Readonly<{
  bottomBar: Rect
  template: Rect
  topToolsAbsent: boolean
  materialRail: boolean
  promptFont: string
  promptLineHeight: string
  composer: Rect
  editable: Rect
  editor?: Rect
  inputBar?: Rect
  requestPixels?: Readonly<{ bounds: Rect; textBounds: Rect; visible: boolean; clipped: boolean }>
  inputToBottomGap: number
  nodeType: 'audio_generation' | 'image_generation' | 'text_generation' | 'video_generation'
  placement: string
  promptRegion: Rect
  promptRegionPresent: boolean
  style: FocusStyle
}>

type PromptLayoutAudit = Readonly<{
  nodeEscape: { protected: boolean; closed: boolean; focusRetained: boolean }
  ime: { untouched: boolean; normalEscapeCloses: boolean }
  disabledHelp: { tabFocused: boolean; wrapperReason: string; buttonReason: string; reason: string; disabled: boolean }
  sharedMedia: { image: boolean; video: boolean; runs: string[] }
  resizeText: { wide: number; narrow: number; restored: number }
  longText: {
    height: number
    scrollHeight: number
    clientHeight: number
    modelWidth: number
    modelTitle: string
    attachments: number
    sendWithinComposer: boolean
  }
  composers: Readonly<Record<'audio' | 'music' | 'image' | 'text' | 'video', ComposerAudit>>
  controls: Readonly<Record<string, FocusStyle>>
  imageParameterEscape: Readonly<{
    composerRetained: boolean
    panelClosed: boolean
    triggerFocused: boolean
  }>
  longVideo: Readonly<{
    bottomBarAfter: Rect
    bottomBarBefore: Rect
    chipCount: number
    clientHeight: number
    overflowX: string
    overflowY: string
    scrollHeight: number
    scrollTopAfter: number
    shortHeight: number
  }>
  videoZoomSizes: Readonly<Record<'half' | 'one' | 'oneHalf' | 'two', Readonly<{ height: number; width: number }>>>
}>

const appRoot = fileURLToPath(new URL('../../../../../../', import.meta.url))

const browserAuditModule = `
import { ReactFlowProvider, useReactFlow } from "@xyflow/react";
import { createPrimaryWorkflow } from "@hoodmagic/video-core";
import { createElement, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { CanvasWorkflowNodeActionsProvider } from "/src/renderer/src/components/workflow/AudioWorkflowNodes.tsx";
import { CanvasTemplateTextProvider } from "/src/renderer/src/features/templates/CanvasTemplateTextContext.tsx";
import { CanvasNodeComposer } from "/src/renderer/src/features/canvas/components/CanvasNodeComposer.tsx";
import { CanvasNodeTopTools } from "/src/renderer/src/features/canvas/components/CanvasNodeTopTools.tsx";
import "/src/renderer/src/styles/renderer.css";

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => requestAnimationFrame(resolve));
  await new Promise((resolve) => setTimeout(resolve, 0));
};

const rect = (element) => {
  const value = element.getBoundingClientRect();
  return {
    bottom: value.bottom,
    height: value.height,
    left: value.left,
    right: value.right,
    top: value.top,
    width: value.width,
  };
};

const focusStyle = (element) => {
  element.focus({ preventScroll: true });
  const style = getComputedStyle(element);
  return {
    active: document.activeElement === element,
    boxShadow: style.boxShadow,
    caretColor: style.caretColor,
    focusVisible: element.matches(":focus-visible"),
    color: style.color,
    outlineColor: style.outlineColor,
    outlineOffset: style.outlineOffset,
    outlineStyle: style.outlineStyle,
    outlineWidth: style.outlineWidth,
    backgroundColor: style.backgroundColor,
    matching: [...document.styleSheets].flatMap(sheet=>[...sheet.cssRules]).filter(rule=>rule.selectorText&&element.matches(rule.selectorText)&&rule.style.background).map(rule=>[rule.selectorText,rule.style.background]),
    expectedFocusRing: (()=>{const sample=document.createElement("div");sample.style.color="var(--focus-ring)";document.body.append(sample);const value=getComputedStyle(sample).color;sample.remove();return value})(),
    expectedFocusBackground: (()=>{const sample=document.createElement("div");sample.style.background="var(--focus-bg)";document.body.append(sample);const value=getComputedStyle(sample).backgroundColor;sample.remove();return value})(),
    expectedPrimaryBackground: (()=>{const sample=document.createElement("div");sample.style.background="var(--brand-solid)";document.body.append(sample);const value=getComputedStyle(sample).backgroundColor;sample.remove();return value})(),
    expectedPrimaryForeground: (()=>{const sample=document.createElement("div");sample.style.color="var(--brand-on-solid)";document.body.append(sample);const value=getComputedStyle(sample).color;sample.remove();return value})(),
  };
};

const findRequired = (root, selector, description) => {
  const element = root.querySelector(selector);
  if (!(element instanceof HTMLElement)) throw new Error("Missing " + description + ": " + selector);
  return element;
};

const createNodes = () => {
  const primary = createPrimaryWorkflow("prompt-layout-browser-audit", "2026-08-21T00:00:00.000Z");
  const videoSeed = primary.nodes.find((node) => node.type === "video_generation");
  if (!videoSeed) throw new Error("Video generation fixture missing.");
  return [
    {
      id: "prompt-layout-text",
      type: "text_generation",
      position: { x: 100, y: 36 },
      data: {
        label: "Text prompt layout",
        prompt: "Short text prompt",
        generationPrompt: "Short text prompt",
        documentText: "Document context",
        providerId: "text-provider",
        model: "text-model",
        modelConfigId: "text-model",
        attachments: [{kind:"markdown",inputId:"a".repeat(64),contentHash:"a".repeat(64),contentIdentity:"sha256:"+"a".repeat(64),name:"Context A.md",sizeBytes:12,characterCount:12},{kind:"markdown",inputId:"b".repeat(64),contentHash:"b".repeat(64),contentIdentity:"sha256:"+"b".repeat(64),name:"Context B.md",sizeBytes:12,characterCount:12}],
        temperature: 0.7,
        maxTokens: 512,
      },
    },
    {
      id: "prompt-layout-image",
      type: "image_generation",
      position: { x: 790, y: 36 },
      data: {
        label: "Image prompt layout",
        prompt: "Short image prompt",
        providerProfileId: "image-provider",
        modelConfigId: "image-model",
        size: "1024x1024",
        quality: "high",
        outputFormat: "png",
        count: 1,
      },
    },
    {
      ...videoSeed,
      id: "prompt-layout-video",
      position: { x: 420, y: 700 },
      data: {
        ...videoSeed.data,
        label: "Video prompt layout",
        labelMode: "custom",
        modelConfigId: "video-model",
        model: "video-model",
        prompt: "Short video prompt",
      },
    },
    {
      id: "prompt-layout-music", type: "audio_generation", position: { x: 1120, y: 240 },
      data: { label: "Music prompt layout", prompt: "Short music prompt", providerId: "audio-provider", model: "music-model", modelConfigId:"music-model", audioIntent:"music", audioContent:{lyrics:"A lyric line",instrumental:false,musicInputMode:"lyrics",modePrompts:{music:"Short music prompt"}} },
    },
    {
      id: "prompt-layout-audio",
      type: "audio_generation",
      position: { x: 1120, y: 520 },
      data: {
        label: "Audio prompt layout",
        prompt: "Short audio prompt",
        providerId: "audio-provider",
        model: "audio-model",
        voice: "alloy",
        responseFormat: "mp3",
        speed: 1,
      },
    },
  ];
};

const ViewportBridge = () => {
  const flow = useReactFlow();
  useEffect(() => {
    window.__setPromptLayoutViewport = (zoom) => flow.setViewport({ x: 0, y: 0, zoom });
    return () => {
      delete window.__setPromptLayoutViewport;
    };
  }, [flow]);
  return null;
};

const runCalls = [];
const closeCalls = [];
const Harness = () => {
  const stageRef = useRef(null);
  const topToolsRef = useRef(null);
  const [stageReady, setStageReady] = useState(false);
  useLayoutEffect(() => setStageReady(true), []);
  const [nodes, setNodes] = useState(createNodes);
  const workflow = {
    ...createPrimaryWorkflow("prompt-layout-browser-audit", "2026-08-21T00:00:00.000Z"),
    nodes,
    edges: [],
  };
  const workflowActions = {
    language: "en",
    workflow,
    mutationsDisabled: false,
    runsByNodeId: new Map(),
    runningNodeIds: new Set(),
    modifiedNodeIds: new Set(),
    textModelOptions: [
      { id: "text-model", label: "Text model with a deliberately long full name for overflow coverage", providerId: "text-provider", model: "text-model", supportsImageInput: false },
    ],
    imageModelOptions: [
      { id: "image-model", label: "Image model", providerProfileId: "image-provider", supportedSizes: ["1024x1024"], supportedQualities: ["high"], maxOutputCount: 1, supportedFormats: ["png"] },
    ],
    videoModelOptions: [
      { id: "video-model", label: "Video model", model: "video-model", supportedResolutions: ["720p"], supportedRatios: ["16:9"], durationMin: 5, durationMax: 5, allowSmartDuration: false, supportsAudio: false, supportsWebSearch: false, supportsLastFrame: false, supportsOmniReference: true, supportsFirstFrame: false, supportsFirstLastFrame: false },
    ],
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onOpenAssetPicker: () => undefined,
    onOpenContextPicker: () => undefined,
    onUpdateVideo: () => undefined,
    onUpdateImage: () => undefined,
    onUpdateText: (id, patch) => setNodes(current => current.map(node => node.id === id ? {...node, data:{...node.data, ...patch}} : node)),
    onUpdateAudio: () => undefined,
    onRunNode: (id) => runCalls.push(id),
    getRunDisabledReason: (id) => id === "prompt-layout-music" ? "Set missing music parameters" : undefined,
  };
  const audioActions = {
    views: new Map(),
    enabled: true,
    modelOptions: [
      { id:"music-model",label:"Music model",providerId:"audio-provider",model:"music-model",audioIntent:"music",supportsLyrics:true,parameterSchemaId:"music-schema",parameterControls:[],legacyDisplayBindings:[],creation:{promptMax:2000,lyricsMax:3500,musicInputModes:["description","lyrics"],supportsInstrumental:true}},
      { id: "audio-model", label: "Audio model", providerId: "audio-provider", model: "audio-model", voices: ["alloy"], formats: ["mp3"], supportsSpeed: true, speedMin: 0.5, speedMax: 2 },
    ],
    onUpdate: () => undefined,
    onCancel: () => undefined,
    onRetry: () => undefined,
  };
  const api = {
    createTextLibraryItem: async () => ({ duplicate: false, item: { id: "text-item", title: "Text", excerpt: "Text", format: "text/markdown", characterCount: 4, byteCount: 4, createdAt: "2026-08-21T00:00:00.000Z", updatedAt: "2026-08-21T00:00:00.000Z", contentHash: "hash" } }),
    exportTextDocument: async () => ({ cancelled: false }),
  };
  return createElement(
    CanvasWorkflowNodeActionsProvider,
    { value: { audio: audioActions, workflow: workflowActions } },
    createElement(
      "div",
      { className: "canvas-workbench", style: { display: "block", height: "900px", minHeight: "900px", overflow: "hidden", position: "relative", width: "1800px" } },
      createElement(
        "div",
        { id: "prompt-layout-stage", ref: stageRef, style: { height: "900px", position: "relative", width: "1800px" } },
        createElement(ViewportBridge),
        stageReady ? [
          ...nodes.map((node) => createElement(CanvasNodeComposer, {
            api,
            focusPrimaryControl: false,
            key: node.id,
            node,
            onClose: () => closeCalls.push(node.id),
            onError: () => undefined,
            onTextLibraryChanged: async () => undefined,
            onToast: () => undefined,
            stageRef,
          })),
          createElement(CanvasNodeTopTools, {
            key: "prompt-layout-top-tools",
            node: nodes.find((node) => node.type === "image_generation"),
            position: { left: 790, placement: "top", top: 12 },
            repositionToken: "prompt-layout",
            stageSize: { height: 900, width: 1800 },
            topToolsRef,
          }),
        ] : null,
      ),
    ),
  );
};

window.__runCanvasNodeComposerPromptLayoutAudit = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  flushSync(() => root.render(createElement(CanvasTemplateTextProvider, {value:{open:()=>{},readWorkflow:()=>null}}, createElement(ReactFlowProvider, null, createElement(Harness)))));
  await settle();
  await settle();

  const controlSelectors = {
    model: ".workflow-compact-control .select-menu-button",
    parameters: '[aria-label="Text prompt layout composer"] button[aria-label="Text settings"]',
    run: '.media-composer__send',
    upload: ".canvas-node-top-tools .workflow-node-upload-trigger",
    videoMention: ".media-composer__model button",
  };
  const focusTargets = {
    musicPrompt: findRequired(document, '[aria-label="Music prompt layout composer"] .canvas-music-description textarea', "music prompt focus target"),
    audioPrompt: findRequired(document, '[aria-label="Audio prompt layout composer"] textarea', "audio prompt focus target"),
    imagePrompt: findRequired(document, '[aria-label="Image prompt layout composer"] textarea', "image prompt focus target"),
    textPrompt: findRequired(document, '[aria-label="Text prompt layout composer"] textarea', "text prompt focus target"),
    videoPrompt: findRequired(document, '[aria-label="Video prompt layout composer"] [contenteditable="true"]', "video prompt focus target"),
    ...Object.fromEntries(Object.entries(controlSelectors).map(([name, selector]) => [name, findRequired(document, selector, name + " focus target")])),
  };
  for (const [name, element] of Object.entries(focusTargets))
    element.setAttribute("data-prompt-layout-focus-target", name);
  window.__promptLayoutPseudoReady = true;
  await new Promise((resolve) => {
    window.__continuePromptLayoutAudit = resolve;
  });

  const readComposer = (label, nodeType) => {
    const composer = findRequired(document, '[aria-label="' + label + ' composer"]', label + " Composer");
    const editable = nodeType === "video_generation"
      ? findRequired(composer, '[contenteditable="true"]', label + " contentEditable surface")
      : findRequired(composer, ".media-composer__prompt textarea, .canvas-music-description textarea", label + " textarea");
    const promptRegion = composer.querySelector(".canvas-node-composer__prompt-region");
    const editor = nodeType === "video_generation"
      ? findRequired(composer, ".video-prompt-mention-editor", label + " mention editor")
      : null;
    const bottomBar = findRequired(composer, ".canvas-node-composer__bottom-bar, .media-composer__toolbar", label + " bottom bar");
    const editableRect = rect(editable);
    const bottomRect = rect(bottomBar);
    const pixels = composer.querySelector(".image-request-pixels");
    const pixelStyle = pixels ? getComputedStyle(pixels) : null;
    const pixelText = pixels?.querySelector("strong") ?? pixels;
    const footerRect = pixels ? rect(pixels) : bottomRect;
    return {
      bottomBar: bottomRect,
      template: rect(findRequired(composer, ".media-composer__toolbar .template-text-trigger", "bottom prompt template entry")),
      topToolsAbsent: !composer.querySelector(".canvas-node-composer__close, .canvas-node-composer__template-tools"),
      materialRail: Boolean(composer.querySelector(".media-composer__references")),
      promptFont: getComputedStyle(editable).fontSize,
      promptLineHeight: getComputedStyle(editable).lineHeight,
      composer: rect(composer),
      editable: editableRect,
      ...(editor ? { editor: rect(editor) } : {}),
      ...(composer.querySelector(".canvas-node-composer__input-bar") ? { inputBar: rect(composer.querySelector(".canvas-node-composer__input-bar")) } : {}),
      ...(pixels ? {requestPixels:{bounds:rect(pixels),textBounds:rect(pixelText),visible: pixels.getClientRects().length > 0 && pixelStyle.display !== "none" && pixelStyle.visibility !== "hidden" && Number(pixelStyle.opacity) > 0,clipped:pixels.scrollWidth > pixels.clientWidth + 1 || pixels.scrollHeight > pixels.clientHeight + 1}} : {}),
      inputToBottomGap: footerRect.top - Math.max(editableRect.bottom, ...[...composer.querySelectorAll(".audio-creation-editor, .audio-music-actions")].map(element => rect(element).bottom)),
      nodeType,
      placement: composer.getAttribute("data-placement") || "",
      promptRegion: rect(promptRegion || editable),
      promptRegionPresent: promptRegion instanceof HTMLElement,
      style: focusStyle(editable),
    };
  };

  const composers = {
    text: readComposer("Text prompt layout", "text_generation"),
    image: readComposer("Image prompt layout", "image_generation"),
    video: readComposer("Video prompt layout", "video_generation"),
    audio: readComposer("Audio prompt layout", "audio_generation"),
    music: readComposer("Music prompt layout", "audio_generation"),
  };

  const controls = {};
  for (const [name, selector] of Object.entries(controlSelectors)) {
    const control = findRequired(document, selector, name + " focus control");
    control.focus({preventScroll:true});
    await new Promise(resolve=>setTimeout(resolve,180));
    controls[name] = focusStyle(control);
  }

  const imageComposerForEscape = findRequired(document, '[aria-label="Image prompt layout composer"]', "image Composer for parameter Escape");
  const imageParameterTrigger = findRequired(
    imageComposerForEscape,
    '.image-parameter-picker__trigger',
    "image parameter trigger",
  );
  imageParameterTrigger.click();
  await settle();
  const imageParameterPanel = findRequired(
    document,
    '.image-parameter-picker__popover',
    "image parameter panel",
  );
  imageParameterPanel.focus();
  imageParameterPanel.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await settle();
  const imageParameterEscape = {
    composerRetained: document.body.contains(imageComposerForEscape),
    panelClosed: !document.querySelector('.image-parameter-picker__popover'),
    triggerFocused: document.activeElement === imageParameterTrigger,
  };

  const sharedMedia = {image:false,video:false,runs:runCalls};
  for (const family of ["image","video"]) {
    const item=findRequired(document,'[aria-label="'+(family==='image'?'Image':'Video')+' prompt layout composer"]',family);
    sharedMedia[family]=Boolean(item.querySelector('.media-composer__content') && item.querySelector('.media-composer__toolbar') && item.querySelector('.media-composer__model') && !item.querySelector('.canvas-node-composer__footer'));
    findRequired(item,'.media-composer__send',family+' shared send').click();
    await settle();
  }

  const videoComposer = findRequired(document, '[aria-label="Video prompt layout composer"]', "video Composer");
  const videoSurface = findRequired(videoComposer, '[contenteditable="true"]', "video prompt surface");
  videoSurface.replaceChildren(document.createTextNode("Short video prompt"));
  const shortHeight = rect(videoSurface).height;
  const makeChip = (index) => {
    const chip = document.createElement("button");
    chip.className = "prompt-mention-chip video-prompt-mention-editor__chip";
    chip.contentEditable = "false";
    chip.disabled = true;
    chip.textContent = "@Image " + String(index);
    return chip;
  };
  videoSurface.append(" ", makeChip(1), " ", makeChip(2), " ", makeChip(3));
  const chipCount = videoSurface.querySelectorAll(".video-prompt-mention-editor__chip").length;
  const bottomBarBefore = rect(findRequired(videoComposer, ".canvas-node-composer__bottom-bar, .media-composer__toolbar", "video bottom bar"));
  videoSurface.textContent = Array.from({ length: 80 }, (_value, index) => "Long prompt line " + String(index + 1)).join("\\n");
  await settle();
  videoSurface.scrollTop = videoSurface.scrollHeight;
  const longVideo = {
    bottomBarAfter: rect(findRequired(videoComposer, ".canvas-node-composer__bottom-bar, .media-composer__toolbar", "video bottom bar after long text")),
    bottomBarBefore,
    chipCount,
    clientHeight: videoSurface.clientHeight,
    overflowX: getComputedStyle(videoSurface).overflowX,
    overflowY: getComputedStyle(videoSurface).overflowY,
    scrollHeight: videoSurface.scrollHeight,
    scrollTopAfter: videoSurface.scrollTop,
    shortHeight,
  };

  const textComposer = findRequired(document, '[aria-label="Text prompt layout composer"]', 'text composer');
  const textPrompt = findRequired(textComposer, 'textarea', 'text prompt');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textPrompt, Array.from({length:80}, (_, index) => '中文长提示词第 ' + index + ' 行').join('\\n'));
  textPrompt.dispatchEvent(new Event('input', {bubbles:true}));
  await settle();
  const textModel = findRequired(textComposer, '.media-composer__model button', 'text model');
  const textSubmit = findRequired(textComposer, '.media-composer__submit', 'text submit');
  const materialStack=findRequired(textComposer,'.composer-material-stack__trigger','Unified text materials');
  if(!materialStack.title.includes('Context A.md')||!materialStack.title.includes('Context B.md'))throw Error('Unified text stack lost the actual document names');
  const longText = {height:rect(textPrompt).height, clientHeight:textPrompt.clientHeight, scrollHeight:textPrompt.scrollHeight, modelWidth:rect(textModel).width, modelTitle:textModel.title, attachments:Number(textComposer.querySelector('.composer-material-stack__count').textContent), sendWithinComposer:rect(textSubmit).bottom <= rect(textComposer).bottom + 1};

  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(textPrompt, '中文提示词自动换行测量 '.repeat(16));
  textPrompt.dispatchEvent(new Event('input', {bubbles:true}));
  await settle();
  const resizeText = {wide:rect(textPrompt).height};
  textComposer.style.width = '360px';
  await settle(); await settle();
  resizeText.narrow = rect(textPrompt).height;
  textComposer.style.width = '700px';
  await settle(); await settle();
  resizeText.restored = rect(textPrompt).height;

  const readVideoSize = () => {
    const value = rect(findRequired(document, '[aria-label="Video prompt layout composer"]', "video Composer"));
    return { height: value.height, width: value.width };
  };
  const setViewport = window.__setPromptLayoutViewport;
  if (typeof setViewport !== "function") throw new Error("Canvas viewport bridge was not initialized.");
  await setViewport(0.5);
  await settle();
  const half = readVideoSize();
  await setViewport(1);
  await settle();
  const one = readVideoSize();
  await setViewport(1.5);
  await settle();
  const oneHalf = readVideoSize();
  await setViewport(2);
  await settle();
  const two = readVideoSize();

  const beforeImeCloses = closeCalls.length, beforeImeRuns = runCalls.length;
  for (const input of [{key:"Escape",keyCode:229},{key:"Escape",isComposing:true},{key:"Enter",ctrlKey:true,keyCode:229},{key:"Enter",ctrlKey:true,isComposing:true}]) {
    textPrompt.dispatchEvent(new KeyboardEvent("keydown",{...input,bubbles:true,cancelable:true}));
  }
  const ime = {untouched:closeCalls.length===beforeImeCloses && runCalls.length===beforeImeRuns};
  textPrompt.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}));
  ime.normalEscapeCloses = closeCalls.length===beforeImeCloses+1;
  const owningNode = document.createElement('div');owningNode.className='react-flow__node';owningNode.dataset.id='prompt-layout-text';owningNode.tabIndex=0;
  document.getElementById('prompt-layout-stage').append(owningNode);owningNode.focus();
  const nodeBefore=closeCalls.length;
  const dispatchEscape=(target,extra={})=>target.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true,...extra}));
  dispatchEscape(owningNode,{keyCode:229});dispatchEscape(owningNode,{isComposing:true});
  const prevent=event=>event.preventDefault();owningNode.addEventListener('keydown',prevent);dispatchEscape(owningNode);owningNode.removeEventListener('keydown',prevent);
  const titleInput=document.createElement('input');owningNode.append(titleInput);titleInput.focus();dispatchEscape(titleInput);titleInput.remove();owningNode.focus();
  const nestedDialog=document.createElement('div');nestedDialog.setAttribute('role','dialog');nestedDialog.textContent='Nested dialog';document.body.append(nestedDialog);dispatchEscape(owningNode);nestedDialog.remove();
  const popup=document.createElement('div');popup.dataset.canvasComposerPortal='true';popup.textContent='Nested composer popup';document.body.append(popup);dispatchEscape(owningNode);popup.remove();
  const nodeEscape={protected:closeCalls.length===nodeBefore};
  dispatchEscape(owningNode);nodeEscape.closed=closeCalls.length===nodeBefore+1;nodeEscape.focusRetained=document.activeElement===owningNode;owningNode.remove();
  const disabledButton = findRequired(document,'[aria-label="Music prompt layout composer"] .media-composer__send','disabled submit');
  const disabledWrapper = disabledButton.parentElement;
  const sentinel = document.createElement('button');sentinel.textContent='Before disabled help';disabledWrapper.before(sentinel);sentinel.focus();
  window.__disabledHelpReady = true;
  await new Promise(resolve=>{window.__continueDisabledHelp=resolve;});
  const disabledHelp = {tabFocused:document.activeElement===disabledWrapper,wrapperReason:disabledWrapper.getAttribute('aria-describedby'),buttonReason:disabledButton.getAttribute('aria-describedby'),reason:document.getElementById(disabledWrapper.getAttribute('aria-describedby'))?.textContent,disabled:disabledButton.disabled};
  sentinel.remove();
  root.unmount();
  host.remove();
  return { composers, controls, ime, nodeEscape, disabledHelp, imageParameterEscape, longVideo, longText, resizeText, sharedMedia, videoZoomSizes: { half, one, oneHalf, two } };
};
`

const runBrowserAudit = async (): Promise<PromptLayoutAudit> => {
  const moduleId = 'virtual:hoodmagic-canvas-node-composer-prompt-layout-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const temporaryRoot = join(appRoot, '..', '..', 'tmp', 'renderer-tests')
  await mkdir(temporaryRoot, { recursive: true })
  const temporaryDirectory = await mkdtemp(join(temporaryRoot, 'canvas-node-composer-prompt-layout-'))
  const mainPath = join(temporaryDirectory, 'main.cjs')
  const userDataPath = join(temporaryDirectory, 'user-data')
  const server = await createServer({
    cacheDir: join(temporaryDirectory, 'vite-cache'),
    configFile: false,
    logLevel: 'silent',
    resolve: { dedupe: ['react', 'react-dom'] },
    optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime'] },
    plugins: [
      {
        name: 'hoodmagic-canvas-node-composer-prompt-layout-audit',
        enforce: 'pre',
        handleHotUpdate() { return [] },
        resolveId: (id) => (id === moduleId ? resolvedModuleId : undefined),
        load: (id) => (id === resolvedModuleId ? browserAuditModule : undefined),
        configureServer: (devServer) => {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__canvas-node-composer-prompt-layout-audit') {
              next()
              return
            }
            try {
              const html = await devServer.transformIndexHtml(
                request.url ?? '/__canvas-node-composer-prompt-layout-audit',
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
    root: appRoot,
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  const mainSource = `
const { app, BrowserWindow } = require("electron");
app.commandLine.appendSwitch("use-angle", "warp");
app.setPath("userData", process.env.HOODMAGIC_COMPOSER_PROMPT_LAYOUT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ height: 980, show: true, width: 1900 });
  const diagnostics = [];
  window.webContents.on("console-message", (details) => diagnostics.push(details.message));
  await window.loadURL(process.env.HOODMAGIC_COMPOSER_PROMPT_LAYOUT_URL);
  window.focus();
  window.webContents.focus();
  window.webContents.sendInputEvent({type:"keyDown",keyCode:"Tab"});
  let ready = "undefined";
  for (let attempt = 0; attempt < 240; attempt += 1) {
    ready = await window.webContents.executeJavaScript("typeof window.__runCanvasNodeComposerPromptLayoutAudit", true);
    if (ready === "function") break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (ready !== "function") throw new Error("Canvas node Composer prompt-layout audit did not initialize: " + diagnostics.join(" | "));
  const audit = window.webContents.executeJavaScript("window.__runCanvasNodeComposerPromptLayoutAudit()", true);
  let pseudoReady = false;
  for (let attempt = 0; attempt < 200; attempt += 1) {
    pseudoReady = await window.webContents.executeJavaScript("window.__promptLayoutPseudoReady === true", true);
    if (pseudoReady) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  if (!pseudoReady) throw new Error("Canvas node Composer prompt-layout audit did not reach pseudo-state setup: " + diagnostics.join(" | "));
  const cdp = window.webContents.debugger;
  cdp.attach("1.3");
  try {
    await cdp.sendCommand("DOM.enable");
    await cdp.sendCommand("CSS.enable");
    const documentRoot = await cdp.sendCommand("DOM.getDocument");
    for (const name of ["musicPrompt", "audioPrompt", "imagePrompt", "textPrompt", "videoPrompt", "model", "parameters", "run", "upload", "videoMention"]) {
      const target = await cdp.sendCommand("DOM.querySelector", { nodeId: documentRoot.root.nodeId, selector: '[data-prompt-layout-focus-target="' + name + '"]' });
      if (!target.nodeId) throw new Error("Canvas node Composer focus target missing: " + name);
      await cdp.sendCommand("CSS.forcePseudoState", { nodeId: target.nodeId, forcedPseudoClasses: ["focus", "focus-visible"] });
    }
  } finally {
    window.webContents.executeJavaScript("window.__continuePromptLayoutAudit?.()", true);
  }
  for (let attempt=0;attempt<240;attempt++) {
    if(await window.webContents.executeJavaScript("window.__disabledHelpReady === true",true)) break;
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  window.webContents.sendInputEvent({type:"keyDown",keyCode:"Tab"});
  window.webContents.sendInputEvent({type:"keyUp",keyCode:"Tab"});
  await new Promise(resolve=>setTimeout(resolve,80));
  await window.webContents.executeJavaScript("window.__continueDisabledHelp?.()",true);
  const result = await audit;
  if (cdp.isAttached()) cdp.detach();
  process.stdout.write("HOODMAGIC_CANVAS_NODE_COMPOSER_PROMPT_LAYOUT_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => { process.stderr.write(String(error?.stack ?? error) + "\\n"); app.exit(1); });
`
  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    await prepareAuditModule(server, `/@id/${moduleId}`, Date.now() + 30_000)
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string')
      throw new Error('Canvas Composer prompt-layout audit port unavailable.')
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: appRoot,
        env: {
          ...process.env,
          HOODMAGIC_COMPOSER_PROMPT_LAYOUT_URL: `http://127.0.0.1:${address.port}/__canvas-node-composer-prompt-layout-audit`,
          HOODMAGIC_COMPOSER_PROMPT_LAYOUT_USER_DATA: userDataPath,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error(`Canvas Composer prompt-layout audit timed out: ${stderr}`))
      }, 45_000)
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
        else reject(new Error(`Canvas Composer prompt-layout audit exited ${String(code)}: ${stderr}`))
      })
    })
    const marker = 'HOODMAGIC_CANVAS_NODE_COMPOSER_PROMPT_LAYOUT_AUDIT:'
    const line = output.split(/\r?\n/u).find((candidate) => candidate.startsWith(marker))
    if (!line) throw new Error(`Canvas Composer prompt-layout audit result missing: ${output}`)
    return JSON.parse(line.slice(marker.length)) as PromptLayoutAudit
  } finally {
    await server.close()
    await rm(temporaryDirectory, { force: true, maxRetries: 10, recursive: true, retryDelay: 100 })
  }
}

describe('CanvasNodeComposer prompt focus and space browser interaction', () => {
  let audit: PromptLayoutAudit

  beforeAll(async () => {
    audit = await runBrowserAudit()
  }, 75_000)

  it('shares media structure and routes its sole send action to the existing Canvas run controller', () => {
    expect(audit.sharedMedia.image).toBe(true)
    expect(audit.sharedMedia.video).toBe(true)
    expect(audit.sharedMedia.runs).toEqual(['prompt-layout-image', 'prompt-layout-video'])
  })

  it('closes from the owning focused node after single-click activation while respecting edit and popup Escape priority', () => {
    expect(audit.nodeEscape.protected).toBe(true)
    expect(audit.nodeEscape.closed).toBe(true)
    expect(audit.nodeEscape.focusRetained).toBe(true)
  })

  it('does not close or generate for composing or legacy IME 229 events while ordinary Escape closes', () => {
    expect(audit.ime.untouched).toBe(true)
    expect(audit.ime.normalEscapeCloses).toBe(true)
  })

  it('reaches disabled submit help with native Tab and connects both controls to the actual reason', () => {
    expect(audit.disabledHelp.tabFocused).toBe(true)
    expect(audit.disabledHelp.disabled).toBe(true)
    expect(audit.disabledHelp.wrapperReason).toBeTruthy()
    expect(audit.disabledHelp.buttonReason).toBe(audit.disabledHelp.wrapperReason)
    expect(audit.disabledHelp.reason).toBe('Set missing music parameters')
  })

  it('remeasures the Canvas textarea on available width changes without editing its value', () => {
    expect(audit.resizeText.narrow).toBeGreaterThan(audit.resizeText.wide)
    expect(audit.resizeText.narrow).toBeLessThanOrEqual(160)
    expect(audit.resizeText.restored).toBe(audit.resizeText.wide)
  })

  it('bounds long Chinese text with multiple documents and preserves the full long model label', () => {
    expect(audit.longText.height).toBeLessThanOrEqual(160)
    expect(audit.longText.scrollHeight).toBeGreaterThan(audit.longText.clientHeight)
    expect(audit.longText.modelWidth).toBeLessThanOrEqual(144)
    expect(audit.longText.modelTitle).toContain('deliberately long full name')
    expect(audit.longText.attachments).toBe(2)
    expect(audit.longText.sendWithinComposer).toBe(true)
  })

  it('uses a real prompt region and fills the Composer space for all generator types', () => {
    for (const composer of Object.values(audit.composers)) {
      expect(composer.composer.width, JSON.stringify(composer)).toBe(700)
      expect(composer.promptRegionPresent, JSON.stringify(composer)).toBe(true)
      expect(composer.promptRegion.top, JSON.stringify(composer)).toBeGreaterThanOrEqual(composer.composer.top)
      expect(composer.editable.bottom, JSON.stringify(composer)).toBeLessThanOrEqual(composer.bottomBar.top + 0.5)
      expect(composer.inputToBottomGap, JSON.stringify(composer)).toBeLessThanOrEqual(12)
      expect(composer.editable.right, JSON.stringify(composer)).toBeLessThanOrEqual(composer.composer.right + 0.5)
    }
  })

  it('removes top controls and places all five template entries after parameters in the wrapping bottom toolbar', () => {
    for (const composer of Object.values(audit.composers)) {
      expect(composer.topToolsAbsent).toBe(true)
      expect(composer.template.top).toBeGreaterThanOrEqual(composer.bottomBar.top)
      expect(composer.template.bottom).toBeLessThanOrEqual(composer.bottomBar.bottom)
      expect(composer.editable.height).toBeGreaterThanOrEqual(72)
      expect(composer.promptFont).toBe('14px')
      expect(composer.promptLineHeight).toBe('22px')
    }
  })

  it('keeps the original prompt and bottom controls adjacent without a technical pixel row', () => {
    expect(audit.composers.image.materialRail).toBe(true)
    const image = audit.composers.image
    expect(image.requestPixels, JSON.stringify(image)).toBeUndefined()
    expect(image.editable.bottom).toBeLessThanOrEqual(image.bottomBar.top + 0.5)
    expect(image.bottomBar.right).toBeLessThanOrEqual(image.composer.right + 0.5)
  })

  it('passes the video flex height through the mention editor to its contentEditable surface', () => {
    const video = audit.composers.video
    expect(video.editor, JSON.stringify(video)).toBeDefined()
    expect((video.editor?.height ?? 0) >= 64, JSON.stringify(video)).toBe(true)
    expect(video.editable.height + 0.5, JSON.stringify(video)).toBeGreaterThanOrEqual((video.editor?.height ?? 0) - 12)
  })

  it('removes focus rectangles only from all five prompt inputs while retaining a caret', () => {
    for (const composer of Object.values(audit.composers)) {
      expect(composer.style.active, JSON.stringify(composer)).toBe(true)
      expect(composer.style.focusVisible, JSON.stringify(composer)).toBe(true)
      expect(
        composer.style.outlineStyle === 'none' || composer.style.outlineWidth === '0px',
        JSON.stringify(composer),
      ).toBe(true)
      expect(composer.style.boxShadow, JSON.stringify(composer)).toBe('none')
      expect(composer.style.caretColor, JSON.stringify(composer)).not.toBe('auto')
    }
  })

  it('retains keyboard focus feedback for Composer controls outside the prompt input', () => {
    for (const [control, style] of Object.entries(audit.controls)) {
      expect(style.active, `${control}: ${JSON.stringify(style)}`).toBe(true)
      expect(style.focusVisible, `${control}: ${JSON.stringify(style)}`).toBe(true)
      if (control === 'run') {
        expect(style.outlineStyle, JSON.stringify(style)).toBe('solid')
        expect(style.outlineWidth, JSON.stringify(style)).toBe('2px')
        expect(style.outlineOffset, JSON.stringify(style)).toBe('2px')
        expect(style.outlineColor, JSON.stringify(style)).toBe(style.expectedFocusRing)
        expect(style.backgroundColor, JSON.stringify(style)).toBe(style.expectedPrimaryBackground)
        expect(style.color, JSON.stringify(style)).toBe(style.expectedPrimaryForeground)
      } else {
        expect(style.outlineWidth, `${control}: ${JSON.stringify(style)}`).toBe('2px')
        expect(style.backgroundColor, `${control}: ${JSON.stringify(style)}`).toBe(style.expectedFocusBackground)
      }
    }
  })

  it('lets an open parameter panel consume Escape before the Canvas Composer and restores its trigger focus', () => {
    expect(audit.imageParameterEscape.composerRetained, JSON.stringify(audit.imageParameterEscape)).toBe(true)
    expect(audit.imageParameterEscape.panelClosed, JSON.stringify(audit.imageParameterEscape)).toBe(true)
    expect(audit.imageParameterEscape.triggerFocused, JSON.stringify(audit.imageParameterEscape)).toBe(true)
  })

  it('allows bounded natural prompt growth then scrolls while retaining reachable send controls', () => {
    const longVideo = audit.longVideo
    expect(longVideo.chipCount, JSON.stringify(longVideo)).toBe(3)
    expect(longVideo.overflowX, JSON.stringify(longVideo)).toBe('hidden')
    expect(longVideo.overflowY, JSON.stringify(longVideo)).toBe('auto')
    expect(longVideo.scrollHeight > longVideo.clientHeight, JSON.stringify(longVideo)).toBe(true)
    expect(longVideo.scrollTopAfter > 0, JSON.stringify(longVideo)).toBe(true)
    expect(longVideo.clientHeight, JSON.stringify(longVideo)).toBeLessThanOrEqual(160)
    expect(longVideo.bottomBarAfter.top - longVideo.bottomBarBefore.top, JSON.stringify(longVideo)).toBeLessThanOrEqual(
      160 - longVideo.shortHeight,
    )
    expect(longVideo.bottomBarAfter.bottom, JSON.stringify(longVideo)).toBeLessThanOrEqual(900)
    expect(longVideo.bottomBarAfter.height, JSON.stringify(longVideo)).toBeCloseTo(longVideo.bottomBarBefore.height, 1)
  })

  it('keeps Composer screen dimensions fixed across 50%, 100%, and 200% canvas zoom and supports top/bottom placement', () => {
    expect(audit.composers.text.placement, JSON.stringify(audit.composers.text)).toBe('bottom')
    expect(audit.composers.video.placement, JSON.stringify(audit.composers.video)).toBe('top')
    expect(audit.videoZoomSizes.half).toEqual(audit.videoZoomSizes.one)
    expect(audit.videoZoomSizes.oneHalf).toEqual(audit.videoZoomSizes.one)
    expect(audit.videoZoomSizes.two).toEqual(audit.videoZoomSizes.one)
  })
})
