import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, expect, it, vi } from 'vitest'
import { bundledVideoTranscoder } from '../../../../main/videos/videoPreviewProxy'
import type { ChatResultCanvasReceipt } from '../../../../shared/ipc/chatResultCanvasTransfer'
import { managedContentPreviewUrl } from '../../../../shared/workbench/managedContentLocator'
import {
  createConnectedTransferFixture,
  disposeConnectedTransferFixture,
} from '../../../../test-support/connectedTransferFixture'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'
import { canvasReader, connectedCanvasApp, historicalVideo, transferredOriginal } from './connectedCanvasAuditFixture'

afterEach(disposeConnectedTransferFixture)

// Only the historical Chat reader is synthetic. Main resolves the requested
// attempt, retains the bytes and creates real Canvas versions in SQLite.
async function historicalAudio(f: Awaited<ReturnType<typeof createConnectedTransferFixture>>) {
  const folder = join(f.root, 'generated-results/audio')
  await mkdir(folder, { recursive: true })
  const filePath = join(folder, 'historical.wav')
  await promisify(execFile)(
    bundledVideoTranscoder(),
    [
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-n',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-c:a',
      'pcm_s16le',
      filePath,
    ],
    { windowsHide: true },
  )
  const bytes = await readFile(filePath)
  const hash = createHash('sha256').update(bytes).digest('hex')
  const run: GenerationRun = {
    id: 'historical-audio-A',
    workflowId: 'chat-scope',
    nodeId: 'message-A',
    owner: { kind: 'chat', workspaceItemId: 'chat-A', messageId: 'message-A' },
    commandId: 'accepted-A',
    commandFingerprint: 'a'.repeat(64),
    status: 'succeeded',
    mediaKind: 'audio',
    revision: 3,
    submissionSequence: 1,
    submittedBy: 'user',
    expectedNodeRevision: 7,
    artifactIds: ['audio-A'],
    acceptedAt: f.task.createdAt,
    updatedAt: f.task.updatedAt,
    inputSnapshot: {
      version: 4,
      prompt: 'Accepted historical audio A',
      references: [],
      creation: { intent: 'music', lyrics: 'Historical lyrics A', instrumental: false, musicInputMode: 'lyrics' },
      parameterState: { schemaId: 'old_schema', values: { speed: 0.9 } },
    },
    configurationSnapshot: { modelConfigId: 'retired-audio' },
  }
  const artifact: GenerationArtifact = {
    id: 'audio-A',
    runId: run.id,
    workflowId: run.workflowId,
    nodeId: run.nodeId,
    mediaKind: 'audio',
    role: 'output',
    outputIndex: 0,
    isPrimary: true,
    availability: 'available',
    locator: { kind: 'controlled_local', url: 'hoodmagic-media://artifact/audio-A' },
    contentIdentity: `sha256:${hash}`,
    metadata: { mimeType: 'audio/wav', sizeBytes: bytes.length },
    createdAt: run.updatedAt,
  }
  const latest = {
    ...run,
    id: 'latest-audio-B',
    submissionSequence: 2,
    artifactIds: ['audio-B'],
    inputSnapshot: { prompt: 'Latest B' },
  }
  const history = { runs: [latest, run], selection: { runId: latest.id, artifactId: 'audio-B' }, artifact }
  const source = {
    kind: 'generation_artifact',
    workspaceItemId: 'chat-A',
    messageId: run.nodeId,
    runId: run.id,
    artifactId: artifact.id,
  } as const
  const queries = f.host().queries
  const getRun = queries.getRun.bind(queries)
  vi.spyOn(queries, 'getRun').mockImplementation(
    async (id) => history.runs.find((item) => item.id === id) ?? getRun(id),
  )
  const output = vi.fn(async (target: { runId: string; artifactId: string }) => {
    expect(target).toEqual({ workspaceItemId: 'chat-A', messageId: run.nodeId, runId: run.id, artifactId: artifact.id })
    return { run, artifact }
  })
  Object.assign(f.core, {
    getChatAudioService: () => ({ output }),
    getAudioSharedExecutionServices: () => ({
      artifactStore: {
        get: async (id: string) =>
          id === artifact.id ? { filePath, mimeType: 'audio/wav', metadata: artifact.metadata } : undefined,
      },
    }),
  })
  return { history, source, hash, filePath, output }
}

it('keeps the assistant draft and exact image, video and earlier audio when reviewing Main transfers in App', async () => {
  const f = await createConnectedTransferFixture()
  f.task.status = 'running'
  const image = f.artifacts[1]
  if (!image?.contentHash) throw Error('Missing second historical image')
  const video = await historicalVideo(f)
  const audio = await historicalAudio(f)
  const history = () => ({
    tasks: f.data.imageTasks,
    images: f.data.imageArtifacts,
    videos: f.data.tasks,
    audio: audio.history,
  })
  const initial = structuredClone(history())
  const sources = [
    {
      kind: 'image',
      source: f.request.source,
      hash: image.contentHash,
      path: image.filePath,
      mimeType: 'image/png',
      extension: 'png',
    },
    {
      kind: 'video',
      source: video.source,
      hash: video.hash,
      path: video.path,
      mimeType: 'video/mp4',
      extension: 'mp4',
    },
    {
      kind: 'audio',
      source: audio.source,
      hash: audio.hash,
      path: audio.filePath,
      mimeType: 'audio/wav',
      extension: 'wav',
    },
  ]
  const mediaFixtures = Object.fromEntries(
    sources.map((item) => [
      managedContentPreviewUrl(`${item.hash}.${item.extension}`),
      { filePath: item.path, mimeType: item.mimeType },
    ]),
  )
  const { id: workflowId } = await f.repository.getPrimaryWorkflow('canvas-A')
  const readCanvas = canvasReader(f, workflowId)
  const receipts: ChatResultCanvasReceipt[] = []
  let published: WorkflowDocument | undefined
  const mainBridge = async (raw: unknown) => {
    if ((raw as { method: string }).method !== 'publishHistory') return readCanvas(raw)
    // Simulate an external publication while the assistant remains mounted.
    // No Chat transfer API is added to window.videoTool.
    for (const { kind, source, hash } of sources) {
      const target = (await f.service().targets()).find((item) => item.workflowId === workflowId)
      if (!target) throw Error('Missing target Canvas')
      const receipt = await f.service().add(
        {
          operationId: `history-${kind}`,
          source,
          target: {
            kind: 'existing',
            workspaceItemId: target.workspaceItemId,
            expectedGraphRevision: target.graphRevision,
          },
        },
        { requireExactTargetRevision: true },
      )
      expect(receipt.graphRevision).toBe(target.graphRevision + 1)
      expect(await f.service().receipt(receipt.operationId)).toEqual(receipt)
      await transferredOriginal(f, receipt, source, hash)
      receipts.push(receipt)
    }
    published = await f.repository.getWorkflow(workflowId)
    expect(published.nodes.find((n) => n.id === receipts[2]?.nodeId)?.data).toMatchObject({
      prompt: 'Accepted historical audio A',
      audioContent: { lyrics: 'Historical lyrics A' },
      parameterState: { values: { speed: 0.9 } },
    })
    return receipts.map(({ nodeId, artifactId }, i) => ({ nodeId, artifactId, kind: sources[i]?.kind }))
  }
  const module =
    connectedCanvasApp +
    `
runRendererAudit(async()=>{
  let results;
  const focusAfterEscape={};
  const draft=await openCanvas(async input=>{
    results=await rpc('publishHistory');
    check(visible('.creative-composer textarea')===input&&input.value==='Untouched draft C','Publication navigated or replaced draft');
  });
  check(results.length===3,'Missing publication');
  // Fit can leave the top row behind the Canvas toolbar. Use the viewport control.
  await realClick(visible('.react-flow__controls-zoomout'));
  await wait(()=>!document.body.innerText.includes('Canvas reloaded.'),'reload notification cleared');
  for(const {nodeId,kind,artifactId} of results){
    const trigger=await wait(()=>{
      const t=nodeElement(nodeId)?.querySelector('[data-generation-versions-trigger]');
      return t?.textContent.trim()==='1'&&t;
    },kind+' version control');
    await realClick(trigger);
    const dialog=await wait(()=>visible('[data-generation-versions-dialog]'),kind+' native version dialog');
    const card=dialog.querySelector('[data-generation-version-card="'+kind+'"]');
    check(card?.dataset.artifactId===artifactId&&card.dataset.selected==='true','Wrong adopted '+kind);
    check(card.querySelector('[data-generation-version-source]')?.textContent==='From Chat','Missing historical origin');
    check(button('Adopted',card).disabled,'Selected version must not be submitted again');
    check(dialog.contains(document.activeElement),'Focus escaped the open version dialog');
    await auditBridge().capture('fullapp-'+kind+'-version');
    await key('Escape');
    await wait(()=>!visible('[data-generation-versions-dialog]'),kind+' dialog dismissed');
    await wait(()=>document.activeElement===trigger,kind+' focus restored to its own version trigger');
    focusAfterEscape[kind]=document.activeElement===trigger?'trigger':document.activeElement.tagName;
    check(trigger.isConnected&&!trigger.disabled&&!trigger.closest('[inert]'),'Version trigger unavailable after Escape');
    check(draft.isConnected&&draft.value==='Untouched draft C','Draft lost during '+kind+' review');
  }
  // Open another overlay in the same commit turn, before deferred focus restoration.
  // A native non-modal popover keeps the old button focusable, so inert alone cannot pass this check.
  const imageTrigger=nodeElement(results[0].nodeId).querySelector('[data-generation-versions-trigger]');
  await realClick(imageTrigger);
  const versions=await wait(()=>visible('[data-generation-versions-dialog]'),'reopened image versions');
  const popover=document.createElement('div'),field=document.createElement('input');
  popover.popover='manual';popover.append(field);document.body.append(popover);
  const observer=new MutationObserver(()=>{
    if(versions.isConnected)return;
    observer.disconnect();popover.showPopover();field.focus();
  });
  observer.observe(document.body,{subtree:true,childList:true});
  await key('Escape');await paint();
  check(!versions.isConnected&&popover.matches(':popover-open')&&document.activeElement===field,'Closing image versions stole the new overlay focus');
  popover.hidePopover();popover.remove();
  await realClick(button('Creative Assistant',visible('.app-navigation-rail')));
  await wait(()=>visible('.creative-composer textarea')===draft,'original composer restored');
  check(draft.value==='Untouched draft C'&&!draftWrites.length&&!unexpected.length,'Review caused a write');
  await auditBridge().capture('fullapp-original-draft');
  root.unmount();
  return {results,unexpected,draftWrites,focusAfterEscape,popoverKeptFocus:true};
});
`
  const audit = await runElectronRendererAudit({
    label: 'chat-result-canvas-fullapp',
    module,
    mainBridge,
    mediaFixtures,
    width: 1264,
    height: 781,
    graphics: 'warp',
    focusIsolation: true,
    timeoutMs: 100_000,
  })
  expect(audit.result).toMatchObject({
    results: receipts.map(({ nodeId, artifactId }, i) => ({ nodeId, artifactId, kind: sources[i]?.kind })),
    unexpected: [],
    draftWrites: [],
    focusAfterEscape: { image: 'trigger', video: 'trigger', audio: 'trigger' },
    popoverKeptFocus: true,
  })
  expect(new Set(receipts.map((item) => item.operationId)).size).toBe(3)
  expect(audio.output).toHaveBeenCalledOnce()
  expect(history()).toEqual(initial)
  expect(await f.repository.getWorkflow(workflowId)).toEqual(published)
  expect(f.provider).not.toHaveBeenCalled()
}, 120_000)
