import { copyFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import sharp from 'sharp'
import { afterEach, expect, it, vi } from 'vitest'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import type { GenerationExecutor, SubmitContext, SubmitResult } from '@hoodmagic/generation-core'
import type { ProviderRuntimeCatalogPublicDto } from '../../../shared/providerConfigurationV5Contracts'
import type { CanvasPlanRequest, CanvasPlanScope } from '../../../shared/creative/canvasPlan'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { CreativeProjectArchive } from '../../creative/CreativeProjectArchive'
import { CreativeProjectService } from '../../creative/CreativeProjectService'
import { createNativeCanvasNodes } from '../../creative/tools/NativeCanvasCreation'
import { resolveGenerationCatalogCapability } from '../../features/generation/GenerationCatalogCapabilityResolver'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { CanvasGenerationApplicationService } from '../../features/generation/canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../../features/generation/canvas/CanvasGenerationPreflightService'
import { ManagedImageInputStore } from '../../features/generation/image/ManagedImageInputStore'
import { generationStoragePaths } from '../../features/generation/sqlite/GenerationStoragePaths'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import type { ProviderConfigurationV5RuntimeCatalogPublicDto } from '../../media/mediaConfigurationV5Contracts'
import { builtInModelPresets } from '../../media/registry/builtInProviderPresets'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import { CanvasPlanService } from '../../workflows/CanvasPlanService'
import { capturePlans, planHistory, validatePlanHistory, withPlanHistory } from './ProjectPlanHistory'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0)) await close() })

// The D2 image fixture, but the native runtime and the archive read the same
// SQLite file. Reopen always gets a clean profile, never the source registry.
async function profile() {
  const f = await templateServiceTestFixture(path => new SqliteGenerationRepository(generationStoragePaths(dirname(path)).databasePath))
  cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data)
  const publicCatalog = { defaults: { image: 'model-1' }, models: [{ mediaKind: 'image', modelConfigId: 'model-1', readiness: 'ready', surfaces: { canvas: 'ready' },
    display: { modelLabel: 'Demo image' }, capabilities: { textToImage: true, referenceImage: true, supportedSizes: ['1024x1024'], defaultSize2k: '1024x1024',
      supportedQualities: ['auto'], supportedFormats: ['png'], maxOutputCount: 1 } }] } as unknown as ProviderRuntimeCatalogPublicDto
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
  const core = { getVideoToolDataDir: () => f.dataDirectory, getVideoToolDataStore: () => f.data, readVideoToolData: () => f.data.readStrict(),
    getGenerationStorageRuntime: () => ({ readModel: f.database }), getWorkbenchProjectRuntime: () => f.projects,
    getWorkbenchLibraryService: () => f.library, getVideoAnnotationService: () => ({}), getMediaConfigurationV5Service: () => ({
      listRendererGenerationRuntimeCatalog: async () => publicCatalog,
      resolveRuntimeBinding: async (modelConfigId: string) => ({ ...catalog.mediaModelConfigs[0], modelConfigId,
        credentialBindingId: 'private', endpointConfig: { baseUrl: 'https://isolated.invalid' } }),
    }) } as unknown as MainCoreRuntime
  const getWorkflow = (id: string) => f.repository.getWorkflow(id)
  const host = new GenerationRuntimeHost({ dataDirectory: f.dataDirectory, getWorkflow, getRuntimeCatalog: async () => catalog,
    delay: () => new Promise<void>(() => {}), store: new SqliteGenerationRepository(generationStoragePaths(f.dataDirectory).databasePath),
    resolveCanvasOwner: async (workflow, nodeId) => ({ kind: 'canvas', workspaceItemId: workflow.projectId, workflowId: workflow.id, nodeId }) })
  cleanup.unshift(() => host.dispose())
  const submit = vi.fn(async (_input: unknown, { run }: SubmitContext): Promise<SubmitResult> => {
    if (run.nodeId === 'failed') return { disposition: 'failed', error: { code: 'refused', message: 'private', retryable: false } }
    if (run.nodeId === 'timeout') return { disposition: 'submission_unknown', error: { code: 'timeout', message: 'private', retryable: false } }
    if (run.nodeId === 'queued') return { disposition: 'provider_accepted', provider: 'mock', accountScope: 'mock', providerTaskId: 'private-task' }
    const png = await sharp({ create: { width: 512, height: 512, channels: 3, background: run.nodeId === 'source' ? 'red' : 'blue' } }).png().toBuffer()
    const image = await new ManagedImageInputStore(f.dataDirectory).put(png)
    return { disposition: 'completed', artifacts: [{ id: `original-${run.id}`, runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId,
      mediaKind: 'image', role: 'image', outputIndex: 0, isPrimary: true, origin: 'provider_generation', availability: 'available',
      locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${image.contentHash}` },
      contentIdentity: `sha256:${image.contentHash}`, metadata: { ...image }, createdAt: run.acceptedAt }] }
  })
  const cancel = vi.fn<GenerationExecutor['cancel']>(async () => ({ disposition: 'cancelled' }))
  host.registerExecutor({ mediaKind: 'image', capabilities: { mediaKind: 'image', asynchronous: true, supportsCancellation: true,
    supportsReconciliation: true, supportsMultipleOutputs: false, supportsIdempotencyKey: false, maxOutputs: 1, acceptedInputMedia: ['image'] },
    prepare: async () => ({}), discardPrepared: async () => {}, submit, cancel, reconcile: f.notCalled, materialize: f.notCalled })
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as unknown as MainWorkflowRuntime
  const archive = new CreativeProjectArchive({ projects, core, workflows, animation: {} as never, chatText: {} as never, dialog: {} as never })
  const preflight = new CanvasGenerationPreflightService({ getWorkflow, bindings: new CanvasGenerationBindingResolver({ queries: host.queries }),
    resolveCatalogCapability: async node => resolveGenerationCatalogCapability(node, catalog) })
  const application = new CanvasGenerationApplicationService({ preflight, generationHost: host })
  const service = new CanvasPlanService({ projects, workflows, core, canvas: { application } })
  async function board(projectId: string, sessionId: string) {
    const { workspaceItemId: boardId } = await projects.createTask({ operationId: `board-${sessionId}`, projectId, sessionId, kind: 'canvas', title: 'Board' }) as { workspaceItemId: string }
    const nodes = createNativeCanvasNodes(publicCatalog, ['source', 'target', 'timeout', 'queued', 'draft', 'failed'].map((key, i) => ({
      key, kind: 'image', prompt: `Private prompt ${key}`, position: { x: 500 * i, y: 0 } })))
    const workflow = await f.repository.getPrimaryWorkflow(boardId, (owner, now) => ({ ...createCanvasPrimaryWorkflow(owner, now), nodes: [...nodes],
      edges: [{ id: 'reference', sourceNodeId: 'source', sourceHandle: 'image', targetNodeId: 'target', targetHandle: 'referenceImages', order: 0,
        binding: { mode: 'follow_active', sourceNodeId: 'source' } }] }))
    const scope = { type: 'canvasPlan' as const, projectId, sessionId, boardId, selectionRevision: 0 }
    const command = (key: string) => ({ ...scope, operationId: `${sessionId}-${key}` })
    const execute = async (input: Exclude<CanvasPlanRequest, { action: 'list' }>) => (await service.execute(input)).plans.find(p => p.operationId === input.operationId)!
    const prepare = (key: string) => execute({ ...command(key), action: 'prepare', expectedWorkflowRevision: workflow.revision, targetNodeIds: [key] })
    const confirm = async (key: string, resume = false) => {
      const draft = resume ? await execute({ ...command(key), action: 'resume' }) : await prepare(key)
      expect(draft.state, JSON.stringify(draft)).toBe('ready')
      const started = await execute({ ...command(key), action: 'confirm', fingerprint: draft.fingerprint! })
      for (const step of started.steps) if (step.runId && step.nodeId !== 'queued') await host.waitForRun(step.runId)
      return (await service.execute({ ...scope, action: 'list' })).plans.find(p => p.operationId === draft.operationId)!
    }
    return { workflow, scope, prepare, confirm, stop: (key: string) => execute({ ...command(key), action: 'cancel' }) }
  }
  const read = async (scope: CanvasPlanScope) => {
    const result = await service.execute({ ...scope, type: 'canvasPlan', action: 'list' })
    const docs = (await projects.list('document', scope.projectId)).filter(d => d.value.documentKind === planHistory)
    const projection = await f.database.readAtomicProjection(result.workflowId)
    return { result, docs, projection, plans: withPlanHistory(result, docs, projection).plans }
  }
  return { ...f, board, service, archive, projectsService: projects, read, submit, cancel, start: vi.spyOn(application, 'start'), host }
}

async function setup() {
  const f = await profile()
  const { projectId, sessionId } = await f.projectsService.createProject({ operationId: 'project', title: 'Studio', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
  const board = await f.board(projectId, sessionId)
  await f.projectsService.commit('cloud', {}, [{ kind: 'settings', id: `cloud-upload-${projectId}`, projectId, expectedRevision: 0, value: { enabled: true } }], null)
  return { ...f, projectId, sessionId, ...board }
}

it('round trips terminal and unknown attempts through a private file without execution', async () => {
  const f = await setup()
  expect((await f.confirm('target')).steps.map(s => s.state)).toEqual(['succeeded', 'blocked'])
  expect((await f.confirm('target', true)).state).toBe('succeeded')
  expect((await f.confirm('timeout')).state).toBe('unknown')
  expect((await f.confirm('failed')).state).toBe('failed')
  const accepted = await f.confirm('queued')
  await vi.waitFor(async () => expect((await f.host.queries.requireRun(accepted.steps[0]!.runId!)).status).toBe('queued'))
  expect((await f.stop('queued')).state).toBe('cancelled')
  expect((await f.prepare('draft')).state).toBe('ready')
  const destination = join(f.exportDirectory, 'saved.hoodcreative')
  const before = join(f.exportDirectory, 'before.hoodcreative')
  await f.archive.saveFile({ projectId: f.projectId, operationId: 'save', destination })
  await copyFile(destination, before)
  expect((await f.stop('draft')).state).toBe('cancelled')
  await f.archive.saveFile({ projectId: f.projectId, operationId: 'save-after', destination })
  for (const source of [before, destination]) {
    const g = await profile()
    await g.archive.openFile({ operationId: 'open', source })
    const { plans, docs, result, projection } = await g.read(f.scope)
    expect(result.plans).toEqual([])
    expect(plans).toHaveLength(5)
    const byTarget = (key: string) => plans.find(p => p.targetNodeIds[0] === key)!
    expect(byTarget('draft').state).toBe(source === before ? 'rejected' : 'cancelled')
    expect(byTarget('failed').state).toBe('failed')
    expect(byTarget('queued').state).toBe('cancelled')
    expect(byTarget('timeout')).toMatchObject({ state: 'unknown', steps: [{ state: 'unknown', outputRefs: [] }] })
    expect(byTarget('target').state).toBe('succeeded')
    expect(byTarget('target').steps.map(s => s.outputRefs.length)).toEqual([1, 1])
    expect(JSON.stringify(docs)).not.toMatch(/private-task|Private prompt|fingerprint|commandId|operationId|runId|artifactId|approval|providerBinding|inputSnapshot|credential/i)
    for (const plan of plans) {
      expect(plan).toMatchObject({ historical: true, canResume: false, budget: { maxCalls: 0, uploadNodeIds: [] } })
      expect(plan.fingerprint).toBeUndefined()
      expect(plan.canCancel).toBeUndefined()
      const base = { ...f.scope, operationId: plan.operationId }
      for (const action of ['resume', 'cancel'] as const) await expect(g.service.execute({ ...base, action })).rejects.toThrow()
      await expect(g.service.execute({ ...base, action: 'confirm', fingerprint: 'a'.repeat(64) })).rejects.toThrow()
    }
    expect((await g.read(f.scope)).plans).toEqual(plans)
    expect(await g.database.readAtomicProjection(f.workflow.id)).toEqual(projection)
    expect(g.start).not.toHaveBeenCalled()
    expect(g.submit).not.toHaveBeenCalled()
    expect(g.cancel).not.toHaveBeenCalled()
    expect(g.notCalled).not.toHaveBeenCalled()
    // A node ID and a submission sequence are only local to a board. Matching
    // those two alone is not proof of either success or original ownership.
    const step = byTarget('target').steps[0]!
    const run = projection.runs.find(r => r.id === step.runId)!
    const artifact = projection.artifacts.find(a => a.runId === run.id)!
    const check = (p: typeof projection) => {
      const plan = withPlanHistory(result, docs, p).plans.find(h => h.operationId === byTarget('target').operationId)!
      expect(plan.state).toBe('unknown')
      expect(plan.steps[0]!.state).toBe('unknown')
      expect(plan.steps[0]!.outputRefs).toEqual([])
      expect(plan.steps[0]!.runId).toBeUndefined()
      expect(plan.steps[1]).toEqual(byTarget('target').steps[1])
    }
    for (const patch of [{ status: 'failed' as const }, { workflowId: 'foreign' }, { purpose: 'generation' as const },
      { owner: { kind: 'canvas' as const, workspaceItemId: 'foreign', workflowId: f.workflow.id, nodeId: step.nodeId } },
      { artifactIds: [artifact.id, 'absent'] }, { artifactIds: ['foreign'] }, { submissionSequence: 100 }]) {
      check({ ...projection, runs: projection.runs.map(r => r === run ? { ...r, ...patch } : r) })
    }
    check({ ...projection, runs: [...projection.runs, { ...run, id: 'duplicate' }] })
    for (const patch of [{ workflowId: 'foreign' }, { mediaKind: 'video' as const }, { availability: 'missing' as const },
      { id: 'foreign' }, { origin: 'provider_generation' as const }]) {
      check({ ...projection, artifacts: projection.artifacts.map(a => a === artifact ? { ...a, ...patch } : a) })
    }
  }
  expect(f.submit).toHaveBeenCalledTimes(5)
  expect(f.cancel).toHaveBeenCalledOnce()
}, 90000)

it('keeps same-named legacy nodes and dependency edges local to each workflow through copy and re-save', async () => {
  const f = await setup()
  const { sessionId } = await f.projectsService.createSession({ projectId: f.projectId, operationId: 'second', title: 'Other' }) as { sessionId: string }
  const other = await f.board(f.projectId, sessionId)
  for (const b of [f, other]) {
    const first = await b.confirm('target')
    expect(first.steps.map(s => s.nodeId)).toEqual(['source', 'target'])
    expect(first.steps.map(s => s.state)).toEqual(['succeeded', 'blocked'])
  }
  await f.stop('target')
  const destination = join(f.exportDirectory, 'copy.hoodcreative')
  await f.archive.saveCopy({ projectId: f.projectId, operationId: 'copy', destination })
  const g = await profile()
  await g.archive.openFile({ operationId: 'open', source: destination })
  const tasks = await g.projectsService.list('task')
  expect(tasks).toHaveLength(2)
  const mapped = new Set<string>(), states: string[] = []
  for (const task of tasks) {
    const scope = { projectId: task.projectId!, sessionId: String(task.value.sessionId), boardId: String(task.value.workspaceItemId), selectionRevision: 0 }
    expect(scope.projectId).not.toBe(f.projectId)
    const { plans, projection, result } = await g.read(scope)
    const board = await g.repository.getWorkflow(result.workflowId)
    const edge = board.edges[0]!
    expect(plans).toHaveLength(1)
    const plan = plans[0]!
    expect(plan).toMatchObject({ historical: true, canResume: false, workflowId: board.id, targetNodeIds: [edge.targetNodeId],
      steps: [{ nodeId: edge.sourceNodeId, state: 'succeeded' }, { nodeId: edge.targetNodeId, dependsOn: [edge.sourceNodeId], sourceNodeIds: [edge.sourceNodeId] }] })
    states.push(plan.steps[1]!.state)
    for (const step of plan.steps) {
      expect(['target','source']).not.toContain(step.nodeId)
      mapped.add(step.nodeId)
    }
    expect(projection.runs.find(r => r.id === plan.steps[0]!.runId)).toMatchObject({ workflowId: board.id, nodeId: edge.sourceNodeId,
      purpose: 'result_transfer', owner: { kind: 'canvas', workspaceItemId: scope.boardId } })
  }
  expect(states.sort()).toEqual(['blocked','cancelled'])
  expect(mapped.size).toBe(4)
  await g.archive.saveFile({ projectId: tasks[0]!.projectId!, operationId: 'resave', destination })
  expect(g.start).not.toHaveBeenCalled()
  expect(g.submit).not.toHaveBeenCalled()
  expect(f.submit).toHaveBeenCalledTimes(2)
}, 90000)

it('does not turn missing originals, an unresolved claim or an unverified native success into a historical delivery', async () => {
  const f = await setup()
  const receipt = await f.confirm('source')
  const records = await f.projectsService.list('operation', f.projectId)
  const row = records.find(r => r.value.kind === 'canvas_plan')!
  const original = await f.database.readAtomicProjection(f.workflow.id)
  const capture = (projection: typeof original, record = row) => capturePlans([record], new Map([[f.workflow.id, projection]]))[0]!.value
  expect(capture(original)).toMatchObject({ steps: [{ state: 'succeeded' }] })
  expect(capture({ ...original, artifacts: [] })).toMatchObject({ steps: [{ state: 'unknown' }] })
  expect(capture({ ...original, runs: [] })).toMatchObject({ steps: [{ state: 'unknown' }] })
  const unknown = { ...receipt, steps: receipt.steps.map(s => ({ ...s, state: 'unknown', outputRefs: [] })) }
  expect(capture(original, { ...row, value: { ...row.value, receipt: unknown } })).toMatchObject({ steps: [{ state: 'unknown' }] })
  expect(() => capture({ ...original, runs: original.runs.map(r => ({ ...r, workflowId: 'another' })) })).toThrow()
  expect(() => capture({ ...original, runs: original.runs.concat(original.runs) })).toThrow()
  expect(f.submit).toHaveBeenCalledOnce()
}, 30000)

it('rejects forged approvals, disconnected targets, cross-workflow dependencies and false delivery claims at file validation', async () => {
  const f = await setup()
  await f.confirm('target')
  const { payload, boards } = await f.archive.collect(f.projectId, 'inspect', true)
  const bundles = new Map([...boards].map(([id, board]) => [id, board.bundle]))
  const doc = payload.documents.find(d => d.value.documentKind === planHistory)!
  const [source, target] = doc.value.steps as [Record<string, unknown>, Record<string, unknown>]
  const validate = (patch: Record<string, unknown>) => validatePlanHistory({ ...doc, value: { ...doc.value, ...patch } }, payload, bundles)
  validate({})
  for (const patch of [{ replayable: true }, { fingerprint: 'forged' }, { sessionId: 'absent' }, { targetNodeIds: ['source'] },
    { targetNodeIds: ['target', 'target'] }, { steps: [source, { ...target, dependsOn: [] }] },
    { steps: [source, { ...target, workflowId: 'foreign' }] }, { steps: [source, { ...target, sourceNodeIds: [] }] },
    { steps: [source, { ...target, state: 'ready' }] }, { steps: [source, { ...target, commandId: 'forged' }] },
    { steps: [{ ...source, submissionSequence: -1 }, target] }, { steps: [{ ...source, submissionSequence: 9999 }, target] },
    { steps: [source, { ...target, state: 'succeeded', attempt: 1, submissionSequence: source.submissionSequence }] },
    { steps: [{ ...source, state: 'cancelled' }, target] }]) expect(() => validate(patch)).toThrow()
  const bundle = bundles.get(f.scope.boardId)!
  expect(() => validatePlanHistory(doc, payload, new Map([[f.scope.boardId, { ...bundle, results: [] }]]))).toThrow()
  expect(f.submit).toHaveBeenCalledOnce()
}, 30000)
