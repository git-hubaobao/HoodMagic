import { createPrimaryWorkflow, type WorkflowEdge } from '@hoodmagic/video-core'
import { describe, expect, it } from 'vitest'
import { runElectronRendererAudit } from '../../../../../test-support/runElectronRendererAudit'

import {
  backgroundPreflightNodes,
  projectCanvasPreflightDiagnostic,
  shouldProjectCanvasPreflightDiagnostics,
} from './useCanvasRunPreflightDiagnostics'

type PreflightDiagnosticsAudit = Readonly<{
  afterCurrentPreflight: readonly (readonly [string, string | null])[]
  afterMismatchedMainRevision: readonly (readonly [string, string | null])[]
  afterRevisionChange: readonly (readonly [string, string | null])[]
  afterStalePreflight: readonly (readonly [string, string | null])[]
  audioLanguageSwitch: Readonly<{ chinese: string; english: string; requestCount: number }>
  queue: Readonly<{
    allTargetsChecked: number
    coalescedEventRequests: number
    eventPriorityTarget: string
    maximumActive: number
    remountTargetsChecked: number
    staleEventIgnored: boolean
    staleRevisionIgnored: boolean
    transientDiagnostic: string | null
    unmountedBeforeInvocation: number
  }>
  partialSettlement: readonly (readonly [string, string | null])[]
  settledDiagnostics: readonly (readonly [string, string | null])[]
}>

const browserAuditModule = `
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { createPrimaryWorkflow, createStoryboardRowEdge } from "@hoodmagic/video-core";
import { useCanvasRunPreflightDiagnostics } from "/src/renderer/src/features/canvas/hooks/useCanvasRunPreflightDiagnostics.ts";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const waitFor = async (predicate, description) => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await settle();
  }
  throw new Error("Timed out waiting for " + description);
};
const generationNode = (id) => ({
  id,
  type: "image_generation",
  position: { x: 0, y: 0 },
  data: {},
});
const workflow = (id, revision, nodeIds) => ({
  ...createPrimaryWorkflow(id, "2026-08-10T00:00:00.000Z"),
  revision,
  nodes: nodeIds.map(generationNode),
  edges: [],
});
const diagnostics = (value) => Array.from(value.entries()).map(([nodeId, diagnostic]) => [nodeId, diagnostic ?? null]);
const successfulPreflight = (request) => ({
  diagnostics: [],
  nodeId: request.nodeId,
  ok: true,
  workflowId: request.workflowId,
  workflowRevision: request.expectedWorkflowRevision,
});
const failedPreflight = (request, message, code = "missing_input", portId = "prompt") => ({
  diagnostics: [{ code, message, nodeId: request.nodeId, portId, retryable: true }],
  nodeId: request.nodeId,
  ok: false,
  workflowId: request.workflowId,
  workflowRevision: request.expectedWorkflowRevision,
});

let activePreflights = 0;
let maximumActivePreflights = 0;
const createAuditHarness = () => {
  const report = { renders: [], requests: [] };
  const listeners = new Set();
  const api = {
    onStoryboardChanged: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    preflightCanvasNodeGeneration: (request) => new Promise((resolve, reject) => {
      maximumActivePreflights = Math.max(maximumActivePreflights, ++activePreflights);
      const entry = {
        ...request,
        settled: false,
        resolve: (value) => {
          if (entry.settled) return;
          entry.settled = true;
          activePreflights -= 1;
          resolve(value);
        },
        reject: () => {
          if (entry.settled) return;
          entry.settled = true;
          activePreflights -= 1;
          reject(new Error("Transient IPC failure."));
        },
      };
      report.requests.push(entry);
    }),
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const Harness = ({ currentWorkflow, language }) => {
    const result = useCanvasRunPreflightDiagnostics({
      api,
      language,
      persistence: { status: "idle", acknowledgedRevision: currentWorkflow.revision },
      workflow: currentWorkflow,
    });
    report.renders.push({ workflowId: currentWorkflow.id, diagnostics: diagnostics(result.diagnostics) });
    return null;
  };
  const render = (currentWorkflow, language = "en") =>
    flushSync(() => root.render(createElement(Harness, { currentWorkflow, language })));
  const latestDiagnostics = (workflowId) => {
    const renders = report.renders.filter((render) => render.workflowId === workflowId);
    return renders[renders.length - 1]?.diagnostics ?? [];
  };
  const requestFor = (workflowId, nodeId, expectedWorkflowRevision) => {
    const request = report.requests.find((candidate) =>
      candidate.workflowId === workflowId &&
      candidate.nodeId === nodeId &&
      (expectedWorkflowRevision === undefined || candidate.expectedWorkflowRevision === expectedWorkflowRevision),
    );
    if (!request) throw new Error("Missing preflight request for " + workflowId + "/" + nodeId);
    return request;
  };
  let disposed = false;
  return { latestDiagnostics, render, report, requestFor, emit: (event) => listeners.forEach((listener) => listener(event)), dispose: () => { if (disposed) return; disposed = true; root.unmount(); host.remove(); } };
};

const runAudioLanguageSwitchAudit = async () => {
  const harness = createAuditHarness();
  try {
    const graph = {
      ...workflow("audio-language", 1, []),
      nodes: [{ ...generationNode("audio"), type: "audio_generation" }],
    };
    harness.render(graph, "zh");
    await waitFor(() => harness.report.requests.length === 1, "the audio preflight");
    const request = harness.requestFor(graph.id, "audio");
    request.resolve({
      ...failedPreflight(request, "The selected Canvas model is not configured or available.", "model_unconfigured", "model"),
      mediaKind: "audio",
    });
    await waitFor(() => harness.latestDiagnostics(graph.id).length === 1, "the audio diagnostic");
    const chinese = harness.latestDiagnostics(graph.id)[0][1];
    harness.render(graph, "en");
    await settle();
    const english = harness.latestDiagnostics(graph.id)[0]?.[1];
    return { chinese, english, requestCount: harness.report.requests.length };
  } finally {
    harness.dispose();
  }
};

window.__runCanvasPreflightDiagnosticsAudit = async () => {
  const partial = createAuditHarness();
  try {
    const partialWorkflow = workflow("partial-workflow", 3, ["image-a", "image-b"]);
    partial.render(partialWorkflow);
    await waitFor(() => partial.report.requests.length === 2, "the partial workflow preflights");
    partial.requestFor(partialWorkflow.id, "image-a").resolve(failedPreflight(partial.requestFor(partialWorkflow.id, "image-a"), "Prompt artifact is required."));
    await waitFor(
      () => JSON.stringify(partial.latestDiagnostics(partialWorkflow.id)) === JSON.stringify([["image-a", "Prompt artifact is required."]]),
      "the independently settled diagnostic",
    );
    const partialSettlement = partial.latestDiagnostics(partialWorkflow.id);
    partial.requestFor(partialWorkflow.id, "image-b").resolve(successfulPreflight(partial.requestFor(partialWorkflow.id, "image-b")));
    await waitFor(
      () => JSON.stringify(partial.latestDiagnostics(partialWorkflow.id)) === JSON.stringify([
        ["image-a", "Prompt artifact is required."],
        ["image-b", null],
      ]),
      "the complete partial workflow diagnostics",
    );
    const settledDiagnostics = partial.latestDiagnostics(partialWorkflow.id);

    const revision = createAuditHarness();
    try {
      const oldWorkflow = workflow("revision-workflow", 5, ["shared-image"]);
      revision.render(oldWorkflow);
      await waitFor(() => revision.report.requests.length === 1, "the old revision preflight");

      const currentWorkflow = workflow("revision-workflow", 6, ["shared-image"]);
      revision.render(currentWorkflow);
      const afterRevisionChange = revision.latestDiagnostics(currentWorkflow.id);
      await waitFor(() => revision.report.requests.length === 2, "the current revision preflight");
      revision.requestFor(oldWorkflow.id, "shared-image", oldWorkflow.revision).resolve(
        failedPreflight(revision.requestFor(oldWorkflow.id, "shared-image", oldWorkflow.revision), "Stale revision diagnostic."),
      );
      await settle();
      const afterStalePreflight = revision.latestDiagnostics(currentWorkflow.id);

      const mismatchedRequest = revision.requestFor(currentWorkflow.id, "shared-image", currentWorkflow.revision);
      const renderCountBeforeMismatchedMainRevision = revision.report.renders.length;
      mismatchedRequest.resolve({
        ...failedPreflight(mismatchedRequest, "Mismatched Main revision diagnostic."),
        workflowRevision: 7,
      });
      await waitFor(
        () => revision.report.renders.length > renderCountBeforeMismatchedMainRevision,
        "the mismatched Main revision settlement",
      );
      const afterMismatchedMainRevision = revision.latestDiagnostics(currentWorkflow.id);

      const verifiedWorkflow = workflow("revision-workflow", 7, ["shared-image"]);
      revision.render(verifiedWorkflow);
      await waitFor(() => revision.report.requests.length === 3, "the verified revision preflight");
      revision.requestFor(verifiedWorkflow.id, "shared-image", verifiedWorkflow.revision).resolve(
        successfulPreflight(revision.requestFor(verifiedWorkflow.id, "shared-image", verifiedWorkflow.revision)),
      );
      await waitFor(
        () => JSON.stringify(revision.latestDiagnostics(verifiedWorkflow.id)) === JSON.stringify([["shared-image", null]]),
        "the verified revision diagnostic",
      );
      return {
        afterCurrentPreflight: revision.latestDiagnostics(verifiedWorkflow.id),
        afterMismatchedMainRevision,
        afterRevisionChange,
        afterStalePreflight,
        partialSettlement,
        settledDiagnostics,
      };
    } finally {
      revision.dispose();
    }
  } finally {
    partial.dispose();
  }
};

const storyboardWorkflow = (id, revision) => {
  const source = {
    id: "source",
    type: "storyboard_source",
    position: { x: 0, y: 0 },
    data: { bookId: "book", rowScope: { kind: "all" } },
  };
  const targets = Array.from({ length: 100 }, (_, index) => ({
    ...generationNode("target-" + index), type: "video_generation",
  }));
  return {
    ...workflow(id, revision, []),
    nodes: [source, ...targets],
    edges: targets.map((target, index) => createStoryboardRowEdge(source, "row-" + index, target.id, "edge-" + index)),
  };
};
const rowEvent = (sequence, row) => ({
  bookId: "book", sequence, operationId: "event-" + sequence,
  changedRowIds: [row], changedColumnIds: [], changedCellIds: [],
  structureChanged: false, effectiveInputsMayHaveChanged: true,
});
const drain = async (harness, graph) => {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    for (const request of harness.report.requests) {
      if (!request.settled) request.resolve(successfulPreflight(request));
    }
    await settle();
    if (harness.latestDiagnostics(graph.id).length === 100) return;
  }
  throw new Error("Did not check every storyboard target.");
};
const runQueueAudit = async () => {
  maximumActivePreflights = activePreflights;
  const harnesses = [];
  const createTrackedHarness = () => { const harness = createAuditHarness(); harnesses.push(harness); return harness; };
  const batch = createTrackedHarness();
  let eventPriorityTarget;
  let transientDiagnostic;
  let staleEventIgnored;
  let coalescedEventRequests;
  try {
    const immediate = createTrackedHarness();
    immediate.render(storyboardWorkflow("unmounted-before-invocation", 1));
    immediate.dispose();
    await settle();
    const unmountedBeforeInvocation = immediate.report.requests.length;
    const graph = storyboardWorkflow("queue-workflow", 1);
    batch.render(graph);
    await waitFor(() => batch.report.requests.length === 4, "four initial queue slots");
    batch.emit(rowEvent(1, "row-99"));
    batch.emit(rowEvent(2, "row-99"));
    batch.report.requests[0].resolve(successfulPreflight(batch.report.requests[0]));
    await waitFor(() => batch.report.requests.length === 5, "prioritized coalesced event");
    eventPriorityTarget = batch.report.requests[4].nodeId;
    batch.report.requests[4].reject();
    await waitFor(() => batch.latestDiagnostics(graph.id).some(([id]) => id === "target-99"), "transient projection");
    transientDiagnostic = batch.latestDiagnostics(graph.id).find(([id]) => id === "target-99")[1];
    await drain(batch, graph);
    const allTargetsChecked = new Set(batch.report.requests.map((request) => request.nodeId)).size;
    if (batch.report.requests.length !== 100) throw new Error("Pending row events were not coalesced.");
    batch.emit(rowEvent(3, "row-0"));
    await waitFor(() => batch.report.requests.length === 101, "active row refresh");
    batch.emit(rowEvent(4, "row-0"));
    batch.emit(rowEvent(5, "row-0"));
    await settle();
    if (batch.report.requests.length !== 101) throw new Error("Duplicate active identity was admitted.");
    batch.report.requests[100].resolve(failedPreflight(batch.report.requests[100], "Stale row result."));
    await waitFor(() => batch.report.requests.length === 102, "latest row refresh");
    staleEventIgnored = !batch.latestDiagnostics(graph.id).some(([, message]) => message === "Stale row result.");
    batch.report.requests[101].resolve(failedPreflight(batch.report.requests[101], "Latest row result."));
    await waitFor(() => batch.latestDiagnostics(graph.id).some(([, message]) => message === "Latest row result."), "latest row diagnostic");
    coalescedEventRequests = batch.report.requests.length - 100;
    batch.dispose();

    const revisions = createTrackedHarness();
    const oldGraph = storyboardWorkflow("revision-queue", 1);
    revisions.render(oldGraph);
    await waitFor(() => revisions.report.requests.length === 4, "old revision active slots");
    const nextGraph = storyboardWorkflow("revision-queue", 2);
    revisions.render(nextGraph);
    await settle();
    if (revisions.report.requests.length !== 4) throw new Error("Revision cleanup released active slots.");
    for (const request of revisions.report.requests) request.resolve(failedPreflight(request, "Stale revision."));
    await waitFor(() => revisions.report.requests.length === 8, "replacement revision slots");
    const staleRevisionIgnored = revisions.latestDiagnostics(nextGraph.id).length === 0;
    revisions.dispose();

    const remount = createTrackedHarness();
    const remountedGraph = storyboardWorkflow("remounted-queue", 1);
    try {
      remount.render(remountedGraph);
      await settle();
      if (remount.report.requests.length !== 0) throw new Error("Unmount released active slots.");
      for (const request of revisions.report.requests) {
        if (!request.settled) request.reject();
      }
      await waitFor(() => remount.report.requests.length === 4, "remount after original IPC rejection");
      await drain(remount, remountedGraph);
      if (revisions.report.requests.length !== 8) throw new Error("Unmounted pending work was not cancelled.");
      return {
        allTargetsChecked,
        coalescedEventRequests,
        eventPriorityTarget,
        maximumActive: maximumActivePreflights,
        remountTargetsChecked: remount.report.requests.length,
        staleEventIgnored,
        staleRevisionIgnored,
        transientDiagnostic,
        unmountedBeforeInvocation,
      };
    } finally {
      remount.dispose();
    }
  } finally {
    for (const harness of harnesses.reverse()) harness.dispose();
  }
};

import { runRendererAudit } from '/src/test-support/rendererAuditClient.ts';
runRendererAudit(async () => ({
  ...await window.__runCanvasPreflightDiagnosticsAudit(),
  audioLanguageSwitch: await runAudioLanguageSwitchAudit(),
  queue: await runQueueAudit(),
}));
`

const runPreflightDiagnosticsAudit = async (): Promise<PreflightDiagnosticsAudit> => {
  const { result } = await runElectronRendererAudit<PreflightDiagnosticsAudit>({
    label: 'canvas-preflight-diagnostics',
    module: browserAuditModule,
    timeoutMs: 40_000,
  })
  return result
}

describe('projectCanvasPreflightDiagnostic', () => {
  it('keeps the Main message for other media kinds or diagnostic codes in Chinese', () => {
    const message = 'The selected Canvas model is not configured or available.'
    const response = {
      diagnostics: [{ code: 'model_unconfigured', message, nodeId: 'node-1', portId: 'model' }],
      nodeId: 'node-1',
      ok: false,
      workflowId: 'workflow-1',
      workflowRevision: 7,
    }
    expect(projectCanvasPreflightDiagnostic({ ...response, mediaKind: 'image' }, 'zh').diagnostic).toBe(message)
    expect(
      projectCanvasPreflightDiagnostic({
        ...response,
        mediaKind: 'audio',
        diagnostics: [{ code: 'missing_input', message: 'An input is required.', nodeId: 'node-1', portId: 'prompt' }],
      }, 'zh').diagnostic,
    ).toBe('An input is required.')
  })

  it('keeps Main canonical revisions so a stale conflict cannot disable the current Canvas revision', () => {
    const result = projectCanvasPreflightDiagnostic({
      diagnostics: [
        {
          code: 'revision_conflict',
          message: 'The Canvas workflow changed before generation started.',
          nodeId: 'image-1',
          portId: 'graph',
          retryable: true,
        },
      ],
      nodeId: 'image-1',
      ok: false,
      workflowId: 'workflow-1',
      workflowRevision: 8,
    })

    expect(result).toEqual({
      diagnostic: 'The Canvas workflow changed before generation started.',
      workflowRevision: 8,
    })
  })

  it('does not manufacture a renderer diagnostic for a successful Main preflight', () => {
    expect(
      projectCanvasPreflightDiagnostic({
        diagnostics: [],
        nodeId: 'image-1',
        ok: true,
        workflowId: 'workflow-1',
        workflowRevision: 7,
      }),
    ).toEqual({ workflowRevision: 7 })
  })
})

describe('backgroundPreflightNodes', () => {
  const base = createPrimaryWorkflow('preflight', '2026-08-10T00:00:00.000Z')
  const [prompt, video] = base.nodes
  const [edge] = base.edges
  if (!prompt || !video || !edge) throw new Error('Missing primary workflow fixtures')
  const videos = Array.from({ length: 300 }, (_, i) => ({ ...video, id: `video-${i}` }))

  it('keeps all generation nodes through 64 nodes, then only unique shot targets in node order', () => {
    const nodes = [prompt, ...videos.slice(0, 63)]
    expect(backgroundPreflightNodes(nodes, [])).toEqual(videos.slice(0, 63))
    const shot = (targetNodeId: string, id: string): WorkflowEdge => ({
      ...edge,
      id,
      targetNodeId,
      targetHandle: 'shotInput',
    })
    expect(
      backgroundPreflightNodes(
        [prompt, ...videos.slice(0, 64)],
        [shot('video-3', 'a'), shot('video-2', 'b'), shot('video-3', 'c'), shot(prompt.id, 'd'), edge],
      ),
    ).toEqual([videos[2], videos[3]])
  })

  it('visits ordinary edges at most once on a 500-node board with 300 generation nodes', () => {
    const nodes = [...videos, ...Array.from({ length: 200 }, (_, i) => ({ ...prompt, id: `prompt-${i}` }))]
    let reads = 0
    const edges = new Proxy(
      Array.from({ length: 400 }, (_, i) => ({ ...edge, id: `edge-${i}` })),
      {
        get(target, key, receiver) {
          if (typeof key === 'string' && /^\d+$/.test(key)) reads++
          return Reflect.get(target, key, receiver)
        },
      },
    )
    expect(backgroundPreflightNodes(nodes, edges)).toEqual([])
    expect(reads).toBeLessThanOrEqual(edges.length)
  })
})

describe('shouldProjectCanvasPreflightDiagnostics', () => {
  it('avoids scheduling an empty background projection for a large Canvas', () => {
    expect(shouldProjectCanvasPreflightDiagnostics(true, 0)).toBe(false)
  })

  it('keeps complete projected diagnostics for persisted small Canvases', () => {
    expect(shouldProjectCanvasPreflightDiagnostics(true, 1)).toBe(true)
  })

  it('does not project diagnostics against a non-persisted revision', () => {
    expect(shouldProjectCanvasPreflightDiagnostics(false, 1)).toBe(false)
  })
})

describe('useCanvasRunPreflightDiagnostics lifecycle', () => {
  it('localizes settled diagnostics without refetching and preserves revision and queue behavior', async () => {
    await expect(runPreflightDiagnosticsAudit()).resolves.toEqual({
      afterCurrentPreflight: [['shared-image', null]],
      afterMismatchedMainRevision: [],
      afterRevisionChange: [],
      afterStalePreflight: [],
      audioLanguageSwitch: {
        chinese: '请先在设置中配置并启用可用模型。',
        english: 'The selected Canvas model is not configured or available.',
        requestCount: 1,
      },
      queue: {
        allTargetsChecked: 100,
        coalescedEventRequests: 2,
        eventPriorityTarget: 'target-99',
        maximumActive: 4,
        remountTargetsChecked: 100,
        staleEventIgnored: true,
        staleRevisionIgnored: true,
        transientDiagnostic: null,
        unmountedBeforeInvocation: 0,
      },
      partialSettlement: [['image-a', 'Prompt artifact is required.']],
      settledDiagnostics: [
        ['image-a', 'Prompt artifact is required.'],
        ['image-b', null],
      ],
    })
  }, 60_000)
})
