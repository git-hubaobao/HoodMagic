import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExecutorContext, GenerationUnitOfWork } from '@hoodmagic/generation-core'
import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HostCancellationSignal } from '../GenerationRuntimeCancellationSignal'
import { GenerationRuntimeHost } from '../GenerationRuntimeHost'
import { SqliteGenerationBusyError, SqliteGenerationRepository } from '../sqlite/SqliteGenerationRepository'
import { FileTextContentStore } from './FileTextContentStore'
import { TextGenerationExecutor } from './TextGenerationExecutor'
import { TextGenerationRuntime } from './TextGenerationRuntime'
import { TextMaterializer } from './TextMaterializer'
import { FileTextOutputCheckpointStore } from './TextOutputCheckpointStore'
import type { TextProviderGateway, TextProviderGatewayResult } from './TextProviderGateway'
import type { TextRuntimeBindingSnapshot } from './TextRequestMapper'

const directories: string[] = []
const hosts: GenerationRuntimeHost[] = []
const stores: FaultStore[] = []
const gates: Array<() => void> = []
const response = (text = 'saved output'): TextProviderGatewayResult => ({ text, model: 'model-1', warnings: [] })
const busy = () => Object.assign(new Error('Synthetic temporary file contention'), { code: 'EBUSY' })
function gate() {
  let release = () => {}
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  gates.push(release)
  return { promise, release }
}

class FaultStore extends SqliteGenerationRepository {
  beforeArtifacts: (() => void) | undefined
  rejectRenewal = false
  closedForTest = false
  lateTransactions = 0

  override async transact<T>(workflowId: string, operation: (unit: GenerationUnitOfWork) => Promise<T>): Promise<T> {
    if (this.closedForTest) this.lateTransactions += 1
    return super.transact(workflowId, async (unit) =>
      operation({
        ...unit,
        putArtifacts: async (artifacts) => {
          this.beforeArtifacts?.()
          return unit.putArtifacts(artifacts)
        },
        renewExecutionLease: async (input) => (this.rejectRenewal ? undefined : unit.renewExecutionLease(input)),
      }),
    )
  }

  override async close(): Promise<void> {
    await super.close()
    this.closedForTest = true
  }
}

const workflow = (): WorkflowDocument => ({
  ...createPrimaryWorkflow('audit43-text', '2026-07-28T00:00:00.000Z'),
  revision: 7,
  nodes: [
    {
      id: 'text-node',
      type: 'text_generation',
      position: { x: 0, y: 0 },
      data: {
        label: 'Text',
        prompt: 'A deterministic synthetic prompt',
        providerId: 'provider-1',
        model: 'model-1',
        modelConfigId: 'text-model-1',
        temperature: 0.4,
        maxTokens: 300,
      },
    },
  ],
  edges: [],
})

async function fixture(generate: TextProviderGateway['generate'], directory?: string, shutdownDrainMs = 250, localPhaseTimeouts: Readonly<{ persistMs?: number }> = {}, runtimeBinding?: TextRuntimeBindingSnapshot) {
  if (!directory) {
    const parent = join(process.cwd(), '..', '..', 'tmp', 'main-tests')
    await mkdir(parent, { recursive: true })
    directory = await mkdtemp(join(parent, 'audit43-text-'))
    directories.push(directory)
  }
  const store = new FaultStore(join(directory, 'generation.db'))
  stores.push(store)
  const contentStore = new FileTextContentStore(directory)
  const checkpoints = new FileTextOutputCheckpointStore(directory)
  const materializer = new TextMaterializer({ contentStore })
  const executor = new TextGenerationExecutor({ generate }, undefined, undefined, materializer, undefined, checkpoints, localPhaseTimeouts)
  const errors: unknown[] = []
  const host = new GenerationRuntimeHost({
    dataDirectory: directory,
    store,
    getWorkflow: async () => workflow(),
    reconcileDelayMs: 1,
    executionLeaseDurationMs: 1000,
    executionLeaseRenewIntervalMs: 20,
    shutdownDrainMs,
    onExecutionError: (error) => errors.push(error),
  })
  hosts.push(host)
  host.registerExecutor(executor)
  const runtime = new TextGenerationRuntime({ host, contentStore, getWorkflow: async () => workflow(),
    ...(runtimeBinding ? { resolveRuntimeBinding: async () => runtimeBinding } : {}),
  })
  const start = () =>
    runtime.start({ commandId: 'start-once', workflowId: workflow().id, nodeId: 'text-node', expectedNodeRevision: 7 })
  return { directory, store, contentStore, checkpoints, materializer, executor, host, runtime, errors, start }
}

afterEach(async () => {
  for (const release of gates.splice(0)) release()
  await Promise.all(
    hosts.splice(0).map(async (host) => {
      await host.dispose()
      await host.waitForIdle()
    }),
  )
  await Promise.all(stores.splice(0).map((store) => store.close()))
  vi.restoreAllMocks()
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })))
})

describe('HM-01 production text executor + host + SQLite + filesystem', () => {
  it.each([
    ['minimax.anthropic', 'anthropic-messages', 'anthropic_messages'],
    ['google.gemini-text', 'gemini-generate-content', 'gemini_generate_content'],
    ['bailian.dashscope', 'dashscope-generation', 'dashscope_generation'],
  ] as const)('persists completed native %s output save diagnostics and recovers the checkpoint without replay after restart', async (adapterId, scopeProtocol, protocol) => {
    const runtimeBinding: TextRuntimeBindingSnapshot = {
      modelConfigId: 'text-model-1', providerProfileId: 'provider-1', providerConnectionId: 'native-connection',
      adapterId, contractVersion: 1, upstreamModel: 'model-1',
      executionScope: { version: 1, protocol: scopeProtocol, tokenParameter: 'max_tokens', endpointRevision: 'a'.repeat(64), accountRevision: 'b'.repeat(64), evidenceScope: 'c'.repeat(64) },
    }
    const generate = vi.fn(async () => response('complete native output retained'))
    const first = await fixture(generate, undefined, 250, {}, runtimeBinding)
    vi.spyOn(first.materializer, 'materialize').mockRejectedValue(new Error('private filesystem failure'))
    const source = await first.start()
    await first.runtime.waitForIdle()
    const diagnostic = { stage: 'persist', protocol, terminal: true, terminalKind: 'completed', sawText: true }
    const saved = await first.host.queries.requireRun(source.id)
    expect(saved).toMatchObject({ status: 'failed', error: { code: 'text_output_materialization_failed', recoveryAvailable: true, textDiagnostic: diagnostic } })
    expect(JSON.stringify(saved.error)).not.toContain('private')
    expect(first.host.getActiveExecutionRunIds()).toEqual([])
    await first.host.dispose()

    const reopened = await fixture(generate, first.directory, 250, {}, runtimeBinding)
    await reopened.runtime.recoverOnStartup()
    const view = await reopened.runtime.getNodeView(source.workflowId, source.nodeId)
    expect(view.runs[0]).toMatchObject({ status: 'failed', error: { textDiagnostic: diagnostic }, execution: { localActive: false, canRecoverLocal: true, canQueryProvider: false } })
    expect(view.runs[0]?.error).toEqual(saved.error)
    const events = await reopened.runtime.readEvents(source.workflowId, 0)
    expect(events.some(event => (event.payload.textDiagnostic as { protocol?: unknown; stage?: unknown })?.protocol === protocol &&
      (event.payload.textDiagnostic as { stage?: unknown }).stage === 'persist')).toBe(true)
    expect(JSON.stringify({ view, events })).not.toContain('private')
    const recovered = await reopened.runtime.recoverLocalOutput(source.id, 'recover-native-output')
    await reopened.runtime.waitForIdle()
    expect((await reopened.runtime.recoverLocalOutput(source.id, 'recover-native-output')).id).toBe(recovered.id)
    const restored = await reopened.runtime.getNodeView(source.workflowId, source.nodeId)
    expect(restored.activeText).toBe('complete native output retained')
    expect(restored.artifacts).toHaveLength(1)
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['anthropic_messages', 'http_503'], ['gemini_generate_content', 'http_503'], ['dashscope_generation', 'http_503'],
    ['anthropic_messages', 'incomplete'], ['gemini_generate_content', 'incomplete'], ['dashscope_generation', 'incomplete'],
  ] as const)('persists native %s %s diagnostic facts through SQLite reopen and safe node/event DTOs', async (protocol, failure) => {
    const uncertain = failure === 'http_503'
    const diagnostic = { protocol, stage: 'protocol', terminal: !uncertain, sawResponse: true, sawText: false,
      httpStatus: uncertain ? 503 : 200, receivedBytes: 80, elapsedMs: 25, providerRequestId: 'safe-native-request', diagnosticId: 'safe-native-diagnostic',
      ...(!uncertain ? { terminalKind: 'incomplete' } : {}),
      rawBody: 'private provider response', headers: { authorization: 'private credential' }, requestUrl: 'https://private.invalid',
    }
    const generate = vi.fn(async () => {
      const fields = { code: uncertain ? 'http' : 'native_text_incomplete', status: diagnostic.httpStatus,
        textExecutionOutcome: uncertain ? 'unknown' : 'failed', textDiagnostic: diagnostic }
      // Non-Error rejections must also retain safe facts without becoming a definite failure.
      if (uncertain) throw { ...fields, rawMessage: 'private provider message' }
      throw Object.assign(new Error('private terminal response'), fields)
    })
    const first = await fixture(generate), run = await first.start()
    await first.runtime.waitForIdle()
    const expectedStatus = uncertain ? 'submission_unknown' : 'failed'
    const expectedDiagnostic = { protocol, stage: 'protocol', terminal: !uncertain, httpStatus: diagnostic.httpStatus, receivedBytes: 80, providerRequestId: 'safe-native-request' }
    const saved = await first.host.queries.requireRun(run.id)
    expect(saved).toMatchObject({ status: expectedStatus, error: { textDiagnostic: expectedDiagnostic } })
    if (!uncertain) expect(saved.error?.providerCode).toBe('native_text_incomplete')
    expect(JSON.stringify(saved.error)).not.toContain('private')
    expect(first.host.getActiveExecutionRunIds()).toEqual([])
    await first.host.dispose()

    const reopened = await fixture(generate, first.directory)
    await reopened.host.recoverOnStartup()
    await reopened.runtime.waitForIdle()
    const view = await reopened.runtime.getNodeView(run.workflowId, run.nodeId)
    expect(view.runs).toHaveLength(1)
    expect(view.runs[0]).toMatchObject({ status: expectedStatus, error: { textDiagnostic: expectedDiagnostic }, execution: { localActive: false, canCancel: false, canRecoverLocal: false, canQueryProvider: false } })
    expect(view.runs[0]?.error).toEqual(saved.error)
    const events = await reopened.runtime.readEvents(run.workflowId, 0)
    expect(events.some(event => (event.payload.textDiagnostic as { protocol?: unknown; httpStatus?: unknown; stage?: unknown })?.protocol === protocol &&
      (event.payload.textDiagnostic as { httpStatus?: unknown }).httpStatus === diagnostic.httpStatus &&
      (event.payload.textDiagnostic as { stage?: unknown }).stage === 'protocol')).toBe(true)
    expect(JSON.stringify({ view, events })).not.toContain('private')
    expect(generate).toHaveBeenCalledTimes(1)
    expect(await reopened.host.queries.getArtifacts(run.id)).toEqual([])
  })

  it.each(['http_response', 'stream_parse', 'stream_terminal'] as const)('persists safe %s diagnostics through SQLite, DTO and restart without another POST', async stage => {
    const generate = vi.fn(async () => { throw Object.assign(new Error('private response'), { code: 'responses_stream_unknown_event', textExecutionOutcome: 'unknown', textDiagnostic: {
      stage, protocol: 'responses', terminal: false, httpStatus: stage === 'http_response' ? 503 : 200, eventType: 'unknown_event', rawBody: 'private',
    } }) })
    const first = await fixture(generate), run = await first.start()
    await first.host.waitForIdle()
    await first.host.dispose()
    const reopened = await fixture(generate, first.directory)
    await reopened.runtime.recoverOnStartup()
    await reopened.host.waitForIdle()
    const view = await reopened.runtime.getNodeView(run.workflowId, run.nodeId)
    expect(view.runs[0]).toMatchObject({ status: 'submission_unknown', error: { providerCode: 'responses_stream_unknown_event', textDiagnostic: { stage, eventType: 'unknown_event' } }, execution: { localActive: false, canQueryProvider: false } })
    const events = await reopened.runtime.readEvents(run.workflowId, 0)
    expect(events.some(event => (event.payload.textDiagnostic as { stage?: string; eventType?: string })?.stage === stage && (event.payload.textDiagnostic as { eventType?: string }).eventType === 'unknown_event')).toBe(true)
    expect(JSON.stringify({ view, events })).not.toContain('private')
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('persists safe unknown diagnostics across SQLite reopen, releases local activity, and never replays the original POST', async () => {
    const generate = vi.fn(async () => { throw Object.assign(new Error('private raw provider body'), { code: 'PROVIDER_TIMEOUT', textExecutionOutcome: 'unknown', textDiagnostic: {
      stage: 'stream_idle', protocol: 'responses', terminal: false, receivedBytes: 512, sawResponse: true, sawText: true,
      elapsedMs: 100, httpStatus: 200, diagnosticId: 'safe-diagnostic', providerRequestId: 'safe-request', rawBody: 'private prompt', authorization: 'private credential',
    } }) })
    const f = await fixture(generate), run = await f.start()
    await f.host.waitForIdle()
    const saved = await f.host.queries.requireRun(run.id)
    expect(saved).toMatchObject({ status: 'submission_unknown', error: { code: 'text_submission_unknown', textDiagnostic: { stage: 'stream_idle', httpStatus: 200, sawText: true } } })
    expect(saved.progress).toBeUndefined()
    expect(JSON.stringify(saved.error)).not.toContain('private')
    const view = await f.runtime.getNodeView(run.workflowId, run.nodeId)
    expect(view.runs[0]?.execution).toEqual({ localActive: false, canCancel: false, canRecoverLocal: false, canQueryProvider: false })
    const events = await f.runtime.readEvents(run.workflowId, 0)
    expect(events.some(event => event.payload.status === 'submission_unknown' && (event.payload.textDiagnostic as { stage?: string })?.stage === 'stream_idle')).toBe(true)
    await f.start()
    await f.host.waitForIdle()
    await f.host.dispose()
    const reopened = await fixture(generate, f.directory)
    await reopened.runtime.recoverOnStartup()
    await reopened.host.waitForIdle()
    expect((await reopened.host.queries.requireRun(run.id)).error).toEqual(saved.error)
    expect(reopened.host.getActiveExecutionRunIds()).toEqual([])
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('recovers a failed materialization from its complete checkpoint after restart and dedupes the recovery command', async () => {
    const generate = vi.fn(async () => response('complete output retained'))
    const f = await fixture(generate)
    vi.spyOn(f.materializer, 'materialize').mockRejectedValue(new Error('private storage error'))
    const run = await f.start()
    await f.host.waitForIdle()
    expect(await f.host.queries.requireRun(run.id)).toMatchObject({ status: 'failed', error: { code: 'text_output_materialization_failed', recoveryAvailable: true } })
    expect((await f.runtime.getNodeView(run.workflowId, run.nodeId)).runs[0]?.execution).toMatchObject({ localActive: false, canRecoverLocal: true, canQueryProvider: false })
    await f.host.dispose()
    const reopened = await fixture(generate, f.directory)
    const recovered = await reopened.runtime.recoverLocalOutput(run.id, 'recover-saved-output')
    await reopened.host.waitForIdle()
    const replay = await reopened.runtime.recoverLocalOutput(run.id, 'recover-saved-output')
    await reopened.host.waitForIdle()
    expect(replay.id).toBe(recovered.id)
    const view = await reopened.runtime.getNodeView(run.workflowId, run.nodeId)
    expect(view.activeText).toBe('complete output retained')
    expect(view.runs).toHaveLength(2)
    expect(view.artifacts).toHaveLength(1)
    expect((await reopened.host.queries.requireRun(run.id)).status).toBe('failed')
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('keeps a failed recovery locally recoverable through its exact source checkpoint after another restart', async () => {
    const generate = vi.fn(async () => response('one output across save attempts'))
    const f = await fixture(generate)
    vi.spyOn(f.materializer, 'materialize').mockRejectedValue(new Error('Synthetic repeated local save failure'))
    const source = await f.start()
    await f.runtime.waitForIdle()
    const firstRecovery = await f.runtime.recoverLocalOutput(source.id, 'first-local-save')
    await f.runtime.waitForIdle()
    const failedRecovery = await f.host.queries.requireRun(firstRecovery.id)
    expect(failedRecovery).toMatchObject({ status: 'failed', retrySourceRunId: source.id, error: { recoveryAvailable: true } })
    expect((await f.host.executionActionsFor(failedRecovery)).canRecoverLocal).toBe(true)
    expect((await f.host.executionActionsFor({ ...failedRecovery, inputSnapshot: { prompt: 'different accepted input' } })).canRecoverLocal).toBe(false)
    expect((await f.host.executionActionsFor({ ...failedRecovery, configurationSnapshot: { model: 'different-exact-model' } })).canRecoverLocal).toBe(false)
    await f.host.dispose()
    const reopened = await fixture(generate, f.directory)
    expect((await reopened.host.executionActionsFor(await reopened.host.queries.requireRun(firstRecovery.id))).canRecoverLocal).toBe(true)
    const finalRecovery = await reopened.runtime.recoverLocalOutput(firstRecovery.id, 'second-local-save')
    await reopened.runtime.waitForIdle()
    expect((await reopened.host.queries.requireRun(finalRecovery.id))).toMatchObject({ status: 'succeeded', retrySourceRunId: source.id })
    const view = await reopened.runtime.getNodeView(source.workflowId, source.nodeId)
    expect(view.artifacts).toHaveLength(1)
    expect(view.activeText).toBe('one output across save attempts')
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('does not advertise a lost in-process output after restart when no checkpoint could be written', async () => {
    const generate = vi.fn(async () => response('not durably saved'))
    const f = await fixture(generate)
    vi.spyOn(f.checkpoints, 'put').mockRejectedValue(new Error('disk unavailable'))
    const run = await f.start()
    await f.host.waitForIdle()
    expect((await f.host.executionActionsFor(await f.host.queries.requireRun(run.id))).canRecoverLocal).toBe(true)
    await f.host.dispose()
    const reopened = await fixture(generate, f.directory)
    expect((await reopened.host.executionActionsFor(await reopened.host.queries.requireRun(run.id))).canRecoverLocal).toBe(false)
    await expect(reopened.runtime.recoverLocalOutput(run.id, 'unavailable-recovery')).rejects.toThrow('No complete local')
    expect(generate).toHaveBeenCalledTimes(1)
    expect((await reopened.host.queries.listNodeRuns(run.workflowId, run.nodeId)).items).toHaveLength(1)
  })

  it('contains late materialization after its local timeout to one content-addressed blob without late journal or artifact writes', async () => {
    const text = 'non-sensitive controlled content'.repeat(4_000)
    const generate = vi.fn(async () => response(text))
    const f = await fixture(generate, undefined, 250, { persistMs: 100 })
    const entered = gate(), release = gate(), lateFinished = gate()
    const putText = f.contentStore.putText.bind(f.contentStore)
    let writes = 0
    vi.spyOn(f.contentStore, 'putText').mockImplementation(async input => {
      writes += 1
      if (writes === 1) { entered.release(); await release.promise; const result = await putText(input); lateFinished.release(); return result }
      return putText(input)
    })
    const source = await f.start()
    await entered.promise
    await f.host.waitForIdle()
    expect((await f.host.queries.requireRun(source.id)).status).toBe('failed')
    const recovered = await f.runtime.recoverLocalOutput(source.id, 'recover-after-content-timeout')
    await f.runtime.waitForIdle()
    const before = await f.store.listIncompleteMaterializations(100)
    release.release()
    await lateFinished.promise
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(await f.store.listIncompleteMaterializations(100)).toEqual(before)
    expect((await f.host.queries.requireRun(source.id)).status).toBe('failed')
    expect(await f.host.queries.getArtifacts(source.id)).toEqual([])
    expect((await f.host.queries.getArtifacts(recovered.id))).toHaveLength(1)
    expect((await readdir(f.contentStore.directory)).filter(name => name.endsWith('.txt'))).toHaveLength(1)
    expect((await f.runtime.getNodeView(source.workflowId, source.nodeId)).activeText).toBe(text)
    expect(generate).toHaveBeenCalledTimes(1)
  })

  it('reads a historical unknown without fabricating a missing diagnostic or another provider submission', async () => {
    const generate = vi.fn(async () => response())
    const f = await fixture(generate)
    const source = await f.start()
    // Use the same durable reducer boundary as historical loading; no raw database rewrite.
    await f.host.waitForIdle()
    const prior = await f.host.queries.requireRun(source.id)
    const old = { ...prior, id: 'old-unknown', commandId: 'old-command', commandFingerprint: 'old-fingerprint', status: 'submission_unknown' as const, artifactIds: [] }
    const { completedAt: _completed, error: _error, progress: _progress, ...historical } = old
    await f.store.transact(source.workflowId, async unit => { await unit.insertRun(historical) })
    const count = generate.mock.calls.length
    await f.runtime.recoverOnStartup()
    await f.host.waitForIdle()
    expect((await f.host.queries.requireRun(historical.id)).error).toBeUndefined()
    expect((await f.host.executionActionsFor(historical)).localActive).toBe(false)
    expect(generate).toHaveBeenCalledTimes(count)
  })
  it.each(['checkpoint', 'content', 'journal', 'artifact-transaction'] as const)(
    'retries only materialization after first %s failure',
    async (boundary) => {
      const text = '原始输出'.repeat(20_000)
      const generate = vi.fn(async () => response(text))
      const f = await fixture(generate)
      let injected = false
      if (boundary === 'checkpoint') vi.spyOn(f.checkpoints, 'put').mockRejectedValueOnce(busy())
      if (boundary === 'content') vi.spyOn(f.contentStore, 'putText').mockRejectedValueOnce(busy())
      if (boundary === 'journal')
        vi.spyOn(f.store, 'recordMaterializationStart').mockRejectedValueOnce(
          new SqliteGenerationBusyError(f.store.databasePath, 1, busy()),
        )
      if (boundary === 'artifact-transaction')
        f.store.beforeArtifacts = () => {
          if (!injected) {
            injected = true
            throw busy()
          }
        }
      const materialize = vi.spyOn(f.materializer, 'materialize')
      const run = await f.start()
      await f.host.waitForIdle()
      const saved = await f.host.queries.requireRun(run.id)
      expect(saved.status).toBe('succeeded')
      expect(generate).toHaveBeenCalledTimes(1)
      expect((await f.runtime.getNodeView(run.workflowId, run.nodeId)).activeText).toBe(text)
      expect((await f.checkpoints.get(structuredClone(saved)))?.text).toBe(text)
      const artifacts = await f.host.queries.getArtifacts(run.id)
      expect(artifacts).toHaveLength(1)
      if (boundary === 'artifact-transaction') {
        expect(injected).toBe(true)
        expect(materialize).toHaveBeenCalledTimes(1)
      }
      expect(f.host.getActiveExecutionRunIds()).toEqual([])
    },
  )

  it.each(['finalizing', 'submitting'] as const)(
    'reopens the same saved response after a crash window in %s',
    async (boundary) => {
      const generate = vi.fn(async () => response('text survives restart'))
      const f = await fixture(generate, undefined, 0)
      const entered = gate(),
        resume = gate()
      if (boundary === 'finalizing') {
        const original = f.materializer.materialize.bind(f.materializer)
        vi.spyOn(f.materializer, 'materialize').mockImplementation(async (run, output, context) => {
          entered.release()
          await resume.promise
          ;(context as ExecutorContext).cancellation.throwIfAborted()
          return original(run, output, context)
        })
      } else {
        const original = f.checkpoints.put.bind(f.checkpoints)
        vi.spyOn(f.checkpoints, 'put').mockImplementation(async (...args) => {
          await original(...args)
          entered.release()
          await resume.promise
        })
      }
      const run = await f.start()
      await entered.promise
      expect((await f.host.queries.requireRun(run.id)).status).toBe(boundary)
      expect((await f.checkpoints.get(run))?.text).toBe('text survives restart')
      expect(await f.host.dispose()).toEqual({ drained: true })
      resume.release()
      await f.host.waitForIdle()
      expect(f.store.lateTransactions).toBe(0)
      const reopened = await fixture(generate, f.directory)
      await reopened.runtime.recoverOnStartup()
      await reopened.host.waitForIdle()
      const saved = await reopened.host.queries.requireRun(run.id)
      expect(saved.status).toBe('succeeded')
      expect((await reopened.runtime.getNodeView(run.workflowId, run.nodeId)).activeText).toBe('text survives restart')
      expect(generate).toHaveBeenCalledTimes(1)
      expect((await reopened.host.queries.listNodeRuns(run.workflowId, run.nodeId)).items).toHaveLength(1)
    },
  )

  it.each(['permanent', 'persistent-busy'] as const)(
    'terminates %s materialization instead of orphaning a finalizing worker',
    async (fault) => {
      const generate = vi.fn(async () => response('retained output'))
      const f = await fixture(generate)
      const error = fault === 'permanent' ? new Error('unsupported storage') : busy()
      const materialize = vi.spyOn(f.materializer, 'materialize').mockRejectedValue(error)
      const run = await f.start()
      await f.host.waitForIdle()
      expect((await f.host.queries.requireRun(run.id)).status).toBe('failed')
      expect(materialize).toHaveBeenCalledTimes(fault === 'permanent' ? 1 : 4)
      expect(generate).toHaveBeenCalledTimes(1)
      expect((await f.checkpoints.get(run))?.text).toBe('retained output')
      expect(f.host.getActiveExecutionRunIds()).toEqual([])
    },
  )

  it('rejects corrupt or foreign checkpoints rather than treating them as permission to generate again', async () => {
    const generate = vi.fn(async () => response())
    const f = await fixture(generate)
    const run = await f.start()
    await f.host.waitForIdle()
    await expect(f.checkpoints.get({ ...run, nodeId: 'foreign-node' })).rejects.toThrow('does not match')
    const stored = await f.checkpoints.get(run)
    expect(stored).toBeDefined()
    if (!stored) throw new Error('The completed text checkpoint must exist.')
    await expect(
      f.checkpoints.put(run, { ...stored, text: 'different output' }, new HostCancellationSignal()),
    ).rejects.toThrow('immutable')
    expect((await f.checkpoints.get(run))?.text).toBe('saved output')
    const file = (await readdir(f.checkpoints.directory)).find((name) => name.endsWith('.json'))
    expect(file).toBeDefined()
    const path = join(f.checkpoints.directory, file as string)
    const record = JSON.parse(await readFile(path, 'utf8')) as { output: { text: string } }
    record.output.text = 'tampered'
    await writeFile(path, JSON.stringify(record))
    await expect(
      f.executor.recoverLocalOutput(run, {
        clock: { now: () => new Date().toISOString() },
        ids: { nextId: () => 'unused' },
        cancellation: new HostCancellationSignal(),
      }),
    ).rejects.toMatchObject({ message: 'The local text output checkpoint is invalid or unavailable.', textRunError: { code: 'text_output_checkpoint_invalid' } })
    expect(generate).toHaveBeenCalledTimes(1)
  })
})

describe('HM-02 live cancellation ownership', () => {
  it.each(['submitting', 'finalizing', 'succeeded'] as const)('settles exactly one terminal result when stopping races with %s completion', async boundary => {
    const generate = vi.fn(async () => response('one complete candidate'))
    const f = await fixture(generate)
    const entered = gate(), release = gate()
    if (boundary === 'submitting') {
      const original = f.checkpoints.put.bind(f.checkpoints)
      vi.spyOn(f.checkpoints, 'put').mockImplementation(async (...args) => { await original(...args); entered.release(); await release.promise })
    } else if (boundary === 'finalizing') {
      const original = f.materializer.materialize.bind(f.materializer)
      vi.spyOn(f.materializer, 'materialize').mockImplementation(async (...args) => { entered.release(); await release.promise; return original(...args) })
    }
    const run = await f.start()
    if (boundary === 'succeeded') await f.host.waitForIdle()
    else await entered.promise
    const stopped = await f.runtime.cancel(run.id, 'race-stop-' + boundary)
    release.release()
    await f.host.waitForIdle()
    const saved = await f.host.queries.requireRun(run.id)
    expect(saved.status).toBe(boundary === 'succeeded' ? 'succeeded' : 'cancelled')
    expect(stopped.status).toBe(saved.status)
    const events = await f.runtime.readEvents(run.workflowId, 0)
    expect(events.filter(event => ['run.succeeded', 'run.failed', 'run.cancelled', 'run.interrupted'].includes(event.type))).toHaveLength(1)
    const artifacts = await f.host.queries.getArtifacts(run.id)
    expect(artifacts).toHaveLength(boundary === 'succeeded' ? 1 : 0)
    expect(f.host.getActiveExecutionRunIds()).toEqual([])
    expect((await f.host.executionActionsFor(saved)).localActive).toBe(false)
    expect(generate).toHaveBeenCalledTimes(1)
  })
  it.each(['shutdown', 'lease_lost', 'user'] as const)(
    'propagates %s into an in-flight text transport',
    async (cause) => {
      const entered = gate()
      let transportSignal: AbortSignal | undefined
      const generate = vi.fn(
        (_request: Parameters<TextProviderGateway['generate']>[0], signal: AbortSignal) =>
          new Promise<TextProviderGatewayResult>((_resolve, reject) => {
            transportSignal = signal
            signal.addEventListener('abort', () => reject(signal.reason), { once: true })
            entered.release()
          }),
      )
      const f = await fixture(generate)
      const run = await f.start()
      await entered.promise
      if (cause === 'shutdown') expect(await f.host.dispose()).toEqual({ drained: true })
      else if (cause === 'lease_lost') f.store.rejectRenewal = true
      else await f.runtime.cancel(run.id, 'cancel-once')
      await vi.waitFor(() => expect(transportSignal?.aborted).toBe(true), { timeout: 2000, interval: 5 })
      await f.host.waitForIdle()
      expect(generate).toHaveBeenCalledTimes(1)
      expect(f.store.lateTransactions).toBe(0)
      if (cause !== 'shutdown') {
        const state = await f.host.queries.requireRun(run.id)
        expect(state.status).toBe(cause === 'user' ? 'cancelled' : 'submitting')
        if (cause === 'lease_lost') expect((transportSignal?.reason as { code: string }).code).toBe('lease_lost')
      } else {
        expect((transportSignal?.reason as { code: string }).code).toBe('shutdown')
        const reopened = await fixture(generate, f.directory)
        await reopened.runtime.recoverOnStartup()
        await reopened.host.waitForIdle()
        expect((await reopened.host.queries.requireRun(run.id)).status).toBe('submission_unknown')
        expect(generate).toHaveBeenCalledTimes(1) // Missing local proof never means permission to resubmit.
      }
    },
  )

  it('does not write state or release leases through a closed store when a transport ignores abort', async () => {
    const entered = gate(),
      late = gate()
    const generate = vi.fn(async () => {
      entered.release()
      await late.promise
      return response('too late')
    })
    const f = await fixture(generate, undefined, 0)
    await f.start()
    await entered.promise
    expect(await f.host.dispose()).toEqual({ drained: false })
    late.release()
    await f.host.waitForIdle()
    expect(f.store.lateTransactions).toBe(0)
    expect(await readdir(f.checkpoints.directory).catch(() => [])).toEqual([])
    expect(f.errors.some((error) => (error as { code?: string }).code === 'shutdown')).toBe(true)
  })

  it.each(['normal', 'shutdown', 'pre-aborted'] as const)('cleans abort listeners on %s completion', async (mode) => {
    const f = await fixture(vi.fn(async () => response()))
    const run = await f.start()
    await f.host.waitForIdle()
    const signal = new HostCancellationSignal()
    const add = vi.spyOn(signal.signal, 'addEventListener'),
      remove = vi.spyOn(signal.signal, 'removeEventListener')
    const entered = gate(),
      release = gate()
    const gateway = vi.fn(async (_request: Parameters<TextProviderGateway['generate']>[0], transport: AbortSignal) => {
      entered.release()
      if (mode === 'shutdown')
        return new Promise<TextProviderGatewayResult>((_resolve, reject) =>
          transport.addEventListener('abort', () => reject(transport.reason), { once: true }),
        )
      await release.promise
      return response()
    })
    const executor = new TextGenerationExecutor({ generate: gateway })
    const context = {
      run,
      clock: { now: () => new Date().toISOString() },
      ids: { nextId: () => 'not-materialized' },
      cancellation: signal,
    }
    const prepared = await executor.prepare(context)
    if (mode === 'pre-aborted') signal.abort('shutdown')
    const pending = executor.submit(prepared, context)
    if (mode !== 'pre-aborted') {
      await entered.promise
      if (mode === 'shutdown') signal.abort('shutdown')
      else release.release()
    }
    if (mode === 'normal') await expect(pending).resolves.toMatchObject({ disposition: 'completed' })
    else await expect(pending).rejects.toMatchObject({ code: 'shutdown' })
    if (mode === 'pre-aborted') expect(gateway).not.toHaveBeenCalled()
    else {
      expect(add.mock.calls.length).toBeGreaterThan(0)
      for (const call of add.mock.calls) expect(remove).toHaveBeenCalledWith('abort', call[1])
    }
  })
})
