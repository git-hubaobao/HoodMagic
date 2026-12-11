import { expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { AnimationApi } from '../../../../shared/animation/contracts'
import type { CreativeRequest } from '../../../../shared/creative/contracts'
import type { RuntimeMessage } from '../../../../main/creative/runtime/contracts'
import { SqliteGenerationRepository } from '../../../../main/features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../../../main/videoToolDataStore'
import { CreativeProjectService } from '../../../../main/creative/CreativeProjectService'
import { CreativeHarnessService } from '../../../../main/creative/CreativeHarnessService'
import { CreativeExtensions } from '../../../../main/creative/CreativeExtensions'
import { createCreativeInputContext } from '../../../../main/creative/CreativeInputContext'
import { runElectronRendererAudit } from '../../../../test-support/runElectronRendererAudit'

// Only execution timing is controlled. Production Harness, SQLite admission,
// frozen model/context, native document input preparation and React stay real.
// This is an isolated Renderer test, never official-runtime or packaged proof.
const runtime = vi.hoisted(() => ({ sequence: 0, calls: [] as { model: string; sessionId: string; text: string; inputId: string; finished: boolean; finish(): void }[] }))
vi.mock('../../../../main/creative/runtime/OpenCodeRuntimeAdapter', () => ({ OpenCodeRuntimeAdapter: class {
  constructor(private options: { binding: { modelId: string } }) {}
  async start() {}
  async health() { return { healthy: true, version: '1.19.5' } }
  async createSession() { return `ses_isolated_frozen_${++runtime.sequence}` }
  async listSessions() { return [] }
  async messages() { return [] }
  nativeToolSelection() { return undefined }
  async send(sessionId: string, text: string, inputId: string) {
    return new Promise<readonly RuntimeMessage[]>(resolve => {
      const call = { model: this.options.binding.modelId, sessionId, text, inputId, finished: false,
        finish() { if (call.finished) return; call.finished = true; resolve([{ id: inputId, role: 'user', parts: [] }, { id: `reply_${inputId}`, role: 'assistant', parts: [{ type: 'text', text: `Completed on ${call.model}` }], completed: true }]) } }
      runtime.calls.push(call)
    })
  }
  async stop(sessionId: string) { for (const call of runtime.calls.filter(row => row.sessionId === sessionId)) call.finish() }
  async *events(signal: AbortSignal) { await new Promise<void>(resolve => { if (signal.aborted) resolve(); else signal.addEventListener('abort', () => resolve(), { once: true }) }) }
  async close() { for (const call of runtime.calls) call.finish() }
} }))

it('keeps the actual admitted queue model and native reference while the Renderer edits the next draft and model', async () => {
  const temporary = path.resolve('../../tmp/creative-assistant-r2-frozen-renderer')
  await mkdir(temporary, { recursive: true })
  const directory = await mkdtemp(path.join(temporary, 'profile-'))
  const repository = new SqliteGenerationRepository(path.join(directory, 'generation.sqlite'))
  const projects = new CreativeProjectService(repository, new VideoToolDataStore(path.join(directory, 'data.json')))
  const created = await projects.createProject({ operationId: 'frozen-project', title: 'Real Main frozen queue', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const other = await projects.createSession({ operationId: 'other-chat', projectId: created.projectId, title: 'Unrelated chat' }) as { sessionId: string }
  const referenceFixtures = [{ id: 'native-frozen-source', title: 'Original native source', text: 'Exact original source body. Preserve this version.' }, { id: 'native-next-draft-source', title: 'Next draft source', text: 'Unsent draft material. Never substitute it into the admitted queue.' }]
  for (const source of referenceFixtures) await projects.commit(`fixture-document-${source.id}`, source, [{ kind: 'document', id: source.id, projectId: created.projectId, expectedRevision: 0, value: { title: source.title, text: source.text, lastActor: 'human' } }], { documentId: source.id, revision: 1 })
  const forbidden = async (): Promise<never> => { throw new Error('This isolated test forbids network, paid models, media and external configuration.') }
  type InputDependencies = Parameters<typeof createCreativeInputContext>[0]
  const inputs = createCreativeInputContext({ projects, library: { list: async () => ({ items: [] }) } as unknown as InputDependencies['library'], workflows: {} as InputDependencies['workflows'], chatText: {} as InputDependencies['chatText'], animation: {} as AnimationApi, storyboard: forbidden, director: forbidden })
  const extensions = new CreativeExtensions({ projects, root: path.join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} }, fetchImpl: forbidden })
  const requests: CreativeRequest[] = []
  const service = new CreativeHarnessService({ projects, extensions, directory, ports: {}, animation: {} as AnimationApi,
    inputReferences: inputs.list, previewInputReference: inputs.preview, prepareInputContext: inputs.prepare,
    runtimeCheck: async () => ({ version: '1.19.5', state: 'ready', installed: true }), runtimeExecutable: async () => 'controlled-isolated-runtime-stub',
    resolveModel: async settings => {
      if (!['model-alpha', 'model-beta'].includes(settings.modelId)) throw new Error('Select one of the two isolated test model identities.')
      return { configurationFingerprint: `frozen-binding-${settings.modelId}`, binding: { providerId: 'isolated-fixture', modelId: settings.modelId, protocol: 'chat_completions', toolCallingVerified: true, contextTokens: 32000, maxOutputTokens: 4096 }, transport: forbidden }
    },
    listModels: async () => [{ modelConfigId: 'model-alpha', label: 'Model Alpha', providerLabel: 'Isolated fixture', state: 'ready' }, { modelConfigId: 'model-beta', label: 'Model Beta', providerLabel: 'Isolated fixture', state: 'ready' }],
  })
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'explicit-fixture-model', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'model-alpha' } })
  await service.initialize()
  const facts = async () => ({ created, other, session: await projects.session(created.sessionId), unrelated: await projects.session(other.sessionId),
    queue: (await service.request({ type: 'inputQueue', sessionId: created.sessionId, includeWithdrawn: true })).result,
    operations: (await projects.list('operation', created.projectId)).filter(row => row.value.inputId),
    runtimeCalls: runtime.calls.map(({ model, sessionId, inputId, text, finished }) => ({ model, sessionId, inputId, text, finished })),
    requests: structuredClone(requests), gates: await service.gates.list(created.projectId), documents: await projects.list('document', created.projectId) })
  const bridge = async (raw: unknown) => {
    const command = raw as { fixture?: 'identity' | 'facts' | 'finish-current' | 'finish-queued'; request?: CreativeRequest }
    if (command.fixture === 'identity') return created
    if (command.fixture === 'facts') return facts()
    if (command.fixture === 'finish-current' || command.fixture === 'finish-queued') {
      const call = runtime.calls[command.fixture === 'finish-current' ? 0 : 1]
      if (!call) throw new Error('The original admitted runtime call is not present.')
      call.finish(); return { inputId: call.inputId, model: call.model }
    }
    const request = command.request
    if (!request || !['snapshot', 'readiness', 'conversationEvents', 'nativeContinuations', 'reviewLocations', 'effectGates', 'toolApprovals', 'inputReferences', 'inputReferencePreview', 'saveSessionDraft', 'send', 'updateSession', 'inputQueue'].includes(request.type)) throw new Error('Unexpected isolated public action.')
    requests.push(structuredClone(request))
    return service.request(request)
  }
  try {
    const { result, directory: output } = await runElectronRendererAudit({
      label: 'creative-frozen-input-queue-main', evidenceDirectory: 'creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/frontend', width: 1280, height: 820, graphics: 'warp', timeoutMs: 60_000, mainBridge: bridge,
      module: `
import {createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {CreativeAssistantWorkspace} from '/src/renderer/src/features/creative/CreativeAssistantWorkspace.tsx';
import {auditBridge,assertAudit as check,nextPaint as paint,waitForAudit as wait,auditButton as button,clickAudit as click,setAuditValue as value,runRendererAudit} from '/src/test-support/rendererAuditClient.ts';
import '/src/renderer/src/styles/renderer.css';
const rpc=async command=>{const response=await fetch('/__owned-main',{method:'POST',headers:{'content-type':'application/json','x-hoodmagic-test-token':__ownedMainToken},body:JSON.stringify(command)});const envelope=await response.json();if(!envelope.ok)throw Error(envelope.error);return envelope.result;};
const calls=[],errors=[],api={onCreativeConversation:()=>()=>{},creative:async request=>{calls.push(structuredClone(request));return rpc({request});}};let previewCapture=0;
const host=document.body.appendChild(document.createElement('main'));host.className='view-stage';host.style.cssText='height:100vh;width:100vw;display:flex;min-width:0';let root;
const mount=()=>{root=createRoot(host);flushSync(()=>root.render(h(CreativeAssistantWorkspace,{api,language:'en',items:[],onOpenTask:async()=>{},onOpenSettings(){},onError:error=>errors.push(error),onPublished:async()=>{},onOpenObject(){}})));};
const dispose=()=>flushSync(()=>root.unmount()),composer=()=>host.querySelector('.creative-composer'),input=()=>composer().querySelector('textarea[aria-label="Creative request"]');
const chooseModel=async id=>{await value(button('Chat model',composer()),id);await wait(()=>composer().textContent.includes(id==='model-alpha'?'Model Alpha':'Model Beta'),'effective selected model rendered');if(button('Chat model',composer()).getAttribute('aria-expanded')==='true')await click(button('Chat model',composer()));await wait(()=>!document.querySelector('[role="listbox"][aria-label="Chat model"]'),'actual persistent model picker explicitly closed');};
const attach=async id=>{await paint();await click(button('Add',composer()));const menu=await wait(()=>document.querySelector('.creative-add-menu__panel'),'actual Add menu opens');await click(button('Reference existing work',menu));const source=await wait(()=>document.querySelector('.creative-add-menu__list[aria-busy="false"] [data-reference-id="'+id+'"]'),'exact real Main native reference available');await click(source);await wait(()=>composer().querySelector('.creative-input-reference-open'),'reference chip attached');};
const preview=async(scope,label,text)=>{await click(button('Preview reference: '+label,scope));await wait(()=>document.querySelector('[data-testid="creative-reference-preview"][aria-busy="false"] .library-text-preview')?.textContent===text,'actual native original preview body');await auditBridge().capture('frozen-source-preview-'+(++previewCapture)+'-'+(label.startsWith('Original')?'original':'draft'));await click(button('Close preview',document));};
const immutable=record=>({id:record.id,inputId:record.value.inputId,model:record.value.frozenInput.modelConfigId,fingerprint:record.value.frozenInput.configurationFingerprint,context:record.value.context,permissions:record.value.frozenInput.permissions});
runRendererAudit(async()=>{
 sessionStorage.clear();localStorage.clear();const identity=await rpc({fixture:'identity'});sessionStorage.setItem('creative-project',identity.projectId);sessionStorage.setItem('creative-session',identity.sessionId);mount();
 await wait(()=>composer()?.dataset.sessionId===identity.sessionId&&composer().textContent.includes('Model Alpha'),'real Main initial model and session');
 await attach('native-frozen-source');await value(input(),'Current input keeps its admitted Alpha model and source.');await click(button('Send',composer()));
 let state;for(let i=0;i<80;i++){state=await rpc({fixture:'facts'});if(state.runtimeCalls.length===1)break;await paint();}
 check(state.runtimeCalls.length===1&&state.runtimeCalls[0].model==='model-alpha','Actual UI Send reaches one held Main runtime call on Alpha');
 const current=state.operations.find(row=>row.value.inputId===state.runtimeCalls[0].inputId),currentFixed=immutable(current);check(currentFixed.context.length===1&&currentFixed.context[0].id==='native-frozen-source','Main freezes the actual original source');
 await chooseModel('model-beta');await attach('native-frozen-source');await value(input(),'Queued input keeps its admitted Beta model and exact source.');await click(button('Queue input',composer()));
 await wait(()=>host.querySelector('.creative-queue-card'),'actual UI admission creates one displayed FIFO card');state=await rpc({fixture:'facts'});
 const queued=state.operations.find(row=>row.id!==current.id),queuedFixed=immutable(queued),queuedId=queued.id;
 check(queued.value.phase==='queued'&&queuedFixed.model==='model-beta'&&queuedFixed.context[0].id==='native-frozen-source'&&queuedFixed.context[0].revision===1,'Production Main queued model/reference is Beta plus exact revision1');
 check(state.runtimeCalls.length===1&&state.queue.length===1&&state.queue[0].operationId===queuedId,'The successor is a true queue item behind one original held current input');
 const queueCard=()=>host.querySelector('[data-input-operation="'+queuedId+'"]');check(queueCard()&&!host.querySelector('.creative-messages [data-turn-id="'+queuedId+'"]'),'Queued item appears once in the dock while its Main user record stays durable');
 await chooseModel('model-alpha');await attach('native-next-draft-source');await value(input(),'Keep this unsent draft and its different source.');
 await wait(()=>composer().querySelector('.creative-input-reference-open')?.textContent==='Next draft source','next draft has its own distinct actual native reference');
 check(queueCard().querySelector('.creative-input-reference-open')?.textContent==='Original native source','The same admitted queue card keeps its original displayed source after the composer reference and model change');
 await preview(queueCard(),'Original native source','Exact original source body. Preserve this version.');await preview(composer(),'Next draft source','Unsent draft material. Never substitute it into the admitted queue.');
 state=await rpc({fixture:'facts'});check(JSON.stringify(immutable(state.operations.find(row=>row.id===current.id)))===JSON.stringify(currentFixed)&&JSON.stringify(immutable(state.operations.find(row=>row.id===queuedId)))===JSON.stringify(queuedFixed),'Neither admitted immutable Main input changes with next draft/model edits');
 for(let i=0;i<160;i++){state=await rpc({fixture:'facts'});if(state.session.value.draft==='Keep this unsent draft and its different source.'&&state.session.value.draftContext?.[0]?.id==='native-next-draft-source')break;await paint();}
 check(state.session.value.draft==='Keep this unsent draft and its different source.'&&state.session.value.draftContext?.[0]?.id==='native-next-draft-source','Actual Renderer autosave persists the newer independent draft and reference before remount');
 await auditBridge().capture('real-main-frozen-queue-beta-source-versus-next-alpha-draft');
 dispose();mount();await wait(()=>queueCard()&&input()?.value==='Keep this unsent draft and its different source.'&&composer().textContent.includes('Model Alpha'),'complete Renderer remount restores the original queue and newer unsent draft');
 check(queueCard().querySelector('.creative-input-reference-open').textContent==='Original native source'&&composer().querySelector('.creative-input-reference-open').textContent==='Next draft source','Remount derives two distinct reference projections from their exact persisted owners');
 const firstFinished=await rpc({fixture:'finish-current'});check(firstFinished.inputId===currentFixed.inputId,'Release only the original current runtime call');
 for(let i=0;i<160;i++){state=await rpc({fixture:'facts'});if(state.runtimeCalls.length===2)break;await paint();}
 check(state.runtimeCalls.length===2&&state.runtimeCalls[1].inputId===queuedFixed.inputId&&state.runtimeCalls[1].model==='model-beta','The exact same admitted queued input actually starts on frozen Beta despite current Alpha selection');
 check(state.runtimeCalls[1].text.includes('native-frozen-source')&&state.runtimeCalls[1].text.includes('Exact original source body.')&&!state.runtimeCalls[1].text.includes('Unsent draft material.'),'Actual dispatched Main prompt includes the frozen original body and excludes the newer unsent draft source');
 const secondFinished=await rpc({fixture:'finish-queued'});check(secondFinished.inputId===queuedFixed.inputId,'Release only the original queued runtime call');
 for(let i=0;i<160;i++){state=await rpc({fixture:'facts'});if(state.operations.every(row=>row.value.phase==='completed'))break;await paint();}
 check(state.operations.length===2&&state.operations.every(row=>row.value.phase==='completed')&&state.runtimeCalls.length===2,'Both original inputs complete once without any replacement input');
 await wait(()=>host.querySelector('[data-message-id="user-'+queuedId+'"] .creative-input-reference-open'),'the completed successor moves from dock to its exact original transcript turn');
 check(!queueCard()&&host.querySelectorAll('[data-message-id="user-'+queuedId+'"]').length===1,'Finished FIFO is removed and its original durable user body appears once');
 await preview(host.querySelector('[data-message-id="user-'+queuedId+'"]'),'Original native source','Exact original source body. Preserve this version.');
 state=await rpc({fixture:'facts'});check(state.session.value.modelId==='model-alpha'&&state.session.value.draft==='Keep this unsent draft and its different source.'&&state.session.value.draftContext[0].id==='native-next-draft-source','Model setting and unsent draft survive both original completions');
 check(state.unrelated.value.messages.length===0&&!state.unrelated.value.modelId&&state.gates.length===0,'Other session and effect gates remain unchanged');
 check(calls.filter(row=>row.type==='send').length===2&&!calls.some(row=>['updateQueuedInput','control'].includes(row.type))&&!errors.length,'Model/reference edits, previews and remount produce no queue rewrite, control, replacement send or hidden UI error');
 await auditBridge().capture('real-main-frozen-original-successor-completed');dispose();return{status:'Passed',scenario:'S03/frozen-model-and-references',layer:'R',actualMainAdmission:true,actualSqlite:true,actualWorkspaceControls:true,realQueuedSuccessor:true,originalModelAndReferenceImmutable:true,draftModelAndReferenceIndependent:true,exactNativePreviews:true,remountRestoresOwners:true,exactQueuedInputDispatchedOnFrozenModel:true,originalSourceInDispatch:true,unsentDraftPreserved:true,noReplacementSubmission:true,currentFixed,queuedFixed,calls,boundary:'Production Main Harness/SQLite/input context and real isolated Electron Workspace controls. Only runtime send completion is a controlled stub. This is isolated Renderer plus supplemental Main evidence; official runtime, model HTTP, actual package, real autonomous model and media are Unrun here.'};
});`,
    })
    expect(result).toMatchObject({ status: 'Passed', scenario: 'S03/frozen-model-and-references', layer: 'R', actualMainAdmission: true, actualSqlite: true, realQueuedSuccessor: true, originalModelAndReferenceImmutable: true, draftModelAndReferenceIndependent: true, exactNativePreviews: true, remountRestoresOwners: true, exactQueuedInputDispatchedOnFrozenModel: true, originalSourceInDispatch: true, unsentDraftPreserved: true, noReplacementSubmission: true })
    const proof = await facts()
    expect(proof.runtimeCalls.map(row => row.model)).toEqual(['model-alpha', 'model-beta'])
    expect(proof.operations).toHaveLength(2)
    expect(proof.operations.every(row => row.value.phase === 'completed')).toBe(true)
    expect(proof.requests.filter(row => row.type === 'send')).toHaveLength(2)
    expect(proof.documents.map(row => row.revision)).toEqual([1, 1])
    await writeFile(path.resolve('../..', output, 'real-main-frozen-input-proof.json'), JSON.stringify(proof, null, 2), { flag: 'wx' })
  } finally { await service.close(); await repository.close(); runtime.calls.splice(0); runtime.sequence = 0 }
}, 75_000)
