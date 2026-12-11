import { createHash } from 'node:crypto'
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { GenerationArtifact, GenerationRun } from '@hoodmagic/generation-core'
import type { ImageArtifact } from '@hoodmagic/image-core'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationRender } from '../../../shared/animation/contracts'
import type { CreativeObjectRef, CreativeToolReceipt, CreativeToolScope } from '../../../shared/creative/tools'
import type { StoryboardApi, StoryboardCellAddress } from '../../../shared/workbench/storyboardContracts'
import type { DirectorExport } from '../../../shared/workbench/director'
import { createDirectorSceneContent } from '../../../shared/workbench/directorDefaults'
import { AnimationService } from '../../animation/AnimationService'
import { createAnimationManagedAssets } from '../../animation/AnimationManagedAssets'
import { freezeAnimationEnvironment } from '../../animation/AnimationEnvironmentSnapshot'
import type { MainCoreRuntime } from '../../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../../bootstrap/MainWorkflowRuntime'
import { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { SqliteGenerationRepository } from '../../features/generation/sqlite/SqliteGenerationRepository'
import { ChatTextService } from '../../workbench/chatText/ChatTextService'
import { DirectorExportCoordinator, type DirectorExportDependencies } from '../../workbench/director/DirectorExportCoordinator'
import { StoryboardCellGenerationService } from '../../workbench/storyboard/StoryboardCellGenerationService'
import { StoryboardDocumentService } from '../../workbench/storyboard/StoryboardDocumentService'
import { StoryboardResultMaterializer } from '../../workbench/storyboard/StoryboardResultMaterializer'
import { templateServiceTestFixture } from '../../workbench/templates/templateServiceTestFixture'
import type { WorkbenchStorePort } from '../../workbench/WorkbenchStoreContracts'
import { CreativeContinuations } from '../CreativeContinuations'
import { verifiedContinuationDelivery } from '../CreativeContinuationDelivery'
import { CreativeProjectService } from '../CreativeProjectService'
import { createProductionCreativeDeliveryVerifier } from './createProductionCreativeDeliveryVerifier'

/** The only injected ports are deterministic local frame production and explicit
 * storage read faults. Native records, library originals, production readers,
 * delivery collection and the continuation outbox all use real SQLite/disk. No
 * Electron renderer, model, provider, cloud operation or remote fetch is used. */
const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const evidenceDirectory = resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/domain-delivery-readers', `run-${process.pid}-${Date.now()}`)
async function evidence(label: string, value: Record<string, unknown>) { await mkdir(evidenceDirectory, { recursive: true }); await writeFile(join(evidenceDirectory, `${label}.json`), JSON.stringify({ boundary: 'Production verifier and actual native services/readers with real SQLite and local managed originals; deterministic projection/frame ports only; no Electron/model/provider/cloud execution.', ...value }, null, 2)) }
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
type Proof = { state: string; terminalFailure?: boolean; reason?: string; originals?: { id: string; sha256: string; sizeBytes: number }[] }
type NativeCounts = { director: number; animation: number; directorStart: number; directorRetry: number; directorCancel: number; animationRender: number; animationCancel: number }
const proofs = (receipt: CreativeToolReceipt) => (receipt.result as { proofs: Proof[] }).proofs
const originals = (receipt: CreativeToolReceipt) => proofs(receipt).flatMap(proof => proof.originals ?? [])
const runtime = (receipt: CreativeToolReceipt) => ({ ...receipt, state: receipt.phase, targetRefs: receipt.artifacts })
const environment = () => freezeAnimationEnvironment({ version: 1, compiler: { name: 'typescript', version: '5.8.3' }, renderer: { engine: 'HoodMagic Canvas2D', version: '1', electron: 'fixture', chromium: 'fixture', platform: 'win32', arch: 'x64' }, encoder: { packageName: '@ffmpeg-installer/win32-x64', packageVersion: '4.1.0', version: 'ffmpeg version fixture', sha256: 'a'.repeat(64) }, fonts: [{ family: 'Arial', fileName: 'arial.ttf', source: 'Windows system font', sha256: 'b'.repeat(64) }], libraries: [{ name: 'AnimationContext', version: '1' }] })

async function fixture() {
  let database!: SqliteGenerationRepository
  // Every consumer keeps this forwarding facade; reopen closes the actual
  // connection and constructs a new connection to the exact same SQLite file.
  const facade = new Proxy({} as SqliteGenerationRepository, {
    has(_target, key) { return key in database },
    get(_target, key) { const value: unknown = Reflect.get(database, key); return typeof value === 'function' ? (...args: unknown[]) => (Reflect.get(database, key) as (...values: unknown[]) => unknown).apply(database, args) : value },
  })
  const f = await templateServiceTestFixture(path => { database = new SqliteGenerationRepository(path); return facade })
  const projects = new CreativeProjectService(f.store, f.data)
  const created = await projects.createProject({ operationId: 'reader-project', title: 'Native domain delivery failures', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const scope = (operationId: string): CreativeToolScope => ({ ...created, operationId, workItemId: 'domain-reader-work' })
  let historyFault: 'throw' | 'missing' | undefined
  const store: WorkbenchStorePort = { async workbench(request) {
    const value = await f.store.workbench(request)
    if (request.type === 'listStoryboardCellVersions' && historyFault === 'throw') throw new Error('Injected authoritative history read failure')
    if (request.type === 'listStoryboardCellVersions' && historyFault === 'missing') return [] as typeof value
    return value
  } }
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#277cc0' } }).png().toBuffer()
  const rgba = await sharp(png).raw().toBuffer()
  let failDirector = false, failAnimation = false, sequence = 0
  const directorRender = vi.fn<DirectorExportDependencies['render']>(async (snapshot, directory, signal) => {
    signal.throwIfAborted()
    if (failDirector) throw new Error('Injected known local Director render failure')
    const originalPath = join(directory, 'original.png'), thumbnailPath = join(directory, 'thumbnail.png')
    await sharp({ create: { width: snapshot.width, height: snapshot.height, channels: 3, background: '#277cc0' } }).png().toFile(originalPath)
    await sharp(originalPath).resize({ width: 400, height: 400, fit: 'inside' }).png().toFile(thumbnailPath)
    return { originalPath, thumbnailPath }
  })
  const createFrames = vi.fn<NonNullable<ConstructorParameters<typeof AnimationService>[0]['createFrames']>>(async () => {
    if (failAnimation) throw new Error('Injected known local Animation frame failure')
    return { frame: async () => ({ png, rgba }), dispose: async () => {} }
  })
  let host!: GenerationRuntimeHost, storyboard!: StoryboardCellGenerationService, director!: DirectorExportCoordinator, animation!: AnimationService
  const hostCalls: (() => number)[] = []
  const nativeCalls: (() => Omit<NativeCounts, 'director' | 'animation'>)[] = []
  let verifier!: ReturnType<typeof createProductionCreativeDeliveryVerifier>
  const attach = () => {
    const hostStore = new Proxy(facade, { get(target, key) { return key === 'close' ? undefined : Reflect.get(target, key) } })
    host = new GenerationRuntimeHost({ dataDirectory: f.dataDirectory, store: hostStore, getWorkflow: id => f.repository.getWorkflow(id) })
    const start = vi.spyOn(host, 'startStoryboard'), retry = vi.spyOn(host, 'retry'), cancel = vi.spyOn(host, 'cancel')
    hostCalls.push(() => start.mock.calls.length + retry.mock.calls.length + cancel.mock.calls.length)
    const materializer = new StoryboardResultMaterializer({ library: f.library, host, audio: {} as never, readImage: async artifact => {
      const image = (await f.data.readStrict()).imageArtifacts.find(item => item.id === artifact.id)
      if (!image) throw new Error('The exact native image original is missing.')
      return readFile(image.filePath)
    } })
    storyboard = new StoryboardCellGenerationService({ store, host, prepare: f.notCalled, materialize: (run, artifact) => materializer.materialize(run, artifact), changed: () => {}, adopted: () => {} })
    director = new DirectorExportCoordinator({ dataDirectory: f.dataDirectory, store, managed: f.library.managed, render: directorRender, verifyTextures: async () => {}, changed: () => {}, libraryChanged: () => {}, reportFailure: () => {} })
    animation = new AnimationService({ persistence: { execute: input => store.workbench({ type: 'animationCall', input }) }, directory: join(f.dataDirectory, 'animation'), assets: createAnimationManagedAssets({ library: f.library, store, dataDirectory: f.dataDirectory, dialog: { showOpenDialog: f.notCalled, showSaveDialog: f.notCalled } }), createFrames, captureEnvironment: async () => environment() })
    const directorStart = vi.spyOn(director, 'start'), directorRetry = vi.spyOn(director, 'retry'), directorCancel = vi.spyOn(director, 'cancel'), animationRender = vi.spyOn(animation, 'render'), animationCancel = vi.spyOn(animation, 'cancel')
    nativeCalls.push(() => ({ directorStart: directorStart.mock.calls.length, directorRetry: directorRetry.mock.calls.length, directorCancel: directorCancel.mock.calls.length, animationRender: animationRender.mock.calls.length, animationCancel: animationCancel.mock.calls.length }))
    const storyApi = { getStoryboardGeneration: storyboard.get, listStoryboardCellVersions: target => store.workbench({ type: 'listStoryboardCellVersions', input: target }) } satisfies Pick<StoryboardApi, 'getStoryboardGeneration' | 'listStoryboardCellVersions'>
    const core = { getVideoToolDataDir: () => f.dataDirectory, readVideoToolData: () => f.data.readStrict(), getWorkbenchLibraryService: () => f.library, getStoryboardRuntime: () => ({ api: storyApi }), getDirectorRuntime: () => ({ api: { getDirectorExport: (id: string) => director.get(id) } }) } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => host } as MainWorkflowRuntime
    verifier = createProductionCreativeDeliveryVerifier({ core, workflows, projects, chatText: new ChatTextService({ store, chatExists: async () => false }), animation })
  }
  const detach = async () => { await storyboard.dispose(); await director.dispose(); await animation.dispose(); await host.waitForIdle(); await host.dispose() }
  attach()
  cleanup.push(async () => { await detach(); await f.close({ preserveFiles: true }) })
  const reopen = async () => { await detach(); await database.close(); database = new SqliteGenerationRepository(f.databasePath); attach() }
  const link = async (ref: CreativeObjectRef) => projects.commit(`link:${ref.kind}:${ref.id}`, {}, [{ kind: 'link', id: `link:${ref.kind}:${ref.id}`, projectId: created.projectId, expectedRevision: 0, value: { objectKind: ref.kind, objectId: ref.id, relation: 'owned', access: 'write' } }], null)
  const saveReceipt = async (receipt: CreativeToolReceipt) => {
    await projects.commit(`receipt:${receipt.operationId}`, {}, [{ kind: 'operation', id: receipt.operationId, projectId: created.projectId, expectedRevision: 0, value: { tool: receipt.tool, scope: scope(receipt.operationId), phase: 'completed', receipt } }], receipt)
    return receipt
  }
  const accepted = (operationId: string, tool: string, artifacts: CreativeObjectRef[], result: unknown): CreativeToolReceipt => ({ ...scope(operationId), tool, phase: 'accepted', targets: [], artifacts, readVersions: [], warnings: [], nextActions: [], result })
  const collect = async (source: CreativeToolReceipt) => saveReceipt(await verifier.collect({ sourceOperationId: source.operationId, scope: scope(`collect-${++sequence}`) }))
  const story = async (options: { failed?: boolean; outputs?: number; failedOutputs?: number } = {}) => {
    const operationId = `story-source-${++sequence}`, document = await new StoryboardDocumentService(store, () => {}).create({ commandId: `book-${sequence}`, title: 'Formal native reader story' })
    const cell = document.cells.find(item => document.columns.find(column => column.columnId === item.columnId)?.kind === 'image')!
    const target: StoryboardCellAddress = { bookId: cell.bookId, rowId: cell.rowId, columnId: cell.columnId, cellId: cell.cellId }
    await link({ kind: 'storyboard', id: target.bookId })
    const record = await store.workbench({ type: 'prepareStoryboardGeneration', input: { request: { commandId: operationId, target, expectedValueRevision: cell.valueRevision, expectedDraftRevision: cell.draftRevision, expectedContextToken: 'frozen-context' }, dependencyGuard: {}, frozenInput: { mediaKind: 'image', inputSnapshot: {}, configurationSnapshot: {} }, contentIds: [] } })
    const now = '2026-11-13T00:00:00.000Z', images: ImageArtifact[] = [], directory = join(f.dataDirectory, 'generated-results', 'images')
    await mkdir(directory, { recursive: true })
    for (let index = 0; index < (options.failed ? 0 : options.outputs ?? 1); index++) {
      const id = `story-output-${sequence}-${index}`, filePath = join(directory, `${id}.png`)
      await writeFile(filePath, png)
      images.push({ id, taskId: `projection-${sequence}`, outputId: id, outputIndex: index, filePath, fileUrl: `hoodmagic-image://artifact/${id}`, mimeType: 'image/png', width: 16, height: 16, sizeBytes: png.length, source: 'provider_base64', contentHash: digest(png), contentIdentity: `sha256:${digest(png)}`, promotions: [], createdAt: now })
    }
    await f.data.transact(data => ({ ...data, imageArtifacts: [...data.imageArtifacts, ...images] }))
    const run: GenerationRun = { id: `story-run-${sequence}`, commandId: operationId, commandFingerprint: 'persisted-native-fixture', workflowId: record.executionScopeId, nodeId: cell.cellId, owner: { kind: 'storyboard', ...target }, mediaKind: 'image', status: options.failed ? 'failed' : 'succeeded', revision: 1, submissionSequence: 1, inputSnapshot: {}, configurationSnapshot: {}, submittedBy: 'user', expectedNodeRevision: cell.draftRevision, artifactIds: images.map(image => image.id), ...(options.failedOutputs ? { outputSummary: { failedOutputCount: options.failedOutputs } } : {}), ...(options.failed ? { error: { code: 'fixture_known_failure', message: 'Known local native failure.', retryable: false } } : {}), acceptedAt: now, updatedAt: now, completedAt: now }
    const artifacts: GenerationArtifact[] = images.map(image => ({ id: image.id, runId: run.id, workflowId: run.workflowId, nodeId: run.nodeId, mediaKind: 'image', role: 'output', outputIndex: image.outputIndex, isPrimary: image.outputIndex === 0, availability: 'available', locator: { kind: 'controlled_local', url: image.fileUrl }, contentIdentity: image.contentIdentity, metadata: { mimeType: 'image/png' }, createdAt: now }))
    await database.adoptReadOnlyProjection(run, artifacts)
    await store.workbench({ type: 'updateStoryboardGeneration', input: { commandId: operationId, target, runId: run.id, state: options.failed ? 'failed' : 'materialization_pending' } })
    // This is the actual native reader: it validates ownership, materializes
    // managed PNG originals and publishes formal candidate history in SQLite.
    const view = await storyboard.get({ commandId: operationId, target })
    expect(view?.runId).toBe(run.id)
    if (!options.failed) expect(view?.versionIds).toHaveLength(images.length)
    const source = await saveReceipt(accepted(operationId, 'storyboard_generate', [{ kind: 'storyboard', id: target.bookId }], { target, runId: run.id }))
    return { source, run, target, images }
  }
  const directorSource = async (failed: boolean) => {
    const operationId = `director-source-${++sequence}`, content = createDirectorSceneContent('Native scene reader', () => `director-part-${++sequence}`)
    const scene = await store.workbench({ type: 'createDirectorScene', input: { operationId: `scene-${sequence}`, sceneId: `reader-scene-${sequence}`, content } })
    await link({ kind: 'director_scene', id: scene.id })
    failDirector = failed
    const accepted = await director.start({ operationId, sceneId: scene.id, expectedRevision: scene.revision, shotId: content.activeShotId, kind: 'image', imageFrame: 0, spec: { resolution: '720p', aspect: '16:9', fps: 24 } })
    let terminal!: DirectorExport
    await vi.waitFor(async () => { terminal = await director.get(accepted.id); expect(['completed', 'failed']).toContain(terminal.state) }, { timeout: 10000, interval: 10 })
    expect(terminal.state).toBe(failed ? 'failed' : 'completed')
    const source = await saveReceipt({ ...scope(operationId), tool: 'director_render', phase: 'accepted', targets: [], artifacts: [{ kind: 'director_export', id: terminal.id }], readVersions: [], warnings: [], nextActions: [], result: { id: terminal.id } })
    return { source, terminal }
  }
  const animationSource = async (failed: boolean) => {
    const operationId = `animation-source-${++sequence}`
    let doc = await animation.create({ operationId: `animation-create-${sequence}`, title: 'Native animation reader', template: 'title' })
    doc = await animation.save({ operationId: `animation-prepare-${sequence}`, animationId: doc.id, expectedRevision: doc.revision, content: { ...doc.content, width: 16, height: 16, frameCount: 1, layers: [], source: 'function render(context: AnimationContext) {}' } })
    await link({ kind: 'animation', id: doc.id })
    failAnimation = failed
    const admitted = await animation.render({ operationId, animationId: doc.id, expectedRevision: doc.revision, format: 'png' })
    let terminal!: AnimationRender
    await vi.waitFor(async () => { terminal = (await animation.renders(doc.id)).find(item => item.id === admitted.id)!; expect(['succeeded', 'failed']).toContain(terminal.state) }, { timeout: 10000, interval: 10 })
    expect(terminal.state).toBe(failed ? 'failed' : 'succeeded')
    const source = await saveReceipt(accepted(operationId, 'animation_render', [{ kind: 'animation', id: doc.id, revision: doc.revision }], { id: terminal.id, animationId: doc.id }))
    return { source, terminal }
  }
  const counts = (): NativeCounts => nativeCalls.reduce((total, read) => { const current = read(); return { ...total, directorStart: total.directorStart + current.directorStart, directorRetry: total.directorRetry + current.directorRetry, directorCancel: total.directorCancel + current.directorCancel, animationRender: total.animationRender + current.animationRender, animationCancel: total.animationCancel + current.animationCancel } }, { director: directorRender.mock.calls.length, animation: createFrames.mock.calls.length, directorStart: 0, directorRetry: 0, directorCancel: 0, animationRender: 0, animationCancel: 0 })
  const noResubmission = (expected: NativeCounts) => {
    expect(counts()).toEqual(expected)
    for (const calls of hostCalls) expect(calls()).toBe(0)
    expect(f.notCalled).not.toHaveBeenCalled()
  }
  return { f, projects, created, scope, story, directorSource, animationSource, collect, reopen, noResubmission, history: (fault: typeof historyFault) => { historyFault = fault }, get verifier() { return verifier }, counts }
}
type Fixture = Awaited<ReturnType<typeof fixture>>

async function continuation(a: Fixture, source: CreativeToolReceipt) {
  const turnId = `parent-${source.operationId}`
  await a.projects.commit(`${turnId}:save`, {}, [{ kind: 'operation', id: turnId, projectId: a.created.projectId, expectedRevision: 0, value: { phase: 'completed', sessionId: a.created.sessionId, frozenInput: { modelConfigId: 'deterministic-local-only', inheritedNativeIdentity: source.operationId } } }], null)
  const dispatch = vi.fn(async () => {}), observe = vi.fn((scope: CreativeToolScope, sourceOperationId: string) => a.verifier.collect({ scope, sourceOperationId }))
  const make = () => new CreativeContinuations({ projects: a.projects, observe, admit: async () => true, authorizeDispatch: async () => {}, dispatch })
  let engine = make()
  const row = await engine.register(a.scope(`register-${source.operationId}`), turnId, { sourceOperationId: source.operationId, stepId: 'after-originals', objective: 'Continue only after exact original native output is readable.' })
  cleanup.push(async () => { engine.close() })
  return { row, dispatch, observe, tick: () => engine.tick(), read: () => a.projects.get('continuation', row.id), reopen: async () => { engine.close(); await a.reopen(); engine = make() } }
}
async function unavailableBudget(a: Fixture, source: CreativeToolReceipt, retained: { id: string; sha256: string; sizeBytes: number }[] = []) {
  const originalOperation = await a.projects.get('operation', source.operationId), counts = a.counts(), c = await continuation(a, source)
  for (let index = 0; index < 10; index++) await c.tick()
  expect((await c.read())?.value).toMatchObject({ state: 'waiting_original', observations: 10, sourceOperationId: source.operationId })
  await c.reopen()
  expect((await c.read())?.value).toMatchObject({ state: 'waiting_original', observations: 10, sourceOperationId: source.operationId })
  for (let index = 10; index < 19; index++) await c.tick()
  expect((await c.read())?.value).toMatchObject({ state: 'waiting_original', observations: 19 })
  await c.tick()
  const terminal = await c.read()
  expect(terminal?.value).toMatchObject({ state: 'waiting_user', observations: 20, error: 'original_unavailable', sourceOperationId: source.operationId })
  expect(terminal?.value.frozenInput).toEqual({ modelConfigId: 'deterministic-local-only', inheritedNativeIdentity: source.operationId })
  expect(originals(terminal!.value.receipt as CreativeToolReceipt)).toEqual(retained)
  await c.tick()
  expect(await c.read()).toEqual(terminal); expect(c.observe).toHaveBeenCalledTimes(20); expect(c.dispatch).not.toHaveBeenCalled()
  expect(await a.projects.get('operation', terminal!.value.runtimeInputOperationId as string)).toBeUndefined()
  expect(await a.projects.get('operation', source.operationId)).toEqual(originalOperation)
  a.noResubmission(counts)
  return { status: 'Passed', fixtureDirectory: a.f.root, originalOperation, terminal, observationCount: c.observe.mock.calls.length, dispatchedInputs: c.dispatch.mock.calls.length, nativeCalls: a.counts(), retainedOriginals: retained, sqliteConnectionActuallyReopened: true }
}

describe('production native domain readers and durable failure continuation', () => {
  for (const domain of ['storyboard', 'director', 'animation'] as const) it(`settles a persisted ${domain} known failure without polling or native replay`, async () => {
    const a = await fixture(), native = domain === 'storyboard' ? await a.story({ failed: true }) : domain === 'director' ? await a.directorSource(true) : await a.animationSource(true)
    const collected = await a.collect(native.source), counts = a.counts()
    expect(collected).toMatchObject({ phase: 'completed', execution: 'failed', delivery: 'blocked', artifacts: [] })
    expect(proofs(collected)).toContainEqual(expect.objectContaining({ state: 'unavailable', terminalFailure: true }))
    expect(verifiedContinuationDelivery(collected)).toBe(false)
    expect(await a.verifier.verify({ ...a.created, id: 'domain-reader-work' }, runtime(collected))).toBe(false)
    const c = await continuation(a, native.source)
    await c.tick(); const first = await c.read()
    expect(first?.value).toMatchObject({ state: 'waiting_user', observations: 0, error: 'source_failed_or_cancelled' })
    await c.reopen(); await c.tick()
    expect(await c.read()).toEqual(first); expect(c.observe).toHaveBeenCalledOnce(); expect(c.dispatch).not.toHaveBeenCalled()
    a.noResubmission(counts)
    expect(JSON.stringify(collected)).not.toContain(a.f.dataDirectory)
    await evidence(`known-failure-${domain}`, { status: 'Passed', fixtureDirectory: a.f.root, source: native.source, collected, continuation: first, observed: c.observe.mock.calls.length, dispatched: c.dispatch.mock.calls.length, nativeCalls: a.counts(), sqliteConnectionActuallyReopened: true })
  })

  it('preserves the exact successful Storyboard original alongside a known failed output as partial', async () => {
    const a = await fixture(), native = await a.story({ outputs: 1, failedOutputs: 1 }), collected = await a.collect(native.source), counts = a.counts()
    expect(collected).toMatchObject({ phase: 'completed', execution: 'failed', delivery: 'partial' })
    expect(originals(collected)).toEqual([{ id: native.images[0]!.id, sha256: native.images[0]!.contentHash, sizeBytes: native.images[0]!.sizeBytes }])
    expect(proofs(collected)).toContainEqual(expect.objectContaining({ terminalFailure: true }))
    expect(verifiedContinuationDelivery(collected)).toBe(false)
    const c = await continuation(a, native.source); await c.tick()
    expect((await c.read())?.value).toMatchObject({ state: 'waiting_user', error: 'source_failed_or_cancelled' }); expect(c.dispatch).not.toHaveBeenCalled()
    a.noResubmission(counts)
    await evidence('storyboard-known-partial', { status: 'Passed', fixtureDirectory: a.f.root, source: native.source, collected, continuation: await c.read(), nativeCalls: a.counts() })
  })

  for (const domain of ['storyboard', 'director', 'animation'] as const) it(`bounds unreadable ${domain} originals across an actual SQLite close/reopen at exactly observation 20`, async () => {
    const a = await fixture(), native = domain === 'storyboard' ? await a.story({ outputs: 2 }) : domain === 'director' ? await a.directorSource(false) : await a.animationSource(false)
    const complete = await a.collect(native.source)
    expect(complete).toMatchObject({ phase: 'completed', execution: 'succeeded', delivery: 'ready' }); expect(verifiedContinuationDelivery(complete)).toBe(true)
    const all = originals(complete)
    expect(all.length).toBe(domain === 'storyboard' ? 2 : 1)
    if ('images' in native) await unlink(native.images[1]!.filePath)
    else { const content = await a.f.library.managed.resolve(native.terminal.contentId!); await unlink(content.filePath) }
    const pending = await a.collect(native.source), retained = domain === 'storyboard' ? all.slice(0, 1) : []
    expect(pending).toMatchObject({ phase: 'waiting', execution: 'running', delivery: 'pending', artifacts: [] })
    expect(originals(pending)).toEqual(retained); expect(proofs(pending)).toContainEqual(expect.objectContaining({ state: 'unavailable' }))
    expect(verifiedContinuationDelivery(pending)).toBe(false)
    expect(await a.verifier.verify({ ...a.created, id: 'domain-reader-work' }, runtime(pending))).toBe(false)
    expect((await a.verifier.aggregate({ ...a.created, id: 'domain-reader-work' }, [runtime(pending)])).delivery).toBe('blocked')
    const budget = await unavailableBudget(a, native.source, retained)
    expect(JSON.stringify(pending)).not.toContain(a.f.dataDirectory)
    await evidence(`missing-original-${domain}`, { status: 'Passed', source: native.source, baseline: complete, pending, budget })
  })

  it.each(['missing', 'throw'] as const)('retains successful original proof when formal Storyboard history is %s and never resubmits (S08)', async fault => {
    const a = await fixture(), native = await a.story(), ready = await a.collect(native.source), expected = originals(ready)
    expect(ready.delivery).toBe('ready'); expect(expected).toHaveLength(1)
    a.history(fault)
    const unavailable = await a.collect(native.source)
    await evidence(`storyboard-history-${fault}-observed`, { proofRetention: JSON.stringify(originals(unavailable)) === JSON.stringify(expected) ? 'Passed' : 'Failed', fixtureDirectory: a.f.root, source: native.source, baseline: ready, observed: unavailable, expectedOriginals: expected })
    expect(unavailable).toMatchObject({ phase: 'waiting', execution: 'running', delivery: 'pending', artifacts: [] })
    expect(originals(unavailable)).toEqual(expected)
    expect(proofs(unavailable)).toContainEqual(expect.objectContaining({ state: 'unavailable', reason: fault === 'throw' ? 'The formal cell version history could not be read.' : 'The generated originals are not in the formal cell version history.' }))
    expect(verifiedContinuationDelivery(unavailable)).toBe(false)
    const budget = await unavailableBudget(a, native.source, expected)
    await evidence(`storyboard-history-${fault}`, { status: 'Passed', source: native.source, baseline: ready, unavailable, budget })
  })
})
