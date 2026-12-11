import type { GenerationRun, JsonObject } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'

import type {
  GetWorkflowRuntimeSnapshotRequest,
  ReadWorkflowEventsRequest,
  SubscribeWorkflowEventsRequest,
  SubscribeWorkflowEventsResponse,
  UnsubscribeWorkflowEventsRequest,
  WorkflowEventBatchDto,
  WorkflowEventPageDto,
  WorkflowRuntimeEventEnvelope,
  WorkflowRuntimeIpcApi,
  WorkflowRuntimeSnapshotDto,
} from '../../../shared/ipc/workflowRuntime'
import { WorkflowRuntimeController } from './workflowRuntimeController'
import { selectWorkflowRuntimeRun } from './workflowRuntimeState'

const timestamp = '2026-07-28T00:00:00.000Z'

const run = (workflowId: string, status: GenerationRun['status'] = 'accepted', revision = 0): GenerationRun => ({
  id: `${workflowId}-run`,
  commandId: `${workflowId}-command`,
  commandFingerprint: `${workflowId}-fingerprint`,
  workflowId,
  nodeId: `${workflowId}-node`,
  mediaKind: 'image',
  status,
  revision,
  submissionSequence: 0,
  inputSnapshot: {},
  configurationSnapshot: {},
  submittedBy: 'user',
  expectedNodeRevision: 0,
  artifactIds: [],
  acceptedAt: timestamp,
  updatedAt: timestamp,
})

const snapshot = (
  workflowId: string,
  lastSequence = 0,
  runs: readonly GenerationRun[] = [],
): WorkflowRuntimeSnapshotDto => ({
  workflowId,
  documentProjection: { id: workflowId, revision: 0 },
  runs,
  artifacts: [],
  selections: [],
  lastSequence,
})

const event = (
  workflowId: string,
  sequence: number,
  projectedRun: GenerationRun,
  payload: JsonObject = {},
): WorkflowRuntimeEventEnvelope => ({
  eventId: `${workflowId}-event-${sequence}`,
  workflowId,
  nodeId: projectedRun.nodeId,
  runId: projectedRun.id,
  type: sequence === 1 ? 'run.accepted' : 'run.status_changed',
  revision: projectedRun.revision,
  occurredAt: timestamp,
  correlationId: `${workflowId}-correlation`,
  payload: { ...payload, run: projectedRun },
  workflowSequence: sequence,
  runSequence: sequence,
  persistedAt: timestamp,
})

const batch = (
  workflowId: string,
  subscriptionToken: string,
  fromSequence: number,
  events: readonly WorkflowRuntimeEventEnvelope[],
): WorkflowEventBatchDto => ({
  subscriptionToken,
  workflowId,
  fromSequence,
  toSequence: events.at(-1)?.workflowSequence ?? fromSequence,
  events,
  resyncRequired: false,
})

type Deferred<T> = Readonly<{
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}>

const deferred = <T>(): Deferred<T> => {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve
    reject = onReject
  })
  return { promise, resolve, reject }
}

class FakeWorkflowRuntimeApi implements WorkflowRuntimeIpcApi {
  readonly snapshots = new Map<string, WorkflowRuntimeSnapshotDto>()
  readonly snapshotRequests: GetWorkflowRuntimeSnapshotRequest[] = []
  readonly subscribeRequests: SubscribeWorkflowEventsRequest[] = []
  readonly unsubscribeRequests: UnsubscribeWorkflowEventsRequest[] = []
  readonly listeners = new Set<(batch: WorkflowEventBatchDto) => void>()
  readonly tokenByWorkflow = new Map<string, string>()
  nextSnapshot: Promise<WorkflowRuntimeSnapshotDto> | undefined
  beforeSubscribeReturn:
    | ((request: SubscribeWorkflowEventsRequest, response: SubscribeWorkflowEventsResponse) => void)
    | undefined
  unsubscribeFailure: unknown = undefined
  private tokenSequence = 0

  async getWorkflowRuntimeSnapshot(request: GetWorkflowRuntimeSnapshotRequest): Promise<WorkflowRuntimeSnapshotDto> {
    this.snapshotRequests.push(request)
    if (this.nextSnapshot) {
      const pending = this.nextSnapshot
      this.nextSnapshot = undefined
      return pending
    }
    return this.snapshots.get(request.workflowId) ?? snapshot(request.workflowId)
  }

  async readWorkflowEvents(request: ReadWorkflowEventsRequest): Promise<WorkflowEventPageDto> {
    return {
      workflowId: request.workflowId,
      afterSequence: request.afterSequence,
      lastSequence: request.afterSequence,
      events: [],
      hasMore: false,
      resyncRequired: false,
    }
  }

  async subscribeWorkflowEvents(request: SubscribeWorkflowEventsRequest): Promise<SubscribeWorkflowEventsResponse> {
    this.subscribeRequests.push(request)
    const response = {
      ...request,
      subscriptionToken: `${request.workflowId}-token-${++this.tokenSequence}`,
    }
    this.tokenByWorkflow.set(request.workflowId, response.subscriptionToken)
    this.beforeSubscribeReturn?.(request, response)
    return response
  }

  async unsubscribeWorkflowEvents(
    request: UnsubscribeWorkflowEventsRequest,
  ): Promise<Readonly<{ subscriptionToken: string; unsubscribed: true }>> {
    this.unsubscribeRequests.push(request)
    if (this.unsubscribeFailure) throw this.unsubscribeFailure
    return { subscriptionToken: request.subscriptionToken, unsubscribed: true }
  }

  onWorkflowEventBatch(listener: (batch: WorkflowEventBatchDto) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  emit(value: WorkflowEventBatchDto): void {
    for (const listener of this.listeners) listener(value)
  }
}

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 8; turn += 1) await Promise.resolve()
}

const requireToken = (api: FakeWorkflowRuntimeApi, workflowId: string): string => {
  const token = api.tokenByWorkflow.get(workflowId)
  if (!token) throw new Error(`Missing subscription token for ${workflowId}.`)
  return token
}

describe('WorkflowRuntimeController', () => {
  it('loads snapshot before subscribing and applies replay/live projection batches', async () => {
    const api = new FakeWorkflowRuntimeApi()
    const workflowId = 'workflow-handshake'
    api.snapshots.set(workflowId, snapshot(workflowId, 0))
    const controller = new WorkflowRuntimeController({ workflowId, api })
    const listener = vi.fn()
    controller.subscribe(listener)

    await controller.start()
    expect(api.snapshotRequests).toEqual([{ workflowId }])
    expect(api.subscribeRequests).toEqual([
      {
        workflowId,
        afterSequence: 0,
        batchLimit: 200,
        maxBatchBytes: 256 * 1024,
      },
    ])
    const accepted = run(workflowId)
    api.emit(batch(workflowId, requireToken(api, workflowId), 0, [event(workflowId, 1, accepted)]))

    expect(controller.getSnapshot()).toMatchObject({ workflowId, status: 'ready', lastSequence: 1 })
    expect(selectWorkflowRuntimeRun(controller.getSnapshot(), accepted.id)).toEqual(accepted)
    expect(listener).toHaveBeenCalled()
    await controller.stop()
  })

  it('buffers replay arriving before the subscribe response exposes its token', async () => {
    const api = new FakeWorkflowRuntimeApi()
    const workflowId = 'workflow-early-replay'
    const accepted = run(workflowId)
    api.beforeSubscribeReturn = (_request, response) => {
      api.emit(batch(workflowId, response.subscriptionToken, 0, [event(workflowId, 1, accepted)]))
    }
    const controller = new WorkflowRuntimeController({ workflowId, api })

    await controller.start()

    expect(controller.getSnapshot().lastSequence).toBe(1)
    expect(selectWorkflowRuntimeRun(controller.getSnapshot(), accepted.id)).toEqual(accepted)
    await controller.stop()
  })

  it('coalesces repeated gaps into one in-flight snapshot resynchronization', async () => {
    const api = new FakeWorkflowRuntimeApi()
    const workflowId = 'workflow-gap'
    const controller = new WorkflowRuntimeController({ workflowId, api })
    await controller.start()
    const oldToken = requireToken(api, workflowId)
    const pendingSnapshot = deferred<WorkflowRuntimeSnapshotDto>()
    api.nextSnapshot = pendingSnapshot.promise
    const projected = run(workflowId, 'running', 3)

    api.emit(batch(workflowId, oldToken, 2, [event(workflowId, 3, projected)]))
    api.emit(batch(workflowId, oldToken, 3, [event(workflowId, 4, projected)]))
    api.emit(batch(workflowId, oldToken, 4, [event(workflowId, 5, projected)]))
    await settle()
    expect(api.snapshotRequests).toHaveLength(2)

    pendingSnapshot.resolve(snapshot(workflowId, 5, [projected]))
    await settle()

    expect(api.snapshotRequests).toHaveLength(2)
    expect(controller.getSnapshot()).toMatchObject({ status: 'ready', lastSequence: 5, resyncCount: 1 })
    expect(api.subscribeRequests).toHaveLength(2)
    await controller.stop()
  })

  it('keeps 100 workflow controllers isolated on one shared event transport', async () => {
    const api = new FakeWorkflowRuntimeApi()
    const controllers = Array.from({ length: 100 }, (_, index) => {
      const workflowId = `workflow-${index}`
      api.snapshots.set(workflowId, snapshot(workflowId))
      return new WorkflowRuntimeController({ workflowId, api })
    })
    await Promise.all(controllers.map((controller) => controller.start()))

    for (let index = 0; index < controllers.length; index += 1) {
      const workflowId = `workflow-${index}`
      const accepted = run(workflowId)
      api.emit(batch(workflowId, requireToken(api, workflowId), 0, [event(workflowId, 1, accepted)]))
    }

    for (let index = 0; index < controllers.length; index += 1) {
      const workflowId = `workflow-${index}`
      const controller = controllers[index]
      if (!controller) throw new Error(`Missing workflow controller ${index}.`)
      const state = controller.getSnapshot()
      expect(state.lastSequence).toBe(1)
      expect(state.runIds).toEqual([`${workflowId}-run`])
      expect(Object.values(state.runsById).every((candidate) => candidate.workflowId === workflowId)).toBe(true)
    }
    await Promise.all(controllers.map((controller) => controller.stop()))
    expect(api.listeners.size).toBe(0)
  })

  it('rotates tokens on reconnect and ignores stale subscription batches', async () => {
    const api = new FakeWorkflowRuntimeApi()
    const workflowId = 'workflow-reconnect'
    const controller = new WorkflowRuntimeController({ workflowId, api })
    await controller.start()
    const firstToken = requireToken(api, workflowId)
    const accepted = run(workflowId)
    api.emit(batch(workflowId, firstToken, 0, [event(workflowId, 1, accepted)]))
    api.snapshots.set(workflowId, snapshot(workflowId, 1, [accepted]))

    await controller.reconnect()
    const secondToken = requireToken(api, workflowId)
    const running = run(workflowId, 'running', 2)
    api.emit(batch(workflowId, firstToken, 1, [event(workflowId, 2, running)]))
    expect(controller.getSnapshot().lastSequence).toBe(1)
    api.emit(batch(workflowId, secondToken, 1, [event(workflowId, 2, running)]))

    expect(controller.getSnapshot().lastSequence).toBe(2)
    expect(selectWorkflowRuntimeRun(controller.getSnapshot(), running.id)?.status).toBe('running')
    expect(api.unsubscribeRequests).toContainEqual({ subscriptionToken: firstToken })
    await controller.stop()
  })

  it('unsubscribes transport and server token on stop without leaking listeners', async () => {
    const api = new FakeWorkflowRuntimeApi()
    const controller = new WorkflowRuntimeController({ workflowId: 'workflow-stop', api })
    await controller.start()
    const token = requireToken(api, 'workflow-stop')

    await controller.stop()
    await controller.stop()

    expect(api.listeners.size).toBe(0)
    expect(api.unsubscribeRequests).toEqual([{ subscriptionToken: token }])
  })

  it('can restart safely after stop without reusing a stale token or listener', async () => {
    const api = new FakeWorkflowRuntimeApi()
    const workflowId = 'workflow-restart'
    const controller = new WorkflowRuntimeController({ workflowId, api })
    await controller.start()
    const firstToken = requireToken(api, workflowId)
    await controller.stop()

    await controller.start()
    const secondToken = requireToken(api, workflowId)

    expect(secondToken).not.toBe(firstToken)
    expect(api.listeners.size).toBe(1)
    expect(api.subscribeRequests).toHaveLength(2)
    await controller.stop()
    expect(api.listeners.size).toBe(0)
    expect(api.unsubscribeRequests).toEqual([{ subscriptionToken: firstToken }, { subscriptionToken: secondToken }])
  })

  it('reports only a safe diagnostic summary and contains observer failures during cleanup', async () => {
    const api = new FakeWorkflowRuntimeApi()
    const onDiagnostic = vi.fn(() => {
      throw new Error('observer secret')
    })
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const controller = new WorkflowRuntimeController({ workflowId: 'workflow-diagnostic', api, onDiagnostic })
    await controller.start()
    api.unsubscribeFailure = new Error('provider secret')

    await expect(controller.stop()).resolves.toBeUndefined()

    expect(onDiagnostic).toHaveBeenCalledWith({
      code: 'unsubscribe_failed',
      workflowId: 'workflow-diagnostic',
    })
    expect(JSON.stringify(onDiagnostic.mock.calls)).not.toContain('provider secret')
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain('observer secret')
  })
})
