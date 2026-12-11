import type { WorkflowNodeRun } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { CommandIdConflictError, WorkflowRunnerDisposedError } from './workflowRunnerErrors'
import { WorkflowRunnerInFlightRegistry } from './workflowRunnerInFlightRegistry'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((next) => {
    resolve = next
  })
  return { promise, resolve }
}

const run = (id: string) => ({ id }) as WorkflowNodeRun

describe('WorkflowRunnerInFlightRegistry', () => {
  it('deduplicates only an active command delivery and rejects conflicting reuse', async () => {
    const registry = new WorkflowRunnerInFlightRegistry()
    const pending = deferred<WorkflowNodeRun>()
    const operation = vi.fn(() => pending.promise)

    const first = registry.deliver('command-1', 'signature-1', operation)
    const duplicate = registry.deliver('command-1', 'signature-1', operation)

    expect(duplicate).toBe(first)
    await expect(registry.deliver('command-1', 'signature-2', operation)).rejects.toBeInstanceOf(CommandIdConflictError)
    expect(operation).toHaveBeenCalledTimes(1)

    pending.resolve(run('run-1'))
    await expect(first).resolves.toMatchObject({ id: 'run-1' })

    await expect(registry.deliver('command-1', 'signature-2', async () => run('run-2'))).resolves.toMatchObject({
      id: 'run-2',
    })
  })

  it('owns task bindings instead of leaking them through the runner', () => {
    const registry = new WorkflowRunnerInFlightRegistry()
    registry.bindTask('task-1', { workflowId: 'workflow-1', runId: 'run-1' })
    expect(registry.getTaskBinding('task-1')).toEqual({ workflowId: 'workflow-1', runId: 'run-1' })
    registry.releaseTask('task-1')
    expect(registry.getTaskBinding('task-1')).toBeUndefined()
  })

  it('waits for accepted commands and reconciliations while rejecting new work after dispose', async () => {
    const registry = new WorkflowRunnerInFlightRegistry()
    const command = deferred<WorkflowNodeRun>()
    const reconciliation = deferred<void>()
    const unsubscribeVideo = vi.fn()
    const unsubscribeImage = vi.fn()
    const accepted = registry.deliver('command-1', 'signature-1', () => command.promise)
    registry.trackReconciliation(reconciliation.promise)

    const firstDispose = registry.dispose([unsubscribeVideo, unsubscribeImage])
    const duplicateDispose = registry.dispose([unsubscribeVideo, unsubscribeImage])

    expect(duplicateDispose).toBe(firstDispose)
    expect(unsubscribeVideo).toHaveBeenCalledTimes(1)
    expect(unsubscribeImage).toHaveBeenCalledTimes(1)
    expect(() => registry.assertActive()).toThrow(WorkflowRunnerDisposedError)
    await expect(registry.deliver('command-2', 'signature-2', async () => run('run-2'))).rejects.toBeInstanceOf(
      WorkflowRunnerDisposedError,
    )

    command.resolve(run('run-1'))
    reconciliation.resolve()
    await expect(accepted).resolves.toMatchObject({ id: 'run-1' })
    await expect(firstDispose).resolves.toBeUndefined()
  })
})
