import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationDocument, AnimationRender } from '../../shared/animation/contracts'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationManagedAssets } from '../animation/AnimationManagedAssets'
import { freezeAnimationEnvironment } from '../animation/AnimationEnvironmentSnapshot'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import type { GoalNativeReader } from './CreativeGoalTypes'
import { AgentModelGateway } from './runtime/AgentModelGateway'
import type { AgentModelBinding, RuntimeToolDefinition, RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import { createProductionCreativeDeliveryVerifier } from './tools/createProductionCreativeDeliveryVerifier'
import type { NativeObservationResult } from './tools/NativeMediaObservation'

// Real native render/extractor, Gateway admission, Harness dispatch, SQLite,
// wire accounting and goal reader. The runtime carrier and model response are
// deterministic local fixtures; no official runtime or real model is invoked.
const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => { vi.restoreAllMocks(); for (const close of cleanup.splice(0).reverse()) await close() })
// Separate later full-check evidence from the original focused verification.
const evidencePrefix = process.env.HOODMAGIC_NATIVE_TARGET_EVIDENCE_PREFIX
const output = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/read-only-observation', evidencePrefix && /^[a-z0-9-]+$/u.test(evidencePrefix) ? evidencePrefix : 'standalone')
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const boundary = { deterministicNativeMain: 'Passed', autonomousRealModel: 'Unrun', officialOpenCodeRuntime: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun', details: 'Actual authenticated loopback Gateway calls enter production Harness.execute; actual AnimationService publishes a 10-frame/30fps MP4 through the bundled encoder and production extraction reads it. Deterministic local pixels and local model response replace Chromium/GPU and a real model. Existing Main observation preparation, original journal, actual wire parsing, model review and production goal reader persist through real SQLite. No paid calls, cloud, OAuth, user profiles or external network.' } as const

async function fixture() {
  const parent = resolve('../../tmp/creative-harness/read-only-observation'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), data = new VideoToolDataStore(join(directory, 'data.json'))
  await data.transact(current => current)
  const store = new SqliteGenerationRepository(join(directory, 'generation.sqlite')); cleanup.push(() => store.close())
  const projects = new CreativeProjectService(store, data), repository = new WorkflowRepository({ dataDirectory: directory, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const forbidden = vi.fn(async (): Promise<never> => { throw new Error('No real model, supplier, external network, cloud or user dialog in this fixture.') })
  const dialog = { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden }
  const library = new WorkbenchLibraryService({ dataDirectory: directory, store, readData: () => data.readStrict(), transactData: update => data.transact(update), getTextItem: async () => undefined, listCloudConnections: async () => [], listControlledArtifacts: async () => [...await store.listControlledArtifacts()], cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, dialog })
  cleanup.push(() => library.dispose()); await library.initialize()
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#247860' } }).png().toBuffer(), rgba = await sharp(png).raw().toBuffer()
  const animation = new AnimationService({ persistence: { execute: input => store.workbench({ type: 'animationCall', input }) }, assets: createAnimationManagedAssets({ library, store, dialog, dataDirectory: directory }), directory: join(directory, 'animation'),
    captureEnvironment: async () => freezeAnimationEnvironment({ version: 1, compiler: { name: 'typescript', version: '5.8.3' }, renderer: { engine: 'HoodMagic Canvas2D', version: '1', electron: 'deterministic-gateway-fixture', chromium: 'deterministic-gateway-fixture', platform: 'win32', arch: 'x64' }, encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: '4.1.0', version: 'local-bundled-encoder', sha256: 'a'.repeat(64) }, fonts: [{ family: 'Arial', fileName: 'arial.ttf', source: 'Windows system font', sha256: 'b'.repeat(64) }], libraries: [{ name: 'AnimationContext', version: '1' }] }),
    createFrames: async () => ({ frame: async () => ({ rgba, png }), dispose: async () => {} }),
  }); cleanup.push(() => animation.dispose())
  const core = { readVideoToolData: () => data.readStrict(), getVideoToolDataStore: () => data, getVideoToolDataDir: () => directory, getWorkbenchLibraryService: () => library, getGenerationStorageRuntime: () => ({ writable: true, workbenchStore: store, store }) } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => repository, getGenerationRuntimeHost: () => ({ queries: { requireRun: forbidden, getArtifacts: forbidden } }) } as unknown as MainWorkflowRuntime
  const chatText = new ChatTextService({ store, chatExists: async id => (await data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const ports = createProductionBusinessPorts({ core, workflows, projects, chatText }), verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText, animation })
  const service = new CreativeHarnessService({ projects, ports, animation, deliveryVerifier: verifier, directory: join(directory, 'creative'), extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }), resolveModel: forbidden, runtimeCheck: forbidden, runtimeExecutable: forbidden })
  cleanup.push(() => service.close())
  const binding: AgentModelBinding = { providerId: 'local-gateway', modelId: 'read-only-observation-fixture', protocol: 'chat_completions', toolCallingVerified: true, supportsImages: true, contextTokens: 64000, maxOutputTokens: 4096 }
  const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'automatic-review', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'automatic' } })
  const created = await projects.createProject({ operationId: 'read-only-project', title: 'Real read-only native observation', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const rootTurnId = 'read-only-root', inputId = 'gateway-owned-input', runtimeSessionId = 'registered-runtime', text = 'Render ten video frames and evaluate samples requested at 0 and 125 milliseconds.', session = await projects.session(created.sessionId)
  await projects.commit('admit-local-runtime-input', {}, [
    { kind: 'operation', id: rootTurnId, projectId: created.projectId, expectedRevision: 0, value: { phase: 'running', sessionId: created.sessionId, inputId, runtimeSessionId, text, frozenInput: { nativeGoalTurnId: rootTurnId, nativeGoalText: text, nativeGoalMessageId: 'actual-user-message', nativeModelBinding: binding }, context: [], toolOperationIds: [] } },
    { kind: 'session', id: session.id, projectId: created.projectId, expectedRevision: session.revision, value: { ...session.value, runtimeSessionId, runtimeBinding: created.sessionId, messages: [{ id: 'actual-user-message', turnId: rootTurnId, role: 'user', text, createdAt: new Date().toISOString() }] } },
  ], null)
  const context = { projectId: created.projectId, ownerSessionId: created.sessionId, runtimeKey: created.sessionId, storeId: 'local-runtime-carrier', extensionFingerprint: '', runtime: { stop: async () => {}, close: async () => {} }, scheduler: { shutdown: async () => {}, waitForIdle: async () => {}, snapshot: () => ({ works: [], budgets: {}, paused: false }), cancel: async () => {}, pause: async () => {} } }
  const internals = service as unknown as { runtimes: Map<string, Promise<unknown>>; turnsByRuntimeSession: Map<string, string>; definitions(): readonly RuntimeToolDefinition[]; execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt>; recordMediaWire(projectId: string, sessionId: string, body: unknown, binding: AgentModelBinding, runtimeInput?: { sessionId: string; inputId: string }): Promise<void>; goalReader: GoalNativeReader }
  internals.runtimes.set(created.sessionId, Promise.resolve(context)); internals.turnsByRuntimeSession.set(runtimeSessionId, rootTurnId)
  const invocations: RuntimeToolInvocation[] = [], wires: { model: unknown; runtimeInput: unknown }[] = []
  const gateway = new AgentModelGateway({ binding, tools: { definitions: [...internals.definitions(), ...service.business.catalog().map(item => ({ name: item.name, description: item.description, parameters: item.inputSchema }))], execute: async (invocation, signal) => { invocations.push(invocation); return internals.execute(created.projectId, context, invocation, signal) } }, transport: async request => {
    await internals.recordMediaWire(created.projectId, created.sessionId, request.body, request.binding, request.runtimeInput)
    wires.push({ model: request.body.model, runtimeInput: request.runtimeInput })
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'Deterministic sampled green frame evaluation.' }, finish_reason: 'stop' }] })
  } }); await gateway.start(); cleanup.push(() => gateway.close())
  gateway.registerSession(runtimeSessionId); gateway.beginInput(runtimeSessionId, inputId)
  let sequence = 0
  const invoke = async (toolName: string, args: Record<string, unknown>) => {
    const response = await fetch(`${gateway.connection.origin}/tools/execute`, { method: 'POST', headers: { authorization: `Bearer ${gateway.connection.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: runtimeSessionId, messageId: `runtime-message-${sequence}`, callId: `call-${sequence++}`, toolName, args, inputId: 'untrusted-body-input' }) })
    const receipt = await response.json() as RuntimeToolReceipt
    expect(response.status, JSON.stringify(receipt)).toBe(200)
    return receipt
  }
  const initial = (await invoke('animation_create', { title: 'Ten actual frames', template: 'title' })).result as AnimationDocument
  const owner = (await invoke('animation_save', { animationId: initial.id, expectedRevision: initial.revision, content: { ...initial.content, width: 16, height: 16, fps: 30, frameCount: 10, layers: [], audio: [], source: 'function render(context: AnimationContext) {}' } })).result as AnimationDocument
  const renderReceipt = await invoke('animation_render', { animationId: owner.id, expectedRevision: owner.revision, format: 'mp4' }), accepted = renderReceipt.result as AnimationRender
  let render!: AnimationRender
  await vi.waitFor(async () => { render = (await animation.renders(owner.id)).find(item => item.id === accepted.id)!; expect(render.state).toBe('succeeded') }, { timeout: 20000, interval: 20 })
  const original = await library.managed.resolve(render.contentId!)
  const beforeMembers = (await projects.get('operation', rootTurnId))!.value.toolOperationIds
  const observed = await invoke('native_observe', { source: { kind: 'animation_render', id: render.id, parentId: owner.id, revision: owner.revision }, expectedContentHash: original.content.sha256, method: 'video_frames', frameTimesSeconds: [0, 0.125] })
  const native = observed.result as NativeObservationResult, observationId = native.observation.observationId!
  const readerContext = { ...created, rootTurnId, hash: 'local-observation-context' }
  const observations = () => internals.goalReader.observations(readerContext, renderReceipt.operationId)
  const submit = async () => {
    const response = await fetch(`${gateway.connection.origin}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${gateway.connection.token}`, 'content-type': 'application/json', 'x-opencode-session-id': runtimeSessionId }, body: JSON.stringify({ model: 'creative-agent', messages: [{ role: 'user', content: native.media.map(part => ({ type: 'image_url', image_url: { url: `data:${part.mimeType};base64,${part.data}` } })) }] }) })
    expect(response.status, await response.text()).toBe(200)
  }
  return { directory, projects, service, forbidden, binding, created, rootTurnId, inputId, runtimeSessionId, gateway, invocations, wires, invoke, beforeMembers, observed, native, observationId, render, owner, observations, submit }
}

async function evidence(name: string, f: Awaited<ReturnType<typeof fixture>>, details: unknown) {
  expect(f.forbidden).not.toHaveBeenCalled(); await mkdir(output, { recursive: true })
  await writeFile(join(output, `${name}.json`), JSON.stringify({ status: 'Passed', boundary, profileDirectory: f.directory, details }, null, 2))
}

describe('real Harness read-only video observation sampling lineage', () => {
  it('derives requested times without write membership through original native receipt, actual wire and scoped model review', async () => {
    const f = await fixture(), members = (await f.projects.get('operation', f.rootTurnId))!.value.toolOperationIds as string[]
    expect(members).toEqual(f.beforeMembers); expect(members).not.toContain(f.observed.operationId); expect(members).toHaveLength(3)
    expect(f.invocations.every(invocation => invocation.inputId === f.inputId)).toBe(true)
    const journal = (await f.projects.get('operation', f.observed.operationId))!, original = object(object(journal.value.receipt).result)
    expect(object(original.observation)).not.toHaveProperty('observationId')
    expect(f.native.observation.observationId).toBe(f.observationId)
    expect(f.native.media.map(part => part.requestedFrameTimeSeconds)).toEqual([0, 0.125])
    expect(f.native.media.map(part => part.frameTimeSeconds)).toEqual([0, 0.133333])
    expect(await f.observations()).toMatchObject([{ state: 'prepared', requestedFrameTimesMs: [0, 125], actualFrameTimesMs: [0, 133.333] }])
    expect((await f.observations())[0]!.conclusion).toBeUndefined()
    await f.submit()
    expect((await f.projects.get('observation', f.observationId))!.value).toMatchObject({ state: 'submitted_to_transport', transportModelId: f.binding.modelId })
    const conclusion = 'The two actual sampled frames contain a green field; no whole-motion or audio evaluation is claimed.'
    const review = await f.invoke('native_observation_review', { observationId: f.observationId, conclusion })
    const snapshots = await f.observations()
    expect(snapshots).toMatchObject([{ state: 'submitted_to_transport', requestedFrameTimesMs: [0, 125], actualFrameTimesMs: [0, 133.333], acknowledgedInputId: f.inputId, conclusion: { actor: 'model', inputId: f.inputId, text: conclusion } }])
    expect(snapshots[0]!.frameRequestProofUnavailable).toBeUndefined()
    const after = (await f.projects.get('operation', f.rootTurnId))!.value.toolOperationIds as string[]
    expect(after).toEqual(members); expect(after).not.toContain(review.operationId)
    expect(f.wires).toEqual([{ model: f.binding.modelId, runtimeInput: { sessionId: f.runtimeSessionId, inputId: f.inputId } }])
    expect(f.gateway.inputObservation(f.runtimeSessionId, f.inputId)).toMatchObject({ modelAdmissions: 1, toolInvocations: 5, localRejections: [] })
    await evidence('read-only-observation-sampling-verification', f, { members: after, observationOperationId: f.observed.operationId, observationId: f.observationId, originalJournalHasObservationId: false, actualOriginalObservation: original.observation, snapshots, wires: f.wires })
  }, 60000)

  it('fails closed when persisted input, runtime, root, work or original sampling identity changes', async () => {
    const f = await fixture(), baseline = (await f.projects.get('observation', f.observationId))!, checks: { field: string; mappingRejected: boolean }[] = []
    expect((await f.observations())[0]!.requestedFrameTimesMs).toEqual([0, 125])
    for (const [field, value] of [['inputId', 'foreign-input'], ['inputOperationId', 'foreign-input-operation'], ['runtimeSessionId', 'foreign-runtime'], ['rootTurnId', 'foreign-root'], ['workItemId', 'foreign-worker'], ['sourceOperationId', 'foreign-native-observe']] as const) {
      const current = (await f.projects.get('observation', f.observationId))!
      await f.projects.commit(`tamper-${field}`, {}, [{ kind: 'observation', id: current.id, projectId: f.created.projectId, expectedRevision: current.revision, value: { ...baseline.value, [field]: value } }], null)
      const snapshots = await f.observations()
      expect(snapshots.every(row => row.requestedFrameTimesMs === undefined), field).toBe(true)
      for (const snapshot of snapshots) expect(snapshot.frameRequestProofUnavailable, field).toBe(true)
      checks.push({ field, mappingRejected: true })
      const changed = (await f.projects.get('observation', f.observationId))!
      await f.projects.commit(`restore-${field}`, {}, [{ kind: 'observation', id: changed.id, projectId: f.created.projectId, expectedRevision: changed.revision, value: baseline.value }], null)
      expect((await f.observations())[0]!.requestedFrameTimesMs, field).toEqual([0, 125])
    }
    const journal = (await f.projects.get('operation', f.observed.operationId))!, originalReceipt = object(journal.value.receipt), originalResult = object(originalReceipt.result)
    await f.projects.commit('tamper-original-receipt-observation-id', {}, [{ kind: 'operation', id: journal.id, projectId: f.created.projectId, expectedRevision: journal.revision, value: { ...journal.value, receipt: { ...originalReceipt, result: { ...originalResult, observation: { ...object(originalResult.observation), observationId: 'foreign-row-id' } } } } }], null)
    expect(await f.observations()).toMatchObject([{ frameRequestProofUnavailable: true }])
    expect((await f.observations())[0]!.requestedFrameTimesMs).toBeUndefined()
    expect((await f.projects.get('operation', f.rootTurnId))!.value.toolOperationIds).toEqual(f.beforeMembers)
    await evidence('read-only-observation-sampling-negative-identities', f, { checks, mismatchedOptionalReceiptObservationIdRejected: true, members: f.beforeMembers })
  }, 60000)
})
