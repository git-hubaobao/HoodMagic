import { mkdir, mkdtemp } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationDocument } from '../../shared/animation/contracts'
import type { CreativeToolApproval } from '../../shared/creative/contracts'
import type { DirectorScene } from '../../shared/workbench/director'
import { AnimationService } from '../animation/AnimationService'
import { createAnimationManagedAssets } from '../animation/AnimationManagedAssets'
import { freezeAnimationEnvironment } from '../animation/AnimationEnvironmentSnapshot'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { DirectorExportCoordinator, directorExportOperationId } from '../workbench/director/DirectorExportCoordinator'
import { DirectorSceneService } from '../workbench/director/DirectorSceneService'
import { WorkbenchLibraryService } from '../workbench/library/WorkbenchLibraryService'
import { WorkflowRepository } from '../workflows/workflowRepository'
import { runtimeConversationToolId } from './CreativeConversationProjection'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeProjectService } from './CreativeProjectService'
import { HarnessScheduler } from './runtime/HarnessScheduler'
import type { OpenCodeRuntimeAdapter } from './runtime/OpenCodeRuntimeAdapter'
import type { RuntimeToolInvocation, RuntimeToolReceipt } from './runtime/contracts'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'

type Domain = 'director' | 'animation'
const cleanup: (() => Promise<unknown> | void)[] = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
  vi.restoreAllMocks()
})

const fixtureEnvironment = () => freezeAnimationEnvironment({
  version: 1,
  compiler: { name: 'typescript', version: '5.8.3' },
  renderer: { engine: 'HoodMagic Canvas2D', version: '1', electron: 'fixture', chromium: 'fixture', platform: 'win32', arch: 'x64' },
  encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: '4.1.0', version: 'fixture', sha256: 'a'.repeat(64) },
  fonts: [{ family: 'Arial', fileName: 'arial.ttf', source: 'Windows system font', sha256: 'b'.repeat(64) }],
  libraries: [{ name: 'AnimationContext', version: '1' }],
})

async function fixture(domain: Domain) {
  const parent = resolve('../../tmp/creative-native-render-approval')
  await mkdir(parent, { recursive: true })
  const root = await mkdtemp(join(parent, `${domain}-`))
  const databasePath = join(root, 'generation.sqlite')
  const store = new SqliteGenerationRepository(databasePath)
  cleanup.push(() => store.close())
  const data = new VideoToolDataStore(join(root, 'data.json'))
  await data.transact(value => value)
  const projects = new CreativeProjectService(store, data)
  const repository = new WorkflowRepository({ dataDirectory: root, assertProjectExists: id => data.assertExistingWorkflowOwner(id) })
  const owner = await projects.createProject({ operationId: 'fixture-project', title: 'Local render approval test', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const session = await projects.session(owner.sessionId)
  const runtimeSessionId = 'fixture-runtime', messageId = 'fixture-message'
  await projects.commit('fixture-runtime-mapping', {}, [{
    kind: 'session', id: session.id, projectId: owner.projectId, expectedRevision: session.revision,
    value: { ...session.value, runtimeSessionId, runtimeBinding: session.id },
  }], null)

  const forbidden = vi.fn(async (): Promise<never> => { throw Error('External or dialog call in isolated render approval fixture.') })
  const dialog = { showOpenDialog: forbidden, showSaveDialog: forbidden, showMessageBox: forbidden }
  const library = new WorkbenchLibraryService({
    dataDirectory: root, store, readData: () => data.readStrict(), transactData: update => data.transact(update),
    getTextItem: async () => undefined, listCloudConnections: async () => [],
    listControlledArtifacts: async () => [...await store.listControlledArtifacts()],
    cloud: { headObject: forbidden, uploadFile: forbidden }, fetchImpl: forbidden, dialog,
  })
  cleanup.push(() => library.dispose())
  await library.initialize()
  const scenes = new DirectorSceneService(store, () => {})
  const director = new DirectorExportCoordinator({
    dataDirectory: root, store, managed: library.managed, verifyTextures: async () => {}, changed: () => {},
    libraryChanged: () => library.notifyContentPublished(),
    render: async (snapshot, directory, signal) => {
      signal.throwIfAborted()
      const originalPath = join(directory, 'original.png'), thumbnailPath = join(directory, 'thumbnail.png')
      await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 4, background: '#247860' } }).png().toFile(originalPath)
      await sharp(originalPath).resize({ width: 80 }).png().toFile(thumbnailPath)
      return { originalPath, thumbnailPath }
    },
  })
  cleanup.push(() => director.dispose())
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#247860' } }).png().toBuffer()
  const rgba = await sharp(png).raw().toBuffer()
  const animationService = new AnimationService({
    persistence: { execute: input => store.workbench({ type: 'animationCall', input }) },
    assets: createAnimationManagedAssets({ library, store, dialog, dataDirectory: root }), directory: join(root, 'animation'),
    captureEnvironment: async () => fixtureEnvironment(), createFrames: async () => ({ frame: async () => ({ rgba, png }), dispose: async () => {} }),
  })
  cleanup.push(() => animationService.dispose())
  const directorStart = vi.spyOn(director, 'start'), animationStart = vi.spyOn(animationService, 'render')

  const core = { getDirectorRuntime: () => ({ scenes, api: {
    createDirectorScene: scenes.create.bind(scenes), startDirectorExport: director.start.bind(director),
  } }) } as unknown as MainCoreRuntime
  const chatText = new ChatTextService({ store, chatExists: async () => false })
  const workflows = { getWorkflowRepository: () => repository } as MainWorkflowRuntime
  const openHarness = (projectService: CreativeProjectService) => {
    const ports = createProductionBusinessPorts({ core, workflows, projects: projectService, chatText })
    const harness = new CreativeHarnessService({
      projects: projectService, ports, animation: animationService, directory: join(root, 'creative'),
      extensions: new CreativeExtensions({ projects: projectService, root: join(root, 'extensions'), credentials: { get: async () => undefined, set: forbidden, delete: forbidden } }),
      resolveModel: forbidden, runtimeCheck: forbidden, runtimeExecutable: forbidden,
    })
    cleanup.push(() => harness.close())
    const runtime = { stop: forbidden, close: async () => {} } as unknown as OpenCodeRuntimeAdapter
    const scheduler = new HarnessScheduler({
      projectId: owner.projectId, runtime, verifyDelivery: async () => false,
      store: { load: async () => undefined, save: async () => {} },
    })
    const context = { projectId: owner.projectId, ownerSessionId: owner.sessionId, runtimeKey: owner.sessionId, storeId: 'fixture-scheduler', runtime, scheduler, extensionFingerprint: '' }
    ;(harness as unknown as { runtimes: Map<string, Promise<unknown>> }).runtimes.set(owner.sessionId, Promise.resolve(context))
    const execute = harness as unknown as { execute(projectId: string, context: unknown, invocation: RuntimeToolInvocation, signal: AbortSignal): Promise<RuntimeToolReceipt> }
    return {
      harness,
      call: (toolName: string, args: Record<string, unknown>, callId: string) => execute.execute(owner.projectId, context, { sessionId: runtimeSessionId, messageId, callId, toolName, args }, new AbortController().signal),
      pending: async () => (await harness.request({ type: 'toolApprovals', ...owner })).result as CreativeToolApproval[],
      decide: (approval: CreativeToolApproval, decision: 'approve' | 'reject') => harness.request({
        type: 'resolveToolApproval', projectId: owner.projectId, sessionId: owner.sessionId, operationId: `human-${approval.id}`, approvalId: approval.id, expectedRevision: approval.revision, decision,
      }),
    }
  }
  const active = openHarness(projects)
  const tool = `${domain}_render`
  let args: Record<string, unknown>
  let listJobs: () => Promise<readonly { id: string; state: string }[]>
  if (domain === 'director') {
    const scene = (await active.call('director_create', { title: 'Synthetic scene' }, 'native-create')).result as DirectorScene
    args = { sceneId: scene.id, expectedRevision: scene.revision, shotId: scene.content.activeShotId, spec: { resolution: '720p', aspect: '16:9', fps: 24 }, kind: 'image', imageFrame: 0 }
    listJobs = () => director.list(scene.id)
  } else {
    const initial = (await active.call('animation_create', { title: 'Synthetic animation', template: 'title' }, 'native-create')).result as AnimationDocument
    const animation = (await active.call('animation_save', {
      animationId: initial.id, expectedRevision: initial.revision,
      content: { ...initial.content, width: 16, height: 16, frameCount: 2, layers: [], source: 'function render(context: AnimationContext) {}' },
    }, 'native-save')).result as AnimationDocument
    args = { animationId: animation.id, expectedRevision: animation.revision, format: 'png', frame: 0 }
    listJobs = () => animationService.renders(animation.id)
  }
  const settings = await active.harness.settings()
  await active.harness.request({ type: 'saveSettings', operationId: 'manual-review', expectedRevision: settings.revision, settings: { ...settings.settings, reviewPolicy: 'manual' } })
  const callId = 'native-render', operationId = runtimeConversationToolId(owner.projectId, { runtimeSessionId, messageId, callId })
  return {
    owner, projects, active, tool, args, callId, operationId, listJobs, directorStart, animationStart, forbidden,
    jobId: domain === 'director' ? directorExportOperationId(operationId) : operationId,
    reopen: () => openHarness(new CreativeProjectService(store, data)),
  }
}

async function onePending(active: Awaited<ReturnType<typeof fixture>>['active']): Promise<CreativeToolApproval> {
  await expect.poll(async () => (await active.pending()).length).toBe(1)
  return (await active.pending())[0]!
}

describe.each(['director', 'animation'] as const)('%s local render submissions through the Main Harness', domain => {
  it('persists a review denial without invoking the producer or creating a native job', async () => {
    const f = await fixture(domain)
    const result = f.active.call(f.tool, f.args, f.callId).catch(error => error)
    const approval = await onePending(f.active)
    expect(approval.toolName).toBe(f.tool)
    expect(await f.listJobs()).toEqual([])
    expect((await f.active.decide(approval, 'reject')).result).toMatchObject({ id: approval.id, status: 'rejected' })
    expect(await result).toMatchObject({ code: 'tool_approval_rejected', outcome: 'not_executed' })
    expect(await f.active.pending()).toEqual([])
    const operation = await f.projects.get('operation', f.operationId)
    expect(operation?.value).toMatchObject({ phase: 'rejected', outcome: 'not_executed', rejectionCode: 'tool_approval_rejected' })
    expect(operation?.value.receipt).toBeUndefined()
    expect(await f.active.harness.gates.list(f.owner.projectId)).toEqual([])
    expect(await f.listJobs()).toEqual([])
    expect(f.directorStart).not.toHaveBeenCalled()
    expect(f.animationStart).not.toHaveBeenCalled()
    expect(f.forbidden).not.toHaveBeenCalled()
  })

  it('keeps a natively accepted job unknown after its Harness receipt is lost and blocks resubmission after restart', async () => {
    const f = await fixture(domain)
    const commit = f.projects.commit.bind(f.projects)
    const loseReceipt = vi.spyOn(f.projects, 'commit').mockImplementation(async (...input) => {
      if (input[0] === `${f.operationId}:receipt`) throw Error('fixture receipt lost after native job admission')
      return commit(...input)
    })
    const result = f.active.call(f.tool, f.args, f.callId).catch(error => error)
    const approval = await onePending(f.active)
    expect(await f.listJobs()).toEqual([])
    await f.active.decide(approval, 'approve')
    expect(await result).toMatchObject({ message: 'fixture receipt lost after native job admission' })
    loseReceipt.mockRestore()
    await expect.poll(async () => (await f.listJobs()).map(job => job.state)).toEqual([domain === 'director' ? 'completed' : 'succeeded'])
    const original = await f.projects.get('operation', f.operationId)
    expect(original?.value.phase).toBe('reconciliation_required')
    expect(original?.value.receipt).toBeUndefined()
    const gates = await f.active.harness.gates.list(f.owner.projectId)
    expect(gates).toHaveLength(1)
    expect(gates[0]?.value.unknownEffects).toMatchObject([{ operationId: f.operationId, tool: f.tool, reason: 'response_lost' }])

    await f.active.harness.close()
    const restarted = f.reopen()
    await restarted.harness.initialize()
    expect(await restarted.harness.gates.list(f.owner.projectId)).toEqual(gates)
    await expect(restarted.call(f.tool, f.args, f.callId)).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required' })
    await expect(restarted.call(f.tool, f.args, 'new-render-call')).rejects.toMatchObject({ code: 'creative_effect_reconciliation_required', outcome: 'not_executed' })
    expect(await restarted.pending()).toEqual([])
    expect(await f.projects.get('operation', f.operationId)).toEqual(original)
    expect((await f.listJobs()).map(job => job.id)).toEqual([f.jobId])
    expect(f.directorStart).toHaveBeenCalledTimes(domain === 'director' ? 1 : 0)
    expect(f.animationStart).toHaveBeenCalledTimes(domain === 'animation' ? 1 : 0)
    expect(f.forbidden).not.toHaveBeenCalled()
  })
})
