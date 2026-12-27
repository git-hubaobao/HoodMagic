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
import { createAcceptedGenerationRun, type GenerationArtifact, type GenerationRun, type StartGenerationCommand } from '@hoodmagic/generation-core'
import { createCanvasPrimaryWorkflow } from '@hoodmagic/video-core'
import { afterEach, expect, it, vi } from 'vitest'
import { CreativeProjectService } from '../creative/CreativeProjectService'
import { CanvasGenerationApplicationService } from '../features/generation/canvas/CanvasGenerationApplicationService'
import { CanvasGenerationBindingResolver } from '../features/generation/canvas/CanvasGenerationBindingResolver'
import { CanvasGenerationPreflightService } from '../features/generation/canvas/CanvasGenerationPreflightService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import type { CanvasIntentRequest } from '../../shared/creative/canvasIntent'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { CanvasIntentService } from './CanvasIntentService'
import { resolveCanvasIntentScope } from './CanvasIntentScope'
import { WorkflowRepository } from './workflowRepository'

const cleanup: (() => Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0)) await close() })

// Only the admission sink and model catalog are synthetic. No Electron, page,
// provider, keys or real user data. Workspace, SQLite and workflow files are real.
async function fixture() {
  const f = await templateServiceTestFixture()
  cleanup.push(f.close)
  const projects = new CreativeProjectService(f.store, f.data)
  const create = async (name: string) => {
    const { projectId, sessionId } = await projects.createProject({ operationId: `project-${name}`, title: 'Studio', creationMode: 'canvas' }) as { projectId: string; sessionId: string }
    const { workspaceItemId: boardId } = await projects.createTask({ operationId: `board-${name}`, projectId, sessionId, kind: 'canvas', title: 'Board' }) as { workspaceItemId: string }
    const workflow = await f.repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(boardId), createCanvasPrimaryWorkflow)
    return { scope: { projectId, sessionId, boardId }, workflow }
  }
  const a = await create('a'), b = await create('b')
  const runs = new Map<string, GenerationRun>()
  const artifacts: GenerationArtifact[] = []
  const queries = {
    getCommandRun: vi.fn(async (_workflowId: string, commandId: string) => runs.get(commandId)),
    getRun: vi.fn(async (id: string) => [...runs.values()].find(run => run.id === id)),
    getArtifacts: vi.fn(async (runId: string) => artifacts.filter(a => a.runId === runId)), getSelection: vi.fn(),
  }
  const startCanvas = vi.fn(async (command: StartGenerationCommand) => {
    const run = createAcceptedGenerationRun(command, 1, { ids: { nextId: () => `run-${runs.size}` }, clock: { now: () => new Date().toISOString() } })
    runs.set(run.commandId, run)
    return run
  })
  const preflight = new CanvasGenerationPreflightService({
    getWorkflow: id => f.repository.getWorkflow(id),
    bindings: new CanvasGenerationBindingResolver({ queries }),
    resolveCatalogCapability: async node => node.type === 'video_generation' ? {
      providerId: 'test-video', modelId: 'doubao-seedance-2-5-260628', modelConfigId: 'video-model', outputMediaKind: 'video',
      acceptedInputMediaKinds: ['image', 'video', 'audio'], annotationEditing: true, videoOperations: { reference: 'ready', edit: 'ready', text_only: 'ready' },
    } : ({
      providerId: 'provider-1', modelId: 'model-1', modelConfigId: 'model-1', outputMediaKind: 'image', acceptedInputMediaKinds: [],
      imageSizing: { supportedSizes: ['1024x1024'], defaultSize2k: '1024x1024' },
      executionConfiguration: { providerProfileId: 'provider-1', modelConfigId: 'model-1', capabilities: { text_to_image: true, image_to_image: false, edit: false, variation: false } },
    }),
  })
  const application = new CanvasGenerationApplicationService({ preflight, generationHost: { startCanvas } })
  const catalog = { defaults: { image: 'model-1', video: 'video-model' }, models: [{ mediaKind: 'video', modelConfigId: 'video-model', readiness: 'ready', surfaces: { canvas: 'ready' },
    display: { modelLabel: 'Demo video' }, capabilities: { supportedResolutions: ['720p'], supportedRatios: ['adaptive'], durationMin: 4, durationMax: 10,
      supportsAudio: true, supportsWebSearch: false, inputRules: { editDurationFollowsSource: true } } }, { mediaKind: 'image', modelConfigId: 'model-1', readiness: 'ready', surfaces: { canvas: 'ready' },
    display: { modelLabel: 'Demo image' }, capabilities: { textToImage: true, referenceImage: true, supportedSizes: ['1024x1024'], defaultSize2k: '1024x1024',
      supportedQualities: ['auto'], supportedFormats: ['png'], maxOutputCount: 1 } }] }
  const binding = { providerDefinitionId: 'volcengine', adapterId: 'volcengine.seedance', contractVersion: 1, upstreamModel: 'doubao-seedance-2-5-260628',
    endpointConfig: { baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' }, endpointSchemaId: 'endpoint.volcengine-ark.v1' }
  const core = { getVideoToolDataDir: () => f.dataDirectory, getMediaConfigurationV5Service: () => ({ listRendererGenerationRuntimeCatalog: async () => catalog, resolveRuntimeBinding: async () => binding }) } as unknown as MainCoreRuntime
  const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => ({ queries }) } as unknown as MainWorkflowRuntime
  const reopen = () => new CanvasIntentService({ core, workflows, projects, canvas: { application } })
  const prepare = { type: 'canvasIntent', ...a.scope, action: 'prepare', kind: 'image', prompt: 'A lighthouse', sourceNodeIds: [],
    expectedWorkflowRevision: a.workflow.revision, operationId: 'assistant-image' } as const
  const confirm = (fingerprint: string): Extract<CanvasIntentRequest, { action: 'confirm' }> => ({ type: 'canvasIntent', action: 'confirm', ...a.scope, operationId: prepare.operationId, fingerprint })
  return { f, projects, core, a, b, application, startCanvas, queries, runs, catalog, artifacts, binding, intents: reopen(), reopen, prepare, confirm }
}

it('A0: compiles a saved native node headlessly and admits its exact command once, without creating Chat', async () => {
  const { f, projects, a, b, application, startCanvas } = await fixture()
  const workflowId = a.workflow.id
  const saved = await f.repository.applyCanvasCommand({ workflowId, commandId: 'create-image', expectedGraphRevision: a.workflow.revision,
    operations: [{ type: 'add_nodes', nodes: [{ id: 'image', type: 'image_generation', position: { x: 0, y: 0 }, data: {
      label: 'Image', prompt: 'A lighthouse', providerProfileId: '', modelConfigId: 'model-1', size: '1024x1024', quality: 'auto', outputFormat: 'png', count: 1,
    } }] }] })
  const nodeId = saved.nodeIdentityAssignments[0]!.permanentNodeId
  const identity = { workflowId, nodeId, expectedWorkflowRevision: saved.graphRevision }
  expect(await application.preflight(identity)).toMatchObject({ ok: true, fingerprint: expect.any(String) })
  const command = { ...identity, commandId: 'native-image' }
  const [run, replay] = await Promise.all([application.start(command), application.start(command)])
  expect(run).toMatchObject({ nodeId, workflowId, status: 'accepted', mediaKind: 'image' })
  expect(replay.id).toBe(run.id)
  expect(startCanvas).toHaveBeenCalledOnce()
  const cold = new WorkflowRepository({ dataDirectory: f.dataDirectory })
  expect((await cold.getWorkflow(workflowId)).nodes.map(n => n.id)).toContain(run.nodeId)
  expect((await cold.getWorkflow(b.workflow.id)).revision).toBe(b.workflow.revision)
  expect((await projects.list('task')).every(t => t.value.taskKind === 'canvas')).toBe(true)
})


it('A1: proves project, active primary conversation, committed task and both directions of native ownership before use', async () => {
  const { f, projects, a, b } = await fixture()
  const other = await projects.createSession({ projectId: a.scope.projectId, operationId: 'another', title: 'Studio' }) as { sessionId: string }
  const read = vi.spyOn(f.repository, 'getWorkflow')
  for (const input of [{ ...a.scope, sessionId: b.scope.sessionId }, { ...a.scope, boardId: b.scope.boardId },
    { ...a.scope, projectId: b.scope.projectId }, { ...a.scope, sessionId: other.sessionId }, { ...a.scope, boardId: '../board' }]) {
    await expect(resolveCanvasIntentScope(projects, f.repository, input)).rejects.toThrow()
  }
  expect(read).not.toHaveBeenCalled()
  expect((await resolveCanvasIntentScope(projects, f.repository, a.scope)).id).toBe(a.workflow.id)
  read.mockResolvedValueOnce({ ...a.workflow, projectId: b.workflow.projectId })
  await expect(resolveCanvasIntentScope(projects, f.repository, a.scope)).rejects.toThrow()
  const session = await projects.get('session', a.scope.sessionId)
  await projects.commit('archive', {}, [{ kind: 'session', id: session!.id, expectedRevision: session!.revision,
    projectId: a.scope.projectId, value: { ...session!.value, lifecycle: 'archived' } }], {})
  await expect(resolveCanvasIntentScope(projects, f.repository, a.scope)).rejects.toThrow()
})
it('A1/B2: a second conversation must explicitly select a current same-project board; switching invalidates old grants and confirmations', async () => {
  const { f, projects, a, b, intents, reopen, prepare, startCanvas } = await fixture()
  const { projectId } = a.scope
  const { sessionId } = await projects.createSession({ projectId, operationId: 'second-session', title: 'Studio' }) as { sessionId: string }
  const { workspaceItemId: boardId } = await projects.createTask({ projectId, sessionId: a.scope.sessionId, operationId: 'second-board',
    kind: 'canvas', title: 'Board' }) as { workspaceItemId: string }
  const second = await f.repository.getPrimaryWorkflow(await projects.canvasWorkflowOwnerId(boardId), createCanvasPrimaryWorkflow)
  const tasks = await projects.list('task')
  const session = { type: 'canvasIntent', projectId, sessionId } as const
  const select = (id: string, selectionRevision: number) => {
    const task = tasks.find(t => t.value.workspaceItemId === id)!
    return { ...session, action: 'select', boardId: id, taskId: task.id, taskRevision: task.revision, selectionRevision } as const
  }
  const target = { ...session, boardId, selectionRevision: 1 }
  const draft = { ...prepare, ...target, expectedWorkflowRevision: second.revision }
  const list = { ...target, action: 'list' } as const
  const selection = { ...session, action: 'selection' } as const
  expect(await intents.execute(selection)).toEqual({ projectId, sessionId, selectionRevision: 0 })
  await expect(intents.execute({ ...draft, selectionRevision: 0 })).rejects.toThrow()
  await expect(intents.execute(select(b.scope.boardId, 0))).rejects.toThrow()
  await expect(intents.execute({ ...select(boardId, 0), taskRevision: 1 })).rejects.toThrow()
  await expect(intents.execute({ ...select(boardId, 0), sessionId: b.scope.sessionId })).rejects.toThrow()
  expect((await f.repository.getWorkflow(second.id)).nodes).toHaveLength(0)
  const selected = await intents.execute(select(boardId, 0))
  expect(selected).toMatchObject({ selectionRevision: 1, target: { boardId } })
  expect(await reopen().execute(selection)).toEqual(selected)
  await expect(intents.execute(select(a.scope.boardId, 0))).rejects.toThrow()
  await expect(intents.execute({ ...list, boardId: a.scope.boardId })).rejects.toThrow()
  const ready = (await intents.execute(draft)).receipts[0]!
  expect(ready).toMatchObject({ projectId, sessionId, boardId, workflowId: second.id, state: 'ready' })
  expect((await f.repository.getWorkflow(second.id)).nodes[0]?.id).toBe(ready.nodeId)
  const confirm = { ...target, action: 'confirm', operationId: ready.operationId, fingerprint: ready.fingerprint! } as const
  await intents.execute(select(a.scope.boardId, 1))
  for (const stale of [list, draft, confirm]) await expect(intents.execute(stale)).rejects.toThrow()
  await intents.execute(select(boardId, 2))
  await expect(intents.execute(confirm)).rejects.toThrow()
  await expect(intents.execute({ ...confirm, selectionRevision: 3 })).rejects.toThrow()
  const expired = (await intents.execute({ ...list, selectionRevision: 3 })).receipts[0]!
  expect(expired.state).toBe('rejected')
  expect(expired.fingerprint).toBeUndefined()
  expect(startCanvas).not.toHaveBeenCalled()
  const next = (await intents.execute({ ...draft, operationId: 'second-intent', selectionRevision: 3,
    expectedWorkflowRevision: ready.workflowRevision })).receipts.at(-1)!
  await intents.execute({ ...confirm, selectionRevision: 3, operationId: next.operationId, fingerprint: next.fingerprint! })
  expect(startCanvas).toHaveBeenCalledOnce()
  expect(startCanvas.mock.calls[0]![0]).toMatchObject({ workflowId: second.id, nodeId: next.nodeId })
  await intents.execute({ ...select(boardId, 0), sessionId: a.scope.sessionId })
  expect((await intents.execute({ ...list, sessionId: a.scope.sessionId })).receipts).toEqual([])
  expect((await f.repository.getWorkflow(a.workflow.id)).nodes).toHaveLength(0)
  const task = tasks.find(t => t.value.workspaceItemId === boardId)!
  await projects.commit('changed-board', {}, [{ kind: 'task', id: task.id, projectId, expectedRevision: task.revision,
    value: { ...task.value, title: 'Changed' } }], null)
  expect(await intents.execute(selection)).toEqual({ projectId, sessionId, selectionRevision: 3 })
  await expect(intents.execute({ ...list, selectionRevision: 3 })).rejects.toThrow()
  await expect(intents.execute(select(boardId, 3))).rejects.toThrow()
})

it('A1: concurrent target changes use durable CAS and invalidate delayed results, even across service instances', async () => {
  const { a, intents, projects, queries, reopen, prepare, confirm, startCanvas } = await fixture()
  const draft = (await intents.execute(prepare)).receipts[0]!
  await intents.execute(confirm(draft.fingerprint!))
  const task = (await projects.list('task', a.scope.projectId))[0]!
  const select = { type: 'canvasIntent', action: 'select', ...a.scope, taskId: task.id, taskRevision: task.revision, selectionRevision: 0 } as const
  let resume!: () => void
  const gate = new Promise<void>(resolve => { resume = resolve })
  let reading!: () => void
  const entered = new Promise<void>(resolve => { reading = resolve })
  queries.getCommandRun.mockImplementationOnce(async () => { reading(); await gate; return undefined })
  const delayed = intents.execute({ type: 'canvasIntent', action: 'list', ...a.scope })
  await entered
  const race = await Promise.allSettled([intents.execute(select), reopen().execute(select)])
  resume()
  await expect(delayed).rejects.toThrow()
  expect(race.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  const current = await intents.execute({ type: 'canvasIntent', action: 'list', ...a.scope, selectionRevision: 1 })
  expect(current.receipts[0]).toMatchObject({ state: 'accepted', runId: 'run-0' })
  expect(startCanvas).toHaveBeenCalledOnce()
})

it('A1: rechecks the selection after asynchronous preflight and before native admission', async () => {
  const { a, intents, projects, reopen, application, prepare, confirm, startCanvas } = await fixture()
  const draft = (await intents.execute(prepare)).receipts[0]!
  const task = (await projects.list('task', a.scope.projectId))[0]!
  const select = { type: 'canvasIntent', action: 'select', ...a.scope, taskId: task.id, taskRevision: task.revision, selectionRevision: 0 } as const
  const preflight = application.preflight.bind(application)
  const spy = vi.spyOn(application, 'preflight').mockImplementationOnce(preflight).mockImplementationOnce(async input => {
    await expect(intents.execute(select)).rejects.toThrow()
    await reopen().execute(select)
    return preflight(input)
  })
  await expect(intents.execute(confirm(draft.fingerprint!))).rejects.toThrow()
  expect(spy).toHaveBeenCalledTimes(2)
  expect(startCanvas).not.toHaveBeenCalled()
  expect((await intents.execute({ type: 'canvasIntent', action: 'list', ...a.scope, selectionRevision: 1 })).receipts[0]?.state).toBe('rejected')
})

it('B2: preview is free, confirmation is scoped and double-click + cold replay return one native run', async () => {
  const { f, intents, reopen, prepare, confirm, b, startCanvas } = await fixture()
  const draft = (await intents.execute(prepare)).receipts[0]!
  expect(draft).toMatchObject({ state: 'ready', modelLabel: 'Demo image', fingerprint: expect.any(String) })
  expect(startCanvas).not.toHaveBeenCalled()
  await expect(intents.execute({ ...prepare, prompt: 'different' })).rejects.toThrow()
  await expect(intents.execute({ ...confirm(draft.fingerprint!), ...b.scope })).rejects.toThrow()
  await expect(intents.execute(confirm('a'.repeat(64)))).rejects.toThrow()
  expect(startCanvas).not.toHaveBeenCalled()
  const request = confirm(draft.fingerprint!)
  const [result, replay] = await Promise.all([intents.execute(request), intents.execute(request)])
  expect(result).toEqual(replay)
  expect(result.receipts[0]).toMatchObject({ state: 'accepted', runId: 'run-0', nodeId: draft.nodeId })
  expect(startCanvas).toHaveBeenCalledOnce()
  expect(startCanvas.mock.calls[0]![0]).toMatchObject({ nodeId: draft.nodeId, workflowId: draft.workflowId })
  expect(await reopen().execute(request)).toEqual(result)
  expect(await reopen().execute(prepare)).toEqual(result)
  expect(startCanvas).toHaveBeenCalledOnce()
  expect((await f.repository.getWorkflow(result.workflowId)).nodes).toHaveLength(1)
  expect((await intents.execute({ type: 'canvasIntent', action: 'list', ...b.scope })).receipts).toEqual([])
})

it('never dispatches a forged payload, stale revision, unowned source or rejected preflight; keeps an editable draft', async () => {
  const { intents, prepare, confirm, f, startCanvas, application } = await fixture()
  await expect(intents.execute({ ...prepare, filePath: 'private.png' } as CanvasIntentRequest)).rejects.toThrow()
  await expect(intents.execute({ ...prepare, expectedWorkflowRevision: 100 })).rejects.toThrow()
  await expect(intents.execute({ ...prepare, sourceNodeIds: ['foreign-id'] })).rejects.toThrow()
  vi.spyOn(application, 'preflight').mockImplementationOnce(async () => ({ ok: false, workflowId: '', workflowRevision: 0, nodeId: '', diagnostics: [] }))
  const result = await intents.execute(prepare)
  expect(result.receipts[0]).toMatchObject({ state: 'rejected' })
  expect(result.receipts[0]?.fingerprint).toBeUndefined()
  expect((await f.repository.getWorkflow(result.workflowId)).nodes).toHaveLength(1)
  await intents.execute(confirm('b'.repeat(64)))
  expect(startCanvas).not.toHaveBeenCalled()
})

it('rejects a changed native graph at confirmation and never overwrites the human edit', async () => {
  const { intents, prepare, confirm, f, startCanvas } = await fixture()
  const result = await intents.execute(prepare)
  const graph = await f.repository.getWorkflow(result.workflowId)
  await f.repository.saveWorkflow({ expectedRevision: graph.revision, workflow: { ...graph, name: 'Human edit' } })
  expect((await intents.execute(confirm(result.receipts[0]!.fingerprint!))).receipts[0]?.state).toBe('rejected')
  expect((await f.repository.getWorkflow(result.workflowId)).name).toBe('Human edit')
  expect(startCanvas).not.toHaveBeenCalled()
})

it('leaves a missing acknowledgment unknown across a restart and only reads the original admission', async () => {
  const { intents, prepare, confirm, startCanvas, queries, reopen } = await fixture()
  const draft = (await intents.execute(prepare)).receipts[0]!
  startCanvas.mockRejectedValueOnce(new Error('acknowledgment lost'))
  const request = confirm(draft.fingerprint!)
  expect((await intents.execute(request)).receipts[0]?.state).toBe('unknown')
  expect((await reopen().execute(request)).receipts[0]?.state).toBe('unknown')
  expect(queries.getCommandRun).toHaveBeenCalledTimes(2)
  expect(startCanvas).toHaveBeenCalledOnce()
})
async function imageResult() {
  const ctx = await fixture()
  const { intents, prepare, confirm, runs, artifacts, f } = ctx
  const image = (await intents.execute(prepare)).receipts[0]!
  await intents.execute(confirm(image.fingerprint!))
  const run = [...runs.values()][0]!
  const png = await sharp({ create: { width: 512, height: 512, channels: 3, background: 'white' } }).png().toBuffer()
  const descriptor = await new ManagedImageInputStore(f.dataDirectory).put(png)
  const artifact: GenerationArtifact = { id: 'image-original', workflowId: run.workflowId, nodeId: run.nodeId, runId: run.id, mediaKind: 'image',
    role: 'image', outputIndex: 0, isPrimary: true, availability: 'available', contentIdentity: `sha256:${descriptor.contentHash}`,
    locator: { kind: 'controlled_local', url: `hoodmagic-image://generation-content/${descriptor.contentHash}` }, metadata: { ...descriptor }, createdAt: run.acceptedAt }
  artifacts.push(artifact)
  runs.set(run.commandId, { ...run, status: 'succeeded', artifactIds: [artifact.id] })
  const video = { ...prepare, kind: 'video', videoMode: 'reference', expectedWorkflowRevision: image.workflowRevision,
    operationId: 'assistant-video', prompt: 'Move the camera slowly.', sourceNodeIds: [image.nodeId] } as const
  const grant = async (enabled: boolean, expectedRevision: number) => projectsGrant(ctx.projects, prepare.projectId, enabled, expectedRevision)
  return { ...ctx, image, video, grant, artifact, run }
}

async function projectsGrant(projects: CreativeProjectService, projectId: string, enabled: boolean, expectedRevision: number) {
  await projects.commit(`grant-${expectedRevision}`, {}, [{ kind: 'settings', id: `cloud-upload-${projectId}`, projectId,
    expectedRevision, value: { enabled } }], {})
}

it('pins the exact controlled image in the video graph, then submits once through native preflight and command compilation', async () => {
  const { intents, video, grant, startCanvas, f, confirm, artifact, run } = await imageResult()
  await grant(true, 0)
  const result = await intents.execute(video)
  const [image, draft] = result.receipts
  expect(image).toMatchObject({ state: 'succeeded', runId: run.id, outputRefs: [{ artifactId: artifact.id }] })
  expect(draft, JSON.stringify(draft)).toMatchObject({ state: 'ready', kind: 'video' })
  expect((await f.repository.getWorkflow(result.workflowId)).edges).toMatchObject([{ sourceNodeId: image!.nodeId, targetNodeId: draft!.nodeId,
    binding: { mode: 'pinned', artifactId: artifact.id, runId: run.id } }])
  expect(startCanvas).toHaveBeenCalledOnce()
  const submitted = await intents.execute({ ...confirm(draft!.fingerprint!), action: 'confirm', operationId: video.operationId, fingerprint: draft!.fingerprint! })
  expect(submitted.receipts[1]).toMatchObject({ state: 'accepted', runId: 'run-1' })
  expect(startCanvas).toHaveBeenCalledTimes(2)
  expect(startCanvas.mock.calls[1]![0]).toMatchObject({ nodeId: draft!.nodeId, workflowId: result.workflowId, mediaKind: 'video' })
})

it('fails closed after the cloud grant is withdrawn between preview and confirmation', async () => {
  const { intents, video, grant, startCanvas } = await imageResult()
  await grant(true, 0)
  const draft = (await intents.execute(video)).receipts[1]!
  expect(draft.state).toBe('ready')
  await grant(false, 1)
  const result = await intents.execute({ type: 'canvasIntent', action: 'confirm', projectId: video.projectId, sessionId: video.sessionId,
    boardId: video.boardId, operationId: video.operationId, fingerprint: draft.fingerprint! })
  expect(result.receipts[1]?.state).toBe('rejected')
  expect(startCanvas).toHaveBeenCalledOnce()
})

async function nativeFixture() {
  const { f, projects, core, a, b, prepare, confirm } = await fixture()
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
  const video = f.original.originals.find(o => o.content.contentKind === 'video')!
  const videoDirectory = join(f.dataDirectory, 'generated-results', 'videos')
  await mkdir(videoDirectory, { recursive: true })
  const submitVideo = vi.fn(async (_input: unknown, { run }: SubmitContext): Promise<SubmitResult> => {
    const id = `video-${run.nodeId}`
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
    // Hold background polling while testing user cancellation. Disposal releases the scheduler wait.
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
    return { host, start: vi.spyOn(application, 'start'), intents: new CanvasIntentService({ core, workflows,
      projects: new CreativeProjectService(f.store, f.data), canvas: { application } }) }
  }
  return { open, a, b, projects, prepare, confirm, submit, submitVideo, cancel, image }
}

it('runs the production scheduler and SQLite command claim headlessly, pins PNG → H.264 → video edit and cold-reads the same owners', async () => {
  const { open, projects, a, prepare, confirm, submit, submitVideo, image } = await nativeFixture()
  const { host, intents } = open()
  let request: CanvasIntentRequest
  try {
    const draft = (await intents.execute(prepare)).receipts[0]!
    expect(draft, JSON.stringify(draft)).toMatchObject({ state: 'ready' })
    request = confirm(draft.fingerprint!)
    const admitted = (await intents.execute(request)).receipts[0]!
    expect(admitted.runId, JSON.stringify(admitted)).toBeTruthy()
    await host.waitForRun(admitted.runId!)
    const run = await host.queries.requireRun(admitted.runId!)
    expect(run, JSON.stringify(run.error)).toMatchObject({ status: 'succeeded', owner: { kind: 'canvas', workspaceItemId: a.scope.boardId, nodeId: draft.nodeId } })
    expect((await host.queries.getSelection(a.workflow.id, draft.nodeId))?.runId).toBe(admitted.runId)
    await projectsGrant(projects, a.scope.projectId, true, 0)
    let source = draft
    for (const mode of ['reference', 'edit'] as const) {
      const operationId = `do-${mode}`
      const next = (await intents.execute({ ...prepare, operationId, kind: 'video', videoMode: mode, sourceNodeIds: [source.nodeId],
        expectedWorkflowRevision: source.workflowRevision, prompt: 'A sunset' })).receipts.at(-1)!
      expect(next, JSON.stringify(next)).toMatchObject({ state: 'ready' })
      request = { type: 'canvasIntent', action: 'confirm', ...a.scope, operationId, fingerprint: next.fingerprint! }
      const videoRun = (await intents.execute(request)).receipts.at(-1)!
      expect(videoRun.runId, JSON.stringify(videoRun)).toBeTruthy()
      await host.waitForRun(videoRun.runId!)
      const persisted = await host.queries.requireRun(videoRun.runId!)
      expect(persisted, JSON.stringify(persisted.error)).toMatchObject({ status: 'succeeded', nodeId: next.nodeId, owner: { kind: 'canvas', workspaceItemId: a.scope.boardId } })
      source = next
    }
  } finally { await host.dispose() }
  const cold = open()
  try {
    const result = await cold.intents.execute(request)
    expect(result.receipts[0]).toMatchObject({ state: 'succeeded', outputRefs: [{ artifactId: 'original', previewUrl: expect.stringContaining(image.contentHash) }] })
    expect(result.receipts.map(r => r.state)).toEqual(['succeeded', 'succeeded', 'succeeded'])
    expect(cold.start).not.toHaveBeenCalled()
    expect(submitVideo).toHaveBeenCalledTimes(2)
    expect(submit).toHaveBeenCalledOnce()
  } finally { await cold.host.dispose() }
})

it('B2: withdrawing a preview consumes the confirmation without submitting or deleting the editable node', async () => {
  const { a, f, intents, prepare, confirm, reopen, startCanvas } = await fixture()
  const [first, again] = await Promise.all([intents.execute(prepare), intents.execute(prepare)])
  expect(again).toEqual(first)
  const draft = first.receipts[0]!
  const withdraw = { type: 'canvasIntent', ...a.scope, action: 'cancel', operationId: draft.operationId } as const
  await expect(intents.execute({ ...withdraw, runId: 'forged' })).rejects.toThrow()
  const [result, replay] = await Promise.all([intents.execute(withdraw), intents.execute(withdraw)])
  expect(replay).toEqual(result)
  expect(result.receipts[0]).toMatchObject({ state: 'cancelled', nodeId: draft.nodeId })
  expect(result.receipts[0]?.fingerprint).toBeUndefined()
  expect(await reopen().execute(confirm(draft.fingerprint!))).toEqual(result)
  expect(await reopen().execute(prepare)).toEqual(result)
  expect((await f.repository.getWorkflow(draft.workflowId)).nodes.map(n => n.id)).toEqual([draft.nodeId])
  expect(startCanvas).not.toHaveBeenCalled()
})

it.each([['image', 'cancelled'], ['video', 'cancelled'], ['video', 'unknown']] as const)(
  'B2: double cancel reaches only the original %s run once (%s), including cold replay', async (kind, disposition) => {
  const { open, prepare, confirm, submit: submitImage, submitVideo, cancel, a, b } = await nativeFixture()
  const submit = kind === 'image' ? submitImage : submitVideo
  submit.mockResolvedValueOnce({ disposition: 'provider_accepted', provider: 'mock', accountScope: 'mock', providerTaskId: 'private-task' })
  cancel.mockResolvedValueOnce({ disposition })
  const { host, intents } = open()
  const list = { type: 'canvasIntent', ...a.scope, action: 'list' } as const
  const withdraw = { type: 'canvasIntent', ...a.scope, action: 'cancel', operationId: prepare.operationId } as const
  let request: ReturnType<typeof confirm>, runId: string
  try {
    const draft = (await intents.execute({ ...prepare, kind })).receipts[0]!
    expect(draft).toMatchObject({ state: 'ready', kind })
    request = confirm(draft.fingerprint!)
    const [first, replay] = await Promise.all([intents.execute(request), intents.execute(request)])
    expect(first).toEqual(replay)
    runId = first.receipts[0]!.runId!
    await vi.waitFor(async () => expect((await host.queries.requireRun(runId)).status).toBe('queued'))
    const stop = { ...withdraw, runId }
    const active = (await intents.execute(withdraw)).receipts[0]!
    expect(active).toMatchObject({ runId, state: 'running', canCancel: true })
    expect(JSON.stringify(active)).not.toContain('private-task')
    await expect(intents.execute({ ...stop, ...b.scope })).rejects.toThrow()
    await expect(intents.execute({ ...stop, selectionRevision: 2 })).rejects.toThrow()
    await expect(intents.execute({ ...stop, runId: 'another-run' })).rejects.toThrow()
    await expect(intents.execute({ ...stop, commandId: 'forged' } as CanvasIntentRequest)).rejects.toThrow()
    expect(cancel).not.toHaveBeenCalled()
    if (kind === 'video' && disposition === 'cancelled') {
      const nativeCancel = host.cancel.bind(host)
      vi.spyOn(host, 'cancel').mockImplementationOnce(async command => {
        await nativeCancel(command)
        throw new Error('Lost reply after native cancellation')
      })
    }
    const [result, twice] = await Promise.all([intents.execute(stop), intents.execute(stop)])
    expect(result).toEqual(twice)
    expect(result.receipts[0]).toMatchObject({ runId, state: disposition, nodeId: draft.nodeId })
    expect(result.receipts[0]?.canCancel).toBeUndefined()
    if (disposition === 'unknown') expect(result.receipts[0]?.diagnostics.join()).toContain('取消结果待核对')
    else expect((await host.queries.requireRun(runId)).cancellationReason).toBe('user')
    expect(await intents.execute(stop)).toEqual(result)
    expect(cancel.mock.calls[0]?.[0]).toMatchObject({ id: runId, owner: { kind: 'canvas', workspaceItemId: a.scope.boardId } })
  } finally { await host.dispose() }
  const cold = open()
  try {
    const original = await cold.intents.execute(list)
    expect(original.receipts[0]).toMatchObject({ runId, state: disposition })
    expect(await cold.intents.execute(request)).toEqual(original)
    expect(await cold.intents.execute({ ...withdraw, runId })).toEqual(original)
    expect(cold.start).not.toHaveBeenCalled()
    expect(cancel).toHaveBeenCalledOnce()
    expect(submit).toHaveBeenCalledOnce()
  } finally { await cold.host.dispose() }
})

it.each(['failed', 'submission_unknown'] as const)('B2: %s is read by original command after SQLite reopen without retry or raw provider details', async disposition => {
  const { open, prepare, confirm, submit, cancel, a } = await nativeFixture()
  submit.mockResolvedValueOnce({ disposition, error: { code: 'provider_failure', message: 'private provider response', retryable: true, providerFailureCategory: 'quota' } })
  const { host, intents } = open()
  let request: ReturnType<typeof confirm>, runId: string
  try {
    request = confirm((await intents.execute(prepare)).receipts[0]!.fingerprint!)
    runId = (await intents.execute(request)).receipts[0]!.runId!
    await host.waitForRun(runId)
    expect((await host.queries.requireRun(runId)).status).toBe(disposition)
  } finally { await host.dispose() }
  const cold = open()
  try {
    const result = await cold.intents.execute({ type: 'canvasIntent', ...a.scope, action: 'list' })
    const receipt = result.receipts[0]!
    expect(receipt).toMatchObject({ runId, state: disposition === 'failed' ? 'failed' : 'unknown', outputRefs: [] })
    expect(receipt.fingerprint).toBeUndefined()
    expect(receipt.progress).toBeUndefined()
    expect(receipt.canCancel).toBeUndefined()
    expect(JSON.stringify(receipt)).not.toContain('private provider response')
    if (disposition === 'failed') expect(receipt.diagnostics.join()).toContain('额度')
    expect(await cold.intents.execute(request)).toEqual(result)
    expect(await cold.intents.execute(prepare)).toEqual(result)
    expect(await cold.intents.execute({ type: 'canvasIntent', ...a.scope, action: 'cancel', operationId: prepare.operationId, runId })).toEqual(result)
    expect(cold.start).not.toHaveBeenCalled()
    expect(cancel).not.toHaveBeenCalled()
    expect(submit).toHaveBeenCalledOnce()
  } finally { await cold.host.dispose() }
})
