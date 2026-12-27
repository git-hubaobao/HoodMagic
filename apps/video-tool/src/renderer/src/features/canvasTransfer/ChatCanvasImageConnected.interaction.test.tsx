import type { StartGenerationCommand } from '@hoodmagic/generation-core'
import { toImageArtifactPublicDto } from '@hoodmagic/image-core'
import { afterEach, expect, it } from 'vitest'
import { ManagedImageInputStore } from '../../../../main/features/generation/image/ManagedImageInputStore'
import { createCanvasMediaGeneration } from '../../../../main/media/windows/CanvasMediaWindowGeneration'
import {
  type CanvasMediaWindowJournal,
  CanvasMediaWindowService,
} from '../../../../main/media/windows/CanvasMediaWindowService'
import { createCanvasMediaSourceResolver } from '../../../../main/media/windows/CanvasMediaWindowSource'
import {
  createConnectedTransferFixture,
  disposeConnectedTransferFixture,
} from '../../../../test-support/connectedTransferFixture'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import { applyInsertImageArtifactCommand } from '../../workflow/canvasCommandModel'
import { addedCanvasGraphBatch } from '../canvas/application/canvasSemanticOperations'
import { canvasReader, connectedCanvasApp, transferredOriginal } from './connectedCanvasAuditFixture'

afterEach(disposeConnectedTransferFixture)

it('converts the historical second image in place and saves a mask before submitting to the existing editor', async () => {
  const f = await createConnectedTransferFixture()
  const history = structuredClone({ tasks: f.data.imageTasks, artifacts: f.data.imageArtifacts })
  const original = f.artifacts[1]
  if (!original?.contentHash) throw Error('Missing second historical image')
  const initial = await f.repository.getPrimaryWorkflow('canvas-A')
  const inserted = applyInsertImageArtifactCommand(
    initial,
    {
      type: 'insert_image_artifact',
      source: { kind: 'image_artifact', artifactId: original.id },
      position: { x: 100, y: 100 },
    },
    f.artifacts.map((a) => toImageArtifactPublicDto(a, a.fileUrl)),
  )
  const draft = inserted.nodes.at(-1)
  if (!draft) throw Error('Missing image result')
  const legacy = await f.repository.applyCanvasCommand({
    commandId: 'canvas-image-second',
    workflowId: initial.id,
    expectedGraphRevision: initial.revision,
    operations: addedCanvasGraphBatch(initial, inserted, [draft.id], []),
  })
  const [legacyNode] = legacy.workflow.nodes
  if (!legacyNode) throw Error('Missing historical node')
  const target = { workflowId: initial.id, nodeId: legacyNode.id }
  expect(await f.service().legacySource(target)).toEqual(f.request.source)
  const receipt = await f
    .service()
    .convert({ ...target, operationId: 'convert-second-image', expectedGraphRevision: legacy.workflow.revision })
  expect(receipt).toMatchObject({ ...target, conversion: true, state: 'published' })
  const { url, media, mediaFixtures } = await transferredOriginal(f, receipt, f.request.source, original.contentHash)
  const graph = await f.repository.getWorkflow(receipt.workflowId)
  expect(graph.nodes).toMatchObject([{ id: target.nodeId, type: 'image_generation', position: legacyNode.position }])
  const command = await f.repository.applyCanvasCommand({
    commandId: 'existing-editor',
    workflowId: graph.id,
    expectedGraphRevision: graph.revision,
    operations: [
      {
        type: 'add_nodes',
        nodes: [
          {
            id: 'editor',
            type: 'image_generation',
            position: { x: 510, y: 100 },
            data: {
              label: 'Existing image editor',
              functionMode: 'image_editor',
              providerProfileId: 'fixture',
              modelConfigId: 'fixture-image',
              prompt: '',
              size: '1024x1024',
              quality: 'auto',
              outputFormat: 'png',
              count: 1,
            },
          },
        ],
      },
    ],
  })
  const editorId = command.nodeIdentityAssignments[0]?.permanentNodeId
  if (!editorId) throw Error('Missing editor assignment')
  await f.repository.applyCanvasCommand({
    commandId: 'fixed-input',
    workflowId: graph.id,
    expectedGraphRevision: command.workflow.revision,
    operations: [
      {
        type: 'connect_edges',
        edges: [
          {
            id: 'pinned-source',
            sourceNodeId: receipt.nodeId,
            sourceHandle: 'image',
            targetNodeId: editorId,
            targetHandle: 'referenceImages',
            order: 0,
            binding: {
              mode: 'pinned',
              sourceNodeId: receipt.nodeId,
              runId: receipt.runId,
              artifactId: receipt.artifactId,
            },
          },
        ],
      },
    ],
  })

  const inputStore = new ManagedImageInputStore(f.root)
  const starts: StartGenerationCommand[] = []
  let sessionId = ''
  const imageModel = {
    modelConfigId: 'fixture-image',
    mediaKind: 'image',
    display: { groupLabel: 'Local fixture', modelLabel: 'Image edit' },
    readiness: 'ready',
    surfaces: { canvas: 'ready', chat: 'ready' },
    capabilities: {
      maskedEdit: true,
      textToImage: true,
      referenceImage: true,
      maxReferenceImages: 1,
      supportedSizes: ['1024x1024'],
      supportedQualities: ['auto'],
      supportedFormats: ['png'],
      maxOutputCount: 1,
    },
  } as const
  Object.assign(f.core, {
    resolveManagedImageInput: (hash: string) => inputStore.resolve(hash),
    lookupImageArtifact: async () => undefined,
    resolveAuthoritativeImageAsset: async () => undefined,
    getImageGenerationRuntime: () => ({
      persistInput: async (input: { bytes: Uint8Array; expectedMimeType: string }) => ({
        kind: 'managed_input',
        ...(await inputStore.put(input.bytes, { expectedMimeType: input.expectedMimeType })),
      }),
    }),
    getMediaConfigurationV5Service: () => ({
      resolveRuntimeBinding: async () => ({ providerProfileId: 'fixture' }),
      listRendererGenerationRuntimeCatalog: async () => ({ models: [imageModel] }),
    }),
  })
  const realHost = f.host()
  const windowHost = {
    queries: realHost.queries,
    normalizeUploadedAssetArtifact: realHost.normalizeUploadedAssetArtifact.bind(realHost),
    startCanvas: async (command: StartGenerationCommand) => {
      starts.push(command)
      return { id: 'fixture-accepted-run', ...command, status: 'accepted', artifactIds: [] }
    },
  }
  const windowWorkflows = {
    ...f.workflows,
    getGenerationRuntimeHost: () => windowHost,
  } as unknown as typeof f.workflows
  const resolver = createCanvasMediaSourceResolver({ core: f.core, workflows: f.workflows })
  const generation = createCanvasMediaGeneration({
    core: f.core,
    workflows: windowWorkflows,
    resolveSource: resolver,
    resolveCapability: async () => ({
      providerId: 'fixture',
      modelId: 'fixture-upstream',
      modelConfigId: 'fixture-image',
      outputMediaKind: 'image',
      acceptedInputMediaKinds: ['image'],
      imageSizing: { supportedSizes: ['1024x1024'], defaultSize2k: '1024x1024' },
      executionConfiguration: {
        capabilities: { text_to_image: true, image_to_image: true, edit: true, variation: false },
      },
    }),
  })
  const journals = new Map<string, CanvasMediaWindowJournal>()
  const service = new CanvasMediaWindowService({
    ...generation,
    resolveSource: resolver,
    readEnvironment: async () => ({ theme: 'dark', language: 'en', models: [imageModel] }),
    loadJournal: async (key) => journals.get(key),
    mutateJournal: async (key, update) => {
      const value = update(journals.get(key))
      journals.set(key, value)
      return value
    },
    publish: () => {},
    exportOriginal: async () => ({ cancelled: true }),
    captureAnnotation: async () => {
      throw Error('Unused')
    },
    loadAnnotation: async () => {
      throw Error('Unused')
    },
    saveAnnotation: async () => {
      throw Error('Unused')
    },
  })

  const readCanvas = canvasReader(f, receipt.workflowId)
  const bridge = async (raw: unknown) => {
    const { method, input } = raw as { method: string; input: unknown }
    if (method === 'open') {
      expect(input).toMatchObject({
        target: { kind: 'existing', nodeId: editorId },
        source: { artifactId: receipt.artifactId, runId: receipt.runId },
      })
      const result = await service.open(1, input)
      sessionId = result.sessionId
      return result
    }
    if (method === 'read') return service.read(1, sessionId)
    if (method === 'save') return service.save(1, sessionId, input)
    if (method === 'submit') return service.submit(1, sessionId, input)
    if (method === 'mode') return service.setMode(1, sessionId, input)
    if (method === 'dirty') return service.markDirty(1, sessionId, input)
    if (method === 'starts') return starts.length
    return readCanvas(raw)
  }
  const module =
    connectedCanvasApp +
    `
import {CanvasMediaWindowApp} from '/src/renderer/src/features/canvasMediaWindow/CanvasMediaWindowApp.tsx';
const editorId=${JSON.stringify(editorId)},sourceId=${JSON.stringify(receipt.nodeId)};
let opened,changed,saved,lastSubmission;
api.openCanvasMediaWindow=async input=>{opened=await rpc('open',input);return opened};
api.listProviderRuntimeCatalog=async()=>({schemaVersion:1,models:[${JSON.stringify(imageModel)}],retiredModels:[],defaults:{}});
runRendererAudit(async()=>{
  await openCanvas();
  const image=await wait(()=>{
    const img=nodeElement(sourceId)?.querySelector('img');
    return img?.naturalWidth===${original.width}&&img;
  },'second original decoded');
  check(image.currentSrc===${JSON.stringify(url)},'Wrong source URL');
  const brush=await wait(()=>nodeElement(editorId)?.querySelector('.workflow-image-editor-trigger'),'existing target brush');
  check(!brush.disabled,'Transferred source is unavailable');
  await auditBridge().capture('canvas-fixed-image-existing-target');
  await realClick(brush);await wait(()=>opened,'Main media session');
  root.unmount();
  window.canvasMediaWindow={
    readSession:()=>rpc('read'),onSessionChanged:fn=>{changed=fn;return()=>{}},onPlaybackChanged:()=>()=>{},
    setMode:input=>rpc('mode',input),markDraftChanged:input=>rpc('dirty',input),
    saveDraft:async input=>{saved=await rpc('save',input);changed?.(saved);return saved},
    submit:async input=>{lastSubmission=await rpc('submit',input);changed?.(await rpc('read'));return lastSubmission},
    close:async()=>{},listAssets:async()=>[],notifyPlayback:async()=>{},download:async()=>({cancelled:true})
  };
  root=createRoot(host);root.render(h(CanvasMediaWindowApp,{api:window.canvasMediaWindow}));
  const text=await wait(()=>visible('.image-mask-editor textarea'),'independent image editor');
  const prompt='Edit exactly the second Chat image';
  await setValue(text,prompt);
  await realClick(button('Paint',host));
  const draw=host.querySelector('.image-mask-editor__canvas').getBoundingClientRect();
  const sx=draw.left+draw.width*.2,sy=draw.top+draw.height*.25,ex=draw.left+draw.width*.65,ey=draw.top+draw.height*.58;
  for(const event of [
    {type:'mouseMove',x:sx,y:sy},{type:'mouseDown',button:'left',x:sx,y:sy},
    ...Array.from({length:6},(_,i)=>({type:'mouseMove',button:'left',modifiers:['leftButtonDown'],x:sx+(ex-sx)*(i+1)/6,y:sy+(ey-sy)*(i+1)/6})),
    {type:'mouseUp',button:'left',x:ex,y:ey}
  ])await auditBridge().input(event);
  await paint();await realClick(button('Save draft',host));
  await wait(()=>saved,'saved image draft');
  const persisted=await rpc('read');
  check(persisted.draft.prompt===prompt&&persisted.draft.mask?.base64&&persisted.draftRevision===saved.draftRevision,'Missing prompt or mask');
  check(await rpc('starts')===0,'Save generated an image');
  await auditBridge().capture('independent-editor-saved-original');
  const generate=button('Generate',host);
  check(!generate.disabled,'Generate disabled: '+host.innerText);
  await realClick(generate);await wait(()=>lastSubmission,'submission');
  check(!unexpected.length,'Unexpected writes '+unexpected);
  return {editorId,artifactId:persisted.source.artifactId,starts:await rpc('starts'),draftRevision:saved.draftRevision};
});
`
  try {
    const audit = await runElectronRendererAudit({
      label: 'connected-chat-canvas-image',
      module,
      mainBridge: bridge,
      mediaFixtures: {
        ...mediaFixtures,
        [`hoodmagic-image://generation-content/${original.contentHash}`]: media,
      },
      width: 1264,
      height: 781,
      graphics: 'warp',
      focusIsolation: true,
      timeoutMs: 90000,
    })
    expect(audit.result).toMatchObject({ editorId, artifactId: receipt.artifactId, starts: 1 })
    expect(starts).toMatchObject([
      {
        nodeId: editorId,
        owner: { kind: 'canvas', workflowId: receipt.workflowId, nodeId: editorId, workspaceItemId: 'canvas-A' },
      },
    ])
    const final = await f.repository.getWorkflow(receipt.workflowId)
    expect(final.nodes).toHaveLength(2)
    expect(final.nodes.find((n) => n.id === receipt.nodeId)).toEqual(graph.nodes[0])
    expect(final.nodes.find((n) => n.id === editorId)?.data).toMatchObject({
      prompt: 'Edit exactly the second Chat image',
      invocationInputs: [
        { role: 'image', contentHash: original.contentHash },
        { role: 'mask', width: original.width, height: original.height },
      ],
    })
    expect({ tasks: f.data.imageTasks, artifacts: f.data.imageArtifacts }).toEqual(history)
    expect(f.provider).not.toHaveBeenCalled()
  } finally {
    service.closeOwner(1)
  }
}, 110000)
