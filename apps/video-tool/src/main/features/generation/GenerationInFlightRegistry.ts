import type {
  GenerationExecutionLease,
  GenerationRun,
  GenerationRunReference,
  GenerationScheduleReason,
} from '@hoodmagic/generation-core'

export type GenerationSchedulePriority = 'user' | 'recovery' | 'background'

export type GenerationInFlightSummary = Readonly<{
  workflowId: string
  runId: string
  reason: GenerationScheduleReason
  priority: GenerationSchedulePriority
  commandId?: string
  providerBinding?: Readonly<{
    provider: string
    accountScope: string
    providerTaskId: string
  }>
  createdAt: number
  enqueuedAt: number
  startedAt?: number
  queueWaitMs?: number
  leaseOwnerId?: string
  leaseFencingToken?: number
}>

export type GenerationInFlightRegistryDiagnostics = Readonly<{
  activeCount: number
  queuedCount: number
  runningCount: number
  cancellationSignalCount: number
  oldestAgeMs: number
  oldestQueuedWaitMs: number
  orphanCount: number
  maximumObservedQueueWaitMs: number
  entries: readonly GenerationInFlightSummary[]
}>

export type GenerationInFlightDiagnostics = GenerationInFlightRegistryDiagnostics &
  Readonly<{
    readyCount: number
    activeExecutionCount: number
    consecutiveUserDispatches: number
    starvationPreventionCount: number
  }>

type MutableInFlightSummary = {
  workflowId: string
  runId: string
  reason: GenerationScheduleReason
  priority: GenerationSchedulePriority
  commandId?: string
  providerBinding?: GenerationInFlightSummary['providerBinding']
  createdAt: number
  enqueuedAt: number
  startedAt?: number
  queueWaitMs?: number
  leaseOwnerId?: string
  leaseFencingToken?: number
}

export const generationSchedulePriorityFor = (reason: GenerationScheduleReason): GenerationSchedulePriority => {
  if (reason === 'accepted' || reason === 'replay') return 'user'
  if (reason === 'recovery') return 'recovery'
  return 'background'
}

export const generationSchedulePriorityRank = (priority: GenerationSchedulePriority): number => {
  if (priority === 'user') return 2
  if (priority === 'recovery') return 1
  return 0
}

export class GenerationInFlightRegistry {
  private readonly entries = new Map<string, MutableInFlightSummary>()
  private readonly cancellationSignals = new Set<string>()
  private maximumObservedQueueWaitMs = 0

  constructor(private readonly now: () => number = Date.now) {}

  register(key: string, reference: GenerationRunReference, reason: GenerationScheduleReason, enqueuedAt: number): void {
    this.entries.set(key, {
      workflowId: reference.workflowId,
      runId: reference.runId,
      reason,
      priority: generationSchedulePriorityFor(reason),
      createdAt: this.now(),
      enqueuedAt,
    })
  }

  start(key: string, reason: GenerationScheduleReason, scheduledAt: number): void {
    const entry = this.entries.get(key)
    if (!entry) return
    const startedAt = this.now()
    const queueWaitMs = Math.max(0, startedAt - scheduledAt)
    entry.reason = reason
    entry.priority = generationSchedulePriorityFor(reason)
    entry.startedAt = startedAt
    entry.queueWaitMs = queueWaitMs
    this.maximumObservedQueueWaitMs = Math.max(this.maximumObservedQueueWaitMs, queueWaitMs)
  }

  observeRun(key: string, run: GenerationRun): void {
    const entry = this.entries.get(key)
    if (!entry) return
    entry.commandId = run.commandId
    if (run.providerBinding) {
      entry.providerBinding = Object.freeze({
        provider: run.providerBinding.provider,
        accountScope: run.providerBinding.accountScope,
        providerTaskId: run.providerBinding.providerTaskId,
      })
    } else delete entry.providerBinding
  }

  observeLease(key: string, lease: GenerationExecutionLease): void {
    const entry = this.entries.get(key)
    if (!entry) return
    entry.leaseOwnerId = lease.ownerId
    entry.leaseFencingToken = lease.fencingToken
  }

  queue(key: string, reason: GenerationScheduleReason, enqueuedAt: number): void {
    const entry = this.entries.get(key)
    if (!entry) return
    entry.reason = reason
    entry.priority = generationSchedulePriorityFor(reason)
    entry.enqueuedAt = enqueuedAt
    delete entry.startedAt
    delete entry.queueWaitMs
  }

  release(key: string): void {
    this.entries.delete(key)
  }

  attachCancellationSignal(runId: string): void {
    this.cancellationSignals.add(runId)
  }

  detachCancellationSignal(runId: string): void {
    this.cancellationSignals.delete(runId)
  }

  hasRun(runId: string): boolean {
    return [...this.entries.values()].some((entry) => entry.runId === runId)
  }

  diagnostics(workerKeys: ReadonlySet<string>): GenerationInFlightRegistryDiagnostics {
    const now = this.now()
    const entries = [...this.entries.entries()]
    const queuedEntries = entries.filter(([, entry]) => entry.startedAt === undefined)
    const activeRunIds = new Set(entries.map(([, entry]) => entry.runId))
    const orphanCount =
      entries.filter(([key]) => !workerKeys.has(key)).length +
      [...workerKeys].filter((key) => !this.entries.has(key)).length +
      [...this.cancellationSignals].filter((runId) => !activeRunIds.has(runId)).length
    return {
      activeCount: entries.length,
      queuedCount: queuedEntries.length,
      runningCount: entries.filter(([, entry]) => entry.startedAt !== undefined).length,
      cancellationSignalCount: this.cancellationSignals.size,
      oldestAgeMs:
        entries.length === 0 ? 0 : Math.max(0, now - Math.min(...entries.map(([, entry]) => entry.createdAt))),
      oldestQueuedWaitMs:
        queuedEntries.length === 0
          ? 0
          : Math.max(0, now - Math.min(...queuedEntries.map(([, entry]) => entry.enqueuedAt))),
      orphanCount,
      maximumObservedQueueWaitMs: this.maximumObservedQueueWaitMs,
      entries: entries.map(([, entry]) =>
        Object.freeze({
          workflowId: entry.workflowId,
          runId: entry.runId,
          reason: entry.reason,
          priority: entry.priority,
          createdAt: entry.createdAt,
          enqueuedAt: entry.enqueuedAt,
          ...(entry.commandId === undefined ? {} : { commandId: entry.commandId }),
          ...(entry.providerBinding === undefined ? {} : { providerBinding: entry.providerBinding }),
          ...(entry.startedAt === undefined ? {} : { startedAt: entry.startedAt }),
          queueWaitMs: entry.queueWaitMs ?? Math.max(0, now - entry.enqueuedAt),
          ...(entry.leaseOwnerId === undefined ? {} : { leaseOwnerId: entry.leaseOwnerId }),
          ...(entry.leaseFencingToken === undefined ? {} : { leaseFencingToken: entry.leaseFencingToken }),
        }),
      ),
    }
  }
}
