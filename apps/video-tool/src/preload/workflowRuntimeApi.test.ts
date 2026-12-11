import type { IpcRendererEvent } from 'electron'
import { describe, expect, it, vi } from 'vitest'

import { WORKFLOW_RUNTIME_IPC_CHANNELS } from '../shared/ipc/workflowRuntime'
import { createWorkflowRuntimeIpcApi } from './workflowRuntimeApi'

const event = {
  eventId: 'event-1',
  workflowId: 'workflow-1',
  nodeId: 'node-1',
  runId: 'run-1',
  type: 'run.accepted',
  revision: 0,
  occurredAt: '2026-07-28T00:00:00.000Z',
  correlationId: 'command-1',
  payload: {},
  workflowSequence: 1,
  runSequence: 1,
  persistedAt: '2026-07-28T00:00:00.001Z',
} as const

const fakeRenderer = (invoke: (channel: string, value: unknown) => Promise<unknown>) => {
  type TestListener = (event: IpcRendererEvent, value: unknown) => void
  const listeners = new Map<string, TestListener>()
  return {
    renderer: {
      invoke: vi.fn(invoke),
      on: vi.fn((channel: string, listener: TestListener) => {
        listeners.set(channel, listener)
      }),
      removeListener: vi.fn((channel: string, listener: TestListener) => {
        if (listeners.get(channel) === listener) listeners.delete(channel)
      }),
    },
    emit: (channel: string, value: unknown) => listeners.get(channel)?.({} as IpcRendererEvent, value),
  }
}

describe('workflow runtime preload API', () => {
  it('validates snapshot and replay responses at the isolated-world boundary', async () => {
    const { renderer } = fakeRenderer(async (channel) => {
      if (channel === WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot) {
        return {
          workflowId: 'workflow-1',
          documentProjection: { id: 'workflow-1', revision: 1 },
          runs: [],
          artifacts: [],
          selections: [],
          lastSequence: 1,
        }
      }
      return {
        workflowId: 'workflow-1',
        afterSequence: 0,
        lastSequence: 1,
        events: [event],
        hasMore: false,
        resyncRequired: false,
      }
    })
    const api = createWorkflowRuntimeIpcApi(renderer)

    await expect(api.getWorkflowRuntimeSnapshot({ workflowId: 'workflow-1' })).resolves.toMatchObject({
      workflowId: 'workflow-1',
      lastSequence: 1,
    })
    await expect(
      api.readWorkflowEvents({ workflowId: 'workflow-1', afterSequence: 0, limit: 20 }),
    ).resolves.toMatchObject({
      lastSequence: 1,
      events: [expect.objectContaining({ eventId: 'event-1' })],
    })
    expect(renderer.invoke).toHaveBeenNthCalledWith(1, WORKFLOW_RUNTIME_IPC_CHANNELS.getSnapshot, {
      workflowId: 'workflow-1',
    })
  })

  it('validates subscription acknowledgements and unsubscribe responses', async () => {
    const { renderer } = fakeRenderer(async (channel, value) => {
      const request = value as Record<string, unknown>
      if (channel === WORKFLOW_RUNTIME_IPC_CHANNELS.subscribeEvents) {
        return { ...request, subscriptionToken: 'subscription-1' }
      }
      return { subscriptionToken: request.subscriptionToken, unsubscribed: true }
    })
    const api = createWorkflowRuntimeIpcApi(renderer)
    const subscription = await api.subscribeWorkflowEvents({
      workflowId: 'workflow-1',
      afterSequence: 1,
      batchLimit: 20,
      maxBatchBytes: 16 * 1024,
    })
    await expect(api.unsubscribeWorkflowEvents({ subscriptionToken: subscription.subscriptionToken })).resolves.toEqual(
      { subscriptionToken: 'subscription-1', unsubscribed: true },
    )
  })

  it('delivers validated batches and removes the fixed listener idempotently', () => {
    const { renderer, emit } = fakeRenderer(async () => undefined)
    const api = createWorkflowRuntimeIpcApi(renderer)
    const listener = vi.fn()
    const unsubscribe = api.onWorkflowEventBatch(listener)

    emit(WORKFLOW_RUNTIME_IPC_CHANNELS.eventBatch, {
      subscriptionToken: 'subscription-1',
      workflowId: 'workflow-1',
      fromSequence: 0,
      toSequence: 1,
      events: [event],
      resyncRequired: false,
    })
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ toSequence: 1 }))
    unsubscribe()
    unsubscribe()
    expect(renderer.removeListener).toHaveBeenCalledOnce()
  })

  it('rejects malformed batches without exposing their payload', () => {
    const { renderer, emit } = fakeRenderer(async () => undefined)
    const api = createWorkflowRuntimeIpcApi(renderer)
    const listener = vi.fn()
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    api.onWorkflowEventBatch(listener)

    emit(WORKFLOW_RUNTIME_IPC_CHANNELS.eventBatch, {
      rawProviderResponse: 'secret-value',
    })
    expect(listener).not.toHaveBeenCalled()
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain('secret-value')
    consoleError.mockRestore()
  })
})
