/** Test-only process host. Production Harness owns all model/tool execution. */
import { createHash } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { AnimationApi } from '../../../../shared/animation/contracts'
import { SqliteGenerationRepository } from '../../../features/generation/sqlite/SqliteGenerationRepository'
import { VideoToolDataStore } from '../../../videoToolDataStore'
import { CreativeProjectService } from '../../CreativeProjectService'
import { CreativeExtensions } from '../../CreativeExtensions'
import { CreativeHarnessService } from '../../CreativeHarnessService'
import { CreativeEffectGateService } from '../../CreativeEffectGate'
import { creativeRuntimeProgressPort } from '../../CreativeRuntimeProgressStore'
import { creativeFingerprint } from '../../CreativeStore'
import type { OpenCodeRuntimeAdapter } from '../OpenCodeRuntimeAdapter'
import { RUNTIME_NO_PROGRESS_CORRECTION } from '../RuntimeToolLoopGuard'
import { OPENCODE_WINDOWS_EXE_SHA256, type RuntimeProgressState } from '../contracts'

type Json = Record<string, unknown>
type Call = { id: string; function: { name: string; arguments: string } }
type Context = { runtime: OpenCodeRuntimeAdapter; runtimeKey: string }
type Fixture = { origin: string; diagnostics: { firstError: unknown }; evidence: Json[]; close(): Promise<void> }
type Identity = { projectId: string; sessionId: string; inputOperationId: string; runtimeSessionId: string; runtimeKey: string; inputId: string }
type Boundary = 'before-correction-commit' | 'after-correction-commit' | 'before-stop-proof-commit' | 'after-stop-proof-commit'
const originalTurn = 'official-crash-original-user-turn'
const title = 'Original editable native result', text = 'This one real Main-created native document must survive the official runtime crash unchanged.'
const binding = { providerId: 'authorized-local-crash-fixture', modelId: 'fixture-agent', protocol: 'chat_completions' as const, toolCallingVerified: true, maxOutputTokens: 4096, contextTokens: 128000 }
const fingerprint = 'official-runtime-crash-same-main-model-binding'
const pause = (milliseconds: number) => new Promise(done => setTimeout(done, milliseconds))
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw Error(message) }

async function main() {
  const [mode, directory, output, repo, executable, rawBoundary] = process.argv.slice(2)
  assert(mode === 'run' || mode === 'recover', 'official_crash_mode_invalid')
  assert(directory && output && repo && executable && rawBoundary, 'official_crash_arguments_missing')
  const boundary = rawBoundary as Boundary
  assert(['before-correction-commit', 'after-correction-commit', 'before-stop-proof-commit', 'after-stop-proof-commit'].includes(boundary), 'official_crash_boundary_invalid')
  assert(createHash('sha256').update(await readFile(executable)).digest('hex') === OPENCODE_WINDOWS_EXE_SHA256, 'official_crash_executable_hash_mismatch')
  const database = join(directory, 'generation.sqlite'), dataFile = join(directory, 'data.json')
  const repository = new SqliteGenerationRepository(database), data = new VideoToolDataStore(dataFile)
  await data.read()
  const projects = new CreativeProjectService(repository, data)
  const requests: Json[] = [], linked: Json[] = []
  let fixture: Fixture | undefined, pending: { callId: string; tool: string; args: Json } | undefined, step = 0, documentId = '', revision = 0, service!: CreativeHarnessService
  const context = async (): Promise<Context> => {
    const owned = service as unknown as { runtimes: Map<string, Promise<Context>> }
    const values = await Promise.all([...owned.runtimes.values()])
    assert(values.length === 1, 'official_crash_expected_one_owned_runtime')
    return values[0]!
  }
  const makeService = () => new CreativeHarnessService({ projects, directory: join(directory, 'creative'), ports: {}, animation: {} as AnimationApi,
    extensions: new CreativeExtensions({ projects, root: join(directory, 'extensions'), credentials: { get: async () => undefined, set: async () => {}, delete: async () => {} } }),
    runtimeExecutable: async () => executable, runtimeCheck: async () => ({ installed: true, state: 'ready', version: '1.19.5' }),
    resolveModel: async () => ({ binding, configurationFingerprint: fingerprint, transport: async ({ body, signal, runtimeInput }) => {
      const record = { index: requests.length + 1, body: structuredClone(body), runtimeInput, corrected: JSON.stringify(body).includes(RUNTIME_NO_PROGRESS_CORRECTION), requestSha256: createHash('sha256').update(JSON.stringify(body)).digest('hex'), submittedAt: new Date().toISOString() } as Json
      requests.push(record)
      if (mode === 'recover') throw Error('official_crash_restart_must_not_resubmit_original_model_input')
      assert(fixture, 'official_crash_fixture_missing')
      const response = await fetch(`${fixture.origin}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal })
      record.responseStatus = response.status; record.responseHeadersAt = new Date().toISOString()
      return response
    } }),
  })

  if (mode === 'recover') {
    const saved = JSON.parse(await readFile(join(output, 'boundary-before-process-kill.json'), 'utf8')) as { identity: Identity; snapshot: Json; runtime: { profileDirectory: string; pid: number }; candidateState?: RuntimeProgressState }
    const identity = saved.identity, operationsBeforeStartup = await projects.list('operation', identity.projectId)
    const budgetBefore = await projects.get('operation', `goal-progress:${identity.inputOperationId}`), documentsBefore = await projects.list('document', identity.projectId)
    service = makeService()
    let result: Json | undefined
    try {
      await service.initialize()
      // This is the production owning-runtime factory and the original binding.
      // It starts a fresh official process on precisely the existing profile.
      const owner = service as unknown as { runtime(projectId: string, sessionId: string): Promise<Context> }
      const current = await owner.runtime(identity.projectId, identity.sessionId)
      assert(current.runtimeKey === identity.runtimeKey, 'official_crash_recovery_changed_runtime_binding')
      const sessions = await current.runtime.listSessions(), messages = await current.runtime.messages(identity.runtimeSessionId)
      assert(sessions.some(item => item.id === identity.runtimeSessionId), 'official_crash_original_runtime_session_missing')
      assert(messages.some(message => message.role === 'user' && message.id === identity.inputId), 'official_crash_original_runtime_input_missing')
      const child = (current.runtime as unknown as { child?: ChildProcess; options: { profileDirectory: string } }).child
      const options = (current.runtime as unknown as { options: { profileDirectory: string } }).options
      assert(child?.pid && child.pid !== saved.runtime.pid, 'official_crash_fresh_official_process_missing')
      assert(options.profileDirectory === saved.runtime.profileDirectory, 'official_crash_recovery_changed_profile')
      const port = creativeRuntimeProgressPort({ projects, gates: new CreativeEffectGateService(projects), projectId: identity.projectId, runtimeKey: identity.runtimeKey, serialize: async <T>(_id: string, run: () => Promise<T>) => run(), pendingMedia: async () => false })
      const restored = await port.restore!(identity.runtimeSessionId, identity.inputId)
      // Exercise official adapter duplicate-original-input admission. The actual
      // persisted user message must turn it into readback, never another prompt.
      const duplicateReadback = await current.runtime.send(identity.runtimeSessionId, 'This original identity already exists; return its saved messages only.', identity.inputId)
      assert(duplicateReadback.some(message => message.id === identity.inputId), 'official_crash_duplicate_identity_readback_missing')
      await pause(350)
      const afterBudget = await projects.get('operation', `goal-progress:${identity.inputOperationId}`), afterDocuments = await projects.list('document', identity.projectId)
      assert(creativeFingerprint(afterBudget) === creativeFingerprint(budgetBefore), 'official_crash_restart_reset_root_budget')
      assert(creativeFingerprint(afterDocuments) === creativeFingerprint(documentsBefore), 'official_crash_restart_changed_or_recreated_native_document')
      assert(requests.length === 0, 'official_crash_restart_issued_model_request')
      result = { status: 'Passed', boundary, identity, pid: process.pid, runtime: { pid: child.pid, profileDirectory: options.profileDirectory, diagnostics: current.runtime.diagnostics, health: await current.runtime.health() }, sessions, messages, duplicateReadback, restored, operationsBeforeStartup, budgetBefore, afterBudget, documentsBefore, afterDocuments, afterInput: await projects.get('operation', identity.inputOperationId), gates: await service.gates.list(identity.projectId), operationsAfterReadback: await projects.list('operation', identity.projectId), sessionAfter: await projects.session(identity.sessionId), modelRequestsAfterRestart: requests, semanticBudgetReset: false, automaticResubmissions: 0, explicitOriginalIdentityAdmissionWasReadOnly: true }
      await writeFile(join(output, 'actual-official-restart-readback.json'), JSON.stringify(result, null, 2), { flag: 'wx' })
    } finally { await service.close(); repository.close() }
    process.send?.({ type: 'official_crash_recovered', status: result?.status, boundary, pid: process.pid })
    process.disconnect?.()
    return
  }

  // Dynamic imports keep the existing CLI fixture's import.meta boundary at its
  // original file; bundling it would accidentally activate its CLI entry point.
  const fixtureModule = await import(pathToFileURL(join(repo, 'scripts/creative-harness-fixture.mjs')).href) as { startCreativeHarnessFixture(input: unknown): Promise<Fixture> }
  const scenarioModule = await import(pathToFileURL(join(repo, 'scripts/creative-harness-e2e-scenario.mjs')).href) as { creativeScenarioReplies(body: Json): Map<string, Json> }
  fixture = await fixtureModule.startCreativeHarnessFixture({ delayMs: 0, outputDirectory: join(output, 'actual-model-protocol'), scenario: { steps: [], selectCalls: ({ body, call }: { body: Json; call(name: string, args: Json): Call }) => {
    if (pending) {
      const receipt = scenarioModule.creativeScenarioReplies(body).get(pending.callId)
      assert(receipt && !receipt.error, `official_crash_actual_tool_receipt_invalid:${JSON.stringify({ pending, receipt })}`)
      linked.push({ ...pending, receipt: structuredClone(receipt) })
      if (pending.tool === 'project_document') { const result = receipt.result as { documentId: string; revision: number }; documentId = result.documentId; revision = result.revision }
      pending = undefined
    }
    const index = step++
    assert(index < 12, 'official_crash_model_steps_exceeded_expected_bound')
    const emit = (tool: string, args: Json) => { const selected = call(tool, args); selected.function.arguments = JSON.stringify({ input: args }); pending = { callId: selected.id, tool, args }; return [selected] }
    if (index === 0) return emit('native_load_modules', { modules: [], toolNames: ['project_document', 'project_context_read'] })
    if (index === 1) return emit('project_document', { expectedRevision: 0, title, text })
    return emit('project_context_read', { collection: 'documents', objectId: documentId, field: 'text', expectedRevision: revision })
  } } })
  const created = await projects.createProject({ operationId: 'official-crash-create-project', title: 'Official runtime owned process crash', creationMode: 'mixed' }) as { projectId: string; sessionId: string }
  service = makeService()
  const settings = await service.settings()
  await service.request({ type: 'saveSettings', operationId: 'official-crash-select-existing-local-model', expectedRevision: settings.revision, settings: { ...settings.settings, modelId: 'fixture-agent', reviewPolicy: 'automatic' } })
  await service.initialize()
  const commit = projects.commit.bind(projects)
  let intercepted = false
  projects.commit = async (...args) => {
    const progressMutation = args[2].find(mutation => mutation.kind === 'operation' && mutation.value.kind === 'runtime_progress')
    const candidateState = progressMutation?.value.state as RuntimeProgressState | undefined
    const stopMutation = args[2].find(mutation => mutation.kind === 'operation' && mutation.value.kind === 'runtime_known_stop')
    const selected = !intercepted && (boundary.includes('stop-proof') ? !!stopMutation : !!candidateState?.correction?.transportedAt)
    if (!selected) return commit(...args)
    intercepted = true
    if (boundary.startsWith('after-')) await commit(...args)
    // Require the correction to have reached the real loopback model endpoint,
    // not merely a generated string or a callback waiting on a local budget.
    const began = Date.now()
    while (!requests.some(request => request.corrected && request.responseHeadersAt && fixture!.evidence.some(record => record.requestSha256 === request.requestSha256))) {
      if (Date.now() - began > 3000) throw Error('official_crash_correction_wire_not_confirmed')
      await pause(5)
    }
    const active = await context(), runtimeOwned = active.runtime as unknown as { child?: ChildProcess; options: { profileDirectory: string; executablePath: string } }
    assert(runtimeOwned.child?.pid && runtimeOwned.child.exitCode === null, 'official_crash_owned_runtime_not_running_at_boundary')
    const original = await projects.get('operation', originalTurn)
    assert(original, 'official_crash_main_original_input_missing')
    const identity: Identity = { ...created, inputOperationId: originalTurn, inputId: String(original.value.inputId), runtimeSessionId: String(original.value.runtimeSessionId), runtimeKey: String(original.value.runtimeKey) }
    const snapshot = { input: original, progress: await projects.get('operation', progressMutation?.id ?? `runtime-progress:${creativeFingerprint({ runtimeKey: identity.runtimeKey, sessionId: identity.runtimeSessionId, inputId: identity.inputId })}`), rootBudget: await projects.get('operation', `goal-progress:${originalTurn}`), documents: await projects.list('document', created.projectId), session: await projects.session(created.sessionId), gates: await service.gates.list(created.projectId), operations: await projects.list('operation', created.projectId) }
    const payload = { status: 'Passed', boundary, where: boundary.startsWith('after-') ? 'after-production-sqlite-commit-before-ack' : 'before-production-sqlite-commit', pid: process.pid, identity, database, dataFile, runtime: { pid: runtimeOwned.child.pid, executablePath: runtimeOwned.options.executablePath, profileDirectory: runtimeOwned.options.profileDirectory, diagnostics: active.runtime.diagnostics, executableSha256: OPENCODE_WINDOWS_EXE_SHA256 }, candidateState, candidateStopProof: stopMutation?.value.proof, interceptedCommitId: args[0], snapshot, requests, linked, fixtureDiagnostics: fixture.diagnostics, fixtureEvidence: fixture.evidence, domainCreates: linked.filter(row => row.tool === 'project_document').length, realGenerations: 0, gracefulCloseCalled: false }
    await writeFile(join(output, 'boundary-before-process-kill.json'), JSON.stringify(payload, null, 2), { flag: 'wx' })
    process.send?.({ type: 'official_crash_boundary', boundary, pid: process.pid, runtimePid: runtimeOwned.child.pid, directory, where: payload.where })
    // The parent kills exactly this owned process tree. No close(), abort(),
    // repository shutdown or synthetic recovery runs in this original process.
    await new Promise<never>(() => {})
    throw Error('official_crash_boundary_unreachable')
  }
  await service.request({ type: 'send', operationId: originalTurn, sessionId: created.sessionId, text: 'Create one editable native project document, preserve the result and read it back. This is an isolated deterministic crash-boundary replay.' })
  const began = Date.now()
  while (!intercepted) {
    assert(!fixture.diagnostics.firstError, `official_crash_model_fixture_error:${JSON.stringify(fixture.diagnostics.firstError)}`)
    if (Date.now() - began > 60000) throw Error('official_crash_boundary_not_reached')
    await pause(20)
  }
  await new Promise<never>(() => {})
}

void main().catch(async error => {
  const message = error instanceof Error ? error.stack : String(error)
  process.stderr.write(`${message}\n`)
  process.send?.({ type: 'official_crash_error', pid: process.pid, message })
  process.exitCode = 1
})
