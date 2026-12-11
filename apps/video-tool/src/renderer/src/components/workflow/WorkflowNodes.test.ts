import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  WorkflowAudioAssetNode,
  WorkflowAudioGenerationNode,
  WorkflowDocument,
  WorkflowImageGenerationNode,
  WorkflowNodeRun,
  WorkflowPromptNode,
  WorkflowTextGenerationNode,
  WorkflowVideoAssetNode,
  WorkflowVideoGenerationNode,
  WorkflowVideoNodeRun,
  WorkflowVideoResultNode,
} from '@hoodmagic/video-core'
import { createPrimaryWorkflow, encodeWorkflowAssetMention } from '@hoodmagic/video-core'
import { type ComponentType, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('@xyflow/react', async () => {
  const { createElement: createMockElement } = await import('react')
  return {
    Handle: ({ position, type, ...props }: Record<string, unknown>) =>
      createMockElement('span', {
        ...props,
        'data-position': position,
        'data-type': type,
      }),
    Position: { Left: 'left', Right: 'right' },
    useUpdateNodeInternals: () => () => undefined,
  }
})

import { getPromptMentionCandidates } from '../../workflow/promptMentionModel'
import { AudioGenerationWorkflowNode, AudioWorkflowNodeActionsProvider } from './AudioWorkflowNodes'
import * as promptEditorModel from './PromptMentionEditor'
import { TextGenerationWorkflowNode } from './TextGenerationWorkflowNode'
import * as workflowNodes from './WorkflowNodes'
import {
  ImageGenerationWorkflowNode,
  PromptWorkflowNode,
  reportWorkflowArtifactPreviewError,
  VideoGenerationWorkflowNode,
  VideoResultWorkflowNode,
  type WorkflowNodeActions,
  WorkflowNodeActionsProvider,
} from './WorkflowNodes'

type BrowserMentionAudit = Readonly<{
  deletion: ReadonlyArray<
    Readonly<{
      direction: 'forward' | 'reverse'
      key: 'Backspace' | 'Delete'
      anchorOffset: number
      focusOffset: number
      rangeStartOffset: number
      rangeEndOffset: number
      defaultPrevented: boolean
      dispatchResult: boolean
      changedValue: string | null
    }>
  >
  serialization: Readonly<{
    mixed: string | null
    unterminated: string | null
  }>
  queryPersistence: Readonly<{
    changedValue: string | null
    afterInputExpanded: string | null
    afterInputListbox: boolean
    afterKeyupExpanded: string | null
    afterKeyupListbox: boolean
  }>
  controlledQueryPersistence: Readonly<{
    changedValue: string | null
    surfaceRebuilt: boolean
    afterEffectsCaretOffset: number | null
    afterEffectsExpanded: string | null
    afterEffectsListbox: boolean
  }>
  selectionKeyupPersistence: Readonly<{
    changedValue: string | null
    afterInputExpanded: string | null
    afterInputListbox: boolean
    selectedAssetId: string | null
    selectedValue: string | null
    keydownDefaultPrevented: boolean
    afterKeydownExpanded: string | null
    afterKeydownListbox: boolean
    afterKeyupExpanded: string | null
    afterKeyupListbox: boolean
  }>
  inputEvents: Readonly<{
    compositionBeforeEnd: string | null
    compositionAfterEnd: string | null
    compositionAfterTrailingInput: string | null
    compositionChangeCount: number
    pastedValue: string | null
    pasteDefaultPrevented: boolean
    paragraphValue: string | null
    paragraphDefaultPrevented: boolean
    lineBreakValue: string | null
    lineBreakDefaultPrevented: boolean
  }>
  keyboardNavigation: Readonly<{
    initialActiveOption: string | null
    afterArrowUp: string | null
    afterArrowDown: string | null
    arrowUpDefaultPrevented: boolean
    arrowDownDefaultPrevented: boolean
    escapeDefaultPrevented: boolean
    afterEscapeExpanded: string | null
    afterEscapeListbox: boolean
    afterEscapeKeyupExpanded: string | null
    afterEscapeKeyupListbox: boolean
  }>
}>

const browserMentionAuditModule = `
import { createElement, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { encodeWorkflowAssetMention } from "@hoodmagic/video-core";
import { PromptMentionEditor } from "/src/renderer/src/components/workflow/PromptMentionEditor.tsx";

const candidates = [
  {

    assetId: "asset-a",
    assetNodeId: "image-a",
    imageNodeId: "image-a",
    mediaType: "Image",
    targetHandle: "referenceImages",
    connected: true,
    name: "Alice",
    thumbnailUrl: "https://example.com/alice.png",
    consumerCount: 1,
    consumerReferences: [
      { videoNodeId: "video-1", edgeId: "edge-a", referenceNumber: 1 },
    ],
  },
  {
    assetId: "asset-b",
    assetNodeId: "image-b",
    imageNodeId: "image-b",
    mediaType: "Image",
    targetHandle: "referenceImages",
    connected: true,
    name: "Bob",
    thumbnailUrl: "https://example.com/bob.png",
    consumerCount: 1,
    consumerReferences: [
      { videoNodeId: "video-1", edgeId: "edge-b", referenceNumber: 2 },
    ],
  },
];

const mountEditor = (value) => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let changedValue = null;
  const changedValues = [];
  flushSync(() => {
    root.render(createElement(PromptMentionEditor, {
      value,
      candidates,
      language: "en",
      ariaLabel: "Prompt",
      placeholder: "Describe the shot",
      hasDownstreamConsumers: true,
      onChange: (nextValue) => {
        changedValue = nextValue;
        changedValues.push(nextValue);
      },
      onMentionSelect: () => true,
    }));
  });
  return {
    host,
    root,
    changedValue: () => changedValue,
    changedValues: () => [...changedValues],
  };
};

const unmountEditor = ({ host, root }) => {
  window.getSelection()?.removeAllRanges();
  flushSync(() => root.unmount());
  host.remove();
};

const runDeletion = (direction, key) => {

  const marker = encodeWorkflowAssetMention("asset-a");
  const mounted = mountEditor("A" + marker + "B");
  try {
    const surface = mounted.host.querySelector(".prompt-mention-editor-surface");
    const chipText = mounted.host.querySelector(".prompt-mention-chip-copy > span")?.firstChild;
    if (!(surface instanceof HTMLElement) || !(chipText instanceof Text)) {
      throw new Error("Mention editor did not render an editable surface and chip text.");
    }

    const range = document.createRange();
    range.setStart(chipText, 1);
    range.setEnd(chipText, 3);
    const selection = window.getSelection();
    if (!selection) {
      throw new Error("Selection API is unavailable.");
    }
    selection.removeAllRanges();
    selection.addRange(range);
    if (direction === "reverse") {
      selection.collapse(chipText, 3);
      selection.extend(chipText, 1);
    }
    const orderedRange = selection.getRangeAt(0);
    const event = new KeyboardEvent("keydown", {
      key,
      bubbles: true,
      cancelable: true,
    });
    const dispatchResult = surface.dispatchEvent(event);
    return {
      direction,
      key,
      anchorOffset: selection.anchorOffset,
      focusOffset: selection.focusOffset,
      rangeStartOffset: orderedRange.startOffset,
      rangeEndOffset: orderedRange.endOffset,
      defaultPrevented: event.defaultPrevented,
      dispatchResult,
      changedValue: mounted.changedValue(),
    };
  } finally {
    unmountEditor(mounted);
  }
};

const runSerialization = (value) => {
  const mounted = mountEditor(value);
  try {
    const surface = mounted.host.querySelector(".prompt-mention-editor-surface");
    if (!(surface instanceof HTMLElement)) {
      throw new Error("Mention editor did not render an editable surface.");
    }
    const trailingText = [...surface.childNodes]
      .reverse()
      .find((node) => node.nodeType === Node.TEXT_NODE);
    if (!(trailingText instanceof Text)) {
      throw new Error("Mention editor did not retain trailing plain text.");
    }
    trailingText.data += "!";
    const range = document.createRange();

    range.setStart(trailingText, trailingText.data.length);
    range.collapse(true);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    surface.dispatchEvent(new InputEvent("input", {
      bubbles: true,
      data: "!",
      inputType: "insertText",
    }));
    return mounted.changedValue();
  } finally {
    unmountEditor(mounted);
  }
};

const runDelayedControlledValueQuery = () => {
  const mounted = mountEditor("");
  try {
    const surface = mounted.host.querySelector(".prompt-mention-editor-surface");
    if (!(surface instanceof HTMLElement)) {
      throw new Error("Mention editor did not render an editable surface.");
    }

    surface.focus();
    const inputText = document.createTextNode("@");
    surface.replaceChildren(inputText);
    const range = document.createRange();
    range.setStart(inputText, 1);
    range.collapse(true);
    const selection = window.getSelection();
    if (!selection) {
      throw new Error("Selection API is unavailable.");
    }
    selection.removeAllRanges();
    selection.addRange(range);

    flushSync(() => {
      surface.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        data: "@",
        inputType: "insertText",
      }));
    });
    const surfaceAfterInput = mounted.host.querySelector(".prompt-mention-editor-surface");
    if (!(surfaceAfterInput instanceof HTMLElement)) {
      throw new Error("Mention editor surface disappeared after input.");
    }
    const afterInputExpanded = surfaceAfterInput.getAttribute("aria-expanded");
    const afterInputListbox = document.querySelector('[role="listbox"]') !== null;

    flushSync(() => {
      surfaceAfterInput.dispatchEvent(new KeyboardEvent("keyup", {
        key: "@",
        bubbles: true,
        cancelable: true,
      }));
    });
    const surfaceAfterKeyup = mounted.host.querySelector(".prompt-mention-editor-surface");
    if (!(surfaceAfterKeyup instanceof HTMLElement)) {

      throw new Error("Mention editor surface disappeared after keyup.");
    }

    return {
      changedValue: mounted.changedValue(),
      afterInputExpanded,
      afterInputListbox,
      afterKeyupExpanded: surfaceAfterKeyup.getAttribute("aria-expanded"),
      afterKeyupListbox: document.querySelector('[role="listbox"]') !== null,
    };
  } finally {
    unmountEditor(mounted);
  }
};

const waitForAnimationFrames = async (count) => {
  for (let index = 0; index < count; index += 1) {
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
  }
};

const runControlledValueRerenderQuery = async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let changedValue = null;
  const ControlledEditor = () => {
    const [controlledValue, setControlledValue] = useState("");
    useLayoutEffect(() => {
      if (controlledValue !== "@") {
        return;
      }
      const surface = host.querySelector(".prompt-mention-editor-surface");
      if (!(surface instanceof HTMLElement)) {
        throw new Error("Controlled mention editor did not rebuild its surface.");
      }
      const firstText = [...surface.childNodes].find(
        (node) => node.nodeType === Node.TEXT_NODE,
      );
      const selection = window.getSelection();
      if (!selection) {
        throw new Error("Selection API is unavailable.");
      }
      const range = document.createRange();
      range.setStart(firstText ?? surface, 0);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
      surface.dispatchEvent(new FocusEvent("focusin", {
        bubbles: true,
        cancelable: true,
      }));
    }, [controlledValue]);
    return createElement(PromptMentionEditor, {
      value: controlledValue,
      candidates,
      language: "en",
      ariaLabel: "Prompt",
      placeholder: "Describe the shot",
      hasDownstreamConsumers: true,

      onChange: (nextValue) => {
        changedValue = nextValue;
        setControlledValue(nextValue);
      },
      onMentionSelect: () => true,
    });
  };
  flushSync(() => root.render(createElement(ControlledEditor)));
  const mounted = { host, root };
  try {
    const surface = host.querySelector(".prompt-mention-editor-surface");
    if (!(surface instanceof HTMLElement)) {
      throw new Error("Controlled mention editor did not render an editable surface.");
    }

    surface.focus();
    const inputText = document.createTextNode("@");
    surface.replaceChildren(inputText);
    const range = document.createRange();
    range.setStart(inputText, 1);
    range.collapse(true);
    const selection = window.getSelection();
    if (!selection) {
      throw new Error("Selection API is unavailable.");
    }
    selection.removeAllRanges();
    selection.addRange(range);

    flushSync(() => {
      surface.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        data: "@",
        inputType: "insertText",
      }));
    });
    await waitForAnimationFrames(2);

    const surfaceAfterEffects = host.querySelector(".prompt-mention-editor-surface");
    if (!(surfaceAfterEffects instanceof HTMLElement)) {
      throw new Error("Controlled mention editor surface disappeared after effects.");
    }
    const selectionAfterEffects = window.getSelection();
    const afterEffectsCaretOffset =
      selectionAfterEffects?.anchorNode &&
      surfaceAfterEffects.contains(selectionAfterEffects.anchorNode)
        ? selectionAfterEffects.anchorOffset
        : null;
    return {
      changedValue,
      surfaceRebuilt: surfaceAfterEffects !== surface,
      afterEffectsCaretOffset,
      afterEffectsExpanded: surfaceAfterEffects.getAttribute("aria-expanded"),
      afterEffectsListbox: document.querySelector('[role="listbox"]') !== null,
    };
  } finally {
    unmountEditor(mounted);
  }
};

const runSelectionKeyupWithStaleValue = () => {

  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  let changedValue = null;
  let selectedAssetId = null;
  let selectedValue = null;
  flushSync(() => {
    root.render(createElement(PromptMentionEditor, {
      value: "",
      candidates,
      language: "en",
      ariaLabel: "Prompt",
      placeholder: "Describe the shot",
      hasDownstreamConsumers: true,
      onChange: (nextValue) => { changedValue = nextValue; },
      onMentionSelect: (candidate, nextValue) => {
        selectedAssetId = candidate.assetId;
        selectedValue = nextValue;
        return true;
      },
    }));
  });
  const mounted = { host, root };
  try {
    const surface = host.querySelector(".prompt-mention-editor-surface");
    if (!(surface instanceof HTMLElement)) {
      throw new Error("Selection mention editor did not render an editable surface.");
    }

    surface.focus();
    const inputText = document.createTextNode("@");
    surface.replaceChildren(inputText);
    const range = document.createRange();
    range.setStart(inputText, 1);
    range.collapse(true);
    const selection = window.getSelection();
    if (!selection) {
      throw new Error("Selection API is unavailable.");
    }
    selection.removeAllRanges();
    selection.addRange(range);

    flushSync(() => {
      surface.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        data: "@",
        inputType: "insertText",
      }));
    });
    const surfaceAfterInput = host.querySelector(".prompt-mention-editor-surface");
    if (!(surfaceAfterInput instanceof HTMLElement)) {
      throw new Error("Selection mention editor surface disappeared after input.");
    }
    const afterInputExpanded = surfaceAfterInput.getAttribute("aria-expanded");
    const afterInputListbox = document.querySelector('[role="listbox"]') !== null;

    const keydown = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,

    });
    flushSync(() => {
      surfaceAfterInput.dispatchEvent(keydown);
    });
    const surfaceAfterKeydown = host.querySelector(".prompt-mention-editor-surface");
    if (!(surfaceAfterKeydown instanceof HTMLElement)) {
      throw new Error("Selection mention editor surface disappeared after keydown.");
    }
    const afterKeydownExpanded = surfaceAfterKeydown.getAttribute("aria-expanded");
    const afterKeydownListbox = document.querySelector('[role="listbox"]') !== null;

    flushSync(() => {
      surfaceAfterKeydown.dispatchEvent(new KeyboardEvent("keyup", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
      }));
    });
    const surfaceAfterKeyup = host.querySelector(".prompt-mention-editor-surface");
    if (!(surfaceAfterKeyup instanceof HTMLElement)) {
      throw new Error("Selection mention editor surface disappeared after keyup.");
    }
    return {
      changedValue,
      afterInputExpanded,
      afterInputListbox,
      selectedAssetId,
      selectedValue,
      keydownDefaultPrevented: keydown.defaultPrevented,
      afterKeydownExpanded,
      afterKeydownListbox,
      afterKeyupExpanded: surfaceAfterKeyup.getAttribute("aria-expanded"),
      afterKeyupListbox: document.querySelector('[role="listbox"]') !== null,
    };
  } finally {
    unmountEditor(mounted);
  }
};

const requireSurface = (mounted, context) => {
  const surface = mounted.host.querySelector(".prompt-mention-editor-surface");
  if (!(surface instanceof HTMLElement)) {
    throw new Error(context + " did not render an editable surface.");
  }
  return surface;
};

const setSurfaceSelection = (surface, value, start, end = start) => {
  const text = document.createTextNode(value);
  surface.replaceChildren(text);
  const selection = window.getSelection();
  if (!selection) {
    throw new Error("Selection API is unavailable.");
  }
  const range = document.createRange();
  range.setStart(text, start);
  range.setEnd(text, end);
  selection.removeAllRanges();
  selection.addRange(range);
};

const runCompositionInput = () => {
  const mounted = mountEditor("");
  try {
    const surface = requireSurface(mounted, "Composition mention editor");
    surface.focus();
    setSurfaceSelection(surface, "你", 1);
    flushSync(() => {
      surface.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "你" }));
    });
    flushSync(() => {
      surface.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        data: "你",
        inputType: "insertCompositionText",
        isComposing: true,
      }));
    });
    const compositionBeforeEnd = mounted.changedValue();
    flushSync(() => {
      surface.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "你" }));
    });
    const compositionAfterEnd = mounted.changedValue();
    flushSync(() => {
      surface.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        data: "你",
        inputType: "insertText",
      }));
    });
    return {
      compositionBeforeEnd,
      compositionAfterEnd,
      compositionAfterTrailingInput: mounted.changedValue(),
      compositionChangeCount: mounted.changedValues().length,
    };
  } finally {
    unmountEditor(mounted);
  }
};

const runPasteInput = () => {
  const mounted = mountEditor("AB");
  try {
    const surface = requireSurface(mounted, "Paste mention editor");
    surface.focus();
    setSurfaceSelection(surface, "AB", 1);
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", {
      value: { getData: (type) => type === "text/plain" ? "X\\r\\nY" : "" },
    });
    flushSync(() => {
      surface.dispatchEvent(paste);
    });
    return {
      pastedValue: mounted.changedValue(),
      pasteDefaultPrevented: paste.defaultPrevented,
    };
  } finally {
    unmountEditor(mounted);
  }
};

const runBeforeInputNewline = (inputType) => {
  const mounted = mountEditor("AB");
  try {
    const surface = requireSurface(mounted, "Before-input mention editor");
    surface.focus();
    setSurfaceSelection(surface, "AB", 1);
    // React maps the browser textInput source event to the component onBeforeInput callback.
    const event = new InputEvent("textInput", {
      bubbles: true,
      cancelable: true,
      data: "\\n",
      inputType,
    });
    flushSync(() => {
      surface.dispatchEvent(event);
    });
    return { value: mounted.changedValue(), defaultPrevented: event.defaultPrevented };
  } finally {
    unmountEditor(mounted);
  }
};

const runKeyboardNavigation = () => {
  const mounted = mountEditor("");
  try {
    const surface = requireSurface(mounted, "Keyboard mention editor");
    surface.focus();
    setSurfaceSelection(surface, "@", 1);
    flushSync(() => {
      surface.dispatchEvent(new InputEvent("input", {
        bubbles: true,
        data: "@",
        inputType: "insertText",
      }));
    });
    const initialActiveOption = surface.getAttribute("aria-activedescendant");
    const arrowUp = new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true });
    flushSync(() => { surface.dispatchEvent(arrowUp); });
    const afterArrowUp = surface.getAttribute("aria-activedescendant");
    const arrowDown = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
    flushSync(() => { surface.dispatchEvent(arrowDown); });
    const afterArrowDown = surface.getAttribute("aria-activedescendant");
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    flushSync(() => { surface.dispatchEvent(escape); });
    const afterEscapeExpanded = surface.getAttribute("aria-expanded");
    const afterEscapeListbox = document.querySelector('[role="listbox"]') !== null;
    flushSync(() => {
      surface.dispatchEvent(new KeyboardEvent("keyup", { key: "Escape", bubbles: true, cancelable: true }));
    });
    return {
      initialActiveOption,
      afterArrowUp,
      afterArrowDown,
      arrowUpDefaultPrevented: arrowUp.defaultPrevented,
      arrowDownDefaultPrevented: arrowDown.defaultPrevented,
      escapeDefaultPrevented: escape.defaultPrevented,
      afterEscapeExpanded,
      afterEscapeListbox,
      afterEscapeKeyupExpanded: surface.getAttribute("aria-expanded"),
      afterEscapeKeyupListbox: document.querySelector('[role="listbox"]') !== null,
    };
  } finally {
    unmountEditor(mounted);
  }
};

window.__runPromptMentionEditorAudit = async () => {
  const paragraph = runBeforeInputNewline("insertParagraph");
  const lineBreak = runBeforeInputNewline("insertLineBreak");
  const markerA = encodeWorkflowAssetMention("asset-a");
  const markerB = encodeWorkflowAssetMention("asset-b");
  const mixed = "Lead " + markerA + " gap {{hoodmagic:asset:%ZZ}} between " + markerB + " Tail";
  const unterminated = "Lead {{hoodmagic:asset:unterminated gap " + markerB + " Tail";
  return {
    deletion: [
      runDeletion("forward", "Backspace"),
      runDeletion("forward", "Delete"),
      runDeletion("reverse", "Backspace"),
      runDeletion("reverse", "Delete"),
    ],
    serialization: {
      mixed: runSerialization(mixed),
      unterminated: runSerialization(unterminated),
    },
    queryPersistence: runDelayedControlledValueQuery(),
    controlledQueryPersistence: await runControlledValueRerenderQuery(),
    selectionKeyupPersistence: runSelectionKeyupWithStaleValue(),
    inputEvents: {
      ...runCompositionInput(),
      ...runPasteInput(),
      paragraphValue: paragraph.value,
      paragraphDefaultPrevented: paragraph.defaultPrevented,
      lineBreakValue: lineBreak.value,
      lineBreakDefaultPrevented: lineBreak.defaultPrevented,
    },
    keyboardNavigation: runKeyboardNavigation(),
  };
};

`

const workflowNodesSource = [
  './WorkflowNodes.tsx',
  './WorkflowNodeMediaControls.tsx',
  './WorkflowNodeMediaPresentation.tsx',
  './VideoGenerationWorkflowNode.tsx',
  './VideoResultWorkflowNode.tsx',
  './ImageGenerationWorkflowNode.tsx',
  './ImageResultWorkflowNode.tsx',
  './VideoGenerationParameterControls.tsx',
  './ImageGenerationParameterControls.tsx',
]
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8'))
  .join('\n')
const audioWorkflowNodesSource = readFileSync(new URL('./AudioWorkflowNodes.tsx', import.meta.url), 'utf8')
const imageGenerationNodeSource = readFileSync(new URL('./ImageGenerationWorkflowNode.tsx', import.meta.url), 'utf8')
const canvasMediaWindowSource = readFileSync(new URL('../../features/canvasMediaWindow/CanvasMediaWindowApp.tsx', import.meta.url), 'utf8')
const textGenerationNodeSource = readFileSync(new URL('./TextGenerationWorkflowNode.tsx', import.meta.url), 'utf8')
const promptMentionEditorSource = readFileSync(new URL('./PromptMentionEditor.tsx', import.meta.url), 'utf8')
const canvasAssetBindingActionsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasAssetBindingActions.ts', import.meta.url),
  'utf8',
)
const canvasConnectionActionsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasConnectionActions.ts', import.meta.url),
  'utf8',
)
const canvasPortCreationActionsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasPortCreationActions.ts', import.meta.url),
  'utf8',
)
const canvasPortCreationCommandSource = readFileSync(
  new URL('../../features/canvas/application/createCanvasPortNode.ts', import.meta.url),
  'utf8',
)
const canvasStageOverlaysSource = readFileSync(
  new URL('../../features/canvas/components/CanvasStageOverlays.tsx', import.meta.url),
  'utf8',
)
const canvasNodeComposerLayerSource = readFileSync(
  new URL('../../features/canvas/components/CanvasNodeComposer.tsx', import.meta.url),
  'utf8',
)
const canvasFlowStagePropsSource = readFileSync(
  new URL('../../features/canvas/hooks/useCanvasFlowStageProps.ts', import.meta.url),
  'utf8',
)
const canvasCssSource = readFileSync(new URL('../../canvas.css', import.meta.url), 'utf8')

const runPromptMentionEditorBrowserAudit = async (): Promise<BrowserMentionAudit> => {
  const moduleId = 'virtual:hoodmagic-prompt-mention-editor-audit.tsx'
  const resolvedModuleId = `\0${moduleId}`
  const tempDirectory = await mkdtemp(join(tmpdir(), 'hoodmagic-mention-audit-'))
  const server = await createServer({
    cacheDir: join(tempDirectory, 'vite-cache'),
    configFile: false,
    root: process.cwd(),
    logLevel: 'silent',
    plugins: [
      {
        name: 'hoodmagic-prompt-mention-editor-audit',
        resolveId(id) {
          return id === moduleId ? resolvedModuleId : undefined
        },
        load(id) {
          return id === resolvedModuleId ? browserMentionAuditModule : undefined
        },
        configureServer(devServer) {
          devServer.middlewares.use(async (request, response, next) => {
            if (request.url?.split('?', 1)[0] !== '/__mention-editor-audit') {
              next()
              return
            }
            try {
              const html = await devServer.transformIndexHtml(
                request.url ?? '/__mention-editor-audit',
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
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false,
    },
  })
  const mainPath = join(tempDirectory, 'main.cjs')
  const userDataPath = join(tempDirectory, 'user-data')
  const mainSource = `
const { app, BrowserWindow } = require("electron");
app.commandLine.appendSwitch("disable-gpu");
app.setPath("userData", process.env.HOODMAGIC_MENTION_AUDIT_USER_DATA);
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false });
  window.webContents.on("console-message", (_event, details) => {
    process.stderr.write("renderer-console[" + details.level + "] " + details.message + " " + details.sourceId + ":" + details.lineNumber + "\\n");
  });
  window.webContents.on("did-fail-load", (_event, code, description, url) => {
    process.stderr.write("renderer-load-failed " + code + " " + description + " " + url + "\\n");
  });
  await window.loadURL(process.env.HOODMAGIC_MENTION_AUDIT_URL);
  let readiness;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    readiness = await window.webContents.executeJavaScript(
      "({ auditType: typeof window.__runPromptMentionEditorAudit, body: document.body.innerHTML })",
      true,
    );
    if (readiness.auditType === "function") {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  if (readiness.auditType !== "function") {
    throw new Error("Browser audit module did not initialize: " + JSON.stringify(readiness));
  }
  const result = await window.webContents.executeJavaScript(
    "window.__runPromptMentionEditorAudit()",
    true,
  );
  process.stdout.write("HOODMAGIC_MENTION_AUDIT:" + JSON.stringify(result) + "\\n");
  app.exit(0);
}).catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + "\\n");
  app.exit(1);
});
`

  try {
    await writeFile(mainPath, mainSource, 'utf8')
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') {
      throw new Error('Vite did not expose a numeric audit port.')
    }
    const url = `http://127.0.0.1:${address.port}/__mention-editor-audit`
    const electronPath = createRequire(import.meta.url)('electron') as string
    const output = await new Promise<string>((resolve, reject) => {
      const child = spawn(electronPath, [mainPath], {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
          HOODMAGIC_MENTION_AUDIT_URL: url,
          HOODMAGIC_MENTION_AUDIT_USER_DATA: userDataPath,
        },
        windowsHide: true,
      })
      let stdout = ''
      let stderr = ''
      const timeout = setTimeout(() => {
        child.kill()
        reject(new Error('Electron mention editor audit timed out.'))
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
      child.once('exit', (code) => {
        clearTimeout(timeout)
        if (code !== 0) {
          reject(new Error(`Electron mention editor audit exited ${String(code)}.\n${stderr}\n${stdout}`))
          return
        }
        resolve(stdout)
      })
    })
    const marker = 'HOODMAGIC_MENTION_AUDIT:'
    const resultLine = output.split(/\r?\n/gu).find((line) => line.startsWith(marker))
    if (!resultLine) {
      throw new Error(`Electron mention editor audit returned no result.\n${output}`)
    }
    return JSON.parse(resultLine.slice(marker.length)) as BrowserMentionAudit
  } finally {
    await server.close()
    await rm(tempDirectory, { force: true, maxRetries: 10, recursive: true, retryDelay: 100 })
  }
}

const videoData: WorkflowVideoGenerationNode['data'] = {
  label: 'Hero shot',
  provider: 'hoodmagic',
  model: 'doubao-seedance-2-0-260128',
  resolution: '720p',
  ratio: '16:9',
  duration: 5,
  generateAudio: false,

  enableWebSearch: false,
  watermark: false,
  returnLastFrame: false,
  selectedRunId: 'run-v1',
}

const createRun = (
  id: string,
  status: WorkflowNodeRun['status'],
  createdAt: string,
  videoUrl?: string,
): WorkflowVideoNodeRun => ({
  id,
  commandId: `command-${id}`,
  workflowId: 'workflow-project-1-primary',
  nodeId: 'video-1',
  status,
  inputSnapshot: {
    promptNodeId: 'prompt-1',
    prompt: 'A train crosses a snowy valley.',
    references: [],
    provider: 'hoodmagic',
    providerProfileFingerprint: '',
    model: videoData.model!,
    resolution: videoData.resolution,
    ratio: videoData.ratio,
    duration: videoData.duration,
    generateAudio: videoData.generateAudio,
    enableWebSearch: videoData.enableWebSearch,
    watermark: videoData.watermark,
    returnLastFrame: videoData.returnLastFrame,
  },
  inputFingerprint: `fingerprint-${id}`,
  request: {
    provider: 'hoodmagic',
    model: videoData.model!,
    prompt: 'A train crosses a snowy valley.',
    mode: 'text_only',
    content: [{ type: 'text', text: 'A train crosses a snowy valley.' }],
    resolution: videoData.resolution,
    ratio: videoData.ratio,
    duration: videoData.duration,
    generateAudio: videoData.generateAudio,
  },
  ...(videoUrl
    ? {
        output: {
          availability: 'available' as const,
          videoUrl,
          createdAt,
        },
      }
    : {}),
  createdAt,
  updatedAt: createdAt,
})

const renderGenerator = (
  language: 'zh' | 'en',
  runs: readonly WorkflowNodeRun[],

  modified: boolean,
  mutationsDisabled = false,
  data: WorkflowVideoGenerationNode['data'] = videoData,
  selected = false,
  actionOverrides: Partial<WorkflowNodeActions> = {},
): string => {
  const workflow = createPrimaryWorkflow('project-1', '2026-07-12T00:00:00.000Z')
  const workflowWithData: WorkflowDocument = {
    ...workflow,
    nodes: workflow.nodes.map((node) =>
      node.id === 'video-1' && node.type === 'video_generation' ? { ...node, data } : node,
    ),
  }
  const actions = {
    language,
    workflow: workflowWithData,
    runsByNodeId: new Map([['video-1', runs]]),
    runningNodeIds: new Set<string>(),
    modifiedNodeIds: modified ? new Set(['video-1']) : new Set<string>(),
    mutationsDisabled,
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onUploadAssetFiles: () => undefined,
    onOpenAssetPicker: () => undefined,
    onOpenContextPicker: () => undefined,
    onRunNode: () => undefined,
    getRunDisabledReason: () => undefined,
    ...actionOverrides,
  } as WorkflowNodeActions & { modifiedNodeIds: ReadonlySet<string> }
  const Generator = VideoGenerationWorkflowNode as unknown as ComponentType<{
    id: string
    data: WorkflowVideoGenerationNode['data']
    selected: boolean
  }>
  const generator = createElement(Generator, {
    id: 'video-1',
    data,
    selected,
  })

  return renderToStaticMarkup(
    createElement(WorkflowNodeActionsProvider, {
      value: actions,
      children: generator,
    }),
  )
}

const renderPrompt = (mutationsDisabled = false): string => {
  const marker = encodeWorkflowAssetMention('asset-a')
  const promptData: WorkflowPromptNode['data'] = {
    label: 'Opening shot',
    text: `Follow ${marker} through the city.`,
  }

  const candidate = {
    assetId: 'asset-a',
    assetNodeId: 'image-1',
    imageNodeId: 'image-1',
    mediaType: 'Image' as const,
    targetHandle: 'referenceImages' as const,
    connected: false,
    name: 'Alice',
    thumbnailUrl: 'https://preview.example.com/alice.png',
    consumerCount: 2,
    consumerReferences: [{ videoNodeId: 'video-1', edgeId: 'edge-image-1', referenceNumber: 1 }],
  }
  const actions = {
    language: 'en' as const,
    workflow: createPrimaryWorkflow('project-1', '2026-07-12T00:00:00.000Z'),
    runsByNodeId: new Map<string, readonly WorkflowNodeRun[]>(),
    runningNodeIds: new Set<string>(),
    modifiedNodeIds: new Set<string>(),
    mutationsDisabled,
    getMentionCandidates: () => [candidate],
    hasMentionConsumers: () => true,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => true,
    onRunNode: () => undefined,
    getRunDisabledReason: () => undefined,
  } as WorkflowNodeActions
  const Prompt = PromptWorkflowNode as unknown as ComponentType<{
    id: string
    data: WorkflowPromptNode['data']
    selected: boolean
  }>
  const prompt = createElement(Prompt, {
    id: 'prompt-1',
    data: promptData,
    selected: false,
  })

  return renderToStaticMarkup(
    createElement(WorkflowNodeActionsProvider, {
      value: actions,
      children: prompt,
    }),
  )
}

const renderResult = (language: 'zh' | 'en'): string => {
  const data: WorkflowVideoResultNode['data'] = {
    name: 'Result 1',
    source: {
      kind: 'node_run',
      workflowId: 'workflow-project-1-primary',
      runId: 'run-v1',
    },
    snapshot: {
      availability: 'remote_expired',
      createdAt: '2026-07-13T01:02:00.000Z',
    },
  }

  const actions = {
    language,
    workflow: createPrimaryWorkflow('project-1', '2026-07-12T00:00:00.000Z'),
    runsByNodeId: new Map<string, readonly WorkflowNodeRun[]>(),
    runningNodeIds: new Set<string>(),
    modifiedNodeIds: new Set<string>(),
    mutationsDisabled: false,
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onUploadAssetFiles: () => undefined,
    onOpenAssetPicker: () => undefined,
    onRunNode: () => undefined,
    getRunDisabledReason: () => undefined,
  } as WorkflowNodeActions
  const Result = VideoResultWorkflowNode as unknown as ComponentType<{
    id: string
    data: WorkflowVideoResultNode['data']
    selected: boolean
  }>

  return renderToStaticMarkup(
    createElement(WorkflowNodeActionsProvider, {
      value: actions,
      children: createElement(Result, {
        id: 'result-1',
        data,
        selected: false,
      }),
    }),
  )
}

describe('mixed-media workflow node contracts', () => {
  it('renders a model-only text composer and a preview-only controlled audio node with two unified ports', () => {
    const workflow = createPrimaryWorkflow('text-audio-nodes', '2026-07-25T00:00:00.000Z')
    const actions = {
      language: 'en' as const,
      workflow,
      runsByNodeId: new Map<string, readonly WorkflowNodeRun[]>(),
      textGenerationViews: new Map([
        [
          'text-1',
          {
            activeText: 'Artifact-backed text.',
            runtimeV2Enabled: true,
            runs: [],
            artifacts: [],
            selection: {
              id: 'text-selection-1',
              workflowId: workflow.id,
              nodeId: 'text-1',
              policy: 'pinned',
              availability: 'available',
              revision: 1,
              hasNewerVersion: false,
              runId: 'text-run-1',
              artifactId: 'text-artifact-1',
              updatedAt: '2026-08-14T00:00:00.000Z',
            },
          },
        ],
      ]),
      runningNodeIds: new Set<string>(),
      modifiedNodeIds: new Set<string>(['text-1']),
      mutationsDisabled: false,
      providerOptions: [{ id: 'provider-openai', name: 'OpenAI compatible' }],
      textModelOptions: [
        {
          id: 'text-model-1',
          label: 'gpt-compatible',
          model: 'gpt-compatible',
          providerId: 'provider-openai',
        },
      ],
      getMentionCandidates: () => [],
      hasMentionConsumers: () => false,
      onPromptChange: () => undefined,
      onPromptMentionSelect: () => false,
      onUpdateText: () => undefined,
      onRunNode: () => undefined,
      onCancelTextGeneration: () => undefined,
      onRetryTextGeneration: () => undefined,
      onCopyTextGeneration: () => undefined,
      getRunDisabledReason: () => undefined,
    } satisfies WorkflowNodeActions
    const textData: WorkflowTextGenerationNode['data'] = {
      label: 'Text 1',
      prompt: 'Write a scene',
      providerId: 'provider-openai',
      model: 'gpt-compatible',
      temperature: 0.7,
      maxTokens: 2048,
      documentText: 'A quiet street at dawn.',
    }
    const audioData: WorkflowAudioGenerationNode['data'] = {
      label: 'Audio 1',
      prompt: 'Read this line',
      providerId: 'provider-openai',
      model: 'tts-compatible',
      voice: 'alloy',
      responseFormat: 'mp3',
    }
    const audioArtifact = {
      id: 'audio-artifact-1',
      runId: 'audio-run-1',
      workflowId: 'workflow-node-markup',
      nodeId: 'audio-1',
      mediaKind: 'audio',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/audio-artifact-1' },
      contentIdentity: `sha256:${'a'.repeat(64)}`,
      metadata: { mimeType: 'audio/mpeg' },
      createdAt: '2026-07-17T01:00:00.000Z',
    } as const
    const textMarkup = renderToStaticMarkup(
      createElement(WorkflowNodeActionsProvider, {
        value: actions,
        children: createElement(TextGenerationWorkflowNode as ComponentType<any>, {
          id: 'text-1',
          data: textData,
          selected: true,
        }),
      }),
    )
    const audioMarkup = renderToStaticMarkup(
      createElement(
        AudioWorkflowNodeActionsProvider,
        {
          value: {
            views: new Map([
              [
                'audio-1',
                {
                  runtimeV2Enabled: true,
                  runs: [],
                  artifacts: [audioArtifact],
                  activeArtifact: audioArtifact,
                },
              ],
            ]),
            enabled: false,
            modelOptions: [],
            onUpdate: () => undefined,
            onCancel: () => undefined,
            onRetry: () => undefined,
          },
        },
        createElement(WorkflowNodeActionsProvider, {
          value: actions,
          children: createElement(AudioGenerationWorkflowNode as ComponentType<any>, {
            id: 'audio-1',
            data: audioData,
            selected: true,
          }),
        }),
      ),
    )

    for (const markup of [textMarkup, audioMarkup]) {
      expect(markup.match(/id="context-in"/gu)).toHaveLength(1)
      expect(markup.match(/id="reference-out"/gu)).toHaveLength(1)
    }
    expect(textMarkup).toContain('Artifact-backed text.')
    expect(textMarkup).not.toContain('A quiet street at dawn.')
    expect(textMarkup).toContain('data-modified="true"')
    expect(textMarkup).not.toContain('aria-label="Copy"')
    expect(textMarkup).not.toContain('aria-label="Retry"')
    expect(textMarkup).not.toContain('gpt-compatible')
    expect(textMarkup).not.toContain('OpenAI compatible')
    expect(textMarkup).not.toContain('workflow-node-configuration')
    expect(textMarkup).not.toContain('aria-label="Prompt"')
    expect(textMarkup).not.toContain('Temperature')
    expect(textMarkup).not.toContain('Max tokens')
    expect(textMarkup).not.toContain('workflow-node-inline-upload--text')
    expect(textMarkup).not.toContain('data-node-control="text-upload"')
    expect(textMarkup).not.toContain('workflow-node-bottom-bar')
    expect(textMarkup).not.toContain('aria-label="Run"')
    expect(textMarkup).not.toContain('lucide-play')
    expect(textMarkup).not.toContain('>Run</span>')
    expect(audioMarkup).toMatch(/<audio(?=[^>]*hidden="")(?=[^>]*preload="metadata")[^>]*>/u)
    expect(audioMarkup).toContain('aria-label="Playback position"')
    expect(audioMarkup).toContain('aria-label="Play"')
    expect(audioMarkup).not.toContain('OpenAI compatible')
    expect(audioMarkup).not.toContain('tts-compatible')
    expect(audioMarkup).not.toContain('workflow-node-composer')
    expect(audioMarkup).not.toContain('workflow-node-bottom-bar')
    expect(audioMarkup).not.toContain('aria-label="Run"')
    expect(audioMarkup).not.toContain('lucide-arrow-up')
    expect(audioMarkup).not.toContain('workflow-node-migration-status')
    expect(audioMarkup).not.toContain('workflow-node-configuration')
    expect(audioMarkup).toContain('data-audio-generation="disabled"')
  })

  it('renders image generation and pinned image result nodes through the shared action context', () => {
    const ImageGenerator = (
      workflowNodes as typeof workflowNodes & { ImageGenerationWorkflowNode?: ComponentType<any> }
    ).ImageGenerationWorkflowNode
    const ImageResult = (workflowNodes as typeof workflowNodes & { ImageResultWorkflowNode?: ComponentType<any> })
      .ImageResultWorkflowNode
    expect(ImageGenerator).toBeTypeOf('function')
    expect(ImageResult).toBeTypeOf('function')
    if (!ImageGenerator || !ImageResult) return
    const workflow = createPrimaryWorkflow('image-node-markup', '2026-07-17T00:00:00.000Z')
    const artifact = {
      id: 'artifact-1',
      taskId: 'task-1',
      outputId: 'output-1',
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/artifact-1',
      mimeType: 'image/png',
      width: 1370,
      height: 1148,
      sizeBytes: 3,
      source: 'provider_base64',
      contentHash: 'a'.repeat(64),
      contentIdentity: 'identity-1',
      promotions: [],
      createdAt: '2026-07-17T00:00:00.000Z',
    } as const

    const actions = {
      language: 'en',
      workflow,
      mutationsDisabled: false,
      runsByNodeId: new Map(),
      runningNodeIds: new Set(),
      modifiedNodeIds: new Set(),
      imageArtifacts: [artifact],
      imageModelOptions: [
        {
          id: 'model-1',
          label: 'model-1',
          providerProfileId: 'profile-1',
          supportedSizes: ['1024x1024'],
          supportedQualities: ['high'],
          maxOutputCount: 1,
        },
      ],
      getMentionCandidates: () => [],
      hasMentionConsumers: () => false,
      onPromptChange: () => undefined,
      onPromptMentionSelect: () => false,
      onOpenAssetPicker: () => undefined,
      onOpenContextPicker: () => undefined,
      onUploadAssetFiles: () => undefined,
      onRunNode: () => undefined,
      getRunDisabledReason: () => undefined,
    } satisfies WorkflowNodeActions
    const generator = renderToStaticMarkup(
      createElement(WorkflowNodeActionsProvider, {
        value: actions,
        children: createElement(ImageGenerator as ComponentType<any>, {
          id: 'image-1',
          data: {
            label: 'Image 1',
            providerProfileId: 'profile-1',
            modelConfigId: 'model-1',
            size: '1024x1024',
            quality: 'high',
            outputFormat: 'png',
            count: 1,
          },
          selected: true,
        }),
      }),
    )
    const result = renderToStaticMarkup(
      createElement(WorkflowNodeActionsProvider, {
        value: actions,
        children: createElement(ImageResult as ComponentType<any>, {
          id: 'image-result-1',
          data: {
            name: 'Pinned image',
            source: { kind: 'image_artifact', artifactId: artifact.id },
            snapshot: artifact,
          },
          selected: false,
        }),
      }),
    )
    const v2Artifact = {
      id: 'artifact-v2',
      runId: 'run-v2',
      workflowId: workflow.id,
      nodeId: 'image-1',
      mediaKind: 'image',
      role: 'primary',
      outputIndex: 0,
      isPrimary: true,
      availability: 'available',
      locator: { kind: 'controlled_local', url: 'hoodmagic-image://artifact/artifact-v2' },
      contentIdentity: `sha256:${'b'.repeat(64)}`,
      metadata: { mimeType: 'image/png', width: 1370, height: 1148, contentHash: 'b'.repeat(64) },
      createdAt: '2026-07-17T01:00:00.000Z',
    } as const
    const v2Actions = {
      ...actions,
      imageGenerationViews: new Map([['image-1', { runtimeV2Enabled: true, runs: [], artifacts: [v2Artifact] }]]),
    } satisfies WorkflowNodeActions
    const v2Result = renderToStaticMarkup(
      createElement(WorkflowNodeActionsProvider, {
        value: v2Actions,
        // biome-ignore lint/correctness: Static renderer-test IDs and explicit children are isolated to this single render.
        children: createElement(ImageResult, {
          id: 'image-result-v2',
          type: 'image_result',
          data: {
            name: 'Pinned V2 image',
            binding: { mode: 'pinned', sourceNodeId: 'image-1', runId: 'run-v2', artifactId: 'artifact-v2' },
          },
          dragging: false,
          zIndex: 0,
          selectable: true,
          deletable: true,
          selected: false,
          draggable: true,
          isConnectable: true,
          positionAbsoluteX: 0,
          positionAbsoluteY: 0,
        }),
      }),
    )
    expect(generator).toContain('id="context-in"')
    expect(generator).toContain('id="reference-out"')
    expect(generator).toContain('aria-label="Image output"')
    for (const obsoleteStaticControl of [
      'workflow-node-composer-image',
      'workflow-node-configuration',
      'aria-label="Prompt"',
      'workflow-compact-control__trigger',
      'workflow-parameter-control__trigger',
      'workflow-node-reference-controls__trigger',
      'workflow-node-upload-trigger',
      'workflow-node-bottom-bar',
      'aria-label="Run"',
      'model-1',
    ]) {
      expect(generator).not.toContain(obsoleteStaticControl)
    }
    expect(canvasNodeComposerLayerSource).toContain('<CanvasGenerationComposerControls')
    expect(result).toContain(artifact.fileUrl)
    expect(result).toContain('Pinned image')
    for (const markup of [result, v2Result]) {
      expect(markup).toContain('object-fit:contain')
      expect(markup).toContain('data-image-result-geometry="artifact"')
      expect(markup).toContain(`aspect-ratio:${1370 / 1148}`)
      expect(markup).toContain(`grid-template-rows:40px ${256 / (1370 / 1148)}px 39px`)
    }
    expect(v2Result).toContain('hoodmagic-image://artifact/artifact-v2')
    expect(v2Result).toContain('Pinned V2 image')
  })

  it('refreshes a pinned image result from the current public artifact DTO', () => {
    const ImageResult = (workflowNodes as typeof workflowNodes & { ImageResultWorkflowNode?: ComponentType<any> })
      .ImageResultWorkflowNode
    expect(ImageResult).toBeTypeOf('function')
    if (!ImageResult) return
    const workflow = createPrimaryWorkflow('image-result-refresh', '2026-07-17T00:00:00.000Z')
    const artifact = {
      id: 'artifact-current',
      taskId: 'task-1',
      outputId: 'output-1',
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/artifact-current',
      mimeType: 'image/png',
      sizeBytes: 3,
      source: 'provider_base64',
      contentHash: 'a'.repeat(64),
      contentIdentity: 'identity-1',
      promotions: [],
      createdAt: '2026-07-17T00:00:00.000Z',
    } as const
    const actions = {
      language: 'en',
      workflow,
      mutationsDisabled: false,
      runsByNodeId: new Map(),
      runningNodeIds: new Set(),
      modifiedNodeIds: new Set(),
      imageArtifacts: [artifact],
      getMentionCandidates: () => [],
      hasMentionConsumers: () => false,
      onPromptChange: () => undefined,
      onPromptMentionSelect: () => false,
      onRunNode: () => undefined,
      getRunDisabledReason: () => undefined,
    } satisfies WorkflowNodeActions
    const result = renderToStaticMarkup(
      createElement(WorkflowNodeActionsProvider, {
        value: actions,
        children: createElement(ImageResult as ComponentType<any>, {
          id: 'image-result-1',
          data: {
            name: 'Pinned image',
            source: { kind: 'image_artifact', artifactId: artifact.id },
            snapshot: { ...artifact, fileUrl: 'hoodmagic-image://artifact/stale-snapshot' },
          },
          selected: false,
        }),
      }),
    )
    expect(result).toContain(artifact.fileUrl)
    expect(result).not.toContain('stale-snapshot')
  })

  it('renders custom video controls and shared compact audio players without autoplay', async () => {
    const VideoAsset = (
      workflowNodes as typeof workflowNodes & {
        VideoAssetWorkflowNode?: ComponentType<{
          id: string
          data: WorkflowVideoAssetNode['data']
          selected: boolean
        }>
      }
    ).VideoAssetWorkflowNode
    const AudioAsset = (
      workflowNodes as typeof workflowNodes & {
        AudioAssetWorkflowNode?: ComponentType<{
          id: string
          data: WorkflowAudioAssetNode['data']
          selected: boolean
        }>
      }
    ).AudioAssetWorkflowNode
    expect(VideoAsset).toBeTypeOf('function')
    expect(AudioAsset).toBeTypeOf('function')
    if (!VideoAsset || !AudioAsset) {
      return
    }

    const actions = {
      language: 'en' as const,
      workflow: createPrimaryWorkflow('project-1', '2026-07-12T00:00:00.000Z'),
      runsByNodeId: new Map<string, readonly WorkflowNodeRun[]>(),

      runningNodeIds: new Set<string>(),
      modifiedNodeIds: new Set<string>(),
      mutationsDisabled: false,
      getMentionCandidates: () => [],
      hasMentionConsumers: () => false,
      onPromptChange: () => undefined,
      onPromptMentionSelect: () => false,
      onRunNode: () => undefined,
      getRunDisabledReason: () => undefined,
    } as WorkflowNodeActions
    const data = {
      assetId: 'stable-media',
      assetUrl: 'asset://stable-media',
      publicUrl: 'https://cdn.example.com/stable-media',
      name: 'Stable media',
      status: 'Active' as const,
      namespace: 'hoodmagic' as const,
    }
    const videoMarkup = renderToStaticMarkup(
      createElement(WorkflowNodeActionsProvider, {
        value: actions,
        children: createElement(VideoAsset, {
          id: 'video-asset-1',
          data,
          selected: false,
        }),
      }),
    )
    expect(videoMarkup).toMatch(/<video(?=[^>]*preload="metadata")[^>]*>/u)
    expect(videoMarkup).not.toMatch(/<video[^>]*controls=""/u)
    expect(videoMarkup).toContain('data-canvas-video-control="play-pause"')
    expect(videoMarkup).toContain('aria-label="Play video"')
    expect(videoMarkup).toContain('data-canvas-video-control="mute"')
    expect(videoMarkup).toContain('data-canvas-video-control="seek"')
    expect(videoMarkup).toMatch(/<input(?=[^>]*type="range")(?=[^>]*aria-label="Video playback position")[^>]*>/u)
    const compactAudio = await import('./CompactAudioPlayer')
    const player = vi.spyOn(compactAudio, 'CompactAudioPlayer')
    try {
      const audioMarkup = renderToStaticMarkup(
        createElement(WorkflowNodeActionsProvider, {
          value: actions,
          children: createElement(AudioAsset, {
            id: 'audio-asset-1',
            data,
            selected: false,
          }),
        }),
      )
      const artifact = {
        id: 'audio-artifact-1', runId: 'audio-run-1', workflowId: actions.workflow.id, nodeId: 'audio-generation-1',
        mediaKind: 'audio', role: 'primary', outputIndex: 0, isPrimary: true, availability: 'available',
        locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/audio-artifact-1' },
        contentIdentity: `sha256:${'a'.repeat(64)}`, metadata: { mimeType: 'audio/wav' },
        createdAt: '2026-10-23T00:00:00.000Z',
      } as const
      const generatedAudioMarkup = renderToStaticMarkup(
        createElement(AudioWorkflowNodeActionsProvider, {
          value: {
            views: new Map([['audio-generation-1', { runtimeV2Enabled: true, runs: [], artifacts: [artifact], activeArtifact: artifact }]]),
            enabled: true, modelOptions: [], onUpdate: () => undefined, onCancel: () => undefined, onRetry: () => undefined,
          },
          children: createElement(WorkflowNodeActionsProvider, {
            value: actions,
            children: createElement(AudioGenerationWorkflowNode as ComponentType<any>, {
              id: 'audio-generation-1', data: { label: 'Generated audio', prompt: 'Read a line' }, selected: false,
            }),
          }),
        }),
      )
      for (const markup of [audioMarkup, generatedAudioMarkup]) {
        expect(markup).toContain('class="compact-audio-player ')
        expect(markup).toContain('data-variant="canvas"')
        expect(markup).toContain('data-compact="false"')
        expect(markup).toMatch(/<audio(?=[^>]*preload="metadata")(?=[^>]*hidden="")[^>]*>/u)
        expect(markup).not.toMatch(/<audio[^>]*controls=""/u)
        expect(markup).toContain('compact-audio-player__wave')
        expect(markup).toContain('aria-label="Play"')
        expect(markup).toMatch(/<input(?=[^>]*type="range")(?=[^>]*aria-label="Playback position")[^>]*>/u)
        expect(markup).toMatch(/<input(?=[^>]*type="range")(?=[^>]*aria-label="Volume")[^>]*>/u)
      }
      expect(player.mock.calls.map(([props]) => props)).toEqual([
        expect.objectContaining({ src: data.publicUrl, waveformAssetId: data.assetId, label: data.name }),
        expect.objectContaining({ src: artifact.locator.url, compact: false }),
      ])
      expect(player.mock.calls[1]?.[0]).not.toHaveProperty('waveformAssetId')
      expect(`${videoMarkup}${audioMarkup}${generatedAudioMarkup}`).not.toMatch(/autoplay/iu)
    } finally {
      player.mockRestore()
    }
  })

  it('renders an empty media node with local upload and asset-library fill actions', () => {
    const VideoAsset = workflowNodes.VideoAssetWorkflowNode as unknown as ComponentType<{
      id: string
      data: WorkflowVideoAssetNode['data']
      selected: boolean
    }>
    const actions = {
      language: 'en' as const,
      workflow: createPrimaryWorkflow('empty-video-node', '2026-07-12T00:00:00.000Z'),
      runsByNodeId: new Map<string, readonly WorkflowNodeRun[]>(),
      runningNodeIds: new Set<string>(),
      modifiedNodeIds: new Set<string>(),
      uploadingAssetNodeIds: new Set<string>(),
      mutationsDisabled: false,
      getMentionCandidates: () => [],
      hasMentionConsumers: () => false,

      onPromptChange: () => undefined,
      onPromptMentionSelect: () => false,
      onBindAsset: () => undefined,
      onOpenAssetPicker: () => undefined,
      onUploadAssetFiles: () => undefined,
      onRunNode: () => undefined,
      getRunDisabledReason: () => undefined,
    } satisfies WorkflowNodeActions
    const markup = renderToStaticMarkup(
      createElement(WorkflowNodeActionsProvider, {
        value: actions,
        children: createElement(VideoAsset, {
          id: 'video-asset-1',
          data: {
            placeholder: true,
            assetId: 'placeholder:video-asset-1',
            assetUrl: '',
            name: 'Video 1',
            status: 'Unknown',
            namespace: 'hoodmagic',
          },
          selected: true,
        }),
      }),
    )

    expect(markup).toContain('Local file')
    expect(markup).toContain('Library')
    expect(markup).not.toContain('value="virtual_human"')
    expect(markup).toContain('accept="video/*"')
    expect(markup).toContain('type="file"')
    expect(markup).not.toContain('<video')
  })

  it('renders exactly one unified context input and one reference output on all four generators', () => {
    const generatorSections = [
      [audioWorkflowNodesSource, 'export const AudioGenerationWorkflowNode', 'export const AudioResultWorkflowNode'],
      [workflowNodesSource, 'export const VideoGenerationWorkflowNode', 'export const VideoResultWorkflowNode'],
      [workflowNodesSource, 'export function ImageGenerationWorkflowNode', 'export function ImageResultWorkflowNode'],
    ] as const
    expect(textGenerationNodeSource.match(/<UnifiedNodeHandles/gu)).toHaveLength(1)
    expect(textGenerationNodeSource).not.toMatch(/id="reference(?:Images|Videos|Audios)"/u)
    for (const [source, start, end] of generatorSections) {
      const section = source.slice(source.indexOf(start), source.indexOf(end))
      expect(section.match(/<UnifiedNodeHandles/gu)).toHaveLength(1)
      expect(section).not.toContain('id="referenceImages"')
      expect(section).not.toContain('id="referenceVideos"')
      expect(section).not.toContain('id="referenceAudios"')
    }
    expect(workflowNodesSource).toContain('id="context-in"')
    expect(workflowNodesSource).toContain('id="reference-out"')
  })

  it('shows uploaded and generated upstream images inside the independent image editor', () => {
    const baseImageData: WorkflowImageGenerationNode['data'] = {
      label: 'Source image',
      providerProfileId: 'profile-1',
      modelConfigId: 'model-1',
      size: '1024x1024',

      quality: 'high',
      outputFormat: 'png',
      count: 1,
    }
    const editorData: WorkflowImageGenerationNode['data'] = {
      ...baseImageData,
      label: 'Image editor',
      prompt: 'Preserve the face and redraw the background.',
      functionMode: 'image_editor',
    }
    const renderEditor = (
      sourceData: WorkflowImageGenerationNode['data'],
      runs: readonly WorkflowNodeRun[] = [],
      imageArtifacts: readonly any[] = [],
    ): string => {
      const base = createPrimaryWorkflow('image-editor-preview', '2026-07-25T00:00:00.000Z')
      const workflow: WorkflowDocument = {
        ...base,
        nodes: [
          ...base.nodes,
          { id: 'image-source', type: 'image_generation', position: { x: 80, y: 220 }, data: sourceData },
          { id: 'image-editor', type: 'image_generation', position: { x: 480, y: 220 }, data: editorData },
        ],
        edges: [
          ...base.edges,
          {
            id: 'edge-image-editor',
            sourceNodeId: 'image-source',
            sourceHandle: 'image',
            targetNodeId: 'image-editor',
            targetHandle: 'referenceImages',
            order: 0,
          },
        ],
      }
      const actions = {
        language: 'en' as const,
        workflow,
        runsByNodeId: new Map([['image-source', runs]]),
        runningNodeIds: new Set<string>(),
        modifiedNodeIds: new Set<string>(),
        mutationsDisabled: false,
        imageArtifacts,
        getMentionCandidates: () => [],
        hasMentionConsumers: () => false,
        onPromptChange: () => undefined,
        onPromptMentionSelect: () => false,
        onUploadAssetFiles: () => undefined,
        onOpenAssetPicker: () => undefined,
        onUpdateImage: () => undefined,
        onOpenImageMaskEditor: () => undefined,
        onRunNode: () => undefined,
        getRunDisabledReason: () => undefined,
      } satisfies WorkflowNodeActions
      return renderToStaticMarkup(
        createElement(WorkflowNodeActionsProvider, {
          value: actions,
          children: createElement(ImageGenerationWorkflowNode as ComponentType<any>, {
            id: 'image-editor',
            data: editorData,
            selected: true,
          }),
        }),
      )
    }

    const uploadedMarkup = renderEditor({
      ...baseImageData,
      sourceAsset: {
        assetId: 'uploaded-source',
        assetUrl: 'asset://uploaded-source',
        previewUrl: 'https://preview.example.com/uploaded-source.png',
        name: 'Uploaded source',

        status: 'Active',
        namespace: 'hoodmagic',
      },
    })
    const artifact = {
      id: 'generated-source-artifact',
      taskId: 'generated-source-task',
      outputId: 'generated-source-output',
      outputIndex: 0,
      fileUrl: 'hoodmagic-image://artifact/generated-source-artifact',
      mimeType: 'image/png',
      sizeBytes: 3,
      source: 'provider_base64',
      contentHash: 'a'.repeat(64),
      contentIdentity: 'generated-source-identity',
      promotions: [],
      createdAt: '2026-07-25T00:00:00.000Z',
    } as const
    const generatedRun = {
      mediaKind: 'image',
      id: 'generated-source-run',
      workflowId: 'workflow-image-editor-preview-primary',
      nodeId: 'image-source',
      status: 'succeeded',
      output: {
        artifacts: [
          {
            source: {
              kind: 'image_node_run',
              workflowId: 'workflow-image-editor-preview-primary',
              runId: 'generated-source-run',
              outputId: artifact.outputId,
              artifactId: artifact.id,
            },
            snapshot: artifact,
            contentHash: artifact.contentHash,
          },
        ],
      },
    } as unknown as WorkflowNodeRun
    const generatedMarkup = renderEditor(
      {
        ...baseImageData,
        selectedRunId: 'generated-source-run',
        selectedOutputId: artifact.outputId,
      },
      [generatedRun],
      [artifact],
    )

    for (const markup of [uploadedMarkup, generatedMarkup]) {
      expect(markup).toContain('data-function-mode="image_editor"')
      expect(markup).toContain('>Image editor</span>')
      expect(markup).toContain('workflow-generator-preview')
      expect(markup).not.toContain('workflow-image-edit-trigger')
      expect(markup).not.toContain('<textarea')
      expect(markup).not.toContain('workflow-compact-control__trigger')
      expect(markup).not.toContain('workflow-parameter-control__trigger')
      expect(markup).not.toContain('workflow-node-run-button')
      expect(markup).not.toContain('aria-label="Run"')
    }
    expect(imageGenerationNodeSource).not.toContain('<ImageMaskEditor')
    expect(imageGenerationNodeSource).toContain("nativeWindow.open(editorEntry, 'edit')")
    expect(canvasMediaWindowSource).toMatch(/<ImageMaskEditor[\s\S]*?presentation="embedded"[\s\S]*?<ImageWindowParameters/u)
    expect(imageGenerationNodeSource).not.toContain('ImageGenerationCardFooter')
    expect(imageGenerationNodeSource).not.toContain('ImageGenerationCardControls')
    expect(canvasNodeComposerLayerSource).not.toContain('CanvasNodeComposerImageMaskAction')
    expect(uploadedMarkup).toContain('src="https://preview.example.com/uploaded-source.png"')
    expect(generatedMarkup).toContain('src="hoodmagic-image://artifact/generated-source-artifact"')
  })

  it('renders video editing as an independent content-first mode', () => {
    const markup = renderGenerator(
      'en',
      [],
      true,
      false,
      {
        ...videoData,
        prompt: 'Extend the final motion.',
        functionMode: 'video_editor',
        sourceAsset: {
          assetId: 'uploaded-editor-video',
          assetUrl: 'asset://uploaded-editor-video',
          previewUrl: 'https://preview.example.com/uploaded-editor-video.mp4',
          name: 'Uploaded editor video',
          status: 'Active',
          namespace: 'hoodmagic',
        },
      },
      true,
    )
    expect(markup).toContain('data-function-mode="video_editor"')
    expect(markup).toContain('>Video editor</span>')
    expect(markup).toContain('src="https://preview.example.com/uploaded-editor-video.mp4"')
    expect(markup).not.toContain('Extend the final motion.')
    expect(markup).not.toContain('<textarea')
    expect(markup).not.toContain('workflow-node-composer-video')
    expect(markup).not.toContain('aria-label="Run"')
  })

  it('opens node creation from either unified port and connects the created node atomically', () => {
    expect(canvasFlowStagePropsSource).toContain('onConnectStart: handleConnectStart')
    expect(canvasFlowStagePropsSource).toContain('onConnectEnd: handleConnectEnd')
    expect(canvasConnectionActionsSource).toContain('setPortCreateMenu({')
    expect(canvasStageOverlaysSource).toContain('<CanvasPortCreateMenu')
    expect(canvasPortCreationActionsSource).toContain('const createNodeFromPort = useCallback(')
    expect(canvasPortCreationCommandSource).toContain('connectWorkflowNodes(next, {')
    expect(canvasPortCreationCommandSource).toContain('targetHandle: PORT_TARGET_HANDLE_BY_SOURCE[sourceHandle]')
    expect(workflowNodesSource).toContain('workflow-handle-context-in')
    expect(workflowNodesSource).toContain('workflow-handle-reference-out')
  })

  it('binds uploads and asset-library choices into the current unified node', () => {
    expect(workflowNodesSource).toContain('actions.onBindAsset?.(nodeId, assetId)')
    expect(workflowNodesSource).toContain('actions.onUploadAssetFiles?.(nodeId, captured.type, files, captured.library)')
    expect(workflowNodesSource).toContain('actions.onOpenAssetPicker?.(nodeId, mediaType)')
    expect(canvasAssetBindingActionsSource).toContain('const openAssetPickerForNode = useCallback(')
    expect(canvasAssetBindingActionsSource).toContain('assetBindingTargetRef.current = target')
    expect(canvasAssetBindingActionsSource).toContain('const bindAssetItem = useCallback(')
    expect(canvasAssetBindingActionsSource).toContain('api.bindAndAdoptCanvasAsset(')
    expect(canvasAssetBindingActionsSource).not.toContain('bindAssetToNode(')
    expect(canvasAssetBindingActionsSource).not.toMatch(
      /const bindAssetItem[\s\S]*?add(?:Image|Video|Audio)AssetNode\(/u,
    )
  })

  it('keeps generated video out of mention candidates without renumbering stable video slots', () => {
    const base = createPrimaryWorkflow('mixed-generated-stable-mentions', '2026-07-14T00:00:00.000Z')
    const baseVideo = base.nodes.find(
      (candidate) => candidate.id === 'video-1' && candidate.type === 'video_generation',
    )! as WorkflowVideoGenerationNode
    const generatedSource: WorkflowVideoGenerationNode = {
      ...baseVideo,
      id: 'video-generated-source',
      position: { x: 320, y: 520 },
      data: { ...baseVideo.data, label: 'Generated source' },
    }
    const stableVideo: WorkflowVideoAssetNode = {
      id: 'video-stable-source',

      type: 'video_asset',
      position: { x: 320, y: 680 },
      data: {
        assetId: 'asset-stable-video',
        assetUrl: 'asset://asset-stable-video',
        publicUrl: 'https://cdn.example.com/stable-video.mp4',
        name: 'Stable video',
        status: 'Active',
        namespace: 'hoodmagic',
      },
    }
    const workflow: WorkflowDocument = {
      ...base,
      nodes: [...base.nodes, generatedSource, stableVideo],
      edges: [
        ...base.edges,
        {
          id: 'edge-generated-video',
          sourceNodeId: generatedSource.id,
          sourceHandle: 'video',
          targetNodeId: baseVideo.id,
          targetHandle: 'referenceVideos',
          order: 0,
        },
        {
          id: 'edge-stable-video',
          sourceNodeId: stableVideo.id,
          sourceHandle: 'video',
          targetNodeId: baseVideo.id,
          targetHandle: 'referenceVideos',
          order: 1,
        },
      ],
    }

    const candidates = getPromptMentionCandidates(workflow, 'prompt-1')

    expect(candidates).toEqual([
      expect.objectContaining({
        assetNodeId: stableVideo.id,
        assetId: stableVideo.data.assetId,
        mediaType: 'Video',
        targetHandle: 'referenceVideos',
        consumerReferences: [
          {
            videoNodeId: baseVideo.id,
            edgeId: 'edge-stable-video',
            referenceNumber: 2,
            mediaType: 'Video',
          },
        ],
      }),
    ])
    expect(candidates.some((candidate) => candidate.assetNodeId === generatedSource.id)).toBe(false)
  })

  it('provides scoped functional layout for mixed-media nodes, handles, picker, inspector, and drawer filters', () => {
    const assetSelectionCssSource = readFileSync(new URL('../assets/asset-selection-content.css', import.meta.url), 'utf8')
    const canvasAssetsCssSource = readFileSync(new URL('./canvas-assets.css', import.meta.url), 'utf8')
    for (const selector of [
      '.workflow-node-video',
      '.workflow-node-audio',
      '.workflow-node-thumbnail video',
      '.workflow-node-thumbnail audio',
      '.workflow-handle-context-in',
      '.workflow-handle-reference-out',
      '.prompt-mention-option-media',
      '.prompt-mention-option-copy',
      '.workflow-reference-group',
      '.workflow-reference-copy',
      '.workflow-inspector-audio',
    ]) {
      expect(canvasCssSource).toContain(selector)
    }
    expect(assetSelectionCssSource).toMatch(/\.asset-selection-content \.asset-selection-content__filters\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap;/u)
    expect(assetSelectionCssSource).toMatch(/\.asset-selection-content \.asset-selection-content__list\s*\{[^}]*flex:\s*1 1 0%;[^}]*min-height:\s*0;[^}]*overflow:\s*auto;/u)
    expect(assetSelectionCssSource).toMatch(/\.asset-selection-content \.asset-selection-content__item\s*\{[^}]*flex:\s*0 0 auto;[^}]*min-height:\s*80px;/u)
    expect(canvasAssetsCssSource).toMatch(/\.canvas-workbench \.canvas-asset-drawer\.canvas-assets-drawer\s*\{[^}]*top:\s*calc\(var\(--canvas-toolbar-height, 48px\) \+ 12px\);[^}]*display:\s*flex;[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/u)
    expect(canvasCssSource).toMatch(/\.workflow-node-unified \.workflow-handle-context-in\s*\{[\s\S]*?left:\s*0/u)
    expect(canvasCssSource).toMatch(/\.workflow-node-unified \.workflow-handle-reference-out\s*\{[\s\S]*?right:\s*0/u)
    const unifiedHandleCss = canvasCssSource.slice(
      canvasCssSource.indexOf('.workflow-node-unified .workflow-handle {'),
      canvasCssSource.indexOf('.workflow-node-unified .workflow-node-popover {'),
    )
    expect(unifiedHandleCss).toContain('opacity: 0')
    expect(unifiedHandleCss).toContain('pointer-events: none')
    expect(unifiedHandleCss).not.toContain('display: none')
    expect(unifiedHandleCss).toContain('scale: 1.08')
    expect(unifiedHandleCss).not.toContain('transform: translateY(-50%) scale')
    expect(readFileSync(new URL('../popover-controls.css', import.meta.url), 'utf8')).toContain('.select-menu-popover')
    expect(canvasCssSource).toContain('.canvas-node-composer__footer button')
  })
})

describe('VideoGenerationWorkflowNode', () => {
  it('reports a sanitized video element failure without mutating the persisted run', () => {
    const reporter = vi.fn()
    const report = reportWorkflowArtifactPreviewError(reporter, 'video-1', 'run-v1', {
      code: 'artifact_preview_load_failed',
      mediaType: 'video',
      locatorKind: 'url',
      locatorSource: 'remote',
    })

    expect(reporter).toHaveBeenCalledWith({
      ...report,
      nodeId: 'video-1',
      runId: 'run-v1',
    })
    expect(report).not.toHaveProperty('status')
    expect(JSON.stringify(report)).not.toContain('video.example')
  })

  it('plays the remote result while a successful run is saving its local copy', () => {
    const remoteRun = createRun(
      'run-v1',
      'succeeded',
      '2026-07-12T00:01:00.000Z',
      'https://video.example/remote-result.mp4',
    )

    const markup = renderGenerator('en', [remoteRun], false)

    expect(markup).toContain('src="https://video.example/remote-result.mp4"')
    expect(markup).toContain('Generation complete. Saving a local copy; remote playback remains available.')
    expect(markup).toContain('data-local-copy-status="saving"')
  })

  it('shows recoverable states for an expired remote link and a missing locator', () => {
    const expiredRun: WorkflowNodeRun = {
      ...createRun('run-v1', 'succeeded', '2026-07-12T00:01:00.000Z', 'https://video.example/expired.mp4'),
      output: {
        availability: 'remote_expired',
        videoUrl: 'https://video.example/expired.mp4',
        createdAt: '2026-07-12T00:01:00.000Z',
      },
    }
    const missingRun: WorkflowNodeRun = {
      ...createRun('run-v1', 'succeeded', '2026-07-12T00:01:00.000Z'),
      output: {
        availability: 'available',
        createdAt: '2026-07-12T00:01:00.000Z',
      },
    }

    const expiredMarkup = renderGenerator('en', [expiredRun], false)
    const missingMarkup = renderGenerator('en', [missingRun], false)

    expect(expiredMarkup).toContain('The result link expired. Download again or retry the run.')
    expect(expiredMarkup).toContain('data-preview-reason="output_not_available"')
    expect(expiredMarkup).not.toContain('<video')
    expect(missingMarkup).toContain('No playable result is available. Retry the run to rebuild it.')
    expect(missingMarkup).toContain('data-preview-reason="no_output_locator"')
  })

  it.each([
    ['en' as const, 'Video output'],
    ['zh' as const, '视频输出'],
  ])('always renders one localized right-side video source handle in %s', (language, outputLabel) => {
    const markup = renderGenerator(language, [], false)

    expect(markup.match(/data-type="source"/gu)).toHaveLength(1)
    expect(markup).toContain(`aria-label="${outputLabel}"`)
    expect(markup).toContain('workflow-handle-reference-out')

    expect(markup).toContain('data-position="right"')
    expect(markup).toContain('id="reference-out"')
    expect(canvasCssSource).toContain('.workflow-handle-reference-out')
  })

  it('keeps the restored card compact while Composer owns controls and execution', () => {
    const compactMarkup = renderGenerator('en', [], true)
    const selectedMarkup = renderGenerator('en', [], true, false, videoData, true)

    expect(compactMarkup).toContain('data-modified="true"')
    for (const markup of [compactMarkup, selectedMarkup]) {
      for (const obsoleteStaticControl of [
        'workflow-node-composer-video',
        'workflow-node-configuration',
        'aria-label="Prompt"',
        'workflow-compact-control__trigger',
        'workflow-parameter-control__trigger',
        'workflow-node-reference-controls__trigger',
        'workflow-node-upload-trigger',
        'workflow-node-bottom-bar',
        'aria-label="Run"',
        'lucide-play',
        '>Run</span>',
      ]) {
        expect(markup).not.toContain(obsoleteStaticControl)
      }
    }
    expect(canvasNodeComposerLayerSource).toContain('<CanvasGenerationComposerControls')
    expect(canvasNodeComposerLayerSource).toContain('onRunNode(node.id)')
  })

  it('keeps catalog capability controls out of the static video node', () => {
    const markup = renderGenerator(
      'en',
      [],
      false,
      false,
      {
        ...videoData,
        modelConfigId: 'seedance-fast',
        model: 'doubao-seedance-2-0-fast-260128',
        provider: 'volcengine',
        resolution: '720p',
      },
      true,
      {
        videoModelOptions: [
          {
            id: 'seedance-standard',
            label: 'Seedance 2.0',
            model: 'doubao-seedance-2-0-260128',
            provider: 'volcengine',
            supportedResolutions: ['480p', '720p', '1080p'],
            supportedRatios: ['adaptive', '16:9', '9:16'],
            durationMin: 4,
            durationMax: 15,
            allowSmartDuration: true,
            supportsAudio: true,
            supportsWebSearch: true,
            supportsOmniReference: true,
            supportsFirstFrame: true,
            supportsFirstLastFrame: true,
          },
          {
            id: 'seedance-fast',
            label: 'Seedance 2.0 Fast',
            model: 'doubao-seedance-2-0-fast-260128',
            provider: 'volcengine',
            supportedResolutions: ['480p', '720p'],
            supportedRatios: ['adaptive', '16:9', '9:16'],
            durationMin: 4,

            durationMax: 15,
            allowSmartDuration: true,
            supportsAudio: true,
            supportsWebSearch: true,
            supportsOmniReference: true,
            supportsFirstFrame: true,
            supportsFirstLastFrame: true,
          },
        ],
      },
    )

    expect(markup).not.toContain('Seedance 2.0 Fast')
    expect(markup).not.toContain('16:9 · 720p')
    expect(markup).not.toContain('workflow-node-configuration')
    expect(markup).not.toContain('aria-label="Prompt"')
    expect(markup).not.toContain('workflow-compact-control__trigger')
    expect(markup).not.toContain('workflow-parameter-control__trigger')
    expect(markup).not.toContain('workflow-node-reference-controls__trigger')
    expect(markup).not.toContain('workflow-node-upload-trigger')
    expect(markup).not.toContain('workflow-node-bottom-bar')
    expect(markup).not.toContain('class="workflow-parameter-panel"')
    expect(workflowNodesSource).toContain('capabilities={videoParameterCapabilitiesForInputs(currentModel,currentGenerationMode,data)}')
    expect(canvasNodeComposerLayerSource).toContain('<CanvasGenerationComposerControls')
  })

  it('keeps the selected successful preview when a newer run is queued', () => {
    const v1 = createRun('run-v1', 'succeeded', '2026-07-12T00:01:00.000Z', 'https://video.example/v1.mp4')
    const v2 = createRun('run-v2', 'queued', '2026-07-12T00:02:00.000Z')

    const markup = renderGenerator('en', [v1, v2], false)

    expect(markup).toContain('src="https://video.example/v1.mp4"')
    expect(markup).toContain('aria-label="Video generator: Hero shot"')
    expect(markup).not.toContain('Succeeded')
    expect(markup).not.toContain('Queued')
    expect(markup).not.toContain('workflow-node-composer-video')
  })

  it('uses the shared ID-descending tie-break and never falls back from an explicit missing selection', () => {
    const tiedA = createRun('run-a', 'succeeded', '2026-07-12T00:02:00.000Z', 'https://video.example/a.mp4')
    const tiedZ = createRun('run-z', 'succeeded', '2026-07-12T00:02:00.000Z', 'https://video.example/z.mp4')
    const { selectedRunId: _selection, ...unselectedData } = videoData

    const latestMarkup = renderGenerator(
      'en',
      [tiedA, tiedZ],

      false,
      false,
      unselectedData,
    )
    const missingMarkup = renderGenerator('en', [tiedZ], false, false, {
      ...videoData,
      selectedRunId: 'run-missing',
    })

    expect(latestMarkup).toContain('src="https://video.example/z.mp4"')
    expect(latestMarkup).not.toContain('src="https://video.example/a.mp4"')
    expect(missingMarkup).not.toContain('<video')
    expect(missingMarkup).toContain('workflow-unified-preview-video')
    expect(missingMarkup).not.toContain('Succeeded')
  })

  it('localizes the selected Chinese content-first card without changing technical model IDs', () => {
    const markup = renderGenerator(
      'zh',
      [createRun('run-v1', 'preparing', '2026-07-12T00:02:00.000Z')],
      false,
      false,
      videoData,
      true,
      {
        videoModelOptions: [
          {
            id: videoData.model!,
            label: videoData.model!,
            model: videoData.model!,
            provider: videoData.provider!,
            supportedResolutions: [videoData.resolution],
            supportedRatios: [videoData.ratio],
            durationMin: 2,
            durationMax: 12,
            allowSmartDuration: false,
            supportsAudio: videoData.generateAudio,
            supportsWebSearch: false,
            supportsOmniReference: false,
            supportsFirstFrame: false,
            supportsFirstLastFrame: false,
          },
        ],
      },
    )

    expect(markup).toContain('aria-label="视频生成节点：Hero shot"')
    expect(markup).not.toContain('workflow-node-composer-video')
    expect(markup).not.toContain('workflow-node-configuration')
    expect(markup).not.toContain('aria-label="提示词"')
    expect(markup).not.toContain('workflow-compact-control__trigger')
    expect(markup).not.toContain('workflow-parameter-control__trigger')
    expect(markup).not.toContain('workflow-node-reference-controls__trigger')
    expect(markup).not.toContain('workflow-node-upload-trigger')
    expect(markup).not.toContain('doubao-seedance-2-0-260128')
    expect(markup).not.toContain('workflow-node-run-button')
    expect(markup).not.toContain('aria-busy="true"')
    expect(markup).not.toContain('aria-disabled="true"')
    expect(markup).toContain('class="workflow-node-generation-status"')
    expect(markup).toContain('data-generation-progress-ring="true"')
    expect(markup).toContain('class="workflow-node-generation-ring"')
    expect(markup).toContain('class="workflow-node-generation-ring__label">0%</span>')
    expect(markup).toContain('role="progressbar"')
    expect(markup).not.toContain('lucide-loader-circle')
    expect(markup).not.toContain('lucide-arrow-up')
    expect(markup).not.toContain('>运行</span>')
    expect(markup).toContain('生成中…')
  })

  it('localizes result availability, date, and ARIA text in both languages', () => {
    const zh = renderResult('zh')
    const en = renderResult('en')

    expect(zh).toContain('aria-label="视频结果：Result 1"')
    expect(zh).toContain('远程链接已过期')
    expect(en).toContain('aria-label="Video result: Result 1"')
    expect(en).toContain('Remote link expired')
    expect(zh).not.toContain('remote_expired')
    expect(en).not.toContain('remote_expired')
    expect(zh).not.toBe(en)
  })
})

describe('PromptWorkflowNode', () => {
  it('renders the shared mention editor without exposing stable marker syntax', () => {
    const markup = renderPrompt()

    expect(markup).toContain('role="combobox"')
    expect(markup.match(/role="combobox"/gu)).toHaveLength(1)
    expect(markup).not.toContain('role="textbox"')
    expect(markup).toContain('aria-haspopup="listbox"')
    expect(markup).toContain('aria-autocomplete="list"')
    expect(markup).toContain('aria-controls=')
    expect(markup).toContain('aria-expanded="false"')
    expect(markup).toContain('@Alice')
    expect(markup).toContain('data-binding-state="partial"')
    expect(markup).toContain('data-broken="true"')
    expect(markup.replace(/<[^>]*>/gu, '')).not.toContain('hoodmagic:asset')
  })

  it('makes the prompt editor truly non-editable during a conflict', () => {
    const markup = renderPrompt(true)

    expect(markup).toContain('role="combobox"')
    expect(markup).toContain('contentEditable="false"')
    expect(markup).toContain('aria-disabled="true"')
  })

  it('shows localized media identity on chips while retaining a visible broken marker', () => {
    const candidates = (
      [
        ['image-a', 'asset-image-12345678', 'Image', 'referenceImages', 'Alice'],
        ['video-a', 'asset-video-12345678', 'Video', 'referenceVideos', 'Camera move'],
        ['audio-a', 'asset-audio-12345678', 'Audio', 'referenceAudios', 'Street ambience'],
      ] as const
    ).map(([assetNodeId, assetId, mediaType, targetHandle, name]) => ({
      assetNodeId,
      assetId,
      ...(mediaType === 'Image' ? { imageNodeId: assetNodeId } : {}),
      mediaType,
      targetHandle,
      name,
      connected: true,
      consumerCount: 1,
      consumerReferences: [
        {
          videoNodeId: 'video-1',
          edgeId: `edge-${assetNodeId}`,
          referenceNumber: 1,
          mediaType,
        },
      ],
    }))
    const value = [
      ...candidates.map((candidate) => encodeWorkflowAssetMention(candidate.assetId)),
      encodeWorkflowAssetMention('asset-deleted'),
    ].join(' ')
    const markup = renderToStaticMarkup(
      createElement(promptEditorModel.PromptMentionEditor, {
        value,
        candidates,
        language: 'en',
        ariaLabel: 'Prompt',
        placeholder: 'Describe the shot',
        hasDownstreamConsumers: true,
        onChange: () => undefined,
        onMentionSelect: () => true,
      }),
    )
    const visibleText = markup.replace(/<[^>]*>/gu, '')

    for (const [mediaType, name] of [
      ['Image', 'Alice'],
      ['Video', 'Camera move'],
      ['Audio', 'Street ambience'],
    ] as const) {
      expect(visibleText).toContain(`@${name}`)
      expect(visibleText).toContain(mediaType)
      expect(markup).toContain(`data-media-type="${mediaType}"`)
    }
    expect(markup.match(/class="prompt-mention-chip"/gu)).toHaveLength(4)
    expect(markup.match(/tabindex="0"/gu)?.length ?? 0).toBeGreaterThanOrEqual(4)
    expect(markup).toContain('1/1 connected')
    expect(markup).toContain('ID …12345678')
    expect(markup).toContain('class="prompt-mention-chip-icon"')
    expect(markup).toContain('class="prompt-mention-chip-copy"')
    expect(visibleText).toContain('@asset-…')
    expect(visibleText).not.toContain('hoodmagic:asset')
  })

  it('uses an image thumbnail only for Image picker candidates and typed icons for Video and Audio', () => {
    expect(promptMentionEditorSource).toMatch(/candidate\.mediaType === ["']Image["'][\s\S]*?<img/u)
    expect(promptMentionEditorSource).toMatch(/candidate\.mediaType === ["']Video["'][\s\S]*?<VideoIcon/u)
    expect(promptMentionEditorSource).toMatch(/<AudioLines/u)
    expect(promptMentionEditorSource).toMatch(
      /data-connected=\{candidate\.connected \? ["']true["'] : ["']false["']\}/u,
    )
  })
})

describe('mutation conflict controls', () => {
  it('keeps the static node free of execution controls during a conflict', () => {
    const markup = renderGenerator('en', [], false, true, videoData, true)

    expect(markup).not.toContain('aria-label="Run"')
    expect(markup).not.toContain('workflow-node-run-button')
    expect(canvasNodeComposerLayerSource).toMatch(/disabled=\{actions\.mutationsDisabled\s*\|\|/u)
  })
})

describe('PromptMentionEditor pure interaction rules', () => {
  let browserAudit: BrowserMentionAudit

  beforeAll(async () => {
    browserAudit = await runPromptMentionEditorBrowserAudit()
  }, 45_000)

  const renderMentionEditor = (value: string): string =>
    renderToStaticMarkup(
      createElement(promptEditorModel.PromptMentionEditor, {
        value,
        candidates: [
          {
            assetId: 'asset-a',
            assetNodeId: 'image-a',
            imageNodeId: 'image-a',
            mediaType: 'Image' as const,
            targetHandle: 'referenceImages' as const,
            connected: true,
            name: 'Alice',
            thumbnailUrl: 'https://example.com/alice.png',
            consumerCount: 1,
            consumerReferences: [
              {
                videoNodeId: 'video-1',
                edgeId: 'edge-a',
                referenceNumber: 1,
              },
            ],
          },
          {
            assetId: 'asset-b',
            assetNodeId: 'image-b',
            imageNodeId: 'image-b',
            mediaType: 'Image' as const,
            targetHandle: 'referenceImages' as const,
            connected: true,
            name: 'Bob',
            thumbnailUrl: 'https://example.com/bob.png',
            consumerCount: 1,
            consumerReferences: [
              {
                videoNodeId: 'video-1',
                edgeId: 'edge-b',
                referenceNumber: 2,
              },
            ],
          },
        ],
        language: 'en',
        ariaLabel: 'Prompt',
        placeholder: 'Describe the shot',
        hasDownstreamConsumers: true,
        onChange: () => undefined,
        onMentionSelect: () => true,
      }),
    )

  it('keeps valid mention identity around one malformed marker', () => {
    const value = [
      encodeWorkflowAssetMention('asset-a'),
      ' {{hoodmagic:asset:%ZZ}} ',
      encodeWorkflowAssetMention('asset-b'),
    ].join('')
    const markup = renderMentionEditor(value)

    expect(markup).toContain('data-asset-id="asset-a"')
    expect(markup).toContain('data-asset-id="asset-b"')
    expect(markup.match(/data-binding-state="bound"/gu)).toHaveLength(2)
    expect(markup.match(/data-binding-state="broken"/gu)).toHaveLength(1)
  })

  it('does not let an unterminated marker consume a later valid marker', () => {
    const value = `{{hoodmagic:asset:unterminated ${encodeWorkflowAssetMention('asset-b')}`
    const markup = renderMentionEditor(value)

    expect(markup).toContain('data-asset-id="asset-b"')
    expect(markup.match(/data-binding-state="bound"/gu)).toHaveLength(1)
    expect(markup.match(/data-binding-state="broken"/gu)).toHaveLength(1)
  })

  it('controls whole-chip Backspace and Delete for real forward and reverse DOM selections', () => {
    expect(browserAudit.deletion).toHaveLength(4)
    for (const result of browserAudit.deletion) {
      expect(result.rangeStartOffset).toBe(1)
      expect(result.rangeEndOffset).toBe(3)
      expect(result.defaultPrevented).toBe(true)
      expect(result.dispatchResult).toBe(false)
      expect(result.changedValue).toBe('AB')
      if (result.direction === 'forward') {
        expect(result.anchorOffset).toBe(1)
        expect(result.focusOffset).toBe(3)
      } else {
        expect(result.anchorOffset).toBe(3)
        expect(result.focusOffset).toBe(1)
      }
    }
    expect(browserAudit.deletion.map(({ direction, key }) => `${direction}:${key}`)).toEqual([
      'forward:Backspace',
      'forward:Delete',
      'reverse:Backspace',
      'reverse:Delete',
    ])
  })

  it('round-trips mixed and unterminated marker DOM bytes through a real input event', () => {
    const markerA = encodeWorkflowAssetMention('asset-a')
    const markerB = encodeWorkflowAssetMention('asset-b')
    const mixed = `Lead ${markerA} gap {{hoodmagic:asset:%ZZ}} between ${markerB} Tail`
    const unterminated = `Lead {{hoodmagic:asset:unterminated gap ${markerB} Tail`

    expect(browserAudit.serialization.mixed).toBe(`${mixed}!`)
    expect(browserAudit.serialization.unterminated).toBe(`${unterminated}!`)
  })

  it('keeps mention candidates open across keyup while the controlled value prop is still stale', () => {
    expect(browserAudit.queryPersistence.changedValue).toBe('@')
    expect(browserAudit.queryPersistence.afterInputExpanded).toBe('true')
    expect(browserAudit.queryPersistence.afterInputListbox).toBe(true)
    expect(browserAudit.queryPersistence.afterKeyupExpanded).toBe('true')
    expect(browserAudit.queryPersistence.afterKeyupListbox).toBe(true)
  })

  it('keeps mention candidates open after the controlled value prop rebuilds the keyed surface', () => {
    expect(browserAudit.controlledQueryPersistence.changedValue).toBe('@')
    expect(browserAudit.controlledQueryPersistence.surfaceRebuilt).toBe(true)
    expect(browserAudit.controlledQueryPersistence.afterEffectsCaretOffset).toBe(1)
    expect(browserAudit.controlledQueryPersistence.afterEffectsExpanded).toBe('true')
    expect(browserAudit.controlledQueryPersistence.afterEffectsListbox).toBe(true)
  })

  it('keeps mention candidates closed on keyup after Enter selects with a stale controlled prop', () => {
    const result = browserAudit.selectionKeyupPersistence
    expect(result.changedValue).toBe('@')
    expect(result.afterInputExpanded).toBe('true')
    expect(result.afterInputListbox).toBe(true)
    expect(result.selectedAssetId).toBe('asset-a')
    expect(result.selectedValue).toBe(encodeWorkflowAssetMention('asset-a'))
    expect(result.keydownDefaultPrevented).toBe(true)
    expect(result.afterKeydownExpanded).toBe('false')
    expect(result.afterKeydownListbox).toBe(false)
    expect(result.afterKeyupExpanded).toBe('false')
    expect(result.afterKeyupListbox).toBe(false)
  })

  it('handles IME composition, paste, and beforeinput newlines through the mounted editor', () => {
    expect(browserAudit.inputEvents).toEqual({
      compositionBeforeEnd: null,
      compositionAfterEnd: '\u4f60',
      compositionAfterTrailingInput: '\u4f60',
      compositionChangeCount: 1,
      pastedValue: 'AX\nYB',
      pasteDefaultPrevented: true,
      paragraphValue: 'A\nB',
      paragraphDefaultPrevented: true,
      lineBreakValue: 'A\nB',
      lineBreakDefaultPrevented: true,
    })
  })

  it('cycles mention candidates and keeps Escape dismissal stable across keyup', () => {
    const result = browserAudit.keyboardNavigation
    expect(result.initialActiveOption).toMatch(/-option-0$/u)
    expect(result.afterArrowUp).toMatch(/-option-1$/u)
    expect(result.afterArrowDown).toMatch(/-option-0$/u)
    expect(result.arrowUpDefaultPrevented).toBe(true)
    expect(result.arrowDownDefaultPrevented).toBe(true)
    expect(result.escapeDefaultPrevented).toBe(true)
    expect(result.afterEscapeExpanded).toBe('false')
    expect(result.afterEscapeListbox).toBe(false)
    expect(result.afterEscapeKeyupExpanded).toBe('false')
    expect(result.afterEscapeKeyupListbox).toBe(false)
  })

  it('uses a stable render key that changes for every controlled value or restore revision', () => {
    type GetRenderKey = (value: string, revision?: number) => string
    const getRenderKey = (
      promptEditorModel as typeof promptEditorModel & {
        getPromptEditorRenderKey?: GetRenderKey
      }
    ).getPromptEditorRenderKey
    expect(getRenderKey).toBeTypeOf('function')
    if (!getRenderKey) {
      return
    }

    expect(getRenderKey('first', 0)).toBe(getRenderKey('first', 0))
    expect(getRenderKey('second', 0)).not.toBe(getRenderKey('first', 0))

    expect(getRenderKey('first', 1)).not.toBe(getRenderKey('first', 0))
  })

  it('routes an exactly selected marker through controlled deletion', () => {
    type GetDeletionRange = (
      value: string,
      selection: { start: number; end: number },
      direction: 'backward' | 'forward',
    ) => { start: number; end: number } | undefined
    const getDeletionRange = (
      promptEditorModel as typeof promptEditorModel & {
        getPromptMarkerDeletionRange?: GetDeletionRange
      }
    ).getPromptMarkerDeletionRange
    expect(getDeletionRange).toBeTypeOf('function')
    if (!getDeletionRange) {
      return
    }

    const marker = encodeWorkflowAssetMention('asset-a')
    expect(getDeletionRange(`A${marker}B`, { start: 1, end: 1 + marker.length }, 'backward')).toEqual({
      start: 1,
      end: 1 + marker.length,
    })
  })

  it('keeps an escaped query dismissed until value or selection changes', () => {
    type IsDismissed = (
      dismissed: {
        serializedValue: string
        selection: { start: number; end: number }
      },
      serializedValue: string,
      selection: { start: number; end: number },
    ) => boolean
    const isDismissed = (
      promptEditorModel as typeof promptEditorModel & {
        isPromptMentionQueryDismissed?: IsDismissed
      }
    ).isPromptMentionQueryDismissed
    expect(isDismissed).toBeTypeOf('function')
    if (!isDismissed) {
      return
    }

    const dismissed = {
      serializedValue: 'Use @ali',
      selection: { start: 8, end: 8 },
    }
    expect(isDismissed(dismissed, 'Use @ali', { start: 8, end: 8 })).toBe(true)
    expect(isDismissed(dismissed, 'Use @alic', { start: 9, end: 9 })).toBe(false)
    expect(isDismissed(dismissed, 'Use @ali', { start: 7, end: 7 })).toBe(false)
  })

  it('uses one serialization rule for containers, placeholder breaks, and length', () => {
    type SerializeTree = (tree: unknown) => string
    type GetTreeLength = (tree: unknown) => number
    const serializeTree = (
      promptEditorModel as typeof promptEditorModel & {
        serializePromptEditorTree?: SerializeTree
      }
    ).serializePromptEditorTree
    const getTreeLength = (
      promptEditorModel as typeof promptEditorModel & {
        getPromptEditorSerializedLength?: GetTreeLength
      }
    ).getPromptEditorSerializedLength
    expect(serializeTree).toBeTypeOf('function')
    expect(getTreeLength).toBeTypeOf('function')
    if (!serializeTree || !getTreeLength) {
      return
    }

    const blockTree = {
      type: 'element',
      children: [
        { type: 'element', children: [{ type: 'text', text: 'A' }] },
        { type: 'element', children: [{ type: 'text', text: 'B' }] },
      ],
    }
    const placeholderTree = {
      type: 'element',
      children: [{ type: 'element', children: [{ type: 'break' }] }],
    }
    const newlineTree = {
      type: 'element',
      children: [{ type: 'text', text: 'A' }, { type: 'break' }, { type: 'text', text: 'B' }],
    }

    expect(serializeTree(blockTree)).toBe('AB')
    expect(getTreeLength(blockTree)).toBe(2)
    expect(serializeTree(placeholderTree)).toBe('')
    expect(getTreeLength(placeholderTree)).toBe(0)
    expect(serializeTree(newlineTree)).toBe('A\nB')
    expect(getTreeLength(newlineTree)).toBe(3)
  })

  it('keeps the query open when atomic mention binding reports failure', () => {
    type GetOutcome = (succeeded: boolean) => {
      close: boolean
      restoreCaret: boolean
      announcement: 'selected' | 'failed'
    }
    const getOutcome = (
      promptEditorModel as typeof promptEditorModel & {
        getPromptMentionSelectionOutcome?: GetOutcome
      }
    ).getPromptMentionSelectionOutcome
    expect(getOutcome).toBeTypeOf('function')

    if (!getOutcome) {
      return
    }

    expect(getOutcome(false)).toEqual({
      close: false,
      restoreCaret: false,
      announcement: 'failed',
    })
  })

  it('maps marker-label selection endpoints to serialized marker boundaries', () => {
    type ResolveEndpoint = (
      markerStart: number,
      markerEnd: number,
      descendantOffset: number,
      boundary?: 'caret' | 'selection-start' | 'selection-end',
    ) => number
    const resolveEndpoint = (
      promptEditorModel as typeof promptEditorModel & {
        resolvePromptMentionMarkerEndpoint?: ResolveEndpoint
      }
    ).resolvePromptMentionMarkerEndpoint
    expect(resolveEndpoint).toBeTypeOf('function')
    if (!resolveEndpoint) {
      return
    }

    expect(resolveEndpoint(5, 25, 0)).toBe(5)
    expect(resolveEndpoint(5, 25, 1)).toBe(25)
  })

  it('expands a non-collapsed chip-label selection for controlled Backspace and Delete', () => {
    type ResolveEndpoint = (
      markerStart: number,
      markerEnd: number,
      descendantOffset: number,
      boundary?: 'caret' | 'selection-start' | 'selection-end',
    ) => number
    type GetDeletionRange = (
      value: string,
      selection: { start: number; end: number },
      direction: 'backward' | 'forward',
    ) => { start: number; end: number } | undefined
    const resolveEndpoint = (
      promptEditorModel as typeof promptEditorModel & {
        resolvePromptMentionMarkerEndpoint?: ResolveEndpoint
      }
    ).resolvePromptMentionMarkerEndpoint
    const getDeletionRange = (
      promptEditorModel as typeof promptEditorModel & {
        getPromptMarkerDeletionRange?: GetDeletionRange
      }
    ).getPromptMarkerDeletionRange
    expect(resolveEndpoint).toBeTypeOf('function')
    expect(getDeletionRange).toBeTypeOf('function')
    if (!resolveEndpoint || !getDeletionRange) {
      return
    }

    const marker = encodeWorkflowAssetMention('asset-a')
    const markerRange = { start: 1, end: 1 + marker.length }
    const selection = {
      start: resolveEndpoint(markerRange.start, markerRange.end, 1, 'selection-start'),
      end: resolveEndpoint(markerRange.start, markerRange.end, 3, 'selection-end'),
    }

    expect(selection).toEqual(markerRange)
    expect(getDeletionRange(`A${marker}B`, selection, 'backward')).toEqual(markerRange)
    expect(getDeletionRange(`A${marker}B`, selection, 'forward')).toEqual(markerRange)
  })

  it('clamps a stale active option when filtered candidates shrink', () => {
    type ClampIndex = (activeIndex: number, candidateCount: number) => number
    const clampIndex = (
      promptEditorModel as typeof promptEditorModel & {
        clampPromptMentionActiveIndex?: ClampIndex
      }
    ).clampPromptMentionActiveIndex
    expect(clampIndex).toBeTypeOf('function')
    if (!clampIndex) {
      return
    }

    expect(clampIndex(4, 2)).toBe(1)
    expect(clampIndex(4, 0)).toBe(0)
    expect(clampIndex(-1, 2)).toBe(0)
  })

  it('distinguishes no downstream videos from an empty candidate search', () => {
    type GetEmptyMessage = (language: 'zh' | 'en', hasDownstreamConsumers: boolean) => string
    const getEmptyMessage = (
      promptEditorModel as typeof promptEditorModel & {
        getPromptMentionEmptyMessage?: GetEmptyMessage
      }
    ).getPromptMentionEmptyMessage
    expect(getEmptyMessage).toBeTypeOf('function')
    if (!getEmptyMessage) {
      return
    }

    expect(getEmptyMessage('en', false)).toBe('Connect a video node first.')
    expect(getEmptyMessage('en', true)).toBe('No matching assets.')
  })

  it('formats partial binding counts and per-consumer reference numbers', () => {
    type GetPresentation = (
      candidate: {
        assetId: string
        mediaType: 'Image' | 'Video' | 'Audio'
        consumerCount: number
        consumerReferences: readonly { videoNodeId: string; edgeId: string; referenceNumber: number }[]
      },
      language: 'zh' | 'en',
    ) => { mediaLabel: string; assetIdSuffix: string; summary: string; references: string[] }
    const getPresentation = (
      promptEditorModel as typeof promptEditorModel & {
        getPromptMentionCandidatePresentation?: GetPresentation
      }
    ).getPromptMentionCandidatePresentation
    expect(getPresentation).toBeTypeOf('function')
    if (!getPresentation) return
    const presentation = getPresentation(
      {
        assetId: 'asset-video-12345678',
        mediaType: 'Video',
        consumerCount: 2,
        consumerReferences: [{ videoNodeId: 'video-1', edgeId: 'edge-image-1', referenceNumber: 1 }],
      },
      'en',
    )
    expect(presentation).toEqual({
      mediaLabel: 'Video',
      assetIdSuffix: 'ID …12345678',
      summary: '1/2 connected',
      references: ['video-1 · Reference 1'],
    })
  })
})
