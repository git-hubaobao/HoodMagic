import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'

import { atomicWriteJson } from '../persistence/atomicJson'

type LifecycleDrain = {
  promise: Promise<void>
  resolve: () => void
}

type WorkflowLifecycleState = {
  activeSubmissions: number
  closing: boolean
  drain?: LifecycleDrain
  deletionTail: Promise<void>
  currentDeletionEpoch: number
  activeDeletionEpoch: number | undefined
  pendingDeletions: number
  createdAt: number
}

export type WorkflowDeletionOwner = Readonly<{
  key: string
  epoch: number
}>

export type WorkflowLifecycleDiagnostics = Readonly<{
  disposed: boolean
  registryStateCount: number
  activeSubmissionCount: number
  pendingDeletionCount: number
  closingStateCount: number
  oldestStateAgeMs: number
}>

type WorkflowLifecycleTombstone = Readonly<{
  version: 1
  epoch: number
}>

const parseTombstoneEpoch = (key: string): number | undefined => {
  if (!existsSync(key)) return undefined
  try {
    const value = JSON.parse(readFileSync(key, 'utf8')) as Partial<WorkflowLifecycleTombstone>
    return value.version === 1 && Number.isSafeInteger(value.epoch) && (value.epoch ?? 0) > 0 ? value.epoch : 0
  } catch {
    return 0
  }
}

const persistTombstone = (key: string, epoch: number): Promise<void> => {
  mkdirSync(dirname(key), { recursive: true })
  return atomicWriteJson(key, { version: 1, epoch } satisfies WorkflowLifecycleTombstone)
}

const removeTombstone = (key: string): boolean => {
  try {
    rmSync(key, { force: true })
    return true
  } catch {
    return false
  }
}

const getDrain = (state: WorkflowLifecycleState): Promise<void> => {
  if (state.activeSubmissions === 0) return Promise.resolve()
  if (!state.drain) {
    let resolve!: () => void
    const promise = new Promise<void>((resolvePromise) => {
      resolve = resolvePromise
    })
    state.drain = { promise, resolve }
  }
  return state.drain.promise
}

export class WorkflowLifecycleClosedError extends Error {
  readonly workflowId: string

  constructor(workflowId: string) {
    super(`Workflow lifecycle is closed for deletion: ${workflowId}`)
    this.name = 'WorkflowLifecycleClosedError'
    this.workflowId = workflowId
  }
}

export class WorkflowLifecycleRegistryDisposedError extends Error {
  constructor() {
    super('Workflow lifecycle registry is disposed.')
    this.name = 'WorkflowLifecycleRegistryDisposedError'
  }
}

export class WorkflowLifecycleRegistry {
  private readonly states = new Map<string, WorkflowLifecycleState>()
  private disposed = false

  constructor(private readonly now: () => number = Date.now) {}

  withSubmissionLease<T>(key: string, workflowId: string, operation: () => Promise<T>): Promise<T> {
    if (this.disposed) return Promise.reject(new WorkflowLifecycleRegistryDisposedError())
    const state = this.getState(key)
    if (state.closing) {
      this.releaseIfIdle(key, state)
      return Promise.reject(new WorkflowLifecycleClosedError(workflowId))
    }

    state.activeSubmissions += 1
    const result = Promise.resolve().then(operation)
    return result.finally(() => {
      state.activeSubmissions -= 1
      if (state.activeSubmissions === 0 && state.drain) {
        const drain = state.drain
        delete state.drain
        drain.resolve()
      }
      this.releaseIfIdle(key, state)
    })
  }

  withDeletionGate<T>(key: string, operation: (owner: WorkflowDeletionOwner) => Promise<T>): Promise<T> {
    if (this.disposed) return Promise.reject(new WorkflowLifecycleRegistryDisposedError())
    const state = this.getState(key)
    const epoch = state.currentDeletionEpoch + 1
    state.currentDeletionEpoch = epoch
    state.closing = true
    state.pendingDeletions += 1
    const owner: WorkflowDeletionOwner = { key, epoch }
    const submissionsDrained = getDrain(state)
    const operationResult = state.deletionTail
      .catch(() => undefined)
      .then(() => persistTombstone(key, epoch))
      .then(() => submissionsDrained)
      .then(async () => {
        state.activeDeletionEpoch = epoch
        try {
          return await operation(owner)
        } finally {
          if (state.activeDeletionEpoch === epoch) state.activeDeletionEpoch = undefined
        }
      })
    const result = operationResult.finally(() => {
      state.pendingDeletions -= 1
      this.releaseIfIdle(key, state)
    })
    state.deletionTail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  reopen(key: string, owner: WorkflowDeletionOwner): boolean {
    if (this.disposed || owner.key !== key) return false
    const state = this.states.get(key)
    const currentEpoch = state?.currentDeletionEpoch ?? parseTombstoneEpoch(key)
    if (
      currentEpoch !== owner.epoch ||
      (state !== undefined && (state.activeDeletionEpoch !== undefined || state.pendingDeletions !== 0))
    ) {
      return false
    }
    if (!removeTombstone(key)) return false
    if (state) {
      state.closing = false
      this.releaseIfIdle(key, state)
    }
    return true
  }

  diagnostics(): WorkflowLifecycleDiagnostics {
    let activeSubmissionCount = 0
    let pendingDeletionCount = 0
    let closingStateCount = 0
    let oldestCreatedAt = this.now()
    for (const state of this.states.values()) {
      activeSubmissionCount += state.activeSubmissions
      pendingDeletionCount += state.pendingDeletions
      if (state.closing) closingStateCount += 1
      oldestCreatedAt = Math.min(oldestCreatedAt, state.createdAt)
    }
    return {
      disposed: this.disposed,
      registryStateCount: this.states.size,
      activeSubmissionCount,
      pendingDeletionCount,
      closingStateCount,
      oldestStateAgeMs: this.states.size === 0 ? 0 : Math.max(0, this.now() - oldestCreatedAt),
    }
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    const states = [...this.states.values()]
    await Promise.all(states.flatMap((state) => [getDrain(state), state.deletionTail.catch(() => undefined)]))
    this.states.clear()
  }

  private getState(key: string): WorkflowLifecycleState {
    const existing = this.states.get(key)
    if (existing) return existing
    const tombstoneEpoch = parseTombstoneEpoch(key)
    const created: WorkflowLifecycleState = {
      activeSubmissions: 0,
      closing: tombstoneEpoch !== undefined,
      deletionTail: Promise.resolve(),
      currentDeletionEpoch: tombstoneEpoch ?? 0,
      activeDeletionEpoch: undefined,
      pendingDeletions: 0,
      createdAt: this.now(),
    }
    this.states.set(key, created)
    return created
  }

  private releaseIfIdle(key: string, state: WorkflowLifecycleState): void {
    if (
      state.activeSubmissions === 0 &&
      state.pendingDeletions === 0 &&
      state.activeDeletionEpoch === undefined &&
      !state.drain &&
      this.states.get(key) === state
    ) {
      this.states.delete(key)
    }
  }
}

const defaultRegistry = new WorkflowLifecycleRegistry()

export const withWorkflowSubmissionLease = <T>(
  key: string,
  workflowId: string,
  operation: () => Promise<T>,
): Promise<T> => defaultRegistry.withSubmissionLease(key, workflowId, operation)

export const withWorkflowDeletionGate = <T>(
  key: string,
  operation: (owner: WorkflowDeletionOwner) => Promise<T>,
): Promise<T> => defaultRegistry.withDeletionGate(key, operation)

export const reopenWorkflowLifecycle = (key: string, owner: WorkflowDeletionOwner): boolean =>
  defaultRegistry.reopen(key, owner)

export const getWorkflowLifecycleDiagnostics = (): WorkflowLifecycleDiagnostics => defaultRegistry.diagnostics()
