import { workerDeliveries } from '../creative/CanvasWorkerDelivery'
import sharp from 'sharp'
import { copyFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { GenerationExecutor, SubmitContext, SubmitResult } from '@hoodmagic/generation-core'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../media/mediaConfigurationV5Contracts'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { builtInModelPresets } from '../media/registry/builtInProviderPresets'
import { GenerationRuntimeHost } from '../features/generation/GenerationRuntimeHost'
import { resolveGenerationCatalogCapability } from '../features/generation/GenerationCatalogCapabilityResolver'
import { ManagedImageInputStore } from '../features/generation/image/ManagedImageInputStore'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, expect, it, vi } from 'vitest'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { CanvasGenerationApplicationService } from '../features/generation/canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../features/generation/canvas/CanvasGenerationPreflightService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import type { CanvasPlanRequest, CanvasPlanReceipt } from '../../shared/creative/canvasPlan'
import type { ProviderRuntimeCatalogPublicDto } from '../../shared/providerConfigurationV5Contracts'
import { createNativeCanvasNodes } from '../creative/tools/NativeCanvasCreation'
import { CanvasPlanService } from './CanvasPlanService'
import type { CanvasPlanJournal } from './CanvasPlanReceipts'
import { planGraph } from './CanvasPlanGraph'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0)) await close() })

// Real project database, workflow repository, native compiler, command ledger,
// scheduler and original files. Only the model catalog and provider executors are synthetic.
async function fixture(withDependency = false) {
  const f = await templateServiceTestFixture()
  cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data)
  const { projectId, sessionId } = await projects.createProject({ operationId: 'project', title: 'Studio', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const { workspaceItemId: boardId } = await projects.createTask({ operationId: 'board', projectId, sessionId, kind: 'canvas', title: 'Board' }) as { workspaceItemId: string }
  const initial = await f.repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(boardId), createCanvasPrimaryWorkflow)
  const publicCatalog = { defaults: { image: 'model-1', video: 'video-model' }, models: [{ mediaKind: 'video', modelConfigId: 'video-model', readiness: 'ready', surfaces: { canvas: 'ready' },
    display: { modelLabel: 'Demo video' }, capabilities: { supportedResolutions: ['720p'], supportedRatios: ['adaptive'], durationMin: 4, durationMax: 10,
      supportsAudio: true, supportsWebSearch: false, inputRules: { editDurationFollowsSource: true } } }, { mediaKind: 'image', modelConfigId: 'model-1', readiness: 'ready', surfaces: { canvas: 'ready' },
    display: { modelLabel: 'Demo image' }, capabilities: { textToImage: true, referenceImage: true, supportedSizes: ['1024x1024'], defaultSize2k: '1024x1024',
      supportedQualities: ['auto'], supportedFormats: ['png'], maxOutputCount: 1 } }] } as unknown as ProviderRuntimeCatalogPublicDto
  const nodes = createNativeCanvasNodes(publicCatalog, [1, 2, 3, 4].map(i => ({ key: `shot-${i}`, kind: 'video', prompt: `Shot ${i}`,
    generationMode: 'reference', position: { x: 500 * i, y: 0 } }))).map(node => {
    if (node.type !== 'video_generation') throw new Error('Expected a video node')
    // Same as CanvasIntentDraft: reference mode cannot carry placeholder frame slots.
    const { frameInputs: _slots, ...data } = node.data
    return { ...node, data }
  })
  const sources = createNativeCanvasNodes(publicCatalog, [{ key: 'source', position: { x: 0, y: 0 }, kind: 'image', prompt: 'Reference' }])
  const saved = await f.repository.applyCanvasCommand({ workflowId: initial.id, expectedGraphRevision: initial.revision, commandId: 'seed', operations: [
    { type: 'add_nodes', nodes: [...nodes, ...sources] }, ...(withDependency ? [{ type: 'connect_edges' as const, edges: [
      { id: 'reference', sourceNodeId: 'source', sourceHandle: 'image' as const, targetNodeId: 'shot-2', targetHandle: 'referenceImages' as const, order: 0,
        binding: { mode: 'follow_active' as const, sourceNodeId: 'source' } }] }] : []),
  ] })
  const ids = saved.nodeIdentityAssignments.map(n => n.permanentNodeId), shots = ids.slice(0, 3)
  const scope = { type: 'canvasPlan' as const, projectId, sessionId, boardId, selectionRevision: 0 }
  const prepare = { ...scope, action: 'prepare' as const, operationId: 'story', expectedWorkflowRevision: saved.graphRevision, targetNodeIds: shots }
  const list = { ...scope, action: 'list' as const }, resume = { ...scope, action: 'resume' as const, operationId: prepare.operationId }
  const stop = { ...resume, action: 'cancel' as const }
  const confirm = (fingerprint: string) => ({ ...scope, action: 'confirm' as const, operationId: prepare.operationId, fingerprint })
  const attempts: string[] = []
  const provider = { timeout: 'none' as 'none' | 'failed' | 'submission_unknown', credential: 'initial' }
  const image = await new ManagedImageInputStore(f.dataDirectory).put(await sharp({ create: { width: 512, height: 512, channels: 3, background: 'red' } }).png().toBuffer())
  const catalog: ProviderConfigurationV5RuntimeCatalogPublicDto = {
    version: 5, providerProfiles: [{ id: 'p1', providerDefinitionId: 'openai-compatible', enabled: true, name: 'Mock provider' }],
    providerConnections: [{ id: 'c1', providerProfileId: 'p1', slotId: 'generation', enabled: true, endpoint: { status: 'configured' },
      credential: { fields: [], complete: true, usable: true }, configurationStatus: { state: 'complete' } }],
    mediaModelConfigs: [{ id: 'model-1', providerConnectionId: 'c1', mediaKind: 'image', upstreamModel: 'gpt-image-2', adapterId: 'openai.images',
      capabilitySchemaId: 'capability.openai.images.v1', capabilityValues: builtInModelPresets().find(p => p.upstreamModel === 'gpt-image-2')!.capabilityValues,
      label: 'Image', contractVersion: 1, enabled: true, buildStatus: { state: 'supported' }, configurationStatus: { state: 'complete' },
      connectionTestSupport: { mode: 'unsupported', reasonCode: 'not_required' }, runtimeReadiness: { state: 'ready' },
      surfaceAvailability: { canvas: { state: 'ready' }, chat: { state: 'ready' } } }], defaults: {}, retiredModelBindings: [],
  }
  const videoPreset = builtInModelPresets().find(p => p.providerDefinitionId === 'volcengine' && p.upstreamModel === 'doubao-seedance-2-5-260628')!
  const full: ProviderConfigurationV5RuntimeCatalogPublicDto = { ...catalog,
    providerProfiles: [...catalog.providerProfiles, { ...catalog.providerProfiles[0]!, id: 'p2', providerDefinitionId: 'volcengine' }],
    providerConnections: [...catalog.providerConnections, { ...catalog.providerConnections[0]!, id: 'c2', providerProfileId: 'p2' }],
    mediaModelConfigs: [...catalog.mediaModelConfigs, { ...catalog.mediaModelConfigs[0]!, id: 'video-model', providerConnectionId: 'c2', mediaKind: 'video',
      upstreamModel: videoPreset.upstreamModel, adapterId: videoPreset.adapterId, capabilitySchemaId: videoPreset.capabilitySchemaId, capabilityValues: videoPreset.capabilityValues }],
  }
  const core = { getVideoToolDataDir: () => f.dataDirectory, getMediaConfigurationV5Service: () => ({
    listRendererGenerationRuntimeCatalog: async () => publicCatalog,
    resolveRuntimeBinding: async (modelConfigId: string) => ({ ...full.mediaModelConfigs.find(m => m.id === modelConfigId), modelConfigId,
      credentialBindingId: provider.credential, endpointConfig: { baseUrl: 'https://isolated.invalid' } }),
  }) } as unknown as MainCoreRuntime
  const video = f.original.originals.find(o => o.content.contentKind === 'video')!
  const videoDirectory = join(f.dataDirectory, 'generated-results', 'videos')
  await mkdir(videoDirectory, { recursive: true })
  const submitVideo = vi.fn(async (_input: unknown, { run }: SubmitContext): Promise<SubmitResult> => {
    attempts.push(run.nodeId)
    if (run.nodeId === shots[1] && provider.timeout !== 'none') return { disposition: provider.timeout,
      error: { code: 'provider_timeout', message: 'private provider response', retryable: true } }
    const id = `video-${run.nodeId}-${attempts.length}`
    await copyFile(video.filePath, join(videoDirectory, `${id}.mov`))
    return { disposition: 'completed', artifacts: [{ id, runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId, mediaKind: 'video', role: 'video',
      outputIndex: 0, isPrimary: true, origin: 'provider_generation', availability: 'available', locator: { kind: 'controlled_local', url: `hoodmagic-media://artifact/${id}` },
      contentIdentity: `sha256:${video.content.sha256}`, metadata: { sha256: video.content.sha256 }, createdAt: run.acceptedAt }] }
  })
  const submit = vi.fn(async (_input: unknown, { run }: SubmitContext): Promise<SubmitResult> => ({ disposition: 'completed', artifacts: [{
    id: 'original', runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId, mediaKind: 'image', role: 'image', outputIndex: 0, isPrimary: true,
    origin: 'provider_generation', availability: 'available', locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${image.contentHash}` },
    contentIdentity: `sha256:${image.contentHash}`, metadata: { ...image }, createdAt: run.acceptedAt,
  }] }))
  const cancel = vi.fn<GenerationExecutor['cancel']>(async () => ({ disposition: 'cancelled' }))
  const executor: GenerationExecutor<unknown> = { mediaKind: 'image', capabilities: { mediaKind: 'image', asynchronous: true,
    supportsCancellation: true, supportsReconciliation: true, supportsMultipleOutputs: false, supportsIdempotencyKey: false, maxOutputs: 1, acceptedInputMedia: [] },
    prepare: async () => ({}), discardPrepared: async () => {}, submit, cancel,
    reconcile: async () => ({ status: 'unknown' }), materialize: async () => [] }
  const open = () => {
    const getWorkflow = (id: string) => f.repository.getWorkflow(id)
    // No polling timers or provider access. All test dispositions come from the local executors.
    const host = new GenerationRuntimeHost({ dataDirectory: f.dataDirectory, getWorkflow, getRuntimeCatalog: async () => full, delay: () => new Promise<void>(() => {}),
      store: new SqliteGenerationRepository(join(f.root, 'native.sqlite')), resolveCanvasOwner: async (workflow, nodeId) => ({
        kind: 'canvas', workspaceItemId: (await projects.canvasWorkspaceItemId(workflow.projectId))!, workflowId: workflow.id, nodeId,
      }) })
    host.registerExecutor(executor)
    host.registerExecutor({ ...executor, mediaKind: 'video', submit: submitVideo,
      capabilities: { ...executor.capabilities, mediaKind: 'video', acceptedInputMedia: ['image', 'video', 'audio'] } })
    const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as unknown as MainWorkflowRuntime
    const preflight = new CanvasGenerationPreflightService({ getWorkflow, bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
      resolveCatalogCapability: async node => resolveGenerationCatalogCapability(node, full) })
    const application = new CanvasGenerationApplicationService({ preflight, generationHost: host })
    const service = () => new CanvasPlanService({ core, workflows, projects: new CreativeProjectService(f.store, f.data), canvas: { application } })
    const plans = service()
    const execute = async (input: CanvasPlanRequest) => (await plans.execute(input)).plans[0]!
    const settle = async (plan: CanvasPlanReceipt) => {
      for (const step of plan.steps) if (step.runId) await host.waitForRun(step.runId)
      return execute(list)
    }
    return { host, execute, settle, plans, service, application, start: vi.spyOn(application, 'start') }
  }
  return { open, projects, f, prepare, confirm, resume, list, provider, attempts, shots, ids, saved, submit, submitVideo, cancel, stop }
}
it.each(['failed', 'submission_unknown'] as const)('three native shots: #2 timeout (%s), SQLite reopen, #1 and #3 never resubmitted', async disposition => {
  const f = await fixture()
  f.provider.timeout = disposition
  const first = f.open()
  let draft: CanvasPlanReceipt, before: CanvasPlanReceipt
  try {
    draft = await first.execute(f.prepare)
    expect(draft, JSON.stringify(draft)).toMatchObject({ state: 'ready', budget: { maxCalls: 3, uploadNodeIds: [] } })
    expect(draft.steps.map(s => s.nodeId)).toEqual(f.shots)
    expect(first.start).not.toHaveBeenCalled()
    await expect(first.execute(f.confirm('a'.repeat(64)))).rejects.toThrow()
    const [accepted] = await Promise.all([first.execute(f.confirm(draft.fingerprint!)), first.execute(f.confirm(draft.fingerprint!))])
    expect(accepted.steps.every(s => s.runId), JSON.stringify(accepted)).toBe(true)
    before = await first.settle(accepted)
    expect(before.steps.map(s => s.state), JSON.stringify(before)).toEqual(['succeeded', disposition === 'failed' ? 'failed' : 'unknown', 'succeeded'])
    expect(first.start).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(before)).not.toContain('private provider response')
    expect(f.attempts.slice().sort()).toEqual([...f.shots].sort())
  } finally { await first.host.dispose() }
  f.provider.timeout = 'none'
  const cold = f.open()
  try {
    expect(await cold.execute(f.list)).toEqual(before)
    expect(await cold.execute(f.confirm(draft.fingerprint!))).toEqual(before)
    expect(await cold.execute(f.prepare)).toEqual(before)
    const next = await cold.execute(f.resume)
    expect(cold.start).not.toHaveBeenCalled()
    if (disposition === 'submission_unknown') {
      expect(next).toEqual(before)
      expect(next.canResume).toBe(false)
      expect(next.fingerprint).toBeUndefined()
      expect(f.attempts).toHaveLength(3)
    } else {
      expect(next).toMatchObject({ state: 'ready', budget: { maxCalls: 1 } })
      expect(next.steps.filter(s => s.state === 'ready').map(s => s.nodeId)).toEqual([f.shots[1]])
      expect(next.fingerprint).not.toBe(draft.fingerprint)
      const completed = await cold.settle(await cold.execute(f.confirm(next.fingerprint!)))
      expect(completed.state, JSON.stringify(completed)).toBe('succeeded')
      expect(completed.steps[0]).toEqual(before.steps[0]); expect(completed.steps[2]).toEqual(before.steps[2])
      expect(completed.steps[1]!.runId).not.toBe(before.steps[1]!.runId)
      expect(completed.steps.every(s => s.outputRefs.length === 1)).toBe(true)
      expect(await cold.execute(f.resume)).toEqual(completed)
      expect(cold.start).toHaveBeenCalledOnce()
      expect(f.attempts.slice(3)).toEqual([f.shots[1]])
      const journal = (await f.projects.list('operation', f.prepare.projectId)).find(r => r.value.kind === 'canvas_plan')!.value as CanvasPlanJournal
      expect(journal.receipt).toEqual(completed)
      expect(journal.approvals.map(a => a.budget.maxCalls)).toEqual([3, 1])
      expect(new Set(journal.attempts.map(a => a.commandId)).size).toBe(4)
      expect(journal.attempts.every(a => a.runId)).toBe(true)
    }
  } finally { await cold.host.dispose() }
})

it('only executes missing prerequisites; defers downstream upload until its exact selected original, grant and new approval', async () => {
  const f = await fixture(true), current = f.open()
  const source = f.ids[4]!, second = f.shots[1]!
  try {
    const initial = await current.execute(f.prepare)
    expect(initial.steps.map(s => s.nodeId)).toEqual([f.shots[0], source, second, f.shots[2]])
    expect(initial.steps[2]).toMatchObject({ state: 'blocked', dependsOn: [source], sourceNodeIds: [source] })
    expect(initial.budget.maxCalls, JSON.stringify(initial)).toBe(3)
    const first = await current.settle(await current.execute(f.confirm(initial.fingerprint!)))
    expect(first.steps.map(s => s.state), JSON.stringify(first)).toEqual(['succeeded', 'succeeded', 'blocked', 'succeeded'])
    expect(first.canResume).toBe(true)
    expect(f.attempts.slice().sort()).toEqual([f.shots[0], f.shots[2]])
    const denied = await current.execute(f.resume)
    expect(denied.steps[2]!.state).toBe('rejected')
    expect(denied.fingerprint).toBeUndefined()
    await f.projects.commit('enable-cloud', {}, [{ kind: 'settings', id: `cloud-upload-${f.prepare.projectId}`,
      projectId: f.prepare.projectId, expectedRevision: 0, value: { enabled: true } }], null)
    const next = await current.execute(f.resume)
    expect(next.budget, JSON.stringify(next)).toEqual({ maxCalls: 1, uploadNodeIds: [source] })
    expect(current.start).toHaveBeenCalledTimes(3)
    const done = await current.settle(await current.execute(f.confirm(next.fingerprint!)))
    expect(done.state, JSON.stringify(done)).toBe('succeeded')
    expect(f.submit).toHaveBeenCalledOnce()
    expect(f.attempts.at(-1)).toBe(second)
    const selected = await current.plans.execute({ ...f.prepare, operationId: 'new-shot', targetNodeIds: [second] })
    expect(selected.plans[1]!.steps.map(s => s.nodeId)).toEqual([second])
    expect(selected.plans[1]!.steps[0]!.sourceNodeIds).toEqual([source])
    expect(f.submit).toHaveBeenCalledOnce()
  } finally { await current.host.dispose() }
})

it('rejects scope, model, budget and target substitution, stale graph and binding replacement before starting', async () => {
  const f = await fixture(), current = f.open()
  try {
    for (const patch of [{ projectId: 'wrong' }, { sessionId: 'wrong' }, { selectionRevision: 1 }, { boardId: 'wrong' },
      { modelConfigId: 'video-model' }, { budget: { maxCalls: 99 } }, { action: 'start' }, { targetNodeIds: [] },
      { targetNodeIds: [f.shots[0], f.shots[0]] }, { targetNodeIds: ['absent'] }, { expectedWorkflowRevision: 0 }]) {
      await expect(current.execute({ ...f.prepare, ...patch } as CanvasPlanRequest)).rejects.toThrow()
    }
    const draft = await current.execute(f.prepare)
    await expect(current.execute({ ...f.prepare, targetNodeIds: f.shots.slice(1) })).rejects.toThrow()
    f.provider.credential = 'replaced'
    const changed = await current.execute(f.confirm(draft.fingerprint!))
    expect(changed.fingerprint).toBeUndefined()
    const next = await current.execute(f.resume)
    expect(next.fingerprint).toBeTruthy()
    expect(next.fingerprint).not.toBe(draft.fingerprint)
    await f.f.repository.applyCanvasCommand({ workflowId: next.workflowId, expectedGraphRevision: next.workflowRevision,
      commandId: 'human-edit', operations: [{ type: 'move_nodes', positions: { [f.shots[0]!]: { x: 0, y: 100 } } }] })
    await expect(current.execute(f.confirm(next.fingerprint!))).rejects.toThrow()
    expect(await current.execute(f.list)).toMatchObject({ state: 'stale', canResume: false })
    expect(current.start).not.toHaveBeenCalled()
  } finally { await current.host.dispose() }
})

it('preserves an unknown post-authorization handoff with no run, even across a new service instance', async () => {
  const f = await fixture(), first = f.open()
  try {
    const plan = await first.execute({ ...f.prepare, targetNodeIds: [f.shots[0]!] })
    first.start.mockImplementationOnce(async (_req, authorize) => {
      await authorize!({ kind: 'video', modelConfigId: 'video-model', hasReferences: false, hasVideoReferences: false })
      throw new Error('Lost response')
    })
    expect(await first.execute(f.confirm(plan.fingerprint!))).toMatchObject({ state: 'unknown', canResume: false })
  } finally { await first.host.dispose() }
  const cold = f.open()
  try {
    expect(await cold.execute(f.resume)).toMatchObject({ state: 'unknown', canResume: false })
    const missing = await cold.execute(f.stop)
    expect(missing.steps[0]?.state).toBe('unknown')
    expect(missing.steps[0]?.runId).toBeUndefined()
    expect(missing.canCancel).toBeUndefined()
    expect(f.cancel).not.toHaveBeenCalled()
    const other = await cold.plans.execute({ ...f.prepare, operationId: 'replacement', targetNodeIds: [f.shots[0]!] })
    expect(other.plans[1]!.state).toBe('rejected')
    expect(other.plans[1]!.fingerprint).toBeUndefined()
    await expect(cold.execute({ ...f.confirm('a'.repeat(64)), operationId: 'replacement' })).rejects.toThrow()
    expect(cold.start).not.toHaveBeenCalled()
  } finally { await cold.host.dispose() }
})

it('rejects cycles on the active subgraph, not on an unrelated branch', async () => {
  const f = await fixture(), current = f.open()
  try {
    const original = await f.f.repository.getWorkflow(f.saved.workflow.id)
    const [a, b, c] = f.shots as [string, string, string]
    const cyclic = { ...original, edges: [a, b].map((sourceNodeId, i) => ({ id: `cycle-${i}`, sourceNodeId, targetNodeId: i ? a : b,
      order: 0, sourceHandle: 'video' as const, targetHandle: 'referenceVideos' as const })) }
    await expect(planGraph(cyclic, [a], current.host.queries)).rejects.toThrow()
    expect((await planGraph(cyclic, [c], current.host.queries)).map(s => s.nodeId)).toEqual([c])
    const invalid = { ...original, edges: [{ ...cyclic.edges[0]!, sourceHandle: 'audio' as const }] }
    await expect(planGraph(invalid, [b], current.host.queries)).rejects.toThrow()
    expect(current.start).not.toHaveBeenCalled()
  } finally { await current.host.dispose() }
})

it('keeps native success after a lost acknowledgment, and never rebuys a lost original', async () => {
  const f = await fixture(), current = f.open()
  try {
    const plan = await current.execute({ ...f.prepare, targetNodeIds: [f.shots[0]!] })
    const original = CanvasGenerationApplicationService.prototype.start
    current.start.mockImplementationOnce(async (request, authorize) => {
      await original.call(current.application, request, authorize)
      throw new Error('Lost acknowledgment after a durable native command')
    })
    const done = await current.settle(await current.execute(f.confirm(plan.fingerprint!)))
    expect(done.state, JSON.stringify(done)).toBe('succeeded')
    const query = vi.spyOn(current.host.queries, 'getArtifacts').mockResolvedValue([])
    try {
      expect(await current.execute(f.resume)).toMatchObject({ state: 'unknown', canResume: false, steps: [{ state: 'unknown', outputRefs: [] }] })
    } finally { query.mockRestore() }
    expect(await current.execute(f.list)).toEqual(done)
    expect(current.start).toHaveBeenCalledOnce()
    expect(f.attempts).toEqual([f.shots[0]])
  } finally { await current.host.dispose() }
})

it('blocks admission if the board is taken over between preflight and the native transfer check', async () => {
  const f = await fixture(), current = f.open()
  try {
    const plan = await current.execute({ ...f.prepare, targetNodeIds: [f.shots[0]!] })
    const original = CanvasGenerationApplicationService.prototype.start
    current.start.mockImplementationOnce(async (request, authorize) => {
      await f.projects.commit('takeover', {}, [{ kind: 'lease', projectId: plan.projectId, id: 'lease', expectedRevision: 0,
        value: { active: true, targetId: plan.boardId } }], null)
      return original.call(current.application, request, authorize)
    })
    const denied = await current.execute(f.confirm(plan.fingerprint!))
    expect(denied.steps[0]!.state).toBe('rejected')
    expect(f.attempts).toEqual([])
    await expect(current.execute(f.resume)).rejects.toThrow()
  } finally { await current.host.dispose() }
})

it('CAS consumes one human approval across independent Main service instances', async () => {
  const f = await fixture(), current = f.open()
  try {
    const draft = await current.execute({ ...f.prepare, targetNodeIds: [f.shots[0]!] })
    const approve = f.confirm(draft.fingerprint!)
    const requests = await Promise.allSettled([current.plans.execute(approve), current.service().execute(approve)])
    expect(requests.some(r => r.status === 'fulfilled')).toBe(true)
    const done = await current.settle(await current.execute(f.list))
    expect(done.state).toBe('succeeded')
    expect(current.start).toHaveBeenCalledOnce()
    expect(f.attempts).toEqual([f.shots[0]])
  } finally { await current.host.dispose() }
})

it('keeps a failed prerequisite separate from the two independent shots; a retry cannot spend its downstream call', async () => {
  const f = await fixture(true), current = f.open()
  try {
    f.submit.mockResolvedValueOnce({ disposition: 'failed', error: { code: 'request_rejected', message: 'private', retryable: false } })
    const draft = await current.execute(f.prepare)
    const partial = await current.settle(await current.execute(f.confirm(draft.fingerprint!)))
    expect(partial.steps.map(s => s.state)).toEqual(['succeeded', 'failed', 'blocked', 'succeeded'])
    const retry = await current.execute(f.resume)
    expect(retry.budget.maxCalls).toBe(1)
    expect(retry.steps.filter(s => s.state === 'ready').map(s => s.nodeId)).toEqual([f.ids[4]])
    const restored = await current.settle(await current.execute(f.confirm(retry.fingerprint!)))
    expect(restored.steps.map(s => s.state)).toEqual(['succeeded', 'succeeded', 'blocked', 'succeeded'])
    expect(f.attempts.slice().sort()).toEqual([f.shots[0], f.shots[2]])
    expect(f.submit).toHaveBeenCalledTimes(2)
  } finally { await current.host.dispose() }
})

it('withdraws only the scoped draft including blocked descendants; stale approval cannot be revived after reopening', async () => {
  const f = await fixture(true), first = f.open()
  let draft: CanvasPlanReceipt, withdrawn: CanvasPlanReceipt
  try {
    draft = await first.execute(f.prepare)
    expect(draft.canCancel).toBe(true)
    for (const patch of [{ runId: 'injected' }, { nodeId: f.shots[0] }, { commandId: 'foreign' }, { fingerprint: draft.fingerprint },
      { operationId: 'absent' }, { projectId: 'other' }, { boardId: 'other' }, { sessionId: 'other' }, { selectionRevision: 1 }]) {
      await expect(first.execute({ ...f.stop, ...patch } as CanvasPlanRequest)).rejects.toThrow()
    }
    expect(await first.execute(f.list)).toEqual(draft)
    withdrawn = await first.execute(f.stop)
    expect(withdrawn).toMatchObject({ state: 'cancelled', canResume: false, cancelRequested: true })
    expect(withdrawn.steps.every(s => s.state === 'cancelled' && s.attempt === 0 && !s.runId)).toBe(true)
    expect(withdrawn.canCancel).toBeUndefined()
    expect(withdrawn.fingerprint).toBeUndefined()
    await expect(first.execute(f.confirm(draft.fingerprint!))).rejects.toThrow()
    expect(first.start).not.toHaveBeenCalled()
  } finally { await first.host.dispose() }
  const cold = f.open()
  try {
    for (const r of [f.stop, f.resume, f.prepare]) expect(await cold.execute(r)).toEqual(withdrawn)
    await expect(cold.execute(f.confirm(draft.fingerprint!))).rejects.toThrow()
    expect(cold.start).not.toHaveBeenCalled()
    expect(f.cancel).not.toHaveBeenCalled()
  } finally { await cold.host.dispose() }
})

it.each(['cancelled', 'unknown'] as const)('only cancels the bound live shot once (%s), not siblings or another plan, even on cold replay', async disposition => {
  const f = await fixture(), current = f.open()
  const submit = f.submitVideo.getMockImplementation()!
  const [one, two, three, other] = f.ids as [string, string, string, string]
  f.submitVideo.mockImplementation(async (input, context) => [two, other].includes(context.run.nodeId)
    ? { disposition: 'provider_accepted', provider: 'mock', accountScope: 'mock', providerTaskId: `private-${context.run.id}` }
    : submit(input, context))
  f.cancel.mockResolvedValueOnce({ disposition })
  let stopResult: CanvasPlanReceipt, approval: ReturnType<typeof f.confirm>
  try {
    const draft = await current.execute(f.prepare)
    approval = f.confirm(draft.fingerprint!)
    const accepted = await current.execute(approval)
    const foreign = { ...f.prepare, operationId: 'other', targetNodeIds: [other] }
    const outside = (await current.plans.execute(foreign)).plans.find(p => p.operationId === 'other')!
    const otherRun = (await current.plans.execute({ ...f.confirm(outside.fingerprint!), operationId: 'other' }))
      .plans.find(p => p.operationId === 'other')!.steps[0]!.runId!
    const runId = accepted.steps[1]!.runId!
    for (const step of accepted.steps) if (step.nodeId !== two) await current.host.waitForRun(step.runId!)
    for (const id of [runId, otherRun]) await vi.waitFor(async () => expect((await current.host.queries.requireRun(id)).status).toBe('queued'))
    const before = await current.execute(f.list)
    expect(before.canCancel).toBe(true)
    expect(before.steps.map(s => s.nodeId)).toEqual([one, two, three])
    await expect(current.execute({ ...f.stop, runId: otherRun } as CanvasPlanRequest)).rejects.toThrow()
    const original = current.host.cancel.bind(current.host)
    const native = vi.spyOn(current.host, 'cancel')
    if (disposition === 'cancelled') native.mockImplementationOnce(async command => {
      await original(command)
      throw new Error('Lost native cancellation ACK')
    })
    const [result, twice] = await Promise.all([current.execute(f.stop), current.execute(f.stop)])
    stopResult = result
    expect(twice).toEqual(result)
    expect(result).toMatchObject({ cancelRequested: true, canResume: false, state: disposition === 'unknown' ? 'unknown' : 'partial' })
    expect(result.canCancel).toBeUndefined()
    expect(result.steps[0]).toEqual(before.steps[0]); expect(result.steps[2]).toEqual(before.steps[2])
    expect(result.steps[1]).toMatchObject({ runId, state: disposition })
    expect(JSON.stringify(result)).not.toContain('private-')
    expect(native).toHaveBeenCalledOnce()
    expect(native).toHaveBeenCalledWith(expect.objectContaining({ type: 'cancel_generation', reason: 'user', runId }))
    expect(f.cancel.mock.calls[0]?.[0]).toMatchObject({ id: runId, nodeId: two, owner: { kind: 'canvas', workspaceItemId: f.prepare.boardId } })
    expect((await current.host.queries.requireRun(otherRun)).status).toBe('queued')
    if (disposition === 'unknown') expect(result.steps[1]!.diagnostics.join()).toContain('取消结果待核对')
    else expect((await current.host.queries.requireRun(runId)).cancellationReason).toBe('user')
  } finally { await current.host.dispose() }
  const cold = f.open()
  try {
    for (const request of [f.list, f.stop, f.resume, approval]) expect(await cold.execute(request)).toEqual(stopResult)
    expect(cold.start).not.toHaveBeenCalled()
    expect(f.cancel).toHaveBeenCalledOnce()
    expect(f.submitVideo).toHaveBeenCalledTimes(4)
  } finally { await cold.host.dispose() }
})

it('continues cancellation across independent branches but never stops or resends submission_unknown', async () => {
  const f = await fixture(), current = f.open()
  f.provider.timeout = 'submission_unknown'
  const submit = f.submitVideo.getMockImplementation()!
  f.submitVideo.mockImplementation(async (input, context) => context.run.nodeId === f.shots[1] ? submit(input, context)
    : { disposition: 'provider_accepted', provider: 'mock', accountScope: 'mock', providerTaskId: `task-${context.run.id}` })
  f.cancel.mockResolvedValueOnce({ disposition: 'unknown' })
  try {
    const draft = await current.execute(f.prepare)
    const accepted = await current.execute(f.confirm(draft.fingerprint!))
    await vi.waitFor(async () => expect((await current.execute(f.list)).steps.map(s => s.state)).toEqual(['running', 'unknown', 'running']))
    const stopped = await current.execute(f.stop)
    expect(stopped.steps.map(s => s.state)).toEqual(['unknown', 'unknown', 'cancelled'])
    expect(stopped.steps[1]!.runId).toBe(accepted.steps[1]!.runId)
    expect(await current.execute(f.stop)).toEqual(stopped)
    expect(await current.execute(f.resume)).toEqual(stopped)
    expect(f.cancel.mock.calls.map(([run]) => run.id)).toEqual([accepted.steps[0]!.runId, accepted.steps[2]!.runId])
    expect(f.submitVideo).toHaveBeenCalledTimes(3)
  } finally { await current.host.dispose() }
})

it('a queued withdrawal interrupts a confirming wave before the next handoff', async () => {
  const f = await fixture(), current = f.open()
  try {
    const draft = await current.execute(f.prepare)
    let withdrawal: Promise<CanvasPlanReceipt> | undefined
    current.start.mockImplementationOnce(async (request, authorize) => {
      const run = await CanvasGenerationApplicationService.prototype.start.call(current.application, request, authorize)
      await current.host.waitForRun(run.id)
      withdrawal = current.execute(f.stop)
      return run
    })
    await current.execute(f.confirm(draft.fingerprint!))
    const result = await withdrawal
    expect(result?.steps.map(s => s.state)).toEqual(['succeeded', 'cancelled', 'cancelled'])
    expect(result?.canResume).toBe(false)
    expect(await current.execute(f.confirm(draft.fingerprint!))).toEqual(result)
    expect(current.start).toHaveBeenCalledOnce()
    expect(f.cancel).not.toHaveBeenCalled()
  } finally { await current.host.dispose() }
})

it('withdraws the retry fingerprint without changing any of the three original terminal receipts', async () => {
  const f = await fixture(), current = f.open()
  f.provider.timeout = 'failed'
  try {
    const draft = await current.execute(f.prepare)
    const original = await current.settle(await current.execute(f.confirm(draft.fingerprint!)))
    const retry = await current.execute(f.resume)
    expect(retry).toMatchObject({ canCancel: true, budget: { maxCalls: 1 } })
    const withdrawn = await current.execute(f.stop)
    expect(withdrawn).toMatchObject({ state: 'partial', cancelRequested: true, canResume: false, budget: { maxCalls: 0 } })
    expect(withdrawn.steps).toEqual(original.steps)
    expect(withdrawn.fingerprint).toBeUndefined()
    await expect(current.execute(f.confirm(retry.fingerprint!))).rejects.toThrow()
    expect(await current.execute(f.resume)).toEqual(withdrawn)
    expect(f.cancel).not.toHaveBeenCalled()
    expect(f.submitVideo).toHaveBeenCalledTimes(3)
  } finally { await current.host.dispose() }
})

it('withdrawal inside native preflight blocks the transfer callback before any paid handoff', async () => {
  const f = await fixture(), current = f.open()
  try {
    const draft = await current.execute(f.prepare)
    let withdrawal: Promise<CanvasPlanReceipt> | undefined
    current.start.mockImplementationOnce(async (request, authorize) => {
      withdrawal = current.execute(f.stop)
      return CanvasGenerationApplicationService.prototype.start.call(current.application, request, authorize)
    })
    await current.execute(f.confirm(draft.fingerprint!))
    const result = await withdrawal
    expect(result).toMatchObject({ state: 'cancelled', cancelRequested: true, canResume: false })
    expect(result?.steps.map(s => s.state)).toEqual(['cancelled', 'cancelled', 'cancelled'])
    expect(await current.execute(f.confirm(draft.fingerprint!))).toEqual(result)
    expect(f.cancel).not.toHaveBeenCalled()
    expect(f.submitVideo).not.toHaveBeenCalled()
  } finally { await current.host.dispose() }
})

it('projects verified deliveries for selected nodes only, with no ledger write, credentials, grants or retries', async () => {
  const f = await fixture(), current = f.open()
  f.provider.timeout = 'submission_unknown'
  try {
    const draft = await current.execute(f.prepare)
    const done = await current.settle(await current.execute(f.confirm(draft.fingerprint!)))
    const rows = await f.projects.list('operation',done.projectId)
    const graph = await f.f.repository.getWorkflow(done.workflowId)
    const grant = {...f.list,writable:f.shots.slice(0,2)}
    const read = (scope:typeof grant) => workerDeliveries(f.projects,graph,scope,{queries:current.host.queries,directory:f.f.dataDirectory})
    const spy = vi.spyOn(current.host.queries,'getCommandRun')
    for (const scope of [{...grant,sessionId:'wrong'},{...grant,projectId:'wrong'},{...grant,boardId:'wrong'},
      {...grant,selectionRevision:9},{...grant,writable:[]}]) expect((await read(scope)).size).toBe(0)
    expect(spy).not.toHaveBeenCalled()
    expect([...(await read(grant))]).toEqual([[f.shots[0],{state:'succeeded',verifiedOutputs:1}], [f.shots[1],{state:'unknown',verifiedOutputs:0}]])
    expect(spy).toHaveBeenCalledTimes(2)
    expect(await f.projects.list('operation',done.projectId)).toEqual(rows)
    expect(f.attempts).toHaveLength(3)
  } finally { await current.host.dispose() }
})
