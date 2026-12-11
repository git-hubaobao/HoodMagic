import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

type MediaInteractionAudit = Readonly<{
  imageSelectionMutations: number
  imageViewerUsesCurrentArtifact: boolean
  imageVersionCount: number
  inspectorPreviewPreservesSelection: boolean
  resumeCalls: readonly string[]
  selectionCalls: readonly (readonly string[])[]
  sensitiveDiagnosticsHidden: boolean
  videoPreviewOpensComposer: boolean
  videoSelectionModifierEventsBubble: boolean
  videoViewerUsesCurrentArtifact: boolean
  videoVersionCount: number
  videoGeometryAudit: readonly boolean[]
  canvasViewerAudit: readonly boolean[]
  canvasViewerGeometry: Readonly<Record<string, unknown>>
}>

const browserAuditModule = `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ReactFlowProvider } from "@xyflow/react";
import { createPrimaryWorkflow } from "@hoodmagic/video-core";
import { ImageGenerationWorkflowNode } from "/src/renderer/src/components/workflow/ImageGenerationWorkflowNode.tsx";
import { VideoGenerationWorkflowNode } from "/src/renderer/src/components/workflow/VideoGenerationWorkflowNode.tsx";
import { ImageGenerationInspector } from "/src/renderer/src/components/workflow/ImageGenerationInspector.tsx";
import { VideoGenerationInspector } from "/src/renderer/src/components/workflow/VideoGenerationInspector.tsx";
import { WorkflowNodeActionsProvider } from "/src/renderer/src/components/workflow/WorkflowNodes.tsx";
import { CanvasMediaWindowEntryProvider } from "/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowEntryContext.tsx";
import "/src/renderer/src/styles/renderer.css";

const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await new Promise((resolve) => setTimeout(resolve, 0));
};
const openViewer = async (trigger) => {
  trigger?.closest('[data-media-viewer-preview]')?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await settle();
  trigger?.click();
  await settle();
};
const closeViewer = async () => {
  document.body.querySelector('button[aria-label="Close preview"]')?.click();
  await settle();
};
const withControlModifier = (event) => {
  Object.defineProperty(event, "ctrlKey", { configurable: true, value: true });
  return event;
};
const run = (id, status) => ({ id, status, acceptedAt: "2026-08-09T00:00:00.000Z" });
const artifact = (mediaKind, id, runId, url, availability = "available", outputIndex = 0) => ({
  id,
  runId,
  workflowId: "generation-media-preview-workflow",
  nodeId: mediaKind + "-node",
  mediaKind,
  role: "primary",
  outputIndex,
  isPrimary: outputIndex === 0,
  availability,
  locator: { kind: "controlled_local", url },
  contentIdentity: "sha256:" + id.padEnd(64, "0"),
  metadata: { providerTaskId: "provider-task-hidden", usage: { tokens: 999 } },
  createdAt: "2026-08-09T00:00:00.000Z",
});

window.__runGenerationMediaPreviewAudit = async () => {
  const workflow = createPrimaryWorkflow("generation-media-preview-workflow", "2026-08-09T00:00:00.000Z");
  const imageNode = {
    id: "image-node",
    type: "image_generation",
    position: { x: 0, y: 0 },
    data: {
      label: "Image node",
      prompt: "A sunlit lake",
      providerProfileId: "image-provider",
      modelConfigId: "image-model",
      size: "1024x1024",
      quality: "high",
      outputFormat: "png",
      count: 1,
    },
  };
  const videoNode = {
    id: "video-node",
    type: "video_generation",
    position: { x: 320, y: 0 },
    data: {
      label: "Video node",
      prompt: "A sunlit lake moves in the wind",
      provider: "hoodmagic",
      model: "video-model",
      resolution: "720p",
      ratio: "16:9",
      duration: 5,
      generateAudio: false,
      enableWebSearch: false,
      watermark: false,
      returnLastFrame: false,
    },
  };
  const currentImage = artifact(
    "image",
    "image-current",
    "image-current-run",
    "hoodmagic-image://artifact/image-current",
  );
  const olderImage = artifact(
    "image",
    "image-older",
    "image-older-run",
    "hoodmagic-image://artifact/image-older",
  );
  const missingImage = artifact("image", "image-missing", "image-current-run", "hoodmagic-image://missing", "missing", 1);
  const failedImage = artifact("image", "image-failed", "image-failed-run", "hoodmagic-image://failed");
  const currentVideo = artifact("video", "video-current", "video-current-run", "hoodmagic-media://artifact/video-current");
  currentVideo.metadata.videoInputMediaFacts = { width: 768, height: 1024 };
  const olderVideo = artifact("video", "video-older", "video-older-run", "hoodmagic-media://artifact/video-older");
  const missingVideo = artifact("video", "video-missing", "video-current-run", "hoodmagic-video://missing", "missing", 1);
  const failedVideo = artifact("video", "video-failed", "video-failed-run", "hoodmagic-video://failed");
  const imageRuns = [run("image-current-run", "succeeded"), run("image-older-run", "succeeded"), run("image-failed-run", "failed")];
  const videoRuns = [run("video-current-run", "succeeded"), run("video-older-run", "succeeded"), run("video-failed-run", "failed")];
  const imageView = {
    runtimeV2Enabled: true,
    runs: imageRuns,
    artifacts: [currentImage, olderImage, missingImage, failedImage],
    activeArtifact: currentImage,
    selection: {
      id: "image-selection",
      workflowId: workflow.id,
      nodeId: imageNode.id,
      policy: "pinned",
      availability: "available",
      revision: 1,
      hasNewerVersion: false,
      runId: currentImage.runId,
      artifactId: currentImage.id,
      updatedAt: "2026-08-09T00:00:00.000Z",
    },
  };
  const videoView = {
    runtimeV2Enabled: true,
    runs: videoRuns,
    artifacts: [currentVideo, olderVideo, missingVideo, failedVideo],
    activeArtifact: currentVideo,
    selection: {
      id: "video-selection",
      workflowId: workflow.id,
      nodeId: videoNode.id,
      policy: "pinned",
      availability: "available",
      revision: 1,
      hasNewerVersion: false,
      runId: currentVideo.runId,
      artifactId: currentVideo.id,
      updatedAt: "2026-08-09T00:00:00.000Z",
    },
  };
  workflow.nodes = [...workflow.nodes, imageNode, videoNode];
  const calls = { imageSelectionMutations: 0, nodeOpens: [], nodeDetails: [], selectionCalls: [], resumeCalls: [], nativeOpens: [], flushes: 0 };
  const api = { openCanvasMediaWindow: async request => { calls.nativeOpens.push(request);return {sessionId:'native-'+calls.nativeOpens.length,mode:request.initialMode}; } };
  const nativeScope = children => createElement(CanvasMediaWindowEntryProvider, {
    api, workflow, readWorkflow: () => workflow,
    flushWorkflow: async () => { calls.flushes++; return workflow; }, language: 'en',
  }, children);
  const actions = {
    language: "en",
    workflow,
    runsByNodeId: new Map(),
    runningNodeIds: new Set(),
    modifiedNodeIds: new Set(),
    mutationsDisabled: false,
    imageArtifacts: [],
    imageGenerationViews: new Map([[imageNode.id, imageView]]),
    videoGenerationViews: new Map([[videoNode.id, videoView]]),
    imageModelOptions: [],
    videoModelOptions: [],
    getMentionCandidates: () => [],
    hasMentionConsumers: () => false,
    onPromptChange: () => undefined,
    onPromptMentionSelect: () => false,
    onRunNode: () => undefined,
    getRunDisabledReason: () => undefined,
    onUpdateImage: () => undefined,
    onUpdateVideo: () => undefined,
    onOpenNodeComposer: (nodeId) => calls.nodeOpens.push(nodeId),
    onOpenNodeDetails: (nodeId) => calls.nodeDetails.push(nodeId),
    onPinImageArtifact: () => { calls.imageSelectionMutations += 1; },
  };
  const host = document.createElement("div");
  document.body.append(host);
  const videoSelectionModifierEvents = { click: 0, pointerdown: 0 };
  const recordVideoSelectionModifierEvent = (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) {
      videoSelectionModifierEvents[event.type] += 1;
    }
  };
  host.addEventListener("click", recordVideoSelectionModifierEvent);
  host.addEventListener("pointerdown", recordVideoSelectionModifierEvent);
  const root = createRoot(host);
  flushSync(() => root.render(nativeScope(createElement(ReactFlowProvider, null,
    createElement(WorkflowNodeActionsProvider, { value: actions },
      createElement("div", null,
        createElement(ImageGenerationWorkflowNode, { id: imageNode.id, type: imageNode.type, data: imageNode.data, selected: true }),
        createElement(VideoGenerationWorkflowNode, { id: videoNode.id, type: videoNode.type, data: videoNode.data, selected: true }),
      ),
    ),
  ))));

  const imageTrigger = host.querySelector('[data-media-viewer-trigger="image"]');
  await openViewer(imageTrigger);
  const imageRequest = calls.nativeOpens.at(-1);
  const imageViewerUsesCurrentArtifact = imageRequest?.source.kind === 'generation_artifact' &&
    imageRequest.source.runId === currentImage.runId && imageRequest.source.artifactId === currentImage.id;
  const canvasViewerAudit = [
    !host.inert, !document.querySelector('[role="dialog"]'), calls.flushes === 1,
    imageRequest?.workflowId === workflow.id && imageRequest?.workspaceItemId === workflow.projectId &&
      imageRequest?.nodeId === imageNode.id && imageRequest?.target.kind === 'derived' && imageRequest?.initialMode === 'preview',
  ];
  const canvasViewerGeometry = { requests: calls.nativeOpens, viewport: [innerWidth, innerHeight] };

  const videoPreview = host.querySelector('[data-media-viewer-preview="video"]');
  videoPreview?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  videoPreview?.dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
  videoPreview?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, button: 0 }));
  await settle();
  const videoPreviewOpensComposer =
    calls.nodeOpens.length === 1 && calls.nodeOpens[0] === videoNode.id && calls.nodeDetails.length === 0;
  videoPreview?.dispatchEvent(withControlModifier(new PointerEvent('pointerdown', { bubbles: true, button: 0 })));
  videoPreview?.dispatchEvent(withControlModifier(new MouseEvent('click', { bubbles: true, button: 0 })));
  await settle();
  const videoSelectionModifierEventsBubble =
    videoSelectionModifierEvents.pointerdown === 1 && videoSelectionModifierEvents.click === 1;
  const videoTrigger = host.querySelector('[data-media-viewer-trigger="video"]');
  await openViewer(videoTrigger);
  const videoRequest = calls.nativeOpens.at(-1);
  const videoViewerUsesCurrentArtifact = videoRequest?.source.kind === 'generation_artifact' &&
    videoRequest.source.runId === currentVideo.runId && videoRequest.source.artifactId === currentVideo.id;
  canvasViewerAudit.push(!document.querySelector('[role="dialog"] video'));

  const renderVideo = () => flushSync(() => root.render(nativeScope(createElement(ReactFlowProvider, null,
    createElement(WorkflowNodeActionsProvider, { value: { ...actions } },
      createElement(VideoGenerationWorkflowNode, { id: videoNode.id, type: videoNode.type, data: { ...videoNode.data }, selected: true }),
    ),
  ))));
  const shape = (width, height) => {
    const style = host.querySelector('.workflow-node-video-generator')?.style;
    return style?.getPropertyValue('--canvas-media-node-width') === width + 'px' && style?.getPropertyValue('--canvas-media-node-height') === height + 'px';
  };
  renderVideo();
  const videoGeometryAudit = [shape(192, 256), host.querySelector('video')?.style.objectFit === 'contain'];
  videoNode.data.ratio = '1:1';
  renderVideo();
  videoGeometryAudit.push(shape(192, 256));
  olderVideo.metadata = { videoInputMediaFacts: { width: 1920, height: 1080 } };
  videoView.activeArtifact = olderVideo;
  renderVideo();
  videoGeometryAudit.push(shape(256, 144));
  videoView.activeArtifact = { ...olderVideo, id: 'unknown', locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/unknown' }, metadata: {} };
  renderVideo();
  const oldVideo = host.querySelector('video');
  Object.defineProperties(oldVideo, {
    currentSrc: { configurable: true, value: 'hoodmagic-media://artifact/unknown' },
    videoWidth: { configurable: true, value: 1080 },
    videoHeight: { configurable: true, value: 1920 },
  });
  flushSync(() => oldVideo.dispatchEvent(new Event('loadedmetadata')));
  videoGeometryAudit.push(shape(144, 256));
  videoView.activeArtifact = currentVideo;
  renderVideo();
  flushSync(() => oldVideo.dispatchEvent(new Event('loadedmetadata')));
  videoGeometryAudit.push(shape(192, 256), !oldVideo.isConnected);

  flushSync(() => root.render(nativeScope(createElement("div", null,
    createElement(ImageGenerationInspector, {
      language: "en", view: imageView, disabled: false,
      onCancel: () => undefined, onRetry: () => undefined,
      onPin: (runId, artifactId) => calls.selectionCalls.push(["image", runId, artifactId]),
      onResumeAuto: () => calls.resumeCalls.push("image"),
      onCreateResult: () => undefined, onDownload: () => undefined, onReveal: () => undefined, isPending: () => false,
    }),
    createElement(VideoGenerationInspector, {
      language: "en", view: videoView, disabled: false,
      onCancel: () => undefined, onRetry: () => undefined,
      onPin: (runId, artifactId) => calls.selectionCalls.push(["video", runId, artifactId]),
      onResumeAuto: () => calls.resumeCalls.push("video"), onReconcile: () => undefined,
    }),
  ))));

  const imagePanel = host.querySelector('[data-generation-versions="image"]');
  const videoPanel = host.querySelector('[data-generation-versions="video"]');
  const imageVersionCount = imagePanel?.querySelectorAll('[data-generation-version]').length ?? 0;
  const videoVersionCount = videoPanel?.querySelectorAll('[data-generation-version]').length ?? 0;
  await openViewer(imagePanel?.querySelector('[data-media-viewer-trigger="image"]'));
  const inspectorPreviewPreservesSelection = calls.selectionCalls.length === 0 && calls.nativeOpens.at(-1)?.source.artifactId === currentImage.id;
  await openViewer(imagePanel?.querySelector('[data-artifact-id="image-older"] [data-media-viewer-trigger="image"]'));
  const historyRequest = calls.nativeOpens.at(-1);
  canvasViewerAudit.push(historyRequest?.source.runId === olderImage.runId && historyRequest?.source.artifactId === olderImage.id && historyRequest?.nodeId === olderImage.nodeId && calls.selectionCalls.length === 0);
  imagePanel?.querySelector('[data-artifact-id="image-older"] [data-generation-version-select]')?.click();
  videoPanel?.querySelector('[data-artifact-id="video-older"] [data-generation-version-select]')?.click();
  imagePanel?.querySelector('[data-generation-versions-resume-auto]')?.click();
  videoPanel?.querySelector('[data-generation-versions-resume-auto]')?.click();
  await settle();
  const sensitiveDiagnosticsHidden = !host.textContent.includes("provider-task-hidden") && !host.textContent.includes("999");
  const result = {
    imageSelectionMutations: calls.imageSelectionMutations,
    imageViewerUsesCurrentArtifact,
    imageVersionCount,
    inspectorPreviewPreservesSelection,
    resumeCalls: calls.resumeCalls,
    selectionCalls: calls.selectionCalls,
    sensitiveDiagnosticsHidden,
    videoPreviewOpensComposer,
    videoSelectionModifierEventsBubble,
    videoViewerUsesCurrentArtifact,
    videoVersionCount,
    videoGeometryAudit,
    canvasViewerAudit,
    canvasViewerGeometry,
  };
  root.unmount();
  host.remove();
  return result;
};
import { runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
runRendererAudit(() => window.__runGenerationMediaPreviewAudit());
`

const runBrowserAudit = async (): Promise<MediaInteractionAudit> => {
  const { result } = await runElectronRendererAudit<MediaInteractionAudit>({
    label: 'generation-media-preview',
    module: browserAuditModule,
    timeoutMs: 40_000,
  })
  return result
}

describe('Generation media preview interactions', () => {
  it('opens V2 active media without changing selection and opens Composer from video preview clicks', async () => {
    const { canvasViewerGeometry, ...audit } = await runBrowserAudit()
    expect(audit, JSON.stringify(canvasViewerGeometry)).toEqual({
      imageSelectionMutations: 0,
      imageViewerUsesCurrentArtifact: true,
      imageVersionCount: 2,
      inspectorPreviewPreservesSelection: true,
      resumeCalls: ['image', 'video'],
      selectionCalls: [
        ['image', 'image-older-run', 'image-older'],
        ['video', 'video-older-run', 'video-older'],
      ],
      sensitiveDiagnosticsHidden: true,
      videoPreviewOpensComposer: true,
      videoSelectionModifierEventsBubble: true,
      videoViewerUsesCurrentArtifact: true,
      videoVersionCount: 2,
      videoGeometryAudit: [true, true, true, true, true, true, true],
      canvasViewerAudit: [true, true, true, true, true, true],
    })
  }, 60_000)
})
