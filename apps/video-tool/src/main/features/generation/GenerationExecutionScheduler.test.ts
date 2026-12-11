import type { GenerationRun } from '@hoodmagic/generation-core'
import { describe, expect, it, vi } from 'vitest'

import { GenerationExecutionScheduler } from './GenerationExecutionScheduler'

const run = (status: GenerationRun['status'], revision: number): GenerationRun =>
  ({
    id: 'run-1',
    commandId: 'command-1',
    commandFingerprint: 'fingerprint-1',
    workflowId: 'workflow-1',
    nodeId: 'node-1',
    mediaKind: 'image',
    status,
    submittedBy: 'user',
    submissionSequence: 0,
    expectedNodeRevision: 0,
    inputSnapshot: {},
    configurationSnapshot: {},
    artifactIds: [],
    revision,
    acceptedAt: '2026-07-28T00:00:00.000Z',
    updatedAt: '2026-07-28T00:00:00.000Z',
  }) as GenerationRun

const runFor = (runId: string, status: GenerationRun['status'], revision: number): GenerationRun => ({
  ...run(status, revision),
  id: runId,
})

describe('GenerationExecutionScheduler', () => {
  it('reports a bounded queue wait only when an execution is admitted', async () => {
    const started: unknown[] = []
    const now = vi.fn().mockReturnValueOnce(100).mockReturnValue(125)
    const scheduler = new GenerationExecutionScheduler({
      now,
      reconcileDelayMs: 0,
      onExecutionStarted: (event) => started.push(event),
    })

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'accepted', async () => run('succeeded', 1))
    await scheduler.waitForIdle()

    expect(started).toEqual([
      {
        reference: { workflowId: 'workflow-1', runId: 'run-1' },
        reason: 'accepted',
        scheduledAt: 100,
        startedAt: 125,
      },
    ])
  })

  it('keeps an operation-enqueued reconcile follow-up and never overlaps one run', async () => {
    const order: string[] = []
    let active = 0
    let maximumActive = 0
    const updates: GenerationRun[] = []
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      onRunUpdated: (value) => updates.push(value),
    })
    const reference = { workflowId: 'workflow-1', runId: 'run-1' }
    const reconcile = vi.fn(async () => {
      active += 1
      maximumActive = Math.max(maximumActive, active)
      order.push('reconcile')
      active -= 1
      return run('succeeded', 2)
    })
    const submit = async (): Promise<GenerationRun> => {
      active += 1
      maximumActive = Math.max(maximumActive, active)
      order.push('submit:start')
      await scheduler.schedule(reference, 'reconcile', reconcile)
      order.push('submit:end')
      active -= 1
      return run('queued', 1)
    }

    await scheduler.schedule(reference, 'accepted', submit)
    await scheduler.waitForRun('run-1')

    expect(order).toEqual(['submit:start', 'submit:end', 'reconcile'])
    expect(maximumActive).toBe(1)
    expect(reconcile).toHaveBeenCalledTimes(1)
    expect(updates.map((value) => value.status)).toEqual(['queued', 'succeeded'])
  })

  it('coalesces duplicate pending schedules while preserving the first follow-up', async () => {
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const scheduler = new GenerationExecutionScheduler({ reconcileDelayMs: 0 })
    const reference = { workflowId: 'workflow-1', runId: 'run-1' }
    const first = vi.fn(async () => run('succeeded', 2))
    const duplicate = vi.fn(async () => run('succeeded', 3))

    await scheduler.schedule(reference, 'accepted', async () => {
      await gate
      return run('queued', 1)
    })
    await scheduler.schedule(reference, 'reconcile', first)
    await scheduler.schedule(reference, 'replay', duplicate)
    release()
    await scheduler.waitForIdle()

    expect(first).toHaveBeenCalledTimes(1)
    expect(duplicate).not.toHaveBeenCalled()
  })

  it('isolates execution errors and waits only for the requested run', async () => {
    const failures: Array<{ error: unknown; runId: string }> = []
    let releaseOther = (): void => undefined
    const otherGate = new Promise<void>((resolve) => {
      releaseOther = resolve
    })
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      onExecutionError: (error, runId) => failures.push({ error, runId }),
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'accepted', async () => {
      throw new Error('safe failure')
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-2' }, 'accepted', async () => {
      await otherGate
      return { ...run('succeeded', 1), id: 'run-2' }
    })

    await scheduler.waitForRun('run-1')
    expect(failures).toMatchObject([{ runId: 'run-1', error: { message: 'safe failure' } }])
    releaseOther()
    await scheduler.waitForIdle()
  })

  it('rejects all schedules after shutdown, including follow-ups from an active worker', async () => {
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const failures: unknown[] = []
    const followUp = vi.fn(async () => run('succeeded', 2))
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      onExecutionError: (error) => failures.push(error),
    })
    const reference = { workflowId: 'workflow-1', runId: 'run-1' }
    await scheduler.schedule(reference, 'accepted', async () => {
      await gate
      await scheduler.schedule(reference, 'reconcile', followUp)
      return run('queued', 1)
    })
    scheduler.stopAccepting()
    release()

    await expect(
      scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-2' }, 'accepted', async () => run('accepted', 0)),
    ).rejects.toThrow('shutting down')
    await scheduler.waitForRun('run-1')
    expect(followUp).not.toHaveBeenCalled()
    expect(failures).toMatchObject([{ message: 'Generation scheduler is shutting down.' }])
    expect(scheduler.diagnostics()).toMatchObject({
      activeCount: 0,
      queuedCount: 0,
      runningCount: 0,
      orphanCount: 0,
    })
  })

  it.each([
    ['terminal', async () => run('succeeded', 1)],
    ['cancelled', async () => run('cancelled', 1)],
    ['timeout', async () => Promise.reject(Object.assign(new Error('timed out'), { code: 'timeout' }))],
    ['throw', async () => Promise.reject(new Error('executor failed'))],
  ])('releases registry state after a %s operation', async (_case, operation) => {
    let scheduler: GenerationExecutionScheduler
    scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      onWorkerSettled: ({ runId }) => scheduler.detachCancellationSignal(runId),
    })
    scheduler.attachCancellationSignal('run-1')

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'accepted', operation)
    await scheduler.waitForIdle()

    expect(scheduler.diagnostics()).toMatchObject({
      activeCount: 0,
      queuedCount: 0,
      runningCount: 0,
      cancellationSignalCount: 0,
      oldestAgeMs: 0,
      orphanCount: 0,
    })
  })

  it('keeps independent runs progressing while another run is delayed', async () => {
    let releaseDelay = (): void => undefined
    const delayGate = new Promise<void>((resolve) => {
      releaseDelay = resolve
    })
    const otherRun = vi.fn(async () => ({ ...run('succeeded', 1), id: 'run-2' }))
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 1,
      delay: async () => delayGate,
    })

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'reconcile', async () => run('succeeded', 1))
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-2' }, 'accepted', otherRun)
    await scheduler.waitForRun('run-2')

    expect(otherRun).toHaveBeenCalledTimes(1)
    expect(scheduler.diagnostics()).toMatchObject({ activeCount: 1, queuedCount: 1, runningCount: 0 })
    releaseDelay()
    await scheduler.waitForIdle()
  })

  it('admits user-triggered runs before queued recovery and reconcile work', async () => {
    const order: string[] = []
    let releaseBlocker = (): void => undefined
    const blockerGate = new Promise<void>((resolve) => {
      releaseBlocker = resolve
    })
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      maxConcurrentExecutions: 1,
      maxConsecutiveUserDispatches: 8,
      backgroundAgingMs: 10_000,
      now: () => 0,
    })

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'blocker' }, 'accepted', async () => {
      order.push('blocker')
      await blockerGate
      return runFor('blocker', 'succeeded', 1)
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'recovery' }, 'recovery', async () => {
      order.push('recovery')
      return runFor('recovery', 'succeeded', 1)
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'reconcile' }, 'reconcile', async () => {
      order.push('reconcile')
      return runFor('reconcile', 'succeeded', 1)
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'accepted' }, 'accepted', async () => {
      order.push('accepted')
      return runFor('accepted', 'succeeded', 1)
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'replay' }, 'replay', async () => {
      order.push('replay')
      return runFor('replay', 'succeeded', 1)
    })

    releaseBlocker()
    await scheduler.waitForIdle()

    expect(order).toEqual(['blocker', 'accepted', 'replay', 'recovery', 'reconcile'])
  })

  it('forces background progress after a bounded user dispatch burst', async () => {
    const order: string[] = []
    let releaseBlocker = (): void => undefined
    const blockerGate = new Promise<void>((resolve) => {
      releaseBlocker = resolve
    })
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      maxConcurrentExecutions: 1,
      maxConsecutiveUserDispatches: 2,
      backgroundAgingMs: 1_000_000,
      now: () => 0,
    })

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'blocker' }, 'recovery', async () => {
      order.push('blocker')
      await blockerGate
      return runFor('blocker', 'succeeded', 1)
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'background' }, 'reconcile', async () => {
      order.push('background')
      return runFor('background', 'succeeded', 1)
    })
    for (const runId of ['user-1', 'user-2', 'user-3']) {
      await scheduler.schedule({ workflowId: 'workflow-1', runId }, 'accepted', async () => {
        order.push(runId)
        return runFor(runId, 'succeeded', 1)
      })
    }

    releaseBlocker()
    await scheduler.waitForIdle()

    expect(order).toEqual(['blocker', 'user-1', 'user-2', 'background', 'user-3'])
    expect(scheduler.diagnostics().starvationPreventionCount).toBe(1)
  })

  it('drops queued work when shutdown begins while admitted work drains', async () => {
    let releaseBlocker = (): void => undefined
    const blockerGate = new Promise<void>((resolve) => {
      releaseBlocker = resolve
    })
    const queuedOperation = vi.fn(async () => runFor('queued', 'succeeded', 1))
    const scheduler = new GenerationExecutionScheduler({ reconcileDelayMs: 0, maxConcurrentExecutions: 1 })

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'blocker' }, 'accepted', async () => {
      await blockerGate
      return runFor('blocker', 'succeeded', 1)
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'queued' }, 'recovery', queuedOperation)
    expect(scheduler.diagnostics()).toMatchObject({ readyCount: 1, activeExecutionCount: 1 })

    scheduler.stopAccepting()
    releaseBlocker()
    await scheduler.waitForIdle()

    expect(queuedOperation).not.toHaveBeenCalled()
    expect(scheduler.diagnostics()).toMatchObject({ activeCount: 0, readyCount: 0, orphanCount: 0 })
  })

  it('uses the virtual clock for aged background admission and queue-wait diagnostics', async () => {
    let currentTime = 0
    const order: string[] = []
    let releaseBlocker = (): void => undefined
    const blockerGate = new Promise<void>((resolve) => {
      releaseBlocker = resolve
    })
    let backgroundDiagnostics: ReturnType<GenerationExecutionScheduler['diagnostics']> | undefined
    let scheduler: GenerationExecutionScheduler
    scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      maxConcurrentExecutions: 1,
      maxConsecutiveUserDispatches: 100,
      backgroundAgingMs: 50,
      now: () => currentTime,
      onRunUpdated: (value) => {
        if (value.id === 'background') backgroundDiagnostics = scheduler.diagnostics()
      },
    })

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'blocker' }, 'recovery', async () => {
      order.push('blocker')
      await blockerGate
      return runFor('blocker', 'succeeded', 1)
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'background' }, 'reconcile', async () => {
      order.push('background')
      return runFor('background', 'succeeded', 1)
    })

    currentTime = 75
    expect(scheduler.diagnostics()).toMatchObject({
      queuedCount: 1,
      readyCount: 1,
      oldestQueuedWaitMs: 75,
      entries: [
        expect.objectContaining({ runId: 'blocker' }),
        expect.objectContaining({
          runId: 'background',
          priority: 'background',
          enqueuedAt: 0,
          queueWaitMs: 75,
        }),
      ],
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'user' }, 'accepted', async () => {
      order.push('user')
      return runFor('user', 'succeeded', 1)
    })

    releaseBlocker()
    await scheduler.waitForIdle()

    expect(order).toEqual(['blocker', 'background', 'user'])
    expect(backgroundDiagnostics).toMatchObject({
      maximumObservedQueueWaitMs: 75,
      entries: expect.arrayContaining([
        expect.objectContaining({
          runId: 'background',
          startedAt: 75,
          queueWaitMs: 75,
        }),
      ]),
    })
  })

  it('measures queue wait from the individual operation enqueue time', async () => {
    let currentTime = 100
    let releaseDelay = (): void => undefined
    const delayGate = new Promise<void>((resolve) => {
      releaseDelay = resolve
    })
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 1,
      delay: async () => delayGate,
      now: () => currentTime,
    })

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'reconcile', async () => run('succeeded', 1))
    currentTime = 145
    releaseDelay()
    await scheduler.waitForIdle()

    expect(scheduler.diagnostics().maximumObservedQueueWaitMs).toBe(45)
  })

  it('reports bounded idle waits without cancelling active work', async () => {
    let release = (): void => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const scheduler = new GenerationExecutionScheduler({ reconcileDelayMs: 0 })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'accepted', async () => {
      await gate
      return run('succeeded', 1)
    })

    await expect(scheduler.waitForIdleWithin(0)).resolves.toBe(false)
    expect(scheduler.diagnostics().activeCount).toBe(1)
    release()
    await expect(scheduler.waitForIdleWithin(100)).resolves.toBe(true)
  })

  it('interrupts a pending reconcile delay when shutdown begins', async () => {
    const operation = vi.fn(async () => run('succeeded', 1))
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 1_000,
      delay: async () => new Promise<void>(() => undefined),
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'reconcile', operation)
    expect(scheduler.diagnostics()).toMatchObject({ activeCount: 1, queuedCount: 1 })

    scheduler.stopAccepting()

    await expect(scheduler.waitForIdleWithin(100)).resolves.toBe(true)
    expect(operation).not.toHaveBeenCalled()
    expect(scheduler.diagnostics()).toMatchObject({ activeCount: 0, orphanCount: 0 })
  })

  it('exposes only the command and provider-binding summary for an active provider run', async () => {
    let diagnosticsDuringUpdate: ReturnType<GenerationExecutionScheduler['diagnostics']> | undefined
    let scheduler: GenerationExecutionScheduler
    scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      onRunUpdated: () => {
        diagnosticsDuringUpdate = scheduler.diagnostics()
      },
    })
    const providerRun = {
      ...run('queued', 1),
      providerBinding: {
        provider: 'provider-1',
        accountScope: 'account-1',
        providerTaskId: 'provider-task-1',
        boundAt: '2026-07-28T00:00:00.000Z',
      },
    } as GenerationRun

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'accepted', async () => providerRun)
    await scheduler.waitForIdle()

    expect(diagnosticsDuringUpdate?.entries).toEqual([
      expect.objectContaining({
        workflowId: 'workflow-1',
        runId: 'run-1',
        commandId: 'command-1',
        providerBinding: {
          provider: 'provider-1',
          accountScope: 'account-1',
          providerTaskId: 'provider-task-1',
        },
      }),
    ])
    expect(diagnosticsDuringUpdate?.entries[0]).not.toHaveProperty('inputSnapshot')
    expect(diagnosticsDuringUpdate?.entries[0]).not.toHaveProperty('configurationSnapshot')
    expect(diagnosticsDuringUpdate?.entries[0]?.providerBinding).not.toHaveProperty('boundAt')
  })

  it('keeps provider execution queued until a held durable lease can be acquired', async () => {
    const operation = vi.fn(async () => run('succeeded', 1))
    const lease = {
      workflowId: 'workflow-1',
      runId: 'run-1',
      ownerId: 'host-b',
      acquiredAt: '2026-07-28T00:00:01.000Z',
      renewedAt: '2026-07-28T00:00:01.000Z',
      expiresAt: '2026-07-28T00:00:02.000Z',
      fencingToken: 2,
    } as const
    const acquireExecutionLease = vi
      .fn()
      .mockResolvedValueOnce({ kind: 'held', retryAfterMs: 1 })
      .mockResolvedValueOnce({
        kind: 'acquired',
        executionLease: {
          lease,
          renew: async () => lease,
          release: async () => ({ ...lease, releasedAt: '2026-07-28T00:00:02.000Z' }),
        },
      })
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      delay: async () => undefined,
      acquireExecutionLease,
    })

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'recovery', operation)
    await scheduler.waitForIdle()

    expect(acquireExecutionLease).toHaveBeenCalledTimes(2)
    expect(operation).toHaveBeenCalledTimes(1)
    expect(scheduler.diagnostics()).toMatchObject({ activeCount: 0, orphanCount: 0 })
  })

  it('interrupts a held-lease retry wait during shutdown', async () => {
    const operation = vi.fn(async () => run('succeeded', 1))
    const acquireExecutionLease = vi.fn(async () => ({ kind: 'held' as const, retryAfterMs: 30_000 }))
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      delay: async () => new Promise<void>(() => undefined),
      acquireExecutionLease,
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'recovery', operation)
    await vi.waitFor(() => expect(acquireExecutionLease).toHaveBeenCalledTimes(1))

    scheduler.stopAccepting()

    await expect(scheduler.waitForIdleWithin(100)).resolves.toBe(true)
    expect(operation).not.toHaveBeenCalled()
    expect(scheduler.diagnostics()).toMatchObject({ activeCount: 0, orphanCount: 0 })
  })

  it('renews and releases an acquired lease and exposes only its safe fence summary', async () => {
    let releaseOperation = (): void => undefined
    const operationGate = new Promise<void>((resolve) => {
      releaseOperation = resolve
    })
    const lease = {
      workflowId: 'workflow-1',
      runId: 'run-1',
      ownerId: 'host-a',
      acquiredAt: '2026-07-28T00:00:00.000Z',
      renewedAt: '2026-07-28T00:00:00.000Z',
      expiresAt: '2026-07-28T00:00:10.000Z',
      fencingToken: 7,
    } as const
    const renew = vi.fn(async () => lease)
    const release = vi.fn(async () => ({ ...lease, releasedAt: '2026-07-28T00:00:01.000Z' }))
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      executionLeaseRenewIntervalMs: 1,
      acquireExecutionLease: async () => ({
        kind: 'acquired',
        executionLease: { lease, renew, release },
      }),
    })

    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'accepted', async () => {
      await operationGate
      return run('succeeded', 1)
    })
    await vi.waitFor(() =>
      expect(scheduler.diagnostics().entries).toEqual([
        expect.objectContaining({ leaseOwnerId: 'host-a', leaseFencingToken: 7 }),
      ]),
    )
    await vi.waitFor(() => expect(renew).toHaveBeenCalled())
    releaseOperation()
    await scheduler.waitForIdle()

    expect(release).toHaveBeenCalledTimes(1)
    expect(scheduler.diagnostics()).toMatchObject({ activeCount: 0, orphanCount: 0 })
  })

  it('signals the active operation when lease renewal loses its fence', async () => {
    let releaseOperation = (): void => undefined
    const operationGate = new Promise<void>((resolve) => {
      releaseOperation = resolve
    })
    const lease = {
      workflowId: 'workflow-1',
      runId: 'run-1',
      ownerId: 'host-a',
      acquiredAt: '2026-07-28T00:00:00.000Z',
      renewedAt: '2026-07-28T00:00:00.000Z',
      expiresAt: '2026-07-28T00:00:10.000Z',
      fencingToken: 7,
    } as const
    const onExecutionLeaseLost = vi.fn()
    const failures: unknown[] = []
    const scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      executionLeaseRenewIntervalMs: 1,
      onExecutionLeaseLost,
      onExecutionError: (error) => failures.push(error),
      acquireExecutionLease: async () => ({
        kind: 'acquired',
        executionLease: {
          lease,
          renew: async () => undefined,
          release: async () => ({ ...lease, releasedAt: '2026-07-28T00:00:01.000Z' }),
        },
      }),
    })
    await scheduler.schedule({ workflowId: 'workflow-1', runId: 'run-1' }, 'accepted', async () => {
      await operationGate
      return run('succeeded', 1)
    })

    await vi.waitFor(() =>
      expect(onExecutionLeaseLost).toHaveBeenCalledWith({ workflowId: 'workflow-1', runId: 'run-1' }),
    )
    expect(failures).toEqual([expect.objectContaining({ message: expect.stringContaining('renewal was rejected') })])
    releaseOperation()
    await scheduler.waitForIdle()
    expect(scheduler.diagnostics()).toMatchObject({ activeCount: 0, orphanCount: 0 })
  })

  it('returns to zero active state after one thousand fake runs', async () => {
    let scheduler: GenerationExecutionScheduler
    scheduler = new GenerationExecutionScheduler({
      reconcileDelayMs: 0,
      onWorkerSettled: ({ runId }) => scheduler.detachCancellationSignal(runId),
    })

    await Promise.all(
      Array.from({ length: 1_000 }, async (_unused, index) => {
        const runId = `run-${index}`
        scheduler.attachCancellationSignal(runId)
        await scheduler.schedule({ workflowId: 'workflow-1', runId }, 'accepted', async () => ({
          ...run('succeeded', 1),
          id: runId,
          commandId: `command-${index}`,
        }))
      }),
    )
    await scheduler.waitForIdle()

    expect(scheduler.diagnostics()).toMatchObject({
      activeCount: 0,
      queuedCount: 0,
      runningCount: 0,
      cancellationSignalCount: 0,
      oldestAgeMs: 0,
      orphanCount: 0,
    })
  })
})
