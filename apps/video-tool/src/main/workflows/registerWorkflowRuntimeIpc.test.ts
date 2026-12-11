import type { PersistedGenerationRunEvent } from '@hoodmagic/generation-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  WORKFLOW_RUNTIME_IPC_CHANNELS,
  WORKFLOW_RUNTIME_LIMITS,
  WorkflowRuntimeIpcValidationError,
} from '../../shared/ipc/workflowRuntime'
import {
  registerWorkflowRuntimeIpc,
  type WorkflowRuntimeIpcEvent,
  type WorkflowRuntimeIpcHandler,
  type WorkflowRuntimeIpcSender,
} from './registerWorkflowRuntimeIpc'
import {
  type WorkflowRuntimeDataSource,
  WorkflowRuntimeSubscriptionHub,
  WorkflowRuntimeSubscriptionOwnershipError,
} from './WorkflowRuntimeSubscriptionHub'

const timestamp = '2026-07-28T00:00:00.000Z'

const event = (workflowId: string, sequence: number): PersistedGenerationRunEvent => ({
  eventId: `${workflowId}-event-${sequence}`,
  workflowId,
  nodeId: `${workflowId}-node`,
  runId: `${workflowId}-run`,
  type: 'run.progressed',
  revision: sequence,
  occurredAt: timestamp,
  correlationId: `${workflowId}-correlation`,
  payload: {},
  workflowSequence: sequence,
  runSequence: sequence,
  persistedAt: timestamp,
})

const sourceFor = (events: readonly PersistedGenerationRunEvent[] = []): WorkflowRuntimeDataSource => ({
  readAtomicSnapshot: async (workflowId) => ({
    workflowId,
    documentProjection: { id: workflowId },
    runs: [],
    artifacts: [],
    selections: [],
    lastSequence: events.at(-1)?.workflowSequence ?? 0,
  }),
  readEventSlice: async (workflowId, afterSequence, limit) => ({
    events: events
      .filter((candidate) => candidate.workflowId === workflowId && candidate.workflowSequence > afterSequence)
      .slice(0, limit),
    watermark: events.filter((candidate) => candidate.workflowId === workflowId).at(-1)?.workflowSequence ?? 0,
  }),
})

class FakeSender implements WorkflowRuntimeIpcSender {
  readonly sent: Array<Readonly<{ channel: string; value: unknown }>> = []
  readonly mainFrame = {
    url: 'file:///renderer/index.html',
    parent: null,
    isDestroyed: () => this.destroyed,
    send: (channel: string, value: unknown) => this.send(channel, value),
  }
  private readonly destroyedListeners = new Set<() => void>()
  private destroyed = false

  constructor(readonly id: number) {}

  readonly isDestroyed = (): boolean => this.destroyed

  readonly send = (channel: string, value: unknown): void => {
    if (this.destroyed) throw new Error('sender destroyed')
    this.sent.push({ channel, value })
  }

  once(_event: 'destroyed', listener: () => void): void {
    this.destroyedListeners.add(listener)
  }

  removeListener(_event: 'destroyed', listener: () => void): void {
    this.destroyedListeners.delete(listener)
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    for (const listener of [...this.destroyedListeners]) listener()
    this.destroyedListeners.clear()
  }

  listenerCount(): number {
    return this.destroyedListeners.size
  }

  navigate(url: string): void {
    this.mainFrame.url = url
  }
}

const harness = () => {
  const handlers = new Map<string, WorkflowRuntimeIpcHandler>()
  const removed: string[] = []
  return {
    handlers,
    removed,
    registrar: {
      handle: (channel: string, handler: WorkflowRuntimeIpcHandler) => handlers.set(channel, handler),
      removeHandler: (channel: string) => {
        handlers.delete(channel)
        removed.push(channel)
      },
    },
  }
}

const invoke = (
  handlers: Map<string, WorkflowRuntimeIpcHandler>,
  channel: string,
  sender: FakeSender,
  ...args: unknown[]
): unknown =>
  handlers.get(channel)?.({ sender, senderFrame: sender.mainFrame } satisfies WorkflowRuntimeIpcEvent, ...args)

const subscribeRequest = (workflowId: string) => ({
  workflowId,
  afterSequence: 0,
  batchLimit: 10,
  maxBatchBytes: WORKFLOW_RUNTIME_LIMITS.batchBytesMaximum,
})

const trustTestSender = () => true

describe('registerWorkflowRuntimeIpc', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('rejects every request channel before parsing or reading when the sender frame is untrusted', () => {
    const ipc = harness()
    const source = sourceFor()
    const readSnapshot = vi.spyOn(source, 'readAtomicSnapshot')
    const hub = new WorkflowRuntimeSubscriptionHub({ source })
    const registration = registerWorkflowRuntimeIpc(ipc.registrar, hub, () => false)
    const sender = new FakeSender(0)

    for (const [channel, request] of [
      [WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot, { workflowId: 'workflow-untrusted' }],
      [WORKFLOW_RUNTIME_IPC_CHANNELS.readEvents, { workflowId: 'workflow-untrusted', afterSequence: 0, limit: 1 }],
      [WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents, subscribeRequest('workflow-untrusted')],
      [WORKFLOW_RUNTIME_IPC_CHANNELS.unsubscribeEvents, { subscriptionToken: 'not-owned' }],
    ] as const) {
      expect(() => invoke(ipc.handlers, channel, sender, request)).toThrow(/not trusted/u)
    }
    expect(readSnapshot).not.toHaveBeenCalled()
    expect(sender.listenerCount()).toBe(0)
    registration.dispose()
  })

  it('registers only the fixed request channels and strictly validates arguments', async () => {
    const ipc = harness()
    const hub = new WorkflowRuntimeSubscriptionHub({ source: sourceFor() })
    const registration = registerWorkflowRuntimeIpc(ipc.registrar, hub, trustTestSender)
    const sender = new FakeSender(1)

    expect([...ipc.handlers.keys()]).toEqual([
      WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot,
      WORKFLOW_RUNTIME_IPC_CHANNELS.readEvents,
      WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents,
      WORKFLOW_RUNTIME_IPC_CHANNELS.unsubscribeEvents,
    ])
    await expect(
      invoke(ipc.handlers, WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot, sender, {
        workflowId: 'workflow-a',
      }),
    ).resolves.toMatchObject({ workflowId: 'workflow-a', lastSequence: 0 })
    expect(() =>
      invoke(ipc.handlers, WORKFLOW_RUNTIME_IPC_CHANNELS.readEvents, sender, {
        workflowId: 'workflow-a',
        afterSequence: 0,
        limit: 10,
        unknown: true,
      }),
    ).toThrow(WorkflowRuntimeIpcValidationError)
    expect(() => invoke(ipc.handlers, WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot, sender)).toThrow(TypeError)

    registration.dispose()
  })

  it('returns the token before asynchronously replaying only to the subscribing sender', async () => {
    const ipc = harness()
    const events = [event('workflow-a', 1), event('workflow-b', 1)]
    const hub = new WorkflowRuntimeSubscriptionHub({
      source: sourceFor(events),
      createToken: () => 'subscription-a',
    })
    const registration = registerWorkflowRuntimeIpc(ipc.registrar, hub, trustTestSender)
    const owner = new FakeSender(10)
    const other = new FakeSender(11)

    const response = invoke(
      ipc.handlers,
      WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents,
      owner,
      subscribeRequest('workflow-a'),
    )
    expect(response).toEqual({
      ...subscribeRequest('workflow-a'),
      subscriptionToken: 'subscription-a',
    })
    expect(owner.sent).toEqual([])
    expect(other.sent).toEqual([])

    await vi.advanceTimersByTimeAsync(0)
    expect(owner.sent).toHaveLength(1)
    expect(owner.sent[0]).toMatchObject({
      channel: WORKFLOW_RUNTIME_IPC_CHANNELS.eventBatch,
      value: {
        subscriptionToken: 'subscription-a',
        workflowId: 'workflow-a',
        events: [{ workflowId: 'workflow-a', workflowSequence: 1 }],
      },
    })
    expect(other.sent).toEqual([])
    expect(owner.listenerCount()).toBe(1)

    registration.dispose()
  })

  it('prevents another renderer from unsubscribing an owned token', async () => {
    const ipc = harness()
    const hub = new WorkflowRuntimeSubscriptionHub({
      source: sourceFor([event('workflow-owner', 1)]),
      createToken: () => 'owned-token',
    })
    const registration = registerWorkflowRuntimeIpc(ipc.registrar, hub, trustTestSender)
    const owner = new FakeSender(20)
    const attacker = new FakeSender(21)
    invoke(ipc.handlers, WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents, owner, subscribeRequest('workflow-owner'))

    expect(() =>
      invoke(ipc.handlers, WORKFLOW_RUNTIME_IPC_CHANNELS.unsubscribeEvents, attacker, {
        subscriptionToken: 'owned-token',
      }),
    ).toThrow(WorkflowRuntimeSubscriptionOwnershipError)
    await vi.advanceTimersByTimeAsync(0)
    expect(owner.sent).toHaveLength(1)

    registration.dispose()
  })

  it('unsubscribes idempotent registration state and detaches the destroy listener', () => {
    const ipc = harness()
    const hub = new WorkflowRuntimeSubscriptionHub({
      source: sourceFor([event('workflow-unsubscribe', 1)]),
      createToken: () => 'unsubscribe-token',
    })
    const registration = registerWorkflowRuntimeIpc(ipc.registrar, hub, trustTestSender)
    const sender = new FakeSender(30)
    invoke(
      ipc.handlers,
      WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents,
      sender,
      subscribeRequest('workflow-unsubscribe'),
    )

    expect(
      invoke(ipc.handlers, WORKFLOW_RUNTIME_IPC_CHANNELS.unsubscribeEvents, sender, {
        subscriptionToken: 'unsubscribe-token',
      }),
    ).toEqual({ subscriptionToken: 'unsubscribe-token', unsubscribed: true })
    expect(sender.listenerCount()).toBe(0)
    expect(hub.hasSubscriptionsForSender('30')).toBe(false)

    registration.dispose()
  })

  it('cleans all sender subscriptions when the renderer is destroyed', async () => {
    const ipc = harness()
    const hub = new WorkflowRuntimeSubscriptionHub({
      source: sourceFor([event('workflow-destroyed', 1)]),
      createToken: (() => {
        let sequence = 0
        return () => `destroyed-token-${++sequence}`
      })(),
    })
    const registration = registerWorkflowRuntimeIpc(ipc.registrar, hub, trustTestSender)
    const sender = new FakeSender(40)
    invoke(ipc.handlers, WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents, sender, subscribeRequest('workflow-destroyed'))
    sender.destroy()
    await vi.advanceTimersByTimeAsync(0)

    expect(sender.sent).toEqual([])
    expect(hub.hasSubscriptionsForSender('40')).toBe(false)

    registration.dispose()
  })

  it('revalidates the captured main frame before every event batch send', async () => {
    const ipc = harness()
    const hub = new WorkflowRuntimeSubscriptionHub({
      source: sourceFor([event('workflow-navigation', 1)]),
      createToken: () => 'navigation-token',
      onFailure: vi.fn(),
    })
    const registration = registerWorkflowRuntimeIpc(
      ipc.registrar,
      hub,
      (request) => request.senderFrame?.url === 'file:///renderer/index.html',
    )
    const sender = new FakeSender(45)
    invoke(ipc.handlers, WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents, sender, subscribeRequest('workflow-navigation'))
    sender.navigate('https://attacker.example/')
    await vi.advanceTimersByTimeAsync(0)

    expect(sender.sent).toEqual([])
    expect(hub.hasSubscriptionsForSender('45')).toBe(false)
    registration.dispose()
  })

  it('disposes the hub, listeners, and all registered handlers exactly once', () => {
    const ipc = harness()
    const hub = new WorkflowRuntimeSubscriptionHub({
      source: sourceFor(),
      createToken: () => 'dispose-token',
    })
    const disposeHub = vi.spyOn(hub, 'dispose')
    const registration = registerWorkflowRuntimeIpc(ipc.registrar, hub, trustTestSender)
    const sender = new FakeSender(50)
    invoke(ipc.handlers, WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents, sender, subscribeRequest('workflow-dispose'))

    registration.dispose()
    registration.dispose()

    expect(disposeHub).toHaveBeenCalledOnce()
    expect(sender.listenerCount()).toBe(0)
    expect(ipc.handlers).toHaveProperty('size', 0)
    expect(ipc.removed).toEqual([
      WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot,
      WORKFLOW_RUNTIME_IPC_CHANNELS.readEvents,
      WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents,
      WORKFLOW_RUNTIME_IPC_CHANNELS.unsubscribeEvents,
    ])
  })
})
