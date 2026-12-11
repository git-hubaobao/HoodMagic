import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasCommandIpcResponse } from '../../../../../shared/ipc/canvasCommands'
import { CanvasCommandClient } from './CanvasCommandClient'

const move = (workflow: WorkflowDocument, x: number): WorkflowDocument => ({
  ...structuredClone(workflow),
  nodes: workflow.nodes.map((node, index) => index === 0 ? { ...node, position: { x, y: 0 } } : node),
})
const reply = (commandId: string, workflow: WorkflowDocument): CanvasCommandIpcResponse => ({
  ok: true,
  result: { commandId, workflow, graphRevision: workflow.revision, changedNodeIds: [], changedEdgeIds: [], nodeIdentityAssignments: [], duplicate: false },
})

/** F02 / AC03–04: an old retry may not own the following command's finally/catch. */
describe('Canvas retry ownership', () => {
  it('queries the Main receipt after a lost response before attempting another submission', async () => {
    const initial = createPrimaryWorkflow('receipt-query')
    const draft = move(initial, 10)
    const saved = { ...draft, revision: initial.revision + 1, appliedCanvasCommands: [{ commandId: 'lost-command', graphRevision: initial.revision + 1, changedNodeIds: [], changedEdgeIds: [], nodeIdentityAssignments: [], appliedAt: initial.updatedAt }] }
    const api = { applyCanvasCommand: vi.fn().mockRejectedValue(new Error('reply lost')), getWorkflowForCanvasItem: vi.fn().mockResolvedValue(saved) }
    const client = new CanvasCommandClient(api, initial, () => 'lost-command')
    await expect(client.save(draft, initial.revision)).rejects.toThrow('reply lost')
    await expect(client.save(draft, initial.revision)).resolves.toEqual(saved)
    expect(api.getWorkflowForCanvasItem).toHaveBeenCalledWith(initial.projectId)
    expect(api.applyCanvasCommand).toHaveBeenCalledOnce()
  })
  it('keeps the following command observable when its event precedes its IPC reply', async () => {
    const initial = createPrimaryWorkflow('retry-owned-event')
    const first = move(initial, 10)
    const next = move(first, 20)
    const savedFirst = { ...first, revision: initial.revision + 1 }
    const savedNext: WorkflowDocument = {
      ...next, revision: initial.revision + 2,
      appliedCanvasCommands: [{ commandId: 'second', graphRevision: initial.revision + 2, changedNodeIds: [], changedEdgeIds: [], nodeIdentityAssignments: [], appliedAt: initial.updatedAt }],
    }
    let rejectReply!: (error: Error) => void
    const delayed = new Promise<CanvasCommandIpcResponse>((_resolve, reject) => { rejectReply = reject })
    const api = { applyCanvasCommand: vi.fn().mockRejectedValueOnce(new Error('lost')).mockResolvedValueOnce(reply('first', savedFirst)).mockImplementationOnce(() => delayed) }
    const ids = ['first', 'second']
    const client = new CanvasCommandClient(api, initial, () => ids.shift()!)
    await expect(client.save(first, initial.revision)).rejects.toThrow('lost')
    const pending = client.saveAcknowledgement(next, initial.revision)
    await vi.waitFor(() => expect(api.applyCanvasCommand).toHaveBeenCalledTimes(3))
    expect(client.acceptInFlightCommandDocumentEvent(savedNext)?.workflow).toEqual(savedNext)
    rejectReply(new Error('second reply lost'))
    await expect(pending).resolves.toMatchObject({ workflow: savedNext })
  })

  it('does not turn the new command failure into the previous successful acknowledgement', async () => {
    const initial = createPrimaryWorkflow('retry-owned-error')
    const first = move(initial, 10)
    const next = move(first, 20)
    const savedFirst = { ...first, revision: initial.revision + 1 }
    const api = { applyCanvasCommand: vi.fn().mockRejectedValueOnce(new Error('first transport')).mockResolvedValueOnce(reply('first', savedFirst)).mockRejectedValueOnce(new Error('second transport')) }
    const ids = ['first', 'second']
    const client = new CanvasCommandClient(api, initial, () => ids.shift()!)
    await expect(client.save(first, initial.revision)).rejects.toThrow('first transport')
    await expect(client.save(next, initial.revision)).rejects.toThrow('second transport')
    expect(client.getPlannedOperationEnvelope()?.workflow).toEqual(next)
  })
})
