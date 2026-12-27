import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { VideoTask } from '@hoodmagic/video-core'
import { expect } from 'vitest'
import { resolveManagedGenerationArtifactMediaFacts } from '../../../../main/assets/ManagedGenerationArtifactMediaFacts'
import { bundledVideoTranscoder } from '../../../../main/videos/videoPreviewProxy'
import type { ChatResultCanvasReceipt, ChatResultSource } from '../../../../shared/ipc/chatResultCanvasTransfer'
import { managedContentPreviewUrl } from '../../../../shared/workbench/managedContentLocator'
import type { createConnectedTransferFixture } from '../../../../test-support/connectedTransferFixture'

type Fixture = Awaited<ReturnType<typeof createConnectedTransferFixture>>

export async function historicalVideo(f: Fixture) {
  const folder = join(f.root, 'generated-results/videos')
  await mkdir(folder, { recursive: true })
  const path = join(folder, 'connected.mp4')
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
      'color=c=steelblue:s=640x360:r=12:d=8',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      path,
    ],
    { windowsHide: true },
  )
  const hash = createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
  const task: VideoTask = {
    id: 'connected-video',
    conversationId: 'chat-A',
    origin: { kind: 'quick_generate', conversationId: 'chat-A' },
    provider: 'volcengine',
    model: 'fixture-video',
    modelConfigId: 'model',
    status: 'succeeded',
    prompt: 'Exact historical video',
    localFilePath: path,
    localFileUrl: 'hoodmagic-media://artifact/connected-video',
    localSaveStatus: 'saved',
    createdAt: f.task.createdAt,
    updatedAt: f.task.updatedAt,
    request: {
      modelConfigId: 'model',
      provider: 'volcengine',
      model: 'fixture-video',
      conversationId: 'chat-A',
      prompt: 'Exact historical video',
      mode: 'text_only',
      content: [{ type: 'text', text: 'Exact historical video' }],
      duration: 8,
      resolution: '720p',
      ratio: '16:9',
      generateAudio: false,
      watermark: false,
      returnLastFrame: false,
    },
  }
  f.data.tasks = [structuredClone(task)]
  return { task, hash, path, source: { kind: 'video_task', workspaceItemId: 'chat-A', taskId: task.id } as const }
}

export async function nodeView(f: Fixture, workflowId: string, nodeId: string) {
  const queries = f.host().queries
  const runs = (await queries.listNodeRuns(workflowId, nodeId)).items
  const outputs = (await Promise.all(runs.map((run) => queries.getArtifacts(run.id)))).flat()
  const artifacts = await Promise.all(
    outputs.map(async (artifact) => {
      if (artifact.mediaKind !== 'video') return artifact
      const facts = await resolveManagedGenerationArtifactMediaFacts(artifact, f.managed())
      if (!facts) throw Error('Missing video facts')
      return { ...artifact, metadata: { ...artifact.metadata, ...facts, mediaFactsState: 'ready' } }
    }),
  )
  const selection = await queries.getSelection(workflowId, nodeId)
  return {
    runtimeV2Enabled: true,
    runs,
    artifacts,
    selection,
    activeArtifact: artifacts.find((a) => a.id === selection?.artifactId),
  }
}

export async function transferredOriginal(
  f: Fixture,
  receipt: ChatResultCanvasReceipt,
  source: ChatResultSource,
  hash: string,
) {
  const view = await nodeView(f, receipt.workflowId, receipt.nodeId)
  expect(view.runs).toMatchObject([
    { id: receipt.runId, purpose: 'result_transfer', transferSource: { sourceIdentity: source } },
  ])
  expect(view.activeArtifact).toMatchObject({
    id: receipt.artifactId,
    runId: receipt.runId,
    contentIdentity: `sha256:${hash}`,
  })
  const id = String(view.activeArtifact?.metadata.contentId)
  const retained = await f.managed().resolve(id)
  expect(
    createHash('sha256')
      .update(await readFile(retained.filePath))
      .digest('hex'),
  ).toBe(hash)
  const url = managedContentPreviewUrl(id)
  const media = { filePath: retained.filePath, mimeType: retained.content.mimeType }
  return { url, media, mediaFixtures: { [url]: media }, view }
}

// The desktop bridge no longer exposes Chat publication. Mount App on the saved
// Canvas with views from Main, and keep a separate, live assistant draft.
export const connectedCanvasApp = `
import {createElement as h, StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import App from '/src/renderer/src/App.tsx';
import {fixtureApi,fixtureSession,fixtureSettings} from '/src/renderer/src/uiOptimizationFixtures.ts';
import {key,realClick,dismissTaskPanelOverlay} from '/src/renderer/src/uiOptimizationAuditHelpers.ts';
import {auditBridge,assertAudit as check,waitForAudit as wait,auditButton as button,setAuditValue as setValue,nextPaint as paint,runRendererAudit,visibleAuditElement as visible} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
import '@xyflow/react/dist/style.css';
const rpc=async(method,input)=>{
  const response=await fetch('/__owned-main',{method:'POST',headers:{'Content-Type':'application/json','x-hoodmagic-test-token':__ownedMainToken},body:JSON.stringify({method,input})});
  const r=await response.json();
  if(!r.ok){console.error('BRIDGE '+method+': '+r.error);throw Error(r.error)}
  return r.result;
};
fixtureSettings.interfaceLanguage='en';
fixtureSettings.appearanceTheme='dark';
const canvas={...fixtureSession.workspaceItems[1],id:'canvas-A',workflowOwnerId:'canvas-A',title:'Target Canvas'};
fixtureSession.workspaceItems=[canvas];
fixtureSession.activeWorkspaceItem={id:canvas.id,kind:'canvas'};
const base={revision:1,createdAt:canvas.createdAt,updatedAt:canvas.updatedAt};
const project={...base,kind:'project',id:'p',value:{title:'Assistant project',creationMode:'mixed',brief:'',lifecycle:'active'}};
const session={...base,kind:'session',id:'s',projectId:'p',value:{title:'Original session',workspaceId:'w',role:'primary',messages:[],messageCount:0,draft:'Untouched draft C'}};
const snapshot={projects:[project],sessions:[session],tasks:[],documents:[],work:[],links:[],events:[],lastSequence:0};
const unexpected=[],draftWrites=[];
const api={
  listCanvasPlugins:async()=>({plugins:[],statuses:[]}),
  creative:async request=>{
    if(request.type==='snapshot')return {snapshot:structuredClone(snapshot)};
    if(request.type==='readiness')return {result:{runtime:{state:'ready'},model:{state:'ready'},run:{state:'idle'},models:[],canSubmit:true,blockers:[],queue:[]}};
    if(request.type==='conversationEvents')return {result:{events:[],lastSequence:0}};
    if(request.type==='reviewLocations')return {result:{items:[]}};
    if(request.type==='saveSessionDraft'){
      check(request.sessionId===session.id&&request.expectedRevision===session.revision,'Wrong draft owner');
      session.value.draft=request.draft;draftWrites.push(request.draft);
      return {result:{sessionId:session.id,revision:++session.revision}};
    }
    if('operationId' in request){unexpected.push(request.type);throw Error(request.type)}
    return {result:[]};
  },
  getWorkflowForCanvasItem:id=>{check(id===canvas.id,'Wrong Canvas');return rpc('workflow')},
  getPrimaryWorkflow:()=>rpc('workflow'),
  getCanvasRuntimeViews:input=>rpc('views',input),
  getVideoGenerationNodeView:input=>rpc('view',input),
  getImageGenerationNodeView:input=>rpc('view',input),
  getAudioGenerationNodeView:input=>rpc('view',input),
  listImageTasks:async()=>[],listImageArtifacts:async()=>[],
};
window.videoTool=new Proxy(fixtureApi,{get(target,name){
  if(name in api)return api[name];
  if(['listChatTimeline','getChatResultCanvasLegacySource','convertChatResultCanvasNode','addChatResultToCanvas','onChatResultCanvasTransferred'].includes(name))return undefined;
  if(['createWorkspaceItem','applyCanvasCommand','saveWorkflow','addChatAudioArtifactToCanvas','submitChatAudio','retryChatAudio','pinChatAudioArtifact','resumeChatAudioSelection','startCanvasGeneration'].includes(name))
    return async()=>{unexpected.push(name);throw Error('Unexpected mutation '+name)};
  return target[name];
}});
const host=document.createElement('div');host.id='root';document.body.append(host);
let root=createRoot(host);
const nodeElement=id=>visible('.react-flow__node[data-id="'+id+'"]');
async function openCanvas(beforeNavigate){
  flushSync(()=>root.render(h(StrictMode,null,h(App))));
  const draft=await wait(()=>{const t=visible('.creative-composer textarea');return t?.value===session.value.draft&&t},'assistant draft');
  if(beforeNavigate)await beforeNavigate(draft);
  await realClick(button('Canvas',visible('.app-navigation-rail')));
  await wait(()=>visible('.react-flow'),'saved Canvas');
  await dismissTaskPanelOverlay();
  if(beforeNavigate){
    await realClick(button('Reload Canvas'));
    await wait(()=>visible('.react-flow__node'),'reloaded transferred nodes');
  }
  const fit=await wait(()=>visible('.react-flow__controls-fitview'),'fit Canvas');
  await realClick(fit);await paint();
  return draft;
}
`

export function canvasReader(f: Fixture, workflowId: string) {
  const read = (id: string) => nodeView(f, workflowId, id)
  const views = (ids: string[]) => Promise.all(ids.map(async (id) => [id, await read(id)]))
  return async (raw: unknown) => {
    const { method, input } = raw as {
      method: string
      input: { workflowId: string; nodeId: string; imageNodeIds: string[]; videoNodeIds: string[] }
    }
    if (method === 'workflow') return f.repository.getWorkflow(workflowId)
    expect(input.workflowId).toBe(workflowId)
    if (method === 'view') return read(input.nodeId)
    if (method === 'views')
      return {
        workflowId,
        workflowRuns: [],
        imageViews: await views(input.imageNodeIds),
        videoViews: await views(input.videoNodeIds),
        textViews: [],
      }
    throw Error(`Unexpected Canvas read ${method}`)
  }
}
