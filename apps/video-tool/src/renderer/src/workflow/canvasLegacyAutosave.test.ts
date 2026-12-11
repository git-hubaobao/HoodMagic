import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'

import { flushWorkflowOnDispose, isOfflinePersistenceError, WorkflowAutosaveQueue } from './canvasLegacyAutosave'

const renamedWorkflow = (name: string) => ({
  ...createPrimaryWorkflow('canvas-autosave-contract'),
  name,
})

describe('workflow autosave durability contract', () => {
  it('waits for an already dispatched write even after a conflict pauses the queue', async () => {
    const initial = renamedWorkflow('Initial')
    let fail!: (error: Error) => void
    const queue = new WorkflowAutosaveQueue(initial, () => new Promise((_resolve, reject) => { fail = reject }))
    queue.enqueue({ ...initial, name: 'local draft' })
    queue.reportConflict(new Error('Workflow revision is stale.'))
    let settled = false
    const waiting = queue.settleInFlight().then(() => { settled = true })
    await Promise.resolve()
    expect(settled).toBe(false)
    fail(new Error('Workflow revision is stale.'))
    await waiting
    expect(settled).toBe(true)
    expect(queue.getSnapshot().status).toBe('conflict')
  })
  it('dispatches the Main command immediately instead of waiting for a renderer debounce', () => {
    const initial = renamedWorkflow('Initial')
    const save = vi.fn(async (workflow) => ({ ...workflow, revision: workflow.revision + 1 }))
    const queue = new WorkflowAutosaveQueue(initial, save)

    queue.enqueue({ ...initial, name: 'Durable now' })

    expect(save).toHaveBeenCalledOnce()
  })

  it('returns a rejected disposal promise when the final durable command fails', async () => {
    const initial = renamedWorkflow('Initial')
    const failure = new Error('disk is read-only')
    const queue = new WorkflowAutosaveQueue(initial, async () => {
      throw failure
    })

    await expect(flushWorkflowOnDispose(queue, () => ({ ...initial, name: 'Unsaved' }))).rejects.toBe(failure)
    expect(queue.getSnapshot()).toEqual(
      expect.objectContaining({
        status: 'error',
        errorMessage: failure.message,
      }),
    )
  })

  it('classifies only explicit connectivity failures as offline and keeps them retryable', async () => {
    const initial = renamedWorkflow('Initial')
    const offlineFailure = Object.assign(new Error('connect ENETUNREACH'), { code: 'ENETUNREACH' })
    const save = vi
      .fn()
      .mockRejectedValueOnce(offlineFailure)
      .mockImplementationOnce(async (workflow) => ({ ...workflow, revision: workflow.revision + 1 }))
    const queue = new WorkflowAutosaveQueue(initial, save, {
      isOfflineError: isOfflinePersistenceError,
    })
    const pending = { ...initial, name: 'Retry me' }

    queue.enqueue(pending)
    await vi.waitFor(() => expect(queue.getSnapshot().status).toBe('offline'))

    await expect(queue.flush(pending)).resolves.toEqual(expect.objectContaining({ name: 'Retry me', revision: 1 }))
    expect(save).toHaveBeenCalledTimes(2)
    expect(queue.getSnapshot()).toEqual({ status: 'idle', acknowledgedRevision: 1 })
  })

  it('does not relabel generic repository failures as offline', () => {
    expect(isOfflinePersistenceError(new Error('disk is read-only'))).toBe(false)
    expect(isOfflinePersistenceError(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }))).toBe(true)
  })

  it('does not report an already-visible revision conflict again during disposal', async () => {
    const initial = renamedWorkflow('Initial')
    const queue = new WorkflowAutosaveQueue(initial, vi.fn())
    const conflict = Object.assign(new Error('Workflow revision is stale.'), {
      name: 'StaleWorkflowRevisionError',
    })
    queue.reportConflict(conflict)

    await expect(flushWorkflowOnDispose(queue, () => initial)).resolves.toEqual(initial)
  })

  it('remaps acknowledged and pending workflows before delivering edits made during an identity allocation ACK', async () => {
    const initial = createPrimaryWorkflow('canvas-autosave-identity-remap')
    const prompt = initial.nodes.find((node) => node.id === 'prompt-1')
    if (prompt?.type !== 'prompt') throw new Error('Expected prompt node.')
    const draft = { ...structuredClone(prompt), id: 'renderer-draft-prompt', position: { x: 80, y: 120 } }
    const local = { ...structuredClone(initial), nodes: [...initial.nodes, draft] }
    const moved = {
      ...local,
      nodes: local.nodes.map((node) =>
        node.id === draft.id ? { ...node, position: { x: 440, y: 320 } } : structuredClone(node),
      ),
    }
    const assignment = { draftNodeId: draft.id, permanentNodeId: 'prompt-2' } as const
    const authoritative = {
      ...structuredClone(initial),
      revision: initial.revision + 1,
      nodes: [...initial.nodes, { ...draft, id: assignment.permanentNodeId }],
    }
    let acknowledgeFirst: ((value: unknown) => void) | undefined
    let acknowledgeSecond: ((value: unknown) => void) | undefined
    const firstSave = new Promise<unknown>((resolve) => {
      acknowledgeFirst = resolve
    })
    const secondSave = new Promise<unknown>((resolve) => {
      acknowledgeSecond = resolve
    })
    const save = vi
      .fn()
      .mockImplementationOnce(() => firstSave)
      .mockImplementationOnce(() => secondSave)
    const queue = new WorkflowAutosaveQueue(initial, save)

    queue.enqueue(local)
    queue.enqueue(moved)
    acknowledgeFirst?.({
      workflow: authoritative,
      nodeIdentityAssignments: [assignment],
    })

    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(
      save.mock.calls[1]?.[0].nodes.find((node: { id: string }) => node.id === assignment.permanentNodeId),
    ).toMatchObject({
      position: { x: 440, y: 320 },
    })
    expect(save.mock.calls[1]?.[0].nodes.map((node: { id: string }) => node.id)).not.toContain(draft.id)
    expect(queue.getLastAcknowledgement()).toEqual({
      workflow: authoritative,
      nodeIdentityAssignments: [assignment],
    })
    expect(
      queue.acceptAcknowledgement({
        workflow: authoritative,
        nodeIdentityAssignments: [assignment],
      }),
    ).toBe(false)
    acknowledgeSecond?.({
      ...save.mock.calls[1]?.[0],
      revision: authoritative.revision + 1,
    })
    await expect(queue.flush()).resolves.toEqual(expect.objectContaining({ revision: authoritative.revision + 1 }))
  })
})
