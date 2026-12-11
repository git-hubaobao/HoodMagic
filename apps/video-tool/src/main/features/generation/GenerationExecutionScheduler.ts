import type {
  GenerationExecutionLease,
  GenerationExecutionScheduler as GenerationExecutionSchedulerPort,
  GenerationRun,
  GenerationRunReference,
  GenerationScheduleReason,
} from '@hoodmagic/generation-core'
import type { GenerationInFlightDiagnostics } from './GenerationInFlightRegistry'
import {
  GenerationInFlightRegistry,
  generationSchedulePriorityFor,
  generationSchedulePriorityRank,
} from './GenerationInFlightRegistry'

export type {
  GenerationInFlightDiagnostics,
  GenerationInFlightSummary,
  GenerationSchedulePriority,
} from './GenerationInFlightRegistry'
export { GenerationInFlightRegistry } from './GenerationInFlightRegistry'

type ScheduledOperation = Readonly<{
  reason: GenerationScheduleReason
  operation: () => Promise<GenerationRun>
  scheduledAt: number
  reconcileDelayApplied?: boolean
}>

type RunWorker = {
  readonly reference: GenerationRunReference
  pending: ScheduledOperation | undefined
  worker: Promise<void>
}

type ReadyExecution = {
  readonly key: string
  readonly state: RunWorker
  readonly scheduled: ScheduledOperation
  readonly sequence: number
  readonly promise: Promise<boolean>
  readonly resolve: (admitted: boolean) => void
  settled: boolean
  admitted: boolean | undefined
}

export type GenerationScheduledExecutionLease = Readonly<{
  lease: GenerationExecutionLease
  renew: () => Promise<GenerationExecutionLease | undefined>
  release: () => Promise<GenerationExecutionLease | undefined>
}>

export type GenerationScheduledExecutionLeaseAcquireResult =
  | Readonly<{ kind: 'acquired'; executionLease: GenerationScheduledExecutionLease }>
  | Readonly<{ kind: 'held'; retryAfterMs: number }>

export type GenerationExecutionStartedEvent = Readonly<{
  reference: GenerationRunReference
  reason: GenerationScheduleReason
  scheduledAt: number
  startedAt: number
}>

export type GenerationExecutionSchedulerOptions = Readonly<{
  reconcileDelayMs?: number
  delay?: (milliseconds: number) => Promise<void>
  now?: () => number
  maxConcurrentExecutions?: number
  maxConsecutiveUserDispatches?: number
  backgroundAgingMs?: number
  onRunUpdated?: (run: GenerationRun) => void
  onExecutionStarted?: (event: GenerationExecutionStartedEvent) => void
  onExecutionError?: (error: unknown, runId: string) => void
  onExecutionLeaseLost?: (reference: GenerationRunReference) => void
  onWorkerSettled?: (reference: GenerationRunReference) => void
  acquireExecutionLease?: (reference: GenerationRunReference) => Promise<GenerationScheduledExecutionLeaseAcquireResult>
  executionLeaseRenewIntervalMs?: number
}>

const workerKey = (reference: GenerationRunReference): string => `${reference.workflowId}\u0000${reference.runId}`

const defaultDelay = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds))

const defaultMaxConcurrentExecutions = 2

/**
 * A run-idempotent scheduler whose enqueue acknowledgement never waits for the
 * operation. An operation may therefore enqueue its own reconcile follow-up
 * without deadlocking or losing it. Each run has at most one coalesced pending
 * follow-up and is never executed concurrently with itself.
 */
export class GenerationExecutionScheduler implements GenerationExecutionSchedulerPort {
  private readonly workers = new Map<string, RunWorker>()
  private readonly reconcileDelayMs: number
  private readonly delay: (milliseconds: number) => Promise<void>
  private readonly onRunUpdated: (run: GenerationRun) => void
  private readonly onExecutionStarted: (event: GenerationExecutionStartedEvent) => void
  private readonly onExecutionError: (error: unknown, runId: string) => void
  private readonly onExecutionLeaseLost: (reference: GenerationRunReference) => void
  private readonly onWorkerSettled: (reference: GenerationRunReference) => void
  private readonly acquireExecutionLease:
    | ((reference: GenerationRunReference) => Promise<GenerationScheduledExecutionLeaseAcquireResult>)
    | undefined
  private readonly executionLeaseRenewIntervalMs: number
  private readonly registry: GenerationInFlightRegistry
  private readonly now: () => number
  private readonly maxConcurrentExecutions: number
  private readonly maxConsecutiveUserDispatches: number
  private readonly backgroundAgingMs: number
  private readonly readyExecutions: ReadyExecution[] = []
  private readonly shutdownController = new AbortController()
  private activeExecutionCount = 0
  private consecutiveUserDispatches = 0
  private starvationPreventionCount = 0
  private nextReadyExecutionSequence = 0
  private accepting = true

  constructor(options: GenerationExecutionSchedulerOptions = {}) {
    this.reconcileDelayMs = options.reconcileDelayMs ?? 1_000
    if (!Number.isSafeInteger(this.reconcileDelayMs) || this.reconcileDelayMs < 0) {
      throw new RangeError('reconcileDelayMs must be a non-negative safe integer.')
    }
    this.delay = options.delay ?? defaultDelay
    this.onRunUpdated = options.onRunUpdated ?? (() => undefined)
    this.onExecutionStarted = options.onExecutionStarted ?? (() => undefined)
    this.onExecutionError = options.onExecutionError ?? (() => undefined)
    this.onExecutionLeaseLost = options.onExecutionLeaseLost ?? (() => undefined)
    this.onWorkerSettled = options.onWorkerSettled ?? (() => undefined)
    this.acquireExecutionLease = options.acquireExecutionLease
    this.executionLeaseRenewIntervalMs = options.executionLeaseRenewIntervalMs ?? 10_000
    if (!Number.isSafeInteger(this.executionLeaseRenewIntervalMs) || this.executionLeaseRenewIntervalMs < 1) {
      throw new RangeError('executionLeaseRenewIntervalMs must be a positive safe integer.')
    }
    this.now = options.now ?? Date.now
    this.registry = new GenerationInFlightRegistry(this.now)
    this.maxConcurrentExecutions = options.maxConcurrentExecutions ?? defaultMaxConcurrentExecutions
    if (!Number.isSafeInteger(this.maxConcurrentExecutions) || this.maxConcurrentExecutions < 1) {
      throw new RangeError('maxConcurrentExecutions must be a positive safe integer.')
    }
    this.maxConsecutiveUserDispatches = options.maxConsecutiveUserDispatches ?? 8
    if (!Number.isSafeInteger(this.maxConsecutiveUserDispatches) || this.maxConsecutiveUserDispatches < 1) {
      throw new RangeError('maxConsecutiveUserDispatches must be a positive safe integer.')
    }
    this.backgroundAgingMs = options.backgroundAgingMs ?? 30_000
    if (!Number.isSafeInteger(this.backgroundAgingMs) || this.backgroundAgingMs < 0) {
      throw new RangeError('backgroundAgingMs must be a non-negative safe integer.')
    }
  }

  async schedule(
    reference: GenerationRunReference,
    reason: GenerationScheduleReason,
    operation: () => Promise<GenerationRun>,
  ): Promise<void> {
    const key = workerKey(reference)
    const current = this.workers.get(key)
    if (!this.accepting) throw new Error('Generation scheduler is shutting down.')
    const scheduled = Object.freeze({ reason, operation, scheduledAt: this.now() })
    if (current) {
      current.pending ??= scheduled
      return
    }
    const state: RunWorker = {
      reference: Object.freeze({ ...reference }),
      pending: scheduled,
      worker: Promise.resolve(),
    }
    this.workers.set(key, state)
    this.registry.register(key, state.reference, reason, scheduled.scheduledAt)
    state.worker = this.runWorker(key, state)
  }

  async waitForRun(runId: string): Promise<void> {
    while (true) {
      const workers = [...this.workers.values()].filter((worker) => worker.reference.runId === runId)
      if (workers.length === 0) return
      await Promise.all(workers.map((worker) => worker.worker))
    }
  }

  async waitForIdle(): Promise<void> {
    while (this.workers.size > 0) {
      await Promise.all([...this.workers.values()].map((worker) => worker.worker))
    }
  }

  async waitForIdleWithin(timeoutMs: number): Promise<boolean> {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0) {
      throw new RangeError('timeoutMs must be a non-negative safe integer.')
    }
    if (this.workers.size === 0) return true
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        this.waitForIdle().then(() => true),
        new Promise<false>((resolve) => {
          timeout = setTimeout(() => resolve(false), timeoutMs)
        }),
      ])
    } finally {
      if (timeout) clearTimeout(timeout)
    }
  }

  stopAccepting(): void {
    if (!this.accepting) return
    this.accepting = false
    this.shutdownController.abort()
    for (const ready of this.readyExecutions.splice(0)) this.settleReadyExecution(ready, false)
  }

  get isAccepting(): boolean {
    return this.accepting
  }

  diagnostics(): GenerationInFlightDiagnostics {
    return {
      ...this.registry.diagnostics(new Set(this.workers.keys())),
      readyCount: this.readyExecutions.length,
      activeExecutionCount: this.activeExecutionCount,
      consecutiveUserDispatches: this.consecutiveUserDispatches,
      starvationPreventionCount: this.starvationPreventionCount,
    }
  }

  attachCancellationSignal(runId: string): void {
    this.registry.attachCancellationSignal(runId)
  }

  detachCancellationSignal(runId: string): void {
    this.registry.detachCancellationSignal(runId)
  }

  hasRun(runId: string): boolean {
    return this.registry.hasRun(runId)
  }

  getActiveExecutionRunIds(): readonly string[] {
    return [...this.workers.values()].map((worker) => worker.reference.runId)
  }

  private async runWorker(key: string, state: RunWorker): Promise<void> {
    try {
      while (state.pending) {
        const scheduled = state.pending
        state.pending = undefined
        this.registry.queue(key, scheduled.reason, scheduled.scheduledAt)
        try {
          if (
            scheduled.reason === 'reconcile' &&
            !scheduled.reconcileDelayApplied &&
            this.reconcileDelayMs > 0 &&
            !(await this.waitForDelay(this.reconcileDelayMs))
          ) {
            break
          }
          const admission = this.requestExecutionAdmission(key, state, scheduled)
          const admitted = typeof admission === 'boolean' ? admission : await admission
          if (!admitted) break
          let releaseAdmission = true
          try {
            const leaseResult = this.acquireExecutionLease
              ? await this.acquireExecutionLease(state.reference)
              : undefined
            if (leaseResult?.kind === 'held') {
              if (!Number.isSafeInteger(leaseResult.retryAfterMs) || leaseResult.retryAfterMs < 1) {
                throw new RangeError('Execution lease retryAfterMs must be a positive safe integer.')
              }
              state.pending ??= Object.freeze({ ...scheduled, reconcileDelayApplied: true })
              releaseAdmission = false
              this.releaseExecutionAdmission()
              if (!(await this.waitForDelay(leaseResult.retryAfterMs))) break
              continue
            }
            const executionLease = leaseResult?.executionLease
            if (executionLease) this.registry.observeLease(key, executionLease.lease)
            this.registry.start(key, scheduled.reason, scheduled.scheduledAt)
            this.onExecutionStarted({
              reference: state.reference,
              reason: scheduled.reason,
              scheduledAt: scheduled.scheduledAt,
              startedAt: this.now(),
            })
            const stopRenewal = executionLease ? this.startLeaseRenewal(executionLease, state.reference) : undefined
            try {
              const run = await scheduled.operation()
              this.registry.observeRun(key, run)
              this.onRunUpdated(run)
            } finally {
              await stopRenewal?.()
              if (executionLease) {
                try {
                  const released = await executionLease.release()
                  if (!released) {
                    this.onExecutionError(
                      new Error(`Generation execution lease was lost before release for run ${state.reference.runId}.`),
                      state.reference.runId,
                    )
                  }
                } catch (error) {
                  this.onExecutionError(error, state.reference.runId)
                }
              }
            }
          } finally {
            if (releaseAdmission) this.releaseExecutionAdmission()
          }
        } catch (error) {
          this.onExecutionError(error, state.reference.runId)
        }
      }
    } finally {
      if (this.workers.get(key) === state) {
        this.workers.delete(key)
        this.registry.release(key)
        this.onWorkerSettled(state.reference)
      }
    }
  }

  private requestExecutionAdmission(
    key: string,
    state: RunWorker,
    scheduled: ScheduledOperation,
  ): boolean | Promise<boolean> {
    if (!this.accepting) return false
    let resolve: (admitted: boolean) => void = () => undefined
    const promise = new Promise<boolean>((resolveAdmission) => {
      resolve = resolveAdmission
    })
    const ready: ReadyExecution = {
      key,
      state,
      scheduled,
      sequence: this.nextReadyExecutionSequence,
      promise,
      resolve,
      settled: false,
      admitted: undefined,
    }
    this.nextReadyExecutionSequence += 1
    this.readyExecutions.push(ready)
    this.dispatchReadyExecutions()
    return ready.settled ? ready.admitted === true : ready.promise
  }

  private dispatchReadyExecutions(): void {
    while (this.activeExecutionCount < this.maxConcurrentExecutions) {
      const selection = this.selectReadyExecution()
      if (!selection) return
      const [ready] = this.readyExecutions.splice(selection.index, 1)
      if (!ready) continue
      if (this.workers.get(ready.key) !== ready.state) {
        this.settleReadyExecution(ready, false)
        continue
      }
      this.activeExecutionCount += 1
      if (generationSchedulePriorityFor(ready.scheduled.reason) === 'user') this.consecutiveUserDispatches += 1
      else this.consecutiveUserDispatches = 0
      if (selection.preventedStarvation) this.starvationPreventionCount += 1
      this.settleReadyExecution(ready, true)
    }
  }

  private selectReadyExecution(): Readonly<{ index: number; preventedStarvation: boolean }> | undefined {
    if (this.readyExecutions.length === 0) return undefined
    const now = this.now()
    const agedBackground = this.findReadyExecution(
      (ready) =>
        generationSchedulePriorityFor(ready.scheduled.reason) !== 'user' &&
        now - ready.scheduled.scheduledAt >= this.backgroundAgingMs,
      (left, right) => this.compareReadyExecutionAge(left, right),
    )
    if (agedBackground !== undefined) return { index: agedBackground, preventedStarvation: true }

    if (this.consecutiveUserDispatches >= this.maxConsecutiveUserDispatches) {
      const background = this.findReadyExecution(
        (ready) => generationSchedulePriorityFor(ready.scheduled.reason) !== 'user',
        (left, right) => this.compareReadyExecutionPriority(left, right),
      )
      if (background !== undefined) return { index: background, preventedStarvation: true }
    }

    const prioritized = this.findReadyExecution(
      () => true,
      (left, right) => this.compareReadyExecutionPriority(left, right),
    )
    return prioritized === undefined ? undefined : { index: prioritized, preventedStarvation: false }
  }

  private findReadyExecution(
    matches: (ready: ReadyExecution) => boolean,
    compare: (left: ReadyExecution, right: ReadyExecution) => number,
  ): number | undefined {
    let selected: number | undefined
    for (const [index, ready] of this.readyExecutions.entries()) {
      if (!matches(ready)) continue
      if (selected === undefined) {
        selected = index
        continue
      }
      const selectedReady = this.readyExecutions[selected]
      if (selectedReady && compare(ready, selectedReady) < 0) selected = index
    }
    return selected
  }

  private compareReadyExecutionPriority(left: ReadyExecution, right: ReadyExecution): number {
    const rankDifference =
      generationSchedulePriorityRank(generationSchedulePriorityFor(right.scheduled.reason)) -
      generationSchedulePriorityRank(generationSchedulePriorityFor(left.scheduled.reason))
    if (rankDifference !== 0) return rankDifference
    return this.compareReadyExecutionAge(left, right)
  }

  private compareReadyExecutionAge(left: ReadyExecution, right: ReadyExecution): number {
    if (left.scheduled.scheduledAt !== right.scheduled.scheduledAt) {
      return left.scheduled.scheduledAt < right.scheduled.scheduledAt ? -1 : 1
    }
    if (left.sequence === right.sequence) return 0
    return left.sequence < right.sequence ? -1 : 1
  }

  private settleReadyExecution(ready: ReadyExecution, admitted: boolean): void {
    if (ready.settled) return
    ready.settled = true
    ready.admitted = admitted
    ready.resolve(admitted)
  }

  private releaseExecutionAdmission(): void {
    this.activeExecutionCount = Math.max(0, this.activeExecutionCount - 1)
    this.dispatchReadyExecutions()
  }

  private startLeaseRenewal(
    executionLease: GenerationScheduledExecutionLease,
    reference: GenerationRunReference,
  ): () => Promise<void> {
    let stopped = false
    let lost = false
    let pending = Promise.resolve()
    const reportLost = (error: unknown): void => {
      if (lost) return
      lost = true
      clearInterval(timer)
      this.onExecutionLeaseLost(reference)
      this.onExecutionError(error, reference.runId)
    }
    const timer = setInterval(() => {
      pending = pending
        .then(async () => {
          if (stopped || lost) return
          const renewed = await executionLease.renew()
          if (!renewed) {
            reportLost(new Error(`Generation execution lease renewal was rejected for run ${reference.runId}.`))
          }
        })
        .catch(reportLost)
    }, this.executionLeaseRenewIntervalMs)
    timer.unref?.()
    return async () => {
      stopped = true
      clearInterval(timer)
      await pending
    }
  }

  private waitForDelay(milliseconds: number): Promise<boolean> {
    const signal = this.shutdownController.signal
    if (signal.aborted) return Promise.resolve(false)
    return new Promise<boolean>((resolve, reject) => {
      let settled = false
      const finish = (result: boolean): void => {
        if (settled) return
        settled = true
        signal.removeEventListener('abort', onAbort)
        resolve(result)
      }
      const onAbort = (): void => finish(false)
      signal.addEventListener('abort', onAbort, { once: true })
      this.delay(milliseconds).then(
        () => finish(true),
        (error: unknown) => {
          if (settled) return
          settled = true
          signal.removeEventListener('abort', onAbort)
          reject(error)
        },
      )
    })
  }
}
