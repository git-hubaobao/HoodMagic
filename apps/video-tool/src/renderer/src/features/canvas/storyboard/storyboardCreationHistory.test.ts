import { createPrimaryWorkflow, type WorkflowDocument, type WorkflowStoryboardSourceNode } from '@hoodmagic/video-core'
import { describe, expect, it, vi } from 'vitest'
import { WorkflowAutosaveQueue } from '../../../workflow/canvasModel'
import { createHistory, commitHistory, undoHistory, redoHistory } from '../../../workflow/history'
import { deriveCanvasOperations } from '../application/CanvasCommandClient'
import { acceptStoryboardCreationPublication, integrateStoryboardCreationHistory } from './storyboardCreationHistory'

const source: WorkflowStoryboardSourceNode = {
  id: 'permanent-storyboard-1', type: 'storyboard_source', position: { x: 650, y: 210 },
  data: { bookId: 'book-1', name: 'New storyboard', rowScope: { kind: 'all' } },
}
const fixture = () => {
  const base = createPrimaryWorkflow('creation-history', '2026-10-17T00:00:00.000Z')
  const publication = { ...base, revision: base.revision + 1, nodes: [...base.nodes, source] }
  const receipt = { operationId: 'parent-1', bookId: 'book-1', nodeId: source.id, workflowId: base.id, workspaceItemId: base.projectId, graphRevision: publication.revision }
  return { base, publication, receipt }
}
describe('Storyboard publication history', () => {
  it.each(['event-before-reply', 'reply-before-event'] as const)('keeps one reversible creation when %s', (order) => {
    const { base, publication, receipt } = fixture()
    const autosave = new WorkflowAutosaveQueue(base, vi.fn())
    let history = createHistory(base)
    if (order === 'event-before-reply') {
      expect(autosave.acceptRemote(publication)).toBe(true)
      history = { ...history, present: structuredClone(publication) }
    }
    expect(acceptStoryboardCreationPublication(autosave, publication)).toBe(order === 'reply-before-event')
    const integrated = integrateStoryboardCreationHistory(history, base, publication, receipt, false, base.projectId)
    expect(integrated.operationsToSave).toHaveLength(0)
    expect(integrated.history.past).toHaveLength(1)
    expect(integrated.history.pastOperations[0]?.forward[0]?.type).toBe('restore_nodes')
    const undone = undoHistory(integrated.history)
    expect(undone.present.nodes.some(node => node.id === source.id)).toBe(false)
    expect(redoHistory(undone).present.nodes).toEqual(publication.nodes)
    expect(acceptStoryboardCreationPublication(autosave, structuredClone(publication))).toBe(false)
    const repeated = integrateStoryboardCreationHistory(integrated.history, publication, publication, receipt, true, base.projectId)
    expect(repeated.history.past).toHaveLength(1)
    expect(autosave.getAcknowledgedWorkflow()).toEqual(publication)
  })

  it('does not accept an obsolete or conflicting acknowledgement as the creation publication', () => {
    const { base, publication } = fixture()
    const autosave = new WorkflowAutosaveQueue(base, vi.fn())
    expect(acceptStoryboardCreationPublication(autosave, publication)).toBe(true)
    expect(() => acceptStoryboardCreationPublication(autosave, { ...publication, nodes: [] })).toThrow('local_merge_conflict')
    expect(() => acceptStoryboardCreationPublication(autosave, { ...publication, projectId: 'other-owner' })).toThrow('owner_mismatch')
    expect(() => acceptStoryboardCreationPublication(autosave, base)).toThrow('local_merge_conflict')
    const newer = { ...publication, revision: publication.revision + 1 }
    expect(autosave.acceptRemote(newer)).toBe(true)
    expect(() => acceptStoryboardCreationPublication(autosave, publication)).toThrow('local_merge_conflict')
    expect(autosave.getAcknowledgedWorkflow()).toEqual(newer)
  })

  it('merges concurrent local movement and adds exactly one restore-identity history entry', () => {
    const { base, publication, receipt } = fixture()
    const local: WorkflowDocument = { ...base, nodes: base.nodes.map((node, index) => index === 0 ? { ...node, position: { x: 33, y: 77 } } : node) }
    const localHistory = commitHistory(createHistory(base), local, deriveCanvasOperations(base, local))
    const result = integrateStoryboardCreationHistory(localHistory, base, publication, receipt, false, base.projectId)
    expect(result.history.present.nodes[0]?.position).toEqual({ x: 33, y: 77 })
    expect(result.history.past).toHaveLength(2)
    expect(result.history.pastOperations.at(-1)?.forward).toEqual([{ type: 'restore_nodes', nodes: [source], insertAt: base.nodes.length }])
    expect(result.operationsToSave).toHaveLength(1)
    const undone = undoHistory(result.history)
    expect(undone.present.nodes.some(node => node.id === source.id)).toBe(false)
    expect(undone.present.nodes[0]?.position).toEqual({ x: 33, y: 77 })
    const redone = redoHistory(undone)
    expect(redone.present.nodes.find(node => node.id === source.id)).toEqual(source)
    const duplicate = integrateStoryboardCreationHistory(redone, publication, publication, receipt, true, base.projectId)
    expect(duplicate.history.past).toHaveLength(2)
  })

  it('does not resurrect an undone/deleted source from a late duplicate publication', () => {
    const { base, publication, receipt } = fixture()
    const integrated = integrateStoryboardCreationHistory(createHistory(base), base, publication, receipt, false, base.projectId)
    const undone = undoHistory(integrated.history)
    const duplicate = integrateStoryboardCreationHistory(undone, publication, publication, receipt, true, base.projectId)
    expect(duplicate.history.present.nodes.some(node => node.id === source.id)).toBe(false)
    expect(duplicate.history.future).toHaveLength(1)
    const coldPublication = { ...base, revision: publication.revision + 1 }
    const cold = integrateStoryboardCreationHistory(createHistory(coldPublication), coldPublication, coldPublication, receipt, false, base.projectId)
    expect(cold.history.present.nodes.some(node => node.id === source.id)).toBe(false)
    expect(cold.history.past).toHaveLength(0)
  })

  it('rejects a foreign owner or a receipt naming a different book', () => {
    const { base, publication, receipt } = fixture()
    expect(() => integrateStoryboardCreationHistory(createHistory(base), base, publication, { ...receipt, workspaceItemId: 'foreign' }, false, base.projectId)).toThrow('owner_mismatch')
    expect(() => integrateStoryboardCreationHistory(createHistory(base), base, publication, { ...receipt, bookId: 'foreign-book' }, false, base.projectId)).toThrow('receipt_mismatch')
  })

  it('separately checks the actual task receipt and stable workflow owner for a legacy Canvas', () => {
    const { base, publication, receipt } = fixture(), taskId = 'actual-legacy-task'
    const actualReceipt = { ...receipt, workspaceItemId: taskId }
    const integrated = integrateStoryboardCreationHistory(createHistory(base), base, publication, actualReceipt, false, taskId)
    expect(integrated.history.present).toMatchObject({ id: base.id, projectId: base.projectId })
    expect(integrated.history.past).toHaveLength(1)
    expect(undoHistory(integrated.history).present.nodes.some(node => node.id === source.id)).toBe(false)
    expect(() => integrateStoryboardCreationHistory(createHistory(base), base, publication, receipt, false, taskId)).toThrow('owner_mismatch')
    expect(() => integrateStoryboardCreationHistory(createHistory(base), base, { ...publication, projectId: taskId }, actualReceipt, false, taskId)).toThrow('owner_mismatch')
    expect(() => integrateStoryboardCreationHistory(createHistory({ ...base, projectId: 'foreign-owner' }), base, publication, actualReceipt, false, taskId)).toThrow('owner_mismatch')
  })
})
