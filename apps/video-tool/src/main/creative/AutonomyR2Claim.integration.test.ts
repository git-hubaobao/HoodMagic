import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { SqliteGenerationRepository } from '../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../videoToolDataStore'
import { CreativeProjectService } from './CreativeProjectService'
import { CreativeHarnessService } from './CreativeHarnessService'
import { CreativeExtensions } from './CreativeExtensions'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeReadiness } from '../../shared/creative/contracts'
import type { RuntimeMessage } from './runtime/contracts'

const runtime = vi.hoisted(() => ({ next: 0, instances: [] as { calls: { inputId: string; sessionId: string; text: string; finish(): void }[] }[] }))
vi.mock('./runtime/OpenCodeRuntimeAdapter', () => ({ OpenCodeRuntimeAdapter: class {
  calls: { inputId: string; sessionId: string; text: string; finish(): void }[] = []
  constructor() { runtime.instances.push(this) }
  async start() {} async health() { return { healthy: true, version: '1.19.5' } }
  async createSession() { return `r2_claim_session_${++runtime.next}` }
  async listSessions() { return [] } async messages() { return [] }
  nativeToolSelection() { return undefined }
  async send(sessionId: string, text: string, inputId: string) {
    return new Promise<readonly RuntimeMessage[]>(done => this.calls.push({ sessionId, text, inputId, finish: () => done([{ id: inputId, role: 'user', parts: [] }, { id: `reply_${inputId}`, role: 'assistant', completed: true, parts: [{ type: 'text', text: 'Deterministic claim transport ended.' }] }]) }))
  }
  async stop(sessionId: string) { this.calls.filter(call => call.sessionId === sessionId).forEach(call => call.finish()) }
  async *events(signal: AbortSignal) { await new Promise<void>(done => { if (signal.aborted) done(); else signal.addEventListener('abort', () => done(), { once: true }) }) }
  async close() { this.calls.forEach(call => call.finish()) }
} }))

const cleanup: (() => Promise<unknown> | unknown)[] = [], proofs: Record<string, unknown>[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); vi.restoreAllMocks(); runtime.instances.splice(0) })
afterAll(async () => {
  const output = resolve('../../output/creative-assistant-ux-2026-11-09/execution-ux-2026-11-16/implementation-2026-11-17/validation/input-claim'); await mkdir(output, { recursive: true })
  await writeFile(join(output, `report-${Date.now()}.json`), JSON.stringify({ status: proofs.length === 7 ? 'Passed' : 'Failed', expectedProofs: 7, actualProofs: proofs.length,
    boundary: 'Actual CreativeHarnessService/CreativeProjectService/SQLite, durable send/readiness/control/CAS and restart. OpenCode adapter is a deterministic in-memory transport; no runtime executable, model/supplier, Electron Main or package UI was run.', officialRuntime: 'Unrun', realAutonomousModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', actualPackage: 'Unrun', proofs }, null, 2) + '\n', { flag: 'wx' })
})
const wait = async (read: () => boolean | Promise<boolean>) => { for (let n = 0; n < 400; n++) { if (await read()) return; await new Promise(done => setTimeout(done, 10)) } throw Error('autonomy_claim_timeout') }
const calls = () => runtime.instances.flatMap(instance => instance.calls)
function barrier() { let release!: () => void; const held = new Promise<void>(done => { release = done }); cleanup.push(release); return { held, release } }
async function fixture() {
  const parent = resolve('../../tmp/autonomy-r2-validation/input-claim'); await mkdir(parent, { recursive: true })
  const directory = await mkdtemp(join(parent, 'profile-')), database = join(directory, 'generation.sqlite'), dataFile = join(directory, 'data.json')
  let repository = new SqliteGenerationRepository(database), projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile))
  cleanup.push(() => repository.close())
  const created = await projects.createProject({ operationId: 'claim-project', title: 'R2 durable input claim', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  const make = () => new CreativeHarnessService({ projects, directory, ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeExecutable: async () => 'not-launched-by-transport-fixture.exe', runtimeCheck: async () => ({ version: '1.19.5', state: 'ready', installed: true }),
    resolveModel: async () => ({ configurationFingerprint: 'r2-claim-model', binding: { providerId: 'local-fixture', modelId: 'claim-model', protocol: 'chat_completions', toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 32000 }, transport: async () => { throw Error('No model HTTP call is allowed by this Main claim test') } }),
    listModels: async () => [{ modelConfigId: 'claim-model', label: 'Claim fixture model', providerLabel: 'local fixture', state: 'ready' }],
  })
  let service = make(); cleanup.push(() => service.close())
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'claim-model-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'claim-model', providerId: 'local-fixture' } })
  await service.initialize()
  return { directory, database, created, get service() { return service }, get projects() { return projects },
    read: async () => (await service.request({ type: 'readiness', sessionId: created.sessionId })).result as CreativeReadiness,
    restart: async () => { await service.close(); await repository.close(); repository = new SqliteGenerationRepository(database); projects = new CreativeProjectService(repository, new VideoToolDataStore(dataFile)); service = make() },
  }
}
describe('Autonomy R2 real Main durable preparation claim', () => {
  it('recovers a delayed caller acknowledgement through original public observations without a second send', async () => {
    const f = await fixture(), ack = barrier()
    const request = { type: 'send' as const, operationId: 'delayed-original-ack', sessionId: f.created.sessionId, text: 'Only this exact user request may be admitted：原文不重发。' }
    let committed = false, acknowledged = false
    // Model the asynchronous caller boundary after the actual Main request has
    // committed and started its original dispatch. No replacement send is used.
    const caller = f.service.request(request).then(async receipt => { committed = true; await ack.held; acknowledged = true; return receipt })
    await wait(() => committed && calls().length === 1)
    const before = (await f.projects.get('operation', request.operationId))!, ready = await f.read()
    expect(acknowledged).toBe(false)
    expect(ready).toMatchObject({ run: { turnId: request.operationId, state: 'running' }, queue: [], admission: { operationId: request.operationId, inputId: before.value.inputId } })
    const messages = (await f.service.request({ type: 'sessionMessages', sessionId: request.sessionId, limit: 100 })).result as { items: { role: string; turnId?: string; text: string }[] }
    expect(messages.items.filter(message => message.role === 'user')).toEqual([expect.objectContaining({ turnId: request.operationId, text: request.text })])
    for (let i = 0; i < 3; i++) expect((await f.read()).queue).toEqual([])
    expect(calls()).toHaveLength(1); expect(calls()[0]!.inputId).toBe(before.value.inputId)
    ack.release(); expect((await caller).result).toMatchObject({ accepted: true, operationId: request.operationId, queued: false })
    calls()[0]!.finish(); await wait(async () => (await f.projects.get('operation', request.operationId))?.value.phase === 'completed')
    expect((await f.projects.session(request.sessionId)).value.messages.filter(message => message.role === 'user')).toHaveLength(1)
    expect((await f.projects.list('operation', f.created.projectId)).filter(row => row.value.inputId)).toHaveLength(1)
    proofs.push({ id: 'delayed-send-ack-original-public-observation-no-resubmit', originalOperationId: request.operationId, originalInputId: before.value.inputId, readinessBeforeAck: ready, userMessages: messages.items, runtimeDispatchCount: calls().length, callerAckReleased: acknowledged })
  })
  it('persists the first preparation claim and places the concurrent second input only in the real FIFO queue', async () => {
    const f = await fixture(), held = barrier(); let entered = false
    f.service.d.runtimeExecutable = async () => { entered = true; await held.held; return 'fixture-only.exe' }
    const first = { type: 'send' as const, operationId: 'first-claimed', sessionId: f.created.sessionId, text: 'First input is preparing' }, second = { ...first, operationId: 'second-fifo', text: 'Second input waits behind first' }
    const [a, b] = await Promise.all([f.service.request(first), f.service.request(second)])
    expect(a.result).toMatchObject({ accepted: true, queued: false }); expect(b.result).toMatchObject({ accepted: true, queued: true })
    await wait(() => entered)
    const firstRow = (await f.projects.get('operation', first.operationId))!, secondRow = (await f.projects.get('operation', second.operationId))!, ready = await f.read()
    expect(firstRow.value).toMatchObject({ phase: 'queued', inputClaim: { claimId: `input-claim:${first.operationId}` } })
    expect(secondRow.value.inputClaim).toBeUndefined(); expect(Number(secondRow.value.queueOrder)).toBeGreaterThan(Number(firstRow.value.queueOrder))
    expect(ready).toMatchObject({ run: { state: 'submitting', turnId: first.operationId }, admission: { state: 'claimed', operationId: first.operationId, inputId: firstRow.value.inputId }, controls: { canStart: false, canQueue: true, canStop: true }, queue: [{ operationId: second.operationId }] })
    expect(ready.queue).toHaveLength(1)
    await expect(f.service.request({ type: 'updateQueuedInput', operationId: 'cannot-edit-claimed-preparation', sessionId: f.created.sessionId, inputOperationId: first.operationId, expectedRevision: firstRow.revision, text: 'Must not replace first' })).rejects.toThrow('already started')
    await f.service.request({ type: 'updateQueuedInput', operationId: 'edit-real-second-queue', sessionId: f.created.sessionId, inputOperationId: second.operationId, expectedRevision: secondRow.revision, text: 'Edited real second FIFO input' })
    held.release(); await wait(() => calls().length === 1)
    expect(calls()[0]!.inputId).toBe(firstRow.value.inputId); calls()[0]!.finish()
    await wait(() => calls().length === 2)
    expect(calls()[1]!.inputId).toBe(secondRow.value.inputId); expect(calls()[1]!.text).toContain('Edited real second FIFO input'); calls()[1]!.finish()
    await wait(async () => (await f.projects.get('operation', second.operationId))?.value.phase === 'completed')
    const session = await f.projects.session(f.created.sessionId)
    expect(session.value.messages.filter(message => message.role === 'user').map(message => message.turnId)).toEqual([first.operationId, second.operationId])
    proofs.push({ id: 'first-claim-second-concurrent-FIFO-actual-dispatch-order', ready, first: firstRow.value, second: secondRow.value, dispatchedInputIds: calls().map(call => call.inputId) })
  })
  it.each(['runtime-executable', 'media-preparation'] as const)('records %s failure before dispatch and restores the accepted draft', async failure => {
    const f = await fixture(), request = { type: 'send' as const, operationId: `prepare-failure-${failure}`, sessionId: f.created.sessionId, text: 'Keep the exact accepted Chinese draft：完整原文。' }
    if (failure === 'runtime-executable') f.service.d.runtimeExecutable = async () => { throw Error('local deterministic executable preparation refused') }
    else f.service.d.prepareInputMedia = async () => { throw Error('local deterministic original preparation refused') }
    const receipt = await f.service.request(request); expect(receipt.result).toMatchObject({ accepted: true, queued: false })
    await wait(async () => (await f.projects.get('operation', request.operationId))?.value.phase === 'failed_before_submit')
    await wait(async () => (await f.projects.session(f.created.sessionId)).value.draft === request.text)
    const row = (await f.projects.get('operation', request.operationId))!, ready = await f.read()
    expect(row.value).toMatchObject({ phase: 'failed_before_submit', inputClaim: { claimId: `input-claim:${request.operationId}` } })
    expect(ready.admission).toBeUndefined(); expect(ready.queue).toEqual([]); expect(calls()).toEqual([])
    expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    proofs.push({ id: `preparation-${failure}-known-no-dispatch-draft-restored`, phase: row.value.phase, claim: row.value.inputClaim, inputId: row.value.inputId, ready })
  })
  it('preserves a newer human draft after an earlier claimed preparation fails', async () => {
    const f = await fixture(), held = barrier(); let entered = false
    f.service.d.runtimeExecutable = async () => { entered = true; await held.held; throw Error('held preparation fails after a newer draft') }
    await f.service.request({ type: 'send', operationId: 'old-preparation', sessionId: f.created.sessionId, text: 'Old admitted request' }); await wait(() => entered)
    const session = await f.projects.session(f.created.sessionId)
    await f.projects.saveDraft({ operationId: 'newer-human-draft', sessionId: session.id, expectedRevision: session.revision, draft: 'New human work must survive', context: [] })
    held.release(); await wait(async () => (await f.projects.get('operation', 'old-preparation'))?.value.phase === 'failed_before_submit')
    expect((await f.projects.session(session.id)).value.draft).toBe('New human work must survive'); expect(calls()).toEqual([])
    proofs.push({ id: 'failed-preparation-never-overwrites-newer-human-draft', draft: (await f.projects.session(session.id)).value.draft })
  })
  it('persists stop during held preparation and never dispatches the claimed input or its queued successor', async () => {
    const f = await fixture(), held = barrier(); let entered = false
    f.service.d.runtimeExecutable = async () => { entered = true; await held.held; return 'fixture-only.exe' }
    await f.service.request({ type: 'send', operationId: 'stop-preparing', sessionId: f.created.sessionId, text: 'Withdraw preparation without running' }); await wait(() => entered)
    await f.service.request({ type: 'send', operationId: 'stop-queued', sessionId: f.created.sessionId, text: 'Withdraw second queue entry' })
    const before = (await f.projects.get('operation', 'stop-preparing'))!, stopped = f.service.request({ type: 'control', operationId: 'stop-held-preparation', projectId: f.created.projectId, scope: 'session', sessionId: f.created.sessionId, action: 'stop' })
    await wait(async () => (await f.projects.get('operation', before.id))?.value.phase === 'cancelled')
    const durable = (await f.projects.get('operation', before.id))!
    expect(durable.value).toMatchObject({ phase: 'cancelled', withdrawnBeforeStart: true, inputId: before.value.inputId, inputClaim: before.value.inputClaim })
    held.release(); await stopped
    expect(calls()).toEqual([]); expect(await f.service.gates.list(f.created.projectId)).toEqual([])
    const ready = await f.read()
    expect(ready).toMatchObject({ run: { state: 'paused' }, queue: [], withdrawnInputs: [{ operationId: 'stop-preparing' }, { operationId: 'stop-queued' }] })
    expect((await f.projects.session(f.created.sessionId)).value.paused).toBe(true)
    proofs.push({ id: 'stop-preparation-race-known-unsubmitted-durable-withdrawal', before: before.value, after: durable.value, ready, modelDispatches: calls().length })
  })
  it('reconstructs the same persisted claim/input after restart without minting a replacement identity', async () => {
    const f = await fixture(), internals = f.service as unknown as { kickQueue(sessionId: string): void }
    const noWake = vi.spyOn(internals, 'kickQueue').mockImplementation(() => {})
    const request = { type: 'send' as const, operationId: 'restart-original-claim', sessionId: f.created.sessionId, text: 'Restart must preserve this exact unsent input' }
    await f.service.request(request); noWake.mockRestore()
    const before = (await f.projects.get('operation', request.operationId))!, originalClaim = before.value.inputClaim
    await f.restart()
    const held = barrier(); let entered = false
    f.service.d.runtimeExecutable = async () => { entered = true; await held.held; return 'fixture-only.exe' }
    await f.service.initialize(); await wait(() => entered)
    const after = (await f.projects.get('operation', request.operationId))!, ready = await f.read()
    expect(after.value.inputClaim).toEqual(originalClaim); expect(after.value.inputId).toBe(before.value.inputId)
    expect(ready).toMatchObject({ run: { state: 'submitting' }, admission: { claimId: `input-claim:${request.operationId}`, inputId: before.value.inputId, operationId: request.operationId }, queue: [] })
    await f.service.request(request)
    expect((await f.projects.session(f.created.sessionId)).value.messages.filter(message => message.role === 'user')).toHaveLength(1)
    const stopped = f.service.request({ type: 'control', operationId: 'restart-stop-before-dispatch', projectId: f.created.projectId, scope: 'session', sessionId: f.created.sessionId, action: 'stop' })
    await wait(async () => (await f.projects.get('operation', request.operationId))?.value.phase === 'cancelled'); held.release(); await stopped
    expect(calls()).toEqual([])
    proofs.push({ id: 'restart-retains-durable-first-claim-no-replacement', originalInputId: before.value.inputId, originalClaim, afterClaim: after.value.inputClaim, ready })
  })
})
