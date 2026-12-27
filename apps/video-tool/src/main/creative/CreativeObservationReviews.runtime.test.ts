/** Production Main + real managed media/SQLite + embedded agent process.
 * Model tool choices come from a local deterministic protocol fixture. */
import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import type { AnimationApi } from '../../shared/animation/contracts'
import type { NativeContextEnvelopeV2 } from '../../shared/nativeTools/context'
import { NATIVE_TOOL_CONTRACT_VERSION } from '../../shared/nativeTools/contracts'
import type { MainCoreRuntime } from '../bootstrap/MainCoreRuntime'
import type { MainWorkflowRuntime } from '../bootstrap/MainWorkflowRuntime'
import { ChatTextService } from '../workbench/chatText/ChatTextService'
import { templateServiceTestFixture } from '../workbench/templates/templateServiceTestFixture'
import { CreativeExtensions } from './CreativeExtensions'
import { CreativeHarnessService } from './CreativeHarnessService'
import { createCreativeInputContext } from './CreativeInputContext'
import { creativeMediaWire } from './CreativeMediaWire'
import type { ObservationReviewOperationValue } from './CreativeObservationReviews'
import { CreativeProjectService } from './CreativeProjectService'
import { creativeFingerprint } from './CreativeStore'
import { createProductionBusinessPorts } from './tools/createProductionBusinessPorts'
import type { AgentModelBinding, AgentModelTransport } from './runtime/contracts'
// @ts-expect-error Reusable local model protocol fixture outside the app TS project.
import { startCreativeHarnessFixture } from '../../../../../scripts/creative-harness-fixture.mjs'
// @ts-expect-error Parse linked tool results produced by the official runtime.
import { creativeScenarioReplies } from '../../../../../scripts/creative-harness-e2e-scenario.mjs'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type SelectorInput = { body: Json; call(name: string, args: Json): Call }
type Expected = 'load' | 'observe' | 'complete' | 'foreign'
type Linked = { inputId: string; callId: string; observationId?: string; expected: Expected; receipt: Json }
type Program = { next: number; observationId?: string; pending?: { call: Call; observationId?: string; expected: Expected } }
const disposers: (() => unknown | Promise<unknown>)[] = []
const repoRoot = fileURLToPath(new URL('../../../../../', import.meta.url))
const outputRoot = path.join(repoRoot, 'output/creative-assistant-ux-2026-11-09/native-tools-2026-11-12/native/observation-review-runtime')
const asObject = (value: unknown): Json => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : {}
const clone = <T>(value: T): T => structuredClone(value)
afterEach(async () => { for (const close of disposers.splice(0).reverse()) await close() })

function envelope(body: Json): NativeContextEnvelopeV2 {
  const messages = (Array.isArray(body.messages) ? body.messages : Array.isArray(body.input) ? body.input : []) as Json[]
  for (const message of [...messages].reverse()) {
    if (message.role !== 'user') continue
    const content = typeof message.content === 'string' ? message.content : Array.isArray(message.content) ? message.content.map(part => String(asObject(part).text ?? '')).join('\n') : ''
    const line = content.split('\n').find(value => value.startsWith('{"fullManifest":'))
    if (line) return (JSON.parse(line) as { context: NativeContextEnvelopeV2 }).context
  }
  throw new Error('actual_native_context_envelope_missing')
}
async function poll(read: () => Promise<boolean>, label: string) {
  const started = Date.now()
  while (!await read()) {
    if (Date.now() - started > 90000) throw new Error(`observation_review_runtime_timeout:${label}`)
    await new Promise(resolve => setTimeout(resolve, 30))
  }
}

describe('observation evaluation through production Main and embedded agent', () => {
  it('binds actual message/input/runtime IDs, saves only sent original media evaluation, and refuses another owning session', async () => {
    const f = await templateServiceTestFixture()
    disposers.push(() => f.close({ preserveFiles: true }))
    const directory = path.join(outputRoot, path.basename(f.root)); await mkdir(directory, { recursive: true })
    const projects = new CreativeProjectService(f.store, f.data)
    const chatText = new ChatTextService({ store: f.store, chatExists: async id => (await f.data.read()).workspaceItems.some(item => item.id === id && item.kind === 'chat') })
    const animation = {} as AnimationApi
    const inputs = createCreativeInputContext({ projects, library: f.library, workflows: f.repository, chatText, animation,
      storyboard: async () => { throw new Error('unused_storyboard_path') }, director: async () => { throw new Error('unused_director_path') },
    })
    const extensions = new CreativeExtensions({ projects, root: path.join(f.root, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } })
    const linked: Linked[] = [], programs = new Map<string, Program>(), requests: Json[] = []
    const observationTools = ['native_observe', 'native_observation_review']
    let nativeObserveArgs: Json | undefined
    let originalObservationId: string | undefined
    const conclusion = 'The supplied bounded local image has a warm orange field. This is a deterministic model protocol evaluation text; neither motion nor sound was supplied.'
    const modelFixture = await startCreativeHarnessFixture({ outputDirectory: path.join(directory, 'model-protocol-fixture'), delayMs: 15, scenario: {
      steps: [], finalText: () => 'The actual supplied image observation has a saved scoped evaluation.',
      selectCalls: ({ body, call }: SelectorInput) => {
        const context = envelope(body), inputId = context.identity.inputId
        let program = programs.get(inputId)
        if (!program) { program = { next: 0 }; programs.set(inputId, program) }
        if (program.pending) {
          const pending = program.pending, receipt = (creativeScenarioReplies(body) as Map<string, Json>).get(pending.call.id)
          if (!receipt) throw new Error(`actual_observation_receipt_not_linked:${pending.call.id}`)
          linked.push({ inputId, callId: pending.call.id, ...(pending.observationId ? { observationId: pending.observationId } : {}), expected: pending.expected, receipt: clone(receipt) })
          if (pending.expected === 'foreign') expect(receipt).toMatchObject({ code: 'native_observation_not_sent', effect: 'none' })
          else if (pending.expected === 'load') {
            expect(receipt.state).toBe('read')
            expect(asObject(receipt.result).selectedToolNames).toEqual(expect.arrayContaining(observationTools))
          }
          else {
            expect(receipt.state ?? receipt.phase).toBe('completed'); expect(receipt.code).toBeUndefined()
            if (pending.expected === 'observe') {
              const actual = asObject(asObject(receipt.result).observation)
              expect(typeof actual.observationId).toBe('string')
              program.observationId = String(actual.observationId)
              if (context.identity.turnId === 'native-observation-primary') originalObservationId = program.observationId
            }
          }
          delete program.pending
        }
        const first = context.identity.turnId === 'native-observation-primary'
        if (first && program.next > 2 || !first && program.next > 3) return []
        let toolName: string, args: Json, expected: Expected, observationId: string | undefined
        if (program.next === 0) {
          toolName = 'native_load_modules'
          args = { modules: [], toolNames: observationTools }
          expected = 'load'
        }
        else if (program.next === 1) {
          if (!nativeObserveArgs) throw new Error('native_observe_original_arguments_missing')
          toolName = 'native_observe'; args = nativeObserveArgs; expected = 'observe'
        } else {
          if (!program.observationId || !originalObservationId) throw new Error('actual_tool_observation_identity_missing')
          observationId = !first && program.next === 2 ? originalObservationId : program.observationId
          expected = !first && program.next === 2 ? 'foreign' : 'complete'
          toolName = 'native_observation_review'; args = { observationId, conclusion }
        }
        program.next++
        const selected = call(toolName, args)
        program.pending = { call: selected, ...(observationId ? { observationId } : {}), expected }
        return [selected]
      },
    } }) as { origin: string; evidence: unknown[]; diagnostics: unknown; close(): Promise<void> }
    disposers.push(() => modelFixture.close())
    const binding: AgentModelBinding = { providerId: 'local-deterministic-protocol', modelId: 'observation-evaluation-fixture', protocol: 'chat_completions', toolCallingVerified: true, supportsImages: true, contextTokens: 64000, maxOutputTokens: 4096 }
    const transport: AgentModelTransport = async request => {
      requests.push({ body: clone(request.body), runtimeInput: clone(request.runtimeInput), observations: clone(await projects.list('observation')) })
      return fetch(`${modelFixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(request.body), signal: request.signal })
    }
    // Production bindings are lazy; this selected path enters only managed
    // Library native observation. Generation access remains a fail-if-called boundary.
    const core = { getVideoToolDataDir: () => f.dataDirectory, getVideoToolDataStore: () => f.data, readVideoToolData: () => f.data.readStrict(), getWorkbenchLibraryService: () => f.library, getWorkbenchLibrary: () => f.library } as unknown as MainCoreRuntime
    const workflows = { getWorkflowRepository: () => f.repository, getGenerationRuntimeHost: () => ({ queries: { requireRun: f.notCalled } }) } as unknown as MainWorkflowRuntime
    const service = new CreativeHarnessService({ projects, ports: createProductionBusinessPorts({ core, workflows, projects, chatText }), animation, extensions, directory: path.join(f.root, 'creative'), inputReferences: inputs.list, prepareInputContext: inputs.prepare,
      resolveModel: async () => ({ binding, configurationFingerprint: creativeFingerprint(binding), transport }),
      runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
    })
    disposers.push(() => service.close())
    disposers.push(() => writeFile(path.join(directory, 'raw-runtime-diagnostics.json'), JSON.stringify({ requests, linked, fixtureEvidence: modelFixture.evidence, fixtureDiagnostics: modelFixture.diagnostics }, null, 2)))
    await service.initialize()
    const settings = await service.settings()
    await service.request({ type: 'saveSettings', operationId: 'observation-runtime-settings', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-model', reviewPolicy: 'automatic' } })
    const created = await projects.createProject({ operationId: 'create-review-project', title: 'Model observation review', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
    const png = await sharp({ create: { width: 31, height: 19, channels: 3, background: { r: 210, g: 82, b: 36 } } }).png().toBuffer(), file = path.join(f.root, 'real-local-review-original.png')
    await writeFile(file, png)
    const imported = await f.library.importGranted({ operationId: 'import-review-original', target: { scope: { kind: 'local' }, folderId: null } }, [{ kind: 'path', path: file }])
    if (!imported) throw new Error('local_original_import_missing')
    await poll(async () => (await f.library.imports()).find(batch => batch.id === imported.id)?.state === 'completed', 'actual local library import')
    const entryId = (await f.library.batches.get(imported.id)).items[0]!.entryId!
    const reference = (await inputs.list(created.projectId)).find(item => item.kind === 'library_entry' && item.id === entryId)!
    expect(reference).toBeDefined()
    // Test setup installs the existing Main project permission row. The App's
    // linkObject entry belongs to CreativeMainComposition, not Harness.request.
    await projects.commit('link-native-observation-original', { projectId: created.projectId, entryId }, [{ kind: 'link', id: `review-original-link-${entryId}`, projectId: created.projectId, expectedRevision: 0, value: { objectKind: 'library_entry', objectId: entryId, relation: 'reference', access: 'read', createdBySessionId: created.sessionId } }], null)
    nativeObserveArgs = { source: { kind: 'library_entry', id: reference.id, parentId: reference.placementId, revision: reference.revision }, expectedEntryRevision: reference.revision, expectedPlacementRevision: reference.placementRevision, expectedContentHash: createHash('sha256').update(png).digest('hex'), method: 'original' }
    const completed = (turnId: string) => poll(async () => {
      const row = await projects.get('operation', turnId)
      if (['failed_before_submit', 'reconciliation_required', 'cancelled'].includes(String(row?.value.phase))) throw new Error(`actual_input_failed:${turnId}:${JSON.stringify(row?.value)}`)
      return row?.value.phase === 'completed'
    }, turnId)
    await service.request({ type: 'send', operationId: 'native-observation-primary', sessionId: created.sessionId, text: 'Observe this actual local image and save your concrete evaluation.', context: [reference] })
    await completed('native-observation-primary')
    const second = await projects.createSession({ operationId: 'create-other-review-session', projectId: created.projectId, title: 'Another actual owning conversation' }) as { sessionId: string }
    await service.request({ type: 'send', operationId: 'native-observation-other-session', sessionId: second.sessionId, text: 'Independently observe this same original image in this conversation.', context: [reference] })
    await completed('native-observation-other-session')
    expect(linked.map(item => item.expected)).toEqual(['load', 'observe', 'complete', 'load', 'observe', 'foreign', 'complete'])
    const journals = (await projects.list('operation', created.projectId)).filter(row => row.value.tool === 'native_observation_review')
    expect(journals).toHaveLength(3)
    const rejected = journals.filter(row => row.value.phase === 'rejected')
    expect(rejected).toHaveLength(1)
    expect(rejected[0]).toMatchObject({ value: { phase: 'rejected', rejectionCode: 'native_observation_not_sent', outcome: 'not_executed', scope: { projectId: created.projectId, sessionId: second.sessionId, operationId: rejected[0]!.id } } })
    const completedJournals = journals.filter(row => row.value.phase === 'completed')
    expect(completedJournals).toHaveLength(2)
    const operations: CreativeRecordOperation[] = []
    for (const candidate of completedJournals) {
      const actual = await projects.get<ObservationReviewOperationValue>('operation', candidate.id)
      if (!actual || actual.value.kind !== 'native_observation_review') throw new Error('actual_review_operation_missing')
      operations.push(actual)
    }
    expect(operations).toHaveLength(2)
    for (const operation of operations) {
      const { identity, scope, receipt, args } = operation.value
      const input = await projects.get('operation', identity.inputOperationId)
      const observation = await projects.get('observation', args.observationId)
      expect(identity.runtimeSessionId).toBe(input?.value.runtimeSessionId)
      expect(identity.inputId).toBe(input?.value.inputId)
      expect(identity.rootTurnId).toBe(input?.id)
      expect(observation?.value).toMatchObject({ sessionId: scope.sessionId, inputId: identity.inputId, sourceHash: createHash('sha256').update(png).digest('hex'), state: 'submitted_to_transport', conclusion: { messageId: identity.runtimeMessageId, observationOperationId: operation.id, text: conclusion, actor: 'model' } })
      expect(observation?.id.startsWith('observation-tool-')).toBe(true)
      expect(observation?.value).toMatchObject({ method: 'original', mediaKind: 'image', sourceRef: { kind: 'library_entry', id: reference.id } })
      expect((input?.value.contextEnvelope as NativeContextEnvelopeV2).dispatch?.observations.items).toEqual([])
      const exactWire = requests.filter(request => asObject(request.runtimeInput).inputId === identity.inputId).flatMap(request => creativeMediaWire(request.body))
      expect(observation?.value.partHashes).toHaveLength(1)
      expect((observation?.value.partHashes as string[]).every(hash => exactWire.some(media => media.sha256 === hash))).toBe(true)
      expect(receipt).toMatchObject({ operationId: operation.id, effect: 'committed', execution: 'succeeded', delivery: 'not_required' })
    }
    expect(f.notCalled).not.toHaveBeenCalled()
    await writeFile(path.join(directory, 'actual-model-review-journal.json'), JSON.stringify({ status: 'Passed', boundary: 'production Main/Harness/native managed Library/SQLite and embedded agent; deterministic local model protocol choices only', realModelAutonomousPlanning: 'Unrun', realMediaSupplier: 'Unrun', packagedUi: 'Unrun', contractVersion: NATIVE_TOOL_CONTRACT_VERSION, database: f.databasePath, sourceReference: reference, operations, linked, observations: await projects.list('observation', created.projectId), requests, fixtureEvidence: modelFixture.evidence, fixtureDiagnostics: modelFixture.diagnostics }, null, 2))
  }, 240000)
})

type CreativeRecordOperation = import('../../shared/creative/contracts').CreativeRecord<ObservationReviewOperationValue>
