import { createPrimaryWorkflow, type WorkflowDocument } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import type { CanvasRecoveryCheckpoint, CanvasRecoveryReceipt } from '../../../../../shared/ipc/canvasRecovery'
import { CanvasRecoveryClient } from './CanvasRecoveryClient'
const move = (workflow: WorkflowDocument, x: number): WorkflowDocument => ({ ...workflow, nodes: workflow.nodes.map((node, index) => index === 0 ? { ...node, position: { x, y: 0 } } : node) })
const receipt = (input: CanvasRecoveryCheckpoint): CanvasRecoveryReceipt => ({ id: 'copy', workflowId: input.workflow.id, draftRevision: input.draftRevision, contentHash: `hash-${input.draftRevision}` })

describe('bounded Canvas recovery writes', () => {
  it('does not approve departure when Main returns another newer draft receipt', async () => {
    const workflow = createPrimaryWorkflow('concurrent-session')
    const client = new CanvasRecoveryClient({ checkpointCanvasRecovery: async (input) => ({ ...receipt(input), draftRevision: input.draftRevision + 1 }), confirmCanvasRecovery: async () => true }, 'session', 7)
    await expect(client.checkpoint(workflow, workflow.revision)).rejects.toThrow('canvas_recovery_receipt_mismatch')
  })
  it('continues the selected restored session and removes only settled template metadata in its next full checkpoint', async () => {
    const workflow = createPrimaryWorkflow('restored-session')
    const checkpointCanvasRecovery = vi.fn(async (input: CanvasRecoveryCheckpoint) => receipt(input))
    const client = new CanvasRecoveryClient({ checkpointCanvasRecovery, confirmCanvasRecovery: async () => true }, 'original-session', 17)
    const templateDraft = { operationId: 'template-pending', metadata: { title: 'Draft', description: '', tags: [], favorite: false, folderId: null } }
    await client.checkpoint(workflow, workflow.revision, undefined, templateDraft)
    await client.checkpoint(workflow, workflow.revision)
    expect(checkpointCanvasRecovery.mock.calls.map(([input]) => [input.sessionId, input.draftRevision])).toEqual([['original-session', 18], ['original-session', 19]])
    expect(checkpointCanvasRecovery.mock.calls[0]![0].templateDraft).toEqual(templateDraft)
    expect(checkpointCanvasRecovery.mock.calls[1]![0].templateDraft).toBeUndefined()
    expect(checkpointCanvasRecovery.mock.calls[1]![0].workflow).toEqual(workflow)
  })
  it('coalesces continuous edits to one in-flight and one newest pending write', async () => {
    const workflow = createPrimaryWorkflow('bounded')
    const pending: { input: CanvasRecoveryCheckpoint; resolve(value: CanvasRecoveryReceipt): void }[] = []
    const checkpointCanvasRecovery = vi.fn((input: CanvasRecoveryCheckpoint) => new Promise<CanvasRecoveryReceipt>((resolve) => pending.push({ input, resolve })))
    const client = new CanvasRecoveryClient({ checkpointCanvasRecovery, confirmCanvasRecovery: async () => true }, 'fixture')
    const first = client.checkpoint(move(workflow, 1), workflow.revision)
    const rest = Array.from({ length: 100 }, (_, index) => client.checkpoint(move(workflow, index + 2), workflow.revision))
    await Promise.resolve()
    expect(checkpointCanvasRecovery).toHaveBeenCalledTimes(1)
    expect(await rest[0]).toBeUndefined()
    pending[0]!.resolve(receipt(pending[0]!.input))
    await first
    await vi.waitFor(() => expect(checkpointCanvasRecovery).toHaveBeenCalledTimes(2))
    expect(pending[1]!.input.workflow.nodes[0]?.position.x).toBe(101)
    pending[1]!.resolve(receipt(pending[1]!.input))
    await Promise.all(rest)
  })
  it('does not confirm a superseded draft and retries a failed latest checkpoint', async () => {
    const workflow = createPrimaryWorkflow('owned')
    const checkpointCanvasRecovery = vi.fn(async (input: CanvasRecoveryCheckpoint) => receipt(input))
    const confirmCanvasRecovery = vi.fn(async () => true)
    const client = new CanvasRecoveryClient({ checkpointCanvasRecovery, confirmCanvasRecovery }, 'fixture')
    const first = await client.checkpoint(move(workflow, 1), workflow.revision)
    const next = await client.checkpoint(move(workflow, 2), workflow.revision)
    await client.confirm(first!, workflow.revision + 1)
    expect(confirmCanvasRecovery).not.toHaveBeenCalled()
    await client.confirm(next!, workflow.revision + 2)
    expect(confirmCanvasRecovery).toHaveBeenCalledOnce()
    checkpointCanvasRecovery.mockRejectedValueOnce(new Error('disk unavailable'))
    await expect(client.checkpoint(move(workflow, 3), workflow.revision + 2)).rejects.toThrow('disk unavailable')
    await expect(client.checkpoint(move(workflow, 3), workflow.revision + 2)).resolves.toBeDefined()
  })
  it('does not forget the latest durable checkpoint when Main refuses its confirmation', async () => {
    const workflow = createPrimaryWorkflow('cleanup-refused')
    const checkpointCanvasRecovery = vi.fn(async (input: CanvasRecoveryCheckpoint) => receipt(input))
    const confirmCanvasRecovery = vi.fn(async () => false)
    const client = new CanvasRecoveryClient({ checkpointCanvasRecovery, confirmCanvasRecovery }, 'fixture')
    const written = await client.checkpoint(workflow, workflow.revision)
    await client.confirm(written!, workflow.revision)
    expect(await client.checkpoint(workflow, workflow.revision)).toEqual(written)
    expect(checkpointCanvasRecovery).toHaveBeenCalledOnce()
    expect(confirmCanvasRecovery).toHaveBeenCalledOnce()
  })
  it('does not clear a newer dirty draft when cleanup of the previous one settles late', async () => {
    const workflow = createPrimaryWorkflow('cleanup-interleave')
    const checkpointCanvasRecovery = vi.fn(async (input: CanvasRecoveryCheckpoint) => receipt(input))
    let finish!: (value: boolean) => void
    const confirmCanvasRecovery = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve }))
    const client = new CanvasRecoveryClient({ checkpointCanvasRecovery, confirmCanvasRecovery }, 'fixture')
    const first = await client.checkpoint(workflow, workflow.revision)
    const confirming = client.confirm(first!, workflow.revision)
    const edited = move(workflow, 200)
    const newer = await client.checkpoint(edited, workflow.revision)
    finish(true)
    await confirming
    expect(await client.checkpoint(edited, workflow.revision)).toEqual(newer)
    expect(checkpointCanvasRecovery).toHaveBeenCalledTimes(2)
    await client.confirm(first!, workflow.revision)
    expect(confirmCanvasRecovery).toHaveBeenCalledOnce()
  })
})
