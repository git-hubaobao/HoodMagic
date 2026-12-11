import { createPrimaryWorkflow } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { createDirectorNodeBodyImport } from './directorNodeBodyImport'

function fixture() {
  const workflow = createPrimaryWorkflow('body-owner'), node = workflow.nodes.find(item => item.type === 'video_generation')!
  const prepareDirectorCanvasAsset = vi.fn(async () => ({ assetId: 'director-source' }))
  const bindAndAdoptCanvasAsset = vi.fn(async (command: { workflowId: string; nodeId: string; assetId: string }) => ({ ok: true as const, ...command, workflowRevision: workflow.revision + 1 }))
  const getWorkflowForCanvasItem = vi.fn(async () => workflow)
  let current = true
  const adopt = createDirectorNodeBodyImport({ prepareDirectorCanvasAsset, bindAndAdoptCanvasAsset, getWorkflowForCanvasItem } as never, workflow, node, () => current, true)
  return { workflow, node, prepareDirectorCanvasAsset, bindAndAdoptCanvasAsset, getWorkflowForCanvasItem, adopt, invalidate: () => { current = false } }
}
describe('Director source adoption in a captured Canvas node body', () => {
  it('submits only stable identities through existing adoption under the original node and revision', async () => {
    const f = fixture(); expect(await f.adopt('director-render:video')).toBe(true)
    expect(f.prepareDirectorCanvasAsset).toHaveBeenCalledExactlyOnceWith('director-render:video')
    expect(f.bindAndAdoptCanvasAsset).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workflowId: f.workflow.id, nodeId: f.node.id, expectedWorkflowRevision: f.workflow.revision, assetId: 'director-source', commandId: expect.stringMatching(/^canvas-material:/u) }))
    expect(Object.keys(f.bindAndAdoptCanvasAsset.mock.calls[0]![0]).sort()).toEqual(['assetId', 'commandId', 'expectedWorkflowRevision', 'nodeId', 'workflowId'])
    expect(f.workflow.nodes.find(item => item.id === f.node.id)).toBe(f.node)
  })
  it('does not submit when the destination changes while Main prepares the original', async () => {
    const f = fixture(); f.prepareDirectorCanvasAsset.mockImplementationOnce(async () => { f.invalidate(); return { assetId: 'director-source' } })
    expect(await f.adopt('director-render:image')).toBe(false)
    expect(f.bindAndAdoptCanvasAsset).not.toHaveBeenCalled()
  })
  it('queries a lost reply under its original command and keeps it for same-source retries', async () => {
    const f = fixture(); f.bindAndAdoptCanvasAsset.mockRejectedValueOnce(Error('Lost reply'))
    await expect(f.adopt('director-render:video')).rejects.toThrow('尚未确认')
    await expect(f.adopt('director-render:other')).rejects.toThrow('同一素材')
    expect(f.prepareDirectorCanvasAsset).toHaveBeenCalledTimes(1)
    const original = f.bindAndAdoptCanvasAsset.mock.calls[0]![0]
    expect(await f.adopt('director-render:video')).toBe(true)
    expect(f.bindAndAdoptCanvasAsset.mock.calls[1]![0]).toBe(original)
    expect(f.getWorkflowForCanvasItem).toHaveBeenCalledExactlyOnceWith(f.workflow.projectId)
  })
  it('recovers a durable lost reply only when the receipt and adopted asset belong to this exact target', async () => {
    const f = fixture(); f.bindAndAdoptCanvasAsset.mockImplementationOnce(async command => {
      f.getWorkflowForCanvasItem.mockResolvedValueOnce({ ...f.workflow, nodes: [{ ...f.node, type: 'video_asset', data: { assetId: command.assetId } }], appliedCanvasCommands: [{ commandId: (command as { commandId?: string }).commandId, graphRevision: 1 }] } as never)
      throw Error('Lost reply')
    })
    expect(await f.adopt('director-render:video')).toBe(true)
  })
  it('preserves the node draft when Main rejects a changed workflow revision', async () => {
    const f = fixture(); f.bindAndAdoptCanvasAsset.mockResolvedValueOnce({ ok: false, code: 'workflow_revision_conflict' } as never)
    await expect(f.adopt('director-render:video')).rejects.toThrow('画板已变化')
    expect(f.workflow.nodes.find(item => item.id === f.node.id)).toBe(f.node)
  })
})
