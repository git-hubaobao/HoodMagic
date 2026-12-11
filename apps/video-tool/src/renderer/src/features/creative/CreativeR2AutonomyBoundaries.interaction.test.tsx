import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../../../shared/animation/contracts'
import type { CreativeRequest } from '../../../../shared/creative/contracts'
import type { RuntimeMessage, RuntimeToolInvocation, RuntimeToolPort, RuntimeToolReceipt } from '../../../../main/creative/runtime/contracts'
import { SqliteGenerationRepository } from '../../../../main/features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../../../main/videoToolDataStore'
import { CreativeProjectService } from '../../../../main/creative/CreativeProjectService'
import { CreativeHarnessService } from '../../../../main/creative/CreativeHarnessService'
import { CreativeExtensions } from '../../../../main/creative/CreativeExtensions'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// R evidence: actual Workspace controls -> public production Main -> durable
// SQLite claim/review/journal/native document. Only the adapter's scheduling,
// tool-call choices and reply completion are controlled. No runtime/model HTTP,
// SDK, supplier, packaged-App or real autonomous-model proof is claimed here.
const runtime = vi.hoisted(() => ({ sequence: 0, calls: [] as {
  sessionId: string; inputId: string; text: string; finished: boolean;
  invocations: { invocation: RuntimeToolInvocation; outcome?: RuntimeToolReceipt; rejection?: { code?: string; message: string } }[];
  finish(): void;
}[] }))
vi.mock('../../../../main/creative/runtime/OpenCodeRuntimeAdapter', () => ({ OpenCodeRuntimeAdapter: class {
  constructor(private options: { tools: RuntimeToolPort }) {}
  async start() {} async health() { return { healthy: true, version: '1.19.5' } }
  async createSession() { return `r2_renderer_boundary_${++runtime.sequence}` }
  async listSessions() { return [] } async messages() { return [] }
  nativeToolSelection() { return undefined }
  async send(sessionId: string, text: string, inputId: string) {
    let finish!: () => void
    const held = new Promise<void>(resolve => { finish = resolve })
    const call = { sessionId, inputId, text, finished: false, invocations: [] as typeof runtime.calls[number]['invocations'], finish() { if (!call.finished) { call.finished = true; finish() } } }
    runtime.calls.push(call)
    if (text.includes('R2_APPROVE_ORIGINAL') || text.includes('R2_REJECT_NEW_ID')) {
      const reject = text.includes('R2_REJECT_NEW_ID')
      const args = { title: reject ? 'Rejected native document' : 'Approved native document', text: 'Exact editable native body from the original live invocation.', expectedRevision: 0 }
      for (const callId of reject ? ['original-fixed-call', 'changed-call-id-same-action'] : ['original-fixed-call']) {
        const invocation: RuntimeToolInvocation = { sessionId, inputId, messageId: `native-message-${inputId}`, callId, toolName: 'project_document', args }
        const attempt: typeof call.invocations[number] = { invocation }; call.invocations.push(attempt)
        try { attempt.outcome = await this.options.tools.execute(invocation, new AbortController().signal) }
        catch (error) { const refusal = error as { code?: string; message?: string }; attempt.rejection = { ...(refusal.code ? { code: refusal.code } : {}), message: refusal.message ?? String(error) } }
      }
    }
    await held
    return [{ id: inputId, role: 'user', parts: [] }, { id: `reply-${inputId}`, role: 'assistant', completed: true,
      parts: [{ type: 'text', text: text.includes('R2_REJECT_NEW_ID') ? 'The rejected original action was not executed. No document was created.' : 'The original admitted input has finished.' }] }] satisfies readonly RuntimeMessage[]
  }
  async stop(sessionId: string) { runtime.calls.filter(call => call.sessionId === sessionId).forEach(call => call.finish()) }
  async *events(signal: AbortSignal) { await new Promise<void>(resolve => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }) }) }
  async close() { runtime.calls.forEach(call => call.finish()) }
} }))

const evidenceDirectory = 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend' as const
const boundary = 'Isolated real Electron React Workspace -> actual public CreativeHarnessService/CreativeProjectService/SQLite and native project_document journal. Adapter tool choices, preparation timing and reply completion are controlled. Official runtime, SDK, model HTTP, real autonomous planning, suppliers and actual package are Unrun.'
const sourcePaths = [
  'apps/video-tool/src/renderer/src/features/creative/CreativeR2AutonomyBoundaries.interaction.test.tsx',
  'apps/video-tool/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx',
  'apps/video-tool/src/renderer/src/features/creative/CreativeComposer.tsx',
  'apps/video-tool/src/renderer/src/features/creative/CreativeToolApprovals.tsx',
  'apps/video-tool/src/main/creative/CreativeHarnessService.ts',
  'apps/video-tool/src/main/creative/CreativeQueuedInputs.ts',
  'apps/video-tool/src/main/creative/CreativeToolApprovals.ts',
  'apps/video-tool/src/main/creative/CreativeProjectService.ts',
  'apps/video-tool/src/main/creative/CreativeStore.ts',
]
const sourceManifest = async () => Promise.all(sourcePaths.map(async file => ({ file, sha256: createHash('sha256').update(await readFile(path.resolve('../..', file))).digest('hex') })))

async function fixture(kind: 'concurrent' | 'approve' | 'reject') {
  runtime.calls.splice(0); runtime.sequence = 0
  const parent = path.resolve('../../tmp/r2-autonomy-boundaries-renderer'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(path.join(parent, `${kind}-`)), repository = new SqliteGenerationRepository(path.join(directory, 'generation.sqlite'))
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(path.join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'r2-boundary-project', title: `R2 ${kind} real Main boundary`, creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const other = await projects.createSession({ operationId: 'r2-other-session', projectId: created.projectId, title: 'Protected independent chat' }) as { sessionId: string }
  let releasePreparation!: () => void, preparationEntered = false
  const heldPreparation = new Promise<void>(resolve => { releasePreparation = resolve })
  if (kind !== 'concurrent') releasePreparation()
  const forbidden = async (): Promise<never> => { throw Error('No network, supplier, private config, SDK or actual runtime in this isolated Renderer test.') }
  const service = new CreativeHarnessService({ projects, directory, ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: path.join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} }, fetchImpl: forbidden }),
    runtimeExecutable: async () => { preparationEntered = true; await heldPreparation; return 'controlled-renderer-boundary-adapter.exe' },
    runtimeCheck: async () => ({ version: '1.19.5', state: 'ready', installed: true }),
    resolveModel: async settings => { if (settings.modelId !== 'r2-local-model') throw Error('Only the explicit local test model is accepted.'); return { configurationFingerprint: 'r2-renderer-boundary-binding', binding: { providerId: 'isolated', modelId: 'r2-local-model', protocol: 'chat_completions', toolCallingVerified: true, contextTokens: 32000, maxOutputTokens: 4096 }, transport: forbidden } },
    listModels: async () => [{ modelConfigId: 'r2-local-model', label: 'R2 isolated model', providerLabel: 'Controlled adapter only', state: 'ready' }],
  })
  await service.initialize()
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'explicit-local-model-and-manual-review', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'r2-local-model', reviewPolicy: 'manual' } })
  const session = await projects.session(created.sessionId)
  const draft = kind === 'concurrent' ? 'Two explicit concurrent UI sends retain separate immutable identities.'
    : kind === 'approve' ? 'R2_APPROVE_ORIGINAL: save the exact original editable native document.' : 'R2_REJECT_NEW_ID: refuse the original document action.'
  await service.request({ type: 'saveSessionDraft', operationId: 'initial-main-saved-human-draft', sessionId: session.id, expectedRevision: session.revision, draft, context: [] })
  const requests: CreativeRequest[] = []
  const facts = async () => ({ created, other, directory, database: path.join(directory, 'generation.sqlite'), preparationEntered,
    session: await projects.session(created.sessionId), unrelated: await projects.session(other.sessionId), operations: await projects.list('operation', created.projectId),
    queue: (await service.request({ type: 'inputQueue', sessionId: created.sessionId, includeWithdrawn: true })).result,
    readiness: await service.readiness({ sessionId: created.sessionId }), documents: await projects.list('document', created.projectId),
    approvals: await service.toolApprovals.list(created.projectId, created.sessionId, true), gates: await service.gates.list(created.projectId),
    events: await repository.workbench({ type: 'creativeEvents', input: { projectId: created.projectId, afterSequence: 0, limit: 1000 } }),
    runtimeCalls: runtime.calls.map(({ finish: _finish, ...call }) => structuredClone(call)), requests: structuredClone(requests) })
  const baseline = await facts()
  const bridge = async (raw: unknown) => {
    const command = raw as { fixture?: 'identity' | 'facts' | 'release-preparation' | 'finish-first' | 'finish-second'; request?: CreativeRequest }
    if (command.fixture === 'identity') return created
    if (command.fixture === 'facts') return facts()
    if (command.fixture === 'release-preparation') { releasePreparation(); return { releasedOriginalPreparation: true } }
    if (command.fixture === 'finish-first' || command.fixture === 'finish-second') {
      const call = runtime.calls[command.fixture === 'finish-first' ? 0 : 1]; if (!call) throw Error('No exact original call exists.'); call.finish(); return { inputId: call.inputId }
    }
    const request = command.request
    if (!request || !['snapshot', 'readiness', 'conversationEvents', 'nativeContinuations', 'reviewLocations', 'effectGates', 'toolApprovals', 'inputReferences', 'saveSessionDraft', 'send', 'inputQueue', 'resolveToolApproval', 'readToolApprovalResolution', 'artifactPresentation'].includes(request.type)) throw Error('Unexpected public action in the isolated R2 boundary test.')
    requests.push(structuredClone(request)); return service.request(request)
  }
  return { created, service, repository, facts, bridge, baseline, close: async () => { releasePreparation(); runtime.calls.forEach(call => call.finish()); await service.close(); await repository.close() } }
}

const rendererBase = `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const rpc=async command=>{const response=await fetch('/__owned-main',{method:'POST',headers:{'content-type':'application/json','x-hoodmagic-test-token':__ownedMainToken},body:JSON.stringify(command)});const envelope=await response.json();if(!envelope.ok)throw Error(envelope.error);return envelope.result;};
const errors=[],uiActions=[],calls=[],roots=[],hosts=[];const api={onCreativeConversation:()=>()=>{},creative:async request=>{calls.push(structuredClone(request));return rpc({request});}};
const mount=(width='100vw')=>{const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='height:100vh;width:'+width+';display:flex;min-width:0;float:left';const root=createRoot(host);roots.push(root);hosts.push(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(){}})));return host;};
const composer=host=>host.querySelector('.creative-composer'),input=host=>composer(host).querySelector('textarea[aria-label="Creative request"]');
const facts=()=>rpc({fixture:'facts'}),until=async(predicate,label)=>{let state;for(let n=0;n<400;n++){state=await facts();if(predicate(state))return state;await new Promise(resolve=>setTimeout(resolve,15));}throw Error('Main fact timeout: '+label);};
const dispose=()=>roots.forEach(root=>flushSync(()=>root.unmount()));
const init=async()=>{sessionStorage.clear();localStorage.clear();const identity=await rpc({fixture:'identity'});sessionStorage.setItem('creative-project',identity.projectId);sessionStorage.setItem('creative-session',identity.sessionId);return identity;};
`

it('S03 R: two concurrent real Workspace sends have one durable preparation owner and one FIFO successor', async () => {
  const f = await fixture('concurrent'), manifest = await sourceManifest()
  try {
    const { result, directory } = await runElectronRendererAudit({ label: 'r2-autonomy-boundaries-concurrent-one-owner', evidenceDirectory, width: 1680, height: 820, graphics: 'warp', timeoutMs: 60_000, mainBridge: f.bridge, module: rendererBase + `
runRendererAudit(async()=>{const identity=await init(),a=mount('50vw'),b=mount('50vw');await wait(()=>composer(a)?.dataset.sessionId===identity.sessionId&&composer(b)?.dataset.sessionId===identity.sessionId&&button('Send',composer(a))&&!button('Send',composer(a)).disabled&&!button('Send',composer(b)).disabled,'Both actual Workspaces are ready on the same saved draft');
 const aSend=button('Send',composer(a)),bSend=button('Send',composer(b));uiActions.push({action:'two actual Send controls in one synchronous event boundary',sessionId:identity.sessionId});flushSync(()=>{aSend.click();bSend.click();});
 let state=await until(s=>s.operations.filter(row=>row.value.inputId&&!row.value.workItemId).length===2&&s.preparationEntered,'both concurrent admissions');const sends=state.requests.filter(row=>row.type==='send'),inputs=state.operations.filter(row=>row.value.inputId&&!row.value.workItemId);
 check(sends.length===2&&new Set(sends.map(row=>row.operationId)).size===2,'Exactly two explicit actual UI sends have distinct original operation identities');
 const owner=inputs.find(row=>row.value.inputClaim),successor=inputs.find(row=>!row.value.inputClaim);check(owner&&successor&&inputs.filter(row=>row.value.inputClaim).length===1&&owner.value.phase==='queued'&&successor.value.phase==='queued','Production Main persists exactly one current preparing claim');
 check(state.readiness.run.state==='submitting'&&state.readiness.run.turnId===owner.id&&state.readiness.admission.operationId===owner.id&&state.readiness.admission.claimId===owner.value.inputClaim.claimId,'Actual readiness identifies that same unique durable owner');
 check(state.queue.length===1&&state.queue[0].operationId===successor.id&&Number(successor.value.queueOrder)>Number(owner.value.queueOrder)&&state.runtimeCalls.length===0,'Only the second actual input is FIFO while first preparation is held');
 await wait(()=>hosts.every(host=>host.querySelector('[data-input-operation="'+successor.id+'"]')),'Both actual views derive the same successor FIFO card');check(hosts.every(host=>host.querySelectorAll('[data-input-operation]').length===1&&!host.querySelector('[data-input-operation="'+owner.id+'"]')),'Neither view duplicates the preparing owner into its queue');
 await auditBridge().capture('two-real-workspaces-one-main-preparation-owner');await rpc({fixture:'release-preparation'});state=await until(s=>s.runtimeCalls.length===1,'first actual dispatch');check(state.runtimeCalls[0].inputId===owner.value.inputId,'Only the original owner dispatches first');await rpc({fixture:'finish-first'});state=await until(s=>s.runtimeCalls.length===2,'second FIFO actual dispatch');check(state.runtimeCalls[1].inputId===successor.value.inputId,'The exact admitted successor dispatches second');await rpc({fixture:'finish-second'});state=await until(s=>s.operations.filter(row=>row.value.inputId&&!row.value.workItemId).every(row=>row.value.phase==='completed'),'both original terminals');
 check(state.runtimeCalls.length===2&&state.session.value.messages.filter(row=>row.role==='user').map(row=>row.turnId).join(',')===[owner.id,successor.id].join(','),'Exactly the same two original inputs finish in FIFO transcript order');check(!state.gates.length&&!state.documents.length&&state.unrelated.value.messages.length===0&&!errors.length&&!calls.some(row=>row.type==='control'),'No replacements, unknowns, unrelated writes or hidden resume');
 await auditBridge().capture('same-two-original-inputs-completed-fifo');dispose();return{status:'Passed',criterion:'S03/concurrent-one-owner',layer:'R',uiActions,owner:{operationId:owner.id,inputId:owner.value.inputId,claim:owner.value.inputClaim},successor:{operationId:successor.id,inputId:successor.value.inputId,queueOrder:successor.value.queueOrder},actualPublicMain:true,actualSqlite:true,actualReactControls:true,uniqueClaim:true,exactFifoDispatch:true,noReplacement:true,requests:calls};});` })
    expect(result).toMatchObject({ status: 'Passed', criterion: 'S03/concurrent-one-owner', layer: 'R', uniqueClaim: true, exactFifoDispatch: true, noReplacement: true })
    await writeFile(path.resolve('../..', directory, 'real-main-boundary-proof.json'), JSON.stringify({ status: 'Passed', criterion: 'S03/concurrent-one-owner', layer: 'R', sourceManifest: manifest, boundary, rendererResult: result, before: f.baseline, after: await f.facts() }, null, 2), { flag: 'wx' })
  } finally { await f.close() }
}, 75_000)

it.each(['approve', 'reject'] as const)('R2 R: real Workspace %s controls the same live native invocation without an input replay', async kind => {
  const f = await fixture(kind), manifest = await sourceManifest(), criterion = kind === 'approve' ? 'R02/same-live-call-autoresume' : 'R04/rejection-no-new-id'
  try {
    const { result, directory } = await runElectronRendererAudit({ label: `r2-autonomy-boundaries-${kind}-live-call`, evidenceDirectory, width: 1280, height: 820, graphics: 'warp', timeoutMs: 60_000, mainBridge: f.bridge, module: rendererBase + `
runRendererAudit(async()=>{const identity=await init(),host=mount(),reject=${kind === 'reject'},criterion=${JSON.stringify(criterion)},goal=reject?'R2_REJECT_NEW_ID: refuse the original document action.':'R2_APPROVE_ORIGINAL: save the exact original editable native document.';await wait(()=>composer(host)?.dataset.sessionId===identity.sessionId&&composer(host).textContent.includes('R2 isolated model')&&composer(host).dataset.runState==='idle'&&input(host).value===goal&&!button('Send',composer(host)).disabled,'Actual Workspace restores the exact Main-saved human draft with enabled Send');uiActions.push({action:'actual Send of exact restored Main draft',sessionId:identity.sessionId,text:goal});await click(button('Send',composer(host)));
 let state=await until(s=>s.approvals.filter(row=>row.status==='pending').length===1,'original live native review');const approval=state.approvals[0],originalInput=state.operations.find(row=>row.value.inputId&&!row.value.workItemId),originalCall=state.runtimeCalls[0].invocations[0];check(state.runtimeCalls.length===1&&state.runtimeCalls[0].inputId===originalInput.value.inputId&&approval.turnId===originalInput.id&&approval.sessionId===identity.sessionId,'The pending review belongs to the exact original live UI input and adapter invocation');check(state.documents.length===0&&approval.toolName==='project_document'&&originalCall.invocation.callId==='original-fixed-call','The actual native write has not executed before a human verdict');
 const card=()=>host.querySelector('[data-approval-id="'+approval.id+'"]');await wait(()=>card()&&button(reject?'Reject action':'Approve action',card()),'Actual original-turn approval control');check(card().dataset.turnId===originalInput.id&&card().textContent.includes(reject?'Rejected native document':'Approved native document')&&card().textContent.includes('Save a creative document'),'Real Main review summary identifies the exact new native object and write effect');check(!card().textContent.includes('completed'),'Pending review does not claim actual execution');await auditBridge().capture('original-live-'+(reject?'reject':'approve')+'-zero-native-writes');uiActions.push({action:reject?'actual Reject action':'actual Approve action',approvalId:approval.id,turnId:originalInput.id,originalCallId:originalCall.invocation.callId});await click(button(reject?'Reject action':'Approve action',card()));
 state=await until(s=>s.runtimeCalls[0].invocations.length===(reject?2:1)&&s.runtimeCalls[0].invocations.every(row=>row.outcome||row.rejection),'same live invocation resumes after actual verdict');const attempts=state.runtimeCalls[0].invocations,verdicts=state.requests.filter(row=>row.type==='resolveToolApproval');check(verdicts.length===1&&verdicts[0].approvalId===approval.id&&verdicts[0].expectedRevision===approval.revision&&verdicts[0].decision===(reject?'reject':'approve'),'One real UI verdict resolves the original exact CAS review');
 if(reject){check(attempts.length===2&&attempts[0].invocation.callId!==attempts[1].invocation.callId&&JSON.stringify(attempts[0].invocation.args)===JSON.stringify(attempts[1].invocation.args),'Controlled adapter actually attempts the same rejected action with a changed call ID in the original input');check(attempts.every(row=>row.rejection?.code==='tool_approval_rejected'&&!row.outcome)&&state.documents.length===0,'Production Main refuses both the original and changed-ID action before native write');check(state.approvals.length===1&&state.approvals[0].id===approval.id&&state.approvals[0].status==='rejected','Changed call identity cannot mint a second review or approval');const refused=state.operations.filter(row=>row.value.tool==='project_document'&&row.value.phase==='rejected');check(refused.length===2&&new Set(refused.map(row=>row.id)).size===2&&refused.every(row=>row.value.rejectionCode==='tool_approval_rejected'&&row.value.outcome==='not_executed'),'Both exact known refusals persist independently; no identity bypass or unknown is hidden');}
 else{check(attempts[0].outcome?.state==='completed'&&attempts[0].invocation.callId===originalCall.invocation.callId,'The same suspended call actually executes automatically after approval');check(state.documents.length===1&&state.documents[0].id==='document-'+attempts[0].outcome.operationId&&state.documents[0].revision===1&&state.documents[0].value.text===originalCall.invocation.args.text&&state.documents[0].value.sourceSessionId===identity.sessionId,'One exact editable native document is persisted by the original tool operation');const tool=state.operations.find(row=>row.id===attempts[0].outcome.operationId);check(tool?.value.phase==='completed'&&tool.value.receipt.phase==='completed','The native execution receipt is separate from and later than the approval record');}
 check(state.runtimeCalls.length===1&&state.operations.filter(row=>row.value.inputId&&!row.value.workItemId).length===1&&!state.gates.length&&state.unrelated.value.messages.length===0,'One original runtime input, no hidden replay, native gate release or other session write');check(state.requests.filter(row=>row.type==='send').length===1&&!state.requests.some(row=>row.type==='control'),'Actual approval/rejection requires no Continue queue or session resume');await auditBridge().capture('same-live-call-'+(reject?'new-id-refused':'native-document-written')+'-without-resume');await rpc({fixture:'finish-first'});state=await until(s=>s.operations.find(row=>row.id===originalInput.id)?.value.phase==='completed','original input final reply');await wait(()=>host.querySelector('[data-message-id="reply-'+originalInput.value.inputId+'"]'),'The original final answer is projected in the real Workspace');check(state.session.value.messages.filter(row=>row.role==='user').length===1&&!errors.length&&calls.filter(row=>row.type==='send').length===1,'Exactly one actual Send and original final answer, no UI errors or replacement user turn');dispose();return{status:'Passed',criterion,layer:'R',actualPublicMain:true,actualSqlite:true,actualReactControls:true,uiActions,originalTurnId:originalInput.id,originalInputId:originalInput.value.inputId,originalApprovalId:approval.id,originalInvocation:originalCall.invocation,verdictOperationId:verdicts[0].operationId,attempts,sameLiveCallAutoResumed:!reject,rejectedNewIdBlocked:reject,noReplacement:true,requests:calls};});` })
    expect(result).toMatchObject({ status: 'Passed', criterion, layer: 'R', actualPublicMain: true, actualSqlite: true, actualReactControls: true, noReplacement: true, ...(kind === 'approve' ? { sameLiveCallAutoResumed: true } : { rejectedNewIdBlocked: true }) })
    await writeFile(path.resolve('../..', directory, 'real-main-boundary-proof.json'), JSON.stringify({ status: 'Passed', criterion, layer: 'R', sourceManifest: manifest, boundary, rendererResult: result, before: f.baseline, after: await f.facts() }, null, 2), { flag: 'wx' })
  } finally { await f.close() }
}, 75_000)
