import { afterEach, expect, it } from 'vitest'
import { CanvasGenerationBindingResolver } from '../../../../main/features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../../../../main/features/generation/canvas/CanvasGenerationPreflightService'
import {
  createConnectedTransferFixture,
  disposeConnectedTransferFixture,
} from '../../../../test-support/connectedTransferFixture'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import { canvasReader, connectedCanvasApp, historicalVideo, transferredOriginal } from './connectedCanvasAuditFixture'

afterEach(disposeConnectedTransferFixture)

it('opens the historical video transferred by Main, preserves the edit duration and preflights one pinned original', async () => {
  const f = await createConnectedTransferFixture()
  const { task, source, hash } = await historicalVideo(f)
  const receipt = await f.service().add({ ...f.request, source }, { requireExactTargetRevision: true })
  const { workflowId, nodeId, runId, artifactId } = receipt
  const { mediaFixtures, url, view } = await transferredOriginal(f, receipt, source, hash)
  const added = await f.repository.applyCanvasCommand({
    commandId: 'edit-target',
    workflowId,
    expectedGraphRevision: receipt.graphRevision,
    operations: [
      {
        type: 'add_nodes',
        nodes: [
          {
            id: 'edit',
            type: 'video_generation',
            position: { x: 510, y: 100 },
            data: {
              label: 'Edit exact video',
              modelConfigId: 'model',
              generationMode: 'edit',
              functionMode: 'video_editor',
              primarySource: { kind: 'generation_artifact', runId, artifactId },
              prompt: 'Change the lighting',
              duration: 5,
              resolution: '720p',
              ratio: 'adaptive',
              generateAudio: false,
              watermark: false,
              enableWebSearch: false,
              returnLastFrame: false,
            },
          },
        ],
      },
    ],
  })
  const targetId = added.nodeIdentityAssignments[0]?.permanentNodeId
  if (!targetId) throw Error('Missing video editor assignment')
  const { workflow: graph } = await f.repository.applyCanvasCommand({
    commandId: 'edit-fixed-input',
    workflowId,
    expectedGraphRevision: added.workflow.revision,
    operations: [
      {
        type: 'connect_edges',
        edges: [
          {
            id: 'exact-video',
            sourceNodeId: nodeId,
            sourceHandle: 'video',
            targetNodeId: targetId,
            targetHandle: 'referenceVideos',
            order: 0,
            binding: { mode: 'pinned', sourceNodeId: nodeId, runId, artifactId },
          },
        ],
      },
    ],
  })
  expect(graph.nodes).toHaveLength(2)
  expect(graph.edges).toHaveLength(1)
  const preflight = new CanvasGenerationPreflightService({
    getWorkflow: (id) => f.repository.getWorkflow(id),
    resolveCatalogCapability: async () => ({
      providerId: 'fixture',
      modelId: 'fixture-video',
      modelConfigId: 'model',
      videoOperations: { reference: 'ready', edit: 'ready' },
      outputMediaKind: 'video',
      acceptedInputMediaKinds: ['video'],
    }),
    bindings: new CanvasGenerationBindingResolver({ queries: f.host().queries }),
  })
  const checked = await preflight.preflight({ workflowId, nodeId: targetId, expectedWorkflowRevision: graph.revision })
  expect(checked.ok, JSON.stringify(checked.diagnostics)).toBe(true)
  expect(checked.snapshot?.references).toMatchObject([
    {
      sourceNodeId: nodeId,
      mediaKind: 'video',
      contentIdentity: `sha256:${hash}`,
      source: { kind: 'generation_artifact', runId, artifactId },
    },
  ])
  expect(checked.snapshot?.configuration).toMatchObject({ generationMode: 'edit', duration: 5 })

  const module =
    connectedCanvasApp +
    `
import {CanvasVideoOperationComposer} from '/src/renderer/src/features/canvas/components/CanvasVideoOperationComposer.tsx';
import {WorkflowNodeActionsProvider} from '/src/renderer/src/components/workflow/workflowNodeActions.tsx';
const graph=${JSON.stringify(graph)},sourceId=${JSON.stringify(nodeId)},targetId=${JSON.stringify(targetId)};
runRendererAudit(async()=>{
  await openCanvas();
  const video=await wait(()=>{
    const v=nodeElement(sourceId)?.querySelector('video');
    return v?.readyState>=2&&v;
  },'retained video decoded');
  check(video.currentSrc===${JSON.stringify(url)} && video.duration===8,'Wrong historical video');
  await wait(()=>nodeElement(targetId)?.querySelector('[data-function-mode="video_editor"]'),'native video editor target');
  await auditBridge().capture('canvas-video-edit-dark');
  const chooseTheme=async theme=>{
    await realClick(button('Settings',visible('.app-navigation-rail')));
    const settings=await wait(()=>visible('.settings-modal'),'General settings');
    await realClick(button('Select appearance theme',settings));
    await realClick(button(theme==='light'?'Light':'Dark',visible('[role=listbox]')));
    await key('Escape');
    await wait(()=>!visible('.settings-modal')&&document.documentElement.dataset.theme===theme&&visible('.react-flow.'+theme),'Canvas theme');
  };
  await chooseTheme('light');await auditBridge().capture('canvas-video-edit-light');await chooseTheme('dark');
  root.unmount();
  host.style.cssText='padding:100px 30px;max-width:760px';
  const node=graph.nodes.find(n=>n.id===targetId);
  const actions={
    language:'en',workflow:graph,mutationsDisabled:false,runsByNodeId:new Map(),
    videoGenerationViews:new Map([[sourceId,${JSON.stringify(view)}]]),runningNodeIds:new Set(),modifiedNodeIds:new Set(),
    videoModelOptions:[{id:'model',label:'Local fixture',model:'fixture-video',operations:{reference:'ready',edit:'ready'},
      durationMin:2,durationMax:30,inputRules:{operationDurationPolicy:{edit:{min:2,max:30,inputOutputBudgetSeconds:30,supportsAuto:false}}}}],
    getMentionCandidates:()=>[],onUpdateVideo:()=>{throw Error('Facts must preserve the draft')},
  };
  root=createRoot(host);
  root.render(h(WorkflowNodeActionsProvider,{value:actions},h(CanvasVideoOperationComposer,{node,disabled:false,onError:message=>{throw Error(message)}})));
  await realClick(await wait(()=>visible('button[aria-label^="Video parameters"]'),'video edit parameters'));
  const number=await wait(()=>visible('.video-duration-controls input[type=number]'),'edit duration');
  check(!number.disabled&&number.value==='5'&&number.max==='22','Expected 5 saved, 22 available. Got '+number.value+'/'+number.max);
  check(!unexpected.length,'Unexpected writes '+unexpected);
  await auditBridge().capture('edit-measured-budget');
  return {duration:number.value,max:number.max,sourceId,artifactId:node.data.primarySource.artifactId};
});
`
  const audit = await runElectronRendererAudit({
    label: 'connected-chat-canvas-video',
    module,
    mainBridge: canvasReader(f, workflowId),
    mediaFixtures,
    width: 1264,
    height: 781,
    graphics: 'warp',
    focusIsolation: true,
    timeoutMs: 90_000,
  })
  expect(audit.result).toEqual({ duration: '5', max: '22', sourceId: nodeId, artifactId })
  expect(f.data.tasks).toEqual([task])
  expect(await f.repository.getWorkflow(workflowId)).toEqual(graph)
  expect(f.provider).not.toHaveBeenCalled()
}, 110_000)
