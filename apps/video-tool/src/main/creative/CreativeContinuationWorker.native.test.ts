import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { ChatTextDraft, ChatTextGenerationView, ChatTextMessage } from '../../shared/workbench/chatText'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { GenerationStore } from '../features/generation/GenerationStore'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { FileTextContentStore } from '../features/generation/text/FileTextContentStore'
import { TextGenerationExecutor } from '../features/generation/text/TextGenerationExecutor'
import { TextGenerationRuntime } from '../features/generation/text/TextGenerationRuntime'
import { TextMaterializer } from '../features/generation/text/TextMaterializer'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { OPENCODE_VERSION, OPENCODE_WINDOWS_EXE_SHA256, type AgentModelBinding } from './runtime/contracts'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
// @ts-expect-error The reusable local model fixture is outside the app TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Test-only model discovery choices follow actual Main receipts.
import { createRuntimeDiscoveryFixture } from '../../../../../scripts/creative-runtime-discovery-fixture.mjs'
// @ts-expect-error Parse the actual official runtime tool outputs with the shared acceptance parser.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type ModelCall = { id: string; function: { name: string; arguments: string } }
type ModelInput = { body: unknown; requestIndex: number; userText: string; messages: { role: string; tool_call_id?: string }[]; call(name: string, input: Record<string, unknown>): ModelCall }
type Receipt = { operationId?: string; tool?: string; error?: unknown; result?: Record<string, unknown> }
const fixtureAgentModelConfigId = 'local-continuation-agent-config'
const fixtureAgentBinding: AgentModelBinding = { providerId: 'local-continuation-fixture', modelId: 'fixture-agent', protocol: 'chat_completions', toolCallingVerified: true, supportsImages: false, maxOutputTokens: 4096, contextTokens: 32000 }
const fixtureAgentConfigurationFingerprint = createHash('sha256').update(JSON.stringify({ modelConfigId: fixtureAgentModelConfigId, binding: fixtureAgentBinding })).digest('hex')
const executable = process.env.HOODMAGIC_OPENCODE_EXE
const pause = () => new Promise(resolve => setTimeout(resolve, 40))
async function poll(check: () => Promise<boolean>, label: string) {
  const started = Date.now()
  while (!await check()) { if (Date.now() - started > 90000) throw new Error(`native_continuation_timeout:${label}`); await pause() }
}

describe.skipIf(!executable)('official runtime worker continuation through production Main and native Chat', () => {
  it.each([{restart:false,register:true,document:false},{restart:true,register:true,document:false},{restart:false,register:false,document:false},{restart:false,register:true,document:true}])('keeps native task completion separate from runtime completion and verifies the requested follow-up (%j)', async ({restart,register,document}) => {
    expect(createHash('sha256').update(await readFile(executable!)).digest('hex')).toBe(OPENCODE_WINDOWS_EXE_SHA256)
    const f = await templateServiceTestFixture()
    const out = path.resolve(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT ? path.join(process.env.HOODMAGIC_CREATIVE_TEST_OUTPUT, 'worker-continuation-restore-audit') : '../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/fault-recovery/worker-continuation-restore-audit', document ? 'document-followup' : !register ? 'accepted-without-followup' : restart ? 'restart' : 'live')
    await mkdir(out, { recursive: true })
    const projects = new CreativeProjectService(f.store, f.data)
    const created = await projects.createProject({ operationId: 'continuation-project', title: 'Native worker continuation', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    const supplierText = 'Native supplier fixture original', humanText = 'Human content must remain'
    const restoreGoal = 'Restore the exact saved human revision in the same native Chat message, preserving every version.'
    const generate = vi.fn(async () => { await gate; return { text: supplierText, model: 'fixture-text', warnings: [] } })
    const database = f.database as unknown as GenerationStore
    const hostStore = new Proxy(database, { get(target, key) { if (key === 'close') return undefined; const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value } })
    const host = new GenerationRuntimeHost({ dataDirectory: f.dataDirectory, store: hostStore, getWorkflow: id => f.repository.getWorkflow(id) })
    const contentStore = new FileTextContentStore(f.dataDirectory)
    host.registerExecutor(new TextGenerationExecutor({ generate }, undefined, undefined, new TextMaterializer({ contentStore, inlineCharacterLimit: 0 })))
    const textRuntime = new TextGenerationRuntime({ host, contentStore, getWorkflow: id => f.repository.getWorkflow(id), resolveModelConfig: async id => ({ supportsImageInput: false, runtimeBinding: { modelConfigId: id, providerProfileId: 'local-profile', providerConnectionId: 'local-connection', adapterId: 'openai.chat-completions', contractVersion: 1, upstreamModel: 'fixture-text' } }) })
    const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.id === id && item.kind === 'chat'), generation: { host, textRuntime, listModels: async () => [{ id: 'fixture-text', name: 'Local text fixture' }], listWorkspaceIds: async () => (await f.data.read()).workspaceItems.filter(item => item.kind === 'chat').map(item => item.id) } })
    const core = { getVideoToolDataDir: () => f.dataDirectory, readVideoToolData: () => f.data.read(), getWorkbenchLibraryService: () => f.library, getWorkbenchTemplateService: () => f.service } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as unknown as MainWorkflowRuntime
    const verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation: {} as AnimationApi })
    const callNames = new Map<string, string>(), requests: { requestIndex: number; resumed: boolean; tool: string }[] = [], modelErrors: string[] = []
    const discover = createRuntimeDiscoveryFixture()
    let workspaceItemId = '', sourceOperationId = '', runId = '', messageId = '', humanRevision = 0
    const fixture = await startCreativeHarnessFixture({ delayMs: 10, outputDirectory: path.join(out, 'fixture'), scenario: {
      selectCalls(input: ModelInput) {
        const { body, messages, userText, call, requestIndex } = input
        const resumed = userText.includes('Main verified the original native task') || userText.includes('Verified native continuation:')
        const replies = creativeScenarioReplies(body) as Map<string, Receipt>
        const lastUser = messages.reduce((last, message, index) => message.role === 'user' ? index : last, -1)
        const currentIds = new Set(messages.slice(lastUser + 1).filter(message => message.role === 'tool').map(message => message.tool_call_id))
        const current = [...replies].filter(([id]) => currentIds.has(id))
        const byName = (name: string) => [...current].reverse().find(([id]) => callNames.get(id) === name)?.[1]
        const emit = (name: string, args: Record<string, unknown>) => { const discovery = discover(body, call, name); if (discovery) return [discovery]; const next = call(name, args); callNames.set(next.id, name); requests.push({ requestIndex, resumed, tool: name }); return [next] }
        try {
          for (const [, reply] of current) if (reply.error) throw new Error(`native_tool_failed:${JSON.stringify(reply)}`)
          if (userText.includes(restoreGoal)) {
            if (!byName('native_load_modules')) return emit('native_load_modules', { modules: ['chat'] })
            if (!byName('chat_text_read')) return emit('chat_text_read', { workspaceItemId, messageId })
            const message = byName('chat_text_read')!.result as unknown as ChatTextMessage
            if (!byName('chat_text_restore')) return emit('chat_text_restore', { workspaceItemId, messageId, expectedRevision: message.revision, sourceRevision: humanRevision })
            if (!byName('chat_text_versions')) return emit('chat_text_versions', { workspaceItemId, messageId })
            return []
          }
          if (!userText.includes('Role: continuation-worker')) return byName('harness_delegate') ? [] : emit('harness_delegate', { role: 'continuation-worker', objective: 'Generate native Chat text, persist a follow-up for its original receipt, then re-read the latest human revision and merge the real output into that same editable message.', dependsOn: [], targetRefs: [] })
          if (!byName('native_load_modules')) return emit('native_load_modules', { modules: ['chat'] })
          if (!register && !byName('project_document')) return emit('project_document', { expectedRevision: 0, title: 'Valid earlier native draft', text: 'This saved substantive document cannot prove the later native generation has finished.' })
          if (resumed) {
            if (!byName('chat_text_generation_read')) return emit('chat_text_generation_read', { workspaceItemId, runId })
            const view = byName('chat_text_generation_read')!.result as unknown as ChatTextGenerationView
            if (document) return byName('project_document') ? [] : emit('project_document', { expectedRevision:0,title:'Verified native follow-up document',text:`Original supplier content: ${view.outputs[0]!.text}. Human Chat content stays in its original owner.` })
            if (!byName('chat_text_read')) return emit('chat_text_read', { workspaceItemId, messageId: view.messageId })
            const message = byName('chat_text_read')!.result as unknown as ChatTextMessage
            if (!byName('chat_text_write')) return emit('chat_text_write', { workspaceItemId, messageId: message.id, expectedRevision: message.revision, text: `${message.text}\n${view.outputs[0]!.text}\nNative continuation complete` })
            return []
          }
          if (!byName('project_create_task')) return emit('project_create_task', { kind: 'chat', title: 'Worker owned native text' })
          workspaceItemId = String(byName('project_create_task')!.result!.workspaceItemId)
          if (!byName('chat_text_draft')) return emit('chat_text_draft', { workspaceItemId })
          const draft = byName('chat_text_draft')!.result as unknown as ChatTextDraft
          if (!byName('chat_text_save_draft')) return emit('chat_text_save_draft', { workspaceItemId, expectedRevision: draft.revision, text: 'Generate an original, then preserve any human edits when continuing.', modelConfigId: 'fixture-text' })
          const saved = byName('chat_text_save_draft')!.result as unknown as ChatTextDraft
          if (!byName('chat_text_generate')) return emit('chat_text_generate', { workspaceItemId, expectedDraftRevision: saved.revision })
          const receipt = byName('chat_text_generate')!, accepted = receipt.result as unknown as ChatTextGenerationView
          sourceOperationId = receipt.operationId!; runId = accepted.run.id; messageId = accepted.messageId
          if (!register) return []
          if (!byName('native_continue_after')) return emit('native_continue_after', { sourceOperationId, stepId: 'finish-native-chat', objective: document ? 'Read the original Chat generation and write its verified text into a new formal project document, preserving the existing human Chat message and without another generation.' : 'Read this original Chat generation and current message, merge the generated original with the human text, and save the same editable native message without another generation.' })
          return []
        } catch (error) { modelErrors.push(String(error)); throw error }
      },
      finalText: ({ context }: { context: string }) => context.includes(restoreGoal) ? 'The selected historical human revision is restored as a new saved version.' : context.includes('Main verified the original native task') ? 'The new native write receipt is saved.' : 'The native source is pending; the persisted next step will run after its original is verified.',
    } }) as { origin: string; evidence: unknown[]; close(): Promise<void> }
    const values = new Map<string, string>()
    const createService = () => new CreativeHarnessService({ projects, directory: path.join(f.root, 'creative'), extensions: new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async id => values.get(id), set: async (id, value) => { values.set(id, value) }, delete: async id => { values.delete(id) } } }), animation: {} as AnimationApi, deliveryVerifier: verifier, ports: createProductionBusinessPorts({ core, workflows, projects, chatText, deliveryVerifier: verifier }), resolveModel: async settings => {
      requireFixtureAgentModel(settings.modelId)
      return { binding: fixtureAgentBinding, configurationFingerprint: fixtureAgentConfigurationFingerprint, transport: ({ body, signal }) => fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal }) }
    }, runtimeExecutable: async () => executable!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: OPENCODE_VERSION }) })
    let service = createService(), restartSnapshots: Record<string, unknown> | undefined
    let failure: unknown
    try {
      await service.initialize(); await selectFixtureAgentModel(service)
      const selectedAgentSettings = await service.settings()
      await service.request({ type: 'send', operationId: 'worker-continuation-parent', sessionId: created.sessionId, text: document ? 'Delegate a native Chat generation to a continuation-worker, then save the verified original text as a new formal project document while preserving the Chat message. Persist that follow-up until the original is available.' : 'Delegate a native Chat generation and its durable remaining edit to a continuation-worker. Its original must finish before the next native edit.' })
      await poll(async () => { if (modelErrors.length) throw new Error(modelErrors.join('\n')); return (await projects.list('work', created.projectId)).some(work => work.value.state === 'waiting_generation') && (await projects.list('continuation', created.projectId)).length === (register ? 1 : 0) && generate.mock.calls.length === 1 }, 'worker_waiting_for_original')
      const waitingWork = (await projects.list('work', created.projectId))[0]!, waiting = (await projects.list('continuation', created.projectId))[0]!
      const admittedParent = (await projects.get('operation', 'worker-continuation-parent'))!, delegateOwner = (await projects.get('operation', `delegate-turn:${waitingWork.id}`))!
      expectFixtureModelProvenance(admittedParent, { kind: 'primary', inputOperationId: admittedParent.id, sourceSessionId: created.sessionId, sourceTurnId: admittedParent.id })
      expect(delegateOwner.value.inheritedContext).toMatchObject({ frozenInput: admittedParent.value.frozenInput })
      expectFixtureModelProvenance(delegateOwner, { kind: 'worker', inputOperationId: delegateOwner.id, sourceSessionId: created.sessionId, sourceTurnId: admittedParent.id, sourceWorkItemId: waitingWork.id })
      if (!register) {
        await poll(async () => (await projects.get('operation', 'worker-continuation-parent'))?.value.phase === 'completed', 'parent_reply_completed')
        const parent = (await projects.get('operation', 'worker-continuation-parent'))!
        expect(parent.value.deliveryAssessment).toMatchObject({verified:false,delivery:'pending'})
        expect(waitingWork.value.error).toBe('native_result_pending')
        expect(waitingWork.value.deliveries).toEqual(expect.arrayContaining([
          expect.objectContaining({tool:'project_document',state:'completed'}),
          expect.objectContaining({operationId:sourceOperationId,tool:'chat_text_generate',state:'accepted'}),
        ]))
        expect(parent.value.toolOperationIds).toEqual([waitingWork.id])
        release();await host.waitForRun(runId);await service.tickContinuations()
        expect((await projects.get('work',waitingWork.id))!.value.state).toBe('waiting_generation')
        expect(generate).toHaveBeenCalledTimes(1)
        expect(await projects.list('continuation',created.projectId)).toEqual([])
        await writeFile(path.join(out,'native-worker-pending-proof.json'),JSON.stringify({status:'Passed',boundary:'Official OpenCode, production Harness/scheduler/ChatTextService/GenerationRuntimeHost and disk SQLite; deterministic local planning and gated text supplier. No paid API, autonomous model or packaged UI.',contractVersion:NATIVE_TOOL_CONTRACT_VERSION,runtimeVersion:OPENCODE_VERSION,fixtureAgentModelConfigId,fixtureAgentConfigurationFingerprint,selectedAgentSettings,admittedParent,delegateOwner,sourceOperationId,runId,parent,waitingWork,afterOriginalCompleted:await projects.get('work',waitingWork.id),supplierCalls:generate.mock.calls.length,modelRequests:fixture.evidence},null,2))
        return
      }
      expect(waitingWork.value.state).toBe('waiting_generation'); expect(waiting.value.state).toBe('waiting_native')
      expect(waiting.value.turnId).toBe(admittedParent.id)
      expect(waiting.value.frozenInput).toEqual(admittedParent.value.frozenInput)
      expect(await projects.get('operation', String(waiting.value.runtimeInputOperationId))).toBeUndefined()
      const placeholder = await chatText.get({ workspaceItemId, messageId })
      expect(placeholder).toBeDefined()
      const human = await chatText.write({ operationId: 'human-edit-during-original-generation', workspaceItemId, messageId, expectedRevision: placeholder!.revision, role: 'assistant', text: humanText })
      humanRevision = human.revision
      if (restart) {
        // This boundary closes an observed completed planning turn while its
        // accepted native supplier is still running. A work waiting state is
        // established by native_continue_after before the final model reply,
        // so it cannot itself prove the original planning input is settled.
        await poll(async () => (await projects.get('operation', admittedParent.id))?.value.phase === 'completed' && (await projects.get('operation', delegateOwner.id))?.value.phase === 'completed', 'original_planning_inputs_settled_before_restart')
        const sourceBeforeClose = await projects.get('operation', sourceOperationId)
        // Only Harness and the official planning runtime are closed here. The
        // original native host/supplier intentionally survive, as a remote
        // supplier can continue while the assistant process is unavailable.
        await service.close()
        const closedWork = await projects.get('work', waitingWork.id), closedContinuation = await projects.get('continuation', waiting.id)
        expect(closedWork?.value.state).toBe('waiting_generation')
        expect(closedContinuation?.value).toMatchObject({ state: 'waiting_native', sourceOperationId, runtimeInputOperationId: waiting.value.runtimeInputOperationId })
        expect(await projects.get('operation', String(waiting.value.runtimeInputOperationId))).toBeUndefined()
        expect(generate).toHaveBeenCalledTimes(1)
        service = createService()
        expect(await service.settings()).toEqual(selectedAgentSettings)
        await service.initialize()
        expect(await service.settings()).toEqual(selectedAgentSettings)
        expect((await projects.get('operation', admittedParent.id))!.value.frozenInput).toEqual(admittedParent.value.frozenInput)
        await service.tickContinuations()
        const reopenedWork = await projects.get('work', waitingWork.id), reopenedContinuation = await projects.get('continuation', waiting.id)
        expect(reopenedWork?.value.state).toBe('waiting_generation')
        expect(reopenedContinuation?.value).toMatchObject({ state: 'waiting_native', sourceOperationId, runtimeInputOperationId: waiting.value.runtimeInputOperationId })
        expect(await projects.get('operation', String(waiting.value.runtimeInputOperationId))).toBeUndefined()
        expect(await chatText.get({ workspaceItemId, messageId })).toEqual(human)
        expect(generate).toHaveBeenCalledTimes(1)
        restartSnapshots = { selectedAgentSettings, settingsAfterRestart: await service.settings(), sourceBeforeClose, closedWork, closedContinuation, reopenedWork, reopenedContinuation, sourceAfterReopen: await projects.get('operation', sourceOperationId), humanAfterReopen: await chatText.get({ workspaceItemId, messageId }) }
      }
      release(); await host.waitForRun(runId)
      const generated = await chatText.generationView({ workspaceItemId, runId })
      expect(generated.outputs[0]).toMatchObject({ text: supplierText, outcome: 'user_edited' })
      expect((await chatText.get({ workspaceItemId, messageId }))!.text).toBe(humanText)
      await poll(async () => { if (modelErrors.length) throw new Error(modelErrors.join('\n')); await service.tickContinuations(); return (await projects.list('continuation', created.projectId))[0]?.value.state === 'completed' }, 'verified_followup_completed')
      const completedWork = (await projects.list('work', created.projectId))[0]!, continuations = await projects.list('continuation', created.projectId), completed = continuations[0]!
      const resumedInput = (await projects.get('operation', String(completed.value.runtimeInputOperationId)))!
      expectFixtureModelProvenance(resumedInput, { kind: 'continuation', inputOperationId: resumedInput.id, sourceSessionId: created.sessionId, sourceTurnId: admittedParent.id, sourceWorkItemId: waitingWork.id, continuationId: completed.id, sourceOperationId })
      expect(completed.value.frozenInput).toEqual(admittedParent.value.frozenInput)
      if (document) {
        const documents=await projects.list('document',created.projectId)
        expect(documents).toHaveLength(1)
        expect(documents[0]!.value).toMatchObject({sourceSessionId:created.sessionId,sourceWorkItemId:completedWork.id,text:expect.stringContaining(supplierText)})
        expect(completedWork.value.state).toBe('succeeded')
        expect((await chatText.get({workspaceItemId,messageId}))!.text).toBe(humanText)
        const followup=(await projects.get('operation',String(completed.value.runtimeInputOperationId)))!
        expect(followup.value.deliveryAssessment).toBeUndefined()
        const documentOperations=(await projects.list('operation',created.projectId)).filter(operation=>operation.value.tool==='project_document')
        expect(documentOperations).toHaveLength(1)
        expect((documentOperations[0]!.value.receipt as Receipt).result).toMatchObject({documentId:documents[0]!.id,revision:1})
        expect(followup.value.toolOperationIds).toContain(documentOperations[0]!.id)
        for(let index=0;index<3;index++)await service.tickContinuations()
        expect(generate).toHaveBeenCalledTimes(1)
        await writeFile(path.join(out,'native-document-followup-proof.json'),JSON.stringify({status:'Passed',boundary:'Official OpenCode, production Harness/scheduler/document commit/original verifier and disk SQLite; deterministic local planner and text supplier. No autonomous real model or packaged UI.',contractVersion:NATIVE_TOOL_CONTRACT_VERSION,runtimeVersion:OPENCODE_VERSION,fixtureAgentModelConfigId,fixtureAgentConfigurationFingerprint,selectedAgentSettings,admittedParent,delegateOwner,sourceOperationId,runId,completedWork,completed,followup,documents,documentOperations,supplierCalls:generate.mock.calls.length,modelRequests:fixture.evidence},null,2))
        return
      }
      const final = (await chatText.get({ workspaceItemId, messageId }))!, versions = await chatText.versions({ workspaceItemId, messageId })
      expect(completedWork.id).toBe(waitingWork.id); expect(completedWork.value.state).toBe('succeeded')
      expect(continuations).toHaveLength(1); expect(completed.value.sourceOperationId).toBe(sourceOperationId)
      expect(completed.value.runtimeInputOperationId).toBe(waiting.value.runtimeInputOperationId)
      expect(final.revision).toBe(human.revision + 1); expect(final.text).toBe(`${humanText}\n${supplierText}\nNative continuation complete`)
      expect(versions).toContainEqual(expect.objectContaining({ revision: human.revision, text: humanText }))
      const followup = (await projects.get('operation', String(completed.value.runtimeInputOperationId)))!
      expect(followup.value.phase).toBe('completed'); expect(followup.value.workItemId).toBe(waitingWork.id)
      expect(followup.value.toolOperationIds).toEqual(expect.arrayContaining([expect.any(String)]))
      for (let index = 0; index < 3; index++) await service.tickContinuations()
      expect(generate).toHaveBeenCalledTimes(1); expect(requests.filter(request => request.tool === 'chat_text_generate')).toHaveLength(1)
      expect(requests.filter(request => request.resumed && request.tool === 'chat_text_write')).toHaveLength(1)
      expect(await chatText.get({ workspaceItemId, messageId })).toEqual(final)
      await service.request({ type: 'send', operationId: 'worker-continuation-restore-user', sessionId: created.sessionId, text: restoreGoal })
      await poll(async () => { if (modelErrors.length) throw new Error(modelErrors.join('\n')); return (await projects.get('operation', 'worker-continuation-restore-user'))?.value.phase === 'completed' }, 'historical_human_revision_restored')
      const restored = (await chatText.get({ workspaceItemId, messageId }))!, versionsAfterRestore = await chatText.versions({ workspaceItemId, messageId })
      const restoreInput = (await projects.get('operation', 'worker-continuation-restore-user'))!
      const restoreOperations = (await projects.list('operation', created.projectId)).filter(operation => operation.value.tool === 'chat_text_restore')
      expect(restored).toMatchObject({ id: messageId, workspaceItemId, revision: final.revision + 1, text: humanText })
      expect(versionsAfterRestore).toContainEqual(expect.objectContaining({ revision: human.revision, text: humanText }))
      expect(versionsAfterRestore).toContainEqual(expect.objectContaining({ revision: final.revision, text: final.text }))
      expect(versionsAfterRestore).toContainEqual(expect.objectContaining({ revision: restored.revision, text: humanText }))
      expect(restoreOperations).toHaveLength(1)
      expect(restoreOperations[0]!.value).toMatchObject({ phase: 'completed', tool: 'chat_text_restore', receipt: { result: { id: messageId, workspaceItemId, revision: restored.revision, text: humanText } } })
      expect(restoreInput.value.toolOperationIds).toContain(restoreOperations[0]!.id)
      expect(requests.filter(request => request.tool === 'chat_text_restore')).toHaveLength(1)
      await expect(chatText.restore({ operationId: 'stale-restore-must-preserve-latest', workspaceItemId, messageId, expectedRevision: final.revision, sourceRevision: human.revision })).rejects.toMatchObject({ code: 'chat_text_revision_conflict' })
      const afterStaleRestore = await chatText.get({ workspaceItemId, messageId }), versionsAfterStaleRestore = await chatText.versions({ workspaceItemId, messageId })
      expect(afterStaleRestore).toEqual(restored)
      expect(versionsAfterStaleRestore).toEqual(versionsAfterRestore)
      expect(generate).toHaveBeenCalledTimes(1)
      await writeFile(path.join(out, 'native-worker-continuation-proof.json'), JSON.stringify({ status: 'Passed', boundary: 'Official OpenCode executable + production Harness/scheduler/native ChatTextService/GenerationRuntimeHost/disk SQLite and production original verifier. Deterministic local planning model and gated local text supplier only; no autonomous real model, paid media supplier or packaged UI.', restartBoundary: restart ? 'Harness and official planning runtime closed, then recreated on the same disk SQLite while the original native supplier host survived. This is not a whole-process restart.' : 'No restart; live Harness control.', harnessRuntimeRestart: restart, harnessInstancesCreated: restart ? 2 : 1, restartSnapshots, runtimeVersion: OPENCODE_VERSION, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, profileDirectory: f.root, fixtureAgentModelConfigId, fixtureAgentConfigurationFingerprint, selectedAgentSettings, admittedParent, delegateOwner, ...created, workspaceItemId, sourceOperationId, runId, messageId, supplierCalls: generate.mock.calls.length, waitingWork, waiting, human, generated, final, versions, completedWork, completed, followup, restored, versionsAfterRestore, restoreInput, restoreOperations, staleRestore: { status: 'Passed', code: 'chat_text_revision_conflict', expectedRevision: final.revision, actualRevision: restored.revision, afterStaleRestore, versionsAfterStaleRestore }, requests, modelRequests: fixture.evidence, autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun', wholeProcessRestart: 'Unrun' }, null, 2))
    } catch (error) { failure = error; throw error }
    finally {
      release()
      if (failure) await writeFile(path.join(out, `failure-${Date.now()}.json`), JSON.stringify({ status: 'Failed', profileDirectory: f.root, error: String(failure), stack: failure instanceof Error ? failure.stack : undefined, modelErrors, requests, modelRequests: fixture.evidence, works: await projects.list('work', created.projectId), continuations: await projects.list('continuation', created.projectId), operations: await projects.list('operation', created.projectId) }, null, 2))
      await service.close(); await fixture.close(); await host.waitForIdle(); await host.dispose(); await f.close({ preserveFiles: true })
    }
  }, 180000)
})

function requireFixtureAgentModel(modelConfigId: string): void {
  if (modelConfigId !== 'local-continuation-agent-config') throw new Error('Select the explicit local fixture Agent model configuration.')
}

async function selectFixtureAgentModel(service: CreativeHarnessService): Promise<void> {
  const current = await service.settings()
  if (current.settings.modelId === 'local-continuation-agent-config') return
  if (current.settings.modelId) throw new Error('Unexpected persisted fixture Agent model configuration.')
  await service.request({
    type: 'saveSettings', operationId: 'fixture-agent-model-selection', expectedRevision: current.revision,
    settings: { ...current.settings, modelId: 'local-continuation-agent-config' },
  })
  const selected = await service.settings()
  expect(selected.settings).toMatchObject({ modelId: 'local-continuation-agent-config', reviewPolicy: current.settings.reviewPolicy })
  expect(selected.revision).toBe(current.revision + 1)
}

function expectFixtureModelProvenance(record: { value: Record<string, unknown> }, source: Record<string, unknown>): void {
  expect(record.value.frozenInput).toMatchObject({ modelConfigId: fixtureAgentModelConfigId, configurationFingerprint: fixtureAgentConfigurationFingerprint, nativeModelBinding: fixtureAgentBinding, settings: { modelId: fixtureAgentModelConfigId } })
  expect(fixtureAgentModelConfigId).not.toBe(fixtureAgentBinding.modelId)
  // The persisted safe envelope projects raw admission.model.binding into direct NativeContextModel fields.
  expect(record.value.contextEnvelope).toMatchObject({ authority: 'Main', admission: { source, model: { modelConfigId: fixtureAgentModelConfigId, configurationFingerprint: fixtureAgentConfigurationFingerprint, modelId: fixtureAgentBinding.modelId, providerId: fixtureAgentBinding.providerId } } })
}
