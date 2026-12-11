import type { GenerationRun, GenerationUnitOfWork } from '@hoodmagic/generation-core'
import { GenerationQueryService } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'
import type { StoryboardGenerationView } from '../../../shared/workbench/storyboardContracts'
import type { GenerationRuntimeHost } from '../../features/generation/GenerationRuntimeHost'
import { workbenchFingerprint } from '../SqliteWorkbenchRecords'
import type { WorkbenchStorePort } from '../WorkbenchStoreContracts'
import { StoryboardCellGenerationService, type StoryboardPreparedInvocation } from './StoryboardCellGenerationService'

const target = { bookId: 'book', rowId: 'row', columnId: 'column', cellId: 'cell' }
const request = {
  commandId: 'command',
  target,
  expectedValueRevision: 0,
  expectedDraftRevision: 0,
  expectedContextToken: 'context',
}
const prepared: StoryboardPreparedInvocation = {
  mediaKind: 'text',
  inputSnapshot: { prompt: 'unchanged' },
  configurationSnapshot: { modelConfigId: 'local' },
  dependencyGuard: {},
  contextToken: 'context',
  contentIds: [],
  diagnostics: [],
}
const run = (): GenerationRun =>
  ({
    id: 'run',
    workflowId: 'scope',
    nodeId: 'cell',
    commandId: 'command',
    owner: { kind: 'storyboard', ...target },
    mediaKind: 'text',
    status: 'queued',
    artifactIds: [],
  }) as unknown as GenerationRun
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}
function queryFixture() {
  const claim = vi.fn(async (_command: string) => undefined as { runId: string } | undefined)
  const getRun = vi.fn(async (_id: string) => undefined as GenerationRun | undefined)
  const transact = vi.fn(async (_scope: string, operation: (unit: GenerationUnitOfWork) => Promise<unknown>) =>
    operation({ getCommandClaim: claim, getRun } as unknown as GenerationUnitOfWork),
  )
  const query = new GenerationQueryService({
    unitOfWork: { transact } as unknown as ConstructorParameters<typeof GenerationQueryService>[0]['unitOfWork'],
    runDirectory: { findWorkflowId: async () => 'scope', listActiveRunReferences: async () => [] },
  })
  return { query, claim, getRun, transact }
}
describe('durable command admission read used by storyboard crash recovery', () => {
  it('returns absent only after a successful scoped no-claim transaction', async () => {
    const f = queryFixture()
    await expect(f.query.getCommandRun('scope', 'command')).resolves.toBeUndefined()
    expect(f.transact).toHaveBeenCalledTimes(1)
    expect(f.transact.mock.calls[0]?.[0]).toBe('scope')
    expect(f.claim).toHaveBeenCalledWith('command')
    expect(f.getRun).not.toHaveBeenCalled()
  })
  it('throws for an orphan command claim rather than treating it as unaccepted', async () => {
    const f = queryFixture()
    f.claim.mockResolvedValue({ runId: 'orphan' })
    await expect(f.query.getCommandRun('scope', 'command')).rejects.toMatchObject({
      name: 'GenerationRunNotFoundError',
      runId: 'orphan',
    })
    expect(f.getRun).toHaveBeenCalledWith('orphan')
  })
  it.each([{ workflowId: 'other' }, { commandId: 'other' }])(
    'rejects a claimed run with mismatched identity %j',
    async (wrong) => {
      const f = queryFixture()
      f.claim.mockResolvedValue({ runId: 'run' })
      f.getRun.mockResolvedValue({ ...run(), ...wrong })
      await expect(f.query.getCommandRun('scope', 'command')).rejects.toMatchObject({ code: 'revision_conflict' })
    },
  )
  it('returns a matching admission and propagates a failed read without fabricating absence', async () => {
    const f = queryFixture(),
      accepted = run()
    f.claim.mockResolvedValue({ runId: accepted.id })
    f.getRun.mockResolvedValue(accepted)
    await expect(f.query.getCommandRun('scope', 'command')).resolves.toBe(accepted)
    f.claim.mockRejectedValueOnce(new Error('disk unavailable'))
    await expect(f.query.getCommandRun('scope', 'command')).rejects.toThrow('disk unavailable')
  })
})

function serviceFixture(initial = true) {
  const q = queryFixture()
  let record: { view: StoryboardGenerationView; executionScopeId: string; frozenInput: unknown } | undefined = initial
    ? {
        view: { commandId: request.commandId, target, state: 'preparing', versionIds: [] },
        executionScopeId: 'scope',
        frozenInput: { ...prepared, requestFingerprint: workbenchFingerprint(request) },
      }
    : undefined
  const writes: StoryboardGenerationView[] = []
  const workbench = vi.fn(async (call: { type: string; input: Record<string, unknown> }) => {
    if (call.type === 'getStoryboardGenerationRecord') return record
    if (call.type === 'listStoryboardGenerationRecords') return record ? [structuredClone(record)] : []
    if (call.type === 'prepareStoryboardGeneration') {
      record = {
        view: { commandId: request.commandId, target, state: 'preparing', versionIds: [] },
        executionScopeId: 'scope',
        frozenInput: call.input.frozenInput,
      }
      return record
    }
    if (call.type === 'updateStoryboardGeneration') {
      if (!record) throw new Error('Missing fixture record')
      record.view = { ...record.view, ...call.input } as StoryboardGenerationView
      writes.push(structuredClone(record.view))
      return record.view
    }
    throw new Error('Unexpected store method: ' + call.type)
  })
  const start = vi.fn(async () => run())
  const reportFailure = vi.fn()
  // This admission-only fixture has no scheduled execution or saved output.
  const executionActionsFor = vi.fn(async (_run: GenerationRun) => ({ localActive: false, canCancel: false, canRecoverLocal: false, canQueryProvider: false }))
  const reconcileAcceptedRun = vi.fn(async () => { throw new Error('Admission reads must not query a provider') })
  const reconcileProviderResult = vi.fn(async () => { throw new Error('Admission reads must not recover a provider result') })
  const host = {
    executionActionsFor, reconcileAcceptedRun, reconcileProviderResult,
    readPartialTextOutput: vi.fn(async (_run: GenerationRun) => undefined),
    registerRunUpdatedListener: () => () => {},
    startStoryboard: start,
    queries: {
      getCommandRun: q.query.getCommandRun.bind(q.query),
      requireRun: async () => run(),
      getArtifacts: async () => [],
    },
  } as unknown as GenerationRuntimeHost
  const service = new StoryboardCellGenerationService({
    store: { workbench } as unknown as WorkbenchStorePort,
    host,
    prepare: async () => prepared,
    changed: vi.fn(),
    adopted: vi.fn(),
    reportFailure,
    materialize: async () => {
      throw new Error('No output expected')
    },
  })
  return { ...q, service, host, start, reportFailure, executionActionsFor, reconcileAcceptedRun, reconcileProviderResult, workbench, writes, record: () => record }
}
describe('storyboard startup recovery conservatism and admission interleaving', () => {
  it('live query with no claim preserves an unresolved request and never releases or resubmits it', async () => {
    const f = serviceFixture()
    expect(await f.service.get({ commandId: request.commandId, target })).toMatchObject({ state: 'preparing' })
    expect(f.record()?.view.state).toBe('preparing')
    expect(f.writes).toEqual([])
    expect(f.start).not.toHaveBeenCalled()
    await f.service.dispose()
  })
  it('live query reconnects an already accepted exact-owner run without resubmission', async () => {
    const f = serviceFixture()
    f.claim.mockResolvedValue({ runId: 'run' })
    f.getRun.mockResolvedValue(run())
    expect(await f.service.get({ commandId: request.commandId, target })).toMatchObject({
      state: 'queued',
      runId: 'run',
      execution: { localActive: false, canCancel: false, canRecoverLocal: false, canQueryProvider: false },
    })
    expect(f.executionActionsFor).toHaveBeenCalledWith(expect.objectContaining({ id: 'run', owner: { kind: 'storyboard', ...target } }))
    expect(f.reconcileAcceptedRun).not.toHaveBeenCalled()
    expect(f.reconcileProviderResult).not.toHaveBeenCalled()
    expect(f.start).not.toHaveBeenCalled()
    expect(f.reportFailure).not.toHaveBeenCalled()
    expect(f.writes.some((view) => view.state === 'failed')).toBe(false)
    await f.service.dispose()
  })

  it.each(['orphan', 'query-failed', 'owner-mismatch'] as const)(
    'preserves unknown preparation for %s',
    async (reason) => {
      const f = serviceFixture()
      if (reason === 'query-failed') f.claim.mockRejectedValue(new Error('read unavailable'))
      else {
        f.claim.mockResolvedValue({ runId: 'run' })
        if (reason === 'owner-mismatch')
          f.getRun.mockResolvedValue({ ...run(), owner: { kind: 'storyboard', ...target, cellId: 'other' } })
      }
      await f.service.initialize()
      expect(f.record()?.view).toMatchObject({ state: 'preparing' })
      expect(f.record()?.view.runId).toBeUndefined()
      expect(f.writes).toEqual([])
      expect(f.reportFailure).toHaveBeenCalled()
      expect(f.start).not.toHaveBeenCalled()
      await f.service.dispose()
    },
  )
  it('repairs a matching accepted identity without resubmission and keeps repeated initialize idempotent', async () => {
    const f = serviceFixture()
    f.claim.mockResolvedValue({ runId: 'run' })
    f.getRun.mockResolvedValue(run())
    await Promise.all([f.service.initialize(), f.service.initialize()])
    await f.service.initialize()
    expect(f.record()?.view).toMatchObject({ state: 'queued', runId: 'run' })
    expect(f.start).not.toHaveBeenCalled()
    expect(f.reconcileAcceptedRun).not.toHaveBeenCalled()
    expect(f.reconcileProviderResult).not.toHaveBeenCalled()
    expect(f.reportFailure).not.toHaveBeenCalled()
    expect(f.writes.some((view) => view.state === 'failed')).toBe(false)
    await f.service.dispose()
  })
  it('does not classify an already-pending late Host acceptance as a crashed preparation', async () => {
    const f = serviceFixture(false),
      gate = deferred<GenerationRun>()
    f.start.mockImplementation(() => gate.promise)
    const pending = f.service.start(request)
    await vi.waitFor(() => expect(f.start).toHaveBeenCalledTimes(1))
    await f.service.initialize()
    expect(f.claim).not.toHaveBeenCalled()
    expect(f.record()?.view.state).toBe('preparing')
    gate.resolve(run())
    expect((await pending).runId).toBe('run')
    expect(f.writes.some((view) => view.state === 'failed')).toBe(false)
    await f.service.dispose()
  })
  it('holds later start behind recovery and replays the proven-unaccepted original as failed without calling Host', async () => {
    const f = serviceFixture(),
      gate = deferred<{ runId: string } | undefined>()
    f.claim.mockImplementation(() => gate.promise)
    const initializing = f.service.initialize()
    await vi.waitFor(() => expect(f.claim).toHaveBeenCalledTimes(1))
    const later = f.service.start(request)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(f.start).not.toHaveBeenCalled()
    gate.resolve(undefined)
    await initializing
    expect(await later).toMatchObject({ state: 'failed', errorCode: 'storyboard_preparation_interrupted' })
    expect(f.start).not.toHaveBeenCalled()
    await f.service.dispose()
  })
  it('retries a transient lookup on a later initialize but never repeats a submission', async () => {
    const f = serviceFixture()
    f.claim.mockRejectedValueOnce(new Error('temporary read failure'))
    await f.service.initialize()
    expect(f.record()?.view.state).toBe('preparing')
    await f.service.initialize()
    await f.service.initialize()
    expect(f.record()?.view).toMatchObject({ state: 'failed', errorCode: 'storyboard_preparation_interrupted' })
    expect(f.start).not.toHaveBeenCalled()
    expect(f.writes.filter((view) => view.state === 'failed')).toHaveLength(1)
    await f.service.dispose()
  })
})
