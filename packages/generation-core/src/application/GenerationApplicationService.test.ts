import { describe, expect, it, vi } from 'vitest'

import { type GenerationArtifact, upsertArtifactRemoteAssetLink } from '../artifact'
import { providerBindingKey } from '../binding'
import { decideCommandClaim, type PersistedCommandClaim, type StartGenerationCommand } from '../commands'
import { GenerationDomainError } from '../errors'
import { decideGenerationEventAppend, type GenerationRunEventType, type PersistedGenerationRunEvent } from '../event'
import {
  decideGenerationExecutionLeaseAcquire,
  decideGenerationExecutionLeaseRelease,
  decideGenerationExecutionLeaseRenew,
  type GenerationExecutionLease,
} from '../executionLease'
import type { JsonObject } from '../json'
import type { Clock } from '../ports/Clock'
import type {
  CancelResult,
  GenerationExecutor,
  MaterializeContext,
  PrepareContext,
  ReconcileContext,
  ReconcileResult,
  SubmitContext,
  SubmitResult,
} from '../ports/GenerationExecutor'
import type { GenerationRunDirectory, GenerationRunReference } from '../ports/GenerationRunDirectory'
import type { GenerationUnitOfWork, GenerationUnitOfWorkFactory } from '../ports/GenerationUnitOfWork'
import type { IdGenerator } from '../ports/IdGenerator'
import { type GenerationRunTransition, reduceGenerationRun } from '../reducers/runReducer'
import { reduceGenerationSelection } from '../reducers/selectionReducer'
import { type GenerationRun, isTerminalGenerationRun, type MediaKind } from '../run'
import type { GenerationSelection } from '../selection'
import type {
  GenerationApplicationServiceDependencies,
  GenerationExecutionScheduler,
  GenerationPreSubmitValidator,
  GenerationScheduleReason,
} from './GenerationApplicationContracts'
import { GenerationApplicationService } from './GenerationApplicationService'
import { GenerationQueryService } from './GenerationQueryService'
import {
  LEGACY_GRAPH_SNAPSHOT_MISSING_INTERRUPTION_REASON,
  UNCLEAN_PREPARATION_INTERRUPTION_REASON,
} from './GenerationStartupRecovery'

type MemoryState = {
  runs: Map<string, GenerationRun>
  artifacts: Map<string, GenerationArtifact>
  events: PersistedGenerationRunEvent[]
  claims: Map<string, PersistedCommandClaim>
  selections: Map<string, GenerationSelection>
  leases: Map<string, GenerationExecutionLease>
  providerTaskRoutingSnapshots: Map<string, JsonObject>
}

const cloneState = (state: MemoryState): MemoryState => ({
  runs: new Map(structuredClone([...state.runs])),
  artifacts: new Map(structuredClone([...state.artifacts])),
  events: structuredClone(state.events),
  claims: new Map(structuredClone([...state.claims])),
  selections: new Map(structuredClone([...state.selections])),
  leases: new Map(structuredClone([...state.leases])),
  providerTaskRoutingSnapshots: new Map(structuredClone([...state.providerTaskRoutingSnapshots])),
})

const emptyState = (): MemoryState => ({
  runs: new Map(),
  artifacts: new Map(),
  events: [],
  claims: new Map(),
  selections: new Map(),
  leases: new Map(),
  providerTaskRoutingSnapshots: new Map(),
})

class MemoryGenerationStore implements GenerationUnitOfWorkFactory, GenerationRunDirectory {
  private states = new Map<string, MemoryState>()
  private queues = new Map<string, Promise<void>>()
  failNextAppend = false
  failAppendType: GenerationRunEventType | undefined

  async transact<T>(workflowId: string, operation: (unitOfWork: GenerationUnitOfWork) => Promise<T>): Promise<T> {
    const previous = this.queues.get(workflowId) ?? Promise.resolve()
    let release = (): void => undefined
    const turn = new Promise<void>((resolve) => {
      release = resolve
    })
    this.queues.set(
      workflowId,
      previous.then(() => turn),
    )
    await previous
    const working = cloneState(this.state(workflowId))
    try {
      const result = await operation(this.unitOfWork(working))
      this.states.set(workflowId, working)
      return result
    } finally {
      release()
    }
  }

  async findWorkflowId(runId: string): Promise<string | undefined> {
    return [...this.states].find(([, state]) => state.runs.has(runId))?.[0]
  }

  async listActiveRunReferences(): Promise<readonly GenerationRunReference[]> {
    return [...this.states].flatMap(([workflowId, state]) =>
      [...state.runs.values()]
        .filter((run) => !isTerminalGenerationRun(run))
        .map((run) => ({ workflowId, runId: run.id })),
    )
  }

  snapshot(workflowId = 'workflow-1'): MemoryState {
    return cloneState(this.state(workflowId))
  }

  replaceRunForTest(run: GenerationRun): void {
    this.state(run.workflowId).runs.set(run.id, structuredClone(run))
  }

  private state(workflowId: string): MemoryState {
    const existing = this.states.get(workflowId)
    if (existing) return existing
    const created = emptyState()
    this.states.set(workflowId, created)
    return created
  }

  private unitOfWork(state: MemoryState): GenerationUnitOfWork {
    const selectionById = (selectionId: string): GenerationSelection | undefined =>
      [...state.selections.values()].find((selection) => selection.id === selectionId)
    return {
      getRun: async (runId) => state.runs.get(runId),
      insertRun: async (run) => {
        if (state.runs.has(run.id)) throw new Error(`duplicate run ${run.id}`)
        state.runs.set(run.id, run)
      },
      transitionRun: async (runId, expectedRevision, transition) => {
        const run = state.runs.get(runId)
        if (!run) throw new Error(`missing run ${runId}`)
        const next = reduceGenerationRun(run, expectedRevision, transition)
        state.runs.set(runId, next)
        return next
      },
      listNodeRuns: async (requestedWorkflowId, nodeId) => ({
        items: [...state.runs.values()]
          .filter((run) => run.workflowId === requestedWorkflowId && run.nodeId === nodeId)
          .sort((left, right) => right.submissionSequence - left.submissionSequence),
      }),
      findByProviderBinding: async (binding) =>
        [...state.runs.values()].find(
          (run) => run.providerBinding && providerBindingKey(run.providerBinding) === providerBindingKey(binding),
        ),
      getProviderTaskRoutingSnapshot: async (runId) => state.providerTaskRoutingSnapshots.get(runId),
      putProviderTaskRoutingSnapshot: async (runId, snapshot) => {
        const run = state.runs.get(runId)
        if (!run) throw new Error(`missing run ${runId}`)
        if (!run.providerBinding) throw new Error(`unbound run ${runId}`)
        const existing = state.providerTaskRoutingSnapshots.get(runId)
        if (existing && JSON.stringify(existing) !== JSON.stringify(snapshot)) {
          throw new Error(`routing snapshot conflict ${runId}`)
        }
        state.providerTaskRoutingSnapshots.set(runId, structuredClone(snapshot))
      },
      getArtifact: async (artifactId) => state.artifacts.get(artifactId),
      getArtifacts: async (runId) => [...state.artifacts.values()].filter((artifact) => artifact.runId === runId),
      putArtifacts: async (artifacts) => {
        for (const artifact of artifacts) state.artifacts.set(artifact.id, artifact)
      },
      replaceArtifactMetadata: async (artifactId, expectedContentIdentity, input) => {
        const artifact = state.artifacts.get(artifactId)
        if (!artifact || artifact.contentIdentity !== expectedContentIdentity)
          throw new Error(`missing artifact ${artifactId}`)
        const next = Object.freeze({
          ...artifact,
          availability: input.availability,
          metadata: structuredClone(input.metadata),
        })
        state.artifacts.set(artifactId, next)
        return next
      },
      upsertRemoteAssetLink: async (artifactId, expectedContentIdentity, expectedLinkRevision, link) => {
        const artifact = state.artifacts.get(artifactId)
        if (!artifact) throw new Error(`missing artifact ${artifactId}`)
        const next = upsertArtifactRemoteAssetLink(artifact, expectedContentIdentity, expectedLinkRevision, link)
        state.artifacts.set(artifactId, next)
        return next
      },
      appendEvents: async (events) => {
        if (
          this.failNextAppend ||
          (this.failAppendType && events.some((event) => event.type === this.failAppendType))
        ) {
          const temporaryFailure = this.failAppendType !== undefined
          this.failNextAppend = false
          this.failAppendType = undefined
          throw Object.assign(new Error('event append failed'), temporaryFailure ? { code: 'SQLITE_BUSY' } : {})
        }
        const appended: PersistedGenerationRunEvent[] = []
        for (const event of events) {
          const decision = decideGenerationEventAppend(state.events, event)
          if (decision.kind === 'duplicate') {
            const duplicate = state.events.find((candidate) => candidate.eventId === event.eventId)
            if (duplicate) appended.push(duplicate)
            continue
          }
          const persisted = {
            ...event,
            workflowSequence: (state.events.at(-1)?.workflowSequence ?? 0) + 1,
            runSequence:
              (state.events.filter((candidate) => candidate.runId === event.runId).at(-1)?.runSequence ?? 0) + 1,
            persistedAt: '2026-07-28T00:00:00.000Z',
          }
          state.events.push(persisted)
          appended.push(persisted)
        }
        return appended
      },
      readEvents: async (requestedWorkflowId, afterSequence, limit) =>
        state.events
          .filter((event) => event.workflowId === requestedWorkflowId && event.workflowSequence > afterSequence)
          .slice(0, limit),
      getEventWatermark: async (requestedWorkflowId) =>
        state.events.filter((event) => event.workflowId === requestedWorkflowId).at(-1)?.workflowSequence ?? 0,
      claimCommand: async (claim) => {
        const decision = decideCommandClaim(state.claims.get(claim.commandId), claim.commandId, claim.fingerprint)
        if (decision.kind === 'claim') state.claims.set(claim.commandId, claim)
        return decision
      },
      getCommandClaim: async (commandId) => state.claims.get(commandId),
      getExecutionLease: async (runId) => state.leases.get(runId),
      acquireExecutionLease: async (input) => {
        const decision = decideGenerationExecutionLeaseAcquire(state.leases.get(input.runId), input)
        if (decision.kind === 'acquired') state.leases.set(input.runId, decision.lease)
        return decision
      },
      renewExecutionLease: async (input) => {
        const renewed = decideGenerationExecutionLeaseRenew(state.leases.get(input.runId), input)
        if (renewed) state.leases.set(input.runId, renewed)
        return renewed
      },
      releaseExecutionLease: async (input) => {
        const released = decideGenerationExecutionLeaseRelease(state.leases.get(input.runId), input)
        if (released) state.leases.set(input.runId, released)
        return released
      },
      getSelection: async (requestedWorkflowId, nodeId) =>
        state.selections.get(`${requestedWorkflowId}\u0000${nodeId}`),
      insertSelection: async (selection) => {
        state.selections.set(`${selection.workflowId}\u0000${selection.nodeId}`, selection)
      },
      updateSelection: async (selectionId, expectedRevision, command) => {
        const selection = selectionById(selectionId)
        if (!selection) throw new Error(`missing selection ${selectionId}`)
        const next = reduceGenerationSelection(selection, expectedRevision, command)
        state.selections.set(`${next.workflowId}\u0000${next.nodeId}`, next)
        return next
      },
    }
  }
}

class TestClock implements Clock {
  private tick = 0
  now(): string {
    this.tick += 1
    return new Date(Date.UTC(2026, 6, 28, 0, 0, this.tick)).toISOString()
  }
}

class TestIds implements IdGenerator {
  private sequence = 0
  nextId(scope: 'artifact' | 'event' | 'run' | 'selection'): string {
    this.sequence += 1
    return `${scope}-${this.sequence}`
  }
}

class CapturingScheduler implements GenerationExecutionScheduler {
  readonly scheduled: {
    reference: GenerationRunReference
    reason: GenerationScheduleReason
    operation: () => Promise<GenerationRun>
  }[] = []
  private keys = new Set<string>()
  failNext = false

  async schedule(
    reference: GenerationRunReference,
    reason: GenerationScheduleReason,
    operation: () => Promise<GenerationRun>,
  ): Promise<void> {
    if (this.failNext) {
      this.failNext = false
      throw new Error('durable enqueue failed')
    }
    const key = `${reference.workflowId}\u0000${reference.runId}`
    if (this.keys.has(key)) return
    this.keys.add(key)
    this.scheduled.push({ reference, reason, operation })
  }

  async runNext(): Promise<GenerationRun> {
    const task = this.scheduled.shift()
    if (!task) throw new Error('no scheduled task')
    this.keys.delete(`${task.reference.workflowId}\u0000${task.reference.runId}`)
    return task.operation()
  }

  clear(): void {
    this.scheduled.length = 0
    this.keys.clear()
  }
}

class TestExecutor implements GenerationExecutor<unknown> {
  readonly capabilities
  readonly prepare = vi.fn(async (_context: PrepareContext) => ({ prepared: true }))
  readonly discardPrepared = vi.fn(async (_prepared: unknown, _context: PrepareContext) => undefined)
  readonly submit = vi.fn(
    async (_prepared: unknown, context: SubmitContext): Promise<SubmitResult> => ({
      disposition: 'completed',
      artifacts: [artifactFor(context.run)],
    }),
  )
  readonly reconcile = vi.fn(
    async (_run: GenerationRun, _context: ReconcileContext): Promise<ReconcileResult> => ({
      status: 'unknown',
    }),
  )
  readonly cancel = vi.fn(async (_run: GenerationRun): Promise<CancelResult> => ({ disposition: 'cancelled' }))
  readonly materialize = vi.fn(
    async (run: GenerationRun, _context: MaterializeContext): Promise<readonly GenerationArtifact[]> => [
      artifactFor(run),
    ],
  )

  constructor(readonly mediaKind: MediaKind) {
    this.capabilities = {
      mediaKind,
      asynchronous: mediaKind === 'video',
      supportsCancellation: true,
      supportsReconciliation: true,
      supportsMultipleOutputs: false,
      supportsIdempotencyKey: true,
      maxOutputs: 1,
      acceptedInputMedia: [] as readonly MediaKind[],
    }
  }
}

const artifactFor = (run: GenerationRun, suffix = '0'): GenerationArtifact => ({
  id: `artifact:${run.id}:${suffix}`,
  runId: run.id,
  workflowId: run.workflowId,
  nodeId: run.nodeId,
  mediaKind: run.mediaKind,
  role: run.mediaKind,
  outputIndex: Number(suffix),
  isPrimary: suffix === '0',
  availability: 'available',
  locator:
    run.mediaKind === 'text'
      ? { kind: 'inline_text', text: 'generated text' }
      : { kind: 'controlled_local', url: `hoodmagic-${run.mediaKind}://artifact/${run.id}` },
  contentIdentity: `sha256:${run.id}:${suffix}`,
  metadata: {},
  createdAt: '2026-07-28T00:00:00.000Z',
})

const startCommand = (overrides: Partial<StartGenerationCommand> = {}): StartGenerationCommand => ({
  type: 'start_generation',
  commandId: 'command-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  mediaKind: 'image',
  inputSnapshot: { prompt: 'draw a moon' },
  configurationSnapshot: { model: 'image-model-1' },
  submittedBy: 'user',
  expectedNodeRevision: 3,
  ...overrides,
})

const fixture = () => {
  const store = new MemoryGenerationStore()
  const scheduler = new CapturingScheduler()
  const clock = new TestClock()
  const ids = new TestIds()
  const executors = {
    audio: new TestExecutor('audio'),
    image: new TestExecutor('image'),
    text: new TestExecutor('text'),
    video: new TestExecutor('video'),
  }
  const guard = {
    withValidatedNodeRevision: vi.fn(async (command: StartGenerationCommand, operation) =>
      operation({
        ...command,
        graphSnapshot: {
          workflowId: command.workflowId,
          workflowRevision: command.expectedNodeRevision,
          targetNodeId: command.nodeId,
        },
      }),
    ),
  }
  const validatePreSubmit = vi.fn<GenerationPreSubmitValidator['validate']>(async () => ({ ok: true }))
  const preSubmitValidator = { validate: validatePreSubmit }
  const dependencies: GenerationApplicationServiceDependencies = {
    unitOfWork: store,
    runDirectory: store,
    scheduler,
    nodeRevisionGuard: guard,
    preSubmitValidator,
    executors,
    clock,
    ids,
    cancellationFor: () => ({ aborted: false, throwIfAborted: () => undefined }),
    toRunError: (_error, phase) => ({ code: `${phase}_failed`, message: `${phase} failed`, retryable: true }),
  }
  return {
    store,
    scheduler,
    executors,
    guard,
    preSubmitValidator,
    service: new GenerationApplicationService(dependencies),
    queries: new GenerationQueryService(dependencies),
  }
}

const advance = async (
  store: MemoryGenerationStore,
  run: GenerationRun,
  transition: GenerationRunTransition,
): Promise<GenerationRun> =>
  store.transact(run.workflowId, (unitOfWork) => unitOfWork.transitionRun(run.id, run.revision, transition))

const withoutGraphSnapshot = (run: GenerationRun): GenerationRun => {
  const { graphSnapshot: _graphSnapshot, ...legacy } = run
  return legacy
}

describe('GenerationApplicationService', () => {
  it('atomically persists command claim, accepted run and events before idempotent scheduling', async () => {
    const test = fixture()
    const first = await test.service.start(startCommand())
    expect(test.store.snapshot().runs.get(first.id)?.status).toBe('accepted')
    expect(test.store.snapshot().claims.get('command-1')?.runId).toBe(first.id)
    expect(test.store.snapshot().events.map((event) => event.type)).toEqual(['command.claimed', 'run.accepted'])
    expect(test.scheduler.scheduled).toHaveLength(1)

    const replays = await Promise.all(Array.from({ length: 20 }, () => test.service.start(startCommand())))
    expect(new Set(replays.map((run) => run.id))).toEqual(new Set([first.id]))
    expect(test.store.snapshot().runs).toHaveLength(1)
    expect(test.scheduler.scheduled).toHaveLength(1)

    const succeeded = await test.scheduler.runNext()
    expect(succeeded.status).toBe('succeeded')
    expect(test.executors.image.submit).toHaveBeenCalledTimes(1)
    expect((await test.queries.getSelection('workflow-1', 'node-1'))?.artifactId).toBe(`artifact:${first.id}:0`)
  })

  it.each(['audio', 'image', 'text', 'video'] as const)(
    'applies generic pin/resume commands for %s with replay, conflict and selection CAS',
    async (mediaKind) => {
      const test = fixture()
      const first = await test.service.start(
        startCommand({
          commandId: `${mediaKind}-start-1`,
          mediaKind,
          configurationSnapshot: { model: `${mediaKind}-model-1` },
        }),
      )
      await test.scheduler.runNext()
      const second = await test.service.start(
        startCommand({
          commandId: `${mediaKind}-start-2`,
          mediaKind,
          configurationSnapshot: { model: `${mediaKind}-model-2` },
        }),
      )
      await test.scheduler.runNext()
      const beforePin = await test.queries.getSelection('workflow-1', 'node-1')
      expect(beforePin).toMatchObject({ runId: second.id, policy: 'auto_latest_success' })

      const pinCommand = {
        type: 'pin_generation_artifact' as const,
        commandId: `${mediaKind}-pin`,
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        runId: first.id,
        artifactId: `artifact:${first.id}:0`,
        expectedSelectionRevision: beforePin?.revision ?? -1,
      }
      const eventCountBeforePin = test.store.snapshot().events.length
      const pinned = await test.service.pinArtifact(pinCommand)
      expect(pinned).toMatchObject({
        artifactId: `artifact:${first.id}:0`,
        policy: 'pinned',
        runId: first.id,
      })
      expect(
        test.store
          .snapshot()
          .events.slice(eventCountBeforePin)
          .map((event) => event.type),
      ).toEqual(['command.claimed', 'selection.updated'])

      const pinEventCount = test.store.snapshot().events.length
      await expect(test.service.pinArtifact(pinCommand)).resolves.toEqual(pinned)
      expect(test.store.snapshot().events).toHaveLength(pinEventCount)
      await expect(
        test.service.pinArtifact({
          ...pinCommand,
          artifactId: `artifact:${second.id}:0`,
          runId: second.id,
        }),
      ).rejects.toMatchObject({ code: 'command_conflict' })

      const resumeCommand = {
        type: 'resume_auto_generation_selection' as const,
        commandId: `${mediaKind}-resume`,
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        expectedSelectionRevision: pinned.revision,
      }
      const resumed = await test.service.resumeAutoSelection(resumeCommand)
      expect(resumed).toMatchObject({
        artifactId: `artifact:${second.id}:0`,
        policy: 'auto_latest_success',
        runId: second.id,
      })
      const resumeEventCount = test.store.snapshot().events.length
      await expect(test.service.resumeAutoSelection(resumeCommand)).resolves.toEqual(resumed)
      expect(test.store.snapshot().events).toHaveLength(resumeEventCount)

      await expect(
        test.service.pinArtifact({
          ...pinCommand,
          commandId: `${mediaKind}-stale-pin`,
          expectedSelectionRevision: pinned.revision,
        }),
      ).rejects.toMatchObject({ code: 'revision_conflict' })
      expect(test.store.snapshot().claims.has(`${mediaKind}-stale-pin`)).toBe(false)
    },
  )

  it('clears an explicitly edited text selection, preserves its artifact and allows selecting that version again', async () => {
    const test = fixture()
    const run = await test.service.start(startCommand({ commandId: 'text-before-edit', mediaKind: 'text' }))
    await test.scheduler.runNext()
    const selection = await test.queries.getSelection('workflow-1', 'node-1')
    if (!selection?.artifactId) throw new Error('Expected generated text selection')
    const artifact = test.store.snapshot().artifacts.get(selection.artifactId)
    const command = {
      type: 'clear_generation_selection' as const,
      reason: 'text_document_edit' as const,
      commandId: 'edit-text-document',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      expectedSelectionRevision: selection.revision,
      expectedRunId: run.id,
      expectedArtifactId: selection.artifactId,
    }
    await expect(
      test.service.clearSelection({ ...command, expectedSelectionRevision: selection.revision + 1 }),
    ).rejects.toMatchObject({ code: 'revision_conflict' })
    const cleared = await test.service.clearSelection(command)
    expect(cleared.availability).toBe('none')
    expect(test.store.snapshot().artifacts.get(selection.artifactId)).toEqual(artifact)
    const restored = await test.service.pinArtifact({
      type: 'pin_generation_artifact',
      commandId: 'select-original-text',
      workflowId: run.workflowId,
      nodeId: run.nodeId,
      runId: run.id,
      artifactId: selection.artifactId,
      expectedSelectionRevision: cleared.revision,
    })
    expect(restored.artifactId).toBe(selection.artifactId)
    // Retrying the same durable edit must not clear a subsequently selected version.
    await expect(test.service.clearSelection(command)).resolves.toEqual(restored)
  })

  it.each(['image', 'video', 'audio'] as const)(
    'never permits a text edit to clear a %s generation',
    async (mediaKind) => {
      const test = fixture()
      const run = await test.service.start(startCommand({ commandId: `not-text-${mediaKind}`, mediaKind }))
      await test.scheduler.runNext()
      const selection = await test.queries.getSelection('workflow-1', 'node-1')
      if (!selection?.artifactId) throw new Error('Expected selection')
      await expect(
        test.service.clearSelection({
          type: 'clear_generation_selection',
          reason: 'text_document_edit',
          commandId: `forbidden-${mediaKind}`,
          workflowId: run.workflowId,
          nodeId: run.nodeId,
          expectedSelectionRevision: selection.revision,
          expectedRunId: run.id,
          expectedArtifactId: selection.artifactId,
        }),
      ).rejects.toMatchObject({ code: 'selection_invariant' })
      await expect(test.queries.getSelection(run.workflowId, run.nodeId)).resolves.toEqual(selection)
    },
  )

  it('clears only a claimed uploaded-asset selection without resuming a prior generated version', async () => {
    const test = fixture()
    const generated = await test.service.start(startCommand({ commandId: 'generated-before-adoption' }))
    await test.scheduler.runNext()
    const adopted = await test.service.start(
      startCommand({
        commandId: 'adopted-upload',
        configurationSnapshot: { purpose: 'asset_adoption' },
      }),
    )
    await test.scheduler.runNext()
    const adoptedArtifactId = `artifact:${adopted.id}:0`
    const completedAdoption = test.store.snapshot().runs.get(adopted.id)
    if (!completedAdoption) throw new Error('expected completed adopted run')
    test.store.replaceRunForTest({ ...completedAdoption, purpose: 'asset_adoption' })
    await test.store.transact(adopted.workflowId, async (unitOfWork) => {
      const artifact = await unitOfWork.getArtifact(adoptedArtifactId)
      if (!artifact) throw new Error('expected adopted artifact')
      await unitOfWork.putArtifacts([
        {
          ...artifact,
          origin: 'uploaded_asset',
          role: 'uploaded_asset',
          metadata: { assetId: 'asset-1' },
        },
      ])
    })
    const before = await test.queries.getSelection('workflow-1', 'node-1')
    if (!before) throw new Error('expected uploaded selection')

    const clear = (
      test.service as unknown as {
        clearSelection(command: Readonly<Record<string, unknown>>): Promise<GenerationSelection>
      }
    ).clearSelection({
      type: 'clear_generation_selection',
      commandId: 'clear-uploaded-selection',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      expectedSelectionRevision: before.revision,
      expectedRunId: adopted.id,
      expectedArtifactId: adoptedArtifactId,
    })
    const cleared = await clear

    expect(cleared).toMatchObject({
      policy: 'auto_latest_success',
      availability: 'none',
      hasNewerVersion: false,
    })
    expect(cleared).not.toHaveProperty('runId')
    expect(cleared).not.toHaveProperty('artifactId')
    expect(cleared.revision).toBe(before.revision + 1)
    await expect(
      (
        test.service as unknown as {
          clearSelection(command: Readonly<Record<string, unknown>>): Promise<GenerationSelection>
        }
      ).clearSelection({
        type: 'clear_generation_selection',
        commandId: 'clear-uploaded-selection',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        expectedSelectionRevision: before.revision,
        expectedRunId: adopted.id,
        expectedArtifactId: adoptedArtifactId,
      }),
    ).resolves.toEqual(cleared)
    expect(test.store.snapshot().runs.get(generated.id)).toMatchObject({ purpose: 'generation', status: 'succeeded' })
    expect(test.store.snapshot().runs.get(adopted.id)).toMatchObject({ purpose: 'asset_adoption', status: 'succeeded' })
    expect(test.store.snapshot().artifacts.get(adoptedArtifactId)).toMatchObject({
      origin: 'uploaded_asset',
      role: 'uploaded_asset',
    })

    const next = await test.service.start(
      startCommand({
        commandId: 'generated-after-clear',
        configurationSnapshot: { model: 'image-model-after-clear' },
      }),
    )
    await test.scheduler.runNext()
    await expect(test.queries.getSelection('workflow-1', 'node-1')).resolves.toMatchObject({
      runId: next.id,
      artifactId: `artifact:${next.id}:0`,
      policy: 'auto_latest_success',
      availability: 'available',
    })
  })

  it('rejects a clear command for a provider-generation selection and rolls back its claim', async () => {
    const test = fixture()
    const generated = await test.service.start(startCommand({ commandId: 'provider-selection' }))
    await test.scheduler.runNext()
    const selection = await test.queries.getSelection('workflow-1', 'node-1')
    if (!selection) throw new Error('expected provider selection')

    await expect(
      test.service.clearSelection({
        type: 'clear_generation_selection',
        commandId: 'forbidden-provider-clear',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        expectedSelectionRevision: selection.revision,
        expectedRunId: generated.id,
        expectedArtifactId: `artifact:${generated.id}:0`,
      }),
    ).rejects.toMatchObject({ code: 'selection_invariant' })
    expect(test.store.snapshot().claims.has('forbidden-provider-clear')).toBe(false)
    await expect(test.queries.getSelection('workflow-1', 'node-1')).resolves.toEqual(selection)
  })

  it('enforces clear Selection CAS and command fingerprint conflicts without leaving partial claims', async () => {
    const test = fixture()
    const adopted = await test.service.start(startCommand({ commandId: 'adopted-for-clear-cas' }))
    await test.scheduler.runNext()
    const artifactId = `artifact:${adopted.id}:0`
    const completed = test.store.snapshot().runs.get(adopted.id)
    if (!completed) throw new Error('expected completed adopted run')
    test.store.replaceRunForTest({ ...completed, purpose: 'asset_adoption' })
    await test.store.transact(adopted.workflowId, async (unitOfWork) => {
      const artifact = await unitOfWork.getArtifact(artifactId)
      if (!artifact) throw new Error('expected adopted artifact')
      await unitOfWork.putArtifacts([
        { ...artifact, origin: 'uploaded_asset', role: 'uploaded_asset', metadata: { assetId: 'asset-1' } },
      ])
    })
    const selection = await test.queries.getSelection('workflow-1', 'node-1')
    if (!selection) throw new Error('expected uploaded selection')
    const command = {
      type: 'clear_generation_selection' as const,
      commandId: 'clear-cas',
      workflowId: 'workflow-1',
      nodeId: 'node-1',
      expectedSelectionRevision: selection.revision,
      expectedRunId: adopted.id,
      expectedArtifactId: artifactId,
    }
    await expect(
      test.service.clearSelection({
        ...command,
        commandId: 'clear-stale',
        expectedSelectionRevision: selection.revision + 1,
      }),
    ).rejects.toMatchObject({ code: 'revision_conflict' })
    expect(test.store.snapshot().claims.has('clear-stale')).toBe(false)

    await test.service.clearSelection(command)
    await expect(
      test.service.clearSelection({ ...command, expectedSelectionRevision: selection.revision + 1 }),
    ).rejects.toMatchObject({ code: 'command_conflict' })
  })

  it.each(['pin', 'resume'] as const)(
    'rolls back the %s selection command claim and CAS mutation when event persistence fails',
    async (operation) => {
      const test = fixture()
      const first = await test.service.start(startCommand({ commandId: `${operation}-start-1` }))
      await test.scheduler.runNext()
      const second = await test.service.start(
        startCommand({
          commandId: `${operation}-start-2`,
          configurationSnapshot: { model: 'image-model-2' },
        }),
      )
      await test.scheduler.runNext()
      let selection = await test.queries.getSelection('workflow-1', 'node-1')
      if (!selection) throw new Error('expected selection')
      if (operation === 'resume') {
        selection = await test.service.pinArtifact({
          type: 'pin_generation_artifact',
          commandId: 'prepare-resume-pin',
          workflowId: 'workflow-1',
          nodeId: 'node-1',
          runId: first.id,
          artifactId: `artifact:${first.id}:0`,
          expectedSelectionRevision: selection.revision,
        })
      }
      const before = test.store.snapshot()
      test.store.failNextAppend = true
      const commandId = `${operation}-event-failure`
      const result =
        operation === 'pin'
          ? test.service.pinArtifact({
              type: 'pin_generation_artifact',
              commandId,
              workflowId: 'workflow-1',
              nodeId: 'node-1',
              runId: first.id,
              artifactId: `artifact:${first.id}:0`,
              expectedSelectionRevision: selection.revision,
            })
          : test.service.resumeAutoSelection({
              type: 'resume_auto_generation_selection',
              commandId,
              workflowId: 'workflow-1',
              nodeId: 'node-1',
              expectedSelectionRevision: selection.revision,
            })
      await expect(result).rejects.toThrow('event append failed')
      expect(test.store.snapshot().selections).toEqual(before.selections)
      expect(test.store.snapshot().claims.has(commandId)).toBe(false)
      expect(test.store.snapshot().events).toEqual(before.events)
      expect(second.status).toBe('accepted')
    },
  )

  it('allows only one concurrent selection command to win the same CAS revision', async () => {
    const test = fixture()
    const first = await test.service.start(startCommand({ commandId: 'concurrent-start-1' }))
    await test.scheduler.runNext()
    const second = await test.service.start(
      startCommand({
        commandId: 'concurrent-start-2',
        configurationSnapshot: { model: 'image-model-2' },
      }),
    )
    await test.scheduler.runNext()
    const selection = await test.queries.getSelection('workflow-1', 'node-1')
    if (!selection) throw new Error('expected selection')

    const results = await Promise.allSettled(
      [first, second].map((run, index) =>
        test.service.pinArtifact({
          type: 'pin_generation_artifact',
          commandId: `concurrent-pin-${index}`,
          workflowId: 'workflow-1',
          nodeId: 'node-1',
          runId: run.id,
          artifactId: `artifact:${run.id}:0`,
          expectedSelectionRevision: selection.revision,
        }),
      ),
    )
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    expect(results.filter((result) => result.status === 'rejected')).toMatchObject([
      { reason: { code: 'revision_conflict' } },
    ])
    expect(
      ['concurrent-pin-0', 'concurrent-pin-1'].filter((commandId) => test.store.snapshot().claims.has(commandId)),
    ).toHaveLength(1)
  })

  it.each([
    {
      name: 'artifact from another run',
      command: (first: GenerationRun, second: GenerationRun, revision: number) => ({
        type: 'pin_generation_artifact' as const,
        commandId: 'invalid-cross-run-artifact',
        workflowId: 'workflow-1',
        nodeId: 'node-1',
        runId: second.id,
        artifactId: `artifact:${first.id}:0`,
        expectedSelectionRevision: revision,
      }),
      code: 'artifact_invariant',
    },
    {
      name: 'run from another node',
      command: (first: GenerationRun, _second: GenerationRun, revision: number) => ({
        type: 'pin_generation_artifact' as const,
        commandId: 'invalid-cross-node-run',
        workflowId: 'workflow-1',
        nodeId: 'node-other',
        runId: first.id,
        artifactId: `artifact:${first.id}:0`,
        expectedSelectionRevision: revision,
      }),
      code: 'selection_invariant',
    },
  ])('rejects pin ownership mismatch: $name', async ({ command, code }) => {
    const test = fixture()
    const first = await test.service.start(startCommand({ commandId: 'ownership-start-1' }))
    await test.scheduler.runNext()
    const second = await test.service.start(
      startCommand({
        commandId: 'ownership-start-2',
        configurationSnapshot: { model: 'image-model-2' },
      }),
    )
    await test.scheduler.runNext()
    const selection = await test.queries.getSelection('workflow-1', 'node-1')
    if (!selection) throw new Error('expected selection')
    const candidate = command(first, second, selection.revision)
    await expect(test.service.pinArtifact(candidate)).rejects.toMatchObject({ code })
    expect(test.store.snapshot().claims.has(candidate.commandId)).toBe(false)
  })

  it('rolls back claim and run together when accepted event persistence fails', async () => {
    const test = fixture()
    test.store.failNextAppend = true
    await expect(test.service.start(startCommand())).rejects.toThrow('event append failed')
    expect(test.store.snapshot().runs).toHaveLength(0)
    expect(test.store.snapshot().claims).toHaveLength(0)
    expect(test.scheduler.scheduled).toHaveLength(0)
  })

  it('rejects a stale node revision before claiming a command or creating a run', async () => {
    const test = fixture()
    test.guard.withValidatedNodeRevision.mockRejectedValueOnce(
      new GenerationDomainError('revision_conflict', 'Node revision is stale.'),
    )
    await expect(test.service.start(startCommand())).rejects.toMatchObject({ code: 'revision_conflict' })
    expect(test.store.snapshot().runs).toHaveLength(0)
    expect(test.store.snapshot().claims).toHaveLength(0)
    expect(test.scheduler.scheduled).toHaveLength(0)
  })

  it('keeps an accepted run durable when scheduling fails and schedules it on command replay', async () => {
    const test = fixture()
    test.scheduler.failNext = true
    await expect(test.service.start(startCommand())).rejects.toThrow('durable enqueue failed')
    const [accepted] = [...test.store.snapshot().runs.values()]
    expect(accepted).toMatchObject({ status: 'accepted' })
    await expect(test.service.start(startCommand())).resolves.toMatchObject({ id: accepted?.id })
    expect(test.scheduler.scheduled).toHaveLength(1)
  })

  it('conflicts on a reused command id with a changed fingerprint', async () => {
    const test = fixture()
    await test.service.start(startCommand())
    await expect(
      test.service.start(startCommand({ inputSnapshot: { prompt: 'different paid request' } })),
    ).rejects.toMatchObject({ code: 'command_conflict' })
    expect(test.store.snapshot().runs).toHaveLength(1)
  })

  it('persists submission_unknown and never repeats a thrown paid submission', async () => {
    const test = fixture()
    test.executors.image.submit.mockRejectedValueOnce(new Error('connection lost after request bytes'))
    const accepted = await test.service.start(startCommand())
    await expect(test.scheduler.runNext()).rejects.toThrow('connection lost after request bytes')
    expect((await test.queries.getRun(accepted.id))?.status).toBe('submission_unknown')
    expect(test.executors.image.submit).toHaveBeenCalledTimes(1)

    const recovery = await test.service.recoverOnStartup()
    expect(recovery).toMatchObject([{ action: 'inspect_unknown_submission', scheduled: false }])
    await test.service.start(startCommand())
    expect(test.scheduler.scheduled).toHaveLength(1)
    expect((await test.scheduler.runNext()).status).toBe('submission_unknown')
    expect(test.executors.image.submit).toHaveBeenCalledTimes(1)
  })

  it('honors an explicit submission_unknown result without scheduling or resubmitting', async () => {
    const test = fixture()
    test.executors.image.submit.mockResolvedValueOnce({ disposition: 'submission_unknown' })
    const accepted = await test.service.start(startCommand())
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'submission_unknown' })
    expect(test.scheduler.scheduled).toHaveLength(0)
    await expect(test.service.reconcile(accepted.id)).resolves.toMatchObject({ status: 'submission_unknown' })
    expect(test.executors.image.submit).toHaveBeenCalledTimes(1)
  })

  it('durably distinguishes a known submit rejection from an unknown submission outcome', async () => {
    const test = fixture()
    test.executors.image.submit.mockResolvedValueOnce({
      disposition: 'failed',
      error: {
        code: 'provider_http_400',
        message: 'Provider rejected the text request.',
        retryable: false,
        providerCode: 'http',
        requestId: 'request-safe-1',
      },
    })
    const accepted = await test.service.start(startCommand())
    await expect(test.scheduler.runNext()).resolves.toMatchObject({
      id: accepted.id,
      status: 'failed',
      error: { code: 'provider_http_400', retryable: false },
    })
    expect((await test.queries.getRun(accepted.id))?.status).toBe('failed')
  })

  it('durably records cancellation reported during synchronous submission', async () => {
    const test = fixture()
    test.executors.image.submit.mockResolvedValueOnce({
      disposition: 'cancelled',
      cancellationReason: 'user',
    })
    const accepted = await test.service.start(startCommand())
    await expect(test.scheduler.runNext()).resolves.toMatchObject({
      id: accepted.id,
      status: 'cancelled',
      cancellationReason: 'user',
    })
  })

  it('persists provider binding before scheduling safe reconciliation and materializes success', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-a',
      providerTaskRoutingSnapshot: {
        contract: 'hoodmagic-seedance-2026-07-28',
        reconcilePath: '/v1/video/generations/{taskId}',
      },
    })
    test.executors.video.reconcile.mockImplementationOnce(async (run) => ({
      status: 'provider_succeeded',
      artifacts: [artifactFor(run)],
    }))
    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    const queued = await test.scheduler.runNext()
    expect(queued).toMatchObject({
      status: 'queued',
      providerBinding: { provider: 'provider-a', accountScope: 'account-a', providerTaskId: 'task-a' },
    })
    expect(test.store.snapshot().providerTaskRoutingSnapshots.get(accepted.id)).toEqual({
      contract: 'hoodmagic-seedance-2026-07-28',
      reconcilePath: '/v1/video/generations/{taskId}',
    })
    expect(test.store.snapshot().events.every((event) => !('providerTaskRoutingSnapshot' in event.payload))).toBe(true)
    expect(test.scheduler.scheduled[0]?.reason).toBe('reconcile')
    const succeeded = await test.scheduler.runNext()
    expect(succeeded.status).toBe('succeeded')
    expect(await test.queries.getArtifacts(accepted.id)).toHaveLength(1)
  })

  it('preserves a bound reconciliation timeout as submission_unknown without resubmitting', async () => {
    const test = fixture()
    test.executors.image.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'image-task',
      accountScope: 'profile-a',
      providerTaskId: 'task-a',
    })
    test.executors.image.reconcile.mockResolvedValueOnce({ status: 'submission_unknown' })

    const accepted = await test.service.start(startCommand())
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'queued' })
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'submission_unknown' })
    await expect(test.queries.getRun(accepted.id)).resolves.toMatchObject({ status: 'submission_unknown' })
    expect(test.executors.image.submit).toHaveBeenCalledTimes(1)
    expect(test.scheduler.scheduled).toHaveLength(0)
  })

  it('persists a safe partial-output summary through reconciliation and finalization', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-a',
    })
    test.executors.video.reconcile.mockImplementationOnce(async (run) => ({
      status: 'provider_succeeded',
      artifacts: [artifactFor(run)],
      outputSummary: { failedOutputCount: 1 },
    }))

    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    await test.scheduler.runNext()
    await expect(test.scheduler.runNext()).resolves.toMatchObject({
      status: 'succeeded',
      outputSummary: { failedOutputCount: 1 },
    })
    await expect(test.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'succeeded',
      outputSummary: { failedOutputCount: 1 },
    })
    const succeededEvent = (await test.queries.readEvents('workflow-1', 0, 100)).find(
      (event) => event.runId === accepted.id && event.type === 'run.succeeded',
    )
    expect(succeededEvent?.payload).toEqual({ artifactCount: 1, failedOutputCount: 1 })
    expect(JSON.stringify(succeededEvent)).not.toContain('task-a')
  })

  it('reschedules a retryable materialization failure while a provider-bound run is finalizing', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-a',
    })
    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    const queued = await test.scheduler.runNext()
    const running = await advance(test.store, queued, {
      type: 'advance',
      status: 'running',
      at: '2026-07-28T00:10:00.000Z',
    })
    const finalizing = await advance(test.store, running, {
      type: 'advance',
      status: 'finalizing',
      at: '2026-07-28T00:10:01.000Z',
    })
    test.scheduler.clear()
    test.executors.video.materialize.mockRejectedValueOnce(
      Object.assign(new Error('private routing sidecar is temporarily unavailable'), { retryable: true }),
    )

    await expect(test.service.reconcile(accepted.id)).resolves.toMatchObject({ status: 'finalizing' })
    expect(test.scheduler.scheduled).toHaveLength(1)
    expect(test.scheduler.scheduled[0]).toMatchObject({
      reference: { workflowId: finalizing.workflowId, runId: finalizing.id },
      reason: 'reconcile',
    })
  })

  it('fails an unrecoverable materialization failure instead of leaving the run finalizing', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-a',
    })
    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    const queued = await test.scheduler.runNext()
    const running = await advance(test.store, queued, {
      type: 'advance',
      status: 'running',
      at: '2026-07-28T00:11:00.000Z',
    })
    const finalizing = await advance(test.store, running, {
      type: 'advance',
      status: 'finalizing',
      at: '2026-07-28T00:11:01.000Z',
    })
    test.scheduler.clear()
    test.executors.video.materialize.mockRejectedValueOnce(
      Object.assign(new Error('controlled output is not recoverable'), {
        code: 'video_artifact_integrity_invalid',
        retryable: false,
      }),
    )

    await expect(test.service.reconcile(accepted.id)).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'reconcile_failed' },
    })
    await expect(test.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'reconcile_failed' },
    })
    expect(test.scheduler.scheduled).toHaveLength(0)
    const failedEvent = (await test.queries.readEvents(finalizing.workflowId, 0, 100)).find(
      (event) => event.runId === accepted.id && event.type === 'run.failed',
    )
    expect(failedEvent?.payload).toEqual({ code: 'reconcile_failed', retryable: true })
  })

  it('fails an unrecoverable materialization failure observed while reconciliation advances to finalizing', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-a',
    })
    test.executors.video.reconcile.mockResolvedValueOnce({ status: 'provider_succeeded' })
    test.executors.video.materialize.mockRejectedValueOnce(
      Object.assign(new Error('controlled output is not recoverable'), {
        code: 'video_artifact_integrity_invalid',
        retryable: false,
      }),
    )

    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'queued' })
    await expect(test.scheduler.runNext()).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'reconcile_failed' },
    })
    await expect(test.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'reconcile_failed' },
    })
    expect(test.scheduler.scheduled).toHaveLength(0)
  })

  it('rolls back artifacts, selection and terminal run together and resumes finalizing after a crash', async () => {
    const test = fixture()
    const accepted = await test.service.start(startCommand())
    test.store.failAppendType = 'run.succeeded'
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'finalizing' })
    expect(test.scheduler.scheduled).toHaveLength(1)
    expect(await test.queries.getRun(accepted.id)).toMatchObject({ status: 'finalizing', artifactIds: [] })
    expect(await test.queries.getArtifacts(accepted.id)).toEqual([])
    expect(await test.queries.getSelection('workflow-1', 'node-1')).toBeUndefined()

    // Simulate loss of only the in-memory queue on process exit. The durable
    // run must still recover, including the original transactional assertions.
    test.scheduler.clear()
    const recovered = await test.service.recoverOnStartup()
    expect(recovered).toMatchObject([{ action: 'materialize_artifacts', scheduled: true }])
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'succeeded' })
    expect(await test.queries.getArtifacts(accepted.id)).toHaveLength(1)
    expect(await test.queries.getSelection('workflow-1', 'node-1')).toMatchObject({ runId: accepted.id })
    expect(test.executors[accepted.mediaKind].submit).toHaveBeenCalledTimes(1)
  })

  it('does not fabricate a provider binding when acceptance identity is incomplete', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({ disposition: 'provider_accepted', provider: 'provider-a' })
    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    await expect(test.scheduler.runNext()).rejects.toMatchObject({ code: 'provider_result_invalid' })
    const persisted = await test.queries.getRun(accepted.id)
    expect(persisted).toMatchObject({ status: 'submission_unknown' })
    expect(persisted).not.toHaveProperty('providerBinding')
  })

  it('preserves provider ownership and records an unknown submission when another run reuses its task identity', async () => {
    const test = fixture()
    const binding = {
      disposition: 'provider_accepted' as const,
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-shared',
    }
    test.executors.video.submit.mockResolvedValueOnce(binding).mockResolvedValueOnce(binding)
    const first = await test.service.start(startCommand({ commandId: 'command-a', mediaKind: 'video', nodeId: 'node-a' }))
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'queued' })
    test.scheduler.clear()
    const second = await test.service.start(
      startCommand({ commandId: 'command-b', mediaKind: 'video', nodeId: 'node-b' }),
    )
    await expect(test.scheduler.runNext()).rejects.toMatchObject({ code: 'provider_binding_conflict' })
    expect(await test.queries.getRun(second.id)).toMatchObject({
      status: 'submission_unknown',
      error: { code: 'provider_binding_conflict', retryable: false },
    })
    expect(await test.queries.getRun(second.id)).not.toHaveProperty('providerBinding')
    expect(await test.queries.getRun(first.id)).toMatchObject({
      status: 'queued',
      providerBinding: { providerTaskId: binding.providerTaskId },
    })
    expect(test.scheduler.scheduled).toHaveLength(0)
    await expect(test.service.retry({
      type: 'retry_generation', commandId: 'retry-conflicting-binding', sourceRunId: second.id, mode: 'same_snapshot',
    })).rejects.toMatchObject({ code: 'illegal_transition' })
    await expect(test.service.reconcile(second.id)).resolves.toMatchObject({ status: 'submission_unknown' })
    expect(test.executors.video.submit).toHaveBeenCalledTimes(2)
    expect(test.executors.video.reconcile).not.toHaveBeenCalled()
  })

  it('records an unknown submission when persisting an accepted task binding rolls back', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted', provider: 'provider-a', accountScope: 'account-a', providerTaskId: 'task-save-fails',
    })
    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    test.store.failAppendType = 'provider.bound'
    await expect(test.scheduler.runNext()).rejects.toMatchObject({ code: 'SQLITE_BUSY' })
    expect(await test.queries.getRun(accepted.id)).toMatchObject({
      status: 'submission_unknown',
      error: { code: 'provider_binding_persistence_failed', retryable: false },
    })
    expect(await test.queries.getRun(accepted.id)).not.toHaveProperty('providerBinding')
    expect(test.scheduler.scheduled).toHaveLength(0)
    expect(test.executors.video.submit).toHaveBeenCalledTimes(1)
  })

  it('adopts a coordinator task after a binding crash without permitting another owner', async () => {
    const test = fixture()
    const toSubmitting = async (commandId: string, nodeId: string): Promise<GenerationRun> => {
      let current = await test.service.start(startCommand({ commandId, nodeId }))
      test.scheduler.clear()
      current = await advance(test.store, current, {
        type: 'advance',
        status: 'preparing',
        at: '2026-07-28T04:00:00.000Z',
      })
      current = await advance(test.store, current, {
        type: 'advance',
        status: 'prepared',
        at: '2026-07-28T04:00:01.000Z',
      })
      return advance(test.store, current, {
        type: 'advance',
        status: 'submitting',
        at: '2026-07-28T04:00:02.000Z',
      })
    }
    const first = await toSubmitting('command-adopt-a', 'node-adopt-a')
    const input = {
      workflowId: first.workflowId,
      runId: first.id,
      provider: 'hoodmagic-image-task',
      accountScope: 'profile-1',
      providerTaskId: 'task-already-paid',
    }

    const adopted = await test.service.adoptProviderBinding(input)
    await expect(test.service.adoptProviderBinding(input)).resolves.toEqual(adopted)
    expect(adopted).toMatchObject({
      status: 'submitting',
      providerBinding: {
        provider: 'hoodmagic-image-task',
        accountScope: 'profile-1',
        providerTaskId: 'task-already-paid',
      },
    })
    expect(test.store.snapshot().events.at(-1)).toMatchObject({
      runId: first.id,
      type: 'provider.bound',
      payload: { recoveryAdopted: true },
    })

    const second = await toSubmitting('command-adopt-b', 'node-adopt-b')
    await expect(test.service.adoptProviderBinding({ ...input, runId: second.id })).rejects.toMatchObject({
      code: 'provider_result_invalid',
      message: expect.stringContaining('already bound'),
    })
  })

  it('lets a concurrent success win over a late cancellation transition', async () => {
    const test = fixture()
    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-a',
    })
    const queued = await test.scheduler.runNext()
    test.scheduler.clear()

    let releaseCancel = (_value: CancelResult): void => undefined
    test.executors.video.cancel.mockImplementationOnce(
      async () =>
        new Promise<CancelResult>((resolve) => {
          releaseCancel = resolve
        }),
    )
    const cancelling = test.service.cancel({
      type: 'cancel_generation',
      commandId: 'cancel-1',
      runId: accepted.id,
      reason: 'user',
    })
    await vi.waitFor(() => expect(test.executors.video.cancel).toHaveBeenCalledTimes(1))

    const finalizing = await advance(test.store, queued, {
      type: 'advance',
      status: 'finalizing',
      at: '2026-07-28T01:00:00.000Z',
    })
    const artifact = artifactFor(finalizing)
    await test.store.transact(finalizing.workflowId, async (unitOfWork) => {
      await unitOfWork.putArtifacts([artifact])
      return unitOfWork.transitionRun(finalizing.id, finalizing.revision, {
        type: 'succeed',
        artifactIds: [artifact.id],
        at: '2026-07-28T01:00:01.000Z',
      })
    })
    releaseCancel({ disposition: 'cancelled' })
    await expect(cancelling).resolves.toMatchObject({ status: 'succeeded' })
  })

  it('discards prepared resources when cancellation wins before provider submission', async () => {
    const test = fixture()
    let releasePrepare = (_value: { prepared: boolean }): void => undefined
    test.executors.image.prepare.mockImplementationOnce(
      async () =>
        new Promise((resolve) => {
          releasePrepare = resolve
        }),
    )
    const accepted = await test.service.start(startCommand())
    const executing = test.scheduler.runNext()
    await vi.waitFor(() => expect(test.executors.image.prepare).toHaveBeenCalledTimes(1))

    await expect(
      test.service.cancel({
        type: 'cancel_generation',
        commandId: 'cancel-before-submit',
        runId: accepted.id,
        reason: 'user',
      }),
    ).resolves.toMatchObject({ status: 'cancelled' })
    const prepared = { prepared: true }
    releasePrepare(prepared)

    await expect(executing).resolves.toMatchObject({ status: 'cancelled' })
    expect(test.executors.image.discardPrepared).toHaveBeenCalledExactlyOnceWith(
      prepared,
      expect.objectContaining({ run: expect.objectContaining({ id: accepted.id, status: 'cancelled' }) }),
    )
    expect(test.executors.image.submit).not.toHaveBeenCalled()
  })

  it('persists a typed pre-submit validation failure and discards prepared resources once', async () => {
    const test = fixture()
    test.preSubmitValidator.validate.mockResolvedValueOnce({
      ok: false,
      error: {
        code: 'graph_validation_failed',
        message: 'The accepted graph snapshot is no longer resolvable.',
        retryable: false,
      },
    })
    const accepted = await test.service.start(startCommand())

    await expect(test.scheduler.runNext()).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'graph_validation_failed' },
    })

    expect(test.executors.image.discardPrepared).toHaveBeenCalledTimes(1)
    expect(test.executors.image.submit).not.toHaveBeenCalled()
    expect(test.store.snapshot().events.at(-1)).toMatchObject({ runId: accepted.id, type: 'run.failed' })
  })

  it('persists validator exceptions, discards prepared resources once, and rethrows the original error', async () => {
    const test = fixture()
    const validationError = new Error('catalog unavailable')
    test.preSubmitValidator.validate.mockRejectedValueOnce(validationError)
    const accepted = await test.service.start(startCommand())

    await expect(test.scheduler.runNext()).rejects.toBe(validationError)

    await expect(test.queries.getRun(accepted.id)).resolves.toMatchObject({
      status: 'failed',
      error: { code: 'prepare_failed' },
    })
    expect(test.executors.image.discardPrepared).toHaveBeenCalledTimes(1)
    expect(test.executors.image.submit).not.toHaveBeenCalled()
  })

  it('reports validator and cleanup failures together after the failed run is durable', async () => {
    const test = fixture()
    const validationError = new Error('catalog unavailable')
    const cleanupError = new Error('staging cleanup failed')
    test.preSubmitValidator.validate.mockRejectedValueOnce(validationError)
    test.executors.image.discardPrepared.mockRejectedValueOnce(cleanupError)
    const accepted = await test.service.start(startCommand())

    const execution = test.scheduler.runNext()

    await expect(execution).rejects.toMatchObject({
      errors: [validationError, cleanupError],
    })
    await expect(test.queries.getRun(accepted.id)).resolves.toMatchObject({ status: 'failed' })
    expect(test.executors.image.discardPrepared).toHaveBeenCalledTimes(1)
    expect(test.executors.image.submit).not.toHaveBeenCalled()
  })

  it('discards prepared resources when a non-terminal CAS race prevents validation failure persistence', async () => {
    const test = fixture()
    const validationError = new Error('catalog unavailable')
    test.preSubmitValidator.validate.mockImplementationOnce(async (run) => {
      await advance(test.store, run, {
        type: 'advance',
        status: 'submitting',
        at: '2026-07-28T00:00:10.000Z',
      })
      throw validationError
    })
    const accepted = await test.service.start(startCommand())

    const execution = test.scheduler.runNext()

    await expect(execution).rejects.toMatchObject({
      errors: [validationError, expect.objectContaining({ code: 'revision_conflict' })],
    })
    await expect(test.queries.getRun(accepted.id)).resolves.toMatchObject({ status: 'submitting' })
    expect(test.executors.image.discardPrepared).toHaveBeenCalledTimes(1)
    expect(test.executors.image.submit).not.toHaveBeenCalled()
  })

  it('claims a cancel command once and does not call the provider after terminal replay', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-a',
    })
    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    await test.scheduler.runNext()
    const command = {
      type: 'cancel_generation' as const,
      commandId: 'cancel-once',
      runId: accepted.id,
      reason: 'user' as const,
    }
    await expect(test.service.cancel(command)).resolves.toMatchObject({ status: 'cancelled' })
    await expect(test.service.cancel(command)).resolves.toMatchObject({ status: 'cancelled' })
    expect(test.executors.video.cancel).toHaveBeenCalledTimes(1)
    expect(test.store.snapshot().claims.get(command.commandId)?.runId).toBe(accepted.id)
  })

  it('persists provider failure through the same CAS transition and terminal event path', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-a',
    })
    test.executors.video.reconcile.mockResolvedValueOnce({
      status: 'failed',
      error: { code: 'provider_rejected', message: 'Provider rejected the task.', retryable: false },
    })
    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    await test.scheduler.runNext()
    const failed = await test.scheduler.runNext()
    expect(failed).toMatchObject({ status: 'failed', error: { code: 'provider_rejected', retryable: false } })
    expect(test.store.snapshot().events.at(-1)).toMatchObject({ runId: accepted.id, type: 'run.failed' })
  })

  it('durably closes an executor reconcile exception instead of losing the active run', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-reconcile-throw',
    })
    test.executors.video.reconcile.mockRejectedValueOnce(new Error('image task coordinator is temporarily unavailable'))
    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))

    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'queued' })
    await expect(test.scheduler.runNext()).resolves.toMatchObject({
      id: accepted.id,
      status: 'failed',
      error: { code: 'reconcile_failed', retryable: true },
    })
    expect(test.store.snapshot().events.at(-1)).toMatchObject({ runId: accepted.id, type: 'run.failed' })
  })

  it.each(['shutdown', 'lease_lost'] as const)(
    'keeps a provider-bound run recoverable when reconcile is interrupted by %s',
    async (reason) => {
      const test = fixture()
      test.executors.video.submit.mockResolvedValueOnce({
        disposition: 'provider_accepted',
        provider: 'provider-a',
        accountScope: 'account-a',
        providerTaskId: `task-${reason}`,
      })
      const interruption = Object.assign(new Error(`${reason} while reconciling`), { code: reason })
      test.executors.video.reconcile.mockRejectedValueOnce(interruption)
      const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))

      await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'queued' })
      await expect(test.scheduler.runNext()).rejects.toBe(interruption)

      await expect(test.queries.getRun(accepted.id)).resolves.toMatchObject({
        status: 'queued',
        providerBinding: { providerTaskId: `task-${reason}` },
      })
      expect(test.store.snapshot().events.at(-1)).toMatchObject({
        runId: accepted.id,
        type: 'run.retry_scheduled',
        payload: { reason, retryPolicy: 'startup_recovery' },
      })
      expect(test.scheduler.scheduled).toHaveLength(0)
    },
  )

  it('recovers safe stages but leaves an unbound unknown submission for inspection', async () => {
    const test = fixture()
    const first = await test.service.start(startCommand({ commandId: 'accepted-command', nodeId: 'node-a' }))
    const second = await test.service.start(startCommand({ commandId: 'unknown-command', nodeId: 'node-b' }))
    const third = await test.service.start(startCommand({ commandId: 'bound-command', nodeId: 'node-c' }))
    test.scheduler.clear()
    let unknown = await advance(test.store, second, {
      type: 'advance',
      status: 'preparing',
      at: '2026-07-28T02:00:00.000Z',
    })
    unknown = await advance(test.store, unknown, {
      type: 'advance',
      status: 'prepared',
      at: '2026-07-28T02:00:01.000Z',
    })
    unknown = await advance(test.store, unknown, {
      type: 'advance',
      status: 'submitting',
      at: '2026-07-28T02:00:02.000Z',
    })
    let bound = await advance(test.store, third, {
      type: 'advance',
      status: 'preparing',
      at: '2026-07-28T02:01:00.000Z',
    })
    bound = await advance(test.store, bound, {
      type: 'advance',
      status: 'prepared',
      at: '2026-07-28T02:01:01.000Z',
    })
    bound = await advance(test.store, bound, {
      type: 'advance',
      status: 'submitting',
      at: '2026-07-28T02:01:02.000Z',
    })
    bound = await advance(test.store, bound, {
      type: 'bind_provider',
      binding: {
        provider: 'provider-a',
        accountScope: 'account-a',
        providerTaskId: 'task-bound',
        boundAt: '2026-07-28T02:01:03.000Z',
      },
      at: '2026-07-28T02:01:03.000Z',
    })
    bound = await advance(test.store, bound, {
      type: 'advance',
      status: 'submission_unknown',
      at: '2026-07-28T02:01:04.000Z',
    })

    const recovered = await test.service.recoverOnStartup()
    expect(recovered.find((item) => item.run.id === first.id)).toMatchObject({
      action: 'resume_prepare',
      scheduled: true,
    })
    expect(recovered.find((item) => item.run.id === unknown.id)).toMatchObject({
      action: 'inspect_unknown_submission',
      scheduled: false,
      run: { status: 'submission_unknown' },
    })
    expect(recovered.find((item) => item.run.id === bound.id)).toMatchObject({
      action: 'inspect_unknown_submission',
      scheduled: true,
    })
    expect(test.scheduler.scheduled).toHaveLength(2)
    test.executors.image.reconcile.mockResolvedValueOnce({ status: 'queued' })
    const boundTask = test.scheduler.scheduled.find((task) => task.reference.runId === bound.id)
    await expect(boundTask?.operation()).resolves.toMatchObject({ status: 'queued' })
    expect(test.executors.image.reconcile).toHaveBeenCalledTimes(1)
    expect(test.executors.image.submit).toHaveBeenCalledTimes(0)
  })

  it.each(['accepted', 'preparing', 'prepared'] as const)(
    'durably interrupts a legacy %s run missing its graph snapshot before scheduling or provider work',
    async (status) => {
      const test = fixture()
      let legacy = await test.service.start(startCommand())
      test.scheduler.clear()
      if (status === 'preparing' || status === 'prepared') {
        legacy = await advance(test.store, legacy, {
          type: 'advance',
          status: 'preparing',
          at: '2026-07-28T02:10:00.000Z',
        })
      }
      if (status === 'prepared') {
        legacy = await advance(test.store, legacy, {
          type: 'advance',
          status: 'prepared',
          at: '2026-07-28T02:10:01.000Z',
        })
      }
      test.store.replaceRunForTest(withoutGraphSnapshot(legacy))

      await expect(test.service.recoverOnStartup()).resolves.toMatchObject([
        {
          run: {
            id: legacy.id,
            status: 'interrupted',
            interruptionReason: LEGACY_GRAPH_SNAPSHOT_MISSING_INTERRUPTION_REASON,
          },
          action: 'none',
          scheduled: false,
        },
      ])

      expect(test.scheduler.scheduled).toHaveLength(0)
      expect(test.executors.image.prepare).not.toHaveBeenCalled()
      expect(test.executors.image.submit).not.toHaveBeenCalled()
      expect(test.executors.image.reconcile).not.toHaveBeenCalled()
      expect(test.executors.image.materialize).not.toHaveBeenCalled()
      expect(test.store.snapshot().events.at(-1)).toMatchObject({
        runId: legacy.id,
        type: 'run.interrupted',
        payload: { reason: LEGACY_GRAPH_SNAPSHOT_MISSING_INTERRUPTION_REASON },
      })
    },
  )

  it('strict recovery interrupts an in-progress preparation instead of replaying an uncertain external step', async () => {
    const test = fixture()
    let preparing = await test.service.start(startCommand())
    test.scheduler.clear()
    preparing = await advance(test.store, preparing, {
      type: 'advance',
      status: 'preparing',
      at: '2026-07-28T02:15:00.000Z',
    })

    await expect(test.service.recoverOnStartup({ strict: true })).resolves.toMatchObject([
      {
        run: {
          id: preparing.id,
          status: 'interrupted',
          interruptionReason: UNCLEAN_PREPARATION_INTERRUPTION_REASON,
        },
        action: 'none',
        scheduled: false,
      },
    ])

    expect(test.scheduler.scheduled).toHaveLength(0)
    expect(test.executors.image.prepare).not.toHaveBeenCalled()
    expect(test.executors.image.submit).not.toHaveBeenCalled()
    expect(test.store.snapshot().events.at(-1)).toMatchObject({
      runId: preparing.id,
      type: 'run.interrupted',
      payload: { reason: UNCLEAN_PREPARATION_INTERRUPTION_REASON },
    })
  })

  it.each([
    ['queued', 'reconcile_provider'],
    ['running', 'reconcile_provider'],
    ['finalizing', 'materialize_artifacts'],
  ] as const)(
    'keeps provider-bound legacy %s recovery schedulable without a graph snapshot',
    async (status, action) => {
      const test = fixture()
      let bound = await test.service.start(startCommand({ mediaKind: 'video' }))
      test.scheduler.clear()
      bound = await advance(test.store, bound, {
        type: 'advance',
        status: 'preparing',
        at: '2026-07-28T02:20:00.000Z',
      })
      bound = await advance(test.store, bound, {
        type: 'advance',
        status: 'prepared',
        at: '2026-07-28T02:20:01.000Z',
      })
      bound = await advance(test.store, bound, {
        type: 'advance',
        status: 'submitting',
        at: '2026-07-28T02:20:02.000Z',
      })
      bound = await advance(test.store, bound, {
        type: 'bind_provider',
        binding: {
          provider: 'provider-a',
          accountScope: 'account-a',
          providerTaskId: `task-${status}`,
          boundAt: '2026-07-28T02:20:03.000Z',
        },
        at: '2026-07-28T02:20:03.000Z',
      })
      bound = await advance(test.store, bound, {
        type: 'advance',
        status: 'queued',
        at: '2026-07-28T02:20:04.000Z',
      })
      if (status === 'running' || status === 'finalizing') {
        bound = await advance(test.store, bound, {
          type: 'advance',
          status: 'running',
          at: '2026-07-28T02:20:05.000Z',
        })
      }
      if (status === 'finalizing') {
        bound = await advance(test.store, bound, {
          type: 'advance',
          status: 'finalizing',
          at: '2026-07-28T02:20:06.000Z',
        })
      }
      test.store.replaceRunForTest(withoutGraphSnapshot(bound))

      await expect(test.service.recoverOnStartup()).resolves.toMatchObject([
        { run: { id: bound.id, status }, action, scheduled: true },
      ])
      expect(test.scheduler.scheduled).toHaveLength(1)
    },
  )

  it('rebuilds prepared input locally and submits it once after restart', async () => {
    const test = fixture()
    let prepared = await test.service.start(startCommand())
    test.scheduler.clear()
    prepared = await advance(test.store, prepared, {
      type: 'advance',
      status: 'preparing',
      at: '2026-07-28T03:00:00.000Z',
    })
    prepared = await advance(test.store, prepared, {
      type: 'advance',
      status: 'prepared',
      at: '2026-07-28T03:00:01.000Z',
    })

    await expect(test.service.recoverOnStartup()).resolves.toMatchObject([
      { run: { id: prepared.id }, action: 'resume_submit', scheduled: true },
    ])
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'succeeded' })
    expect(test.executors.image.prepare).toHaveBeenCalledTimes(1)
    expect(test.executors.image.submit).toHaveBeenCalledTimes(1)
  })

  it('reconciles immediately after restart when binding was saved before the submitting crash', async () => {
    const test = fixture()
    let bound = await test.service.start(startCommand({ mediaKind: 'video' }))
    test.scheduler.clear()
    bound = await advance(test.store, bound, {
      type: 'advance',
      status: 'preparing',
      at: '2026-07-28T03:01:00.000Z',
    })
    bound = await advance(test.store, bound, {
      type: 'advance',
      status: 'prepared',
      at: '2026-07-28T03:01:01.000Z',
    })
    bound = await advance(test.store, bound, {
      type: 'advance',
      status: 'submitting',
      at: '2026-07-28T03:01:02.000Z',
    })
    bound = await advance(test.store, bound, {
      type: 'bind_provider',
      binding: {
        provider: 'provider-a',
        accountScope: 'account-a',
        providerTaskId: 'task-saved',
        boundAt: '2026-07-28T03:01:03.000Z',
      },
      at: '2026-07-28T03:01:03.000Z',
    })
    test.executors.video.reconcile.mockResolvedValueOnce({ status: 'queued' })

    await expect(test.service.recoverOnStartup()).resolves.toMatchObject([
      { run: { id: bound.id, status: 'submission_unknown' }, action: 'inspect_unknown_submission', scheduled: true },
    ])
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'queued' })
    expect(test.executors.video.reconcile).toHaveBeenCalledTimes(1)
    expect(test.executors.video.submit).toHaveBeenCalledTimes(0)
  })

  it('resumes reconciliation for a queued bound run without submitting again', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-queued',
    })
    const accepted = await test.service.start(startCommand({ mediaKind: 'video' }))
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'queued' })
    test.scheduler.clear()
    test.executors.video.reconcile.mockResolvedValueOnce({ status: 'running' })

    await expect(test.service.recoverOnStartup()).resolves.toMatchObject([
      { run: { id: accepted.id, status: 'queued' }, action: 'reconcile_provider', scheduled: true },
    ])
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ status: 'running' })
    expect(test.executors.video.submit).toHaveBeenCalledTimes(1)
    expect(test.executors.video.reconcile).toHaveBeenCalledTimes(1)
  })

  it('rechecks a failed provider result without resubmitting and preserves the original failure', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-recovery',
      providerTaskRoutingSnapshot: { contract: 'provider-route-v1' },
    })
    const source = await test.service.start(
      startCommand({
        commandId: 'recovery-source',
        mediaKind: 'video',
        configurationSnapshot: { model: 'video-model-1' },
      }),
    )
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ id: source.id, status: 'queued' })
    test.executors.video.reconcile.mockResolvedValueOnce({
      status: 'failed',
      error: {
        code: 'video_provider_contract_invalid',
        message: 'Provider result was temporarily undecodable.',
        retryable: false,
      },
    })
    const failedSource = await test.scheduler.runNext()

    const recovery = await test.service.reconcileProviderResult({
      type: 'reconcile_generation_result',
      commandId: 'recovery-command-1',
      sourceRunId: failedSource.id,
    })
    const duplicate = await test.service.reconcileProviderResult({
      type: 'reconcile_generation_result',
      commandId: 'recovery-command-2',
      sourceRunId: failedSource.id,
    })

    expect(recovery).toMatchObject({
      status: 'queued',
      submittedBy: 'recovery',
      retryMode: 'same_snapshot',
      retrySourceRunId: failedSource.id,
    })
    expect(recovery).not.toHaveProperty('providerBinding')
    expect(duplicate.id).toBe(recovery.id)
    expect(test.store.snapshot().runs).toHaveLength(2)
    expect(test.scheduler.scheduled).toHaveLength(1)
    expect(await test.queries.requireRun(failedSource.id)).toMatchObject({
      status: 'failed',
      error: { code: 'video_provider_contract_invalid' },
      providerBinding: { providerTaskId: 'task-recovery' },
    })

    test.executors.video.reconcile.mockResolvedValueOnce({ status: 'provider_succeeded' })
    const succeeded = await test.scheduler.runNext()

    expect(succeeded).toMatchObject({ id: recovery.id, status: 'succeeded' })
    expect(test.executors.video.submit).toHaveBeenCalledTimes(1)
    expect(test.executors.video.reconcile).toHaveBeenCalledTimes(2)
    expect(test.executors.video.materialize).toHaveBeenCalledTimes(1)
    expect(await test.queries.getArtifacts(recovery.id)).toEqual([
      expect.objectContaining({ runId: recovery.id, workflowId: recovery.workflowId, nodeId: recovery.nodeId }),
    ])

    const afterSuccess = await test.service.reconcileProviderResult({
      type: 'reconcile_generation_result',
      commandId: 'recovery-command-3',
      sourceRunId: failedSource.id,
    })
    expect(afterSuccess.id).toBe(recovery.id)
    expect(test.store.snapshot().runs).toHaveLength(2)
    expect(test.scheduler.scheduled).toHaveLength(0)
  })

  it('recovers a normal audio retry from its own receipt and preserves that owner after a recovery fails', async () => {
    const test = fixture()
    const first = await test.service.start(startCommand({ mediaKind: 'audio' }))
    await test.scheduler.runNext()
    const retry = await test.service.retry({ type: 'retry_generation', commandId: 'normal-audio-retry', sourceRunId: first.id, mode: 'same_snapshot' })
    test.scheduler.clear()
    test.store.replaceRunForTest({ ...retry, status: 'failed', artifactIds: [], error: { code: 'audio_result_save_failed', message: 'The retry has its own complete durable audio receipt.', retryable: false, recoveryAvailable: true } })
    const recovery = await test.service.reconcileProviderResult({ type: 'reconcile_generation_result', commandId: 'retry-local-recovery', sourceRunId: retry.id })
    expect(recovery).toMatchObject({ submittedBy: 'recovery', retrySourceRunId: retry.id, status: 'queued' })
    expect(await test.queries.requireRun(first.id)).toMatchObject({ status: 'succeeded' })
    expect(await test.queries.requireRun(retry.id)).toMatchObject({ status: 'failed', submittedBy: 'retry', retrySourceRunId: first.id })
    test.scheduler.clear()
    test.store.replaceRunForTest({ ...recovery, status: 'failed', artifactIds: [], error: { code: 'audio_result_save_failed', message: 'Local destination still unavailable.', retryable: false, recoveryAvailable: true } })
    const second = await test.service.reconcileProviderResult({ type: 'reconcile_generation_result', commandId: 'retry-second-local-recovery', sourceRunId: recovery.id })
    expect(second.id).not.toBe(recovery.id)
    expect(second).toMatchObject({ submittedBy: 'recovery', retrySourceRunId: retry.id, status: 'queued' })
    expect(test.executors.audio.submit).toHaveBeenCalledTimes(1)
    expect(test.store.snapshot().runs).toHaveLength(4)
  })

  it('allows a new provider-result recheck only after the previous recovery failed', async () => {
    const test = fixture()
    test.executors.video.submit.mockResolvedValueOnce({
      disposition: 'provider_accepted',
      provider: 'provider-a',
      accountScope: 'account-a',
      providerTaskId: 'task-recovery-retry',
      providerTaskRoutingSnapshot: { contract: 'provider-route-v1' },
    })
    await test.service.start(startCommand({ commandId: 'recovery-retry-source', mediaKind: 'video' }))
    await test.scheduler.runNext()
    const recoverableError = {
      code: 'video_provider_reconcile_failed',
      message: 'Provider result could not be queried.',
      retryable: false,
    }
    test.executors.video.reconcile.mockResolvedValueOnce({ status: 'failed', error: recoverableError })
    const failedSource = await test.scheduler.runNext()
    const firstRecovery = await test.service.reconcileProviderResult({
      type: 'reconcile_generation_result',
      commandId: 'recovery-retry-1',
      sourceRunId: failedSource.id,
    })
    test.executors.video.reconcile.mockResolvedValueOnce({ status: 'failed', error: recoverableError })
    await expect(test.scheduler.runNext()).resolves.toMatchObject({ id: firstRecovery.id, status: 'failed' })

    const secondRecovery = await test.service.reconcileProviderResult({
      type: 'reconcile_generation_result',
      commandId: 'recovery-retry-2',
      sourceRunId: failedSource.id,
    })

    expect(secondRecovery.id).not.toBe(firstRecovery.id)
    expect(secondRecovery).toMatchObject({
      status: 'queued',
      submittedBy: 'recovery',
      retrySourceRunId: failedSource.id,
    })
    expect(test.store.snapshot().runs).toHaveLength(3)
    expect(test.executors.video.submit).toHaveBeenCalledTimes(1)
  })

  it.each(['video_provider_task_identity_mismatch', 'video_provider_model_identity_mismatch'])(
    'does not recheck a failed run with explicit provider identity error %s',
    async (errorCode) => {
      const test = fixture()
      test.executors.video.submit.mockResolvedValueOnce({
        disposition: 'provider_accepted',
        provider: 'provider-a',
        accountScope: 'account-a',
        providerTaskId: 'task-identity-mismatch',
        providerTaskRoutingSnapshot: { contract: 'provider-route-v1' },
      })
      await test.service.start(startCommand({ commandId: `identity-source-${errorCode}`, mediaKind: 'video' }))
      await test.scheduler.runNext()
      test.executors.video.reconcile.mockResolvedValueOnce({
        status: 'failed',
        error: { code: errorCode, message: 'Provider identity did not match.', retryable: false },
      })
      const failedSource = await test.scheduler.runNext()

      await expect(
        test.service.reconcileProviderResult({
          type: 'reconcile_generation_result',
          commandId: `identity-recovery-${errorCode}`,
          sourceRunId: failedSource.id,
        }),
      ).rejects.toMatchObject({ code: 'provider_reconcile_recovery_ineligible' })
      expect(test.store.snapshot().runs).toHaveLength(1)
      expect(test.store.snapshot().claims.has(`identity-recovery-${errorCode}`)).toBe(false)
    },
  )

  it('retries from the immutable source snapshot and claims the retry id once', async () => {
    const test = fixture()
    const source = await test.service.start(startCommand())
    const terminal = await test.scheduler.runNext()
    expect(terminal.status).toBe('succeeded')
    const retry = await test.service.retry({
      type: 'retry_generation',
      commandId: 'retry-command',
      sourceRunId: source.id,
      mode: 'same_snapshot',
    })
    const replay = await test.service.retry({
      type: 'retry_generation',
      commandId: 'retry-command',
      sourceRunId: source.id,
      mode: 'same_snapshot',
    })
    expect(retry.id).toBe(replay.id)
    expect(retry.inputSnapshot).toEqual(source.inputSnapshot)
    expect(retry.graphSnapshot).toEqual(source.graphSnapshot)
    expect(retry).toMatchObject({ retryMode: 'same_snapshot', retrySourceRunId: source.id })
    expect(test.guard.withValidatedNodeRevision).toHaveBeenCalledTimes(1)
  })

  it('rejects a same-snapshot retry from a legacy source before claiming or creating a run', async () => {
    const test = fixture()
    const source = await test.service.start(startCommand())
    const terminal = await test.scheduler.runNext()
    test.store.replaceRunForTest(withoutGraphSnapshot(terminal))
    const before = test.store.snapshot()

    await expect(
      test.service.retry({
        type: 'retry_generation',
        commandId: 'retry-legacy-source',
        sourceRunId: source.id,
        mode: 'same_snapshot',
      }),
    ).rejects.toMatchObject({ code: 'invalid_snapshot' })

    expect(test.store.snapshot().runs).toEqual(before.runs)
    expect(test.store.snapshot().claims.has('retry-legacy-source')).toBe(false)
    expect(test.guard.withValidatedNodeRevision).toHaveBeenCalledTimes(1)
  })

  it('validates node revision for an explicit current-configuration retry', async () => {
    const test = fixture()
    const source = await test.service.start(startCommand())
    await test.scheduler.runNext()
    const retry = await test.service.retry({
      type: 'retry_generation',
      commandId: 'retry-current',
      sourceRunId: source.id,
      mode: 'current_node_configuration',
      inputSnapshot: { prompt: 'new prompt' },
      configurationSnapshot: { model: 'image-model-2' },
      expectedNodeRevision: 9,
    })
    expect(retry).toMatchObject({
      inputSnapshot: { prompt: 'new prompt' },
      configurationSnapshot: { model: 'image-model-2' },
      graphSnapshot: { workflowRevision: 9 },
      retryMode: 'current_node_configuration',
      retrySourceRunId: source.id,
      expectedNodeRevision: 9,
    })
    expect(test.guard.withValidatedNodeRevision).toHaveBeenCalledTimes(2)
  })

  it('persists a safe failed state when preparation rejects, while preserving the original rejection', async () => {
    const test = fixture()
    const failure = new Error('local preprocessing failed')
    test.executors.image.prepare.mockRejectedValueOnce(failure)
    const accepted = await test.service.start(startCommand())
    await expect(test.scheduler.runNext()).rejects.toBe(failure)
    expect(await test.queries.getRun(accepted.id)).toMatchObject({
      status: 'failed',
      error: { code: 'prepare_failed', retryable: true },
    })
  })
})

describe('GenerationQueryService', () => {
  it('reads durable run, artifact, selection and ordered event views with strict paging bounds', async () => {
    const test = fixture()
    const accepted = await test.service.start(startCommand())
    await test.scheduler.runNext()
    await expect(test.queries.getRun(accepted.id)).resolves.toMatchObject({ status: 'succeeded' })
    await expect(test.queries.listNodeRuns('workflow-1', 'node-1')).resolves.toMatchObject({
      items: [{ id: accepted.id }],
    })
    await expect(test.queries.getArtifacts(accepted.id)).resolves.toHaveLength(1)
    await expect(test.queries.getSelection('workflow-1', 'node-1')).resolves.toMatchObject({ runId: accepted.id })
    const events = await test.queries.readEvents('workflow-1', 0, 100)
    expect(events.map((event) => event.workflowSequence)).toEqual(events.map((_event, index) => index + 1))
    await expect(test.queries.getEventWatermark('workflow-1')).resolves.toBe(events.length)
    expect(() => test.queries.readEvents('workflow-1', -1, 100)).toThrow(RangeError)
    expect(() => test.queries.readEvents('workflow-1', 0, 1_001)).toThrow(RangeError)
  })

  it('returns undefined and an empty artifact view for an unknown run', async () => {
    const test = fixture()
    await expect(test.queries.getRun('missing')).resolves.toBeUndefined()
    await expect(test.queries.getArtifacts('missing')).resolves.toEqual([])
    await expect(test.queries.requireRun('missing')).rejects.toMatchObject({ name: 'GenerationRunNotFoundError' })
  })
})
