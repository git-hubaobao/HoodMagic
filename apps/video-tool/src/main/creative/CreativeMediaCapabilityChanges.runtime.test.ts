import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { CreativeInputReference } from '../../shared/creative/contracts'
import type { NativeContextEnvelopeV2 } from '../../shared/nativeTools/context'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { createCreativeInputContext } from './CreativeInputContext'
import { creativeMediaWire } from './CreativeMediaWire'
import { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import type { AgentModelBinding, AgentModelTransport } from './runtime/contracts'
import { OPENCODE_VERSION } from './runtime/contracts'
// @ts-expect-error Reusable local model protocol fixture is outside the application TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'

type Json = Record<string, unknown>
type Prepared = { files: { url: string }[]; observations: Record<string, unknown>[]; text: string }
type Request = { body: Json; binding: AgentModelBinding; runtimeInput?: { sessionId: string; inputId: string }; envelope: NativeContextEnvelopeV2; wire: ReturnType<typeof creativeMediaWire>; observations: readonly unknown[] }
const cleanup: (() => void | Promise<unknown>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close() })
const out = path.resolve('../../output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/d08-capability-changes')
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const boundary = { deterministicNativeMain: 'Passed', autonomousRealModel: 'Unrun', realMediaSupplier: 'Unrun', productionElectronMain: 'Unrun', packagedUi: 'Unrun', details: 'Actual production Harness/public send and updateSession APIs, SQLite, native Library import and production input media reader, official pinned OpenCode runtime, Main gateway and deterministic local model protocol fixture. Explicit preparation/transport barriers and Main-resolved capability changes are controlled. No Electron GUI, supplier, cloud, OAuth, paid model or other application profile. Isolated fixture profiles and ephemeral localhost ports; only owned processes are closed.' } as const
function deferred() { let release!: () => void; const promise = new Promise<void>(resolve => { release = resolve }); return { promise, release } }
async function poll(check: () => Promise<boolean>, label: string) {
  await vi.waitFor(async () => { expect(await check(), label).toBe(true) }, { timeout: 90000, interval: 30 })
}
function envelope(body: Json): NativeContextEnvelopeV2 {
  const messages = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []) as Json[]
  for (const message of [...messages].reverse()) {
    if (message.role !== 'user') continue
    const text = typeof message.content === 'string' ? message.content : Array.isArray(message.content) ? message.content.map(part => String((part as Json).text ?? '')).join('\n') : ''
    const line = text.split('\n').find(value => value.startsWith('{"fullManifest":'))
    if (line) return (JSON.parse(line) as { context: NativeContextEnvelopeV2 }).context
  }
  throw new Error('test_d08_real_prompt_envelope_missing')
}
async function fixture(options: { prepare?(value: Prepared, binding: AgentModelBinding): Promise<void>; transport?(request: Request): Promise<void> } = {}) {
  await mkdir(out, { recursive: true })
  const f = await templateServiceTestFixture(); cleanup.push(() => f.close({ preserveFiles: true }))
  const projects = new CreativeProjectService(f.store, f.data), chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.readStrict()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
  const inputs = createCreativeInputContext({ projects, library: f.library, workflows: f.repository, chatText, animation: {} as AnimationApi, storyboard: f.notCalled, director: f.notCalled })
  const requests: Request[] = [], preparations: { modelId: string; supportsImages: boolean; sourceHashes: unknown[]; partHashes: string[]; text: string }[] = []
  const local = await startCreativeHarnessFixture({ delayMs: 10, outputDirectory: path.join(out, path.basename(f.root), 'model-fixture'), scenario: { selectCalls: () => [], finalText: ({ body }: { body: Json }) => {
    const context = envelope(body), images = creativeMediaWire(body)
    return `TEST_D08_${images.length ? 'ACTUAL_IMAGE_BYTES' : 'NO_IMAGE_RECEIVED'} input=${context.identity.inputId} model=${context.admission.model.modelId} parts=${images.length}`
  } } }) as { origin: string; evidence: unknown[]; diagnostics: unknown; close(): Promise<void> }
  cleanup.push(() => local.close())
  const transport: AgentModelTransport = async request => {
    const value: Request = { body: structuredClone(request.body) as Json, binding: structuredClone(request.binding), ...(request.runtimeInput ? { runtimeInput: structuredClone(request.runtimeInput) } : {}), envelope: envelope(request.body as Json), wire: creativeMediaWire(request.body), observations: structuredClone(await projects.list('observation')) }
    requests.push(value); await options.transport?.(value)
    return fetch(`${local.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body), signal: request.signal })
  }
  let visionCapability = true
  const service = new CreativeHarnessService({ projects, directory: path.join(f.root, 'creative-d08'), ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: path.join(f.root, 'test-d08-extensions'), credentials: { get: async () => undefined, set: f.notCalled, delete: f.notCalled } }),
    inputReferences: inputs.list, prepareInputContext: inputs.prepare,
    prepareInputMedia: async (projectId, refs, binding) => {
      const prepared = await inputs.media(projectId, refs, binding)
      preparations.push({ modelId: binding.modelId, supportsImages: binding.supportsImages === true, sourceHashes: prepared.observations.map(item => item.sourceHash), partHashes: prepared.files.map(file => sha(Buffer.from(file.url.split(',')[1]!, 'base64'))), text: prepared.text })
      await options.prepare?.(prepared, binding); return prepared
    },
    listModels: async () => ['test-vision-model', 'test-text-model'].map(modelConfigId => ({ modelConfigId, label: modelConfigId, providerLabel: 'test-local-protocol-fixture', state: 'ready' as const })),
    resolveModel: async settings => {
      const modelId = settings.modelId || 'test-vision-model'
      const binding: AgentModelBinding = { providerId: 'test-d08-local-fixture', modelId, protocol: 'chat_completions', toolCallingVerified: true, supportsImages: modelId === 'test-vision-model' && visionCapability, maxOutputTokens: 4096, contextTokens: 64000 }
      return { binding, configurationFingerprint: creativeFingerprint(binding), transport }
    }, runtimeExecutable: async () => process.env.HOODMAGIC_OPENCODE_EXE!, runtimeCheck: async () => ({ installed: true, state: 'ready', version: OPENCODE_VERSION }),
  }); cleanup.push(() => service.close())
  await service.initialize()
  const settings = await service.settings(); await service.request({ type: 'saveSettings', operationId: 'test-d08-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'test-vision-model', reviewPolicy: 'automatic' } })
  const raw = await projects.createProject({ operationId: 'test-d08-project', title: 'Media capability identity', creationMode: 'mixed' }) as { projectId: string; sessionId: string }, created = { projectId: raw.projectId, sessionId: raw.sessionId }
  const bytes = await sharp({ create: { width: 36, height: 28, channels: 4, background: '#1548bc' } }).png().toBuffer(), filePath = path.join(f.root, 'test-native-original.png'); await writeFile(filePath, bytes)
  f.picker(filePath)
  const imported = await f.library.importNative({ operationId: 'test-d08-native-import', target: { scope: { kind: 'local' }, folderId: null }, source: { kind: 'native_picker' } })
  if (!imported) throw new Error('test_d08_import_missing')
  await poll(async () => (await f.library.batches.get(imported.id)).state === 'completed', 'real native image import')
  const entryId = (await f.library.batches.get(imported.id)).items[0]!.entryId!, reference = (await inputs.list(created.projectId)).find(ref => ref.id === entryId)!
  expect(reference).toMatchObject({ kind: 'library_entry', contentKind: 'image', revision: expect.any(Number), placementRevision: expect.any(Number) })
  const send = (id: string, refs: readonly CreativeInputReference[] = [reference]) => service.request({ type: 'send', operationId: id, sessionId: created.sessionId, text: `Discuss the supplied material for ${id}. State accurately whether this input received image content.`, context: refs })
  const completed = (id: string) => poll(async () => {
    const op = await projects.get('operation', id)
    if (['failed_before_submit', 'reconciliation_required', 'cancelled'].includes(String(op?.value.phase))) throw new Error(`test_d08_unexpected_terminal:${id}:${JSON.stringify(op?.value)}`)
    return op?.value.phase === 'completed'
  }, `completed ${id}`)
  const selectText = async () => { const session = await projects.session(created.sessionId); await service.request({ type: 'updateSession', operationId: 'test-d08-select-text', sessionId: session.id, expectedRevision: session.revision, modelId: 'test-text-model' }) }
  const observe = () => projects.list('observation', created.projectId)
  const save = async (name: string, status: 'Passed' | 'Failed', details: unknown) => {
    await writeFile(path.join(out, `${name}.json`), JSON.stringify({ status, boundary, contractVersion: NATIVE_TOOL_CONTRACT_VERSION, runtimeVersion: OPENCODE_VERSION, profileDirectory: f.root, databasePath: f.databasePath, created, original: { reference, sha256: sha(bytes) }, details, preparations, requests, observations: await observe(), operations: await projects.list('operation', created.projectId), fixtureRequests: local.evidence, fixtureDiagnostics: local.diagnostics }, null, 2))
  }
  return { f, projects, service, inputs, created, reference, originalHash: sha(bytes), requests, preparations, send, completed, selectText, observe, save, setVisionCapability: (value: boolean) => { visionCapability = value } }
}
type Fixture = Awaited<ReturnType<typeof fixture>>
async function checked(name: string, options: Parameters<typeof fixture>[0], action: (f: Fixture) => Promise<unknown>) {
  const f = await fixture(options)
  try { const details = await action(f); expect(f.f.notCalled).not.toHaveBeenCalled(); await f.save(name, 'Passed', details) }
  catch (error) { await f.save(`${name}-failure-${Date.now()}`, 'Failed', { error: String(error), stack: error instanceof Error ? error.stack : undefined }); throw error }
}
function inputRequests(f: Fixture, inputId: unknown) { return f.requests.filter(request => request.runtimeInput?.inputId === inputId) }
async function assertTextOnly(f: Fixture, operationId: string) {
  const op = (await f.projects.get('operation', operationId))!, sent = inputRequests(f, op.value.inputId)
  expect(sent.length).toBeGreaterThan(0)
  for (const request of sent) {
    expect(request.binding).toMatchObject({ modelId: 'test-text-model', supportsImages: false }); expect(request.wire).toEqual([])
    expect(request.envelope.identity).toMatchObject({ sessionId: f.created.sessionId, turnId: operationId, inputId: op.value.inputId })
    expect(request.envelope.admission.model).toMatchObject({ modelConfigId: 'test-text-model', modelId: 'test-text-model' })
    expect(request.runtimeInput?.sessionId).toBe(request.envelope.dispatch!.runtimeSessionId)
  }
  expect((await f.observe()).filter(row => row.value.inputId === op.value.inputId)).toEqual([])
  expect((await f.projects.session(f.created.sessionId)).value.messages.some(message => message.turnId === operationId && message.role === 'assistant' && message.text.includes('TEST_D08_NO_IMAGE_RECEIVED'))).toBe(true)
  return op
}

describe.skipIf(!process.env.HOODMAGIC_OPENCODE_EXE)('D08 dynamic visual capability through actual Harness and official runtime', () => {
  it('changes one conversation from a visual model to a text-only model without lending old observations or image parts to the new input', async () => checked('same-session-vision-to-text', {}, async f => {
    await f.send('test-d08-visual-first'); await f.completed('test-d08-visual-first')
    const first = (await f.projects.get('operation', 'test-d08-visual-first'))!, observed = await f.observe(), firstWire = inputRequests(f, first.value.inputId)
    expect(observed).toHaveLength(1); expect(observed[0]!.value).toMatchObject({ inputId: first.value.inputId, modelId: 'test-vision-model', transportModelId: 'test-vision-model', sourceHash: f.originalHash, state: 'submitted_to_transport' })
    expect(firstWire.every(request => request.binding.supportsImages && request.wire.length === 1)).toBe(true)
    expect(firstWire[0]!.wire.map(media => media.sha256)).toEqual(observed[0]!.value.partHashes)
    await f.selectText(); await f.send('test-d08-text-next'); await f.completed('test-d08-text-next')
    const next = await assertTextOnly(f, 'test-d08-text-next')
    expect(next.value.runtimeKey).not.toBe(first.value.runtimeKey); expect(next.value.runtimeSessionId).not.toBe(first.value.runtimeSessionId)
    expect(await f.observe()).toEqual(observed)
    return { firstInputId: first.value.inputId, nextInputId: next.value.inputId, firstModel: 'test-vision-model', nextModel: 'test-text-model', firstRuntimeSessionId: first.value.runtimeSessionId, nextRuntimeSessionId: next.value.runtimeSessionId, oldObservationUnchanged: true, newInputImages: 0, newInputObservations: 0 }
  }), 150000)

  it('keeps a late prepared image with its original frozen input/model while the same conversation queues a text-only input', async () => {
    const held = deferred(); let entered = false
    try { await checked('late-preparation-frozen-input', { prepare: async (value, binding) => { if (binding.modelId === 'test-vision-model' && value.files.length && !entered) { entered = true; await held.promise } } }, async f => {
      await f.send('test-d08-held-visual'); await poll(async () => entered, 'production image prepared but not dispatched')
      const first = (await f.projects.get('operation', 'test-d08-held-visual'))!
      expect(first.value).toMatchObject({ phase: 'queued', frozenInput: { modelConfigId: 'test-vision-model', nativeModelBinding: { supportsImages: true } } })
      expect(inputRequests(f, first.value.inputId)).toEqual([]); expect(await f.observe()).toEqual([])
      await f.selectText(); await f.send('test-d08-queued-text')
      const queued = (await f.projects.get('operation', 'test-d08-queued-text'))!
      expect(queued.value).toMatchObject({ phase: 'queued', frozenInput: { modelConfigId: 'test-text-model', nativeModelBinding: { supportsImages: false } } })
      expect(inputRequests(f, queued.value.inputId)).toEqual([])
      held.release(); await f.completed(first.id); await f.completed(queued.id)
      const visualWire = inputRequests(f, first.value.inputId)
      expect(visualWire.length).toBeGreaterThan(0)
      for (const request of visualWire) { expect(request.binding).toMatchObject({ modelId: 'test-vision-model', supportsImages: true }); expect(request.wire).toHaveLength(1); expect(request.envelope.identity).toMatchObject({ turnId: first.id, inputId: first.value.inputId }); expect(request.envelope.admission.model.modelId).toBe('test-vision-model') }
      const observation = (await f.observe())[0]!
      expect(await f.observe()).toHaveLength(1); expect(observation.value).toMatchObject({ inputId: first.value.inputId, sessionId: f.created.sessionId, modelId: 'test-vision-model', transportModelId: 'test-vision-model', sourceHash: f.originalHash, state: 'submitted_to_transport', partHashes: visualWire[0]!.wire.map(media => media.sha256) })
      await assertTextOnly(f, queued.id)
      return { preparationWasHeldBeforeDispatch: true, frozenVisualInputId: first.value.inputId, textOnlyQueuedInputId: queued.value.inputId, lateObservationId: observation.id, lateObservationOwner: first.value.inputId, textOnlyImages: 0, textOnlyObservations: 0 }
    }) } finally { held.release() }
  }, 150000)

  it('rejects an already queued image input when the same model configuration loses vision before dispatch, and requires a fresh input', async () => {
    const held = deferred(); let blockerEntered = false
    try { await checked('same-config-capability-changed', { transport: async request => { if (request.envelope.identity.turnId === 'test-d08-blocker') { blockerEntered = true; await held.promise } } }, async f => {
      await f.send('test-d08-blocker', []); await poll(async () => blockerEntered, 'blocker holds real model transport')
      await f.send('test-d08-stale-capability')
      const old = (await f.projects.get('operation', 'test-d08-stale-capability'))!
      expect(old.value).toMatchObject({ phase: 'queued', frozenInput: { modelConfigId: 'test-vision-model', nativeModelBinding: { supportsImages: true } } })
      f.setVisionCapability(false); held.release(); await f.completed('test-d08-blocker')
      await poll(async () => (await f.projects.get('operation', old.id))?.value.phase === 'failed_before_submit', 'changed frozen configuration refused before model dispatch')
      const rejected = (await f.projects.get('operation', old.id))!
      expect(rejected.value.inputId).toBe(old.value.inputId); expect(rejected.value.frozenInput).toEqual(old.value.frozenInput)
      expect(inputRequests(f, old.value.inputId)).toEqual([]); expect((await f.observe()).filter(row => row.value.inputId === old.value.inputId)).toEqual([])
      expect(await f.service.gates.list(f.created.projectId)).toEqual([])
      await f.send('test-d08-fresh-same-config'); await f.completed('test-d08-fresh-same-config')
      const fresh = (await f.projects.get('operation', 'test-d08-fresh-same-config'))!, freshWire = inputRequests(f, fresh.value.inputId)
      expect(fresh.value).toMatchObject({ frozenInput: { modelConfigId: 'test-vision-model', nativeModelBinding: { supportsImages: false } } })
      expect((fresh.value.frozenInput as Json).configurationFingerprint).not.toBe((old.value.frozenInput as Json).configurationFingerprint)
      expect(freshWire.length).toBeGreaterThan(0); expect(freshWire.every(request => request.binding.supportsImages === false && request.wire.length === 0)).toBe(true)
      expect(await f.observe()).toEqual([])
      return { rejectedOriginalInputId: old.value.inputId, rejection: rejected.value.error, originalFrozenConfigurationPreserved: true, rejectedInputUpstreamRequests: 0, freshInputId: fresh.value.inputId, freshSameConfigImages: 0, noBorrowedObservation: true }
    }) } finally { held.release() }
  }, 150000)
})
